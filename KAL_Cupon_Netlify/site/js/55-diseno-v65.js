// V65 · Rediseño general (tomando ideas de las referencias del usuario, sin copiarlas):
// - Cabecera con logo «KAL FÚTBOL PRO», campana (avisos) y engranaje (ajustes); fila de secciones arriba.
// - Barra de abajo sin «Mercados» (sigue arriba y en «Más»).
// - Inicio: tarjetas con iconos y color, anillo de % de acierto, ROI / racha / mejor mercado, filtro de
//   periodo, mejor momento / mayor caída / resultado total y un aviso ilustrado cuando hoy no hay partidos.
// - Agenda: buscador, vista lista o cuadrícula. Mercados: cuatro indicadores y ⭐ partidos favoritos.
// - Pantalla de carga animada al abrir la app.
"use strict";

if (typeof MORE_VIEWS !== "undefined" && !MORE_VIEWS.includes("markets")) MORE_VIEWS.push("markets");

// ---------- Utilidades ----------
const v65Store = {
  get(k, d) {
    try {
      return localStorage.getItem(k) ?? d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};
// Anillo de porcentaje (SVG).
function v65Ring(pct, label, cls = "") {
  const p = pct == null ? 0 : Math.max(0, Math.min(100, pct)),
    r = 42,
    c = 2 * Math.PI * r;
  return (
    '<div class="v65-ring ' +
    cls +
    '" role="img" aria-label="' +
    esc((pct == null ? "—" : Math.round(p) + " %") + " " + label) +
    '"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="rg-bg" cx="50" cy="50" r="' +
    r +
    '"/><circle class="rg-fg" cx="50" cy="50" r="' +
    r +
    '" stroke-dasharray="' +
    ((c * p) / 100).toFixed(1) +
    " " +
    c.toFixed(1) +
    '"/></svg><span><b>' +
    (pct == null ? "—" : (Math.round(p * 10) / 10).toLocaleString("es") + "%") +
    "</b><small>" +
    esc(label) +
    "</small></span></div>"
  );
}
const v65Signed = (v) => (v > 0.004 ? "+" : v < -0.004 ? "−" : "") + money(Math.abs(v));

// ---------- Cabecera: campana ----------
document.addEventListener("click", (e) => {
  if (!e.target.closest("#bellBtn")) return;
  go("settings");
  requestAnimationFrame(() => $("alertsBox")?.scrollIntoView({ block: "start", behavior: "smooth" }));
});
// La fila de secciones deja a la vista la sección activa.
{
  const prevGo = go;
  go = function (name) {
    prevGo(name);
    const b = document.querySelector('#topNav [data-view="' + activeView + '"]');
    const nav = $("topNav");
    if (b && nav && nav.scrollWidth > nav.clientWidth)
      nav.scrollTo({ left: b.offsetLeft - (nav.clientWidth - b.offsetWidth) / 2, behavior: "smooth" });
  };
}

// ---------- Inicio ----------
// Periodo del «Resumen de apuestas» (y de su gráfica).
const V65_PERIODS = [
  ["all", "Todo el periodo"],
  ["30", "Últimos 30 días"],
  ["month", "Este mes"],
  ["7", "Últimos 7 días"],
];
const v65Period = () => v65Store.get("kal_periodo_v65", "all");
function v65InPeriod(c, p = v65Period()) {
  if (p === "all") return true;
  // V107 · Por cuándo apostaste (igual que «Este mes»); antes por la última edición del cupón.
  const t = Date.parse(c.created) || 0;
  if (p === "month") return String(c.created || "").slice(0, 7) === monthKey();
  return t >= Date.now() - Number(p) * 86400000;
}
// Mejor mercado (por tipo) entre los cupones dados: el de más % de acierto con al menos 3 resultados.
function v65BestMarket(coupons) {
  const cats = new Map();
  coupons.forEach((c) =>
    c.fixtures.forEach((f) =>
      f.markets.forEach((m) => {
        if (m.settlement !== "won" && m.settlement !== "lost") return;
        const k = typeof marketCategory === "function" ? marketCategory(m, f) : "Otros";
        const e = cats.get(k) || { tipo: k, w: 0, n: 0 };
        e.n++;
        if (m.settlement === "won") e.w++;
        cats.set(k, e);
      }),
    ),
  );
  return [...cats.values()].filter((x) => x.n >= 3).sort((a, b) => b.w / b.n - a.w / a.n || b.n - a.n)[0];
}
// Racha actual (cupones ganados o perdidos seguidos, del más reciente hacia atrás).
function v65Streak(coupons) {
  const seq = coupons
    .map((c) => ({ c, s: calcCoupon(c).status }))
    .filter((x) => x.s === "won" || x.s === "lost")
    .sort((a, b) => couponDecidedAt(a.c).localeCompare(couponDecidedAt(b.c)));
  let n = 0;
  const type = seq.length ? seq[seq.length - 1].s : "";
  for (let i = seq.length - 1; i >= 0 && seq[i].s === type; i--) n++;
  return { n, type };
}
function v65SummaryExtras(coupons) {
  const rs = coupons.map((c) => ({ c, r: calcCoupon(c) })),
    won = rs.filter((x) => x.r.status === "won").length,
    lost = rs.filter((x) => x.r.status === "lost").length,
    settled = rs.filter((x) => x.r.net !== null && x.r.status !== "pending"),
    stake = settled.reduce((s, x) => s + (Number(x.c.stake) || 0), 0),
    net = settled.reduce((s, x) => s + (Number(x.r.net) || 0), 0),
    roi = stake ? net / stake : null,
    st = v65Streak(coupons),
    best = v65BestMarket(coupons);
  return (
    '<div class="v65-sum">' +
    v65Ring(won + lost ? (won / (won + lost)) * 100 : null, "Acierto") +
    '<div class="v65-rows"><div class="v65-row"><span>📊 ROI</span><b class="' +
    (roi == null ? "" : roi >= 0 ? "is-gain" : "is-loss") +
    '">' +
    (roi == null ? "—" : (roi >= 0 ? "+" : "−") + Math.abs(Math.round(roi * 1000) / 10) + " %") +
    '</b></div><div class="v65-row"><span>📈 Racha actual</span><b class="' +
    (st.type === "won" ? "is-gain" : st.type === "lost" ? "is-loss" : "") +
    '">' +
    (st.n ? st.n + " " + (st.type === "won" ? "✓" : "✕") : "—") +
    '</b></div><div class="v65-row"><span>🎯 Mejor mercado</span><b class="is-gain">' +
    (best ? esc(best.tipo) + " · " + best.w + "/" + best.n : "—") +
    "</b></div></div></div>"
  );
}
// Mejor momento, mayor caída y resultado total de la línea del balance.
function v65Extremes(tl) {
  if (tl.length < 2) return "";
  let peak = 0,
    best = 0,
    drop = 0;
  tl.forEach((p) => {
    peak = Math.max(peak, p.v);
    best = Math.max(best, p.v);
    drop = Math.min(drop, p.v - peak);
  });
  const total = tl[tl.length - 1].v;
  return (
    '<div class="v65-ext"><div class="is-gain"><i>↑</i><span>Mejor momento<b>' +
    esc(v65Signed(best)) +
    '</b></span></div><div class="is-loss"><i>↓</i><span>Mayor caída<b>' +
    esc(v65Signed(drop)) +
    '</b></span></div><div class="' +
    (total >= 0 ? "is-gain" : "is-loss") +
    '"><i>Σ</i><span>Resultado total<b>' +
    esc(v65Signed(total)) +
    "</b></span></div></div>"
  );
}
function v65DecorateSummary() {
  const panel = document.querySelector("#view-home .home-summary");
  if (!panel) return;
  const ph = panel.querySelector(".ph");
  if (ph && !$("v65Period")) {
    const sel = document.createElement("select");
    sel.id = "v65Period";
    sel.className = "input v65-period";
    sel.setAttribute("aria-label", "Periodo del resumen");
    sel.innerHTML = V65_PERIODS.map(([k, t]) => '<option value="' + k + '">' + t + "</option>").join("");
    ph.append(sel);
  }
  if ($("v65Period")) $("v65Period").value = v65Period();
  const list = db.coupons.filter((c) => v65InPeriod(c));
  let ex = $("v65SumExtra");
  if (!ex) {
    ex = document.createElement("div");
    ex.id = "v65SumExtra";
    panel.querySelector(".dashboard-stats")?.after(ex);
  }
  ex.innerHTML = v65SummaryExtras(list);
  let ext = $("v65Ext");
  if (!ext) {
    ext = document.createElement("div");
    ext.id = "v65Ext";
    $("balanceChart")?.after(ext);
  }
  ext.innerHTML = v65Extremes(settledTimeline(list));
}
{
  // El resumen y su gráfica usan el periodo elegido; la tarjeta principal y el objetivo, siempre todo.
  const prev = renderDashboard;
  renderDashboard = function () {
    const p = v65Period();
    if (p === "all") prev();
    else {
      const all = db.coupons;
      db.coupons = all.filter((c) => v65InPeriod(c, p));
      try {
        prev();
      } finally {
        db.coupons = all;
      }
      if (typeof renderHomeHero === "function") renderHomeHero();
      if (typeof renderGoalCard === "function") renderGoalCard();
    }
    v65DecorateSummary();
    v65DecorateGoal();
    v65DecorateHero();
  };
}
document.addEventListener("change", (e) => {
  if (e.target.id !== "v65Period") return;
  v65Store.set("kal_periodo_v65", e.target.value);
  renderDashboard();
});
// Objetivo del mes: % de avance hacia la meta (o hacia el límite si vas en negativo).
function v65DecorateGoal() {
  const card = document.querySelector("#goalCard .goal-card:not(.is-empty)");
  if (!card || card.querySelector(".goal-pct")) return;
  const g = goalCfg(),
    m = monthResult();
  let txt = "";
  if (m.net >= 0 && g.meta) txt = "Meta " + Math.min(100, Math.round((m.net / g.meta) * 100)) + " %";
  else if (m.net < 0 && g.limite)
    txt = "Límite usado " + Math.min(100, Math.round((-m.net / g.limite) * 100)) + " %";
  if (!txt) return;
  card
    .querySelector(".goal-head")
    ?.insertAdjacentHTML(
      "beforeend",
      '<span class="goal-pct ' + (m.net >= 0 ? "is-gain" : "is-loss") + '">' + esc(txt) + "</span>",
    );
}
// Tarjeta «Resultado neto total»: barra del % de selecciones acertadas.
function v65DecorateHero() {
  const foot = $("hhFoot");
  if (!foot || foot.querySelector(".hh-bar")) return;
  const k = overallKpis();
  if (k.legRate == null) return;
  foot.insertAdjacentHTML(
    "beforeend",
    '<span class="hh-bar" aria-hidden="true"><i style="width:' +
      Math.round(k.legRate * 100) +
      '%"></i></span>',
  );
}
// Últimos 7 días: anillo con el % de acierto.
{
  const prev = renderWeekCard;
  renderWeekCard = function () {
    prev();
    const card = document.querySelector("#weekCard .week-card .pb");
    if (!card) return;
    const w = weekSummary(),
      done = w.ganados + w.perdidos;
    const mini = card.querySelector(".mini-stats"),
      rest = [...card.querySelectorAll("p.small")];
    const box = document.createElement("div");
    box.className = "v65-week";
    box.innerHTML = v65Ring(done ? (w.ganados / done) * 100 : null, "Acierto");
    const notes = document.createElement("div");
    notes.className = "v65-week-notes";
    rest.forEach((p) => notes.append(p));
    box.append(notes);
    mini?.after(box);
  };
}
// Partidos de hoy: aviso ilustrado cuando no hay nada pendiente.
{
  const prev = renderTodayPanel;
  renderTodayPanel = function (groups) {
    prev(groups);
    const el = $("todayList"),
      empty = el?.querySelector(":scope > .empty");
    if (empty)
      empty.outerHTML =
        '<div class="empty small v65-today-empty"><span class="v65-clip" aria-hidden="true">📋</span><strong>No tienes partidos pendientes para hoy.</strong>Revisa la agenda o registra un nuevo cupón.</div>';
  };
}
// Próximos partidos (cuadritos): con la competición y una flecha.
if (typeof hpMini === "function")
  hpMini = function (g) {
    const f = g.f,
      comp = f.competition || f.league || "";
    return (
      '<button type="button" class="hp-mini" ' +
      hpOpenAttrs(g) +
      '><span class="hp-mini-when">' +
      esc(hpWhen(g.start)) +
      (comp ? '<em class="hp-mini-comp">' + esc(comp) + "</em>" : "") +
      '</span><span class="hp-mini-row">' +
      crestHTML(f.homeCrest, f.home) +
      "<b>" +
      esc(f.home) +
      '</b></span><span class="hp-mini-row">' +
      crestHTML(f.awayCrest, f.away) +
      "<b>" +
      esc(f.away) +
      '</b></span><span class="hp-mini-count">📊 ' +
      g.pending +
      " mercado" +
      (g.pending === 1 ? "" : "s") +
      '<i aria-hidden="true">›</i></span></button>'
    );
  };
// Tarjetas grandes de «Tus partidos»: botón «Ver análisis».
if (typeof hpCard === "function") {
  const prev = hpCard;
  hpCard = function (g, i) {
    return prev(g, i).replace(
      /<\/span><\/button>$/,
      '<span class="hp-go">📊 Ver análisis ›</span></span></button>',
    );
  };
}

// ---------- Agenda: buscador y vista lista / cuadrícula ----------
let v65AgendaQ = "";
function v65AgendaTools() {
  const tools = document.querySelector("#view-calendar .agenda-tools");
  if (!tools || $("agendaSearch")) return;
  tools.insertAdjacentHTML(
    "beforeend",
    '<div class="v65-agenda-row"><label class="v65-search"><span aria-hidden="true">🔎</span><input class="input" id="agendaSearch" type="search" placeholder="Buscar equipo o liga…" autocomplete="off"></label><div class="v65-layout" role="group" aria-label="Vista"><button type="button" data-agenda-layout="list" aria-label="Lista">☰</button><button type="button" data-agenda-layout="grid" aria-label="Cuadrícula">▦</button></div></div>',
  );
}
function v65AgendaApply() {
  const list = $("agendaList");
  if (!list) return;
  const layout = v65Store.get("kal_agenda_vista_v65", "list");
  list.classList.toggle("is-grid", layout === "grid");
  document
    .querySelectorAll("[data-agenda-layout]")
    .forEach((b) => b.classList.toggle("active", b.dataset.agendaLayout === layout));
  const q = crestNorm(v65AgendaQ);
  list.querySelectorAll(".agenda-match").forEach((c) => {
    c.hidden = !!q && !crestNorm(c.innerText).includes(q);
  });
  list.querySelectorAll(".agenda-day").forEach((d) => {
    d.hidden = !!q && !d.querySelector(".agenda-match:not([hidden])");
  });
}
{
  const prev = renderCalendar;
  renderCalendar = function () {
    v65AgendaTools();
    prev();
    v65AgendaApply();
  };
}
document.addEventListener("input", (e) => {
  if (e.target.id !== "agendaSearch") return;
  v65AgendaQ = e.target.value;
  v65AgendaApply();
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-agenda-layout]");
  if (!b) return;
  v65Store.set("kal_agenda_vista_v65", b.dataset.agendaLayout);
  v65AgendaApply();
});

// ---------- Partidos favoritos (⭐ en Mercados y en la ficha) ----------
const v65Favs = () => {
  db.settings = db.settings || {};
  if (!Array.isArray(db.settings.favPartidos)) db.settings.favPartidos = [];
  return db.settings.favPartidos;
};
const v65IsFav = (fk) => v65Favs().includes(fk);
function v65ToggleFav(fk) {
  const l = v65Favs(),
    i = l.indexOf(fk);
  if (i >= 0) l.splice(i, 1);
  else l.push(fk);
  if (l.length > 300) l.splice(0, l.length - 300);
  db.settings.updatedAt = new Date().toISOString();
  save();
  document.querySelectorAll('[data-fav-match="' + CSS.escape(fk) + '"]').forEach((b) => v65PaintFav(b, fk));
  toast(i >= 0 ? "Quitado de favoritos." : "⭐ Partido en favoritos.");
}
function v65PaintFav(b, fk) {
  const on = v65IsFav(fk);
  b.classList.toggle("is-on", on);
  b.setAttribute("aria-pressed", String(on));
  b.textContent = on ? "★" : "☆";
}
const v65FavBtn = (fk, cls = "") =>
  '<button type="button" class="v65-fav ' +
  cls +
  (v65IsFav(fk) ? " is-on" : "") +
  '" data-fav-match="' +
  esc(fk) +
  '" aria-pressed="' +
  v65IsFav(fk) +
  '" aria-label="Partido favorito">' +
  (v65IsFav(fk) ? "★" : "☆") +
  "</button>";
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-fav-match]");
  if (!b) return;
  e.stopPropagation();
  v65ToggleFav(b.dataset.favMatch);
});

