// V133 · Resumen del partido como en el diseño del usuario: tablero con análisis general, 1X2, pronóstico, goles
// esperados, total de goles, mejores mercados y radiografía. Usa solo datos que la ficha ya trae; lo anterior
// queda completo debajo, en «Más detalles».
"use strict";

// «Más detalles» abierto o cerrado: se recuerda como lo dejes.
const RD_MAS = "kal_rd_mas";

function rdCabeza(t) {
  return "<h3>" + t + "</h3>";
}
function rdEquipos(f, k, d) {
  const sw = !!d.alReves,
    rx = k.rx;
  const fila = (nombre, escudo, forma, eq) => {
    const ult = rx && typeof rxUltimos === "function" ? rxUltimos(rx.conjuntos, eq, rx.fecha, 5) : [];
    const media = (campo) => {
      const x = typeof rxMedia === "function" ? rxMedia(ult, campo, 0) : null;
      return x ? x.v.toFixed(1) : "—";
    };
    const chips = (forma || [])
      .slice(0, 5)
      .map((m) => '<i class="rd-f is-' + esc(m.resultado) + '">' + esc(m.resultado) + "</i>")
      .join("");
    return (
      '<div class="rd-eq">' +
      crestHTML(escudo, nombre) +
      '<div class="rd-eq-n"><b>' +
      esc(nombre) +
      '</b><span class="rd-forma">' +
      (chips || "<small>sin forma</small>") +
      "</span></div>" +
      [
        ["⚽", "g", "Goles"],
        ["🚩", "c", "Córners"],
        ["🟨", "t", "Tarjetas"],
        ["🎯", "so", "Remates a puerta"],
      ]
        .map(
          ([ico, c, t]) => '<span class="rd-med" title="' + t + '">' + ico + "<b>" + media(c) + "</b></span>",
        )
        .join("") +
      "</div>"
    );
  };
  return (
    '<section class="rd-card rd-full">' +
    "<h3>📈 Análisis general <small>Promedios de liga (últ. 5)</small></h3>" +
    fila(f.home, f.homeCrest, sw ? d.forma?.visitante : d.forma?.local, k.eqL) +
    fila(f.away, f.awayCrest, sw ? d.forma?.local : d.forma?.visitante, k.eqV) +
    "</section>"
  );
}
function rdTablero(f, k, d) {
  const p = kmEnCupon(k.probs, k.sw),
    pr = k.pr;
  const md = {
    p1: p[1],
    px: p.X,
    p2: p[2],
    btts: p.btts,
    over15: p.o15,
    over25: p.o25,
    over35: p.o35,
  };
  const max = Math.max(md.p1, md.px, md.p2);
  const caja = (lab, key, nombre) => {
    const r = p.rango?.[key];
    return (
      '<div class="rd-box' +
      (p[key] === max ? " is-top" : "") +
      '" title="' +
      esc(nombre) +
      '"><small>' +
      lab +
      "</small><b>" +
      kmPct(p[key]) +
      "</b>" +
      (r ? "<i>" + kmPct(r[0]) + " – " + kmPct(r[1]) + "</i>" : "") +
      "</div>"
    );
  };
  const gana = md.p1 === max ? f.home + " gana" : md.p2 === max ? f.away + " gana" : "Empate";
  const m = k.marcadores?.[0],
    g = m ? (k.sw ? [m.g[1], m.g[0]] : m.g) : null;
  const xgL = k.sw ? pr.la : pr.lh,
    xgV = k.sw ? pr.lh : pr.la,
    tope = Math.max(xgL, xgV, 0.5);
  const barra = (crest, nombre, v, cls) =>
    '<div class="rd-xg" title="' +
    esc(nombre) +
    '">' +
    crestHTML(crest, nombre) +
    '<span class="rd-bar ' +
    cls +
    '"><i style="width:' +
    Math.round((v / tope) * 100) +
    '%"></i></span><b>' +
    v.toFixed(2) +
    "</b></div>";
  const linea = (lab, v) =>
    '<div class="rd-line"><span>' + esc(lab) + '</span><b class="rd-pill">' + kmPct(v) + "</b></div>";
  const total = (lab, v) =>
    '<div class="rd-box ' +
    (v >= 0.65 ? "is-top" : v < 0.35 ? "is-low" : "") +
    '"><small>' +
    lab +
    "</small><b>" +
    kmPct(v) +
    "</b></div>";
  const mejores = bestMarkets(md, f.home, f.away).slice(0, 3);
  return (
    rdEquipos(f, k, d) +
    '<section class="rd-card rd-n11">' +
    rdCabeza("📊 Probabilidad 1X2") +
    '<div class="rd-tres">' +
    caja("1", "1", f.home) +
    caja("X", "X", "Empate") +
    caja("2", "2", f.away) +
    "</div></section>" +
    '<section class="rd-card rd-n9">' +
    rdCabeza("🧠 Pronóstico del modelo") +
    '<div class="rd-pron"><b>' +
    esc(gana) +
    '</b><span class="rd-pill">' +
    kmPct(max) +
    "</span></div>" +
    (g ? '<small>Marcador más probable</small><div class="rd-marc">' + g[0] + " - " + g[1] + "</div>" : "") +
    "</section>" +
    '<section class="rd-card">' +
    rdCabeza("🎯 Goles esperados (xG)") +
    barra(f.homeCrest, f.home, xgL, "") +
    barra(f.awayCrest, f.away, xgV, "v") +
    "</section>" +
    '<section class="rd-card">' +
    rdCabeza("⚽ Ambos marcan / 1.5") +
    linea("Sí (ambos)", md.btts) +
    linea("Más de 1.5", md.over15) +
    "</section>" +
    '<section class="rd-card">' +
    rdCabeza("⚽ Total de goles") +
    '<div class="rd-tres">' +
    total("+1.5", md.over15) +
    total("+2.5", md.over25) +
    total("+3.5", md.over35) +
    "</div></section>" +
    '<section class="rd-card">' +
    rdCabeza("🔥 Mejores <small>(≥ 65 %)</small>") +
    (mejores.length
      ? mejores.map(([lab, v]) => linea(lab, v)).join("")
      : "<small>Ninguno llega al 65 %.</small>") +
    "</section>"
  );
}
{
  const prev = renderMatchDataPanel;
  renderMatchDataPanel = function (tab, f, merged) {
    const html = prev.apply(this, arguments);
    if (tab !== "datos") return html;
    const fk = fixtureKey(f),
      k = typeof kmFicha !== "undefined" ? kmFicha[fk] : null,
      d = matchFormCache[fk];
    // Sin modelo o sin datos todavía: se ve como siempre.
    if (!k?.pr || !d?.encontrado) return html;
    const caja = document.createElement("template");
    caja.innerHTML = html;
    const radio = caja.content.querySelector("#rxCard");
    radio?.remove();
    return (
      '<div class="rd">' +
      rdTablero(f, k, d) +
      "</div>" +
      (radio ? radio.outerHTML : "") +
      '<details class="rd-mas" data-rd-mas="' +
      esc(fk) +
      '"' +
      (localStorage.getItem(RD_MAS) === "1" ? " open" : "") +
      "><summary>Más detalles del partido</summary>" +
      caja.innerHTML +
      "</details>"
    );
  };
}
document.addEventListener(
  "toggle",
  (e) => {
    const x = e.target.closest?.("[data-rd-mas]");
    if (x) localStorage.setItem(RD_MAS, x.open ? "1" : "0");
  },
  true,
);

// Cabecera del diseño: «‹ KAL FÚTBOL PRO» arriba y «Liga · País» centrado.
{
  const prev = renderMatchDetail;
  renderMatchDetail = function () {
    const r = prev.apply(this, arguments);
    const caja = $("matchModalContent"),
      liga = caja?.querySelector(".match-competition > span:last-child");
    const pais = caja
      ?.querySelector(".match-info-chips > span:nth-child(3)")
      ?.textContent.replace(/^[^\p{L}]+/u, "")
      .trim();
    // V135 · Si el torneo ya se llama como el país (o ya lo trae), no se repite.
    if (liga) {
      const partes = liga.textContent.split(" · ");
      if (partes.length === 2 && partes[0] === partes[1]) liga.textContent = partes[0];
    }
    if (liga && pais && !/^competici[oó]n$/i.test(pais) && !liga.textContent.includes(pais))
      liga.dataset.pais = " • " + pais;
    return r;
  };
}
