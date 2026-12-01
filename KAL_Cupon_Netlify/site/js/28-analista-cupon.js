// El análisis del Analista se guarda dentro del cupón (V16.5) y se compara con el resultado.
// - La revisión termina con un bloque <kal-json>…</kal-json> (oculto en pantalla) con la confianza de cada
//   selección y el eslabón más débil.
// - Se pega al cupón: si analizas desde Nuevo cupón, al guardarlo; si eliges un cupón pendiente en el Analista, al
//   momento; si pegas el texto de un cupón ya guardado, se reconoce por sus partidos.
// - Cada selección queda con m.ai = { nivel: "Alta" | "Media" | "Baja", debil: true|false }.
// - Al resolverse el cupón: "El Analista lo vio venir" / "Falló algo que veía con confianza Alta"…, y en
//   Estadísticas, el acierto del Analista por nivel de confianza.
"use strict";

const AI_JSON_RE = /<kal-json>([\s\S]*?)<\/kal-json>/i;
// Quita el bloque de datos del texto que se muestra (también cuando aún está llegando a medias).
function stripAiJson(text) {
  return String(text || "")
    .replace(AI_JSON_RE, "")
    .replace(/<kal-json>[\s\S]*$/i, "")
    .trimEnd();
}
function parseAiVerdict(text) {
  const m = String(text || "").match(AI_JSON_RE);
  if (!m) return null;
  try {
    const raw = m[1].replace(/^```(?:json)?|```$/g, "").trim();
    const d = JSON.parse(raw);
    return d && typeof d === "object" ? d : null;
  } catch {
    return null;
  }
}

const fixtureSig = (fixtures) =>
  (fixtures || [])
    .map((f) => matchPairKey(f))
    .sort()
    .join("~");
const words = (s) =>
  crestNorm(s)
    .split(" ")
    .filter((w) => w.length > 1 && !["de", "del", "la", "el", "vs", "y", "a", "mas", "menos"].includes(w));
function overlap(a, b) {
  const A = new Set(words(a)),
    B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  A.forEach((w) => B.has(w) && n++);
  return n / Math.min(A.size, B.size);
}
// Busca en el cupón la selección que nombra el Analista.
function findLeg(c, item) {
  const partido = String(item?.partido || ""),
    texto = String(item?.mercado || "") + " " + String(item?.seleccion || "");
  let best = null;
  c.fixtures.forEach((f) => {
    const fs = Math.max(overlap(partido, f.home + " " + f.away), partido ? 0 : 0.5);
    if (fs < 0.5) return;
    f.markets.forEach((m) => {
      const ms = overlap(texto, (m.market || "") + " " + (m.pick || ""));
      // La línea (1.5, 2.5…) debe coincidir si el Analista la menciona.
      const nums = (s) => (String(s).match(/\d+[.,]\d/g) || []).map((x) => x.replace(",", "."));
      const ln = nums(texto),
        lm = nums((m.market || "") + " " + (m.pick || ""));
      const lineOk = !ln.length || !lm.length || ln.some((x) => lm.includes(x));
      const score = fs + ms + (lineOk ? 0 : -1);
      if (ms >= 0.4 && lineOk && (!best || score > best.score)) best = { f, m, score };
    });
  });
  return best;
}
const NIVELES = ["Alta", "Media", "Baja"];
const nivelOf = (v) => NIVELES.find((n) => crestNorm(n) === crestNorm(v)) || null;

function attachAnalysis(c, text) {
  const v = parseAiVerdict(text);
  c.analysis = {
    fecha: new Date().toISOString(),
    texto: stripAiJson(text).slice(0, 8000),
    veredicto: v?.veredicto ? String(v.veredicto).slice(0, 40) : null,
    probabilidad: Number.isFinite(Number(v?.probabilidad)) ? Number(v.probabilidad) : null,
  };
  // Las marcas anteriores se reemplazan por las de este análisis.
  c.fixtures.forEach((f) => f.markets.forEach((m) => delete m.ai));
  (Array.isArray(v?.selecciones) ? v.selecciones : []).forEach((it) => {
    const hit = findLeg(c, it),
      nivel = nivelOf(it?.confianza),
      prob = Number(it?.p);
    if (hit && nivel)
      hit.m.ai = {
        ...(hit.m.ai || {}),
        nivel,
        ...(prob > 0 && prob <= 1 ? { p: Math.round(prob * 100) / 100 } : {}),
      };
  });
  aiCutTargets(c.fixtures, v).forEach((k) => {
    const [fi, mi] = k.split("|").map(Number),
      m = c.fixtures[fi]?.markets?.[mi];
    if (m) m.ai = { ...(m.ai || {}), quitar: true };
  });
  (Array.isArray(v?.eslabonDebil) ? v.eslabonDebil : v?.eslabonDebil ? [v.eslabonDebil] : []).forEach(
    (it) => {
      const hit = findLeg(c, it);
      if (hit) hit.m.ai = { ...(hit.m.ai || {}), debil: true };
    },
  );
  touchCoupon(c);
}

