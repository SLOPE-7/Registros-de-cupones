// V104 · 💰 Poner al día el bank.
// Un cupón solo mueve el balance de su casa si se guardó con «Registrar la apuesta en el balance» (resta la apuesta y,
// al ganar, 45-cobros.js suma el cobro). Esa casilla venía apagada, así que muchos cupones ganados nunca subieron.
// En cada casa: la lista de cupones desde una fecha que no están en el bank, para registrarlos tú (apuesta − y
// cobro + si ganó), y «Ajustar al saldo real» con lo que te muestra la casa. Nada se registra sin que lo confirmes.
"use strict";

const bdDesde = {};
const bdDia = (iso) => String(iso || "").slice(0, 10);
// Fecha por defecto: el primer movimiento de esa casa (cuando empezaste a llevar el bank) o hace 7 días.
function bdDesdeDefecto(h) {
  const fechas = db.transactions
    .filter((t) => t.houseId === h.id && t.date)
    .map((t) => bdDia(t.date))
    .sort();
  return fechas[0] || bdDia(new Date(Date.now() - 7 * 86400000).toISOString());
}
// Cupones de esa casa (o sin casa, si solo tienes una) que no restaron su apuesta del bank.
function bdCandidatos(h, desde) {
  const solo = db.houses.length === 1;
  return db.coupons
    .filter(
      (c) =>
        !c.stakeTxId &&
        !c.esBono &&
        Number(c.stake) > 0 &&
        (c.houseId === h.id || (!c.houseId && solo)) &&
        bdDia(c.created) >= desde,
    )
    .map((c) => {
      const r = calcCoupon(c),
        cobro = typeof payoutTarget === "function" ? payoutTarget(c) : 0;
      return { c, r, efecto: Math.round((cobro - Number(c.stake)) * 100) / 100 };
    })
    .sort((a, b) => String(b.c.created).localeCompare(String(a.c.created)));
}
const BD_ESTADO = {
  won: "✅ Ganado",
  lost: "❌ Perdido",
  void: "➖ Nulo",
  cashout: "💵 Cobrado",
  pending: "⏳ Pendiente",
};
function bdHtml(h) {
  const desde = bdDesde[h.id] || bdDesdeDefecto(h),
    lista = bdCandidatos(h, desde),
    total = lista.reduce((s, x) => s + x.efecto, 0),
    saldo =
      (Number(h.initial) || 0) +
      db.transactions.filter((t) => t.houseId === h.id).reduce((s, t) => s + (Number(t.delta) || 0), 0);
  const filas = lista
    .map(
      ({ c, r, efecto }) =>
        `<label class="bd-fila"><input type="checkbox" data-bd-cupon="${esc(c.id)}" checked><span class="bd-info"><b>${esc(c.name || "Cupón")}</b><small>${esc(
          new Date(c.created).toLocaleDateString("es-HN", { day: "2-digit", month: "short" }),
        )} · ${BD_ESTADO[r.status] || esc(r.status)} · apostado ${money(c.stake)}${c.houseId ? "" : " · sin casa"}</small></span><b class="bd-efecto ${efecto >= 0 ? "pos" : "neg"}">${efecto >= 0 ? "+" : ""}${money(efecto)}</b></label>`,
    )
    .join("");
  return `<details class="bd-box" data-bd-casa="${esc(h.id)}"${bdDesde[h.id] ? " open" : ""}><summary>💰 Poner al día el bank${
    lista.length
      ? ` <span class="bd-n">${lista.length} ${lista.length === 1 ? "cupón" : "cupones"} sin registrar · ${total >= 0 ? "+" : ""}${money(total)}</span>`
      : ""
  }</summary>
    <p class="small muted">Estos cupones se guardaron sin «Registrar la apuesta en el balance», por eso sus cobros no subieron. Elige desde cuándo: solo los apostados <b>después</b> de poner el balance inicial (${money(h.initial)}); los de antes ya están dentro de ese saldo.</p>
    <div class="field"><label for="bdDesde-${esc(h.id)}">Desde</label><input class="input" type="date" id="bdDesde-${esc(h.id)}" data-bd-desde value="${esc(desde)}"></div>
    ${
      lista.length
        ? `<div class="bd-lista">${filas}</div><p class="small muted">Por cupón: se resta lo apostado y, si ganó (o quedó nulo o cobrado), se suma lo que pagó. Los pendientes suman solos cuando ganen.</p><button type="button" class="btn gold" data-bd-registrar>Registrar en el bank</button>`
        : '<p class="small muted">No hay cupones sin registrar desde esa fecha.</p>'
    }
    <h5>🎯 O ajustar al saldo real</h5>
    <p class="small muted">Escribe el saldo que te muestra ${esc(h.name)} ahora; KAL añade un movimiento «Ajuste» por la diferencia (KAL marca ${money(saldo)}).</p>
    <div class="row bd-ajuste"><input class="input" type="number" step="0.01" inputmode="decimal" placeholder="Saldo real (L)" data-bd-real><button type="button" class="btn" data-bd-ajustar>Ajustar</button></div>
  </details>`;
}

