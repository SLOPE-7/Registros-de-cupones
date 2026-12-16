// Datos de un partido desde football-data.org (plan gratis: ligas principales y Champions, 10 consultas/minuto):
// forma reciente, tabla, enfrentamientos directos y un modelo de goles (Poisson) con probabilidades.
//   GET /api/datos-partido?home=Barcelona&away=Real%20Madrid&date=2026-11-22
// Variable: FOOTBALL_DATA_KEY (gratis en football-data.org/client/register).
// Las respuestas se guardan un tiempo para no gastar el límite de consultas.
import { TEAM_ALIASES } from "../servidor/nombres.mjs";

const API = "https://api.football-data.org/v4";
const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });

// ---------- Nombres de equipos (las casas los escriben en español; la API en inglés o en el idioma local) ----------
const ALIASES = {
  alemania: "germany",
  espana: "spain",
  inglaterra: "england",
  francia: "france",
  italia: "italy",
  holanda: "netherlands",
  "paises bajos": "netherlands",
  belgica: "belgium",
  suiza: "switzerland",
  croacia: "croatia",
  escocia: "scotland",
  gales: "wales",
  dinamarca: "denmark",
  suecia: "sweden",
  noruega: "norway",
  polonia: "poland",
  chequia: "czechia",
  "republica checa": "czechia",
  turquia: "turkey",
  grecia: "greece",
  hungria: "hungary",
  rumania: "romania",
  ucrania: "ukraine",
  irlanda: "ireland",
  "irlanda del norte": "northern ireland",
  eslovaquia: "slovakia",
  eslovenia: "slovenia",
  islandia: "iceland",
  finlandia: "finland",
  "bayern munich": "bayern munchen",
  "bayern de munich": "bayern munchen",
  inter: "internazionale",
  "inter milan": "internazionale",
  "inter de milan": "internazionale",
  "ac milan": "milan",
  "atletico de madrid": "atletico madrid",
  "athletic bilbao": "athletic club",
  "manchester utd": "manchester united",
  "man utd": "manchester united",
  "man city": "manchester city",
  "paris saint germain": "paris saint-germain",
  psg: "paris saint-germain",
  "sporting lisboa": "sporting cp",
  "sporting de lisboa": "sporting cp",
  "estrella roja": "crvena zvezda",
  "olympique de marsella": "olympique marseille",
  marsella: "marseille",
  "olympique de lyon": "olympique lyonnais",
  lyon: "lyonnais",
  "borussia dortmund": "borussia dortmund",
  "bayer leverkusen": "bayer 04 leverkusen",
};
const NOISE = new Set([
  "fc",
  "cf",
  "afc",
  "sc",
  "ac",
  "as",
  "sv",
  "fk",
  "sk",
  "club",
  "de",
  "del",
  "la",
  "el",
  "cd",
  "ud",
  "ssc",
  "rcd",
  "sl",
  "1",
  "04",
  "05",
  "1899",
  "1900",
  "1909",
  "1910",
  "calcio",
  // V111 · Equipos femeninos: la casa escribe «Barcelona (F)»; ESPN, «Barcelona».
  "f",
  "w",
  "women",
  "womens",
  "femenino",
  "femenina",
  "femenil",
  "fem",
  "ladies",
]);
// Palabras que la casa escribe en inglés y football-data.org en el idioma del club.
const TOKEN_ALIASES = {
  cologne: "koln",
  munich: "munchen",
  nuremberg: "nurnberg",
  dusseldorf: "dusseldorf",
  wolves: "wolverhampton",
  spurs: "tottenham",
  nottm: "nottingham",
  gladbach: "monchengladbach",
  mgladbach: "monchengladbach",
  barca: "barcelona",
  praha: "prague",
  praga: "prague",
  lisboa: "lisbon",
  milano: "milan",
  copenhague: "kobenhavn",
  copenhagen: "kobenhavn",
  // V111 · «Austria Viena», «OL Lyonnes» (ESPN, el Lyon femenino), «Olympique Lyonnais».
  viena: "vienna",
  wien: "vienna",
  lyonnes: "lyon",
  lyonnais: "lyon",
  ol: "olympique",
  goteborg: "gothenburg",
  goeteborg: "gothenburg",
};
// Letras que NFD no separa (antes «København» quedaba «k benhavn»).
const LETRAS = {
  ø: "o",
  Ø: "o",
  æ: "ae",
  Æ: "ae",
  œ: "oe",
  Œ: "oe",
  đ: "d",
  Đ: "d",
  ł: "l",
  Ł: "l",
  ı: "i",
  þ: "th",
};
const limpiar = (v) =>
  String(v || "")
    .replace(/[øØæÆœŒđĐłŁıþ]/g, (c) => LETRAS[c])
    // «Be'er», «F.C.»: el apóstrofo y el punto unen, no separan (antes «be er» ya no se parecía a «beer»).
    .replace(/[.'’`´]/g, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
export function normTeam(v) {
  // V111 · «Oud-Heuverlee Leuven (F)»: sin la marca de femenino para encontrarlo en los diccionarios.
  let s = limpiar(v).replace(/ (?:f|w|women|womens|femenino|femenina|femenil|fem|ladies)$/, "");
  // Diccionario propio y el de la búsqueda de escudos (Colonia, Maguncia, Friburgo, nombres en inglés…).
  const alias = ALIASES[s] || TEAM_ALIASES[s];
  if (alias) s = limpiar(alias);
  return s
    .split(" ")
    .map((t) => TOKEN_ALIASES[t] || t)
    .join(" ");
}
const tokens = (s) =>
  normTeam(s)
    .split(" ")
    .filter((t) => t && !NOISE.has(t));
export function nameScore(query, team) {
  const q = tokens(query);
  if (!q.length || !team) return 0;
  let best = 0;
  for (const cand of [team.name, team.shortName, team.tla]) {
    if (!cand) continue;
    const c = tokens(cand);
    if (!c.length) continue;
    const qs = q.join(" "),
      cs = c.join(" ");
    if (qs === cs) return 1;
    // La sigla de 3 letras ("ROM", "CHE") solo vale si es idéntica: antes se buscaba dentro de otras palabras
    // y "Tromsoe" parecía "Roma" y "Mechelen" parecía "Chelsea".
    if (cand === team.tla) continue;
    // Una palabra coincide si es igual o si una empieza por la otra y la corta es la mayor parte de la larga.
    const same = (t, x) =>
      x === t ||
      (t.length >= 4 &&
        x.length >= 4 &&
        (x.startsWith(t) || t.startsWith(x)) &&
        Math.min(t.length, x.length) / Math.max(t.length, x.length) >= 0.6);
    const inter = q.filter((t) => c.some((x) => same(t, x)));
    let sc = inter.length / Math.max(q.length, c.length);
    // Todas las palabras del nombre más corto aparecen en el más largo ("PSV" en "PSV Eindhoven"), y al menos
    // una es idéntica: "Bayer" (Leverkusen) solo se parece a "Bayern" por el comienzo y no es el mismo club.
    if (inter.length === Math.min(q.length, c.length) && q.some((t) => c.includes(t)))
      sc = Math.max(sc, 0.75);
    best = Math.max(best, sc);
  }
  return best;
}
// Partidos del día ordenados por parecido con los equipos pedidos (para que elijas el tuyo).
export function partidosDelDia(matches, home, away, max = 40) {
  return (matches || [])
    .map((m) => ({
      m,
      s: Math.max(
        nameScore(home, m.homeTeam),
        nameScore(home, m.awayTeam),
        nameScore(away, m.homeTeam),
        nameScore(away, m.awayTeam),
      ),
    }))
    .sort(
      (x, y) =>
        (y.s >= 0.5) - (x.s >= 0.5) || y.s - x.s || String(x.m.utcDate).localeCompare(String(y.m.utcDate)),
    )
    .slice(0, max)
    .map(({ m, s }) => ({
      id: m.id,
      local: m.homeTeam?.shortName || m.homeTeam?.name || "",
      visitante: m.awayTeam?.shortName || m.awayTeam?.name || "",
      competicion: m.competition?.name || "",
      hora: m.utcDate,
      cerca: s >= 0.5,
    }));
}
// Por qué no se encontró el partido: ¿la liga no está en el plan o los nombres no coinciden?
export function motivoNoEncontrado(matches, home, away) {
  const plan =
    "No encontré este partido en football-data.org. El plan gratis cubre las ligas principales de Europa, la Champions, el Mundial y la Eurocopa; otras competiciones (como la Nations League) no están incluidas.";
  const cercanos = (matches || [])
    .map((m) => ({
      m,
      s: Math.max(
        nameScore(home, m.homeTeam),
        nameScore(home, m.awayTeam),
        nameScore(away, m.homeTeam),
        nameScore(away, m.awayTeam),
      ),
    }))
    .filter((x) => x.s >= 0.5)
    .sort((a, b) => b.s - a.s);
  if (!cercanos.length) return plan;
  const m = cercanos[0].m;
  return (
    "Encontré un partido parecido en football-data.org (" +
    (m.homeTeam?.shortName || m.homeTeam?.name) +
    " vs " +
    (m.awayTeam?.shortName || m.awayTeam?.name) +
    ") pero los nombres no coinciden con «" +
    home +
    " vs " +
    away +
    "». Si es el mismo partido, elígelo abajo y la app recordará los nombres."
  );
}
export function findMatch(matches, home, away) {
  let best = null;
  for (const m of matches || []) {
    const direct = Math.min(nameScore(home, m.homeTeam), nameScore(away, m.awayTeam));
    const swapped = Math.min(nameScore(home, m.awayTeam), nameScore(away, m.homeTeam)) * 0.9;
    const sc = Math.max(direct, swapped);
    if (sc >= 0.34 && (!best || sc > best.sc)) best = { m, sc, swapped: swapped > direct };
  }
  return best;
}

// ---------- Modelo de goles (Poisson) ----------
const fact = (n) => (n < 2 ? 1 : n * fact(n - 1));
const pois = (k, l) => (Math.exp(-l) * Math.pow(l, k)) / fact(k);
export function poissonModel(lh, la) {
  const N = 10;
  let p1 = 0,
    px = 0,
    p2 = 0,
    btts = 0;
  const totals = new Array(2 * N + 1).fill(0);
  let best = { p: -1, i: 0, j: 0 };
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const p = pois(i, lh) * pois(j, la);
      if (i > j) p1 += p;
      else if (i === j) px += p;
      else p2 += p;
      if (i > 0 && j > 0) btts += p;
      totals[i + j] += p;
      if (p > best.p) best = { p, i, j };
    }
  const over = (line) => totals.reduce((s, p, g) => (g > line ? s + p : s), 0);
  const r = (v) => Math.round(v * 1000) / 1000;
  return {
    lambdaLocal: r(lh),
    lambdaVisitante: r(la),
    p1: r(p1),
    px: r(px),
    p2: r(p2),
    over05: r(over(0.5)),
    over15: r(over(1.5)),
    over25: r(over(2.5)),
    over35: r(over(3.5)),
    btts: r(btts),
    marcador: [best.i, best.j],
    pMarcador: r(best.p),
  };
}
// Goles esperados con la tabla de local y de visitante (fuerza de ataque × debilidad defensiva × media de la liga),
// acercando a la media cuando hay pocos partidos jugados.
export function expectedGoals(standings, homeId, awayId) {
  const table = (type) => standings?.find((s) => s.type === type)?.table || [];
  const H = table("HOME"),
    A = table("AWAY");
  const sum = (t, k) => t.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const shrink = (v, n, mean) => (v * n + mean * 4) / (n + 4);
  if (!H.length || !A.length) {
    // El plan gratis solo trae la tabla general: se usa con una ventaja de local típica (±10 %).
    const T = table("TOTAL");
    const avg = sum(T, "goalsFor") / Math.max(1, sum(T, "playedGames"));
    const h = T.find((r) => r.team?.id === homeId),
      a = T.find((r) => r.team?.id === awayId);
    if (!T.length || !h || !a || !avg) return null;
    const rate = (r, k) => shrink(r[k] / Math.max(1, r.playedGames), r.playedGames, avg) / avg;
    return {
      lh: rate(h, "goalsFor") * rate(a, "goalsAgainst") * avg * 1.1,
      la: rate(a, "goalsFor") * rate(h, "goalsAgainst") * avg * 0.9,
      base: "tabla general (con ventaja de local)",
    };
  }
  const avgHome = sum(H, "goalsFor") / Math.max(1, sum(H, "playedGames")),
    avgAway = sum(A, "goalsFor") / Math.max(1, sum(A, "playedGames"));
  const h = H.find((r) => r.team?.id === homeId),
    a = A.find((r) => r.team?.id === awayId);
  if (!h || !a || !avgHome || !avgAway) return null;
  const hAtt = shrink(h.goalsFor / Math.max(1, h.playedGames), h.playedGames, avgHome) / avgHome,
    hDef = shrink(h.goalsAgainst / Math.max(1, h.playedGames), h.playedGames, avgAway) / avgAway,
    aAtt = shrink(a.goalsFor / Math.max(1, a.playedGames), a.playedGames, avgAway) / avgAway,
    aDef = shrink(a.goalsAgainst / Math.max(1, a.playedGames), a.playedGames, avgHome) / avgHome;
  return { lh: hAtt * aDef * avgHome, la: aAtt * hDef * avgAway, base: "tabla de local y visitante" };
}
// Sin tabla (copas, fases de eliminación): con los últimos partidos de cada equipo.
export function expectedFromForm(homeMatches, awayMatches, homeId, awayId) {
  const avg = (ms, id) => {
    const xs = (ms || []).filter((m) => m.score?.fullTime?.home != null);
    if (xs.length < 3) return null;
    let gf = 0,
      ga = 0;
    xs.forEach((m) => {
      const isHome = m.homeTeam?.id === id;
      gf += isHome ? m.score.fullTime.home : m.score.fullTime.away;
      ga += isHome ? m.score.fullTime.away : m.score.fullTime.home;
    });
    return { gf: gf / xs.length, ga: ga / xs.length, n: xs.length };
  };
  const h = avg(homeMatches, homeId),
    a = avg(awayMatches, awayId);
  if (!h || !a) return null;
  const mean = 1.35;
  const shrink = (v, n) => (v * n + mean * 4) / (n + 4);
  return {
    lh: Math.max(0.2, ((shrink(h.gf, h.n) + shrink(a.ga, a.n)) / 2) * 1.1),
    la: Math.max(0.2, ((shrink(a.gf, a.n) + shrink(h.ga, h.n)) / 2) * 0.9),
    base: "últimos partidos de cada equipo",
  };
}

// ---------- Consulta a la API con caché ----------
// Se guarda solo lo necesario de cada partido (las listas de partidos ocupan mucho).
const team = (t) => t && { id: t.id, name: t.name, shortName: t.shortName, tla: t.tla, crest: t.crest };
const slimMatch = (m) => ({
  id: m.id,
  utcDate: m.utcDate,
  status: m.status,
  competition: m.competition && { id: m.competition.id, code: m.competition.code, name: m.competition.name },
  homeTeam: team(m.homeTeam),
  awayTeam: team(m.awayTeam),
  score: { fullTime: m.score?.fullTime || {} },
});
function slim(data) {
  if (Array.isArray(data?.matches)) return { ...data, matches: data.matches.map(slimMatch) };
  return data;
}
class ApiError extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
}
async function fdGet(path, { token, store, fetchImpl, ttl }) {
  const key = "fd:" + path,
    now = Date.now();
  const hit = store && (await store.get(key));
  if (hit && now - hit.at < ttl) return hit.data;
  const r = await fetchImpl(API + path, { headers: { "X-Auth-Token": token } });
  if (r.status === 429)
    throw new ApiError(429, "Se alcanzó el límite gratis (10 consultas por minuto). Prueba en un minuto.");
  if (r.status === 403)
    throw new ApiError(403, "Esta competición no está incluida en el plan gratis de football-data.org.");
  if (r.status === 400 || r.status === 401)
    throw new ApiError(401, "football-data.org rechazó la clave FOOTBALL_DATA_KEY. Revísala en Cloudflare.");
  if (r.status === 404) throw new ApiError(404, "football-data.org no tiene estos datos.");
  if (!r.ok) throw new ApiError(502, "football-data.org no respondió (error " + r.status + ").");
  const data = slim(await r.json());
  if (store)
    try {
      await store.put(key, { at: now, data });
    } catch {
      // Si no se puede guardar en caché, se sigue sin ella.
    }
  return data;
}
const shiftDay = (iso, d) =>
  new Date(Date.parse(iso + "T12:00:00Z") + d * 86400000).toISOString().slice(0, 10);
