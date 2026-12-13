// V89 · 📡 Radar en vivo · V90: pantalla aparte con tarjetas plegables, escudos y mercados agrupados por equipo.
// Solo partidos de tus cupones que se están jugando, y en cada uno solo tus mercados de línea pendientes
// (goles, córners, tarjetas, remates y remates a puerta de tus jugadores): cuánto lleva contra cuánto necesita.
// - «Más de»: «falta N» (🔥 si falta 1).
// - «Menos de»: «margen N» (⚠️ al límite si ya no aguanta ni uno más).
// Dentro de cada partido: «⚽ Partido» (totales) y luego cada equipo con su escudo (sus mercados y sus jugadores).
// No pide nada por su cuenta: lee el marcador del partido (lo que anotas o lo que trae ESPN). El botón
// «🔄 Actualizar todo» pide a ESPN solo los partidos en juego, uno tras otro.
// En Inicio queda una sola línea («📡 Radar en vivo · N partidos · 🔥 · ⚠️ · Ver ›») que abre la pantalla.
"use strict";

if (typeof MORE_VIEWS !== "undefined" && !MORE_VIEWS.includes("radar")) MORE_VIEWS.push("radar");
if (typeof VIEW_TITLES !== "undefined") VIEW_TITLES.radar = "Radar en vivo";
if (typeof VIEW_RENDER !== "undefined") VIEW_RENDER.radar = () => renderRadar();

const RD_MAX_PARTIDOS = 12;
let rdBusy = false;
const rdAbiertos = new Map(); // fk → abierta o no (lo que tocaste en esta sesión)

// Etiqueta corta del mercado (el equipo ya va en el título del grupo).
function rdEtiqueta(info, kind) {
  if (kind?.type === "player")
    return (
      (kind.stat === "onTarget"
        ? "Remates a puerta"
        : kind.stat === "shots"
          ? "Remates"
          : kind.stat === "cards"
            ? "Tarjetas"
            : "Paradas") +
      " · " +
      kind.player.name +
      (kind.incl ? " (+ suplente)" : "")
    );
  return info.label;
}

// Filas del radar de un partido: una por línea distinta (si está en dos cupones, sale una vez).
function rdFilas(g) {
  const open = openCouponIds(),
    f = g.f,
    fk = fixtureKey(f),
    seen = new Set(),
    out = [];
  // V92 · Partido anulado (un mercado nulo): lo que quede pendiente ya no cuenta.
  if (g.markets.some(({ m }) => m.settlement === "void")) return out;
  g.markets.forEach(({ m, coupons }) => {
    if (!marketIsActive(m, coupons, open)) return;
    const info = parseLine(m, f);
    if (!info || !["goles", "córners", "tarjetas", "remates", "a puerta"].includes(info.cat)) return;
    const kind = statKind(m, f, info);
    if (info.player && !kind) return;
    const id = [
      kind ? kind.stat || kind.type : marketKey(f, m),
      kind?.playerKey || "",
      kind?.side || "",
      kind?.incl ? "s" : "",
      info.dir,
      info.line,
    ].join("|");
    if (seen.has(id)) return;
    seen.add(id);
    const v = lineValue(f, m),
      over = info.dir === "over",
      limite = info.goal - 1, // «Menos de 3.5» aguanta hasta 3
      falta = over ? info.goal - v : limite - v;
    let grupo = "partido";
    if (kind?.side) grupo = kind.side;
    else if (kind?.type === "player") {
      const s = typeof playerSide === "function" ? playerSide(fk, kind.playerKey, kind.player) : "";
      grupo = s === "home" || s === "away" ? s : "jug";
    }
    out.push({
      grupo,
      alin: kind?.type === "player" ? db.stats?.[fk]?.espnVivo?.alin?.[kind.playerKey] || "" : "",
      icono: kind?.type === "player" ? (kind.stat === "onTarget" ? "🎯" : "👟") : info.icon,
      texto: rdEtiqueta(info, kind),
      linea: (over ? "Más de " : "Menos de ") + info.line,
      v,
      meta: over ? info.goal : limite,
      over,
      falta,
      pct: Math.max(0, Math.min(100, Math.round((v / Math.max(1, info.goal)) * 100))),
    });
  });
  // Primero lo que está a punto (más de con poco que falte), luego los «menos de» más apretados.
  return out.sort((a, b) => (a.over ? 0 : 1) - (b.over ? 0 : 1) || a.falta - b.falta);
}

function rdEstado(r) {
  if (r.over) {
    if (r.falta <= 0) return ["is-ok", "✓ cumplido"];
    if (r.falta === 1) return ["is-hot", "🔥 falta 1"];
    return ["", "falta " + r.falta];
  }
  if (r.falta < 0) return ["is-bad", "✕ pasado"];
  if (r.falta === 0) return ["is-warn", "⚠️ al límite"];
  return ["is-safe", "margen " + r.falta];
}
const rdHot = (filas) => filas.filter((r) => r.over && r.falta === 1).length;
const rdWarn = (filas) => filas.filter((r) => !r.over && r.falta === 0).length;