// Selecciones que el Analista recomienda quitar ("quitar" del bloque de datos). Un elemento sin "mercado" es el
// partido entero. Devuelve un Set de "índicePartido|índiceMercado".
function aiCutTargets(fixtures, v) {
  const out = new Set(),
    c = { fixtures };
  (Array.isArray(v?.quitar) ? v.quitar : []).forEach((it) => {
    if (!it?.partido) return;
    if (!it.mercado) {
      fixtures.forEach((f, fi) => {
        if (overlap(String(it.partido), f.home + " " + f.away) >= 0.5)
          f.markets.forEach((m, mi) => out.add(fi + "|" + mi));
      });
      return;
    }
    const hit = findLeg(c, it);
    if (hit) out.add(fixtures.indexOf(hit.f) + "|" + hit.f.markets.indexOf(hit.m));
  });
  return out;
}
// Nuevo cupón: aplica los cortes del Analista. En un BetBuilder que pierde selecciones la casa recalcula la
// cuota del paquete: se borra y se avisa (no se inventa).
let draftAiVerdict = null;
function draftCutBoxHtml() {
  const t = draftAiVerdict ? aiCutTargets(draftSelections, draftAiVerdict) : new Set();
  if (!t.size) return "";
  const partidos = new Set([...t].map((k) => k.split("|")[0])),
    enteros = [...partidos].filter((fi) =>
      draftSelections[fi].markets.every((_, mi) => t.has(fi + "|" + mi)),
    ).length,
    p = Number(draftAiVerdict.probabilidadSinQuitar);
  return (
    '<div class="notice ai-cut" id="aiCutBox">✂️ <b>El Analista recomienda quitar ' +
    t.size +
    " selección(es)</b> de " +
    partidos.size +
    " partido(s)" +
    (enteros ? " (" + enteros + " partido(s) enteros)" : "") +
    (p > 0 && p <= 1 ? ". Sin ellas, el cupón quedaría en ≈ " + Math.round(p * 1000) / 10 + " %" : "") +
    '.<div class="row"><button type="button" class="btn sm gold" data-ai-cut>✂️ Quitarlas del cupón</button></div></div>'
  );
}
function applyDraftCut() {
  const t = draftAiVerdict ? aiCutTargets(draftSelections, draftAiVerdict) : new Set();
  if (!t.size) return toast("No hay selecciones para quitar.");
  let bbChanged = 0,
    n = 0;
  draftSelections = draftSelections
    .map((f, fi) => {
      const keep = f.markets.filter((_, mi) => !t.has(fi + "|" + mi));
      n += f.markets.length - keep.length;
      if (keep.length && keep.length < f.markets.length && f.markets.some((m) => m.builder)) {
        bbChanged++;
        f.builderOdd = "";
        f.totalOdds = "";
        keep.forEach((m) => (m.builderOdd = ""));
      }
      f.markets = keep;
      return f;
    })
    .filter((f) => f.markets.length);
  // Cuota total: solo si se conocen todas (cada BetBuilder una vez).
  let prod = 1,
    ok = draftSelections.length > 0;
  draftSelections.forEach((f) => {
    if (f.markets.some((m) => m.builder)) {
      const b = Number(f.builderOdd);
      if (b > 1) prod *= b;
      else ok = false;
    } else
      f.markets.forEach((m) => {
        const o = Number(String(m.odd || "").replace(",", "."));
        if (o > 1) prod *= o;
        else ok = false;
      });
  });
  $("totalOdds").value = ok ? String(Math.round(prod * 100) / 100) : "";
  $("payout").value = "";
  $("totalOdds").classList.toggle("need-input", !ok);
  draftAiVerdict = null;
  if (typeof updatePayoutHint === "function") updatePayoutHint();
  renderPreview();
  document.getElementById("aiCutBox")?.remove();
  toast(
    "✂️ Quitadas " +
      n +
      " selección(es)." +
      (bbChanged
        ? " " + bbChanged + " BetBuilder cambió: tu casa recalcula su cuota, escríbela en «Cuota total»."
        : ""),
  );
}
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-ai-cut]")) applyDraftCut();
});

