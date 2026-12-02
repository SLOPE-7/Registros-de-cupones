// V34 · Objetivo del mes y "si hubiera seguido a la IA".
// 1) Objetivo del mes (db.settings.objetivo = { meta, limite }): barra desde tu límite de pérdida hasta tu meta de
//    ganancia con el resultado del mes (cupones cerrados creados este mes). Al llegar al límite, guardar un cupón
//    nuevo queda bloqueado hasta el mes siguiente (se puede seguir escribiendo SEGUIR). Al llegar a la meta, avisa.
// 2) Tú frente a la IA: desde el primer pick de la IA, tu balance real y el que habrías tenido apostando sus picks
//    con tu unidad actual (1 o ½ unidad por pick). Dos líneas en el tiempo, con nombre al final y guía al tocar.
"use strict";

// ---------- Objetivo del mes ----------
const monthKey = (d = new Date()) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
const goalCfg = () => {
  const o = db.settings?.objetivo || {};
  return {
    meta: Number(o.meta) > 0 ? Number(o.meta) : 0,
    limite: Number(o.limite) > 0 ? Number(o.limite) : 0,
  };
};
function monthResult(key = monthKey()) {
  let net = 0,
    atRisk = 0,
    n = 0;
  db.coupons.forEach((c) => {
    if (String(c.created || "").slice(0, 7) !== key) return;
    const r = calcCoupon(c);
    if (r.status === "pending") atRisk += Number(c.stake) || 0;
    else if (r.net !== null) {
      net += Number(r.net) || 0;
      n++;
    }
  });
  return { net: Math.round(net * 100) / 100, atRisk, n };
}
const goalLimitHit = () => {
  const g = goalCfg();
  return !!g.limite && monthResult().net <= -g.limite;
};
function goalCardHtml() {
  const g = goalCfg(),
    m = monthResult(),
    mes = new Date().toLocaleDateString("es-HN", { month: "long" });
  if (!g.meta && !g.limite)
    return (
      '<section class="goal-card is-empty"><div><b>🎯 Objetivo de ' +
      esc(mes) +
      '</b><span>Ponte una meta de ganancia y un límite de pérdida. Al llegar al límite, KAL frena los cupones nuevos hasta el mes siguiente.</span></div><button type="button" class="btn gold sm" data-goal-edit>Definir</button></section>'
    );
  const lo = g.limite || Math.max(1, Math.abs(Math.min(0, m.net))),
    hi = g.meta || Math.max(1, Math.max(0, m.net)),
    // Posición del cero y del resultado en la barra (de −límite a +meta).
    zero = (lo / (lo + hi)) * 100,
    pos = Math.max(0, Math.min(100, ((m.net + lo) / (lo + hi)) * 100)),
    hitMeta = g.meta && m.net >= g.meta,
    hitLim = g.limite && m.net <= -g.limite,
    near = !hitLim && g.limite && m.net <= -0.8 * g.limite,
    state = hitLim
      ? '<div class="goal-msg is-bad">🛑 <b>Llegaste a tu límite de pérdida.</b> Los cupones nuevos quedan bloqueados hasta el 1 del mes que viene.</div>'
      : hitMeta
        ? '<div class="goal-msg is-good">✅ <b>¡Llegaste a tu meta!</b> Buen momento para parar este mes y cuidar la ganancia.</div>'
        : near
          ? '<div class="goal-msg is-warn">⚠️ Estás a ' +
            esc(money(g.limite + m.net)) +
            " de tu límite de pérdida.</div>"
          : "";
  return (
    '<section class="goal-card' +
    (hitLim ? " is-bad" : hitMeta ? " is-good" : "") +
    '"><div class="goal-head"><b>🎯 Objetivo de ' +
    esc(mes) +
    '</b><button type="button" class="linkish" data-goal-edit>Editar</button></div><div class="goal-now"><strong class="' +
    (m.net >= 0 ? "gain" : "loss") +
    '">' +
    esc((m.net >= 0 ? "+" : "−") + money(Math.abs(m.net))) +
    "</strong><span>" +
    m.n +
    " cupón(es) cerrados este mes" +
    (m.atRisk ? " · " + esc(money(m.atRisk)) + " en juego" : "") +
    '</span></div><div class="goal-track" role="img" aria-label="Resultado del mes ' +
    esc(money(m.net)) +
    (g.limite ? ", límite −" + esc(money(g.limite)) : "") +
    (g.meta ? ", meta +" + esc(money(g.meta)) : "") +
    '"><i class="goal-zero" style="left:' +
    zero.toFixed(1) +
    '%"></i><i class="goal-fill ' +
    (m.net >= 0 ? "is-gain" : "is-loss") +
    '" style="left:' +
    Math.min(zero, pos).toFixed(1) +
    "%;width:" +
    Math.abs(pos - zero).toFixed(1) +
    '%"></i><i class="goal-dot" style="left:' +
    pos.toFixed(1) +
    '%"></i></div><div class="goal-scale"><span>' +
    (g.limite ? "Límite −" + esc(money(g.limite)) : "Sin límite") +
    "</span><span>0</span><span>" +
    (g.meta ? "Meta +" + esc(money(g.meta)) : "Sin meta") +
    "</span></div>" +
    state +
    "</section>"
  );
}
function editGoal() {
  const g = goalCfg(),
    bank = typeof bankrollAmount === "function" ? bankrollAmount() : 0,
    sug = bank ? Math.max(10, Math.round((bank * 0.1) / 5) * 5) : "";
  const a = prompt("¿Cuánto quieres ganar este mes? (L, 0 = sin meta)", String(g.meta || sug));
  if (a === null) return;
  const b = prompt(
    "¿Cuánto es lo máximo que aceptas perder este mes? (L, 0 = sin límite)",
    String(g.limite || sug),
  );
  if (b === null) return;
  const meta = Math.max(0, Number(String(a).replace(",", ".")) || 0),
    limite = Math.max(0, Number(String(b).replace(",", ".")) || 0);
  db.settings = { ...(db.settings || {}), objetivo: { meta, limite }, updatedAt: new Date().toISOString() };
  save();
  renderAll();
  toast(meta || limite ? "🎯 Objetivo del mes guardado." : "Objetivo del mes quitado.");
}
function renderGoalCard() {
  const view = $("view-home");
  if (!view) return;
  let el = $("goalCard");
  if (!el) {
    el = document.createElement("div");
    el.id = "goalCard";
    ($("homeHero") || view.querySelector(".stats.kpis"))?.after(el);
  }
  el.innerHTML = goalCardHtml();
}
// Bloqueo al llegar al límite (solo cupones nuevos).
const goalSavePrev = saveCoupon;
saveCoupon = function () {
  if (!editingCouponId && goalLimitHit()) {
    const g = goalCfg(),
      a = prompt(
        "🛑 Llegaste a tu límite de pérdida del mes (" +
          money(g.limite) +
          ").\nLo acordaste contigo para cuidar tu dinero. Si aun así quieres guardar este cupón, escribe SEGUIR:",
        "",
      );
    if (!a || a.trim().toUpperCase() !== "SEGUIR") {
      toast("Cupón no guardado. Tu límite del mes te protege: vuelve el 1 del mes que viene.");
      return;
    }
  }
  return goalSavePrev();
};
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-goal-edit]")) editGoal();
});

