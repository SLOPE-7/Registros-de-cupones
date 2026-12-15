// V108 · 📊 Cupón en vivo y 💰 Cash out sugerido.
// 1. En cada cupón pendiente de «Cupones guardados»: «Van 3 de 5 ✅» con una barra de avance y, por partido, cómo va
//    (🔴 minuto y marcador de ESPN, 🏁 final, ⏳ hora de inicio, ✅/❌/🟰 si ya se decidió). El minuto se mueve solo.
// 2. Cash out sugerido: cuando a un cupón (con 2 o más mercados) solo le queda 1 mercado por decidir y no hay nada
//    perdido, avisa una vez «💰 Cupón X · falta 1 mercado» con lo que pagaría. Lo avisa la app al guardar y, si el
//    partido que falta se está jugando, también el servidor aunque KAL esté cerrada.
// Solo muestra y avisa: no cambia tus cupones. El aviso se apaga en Ajustes → 🔔 Avisos.
"use strict";

const CV_KEY = "kal_cashout_avisos";
if (typeof AL_TIPOS !== "undefined" && !AL_TIPOS.some(([k]) => k === "cashout")) {
  const i = AL_TIPOS.findIndex(([k]) => k === "completo");
  AL_TIPOS.splice(i < 0 ? AL_TIPOS.length : i + 1, 0, [
    "cashout",
    "💰 Cash out sugerido: a un cupón le falta 1 mercado",
    "una vez por cupón",
  ]);
}

// ---------- 1. Barra del cupón en vivo ----------
// Estado de un partido para la barra.
function cvPartido(f) {
  const fk = fixtureKey(f),
    st = db.stats?.[fk],
    ms = f.markets || [],
    ganados = ms.filter((m) => m.settlement === "won").length,
    estado = fixtureStatus(f),
    reloj = typeof mvRelojDe === "function" ? mvRelojDe(fk) : null,
    fin = !!(st?.oficial || st?.final || st?.espnVivo?.estado === "post"),
    conMarcador = !!(st?.espnVivo?.estado === "in" || fin || reloj),
    k = typeof kickoffDate === "function" ? kickoffDate(f) : null;
  const gl = (side) => (typeof teamStat === "function" ? teamStat(st, side, "goals") : 0);
  let icono = "",
    hora = "";
  if (estado === "won") icono = "✅";
  else if (estado === "lost") icono = "❌";
  else if (estado === "void") icono = "🟰";
  if (!icono && !reloj && !fin && k) {
    const hoy = new Date().toDateString() === k.toDateString();
    hora =
      "⏳ " +
      (hoy ? "" : k.toLocaleDateString("es-HN", { day: "2-digit", month: "2-digit" }) + " ") +
      k.toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit", hour12: false });
  }
  return {
    fk,
    icono,
    hora,
    fin,
    vivo: !!reloj?.vivo,
    marcador: conMarcador ? gl("home") + "-" + gl("away") : "",
    ganados,
    total: ms.filter((m) => m.settlement !== "void").length,
  };
}
// Cuenta del cupón: mercados ganados, perdidos y por decidir (los nulos no cuentan).
function cvCuenta(c) {
  const ms = (c.fixtures || []).flatMap((f) => f.markets || []).filter((m) => m.settlement !== "void");
  return {
    total: ms.length,
    ganados: ms.filter((m) => m.settlement === "won").length,
    perdidos: ms.filter((m) => m.settlement === "lost").length,
    faltan: ms.filter((m) => (m.settlement || "pending") === "pending").length,
  };
}
function cvBarHtml(c) {
  const n = cvCuenta(c);
  if (!n.total) return "";
  const pct = Math.round((n.ganados / n.total) * 100),
    cash = n.total >= 2 && n.faltan === 1 && !n.perdidos;
  const filas = (c.fixtures || [])
    .map((f) => {
      const p = cvPartido(f);
      const estado = p.icono
        ? '<span class="cv-st">' + p.icono + "</span>"
        : p.vivo || p.fin
          ? '<span class="cv-st cv-live" data-mv-reloj="' +
            esc(p.fk) +
            '">' +
            (p.vivo ? "🔴" : "🏁") +
            "</span>"
          : '<span class="cv-st cv-hora">' + esc(p.hora || "⏳") + "</span>";
      return (
        '<li class="' +
        (p.vivo && !p.icono ? "is-live" : "") +
        '"><span class="cv-eq">' +
        esc(f.home) +
        '</span><b class="cv-sc">' +
        esc(p.marcador || "vs") +
        '</b><span class="cv-eq">' +
        esc(f.away) +
        '</span><small class="cv-n">' +
        p.ganados +
        "/" +
        p.total +
        "</small>" +
        estado +
        "</li>"
      );
    })
    .join("");
  return (
    '<div class="cv-bar' +
    (n.perdidos ? " has-lost" : "") +
    '" data-cv-bar><div class="cv-top"><b>Van ' +
    n.ganados +
    " de " +
    n.total +
    " ✅</b>" +
    (n.perdidos ? '<span class="cv-lost">' + n.perdidos + " ❌</span>" : "") +
    (cash ? '<span class="cv-cash">💰 Falta 1 · revisa el cash out</span>' : "") +
    '</div><div class="cv-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
    pct +
    '"><i style="width:' +
    pct +
    '%"></i></div><ul class="cv-fx">' +
    filas +
    "</ul></div>"
  );
}
function cvPintar() {
  const list = $("couponList");
  if (!list) return;
  list.querySelectorAll("article.saved-coupon[data-coupon-id]").forEach((art) => {
    art.querySelector("[data-cv-bar]")?.remove();
    const c = db.coupons.find((x) => String(x.id) === art.dataset.couponId);
    if (!c || calcCoupon(c).status !== "pending") return;
    const html = cvBarHtml(c);
    if (html) art.querySelector(".couponhead")?.insertAdjacentHTML("afterend", html);
  });
  if (typeof mvTick === "function") mvTick();
}
if (typeof renderCoupons === "function") {
  const cvRenderOriginal = renderCoupons;
  renderCoupons = function (...a) {
    const r = cvRenderOriginal.apply(this, a);
    try {
      cvPintar();
    } catch {}
    return r;
  };
}
// mvTick escribe «🔴 63'»; si ESPN dice que terminó, se vuelve a dibujar para mostrar 🏁 y el marcador final.
setInterval(() => {
  if (document.visibilityState === "visible" && $("couponList")?.querySelector("[data-cv-bar]"))
    try {
      cvPintar();
    } catch {}
}, 60000);

