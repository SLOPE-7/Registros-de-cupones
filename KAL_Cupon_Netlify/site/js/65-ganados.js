// V84–V85 · ✅ Ganados y ❌ Perdidos: pantalla aparte (menú Más → «Ganados y perdidos») para llevar el control.
// - Cada partido es una tarjeta plegable: escudos, fecha, hora, cuántos mercados y, al abrirla, cada mercado con ✅/❌
//   y un sello (COMPLETO, PARCIAL, FALLADO). La flecha › abre la ficha del partido.
// - Arriba: Ganados / Perdidos / Todos, rango (Hoy, Ayer, 7 días, 30 días), filtros (competición, equipo o jugador,
//   solo los que marcó KAL) y un resumen: partidos, mercados y % de acierto.
// - En Inicio queda solo un resumen de hoy que lleva a esta pantalla.
// Solo lee los cupones: no cambia nada. «🤖» = lo marcó solo el marcador (ESPN o tus contadores).
"use strict";

if (typeof MORE_VIEWS !== "undefined" && !MORE_VIEWS.includes("resultados")) MORE_VIEWS.push("resultados");
if (typeof VIEW_TITLES !== "undefined") VIEW_TITLES.resultados = "Ganados y perdidos";
if (typeof VIEW_RENDER !== "undefined") VIEW_RENDER.resultados = () => renderResultados();

const RS_KEY = "kal_resultados_cfg";
const RS_RANGOS = [
  ["hoy", "Hoy"],
  ["ayer", "Ayer"],
  ["semana", "7 días"],
  ["mes", "30 días"],
];
const RS_MODOS = [
  ["won", "✅ Ganados"],
  ["lost", "❌ Perdidos"],
  ["todos", "Todos"],
];
const rsAbiertos = new Map(); // fk → true/false (lo que tocaste en esta sesión)
let rsFiltrosVisibles = false;

function rsCfg() {
  let c = {};
  try {
    c = JSON.parse(localStorage.getItem(RS_KEY) || "{}") || {};
  } catch {}
  return {
    modo: RS_MODOS.some(([k]) => k === c.modo) ? c.modo : "won",
    rango: RS_RANGOS.some(([k]) => k === c.rango) ? c.rango : "hoy",
    liga: typeof c.liga === "string" ? c.liga : "",
    q: typeof c.q === "string" ? c.q : "",
    auto: !!c.auto,
  };
}
function rsGuardar(cambios) {
  const c = { ...rsCfg(), ...cambios };
  try {
    localStorage.setItem(RS_KEY, JSON.stringify(c));
  } catch {}
  return c;
}

// Nombre limpio: el jugador delante y sin repetirlo («Remates a Puerta - Kylian Mbappe (RMD)»).
function hgLabel(market, player) {
  const t = typeof shLabel === "function" ? shLabel(market, player) : String(market || "");
  if (!player) return t;
  const norm = (x) =>
    crestNorm(x)
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const [, resto = ""] = t.split(" · ");
  const limpio = resto
    .split(/\s+-\s+/)
    .filter((p) => p && norm(p) !== norm(player))
    .join(" - ");
  return player + (limpio ? " · " + limpio.charAt(0).toUpperCase() + limpio.slice(1) : "");
}

function rsDentro(iso, rango, now = new Date()) {
  if (rango === "todo") return true; // V98 · historial completo (tus jugadores), con o sin fecha
  if (!iso) return false;
  const d0 = new Date(now);
  d0.setHours(0, 0, 0, 0);
  const dia = (n) => isoDay(new Date(d0.getTime() + n * 864e5));
  const hoy = dia(0);
  if (rango === "hoy") return iso === hoy;
  if (rango === "ayer") return iso === dia(-1);
  return iso >= dia(rango === "mes" ? -29 : -6) && iso <= hoy;
}

