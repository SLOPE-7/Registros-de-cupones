// V39 · 🤖 IA: todo lo de la IA en una sola pestaña (con acceso en la barra de abajo), en 4 secciones en vez de
// una página larga:
// - 🎯 Partidos: eliges partidos reales («＋ Agregar partidos» trae los próximos de los equipos que sigues,
//   agrupados por hora) o los escribes/pegas con las cuotas de tu casa. «🤖 Analizar y combinar» analiza cada
//   partido, arma combinaciones cortas y da los mejores picks, que quedan registrados en modo prueba.
// - 🔍 Cupón: revisar un cupón antes de apostar, informes guardados y la calculadora de valor.
// - 📈 Resultados: cómo le va a la IA (modo prueba y apuestas reales) y tú frente a la IA.
// - 📊 Mi juego: análisis de tu historial y de tu semana.
// Cambiar de sección no vuelve a dibujar la pantalla (un análisis en curso sigue mostrando su avance).
"use strict";

const IA_TABS = [
    ["partidos", "🎯", "Partidos"],
    ["cupon", "🔍", "Cupón"],
    ["resultados", "📈", "Resultados"],
    ["juego", "📊", "Mi juego"],
  ],
  IA_MAX = 12;
let iaTab = (() => {
    try {
      const t = localStorage.getItem("kal_ia_tab");
      return IA_TABS.some((x) => x[0] === t) ? t : "partidos";
    } catch {
      return "partidos";
    }
  })(),
  iaSelLive = null, // { estado } mientras corre «Analizar y combinar»
  iaPickerQuery = "";

// ---------- Partidos elegidos (se guardan con el Analista) ----------
const iaSlim = (p) => ({
  id: String(p.id),
  fecha: p.fecha,
  competicion: p.competicion || "",
  local: { nombre: p.local?.nombre || "", escudo: p.local?.escudo || "" },
  visitante: { nombre: p.visitante?.nombre || "", escudo: p.visitante?.escudo || "" },
});
// Los partidos que ya se jugaron (más de 3 h desde el inicio) salen solos de la lista.
function iaMatches() {
  const list = Array.isArray(analystState().iaPartidos) ? analystState().iaPartidos : [];
  return list.filter((p) => !p.fecha || new Date(p.fecha).getTime() > Date.now() - 3 * 3600000);
}
const iaSetMatches = (list) =>
  analystSave({
    iaPartidos: list
      .slice()
      .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))
      .slice(0, IA_MAX),
  });
function iaAddMatches(ms) {
  const cur = iaMatches(),
    ids = new Set(cur.map((p) => p.id));
  let n = 0;
  ms.forEach((p) => {
    if (ids.has(String(p.id)) || cur.length >= IA_MAX) return;
    cur.push(iaSlim(p));
    ids.add(String(p.id));
    n++;
  });
  iaSetMatches(cur);
  return n;
}
// Texto pegado de la casa: fuera las líneas de relleno («competitor logo», «logo»…).
const iaCleanText = (t) =>
  String(t || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(?:competitor logo|competitor|logo|vs\.?)$/i.test(l))
    .join("\n")
    .replace(/\n(?=vs\.?\n)/gi, " ");
function iaWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return dayLabel(d).replace(/^\w/, (c) => c.toUpperCase()) + " " + timeOf(iso);
}

