// Marcador en vivo por partido (V16.2).
// Un solo contador por partido para goles, córners y tarjetas, y una ficha por jugador con dos contadores:
// remates a puerta y remates (un remate a puerta también es un remate). Cada jugador puede tener un suplente.
// Todas las líneas de todos los cupones de ese partido leen de este marcador:
//   - "Más de 1.5 goles" en un cupón y "Total · Más de 1.5" en otro avanzan juntas;
//   - "Remates a puerta (Olise) +0.5" (solo él) cuenta solo a Olise; "… - Incl. suplente" suma también al suplente;
//   - en cuanto una línea se supera, se marca ganada ("Más de") o perdida ("Menos de"); el resto sigue esperando.
// Se guarda en db.stats[clave del partido]. Los mercados de un solo equipo ("Total de goles - Como") siguen con su
// contador propio (db.progress).
"use strict";

const playerKeyOf = (name) => crestNorm(name);

// ¿Qué contador del marcador usa este mercado? null = mercado con contador propio.
function statKind(m, f, info = parseLine(m, f)) {
  if (!info) return null;
  if (info.player) {
    const stat =
      { "a puerta": "onTarget", remates: "shots", tarjetas: "cards", paradas: "saves" }[info.cat] || null;
    if (!stat) return null;
    return {
      type: "player",
      stat,
      playerKey: playerKeyOf(info.player.name),
      player: info.player,
      incl: info.incl,
    };
  }
  const type =
    info.cat === "goles"
      ? "goals"
      : info.cat === "córners"
        ? "corners"
        : info.cat === "tarjetas"
          ? "cards"
          : null;
  if (!type) return null;
  // De un solo equipo ("Total de goles - Como", "1 total de goles"): usa el contador de ese equipo.
  const side = marketSide(m, f);
  if (side === "?") return null; // no se sabe de cuál: contador propio
  if (side) return { type, side };
  return { type };
}

function statsOf(f) {
  db.stats = db.stats || {};
  return db.stats[fixtureKey(f)] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} };
}
// Remates de un jugador, como en Sofascore: "Remates" = tiros totales (a puerta, bloqueados, fuera, al palo) y
// "Remates a puerta" = tiros a puerta. Un remate a puerta también es un remate.
// (Datos guardados en la versión anterior como "a puerta" + "fuera" se convierten: total = a puerta + fuera.)
const shotsOf = (o) =>
  !o
    ? 0
    : Math.max(
        Number(o.onTarget) || 0,
        o.shots != null ? Number(o.shots) || 0 : (Number(o.onTarget) || 0) + (Number(o.off) || 0),
      );
const shotValue = (o, stat) =>
  !o
    ? 0
    : stat === "cards" || stat === "saves"
      ? Number(o[stat]) || 0
      : stat === "onTarget"
        ? Number(o.onTarget) || 0
        : shotsOf(o);
function lineValueFromStats(st, kind) {
  if (kind.type !== "player")
    return kind.side ? teamStat(st, kind.side, kind.type) : Number(st[kind.type]) || 0;
  const p = st.players?.[kind.playerKey];
  if (!p) return 0;
  return shotValue(p, kind.stat) + (kind.incl && p.sub ? shotValue(p.sub, kind.stat) : 0);
}
// Valor actual de un mercado de línea: del marcador del partido o de su contador propio.
function lineValue(f, m, key = marketKey(f, m)) {
  const kind = statKind(m, f);
  return kind ? lineValueFromStats(statsOf(f), kind) : progressTotal(progressOf(key));
}

