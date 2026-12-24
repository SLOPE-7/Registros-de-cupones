// V66 · «Mercados» de la ficha del partido como UNA sola lista (para llenar menos):
// 1. Arriba: resultado, hándicap, pago anticipado y lo demás que se decide con el marcador final.
// 2. El marcador (Goles, Córners, Tarjetas) con sus líneas debajo de cada fila; «Ambos marcan» va con Goles.
// 3. Abajo, solo los jugadores.
// Las filas no llevan botones: todo se marca solo (marcador, ESPN o «Terminó el partido», que da por perdido lo
// que quedó sin cumplir). Arriba hay UN botón «＝ Nulo» que abre la lista de los mercados de tus cupones de este
// partido para elegir cuáles fueron nulos. En «Ya marcados» queda ↺ para deshacer.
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
// ¿Se decide solo (marcador, ESPN o marcador final)? Lo que no (primer tiempo, hándicap de cuarto…) se pregunta
// al tocar «Terminó el partido».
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
    return (
      "<small>⚡ " +
      (spec.yes ? "Se gana solo con gol de " : "Se pierde si marca ") +
      esc(need.join(" y ")) +
      " · si no, al terminar se decide</small>"
    );
  }
  return mlAuto(x)
    ? "<small>🏁 Se marca con el marcador final</small>"
    : "<small>🏁 Al terminar te pregunto si se cumplió</small>";
}
// V136 · Cuándo se ofrecen los botones para marcar a mano: el partido ya terminó y el mercado sigue pendiente (no
// se pudo leer solo), o es del primer tiempo, ya pasó y no se sabe cómo iban al descanso.
function mlManual(x) {
  const st = statsOf(x.f),
    ko = kickoffDate(x.f),
    van = ko ? (Date.now() - ko.getTime()) / 60000 : -1;
  if (st?.final || st?.oficial || st?.espnVivo?.estado === "post" || van > 150) return true;
  return van > 50 && !st?.mitad && !!halfSpec(x.m, x.f);
}
const mlManualHtml = (key) =>
  '<div class="mkr-manual">' +
  [
    ["won", "✓ Ganado"],
    ["lost", "✕ Perdido"],
    ["void", "＝ Nulo"],
  ]
    .map(
      ([v, t]) =>
        '<button type="button" class="is-' +
        v +
        '" data-mk-manual="' +
        key +
        '" data-value="' +
        v +
        '">' +
        t +
        "</button>",
    )
    .join("") +
  "</div>";
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-mk-manual]");
  if (!b) return;
  const card = b.closest(".mkr"),
    nombre = [...(card?.querySelectorAll(".mkr-name b, .mkr-name em") || [])]
      .map((n) => n.textContent)
      .join(" · ");
  if (!confirm("¿Marcar como " + b.textContent + "?\n\n" + nombre)) return;
  setMarketStatus(b.dataset.mkManual, b.dataset.value);
});
function mlRow(x, done) {
  const odd = Number(
      String(x.m.odd || x.m.builderOdd || (x.f.markets.length === 1 ? x.f.totalOdds : "")).replace(",", "."),
    ),
    s = x.m.settlement || "pending",
    key = esc(x.statusKey || x.key),
    badge = { won: "✓ Ganado", lost: "✕ Perdido", void: "＝ Nulo", cashout: "💰 Cobrado" }[s] || "";
  return (
    '<article data-mkr="' +
    key +
    '" class="mkr st-' +
    esc(s) +
    (x.closed ? " is-closed" : done ? "" : " is-pend") +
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
    (!done && !x.closed && mlManual(x) ? mlManualHtml(key) : "") +
    "</div>" +
    (done
      ? x.closed
        ? ""
        : '<button type="button" class="mkr-btn mkr-undo selected" data-status="' +
          key +
          '" data-value="' +
          esc(s) +
          '" aria-label="Volver a pendiente">↺</button>'
      : "") +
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
    let html =
      '<section class="match-tab-content ml66">' +
      (pend.length
        ? '<div class="ml-actions">' +
          finishMatchButton(f0, pend) +
          '<button type="button" class="btn sm ml-null-btn" data-ml-null="' +
          esc(fk) +
          '">＝ Nulo</button></div>'
        : "");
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
    html += matchAiHtml(f0);
    // V102 · Lo ya marcado y cerrado pasó a la pestaña «🎟️ Apostado» (antes de 🏁 Final); aquí queda un acceso.
    const count = (s) => done.filter((x) => x.m.settlement === s).length;
    if (done.length)
      html +=
        '<button type="button" class="ap-link" data-match-tab="apuestas"><span>🎟️ <b>Lo apostado en este partido</b></span><span class="marked-summary">' +
        (count("won") ? '<span class="st st-won">' + count("won") + " ✓</span>" : "") +
        (count("lost") ? '<span class="st st-lost">' + count("lost") + " ✕</span>" : "") +
        (count("void") ? '<span class="st st-void">' + count("void") + " ＝</span>" : "") +
        (done.some((x) => x.closed)
          ? '<span class="st st-lost">' + done.filter((x) => x.closed).length + " cupón perdido</span>"
          : "") +
        '</span><i aria-hidden="true">›</i></button>';
    return html + "</section>";
  };
}

