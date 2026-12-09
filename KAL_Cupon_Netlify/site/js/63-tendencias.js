// V76 · Fase E · Laboratorio: 📈 Tendencias (rankings de equipos), 🆚 Comparar dos equipos y 🌍 Ligas y árbitros.
// Todo sale de los mismos históricos gratis del simulador (/api/historico, football-data.co.uk), guardados en el
// teléfono (Cache Storage "kal-historico"): funciona sin conexión con lo ya descargado y no pide nada dos veces.
// Solo ligas principales (las extra no traen córners, tarjetas ni remates). Un dato que la liga no trae no se
// muestra (nunca un 0 inventado). La fuente no trae el minuto de los goles ni estadísticas de jugadores de todas
// las ligas: se dice en pantalla. Nada de esto toca tus cupones.
"use strict";

const TD_KEY = "kal_td_cfg";
const TD_PESTANAS = [
  ["sim", "🧪 Simulador"],
  ["ten", "📈 Tendencias"],
  ["cmp", "🆚 Comparar"],
  ["lig", "🌍 Ligas y árbitros"],
];
const TD_MIN = 5; // mínimo de partidos (con el dato) para entrar en un ranking

const tdProm = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
// Un partido visto desde un equipo: [suyo, del rival]. ht = medio tiempo.
function tdVista(p, local) {
  const i = local ? 0 : 1,
    par = (x) => (Array.isArray(x) ? [x[i], x[1 - i]] : null);
  const tar = p.y ? [0, 1].map((k) => (p.y[k] ?? 0) + 2 * (p.r?.[k] ?? 0)) : null;
  return {
    f: p.f,
    local,
    rival: local ? p.a : p.h,
    g: par(p.g),
    ht: par(p.ht),
    s: par(p.s),
    so: par(p.so),
    c: par(p.c),
    t: par(tar),
  };
}
// Métricas por equipo. v(ps) → número o null (si faltan datos). mejor: "alto" o "bajo".
const tdMedia = (ps, fn) => {
  const xs = ps.map(fn).filter((x) => Number.isFinite(x));
  return xs.length >= Math.min(TD_MIN, ps.length) && xs.length ? { v: tdProm(xs), n: xs.length } : null;
};
const tdPct = (ps, fn) => {
  const xs = ps.map(fn).filter((x) => x != null);
  return xs.length ? { v: xs.filter(Boolean).length / xs.length, n: xs.length } : null;
};
const TD_METRICAS = [
  { id: "gf", nombre: "⚽ Ataque: goles a favor por partido", v: (ps) => tdMedia(ps, (p) => p.g[0]) },
  {
    id: "gc",
    nombre: "🛡️ Defensa: goles en contra por partido",
    mejor: "bajo",
    v: (ps) => tdMedia(ps, (p) => p.g[1]),
  },
  {
    id: "ppg",
    nombre: "📈 Forma: puntos por partido",
    v: (ps) => tdMedia(ps, (p) => (p.g[0] > p.g[1] ? 3 : p.g[0] === p.g[1] ? 1 : 0)),
    dec: 2,
  },
  {
    id: "o25",
    nombre: "🔥 Partidos con más de 2.5 goles",
    pct: true,
    v: (ps) => tdPct(ps, (p) => p.g[0] + p.g[1] > 2.5),
  },
  {
    id: "o15",
    nombre: "Partidos con más de 1.5 goles",
    pct: true,
    v: (ps) => tdPct(ps, (p) => p.g[0] + p.g[1] > 1.5),
  },
  { id: "btts", nombre: "🤝 Ambos marcan", pct: true, v: (ps) => tdPct(ps, (p) => p.g[0] > 0 && p.g[1] > 0) },
  { id: "cero", nombre: "🧤 Portería a cero", pct: true, v: (ps) => tdPct(ps, (p) => p.g[1] === 0) },
  {
    id: "g2t",
    nombre: "⏱️ Goles a favor en el 2.º tiempo por partido",
    v: (ps) => tdMedia(ps, (p) => (p.ht ? p.g[0] - p.ht[0] : NaN)),
  },
  {
    id: "gc2t",
    nombre: "⏱️ Goles en contra en el 2.º tiempo por partido",
    mejor: "bajo",
    v: (ps) => tdMedia(ps, (p) => (p.ht ? p.g[1] - p.ht[1] : NaN)),
  },
  {
    id: "cor",
    nombre: "🚩 Córners a favor por partido",
    v: (ps) => tdMedia(ps, (p) => (p.c ? p.c[0] : NaN)),
  },
  {
    id: "corT",
    nombre: "🚩 Córners totales en sus partidos",
    v: (ps) => tdMedia(ps, (p) => (p.c ? p.c[0] + p.c[1] : NaN)),
  },
  {
    id: "tar",
    nombre: "🟨 Tarjetas por partido (roja = 2)",
    v: (ps) => tdMedia(ps, (p) => (p.t ? p.t[0] : NaN)),
  },
  {
    id: "tarT",
    nombre: "🟨 Tarjetas totales en sus partidos",
    v: (ps) => tdMedia(ps, (p) => (p.t ? p.t[0] + p.t[1] : NaN)),
  },
  { id: "rem", nombre: "🎯 Remates por partido", v: (ps) => tdMedia(ps, (p) => (p.s ? p.s[0] : NaN)) },
  {
    id: "rap",
    nombre: "🎯 Remates a puerta por partido",
    v: (ps) => tdMedia(ps, (p) => (p.so ? p.so[0] : NaN)),
  },
];
const TD_METRICA = Object.fromEntries(TD_METRICAS.map((m) => [m.id, m]));
const tdFmt = (m, r) => (r == null ? "—" : m.pct ? Math.round(r.v * 100) + " %" : r.v.toFixed(m.dec || 1));

