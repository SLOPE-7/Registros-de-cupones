// V50 · Buscar fotos de jugadores en ESPN y Wikipedia (gratis, sin clave ni límite por minuto).
// GET /api/fotos-espn?q=Nuamah → { players: [{ id, name, team, country, photo }] }
// Solo devuelve fotos de a.espncdn.com y upload.wikimedia.org (las rutas que ya permite /api/logo).
const cache = globalThis.__kalEspnPhotoCache || (globalThis.__kalEspnPhotoCache = new Map());

export function espnPhotoUrl(id) {
  return "https://a.espncdn.com/i/headshots/soccer/players/full/" + id + ".png";
}

// Buscador de ESPN (search/v2): results[type=player].contents[] con uid "s:600~a:<id>" (600 = fútbol) y el club
// en subtitle. No trae foto: se arma la URL del headshot y luego se comprueba que exista.
export function parseEspnSearch(json) {
  const out = [],
    seen = new Set();
  for (const group of json?.results || [])
    for (const c of group?.contents || []) {
      const m = String(c?.uid || "").match(/^s:600~a:(\d+)$/);
      if (!m || seen.has(m[1]) || typeof c.displayName !== "string") continue;
      seen.add(m[1]);
      out.push({
        id: "espn-" + m[1],
        name: c.displayName.slice(0, 80),
        team: String(c.subtitle || "").slice(0, 60),
        country: String(c.description || "").slice(0, 40),
        photo: espnPhotoUrl(m[1]),
      });
    }
  return out.slice(0, 8);
}

// Wikipedia (inglés): búsqueda "<nombre> footballer" con la imagen principal de cada página. Solo se aceptan
// páginas cuya descripción habla de fútbol y fotos de upload.wikimedia.org/wikipedia/commons (libres).
export function parseWikiSearch(json) {
  const pages = Object.values(json?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  return pages
    .filter(
      (p) =>
        /football|soccer|futbol/i.test(p.description || "") &&
        /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\//.test(p.thumbnail?.source || ""),
    )
    .slice(0, 6)
    .map((p) => ({
      id: "wiki-" + p.pageid,
      name: String(p.title || "").replace(/\s*\(.*\)$/, ""),
      team: String(p.description || "").slice(0, 60),
      photo: p.thumbnail.source,
      source: "Wikipedia",
    }));
}
async function wikiSearch(q, fetchImpl) {
  const u =
    "https://en.wikipedia.org/w/api.php?" +
    new URLSearchParams({
      action: "query",
      format: "json",
      generator: "search",
      gsrsearch: q + " footballer",
      gsrlimit: "8",
      prop: "pageimages|description",
      piprop: "thumbnail",
      pithumbsize: "240",
      pilicense: "free",
    });
  const r = await fetchImpl(u, {
    headers: { accept: "application/json", "user-agent": "KAL-Cupones/1.0 (app personal de cupones)" },
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw Error("Wikipedia respondió " + r.status);
  const j = await r.json();
  wikiSearch.last = Object.values(j?.query?.pages || {})
    .slice(0, 4)
    .map((p) => [p.title, p.description, p.thumbnail?.source]);
  return parseWikiSearch(j);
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
  let players = [],
    lastError = "";
  try {
    const r = await fetchImpl(
      "https://site.api.espn.com/apis/search/v2?" + new URLSearchParams({ query: q, limit: "10" }),
      { headers: { accept: "application/json" }, signal: AbortSignal.timeout(6000) },
    );
    if (r.ok) players = parseEspnSearch(await r.json());
    else lastError = "ESPN respondió " + r.status;
  } catch (e) {
    lastError = e?.name === "TimeoutError" ? "ESPN tardó demasiado" : "ESPN no respondió";
  }
  // Solo los que tienen foto de verdad.
  const ok = await Promise.all(
    players.map((p) =>
      fetchImpl(p.photo, { signal: AbortSignal.timeout(3500) })
        .then((r) => {
          r.body?.cancel?.().catch?.(() => {});
          return r.ok;
        })
        .catch(() => false),
    ),
  );
  players = players.filter((_, i) => ok[i]).map((p) => ({ ...p, source: "ESPN" }));
  let wiki = [];
  try {
    wiki = await wikiSearch(q, fetchImpl);
  } catch (e) {
    if (!players.length) lastError = e?.name === "TimeoutError" ? "Wikipedia tardó demasiado" : e.message;
  }
  players = [...players, ...wiki];
  const data = {
    players,
    ...(players.length || !lastError ? {} : { error: lastError }),
    ...(new URL(request.url).searchParams.get("diag") ? { diag: { found: ok.length, ok, wiki: wiki.length, raw: wikiSearch.last, err: lastError } } : {}),
  };
  if (players.length) {
    cache.set(key, { until: Date.now() + 6 * 3600000, data });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
  }
  return reply(200, data);
}
