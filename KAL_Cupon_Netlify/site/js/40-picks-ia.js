// V30 · Picks de la IA.
// - Los picks salen de «🤖 IA → 🎯 Partidos» (analizar y combinar): como mucho 3 apuestas simples.
// - Cada pick se guarda solo en db.aiPicks y cuenta en el MODO PRUEBA (en unidades, sin dinero): así se mide si
//   la IA de verdad gana antes de arriesgar. Con «💵 Apostar de verdad» el pick pasa a Nuevo cupón con su monto
//   (unidades × tu unidad) y queda marcado como real.
// - El resultado se toma solo de tus cupones guardados (si el mismo mercado se marca ganado/perdido/nulo) o lo
//   marcas a mano en el pick.
"use strict";

const PICKS_PRUEBA_META = 30; // picks resueltos antes de fiarse de los números

const aiPicksList = () => (db.aiPicks = Array.isArray(db.aiPicks) ? db.aiPicks : []);
const pickUnits = (p) => (Number(p.unidades) > 0 ? Math.min(1, Number(p.unidades)) : 0.5);
// Cuota con la que se calcula la ganancia: la real si la hay; si no, la mínima que pidió la IA.
const pickOdd = (p) =>
  Number(p.cuota) > 1 ? Number(p.cuota) : Number(p.cuotaMinima) > 1 ? Number(p.cuotaMinima) : 0;
const pickValue = (p) => (pickOdd(p) && Number(p.p) > 0 ? Number(p.p) * pickOdd(p) - 1 : null);
function pickSplitMatch(partido) {
  const m = String(partido || "").match(/^(.+?)\s+vs\.?\s+(.+)$/i);
  return m ? { home: m[1].trim(), away: m[2].trim() } : { home: String(partido || "").trim(), away: "" };
}

// Lee el bloque <kal-json> de la respuesta y guarda los picks nuevos.
function addPicksFromText(text) {
  const v = parseAiVerdict(text);
  const list = Array.isArray(v?.picks) ? v.picks : [];
  const now = new Date().toISOString(),
    batch = uid(),
    added = [];
  list.slice(0, 3).forEach((it) => {
    const p = Number(it?.p),
      conf = nivelOf(it?.confianza);
    if (!it?.partido || !it?.mercado || !(p > 0 && p <= 1) || conf === "Baja") return;
    const { home, away } = pickSplitMatch(it.partido);
    const pick = {
      id: uid(),
      batch,
      created: now,
      updated: now,
      partido: String(it.partido).slice(0, 120),
      home,
      away,
      fecha: /^\d{4}-\d{2}-\d{2}$/.test(it.fecha || "") ? it.fecha : "",
      hora: /^\d{1,2}:\d{2}$/.test(it.hora || "") ? it.hora.padStart(5, "0") : "",
      competicion: String(it.competicion || "").slice(0, 80),
      mercado: String(it.mercado).slice(0, 120),
      seleccion: String(it.seleccion || "").slice(0, 80),
      cuota: Number(it.cuota) > 1 ? Math.round(Number(it.cuota) * 100) / 100 : null,
      cuotaMinima: Number(it.cuotaMinima) > 1 ? Math.round(Number(it.cuotaMinima) * 100) / 100 : null,
      p: Math.round(p * 100) / 100,
      confianza: conf || "Media",
      unidades: Number(it.unidades) >= 1 ? 1 : 0.5,
      motivo: String(it.motivo || "").slice(0, 240),
      result: "pending",
      real: false,
    };
    // El mismo pick pedido dos veces el mismo día no se duplica.
    const dup = aiPicksList().some(
      (x) =>
        crestNorm(x.partido) === crestNorm(pick.partido) &&
        crestNorm(x.mercado + " " + x.seleccion) === crestNorm(pick.mercado + " " + pick.seleccion) &&
        String(x.created).slice(0, 10) === now.slice(0, 10),
    );
    // Un partido, un pick: si la IA repite partido (Más de 1.5 y Más de 2.5), vale el primero (el más sólido).
    const sameMatch = added.some((x) => crestNorm(x.partido) === crestNorm(pick.partido));
    if (!dup && !sameMatch) added.push(pick);
  });
  aiPicksList().push(...added);
  return { added, sinApuesta: !!v?.sinApuesta && !added.length, parsed: !!v };
}

