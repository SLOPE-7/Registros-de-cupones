// V50 · Buscar fotos de jugadores en ESPN (gratis, sin clave ni límite por minuto).
// GET /api/fotos-espn?q=Nuamah → { players: [{ id, name, team, photo }] }
// Solo devuelve fotos de a.espncdn.com (la misma ruta que ya permite /api/logo).
const cache = globalThis.__kalEspnPhotoCache || (globalThis.__kalEspnPhotoCache = new Map());
const HEAD = /^https:\/\/a\.espncdn\.com\/i\/headshots\/soccer\/players\/full\/(\d+)\.png/;

export function espnPhotoUrl(id) {
  return "https://a.espncdn.com/i/headshots/soccer/players/full/" + id + ".png";
}

// La respuesta de ESPN cambia según el buscador: se recorre entera y se toma todo objeto que parezca un jugador
// de fútbol con foto (headshot o image con la ruta de fotos de fútbol).
export function parseEspnSearch(json) {
  const out = [],
    seen = new Set();
  const walk = (o, depth) => {
    if (!o || typeof o !== "object" || depth > 8) return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, depth + 1));
    const name = o.displayName || o.fullName || o.name;
    const img =
      (typeof o.headshot === "string" ? o.headshot : o.headshot?.href) ||
      (typeof o.image === "string" ? o.image : o.image?.default || o.image?.href) ||
      "";
    const m = String(img).match(HEAD);
    if (typeof name === "string" && m && !seen.has(m[1])) {
      seen.add(m[1]);
      const team =
        o.team?.displayName ||
        o.team?.name ||
        (typeof o.subtitle === "string" ? o.subtitle : "") ||
        o.description ||
        "";
      out.push({ id: "espn-" + m[1], name, team: String(team).slice(0, 60), photo: espnPhotoUrl(m[1]) });
    }
    for (const v of Object.values(o)) if (v && typeof v === "object") walk(v, depth + 1);
  };
  walk(json, 0);
  return out.slice(0, 12);
}

export default async function fotosEspn(request, { fetchImpl = fetch } = {}) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });
  if (request.method !== "GET") return reply(405, { error: "Usa una solicitud GET." });
  const q = (new URL(request.url).searchParams.get("q") || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 '-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  if (q.length < 3) return reply(400, { error: "Escribe al menos 3 letras." });
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return reply(200, hit.data);
  const urls = [
    "https://site.web.api.espn.com/apis/common/v3/search?" +
      new URLSearchParams({ query: q, limit: "20", type: "player", sport: "soccer" }),
    "https://site.web.api.espn.com/apis/search/v2?" + new URLSearchParams({ query: q, limit: "20" }),
  ];
  let players = [],
    lastError = "";
  for (const u of urls) {
    try {
      const r = await fetchImpl(u, {
        headers: { accept: "application/json", "user-agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(6000),
      });
      if (!r.ok) {
        lastError = "ESPN respondió " + r.status;
        continue;
      }
      players = parseEspnSearch(await r.json());
      if (players.length) break;
    } catch (e) {
      lastError = e?.name === "TimeoutError" ? "ESPN tardó demasiado" : "ESPN no respondió";
    }
  }
  const data = { players, ...(players.length || !lastError ? {} : { error: lastError }) };
  if (players.length) {
    cache.set(key, { until: Date.now() + 6 * 3600000, data });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
  }
  return reply(200, data);
}