function tdCfg() {
  let c = {};
  try {
    c = JSON.parse(localStorage.getItem(TD_KEY) || "{}") || {};
  } catch {}
  return {
    pestana: "sim",
    ligas: null,
    temp: 0, // 0 = actual, 1 = anterior
    metrica: "o25",
    sede: "todos",
    periodo: 0, // 0 = toda la temporada; 10 o 5 = últimos N
    todos: false,
    cmp: {},
    ligOrden: "g",
    ...c,
  };
}
function tdGuardar(c) {
  try {
    localStorage.setItem(TD_KEY, JSON.stringify(c));
  } catch {}
}
// Ligas por defecto: las de tus cupones que tienen históricos completos; si no, Premier y LaLiga.
function tdLigasDefecto(cat) {
  const principales = new Set(cat.ligas.filter((l) => l.tipo === "principal").map((l) => l.code));
  const tuyas = new Set();
  (db.coupons || []).forEach((c) =>
    (c.fixtures || []).forEach((f) => {
      const k = typeof kmLigaPorTexto === "function" ? kmLigaPorTexto(f.competition || f.league || "") : null;
      if (k && principales.has(k)) tuyas.add(k);
    }),
  );
  return tuyas.size ? [...tuyas].slice(0, 6) : ["E0", "SP1"];
}

