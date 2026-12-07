// V40 · 💳 Saldo de créditos de la IA (arriba en la pestaña 🤖 IA).
// Anthropic no publica el saldo, así que se calcula: el saldo que escribiste (el que ves en
// console.anthropic.com → Billing) + lo que compraste después − lo gastado desde entonces.
// - Gasto «real»: si en Cloudflare está ANTHROPIC_ADMIN_KEY, /api/creditos trae el gasto de Anthropic.
// - Gasto «estimado»: si no, se suma lo que costó cada análisis según los tokens (registro en este teléfono).
// Avisa cuando queda poco y antes de un análisis que no alcanza.
"use strict";

const CRED_KEY = "kal_creditos_v1",
  CRED_LOG = "kal_analista_gasto_log",
  CRED_BAJO = 1; // US$
let credOpen = false,
  credBusy = false;

function credState() {
  try {
    const s = JSON.parse(localStorage.getItem(CRED_KEY) || "null") || {};
    return { base: null, baseFecha: "", compras: [], real: null, ...s };
  } catch {
    return { base: null, baseFecha: "", compras: [], real: null };
  }
}
function credSave(patch) {
  const s = { ...credState(), ...patch };
  try {
    localStorage.setItem(CRED_KEY, JSON.stringify(s));
  } catch {}
  return s;
}
function credLog() {
  try {
    const l = JSON.parse(localStorage.getItem(CRED_LOG) || "[]");
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
}
// Cada análisis guarda [fecha, US$] además del total del mes.
const credRecordPrev = recordAnalystSpend;
recordAnalystSpend = function (usd) {
  credRecordPrev(usd);
  if (!(usd > 0)) return;
  try {
    localStorage.setItem(CRED_LOG, JSON.stringify([...credLog(), [Date.now(), usd]].slice(-3000)));
  } catch {}
  refreshCreditCard();
};

// { saldo, gastado, fuente: "real" | "estimado", promedio } o null si aún no escribiste tu saldo.
function creditBalance() {
  const s = credState();
  if (!(s.base >= 0) || !s.baseFecha) return null;
  const t0 = new Date(s.baseFecha).getTime(),
    log = credLog().filter(([t]) => t >= t0),
    estimado = log.reduce((a, [, u]) => a + u, 0),
    real = s.real?.desde === s.baseFecha && s.real.disponible ? s.real.usd : null,
    gastado = real ?? estimado,
    compras = s.compras.filter((c) => new Date(c.fecha).getTime() >= t0).reduce((a, c) => a + c.usd, 0),
    all = credLog(),
    // Con pocos análisis el promedio engaña (uno barato daba "≈ 92 análisis"): hasta tener 5, se asume
    // al menos US$0.20 por análisis, que es lo típico con búsquedas.
    media = all.length ? all.reduce((a, [, u]) => a + u, 0) / all.length : 0,
    promedio = all.length >= 5 ? Math.max(media, 0.02) : Math.max(media, 0.2);
  return {
    saldo: Math.round((s.base + compras - gastado) * 1000) / 1000,
    gastado,
    compras,
    fuente: real != null ? "real" : "estimado",
    promedio,
  };
}

// Gasto real desde la fecha del saldo (si el servidor tiene la clave de administrador). Cada 15 min como mucho.
async function refreshRealSpend(force = false) {
  const s = credState(),
    clave = analystState().clave;
  if (!s.baseFecha || !clave || credBusy) return;
  if (!force && s.real?.desde === s.baseFecha && Date.now() - (s.real.at || 0) < 15 * 60000) return;
  credBusy = true;
  try {
    const r = await fetch("/api/creditos?desde=" + encodeURIComponent(s.baseFecha), {
      headers: { "x-kal-clave": clave },
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok)
      credSave({
        real: { desde: s.baseFecha, at: Date.now(), disponible: !!j.disponible, usd: Number(j.usd) || 0 },
      });
    else credSave({ real: { desde: s.baseFecha, at: Date.now(), disponible: false, error: j.error || "" } });
  } catch {
    // Sin conexión: se queda con el cálculo estimado.
  } finally {
    credBusy = false;
    refreshCreditCard();
  }
}

function creditCardHtml() {
  const b = creditBalance(),
    s = credState();
  const low = b && b.saldo < CRED_BAJO,
    alcanza = b && b.promedio > 0 ? Math.max(0, Math.floor(b.saldo / b.promedio)) : 0;
  const head = b
    ? '<div class="cr-main"><span class="cr-ico">💳</span><span class="cr-txt"><small>Créditos de la IA · ' +
      (b.fuente === "real" ? "gasto real de Anthropic" : "estimado") +
      "</small><b>" +
      (b.saldo < 0 ? "−" : "") +
      "US$" +
      Math.abs(b.saldo).toFixed(2) +
      " <em>≈ L " +
      Math.round(b.saldo * HNL_POR_USD) +
      "</em></b><small>" +
      (b.saldo <= 0
        ? "Se acabaron: recarga en console.anthropic.com"
        : "Alcanza para ≈ " + alcanza + " análisis como los tuyos") +
      "</small></span></div>"
    : '<div class="cr-main"><span class="cr-ico">💳</span><span class="cr-txt"><small>Créditos de la IA</small><b class="cr-ask">¿Cuánto saldo te queda?</b><small>Escríbelo una vez y la app lo irá descontando.</small></span></div>';
  const form =
    '<div class="cr-form"' +
    (credOpen || !b ? "" : " hidden") +
    '><label class="small" for="crBase">Saldo que ves ahora en console.anthropic.com → Billing (US$)</label><div class="row"><input class="input" id="crBase" inputmode="decimal" placeholder="Ej. 3.85"><button type="button" class="btn sm gold" data-cr-base>Guardar saldo</button></div>' +
    (b
      ? '<label class="small" for="crBuy">Compré créditos (US$)</label><div class="row"><input class="input" id="crBuy" inputmode="decimal" placeholder="Ej. 10"><button type="button" class="btn sm" data-cr-buy>Agregar compra</button></div>' +
        '<p class="small muted">Desde el ' +
        esc(new Date(s.baseFecha).toLocaleDateString("es-HN", { day: "numeric", month: "short" })) +
        ": saldo inicial US$" +
        s.base.toFixed(2) +
        (b.compras ? " + compras US$" + b.compras.toFixed(2) : "") +
        " − gastado US$" +
        b.gastado.toFixed(2) +
        ".</p>" +
        (b.fuente === "estimado"
          ? '<p class="small muted">Es un cálculo con los tokens de cada análisis hecho desde este teléfono (puede variar unos centavos). Para el gasto exacto, agrega en Cloudflare el secreto ANTHROPIC_ADMIN_KEY (una clave de administrador de console.anthropic.com).' +
            (s.real?.error ? " " + esc(s.real.error) : "") +
            "</p>"
          : "")
      : "") +
    "</div>";
  return (
    '<section class="cr-card' +
    (low ? " is-low" : "") +
    '" id="iaCredit">' +
    (b
      ? '<button type="button" class="cr-head" data-cr-toggle aria-expanded="' +
        credOpen +
        '">' +
        head +
        '<span class="cr-edit">' +
        (credOpen ? "Cerrar" : "Ajustar") +
        "</span></button>"
      : '<div class="cr-head">' + head + "</div>") +
    (low && b.saldo > 0
      ? '<p class="cr-warn">⚠️ Queda poco saldo: un análisis más grande puede quedarse a medias.</p>'
      : "") +
    form +
    "</section>"
  );
}
function refreshCreditCard() {
  const el = $("iaCredit");
  if (el) el.outerHTML = creditCardHtml();
}

const credRenderPrev = renderAnalyst;
renderAnalyst = function () {
  credRenderPrev();
  $("analystView")?.insertAdjacentHTML("afterbegin", creditCardHtml());
  refreshRealSpend();
};

// Antes de analizar: si el saldo calculado no alcanza, se avisa.
const credConfirmPrev = confirmAnalysisCost;
confirmAnalysisCost = function (modo, nPartidos) {
  const b = creditBalance(),
    est = estimateAnalysisCost(modo, nPartidos);
  if (b && b.saldo < est * 1.2) {
    if (
      !confirm(
        "💳 Tu saldo de créditos " +
          (b.fuente === "real" ? "" : "estimado ") +
          "es US$" +
          b.saldo.toFixed(2) +
          " y este análisis cuesta aprox. " +
          usdTxt(est) +
          ". Puede quedarse a medias.\n\n¿Analizar de todas formas?",
      )
    )
      return false;
    return true;
  }
  return credConfirmPrev(modo, nPartidos);
};

const credNum = (id) =>
  Number(
    String($(id)?.value || "")
      .replace(",", ".")
      .replace(/[^\d.]/g, ""),
  );
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-cr-toggle]")) {
    credOpen = !credOpen;
    return refreshCreditCard();
  }
  if (e.target.closest("[data-cr-base]")) {
    const v = credNum("crBase");
    if (!(v >= 0) || $("crBase").value.trim() === "") return toast("Escribe tu saldo, por ejemplo 3.85.");
    credSave({
      base: Math.round(v * 100) / 100,
      baseFecha: new Date().toISOString(),
      compras: [],
      real: null,
    });
    credOpen = false;
    toast("💳 Saldo guardado. Desde ahora se descuenta cada análisis.");
    refreshCreditCard();
    return refreshRealSpend(true);
  }
  if (e.target.closest("[data-cr-buy]")) {
    const v = credNum("crBuy");
    if (!(v > 0)) return toast("Escribe cuánto compraste, por ejemplo 10.");
    const s = credState();
    credSave({
      compras: [...s.compras, { fecha: new Date().toISOString(), usd: Math.round(v * 100) / 100 }],
    });
    credOpen = false;
    toast("💳 Compra de US$" + v.toFixed(2) + " sumada al saldo.");
    refreshCreditCard();
  }
});
