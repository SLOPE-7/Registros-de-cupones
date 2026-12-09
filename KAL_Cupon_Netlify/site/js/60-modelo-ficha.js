// V70 · Fase C (2/2) · 🧠 Modelo KAL en la ficha del partido (pestaña 📊 Resumen).
// - Reconoce la liga (por la competición del partido o de football-data.org) y a los dos equipos entre los de esa
//   liga en football-data.co.uk. Si no está seguro, pregunta (lista de ligas o de equipos) y lo recuerda.
// - Usa la temporada actual y las dos anteriores (guardadas en el teléfono) y SOLO partidos anteriores a la fecha.
// - Muestra por separado: probabilidad (con su rango 10–90 % por Monte Carlo), confianza (con motivos) y valor
//   esperado (EV) de tus mercados con su cuota real. Si la confianza es baja, el EV no se presenta como valor.
// - Registra su pronóstico antes del partido en la auditoría (fuente «🧠 Modelo KAL») para medirlo con el tiempo.
// Nada de esto cambia tus cupones.
"use strict";

// ---------- Nombres ----------
const KM_STOP = new Set(
  "fc cf afc sc ac as ss us club de del la el le les los calcio football futbol cd ud rcd sd ca cp clube balompie sad sv vfl vfb tsg bv 1 04".split(
    " ",
  ),
);
// Traducciones y abreviaturas frecuentes (palabra → palabra canónica).
const KM_PALABRAS = {
  man: "manchester",
  utd: "united",
  ath: "atletico",
  athletic: "atletico",
  atletico: "atletico",
  nottm: "nottingham",
  ein: "eintracht",
  mgladbach: "monchengladbach",
  gladbach: "monchengladbach",
  munchen: "munich",
  munchem: "munich",
  muenchen: "munich",
  francfort: "frankfurt",
  colonia: "koln",
  cologne: "koln",
  koeln: "koln",
  marsella: "marseille",
  niza: "nice",
  lisboa: "lisbon",
  napoles: "napoli",
  genova: "genoa",
  bolonia: "bologna",
  turin: "torino",
  espanyol: "espanol",
  wolverhampton: "wolves",
  spurs: "tottenham",
  hotspur: "tottenham",
  sp: "sporting",
  st: "saint",
  sankt: "saint",
  weds: "wednesday",
  brom: "bromwich",
  psg: "paris sg",
  germain: "sg",
  internazionale: "inter",
  coruna: "coruna",
  guimaraes: "guimaraes",
  vitoria: "guimaraes",
  braganca: "braga",
  for: "fortuna",
};
// Nombres de la fuente que necesitan variantes completas (se comparan como frase).
const KM_VARIANTES = {
  "Man United": ["manchester united"],
  "Man City": ["manchester city"],
  "Ath Madrid": ["atletico madrid"],
  "Ath Bilbao": ["atletico bilbao", "atletico club", "atletico"],
  Sociedad: ["real sociedad"],
  Vallecano: ["rayo vallecano", "rayo"],
  Betis: ["real betis"],
  Celta: ["celta vigo"],
  Espanol: ["espanol barcelona"],
  "La Coruna": ["deportivo coruna"],
  Inter: ["inter milan", "inter milano"],
  Milan: ["ac milan"],
  "Paris SG": ["paris sg", "paris saint sg"],
  "Sp Lisbon": ["sporting lisbon", "sporting portugal", "sporting"],
  "Sp Braga": ["sporting braga", "braga"],
  Guimaraes: ["guimaraes"],
  "Nott'm Forest": ["nottingham forest"],
  Wolves: ["wolves wanderers"],
  "Sheffield Weds": ["sheffield wednesday"],
  "West Brom": ["west bromwich albion"],
  QPR: ["queens park rangers"],
  "Bayern Munich": ["bayern munich", "bayern"],
  "FC Koln": ["koln"],
  "M'gladbach": ["borussia monchengladbach", "monchengladbach"],
  Dortmund: ["borussia dortmund"],
  Leverkusen: ["bayer leverkusen"],
  "Ein Frankfurt": ["eintracht frankfurt"],
  "St Pauli": ["saint pauli"],
  "St Etienne": ["saint etienne"],
  "PSV Eindhoven": ["psv"],
  "For Sittard": ["fortuna sittard"],
  "AZ Alkmaar": ["az"],
  Nijmegen: ["nec nijmegen", "nec"],
  Marseille: ["olympique marseille"],
  Lyon: ["olympique lyon", "olympique lyonnais"],
  Rennes: ["stade rennais", "rennais"],
  Brest: ["stade brestois"],
  Reims: ["stade reims"],
  Strasbourg: ["racing strasbourg"],
};
function kmNorm(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/'/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => KM_PALABRAS[w] || w)
    .join(" ")
    .split(" ")
    .filter((w) => w && !KM_STOP.has(w))
    .join(" ");
}
function kmParecido(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = a.split(" "),
    B = b.split(" ");
  const igual = (x, y) =>
    x === y ||
    (x.length >= 5 &&
      y.length >= 5 &&
      Math.abs(x.length - y.length) <= 3 &&
      (x.startsWith(y) || y.startsWith(x)));
  let comun = 0;
  for (const x of A) if (B.some((y) => igual(x, y))) comun++;
  // Mezcla de «uno contiene al otro» (Brighton = Brighton & Hove Albion) y parecido total.
  return 0.8 * (comun / Math.min(A.length, B.length)) + 0.2 * (comun / (A.length + B.length - comun));
}
// Mejor candidato para un nombre (o varios nombres del mismo equipo). null si no hay uno claro.
function kmEmparejar(nombres, candidatos) {
  const ns = nombres.map(kmNorm).filter(Boolean);
  const puntos = candidatos.map((c) => {
    const vs = [kmNorm(c), ...(KM_VARIANTES[c] || [])];
    let mejor = 0;
    for (const n of ns) for (const v of vs) mejor = Math.max(mejor, kmParecido(n, v));
    return { c, p: mejor };
  });
  puntos.sort((x, y) => y.p - x.p);
  const [a, b] = puntos;
  if (!a || a.p < 0.5 || (b && b.p >= a.p - 0.15 && a.p < 1)) return null;
  return a.c;
}

