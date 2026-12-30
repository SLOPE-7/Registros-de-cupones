// Espacio en el teléfono: el navegador da unos 5 MB para los datos de la app.
// La limpieza quita solo lo que no se usa (nunca cupones, resultados, escudos ni fotos en uso):
// - el texto original pegado de los cupones ya liquidados (se conserva en los 40 más recientes y en los
//   pendientes, que es lo que usa la detección de la casa por formato);
// - el historial largo de "deshacer" de cupones, que guarda copias completas;
// - el progreso de mercados que ya no existen y las imágenes subidas que nadie usa;
// - búsquedas de escudos guardadas en caché.
"use strict";

const STORAGE_LIMIT = 5 * 1024 * 1024; // estimación prudente del límite del navegador
const KEEP_RAW = 40;

function storageUsage() {
  let chars = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      chars += k.length + (localStorage.getItem(k) || "").length;
    }
  } catch {}
  const bytes = chars * 2; // el navegador guarda el texto a 2 bytes por carácter
  return { bytes, percent: Math.min(100, Math.round((bytes / STORAGE_LIMIT) * 100)) };
}
const fmtSize = (b) =>
  b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";

// Devuelve cuántos bytes liberó. Con deep=true también vacía la caché de búsquedas.
function compactData(deep = false, ya = true) {
  if (kalDbPending) return 0;
  const before = storageUsage().bytes;
  const keep = new Set(db.coupons.slice(0, KEEP_RAW).map((c) => c.id));
  db.coupons.forEach((c) => {
    if (c.raw && !keep.has(c.id) && calcCoupon(c).status !== "pending") delete c.raw;
  });
  if ((db.actionHistory || []).length > 20) db.actionHistory = db.actionHistory.slice(-20);
  // Progreso de mercados que ya no están en ningún cupón
  const liveKeys = new Set();
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => f.markets.forEach((m) => liveKeys.add(marketKey(f, m)))),
  );
  Object.keys(db.progress || {}).forEach((k) => {
    if (!liveKeys.has(k)) delete db.progress[k];
  });
  // Marcador de partidos que ya no están en ningún cupón
  const liveFixtures = new Set(db.coupons.flatMap((c) => c.fixtures.map((f) => fixtureKey(f))));
  Object.keys(db.stats || {}).forEach((k) => {
    if (!liveFixtures.has(k)) delete db.stats[k];
  });
  // Imágenes subidas que ya nadie usa
  try {
    const used = new Set();
    const mark = (v) => typeof v === "string" && v.startsWith("kalimg:") && used.add(v.slice(7));
    Object.values(readCrestDirectory()).forEach((x) => {
      mark(x?.url);
      mark(x?.photo);
    });
    db.coupons.forEach((c) =>
      c.fixtures.forEach((f) => ["homeCrest", "awayCrest", "leagueCrest"].forEach((k) => mark(f[k]))),
    );
    Object.values(db.progress || {}).forEach((p) => mark(p?.sub?.photo));
    Object.values(db.stats || {}).forEach((s) =>
      Object.values(s?.players || {}).forEach((p) => mark(p?.sub?.photo)),
    );
    const images = { ...localImages() };
    let removed = false;
    Object.keys(images).forEach((id) => {
      if (!used.has(id)) {
        delete images[id];
        removed = true;
      }
    });
    if (removed) localStorage.setItem(IMG_STORE, JSON.stringify(images));
  } catch {}
  if (deep) {
    try {
      localStorage.removeItem(CREST_CACHE);
    } catch {}
  }
  try {
    // V138 · Al abrir no se comprime al instante (congelaba la pantalla): se guarda un momento después.
    writeDbLocal(ya);
  } catch {}
  return Math.max(0, before - storageUsage().bytes);
}

