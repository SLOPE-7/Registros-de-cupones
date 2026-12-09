// V37 · Seguimiento (pestaña propia): tus clubes, selecciones y jugadores apostados, sacados de todo tu
// historial y agrupados por liga o competición. Marcas con ⭐ los que quieres seguir y «📅 Próximos» trae sus
// partidos reales (football-data.org, /api/proximos) agrupados en franjas de 1 hora (07:00–08:00, 08:00–09:00…)
// para ver qué partidos cercanos se pueden combinar. Lo que sigues se guarda en db.seguimiento y se sincroniza.
"use strict";

const PROX_CACHE = "kal_proximos_v1",
  PROX_RANGES = [
    ["hoy", "Hoy", 1],
    ["manana", "Mañana", 2],
    ["3", "3 días", 3],
    ["7", "7 días", 7],
  ];
let segTab = null,
  segQuery = "",
  segRange = "3",
  segBusy = false,
  segError = "",
  segPicked = new Set();

const segState = () => {
  db.seguimiento = db.seguimiento && typeof db.seguimiento === "object" ? db.seguimiento : {};
  db.seguimiento.equipos = Array.isArray(db.seguimiento.equipos) ? db.seguimiento.equipos : [];
  db.seguimiento.jugadores = Array.isArray(db.seguimiento.jugadores) ? db.seguimiento.jugadores : [];
  return db.seguimiento;
};
const isFollowed = (list, name) => list.some((x) => crestNorm(x) === crestNorm(name));

// ---------- Catálogo desde tu historial ----------
function segCatalog() {
  const teams = new Map();
  db.coupons.forEach((c) =>
    (c.fixtures || []).forEach((f) => {
      const comp = canonicalCompetition(f.competition || f.league) || "Sin competición",
        when = scheduleISO(f) || String(c.created || "").slice(0, 10);
      [
        [f.home, f.homeCrest],
        [f.away, f.awayCrest],
      ].forEach(([name, crest]) => {
        const k = crestNorm(name);
        if (!k) return;
        const e = teams.get(k) || { name, crest: "", n: 0, last: "", comps: new Map() };
        e.n++;
        if (!e.crest && crest) e.crest = crest;
        if (when > e.last) e.last = when;
        e.comps.set(comp, (e.comps.get(comp) || 0) + 1);
        teams.set(k, e);
      });
    }),
  );
  const out = { clubes: [], selecciones: [] };
  teams.forEach((e) => {
    const sel = typeof findCountryLocal === "function" && !!findCountryLocal(e.name);
    // La liga donde más lo apostaste (las copas europeas cuentan menos que su liga).
    const comps = [...e.comps.entries()].sort(
      (a, b) => b[1] - a[1] + (/champions|europa|conference|copa|cup/i.test(a[0]) ? 0.5 : 0),
    );
    (sel ? out.selecciones : out.clubes).push({ ...e, comp: comps[0]?.[0] || "Sin competición" });
  });
  const byN = (a, b) => b.n - a.n || a.name.localeCompare(b.name);
  out.clubes.sort(byN);
  out.selecciones.sort(byN);
  let players = [];
  try {
    players = collectPlayerBets().sort((a, b) => b.count - a.count);
  } catch {}
  out.jugadores = players;
  return out;
}

