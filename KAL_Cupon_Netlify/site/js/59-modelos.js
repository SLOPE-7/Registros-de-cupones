// V69 · Fase C · 🧠 Modelo KAL: Elo + Poisson con memoria + incertidumbre (Monte Carlo).
// Motor puro (sin pantalla): lo usan el Laboratorio (para medirlo con miles de partidos reales) y la ficha
// del partido. Todo se aprende SOLO de partidos ya jugados; nada se inventa.
//
// 1) Elo por liga (continuo entre temporadas, vuelve un 20 % a la media en cada temporada nueva; ascendidos
//    entran por debajo de la media). Ventaja de local 60. K=20 con multiplicador por diferencia de goles.
//    La diferencia de Elo se traduce a goles de ventaja con una recta que se ajusta sola (solo con el pasado).
// 2) Poisson con memoria: ataque y defensa de cada equipo con pesos que se van olvidando (vida media 240 días),
//    encogidos hacia la media de la liga (K=4 partidos de previa) y con ventaja de local de la propia liga.
// 3) Mezcla: los goles totales salen del Poisson; la ventaja de uno sobre otro es mitad Poisson, mitad Elo.
//    Corrección de Dixon-Coles (rho −0.08) para marcadores bajos (0-0, 1-1…).
// 4) Incertidumbre: los goles esperados no se conocen exactos (pocos partidos = más duda). Se promedian
//    escenarios (Gauss-Hermite en el Laboratorio; Monte Carlo en la ficha, con rango 10–90 %).
// 5) Confianza: datos de cada equipo + acuerdo entre Elo y Poisson (+ distancia con la casa si hay cuota).
// 6) EV = probabilidad × cuota − 1, solo con una cuota real.
"use strict";

const KM = {
  eloK: 20,
  eloLocal: 60,
  eloRegreso: 0.2,
  eloAscendido: -80,
  vida: 240, // días de vida media de la memoria del Poisson
  previa: 4,
  rho: -0.08,
  mezclaElo: 0.5,
  maxGoles: 10,
};

// ---------- Utilidades ----------
const kmDia = (f) => Date.parse(f + "T12:00:00Z") / 86400000;
function kmPois(l, k) {
  let p = Math.exp(-l);
  for (let i = 1; i <= k; i++) p *= l / i;
  return p;
}
function kmOver(l, linea) {
  let acc = 0;
  for (let k = 0; k <= Math.floor(linea); k++) acc += kmPois(l, k);
  return Math.max(0, Math.min(1, 1 - acc));
}
// Matriz de marcadores con Dixon-Coles, normalizada.
function kmMatriz(lh, la, rho = KM.rho) {
  const N = KM.maxGoles,
    ph = [],
    pa = [],
    m = [];
  for (let i = 0; i <= N; i++) (ph.push(kmPois(lh, i)), pa.push(kmPois(la, i)));
  let tot = 0;
  for (let i = 0; i <= N; i++) {
    const fila = [];
    for (let j = 0; j <= N; j++) {
      let t = 1;
      if (i === 0 && j === 0) t = 1 - lh * la * rho;
      else if (i === 0 && j === 1) t = 1 + lh * rho;
      else if (i === 1 && j === 0) t = 1 + la * rho;
      else if (i === 1 && j === 1) t = 1 - rho;
      const p = Math.max(0, ph[i] * pa[j] * t);
      fila.push(p);
      tot += p;
    }
    m.push(fila);
  }
  for (const fila of m) for (let j = 0; j < fila.length; j++) fila[j] /= tot;
  return m;
}
function kmMercados(m) {
  const r = { 1: 0, X: 0, 2: 0, o05: 0, o15: 0, o25: 0, o35: 0, btts: 0 };
  for (let i = 0; i < m.length; i++)
    for (let j = 0; j < m[i].length; j++) {
      const p = m[i][j];
      if (i > j) r[1] += p;
      else if (i === j) r.X += p;
      else r[2] += p;
      if (i + j > 0) r.o05 += p;
      if (i + j > 1) r.o15 += p;
      if (i + j > 2) r.o25 += p;
      if (i + j > 3) r.o35 += p;
      if (i && j) r.btts += p;
    }
  return r;
}
const KM_CLAVES = ["1", "X", "2", "o05", "o15", "o25", "o35", "btts"];

