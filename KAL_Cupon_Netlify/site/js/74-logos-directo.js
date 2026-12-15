// V106 · Escudos y logos directo desde el teléfono cuando el servidor no puede.
// La clave gratis de TheSportsDB («123») limita las consultas por IP. El servidor de Cloudflare comparte su IP con
// muchas otras apps y casi siempre recibe «429 demasiadas consultas»; tu teléfono tiene su propia IP y no.
// Si /api/buscar-logo no trae nada, se pregunta a TheSportsDB desde aquí (permite CORS). Gratis, sin clave propia.
"use strict";

const LD_BASE = "https://www.thesportsdb.com/api/v1/json/123/";
const ldNorm = (s) =>
  String(s || "")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const LD_SIGLAS = new Set("fc cf afc sc ac club de del la el cd ud sd sv fk sk cp rcd ca".split(" "));
const ldPalabras = (s) =>
  ldNorm(s)
    .split(" ")
    .filter((w) => w.length > 1 && !LD_SIGLAS.has(w));
// ¿Coincide? Todas las palabras de lo buscado están (o empiezan igual, 4+ letras) en el nombre o sus alternativos.
function ldCoincide(q, nombres) {
  const Q = ldPalabras(q);
  if (!Q.length) return false;
  return nombres.some((n) => {
    const N = ldPalabras(n);
    return Q.every((w) =>
      N.some((x) => x === w || (w.length >= 4 && x.length >= 4 && (x.startsWith(w) || w.startsWith(x)))),
    );
  });
}
const LD_PAIS = {
  espana: "Spain",
  inglaterra: "England",
  escocia: "Scotland",
  gales: "Wales",
  turquia: "Turkey",
  italia: "Italy",
  alemania: "Germany",
  francia: "France",
  portugal: "Portugal",
  "paises bajos": "Netherlands",
  holanda: "Netherlands",
  belgica: "Belgium",
  mexico: "Mexico",
  argentina: "Argentina",
  brasil: "Brazil",
  "estados unidos": "USA",
  honduras: "Honduras",
  grecia: "Greece",
  austria: "Austria",
  suiza: "Switzerland",
};
// País de una competición: por su nombre o, si no, por el país que traía la ficha.
function ldPaisLiga(q, pais) {
  const n = ldNorm(q);
  if (/efl|carabao|league cup|fa cup|premier|championship|league one|league two/.test(n)) return "England";
  if (/copa del rey|laliga|la liga|segunda|federacion|hypermotion|supercopa de espana/.test(n))
    return "Spain";
  if (/super lig|turk/.test(n)) return "Turkey";
  if (/serie a|serie b|coppa italia/.test(n) && !/brasil/.test(n)) return "Italy";
  if (/bundesliga|dfb/.test(n)) return "Germany";
  if (/ligue|coupe de france/.test(n)) return "France";
  if (/eredivisie|knvb/.test(n)) return "Netherlands";
  if (/scottish|escocia/.test(n)) return "Scotland";
  return LD_PAIS[ldNorm(pais)] || "";
}
async function ldPedir(url) {
  const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw Error("TheSportsDB respondió " + r.status);
  return r.json();
}
async function logoDirecto(tipo, q, pais = "") {
  if (location.protocol === "file:" || String(q || "").trim().length < 3) return [];
  if (tipo === "equipo") {
    const limpio = ldPalabras(q).join(" ");
    const variantes = [...new Set([q.trim(), limpio].filter((x) => x.length >= 3))];
    const filas = (
      await Promise.allSettled(
        variantes.map((v) => ldPedir(LD_BASE + "searchteams.php?t=" + encodeURIComponent(v))),
      )
    ).flatMap((x) => (x.status === "fulfilled" ? x.value.teams || [] : []));
    return filas
      .filter((x) => (!x.strSport || x.strSport === "Soccer") && x.strBadge)
      .filter((x) => ldCoincide(q, [x.strTeam, ...String(x.strTeamAlternate || "").split(",")]))
      .map((x) => ({
        name: x.strTeam,
        country: x.strCountry || "",
        logo: x.strBadge,
        source: "TheSportsDB",
      }));
  }
  if (tipo === "liga") {
    const c = ldPaisLiga(q, pais);
    if (!c) return [];
    const d = await ldPedir(LD_BASE + "search_all_leagues.php?" + new URLSearchParams({ c, s: "Soccer" }));
    return (d.countries || d.leagues || [])
      .filter((x) => x.strBadge || x.strLogo)
      .filter((x) => ldCoincide(q, [x.strLeague, ...String(x.strLeagueAlternate || "").split(",")]))
      .map((x) => ({
        name: x.strLeague,
        country: x.strCountry || c,
        logo: x.strBadge || x.strLogo,
        source: "TheSportsDB",
      }));
  }
  return [];
}
if (typeof logoSearch === "function") {
  const ldOriginal = logoSearch;
  logoSearch = async function (tipo, q, pais = "") {
    let primero = [],
      error = null;
    try {
      primero = await ldOriginal(tipo, q, pais);
    } catch (e) {
      error = e;
    }
    if (primero.length) return primero;
    const vistos = new Set();
    const directo = (await logoDirecto(tipo, q, pais).catch(() => [])).filter((o) =>
      vistos.has(o.logo) ? false : vistos.add(o.logo),
    );
    if (directo.length) return directo.slice(0, 8);
    if (error) throw error;
    return [];
  };
}