// ---------- Lista para elegir (nulos y lo que no se sabe con el marcador) ----------
// groups: [{ title, items: [{ key, name, pick, odd }] }] · onOk(keys elegidas)
function mlPicker({ title, hint, groups, okLabel, onOk }) {
  document.querySelector(".ml-pick")?.remove();
  const wrap = document.createElement("div");
  wrap.className = "ml-pick";
  wrap.innerHTML =
    '<div class="ml-pick-backdrop" data-ml-pick-cancel></div><section class="ml-pick-sheet" role="dialog" aria-modal="true" aria-label="' +
    esc(title) +
    '"><header><b>' +
    esc(title) +
    "</b>" +
    (hint ? '<small class="muted">' + esc(hint) + "</small>" : "") +
    '</header><div class="ml-pick-list">' +
    groups
      .filter((g) => g.items.length)
      .map(
        (g) =>
          (g.title ? '<h4 class="ml-pick-group">' + esc(g.title) + "</h4>" : "") +
          g.items
            .map(
              (it) =>
                '<label class="ml-pick-item"><input type="checkbox" value="' +
                esc(it.key) +
                '"><span><b>' +
                esc(it.name) +
                "</b>" +
                (it.pick ? "<em>" + esc(it.pick) + "</em>" : "") +
                "</span>" +
                (it.odd ? '<span class="mkr-odd">' + esc(it.odd) + "</span>" : "") +
                "</label>",
            )
            .join(""),
      )
      .join("") +
    '</div><footer><button type="button" class="btn" data-ml-pick-cancel>Cancelar</button><button type="button" class="btn gold" data-ml-pick-ok>' +
    esc(okLabel || "Aceptar") +
    "</button></footer></section>";
  wrap.addEventListener("click", (e) => {
    if (e.target.closest("[data-ml-pick-cancel]")) wrap.remove();
    else if (e.target.closest("[data-ml-pick-ok]")) {
      const keys = [...wrap.querySelectorAll("input:checked")].map((i) => i.value);
      wrap.remove();
      onOk(keys);
    }
  });
  document.body.appendChild(wrap);
}
const mlOdd = (f, m) => {
  const o = Number(String(m.odd || m.builderOdd || "").replace(",", "."));
  return o > 1 ? o.toFixed(2) : "";
};
// «＝ Nulo»: los mercados pendientes de los cupones (abiertos) que llevan este partido; este partido primero.
function openNullPicker(fk) {
  const open = openCouponIds(),
    groups = new Map(),
    seen = new Map();
  db.coupons
    .filter((c) => open.has(c.id) && c.fixtures.some((f) => fixtureKey(f) === fk))
    .forEach((c) =>
      c.fixtures.forEach((f) =>
        f.markets.forEach((m) => {
          if ((m.settlement || "pending") !== "pending") return;
          const key = marketKey(f, m),
            gk = fixtureKey(f);
          if (seen.has(key)) return;
          seen.set(key, true);
          if (!groups.has(gk))
            groups.set(gk, { title: gk === fk ? "Este partido" : f.home + " vs " + f.away, items: [] });
          groups
            .get(gk)
            .items.push({ key, name: m.market || "Mercado", pick: m.pick || "", odd: mlOdd(f, m) });
        }),
      ),
    );
  if (!seen.size) return toast("No hay mercados pendientes en tus cupones de este partido.");
  const list = [...groups.entries()]
    .sort((a, b) => (a[0] === fk ? -1 : b[0] === fk ? 1 : 0))
    .map((g) => g[1]);
  mlPicker({
    title: "¿Cuál fue nulo?",
    hint: "Elige uno o varios mercados de tus cupones con este partido.",
    groups: list,
    okLabel: "Aceptar",
    onOk: (keys) => {
      if (!keys.length) return toast("No elegiste ningún mercado.");
      setMarketStatus(keys.join("||"), "void");
      toast("＝ " + keys.length + " mercado(s) marcado(s) como nulo(s).");
    },
  });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ml-null]");
  if (b) openNullPicker(b.dataset.mlNull);
});

