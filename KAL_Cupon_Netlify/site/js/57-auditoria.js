// V67 · Auditoría de pronósticos (Fase A).
// Objetivo: saber con números si los pronósticos son buenos y si mejoran, sin fiarse de rachas.
// - Registro: el modelo de goles (pestaña 📊 Resumen) se guarda en db.predLog la primera vez que se calcula ANTES
//   del partido (y se actualiza hasta el inicio). Los picks de la IA (db.aiPicks) y las probabilidades del
//   Analista en tus cupones (m.ai.p) ya se guardan; aquí solo se leen. La cuota de la casa (1/cuota) sirve de
//   referencia: si un pronóstico no supera a la cuota, no aporta.
// - Resolución: con el marcador final (ESPN o «Terminó el partido») o con el estado del mercado en tus cupones.
// - Métricas: Brier (0 perfecto · 0.25 = tirar una moneda), Log Loss, calibración (cuando dice 70 %, ¿acierta el
//   70 %?) y su error medio (ECE), comparación con la cuota (skill), por mes, por mercado y por competición.
// Nada de esto cambia cupones, saldos ni estadísticas: solo lee y guarda el registro del modelo.
"use strict";

const AUD_SOURCES = [
  ["modelo", "📐 Modelo"],
  ["kal", "🧠 Modelo KAL"],
  ["ia", "🤖 Picks IA"],
  ["analista", "🔍 Analista"],
  ["casa", "🏦 Cuota de la casa"],
];
const AUD_MIN = 10; // resueltos antes de mostrar conclusiones
const AUD_BINS = [0, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0001];
const predLog = () => (db.predLog = Array.isArray(db.predLog) ? db.predLog : []);
const audClip = (p) => Math.min(0.99, Math.max(0.01, Number(p) || 0));

// ---------- Registro del modelo ----------
// d = respuesta de /api/datos-partido. Solo antes del inicio: un pronóstico hecho a mitad de partido no cuenta.
function audLogModel(f, d, now = new Date()) {
  const md = d?.modelo;
  if (!md || !d.encontrado) return false;
  const ko = kickoffDate(f);
  if (!ko || ko <= now) return false;
  const sw = !!d.alReves,
    probs = {
      1: sw ? md.p2 : md.p1,
      X: md.px,
      2: sw ? md.p1 : md.p2,
      o15: md.over15,
      o25: md.over25,
      o35: md.over35,
      btts: md.btts,
    };
  if (!Object.values(probs).every((p) => Number.isFinite(p) && p >= 0 && p <= 1)) return false;
  const fk = fixtureKey(f),
    id = "m|" + fk,
    at = now.toISOString(),
    round = Object.fromEntries(Object.entries(probs).map(([k, v]) => [k, Math.round(v * 1000) / 1000])),
    prev = predLog().find((x) => x.id === id);
  if (prev) {
    if (prev.score) return false;
    prev.probs = round;
    prev.updated = at;
  } else
    predLog().push({
      id,
      src: "modelo",
      fk,
      home: f.home,
      away: f.away,
      comp: f.competition || f.league || "",
      date: scheduleISO(f),
      kickoff: ko.toISOString(),
      created: at,
      updated: at,
      probs: round,
      base: String(md.base || "").slice(0, 80),
    });
  // Tope de espacio: se conservan los 3000 más recientes.
  if (predLog().length > 3000) db.predLog = predLog().slice(-3000);
  return true;
}
{
  const prev = loadMatchForm;
  loadMatchForm = async function (f, ...rest) {
    const out = await prev(f, ...rest);
    try {
      if (audLogModel(f, matchFormCache[fixtureKey(f)])) save();
    } catch (e) {
      console.warn("auditoría:", e);
    }
    return out;
  };
}

