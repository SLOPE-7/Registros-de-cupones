// Estadísticas finales de un partido, gratis y sin clave, desde la API pública de ESPN:
// marcador, córners, tarjetas, tiros y tiros a puerta por equipo, goleadores y, por jugador, tiros, tiros a
// puerta, goles, asistencias, tarjetas, faltas y paradas.
//   GET /api/estadisticas?home=Atletico%20Madrid&away=Real%20Betis&date=2026-12-06
// Responde { disponible:false, motivo } si no se encuentra o { disponible:true, final, local, visitante, … }.
// "local" y "visitante" siguen el orden que mandó la app (si ESPN los tiene al revés, se voltean).
// Un partido terminado no cambia: se guarda para siempre en el almacén (si hay) y no se vuelve a pedir.
import { findMatch, nameScore } from "../cloudflare/datos-partido.mjs";
import { buscarTsdb } from "./respaldo.mjs";

// V122 · TheSportsDB, guardado para siempre si terminó. Un error de esa fuente nunca rompe la respuesta.
async function respaldoTsdb(home, away, date, fetchImpl, clave, store) {
  const k = "tsdbfin:" + [home, away, date].join("|").toLowerCase().slice(0, 200);
  try {
    const guardado = store ? await store.get(k).catch(() => null) : null;
    if (guardado) return guardado;
    const t = await buscarTsdb(home, away, date, fetchImpl, clave);
    if (t?.final && store) await store.put(k, t).catch(() => {});
    return t;
  } catch (e) {
    return { error: String(e?.message || e).slice(0, 120) };
  }
}

const ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/";
const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });
const memoria = globalThis.__kalEstadisticas || (globalThis.__kalEstadisticas = new Map());

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
// Dato que puede faltar: si ESPN no lo trae, null (nunca un 0 inventado).
const dato = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const ymd = (iso, n) => {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
};