// Resultado automático: si el mismo mercado está en un cupón guardado y ya se marcó.
function syncPicksFromCoupons() {
  let changed = false;
  aiPicksList().forEach((p) => {
    if (p.result !== "pending" || p.manual) return;
    for (const c of db.coupons) {
      const hit = findLeg(c, { partido: p.partido, mercado: p.mercado, seleccion: p.seleccion });
      const s = hit?.m?.settlement;
      if (s === "won" || s === "lost" || s === "void") {
        p.result = s;
        p.resolvedAt = new Date().toISOString();
        p.updated = p.resolvedAt;
        p.fromCoupon = c.id;
        changed = true;
        break;
      }
    }
  });
  return changed;
}

function picksStats(filter = () => true) {
  const all = aiPicksList().filter(filter),
    done = all.filter((p) => p.result === "won" || p.result === "lost");
  let units = 0,
    profitU = 0,
    stakeL = 0,
    profitL = 0,
    pSum = 0;
  done.forEach((p) => {
    const u = pickUnits(p),
      odd = pickOdd(p) || 1;
    units += u;
    profitU += p.result === "won" ? u * (odd - 1) : -u;
    pSum += Number(p.p) || 0;
    if (p.real && Number(p.stake) > 0) {
      stakeL += Number(p.stake);
      profitL += p.result === "won" ? Number(p.stake) * (odd - 1) : -Number(p.stake);
    }
  });
  const won = done.filter((p) => p.result === "won").length;
  return {
    total: all.length,
    pending: all.filter((p) => p.result === "pending").length,
    resolved: done.length,
    won,
    hit: done.length ? won / done.length : null,
    pMedia: done.length ? pSum / done.length : null,
    units,
    profitU,
    yield: units ? profitU / units : null,
    stakeL,
    profitL,
  };
}
// Lo que se le dice a la IA sobre sus picks anteriores (para que se corrija).
function picksPayload() {
  const s = picksStats();
  if (!s.resolved) return undefined;
  return {
    resueltos: s.resolved,
    acertados: s.won,
    probabilidadMediaQueDiste: Math.round(s.pMedia * 100) / 100,
    aciertoReal: Math.round(s.hit * 100) / 100,
    gananciaEnUnidades: Math.round(s.profitU * 100) / 100,
  };
}

