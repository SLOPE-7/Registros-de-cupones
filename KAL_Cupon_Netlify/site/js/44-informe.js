// V35 · Informe del Analista y cupón que no se pierde.
// 1) Informe: al terminar la revisión de un cupón se abre una ventana con pestañas (Resumen · Partidos · Mejoras ·
//    Texto) armada con el bloque de datos <kal-json>: veredicto, probabilidad, qué quitar, la versión del Analista,
//    cambios sugeridos y cada partido con sus escudos, su probabilidad y su acción. Nada de muro de texto.
//    Los informes se guardan (los 8 últimos) y se pueden volver a abrir sin pagar otro análisis.
// 2) El cupón de «Nuevo cupón» se guarda solo mientras lo editas: si sales de la app, al volver sigue ahí.
"use strict";

const MAX_REPORTS = 8,
  DRAFT_STATE = "kal_borrador_cupon_v1";
let reportTab = "resumen",
  reportOpenId = null;

// ---------- Informes guardados ----------
const reportsList = () => (Array.isArray(analystState().informes) ? analystState().informes : []);
const compactFixtures = (fixtures) =>
  (fixtures || []).slice(0, 40).map((f) => ({
    home: f.home,
    away: f.away,
    homeCrest: f.homeCrest || "",
    awayCrest: f.awayCrest || "",
    leagueCrest: f.leagueCrest || "",
    competition: f.competition || f.league || "",
    date: f.date || "",
    dateISO: f.dateISO || "",
    time: f.time || "",
    builderOdd: f.builderOdd || "",
    markets: (f.markets || []).map((m) => ({
      market: m.market,
      pick: m.pick,
      odd: m.odd || "",
      builder: !!m.builder,
    })),
  }));
function reportFixturesFor(source = {}) {
  if (source.draft) return draftSelections;
  if (source.couponId) return db.coupons.find((c) => c.id === source.couponId)?.fixtures || [];
  try {
    return source.text ? parseCoupon(source.text).fixtures : [];
  } catch {
    return [];
  }
}
function saveReport(text, { titulo, source = {}, costo, modelo } = {}) {
  const fixtures = reportFixturesFor(source);
  const rep = {
    id: uid(),
    fecha: new Date().toISOString(),
    titulo: titulo || "Cupón",
    texto: String(text || "").slice(0, 24000),
    costo: Number(costo) || null,
    modelo: modelo || "",
    sig: fixtures.length ? fixtureSig(fixtures) : "",
    draft: !!source.draft,
    fixtures: compactFixtures(fixtures),
  };
  analystSave({ informes: [rep, ...reportsList()].slice(0, MAX_REPORTS) });
  return rep;
}
const getReport = (id) => reportsList().find((r) => r.id === id) || null;
// Informe del cupón que estás armando (mismos partidos).
function draftReport() {
  if (!draftSelections.length) return null;
  const sig = fixtureSig(draftSelections);
  return reportsList().find((r) => r.sig === sig) || null;
}

// ---------- Lectura del bloque de datos ----------
function reportModel(rep) {
  const v = parseAiVerdict(rep.texto) || {},
    fx = rep.draft && rep.sig === fixtureSig(draftSelections) ? draftSelections : rep.fixtures || [],
    pseudo = { fixtures: fx },
    sel = new Map();
  (Array.isArray(v.selecciones) ? v.selecciones : []).forEach((it) => {
    const hit = findLeg(pseudo, it);
    if (hit) sel.set(fx.indexOf(hit.f) + "|" + hit.f.markets.indexOf(hit.m), it);
  });
  const cut = aiCutTargets(fx, v);
  const partidos = fx.map((f, fi) => {
    const info = (Array.isArray(v.partidos) ? v.partidos : []).find(
      (p) => overlap(String(p?.partido || ""), f.home + " " + f.away) >= 0.5,
    );
    const ps = f.markets.map((_, mi) => Number(sel.get(fi + "|" + mi)?.p)).filter((x) => x > 0 && x <= 1);
    const p =
      Number(info?.p) > 0
        ? Number(info.p)
        : ps.length === f.markets.length
          ? ps.reduce((a, b) => a * b, 1)
          : null;
    const cutN = f.markets.filter((_, mi) => cut.has(fi + "|" + mi)).length;
    const accion =
      info?.accion || (cutN === f.markets.length ? "Quitar partido" : cutN ? "Quitar " + cutN : "Mantener");
    return { f, fi, p, accion, motivo: info?.motivo || "", cutN };
  });
  // Cuota del cupón → probabilidad que implica la casa.
  let prod = 1,
    ok = fx.length > 0;
  fx.forEach((f) => {
    if (f.markets.some((m) => m.builder)) {
      const b = Number(f.builderOdd);
      b > 1 ? (prod *= b) : (ok = false);
    } else
      f.markets.forEach((m) => {
        const o = Number(String(m.odd || "").replace(",", "."));
        o > 1 ? (prod *= o) : (ok = false);
      });
  });
  return { v, fx, sel, cut, partidos, implied: ok && prod > 1 ? 1 / prod : null };
}
const pctAi = (p) => {
  if (p == null || !isFinite(p)) return "—";
  if (p >= 0.1) return Math.round(p * 100) + " %";
  if (p >= 0.001) return (Math.round(p * 1000) / 10).toString() + " %";
  return "< 0.1 %";
};
const verdictClass = (v) =>
  /muy/i.test(v || "") ? "is-bad" : /arriesg/i.test(v || "") ? "is-warn" : v ? "is-good" : "";
