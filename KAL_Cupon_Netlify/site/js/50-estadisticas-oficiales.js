// V42 · Estadísticas oficiales al terminar el partido (gratis, de ESPN, por /api/estadisticas).
// Cuando un partido de tus cupones ya terminó, la app pide sus estadísticas finales y:
//   - llena el marcador del partido (goles, córners y tarjetas de cada equipo; remates, remates a puerta,
//     tarjetas y paradas de los jugadores de tus mercados y de los que sigues; goleadores);
//   - cierra solos los mercados pendientes de ese partido (como «🏁 Terminó el partido», sin preguntar);
//   - lo deja guardado en db.stats, así entra en 📒 Tus registros y la IA lo recibe como dato (misRegistros)
//     sin tener que buscarlo en internet.
// Si los nombres no coinciden del todo, no toca nada y lo ofrece en la ficha con un botón.
"use strict";

const OF_KEY = "kal_oficial_intentos"; // { fk: { n, at, motivo } } solo en este teléfono
const OF_ESPERA = 115 * 60000; // se pide 1 h 55 min después del inicio
const OF_DIAS = 7; // partidos de hasta 7 días atrás
const OF_POR_VUELTA = 8; // partidos pedidos por vuelta
let ofBusy = false;

const ofTries = () => {
  try {
    return JSON.parse(localStorage.getItem(OF_KEY) || "{}") || {};
  } catch {
    return {};
  }
};
const ofSaveTries = (t) => {
  try {
    localStorage.setItem(OF_KEY, JSON.stringify(t));
  } catch {}
};

// Partidos (uno por clave) de tus cupones que ya deberían haber terminado y aún no tienen datos oficiales.
function ofCandidates(now = Date.now()) {
  const out = new Map(),
    tries = ofTries();
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => {
      const fk = fixtureKey(f);
      if (out.has(fk) || db.stats?.[fk]?.oficial) return;
      const k = kickoffDate(f),
        iso = scheduleISO(f);
      const t0 = k ? k.getTime() : iso ? new Date(iso + "T23:59:00").getTime() : 0;
      if (!t0 || now < t0 + OF_ESPERA || now - t0 > OF_DIAS * 864e5) return;
      const t = tries[fk];
      // Reintentos: si aún no termina, cada 20 min; si ESPN no lo tiene, cada 6 h y como mucho 3 veces.
      if (t && (t.n >= 3 && !t.pendiente ? true : now - t.at < (t.pendiente ? 20 : 360) * 60000)) return;
      out.set(fk, f);
    }),
  );
  return out;
}

// ¿Qué jugador de la lista oficial es «name»? Compara palabras: "Kang-in Lee" = "Lee Kang-In",
// "Vinícius Jr." ≈ "Vinicius Junior". Devuelve null si hay duda.
function ofFindPlayer(list, name, side) {
  const toks = (s) =>
    crestNorm(s)
      .replace(/-/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1)
      .map((t) => (t === "junior" ? "jr" : t));
  const q = toks(name);
  if (!q.length) return null;
  let best = null,
    bestSc = 0,
    tie = false;
  for (const p of list || []) {
    if (side && p.lado && p.lado !== side) continue;
    const c = toks(p.nombre);
    const shared = q.filter((t) => c.includes(t)),
      sc =
        shared.length === q.length && shared.length === c.length
          ? 3
          : shared.length === Math.min(q.length, c.length)
            ? 2
            : // Solo una parte del nombre: tiene que ser el apellido de alguno de los dos
              // ("Morgan Rogers" no es "Morgan Gibbs-White"; "Abdessamad Ezzalzouli" sí es "Abde Ezzalzouli").
              shared.some((t) => t.length >= 4 && (t === q[q.length - 1] || t === c[c.length - 1]))
              ? 1
              : 0;
    if (sc > bestSc) {
      best = p;
      bestSc = sc;
      tie = false;
    } else if (sc && sc === bestSc) tie = true;
  }
  return best && !tie ? best : null;
}

