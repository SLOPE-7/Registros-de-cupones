// Animaciones de resultado: confeti y tarjeta al ganar, sacudida al perder, y la pantalla de entrada.
// - Mercado ganado: ráfaga corta de confeti. Mercado perdido: sacudida breve.
// - Cupón ganado (todo acertado): tarjeta «Cupón X Ganado ✅» con la ganancia neta y confeti grande.
// - Cupón perdido: tarjeta «Cupón X Perdido ❌» con lo apostado. Las dos con «Aceptar» y «Revisar» (V120).
// Con "reducir movimiento" activado en el teléfono no hay confeti ni sacudidas (solo la tarjeta).
"use strict";

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Estado de cada cupón antes de un cambio, para saber qué cambió después.
function couponStatusSnapshot() {
  return new Map(db.coupons.map((c) => [c.id, calcCoupon(c).status]));
}

// --- Confeti en un lienzo a pantalla completa (se elimina solo al terminar) ---
const CONFETTI_COLORS = ["#f5c542", "#2fd27a", "#4c9bff", "#ff6b6b", "#ffffff", "#ffd96a"];
function confetti({ count = 70, duration = 1500, originY = 0.55 } = {}) {
  if (reducedMotion()) return;
  const cv = document.createElement("canvas");
  cv.className = "confetti";
  const dpr = Math.min(2, window.devicePixelRatio || 1),
    w = innerWidth,
    h = innerHeight;
  cv.width = w * dpr;
  cv.height = h * dpr;
  document.body.appendChild(cv);
  const ctx = cv.getContext("2d");
  ctx.scale(dpr, dpr);
  const parts = Array.from({ length: count }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.7,
      speed = 6 + Math.random() * 9;
    return {
      x: w / 2 + (Math.random() - 0.5) * 60,
      y: h * originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 5 + Math.random() * 6,
      rot: Math.random() * 6.28,
      vr: (Math.random() - 0.5) * 0.4,
      color: CONFETTI_COLORS[(Math.random() * CONFETTI_COLORS.length) | 0],
      round: Math.random() < 0.3,
    };
  });
  const start = performance.now();
  (function frame(now) {
    const t = now - start;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = Math.max(0, 1 - Math.max(0, t - duration * 0.6) / (duration * 0.4));
    for (const p of parts) {
      p.vy += 0.32;
      p.vx *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2, 0, 6.28);
        ctx.fill();
      } else ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
    if (t < duration) requestAnimationFrame(frame);
    else cv.remove();
  })(start);
}

// --- Tarjeta central de resultado del cupón ---
// V120 · Lo que llega solo (con la app cerrada, ESPN) ya no se cierra solo: «Cupón XM56S Ganado ✅ · 🪙 Ganancia neta +L 500» con dos botones:
// «Aceptar» (la quita) y «Revisar» (lleva al cupón; si se perdió, abre el partido con el mercado que falló).
function resultCard({ kind, nombre = "", n = 1, monto = 0, couponId = "", fija = true }) {
  document.querySelector(".result-card-wrap")?.remove();
  const won = kind === "won",
    wrap = document.createElement("div");
  wrap.className = "result-card-wrap is-" + kind;
  wrap.setAttribute("role", "dialog");
  wrap.setAttribute("aria-modal", "true");
  if (fija) wrap.dataset.fija = "1";
  const titulo =
    n > 1
      ? `${n} cupones <em>${won ? "ganados" : "perdidos"}</em> ${won ? "✅" : "❌"}`
      : `Cupón ${esc(nombre || "sin nombre")} <em>${won ? "Ganado" : "Perdido"}</em> ${won ? "✅" : "❌"}`;
  const chip = monto
    ? `<strong class="result-amount">${won ? "🪙 Ganancia neta +" : "📉 Pérdida neta −"}${esc(money(Math.abs(monto)))}</strong>`
    : "";
  wrap.innerHTML = `<div class="result-card"><div class="result-emoji">${won ? "🎟️" : "💔"}</div><span class="result-tag">CUPÓN</span><b class="result-title">${titulo}</b>${chip}<div class="result-btns"><button type="button" class="btn" data-rc-ok>Aceptar</button><button type="button" class="btn gold" data-rc-ver>Revisar</button></div></div>`;
  document.body.appendChild(wrap);
  const close = () => {
    wrap.classList.add("is-leaving");
    setTimeout(() => wrap.remove(), 220);
  };
  wrap.querySelector("[data-rc-ok]").addEventListener("click", close);
  wrap.querySelector("[data-rc-ver]").addEventListener("click", () => {
    close();
    rcRevisar(kind, n > 1 ? "" : couponId);
  });
  setTimeout(() => wrap.querySelector("[data-rc-ok]")?.focus(), 60);
  // Al marcar tú el resultado (ya lo estás viendo) se cierra sola como antes; lo que llegó solo se queda.
  if (!fija) setTimeout(() => wrap.isConnected && close(), won ? 3200 : 2400);
}
// «Revisar»: el cupón en Mis cupones y, si se perdió, el partido donde falló un mercado.
function rcRevisar(kind, couponId) {
  try {
    const c = couponId && db.coupons.find((x) => x.id === couponId);
    if (!c || typeof showCouponFromSearch !== "function") {
      couponFilter = kind === "won" ? "won" : "lost";
      go("saved");
      renderCoupons();
      return;
    }
    showCouponFromSearch(c.id);
    if (kind !== "lost") return;
    const fi = (c.fixtures || []).findIndex((f) => (f.markets || []).some((m) => m.settlement === "lost"));
    if (fi < 0) return;
    setTimeout(
      () =>
        document
          .querySelector(`[data-open-saved-match="${CSS.escape(String(c.id))}"][data-fixture-index="${fi}"]`)
          ?.click(),
      350,
    );
  } catch {}
}