// ---------- Secciones ----------
function iaMatchRowHtml(p) {
  return (
    '<div class="ia-match"><span class="ia-teams">' +
    crestHTML(p.local.escudo, p.local.nombre) +
    "<b>" +
    esc(p.local.nombre) +
    "</b><small>vs</small><b>" +
    esc(p.visitante.nombre) +
    "</b>" +
    crestHTML(p.visitante.escudo, p.visitante.nombre) +
    '</span><small class="ia-when">' +
    esc(iaWhen(p.fecha)) +
    (p.competicion ? " · " + esc(p.competicion) : "") +
    '</small><button type="button" class="ia-x" data-ia-del="' +
    esc(p.id) +
    '" aria-label="Quitar ' +
    esc(p.local.nombre + " vs " + p.visitante.nombre) +
    '">✕</button></div>'
  );
}
// Interruptor de calidad a la vista, junto al botón de analizar (antes solo estaba en ⚙ Ajustes).
function iaModeHtml() {
  const q = analystQuality();
  const opt = (k, ico, t, sub) =>
    '<button type="button" role="radio" aria-checked="' +
    (q === k) +
    '" class="ia-mode-opt' +
    (q === k ? " is-on" : "") +
    '" data-analyst-quality="' +
    k +
    '"><span class="ia-mode-ico" aria-hidden="true">' +
    ico +
    "</span><span><b>" +
    t +
    "</b><small>" +
    sub +
    "</small></span></button>";
  return (
    '<div class="ia-mode is-' +
    q +
    '" role="radiogroup" aria-label="Modo de análisis">' +
    opt("economico", "💰", "Económico", "Rápido y barato") +
    opt("profundo", "🧠", "Experto", "A fondo · ≈ 4×") +
    "</div>"
  );
}
function iaPartidosHtml() {
  const st = analystState(),
    ms = iaMatches(),
    extra = st.iaExtra || "",
    n = ms.length + (extra.trim() ? (iaCleanText(extra).match(/\bvs\.?\b/gi) || []).length : 0);
  const est = n ? estimateAnalysisCost("seleccion", n) : 0;
  return (
    '<section class="ia-card"><header class="ia-card-h"><div><h3>Partidos para analizar</h3><small>La IA revisa cada uno, arma combinaciones y te da los mejores picks.</small></div><span class="ia-count">' +
    ms.length +
    "/" +
    IA_MAX +
    "</span></header>" +
    (ms.length
      ? '<div class="ia-list">' + ms.map(iaMatchRowHtml).join("") + "</div>"
      : '<div class="ia-empty">Aún no elegiste partidos. Toca <b>＋ Agregar partidos</b> para escogerlos de los próximos de tus equipos, o escríbelos abajo.</div>') +
    '<div class="ia-row"><button type="button" class="btn ia-add" data-ia-add>＋ Agregar partidos</button>' +
    (ms.length ? '<button type="button" class="btn sm ghost" data-ia-empty>Vaciar</button>' : "") +
    "</div>" +
    '<details class="ia-extra"' +
    (extra.trim() ? " open" : "") +
    '><summary>✍️ Escribir o pegar partidos (y cuotas de tu casa)</summary><textarea id="iaExtra" class="analyst-text" placeholder="Ej.\nReal Madrid vs PSV — 1: 1.55 · Más de 2.5: 1.62\nArsenal vs Dortmund — Ambos marcan: 1.70">' +
    esc(extra) +
    '</textarea><small class="muted">Con las cuotas reales la IA calcula el valor exacto; sin ellas te dice desde qué cuota vale la pena.</small></details>' +
    iaModeHtml() +
    '<button type="button" class="btn gold ia-go" data-ia-run>🤖 Analizar y combinar' +
    (n ? " (" + n + ")" : "") +
    "</button>" +
    (n ? '<p class="ia-cost">≈ ' + esc(usdTxt(est)) + " · tarda 1–2 min · puedes salir de la app</p>" : "") +
    '</section><div id="iaSelOut" aria-live="polite">' +
    iaSelHtml() +
    "</div>"
  );
}
function iaSavedReportsHtml(list) {
  return list
    .map((r) => {
      const v = parseAiVerdict(r.texto) || {};
      return (
        '<button type="button" class="air-saved-row" data-open-report="' +
        esc(r.id) +
        '"><span class="air-chip ' +
        verdictClass(v.veredicto) +
        '">' +
        esc(v.veredicto || "informe") +
        "</span><span><b>" +
        esc(r.titulo) +
        "</b><small>" +
        esc(new Date(r.fecha).toLocaleDateString("es-HN", { day: "numeric", month: "short" })) +
        " · " +
        (r.fixtures?.length || 0) +
        " partidos" +
        (r.costo ? " · " + esc(usdTxt(r.costo)) : "") +
        "</small></span><b>" +
        pctAi(Number(v.probabilidad)) +
        "</b></button>"
      );
    })
    .join("");
}
function iaCuponHtml() {
  const st = analystState(),
    sel = $("analystCouponPick")?.value || "",
    pending = db.coupons.filter((c) => calcCoupon(c).status === "pending"),
    reps = typeof reportsList === "function" ? reportsList() : [];
  return (
    '<section class="ia-card"><header class="ia-card-h"><div><h3>Revisar un cupón antes de apostar</h3><small>Probabilidad real, el partido más débil y qué quitar.</small></div></header>' +
    (pending.length
      ? '<div class="field"><label for="analystCouponPick">Un cupón pendiente</label><select class="input" id="analystCouponPick"><option value="">— o pega uno abajo —</option>' +
        pending
          .slice(0, 40)
          .map(
            (c) =>
              '<option value="' +
              esc(c.id) +
              '"' +
              (sel === c.id ? " selected" : "") +
              ">" +
              esc(c.name || "Cupón") +
              " · " +
              couponLegs(c) +
              " sel.</option>",
          )
          .join("") +
        "</select></div>"
      : "") +
    '<textarea id="analystCouponText" class="analyst-text" aria-label="Texto del cupón" placeholder="Pega aquí el cupón que piensas apostar…">' +
    esc(st.borrador || "") +
    "</textarea>" +
    '<label class="small analyst-opt"><input type="checkbox" id="analystWithHistory" checked> Usar mi historial por tipo de mercado</label>' +
    iaModeHtml() +
    '<button type="button" class="btn gold ia-go" data-analyst-run="cupon">🔍 Revisar cupón</button>' +
    '<div class="analyst-out" id="analystOut-cupon" aria-live="polite">' +
    (reps[0] && !analystBusy ? reportSummaryHtml(reps[0]) : analystResultHtml("cupon")) +
    "</div></section>" +
    (reps.length > 1
      ? '<details class="ia-fold"><summary>📁 Informes anteriores <span>' +
        (reps.length - 1) +
        '</span></summary><div class="air-saved">' +
        iaSavedReportsHtml(reps.slice(1)) +
        "</div></details>"
      : "") +
    '<details class="ia-fold" id="iaValueFold"><summary>🧮 Calculadora de valor</summary><div id="iaValueHost"></div></details>'
  );
}
function iaResultadosHtml() {
  if (syncPicksFromCoupons()) save();
  const all = picksStats(),
    real = picksStats((p) => p.real),
    list = aiPicksList(),
    pending = list
      .filter((p) => p.result === "pending")
      .sort((a, b) => String(a.fecha + a.hora).localeCompare(String(b.fecha + b.hora))),
    done = list
      .filter((p) => p.result !== "pending")
      .sort((a, b) => String(b.resolvedAt || b.updated).localeCompare(String(a.resolvedAt || a.updated)));
  const box = (t, main, sub) =>
    '<div class="ps-box"><small>' +
    t +
    "</small><b>" +
    main +
    "</b>" +
    (sub ? "<span>" + sub + "</span>" : "") +
    "</div>";
  return (
    '<section class="ia-card picks-card" id="picksCard"><header class="ia-card-h"><div><h3>¿La IA gana?</h3><small>Cada pick de la IA se registra solo y se resuelve con tus cupones.</small></div></header>' +
    '<div class="picks-stats">' +
    box(
      "🧪 Modo prueba",
      all.resolved ? all.won + " de " + all.resolved + " · " + pkPct(all.hit) : "Sin resultados aún",
      all.resolved
        ? pkSigned(all.profitU) + " u · rendimiento " + pkSigned(all.yield * 100, 1) + " %"
        : all.pending
          ? all.pending + " pendiente(s)"
          : "",
    ) +
    box(
      "💵 Apostado de verdad",
      real.resolved ? (real.profitL >= 0 ? "+" : "−") + money(Math.abs(real.profitL)) : "Nada aún",
      real.resolved
        ? real.won + " de " + real.resolved + " · apostado " + money(real.stakeL)
        : real.pending
          ? real.pending + " pendiente(s)"
          : "",
    ) +
    "</div>" +
    (all.resolved >= 5
      ? '<p class="small muted picks-cal">Dio en promedio <b>' +
        pkPct(all.pMedia) +
        "</b> de probabilidad y acertó el <b>" +
        pkPct(all.hit) +
        "</b>." +
        (all.hit < all.pMedia - 0.08 ? " Está siendo optimista." : "") +
        "</p>"
      : "") +
    picksVerdictHtml(all) +
    "</section>" +
    '<section class="ia-card" id="vsAiPicks"><header class="ia-card-h"><div><h3>Tú frente a la IA</h3></div></header>' +
    youVsAiHtml() +
    "</section>" +
    (pending.length
      ? '<section class="ia-card picks-list"><header class="ia-card-h"><div><h3>Picks pendientes</h3></div><span class="ia-count">' +
        pending.length +
        "</span></header>" +
        pending.map(pickCardHtml).join("") +
        "</section>"
      : list.length
        ? ""
        : '<div class="ia-empty">Los picks aparecen aquí cuando analizas partidos en <b>🎯 Partidos</b>.</div>') +
    (done.length
      ? '<details class="ia-fold picks-done"><summary>Picks resueltos <span>' +
        done.length +
        "</span></summary>" +
        done.slice(0, 40).map(pickCardHtml).join("") +
        "</details>"
      : "")
  );
}
function iaJuegoHtml() {
  const settled = analystMarketHistory().markets.length,
    enough = settled >= ANALYST_MIN_MARKETS,
    week = weekSummary();
  const card = (kind, icon, title, sub, ok, btn) =>
    '<section class="ia-card"><header class="ia-card-h"><div><h3>' +
    icon +
    " " +
    title +
    "</h3><small>" +
    sub +
    "</small></div></header>" +
    '<button type="button" class="btn gold ia-go" data-analyst-run="' +
    kind +
    '"' +
    (ok ? "" : " disabled") +
    ">" +
    btn +
    '</button><div class="analyst-out" id="analystOut-' +
    kind +
    '" aria-live="polite">' +
    analystResultHtml(kind) +
    "</div></section>";
  return (
    card(
      "historial",
      "📊",
      "Mi historial",
      enough
        ? "Dónde ganas, dónde pierdes y qué tamaño de combinada te conviene (" + settled + " mercados)."
        : "Necesitas " + ANALYST_MIN_MARKETS + " mercados liquidados; llevas " + settled + ".",
      enough,
      "Analizar mi historial",
    ) +
    card(
      "semana",
      "📅",
      "Mi semana",
      week.cupones
        ? week.cupones + " cupones liquidados en los últimos 7 días, frente a tu historial."
        : "Aún no hay cupones liquidados en los últimos 7 días.",
      !!week.cupones,
      "Analizar mi semana",
    )
  );
}
function iaConfigHtml() {
  const st = analystState(),
    sp = analystSpend();
  return (
    '<section class="fold analyst-config' +
    (st.clave ? "" : " is-open") +
    '" data-fold="analystConfig"><button type="button" class="fold-head" data-fold-toggle aria-expanded="' +
    (st.clave ? "false" : "true") +
    '"><span class="fold-title">⚙ Ajustes de la IA</span><span class="fold-count">' +
    (st.clave ? esc(usdTxt(sp.usd)) + " este mes" : "!") +
    '</span><span class="fold-icon" aria-hidden="true">▾</span></button><div class="fold-body">' +
    '<p class="small muted">Usa la IA de Claude (Anthropic) con las variables <b>ANTHROPIC_API_KEY</b> y <b>ANALISTA_CLAVE</b> de Cloudflare. Escribe aquí el mismo código de ANALISTA_CLAVE; se guarda solo en este teléfono.</p>' +
    '<div class="row"><div class="field"><label for="analystKey">Código de acceso</label><input class="input" id="analystKey" type="password" autocomplete="off" placeholder="El mismo de ANALISTA_CLAVE" value="' +
    esc(st.clave || "") +
    '"></div><div class="field" style="align-self:end"><button type="button" class="btn" data-analyst-key>Guardar código</button></div></div>' +
    '<div class="field"><label>Calidad</label><div class="chips" role="group">' +
    [
      ["economico", "💰 Económico (recomendado)"],
      ["profundo", "🧠 Experto (≈ 4× más caro)"],
    ]
      .map(
        ([k, t]) =>
          '<button type="button" class="chip' +
          (analystQuality() === k ? " active" : "") +
          '" data-analyst-quality="' +
          k +
          '">' +
          t +
          "</button>",
      )
      .join("") +
    "</div></div>" +
    '<p class="small muted">Económico: Claude Sonnet y pocas búsquedas (3–5 partidos ≈ US$0.10–0.30). Experto: Claude Opus y más búsquedas. Si un análisis va a costar más de US$0.40, la app pregunta antes.</p>' +
    '<p class="small">Gastado este mes: <b>' +
    usdTxt(sp.usd) +
    "</b> en " +
    sp.n +
    " análisis (estimado).</p></div></section>"
  );
}

