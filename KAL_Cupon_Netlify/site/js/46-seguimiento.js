// V37 · Seguimiento (en Escudos y fotos): tus clubes, selecciones y jugadores apostados, sacados de todo tu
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
const rangeDays = () => PROX_RANGES.find((r) => r[0] === segRange)?.[2] || 3;
function readProx() {
  try {
    return JSON.parse(localStorage.getItem(PROX_CACHE) || "null");
  } catch {
    return null;
  }
}
async function loadProximos(force = false) {
  const teams = segTeamsToQuery();
  if (!teams.length) return;
  const key = rangeDays() + "|" + teams.map(crestNorm).sort().join("|"),
    hit = readProx();
  if (!force && hit?.key === key && Date.now() - hit.at < 30 * 60000) return;
  segBusy = true;
  segError = "";
  renderSeguimiento();
  try {
    const r = await fetch(
      "/api/proximos?" +
        new URLSearchParams({ dias: String(Math.max(rangeDays(), 2)), equipos: teams.join("|") }),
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
    renderSeguimiento();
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
    (p.seguidos?.length ? " · ⭐ " + esc(p.seguidos.join(", ")) : "") +
    "</small></label>"
  );
}
function proxHtml() {
  const st = segState(),
    teams = segTeamsToQuery();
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
  if (!teams.length)
    return (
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
    '<p class="small muted seg-note">Sigues ' +
    teams.length +
    " equipo(s)" +
    (st.jugadores.length ? " (incluye los clubes de tus jugadores)" : "") +
    ". Hora de tu teléfono. Datos: football-data.org" +
    (cache?.at
      ? " · actualizado " +
        esc(new Date(cache.at).toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" }))
      : "") +
    ".</p>" +
    selAiHtml() +
    body +
    (n
      ? '<div class="seg-bar"><b>' +
        n +
        ' partido(s) elegidos</b><button type="button" class="btn sm" data-seg-copy>📋 Copiar</button><button type="button" class="btn gold sm" data-seg-ai>🤖 Analizar y combinar</button></div>'
      : "")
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
    '<div class="ph"><div><h2>⭐ Seguimiento</h2><div class="marketmeta">Tus clubes, selecciones y jugadores de todo tu historial. Sigue los que quieras y mira sus próximos partidos agrupados por hora.</div></div><span class="badge">⭐ ' +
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
  if (e.target.closest("[data-seg-ai]")) return runSelectionAi();
  if (e.target.closest("[data-seg-ai-cancel]")) return analystAbort?.abort();
  const cc = e.target.closest("[data-seg-copy-combo]");
  if (cc) {
    const v = parseAiVerdict(analystState().seleccion?.texto || ""),
      c = v?.combinaciones?.[Number(cc.dataset.segCopyCombo)];
    if (!c) return;
    const txt = (c.selecciones || [])
      .map((x) => x.partido + " · " + x.mercado + " · " + x.seleccion)
      .join("\n");
    (navigator.clipboard?.writeText(txt) || Promise.reject())
      .then(() => toast("📋 Combinación copiada."))
      .catch(() => toast("No se pudo copiar."));
    return;
  }
  if (e.target.closest("[data-seg-track-picks]")) {
    const r = addPicksFromText(analystState().seleccion?.texto || "");
    save();
    toast(
      r.added.length
        ? "🧪 " + r.added.length + " pick(s) en modo prueba (Analista → Picks de la IA)."
        : "Esos picks ya estaban registrados.",
    );
    return;
  }
  if (e.target.closest("[data-seg-ai-clear]")) {
    analystSave({ seleccion: null });
    return renderSeguimiento();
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

// ---------- 🤖 Analizar y combinar los partidos elegidos ----------
let segAiLive = null; // { estado, texto }
const SEL_MAX = 12;
async function runSelectionAi() {
  if (analystBusy) return toast("Ya hay un análisis en curso.");
  const ms = pickedMatches();
  if (!ms.length) return;
  if (ms.length > SEL_MAX)
    return toast("Elige como mucho " + SEL_MAX + " partidos: el análisis sale mejor y más barato.");
  if (!analystState().clave) {
    toast("Primero escribe el código del Analista en Analista → ⚙ Configurar.");
    return go("analyst");
  }
  if (!confirmAnalysisCost("seleccion", ms.length)) return;
  const datos = {
    texto: ms.map(matchLine).join("\n"),
    partidos: ms.map((p) => ({
      local: p.local.nombre,
      visitante: p.visitante.nombre,
      fecha: String(p.fecha).slice(0, 10),
    })),
    precisionAnalista: aiPrecisionPayload(),
    picksAnteriores: typeof picksPayload === "function" ? picksPayload() : undefined,
  };
  const h = analystShortHistory();
  if (h) datos.historial = h;
  datos.banca = {
    unidad: unitStake() || null,
    maxSelecciones: bankrollCfg().maxSel,
    rachaPerdidos: lossStreak(),
  };
  analystSave({ seleccionPartidos: ms });
  analystBusy = true;
  segAiLive = { estado: "Conectando…", texto: "" };
  renderSeguimiento();
  try {
    const { text, costo, modelo } = await analystRequest("seleccion", datos, {
      job: { destino: "seleccion", titulo: "Seguimiento" },
      onStatus: (st) => {
        segAiLive.estado = st;
        const el = $("segAiStatus");
        if (el) el.textContent = st;
      },
      onText: () => {
        segAiLive.estado = "Escribiendo…";
        const el = $("segAiStatus");
        if (el) el.textContent = "Escribiendo…";
      },
    });
    analystSave({ seleccion: { texto: text, fecha: new Date().toISOString(), costo, modelo } });
  } catch (e) {
    toast(e.name === "AbortError" ? "Análisis cancelado." : e.message);
  } finally {
    analystBusy = false;
    analystAbort = null;
    segAiLive = null;
    renderSeguimiento();
    $("segAiOut")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }
}
function selAiHtml() {
  if (segAiLive)
    return (
      '<section class="seg-ai" id="segAiOut"><div class="analyst-status"><span class="analyst-dot"></span><span id="segAiStatus">' +
      esc(segAiLive.estado) +
      '</span><button type="button" class="btn sm" data-seg-ai-cancel>Cancelar</button></div><p class="small muted">Puedes salir de la app: el análisis sigue y aparecerá al volver.</p></section>'
    );
  const last = analystState().seleccion;
  if (!last?.texto) return "";
  const v = parseAiVerdict(last.texto) || {},
    ms = analystState().seleccionPartidos || [],
    find = (name) =>
      ms.find((p) => overlap(String(name || ""), p.local.nombre + " " + p.visitante.nombre) >= 0.5),
    crests = (name) => {
      const p = find(name);
      return p
        ? crestHTML(p.local.escudo, p.local.nombre) + crestHTML(p.visitante.escudo, p.visitante.nombre)
        : "";
    },
    pc = (x) => (Number(x) > 0 ? Math.round(Number(x) * 100) + " %" : "—"),
    when = new Date(last.fecha);
  const partidos = Array.isArray(v.partidos) ? v.partidos : [],
    combos = Array.isArray(v.combinaciones) ? v.combinaciones : [],
    picks = Array.isArray(v.picks) ? v.picks : [];
  return (
    '<section class="seg-ai" id="segAiOut"><header class="seg-ai-head"><b>🤖 Análisis de tu selección</b><small>' +
    esc(
      when.toLocaleDateString("es-HN", { day: "numeric", month: "short" }) +
        " " +
        when.toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" }),
    ) +
    (last.costo ? " · " + esc(usdTxt(last.costo)) : "") +
    '</small><button type="button" class="linkish" data-seg-ai-clear>Cerrar</button></header>' +
    (v.resumen ? '<p class="seg-ai-sum">' + esc(v.resumen) + "</p>" : "") +
    (combos.length
      ? '<h4 class="seg-ai-h">🧩 Combinaciones</h4>' +
        combos
          .map(
            (c, i) =>
              '<article class="seg-combo"><header><b>' +
              esc(c.nombre || "Combinación " + (i + 1)) +
              "</b><span>≈ " +
              pc(c.probabilidad) +
              (c.monto ? " · " + esc(c.monto) : "") +
              "</span></header>" +
              (c.selecciones || [])
                .map(
                  (x) =>
                    '<div class="seg-combo-leg">' +
                    crests(x.partido) +
                    "<span><b>" +
                    esc(x.partido || "") +
                    "</b><small>" +
                    esc([x.mercado, x.seleccion].filter(Boolean).join(" · ")) +
                    "</small></span><em>" +
                    pc(x.p) +
                    "</em></div>",
                )
                .join("") +
              '<div class="row"><button type="button" class="btn sm" data-seg-copy-combo="' +
              i +
              '">📋 Copiar</button></div></article>',
          )
          .join("")
      : "") +
    (picks.length
      ? '<h4 class="seg-ai-h">🎯 Mejores picks</h4>' +
        picks
          .map(
            (x) =>
              '<div class="seg-combo-leg is-pick">' +
              crests(x.partido) +
              "<span><b>" +
              esc(x.partido || "") +
              "</b><small>" +
              esc([x.mercado, x.seleccion].filter(Boolean).join(" · ")) +
              "</small></span><em>" +
              pc(x.p) +
              "</em></div>",
          )
          .join("") +
        '<div class="row"><button type="button" class="btn sm" data-seg-track-picks>🧪 Seguirlos en modo prueba</button></div>'
      : "") +
    (partidos.length
      ? '<details class="seg-ai-more"><summary>🔎 Partido por partido (' +
        partidos.length +
        ")</summary>" +
        partidos
          .map(
            (x) =>
              '<div class="seg-combo-leg' +
              (/descart/i.test(x.accion || "") ? " is-cut" : "") +
              '">' +
              crests(x.partido) +
              "<span><b>" +
              esc(x.partido || "") +
              "</b><small>" +
              esc(
                /descart/i.test(x.accion || "")
                  ? "Descartar · " + (x.motivo || "")
                  : [x.mercado, x.seleccion].filter(Boolean).join(" · ") + (x.motivo ? " — " + x.motivo : ""),
              ) +
              "</small></span><em>" +
              (/descart/i.test(x.accion || "") ? "✂️" : pc(x.p)) +
              "</em></div>",
          )
          .join("") +
        "</details>"
      : "") +
    '<details class="seg-ai-more"><summary>Ver el análisis completo</summary><div class="analyst-md">' +
    renderMd(stripAiJson(last.texto)) +
    "</div></details></section>"
  );
}
