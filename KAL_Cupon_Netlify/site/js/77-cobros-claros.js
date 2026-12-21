// V110 · 🏆 Cupones ganados claros y el bank al día.
// «Sé que gané pero no sé cuál» y «no suma el bank». Un cupón ganado solo suma si tiene casa y se registró en el
// bank (resta la apuesta y suma el cobro). Ahora:
// 1. Aviso «🏆 ¡Cupón ganado!» (una vez por cupón) con lo que cobras, en qué casa y si ya sumó al bank. El servidor
//    también lo manda con KAL cerrada cuando el último partido del cupón completa sus mercados.
// 2. En cada cupón ganado, nulo o cobrado: «💰 Sumó +L 300.00 a DoradoBet», «🎯 Incluido en tu ajuste del 14 dic»
//    o «⚠️ No sumó al bank» con el botón para sumarlo.
// 3. En Casas: «🧾 Tus ganados (últimos 30 días)» con el estado de cada uno y «Sumar todos».
// Cuidado con tu «Ajuste al saldo real»: lo decidido antes del ajuste ya está en ese saldo (no se suma otra vez) y,
// si se apostó antes del ajuste pero ganó después, solo se suma el cobro (la apuesta ya había salido).
// Nada se registra sin que lo confirmes.
"use strict";

const CC_KEY = "kal_ganados_avisos",
  CC_DIAS = 30;
if (typeof AL_TIPOS !== "undefined" && !AL_TIPOS.some(([k]) => k === "ganado")) {
  const i = AL_TIPOS.findIndex(([k]) => k === "cashout");
  AL_TIPOS.splice(i < 0 ? AL_TIPOS.length : i + 1, 0, [
    "ganado",
    "🏆 Cupón ganado: cuál, cuánto cobras y si sumó al bank",
    "una vez por cupón",
  ]);
}
// V120 · ❌ Cupón perdido (con la pérdida neta).
if (typeof AL_TIPOS !== "undefined" && !AL_TIPOS.some(([k]) => k === "perdido")) {
  const i = AL_TIPOS.findIndex(([k]) => k === "ganado");
  AL_TIPOS.splice(i < 0 ? AL_TIPOS.length : i + 1, 0, ["perdido", "❌ Cupón perdido", "una vez por cupón"]);
}

// Último «Ajuste al saldo real» de la casa.
function ccAjuste(h) {
  if (!h) return null;
  const aj = db.transactions
    .filter((t) => t.houseId === h.id && t.label === "Ajuste al saldo real" && t.date)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  return aj ? { id: aj.id, at: Date.parse(aj.date) } : null;
}
// Cuándo se decidió el cupón: el último partido más 2 horas (lo que dura un partido con descanso).
function ccDecididoMs(c) {
  const d = typeof couponDecidedAt === "function" ? couponDecidedAt(c) : c.updated || c.created;
  const t = Date.parse(/T\d{2}:\d{2}$/.test(String(d)) ? d + ":00" : d);
  return Number.isFinite(t) ? t + 2 * 3600000 : Date.parse(c.created) || 0;
}
const ccCasaDe = (c) =>
  db.houses.find((h) => h.id === c.houseId) || (db.houses.length === 1 ? db.houses[0] : null);
