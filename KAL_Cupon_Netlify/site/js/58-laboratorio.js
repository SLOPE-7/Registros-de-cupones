// V68 · Fase B · 🧪 Laboratorio: históricos reales y simulador de estrategias.
// - Datos: /api/historico (football-data.co.uk, gratis). Se guardan en el teléfono (Cache Storage
//   "kal-historico") para usarlos sin conexión y no volver a pedirlos.
// - Simulador cronológico SIN trampas: para cada fecha el modelo solo usa partidos jugados ANTES de esa fecha
//   (misma temporada). Primero se evalúa la fecha completa y después se aprende de ella.
// - Cuotas: reales (promedio de casas o cierre) cuando el archivo las trae; 1X/X2 derivadas de la 1X2;
//   en mercados sin cuota en la fuente se usa una «cuota supuesta» que el usuario elige y se avisa siempre.
// - Nada de esto toca tus cupones ni tus registros.
"use strict";

if (typeof MORE_VIEWS !== "undefined" && !MORE_VIEWS.includes("lab")) MORE_VIEWS.push("lab");
if (typeof VIEW_TITLES !== "undefined") VIEW_TITLES.lab = "Laboratorio";
if (typeof VIEW_RENDER !== "undefined") VIEW_RENDER.lab = () => renderLab();

// ---------- Mercados ----------
// odd: de dónde sale la cuota. real = viene en el archivo; der = derivada de la 1X2; sup = supuesta.
const LAB_MERCADOS = [
  { id: "o25", nombre: "Más de 2.5 goles", odd: "real" },
  { id: "u25", nombre: "Menos de 2.5 goles", odd: "real" },
  { id: "o15", nombre: "Más de 1.5 goles", odd: "sup" },
  { id: "o35", nombre: "Más de 3.5 goles", odd: "sup" },
  { id: "btts", nombre: "Ambos marcan: Sí", odd: "sup" },
  { id: "nobtts", nombre: "Ambos marcan: No", odd: "sup" },
  { id: "1", nombre: "Gana local (1)", odd: "real" },
  { id: "X", nombre: "Empate (X)", odd: "real" },
  { id: "2", nombre: "Gana visitante (2)", odd: "real" },
  { id: "1X", nombre: "Doble oportunidad 1X", odd: "der" },
  { id: "X2", nombre: "Doble oportunidad X2", odd: "der" },
  { id: "fav", nombre: "Gana el favorito (según cuota)", odd: "real" },
  { id: "cor", nombre: "Córners: más de…", odd: "sup", lineas: [7.5, 8.5, 9.5, 10.5, 11.5], stat: "c" },
  { id: "tar", nombre: "Tarjetas: más de…", odd: "sup", lineas: [2.5, 3.5, 4.5, 5.5], stat: "y" },
];
const LAB_MERCADO = Object.fromEntries(LAB_MERCADOS.map((m) => [m.id, m]));
const LAB_DEF = {
  ligas: ["SP1", "E0"],
  temporadas: 2,
  mercado: "o25",
  linea: 9.5,
  cuotaModo: "previa",
  cuotaSupuesta: 1.8,
  probMin: 0,
  valor: false,
  cuotaMin: 1.01,
  cuotaMax: 10,
  favorito: "todos",
  minPartidos: 5,
  modelo: "kal",
};
function labCfg() {
  let c = {};
  try {
    c = JSON.parse(localStorage.getItem("kal_lab_cfg") || "{}") || {};
  } catch {}
  return { ...LAB_DEF, ...c };
}
function labGuardarCfg(c) {
  try {
    localStorage.setItem("kal_lab_cfg", JSON.stringify(c));
  } catch {}
}