// ---------- Datos ----------
const tdDatos = {}; // "SP1|2627" → { partidos } | { cargando } | { error }
function tdTemporada(cat, i) {
  return cat.temporadas[Math.min(i, cat.temporadas.length - 1)];
}
async function tdAsegurar(codigos, temp) {
  const cat = await labCargarCatalogo();
  let cambio = false;
  for (const code of codigos) {
    const k = code + "|" + temp;
    if (tdDatos[k]?.partidos || tdDatos[k]?.cargando) continue;
    tdDatos[k] = { cargando: true };
    try {
      const j = await labJson(
        `/api/historico?liga=${code}&temporada=${temp}`,
        temp === cat.temporadaActual ? 12 * 3600000 : 30 * 86400000,
      );
      tdDatos[k] = { partidos: j.partidos || [], sinConexion: !!j.__sinConexion };
    } catch (e) {
      tdDatos[k] = { error: e.message };
    }
    cambio = true;
  }
  if (cambio && activeView === "lab") renderLab();
}
// Partidos de cada equipo (con filtro de casa/fuera y de últimos N), de la más reciente a la más vieja.
function tdEquipos(partidos, sede = "todos", periodo = 0) {
  const porEquipo = new Map();
  const add = (eq, v) => {
    if (!porEquipo.has(eq)) porEquipo.set(eq, []);
    porEquipo.get(eq).push(v);
  };
  for (const p of [...partidos].sort((a, b) => b.f.localeCompare(a.f))) {
    if (sede !== "fuera") add(p.h, tdVista(p, true));
    if (sede !== "casa") add(p.a, tdVista(p, false));
  }
  if (periodo) for (const [k, v] of porEquipo) porEquipo.set(k, v.slice(0, periodo));
  return porEquipo;
}
function tdRanking(conjuntos, metrica, sede, periodo) {
  const m = TD_METRICA[metrica] || TD_METRICAS[0];
  const filas = [];
  for (const { code, nombre, partidos } of conjuntos)
    for (const [eq, ps] of tdEquipos(partidos, sede, periodo)) {
      if (ps.length < Math.min(TD_MIN, periodo || TD_MIN)) continue;
      const r = m.v(ps);
      if (r) filas.push({ eq, liga: nombre, code, pj: ps.length, r });
    }
  filas.sort((a, b) => (m.mejor === "bajo" ? a.r.v - b.r.v : b.r.v - a.r.v) || a.eq.localeCompare(b.eq));
  return { m, filas };
}
function tdLigaResumen(partidos) {
  const n = partidos.length;
  if (!n) return null;
  const con = (campo) => partidos.filter((p) => Array.isArray(p[campo]));
  const prom = (ps, fn) => (ps.length >= 20 ? tdProm(ps.map(fn)) : null);
  return {
    n,
    g: tdProm(partidos.map((p) => p.g[0] + p.g[1])),
    o25: partidos.filter((p) => p.g[0] + p.g[1] > 2.5).length / n,
    btts: partidos.filter((p) => p.g[0] > 0 && p.g[1] > 0).length / n,
    loc: partidos.filter((p) => p.g[0] > p.g[1]).length / n,
    emp: partidos.filter((p) => p.g[0] === p.g[1]).length / n,
    c: prom(con("c"), (p) => p.c[0] + p.c[1]),
    t: prom(con("y"), (p) => p.y[0] + p.y[1] + 2 * ((p.r?.[0] || 0) + (p.r?.[1] || 0))),
    so: prom(con("so"), (p) => p.so[0] + p.so[1]),
  };
}
function tdArbitros(conjuntos) {
  const m = new Map();
  for (const { nombre, partidos } of conjuntos)
    for (const p of partidos) {
      if (!p.ref || !p.y) continue;
      const k = p.ref.trim() + "|" + nombre;
      if (!m.has(k)) m.set(k, { ref: p.ref.trim(), liga: nombre, n: 0, t: 0, r: 0 });
      const a = m.get(k);
      a.n++;
      a.t += p.y[0] + p.y[1] + 2 * ((p.r?.[0] || 0) + (p.r?.[1] || 0));
      a.r += (p.r?.[0] || 0) + (p.r?.[1] || 0);
    }
  return [...m.values()]
    .filter((a) => a.n >= TD_MIN)
    .map((a) => ({ ...a, prom: a.t / a.n }))
    .sort((a, b) => b.prom - a.prom);
}

// ---------- Pantallas ----------
function tdPestanasHtml(c) {
  return `<div class="td-pestanas" role="tablist">${TD_PESTANAS.map(
    ([k, t]) =>
      `<button type="button" role="tab" class="td-pest${c.pestana === k ? " on" : ""}" data-td-pest="${k}" aria-selected="${c.pestana === k}">${t}</button>`,
  ).join("")}</div>`;
}
const tdSel = (id, opts, val) =>
  `<select class="input" id="${id}">${opts
    .map(
      ([k, t]) =>
        `<option value="${esc(String(k))}"${String(k) === String(val) ? " selected" : ""}>${esc(t)}</option>`,
    )
    .join("")}</select>`;