// ---------- Pantalla ----------
const pkPct = (x) => Math.round(x * 100) + " %";
const pkSigned = (x, d = 2) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(d);
function picksVerdictHtml(s) {
  if (!s.resolved)
    return (
      '<div class="notice">🧪 <b>Modo prueba.</b> Cada pick se registra solo y cuenta en unidades, sin dinero. Cuando haya ' +
      PICKS_PRUEBA_META +
      " picks resueltos sabrás si la IA gana de verdad.</div>"
    );
  if (s.resolved < PICKS_PRUEBA_META)
    return (
      '<div class="notice">🧪 <b>' +
      s.resolved +
      " de " +
      PICKS_PRUEBA_META +
      " picks resueltos.</b> Aún es poco para saber si la IA gana" +
      (s.profitU < 0 ? ", y por ahora va en negativo" : "") +
      ". Si apuestas de verdad, que sea 1 unidad como máximo.</div>"
    );
  return s.yield > 0
    ? '<div class="notice pick-good">✅ <b>La IA va en positivo</b> con ' +
        s.resolved +
        " picks (rendimiento " +
        pkSigned(s.yield * 100, 1) +
        " %). Sigue con montos fijos de 1 unidad o menos: una buena racha no garantiza la siguiente.</div>"
    : '<div class="notice pick-bad">⛔ <b>La IA va en negativo</b> con ' +
        s.resolved +
        " picks (rendimiento " +
        pkSigned(s.yield * 100, 1) +
        " %). Con estos números no conviene seguirla con dinero real.</div>";
}
function pickCardHtml(p) {
  const v = pickValue(p),
    when = [p.fecha ? p.fecha.split("-").reverse().join("/") : "", p.hora].filter(Boolean).join(" · "),
    res = { won: "✓ Ganado", lost: "✕ Perdido", void: "＝ Nulo" }[p.result],
    btn = (val, label, cls) =>
      '<button type="button" class="mk-btn ' +
      cls +
      (p.result === val ? " selected" : "") +
      '" data-pick-res="' +
      esc(p.id) +
      '" data-v="' +
      val +
      '">' +
      label +
      "</button>";
  return (
    '<article class="pick-card st-' +
    esc(p.result) +
    '" data-pick="' +
    esc(p.id) +
    '"><div class="pick-top"><b>' +
    esc(p.partido) +
    "</b>" +
    (when ? "<small>" + esc(when) + "</small>" : "") +
    '</div><div class="pick-mk">' +
    esc(p.mercado) +
    (p.seleccion ? " · <b>" + esc(p.seleccion) + "</b>" : "") +
    '</div><div class="pick-meta">' +
    (p.cuota
      ? "<span>Cuota <b>" + esc(p.cuota.toFixed(2)) + "</b></span>"
      : p.cuotaMinima
        ? "<span>Solo si la cuota es <b>≥ " + esc(p.cuotaMinima.toFixed(2)) + "</b></span>"
        : "") +
    "<span>≈ " +
    pkPct(p.p) +
    "</span>" +
    (v !== null ? "<span>valor " + pkSigned(v * 100, 0) + " %</span>" : "") +
    "<span>" +
    esc(p.confianza) +
    "</span><span>" +
    (pickUnits(p) === 1 ? "1 unidad" : "½ unidad") +
    "</span></div>" +
    (p.motivo ? '<div class="pick-why small muted">' + esc(p.motivo) + "</div>" : "") +
    '<div class="pick-tags"><span class="pick-tag">🧪 Prueba</span>' +
    (p.real ? '<span class="pick-tag real">💵 Real · ' + money(Number(p.stake) || 0) + "</span>" : "") +
    (res
      ? '<span class="pick-tag res-' +
        esc(p.result) +
        '">' +
        res +
        (p.fromCoupon ? " (de tu cupón)" : "") +
        "</span>"
      : "") +
    "</div>" +
    (p.result === "pending"
      ? '<div class="pick-actions">' +
        (p.real
          ? ""
          : '<button type="button" class="btn sm gold" data-pick-real="' +
            esc(p.id) +
            '">💵 Apostar de verdad</button>') +
        '<button type="button" class="btn sm" data-pick-odd="' +
        esc(p.id) +
        '">✎ Cuota</button><button type="button" class="btn sm" data-pick-del="' +
        esc(p.id) +
        '" aria-label="Borrar pick">🗑</button></div><div class="mk-actions">' +
        btn("won", "✓ Ganado", "won") +
        btn("lost", "✕ Perdido", "lost") +
        btn("void", "＝ Nulo", "void") +
        "</div>"
      : '<div class="pick-actions"><button type="button" class="btn sm" data-pick-res="' +
        esc(p.id) +
        '" data-v="pending">↺ Volver a pendiente</button></div>') +
    "</article>"
  );
}
// Pasa el pick a Nuevo cupón para apostarlo con dinero real.
function betPickForReal(id) {
  const p = aiPicksList().find((x) => x.id === id);
  if (!p) return;
  const s = picksStats();
  const avisos = [];
  if (s.resolved < PICKS_PRUEBA_META)
    avisos.push(
      "La IA lleva " +
        s.resolved +
        " de " +
        PICKS_PRUEBA_META +
        " picks de prueba resueltos: todavía no se sabe si gana.",
    );
  else if (s.yield <= 0)
    avisos.push("La IA va en negativo en modo prueba (" + pkSigned(s.yield * 100, 1) + " %).");
  const streak = lossStreak();
  if (streak >= (Number(bankrollCfg().pausaTras) || 3))
    avisos.push("Llevas " + streak + " cupones perdidos seguidos: tu regla dice hacer una pausa.");
  let cuota = Number(p.cuota) || 0;
  if (!cuota) {
    const a = prompt(
      "¿Qué cuota te da tu casa para «" +
        p.mercado +
        " · " +
        p.seleccion +
        "»?" +
        (p.cuotaMinima ? " (vale la pena desde " + p.cuotaMinima.toFixed(2) + ")" : ""),
      p.cuotaMinima ? p.cuotaMinima.toFixed(2) : "",
    );
    if (a === null) return;
    cuota = Number(String(a).replace(",", "."));
    if (!(cuota > 1)) return toast("Escribe una cuota válida, por ejemplo 1.75.");
    if (p.cuotaMinima && cuota < p.cuotaMinima)
      avisos.push(
        "Tu casa paga " +
          cuota.toFixed(2) +
          ", menos que la cuota mínima (" +
          p.cuotaMinima.toFixed(2) +
          "): así el pick no tiene valor.",
      );
  }
  let stake = Math.round(pickUnits(p) * unitStake() * 100) / 100;
  if (!stake) {
    const a = prompt(
      "¿Cuánto vas a apostar (L)? Define tu banca en Ajustes para que KAL lo calcule solo.",
      "",
    );
    if (a === null) return;
    stake = Number(String(a).replace(",", "."));
    if (!(stake > 0)) return toast("Escribe un monto válido.");
  }
  if (
    !confirm(
      (avisos.length ? "⚠️ " + avisos.join("\n⚠️ ") + "\n\n" : "") +
        "¿Apostar " +
        money(stake) +
        " a «" +
        p.partido +
        " · " +
        p.mercado +
        " · " +
        p.seleccion +
        "» a cuota " +
        cuota.toFixed(2) +
        "?",
    )
  )
    return;
  p.real = true;
  p.stake = stake;
  p.cuota = Math.round(cuota * 100) / 100;
  p.updated = new Date().toISOString();
  save();
  const [y, m, d] = (p.fecha || localISODate()).split("-");
  const text = [
    (p.home || p.partido) + (p.away ? " vs. " + p.away : ""),
    d + "/" + m + "/" + y + " • " + (p.hora || "12:00"),
    String(p.mercado).replace(/:/g, " -"),
    String(p.seleccion || "").replace(/:/g, " -") || "—",
    p.cuota.toFixed(2),
  ].join("\n");
  go("new");
  $("raw").value = text;
  readText();
  $("stake").value = String(stake);
  $("totalOdds").value = p.cuota.toFixed(2);
  $("payout").value = String(Math.round(stake * p.cuota * 100) / 100);
  $("couponName").value = "Pick IA · " + p.partido;
  ["stake", "totalOdds", "payout"].forEach((id) => $(id).classList.remove("need-input"));
  if (typeof updatePayoutHint === "function") updatePayoutHint();
  toast("💵 Elige tu casa y guarda el cupón. El pick queda marcado como apuesta real.");
}