// Cambia un contador del marcador y marca/desmarca las líneas del partido que correspondan.
function statStep(fk, target, delta) {
  db.stats = db.stats || {};
  const st = JSON.parse(
    JSON.stringify(db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} }),
  );
  st.players = st.players || {};
  st.auto = st.auto || {};
  const [kind, pk, who, stat] = target.split(":"); // "goals" | "player:<clave>:main|sub:onTarget|shots"
  if (teamStatStep(st, kind, pk, delta, fixtureByKey(fk))) {
    // contador de un equipo ("goals:home"): ya sumó también al total
  } else if (kind !== "player") st[kind] = Math.max(0, (Number(st[kind]) || 0) + delta);
  else {
    const p = (st.players[pk] = st.players[pk] || { onTarget: 0, shots: 0 });
    const o = who === "sub" ? p.sub : p;
    if (!o) return;
    const total = shotsOf(o);
    delete o.off;
    if (stat === "onTarget") {
      // Un remate a puerta también suma (o resta) un remate.
      o.onTarget = Math.max(0, (Number(o.onTarget) || 0) + delta);
      o.shots = Math.max(o.onTarget, total + delta);
    } else if (stat === "cards" || stat === "saves") {
      o[stat] = Math.max(0, (Number(o[stat]) || 0) + delta);
    } else o.shots = Math.max(Number(o.onTarget) || 0, total + delta);
  }
  st.updatedAt = new Date().toISOString();
  db.stats[fk] = st;
  try {
    navigator.vibrate?.(25);
  } catch {}
  applyStatsToLines(fk);
}

// Revisa todas las líneas del partido (en todos los cupones) contra el marcador.
function applyStatsToLines(fk) {
  const st = db.stats[fk],
    changes = new Map();
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => {
      if (fixtureKey(f) !== fk) return;
      f.markets.forEach((m) => {
        const info = parseLine(m, f),
          kind = info && statKind(m, f, info);
        if (!kind) {
          // V66 · «Ambos marcan» y «Marca tal equipo» se saben antes del final: en cuanto marca cada lado.
          const spec = typeof outcomeSpec === "function" ? outcomeSpec(m, f) : null;
          if (!spec || (spec.t !== "btts" && spec.t !== "tts")) return;
          const key = marketKey(f, m);
          if (changes.has(key)) return;
          const gh = teamStat(st, "home", "goals"),
            ga = teamStat(st, "away", "goals"),
            scored = spec.t === "btts" ? gh > 0 && ga > 0 : (spec.side === "home" ? gh : ga) > 0,
            status = m.settlement || "pending";
          st.auto = st.auto || {};
          if (scored && status === "pending")
            changes.set(key, { status: spec.yes ? "won" : "lost", m, total: gh + ga, info: null });
          else if (!scored && st.auto[key] && status === st.auto[key])
            changes.set(key, { status: "pending", m, total: gh + ga, info: null });
          return;
        }
        const key = marketKey(f, m);
        if (changes.has(key)) return;
        const total = lineValueFromStats(st, kind),
          status = m.settlement || "pending",
          reached = total >= info.goal;
        if (reached && status === "pending")
          changes.set(key, { status: info.dir === "over" ? "won" : "lost", m, total, info });
        else if (!reached && st.auto[key] && status === st.auto[key])
          changes.set(key, { status: "pending", m, total, info });
      });
    }),
  );
  if (!changes.size) {
    save();
    renderAll();
    return;
  }
  let won = 0;
  for (const [key, ch] of changes) {
    if (ch.status === "pending") delete st.auto[key];
    else st.auto[key] = ch.status;
    if (ch.status === "won") won++;
    setMarketStatus(key, ch.status);
  }
  if (won) toast("🎉 " + won + " mercado(s) cumplido(s) y marcado(s) como ganado(s).");
}

