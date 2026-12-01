// V32 · Gráficas y panel "pro".
// - Inicio: tarjeta principal con tu resultado neto (cuenta animada), ROI, acierto y racha, y la evolución del
//   balance con área, línea de cero, etiquetas y una guía al tocar/pasar el dedo.
// - Estadísticas: balance del periodo, resultado por mes (barras arriba/abajo de cero) y "según el tamaño del
//   cupón" (cuánto ganas o pierdes con 1–3, 4–5… y 21 o más selecciones).
// Colores: ganancia azul y pérdida naranja (se distinguen también con daltonismo) y siempre con signo + / −.
// Todo en SVG/HTML propio, sin librerías. Respeta "reducir movimiento".
"use strict";

const REDUCED_MOTION = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const kcRegistry = new Map();
let kcSeq = 0;
const fmtSigned = (v) => (v >= 0 ? "+" : "−") + money(Math.abs(v));
const fmtShortDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString("es-HN", { day: "numeric", month: "short" }).replace(".", "") : "";
// Números cortos para los ejes: 1250 → 1.3k
const fmtAxis = (v) => {
  const a = Math.abs(v),
    s = v < 0 ? "−" : "";
  return s + (a >= 1000 ? (Math.round(a / 100) / 10).toString() + "k" : Math.round(a).toString());
};

// ---------- Línea con área (evolución del balance) ----------
// pts: [{ v, date, label, delta }]
function lineChartHtml(pts, { title = "", height = 200, empty = "" } = {}) {
  if (pts.length < 2) return empty ? '<div class="chart-placeholder">' + esc(empty) + "</div>" : "";
  const id = "kc" + ++kcSeq,
    W = 360,
    H = height,
    padL = 34,
    padR = 12,
    padT = 18,
    padB = 24,
    vals = pts.map((p) => p.v);
  let min = Math.min(0, ...vals),
    max = Math.max(0, ...vals);
  const head = (max - min || 1) * 0.08;
  max += head;
  min -= min < 0 ? head : 0;
  const x = (i) => padL + (i * (W - padL - padR)) / (pts.length - 1),
    y = (v) => padT + ((max - v) * (H - padT - padB)) / (max - min || 1),
    y0 = y(0),
    line = pts.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p.v).toFixed(1)).join(" "),
    area =
      line +
      " L" +
      x(pts.length - 1).toFixed(1) +
      " " +
      y0.toFixed(1) +
      " L" +
      x(0).toFixed(1) +
      " " +
      y0.toFixed(1) +
      " Z",
    last = pts[pts.length - 1],
    ticks = [max - head, 0, min < 0 ? min + head : null].filter(
      (v, i, a) => v !== null && a.indexOf(v) === i,
    );
  kcRegistry.set(id, { pts, x, y, W, H, padT, padB });
  return (
    '<figure class="kc kc-line" data-kc="' +
    id +
    '">' +
    (title ? '<figcaption class="kc-title">' + esc(title) + "</figcaption>" : "") +
    '<svg viewBox="0 0 ' +
    W +
    " " +
    H +
    '" role="img" aria-label="' +
    esc(title || "Evolución") +
    ": de " +
    esc(money(pts[0].v)) +
    " a " +
    esc(money(last.v)) +
    '" preserveAspectRatio="none"><defs><linearGradient id="' +
    id +
    'g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="kc-area-top"/><stop offset="1" class="kc-area-bottom"/></linearGradient></defs>' +
    ticks
      .map(
        (v) =>
          '<line class="kc-grid' +
          (v === 0 ? " is-zero" : "") +
          '" x1="' +
          padL +
          '" x2="' +
          (W - padR) +
          '" y1="' +
          y(v).toFixed(1) +
          '" y2="' +
          y(v).toFixed(1) +
          '"/><text class="kc-axis" x="' +
          (padL - 6) +
          '" y="' +
          (y(v) + 3.5).toFixed(1) +
          '" text-anchor="end">' +
          esc(fmtAxis(v)) +
          "</text>",
      )
      .join("") +
    '<path class="kc-area" d="' +
    area +
    '" fill="url(#' +
    id +
    'g)"/><path class="kc-path" d="' +
    line +
    '" pathLength="1"/>' +
    '<circle class="kc-end" cx="' +
    x(pts.length - 1).toFixed(1) +
    '" cy="' +
    y(last.v).toFixed(1) +
    '" r="4"/>' +
    '<text class="kc-axis" x="' +
    padL +
    '" y="' +
    (H - 6) +
    '">' +
    esc(fmtShortDate(pts[0].date)) +
    '</text><text class="kc-axis" x="' +
    (W - padR) +
    '" y="' +
    (H - 6) +
    '" text-anchor="end">' +
    esc(fmtShortDate(last.date)) +
    "</text>" +
    '<line class="kc-x" x1="0" x2="0" y1="' +
    padT +
    '" y2="' +
    (H - padB) +
    '"/><circle class="kc-dot" r="5" cx="-10" cy="-10"/></svg>' +
    '<div class="kc-tip" hidden></div></figure>'
  );
}