// ---------- Mercados: indicadores y favoritos ----------
function v65MarketKpis() {
  const open = openCouponIds(),
    seen = new Map(),
    fixtures = new Set();
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) =>
      f.markets.forEach((m) => {
        const k = marketKey(f, m);
        if (!seen.has(k)) seen.set(k, { m, f, coupons: new Set() });
        seen.get(k).coupons.add(c.id);
      }),
    ),
  );
  let pend = 0,
    won = 0,
    lost = 0;
  seen.forEach((x) => {
    if (marketIsActive(x.m, x.coupons, open)) {
      pend++;
      fixtures.add(fixtureKey(x.f));
    } else if (x.m.settlement === "won") won++;
    else if (x.m.settlement === "lost") lost++;
  });
  return { partidos: fixtures.size, pend, won, lost };
}
{
  const prev = renderMarkets;
  renderMarkets = function () {
    prev();
    const sum = $("marketSummary");
    if (!sum) return;
    let k = $("marketKpis");
    if (!k) {
      k = document.createElement("div");
      k.id = "marketKpis";
      k.className = "stats v65-mkpis";
      sum.before(k);
    }
    const d = v65MarketKpis();
    k.innerHTML =
      '<div class="stat is-blue"><i>🎯</i><strong>' +
      d.partidos +
      '</strong><span>Partidos</span></div><div class="stat is-gold"><i>⏳</i><strong>' +
      d.pend +
      '</strong><span>Pendientes</span></div><div class="stat is-green"><i>✅</i><strong>' +
      d.won +
      '</strong><span>Ganados</span></div><div class="stat is-red"><i>❌</i><strong>' +
      d.lost +
      "</strong><span>Perdidos</span></div>";
    // ⭐ en cada partido
    sum.querySelectorAll("[data-open-market-match]").forEach((el) => {
      const ref = marketMatchRefs[Number(el.dataset.openMarketMatch)],
        c = ref && db.coupons.find((x) => x.id === ref.couponId),
        f = c?.fixtures[ref.fixtureIndex];
      if (!f) return;
      const head = el.closest(".couponhead");
      if (head && !head.querySelector(".v65-fav"))
        head.insertAdjacentHTML("afterbegin", v65FavBtn(fixtureKey(f)));
    });
  };
}