// Campos de la estadística final de cada equipo (en el orden de la pestaña 🏁 Final).
const FS_ROWS = [
  ["goles", "Goles"],
  ["posesion", "Posesión %"],
  ["tiros", "Tiros"],
  ["aPuerta", "Tiros a puerta"],
  ["corners", "Córners"],
  ["faltas", "Faltas"],
  ["fueras", "Fueras de juego"],
  ["amarillas", "Amarillas"],
  ["rojas", "Rojas"],
  ["paradas", "Paradas"],
];
const ofNum = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// Marcador armado con los datos oficiales, a partir de «base» (lo que ya había). players: Map(clave → {name}).
// Lo que ESPN no trae NO se inventa: se deja lo que había (o nada) y se anota en «faltan».
// Devuelve { st, missing (jugadores no encontrados), faltan (contadores de equipo sin dato) }.
function ofBuildStats(base, o, players) {
  const st = JSON.parse(JSON.stringify(base || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} }));
  st.players = st.players || {};
  st.auto = st.auto || {};
  const prev = st.teams || emptyTeams(),
    faltan = [];
  const team = (t, side) => {
    const am = ofNum(t?.amarillas),
      ro = ofNum(t?.rojas),
      out = { ...prev[side] };
    if (ofNum(t?.goles) != null) out.goals = ofNum(t.goles);
    else faltan.push("goals");
    if (ofNum(t?.corners) != null) out.corners = ofNum(t.corners);
    else faltan.push("corners");
    if (am != null || ro != null) out.cards = cardCount(am, ro);
    else faltan.push("cards");
    return out;
  };
  st.teams = { home: team(o.local, "home"), away: team(o.visitante, "away") };
  for (const k of ["goals", "corners", "cards"]) st[k] = teamStat(st, "home", k) + teamStat(st, "away", k);
  // Goleadores oficiales (los autogoles no son del jugador).
  st.scorers = (o.goles || [])
    .filter((g) => g.jugador && !g.propia && (g.lado === "home" || g.lado === "away"))
    .map((g) => ({
      name: String(g.jugador).slice(0, 60),
      side: g.lado,
      ...(g.min ? { min: String(g.min).slice(0, 10) } : {}),
      ...(g.penal ? { penal: true } : {}),
    }));
  st.sides = st.sides || {};
  const missing = [];
  const fill = (obj, name, side) => {
    const p = ofFindPlayer(o.jugadores, name, side) || (side ? null : ofFindPlayer(o.jugadores, name));
    // No está en la lista oficial, o está pero sin tiros: no se inventa, queda para anotarlo a mano.
    if (!p || (ofNum(p.tiros) == null && ofNum(p.aPuerta) == null)) {
      missing.push(name);
      return p || null;
    }
    delete obj.off;
    obj.onTarget = ofNum(p.aPuerta) ?? 0;
    obj.shots = Math.max(obj.onTarget, ofNum(p.tiros) ?? obj.onTarget);
    if (ofNum(p.amarillas) != null || ofNum(p.rojas) != null)
      obj.cards = cardCount(ofNum(p.amarillas), ofNum(p.rojas));
    if (ofNum(p.paradas) != null) obj.saves = ofNum(p.paradas);
    return p;
  };
  const keys = new Set([...players.keys(), ...Object.keys(st.players)]);
  keys.forEach((pk) => {
    const name = players.get(pk)?.name || st.players[pk]?.name || pk;
    const obj = (st.players[pk] = st.players[pk] || { onTarget: 0, shots: 0 });
    const p = fill(obj, name, st.sides[pk] || "");
    if (p?.lado) st.sides[pk] = p.lado;
    if (obj.sub?.name) fill(obj.sub, obj.sub.name, p?.lado || st.sides[pk] || "");
  });
  st.final = true;
  const mitad = mitadDe(o);
  if (mitad) st.mitad = mitad;
  const eq = (t) => Object.fromEntries(FS_ROWS.map(([k]) => [k, ofNum(t?.[k])]));
  // Solo los que hicieron algo (tiros, gol, asistencia, tarjeta) y los tuyos: ahorra espacio en el teléfono.
  const mineOf = new Set(
    [...players.values()].map((e) => ofFindPlayer(o.jugadores, e.name)?.nombre).filter(Boolean),
  );
  const active = (j) =>
    mineOf.has(j.nombre) ||
    ["goles", "asist", "tiros", "aPuerta", "amarillas", "rojas"].some((x) => (ofNum(j[x]) || 0) > 0);
  const jug = (o.jugadores || [])
    .filter(active)
    .slice(0, 40)
    .map((j) => ({
      n: String(j.nombre || "").slice(0, 50),
      l: j.lado === "away" ? "away" : "home",
      g: ofNum(j.goles),
      a: ofNum(j.asist),
      ti: ofNum(j.tiros),
      p: ofNum(j.aPuerta),
      am: ofNum(j.amarillas),
      r: ofNum(j.rojas),
      ...(/^https:\/\/a\.espncdn\.com\//.test(j.foto || "") ? { f: j.foto } : {}),
    }));
  st.oficial = {
    fuente: o.fuente || "ESPN",
    id: o.id || "",
    liga: o.liga || "",
    nombres: [o.local?.nombre || "", o.visitante?.nombre || ""],
    equipos: { home: eq(o.local), away: eq(o.visitante) },
    jugadores: jug,
    faltan: [...new Set(faltan)],
    noEncontrados: [...new Set(missing)],
    // Compatibilidad (registros y la IA)
    tiros: { home: ofNum(o.local?.tiros), away: ofNum(o.visitante?.tiros) },
    aPuerta: { home: ofNum(o.local?.aPuerta), away: ofNum(o.visitante?.aPuerta) },
    posesion: { home: ofNum(o.local?.posesion), away: ofNum(o.visitante?.posesion) },
    v: 3,
    recortado: 1,
    at: new Date().toISOString(),
  };
  st.updatedAt = st.oficial.at;
  return { st, missing, faltan: st.oficial.faltan };
}
function ofApplyStats(fk, o) {
  db.stats = db.stats || {};
  const players = typeof statsPlayers === "function" ? statsPlayers(fk) : new Map();
  const { st, missing } = ofBuildStats(db.stats[fk], o, players);
  db.stats[fk] = st;
  return missing;
}
// ¿Se puede cerrar esta línea con lo que se sabe? (sin dato oficial ni manual, no)
function ofKnown(st, kind) {
  if (!st?.oficial) return true;
  if (kind.type === "player") {
    const miss = (st.oficial.noEncontrados || []).map(crestNorm);
    return !!st.players?.[kind.playerKey] && !miss.includes(kind.playerKey);
  }
  const manual = st.manual || {};
  const sides = kind.side ? [kind.side] : ["home", "away"];
  const field = { goals: "goles", corners: "corners", cards: "amarillas" }[kind.type];
  return (
    !(st.oficial.faltan || []).includes(kind.type) ||
    sides.every((sd) => manual[sd]?.[field] != null || (kind.type === "cards" && manual[sd]?.rojas != null))
  );
}