// ---------- Estado de una liga ----------
function kmNuevo() {
  return {
    elo: new Map(),
    eq: new Map(),
    n: 0,
    dia: null,
    lg: { h: 0, a: 0, w: 0 },
    // Recta Elo → goles de ventaja, con una previa de 0.0035 goles por punto (100 puntos ≈ 0.35 goles).
    reg: { sxy: 0.0035 * 50 * 22500, sxx: 50 * 22500 },
  };
}
// Temporada nueva: el Elo vuelve un poco a la media.
function kmNuevaTemporada(st) {
  if (!st.elo.size) return;
  const media = [...st.elo.values()].reduce((s, x) => s + x, 0) / st.elo.size;
  for (const [k, v] of st.elo) st.elo.set(k, v + (media - v) * KM.eloRegreso);
}
function kmEloDe(st, nombre) {
  if (!st.elo.has(nombre)) {
    const vals = [...st.elo.values()];
    const media = vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : 1500;
    st.elo.set(nombre, vals.length >= 10 ? media + KM.eloAscendido : media);
  }
  return st.elo.get(nombre);
}
function kmEquipoDe(st, nombre) {
  let e = st.eq.get(nombre);
  if (!e) {
    // Un equipo que llega con la liga ya en marcha (ascendido) empieza algo más débil que la media.
    const nuevo = st.n >= 50;
    st.eq.set(
      nombre,
      (e = {
        partidos: 0,
        dia: null,
        w: 0,
        gf: 0,
        gc: 0,
        pa: nuevo ? 0.85 : 1,
        pd: nuevo ? 1.15 : 1,
        cw: 0,
        cf: 0,
        cc: 0,
        tw: 0,
        tf: 0,
        tc: 0,
      }),
    );
  }
  return e;
}
// Olvida un poco según los días pasados desde la última actualización.
function kmOlvidar(e, dia) {
  if (e.dia != null && dia > e.dia) {
    const f = Math.pow(0.5, (dia - e.dia) / KM.vida);
    for (const k of ["w", "gf", "gc", "cw", "cf", "cc", "tw", "tf", "tc"]) e[k] *= f;
  }
  e.dia = dia;
}
function kmOlvidarLiga(st, dia) {
  if (st.dia != null && dia > st.dia) {
    const f = Math.pow(0.5, (dia - st.dia) / KM.vida);
    st.lg.h *= f;
    st.lg.a *= f;
    st.lg.w *= f;
  }
  st.dia = dia;
}

// Goles medios de local y visitante en la liga (con una previa de 2 partidos de 1.5 y 1.2 para no dividir por 0).
function kmMedias(st) {
  return [(st.lg.h + 3) / (st.lg.w + 2), (st.lg.a + 2.4) / (st.lg.w + 2)];
}