// Suplente de un jugador (nombre y foto); cuenta solo en las líneas "incl. suplente".
async function addStatsSub(fk, pk) {
  const f = fixtureByKey(fk);
  const name0 = statsPlayerName(fk, pk);
  const name = (prompt("¿Qué jugador entró por " + name0 + "? Escribe su nombre:") || "").trim();
  if (name.length < 3) {
    if (name) toast("Escribe al menos 3 letras.");
    return;
  }
  db.stats = db.stats || {};
  const st = (db.stats[fk] = db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} });
  st.players = st.players || {};
  const p = (st.players[pk] = st.players[pk] || { onTarget: 0, shots: 0 });
  p.sub = { name, onTarget: 0, shots: 0, photo: "" };
  st.updatedAt = new Date().toISOString();
  save();
  renderAll();
  const code = statsPlayerCode(fk, pk);
  const chosen = f && typeof pickPlayerPhoto === "function" ? await pickPlayerPhoto(name, code, f) : null;
  if (chosen?.photo && db.stats[fk]?.players?.[pk]?.sub) {
    db.stats[fk].players[pk].sub = {
      ...db.stats[fk].players[pk].sub,
      name: chosen.name || name,
      photo: chosen.photo,
    };
    save();
    renderAll();
    toast("Suplente: " + (chosen.name || name) + " con su foto.");
  }
}
function removeStatsSub(fk, pk) {
  const p = db.stats?.[fk]?.players?.[pk];
  if (!p?.sub || !confirm("¿Quitar a " + p.sub.name + " como suplente? Se descuenta lo que sumó.")) return;
  delete p.sub;
  db.stats[fk].updatedAt = new Date().toISOString();
  applyStatsToLines(fk);
}
function fixtureByKey(fk) {
  for (const c of db.coupons) for (const f of c.fixtures) if (fixtureKey(f) === fk) return f;
  return null;
}
function statsPlayers(fk) {
  // Jugadores con líneas en este partido: nombre, código, foto y si alguna línea incluye suplente.
  const out = new Map();
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => {
      if (fixtureKey(f) !== fk) return;
      f.markets.forEach((m) => {
        const kind = statKind(m, f);
        if (kind?.type !== "player") return;
        const e = out.get(kind.playerKey) || {
          name: kind.player.name,
          code: kind.player.code,
          photo: savedPlayerPhoto(marketKey(f, m), f, m),
          incl: false,
          stats: new Set(),
        };
        e.incl = e.incl || kind.incl;
        e.lines = true;
        e.stats.add(kind.stat);
        if (!e.photo) e.photo = savedPlayerPhoto(marketKey(f, m), f, m);
        out.set(kind.playerKey, e);
      });
    }),
  );
  // Jugadores que sigues a mano ("＋ Seguir jugador") y goleadores anotados: tienen todos los contadores.
  const st = db.stats?.[fk];
  const follow = (name, side, tracked) => {
    const k = playerKeyOf(name);
    if (!k) return;
    const e = out.get(k) || { name, code: "", photo: "", incl: true, stats: new Set() };
    if (!e.photo) {
      // Foto guardada para este jugador (ligada al equipo del partido).
      const f = fixtureByKey(fk),
        saved = findSavedPlayer(name, side && f ? f[side] : "", readCrestDirectory());
      if (saved) e.photo = saved[1].photo || saved[1].url || "";
    }
    e.stats.add("shots");
    e.stats.add("onTarget");
    if (tracked) e.stats.add("cards");
    e.incl = true;
    e.tracked = e.tracked || tracked;
    if (!e.side && side) e.side = side;
    out.set(k, e);
  };
  (st?.tracked || []).forEach((t) => follow(t.name, t.side, true));
  // Goleadores de ESPN no son jugadores tuyos: solo los que anotaste a mano.
  if (!st?.oficial) (st?.scorers || []).forEach((s) => follow(s.name, s.side, false));
  return out;
}
// Equipo de un jugador en este partido: el que anotaste, el que sale del código del mercado "(FRA)" o null.
function playerSide(fk, pk, pl) {
  const st = db.stats?.[fk];
  const f = fixtureByKey(fk);
  return st?.sides?.[pk] || pl?.side || (f && pl?.code ? playerClubForCode(pl.code, f).side : "") || "";
}
const statsPlayerName = (fk, pk) => statsPlayers(fk).get(pk)?.name || "el jugador";
const statsPlayerCode = (fk, pk) => statsPlayers(fk).get(pk)?.code || "";

// Pasa los contadores viejos (uno por mercado) al marcador del partido. Una sola vez.
function migrateProgressToStats() {
  if (db.statsMigrated) return false;
  db.stats = db.stats || {};
  Object.entries(db.progress || {}).forEach(([key, p]) => {
    const found = lineMarketByKey(key);
    if (!found?.info) return;
    const kind = statKind(found.m, found.f, found.info);
    if (!kind) return;
    const fk = fixtureKey(found.f);
    const st = (db.stats[fk] = db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} });
    st.players = st.players || {};
    st.auto = st.auto || {};
    if (kind.type !== "player") st[kind.type] = Math.max(Number(st[kind.type]) || 0, Number(p.count) || 0);
    else {
      // Antes había un contador por mercado: "a puerta" pasa a Remates a puerta y "remates" a Remates.
      const field = kind.stat;
      const pl = (st.players[kind.playerKey] = st.players[kind.playerKey] || { onTarget: 0, shots: 0 });
      pl[field] = Math.max(Number(pl[field]) || 0, Number(p.count) || 0);
      pl.shots = Math.max(Number(pl.shots) || 0, Number(pl.onTarget) || 0);
      if (p.sub && kind.incl) {
        pl.sub = pl.sub || { name: p.sub.name, photo: p.sub.photo || "", onTarget: 0, shots: 0 };
        pl.sub[field] = Math.max(Number(pl.sub[field]) || 0, Number(p.sub.count) || 0);
        pl.sub.shots = Math.max(Number(pl.sub.shots) || 0, Number(pl.sub.onTarget) || 0);
      }
    }
    if (p.auto) st.auto[key] = p.auto;
    st.updatedAt = p.updatedAt || new Date().toISOString();
  });
  db.statsMigrated = true;
  return true;
}