// Resultado de un pick de la IA con los datos oficiales: "won" | "lost" | "void" | null (no se puede saber).
function ofPickResult(pick, o) {
  const f = { home: pick.home, away: pick.away, markets: [] },
    m = { market: pick.mercado, pick: pick.seleccion || "" };
  const spec = outcomeSpec(m, f);
  if (spec) {
    const gh = ofNum(o.local?.goles),
      ga = ofNum(o.visitante?.goles);
    return gh == null || ga == null ? null : outcomeResult(spec, gh, ga);
  }
  const info = parseLine(m, f),
    kind = info && statKind(m, f, info);
  if (!kind) return null;
  const names = new Map(kind.type === "player" ? [[kind.playerKey, { name: kind.player.name }]] : []);
  const { st, missing, faltan } = ofBuildStats(null, o, names);
  if (missing.length || (kind.type !== "player" && faltan.includes(kind.type))) return null;
  const total = lineValueFromStats(st, kind);
  ofPickResult.total = total; // el dato real, para comparar con lo que dijo la IA
  return (info.dir === "over") === total >= info.goal ? "won" : "lost";
}

// Picks de la IA pendientes cuyo partido ya terminó, agrupados por partido.
function ofPickGroups(now = Date.now()) {
  const groups = new Map(),
    tries = ofTries();
  (typeof aiPicksList === "function" ? aiPicksList() : []).forEach((p) => {
    if (p.result !== "pending" || !p.home || !p.away || !/^\d{4}-\d{2}-\d{2}$/.test(p.fecha || "")) return;
    const t0 = new Date(p.fecha + "T" + (p.hora || "23:59") + ":00").getTime();
    if (!t0 || now < t0 + OF_ESPERA || now - t0 > OF_DIAS * 864e5) return;
    const gk = "pick|" + crestNorm(p.home) + "|" + crestNorm(p.away) + "|" + p.fecha,
      t = tries[gk];
    if (t && (t.n >= 3 && !t.pendiente ? true : now - t.at < (t.pendiente ? 20 : 360) * 60000)) return;
    if (!groups.has(gk)) groups.set(gk, { home: p.home, away: p.away, fecha: p.fecha, picks: [] });
    groups.get(gk).picks.push(p);
  });
  return groups;
}
async function ofSettlePicks(gk, g) {
  const r = await fetch(
    "/api/estadisticas?" + new URLSearchParams({ home: g.home, away: g.away, date: g.fecha }),
    { cache: "no-store" },
  );
  const o = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(o.error || "Sin datos");
  const tries = ofTries();
  if (!o.disponible) {
    const prev = tries[gk] || { n: 0 };
    tries[gk] = { n: o.pendiente ? prev.n : prev.n + 1, at: Date.now(), pendiente: !!o.pendiente };
    ofSaveTries(tries);
    return 0;
  }
  delete tries[gk];
  ofSaveTries(tries);
  let n = 0;
  const now = new Date().toISOString();
  g.picks.forEach((p) => {
    ofPickResult.total = null;
    const res = ofPickResult(p, o);
    if (Number.isFinite(ofPickResult.total)) p.valorReal = ofPickResult.total;
    if (!res) return;
    p.result = res;
    p.resolvedAt = now;
    p.updated = now;
    p.auto = "ESPN";
    p.marcador = o.local.goles + "-" + o.visitante.goles;
    n++;
  });
  if (n) {
    save();
    renderAll();
    toast(
      "🧪 " +
        n +
        " pick(s) de la IA cerrados con datos oficiales (" +
        g.home +
        " " +
        o.local.goles +
        "–" +
        o.visitante.goles +
        " " +
        g.away +
        ").",
    );
  }
  return n;
}

