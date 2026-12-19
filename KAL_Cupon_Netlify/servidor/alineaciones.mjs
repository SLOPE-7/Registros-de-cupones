// V115 · Alineaciones de un partido, gratis y sin clave, desde ESPN (la misma fuente de estadísticas y avisos).
//   GET /api/alineaciones?home=Manchester%20City&away=Hull%20City&date=2026-12-19
// - Confirmada: cuando ESPN ya publicó los onces (≈1 h antes) se usan tal cual: formación, dorsal, posición y, en
//   vivo o al final, goles, tarjetas y cambios con su minuto.
// - Posible: antes de eso, para cada equipo se toman sus últimos 3 partidos jugados (lastFiveGames de ESPN, todas las
//   competencias) y se arma el once más repetido sobre la formación más usada. Cada jugador lleva cuántas veces fue
//   titular («3/3»). No se inventa nada: no sabe de lesiones ni sanciones (solo marca la roja de su último partido).
// Los onces de partidos ya jugados no cambian: se guardan para siempre en el almacén ("xi2:<evento>", con los números
// de cada jugador: remates, a puerta, goles, tarjetas… para su ficha).
import { buscarEspn, pedir } from "./estadisticas.mjs";

const ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/";
const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });
const memoria = globalThis.__kalAlineaciones || (globalThis.__kalAlineaciones = new Map());
const BASE = 3;