// ---------- Ficha del partido: ⭐ en la cabecera ----------
{
  const prev = renderMatchDetail;
  renderMatchDetail = function (ref) {
    const out = prev.apply(this, arguments);
    ref = ref || currentMatchRef;
    try {
      const c = ref && !ref.draft ? db.coupons.find((x) => x.id === ref.couponId) : null,
        f = c?.fixtures[ref.fixtureIndex],
        dlg = document.querySelector("#matchModal .match-dialog");
      if (f && dlg) {
        dlg.querySelector(":scope > .v65-fav")?.remove();
        dlg.insertAdjacentHTML("afterbegin", v65FavBtn(fixtureKey(f), "match-fav"));
      }
    } catch {}
    return out;
  };
}

// ---------- Seguimiento: analizar un partido con un toque ----------
// (La selección múltiple → IA ya existe: se marcan las casillas y abajo aparece «🤖 Analizar con la IA».)

// ---------- Pantalla de carga ----------
// V86 · La jugada del GIF (tiro, gol, festejo y ✓ en la libreta) cuadro a cuadro.
// - La animación empieza cuando los 9 cuadros ya están cargados (en el iPhone, la primera vez, se quedaba en el
//   primer cuadro o solo se veía el fondo borroso). Si tardan más de 1,5 s, no se espera la animación.
// - Se entra cuando TUS DATOS ya están cargados (antes se veía un instante Inicio en 0 mientras llegaban del
//   almacenamiento grande) y la jugada terminó; tocar la pantalla la salta. Tope: 7 s pase lo que pase.
{
  const sp = $("splash"),
    t0 = performance.now();
  let listo = false,
    datos = false,
    saltar = false,
    fuera = false,
    fin = false;
  const quitar = () => {
    const el = $("splash");
    if (!el || fuera) return;
    fuera = true;
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 420);
  };
  const intentar = () => {
    if (listo && datos && (fin || saltar)) quitar();
  };
  if (sp?.classList.contains("sp85")) {
    const imgs = [...sp.querySelectorAll(".sp85-f")];
    const carga = (im) =>
      im.complete && im.naturalWidth
        ? Promise.resolve()
        : new Promise((ok) => {
            im.addEventListener("load", ok, { once: true });
            im.addEventListener("error", ok, { once: true });
          });
    Promise.all(imgs.map(carga)).then(() => {
      if (fuera || fin) return;
      sp.classList.add("go");
      sp.querySelector(".f9")?.addEventListener(
        "animationend",
        () => setTimeout(() => ((fin = true), intentar()), 450),
        { once: true },
      );
    });
    // Sin los cuadros a tiempo no se hace esperar a nadie.
    setTimeout(() => {
      if (!sp.classList.contains("go")) {
        fin = true;
        intentar();
      }
    }, 1500);
    setTimeout(() => ((fin = true), (datos = true), (listo = true), quitar()), 7000);
    sp.addEventListener("click", () => {
      saltar = true;
      intentar();
    });
  }
  hideSplash = function () {
    if (!$("splash")) return;
    // V108 · Sin animación: la pantalla lisa se quita en cuanto tus datos están listos, sin esperas ni fundidos.
    if (sp?.classList.contains("sp107")) {
      const ya = () => {
        // V112c · Hasta 12 s (antes 3): en el iPhone tus cupones del almacenamiento grande pueden tardar más y se
        // veía Inicio en 0 un momento antes de que llegaran.
        if (typeof kalDbPending !== "undefined" && kalDbPending && performance.now() - t0 < 12000)
          return setTimeout(ya, 60);
        fuera = true;
        $("splash")?.remove();
      };
      return ya();
    }
    if (navigator.webdriver || REDUCED_MOTION() || !sp?.classList.contains("sp85")) {
      setTimeout(quitar, Math.max(0, 600 - (performance.now() - t0)));
      return;
    }
    listo = true;
    // Espera a que lleguen los cupones guardados (recoverFromMirror en el arranque).
    const esperar = () => {
      if (typeof kalDbPending === "undefined" || !kalDbPending) {
        datos = true;
        return intentar();
      }
      setTimeout(esperar, 120);
    };
    esperar();
  };
}