// ---------- Panel "Marcador en vivo" en la ficha del partido ----------
function statCounter(fk, target, label, value, editable, extraClass = "") {
  return (
    '<div class="lb-counter ' +
    extraClass +
    '"><span>' +
    label +
    "</span>" +
    (editable
      ? '<button type="button" class="pg-btn" data-st-step="-1" data-st-fk="' +
        esc(fk) +
        '" data-st-target="' +
        esc(target) +
        '" aria-label="Restar ' +
        esc(label.replace(/<[^>]+>/g, "")) +
        '">－</button>'
      : "") +
    (editable
      ? '<button type="button" class="pg-num lb-num" data-st-set data-st-fk="' +
        esc(fk) +
        '" data-st-target="' +
        esc(target) +
        '" aria-label="Escribir ' +
        esc(label.replace(/<[^>]+>/g, "")) +
        '">' +
        value +
        "</button>"
      : '<b class="pg-num">' + value + "</b>") +
    (editable
      ? '<button type="button" class="pg-btn plus" data-st-step="1" data-st-fk="' +
        esc(fk) +
        '" data-st-target="' +
        esc(target) +
        '" aria-label="Sumar ' +
        esc(label.replace(/<[^>]+>/g, "")) +
        '">＋</button>'
      : "") +
    "</div>"
  );
}
// Lista de líneas que dependen de un contador, con su estado.
function linesFor(fk, filter) {
  const st = db.stats?.[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} },
    seen = new Set(),
    rows = [],
    open = openCouponIds();
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => {
      // Solo las líneas que aún faltan: las ganadas, perdidas o de cupones perdidos ya están en «Ya marcados».
      if (fixtureKey(f) !== fk || !open.has(c.id)) return;
      f.markets.forEach((m) => {
        if ((m.settlement || "pending") !== "pending") return;
        const info = parseLine(m, f),
          kind = info && statKind(m, f, info);
        if (!kind || !filter(kind)) return;
        const id = [kind.stat || kind.type, kind.side || "", kind.incl ? "s" : "", info.dir, info.line].join(
          "|",
        );
        if (seen.has(id)) return;
        seen.add(id);
        const total = lineValueFromStats(st, kind),
          s = m.settlement || "pending";
        rows.push({ info, kind, total, s, f });
      });
    }),
  );
  rows.sort((a, b) => a.info.line - b.info.line);
  return rows
    .map(
      ({ info, kind, total, s, f }) =>
        '<span class="lb-line is-' +
        (s === "won" ? "won" : s === "lost" ? "lost" : "pending") +
        '">' +
        (s === "won" ? "✓ " : s === "lost" ? "✕ " : "") +
        (kind.type === "player" ? (kind.stat === "onTarget" ? "Remates a puerta " : "Remates ") : "") +
        (info.dir === "over" ? "+" : "−") +
        info.line +
        (kind.incl ? " (con suplente)" : kind.type === "player" ? " (solo él)" : "") +
        (kind.side ? " " + esc(kind.side === "home" ? f.home : f.away) : "") +
        (s === "pending"
          ? " · " + total + "/" + (info.dir === "over" ? info.goal : "≤" + (info.goal - 1))
          : "") +
        "</span>",
    )
    .join("");
}
function playerBlockHtml(fk, f, st, pk, pl) {
  const editable = true;
  const p = st.players?.[pk] || { onTarget: 0, shots: 0 };
  // Solo los contadores que usan sus líneas: "Remates" si hay líneas de remates, "Remates a puerta" si hay
  // líneas a puerta. Toca el número para escribirlo (p. ej. copiado de Sofascore).
  const shotCountersBase = (o, who) =>
    (pl.stats.has("shots")
      ? statCounter(
          fk,
          "player:" + pk + ":" + who + ":shots",
          "Remates <small>(tiros totales)</small>",
          shotsOf(o),
          editable,
        )
      : "") +
    (pl.stats.has("onTarget")
      ? statCounter(
          fk,
          "player:" + pk + ":" + who + ":onTarget",
          "🎯 Remates a puerta",
          Number(o?.onTarget) || 0,
          editable,
        )
      : "");
  // Tarjetas y paradas del jugador: solo si alguna de sus líneas las usa (o si lo sigues a mano).
  const extraCounters = (o, who) =>
    (pl.stats.has("cards")
      ? statCounter(fk, "player:" + pk + ":" + who + ":cards", "🟨 Tarjetas", Number(o?.cards) || 0, editable)
      : "") +
    (pl.stats.has("saves")
      ? statCounter(fk, "player:" + pk + ":" + who + ":saves", "🧤 Paradas", Number(o?.saves) || 0, editable)
      : "");
  const shotCounters = (o, who) => shotCountersBase(o, who) + extraCounters(o, who);
  const photo = resolveImage(pl.photo);
  const face = (src, name) =>
    src
      ? '<img class="pg-photo" src="' + esc(src) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
      : '<span class="team-fallback pg-photo">' +
        esc(
          String(name || "?")
            .split(/\s+/)
            .map((x) => x[0])
            .slice(0, 2)
            .join("")
            .toUpperCase(),
        ) +
        "</span>";
  const pside = playerSide(fk, pk, pl),
    pgoals = (Array.isArray(st.scorers) ? st.scorers : []).filter((s) => playerKeyOf(s.name) === pk).length;
  return (
    '<div class="lb-player"><div class="lb-player-head">' +
    face(photo, pl.name) +
    "<b>" +
    esc(pl.name) +
    (pside ? '<small class="muted"> · ' + esc(f[pside]) + "</small>" : "") +
    "</b>" +
    '<button type="button" class="pg-mini-btn" data-player-card="' +
    esc(pk) +
    '" data-fk="' +
    esc(fk) +
    '" aria-label="Ficha de ' +
    esc(pl.name) +
    '">📇 Ficha</button>' +
    '<button type="button" class="pg-mini-btn" data-pp-live data-fk="' +
    esc(fk) +
    '" data-pk="' +
    esc(pk) +
    '" aria-label="Buscar foto de ' +
    esc(pl.name) +
    '">📷</button>' +
    (pl.tracked && !pl.lines
      ? '<button type="button" class="pg-mini-btn" data-track-remove data-st-fk="' +
        esc(fk) +
        '" data-st-pk="' +
        esc(pk) +
        '" aria-label="Quitar jugador">🗑</button>'
      : "") +
    "</div>" +
    shotCounters(p, "main") +
    '<div class="lb-counter"><span>⚽ Goles</span><button type="button" class="pg-btn" data-player-goal="-1" data-st-fk="' +
    esc(fk) +
    '" data-st-pk="' +
    esc(pk) +
    '" aria-label="Quitar un gol de ' +
    esc(pl.name) +
    '">－</button><b class="pg-num">' +
    pgoals +
    '</b><button type="button" class="pg-btn plus" data-player-goal="1" data-st-fk="' +
    esc(fk) +
    '" data-st-pk="' +
    esc(pk) +
    '" aria-label="Sumar un gol a ' +
    esc(pl.name) +
    '">＋</button></div>' +
    (pl.incl
      ? p.sub
        ? '<div class="lb-sub"><div class="lb-player-head">' +
          face(resolveImage(p.sub.photo), p.sub.name) +
          "<span><small>Suplente</small> " +
          esc(p.sub.name) +
          '</span><button type="button" class="pg-mini-btn" data-st-sub-remove data-st-fk="' +
          esc(fk) +
          '" data-st-pk="' +
          esc(pk) +
          '" aria-label="Quitar suplente">🗑</button></div>' +
          shotCounters(p.sub, "sub") +
          "</div>"
        : '<button type="button" class="btn sm pg-add-sub" data-st-sub-add data-st-fk="' +
          esc(fk) +
          '" data-st-pk="' +
          esc(pk) +
          '">＋ Agregar suplente de ' +
          esc(pl.name.split(" ").slice(-1)[0]) +
          "</button>"
      : "") +
    '<div class="lb-lines">' +
    linesFor(fk, (k) => k.type === "player" && k.playerKey === pk) +
    "</div></div>"
  );
}
// Botones "＋ Seguir jugador de …" (uno por equipo).
function trackButtonsHtml(fk, f) {
  return (
    '<div class="lb-sides lb-track">' +
    SIDES.map(
      (s) =>
        '<button type="button" class="btn sm" data-track-add="' +
        s +
        '" data-st-fk="' +
        esc(fk) +
        '">＋ Seguir jugador de ' +
        esc(f[s]) +
        "</button>",
    ).join("") +
    "</div>"
  );
}
// part: "goals" | "corners" | "cards" (contadores por equipo), "players" (fichas de jugadores) o nada (todo junto).
function liveBoardHtml(f, part) {
  if (currentMatchRef?.draft) return "";
  const fk = fixtureKey(f),
    st = statsOf(f);
  const has = { goals: false, corners: false, cards: false };
  db.coupons.forEach((c) =>
    c.fixtures.forEach((g) => {
      if (fixtureKey(g) !== fk) return;
      g.markets.forEach((m) => {
        const k = statKind(m, g);
        if (k && k.type !== "player") has[k.type] = true;
      });
    }),
  );
  has.goals = true; // el marcador del partido siempre se puede llevar
  const teamStats = [
    ["goals", "🥅 Goles", has.goals],
    ["corners", "⛳ Córners", has.corners],
    ["cards", "🟨 Tarjetas", has.cards],
  ].filter((x) => x[2] && (!part || part === x[0]));
  if (part && part !== "players")
    return (
      '<section class="live-board lb-part"><div class="lb-team">' +
      teamStats.map(([type, label]) => teamRowHtml(fk, f, st, type, label)).join("") +
      "</div></section>"
    );
  if (part === "players")
    return (
      '<section class="live-board lb-part">' +
      [...statsPlayers(fk)].map(([pk, pl]) => playerBlockHtml(fk, f, st, pk, pl)).join("") +
      trackButtonsHtml(fk, f) +
      "</section>"
    );
  let html =
    '<section class="live-board"><div class="lb-head"><b>📊 Marcador en vivo</b><small>Un solo conteo para todos tus cupones de este partido</small></div>';
  html +=
    '<div class="lb-team">' +
    teamStats.map(([type, label]) => teamRowHtml(fk, f, st, type, label)).join("") +
    "</div>";
  for (const [pk, pl] of statsPlayers(fk)) html += playerBlockHtml(fk, f, st, pk, pl);
  return html + trackButtonsHtml(fk, f) + "</section>";
}

