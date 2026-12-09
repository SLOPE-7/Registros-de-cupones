// Históricos de partidos (V68 · Laboratorio).
// Fuente gratuita y abierta: football-data.co.uk (resultados, estadísticas básicas y cuotas de cierre desde 1993).
// Sin clave. Se respeta a la fuente: cada temporada se descarga una sola vez y queda guardada
// (temporadas pasadas: 30 días; la temporada en curso: 12 horas). Máximo 6 descargas nuevas por minuto.
//
//   GET /api/historico?ligas=1                     → catálogo de ligas
//   GET /api/historico?liga=E0&temporada=2425      → partidos de una temporada (ligas principales)
//   GET /api/historico?liga=ARG&temporadas=3       → últimas N temporadas (ligas del archivo "new")

export const FUENTE = "football-data.co.uk";
export const ATRIBUCION =
  "Datos históricos: football-data.co.uk (uso personal, sin fines comerciales). Cuotas: promedio de casas y cierre cuando existen.";

// Ligas con archivo por temporada (resultados + tiros, córners, tarjetas, árbitro y cuotas previas y de cierre).
const PRINCIPALES = [
  ["E0", "Premier League", "Inglaterra"],
  ["E1", "Championship", "Inglaterra"],
  ["E2", "League One", "Inglaterra"],
  ["E3", "League Two", "Inglaterra"],
  ["EC", "National League", "Inglaterra"],
  ["SC0", "Premiership", "Escocia"],
  ["SC1", "Championship", "Escocia"],
  ["SP1", "LaLiga", "España"],
  ["SP2", "LaLiga 2", "España"],
  ["I1", "Serie A", "Italia"],
  ["I2", "Serie B", "Italia"],
  ["D1", "Bundesliga", "Alemania"],
  ["D2", "2. Bundesliga", "Alemania"],
  ["F1", "Ligue 1", "Francia"],
  ["F2", "Ligue 2", "Francia"],
  ["N1", "Eredivisie", "Países Bajos"],
  ["B1", "Pro League", "Bélgica"],
  ["P1", "Primeira Liga", "Portugal"],
  ["T1", "Süper Lig", "Turquía"],
  ["G1", "Super League", "Grecia"],
];
// Ligas del archivo único "new" (todas las temporadas juntas; solo resultado y cuotas 1X2 de cierre).
const EXTRA = [
  ["ARG", "Liga Profesional", "Argentina"],
  ["AUT", "Bundesliga", "Austria"],
  ["BRA", "Serie A", "Brasil"],
  ["CHN", "Super League", "China"],
  ["DNK", "Superliga", "Dinamarca"],
  ["FIN", "Veikkausliiga", "Finlandia"],
  ["IRL", "Premier Division", "Irlanda"],
  ["JPN", "J1 League", "Japón"],
  ["MEX", "Liga MX", "México"],
  ["NOR", "Eliteserien", "Noruega"],
  ["POL", "Ekstraklasa", "Polonia"],
  ["ROU", "Liga 1", "Rumania"],
  ["SWE", "Allsvenskan", "Suecia"],
  ["SWZ", "Super League", "Suiza"],
  ["USA", "MLS", "Estados Unidos"],
];
export const LIGAS = [
  ...PRINCIPALES.map(([code, nombre, pais]) => ({ code, nombre, pais, tipo: "principal", stats: true })),
  ...EXTRA.map(([code, nombre, pais]) => ({ code, nombre, pais, tipo: "extra", stats: false })),
];
const POR_CODIGO = new Map(LIGAS.map((l) => [l.code, l]));

// "2627" para la temporada que empezó en julio de 2026.
export function temporadaActual(now = Date.now()) {
  const d = new Date(now),
    y = d.getUTCFullYear() - (d.getUTCMonth() < 6 ? 1 : 0);
  return String(y % 100).padStart(2, "0") + String((y + 1) % 100).padStart(2, "0");
}
export function temporadasRecientes(n = 3, now = Date.now()) {
  const cur = temporadaActual(now),
    y = 2000 + Number(cur.slice(0, 2));
  return Array.from({ length: n }, (_, i) => {
    const a = y - i;
    return String(a % 100).padStart(2, "0") + String((a + 1) % 100).padStart(2, "0");
  });
}
const temporadaValida = (t) => /^\d{4}$/.test(t) && (Number(t.slice(0, 2)) + 1) % 100 === Number(t.slice(2));