// ---------- Próximos partidos ----------
function segTeamsToQuery() {
  const st = segState(),
    cat = segCatalog(),
    names = new Set(st.equipos);
  // De los jugadores que sigues, su club o selección.
  // («Equipo (XXX)» es un club que no se pudo identificar: no se busca.)
  cat.jugadores
    .filter((p) => isFollowed(st.jugadores, p.name) && p.club && !/^Equipo \(/.test(p.club))
    .forEach((p) => names.add(p.club));
  return [...names].map((n) => (typeof fdAlias === "function" && fdAlias(n)) || n);
}
// V71 · Competiciones donde apuestas (las que tiene el plan gratis de football-data.org).
const SEG_COMPS = [
  ["CL", "Champions League"],
  ["PL", "Premier League"],
  ["PD", "LaLiga"],
  ["SA", "Serie A"],
  ["BL1", "Bundesliga"],
  ["FL1", "Ligue 1"],
  ["DED", "Eredivisie"],
  ["PPL", "Primeira Liga"],
  ["ELC", "Championship"],
  ["BSA", "Brasileirão"],
  ["CLI", "Copa Libertadores"],
  ["WC", "Mundial"],
  ["EC", "Eurocopa"],
];
const SEG_DE_KM = {
  E0: "PL",
  E1: "ELC",
  SP1: "PD",
  I1: "SA",
  D1: "BL1",
  F1: "FL1",
  N1: "DED",
  P1: "PPL",
  BRA: "BSA",
};
function segCompCode(nombre) {
  const t = crestNorm(nombre);
  if (!t) return null;
  if (
    /\b(concacaf|afc|caf|conmebol|ofc|asia|africa|asiatica|africana|femenin|women|juvenil|youth|sub ?\d+|u\d+)\b/.test(
      t,
    )
  ) {
    if (/libertadores/.test(t)) return "CLI";
    return null;
  }
  if (/champions league|liga (de )?campeones/.test(t)) return "CL";
  if (/libertadores/.test(t)) return "CLI";
  if (/eurocopa|european championship|\beuro 20/.test(t)) return "EC";
  if (/mundial|world cup|copa del mundo/.test(t) && !/club/.test(t)) return "WC";
  const km = typeof kmLigaPorTexto === "function" ? kmLigaPorTexto(nombre) : null;
  return km ? SEG_DE_KM[km] || null : null;
}
// Las que aparecen en tus cupones (de la que más apuestas a la que menos).
function segMisComps() {
  const n = new Map();
  db.coupons.forEach((c) =>
    (c.fixtures || []).forEach((f) => {
      const k = segCompCode(f.competition || f.league);
      if (k) n.set(k, (n.get(k) || 0) + 1);
    }),
  );
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}
function segCompsToQuery() {
  const st = segState(),
    off = new Set(Array.isArray(st.compsOff) ? st.compsOff : []);
  return segMisComps().filter((k) => !off.has(k));
}
const segCompName = (k) => SEG_COMPS.find((x) => x[0] === k)?.[1] || k;
const rangeDays = () => PROX_RANGES.find((r) => r[0] === segRange)?.[2] || 3;
function readProx() {
  try {
    return JSON.parse(localStorage.getItem(PROX_CACHE) || "null");
  } catch {
    return null;
  }
}
// V52 · Seguimiento solo se redibuja si está a la vista (al abrirlo se dibuja de todos modos).
const segVisible = () => {
  const v = $("view-seguimiento");
  return !!v && v.offsetParent !== null;
};
async function loadProximos(force = false) {
  const teams = segTeamsToQuery(),
    comps = segCompsToQuery();
  if (!teams.length && !comps.length) return;
  const key =
      rangeDays() + "|" + teams.map(crestNorm).sort().join("|") + "|c:" + comps.slice().sort().join(","),
    hit = readProx();
  if (!force && hit?.key === key && Date.now() - hit.at < 30 * 60000) return;
  segBusy = true;
  segError = "";
  if (segVisible()) renderSeguimiento();
  if (typeof renderIaPicker === "function") renderIaPicker();
  try {
    const r = await fetch(
      "/api/proximos?" +
        new URLSearchParams({
          dias: String(Math.max(rangeDays(), 2)),
          equipos: teams.join("|"),
          ...(comps.length ? { comps: comps.join("|") } : {}),
        }),
    );
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "No se pudieron traer los partidos (error " + r.status + ").");
    try {
      localStorage.setItem(PROX_CACHE, JSON.stringify({ key, at: Date.now(), data: j }));
    } catch {}
  } catch (e) {
    segError = e.message;
  } finally {
    segBusy = false;
    if (segVisible()) renderSeguimiento();
    if (typeof renderIaPicker === "function") renderIaPicker();
  }
}
const pad2 = (n) => String(n).padStart(2, "0");
const localDayKey = (d) => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
function dayLabel(d) {
  const k = localDayKey(d),
    hoy = localDayKey(new Date()),
    man = localDayKey(new Date(Date.now() + 86400000));
  return k === hoy
    ? "Hoy"
    : k === man
      ? "Mañana"
      : d.toLocaleDateString("es-HN", { weekday: "long", day: "numeric", month: "short" }).replace(".", "");
}
// Agrupa en franjas de 1 hora (hora local): { día, desde, hasta, partidos[] }.
function hourSlots(partidos) {
  const now = Date.now(),
    days = rangeDays(),
    limit = new Date();
  limit.setHours(0, 0, 0, 0);
  const end = limit.getTime() + days * 86400000,
    start = segRange === "manana" ? limit.getTime() + 86400000 : 0;
  const slots = new Map();
  (partidos || []).forEach((p) => {
    const d = new Date(p.fecha),
      t = d.getTime();
    if (!(t >= start && t < end) || t < now - 2 * 3600000) return;
    const k = localDayKey(d) + " " + pad2(d.getHours());
    if (!slots.has(k)) slots.set(k, { d, h: d.getHours(), partidos: [] });
    slots.get(k).partidos.push(p);
  });
  return [...slots.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, s]) => ({
      k,
      ...s,
      partidos: s.partidos.sort((x, y) => String(x.fecha).localeCompare(String(y.fecha))),
    }));
}
const timeOf = (iso) => {
  const d = new Date(iso);
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
};
function proxMatchRow(p, k) {
  const id = String(p.id),
    on = segPicked.has(id);
  const crest = (url, name) => crestHTML(url || "", name);
  return (
    '<label class="seg-match' +
    (on ? " is-on" : "") +
    '"><input type="checkbox" data-seg-pick="' +
    esc(id) +
    '"' +
    (on ? " checked" : "") +
    '><span class="seg-time">' +
    esc(timeOf(p.fecha)) +
    '</span><span class="seg-teams">' +
    crest(p.local.escudo, p.local.nombre) +
    "<b>" +
    esc(p.local.nombre) +
    "</b><small>vs</small><b>" +
    esc(p.visitante.nombre) +
    "</b>" +
    crest(p.visitante.escudo, p.visitante.nombre) +
    '</span><small class="seg-comp">' +
    esc(p.competicion) +
    (p.seguidos?.length ? " · ⭐ " + esc(p.seguidos.join(", ")) : p.porCompeticion ? " · 🏆" : "") +
    "</small></label>"
  );
}
function proxHtml() {
  const st = segState(),
    teams = segTeamsToQuery(),
    mis = segMisComps(),
    comps = segCompsToQuery();
  const compChips = mis.length
    ? '<div class="seg-comps"><small>🏆 Partidos de tus competiciones:</small><div class="chips">' +
      mis
        .map(
          (k) =>
            '<button type="button" class="chip' +
            (comps.includes(k) ? " active" : "") +
            '" data-seg-comp="' +
            k +
            '" aria-pressed="' +
            comps.includes(k) +
            '">' +
            esc(segCompName(k)) +
            "</button>",
        )
        .join("") +
      "</div></div>"
    : "";
  const chips =
    '<div class="chips seg-ranges" role="group">' +
    PROX_RANGES.map(
      ([k, t]) =>
        '<button type="button" class="chip' +
        (segRange === k ? " active" : "") +
        '" data-seg-range="' +
        k +
        '">' +
        t +
        "</button>",
    ).join("") +
    '<button type="button" class="chip" data-seg-refresh aria-label="Actualizar">↻</button></div>';
  if (!teams.length && !comps.length)
    return (
      compChips +
      '<div class="empty small"><strong>Aún no sigues a nadie</strong>Marca con ⭐ tus clubes, selecciones o jugadores en las pestañas de arriba y aquí verás sus próximos partidos agrupados por hora.</div>' +
      '<button type="button" class="btn gold sm" data-seg-top>⭐ Seguir mis 10 clubes más apostados</button>'
    );
  const cache = readProx(),
    data = cache?.data;
  let body = "";
  if (segBusy && !data)
    body =
      '<div class="analyst-status"><span class="analyst-dot"></span>Buscando los próximos partidos…</div>';
  else if (segError) body = '<div class="notice analyst-error">' + esc(segError) + "</div>";
  const slots = hourSlots(data?.partidos);
  if (data && !slots.length)
    body +=
      '<div class="empty small"><strong>Sin partidos en este rango</strong>Prueba con más días. Solo aparecen las competiciones del plan gratis de football-data.org (ligas principales de Europa, Champions, Brasil, Mundial y Eurocopa).</div>';
  let lastDay = "";
  slots.forEach((s) => {
    const day = localDayKey(s.d);
    if (day !== lastDay) {
      body += '<h4 class="seg-day">' + esc(dayLabel(s.d)) + "</h4>";
      lastDay = day;
    }
    const picked = s.partidos.filter((p) => segPicked.has(String(p.id))).length;
    body +=
      '<section class="seg-slot' +
      (s.partidos.length > 1 ? " is-multi" : "") +
      '"><header><b>' +
      pad2(s.h) +
      ":00 – " +
      pad2((s.h + 1) % 24) +
      ":00</b><span>" +
      s.partidos.length +
      " partido" +
      (s.partidos.length === 1 ? "" : "s") +
      (s.partidos.length > 1 ? " · combinables" : "") +
      "</span></header>" +
      s.partidos.map((p) => proxMatchRow(p, s.k)).join("") +
      '<div class="seg-slot-actions"><button type="button" class="btn sm" data-seg-slot-all="' +
      esc(s.k) +
      '">' +
      (picked === s.partidos.length ? "Quitar todos" : "Elegir todos") +
      "</button></div></section>";
  });
  const n = pickedMatches().length;
  return (
    chips +
    compChips +
    '<p class="small muted seg-note">' +
    (teams.length
      ? "Sigues " +
        teams.length +
        " equipo(s)" +
        (st.jugadores.length ? " (incluye los clubes de tus jugadores)" : "")
      : "No sigues equipos") +
    (comps.length
      ? " y ves todos los partidos de " + comps.length + " competición(es) donde apuestas (🏆)"
      : "") +
    ". Hora de tu teléfono. Datos: football-data.org" +
    (cache?.at
      ? " · actualizado " +
        esc(new Date(cache.at).toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" }))
      : "") +
    ".</p>" +
    body +
    (n ? '<div class="seg-bar-space" aria-hidden="true"></div>' : "")
  );
}

// ---------- Listas de clubes, selecciones y jugadores ----------
function teamListHtml(list, kind) {
  const st = segState(),
    q = crestNorm(segQuery);
  const rows = list.filter((t) => !q || crestNorm(t.name).includes(q) || crestNorm(t.comp).includes(q));
  if (!rows.length)
    return (
      '<div class="empty small">' +
      (q
        ? "No hay " + (kind === "selecciones" ? "selecciones" : "clubes") + " con ese nombre."
        : "Aún no hay " + (kind === "selecciones" ? "selecciones" : "clubes") + " en tus cupones.") +
      "</div>"
    );
  const groups = new Map();
  rows.forEach((t) => {
    if (!groups.has(t.comp)) groups.set(t.comp, []);
    groups.get(t.comp).push(t);
  });
  return [...groups.entries()]
    .sort((a, b) => b[1].reduce((s, t) => s + t.n, 0) - a[1].reduce((s, t) => s + t.n, 0))
    .map(([comp, ts], gi) => {
      const on = ts.filter((t) => isFollowed(st.equipos, t.name)).length;
      return (
        '<details class="seg-group"' +
        (q || on || gi < 1 ? " open" : "") +
        "><summary><b>" +
        esc(comp) +
        "</b><span>" +
        ts.length +
        (on ? " · ⭐ " + on : "") +
        "</span></summary>" +
        ts
          .map((t) => {
            const f = isFollowed(st.equipos, t.name);
            return (
              '<div class="seg-row">' +
              crestHTML(t.crest, t.name) +
              "<span><b>" +
              esc(t.name) +
              "</b><small>" +
              t.n +
              " apuesta" +
              (t.n === 1 ? "" : "s") +
              (t.last ? " · última " + esc(t.last.split("-").reverse().slice(0, 2).join("/")) : "") +
              '</small></span><button type="button" class="seg-star' +
              (f ? " is-on" : "") +
              '" data-seg-team="' +
              esc(t.name) +
              '" aria-pressed="' +
              f +
              '" aria-label="' +
              (f ? "Dejar de seguir " : "Seguir ") +
              esc(t.name) +
              '">' +
              (f ? "⭐" : "☆") +
              "</button></div>"
            );
          })
          .join("") +
        "</details>"
      );
    })
    .join("");
}
function playerRowHtml(p, st) {
  const f = isFollowed(st.jugadores, p.name),
    photo = typeof resolveImage === "function" ? resolveImage(p.photo) : p.photo,
    ini = p.name
      .split(/\s+/)
      .map((x) => x[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
  return (
    '<div class="seg-row">' +
    (photo
      ? '<img class="seg-photo" src="' + esc(photo) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
      : '<span class="team-fallback seg-photo">' + esc(ini) + "</span>") +
    "<span><b>" +
    esc(p.name) +
    "</b><small>" +
    (p.count || 0) +
    " apuesta" +
    (p.count === 1 ? "" : "s") +
    '</small></span><button type="button" class="seg-star' +
    (f ? " is-on" : "") +
    '" data-seg-player="' +
    esc(p.name) +
    '" aria-pressed="' +
    f +
    '" aria-label="' +
    (f ? "Dejar de seguir " : "Seguir ") +
    esc(p.name) +
    '">' +
    (f ? "⭐" : "☆") +
    "</button></div>"
  );
}
function playerListHtml(list) {
  const st = segState(),
    q = crestNorm(segQuery);
  const rows = list.filter((p) => !q || crestNorm(p.name).includes(q) || crestNorm(p.club).includes(q));
  if (!rows.length)
    return q
      ? '<div class="empty small">No hay jugadores con ese nombre.</div>'
      : '<div class="empty small"><strong>Aún no hay jugadores</strong>Aparecen aquí cuando guardas cupones con mercados de jugador (remates, goles, tarjetas…).</div>';
  const club = (p) => (p.club && !/^Equipo \(/.test(p.club) ? p.club : "Sin club identificado");
  const groups = new Map();
  rows.forEach((p) => {
    if (!groups.has(club(p))) groups.set(club(p), []);
    groups.get(club(p)).push(p);
  });
  const followed = rows.filter((p) => isFollowed(st.jugadores, p.name));
  const group = (title, ps, open) =>
    '<details class="seg-group"' +
    (open ? " open" : "") +
    "><summary><b>" +
    esc(title) +
    "</b><span>" +
    ps.length +
    (ps.some((p) => isFollowed(st.jugadores, p.name))
      ? " · ⭐ " + ps.filter((p) => isFollowed(st.jugadores, p.name)).length
      : "") +
    "</span></summary>" +
    ps.map((p) => playerRowHtml(p, st)).join("") +
    "</details>";
  return (
    (!q && followed.length ? group("⭐ Los que sigues", followed, true) : "") +
    (!q ? group("🔥 Más apostados", rows.slice(0, 8), !followed.length) : "") +
    [...groups.entries()]
      .sort(
        (a, b) => b[1].reduce((n, p) => n + (p.count || 0), 0) - a[1].reduce((n, p) => n + (p.count || 0), 0),
      )
      .map(([c, ps]) => group(c, ps, !!q))
      .join("")
  );
}

// ---------- Sección ----------
function renderSeguimiento() {
  const view = $("view-seguimiento");
  if (!view) return;
  let el = $("segPanel");
  if (!el) {
    el = document.createElement("section");
    el.id = "segPanel";
    el.className = "panel seg-panel";
    view.prepend(el);
  }
  const st = segState(),
    cat = segCatalog();
  if (!segTab) segTab = st.equipos.length || st.jugadores.length ? "proximos" : "clubes";
  const followedTeams = st.equipos.length,
    tabs = [
      ["proximos", "📅 Próximos"],
      ["clubes", "🏟️ Clubes (" + cat.clubes.length + ")"],
      ["selecciones", "🌎 Selecciones (" + cat.selecciones.length + ")"],
      ["jugadores", "👤 Jugadores (" + cat.jugadores.length + ")"],
    ];
  const scrollY = el.querySelector(".seg-body")?.scrollTop || 0;
  el.innerHTML =
    '<div class="ph"><div><h2>⭐ Seguimiento</h2><div class="marketmeta">Sigue tus equipos y jugadores; elige sus próximos partidos y analízalos con la IA.</div></div><span class="badge">⭐ ' +
    (followedTeams + st.jugadores.length) +
    '</span></div><div class="pb"><nav class="seg-tabs" role="tablist">' +
    tabs
      .map(
        ([k, t]) =>
          '<button type="button" role="tab" class="seg-tab' +
          (segTab === k ? " active" : "") +
          '" aria-selected="' +
          (segTab === k) +
          '" data-seg-tab="' +
          k +
          '">' +
          t +
          "</button>",
      )
      .join("") +
    "</nav>" +
    (segTab !== "proximos"
      ? '<input class="input seg-search" id="segSearch" type="search" placeholder="Buscar por nombre o liga" value="' +
        esc(segQuery) +
        '" autocomplete="off">'
      : "") +
    '<div class="seg-body">' +
    (segTab === "proximos"
      ? proxHtml()
      : segTab === "jugadores"
        ? playerListHtml(cat.jugadores)
        : teamListHtml(cat[segTab], segTab)) +
    "</div></div>";
  showCrestImagesIn(el);
  const body = el.querySelector(".seg-body");
  if (body && scrollY) body.scrollTop = scrollY;
}
function toggleFollow(listName, name) {
  const st = segState(),
    list = st[listName],
    i = list.findIndex((x) => crestNorm(x) === crestNorm(name));
  if (i >= 0) list.splice(i, 1);
  else list.push(name);
  st.updatedAt = new Date().toISOString();
  save();
  renderSeguimiento();
}
function pickedMatches() {
  const vis = new Set(
    hourSlots(readProx()?.data?.partidos).flatMap((x) => x.partidos.map((p) => String(p.id))),
  );
  return (readProx()?.data?.partidos || []).filter(
    (p) => segPicked.has(String(p.id)) && vis.has(String(p.id)),
  );
}
const matchLine = (p) =>
  p.local.nombre +
  " vs " +
  p.visitante.nombre +
  " — " +
  new Date(p.fecha).toLocaleDateString("es-HN", { day: "2-digit", month: "2-digit" }) +
  " " +
  timeOf(p.fecha) +
  " (" +
  p.competicion +
  ")";

document.addEventListener("click", (e) => {
  const cb = e.target.closest("[data-seg-comp]");
  if (cb) {
    const st = segState(),
      k = cb.dataset.segComp,
      off = new Set(Array.isArray(st.compsOff) ? st.compsOff : []);
    off.has(k) ? off.delete(k) : off.add(k);
    st.compsOff = [...off];
    st.updatedAt = new Date().toISOString();
    save();
    renderSeguimiento();
    loadProximos();
    return;
  }
  const t = e.target.closest("[data-seg-tab]");
  if (t) {
    segTab = t.dataset.segTab;
    segQuery = "";
    renderSeguimiento();
    if (segTab === "proximos") loadProximos();
    return;
  }
  const tm = e.target.closest("[data-seg-team]");
  if (tm) return toggleFollow("equipos", tm.dataset.segTeam);
  const pl = e.target.closest("[data-seg-player]");
  if (pl) return toggleFollow("jugadores", pl.dataset.segPlayer);
  if (e.target.closest("[data-seg-top]")) {
    const st = segState();
    segCatalog()
      .clubes.slice(0, 10)
      .forEach((c) => !isFollowed(st.equipos, c.name) && st.equipos.push(c.name));
    save();
    toast("⭐ Sigues tus 10 clubes más apostados.");
    renderSeguimiento();
    return loadProximos(true);
  }
  const r = e.target.closest("[data-seg-range]");
  if (r) {
    segRange = r.dataset.segRange;
    renderSeguimiento();
    return loadProximos();
  }
  if (e.target.closest("[data-seg-refresh]")) return loadProximos(true);
  const all = e.target.closest("[data-seg-slot-all]");
  if (all) {
    const s = hourSlots(readProx()?.data?.partidos).find((x) => x.k === all.dataset.segSlotAll);
    if (!s) return;
    const ids = s.partidos.map((p) => String(p.id)),
      every = ids.every((id) => segPicked.has(id));
    ids.forEach((id) => (every ? segPicked.delete(id) : segPicked.add(id)));
    return renderSeguimiento();
  }
  if (e.target.closest("[data-seg-copy]")) {
    const txt = pickedMatches().map(matchLine).join("\n");
    (navigator.clipboard?.writeText(txt) || Promise.reject())
      .then(() => toast("📋 Partidos copiados."))
      .catch(() => toast("No se pudo copiar."));
    return;
  }
  if (e.target.closest("[data-seg-to-ia]")) {
    // Los partidos elegidos pasan a 🤖 IA → 🎯 Partidos, donde se analizan y combinan.
    const ms = pickedMatches(),
      n = iaAddMatches(ms);
    segPicked.clear();
    iaShowTab("partidos");
    go("analyst");
    iaShowTab("partidos");
    toast(
      n
        ? "🤖 " + n + " partido(s) listos para analizar."
        : ms.length
          ? "Esos partidos ya estaban en la lista (máximo " + IA_MAX + ")."
          : "Elige partidos primero.",
    );
  }
});
document.addEventListener("change", (e) => {
  const p = e.target.closest("[data-seg-pick]");
  if (!p) return;
  p.checked ? segPicked.add(p.dataset.segPick) : segPicked.delete(p.dataset.segPick);
  renderSeguimiento();
});
document.addEventListener("input", (e) => {
  if (e.target.id !== "segSearch") return;
  segQuery = e.target.value;
  clearTimeout(renderSeguimiento.t);
  renderSeguimiento.t = setTimeout(() => {
    renderSeguimiento();
    const i = $("segSearch");
    if (i) {
      i.focus();
      i.setSelectionRange(i.value.length, i.value.length);
    }
  }, 250);
});
// Pestaña propia (Más → ⭐ Seguimiento).
function renderSeguimientoView() {
  renderSeguimiento();
  if (segTab === "proximos") loadProximos();
}

// V71 · La barra «N elegidos · Copiar · Analizar» va directo en la página (fuera de los paneles, que con el
// diseño V65 impiden que algo quede fijo en la pantalla): siempre visible sobre el menú de abajo.
function segBarSync() {
  const n =
    segTab === "proximos" && typeof activeView !== "undefined" && activeView === "seguimiento"
      ? pickedMatches().length
      : 0;
  let b = $("segBar");
  if (!n) return b?.remove();
  if (!b) {
    b = document.createElement("div");
    b.id = "segBar";
    b.className = "seg-bar";
    document.body.append(b);
  }
  b.innerHTML =
    "<b>" +
    n +
    (n === 1 ? " elegido" : " elegidos") +
    '</b><button type="button" class="btn sm" data-seg-copy>📋 Copiar</button><button type="button" class="btn gold sm" data-seg-to-ia>🤖 Analizar</button>';
}
{
  const segRenderBase = renderSeguimiento;
  renderSeguimiento = function () {
    segRenderBase();
    segBarSync();
  };
}