function rdPartidos() {
  return (typeof hpMatches === "function" ? hpMatches() : [])
    .filter((g) => g.live)
    .map((g) => ({ g, filas: rdFilas(g) }))
    .filter((x) => x.filas.length)
    .slice(0, RD_MAX_PARTIDOS);
}

// V96 · Cómo está tu jugador en el partido (solo si ESPN lo confirma; si no, no se dice nada).
const RD_ALIN = {
  titular: ["is-tit", "🟢 titular"],
  banco: ["is-ban", "🪑 en el banco"],
  entro: ["is-ent", "⬆️ entró"],
  salio: ["is-sal", "🔁 salió"],
};
function rdAlinHtml(a) {
  const x = RD_ALIN[a];
  return x ? ' <span class="rd-alin ' + x[0] + '">' + x[1] + "</span>" : "";
}

function rdFilaHtml(x) {
  const [cls, txt] = rdEstado(x);
  return (
    '<li class="rd-fila ' +
    cls +
    (x.over ? "" : " is-under") +
    '"><span class="rd-ic">' +
    x.icono +
    '</span><span class="rd-txt"><b>' +
    esc(x.texto) +
    "</b><small>" +
    esc(x.linea) +
    rdAlinHtml(x.alin) +
    '</small></span><span class="rd-num"><b>' +
    x.v +
    "</b>/" +
    (x.over ? x.meta : "≤" + x.meta) +
    '</span><span class="rd-est">' +
    txt +
    '</span><i class="rd-bar"><i style="width:' +
    x.pct +
    '%"></i></i></li>'
  );
}

function rdGruposHtml(f, filas) {
  const grupos = [
    ["partido", '<span class="rd-gi">⚽</span>Partido (total)'],
    ["home", crestHTML(f.homeCrest, f.home) + esc(f.home)],
    ["away", crestHTML(f.awayCrest, f.away) + esc(f.away)],
    ["jug", '<span class="rd-gi">👤</span>Jugadores (equipo sin confirmar)'],
  ];
  return grupos
    .map(([k, titulo]) => {
      const fs = filas.filter((r) => r.grupo === k);
      return fs.length
        ? '<section class="rd-grupo rd-g-' +
            k +
            '"><h4>' +
            titulo +
            '</h4><ul class="rd-filas">' +
            fs.map(rdFilaHtml).join("") +
            "</ul></section>"
        : "";
    })
    .join("");
}

function rdTarjeta({ g, filas }, i) {
  const f = g.f,
    fk = fixtureKey(f),
    st = db.stats?.[fk],
    gh = st ? teamStat(st, "home", "goals") : 0,
    ga = st ? teamStat(st, "away", "goals") : 0,
    r = typeof mvRelojDe === "function" ? mvRelojDe(fk) : null,
    min = r?.vivo ? r.t : "≈ " + hpMinute(g.start, f),
    hot = rdHot(filas),
    warn = rdWarn(filas),
    abierta = rdAbiertos.has(fk) ? rdAbiertos.get(fk) : i < 2 || hot + warn > 0;
  return (
    '<article class="rd-card' +
    (abierta ? " is-open" : "") +
    '" data-rd-fk="' +
    esc(fk) +
    '"><button type="button" class="rd-head" data-rd-toggle="' +
    esc(fk) +
    '" aria-expanded="' +
    abierta +
    '"><span class="rd-t">' +
    crestHTML(f.homeCrest, f.home) +
    "<b>" +
    esc(f.home) +
    '</b></span><span class="rd-mid"><strong>' +
    gh +
    " – " +
    ga +
    '</strong><em class="rd-min">' +
    esc(min) +
    '</em></span><span class="rd-t">' +
    crestHTML(f.awayCrest, f.away) +
    "<b>" +
    esc(f.away) +
    '</b></span></button><div class="rd-chips"><span class="rd-chip">' +
    filas.length +
    " mercado" +
    (filas.length === 1 ? "" : "s") +
    "</span>" +
    (hot ? '<span class="rd-chip is-hot">🔥 ' + hot + " a punto</span>" : "") +
    (warn ? '<span class="rd-chip is-warn">⚠️ ' + warn + " al límite</span>" : "") +
    (typeof mvNoHallado !== "undefined" && mvNoHallado.has(fk)
      ? '<span class="rd-chip is-nf" title="' +
        esc(mvNoHallado.get(fk)) +
        '">🔎 ESPN no lo encuentra · se cuenta a mano</span><button type="button" class="rd-chip is-elegir" data-el-abrir="' +
        esc(fk) +
        '">Elegir el partido ›</button>'
      : "") +
    '<button type="button" class="rd-ficha" ' +
    hpOpenAttrs(g) +
    '>Ficha ›</button><i class="rd-fold" aria-hidden="true">▾</i></div><div class="rd-body">' +
    rdGruposHtml(f, filas) +
    "</div></article>"
  );
}