// V64 · Marcador como lista de estadísticas (igual que la pestaña 🏁 Final): una fila por dato, el local a la
// izquierda y el visitante a la derecha, cada uno con − y ＋; el número se toca para escribirlo.
function statsListHtml(f, customLines) {
  if (currentMatchRef?.draft) return "";
  const fk = fixtureKey(f),
    st = statsOf(f),
    E = esc(fk);
  const btn = (target, step, txt, label) =>
    '<button type="button" class="sl-btn' +
    (step > 0 ? " plus" : "") +
    '" data-st-step="' +
    step +
    '" data-st-fk="' +
    E +
    '" data-st-target="' +
    target +
    '" aria-label="' +
    label +
    '">' +
    txt +
    "</button>";
  const side = (type, s, label) => {
    const t = type + ":" + s,
      who = esc(s === "home" ? f.home : f.away);
    return (
      '<div class="sl-side sl-' +
      s +
      '">' +
      btn(t, -1, "−", "Restar " + label + " a " + who) +
      '<button type="button" class="sl-num" data-st-set data-st-fk="' +
      E +
      '" data-st-target="' +
      t +
      '" aria-label="Escribir ' +
      label +
      " de " +
      who +
      '">' +
      teamStat(st, s, type) +
      "</button>" +
      btn(t, 1, "＋", "Sumar " + label + " a " + who) +
      "</div>"
    );
  };
  const row = ([type, label]) => {
    const h = teamStat(st, "home", type),
      a = teamStat(st, "away", type),
      tot = h + a,
      ph = tot ? Math.round((h / tot) * 100) : 50,
      lines = customLines ? customLines[type] || "" : linesFor(fk, (k) => k.type === type);
    return (
      '<div class="sl-row" data-sl="' +
      type +
      '">' +
      side(type, "home", label.toLowerCase()) +
      '<div class="sl-mid"><span class="sl-label">' +
      label +
      (tot ? " <b>" + tot + "</b>" : "") +
      '</span><div class="sl-bar"><i class="h" style="width:' +
      ph +
      '%"></i><i class="a" style="width:' +
      (100 - ph) +
      '%"></i></div></div>' +
      side(type, "away", label.toLowerCase()) +
      (lines ? '<div class="sl-lines">' + lines + "</div>" : "") +
      (type === "goals" ? '<div class="sl-scorers">' + scorersHtml(fk, f, st) + "</div>" : "") +
      "</div>"
    );
  };
  return (
    '<section class="stats-list live-board"><header class="sl-head"><span class="sl-team">' +
    crestHTML(f.homeCrest, f.home) +
    "<b>" +
    esc(f.home) +
    '</b></span><small>📊 Marcador en vivo</small><span class="sl-team away"><b>' +
    esc(f.away) +
    "</b>" +
    crestHTML(f.awayCrest, f.away) +
    "</span></header>" +
    [
      ["goals", "Goles"],
      ["corners", "Córners"],
      ["cards", "Tarjetas"],
    ]
      .map(row)
      .join("") +
    '<p class="sl-hint small muted">Toca un número para escribirlo · la roja suma 2 tarjetas</p></section>'
  );
}

