// V113 · 🔄 Sincronizar iPhone ↔ tablet (u otro dispositivo) por el servidor de KAL.
// - En un dispositivo: Ajustes → «🔄 Sincronizar» → «Crear código». En el otro: «Unir con mi código».
// - Tus datos (cupones, casas, movimientos, estadísticas, escudos) se comprimen y se CIFRAN aquí (AES-GCM) con una
//   clave que sale del código; el servidor solo guarda el bloque cifrado y no puede leerlo. Sin el código no hay
//   forma de pedirlo.
// - Se junta con la misma regla que la nube de Supabase (mergeDatabases): gana lo editado más recientemente y lo
//   borrado se borra en los dos. Para que un cambio tuyo nunca pierda frente a la copia del servidor, antes de
//   sincronizar se marca con la hora todo lo que cambió desde la última vez (aunque esa pantalla no lo marcara).
// - Cuándo: al abrir, al volver a KAL, cada minuto mientras está abierta (solo pregunta la versión: casi no gasta
//   datos) y unos segundos después de guardar. Sin conexión no hace nada y se pone al día después.
// No borra nada de lo que ya tienes: si los dos dispositivos tienen cupones distintos, quedan todos en los dos.
"use strict";

const SY_KEY = "kal_sync_v1",
  SY_MAPA = "kal_sync_mapa_v1",
  SY_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789",
  SY_TIPOS = ["coupons", "houses", "transactions", "aiPicks", "predLog"];
let syOcupado = false,
  // Al abrir se compara siempre: lo guardado la última vez pudo no alcanzar a subirse.
  sySucio = true,
  syTimer = null,
  syEstado = null,
  syVerCodigo = false;

function syCfg() {
  try {
    return JSON.parse(localStorage.getItem(SY_KEY) || "null");
  } catch {
    return null;
  }
}
function syGuardarCfg(c) {
  try {
    if (c) localStorage.setItem(SY_KEY, JSON.stringify(c));
    else localStorage.removeItem(SY_KEY);
  } catch {}
}
function syNuevoCodigo() {
  // 24 letras de 32 posibles = 120 bits al azar (256 es múltiplo de 32: todas igual de probables).
  const b = crypto.getRandomValues(new Uint8Array(24));
  return [...b]
    .map((x) => SY_ABC[x % 32])
    .join("")
    .match(/.{4}/g)
    .join("-");
}
function syNorm(t) {
  const s = String(t || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (s.length !== 24 || [...s].some((ch) => !SY_ABC.includes(ch))) return null;
  return s.match(/.{4}/g).join("-");
}
const syHex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");
async function syDerivar(codigo) {
  const enc = new TextEncoder(),
    c = codigo.replace(/-/g, "");
  const id = syHex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("kal-sync-id:" + c))));
  const kb = await crypto.subtle.digest("SHA-256", enc.encode("kal-sync-key:" + c));
  const key = await crypto.subtle.importKey("raw", kb, "AES-GCM", false, ["encrypt", "decrypt"]);
  return { id, key };
}
function syB64(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000)
    s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function syDeB64(t) {
  const s = atob(t),
    u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
async function syCifrar(key, obj) {
  const plano = LZString.compressToUint8Array(JSON.stringify(obj)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plano));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return syB64(out);
}
async function syDescifrar(key, t) {
  const u = syDeB64(t);
  const pl = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.subarray(0, 12) }, key, u.subarray(12)),
  );
  return JSON.parse(LZString.decompressFromUint8Array(pl));
}
function syPaquete() {
  const ls = (k, d) => {
    try {
      return localStorage.getItem(k) || d;
    } catch {
      return d;
    }
  };
  return {
    v: 1,
    db,
    logos: {
      dir: ls(CREST_DIR, "{}"),
      hidden: ls(LOGO_HIDDEN, "[]"),
      trash: ls(LOGO_TRASH, "{}"),
      images: ls(IMG_STORE, "{}"),
    },
  };
}

// Huella de lo que se sincroniza, sin lo que es solo de este dispositivo y sin depender del orden: si coincide con
// la del servidor no hay nada que subir (evita que dos dispositivos se pasen la misma copia una y otra vez).
function syCanon(v) {
  if (Array.isArray(v)) {
    const xs = v.map(syCanon);
    return "[" + xs.sort().join(",") + "]";
  }
  if (v && typeof v === "object")
    return (
      "{" +
      Object.keys(v)
        .filter((k) => v[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + syCanon(v[k]))
        .join(",") +
      "}"
    );
  return JSON.stringify(v ?? null);
}
async function syHuella(d) {
  const { savedAt, actionHistory, ...resto } = d || {};
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(syCanon(resto)));
  return syHex(new Uint8Array(h)).slice(0, 32);
}

