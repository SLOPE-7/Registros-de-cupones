// Núcleo: claves de almacenamiento, estado global (db), utilidades ($, esc, uid, toast, money) y guardado.
"use strict";
const KEY = "kal_coupon_organizer_v2",
  OLD = "kal_coupon_organizer_v1",
  DRAFT = "kal_coupon_v2_draft";
const $ = (id) => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
// Deja los cupones en una forma segura: un respaldo antiguo o una fusión de la nube puede traer cupones sin
// lista de partidos, partidos sin lista de mercados o mercados sin estado, y eso rompía las pantallas.
function sanitizeCoupons(list) {
  return (Array.isArray(list) ? list : [])
    .filter((c) => c && typeof c === "object")
    .map((c) => {
      if (!c.id) c.id = uid();
      c.fixtures = (Array.isArray(c.fixtures) ? c.fixtures : [])
        .filter((f) => f && typeof f === "object")
        .map((f) => {
          f.markets = (Array.isArray(f.markets) ? f.markets : []).filter((m) => m && typeof m === "object");
          f.markets.forEach((m) => {
            if (!m.settlement) m.settlement = "pending";
          });
          return f;
        });
      return c;
    });
}
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
let db = { coupons: [], houses: [], transactions: [], resultHistory: [], actionHistory: [] },
  draftSelections = [],
  draftDuplicateCount = 0,
  activeView = "home",
  editingCouponId = null,
  calendarMatchRefs = [],
  marketMatchRefs = [],
  currentMatchRef = null,
  matchActiveTab = "markets",
  matchPlayerPhotos = {},
  playerBetRefs = {},
  pageScrollBeforeModal = 0,
  modalBodyStyles = null;