function renderRadar() {
  const v = $("view-radar");
  if (!v) return;
  const lista = rdPartidos(),
    hot = lista.reduce((s, x) => s + rdHot(x.filas), 0),
    warn = lista.reduce((s, x) => s + rdWarn(x.filas), 0);
  v.innerHTML =
    '<section class="panel rd-panel"><div class="ph"><div><h2>📡 Radar en vivo</h2><div class="marketmeta">Tus mercados de partidos en juego: cuánto llevan contra cuánto necesitan.</div></div>' +
    (lista.length
      ? '<button type="button" class="btn sm rd-sync" data-rd-sync' +
        (rdBusy ? " disabled" : "") +
        ">" +
        (rdBusy ? "Buscando en ESPN…" : "🔄 Actualizar todo") +
        "</button>"
      : "") +
    '</div><div class="pb">' +
    (lista.length
      ? '<div class="rd-tiles"><span><b>' +
        lista.length +
        '</b>En vivo</span><span class="is-hot"><b>' +
        hot +
        '</b>🔥 A punto</span><span class="is-warn"><b>' +
        warn +
        '</b>⚠️ Al límite</span></div><div class="row rd-tools"><button type="button" class="btn sm" data-rd-todos="1">Abrir todos</button><button type="button" class="btn sm" data-rd-todos="0">Cerrar todos</button></div><div class="rd-lista">' +
        lista.map(rdTarjeta).join("") +
        '</div><p class="small muted rd-nota">Datos del marcador de cada partido (lo tuyo y ESPN). «Ficha ›» abre el partido.</p>'
      : '<div class="empty"><strong>Ningún partido tuyo en juego ahora</strong>Cuando empiece un partido con mercados pendientes, aparece aquí.</div><button type="button" class="btn sm" data-view="calendar">Ver agenda</button>') +
    "</div></section>";
  showCrestImagesIn(v);
}

// ---------- Inicio: una sola línea que lleva a la pantalla ----------
function rdResumenHtml() {
  const lista = rdPartidos();
  if (!lista.length) return "";
  const hot = lista.reduce((s, x) => s + rdHot(x.filas), 0),
    warn = lista.reduce((s, x) => s + rdWarn(x.filas), 0);
  return (
    '<section class="rd-inicio" aria-label="Radar en vivo"><button type="button" class="rd-resumen" data-view="radar"><span class="rd-r-t">📡 Radar en vivo</span><span class="rd-r-n"><b>' +
    lista.length +
    "</b> partido" +
    (lista.length === 1 ? "" : "s") +
    "</span>" +
    (hot ? '<span class="rd-r-hot">🔥 <b>' + hot + "</b></span>" : "") +
    (warn ? '<span class="rd-r-warn">⚠️ <b>' + warn + "</b></span>" : "") +
    '<span class="rd-r-ver">Ver ›</span></button></section>'
  );
}
function rdPintarInicio() {
  const el = $("homePro");
  if (!el) return;
  el.querySelector(".rd-inicio")?.remove();
  const html = rdResumenHtml();
  if (!html) return;
  const ancla = el.querySelector(".hp-carousel-wrap");
  if (ancla) ancla.insertAdjacentHTML("afterend", html);
  else el.insertAdjacentHTML("afterbegin", html);
}
{
  const prev = renderHomePro;
  renderHomePro = function () {
    prev.apply(this, arguments);
    rdPintarInicio();
  };
}
async function rdActualizarTodo() {
  if (rdBusy || typeof mvSync !== "function") return;
  if (!navigator.onLine) return toast("Sin conexión: el radar sigue con lo que llevas anotado.");
  const fks = rdPartidos().map(({ g }) => fixtureKey(g.f));
  if (!fks.length) return;
  rdBusy = true;
  renderRadar();
  let ok = 0;
  try {
    for (const fk of fks) if ((await mvSync(fk))?.ok) ok++;
  } finally {
    rdBusy = false;
  }
  renderAll();
  renderRadar();
  toast("📡 Radar: " + ok + " de " + fks.length + " partido(s) actualizados con ESPN.");
}

document.addEventListener("click", (e) => {
  if (!e.target.closest?.("#view-radar")) return;
  if (e.target.closest("[data-rd-sync]")) return void rdActualizarTodo();
  const t = e.target.closest("[data-rd-toggle]");
  if (t) {
    const card = t.closest(".rd-card"),
      abierta = !card.classList.contains("is-open");
    card.classList.toggle("is-open", abierta);
    t.setAttribute("aria-expanded", abierta);
    rdAbiertos.set(t.dataset.rdToggle, abierta);
    return;
  }
  const todos = e.target.closest("[data-rd-todos]");
  if (todos) {
    const abrir = todos.dataset.rdTodos === "1";
    document.querySelectorAll("#view-radar .rd-card").forEach((card) => {
      card.classList.toggle("is-open", abrir);
      card.querySelector("[data-rd-toggle]")?.setAttribute("aria-expanded", abrir);
      rdAbiertos.set(card.dataset.rdFk, abrir);
    });
  }
});