// Estado del cobro de un cupón decidido (ganado, nulo o cobrado).
function ccEstado(c) {
  const r = calcCoupon(c);
  if (!["won", "void", "cashout"].includes(r.status)) return null;
  const cobro =
      Math.round((typeof payoutTarget === "function" ? payoutTarget(c) : Number(r.gross) || 0) * 100) / 100,
    tx = db.transactions.find((t) => t.id === "cobro-" + c.id),
    h = ccCasaDe(c),
    base = { c, r, cobro, casa: h };
  if (tx && tx.delta > 0)
    return { ...base, tipo: "ok", efecto: tx.delta, casa: db.houses.find((x) => x.id === tx.houseId) || h };
  if (!cobro) return { ...base, tipo: "nada" };
  if (!h) return { ...base, tipo: "sincasa" };
  const aj = ccAjuste(h),
    dec = ccDecididoMs(c),
    creado = Date.parse(c.created) || 0;
  if (aj && dec <= aj.at) return { ...base, tipo: "ajuste", ajuste: aj };
  // Bono: no resta la apuesta; con casa, 45-cobros suma su ganancia solo.
  if (c.esBono) return { ...base, tipo: "falta", modo: "bono", efecto: cobro };
  if (c.stakeTxId) return { ...base, tipo: "falta", modo: "sync", efecto: cobro };
  const soloCobro = aj && creado < aj.at;
  return {
    ...base,
    tipo: "falta",
    modo: soloCobro ? "cobro" : "todo",
    ajuste: aj,
    efecto: Math.round((soloCobro ? cobro : cobro - Number(c.stake || 0)) * 100) / 100,
  };
}
const ccFecha = (ms) => new Date(ms).toLocaleDateString("es-HN", { day: "2-digit", month: "short" });
const ccSigno = (n) => (n >= 0 ? "+" : "") + money(n);
function ccLineaHtml(e) {
  if (!e || e.tipo === "nada") return "";
  const casa = esc(e.casa?.name || "tu casa");
  if (e.tipo === "ok") return `<div class="cc-line is-ok">💰 Sumó ${ccSigno(e.efecto)} a ${casa}</div>`;
  if (e.tipo === "ajuste")
    return `<div class="cc-line is-info">🎯 Ya está dentro de tu ajuste al saldo real del ${ccFecha(e.ajuste.at)}</div>`;
  if (e.tipo === "sincasa")
    return `<div class="cc-line is-warn">⚠️ No sumó al bank: el cupón no tiene casa. Elígela en ✎ Editar y vuelve aquí.</div>`;
  return `<div class="cc-line is-warn"><span>⚠️ No sumó al bank${e.modo === "cobro" ? " (solo falta el cobro)" : ""}</span><button type="button" class="btn sm gold" data-cc-sumar="${esc(e.c.id)}">Sumar ${ccSigno(e.efecto)}</button></div>`;
}
// Registra en el bank lo que falta de un cupón.
function ccSumar(e) {
  const c = e.c,
    h = e.casa;
  if (!h || e.tipo !== "falta") return false;
  if (!c.houseId) c.houseId = h.id;
  if (e.modo === "cobro") c.stakeTxId = "ajuste:" + e.ajuste.id;
  else if (e.modo === "todo") syncAutoStakeTransaction(c, true);
  if (typeof touchCoupon === "function") touchCoupon(c);
  return true;
}
// Con «ajuste:» la apuesta ya está dentro del saldo real: editar el cupón no la vuelve a restar.
if (typeof syncAutoStakeTransaction === "function") {
  const ccSyncOriginal = syncAutoStakeTransaction;
  syncAutoStakeTransaction = function (c, enabled) {
    if (enabled && /^ajuste:/.test(String(c?.stakeTxId || ""))) return;
    return ccSyncOriginal(c, enabled);
  };
}
// Ganados (y nulos o cobrados con retorno) de los últimos 30 días.
function ccRecientes() {
  const desde = Date.now() - CC_DIAS * 86400000;
  return db.coupons
    .map(ccEstado)
    .filter((e) => e && e.tipo !== "nada" && ccDecididoMs(e.c) >= desde)
    .sort((a, b) => ccDecididoMs(b.c) - ccDecididoMs(a.c));
}
function ccPanelHtml() {
  const l = ccRecientes();
  if (!l.length) return "";
  const faltan = l.filter((e) => e.tipo === "falta"),
    total = faltan.reduce((s, e) => s + e.efecto, 0),
    sinCasa = l.filter((e) => e.tipo === "sincasa").length;
  const fila = (e) => {
    const est = {
      ok: `<b class="pos">${ccSigno(e.efecto)}</b><small>sumó</small>`,
      ajuste: `<b>🎯</b><small>en tu ajuste</small>`,
      sincasa: `<b class="neg">sin casa</b><small>✎ Editar</small>`,
      falta: `<button type="button" class="btn sm gold" data-cc-sumar="${esc(e.c.id)}">Sumar ${ccSigno(e.efecto)}</button>`,
    }[e.tipo];
    return `<li class="cc-fila is-${e.tipo}"><span class="cc-info"><b>${e.r.status === "won" ? "🏆" : e.r.status === "void" ? "🟰" : "💵"} ${esc(e.c.name || "Cupón")}</b><small>${ccFecha(ccDecididoMs(e.c))} · ${esc(e.casa?.name || "sin casa")} · cobro ${money(e.cobro)}</small></span><span class="cc-est">${est}</span></li>`;
  };
  return `<section class="cc-panel" id="ccPanel"><h3>🧾 Tus ganados · últimos ${CC_DIAS} días</h3>
    <p class="small muted">${l.length} cupón(es) ganados, nulos o cobrados. ${
      faltan.length
        ? `<b>${faltan.length} no sumaron al bank (${ccSigno(total)}).</b>`
        : "Todos están en el bank o dentro de tu ajuste."
    }${sinCasa ? ` ${sinCasa} sin casa: elígela en ✎ Editar del cupón.` : ""}</p>
    <ul class="cc-lista">${l.map(fila).join("")}</ul>
    ${faltan.length > 1 ? `<button type="button" class="btn gold" data-cc-todos>Sumar los ${faltan.length} al bank (${ccSigno(total)})</button>` : ""}
    <p class="small muted">Si ya los sumaste a mano con «Registrar movimiento» (Cobro / retorno), no los sumes otra vez.</p></section>`;
}
// En Casas, antes de la lista de casas.
if (typeof renderHouses === "function") {
  const ccHousesOriginal = renderHouses;
  renderHouses = function (...a) {
    const r = ccHousesOriginal.apply(this, a);
    try {
      $("ccPanel")?.remove();
      $("houseList")?.insertAdjacentHTML("beforebegin", ccPanelHtml());
    } catch {}
    return r;
  };
}
// En cada tarjeta de cupón decidido.
if (typeof renderCoupons === "function") {
  const ccCouponsOriginal = renderCoupons;
  renderCoupons = function (...a) {
    const r = ccCouponsOriginal.apply(this, a);
    try {
      document.querySelectorAll("#couponList article.saved-coupon[data-coupon-id]").forEach((art) => {
        art.querySelector(".cc-line")?.remove();
        const c = db.coupons.find((x) => String(x.id) === art.dataset.couponId);
        const html = c ? ccLineaHtml(ccEstado(c)) : "";
        if (html) art.querySelector(".saved-metrics")?.insertAdjacentHTML("afterend", html);
      });
    } catch {}
    return r;
  };
}
// Antes de «Poner al día el bank» (V104) se proponían también cupones de antes de tu ajuste, que ya estaban en ese
// saldo: ahora la fecha por defecto es el día del último ajuste.
if (typeof bdDesdeDefecto === "function") {
  const ccDesdeOriginal = bdDesdeDefecto;
  bdDesdeDefecto = function (h) {
    const aj = ccAjuste(h);
    return aj ? new Date(aj.at).toISOString().slice(0, 10) : ccDesdeOriginal(h);
  };
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-cc-sumar]"),
    todos = e.target.closest("[data-cc-todos]");
  if (!b && !todos) return;
  const lista = b
    ? [ccEstado(db.coupons.find((c) => String(c.id) === b.dataset.ccSumar))].filter(
        (x) => x?.tipo === "falta",
      )
    : ccRecientes().filter((x) => x.tipo === "falta");
  if (!lista.length) return;
  const total = lista.reduce((s, x) => s + x.efecto, 0),
    detalle = lista
      .slice(0, 6)
      .map(
        (x) =>
          `• ${x.c.name || "Cupón"} (${x.casa.name}): ${ccSigno(x.efecto)}${x.modo === "cobro" ? " · solo el cobro (apostado antes de tu ajuste)" : x.modo === "todo" ? ` · −${money(x.c.stake)} apuesta + ${money(x.cobro)} cobro` : ""}`,
      )
      .join("\n");
  if (
    !confirm(
      `¿Sumar al bank ${lista.length === 1 ? "este cupón" : lista.length + " cupones"}? Cambia ${ccSigno(total)}.\n\n${detalle}${lista.length > 6 ? "\n…" : ""}\n\nNo lo hagas si ya lo registraste a mano.`,
    )
  )
    return;
  lista.forEach(ccSumar);
  if (typeof syncPayoutTransactions === "function") syncPayoutTransactions();
  save();
  renderAll();
  toast(`💰 Bank ${ccSigno(total)}.`);
});