function teamsHtml(f) {
  return (
    '<span class="air-teams">' +
    crestHTML(f.homeCrest, f.home) +
    "<b>" +
    esc(f.home) +
    "</b><small>vs</small><b>" +
    esc(f.away) +
    "</b>" +
    crestHTML(f.awayCrest, f.away) +
    "</span>"
  );
}
const probBar = (p) =>
  p == null
    ? ""
    : '<span class="air-bar" aria-hidden="true"><i style="width:' +
      Math.max(2, Math.round(p * 100)) +
      '%"></i></span>';

// ---------- Tarjeta de resumen (en Nuevo cupón y en el Analista) ----------
function reportSummaryHtml(rep) {
  const m = reportModel(rep),
    when = new Date(rep.fecha);
  return (
    '<section class="air-summary ' +
    verdictClass(m.v.veredicto) +
    '"><div class="air-sum-top"><span class="air-chip ' +
    verdictClass(m.v.veredicto) +
    '">' +
    esc(m.v.veredicto || "Análisis listo") +
    "</span><small>" +
    esc(
      when.toLocaleDateString("es-HN", { day: "numeric", month: "short" }) +
        " " +
        when.toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" }),
    ) +
    (rep.costo ? " · " + esc(usdTxt(rep.costo)) : "") +
    '</small></div><div class="air-sum-main"><strong>' +
    pctAi(Number(m.v.probabilidad)) +
    "</strong><span>de acertar el cupón entero" +
    (m.implied ? " · la cuota implica " + pctAi(m.implied) : "") +
    "</span></div>" +
    (m.v.resumen ? '<p class="air-sum-txt">' + esc(m.v.resumen) + "</p>" : "") +
    '<div class="row"><button type="button" class="btn gold sm" data-open-report="' +
    esc(rep.id) +
    '">📋 Ver informe</button>' +
    (rep.draft
      ? '<button type="button" class="btn sm" data-analyst-preview data-reanalyze>↻ Analizar de nuevo</button>'
      : "") +
    "</div></section>" +
    (rep.draft && typeof draftCutBoxHtml === "function" ? draftCutBoxHtml() : "")
  );
}