// Todos los partidos del rango con mercados ya resueltos (ganados, perdidos o nulos), los más recientes primero.
function rsPartidos(rango, now = new Date()) {
  return agendaGroups()
    .groups.filter((g) => rsDentro(scheduleISO(g.f), rango, now))
    .map((g) => {
      const st = db.stats?.[fixtureKey(g.f)];
      const mercados = g.markets
        .filter((x) => ["won", "lost", "void"].includes(x.m.settlement))
        .map((x) => {
          const k = typeof statKind === "function" ? statKind(x.m, x.f) : null,
            player = k?.type === "player" ? k.player?.name || "" : "";
          return {
            label: hgLabel(x.m.market, player),
            player,
            pk: k?.type === "player" ? k.playerKey || "" : "",
            pick: x.m.pick || "",
            estado: x.m.settlement,
            auto: !!st?.auto?.[marketKey(x.f, x.m)] && st.auto[marketKey(x.f, x.m)] === x.m.settlement,
          };
        });
      return { g, mercados, total: g.markets.length };
    })
    .filter((p) => p.mercados.length)
    .sort((a, b) => (b.g.start?.getTime() || 0) - (a.g.start?.getTime() || 0));
}
// Compatibilidad (V84): partidos con mercados ganados.
function hgPartidos(rango = "hoy", now = new Date()) {
  return rsPartidos(rango, now)
    .map((p) => ({ ...p, ganados: p.mercados.filter((m) => m.estado === "won") }))
    .filter((p) => p.ganados.length);
}

function rsFiltrar(lista, c) {
  const q = crestNorm(c.q || "").trim();
  return lista
    .filter((p) => !c.liga || (p.g.f.competition || p.g.f.league || "") === c.liga)
    .map((p) => {
      const enEquipo = !q || crestNorm(p.g.f.home + " " + p.g.f.away).includes(q);
      const ms = p.mercados.filter(
        (m) =>
          (c.modo === "todos" || m.estado === c.modo) &&
          (!c.auto || m.auto) &&
          (enEquipo || crestNorm(m.label).includes(q)),
      );
      return { ...p, ver: ms };
    })
    .filter((p) => p.ver.length);
}

const rsFechaCorta = (f) => {
  const iso = scheduleISO(f);
  return iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) : "";
};
// Sello de la tarjeta: con todos los mercados del partido.
function rsSello(p) {
  const won = p.mercados.filter((m) => m.estado === "won").length,
    lost = p.mercados.filter((m) => m.estado === "lost").length,
    pend = p.total - p.mercados.length;
  if (won && !lost && !pend && won === p.total) return ["ok", "✓ COMPLETO"];
  if (lost && !won && !pend) return ["mal", "✕ FALLADO"];
  if (pend) return ["vivo", "⏳ " + pend + " PENDIENTE" + (pend === 1 ? "" : "S")];
  return ["mixto", won + "/" + p.total + " GANADOS"];
}

function rsTarjeta(p, i) {
  const f = p.g.f,
    fk = fixtureKey(f),
    abierta = rsAbiertos.has(fk) ? rsAbiertos.get(fk) : i < 3,
    [tipo, sello] = rsSello(p),
    perdio = p.ver.every((m) => m.estado === "lost");
  const icono = (e) => (e === "won" ? "✅" : e === "lost" ? "❌" : "🟰");
  return (
    '<article class="rs-card rs-' +
    tipo +
    (abierta ? " is-open" : "") +
    '" data-rs-fk="' +
    esc(fk) +
    '"><div class="rs-top"><button type="button" class="rs-head" data-rs-toggle="' +
    esc(fk) +
    '" aria-expanded="' +
    abierta +
    '"><span class="rs-team">' +
    crestHTML(f.homeCrest, f.home) +
    "<b>" +
    esc(f.home) +
    '</b></span><span class="rs-vs">VS</span><span class="rs-team">' +
    crestHTML(f.awayCrest, f.away) +
    "<b>" +
    esc(f.away) +
    '</b></span></button><button type="button" class="rs-side" ' +
    hpOpenAttrs(p.g) +
    ' aria-label="Abrir la ficha del partido"><span>📅 ' +
    esc(rsFechaCorta(f)) +
    "</span><span>🕑 " +
    esc(f.time || "—") +
    '</span><em class="rs-n">' +
    p.ver.length +
    " mercado" +
    (p.ver.length === 1 ? "" : "s") +
    '</em><i class="rs-go" aria-hidden="true">›</i></button></div><div class="rs-body"><ul class="rs-list">' +
    p.ver
      .map(
        (m) =>
          '<li class="rs-m rs-' +
          m.estado +
          '"><i>' +
          icono(m.estado) +
          "</i><span>" +
          esc(m.label) +
          (m.pick ? " · <b>" + esc(m.pick) + "</b>" : "") +
          "</span>" +
          (m.auto ? '<em title="Lo marcó KAL solo">🤖</em>' : "") +
          "</li>",
      )
      .join("") +
    '</ul><div class="rs-emb"><span class="rs-ball' +
    (perdio ? " is-lost" : "") +
    '" aria-hidden="true"><i>⚽</i><b>' +
    (perdio ? "✕" : "✓") +
    '</b></span><span class="rs-sello">' +
    sello +
    "</span></div></div></article>"
  );
}

