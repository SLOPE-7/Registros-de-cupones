// V36 · Cobros automáticos en el balance de la casa.
// Al guardar un cupón con «Registrar la apuesta en el balance» se resta el monto (stakeTxId). Antes, al ganar,
// el cobro nunca se sumaba y el saldo de la casa quedaba por debajo del real. Ahora:
// - cupón ganado → movimiento «Cobro de cupón» por el retorno bruto (la ganancia total, que incluye la apuesta);
// - nulo → lo que devolvió la casa (o la apuesta); cash out → lo cobrado;
// - si el resultado se corrige (vuelve a pendiente o pasa a perdido), el cobro se pone en 0 y no cuenta.
// El movimiento tiene id fijo «cobro-<cupón>» para que la nube no lo duplique entre teléfonos.
"use strict";

const payoutTxId = (c) => "cobro-" + c.id;
function payoutTarget(c) {
  const r = calcCoupon(c);
  // V92 · Con un partido anulado el retorno baja (sin su cuota): se usa el calculado, no el del boleto.
  if (r.status === "won") return Number(r.gross) || Number(c.payout) || 0;
  if (r.status === "void" || r.status === "cashout") return Number(r.gross) || 0;
  return 0;
}
// Revisa todos los cupones que restaron su apuesta de una casa y deja su cobro al día. Devuelve los nuevos cobros.
function syncPayoutTransactions() {
  const houses = new Set(db.houses.map((h) => h.id)),
    nuevos = [];
  let changed = false;
  db.coupons.forEach((c) => {
    // V90 · Un cupón de bono no restó nada, pero si gana su ganancia sí entra a la casa.
    if ((!c.stakeTxId && !c.esBono) || !c.houseId || !houses.has(c.houseId)) return;
    const want = Math.round(payoutTarget(c) * 100) / 100,
      id = payoutTxId(c);
    let tx = db.transactions.find((t) => t.id === id);
    if (!tx && !want) return;
    if (!tx) {
      tx = {
        id,
        couponId: c.id,
        houseId: c.houseId,
        delta: 0,
        label: "Cobro de cupón",
        kind: "cobro",
        date: "",
      };
      db.transactions.push(tx);
    }
    if (tx.delta !== want || tx.houseId !== c.houseId) {
      if (want > 0 && !(tx.delta > 0)) nuevos.push({ c, want });
      tx.delta = want;
      tx.houseId = c.houseId;
      tx.note =
        (want
          ? c.esBono
            ? "🎁 Ganancia del bono: "
            : "Cobro del cupón: "
          : "Cobro anulado (resultado corregido): ") + (c.name || "Cupón");
      tx.date = new Date().toISOString();
      changed = true;
    }
  });
  if (changed) save();
  return nuevos;
}
const cobroRenderAllPrev = renderAll;
renderAll = function () {
  const nuevos = syncPayoutTransactions();
  cobroRenderAllPrev();
  if (nuevos.length) {
    const total = nuevos.reduce((s, x) => s + x.want, 0),
      casa = db.houses.find((h) => h.id === nuevos[0].c.houseId)?.name || "tu casa";
    toast(
      "💰 " +
        (nuevos.length === 1 ? "Cobro" : nuevos.length + " cobros") +
        " de " +
        money(total) +
        " sumado(s) a " +
        casa +
        ".",
    );
  }
};
// Los cobros anulados (en 0) no se muestran en la lista de movimientos.
const cobroRenderHousesPrev = renderHouses;
renderHouses = function () {
  const all = db.transactions;
  db.transactions = all.filter((t) => !(t.kind === "cobro" && !t.delta));
  try {
    cobroRenderHousesPrev();
  } finally {
    db.transactions = all;
  }
};