// Lo que cambió aquí desde la última sincronización lleva la hora de ahora: así gana frente a la copia del servidor.
function syFnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
const syHashItem = (x) => {
  const { updated, ...resto } = x || {};
  return syFnv(JSON.stringify(resto));
};
function syLeerMapa() {
  try {
    return JSON.parse(localStorage.getItem(SY_MAPA) || "null");
  } catch {
    return null;
  }
}
function syMarcarCambios() {
  const mapa = syLeerMapa();
  if (!mapa) return 0;
  const ahora = new Date().toISOString();
  let n = 0;
  for (const t of SY_TIPOS)
    for (const x of db[t] || []) {
      const prev = mapa[t]?.[x?.id];
      if (prev && prev !== syHashItem(x)) {
        x.updated = ahora;
        n++;
      }
    }
  return n;
}
function syRecordarMapa() {
  const mapa = {};
  for (const t of SY_TIPOS)
    mapa[t] = Object.fromEntries((db[t] || []).filter((x) => x?.id).map((x) => [x.id, syHashItem(x)]));
  try {
    localStorage.setItem(SY_MAPA, JSON.stringify(mapa));
  } catch {}
}

// Junta la copia del servidor con la de aquí. La del servidor va primero: si algo tiene la misma hora en los dos,
// queda la del servidor (los cambios de aquí ya llevan la hora nueva por syMarcarCambios).
function syAplicar(p) {
  const local = db;
  const m = mergeDatabases(p.db || {}, local);
  m.actionHistory = local.actionHistory || [];
  m.coupons = sanitizeCoupons(m.coupons);
  db = m;
  if (p.logos && typeof mergeLogoStores === "function") mergeLogoStores(p.logos);
  writeDbLocal(true);
  if (typeof queueMirror === "function") queueMirror();
  try {
    renderAll();
  } catch {}
}
async function syPost(body) {
  const r = await fetch("/api/sync", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (r.status === 409) return { conflicto: true, version: d.version };
  if (!r.ok) throw Error(d.error || "El servidor de sincronización no respondió.");
  return d;
}

async function syncNow(motivo = "") {
  const cfg = syCfg();
  if (!cfg?.codigo || syOcupado || (typeof kalDbPending !== "undefined" && kalDbPending))
    return { omitido: true };
  if (!navigator.onLine) return { omitido: true, sinRed: true };
  syOcupado = true;
  try {
    const { id, key } = await syDerivar(cfg.codigo);
    for (let intento = 0; intento < 4; intento++) {
      const r = await syPost({ accion: "leer", id, version: cfg.version });
      // Nada nuevo en el servidor y nada guardado aquí: no hay que hacer nada más.
      if (r.igual && !sySucio && cfg.huella) {
        syEstado = { at: Date.now(), ok: true };
        return { ok: true, igual: true };
      }
      syMarcarCambios();
      sySucio = false;
      let huellaServidor = r.igual ? cfg.huella : null;
      let trajo = false;
      if (!r.igual && r.datos) {
        const p = await syDescifrar(key, r.datos);
        huellaServidor = await syHuella(p.db);
        syAplicar(p);
        trajo = true;
        cfg.version = r.version;
      }
      const huellaLocal = await syHuella(db);
      if (huellaLocal === huellaServidor) {
        Object.assign(cfg, { huella: huellaLocal, version: r.version, at: Date.now() });
        syGuardarCfg(cfg);
        syRecordarMapa();
        syEstado = { at: Date.now(), ok: true, trajo };
        return { ok: true, trajo };
      }
      const datos = await syCifrar(key, syPaquete());
      const s = await syPost({ accion: "subir", id, base: r.version || 0, datos });
      if (s.conflicto) {
        // Otro dispositivo subió justo antes: se vuelve a leer todo y se junta otra vez.
        cfg.version = -1;
        continue;
      }
      Object.assign(cfg, { huella: huellaLocal, version: s.version, at: Date.now() });
      syGuardarCfg(cfg);
      syRecordarMapa();
      syEstado = { at: Date.now(), ok: true, trajo, subio: true };
      return { ok: true, trajo, subio: true };
    }
    throw Error("Los dos dispositivos guardaron a la vez; se reintentará en un momento.");
  } catch (e) {
    syEstado = { at: Date.now(), error: e?.message || "No se pudo sincronizar." };
    return { error: syEstado.error };
  } finally {
    syOcupado = false;
    syPintar();
  }
}
function syProgramar(ms) {
  if (!syCfg()?.codigo) return;
  clearTimeout(syTimer);
  syTimer = setTimeout(() => syncNow("auto"), ms);
}
if (typeof save === "function") {
  const sySaveOriginal = save;
  save = function (...a) {
    const r = sySaveOriginal.apply(this, a);
    if (r !== false && syCfg()?.codigo) {
      sySucio = true;
      // Unos segundos después del último guardado (si guardas varias cosas seguidas, se sube una sola vez).
      syProgramar(8000);
    }
    return r;
  };
}

// ---------- Ajustes → 🔄 Sincronizar ----------
const syHace = (at) => {
  const m = Math.max(0, Math.round((Date.now() - at) / 60000));
  return m < 1 ? "hace un momento" : m < 60 ? "hace " + m + " min" : "hace " + Math.round(m / 60) + " h";
};
function syHtml() {
  const cfg = syCfg();
  if (!cfg?.codigo)
    return (
      "<b>🔄 Sincronizar con otro dispositivo</b>" +
      '<p class="small muted">Tus cupones, casas, movimientos y escudos iguales en el iPhone y la tablet. ' +
      "Se cifran en este dispositivo antes de subir: el servidor no puede leerlos.</p>" +
      '<button type="button" class="btn gold" data-sy-crear>Crear código en este dispositivo</button>' +
      '<p class="small muted" style="margin:10px 0 4px">¿Ya creaste un código en el otro? Escríbelo aquí:</p>' +
      '<div class="sy-unir"><input class="input" id="syCodigo" autocomplete="off" autocapitalize="characters" ' +
      'spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX">' +
      '<button type="button" class="btn" data-sy-unir>Unir</button></div>'
    );
  const e = syEstado;
  const estado = syOcupado
    ? "⏳ Sincronizando…"
    : e?.error
      ? "⚠️ " + e.error
      : cfg.at
        ? "✅ Sincronizado " + syHace(cfg.at)
        : "⏳ Aún no se sincroniza";
  const visible = syVerCodigo ? cfg.codigo : cfg.codigo.slice(0, 4) + "-••••-••••-••••-••••-••••";
  return (
    "<b>🔄 Sincronizar con otro dispositivo</b>" +
    '<p class="small sy-estado">' +
    esc(estado) +
    "</p>" +
    '<div class="sy-codigo"><code>' +
    esc(visible) +
    '</code><button type="button" class="btn sm" data-sy-ver>' +
    (syVerCodigo ? "Ocultar" : "Ver") +
    '</button><button type="button" class="btn sm" data-sy-copiar>Copiar</button></div>' +
    '<p class="small muted">En el otro dispositivo: Ajustes → 🔄 Sincronizar → escribe este código y toca «Unir». ' +
    "No lo compartas: con él se pueden ver tus datos.</p>" +
    '<div class="sy-botones"><button type="button" class="btn sm gold" data-sy-ahora>Sincronizar ahora</button>' +
    '<button type="button" class="btn sm" data-sy-salir>Desvincular este dispositivo</button></div>'
  );
}
function syPintar() {
  const el = $("syncBox");
  if (el) el.innerHTML = syHtml();
}
if (typeof renderSnapshotBox === "function") {
  const syRenderOriginal = renderSnapshotBox;
  renderSnapshotBox = async function (...a) {
    const r = await syRenderOriginal.apply(this, a);
    const snap = $("snapshotBox");
    if (snap && !$("syncBox"))
      snap.insertAdjacentHTML("beforebegin", '<div class="sy-box" id="syncBox"></div>');
    syPintar();
    return r;
  };
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest(
    "[data-sy-crear],[data-sy-unir],[data-sy-ver],[data-sy-copiar],[data-sy-ahora],[data-sy-salir]",
  );
  if (!b) return;
  if (b.hasAttribute("data-sy-ver")) {
    syVerCodigo = !syVerCodigo;
    return syPintar();
  }
  if (b.hasAttribute("data-sy-copiar")) {
    try {
      await navigator.clipboard.writeText(syCfg()?.codigo || "");
      toast("Código copiado.");
    } catch {
      syVerCodigo = true;
      syPintar();
      toast("Mantén presionado el código para copiarlo.");
    }
    return;
  }
  if (b.hasAttribute("data-sy-salir")) {
    if (!confirm("¿Desvincular este dispositivo? Tus datos de aquí se quedan; solo deja de sincronizarse."))
      return;
    syGuardarCfg(null);
    try {
      localStorage.removeItem(SY_MAPA);
    } catch {}
    syEstado = null;
    return syPintar();
  }
  if (b.hasAttribute("data-sy-crear")) syGuardarCfg({ codigo: syNuevoCodigo(), version: 0 });
  if (b.hasAttribute("data-sy-unir")) {
    const c = syNorm($("syCodigo")?.value);
    if (!c) return toast("Ese código no es válido: son 24 letras y números (como XXXX-XXXX-…).");
    syGuardarCfg({ codigo: c, version: -1 });
  }
  b.disabled = true;
  syPintar();
  const r = await syncNow("manual");
  if (r?.error) toast("⚠️ " + r.error);
  else if (r?.trajo) toast("🔄 Datos del otro dispositivo traídos y juntados con los de aquí.");
  else if (r?.ok) toast("🔄 Sincronizado.");
});

// ---------- Automático ----------
if (!navigator.webdriver) {
  const syArranque = () => {
    if (typeof kalDbPending !== "undefined" && kalDbPending) return setTimeout(syArranque, 1000);
    syncNow("abrir");
  };
  setTimeout(syArranque, 3000);
  setInterval(() => document.visibilityState === "visible" && syncNow("minuto"), 60000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") syProgramar(1000);
    else if (sySucio) syncNow("salir");
  });
  addEventListener("online", () => syProgramar(2000));
}