const txt = (v, n = 80) => String(v ?? "").slice(0, n);
const fotoOk = (u) => (/^https:\/\/a\.espncdn\.com\//.test(u || "") ? u : "");

// ---------- Posiciones de ESPN → filas de la cancha ----------
// Profundidad: 0 portero … 5 delanteros. Los carrileros van entre defensa y medio: así en un 5-3-2 caen en la
// línea de 5 y en un 3-5-2 en la de 5 del medio (la formación dice cuántos van en cada fila).
export function profundidad(pos) {
  const p = String(pos || "").toUpperCase();
  if (p === "G" || p === "GK") return 0;
  if (/^(CD|SW|LB|RB|CB|LCB|RCB)(-[LR])?$/.test(p)) return 1;
  if (/^(DM|CDM)(-[LR])?$/.test(p)) return 2;
  if (/^(LWB|RWB)$/.test(p)) return 2.4;
  if (/^(CM|LM|RM)(-[LR])?$/.test(p)) return 3;
  if (/^(AM|CAM)(-[LR])?$/.test(p)) return 4;
  if (/^(LW|RW)$/.test(p)) return 4.5;
  // En un 3-4-2-1 ESPN pone a los dos mediapuntas como CF-L/CF-R y al 9 como F: el F va más adelante.
  if (/^(F|ST|S)$/.test(p)) return 5.2;
  if (/^(CF)(-[LR])?$/.test(p)) return 5;
  return 3;
}
// Lado desde el punto de vista del equipo, de afuera hacia adentro: 0 banda izquierda (LB, LM, LW…), 1 interior
// izquierdo (CD-L, CM-L, AM-L…), 2 centro, 3 interior derecho, 4 banda derecha.
export function lateral(pos) {
  const p = String(pos || "").toUpperCase();
  if (/^L(B|WB|M|W)$/.test(p)) return 0;
  if (/^R(B|WB|M|W)$/.test(p)) return 4;
  if (/-L$/.test(p) || p === "LCB") return 1;
  if (/-R$/.test(p) || p === "RCB") return 3;
  return 2;
}
// Filas desde el portero hacia adelante; cada fila de izquierda a derecha del equipo. Si la formación no cuadra con
// los 10 de campo, se agrupa por profundidad.
export function filasDe(formacion, xi) {
  const portero = xi.find((j) => profundidad(j.pos) === 0) || [...xi].sort((a, b) => a.lugar - b.lugar)[0];
  const campo = xi
    .filter((j) => j !== portero)
    .sort((a, b) => profundidad(a.pos) - profundidad(b.pos) || lateral(a.pos) - lateral(b.pos));
  const ordenar = (fila) =>
    fila.sort((a, b) => lateral(a.pos) - lateral(b.pos) || (a.lugar || 0) - (b.lugar || 0));
  const cuentas = String(formacion || "")
    .split("-")
    .map(Number);
  let filas = [];
  if (
    cuentas.length >= 2 &&
    cuentas.every((n) => Number.isInteger(n) && n > 0) &&
    cuentas.reduce((a, b) => a + b, 0) === campo.length
  ) {
    let i = 0;
    for (const n of cuentas) {
      filas.push(ordenar(campo.slice(i, i + n)));
      i += n;
    }
  } else {
    const grupos = new Map();
    for (const j of campo) {
      const d = Math.floor(profundidad(j.pos));
      if (!grupos.has(d)) grupos.set(d, []);
      grupos.get(d).push(j);
    }
    filas = [...grupos.keys()].sort((a, b) => a - b).map((d) => ordenar(grupos.get(d)));
  }
  return [portero ? [portero] : [], ...filas].filter((f) => f.length);
}

// ---------- Lectura del resumen de ESPN ----------
// V116 · Números del jugador en ese partido (ESPN): solo los que trae; nunca un 0 inventado.
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
function numerosDe(p) {
  const x = {};
  (p.stats || []).forEach((e) => (x[e.name] = e.value));
  const st = {
    tiros: num(x.totalShots),
    aPuerta: num(x.shotsOnTarget),
    goles: num(x.totalGoals),
    asist: num(x.goalAssists),
    amarillas: num(x.yellowCards),
    rojas: num(x.redCards),
    faltas: num(x.foulsCommitted),
    ...(x.saves != null ? { paradas: num(x.saves) } : {}),
  };
  return Object.values(st).some((v) => v != null) ? st : null;
}
function jugo(p) {
  if (p.starter) return "T";
  const ap = (p.stats || []).find((e) => e.name === "appearances")?.value;
  return p.subbedIn || Number(ap) > 0 ? "S" : "";
}
function jugadorDe(p) {
  const a = p.athlete || {},
    st = numerosDe(p);
  return {
    id: txt(a.id, 20),
    nombre: txt(a.displayName),
    corto: txt(a.shortName || a.displayName, 40),
    dorsal: txt(p.jersey, 4),
    pos: txt(p.position?.abbreviation, 8),
    lugar: Number(p.formationPlace) || 0,
    ...(fotoOk(a.headshot?.href) ? { foto: a.headshot.href } : {}),
    ...(st ? { st } : {}),
    jugo: jugo(p),
  };
}
// Onces de los dos equipos de un resumen. Un equipo sin 11 titulares queda fuera.
export function oncesDe(d) {
  const comp = d.header?.competitions?.[0] || {},
    out = {};
  const rojas = new Set(),
    eventos = new Map();
  const marcar = (id, k, v) => {
    if (!id) return;
    if (!eventos.has(id)) eventos.set(id, {});
    const e = eventos.get(id);
    if (k === "goles") e.goles = (e.goles || 0) + 1;
    else if (k === "amarillas") e.amarillas = (e.amarillas || 0) + 1;
    else e[k] = v;
  };
  for (const k of d.keyEvents || []) {
    const t = String(k.type?.type || ""),
      ps = (k.participants || []).map((x) => String(x.athlete?.id || "")),
      min = txt(k.clock?.displayValue, 10);
    if (k.scoringPlay && !k.shootout && !/own/i.test(String(k.type?.text || ""))) marcar(ps[0], "goles");
    if (t === "yellow-card") marcar(ps[0], "amarillas");
    if (/red-card/.test(t)) {
      marcar(ps[0], "roja", min || true);
      rojas.add(ps[0]);
    }
    if (t === "substitution") {
      marcar(ps[0], "entro", min || true);
      marcar(ps[1], "salio", min || true);
    }
  }
  for (const r of d.rosters || []) {
    const id = String(r.team?.id || ""),
      lado = r.homeAway || comp.competitors?.find((c) => String(c.team?.id) === id)?.homeAway || "";
    const roster = r.roster || [],
      xi = roster.filter((p) => p.starter).map(jugadorDe);
    if (xi.length !== 11) continue;
    const ev = (j) => ({ ...j, ...(eventos.get(j.id) || {}) });
    out[id] = {
      lado,
      formacion: txt(r.formation, 12),
      xi: xi.map(ev),
      suplentes: roster
        .filter((p) => !p.starter)
        .map(jugadorDe)
        .map(ev)
        .slice(0, 23),
      rojas: xi.filter((j) => rojas.has(j.id)).map((j) => j.id),
    };
  }
  return out;
}
function cabecera(d) {
  const comp = d.header?.competitions?.[0] || {},
    tipo = comp.status?.type || {};
  const equipo = (lado) => {
    const c = comp.competitors?.find((x) => x.homeAway === lado) || {},
      t = c.team || {};
    return {
      id: String(t.id || c.id || ""),
      nombre: txt(t.displayName || t.name),
      escudo: fotoOk(t.logos?.[0]?.href || t.logo),
      color: /^[0-9a-f]{6}$/i.test(t.color || "") ? "#" + t.color : "",
    };
  };
  return {
    id: String(d.header?.id || comp.id || ""),
    liga: txt(d.header?.league?.name),
    fecha: txt(comp.date, 30),
    estado: tipo.state || "",
    final: !!tipo.completed,
    detalle: txt(tipo.shortDetail, 40),
    home: equipo("home"),
    away: equipo("away"),
  };
}
// Últimos partidos jugados de cada equipo (más reciente primero), de lastFiveGames.
function ultimosDe(d, teamId, antesDe) {
  const t = (d.lastFiveGames || []).find((x) => String(x.team?.id) === teamId);
  return (t?.events || [])
    .filter((e) => e.id && e.gameResult && (!antesDe || Date.parse(e.gameDate) < antesDe))
    .sort((a, b) => Date.parse(b.gameDate) - Date.parse(a.gameDate))
    .map((e) => ({
      id: String(e.id),
      fecha: txt(e.gameDate, 30),
      rival: txt(e.opponent?.displayName),
      comp: txt(e.leagueName || e.leagueAbbreviation),
      res: txt(e.gameResult, 2),
      // Marcador desde el equipo (propios-rival), no local-visitante.
      marcador:
        e.homeTeamScore != null && e.awayTeamScore != null
          ? String(e.homeTeamId) === teamId
            ? e.homeTeamScore + "-" + e.awayTeamScore
            : e.awayTeamScore + "-" + e.homeTeamScore
          : txt(e.score, 12),
    }));
}

// ---------- Posible alineación ----------
// lineups: más reciente primero, cada una { formacion, liga, xi, rojas }. liga: la del partido a predecir.
export function posibleOnce(lineups, liga = "") {
  const L = lineups.filter((x) => x?.xi?.length === 11);
  if (!L.length) return null;
  const cuenta = new Map();
  L.forEach((x) => cuenta.set(x.formacion, (cuenta.get(x.formacion) || 0) + 1));
  const misma = L.find((x) => liga && x.liga === liga);
  const formacion = [...cuenta.keys()].sort(
    (a, b) =>
      cuenta.get(b) - cuenta.get(a) ||
      (misma ? (b === misma.formacion) - (a === misma.formacion) : 0) ||
      L.findIndex((x) => x.formacion === a) - L.findIndex((x) => x.formacion === b),
  )[0];
  const plantilla = L.find((x) => x.formacion === formacion);
  const veces = new Map(),
    enPos = new Map(),
    datos = new Map();
  L.forEach((x, i) =>
    x.xi.forEach((j) => {
      veces.set(j.id, (veces.get(j.id) || 0) + 1);
      enPos.set(j.id + "|" + j.pos, (enPos.get(j.id + "|" + j.pos) || 0) + 1);
      if (!datos.has(j.id)) datos.set(j.id, { ...j, reciente: i }); // el dato más reciente (dorsal, foto)
    }),
  );
  const enMisma = new Set((misma?.xi || []).map((j) => j.id)),
    enUltimo = new Set(L[0].xi.map((j) => j.id));
  const base = (id) => (veces.get(id) || 0) * 10 + (enMisma.has(id) ? 5 : 0) + (enUltimo.has(id) ? 1 : 0);
  // 1) Los 11: de más a menos titular (empate: el que jugó el último partido de esta misma competencia, luego el
  //    del último partido), pero solo entra quien tenga un puesto libre de la plantilla compatible con lo que jugó
  //    (si ya hay dos centrales para dos huecos, un tercer central no se dibuja de extremo). 2) Cada uno a su puesto.
  const orden = (ids) =>
    ids.sort((a, b) => base(b) - base(a) || datos.get(a).reciente - datos.get(b).reciente);
  const fuePortero = (id) => L.some((x) => x.xi.some((j) => j.id === id && profundidad(j.pos) === 0));
  const huecos = plantilla.xi.map((j) => ({ pos: j.pos, lugar: j.lugar, jugador: null }));
  const jugadas = new Map();
  L.forEach((x) => x.xi.forEach((j) => jugadas.set(j.id, [...(jugadas.get(j.id) || []), j.pos])));
  const compatible = (id, h) => {
    const ph = profundidad(h.pos);
    return (jugadas.get(id) || []).some((p) => {
      const pp = profundidad(p);
      return pp === 0 || ph === 0 ? pp === ph : Math.abs(pp - ph) <= 1.5;
    });
  };
  // Emparejamiento (caminos de aumento): un jugador entra si, moviendo a otros, todos siguen teniendo puesto.
  const dueno = new Array(huecos.length).fill(null);
  const asignar = (id, visto) => {
    for (let i = 0; i < huecos.length; i++) {
      if (visto.has(i) || !compatible(id, huecos[i])) continue;
      visto.add(i);
      if (dueno[i] == null || asignar(dueno[i], visto)) {
        dueno[i] = id;
        return true;
      }
    }
    return false;
  };
  const elegidos = new Set();
  for (const id of orden([...datos.keys()])) {
    if (elegidos.size >= huecos.length) break;
    if (asignar(id, new Set())) elegidos.add(id);
  }
  // Si algún puesto no tiene a nadie compatible (plantilla rara), se completa con los más titulares que falten.
  for (const id of orden([...datos.keys()].filter((id) => !elegidos.has(id) && !fuePortero(id)))) {
    if (elegidos.size >= huecos.length) break;
    elegidos.add(id);
  }
  const usados = new Set();
  const repartir = (puntos) => {
    const pares = [];
    huecos.forEach((h, hi) => {
      if (h.jugador) return;
      for (const id of elegidos) {
        if (usados.has(id)) continue;
        const p = puntos(id, h);
        if (p > 0) pares.push({ hi, id, p });
      }
    });
    pares.sort((a, b) => b.p - a.p || a.hi - b.hi);
    for (const { hi, id } of pares) {
      if (huecos[hi].jugador || usados.has(id)) continue;
      huecos[hi].jugador = id;
      usados.add(id);
    }
  };
  // Posición: 1) la misma que ya jugó; 2) a esa altura de la cancha; 3) una cercana; 4) el emparejamiento.
  repartir((id, h) => {
    const n = enPos.get(id + "|" + h.pos) || 0;
    return n ? n * 100 + base(id) : 0;
  });
  const alturas = (id) =>
    L.flatMap((x) => x.xi.filter((j) => j.id === id).map((j) => Math.floor(profundidad(j.pos))));
  repartir((id, h) => (alturas(id).includes(Math.floor(profundidad(h.pos))) ? 50 + base(id) : 0));
  repartir((id, h) => (compatible(id, h) ? 1 + base(id) : 0));
  // Lo que quede: se respeta lo ya repartido y, para que el que sobra tenga un puesto compatible, se corre a otros
  // por el camino más barato (0 = un puesto que ya jugó, 1 = vecino a la misma altura, 3 = compatible).
  const actual = huecos.map((h) => h.jugador);
  const costo = (id, h) => {
    const ps = jugadas.get(id) || [];
    if (ps.includes(h.pos)) return 0;
    if (!compatible(id, h)) return Infinity;
    const vecino = ps.some(
      (p) =>
        Math.floor(profundidad(p)) === Math.floor(profundidad(h.pos)) &&
        Math.abs(lateral(p) - lateral(h.pos)) <= 1,
    );
    return vecino ? 1 : 3;
  };
  const correr = (id) => {
    // Dijkstra sobre los puestos: entrar a k cuesta lo que le cuesta a quien entra; si k está ocupado, su dueño
    // sigue buscando. Termina en un puesto libre.
    const n = huecos.length,
      dist = new Array(n).fill(Infinity),
      prev = new Array(n).fill(-1),
      hecho = new Array(n).fill(false);
    for (let k = 0; k < n; k++) dist[k] = costo(id, huecos[k]) + 0.1;
    for (;;) {
      let u = -1;
      for (let k = 0; k < n; k++) if (!hecho[k] && dist[k] < Infinity && (u < 0 || dist[k] < dist[u])) u = k;
      if (u < 0) return false;
      hecho[u] = true;
      if (actual[u] == null) {
        // Aplicar el camino: cada dueño pasa al siguiente puesto.
        let k = u;
        while (prev[k] >= 0) {
          actual[k] = actual[prev[k]];
          k = prev[k];
        }
        actual[k] = id;
        return true;
      }
      for (let k = 0; k < n; k++) {
        if (hecho[k]) continue;
        const d = dist[u] + costo(actual[u], huecos[k]) + 0.1;
        if (d < dist[k]) {
          dist[k] = d;
          prev[k] = u;
        }
      }
    }
  };
  for (const id of elegidos) if (!actual.includes(id)) correr(id);
  for (const id of elegidos)
    if (!actual.includes(id)) {
      const k = actual.indexOf(null);
      if (k >= 0) actual[k] = id;
    }
  huecos.forEach((h, k) => (h.jugador = actual[k]));
  const rojaUltimo = new Set(L[0].rojas || []);
  const xi = huecos
    .filter((h) => h.jugador)
    .map((h) => {
      const j = datos.get(h.jugador);
      return {
        id: j.id,
        nombre: j.nombre,
        corto: j.corto,
        dorsal: j.dorsal,
        ...(j.foto ? { foto: j.foto } : {}),
        pos: h.pos,
        lugar: h.lugar,
        veces: veces.get(j.id) || 0,
        ...(rojaUltimo.has(j.id) ? { rojaPrevia: true } : {}),
      };
    });
  return { formacion, xi, de: L.length };
}

// ---------- Datos guardados ----------
async function resumen(id, fetchImpl, segundos) {
  const k = "sum:" + id,
    hit = memoria.get(k);
  if (hit && hit.hasta > Date.now()) return hit.v;
  const v = await pedir(ESPN + "summary?event=" + encodeURIComponent(id), fetchImpl);
  memoria.set(k, { v, hasta: Date.now() + segundos * 1000 });
  if (memoria.size > 200) memoria.delete(memoria.keys().next().value);
  return v;
}
// Onces de un partido ya jugado (no cambian): memoria → almacén → ESPN.
async function oncesJugado(id, { store, fetchImpl }) {
  const k = "xi2:" + id; // V116: con los números de cada jugador
  let v = memoria.get(k)?.v;
  if (!v && store) v = await store.get(k).catch(() => null);
  if (!v) {
    const d = await pedir(ESPN + "summary?event=" + encodeURIComponent(id), fetchImpl);
    v = { liga: txt(d.header?.league?.name), equipos: oncesDe(d) };
    if (store && d.header?.competitions?.[0]?.status?.type?.completed) await store.put(k, v).catch(() => {});
  }
  memoria.set(k, { v, hasta: Infinity });
  return v;
}

// V118 · Banco probable: los que jugaron (o fueron convocados) en esos partidos y no están en el posible once.
// Orden: más titularidades, más veces que entró, más convocatorias, el más reciente. Sin inventar: solo ESPN.
export function bancoProbable(lineups, enOnce, max = 9) {
  const fuera = new Set(enOnce),
    d = new Map();
  lineups.forEach((x, i) => {
    const ver = (j, titular) => {
      if (fuera.has(j.id)) return;
      if (!d.has(j.id)) d.set(j.id, { j, veces: 0, entro: 0, convocado: 0, reciente: i, pos: {} });
      const e = d.get(j.id);
      e.convocado++;
      if (titular) {
        e.veces++;
        e.pos[j.pos] = (e.pos[j.pos] || 0) + 1;
      } else if (j.jugo === "S") e.entro++;
    };
    (x.xi || []).forEach((j) => ver(j, true));
    (x.suplentes || []).forEach((j) => ver(j, false));
  });
  return [...d.values()]
    .sort(
      (a, b) =>
        b.veces - a.veces || b.entro - a.entro || b.convocado - a.convocado || a.reciente - b.reciente,
    )
    .slice(0, max)
    .map((e) => {
      const pos = Object.entries(e.pos).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      return {
        id: e.j.id,
        nombre: e.j.nombre,
        corto: e.j.corto,
        dorsal: e.j.dorsal,
        ...(e.j.foto ? { foto: e.j.foto } : {}),
        ...(pos ? { pos } : {}),
        veces: e.veces,
        entro: e.entro,
        convocado: e.convocado,
      };
    });
}

// Lo que hizo el jugador en cada uno de esos partidos (mismo orden que «base»): null si no jugó.
export function ultimosDelJugador(id, lineups) {
  return lineups.map((x) => {
    const j = [...(x.xi || []), ...(x.suplentes || [])].find((y) => y.id === id);
    if (!j || !(j.jugo || x.xi.includes(j))) return null;
    return { j: j.jugo || "T", ...(j.st || {}) };
  });
}
function equipoFinal(cab, lado) {
  const t = cab[lado];
  return { nombre: t.nombre, escudo: t.escudo, color: t.color };
}
function confirmada(cab, lado, o) {
  return {
    ...equipoFinal(cab, lado),
    tipo: "confirmada",
    formacion: o.formacion,
    filas: filasDe(o.formacion, o.xi),
    suplentes: o.suplentes,
  };
}

export async function alineacionDe(ev, { store, fetchImpl = fetch } = {}) {
  const d = await resumen(ev.id, fetchImpl, ev.completo ? 3600 : ev.estado === "in" ? 30 : 60);
  const cab = cabecera(d),
    onces = oncesDe(d);
  const kickoff = Date.parse(cab.fecha) || Date.now();
  const out = {
    disponible: true,
    fuente: "ESPN",
    id: cab.id,
    liga: cab.liga,
    fecha: cab.fecha,
    estado: cab.estado,
    final: cab.final,
    detalle: cab.detalle,
  };
  for (const lado of ["home", "away"]) {
    const t = cab[lado],
      o = onces[t.id];
    // Sus últimos 3 partidos con alineación (sirven para la posible y para la ficha de cada jugador).
    const previos = ultimosDe(d, t.id, kickoff).slice(0, BASE + 2);
    const lineups = [],
      usados = [];
    for (const p of previos) {
      if (lineups.length >= BASE) break;
      const x = await oncesJugado(p.id, { store, fetchImpl }).catch(() => null);
      const o2 = x?.equipos?.[t.id];
      if (!o2) continue;
      lineups.push({ ...o2, liga: x.liga });
      usados.push({ ...p, liga: x.liga, formacion: o2.formacion });
    }
    const conUlt = (j) => ({ ...j, ult: ultimosDelJugador(j.id, lineups) });
    if (o) {
      const c = confirmada(cab, lado, o);
      out[lado] = {
        ...c,
        filas: c.filas.map((f) => f.map(conUlt)),
        suplentes: c.suplentes.map(conUlt),
        ...(usados.length ? { base: usados } : {}),
      };
      continue;
    }
    if (cab.estado !== "pre") {
      out[lado] = { ...equipoFinal(cab, lado), tipo: "sin-datos", motivo: "ESPN no publicó la alineación." };
      continue;
    }
    const pr = posibleOnce(lineups, cab.liga);
    out[lado] = pr
      ? {
          ...equipoFinal(cab, lado),
          tipo: "posible",
          formacion: pr.formacion,
          filas: filasDe(pr.formacion, pr.xi).map((f) => f.map(conUlt)),
          banco: bancoProbable(
            lineups,
            pr.xi.map((j) => j.id),
          ).map(conUlt),
          de: pr.de,
          base: usados,
        }
      : {
          ...equipoFinal(cab, lado),
          tipo: "sin-datos",
          motivo: "ESPN no tiene alineaciones de sus últimos partidos.",
        };
  }
  return out;
}

// Voltea a los nombres de la app (local/visitante como los escribió la persona).
export function orientarAlineacion(r, invertido) {
  const { home, away, ...resto } = r;
  return {
    ...resto,
    invertido: !!invertido,
    local: invertido ? away : home,
    visitante: invertido ? home : away,
  };
}

export async function alineaciones(request, { store, fetchImpl = fetch } = {}) {
  if (request.method !== "GET") return reply(405, { error: "Usa GET." });
  const p = new URL(request.url).searchParams,
    home = (p.get("home") || "").slice(0, 80),
    away = (p.get("away") || "").slice(0, 80),
    date = p.get("date") || "";
  if (home.length < 2 || away.length < 2 || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return reply(400, { error: "Faltan los equipos o la fecha (AAAA-MM-DD)." });
  try {
    const mejor = await buscarEspn(home, away, date, fetchImpl);
    if (!mejor)
      return reply(200, {
        disponible: false,
        motivo: "ESPN no tiene este partido (o lo nombra distinto).",
      });
    // Lo ya calculado se reutiliza un rato: la posible no cambia hasta que salen los onces (se revisa cada minuto).
    const k = "alin:" + mejor.m.id,
      hit = memoria.get(k);
    let r = hit && hit.hasta > Date.now() ? hit.v : null;
    if (!r) {
      r = await alineacionDe(mejor.m, { store, fetchImpl });
      memoria.set(k, { v: r, hasta: Date.now() + (r.final ? 3600000 : r.estado === "in" ? 30000 : 60000) });
    }
    return reply(200, orientarAlineacion(r, mejor.swapped));
  } catch (e) {
    return reply(502, {
      error:
        e?.name === "TimeoutError"
          ? "ESPN tardó demasiado."
          : "No se pudieron leer las alineaciones: " + (e?.message || ""),
    });
  }
}