const RES = { W: "G", D: "E", L: "P" };
function teamRow(standings, type, id) {
  const r = standings?.find((s) => s.type === type)?.table?.find((x) => x.team?.id === id);
  return r
    ? {
        posicion: r.position,
        puntos: r.points,
        jugados: r.playedGames,
        ganados: r.won,
        empates: r.draw,
        perdidos: r.lost,
        golesFavor: r.goalsFor,
        golesContra: r.goalsAgainst,
        forma: String(r.form || "")
          .split(",")
          .filter(Boolean)
          .map((x) => RES[x] || x)
          .join(""),
      }
    : null;
}
function lastMatches(ms, id) {
  return (ms || [])
    .filter((m) => m.score?.fullTime?.home != null)
    .sort((a, b) => String(b.utcDate).localeCompare(String(a.utcDate)))
    .slice(0, 5)
    .map((m) => {
      const isHome = m.homeTeam?.id === id,
        gf = isHome ? m.score.fullTime.home : m.score.fullTime.away,
        ga = isHome ? m.score.fullTime.away : m.score.fullTime.home;
      return {
        fecha: String(m.utcDate).slice(0, 10),
        rival: (isHome ? m.awayTeam : m.homeTeam)?.shortName || (isHome ? m.awayTeam : m.homeTeam)?.name,
        enCasa: isHome,
        marcador: gf + "-" + ga,
        resultado: gf > ga ? "G" : gf === ga ? "E" : "P",
        competicion: m.competition?.name,
      };
    });
}