// ---------- Barras arriba/abajo de cero (resultado por mes) ----------
// items: [{ label, v, sub }]
function divergingBarsHtml(items, { title = "", height = 190 } = {}) {
  if (!items.length) return "";
  const id = "kc" + ++kcSeq,
    W = 360,
    H = height,
    padL = 8,
    padR = 8,
    padT = 22,
    padB = 36,
    max = Math.max(0, ...items.map((i) => i.v)),
    min = Math.min(0, ...items.map((i) => i.v)),
    span = max - min || 1,
    y = (v) => padT + ((max - v) * (H - padT - padB)) / span,
    slot = (W - padL - padR) / items.length,
    bw = Math.max(6, Math.min(34, slot - 6)),
    labelAll = items.length <= 8,
    vmax = items.reduce((a, b) => (b.v > a.v ? b : a), items[0]),
    vmin = items.reduce((a, b) => (b.v < a.v ? b : a), items[0]);
  // Barra con el extremo de datos redondeado (4px) y la base pegada a cero.
  const bar = (x0, v) => {
    const y0 = y(0),
      y1 = y(v),
      r = Math.min(4, Math.abs(y1 - y0) / 2, bw / 2);
    if (Math.abs(y1 - y0) < 0.5) return "";
    return v >= 0
      ? "M" +
          x0 +
          " " +
          y0 +
          " V" +
          (y1 + r) +
          " Q" +
          x0 +
          " " +
          y1 +
          " " +
          (x0 + r) +
          " " +
          y1 +
          " H" +
          (x0 + bw - r) +
          " Q" +
          (x0 + bw) +
          " " +
          y1 +
          " " +
          (x0 + bw) +
          " " +
          (y1 + r) +
          " V" +
          y0 +
          " Z"
      : "M" +
          x0 +
          " " +
          y0 +
          " V" +
          (y1 - r) +
          " Q" +
          x0 +
          " " +
          y1 +
          " " +
          (x0 + r) +
          " " +
          y1 +
          " H" +
          (x0 + bw - r) +
          " Q" +
          (x0 + bw) +
          " " +
          y1 +
          " " +
          (x0 + bw) +
          " " +
          (y1 - r) +
          " V" +
          y0 +
          " Z";
  };
  kcRegistry.set(id, { bars: items });
  return (
    '<figure class="kc kc-bars" data-kc="' +
    id +
    '">' +
    (title ? '<figcaption class="kc-title">' + esc(title) + "</figcaption>" : "") +
    '<svg viewBox="0 0 ' +
    W +
    " " +
    H +
    '" role="img" aria-label="' +
    esc(title || "Resultado") +
    '"><line class="kc-grid is-zero" x1="' +
    padL +
    '" x2="' +
    (W - padR) +
    '" y1="' +
    y(0).toFixed(1) +
    '" y2="' +
    y(0).toFixed(1) +
    '"/>' +
    items
      .map((it, i) => {
        const x0 = +(padL + i * slot + (slot - bw) / 2).toFixed(1),
          show = labelAll || it === vmax || it === vmin,
          ty = it.v >= 0 ? y(it.v) - 5 : y(it.v) + 12;
        return (
          '<g class="kc-bar ' +
          (it.v >= 0 ? "is-gain" : "is-loss") +
          '" data-i="' +
          i +
          '" tabindex="0"><rect class="kc-hit" x="' +
          (padL + i * slot).toFixed(1) +
          '" y="' +
          padT +
          '" width="' +
          slot.toFixed(1) +
          '" height="' +
          (H - padT - padB) +
          '"/><path d="' +
          bar(x0, it.v) +
          '" style="--d:' +
          i * 40 +
          'ms"/>' +
          (show && it.v
            ? '<text class="kc-val" x="' +
              (x0 + bw / 2) +
              '" y="' +
              ty.toFixed(1) +
              '" text-anchor="middle">' +
              esc(fmtAxis(it.v)) +
              "</text>"
            : "") +
          '<text class="kc-axis" x="' +
          (x0 + bw / 2) +
          '" y="' +
          (H - 8) +
          '" text-anchor="middle">' +
          esc(it.label) +
          "</text></g>"
        );
      })
      .join("") +
    '</svg><div class="kc-tip" hidden></div><div class="kc-legend"><span><i class="is-gain"></i>Ganancia (+)</span><span><i class="is-loss"></i>Pérdida (−)</span></div></figure>'
  );
}

