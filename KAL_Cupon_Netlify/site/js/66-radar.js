// V89 · 📡 Radar en vivo (en Inicio).
// Solo partidos de tus cupones que se están jugando, y en cada uno solo tus mercados de línea pendientes
// (goles, córners, tarjetas, remates y remates a puerta de tus jugadores): cuánto lleva contra cuánto necesita.
// - «Más de»: «falta N» (🔥 si falta 1).
// - «Menos de»: «margen N» (⚠️ al límite si ya no aguanta ni uno más).
// No pide nada por su cuenta: lee el marcador del partido (lo que anotas o lo que trae ESPN). El botón
// «🔄 Actualizar todo» pide a ESPN solo los partidos en juego, uno tras otro.
"use strict";

const RD_MAX_PARTIDOS = 6;
let rdBusy = false;

// Etiqueta corta del mercado (sin repetir de qué partido es).
function rdEtiqueta(info, kind, f) {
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
  return info.label + (kind?.side ? " · " + (kind.side === "home" ? f.home : f.away) : "");
}

// Filas del radar de un partido: una por línea distinta (si está en dos cupones, sale una vez).
function rdFilas(g) {
  const open = openCouponIds(),
    f = g.f,
    seen = new Set(),
    out = [];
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
    out.push({
      icono: kind?.type === "player" ? (kind.stat === "onTarget" ? "🎯" : "👟") : info.icon,
      texto: rdEtiqueta(info, kind, f),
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

function rdPartidos() {
  return (typeof hpMatches === "function" ? hpMatches() : [])
    .filter((g) => g.live)
    .map((g) => ({ g, filas: rdFilas(g) }))
    .filter((x) => x.filas.length)
    .slice(0, RD_MAX_PARTIDOS);
}

function rdHtml() {
  const lista = rdPartidos();
  if (!lista.length) return "";
  return (
    '<section class="rd-radar" aria-label="Radar en vivo"><div class="hp-head"><b>📡 Radar en vivo</b>' +
    '<button type="button" class="btn sm rd-sync" data-rd-sync' +
    (rdBusy ? " disabled" : "") +
    ">" +
    (rdBusy ? "Buscando en ESPN…" : "🔄 Actualizar todo") +
    "</button></div>" +
    lista
      .map(({ g, filas }) => {
        const f = g.f,
          fk = fixtureKey(f),
          st = db.stats?.[fk],
          gh = st ? teamStat(st, "home", "goals") : 0,
          ga = st ? teamStat(st, "away", "goals") : 0,
          r = typeof mvRelojDe === "function" ? mvRelojDe(fk) : null,
          min = r?.vivo ? r.t : "≈ " + hpMinute(g.start, f);
        return (
          '<article class="rd-partido"><button type="button" class="rd-cab" ' +
          hpOpenAttrs(g) +
          '><span class="rd-eq">' +
          esc(f.home) +
          " <b>" +
          gh +
          "–" +
          ga +
          "</b> " +
          esc(f.away) +
          '</span><span class="rd-min" data-rd-reloj="' +
          esc(fk) +
          '">' +
          esc(min) +
          '</span><span class="rd-ir">›</span></button><ul class="rd-filas">' +
          filas
            .map((x) => {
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
            })
            .join("") +
          "</ul></article>"
        );
      })
      .join("") +
    '<p class="small muted rd-nota">Datos del marcador de cada partido (lo tuyo y ESPN). Toca un partido para abrir su ficha.</p></section>'
  );
}

function rdPintar() {
  const el = $("homePro");
  if (!el) return;
  el.querySelector(".rd-radar")?.remove();
  const html = rdHtml();
  if (!html) return;
  const ancla = el.querySelector(".hp-carousel-wrap");
  if (ancla) ancla.insertAdjacentHTML("afterend", html);
  else el.insertAdjacentHTML("afterbegin", html);
}

{
  const prev = renderHomePro;
  renderHomePro = function () {
    prev.apply(this, arguments);
    rdPintar();
  };
}

async function rdActualizarTodo() {
  if (rdBusy || typeof mvSync !== "function") return;
  if (!navigator.onLine) return toast("Sin conexión: el radar sigue con lo que llevas anotado.");
  const fks = rdPartidos().map(({ g }) => fixtureKey(g.f));
  if (!fks.length) return;
  rdBusy = true;
  rdPintar();
  let ok = 0;
  try {
    for (const fk of fks) if ((await mvSync(fk))?.ok) ok++;
  } finally {
    rdBusy = false;
  }
  renderAll();
  toast("📡 Radar: " + ok + " de " + fks.length + " partido(s) actualizados con ESPN.");
}

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-rd-sync]")) rdActualizarTodo();
});