renderAnalyst = function () {
  const el = $("analystView");
  if (!el) return;
  // La calculadora de valor vive dentro de «Cupón»: se saca antes de redibujar para no perderla.
  const vc = $("valueCalc"),
    view = $("view-analyst");
  if (vc && view && vc.parentElement !== view) view.appendChild(vc);
  const panes = {
    partidos: iaPartidosHtml,
    cupon: iaCuponHtml,
    resultados: iaResultadosHtml,
    juego: iaJuegoHtml,
  };
  el.innerHTML =
    '<nav class="ia-tabs" role="tablist" aria-label="Secciones de la IA">' +
    IA_TABS.map(
      ([k, i, t]) =>
        '<button type="button" role="tab" class="ia-tab' +
        (iaTab === k ? " active" : "") +
        '" aria-selected="' +
        (iaTab === k) +
        '" data-ia-tab="' +
        k +
        '"><span>' +
        i +
        "</span>" +
        t +
        "</button>",
    ).join("") +
    "</nav>" +
    IA_TABS.map(
      ([k]) =>
        '<div class="ia-pane" data-ia-pane="' +
        k +
        '"' +
        (iaTab === k ? "" : " hidden") +
        ">" +
        panes[k]() +
        "</div>",
    ).join("") +
    iaConfigHtml() +
    '<p class="ia-foot">🤖 La IA te ayuda a decidir, pero ninguna predicción es segura. Apuesta solo lo que tu presupuesto permite.</p>';
  if (vc) $("iaValueHost")?.appendChild(vc);
  bindCompare($("vsAiPicks"));
  showCrestImagesIn(el);
};

