// V55 · Cargar un cupón reservado de la casa por su código (ej. M5FB1).
// Las casas en plataforma Altenar (Doradobet y otras) guardan la reserva en su servicio de boletos:
//   GET https://sb2betslip-altenar2.biahosted.com/api/Betslip/FindReservedBet?integration=<casa>&key=<código>
// Respuesta: { Error, Result: { Betslip: "<JSON en texto>" } }. Aquí solo se reenvía, sin claves ni sesión.
// GET /api/reserva?code=PJOYR&casa=doradobethonduras → { betslip: {...} } o { error }
const ALTENAR = "https://sb2betslip-altenar2.biahosted.com/api/Betslip/FindReservedBet";
const CODE_RE = /^[A-Z0-9]{3,16}$/;
const CASA_RE = /^[a-z0-9_-]{3,40}$/;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// Saca el boleto del sobre de Altenar ({ Result: { Betslip: "texto" } }). También acepta el boleto ya abierto.
export function unwrapReserva(data) {
  if (!data || typeof data !== "object") return null;
  let b = data.Result?.Betslip ?? data.result?.betslip ?? data.Betslip ?? data;
  if (typeof b === "string") {
    try {
      b = JSON.parse(b);
    } catch {
      return null;
    }
  }
  return b && Array.isArray(b.selections) ? b : null;
}

// Se devuelve solo lo que la app usa (la respuesta original trae miles de ids de cuotas incompatibles).
export function slimBetslip(b) {
  const odd = (o) => ({ name: String(o?.name || ""), price: Number(o?.price) || 0 });
  const market = (m) => ({
    name: String(m?.name || ""),
    shortName: String(m?.shortName || ""),
    childName: m?.childName || "",
  });
  return {
    stake: Number(b.stakes?.[0]?.value) || 0,
    betType: b.betType,
    selections: (b.selections || []).slice(0, 40).map((s) => ({
      event: { name: String(s.event?.name || ""), startDate: String(s.event?.startDate || "") },
      competitors: (s.competitors || []).slice(0, 2).map((c) => ({ name: String(c?.name || "") })),
      championship: { name: String(s.championship?.name || "") },
      category: { name: String(s.category?.name || "") },
      odd: odd(s.odd),
      market: market(s.market),
      bbSelections: (s.bbSelections || [])
        .slice(0, 20)
        .map((x) => ({ odd: odd(x.odd), market: market(x.market) })),
    })),
  };
}

export default async function reserva(request, { fetchImpl = fetch } = {}) {
  const url = new URL(request.url);
  const code = String(url.searchParams.get("code") || "")
    .trim()
    .toUpperCase();
  const casa = String(url.searchParams.get("casa") || "doradobethonduras")
    .trim()
    .toLowerCase();
  if (!CODE_RE.test(code)) return json({ error: "Código no válido" }, 400);
  if (!CASA_RE.test(casa)) return json({ error: "Casa no válida" }, 400);
  const q = new URLSearchParams({
    culture: "es-ES",
    timezoneOffset: "360",
    integration: casa,
    deviceType: "1",
    numFormat: "en-GB",
    countryCode: "HN",
    key: code,
  });
  let r;
  try {
    r = await fetchImpl(ALTENAR + "?" + q, { headers: { accept: "application/json" } });
  } catch {
    return json({ error: "La casa no respondió" }, 502);
  }
  if (!r.ok) return json({ error: "La casa respondió " + r.status, status: r.status }, 502);
  let data;
  try {
    data = await r.json();
  } catch {
    return json({ error: "Respuesta no válida de la casa" }, 502);
  }
  const b = unwrapReserva(data);
  if (!b || !b.selections.length)
    return json({ error: data?.Error ? String(data.Error).slice(0, 120) : "No encontré ese código" }, 404);
  return json({ code, casa, betslip: slimBetslip(b) });
}
