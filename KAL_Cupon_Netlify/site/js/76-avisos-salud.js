// V109 · 🩺 Avisos que no llegaban: la app comprueba que el servidor tiene registrado este teléfono y lo arregla sola.
// - Si Apple invalida la suscripción (pasa al reinstalar, tras mucho tiempo o por cambios de iOS), el servidor la
//   borraba y la app seguía creyendo que estaba activa: no llegaba ningún aviso más. Ahora el servidor recuerda
//   que murió («muerto») y la app crea una suscripción nueva y vuelve a mandar tus partidos.
// - Si el servidor no tiene el teléfono, se vuelve a registrar.
// - En Ajustes → 🔔 Avisos, «🩺 Revisar avisos» dice si el servidor está revisando (última vuelta), cuántos partidos
//   tiene de este teléfono y cuál fue el último aviso enviado y si el teléfono lo aceptó.
// Se revisa al abrir KAL y al volver a ella (como mucho cada 10 minutos). Sin conexión no hace nada.
"use strict";

let alSaludUltima = null,
  alSaludAt = 0;
const alHace = (at) => {
  const m = Math.max(0, Math.round((Date.now() - at) / 60000));
  return m < 1 ? "hace menos de 1 min" : m < 60 ? "hace " + m + " min" : "hace " + Math.round(m / 60) + " h";
};
async function alSalud() {
  if (
    typeof alertCfg !== "function" ||
    !alertCfg().enabled ||
    typeof pushSupported !== "function" ||
    !pushSupported() ||
    Notification.permission !== "granted" ||
    !navigator.onLine
  )
    return { omitido: true };
  let sub = await pushSubscription(false),
    reparado = "";
  if (!sub) {
    writeLS("kal_alerts_hash", "");
    await syncAlerts(true);
    sub = await pushSubscription(false);
    reparado = "nueva";
  }
  if (!sub) return { omitido: true };
  let d = await postAlerts({ accion: "estado", endpoint: sub.endpoint });
  if (d?.estado !== true) return { desconocido: true };
  if (d.muerto) {
    // Apple ya no acepta esta suscripción: se cambia por una nueva y se mandan otra vez tus partidos.
    try {
      await sub.unsubscribe();
    } catch {}
    writeLS("kal_alerts_hash", "");
    await syncAlerts(true);
    reparado = "nueva";
  } else if (!d.registrado) {
    writeLS("kal_alerts_hash", "");
    await syncAlerts(true);
    reparado = reparado || "registro";
  }
  if (reparado) {
    const s2 = await pushSubscription(false);
    if (s2) d = await postAlerts({ accion: "estado", endpoint: s2.endpoint }).catch(() => d);
  }
  alSaludUltima = { ...d, reparado, at: Date.now() };
  alSaludAt = Date.now();
  return alSaludUltima;
}
function alSaludTexto(r) {
  if (!r || r.omitido)
    return "Activa las notificaciones del teléfono para que el servidor te avise con KAL cerrada.";
  if (r.desconocido || r.error)
    return "No se pudo leer el estado del servidor. Prueba de nuevo con conexión.";
  const l = [];
  if (r.reparado === "nueva")
    l.push(
      "🔧 Tu iPhone había dejado de aceptar avisos: se creó una suscripción nueva y se mandaron tus partidos.",
    );
  else if (r.reparado === "registro") l.push("🔧 El servidor no tenía tu teléfono: se volvió a registrar.");
  l.push(
    r.registrado
      ? `✅ Teléfono registrado con ${r.partidos} partido(s)${r.enVivo ? ` · ${r.enVivo} en juego ahora` : ""}${r.vivoActivo ? "" : " · avisos en vivo apagados"}.`
      : "❌ El servidor no tiene tu teléfono.",
  );
  if (r.vuelta?.at) {
    const min = (Date.now() - r.vuelta.at) / 60000;
    l.push(
      min > 6
        ? `⚠️ La revisión automática no corre desde ${alHace(r.vuelta.at)}: con KAL cerrada no salen avisos.`
        : `🔄 El servidor revisó ${alHace(r.vuelta.at)}.`,
    );
  } else l.push("⏳ El servidor aún no registró ninguna vuelta de revisión (empieza en un minuto).");
  if (r.ultimoEnvio?.at)
    l.push(
      `📨 Último aviso: «${r.ultimoEnvio.titulo}» ${alHace(r.ultimoEnvio.at)} · ${r.ultimoEnvio.r === "ok" ? "el teléfono lo aceptó" : "Apple lo rechazó"}.`,
    );
  return l.join("\n");
}
function alSaludHtml() {
  return (
    '<div class="al-salud"><button type="button" class="btn sm" data-al-salud>🩺 Revisar avisos</button>' +
    '<p class="small muted al-salud-out" style="white-space:pre-line">' +
    esc(
      alSaludUltima
        ? alSaludTexto(alSaludUltima)
        : "Comprueba que el servidor tiene tu teléfono y está revisando.",
    ) +
    "</p></div>"
  );
}
if (typeof renderAlertsBox === "function") {
  const alSaludRenderOriginal = renderAlertsBox;
  renderAlertsBox = function () {
    alSaludRenderOriginal();
    const el = $("alertsBox");
    if (el && !el.querySelector(".al-salud")) el.insertAdjacentHTML("afterbegin", alSaludHtml());
  };
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-al-salud]");
  if (!b) return;
  b.disabled = true;
  b.textContent = "Revisando…";
  let r;
  try {
    r = await alSalud();
  } catch (err) {
    r = { error: err?.message || "error" };
  }
  alSaludUltima = r;
  renderAlertsBox();
});
// Automático: al abrir y al volver a KAL (máximo cada 10 min).
const alSaludAuto = () => {
  if (navigator.webdriver || document.visibilityState !== "visible" || Date.now() - alSaludAt < 10 * 60000)
    return;
  alSaludAt = Date.now();
  alSalud().catch(() => {});
};
setTimeout(alSaludAuto, 5000);
document.addEventListener("visibilitychange", alSaludAuto);