// Escribe directamente un valor (p. ej. lo que dice Sofascore): se aplica como la diferencia con el actual.
function statSet(fk, target) {
  const st = db.stats?.[fk] || {};
  const [kind, pk, who, stat] = target.split(":");
  let cur;
  if (kind !== "player") cur = SIDES.includes(pk) ? teamStat(st, pk, kind) : Number(st[kind]) || 0;
  else {
    const p = st.players?.[pk],
      o = who === "sub" ? p?.sub : p;
    cur =
      stat === "cards" || stat === "saves"
        ? Number(o?.[stat]) || 0
        : stat === "onTarget"
          ? Number(o?.onTarget) || 0
          : shotsOf(o);
  }
  const a = prompt("Escribe el número actual:", String(cur));
  if (a === null) return;
  const v = Number(String(a).trim());
  if (!Number.isInteger(v) || v < 0 || v > 99) return toast("Escribe un número entero entre 0 y 99.");
  if (kind === "player" && stat === "shots") {
    const p = st.players?.[pk],
      o = who === "sub" ? p?.sub : p;
    if (v < (Number(o?.onTarget) || 0))
      return toast(
        "Los remates no pueden ser menos que los remates a puerta (" + (Number(o?.onTarget) || 0) + ").",
      );
  }
  if (kind === "player" && stat === "onTarget") {
    // Escrito a mano (copiado de Sofascore): el total solo sube si queda por debajo de los de a puerta.
    db.stats = db.stats || {};
    const nst = JSON.parse(
      JSON.stringify(db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} }),
    );
    nst.players = nst.players || {};
    nst.auto = nst.auto || {};
    const p = (nst.players[pk] = nst.players[pk] || { onTarget: 0, shots: 0 });
    const o = who === "sub" ? p.sub : p;
    if (!o) return;
    const total = shotsOf(o);
    delete o.off;
    o.onTarget = v;
    o.shots = Math.max(total, v);
    nst.updatedAt = new Date().toISOString();
    db.stats[fk] = nst;
    applyStatsToLines(fk);
    return;
  }
  statStep(fk, target, v - cur);
}
document.addEventListener("click", (e) => {
  const set = e.target.closest("[data-st-set]");
  if (set) return statSet(set.dataset.stFk, set.dataset.stTarget);
  const s = e.target.closest("[data-st-step]");
  if (s) return statStep(s.dataset.stFk, s.dataset.stTarget, Number(s.dataset.stStep));
  const a = e.target.closest("[data-st-sub-add]");
  if (a) return addStatsSub(a.dataset.stFk, a.dataset.stPk);
  const r = e.target.closest("[data-st-sub-remove]");
  if (r) return removeStatsSub(r.dataset.stFk, r.dataset.stPk);
});