// V102 · Pestaña «🎟️ Apostado»: todos los mercados que apostaste en el partido, con su resultado en un cuadro de
// color: verde = ganado, rojo = perdido, gris sombreado = nulo (pendientes y de cupones ya perdidos, sin color).
// Lo marcado conserva ↺ para volver a pendiente, y abajo van las fichas de jugadores ya terminadas (para corregir).
function apostadoHtml(merged) {
  const all = [...merged.values()];
  if (!all.length) return '<div class="empty">Este partido aún no tiene mercados.</div>';
  const open = openCouponIds(),
    alive = (x) => marketIsActive(x.m, x.coupons, open);
  all.forEach((x) => (x.closed = (x.m.settlement || "pending") === "pending" && !alive(x)));
  const f0 = all[0].f,
    fk = fixtureKey(f0),
    st = statsOf(f0),
    players = statsPlayers(fk);
  const orden = { won: 0, lost: 1, void: 2, cashout: 3, pending: 4 },
    peso = (x) => (x.closed ? 5 : (orden[x.m.settlement || "pending"] ?? 4)),
    lista = all.slice().sort((a, b) => peso(a) - peso(b));
  const n = (s) => all.filter((x) => !x.closed && (x.m.settlement || "pending") === s).length,
    cerrados = all.filter((x) => x.closed).length;
  // Fichas de jugadores sin mercados pendientes (antes iban en «Ya marcados y cerrados»).
  const pendientes = new Set();
  all.filter(alive).forEach((x) => {
    const info = parseLine(x.m, x.f),
      k = info && statKind(x.m, x.f, info),
      bet = parsePlayerBet(x.m, x.f);
    if (k?.playerKey) pendientes.add(k.playerKey);
    if (bet) pendientes.add(playerKeyOf(bet.name));
  });
  const fichas = [...players]
    .filter(([pk, pl]) => !(pendientes.has(pk) || (pl.tracked && !pl.lines && !st?.final)))
    .map(([pk, pl]) => playerBlockHtml(fk, f0, st, pk, pl))
    .join("");
  const chip = (cls, v, t) =>
    v ? '<span class="ap-chip ' + cls + '"><b>' + v + "</b> " + t + "</span>" : "";
  return (
    '<section class="ap-tab"><div class="ap-resumen">' +
    chip("is-won", n("won"), n("won") === 1 ? "ganado" : "ganados") +
    chip("is-lost", n("lost"), n("lost") === 1 ? "perdido" : "perdidos") +
    chip("is-void", n("void"), n("void") === 1 ? "nulo" : "nulos") +
    chip("is-cash", n("cashout"), "cobrado") +
    chip("is-pend", n("pending"), n("pending") === 1 ? "pendiente" : "pendientes") +
    chip("is-closed", cerrados, "de cupón perdido") +
    '</div><div class="ap-lista">' +
    lista
      .map((x) => {
        const s = x.m.settlement || "pending";
        return mlRow(x, s !== "pending" || x.closed);
      })
      .join("") +
    "</div>" +
    (fichas
      ? '<section class="ap-fichas"><h4>👤 Jugadores ya terminados</h4><div class="live-board lb-part lb-players lb-done">' +
        fichas +
        "</div></section>"
      : "") +
    '<p class="small muted ap-nota">🟩 ganado · 🟥 perdido · ⬜ nulo. Toca ↺ para volver un mercado a pendiente.</p></section>'
  );
}
{
  const prevPanel = renderMatchDataPanel;
  renderMatchDataPanel = function (tab, f, merged) {
    if (tab === "apuestas") return apostadoHtml(merged);
    return prevPanel.apply(this, arguments);
  };
}