// Cierra los mercados pendientes del partido con el marcador final (líneas y resultados). Sin preguntar.
function ofSettle(fk) {
  const st = db.stats?.[fk];
  if (!st) return 0;
  st.auto = st.auto || {};
  const gh = teamStat(st, "home", "goals"),
    ga = teamStat(st, "away", "goals"),
    open = openCouponIds(),
    by = { won: new Set(), lost: new Set(), void: new Set() };
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => {
      if (fixtureKey(f) !== fk) return;
      f.markets.forEach((m) => {
        const key = marketKey(f, m),
          now = m.settlement || "pending";
        // Pendiente en un cupón vivo, o marcada sola (en vivo) y ahora se corrige con el dato oficial.
        const auto = now !== "pending" && (st.auto[key] === now || st.autoOf?.[key] === now);
        if (!(now === "pending" && open.has(c.id)) && !auto) return;
        if (halfSpec(m, f)) return; // V135 · van aparte, con el marcador del descanso
        const spec = outcomeSpec(m, f);
        let res = null;
        if (spec) res = ofKnown(st, { type: "goals" }) ? outcomeResult(spec, gh, ga) : null;
        else {
          const info = parseLine(m, f);
          // Solo líneas que lee el marcador (un mercado con contador propio no se toca).
          const kind = info && statKind(m, f, info);
          if (!kind || !ofKnown(st, kind)) return;
          const total = lineValue(f, m, key);
          res = (info.dir === "over") === total >= info.goal ? "won" : "lost";
        }
        if (!res || res === now || !by[res]) return;
        // autoOf: marcado con el dato oficial (st.auto es el de «en vivo», que se desmarca solo si baja el contador).
        (st.autoOf = st.autoOf || {})[key] = res;
        delete st.auto[key];
        by[res].add(key);
      });
    }),
  );
  let n = 0;
  for (const status of ["won", "lost", "void"])
    if (by[status].size) {
      n += by[status].size;
      setMarketStatus([...by[status]].join("||"), status);
    }
  return n + mitadSettle(fk);
}

// V62 · Partidos ya cerrados con la roja contada como 1: se recuentan (roja = 2) y se corrigen las líneas de
// tarjetas que se habían marcado solas con la cuenta vieja. Lo que marcaste distinto a mano no se toca.
function ofRecontarTarjetas() {
  if (!db?.stats || db.tarjetasV62) return 0;
  const cambios = { won: new Set(), lost: new Set() };
  for (const [fk, st] of Object.entries(db.stats)) {
    if (!st?.teams) continue;
    const viejo = {};
    let cambia = false;
    for (const side of SIDES) {
      const am = fsValue(st, side, "amarillas"),
        ro = fsValue(st, side, "rojas");
      viejo[side] = teamStat(st, side, "cards");
      if (ro && (am != null || ro != null) && viejo[side] === (am || 0) + ro) {
        st.teams[side] = { ...st.teams[side], cards: cardCount(am, ro) };
        cambia = true;
      }
    }
    if (!cambia) continue;
    const antes = viejo.home + viejo.away;
    st.cards = teamStat(st, "home", "cards") + teamStat(st, "away", "cards");
    db.coupons.forEach((c) =>
      c.fixtures.forEach((f) => {
        if (fixtureKey(f) !== fk) return;
        f.markets.forEach((m) => {
          const info = parseLine(m, f),
            kind = info && statKind(m, f, info);
          if (!kind || kind.type !== "cards" || !["won", "lost"].includes(m.settlement)) return;
          const tOld = kind.side ? viejo[kind.side] : antes,
            tNew = kind.side ? teamStat(st, kind.side, "cards") : st.cards,
            r = (t) => ((info.dir === "over") === t >= info.goal ? "won" : "lost");
          if (m.settlement === r(tOld) && r(tNew) !== r(tOld)) {
            cambios[r(tNew)].add(marketKey(f, m));
            (st.autoOf = st.autoOf || {})[marketKey(f, m)] = r(tNew);
            if (st.auto) delete st.auto[marketKey(f, m)];
          }
        });
      }),
    );
  }
  db.tarjetasV62 = true;
  let n = 0;
  for (const status of ["won", "lost"])
    if (cambios[status].size) {
      n += cambios[status].size;
      setMarketStatus([...cambios[status]].join("||"), status);
    }
  if (!n) save();
  else toast("🟥 Tarjetas recontadas (la roja cuenta 2): " + n + " línea(s) corregida(s).");
  return n;
}

// Pide y aplica las estadísticas oficiales de un partido. auto=false: la persona tocó el botón.
async function ofTsdbDirecto(f, iso) {
  try {
    const m = await import("./tsdb.mjs");
    const t = await m.buscarTsdb(f.home, f.away, iso, fetch);
    if (t?.final) return t;
    if (t) return { disponible: false, pendiente: true, motivo: "El partido aún no termina." };
  } catch {}
  return null;
}
async function ofFetch(fk, f, { auto = true } = {}) {
  const iso = scheduleISO(f);
  if (!iso) return { ok: false, motivo: "El partido no tiene fecha." };
  const r = await fetch(
    "/api/estadisticas?" + new URLSearchParams({ home: f.home, away: f.away, date: iso }),
    { cache: "no-store" },
  );
  let o = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(o.error || "No se pudieron leer las estadísticas.");
  // V122 · ESPN no lo tiene y el servidor no pudo con TheSportsDB (su clave gratis se satura desde Cloudflare):
  // el teléfono lo pregunta directo (permite CORS). Solo el marcador final; si no está, sigue como antes.
  if (!o.disponible && !o.pendiente && o.respaldo) o = (await ofTsdbDirecto(f, iso)) || o;
  const tries = ofTries();
  if (!o.disponible) {
    const prev = tries[fk] || { n: 0 };
    tries[fk] = {
      n: o.pendiente ? prev.n : prev.n + 1,
      at: Date.now(),
      pendiente: !!o.pendiente,
      motivo: o.motivo,
    };
    ofSaveTries(tries);
    return { ok: false, motivo: o.motivo };
  }
  delete tries[fk];
  ofSaveTries(tries);
  const missing = ofApplyStats(fk, o);
  save();
  const n = ofSettle(fk);
  if (!n) renderAll();
  ofSavePhotos(fk, f);
  const score = f.home + " " + o.local.goles + "–" + o.visitante.goles + " " + f.away;
  if (auto && !n && !missing.length) return { ok: true, n, missing, auto };
  toast(
    "📊 Estadísticas oficiales: " +
      score +
      (n ? " · " + n + " mercado(s) cerrados" : "") +
      // V122 · TheSportsDB solo trae el marcador: los demás mercados quedan para anotarlos a mano.
      (o.soloMarcador
        ? " · " + (o.fuente || "otra fuente") + ": solo el marcador (lo demás, a mano)"
        : missing.length
          ? " · no encontré a " + missing.slice(0, 2).join(", ")
          : ""),
  );
  return { ok: true, n, missing, auto };
}