// ---------- 2. Cash out sugerido ----------
const cvLeer = () => {
  try {
    const v = JSON.parse(localStorage.getItem(CV_KEY) || "null");
    return v && v.v === 1 && v.claves && typeof v.claves === "object" ? v : null;
  } catch {
    return null;
  }
};
function cvRecordar(claves) {
  const st = cvLeer() || { v: 1, claves: {} },
    now = Date.now();
  claves.forEach((k) => (st.claves[k] = st.claves[k] || now));
  for (const k of Object.keys(st.claves)) if (now - st.claves[k] > 14 * 86400000) delete st.claves[k];
  try {
    localStorage.setItem(CV_KEY, JSON.stringify(st));
  } catch {}
}
const cvClave = (c) => "cash|" + String(c.id).slice(0, 100);
// Cupones pendientes con 2+ mercados, nada perdido y 1 solo por decidir, de un partido de ayer, hoy o mañana.
function cvCandidatos() {
  const r = [];
  for (const c of db.coupons || []) {
    if (calcCoupon(c).status !== "pending") continue;
    const n = cvCuenta(c);
    if (n.total < 2 || n.faltan !== 1 || n.perdidos) continue;
    let falta = null;
    for (const f of c.fixtures || [])
      for (const m of f.markets || []) if ((m.settlement || "pending") === "pending") falta = { f, m };
    if (!falta || (typeof cpReciente === "function" && !cpReciente(falta.f))) continue;
    r.push({ c, ...falta });
  }
  return r;
}
function cvTexto(c, f, m) {
  const r = calcCoupon(c),
    gana = Number(r.gross) > 0 ? " · Si gana " + money(r.gross) : "";
  return `Falta 1 mercado: ${typeof shortMarket === "function" ? shortMarket(m, f) : m.market} (${f.home} vs ${f.away})${gana}. Revisa el cash out en tu casa.`;
}
function cvRevisar() {
  const st = cvLeer(),
    hay = cvCandidatos();
  if (!st) {
    // Primera vez: se recuerdan los que ya estaban así (sin lluvia de avisos al actualizar).
    cvRecordar([]);
    cvRecordar(hay.map((x) => cvClave(x.c)));
    return 0;
  }
  const nuevos = hay.filter((x) => !st.claves[cvClave(x.c)]);
  if (!nuevos.length) return 0;
  cvRecordar(nuevos.map((x) => cvClave(x.c)));
  const t = typeof alTipos === "function" ? alTipos() : {};
  if (t.cashout === false || typeof alAvisar !== "function") return 0;
  alAvisar(
    nuevos.slice(0, 3).map(({ c, f, m }) => ({
      tipo: "cashout",
      titulo: `💰 Cash out · Cupón ${c.name || "sin nombre"}`,
      texto: cvTexto(c, f, m),
      partido: `${f.home} vs ${f.away}`,
      clave: cvClave(c),
    })),
  );
  return nuevos.length;
}
// Lo que avisó el servidor no se repite en la app.
if (typeof alMarcarMercados === "function") {
  const cvMarcarOriginal = alMarcarMercados;
  alMarcarMercados = function (eventos) {
    const cl = (eventos || []).filter((e) => e.tipo === "cashout" && e.clave).map((e) => e.clave);
    if (cl.length) cvRecordar(cl);
    return cvMarcarOriginal(eventos);
  };
}
// Cada grupo (cupón en un partido) dice al servidor si es lo último del cupón y cuánto pagaría.
if (typeof alArmar === "function") {
  const cvArmarOriginal = alArmar;
  alArmar = function (g, open) {
    const p = cvArmarOriginal(g, open);
    for (const gr of p.grupos || []) {
      const c = (db.coupons || []).find(
        (x) =>
          gr.id.startsWith(String(x.id) + "|") && (x.fixtures || []).some((f) => cpClave(x, f) === gr.id),
      );
      if (!c) continue;
      const otros = (c.fixtures || []).filter((f) => cpClave(c, f) !== gr.id);
      const n = cvCuenta(c);
      gr.ultimo =
        n.total >= 2 && !n.perdidos && otros.every((f) => ["won", "void"].includes(fixtureStatus(f)));
      gr.cid = cvClave(c);
      const r = calcCoupon(c);
      if (Number(r.gross) > 0) gr.gana = Math.round(Number(r.gross) * 100) / 100;
    }
    return p;
  };
}
if (typeof save === "function") {
  const cvSaveOriginal = save;
  let cvPend = false;
  save = function (...a) {
    const r = cvSaveOriginal.apply(this, a);
    if (!cvPend) {
      cvPend = true;
      setTimeout(() => {
        cvPend = false;
        try {
          cvRevisar();
        } catch {}
      }, 0);
    }
    return r;
  };
}
setTimeout(() => {
  try {
    cvRevisar();
  } catch {}
}, 1500);