function tdLigasChips(cat, sel) {
  return `<div class="lab-chips">${cat.ligas
    .filter((l) => l.tipo === "principal")
    .map(
      (l) =>
        `<button type="button" class="lab-chip${sel.includes(l.code) ? " on" : ""}" data-td-liga="${l.code}" aria-pressed="${sel.includes(l.code)}">${esc(l.nombre)} <small>${esc(l.pais)}</small></button>`,
    )
    .join("")}</div>`;
}
// Estado de la carga de las ligas elegidas: { listos: [{code, nombre, partidos}], faltan, errores }.
function tdEstado(cat, codigos, temp) {
  const listos = [],
    errores = [];
  let faltan = 0;
  for (const code of codigos) {
    const d = tdDatos[code + "|" + temp],
      l = cat.ligas.find((x) => x.code === code);
    if (d?.partidos)
      listos.push({ code, nombre: l ? l.nombre : code, partidos: d.partidos, sinConexion: d.sinConexion });
    else if (d?.error) errores.push((l ? l.nombre : code) + ": " + d.error);
    else faltan++;
  }
  if (faltan) setTimeout(() => tdAsegurar(codigos, temp));
  const msg =
    (faltan ? `<p class="lab-msg"><span class="spinner"></span> Descargando ${faltan} liga(s)…</p>` : "") +
    (errores.length ? `<p class="lab-msg">No se pudo cargar: ${esc(errores.join(" · "))}</p>` : "") +
    (listos.some((x) => x.sinConexion)
      ? '<p class="lab-msg">Sin conexión: datos guardados en el teléfono.</p>'
      : "");
  return { listos, faltan, msg };
}
const tdBarra = (v, max) =>
  `<i class="td-barra"><i style="width:${max > 0 ? Math.max(2, Math.round((v / max) * 100)) : 0}%"></i></i>`;

function tdTendenciasHtml(c, cat) {
  const temp = tdTemporada(cat, c.temp);
  const { listos, msg } = tdEstado(cat, c.ligas, temp);
  const { m, filas } = tdRanking(listos, c.metrica, c.sede, Number(c.periodo) || 0);
  const max = Math.max(...filas.map((f) => f.r.v), 0);
  const ver = c.todos ? filas : filas.slice(0, 20);
  const tabla = filas.length
    ? `<table class="td-tabla"><thead><tr><th>#</th><th>Equipo</th><th>PJ</th><th>${esc(m.pct ? "%" : "Prom.")}</th></tr></thead><tbody>${ver
        .map(
          (f, i) =>
            `<tr><td>${i + 1}</td><td><b>${esc(f.eq)}</b>${listos.length > 1 ? `<small>${esc(f.liga)}</small>` : ""}</td><td>${f.pj}</td><td class="td-v">${tdFmt(m, f.r)}${tdBarra(f.r.v, max)}</td></tr>`,
        )
        .join("")}</tbody></table>${
        filas.length > 20
          ? `<button type="button" class="btn sm" data-td-todos>${c.todos ? "Ver solo los 20 primeros" : `Ver los ${filas.length}`}</button>`
          : ""
      }`
    : listos.length
      ? '<p class="lab-msg">No hay datos de esta estadística en las ligas elegidas (la fuente no la trae o hay pocos partidos).</p>'
      : "";
  return `<div class="lab-form">
    <div class="lab-campo"><label>Ligas</label>${tdLigasChips(cat, c.ligas)}</div>
    <div class="lab-fila">
      <div class="lab-campo"><label for="tdMetrica">Estadística</label>${tdSel(
        "tdMetrica",
        TD_METRICAS.map((x) => [x.id, x.nombre]),
        c.metrica,
      )}</div>
      <div class="lab-campo"><label for="tdTemp">Temporada</label>${tdSel(
        "tdTemp",
        [
          [0, "Actual (" + labTempTexto(cat.temporadas[0]) + ")"],
          [1, "Anterior (" + labTempTexto(cat.temporadas[1]) + ")"],
        ],
        c.temp,
      )}</div>
      <div class="lab-campo"><label for="tdSede">Localía</label>${tdSel(
        "tdSede",
        [
          ["todos", "Todos los partidos"],
          ["casa", "Solo en casa"],
          ["fuera", "Solo fuera"],
        ],
        c.sede,
      )}</div>
      <div class="lab-campo"><label for="tdPeriodo">Periodo</label>${tdSel(
        "tdPeriodo",
        [
          [0, "Toda la temporada"],
          [10, "Últimos 10"],
          [5, "Últimos 5"],
        ],
        c.periodo,
      )}</div>
    </div></div>
    ${msg}
    <section class="lab-res"><h3>${esc(m.nombre)}${m.mejor === "bajo" ? " <small>(menos es mejor)</small>" : ""}</h3>${tabla}
    ${filas.length ? '<button type="button" class="btn sm" data-td-csv="ten">⬇️ Descargar tabla (CSV)</button>' : ""}
    <p class="small muted">Con ${esc(listos.map((x) => x.nombre).join(", ") || "—")} · temporada ${esc(labTempTexto(temp))} · mínimo ${TD_MIN} partidos (o los del periodo). Datos de football-data.co.uk. La fuente no trae el minuto de cada gol (no se puede «después del 75'») ni jugadores de todas las ligas: lo de tus jugadores está en 📒 Tus registros.</p></section>`;
}