// Fotos de ESPN: tus jugadores (mercados y los que sigues) sin foto en Logos la toman sola, si la imagen existe.
// V101: también en vivo, con la lista de jugadores de ESPN del momento ({ n, l, f }).
async function ofSavePhotos(fk, f, jugadores) {
  const src = jugadores || db.stats?.[fk]?.oficial?.jugadores;
  if (!src?.some((j) => j.f) || typeof setPlayerPhoto !== "function") return 0;
  const list = src.map((j) => ({ ...j, nombre: j.n, lado: j.l })),
    dir = readCrestDirectory();
  let n = 0;
  for (const [, pl] of statsPlayers(fk)) {
    if (!pl.lines && !pl.tracked) continue;
    const j = ofFindPlayer(list, pl.name);
    if (!j?.f) continue;
    const club = f[j.l === "away" ? "away" : "home"] || "",
      saved = findSavedPlayer(pl.name, club, dir) || findSavedPlayer(j.n, club, dir);
    if (saved && (saved[1].photo || saved[1].url)) continue;
    try {
      if (!(await loadCrestImage(j.f))) continue;
    } catch {
      continue;
    }
    setPlayerPhoto({ name: pl.name, club, photo: j.f, aliases: [j.n] });
    n++;
  }
  if (n) renderAll();
  return n;
}
// Partidos que ya tenían datos oficiales sin fotos (antes de la V45): se piden una vez más solo por las fotos.
async function ofPhotoRefresh(max = 4) {
  const now = Date.now();
  let i = 0;
  for (const c of db.coupons)
    for (const f of c.fixtures) {
      const fk = fixtureKey(f),
        of = db.stats?.[fk]?.oficial;
      if (!of || of.v >= 3 || i >= max) continue;
      const k = kickoffDate(f);
      if (k && now - k.getTime() > OF_DIAS * 864e5) {
        of.v = 3;
        continue;
      }
      i++;
      try {
        const r = await fetch(
          "/api/estadisticas?" + new URLSearchParams({ home: f.home, away: f.away, date: scheduleISO(f) }),
          { cache: "no-store" },
        );
        const o = await r.json();
        if (!o.disponible) {
          of.v = 3;
          continue;
        }
        const fotos = new Map(
          (o.jugadores || []).filter((j) => j.foto).map((j) => [crestNorm(j.nombre), j.foto]),
        );
        of.jugadores.forEach((j) => {
          const u = fotos.get(crestNorm(j.n));
          if (u && /^https:\/\/a\.espncdn\.com\//.test(u)) j.f = u;
        });
        of.v = 3;
        save();
        await ofSavePhotos(fk, f);
      } catch {}
    }
  if (i) renderAll();
}

// Revisa los partidos terminados (al abrir la app y cada 10 min). Como mucho 3 por vuelta.
async function ofSweep() {
  if (ofBusy || !navigator.onLine || !db?.coupons) return;
  ofBusy = true;
  try {
    const fail = (k) => {
      const tries = ofTries();
      tries[k] = { n: (tries[k]?.n || 0) + 1, at: Date.now() };
      ofSaveTries(tries);
    };
    let i = 0;
    const cands = ofCandidates();
    for (const [fk, f] of cands) {
      if (i++ >= OF_POR_VUELTA) break;
      await ofFetch(fk, f).catch(() => fail(fk));
    }
    // Quedan más (ayer y hoy, con muchos partidos): otra vuelta en 1 minuto, no en 10.
    if (cands.size > OF_POR_VUELTA) setTimeout(ofSweep, 60000);
    await ofPhotoRefresh();
    i = 0;
    for (const [gk, g] of ofPickGroups()) {
      if (i++ >= 3) break;
      await ofSettlePicks(gk, g).catch(() => fail(gk));
    }
  } finally {
    ofBusy = false;
  }
}

// ---------- Pestaña 🏁 Final de la ficha del partido ----------
// Valor de una estadística de equipo: lo que anotaste a mano > dato oficial > tu marcador (si cerraste el partido).
// null = no se sabe (se muestra «—» y se puede anotar). Nunca se inventa un 0.
function fsValue(st, side, k) {
  if (!st) return null;
  const man = ofNum(st.manual?.[side]?.[k]);
  if (man != null) return man;
  const of = st.oficial;
  if (of?.equipos) {
    const v = ofNum(of.equipos[side]?.[k]);
    if (v != null) return v;
  } else if (of && of[k]) {
    const v = ofNum(of[k][side]);
    if (v != null) return v;
  }
  const marc = { goles: "goals", corners: "corners" }[k];
  if (marc && (st.final || of) && !(of?.faltan || []).includes(marc)) return teamStat(st, side, marc);
  return null;
}
const fsFixture = () => {
  const ref = currentMatchRef;
  return ref && !ref.draft
    ? db.coupons.find((c) => c.id === ref.couponId)?.fixtures?.[Number(ref.fixtureIndex)] || null
    : null;
};

// Foto del jugador (ESPN o la guardada en Logos); sin foto, sus iniciales.
let fsMoreOpen = false;
document.addEventListener(
  "toggle",
  (e) => {
    if (e.target?.matches?.("[data-fs-more]")) fsMoreOpen = e.target.open;
  },
  true,
);
function fsAvatar(url, name) {
  const ini = esc(
    String(name || "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase(),
  );
  return (
    '<span class="fs-ava" aria-hidden="true"><b>' +
    ini +
    "</b>" +
    (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" onerror="this.remove()">' : "") +
    "</span>"
  );
}
function finalStatsHtml(f) {
  const fk = fixtureKey(f),
    st = db.stats?.[fk],
    of = st?.oficial,
    k = kickoffDate(f),
    started = !k || Date.now() >= k.getTime(),
    over = !k || Date.now() >= k.getTime() + 100 * 60000;
  if (!started && !st?.final)
    return '<div class="fs-empty">🏁 Aquí verás la estadística final cuando termine el partido.</div>';
  const gh = fsValue(st, "home", "goles"),
    ga = fsValue(st, "away", "goles");
  const cell = (side, key, v) =>
    '<button type="button" class="fs-v' +
    (v == null ? " is-miss" : "") +
    (st?.manual?.[side]?.[key] != null ? " is-man" : "") +
    '" data-fs-edit="' +
    side +
    "|" +
    key +
    '" data-fs-fk="' +
    esc(fk) +
    '" aria-label="Anotar ' +
    esc(key) +
    '">' +
    (v == null ? "—" : key === "posesion" ? Math.round(v) + "%" : v) +
    "</button>";
  const rows = FS_ROWS.map(([key, label]) => {
    const h = fsValue(st, "home", key),
      a = fsValue(st, "away", key),
      tot = (h || 0) + (a || 0),
      bar =
        h != null && a != null && tot > 0
          ? '<div class="fs-bar"><i style="width:' +
            Math.round((h / tot) * 100) +
            '%"></i><b style="width:' +
            Math.round((a / tot) * 100) +
            '%"></b></div>'
          : h != null && a != null
            ? '<div class="fs-bar is-zero"><i></i><b></b></div>'
            : "";
    return (
      '<div class="fs-row" data-k="' +
      key +
      '">' +
      cell("home", key, h) +
      '<div class="fs-mid"><span>' +
      label +
      "</span>" +
      bar +
      "</div>" +
      cell("away", key, a) +
      "</div>"
    );
  }).join("");
  const anyMiss = FS_ROWS.some(
    ([key]) => fsValue(st, "home", key) == null || fsValue(st, "away", key) == null,
  );
  const src = of
    ? '<span class="fs-src is-of">📊 Oficial · ' + esc(of.fuente || "ESPN") + "</span>"
    : st?.manual || st?.final
      ? '<span class="fs-src">✍️ Anotado por ti</span>'
      : "";
  const t = ofTries()[fk];
  const fetchBtn =
    !of && over
      ? '<div class="fs-ask"><span>' +
        esc(t?.motivo || "Trae las estadísticas oficiales gratis (ESPN).") +
        '</span><button type="button" class="btn sm" data-of-fetch="' +
        esc(fk) +
        '">Traer datos</button></div>'
      : "";
  // Goles (oficiales o los que anotaste)
  const scorers = (st?.scorers || [])
    .map(
      (s) =>
        "<li>⚽ " +
        (s.min ? "<small>" + esc(s.min) + "</small> " : "") +
        esc(s.name) +
        (s.penal ? " <small>(pen.)</small>" : "") +
        " <em>" +
        esc(s.side === "away" ? f.away : f.home) +
        "</em></li>",
    )
    .join("");
  // Tus jugadores: los de tus mercados y los que sigues.
  // Solo los de tus mercados y los que sigues (los goleadores de otros van en «Más jugadores»).
  const mine = new Map(
      [...(typeof statsPlayers === "function" ? statsPlayers(fk) : new Map())].filter(
        ([, e]) => e.lines || e.tracked,
      ),
    ),
    miss = (of?.noEncontrados || []).map(crestNorm),
    taken = new Set();
  const pcell = (pk, key, v, unknown) =>
    '<button type="button" class="fs-v' +
    (unknown ? " is-miss" : "") +
    '" data-fs-player="' +
    esc(pk) +
    "|" +
    key +
    '" data-fs-fk="' +
    esc(fk) +
    '">' +
    (unknown ? "—" : v) +
    "</button>";
  const myRows = [...mine.entries()]
    .map(([pk, pl]) => {
      const p = st?.players?.[pk],
        unknown = !p || (of && miss.includes(pk)) || (!of && !st?.final && !p),
        ofp =
          of && !miss.includes(pk)
            ? ofFindPlayer(
                of.jugadores?.map((j) => ({ ...j, nombre: j.n, lado: j.l })),
                pl.name,
              )
            : null,
        goals = ofp?.g ?? (st?.scorers || []).filter((s) => crestNorm(s.name) === pk).length;
      if (ofp) taken.add(crestNorm(ofp.n));
      return (
        '<div class="fs-prow"><span class="fs-pname">' +
        fsAvatar(ofp?.f || resolveImage(pl.photo || ""), pl.name) +
        '<span class="fs-pinfo"><span>' +
        esc(pl.name) +
        "</span>" +
        (of && miss.includes(pk) ? '<small class="fs-nf">no encontrado</small>' : "") +
        "</span></span>" +
        '<span class="fs-v is-ro">' +
        (unknown && !goals ? "—" : goals) +
        "</span>" +
        pcell(pk, "shots", p ? shotsOf(p) : 0, unknown) +
        pcell(pk, "onTarget", Number(p?.onTarget) || 0, unknown) +
        pcell(pk, "cards", Number(p?.cards) || 0, unknown || p?.cards == null) +
        "</div>"
      );
    })
    .join("");
  // Destacados oficiales (los que más tiraron o marcaron) que no son tuyos.
  const others = (of?.jugadores || [])
    .filter(
      (j) =>
        !mine.has(crestNorm(j.n)) &&
        !taken.has(crestNorm(j.n)) &&
        ((j.g || 0) > 0 || (j.ti || 0) >= 2 || (j.r || 0) > 0),
    )
    .sort((x, y) => (y.g || 0) - (x.g || 0) || (y.ti || 0) - (x.ti || 0))
    .slice(0, 10)
    .map(
      (j) =>
        '<div class="fs-prow is-ro"><span class="fs-pname">' +
        fsAvatar(j.f, j.n) +
        '<span class="fs-pinfo"><span>' +
        esc(j.n) +
        " <small>" +
        esc(j.l === "away" ? f.away : f.home) +
        '</small></span><button type="button" class="fs-follow" data-fs-follow="' +
        esc(fk) +
        '" data-fs-name="' +
        esc(j.n) +
        '">＋ Seguir</button></span></span>' +
        ["g", "ti", "p"].map((x) => '<span class="fs-v is-ro">' + (j[x] ?? "—") + "</span>").join("") +
        '<span class="fs-v is-ro">' +
        (j.am == null && j.r == null ? "—" : (j.am || 0) + (j.r || 0)) +
        "</span></div>",
    )
    .join("");
  const phead =
    '<div class="fs-prow fs-phead"><span class="fs-pname"></span><span>Goles</span><span>Tiros</span><span>A puerta</span><span>Tarj.</span></div>';
  return (
    '<section class="fs">' +
    '<div class="fs-meta">' +
    (gh != null && ga != null ? "<b>Final " + gh + " – " + ga + "</b>" : "") +
    src +
    (of?.liga ? "<small>" + esc(of.liga) + "</small>" : "") +
    "</div>" +
    fetchBtn +
    '<div class="fs-table">' +
    rows +
    "</div>" +
    (anyMiss
      ? '<p class="fs-hint">«—» = no hay dato' +
        (of ? " en " + esc(of.fuente || "ESPN") : "") +
        ". No se inventa: tócalo para anotarlo a mano.</p>"
      : '<p class="fs-hint">Toca cualquier número para corregirlo.</p>') +
    (scorers ? '<h4 class="fs-h">Goles</h4><ul class="fs-goals">' + scorers + "</ul>" : "") +
    (myRows
      ? '<h4 class="fs-h">Tus jugadores</h4><div class="fs-players">' + phead + myRows + "</div>"
      : "") +
    (others
      ? '<details class="fs-more" data-fs-more' +
        (fsMoreOpen ? " open" : "") +
        "><summary>Más jugadores (" +
        esc(of.fuente || "ESPN") +
        ')</summary><div class="fs-players">' +
        phead +
        others +
        "</div></details>"
      : "") +
    "</section>"
  );
}

// Anotar a mano un dato de equipo.
function fsEditTeam(fk, side, key) {
  const f = fixtureByKey(fk);
  if (!f) return;
  db.stats = db.stats || {};
  const st = (db.stats[fk] = db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} });
  const label = (FS_ROWS.find((r) => r[0] === key) || [key, key])[1],
    cur = fsValue(st, side, key);
  const a = prompt(
    label + " de " + (side === "home" ? f.home : f.away) + " (deja vacío para borrar):",
    cur == null ? "" : String(cur),
  );
  if (a === null) return;
  const v = a.trim() === "" ? null : Number(a.replace(",", "."));
  if (v != null && !(Number.isFinite(v) && v >= 0 && v <= (key === "posesion" ? 100 : 99)))
    return toast("Escribe un número válido.");
  st.manual = st.manual || {};
  st.manual[side] = { ...(st.manual[side] || {}) };
  if (v == null) delete st.manual[side][key];
  else st.manual[side][key] = v;
  // Goles, córners y tarjetas también mueven el marcador (y las líneas de tus cupones).
  st.teams = st.teams || emptyTeams();
  if (key === "goles" && v != null) st.teams[side] = { ...st.teams[side], goals: v };
  if (key === "corners" && v != null) st.teams[side] = { ...st.teams[side], corners: v };
  if (key === "amarillas" || key === "rojas") {
    const am = fsValue(st, side, "amarillas"),
      ro = fsValue(st, side, "rojas");
    if (am != null || ro != null) st.teams[side] = { ...st.teams[side], cards: cardCount(am, ro) };
  }
  for (const k of ["goals", "corners", "cards"]) st[k] = teamStat(st, "home", k) + teamStat(st, "away", k);
  st.updatedAt = new Date().toISOString();
  fsAfterEdit(fk);
}
// Anotar a mano un dato de uno de tus jugadores.
function fsEditPlayer(fk, pk, key) {
  db.stats = db.stats || {};
  const st = (db.stats[fk] = db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} });
  st.players = st.players || {};
  const name = statsPlayers(fk).get(pk)?.name || pk,
    p = (st.players[pk] = st.players[pk] || { onTarget: 0, shots: 0 });
  const label = { shots: "Tiros (remates totales)", onTarget: "Tiros a puerta", cards: "Tarjetas" }[key];
  const cur = key === "shots" ? shotsOf(p) : Number(p[key]) || 0;
  const a = prompt(label + " de " + name + ":", String(cur));
  if (a === null) return;
  const v = Number(a.trim().replace(",", "."));
  if (!(Number.isInteger(v) && v >= 0 && v <= 30)) return toast("Escribe un número entero.");
  delete p.off;
  if (key === "onTarget") {
    p.onTarget = v;
    p.shots = Math.max(v, shotsOf(p));
  } else if (key === "shots") p.shots = Math.max(v, Number(p.onTarget) || 0);
  else p.cards = v;
  // Ya no falta: lo anotaste tú.
  if (st.oficial?.noEncontrados)
    st.oficial.noEncontrados = st.oficial.noEncontrados.filter((n) => crestNorm(n) !== pk);
  st.updatedAt = new Date().toISOString();
  fsAfterEdit(fk);
}
// «＋ Seguir» desde «Más jugadores»: pasa a «Tus jugadores» con sus números oficiales.
function fsFollow(fk, name) {
  const st = db.stats?.[fk],
    j = (st?.oficial?.jugadores || []).find((x) => x.n === name);
  if (!st || !j) return;
  const pk = playerKeyOf(j.n),
    side = j.l === "away" ? "away" : "home";
  st.tracked = Array.isArray(st.tracked) ? st.tracked : [];
  if (!st.tracked.some((t) => playerKeyOf(t.name) === pk)) st.tracked.push({ name: j.n.slice(0, 60), side });
  st.sides = { ...(st.sides || {}), [pk]: side };
  st.players = st.players || {};
  const p = (st.players[pk] = st.players[pk] || {});
  if (j.ti != null) p.shots = j.ti;
  if (j.p != null) p.onTarget = j.p;
  if (j.am != null || j.r != null) p.cards = (j.am || 0) + (j.r || 0);
  st.updatedAt = new Date().toISOString();
  followInSeguimiento(j.n);
  save();
  renderAll();
  toast("⭐ Siguiendo a " + j.n + ". Ya está en «Tus jugadores», en Logos y en Seguimiento.");
}
function fsAfterEdit(fk) {
  const st = db.stats[fk];
  // Con el partido cerrado (datos oficiales o «Terminó el partido»), lo anotado cierra las líneas que faltaban.
  if (st.final || st.oficial) {
    save();
    if (!ofSettle(fk)) renderAll();
  } else applyStatsToLines(fk);
}

