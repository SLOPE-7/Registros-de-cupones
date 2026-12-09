// V72 · 🩻 Radiografía del partido: señales automáticas con datos reales, arriba de la pestaña 📊 Resumen.
// No pide nada nuevo: usa lo que la ficha ya trae de football-data.org (forma de los últimos partidos, con fechas)
// y los históricos de football-data.co.uk que carga el Modelo KAL (goles, remates a puerta, córners y tarjetas
// de cada partido de liga). Cada señal dice de dónde sale y con cuántos partidos; si falta un dato, esa señal no
// se muestra (nunca se inventa). Las bajas y alineaciones solo se mencionan si hay información confirmada.
"use strict";

const RX_N = 8; // partidos de liga recientes por equipo
const RX_MIN = 5; // mínimo de partidos con el dato para opinar
const RX_SEDE_MIN = 4; // mínimo de partidos en casa / fuera

const rxProm = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const rxUno = (v) => (v == null ? "—" : (Math.round(v * 10) / 10).toFixed(1));
const rxDias = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86400000);
const rxPts = (gf, gc) => (gf > gc ? 3 : gf === gc ? 1 : 0);

// Un partido del histórico visto desde un equipo: [suyo, del rival].
function rxVista(p, local) {
  const i = local ? 0 : 1,
    par = (x) => (Array.isArray(x) ? [x[i], x[1 - i]] : null);
  const tar = p.y || p.r ? [0, 1].map((k) => (p.y?.[k] ?? 0) + 2 * (p.r?.[k] ?? 0)) : null;
  return { f: p.f, local, g: par(p.g), so: par(p.so), c: par(p.c), t: par(tar) };
}
// Últimos partidos de liga de un equipo antes de la fecha (de la temporada más reciente hacia atrás).
function rxUltimos(conjuntos, equipo, fecha, n = RX_N, sede = null) {
  const out = [];
  for (let i = conjuntos.length - 1; i >= 0 && out.length < n; i--) {
    const ps = conjuntos[i]
      .filter(
        (p) =>
          p.f < fecha &&
          (sede === "casa"
            ? p.h === equipo
            : sede === "fuera"
              ? p.a === equipo
              : p.h === equipo || p.a === equipo),
      )
      .sort((a, b) => b.f.localeCompare(a.f));
    for (const p of ps) {
      if (out.length >= n) break;
      out.push(rxVista(p, p.h === equipo));
    }
  }
  return out;
}
// Promedio de un dato por partido (solo partidos que lo tienen); null si hay pocos.
function rxMedia(ps, campo, i) {
  const xs = ps
    .filter((p) => Array.isArray(p[campo]) && Number.isFinite(p[campo][i]))
    .map((p) => p[campo][i]);
  return xs.length >= RX_MIN ? { v: rxProm(xs), n: xs.length } : null;
}
function rxResumen(ps) {
  if (ps.length < RX_MIN) return null;
  return {
    n: ps.length,
    ppg: rxProm(ps.map((p) => rxPts(p.g[0], p.g[1]))),
    gf: rxProm(ps.map((p) => p.g[0])),
    gc: rxProm(ps.map((p) => p.g[1])),
    o25: ps.filter((p) => p.g[0] + p.g[1] > 2.5).length,
    so: rxMedia(ps, "so", 0),
    soC: rxMedia(ps, "so", 1),
    c: rxMedia(ps, "c", 0),
    t: rxMedia(ps, "t", 0),
  };
}
// Promedios de la liga por equipo y partido (temporada más reciente; si va empezando, también la anterior).
function rxLiga(conjuntos, fecha) {
  let ps = [];
  for (let i = conjuntos.length - 1; i >= 0 && ps.length < 80; i--)
    ps = ps.concat(conjuntos[i].filter((p) => p.f < fecha));
  if (ps.length < 30) return null;
  const porEquipo = (campo, fn) => {
    const xs = ps.filter((p) => Array.isArray(fn ? p.y : p[campo]));
    if (xs.length < 30) return null;
    return rxProm(xs.flatMap((p) => (fn ? [0, 1].map((k) => fn(p, k)) : [p[campo][0], p[campo][1]])));
  };
  return {
    n: ps.length,
    g: porEquipo("g"),
    c: porEquipo("c"),
    t: porEquipo("t", (p, k) => (p.y?.[k] ?? 0) + 2 * (p.r?.[k] ?? 0)),
    o25: ps.filter((p) => p.g[0] + p.g[1] > 2.5).length / ps.length,
  };
}

