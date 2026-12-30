// Copias de seguridad automáticas y "Novedades" (V16).
// - Espejo: cada vez que se guarda, una copia de los datos va también a IndexedDB (mucho más espacio que el
//   almacenamiento normal). Si el almacenamiento normal se pierde o se queda atrás, al abrir se recupera solo.
// - Copias automáticas: una por semana (y antes de importar, borrar o restaurar). Se guardan las 6 últimas y se
//   pueden restaurar o descargar desde Ajustes.
// - Novedades: al abrir una versión nueva se muestra qué cambió (también desde Ajustes).
"use strict";

const BACKUP_DB = "kal-copias",
  BACKUP_STORE = "kv",
  MAX_SNAPSHOTS = 6;
function backupDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(BACKUP_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(BACKUP_STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet(key) {
  const d = await backupDb();
  return new Promise((res, rej) => {
    const q = d.transaction(BACKUP_STORE).objectStore(BACKUP_STORE).get(key);
    q.onsuccess = () => res(q.result ?? null);
    q.onerror = () => rej(q.error);
  });
}
async function idbSet(key, value) {
  const d = await backupDb();
  return new Promise((res, rej) => {
    const t = d.transaction(BACKUP_STORE, "readwrite");
    t.objectStore(BACKUP_STORE).put(value, key);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}

function backupPayload() {
  return {
    version: 3,
    exportedAt: new Date().toISOString(),
    db,
    logos: {
      dir: readCrestDirectory(),
      hidden: JSON.parse(localStorage.getItem(LOGO_HIDDEN) || "[]"),
      trash: readLogoTrash(),
      images: localImages(),
    },
  };
}

// ---------- Espejo ----------
let mirrorTimer = null;
function queueMirror() {
  clearTimeout(mirrorTimer);
  mirrorTimer = setTimeout(() => mirrorNow().catch(() => {}), 1200);
}
async function mirrorNow() {
  if (kalDbPending) return;
  await idbSet("espejo", { savedAt: db.savedAt || new Date().toISOString(), data: JSON.stringify(db) });
}
function normalizedDb(d) {
  return {
    ...d,
    coupons: Array.isArray(d.coupons) ? d.coupons : [],
    houses: Array.isArray(d.houses) ? d.houses : [],
    transactions: Array.isArray(d.transactions) ? d.transactions : [],
    resultHistory: Array.isArray(d.resultHistory) ? d.resultHistory : [],
    actionHistory: Array.isArray(d.actionHistory) ? d.actionHistory : [],
    deleted: d.deleted && typeof d.deleted === "object" ? d.deleted : {},
    settings: d.settings && typeof d.settings === "object" ? d.settings : {},
    progress: d.progress && typeof d.progress === "object" ? d.progress : {},
    stats: d.stats && typeof d.stats === "object" ? d.stats : {},
  };
}
// Al abrir: si el espejo es más nuevo que lo guardado (o no hay nada guardado), se recupera.
async function recoverFromMirror(intento = 0) {
  let m;
  try {
    m = await idbGet("espejo");
  } catch {
    // Con los datos en el almacenamiento grande no se sigue sin ellos: se reintenta.
    if (kalDbPending && intento < 5) {
      await new Promise((r) => setTimeout(r, 1500));
      return recoverFromMirror(intento + 1);
    }
    return false;
  }
  if (kalDbPending && m?.data) {
    try {
      db = normalizedDb(JSON.parse(m.data));
      db.coupons = sanitizeCoupons(db.coupons);
      kalDbPending = false;
      if (typeof kalMigrate === "function") kalMigrate();
      renderAll();
      return true;
    } catch {}
  }
  if (!m?.data) {
    // Sin copia y sin nube no hay de dónde cargar: se deja guardar de nuevo. Con nube, la sincronización los trae.
    if (kalDbPending && !cloudSession) kalDbPending = false;
    if (db.coupons.length) queueMirror();
    return false;
  }
  // Se compara con lo que había guardado al abrir: el arranque puede haber guardado después (migraciones).
  const local = kalLoadedState.found;
  const localAt = Date.parse(kalLoadedState.savedAt || "") || 0,
    mirrorAt = Date.parse(m.savedAt || "") || 0;
  if (local && mirrorAt <= localAt + 1000) return false;
  let d;
  try {
    d = normalizedDb(JSON.parse(m.data));
  } catch {
    return false;
  }
  if (!d.coupons.length && db.coupons.length) return false;
  db = d;
  try {
    writeDbLocal(true);
  } catch {}
  renderAll();
  toast("Recuperé tus datos de la copia interna del teléfono.");
  return true;
}

// ---------- Copias automáticas ----------
async function snapshots() {
  try {
    return (await idbGet("copias")) || [];
  } catch {
    return [];
  }
}
async function snapshotNow(motivo = "Copia manual") {
  if (!db.coupons.length && !db.houses.length) return null;
  // Los datos se copian ya, antes de cualquier espera (quien llama puede reemplazarlos justo después).
  const snap = {
    id: uid(),
    at: new Date().toISOString(),
    motivo,
    cupones: db.coupons.length,
    data: JSON.stringify(backupPayload()),
  };
  const list = await snapshots();
  list.unshift(snap);
  try {
    await idbSet("copias", list.slice(0, MAX_SNAPSHOTS));
  } catch {
    return null;
  }
  return snap;
}
async function autoSnapshot() {
  const list = await snapshots();
  const lastWeekly = list.find((s) => s.motivo === "Copia semanal");
  if (!lastWeekly || Date.now() - Date.parse(lastWeekly.at) > 7 * 86400000)
    await snapshotNow("Copia semanal");
}
async function restoreSnapshot(id) {
  const snap = (await snapshots()).find((s) => s.id === id);
  if (!snap) return toast("No encontré esa copia.");
  if (
    !confirm(
      "¿Restaurar la copia del " +
        new Date(snap.at).toLocaleString("es-HN") +
        " (" +
        snap.cupones +
        " cupones)? Antes se guardará una copia de lo que tienes ahora.",
    )
  )
    return;
  await snapshotNow("Antes de restaurar");
  const obj = JSON.parse(snap.data);
  db = normalizedDb(obj.db || obj);
  db.deleted = {};
  if (obj.logos) mergeLogoStores(obj.logos);
  indexSavedCrests();
  // Que quepa en el teléfono (imágenes a 112 px, ESPN recortado) antes de guardar.
  if (typeof freeSpaceNow === "function") await freeSpaceNow().catch(() => null);
  save();
  renderAll();
  // La nube se reemplaza YA con lo restaurado: si no, sus marcas de «borrado» volverían a quitar los cupones.
  let nube = "";
  if (cloudSession)
    try {
      clearTimeout(cloudSyncTimer);
      await cloudPush();
      nube = " y en la nube";
    } catch {
      nube = " (la nube se actualizará al sincronizar)";
    }
  toast("Copia restaurada: " + db.coupons.length + " cupones en este teléfono" + nube + ".");
}
// Comparte el archivo (Guardar en Archivos → OneDrive, iCloud…) o, si el navegador no puede, lo descarga.
function shareBackupFile(name, text) {
  try {
    const file = new File([text], name, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] }))
      return navigator.share({ files: [file], title: "Respaldo KAL" }).catch((e) => {
        if (e?.name !== "AbortError") download(name, text);
      });
  } catch {}
  download(name, text);
}
async function downloadSnapshot(id) {
  const snap = (await snapshots()).find((s) => s.id === id);
  if (snap) shareBackupFile("KAL-copia-" + snap.at.slice(0, 10) + ".json", snap.data);
}
document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-backup-share]")) return;
  shareBackupFile("KAL-respaldo-" + localISODate() + ".json", JSON.stringify(backupPayload()));
});
async function renderSnapshotBox() {
  const el = $("snapshotBox");
  if (!el) return;
  const list = await snapshots();
  el.innerHTML =
    '<p class="small muted">Una copia por semana, y otra antes de importar, borrar o restaurar. Se guardan las ' +
    MAX_SNAPSHOTS +
    " últimas en este teléfono.</p>" +
    (list.length
      ? '<div class="snap-list">' +
        list
          .map(
            (s) =>
              '<div class="snap-row"><div><b>' +
              esc(
                new Date(s.at).toLocaleDateString("es-HN", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                }),
              ) +
              "</b><small>" +
              esc(s.motivo) +
              " · " +
              s.cupones +
              " cupones · " +
              fmtSize(s.data.length * 2) +
              '</small></div><button type="button" class="btn sm" data-snap-download="' +
              esc(s.id) +
              '" aria-label="Descargar esta copia">⬇</button><button type="button" class="btn sm" data-snap-restore="' +
              esc(s.id) +
              '">Restaurar</button></div>',
          )
          .join("") +
        "</div>"
      : '<div class="empty small">Aún no hay copias.</div>') +
    '<button type="button" class="btn" data-snap-now>🛟 Crear copia ahora</button>' +
    '<button type="button" class="btn" data-backup-share>📤 Guardar respaldo en OneDrive / Archivos</button>' +
    '<p class="small muted">En el menú de compartir elige «Guardar en Archivos» y luego la carpeta de OneDrive (o iCloud). Para volver a cargarlo: Ajustes → Importar respaldo.</p>';
}

