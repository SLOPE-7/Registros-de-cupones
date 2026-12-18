// V112 · 📱 Widget en el iPhone (con la app gratis Scriptable) y ⚽ ventana emergente con el marcador.
// 1. Widget: en Ajustes → 🔔 Avisos, «📱 Copiar script del widget» copia un script para Scriptable con una clave
//    privada de este teléfono. El widget (pantalla de bloqueo o de inicio) lee del servidor de KAL cómo van tus
//    cupones abiertos («3/5») y tus partidos de hoy con marcador y minuto. El iPhone decide cada cuánto lo
//    actualiza (normalmente cada 5 a 15 min); los avisos siguen siendo lo inmediato. «Cambiar clave» deja sin
//    efecto el script anterior.
// 2. Para que el widget sepa tus cupones, al guardar los avisos la app manda también un resumen de los cupones
//    abiertos (nombre, mercados ganados/perdidos/por decidir). No cambia tus cupones.
// 3. Ventana emergente: si KAL está abierta cuando llega un aviso del servidor (gol, descanso, final…), sale una
//    tarjeta con los escudos y el marcador encima de la pestaña en la que estés. Se apaga con «Avisos dentro de
//    la app» en Ajustes.
"use strict";

// ---------- 1. Resumen de cupones abiertos para el servidor ----------
function wgCupones() {
  if (typeof db === "undefined" || !Array.isArray(db.coupons) || typeof cvCuenta !== "function") return [];
  const now = Date.now(),
    out = [];
  for (const c of db.coupons) {
    if (calcCoupon(c).status !== "pending") continue;
    const n = cvCuenta(c);
    if (!n.total || !n.faltan) continue;
    const fs = c.fixtures || [];
    // V112b · Solo cuentan los partidos que aún tienen mercados por decidir.
    const ks = fs
      .filter((f) => (f.markets || []).some((m) => (m.settlement || "pending") === "pending"))
      .map((f) => (typeof kickoffDate === "function" ? kickoffDate(f)?.getTime() : NaN))
      .filter(Number.isFinite);
    out.push({
      nombre: String(c.name || "Cupón").slice(0, 60),
      total: n.total,
      ganados: n.ganados,
      perdidos: n.perdidos,
      pend: fs
        .flatMap((f) =>
          (f.markets || [])
            .filter((m) => (m.settlement || "pending") === "pending")
            .map((m) => marketKey(f, m).slice(0, 160)),
        )
        .slice(0, 40),
      partidos: fs.map((f) => fixtureKey(f).slice(0, 120)).slice(0, 25),
      inicio: ks.length ? Math.min(...ks) : null,
    });
  }
  // V112b · El widget es para hoy: cupones con un partido pendiente desde hace 4 h hasta dentro de 24 h. Si hoy no
  // hay ninguno, los 3 próximos. Los viejos sin decidir o sin fecha no salen (antes aparecían «0/52»).
  const porHora = (a, b) => a.inicio - b.inicio;
  const hoy = out.filter(
    (c) => c.inicio != null && c.inicio > now - 4 * 3600000 && c.inicio < now + 86400000,
  );
  if (hoy.length) return hoy.sort(porHora).slice(0, 10);
  return out
    .filter((c) => c.inicio != null && c.inicio >= now)
    .sort(porHora)
    .slice(0, 3);
}