// ¿Tu mercado apoya (+1) o va contra (−1) una salida del modelo? Se prueba con un modelo de 0 y 1.
const RX_CERO = { p1: 0, px: 0, p2: 0, btts: 0, over05: 0, over15: 0, over25: 0, over35: 0 };
function rxRespaldo(m, f, clave) {
  const a = modelProbForMarket(m, f, RX_CERO, false),
    b = modelProbForMarket(m, f, { ...RX_CERO, [clave]: 1 }, false);
  return a == null || b == null ? 0 : Math.sign(b - a);
}

// Todo el análisis, en la orientación real (lado "local" = el que juega en casa según football-data.org).
function rxAnalizar(f, d, k, merged) {
  const sw = !!(d?.encontrado && d.alReves);
  const nombre = { local: sw ? f.away : f.home, visita: sw ? f.home : f.away };
  const fecha = scheduleISO(f);
  const senales = [],
    contra = { local: [], visita: [] }; // motivos en contra de cada lado
  const fuentes = new Set();
  const add = (nivel, icono, texto, lado = null, motivo = null) => {
    senales.push({ nivel, icono, texto, lado });
    if (lado && motivo) contra[lado].push(motivo);
  };
  const otro = (l) => (l === "local" ? "visita" : "local");

  // --- Forma (football-data.org: últimos partidos de todas las competiciones del plan gratis) ---
  const forma = d?.encontrado ? { local: d.forma?.local || [], visita: d.forma?.visitante || [] } : null;
  if (forma) {
    for (const lado of ["local", "visita"]) {
      const l = forma[lado],
        res = l.map((x) => x.resultado).join("");
      if (l.length < 4) continue;
      fuentes.add("football-data.org");
      const sinGanar = !l.slice(0, 4).some((x) => x.resultado === "G"),
        perdidos = l.filter((x) => x.resultado === "P").length;
      if (sinGanar || perdidos >= 3)
        add(
          "ojo",
          "📉",
          `<b>${esc(nombre[lado])}</b> está en mala racha: ${
            sinGanar ? "no gana en sus últimos 4" : perdidos + " derrotas en " + l.length
          } (${esc(res)}).`,
          lado,
          "viene en mala racha (" + res + ")",
        );
      else if (l.filter((x) => x.resultado === "G").length >= 4) {
        add("info", "📈", `<b>${esc(nombre[lado])}</b> viene en buena racha (${esc(res)}).`);
        contra[otro(lado)].push("el rival viene en buena racha (" + res + ")");
      }
    }
    // Descanso: días desde su último partido (cualquier competición).
    const ult = (l) => l[0]?.fecha;
    if (fecha && ult(forma.local) && ult(forma.visita)) {
      const dL = rxDias(ult(forma.local), fecha),
        dV = rxDias(ult(forma.visita), fecha);
      if (dL > 0 && dV > 0 && dL < 30 && dV < 30 && Math.abs(dL - dV) >= 3 && Math.min(dL, dV) <= 4) {
        const cansado = dL < dV ? "local" : "visita";
        add(
          "ojo",
          "🔋",
          `Descanso desigual: <b>${esc(nombre.local)}</b> ${dL} días y <b>${esc(nombre.visita)}</b> ${dV} días desde su último partido.`,
          cansado,
          "descansó " + Math.min(dL, dV) + " días contra " + Math.max(dL, dV) + " del rival",
        );
      }
    }
  }

  // --- Históricos de liga (football-data.co.uk, vía el Modelo KAL) ---
  const rx = k?.rx;
  let res = null,
    liga = null;
  if (rx && fecha) {
    const [eqLocal, eqVisita] = rx.real;
    const ps = {
      local: rxUltimos(rx.conjuntos, eqLocal, fecha),
      visita: rxUltimos(rx.conjuntos, eqVisita, fecha),
    };
    res = { local: rxResumen(ps.local), visita: rxResumen(ps.visita) };
    liga = rxLiga(rx.conjuntos, fecha);
    if (res.local || res.visita) fuentes.add("football-data.co.uk");
    // Sin forma de football-data.org: la racha sale de la liga.
    if (!forma)
      for (const lado of ["local", "visita"]) {
        const l = ps[lado].slice(0, 5);
        if (l.length < 4) continue;
        const r = l.map((p) => (p.g[0] > p.g[1] ? "G" : p.g[0] === p.g[1] ? "E" : "P")).join("");
        if (!r.slice(0, 4).includes("G") || (r.match(/P/g) || []).length >= 3)
          add(
            "ojo",
            "📉",
            `<b>${esc(nombre[lado])}</b> está en mala racha en liga (${r}).`,
            lado,
            "viene en mala racha (" + r + ")",
          );
      }
    for (const lado of ["local", "visita"]) {
      const r = res[lado];
      if (!r) continue;
      const n = esc(nombre[lado]);
      // Resultados contra remates a puerta.
      if (r.so && r.soC) {
        const dif = r.so.v - r.soC.v;
        if (r.ppg >= 1.8 && dif <= 0)
          add(
            "ojo",
            "🎭",
            `<b>${n}</b> suma ${rxUno(r.ppg)} puntos por partido, pero remata a puerta igual o menos que sus rivales (${rxUno(r.so.v)} contra ${rxUno(r.soC.v)}). Sus resultados van por encima de su juego.`,
            lado,
            "gana más de lo que dicen sus remates a puerta",
          );
        else if (r.ppg <= 1.0 && dif >= 1.5)
          add(
            "info",
            "🔧",
            `<b>${n}</b> tiene malos resultados (${rxUno(r.ppg)} pts/partido) pero remata a puerta más que sus rivales (${rxUno(r.so.v)} contra ${rxUno(r.soC.v)}): podría mejorar.`,
          );
      }
      // Goles recibidos.
      const ref = liga?.g;
      if (r.gc >= 1.7 || (ref && r.gc >= ref * 1.4 && r.gc >= 1.4))
        add(
          "ojo",
          "🥅",
          `<b>${n}</b> recibe muchos goles: ${rxUno(r.gc)} por partido en sus últimos ${r.n}${ref ? " (la liga: " + rxUno(ref) + ")" : ""}.`,
          lado,
          "recibe " + rxUno(r.gc) + " goles por partido",
        );
      if (r.c && liga?.c && r.c.v >= liga.c * 1.25)
        add(
          "info",
          "🚩",
          `<b>${n}</b> genera muchos córners: ${rxUno(r.c.v)} por partido (la liga: ${rxUno(liga.c)}).`,
        );
      if (r.t && liga?.t && r.t.v >= liga.t * 1.25)
        add(
          "info",
          "🟨",
          `<b>${n}</b> suele recibir tarjetas: ${rxUno(r.t.v)} por partido (la liga: ${rxUno(liga.t)}; roja = 2).`,
        );
    }
    // Local en casa y visitante fuera.
    const casa = rxResumen(rxUltimos(rx.conjuntos, eqLocal, fecha, RX_N, "casa").slice(0, RX_N)),
      fuera = rxResumen(rxUltimos(rx.conjuntos, eqVisita, fecha, RX_N, "fuera").slice(0, RX_N));
    const sede = (lado, r, s, donde) => {
      if (!r || !s) return;
      const n = esc(nombre[lado]);
      if (s.ppg - r.ppg >= 0.6)
        add(
          "info",
          "🏟️",
          `<b>${n}</b> rinde mucho mejor ${donde}: ${rxUno(s.ppg)} pts/partido contra ${rxUno(r.ppg)} en general.`,
        );
      else if (r.ppg - s.ppg >= 0.6)
        add(
          "ojo",
          "🏟️",
          `<b>${n}</b> rinde peor ${donde}: ${rxUno(s.ppg)} pts/partido contra ${rxUno(r.ppg)} en general.`,
          lado,
          "rinde peor " + donde,
        );
    };
    sede("local", res.local, casa, "en casa");
    sede("visita", res.visita, fuera, "fuera de casa");
    // Tendencias de goles.
    const rL = res.local,
      rV = res.visita;
    if (rL && rV) {
      const fL = rL.o25 / rL.n,
        fV = rV.o25 / rV.n;
      if ((fL >= 0.625 && fV <= 0.375) || (fV >= 0.625 && fL <= 0.375))
        add(
          "ojo",
          "⚖️",
          `Tendencias de goles opuestas: con <b>${esc(nombre.local)}</b> hubo más de 2.5 goles en ${rL.o25} de ${rL.n} y con <b>${esc(nombre.visita)}</b> en ${rV.o25} de ${rV.n}.`,
        );
      // Tus mercados de goles contra la tendencia de los dos.
      for (const x of merged?.values?.() || []) {
        const o = rxRespaldo(x.m, x.f, "over25"),
          b = rxRespaldo(x.m, x.f, "btts");
        const etiqueta = esc(x.m.market + (x.m.pick ? " · " + x.m.pick : ""));
        if (o > 0 && fL <= 0.375 && fV <= 0.375)
          add(
            "riesgo",
            "⚠️",
            `Tu mercado <b>${etiqueta}</b> va contra la tendencia: los dos tienen pocos partidos con más de 2.5 goles (${rL.o25}/${rL.n} y ${rV.o25}/${rV.n}).`,
          );
        else if (o < 0 && fL >= 0.625 && fV >= 0.625)
          add(
            "riesgo",
            "⚠️",
            `Tu mercado <b>${etiqueta}</b> va contra la tendencia: los dos suelen tener más de 2.5 goles (${rL.o25}/${rL.n} y ${rV.o25}/${rV.n}).`,
          );
        else if (b > 0 && rL.gf < 1 && rV.gf < 1)
          add(
            "riesgo",
            "⚠️",
            `Tu mercado <b>${etiqueta}</b>: los dos marcan menos de 1 gol por partido (${rxUno(rL.gf)} y ${rxUno(rV.gf)}).`,
          );
      }
    }
    // Remates a puerta: el rival domina más.
    if (rL?.so && rL?.soC && rV?.so && rV?.soC) {
      const dL = rL.so.v - rL.soC.v,
        dV = rV.so.v - rV.soC.v;
      if (dL - dV >= 1.5) contra.visita.push("el rival domina más en remates a puerta");
      else if (dV - dL >= 1.5) contra.local.push("el rival domina más en remates a puerta");
    }
  }

  // --- Pronóstico aparente: lo que apuestas; si no, el favorito del modelo ---
  let fav = null,
    porque = "";
  let apoyo = 0;
  for (const x of merged?.values?.() || []) apoyo += rxRespaldo(x.m, x.f, "p1") - rxRespaldo(x.m, x.f, "p2");
  if (apoyo) {
    const cupon = apoyo > 0 ? "home" : "away"; // en el orden del cupón
    fav = (cupon === "home") !== sw ? "local" : "visita";
    porque = "tu apuesta";
  } else if (k?.probs) {
    const p = k.probs; // ya en orientación real
    if (p[1] >= 0.5) ((fav = "local"), (porque = "el Modelo KAL (" + Math.round(p[1] * 100) + " %)"));
    else if (p[2] >= 0.5) ((fav = "visita"), (porque = "el Modelo KAL (" + Math.round(p[2] * 100) + " %)"));
  } else if (d?.modelo) {
    const p = d.modelo;
    if (p.p1 >= 0.5) ((fav = "local"), (porque = "el modelo de la ficha (" + Math.round(p.p1 * 100) + " %)"));
    else if (p.p2 >= 0.5)
      ((fav = "visita"), (porque = "el modelo de la ficha (" + Math.round(p.p2 * 100) + " %)"));
  }
  const motivos = fav ? contra[fav] : [];
  const alerta =
    fav && motivos.length
      ? { fav, nombre: nombre[fav], porque, motivos, nivel: motivos.length >= 2 ? "riesgo" : "ojo" }
      : null;
  return {
    senales,
    alerta,
    fuentes: [...fuentes],
    liga,
    res,
    nombre,
    hayHist: !!rx,
    cargando: !!k?.cargando,
  };
}

