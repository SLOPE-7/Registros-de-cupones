// Ficha del partido (V17): marcador por equipo, resultado automático y análisis con IA del partido.
// - Goles, córners y tarjetas se cuentan por equipo; el total es la suma. El marcador se ve en la cabecera.
// - Mercados de resultado (1X2, doble oportunidad, ambos marcan, apuesta sin empate, "equipo marcará") se
//   resuelven solos con el marcador final al tocar "Terminó el partido".
// - El mismo pick escrito distinto ("Empate o 2" / "Empate o Senegal") es un solo mercado.
// - "🤖 Analizar este partido": el Analista revisa solo los mercados de este partido; cada mercado muestra su
//   probabilidad y confianza.
"use strict";

const SIDES = ["home", "away"];
const emptyTeams = () => ({
  home: { goals: 0, corners: 0, cards: 0 },
  away: { goals: 0, corners: 0, cards: 0 },
});
// V62 · Tarjetas como las cuentan las casas: amarilla 1, roja 2.
const cardCount = (am, ro) => (Number(am) || 0) + 2 * (Number(ro) || 0);
const teamStat = (st, side, type) => Number(st?.teams?.[side]?.[type]) || 0;
// Lo contado antes sin equipo (versión anterior): total − (local + visitante).
const unassigned = (st, type) =>
  Math.max(0, (Number(st?.[type]) || 0) - teamStat(st, "home", type) - teamStat(st, "away", type));

// ¿De qué equipo habla este mercado? ("Total de goles - Como", "1 total de goles", "Córners local"…)
function marketSide(m, f) {
  const x = crestNorm((m.market || "") + " " + (m.pick || ""));
  if (/^1 (total|marcara|anotara)|\blocal\b|\bhome\b/.test(x)) return "home";
  if (/^2 (total|marcara|anotara)|\bvisitante\b|\baway\b/.test(x)) return "away";
  const has = (t) => {
    const n = crestNorm(t);
    return !!n && (" " + x + " ").includes(" " + n + " ");
  };
  const h = has(f.home),
    a = has(f.away);
  return h && !a ? "home" : a && !h ? "away" : h || a || /\bequipo\b/.test(x) ? "?" : null;
}