// ---------- Ventana del informe ----------
function reportBody(rep, m) {
  const v = m.v;
  if (reportTab === "partidos")
    return m.partidos.length
      ? m.partidos
          .map(({ f, fi, p, accion, motivo }) => {
            const bad = /quitar/i.test(accion);
            return (
              '<article class="air-match ' +
              (bad ? "is-cut" : "is-keep") +
              '"><header>' +
              teamsHtml(f) +
              '</header><div class="air-match-meta"><span class="air-chip ' +
              (bad ? "is-bad" : "is-good") +
              '">' +
              esc(accion) +
              "</span><span>" +
              esc([f.time, f.competition].filter(Boolean).join(" · ")) +
              "</span>" +
              (f.builderOdd ? "<span>BB @ " + esc(f.builderOdd) + "</span>" : "") +
              '<b class="air-p">' +
              pctAi(p) +
              "</b></div>" +
              probBar(p) +
              (motivo ? '<p class="air-why">' + esc(motivo) + "</p>" : "") +
              '<details class="air-legs"><summary>' +
              f.markets.length +
              " selección(es)</summary>" +
              f.markets
                .map((mk, mi) => {
                  const it = m.sel.get(fi + "|" + mi),
                    pp = Number(it?.p),
                    cut = m.cut.has(fi + "|" + mi),
                    bet = typeof parsePlayerBet === "function" ? parsePlayerBet(mk, f) : null,
                    photo =
                      bet && typeof savedPlayerPhoto === "function"
                        ? savedPlayerPhoto(marketKey(f, mk), f, mk)
                        : "";
                  return (
                    '<div class="air-leg' +
                    (cut ? " is-cut" : "") +
                    '">' +
                    (photo
                      ? '<img class="air-photo" src="' +
                        esc(photo) +
                        '" alt="" loading="lazy" referrerpolicy="no-referrer">'
                      : "") +
                    "<span><b>" +
                    esc(mk.market) +
                    "</b>" +
                    (mk.pick ? " · " + esc(mk.pick) : "") +
                    "</span>" +
                    (it?.confianza
                      ? '<em class="air-conf is-' + esc(it.confianza) + '">' + esc(it.confianza) + "</em>"
                      : "") +
                    "<b>" +
                    (pp > 0 ? Math.round(pp * 100) + " %" : "") +
                    (cut ? " ✂️" : "") +
                    "</b></div>"
                  );
                })
                .join("") +
              "</details></article>"
            );
          })
          .join("")
      : '<div class="empty small">El informe no trae datos por partido.</div>';
  if (reportTab === "mejoras") {
    const cambios = Array.isArray(v.cambios) ? v.cambios : [];
    return cambios.length
      ? cambios
          .map(
            (c) =>
              '<article class="air-change"><b>' +
              esc(c.partido || "") +
              '</b><div class="air-from">' +
              esc(c.de || "") +
              '</div><div class="air-to">→ ' +
              esc(c.a || "") +
              (Number(c.p) > 0 ? " <em>≈ " + Math.round(Number(c.p) * 100) + " %</em>" : "") +
              "</div>" +
              (c.motivo ? '<p class="air-why">' + esc(c.motivo) + "</p>" : "") +
              "</article>",
          )
          .join("")
      : '<div class="empty small">Sin cambios sugeridos. Mira «Texto» para el detalle.</div>';
  }
  if (reportTab === "texto") return '<div class="analyst-md">' + renderMd(stripAiJson(rep.texto)) + "</div>";
  // Resumen
  const quitar = m.cut.size,
    partidosCut = new Set([...m.cut].map((k) => k.split("|")[0])).size,
    armado = v.armado && Array.isArray(v.armado.selecciones) ? v.armado : null,
    debil = (Array.isArray(v.eslabonDebil) ? v.eslabonDebil : v.eslabonDebil ? [v.eslabonDebil] : [])[0];
  const fxOf = (name) => m.fx.find((f) => overlap(String(name || ""), f.home + " " + f.away) >= 0.5);
  return (
    (quitar
      ? '<article class="air-card is-cut"><h4>✂️ Qué quitar</h4><p><b>' +
        quitar +
        " selección(es)</b> de " +
        partidosCut +
        " partido(s)." +
        (Number(v.probabilidadSinQuitar) > 0
          ? " Sin ellas: <b>≈ " + pctAi(Number(v.probabilidadSinQuitar)) + "</b>."
          : "") +
        "</p>" +
        (rep.draft && rep.sig === fixtureSig(draftSelections)
          ? '<button type="button" class="btn gold sm" data-ai-cut data-air-close>✂️ Quitarlas del cupón</button>'
          : "") +
        "</article>"
      : "") +
    (armado
      ? '<article class="air-card is-keep"><h4>💡 Cómo lo armaría yo</h4>' +
        armado.selecciones
          .map((s) => {
            const f = fxOf(s.partido);
            return (
              '<div class="air-pick">' +
              (f ? crestHTML(f.homeCrest, f.home) + crestHTML(f.awayCrest, f.away) : "") +
              "<span><b>" +
              esc(s.partido || "") +
              "</b><small>" +
              esc([s.mercado, s.seleccion].filter(Boolean).join(" · ")) +
              "</small></span></div>"
            );
          })
          .join("") +
        '<p class="air-arm-foot">' +
        (Number(armado.probabilidad) > 0
          ? "Probabilidad <b>≈ " + pctAi(Number(armado.probabilidad)) + "</b>"
          : "") +
        (armado.monto ? " · Monto: <b>" + esc(armado.monto) + "</b>" : "") +
        "</p></article>"
      : "") +
    (debil
      ? '<article class="air-card is-warn"><h4>🚩 El eslabón más débil</h4><p><b>' +
        esc(debil.partido || "") +
        "</b> · " +
        esc([debil.mercado, debil.seleccion].filter(Boolean).join(" · ")) +
        "</p></article>"
      : "") +
    '<article class="air-card"><h4>📊 Partidos</h4><div class="air-mini">' +
    m.partidos
      .map(
        ({ f, p, accion }) =>
          '<button type="button" class="air-mini-row" data-air-tab="partidos">' +
          crestHTML(f.homeCrest, f.home) +
          "<span>" +
          esc(f.home + " – " + f.away) +
          '</span><em class="' +
          (/quitar/i.test(accion) ? "is-bad" : "is-good") +
          '">' +
          esc(/quitar/i.test(accion) ? "✂️" : "✓") +
          "</em><b>" +
          pctAi(p) +
          "</b></button>",
      )
      .join("") +
    "</div></article>"
  );
}
function renderReport() {
  const rep = getReport(reportOpenId),
    wrap = $("aiReport");
  if (!rep || !wrap) return;
  const m = reportModel(rep),
    n = Array.isArray(m.v.cambios) ? m.v.cambios.length : 0;
  wrap.innerHTML =
    '<div class="air-sheet" role="dialog" aria-modal="true" aria-label="Informe del Analista"><header class="air-head"><div><small>🤖 Informe del Analista · ' +
    esc(new Date(rep.fecha).toLocaleDateString("es-HN", { day: "numeric", month: "short" })) +
    (rep.costo ? " · " + esc(usdTxt(rep.costo)) : "") +
    "</small><b>" +
    esc(rep.titulo) +
    '</b></div><button type="button" class="air-x" data-air-close aria-label="Cerrar">✕</button></header>' +
    '<div class="air-hero ' +
    verdictClass(m.v.veredicto) +
    '"><span class="air-chip ' +
    verdictClass(m.v.veredicto) +
    '">' +
    esc(m.v.veredicto || "Análisis") +
    '</span><div class="air-probs"><div><strong>' +
    pctAi(Number(m.v.probabilidad)) +
    "</strong><small>Según el Analista</small></div><div><strong>" +
    pctAi(m.implied) +
    "</strong><small>Según la cuota</small></div><div><strong>" +
    m.fx.length +
    "</strong><small>Partidos</small></div></div>" +
    (m.v.resumen ? '<p class="air-sum-txt">' + esc(m.v.resumen) + "</p>" : "") +
    '</div><nav class="air-tabs" role="tablist">' +
    [
      ["resumen", "Resumen"],
      ["partidos", "Partidos (" + m.fx.length + ")"],
      ["mejoras", "Mejoras" + (n ? " (" + n + ")" : "")],
      ["texto", "Texto"],
    ]
      .map(
        ([k, t]) =>
          '<button type="button" role="tab" class="air-tab' +
          (reportTab === k ? " active" : "") +
          '" aria-selected="' +
          (reportTab === k) +
          '" data-air-tab="' +
          k +
          '">' +
          t +
          "</button>",
      )
      .join("") +
    '</nav><div class="air-body">' +
    reportBody(rep, m) +
    "</div></div>";
  showCrestImagesIn(wrap);
}
function openReport(id) {
  if (!getReport(id)) return toast("Ese informe ya no está guardado.");
  reportOpenId = id;
  reportTab = "resumen";
  let wrap = $("aiReport");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.id = "aiReport";
    wrap.className = "air-wrap";
    document.body.appendChild(wrap);
  }
  wrap.hidden = false;
  document.body.classList.add("air-open");
  renderReport();
}
function closeReport() {
  const w = $("aiReport");
  if (w) w.hidden = true;
  document.body.classList.remove("air-open");
  reportOpenId = null;
}
document.addEventListener("click", (e) => {
  const o = e.target.closest("[data-open-report]");
  if (o) return openReport(o.dataset.openReport);
  const t = e.target.closest("[data-air-tab]");
  if (t) {
    reportTab = t.dataset.airTab;
    renderReport();
    $("aiReport")?.querySelector(".air-body")?.scrollTo(0, 0);
    return;
  }
  if (e.target.closest("[data-air-close]") || e.target.id === "aiReport") closeReport();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && reportOpenId) closeReport();
});