document.addEventListener("click", (e) => {
  const real = e.target.closest("[data-pick-real]");
  if (real) return betPickForReal(real.dataset.pickReal);
  const res = e.target.closest("[data-pick-res]");
  if (res) {
    const p = aiPicksList().find((x) => x.id === res.dataset.pickRes);
    if (!p) return;
    p.result = res.dataset.v;
    p.manual = res.dataset.v !== "pending";
    p.resolvedAt = res.dataset.v === "pending" ? null : new Date().toISOString();
    if (res.dataset.v === "pending") delete p.fromCoupon;
    p.updated = new Date().toISOString();
    save();
    return renderAnalyst();
  }
  const odd = e.target.closest("[data-pick-odd]");
  if (odd) {
    const p = aiPicksList().find((x) => x.id === odd.dataset.pickOdd);
    if (!p) return;
    const a = prompt("Cuota que te da tu casa para este pick:", p.cuota ? p.cuota.toFixed(2) : "");
    if (a === null) return;
    const v = Number(String(a).replace(",", "."));
    if (!(v > 1)) return toast("Escribe una cuota válida, por ejemplo 1.75.");
    p.cuota = Math.round(v * 100) / 100;
    p.updated = new Date().toISOString();
    save();
    if (p.cuotaMinima && v < p.cuotaMinima)
      toast("Con esa cuota el pick no tiene valor (mínimo " + p.cuotaMinima.toFixed(2) + ").");
    return renderAnalyst();
  }
  const del = e.target.closest("[data-pick-del]");
  if (del) {
    const id = del.dataset.pickDel;
    if (!confirm("¿Borrar este pick? Dejará de contar en las estadísticas de la IA.")) return;
    db.aiPicks = aiPicksList().filter((x) => x.id !== id);
    db.deleted = db.deleted || {};
    db.deleted.aiPicks = [...(db.deleted.aiPicks || []), id].slice(-2000);
    save();
    return renderAnalyst();
  }
});
