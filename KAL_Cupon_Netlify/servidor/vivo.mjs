// V73 · Avisos durante el partido, con datos de la API pública de ESPN (gratis, sin clave).
//   POST /api/vivo { partidos: [...], estados: { id: estado }, tipos: { alineacion, ausente, roja, linea, oficial, contra } }
// Cada partido: { id, home, away, date (AAAA-MM-DD), kickoff (ISO), apuesta: "home"|"away"|null,
//   lineas: [{ id, texto, cat, dir, line, lado, jugador }] }  (lo arma la app con sus propios lectores de mercados).
// Responde { resultados: [{ id, disponible, estado, detalle, marcador, eventos: [{ tipo, titulo, texto }], nuevo }] }.
// `nuevo` es el estado que la app guarda y manda la próxima vez: así un aviso no se repite.
// Solo se consultan partidos desde 90 min antes hasta 3 h 30 min después del inicio, y cada partido se pide a ESPN
// como mucho una vez por minuto (se comparte entre todos los que lo consulten). Nada se inventa: si ESPN no trae un
// dato (por ejemplo, córners), ese aviso no se da.
import { buscarEspn, pedir, resumir, orientar } from "./estadisticas.mjs";

const ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/";
const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });
const memoria = globalThis.__kalVivo || (globalThis.__kalVivo = new Map());

export const TIPOS = [
  "alineacion",
  "ausente",
  "roja",
  "cambio",
  "punto",
  "linea",
  "completo",
  "cashout",
  "ganado",
  "marcador",
  "oficial",
  "contra",
  "perdido",
];
const MAX_PARTIDOS = 6;
const ANTES = 90 * 60000,
  DESPUES = 210 * 60000;

const texto = (v, n) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f]/g, " ")
    .slice(0, n);
// Nombre sin tildes ni signos, en minúsculas, en palabras.
const palabras = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(" ")
    .filter((w) => w.length > 1);
// ¿Es el mismo jugador? Coincide un apellido y, si hay más palabras, al menos otra (nombre o inicio del nombre).
// El apellido es la última palabra o, con nombre completo de 3+ palabras, la penúltima: las casas escriben los dos
// apellidos («Nicolas Paz Martinez») y ESPN el nombre corto («Nico Paz»).
export function mismoJugador(apuesta, espn) {
  const a = palabras(apuesta),
    b = palabras(espn);
  if (!a.length || !b.length) return false;
  const igual = (w, x) => x === w || (w.length >= 3 && x.startsWith(w)) || (x.length >= 3 && w.startsWith(x));
  // Con el apellido ya igual, el nombre basta con que empiece igual (3 letras): Alejandro = Álex, Daniel = Dani.
  const nombre = (w, x) => igual(w, x) || (w.length >= 3 && x.length >= 3 && w.slice(0, 3) === x.slice(0, 3));
  const apellidos = a.length >= 3 ? [a.at(-1), a.at(-2)] : [a.at(-1)];
  for (const ap of apellidos) {
    if (!b.includes(ap)) continue;
    if (a.length === 1) return true;
    const resto = a.filter((w) => w !== ap);
    if (resto.some((w) => b.some((x) => x !== ap && nombre(w, x)))) return true;
  }
  return a.length > 1 && b.join(" ").includes(a.join(" "));
}