// ---------- Guía al tocar / pasar el dedo ----------
function bindCharts(root = document) {
  root.querySelectorAll("[data-kc]:not([data-kc-bound])").forEach((fig) => {
    fig.dataset.kcBound = "1";
    const reg = kcRegistry.get(fig.dataset.kc),
      svg = fig.querySelector("svg"),
      tip = fig.querySelector(".kc-tip");
    if (!reg || !svg || !tip) return;
    const show = (html, px, py) => {
      tip.innerHTML = html;
      tip.hidden = false;
      const fw = fig.clientWidth,
        tw = tip.offsetWidth;
      tip.style.left = Math.max(4, Math.min(fw - tw - 4, px - tw / 2)) + "px";
      tip.style.top = Math.max(0, py - tip.offsetHeight - 12) + "px";
    };
    const hide = () => {
      tip.hidden = true;
      fig.classList.remove("is-hover");
      fig.querySelectorAll(".kc-bar.is-on").forEach((b) => b.classList.remove("is-on"));
    };
    if (reg.pts) {
      const vx = fig.querySelector(".kc-x"),
        dot = fig.querySelector(".kc-dot");
      const move = (ev) => {
        const r = svg.getBoundingClientRect(),
          sx = ((ev.clientX - r.left) / r.width) * reg.W,
          n = reg.pts.length;
        let i = 0,
          best = Infinity;
        for (let k = 0; k < n; k++) {
          const d = Math.abs(reg.x(k) - sx);
          if (d < best) {
            best = d;
            i = k;
          }
        }
        const p = reg.pts[i],
          cx = reg.x(i),
          cy = reg.y(p.v);
        vx.setAttribute("x1", cx);
        vx.setAttribute("x2", cx);
        dot.setAttribute("cx", cx);
        dot.setAttribute("cy", cy);
        fig.classList.add("is-hover");
        show(
          "<b>" +
            esc((p.v < 0 ? "−" : "") + money(Math.abs(p.v))) +
            "</b>" +
            (p.delta != null
              ? '<span class="' +
                (p.delta >= 0 ? "is-gain" : "is-loss") +
                '">' +
                esc(fmtSigned(p.delta)) +
                "</span>"
              : "") +
            "<small>" +
            esc([fmtShortDate(p.date), p.label].filter(Boolean).join(" · ")) +
            "</small>",
          (cx / reg.W) * r.width,
          (cy / reg.H) * r.height,
        );
      };
      svg.addEventListener("pointermove", move);
      svg.addEventListener("pointerdown", move);
      svg.addEventListener("pointerleave", hide);
    } else if (reg.bars) {
      const on = (g) => {
        const it = reg.bars[Number(g.dataset.i)],
          r = svg.getBoundingClientRect(),
          br = g.querySelector("path").getBoundingClientRect(),
          fr = fig.getBoundingClientRect();
        fig.querySelectorAll(".kc-bar.is-on").forEach((b) => b.classList.remove("is-on"));
        g.classList.add("is-on");
        show(
          "<b>" +
            esc(it.full || it.label) +
            "</b>" +
            '<span class="' +
            (it.v >= 0 ? "is-gain" : "is-loss") +
            '">' +
            esc(fmtSigned(it.v)) +
            "</span>" +
            (it.sub ? "<small>" + esc(it.sub) + "</small>" : ""),
          br.left - fr.left + br.width / 2,
          Math.min(br.top, r.top + r.height / 2) - fr.top,
        );
      };
      fig.querySelectorAll(".kc-bar").forEach((g) => {
        g.addEventListener("pointerenter", () => on(g));
        g.addEventListener("pointerdown", () => on(g));
        g.addEventListener("focus", () => on(g));
        g.addEventListener("blur", hide);
      });
      svg.addEventListener("pointerleave", hide);
    }
  });
}