// ---------- Mercados de resultado ----------
// Devuelve qué tiene que pasar para ganar: { t: "1x2"|"dc"|"dnb", picks: ["1","X","2"…] } |
// { t: "btts", yes } | { t: "tts", side, yes } | null si no es un mercado de resultado del partido completo.
function outcomeSpec(m, f) {
  if (!m) return null;
  const market = crestNorm(m.market),
    pick = crestNorm(m.pick),
    all = market + " " + pick;
  const home = crestNorm(f.home),
    away = crestNorm(f.away);
  const tok = (s) => {
    s = s.trim();
    if (s === "1" || (home && s === home) || s === "local") return "1";
    if (s === "2" || (away && s === away) || s === "visitante") return "2";
    if (s === "x" || s === "empate" || s === "draw") return "X";
    return null;
  };
  // V66 · Hándicap del partido completo: se resuelve con el marcador final.
  if (/handicap/.test(market) && !/mitad|tiempo|half|corner|esquina|tarjeta|remate|tiro|minuto/.test(all))
    return handicapSpec(m, tok);
  if (
    /mitad|tiempo|half|corner|esquina|tarjeta|handicap|remate|tiro|exacto|marcador|minuto|cualquier/.test(all)
  )
    return null;
  const combo = comboSpec(m, tok);
  if (combo !== undefined) return combo;
  const yesNo = /^(si|yes)$/.test(pick) ? true : /^no$/.test(pick) ? false : null;
  if (/ambos( equipos)? (marcan|anotan)|both teams/.test(market))
    return yesNo === null ? null : { t: "btts", yes: yesNo };
  const tts = market.match(/^(1|2) (marcara|anotara)$/);
  if (tts) return yesNo === null ? null : { t: "tts", side: tts[1] === "1" ? "home" : "away", yes: yesNo };
  if (/doble oportunidad|double chance/.test(market)) {
    let picks = /^(1x|x1)$/.test(pick)
      ? ["1", "X"]
      : /^(x2|2x)$/.test(pick)
        ? ["X", "2"]
        : pick === "12"
          ? ["1", "2"]
          : null;
    if (!picks) {
      const parts = pick.split(/ o | or /).map(tok);
      if (parts.length === 2 && parts.every(Boolean) && parts[0] !== parts[1]) picks = parts;
    }
    return picks ? { t: "dc", picks: [...picks].sort() } : null;
  }
  if (/sin empate|draw no bet|empate no valido|empate anula/.test(market)) {
    const p = tok(pick);
    return p && p !== "X" ? { t: "dnb", picks: [p] } : null;
  }
  if (
    /^1x2$|resultado final|resultado del partido|ganador del partido|^ganador$|match result|full time result/.test(
      market,
    )
  ) {
    const p = tok(pick);
    return p ? { t: "1x2", picks: [p] } : null;
  }
  return null;
}
// V135 · Mercado de resultado SOLO del primer tiempo («1ª Mitad - doble oportunidad», «1x2 al descanso»). Se lee
// con el marcador del descanso. Devuelve null si no es de ese tipo.
function halfSpec(m, f) {
  if (!m) return null;
  const txt = String(m.market || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  if (txt.includes("/") || String(m.pick || "").includes("/")) return null;
  const antes = txt.match(
      /^(?:(?:1\s*(?:a|o|er|ra|st)?\.?|primer|primera)\s*(?:mitad|tiempo|parte|half)|al descanso|descanso|medio tiempo)(?![a-z])\s*[-–—:]?\s*(.*)$/,
    ),
    despues = txt.match(
      /^(.*?)\s*[-–—(]?\s*(?:al descanso|(?:de la )?(?:1a|primera) (?:mitad|parte)|(?:del )?(?:1er|primer) tiempo)\)?$/,
    );
  let resto = antes ? antes[1] : despues ? despues[1] : null;
  if (resto == null) return null;
  if (!resto || /^(resultado|ganador)$/.test(resto)) resto = "1x2";
  return outcomeSpec({ market: resto, pick: m.pick }, f);
}
// Marca los mercados del primer tiempo en cuanto se sabe el marcador del descanso. Devuelve cuántos.
function mitadSettle(fk) {
  const st = db.stats?.[fk];
  if (!st?.mitad) return 0;
  const open = openCouponIds(),
    by = { won: new Set(), lost: new Set(), void: new Set() };
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => {
      if (fixtureKey(f) !== fk) return;
      f.markets.forEach((m) => {
        const spec = halfSpec(m, f);
        if (!spec) return;
        const key = marketKey(f, m),
          now = m.settlement || "pending",
          auto = now !== "pending" && st.autoOf?.[key] === now;
        if (!(now === "pending" && open.has(c.id)) && !auto) return;
        const res = outcomeResult(spec, st.mitad[0], st.mitad[1]);
        if (res === now || !by[res]) return;
        (st.autoOf = st.autoOf || {})[key] = res;
        by[res].add(key);
      });
    }),
  );
  let n = 0;
  for (const status of ["won", "lost", "void"])
    if (by[status].size) {
      n += by[status].size;
      setMarketStatus([...by[status]].join("||"), status);
    }
  if (n)
    toast(
      "⏱️ Descanso " +
        st.mitad[0] +
        "–" +
        st.mitad[1] +
        " · " +
        n +
        " mercado(s) del primer tiempo marcados.",
    );
  return n;
}
const mitadDe = (o) =>
  Number.isInteger(o?.local?.goles1t) && Number.isInteger(o?.visitante?.goles1t)
    ? [o.local.goles1t, o.visitante.goles1t]
    : null;
// ¿Hay mercados del primer tiempo pendientes y todavía no se sabe cómo iba al descanso?
const mitadFalta = (fk) =>
  !db.stats?.[fk]?.mitad &&
  db.coupons.some((c) =>
    c.fixtures.some(
      (f) =>
        fixtureKey(f) === fk &&
        f.markets.some((m) => (m.settlement || "pending") === "pending" && halfSpec(m, f)),
    ),
  );
async function mitadBuscar(fk) {
  const f = fixtureByKey(fk),
    iso = f && scheduleISO(f);
  if (!iso) return;
  try {
    const r = await fetch(
      "/api/estadisticas?" + new URLSearchParams({ home: f.home, away: f.away, date: iso }),
      {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      },
    );
    const o = await r.json(),
      mitad = r.ok && o.disponible && mitadDe(o);
    if (!mitad) return;
    db.stats = db.stats || {};
    db.stats[fk] = db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} };
    db.stats[fk].mitad = mitad;
    save();
  } catch {}
}