// ---------- Modelo (Poisson con encogimiento hacia la media de la liga) ----------
function labPois(l, k) {
  let p = Math.exp(-l);
  for (let i = 1; i <= k; i++) p *= l / i;
  return p;
}
// Probabilidad de que una Poisson(l) supere la línea (x.5).
function labOver(l, linea) {
  let acc = 0;
  for (let k = 0; k <= Math.floor(linea); k++) acc += labPois(l, k);
  return Math.max(0, Math.min(1, 1 - acc));
}
function labProbs(lh, la) {
  const N = 10,
    ph = [],
    pa = [];
  for (let i = 0; i <= N; i++) (ph.push(labPois(lh, i)), pa.push(labPois(la, i)));
  let p1 = 0,
    px = 0,
    p2 = 0,
    o15 = 0,
    o25 = 0,
    o35 = 0,
    btts = 0,
    tot = 0;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const p = ph[i] * pa[j];
      tot += p;
      if (i > j) p1 += p;
      else if (i === j) px += p;
      else p2 += p;
      if (i + j > 1) o15 += p;
      if (i + j > 2) o25 += p;
      if (i + j > 3) o35 += p;
      if (i && j) btts += p;
    }
  const n = (v) => v / tot;
  return { 1: n(p1), X: n(px), 2: n(p2), o15: n(o15), o25: n(o25), o35: n(o35), btts: n(btts) };
}
// Acumulador de una temporada: solo con partidos YA jugados.
function labNuevaTabla() {
  return { n: 0, gh: 0, ga: 0, eq: new Map() };
}
function labEquipo(t, nombre) {
  let e = t.eq.get(nombre);
  if (!e) t.eq.set(nombre, (e = { n: 0, gf: 0, gc: 0, cn: 0, cf: 0, cc: 0, tn: 0, tf: 0, tc: 0 }));
  return e;
}
function labAprender(t, p) {
  t.n++;
  t.gh += p.g[0];
  t.ga += p.g[1];
  const h = labEquipo(t, p.h),
    a = labEquipo(t, p.a);
  (h.n++, a.n++);
  ((h.gf += p.g[0]), (h.gc += p.g[1]));
  ((a.gf += p.g[1]), (a.gc += p.g[0]));
  if (p.c) (h.cn++, a.cn++, (h.cf += p.c[0]), (h.cc += p.c[1]), (a.cf += p.c[1]), (a.cc += p.c[0]));
  if (p.y) {
    const th = p.y[0] + (p.r?.[0] || 0),
      ta = p.y[1] + (p.r?.[1] || 0);
    (h.tn++, a.tn++, (h.tf += th), (h.tc += ta), (a.tf += ta), (a.tc += th));
  }
}
// Pronóstico de un partido con lo aprendido hasta ahora (o null si aún no hay suficientes datos).
function labPronostico(t, p, minPartidos = 5, K = 4) {
  if (t.n < 20) return null;
  const h = t.eq.get(p.h),
    a = t.eq.get(p.a);
  if (!h || !a || h.n < minPartidos || a.n < minPartidos) return null;
  const mh = t.gh / t.n,
    ma = t.ga / t.n,
    m = (mh + ma) / 2;
  const fuerza = (x, n) => (x + K * m) / (n + K) / m;
  const lh = mh * fuerza(h.gf, h.n) * fuerza(a.gc, a.n),
    la = ma * fuerza(a.gf, a.n) * fuerza(h.gc, h.n);
  const r = { lh, la, ...labProbs(lh, la) };
  if (h.cn >= minPartidos && a.cn >= minPartidos)
    r.lc = (h.cf / h.cn + a.cc / a.cn) / 2 + (a.cf / a.cn + h.cc / h.cn) / 2;
  if (h.tn >= minPartidos && a.tn >= minPartidos)
    r.lt = (h.tf / h.tn + a.tc / a.tn) / 2 + (a.tf / a.tn + h.tc / h.tn) / 2;
  return r;
}