function renderResultados() {
  const v = $("view-resultados");
  if (!v) return;
  const c = rsCfg(),
    base = rsPartidos(c.rango),
    lista = rsFiltrar(base, c),
    todos = base.flatMap((p) => p.mercados),
    won = todos.filter((m) => m.estado === "won").length,
    lost = todos.filter((m) => m.estado === "lost").length,
    nVer = lista.reduce((s, p) => s + p.ver.length, 0),
    ligas = [...new Set(base.map((p) => p.g.f.competition || p.g.f.league || "").filter(Boolean))].sort(),
    filtros = !!(c.liga || c.q || c.auto),
    nombreRango = RS_RANGOS.find(([k]) => k === c.rango)[1].toLowerCase();
  const chip = (attr, k, t, act) =>
    '<button type="button" class="rs-chip' +
    (act ? " active" : "") +
    '" ' +
    attr +
    '="' +
    k +
    '" aria-pressed="' +
    act +
    '">' +
    t +
    "</button>";
  v.innerHTML =
    '<section class="rs-wrap"><div class="rs-modos" role="tablist">' +
    RS_MODOS.map(([k, t]) => chip("data-rs-modo", k, t, k === c.modo)).join("") +
    '</div><div class="rs-barra"><div class="rs-rangos">' +
    RS_RANGOS.map(([k, t]) => chip("data-rs-rango", k, t, k === c.rango)).join("") +
    '</div><button type="button" class="rs-chip rs-fbtn' +
    (filtros ? " has-dot" : "") +
    '" data-rs-filtros aria-expanded="' +
    rsFiltrosVisibles +
    '">☰ Filtros</button></div>' +
    '<div class="rs-filtros"' +
    (rsFiltrosVisibles ? "" : " hidden") +
    '><label>Competición<select class="input" data-rs-liga><option value="">Todas</option>' +
    ligas
      .map(
        (l) =>
          '<option value="' + esc(l) + '"' + (l === c.liga ? " selected" : "") + ">" + esc(l) + "</option>",
      )
      .join("") +
    '</select></label><label>Equipo o jugador<input class="input" type="search" data-rs-q value="' +
    esc(c.q) +
    '" placeholder="Ej.: Napoli, Hojlund"></label><label class="rs-check"><input type="checkbox" data-rs-auto' +
    (c.auto ? " checked" : "") +
    "> Solo los que marcó KAL (🤖)</label>" +
    (filtros ? '<button type="button" class="linkish" data-rs-limpiar>Quitar filtros</button>' : "") +
    '</div><div class="rs-resumen"><div><b>' +
    lista.length +
    "</b><small>Partidos</small></div><div><b>" +
    nVer +
    "</b><small>" +
    (c.modo === "won" ? "Ganados" : c.modo === "lost" ? "Perdidos" : "Mercados") +
    "</small></div><div><b>" +
    (won + lost ? Math.round((won / (won + lost)) * 100) + "%" : "—") +
    "</b><small>Acierto " +
    esc(nombreRango) +
    "</small></div></div>" +
    (lista.length > 1
      ? '<div class="rs-plegar"><button type="button" class="linkish" data-rs-todos="1">Abrir todos</button><button type="button" class="linkish" data-rs-todos="0">Cerrar todos</button></div>'
      : "") +
    (lista.length
      ? '<div class="rs-lista">' + lista.map(rsTarjeta).join("") + "</div>"
      : '<p class="rs-vacio">' +
        (c.modo === "lost"
          ? "Ningún mercado perdido"
          : c.modo === "won"
            ? "Aún no hay mercados ganados"
            : "Sin resultados") +
        " " +
        esc(nombreRango === "hoy" || nombreRango === "ayer" ? nombreRango : "en " + nombreRango) +
        (filtros ? " con estos filtros" : "") +
        ".</p>") +
    rsJugadoresHtml() +
    '<p class="small muted rs-nota">Solo para llevar el control: no cambia nada de tus cupones. 🤖 = lo marcó KAL solo.</p></section>';
  showCrestImagesIn(v);
}

