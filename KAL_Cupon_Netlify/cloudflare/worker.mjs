// KAL en Cloudflare: un solo Worker que
//   - sirve la app (carpeta site/) como archivos estáticos;
//   - atiende las funciones en /api/<nombre> (y las rutas antiguas /.netlify/functions/<nombre>, por compatibilidad);
//   - envía los avisos de partidos cada 5 minutos (tarea programada).
// Variables y secretos (Cloudflare → Workers → kal-cupones → Settings → Variables and Secrets):
//   API_FOOTBALL_KEY, ANTHROPIC_API_KEY, ANALISTA_CLAVE, FOOTBALL_DATA_KEY y, opcionales, THESPORTSDB_KEY y
//   ANTHROPIC_ADMIN_KEY (gasto real de la IA en /api/creditos).
import { DurableObject } from "cloudflare:workers";
import Anthropic from "@anthropic-ai/sdk";
import escudos from "../servidor/escudos.mjs";
import logo from "../servidor/logo.mjs";
import partido from "../servidor/partido.mjs";
import jugadores from "../servidor/jugadores.mjs";
import fotosEspn from "../servidor/fotos-espn.mjs";
import { alineaciones } from "../servidor/alineaciones.mjs";
import reserva from "../servidor/reserva.mjs";
import catalogo from "../servidor/catalogo.mjs";
import imagenes from "../servidor/imagenes.mjs";
import { mensajeDeError, manejar as analista, ejecutar as ejecutarAnalisis } from "../servidor/analista.mjs";
import { avisosHandler, enviarAvisos, widgetHandler, reclamarEn } from "./avisos.mjs";
import { syncHandler, syncLeer, syncSubir } from "./sincronizar.mjs";
const VUELTAS_PAGO = 4;
import { datosPartido, proximosPartidos } from "./datos-partido.mjs";
import { manejar as creditos } from "../servidor/creditos.mjs";
import { buscarLogos } from "../servidor/buscar-logos.mjs";
import { estadisticas } from "../servidor/estadisticas.mjs";
import { vivo } from "../servidor/vivo.mjs";
import historico from "../servidor/historico.mjs";

// Almacenamiento de los avisos (suscripciones, partidos y claves VAPID). Un único Durable Object con SQLite,
// incluido en el plan gratis y sin nada que configurar.
export class Almacen extends DurableObject {
  async leer(clave) {
    return (await this.ctx.storage.get(clave)) ?? null;
  }
  async guardar(clave, valor) {
    await this.ctx.storage.put(clave, valor);
  }
  async borrar(clave) {
    await this.ctx.storage.delete(clave);
  }
  async listar(prefijo) {
    return [...(await this.ctx.storage.list({ prefix: prefijo })).keys()];
  }
  // V123 · Reclamar un aviso antes de enviarlo (atómico: dos vueltas a la vez no lo mandan doble).
  async reclamar(clave, marca, ahora) {
    return reclamarEn(this.ctx.storage, clave, marca, ahora);
  }

  // ---- V113 · Sincronización (un objeto por espacio "sync:<id>"; solo guarda datos cifrados por la app) ----
  async syncLeer(version) {
    return syncLeer(this.ctx.storage, version);
  }
  async syncSubir(base, datos) {
    return syncSubir(this.ctx.storage, base, datos);
  }
  async syncBorrar() {
    await this.ctx.storage.deleteAll();
  }