function tdComparar(cat, c) {
  const temp = tdTemporada(cat, c.temp);
  const cmp = c.cmp || {};
  const la = cmp.la || c.ligas[0] || "E0",
    lb = cmp.lb || la;
  const { listos, msg } = tdEstado(cat, [...new Set([la, lb])], temp);
  const datos = (code) => listos.find((x) => x.code === code)?.partidos;
  const equiposDe = (code) => [...new Set((datos(code) || []).flatMap((p) => [p.h, p.a]))].sort();
  const eqA = equiposDe(la),
    eqB = equiposDe(lb);
  const a = eqA.includes(cmp.a) ? cmp.a : eqA[0],
    b = eqB.includes(cmp.b) ? cmp.b : eqB.find((x) => x !== a) || eqB[0];
  const ligasOpts = cat.ligas
    .filter((l) => l.tipo === "principal")
    .map((l) => [l.code, l.nombre + " (" + l.pais + ")"]);
  let cuerpo = "";
  if (a && b && datos(la) && datos(lb)) {
    // Una fila: el equipo 1 con sus partidos de «sedeA» y el 2 con los de «sedeB». En verde el mejor.
    const fila = (m, sedeA, sedeB) => {
      const pa = tdEquipos(datos(la), sedeA).get(a) || [],
        pb = tdEquipos(datos(lb), sedeB).get(b) || [];
      const ra = pa.length ? m.v(pa) : null,
        rb = pb.length ? m.v(pb) : null;
      if (!ra && !rb) return "";
      const gana =
        ra && rb && Math.abs(ra.v - rb.v) > 1e-9
          ? (m.mejor === "bajo" ? ra.v < rb.v : ra.v > rb.v)
            ? "a"
            : "b"
          : "";
      const mx = Math.max(ra?.v || 0, rb?.v || 0);
      return `<tr><td>${esc(m.nombre)}</td><td class="${gana === "a" ? "td-mejor" : ""}">${tdFmt(m, ra)}${ra ? tdBarra(ra.v, mx) : ""}</td><td class="${gana === "b" ? "td-mejor" : ""}">${tdFmt(m, rb)}${rb ? tdBarra(rb.v, mx) : ""}</td></tr>`;
    };
    const bloque = (titulo, sedeA, sedeB) => {
      const filas = TD_METRICAS.map((m) => fila(m, sedeA, sedeB)).join("");
      return filas
        ? `<h4>${titulo}</h4><table class="td-tabla td-cmp"><thead><tr><th></th><th>${esc(a)}</th><th>${esc(b)}</th></tr></thead><tbody>${filas}</tbody></table>`
        : "";
    };
    const forma = (code, eq) =>
      (tdEquipos(datos(code)).get(eq) || [])
        .slice(0, 5)
        .map((p) => {
          const r = p.g[0] > p.g[1] ? "G" : p.g[0] === p.g[1] ? "E" : "P";
          return `<span class="td-f td-f-${r.toLowerCase()}" title="${esc((p.local ? "vs " : "en ") + p.rival + " " + p.g[0] + "-" + p.g[1])}">${r}</span>`;
        })
        .join("");
    const h2h =
      la === lb
        ? (datos(la) || [])
            .filter((p) => (p.h === a && p.a === b) || (p.h === b && p.a === a))
            .sort((x, y) => y.f.localeCompare(x.f))
            .map((p) => `<li>${esc(p.f)} · ${esc(p.h)} ${p.g[0]}-${p.g[1]} ${esc(p.a)}</li>`)
            .join("")
        : "";
    cuerpo = `<div class="td-forma"><div><b>${esc(a)}</b> ${forma(la, a)}</div><div><b>${esc(b)}</b> ${forma(lb, b)}</div></div>
      ${bloque("General", "todos", "todos")}
      ${bloque(`${esc(a)} en casa · ${esc(b)} fuera`, "casa", "fuera")}
      ${h2h ? `<h4>Entre ellos esta temporada</h4><ul class="td-h2h">${h2h}</ul>` : ""}
      <p class="small muted">En verde, el mejor de los dos en cada estadística. Temporada ${esc(labTempTexto(temp))}, datos de football-data.co.uk.</p>`;
  }
  return `<div class="lab-form"><div class="lab-fila">
      <div class="lab-campo"><label for="tdCmpLa">Liga del equipo 1</label>${tdSel("tdCmpLa", ligasOpts, la)}</div>
      <div class="lab-campo"><label for="tdCmpA">Equipo 1</label>${tdSel(
        "tdCmpA",
        eqA.map((x) => [x, x]),
        a || "",
      )}</div>
      <div class="lab-campo"><label for="tdCmpLb">Liga del equipo 2</label>${tdSel("tdCmpLb", ligasOpts, lb)}</div>
      <div class="lab-campo"><label for="tdCmpB">Equipo 2</label>${tdSel(
        "tdCmpB",
        eqB.map((x) => [x, x]),
        b || "",
      )}</div>
      <div class="lab-campo"><label for="tdTemp">Temporada</label>${tdSel(
        "tdTemp",
        [
          [0, "Actual (" + labTempTexto(cat.temporadas[0]) + ")"],
          [1, "Anterior (" + labTempTexto(cat.temporadas[1]) + ")"],
        ],
        c.temp,
      )}</div>
    </div></div>${msg}<section class="lab-res" id="tdCmp">${cuerpo}</section>`;
}

