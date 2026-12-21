// Avisos de partidos en Cloudflare: la misma lógica que tenían las funciones "avisos" y "avisos-envio" de Netlify,
// pero con el almacenamiento de Cloudflare (un Durable Object) y Web Push hecho con WebCrypto.
// `store` es cualquier objeto con: get(clave), put(clave, valor), delete(clave), list(prefijo) → [claves].
import { generateVapidKeys, sendWebPush } from "./webpush.mjs";
import { limpiarPartido, revisarPartido, sigla, TIPOS } from "../servidor/vivo.mjs";

const headers = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });
const validSub = (s) =>
  s &&
  typeof s.endpoint === "string" &&
  /^https:\/\//.test(s.endpoint) &&
  s.endpoint.length < 1000 &&
  s.keys &&
  typeof s.keys.p256dh === "string" &&
  typeof s.keys.auth === "string";
const clean = (v, n) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f]/g, " ")
    .slice(0, n);

export async function subKey(endpoint) {
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(endpoint))),
  );
  return (
    "sub/" +
    [...hash]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 40)
  );
}

// Las claves VAPID se crean solas la primera vez y se guardan; así no hay que configurar nada.
export async function vapidKeys(store) {
  let keys = await store.get("config/vapid");
  if (!keys?.publicKey || !keys?.privateKey) {
    keys = await generateVapidKeys();
    await store.put("config/vapid", keys);
  }
  return keys;
}
// El servicio de push pide un contacto ("sub"): se usa la dirección de la app, guardada al registrar avisos.
async function pushOptions(store) {
  const origin = await store.get("config/origin");
  return { keys: await vapidKeys(store), subject: origin || "mailto:avisos@kal.invalid" };
}

