// V44 · Un partido = una sola entrada, «Seguir» desde la estadística final, resultados en la Agenda y
// 💡 Lectura automática (recomendaciones con tus registros y los datos oficiales).
"use strict";

// ---------- Un mismo partido con horas distintas en dos cupones ----------
// Una casa pone 08:00 y otra 08:05 → la app lo veía como dos partidos (dos veces en la Agenda, marcador partido
// en dos). Si dos partidos tienen la misma fecha y los mismos equipos y sus horas están a menos de 2 h, se usa la
// hora más temprana en todos y se mueve lo guardado (marcador, contadores, historial) a la nueva clave.
function unifyFixtureTimes() {
  const groups = new Map();
  db.coupons.forEach((c) =>
    (c.fixtures || []).forEach((f) => {
      const d = scheduleISO(f);
      if (!d || !/^\d{2}:\d{2}$/.test(f.time || "")) return;
      // «Betis» y «Real Betis» son el mismo equipo (recTeamKey ignora «Real», «Club», «CD»…).
      const g = d + "|" + recTeamKey(f.home) + "|" + recTeamKey(f.away);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(f);
    }),
  );
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  let changed = 0;
  for (const list of groups.values()) {
    const times = [...new Set(list.map((f) => f.time))].sort(),
      longest = (side) => list.map((f) => String(f[side] || "")).sort((a, b) => b.length - a.length)[0],
      names = { home: longest("home"), away: longest("away") };
    const sameNames = list.every((f) => f.home === names.home && f.away === names.away);
    if (times.length < 2 && sameNames) continue;
    // Grupos de horas cercanas: cada uno toma su hora más temprana.
    const canon = new Map();
    let base = times[0];
    times.forEach((t) => {
      if (mins(t) - mins(base) > 120) base = t;
      canon.set(t, base);
    });
    list.forEach((f) => {
      const to = canon.get(f.time) || f.time;
      if (to === f.time && f.home === names.home && f.away === names.away) return;
      const oldFk = fixtureKey(f),
        oldKeys = f.markets.map((m) => marketKey(f, m));
      f.time = to;
      f.home = names.home;
      f.away = names.away;
      const newFk = fixtureKey(f);
      changed++;
      // Marcador del partido
      if (db.stats?.[oldFk]) {
        const a = db.stats[oldFk],
          b = db.stats[newFk];
        if (!b || (!b.oficial && (a.oficial || String(a.updatedAt || "") > String(b.updatedAt || ""))))
          db.stats[newFk] = a;
        delete db.stats[oldFk];
      }
      // Contadores, historial y líneas marcadas solas
      f.markets.forEach((m, i) => {
        const a = oldKeys[i],
          b = marketKey(f, m);
        if (a === b) return;
        if (db.progress?.[a]) {
          if (!db.progress[b]) db.progress[b] = db.progress[a];
          delete db.progress[a];
        }
        (db.resultHistory || []).forEach((h) => {
          if (h.key === a) h.key = b;
        });
        const auto = db.stats?.[newFk]?.auto;
        if (auto && auto[a] && !auto[b]) {
          auto[b] = auto[a];
          delete auto[a];
        }
      });
    });
  }
  return changed;
}
{
  const prevSaveCoupon = saveCoupon;
  saveCoupon = function () {
    const r = prevSaveCoupon.apply(this, arguments);
    try {
      if (unifyFixtureTimes()) {
        save();
        renderAll();
      }
    } catch {}
    return r;
  };
}
if (typeof cloudPull === "function") {
  const prevPull = cloudPull;
  cloudPull = async function () {
    const r = await prevPull.apply(this, arguments);
    try {
      if (unifyFixtureTimes()) {
        save();
        renderAll();
      }
    } catch {}
    return r;
  };
}