// ---------- Informes guardados en el Analista ----------
const air_renderAnalystPrev = renderAnalyst;
renderAnalyst = function () {
  air_renderAnalystPrev();
  const list = reportsList();
  // La revisión de un cupón muestra su informe (no el texto largo).
  const out = $("analystOut-cupon");
  if (out && list[0] && !analystBusy) out.innerHTML = reportSummaryHtml(list[0]);
  const el = $("analystView");
  if (!el || !list.length) return;
  el.insertAdjacentHTML(
    "beforeend",
    '<section class="panel analyst-card"><div class="ph"><div><h2>📁 Informes guardados</h2><div class="marketmeta">Ábrelos cuando quieras, sin pagar otro análisis</div></div></div><div class="pb air-saved">' +
      list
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
        .join("") +
      "</div></section>",
  );
};

// ---------- Nuevo cupón: botón de la barra e informe al volver ----------
const air_updateSaveBarPrev = updateSaveBar;
updateSaveBar = function () {
  air_updateSaveBarPrev();
  const b = document.querySelector("#saveBar [data-analyst-preview]");
  if (b) b.textContent = draftReport() ? "📋 Informe" : "🤖 Analizar";
};
function showDraftReportCard() {
  const out = $("previewAnalystOut"),
    rep = draftReport();
  if (!out || analystBusy) return;
  if (rep) {
    draftAiVerdict = parseAiVerdict(rep.texto);
    out.innerHTML = reportSummaryHtml(rep);
    showCrestImagesIn(out);
  }
}

