// V84 · Inicio: bloque «✅ Ya ganados». Solo para llevar el control: cada partido (nombre) con los mercados que ya
// se cumplieron. Hoy / Ayer / 7 días (se recuerda en este teléfono). Tocar un partido abre su ficha.
// No cambia nada: solo lee los cupones. «🤖 auto» = lo marcó solo el marcador (ESPN o tus contadores).
"use strict";

const HG_KEY = "kal_hp_ganados";
const HG_RANGOS = [
  ["hoy", "Hoy"],
  ["ayer", "Ayer"],
  ["semana", "7 días"],
];
const hgRango = () => {
  try {
    const v = localStorage.getItem(HG_KEY);
    return HG_RANGOS.some(([k]) => k === v) ? v : "hoy";
  } catch {
    return "hoy";
  }
};

// Nombre limpio: el jugador delante y sin repetirlo («Remates a Puerta - Kylian Mbappe (RMD)»).
function hgLabel(market, player) {
  let t = typeof shLabel === "function" ? shLabel(market, player) : String(market || "");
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

// Partidos con mercados ganados en el rango, los más recientes primero.
function hgPartidos(rango = hgRango(), now = new Date()) {
  const d0 = new Date(now);
  d0.setHours(0, 0, 0, 0);
  const dia = (n) => isoDay(new Date(d0.getTime() + n * 864e5));
  const hoy = dia(0),
    ayer = dia(-1),
    desde = dia(-6);
  const dentro = (iso) =>
    !!iso && (rango === "hoy" ? iso === hoy : rango === "ayer" ? iso === ayer : iso >= desde && iso <= hoy);
  return agendaGroups()
    .groups.filter((g) => dentro(scheduleISO(g.f)))
    .map((g) => {
      const st = db.stats?.[fixtureKey(g.f)];
      const ganados = g.markets
        .filter((x) => x.m.settlement === "won")
        .map((x) => {
          const k = typeof statKind === "function" ? statKind(x.m, x.f) : null,
            player = k?.type === "player" ? k.player?.name || "" : "";
          return {
            label: hgLabel(x.m.market, player),
            pick: x.m.pick || "",
            auto: st?.auto?.[marketKey(x.f, x.m)] === "won",
            cupones: x.coupons.size,
          };
        });
      return { g, ganados, total: g.markets.length };
    })
    .filter((p) => p.ganados.length)
    .sort((a, b) => (b.g.start?.getTime() || 0) - (a.g.start?.getTime() || 0));
}

function hgHtml() {
  const rango = hgRango(),
    lista = hgPartidos(rango),
    n = lista.reduce((s, p) => s + p.ganados.length, 0),
    nombre = HG_RANGOS.find(([k]) => k === rango)[1].toLowerCase();
  return (
    '<section class="hp-ganados" aria-label="Mercados ya ganados"><div class="hp-head"><b>✅ Ya ganados</b>' +
    (n ? '<span class="hg-total">' + n + " mercado" + (n === 1 ? "" : "s") + "</span>" : "") +
    '</div><div class="hg-rangos" role="tablist">' +
    HG_RANGOS.map(
      ([k, t]) =>
        '<button type="button" class="hg-rango' +
        (k === rango ? " active" : "") +
        '" data-hg-rango="' +
        k +
        '" aria-selected="' +
        (k === rango) +
        '">' +
        t +
        "</button>",
    ).join("") +
    "</div>" +
    (lista.length
      ? '<div class="hg-lista">' +
        lista
          .map(
            ({ g, ganados, total }) =>
              '<button type="button" class="hg-partido" ' +
              hpOpenAttrs(g) +
              '><span class="hg-titulo"><b>' +
              esc(g.f.home) +
              " vs " +
              esc(g.f.away) +
              "</b><small>" +
              esc((rango === "semana" ? displayFixtureDate(g.f) + " · " : "") + (g.f.time || "")) +
              " · " +
              ganados.length +
              "/" +
              total +
              "</small></span>" +
              ganados
                .map(
                  (x) =>
                    '<span class="hg-mercado"><i>✅</i><span>' +
                    esc(x.label) +
                    (x.pick ? " · <b>" + esc(x.pick) + "</b>" : "") +
                    "</span>" +
                    (x.auto ? '<em class="hg-auto">🤖 auto</em>' : "") +
                    "</span>",
                )
                .join("") +
              "</button>",
          )
          .join("") +
        "</div>"
      : '<p class="hg-vacio">Aún no hay mercados ganados ' +
        esc(nombre === "7 días" ? "en 7 días" : nombre) +
        ".</p>") +
    "</section>"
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

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-hg-rango]");
  if (!b) return;
  try {
    localStorage.setItem(HG_KEY, b.dataset.hgRango);
  } catch {}
  renderHomePro();
});