// Marcador final conocido (ESPN oficial o cerrado a mano). null si aún no.
function audFinalScore(fk) {
  const st = db.stats?.[fk];
  if (!st || !(st.final || st.oficial)) return null;
  const gh = teamStat(st, "home", "goals"),
    ga = teamStat(st, "away", "goals");
  return Number.isFinite(gh) && Number.isFinite(ga) ? [gh, ga] : null;
}
function audResolveModel() {
  let n = 0;
  predLog().forEach((x) => {
    if (x.score) return;
    const s = audFinalScore(x.fk);
    if (!s) return;
    x.score = s;
    x.resolvedAt = new Date().toISOString();
    n++;
  });
  return n;
}

// ---------- Pronósticos resueltos, como eventos sí/no ----------
// { src, p, y (1 acertó, 0 falló), odd, tipo, comp, date }
const AUD_MODEL_EVENTS = [
  ["1", "Resultado (1X2, hándicap, doble op.)", (h, a) => h > a],
  ["X", "Resultado (1X2, hándicap, doble op.)", (h, a) => h === a],
  ["2", "Resultado (1X2, hándicap, doble op.)", (h, a) => h < a],
  ["o15", "Goles (más/menos)", (h, a) => h + a > 1.5],
  ["o25", "Goles (más/menos)", (h, a) => h + a > 2.5],
  ["o35", "Goles (más/menos)", (h, a) => h + a > 3.5],
  ["btts", "Ambos marcan", (h, a) => h > 0 && a > 0],
];
function audEvents() {
  const out = [];
  predLog().forEach((x) => {
    if (!x.score || (x.src !== "modelo" && x.src !== "kal")) return;
    const [h, a] = x.score;
    AUD_MODEL_EVENTS.forEach(([k, tipo, hit]) => {
      if (!Number.isFinite(x.probs?.[k])) return;
      out.push({ src: x.src, p: x.probs[k], y: hit(h, a) ? 1 : 0, tipo, comp: x.comp, date: x.date });
    });
  });
  aiPicksList().forEach((p) => {
    if (p.result !== "won" && p.result !== "lost") return;
    const odd = Number(p.cuota) > 1 ? Number(p.cuota) : null;
    out.push({
      src: "ia",
      p: Number(p.p),
      y: p.result === "won" ? 1 : 0,
      odd,
      tipo: aprTipo(p),
      comp: p.competicion || "",
      date: p.fecha || String(p.created || "").slice(0, 10),
    });
  });
  // Analista y cuota de la casa: cada mercado una vez aunque esté en varios cupones.
  const seen = new Set();
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) =>
      f.markets.forEach((m) => {
        if (m.settlement !== "won" && m.settlement !== "lost") return;
        const key = marketKey(f, m);
        if (seen.has(key)) return;
        seen.add(key);
        const y = m.settlement === "won" ? 1 : 0,
          odd = legOdd(f, m),
          base = {
            y,
            odd,
            tipo: aprTipo({ mercado: m.market, seleccion: m.pick }),
            comp: f.competition || f.league || "",
            date: scheduleISO(f) || String(c.created || "").slice(0, 10),
          };
        if (Number(m.ai?.p) > 0 && Number(m.ai.p) <= 1)
          out.push({ ...base, src: "analista", p: Number(m.ai.p) });
        if (odd) out.push({ ...base, src: "casa", p: Math.min(0.99, 1 / odd) });
      }),
    ),
  );
  return out.filter((e) => Number.isFinite(e.p) && e.p > 0 && e.p <= 1);
}