// ---------- Aviso «🏆 ¡Cupón ganado!» ----------
const ccLeer = () => {
  try {
    const v = JSON.parse(localStorage.getItem(CC_KEY) || "null");
    return v && v.v === 1 && v.claves && typeof v.claves === "object" ? v : null;
  } catch {
    return null;
  }
};
function ccRecordar(claves) {
  const st = ccLeer() || { v: 1, claves: {} },
    now = Date.now();
  claves.forEach((k) => (st.claves[k] = st.claves[k] || now));
  for (const k of Object.keys(st.claves)) if (now - st.claves[k] > 30 * 86400000) delete st.claves[k];
  try {
    localStorage.setItem(CC_KEY, JSON.stringify(st));
  } catch {}
}
const ccClave = (c) => "gan|" + String(c.id).slice(0, 100);
function ccTextoGanado(e) {
  const casa = e.casa?.name || "tu casa";
  const bank =
    e.tipo === "ok"
      ? "ya sumó al bank"
      : e.tipo === "falta"
        ? "no sumó al bank: entra a Casas → 🧾 Tus ganados"
        : e.tipo === "sincasa"
          ? "no tiene casa: elígela en ✎ Editar"
          : "";
  return `Cobras ${money(e.cobro)} en ${casa}${bank ? " · " + bank : ""}.`;
}
// V120 · Ganancia neta de un cupón ganado (bono: todo lo cobrado es ganancia).
const ccNeta = (e) => {
  const n = Number(e.r.net);
  return Number.isFinite(n) ? n : e.cobro - (e.c.esBono ? 0 : Number(e.c.stake) || 0);
};
function ccRevisarGanados() {
  const st = ccLeer(),
    recientes = db.coupons
      .map(ccEstado)
      .filter((e) => e && e.r.status === "won" && Date.now() - ccDecididoMs(e.c) < 3 * 86400000);
  if (!st) {
    // Primera vez: se recuerdan los que ya estaban ganados (sin lluvia de avisos).
    ccRecordar(recientes.map((e) => ccClave(e.c)));
    return 0;
  }
  const nuevos = recientes.filter((e) => !st.claves[ccClave(e.c)]);
  if (!nuevos.length) return 0;
  ccRecordar(nuevos.map((e) => ccClave(e.c)));
  const t = typeof alTipos === "function" ? alTipos() : {};
  if (t.ganado === false || typeof alAvisar !== "function") return 0;
  alAvisar(
    nuevos.length > 3
      ? [
          {
            tipo: "ganado",
            titulo: `${nuevos.length} cupones ganados ✅`,
            texto: nuevos.map((e) => `${e.c.name || "Cupón"} (+${money(ccNeta(e))})`).join(" · "),
            partido: "",
          },
        ]
      : nuevos.map((e) => ({
          tipo: "ganado",
          titulo: `${cuponTxt(e.c.name)} Ganado ✅`,
          texto: `🪙 Ganancia neta +${money(ccNeta(e))}${
            e.tipo === "falta" ? " · ⚠️ no sumó al bank" : e.tipo === "sincasa" ? " · ⚠️ sin casa" : ""
          }`,
          partido: "",
          clave: ccClave(e.c),
        })),
  );
  // V120 · Y la tarjeta en pantalla con «Aceptar» / «Revisar» (no se cierra sola).
  if (typeof resultCard === "function")
    resultCard({
      kind: "won",
      nombre: nuevos[0].c.name,
      n: nuevos.length,
      monto: nuevos.reduce((s, e) => s + Math.max(0, ccNeta(e)), 0),
      couponId: nuevos[0].c.id,
    });
  return nuevos.length;
}
// ---------- V120 · Aviso «Cupón X Perdido ❌» ----------
const CC_PER_KEY = "kal_perdidos_avisos";
const ccPerLeer = () => {
  try {
    const v = JSON.parse(localStorage.getItem(CC_PER_KEY) || "null");
    return v && v.v === 1 && v.claves && typeof v.claves === "object" ? v : null;
  } catch {
    return null;
  }
};
function ccPerRecordar(claves) {
  const st = ccPerLeer() || { v: 1, claves: {} },
    now = Date.now();
  claves.forEach((k) => (st.claves[k] = st.claves[k] || now));
  for (const k of Object.keys(st.claves)) if (now - st.claves[k] > 30 * 86400000) delete st.claves[k];
  try {
    localStorage.setItem(CC_PER_KEY, JSON.stringify(st));
  } catch {}
}
const ccPerClave = (c) => "per|" + String(c.id).slice(0, 100);
const ccPerdida = (c) => (c.esBono ? 0 : Number(c.stake) || 0);
function ccRevisarPerdidos() {
  const st = ccPerLeer(),
    recientes = db.coupons.filter(
      (c) => calcCoupon(c).status === "lost" && Date.now() - ccDecididoMs(c) < 3 * 86400000,
    );
  if (!st) {
    // Primera vez: se recuerdan los que ya estaban perdidos (sin lluvia de avisos).
    ccPerRecordar(recientes.map(ccPerClave));
    return 0;
  }
  const nuevos = recientes.filter((c) => !st.claves[ccPerClave(c)]);
  if (!nuevos.length) return 0;
  ccPerRecordar(nuevos.map(ccPerClave));
  const t = typeof alTipos === "function" ? alTipos() : {};
  if (t.perdido === false || typeof alAvisar !== "function") return 0;
  alAvisar(
    nuevos.length > 3
      ? [
          {
            tipo: "perdido",
            titulo: `${nuevos.length} cupones perdidos ❌`,
            texto: nuevos.map((c) => c.name || "Cupón").join(" · "),
            partido: "",
          },
        ]
      : nuevos.map((c) => ({
          tipo: "perdido",
          titulo: `${cuponTxt(c.name)} Perdido ❌`,
          texto: ccPerdida(c)
            ? `📉 Pérdida neta -${money(ccPerdida(c))}`
            : "📉 Era de bono: no pierdes dinero",
          partido: "",
          clave: ccPerClave(c),
        })),
  );
  if (typeof resultCard === "function")
    resultCard({
      kind: "lost",
      nombre: nuevos[0].name,
      n: nuevos.length,
      monto: nuevos.reduce((s, c) => s + ccPerdida(c), 0),
      couponId: nuevos[0].id,
    });
  return nuevos.length;
}
// Lo que avisó el servidor no se repite en la app.
if (typeof alMarcarMercados === "function") {
  const ccMarcarOriginal = alMarcarMercados;
  alMarcarMercados = function (eventos) {
    const cl = (eventos || []).filter((e) => e.tipo === "ganado" && e.clave).map((e) => e.clave);
    if (cl.length) ccRecordar(cl);
    const per = (eventos || []).filter((e) => e.tipo === "perdido" && e.clave).map((e) => e.clave);
    if (per.length) ccPerRecordar(per);
    return ccMarcarOriginal(eventos);
  };
}
// V120 · Cada partido dice al servidor lo apostado de cada cupón (para la ganancia neta) y qué cupones abiertos
// tienen mercados ahí (para «Cupón perdido» con KAL cerrada).
if (typeof alArmar === "function") {
  const ccArmarOriginal = alArmar;
  alArmar = function (g, open) {
    const p = ccArmarOriginal(g, open);
    const ids = new Set((p.lineas || []).map((l) => l.id)),
      porId = new Map((db.coupons || []).map((c) => [String(c.id), c]));
    for (const gr of p.grupos || []) {
      const c = porId.get(String(gr.cid || "").replace(/^cash\|/, ""));
      if (!c) continue;
      if (c.esBono) gr.bono = true;
      else if (Number(c.stake) > 0) gr.apuesta = Number(c.stake);
    }
    const perd = [];
    for (const { f, c } of g.items || []) {
      if (open && !open.has(c.id)) continue;
      const misTodos = (f.markets || [])
        .filter((m) => (m.settlement || "pending") === "pending")
        .map((m) => marketKey(f, m).slice(0, 160));
      const mis = misTodos.filter((k) => ids.has(k));
      // V125 · También si en la app ya está todo decidido en este partido (para el aviso del final).
      const aquiApp = fixtureStatus(f);
      if ((!mis.length && aquiApp === "pending") || perd.some((x) => x.cid === ccPerClave(c))) continue;
      // V125 · Los demás partidos del cupón (para «Completo ✅ · Pendiente 2 partidos» al terminar este).
      const otros = (c.fixtures || [])
        .filter((f2) => f2 !== f && fixtureKey(f2) !== fixtureKey(f))
        .slice(0, 25)
        .map((f2) => {
          const st = fixtureStatus(f2);
          return {
            id: fixtureKey(f2).slice(0, 120),
            e: st === "lost" ? "lost" : st === "pending" ? "pend" : "won",
            ids: (f2.markets || [])
              .filter((m) => (m.settlement || "pending") === "pending")
              .slice(0, 20)
              .map((m) => marketKey(f2, m).slice(0, 160)),
          };
        });
      perd.push({
        cid: ccPerClave(c),
        nombre: String(c.name || "sin nombre").slice(0, 60),
        ids: mis,
        // V126 · Cuántos pendientes tiene aquí (si el servidor no puede revisar alguno, no dice «Completo»).
        n: misTodos.length,
        ...(mis.length ? {} : { e: aquiApp === "lost" ? "lost" : "won" }),
        otros,
        ...(ccPerdida(c) ? { apuesta: ccPerdida(c) } : {}),
      });
    }
    p.perd = perd.slice(0, 10);
    return p;
  };
}
if (typeof save === "function") {
  const ccSaveOriginal = save;
  let ccPend = false;
  save = function (...a) {
    const r = ccSaveOriginal.apply(this, a);
    if (!ccPend) {
      ccPend = true;
      setTimeout(() => {
        ccPend = false;
        try {
          ccRevisarGanados();
        } catch {}
        try {
          ccRevisarPerdidos();
        } catch {}
      }, 0);
    }
    return r;
  };
}
setTimeout(() => {
  try {
    ccRevisarGanados();
  } catch {}
  try {
    ccRevisarPerdidos();
  } catch {}
}, 1800);