// V98 · 👤 Tus jugadores: en todo tu historial, cuántos mercados de cada jugador ganaste («Mbappé 7 de 9»).
// Los nulos no cuentan. Al tocar uno, la lista de abajo se filtra por ese jugador (Todos, 30 días).
let rsJugAbierto = false;
function rsJugadores() {
  const m = new Map();
  for (const p of rsPartidos("todo"))
    for (const x of p.mercados) {
      if (!x.pk || (x.estado !== "won" && x.estado !== "lost")) continue;
      const j = m.get(x.pk) || { name: x.player, won: 0, n: 0, ult: [] };
      j.n++;
      if (x.estado === "won") j.won++;
      if (j.ult.length < 5) j.ult.push(x.estado); // rsPartidos ya viene del más reciente al más viejo
      m.set(x.pk, j);
    }
  return [...m.values()].sort(
    (a, b) => b.n - a.n || b.won / b.n - a.won / a.n || a.name.localeCompare(b.name),
  );
}
function rsJugadoresHtml() {
  const js = rsJugadores();
  if (!js.length) return "";
  const fila = (j) =>
    '<li><button type="button" class="rs-jug" data-rs-jug="' +
    esc(j.name) +
    '"><span class="rs-jn">' +
    esc(j.name) +
    '</span><span class="rs-ju" aria-label="Últimos">' +
    j.ult.map((e) => (e === "won" ? "✅" : "❌")).join("") +
    "</span><b>" +
    j.won +
    " de " +
    j.n +
    '</b><em class="' +
    (j.won / j.n >= 0.6 ? "is-ok" : j.won / j.n < 0.4 ? "is-bad" : "") +
    '">' +
    Math.round((j.won / j.n) * 100) +
    "%</em></button></li>";
  return (
    '<details class="rs-jugs" data-rs-jugs' +
    (rsJugAbierto ? " open" : "") +
    "><summary>👤 Tus jugadores <small>" +
    js.length +
    " · todo tu historial</small></summary><ul>" +
    js.slice(0, 12).map(fila).join("") +
    "</ul>" +
    (js.length > 12
      ? '<details class="rs-jugs-mas"><summary>Ver ' +
        (js.length - 12) +
        " más</summary><ul>" +
        js.slice(12).map(fila).join("") +
        "</ul></details>"
      : "") +
    '<p class="small muted">Mercados de jugador ganados de los que se resolvieron (los nulos no cuentan). Toca uno para ver sus partidos.</p></details>'
  );
}
document.addEventListener(
  "toggle",
  (e) => {
    if (e.target?.matches?.("[data-rs-jugs]")) rsJugAbierto = e.target.open;
  },
  true,
);
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("#view-resultados [data-rs-jug]");
  if (!b) return;
  rsGuardar({ q: b.dataset.rsJug.slice(0, 40), modo: "todos", rango: "mes", liga: "", auto: false });
  rsFiltrosVisibles = true;
  renderResultados();
  document
    .querySelector("#view-resultados .rs-resumen")
    ?.scrollIntoView({ block: "start", behavior: "smooth" });
});

