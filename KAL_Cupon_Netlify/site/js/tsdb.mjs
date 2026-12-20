// V122 · Segunda fuente gratis para el resultado final cuando ESPN no tiene el partido: TheSportsDB.
// Con la clave pública de prueba ("123", 30 consultas por minuto) da el marcador final (no córners, tarjetas ni
// jugadores). Solo se usa el marcador: lo demás queda «sin dato» (null), nunca un 0 inventado.
//   https://www.thesportsdb.com/api/v1/json/123/searchevents.php?e=Vaduz_vs_Lugano
// Si algún día hay clave de pago, se pone como secreto KAL_TSDB_KEY (no hace falta cambiar código).
const TSDB = "https://www.thesportsdb.com/api/v1/json/";
const memoria = globalThis.__kalTsdb || (globalThis.__kalTsdb = new Map());

// «FC Vaduz» → «Vaduz», «Club Brugge KV» → «Club Brugge»: TheSportsDB escribe los nombres sin esos añadidos.
const RELLENO = new Set(
  "fc cf cd sd ud ad sc ac as ss afc kv sv fk sk nk bk if us club deportivo calcio (f) (w)".split(" "),
);
const sinTildes = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
export function variantes(nombre) {
  const base = sinTildes(nombre).replace(/\s+/g, " ").trim();
  const ws = base.split(" ").filter(Boolean);
  const util = ws.filter((w) => !RELLENO.has(w.toLowerCase()));
  const out = [base];
  if (util.length && util.length < ws.length) out.push(util.join(" "));
  return [...new Set(out.filter((x) => x.length >= 2))];
}
const norm = (s) =>
  sinTildes(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
// ¿El equipo de TheSportsDB es el mismo? Igual, o uno contiene al otro (palabra completa), sin añadidos.
export function parecido(a, b) {
  const x = variantes(a).map(norm),
    y = variantes(b).map(norm);
  return x.some((p) => y.some((q) => p === q || ` ${q} `.includes(` ${p} `) || ` ${p} `.includes(` ${q} `)));
}
const dias = (a, b) => Math.abs(Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 864e5;
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const TERMINADO = /^(FT|AET|PEN|Match Finished|Finished)$/i;

async function pedirTsdb(ruta, fetchImpl, clave) {
  const r = await fetchImpl(TSDB + encodeURIComponent(clave) + "/" + ruta, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw Error("TheSportsDB respondió " + r.status);
  return r.json();
}

// Busca el partido (en el orden de la app y al revés) cerca de la fecha (±1 día: la app usa la hora de Honduras).
// Devuelve el resumen con la misma forma que el de ESPN (orientado como lo escribió la app) o null.
export async function buscarTsdb(home, away, date, fetchImpl = fetch, clave = "123") {
  const k = ["tsdb", norm(home), norm(away), date].join("|"),
    hit = memoria.get(k);
  if (hit && hit.hasta > Date.now()) return hit.v;
  let mejor = null,
    consultas = 0;
  const pares = [];
  for (const h of variantes(home)) for (const a of variantes(away)) pares.push([h, a, false], [a, h, true]);
  for (const [h, a, alReves] of pares) {
    if (mejor || consultas >= 4) break; // como mucho 4 consultas por partido (límite gratis: 30 por minuto)
    consultas++;
    const e = `${h} vs ${a}`.replace(/\s+/g, "_");
    const d = await pedirTsdb("searchevents.php?e=" + encodeURIComponent(e), fetchImpl, clave);
    for (const ev of d?.event || []) {
      if (!/soccer/i.test(ev.strSport || "Soccer") || !ev.dateEvent || dias(ev.dateEvent, date) > 1) continue;
      if (
        !parecido(alReves ? away : home, ev.strHomeTeam) ||
        !parecido(alReves ? home : away, ev.strAwayTeam)
      )
        continue;
      if (!mejor || dias(ev.dateEvent, date) < dias(mejor.ev.dateEvent, date)) mejor = { ev, alReves };
    }
  }
  const v = mejor ? resumirTsdb(mejor.ev, mejor.alReves) : null;
  // Lo terminado no cambia (se guarda en memoria para siempre); lo demás, 10 minutos.
  memoria.set(k, { v, hasta: v?.final ? Infinity : Date.now() + 600000 });
  if (memoria.size > 300) memoria.delete(memoria.keys().next().value);
  return v;
}

const equipo = (nombre, goles) => ({
  nombre,
  goles,
  corners: null,
  amarillas: null,
  rojas: null,
  tiros: null,
  aPuerta: null,
  faltas: null,
  fueras: null,
  paradas: null,
  posesion: null,
});
export function resumirTsdb(ev, alReves = false) {
  const gh = num(ev.intHomeScore),
    ga = num(ev.intAwayScore);
  const final = TERMINADO.test(String(ev.strStatus || "")) && gh != null && ga != null;
  const local = equipo(String(ev.strHomeTeam || "").slice(0, 80), gh),
    visitante = equipo(String(ev.strAwayTeam || "").slice(0, 80), ga);
  return {
    disponible: true,
    fuente: "TheSportsDB",
    soloMarcador: true,
    id: "tsdb:" + String(ev.idEvent || "").slice(0, 20),
    liga: String(ev.strLeague || "").slice(0, 80),
    fecha: ev.strTimestamp ? String(ev.strTimestamp).slice(0, 19) + "Z" : String(ev.dateEvent || ""),
    estado: final ? "post" : /^(NS|TBD|)$/i.test(String(ev.strStatus || "")) ? "pre" : "in",
    final,
    detalle: String(ev.strStatus || "").slice(0, 20),
    invertido: !!alReves,
    local: alReves ? visitante : local,
    visitante: alReves ? local : visitante,
    goles: [],
    eventos: [],
    jugadores: [],
    banco: [],
  };
}