// ---------- 2. Script para Scriptable ----------
function wgScript(origen, clave) {
  const fecha = new Date().toLocaleDateString("es-HN");
  return `// KAL · Widget para Scriptable (generado el ${fecha}).
// Lleva tu clave privada: no lo compartas. Si se filtra, en KAL toca «Cambiar clave» y copia el script otra vez.
const URL_KAL = ${JSON.stringify(origen)};
const CLAVE = ${JSON.stringify(clave)};
const fm = FileManager.local();
const CACHE = fm.joinPath(fm.documentsDirectory(), "kal-widget.json");
const ORO = new Color("#f5c542"), GRIS = new Color("#9fb0c9"), BLANCO = Color.white();
async function datos() {
  try {
    const r = new Request(URL_KAL + "/api/widget?t=" + CLAVE + "&tz=" + -new Date().getTimezoneOffset());
    r.timeoutInterval = 15;
    const d = await r.loadJSON();
    if (d && d.ok) {
      fm.writeString(CACHE, JSON.stringify(d));
      return d;
    }
    if (d && d.error) return { error: d.error };
  } catch (e) {}
  if (fm.fileExists(CACHE)) {
    const d = JSON.parse(fm.readString(CACHE));
    d.viejo = true;
    return d;
  }
  return { error: "Sin conexión" };
}
const dos = (n) => ("0" + n).slice(-2);
const hora = (ms) => { const d = new Date(ms); return dos(d.getHours()) + ":" + dos(d.getMinutes()); };
const marcador = (p) => (p.marcador ? p.marcador[0] + "-" + p.marcador[1] : "vs");
function partido(p) {
  if (p.estado === "in") return "🔴 " + p.home + " " + marcador(p) + " " + p.away + (p.detalle ? " · " + p.detalle : "");
  if (p.estado === "post") return "🏁 " + p.home + " " + marcador(p) + " " + p.away;
  return "⏳ " + hora(p.kickoff) + " " + p.home + " vs " + p.away;
}
function cupon(c) {
  const icono = c.perdidos ? "❌" : c.faltan ? "📊" : "✅";
  return icono + " " + c.nombre + " · " + c.ganados + "/" + c.total + (c.enJuego ? " · " + c.enJuego + " en juego" : "");
}
// En la pantalla de bloqueo el iPhone pinta todo en un solo tono y los emojis salen como manchas: ahí, solo texto.
function partidoBloqueo(p) {
  if (p.estado === "in") return "● " + p.home + " " + marcador(p) + " " + p.away + (p.detalle ? " " + p.detalle : "");
  if (p.estado === "post") return "Final " + p.home + " " + marcador(p) + " " + p.away;
  return hora(p.kickoff) + " " + p.home + " vs " + p.away;
}
function cuponBloqueo(c) {
  return c.ganados + "/" + c.total + (c.perdidos ? " ✗" : c.faltan ? "" : " ✓") + " · " + c.nombre + (c.enJuego ? " · " + c.enJuego + " en juego" : "");
}
function texto(w, t, tam, color, negrita) {
  const x = w.addText(t);
  x.font = negrita ? Font.boldSystemFont(tam) : Font.systemFont(tam);
  if (color) x.textColor = color;
  x.lineLimit = 1;
  x.minimumScaleFactor = 0.7;
  return x;
}
const d = await datos();
const familia = config.widgetFamily || "medium";
const w = new ListWidget();
// Sin w.url: abrir la dirección llevaría a Safari, que no tiene tus datos (están en la app instalada).
w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
const vivos = (d.partidos || []).filter((p) => p.estado === "in");
const cupones = d.cupones || [];
if (d.error) {
  texto(w, "KAL", 13, ORO, true);
  texto(w, d.error, 11, GRIS);
} else if (familia === "accessoryInline") {
  texto(w, d.bloqueo ? d.bloqueo.inline : vivos.length ? partidoBloqueo(vivos[0]) : cupones.length ? cuponBloqueo(cupones[0]) : "KAL · sin cupones hoy", 12);
} else if (familia === "accessoryCircular") {
  const c = cupones[0];
  w.addSpacer();
  texto(w, c ? c.ganados + "/" + c.total : "KAL", 14, null, true).centerAlignText();
  texto(w, vivos.length ? "● " + vivos.length : "KAL", 10).centerAlignText();
  w.addSpacer();
} else if (familia === "accessoryRectangular") {
  // Las líneas vienen del servidor (d.bloqueo); si no, se arman aquí. La primera más grande y en negrita.
  let filas = d.bloqueo ? d.bloqueo.filas : [...vivos.slice(0, 2).map(partidoBloqueo), ...cupones.slice(0, 3).map(cuponBloqueo)];
  filas = filas.slice(0, 3);
  if (!filas.length) filas.push("KAL · sin cupones hoy");
  filas.forEach((f, i) => texto(w, f, i === 0 ? 15 : 13, null, i === 0));
} else {
  const grande = familia === "large" || familia === "extraLarge";
  const nP = familia === "small" ? 2 : grande ? 6 : 3,
    nC = familia === "small" ? 2 : grande ? 5 : 3;
  w.backgroundColor = new Color("#0b1220");
  w.setPadding(12, 14, 12, 14);
  const cab = w.addStack();
  cab.layoutHorizontally();
  const t = cab.addText("⚽ KAL");
  t.font = Font.boldSystemFont(13);
  t.textColor = ORO;
  cab.addSpacer();
  const h = cab.addText((d.viejo ? "sin conexión · " : "") + hora(d.at));
  h.font = Font.systemFont(10);
  h.textColor = GRIS;
  w.addSpacer(6);
  const ps = (d.partidos || []).slice(0, nP);
  ps.forEach((p) => texto(w, partido(p), familia === "small" ? 11 : 12, p.estado === "in" ? BLANCO : GRIS, p.estado === "in"));
  if (ps.length && cupones.length) w.addSpacer(6);
  cupones.slice(0, nC).forEach((c) => texto(w, cupon(c), familia === "small" ? 11 : 12, c.perdidos ? new Color("#ff6b6b") : c.faltan ? BLANCO : new Color("#4cd480")));
  if (!ps.length && !cupones.length) texto(w, "Sin cupones abiertos ni partidos hoy", 12, GRIS);
  w.addSpacer();
}
if (config.runsInWidget) Script.setWidget(w);
else await w.presentMedium();
Script.complete();
`;
}

