// V39 · Ficha del partido: deslizar para cambiar de partido.
// - Al abrir un partido se recuerda la lista de donde vino (Inicio, Agenda, Mercados, Mis cupones, buscador…),
//   en el mismo orden en que se veía y sin repetir partidos.
// - Deslizar a la izquierda pasa al siguiente; a la derecha, al anterior. Abajo hay una barra pequeña con el
//   partido anterior y el siguiente (también se pueden tocar).
// - No se activa si el dedo empieza en algo que se desplaza de lado (las subpestañas de Mercados, el carrusel…).
"use strict";

let matchNav = null; // { refs: [{couponId, fixtureIndex} | {draft, fixtureIndex}], i }

const mnFixture = (r) =>
  r?.draft
    ? draftSelections[Number(r.fixtureIndex)]
    : db.coupons.find((c) => c.id === r?.couponId)?.fixtures?.[Number(r?.fixtureIndex)];
function mnRefOf(el) {
  if (el.dataset.openSavedMatch)
    return { couponId: el.dataset.openSavedMatch, fixtureIndex: Number(el.dataset.fixtureIndex) };
  if (el.dataset.openMarketMatch != null) return marketMatchRefs[Number(el.dataset.openMarketMatch)] || null;
  if (el.dataset.openDraftMatch != null)
    return { draft: true, fixtureIndex: Number(el.dataset.openDraftMatch) };
  return null;
}
const MN_SEL = "[data-open-saved-match],[data-open-market-match],[data-open-draft-match]";
// Antes de que se abra la ficha (fase de captura) se arma la lista con lo que hay en esa pantalla.
document.addEventListener(
  "click",
  (e) => {
    const el = e.target.closest(MN_SEL);
    if (!el || el.closest("#matchModal")) return;
    const scope = el.closest("#searchSheet, .view") || document;
    const refs = [],
      seen = new Set();
    let i = -1;
    scope.querySelectorAll(MN_SEL).forEach((x) => {
      const r = mnRefOf(x),
        f = r && mnFixture(r);
      if (!f) return;
      const k = fixtureKey(f);
      if (x === el) i = seen.has(k) ? refs.findIndex((q) => fixtureKey(mnFixture(q)) === k) : refs.length;
      if (seen.has(k)) return;
      seen.add(k);
      refs.push(r);
    });
    matchNav = refs.length > 1 && i >= 0 ? { refs, i } : null;
  },
  true,
);

const mnLabel = (r) => {
  const f = mnFixture(r);
  return f ? (f.home || "?") + " – " + (f.away || "?") : "";
};
function renderMatchNav() {
  const dlg = document.querySelector("#matchModal .match-dialog");
  if (!dlg) return;
  let bar = $("matchNavBar");
  if (!matchNav || !currentMatchRef) {
    if (bar) bar.hidden = true;
    return;
  }
  if (!bar) {
    bar = document.createElement("nav");
    bar.id = "matchNavBar";
    bar.className = "mnav";
    bar.setAttribute("aria-label", "Cambiar de partido");
    dlg.appendChild(bar);
  }
  const { refs, i } = matchNav,
    prev = refs[i - 1],
    next = refs[i + 1];
  bar.hidden = false;
  bar.innerHTML =
    '<button type="button" class="mnav-btn" data-match-nav="-1"' +
    (prev ? "" : " disabled") +
    ' aria-label="Partido anterior"><span>‹</span><small>' +
    esc(prev ? mnLabel(prev) : "") +
    '</small></button><b class="mnav-pos">' +
    (i + 1) +
    "/" +
    refs.length +
    '</b><button type="button" class="mnav-btn is-next" data-match-nav="1"' +
    (next ? "" : " disabled") +
    ' aria-label="Partido siguiente"><small>' +
    esc(next ? mnLabel(next) : "") +
    "</small><span>›</span></button>";
}
function stepMatch(dir) {
  if (!matchNav) return false;
  const j = matchNav.i + dir,
    r = matchNav.refs[j];
  if (!r || !mnFixture(r)) return false;
  matchNav.i = j;
  currentMatchRef = r;
  matchActiveTab = "markets";
  matchMarkedOpen = false;
  matchSubTab = null;
  matchPlayerPhotos = {};
  renderMatchDetail(r);
  const dlg = document.querySelector("#matchModal .match-dialog"),
    c = $("matchModalContent");
  if (dlg) dlg.scrollTop = 0;
  if (c) {
    c.classList.remove("mn-in-left", "mn-in-right");
    void c.offsetWidth;
    c.classList.add(dir > 0 ? "mn-in-left" : "mn-in-right");
  }
  return true;
}
const mnRenderPrev = renderMatchDetail;
renderMatchDetail = function (ref) {
  mnRenderPrev(ref);
  // Si la ficha se abrió desde otro lugar (sin lista), o el partido ya no está en ella, no hay barra.
  if (matchNav && currentMatchRef) {
    const f = mnFixture(currentMatchRef),
      k = f && fixtureKey(f),
      j = matchNav.refs.findIndex((r) => {
        const g = mnFixture(r);
        return g && fixtureKey(g) === k;
      });
    if (j < 0) matchNav = null;
    else matchNav.i = j;
  }
  renderMatchNav();
};
const mnClosePrev = closeMatchDetails;
closeMatchDetails = function () {
  mnClosePrev();
  matchNav = null;
  renderMatchNav();
};

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-match-nav]");
  if (b) stepMatch(Number(b.dataset.matchNav));
});
document.addEventListener("keydown", (e) => {
  if (!currentMatchRef || !matchNav || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === "ArrowRight") stepMatch(1);
  if (e.key === "ArrowLeft") stepMatch(-1);
});

// ---------- Gesto ----------
// ¿El dedo empezó sobre algo que se desplaza de lado? Entonces el gesto es de ese elemento, no de la ficha.
function mnScrollsSideways(el, stop) {
  for (let n = el; n && n !== stop; n = n.parentElement) {
    if (/INPUT|TEXTAREA|SELECT/.test(n.tagName)) return true;
    if (n.scrollWidth > n.clientWidth + 2) {
      const ox = getComputedStyle(n).overflowX;
      if (ox === "auto" || ox === "scroll") return true;
    }
  }
  return false;
}
let mnTouch = null;
document.addEventListener(
  "touchstart",
  (e) => {
    const dlg = e.target.closest?.("#matchModal .match-dialog");
    if (!dlg || !matchNav || e.touches.length !== 1 || mnScrollsSideways(e.target, dlg)) {
      mnTouch = null;
      return;
    }
    const t = e.touches[0];
    mnTouch = { x: t.clientX, y: t.clientY, at: Date.now() };
  },
  { passive: true },
);
document.addEventListener(
  "touchend",
  (e) => {
    if (!mnTouch) return;
    const t = e.changedTouches[0],
      dx = t.clientX - mnTouch.x,
      dy = t.clientY - mnTouch.y,
      fast = Date.now() - mnTouch.at < 600;
    mnTouch = null;
    // Gesto claramente horizontal: más de 60 px (o 40 px si fue rápido) y el doble de lado que de alto.
    if (Math.abs(dx) < (fast ? 40 : 60) || Math.abs(dx) < Math.abs(dy) * 2) return;
    // Izquierda → siguiente; derecha → anterior.
    if (!stepMatch(dx < 0 ? 1 : -1))
      toast(dx < 0 ? "Es el último partido de la lista." : "Es el primer partido de la lista.");
  },
  { passive: true },
);