// Se llama al terminar una revisión. source: { couponId } | { draft: true } | { text }
function onAnalystCouponDone(text, source = {}) {
  let c = source.couponId ? db.coupons.find((x) => x.id === source.couponId) : null;
  if (!c && source.text) {
    try {
      const sig = fixtureSig(parseCoupon(source.text).fixtures);
      if (sig)
        c = db.coupons.find((x) => calcCoupon(x).status === "pending" && fixtureSig(x.fixtures) === sig);
    } catch {}
  }
  if (c) {
    attachAnalysis(c, text);
    save();
    toast("🤖 Análisis guardado en el cupón «" + c.name + "».");
    return;
  }
  // Nuevo cupón: ofrece quitar lo que el Analista descarta.
  if (source.draft) {
    draftAiVerdict = parseAiVerdict(text);
    const box = draftCutBoxHtml();
    if (box) $("previewAnalystOut")?.insertAdjacentHTML("beforeend", box);
  }
  // Aún no está guardado: se pega cuando se guarde un cupón con los mismos partidos.
  const sig = source.draft
    ? fixtureSig(draftSelections)
    : source.text
      ? fixtureSig(parseCoupon(source.text).fixtures)
      : "";
  if (sig) analystSave({ pendiente: { sig, texto: text, fecha: new Date().toISOString() } });
}
// Al guardar un cupón: si hay un análisis pendiente de esos mismos partidos (de las últimas 12 h), se le pega.
function attachPendingAnalysis(c) {
  const p = analystState().pendiente;
  if (!p?.sig || p.sig !== fixtureSig(c.fixtures)) return false;
  if (Date.now() - Date.parse(p.fecha || 0) > 12 * 3600000) return false;
  attachAnalysis(c, p.texto);
  analystSave({ pendiente: null });
  return true;
}

// ---------- ¿Acertó el Analista? ----------
const legName = (f, m) => f.home + " vs " + f.away + " · " + [m.market, m.pick].filter(Boolean).join(": ");
function couponAiOutcome(c) {
  if (!c.analysis) return null;
  const r = calcCoupon(c);
  const legs = c.fixtures.flatMap((f) => f.markets.map((m) => ({ f, m })));
  if (r.status === "lost") {
    const lost = legs.filter((x) => x.m.settlement === "lost");
    const seen = lost.filter((x) => x.m.ai?.debil || x.m.ai?.nivel === "Baja");
    if (seen.length)
      return {
        kind: "good",
        text: "🤖 El Analista lo vio venir: había marcado como débil " + legName(seen[0].f, seen[0].m) + ".",
      };
    const high = lost.find((x) => x.m.ai?.nivel === "Alta");
    if (high)
      return {
        kind: "bad",
        text:
          "🤖 Falló una selección que el Analista veía con confianza Alta: " + legName(high.f, high.m) + ".",
      };
    return lost.length
      ? {
          kind: "mid",
          text:
            "🤖 El Analista no había señalado la selección que falló: " + legName(lost[0].f, lost[0].m) + ".",
        }
      : null;
  }
  if (r.status === "won") {
    const risky = /arriesg/i.test(c.analysis.veredicto || "");
    return risky
      ? { kind: "mid", text: "🤖 El Analista lo veía arriesgado, pero salió." }
      : { kind: "good", text: "🤖 El Analista lo veía razonable y acertó." };
  }
  return {
    kind: "pending",
    text: "🤖 Analizado" + (c.analysis.veredicto ? ": " + c.analysis.veredicto : "") + ".",
  };
}
function couponAnalysisHtml(c) {
  if (!c.analysis) return "";
  const o = couponAiOutcome(c);
  return (
    '<details class="coupon-ai is-' +
    esc(o?.kind || "pending") +
    '"><summary>' +
    esc(o?.text || "🤖 Analizado") +
    ' <span class="small muted">· ver análisis</span></summary><div class="analyst-md">' +
    renderMd(c.analysis.texto) +
    "</div></details>"
  );
}