// ---------- V46 · Liberar espacio de verdad ----------
// Imágenes subidas antes a 192 px: se vuelven a guardar a 112 px (se ven igual en la app, ocupan ~3 veces menos).
async function shrinkStoredImages(max = 112) {
  const map = { ...localImages() };
  let changed = 0;
  for (const [id, url] of Object.entries(map)) {
    if (typeof url !== "string" || !url.startsWith("data:image/") || url.length < 14000) continue;
    try {
      const img = await new Promise((ok, ko) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = ko;
        i.src = url;
      });
      const big = Math.max(img.naturalWidth, img.naturalHeight);
      if (!big || big <= max) continue;
      const k = max / big,
        w = Math.max(1, Math.round(img.naturalWidth * k)),
        h = Math.max(1, Math.round(img.naturalHeight * k)),
        cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      cv.getContext("2d").drawImage(img, 0, 0, w, h);
      const webp = cv.toDataURL("image/webp", 0.86),
        out = webp.startsWith("data:image/webp") ? webp : cv.toDataURL("image/png");
      if (out.length < url.length * 0.9) {
        map[id] = out;
        changed++;
      }
    } catch {}
  }
  if (changed) {
    try {
      localStorage.setItem(IMG_STORE, JSON.stringify(map));
    } catch {
      return 0;
    }
  }
  return changed;
}
// Lista de jugadores de ESPN de cada partido: se quedan solo los que hicieron algo (tiros, gol, asistencia,
// tarjeta) y los tuyos. Los demás (0 en todo) no se muestran en ningún lado.
function trimOfficialPlayers() {
  let n = 0;
  Object.entries(db.stats || {}).forEach(([fk, st]) => {
    const of = st?.oficial;
    if (!Array.isArray(of?.jugadores) || of.recortado) return;
    let mine = [];
    try {
      mine = [...statsPlayers(fk).values()].filter((e) => e.lines || e.tracked).map((e) => e.name);
    } catch {}
    const list = of.jugadores.map((j) => ({ ...j, nombre: j.n, lado: j.l })),
      keep = new Set(mine.map((name) => ofFindPlayer(list, name)?.n).filter(Boolean));
    const before = of.jugadores.length;
    of.jugadores = of.jugadores
      .filter((j) => keep.has(j.n) || ["g", "a", "ti", "p", "am", "r"].some((x) => (j[x] || 0) > 0))
      .map(({ t, ...j }) => j);
    of.recortado = 1;
    n += before - of.jugadores.length;
  });
  return n;
}
// Cuánto ocupa cada cosa (para mostrarlo en Ajustes).
function storageParts() {
  const len = (k) => {
    try {
      return (localStorage.getItem(k) || "").length * 2;
    } catch {
      return 0;
    }
  };
  return [
    ["🖼️ Imágenes subidas", len(IMG_STORE)],
    [
      "🎟️ Cupones y estadísticas" +
        (String(localStorage.getItem(KEY) || "").startsWith(LZ_MARK) ? " (comprimidos)" : ""),
      len(KEY),
    ],
    ["🛡️ Escudos y fotos", typeof CREST_DIR !== "undefined" ? len(CREST_DIR) : 0],
  ].filter(([, b]) => b > 20000);
}
async function freeSpaceNow() {
  const before = storageUsage().bytes;
  const img = await shrinkStoredImages();
  const trimmed = trimOfficialPlayers();
  compactData(true);
  const freed = Math.max(0, before - storageUsage().bytes);
  return { freed, img, trimmed };
}

function renderStorageBox() {
  const el = $("storageBox");
  if (!el) return;
  const u = storageUsage(),
    level = u.percent >= 85 ? "over" : u.percent >= 60 ? "warn" : "ok";
  el.innerHTML =
    '<div class="storage-row"><span><b>' +
    fmtSize(u.bytes) +
    "</b> de ~5 MB · " +
    db.coupons.length +
    " cupones</span><span>" +
    u.percent +
    "%</span></div>" +
    '<div class="budget-bar storage-bar is-' +
    level +
    '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
    u.percent +
    '"><i style="width:' +
    Math.max(2, u.percent) +
    '%"></i></div>' +
    '<p class="small muted">' +
    (level === "ok"
      ? "✓ Hay espacio de sobra."
      : level === "warn"
        ? "⚠️ Se está llenando. La app limpia sola lo que no se usa."
        : "⛔ Casi lleno: libera espacio y descarga un respaldo.") +
    " La limpieza no borra cupones, resultados, escudos ni fotos en uso.</p>" +
    (level === "ok"
      ? ""
      : '<ul class="storage-parts">' +
        storageParts()
          .map(([n, b]) => "<li><span>" + n + "</span><b>" + fmtSize(b) + "</b></li>")
          .join("") +
        "</ul>") +
    '<button type="button" class="btn" data-compact>🧹 Liberar espacio ahora</button>';
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-compact]");
  if (!b) return;
  b.disabled = true;
  b.textContent = "Liberando…";
  const r = await freeSpaceNow();
  renderStorageBox();
  renderAll();
  toast(
    r.freed > 1024
      ? "Liberé " +
          fmtSize(r.freed) +
          (r.img ? " · " + r.img + " imágenes más livianas" : "") +
          (r.trimmed ? " · " + r.trimmed + " jugadores sin datos" : "") +
          "."
      : "Ya estaba todo limpio. Lo que queda son tus cupones e imágenes en uso.",
  );
});

// Limpieza automática al abrir cuando hay muchos cupones o el espacio pasa del 60 %.
function autoCompact() {
  if (db.coupons.length > KEEP_RAW + 10 || storageUsage().percent >= 60) compactData(false, false);
  // Una vez (V46): imágenes a 112 px y listas de ESPN recortadas.
  try {
    if (localStorage.getItem("kal_espacio_v46")) return;
  } catch {
    return;
  }
  setTimeout(async () => {
    const r = await freeSpaceNow().catch(() => null);
    if (!r) return;
    try {
      localStorage.setItem("kal_espacio_v46", "1");
    } catch {}
    save();
    renderStorageBox();
  }, 2500);
}