  // ---- Análisis en segundo plano (un objeto por análisis) ----
  // El análisis corre en la alarma del objeto (hasta 15 min), no en la petición: si cierras la app o se corta la
  // conexión, sigue y el resultado queda guardado. La app consulta el estado cada pocos segundos.
  async iniciarAnalisis(id, peticion) {
    await this.ctx.storage.put("trabajo", {
      id,
      estado: "en_curso",
      paso: "En cola…",
      texto: "",
      inicio: Date.now(),
      peticion,
    });
    await this.ctx.storage.setAlarm(Date.now() + 50);
  }
  async estadoAnalisis(cancelar = false) {
    const t = await this.ctx.storage.get("trabajo");
    if (!t) return null;
    if (cancelar && t.estado === "en_curso") await this.ctx.storage.put("cancelar", true);
    const { peticion, ...visible } = t;
    return visible;
  }
  async alarm() {
    const t = await this.ctx.storage.get("trabajo");
    if (!t) return;
    // Terminado hace más de 3 días: se borra.
    if (t.estado !== "en_curso") {
      if (Date.now() - (t.fin || t.inicio) > 3 * 86400000) await this.ctx.storage.deleteAll();
      else await this.ctx.storage.setAlarm(Date.now() + 3 * 86400000);
      return;
    }
    if (t.corriendo) {
      // Una alarma repetida (reintento) no vuelve a cobrar el análisis.
      t.estado = "error";
      t.error = "El análisis se interrumpió en el servidor. Prueba otra vez.";
      t.fin = Date.now();
      delete t.peticion;
      await this.ctx.storage.put("trabajo", t);
      return;
    }
    t.corriendo = true;
    await this.ctx.storage.put("trabajo", t);
    let ultimo = 0;
    const guardar = async (forzar = false) => {
      if (!forzar && Date.now() - ultimo < 1500) return;
      ultimo = Date.now();
      await this.ctx.storage.put("trabajo", t);
      if (!forzar && (await this.ctx.storage.get("cancelar"))) throw new Error("cancelado");
    };
    try {
      await ejecutarAnalisis(
        t.peticion,
        { apiKey: this.env.ANTHROPIC_API_KEY, ...dependenciasAnalista(this.env) },
        (ev) => {
          if (ev.t === "estado") t.paso = ev.v;
          else if (ev.t === "texto") t.texto += ev.v;
          else if (ev.t === "reinicio") t.texto = "";
          else if (ev.t === "error") {
            t.estado = "error";
            t.error = ev.v;
          } else if (ev.t === "fin") {
            if (t.estado !== "error") t.estado = "listo";
            t.uso = ev.uso;
            t.modelo = ev.modelo;
            t.costo = ev.costo;
          }
          return guardar();
        },
      );
      if (t.estado === "en_curso") t.estado = "listo";
    } catch (e) {
      t.estado = e?.message === "cancelado" ? "cancelado" : "error";
      // El mismo aviso en español que sin segundo plano (nunca el JSON crudo de la API).
      if (t.estado === "error") t.error = mensajeDeError(e);
    }
    t.fin = Date.now();
    delete t.peticion;
    delete t.corriendo;
    await guardar(true);
    await this.ctx.storage.setAlarm(Date.now() + 3 * 86400000);
  }
}
// Lo que necesita el Analista además de la clave (cliente de Claude y datos de football-data.org).
function dependenciasAnalista(env) {
  return {
    crearCliente: (apiKey) => new Anthropic({ apiKey, maxRetries: 2 }),
    // Datos del partido (football-data.org) para que el análisis parta de números y gaste menos búsquedas.
    datosDePartido: env.FOOTBALL_DATA_KEY
      ? async ({ local, visitante, fecha }) => {
          const r = await datosPartido(
            new Request(
              "https://kal.local/api/datos-partido?" +
                new URLSearchParams({ home: local, away: visitante, date: fecha }),
            ),
            { token: env.FOOTBALL_DATA_KEY, store: almacen(env) },
          );
          if (r.status === 429) return { limite: true };
          return r.ok ? r.json() : null;
        }
      : null,
  };
}
const trabajo = (env, id) => env.ALMACEN.get(env.ALMACEN.idFromName("analisis:" + id));
function almacen(env) {
  const stub = env.ALMACEN.get(env.ALMACEN.idFromName("kal-avisos"));
  return {
    get: (k) => stub.leer(k),
    put: (k, v) => stub.guardar(k, v),
    delete: (k) => stub.borrar(k),
    list: (p) => stub.listar(p),
    claim: (k, h, t) => stub.reclamar(k, h, t),
  };
}

// Las funciones de servidor/ leen sus claves de process.env.
function exponerVariables(env) {
  globalThis.process ??= { env: {} };
  process.env ??= {};
  for (const k of ["API_FOOTBALL_KEY", "THESPORTSDB_KEY"])
    if (typeof env[k] === "string") process.env[k] = env[k];
}

const FUNCIONES = { escudos, logo, partido, jugadores, catalogo, imagenes, "fotos-espn": fotosEspn, reserva };