// ---------- Números que cuentan hasta su valor ----------
function countUp(el, to, format) {
  if (!el) return;
  const from = Number(el.dataset.kcv);
  el.dataset.kcv = String(to);
  if (REDUCED_MOTION() || !Number.isFinite(from) || from === to || document.hidden) {
    el.textContent = format(to);
    return;
  }
  const t0 = performance.now(),
    dur = 650;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur),
      e = 1 - Math.pow(1 - k, 3);
    el.textContent = format(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------- Datos ----------
function settledTimeline(coupons) {
  const rows = coupons
    .map((c) => ({ c, r: calcCoupon(c) }))
    .filter((x) => x.r.net !== null && x.r.status !== "pending")
    .sort((a, b) => String(a.c.updated || a.c.created).localeCompare(String(b.c.updated || b.c.created)));
  let run = 0;
  return rows.map((x) => {
    run += Number(x.r.net) || 0;
    return {
      v: Math.round(run * 100) / 100,
      delta: Number(x.r.net) || 0,
      date: x.c.updated || x.c.created,
      label: x.c.name || "Cupón",
    };
  });
}
function overallKpis() {
  const cs = db.coupons.map((c) => ({ c, r: calcCoupon(c) })),
    done = cs.filter((x) => x.r.status === "won" || x.r.status === "lost"),
    settled = cs.filter((x) => x.r.net !== null && x.r.status !== "pending"),
    stake = settled.reduce((s, x) => s + (Number(x.c.stake) || 0), 0),
    net = settled.reduce((s, x) => s + (Number(x.r.net) || 0), 0),
    won = done.filter((x) => x.r.status === "won").length;
  const seq = done.sort((a, b) =>
    String(a.c.updated || a.c.created).localeCompare(String(b.c.updated || b.c.created)),
  );
  let streak = 0,
    type = seq.length ? seq[seq.length - 1].r.status : "";
  for (let i = seq.length - 1; i >= 0 && seq[i].r.status === type; i--) streak++;
  const legs = db.coupons
    .flatMap((c) => c.fixtures.flatMap((f) => f.markets))
    .filter((m) => m.settlement === "won" || m.settlement === "lost");
  return {
    net,
    stake,
    roi: stake ? net / stake : null,
    rate: done.length ? won / done.length : null,
    legRate: legs.length ? legs.filter((m) => m.settlement === "won").length / legs.length : null,
    won,
    done: done.length,
    streak,
    streakType: type,
    overLimit: db.coupons.filter((c) => c.overLimit).length,
  };
}
function sizeBandRows(list) {
  const order = ["1 (simple)", "2", "3", "4-5", "6-8", "9-12", "13-20", "21 o más"],
    m = new Map();
  list.forEach(({ c, r }) => {
    if (r.status !== "won" && r.status !== "lost") return;
    const k = sizeBand(couponLegs(c)),
      e = m.get(k) || { band: k, n: 0, won: 0, net: 0, stake: 0 };
    e.n++;
    if (r.status === "won") e.won++;
    e.net += Number(r.net) || 0;
    e.stake += Number(c.stake) || 0;
    m.set(k, e);
  });
  return order.filter((k) => m.has(k)).map((k) => m.get(k));
}
function sizeBandsHtml(rows) {
  if (!rows.length) return '<div class="empty small">Aún no hay cupones ganados o perdidos.</div>';
  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  return (
    '<div class="kc-sizes" role="list">' +
    rows
      .map((r) => {
        const w = Math.max(2, Math.round((Math.abs(r.net) / maxAbs) * 100)),
          rate = Math.round((r.won / r.n) * 100);
        return (
          '<div class="kc-size" role="listitem" tabindex="0" title="' +
          esc(r.band + " selecciones: " + r.won + " de " + r.n + " ganados · " + fmtSigned(r.net)) +
          '"><div class="kc-size-name"><b>' +
          esc(r.band) +
          "</b><small>" +
          r.won +
          " de " +
          r.n +
          " ganados · " +
          rate +
          ' %</small></div><div class="kc-size-bar"><span class="kc-size-neg">' +
          (r.net < 0 ? '<i class="is-loss" style="width:' + w + '%"></i>' : "") +
          '</span><span class="kc-size-pos">' +
          (r.net >= 0 ? '<i class="is-gain" style="width:' + w + '%"></i>' : "") +
          '</span></div><span class="kc-size-val ' +
          (r.net >= 0 ? "gain" : "loss") +
          '">' +
          esc(fmtSigned(r.net)) +
          "</span></div>"
        );
      })
      .join("") +
    "</div>"
  );
}

// ---------- Inicio: tarjeta principal y balance ----------
function renderHomeHero() {
  const view = $("view-home");
  if (!view) return;
  let el = $("homeHero");
  if (!el) {
    el = document.createElement("section");
    el.id = "homeHero";
    el.className = "home-hero";
    view.querySelector(".stats.kpis")?.before(el);
  }
  const k = overallKpis(),
    tl = settledTimeline(db.coupons),
    spark = tl.slice(-30);
  if (!el.dataset.built) {
    el.dataset.built = "1";
    el.innerHTML =
      '<div class="hh-main"><small>Resultado neto total</small><strong id="hhNet" class="hh-net">L 0.00</strong><div class="hh-chips"><span id="hhRoi" class="hh-chip"></span><span id="hhRate" class="hh-chip"></span><span id="hhStreak" class="hh-chip"></span></div></div><div class="hh-spark" id="hhSpark"></div><div class="hh-foot" id="hhFoot"></div>';
  }
  el.classList.toggle("is-loss", k.net < 0);
  countUp($("hhNet"), k.net, (v) => (v < -0.004 ? "−" : "") + money(Math.abs(v)));
  $("hhRoi").innerHTML =
    k.roi === null
      ? "ROI —"
      : "ROI <b>" + (k.roi >= 0 ? "+" : "−") + Math.abs(Math.round(k.roi * 1000) / 10) + " %</b>";
  $("hhRate").innerHTML =
    k.rate === null ? "Sin cupones cerrados" : "Ganados <b>" + k.won + " de " + k.done + "</b>";
  $("hhStreak").innerHTML = k.streak
    ? "Racha <b>" + k.streak + " " + (k.streakType === "won" ? "✓" : "✕") + "</b>"
    : "Racha —";
  // Mini línea de los últimos 30 cupones cerrados (sin ejes).
  if (spark.length > 1) {
    const vs = spark.map((p) => p.v),
      mn = Math.min(...vs),
      mx = Math.max(...vs),
      W = 120,
      H = 40,
      pts = vs.map(
        (v, i) =>
          ((i * W) / (vs.length - 1)).toFixed(1) +
          "," +
          (H - 3 - ((v - mn) * (H - 6)) / (mx - mn || 1)).toFixed(1),
      );
    $("hhSpark").innerHTML =
      '<svg viewBox="0 0 ' +
      W +
      " " +
      H +
      '" aria-hidden="true" preserveAspectRatio="none"><polyline points="' +
      pts.join(" ") +
      '" pathLength="1"/></svg><small>Últimos ' +
      spark.length +
      "</small>";
  } else $("hhSpark").innerHTML = "";
  $("hhFoot").innerHTML =
    (k.legRate !== null
      ? "<span>🎯 Aciertas el <b>" + Math.round(k.legRate * 100) + " %</b> de tus selecciones</span>"
      : "") +
    (k.overLimit ? '<span class="hh-warn">🛑 ' + k.overLimit + " cupón(es) fuera de tus reglas</span>" : "");
}
const kcDashPrev = renderDashboard;
renderDashboard = function () {
  kcDashPrev();
  renderHomeHero();
  const tl = settledTimeline(db.coupons);
  $("balanceChart").innerHTML = lineChartHtml(tl, {
    title: "Balance neto acumulado",
    empty: "El gráfico mostrará tus resultados al liquidar cupones.",
  });
  bindCharts($("balanceChart"));
};

// ---------- Estadísticas ----------
perfMonths = function (months) {
  if (!months.length) return '<div class="empty small">Aún no hay cupones liquidados en este periodo.</div>';
  const name = (k) =>
    new Date(k + "-15T12:00:00").toLocaleDateString("es-HN", { month: "short" }).replace(".", "");
  return divergingBarsHtml(
    months.map(([k, v]) => ({
      label: name(k),
      full: name(k) + " " + k.slice(0, 4),
      v: Math.round(v * 100) / 100,
    })),
    { title: "" },
  );
};
const kcPerfPrev = renderPerformance;
renderPerformance = function () {
  kcPerfPrev();
  const el = $("perfSection");
  if (!el) return;
  const d = perfData(),
    anchor = el.querySelector(".perf-block");
  if (anchor)
    anchor.insertAdjacentHTML(
      "beforebegin",
      '<section class="perf-block kc-block"><h3>📈 Balance del periodo</h3>' +
        lineChartHtml(settledTimeline(d.coupons.map((x) => x.c)), {
          empty: "Aún no hay cupones liquidados en este periodo.",
        }) +
        '</section><section class="perf-block kc-block"><h3>📏 Según el tamaño del cupón</h3><p class="small muted">Cuánto has ganado o perdido según el número de selecciones. Cada selección que añades baja la probabilidad de cobrar.</p>' +
        sizeBandsHtml(sizeBandRows(d.coupons)) +
        "</section>",
    );
  bindCharts(el);
};

// ---------- Movimiento al cambiar de pantalla ----------
const kcGoPrev = go;
go = function (name) {
  const before = activeView;
  kcGoPrev(name);
  if (before === activeView || REDUCED_MOTION()) return;
  const v = document.querySelector(".view.active");
  if (!v) return;
  [...v.children].slice(0, 8).forEach((c, i) => {
    c.style.setProperty("--kc-i", i);
    c.classList.remove("kc-rise");
    void c.offsetWidth;
    c.classList.add("kc-rise");
  });
};
