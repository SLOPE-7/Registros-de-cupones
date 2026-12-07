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
      .filter((t) => t.length > 1);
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
            : shared.some((t) => t.length >= 5)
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

// Guarda en el marcador los datos oficiales. Devuelve los jugadores que no se encontraron.
// Marcador armado con los datos oficiales, a partir de «base» (lo que ya había). players: Map(clave → {name}).
function ofBuildStats(base, o, players) {
  const st = JSON.parse(JSON.stringify(base || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} }));
  st.players = st.players || {};
  st.auto = st.auto || {};
  const team = (t) => ({
    goals: Number(t.goles) || 0,
    corners: Number(t.corners) || 0,
    cards: (Number(t.amarillas) || 0) + (Number(t.rojas) || 0),
  });
  st.teams = { home: team(o.local), away: team(o.visitante) };
  for (const k of ["goals", "corners", "cards"]) st[k] = st.teams.home[k] + st.teams.away[k];
  // Goleadores oficiales (los autogoles no son del jugador).
  st.scorers = (o.goles || [])
    .filter((g) => g.jugador && !g.propia && (g.lado === "home" || g.lado === "away"))
    .map((g) => ({
      name: String(g.jugador).slice(0, 60),
      side: g.lado,
      ...(g.penal ? { penal: true } : {}),
    }));
  st.sides = st.sides || {};
  const missing = [];
  const fill = (obj, name, side) => {
    const p = ofFindPlayer(o.jugadores, name, side) || (side ? null : ofFindPlayer(o.jugadores, name));
    if (!p) {
      missing.push(name);
      return null;
    }
    delete obj.off;
    obj.onTarget = Number(p.aPuerta) || 0;
    obj.shots = Math.max(obj.onTarget, Number(p.tiros) || 0);
    obj.cards = (Number(p.amarillas) || 0) + (Number(p.rojas) || 0);
    if (p.paradas != null) obj.saves = Number(p.paradas) || 0;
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
  st.oficial = {
    fuente: o.fuente || "ESPN",
    id: o.id || "",
    liga: o.liga || "",
    nombres: [o.local?.nombre || "", o.visitante?.nombre || ""],
    tiros: { home: Number(o.local?.tiros) || 0, away: Number(o.visitante?.tiros) || 0 },
    aPuerta: { home: Number(o.local?.aPuerta) || 0, away: Number(o.visitante?.aPuerta) || 0 },
    posesion: { home: Number(o.local?.posesion) || 0, away: Number(o.visitante?.posesion) || 0 },
    at: new Date().toISOString(),
  };
  st.updatedAt = st.oficial.at;
  return { st, missing };
}
function ofApplyStats(fk, o) {
  db.stats = db.stats || {};
  const players = typeof statsPlayers === "function" ? statsPlayers(fk) : new Map();
  const { st, missing } = ofBuildStats(db.stats[fk], o, players);
  db.stats[fk] = st;
  return missing;
}

// Resultado de un pick de la IA con los datos oficiales: "won" | "lost" | "void" | null (no se puede saber).
function ofPickResult(pick, o) {
  const f = { home: pick.home, away: pick.away, markets: [] },
    m = { market: pick.mercado, pick: pick.seleccion || "" };
  const spec = outcomeSpec(m, f);
  if (spec) return outcomeResult(spec, Number(o.local.goles) || 0, Number(o.visitante.goles) || 0);
  const info = parseLine(m, f),
    kind = info && statKind(m, f, info);
  if (!kind) return null;
  const names = new Map(kind.type === "player" ? [[kind.playerKey, { name: kind.player.name }]] : []);
  const { st, missing } = ofBuildStats(null, o, names);
  if (missing.length) return null;
  const total = lineValueFromStats(st, kind);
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
    const res = ofPickResult(p, o);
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
  const gh = teamStat(st, "home", "goals"),
    ga = teamStat(st, "away", "goals"),
    open = openCouponIds(),
    by = { won: new Set(), lost: new Set(), void: new Set() };
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => {
      if (fixtureKey(f) !== fk || !open.has(c.id)) return;
      f.markets.forEach((m) => {
        if ((m.settlement || "pending") !== "pending") return;
        const key = marketKey(f, m),
          spec = outcomeSpec(m, f);
        if (spec) return by[outcomeResult(spec, gh, ga)]?.add(key);
        const info = parseLine(m, f);
        // Solo líneas que lee el marcador (un mercado con contador propio no se toca).
        if (!info || !statKind(m, f, info)) return;
        const total = lineValue(f, m, key),
          over = info.dir === "over";
        by[over === total >= info.goal ? "won" : "lost"].add(key);
      });
    }),
  );
  let n = 0;
  for (const status of ["won", "lost", "void"])
    if (by[status].size) {
      n += by[status].size;
      setMarketStatus([...by[status]].join("||"), status);
    }
  return n;
}

