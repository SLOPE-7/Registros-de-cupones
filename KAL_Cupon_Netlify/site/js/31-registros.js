// Registros propios (V18): lo que anotas en el marcador de cada partido se convierte en el historial de cada
// equipo/selección y de cada jugador, con sus promedios.
// - No se guarda nada nuevo: se calcula a partir del marcador de cada partido (db.stats) y de tus cupones.
// - Equipo: goles a favor/en contra, córners y tarjetas por partido registrado.
// - Jugador: remates, remates a puerta y goles, ligado al equipo con el que jugó (club o selección) y a la
//   competición. El equipo sale del código del mercado ("(FRA)", "(RMD)") o del goleador anotado.
// - Goleadores: en cada partido puedes anotar quién hizo cada gol.
// - El Analista recibe los registros de los equipos y jugadores del cupón.
"use strict";

const REC_LAST = 5; // los promedios usan los últimos 5 partidos registrados
let recordsCache = null;

function buildRecords() {
  if (recordsCache && recordsCache.at === db.savedAt && recordsCache.n === db.coupons.length)
    return recordsCache.data;
  const teams = new Map(),
    players = new Map();
  // Jugadores con mercado en cada partido (para saber su equipo).
  const bets = new Map(); // fk → Map(playerKey → { name, side })
  const fixtures = new Map(); // fk → fixture
  db.coupons.forEach((c) =>
    (c.fixtures || []).forEach((f) => {
      const fk = fixtureKey(f);
      if (!fixtures.has(fk)) fixtures.set(fk, f);
      f.markets.forEach((m) => {
        const b = parsePlayerBet(m, f);
        if (!b?.name) return;
        const side = playerClubForCode(b.code, f).side || "";
        if (!bets.has(fk)) bets.set(fk, new Map());
        const k = crestNorm(b.name);
        if (!bets.get(fk).has(k) || (side && !bets.get(fk).get(k).side))
          bets.get(fk).set(k, { name: b.name, side, stats: bets.get(fk).get(k)?.stats || new Set() });
        const sk = statKind(m, f);
        if (sk?.type === "player") bets.get(fk).get(k).stats.add(sk.stat);
      });
    }),
  );
  const addTeam = (name, e) => {
    const k = recTeamKey(name);
    if (!k) return;
    if (!teams.has(k))
      teams.set(k, { key: k, name, tipo: findCountryLocal(name) ? "selección" : "club", matches: [] });
    const t = teams.get(k);
    // "Real Betis" y "Betis" son el mismo equipo: se queda el nombre más completo.
    if (String(name).length > String(t.name).length) t.name = name;
    t.matches.push(e);
  };
  const addPlayer = (name, e) => {
    const k = crestNorm(name);
    if (!k) return;
    if (!players.has(k)) players.set(k, { key: k, name, matches: [] });
    players.get(k).matches.push(e);
  };
  for (const [fk, f] of fixtures) {
    const st = db.stats?.[fk];
    if (!st) continue;
    const fecha = scheduleISO(f) || "",
      comp = canonicalCompetition(f.competition || f.league) || "";
    // Solo partidos ya cerrados: con "Terminó el partido" o de un día anterior. Uno en juego no cuenta todavía.
    if (!st.final && !(fecha && fecha < localISODate())) continue;
    const v = (side, type) => teamStat(st, side, type);
    const gh = v("home", "goals"),
      ga = v("away", "goals");
    const goalsKnown = !!st.final || gh + ga > 0,
      cornersKnown = v("home", "corners") + v("away", "corners") > 0,
      cardsKnown = v("home", "cards") + v("away", "cards") > 0;
    if (goalsKnown || cornersKnown || cardsKnown)
      for (const side of SIDES) {
        const other = side === "home" ? "away" : "home";
        addTeam(f[side], {
          fk,
          fecha,
          competicion: comp,
          rival: f[other],
          local: side === "home",
          ...(goalsKnown ? { gf: v(side, "goals"), gc: v(other, "goals") } : {}),
          ...(cornersKnown ? { cf: v(side, "corners"), cc: v(other, "corners") } : {}),
          ...(cardsKnown ? { tf: v(side, "cards"), tc: v(other, "cards") } : {}),
          // Datos oficiales (ESPN): tiros y tiros a puerta del equipo y del rival.
          ...(st.oficial && st.oficial.tiros?.[side] != null && st.oficial.tiros?.[other] != null
            ? { sf: st.oficial.tiros[side], sc: st.oficial.tiros[other] }
            : {}),
          ...(st.oficial && st.oficial.aPuerta?.[side] != null && st.oficial.aPuerta?.[other] != null
            ? { pf: st.oficial.aPuerta[side], pc: st.oficial.aPuerta[other] }
            : {}),
          ...(st.oficial ? { oficial: true } : {}),
        });
      }
    // Jugadores: remates del marcador y goles anotados.
    const scorers = Array.isArray(st.scorers) ? st.scorers : [];
    const inMatch = new Map(bets.get(fk) || []);
    (st.tracked || []).forEach((t) => {
      const k = crestNorm(t.name);
      if (k) inMatch.set(k, { name: t.name, side: t.side, tracked: true });
    });
    // Goleadores anotados a mano; los de ESPN solo cuentan para tus jugadores (no crean fichas nuevas).
    if (!st.oficial)
      scorers.forEach((s) => {
        const k = crestNorm(s.name);
        if (k && !inMatch.has(k)) inMatch.set(k, { name: s.name, side: s.side });
      });
    for (const [k, info] of inMatch) {
      const p = st.players?.[k];
      const shots = p ? shotsOf(p) : 0,
        onT = p ? Number(p.onTarget) || 0 : 0;
      const hasBet = bets.get(fk)?.has(k);
      const shotsKnown = shots > 0 || (!!st.final && (hasBet || info.tracked) && !!p);
      const goles = scorers.filter((s) => crestNorm(s.name) === k).length;
      const side = st.sides?.[k] || info.side || scorers.find((s) => crestNorm(s.name) === k)?.side || "";
      // Tarjetas y paradas: se conocen si se anotaron, o si el partido cerró y el jugador tenía ese mercado.
      const knownStat = (stat) =>
        (Number(p?.[stat]) || 0) > 0 ||
        (!!st.final &&
          !!p &&
          (!!info.stats?.has(stat) || p[stat] != null || (!!info.tracked && stat === "cards")));
      const cardsKnown = knownStat("cards"),
        savesKnown = knownStat("saves");
      if (!shotsKnown && !goles && !cardsKnown && !savesKnown) continue;
      const equipo = side ? f[side] : "";
      addPlayer(info.name, {
        fk,
        fecha,
        competicion: comp,
        equipo,
        tipo: equipo ? (findCountryLocal(equipo) ? "selección" : "club") : "",
        rival: side ? f[side === "home" ? "away" : "home"] : "",
        ...(shotsKnown ? { remates: shots, aPuerta: onT } : {}),
        ...(p?.sub?.name ? { suplente: p.sub.name } : {}),
        ...(shotsKnown && p?.sub
          ? { rematesConSup: shots + shotsOf(p.sub), aPuertaConSup: onT + (Number(p.sub.onTarget) || 0) }
          : {}),
        ...(cardsKnown ? { tarjetas: Number(p?.cards) || 0 } : {}),
        ...(savesKnown ? { paradas: Number(p?.saves) || 0 } : {}),
        ...(scorers.length ? { goles } : {}),
      });
    }
  }
  const byDate = (a, b) => String(b.fecha).localeCompare(String(a.fecha));
  teams.forEach((t) => t.matches.sort(byDate));
  players.forEach((p) => p.matches.sort(byDate));
  const data = { teams, players };
  recordsCache = { at: db.savedAt, n: db.coupons.length, data };
  return data;
}
// Promedio de un dato en los últimos partidos donde se registró.
function recAvg(matches, field, last = REC_LAST) {
  const xs = matches.filter((m) => m[field] != null).slice(0, last);
  if (!xs.length) return null;
  return { n: xs.length, prom: Math.round((xs.reduce((s, m) => s + m[field], 0) / xs.length) * 100) / 100 };
}
// Clave de equipo para los registros: sin "FC", "Real", "Club"… ("Real Betis" = "Betis").
const REC_TEAM_NOISE = new Set(["real", "club", "cd", "ud", "rc", "rcd", "sd", "ca", "ss", "us", "ssc"]);
function recTeamKey(name) {
  const k = teamEventKey(name)
    .split(" ")
    .filter((t) => t && !REC_TEAM_NOISE.has(t))
    .join(" ");
  return k || crestNorm(name);
}
const teamRecord = (name) => buildRecords().teams.get(recTeamKey(name)) || null;
const playerRecord = (name) => buildRecords().players.get(crestNorm(name)) || null;