function shakeScreen() {
  if (reducedMotion()) return;
  const target = document.querySelector(".match-modal.open .match-dialog") || document.querySelector("main");
  if (!target) return;
  target.classList.remove("shake");
  void target.offsetWidth; // reinicia la animación si se repite
  target.classList.add("shake");
  setTimeout(() => target.classList.remove("shake"), 450);
}

// Se llama después de marcar un resultado. Varias marcas seguidas ("Terminó el partido") se juntan en un
// solo aviso: gana el más importante (cupón ganado > cupón perdido > mercado).
let resultQueue = [],
  resultTimer = null;
function announceResult(marketStatus, before) {
  const changed = db.coupons
    .map((c) => ({ c, now: calcCoupon(c), was: before.get(c.id) }))
    .filter((x) => x.was === "pending" && (x.now.status === "won" || x.now.status === "lost"));
  resultQueue.push({ marketStatus, changed });
  clearTimeout(resultTimer);
  resultTimer = setTimeout(() => {
    const all = resultQueue.flatMap((x) => x.changed),
      statuses = resultQueue.map((x) => x.marketStatus);
    resultQueue = [];
    const won = all.filter((x) => x.now.status === "won"),
      lost = all.filter((x) => x.now.status === "lost");
    if (won.length) {
      const net = won.reduce((s, x) => s + (Number(x.now.net) || 0), 0);
      resultCard({
        kind: "won",
        nombre: won[0].c.name,
        n: won.length,
        monto: net > 0 ? net : 0,
        couponId: won[0].c.id,
        fija: false,
      });
      confetti({ count: 130, duration: 2200, originY: 0.6 });
      try {
        navigator.vibrate?.([60, 50, 60, 50, 160]);
      } catch {}
    } else if (lost.length) {
      const stake = lost.reduce((s, x) => s + (Number(x.c.stake) || 0), 0);
      resultCard({
        kind: "lost",
        nombre: lost[0].c.name,
        n: lost.length,
        monto: stake,
        couponId: lost[0].c.id,
        fija: false,
      });
      shakeScreen();
      try {
        navigator.vibrate?.([120, 60, 120]);
      } catch {}
    } else if (statuses.includes("won")) confetti({ count: 45, duration: 1100, originY: 0.5 });
    else if (statuses.includes("lost")) shakeScreen();
  }, 180);
}

// --- Pantalla de entrada: se quita cuando la app ya está dibujada (mínimo 0,7 s para que se alcance a ver) ---
function hideSplash() {
  const el = document.getElementById("splash");
  if (!el) return;
  const shown = performance.now(),
    wait = Math.max(0, 700 - shown);
  setTimeout(() => {
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 380);
  }, wait);
}