// Pide y aplica las estadísticas oficiales de un partido. auto=false: la persona tocó el botón.
async function ofFetch(fk, f, { auto = true } = {}) {
  const iso = scheduleISO(f);
  if (!iso) return { ok: false, motivo: "El partido no tiene fecha." };
  const r = await fetch(
    "/api/estadisticas?" + new URLSearchParams({ home: f.home, away: f.away, date: iso }),
    { cache: "no-store" },
  );
  const o = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(o.error || "No se pudieron leer las estadísticas.");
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
  const score = f.home + " " + o.local.goles + "–" + o.visitante.goles + " " + f.away;
  toast(
    "📊 Estadísticas oficiales: " +
      score +
      (n ? " · " + n + " mercado(s) cerrados" : "") +
      (missing.length ? " · no encontré a " + missing.slice(0, 2).join(", ") : ""),
  );
  return { ok: true, n, missing, auto };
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
    for (const [fk, f] of ofCandidates()) {
      if (i++ >= 3) break;
      await ofFetch(fk, f).catch(() => fail(fk));
    }
    i = 0;
    for (const [gk, g] of ofPickGroups()) {
      if (i++ >= 3) break;
      await ofSettlePicks(gk, g).catch(() => fail(gk));
    }
  } finally {
    ofBusy = false;
  }
}

// En la ficha del partido: aviso de datos oficiales o botón para traerlos.
function oficialNoteHtml(f) {
  if (!f || currentMatchRef?.draft) return "";
  const fk = fixtureKey(f),
    st = db.stats?.[fk];
  if (st?.oficial) {
    const o = st.oficial;
    return (
      '<div class="of-note"><span>📊 Datos oficiales (' +
      esc(o.fuente) +
      ")</span><small>Tiros " +
      o.tiros.home +
      "–" +
      o.tiros.away +
      " · a puerta " +
      o.aPuerta.home +
      "–" +
      o.aPuerta.away +
      (o.posesion.home
        ? " · posesión " + Math.round(o.posesion.home) + "–" + Math.round(o.posesion.away) + " %"
        : "") +
      "</small></div>"
    );
  }
  const k = kickoffDate(f);
  if (!k || Date.now() < k.getTime() + 100 * 60000) return "";
  const t = ofTries()[fk];
  return (
    '<div class="of-note is-ask"><span>📊 ' +
    esc(t?.motivo || "¿Ya terminó? Trae las estadísticas oficiales gratis.") +
    '</span><button type="button" class="btn sm" data-of-fetch="' +
    esc(fk) +
    '">Traer datos</button></div>'
  );
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-of-fetch]");
  if (!b) return;
  const fk = b.dataset.ofFetch,
    f = fixtureByKey(fk);
  if (!f) return;
  b.disabled = true;
  b.textContent = "Buscando…";
  try {
    const r = await ofFetch(fk, f, { auto: false });
    if (!r.ok) toast(r.motivo || "Aún no hay datos.");
  } catch (err) {
    toast(err.message);
  } finally {
    if (document.contains(b)) {
      b.disabled = false;
      b.textContent = "Traer datos";
    }
  }
});

// La nota va arriba del marcador en la ficha del partido.
if (typeof renderMatchDetail === "function") {
  const prevDetail = renderMatchDetail;
  renderMatchDetail = function (...a) {
    const r = prevDetail.apply(this, a);
    try {
      const ref = currentMatchRef,
        f =
          ref && !ref.draft
            ? db.coupons.find((c) => c.id === ref.couponId)?.fixtures?.[Number(ref.fixtureIndex)]
            : null,
        box = document.getElementById("matchModalContent"),
        html = f ? oficialNoteHtml(f) : "";
      document.getElementById("ofNote")?.remove();
      if (html && box) {
        const div = document.createElement("div");
        div.id = "ofNote";
        div.innerHTML = html;
        const tabs = box.querySelector(".match-tabs");
        if (tabs) tabs.after(div);
        else box.prepend(div);
      }
    } catch {}
    return r;
  };
}

setTimeout(ofSweep, 4000);
setInterval(ofSweep, 10 * 60000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") setTimeout(ofSweep, 1500);
});