function teamSummary(t) {
  const a = (f) => recAvg(t.matches, f);
  return {
    equipo: t.name,
    tipo: t.tipo,
    partidosRegistrados: t.matches.length,
    golesFavor: a("gf"),
    golesContra: a("gc"),
    cornersFavor: a("cf"),
    cornersContra: a("cc"),
    tarjetas: a("tf"),
  };
}
function playerSummary(p) {
  const groups = new Map();
  p.matches.forEach((m) => {
    const k = m.equipo ? recTeamKey(m.equipo) : "";
    if (!groups.has(k)) groups.set(k, { equipo: m.equipo || "", tipo: m.tipo || "", matches: [] });
    const g = groups.get(k);
    if (String(m.equipo || "").length > g.equipo.length) g.equipo = m.equipo;
    if (!g.tipo && m.tipo) g.tipo = m.tipo;
    g.matches.push(m);
  });
  // Partidos sin equipo anotado: si el jugador solo tiene un club registrado, son de ese club.
  const sinEquipo = groups.get("");
  if (sinEquipo) {
    const clubes = [...groups.entries()].filter(([k, g]) => k && g.tipo !== "selección");
    if (clubes.length === 1) {
      clubes[0][1].matches.push(...sinEquipo.matches);
      groups.delete("");
    } else sinEquipo.equipo = "Sin equipo anotado";
  }
  return {
    jugador: p.name,
    partidosRegistrados: p.matches.length,
    remates: recAvg(p.matches, "remates"),
    aPuerta: recAvg(p.matches, "aPuerta"),
    tarjetas: recAvg(p.matches, "tarjetas"),
    paradas: recAvg(p.matches, "paradas"),
    goles: p.matches.reduce((s, m) => s + (m.goles || 0), 0),
    porEquipo: [...groups.values()].map((g) => ({
      equipo: g.equipo,
      tipo: g.tipo,
      partidos: g.matches.length,
      remates: recAvg(g.matches, "remates"),
      aPuerta: recAvg(g.matches, "aPuerta"),
      tarjetas: recAvg(g.matches, "tarjetas"),
      paradas: recAvg(g.matches, "paradas"),
      goles: g.matches.reduce((s, m) => s + (m.goles || 0), 0),
    })),
  };
}

