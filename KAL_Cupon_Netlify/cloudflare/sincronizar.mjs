// V113 · 🔄 Sincronización entre tus dispositivos (iPhone ↔ tablet) por el servidor de KAL.
// - La app cifra tus datos ANTES de subirlos (AES-GCM con una clave que sale de tu código de sincronización y nunca
//   llega aquí). El servidor solo guarda un bloque cifrado y un número de versión: no puede leer tus cupones.
// - El id del espacio es un SHA-256 del código (64 hex): sin el código no se puede pedir ni pisar nada.
// - Cada espacio vive en su propio Durable Object ("sync:<id>"). Subir solo vale si la app parte de la última versión
//   (base === versión actual); si otro dispositivo subió antes, responde 409 y la app junta y vuelve a intentar.
// - El bloque se guarda en partes de 100 000 caracteres (límite de tamaño por valor del almacenamiento).

const PARTE = 100000,
  MAX = 20_000_000;
const headers = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });
export const idValido = (id) => typeof id === "string" && /^[0-9a-f]{64}$/.test(id);

// `store`: get/put/delete (el almacenamiento del Durable Object del espacio). Se llama dentro de un solo método del
// objeto, así que leer la versión y escribir no se mezclan con otra subida.
export async function syncLeer(store, version) {
  const meta = (await store.get("meta")) || { version: 0 };
  if (!meta.version) return { version: 0 };
  if (Number(version) === meta.version) return { version: meta.version, igual: true, savedAt: meta.savedAt };
  const partes = [];
  for (let i = 0; i < meta.partes; i++) partes.push((await store.get("p" + i)) || "");
  return { version: meta.version, savedAt: meta.savedAt, datos: partes.join("") };
}
export async function syncSubir(store, base, datos, now = Date.now()) {
  const meta = (await store.get("meta")) || { version: 0, partes: 0 };
  if (Number(base) !== meta.version) return { conflicto: true, version: meta.version };
  const n = Math.ceil(datos.length / PARTE);
  for (let i = 0; i < n; i++) await store.put("p" + i, datos.slice(i * PARTE, (i + 1) * PARTE));
  for (let i = n; i < (meta.partes || 0); i++) await store.delete("p" + i);
  const nuevo = { version: meta.version + 1, partes: n, savedAt: now, tam: datos.length };
  await store.put("meta", nuevo);
  return { version: nuevo.version, savedAt: now };
}

//   POST /api/sync {accion:"leer", id, version}   → {version, igual} o {version, datos, savedAt} ({version:0} vacío)
//   POST /api/sync {accion:"subir", id, base, datos} → {version} o 409 {version} si otro dispositivo subió antes
//   POST /api/sync {accion:"borrar", id}           → borra el espacio (al desvincular el último dispositivo)
// `espacio(id)` devuelve el objeto con leer/subir/borrar (en el Worker, el Durable Object "sync:<id>").
export async function syncHandler(request, espacio) {
  try {
    if (request.method !== "POST") return reply(405, { error: "Método no permitido." });
    const body = await request.json().catch(() => null);
    if (!body || !idValido(body.id)) return reply(400, { error: "Código de sincronización no válido." });
    const o = espacio(body.id);
    if (body.accion === "leer") return reply(200, await o.syncLeer(body.version));
    if (body.accion === "subir") {
      if (typeof body.datos !== "string" || !body.datos || body.datos.length > MAX)
        return reply(413, { error: "Los datos son demasiado grandes para sincronizar." });
      if (!/^[A-Za-z0-9+/=]+$/.test(body.datos)) return reply(400, { error: "Datos no válidos." });
      const r = await o.syncSubir(Number(body.base) || 0, body.datos);
      return r.conflicto ? reply(409, r) : reply(200, r);
    }
    if (body.accion === "borrar") {
      await o.syncBorrar();
      return reply(200, { ok: true });
    }
    return reply(400, { error: "Acción no reconocida." });
  } catch (e) {
    return reply(500, { error: "No se pudo sincronizar: " + (e?.message || "error interno") });
  }
}