function tdLigas(cat, c) {
  const temp = tdTemporada(cat, c.temp);
  const { listos, msg } = tdEstado(cat, c.ligas, temp);
  const cols = [
    ["g", "Goles/partido", (r) => r.g?.toFixed(2)],
    ["o25", "+2.5", (r) => labPct(r.o25, 0)],
    ["btts", "Ambos marcan", (r) => labPct(r.btts, 0)],
    ["loc", "Gana local", (r) => labPct(r.loc, 0)],
    ["c", "Córners", (r) => (r.c == null ? "—" : r.c.toFixed(1))],
    ["t", "Tarjetas", (r) => (r.t == null ? "—" : r.t.toFixed(1))],
  ];
  const orden = cols.some((x) => x[0] === c.ligOrden) ? c.ligOrden : "g";
  const filas = listos
    .map((l) => ({ ...l, r: tdLigaResumen(l.partidos) }))
    .filter((l) => l.r)
    .sort((x, y) => (y.r[orden] ?? -1) - (x.r[orden] ?? -1));
  const tabla = filas.length
    ? `<div class="td-scroll"><table class="td-tabla td-ligas"><thead><tr><th>Liga</th><th>PJ</th>${cols
        .map(
          ([k, t]) =>
            `<th><button type="button" class="linkbtn${k === orden ? " on" : ""}" data-td-orden="${k}">${t}${k === orden ? " ▼" : ""}</button></th>`,
        )
        .join("")}</tr></thead><tbody>${filas
        .map(
          (l) =>
            `<tr><td><b>${esc(l.nombre)}</b></td><td>${l.r.n}</td>${cols.map(([, , f]) => `<td>${f(l.r) ?? "—"}</td>`).join("")}</tr>`,
        )
        .join("")}</tbody></table></div>`
    : "";
  const arb = tdArbitros(listos);
  const arbHtml = arb.length
    ? `<h3>🧑‍⚖️ Árbitros con más tarjetas</h3><table class="td-tabla"><thead><tr><th>#</th><th>Árbitro</th><th>PJ</th><th>Tarjetas/partido</th></tr></thead><tbody>${arb
        .slice(0, 20)
        .map(
          (a, i) =>
            `<tr><td>${i + 1}</td><td><b>${esc(a.ref)}</b>${listos.length > 1 ? `<small>${esc(a.liga)}</small>` : ""}</td><td>${a.n}</td><td class="td-v">${a.prom.toFixed(1)}${tdBarra(a.prom, arb[0].prom)}</td></tr>`,
        )
        .join(
          "",
        )}</tbody></table><button type="button" class="btn sm" data-td-csv="arb">⬇️ Descargar árbitros (CSV)</button>`
    : listos.length
      ? '<p class="small muted">🧑‍⚖️ Árbitros: estas ligas no traen el nombre del árbitro en la fuente (solo las de Inglaterra y Escocia lo traen).</p>'
      : "";
  return `<div class="lab-form"><div class="lab-campo"><label>Ligas</label>${tdLigasChips(cat, c.ligas)}</div>
    <div class="lab-fila"><div class="lab-campo"><label for="tdTemp">Temporada</label>${tdSel(
      "tdTemp",
      [
        [0, "Actual (" + labTempTexto(cat.temporadas[0]) + ")"],
        [1, "Anterior (" + labTempTexto(cat.temporadas[1]) + ")"],
      ],
      c.temp,
    )}</div></div></div>
    ${msg}<section class="lab-res"><h3>🌍 Ligas comparadas</h3>${tabla}${filas.length ? '<button type="button" class="btn sm" data-td-csv="lig">⬇️ Descargar ligas (CSV)</button>' : ""}
    <p class="small muted">Promedios por partido de la temporada ${esc(labTempTexto(temp))} (córners y tarjetas: los dos equipos; roja = 2). Toca una columna para ordenar.</p>
    ${arbHtml}</section>`;
}