// ---------- Evaluación de un mercado en un partido ----------
// Devuelve { gana, prob, cuota, origen } o null si el mercado no se puede evaluar en ese partido.
function labEvaluar(p, pr, cfg) {
  const id = cfg.mercado,
    [gh, ga] = p.g,
    k = p.k || {};
  const x12 = cfg.cuotaModo === "cierre" ? k.xc || k.x : k.x || k.xc;
  const ou = cfg.cuotaModo === "cierre" ? k.ouc || k.ou : k.ou || k.ouc;
  const sup = Number(cfg.cuotaSupuesta) || 1.8;
  let gana,
    prob,
    cuota,
    origen,
    pm = null;
  switch (id) {
    case "o25":
    case "u25":
      gana = id === "o25" ? gh + ga > 2 : gh + ga < 3;
      prob = id === "o25" ? pr.o25 : 1 - pr.o25;
      if (!ou) return null;
      cuota = id === "o25" ? ou[0] : ou[1];
      pm = kmSinMargen(ou, id === "o25" ? 0 : 1);
      origen = "real";
      break;
    case "o15":
    case "o35":
      gana = gh + ga > (id === "o15" ? 1 : 3);
      prob = pr[id];
      ((cuota = sup), (origen = "sup"));
      break;
    case "btts":
    case "nobtts":
      gana = id === "btts" ? gh > 0 && ga > 0 : !(gh > 0 && ga > 0);
      prob = id === "btts" ? pr.btts : 1 - pr.btts;
      ((cuota = sup), (origen = "sup"));
      break;
    case "1":
    case "X":
    case "2":
      gana = id === "1" ? gh > ga : id === "2" ? gh < ga : gh === ga;
      prob = pr[id];
      if (!x12) return null;
      cuota = x12[id === "1" ? 0 : id === "X" ? 1 : 2];
      pm = kmSinMargen(x12, id === "1" ? 0 : id === "X" ? 1 : 2);
      origen = "real";
      break;
    case "1X":
    case "X2":
      gana = id === "1X" ? gh >= ga : gh <= ga;
      prob = id === "1X" ? pr[1] + pr.X : pr[2] + pr.X;
      if (!x12) return null;
      cuota = 1 / (1 / x12[1] + 1 / x12[id === "1X" ? 0 : 2]);
      pm = kmSinMargen(x12, 1) + kmSinMargen(x12, id === "1X" ? 0 : 2);
      origen = "der";
      break;
    case "fav": {
      if (!x12 || x12[0] === x12[2]) return null;
      const local = x12[0] < x12[2];
      if (cfg.favorito === "local" && !local) return null;
      if (cfg.favorito === "visitante" && local) return null;
      gana = local ? gh > ga : ga > gh;
      prob = local ? pr[1] : pr[2];
      cuota = local ? x12[0] : x12[2];
      pm = kmSinMargen(x12, local ? 0 : 2);
      origen = "real";
      break;
    }
    case "cor": {
      if (!p.c || pr.lc == null) return null;
      const L = Number(cfg.linea);
      gana = p.c[0] + p.c[1] > L;
      prob = labOver(pr.lc, L);
      ((cuota = sup), (origen = "sup"));
      break;
    }
    case "tar": {
      if (!p.y || pr.lt == null) return null;
      const L = Number(cfg.linea);
      gana = p.y[0] + p.y[1] + (p.r ? p.r[0] + p.r[1] : 0) > L;
      prob = labOver(pr.lt, L);
      ((cuota = sup), (origen = "sup"));
      break;
    }
    default:
      return null;
  }
  return { gana, prob, cuota: Math.round(cuota * 1000) / 1000, origen, pm };
}
// Filtros del usuario (solo se aplican a la estrategia; la «base» es el mismo mercado sin filtros).
function labPasa(e, cfg) {
  if (cfg.probMin > 0 && e.prob * 100 < cfg.probMin) return false;
  if (cfg.valor && e.prob * e.cuota <= 1) return false;
  if (e.cuota < (Number(cfg.cuotaMin) || 1) || e.cuota > (Number(cfg.cuotaMax) || 1000)) return false;
  return true;
}