async function api(nombre, request, env) {
  if (FUNCIONES[nombre]) return FUNCIONES[nombre](request);
  if (nombre === "avisos") return avisosHandler(request, almacen(env));
  if (nombre === "widget") return widgetHandler(request, almacen(env));
  if (nombre === "sync")
    return syncHandler(request, (id) => env.ALMACEN.get(env.ALMACEN.idFromName("sync:" + id)));
  if (nombre === "buscar-logo")
    return buscarLogos(request, {
      footballDataKey: env.FOOTBALL_DATA_KEY,
      theSportsDbKey: /^[A-Za-z0-9]{1,40}$/.test(env.THESPORTSDB_KEY || "") ? env.THESPORTSDB_KEY : "123",
      store: almacen(env),
    });
  if (nombre === "proximos")
    return proximosPartidos(request, { token: env.FOOTBALL_DATA_KEY, store: almacen(env) });
  if (nombre === "datos-partido")
    return datosPartido(request, { token: env.FOOTBALL_DATA_KEY, store: almacen(env) });
  if (nombre === "estadisticas")
    // V122 · KAL_TSDB_KEY (opcional): clave de TheSportsDB si algún día se paga; sin ella, la pública de prueba.
    return estadisticas(request, {
      store: almacen(env),
      tsdbKey:
        env.KAL_TSDB_KEY ||
        (/^[A-Za-z0-9]{1,40}$/.test(env.THESPORTSDB_KEY || "") ? env.THESPORTSDB_KEY : "123"),
    });
  if (nombre === "alineaciones") return alineaciones(request, { store: almacen(env) });
  if (nombre === "vivo") return vivo(request, { store: almacen(env) });
  if (nombre === "historico") return historico(request, { store: almacen(env) });
  if (nombre === "creditos")
    return creditos(request, {
      env: { ANALISTA_CLAVE: env.ANALISTA_CLAVE, ANTHROPIC_ADMIN_KEY: env.ANTHROPIC_ADMIN_KEY },
    });
  if (nombre === "analista")
    return analista(request, {
      env: { ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY, ANALISTA_CLAVE: env.ANALISTA_CLAVE },
      ...dependenciasAnalista(env),
      segundoPlano: {
        iniciar: (id, peticion) => trabajo(env, id).iniciarAnalisis(id, peticion),
        estado: (id, cancelar) => trabajo(env, id).estadoAnalisis(cancelar),
      },
    });
  return null;
}

// V114 · App de Android (TWA): Android comprueba que la app y esta web son del mismo dueño con la huella de la
// firma de la app. Sin esto la app igual abre, pero con una barrita de dirección arriba.
export const ASSETLINKS = [
  {
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: "com.kal.futbolpro",
      sha256_cert_fingerprints: [
        "D9:F5:D9:A8:9A:10:61:8A:94:DE:81:0D:70:A8:2C:3F:3B:23:F6:EB:E8:ED:63:C9:6F:21:32:71:97:76:A1:6D",
      ],
    },
  },
];

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/.well-known/assetlinks.json")
      return new Response(JSON.stringify(ASSETLINKS), {
        headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
      });
    const m = pathname.match(/^\/(?:\.netlify\/functions|api)\/([a-z-]+)\/?$/);
    if (m) {
      exponerVariables(env);
      try {
        const r = await api(m[1], request, env);
        if (r) return r;
      } catch (e) {
        return new Response(JSON.stringify({ error: "Error interno: " + (e?.message || "desconocido") }), {
          status: 500,
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      }
      return new Response(JSON.stringify({ error: "No existe esa función." }), {
        status: 404,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return env.ASSETS.fetch(request);
  },
  // V110 · Plan gratis: una vuelta por minuto, 4 partidos en vivo. Con la variable KAL_PLAN = "pago" (Workers Paid,
  // 5 USD/mes, sin el tope de 10 ms de CPU) hasta 20 partidos por vuelta y, desde la V112, cuatro vueltas por minuto
  // (a los 0, 15, 30 y 45 s). Si una vuelta se alarga, las que ya no caben antes del siguiente minuto se saltan.
  async scheduled(event, env, ctx) {
    const pago = env.KAL_PLAN === "pago";
    const vuelta = (n) =>
      enviarAvisos(almacen(env), undefined, Date.now(), fetch, {
        porVuelta: pago ? 20 : 4,
        plan: pago ? "pago" : "gratis",
      }).then((r) =>
        console.log(
          `avisos ${n}: ${r.telefonos} teléfono(s), ${r.revisados} en vivo, ${r.enviados} aviso(s) enviados`,
        ),
      );
    ctx.waitUntil(
      (async () => {
        const inicio = Date.now();
        await vuelta(1);
        if (pago)
          for (let n = 1; n < VUELTAS_PAGO; n++) {
            const espera = inicio + n * 15000 - Date.now();
            if (Date.now() - inicio > 50000) break;
            if (espera > 0) await new Promise((ok) => setTimeout(ok, espera));
            await vuelta(n + 1);
          }
      })(),
    );
  },
};