// ---------- Pronóstico ----------
// Devuelve null si aún no hay datos suficientes (menos de minPartidos de alguno de los equipos).
function kmPronostico(st, local, visita, fecha, minPartidos = 5) {
  if (st.n < 30) return null;
  const h = st.eq.get(local),
    a = st.eq.get(visita);
  if (!h || !a || h.partidos < minPartidos || a.partidos < minPartidos) return null;
  const dia = kmDia(fecha);
  const fd = (e) => (e.dia != null && dia > e.dia ? Math.pow(0.5, (dia - e.dia) / KM.vida) : 1);
  const fh = fd(h),
    fa = fd(a),
    fl = st.dia != null && dia > st.dia ? Math.pow(0.5, (dia - st.dia) / KM.vida) : 1;
  const lw = st.lg.w * fl;
  const [mh, ma] = kmMedias(st),
    m = (mh + ma) / 2;
  const K = KM.previa;
  const fuerza = (x, w, previa) => (x + K * m * previa) / (w + K) / m;
  const hw = h.w * fh,
    aw = a.w * fa;
  const atH = fuerza(h.gf * fh, hw, h.pa),
    deH = fuerza(h.gc * fh, hw, h.pd),
    atA = fuerza(a.gf * fa, aw, a.pa),
    deA = fuerza(a.gc * fa, aw, a.pd);
  const lhP = mh * atH * deA,
    laP = ma * atA * deH;
  // Elo → goles de ventaja.
  const rh = kmEloDe(st, local),
    ra = kmEloDe(st, visita),
    dr = rh + KM.eloLocal - ra,
    c = st.reg.sxy / st.reg.sxx,
    supElo = c * dr;
  const T = lhP + laP,
    sup = KM.mezclaElo * supElo + (1 - KM.mezclaElo) * (lhP - laP);
  const lh = Math.max(0.12, (T + sup) / 2),
    la = Math.max(0.12, (T - sup) / 2);
  // Duda sobre los goles esperados: menos partidos (con peso) = más duda.
  const sh = Math.sqrt(1 / (1.4 * (hw + K)) + 1 / (1.4 * (aw + K))),
    sa = sh;
  const r = {
    lh,
    la,
    sh,
    sa,
    elo: { local: rh, visita: ra, dif: dr, pLocal: 1 / (1 + Math.pow(10, -dr / 400)) },
    poisson: { lh: lhP, la: laP },
    datos: { local: hw, visita: aw, partidosLocal: h.partidos, partidosVisita: a.partidos },
    ligaPeso: lw,
  };
  // Córners y tarjetas (si el archivo los trae): promedio de lo que hace cada uno y lo que le hacen al rival.
  if (h.cw >= 3 && a.cw >= 3) r.lc = (h.cf / h.cw + a.cc / a.cw) / 2 + (a.cf / a.cw + h.cc / h.cw) / 2;
  if (h.tw >= 3 && a.tw >= 3) r.lt = (h.tf / h.tw + a.tc / a.tw) / 2 + (a.tf / a.tw + h.tc / h.tw) / 2;
  return r;
}

// Promedio sobre la duda de los goles esperados.
// metodo "gh": 5×5 puntos de Gauss-Hermite (rápido y siempre igual: Laboratorio).
// metodo "mc": Monte Carlo con n escenarios y semilla fija (ficha: da también el rango 10–90 %).
const KM_GH = [
  [-2.856970013872806, 0.011257411327720691],
  [-1.355626179974266, 0.22207592200561266],
  [0, 0.5333333333333333],
  [1.355626179974266, 0.22207592200561266],
  [2.856970013872806, 0.011257411327720691],
];
function kmProbabilidades(pr, { metodo = "gh", n = 4000, semilla = 12345 } = {}) {
  const acum = Object.fromEntries(KM_CLAVES.map((k) => [k, 0])),
    muestras = metodo === "mc" ? Object.fromEntries(KM_CLAVES.map((k) => [k, []])) : null;
  const ajuste = (l, s, z) => l * Math.exp(s * z - (s * s) / 2);
  let pesoTotal = 0;
  const sumar = (lh, la, w) => {
    const mk = kmMercados(kmMatriz(lh, la));
    for (const k of KM_CLAVES) {
      acum[k] += mk[k] * w;
      muestras?.[k].push(mk[k]);
    }
    pesoTotal += w;
  };
  if (metodo === "mc") {
    let s = semilla >>> 0 || 1;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const normal = () => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
    for (let i = 0; i < n; i++) sumar(ajuste(pr.lh, pr.sh, normal()), ajuste(pr.la, pr.sa, normal()), 1);
  } else
    for (const [zh, wh] of KM_GH)
      for (const [za, wa] of KM_GH) sumar(ajuste(pr.lh, pr.sh, zh), ajuste(pr.la, pr.sa, za), wh * wa);
  const r = {};
  for (const k of KM_CLAVES) r[k] = acum[k] / pesoTotal;
  if (muestras) {
    r.rango = {};
    for (const k of KM_CLAVES) {
      const v = muestras[k].sort((x, y) => x - y);
      r.rango[k] = [v[Math.floor(v.length * 0.1)], v[Math.floor(v.length * 0.9)]];
    }
  }
  return r;
}
// Marcadores más probables (sin la duda: son los del escenario central).
function kmMarcadores(pr, top = 5) {
  const m = kmMatriz(pr.lh, pr.la),
    out = [];
  for (let i = 0; i < m.length; i++)
    for (let j = 0; j < m[i].length; j++) out.push({ g: [i, j], p: m[i][j] });
  return out.sort((x, y) => y.p - x.p).slice(0, top);
}

