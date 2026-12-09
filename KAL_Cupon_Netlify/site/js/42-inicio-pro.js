// V33 · Inicio estilo casa de apuestas (solo como referencia visual, con tus datos).
// - Arriba, en la barra: tu saldo (suma de tus casas). Tocarlo abre Balances.
// - Carrusel "Tus partidos": tarjetas grandes de los partidos en los que tienes mercados pendientes, primero los
//   que están EN VIVO (con el minuto aproximado y el marcador que llevas), luego los más próximos. Pasa solo cada
//   6 s (se detiene al tocarlo o con "reducir movimiento"). Tocar una tarjeta abre la ficha del partido.
// - Accesos rápidos y "Próximos partidos" en cuadritos.
"use strict";

const HP_MAX_CAROUSEL = 6,
  HP_MAX_UPCOMING = 6;
let hpTimer = null,
  hpPausedUntil = 0;

function hpMatches() {
  const now = Date.now();
  return agendaGroups()
    .groups.filter((g) => g.pending > 0 && (!g.start || g.start.getTime() > now - 150 * 60000))
    .sort(
      (a, b) =>
        (b.live ? 1 : 0) - (a.live ? 1 : 0) ||
        (a.start?.getTime() || Infinity) - (b.start?.getTime() || Infinity),
    );
}
const hpOpenAttrs = (g) => {
  const first = g.items[0],
    fi = first.c.fixtures.findIndex((x) => fixtureKey(x) === fixtureKey(g.f));
  return 'data-open-saved-match="' + esc(first.c.id) + '" data-fixture-index="' + fi + '"';
};
// Minuto aproximado (desde la hora de inicio): 1–45, descanso, 46–90, 90+.
// V83: si ESPN ya dio el minuto (botón «Actualizar con ESPN» o la actualización automática), se usa ese.
function hpMinute(start, f) {
  const r = f && typeof mvRelojDe === "function" ? mvRelojDe(fixtureKey(f)) : null;
  if (r?.vivo) return r.t;
  const m = Math.floor((Date.now() - start.getTime()) / 60000);
  if (m < 0) return "";
  if (m <= 45) return Math.max(1, m) + "'";
  if (m <= 60) return "Descanso";
  return m - 15 <= 90 ? m - 15 + "'" : "90+'";
}
function hpWhen(start) {
  if (!start) return "Sin hora";
  const mins = Math.round((start.getTime() - Date.now()) / 60000),
    hhmm = start.toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (mins <= 0) return hhmm;
  if (mins < 60) return "En " + mins + " min";
  const today = isoDay(new Date()),
    day = isoDay(start),
    tomorrow = isoDay(new Date(Date.now() + 86400000));
  if (day === today) return "Hoy " + hhmm;
  if (day === tomorrow) return "Mañana " + hhmm;
  return (
    start.toLocaleDateString("es-HN", { weekday: "short", day: "numeric" }).replace(".", "") + " " + hhmm
  );
}
function hpCard(g, i) {
  const f = g.f,
    comp = f.competition || f.league || "Competición",
    s = typeof scoreOf === "function" ? scoreOf(f) : null,
    showScore = g.live && s && (s.touched || s.gh || s.ga),
    open = openCouponIds(),
    pend = g.markets.filter((x) => marketIsActive(x.m, x.coupons, open)),
    won = g.markets.filter((x) => x.m.settlement === "won").length,
    lost = g.markets.filter((x) => x.m.settlement === "lost").length,
    chips = typeof miniProgressText === "function" ? miniProgressText(pend) : "";
  return (
    '<button type="button" class="hp-card' +
    (g.live ? " is-live" : "") +
    '" ' +
    hpOpenAttrs(g) +
    ' data-hp-i="' +
    i +
    '" aria-label="' +
    esc(f.home + " contra " + f.away + (g.live ? ", en vivo" : "")) +
    '"><span class="hp-top"><span class="hp-comp">' +
    (f.leagueCrest ? crestHTML(f.leagueCrest, comp) : "⚽") +
    "<em>" +
    esc(comp) +
    "</em></span>" +
    (g.live
      ? '<span class="hp-live">EN VIVO</span><span class="hp-min">≈ ' +
        esc(hpMinute(g.start, g.f)) +
        "</span>"
      : '<span class="hp-when">' + esc(hpWhen(g.start)) + "</span>") +
    '</span><span class="hp-teams"><span class="hp-team">' +
    '<span class="hp-crest">' +
    crestHTML(f.homeCrest, f.home) +
    "</span><b>" +
    esc(f.home) +
    '</b></span><span class="hp-center">' +
    (showScore
      ? '<strong class="hp-score">' + s.gh + " – " + s.ga + "</strong>"
      : '<strong class="hp-vs">' + (g.live ? "0 – 0" : esc(f.time || "VS")) + "</strong>") +
    "<small>" +
    esc(displayFixtureDate(f)) +
    '</small></span><span class="hp-team">' +
    '<span class="hp-crest">' +
    crestHTML(f.awayCrest, f.away) +
    "</span><b>" +
    esc(f.away) +
    '</b></span></span><span class="hp-foot"><span class="hp-pill">⏳ ' +
    pend.length +
    " pendiente" +
    (pend.length === 1 ? "" : "s") +
    "</span>" +
    (won ? '<span class="hp-pill is-won">✓ ' + won + "</span>" : "") +
    (lost ? '<span class="hp-pill is-lost">✕ ' + lost + "</span>" : "") +
    (chips ? '<span class="hp-chips">' + chips + "</span>" : "") +
    "</span></button>"
  );
}
function hpMini(g) {
  const f = g.f;
  return (
    '<button type="button" class="hp-mini" ' +
    hpOpenAttrs(g) +
    '><span class="hp-mini-when">' +
    esc(hpWhen(g.start)) +
    '</span><span class="hp-mini-row">' +
    crestHTML(f.homeCrest, f.home) +
    "<b>" +
    esc(f.home) +
    '</b></span><span class="hp-mini-row">' +
    crestHTML(f.awayCrest, f.away) +
    "<b>" +
    esc(f.away) +
    '</b></span><span class="hp-mini-count">' +
    g.pending +
    " mercado" +
    (g.pending === 1 ? "" : "s") +
    "</span></button>"
  );
}
const HP_TILES = [
  ["new", "🧾", "Nuevo cupón"],
  ["calendar", "📅", "Agenda"],
  ["markets", "☷", "Mercados"],
  ["seguimiento", "⭐", "Seguimiento"],
  ["analyst", "🤖", "IA"],
  ["stats", "📊", "Estadísticas"],
  ["saved", "▣", "Mis cupones"],
];
function renderHomePro() {
  const view = $("view-home");
  if (!view) return;
  let el = $("homePro");
  if (!el) {
    el = document.createElement("div");
    el.id = "homePro";
    el.className = "home-pro";
    const after = $("homeNotices");
    if (after) after.after(el);
    else view.prepend(el);
  }
  const list = hpMatches(),
    car = list.slice(0, HP_MAX_CAROUSEL),
    next = list.slice(HP_MAX_CAROUSEL, HP_MAX_CAROUSEL + HP_MAX_UPCOMING),
    live = list.filter((g) => g.live).length;
  el.innerHTML =
    (car.length
      ? '<section class="hp-carousel-wrap" aria-label="Tus partidos"><div class="hp-head"><b>⚽ Tus partidos</b>' +
        (live ? '<span class="hp-live">' + live + " EN VIVO</span>" : "") +
        '<button type="button" class="linkish" data-view="calendar">Ver todos ›</button></div><div class="hp-carousel" id="hpCarousel">' +
        car.map(hpCard).join("") +
        "</div>" +
        (car.length > 1
          ? '<div class="hp-dots" role="tablist">' +
            car
              .map(
                (_, i) =>
                  '<button type="button" class="hp-dot' +
                  (i ? "" : " active") +
                  '" data-hp-go="' +
                  i +
                  '" aria-label="Partido ' +
                  (i + 1) +
                  '"></button>',
              )
              .join("") +
            "</div>"
          : "") +
        "</section>"
      : '<section class="hp-empty"><b>Sin partidos pendientes</b><span>Registra un cupón y aquí verás tus partidos en vivo y los próximos.</span><button type="button" class="btn gold sm" data-view="new">＋ Registrar cupón</button></section>') +
    '<nav class="hp-tiles" aria-label="Accesos rápidos">' +
    HP_TILES.map(
      ([v, ic, t]) =>
        '<button type="button" class="hp-tile" data-view="' +
        v +
        '"><span>' +
        ic +
        "</span><b>" +
        t +
        "</b></button>",
    ).join("") +
    "</nav>" +
    (next.length
      ? '<section class="hp-next"><div class="hp-head"><b>🗓️ Próximos partidos</b></div><div class="hp-grid">' +
        next.map(hpMini).join("") +
        "</div></section>"
      : "");
  showCrestImagesIn(el);
  hpBindCarousel();
}
function hpBindCarousel() {
  const c = $("hpCarousel");
  clearInterval(hpTimer);
  if (!c) return;
  const dots = () => [...document.querySelectorAll(".hp-dot")];
  const current = () => Math.round(c.scrollLeft / Math.max(1, c.firstElementChild?.offsetWidth || 1));
  c.addEventListener(
    "scroll",
    () => {
      const i = current();
      dots().forEach((d, k) => d.classList.toggle("active", k === i));
    },
    { passive: true },
  );
  ["pointerdown", "touchstart", "wheel"].forEach((ev) =>
    c.addEventListener(ev, () => (hpPausedUntil = Date.now() + 15000), { passive: true }),
  );
  if (REDUCED_MOTION() || c.children.length < 2) return;
  hpTimer = setInterval(() => {
    if (document.hidden || Date.now() < hpPausedUntil || activeView !== "home" || !c.isConnected) return;
    const n = c.children.length,
      i = (current() + 1) % n;
    c.scrollTo({ left: c.children[i].offsetLeft - c.offsetLeft, behavior: "smooth" });
  }, 6000);
}
document.addEventListener("click", (e) => {
  const d = e.target.closest("[data-hp-go]");
  if (!d) return;
  const c = $("hpCarousel"),
    card = c?.children[Number(d.dataset.hpGo)];
  if (card) {
    hpPausedUntil = Date.now() + 15000;
    c.scrollTo({ left: card.offsetLeft - c.offsetLeft, behavior: REDUCED_MOTION() ? "auto" : "smooth" });
  }
});

// ---------- Saldo en la barra de arriba ----------
function renderTopBalance() {
  const top = document.querySelector("header.top");
  if (!top) return;
  let b = $("topBalance");
  if (!b) {
    b = document.createElement("button");
    b.type = "button";
    b.id = "topBalance";
    b.className = "top-balance";
    b.dataset.view = "houses";
    b.setAttribute("aria-label", "Saldo de tus casas");
    top.querySelector("#searchBtn")?.before(b);
  }
  const total = Math.max(0, housesTotal());
  b.innerHTML = '<span class="tb-coin">L</span><b>' + esc(money(total).replace(/^L\s?/, "")) + "</b>";
  b.hidden = !db.houses.length;
}

// Se dibuja junto con el resto de la pantalla.
const hpRenderAllPrev = renderAll;
renderAll = function () {
  hpRenderAllPrev();
  renderTopBalance();
  if (activeView === "home") renderHomePro();
};
const hpGoPrev = go;
go = function (name) {
  hpGoPrev(name);
  if (activeView === "home") renderHomePro();
};
// El minuto de los partidos en vivo se actualiza solo.
setInterval(() => {
  if (activeView === "home" && !document.hidden && document.querySelector(".hp-card.is-live"))
    renderHomePro();
}, 60000);