// El Laboratorio con pestañas: el simulador de siempre en la primera; lo nuevo en las demás.
if (typeof renderLab === "function") {
  const tdRenderLabOriginal = renderLab;
  renderLab = function () {
    const v = $("view-lab");
    if (!v) return;
    const c = tdCfg();
    if (c.pestana === "sim" || !labCatalogo) {
      tdRenderLabOriginal();
      if (!labCatalogo && c.pestana !== "sim")
        labCargarCatalogo()
          .then(() => activeView === "lab" && renderLab())
          .catch(() => {});
      v.querySelector(".lab-panel .ph")?.insertAdjacentHTML(
        "afterend",
        tdPestanasHtml({ ...c, pestana: "sim" }),
      );
      return;
    }
    if (!c.ligas?.length) c.ligas = tdLigasDefecto(labCatalogo);
    const cuerpo =
      c.pestana === "ten"
        ? tdTendenciasHtml(c, labCatalogo)
        : c.pestana === "cmp"
          ? tdComparar(labCatalogo, c)
          : tdLigas(labCatalogo, c);
    v.innerHTML = `<section class="panel lab-panel td-panel">
      <div class="ph"><div><h2>🧪 Laboratorio</h2><div class="marketmeta">Tendencias, rankings y comparaciones con datos reales de las ligas.</div></div></div>
      ${tdPestanasHtml(c)}${cuerpo}</section>`;
  };
}