// ---------- Aprender de un partido jugado ----------
function kmAprender(st, p) {
  const dia = kmDia(p.f),
    [gh, ga] = p.g;
  // Elo (antes de mover nada, para ajustar la recta con lo que el Elo sabía).
  const rh = kmEloDe(st, p.h),
    ra = kmEloDe(st, p.a),
    dr = rh + KM.eloLocal - ra,
    we = 1 / (1 + Math.pow(10, -dr / 400)),
    res = gh > ga ? 1 : gh === ga ? 0.5 : 0,
    d = Math.abs(gh - ga),
    g = d <= 1 ? 1 : d === 2 ? 1.5 : (11 + d) / 8,
    cambio = KM.eloK * g * (res - we);
  st.reg.sxy += dr * (gh - ga);
  st.reg.sxx += dr * dr;
  st.elo.set(p.h, rh + cambio);
  st.elo.set(p.a, ra - cambio);
  // Poisson con memoria.
  kmOlvidarLiga(st, dia);
  st.lg.h += gh;
  st.lg.a += ga;
  st.lg.w += 1;
  st.n++;
  const h = kmEquipoDe(st, p.h),
    a = kmEquipoDe(st, p.a);
  kmOlvidar(h, dia);
  kmOlvidar(a, dia);
  // Los goles se miden contra la media de la liga según dónde jugó (local marca más).
  const [mh, ma] = kmMedias(st),
    m = (mh + ma) / 2;
  (h.partidos++, a.partidos++);
  (h.w++, a.w++);
  h.gf += (gh * m) / mh;
  h.gc += (ga * m) / ma;
  a.gf += (ga * m) / ma;
  a.gc += (gh * m) / mh;
  if (p.c) {
    (h.cw++, a.cw++);
    h.cf += p.c[0];
    h.cc += p.c[1];
    a.cf += p.c[1];
    a.cc += p.c[0];
  }
  if (p.y) {
    const th = p.y[0] + (p.r?.[0] || 0),
      ta = p.y[1] + (p.r?.[1] || 0);
    (h.tw++, a.tw++);
    h.tf += th;
    h.tc += ta;
    a.tf += ta;
    a.tc += th;
  }
}

// ---------- Confianza y valor ----------
// nivel: "alta" | "media" | "baja", con los motivos en palabras.
function kmConfianza(pr, probs, probCasa = null) {
  const motivos = [];
  let puntos = 0;
  const minDatos = Math.min(pr.datos.local, pr.datos.visita);
  if (minDatos >= 15) ((puntos += 2), motivos.push("muchos partidos recientes de los dos"));
  else if (minDatos >= 8) ((puntos += 1), motivos.push("datos suficientes de los dos"));
  else motivos.push("pocos partidos recientes de alguno");
  // Acuerdo entre Elo (prob. de ganar «a la Elo») y el Poisson.
  const pPois = kmMercados(kmMatriz(pr.poisson.lh, pr.poisson.la)),
    poisLocal = pPois[1] + pPois.X / 2,
    dif = Math.abs(poisLocal - pr.elo.pLocal);
  if (dif < 0.06) ((puntos += 1), motivos.push("Elo y Poisson coinciden"));
  else if (dif > 0.15) ((puntos -= 1), motivos.push("Elo y Poisson no coinciden"));
  if (probCasa != null && probs != null) {
    const d = Math.abs(probs - probCasa);
    if (d > 0.15)
      ((puntos -= 1), motivos.push("muy lejos de lo que dice la casa (puede faltar información)"));
  }
  return { nivel: puntos >= 3 ? "alta" : puntos >= 1 ? "media" : "baja", puntos, motivos };
}
function kmEV(prob, cuota) {
  const c = Number(cuota);
  return prob == null || !(c > 1) ? null : prob * c - 1;
}
// Probabilidad de la casa sin su margen (cuotas de todas las salidas del mercado).
function kmSinMargen(cuotas, i) {
  if (!cuotas || cuotas.some((c) => !(c > 1))) return null;
  const inv = cuotas.map((c) => 1 / c),
    s = inv.reduce((x, y) => x + y, 0);
  return inv[i] / s;
}