// ---------- Liga ----------
// Pistas por texto de la competición (español o inglés). Orden: lo más específico primero.
const KM_LIGA_PISTAS = [
  ["SC1", /championship.*(escoc|scot)|(escoc|scot).*championship/],
  ["SC0", /premiership|(escoc|scot).*premier|premier.*(escoc|scot)/],
  ["E1", /championship|efl/],
  ["E2", /league one/],
  ["E3", /league two/],
  ["EC", /national league/],
  ["BRA", /brasil|brazil|brasileir/],
  ["ARG", /argentin|liga profesional/],
  ["MEX", /mexic|liga mx|\bmx\b/],
  ["USA", /\bmls\b|major league soccer|estados unidos|\busa\b/],
  ["JPN", /japon|japan|j1|j league/],
  ["SP2", /laliga 2|la liga 2|segunda|hypermotion|smartbank/],
  ["SP1", /laliga|la liga|primera division|primera divisi|liga espanola|ea sports/],
  ["I2", /serie b/],
  ["I1", /serie a/],
  ["D2", /2 bundesliga|bundesliga 2|2\. bundesliga/],
  ["AUT", /austria|osterreich/],
  ["D1", /bundesliga/],
  ["F2", /ligue 2/],
  ["F1", /ligue 1|liga francesa/],
  ["N1", /eredivisie|paises bajos|holanda|netherlands/],
  ["B1", /pro league|jupiler|belgic|belgium/],
  ["P1", /primeira|liga portugal|portugal/],
  ["T1", /super lig|turqu|turkey|trendyol/],
  ["G1", /grecia|greece|greek/],
  ["SWZ", /suiza|switzerland|swiss/],
  ["DNK", /dinamarca|denmark|superliga/],
  ["NOR", /noruega|norway|eliteserien/],
  ["SWE", /suecia|sweden|allsvenskan/],
  ["POL", /polonia|poland|ekstraklasa/],
  ["E0", /premier league|premier/],
];
function kmLigaPorTexto(texto) {
  const t = String(texto || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  if (!t) return null;
  // Ligas «Premier» o «Serie A» de otros países que la fuente no tiene.
  if (
    /egipt|egypt|rusia|russia|ucrania|ukrain|kazaj|kazakh|irak|iraq|kuwait|siria|banglad|ghana|kenia|kenya|nigeria|zambia|sudafric|south africa|canad|gales|wales|irlanda del norte|northern ireland|malta|bielorr|belarus|armeni|ecuador|bosnia|hong kong|singap|tanzan|uganda/.test(
      t,
    )
  )
    return null;
  for (const [code, re] of KM_LIGA_PISTAS) if (re.test(t)) return code;
  return null;
}
const kmLigaElegida = (fk) => {
  try {
    return JSON.parse(localStorage.getItem("kal_km_liga") || "{}")[fk] || null;
  } catch {
    return null;
  }
};
function kmGuardarLiga(fk, code) {
  try {
    const m = JSON.parse(localStorage.getItem("kal_km_liga") || "{}");
    if (code) m[fk] = code;
    else delete m[fk];
    localStorage.setItem("kal_km_liga", JSON.stringify(m));
  } catch {}
}
// Equipos elegidos a mano: { "<nombre normalizado de tu casa>|<liga>": "<nombre de la fuente>" }
function kmAliasEquipo(nombre, liga, valor) {
  try {
    const m = JSON.parse(localStorage.getItem("kal_km_equipos") || "{}"),
      k = crestNorm(nombre) + "|" + liga;
    if (valor === undefined) return m[k] || null;
    if (valor) m[k] = valor;
    else delete m[k];
    localStorage.setItem("kal_km_equipos", JSON.stringify(m));
  } catch {}
  return null;
}

// ---------- Cálculo ----------
const kmFicha = {};
async function kmCalcular(f, fk) {
  const d = matchFormCache[fk];
  const texto = [d?.partido?.competicion, f.competition, f.league].filter(Boolean).join(" · ");
  const liga =
    kmLigaElegida(fk) || kmLigaPorTexto(d?.partido?.competicion) || kmLigaPorTexto(f.competition || f.league);
  const estado = { texto, liga };
  kmFicha[fk] = { ...estado, cargando: true };
  try {
    await labCargarCatalogo();
  } catch (e) {
    return (kmFicha[fk] = { ...estado, error: "No se pudo cargar la lista de ligas: " + e.message });
  }
  if (!liga) return (kmFicha[fk] = { ...estado, sinLiga: true });
  const fecha = scheduleISO(f);
  if (!fecha) return (kmFicha[fk] = { ...estado, error: "Falta la fecha del partido." });
  try {
    const cat = await labCargarCatalogo();
    const l = cat.ligas.find((x) => x.code === liga);
    if (!l) return (kmFicha[fk] = { ...estado, sinLiga: true });
    const conjuntos = [];
    if (l.tipo === "principal") {
      for (const t of cat.temporadas.slice(0, 3).reverse()) {
        try {
          const j = await labJson(
            `/api/historico?liga=${liga}&temporada=${t}`,
            t === cat.temporadaActual ? 12 * 3600000 : 30 * 86400000,
          );
          conjuntos.push(j.partidos || []);
        } catch (e) {
          if (t === cat.temporadaActual) throw e;
        }
      }
    } else {
      const j = await labJson(`/api/historico?liga=${liga}&temporadas=3`, 12 * 3600000);
      const porT = new Map();
      for (const p of j.partidos || []) {
        const t = String(p.t || p.f.slice(0, 4));
        if (!porT.has(t)) porT.set(t, []);
        porT.get(t).push(p);
      }
      const orden = (t) => Number(String(t).match(/\d{4}/)?.[0]) || 0;
      [...porT.keys()].sort((a, b) => orden(a) - orden(b)).forEach((t) => conjuntos.push(porT.get(t)));
    }
    // Equipos: los de la temporada más reciente primero (y los demás por si acaso).
    const recientes = [...new Set(conjuntos.at(-1)?.flatMap((p) => [p.h, p.a]) || [])],
      todos = [...new Set(conjuntos.flat().flatMap((p) => [p.h, p.a]))];
    const sw = !!d?.alReves;
    const nombresLocal = [f.home, sw ? d?.partido?.visitante?.oficial : d?.partido?.local?.oficial].filter(
        Boolean,
      ),
      nombresVisita = [f.away, sw ? d?.partido?.local?.oficial : d?.partido?.visitante?.oficial].filter(
        Boolean,
      );
    const buscar = (nombres, mi) =>
      kmAliasEquipo(mi, liga) || kmEmparejar(nombres, recientes) || kmEmparejar(nombres, todos);
    const eqL = buscar(nombresLocal, f.home),
      eqV = buscar(nombresVisita, f.away);
    const base = { ...estado, nombreLiga: `${l.nombre} (${l.pais})`, equipos: todos.sort(), eqL, eqV };
    if (!eqL || !eqV || eqL === eqV) return (kmFicha[fk] = { ...base, sinEquipos: true });
    // Historia hasta el día anterior al partido.
    const st = kmNuevo();
    let ultimo = null;
    for (const ps of conjuntos) {
      kmNuevaTemporada(st);
      for (const p of [...ps].sort((a, b) => a.f.localeCompare(b.f)))
        if (p.f < fecha) (kmAprender(st, p), (ultimo = p.f));
    }
    // En la vida real el local del cupón puede ser el visitante (football-data.org lo indica con alReves).
    const real = sw ? [eqV, eqL] : [eqL, eqV];
    const pr = kmPronostico(st, real[0], real[1], fecha, 3);
    // V72 · La Radiografía del partido usa los mismos partidos (sin pedir nada más).
    const rx = { conjuntos, real, fecha };
    if (!pr) return (kmFicha[fk] = { ...base, pocosDatos: true, ultimo, rx });
    const probs = kmProbabilidades(pr, { metodo: "mc", n: 4000 });
    kmFicha[fk] = { ...base, pr, probs, sw, ultimo, marcadores: kmMarcadores(pr, 5), rx };
    kmRegistrar(f, fk, probs, sw);
  } catch (e) {
    kmFicha[fk] = { ...estado, error: "No se pudieron cargar los históricos: " + e.message };
  }
}
// Probabilidades en la orientación del cupón (local del cupón = «1»).
function kmEnCupon(probs, sw) {
  if (!sw) return probs;
  const r = { ...probs, 1: probs[2], 2: probs[1] };
  if (probs.rango) r.rango = { ...probs.rango, 1: probs.rango[2], 2: probs.rango[1] };
  return r;
}
// Auditoría: se guarda el pronóstico de antes del partido (una entrada por partido, hasta que empiece).
function kmRegistrar(f, fk, probs, sw) {
  if (typeof predLog !== "function") return;
  const ko = kickoffDate(f);
  if (!ko || ko <= new Date()) return;
  const p = kmEnCupon(probs, sw),
    r = {};
  for (const k of ["1", "X", "2", "o15", "o25", "o35", "btts"]) r[k] = Math.round(p[k] * 1000) / 1000;
  const id = "k|" + fk,
    at = new Date().toISOString(),
    prev = predLog().find((x) => x.id === id);
  if (prev) {
    if (prev.score) return;
    prev.probs = r;
    prev.updated = at;
  } else
    predLog().push({
      id,
      src: "kal",
      fk,
      home: f.home,
      away: f.away,
      comp: f.competition || f.league || "",
      date: scheduleISO(f),
      kickoff: ko.toISOString(),
      created: at,
      updated: at,
      probs: r,
      base: "Modelo KAL (Elo + Poisson + incertidumbre)",
    });
  if (predLog().length > 3000) db.predLog = predLog().slice(-3000);
  save();
}

// ---------- Pantalla ----------
const kmPct = (p) => (p == null ? "—" : Math.round(p * 100) + " %");
function kmTusMercados(f, merged, k) {
  const p = kmEnCupon(k.probs, k.sw);
  const modelo = {
    p1: p[1],
    px: p.X,
    p2: p[2],
    btts: p.btts,
    over05: p.o05,
    over15: p.o15,
    over25: p.o25,
    over35: p.o35,
  };
  // Modelos con los extremos del rango 10–90 % (para saber si la diferencia con la casa es clara).
  const conRango = (i) =>
    p.rango && {
      p1: p.rango[1][i],
      px: p.rango.X[i],
      p2: p.rango[2][i],
      btts: p.rango.btts[i],
      over05: p.rango.o05[i],
      over15: p.rango.o15[i],
      over25: p.rango.o25[i],
      over35: p.rango.o35[i],
    };
  const lo = conRango(0),
    hi = conRango(1);
  const filas = [];
  for (const x of merged?.values?.() || []) {
    let prob = modelProbForMarket(x.m, x.f, modelo, false),
      aprox = false,
      rango = null;
    if (prob != null && lo && hi) {
      const a = modelProbForMarket(x.m, x.f, lo, false),
        b = modelProbForMarket(x.m, x.f, hi, false);
      if (a != null && b != null) rango = [Math.min(a, b, prob), Math.max(a, b, prob)];
    }
    if (prob == null) {
      // Córners y tarjetas del partido (no de un equipo): aproximación con el promedio de cada equipo.
      const t = crestNorm((x.m.market || "") + " " + (x.m.pick || "")),
        lin = t.match(/(mas|menos|over|under) (de )?(\d+)( 5)?\b/),
        deEquipo = [crestNorm(f.home), crestNorm(f.away)].some((n) => n && t.includes(n));
      const media = /corner|esquina/.test(t) ? k.pr.lc : /tarjeta|card/.test(t) ? k.pr.lt : null;
      if (lin && media != null && !deEquipo && !/mitad|tiempo|half/.test(t)) {
        const L = Number(lin[3]) + (lin[4] ? 0.5 : 0),
          over = kmOver(media, L);
        prob = /mas|over/.test(lin[1]) ? over : 1 - over;
        aprox = true;
      }
    }
    if (prob == null) continue;
    const odd = legOdd(x.f, x.m),
      casa = odd ? 1 / odd : null,
      ev = kmEV(prob, odd),
      conf = kmConfianza(k.pr, prob, casa);
    const evTxt = ev == null ? "" : `EV ${ev > 0 ? "+" : ""}${Math.round(ev * 100)} %`,
      dentro = rango && casa != null && casa >= rango[0] && casa <= rango[1];
    const valor =
      ev == null
        ? '<span class="km-ev">sin cuota</span>'
        : conf.nivel === "baja"
          ? `<span class="km-ev">${evTxt} · confianza baja: no fiable</span>`
          : dentro
            ? `<span class="km-ev">${evTxt} · la casa está dentro del rango del modelo: no es una diferencia clara</span>`
            : aprox
              ? `<span class="km-ev">${evTxt} · aproximado: tómalo con cuidado</span>`
              : `<span class="km-ev ${ev > 0 ? "is-good" : "is-bad"}">${evTxt}${ev > 0 ? " · valor" : " · sin valor"}</span>`;
    filas.push(
      `<li><div><b>${esc(x.m.market)}</b>${x.m.pick ? " · " + esc(x.m.pick) : ""}</div><div class="km-fila"><span>Modelo <b>${kmPct(prob)}</b>${rango ? ` <small>(${kmPct(rango[0])}–${kmPct(rango[1])})</small>` : ""}${aprox ? " (aprox.)" : ""}</span>${odd ? `<span>Cuota ${odd.toFixed(2)} → casa ${kmPct(casa)}</span>` : ""}<span class="km-conf is-${conf.nivel}">Confianza ${conf.nivel}</span>${valor}</div></li>`,
    );
  }
  return filas.length
    ? `<section class="rs-card km-card"><h3>💰 Tus mercados según el Modelo KAL</h3><ul class="km-mercados">${filas.join("")}</ul><p class="small muted">Probabilidad, confianza y valor esperado (EV = probabilidad × cuota − 1) van por separado. Solo se marca «valor» cuando la cuota de la casa queda fuera del rango 10–90 % del modelo y la confianza no es baja; aun así no es una garantía.</p></section>`
    : "";
}
function kmFichaHtml(f, merged) {
  const fk = fixtureKey(f),
    d = matchFormCache[fk],
    k = kmFicha[fk];
  const textoAhora = [d?.partido?.competicion, f.competition, f.league].filter(Boolean).join(" · ");
  // Primero se espera a football-data.org (dice la competición y si el cupón tiene los equipos al revés).
  if (!d || d.loading)
    return '<section class="rs-card km-card"><h3>🧠 Modelo KAL</h3><p class="small muted"><span class="spinner"></span> Calculando con los históricos…</p></section>';
  if (
    !k ||
    (!k.cargando && !k.manual && k.texto !== textoAhora && !kmLigaElegida(fk) && (k.sinLiga || k.error))
  ) {
    kmFicha[fk] = { cargando: true, texto: textoAhora };
    setTimeout(() =>
      kmCalcular(f, fk).then(() => {
        if (currentMatchRef && matchActiveTab === "datos") renderMatchDetail(currentMatchRef);
      }),
    );
    return '<section class="rs-card km-card"><h3>🧠 Modelo KAL</h3><p class="small muted"><span class="spinner"></span> Calculando con los históricos…</p></section>';
  }
  if (k.cargando)
    return '<section class="rs-card km-card"><h3>🧠 Modelo KAL</h3><p class="small muted"><span class="spinner"></span> Calculando con los históricos…</p></section>';
  const cab = '<section class="rs-card km-card" id="kmCard"><h3>🧠 Modelo KAL</h3>';
  if (k.sinLiga) {
    const opts = (labCatalogo?.ligas || [])
      .map((l) => `<option value="${l.code}">${esc(l.nombre)} (${esc(l.pais)})</option>`)
      .join("");
    return (
      cab +
      `<p class="small muted">No reconocí la liga de este partido${k.texto ? " («" + esc(k.texto) + "»)" : ""} entre las que tienen históricos gratis. Si es una de estas, elígela:</p><select class="input" data-km-liga="${esc(fk)}"><option value="">Elegir liga…</option>${opts}</select></section>`
    );
  }
  if (k.error)
    return (
      cab +
      `<p class="small muted">${esc(k.error)}</p><button type="button" class="btn sm" data-km-reintentar="${esc(fk)}">↻ Reintentar</button></section>`
    );
  const cambiarLiga = `<button type="button" class="linkbtn" data-km-otra-liga="${esc(fk)}">cambiar liga</button>`;
  if (k.sinEquipos) {
    const opts = (sel) =>
      `<option value="">Elegir…</option>` +
      k.equipos
        .map((e) => `<option value="${esc(e)}"${e === sel ? " selected" : ""}>${esc(e)}</option>`)
        .join("");
    return (
      cab +
      `<p class="small muted">No estoy seguro de qué equipos son en ${esc(k.nombreLiga)} ${cambiarLiga}. Elígelos y lo recordaré:</p>
      <div class="km-elige"><label>${esc(f.home)}<select class="input" data-km-equipo="home" data-fk="${esc(fk)}">${opts(k.eqL)}</select></label>
      <label>${esc(f.away)}<select class="input" data-km-equipo="away" data-fk="${esc(fk)}">${opts(k.eqV)}</select></label></div></section>`
    );
  }
  if (k.pocosDatos)
    return (
      cab +
      `<p class="small muted">Todavía hay pocos partidos de alguno de los dos en ${esc(k.nombreLiga)} para dar un pronóstico serio.</p></section>`
    );
  const p = kmEnCupon(k.probs, k.sw),
    pr = k.pr,
    conf = kmConfianza(pr, null);
  const lhC = k.sw ? pr.la : pr.lh,
    laC = k.sw ? pr.lh : pr.la,
    eloC = k.sw ? [pr.elo.visita, pr.elo.local] : [pr.elo.local, pr.elo.visita];
  const caja = (lab, key) => {
    const r = p.rango?.[key];
    return `<div class="rs-box${p[key] === Math.max(p[1], p.X, p[2]) ? " rs-top" : ""}"><small>${esc(lab)}</small><b>${kmPct(p[key])}</b>${r ? `<i>${kmPct(r[0])}–${kmPct(r[1])}</i>` : ""}</div>`;
  };
  const linea = (lab, key) => {
    const r = p.rango?.[key];
    return `<div class="km-linea"><span>${esc(lab)}</span><b>${kmPct(p[key])}</b><i>${r ? kmPct(r[0]) + "–" + kmPct(r[1]) : ""}</i></div>`;
  };
  const marc = k.marcadores
    .map((m) => {
      const g = k.sw ? [m.g[1], m.g[0]] : m.g;
      return `<span>${g[0]}-${g[1]} <small>${kmPct(m.p)}</small></span>`;
    })
    .join("");
  return (
    cab +
    `<p class="small muted">${esc(k.nombreLiga)} · ${esc(k.eqL)} vs ${esc(k.eqV)} ${cambiarLiga}</p>
    <div class="rs-1x2 km-1x2">${caja("1 · " + f.home, "1")}${caja("X · Empate", "X")}${caja("2 · " + f.away, "2")}</div>
    <div class="km-lineas">${linea("Más de 1.5 goles", "o15")}${linea("Más de 2.5 goles", "o25")}${linea("Más de 3.5 goles", "o35")}${linea("Ambos marcan", "btts")}</div>
    <div class="km-datos"><span>Goles esperados <b>${lhC.toFixed(2)} – ${laC.toFixed(2)}</b></span><span>Elo <b>${Math.round(eloC[0])} – ${Math.round(eloC[1])}</b></span>${pr.lc != null ? `<span>Córners esperados <b>${pr.lc.toFixed(1)}</b></span>` : ""}${pr.lt != null ? `<span>Tarjetas esperadas <b>${pr.lt.toFixed(1)}</b></span>` : ""}</div>
    <div class="km-marc"><small>Marcadores más probables</small>${marc}</div>
    <div class="km-conf-box is-${conf.nivel}"><b>Confianza ${conf.nivel}</b> · ${esc(conf.motivos.join(" · "))}</div>
    <p class="small muted">Rango = 10–90 % de 4 000 simulaciones (Monte Carlo) con la duda de los goles esperados. Datos hasta el ${esc(k.ultimo || "—")} de football-data.co.uk; solo partidos anteriores a este. No es una garantía.</p></section>` +
    kmTusMercados(f, merged, k)
  );
}
// Se agrega arriba de la pestaña 📊 Resumen, sin tocar lo que ya había.
if (typeof renderFormPanel === "function") {
  const kmRenderFormPanelOriginal = renderFormPanel;
  renderFormPanel = function (f, merged) {
    let km = "";
    try {
      km = kmFichaHtml(f, merged);
    } catch (e) {
      km = "";
    }
    return km + kmRenderFormPanelOriginal(f, merged);
  };
}
const kmRepintar = () => currentMatchRef && matchActiveTab === "datos" && renderMatchDetail(currentMatchRef);
document.addEventListener("change", (e) => {
  const sl = e.target.closest("[data-km-liga]");
  if (sl) {
    const fk = sl.dataset.kmLiga;
    kmGuardarLiga(fk, sl.value);
    delete kmFicha[fk];
    return kmRepintar();
  }
  const se = e.target.closest("[data-km-equipo]");
  if (se) {
    const fk = se.dataset.fk,
      k = kmFicha[fk],
      f = fdCurrentFixture();
    if (!k || !f || !k.liga) return;
    kmAliasEquipo(se.dataset.kmEquipo === "home" ? f.home : f.away, k.liga, se.value || null);
    delete kmFicha[fk];
    kmRepintar();
  }
});
document.addEventListener("click", (e) => {
  const r = e.target.closest("[data-km-reintentar]");
  if (r) {
    delete kmFicha[r.dataset.kmReintentar];
    return kmRepintar();
  }
  const o = e.target.closest("[data-km-otra-liga]");
  if (o) {
    const fk = o.dataset.kmOtraLiga;
    kmGuardarLiga(fk, null);
    kmFicha[fk] = { ...(kmFicha[fk] || {}), sinLiga: true, cargando: false, error: null, manual: true };
    kmRepintar();
  }
});
