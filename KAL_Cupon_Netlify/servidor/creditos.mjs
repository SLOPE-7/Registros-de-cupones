// V40 · /api/creditos: gasto real en Anthropic desde una fecha, con la Admin API (cost_report).
// - Opcional: solo funciona si en Cloudflare existe el secreto ANTHROPIC_ADMIN_KEY (una clave de administrador,
//   sk-ant-admin…, que se crea en console.anthropic.com → Settings → Admin keys; solo existe en cuentas de
//   organización). Sin ella responde { disponible: false } y la app usa su propio cálculo.
// - Anthropic no publica el saldo de créditos: la app lo calcula con lo que compraste menos lo gastado.
// - Protegido con el mismo código del Analista (x-kal-clave).
import { respuestaJson, mismoTexto } from "./analista.mjs";

const API = "https://api.anthropic.com/v1/organizations/cost_report";

export async function gastoDesde(desde, { adminKey, fetchImpl = fetch, ahora = () => Date.now() }) {
  // El informe va por días (máximo 31 por página); se recorre página por página.
  const inicio = new Date(desde);
  inicio.setUTCHours(0, 0, 0, 0);
  let cents = 0,
    page = null,
    vueltas = 0;
  do {
    const q = new URLSearchParams({
      starting_at: inicio.toISOString(),
      ending_at: new Date(ahora() + 86400000).toISOString().slice(0, 10) + "T00:00:00Z",
      bucket_width: "1d",
      limit: "31",
    });
    if (page) q.set("page", page);
    const r = await fetchImpl(API + "?" + q, {
      headers: { "x-api-key": adminKey, "anthropic-version": "2023-06-01" },
    });
    if (!r.ok) {
      const err = new Error(
        r.status === 401 || r.status === 403
          ? "La clave ANTHROPIC_ADMIN_KEY no es válida o no es de administrador."
          : "Anthropic no respondió el informe de costos (error " + r.status + ").",
      );
      err.status = r.status === 401 || r.status === 403 ? 401 : 502;
      throw err;
    }
    const j = await r.json();
    for (const b of j.data || [])
      for (const x of b.results || [])
        if (!x.currency || x.currency === "USD") cents += Number(x.amount) || 0;
    page = j.has_more ? j.next_page : null;
  } while (page && ++vueltas < 20);
  // El informe viene en centavos de dólar.
  return Math.round(cents) / 100;
}

export async function manejar(req, { env, fetchImpl, ahora }) {
  if (!env.ANALISTA_CLAVE || !mismoTexto(req.headers.get("x-kal-clave") || "", env.ANALISTA_CLAVE))
    return respuestaJson(401, { error: "El código de acceso del Analista no es correcto." });
  if (!env.ANTHROPIC_ADMIN_KEY)
    return respuestaJson(200, {
      disponible: false,
      motivo:
        "Sin ANTHROPIC_ADMIN_KEY en Cloudflare: el saldo se calcula con lo que registra la app (estimado).",
    });
  const desde = new URL(req.url).searchParams.get("desde") || "";
  const d = new Date(desde);
  const limite = (ahora ? ahora() : Date.now()) - 365 * 86400000;
  if (Number.isNaN(d.getTime()) || d.getTime() < limite || d.getTime() > (ahora ? ahora() : Date.now()))
    return respuestaJson(400, { error: "Fecha «desde» no válida (debe ser de los últimos 365 días)." });
  try {
    const usd = await gastoDesde(d.toISOString(), { adminKey: env.ANTHROPIC_ADMIN_KEY, fetchImpl, ahora });
    return respuestaJson(200, { disponible: true, usd, desde: d.toISOString().slice(0, 10) });
  } catch (e) {
    return respuestaJson(e.status || 502, { error: e.message });
  }
}