let wgUltimo = "";
// La clave del widget es de este aparato (va con sus notificaciones): la del iPhone y la de la tablet son distintas.
async function wgClave(nuevo) {
  const sub = typeof pushSubscription === "function" ? await pushSubscription(false) : null;
  if (!sub || !alertCfg().enabled)
    throw Error("Primero activa las notificaciones de KAL (arriba en esta sección).");
  // Los cupones abiertos tienen que estar en el servidor antes de que el widget los pida.
  await syncAlerts(true);
  const d = await postAlerts({ accion: "widget", endpoint: sub.endpoint, nuevo: !!nuevo });
  if (!d?.token) throw Error(d?.error || "El servidor no dio la clave del widget.");
  return d.token;
}
async function wgCopiar(nuevo) {
  wgUltimo = wgScript(location.origin, await wgClave(nuevo));
  let copiado = false;
  try {
    await navigator.clipboard.writeText(wgUltimo);
    copiado = true;
  } catch {}
  return copiado;
}
// V114 · Android: app propia (carpeta android/ del repositorio, la compila GitHub) con widget y marcador fijo.
// «Conectar» le pasa la clave a la app con kal://vincular?t=… (si la app no está, Chrome abre la descarga).
const WG_ANDROID = /Android/i.test(navigator.userAgent || "");
const WG_APK = "https://github.com/SLOPE-7/Registros-de-cupones/releases/download/android/KAL-Android.apk";
let wgAppEnlace = "";
function wgEnlaceApp(token) {
  return (
    "intent://vincular?t=" +
    encodeURIComponent(token) +
    "#Intent;scheme=kal;package=com.kal.futbolpro;S.browser_fallback_url=" +
    encodeURIComponent(WG_APK) +
    ";end"
  );
}
function wgHtmlAndroid() {
  return (
    '<div class="wg-box wg-android"><b>📱 App de Android: widget y marcador fijo</b>' +
    '<p class="small muted">KAL como app, un widget con tus cupones y el marcador de tus partidos fijo en las ' +
    "notificaciones mientras se juegan (se actualiza cada 30 s).</p>" +
    '<ol class="small muted wg-pasos"><li>Toca «Descargar app» e instala <b>KAL-Android.apk</b> (Chrome te pedirá ' +
    "permitir «instalar apps desconocidas»).</li>" +
    "<li>Vuelve aquí y toca «Conectar app Android».</li>" +
    "<li>Mantén presionada la pantalla de inicio → Widgets → KAL.</li></ol>" +
    '<div class="wg-botones"><a class="btn sm" href="' +
    WG_APK +
    '" data-wg-apk>⬇️ Descargar app</a>' +
    '<button type="button" class="btn sm gold" data-wg-android>🔗 Conectar app Android</button>' +
    '<button type="button" class="btn sm" data-wg-nueva>🔑 Cambiar clave</button></div>' +
    (wgAppEnlace
      ? '<p class="small muted">Si la app no se abrió: <a href="' +
        esc(wgAppEnlace) +
        '" data-wg-abrir>toca aquí</a>.</p>'
      : "") +
    "</div>"
  );
}
function wgHtml() {
  if (WG_ANDROID) return wgHtmlAndroid();
  return (
    '<div class="wg-box"><b>📱 Widget en tu iPhone</b>' +
    '<p class="small muted">Tus cupones («3/5») y los marcadores de hoy en la pantalla de bloqueo o de inicio. ' +
    "El iPhone lo actualiza cada 5 a 15 min; para cada gol al instante están los avisos.</p>" +
    '<ol class="small muted wg-pasos"><li>Instala <b>Scriptable</b> (gratis) desde la App Store.</li>' +
    "<li>Toca «Copiar script», abre Scriptable, toca ＋ y pega.</li>" +
    "<li>Mantén presionada la pantalla de bloqueo (o de inicio) → Personalizar → agrega el widget de Scriptable y " +
    "elige el script.</li></ol>" +
    '<div class="wg-botones"><button type="button" class="btn sm gold" data-wg-copiar>📋 Copiar script</button>' +
    '<button type="button" class="btn sm" data-wg-nueva>🔑 Cambiar clave</button></div>' +
    (wgUltimo
      ? '<textarea class="input wg-script" readonly rows="4" aria-label="Script del widget">' +
        esc(wgUltimo) +
        "</textarea>"
      : "") +
    "</div>"
  );
}
if (typeof renderAlertsBox === "function") {
  const wgRenderOriginal = renderAlertsBox;
  renderAlertsBox = function () {
    wgRenderOriginal();
    const el = $("alertsBox");
    if (el && !el.querySelector(".wg-box")) el.insertAdjacentHTML("beforeend", wgHtml());
  };
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-wg-copiar],[data-wg-nueva],[data-wg-android]");
  if (!b) return;
  const nuevo = b.hasAttribute("data-wg-nueva");
  if (
    nuevo &&
    !confirm(
      WG_ANDROID
        ? "¿Cambiar la clave? La app de Android dejará de actualizarse hasta que la conectes otra vez."
        : "¿Cambiar la clave? El widget que ya tengas dejará de funcionar hasta que pegues el nuevo script.",
    )
  )
    return;
  b.disabled = true;
  try {
    if (WG_ANDROID) {
      wgAppEnlace = wgEnlaceApp(await wgClave(nuevo));
      toast("Abriendo la app de KAL para conectarla…");
      location.href = wgAppEnlace;
    } else {
      const copiado = await wgCopiar(nuevo);
      toast(
        copiado
          ? "Script copiado ✅ Pégalo en Scriptable."
          : "Listo. Mantén presionado el texto de abajo → Seleccionar todo → Copiar.",
      );
    }
  } catch (err) {
    toast(err?.message || "No se pudo preparar el widget.");
  }
  b.disabled = false;
  renderAlertsBox();
});