// ---------- Simulación ----------
// conjuntos: [{ liga, nombre, temporada, partidos }]. Cada conjunto es una temporada (el modelo se reinicia).
function labSimular(conjuntos, cfg) {
  const apuestas = [],
    base = [];
  const kal = cfg.modelo !== "simple";
  // KAL: una «historia» por liga con sus temporadas en orden (el Elo y la memoria siguen de una a otra).
  // Simple (V68): cada temporada desde cero.
  const grupos = new Map();
  for (const cj of conjuntos) {
    const k = kal ? cj.liga : cj.liga + "|" + cj.temporada;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(cj);
  }
  for (const lista of grupos.values()) {
    lista.sort((a, b) => (a.orden || 0) - (b.orden || 0));
    const st = kal ? kmNuevo() : null;
    for (const cj of lista) {
      if (kal) kmNuevaTemporada(st);
      const t = kal ? null : labNuevaTabla(),
        ps = [...cj.partidos].sort((a, b) => a.f.localeCompare(b.f));
      for (let i = 0; i < ps.length; ) {
        let j = i;
        while (j < ps.length && ps[j].f === ps[i].f) j++;
        const dia = ps.slice(i, j);
        if (!cj.calentamiento)
          for (const p of dia) {
            let pr;
            if (kal) {
              const k = kmPronostico(st, p.h, p.a, p.f, cfg.minPartidos);
              pr = k && { ...kmProbabilidades(k), lc: k.lc, lt: k.lt };
            } else pr = labPronostico(t, p, cfg.minPartidos);
            if (!pr) continue;
            const e = labEvaluar(p, pr, cfg);
            if (!e) continue;
            const reg = {
              ...e,
              f: p.f,
              h: p.h,
              a: p.a,
              g: p.g,
              liga: cj.liga,
              nombreLiga: cj.nombre,
              temp: cj.temporada,
            };
            base.push(reg);
            if (labPasa(e, cfg)) apuestas.push(reg);
          }
        for (const p of dia) kal ? kmAprender(st, p) : labAprender(t, p);
        i = j;
      }
    }
  }
  const orden = (a, b) => a.f.localeCompare(b.f);
  (apuestas.sort(orden), base.sort(orden));
  return { ...labResumen(apuestas), base: labResumen(base), apuestas, frenteCasa: labFrenteCasa(base) };
}
// Precisión del modelo frente a la casa (sin su margen) en los MISMOS partidos con cuota real.
function labFrenteCasa(lista) {
  const l = lista.filter((x) => x.pm != null);
  if (l.length < 30) return null;
  let bm = 0,
    bc = 0;
  for (const x of l) {
    const y = x.gana ? 1 : 0;
    bm += (x.prob - y) ** 2;
    bc += (x.pm - y) ** 2;
  }
  return { n: l.length, modelo: bm / l.length, casa: bc / l.length, skill: 1 - bm / bc };
}
function labResumen(lista) {
  let ganancia = 0,
    pico = 0,
    caida = 0,
    racha = 0,
    peorRacha = 0,
    ganadas = 0,
    sumaCuota = 0,
    sumaProb = 0,
    brier = 0;
  const curva = [0],
    origenes = new Set();
  for (const x of lista) {
    ganancia += x.gana ? x.cuota - 1 : -1;
    curva.push(Math.round(ganancia * 100) / 100);
    pico = Math.max(pico, ganancia);
    caida = Math.max(caida, pico - ganancia);
    if (x.gana) (ganadas++, (racha = 0));
    else peorRacha = Math.max(peorRacha, ++racha);
    sumaCuota += x.cuota;
    sumaProb += x.prob;
    brier += (x.prob - (x.gana ? 1 : 0)) ** 2;
    origenes.add(x.origen);
  }
  const n = lista.length;
  return {
    n,
    ganadas,
    perdidas: n - ganadas,
    acierto: n ? ganadas / n : null,
    ganancia: Math.round(ganancia * 100) / 100,
    roi: n ? ganancia / n : null,
    cuotaMedia: n ? sumaCuota / n : null,
    probMedia: n ? sumaProb / n : null,
    brier: n ? brier / n : null,
    peorRacha,
    caidaMax: Math.round(caida * 100) / 100,
    curva,
    origenes: [...origenes],
  };
}
function labAgrupar(lista, clave) {
  const m = new Map();
  for (const x of lista) {
    const k = clave(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return [...m.entries()].map(([k, l]) => ({ k, ...labResumen(l) }));
}

// ---------- Datos (servidor + caché del teléfono) ----------
let labCatalogo = null;
const LAB_CACHE = "kal-historico";
async function labJson(url, vigenciaMs) {
  let cache = null,
    viejo = null;
  try {
    cache = await caches.open(LAB_CACHE);
    const r = await cache.match(url);
    if (r) {
      viejo = await r.json();
      if (Date.now() - (viejo.__guardado || 0) < vigenciaMs) return viejo;
    }
  } catch {}
  try {
    const r = await fetch(url);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Error " + r.status);
    j.__guardado = Date.now();
    try {
      await cache?.put(
        url,
        new Response(JSON.stringify(j), { headers: { "content-type": "application/json" } }),
      );
    } catch {}
    return j;
  } catch (e) {
    if (viejo) return { ...viejo, __sinConexion: true };
    throw e;
  }
}
async function labCargarCatalogo() {
  if (labCatalogo) return labCatalogo;
  labCatalogo = await labJson("/api/historico?ligas=1", 7 * 86400000);
  return labCatalogo;
}
// Descarga (o lee del teléfono) lo necesario para las ligas y temporadas elegidas, una cosa a la vez.
async function labDescargar(cfg, avance) {
  const cat = await labCargarCatalogo();
  const extra = cfg.modelo !== "simple" ? 1 : 0,
    temps = (cat.temporadas || []).slice(0, cfg.temporadas + extra),
    calentar = extra && temps.length > cfg.temporadas ? temps.at(-1) : null,
    actual = cat.temporadaActual;
  const tareas = [];
  for (const code of cfg.ligas) {
    const l = cat.ligas.find((x) => x.code === code);
    if (!l) continue;
    if (l.tipo === "principal")
      for (const t of temps)
        tareas.push({
          l,
          url: `/api/historico?liga=${code}&temporada=${t}`,
          vig: t === actual ? 12 * 3600000 : 30 * 86400000,
        });
    else
      tareas.push({
        l,
        url: `/api/historico?liga=${code}&temporadas=${cfg.temporadas + extra}`,
        vig: 12 * 3600000,
      });
  }
  const conjuntos = [],
    avisos = [];
  let sinConexion = false;
  for (let i = 0; i < tareas.length; i++) {
    const { l, url, vig } = tareas[i];
    avance?.(i, tareas.length, l);
    try {
      const j = await labJson(url, vig);
      if (j.__sinConexion) sinConexion = true;
      if (l.tipo === "principal")
        conjuntos.push({
          liga: l.code,
          nombre: l.nombre,
          temporada: labTempTexto(j.temporada),
          orden: Number(String(j.temporada || "").slice(0, 2)) || 0,
          calentamiento: j.temporada === calentar,
          partidos: j.partidos || [],
        });
      else {
        const porT = new Map();
        for (const p of j.partidos || []) {
          const t = String(p.t || p.f.slice(0, 4));
          if (!porT.has(t)) porT.set(t, []);
          porT.get(t).push(p);
        }
        const orden = (t) => Number(String(t).match(/\d{4}/)?.[0]) || 0,
          lista = [...porT.keys()].sort((a, b) => orden(a) - orden(b));
        for (const t of lista)
          conjuntos.push({
            liga: l.code,
            nombre: l.nombre,
            temporada: t,
            orden: orden(t),
            calentamiento: extra && lista.length > cfg.temporadas && t === lista[0],
            partidos: porT.get(t),
          });
      }
    } catch (e) {
      avisos.push(`${l.nombre}: ${e.message}`);
    }
  }
  return { conjuntos, avisos, sinConexion, atribucion: cat.atribucion };
}
const labTempTexto = (t) => (t && /^\d{4}$/.test(t) ? `20${t.slice(0, 2)}/${t.slice(2)}` : t || "");

// ---------- Pantalla ----------
let labResultado = null,
  labCargando = false,
  labMsg = "";
const labPct = (v, d = 1) => (v == null ? "—" : (v * 100).toFixed(d) + " %");
const labU = (v) => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + " u");
function labCurvaSvg(curva) {
  if (curva.length < 2) return "";
  const W = 320,
    H = 110,
    min = Math.min(0, ...curva),
    max = Math.max(0, ...curva),
    rango = max - min || 1;
  const x = (i) => (i / (curva.length - 1)) * W,
    y = (v) => H - 6 - ((v - min) / rango) * (H - 12);
  const pts = curva.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const fin = curva.at(-1);
  return `<svg class="lab-curva ${fin >= 0 ? "is-up" : "is-down"}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución de la ganancia: ${labU(fin)}"><line class="lab-cero" x1="0" x2="${W}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/><polyline points="${pts}"/></svg>`;
}
function labTabla(titulo, filas, porNombre = false) {
  if (filas.length < 2) return "";
  return `<div class="lab-tabla"><h4>${esc(titulo)}</h4><table><thead><tr><th></th><th>Apuestas</th><th>Acierto</th><th>Cuota</th><th>ROI</th></tr></thead><tbody>${filas
    .sort((a, b) => (porNombre ? String(a.k).localeCompare(String(b.k), "es") : b.n - a.n))
    .map(
      (f) =>
        `<tr><td>${esc(f.k)}</td><td>${f.n}</td><td>${labPct(f.acierto, 0)}</td><td>${f.cuotaMedia?.toFixed(2) ?? "—"}</td><td class="${f.roi > 0 ? "is-good" : f.roi < 0 ? "is-bad" : ""}">${labPct(f.roi)}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;
}
function labResultadoHtml(r, cfg) {
  if (!r) return "";
  if (!r.n)
    return `<div class="lab-vacio">Ninguna apuesta cumple los filtros en ${r.base.n} partidos evaluados. Prueba con filtros más suaves.</div>`;
  const m = LAB_MERCADO[cfg.mercado],
    sup = r.origenes.includes("sup"),
    der = r.origenes.includes("der");
  const kpi = (v, l, cls = "") => `<div class="lab-kpi ${cls}"><strong>${v}</strong><span>${l}</span></div>`;
  const cmp =
    r.base.n && r.base.n !== r.n
      ? `<p class="lab-base">Sin filtros (mismo mercado): ${r.base.n} apuestas · acierto ${labPct(r.base.acierto, 0)} · ROI <b class="${r.base.roi > 0 ? "is-good" : "is-bad"}">${labPct(r.base.roi)}</b>. ${r.roi > r.base.roi ? "✅ Tus filtros mejoran el resultado." : "⚠️ Tus filtros no mejoran el resultado."}</p>`
      : "";
  const calib =
    r.n >= 30
      ? `<p class="lab-calib">El modelo daba en promedio <b>${labPct(r.probMedia, 0)}</b> y se cumplió el <b>${labPct(r.acierto, 0)}</b> (Brier ${r.brier.toFixed(3)}; más bajo es mejor).</p>`
      : `<p class="lab-calib">Muestra pequeña (${r.n}): los porcentajes todavía pueden cambiar mucho.</p>`;
  const fc = r.frenteCasa;
  const casa = fc
    ? `<div class="lab-casa ${fc.skill > 0 ? "mejor" : "peor"}"><b>🧠 Modelo frente a la casa</b> (${fc.n} partidos con cuota real, mismo mercado): Brier del modelo <b>${fc.modelo.toFixed(4)}</b> · casa sin margen <b>${fc.casa.toFixed(4)}</b> → ${
        fc.skill > 0
          ? `el modelo acierta mejor que la casa (+${(fc.skill * 100).toFixed(1)} %).`
          : `la casa acierta mejor (${(fc.skill * 100).toFixed(1)} %). Es lo normal: la cuota ya refleja lesiones, alineaciones y dinero que el modelo no ve. Usa el modelo como segunda opinión, no como garantía.`
      }</div>`
    : "";
  return `<div class="lab-res">
    <div class="lab-res-head"><h3>${esc(m.nombre)}${m.lineas ? " " + esc(String(cfg.linea)) : ""}</h3><span>${r.apuestas[0].f} → ${r.apuestas.at(-1).f}</span></div>
    ${sup ? `<p class="lab-aviso">⚠️ La fuente no trae cuotas de este mercado: se usa tu <b>cuota supuesta ${Number(cfg.cuotaSupuesta).toFixed(2)}</b>. El ROI es hipotético; el acierto sí es real.</p>` : ""}
    ${der ? `<p class="lab-aviso">ℹ️ Cuota de doble oportunidad derivada de la cuota 1X2 real (incluye el margen de la casa).</p>` : ""}
    <div class="lab-kpis">${kpi(r.n, "apuestas")}${kpi(labPct(r.acierto), "acierto", r.acierto >= 0.5 ? "is-good" : "")}${kpi(labPct(r.roi), "ROI", r.roi > 0 ? "is-good" : "is-bad")}${kpi(labU(r.ganancia), "ganancia (1 u por apuesta)", r.ganancia > 0 ? "is-good" : "is-bad")}${kpi(r.cuotaMedia.toFixed(2), "cuota media")}${kpi(r.peorRacha, "peor racha de fallos")}${kpi("−" + r.caidaMax.toFixed(2) + " u", "caída máxima")}${kpi(`${r.ganadas} / ${r.perdidas}`, "ganadas / perdidas")}</div>
    ${labCurvaSvg(r.curva)}
    ${cmp}${calib}${casa}
    ${labTabla(
      "Por liga",
      labAgrupar(r.apuestas, (x) => x.nombreLiga),
    )}
    ${labTabla(
      "Por temporada",
      labAgrupar(r.apuestas, (x) => x.nombreLiga + " " + x.temp),
      true,
    )}
    <details class="lab-ultimas"><summary>Ver las últimas ${Math.min(30, r.n)} apuestas</summary><ul>${r.apuestas
      .slice(-30)
      .reverse()
      .map(
        (x) =>
          `<li class="${x.gana ? "is-good" : "is-bad"}"><span>${x.f}</span><span>${esc(x.h)} ${x.g[0]}-${x.g[1]} ${esc(x.a)}</span><span>${x.cuota.toFixed(2)} · ${Math.round(x.prob * 100)}%</span></li>`,
      )
      .join("")}</ul></details>
    <p class="lab-nota">Simulación con resultados reales. ${cfg.modelo === "simple" ? "El modelo (Poisson simple por temporada)" : "El modelo KAL (Elo + Poisson con memoria + incertidumbre; la temporada anterior solo sirve para calentarlo)"} solo conoce los partidos jugados antes de cada fecha. Resultados pasados no garantizan resultados futuros.</p>
  </div>`;
}
function renderLab() {
  const v = $("view-lab");
  if (!v) return;
  const cfg = labCfg(),
    cat = labCatalogo;
  const m = LAB_MERCADO[cfg.mercado] || LAB_MERCADOS[0];
  const ligaChip = (l) =>
    `<button type="button" class="lab-chip${cfg.ligas.includes(l.code) ? " on" : ""}" data-lab-liga="${l.code}" aria-pressed="${cfg.ligas.includes(l.code)}">${esc(l.nombre)} <small>${esc(l.pais)}</small></button>`;
  const ligas = cat
    ? `<div class="lab-chips">${cat.ligas
        .filter((l) => l.tipo === "principal")
        .map(ligaChip)
        .join("")}</div>
       <details class="lab-mas"${cat.ligas.some((l) => l.tipo === "extra" && cfg.ligas.includes(l.code)) ? " open" : ""}><summary>Más ligas (solo resultado y cuota 1X2)</summary><div class="lab-chips">${cat.ligas
         .filter((l) => l.tipo === "extra")
         .map(ligaChip)
         .join("")}</div></details>`
    : `<p class="lab-msg">${labMsg || "Cargando ligas…"}</p>`;
  const sel = (id, opts, val) =>
    `<select class="input" id="${id}">${opts.map(([k, t]) => `<option value="${k}"${String(k) === String(val) ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
  v.innerHTML = `<section class="panel lab-panel">
    <div class="ph"><div><h2>🧪 Laboratorio</h2><div class="marketmeta">Prueba una estrategia con miles de partidos reales antes de jugarla.</div></div></div>
    <div class="lab-form">
      <div class="lab-campo"><label>Ligas</label>${ligas}</div>
      <div class="lab-fila">
        <div class="lab-campo"><label for="labTemps">Temporadas</label>${sel(
          "labTemps",
          [
            [1, "Solo la actual"],
            [2, "Últimas 2"],
            [3, "Últimas 3"],
            [5, "Últimas 5"],
          ],
          cfg.temporadas,
        )}</div>
        <div class="lab-campo"><label for="labMercado">Mercado</label>${sel(
          "labMercado",
          LAB_MERCADOS.map((x) => [x.id, x.nombre]),
          m.id,
        )}</div>
        ${
          m.lineas
            ? `<div class="lab-campo"><label for="labLinea">Línea</label>${sel(
                "labLinea",
                m.lineas.map((x) => [x, "Más de " + x]),
                m.lineas.includes(Number(cfg.linea)) ? cfg.linea : (m.lineas[2] ?? m.lineas[0]),
              )}</div>`
            : ""
        }
        ${
          m.odd === "sup"
            ? `<div class="lab-campo"><label for="labSup">Cuota supuesta</label><input class="input" id="labSup" type="number" inputmode="decimal" step="0.01" min="1.01" value="${cfg.cuotaSupuesta}"></div>`
            : `<div class="lab-campo"><label for="labModo">Cuota</label>${sel(
                "labModo",
                [
                  ["previa", "Previa (promedio de casas)"],
                  ["cierre", "Cierre (justo antes de empezar)"],
                ],
                cfg.cuotaModo,
              )}</div>`
        }
        ${
          m.id === "fav"
            ? `<div class="lab-campo"><label for="labFav">Favorito</label>${sel(
                "labFav",
                [
                  ["todos", "Local o visitante"],
                  ["local", "Solo local"],
                  ["visitante", "Solo visitante"],
                ],
                cfg.favorito,
              )}</div>`
            : ""
        }
      </div>
      <div class="lab-fila">
        <div class="lab-campo"><label for="labProb">Prob. del modelo ≥</label><input class="input" id="labProb" type="number" inputmode="numeric" min="0" max="99" step="1" value="${cfg.probMin}"><small>% (0 = sin filtro)</small></div>
        <div class="lab-campo"><label for="labCmin">Cuota entre</label><div class="lab-rango"><input class="input" id="labCmin" type="number" inputmode="decimal" step="0.01" min="1" value="${cfg.cuotaMin}"><span>y</span><input class="input" id="labCmax" type="number" inputmode="decimal" step="0.01" min="1" value="${cfg.cuotaMax}"></div></div>
        <div class="lab-campo"><label for="labModelo">Modelo</label>${sel(
          "labModelo",
          [
            ["kal", "🧠 KAL (Elo + Poisson + incertidumbre)"],
            ["simple", "Poisson simple (V68)"],
          ],
          cfg.modelo,
        )}</div>
        <div class="lab-campo"><label for="labMinP">Mín. partidos por equipo</label><input class="input" id="labMinP" type="number" inputmode="numeric" min="3" max="20" value="${cfg.minPartidos}"></div>
      </div>
      <label class="lab-check"><input type="checkbox" id="labValor"${cfg.valor ? " checked" : ""}> Solo con valor (probabilidad × cuota mayor que 1)</label>
      <button type="button" class="btn gold lab-go" data-lab-run${labCargando ? " disabled" : ""}>${labCargando ? "Simulando…" : "▶ Simular"}</button>
      ${labMsg && cat ? `<p class="lab-msg">${labMsg}</p>` : ""}
    </div>
    <div id="labOut">${labResultadoHtml(labResultado, cfg)}</div>
    <p class="lab-fuente">${esc(cat?.atribucion || "Datos históricos: football-data.co.uk")}</p>
  </section>`;
  if (!cat && !labMsg)
    labCargarCatalogo()
      .then(() => activeView === "lab" && renderLab())
      .catch((e) => {
        labMsg = "No se pudo cargar la lista de ligas: " + esc(e.message) + ". Revisa tu conexión.";
        if (activeView === "lab") renderLab();
      });
}
// Lee el formulario y guarda la configuración.
function labLeerForm() {
  const c = labCfg(),
    val = (id) => $(id)?.value;
  if (val("labTemps")) c.temporadas = Number(val("labTemps"));
  if (val("labMercado")) c.mercado = val("labMercado");
  if (val("labLinea")) c.linea = Number(val("labLinea"));
  if (val("labSup")) c.cuotaSupuesta = Math.max(1.01, Number(val("labSup")) || 1.8);
  if (val("labModo")) c.cuotaModo = val("labModo");
  if (val("labFav")) c.favorito = val("labFav");
  if (val("labProb") != null) c.probMin = Math.max(0, Math.min(99, Number(val("labProb")) || 0));
  if (val("labCmin") != null) c.cuotaMin = Number(val("labCmin")) || 1.01;
  if (val("labCmax") != null) c.cuotaMax = Number(val("labCmax")) || 10;
  if (val("labModelo")) c.modelo = val("labModelo") === "simple" ? "simple" : "kal";
  if (val("labMinP") != null) c.minPartidos = Math.max(3, Math.min(20, Number(val("labMinP")) || 5));
  if ($("labValor")) c.valor = $("labValor").checked;
  const m = LAB_MERCADO[c.mercado];
  if (m?.lineas && !m.lineas.includes(c.linea)) c.linea = m.lineas[2] ?? m.lineas[0];
  labGuardarCfg(c);
  return c;
}
async function labCorrer() {
  const cfg = labLeerForm();
  if (!cfg.ligas.length) return toast("Elige al menos una liga.");
  labCargando = true;
  labMsg = "";
  renderLab();
  try {
    const d = await labDescargar(cfg, (i, n, l) => {
      const b = document.querySelector("[data-lab-run]");
      if (b) b.textContent = `Descargando ${i + 1}/${n} · ${l.nombre}…`;
    });
    labResultado = d.conjuntos.length ? labSimular(d.conjuntos, cfg) : null;
    const total = d.conjuntos.reduce((s, c) => s + c.partidos.length, 0);
    labMsg =
      (total ? `${total.toLocaleString("es")} partidos reales analizados.` : "No llegaron partidos.") +
      (d.sinConexion ? " Sin conexión: se usaron los datos guardados en el teléfono." : "") +
      (d.avisos.length ? " ⚠️ " + esc(d.avisos.join(" · ")) : "");
  } catch (e) {
    labResultado = null;
    labMsg = "No se pudo simular: " + esc(e.message);
  }
  labCargando = false;
  renderLab();
  $("labOut")?.scrollIntoView({ behavior: "smooth", block: "start" });
}
document.addEventListener("click", (e) => {
  const chip = e.target.closest("[data-lab-liga]");
  if (chip) {
    const c = labLeerForm(),
      code = chip.dataset.labLiga;
    c.ligas = c.ligas.includes(code) ? c.ligas.filter((x) => x !== code) : [...c.ligas, code];
    labGuardarCfg(c);
    renderLab();
    return;
  }
  if (e.target.closest("[data-lab-run]")) labCorrer();
});
document.addEventListener("change", (e) => {
  if (e.target.id === "labMercado") {
    labLeerForm();
    renderLab();
  }
});