// CSV sencillo con soporte de comillas; quita BOM y líneas vacías.
export function parseCsv(text) {
  text = String(text || "").replace(/^﻿/, "");
  const rows = [];
  let row = [],
    cell = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') ((cell += '"'), i++);
        else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") (row.push(cell), (cell = ""));
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      (row.push(cell), (cell = ""));
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const o = {};
    head.forEach((h, i) => h && (o[h] = (r[i] ?? "").trim()));
    return o;
  });
}

// dd/mm/yy o dd/mm/yyyy → yyyy-mm-dd
export function fechaIso(s) {
  const m = String(s || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  let y = Number(m[3]);
  if (m[3].length === 2) y += y < 50 ? 2000 : 1900;
  return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}
const ent = (v) => (/^-?\d+$/.test(v ?? "") ? Number(v) : null);
const cuota = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 1 && n < 1000 ? n : null;
};
const num = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
// Primera columna (de una lista de alternativas) que tenga los tres/dos valores.
function grupo(r, alternativas) {
  for (const cols of alternativas) {
    const v = cols.map((c) => cuota(r[c]));
    if (v.every((x) => x != null)) return v;
  }
  return null;
}
const par = (r, a, b) => {
  const x = ent(r[a]),
    y = ent(r[b]);
  return x == null || y == null ? null : [x, y];
};

// Fila del CSV → partido compacto. Nunca inventa: lo que no viene en el archivo no se incluye.
export function compactar(r) {
  const h = r.HomeTeam || r.Home,
    a = r.AwayTeam || r.Away,
    f = fechaIso(r.Date),
    g = par(r, r.FTHG != null ? "FTHG" : "HG", r.FTAG != null ? "FTAG" : "AG");
  if (!h || !a || !f || !g) return null;
  const p = { f, h, a, g };
  if (r.Time && /^\d{1,2}:\d{2}$/.test(r.Time)) p.hr = r.Time;
  if (r.Season) p.t = r.Season;
  const ht = par(r, "HTHG", "HTAG");
  if (ht) p.ht = ht;
  const s = par(r, "HS", "AS"),
    so = par(r, "HST", "AST"),
    c = par(r, "HC", "AC"),
    y = par(r, "HY", "AY"),
    rr = par(r, "HR", "AR"),
    fa = par(r, "HF", "AF");
  if (s) p.s = s;
  if (so) p.so = so;
  if (c) p.c = c;
  if (y) p.y = y;
  if (rr) p.r = rr;
  if (fa) p.fa = fa;
  if (r.Referee) p.ref = r.Referee;
  const k = {};
  const x12 = grupo(r, [
    ["AvgH", "AvgD", "AvgA"],
    ["BbAvH", "BbAvD", "BbAvA"],
    ["B365H", "B365D", "B365A"],
    ["PSH", "PSD", "PSA"],
  ]);
  const x12c = grupo(r, [
    ["AvgCH", "AvgCD", "AvgCA"],
    ["PSCH", "PSCD", "PSCA"],
    ["B365CH", "B365CD", "B365CA"],
  ]);
  const ou = grupo(r, [
    ["Avg>2.5", "Avg<2.5"],
    ["BbAv>2.5", "BbAv<2.5"],
    ["B365>2.5", "B365<2.5"],
    ["P>2.5", "P<2.5"],
  ]);
  const ouc = grupo(r, [
    ["AvgC>2.5", "AvgC<2.5"],
    ["PC>2.5", "PC<2.5"],
    ["B365C>2.5", "B365C<2.5"],
  ]);
  if (x12) k.x = x12;
  if (x12c) k.xc = x12c;
  if (ou) k.ou = ou;
  if (ouc) k.ouc = ouc;
  const ahl = num(r.AHh ?? r.BbAHh),
    ahp = grupo(r, [
      ["AvgAHH", "AvgAHA"],
      ["BbAvAHH", "BbAvAHA"],
      ["B365AHH", "B365AHA"],
    ]);
  if (ahl != null && ahp) k.ah = [ahl, ...ahp];
  const ahcl = num(r.AHCh),
    ahcp = grupo(r, [
      ["AvgCAHH", "AvgCAHA"],
      ["PCAHH", "PCAHA"],
      ["B365CAHH", "B365CAHA"],
    ]);
  if (ahcl != null && ahcp) k.ahc = [ahcl, ...ahcp];
  if (Object.keys(k).length) p.k = k;
  return p;
}

