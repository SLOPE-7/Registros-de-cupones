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

// V97 · Resumen de tus bonos en «Casas y balances», aparte del bank: cuántos usaste, ganados, perdidos,
// pendientes y cuánto te han pagado (en total y por casa). Solo lee tus cupones: no cambia balances.
function bonoResumen() {
  const bonos = db.coupons.filter((c) => c.esBono);
  if (!bonos.length) return null;
  const tot = { n: 0, won: 0, lost: 0, pending: 0, void: 0, monto: 0, pagado: 0, posible: 0 },
    casas = new Map();
  for (const c of bonos) {
    const r = calcCoupon(c),
      s = ["won", "lost", "pending", "void"].includes(r.status) ? r.status : "pending",
      pago = s === "won" ? Number(r.gross) || Number(c.payout) || 0 : 0,
      k = c.houseId || "",
      h = casas.get(k) || { n: 0, won: 0, pagado: 0 };
    tot.n++;
    tot[s]++;
    tot.monto += Number(c.bonoMonto) || 0;
    tot.pagado += pago;
    if (s === "pending") tot.posible += Number(c.payout) || 0;
    h.n++;
    if (s === "won") h.won++;
    h.pagado += pago;
    casas.set(k, h);
  }
  return { tot, casas };
}
function bonoResumenHtml() {
  const x = bonoResumen();
  if (!x) return "";
  const { tot, casas } = x,
    nombre = (id) => db.houses.find((h) => h.id === id)?.name || "Sin casa",
    efect = tot.won + tot.lost ? Math.round((tot.won / (tot.won + tot.lost)) * 100) + " %" : "—";
  return (
    '<details class="bono-resumen"' +
    (tot.pending ? " open" : "") +
    "><summary><span>🎁 Tus bonos</span><b>" +
    esc(money(tot.pagado)) +
    '</b><small>cobrado · aparte del bank</small></summary><div class="bono-res-grid">' +
    [
      ["Usados", tot.n],
      ["✅ Ganados", tot.won],
      ["❌ Perdidos", tot.lost],
      ["⏳ Pendientes", tot.pending],
      ["Acierto", efect],
      ["Monto en bonos", money(tot.monto)],
    ]
      .map(([t, v]) => "<span><small>" + t + "</small><b>" + esc(String(v)) + "</b></span>")
      .join("") +
    "</div>" +
    (tot.pending
      ? '<p class="small muted">Si ganan los pendientes: hasta <b>' +
        esc(money(tot.posible)) +
        "</b> más.</p>"
      : "") +
    '<ul class="bono-res-casas">' +
    [...casas]
      .map(
        ([id, h]) =>
          "<li><span>" +
          esc(nombre(id)) +
          "</span><small>" +
          h.n +
          (h.n === 1 ? " bono" : " bonos") +
          " · " +
          h.won +
          " ganado" +
          (h.won === 1 ? "" : "s") +
          "</small><b>" +
          esc(money(h.pagado)) +
          "</b></li>",
      )
      .join("") +
    '</ul><p class="small muted">Lo cobrado ya está sumado en el balance de cada casa (solo la ganancia del bono). El monto del bono nunca se restó.</p></details>'
  );
}
{
  const prev = renderHouses;
  renderHouses = function () {
    const out = prev.apply(this, arguments);
    const bank = document.getElementById("bankTotal");
    if (bank) {
      let box = document.getElementById("bonoResumen");
      if (!box) {
        box = document.createElement("div");
        box.id = "bonoResumen";
        bank.insertAdjacentElement("afterend", box);
      }
      const abierto = box.querySelector("details")?.open;
      box.innerHTML = bonoResumenHtml();
      const d = box.querySelector("details");
      if (d && abierto != null) d.open = abierto;
    }
    return out;
  };
}