// ---------- Revisar jugadores ya cargados con el emparejamiento viejo (una vez) ----------
// Antes "Morgan Rogers" podía tomar los datos de "Morgan Gibbs-White". Con la lista oficial guardada se vuelve a
// buscar a cada jugador tuyo; si ya no aparece, queda como «no encontrado» (para anotarlo a mano), sin inventar.
function recheckOfficialPlayers() {
  let n = 0;
  for (const [fk, st] of Object.entries(db.stats || {})) {
    const of = st?.oficial;
    if (!of?.jugadores || of.v >= 2) continue;
    const list = of.jugadores.map((j) => ({
      nombre: j.n,
      lado: j.l,
      goles: j.g,
      tiros: j.ti,
      aPuerta: j.p,
      amarillas: j.am,
      rojas: j.r,
    }));
    const miss = new Set(of.noEncontrados || []);
    Object.entries(st.players || {}).forEach(([pk, p]) => {
      const name = statsPlayers(fk).get(pk)?.name || p.name || pk;
      const hit =
        ofFindPlayer(list, name, st.sides?.[pk] || "") || (st.sides?.[pk] ? null : ofFindPlayer(list, name));
      if (hit && (hit.tiros != null || hit.aPuerta != null)) {
        p.onTarget = hit.aPuerta ?? 0;
        p.shots = Math.max(p.onTarget, hit.tiros ?? p.onTarget);
        if (hit.amarillas != null || hit.rojas != null) p.cards = (hit.amarillas || 0) + (hit.rojas || 0);
        st.sides = { ...(st.sides || {}), [pk]: hit.lado };
        miss.delete(name);
      } else if (!miss.has(name)) miss.add(name);
    });
    of.noEncontrados = [...miss];
    of.v = 2;
    n++;
  }
  return n;
}

// ---------- Resultado final en la Agenda (y en «Partidos de hoy») ----------
// Partido de tus cupones ya cerrado (datos oficiales o «Terminó el partido»): marcador y datos clave en la tarjeta.
function agendaFinalHtml(f) {
  const st = db.stats?.[fixtureKey(f)];
  if (!st || !(st.oficial || st.final)) return "";
  const v = (side, k) => fsValue(st, side, k),
    sum = (k) => (v("home", k) == null || v("away", k) == null ? null : v("home", k) + v("away", k)),
    gh = v("home", "goles"),
    ga = v("away", "goles");
  if (gh == null || ga == null) return "";
  const am = sum("amarillas"),
    rj = sum("rojas"),
    cards =
      am == null && rj == null
        ? st.oficial
          ? null
          : teamStat(st, "home", "cards") + teamStat(st, "away", "cards")
        : (am || 0) + (rj || 0),
    bits = [
      sum("corners") != null ? "⛳ " + sum("corners") : "",
      cards != null ? "🟨 " + cards : "",
      sum("tiros") != null ? "🎯 " + sum("tiros") + " tiros" : "",
    ].filter(Boolean);
  return (
    '<span class="agenda-final"><b>' +
    gh +
    " – " +
    ga +
    "</b>" +
    (bits.length ? "<small>" + bits.join(" · ") + "</small>" : "") +
    (st.oficial ? '<em class="is-of">ESPN</em>' : "<em>Tu marcador</em>") +
    "</span>"
  );
}
{
  const prevAgendaCard = agendaCard;
  agendaCard = function (g) {
    const html = prevAgendaCard.apply(this, arguments);
    let extra = "";
    try {
      extra = agendaFinalHtml(g.f);
    } catch {}
    return extra
      ? html.replace('<span class="agenda-chevron"', extra + '<span class="agenda-chevron"')
      : html;
  };
}

// ---------- 💡 Lectura automática ----------
// Frases cortas sacadas de TUS registros (marcador + datos oficiales): racha y promedios de cada equipo,
// cómo vienen los jugadores de tus mercados y cuántas veces se habría cumplido cada línea. No inventa: sin
// partidos registrados no dice nada.
const LEC_PLAYER_FIELD = { onTarget: "aPuerta", shots: "remates", cards: "tarjetas", saves: "paradas" };
const LEC_TEAM_FIELD = { goals: ["gf", "gc"], corners: ["cf", "cc"], cards: ["tf", "tc"] };
const lecNum = (x, d = 1) =>
  (Math.round(x * 10 ** d) / 10 ** d).toLocaleString("es", { maximumFractionDigits: d });
