// Arranque: se ejecuta al final, cuando ya están cargados todos los archivos.
"use strict";
protectStorage();
renderInstallHelp();
renderHomeNotices();
renderAlertsBox();
renderBudget();
checkInAppAlerts();
syncAlerts().catch(() => {});
{
  const v = new URLSearchParams(location.search).get("vista");
  if (v && VIEW_TITLES[v]) go(v);
}
$("raw").value = localStorage.getItem(DRAFT) || "";
cleanSavedPlayerNames();
// Arreglos de datos al abrir (también se corren cuando los datos llegan del almacenamiento grande).
function kalMigrate() {
  if (migrateEarlyPayout()) save();
  if (migrateInlineImages()) save();
  if (migrateProgressToStats()) save();
  if (migrateCompetitionNames()) save();
  if (unifyFixtureTimes()) save();
  if (recheckOfficialPlayers()) save();
}
if (!kalDbPending) kalMigrate();
indexSavedCrests();
autoCompact();
renderAll();
if (!importarDeFavorito()) restoreDraftState();
resumeAnalystJob();
hideSplash();
// Primero los datos del teléfono; después la nube (así nunca se mezcla ni se sube una base a medio cargar).
const kalReady = recoverFromMirror().catch(() => false);
kalReady.then(() => autoSnapshot()).catch(() => {});
setTimeout(maybeShowNews, 1200);
initCrestImageCache();
if (cloudSession) {
  kalReady
    .then(() => cloudPull())
    .then(() => cloudMsg("Cuenta sincronizada: " + (cloudSession.user.email || "")))
    .catch((e) => cloudMsg("No se pudo sincronizar: " + e.message));
  setInterval(() => cloudPull().catch(() => {}), 60000);
}

// V139 · Avisa al service worker que KAL arrancó bien (si no llega este aviso dos veces, sale la pantalla de rescate).
{
  const listo = () => navigator.serviceWorker?.controller?.postMessage({ kal: "listo" });
  setTimeout(listo, 8000);
  addEventListener("pagehide", listo);
  document.addEventListener("visibilitychange", () => document.hidden && listo());
}