// Valor actual de una línea. null si ESPN no trae ese dato.
function valorLinea(d, l) {
  const eq = (lado) => (lado === "home" ? d.local : d.visitante);
  const tarjetas = (x) =>
    x?.amarillas == null && x?.rojas == null ? null : (x.amarillas || 0) + 2 * (x.rojas || 0);
  if (l.jugador) {
    const j = d.jugadores.find((x) => mismoJugador(l.jugador, x.nombre));
    if (!j) return null;
    const de = (x) =>
      ({
        goles: x.goles,
        remates: x.tiros,
        "a puerta": x.aPuerta,
        faltas: x.faltas,
        paradas: x.paradas,
        tarjetas: tarjetas(x),
      })[l.cat] ?? null;
    let v = de(j);
    if (v == null) return null;
    // V130 · Partido guardado por una app vieja (no dice si es «y suplente»): si salió de cambio y no alcanzó,
    // no se sabe; no se da por perdido ni al final.
    if (
      l.supl === undefined &&
      !conSuplente(l) &&
      l.dir === "over" &&
      !(v > l.line) &&
      (d.eventos || []).some((e) => e.t === "cambio" && mismoJugador(l.jugador, e.sale))
    )
      return null;
    // V129 · «y suplente»: suma lo del que entró. Si ESPN no trae su dato y no alcanza, no se sabe (null).
    let falta = false;
    for (const nombre of relevos(d, l)) {
      const s = d.jugadores.find((x) => mismoJugador(nombre, x.nombre)),
        w = s ? de(s) : null;
      if (w == null) falta = true;
      else v += w;
    }
    return falta && !(v > l.line) ? null : v;
  }
  const campo = (x) =>
    l.cat === "goles"
      ? x?.goles
      : l.cat === "córners"
        ? x?.corners
        : l.cat === "tarjetas"
          ? tarjetas(x)
          : l.cat === "remates"
            ? x?.tiros
            : l.cat === "a puerta"
              ? x?.aPuerta
              : l.cat === "faltas"
                ? x?.faltas
                : null;
  if (l.lado === "home" || l.lado === "away") return campo(eq(l.lado)) ?? null;
  const a = campo(d.local),
    b = campo(d.visitante);
  return a == null || b == null ? null : a + b;
}
// V120 · Siglas de 3 letras para los avisos («Liverpool» → LIV, «Manchester City» → MCI, «Paris Saint-Germain» → PSG).
const RELLENO = new Set(
  "fc cf cd sd ud ad sc ca ac as ss afc club de del la el uniao união deportivo futbol fútbol calcio al kv sv fk sk nk bk if".split(
    " ",
  ),
);
// V123 · «Cupón 20/12/2026» ya dice «Cupón»: no se repite («Cupón Cupón 20/12/2026»).
export function cupon(nombre) {
  const n = String(nombre || "").trim() || "sin nombre";
  return /^cup[oó]n\b/i.test(n) ? n : "Cupón " + n;
}
export function sigla(nombre) {
  const ws = String(nombre || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const util = ws.filter((w) => !RELLENO.has(w.toLowerCase()) && !/^\d+$/.test(w));
  const b = util.length ? util : ws;
  if (!b.length) return "?";
  // V124 · «Atlético Madrid» → ATM (no AMA), como se conoce.
  if (b.length === 2 && /^atletico$/i.test(b[0])) return ("AT" + b[1][0]).toUpperCase();
  const t =
    b.length >= 3
      ? b
          .slice(0, 3)
          .map((w) => w[0])
          .join("")
      : b.length === 2
        ? b[0][0] + b[1].slice(0, 2)
        : b[0].slice(0, 3);
  return t.toUpperCase();
}
// V124 · Mercado corto en los avisos: «Total Tiros De Esquina Más de 5.5» → «Córners Más de 5.5»,
// «Total Más de 1,5» / «Total de goles Más de 1.5» → «Goles Más de 1,5». Lo de jugadores y equipos, igual.
export function mercadoCorto(l) {
  const t = String(l?.texto || "").trim();
  if (l?.jugador || l?.lado) return t;
  if (l?.cat === "córners")
    return t.replace(/^total( de)?( tiros de esquina| c[oó]rners)?\b\s*/i, "Córners ");
  if (l?.cat === "goles") return t.replace(/^total( de goles)?\b\s*/i, "Goles ");
  return t;
}
// V120 · Nombre corto de un jugador: «Alexander Isak» → «A. Isak».
export function jugadorCorto(n) {
  const ws = String(n || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return ws.length > 1 ? ws[0][0] + ". " + ws.slice(1).join(" ") : ws[0] || "";
}
// V120 · «2 goles», «1 gol», «3 remates a puerta».
function unidad(cat, v) {
  const plural =
    {
      goles: "goles",
      córners: "córners",
      tarjetas: "tarjetas",
      remates: "remates",
      "a puerta": "remates a puerta",
      faltas: "faltas",
      paradas: "paradas",
    }[cat] || "";
  if (!plural) return String(v);
  const uno = {
    goles: "gol",
    córners: "córner",
    tarjetas: "tarjeta",
    remates: "remate",
    "remates a puerta": "remate a puerta",
    faltas: "falta",
    paradas: "parada",
  }[plural];
  return `${v} ${v === 1 ? uno : plural}`;
}
// V120 · «L 500» o «L 412.50».
const lempiras = (n) =>
  "L " + (Math.round(n * 100) % 100 ? (Math.round(n * 100) / 100).toFixed(2) : String(Math.round(n)));
const minuto = (detalle) => Number(String(detalle || "").match(/(\d+)'/)?.[1]) || null;

function conGolesAlDia(d) {
  if (!Array.isArray(d.goles) || !d.goles.length) return d;
  const n = (lado) => d.goles.filter((g) => g.lado === lado).length;
  const fix = (x, lado) => (x && x.goles != null && n(lado) > Number(x.goles) ? { ...x, goles: n(lado) } : x);
  return { ...d, local: fix(d.local, "home"), visitante: fix(d.visitante, "away") };
}
// Compara lo de ahora con lo que ya se avisó. Devuelve los avisos nuevos y el estado a guardar.
// V125 · Aviso al terminar el partido, por cupón (como lo pediste):
//   «Completo ✅ · Pendiente 2 partidos»  ·  «Incompleto ❌ · 1 partido perdido»
// Una línea de este partido: ganada, perdida o sin dato (ESPN no trae ese número → «Por confirmar ⏳»).
function resultadoTabla(d, l) {
  // V135 · «mitad»: la misma tabla, con los goles del primer tiempo.
  const campo = l?.cat === "mitad" ? "goles1t" : "goles",
    gh = d?.local?.[campo],
    ga = d?.visitante?.[campo];
  if (!l?.tabla || !Number.isInteger(gh) || !Number.isInteger(ga)) return null;
  const c = l.tabla[Math.min(gh, 9) * 10 + Math.min(ga, 9)];
  // Con 10 o más goles de un lado la tabla no alcanza: no se afirma nada.
  if (gh > 9 || ga > 9) return null;
  return c === "w" ? "won" : c === "l" ? "lost" : c === "v" ? "void" : null;
}
function estadoFinal(d, nuevo, l) {
  if (!l) return null;
  if (l.cat === "resultado" || l.cat === "mitad") {
    const r = resultadoTabla(d, l);
    return r === "void" ? "won" : r;
  }
  const v = valorLinea(d, l);
  if (l.dir === "over") return nuevo.lin[l.id] === "ok" ? "won" : v != null ? "lost" : null;
  return nuevo.lin[l.id] === "pasada" ? "lost" : v != null && v <= l.line ? "won" : null;
}
export function resumenFinal(d, p, nuevo, otroEstado) {
  const lin = new Map((p.lineas || []).map((l) => [l.id, l]));
  const filas = (p.perd || []).map((c) => {
    const est = c.ids.map((id) => estadoFinal(d, nuevo, lin.get(id)));
    const sinRevisar = (c.n || 0) > c.ids.length;
    const aqui =
      !c.ids.length && !sinRevisar
        ? c.e || null
        : est.includes("lost")
          ? "lost"
          : !sinRevisar && est.every((e) => e === "won")
            ? "won"
            : null;
    const otros = (c.otros || []).map((o) => (otroEstado ? otroEstado(o) : null) || o.e);
    const pend = otros.filter((e) => e === "pend").length,
      perdidos = otros.filter((e) => e === "lost").length + (aqui === "lost" ? 1 : 0);
    const partidos = (n) => `${n} partido${n === 1 ? "" : "s"}`;
    const t =
      aqui === "won"
        ? `Completo ✅ · ${pend ? `Pendiente ${partidos(pend)}` : "Sin partidos pendientes"}`
        : aqui === "lost"
          ? `Incompleto ❌ · ${partidos(perdidos)} perdido${perdidos === 1 ? "" : "s"}`
          : `Por confirmar ⏳ · ${pend ? `Pendiente ${partidos(pend)}` : "falta anotar datos"}`;
    return { nombre: c.nombre, t };
  });
  if (!filas.length) return "";
  return filas.length === 1 ? filas[0].t : filas.map((f) => `${cupon(f.nombre)}: ${f.t}`).join("\n");
}
const conSuplente = (l) => l.supl === true || /suplente/i.test(l.texto || "");
// V129 · El jugador apostado y, en «y suplente», quien entró por él (y por ese, si también salió).
function relevos(d, l) {
  const out = [];
  let quien = l.jugador;
  for (let i = 0; i < 3 && conSuplente(l); i++) {
    const ev = (d.eventos || []).find((e) => e.t === "cambio" && mismoJugador(quien, e.sale));
    if (!ev?.jugador || out.includes(ev.jugador)) break;
    out.push((quien = ev.jugador));
  }
  return out;
}
// V128 · ¿Ya no puede sumar? Roja (siempre), o cambio si la apuesta es solo de él (sin «suplente»).
function salioDe(d, l) {
  const roja = (d.eventos || []).find(
    (e) => e.t === "roja" && [l.jugador, ...relevos(d, l)].some((n) => mismoJugador(n, e.jugador)),
  );
  if (roja) return { ev: roja, roja: true };
  const sale = (d.eventos || []).find((e) => e.t === "cambio" && mismoJugador(l.jugador, e.sale));
  // V130 · Solo se pierde si la app confirmó que es «solo él» (supl false).
  return sale && l.supl === false && !conSuplente(l) ? { ev: sale, roja: false } : null;
}
export function detectar(previo, d0, p, tipos = {}, { otroEstado } = {}) {
  // V119 · El marcador de ESPN a veces llega después que el gol en la lista: se usa el mayor de los dos para todo
  // (líneas, «a punto», títulos).
  const d = d0 ? conGolesAlDia(d0) : d0;
  const ant = previo && typeof previo === "object" ? previo : {};
  const nuevo = {
    alin: !!ant.alin,
    aus: Array.isArray(ant.aus) ? [...ant.aus] : [],
    rojas: Array.isArray(ant.rojas) ? [...ant.rojas] : [0, 0],
    lin: { ...(ant.lin || {}) },
    fin: !!ant.fin,
    contra: !!ant.contra,
    cambios: Array.isArray(ant.cambios) ? [...ant.cambios] : [],
    punto: Array.isArray(ant.punto) ? [...ant.punto] : [],
    completos: Array.isArray(ant.completos) ? [...ant.completos] : [],
    cash: Array.isArray(ant.cash) ? [...ant.cash] : [],
    inicio: !!ant.inicio,
    descanso: !!ant.descanso,
    golesVistos: Array.isArray(ant.golesVistos) ? [...ant.golesVistos] : null,
    perd: Array.isArray(ant.perd) ? [...ant.perd] : [],
  };
  const eventos = [];
  // Si la primera vez que se mira el partido ya terminó, solo se da el resultado (no una lluvia de avisos viejos).
  const tarde = d.final && !Object.keys(ant).length;
  const quiere = (t) => tipos[t] !== false && (!tarde || t === "oficial" || t === "completo");
  const avisar = (tipo, titulo, cuerpo, extra = {}) =>
    quiere(tipo) && eventos.push({ tipo, titulo, texto: cuerpo, ...extra });
  const nombre = `${p.home} vs ${p.away}`;
  // V120 · Los avisos usan siglas: «LIV vs TOT», «LIV 1-0 TOT».
  const sH = sigla(p.home),
    sA = sigla(p.away),
    ab = `${sH} vs ${sA}`;
  // V119 · El marcador de ESPN a veces llega después que el gol en la lista: nunca menos goles que los de la lista
  // (antes el aviso del gol de Brentford decía «Brentford 0-0»).
  const enLista = (lado) => (Array.isArray(d.goles) ? d.goles.filter((g) => g.lado === lado).length : 0);
  const goles = (x, lado) => {
    const n = enLista(lado);
    return x?.goles == null ? (n ? n : "?") : Math.max(Number(x.goles) || 0, n);
  };
  const marcadorCorto = `${goles(d.local, "home")}-${goles(d.visitante, "away")}`;
  const marcador = `${p.home} ${marcadorCorto} ${p.away}`;
  const abMarc = `${sH} ${marcadorCorto} ${sA}`;
  const conMin = (x) => x + (minuto(d.detalle) ? ` · ${minuto(d.detalle)}'` : "");
  // V119 · El mismo mercado escrito distinto en dos cupones («Total Más de 1,5» y «Total de goles Más de 1.5»)
  // cuenta una vez en los resúmenes y avisa una sola vez «a punto».
  const igual = (l) => [l.cat, l.lado || "", l.jugador || "", l.dir, l.line, l.supl ? "s" : ""].join("|");
  const jugando = d.estado === "in" || d.final;
  const fuera = (l) => (l.jugador ? salioDe(d, l) : null);
  // V129 · Repara lo que la V128 dio por perdido: un «y suplente» sin roja no se pierde por el cambio.
  for (const l of p.lineas || [])
    if (l.jugador && l.dir === "over" && nuevo.lin[l.id] === "pasada" && !fuera(l)) {
      delete nuevo.lin[l.id];
      const cids = (p.perd || []).filter((c) => c.ids.includes(l.id)).map((c) => c.cid);
      nuevo.perd = nuevo.perd.filter((x) => !cids.includes(x));
    }
  const unicas = () => {
    const u = new Map();
    for (const l of p.lineas || []) if (!u.has(igual(l))) u.set(igual(l), l);
    return [...u.values()];
  };
  const cuantos = (n) => `${n} mercado${n === 1 ? "" : "s"}`;

  // Alineaciones (y jugadores de tus mercados que no salen de titulares).
  const titulares = (lado) => d.jugadores.filter((j) => j.lado === lado && j.titular).length;
  if (!nuevo.alin && titulares("home") >= 11 && titulares("away") >= 11) {
    nuevo.alin = true;
    // V120 · Un solo aviso con los onces y cómo quedó cada jugador de tus mercados
    // («A. Isak ✅ titular · N. Paz 🪑 banco · J. Pérez ❓ no aparece»).
    const vistos = new Set(),
      estados = [];
    let problema = false;
    for (const l of p.lineas || []) {
      if (!l.jugador || vistos.has(l.jugador)) continue;
      vistos.add(l.jugador);
      const j = d.jugadores.find((x) => mismoJugador(l.jugador, x.nombre));
      const quien = jugadorCorto(l.jugador);
      if (j?.titular) {
        estados.push(`${quien} ✅ titular`);
        continue;
      }
      if (!nuevo.aus.includes(l.jugador)) nuevo.aus.push(l.jugador);
      problema = true;
      // En el banco (o ya entró): seguro. Si no aparece con ningún nombre parecido, no se afirma que no juega:
      // puede estar con otro nombre en ESPN (apodos: «Isco», «Cucho») o fuera de la convocatoria.
      const enBanco = j || (d.banco || []).some((n) => mismoJugador(l.jugador, n));
      estados.push(enBanco ? `${quien} 🪑 banco` : `${quien} ❓ no aparece`);
    }
    const lista = estados.length
      ? estados.slice(0, 6).join(" · ") + (estados.length > 6 ? ` · +${estados.length - 6}` : "")
      : "Onces iniciales confirmados.";
    // Antes de empezar: siempre (si quieres «alineaciones»). Ya empezado, solo si algún jugador tuyo no es titular.
    if (d.estado === "pre" && quiere("alineacion")) avisar("alineacion", `👥 Onces · ${ab}`, lista);
    else if (problema) avisar("ausente", `👥 Onces · ${ab}`, lista);
  }
  // Rojas.
  ["home", "away"].forEach((lado, i) => {
    const r = (lado === "home" ? d.local : d.visitante)?.rojas;
    if (r == null || !jugando) return;
    if (r > nuevo.rojas[i]) {
      // V120 · Con el nombre del expulsado (el último de ese equipo en los eventos de ESPN).
      const ev = (d.eventos || []).filter((e) => e.t === "roja" && e.lado === lado).at(-1);
      const eq = lado === "home" ? sH : sA;
      avisar(
        "roja",
        `🟥 Roja · ${ev?.jugador ? `${jugadorCorto(ev.jugador)} (${eq})` : eq}`,
        `${abMarc}${ev?.min ? " · " + ev.min : minuto(d.detalle) ? ` · ${minuto(d.detalle)}'` : ""}`,
      );
      nuevo.rojas[i] = r;
    }
  });
  // V87 · Cambios de los jugadores de tus mercados: sale (y quién entra: cuenta para «incl. suplente») o entra.
  if (jugando) {
    const vistos = new Set();
    for (const l of p.lineas || []) {
      if (!l.jugador || vistos.has(l.jugador)) continue;
      vistos.add(l.jugador);
      const ev = (d.eventos || []).find(
        (e) => e.t === "cambio" && (mismoJugador(l.jugador, e.sale) || mismoJugador(l.jugador, e.jugador)),
      );
      if (!ev) continue;
      const sale = mismoJugador(l.jugador, ev.sale),
        clave = (sale ? "s:" : "e:") + l.jugador;
      if (nuevo.cambios.includes(clave)) continue;
      nuevo.cambios.push(clave);
      // V124 · Si todos sus mercados ya se decidieron (p. ej. «Más de 0.5» ya cumplido), el cambio no cambia nada:
      // no se avisa (salvo «incl. suplente», que pasa al que entra).
      const suyas = (p.lineas || []).filter((x) => x.jugador === l.jugador);
      if (suyas.every((x) => nuevo.lin[x.id])) continue;
      // V120 · «🔁 Cambio de jugador» · «Entra A. Isak (60') · Remates (0.5+)».
      if (sale)
        avisar(
          "cambio",
          "🔁 Cambio de jugador",
          `Sale ${jugadorCorto(l.jugador)} (${ev.min}) · ${l.texto}${
            conSuplente(l) && ev.jugador
              ? ` · Entra ${jugadorCorto(ev.jugador)}: cuenta para tu «incl. suplente»`
              : ""
          }`,
        );
      else
        avisar("cambio", "🔁 Cambio de jugador", `Entra ${jugadorCorto(l.jugador)} (${ev.min}) · ${l.texto}`);
    }
  }
  // V95 · 🔥 A punto: a un «Más de» le falta 1 (solo en juego, una vez por línea; no para «marca gol», que empieza así).
  if (d.estado === "in")
    for (const l of p.lineas || []) {
      if (
        l.dir !== "over" ||
        l.cat === "jugador" ||
        !(l.line >= 1) ||
        nuevo.lin[l.id] ||
        nuevo.punto.includes(l.id)
      )
        continue;
      const v = valorLinea(d, l);
      if (v == null || !(v <= l.line && v + 1 > l.line)) continue;
      // V128 · Si el jugador ya no está en la cancha (expulsado o sustituido), no hay «falta 1».
      if (l.jugador && fuera(l)) continue;
      nuevo.punto.push(l.id);
      // Las copias del mismo mercado (otros cupones) quedan avisadas con este.
      const gemelas = (p.lineas || []).filter((x) => x.id !== l.id && igual(x) === igual(l));
      gemelas.forEach((x) => nuevo.punto.includes(x.id) || nuevo.punto.push(x.id));
      if (gemelas.some((x) => (ant.punto || []).includes(x.id))) continue;
      // V120 · El mercado en el título: «🎯 Falta 1 · Más de 1.5 goles» · «LIV 1-0 TOT · 34'».
      avisar("punto", `🎯 Falta 1 · ${mercadoCorto(l)}`, conMin(abMarc), { mercado: l.id, valor: v });
    }
  // Líneas de tus mercados.
  if (jugando)
    for (const l of p.lineas || []) {
      if (nuevo.lin[l.id]) continue;
      const v = valorLinea(d, l);
      if (v == null || !(v > l.line)) continue;
      nuevo.lin[l.id] = l.dir === "over" ? "ok" : "pasada";
      const cuenta = `(${unidad(l.cat, v)}) · ${ab}`;
      // V75 · Con «mercado» y «resultado» la app marca sola tu mercado (una línea alcanzada ya no se deshace).
      const extra = { mercado: l.id, resultado: l.dir === "over" ? "won" : "lost", valor: v };
      // V124 · «Toni Martinez: Más de 1.5 · Cumplida» (sin dos «:» seguidos).
      const sep = l.texto.includes(":") ? " · " : ": ";
      if (l.dir === "over")
        avisar("linea", "✅ Línea ganada", `${mercadoCorto(l)}${sep}Cumplida ${cuenta}`, extra);
      else {
        avisar("linea", "❌ Línea perdida", `${mercadoCorto(l)}${sep}Perdida ${cuenta}`, extra);
        // V120 · ❌ Cupón perdido: esta línea era de un cupón abierto (una vez por cupón).
        for (const c of p.perd || []) {
          if (!c.ids.includes(l.id) || nuevo.perd.includes(c.cid)) continue;
          nuevo.perd.push(c.cid);
          avisar(
            "perdido",
            `${cupon(c.nombre)} Perdido ❌`,
            c.apuesta ? `📉 Pérdida neta -${lempiras(c.apuesta)}` : `📉 ${l.texto} · ${ab}`,
            { clave: c.cid },
          );
        }
      }
    }
  // V128 · Jugador expulsado o sustituido sin haber llegado a su «Más de» (remates, a puerta, goles, faltas…):
  // ya no puede sumar → el mercado se pierde (y el cupón). «Incl. suplente» sigue con el que entra (solo si es
  // cambio; con roja no entra nadie). Se espera 3 minutos desde la salida (o el final) para que ESPN cuente lo último.
  if (jugando) {
    const cur = minuto(d.detalle),
      descanso = /^(HT|Half ?time|Descanso|Medio tiempo)/i.test(String(d.detalle || ""));
    for (const l of p.lineas || []) {
      // Solo remates y remates a puerta (lo que pediste).
      if (!l.jugador || l.dir !== "over" || !["remates", "a puerta"].includes(l.cat) || nuevo.lin[l.id])
        continue;
      const f = fuera(l);
      if (!f) continue;
      const { ev, roja } = f;
      const m = minuto(ev.min);
      if (!d.final && !descanso && !(m && cur && cur - m >= 3)) continue;
      const v = valorLinea(d, l);
      if (v == null || v > l.line) continue;
      nuevo.lin[l.id] = "pasada";
      const sep = l.texto.includes(":") ? " · " : ": ";
      avisar(
        "linea",
        "❌ Línea perdida",
        `${mercadoCorto(l)}${sep}${roja ? "expulsado" : "sustituido"}${ev.min ? " en el " + ev.min : ""} con ${unidad(l.cat, v)} · ${ab}`,
        { mercado: l.id, resultado: "lost", valor: v },
      );
      for (const c of p.perd || []) {
        if (!c.ids.includes(l.id) || nuevo.perd.includes(c.cid)) continue;
        nuevo.perd.push(c.cid);
        avisar(
          "perdido",
          `${cupon(c.nombre)} Perdido ❌`,
          c.apuesta ? `📉 Pérdida neta -${lempiras(c.apuesta)}` : `📉 ${l.texto} · ${ab}`,
          { clave: c.cid },
        );
      }
    }
  }
  // V126 · Mercados de resultado (1X2, doble oportunidad…): al final, con su tabla y el marcador. Sin aviso propio
  // (lo dice el aviso del final), pero si era de un cupón abierto y se perdió, llega «Cupón X Perdido ❌».
  // Los del primer tiempo se saben desde el descanso.
  if (d.final || Number.isInteger(d.local?.goles1t))
    for (const l of p.lineas || []) {
      if (!(l.cat === "mitad" || (l.cat === "resultado" && d.final)) || nuevo.lin[l.id]) continue;
      const r = resultadoTabla(d, l);
      if (!r) continue;
      nuevo.lin[l.id] = r === "lost" ? "pasada" : "ok";
      if (r !== "lost") continue;
      for (const c of p.perd || []) {
        if (!c.ids.includes(l.id) || nuevo.perd.includes(c.cid)) continue;
        nuevo.perd.push(c.cid);
        avisar(
          "perdido",
          `${cupon(c.nombre)} Perdido ❌`,
          c.apuesta ? `📉 Pérdida neta -${lempiras(c.apuesta)}` : `📉 ${l.texto} · ${ab}`,
          { clave: c.cid },
        );
      }
    }
  // V103 · ✅ Mercados completados: todos los mercados pendientes de un cupón en este partido ya se ganaron.
  // La app solo manda el grupo si todos sus mercados pendientes se pueden seguir con ESPN y ninguno está perdido o nulo.
  // «Más de»: línea alcanzada. «Menos de»: solo al final, si ESPN trae el número y no pasó la línea.
  if (jugando)
    for (const g of p.grupos || []) {
      if (nuevo.completos.includes(g.id)) continue;
      const ok = g.ids.every((id) => {
        const l = (p.lineas || []).find((x) => x.id === id);
        if (!l) return false;
        if (l.cat === "resultado") return d.final && estadoFinal(d, nuevo, l) === "won";
        if (l.cat === "mitad") return estadoFinal(d, nuevo, l) === "won";
        if (l.dir === "over") return nuevo.lin[id] === "ok";
        if (!d.final || nuevo.lin[id]) return false;
        const v = valorLinea(d, l);
        return v != null && v <= l.line;
      });
      if (!ok) continue;
      nuevo.completos.push(g.id);
      // V125 · Al final, el aviso del resultado ya dice «Completo ✅» por cupón: no se manda otro igual.
      const yaEnFinal = d.final && !nuevo.fin && quiere("oficial") && (p.perd || []).length > 0;
      // V120 · «🏆 Partido finalizado» (o «Mercados cumplidos» si aún se juega) · «LIV 1-2 TOT · Cupón X ✅».
      if (!yaEnFinal)
        avisar(
          "completo",
          d.final ? "🏆 Partido finalizado" : "🏆 Mercados cumplidos",
          `${abMarc} · ${cupon(g.nombre)} ✅`,
          { clave: g.id },
        );
      // V110 · 🏆 Si era lo último del cupón (los demás partidos ya ganados), el cupón está ganado.
      if (g.ultimo && g.cid)
        // V120 · Como tu ejemplo: «Cupón XM56S Ganado ✅» · «🪙 Ganancia neta +L 500».
        avisar(
          "ganado",
          `${cupon(g.nombre)} Ganado ✅`,
          g.gana
            ? `🪙 Ganancia neta +${lempiras(g.bono ? g.gana : Math.max(0, g.gana - (g.apuesta || 0)))}`
            : `🪙 Se cumplieron todos sus mercados · ${ab}`,
          { clave: "gan|" + g.cid.replace(/^cash\|/, "") },
        );
    }
  // V108 · 💰 Cash out sugerido: este partido es lo último del cupón (los demás ya se ganaron) y solo le queda
  // 1 mercado por decidir. Una vez por cupón, solo con el partido en juego.
  if (jugando && d.estado === "in" && !d.final)
    for (const g of p.grupos || []) {
      if (!g.ultimo || !g.cid || nuevo.cash.includes(g.cid) || nuevo.completos.includes(g.id)) continue;
      const faltan = g.ids.filter((id) => nuevo.lin[id] !== "ok");
      if (faltan.length !== 1 || g.ids.some((id) => nuevo.lin[id] === "pasada")) continue;
      nuevo.cash.push(g.cid);
      // V120 · «💰 Cash Out · Cupón XM56S» · «Si gana L 412.50 · LIV 1-1 TOT · 80'».
      avisar(
        "cashout",
        `💰 Cash Out · ${cupon(g.nombre)}`,
        conMin(`${g.gana ? `Si gana ${lempiras(g.gana)} · ` : ""}${abMarc}`),
        { clave: g.cid },
      );
    }
  // Tu apuesta va en contra (desde el minuto 60).
  const min = minuto(d.detalle);
  if (d.estado === "in" && !nuevo.contra && p.apuesta && min >= 60) {
    const gh = d.local?.goles,
      ga = d.visitante?.goles;
    if (gh != null && ga != null) {
      const pierde = p.apuesta === "home" ? gh < ga : ga < gh;
      if (pierde) {
        nuevo.contra = true;
        avisar("contra", `📉 Va en contra · Gana ${p.apuesta === "home" ? p.home : p.away}`, conMin(abMarc));
      }
    }
  }
  // V107 · ⚽ Marcador en vivo: empezó, cada gol (minuto y autor), descanso. Todos con la misma etiqueta por partido
  // (marcador: true → tag kal-marcador-<id>): en la pantalla de bloqueo el nuevo reemplaza al anterior.
  const golesLista = Array.isArray(d.goles) ? d.goles : [];
  // V110 · En cada gol, cómo van tus mercados de este partido (los que ESPN puede seguir).
  // V119 · En su propia línea y sin «0 ✅» (antes «Dango Ouattara · Tus mercados: 0 ✅» parecía que el gol era
  // de tu mercado). Cada mercado cuenta una vez aunque esté en varios cupones.
  const resumenMios = () => {
    const unicos = new Map();
    for (const l of p.lineas || []) if (!unicos.has(igual(l))) unicos.set(igual(l), l);
    const lin = [...unicos.values()];
    if (!lin.length) return "";
    const ok = lin.filter((l) => nuevo.lin[l.id] === "ok").length,
      mal = lin.filter((l) => nuevo.lin[l.id] === "pasada").length,
      vivas = lin.length - ok - mal;
    const partes = [
      ok ? `${ok} ganado${ok > 1 ? "s" : ""} ✅` : "",
      mal ? `${mal} perdido${mal > 1 ? "s" : ""} ❌` : "",
      vivas ? `${vivas} en juego` : "",
    ].filter(Boolean);
    return `\n📋 Tus mercados: ${partes.join(" · ")}`;
  };
  const claveGol = (g) => String(g.min || "") + "|" + String(g.jugador || "") + "|" + String(g.lado || "");
  if (jugando) {
    if (d.estado === "in" && !nuevo.inicio) {
      nuevo.inicio = true;
      // Solo si lo vemos empezar (hasta el 10' y sin goles); si KAL lo empieza a mirar ya avanzado, no se dice «empezó».
      if ((minuto(d.detalle) || 0) <= 10 && !golesLista.length)
        avisar(
          "marcador",
          `▶️ ${ab}`,
          `Ya está en juego · ${cuantos(unicas().length)} activo${unicas().length === 1 ? "" : "s"}`,
          {
            marcador: true,
            inicio: true,
          },
        );
    }
    if (nuevo.golesVistos === null) {
      // Primera vez que se mira con el partido en juego: los goles que ya había no se avisan (no una lluvia).
      nuevo.golesVistos = golesLista.map(claveGol);
    } else
      for (const g of golesLista) {
        const k = claveGol(g);
        if (nuevo.golesVistos.includes(k)) continue;
        nuevo.golesVistos.push(k);
        const eq = g.lado === "home" ? p.home : g.lado === "away" ? p.away : "";
        const mio =
          g.jugador && (p.lineas || []).some((l) => l.jugador && mismoJugador(l.jugador, g.jugador));
        // V120 · «⚽ ¡Gol de Liverpool! 1-0» · «12' Bradley Barcola · LIV 1-0 TOT».
        avisar(
          "marcador",
          `⚽ ¡Gol${eq ? " de " + eq : ""}! ${marcadorCorto}`,
          `${g.min ? g.min + " " : ""}${g.jugador || "Gol"}${g.penal ? " (penal)" : ""}${g.propia ? " (en propia)" : ""}${mio ? " ⭐ tu jugador" : ""} · ${abMarc}`,
          { marcador: true, gol: true },
        );
      }
    if (
      d.estado === "in" &&
      !nuevo.descanso &&
      /^(HT|Half ?time|Descanso|Medio tiempo)/i.test(String(d.detalle || ""))
    ) {
      nuevo.descanso = true;
      const vivas = unicas().filter((l) => !nuevo.lin[l.id]).length;
      avisar("marcador", "☕ Descanso", `${abMarc}${vivas ? ` · ${cuantos(vivas)} en juego` : ""}`, {
        marcador: true,
      });
    }
  }
  // Resultado oficial, con el resumen de tus mercados que ESPN pudo comprobar.
  if (d.final && !nuevo.fin) {
    nuevo.fin = true;
    const r = resumenFinal(d, p, nuevo, otroEstado);
    if (r) avisar("oficial", abMarc, r, { marcador: true });
    else {
      const lin = p.lineas || [];
      const ok = lin.filter((l) => nuevo.lin[l.id] === "ok").length,
        mal = lin.filter((l) => nuevo.lin[l.id] === "pasada").length;
      avisar("oficial", abMarc, lin.length && (ok || mal) ? `Final · ${ok} ✅ · ${mal} ❌` : "Final", {
        marcador: true,
      });
    }
  }
  // V120 · Primero lo que pasó en la cancha (onces, empezó, gol) y después lo que causó (a punto, línea, cash out,
  // cupón): antes el «a punto» o el «cash out» llegaban antes que el gol que los provocó.
  const orden = (e) =>
    e.tipo === "alineacion" || e.tipo === "ausente"
      ? 0
      : e.inicio
        ? 1
        : e.gol
          ? 2
          : e.tipo === "oficial"
            ? 4
            : 3;
  eventos.sort((a, b) => orden(a) - orden(b));
  // V129 · El mismo mercado en dos cupones («1.5» y «1,5»): se marcan los dos, se avisa uno.
  const vistos = new Set();
  for (const e of eventos) {
    if (e.tipo !== "linea") continue;
    const l = (p.lineas || []).find((x) => x.id === e.mercado);
    if (!l) continue;
    const k = igual(l) + "|" + e.resultado;
    if (vistos.has(k)) e.gemela = true;
    else vistos.add(k);
  }
  return { eventos, nuevo };
}

// Resumen de ESPN de un partido (10 s en memoria; si ya terminó, se guarda como las estadísticas oficiales).
// V112f · Antes 1 minuto: con la revisión cada 15 s, el marcador solo cambiaba una vez por minuto (avisos lentos).
async function resumenVivo(id, { store, fetchImpl }) {
  const k = "vivo:" + id,
    hit = memoria.get(k);
  if (hit && hit.hasta > Date.now()) return hit.v;
  const oficial = store ? await store.get("est2:" + id).catch(() => null) : null;
  if (oficial) {
    memoria.set(k, { v: oficial, hasta: Infinity });
    return oficial;
  }
  const r = resumir(await pedir(ESPN + "summary?event=" + encodeURIComponent(id), fetchImpl));
  if (r.final && store) await store.put("est2:" + id, r).catch(() => {});
  memoria.set(k, { v: r, hasta: r.final ? Infinity : Date.now() + 10000 });
  if (memoria.size > 300) memoria.delete(memoria.keys().next().value);
  return r;
}

export function limpiarPartido(p) {
  if (!p || typeof p !== "object") return null;
  const home = texto(p.home, 80),
    away = texto(p.away, 80),
    date = String(p.date || ""),
    kickoff = Date.parse(p.kickoff);
  if (home.length < 2 || away.length < 2 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(kickoff))
    return null;
  const out = {
    id: texto(p.id, 120),
    home,
    away,
    date,
    kickoff,
    apuesta: p.apuesta === "home" || p.apuesta === "away" ? p.apuesta : null,
    lineas: (Array.isArray(p.lineas) ? p.lineas : [])
      .slice(0, 30)
      .map((l) => ({
        id: texto(l?.id, 160),
        texto: texto(l?.texto, 120),
        cat: texto(l?.cat, 20),
        dir: l?.dir === "under" ? "under" : "over",
        line: Number(l?.line),
        lado: l?.lado === "home" || l?.lado === "away" ? l.lado : null,
        jugador: l?.jugador ? texto(l.jugador, 60) : null,
        ...(typeof l?.supl === "boolean" && l?.jugador ? { supl: l.supl } : {}),
        // V126 · Mercado de resultado: tabla de 100 letras (marcador local 0-9 × visitante 0-9).
        ...(["resultado", "mitad"].includes(l?.cat) && /^[wlv]{100}$/.test(String(l?.tabla || ""))
          ? { tabla: l.tabla }
          : {}),
      }))
      .filter((l) => !["resultado", "mitad"].includes(l.cat) || l.tabla)
      .filter((l) => l.id && Number.isFinite(l.line)),
  };
  // V103 · Grupos por cupón (para «Mercados completados»): solo con ids que estén en las líneas.
  const ids = new Set(out.lineas.map((l) => l.id));
  out.grupos = [];
  for (const g of (Array.isArray(p.grupos) ? p.grupos : []).slice(0, 10)) {
    const gi = (Array.isArray(g?.ids) ? g.ids : []).map((x) => texto(x, 160));
    // Si falta alguno de sus mercados en las líneas, el grupo no se puede comprobar entero: no se manda.
    if (!texto(g?.id, 160) || !gi.length || !gi.every((x) => ids.has(x))) continue;
    const gr = { id: texto(g.id, 160), nombre: texto(g?.nombre, 60) || "sin nombre", ids: gi };
    // V108 · Para el cash out: ¿es lo último del cupón?, su clave y lo que pagaría.
    if (g.ultimo === true && texto(g.cid, 120)) {
      gr.ultimo = true;
      gr.cid = texto(g.cid, 120);
      const gana = Number(g.gana);
      if (Number.isFinite(gana) && gana > 0 && gana < 1e8) gr.gana = gana;
    }
    // V120 · Para «Ganancia neta»: lo apostado (y si es bono, que no resta la apuesta).
    const ap = Number(g.apuesta);
    if (Number.isFinite(ap) && ap > 0 && ap < 1e8) gr.apuesta = ap;
    if (g.bono === true) gr.bono = true;
    out.grupos.push(gr);
  }
  // V120 · Cupones abiertos con mercados en este partido (para «❌ Cupón perdido»): solo ids de las líneas.
  out.perd = [];
  for (const c of (Array.isArray(p.perd) ? p.perd : []).slice(0, 10)) {
    const ci = (Array.isArray(c?.ids) ? c.ids : []).map((x) => texto(x, 160)).filter((x) => ids.has(x));
    // V125 · Sin mercados pendientes aquí, solo vale con su estado en la app (para el aviso del final).
    const eApp = ["won", "lost"].includes(c?.e) ? c.e : null;
    if (!texto(c?.cid, 120) || (!ci.length && !eApp)) continue;
    const ap = Number(c.apuesta);
    out.perd.push({
      cid: texto(c.cid, 120),
      nombre: texto(c?.nombre, 60) || "sin nombre",
      ids: ci,
      ...(ci.length ? {} : { e: eApp }),
      ...(Number.isInteger(c?.n) && c.n >= ci.length && c.n < 100 ? { n: c.n } : {}),
      // V125 · Los otros partidos del cupón: su id, cómo iban en la app y sus mercados pendientes.
      otros: (Array.isArray(c?.otros) ? c.otros : []).slice(0, 25).map((o) => ({
        id: texto(o?.id, 120),
        e: ["won", "lost", "pend"].includes(o?.e) ? o.e : "pend",
        ids: (Array.isArray(o?.ids) ? o.ids : []).slice(0, 20).map((x) => texto(x, 160)),
      })),
      ...(Number.isFinite(ap) && ap > 0 && ap < 1e8 ? { apuesta: ap } : {}),
    });
  }
  return out;
}

// Revisa un partido: lo busca en ESPN, lee cómo va y detecta los avisos nuevos.
export async function revisarPartido(
  p,
  previo,
  tipos,
  { store, fetchImpl = fetch, ahora = Date.now(), otroEstado } = {},
) {
  if (ahora < p.kickoff - ANTES || ahora > p.kickoff + DESPUES)
    return { id: p.id, disponible: false, motivo: "fuera de horario", eventos: [], nuevo: previo || {} };
  // El partido de ESPN se busca una vez; luego se recuerda su id en el estado.
  const m = previo?.espnId
    ? { m: { id: String(previo.espnId) }, swapped: !!previo.espnSwap }
    : await buscarEspn(p.home, p.away, p.date, fetchImpl);
  if (!m)
    return {
      id: p.id,
      disponible: false,
      motivo: "ESPN no tiene este partido",
      eventos: [],
      nuevo: previo || {},
    };
  const d = orientar(await resumenVivo(m.m.id, { store, fetchImpl }), m.swapped);
  const { eventos, nuevo } = detectar(previo, d, p, tipos, { otroEstado });
  nuevo.espnId = String(m.m.id);
  nuevo.espnSwap = !!m.swapped;
  const g = (x) => (x?.goles == null ? null : x.goles);
  return {
    id: p.id,
    disponible: true,
    estado: d.estado,
    final: d.final,
    detalle: d.detalle,
    marcador: [g(d.local), g(d.visitante)],
    eventos,
    nuevo,
  };
}

export async function vivo(request, { store, fetchImpl = fetch, ahora = () => Date.now() } = {}) {
  if (request.method !== "POST") return reply(405, { error: "Usa POST." });
  const body = await request.json().catch(() => null);
  if (!body || !Array.isArray(body.partidos)) return reply(400, { error: "Faltan los partidos." });
  const tipos = {};
  TIPOS.forEach((t) => (tipos[t] = body.tipos?.[t] !== false));
  const estados = body.estados && typeof body.estados === "object" ? body.estados : {};
  const partidos = body.partidos.slice(0, MAX_PARTIDOS).map(limpiarPartido).filter(Boolean);
  const resultados = [];
  for (const p of partidos) {
    try {
      resultados.push(await revisarPartido(p, estados[p.id], tipos, { store, fetchImpl, ahora: ahora() }));
    } catch (e) {
      resultados.push({
        id: p.id,
        disponible: false,
        motivo: e?.name === "TimeoutError" ? "ESPN tardó demasiado." : "ESPN no respondió.",
        eventos: [],
        nuevo: estados[p.id] || {},
      });
    }
  }
  return reply(200, { resultados, fuente: "ESPN" });
}