export async function datosPartido(request, { token, store, fetchImpl = fetch }) {
  const u = new URL(request.url);
  const home = (u.searchParams.get("home") || "").slice(0, 80),
    away = (u.searchParams.get("away") || "").slice(0, 80),
    date = u.searchParams.get("date") || "",
    // Alias guardados por ti (cómo se llama el equipo en football-data.org) y partido elegido a mano.
    ah = (u.searchParams.get("ah") || "").slice(0, 80),
    aa = (u.searchParams.get("aa") || "").slice(0, 80),
    matchId = (u.searchParams.get("matchId") || "").replace(/\D/g, "").slice(0, 12);
  if (!home || !away || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return reply(400, { error: "Faltan los equipos o la fecha del partido." });
  if (!token)
    return reply(503, {
      error:
        "Falta configurar FOOTBALL_DATA_KEY en Cloudflare. Es gratis: regístrate en football-data.org y copia tu clave.",
      codigo: "sin_clave",
    });
  const opt = (ttl) => ({ token, store, fetchImpl, ttl });
  try {
    const day = await fdGet(
      "/matches?dateFrom=" + shiftDay(date, -1) + "&dateTo=" + shiftDay(date, 1),
      opt(30 * 60000),
    );
    const qh = ah || home,
      qa = aa || away;
    let found = findMatch(day.matches, qh, qa);
    const forced = matchId && (day.matches || []).find((x) => String(x.id) === matchId);
    if (forced) {
      // Partido elegido a mano: se mira en qué orden lo escribió la casa.
      const dir = nameScore(qh, forced.homeTeam) + nameScore(qa, forced.awayTeam),
        swp = nameScore(qh, forced.awayTeam) + nameScore(qa, forced.homeTeam);
      found = { m: forced, sc: 1, swapped: swp > dir };
    }
    if (!found)
      return reply(200, {
        encontrado: false,
        motivo: motivoNoEncontrado(day.matches, qh, qa),
        partidosDelDia: partidosDelDia(day.matches, qh, qa),
      });
    const m = found.m;
    // Si la casa puso los equipos al revés, se respeta el orden de la API.
    const H = m.homeTeam,
      A = m.awayTeam;
    const safe = (p) => p.catch((e) => (e.status === 429 ? Promise.reject(e) : null));
    const [st, h2h, fh, fa] = await Promise.all([
      safe(
        fdGet("/competitions/" + (m.competition?.code || m.competition?.id) + "/standings", opt(6 * 3600000)),
      ),
      safe(fdGet("/matches/" + m.id + "/head2head?limit=10", opt(12 * 3600000))),
      safe(fdGet("/teams/" + H.id + "/matches?status=FINISHED&limit=6", opt(6 * 3600000))),
      safe(fdGet("/teams/" + A.id + "/matches?status=FINISHED&limit=6", opt(6 * 3600000))),
    ]);
    const xg =
      expectedGoals(st?.standings, H.id, A.id) || expectedFromForm(fh?.matches, fa?.matches, H.id, A.id);
    const agg = h2h?.aggregates;
    return reply(200, {
      encontrado: true,
      alReves: found.swapped,
      partido: {
        id: m.id,
        competicion: m.competition?.name,
        fecha: m.utcDate,
        estado: m.status,
        local: { nombre: H.shortName || H.name, oficial: H.name, escudo: H.crest },
        visitante: { nombre: A.shortName || A.name, oficial: A.name, escudo: A.crest },
      },
      tabla: st
        ? {
            local: teamRow(st.standings, "TOTAL", H.id),
            visitante: teamRow(st.standings, "TOTAL", A.id),
            localEnCasa: teamRow(st.standings, "HOME", H.id),
            visitanteFuera: teamRow(st.standings, "AWAY", A.id),
            equipos: st.standings?.find((s) => s.type === "TOTAL")?.table?.length || null,
          }
        : null,
      forma: { local: lastMatches(fh?.matches, H.id), visitante: lastMatches(fa?.matches, A.id) },
      h2h: agg
        ? {
            partidos: agg.numberOfMatches,
            goles: agg.totalGoals,
            local: {
              ganados: agg.homeTeam?.wins,
              empates: agg.homeTeam?.draws,
              perdidos: agg.homeTeam?.losses,
            },
            visitante: {
              ganados: agg.awayTeam?.wins,
              empates: agg.awayTeam?.draws,
              perdidos: agg.awayTeam?.losses,
            },
            ultimos: (h2h.matches || [])
              .filter((x) => x.score?.fullTime?.home != null)
              .slice(0, 5)
              .map((x) => ({
                fecha: String(x.utcDate).slice(0, 10),
                local: x.homeTeam?.shortName || x.homeTeam?.name,
                visitante: x.awayTeam?.shortName || x.awayTeam?.name,
                marcador: x.score.fullTime.home + "-" + x.score.fullTime.away,
              })),
          }
        : null,
      modelo: xg ? { ...poissonModel(xg.lh, xg.la), base: xg.base } : null,
      fuente: "football-data.org",
    });
  } catch (e) {
    return reply(e.status === 429 ? 429 : e.status || 502, {
      error: e.message || "No se pudieron cargar los datos.",
    });
  }
}

// ---------- Próximos partidos de los equipos que sigues ----------
//   GET /api/proximos?dias=7&equipos=Chelsea|Barcelona|Alemania
// Una sola consulta a football-data.org trae todos los partidos de las competiciones del plan gratis en esos días
// (se guarda 30 min); aquí se quedan los de tus equipos (mismo parecido de nombres que la ficha del partido).
export async function proximosPartidos(
  request,
  { token, store, fetchImpl = fetch, ahora = () => Date.now() },
) {
  const u = new URL(request.url);
  const dias = Math.min(10, Math.max(1, Number(u.searchParams.get("dias")) || 7));
  const equipos = [
    ...new Set(
      (u.searchParams.get("equipos") || "")
        .split("|")
        .map((s) => s.trim().slice(0, 60))
        .filter((s) => s.length >= 2),
    ),
  ].slice(0, 120);
  // V71 · Competiciones donde apuestas (códigos de football-data.org): trae todos sus partidos, no solo los de
  // los equipos que sigues. Es la misma consulta de siempre (no gasta más del plan gratis).
  const comps = [
    ...new Set(
      (u.searchParams.get("comps") || "")
        .split("|")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z0-9]{2,4}$/.test(s)),
    ),
  ].slice(0, 20);
  if (!token)
    return reply(503, {
      error:
        "Falta configurar FOOTBALL_DATA_KEY en Cloudflare. Es gratis: regístrate en football-data.org y copia tu clave.",
      codigo: "sin_clave",
    });
  const hoy = new Date(ahora() - 6 * 3600000).toISOString().slice(0, 10);
  try {
    const data = await fdGet("/matches?dateFrom=" + hoy + "&dateTo=" + shiftDay(hoy, dias), {
      token,
      store,
      fetchImpl,
      ttl: 30 * 60000,
    });
    const lado = (t) => ({ nombre: t?.shortName || t?.name || "", escudo: t?.crest || "" });
    const partidos = (data.matches || [])
      .filter((m) => ["SCHEDULED", "TIMED", "IN_PLAY", "PAUSED"].includes(m.status))
      .map((m) => {
        const seguidos = equipos.filter(
          (q) => nameScore(q, m.homeTeam) >= 0.75 || nameScore(q, m.awayTeam) >= 0.75,
        );
        return { m, seguidos };
      })
      .filter(
        (x) =>
          (!equipos.length && !comps.length) || x.seguidos.length || comps.includes(x.m.competition?.code),
      )
      .sort((a, b) => String(a.m.utcDate).localeCompare(String(b.m.utcDate)))
      .slice(0, 300)
      .map(({ m, seguidos }) => ({
        id: m.id,
        fecha: m.utcDate,
        estado: m.status,
        competicion: m.competition?.name || "",
        codigo: m.competition?.code || "",
        local: lado(m.homeTeam),
        visitante: lado(m.awayTeam),
        seguidos,
        ...(seguidos.length ? {} : comps.includes(m.competition?.code) ? { porCompeticion: true } : {}),
      }));
    return reply(200, { desde: hoy, hasta: shiftDay(hoy, dias), partidos });
  } catch (e) {
    return reply(e.status === 429 ? 429 : e.status || 502, {
      error: e.message || "No se pudieron traer los partidos.",
    });
  }
}