// ---------- Métricas ----------
function audMetrics(list) {
  const n = list.length;
  if (!n) return { n: 0 };
  let brier = 0,
    ll = 0,
    hits = 0,
    pSum = 0;
  list.forEach((e) => {
    const p = audClip(e.p);
    brier += (e.p - e.y) ** 2;
    ll += -(e.y ? Math.log(p) : Math.log(1 - p));
    hits += e.y;
    pSum += e.p;
  });
  const bins = [];
  for (let i = 0; i < AUD_BINS.length - 1; i++) {
    const lo = AUD_BINS[i],
      hi = AUD_BINS[i + 1],
      g = list.filter((e) => e.p >= lo && e.p < hi);
    if (!g.length) continue;
    bins.push({
      lo,
      hi: Math.min(1, hi),
      n: g.length,
      pMedia: g.reduce((s, e) => s + e.p, 0) / g.length,
      hit: g.reduce((s, e) => s + e.y, 0) / g.length,
    });
  }
  const ece = bins.reduce((s, b) => s + (b.n / n) * Math.abs(b.hit - b.pMedia), 0);
  return { n, brier: brier / n, logLoss: ll / n, hit: hits / n, pMedia: pSum / n, bins, ece };
}
// ¿Supera a la cuota? Brier skill sobre los MISMOS pronósticos que tienen cuota: >0 mejor que la casa.
function audSkill(list) {
  const withOdd = list.filter((e) => e.odd > 1);
  if (withOdd.length < AUD_MIN) return null;
  const mine = audMetrics(withOdd).brier,
    casa = audMetrics(withOdd.map((e) => ({ ...e, p: Math.min(0.99, 1 / e.odd) }))).brier;
  return { n: withOdd.length, mine, casa, skill: casa ? 1 - mine / casa : 0 };
}
function audGroup(list, keyOf, min = 3) {
  const g = new Map();
  list.forEach((e) => {
    const k = keyOf(e) || "Sin dato";
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(e);
  });
  return [...g.entries()]
    .map(([k, l]) => ({ k, ...audMetrics(l) }))
    .filter((x) => x.n >= min)
    .sort((a, b) => b.n - a.n);
}
function audReport(src) {
  const all = audEvents(),
    list = all.filter((e) => e.src === src),
    months = audGroup(list, (e) => String(e.date || "").slice(0, 7), 1)
      .filter((m) => /^\d{4}-\d{2}$/.test(m.k))
      .sort((a, b) => a.k.localeCompare(b.k))
      .slice(-6);
  return {
    src,
    m: audMetrics(list),
    skill: src === "casa" ? null : audSkill(list),
    months,
    tipos: audGroup(list, (e) => e.tipo),
    comps: audGroup(list, (e) => e.comp).slice(0, 8),
    pendientes:
      src === "modelo" || src === "kal"
        ? predLog().filter((x) => !x.score && (x.src || "modelo") === src).length
        : 0,
  };
}
// Resumen corto que viaja con el aprendizaje de la IA (sus propios números, sin datos personales).
function audPayload() {
  const r = audReport("ia");
  if (r.m.n < AUD_MIN) return null;
  const k = (x) => Math.round(x * 1000) / 1000;
  return {
    resueltos: r.m.n,
    brier: k(r.m.brier),
    logLoss: k(r.m.logLoss),
    errorDeCalibracion: k(r.m.ece),
    ...(r.skill ? { frenteALaCuota: k(r.skill.skill) } : {}),
    calibracion: r.m.bins.map((b) => ({
      rango: Math.round(b.lo * 100) + "–" + Math.round(b.hi * 100) + " %",
      n: b.n,
      dijo: k(b.pMedia),
      acerto: k(b.hit),
    })),
  };
}
{
  const prev = picksPayload;
  picksPayload = function () {
    const base = prev();
    const a = audPayload();
    return base && a ? { ...base, auditoria: a } : base;
  };
}