// ---------- El cupón que estás armando no se pierde ----------
const DRAFT_FIELDS = [
  "couponName",
  "couponHouse",
  "couponType",
  "stake",
  "totalOdds",
  "bonus",
  "payout",
  "notes",
  "couponConfidence",
  "couponReason",
];
let draftSaveTimer = 0;
function saveDraftState() {
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(() => {
    try {
      if (!draftSelections.length) return localStorage.removeItem(DRAFT_STATE);
      localStorage.setItem(
        DRAFT_STATE,
        JSON.stringify({
          sels: draftSelections,
          fields: Object.fromEntries(DRAFT_FIELDS.map((id) => [id, $(id)?.value ?? ""])),
          raw: window.__kalLastParsedRaw || "",
          editing: editingCouponId || null,
          at: Date.now(),
        }),
      );
    } catch {}
  }, 300);
}
function restoreDraftState() {
  if (draftSelections.length) return false;
  let s = null;
  try {
    s = JSON.parse(localStorage.getItem(DRAFT_STATE) || "null");
  } catch {}
  if (!s?.sels?.length || Date.now() - (s.at || 0) > 7 * 86400000) return false;
  if (s.editing && !db.coupons.some((c) => c.id === s.editing)) s.editing = null;
  draftSelections = s.sels;
  editingCouponId = s.editing;
  window.__kalLastParsedRaw = s.raw || "";
  DRAFT_FIELDS.forEach((id) => {
    if ($(id) && s.fields?.[id] != null) $(id).value = s.fields[id];
  });
  renderPreview();
  if (typeof renderConfidencePicker === "function") renderConfidencePicker();
  updateSaveBar();
  showDraftReportCard();
  return true;
}
const air_renderPreviewPrev = renderPreview;
renderPreview = function () {
  air_renderPreviewPrev();
  saveDraftState();
  updateSaveBar();
};
document.addEventListener("input", (e) => {
  if (DRAFT_FIELDS.includes(e.target.id)) saveDraftState();
});
document.addEventListener("change", (e) => {
  if (DRAFT_FIELDS.includes(e.target.id)) saveDraftState();
});