{
  const prev = renderHouses;
  renderHouses = function () {
    prev.apply(this, arguments);
    const items = document.querySelectorAll("#houseList > .listitem");
    db.houses.forEach((h, i) => items[i]?.insertAdjacentHTML("beforeend", bdHtml(h)));
  };
}

const bdCasa = (el) => db.houses.find((h) => h.id === el.closest("[data-bd-casa]")?.dataset.bdCasa);
document.addEventListener("change", (e) => {
  const d = e.target.closest("[data-bd-desde]");
  if (!d) return;
  const h = bdCasa(d);
  if (!h || !/^\d{4}-\d{2}-\d{2}$/.test(d.value)) return;
  bdDesde[h.id] = d.value;
  renderHouses();
});
document.addEventListener("click", (e) => {
  const reg = e.target.closest("[data-bd-registrar]");
  if (reg) {
    const box = reg.closest("[data-bd-casa]"),
      h = bdCasa(reg);
    if (!h) return;
    const ids = new Set([...box.querySelectorAll("[data-bd-cupon]:checked")].map((x) => x.dataset.bdCupon));
    const elegidos = bdCandidatos(h, bdDesde[h.id] || bdDesdeDefecto(h)).filter((x) => ids.has(x.c.id));
    if (!elegidos.length) return toast("Marca al menos un cupón.");
    const total = elegidos.reduce((s, x) => s + x.efecto, 0);
    if (
      !confirm(
        `¿Registrar ${elegidos.length} cupón(es) en ${h.name}? El bank cambia ${total >= 0 ? "+" : ""}${money(total)}.\n\nNo lo hagas si ya restaste esas apuestas a mano en «Registrar movimiento».`,
      )
    )
      return;
    elegidos.forEach(({ c }) => {
      if (!c.houseId) c.houseId = h.id;
      syncAutoStakeTransaction(c, true);
      touchCoupon(c);
    });
    if (typeof syncPayoutTransactions === "function") syncPayoutTransactions();
    save();
    renderAll();
    toast(`💰 ${elegidos.length} cupón(es) registrados · bank ${total >= 0 ? "+" : ""}${money(total)}.`);
    return;
  }
  const aj = e.target.closest("[data-bd-ajustar]");
  if (aj) {
    const h = bdCasa(aj),
      inp = aj.closest("[data-bd-casa]").querySelector("[data-bd-real]"),
      real = Number(inp?.value);
    if (!h || inp.value === "" || !Number.isFinite(real) || real < 0)
      return toast("Escribe el saldo real de la casa.");
    const actual =
        (Number(h.initial) || 0) +
        db.transactions.filter((t) => t.houseId === h.id).reduce((s, t) => s + (Number(t.delta) || 0), 0),
      dif = Math.round((real - actual) * 100) / 100;
    if (!dif) return toast("Ya coincide con el saldo real.");
    if (
      !confirm(
        `¿Ajustar ${h.name} a ${money(real)}? Se añade un movimiento de ${dif > 0 ? "+" : ""}${money(dif)}.`,
      )
    )
      return;
    db.transactions.push({
      id: uid(),
      houseId: h.id,
      delta: dif,
      label: "Ajuste al saldo real",
      note: `Saldo de ${h.name}: ${money(real)} (KAL marcaba ${money(actual)})`,
      date: new Date().toISOString(),
    });
    save();
    renderAll();
    toast(`🎯 ${h.name} ajustada a ${money(real)}.`);
  }
});