function rxHtml(f, merged) {
  const fk = fixtureKey(f),
    d = matchFormCache[fk],
    k = kmFicha[fk];
  if (!d || d.loading) return "";
  let a;
  try {
    a = rxAnalizar(f, d, k, merged);
  } catch (e) {
    return "";
  }
  if (!a.fuentes.length && !a.cargando) return "";
  const orden = { riesgo: 0, ojo: 1, info: 2 };
  const lista = a.senales
    .sort((x, y) => orden[x.nivel] - orden[y.nivel])
    .map(
      (s) => `<li class="rx-${s.nivel}"><span aria-hidden="true">${s.icono}</span><div>${s.texto}</div></li>`,
    )
    .join("");
  const alerta = a.alerta
    ? `<div class="rx-alerta is-${a.alerta.nivel}"><b>${a.alerta.nivel === "riesgo" ? "⚠️ Alerta de riesgo" : "👀 Ojo"}</b>: el pronóstico aparente es <b>${esc(a.alerta.nombre)} gana</b> (según ${esc(a.alerta.porque)}), pero ${esc(a.alerta.nombre)} ${esc(a.alerta.motivos.join("; "))}. No significa que vaya a perder: revisa antes de apostar.</div>`
    : "";
  const base = [
    a.fuentes.includes("football-data.org") ? "forma y fechas de football-data.org" : "",
    a.fuentes.includes("football-data.co.uk")
      ? `últimos ${RX_N} partidos de liga de football-data.co.uk`
      : "",
  ]
    .filter(Boolean)
    .join(" y ");
  return `<section class="rs-card rx-card" id="rxCard"><h3>🩻 Radiografía del partido</h3>${alerta}${
    lista
      ? `<ul class="rx-lista">${lista}</ul>`
      : '<p class="small muted">Nada fuera de lo normal en los datos disponibles.</p>'
  }${a.cargando ? '<p class="small muted"><span class="spinner"></span> Cargando los históricos de liga para más señales…</p>' : ""}<p class="small muted">🩹 Bajas y alineaciones: sin información confirmada todavía; no se supone nada.</p><p class="small muted">Con ${esc(base || "los datos disponibles")}. Solo se muestran señales con al menos ${RX_MIN} partidos de datos.</p></section>`;
}

// Va arriba del todo en 📊 Resumen (antes del Modelo KAL), sin quitar nada.
if (typeof renderFormPanel === "function") {
  const rxRenderFormPanelOriginal = renderFormPanel;
  renderFormPanel = function (f, merged) {
    let rx = "";
    try {
      rx = rxHtml(f, merged);
    } catch (e) {
      rx = "";
    }
    return rx + rxRenderFormPanelOriginal(f, merged);
  };
}