// Acierto del Analista: por nivel de confianza y en el eslabón débil.
function aiAccuracy() {
  const by = { Alta: { won: 0, lost: 0 }, Media: { won: 0, lost: 0 }, Baja: { won: 0, lost: 0 } };
  let analyzed = 0,
    pSum = 0,
    pN = 0,
    pWon = 0,
    lostCoupons = 0,
    foreseen = 0,
    weakFlags = 0,
    weakLost = 0;
  const seen = new Set();
  db.coupons.forEach((c) => {
    if (!c.analysis) return;
    analyzed++;
    c.fixtures.forEach((f) =>
      f.markets.forEach((m) => {
        if (!m.ai || (m.settlement !== "won" && m.settlement !== "lost")) return;
        const k = c.id + "|" + marketKey(f, m);
        if (seen.has(k)) return;
        seen.add(k);
        if (m.ai.nivel && by[m.ai.nivel]) by[m.ai.nivel][m.settlement]++;
        if (m.ai.p) {
          pSum += m.ai.p;
          pN++;
          if (m.settlement === "won") pWon++;
        }
        if (m.ai.debil) {
          weakFlags++;
          if (m.settlement === "lost") weakLost++;
        }
      }),
    );
    if (calcCoupon(c).status === "lost") {
      lostCoupons++;
      if (
        c.fixtures.some((f) =>
          f.markets.some((m) => m.settlement === "lost" && (m.ai?.debil || m.ai?.nivel === "Baja")),
        )
      )
        foreseen++;
    }
  });
  // Calibración: probabilidad media que dio frente a lo que de verdad acertó.
  const calibration = pN ? { n: pN, predicted: pSum / pN, actual: pWon / pN } : null;
  return { analyzed, by, lostCoupons, foreseen, weakFlags, weakLost, calibration };
}
// Lo que se le envía al Analista sobre sus propios aciertos, para que se corrija.
function aiPrecisionPayload() {
  const a = aiAccuracy();
  const n = NIVELES.reduce((s, k) => s + a.by[k].won + a.by[k].lost, 0);
  if (!n) return undefined;
  const lvl = (k) => ({ acertadas: a.by[k].won, falladas: a.by[k].lost });
  return {
    porConfianza: { Alta: lvl("Alta"), Media: lvl("Media"), Baja: lvl("Baja") },
    cuponesPerdidos: a.lostCoupons,
    perdidosQueSenalaste: a.foreseen,
    ...(a.calibration
      ? {
          calibracion: {
            selecciones: a.calibration.n,
            probabilidadMediaQueDiste: Math.round(a.calibration.predicted * 100) / 100,
            aciertoReal: Math.round(a.calibration.actual * 100) / 100,
          },
        }
      : {}),
  };
}
function aiAccuracyHtml() {
  const a = aiAccuracy();
  if (!a.analyzed)
    return '<div class="empty small">Analiza tus cupones antes de apostar (Nuevo cupón → 🤖 Analizar) y aquí verás si el Analista acierta.</div>';
  const row = (n) => {
    const x = a.by[n],
      t = x.won + x.lost;
    return (
      '<div class="perf-house"><b>Confianza ' +
      n +
      "</b><small>" +
      t +
      " selecciones resueltas</small><span>" +
      (t ? Math.round((x.won / t) * 100) + " % acertadas" : "—") +
      "</span></div>"
    );
  };
  return (
    '<div class="perf-houses">' +
    NIVELES.map(row).join("") +
    '</div><p class="small">' +
    a.analyzed +
    " cupones analizados" +
    (a.lostCoupons
      ? " · en <b>" +
        a.foreseen +
        " de " +
        a.lostCoupons +
        "</b> perdidos, el Analista había marcado como débil la selección que falló"
      : "") +
    (a.weakFlags ? " · de sus " + a.weakFlags + " eslabones débiles, fallaron " + a.weakLost : "") +
    ".</p>" +
    (a.calibration && a.calibration.n >= 5
      ? '<p class="small">Calibración: en ' +
        a.calibration.n +
        " selecciones dio de media un <b>" +
        Math.round(a.calibration.predicted * 100) +
        " %</b> de probabilidad y acertaron el <b>" +
        Math.round(a.calibration.actual * 100) +
        " %</b>.</p>"
      : "")
  );
}