function toast(s) {
  const el = $("toast");
  el.textContent = s;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 2600);
}
function money(n) {
  return (
    "L " + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}
const cleanTeamLogo = (s) =>
  String(s || "")
    .replace(/\s+/g, " ")
    .replace(/\s*\(.*?\)\s*$/, "")
    .replace(/\bcompetitor\s+logo\b/gi, "")
    .replace(/^[\s:|•·-]+|[\s:|•·-]+$/g, "")
    .trim();
const validTeamLogo = (s) => {
  const t = cleanTeamLogo(s);
  return (
    !!t && !/^(?:logo|competitor|competitor logo|vs\.?|v)$/i.test(t) && !/^[0-9]+(?:[.,][0-9]+)?$/.test(t)
  );
};
// ---------- Guardado en el teléfono (V47: comprimido cuando los datos son grandes) ----------
// El navegador da ~5 MB. Con muchos cupones, los datos se guardan comprimidos (LZ, ~5-10 veces menos).
// Comprimir tarda unos cientos de ms: se hace un momento después del último cambio y al salir de la app; mientras,
// los datos ya están en la copia del teléfono (IndexedDB) que se guarda en cada cambio.
const LZ_MARK = "LZ1:",
  LZ_FROM = 1500000; // caracteres de JSON a partir de los que se comprime
let dbLzTimer = null;
// V48 · Si ni comprimidos caben, los datos viven en el almacenamiento grande del teléfono (IndexedDB) y aquí
// solo queda una nota {"enIdb":true}. Mientras se cargan al abrir (kalDbPending) NO se guarda nada: así nunca se
// escribe una base vacía encima de tus datos.
var kalDbPending = false;
function readDbStorage(raw) {
  if (!raw) return null;
  if (raw.startsWith(LZ_MARK)) return JSON.parse(LZString.decompressFromUTF16(raw.slice(LZ_MARK.length)));
  return JSON.parse(raw);
}
function flushDbCompressed() {
  clearTimeout(dbLzTimer);
  dbLzTimer = null;
  if (kalDbPending) return false;
  try {
    localStorage.setItem(KEY, LZ_MARK + LZString.compressToUTF16(JSON.stringify(db)));
    return true;
  } catch {
    return useBigStorage();
  }
}
// now=true: escribe ya (al arrancar, restaurar, sincronizar); si no, la versión comprimida espera 700 ms.
function useBigStorage() {
  if (typeof mirrorNow !== "function") return false;
  mirrorNow().catch(() => {});
  try {
    localStorage.setItem(KEY, JSON.stringify({ enIdb: true, savedAt: db.savedAt || null }));
  } catch {}
  if (!useBigStorage.told) {
    useBigStorage.told = true;
    toast("📦 Tus datos ahora se guardan en el almacenamiento grande del teléfono (sin límite de 5 MB).");
  }
  return true;
}
function writeDbLocal(now = false) {
  if (kalDbPending) return false;
  const s = JSON.stringify(db);
  if (s.length < LZ_FROM) {
    try {
      localStorage.setItem(KEY, s);
      clearTimeout(dbLzTimer);
      return true;
    } catch {}
  }
  if (now) return flushDbCompressed();
  clearTimeout(dbLzTimer);
  dbLzTimer = setTimeout(flushDbCompressed, 700);
  return true;
}
addEventListener("pagehide", () => dbLzTimer && flushDbCompressed());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && dbLzTimer) flushDbCompressed();
});
function save() {
  if (kalDbPending) return false; // aún cargando del almacenamiento grande
  db.savedAt = new Date().toISOString();
  if (typeof queueMirror === "function") queueMirror();
  if (!writeDbLocal()) {
    if (cloudSession) queueCloudSync();
    return false;
  }
  try {
    localStorage.setItem(DRAFT, $("raw").value);
  } catch (e) {}
  if (cloudSession) queueCloudSync();
  return true;
}
function parseMoney(s) {
  if (!s) return null;
  let v = String(s).replace(/[L$\s]/gi, "");
  const comma = v.lastIndexOf(","),
    dot = v.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const last = Math.max(comma, dot),
      tail = v.length - last - 1;
    v = tail <= 2 ? v.slice(0, last).replace(/[,.]/g, "") + "." + v.slice(last + 1) : v.replace(/[,.]/g, "");
  } else if (comma >= 0) {
    const tail = v.length - comma - 1;
    v = tail === 1 || tail === 2 ? v.replace(",", ".") : v.replace(/,/g, "");
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Imágenes subidas desde el teléfono. Se guardan UNA vez aquí (id → imagen) y en escudos, fotos y partidos
// solo se guarda la referencia corta "kalimg:<id>" (antes la imagen entera se copiaba en cada partido).
const IMG_STORE = "kal_images_v1";
let localImagesRaw = null,
  localImagesMap = {};
function localImages() {
  let raw = null;
  try {
    raw = localStorage.getItem(IMG_STORE);
  } catch {}
  if (raw !== localImagesRaw) {
    localImagesRaw = raw;
    try {
      localImagesMap = JSON.parse(raw || "{}") || {};
    } catch {
      localImagesMap = {};
    }
  }
  return localImagesMap;
}
function storeLocalImage(dataUrl) {
  const map = { ...localImages() };
  const same = Object.entries(map).find(([, v]) => v === dataUrl);
  if (same) return "kalimg:" + same[0];
  const id = uid();
  map[id] = dataUrl;
  localStorage.setItem(IMG_STORE, JSON.stringify(map)); // si no hay espacio lanza un error que ve quien llama
  return "kalimg:" + id;
}
// Convierte una referencia "kalimg:<id>" en la imagen; cualquier otra dirección se devuelve igual.
function resolveImage(url) {
  const u = String(url || "");
  return u.startsWith("kalimg:") ? localImages()[u.slice(7)] || "" : u;
}

// V123 · «Cupón 20/12/2026» ya dice «Cupón»: no se repite en avisos y tarjetas.
function cuponTxt(nombre) {
  const n = String(nombre || "").trim() || "sin nombre";
  return /^cup[oó]n\b/i.test(n) ? n : "Cupón " + n;
}

// V124 · Siglas en los avisos de la app, con la misma regla que el servidor (servidor/vivo.mjs → sigla):
// «Union Saint-Gilloise» → USG, «Club Brugge KV» → BRU, «Al Nassr FC» → NAS, «Atlético Madrid» → ATM.
const SIGLA_RELLENO = new Set(
  "fc cf cd sd ud ad sc ca ac as ss afc club de del la el uniao união deportivo futbol fútbol calcio al kv sv fk sk nk bk if".split(
    " ",
  ),
);
function siglaTxt(nombre) {
  const ws = String(nombre || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const util = ws.filter((w) => !SIGLA_RELLENO.has(w.toLowerCase()) && !/^\d+$/.test(w));
  const b = util.length ? util : ws;
  if (!b.length) return "?";
  if (b.length === 2 && /^atletico$/i.test(b[0])) return ("AT" + b[1][0]).toUpperCase();
  const t =
    b.length >= 3
      ? b
          .slice(0, 3)
          .map((w) => w[0])
          .join("")
      : b.length === 2
        ? b[0][0] + b[1].slice(0, 2)
        : b[0].slice(0, 3);
  return t.toUpperCase();
}
const vsCorto = (f) => `${siglaTxt(f.home)} vs ${siglaTxt(f.away)}`;
