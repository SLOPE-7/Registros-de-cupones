// V90 · 🎁 Cupón de bono.
// Al registrar: «🎁 Cupón de bono · no se resta del bank». El monto del bono no sale de tu casa (se guarda como
// apuesta 0 y el monto aparte en bonoMonto) y «Registrar la apuesta en el balance» queda apagado.
// «Ganancia que paga el bono»: se propone (monto × cuota − monto) y la cambias al límite de tu bono.
// Si el cupón gana, 45-cobros.js suma solo esa ganancia a la casa elegida; si pierde, el bank queda igual.
"use strict";

function bonoSugerida() {
  const m = Number($("stake")?.value) || 0,
    o = Number($("totalOdds")?.value) || 0;
  return m && o > 1 ? Math.round((m * o - m) * 100) / 100 : 0;
}
function bonoPintar() {
  const on = !!$("esBono")?.checked,
    box = $("bonoBox"),
    auto = $("autoStakeTx");
  if (box) box.hidden = !on;
  if (auto) {
    if (on) auto.checked = false;
    auto.disabled = on;
  }
  const g = $("bonoGanancia");
  if (on && g && !g.dataset.manual) {
    const s = bonoSugerida();
    g.value = s ? String(s) : "";
  }
}
function bonoReset() {
  const c = $("esBono"),
    g = $("bonoGanancia");
  if (c) c.checked = false;
  if (g) {
    g.value = "";
    delete g.dataset.manual;
  }
  bonoPintar();
}
// Al editar un cupón guardado: vuelve a poner el monto real del bono y su ganancia.
function bonoCargar(c) {
  bonoReset();
  if (!c?.esBono) return;
  $("esBono").checked = true;
  $("stake").value = c.bonoMonto ?? "";
  $("payout").value = "";
  const g = $("bonoGanancia");
  g.value = c.payout ?? "";
  g.dataset.manual = "1";
  bonoPintar();
}

document.addEventListener("change", (e) => {
  if (e.target?.id === "esBono") bonoPintar();
});
document.addEventListener("input", (e) => {
  const id = e.target?.id;
  if (id === "bonoGanancia") e.target.dataset.manual = "1";
  else if ((id === "stake" || id === "totalOdds") && $("esBono")?.checked) bonoPintar();
});

// En «Mis cupones»: sello 🎁 y el monto del bono en lugar de «Apostado L 0».
{
  const prev = renderCoupons;
  renderCoupons = function () {
    prev.apply(this, arguments);
    document.querySelectorAll(".saved-coupon[data-coupon-id]").forEach((card) => {
      const c = db.coupons.find((x) => x.id === card.dataset.couponId);
      if (!c?.esBono || card.querySelector(".bono-tag")) return;
      card
        .querySelector(".couponhead .marketmeta")
        ?.insertAdjacentHTML(
          "afterend",
          '<span class="bono-tag">🎁 Bono · no afecta el bank · gana hasta ' +
            esc(money(c.payout)) +
            "</span>",
        );
      const ap = card.querySelector(".saved-metrics span");
      if (ap) ap.innerHTML = "<small>🎁 Bono</small><b>" + esc(money(c.bonoMonto || 0)) + "</b>";
    });
  };
}
bonoPintar();