//   GET  ?accion=clave         → clave pública para suscribirse.
//   POST {accion:"guardar", subscription, matches, lead, alStart}
//   POST {accion:"prueba", subscription}
//   POST {accion:"borrar", endpoint}
//   POST {accion:"historial", endpoint}  → avisos en vivo enviados a ese teléfono (V74)
// V74 · "guardar" acepta también vivo: { activo, tipos } y, en cada partido, vivo: { home, away, date, apuesta, lineas }:
// la tarea programada revisa esos partidos en ESPN y manda los avisos de /api/vivo aunque KAL esté cerrada.
export async function avisosHandler(request, store, send = sendWebPush) {
  try {
    const origin = new URL(request.url).origin;
    if (/^https:\/\//.test(origin) && (await store.get("config/origin")) !== origin)
      await store.put("config/origin", origin);
    if (request.method === "GET") {
      const { publicKey } = await vapidKeys(store);
      return reply(200, { publicKey });
    }
    if (request.method !== "POST") return reply(405, { error: "Método no permitido." });
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return reply(400, { error: "Solicitud no válida." });

    if (body.accion === "historial") {
      if (typeof body.endpoint !== "string") return reply(400, { error: "Falta el teléfono." });
      const rec = await store.get(await subKey(body.endpoint));
      return reply(200, { historial: rec?.vivoHist || [] });
    }
    // V109 · 🩺 Estado de los avisos de este teléfono: si el servidor lo tiene, cuántos partidos, el último envío y la
    // última vuelta de la tarea programada (para saber si corre). «muerto»: Apple dijo que la suscripción ya no vale.
    if (body.accion === "estado") {
      if (typeof body.endpoint !== "string") return reply(400, { error: "Falta el teléfono." });
      const k = await subKey(body.endpoint);
      const rec = await store.get(k);
      const muerto = await store.get("muerto/" + k.slice(4));
      const vuelta = await store.get("config/vuelta");
      const now = Date.now();
      return reply(200, {
        estado: true,
        registrado: !!rec?.subscription,
        muerto: !rec && !!muerto,
        partidos: (rec?.matches || []).length,
        enVivo: (rec?.matches || []).filter(
          (m) => m.vivo && now >= m.kickoff && now <= m.kickoff + 210 * 60000,
        ).length,
        vivoActivo: !!rec?.vivoActivo,
        ultimoEnvio: rec?.ultimoEnvio || null,
        actualizado: rec?.updated || null,
        vuelta: vuelta || null,
      });
    }
    // V112 · 📱 Widget: crea (o cambia con nuevo:true) la clave privada con la que Scriptable lee el resumen.
    if (body.accion === "widget") {
      if (typeof body.endpoint !== "string") return reply(400, { error: "Falta el teléfono." });
      const k = await subKey(body.endpoint);
      const rec = await store.get(k);
      if (!rec?.subscription)
        return reply(409, { error: "Primero activa los avisos: el widget usa los mismos datos." });
      if (!rec.widget || body.nuevo === true) {
        if (rec.widget) await store.delete("widget/" + rec.widget).catch(() => {});
        rec.widget = nuevaClaveWidget();
        await store.put(k, rec);
        await store.put("widget/" + rec.widget, k);
      }
      return reply(200, { token: rec.widget });
    }
    if (body.accion === "borrar") {
      if (typeof body.endpoint === "string") await store.delete(await subKey(body.endpoint));
      return reply(200, { ok: true });
    }
    if (!validSub(body.subscription))
      return reply(400, { error: "La suscripción a notificaciones no es válida." });
    const key = await subKey(body.subscription.endpoint);

    if (body.accion === "prueba") {
      const r = await send(
        body.subscription,
        {
          title: "🔔 Avisos activados ✅",
          body: "Recibirás alertas de tus partidos.",
          tag: "kal-prueba",
          url: "/",
        },
        await pushOptions(store),
      );
      if (r === "gone") await store.delete(key);
      return r === "ok"
        ? reply(200, { ok: true })
        : reply(502, { error: "El teléfono no aceptó la notificación. Revisa los permisos de KAL." });
    }

    if (body.accion === "guardar") {
      const now = Date.now();
      const lead = Math.min(60, Math.max(0, Number(body.lead) || 15));
      const previous = (await store.get(key)) || { matches: [] };
      const sent = new Map(previous.matches.map((m) => [m.id, m]));
      const matches = (Array.isArray(body.matches) ? body.matches : [])
        .slice(0, 150)
        .map((m) => {
          const kickoff = Date.parse(m?.kickoff);
          if (
            !m?.id ||
            !Number.isFinite(kickoff) ||
            kickoff < now - 4 * 3600000 ||
            kickoff > now + 8 * 86400000
          )
            return null;
          const old = sent.get(String(m.id));
          const sameTime = old && old.kickoff === kickoff;
          const vivo = m.vivo ? limpiarPartido({ ...m.vivo, id: m.id, kickoff: m.kickoff }) : null;
          return {
            id: clean(m.id, 120),
            title: clean(m.title, 120),
            body: clean(m.body, 240),
            // V120 · Cuántos mercados (para «▶️ Ya está en juego · 11 mercados activos»).
            ...(Number.isInteger(m.nm) && m.nm >= 0 && m.nm < 1000 ? { nm: m.nm } : {}),
            kickoff,
            preSent: !!(sameTime && old.preSent),
            startSent: !!(sameTime && old.startSent),
            ...(vivo
              ? {
                  vivo: {
                    home: vivo.home,
                    away: vivo.away,
                    date: vivo.date,
                    apuesta: vivo.apuesta,
                    lineas: vivo.lineas,
                    grupos: vivo.grupos,
                    perd: vivo.perd,
                  },
                  vivoEstado: old?.vivoEstado || {},
                }
              : {}),
          };
        })
        .filter(Boolean);
      const vivoTipos = {};
      TIPOS.forEach((t) => (vivoTipos[t] = body.vivo?.tipos?.[t] !== false));
      await store.put(key, {
        subscription: body.subscription,
        lead,
        alStart: body.alStart !== false,
        matches,
        vivoActivo: body.vivo?.activo === true,
        vivoTipos,
        vivoHist: previous.vivoHist || [],
        cupones: limpiarCupones(body.cupones),
        ...(previous.widget ? { widget: previous.widget } : {}),
        ...(previous.ultimoEnvio ? { ultimoEnvio: previous.ultimoEnvio } : {}),
        updated: now,
      });
      await store.delete("muerto/" + key.slice(4)).catch(() => {});
      return reply(200, { ok: true, partidos: matches.length });
    }
    return reply(400, { error: "Acción no reconocida." });
  } catch (e) {
    return reply(500, { error: "No se pudieron guardar los avisos: " + (e?.message || "error interno") });
  }
}

// ---------- V112 · 📱 Widget (Scriptable) ----------
const nuevaClaveWidget = () =>
  [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");
const entero = (v) => Math.max(0, Math.min(999, Math.round(Number(v) || 0)));
// Cupones abiertos que manda la app: nombre, cuenta de mercados y las claves de los que faltan (para sumar en vivo).
function limpiarCupones(lista) {
  return (Array.isArray(lista) ? lista : [])
    .slice(0, 10)
    .map((c) => ({
      nombre: clean(c?.nombre, 60) || "Cupón",
      total: entero(c?.total),
      ganados: entero(c?.ganados),
      perdidos: entero(c?.perdidos),
      pend: (Array.isArray(c?.pend) ? c.pend : []).slice(0, 40).map((x) => clean(x, 160)),
      partidos: (Array.isArray(c?.partidos) ? c.partidos : []).slice(0, 25).map((x) => clean(x, 120)),
      inicio: Number.isFinite(Number(c?.inicio)) ? Number(c.inicio) : null,
    }))
    .filter((c) => c.total > 0);
}
// Resumen para el widget: cada cupón con lo que ya se cumplió o falló en vivo y los partidos de hoy con marcador.
export function widgetResumen(rec, now = Date.now()) {
  const matches = rec?.matches || [];
  const porId = new Map(matches.map((m) => [m.id, m]));
  const cupones = (rec?.cupones || []).map((c) => {
    let ok = 0,
      mal = 0;
    const lin = {};
    for (const id of c.partidos) Object.assign(lin, porId.get(id)?.vivoEstado?.lin || {});
    for (const k of c.pend) {
      if (lin[k] === "ok") ok++;
      else if (lin[k] === "pasada") mal++;
    }
    const ganados = Math.min(c.total, c.ganados + ok),
      perdidos = Math.min(c.total - ganados, c.perdidos + mal);
    const enJuego = c.partidos.filter((id) => porId.get(id)?.vivoEstado?.estado === "in").length;
    return {
      nombre: c.nombre,
      total: c.total,
      ganados,
      perdidos,
      faltan: c.total - ganados - perdidos,
      enJuego,
    };
  });
  const partidos = matches
    .filter((m) => m.kickoff > now - 3 * 3600000 && m.kickoff < now + 24 * 3600000)
    .map((m) => {
      const e = m.vivoEstado || {},
        [home, away] = m.vivo
          ? [m.vivo.home, m.vivo.away]
          : String(m.title || "")
              .split(" · ")[0]
              .split(" vs ");
      const estado = e.fin ? "post" : e.estado || (now >= m.kickoff ? "in" : "pre");
      return {
        home: home || "?",
        away: away || "?",
        kickoff: m.kickoff,
        estado,
        marcador: Array.isArray(e.marcador) && e.marcador.every((g) => g != null) ? e.marcador : null,
        detalle: e.detalle || "",
      };
    })
    .filter((p) => !(p.estado === "post" && p.kickoff < now - 3 * 3600000))
    .sort((a, b) => (b.estado === "in") - (a.estado === "in") || a.kickoff - b.kickoff)
    .slice(0, 8);
  return { ok: true, at: now, cupones, partidos };
}
// V112d · Las 3 líneas de la pantalla de bloqueo las arma el servidor (así se pueden mejorar sin volver a pegar el
// script). Solo texto: ahí el iPhone pinta todo en un tono y los emojis salen como manchas. tz: minutos respecto a
// UTC del teléfono (Honduras −360), para escribir la hora local.
// Nombre corto para la pantalla de bloqueo: sin «FC», «Club», «Uniao»… y, si sigue largo, «Man City».
const RELLENO = new Set(
  "fc cf cd sd ud ad sc ca ac as ss afc club de del uniao união deportivo futbol fútbol calcio (f) (w)".split(
    " ",
  ),
);
export function corto(nombre) {
  const ws = String(nombre || "")
    .split(/\s+/)
    .filter(Boolean);
  const util = ws.filter((w) => !RELLENO.has(w.toLowerCase()));
  const base = util.length ? util : ws;
  let t = base.join(" ");
  if (/^paris saint[- ]germain$/i.test(t)) return "PSG";
  if (t.length > 13 && base.length > 1) t = base[0].slice(0, 3) + " " + base[base.length - 1];
  if (t.length > 13) t = base[base.length - 1];
  return t.slice(0, 14) || "?";
}
export function widgetBloqueo(r, tz = -360) {
  const hora = (ms) => {
    const d = new Date(ms + tz * 60000);
    return String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0");
  };
  // V112e · El rectangular de la pantalla de bloqueo es angosto (~24 letras por línea): nombres cortos, el minuto
  // primero y la barra corta, para que no se corte con «…».
  const marc = (p) => (p.marcador ? p.marcador[0] + "-" + p.marcador[1] : "vs");
  const vivoTxt = (p) =>
    "● " + (p.detalle ? p.detalle + " " : "") + corto(p.home) + " " + marc(p) + " " + corto(p.away);
  const barra = (c) => {
    const n = c.total ? Math.round((c.ganados / c.total) * 5) : 0;
    return "▰".repeat(n) + "▱".repeat(5 - n);
  };
  const nombre = (c) => c.nombre.replace(/^cup[oó]n\s+/i, "");
  const vivos = r.partidos.filter((p) => p.estado === "in"),
    proximo = r.partidos.find((p) => p.estado === "pre"),
    c = [...r.cupones].sort((a, b) => (b.enJuego > 0) - (a.enJuego > 0))[0];
  const marca = (x) => (x.perdidos ? ` ${x.perdidos}✗` : x.faltan ? "" : " ✓");
  const proxTxt = proximo ? `${hora(proximo.kickoff)} ${corto(proximo.home)} vs ${corto(proximo.away)}` : "";
  let filas;
  if (vivos.length)
    filas = [
      vivoTxt(vivos[0]),
      c ? `${c.ganados}/${c.total} ${barra(c)}${marca(c)} ${nombre(c)}` : "",
      vivos[1] ? vivoTxt(vivos[1]) : proxTxt,
    ];
  else if (c)
    filas = [
      `${nombre(c)} · ${c.ganados}/${c.total}${marca(c)}`,
      `${barra(c)} ${c.faltan ? `faltan ${c.faltan}` : "completo"}`,
      proxTxt ||
        (r.cupones.length > 1 ? `+${r.cupones.length - 1} cupón(es) más` : "Sin partidos por jugar hoy"),
    ];
  else filas = ["KAL", "Sin cupones abiertos hoy", proxTxt];
  filas = filas.filter(Boolean);
  const inline = vivos.length
    ? vivoTxt(vivos[0])
    : c
      ? `${nombre(c)} · ${c.ganados}/${c.total}`
      : "KAL · sin cupones hoy";
  return { filas, inline };
}
//   GET /api/widget?t=<clave>  → resumen (sin la clave correcta no hay datos).
export async function widgetHandler(request, store, now = Date.now()) {
  const t = new URL(request.url).searchParams.get("t") || "";
  if (!/^[0-9a-f]{36}$/.test(t)) return reply(401, { error: "Clave del widget no válida." });
  const k = await store.get("widget/" + t);
  const rec = k ? await store.get(k) : null;
  if (!rec || rec.widget !== t)
    return reply(401, { error: "Esta clave ya no vale. Copia el script otra vez desde KAL." });
  const tz = Number(new URL(request.url).searchParams.get("tz"));
  const r = widgetResumen(rec, now);
  return reply(200, {
    ...r,
    bloqueo: widgetBloqueo(r, Number.isFinite(tz) && Math.abs(tz) <= 840 ? tz : -360),
  });
}

// Tarea programada (cada minuto desde la V107): envía "Empieza en N min" y "Empezó", y limpia lo viejo.
// V74 · Además, con vivoActivo, revisa en ESPN los partidos en juego (máximo VIVO_POR_VUELTA por vuelta) y manda
// los avisos de /api/vivo (alineación, roja, línea, en contra, resultado). Un error de ESPN no frena lo demás.
// V82 · Antes se tomaban los primeros 8 en el orden guardado y los que ya estaban en juego (añadidos al final)
// podían quedarse fuera. Ahora van primero los que están en juego; los que aún no empiezan y ya avisaron la
// alineación esperan al pitido inicial.
// V109 · Con la tarea cada minuto, el plan gratis da poco tiempo de CPU por vuelta (leer el resumen de ESPN de
// muchos partidos a la vez podía cortarla y no salía ningún aviso). Ahora como máximo 4 por vuelta, primero los que
// llevan más tiempo sin revisarse (vivoEstado.visto): con 8 partidos a la vez, cada uno se mira cada 2 minutos.
// V110 · Con KAL_PLAN = "pago" (Workers Paid, sin el tope de 10 ms) se revisan hasta 20 por vuelta.
const VIVO_POR_VUELTA = 4;
function vivoPorRevisar(matches, now, max = VIVO_POR_VUELTA) {
  return (
    (matches || [])
      .filter((m) => m.vivo && now >= m.kickoff - 90 * 60000 && now <= m.kickoff + 210 * 60000)
      // V110 · Un partido que ya dio su resultado oficial no se vuelve a pedir (dejaba sin turno a los que se juegan).
      .filter((m) => !m.vivoEstado?.fin)
      .filter((m) => now >= m.kickoff || !m.vivoEstado?.alin)
      .sort(
        (a, b) =>
          (now >= b.kickoff) - (now >= a.kickoff) ||
          (a.vivoEstado?.visto || 0) - (b.vivoEstado?.visto || 0) ||
          a.kickoff - b.kickoff,
      )
      .slice(0, max)
  );
}
export { vivoPorRevisar };
// V123 · Un mismo aviso nunca llega dos veces: cada envío se «reclama» antes con su huella (partido + texto).
// Dos vueltas que se cruzan, o la app guardando justo en medio, ya no repiten el gol ni la línea ganada.
// En el Worker es atómico (método del Durable Object); en otro almacén, con get/put.
const DOCE_HORAS = 12 * 3600000;
export function huella(txt) {
  let h = 5381;
  for (const ch of String(txt)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return h.toString(36);
}
export async function reclamarEn(st, clave, marca, ahora) {
  const o = (await st.get(clave)) || {};
  for (const k of Object.keys(o)) if (!(o[k] > ahora - DOCE_HORAS)) delete o[k];
  if (o[marca]) return false;
  o[marca] = ahora;
  await st.put(clave, o);
  return true;
}
const reclamar = (store, key, txt, ahora) =>
  (store.claim
    ? store.claim("env/" + key.slice(4), huella(txt), ahora)
    : reclamarEn(store, "env/" + key.slice(4), huella(txt), ahora)
  ).catch(() => true);

export async function enviarAvisos(
  store,
  send = sendWebPush,
  now = Date.now(),
  fetchImpl = fetch,
  { porVuelta = VIVO_POR_VUELTA, plan = "gratis" } = {},
) {
  const keys = await store.list("sub/");
  let opts = null,
    enviados = 0,
    revisados = 0,
    fallidos = 0;
  // Guarda cada resultado de envío en el teléfono (para 🩺 Estado de los avisos).
  const anotar = (rec, r, titulo) => {
    rec.ultimoEnvio = { at: now, r, titulo: String(titulo || "").slice(0, 80) };
    if (r === "ok") enviados++;
    else fallidos++;
  };
  const enterrar = async (key) => {
    await store.delete(key);
    await store.delete("env/" + key.slice(4)).catch(() => {});
    await store.put("muerto/" + key.slice(4), now).catch(() => {});
  };
  for (const key of keys) {
    const rec = await store.get(key);
    if (!rec?.subscription) {
      await store.delete(key);
      continue;
    }
    const leadMs = (rec.lead ?? 15) * 60000;
    let changed = false,
      gone = false;
    for (const m of rec.matches || []) {
      if (gone) break;
      const due = [];
      // V120 · Siglas: «BRE vs NEW».
      const [h0, a0] = m.vivo
        ? [m.vivo.home, m.vivo.away]
        : String(m.title || "")
            .split(" · ")[0]
            .split(" vs ");
      const ab = h0 && a0 ? `${sigla(h0)} vs ${sigla(a0)}` : m.title;
      if (!m.preSent && leadMs > 0 && now >= m.kickoff - leadMs && now < m.kickoff)
        due.push([
          "preSent",
          {
            title: `⏰ ${ab} · ${Math.max(1, Math.round((m.kickoff - now) / 60000))} min`,
            body: m.body || "",
            tag: "kal-" + m.id,
            url: "/?vista=calendar",
          },
        ]);
      if (rec.alStart && !m.startSent && now >= m.kickoff && now < m.kickoff + 20 * 60000)
        due.push([
          "startSent",
          {
            title: `▶️ ${ab}`,
            body:
              "Ya está en juego" +
              (m.nm ? ` · ${m.nm} mercado${m.nm === 1 ? "" : "s"} activo${m.nm === 1 ? "" : "s"}` : ""),
            // V107 · Misma etiqueta que el marcador en vivo: los goles reemplazan este aviso.
            tag: "kal-marcador-" + m.id,
            url: "/?vista=calendar",
          },
        ]);
      for (const [flag, payload] of due) {
        if (!(await reclamar(store, key, [m.id, m.kickoff, flag].join("|"), now))) {
          m[flag] = true;
          changed = true;
          continue;
        }
        opts = opts || (await pushOptions(store));
        const r = await send(rec.subscription, payload, opts);
        if (r === "gone") {
          gone = true;
          break;
        }
        m[flag] = true;
        changed = true;
        anotar(rec, r, payload.title);
      }
    }
    // Avisos durante el partido.
    if (!gone && rec.vivoActivo)
      for (const m of vivoPorRevisar(rec.matches, now, porVuelta)) {
        if (gone) break;
        revisados++;
        let r;
        try {
          r = await revisarPartido(
            { ...m.vivo, id: m.id, kickoff: m.kickoff },
            m.vivoEstado,
            rec.vivoTipos || {},
            {
              store,
              fetchImpl,
              ahora: now,
              // V125 · Cómo va otro partido del mismo cupón con lo que ya se vio en ESPN (si no, lo que dijo la app).
              otroEstado: (o) => {
                const lin = (rec.matches || []).find((x) => x.id === o.id)?.vivoEstado?.lin;
                if (!lin || !o.ids?.length) return null;
                if (o.ids.some((id) => lin[id] === "pasada")) return "lost";
                if (o.e === "pend" && o.ids.every((id) => lin[id] === "ok")) return "won";
                return null;
              },
            },
          );
        } catch {
          continue;
        }
        if (!r.disponible) {
          m.vivoEstado = { ...(m.vivoEstado || {}), visto: now };
          changed = true;
          continue;
        }
        // V112 · También el marcador, el minuto y el estado de ESPN (para el widget).
        m.vivoEstado = {
          ...r.nuevo,
          visto: now,
          marcador: Array.isArray(r.marcador) ? r.marcador : null,
          detalle: clean(r.detalle, 40),
          estado: r.final ? "post" : ["pre", "in", "post"].includes(r.estado) ? r.estado : "pre",
        };
        changed = true;
        for (const [i, ev] of r.eventos.entries()) {
          // V107 · Si ya llegó «🔴 Empezó» por la hora, no se repite con el de ESPN.
          if (ev.inicio && m.startSent) continue;
          // V129 · La copia de otro cupón no se envía, pero queda en el historial para que la app la marque.
          if (!ev.gemela) {
            if (!(await reclamar(store, key, [m.id, ev.tipo, ev.titulo, ev.texto].join("|"), now))) continue;
            opts = opts || (await pushOptions(store));
            const res = await send(
              rec.subscription,
              {
                title: ev.titulo,
                body: ev.texto,
                // V107 · El marcador (empezó, goles, descanso, final) usa una etiqueta por partido: se reemplaza.
                tag: ev.marcador ? `kal-marcador-${m.id}` : `kal-vivo-${m.id}-${ev.tipo}-${now}-${i}`,
                url: "/?vista=calendar",
              },
              opts,
            );
            if (res === "gone") {
              gone = true;
              break;
            }
            anotar(rec, res, ev.titulo);
          }
          rec.vivoHist = [
            {
              tipo: ev.tipo,
              titulo: ev.titulo,
              texto: ev.texto,
              at: now + i,
              ...(ev.mercado ? { mercado: ev.mercado, resultado: ev.resultado, valor: ev.valor } : {}),
              ...(ev.clave ? { clave: ev.clave } : {}),
              ...(ev.gemela ? { gemela: true } : {}),
            },
            ...(rec.vivoHist || []),
          ].slice(0, 30);
        }
        // Si hubo avisos, se guarda ya: si la vuelta se corta después, no se repiten.
        if (r.eventos.length) await store.put(key, rec);
      }
    if (gone) {
      await enterrar(key);
      continue;
    }
    const kept = (rec.matches || []).filter((m) => m.kickoff > now - 4 * 3600000);
    if (kept.length !== (rec.matches || []).length) {
      rec.matches = kept;
      changed = true;
    }
    if (changed) await store.put(key, rec);
  }
  const res = { telefonos: keys.length, enviados, revisados, fallidos, plan };
  await store.put("config/vuelta", { at: now, ...res }).catch(() => {});
  return res;
}