// ---------- Tú frente a la IA ----------
function youVsAiSeries() {
  const picks = (Array.isArray(db.aiPicks) ? db.aiPicks : []).filter((p) => p.created);
  if (!picks.length) return null;
  const start = picks.map((p) => p.created).sort()[0],
    unit = typeof unitStake === "function" ? unitStake() : 0,
    t0 = Date.parse(start);
  const ai = [{ t: t0, v: 0 }];
  let run = 0;
  picks
    .filter((p) => p.result === "won" || p.result === "lost")
    .sort((a, b) => String(a.resolvedAt || a.updated).localeCompare(String(b.resolvedAt || b.updated)))
    .forEach((p) => {
      const u = pickUnits(p) * (unit || 1),
        odd = pickOdd(p) || 1;
      run += p.result === "won" ? u * (odd - 1) : -u;
      ai.push({ t: Date.parse(p.resolvedAt || p.updated), v: Math.round(run * 100) / 100, label: p.partido });
    });
  const you = [{ t: t0, v: 0 }];
  let mine = 0;
  db.coupons
    .map((c) => ({ c, r: calcCoupon(c) }))
    .filter(
      (x) => x.r.net !== null && x.r.status !== "pending" && String(x.c.updated || x.c.created) >= start,
    )
    .sort((a, b) => String(a.c.updated || a.c.created).localeCompare(String(b.c.updated || b.c.created)))
    .forEach((x) => {
      mine += Number(x.r.net) || 0;
      you.push({
        t: Date.parse(x.c.updated || x.c.created),
        v: Math.round(mine * 100) / 100,
        label: x.c.name,
      });
    });
  return { you, ai, unit, start };
}
const kvSeq = { n: 0 };
const kvRegistry = new Map();
function compareChartHtml(series, { height = 190 } = {}) {
  const all = series.flatMap((s) => s.pts);
  const now = Date.now();
  // Cada línea sigue hasta hoy con su último valor.
  series.forEach((s) => s.pts.push({ t: now, v: s.pts[s.pts.length - 1].v, end: true }));
  const id = "kv" + ++kvSeq.n,
    W = 360,
    H = height,
    padL = 34,
    padR = 64,
    padT = 14,
    padB = 22,
    t0 = Math.min(...all.map((p) => p.t)),
    t1 = Math.max(now, t0 + 1),
    vals = series.flatMap((s) => s.pts.map((p) => p.v));
  let min = Math.min(0, ...vals),
    max = Math.max(0, ...vals);
  const head = (max - min || 1) * 0.1;
  max += head;
  min -= head;
  const x = (t) => padL + ((t - t0) / (t1 - t0)) * (W - padL - padR),
    y = (v) => padT + ((max - v) / (max - min || 1)) * (H - padT - padB);
  // Escalones: el balance cambia de golpe al cerrarse un cupón.
  const path = (pts) =>
    pts
      .map((p, i) =>
        i
          ? "H" + x(p.t).toFixed(1) + " V" + y(p.v).toFixed(1)
          : "M" + x(p.t).toFixed(1) + " " + y(p.v).toFixed(1),
      )
      .join(" ");
  // Etiquetas al final sin pisarse.
  const ends = series.map((s) => ({ s, y: y(s.pts[s.pts.length - 1].v) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;
  kvRegistry.set(id, { series, x, y, W, H, t0, t1, padL, padR });
  return (
    '<figure class="kc kv" data-kv="' +
    id +
    '"><svg viewBox="0 0 ' +
    W +
    " " +
    H +
    '" role="img" aria-label="' +
    esc(series.map((s) => s.name + " " + fmtSigned(s.pts[s.pts.length - 1].v)).join(", ")) +
    '"><line class="kc-grid is-zero" x1="' +
    padL +
    '" x2="' +
    (W - padR) +
    '" y1="' +
    y(0).toFixed(1) +
    '" y2="' +
    y(0).toFixed(1) +
    '"/><text class="kc-axis" x="' +
    (padL - 6) +
    '" y="' +
    (y(0) + 3.5).toFixed(1) +
    '" text-anchor="end">0</text><text class="kc-axis" x="' +
    (padL - 6) +
    '" y="' +
    (y(max - head) + 3.5).toFixed(1) +
    '" text-anchor="end">' +
    esc(fmtAxis(max - head)) +
    "</text>" +
    (min + head < 0
      ? '<text class="kc-axis" x="' +
        (padL - 6) +
        '" y="' +
        (y(min + head) + 3.5).toFixed(1) +
        '" text-anchor="end">' +
        esc(fmtAxis(min + head)) +
        "</text>"
      : "") +
    series
      .map((s) => '<path class="kv-line ' + s.cls + '" d="' + path(s.pts) + '" pathLength="1"/>')
      .join("") +
    ends
      .map(
        (e) =>
          '<circle class="kv-end ' +
          e.s.cls +
          '" cx="' +
          x(now).toFixed(1) +
          '" cy="' +
          y(e.s.pts[e.s.pts.length - 1].v).toFixed(1) +
          '" r="3.5"/><text class="kv-label ' +
          e.s.cls +
          '" x="' +
          (x(now) + 6).toFixed(1) +
          '" y="' +
          (e.y + 3.5).toFixed(1) +
          '">' +
          esc(e.s.name + " " + fmtAxis(e.s.pts[e.s.pts.length - 1].v)) +
          "</text>",
      )
      .join("") +
    '<text class="kc-axis" x="' +
    padL +
    '" y="' +
    (H - 6) +
    '">' +
    esc(fmtShortDate(new Date(t0).toISOString())) +
    '</text><text class="kc-axis" x="' +
    (W - padR) +
    '" y="' +
    (H - 6) +
    '" text-anchor="end">hoy</text><line class="kc-x" x1="0" x2="0" y1="' +
    padT +
    '" y2="' +
    (H - padB) +
    '"/></svg><div class="kc-tip" hidden></div><div class="kc-legend">' +
    series.map((s) => '<span><i class="kv-key ' + s.cls + '"></i>' + esc(s.name) + "</span>").join("") +
    "</div></figure>"
  );
}
function bindCompare(root = document) {
  root.querySelectorAll("[data-kv]:not([data-kv-bound])").forEach((fig) => {
    fig.dataset.kvBound = "1";
    const reg = kvRegistry.get(fig.dataset.kv),
      svg = fig.querySelector("svg"),
      tip = fig.querySelector(".kc-tip"),
      vx = fig.querySelector(".kc-x");
    if (!reg) return;
    const at = (pts, t) => {
      let v = pts[0].v;
      for (const p of pts) if (p.t <= t) v = p.v;
      return v;
    };
    const move = (ev) => {
      const r = svg.getBoundingClientRect(),
        sx = ((ev.clientX - r.left) / r.width) * reg.W,
        cx = Math.max(reg.padL, Math.min(reg.W - reg.padR, sx)),
        t = reg.t0 + ((cx - reg.padL) / (reg.W - reg.padL - reg.padR)) * (reg.t1 - reg.t0);
      vx.setAttribute("x1", cx);
      vx.setAttribute("x2", cx);
      fig.classList.add("is-hover");
      tip.innerHTML =
        "<small>" +
        esc(fmtShortDate(new Date(t).toISOString())) +
        "</small>" +
        reg.series
          .map(
            (s) =>
              '<span class="kv-row"><i class="kv-key ' +
              s.cls +
              '"></i>' +
              esc(s.name) +
              " <b>" +
              esc(fmtSigned(at(s.pts, t))) +
              "</b></span>",
          )
          .join("");
      tip.hidden = false;
      const px = (cx / reg.W) * r.width,
        tw = tip.offsetWidth;
      tip.style.left = Math.max(4, Math.min(fig.clientWidth - tw - 4, px - tw / 2)) + "px";
      tip.style.top = "0px";
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerdown", move);
    svg.addEventListener("pointerleave", () => {
      tip.hidden = true;
      fig.classList.remove("is-hover");
    });
  });
}
function youVsAiHtml() {
  const d = youVsAiSeries();
  if (!d)
    return '<div class="empty small">Pide tus primeros picks en el Analista (🎯 Picks de la IA). Desde ese día verás aquí tu balance frente al de la IA.</div>';
  if (d.ai.length < 2)
    return '<div class="empty small">La comparación aparece cuando se resuelva el primer pick de la IA.</div>';
  const you = d.you[d.you.length - 1].v,
    ai = d.ai[d.ai.length - 1].v,
    diff = ai - you;
  return (
    '<p class="small kv-sum">Desde el ' +
    esc(fmtShortDate(d.start)) +
    ': tú <b class="' +
    (you >= 0 ? "gain" : "loss") +
    '">' +
    esc(fmtSigned(you)) +
    '</b> · siguiendo a la IA <b class="' +
    (ai >= 0 ? "gain" : "loss") +
    '">' +
    esc(fmtSigned(ai)) +
    "</b>" +
    (Math.abs(diff) >= 0.01
      ? " → la IA va " + (diff > 0 ? "por delante " : "por detrás ") + esc(money(Math.abs(diff)))
      : "") +
    ".</p>" +
    compareChartHtml(
      [
        { name: "Tú", cls: "is-you", pts: d.you },
        { name: "IA", cls: "is-ai", pts: d.ai },
      ],
      {},
    ) +
    '<p class="small muted">La línea de la IA usa ' +
    (d.unit
      ? "tu unidad actual (" + esc(money(d.unit)) + ")"
      : "1 L por unidad (define tu banca en Ajustes para usar tu unidad)") +
    ": 1 o ½ unidad por pick, a su cuota. Solo cuenta lo resuelto.</p>"
  );
}

// ---------- Enganches ----------
const goalDashPrev = renderDashboard;
renderDashboard = function () {
  goalDashPrev();
  renderGoalCard();
};
const vsPerfPrev = renderPerformance;
renderPerformance = function () {
  vsPerfPrev();
  const block = $("perfSection")?.querySelector(".kc-block");
  if (!block) return;
  block.insertAdjacentHTML(
    "afterend",
    '<section class="perf-block kc-block" id="vsAiBlock"><h3>🤖 Tú frente a la IA</h3>' +
      youVsAiHtml() +
      "</section>",
  );
  bindCompare($("vsAiBlock"));
};
const vsAnalystPrev = renderAnalyst;
renderAnalyst = function () {
  vsAnalystPrev();
  const stats = $("picksCard")?.querySelector(".picks-stats");
  if (!stats) return;
  stats.insertAdjacentHTML(
    "afterend",
    '<div class="vs-ai" id="vsAiPicks"><h3 class="picks-h">Si hubieras seguido a la IA</h3>' +
      youVsAiHtml() +
      "</div>",
  );
  bindCompare($("vsAiPicks"));
};