document.addEventListener("click", async (e) => {
  const ed = e.target.closest("[data-fs-edit]");
  if (ed) {
    const [side, key] = ed.dataset.fsEdit.split("|");
    return fsEditTeam(ed.dataset.fsFk, side, key);
  }
  const fw = e.target.closest("[data-fs-follow]");
  if (fw) return fsFollow(fw.dataset.fsFollow, fw.dataset.fsName);
  const ep = e.target.closest("[data-fs-player]");
  if (ep) {
    const [pk, key] = ep.dataset.fsPlayer.split("|");
    return fsEditPlayer(ep.dataset.fsFk, pk, key);
  }
  const b = e.target.closest("[data-of-fetch]");
  if (!b) return;
  const fk = b.dataset.ofFetch,
    f = fixtureByKey(fk);
  if (!f) return;
  b.disabled = true;
  b.textContent = "Buscando…";
  try {
    const r = await ofFetch(fk, f, { auto: false });
    if (!r.ok) {
      toast(r.motivo || "Aún no hay datos.");
      if (currentMatchRef) renderMatchDetail();
    }
  } catch (err) {
    toast(err.message);
  } finally {
    if (document.contains(b)) {
      b.disabled = false;
      b.textContent = "Traer datos";
    }
  }
});

// La pestaña 🏁 Final usa el panel de la ficha.
{
  const prevPanel = renderMatchDataPanel;
  renderMatchDataPanel = function (tab, f, merged) {
    if (tab === "final") return finalStatsHtml(f);
    return prevPanel.apply(this, arguments);
  };
}

setTimeout(() => {
  try {
    ofRecontarTarjetas();
  } catch {}
  ofSweep();
}, 4000);
setInterval(ofSweep, 5 * 60000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") setTimeout(ofSweep, 1500);
});