export async function pedir(url, fetchImpl) {
  const r = await fetchImpl(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Error("ESPN respondió " + r.status);
  return r.json();
}

// Partidos de un día (todas las ligas). Se guarda 10 minutos en memoria.
export async function delDia(fecha, fetchImpl) {
  const k = "dia:" + fecha,
    hit = memoria.get(k);
  if (hit && hit.hasta > Date.now()) return hit.v;
  const d = await pedir(ESPN + "scoreboard?dates=" + fecha + "&limit=500", fetchImpl);
  const v = (d.events || []).map((e) => {
    const c = e.competitions?.[0] || {},
      eq = (lado) => c.competitors?.find((x) => x.homeAway === lado)?.team || {};
    const t = (x) => ({
      name: x.displayName || x.name,
      shortName: x.shortDisplayName || x.location,
      tla: x.abbreviation,
    });
    return {
      id: e.id,
      fecha: e.date,
      estado: c.status?.type?.state || e.status?.type?.state || "",
      completo: !!(c.status?.type?.completed ?? e.status?.type?.completed),
      homeTeam: t(eq("home")),
      awayTeam: t(eq("away")),
    };
  });
  memoria.set(k, { v, hasta: Date.now() + 600000 });
  if (memoria.size > 300) memoria.delete(memoria.keys().next().value);
  return v;
}

// Resumen compacto de un partido de ESPN (lado = "home"/"away" de ESPN).
export function resumir(d) {
  const comp = d.header?.competitions?.[0] || {},
    compet = comp.competitors || [],
    ladoDe = {};
  compet.forEach((x) => (ladoDe[String(x.team?.id)] = x.homeAway));
  // V135 · Goles del primer tiempo: solo cuando ya terminó (descanso, 2.º tiempo o final).
  const hubo1t =
    Number(comp.status?.period) >= 2 ||
    !!comp.status?.type?.completed ||
    /^(HT|Half ?time)/i.test(String(comp.status?.type?.shortDetail || ""));
  const equipo = (lado) => {
    const c = compet.find((x) => x.homeAway === lado) || {},
      box = (d.boxscore?.teams || []).find((t) => ladoDe[String(t.team?.id)] === lado) || {},
      s = {};
    (box.statistics || []).forEach((x) => (s[x.name] = x.displayValue));
    return {
      nombre: c.team?.displayName || "",
      goles: dato(c.score),
      ...(hubo1t && c.linescores?.[0]?.displayValue != null
        ? { goles1t: dato(c.linescores[0].displayValue) }
        : {}),
      corners: dato(s.wonCorners),
      amarillas: dato(s.yellowCards),
      rojas: dato(s.redCards),
      tiros: dato(s.totalShots),
      aPuerta: dato(s.shotsOnTarget),
      faltas: dato(s.foulsCommitted),
      fueras: dato(s.offsides),
      paradas: dato(s.saves),
      posesion: dato(s.possessionPct),
    };
  };
  const goles = (d.keyEvents || [])
    .filter((k) => k.scoringPlay && !k.shootout)
    .map((k) => {
      const tipo = String(k.type?.text || "");
      return {
        min: k.clock?.displayValue || "",
        jugador: k.participants?.[0]?.athlete?.displayName || "",
        lado: ladoDe[String(k.team?.id)] || "",
        ...(/penalty/i.test(tipo) ? { penal: true } : {}),
        ...(/own goal/i.test(tipo) ? { propia: true } : {}),
      };
    });
  // V87 · Tarjetas y cambios con su minuto (para el minuto a minuto y para tomar al suplente solo).
  // En los cambios ESPN da [entra, sale].
  const eventos = (d.keyEvents || [])
    .map((k) => {
      const t = String(k.type?.type || ""),
        ps = (k.participants || []).map((x) => String(x.athlete?.displayName || "").slice(0, 60)),
        base = {
          min: String(k.clock?.displayValue || "").slice(0, 10),
          lado: ladoDe[String(k.team?.id)] || "",
        };
      if (t === "substitution" && ps[0]) return { t: "cambio", ...base, jugador: ps[0], sale: ps[1] || "" };
      // V115 · Solo «red-card»: /red/ también tomaba «penalty---scored» (gol de penal) como roja.
      if (/red-card/.test(t) && ps[0]) return { t: "roja", ...base, jugador: ps[0] };
      if (t === "yellow-card" && ps[0]) return { t: "amarilla", ...base, jugador: ps[0] };
      return null;
    })
    .filter(Boolean)
    .slice(0, 60);
  const jugadores = [],
    banco = []; // convocados que no han jugado (solo el nombre): para no confundir «en el banco» con «no lo encuentro»
  (d.rosters || []).forEach((r) => {
    const lado = ladoDe[String(r.team?.id)] || r.homeAway || "";
    (r.roster || []).forEach((p) => {
      const s = {};
      (p.stats || []).forEach((x) => (s[x.name] = x.value));
      if (!num(s.appearances) && !p.starter) {
        if (p.athlete?.displayName) banco.push(String(p.athlete.displayName).slice(0, 80));
        return;
      }
      jugadores.push({
        nombre: p.athlete?.displayName || "",
        lado,
        ...(/^https:\/\/a\.espncdn\.com\//.test(p.athlete?.headshot?.href || "")
          ? { foto: p.athlete.headshot.href }
          : {}),
        ...(p.starter ? { titular: true } : {}),
        ...(p.subbedIn ? { entro: true } : {}),
        ...(p.subbedOut ? { salio: true } : {}),
        goles: dato(s.totalGoals),
        asist: dato(s.goalAssists),
        tiros: dato(s.totalShots),
        aPuerta: dato(s.shotsOnTarget),
        amarillas: dato(s.yellowCards),
        rojas: dato(s.redCards),
        faltas: dato(s.foulsCommitted),
        ...(s.saves != null ? { paradas: dato(s.saves) } : {}),
      });
    });
  });
  const tipo = comp.status?.type || {};
  return {
    id: String(d.header?.id || comp.id || ""),
    liga: d.header?.league?.name || "",
    fecha: comp.date || "",
    estado: tipo.state || "",
    final: !!tipo.completed,
    detalle: tipo.shortDetail || "",
    // Reloj de ESPN mientras se juega ("83'", "45'+2'") y el tiempo (1 o 2; 3-4 prórroga, 5 penales).
    reloj: String(comp.status?.displayClock || "").slice(0, 12),
    periodo: Number(comp.status?.period) || 0,
    home: equipo("home"),
    away: equipo("away"),
    goles,
    eventos,
    jugadores,
    banco,
  };
}

// Voltea a los nombres de la app: local/visitante como los escribió la persona.
export function orientar(r, invertido) {
  const lado = (x) => (!invertido ? x : x === "home" ? "away" : x === "away" ? "home" : x);
  return {
    disponible: true,
    fuente: "ESPN",
    id: r.id,
    liga: r.liga,
    fecha: r.fecha,
    estado: r.estado,
    final: r.final,
    detalle: r.detalle,
    reloj: r.reloj || "",
    periodo: r.periodo || 0,
    invertido: !!invertido,
    local: invertido ? r.away : r.home,
    visitante: invertido ? r.home : r.away,
    goles: r.goles.map((g) => ({ ...g, lado: lado(g.lado) })),
    // Los partidos guardados antes de la V115 pueden traer un gol de penal como «roja»: se descarta.
    eventos: (r.eventos || [])
      .filter(
        (e) =>
          e.t !== "roja" ||
          !(r.goles || []).some((g) => g.penal && g.jugador === e.jugador && g.min === e.min),
      )
      .map((e) => ({ ...e, lado: lado(e.lado) })),
    jugadores: r.jugadores.map((j) => ({ ...j, lado: lado(j.lado) })),
    banco: r.banco || [],
  };
}

// El partido en ESPN (mira el día y sus vecinos: la app usa la hora de Honduras). null si no hay uno parecido.
export async function buscarEspn(home, away, date, fetchImpl = fetch) {
  let mejor = null;
  for (const n of [0, 1, -1]) {
    const dia = await delDia(ymd(date, n), fetchImpl);
    const m = findMatch(dia, home, away) || unSoloEquipo(dia, home, away);
    if (m && (!mejor || m.sc > mejor.sc)) mejor = m;
    if (mejor?.sc >= 0.75) break;
  }
  return mejor && mejor.sc >= 0.5 ? mejor : null;
}
// V91 · Respaldo: un equipo tiene el nombre idéntico y es su único partido del día, aunque el rival esté escrito
// muy distinto («Hapoel Beer Sheva FC» / «Hapoel Be'er»). Puntúa justo 0.5: cualquier parecido de los dos gana.
export function unSoloEquipo(dia, home, away) {
  const hits = [];
  // El rival tiene que compartir al menos una palabra («Hapoel»): «Real Madrid» nunca se vuelve «Hapoel Be'er».
  // V118 · …o una palabra larga casi igual (una o dos letras de diferencia): «Chateubriant» / «Chateaubriant».
  const par = (a, b, c, d) =>
    (nameScore(a, c) === 1 && (nameScore(b, d) > 0 || casiIgual(b, d))) ||
    (nameScore(b, d) === 1 && (nameScore(a, c) > 0 || casiIgual(a, c)));
  for (const m of dia || []) {
    if (par(home, away, m.homeTeam, m.awayTeam)) hits.push({ m, swapped: false });
    else if (par(home, away, m.awayTeam, m.homeTeam)) hits.push({ m, swapped: true });
  }
  return hits.length === 1 ? { ...hits[0], sc: 0.5, unSolo: true } : null;
}

// Distancia de edición entre dos palabras (corta: solo para nombres de equipo).
function distancia(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const palabras = (v) =>
  String(v || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 6);
export function casiIgual(query, team) {
  const q = palabras(query);
  return [team?.name, team?.shortName].some((n) =>
    palabras(n).some((x) => q.some((t) => distancia(t, x) <= (Math.max(t.length, x.length) >= 9 ? 2 : 1))),
  );
}

// V99 · Los partidos de ESPN del día (y sus vecinos), para elegir a mano el correcto cuando no se encuentra por
// nombre. Primero los más parecidos a tus equipos (puntaje de cada lado, sumado) y luego por hora.
//   GET /api/estadisticas?lista=1&date=AAAA-MM-DD&home=…&away=…
export async function listaDelDia(home, away, date, fetchImpl = fetch) {
  const out = [],
    vistos = new Set();
  for (const n of [0, -1, 1]) {
    for (const m of await delDia(ymd(date, n), fetchImpl)) {
      if (!m?.id || vistos.has(m.id)) continue;
      vistos.add(m.id);
      const d = nameScore(home, m.homeTeam) + nameScore(away, m.awayTeam),
        s = nameScore(home, m.awayTeam) + nameScore(away, m.homeTeam);
      out.push({
        id: String(m.id).slice(0, 20),
        fecha: m.fecha || "",
        estado: m.estado || "",
        home: String(m.homeTeam?.name || "").slice(0, 80),
        away: String(m.awayTeam?.name || "").slice(0, 80),
        sc: Math.round(Math.max(d, s) * 100) / 100,
        alReves: s > d,
      });
    }
  }
  return out
    .filter((x) => x.home && x.away)
    .sort((a, b) => b.sc - a.sc || String(a.fecha).localeCompare(String(b.fecha)))
    .slice(0, 400);
}

export async function estadisticas(request, { store, fetchImpl = fetch, tsdbKey = "123" } = {}) {
  if (request.method !== "GET") return reply(405, { error: "Usa GET." });
  const p = new URL(request.url).searchParams,
    home = (p.get("home") || "").slice(0, 80),
    away = (p.get("away") || "").slice(0, 80),
    date = p.get("date") || "",
    vivo = p.get("vivo") === "1";
  if (home.length < 2 || away.length < 2 || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return reply(400, { error: "Faltan los equipos o la fecha (AAAA-MM-DD)." });
  try {
    if (p.get("lista") === "1")
      return reply(200, { partidos: await listaDelDia(home, away, date, fetchImpl) });
    // La fecha de la app es la hora de Honduras; ESPN agrupa por día de EE. UU.: se mira el día y sus vecinos.
    const mejor = await buscarEspn(home, away, date, fetchImpl);
    if (!mejor) {
      // V122 · Segunda fuente (TheSportsDB): solo el marcador final. Si falla o tampoco lo tiene, como antes.
      let tsdbNota = "";
      if (tsdbKey) {
        const t = await respaldoTsdb(home, away, date, fetchImpl, tsdbKey, store);
        if (t?.final) return reply(200, t);
        if (t?.error) tsdbNota = "TheSportsDB no respondió (" + t.error + ").";
        else if (t && !vivo)
          return reply(200, {
            disponible: false,
            pendiente: true,
            estado: t.estado,
            motivo: t.estado === "in" ? "El partido todavía se está jugando." : "El partido aún no termina.",
          });
      }
      return reply(200, {
        disponible: false,
        motivo: "ESPN no tiene este partido (o lo nombra distinto). Puedes anotar los datos a mano.",
        ...(tsdbNota ? { respaldo: tsdbNota } : {}),
      });
    }
    const ev = mejor.m;
    // V83 · Mientras se juega (botón «Actualizar con ESPN»): el resumen del momento, guardado 45 s en memoria para
    // no pedirle a ESPN lo mismo varias veces. No se guarda en el almacén: todavía puede cambiar.
    if (vivo && !ev.completo) {
      const k = "vivo:" + ev.id,
        hit = memoria.get(k);
      let r = hit && hit.hasta > Date.now() ? hit.v : null;
      if (!r) {
        r = resumir(await pedir(ESPN + "summary?event=" + encodeURIComponent(ev.id), fetchImpl));
        memoria.set(k, { v: r, hasta: Date.now() + 15000 }); // V112f · antes 45 s
        if (memoria.size > 300) memoria.delete(memoria.keys().next().value);
        if (r.final && store) await store.put("est2:" + ev.id, r).catch(() => {});
      }
      if (r.estado === "pre")
        return reply(200, {
          disponible: false,
          pendiente: true,
          estado: "pre",
          motivo: "El partido aún no empieza.",
        });
      return reply(200, { ...orientar(r, mejor.swapped), enVivo: !r.final });
    }
    if (!ev.completo)
      return reply(200, {
        disponible: false,
        pendiente: true,
        estado: ev.estado,
        motivo: ev.estado === "in" ? "El partido todavía se está jugando." : "El partido aún no termina.",
      });
    const clave = "est2:" + ev.id; // est2: con fotos de los jugadores
    let r = memoria.get(clave)?.v;
    if (!r && store) r = await store.get(clave).catch(() => null);
    if (!r) {
      r = resumir(await pedir(ESPN + "summary?event=" + encodeURIComponent(ev.id), fetchImpl));
      if (r.final && store) await store.put(clave, r).catch(() => {});
    }
    memoria.set(clave, { v: r, hasta: Infinity });
    return reply(200, orientar(r, mejor.swapped));
  } catch (e) {
    return reply(502, {
      error:
        e?.name === "TimeoutError"
          ? "ESPN tardó demasiado."
          : "No se pudieron leer las estadísticas: " + (e?.message || ""),
    });
  }
}