// ---------- Inicio: resumen de hoy que lleva a la pantalla ----------
function hgHtml() {
  const hoy = rsPartidos("hoy").flatMap((p) => p.mercados),
    won = hoy.filter((m) => m.estado === "won").length,
    lost = hoy.filter((m) => m.estado === "lost").length;
  return (
    '<section class="hp-ganados" aria-label="Ganados y perdidos de hoy"><button type="button" class="hg-resumen" data-view="resultados"><span class="hg-t">Hoy</span><span class="hg-won"><b>' +
    won +
    "</b> ✅ ganado" +
    (won === 1 ? "" : "s") +
    '</span><span class="hg-lost"><b>' +
    lost +
    "</b> ❌ perdido" +
    (lost === 1 ? "" : "s") +
    '</span><span class="hg-ver">Ver ›</span></button></section>'
  );
}
{
  const prev = renderHomePro;
  renderHomePro = function () {
    prev.apply(this, arguments);
    const el = $("homePro");
    if (!el) return;
    el.querySelector(".hp-ganados")?.remove();
    const ancla = el.querySelector(".hp-carousel-wrap, .hp-empty");
    if (ancla) ancla.insertAdjacentHTML("afterend", hgHtml());
    else el.insertAdjacentHTML("afterbegin", hgHtml());
  };
}

// ---------- Eventos ----------
document.addEventListener("click", (e) => {
  if (!e.target.closest?.("#view-resultados")) return;
  const t = e.target.closest(
    "[data-rs-modo],[data-rs-rango],[data-rs-filtros],[data-rs-limpiar],[data-rs-toggle],[data-rs-todos]",
  );
  if (!t) return;
  if (t.dataset.rsModo) rsGuardar({ modo: t.dataset.rsModo });
  else if (t.dataset.rsRango) rsGuardar({ rango: t.dataset.rsRango });
  else if (t.hasAttribute("data-rs-filtros")) rsFiltrosVisibles = !rsFiltrosVisibles;
  else if (t.hasAttribute("data-rs-limpiar")) rsGuardar({ liga: "", q: "", auto: false });
  else if (t.dataset.rsToggle) {
    // Plegar sin volver a dibujar la pantalla.
    const card = t.closest(".rs-card"),
      abierta = !card.classList.contains("is-open");
    card.classList.toggle("is-open", abierta);
    t.setAttribute("aria-expanded", abierta);
    rsAbiertos.set(t.dataset.rsToggle, abierta);
    return;
  } else if (t.dataset.rsTodos) {
    document.querySelectorAll("#view-resultados .rs-card").forEach((card) => {
      card.classList.toggle("is-open", t.dataset.rsTodos === "1");
      card.querySelector("[data-rs-toggle]")?.setAttribute("aria-expanded", t.dataset.rsTodos === "1");
      rsAbiertos.set(card.dataset.rsFk, t.dataset.rsTodos === "1");
    });
    return;
  }
  renderResultados();
});
document.addEventListener("change", (e) => {
  if (!e.target.closest?.("#view-resultados")) return;
  if (e.target.matches("[data-rs-liga]")) rsGuardar({ liga: e.target.value });
  else if (e.target.matches("[data-rs-auto]")) rsGuardar({ auto: e.target.checked });
  else return;
  renderResultados();
});
document.addEventListener("input", (e) => {
  if (!e.target.matches?.("#view-resultados [data-rs-q]")) return;
  rsGuardar({ q: e.target.value.slice(0, 40) });
  const pos = e.target.selectionStart;
  renderResultados();
  const q = document.querySelector("#view-resultados [data-rs-q]");
  if (q) {
    q.focus();
    try {
      q.setSelectionRange(pos, pos);
    } catch {}
  }
});