// ---------- Lo que recibe el Analista ----------
function recordsPayload(fixtures) {
  const equipos = [],
    jugadores = [],
    seenT = new Set(),
    seenP = new Set();
  const short = (x) => (x ? x.prom + " (" + x.n + " partidos)" : undefined);
  (fixtures || []).forEach((f) => {
    [f.home, f.away].forEach((name) => {
      const t = teamRecord(name);
      if (!t || seenT.has(t.key)) return;
      seenT.add(t.key);
      const s = teamSummary(t);
      equipos.push({
        equipo: s.equipo,
        tipo: s.tipo,
        partidosRegistrados: s.partidosRegistrados,
        promedios: {
          golesFavor: short(s.golesFavor),
          golesContra: short(s.golesContra),
          cornersFavor: short(s.cornersFavor),
          cornersContra: short(s.cornersContra),
          tarjetas: short(s.tarjetas),
        },
        ultimos: t.matches.slice(0, REC_LAST).map((m) => ({
          fecha: m.fecha,
          competicion: m.competicion || undefined,
          rival: m.rival,
          condicion: m.local ? "local" : "visitante",
          marcador: m.gf != null ? m.gf + "-" + m.gc : undefined,
          corners: m.cf != null ? m.cf + "-" + m.cc : undefined,
          tarjetas: m.tf != null ? m.tf + "-" + m.tc : undefined,
          tiros: m.sf != null ? m.sf + "-" + m.sc : undefined,
          tirosAPuerta: m.pf != null ? m.pf + "-" + m.pc : undefined,
          oficial: m.oficial || undefined,
        })),
      });
    });
    (f.markets || []).forEach((m) => {
      const b = parsePlayerBet(m, f);
      const p = b?.name && playerRecord(b.name);
      if (!p || seenP.has(p.key)) return;
      seenP.add(p.key);
      const s = playerSummary(p);
      jugadores.push({
        jugador: s.jugador,
        partidosRegistrados: s.partidosRegistrados,
        porEquipo: s.porEquipo.map((g) => ({
          equipo: g.equipo,
          tipo: g.tipo || undefined,
          partidos: g.partidos,
          rematesPromedio: short(g.remates),
          aPuertaPromedio: short(g.aPuerta),
          tarjetasPromedio: short(g.tarjetas),
          paradasPromedio: short(g.paradas),
          goles: g.goles,
        })),
        ultimos: p.matches.slice(0, REC_LAST).map((x) => ({
          fecha: x.fecha,
          equipo: x.equipo || undefined,
          rival: x.rival || undefined,
          competicion: x.competicion || undefined,
          remates: x.remates,
          aPuerta: x.aPuerta,
          tarjetas: x.tarjetas,
          paradas: x.paradas,
          goles: x.goles,
        })),
      });
    });
  });
  return equipos.length || jugadores.length ? { equipos, jugadores } : undefined;
}