// ---------- 3. Ventana emergente con el marcador ----------
function wgPartidoDe(tag) {
  const id = String(tag || "").replace(/^kal-marcador-/, "");
  if (!id || id === tag || typeof db === "undefined") return null;
  for (const c of db.coupons || [])
    for (const f of c.fixtures || []) if (fixtureKey(f).slice(0, 120) === id) return f;
  return null;
}
function wgEmergenteHtml(d) {
  const f = wgPartidoDe(d.tag),
    titulo = String(d.title || ""),
    goles = [...titulo.matchAll(/(\d+)-(\d+)/g)].pop();
  if (!f || !goles) return null;
  const cabeza = titulo.match(/^[^!]*!/)?.[0] || titulo.split(f.home)[0].trim() || "Marcador";
  return (
    '<div class="wg-pop"><div class="wg-pop-t">' +
    esc(cabeza) +
    '</div><div class="wg-pop-m"><span class="wg-eq">' +
    crestHTML(f.homeCrest, f.home) +
    "<small>" +
    esc(f.home) +
    '</small></span><b class="wg-gol">' +
    goles[1] +
    " - " +
    goles[2] +
    '</b><span class="wg-eq">' +
    crestHTML(f.awayCrest, f.away) +
    "<small>" +
    esc(f.away) +
    "</small></span></div>" +
    (d.body ? '<div class="wg-pop-b">' + esc(String(d.body)).replace(/\n/g, "<br>") + "</div>" : "") +
    "</div>"
  );
}
function wgEmergente(d) {
  if (!d || typeof showLiveAlert !== "function" || alertCfg().inApp === false) return false;
  if (document.visibilityState !== "visible") return false;
  const html = wgEmergenteHtml(d);
  showLiveAlert(html || "<b>" + esc(String(d.title || "KAL")) + "</b> " + esc(String(d.body || "")), {
    title: String(d.title || ""),
  });
  if (typeof applySavedCrests === "function") {
    try {
      applySavedCrests();
    } catch {}
  }
  return true;
}
try {
  navigator.serviceWorker?.addEventListener("message", (e) => {
    if (e.data?.kal === "push") wgEmergente(e.data.data);
  });
} catch {}