// V131 · Mercados combinados de resultado. undefined = no es combinado; null = lo es pero no se entiende
// (queda para marcar a mano: nunca se lee como si fuera solo una de sus partes).
// parts: ["res",[1/X/2]] · ["over"|"under",línea] · ["btts"] · ["cero",lado] · ["rango",lado|null,min,max].
function comboSpec(m, tok) {
  const txt = (s) =>
    String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/,/g, ".")
      .replace(/\s+/g, " ")
      .trim();
  const market = txt(m.market),
    pick = txt(m.pick),
    team = (s) => tok(crestNorm(s)),
    lado = (s) => ({ 1: "home", 2: "away" })[team(s)] || null,
    combo = (op, parts, neg) => ({ t: "combo", op, parts, ...(neg ? { neg: true } : {}) }),
    siNo = /^(si|yes|no)$/.test(pick);
  let x;
  // «Ambos equipos marcan o Total 2.5» · «Más de 2.5 o Sí»
  if ((x = market.match(/^ambos equipos (?:marcan|anotan) o total (\d+\.5)$/)))
    return pick === "mas de " + x[1] + " o si" ? combo("o", [["over", Number(x[1])], ["btts"]]) : null;
  // «Brighton o ambos equipos marcan» · «Celtic o más de 3.5 o ambos equipos marcan»
  if ((x = market.match(/^(.+?) o (?:mas de (\d+\.5) o )?ambos equipos (?:marcan|anotan)$/))) {
    const t = team(x[1]);
    if (!t || !siNo) return null;
    const parts = [["res", [t]], ...(x[2] ? [["over", Number(x[2])]] : []), ["btts"]];
    return combo("o", parts, pick === "no");
  }
  // «Doble oportunidad y total…» «Empate/Arsenal y más de 1.5» · «1x2 y total» «Barcelona y más de 2.5»
  if ((x = market.match(/^(doble oportunidad|1x2) y total/))) {
    const p = pick.match(/^(.+?) y (mas|menos) de (\d+\.5)$/),
      picks = p ? p[1].split("/").map(team) : [];
    if (!p || !picks.every(Boolean) || new Set(picks).size !== (x[1] === "1x2" ? 1 : 2)) return null;
    return combo("y", [
      ["res", [...picks].sort()],
      [p[2] === "mas" ? "over" : "under", Number(p[3])],
    ]);
  }
  if ((x = market.match(/^(.+?) (?:porteria a cero|porteria imbatida)$/))) {
    const s = lado(x[1]);
    return s && siNo ? combo("y", [["cero", s]], pick === "no") : null;
  }
  if ((x = market.match(/^(?:(.+?) )?multigoles$/))) {
    const p = pick.match(/^(\d+) ?- ?(\d+)$/),
      s = x[1] ? lado(x[1]) : null;
    return p && (!x[1] || s) ? combo("y", [["rango", s, Number(p[1]), Number(p[2])]]) : null;
  }
  // Cualquier otra mezcla con «ambos marcan» no se resuelve sola.
  return /(marcan|anotan)/.test(market) && / [oy] /.test(market) ? null : undefined;
}
// «2 (0:2)» (hándicap europeo, 3 resultados) o «PSV (+1,5)» / «Liverpool (-1)» (asiático; entero empatado = nulo).
// Líneas de cuarto (±0.25, ±0.75) pagan a medias: no se resuelven solas.
function handicapSpec(m, tok) {
  const raw = String(m.pick || ""),
    base = raw.replace(/\(.*$/, "").trim(),
    who = tok(crestNorm(/^[12x]$/i.test(base) ? base : base.replace(/[+\-−–]?\s*\d+([.,]\d+)?\s*$/, ""))),
    eu = (raw + " " + (m.market || "")).match(/(\d+)\s*:\s*(\d+)/);
  if (eu) return who ? { t: "hcp3", picks: [who], adj: [Number(eu[1]), Number(eu[2])] } : null;
  const as = raw.match(/([+\-−–]\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s*\)?\s*$/);
  if (!as || !who || who === "X") return null;
  const line = Number(as[1].replace(/[−–]/, "-").replace(",", ".").replace(/\s/g, ""));
  if (!Number.isFinite(line) || (line * 4) % 2) return null;
  return { t: "hcp", picks: [who], line };
}
function outcomeResult(spec, gh, ga) {
  if (spec.t === "hcp3") {
    const a = gh + spec.adj[0],
      b = ga + spec.adj[1];
    return spec.picks.includes(a > b ? "1" : a < b ? "2" : "X") ? "won" : "lost";
  }
  if (spec.t === "hcp") {
    const d = (spec.picks[0] === "1" ? gh - ga : ga - gh) + spec.line;
    return d > 0 ? "won" : d < 0 ? "lost" : "void";
  }
  const r = gh > ga ? "1" : gh < ga ? "2" : "X";
  if (spec.t === "combo") {
    const hit = ([k, a, min, max]) => {
      if (k === "res") return a.includes(r);
      if (k === "over") return gh + ga > a;
      if (k === "under") return gh + ga < a;
      if (k === "btts") return gh > 0 && ga > 0;
      if (k === "cero") return (a === "home" ? ga : gh) === 0;
      const g = a === "home" ? gh : a === "away" ? ga : gh + ga;
      return g >= min && g <= max;
    };
    const ok = spec.op === "o" ? spec.parts.some(hit) : spec.parts.every(hit);
    return ok !== !!spec.neg ? "won" : "lost";
  }
  if (spec.t === "btts") return (gh > 0 && ga > 0) === spec.yes ? "won" : "lost";
  if (spec.t === "tts") return (spec.side === "home" ? gh : ga) > 0 === spec.yes ? "won" : "lost";
  if (spec.t === "dnb") return r === "X" ? "void" : spec.picks.includes(r) ? "won" : "lost";
  return spec.picks.includes(r) ? "won" : "lost";
}
// Clave para juntar el mismo mercado de resultado escrito de formas distintas.
const outcomeKey = (spec) =>
  spec
    ? "res|" +
      spec.t +
      "|" +
      (spec.picks || []).join("") +
      "|" +
      (spec.side || "") +
      "|" +
      (spec.yes ?? "") +
      (spec.line != null ? "|" + spec.line : spec.adj ? "|" + spec.adj.join(":") : "") +
      (spec.parts ? "|" + JSON.stringify([spec.op, !!spec.neg, spec.parts]) : "")
    : "";

// ---------- Marcador ----------
function scoreOf(f) {
  const st = statsOf(f);
  return { st, gh: teamStat(st, "home", "goals"), ga: teamStat(st, "away", "goals"), touched: !!st.teams };
}
function heroScoreHtml(f) {
  if (currentMatchRef?.draft) return '<span class="hero-vs">VS</span>';
  const s = scoreOf(f);
  if (!s.touched && !unassigned(s.st, "goals")) return '<span class="hero-vs">VS</span>';
  const pop = window.__kalGoalPop === fixtureKey(f);
  window.__kalGoalPop = null;
  return (
    '<span class="hero-vs hero-score' +
    (pop ? " goal-pop" : "") +
    '" aria-label="Marcador">' +
    s.gh +
    " – " +
    s.ga +
    "</span>"
  );
}
// Cambia un contador de equipo ("goals:home"…). Devuelve true si lo manejó.
function teamStatStep(st, kind, side, delta, f) {
  if (!SIDES.includes(side) || !["goals", "corners", "cards"].includes(kind)) return false;
  st.teams = st.teams || emptyTeams();
  const before = teamStat(st, side, kind),
    after = Math.max(0, before + delta);
  st.teams[side] = { ...st.teams[side], [kind]: after };
  st[kind] = Math.max(0, (Number(st[kind]) || 0) + (after - before));
  if (kind === "goals" && after > before && f) {
    window.__kalGoalPop = fixtureKey(f);
    toast(
      "⚽ ¡Gol de " +
        (side === "home" ? f.home : f.away) +
        "! " +
        teamStat(st, "home", "goals") +
        " – " +
        teamStat(st, "away", "goals"),
    );
    try {
      navigator.vibrate?.([30, 40, 90]);
    } catch {}
  }
  return true;
}
// Fila del marcador: los dos equipos con su contador.
function teamRowHtml(fk, f, st, type, label) {
  const side = (s) =>
    '<div class="lb-side">' +
    '<span class="lb-team-name">' +
    crestHTML(s === "home" ? f.homeCrest : f.awayCrest, s === "home" ? f.home : f.away) +
    "<em>" +
    esc(s === "home" ? f.home : f.away) +
    "</em></span>" +
    statCounter(fk, type + ":" + s, "", teamStat(st, s, type), true, "lb-compact") +
    "</div>";
  const rest = unassigned(st, type);
  return (
    '<div class="lb-stat"><div class="lb-stat-head"><b>' +
    label +
    "</b><span>Total: <b>" +
    (Number(st[type]) || 0) +
    "</b></span></div>" +
    '<div class="lb-sides">' +
    side("home") +
    side("away") +
    "</div>" +
    (type === "goals" ? scorersHtml(fk, f, st) : "") +
    (rest
      ? '<div class="small muted lb-rest">' +
        rest +
        ' sin asignar a un equipo <button type="button" class="linkish" data-st-step="-1" data-st-fk="' +
        esc(fk) +
        '" data-st-target="' +
        type +
        '">quitar 1</button></div>'
      : "") +
    '<div class="lb-lines">' +
    linesFor(fk, (k) => k.type === type) +
    "</div></div>"
  );
}

// ---------- Terminó el partido: resultado con el marcador final ----------
function pendingOutcomeMarkets(fk) {
  const open = openCouponIds(),
    out = new Map();
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => {
      if (fixtureKey(f) !== fk || !open.has(c.id)) return;
      f.markets.forEach((m) => {
        if ((m.settlement || "pending") !== "pending") return;
        const spec = outcomeSpec(m, f);
        if (spec) out.set(marketKey(f, m), { spec, f, m });
      });
    }),
  );
  return out;
}
// Pide confirmar el marcador final y lo guarda. Devuelve { gh, ga } o null si se canceló o no es válido.
function askFinalScore(fk, f) {
  const s = scoreOf(f);
  // V66 · Si ya llevas el marcador (o vino de ESPN) no se vuelve a preguntar: la confirmación final lo muestra.
  const a =
    s.touched || s.st.oficial
      ? s.gh + "-" + s.ga
      : prompt(
          "Marcador final de " + f.home + " vs " + f.away + " (local-visitante), por ejemplo 2-1:",
          s.gh + "-" + s.ga,
        );
  const mm = a && a.match(/^\s*(\d{1,2})\s*[-–:]\s*(\d{1,2})\s*$/);
  if (!mm) return null;
  const gh = Number(mm[1]),
    ga = Number(mm[2]);
  db.stats = db.stats || {};
  const st = JSON.parse(
    JSON.stringify(db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} }),
  );
  st.teams = st.teams || emptyTeams();
  st.teams.home.goals = gh;
  st.teams.away.goals = ga;
  st.goals = gh + ga;
  st.final = true;
  st.updatedAt = new Date().toISOString();
  db.stats[fk] = st;
  return { gh, ga };
}