// ---------- Goleadores ----------
function scorerNamesFor(fk, f, side) {
  const names = new Map();
  const add = (n) => n && !names.has(crestNorm(n)) && names.set(crestNorm(n), n);
  db.coupons.forEach((c) =>
    c.fixtures.forEach((g) => {
      if (fixtureKey(g) !== fk) return;
      g.markets.forEach((m) => {
        const b = parsePlayerBet(m, g);
        if (b?.name && playerClubForCode(b.code, g).side === side) add(b.name);
      });
    }),
  );
  const team = crestNorm(f[side]);
  buildRecords().players.forEach((p) => {
    if (p.matches.some((m) => crestNorm(m.equipo) === team)) add(p.name);
  });
  return [...names.values()].slice(0, 9);
}
// Anota un gol de un jugador. Si el equipo aún no tenía ese gol contado, también lo suma al marcador.
function registerGoal(fk, side, name) {
  const f = fixtureByKey(fk);
  if (!f || !SIDES.includes(side)) return;
  db.stats = db.stats || {};
  const st = JSON.parse(
    JSON.stringify(db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} }),
  );
  st.scorers = Array.isArray(st.scorers) ? st.scorers : [];
  st.sides = { ...(st.sides || {}), [playerKeyOf(name)]: side };
  const add = st.scorers.filter((x) => x.side === side).length >= teamStat(st, side, "goals");
  // Un gol es siempre un remate a puerta (y un remate): si sigues a ese jugador (o es suplente de uno),
  // también suma en sus contadores, para que «Remates a puerta» y «Remates» avancen solos.
  const shot = goalShotStep(st, fk, playerKeyOf(name), 1);
  st.scorers.push({
    name: String(name).slice(0, 60),
    side,
    ...(add ? { add: true } : {}),
    ...(shot ? { shot } : {}),
  });
  if (add) teamStatStep(st, "goals", side, 1, f);
  st.updatedAt = new Date().toISOString();
  db.stats[fk] = st;
  applyStatsToLines(fk);
}
// Suma (o resta) el remate a puerta de un gol al jugador seguido o al suplente con ese nombre.
// Devuelve dónde lo sumó ("main" o "sub:<clave del titular>") para poder quitarlo después.
function goalShotStep(st, fk, pk, delta, where) {
  st.players = st.players || {};
  let o = null,
    tag = "";
  if (where ? where === "main" : st.players[pk] || statsPlayers(fk).has(pk)) {
    o = st.players[pk] = st.players[pk] || { onTarget: 0, shots: 0 };
    tag = "main";
  } else {
    const owner = where
      ? where.slice(4)
      : Object.keys(st.players).find((k) => st.players[k]?.sub && playerKeyOf(st.players[k].sub.name) === pk);
    if (owner && st.players[owner]?.sub) {
      o = st.players[owner].sub;
      tag = "sub:" + owner;
    }
  }
  if (!o) return "";
  const total = shotsOf(o);
  delete o.off;
  o.onTarget = Math.max(0, (Number(o.onTarget) || 0) + delta);
  o.shots = Math.max(o.onTarget, total + delta);
  return tag;
}
function addScorer(fk, side) {
  const f = fixtureByKey(fk);
  if (!f) return;
  const options = scorerNamesFor(fk, f, side);
  const a = (
    prompt(
      "¿Quién anotó para " +
        f[side] +
        "?" +
        (options.length
          ? "\nEscribe el número o el nombre:\n" + options.map((n, i) => i + 1 + ". " + n).join("\n")
          : "\nEscribe el nombre del jugador:"),
    ) || ""
  ).trim();
  if (!a) return;
  const name = /^\d$/.test(a) && options[Number(a) - 1] ? options[Number(a) - 1] : a;
  if (name.length < 3) return toast("Escribe al menos 3 letras.");
  registerGoal(fk, side, name);
}
function removeScorer(fk, index) {
  const st = db.stats?.[fk];
  const sc = st?.scorers?.[index];
  if (!sc) return;
  st.scorers = st.scorers.filter((_, i) => i !== index);
  // Si ese gol se sumó al marcador al anotar al jugador, también se quita del marcador.
  if (sc.add) teamStatStep(st, "goals", sc.side, -1, null);
  if (sc.shot) goalShotStep(st, fk, playerKeyOf(sc.name), -1, sc.shot);
  st.updatedAt = new Date().toISOString();
  applyStatsToLines(fk);
}
// ＋/− goles en la ficha de un jugador. Si no se sabe de qué equipo es, se pregunta una vez.
function playerGoal(fk, pk, delta) {
  const f = fixtureByKey(fk),
    pl = statsPlayers(fk).get(pk);
  if (!f || !pl) return;
  if (delta < 0) {
    const list = db.stats?.[fk]?.scorers || [];
    for (let i = list.length - 1; i >= 0; i--)
      if (playerKeyOf(list[i].name) === pk) return removeScorer(fk, i);
    return;
  }
  let side = playerSide(fk, pk, pl);
  if (!side) {
    const a = prompt(
      "¿De qué equipo es " + pl.name + "?\n1. " + f.home + "\n2. " + f.away + "\nEscribe 1 o 2:",
    );
    side = a === "1" ? "home" : a === "2" ? "away" : "";
    if (!side) return;
  }
  registerGoal(fk, side, pl.name);
}
// Seguir a un jugador (aunque no tengas ningún mercado suyo): contadores de remates, a puerta y goles.
// Abre la ventana para buscar al jugador (con su foto y su equipo); al elegirlo se llama a applyTrack().
function trackPlayer(fk, side) {
  const f = fixtureByKey(fk);
  if (!f) return;
  openPlayerPicker({
    mode: "track",
    fk,
    side,
    club: f[side],
    teamId: matchApiIds(f)[side] || "",
    season: (scheduleISO(f) || "").slice(0, 4) || undefined,
    known: scorerNamesFor(fk, f, side),
  });
}
// Empieza a seguir a un jugador en este partido, ligado al equipo (club o selección) del lado elegido.
// Un jugador que sigues en un partido también queda ⭐ en Seguimiento (y en Logos para su foto).
function followInSeguimiento(name) {
  if (typeof segState !== "function" || !name) return;
  const st = segState();
  if (!isFollowed(st.jugadores, name)) st.jugadores.push(String(name).slice(0, 60));
}
function applyTrack(fk, side, rawName) {
  const name = String(rawName || "").trim();
  if (name.length < 3) return toast("Escribe al menos 3 letras.");
  db.stats = db.stats || {};
  const st = (db.stats[fk] = db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} });
  st.tracked = Array.isArray(st.tracked) ? st.tracked : [];
  const k = playerKeyOf(name);
  if (!st.tracked.some((t) => playerKeyOf(t.name) === k)) st.tracked.push({ name: name.slice(0, 60), side });
  st.sides = { ...(st.sides || {}), [k]: side };
  st.players = st.players || {};
  st.players[k] = st.players[k] || { onTarget: 0, shots: 0 };
  st.updatedAt = new Date().toISOString();
  followInSeguimiento(name);
  save();
  renderAll();
  toast("⭐ Siguiendo a " + name + ". Anota sus remates y goles en el marcador.");
}
function untrackPlayer(fk, pk) {
  const st = db.stats?.[fk];
  const t = st?.tracked?.find((x) => playerKeyOf(x.name) === pk);
  if (!t || !confirm("¿Quitar a " + t.name + " de este partido? Se borran sus conteos de aquí.")) return;
  st.tracked = st.tracked.filter((x) => playerKeyOf(x.name) !== pk);
  delete st.players?.[pk];
  st.scorers = (st.scorers || []).filter((x) => playerKeyOf(x.name) !== pk);
  delete st.sides?.[pk];
  st.updatedAt = new Date().toISOString();
  applyStatsToLines(fk);
}
// Bloque bajo los goles del marcador: quién anotó.
function scorersHtml(fk, f, st) {
  const list = Array.isArray(st.scorers) ? st.scorers : [];
  const col = (side) => {
    const mine = list.map((s, i) => ({ ...s, i })).filter((s) => s.side === side);
    const missing = teamStat(st, side, "goals") - mine.length;
    return (
      '<div class="lb-scorers">' +
      mine
        .map(
          (s) =>
            '<button type="button" class="scorer-chip" data-scorer-remove="' +
            s.i +
            '" data-st-fk="' +
            esc(fk) +
            '" title="Quitar">⚽ ' +
            esc(s.name) +
            " ×</button>",
        )
        .join("") +
      '<button type="button" class="btn sm" data-scorer-add="' +
      side +
      '" data-st-fk="' +
      esc(fk) +
      '">＋ ' +
      (missing > 0 ? "¿Quién anotó?" + (missing > 1 ? " (" + missing + ")" : "") : "Goleador") +
      "</button>" +
      "</div>"
    );
  };
  return '<div class="lb-sides lb-scorer-row">' + col("home") + col("away") + "</div>";
}