// ---------- Pantalla: IA → 📈 Resultados → 🧪 Auditoría ----------
let audSrc = (() => {
  try {
    const v = localStorage.getItem("kal_aud_src");
    return AUD_SOURCES.some((x) => x[0] === v) ? v : "modelo";
  } catch {
    return "modelo";
  }
})();
const audF = (x, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : "—");
const audP = (x) => (Number.isFinite(x) ? Math.round(x * 100) + " %" : "—");
function audBrierWord(b) {
  return b < 0.18
    ? ["Muy bueno", "good"]
    : b < 0.22
      ? ["Bueno", "ok"]
      : b < 0.25
        ? ["Justo", "warn"]
        : ["Flojo", "bad"];
}
// Diagrama de calibración: puntos (dijo, acertó) frente a la diagonal perfecta.
function audCalibSvg(bins) {
  const W = 300,
    H = 200,
    pad = 34,
    x = (v) => pad + v * (W - pad - 14),
    y = (v) => H - pad - v * (H - pad - 8);
  const dots = bins
    .map(
      (b) =>
        '<circle cx="' +
        x(b.pMedia).toFixed(1) +
        '" cy="' +
        y(b.hit).toFixed(1) +
        '" r="' +
        Math.min(11, 3 + Math.sqrt(b.n)).toFixed(1) +
        '"><title>Dijo ' +
        audP(b.pMedia) +
        " · acertó " +
        audP(b.hit) +
        " (" +
        b.n +
        ")</title></circle>",
    )
    .join("");
  const ticks = [0, 0.5, 1]
    .map(
      (t) =>
        '<text x="' +
        x(t) +
        '" y="' +
        (H - 10) +
        '" text-anchor="' +
        (t === 0 ? "start" : t === 1 ? "end" : "middle") +
        '">' +
        t * 100 +
        '%</text><text x="' +
        (pad - 4) +
        '" y="' +
        (y(t) + 4) +
        '" text-anchor="end">' +
        t * 100 +
        "%</text>",
    )
    .join("");
  return (
    '<svg class="aud-cal" viewBox="0 0 ' +
    W +
    " " +
    H +
    '" role="img" aria-label="Calibración: probabilidad dada frente a acierto real">' +
    '<line class="aud-diag" x1="' +
    x(0) +
    '" y1="' +
    y(0) +
    '" x2="' +
    x(1) +
    '" y2="' +
    y(1) +
    '"/>' +
    ticks +
    dots +
    "</svg>"
  );
}
function audTable(rows, label) {
  if (!rows.length) return "";
  return (
    '<div class="aud-table"><div class="aud-tr aud-th"><span>' +
    esc(label) +
    "</span><span>N</span><span>Dijo</span><span>Acertó</span><span>Brier</span></div>" +
    rows
      .map(
        (r) =>
          '<div class="aud-tr"><span>' +
          esc(r.k) +
          "</span><span>" +
          r.n +
          "</span><span>" +
          audP(r.pMedia) +
          '</span><span class="' +
          (r.hit < r.pMedia - 0.1 ? "neg" : r.hit > r.pMedia + 0.05 ? "pos" : "") +
          '">' +
          audP(r.hit) +
          "</span><span>" +
          audF(r.brier) +
          "</span></div>",
      )
      .join("") +
    "</div>"
  );
}
function auditoriaHtml() {
  if (audResolveModel()) save();
  const r = audReport(audSrc),
    m = r.m;
  const chips = AUD_SOURCES.map(
    ([k, t]) =>
      '<button type="button" class="aud-chip' +
      (k === audSrc ? " active" : "") +
      '" data-aud-src="' +
      k +
      '" aria-pressed="' +
      (k === audSrc) +
      '">' +
      t +
      "</button>",
  ).join("");
  let body;
  if (!m.n)
    body =
      '<p class="small muted aud-empty">' +
      (audSrc === "modelo"
        ? "Aún no hay pronósticos del modelo resueltos. Se registran solos al abrir la pestaña 📊 Resumen de un partido antes de que empiece" +
          (r.pendientes ? " (" + r.pendientes + " esperando resultado)." : ".")
        : audSrc === "analista"
          ? "Aparecerá cuando el Analista haya revisado cupones que ya se resolvieron."
          : audSrc === "casa"
            ? "Aparecerá cuando tengas mercados resueltos con su cuota."
            : "Aparecerá cuando los picks de la IA se resuelvan.") +
      "</p>";
  else {
    const [word, cls] = audBrierWord(m.brier),
      poco = m.n < AUD_MIN;
    body =
      '<div class="aud-kpis">' +
      '<div class="aud-kpi"><small>Resueltos</small><b>' +
      m.n +
      "</b><span>" +
      (r.pendientes ? r.pendientes + " partido(s) esperando" : "acierto " + audP(m.hit)) +
      "</span></div>" +
      '<div class="aud-kpi is-' +
      cls +
      '"><small>Brier</small><b>' +
      audF(m.brier) +
      "</b><span>" +
      word +
      " · 0.25 = moneda</span></div>" +
      '<div class="aud-kpi"><small>Log Loss</small><b>' +
      audF(m.logLoss) +
      "</b><span>0.69 = moneda</span></div>" +
      '<div class="aud-kpi' +
      (m.ece > 0.1 ? " is-bad" : m.ece > 0.05 ? " is-warn" : " is-good") +
      '"><small>Calibración</small><b>±' +
      Math.round(m.ece * 100) +
      " pts</b><span>dijo " +
      audP(m.pMedia) +
      " · acertó " +
      audP(m.hit) +
      "</span></div>" +
      "</div>" +
      (r.skill
        ? '<p class="aud-skill ' +
          (r.skill.skill > 0.02 ? "pos" : r.skill.skill < -0.02 ? "neg" : "") +
          '">' +
          (r.skill.skill > 0.02
            ? "✅ Mejor que la cuota de la casa"
            : r.skill.skill < -0.02
              ? "⚠️ Peor que la cuota de la casa"
              : "＝ Igual que la cuota de la casa") +
          " en " +
          r.skill.n +
          " pronósticos con cuota (" +
          (r.skill.skill >= 0 ? "+" : "−") +
          Math.abs(Math.round(r.skill.skill * 100)) +
          " %).</p>"
        : "") +
      (poco
        ? '<p class="small muted">Con menos de ' +
          AUD_MIN +
          " resultados los números cambian mucho: tómalos como orientación.</p>"
        : "") +
      '<h4 class="aud-h">¿Cuando dice X %, acierta X %?</h4>' +
      audCalibSvg(m.bins) +
      '<p class="small muted">Cada punto es un rango de probabilidad (más grande = más casos). Sobre la diagonal = bien calibrado; por debajo = optimista.</p>' +
      (r.months.length >= 2
        ? '<h4 class="aud-h">¿Mejora con el tiempo? (Brier por mes, menos es mejor)</h4><div class="aud-months">' +
          r.months
            .map((x) => {
              // Escala 0.10–0.35 para que se noten las diferencias; color según la calidad del mes.
              const h = Math.max(8, Math.min(100, Math.round(((x.brier - 0.1) / 0.25) * 100)));
              return (
                '<div class="aud-month is-' +
                audBrierWord(x.brier)[1] +
                '"><span class="aud-mbar" style="--h:' +
                h +
                '%"><i></i></span><b>' +
                audF(x.brier, 2) +
                "</b><small>" +
                esc(x.k.slice(5)) +
                "/" +
                esc(x.k.slice(2, 4)) +
                " · " +
                x.n +
                "</small></div>"
              );
            })
            .join("") +
          "</div>"
        : "") +
      '<details class="aud-fold"' +
      (r.tipos.length ? " open" : "") +
      "><summary>Por tipo de mercado</summary>" +
      (audTable(r.tipos, "Mercado") || '<p class="small muted">Aún pocos casos por mercado.</p>') +
      "</details>" +
      '<details class="aud-fold"><summary>Por competición</summary>' +
      (audTable(r.comps, "Competición") || '<p class="small muted">Aún pocos casos por competición.</p>') +
      "</details>";
  }
  return (
    '<section class="ia-card aud-card" id="audCard"><header class="ia-card-h"><div><h3>🧪 Auditoría de pronósticos</h3>' +
    "<small>Compara lo que se pronosticó con lo que pasó. Los números miden calidad, no suerte.</small></div></header>" +
    '<div class="aud-chips" role="group" aria-label="Qué pronósticos medir">' +
    chips +
    "</div>" +
    body +
    "</section>"
  );
}
{
  const prev = iaResultadosHtml;
  iaResultadosHtml = function () {
    return auditoriaHtml() + prev();
  };
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-aud-src]");
  if (!b) return;
  audSrc = b.dataset.audSrc;
  try {
    localStorage.setItem("kal_aud_src", audSrc);
  } catch {}
  const card = document.getElementById("audCard");
  if (card) card.outerHTML = auditoriaHtml();
});