function iaShowTab(k) {
  if (!IA_TABS.some((x) => x[0] === k)) return;
  iaTab = k;
  try {
    localStorage.setItem("kal_ia_tab", k);
  } catch {}
  document.querySelectorAll("[data-ia-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.iaTab === k);
    b.setAttribute("aria-selected", String(b.dataset.iaTab === k));
  });
  document.querySelectorAll("[data-ia-pane]").forEach((p) => (p.hidden = p.dataset.iaPane !== k));
  if (k === "cupon") renderValueCalc();
}
function iaRefreshPartidos() {
  const p = document.querySelector('[data-ia-pane="partidos"]');
  if (!p || iaSelLive) return;
  p.innerHTML = iaPartidosHtml();
  showCrestImagesIn(p);
}

// ---------- ＋ Agregar partidos (próximos de los equipos que sigues) ----------
function renderIaPicker() {
  const sh = $("iaPicker");
  if (!sh || sh.hidden) return;
  const teams = segTeamsToQuery(),
    cache = readProx(),
    chosen = new Set(iaMatches().map((p) => p.id)),
    q = crestNorm(iaPickerQuery);
  let body = "";
  if (!teams.length && !segCompsToQuery().length)
    body =
      '<div class="empty small"><strong>Aún no sigues equipos</strong>Los partidos que puedes agregar son los próximos de los equipos que sigues en ⭐ Seguimiento.</div><div class="ia-row"><button type="button" class="btn gold sm" data-seg-top>⭐ Seguir mis 10 clubes más apostados</button><button type="button" class="btn sm" data-ia-go-seg>Elegir en Seguimiento</button></div>';
  else {
    if (segBusy && !cache?.data)
      body =
        '<div class="analyst-status"><span class="analyst-dot"></span>Buscando los próximos partidos…</div>';
    if (segError) body += '<div class="notice analyst-error">' + esc(segError) + "</div>";
    const all = hourSlots(cache?.data?.partidos)
      .map((s) => ({
        ...s,
        partidos: s.partidos.filter(
          (p) => !q || crestNorm(p.local.nombre + " " + p.visitante.nombre + " " + p.competicion).includes(q),
        ),
      }))
      .filter((s) => s.partidos.length);
    if (cache?.data && !all.length)
      body +=
        '<div class="empty small">' +
        (q ? "Ningún partido con ese nombre." : "Sin partidos en este rango; prueba con más días.") +
        "</div>";
    let lastDay = "";
    all.forEach((s) => {
      const day = localDayKey(s.d);
      if (day !== lastDay) {
        body += '<h4 class="seg-day">' + esc(dayLabel(s.d)) + "</h4>";
        lastDay = day;
      }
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
        "</span></header>" +
        s.partidos
          .map((p) => {
            const on = chosen.has(String(p.id));
            return (
              '<label class="seg-match' +
              (on ? " is-on" : "") +
              '"><input type="checkbox" data-ia-pick="' +
              esc(String(p.id)) +
              '"' +
              (on ? " checked" : "") +
              '><span class="seg-time">' +
              esc(timeOf(p.fecha)) +
              '</span><span class="seg-teams">' +
              crestHTML(p.local.escudo, p.local.nombre) +
              "<b>" +
              esc(p.local.nombre) +
              "</b><small>vs</small><b>" +
              esc(p.visitante.nombre) +
              "</b>" +
              crestHTML(p.visitante.escudo, p.visitante.nombre) +
              '</span><small class="seg-comp">' +
              esc(p.competicion) +
              "</small></label>"
            );
          })
          .join("") +
        "</section>";
    });
  }
  const n = chosen.size;
  sh.querySelector(".ia-pk-n").textContent = n ? "Listo (" + n + ")" : "Cerrar";
  const ranges = sh.querySelector(".ia-pk-ranges");
  ranges.innerHTML =
    PROX_RANGES.map(
      ([k, t]) =>
        '<button type="button" class="chip' +
        (segRange === k ? " active" : "") +
        '" data-ia-range="' +
        k +
        '">' +
        t +
        "</button>",
    ).join("") + '<button type="button" class="chip" data-ia-refresh aria-label="Actualizar">↻</button>';
  ranges.hidden = !teams.length;
  sh.querySelector(".ia-pk-search").hidden = !teams.length;
  const b = sh.querySelector(".ia-pk-body"),
    y = b.scrollTop;
  b.innerHTML = body;
  b.scrollTop = y;
  showCrestImagesIn(b);
}
function openIaPicker() {
  let sh = $("iaPicker");
  if (!sh) {
    sh = document.createElement("div");
    sh.id = "iaPicker";
    sh.className = "ia-picker";
    sh.setAttribute("role", "dialog");
    sh.setAttribute("aria-modal", "true");
    sh.setAttribute("aria-label", "Agregar partidos");
    sh.innerHTML =
      '<div class="ia-pk-top"><b>Agregar partidos</b><button type="button" class="btn gold sm ia-pk-n" data-ia-picker-close>Cerrar</button></div><div class="chips ia-pk-ranges" role="group"></div><input class="input ia-pk-search" id="iaPickSearch" type="search" placeholder="Buscar equipo o liga" autocomplete="off"><p class="small muted ia-pk-note">Próximos de los equipos que sigues · hora de tu teléfono · máximo ' +
      IA_MAX +
      '</p><div class="ia-pk-body"></div>';
    document.body.appendChild(sh);
  }
  iaPickerQuery = "";
  sh.querySelector("#iaPickSearch").value = "";
  sh.hidden = false;
  document.body.classList.add("ia-picker-open");
  renderIaPicker();
  loadProximos();
}
function closeIaPicker() {
  const sh = $("iaPicker");
  if (sh) sh.hidden = true;
  document.body.classList.remove("ia-picker-open");
  iaRefreshPartidos();
}