// ---------- IA del partido ----------
let matchAi = null; // { fk, busy, status, text, error }
function aiChipHtml(ai) {
  if (!ai?.nivel) return "";
  return (
    '<span class="ai-chip is-' +
    esc(ai.nivel) +
    '" title="Estimación del Analista">🤖 ' +
    (ai.p ? "≈ " + Math.round(ai.p * 100) + " % · " : "") +
    esc(ai.nivel) +
    (ai.debil ? " · eslabón débil" : "") +
    (ai.quitar ? " · ✂️ quitar" : "") +
    "</span>"
  );
}
function matchAiHtml(f) {
  if (currentMatchRef?.draft) return "";
  const fk = fixtureKey(f),
    saved = statsOf(f).ai,
    live = matchAi && matchAi.fk === fk ? matchAi : null;
  let body = "";
  if (live?.busy)
    body =
      '<div class="analyst-status"><span class="analyst-dot"></span><span id="matchAiStatus">' +
      esc(live.status || "Conectando…") +
      '</span><button type="button" class="btn sm" data-analyst-cancel>Cancelar</button></div><div class="analyst-md" id="matchAiLive">' +
      renderMd(live.text || "") +
      "</div>";
  else {
    if (live?.error) body += '<div class="notice analyst-error">' + esc(live.error) + "</div>";
    if (saved?.texto)
      body +=
        '<details class="match-ai-saved"' +
        (live && !live.busy && !live.error ? " open" : "") +
        "><summary>Análisis del " +
        esc(new Date(saved.fecha).toLocaleDateString("es-HN", { day: "numeric", month: "short" })) +
        " " +
        esc(new Date(saved.fecha).toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" })) +
        ' <span class="small muted">· toca para ver</span></summary><div class="analyst-md">' +
        renderMd(saved.texto) +
        "</div></details>";
  }
  return (
    '<section class="match-ai"><div class="match-ai-head"><b>🤖 Analista</b>' +
    (live?.busy
      ? ""
      : '<button type="button" class="btn sm" data-match-ai="' +
        esc(fk) +
        '">' +
        (saved?.texto ? "↻ Analizar de nuevo" : "Analizar este partido") +
        "</button>") +
    "</div>" +
    (body ||
      '<p class="small muted">Revisa con IA los mercados que tienes en este partido: probabilidad de cada uno y cuál es el más débil.</p>') +
    "</section>"
  );
}
async function analyzeMatch(fk) {
  if (matchAi?.busy || analystBusy) return toast("Ya hay un análisis en curso.");
  const f = fixtureByKey(fk);
  if (!f) return;
  if (!analystState().clave) return toast("Primero escribe tu código en 🤖 IA → ⚙ Ajustes de la IA.");
  // Mercados pendientes de este partido, sin repetir.
  const open = openCouponIds(),
    seen = new Set(),
    lines = [];
  db.coupons.forEach((c) =>
    c.fixtures.forEach((g) => {
      if (fixtureKey(g) !== fk || !open.has(c.id)) return;
      g.markets.forEach((m) => {
        if ((m.settlement || "pending") !== "pending") return;
        const k = outcomeKey(outcomeSpec(m, g)) || crestNorm(m.market + "|" + m.pick);
        if (seen.has(k)) return;
        seen.add(k);
        lines.push("- " + legLine(g, m, false));
      });
    }),
  );
  if (!lines.length) return toast("No hay mercados pendientes en este partido.");
  const datos = {
    cupon:
      "Analiza solo este partido y estos mercados (están repartidos en mis cupones; no son una sola combinada):\n" +
      lines.join("\n"),
    partidos: analystFixtureList([f]),
    precisionAnalista: aiPrecisionPayload(),
    picksAnteriores: picksPayload(),
    registros: recordsPayload(db.coupons.flatMap((c) => c.fixtures.filter((g) => fixtureKey(g) === fk))),
  };
  const h = analystShortHistory();
  if (h) datos.historial = h;
  matchAi = { fk, busy: true, status: "Conectando…", text: "" };
  renderAll();
  try {
    const { text } = await analystRequest("cupon", datos, {
      job: { destino: "partido", fk },
      onStatus: (s) => {
        matchAi.status = s;
        const el = $("matchAiStatus");
        if (el) el.textContent = s;
      },
      onText: (t) => {
        matchAi.text = t;
        matchAi.status = "Escribiendo…";
        const el = $("matchAiLive");
        if (el) el.innerHTML = renderMd(t);
      },
      onReset: () => (matchAi.text = ""),
    });
    applyMatchAiText(fk, text);
    matchAi = { fk, busy: false };
    save();
  } catch (e) {
    matchAi = { fk, busy: false, error: e.name === "AbortError" ? "Análisis cancelado." : e.message };
  }
  renderAll();
}

// Guarda el texto en el partido y la estimación en cada mercado (en todos los cupones que lo tienen).
function applyMatchAiText(fk, text) {
  db.stats = db.stats || {};
  const st = (db.stats[fk] = db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} });
  st.ai = { texto: stripAiJson(text).slice(0, 6000), fecha: new Date().toISOString() };
  st.updatedAt = st.ai.fecha;
  const v = parseAiVerdict(text);
  const each = (list, fn) =>
    (Array.isArray(list) ? list : list ? [list] : []).forEach((it) =>
      db.coupons.forEach((c) => {
        if (!c.fixtures.some((g) => fixtureKey(g) === fk)) return;
        const hit = findLeg({ fixtures: c.fixtures.filter((g) => fixtureKey(g) === fk) }, it);
        if (hit) fn(hit.m, it);
      }),
    );
  each(v?.selecciones, (m, it) => {
    const nivel = nivelOf(it?.confianza),
      p = Number(it?.p);
    if (nivel) m.ai = { nivel, ...(p > 0 && p <= 1 ? { p: Math.round(p * 100) / 100 } : {}) };
  });
  each(v?.eslabonDebil, (m) => (m.ai = { ...(m.ai || {}), debil: true }));
  save();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-match-ai]");
  if (b) analyzeMatch(b.dataset.matchAi);
});

// ---------- Correcciones de datos guardados ----------
// La casa corta "Clasificación" en "Cla": "Copa de Naciones Africanas, Cla".
function fixCompetitionName(s) {
  return String(s || "")
    .replace(/,\s*Cla\.?$/i, ", Clasificación")
    .replace(/,\s*Clasif\.?$/i, ", Clasificación");
}
function migrateCompetitionNames() {
  let changed = false;
  db.coupons.forEach((c) =>
    (c.fixtures || []).forEach((f) =>
      ["league", "competition"].forEach((k) => {
        const v = fixCompetitionName(f[k]);
        if (f[k] && v !== f[k]) {
          f[k] = v;
          changed = true;
        }
      }),
    ),
  );
  return changed;
}