function tdCsv(tipo) {
  const c = tdCfg(),
    cat = labCatalogo;
  if (!cat) return;
  if (!c.ligas?.length) c.ligas = tdLigasDefecto(cat);
  const temp = tdTemporada(cat, c.temp);
  const listos = c.ligas
    .map((code) => ({
      code,
      nombre: cat.ligas.find((l) => l.code === code)?.nombre || code,
      partidos: tdDatos[code + "|" + temp]?.partidos,
    }))
    .filter((x) => x.partidos);
  const q = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
  let filas = [];
  if (tipo === "ten") {
    const { m, filas: f } = tdRanking(listos, c.metrica, c.sede, Number(c.periodo) || 0);
    filas = [
      ["Puesto", "Equipo", "Liga", "PJ", m.nombre],
      ...f.map((x, i) => [i + 1, x.eq, x.liga, x.pj, tdFmt(m, x.r)]),
    ];
  } else if (tipo === "arb") {
    filas = [
      ["Árbitro", "Liga", "PJ", "Tarjetas por partido"],
      ...tdArbitros(listos).map((a) => [a.ref, a.liga, a.n, a.prom.toFixed(2)]),
    ];
  } else {
    filas = [
      ["Liga", "PJ", "Goles/partido", "% +2.5", "% ambos marcan", "% gana local", "Córners", "Tarjetas"],
      ...listos
        .map((l) => [l.nombre, tdLigaResumen(l.partidos)])
        .filter(([, r]) => r)
        .map(([n, r]) => [
          n,
          r.n,
          r.g.toFixed(2),
          Math.round(r.o25 * 100),
          Math.round(r.btts * 100),
          Math.round(r.loc * 100),
          r.c?.toFixed(1) ?? "",
          r.t?.toFixed(1) ?? "",
        ]),
    ];
  }
  download(
    `kal-${tipo === "ten" ? "tendencias" : tipo === "arb" ? "arbitros" : "ligas"}-${temp}.csv`,
    "﻿" + filas.map((r) => r.map(q).join(",")).join("\n"),
    "text/csv;charset=utf-8",
  );
}

document.addEventListener("click", (e) => {
  const c = tdCfg();
  const p = e.target.closest("[data-td-pest]");
  if (p) {
    c.pestana = p.dataset.tdPest;
    tdGuardar(c);
    return renderLab();
  }
  if (!e.target.closest("#view-lab")) return;
  const l = e.target.closest("[data-td-liga]");
  if (l) {
    if (!c.ligas?.length) c.ligas = tdLigasDefecto(labCatalogo);
    const k = l.dataset.tdLiga;
    c.ligas = c.ligas.includes(k) ? c.ligas.filter((x) => x !== k) : [...c.ligas, k];
    if (!c.ligas.length) c.ligas = [k];
    tdGuardar(c);
    return renderLab();
  }
  if (e.target.closest("[data-td-todos]")) {
    c.todos = !c.todos;
    tdGuardar(c);
    return renderLab();
  }
  const o = e.target.closest("[data-td-orden]");
  if (o) {
    c.ligOrden = o.dataset.tdOrden;
    tdGuardar(c);
    return renderLab();
  }
  const csv = e.target.closest("[data-td-csv]");
  if (csv) tdCsv(csv.dataset.tdCsv);
});
document.addEventListener("change", (e) => {
  if (!e.target.closest?.("#view-lab")) return;
  const c = tdCfg(),
    id = e.target.id,
    val = e.target.value;
  if (id === "tdMetrica") c.metrica = val;
  else if (id === "tdTemp") c.temp = Number(val) || 0;
  else if (id === "tdSede") c.sede = val;
  else if (id === "tdPeriodo") c.periodo = Number(val) || 0;
  else if (id === "tdCmpLa") c.cmp = { ...c.cmp, la: val, a: null };
  else if (id === "tdCmpLb") c.cmp = { ...c.cmp, lb: val, b: null };
  else if (id === "tdCmpA") c.cmp = { ...c.cmp, a: val };
  else if (id === "tdCmpB") c.cmp = { ...c.cmp, b: val };
  else return;
  tdGuardar(c);
  renderLab();
});