// ---------- Novedades ----------
const APP_VERSION = "140";
const NOVEDADES = [
  {
    v: "140",
    titulo: "📷 Fotos de jugadores",
    items: [
      "La foto se guarda en el jugador que tocaste, aunque elijas a uno con otro nombre; ya no se juntan dos fichas.",
      "«Quitar foto» deshace una ficha que había juntado a dos jugadores.",
      "Puedes buscar en la lista por el nombre que salía en el cupón.",
    ],
  },
  {
    v: "139",
    titulo: "🛟 Pantalla de rescate",
    items: [
      "Si KAL no logra abrir dos veces seguidas, sale una pantalla ligera para guardar tu respaldo.",
      "No borra ni cambia nada.",
    ],
  },
  {
    v: "138",
    titulo: "⚡ Arranque mucho más corto",
    items: [
      "La app guarda todo en un solo archivo: antes eran más de 100 y el iPhone se quedaba en blanco.",
      "Ya no recomprime tus datos justo al abrir.",
    ],
  },
  {
    v: "137",
    titulo: "⚡ Abre sin pantalla blanca",
    items: [
      "La app abre con la copia guardada en el teléfono, sin esperar a internet.",
      "Mientras carga se ve oscura con «Cargando», no en blanco.",
    ],
  },
  {
    v: "136",
    titulo: "✋ Márcalos tú cuando no se leen solos",
    items: [
      "Si el partido terminó (o pasó el primer tiempo) y el mercado sigue pendiente, aparecen ✓ Ganado, ✕ Perdido y ＝ Nulo.",
      "Pide confirmación y se puede deshacer en «Apostado».",
      "Los nombres largos ya no se cortan en la cabecera.",
    ],
  },
  {
    v: "135",
    titulo: "⏱️ El primer tiempo se marca solo",
    items: [
      "1ª mitad (doble oportunidad, 1x2, ambos marcan…): se marca con el marcador del descanso que da ESPN.",
      "Al tocar «Final» ya no te pregunta por esos.",
      "Arreglado: «Final» repetido y el nombre del torneo encimado en la cabecera.",
    ],
  },
  {
    v: "134",
    titulo: "🏟️ Ahora sí, como tus imágenes",
    items: [
      "Ficha rehecha medida por medida: cabecera de estadio, 4 pestañas y menú ⋮ con todas las demás.",
      "Mercados con filas Más/Menos y 1·X·2, y marcador resumido (tócalo para anotar).",
      "Alineaciones con sub-pestañas; partido terminado con marcador grande y «Final».",
      "Agenda y «Cargar cupón» con el diseño de tus capturas.",
    ],
  },
  {
    v: "133",
    titulo: "🏟️ Pantallas nuevas según tu diseño",
    items: [
      "Ficha: barra «KAL FÚTBOL PRO» con campana, escudos grandes y barra «Agregar mercado / Ver análisis».",
      "Resumen como tablero; lo demás queda en «Más detalles».",
      "Alineaciones con las dos canchas lado a lado.",
      "Agenda con tarjetas nuevas y marcador al centro; «Cargar cupón» con pasos numerados.",
    ],
  },
  {
    v: "132",
    titulo: "🎨 Rediseño de la ficha y la Agenda",
    items: [
      "Cabecera de estadio, pestañas con icono arriba, estadísticas en recuadros, minuto a minuto como línea de tiempo y tarjetas con borde de luz.",
      "Resumen en dos columnas; el segundo modelo queda plegado en «Otro cálculo».",
      "Arreglos: texto pegado al borde en Resumen, «N mercados» encimado en la Agenda y la probabilidad de los mercados combinados.",
    ],
  },
  {
    v: "131",
    titulo: "🔀 Mercados combinados",
    items: [
      "KAL ya liquida solo: «Ambos marcan o Total», «Equipo o ambos marcan», «Doble oportunidad y total», «1x2 y total», «Portería a cero» y «Multigoles».",
      "Arreglo: «Brighton o ambos marcan» se leía como solo «ambos marcan».",
    ],
  },
  {
    v: "130",
    titulo: "🛡️ Ante la duda, no se da por perdido",
    items: [
      "Arreglo: Nicolas Jackson (incl. suplente) llegó como perdido porque el partido estaba guardado con el formato anterior. Ahora un cambio solo pierde el mercado cuando está confirmado que es «solo él».",
      "Abre la app para que tus partidos se actualicen y vuelva a «pendiente» lo marcado por error.",
    ],
  },
  {
    v: "129",
    titulo: "🔁 «Remates y suplente»: el cambio ya no lo pierde",
    items: [
      "Arreglo: Cucho Hernández «y suplente» salió como perdido al ser sustituido. Ahora un cambio NO lo pierde y los remates del que entra suman.",
      "Se pierde solo así: expulsión (con o sin suplente), o cambio cuando la apuesta es solo de él, y sin haber hecho los remates. Aplica a remates y remates a puerta.",
      "Lo que se marcó perdido por error vuelve solo a «pendiente» al abrir la app.",
      "El mismo mercado en dos cupones avisa una sola vez.",
    ],
  },
  {
    v: "128",
    titulo: "🟥 Jugador expulsado o sustituido = mercado perdido",
    items: [
      "Si al jugador de tu mercado de remates (o a puerta, goles, faltas…) lo expulsan o lo sustituyen sin haber llegado a la línea, ese mercado se marca perdido y el cupón también: «❌ Línea perdida · expulsado en el 40' con 1 remate» y «Cupón X Perdido ❌».",
      "Si ya había hecho los remates, no se toca. Con «Incl. suplente» un cambio no lo pierde (cuenta el que entra).",
      "Se esperan 3 minutos tras la salida para que ESPN cuente lo último. Tampoco llega «🎯 Falta 1» de un jugador que ya salió.",
    ],
  },
  {
    v: "127",
    titulo: "🔎 Google para escudos, ligas y copas",
    items: [
      "Como en los jugadores: cada club tiene «🔎 Google» (busca «<club> escudo») y cada liga o copa también (busca su logo).",
      "Abre Google Imágenes con el nombre ya escrito: guardas la imagen en Fotos y la subes con «📷 Subir imagen».",
      "También aparece cuando la búsqueda automática no encuentra nada (p. ej. «Castanet US»).",
    ],
  },
  {
    v: "126",
    titulo: "🛠️ El aviso del final ya cuenta la doble oportunidad",
    items: [
      "Arreglo: en Trabzonspor vs Kocaelispor el aviso dijo «Completo ✅» aunque la doble oportunidad «1 o empate» se perdió. El servidor no revisaba los mercados de resultado.",
      "Ahora 1X2, doble oportunidad, ambos marcan, apuesta sin empate y hándicap se revisan con el marcador final: «Incompleto ❌» y «Cupón X Perdido ❌» cuando toca.",
      "Si algún mercado del partido no se puede revisar desde el servidor (p. ej. de una mitad), dice «Por confirmar ⏳» en vez de «Completo».",
    ],
  },
  {
    v: "125",
    titulo: "🏁 Nuevo aviso al terminar el partido",
    items: [
      "En vez de «📋 Resultado oficial», ahora llega con los rivales y cómo quedó tu cupón: «RIY 0-4 HIL · Completo ✅ · Pendiente 2 partidos» o «Incompleto ❌ · 1 partido perdido».",
      "Si el partido está en dos cupones, una línea por cupón. Si ESPN no trae el dato (p. ej. tarjetas), dice «Por confirmar ⏳» (no se inventa).",
      "Ya no llega aparte «🏆 Partido finalizado»: este aviso lo reemplaza.",
    ],
  },
  {
    v: "124",
    titulo: "✂️ Avisos más cortos y claros",
    items: [
      "Siglas también en los avisos de la app: «Cash Out · Si gana L 131.40 · NAS vs KHO», «Mercados cumplidos · USG vs BRU · Cupón X ✅».",
      "Mercados con nombre corto: «Córners Más de 5.5» en vez de «Total Tiros De Esquina Más de 5.5»; «Goles Más de 1.5».",
      "«Toni Martinez: Más de 1.5 · Cumplida (2 remates)» (sin dos «:» seguidos).",
      "Si sale un jugador cuyo mercado ya ganaste, ya no llega el aviso de cambio. Atlético Madrid = ATM.",
    ],
  },
  {
    v: "123",
    titulo: "🔔 Avisos sin repetir",
    items: [
      "Arreglo: el gol, la línea ganada y «Mercados cumplidos» a veces llegaban dos veces. Ahora cada aviso se manda una sola vez, aunque la app guarde justo en ese momento.",
      "«Cupón Cupón 20/12/2026» → «Cupón 20/12/2026»: si el nombre ya dice «Cupón», no se repite.",
    ],
  },
  {
    v: "122",
    titulo: "🔁 Segunda fuente de resultados: TheSportsDB",
    items: [
      "Si ESPN no tiene el partido (por ejemplo, la liga suiza: Vaduz vs Lugano), la app busca el marcador final en TheSportsDB, gratis.",
      "Esa fuente trae solo el marcador: cierra mercados de goles y resultado. Córners, tarjetas, remates y jugadores siguen siendo a mano (no se inventa nada).",
    ],
  },
  {
    v: "121",
    titulo: "🎟️ La tarjeta de cupón ganado o perdido ya se ve",
    items: [
      "Arreglo: al cerrar un cupón desde la ficha del partido (por ejemplo, anotando el marcador a mano), la tarjeta «Cupón X Ganado ✅» salía detrás de la ficha y no se veía. Ahora sale encima, con el confeti.",
      "La tarjeta se queda siempre hasta que tocas «Aceptar» o «Revisar».",
    ],
  },
  {
    v: "120",
    titulo: "🔔 Avisos rediseñados a tu gusto",
    items: [
      "Todos los avisos más cortos y con siglas: «⏰ BRE vs NEW · 30 min» (liga, en cuántos cupones y cuántos mercados), «⚽ ¡Gol de Liverpool! 1-0 · 12' Barcola · LIV 1-0 TOT», «☕ Descanso», «📋 Resultado oficial · LIV 1-2 TOT · 2 ✅ · 0 ❌».",
      "Alineaciones en un solo aviso: «👥 Onces · LIV vs TOT» con cada jugador tuyo: «A. Isak ✅ titular · N. Paz 🪑 banco · J. Pérez ❓ no aparece».",
      "«Empezó» llega una sola vez: «▶️ LIV vs TOT · Ya está en juego · 5 mercados activos».",
      "«🎯 Falta 1 · Más de 1.5 goles», «✅ Línea ganada» / «❌ Línea perdida» con el número, «🟥 Roja · Romero (TOT)» con el nombre, «📉 Va en contra · Gana Liverpool».",
      "El gol siempre llega antes que el «Falta 1», la línea o el cash out que provocó.",
      "Nuevo «Cupón X Perdido ❌ · 📉 Pérdida neta» y «Cupón X Ganado ✅ · 🪙 Ganancia neta» (también con KAL cerrada).",
      "Al entrar a la app, la tarjeta de cupón ganado o perdido ya no se cierra sola: «Aceptar» la quita y «Revisar» te lleva al cupón (si se perdió, al partido con el mercado que falló).",
    ],
  },
  {
    v: "119",
    titulo: "⚽ Aviso de gol más claro",
    items: [
      "Arreglo: el aviso del gol a veces decía el marcador de antes (Brentford anotó y salía «Brentford 0-…»). Ahora siempre va al día.",
      "El aviso queda así: «⚽ ¡GOL de Brentford! 1-0», luego «4' Anotó Dango Ouattara», el marcador y, aparte, «📋 Tus mercados: …». Ya no parece que el gol era de tu mercado.",
      "«🔥 A punto» y el resumen de tus mercados cuentan una vez el mismo mercado aunque esté en varios cupones.",
    ],
  },
  {
    v: "118",
    titulo: "🎯 Tus jugadores en la alineación",
    items: [
      "Nuevo bloque «🎯 Tus jugadores» arriba de la cancha: cada jugador de tus mercados con su estado (posible titular, fuera del posible once, titular, en el banco, entró o no aparece) y si tu mercado incluye al suplente. Tócalo para ver su ficha.",
      "🪑 Suplentes con foto y dorsal, también en las posibles: los que más jugaron en sus últimos 3 partidos sin entrar al once («Tit 1/3 · Entró 2»).",
      "Reconoce los nombres distintos de la casa: «Eli Kroupi Jr» = Junior Kroupi, «Nicolas Paz Martinez» = Nico Paz, «Anastasios Douvikas» = Tasos Douvikas.",
      "Encuentra el partido aunque un equipo venga mal escrito («Chateubriant»). La lista de partidos usados queda plegada.",
    ],
  },
  {
    v: "117",
    titulo: "👕 Posibles alineaciones mejor dibujadas",
    items: [
      "Revisé las alineaciones de 52 partidos reales (Premier, LaLiga, Serie A, Bundesliga, Ligue 1, Liga MX y más) contra ESPN.",
      "Arreglo: en la posible, a veces un defensa salía dibujado de extremo o los centrales cambiaban de lado. Ahora cada jugador va al puesto que jugó en sus últimos partidos y solo entra al once si tiene un puesto compatible.",
      "Las confirmadas ya coincidían 100 % con ESPN (titulares, dorsales, posiciones y formación).",
    ],
  },
  {
    v: "116",
    titulo: "👕 Ficha del jugador desde la alineación",
    items: [
      "Toca cualquier jugador de la cancha (o del banco) y se abre su ficha: dorsal, posición y si es titular.",
      "📡 Sus últimos 3 partidos según ESPN: si fue titular, suplente o no jugó, con remates, a puerta, goles y tarjetas (paradas en los porteros).",
      "Debajo, cuántas veces pasó cada línea (+0.5, +1.5…) en los partidos que jugó; tu línea va resaltada. En vivo y al final, también sus números de este partido.",
      "📷 en cada jugador para poner tu propia foto; la que guardes manda sobre la de ESPN.",
    ],
  },
  {
    v: "115",
    titulo: "👕 Alineaciones en cada partido",
    items: [
      "Nueva pestaña «👕 Alineaciones» en la ficha del partido: los dos onces en la cancha, con su formación.",
      "🔮 Posibles: antes de que salgan, KAL arma el once más repetido de los últimos 3 partidos de cada equipo. El número («3/3») es cuántas veces fue titular; la 🟥 avisa si lo expulsaron en su último partido.",
      "✅ Confirmadas: cuando ESPN las publica (≈1 h antes) cambian solas. En vivo y al final marcan goles ⚽, tarjetas y cambios con su minuto, más los suplentes.",
      "Tus jugadores (los de tus mercados) salen con aro dorado 🎯. Se guarda para verla sin conexión.",
      "Arreglo: un gol de penal ya no aparece como tarjeta roja en el minuto a minuto.",
    ],
  },
  {
    v: "114",
    titulo: "🤖 KAL para Android",
    items: [
      "En la tablet: Ajustes → 🔔 Avisos → «⬇️ Descargar app». Es KAL como app, con tus mismos datos y avisos.",
      "Widget en la pantalla de inicio con tus cupones y los partidos de hoy (mantén presionada la pantalla → Widgets → KAL).",
      "Marcador fijo en las notificaciones mientras se juegan tus partidos, actualizado cada 30 s; se quita solo al terminar.",
      "Después de instalarla toca «🔗 Conectar app Android» una vez para darle la clave de tu widget.",
    ],
  },
  {
    v: "113",
    titulo: "🔄 iPhone y tablet sincronizados",
    items: [
      "Ajustes → 🔄 Sincronizar: crea un código en un dispositivo y escríbelo en el otro. Tus cupones, casas, movimientos y escudos quedan iguales en los dos y se ponen al día solos.",
      "Tus datos se cifran en el dispositivo antes de subir: el servidor de KAL no puede leerlos. No compartas el código.",
      "Si los dos tienen cupones distintos, quedan todos en los dos; lo editado más recientemente gana y lo borrado se borra en ambos.",
      "Avisos y marcador más rápidos: el servidor ve los goles en unos 15–30 s y la app refresca el marcador cada 45 s.",
    ],
  },
  {
    v: "112",
    titulo: "📱 Widget y avisos más rápidos",
    items: [
      "Widget para la pantalla de bloqueo o de inicio con la app gratis Scriptable: cómo van tus cupones («3/5») y los marcadores de hoy. Ajustes → 🔔 Avisos → «📋 Copiar script». El iPhone lo actualiza cada 5 a 15 min.",
      "Si KAL está abierta cuando llega un gol de tus partidos, sale una tarjeta con los escudos y el marcador.",
      "Con el plan de Cloudflare activado, el servidor revisa tus partidos en vivo cada 15 segundos (antes cada minuto): los avisos llegan mucho antes.",
    ],
  },
  {
    v: "111",
    titulo: "⚽ Equipos femeninos",
    items: [
      "«Barcelona (F)», «Chelsea (F)», «Bayern Munich (F)»… ya muestran el escudo y el país del club (antes salían sin escudo y «País no especificado»). Si le pones uno propio, ese manda.",
      "Marcador en vivo y avisos para partidos femeninos: ESPN ahora encuentra «Olympique Lyon (F)» (OL Lyonnes), «Oud-Heuverlee Leuven (F)» (OH Leuven) y «Austria Viena (F)».",
    ],
  },
  {
    v: "110",
    titulo: "🏆 Cuál ganaste y el bank al día",
    items: [
      "Aviso «🏆 ¡Cupón ganado!» con el nombre, lo que cobras, en qué casa y si ya sumó al bank. Con KAL cerrada también llega cuando el último partido del cupón completa sus mercados.",
      "En cada cupón ganado, nulo o cobrado: «💰 Sumó +L … a tu casa», «🎯 dentro de tu ajuste» o «⚠️ No sumó al bank» con el botón para sumarlo.",
      "Casas → «🧾 Tus ganados (30 días)»: todos tus ganados con su estado y «Sumar todos». Respeta tu ajuste al saldo real: lo de antes no se suma otra vez y, si apostaste antes y ganaste después, solo suma el cobro.",
      "En cada gol: cómo van tus mercados de ese partido (✅ cumplidos · en juego).",
      "El servidor ya no gasta turnos en partidos terminados: los que se juegan se revisan más seguido.",
    ],
  },
  {
    v: "109",
    titulo: "🩺 Avisos que no llegaban",
    items: [
      "Si tu iPhone deja de aceptar las notificaciones de KAL (Apple invalida la suscripción a veces), la app ahora lo detecta al abrirla, crea una nueva y vuelve a mandar tus partidos al servidor. Antes se quedaba sin avisos sin decirte nada.",
      "Ajustes → 🔔 Avisos → «🩺 Revisar avisos»: te dice si el servidor está revisando, cuántos partidos tiene de tu teléfono y cuál fue el último aviso enviado.",
      "Con muchos partidos a la vez, el servidor ya no se corta por el límite del plan gratis: revisa hasta 4 por minuto, por turnos.",
    ],
  },
  {
    v: "108",
    titulo: "📊 Cupón en vivo y 💰 cash out sugerido",
    items: [
      "En Cupones, cada cupón pendiente muestra «Van 3 de 5 ✅» con una barra de avance y cómo va cada partido: 🔴 minuto y marcador, 🏁 final, ⏳ hora de inicio, ✅ ❌ 🟰.",
      "Aviso «💰 Cash out»: cuando a un cupón solo le queda 1 mercado y no has perdido nada, te avisa una vez con lo que pagaría. Llega aunque KAL esté cerrada si ese partido se está jugando.",
      "La app abre sin la animación de entrada (se trababa): entras directo en cuanto tus datos están listos.",
      "Arreglo: en Escudos y fotos ya no aparecen jugadores como «sustituto anotará Kylian Mbappe».",
    ],
  },
  {
    v: "107",
    titulo: "⚽ Marcador en vivo en la pantalla de bloqueo",
    items: [
      "Notificaciones de tus partidos: empezó, cada gol (minuto, autor, penal o en propia, ⭐ si es tu jugador), descanso y final con cuántos de tus mercados se cumplieron.",
      "Es una sola notificación por partido que se va actualizando: en la pantalla de bloqueo ves el marcador del momento.",
      "El servidor revisa cada minuto (antes cada 5): los goles y las líneas te llegan casi al instante.",
      "Arreglo: la racha, la gráfica de evolución, el objetivo del mes y el resumen semanal se desordenaban al editar un cupón viejo o registrarlo en el bank. Ahora usan la fecha del partido.",
      "En Cupones: la cuota con 2 decimales y, si está pendiente, cuánto paga si gana.",
    ],
  },
  {
    v: "106",
    titulo: "🛡️ Escudos que no aparecían",
    items: [
      "Cuando API-Football se bloquea por su cupo, tu teléfono busca el escudo directo en TheSportsDB (gratis). Desde el servidor casi siempre estaba bloqueado por exceso de consultas de otras apps.",
      "Logos de copas y ligas de Inglaterra y España (EFL Cup, FA Cup, Copa del Rey, Segunda, Primera Federación).",
      "«Cualq. Momen.» (cualquier momento) ya no aparece como jugador.",
    ],
  },
  {
    v: "105",
    titulo: "🔕 Arreglo: avisos repetidos de «Mercados completados»",
    items: [
      "Se repetían avisos de partidos viejos (con muchos partidos completados, KAL los olvidaba y los volvía a avisar). Ya no pasa.",
      "Ahora solo avisa partidos de ayer, hoy o mañana, y si se completan varios a la vez llega un solo aviso con todos.",
    ],
  },
  {
    v: "104",
    titulo: "💰 Los cobros ahora suben al bank",
    items: [
      "«Registrar la apuesta en el balance» viene marcada al guardar un cupón: se resta lo apostado y, cuando gana, se suma el cobro solo.",
      "En Casas, cada casa tiene «💰 Poner al día el bank»: los cupones que no se registraron, para sumarlos tú desde la fecha que elijas.",
      "O «Ajustar al saldo real»: escribes el saldo que te muestra tu casa y KAL cuadra la diferencia.",
    ],
  },
  {
    v: "103",
    titulo: "✅ Aviso «Mercados completados»",
    items: [
      "Cuando todos tus mercados de un cupón en un partido quedan ganados, te llega: «Barcelona vs Real Madrid · Cupón (nombre) · Mercados completados ✅».",
      "Con los avisos del teléfono activados llega aunque KAL esté cerrada, si todos esos mercados se pueden seguir con ESPN (goles, córners, tarjetas, remates…).",
      "Si marcas el último a mano o con el resultado oficial, el aviso sale en la app. Nunca se repite.",
      "Se apaga en Ajustes → 🔔 Avisos.",
    ],
  },
  {
    v: "102",
    titulo: "🎟️ Pestaña «Apostado» en cada partido",
    items: [
      "Nueva pestaña antes de «🏁 Final» con todos los mercados que apostaste en ese partido.",
      "Cuadro verde = ganado, rojo = perdido y gris sombreado = nulo. Arriba, el resumen.",
      "Lo que antes salía abajo en «Ya marcados y cerrados» ahora está aquí, con ↺ para volver a pendiente y las fichas de jugadores ya terminados.",
      "En Mercados queda un acceso rápido: «🎟️ Lo apostado en este partido ›».",
    ],
  },
  {
    v: "101",
    titulo: "⏱️ Ficha en vivo renovada",
    items: [
      "Minuto a minuto con la foto de cada jugador (de ESPN; si no hay, sus iniciales) y lo más reciente arriba.",
      "Franja verde para el local y azul para el visitante, como en el marcador. Tus jugadores con ⭐.",
      "Cambios en dos líneas: ⬆️ quién entra y ⬇️ quién sale.",
      "Se ven los últimos 6, con «Ver todo» y el filtro «⭐ Solo mis jugadores».",
      "La barra de ESPN va en una sola fila con interruptor, y el botón de escudos es más discreto.",
      "Las fotos de tus jugadores se guardan desde que empieza el partido, no solo al final.",
    ],
  },
  {
    v: "100",
    titulo: "⚡ KAL abre más rápido",
    items: [
      "La app ya no descarga sus ~100 archivos cada vez que la abres: usa los que guardó de esta versión. Con mala señal se nota mucho.",
      "Cuando hay versión nueva se descarga sola y KAL se recarga una vez, como siempre.",
      "Si la red tarda más de 3 segundos al abrir, KAL entra con la copia guardada.",
    ],
  },
  {
    v: "99",
    titulo: "🔎 Elige el partido cuando ESPN no lo encuentra",
    items: [
      "Si ESPN no encuentra un partido por el nombre, toca «Elegir el partido ›» en el radar o «🔎 Elegir el partido» en la ficha.",
      "Sale la lista de partidos de ese día, con los más parecidos primero, y puedes buscar por equipo.",
      "KAL recuerda cómo llama ESPN a esos equipos y lo usa para el marcador, 🏁 Final, los avisos y sus próximos partidos. Tus cupones no cambian.",
    ],
  },
  {
    v: "98",
    titulo: "👤 Tus jugadores en «Ganados y perdidos»",
    items: [
      "Nuevo bloque «👤 Tus jugadores»: cuántos mercados ganaste con cada uno en todo tu historial (ej.: «Mbappé 7 de 9 · 78 %») y sus últimos resultados.",
      "Toca un jugador para ver sus partidos. Los nulos no cuentan.",
    ],
  },
  {
    v: "97",
    titulo: "🎁 Resumen de tus bonos",
    items: [
      "En «Casas y balances», debajo del banco: cuántos bonos usaste, ganados, perdidos, pendientes, tu acierto y cuánto te han pagado.",
      "También por casa, y lo que podrías cobrar si ganan los pendientes. Va aparte del bank: no cambia ningún balance.",
    ],
  },
  {
    v: "96",
    titulo: "📡 Radar: cómo está tu jugador",
    items: [
      "En el radar en vivo, junto a cada jugador de tus mercados: 🟢 titular, 🪑 en el banco, ⬆️ entró o 🔁 salió.",
      "Solo sale lo que ESPN confirma. Si no lo encuentra, no se dice nada.",
    ],
  },
  {
    v: "95",
    titulo: "🔥 Aviso «A punto»",
    items: [
      "Cuando a un «Más de» tuyo le falta 1 (goles, córners, tarjetas o remates), te llega el aviso «🔥 A punto · falta 1» con cuánto van y el minuto.",
      "Llega una sola vez por mercado y solo con el partido en juego. Si después se cumple, recibes el ✅ de siempre.",
      "Se apaga y se enciende en Ajustes → 🔔 Avisos, como los demás.",
    ],
  },
  {
    v: "94",
    titulo: "⚙️ Ajustes ordenados y ficha más directa",
    items: [
      "Ajustes en secciones plegables: Avisos, Banca, Copias, Espacio, Alias, Instalar, Apariencia y Cuenta. KAL recuerda cuáles dejaste abiertas.",
      "La 🔔 abre directo la sección de Avisos.",
      "La ficha de un partido que ya terminó abre en «🏁 Final». Antes del partido y en vivo sigue abriendo en «Mercados».",
    ],
  },
  {
    v: "93",
    titulo: "🧹 Pantallas más limpias",
    items: [
      "En el teléfono ya no sale la fila de secciones de arriba: repetía la barra de abajo. Todo sigue abajo y en «☰ Más».",
      "Cada cupón muestra solo «📤 Compartir». Corregir, Editar, Cash out, Exportar y Eliminar están en «⋯ Más».",
      "«Eliminar casa» está dentro de «⋯ Opciones» y sigue pidiendo confirmación: ya no se toca por error.",
    ],
  },
  {
    v: "92",
    titulo: "🟰 Regla de nulos de tu casa",
    items: [
      "Si en un partido de tu combinada un mercado queda nulo (por ejemplo, el jugador no jugó), se anula todo ese partido, aunque otro mercado de ese partido haya fallado.",
      "El boleto sigue con los demás partidos y paga sin la cuota del partido anulado. KAL calcula ese retorno solo; si la casa pagó otra cifra, la puedes poner.",
      "Solo pasa cuando de verdad marcas un mercado como nulo. Sin nulos, todo funciona igual que antes.",
    ],
  },
  {
    v: "91",
    titulo: "🔎 Partidos que no se actualizaban",
    items: [
      "Arreglado: ESPN no encontraba equipos con apóstrofo o letras como ø («Hapoel Beer Sheva» ↔ «Hapoel Be'er», «FC Copenhague» ↔ «F.C. København»).",
      "Si un equipo tiene el nombre idéntico y es su único partido del día, ahora se encuentra aunque el rival esté escrito distinto.",
      "Si ESPN aún no encuentra un partido, el radar lo dice: «🔎 ESPN no lo encuentra · se cuenta a mano».",
    ],
  },
  {
    v: "90",
    titulo: "📡 Radar aparte y 🎁 cupones de bono",
    items: [
      "El radar ahora tiene su propia pantalla (Más → 📡 Radar en vivo). En Inicio queda una sola línea que la abre.",
      "Cada partido es una tarjeta plegable con los escudos, el marcador y el minuto. Por dentro: ⚽ Partido (totales) y cada equipo con su escudo, sus mercados y sus jugadores.",
      "Al registrar un cupón: «🎁 Cupón de bono». El monto del bono no se resta de tu bank.",
      "Escribe la ganancia que paga el bono (su límite). Si gana, solo esa ganancia se suma a la casa; si pierde, tu bank queda igual.",
    ],
  },
  {
    v: "89",
    titulo: "📡 Radar en vivo",
    items: [
      "En Inicio, debajo de «Tus partidos»: cada partido que se está jugando con tus mercados pendientes y cuánto llevan contra cuánto necesitan.",
      "Más de: «falta N» (🔥 cuando falta 1). Menos de: «margen N» (⚠️ al límite cuando ya no aguanta ni uno más).",
      "Solo goles, córners, tarjetas y remates de tus jugadores. Una línea que está en dos cupones sale una sola vez.",
      "«🔄 Actualizar todo» pide a ESPN solo los partidos en juego. Tocar un partido abre su ficha.",
    ],
  },
  {
    v: "88",
    titulo: "🧹 Menos pasos en Cupón por código",
    items: [
      "Quitada la sección «📲 O con Atajos». Queda solo el marcador «KAL cupón», que es lo que usas.",
      "Si ya tenías el atajo hecho, sigue sirviendo: «📋 Cargar cupón copiado» lo lee igual.",
    ],
  },
  {
    v: "87",
    titulo: "⏱️ Lo que importa en vivo",
    items: [
      "En la ficha, «⏱️ Minuto a minuto» de ESPN: goles, 🟨 amarillas, 🟥 rojas y 🔁 cambios con su minuto. Tus jugadores salen resaltados.",
      "Amarillas y rojas de cada equipo por separado (en el marcador la roja sigue contando 2).",
      "«Incl. suplente»: si tu jugador sale, KAL toma solo al que entró y suma sus remates. Ya no hay que escribirlo a mano.",
      "Nuevo aviso al teléfono: «🔁 Sale tu jugador» (y quién entra) o «Entra tu jugador». Se puede apagar en Ajustes → Avisos.",
    ],
  },
  {
    v: "86",
    titulo: "🛠️ Pantalla de carga arreglada",
    items: [
      "La jugada empieza cuando ya cargaron todas las imágenes (antes, en el iPhone, se quedaba en el primer cuadro o solo se veía el fondo borroso).",
      "Se entra cuando tus cupones ya están cargados: ya no se ve un momento Inicio en 0.",
      "Si algo tarda, no te hace esperar: como mucho 7 segundos, y tocando la pantalla entras antes.",
      "Quitado de Inicio el botón grande «Registrar nuevo cupón». Sigue el acceso «🧾 Nuevo cupón» de Inicio.",
    ],
  },
  {
    v: "85",
    titulo: "✅ Ganados y perdidos · nueva pantalla de carga",
    items: [
      "Pantalla aparte (Más → ✅ Ganados y perdidos): cada partido con escudos, fecha, hora y sus mercados, en tarjetas que se pliegan y despliegan.",
      "Arriba eliges ✅ Ganados, ❌ Perdidos o Todos, y Hoy, Ayer, 7 días o 30 días. En Filtros: competición, equipo o jugador, y solo los que marcó KAL.",
      "Resumen con partidos, mercados y % de acierto. Cada tarjeta lleva su sello: COMPLETO, FALLADO, PENDIENTES o cuántos ganados.",
      "En Inicio queda un resumen de hoy (ganados y perdidos) que lleva a esa pantalla.",
      "Pantalla de carga nueva: la jugada de tu GIF (tiro, gol, festejo y ✓ en la libreta). Tócala para entrar antes.",
    ],
  },
  {
    v: "84",
    titulo: "✅ Ya ganados en Inicio",
    items: [
      "Nuevo bloque en Inicio: cada partido con los mercados que ya se cumplieron, para llevar el control.",
      "Elige Hoy, Ayer o 7 días. Tocar un partido abre su ficha.",
      "«🤖 auto» indica que lo marcó solo el marcador (ESPN o tus contadores). Solo lee: no cambia nada.",
    ],
  },
  {
    v: "83",
    titulo: "🔄 Marcador en vivo desde ESPN",
    items: [
      "En la ficha de cada partido, sobre el marcador: «🔄 Actualizar con ESPN». Trae goles, córners, tarjetas, goleadores y los remates de tus jugadores, y marca solos los mercados que ya se cumplieron.",
      "Toma el minuto de ESPN (p. ej. 83') y el cronómetro sigue corriendo desde ahí, en la ficha y en Inicio.",
      "Solo sube los números: si tú ya anotaste más que ESPN, se deja lo tuyo. Nunca borra ni baja nada.",
      "Con KAL abierto se actualiza solo cada 2 min (los partidos en juego con mercados pendientes). Lo puedes apagar en la misma barra. Sin conexión todo sigue a mano.",
    ],
  },
  {
    v: "82",
    titulo: "🔔 Avisos en vivo más fiables",
    items: [
      "Arreglado: jugadores que estaban en el banco salían como «❓ No encuentro…». Ahora el aviso dice «empieza en el banco».",
      "Arreglado: «Alejandro Baena» y «Álex Baena» (o «Daniel» y «Dani») ya se reconocen como el mismo jugador.",
      "Arreglado: con muchos partidos a la vez, uno que ya estaba en juego podía quedarse sin revisar (por eso no llegó el aviso de córners del Betis–Como). Ahora los partidos en juego van primero.",
    ],
  },
  {
    v: "81",
    titulo: "📲 Cupón por código con Atajos del iPhone",
    items: [
      "En Nuevo cupón → «🔖 ¿Tienes solo el código?» → «📲 O con Atajos»: los pasos y el botón «📋 Copiar código para Atajos».",
      "Con el atajo, desde la página de tu casa en Safari: Compartir → Cupón a KAL → escribes el código. Abres KAL y tocas «📋 Cargar cupón copiado».",
      "Hace lo mismo que el marcador KAL cupón; si algo falla, lo copiado empieza con «ERROR:» y dice el motivo.",
    ],
  },
  {
    v: "80",
    titulo: "📱 Ajustes de avisos bien en el teléfono",
    items: [
      "Arreglado: un partido con nombre largo en «Próximos avisos» hacía que toda la sección de avisos se saliera por la derecha y se cortaran los textos.",
      "En el historial, los avisos antiguos de «no está en el once» llevan una nota: eran de antes del arreglo de nombres con dos apellidos (Nico Paz sí era titular).",
    ],
  },
  {
    v: "79",
    titulo: "🔔 Avisos de alineación más precisos",
    items: [
      "Arreglado: si tu casa escribe el nombre completo con dos apellidos («Nicolas Paz Martinez») y ESPN el corto («Nico Paz»), KAL ya lo reconoce y no te avisa en falso que no es titular.",
      "Si un jugador de tu mercado está en el banco, el aviso ahora lo dice claro: «⚠️ empieza en el banco».",
      "Si KAL no encuentra a tu jugador en la alineación (por ejemplo, ESPN usa su apodo), te avisa «❓ No encuentro a…» para que la revises, en lugar de afirmar que no juega.",
    ],
  },
  {
    v: "78",
    titulo: "📚 Tu catálogo crece con lo que apuestas",
    items: [
      "Las ligas que apuestas fuera de Europa (Liga MX, MLS, Brasil, Argentina, Japón…) ya entran en 📈 Tendencias, 🆚 Comparar y 🌍 Ligas, con lo que la fuente trae de ellas: goles y resultados.",
      "Cada tabla tiene «📚 Fuente y fecha de los datos»: de dónde sale, de qué temporada, cuántos partidos, cuándo se actualizó y qué datos trae esa liga.",
      "⭐ Lo mío tiene buscador (equipo, jugador, competición o país) y atajos: 📈 Ver tendencias de una liga y 🆚 para comparar a uno de tus equipos.",
      "Las pestañas del Laboratorio ahora se ven todas en el teléfono, sin quedar cortadas.",
    ],
  },
  {
    v: "77",
    titulo: "⭐ El Laboratorio, solo con lo que apuestas",
    items: [
      "Nueva pestaña ⭐ Lo mío: tus países, ligas y competiciones, equipos y jugadores, con cuántos partidos y mercados tienes de cada uno y cuántos ganaste y perdiste.",
      "📈 Tendencias, 🆚 Comparar y 🌍 Ligas ahora muestran por defecto solo tus ligas y tus equipos («⭐ Solo lo que apuesto»). Tócalo para ver todo otra vez.",
      "Todo sale de tus cupones: nada inventado y nada de tus cupones cambia.",
    ],
  },
  {
    v: "76",
    titulo: "📈 Laboratorio: tendencias, rankings y comparador",
    items: [
      "El 🧪 Laboratorio ahora tiene pestañas: 🧪 Simulador (el de siempre), 📈 Tendencias, 🆚 Comparar y 🌍 Ligas y árbitros.",
      "📈 Tendencias: rankings de equipos por ataque, defensa, forma, +2.5, ambos marcan, portería a cero, goles del 2.º tiempo, córners, tarjetas y remates. Se filtra por ligas, temporada, casa/fuera y últimos 5 o 10 partidos, y se descarga en CSV.",
      "🆚 Comparar: dos equipos lado a lado (general y uno en casa contra el otro fuera), su forma y sus partidos entre ellos; en verde el mejor en cada dato.",
      "🌍 Ligas y árbitros: qué ligas tienen más goles, córners y tarjetas, y los árbitros con más tarjetas (donde la fuente trae el árbitro).",
      "Datos reales de football-data.co.uk, guardados en el teléfono. Lo que la fuente no trae (minuto de los goles, jugadores de todas las ligas) no se inventa.",
    ],
  },
  {
    v: "75",
    titulo: "🏷️ Tu mercado se marca solo durante el partido",
    items: [
      "Cuando ESPN confirma que tu línea se alcanzó (por ejemplo, el 7.º córner en «Más de 6.5»), te llega el aviso «✅ Línea alcanzada · ¡ganado!» y el mercado se marca como ganado en tu cupón, con la barra de progreso en el número real.",
      "Si apostaste «Menos de» y se pasa la línea, se marca como perdido.",
      "Con KAL cerrada, el aviso llega al teléfono y el mercado se marca en cuanto abres KAL. Se puede deshacer como cualquier cambio, y se apaga en Ajustes → 🔔 Avisos.",
    ],
  },
  {
    v: "74",
    titulo: "📲 Avisos del partido con KAL cerrada",
    items: [
      "Si tienes activadas las notificaciones del teléfono (Ajustes → 🔔 Avisos), los avisos durante el partido te llegan aunque KAL esté cerrada: el servidor revisa tus partidos en juego cada 5 minutos.",
      "Alineaciones, jugador fuera del once, roja, línea alcanzada o pasada, partido en contra de tu apuesta y resultado oficial: los mismos que eliges en Ajustes.",
      "Lo que te llega al teléfono aparece también en el historial y en la campana 🔔. Así no recibes el mismo aviso dos veces.",
    ],
  },
  {
    v: "73",
    titulo: "🔔 Avisos durante el partido",
    items: [
      "Mientras KAL está abierta, cada 2 minutos revisa tus partidos en juego (datos de ESPN, gratis) y te avisa:",
      "📋 alineaciones confirmadas · ⚠️ si un jugador de tu mercado no está en el once · 🟥 tarjeta roja · ✅/❌ cuando tu línea de goles, córners, tarjetas o remates se alcanza o se pasa · 📉 si desde el minuto 60 el partido va en contra de tu apuesta · 🏁 resultado oficial.",
      "Eliges cuáles quieres en Ajustes → 🔔 Avisos. Ahí también está el historial; la campana 🔔 muestra cuántos no has visto.",
      "Solo avisa, no cambia tus cupones. Si ESPN no publica un dato, ese aviso no se da (no se inventa). Los cambios de cuota no están: no hay una fuente gratis y confiable.",
    ],
  },
  {
    v: "72",
    titulo: "🩻 Radiografía del partido",
    items: [
      "En la ficha del partido → 📊 Resumen, arriba del todo, la Radiografía: señales automáticas con datos reales.",
      "Detecta mala racha, buenos resultados con remates a puerta flojos, equipos que reciben muchos goles, muchos córners o tarjetas, diferencias de casa y fuera, tendencias de goles opuestas y descanso desigual.",
      "⚠️ Alerta de riesgo cuando los datos contradicen el pronóstico aparente (lo que apuestas o el favorito del modelo), y aviso si tu mercado de goles va contra la tendencia de los dos equipos.",
      "Cada señal dice de dónde sale; si falta un dato no se inventa. Bajas y alineaciones solo con información confirmada.",
    ],
  },
  {
    v: "71",
    titulo: "⭐ Seguimiento: partidos de tus competiciones",
    items: [
      "En ⭐ Seguimiento → 📅 Próximos ya no salen solo tus equipos: también todos los partidos de las competiciones donde apuestas (marcados con 🏆).",
      "Arriba ves tus competiciones (Champions, Premier, LaLiga…): toca una para quitarla o volver a ponerla.",
      "La barra «N elegidos · Copiar · Analizar» ahora queda fija sobre el menú, en una sola línea, y ya no tapa la lista.",
    ],
  },
  {
    v: "70",
    titulo: "🧠 Modelo KAL en cada partido",
    items: [
      "En la ficha del partido → 📊 Resumen, arriba, el Modelo KAL: 1X2, goles y ambos marcan, cada uno con su rango (4 000 simulaciones).",
      "Además: goles esperados, Elo de cada equipo, córners y tarjetas esperados y los marcadores más probables.",
      "Confianza alta, media o baja, y te dice por qué (datos de cada equipo, si Elo y Poisson coinciden, si está lejos de la casa).",
      "Tus mercados con la probabilidad del modelo, la de tu cuota y el valor esperado (EV), por separado. Con confianza baja el EV no se presenta como valor.",
      "Si no reconoce la liga o un equipo, te deja elegirlo y lo recuerda.",
      "Su pronóstico se guarda antes del partido y se mide solo en 🤖 IA → 📈 Resultados → «🧠 Modelo KAL».",
    ],
  },
  {
    v: "69",
    titulo: "🧠 Modelo KAL: Elo + Poisson + incertidumbre",
    items: [
      "Nuevo modelo de pronóstico: combina el Elo de cada equipo, un Poisson que recuerda más lo reciente y la duda real sobre los goles esperados (Monte Carlo).",
      "Medido con más de 9 500 partidos reales de 8 ligas: acierta mejor que el modelo anterior en todos los mercados y está mejor calibrado.",
      "En 🧪 Laboratorio eliges el modelo y ves una comparación honesta frente a la casa: la cuota de cierre sigue siendo difícil de superar.",
      "El modelo usa la temporada anterior solo para calentar; no se cuenta en los resultados.",
    ],
  },
  {
    v: "68",
    titulo: "🧪 Laboratorio: prueba estrategias con partidos reales",
    items: [
      "Nueva sección 🧪 Laboratorio (arriba y en «Más»): eliges ligas, temporadas, mercado y filtros, y ves cómo te habría ido.",
      "Usa resultados, córners, tarjetas y cuotas reales de football-data.co.uk (gratis), de las principales ligas de Europa y más.",
      "Te muestra apuestas, % de acierto, ROI, ganancia, peor racha, caída máxima, la curva de ganancia y el detalle por liga y temporada.",
      "Compara tus filtros contra el mismo mercado sin filtros, para saber si de verdad mejoran.",
      "Sin trampas: el modelo solo conoce los partidos jugados antes de cada fecha. Si la fuente no trae la cuota de un mercado, te avisa que el ROI es con una cuota supuesta.",
      "Lo descargado queda guardado en el teléfono: no se vuelve a pedir y funciona sin conexión. No toca tus cupones.",
    ],
  },
  {
    v: "67",
    titulo: "🧪 Auditoría de pronósticos",
    items: [
      "En 🤖 IA → 📈 Resultados hay una auditoría: compara lo que se pronosticó con lo que pasó, con números que miden calidad y no suerte.",
      "Mide por separado el modelo de goles, los picks de la IA, el Analista y la cuota de la casa (la referencia a superar).",
      "Brier y Log Loss (menos es mejor), calibración («cuando dice 70 %, ¿acierta el 70 %?») con su gráfica, evolución por mes, por mercado y por competición.",
      "El pronóstico del modelo se guarda solo al abrir 📊 Resumen antes del partido y se resuelve con el marcador final.",
      "La IA recibe su propia auditoría y ya no saca lecciones de rachas cortas: solo cuando hay casos suficientes.",
    ],
  },
  {
    v: "66",
    titulo: "⚡ Mercados del partido en una sola lista",
    items: [
      "En la ficha del partido → Mercados todo está en una sola lista: arriba Hándicap, pago anticipado y 1X2; luego Goles, Córners y Tarjetas con tus líneas debajo; y al final solo los Jugadores.",
      "Ya no hay botones «Ganado» / «Perdido»: las filas no llevan botones: todo se marca solo con el marcador. Arriba hay un solo «＝ Nulo»: abre la lista de los mercados de tus cupones con ese partido, eliges cuáles fueron nulos y das Aceptar.",
      "«Ambos marcan» se gana solo en cuanto cada equipo tiene un gol, y se pierde solo si el partido acaba sin gol de los dos (1-0, 0-0…). El hándicap también se resuelve con el marcador final.",
      "Al tocar «Terminó el partido», lo que no se cumplió queda como perdido. Si hay algo que el marcador no decide (p. ej. primer tiempo), te pregunta una sola vez cuáles se cumplieron.",
    ],
  },
  {
    v: "65",
    titulo: "🎨 KAL Fútbol Pro: nuevo diseño",
    items: [
      "Nueva pantalla de carga animada y cabecera con el logo, tu saldo, 🔔 avisos y ⚙️ ajustes. Arriba, una fila con todas las secciones.",
      "Abajo ya no está «Mercados» (sigue en la fila de arriba y en «Más»).",
      "Inicio: tarjetas con color, anillo de % de acierto, ROI, racha y mejor mercado, filtro de periodo, y mejor momento / mayor caída / resultado total bajo la gráfica.",
      "Agenda: buscador, vista en lista o cuadrícula y tarjetas con escudos grandes y el marcador al centro.",
      "Mercados: cuatro indicadores (partidos, pendientes, ganados, perdidos) y ⭐ para marcar partidos favoritos (también en la ficha).",
      "Ficha del partido: nueva pestaña «Todos» con todos tus mercados juntos; los de goles se marcan solos con el marcador o con ESPN.",
    ],
  },
  {
    v: "64",
    titulo: "📊 Marcador en vivo como lista de estadísticas",
    items: [
      "En la ficha del partido → Mercados, arriba está el marcador como en la pestaña Final: Goles, Córners y Tarjetas, una fila cada uno, con − y ＋ para el local y para el visitante.",
      "Debajo de cada fila van tus líneas (+1.5 · 1/2) y en Goles el botón de goleador. Jugadores, 1X2 y Hándicap y Otros quedan abajo.",
      "Tus apuestas para marcar salen justo debajo de sus botones (antes de «Terminó el partido» y del Analista), y el botón «Goles» de abajo solo aparece si tienes apuestas de goles.",
    ],
  },
  {
    v: "63",
    titulo: "🟢 Nuevo diseño «Casa de apuestas»",
    items: [
      "Fondo grafito, verde intenso en botones y pestañas, cuotas en casilla amarilla, títulos en mayúsculas y tarjetas más planas.",
      "¿Prefieres el de antes? Ajustes → Apariencia → «✨ Clásico». Lo puedes cambiar cuando quieras.",
    ],
  },
  {
    v: "62",
    titulo: "🟥 Tarjetas: la roja cuenta 2",
    items: [
      "Como en las casas: amarilla = 1, roja = 2. Los partidos ya cerrados se recuentan solos y se corrigen las líneas de tarjetas que KAL había marcado (lo que marcaste distinto a mano no se toca).",
      "Lo que KAL marcó solo durante el partido (en vivo) se vuelve a revisar cuando llegan los datos oficiales: si no se cumplió, se corrige.",
    ],
  },
  {
    v: "61",
    titulo: "🔖 Marcador más seguro en Doradobet",
    items: [
      "El marcador ya no dice «abre primero la página de deportes» cuando la página lleva rato abierta: recuerda tu casa y en Doradobet la reconoce sola.",
      "Para tenerlo hay que volver a copiar el marcador una vez (🔖 ¿Tienes solo el código? → Copiar marcador) y cambiarlo en Favoritos.",
    ],
  },
  {
    v: "60",
    titulo: "📤 Cupones largos se comparten en varias imágenes",
    items: [
      "Si el cupón es largo, «Compartir» lo parte en 2, 3… imágenes (entre partido y partido) para que en WhatsApp se lea bien al hacer zoom.",
      "Cada imagen dice «Página 2 de 3» y se envían todas juntas; «Guardar imagen» guarda todas.",
    ],
  },
  {
    v: "59",
    titulo: "📋 Cargar cupón copiado (un toque)",
    items: [
      "Cuando copias el cupón con el marcador KAL cupón y vuelves a KAL, abajo aparece «📋 Cargar cupón copiado»: lo tocas y el cupón queda cargado en Nuevo cupón.",
      "Sirve también con el texto del boleto COPIA. El iPhone puede pedir confirmar «Pegar»: es normal.",
    ],
  },
  {
    v: "58",
    titulo: "🔖 Cupón por código con el marcador · se lee al pegar",
    items: [
      "Al pegar en el cuadro de Nuevo cupón, se lee solo: ya no hace falta tocar «Leer y revisar».",
      "«🔖 ¿Tienes solo el código?»: un marcador de Safari (KAL cupón) que, desde la página de tu casa, trae el cupón del código y lo copia. Sirve en Doradobet, CatraPlay y las demás casas iguales: un solo marcador para todas.",
      "Al pegar lo copiado, KAL elige la casa, pone el código en el nombre y lo guarda en el cupón (sale al compartir).",
    ],
  },
  {
    v: "57",
    titulo: "🧹 Nuevo cupón más simple",
    items: [
      "«Pega tu cupón» ahora solo tiene el cuadro de texto y «Leer y revisar».",
      "Se quitaron Leer captura, Pegar, Cargar por código y el favorito de Safari.",
      "Copia el boleto «COPIA» de tu casa, pégalo en el cuadro (mantén pulsado → Pegar) y toca «Leer y revisar»: salen los partidos, BetBuilder, cuotas, apuesta, bono y ganancia.",
    ],
  },
  {
    v: "56",
    titulo: "📲 Botón para Safari: cupón por código sin computadora",
    items: [
      "Doradobet no deja que la app consulte el código directo (responde 403). Ahora hay un botón para Safari que lo hace desde la página de la casa, con tu sesión.",
      "En «📥 Cargar por código» → «📲 Botón para Safari»: Copiar botón y guárdalo como marcador (los pasos vienen ahí).",
      "En doradobet.com tocas el marcador, escribes el código, «📋 Copiar para KAL» y en KAL → 📋 Pegar. El código queda guardado en el cupón.",
    ],
  },
  {
    v: "55",
    titulo: "📥 Cargar cupón por código",
    items: [
      "En Nuevo cupón, «📥 Cargar por código»: escribe el código de reserva de tu casa (ej. M5FB1) y la app trae partidos, BetBuilder, jugadores, mercados, cuotas y apuesta.",
      "Funciona con las casas de la plataforma Altenar (como Doradobet). Para otra casa, en «Nombre de la casa en la plataforma» pones el integration= que sale en FindReservedBet; se recuerda por casa.",
      "Al guardar, el código queda en el cupón y sale solo al compartirlo.",
      "Plan B: si un código no carga, pega en «Texto completo del cupón» la respuesta de FindReservedBet copiada desde la computadora.",
    ],
  },
  {
    v: "54",
    titulo: "🖼️ Imagen del cupón más clara",
    items: [
      "Mercados limpios: «Nicolo Tresoldi · Remates a puerta» en vez de «Remates a Puerta (Nicolo Tresoldi ()) - Incl. suplente»; «Total» ahora dice «Total de goles».",
      "Cada BetBuilder muestra su cuota del partido (🧩 BetBuilder · 2.12), como en tu boleto de la casa.",
      "Filas más compactas: la imagen es más corta y se lee mejor en WhatsApp.",
      "Botones del cupón: «📤 Compartir» a lo ancho y los demás ya no se cortan.",
    ],
  },
  {
    v: "53",
    titulo: "📤 Compartir mi cupón",
    items: [
      "En Cupones, cada cupón tiene «📤 Compartir»: crea una imagen con escudos, ligas, mercados, fotos de jugadores, cuotas y la probabilidad de la IA (si la analizaste).",
      "Casilla «Código de casa»: pega ahí el código de reserva (ej. M5FB1) y sale grande en la imagen. Queda guardado en el cupón.",
      "«📤 Compartir» abre el menú del iPhone (WhatsApp, Instagram, Fotos…). Puedes ocultar lo apostado y lo que paga.",
    ],
  },
  {
    v: "52",
    titulo: "⚡ «Agregar partidos» completo y rápido",
    items: [
      "En 🤖 IA → ＋ Agregar partidos ya salen todos los partidos de cada hora (en iPhone se cortaban y solo se veían 2 de 6).",
      "Marcar o desmarcar un partido es instantáneo: ya no se redibuja toda la lista en cada toque.",
    ],
  },
  {
    v: "51",
    titulo: "🧠 La IA aprende de sí misma",
    items: [
      "Cada pick de la IA se compara con lo que pasó (con los datos oficiales al terminar el partido): por tipo de mercado, por probabilidad y con el dato real.",
      "De ahí saca lecciones («en córners acertaste 1 de 4 dando 75 %: baja ahí») y se las recuerda en cada análisis, también al analizar cupones y partidos en vivo.",
      "En 🤖 IA → Resultados: «🧠 Lo que la IA aprendió». En la pestaña 🏁 Final de cada partido: «🤖 La IA dijo · pasó».",
      "Diseño: marcador grande en dorado y la tabla Final con barras más claras, como en tu idea.",
    ],
  },
  {
    v: "50",
    titulo: "📷 Fotos de jugadores que sí aparecen",
    items: [
      "«＋ Buscar» ahora busca también en Wikipedia y ESPN: gratis y sin el límite por minuto de API-Football.",
      "Ya encuentra a Nuamah, Beier, Maddison, Dewsbury-Hall y casi cualquier profesional.",
      "Si aun así no sale, en esa misma ventana está «🔎 Google» para buscarla y subirla con «📷 Subir desde el teléfono».",
    ],
  },
  {
    v: "49",
    titulo: "🔎 Buscar fotos de jugadores",
    items: [
      "En Logos, cada jugador tiene «🔎 Buscar foto»: abre Google Imágenes con su nombre y club ya escritos.",
      "Mantén el dedo sobre la foto → «Guardar en Fotos», vuelve a la app y toca «📷 Subir foto». La app la recorta en cuadrado y la deja ligera.",
    ],
  },
  {
    v: "48",
    titulo: "📦 Más espacio y respaldo en OneDrive",
    items: [
      "Si el espacio normal (5 MB) se llena, tus datos pasan solos al almacenamiento grande del teléfono: ya no hay límite práctico.",
      "Al abrir, la app carga primero tus datos del teléfono y después sincroniza con la nube (nunca sube una base vacía).",
      "Ajustes → Copias: «📤 Guardar respaldo en OneDrive / Archivos» abre el menú de compartir. Elige «Guardar en Archivos» y la carpeta de OneDrive.",
    ],
  },
  {
    v: "47",
    titulo: "🗜️ Tus cupones ocupan mucho menos",
    items: [
      "Con muchos cupones, la app los guarda comprimidos en el teléfono: ocupan varias veces menos y ya no se llena el espacio.",
      "En Ajustes → Espacio verás «Cupones y estadísticas (comprimidos)».",
      "Tus 170 cupones se recuperaron de la copia «Antes de nuevo comienzo» y la nube quedó al día.",
    ],
  },
  {
    v: "46",
    titulo: "🧹 Liberar espacio de verdad",
    items: [
      "Las imágenes que subiste desde el teléfono (escudos y fotos) se guardan ahora a 112 px: se ven igual y ocupan unas 3 veces menos. Las que ya tenías se achican solas una vez.",
      "De las estadísticas de ESPN solo se guardan los jugadores que hicieron algo (tiros, goles, tarjetas) y los tuyos.",
      "En Ajustes → Espacio verás qué ocupa más (imágenes, cupones, estadísticas) y «Liberar espacio» ahora sí libera.",
      "Si el espacio principal se llena, tus datos quedan guardados en la copia del teléfono y se recuperan al abrir: no se pierde nada.",
      "Restaurar una copia ahora también la sube a la nube al momento (así la nube no vuelve a borrar lo restaurado).",
    ],
  },
  {
    v: "45",
    titulo: "📸 Fotos de jugadores y estadísticas de ayer",
    items: [
      "«＋ Seguir» pasa al jugador a «Tus jugadores» y además queda ⭐ en Seguimiento y en Logos.",
      "En 🏁 Final cada jugador sale con su foto (de ESPN). Tus jugadores sin foto en Logos la toman sola.",
      "«Más jugadores (ESPN)» ya no se cierra solo mientras lo ves.",
      "En Logos, Marcador y tus registros solo salen tus jugadores (los de tus mercados y los que sigues), no todos los goleadores de ESPN. Lo mismo con los clubes: los de tus cupones y los que sigues en ⭐ Seguimiento.",
      "Agenda: nuevo botón «Ayer» con los resultados y datos de los partidos de ayer.",
      "Las estadísticas oficiales llegan más rápido: hasta 8 partidos por vuelta y, si faltan más, otra vuelta al minuto.",
    ],
  },
  {
    v: "44",
    titulo: "💡 Lectura automática y resultados en la Agenda",
    items: [
      "En 📊 Resumen de cada partido, la app te dice cómo vienen: equipo en buena o mala racha, cuántos goles, córners, tarjetas y tiros promedia, qué jugador viene bien en remates y cuántas veces se habría cumplido cada línea de tu cupón.",
      "En la Agenda, los partidos ya terminados de tus cupones muestran el resultado y sus datos clave (córners, tarjetas, tiros).",
      "En 🏁 Final → «Más jugadores», el botón «＋ Seguir» pasa al jugador a «Tus jugadores» con sus números.",
      "Un mismo partido con horas distintas en dos cupones (08:00 y 08:05) ya sale una sola vez. «Betis» y «Real Betis» cuentan como el mismo equipo.",
      "Se corrigió un jugador que tomaba los datos de otro con el mismo nombre (Morgan Rogers / Morgan Gibbs-White).",
      "Tarjetas de registros rediseñadas: racha, cuadros de promedios y últimos partidos más claros.",
    ],
  },
  {
    v: "43",
    titulo: "🏁 Estadística final en cada partido",
    items: [
      "En la ficha de cada partido hay una pestaña nueva, 🏁 Final: marcador, posesión, tiros, tiros a puerta, córners, faltas, fueras de juego, tarjetas y paradas de los dos equipos, los goles y tus jugadores.",
      "Si ESPN no tiene un dato, sale «—»: la app no inventa nada. Tócalo y lo anotas a mano.",
      "Lo que anotes a mano también cierra tus mercados pendientes (por ejemplo, córners) y queda en tus registros para la IA.",
      "Si los datos aún no llegan, el botón «Traer datos» los pide al momento.",
    ],
  },
  {
    v: "42",
    titulo: "📊 Estadísticas oficiales gratis y modo Experto",
    items: [
      "Cuando un partido de tus cupones termina, la app trae solas sus estadísticas oficiales (gratis, de ESPN): marcador, córners, tarjetas, tiros y remates a puerta de cada jugador. Llena el marcador y cierra tus mercados sin que hagas nada.",
      "Los picks de la IA en modo prueba también se cierran solos con esos datos.",
      "Todo queda en 📒 Tus registros y la IA lo recibe como dato oficial, sin gastar búsquedas en volver a buscarlo.",
      "Arriba del botón de analizar: interruptor 💰 Económico / 🧠 Experto.",
      "Marcar un gol a un jugador ahora también le suma un remate a puerta (y un remate).",
    ],
  },
  {
    v: "41",
    titulo: "🔧 Ajustes tras tu primera prueba",
    items: [
      "El costo de cada análisis ahora incluye la parte en caché, así el saldo de la app cuadra con el de Anthropic.",
      "«Alcanza para ≈ N análisis» ya no exagera: con pocos análisis calcula con US$0.20 cada uno.",
      "Los mejores picks son siempre de partidos distintos (nada de Más de 1.5 y Más de 2.5 del mismo).",
      "Las pestañas de la IA ya no tapan el contenido al bajar.",
    ],
  },
  {
    v: "40",
    titulo: "💳 Saldo de créditos de la IA",
    items: [
      "Arriba en 🤖 IA ves cuánto te queda de créditos de Anthropic, en dólares y lempiras, y para cuántos análisis alcanza.",
      "Escribe una vez el saldo que ves en console.anthropic.com → Billing; la app descuenta cada análisis. Cuando compres más, toca «Ajustar» → «Agregar compra».",
      "Avisa cuando queda menos de US$1 y antes de un análisis que no alcanza.",
      "Opcional: con una clave de administrador (ANTHROPIC_ADMIN_KEY en Cloudflare) usa el gasto real de Anthropic en vez del estimado.",
    ],
  },
  {
    v: "39",
    titulo: "🤖 Todo lo de la IA en una pestaña",
    items: [
      "Nuevo botón 🤖 IA en la barra de abajo. Adentro, 4 secciones en vez de una página larga: 🎯 Partidos, 🔍 Cupón, 📈 Resultados y 📊 Mi juego.",
      "🎯 Partidos: «＋ Agregar partidos» trae los próximos de tus equipos por hora; también puedes escribirlos o pegarlos con las cuotas de tu casa. «🤖 Analizar y combinar» revisa cada partido, arma combinaciones y da los mejores picks (se registran solos en modo prueba).",
      "En ⭐ Seguimiento, los partidos que eliges pasan con «🤖 Analizar con la IA».",
      "Ficha del partido: desliza a la izquierda para ir al siguiente y a la derecha para volver al anterior. Abajo ves cuál es cada uno.",
      "Corregido: «Bayer Leverkusen» ya no se confunde con el Bayern en tus próximos partidos.",
    ],
  },
  {
    v: "38",
    titulo: "⭐ Seguimiento en su propia pestaña, con IA",
    items: [
      "⭐ Seguimiento ahora es una pestaña aparte (Más → Seguimiento, y en los accesos rápidos de Inicio).",
      "Listas compactas y plegables: clubes y selecciones por liga, jugadores por club, con «⭐ Los que sigues» y «🔥 Más apostados» arriba.",
      "Elige partidos en 📅 Próximos y toca «🤖 Analizar y combinar»: la IA los analiza uno por uno, arma combinaciones (prefiriendo horas cercanas) y te da los mejores picks, ahí mismo. Los picks se pueden seguir en modo prueba con un toque.",
    ],
  },
  {
    v: "37",
    titulo: "⭐ Seguimiento y próximos partidos por hora",
    items: [
      "En Escudos y fotos, arriba: ⭐ Seguimiento. Tus clubes y selecciones de todo tu historial, agrupados por liga, y tus jugadores, con cuántas veces los apostaste.",
      "Marca con ⭐ los que quieres seguir. En 📅 Próximos ves sus partidos reales (football-data.org) agrupados en franjas de 1 hora (07:00–08:00, 08:00–09:00…); las franjas con 2 o más partidos dicen «combinables».",
      "Elige partidos (o «Elegir todos» en una franja) y tócalos para 📋 Copiar o 🎯 Pedir picks a la IA.",
    ],
  },
  {
    v: "36",
    titulo: "Los cobros ya suman a tu casa",
    items: [
      "💰 Cuando un cupón gana, su cobro (la ganancia total) se suma solo al balance de la casa. Antes solo se restaba la apuesta y el saldo quedaba por debajo del real.",
      "También los cupones ya ganados: sus cobros se sumaron al abrir esta versión. Si corriges un resultado, el cobro se ajusta solo.",
    ],
  },
  {
    v: "35",
    titulo: "Analista más barato, que no se pierde y con informe claro",
    items: [
      "💰 Modo económico por defecto (Claude Sonnet y menos búsquedas): un cupón de 3–5 partidos cuesta aprox. US$0.15–0.30. El modo profundo sigue en ⚙ Configurar. Antes de un análisis caro, la app te dice cuánto costará y te pide confirmar.",
      "📲 El análisis sigue en el servidor aunque salgas de la app; al volver aparece solo. El cupón que estabas armando también se guarda.",
      "📋 Informe en una ventana con pestañas (Resumen · Partidos · Mejoras · Texto), con escudos, probabilidad por partido y qué quitar. Se guarda: «📋 Informe» lo vuelve a abrir sin pagar otro análisis.",
      "Nuevo cupón más limpio: un solo botón de Analizar y uno de Guardar, en la barra de abajo. Gasto del mes del Analista en ⚙ Configurar.",
    ],
  },
  {
    v: "34",
    titulo: "Objetivo del mes y tú frente a la IA",
    items: [
      "🎯 Objetivo del mes en Inicio: tu meta de ganancia y tu límite de pérdida, con una barra que muestra cómo vas. Al llegar al límite, los cupones nuevos quedan bloqueados hasta el mes siguiente (solo se guardan si escribes SEGUIR). Al llegar a la meta, te sugiere parar.",
      "🤖 «Si hubieras seguido a la IA»: desde tu primer pick, tu balance real frente al que tendrías apostando los picks de la IA con tu unidad. Está en Picks de la IA y en Estadísticas.",
    ],
  },
  {
    v: "33",
    titulo: "Inicio nuevo: tus partidos como en la casa",
    items: [
      "Arriba ves tu saldo (la suma de tus casas). Tócalo para ir a Balances.",
      "⚽ Tus partidos: tarjetas grandes de los partidos donde tienes apuestas pendientes. Primero los EN VIVO, con el minuto aproximado y el marcador que llevas; luego los más próximos. Pasan solas y se abren al tocarlas.",
      "Accesos rápidos (Nuevo cupón, Agenda, Mercados, Picks IA, Estadísticas, Mis cupones) y 🗓️ Próximos partidos en cuadritos.",
    ],
  },
  {
    v: "32",
    titulo: "Diseño pro, gráficas nuevas y límite real",
    items: [
      "Inicio: tarjeta principal con tu resultado neto (cuenta animada), ROI, ganados y racha, y el balance con área y guía: pasa el dedo para ver cada cupón.",
      "Estadísticas: balance del periodo, resultado por mes con barras arriba/abajo de cero y «Según el tamaño del cupón»: cuánto ganas o pierdes con 2, 3… o 21 o más selecciones.",
      "🛑 Límite real: guardar un cupón con más selecciones que tu máximo pide dos confirmaciones y queda marcado «fuera de tus reglas».",
      "🛡️ Ajustes → Gestión de banca: «Aplicar reglas recomendadas» (1 %, máximo 3, pausa tras 2) sin borrar nada.",
      "Limpieza: se quitaron las pestañas de API-Football que nunca daban datos, el botón «Cargar ejemplo» y estilos sin uso.",
    ],
  },
  {
    v: "31",
    titulo: "Analista que recorta tu cupón",
    items: [
      "KAL lee los cupones «Crear Apuesta» (BetBuilder) con la cuota de cada paquete, hándicap y «Se clasifica».",
      "🤖 El Analista ahora dice qué quitar y qué cambiar (por ejemplo, bajar una línea) y arma su versión. En Nuevo cupón aparece «✂️ Quitarlas del cupón» para aplicarlo con un toque.",
      "Los cupones grandes se analizan completos: más búsquedas y un veredicto por partido.",
      "El freno de Nuevo cupón separa los cupones de 13–20 y de 21 o más selecciones y te dice cuánto has perdido con ese tamaño.",
    ],
  },
  {
    v: "30",
    titulo: "Picks de la IA (con modo prueba)",
    items: [
      "En el Analista: 🎯 Picks de la IA. Pegas los partidos y las cuotas de tu casa, y la IA elige como mucho 3 apuestas simples con valor, o te dice que hoy no hay apuesta buena.",
      "🧪 Cada pick se registra solo en modo prueba (en unidades, sin dinero) y se resuelve con tus cupones o a mano. Así ves si la IA gana antes de arriesgar.",
      "💵 «Apostar de verdad» pasa el pick a Nuevo cupón con tu monto (1 o ½ unidad), y avisa si la IA aún no tiene 30 picks de prueba, si va en negativo o si estás en racha de pérdidas.",
    ],
  },
  {
    v: "29",
    titulo: "Mercados por subpestañas y por equipo",
    items: [
      "Dentro de un partido, Mercados ya no mezcla todo: tiene subpestañas 👤 Jugadores, 🥅 Goles, ⛳ Córners, 🟨 Tarjetas y ⚖️ 1X2 y Hándicap (y ▫️ Otros si hace falta).",
      "Cada una muestra sus mercados ordenados por equipo (el partido en general, el local y el visitante) y trae su propio marcador en vivo: goles, córners, tarjetas o las fichas de los jugadores.",
      "Cada botón trae el número de mercados pendientes; al terminar todos aparece ✓. «Ya marcados» queda al final de cada subpestaña.",
    ],
  },
  {
    v: "28",
    titulo: "Mercado de faltas y cupones de antes de apostar",
    items: [
      "«Faltas (Jugador (CLUB))» ya se reconoce como mercado de jugador: sale en su ficha, en Logos → Jugadores y con su barra de progreso ＋/－.",
      "El cupón de antes de apostar (sin «BB») con fecha y hora ya se lee bien.",
      "El favorito de Safari copia el boleto y lo pegas en KAL desde tu icono de inicio, donde están tus datos.",
    ],
  },
  {
    v: "27",
    titulo: "Favorito de Safari: leer el boleto desde tu casa",
    items: [
      "En Nuevo cupón hay un favorito para Safari. Con tu cupón abierto en la casa, lo tocas y KAL se abre con el boleto ya leído.",
      "Solo lee el texto que ves en pantalla (o el que seleccionaste): no ve contraseñas ni habla con la casa.",
      "También copia el boleto: si usas KAL desde el icono de inicio, ábrelo y toca 📋 Pegar.",
    ],
  },
  {
    v: "26",
    titulo: "Seguir jugador y fotos, sin cuadros de texto",
    items: [
      "＋ Seguir jugador abre una ventana que busca al jugador (API-Football y TheSportsDB), te deja tocar al correcto y lo guarda con su foto y su equipo o selección.",
      "📷 Cada jugador del marcador tiene botón para buscar o cambiar su foto. Los jugadores que sigues también aparecen en Logos → Jugadores.",
      "La búsqueda de fotos ya no se queda esperando: tiene límite de tiempo, prueba el apellido y nombre + apellido, y no usa cuadros de texto encadenados.",
      "Los códigos de selecciones (GER, ENG, DNK, NED, SWE, SCO…) ahora se enlazan con su selección en vez de «Equipo (GER)».",
    ],
  },
  {
    v: "25",
    titulo: "Escudos y fotos rediseñado",
    items: [
      "📋 Arriba verás cuántos clubes, selecciones, ligas y jugadores te faltan; toca uno y se abre solo con lo que falta.",
      "🗂️ Todo aparece retraído por defecto, separado en Clubes, Selecciones, Ligas y Jugadores.",
      "🔎 Cada sección tiene el filtro Faltan / Completos / Todos (por defecto Faltan), y al buscar se muestran todos.",
      "📏 Filas compactas: los que faltan traen un solo botón “＋ Buscar”; las demás opciones están en “⋯”.",
    ],
  },
  {
    v: "24",
    titulo: "Alias de equipos y partidos mejor encontrados",
    items: [
      "🔤 Si football-data.org no encuentra tu partido por el nombre, la ficha te muestra los partidos de ese día: toca el correcto y la app recuerda cómo llamas a cada equipo (alias).",
      "Los alias se usan solos en las siguientes consultas (y en el Analista), y se ven o quitan en Ajustes → Alias de equipos.",
      "Arreglo: ya no propone partidos que no tienen nada que ver (por ejemplo «Chelsea vs Leeds» para Mechelen vs Brugge).",
    ],
  },
  {
    v: "23.1",
    titulo: "Remates y suplente en la ficha del jugador",
    items: [
      "🎯 La ficha muestra por separado Remates, Remates y suplente, Remates a puerta y Remates a puerta y suplente, con la probabilidad y la cuota justa de cada línea.",
      "Tu cuota de un mercado “y suplente / incl. suplente” se compara con la sección con suplente (antes se comparaba con la de sin suplente).",
      "En la tabla de partidos aparece el nombre del suplente que anotaste.",
    ],
  },
  {
    v: "23",
    titulo: "Ficha del jugador",
    items: [
      "📇 Toca 📇 junto al nombre de un jugador (en el marcador o en Tus registros) para ver su ficha: probabilidad de cada línea de remates, remates a puerta, goles, tarjetas y paradas, con su cuota justa.",
      "🟨 🧤 Nuevos contadores por jugador en el marcador: Tarjetas y Paradas del portero. Se marcan solos al llegar a la línea y alimentan sus registros.",
      "Con suplente / sin suplente, y tu cuota comparada con la cuota justa (valor).",
      "Arreglo: un mercado de tarjetas de un jugador contaba las tarjetas de todo el partido; ahora cuenta solo las de ese jugador.",
    ],
  },
  {
    v: "22",
    titulo: "Resumen del partido rediseñado",
    items: [
      "📊 La pestaña Datos ahora es “Resumen”: pronóstico del modelo y marcador más probable arriba, probabilidad 1X2 en recuadros, goles esperados con barras y escudos, total de goles y mejores mercados (65 % o más).",
      "📈 Forma de los últimos 5 con chips G/E/P y escudos, tabla y enfrentamientos directos; “Tus mercados frente al modelo” sigue mostrando el valor de cada cuota.",
      "Los nombres y escudos son los de tu cupón, aunque la fuente tenga los equipos en otro orden.",
    ],
  },
  {
    v: "21.3",
    titulo: "Pestañas del partido y nombres de equipos",
    items: [
      "◎ La ficha del partido queda con las pestañas que sí aportan: Mercados, Datos y Cupones. Se quitaron Análisis, Estadísticas y Eventos, que dependían de un plan de pago y nunca traían datos.",
      "🔎 football-data.org ahora reconoce más nombres en inglés (Cologne, Munich, Wolves, Spurs…) y, si no encuentra el partido, explica por qué.",
      "🛡️ Cologne y otros equipos con nombre en inglés ya encuentran su escudo.",
    ],
  },
  {
    v: "21.2",
    titulo: "Revisión general",
    items: [
      "🧱 La app ya no se rompe con respaldos antiguos o datos incompletos (cupones sin partidos o partidos sin mercados).",
      "🌱 Nuevo comienzo y “Borrar cupones” ya no se deshacen solos con la sincronización: la nube no devuelve lo borrado.",
      "📴 Funciona sin conexión con todas las funciones nuevas.",
      "♿ Etiquetas enlazadas en los formularios, casillas y botones más grandes y mejor contraste en el tema claro.",
      "🧹 Limpieza: código sin uso eliminado y cabeceras de seguridad añadidas.",
    ],
  },
  {
    v: "21.1",
    titulo: "Corregir el resultado de un cupón",
    items: [
      "🛠 En Cupones guardados, cada cupón tiene “Corregir resultado”: ves todos sus mercados y cambias cualquiera (ganado, perdido, nulo o pendiente), o marcas todo ganado o todo pendiente.",
      "Sirve también para quitar un cash out puesto por error.",
      "Los cambios quedan en el historial de resultados y se pueden deshacer.",
    ],
  },
  {
    v: "21",
    titulo: "Nuevo comienzo",
    items: [
      "🌱 En Ajustes: “Empezar de cero con mi banca”. Guarda una copia, borra cupones, casas y movimientos, y deja la banca nueva con reglas claras.",
      "Conserva escudos, logos, banderas, fotos de jugadores y tus registros de partidos.",
      "Reglas sanas por defecto: unidad del 1 % de la banca, máximo 3 selecciones, pausa tras 2 perdidos seguidos y presupuesto mensual del 30 %.",
    ],
  },
  {
    v: "20.4",
    titulo: "Enlace de Doradobet",
    items: [
      "🔗 El enlace de “Compartir enlace” de Doradobet no trae el boleto (su web lo pide a un servicio privado). Si lo pegas, la app te avisa y te lleva al texto o a la captura.",
      "Lo más corto que sí funciona: copiar el texto del boleto y tocar 📋 Pegar, o 📷 Leer captura o PDF.",
    ],
  },
  {
    v: "20.1",
    titulo: "Leer el boleto desde un PDF",
    items: [
      "📄 “Leer captura o PDF” ahora acepta el PDF del boleto de Doradobet: toca 🖨️ en tu cupón → compartir → Guardar en Archivos, y elígelo en la app.",
      "Trae todo el boleto en una hoja (todos los partidos, cuota total, valor apostado, bono y ganancia), sin hacer scroll.",
    ],
  },
  {
    v: "20",
    titulo: "Captura de boletos y etiquetas de estrategia",
    items: [
      "📷 Leer captura: elige la imagen de tu boleto y el Analista la convierte en cupón (necesita tu código de acceso).",
      "📋 Pegar: pega el texto o la imagen que tengas copiada, con un toque.",
      "🏷️ Etiquetas de estrategia en cada cupón (Remates, Goles, Combinada…), sugeridas solas al leer el boleto.",
      "📊 En Estadísticas: acierto y rentabilidad por etiqueta.",
    ],
  },
  {
    v: "19",
    titulo: "Salud de tu banca y convertidor de cuotas",
    items: [
      "🩺 En Estadísticas: yield, últimos 20 cupones, caída máxima, rachas y cuánto estás por debajo de tu mejor momento.",
      "🧮 Convertidor de cuotas: decimal, americana, fraccional y probabilidad.",
      "📉 Margen de la casa: escribe las cuotas de un partido y ves cuánto se queda la casa y las probabilidades reales.",
    ],
  },
  {
    v: "18.1",
    titulo: "Goleadores y jugadores en el partido en vivo",
    items: [
      "＋ Seguir jugador: en el marcador en vivo puedes añadir a cualquier jugador (aunque no tenga mercado) y anotar sus remates, remates a puerta y goles.",
      "⚽ Cada jugador tiene su contador de Goles: al sumar uno también sube el marcador de su equipo; al restarlo se revierte.",
      "＋ Goleador siempre visible para anotar quién marcó.",
      "Todo alimenta los registros y promedios de cada jugador, y el Analista los usa.",
    ],
  },
  {
    v: "18",
    titulo: "Tus registros de equipos y jugadores",
    items: [
      "📒 Cada equipo o selección guarda lo que anotas: goles a favor y en contra, córners y tarjetas, con el promedio de sus últimos 5 partidos.",
      "👤 Cada jugador se liga al equipo con el que jugó (club o selección) y a la competición, con su promedio de remates y remates a puerta.",
      "⚽ En cada gol puedes anotar quién lo hizo; también cuenta como registro del jugador.",
      "🤖 El Analista recibe tus registros de los equipos y jugadores de cada cupón y los combina con la actualidad.",
      "Los verás en la ficha del partido → 📈 Datos y en Estadísticas.",
    ],
  },
  {
    v: "17",
    titulo: "El partido en vivo",
    items: [
      "⚽ Marcador por equipo: goles, córners y tarjetas de cada equipo, con el resultado en la cabecera y animación de gol.",
      "🏁 “Terminó el partido” confirma el marcador final y marca solos 1X2, doble oportunidad, ambos marcan y apuesta sin empate.",
      "🔗 “Empate o 2” y “Empate o Senegal” ya son un solo mercado.",
      "↩️ Toca de nuevo un estado marcado para desmarcarlo.",
      "🤖 “Analizar este partido” en la ficha; cada mercado muestra la probabilidad y la confianza del Analista.",
      "🏳️ Banderas automáticas para selecciones y búsqueda de logos en español e inglés.",
    ],
  },
  {
    v: "16.5",
    titulo: "Marcador en vivo y Analista en cada cupón",
    items: [
      "📊 Marcador en vivo por partido: goles, córners, tarjetas y, por jugador, Remates (tiros totales) y Remates a puerta, como en Sofascore. Toca el número para escribirlo.",
      "🔗 El mismo mercado en varios cupones se cuenta una sola vez y se marca solo al superarse.",
      "🧾 Lee el boleto antes de apostar y te pide valor apostado, bono y ganancia total.",
      "🤖 “Analizar este cupón ahora” en Nuevo cupón; el análisis se guarda dentro del cupón.",
      "✅ Cuando el cupón se resuelve, te dice si el Analista lo vio venir, y en Estadísticas ves su acierto.",
    ],
  },
  {
    v: "16",
    titulo: "Control, valor y datos",
    items: [
      "🛑 Antes de guardar un cupón: probabilidad real, partidos repetidos, selecciones de relleno y monto sugerido.",
      "🏦 Gestión de banca en Ajustes: unidad, límite de selecciones y pausa tras una racha.",
      "⭐ Confianza de 1 a 5 y motivo en cada cupón, con su rendimiento en Estadísticas.",
      "📈 Cuota de cierre por mercado y valor frente al cierre (CLV).",
      "🧮 Calculadora de valor y comparador de casas en el Analista.",
      "📊 Pestaña “Datos” en la ficha del partido: forma, tabla, enfrentamientos y modelo de goles.",
      "🤖 Analista: “Mi semana” y “Armar cupones”; la revisión usa tu riesgo calculado.",
      "🛟 Copias automáticas en el teléfono, restaurables desde Ajustes.",
    ],
  },
  {
    v: "15",
    titulo: "Mudanza a Cloudflare",
    items: [
      "☁️ La app ahora vive en Cloudflare: sin límite de publicaciones.",
      "🔔 Avisos de partidos rehechos para Cloudflare.",
      "🧹 Estadísticas: una sola Champions/Europa/Conference/Nations y cuota de BetBuilder sin inflar.",
    ],
  },
];
function showNews() {
  document.querySelector(".news-wrap")?.remove();
  const w = document.createElement("div");
  w.className = "news-wrap";
  w.setAttribute("role", "dialog");
  w.setAttribute("aria-modal", "true");
  w.setAttribute("aria-label", "Novedades");
  w.innerHTML =
    '<div class="news-sheet"><h2>🆕 Novedades</h2>' +
    NOVEDADES.map(
      (n) =>
        "<section><h3>Versión " +
        esc(n.v) +
        " · " +
        esc(n.titulo) +
        "</h3><ul>" +
        n.items.map((i) => "<li>" + esc(i) + "</li>").join("") +
        "</ul></section>",
    ).join("") +
    '<button type="button" class="btn gold" data-news-close>Entendido</button></div>';
  document.body.appendChild(w);
}
function maybeShowNews() {
  const seen = readLS("kal_version_vista");
  writeLS("kal_version_vista", APP_VERSION);
  if (seen === APP_VERSION) return;
  // A quien abre la app por primera vez (sin datos) no se le muestra.
  if (!seen && !db.coupons.length) return;
  showNews();
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-news-close]") || e.target.classList?.contains("news-wrap")) {
    document.querySelector(".news-wrap")?.remove();
    return;
  }
  if (e.target.closest("[data-news-open]")) return showNews();
  const r = e.target.closest("[data-snap-restore]");
  if (r) return restoreSnapshot(r.dataset.snapRestore).then(renderSnapshotBox);
  const d = e.target.closest("[data-snap-download]");
  if (d) return downloadSnapshot(d.dataset.snapDownload);
  if (e.target.closest("[data-snap-now]"))
    snapshotNow("Copia manual").then((s) => {
      toast(s ? "Copia creada." : "No hay datos que copiar.");
      renderSnapshotBox();
    });
});