export function partidosDeCsv(text) {
  return parseCsv(text)
    .map(compactar)
    .filter(Boolean)
    .sort((x, y) => (x.f + (x.hr || "")).localeCompare(y.f + (y.hr || "")));
}

// Temporada de un partido del archivo "new": "2024" o "2023/2024" → la del año de inicio.
function temporadaExtra(p) {
  const m = String(p.t || "").match(/^(\d{4})(?:\/(\d{4}))?$/);
  return m ? Number(m[1]) : Number(p.f.slice(0, 4));
}

const memoria = globalThis.__kalHistorico || (globalThis.__kalHistorico = new Map());
const ventana = globalThis.__kalHistoricoVentana || (globalThis.__kalHistoricoVentana = { t: 0, n: 0 });
const HORA = 3600000;

export default async function historico(request, { fetchImpl = fetch, store = null, now = Date.now() } = {}) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "access-control-allow-origin": "*",
  };
  const reply = (status, body, maxAge = 0) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...headers, "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store" },
    });
  if (request.method !== "GET") return reply(405, { error: "Usa una solicitud GET." });
  const url = new URL(request.url);
  if (url.searchParams.get("ligas"))
    return reply(
      200,
      {
        fuente: FUENTE,
        atribucion: ATRIBUCION,
        temporadaActual: temporadaActual(now),
        temporadas: temporadasRecientes(5, now),
        ligas: LIGAS,
      },
      86400,
    );
  const code = String(url.searchParams.get("liga") || "").toUpperCase();
  const liga = POR_CODIGO.get(code);
  if (!liga) return reply(400, { error: "Liga no válida." });

  let clave, origen, vigencia, temporada;
  if (liga.tipo === "principal") {
    temporada = url.searchParams.get("temporada") || temporadaActual(now);
    if (!temporadaValida(temporada)) return reply(400, { error: "Temporada no válida (formato 2425)." });
    clave = `hist:${code}:${temporada}`;
    origen = `https://www.football-data.co.uk/mmz4281/${temporada}/${code}.csv`;
    vigencia = temporada === temporadaActual(now) ? 12 * HORA : 30 * 24 * HORA;
  } else {
    clave = `hist:${code}:new`;
    origen = `https://www.football-data.co.uk/new/${code}.csv`;
    vigencia = 12 * HORA;
  }

  let guardado = memoria.get(clave) || null;
  if (!guardado && store) {
    guardado = await store.get(clave).catch(() => null);
    if (guardado) memoria.set(clave, guardado);
  }
  let datos = guardado,
    viejo = false;
  if (!guardado || now - guardado.t > vigencia) {
    if (now - ventana.t > 60000) ((ventana.t = now), (ventana.n = 0));
    let error = null;
    if (ventana.n >= 6) error = "Demasiadas descargas nuevas en un minuto. Intenta de nuevo en un momento.";
    else {
      ventana.n++;
      try {
        const r = await fetchImpl(origen, { headers: { accept: "text/csv,text/plain,*/*" } });
        if (r.status === 404) error = "La fuente todavía no tiene esa temporada.";
        else if (!r.ok) error = `La fuente respondió ${r.status}.`;
        else {
          const partidos = partidosDeCsv(await r.text());
          if (!partidos.length) error = "La fuente no devolvió partidos.";
          else {
            datos = { t: now, partidos };
            memoria.set(clave, datos);
            if (store) await store.put(clave, datos).catch(() => {});
          }
        }
      } catch (e) {
        error = "No se pudo descargar: " + (e?.message || "error de red");
      }
    }
    if (error) {
      if (!guardado) return reply(error.startsWith("La fuente todavía") ? 404 : 502, { error });
      viejo = true;
    }
  }

  let partidos = datos.partidos,
    temporadas;
  if (liga.tipo === "extra") {
    const n = Math.min(Math.max(Number(url.searchParams.get("temporadas")) || 3, 1), 8);
    const años = [...new Set(partidos.map(temporadaExtra))].sort((x, y) => y - x).slice(0, n);
    partidos = partidos.filter((p) => años.includes(temporadaExtra(p)));
    temporadas = años;
  }
  return reply(
    200,
    {
      liga: code,
      nombre: liga.nombre,
      pais: liga.pais,
      temporada: temporada || null,
      temporadas: temporadas || null,
      fuente: FUENTE,
      origen,
      atribucion: ATRIBUCION,
      actualizado: new Date(datos.t).toISOString(),
      desactualizado: viejo || undefined,
      partidos,
    },
    viejo ? 0 : 3600,
  );
}