// ---------- Pantallas ----------
const avgTxt = (x, dec = 1) => (x ? x.prom.toFixed(dec) : "—");
const recPlural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
const recTile = (ico, label, val) =>
  '<span class="rc-tile"><i>' + ico + " " + label + "</i><b>" + val + "</b></span>";
function teamRecordCard(name) {
  const t = teamRecord(name);
  if (!t)
    return (
      '<div class="rec-card rc-empty"><div class="rc-head"><b>' +
      esc(name) +
      '</b></div><small class="muted">Sin partidos registrados todavía.</small></div>'
    );
  const s = teamSummary(t),
    last = t.matches.slice(0, REC_LAST),
    res = (m) => (m.gf == null ? "" : m.gf > m.gc ? "G" : m.gf === m.gc ? "E" : "P");
  const form = last
    .map(res)
    .filter(Boolean)
    .map((x) => '<i class="f-' + x + '">' + x + "</i>")
    .join("");
  const tiros = recAvg(t.matches, "sf");
  return (
    '<div class="rec-card rc-team"><div class="rc-head"><b>' +
    esc(t.name) +
    "</b>" +
    (form ? '<span class="lec-form">' + form + "</span>" : "") +
    '</div><small class="muted">' +
    recPlural(t.matches.length, "partido") +
    " · promedio de los últimos " +
    Math.min(REC_LAST, t.matches.length) +
    '</small><div class="rc-tiles">' +
    recTile("⚽", "A favor", avgTxt(s.golesFavor)) +
    recTile("🥅", "En contra", avgTxt(s.golesContra)) +
    recTile("⛳", "Córners", avgTxt(s.cornersFavor)) +
    recTile("🟨", "Tarjetas", avgTxt(s.tarjetas)) +
    (tiros ? recTile("🎯", "Tiros", avgTxt(tiros)) : "") +
    '</div><ul class="rc-last">' +
    last
      .map(
        (m) =>
          '<li><span class="rc-date">' +
          esc(
            String(m.fecha || "")
              .slice(5)
              .split("-")
              .reverse()
              .join("/"),
          ) +
          '</span><span class="rc-rival">' +
          esc((m.local ? "vs " : "en ") + m.rival) +
          "</span>" +
          (m.gf != null ? '<b class="rc-score f-' + res(m) + '">' + m.gf + "-" + m.gc + "</b>" : "<b></b>") +
          '<span class="rc-extra">' +
          (m.cf != null ? "⛳ " + m.cf + "-" + m.cc : "") +
          (m.tf != null ? " 🟨 " + m.tf + "-" + m.tc : "") +
          "</span></li>",
      )
      .join("") +
    "</ul></div>"
  );
}
function playerRecordCard(name) {
  const p = playerRecord(name);
  if (!p) return "";
  const s = playerSummary(p);
  return (
    '<div class="rec-card rc-player"><div class="rc-head"><b>' +
    esc(p.name) +
    '</b><button type="button" class="rc-ficha" data-player-card="' +
    esc(p.key) +
    '" aria-label="Ficha de ' +
    esc(p.name) +
    '">📇 Ficha</button></div><small class="muted">' +
    recPlural(p.matches.length, "partido") +
    " registrado" +
    (p.matches.length === 1 ? "" : "s") +
    (s.goles ? " · ⚽ " + recPlural(s.goles, "gol").replace("gols", "goles") : "") +
    "</small>" +
    s.porEquipo
      .map(
        (g) =>
          '<div class="rc-club"><span class="rc-club-name">' +
          esc(g.equipo) +
          (g.tipo ? " <small>· " + esc(g.tipo) + "</small>" : "") +
          " <small>· " +
          recPlural(g.partidos, "partido") +
          '</small></span><div class="rc-tiles">' +
          recTile("👟", "Remates", avgTxt(g.remates)) +
          recTile("🎯", "A puerta", avgTxt(g.aPuerta)) +
          (g.tarjetas ? recTile("🟨", "Tarjetas", avgTxt(g.tarjetas)) : "") +
          (g.paradas ? recTile("🧤", "Paradas", avgTxt(g.paradas)) : "") +
          (g.goles ? recTile("⚽", "Goles", g.goles) : "") +
          "</div></div>",
      )
      .join("") +
    "</div>"
  );
}
// En la ficha del partido (pestaña 📈 Datos): tus registros de los dos equipos y de los jugadores de tus mercados.
function matchRecordsHtml(f, merged) {
  const players = new Set();
  [...merged.values()].forEach((x) => {
    const b = parsePlayerBet(x.m, x.f);
    if (b?.name) players.add(b.name);
  });
  const pCards = [...players].map(playerRecordCard).filter(Boolean).join("");
  return (
    '<section class="dp-block rec-block"><h3>📒 Tus registros</h3><p class="small muted">Promedio de los últimos ' +
    REC_LAST +
    ' partidos que registraste en el marcador de cada equipo y jugador.</p><div class="rec-two">' +
    teamRecordCard(f.home) +
    teamRecordCard(f.away) +
    "</div>" +
    (pCards ? '<div class="rec-players">' + pCards + "</div>" : "") +
    "</section>"
  );
}
// En Estadísticas: todos los equipos y jugadores con registros.
let recFilter = "";
function recordsStatsHtml() {
  const { teams, players } = buildRecords();
  if (!teams.size && !players.size)
    return '<div class="empty small">Lleva el marcador de tus partidos (goles, córners, tarjetas y remates) y aquí verás el promedio de cada equipo y jugador.</div>';
  const q = crestNorm(recFilter);
  const ts = [...teams.values()]
      .filter((t) => !q || t.key.includes(q))
      .sort((a, b) => b.matches.length - a.matches.length),
    ps = [...players.values()]
      .filter((p) => !q || p.key.includes(q))
      .sort((a, b) => b.matches.length - a.matches.length);
  return (
    '<input class="input" id="recSearch" type="search" placeholder="🔎 Buscar equipo o jugador" value="' +
    esc(recFilter) +
    '"><details class="rec-fold"' +
    (q ? " open" : "") +
    "><summary>Equipos y selecciones (" +
    ts.length +
    ')</summary><div class="rec-two">' +
    ts
      .slice(0, 40)
      .map((t) => teamRecordCard(t.name))
      .join("") +
    '</div></details><details class="rec-fold"' +
    (q ? " open" : "") +
    "><summary>Jugadores (" +
    ps.length +
    ')</summary><div class="rec-players">' +
    ps
      .slice(0, 60)
      .map((p) => playerRecordCard(p.name))
      .join("") +
    "</div></details>"
  );
}

document.addEventListener("click", (e) => {
  const pg = e.target.closest("[data-player-goal]");
  if (pg) return playerGoal(pg.dataset.stFk, pg.dataset.stPk, Number(pg.dataset.playerGoal));
  const ta = e.target.closest("[data-track-add]");
  if (ta) return trackPlayer(ta.dataset.stFk, ta.dataset.trackAdd);
  const tr = e.target.closest("[data-track-remove]");
  if (tr) return untrackPlayer(tr.dataset.stFk, tr.dataset.stPk);
  const a = e.target.closest("[data-scorer-add]");
  if (a) return addScorer(a.dataset.stFk, a.dataset.scorerAdd);
  const r = e.target.closest("[data-scorer-remove]");
  if (r) return removeScorer(r.dataset.stFk, Number(r.dataset.scorerRemove));
});
document.addEventListener("change", (e) => {
  if (e.target.id !== "recSearch") return;
  recFilter = e.target.value;
  const el = $("recordsSection");
  if (el) el.innerHTML = recordsStatsHtml();
});