function lecMostCommon(list) {
  const c = new Map();
  list.filter(Boolean).forEach((x) => c.set(x, (c.get(x) || 0) + 1));
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}
function lecTeam(name, fk) {
  const t = teamRecord(name);
  if (!t) return null;
  const ms = t.matches.filter((m) => m.fk !== fk).slice(0, REC_LAST);
  if (ms.length < 2) return null;
  const withGoals = ms.filter((m) => m.gf != null),
    form = withGoals.map((m) => (m.gf > m.gc ? "G" : m.gf === m.gc ? "E" : "P")),
    pts = form.reduce((s, x) => s + (x === "G" ? 3 : x === "E" ? 1 : 0), 0),
    ppg = form.length ? pts / form.length : null,
    avg = (k) => {
      const xs = ms.filter((m) => m[k] != null);
      return xs.length ? xs.reduce((s, m) => s + m[k], 0) / xs.length : null;
    };
  const racha =
    ppg == null || form.length < 2
      ? null
      : ppg >= 2
        ? { tone: "good", txt: "viene en buena racha 🔥" }
        : ppg <= 0.8
          ? { tone: "bad", txt: "viene en mala racha 🥶" }
          : { tone: "", txt: "viene irregular" };
  const stats = [
    avg("gf") != null ? lecNum(avg("gf")) + " goles" : "",
    avg("cf") != null ? lecNum(avg("cf")) + " córners" : "",
    avg("tf") != null ? lecNum(avg("tf")) + " tarjetas" : "",
    avg("sf") != null ? lecNum(avg("sf")) + " tiros" : "",
  ].filter(Boolean);
  return {
    name: t.name,
    comp: lecMostCommon(ms.map((m) => m.competicion)),
    n: ms.length,
    form,
    racha,
    stats,
  };
}
function lecPlayer(name, fk) {
  const p = playerRecord(name);
  if (!p) return null;
  const ms = p.matches.filter((m) => m.fk !== fk).slice(0, REC_LAST);
  if (ms.length < 2) return null;
  const avg = (k) => {
    const xs = ms.filter((m) => m[k] != null);
    return xs.length ? { v: xs.reduce((s, m) => s + m[k], 0) / xs.length, n: xs.length } : null;
  };
  const rem = avg("remates"),
    ap = avg("aPuerta"),
    tj = avg("tarjetas"),
    goles = ms.reduce((s, m) => s + (m.goles || 0), 0),
    equipo = lecMostCommon(ms.map((m) => m.equipo));
  let tone = "",
    txt = "";
  if (rem && rem.v >= 2.5) ((tone = "good"), (txt = "viene muy bien en remates"));
  else if (ap && ap.v >= 1) ((tone = "good"), (txt = "llega mucho a puerta"));
  else if (rem && rem.n >= 3 && rem.v < 1) ((tone = "bad"), (txt = "está rematando poco"));
  else if (goles >= 2) ((tone = "good"), (txt = "está con gol"));
  else txt = "así viene";
  const stats = [
    rem ? lecNum(rem.v) + " remates" : "",
    ap ? lecNum(ap.v) + " a puerta" : "",
    tj && tj.v > 0 ? lecNum(tj.v) + " tarjetas" : "",
    goles ? goles + " gol" + (goles === 1 ? "" : "es") : "",
  ].filter(Boolean);
  if (!stats.length) return null;
  return { name: p.name, equipo, n: ms.length, tone, txt, stats };
}
// ¿Cuántas veces se habría cumplido esta línea en los partidos registrados?
function lecLine(m, f, fk) {
  const info = parseLine(m, f),
    kind = info && statKind(m, f, info);
  if (!kind) return null;
  const ok = (v) => (info.dir === "over" ? v > info.line : v < info.line);
  let vals = [],
    who = "";
  if (kind.type === "player") {
    const p = playerRecord(info.player.name);
    if (!p) return null;
    const fld = LEC_PLAYER_FIELD[kind.stat],
      fldSup = kind.incl ? { aPuerta: "aPuertaConSup", remates: "rematesConSup" }[fld] : null;
    vals = p.matches
      .filter((x) => x.fk !== fk)
      .map((x) => (fldSup && x[fldSup] != null ? x[fldSup] : x[fld]))
      .filter((v) => v != null)
      .slice(0, REC_LAST);
    who = p.name;
  } else {
    const [mine, theirs] = LEC_TEAM_FIELD[kind.type];
    if (kind.side) {
      const t = teamRecord(f[kind.side]);
      if (!t) return null;
      vals = t.matches
        .filter((x) => x.fk !== fk && x[mine] != null)
        .map((x) => x[mine])
        .slice(0, REC_LAST);
      who = t.name;
    } else {
      // Total del partido: los partidos registrados de los dos equipos.
      const seen = new Set();
      [f.home, f.away].forEach((n) =>
        (teamRecord(n)?.matches || [])
          .filter((x) => x.fk !== fk && x[mine] != null && x[theirs] != null)
          .slice(0, REC_LAST)
          .forEach((x) => {
            if (seen.has(x.fk)) return;
            seen.add(x.fk);
            vals.push(x[mine] + x[theirs]);
          }),
      );
      who = "partidos de " + f.home + " y " + f.away;
    }
  }
  if (vals.length < 2) return null;
  const hits = vals.filter(ok).length,
    rate = hits / vals.length;
  return {
    label: (m.market || "") + (m.pick ? " · " + m.pick : ""),
    who,
    hits,
    n: vals.length,
    tone: rate >= 0.7 ? "good" : rate <= 0.3 ? "bad" : "",
  };
}
function lecturaHtml(f, merged) {
  const fk = fixtureKey(f),
    teams = [f.home, f.away].map((n) => lecTeam(n, fk)).filter(Boolean);
  const names = new Map();
  [...(merged?.values?.() || [])].forEach((x) => {
    const b = parsePlayerBet(x.m, x.f);
    if (b?.name) names.set(crestNorm(b.name), b.name);
  });
  (db.stats?.[fk]?.tracked || []).forEach((t) => names.set(crestNorm(t.name), t.name));
  const players = [...names.values()].map((n) => lecPlayer(n, fk)).filter(Boolean);
  const seenLines = new Set(),
    lines = [...(merged?.values?.() || [])]
      .map((x) => lecLine(x.m, x.f, fk))
      .filter((l) => l && !seenLines.has(l.label) && seenLines.add(l.label));
  if (!teams.length && !players.length && !lines.length)
    return (
      '<section class="dp-block lec"><h3>💡 Lectura automática</h3><p class="small muted">Todavía no hay ' +
      "partidos registrados de estos equipos o jugadores. Cuando termine cada partido de tus cupones, la app " +
      "guarda las estadísticas y aquí verás cómo vienen.</p></section>"
    );
  const tone = (t) => (t ? " is-" + t : "");
  const teamHtml = teams
    .map(
      (t) =>
        '<li class="lec-item' +
        tone(t.racha?.tone) +
        '"><span class="lec-ico">🛡️</span><div><p><b>' +
        esc(t.name) +
        "</b>" +
        (t.comp ? " <small>(" + esc(t.comp) + ")</small>" : "") +
        " " +
        esc(t.racha?.txt || "así viene") +
        (t.form.length
          ? ' <span class="lec-form">' +
            t.form.map((x) => '<i class="f-' + x + '">' + x + "</i>").join("") +
            "</span>"
          : "") +
        "</p>" +
        (t.stats.length
          ? "<small>Promedia " + esc(t.stats.join(", ")) + " · últimos " + t.n + "</small>"
          : "") +
        "</div></li>",
    )
    .join("");
  const playerHtml = players
    .map(
      (p) =>
        '<li class="lec-item' +
        tone(p.tone) +
        '"><span class="lec-ico">👟</span><div><p><b>' +
        esc(p.name) +
        "</b>" +
        (p.equipo ? " <small>(" + esc(p.equipo) + ")</small>" : "") +
        " " +
        esc(p.txt) +
        "</p><small>Promedia " +
        esc(p.stats.join(", ")) +
        " · últimos " +
        p.n +
        "</small></div></li>",
    )
    .join("");
  const lineHtml = lines
    .map(
      (l) =>
        '<li class="lec-item' +
        tone(l.tone) +
        '"><span class="lec-ico">' +
        (l.tone === "good" ? "✅" : l.tone === "bad" ? "⚠️" : "📏") +
        "</span><div><p><b>" +
        esc(l.label) +
        "</b></p><small>Se habría cumplido en <b>" +
        l.hits +
        " de " +
        l.n +
        "</b> · " +
        esc(l.who) +
        "</small></div></li>",
    )
    .join("");
  return (
    '<section class="dp-block lec"><h3>💡 Lectura automática</h3>' +
    '<p class="small muted">Con tus registros y los datos oficiales de los partidos ya jugados.</p>' +
    '<ul class="lec-list">' +
    teamHtml +
    playerHtml +
    lineHtml +
    "</ul></section>"
  );
}
{
  const prevPanel = renderMatchDataPanel;
  renderMatchDataPanel = function (tab, f, merged) {
    const html = prevPanel.apply(this, arguments);
    if (tab !== "datos") return html;
    let lec = "";
    try {
      lec = lecturaHtml(f, merged);
    } catch {}
    return lec + html;
  };
}
