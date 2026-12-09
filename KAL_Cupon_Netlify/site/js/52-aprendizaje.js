// V51 · La IA aprende de sí misma.
// - Cada pick resuelto (con tus cupones o con los datos oficiales de ESPN al terminar el partido) se compara con lo
//   que la IA dijo: por tipo de mercado, por nivel de probabilidad y con el dato real (p. ej. «dijo Más de 9.5
//   córners al 70 % y hubo 8»).
// - De ahí salen «lecciones» en palabras simples que viajan en cada análisis (aprendizajeIA) para que la IA corrija
//   sus probabilidades, y se muestran en 🤖 IA → Resultados y en la pestaña 🏁 Final del partido.
"use strict";

const APR_MIN = 3; // picks resueltos de un tipo antes de sacar conclusiones
const APR_TIPOS = [
  ["Córners", /c[oó]rner|esquina/i],
  ["Tarjetas", /tarjeta|amonesta|booking|card/i],
  ["Remates de jugador", /remat|tiros?\b|shots?/i],
  ["Ambos marcan", /ambos/i],
  ["Goles (más/menos)", /gol|goals?/i],
  ["Resultado (1X2, hándicap, doble op.)", /1x2|ganador|resultado|doble|h[aá]ndicap|empate|victoria/i],
];
function aprTipo(p) {
  const t = (p.mercado || "") + " " + (p.seleccion || "");
  return (APR_TIPOS.find(([, re]) => re.test(t)) || ["Otros"])[0];
}
const aprBucket = (p) => {
  const x = Number(p.p) || 0;
  return x >= 0.8 ? "80 % o más" : x >= 0.7 ? "70–79 %" : x >= 0.6 ? "60–69 %" : "menos de 60 %";
};
const aprPct = (x) => Math.round(x * 100);
// V67 · Intervalo de Wilson (90 %): con pocos casos el rango es ancho y no se saca una lección de una racha.
// Solo hay lección cuando TODO el rango queda por debajo (o por encima) de lo que dijo la IA.
function aprWilson(won, n, z = 1.645) {
  if (!n) return [0, 1];
  const p = won / n,
    d = 1 + (z * z) / n,
    c = (p + (z * z) / (2 * n)) / d,
    h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
function aprGroup(list, keyOf) {
  const g = new Map();
  list.forEach((p) => {
    const k = keyOf(p);
    if (!g.has(k)) g.set(k, { tipo: k, n: 0, won: 0, pSum: 0, units: 0 });
    const e = g.get(k),
      u = pickUnits(p),
      odd = pickOdd(p) || 1;
    e.n++;
    e.pSum += Number(p.p) || 0;
    if (p.result === "won") {
      e.won++;
      e.units += u * (odd - 1);
    } else e.units -= u;
  });
  return [...g.values()].map((e) => ({
    ...e,
    hit: e.n ? e.won / e.n : 0,
    pMedia: e.n ? e.pSum / e.n : 0,
  }));
}
// La línea de la apuesta (9.5 en «Más de 9.5») para decir por cuánto falló.
const aprLinea = (p) => {
  const m = String(p.seleccion + " " + p.mercado).match(/(\d+(?:[.,]\d+)?)/);
  return m ? Number(m[1].replace(",", ".")) : null;
};
function aprendizajeIA() {
  const done = aiPicksList()
    .filter((p) => p.result === "won" || p.result === "lost")
    .sort((a, b) => String(b.resolvedAt || b.updated).localeCompare(String(a.resolvedAt || a.updated)));
  if (!done.length) return null;
  const porTipo = aprGroup(done, aprTipo).sort((a, b) => b.n - a.n);
  const porProb = aprGroup(done, aprBucket);
  const lecciones = [];
  porTipo
    .filter((e) => e.n >= APR_MIN)
    .forEach((e) => {
      const [lo, hi] = aprWilson(e.won, e.n);
      if (hi < e.pMedia)
        lecciones.push(
          "En " +
            e.tipo +
            " acertaste " +
            e.won +
            " de " +
            e.n +
            " (" +
            aprPct(e.hit) +
            " %) dando " +
            aprPct(e.pMedia) +
            " % de media: baja tus probabilidades ahí o evítalo.",
        );
      else if (lo >= e.pMedia - 0.1 && e.hit >= e.pMedia && e.units > 0)
        lecciones.push(
          e.tipo +
            " es tu punto fuerte: " +
            e.won +
            " de " +
            e.n +
            " (" +
            aprPct(e.hit) +
            " %) y +" +
            e.units.toFixed(1) +
            " u.",
        );
    });
  porProb
    .filter((e) => e.n >= APR_MIN && aprWilson(e.won, e.n)[1] < e.pMedia)
    .forEach((e) =>
      lecciones.push(
        "Cuando das " +
          e.tipo +
          " solo aciertas el " +
          aprPct(e.hit) +
          " % (" +
          e.won +
          " de " +
          e.n +
          "): estás siendo optimista en ese rango.",
      ),
    );
  // Fallos por poco: la línea estaba cerca del dato real.
  const cerca = done.filter(
    (p) =>
      p.result === "lost" &&
      Number.isFinite(p.valorReal) &&
      aprLinea(p) != null &&
      Math.abs(p.valorReal - aprLinea(p)) <= 1,
  ).length;
  if (cerca >= 2)
    lecciones.push(cerca + " picks se perdieron por un solo punto de la línea: busca líneas con más margen.");
  const ultimos = done.slice(0, 10).map((p) => ({
    fecha: p.fecha || undefined,
    partido: p.partido,
    apuesta: [p.mercado, p.seleccion].filter(Boolean).join(" · "),
    probabilidadQueDiste: Number(p.p) || undefined,
    resultado: p.result === "won" ? "acertado" : "fallado",
    marcador: p.marcador || undefined,
    datoReal: Number.isFinite(p.valorReal) ? p.valorReal : undefined,
  }));
  return {
    resueltos: done.length,
    porTipoDeMercado: porTipo.map((e) => ({
      tipo: e.tipo,
      resueltos: e.n,
      acertados: e.won,
      probabilidadMedia: Math.round(e.pMedia * 100) / 100,
      aciertoReal: Math.round(e.hit * 100) / 100,
      unidades: Math.round(e.units * 100) / 100,
    })),
    calibracion: porProb.map((e) => ({
      rango: e.tipo,
      picks: e.n,
      aciertoReal: Math.round(e.hit * 100) / 100,
    })),
    lecciones: lecciones.slice(0, 6),
    ultimosComparados: ultimos,
  };
}

// Lo que la IA recibe: lo de antes + su aprendizaje.
{
  const prev = picksPayload;
  picksPayload = function () {
    const base = prev();
    const a = aprendizajeIA();
    return base ? { ...base, ...(a ? { aprendizaje: a } : {}) } : undefined;
  };
}

// ---------- Pantalla: 🧠 Lo que la IA aprendió (IA → Resultados) ----------
function aprendizajeHtml() {
  const a = aprendizajeIA();
  if (!a)
    return (
      '<section class="ia-card apr-card"><header class="ia-card-h"><div><h3>🧠 Lo que la IA aprendió</h3>' +
      "<small>Cuando sus picks se resuelvan, aquí verás en qué acierta y en qué falla. Se lo recuerda en cada análisis.</small></div></header></section>"
    );
  const row = (e) =>
    '<div class="apr-row"><span>' +
    esc(e.tipo) +
    "</span><b>" +
    e.acertados +
    "/" +
    e.resueltos +
    '</b><span class="apr-bar"><i style="width:' +
    aprPct(e.aciertoReal) +
    '%"></i><em style="left:' +
    aprPct(e.probabilidadMedia) +
    '%" title="Lo que dijo"></em></span><small>' +
    aprPct(e.aciertoReal) +
    " % · dijo " +
    aprPct(e.probabilidadMedia) +
    " %</small></div>";
  return (
    '<section class="ia-card apr-card" id="aprCard"><header class="ia-card-h"><div><h3>🧠 Lo que la IA aprendió</h3>' +
    "<small>Compara lo que dijo con lo que pasó (" +
    a.resueltos +
    " picks). Se lo recuerda en cada análisis.</small></div></header>" +
    (a.lecciones.length
      ? '<ul class="apr-lessons">' + a.lecciones.map((l) => "<li>" + esc(l) + "</li>").join("") + "</ul>"
      : '<p class="small muted">Aún pocos picks para sacar lecciones (hacen falta ' +
        APR_MIN +
        " de un mismo tipo).</p>") +
    '<div class="apr-table">' +
    a.porTipoDeMercado.map(row).join("") +
    "</div>" +
    '<p class="small muted apr-legend">Barra = acierto real · rayita = probabilidad que dio la IA.</p></section>'
  );
}
{
  const prev = iaResultadosHtml;
  iaResultadosHtml = function () {
    const html = prev();
    const at = html.indexOf('<section class="ia-card" id="vsAiPicks"');
    return at < 0 ? html + aprendizajeHtml() : html.slice(0, at) + aprendizajeHtml() + html.slice(at);
  };
}

// ---------- Pestaña 🏁 Final: «🤖 La IA dijo · pasó» ----------
function aprMatchPicks(f) {
  const h = crestNorm(f.home),
    a = crestNorm(f.away),
    d = f.dateISO || "";
  return aiPicksList().filter(
    (p) => crestNorm(p.home) === h && crestNorm(p.away) === a && (!d || !p.fecha || p.fecha === d),
  );
}
function aprMatchHtml(f) {
  const list = aprMatchPicks(f);
  if (!list.length) return "";
  const icon = { won: "✓", lost: "✕", void: "＝", pending: "⏳" };
  return (
    '<div class="apr-match"><h4 class="fs-h">🤖 La IA dijo · pasó</h4>' +
    list
      .map(
        (p) =>
          '<div class="apr-mrow st-' +
          esc(p.result) +
          '"><span class="apr-ic">' +
          (icon[p.result] || "") +
          "</span><span><b>" +
          esc([p.mercado, p.seleccion].filter(Boolean).join(" · ")) +
          "</b><small>Dijo " +
          aprPct(Number(p.p) || 0) +
          " %" +
          (Number.isFinite(p.valorReal) ? " · hubo " + p.valorReal : "") +
          (p.marcador ? " · final " + esc(p.marcador) : "") +
          "</small></span></div>",
      )
      .join("") +
    "</div>"
  );
}
{
  const prev = finalStatsHtml;
  finalStatsHtml = function (f) {
    const html = prev(f),
      extra = aprMatchHtml(f);
    return extra && html.endsWith("</section>") ? html.slice(0, -10) + extra + "</section>" : html;
  };
}
