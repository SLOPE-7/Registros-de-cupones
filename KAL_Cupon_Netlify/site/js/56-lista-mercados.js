// V66 · «Mercados» de la ficha del partido como UNA sola lista (para llenar menos):
// 1. Arriba: resultado, hándicap, pago anticipado y lo demás que se decide con el marcador final.
// 2. El marcador (Goles, Córners, Tarjetas) con sus líneas debajo de cada fila; «Ambos marcan» va con Goles.
// 3. Abajo, solo los jugadores.
// Ya no hay botones de Ganado / Perdido: todo se marca solo (marcador, ESPN o «Terminó el partido», que da por
// perdido lo que quedó sin cumplir). Solo queda «＝ Nulo» y, en «Ya marcados», ↺ para deshacer.
"use strict";

const ML_SIDES = { home: 0, away: 1, both: 2, none: 3 };
function mlIcon(x) {
  const t = (x.m.market || "") + " " + (x.m.pick || "");
  return /h[aá]ndicap/i.test(t)
    ? "⚖️"
    : /c[oó]rner|esquina/i.test(t)
      ? "⛳"
      : /tarjeta/i.test(t)
        ? "🟨"
        : /remat|tiro/i.test(t)
          ? "🎯"
          : /gol|marcan|anota|total/i.test(t)
            ? "🥅"
            : "⚽";
}
// ¿Se decide solo (marcador, ESPN o marcador final)? Si no (hándicap, primer tiempo…), lleva un ✓ pequeño.
function mlAuto(x) {
  const info = parseLine(x.m, x.f);
  return !!((info && statKind(x.m, x.f, info)) || outcomeSpec(x.m, x.f));
}
// Cómo va el mercado (texto corto y barra) mientras sigue pendiente.
function mlProgress(x) {
  const info = parseLine(x.m, x.f),
    kind = info && statKind(x.m, x.f, info);
  // Línea sin contador del marcador (p. ej. remates de un jugador sin seguir): lleva su propio contador abajo.
  if (info && !kind) return "";
  if (kind) {
    const total = lineValue(x.f, x.m, x.key),
      over = info.dir === "over",
      pct = Math.min(100, Math.round((total / info.goal) * 100));
    return (
      '<span class="mkr-prog' +
      (over ? "" : " is-under") +
      '"><i style="width:' +
      (over ? pct : Math.min(100, Math.round((total / Math.max(1, info.goal - 1)) * 100))) +
      '%"></i></span><small>' +
      (over
        ? total +
          " / " +
          info.goal +
          " · falta" +
          (info.goal - total === 1 ? " " : "n ") +
          (info.goal - total)
        : total + " · máx. " + (info.goal - 1)) +
      "</small>"
    );
  }
  const spec = outcomeSpec(x.m, x.f);
  if (spec && (spec.t === "btts" || spec.t === "tts")) {
    const s = scoreOf(x.f),
      need =
        spec.t === "btts"
          ? [s.gh ? "" : x.f.home, s.ga ? "" : x.f.away].filter(Boolean)
          : [(spec.side === "home" ? s.gh : s.ga) ? "" : spec.side === "home" ? x.f.home : x.f.away].filter(
              Boolean,
            );
    return "<small>⚡ Se marca solo · falta gol de " + esc(need.join(" y ")) + "</small>";
  }
  return mlAuto(x)
    ? "<small>🏁 Se marca con el marcador final</small>"
    : "<small>✋ Toca ✓ si se cumplió</small>";
}
function mlRow(x, done) {
  const odd = Number(
      String(x.m.odd || x.m.builderOdd || (x.f.markets.length === 1 ? x.f.totalOdds : "")).replace(",", "."),
    ),
    s = x.m.settlement || "pending",
    key = esc(x.statusKey || x.key),
    badge = { won: "✓ Ganado", lost: "✕ Perdido", void: "＝ Nulo", cashout: "💰 Cobrado" }[s] || "";
  return (
    '<article class="mkr st-' +
    esc(s) +
    (x.closed ? " is-closed" : "") +
    '"><span class="mkr-ic">' +
    mlIcon(x) +
    '</span><div class="mkr-main"><div class="mkr-top"><span class="mkr-name"><b>' +
    esc(x.m.market || "Mercado") +
    "</b>" +
    (x.m.pick ? "<em>" + esc(x.m.pick) + "</em>" : "") +
    "</span>" +
    (odd > 1 ? '<span class="mkr-odd">' + esc(odd.toFixed(2)) + "</span>" : "") +
    '</div><div class="mkr-bot">' +
    (x.m.earlyPayout ? '<span class="mk-tag">⚡ Pago anticipado</span>' : "") +
    (typeof aiChipHtml === "function" ? aiChipHtml(x.ai || x.m.ai) : "") +
    (done
      ? x.closed
        ? '<small class="mkr-closed">Cupón ' +
          (lostCouponCount(x.coupons) ? "perdido" : "cerrado") +
          " · ya no cuenta</small>"
        : '<span class="mkr-badge is-' + esc(s) + '">' + badge + "</span>"
      : mlProgress(x)) +
    (x.coupons.size > 1 ? '<small class="mkr-n">' + x.coupons.size + " cupones</small>" : "") +
    "</div>" +
    (!done && parseLine(x.m, x.f) && !statKind(x.m, x.f, parseLine(x.m, x.f)) ? progressBlock(x) : "") +
    (x.closed ? "" : closeOddHtml(x, odd)) +
    "</div>" +
    (done
      ? x.closed
        ? ""
        : '<button type="button" class="mkr-btn mkr-undo selected" data-status="' +
          key +
          '" data-value="' +
          esc(s) +
          '" aria-label="Volver a pendiente">↺</button>'
      : (mlAuto(x)
          ? ""
          : '<button type="button" class="mkr-btn mkr-won" data-status="' +
            key +
            '" data-value="won" aria-label="Marcar como ganado">✓</button>') +
        '<button type="button" class="mkr-btn mkr-null mk-btn void" data-status="' +
        key +
        '" data-value="void" aria-label="Marcar como nulo">＝ Nulo</button>') +
    "</article>"
  );
}
// En qué parte de la lista va cada mercado.
function mlPlace(x) {
  if (parsePlayerBet(x.m, x.f)) return "players";
  const info = parseLine(x.m, x.f),
    kind = info && statKind(x.m, x.f, info);
  if (kind?.type === "player") return "players";
  if (kind && ["goals", "corners", "cards"].includes(kind.type)) return kind.type;
  const spec = outcomeSpec(x.m, x.f);
  if (spec && (spec.t === "btts" || spec.t === "tts")) return "goals";
  // Sin contador (p. ej. primer tiempo): por su texto, como las antiguas subpestañas.
  const g = marketGroupOf(x);
  return ["goals", "corners", "cards"].includes(g) ? g : "top";
}
{
  const prevRender = renderMatchMarkets;
  renderMatchMarkets = function (merged) {
    if (currentMatchRef?.draft) return prevRender(merged);
    const all = [...merged.values()],
      open = openCouponIds(),
      alive = (x) => marketIsActive(x.m, x.coupons, open);
    if (!all.length) return '<div class="empty">Este partido aún no tiene mercados.</div>';
    all.forEach((x) => (x.closed = (x.m.settlement || "pending") === "pending" && !alive(x)));
    const f0 = all[0].f,
      fk = fixtureKey(f0),
      st = statsOf(f0),
      players = statsPlayers(fk),
      pend = all.filter(alive),
      done = all.filter((x) => !alive(x)),
      by = { top: [], goals: [], corners: [], cards: [], players: [] };
    pend.forEach((x) => by[mlPlace(x)].push(x));
    // Arriba: pago anticipado primero, luego hándicap / resultado y lo demás.
    const rank = (x) =>
      x.m.earlyPayout ? 0 : /h[aá]ndicap/i.test(x.m.market) ? 1 : outcomeSpec(x.m, x.f) ? 2 : 3;
    by.top.sort((a, b) => rank(a) - rank(b));
    const rows = (list) => list.map((x) => mlRow(x, false)).join("");
    let html = '<section class="match-tab-content ml66">';
    if (by.top.length)
      html +=
        '<section class="ml-sec ml-top"><header class="ml-head"><b>⚖️ Resultado y hándicap</b><small>' +
        by.top.length +
        "</small></header>" +
        rows(by.top) +
        "</section>";
    html += statsListHtml(f0, {
      goals: rows(by.goals),
      corners: rows(by.corners),
      cards: rows(by.cards),
    });
    // Jugadores: su ficha con contadores (las líneas van dentro) y lo que no se cuenta solo, como fila.
    const pendingPlayers = new Set();
    by.players.forEach((x) => {
      const info = parseLine(x.m, x.f),
        k = info && statKind(x.m, x.f, info),
        bet = parsePlayerBet(x.m, x.f);
      if (k?.playerKey) pendingPlayers.add(k.playerKey);
      if (bet) pendingPlayers.add(playerKeyOf(bet.name));
    });
    const showPlayer = (pk, pl) => pendingPlayers.has(pk) || (pl.tracked && !pl.lines && !st?.final);
    let pHtml = "";
    ["home", "away", "none"].forEach((side) => {
      const blocks = [...players]
          .filter(([pk, pl]) => showPlayer(pk, pl) && (playerSide(fk, pk, pl) || "none") === side)
          .map(([pk, pl]) => playerBlockHtml(fk, f0, st, pk, pl)),
        extra = by.players.filter((x) => {
          const info = parseLine(x.m, x.f);
          return !(info && statKind(x.m, x.f, info)) && marketTeamOf(x, players) === side;
        });
      if (!blocks.length && !extra.length) return;
      pHtml +=
        '<div class="msub-team ml-side"><header class="msub-team-head">' +
        (side === "none"
          ? "<b>👤 Sin equipo asignado</b>"
          : crestHTML(side === "home" ? f0.homeCrest : f0.awayCrest, f0[side]) +
            "<b>" +
            esc(f0[side]) +
            "</b>") +
        "</header>" +
        (blocks.length ? '<div class="live-board lb-part lb-players">' + blocks.join("") + "</div>" : "") +
        rows(extra) +
        "</div>";
    });
    html +=
      '<section class="ml-sec ml-players"><header class="ml-head"><b>👤 Jugadores</b><small>' +
      by.players.length +
      "</small></header>" +
      (pHtml ||
        '<p class="small muted ml-empty">No tienes mercados de jugadores pendientes en este partido.</p>') +
      trackButtonsHtml(fk, f0) +
      "</section>";
    html += finishMatchButton(f0, pend) + matchAiHtml(f0);
    // Ya marcados y cerrados (con ↺ para deshacer) y las fichas de jugadores ya terminadas.
    const doneBoard = [...players]
        .filter(([pk, pl]) => !showPlayer(pk, pl))
        .map(([pk, pl]) => playerBlockHtml(fk, f0, st, pk, pl))
        .join(""),
      count = (s) => done.filter((x) => x.m.settlement === s).length,
      closedN = done.filter((x) => x.closed).length;
    if (done.length || doneBoard)
      html +=
        '<section class="fold marked-fold' +
        (matchMarkedOpen ? " is-open" : "") +
        '"><button type="button" class="fold-head" data-marked-toggle aria-expanded="' +
        matchMarkedOpen +
        '"><span class="fold-title">Ya marcados y cerrados</span><span class="marked-summary">' +
        (count("won") ? '<span class="st st-won">' + count("won") + " ✓</span>" : "") +
        (count("lost") ? '<span class="st st-lost">' + count("lost") + " ✕</span>" : "") +
        (count("void") ? '<span class="st st-void">' + count("void") + " ＝</span>" : "") +
        (closedN ? '<span class="st st-lost">' + closedN + " cupón perdido</span>" : "") +
        '</span><span class="fold-icon" aria-hidden="true">▾</span></button><div class="fold-body">' +
        done.map((x) => mlRow(x, true)).join("") +
        (doneBoard ? '<div class="live-board lb-part lb-players lb-done">' + doneBoard + "</div>" : "") +
        "</div></section>";
    return html + "</section>";
  };
}