// ---------- 🤖 Analizar y combinar ----------
async function runIaSeleccion() {
  if (analystBusy) return toast("Ya hay un análisis en curso.");
  const ms = iaMatches(),
    extra = iaCleanText($("iaExtra")?.value ?? analystState().iaExtra);
  let extraFx = [];
  try {
    if (extra) extraFx = analystFixtureList(parseCoupon(extra).fixtures);
  } catch {}
  const n = ms.length + (extraFx.length || (extra.match(/\bvs\.?\b/gi) || []).length);
  if (!ms.length && extra.length < 10) return toast("Agrega partidos o escríbelos primero.");
  if (n > IA_MAX) return toast("Como mucho " + IA_MAX + " partidos: el análisis sale mejor y más barato.");
  if (!analystState().clave) {
    toast("Primero escribe el código de la IA en ⚙ Ajustes de la IA.");
    const c = document.querySelector(".analyst-config");
    c?.classList.add("is-open");
    c?.querySelector("[data-fold-toggle]")?.setAttribute("aria-expanded", "true");
    return c?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  if (!confirmAnalysisCost("seleccion", n)) return;
  const datos = {
    texto: [ms.map(matchLine).join("\n"), extra].filter(Boolean).join("\n").slice(0, 8000),
    partidos: [
      ...ms.map((p) => ({
        local: p.local.nombre,
        visitante: p.visitante.nombre,
        fecha: String(p.fecha).slice(0, 10),
      })),
      ...extraFx,
    ].slice(0, IA_MAX),
    precisionAnalista: aiPrecisionPayload(),
    picksAnteriores: picksPayload(),
  };
  const h = analystShortHistory();
  if (h) datos.historial = h;
  // Lo que ya sabes de estos equipos (anotado por ti o traído de ESPN al terminar cada partido).
  const reg = recordsPayload(datos.partidos.map((p) => ({ home: p.local, away: p.visitante, markets: [] })));
  if (reg) datos.registros = reg;
  datos.banca = {
    unidad: unitStake() || null,
    maxSelecciones: bankrollCfg().maxSel,
    rachaPerdidos: lossStreak(),
  };
  analystSave({ seleccionPartidos: ms, iaExtra: extra });
  analystBusy = true;
  iaSelLive = { estado: "Conectando…" };
  setAnalystButtons(true);
  const out = $("iaSelOut");
  if (out) out.innerHTML = iaSelHtml();
  out?.scrollIntoView({ block: "start", behavior: "smooth" });
  const setStatus = (s) => {
    iaSelLive.estado = s;
    const el = $("iaSelStatus");
    if (el) el.textContent = s;
  };
  try {
    const { text, costo, modelo } = await analystRequest("seleccion", datos, {
      job: { destino: "seleccion", titulo: "IA" },
      onStatus: setStatus,
      onText: () => setStatus("Escribiendo…"),
    });
    finishAnalystText("seleccion", text, { titulo: "IA", costo, modelo });
  } catch (e) {
    toast(e.name === "AbortError" ? "Análisis cancelado." : e.message);
  } finally {
    analystBusy = false;
    analystAbort = null;
    iaSelLive = null;
    setAnalystButtons(false);
    if (activeView === "analyst") {
      renderAnalyst();
      $("iaSelOut")?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  }
}
// Al terminar (también si se recupera al volver a la app) los picks quedan registrados en modo prueba.
const iaFinishPrev = finishAnalystText;
finishAnalystText = function (modo, text, opts = {}) {
  iaFinishPrev(modo, text, opts);
  if (modo !== "seleccion") return;
  const r = addPicksFromText(text);
  analystSave({ seleccion: { ...analystState().seleccion, picksNuevos: r.added.length } });
  save();
  toast(
    r.added.length
      ? "🎯 " + r.added.length + " pick(s) registrados en modo prueba (📈 Resultados)."
      : r.sinApuesta || (r.parsed && !parseAiVerdict(text)?.picks?.length)
        ? "La IA no encontró ninguna apuesta con valor. No apostar también es una decisión."
        : "🤖 Análisis listo.",
  );
};
function iaSelHtml() {
  if (iaSelLive)
    return (
      '<section class="seg-ai"><div class="analyst-status"><span class="analyst-dot"></span><span id="iaSelStatus">' +
      esc(iaSelLive.estado) +
      '</span><button type="button" class="btn sm" data-analyst-cancel>Cancelar</button></div><p class="small muted">Puedes salir de la app: el análisis sigue y aparecerá al volver.</p></section>'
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
    picks = (Array.isArray(v.picks) ? v.picks : []).filter(
      (x, i, a) => a.findIndex((y) => crestNorm(y.partido || "") === crestNorm(x.partido || "")) === i,
    );
  const leg = (x, cls, right) =>
    '<div class="seg-combo-leg' +
    (cls ? " " + cls : "") +
    '">' +
    crests(x.partido) +
    "<span><b>" +
    esc(x.partido || "") +
    "</b><small>" +
    esc([x.mercado, x.seleccion].filter(Boolean).join(" · ")) +
    "</small></span><em>" +
    (right ?? pc(x.p)) +
    "</em></div>";
  return (
    '<section class="seg-ai" id="segAiOut"><header class="seg-ai-head"><b>🤖 Lo que dice la IA</b><small>' +
    esc(
      when.toLocaleDateString("es-HN", { day: "numeric", month: "short" }) +
        " " +
        when.toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" }),
    ) +
    (last.costo ? " · " + esc(usdTxt(last.costo)) : "") +
    '</small><button type="button" class="linkish" data-ia-sel-clear>Cerrar</button></header>' +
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
              (c.selecciones || []).map((x) => leg(x)).join("") +
              '<div class="row"><button type="button" class="btn sm" data-ia-copy-combo="' +
              i +
              '">📋 Copiar</button></div></article>',
          )
          .join("")
      : "") +
    (picks.length
      ? '<h4 class="seg-ai-h">🎯 Mejores picks</h4>' +
        picks.map((x) => leg(x, "is-pick")).join("") +
        '<p class="small muted">Quedan registrados en modo prueba: míralos en <button type="button" class="linkish" data-ia-tab="resultados">📈 Resultados</button>.</p>'
      : "") +
    (partidos.length
      ? '<details class="seg-ai-more"><summary>🔎 Partido por partido (' +
        partidos.length +
        ")</summary>" +
        partidos
          .map((x) => {
            const cut = /descart/i.test(x.accion || "");
            return leg(
              {
                ...x,
                mercado: cut ? "Descartar" : x.mercado,
                seleccion: cut ? x.motivo : [x.seleccion, x.motivo].filter(Boolean).join(" — "),
              },
              cut ? "is-cut" : "",
              cut ? "✂️" : undefined,
            );
          })
          .join("") +
        "</details>"
      : "") +
    '<details class="seg-ai-more"><summary>Ver el análisis completo</summary><div class="analyst-md">' +
    renderMd(stripAiJson(last.texto)) +
    "</div></details></section>"
  );
}

// ---------- Eventos ----------
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-ia-tab]");
  if (t) {
    iaShowTab(t.dataset.iaTab);
    if (t.classList.contains("linkish")) window.scrollTo(0, 0);
    return;
  }
  if (e.target.closest("[data-ia-add]")) return openIaPicker();
  if (e.target.closest("[data-ia-picker-close]") || e.target.id === "iaPicker") return closeIaPicker();
  if (e.target.closest("[data-ia-go-seg]")) {
    closeIaPicker();
    return go("seguimiento");
  }
  const r = e.target.closest("[data-ia-range]");
  if (r) {
    segRange = r.dataset.iaRange;
    renderIaPicker();
    return loadProximos();
  }
  if (e.target.closest("[data-ia-refresh]")) return loadProximos(true);
  const del = e.target.closest("[data-ia-del]");
  if (del) {
    iaSetMatches(iaMatches().filter((p) => p.id !== del.dataset.iaDel));
    return iaRefreshPartidos();
  }
  if (e.target.closest("[data-ia-empty]")) {
    iaSetMatches([]);
    return iaRefreshPartidos();
  }
  if (e.target.closest("[data-ia-run]")) return runIaSeleccion();
  const cc = e.target.closest("[data-ia-copy-combo]");
  if (cc) {
    const v = parseAiVerdict(analystState().seleccion?.texto || ""),
      c = v?.combinaciones?.[Number(cc.dataset.iaCopyCombo)];
    if (!c) return;
    const txt = (c.selecciones || [])
      .map((x) => x.partido + " · " + x.mercado + " · " + x.seleccion)
      .join("\n");
    (navigator.clipboard?.writeText(txt) || Promise.reject())
      .then(() => toast("📋 Combinación copiada."))
      .catch(() => toast("No se pudo copiar."));
    return;
  }
  if (e.target.closest("[data-ia-sel-clear]")) {
    analystSave({ seleccion: null });
    const o = $("iaSelOut");
    if (o) o.innerHTML = "";
  }
});
document.addEventListener("change", (e) => {
  const p = e.target.closest("[data-ia-pick]");
  if (!p) return;
  const all = readProx()?.data?.partidos || [],
    m = all.find((x) => String(x.id) === p.dataset.iaPick);
  if (p.checked) {
    if (iaMatches().length >= IA_MAX) {
      p.checked = false;
      return toast("Como mucho " + IA_MAX + " partidos por análisis.");
    }
    if (m) iaAddMatches([m]);
  } else iaSetMatches(iaMatches().filter((x) => x.id !== p.dataset.iaPick));
  // V52 · Solo se marca la fila y el contador (antes se redibujaba toda la lista en cada toque y se trababa).
  p.closest(".seg-match")?.classList.toggle("is-on", p.checked);
  const n = iaMatches().length,
    btn = document.querySelector("#iaPicker .ia-pk-n");
  if (btn) btn.textContent = n ? "Listo (" + n + ")" : "Cerrar";
});
document.addEventListener("input", (e) => {
  if (e.target.id === "iaPickSearch") {
    iaPickerQuery = e.target.value;
    clearTimeout(renderIaPicker.t);
    renderIaPicker.t = setTimeout(renderIaPicker, 200);
    return;
  }
  if (e.target.id !== "iaExtra") return;
  clearTimeout(runIaSeleccion.t);
  runIaSeleccion.t = setTimeout(() => {
    analystSave({ iaExtra: e.target.value.slice(0, 8000) });
    // Actualiza el contador del botón sin redibujar (no se pierde el foco al escribir).
    const n =
      iaMatches().length +
      (e.target.value.trim() ? (iaCleanText(e.target.value).match(/\bvs\.?\b/gi) || []).length : 0);
    const b = document.querySelector("[data-ia-run]");
    if (b && !analystBusy) {
      b.textContent = "🤖 Analizar y combinar" + (n ? " (" + n + ")" : "");
    }
  }, 300);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("iaPicker")?.hidden && $("iaPicker")) closeIaPicker();
});
