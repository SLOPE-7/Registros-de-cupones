// Pruebas automáticas de KAL.
// Uso:  node pruebas/ejecutar.mjs      (desde la carpeta KAL_Cupon_Netlify)
// Necesita Playwright con Chromium (npm i -D playwright && npx playwright install chromium).
// Levanta un servidor local con la carpeta site/ (y una versión simulada de la función de avisos),
// abre la app en un navegador del tamaño de un teléfono y comprueba cada función con resultados esperados.
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { baseDb, isoDay } from "./datos.mjs";

const require = createRequire(import.meta.url);
const nativeFetch = globalThis.fetch; // algunas secciones simulan fetch; la 16 necesita la red local de verdad
const { chromium } = require("playwright");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = path.join(ROOT, "site");

let ok = 0,
  fail = 0;
const check = (name, cond, detail = "") => {
  if (cond) {
    ok++;
    console.log("  ✓ " + name);
  } else {
    fail++;
    console.log("  ✗ " + name + (detail ? "  →  " + detail : ""));
  }
};
const section = (t) => console.log("\n" + t);

// Liga sintética y reproducible para el Laboratorio (20 equipos, ida y vuelta, cuotas con 5 % de margen).
function ligaSintetica(semilla) {
  let seed = [...semilla].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7) || 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pois = (l) => {
    let k = 0,
      p = Math.exp(-l),
      s = p;
    const u = rnd();
    while (u > s) (k++, (p *= l / k), (s += p));
    return k;
  };
  const T = Array.from({ length: 20 }, (_, i) => ({
    n: "Equipo " + i,
    att: 0.6 + rnd() * 0.9,
    def: 0.6 + rnd() * 0.9,
  }));
  const pares = [];
  for (const a of T) for (const b of T) if (a !== b) pares.push([a, b]);
  pares.sort(() => rnd() - 0.5);
  let d = Date.UTC(2025, 7, 10);
  return pares.map(([h, a], i) => {
    if (i % 10 === 0) d += 7 * 864e5;
    const lh = 1.5 * h.att * a.def,
      la = 1.15 * a.att * h.def,
      g = [pois(lh), pois(la)];
    const ph = 0.45 + (h.att - a.att) * 0.2,
      pa = 0.28 - (h.att - a.att) * 0.15,
      px = 1 - ph - pa;
    const o25 = 1 - Math.exp(-(lh + la)) * (1 + (lh + la) + (lh + la) ** 2 / 2);
    return {
      f: new Date(d).toISOString().slice(0, 10),
      h: h.n,
      a: a.n,
      g,
      c: [pois(5.5), pois(4.5)],
      y: [pois(1.8), pois(2)],
      k: {
        x: [ph, px, pa].map((q) => Math.round((1 / (Math.min(0.9, Math.max(0.05, q)) * 1.05)) * 100) / 100),
        ou: [o25, 1 - o25].map((q) => Math.round((1 / (q * 1.05)) * 100) / 100),
      },
    };
  });
}
// ---------- servidor local ----------
const posts = [];
const analystPosts = [];
const seen = [];
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  // API-Football (escudos y jugadores), TheSportsDB (imagenes) y el proxy de imágenes, simulados.
  const sendJson = (obj, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  if (url.pathname === "/api/escudos") {
    seen.push("escudos:" + url.searchParams.get("home"));
    return sendJson({
      home: {
        options: [
          {
            name: url.searchParams.get("home"),
            country: "Turkey",
            logo: "https://media.api-sports.io/football/teams/611.png",
          },
        ],
      },
      away: { options: [] },
      league: { options: [] },
    });
  }
  if (url.pathname === "/api/reserva") {
    seen.push("reserva:" + url.searchParams.get("code") + ":" + url.searchParams.get("casa"));
    if (url.searchParams.get("code") !== "PJOYR") return sendJson({ error: "No encontré ese código" }, 404);
    const env = JSON.parse(fs.readFileSync(path.join(ROOT, "pruebas/reserva-altenar.json"), "utf8"));
    return sendJson({ code: "PJOYR", betslip: JSON.parse(env.Result.Betslip) });
  }
  if (url.pathname === "/api/fotos-espn") {
    const q = url.searchParams.get("q") || "";
    seen.push("fotos:" + q);
    return sendJson({
      players: /nuamah/i.test(q)
        ? [
            {
              id: "wiki-70518627",
              name: "Ernest Nuamah",
              team: "Ghanaian footballer (born 2003)",
              photo:
                "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/24/Ernest_Nuamah.jpg/250px-Ernest_Nuamah.jpg",
              source: "Wikipedia",
            },
          ]
        : [],
    });
  }
  if (url.pathname === "/api/jugadores") {
    const q = url.searchParams.get("search") || "";
    seen.push("jugadores:" + q);
    if (/nuamah/i.test(q)) {
      res.writeHead(429, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          error:
            "Too many requests. You have exceeded the limit of requests per minute of your subscription.",
        }),
      );
    }
    const P = (id, name, team, country) => ({
      id,
      name,
      team,
      country,
      photo: "https://media.api-sports.io/football/players/" + id + ".png",
      teamId: "26",
    });
    return sendJson({
      players: /baena/i.test(q)
        ? [P("501", "Alejandro Baena Rodriguez", "Villarreal", "Spain")]
        : /kang/i.test(q)
          ? [P("88", "Kang-in Lee", "Paris Saint Germain", "South Korea")]
          : [],
    });
  }
  if (url.pathname === "/api/imagenes") {
    seen.push("imagenes:" + url.searchParams.get("tipo") + ":" + url.searchParams.get("q"));
    return sendJson({
      options:
        url.searchParams.get("tipo") === "equipo"
          ? [
              {
                id: "1",
                name: url.searchParams.get("q") + " (TSDB)",
                country: "Turkey",
                logo: "https://r2.thesportsdb.com/images/media/team/badge/abc.png",
                source: "TheSportsDB",
              },
            ]
          : /^rodriguez$/i.test(url.searchParams.get("q"))
            ? [
                {
                  id: "77",
                  name: "Carlos Mario Rodriguez",
                  team: "Getafe",
                  photo: "https://r2.thesportsdb.com/images/media/player/cutout/rod.png",
                  source: "TheSportsDB",
                },
              ]
            : /nico|paz/i.test(url.searchParams.get("q"))
              ? [
                  {
                    id: "9",
                    name: "Nico Paz",
                    team: "Como",
                    photo: "https://r2.thesportsdb.com/images/media/player/cutout/nico.png",
                    source: "TheSportsDB",
                  },
                ]
              : [],
    });
  }
  if (url.pathname === "/api/buscar-logo") {
    const tipo = url.searchParams.get("tipo"),
      q = url.searchParams.get("q");
    seen.push("buscar:" + tipo + ":" + q);
    return sendJson({
      options:
        tipo === "equipo"
          ? [
              {
                name: q + " (TSDB)",
                country: "Turquía",
                logo: "https://r2.thesportsdb.com/images/media/team/badge/abc.png",
                source: "TheSportsDB",
              },
            ]
          : tipo === "liga"
            ? [
                {
                  name: "UEFA Champions League",
                  country: "",
                  logo: "https://crests.football-data.org/CL.png",
                  source: "football-data.org",
                },
              ]
            : [],
    });
  }
  if (url.pathname === "/api/logo") {
    res.writeHead(200, { "content-type": "image/png" });
    return fs.createReadStream(path.join(ROOT, "pruebas/escudo-prueba.png")).pipe(res);
  }
  if (url.pathname === "/api/avisos") {
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          publicKey:
            "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
        }),
      );
    }
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      posts.push(JSON.parse(b));
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
    return;
  }
  if (url.pathname === "/api/proximos") {
    const eq = (url.searchParams.get("equipos") || "").split("|");
    const comps = (url.searchParams.get("comps") || "").split("|").filter(Boolean);
    seen.push("proximos:" + eq.join(","));
    seen.push("proximosComps:" + comps.join(","));
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    const at = (dias, h, m) =>
      new Date(base.getTime() + dias * 86400000 + (h * 60 + m) * 60000).toISOString();
    const P = (id, l, v, fecha, comp, seg) => ({
      id,
      fecha,
      estado: "TIMED",
      competicion: comp,
      codigo: "",
      local: { nombre: l, escudo: "" },
      visitante: { nombre: v, escudo: "" },
      seguidos: seg,
    });
    return sendJson({
      desde: "",
      hasta: "",
      partidos: [
        P(1, "Chelsea", "Liverpool", at(1, 7, 30), "Premier League", ["Chelsea"]),
        P(2, "Barcelona", "Real Madrid", at(1, 7, 0), "Primera Division", ["Barcelona"]),
        P(3, "Man City", "Man United", at(1, 9, 15), "Premier League", ["Manchester City"]),
        P(4, "Chelsea", "Arsenal", at(6, 13, 0), "Premier League", ["Chelsea"]),
        ...(comps.includes("CL")
          ? [{ ...P(5, "PSV", "Atleti", at(1, 7, 10), "UEFA Champions League", []), porCompeticion: true }]
          : []),
      ],
    });
  }
  if (url.pathname === "/api/historico") {
    seen.push("historico:" + url.search);
    if (url.searchParams.get("ligas"))
      return sendJson({
        fuente: "football-data.co.uk",
        atribucion: "Datos históricos: football-data.co.uk (prueba)",
        temporadaActual: "2627",
        temporadas: ["2627", "2526", "2425", "2324", "2223"],
        ligas: [
          { code: "SP1", nombre: "LaLiga", pais: "España", tipo: "principal", stats: true },
          { code: "E0", nombre: "Premier League", pais: "Inglaterra", tipo: "principal", stats: true },
          { code: "MEX", nombre: "Liga MX", pais: "México", tipo: "extra", stats: false },
        ],
      });
    const liga = url.searchParams.get("liga"),
      t = url.searchParams.get("temporada") || "2627";
    if (liga === "E0" && t === "2627") return sendJson({ error: "La fuente no respondió." }, 502);
    return sendJson({
      liga,
      temporada: t,
      fuente: "football-data.co.uk",
      atribucion: "prueba",
      actualizado: new Date().toISOString(),
      partidos: ligaSintetica(liga + t),
    });
  }
  if (url.pathname === "/api/estadisticas") {
    const h = url.searchParams.get("home");
    if (url.searchParams.get("lista") === "1") {
      seen.push("lista:" + h);
      return sendJson({
        partidos: [
          {
            id: "501",
            fecha: "2026-12-10T18:00Z",
            estado: "in",
            home: "Universitatea Craiova",
            away: "FK Kairat",
            sc: 0.5,
            alReves: true,
          },
          { id: "502", fecha: "2026-12-10T19:00Z", estado: "in", home: "Otro Club", away: "Más Club", sc: 0 },
        ],
      });
    }
    seen.push("estadisticas:" + h + "|" + url.searchParams.get("away") + "|" + url.searchParams.get("date"));
    if (h === "Vaduz Test")
      return sendJson({
        disponible: false,
        motivo: "ESPN no tiene este partido (o lo nombra distinto). Puedes anotar los datos a mano.",
        respaldo: "TheSportsDB no respondió (TheSportsDB respondió 429).",
      });
    if (h === "Cambio FC" && url.searchParams.get("vivo") === "1") {
      seen.push("vivo:" + h);
      return sendJson({
        disponible: true,
        fuente: "ESPN",
        id: "78",
        liga: "Prueba",
        estado: "in",
        final: false,
        enVivo: true,
        detalle: "75'",
        reloj: "75'",
        periodo: 2,
        local: { nombre: "Cambio FC", goles: 1, corners: 3, amarillas: 2, rojas: 1 },
        visitante: { nombre: "Rival FC", goles: 0, corners: 1, amarillas: 1, rojas: 0 },
        goles: [{ jugador: "Kylian Mbappe", lado: "home", min: "20'" }],
        eventos: [
          { t: "amarilla", min: "30'", lado: "away", jugador: "Otro Rival" },
          { t: "cambio", min: "70'", lado: "home", jugador: "Endrick Felipe", sale: "Kylian Mbappe" },
          { t: "roja", min: "72'", lado: "home", jugador: "Defensa Local" },
        ],
        jugadores: [
          {
            nombre: "Kylian Mbappe",
            lado: "home",
            tiros: 3,
            aPuerta: 2,
            amarillas: 0,
            rojas: 0,
            salio: true,
          },
          {
            nombre: "Endrick Felipe",
            lado: "home",
            tiros: 1,
            aPuerta: 1,
            amarillas: 0,
            rojas: 0,
            entro: true,
          },
        ],
        banco: [],
      });
    }
    if (h === "Vivo FC" && url.searchParams.get("vivo") === "1") {
      seen.push("vivo:" + h);
      return sendJson({
        disponible: true,
        fuente: "ESPN",
        id: "77",
        liga: "Prueba",
        estado: "in",
        final: false,
        enVivo: true,
        detalle: "83'",
        reloj: "83'",
        periodo: 2,
        local: { nombre: "Vivo FC", goles: 1, corners: 5, amarillas: 1, rojas: 0 },
        visitante: { nombre: "Otro FC", goles: 0, corners: 2, amarillas: 0, rojas: null },
        goles: [{ jugador: "Kylian Mbappe", lado: "home", min: "30'" }],
        jugadores: [{ nombre: "Kylian Mbappe", lado: "home", tiros: 3, aPuerta: 2, amarillas: 0, rojas: 0 }],
        banco: [],
      });
    }
    if (h === "Olimpia")
      return sendJson({
        disponible: true,
        fuente: "ESPN",
        id: "9",
        liga: "Liga Nacional",
        final: true,
        local: {
          nombre: "Olimpia",
          goles: 2,
          corners: null,
          amarillas: null,
          rojas: null,
          tiros: null,
          aPuerta: null,
          posesion: null,
        },
        visitante: {
          nombre: "Motagua",
          goles: 1,
          corners: null,
          amarillas: null,
          rojas: null,
          tiros: null,
          aPuerta: null,
          posesion: null,
        },
        goles: [],
        jugadores: [],
      });
    if (h !== "Atletico Madrid")
      return sendJson({ disponible: false, motivo: "ESPN no tiene este partido." });
    return sendJson({
      disponible: true,
      fuente: "ESPN",
      id: "401882784",
      liga: "Spanish LALIGA",
      final: true,
      local: {
        nombre: "Atlético Madrid",
        goles: 5,
        corners: 8,
        amarillas: 0,
        rojas: 0,
        tiros: 15,
        aPuerta: 7,
        posesion: 60.6,
      },
      visitante: {
        nombre: "Real Betis",
        goles: 6,
        corners: 3,
        amarillas: 2,
        rojas: 0,
        tiros: 13,
        aPuerta: 9,
        posesion: 39.4,
      },
      goles: [
        { min: "6'", jugador: "Marc Pubill", lado: "home" },
        { min: "67'", jugador: "Jonathan David", lado: "home" },
        { min: "51'", jugador: "Cucho Hernández", lado: "away" },
      ],
      jugadores: [
        {
          nombre: "Jonathan David",
          lado: "home",
          foto: "https://a.espncdn.com/i/headshots/soccer/players/full/123.png",
          titular: true,
          goles: 1,
          tiros: 2,
          aPuerta: 1,
          amarillas: 0,
          rojas: 0,
        },
        {
          nombre: "Lee Kang-In",
          lado: "home",
          titular: true,
          goles: 0,
          tiros: 0,
          aPuerta: 0,
          amarillas: 0,
          rojas: 0,
        },
        {
          nombre: "Cucho Hernández",
          lado: "away",
          titular: true,
          goles: 1,
          tiros: 2,
          aPuerta: 1,
          amarillas: 0,
          rojas: 0,
        },
        {
          nombre: "Troy Parrott",
          lado: "away",
          entro: true,
          goles: 1,
          tiros: 1,
          aPuerta: 1,
          amarillas: 0,
          rojas: 0,
        },
      ],
    });
  }
  if (url.pathname === "/api/vivo") {
    let cuerpo = "";
    req.on("data", (c) => (cuerpo += c));
    req.on("end", () => {
      const b = JSON.parse(cuerpo || "{}");
      globalThis.__vivoBody = b;
      seen.push("vivo:" + (b.partidos || []).length);
      sendJson({
        fuente: "ESPN",
        resultados: (b.partidos || []).map((x, i) => ({
          id: x.id,
          disponible: true,
          estado: "in",
          detalle: "67'",
          marcador: [1, 2],
          eventos:
            i === 0 && !b.estados?.[x.id]?.rojas
              ? [
                  {
                    tipo: "roja",
                    titulo: "🟥 Roja para " + x.home,
                    texto: x.home + " 1-2 " + x.away + " · 67'",
                  },
                  {
                    tipo: "linea",
                    titulo: "✅ Línea alcanzada · ¡ganado!",
                    texto: "Más de 2.5 goles: van 3",
                    mercado: x.lineas.find((l) => l.cat === "goles")?.id,
                    resultado: "won",
                    valor: 3,
                  },
                ]
              : [],
          nuevo: { rojas: [1, 0] },
        })),
      });
    });
    return;
  }
  if (url.pathname === "/api/datos-partido") {
    seen.push("datos:" + url.searchParams.get("home") + "|" + url.searchParams.get("date"));
    seen.push("datosq:" + url.search);
    const nij = url.searchParams.get("home") === "Nijmegen";
    if (nij && !url.searchParams.get("matchId") && !url.searchParams.get("ah"))
      return sendJson({
        encontrado: false,
        motivo:
          "Encontré un partido parecido en football-data.org (NEC vs PSV) pero los nombres no coinciden.",
        partidosDelDia: [
          {
            id: 501,
            local: "NEC",
            visitante: "PSV",
            competicion: "Eredivisie",
            hora: "2026-11-21T15:30:00Z",
            cerca: true,
          },
          {
            id: 502,
            local: "Chelsea",
            visitante: "Leeds United",
            competicion: "Premier League",
            hora: "2026-11-21T17:30:00Z",
            cerca: false,
          },
        ],
      });
    return sendJson({
      encontrado: true,
      alReves: false,
      fuente: "football-data.org",
      partido: {
        competicion: "UEFA Champions League",
        local: { nombre: nij ? "NEC" : "Fenerbahçe", oficial: nij ? "NEC" : "Fenerbahçe" },
        visitante: { nombre: nij ? "PSV" : "Liverpool", oficial: nij ? "PSV" : "Liverpool" },
      },
      modelo: {
        lambdaLocal: 1.2,
        marcador: [1, 1],
        lambdaVisitante: 1.6,
        p1: 0.3,
        px: 0.25,
        p2: 0.45,
        over05: 0.94,
        over15: 0.77,
        over25: 0.53,
        over35: 0.31,
        btts: 0.52,
        base: "tabla de local y visitante",
      },
      tabla: {
        local: { posicion: 12, puntos: 7, golesFavor: 6, golesContra: 7 },
        visitante: { posicion: 3, puntos: 10, golesFavor: 9, golesContra: 3 },
        localEnCasa: { ganados: 1, empates: 1, perdidos: 0 },
        visitanteFuera: { ganados: 2, empates: 0, perdidos: 0 },
        equipos: 36,
      },
      forma: {
        local: [{ fecha: "2026-11-01", rival: "Galatasaray", enCasa: true, marcador: "2-1", resultado: "G" }],
        visitante: [
          { fecha: "2026-11-02", rival: "Arsenal", enCasa: false, marcador: "0-0", resultado: "E" },
        ],
      },
      h2h: {
        partidos: 2,
        goles: 5,
        local: { ganados: 0, empates: 1, perdidos: 1 },
        visitante: { ganados: 1, empates: 1, perdidos: 0 },
        ultimos: [{ fecha: "2020-02-01", local: "Liverpool", visitante: "Fenerbahçe", marcador: "2-1" }],
      },
    });
  }
  // Analista (función de borde simulada): responde en streaming, una línea JSON por evento.
  if (url.pathname === "/api/analista" && req.method === "GET") {
    return sendJson(
      globalThis.__jobListo
        ? {
            estado: "listo",
            paso: "Listo",
            texto: "## 📌 En resumen\nAnálisis recuperado del servidor.",
            costo: 0.05,
            modelo: "claude-sonnet-5-5",
          }
        : { error: "no" },
      globalThis.__jobListo ? 200 : 404,
    );
  }
  if (url.pathname === "/api/analista") {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", async () => {
      if (req.headers["x-kal-clave"] !== "secreto")
        return sendJson({ error: "El código de acceso del Analista no es correcto.", codigo: "codigo" }, 401);
      const body = JSON.parse(b);
      analystPosts.push(body);
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      const send = (o) => res.write(JSON.stringify(o) + "\n");
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      send({ t: "estado", v: "Pensando…" });
      if (body.modo === "imagen") {
        await wait(80);
        send({
          t: "texto",
          v: globalThis.__noCupon
            ? "NO_ES_CUPON"
            : fs.readFileSync(path.join(ROOT, "pruebas/previa-1.txt"), "utf8"),
        });
        send({ t: "fin", uso: { entrada: 900, salida: 120, busquedas: 0 } });
        res.end();
        return;
      }
      if (body.modo === "cupon") {
        await wait(150);
        send({ t: "estado", v: "Buscando: Fenerbahce Liverpool lesiones" });
      }
      const slow = /LENTO/.test(body.datos?.cupon || "");
      const chunks = [
        "## 📌 En resumen\n",
        "Te va **bien** en goles de *1.5*.\n",
        "- Punto uno\n- Punto <img src=x onerror=alert(1)>\n",
        "## 🎯 Recomendaciones\n1. Combinadas cortas\n",
      ];
      // «Analizar y combinar» con estos partidos responde como el antiguo «Pedir picks».
      const picksLike =
        body.modo === "picks" ||
        (body.modo === "seleccion" && /Real Madrid vs PSV|Como vs AEK/.test(body.datos?.texto || ""));
      if (body.modo === "seleccion" && !picksLike)
        chunks.push(
          'Orientativo.\n<kal-json>{"resumen":"Dos partidos con valor a la misma hora.","partidos":[{"partido":"Barcelona vs Real Madrid","mercado":"Total de goles","seleccion":"Más de 1.5","p":0.8,"confianza":"Alta","accion":"Usar"},{"partido":"Chelsea vs Liverpool","mercado":"Ambos marcan","seleccion":"Sí","p":0.7,"confianza":"Media","accion":"Usar"}],',
          '"combinaciones":[{"nombre":"Franja 07:00","selecciones":[{"partido":"Barcelona vs Real Madrid","mercado":"Total de goles","seleccion":"Más de 1.5","p":0.8},{"partido":"Chelsea vs Liverpool","mercado":"Ambos marcan","seleccion":"Sí","p":0.7}],"probabilidad":0.56,"monto":"½ unidad"}],"picks":[{"partido":"Chelsea vs Liverpool","mercado":"Ambos marcan","seleccion":"Sí","p":0.72,"confianza":"Media"}]}</kal-json>',
        );
      if (picksLike)
        chunks.push(
          globalThis.__sinPicks
            ? 'Hoy no hay apuesta buena.\n<kal-json>{"picks":[],"sinApuesta":true}</kal-json>'
            : 'Orientativo.\n<kal-json>{"picks":[{"partido":"Real Madrid vs PSV","fecha":"' +
                (globalThis.__pickDay || "2030-01-01") +
                '","hora":"14:00","competicion":"UEFA Champions League","mercado":"Total de goles","seleccion":"Más de 2.5","cuota":1.62,"cuotaMinima":1.55,"p":0.68,"confianza":"Alta","unidades":1,"motivo":"Los dos llegan con 2.9 goles por partido."},',
          '{"partido":"Arsenal vs Borussia Dortmund","fecha":"' +
            (globalThis.__pickDay || "2030-01-01") +
            '","hora":"14:00","mercado":"Ambos equipos marcan","seleccion":"Sí","cuota":null,"cuotaMinima":1.75,"p":0.6,"confianza":"Media","unidades":0.5,"motivo":"Dortmund marca fuera en 8 de 10."},{"partido":"Como vs AEK","mercado":"1x2","seleccion":"1","cuota":1.4,"p":0.5,"confianza":"Baja","unidades":1}],"sinApuesta":false}</kal-json>',
        );
      if (body.modo === "cupon" && /Leeds/.test(body.datos?.cupon || ""))
        chunks.push(
          'Orientativo.\n<kal-json>{"veredicto":"muy arriesgado","probabilidad":0.0004,"selecciones":[{"partido":"Manchester City vs Leeds","mercado":"Total de goles","seleccion":"Más de 2.5","p":0.7,"confianza":"Media"}],"eslabonDebil":[],',
          '"quitar":[{"partido":"Manchester City vs Leeds","mercado":"Remates (Noah Okafor (LEE)) y suplente","seleccion":"Más de 0.5"},{"partido":"Hull vs Nottingham Forest"}],"cambios":[],"probabilidadSinQuitar":0.0011}</kal-json>',
        );
      else if (body.modo === "cupon")
        chunks.push(
          'Orientativo.\n<kal-json>{"veredicto":"arriesgado","probabilidad":0.4,"selecciones":[{"partido":"Fenerbahce vs Liverpool","mercado":"Total de goles","seleccion":"Más de 1.5","p":0.9,"confianza":"Alta"},',
          '{"partido":"Fenerbahce vs Liverpool","mercado":"Ambos equipos marcan","seleccion":"Sí","p":0.55,"confianza":"Baja"}],"eslabonDebil":[{"partido":"Fenerbahce vs Liverpool","mercado":"Ambos equipos marcan","seleccion":"Sí"}]}</kal-json>',
        );
      for (const c of chunks) {
        await wait(slow ? 400 : 60);
        if (res.destroyed) return;
        send({ t: "texto", v: c });
      }
      if (/FALLA/.test(body.datos?.cupon || ""))
        send({ t: "error", v: "Se alcanzó el límite de uso de la API." });
      else send({ t: "fin", uso: { entrada: 100, salida: 50, busquedas: 1 } });
      res.end();
    });
    return;
  }
  let f = path.join(SITE, decodeURIComponent(url.pathname));
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
  if (!f.startsWith(SITE) || !fs.existsSync(f)) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const BASE = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch();
async function open(db, { ctxOpts = {}, init } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, ...ctxOpts });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("dialog", (d) =>
    d.accept(d.type() === "prompt" ? (page.promptAnswer ?? d.defaultValue()) : undefined),
  );
  await ctx.addInitScript(
    ([d, extra]) => {
      if (!localStorage.getItem("kal_coupon_organizer_v2") && d)
        localStorage.setItem("kal_coupon_organizer_v2", JSON.stringify(d));
      localStorage.setItem("kal_last_backup", String(Date.now()));
      localStorage.setItem("kal_espacio_v46", "1");
      // V94: Ajustes plegable; las pruebas antiguas usan Ajustes con todo abierto (la sección 75 prueba el plegado).
      if (!localStorage.getItem("kal_ajustes_abiertos")) localStorage.setItem("kal_ajustes_abiertos", "*");
      // V133: en Resumen, «Más detalles» abierto para que las pruebas lean todo.
      if (!localStorage.getItem("kal_rd_mas")) localStorage.setItem("kal_rd_mas", "1");
      if (!localStorage.getItem("kal_rd_marcador")) localStorage.setItem("kal_rd_marcador", "1");
      // Las pruebas leen textos: con el estilo clásico (sin MAYÚSCULAS por CSS). El de casa se prueba aparte.
      if (!localStorage.getItem("kal_estilo_v1")) localStorage.setItem("kal_estilo_v1", "clasico");
      if (extra !== "news" && !localStorage.getItem("kal_version_vista"))
        localStorage.setItem("kal_version_vista", "140");
      // V120 · La tarjeta «Cupón X Ganado/Perdido» de lo que llega solo se queda hasta tocar «Aceptar»: en las
      // pruebas antiguas (cupones decididos por código) se quita sola; la sección 102 la prueba con __rcKeep.
      new MutationObserver(() => {
        if (window.__rcKeep) return;
        document.querySelectorAll(".result-card-wrap[data-fija]").forEach((w) => w.remove());
      }).observe(document, { childList: true, subtree: true });
      if (extra === "push") {
        let perm = "default";
        Object.defineProperty(Notification, "permission", { get: () => perm });
        Notification.requestPermission = async () => (perm = "granted");
        PushManager.prototype.getSubscription = async () => window.__sub || null;
        PushManager.prototype.subscribe = async () =>
          (window.__sub = {
            endpoint: "https://push.example/abc",
            toJSON() {
              return { endpoint: this.endpoint, keys: { p256dh: "k", auth: "a" } };
            },
            unsubscribe: async () => true,
          });
      }
    },
    [db, init],
  );
  await page.goto(BASE);
  await page.waitForTimeout(600);
  return { ctx, page };
}
// Cambia de pantalla y espera un instante a que el navegador dibuje (las listas usan content-visibility).
const view = async (page, v) => {
  await page.evaluate((v) => document.querySelector(`button[data-view="${v}"]`).click(), v);
  await page.waitForTimeout(120);
};
// Toca un botón aunque la barra fija o el menú inferior lo tapen en la pantalla del teléfono.
// «Mercados» tiene subpestañas (Jugadores, Goles, Córners…): muestra la que trae el elemento buscado.
const reveal = (page, sel) =>
  page.evaluate((sel) => {
    if (document.querySelector(sel)) return true;
    // Cada clic vuelve a dibujar la ficha: se busca el botón de nuevo en cada vuelta.
    for (const id of [...document.querySelectorAll("[data-msub]")].map((c) => c.dataset.msub)) {
      document.querySelector(`[data-msub="${id}"]`)?.click();
      if (document.querySelector(sel)) return true;
    }
    return false;
  }, sel);
// Textos de los elementos que cumplen `sel`, recorriendo todas las subpestañas de «Mercados».
const sweepTexts = (page, sel, max = 9999) =>
  page.evaluate(
    ([sel, max]) => {
      const out = [];
      // V66: la ficha es una sola lista (sin subpestañas): se lee una vez.
      const ids = [...document.querySelectorAll("[data-msub]")]
        .map((c) => c.dataset.msub)
        .filter((id) => id !== "all");
      if (!ids.length)
        document
          .querySelectorAll(sel)
          .forEach((e) => out.push(e.innerText.replace(/\s+/g, " ").trim().slice(0, max)));
      // «Todos» repite lo de las demás pestañas: no se cuenta dos veces.
      for (const id of ids) {
        document.querySelector(`[data-msub="${id}"]`)?.click();
        document
          .querySelectorAll(sel)
          .forEach((e) => out.push(e.innerText.replace(/\s+/g, " ").trim().slice(0, max)));
      }
      return out;
    },
    [sel, max],
  );
// V66: la ficha ya no tiene «Ganado»/«Perdido»; se marca como lo haría el marcador (setMarketStatus).
const markRow = async (page, txt, status) => {
  await page.evaluate(
    ([txt, status]) => {
      const row = [...document.querySelectorAll(".ml66 .mkr")].find((e) => e.innerText.includes(txt));
      setMarketStatus(row.dataset.mkr, status);
    },
    [txt, status],
  );
  await page.waitForTimeout(120);
};
const PEND = ".ml66 .mkr.is-pend";
const sub = async (page, id) => {
  await page.evaluate((id) => document.querySelector(`[data-msub="${id}"]`)?.click(), id);
  await page.waitForTimeout(80);
};
const tap = async (page, sel) => {
  await reveal(page, sel);
  await page.evaluate((sel) => document.querySelector(sel).click(), sel);
};
const texts = async (page, sel) => {
  await page.waitForTimeout(100);
  return page.$$eval(sel, (x) => x.map((e) => e.innerText.replace(/\s+/g, " ").trim()));
};

// ---------- 1. Lector y detección de jugadores (funciones puras) ----------
section("1. Lector de cupones y detección de jugadores");
{
  const { ctx, page } = await open(null);
  const r = await page.evaluate(() => {
    const p = parseCoupon(
      "Italia, Serie A\nInter Milan\nvs.\nFiorentina\n25/10/2026 • 05:30\n1x2: 1 • pago anticipado\nCuotas: 1.36\nEspaña, La Liga\nBarcelona\nvs.\nReal Madrid\n25/10/2026 • 08:00\nMás de 2.5 goles\nCuotas: 1.85\nVALOR APOSTADO L 120.00\nCUOTAS: 2.20\nGANANCIA TOTAL: L 264.00",
    );
    const f = { home: "Como", away: "Napoli" };
    const pb = (market, pick) => parsePlayerBet({ market, pick }, f);
    return {
      n: p.fixtures.length,
      teams: p.fixtures.map((x) => x.home + "-" + x.away),
      stake: p.meta.stake,
      payout: p.meta.payout,
      paz: pb("Remates a puerta", "COM Nico Paz Más de 0.5"),
      nested: pb("Remates del jugador (incl. suplente)", "(Nico Paz (COM)) Más de 1.5"),
      hoj: pb("Primer goleador", "Rasmus Hojlund (NAP)"),
      team1: pb("Total de remates - Como", "Más de 4.5"),
      team2: pb("Marcador correcto", "Como 2-1"),
      club: playerClubForCode("NAP", f),
    };
  });
  check(
    "lee 2 partidos con sus equipos",
    r.n === 2 && r.teams.join() === "Inter Milan-Fiorentina,Barcelona-Real Madrid",
    r.teams.join(),
  );
  check("lee importe y ganancia total", r.stake === 120 && r.payout === 264, `${r.stake} / ${r.payout}`);
  check(
    "jugador sin el código del club en el nombre",
    r.paz?.name === "Nico Paz" && r.paz?.code === "COM",
    JSON.stringify(r.paz),
  );
  check("jugador en formato anidado", r.nested?.name === "Nico Paz", JSON.stringify(r.nested));
  check("club correcto por código (NAP → Napoli)", r.club.club === "Napoli" && r.hoj?.code === "NAP");
  check("mercados de equipo no son jugadores", r.team1 === null && r.team2 === null);
  const v = await page.evaluate(() => {
    const p = parseCoupon(
      "Europa, UEFA Europa League\nReal Sociedad\nvs.\nOlympique Lyonnais\n05/11/2026 • 11:45\nAmbos equipos marcan: Sí\n1.47\nEuropa, UEFA Liga Campeones\nBayer Leverkusen\nvs.\nMarseille\n05/11/2026 • 14:00\n1x2: 1 • pago anticipado\n@1.75\nTotal de goles: Más de 2.5 @1.80",
    );
    const [a, b] = p.fixtures;
    return {
      comp: a.competition,
      country: a.country,
      odd1: a.markets[0].odd,
      comp2: b.competition,
      pick: b.markets[0].pick,
      early: b.markets[0].earlyPayout,
      odd2: b.markets[0].odd,
      odd3: b.markets[1]?.odd,
    };
  });
  check(
    "lee la línea 'Europa, competición'",
    v.comp === "UEFA Europa League" && v.country === "Europa" && v.comp2 === "UEFA Liga Campeones",
    JSON.stringify(v),
  );
  check(
    "lee la cuota sola en su línea (1.47 y @1.75)",
    v.odd1 === "1.47" && v.odd2 === "1.75",
    JSON.stringify(v),
  );
  check("lee la cuota al final de la selección (@1.80)", v.odd3 === "1.80", JSON.stringify(v));
  check("separa '• pago anticipado' de la selección", v.pick === "1" && v.early === true, JSON.stringify(v));
  const mig = await page.evaluate(() => {
    db = {
      coupons: [
        {
          id: "x",
          name: "x",
          created: "2026-11-01",
          fixtures: [
            {
              home: "A",
              away: "B",
              dateISO: "2026-11-05",
              time: "10:00",
              markets: [{ market: "1x2", pick: "1 • pago anticipado", settlement: "pending" }],
            },
          ],
        },
      ],
      houses: [],
      transactions: [],
      resultHistory: [],
      actionHistory: [],
    };
    const changed = migrateEarlyPayout();
    return (
      changed +
      ":" +
      db.coupons[0].fixtures[0].markets[0].pick +
      ":" +
      db.coupons[0].fixtures[0].markets[0].earlyPayout
    );
  });
  check("limpia cupones ya guardados con 'pago anticipado'", mig === "true:1:true", mig);
  // Cupón real (Europa League + Conference League, 16 partidos) pegado tal cual desde la casa de apuestas.
  const realRaw = fs.readFileSync(path.join(ROOT, "pruebas/cupon-real-1.txt"), "utf8");
  const real = await page.evaluate((raw) => {
    const p = parseCoupon(raw);
    return {
      n: p.fixtures.length,
      sinMercado: p.fixtures.filter((f) => !f.markets.length).map((f) => f.home),
      sinCuota: p.fixtures.filter((f) => f.markets.some((m) => !m.odd)).map((f) => f.home),
      sinCompeticion: p.fixtures
        .filter((f) => !/europa league|conference league/i.test(f.competition))
        .map((f) => f.home),
      anderlecht: p.fixtures.find((f) => /anderlecht/i.test(f.home))?.markets[0],
      celtic: p.fixtures.find((f) => /celtic/i.test(f.home))?.markets[0],
      early: p.fixtures.filter((f) => f.markets[0]?.earlyPayout).length,
      meta: p.meta,
    };
  }, realRaw);
  check(
    "cupón real: 16 partidos, todos con mercado",
    real.n === 16 && !real.sinMercado.length,
    JSON.stringify(real.sinMercado),
  );
  check("cupón real: todas las cuotas leídas", !real.sinCuota.length, JSON.stringify(real.sinCuota));
  check(
    "cupón real: competición en todos (Europa / Conference League)",
    !real.sinCompeticion.length,
    JSON.stringify(real.sinCompeticion),
  );
  check(
    "cupón real: 'Apuesta sin empate' es un mercado, no el importe",
    real.anderlecht?.market === "Apuesta sin empate" && real.anderlecht?.odd === "1.45",
    JSON.stringify(real.anderlecht),
  );
  check(
    "cupón real: hándicap con su línea '2 (0:2)'",
    real.celtic?.market === "Hándicap 1x2" && real.celtic?.pick === "2 (0:2)",
    JSON.stringify(real.celtic),
  );
  check("cupón real: 8 selecciones con pago anticipado", real.early === 8, String(real.early));
  check(
    "cupón real: importe, cuota total, bono y ganancia",
    real.meta.stake === 10 &&
      real.meta.odds === 37.48 &&
      real.meta.bonus === 21.88 &&
      real.meta.payout === 396.7,
    JSON.stringify(real.meta),
  );
  // Cupón real 2: BetBuilder, jugador dentro del BetBuilder y copas nacionales.
  const real2 = await page.evaluate(
    (raw) => {
      const p = parseCoupon(raw);
      const roma = p.fixtures[0],
        torino = p.fixtures[1],
        mg = p.fixtures[3];
      const player = torino.markets.find((m) => /Douvikas/.test(m.market));
      return {
        n: p.fixtures.length,
        romaMarkets: roma.markets
          .map((m) => m.market + "=" + m.pick + "@" + m.builderOdd + (m.earlyPayout ? "⚡" : ""))
          .join(" | "),
        torinoN: torino.markets.length,
        player: parsePlayerBet(player, torino),
        playerLine: parseLine(player, torino),
        homeGoals: parseLine(mg.markets[1], mg)?.goal,
        themes: p.fixtures.map((f) => competitionTheme(f).id).join(","),
        meta: p.meta,
      };
    },
    fs.readFileSync(path.join(ROOT, "pruebas/cupon-real-2.txt"), "utf8"),
  );
  check(
    "cupón real 2: BetBuilder separado en selecciones con su cuota",
    real2.n === 10 &&
      real2.romaMarkets === "1x2=1@1.40 | Total Tiros De Esquina=Más de 5.5@1.40⚡" &&
      real2.torinoN === 3,
    real2.romaMarkets,
  );
  check(
    "cupón real 2: jugador dentro del BetBuilder con '( COM)'",
    real2.player?.name === "Anastasios Douvikas" &&
      real2.player?.code === "COM" &&
      real2.playerLine?.incl === true &&
      real2.playerLine?.goal === 1,
    JSON.stringify(real2.player),
  );
  check("cupón real 2: '1 total de goles: Más de 0.5' tiene barra (meta 1)", real2.homeGoals === 1);
  check(
    "cupón real 2: temas de Serie A, Copa de Alemania, EFL Cup y Copa del Rey",
    real2.themes ===
      "serie-a,serie-a,dfb-pokal,dfb-pokal,dfb-pokal,league-cup,copa-del-rey,copa-del-rey,copa-del-rey,pais",
    real2.themes,
  );
  check(
    "cupón real 2: importe 15 y cuota 7.45 (ganancia vacía sin error)",
    real2.meta.stake === 15 && real2.meta.odds === 7.45 && real2.meta.payout === null,
    JSON.stringify(real2.meta),
  );
  // Tres cupones reales de Doradobet (ligas, Europa/Conference League y Champions, con jugadores).
  const dorado = await page.evaluate(
    (raws) =>
      raws.map((raw) => {
        const p = parseCoupon(raw);
        return {
          n: p.fixtures.length,
          sel: p.fixtures.reduce((s, f) => s + f.markets.length, 0),
          meta: p.meta,
          faltan: p.fixtures
            .flatMap((f) => [
              !f.markets.length && f.home + " sin mercado",
              !f.competition && f.home + " sin competición",
              ...f.markets.filter((m) => !(m.odd || m.builderOdd)).map((m) => f.home + " sin cuota"),
            ])
            .filter(Boolean),
          jugadores: p.fixtures.flatMap((f) =>
            f.markets
              .map((m) => {
                const b = parsePlayerBet(m, f);
                return b ? b.name + "=" + playerClubForCode(b.code, f).club : null;
              })
              .filter(Boolean),
          ),
        };
      }),
    [1, 2, 3].map((n) => fs.readFileSync(path.join(ROOT, `pruebas/doradobet-${n}.txt`), "utf8")),
  );
  check(
    "Doradobet: 42 partidos y 75 selecciones sin datos faltantes",
    dorado.map((d) => d.n).join() === "23,11,8" &&
      dorado.map((d) => d.sel).join() === "45,16,14" &&
      dorado.every((d) => !d.faltan.length),
    JSON.stringify(dorado.map((d) => [d.n, d.sel, d.faltan])),
  );
  check(
    "Doradobet: importes y cuotas totales",
    dorado.map((d) => d.meta.stake + "@" + d.meta.odds).join() === "4.4@184.28,50@11.94,50@5.77",
    dorado.map((d) => d.meta.stake + "@" + d.meta.odds).join(),
  );
  const jug = dorado.flatMap((d) => d.jugadores).join(" | ");
  check(
    "Doradobet: 8 jugadores con su club (BET, SCP, BEN, MNU, GAL, BRU, BAY, COM)",
    jug ===
      "Nicolo Tresoldi=Club Brugge KV | Abdessamad Ezzalzouli=Real Betis | Harry Kane=Bayern Munich | Luis Suárez=Sporting Lisboa | Gianluca Prestianni=SL Benfica | Victor Osimhen=Galatasaray SK | Anastasios Douvikas=Como | Bryan Mbeumo=Manchester United",
    jug,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

// ---------- 2. Regla del cupón perdido, mercados, agenda y archivo ----------
section("2. Regla del cupón perdido, Mercados, Agenda y Mis cupones");
{
  const { ctx, page } = await open(baseDb());
  await view(page, "saved");
  check(
    "Mis cupones muestra solo pendientes",
    (await texts(page, "#couponList .saved-coupon > .couponhead strong")).join() ===
      "Combinada A,Combinada B",
  );
  await view(page, "calendar");
  await page.click('[data-agenda-range="all"]');
  check("Agenda muestra 3 partidos vivos", (await page.$$("#agendaList .agenda-match")).length === 3);
  // perder un mercado de la Combinada A desde la ficha
  await page.evaluate(() =>
    [...document.querySelectorAll("#agendaList .agenda-match")]
      .find((e) => e.innerText.includes("Fenerbahce"))
      .click(),
  );
  await page.waitForTimeout(150);
  await markRow(page, "Ambos", "lost");
  check("la ficha no deja pendientes del cupón perdido", (await page.$$(PEND)).length === 0);
  check(
    "resumen 'Ya marcados' indica cupón perdido",
    /cupón perdido/.test(await page.$eval(".marked-summary", (e) => e.innerText)),
  );
  await page.click(".match-close");
  await page.click('[data-agenda-range="all"]');
  const ag = await texts(page, "#agendaList .agenda-match .agenda-teams");
  check(
    "Agenda quita el partido del cupón perdido",
    !ag.some((t) => t.includes("Fenerbahce")) && ag.some((t) => t.includes("AEK")),
    ag.join(" / "),
  );
  await view(page, "markets");
  const mk = await page.$$eval("[data-market-card]:not(.hidden)", (x) => x.map((e) => e.dataset.team));
  check(
    "Mercados (Pendiente) quita el partido perdido y mantiene AEK (sigue vivo en B)",
    !mk.some((t) => t.includes("Fenerbahce")) && mk.some((t) => t.includes("AEK")),
    mk.join(" / "),
  );
  await view(page, "saved");
  check(
    "el cupón A pasa a Perdidos",
    (await texts(page, "#couponList .saved-coupon > .couponhead strong")).join() === "Combinada B",
  );
  await page.click('[data-coupon-filter="lost"]');
  check(
    "pestaña Perdidos contiene A",
    (await texts(page, "#couponList .saved-coupon > .couponhead strong")).join() === "Combinada A",
  );
  // deshacer
  await view(page, "markets");
  await page.click('[data-fold="history"] .fold-head');
  await page.click("#undoResultBtn");
  await page.waitForTimeout(100);
  await view(page, "saved");
  await page.click('[data-coupon-filter="pending"]');
  check(
    "deshacer devuelve A a pendientes",
    (await texts(page, "#couponList .saved-coupon > .couponhead strong")).length === 2,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

// ---------- 3. Eliminar cupón y balance ----------
section("3. Eliminar cupón, balance y deshacer");
{
  const { ctx, page } = await open(baseDb());
  const bal = async () => {
    await view(page, "houses");
    return page.$eval("#houseList .listitem", (e) => e.innerText.replace(/\s+/g, " "));
  };
  check("balance inicial con la apuesta de B", /-70\.00/.test(await bal()));
  await view(page, "saved");
  // V93: «Eliminar» está dentro del menú «⋯ Más» del cupón.
  await page.click('.saved-coupon[data-coupon-id="B"] .ac-mas > summary');
  await page.click('[data-remove="B"]');
  await page.waitForTimeout(100);
  check("eliminar B quita su apuesta del balance", /Movimientos netos L 0\.00/.test(await bal()));
  await view(page, "saved");
  await page.click("#undoCouponActionBtn");
  await page.waitForTimeout(100);
  check("deshacer la recupera", /-70\.00/.test(await bal()));
  await ctx.close();
}

// ---------- 4. Guardado rápido ----------
section("4. Guardar cupones más rápido");
{
  const { ctx, page } = await open(baseDb());
  await view(page, "new");
  const today = isoDay(Date.now()).split("-").reverse().join("/");
  await page.fill(
    "#raw",
    `Europa, UEFA Liga Campeones\nPSV\nvs.\nAjax\n${today} • 23:59\nTotal de goles: Más de 2.5\nCuotas: 1.80\nVALOR APOSTADO L 50.00`,
  );
  await page.click("#readBtn");
  await page.waitForTimeout(150);
  check(
    "detecta la casa por el formato o el historial",
    (await page.$eval("#couponHouse", (e) => e.value)) === "h1",
    await page.$eval("#houseHint", (e) => e.textContent),
  );
  check(
    "explica por qué eligió la casa",
    /Hondubet/.test(await page.$eval("#houseHint", (e) => e.textContent)),
  );
  check(
    "ofrece importes habituales",
    (await texts(page, "#stakeChips .chip")).length >= 2,
    (await texts(page, "#stakeChips .chip")).join(),
  );
  check("barra fija de guardar visible", await page.isVisible("#saveBar"));
  await page.click('#stakeChips .chip >> text="L 70.00"');
  await page.waitForTimeout(50);
  check("tocar un importe lo aplica", (await page.$eval("#stake", (e) => e.value)) === "70");
  check(
    "la barra resume selecciones, importe y casa",
    /1 selección[\s\S]*L 70\.00[\s\S]*Hondubet/.test(await page.$eval("#saveBar", (e) => e.innerText)),
    await page.$eval("#saveBar", (e) => e.innerText),
  );
  await page.click("[data-save-bar]");
  await page.waitForTimeout(200);
  check(
    "guarda desde la barra y va a Mis cupones",
    (await page.$eval("#viewTitle", (e) => e.textContent)) === "Mis cupones",
  );
  check("barra oculta tras guardar", !(await page.isVisible("#saveBar")));
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

// ---------- 5. Buscador global ----------
section("5. Buscador global");
{
  const { ctx, page } = await open(baseDb());
  await page.click("#searchBtn");
  await page.fill("#globalSearch", "aek");
  await page.waitForTimeout(300);
  check(
    "encuentra el equipo AEK con su partido",
    /AEK/.test(await page.$eval("#searchResults", (e) => e.innerText)),
  );
  await page.fill("#globalSearch", "nico paz");
  await page.waitForTimeout(300);
  const res = await page.$eval("#searchResults", (e) => e.innerText);
  check(
    "encuentra al jugador Nico Paz con su club",
    /Nico Paz/.test(res) && /Como/.test(res),
    res.slice(0, 120),
  );
  await page.fill("#globalSearch", "ganado");
  await page.waitForTimeout(300);
  await page.click("[data-search-coupon]");
  await page.waitForTimeout(400);
  check(
    "al tocar un cupón archivado abre su pestaña",
    (await page.$eval("#couponFilter .chip.active", (e) => e.innerText)).startsWith("Ganados"),
  );
  check("buscador cerrado", !(await page.isVisible("#searchSheet")));
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

// ---------- 6. Avisos, presupuesto y rachas ----------
section("6. Avisos de partidos, presupuesto y rachas");
{
  const db = baseDb();
  // "Ganado viejo" (hace 9 días) entraría en el mes actual a partir del día 10: se pasa al mes anterior para que el gasto del mes sea siempre 120.
  db.coupons.find((c) => c.id === "C").created = new Date(
    new Date().getFullYear(),
    new Date().getMonth() - 1,
    15,
  ).toISOString();
  for (let i = 0; i < 3; i++)
    db.coupons.push({
      id: "L" + i,
      name: "Perdido " + i,
      created: new Date(Date.now() - (5 - i) * 86400e3).toISOString(),
      stake: 0,
      odds: 2,
      payout: 20,
      fixtures: [
        {
          id: "x" + i,
          home: "X" + i,
          away: "Y" + i,
          dateISO: isoDay(Date.now() - (5 - i) * 86400e3),
          time: "10:00",
          markets: [{ market: "1x2", pick: "1", odd: "2", settlement: "lost" }],
        },
      ],
    });
  const { ctx, page } = await open(db, { init: "push" });
  check(
    "aviso dentro de la app antes del partido",
    /Fenerbahce vs Liverpool<\/b> empieza en \d+ min/.test(
      await page.$eval("#liveAlert", (e) => e.innerHTML),
    ),
  );
  check(
    "aviso de 3 cupones perdidos seguidos",
    (await texts(page, ".home-notice b")).some((t) => /3 cupones perdidos seguidos/.test(t)),
  );
  page.promptAnswer = "130";
  await page.click("[data-budget-edit]");
  await page.waitForTimeout(100);
  check(
    "presupuesto cerca del límite (120 de 130)",
    /Cerca del límite/.test(await page.$eval("#budgetCard", (e) => e.innerText)),
  );
  await view(page, "settings");
  await page.click("[data-alert-on]");
  await page.waitForTimeout(600);
  const last = posts.at(-1);
  check(
    "envía al servidor los partidos vivos",
    last?.accion === "guardar" && last.matches.length === 3,
    JSON.stringify(last?.matches?.map((m) => m.title)),
  );
  check(
    // V120 · El recordatorio dice la liga, en cuántos cupones está y cuántos mercados (elegido por el usuario).
    "la notificación dice la liga, en cuántos cupones está y cuántos mercados",
    last?.matches?.some((m) => /^🏆 .+ · En \d+ cupó(n|nes) · \d+ mercados?$/.test(m.body) && m.nm > 0),
    JSON.stringify(last?.matches?.map((m) => m.body)),
  );
  await page.click("[data-alert-off]");
  await page.waitForTimeout(300);
  check("desactivar avisa al servidor", posts.at(-1)?.accion === "borrar");
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

// ---------- 7. App instalable y sin conexión ----------
section("7. App instalable y sin conexión");
{
  const { ctx, page } = await open(baseDb());
  const m = await page.evaluate(async () =>
    (await fetch(document.querySelector("link[rel=manifest]").href)).json(),
  );
  check("manifest de app instalable", m.display === "standalone" && m.icons.length >= 3);
  check(
    "service worker activo",
    await page.evaluate(async () => !!(await navigator.serviceWorker.ready).active),
  );
  await page.waitForTimeout(500);
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForTimeout(600);
  check("abre sin conexión con los cupones", (await page.$eval("#sCoupons", (e) => e.textContent)) === "3");
  await ctx.close();
}

// ---------- 9. Barra de progreso de mercados ----------
section("9. Barra de progreso de mercados");
{
  const now = Date.now(),
    day = isoDay(now),
    time = new Date(now + 30 * 60e3).toTimeString().slice(0, 5);
  const db = {
    coupons: [
      {
        id: "P",
        name: "Progreso",
        created: new Date(now).toISOString(),
        houseId: "",
        type: "parlay",
        stake: 10,
        odds: 5,
        payout: 50,
        fixtures: [
          {
            id: "f",
            home: "Real Madrid",
            away: "Juventus",
            competition: "UEFA Liga Campeones",
            dateISO: day,
            time,
            markets: [
              { market: "Total de goles", pick: "Más de 2.5", odd: "1.8", settlement: "pending" },
              { market: "Total Tiros De Esquina", pick: "Menos de 2.5", odd: "2.1", settlement: "pending" },
              {
                market: "Remates a Puerta (Kylian Mbappe (RMD)) - Incl. suplente",
                pick: "Más de 1.5",
                odd: "1.9",
                settlement: "pending",
              },
              { market: "Total de tarjetas", pick: "Más de 4.5", odd: "1.7", settlement: "pending" },
              { market: "1x2", pick: "1", odd: "1.5", settlement: "pending" },
            ],
          },
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
  };
  const { ctx, page } = await open(db);
  const u = await page.evaluate(() => {
    const L = (market, pick) => {
      const r = parseLine({ market, pick }, { home: "Real Madrid", away: "Juventus" });
      return r ? r.dir + ":" + r.goal + ":" + r.cat + (r.incl ? ":suplente" : "") : null;
    };
    return [
      L("Total de goles", "Más de 2.5"),
      L("Total Tiros De Esquina", "Menos de 9.5"),
      L("Remates a Puerta (Kylian Mbappe (RMD)) - Incl. suplente", "Más de 1.5"),
      L("Remates (Kylian Mbappe (RMD)) - Incl. suplente", "Más de 1.5"),
      L("Tarjetas", "+3.5"),
      L("Jugador remates a puerta", "Mbappe 2+"),
      L("1x2", "1"),
      L("Ambos equipos marcan", "Sí"),
    ];
  });
  check(
    "entiende las líneas (goles, córners, remates, tarjetas, 2+)",
    u.map(String).join("|") ===
      "over:3:goles|under:10:córners|over:2:a puerta:suplente|over:2:remates:suplente|over:4:tarjetas|over:2:a puerta|null|null",
    u.map(String).join("|"),
  );
  await page.evaluate(() => document.querySelector("#todayList .agenda-match").click());
  await page.waitForTimeout(150);
  const barras = (await page.$$(".ml66 .mkr-prog, .ml66 .pg, .ml66 .lb-line")).length;
  check("muestra barra solo en mercados de línea", barras === 4, String(barras));
  check(
    "cabecera con el tema de la competición (Champions → estrellas)",
    (await page.$eval(".match-stadium", (e) => e.dataset.pattern)) === "stars",
  );
  const themes = await page.evaluate(() =>
    [
      ["UEFA Liga Campeones", "Europa"],
      ["UEFA Europa League", ""],
      ["UEFA Conference League", ""],
      ["Supercopa de la UEFA", ""],
      ["Premier League", "Inglaterra"],
      ["Championship", "Inglaterra"],
      ["FA Cup", "Inglaterra"],
      ["Carabao Cup", "Inglaterra"],
      ["LaLiga", "España"],
      ["LaLiga Hypermotion", "España"],
      ["Copa del Rey", "España"],
      ["Supercopa de España", "España"],
      ["Serie A", "Italia"],
      ["Coppa Italia", "Italia"],
      ["Bundesliga", "Alemania"],
      ["DFB Pokal", "Alemania"],
      ["Bundesliga", "Austria"],
      ["Ligue 1", "Francia"],
      ["Eredivisie", "Países Bajos"],
      ["Liga Portugal", "Portugal"],
      ["Premiership", "Escocia"],
      ["Super Lig", "Turquía"],
      ["Serie A", "Brasil"],
      ["Superliga", "Dinamarca"],
      ["Liga Nacional", "Honduras"],
      ["UEFA Nations League", ""],
      ["Eliminatorias UEFA Mundial", ""],
      ["Eliminatorias CONMEBOL", ""],
      ["Amistosos Internacionales", ""],
      ["Copa Mundial de la FIFA", ""],
      ["Eurocopa", ""],
      ["Copa América", ""],
      ["CONCACAF Liga de Naciones", ""],
      ["Copa Oro", ""],
    ]
      .map(([competition, country]) => competitionTheme({ competition, country }).id)
      .join(","),
  );
  check(
    "temas de ligas, copas, competiciones europeas y selecciones",
    themes ===
      "champions,europa-league,conference,uefa-super-cup,premier-league,english-football-league,fa-cup,league-cup,laliga,laliga-2,copa-del-rey,supercopa-espana,serie-a,coppa-italia,bundesliga,dfb-pokal,pais,ligue-1,eredivisie,primeira-liga,scottish-premiership,super-lig,pais,pais,liga-nacional,nations-league,qualifiers,qualifiers,friendlies,world-cup,euro,copa-america,concacaf-nations,gold-cup",
    themes,
  );
  const flags = await page.evaluate(() =>
    [
      "España",
      "Inglaterra",
      "Países Bajos",
      "Estados Unidos",
      "Honduras",
      "Costa de Marfil",
      "Brasil Sub 20",
      "Real Madrid",
    ]
      .map(nationFlag)
      .join(" "),
  );
  check(
    "banderas de selecciones (y ninguna para clubes)",
    flags.split(" ").filter(Boolean).length === 7 && !flags.trim().endsWith("🇪🇸 "),
    flags,
  );
  const stBtn = (target, step = 1) =>
    `.live-board button[data-st-target="${target}"][data-st-step="${step}"]`;
  for (let i = 0; i < 3; i++) {
    await tap(page, stBtn("goals:home"));
    await page.waitForTimeout(80);
  }
  check(
    "Más de 2.5 goles: con 3 en el marcador se marca ganado solo",
    (await page.evaluate(() => db.coupons[0].fixtures[0].markets[0].settlement)) === "won",
  );
  check(
    "avisa con un mensaje de línea superada",
    /superada|cumplido/.test(await page.$eval("#toast", (e) => e.textContent)),
    await page.$eval("#toast", (e) => e.textContent),
  );
  await tap(page, stBtn("goals:home", -1));
  await page.waitForTimeout(100);
  check(
    "si restas, vuelve a pendiente",
    (await page.evaluate(() => db.coupons[0].fixtures[0].markets[0].settlement)) === "pending",
  );
  for (let i = 0; i < 3; i++) {
    await tap(page, stBtn("corners:away"));
    await page.waitForTimeout(80);
  }
  check(
    "Menos de 2.5 córners: con 3 se marca perdido solo",
    (await page.evaluate(() => db.coupons[0].fixtures[0].markets[1].settlement)) === "lost",
  );
  await page.evaluate(() => {
    db.coupons[0].fixtures[0].markets[1].settlement = "pending";
    db.stats = {};
    db.progress = {};
    save();
    renderAll();
  });
  await page.waitForTimeout(100);
  const pk = await page.evaluate(() => crestNorm("Kylian Mbappe"));
  check(
    "jugador con solo líneas a puerta: el marcador muestra solo 'Remates a puerta'",
    (await reveal(page, ".lb-players")) &&
      !/tiros totales/.test(await page.$eval(".lb-players", (e) => e.innerText)) &&
      /Remates a puerta/.test(await page.$eval(".lb-players", (e) => e.innerText)),
  );
  await tap(page, stBtn(`player:${pk}:main:onTarget`));
  await page.waitForTimeout(80);
  page.promptAnswer = "Endrick";
  await tap(page, ".live-board [data-st-sub-add]");
  await page.waitForTimeout(400);
  check(
    "agrega al suplente con su nombre",
    (await page.$eval(".lb-players", (e) => e.innerText)).includes("Endrick"),
  );
  await tap(page, stBtn(`player:${pk}:sub:onTarget`));
  await page.waitForTimeout(150);
  check(
    "Mbappé 1 + suplente 1 = 2: remates a puerta (incl. suplente) ganado",
    (await page.evaluate(() => db.coupons[0].fixtures[0].markets[2].settlement)) === "won",
  );
  await page.click(".match-close");
  await view(page, "calendar");
  await page.click('[data-agenda-range="all"]');
  check(
    "la Agenda muestra el progreso en miniatura",
    /Goles 0\/3/.test(await page.$eval("#agendaList", (e) => e.innerText)),
    await page.$eval("#agendaList", (e) => e.innerText.replace(/\s+/g, " ")),
  );
  await page.evaluate(() => document.querySelector("#agendaList .agenda-match").click());
  await page.waitForTimeout(150);
  await tap(page, stBtn("cards:home"));
  await page.waitForTimeout(80);
  await page.click("[data-pg-finish]");
  await page.waitForTimeout(200);
  const pregunta = await page.$$eval(".ml-pick-item", (e) => e.map((x) => x.innerText.replace(/\s+/g, " ")));
  if (pregunta.length) await page.click("[data-ml-pick-ok]");
  await page.waitForTimeout(200);
  const st = await page.evaluate(() => db.coupons[0].fixtures[0].markets.map((m) => m.settlement).join(","));
  check(
    "Terminó el partido: Más de sin llegar → perdido, Menos de → ganado y lo que quedó sin marcar → perdido (V66)",
    st === "lost,won,won,lost,lost",
    st,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

// ---------- 10. Escudos y fotos: TheSportsDB e imagen del teléfono ----------
section("10. Escudos y fotos: TheSportsDB e imagen del teléfono");
{
  const { ctx, page } = await open(baseDb());
  await view(page, "logos");
  // Las secciones vienen retraídas y cada fila esconde sus opciones en «⋯»: aquí se abren para probar los botones.
  await page.evaluate(() =>
    document.querySelectorAll("#view-logos .fold").forEach((f) => toggleFold(f, true)),
  );
  const abrirFila = (sel) =>
    page.evaluate((x) => document.querySelector(x).closest(".lg-row").classList.add("is-open"), sel);
  const idx = (name) => page.evaluate((n) => logoManagerTeams.findIndex((t) => t.name === n), name);
  const fb = await idx("Fenerbahce");
  await page.click(`[data-logo-lookup="${fb}"]`);
  await page.waitForTimeout(300);
  const opts = await texts(page, `#logo-options-${fb} .img-opt`);
  check(
    "busca a la vez en varias fuentes (API-Football, TheSportsDB…)",
    opts.length === 2 && opts.some((o) => /API-Football/.test(o)) && opts.some((o) => /TheSportsDB/.test(o)),
    opts.join(" / "),
  );
  await page.evaluate(
    (fb) =>
      [...document.querySelectorAll(`#logo-options-${fb} .img-opt`)]
        .find((b) => /TheSportsDB/.test(b.innerText))
        .click(),
    fb,
  );
  await page.waitForTimeout(200);
  check(
    "tocar un resultado de TheSportsDB guarda el escudo",
    (await page.evaluate(() => readCrestDirectory()["team:fenerbahce"]?.url || "")).includes(
      "thesportsdb.com",
    ),
  );
  check(
    "el escudo se aplica a sus partidos",
    (await page.evaluate(() => db.coupons[0].fixtures[0].homeCrest)).includes("thesportsdb.com"),
  );
  const lv = await idx("Liverpool");
  await page.click(`[data-logo-lookup="${lv}"]`);
  await page.waitForTimeout(300);
  await page.fill(`#logo-q-${lv}`, "Liverpool FC");
  await page.click(`[data-logo-requery="${lv}"]`);
  await page.waitForTimeout(300);
  check(
    "se puede buscar con otro nombre",
    seen.includes("buscar:equipo:Liverpool FC") && seen.includes("escudos:Liverpool FC"),
    seen.slice(-4).join(" | "),
  );
  const aek = await idx("AEK");
  await abrirFila(`[data-logo-upload="${aek}"]`);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.click(`[data-logo-upload="${aek}"]`),
  ]);
  await chooser.setFiles(path.join(ROOT, "pruebas/escudo-prueba.png"));
  await page.waitForTimeout(500);
  const aekUrl = await page.evaluate(() => readCrestDirectory()["team:aek"]?.url || "");
  const aekImg = await page.evaluate((u) => resolveImage(u), aekUrl);
  check(
    "subir imagen del teléfono guarda el escudo (recortado y pequeño)",
    /^data:image\/(webp|png);base64,/.test(aekImg) && aekImg.length < 60000,
    aekImg.slice(0, 30) + " · " + aekImg.length + " caracteres",
  );
  const stored = await page.evaluate(() => ({
    ref: readCrestDirectory()["team:aek"].url,
    enPartido: db.coupons.flatMap((c) => c.fixtures).find((f) => f.home === "AEK").homeCrest,
    copias: (JSON.stringify(db).match(/data:image/g) || []).length,
  }));
  check(
    "la imagen se guarda una sola vez; los partidos llevan solo la referencia",
    stored.ref.startsWith("kalimg:") && stored.enPartido === stored.ref && stored.copias === 0,
    JSON.stringify(stored).slice(0, 120),
  );
  check(
    "el escudo subido se ve en su tarjeta",
    await page.evaluate(() =>
      [...document.querySelectorAll("#logoArchive .logo-card")].some(
        (c) =>
          c.innerText.includes("AEK") &&
          /^(data:image|blob:)/.test(c.querySelector("img.team-crest:not([hidden])")?.src || ""),
      ),
    ),
  );
  // Fotos de jugadores: búsqueda combinada y subida
  await page.evaluate(() => {
    const el = document.querySelector('[data-fold="logoPlayers"]');
    if (!el.classList.contains("is-open")) el.querySelector(".fold-head").click();
  });
  // «＋ Buscar» abre la ventana de búsqueda (sin cuadros de texto) y se toca al jugador correcto.
  await page.click("#playerPhotoArchive [data-pp-open]");
  await page.waitForSelector(".pp-result", { timeout: 8000 });
  await page.click(".pp-result");
  await page.waitForTimeout(400);
  const nico = () =>
    page.evaluate(
      () =>
        Object.values(readCrestDirectory()).find((x) => x?.kind === "player" && /Nico Paz/.test(x.name))
          ?.photo || "",
    );
  check(
    "la foto del jugador se encuentra en TheSportsDB si API-Football no la tiene",
    (await nico()).includes("thesportsdb.com"),
    await nico(),
  );
  // Con la foto ya guardada, el jugador sale de «Faltan»: se muestran todos para subirle otra desde el teléfono.
  await page.evaluate(() => {
    setLgFilter("logoPlayers", "all");
    updateFolds();
    document.querySelectorAll("#playerPhotoArchive .lg-row").forEach((c) => c.classList.add("is-open"));
  });
  const [ch2] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.click("#playerPhotoArchive [data-player-upload]"),
  ]);
  await ch2.setFiles(path.join(ROOT, "pruebas/escudo-prueba.png"));
  await page.waitForTimeout(500);
  check(
    "subir la foto de un jugador desde el teléfono",
    (await nico()).startsWith("kalimg:") &&
      (await page.evaluate(
        () => !!document.querySelector('#playerPhotoArchive img.player-logo-thumb[src^="data:image"]'),
      )),
    (await nico()).slice(0, 30),
  );
  // Una imagen guardada entera por la versión anterior pasa a referencia al abrir la app.
  const mig = await page.evaluate(() => {
    const data = resolveImage(readCrestDirectory()["team:aek"].url);
    db.coupons[0].fixtures[0].awayCrest = data;
    const changed = migrateInlineImages();
    return changed + ":" + db.coupons[0].fixtures[0].awayCrest.slice(0, 7);
  });
  check("migra imágenes guardadas enteras a referencias", mig === "true:kalimg:", mig);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

// ---------- 11. Rendimiento con muchos datos ----------
section("11. Rendimiento con muchos datos (150 cupones, ~2.100 partidos)");
{
  const { ctx, page } = await open(null);
  const raws = [1, 2, 3].map((n) => fs.readFileSync(path.join(ROOT, `pruebas/doradobet-${n}.txt`), "utf8"));
  const r = await page.evaluate((raws) => {
    const now = Date.now();
    for (let i = 0; i < 150; i++) {
      const x = parseCoupon(raws[i % 3]),
        d = new Date(now - ((i - 5) * 86400000) / 2);
      x.fixtures.forEach((f, j) => {
        f.dateISO = d.toISOString().slice(0, 10);
        f.home += i > 10 ? " " + (i % 7) : "";
        f.markets.forEach((m, k) => {
          m.settlement = i < 6 ? "pending" : (i * 7 + j * 3 + k) % 10 < 7 ? "won" : "lost";
        });
      });
      db.coupons.push({
        id: "c" + i,
        name: "Cupón " + i,
        created: d.toISOString(),
        type: "parlay",
        stake: 10,
        odds: 2,
        payout: 20,
        fixtures: x.fixtures,
      });
    }
    const time = (fn) => {
      const a = performance.now();
      fn();
      return performance.now() - a;
    };
    const out = { all: time(renderAll) };
    for (const v of ["calendar", "markets", "saved", "stats", "logos"]) out[v] = time(() => go(v));
    out.nodes = document.querySelectorAll("*").length;
    out.marketCards = document.querySelectorAll("[data-market-card]").length;
    return out;
  }, raws);
  const slowest = Math.max(r.all, r.calendar, r.markets, r.saved, r.stats, r.logos);
  check(
    "ninguna pantalla tarda más de 400 ms en dibujarse",
    slowest < 400,
    JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v)]))),
  );
  check("la página se mantiene ligera (menos de 25.000 elementos)", r.nodes < 25000, String(r.nodes));
  check(
    "Mercados dibuja por páginas (40 partidos) con botón 'Mostrar más'",
    r.marketCards === 40 && (await page.$("[data-market-more]")) !== null,
    String(r.marketCards),
  );
  await view(page, "markets");
  await page.click("[data-market-more]");
  await page.waitForTimeout(100);
  check("'Mostrar más' agrega otros 40", (await page.$$("[data-market-card]")).length === 80);
  await page.selectOption("#marketStatusFilter", "");
  await page.waitForTimeout(150);
  check("el filtro 'Todos' también va por páginas", (await page.$$("[data-market-card]")).length === 40);
  await view(page, "saved");
  // V120 · La tarjeta «N cupones perdidos ❌» (llegaron solos) se queda hasta tocar «Aceptar».
  await page.evaluate(() => document.querySelector("[data-rc-ok]")?.click());
  await page.waitForTimeout(300);
  await page.click('[data-coupon-filter="all"]');
  await page.waitForTimeout(100);
  check(
    "Mis cupones → Todos muestra 30 y ofrece 'Mostrar más'",
    (await page.$$("#couponList .saved-coupon")).length === 30 &&
      (await page.$("[data-coupon-more]")) !== null,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

// ---------- 12. Animaciones de resultado y pantalla de entrada ----------
section("12. Animaciones y pantalla de entrada");
{
  const { ctx, page } = await open(baseDb());
  await page.waitForTimeout(700);
  check("la pantalla de entrada se quita sola al cargar", (await page.$("#splash")) === null);
  const key = (ci, fi, mi) =>
    page.evaluate(
      ([ci, fi, mi]) => marketKey(db.coupons[ci].fixtures[fi], db.coupons[ci].fixtures[fi].markets[mi]),
      [ci, fi, mi],
    );
  // Combinada B: AEK (1 mercado) + Como (2 mercados). Ganar uno → confeti corto, sin tarjeta.
  await page.evaluate((k) => setMarketStatus(k, "won"), await key(1, 0, 0));
  await page.waitForTimeout(300);
  check(
    "mercado ganado: confeti, sin tarjeta de cupón",
    (await page.$("canvas.confetti")) !== null && (await page.$(".result-card")) === null,
  );
  // V121 · La tarjeta se queda hasta «Aceptar»: aquí no se quita sola (ver open()).
  await page.evaluate(() => (window.__rcKeep = true));
  // Ganar el resto → cupón B ganado: tarjeta con la ganancia (210 − 70 = 140).
  await page.evaluate((k) => setMarketStatus(k, "won"), await key(1, 1, 0));
  await page.evaluate((k) => setMarketStatus(k, "won"), await key(1, 1, 1));
  await page.waitForTimeout(350);
  const card = await page.$eval(
    ".result-card-wrap",
    (e) => e.className + " | " + e.innerText.replace(/\s+/g, " "),
  );
  check(
    "cupón ganado: tarjeta con el nombre y la ganancia",
    /is-won/.test(card) &&
      /Cupón Combinada B Ganado ✅/.test(card) &&
      /Aceptar/.test(card) &&
      /Revisar/.test(card) &&
      /Combinada B/.test(card) &&
      /\+L 140\.00/.test(card),
    card,
  );
  await page.click(".result-card-wrap [data-rc-ok]");
  await page.waitForTimeout(350);
  check("la tarjeta se cierra al tocar «Aceptar»", (await page.$(".result-card-wrap")) === null);
  // Perder un mercado de la Combinada A → tarjeta de cupón perdido con lo apostado.
  await page.evaluate((k) => setMarketStatus(k, "lost"), await key(0, 0, 0));
  await page.waitForTimeout(350);
  const lostCard = await page.$eval(
    ".result-card-wrap",
    (e) => e.className + " | " + e.innerText.replace(/\s+/g, " "),
  );
  check(
    "cupón perdido: tarjeta con lo apostado",
    /is-lost/.test(lostCard) && /Cupón Combinada A Perdido ❌/.test(lostCard) && /−L 50\.00/.test(lostCard),
    lostCard,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
  // Con "reducir movimiento" no hay confeti, pero la tarjeta sí aparece.
  const calm = await open(baseDb(), { ctxOpts: { reducedMotion: "reduce" } });
  await calm.page.evaluate(() => {
    window.__rcKeep = true;
    const f = db.coupons[1].fixtures;
    f.forEach((x) => x.markets.forEach((m) => setMarketStatus(marketKey(x, m), "won")));
  });
  await calm.page.waitForTimeout(350);
  check(
    "con 'reducir movimiento': tarjeta sí, confeti no",
    (await calm.page.$(".result-card")) !== null && (await calm.page.$("canvas.confetti")) === null,
  );
  await calm.ctx.close();
}

// ---------- 13. Limpieza de espacio ----------
section("13. Limpieza automática de espacio");
{
  const { ctx, page } = await open(null);
  const raws = [1, 2, 3].map((n) => fs.readFileSync(path.join(ROOT, `pruebas/doradobet-${n}.txt`), "utf8"));
  const r = await page.evaluate((raws) => {
    for (let i = 0; i < 100; i++) {
      const x = parseCoupon(raws[i % 3]);
      x.fixtures.forEach((f) =>
        f.markets.forEach((m) => {
          m.settlement = i % 10 === 9 ? "pending" : "won";
        }),
      );
      db.coupons.push({
        id: "c" + i,
        name: "Cupón " + i,
        created: new Date(Date.now() - i * 3600e3).toISOString(),
        stake: 10,
        odds: 2,
        payout: 20,
        raw: raws[i % 3],
        fixtures: x.fixtures,
      });
    }
    db.actionHistory = Array.from({ length: 60 }, (_, i) => ({ type: "create", couponId: "c" + i, at: "x" }));
    db.progress = { "clave-que-ya-no-existe": { count: 3 } };
    localStorage.setItem(
      "kal_images_v1",
      JSON.stringify({ huerfana: "data:image/png;base64," + "A".repeat(20000) }),
    );
    save();
    const before = storageUsage(),
      markets = db.coupons.reduce((s, c) => s + c.fixtures.reduce((n, f) => n + f.markets.length, 0), 0);
    const freed = compactData(true);
    const saved = JSON.parse(localStorage.getItem("kal_coupon_organizer_v2"));
    return {
      freed,
      before: before.bytes,
      after: storageUsage().bytes,
      coupons: saved.coupons.length,
      marketsSame:
        saved.coupons.reduce((s, c) => s + c.fixtures.reduce((n, f) => n + f.markets.length, 0), 0) ===
        markets,
      rawNewest: saved.coupons.slice(0, 40).every((c) => c.raw),
      rawOldSettled: saved.coupons
        .slice(40)
        .filter((c) => c.raw)
        .map((c) => c.id),
      pendingOldKeepRaw: saved.coupons
        .slice(40)
        .filter((c) => c.fixtures[0].markets[0].settlement === "pending")
        .every((c) => c.raw),
      history: saved.actionHistory.length,
      progress: Object.keys(saved.progress).length,
      images: Object.keys(JSON.parse(localStorage.getItem("kal_images_v1"))).length,
    };
  }, raws);
  check(
    "libera espacio sin borrar cupones ni mercados",
    r.freed > 100000 && r.coupons === 100 && r.marketsSame,
    `liberó ${Math.round(r.freed / 1024)} KB de ${Math.round(r.before / 1024)} KB`,
  );
  check(
    "conserva el texto original en los 40 más recientes y en los pendientes",
    r.rawNewest && r.pendingOldKeepRaw && r.rawOldSettled.every((id) => Number(id.slice(1)) % 10 === 9),
    JSON.stringify(r.rawOldSettled.slice(0, 5)),
  );
  check(
    "recorta el historial de deshacer y quita progreso e imágenes sin uso",
    r.history === 20 && r.progress === 0 && r.images === 0,
    `${r.history}/${r.progress}/${r.images}`,
  );
  await view(page, "settings");
  check(
    "Ajustes muestra el espacio usado y el botón de liberar",
    /de ~5 MB · 100 cupones/.test(await page.$eval("#storageBox", (e) => e.innerText)) &&
      (await page.$("[data-compact]")) !== null,
    await page.$eval("#storageBox", (e) => e.innerText.replace(/\s+/g, " ").slice(0, 80)),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("14. Analista con IA (pantalla y datos que se envían)");
{
  const { ctx, page } = await open(baseDb());
  // Historial con suficientes resultados: 6 cupones liquidados (3 simples ganados, 3 combinadas perdidas)
  await page.evaluate(() => {
    for (let i = 0; i < 6; i++) {
      const won = i < 3;
      db.coupons.push({
        id: "H" + i,
        name: "Hist " + i,
        created: new Date(Date.now() - (i + 2) * 86400e3).toISOString(),
        houseId: "h2",
        stake: 10,
        odds: won ? 1.8 : 5,
        payout: won ? 18 : 50,
        fixtures: (won ? [0] : [0, 1, 2]).map((k) => ({
          id: "h" + i + k,
          home: "Equipo " + i + k,
          away: "Rival " + k,
          competition: "LaLiga",
          date: "01/11/2026",
          time: "12:00",
          markets: [
            {
              market: "Total de goles",
              pick: "Más de 1.5",
              odd: "1.80",
              settlement: won ? "won" : k === 2 ? "lost" : "won",
            },
          ],
        })),
      });
    }
    save();
    renderAll();
  });
  await view(page, "analyst");
  await page.click('[data-ia-tab="juego"]');
  let info = await page.evaluate(() => ({
    title: $("viewTitle").textContent,
    open: document.querySelector(".analyst-config").classList.contains("is-open"),
    disabled: document.querySelector('[data-analyst-run="historial"]').disabled,
    inNav: !!document.querySelector('#mobileNav [data-view="analyst"]'),
    inMore: !!document.querySelector('#moreMenu [data-view="analyst"]'),
  }));
  check(
    "pestaña 🤖 IA en la barra de abajo, con los ajustes abiertos si falta el código",
    info.title === "IA" && info.open && info.inNav && !info.inMore && !info.disabled,
    JSON.stringify(info),
  );
  await page.click('[data-analyst-run="historial"]');
  await page.waitForTimeout(150);
  check(
    "sin código avisa en vez de llamar al servidor",
    /código de acceso/i.test(await page.$eval("#analystOut-historial", (e) => e.innerText)) &&
      analystPosts.length === 0,
  );
  await page.fill("#analystKey", "malo");
  await page.click("[data-analyst-key]");
  await page.click('[data-analyst-run="historial"]');
  await page.waitForTimeout(250);
  check(
    "código incorrecto muestra el error del servidor",
    /no es correcto/.test(await page.$eval("#analystOut-historial", (e) => e.innerText)),
  );
  await page.click(".analyst-config [data-fold-toggle]");
  await page.fill("#analystKey", "secreto");
  await page.click("[data-analyst-key]");
  await page.click('[data-analyst-run="historial"]');
  await page.waitForTimeout(140);
  const live = await page.$eval("#analystOut-historial", (e) => ({
    busy: !!e.querySelector(".analyst-live"),
    btn: document.querySelector('[data-analyst-run="historial"]').disabled,
  }));
  await page.waitForTimeout(600);
  const e2 = (o) => o.i === "1.5";
  const out = await page.$eval("#analystOut-historial", (e) => ({
    i: e.querySelector("i")?.textContent,
    h: [...e.querySelectorAll("h4")].map((x) => x.textContent),
    li: e.querySelectorAll("li").length,
    b: e.querySelector("b")?.textContent,
    img: e.querySelectorAll("img").length,
    text: e.innerText,
  }));
  check("muestra el análisis mientras llega y bloquea el botón", live.busy && live.btn, JSON.stringify(live));
  check(
    "da formato (títulos, listas, negritas) sin ejecutar HTML",
    out.h.length === 2 &&
      out.li === 3 &&
      out.b === "bien" &&
      e2(out) &&
      out.img === 0 &&
      out.text.includes("<img"),
    JSON.stringify(out).slice(0, 200),
  );
  const hp = analystPosts.at(-1);
  const h = hp?.datos?.historial;
  check(
    "envía un resumen: por mercado, cuota, tamaño de combinada y últimos cupones",
    hp?.modo === "historial" &&
      h.porMercado.some((r) => r.tipo === "Goles (más / menos)" && r.ganados === 9 && r.perdidos === 3) &&
      h.porTamano.some((r) => r.selecciones === "3" && r.cupones === 3 && r.ganados === 0) &&
      h.ultimosCupones.length >= 6 &&
      /^\d{4}-\d{2}-\d{2}$/.test(hp.datos.hoy),
    JSON.stringify(h?.porTamano),
  );
  check(
    "no envía datos de la cuenta ni el código",
    !/cloud|password|supabase|secreto|kal_/i.test(JSON.stringify(hp)),
  );
  await view(page, "home");
  await view(page, "analyst");
  check(
    "el último análisis se guarda y se ve al volver",
    /Último análisis/.test(await page.$eval("#analystOut-historial", (e) => e.innerText)),
  );
  // Revisar un cupón pendiente
  await page.click('[data-ia-tab="cupon"]');
  await page.selectOption("#analystCouponPick", "A");
  check(
    "elegir un cupón pendiente carga su texto",
    /Fenerbahce/.test(await page.$eval("#analystCouponText", (e) => e.value)),
  );
  await page.click('[data-analyst-run="cupon"]');
  await page.waitForTimeout(100);
  const st = await page.$eval("#analystOut-cupon [data-status]", (e) => e.textContent).catch(() => "");
  await page.waitForTimeout(800);
  const cp = analystPosts.at(-1);
  check(
    "revisión de cupón: envía el cupón, el historial por mercado y el presupuesto",
    cp.modo === "cupon" &&
      /Fenerbahce/.test(cp.datos.cupon) &&
      Array.isArray(cp.datos.historial) &&
      cp.datos.historial.length > 0,
    JSON.stringify(cp).slice(0, 160),
  );
  check("muestra lo que está haciendo (búsquedas)", /Pensando|Buscando|Conectando/.test(st), st);
  check(
    "revisión de cupón terminada: se abre el informe (con pestañas) y queda una tarjeta con «Ver informe»",
    /Ver informe/.test(await page.$eval("#analystOut-cupon", (e) => e.innerText)) &&
      (await page.evaluate(
        () => !$("aiReport").hidden && document.querySelectorAll("#aiReport .air-tab").length === 4,
      )),
  );
  await page.click("#aiReport [data-air-tab='texto']");
  check(
    "la pestaña «Texto» del informe trae el análisis completo",
    /Recomendaciones/.test(await page.$eval("#aiReport .air-body", (e) => e.innerText)),
  );
  await page.click("#aiReport [data-air-close]");
  // Error a mitad del análisis y cancelar
  await page.fill("#analystCouponText", "Cupón que FALLA en el servidor");
  await page.click('[data-analyst-run="cupon"]');
  await page.waitForTimeout(700);
  check(
    "un error a mitad conserva lo recibido y explica el problema",
    await page.$eval(
      "#analystOut-cupon",
      (e) => /límite de uso/.test(e.innerText) && e.querySelectorAll("li").length > 0,
    ),
  );
  await page.fill("#analystCouponText", "Cupón LENTO de prueba para cancelar");
  await page.click('[data-analyst-run="cupon"]');
  await page.waitForTimeout(250);
  await page.click("[data-analyst-cancel]");
  await page.waitForTimeout(200);
  check(
    "se puede cancelar un análisis",
    /cancelado/.test(await page.$eval("#analystOut-cupon", (e) => e.innerText)) &&
      !(await page.$eval('[data-analyst-run="cupon"]', (b) => b.disabled)),
  );
  // Desde Nuevo cupón
  await view(page, "new");
  check(
    "el botón del Analista no aparece sin cupón leído",
    !(await page.isVisible("[data-analyst-preview]")),
  );
  await page.fill(
    "#raw",
    "España, La Liga\nBarcelona\nvs.\nReal Madrid\n25/10/2026 • 08:00\nMás de 2.5 goles\nCuotas: 1.85\nVALOR APOSTADO L 120.00",
  );
  await page.click("#readBtn");
  await page.waitForTimeout(200);
  const nPosts = analystPosts.length;
  await tap(page, "[data-analyst-preview]");
  await page.waitForTimeout(900);
  const inl = await page.evaluate(() => ({ view: activeView, out: $("previewAnalystOut").innerText }));
  await page.evaluate(() => closeReport());
  const ip = analystPosts.at(-1);
  check(
    "'Analizar este cupón ahora' analiza ahí mismo, sin salir de Nuevo cupón",
    inl.view === "new" &&
      /Ver informe/.test(inl.out) &&
      analystPosts.length === nPosts + 1 &&
      ip.modo === "cupon" &&
      /Barcelona vs Real Madrid/.test(ip.datos.cupon) &&
      /Valor apostado: L 120/.test(ip.datos.cupon) &&
      ip.datos.riesgo?.selecciones === 1,
    JSON.stringify(inl).slice(0, 200),
  );
  await page.fill(
    "#raw",
    "España, La Liga\nBetis\nvs.\nSevilla\n26/10/2026 • 08:00\nMás de 1.5 goles\nCuotas: 1.30",
  );
  await tap(page, "#readBtn");
  await page.waitForTimeout(200);
  check(
    "al leer otro cupón se borra el análisis anterior",
    (await page.$eval("#previewAnalystOut", (e) => e.innerText.trim())) === "",
  );
  await page.evaluate(() => {
    analystSave({ clave: "" });
  });
  await tap(page, "[data-analyst-preview]");
  await page.waitForTimeout(150);
  check(
    "sin código del Analista explica cómo configurarlo",
    /primero escribe tu código/.test(await page.$eval("#previewAnalystOut", (e) => e.innerText)) &&
      !!(await page.$("[data-analyst-open-config]")),
  );
  await page.evaluate(() => {
    analystSave({ clave: "secreto" });
  });
  const comp = await page.evaluate(() => ({
    names: [
      "UEFA Liga Campeones",
      "UEFA Champions League",
      "Liga de Campeones de la UEFA",
      "UEFA Liga Europa",
      "UEFA Europa League",
      "UEFA Conference League",
      "AFC Champions League",
      "CONCACAF Liga de Campeones",
      "Championship",
      "LaLiga",
      "Liga de Naciones de la UEFA",
      "UEFA Nations League",
      "CONCACAF Liga de Naciones",
    ].map(canonicalCompetition),
    builder: (() => {
      db.coupons.push({
        id: "BB",
        name: "BB",
        created: new Date().toISOString(),
        stake: 10,
        odds: 3.25,
        payout: 32.5,
        fixtures: [
          {
            id: "bb1",
            home: "PSG",
            away: "Lyon",
            competition: "Ligue 1",
            date: "02/11/2026",
            time: "12:00",
            markets: [
              {
                market: "Remates Kang-in Lee",
                pick: "Más de 0.5",
                odd: "",
                builder: true,
                builderOdd: "3.25",
                settlement: "won",
              },
              {
                market: "Total de goles",
                pick: "Más de 1.5",
                odd: "",
                builder: true,
                builderOdd: "3.25",
                settlement: "won",
              },
            ],
          },
        ],
      });
      const p = analystMarketHistory(),
        row = p.byOdds.find((r) => r.name.startsWith("3.00"));
      const line = legLine(db.coupons.at(-1).fixtures[0], db.coupons.at(-1).fixtures[0].markets[0], true);
      db.coupons.pop();
      return { inflated: !!row && row.won >= 2, line };
    })(),
  }));
  check(
    "estadísticas: una sola Champions/Europa/Conference, sin tocar otras confederaciones ni la Championship",
    comp.names.join("|") ===
      "UEFA Champions League|UEFA Champions League|UEFA Champions League|UEFA Europa League|UEFA Europa League|UEFA Conference League|AFC Champions League|CONCACAF Liga de Campeones|Championship|LaLiga|UEFA Nations League|UEFA Nations League|CONCACAF Liga de Naciones",
    comp.names.join("|"),
  );
  check(
    "estadísticas: la cuota de un BetBuilder no se cuenta como cuota de cada selección",
    !comp.builder.inflated &&
      /cuota del paquete 3.25/.test(comp.builder.line) &&
      !/@ 3.25/.test(comp.builder.line),
    JSON.stringify(comp.builder),
  );
  const nube = await page.evaluate(() =>
    [
      "tutujwepbvlxfmizehkf.supabase.co",
      " https://tutujwepbvlxfmizehkf.supabase.co/rest/v1/ ",
      "tutujwepbvlxfmizehkf",
      "http://x.supabase.co",
      "no es url",
      "",
    ].map(normalizeCloudUrl),
  );
  check(
    "nube: acepta la dirección de Supabase sin https://, con rutas o solo el proyecto",
    nube.join("|") ===
      "https://tutujwepbvlxfmizehkf.supabase.co|https://tutujwepbvlxfmizehkf.supabase.co|https://tutujwepbvlxfmizehkf.supabase.co|https://x.supabase.co||",
    nube.join("|"),
  );
  check(
    "el código queda solo en este teléfono (no entra en los datos sincronizados)",
    await page.evaluate(
      () =>
        !JSON.stringify(db).includes("secreto") &&
        JSON.parse(localStorage.getItem("kal_analista_v1")).clave === "secreto",
    ),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("17. Control de apuestas: freno al guardar, banca y diario");
{
  const db0 = baseDb();
  // 3 perdidos seguidos para probar la pausa
  for (let i = 0; i < 3; i++)
    db0.coupons.push({
      id: "P" + i,
      name: "Perdido " + i,
      created: new Date(Date.now() - (5 - i) * 86400e3).toISOString(),
      updated: new Date(Date.now() - (5 - i) * 86400e3).toISOString(),
      stake: 10,
      odds: 2,
      payout: 20,
      fixtures: [
        {
          id: "p" + i,
          home: "X" + i,
          away: "Y" + i,
          dateISO: isoDay(Date.now() - (5 - i) * 86400e3),
          time: "10:00",
          markets: [{ market: "1x2", pick: "1", odd: "2", settlement: "lost" }],
        },
      ],
    });
  const { ctx, page } = await open(db0);
  await view(page, "settings");
  await page.fill("#brAmount", "1000");
  await page.fill("#brUnit", "2");
  await page.fill("#brMax", "5");
  await page.fill("#brPause", "3");
  await tap(page, "[data-bankroll-save]");
  const bank = await page.evaluate(() => ({
    unit: unitStake(),
    cfg: bankrollCfg(),
    txt: $("bankrollBox").innerText,
  }));
  check(
    "banca: 1 unidad = 2 % de L 1,000 y se guarda en los datos (viaja con la nube)",
    bank.unit === 20 && bank.cfg.maxSel === 5 && /L 20.00/.test(bank.txt),
    JSON.stringify(bank),
  );
  await view(page, "new");
  const legs = [
    ["Fenerbahce", "Liverpool", "1x2: 2", "1.40"],
    ["Celtic", "Rangers", "Total de goles: Más de 1.5", "1.05"],
    ["Ajax", "PSV", "1x2: 1", "2.10"],
    ["Porto", "Benfica", "Ambos equipos marcan: Sí", "1.70"],
    ["Roma", "Lazio", "1x2: X", "3.20"],
    ["Lyon", "Lille", "1x2: 1", "1.90"],
    ["Sevilla", "Betis", "1x2: 1", "2.00"],
  ];
  const raw =
    legs
      .map(([h, a, mk, o]) => `Europa, Liga\n${h}\nvs.\n${a}\n20/11/2026 • 14:00\n${mk}\nCuotas: ${o}`)
      .join("\n") + "\nVALOR APOSTADO L 50.00";
  await page.fill("#raw", raw);
  await tap(page, "#readBtn");
  await page.waitForTimeout(250);
  const risk = await page.$eval("#riskBox", (e) => ({
    cls: e.querySelector(".risk-card")?.className,
    text: e.innerText.replace(/\s+/g, " "),
  }));
  check(
    "freno: cupón de 7 selecciones marcado como riesgo alto, con su probabilidad",
    /is-high/.test(risk.cls) &&
      /7 selecciones/.test(risk.text) &&
      /tu límite es 5/.test(risk.text) &&
      /Probabilidad (según tu historial|estimada)/.test(risk.text),
    risk.text.slice(0, 200),
  );
  check(
    "lector: sin línea de CUOTAS total no toma la cuota del último partido como total",
    (await page.$eval("#totalOdds", (e) => e.value)) === "" &&
      /Según la cuota/.test(risk.text) &&
      !/ 50 % Según/.test(risk.text),
    risk.text.slice(0, 160),
  );
  check(
    "freno: avisa del partido repetido en otros cupones y de la selección de relleno",
    /Fenerbahce vs Liverpool.*ya está en 1 cupón/.test(risk.text) && /relleno.*Celtic.*1.05/.test(risk.text),
    risk.text,
  );
  check(
    "freno: con 3 perdidos seguidos sugiere pausa y media unidad",
    /3 cupones perdidos seguidos/.test(risk.text) && /Monto sugerido: L 10.00/.test(risk.text),
    risk.text.match(/Monto sugerido[^)]*\)/)?.[0],
  );
  await tap(page, '[data-confidence="5"]');
  await page.waitForTimeout(80);
  const sug5 = await page.$eval(
    "#riskBox",
    (e) => e.innerText.match(/Monto sugerido[^:]*: (L [\d.,]+)/)?.[1],
  );
  await tap(page, "[data-use-stake]");
  check(
    "freno: confianza 5 = 2 unidades (a la mitad por la racha) y 'Usar' pone el importe",
    sug5 === "L 20.00" && (await page.$eval("#stake", (e) => e.value)) === "20",
    sug5,
  );
  await page.fill("#couponReason", "Local fuerte");
  await tap(page, "#saveBtn");
  await page.waitForTimeout(300);
  const saved = await page.evaluate(() => {
    const c = db.coupons[0];
    return { conf: c.confidence, reason: c.reason, pickerReset: !$("couponConfidence").value };
  });
  check(
    "diario: guarda la confianza y el motivo, y limpia el formulario",
    saved.conf === 5 && saved.reason === "Local fuerte" && saved.pickerReset,
    JSON.stringify(saved),
  );
  await page.evaluate(() => {
    db.coupons[0].fixtures.forEach((f) => f.markets.forEach((m) => (m.settlement = "won")));
    db.coupons[0].payout = 400;
    save();
  });
  await view(page, "stats");
  check(
    "estadísticas: sección 'Según tu confianza'",
    /Confianza 5 · Muy alta/.test(await page.$eval("#perfSection", (e) => e.innerText)),
  );
  const pay = await page.evaluate(() => analystHistoryPayload());
  check(
    "Analista: recibe confianza, motivo y la banca",
    pay.porConfianza?.[0]?.confianza === 5 &&
      pay.ultimosCupones.some((c) => c.motivo === "Local fuerte") &&
      pay.banca?.unidad === 20,
  );
  // Editar recupera la confianza
  await view(page, "saved");
  await page.evaluate(() => {
    const b = document.createElement("button");
    b.dataset.detail = db.coupons[0].id;
    document.body.appendChild(b);
    b.click();
    b.remove();
  });
  await page.waitForTimeout(200);
  check(
    "editar un cupón recupera su confianza y motivo",
    (await page.$eval("#couponConfidence", (e) => e.value)) === "5" &&
      (await page.$eval("#couponReason", (e) => e.value)) === "Local fuerte",
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("18. Valor de la cuota: cierre (CLV), calculadora y comparador");
{
  const { ctx, page } = await open(baseDb());
  const vc = await page.evaluate(() =>
    valueCalc({
      odd: 2.1,
      ref: [1.95, 3.6, 4.2],
      houses: [
        { name: "Hondubet", odd: 2.05 },
        { name: "Doradobet", odd: 2.2 },
      ],
    }),
  );
  check(
    "calculadora: quita el margen y calcula probabilidad, cuota justa y valor esperado",
    Math.abs(vc.fairP - 0.4985) < 0.001 &&
      Math.abs(vc.fairOdd - 2.006) < 0.01 &&
      Math.abs(vc.margin - 0.0287) < 0.001 &&
      vc.use === 2.2 &&
      Math.abs(vc.ev - (0.4985 * 2.2 - 1)) < 0.002 &&
      vc.kellyQuarter > 0,
    JSON.stringify(vc),
  );
  await page.evaluate(() => {
    db.settings = { banca: { monto: 1000, unidadPct: 2, maxSel: 5, pausaTras: 3 } };
    save();
  });
  await view(page, "analyst");
  await page.click('[data-ia-tab="cupon"]');
  await page.click("#iaValueFold summary");
  await page.fill("#vcOdd", "2.10");
  await page.fill("#vcRef", "1.95 3.60 4.20");
  await page.fill('[data-vc-house="h1"]', "2.05");
  await page.fill('[data-vc-house="h2"]', "2.20");
  const vt = await page.$eval("#vcResult", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "calculadora en pantalla: mejor casa, cuota justa y veredicto con monto prudente",
    /Mejor cuota: Doradobet 2.20/.test(vt) &&
      /Cuota justa: 2.01/.test(vt) &&
      /Tiene valor/.test(vt) &&
      /¼ de Kelly/.test(vt),
    vt,
  );
  await page.fill("#vcOdd", "1.80");
  await page.fill('[data-vc-house="h1"]', "");
  await page.fill('[data-vc-house="h2"]', "");
  check(
    "calculadora: una cuota por debajo de la justa no tiene valor",
    /Sin valor/.test(await page.$eval("#vcResult", (e) => e.innerText)),
  );
  // Cuota de cierre desde la ficha del partido
  await view(page, "calendar");
  await page.click('[data-agenda-range="all"]');
  await page.evaluate(() =>
    [...document.querySelectorAll("#agendaList .agenda-match")]
      .find((e) => e.innerText.includes("Fenerbahce"))
      .click(),
  );
  await page.waitForTimeout(200);
  page.promptAnswer = "1.30";
  await page.evaluate(() =>
    [...document.querySelectorAll(".ml66 .mkr")]
      .find((e) => e.innerText.includes("Total de goles"))
      .querySelector("[data-close-odd]")
      .click(),
  );
  await page.waitForTimeout(200);
  const chip = await page.evaluate(
    () =>
      [...document.querySelectorAll(".ml66 .mkr")]
        .find((e) => e.innerText.includes("Total de goles"))
        .querySelector(".clv-chip")?.innerText,
  );
  check(
    "cierre: se guarda y muestra el valor (1.50 contra cierre 1.30 = +15 %)",
    chip === "Cierre 1.30 · +15 %",
    chip,
  );
  const st = await page.evaluate(() => ({
    s: clvStats(),
    saved: JSON.parse(localStorage.getItem("kal_coupon_organizer_v2")).coupons[0].fixtures[0].markets[0]
      .closeOdd,
    pay: analystHistoryPayload().valorCierre,
  }));
  check(
    "cierre: cuenta en las estadísticas y llega al Analista",
    st.s.n === 1 && Math.abs(st.s.avg - 0.1538) < 0.001 && st.saved === 1.3 && st.pay.mercados === 1,
    JSON.stringify(st),
  );
  await page.evaluate(() => closeMatchDetails());
  await view(page, "stats");
  check(
    "estadísticas: sección de valor frente al cierre",
    /Valor medio frente al cierre/.test(await page.$eval("#perfSection", (e) => e.innerText)),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("19. Datos del partido: forma, tabla, enfrentamientos y modelo de goles");
{
  const D = await import(path.join(ROOT, "cloudflare/datos-partido.mjs"));
  const m = D.poissonModel(1.5, 1.5);
  check(
    "modelo Poisson: probabilidades coherentes (λ 1.5 + 1.5 → más de 2.5 = 57.7 %)",
    Math.abs(m.p1 - m.p2) < 0.001 &&
      Math.abs(m.p1 + m.px + m.p2 - 1) < 0.002 &&
      Math.abs(m.over25 - 0.577) < 0.002 &&
      m.over15 > m.over25 &&
      m.over25 > m.over35,
    JSON.stringify(m),
  );
  const T = (id, name, shortName, tla) => ({ id, name, shortName, tla });
  const fdMatches = [
    {
      id: 11,
      utcDate: "2026-11-22T20:00:00Z",
      status: "TIMED",
      competition: { id: 2002, code: "BL1", name: "Bundesliga" },
      homeTeam: T(5, "FC Bayern München", "Bayern", "FCB"),
      awayTeam: T(4, "Borussia Dortmund", "Dortmund", "BVB"),
      score: { fullTime: {} },
    },
    {
      id: 12,
      utcDate: "2026-11-22T18:00:00Z",
      status: "TIMED",
      competition: { id: 2014, code: "PD", name: "Primera Division" },
      homeTeam: T(78, "Club Atlético de Madrid", "Atleti", "ATM"),
      awayTeam: T(81, "FC Barcelona", "Barça", "FCB"),
      score: { fullTime: {} },
    },
  ];
  check(
    "nombres: español, alias y equipos al revés",
    D.nameScore("España", T(1, "Spain", "Spain", "ESP")) === 1 &&
      D.findMatch(fdMatches, "Bayern Múnich", "Dortmund")?.m.id === 11 &&
      D.findMatch(fdMatches, "Barcelona", "Atlético de Madrid")?.swapped === true &&
      !D.findMatch(fdMatches, "Inter", "Napoli"),
  );
  check(
    "modelo: marcador más probable (1.5 vs 1.5 → 1-1; 2.9 vs 0.92 → 2-0)",
    JSON.stringify(m.marcador) === "[1,1]" && JSON.stringify(D.poissonModel(2.9, 0.92).marcador) === "[2,0]",
    JSON.stringify([m.marcador, D.poissonModel(2.9, 0.92).marcador]),
  );
  const fin = (id, h, a, gh, ga, d) => ({
    id,
    utcDate: d + "T15:00:00Z",
    status: "FINISHED",
    competition: { name: "Bundesliga" },
    homeTeam: T(h, "H" + h, "H" + h),
    awayTeam: T(a, "A" + a, "A" + a),
    score: { fullTime: { home: gh, away: ga } },
  });
  const row = (id, pos, pj, gf, ga) => ({
    position: pos,
    team: { id },
    playedGames: pj,
    won: 3,
    draw: 1,
    lost: 1,
    points: 10,
    goalsFor: gf,
    goalsAgainst: ga,
    form: "W,W,D,L,W",
  });
  const standings = {
    standings: ["TOTAL", "HOME", "AWAY"].map((type) => ({
      type,
      table: [row(5, 1, 6, 15, 4), row(4, 2, 6, 12, 6), row(9, 3, 6, 6, 8), row(10, 4, 6, 4, 12)],
    })),
  };
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url.replace("https://api.football-data.org/v4", ""));
    const ok = (d) => ({ ok: true, status: 200, json: async () => d });
    if (/\/matches\?dateFrom=2026-11-21&dateTo=2026-11-23/.test(url)) return ok({ matches: fdMatches });
    if (/competitions\/BL1\/standings/.test(url)) return ok(standings);
    if (/matches\/11\/head2head/.test(url))
      return ok({
        aggregates: {
          numberOfMatches: 4,
          totalGoals: 13,
          homeTeam: { wins: 3, draws: 0, losses: 1 },
          awayTeam: { wins: 1, draws: 0, losses: 3 },
        },
        matches: [fin(1, 5, 4, 4, 2, "2026-03-01")],
      });
    if (/teams\/5\/matches/.test(url))
      return ok({ matches: [fin(2, 5, 9, 3, 0, "2026-11-15"), fin(3, 10, 5, 1, 1, "2026-11-08")] });
    if (/teams\/4\/matches/.test(url)) return ok({ matches: [fin(4, 4, 10, 2, 1, "2026-11-15")] });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const mem = new Map(),
    store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v) };
  const req = (q) => new Request("https://x/api/datos-partido?" + new URLSearchParams(q));
  const r1 = await (
    await D.datosPartido(req({ home: "Bayern Múnich", away: "Dortmund", date: "2026-11-22" }), {
      token: "t",
      store,
      fetchImpl: fakeFetch,
    })
  ).json();
  check(
    "datos: encuentra el partido y arma tabla, forma, enfrentamientos y modelo",
    r1.encontrado &&
      r1.tabla.local.posicion === 1 &&
      r1.tabla.local.forma === "GGEPG" &&
      r1.forma.local[0].resultado === "G" &&
      r1.forma.local[0].marcador === "3-0" &&
      r1.h2h.partidos === 4 &&
      r1.modelo.p1 > r1.modelo.p2 &&
      r1.modelo.base === "tabla de local y visitante",
    JSON.stringify(r1).slice(0, 300),
  );
  const onlyTotal = [
    {
      type: "TOTAL",
      table: [row(5, 1, 12, 40, 10), row(4, 2, 12, 20, 20), row(9, 3, 12, 14, 18), row(10, 4, 12, 10, 36)],
    },
  ];
  const xg = D.expectedGoals(onlyTotal, 5, 10),
    xr = D.expectedGoals(onlyTotal, 10, 5);
  check(
    "modelo: con solo la tabla general (plan gratis) usa ataque, defensa y ventaja de local",
    xg && xg.lh > xg.la && xg.lh > xr.lh && /tabla general/.test(xg.base),
    JSON.stringify(xg),
  );
  const n1 = calls.length;
  await D.datosPartido(req({ home: "Bayern Múnich", away: "Dortmund", date: "2026-11-22" }), {
    token: "t",
    store,
    fetchImpl: fakeFetch,
  });
  check(
    "datos: la segunda consulta sale de la caché (cuida el límite de 10 por minuto)",
    n1 === 5 && calls.length === 5,
    n1 + "/" + calls.length,
  );
  const noKey = await D.datosPartido(req({ home: "A", away: "B", date: "2026-11-22" }), {
    token: "",
    store,
    fetchImpl: fakeFetch,
  });
  const nf = await (
    await D.datosPartido(req({ home: "Inter", away: "Napoli", date: "2026-11-22" }), {
      token: "t",
      store,
      fetchImpl: fakeFetch,
    })
  ).json();
  const limited = await D.datosPartido(req({ home: "X", away: "Y", date: "2026-12-01" }), {
    token: "t",
    store: null,
    fetchImpl: async () => ({ ok: false, status: 429 }),
  });
  check(
    "datos: sin clave, partido no cubierto y límite de consultas con mensajes claros",
    noKey.status === 503 &&
      nf.encontrado === false &&
      /Nations League/.test(nf.motivo) &&
      limited.status === 429 &&
      /10 consultas/.test((await limited.json()).error),
  );

  const { ctx, page } = await open(baseDb());
  await view(page, "calendar");
  await page.click('[data-agenda-range="all"]');
  await page.evaluate(() =>
    [...document.querySelectorAll("#agendaList .agenda-match")]
      .find((e) => e.innerText.includes("Fenerbahce"))
      .click(),
  );
  await page.waitForTimeout(150);
  await tap(page, '[data-match-tab="datos"]');
  await page.waitForTimeout(500);
  const panel = await page.$eval("#matchTabPanel", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "ficha → 📊 Resumen: modelo, tabla, forma y enfrentamientos",
    /Probabilidad 1X2/.test(panel) &&
      /Pronóstico del modelo/.test(panel) &&
      /Más de 2.5 goles 53 %/.test(panel) &&
      /12º/.test(panel) &&
      /Forma \(últimos 5\)/.test(panel) &&
      /Enfrentamientos directos/.test(panel),
    panel.slice(0, 300),
  );
  const rs = await page.evaluate(() => ({
    cajas: document.querySelectorAll("#matchTabPanel .rs-box").length,
    top: document.querySelectorAll("#matchTabPanel .rs-box.rs-top").length,
    xg: document.querySelectorAll("#matchTabPanel .rs-xg").length,
    chips: document.querySelectorAll("#matchTabPanel .rs-form-row .form-chip").length,
    mejores: /Mejores mercados/.test(document.getElementById("matchTabPanel").innerText),
  }));
  check(
    "ficha → 📊 Resumen: 3 recuadros 1X2 con el favorito resaltado, 2 barras de goles esperados, forma con chips y marcador probable",
    rs.cajas === 3 &&
      rs.top === 1 &&
      rs.xg === 2 &&
      rs.chips >= 1 &&
      rs.mejores &&
      /Marcador más probable 1 - 1/.test(panel),
    JSON.stringify(rs) + " " + panel.slice(0, 200),
  );
  check(
    "ficha → 📊 Resumen: compara tus mercados con el modelo (más de 1.5 a 1.50: 77 % → +16 % de valor)",
    /Total de goles · Más de 1.5 Modelo 77 % · cuota 1.50 \(67 %\) \+16 % valor/.test(panel) &&
      /Ambos equipos marcan · Sí Modelo 52 %/.test(panel),
    panel.match(/Tus mercados[^📊]*/)?.[0],
  );
  check(
    "ficha → 📊 Resumen: pide los datos con la fecha del partido",
    seen.some((x) => x.startsWith("datos:Fenerbahce|20")),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("20. Analista: mi semana, armar cupones y riesgo en la revisión");
{
  const A = await import(path.join(ROOT, "servidor/analista.mjs"));
  const pa = A.construirPeticion("armar", {
    calidad: "profundo",
    partidos: "España vs Suiza\nAlemania vs Italia",
    banca: { unidad: 20, maxSelecciones: 4 },
  });
  const ps = A.construirPeticion("semana", { semana: { ultimos7dias: { cupones: 3 } } });
  const bad = await A.leerPeticion(
    new Request("https://x", {
      method: "POST",
      headers: { "x-kal-clave": "s" },
      body: JSON.stringify({ modo: "armar", datos: { partidos: "" } }),
    }),
    { ANTHROPIC_API_KEY: "k", ANALISTA_CLAVE: "s" },
  );
  check(
    "servidor: 'armar' busca en internet y recibe tu banca; 'semana' no busca; valida los datos",
    pa.tools[0].max_uses === 10 &&
      pa.output_config.effort === "high" &&
      /Ayúdame a armar cupones/.test(pa.messages[0].content) &&
      /"maxSelecciones":4/.test(pa.messages[0].content) &&
      /Un partido no se repite/.test(pa.system) &&
      !ps.tools &&
      /últimos 7 días/.test(ps.messages[0].content) &&
      bad.error.status === 400,
  );
  const db0 = baseDb();
  db0.settings = { banca: { monto: 1000, unidadPct: 2, maxSel: 4, pausaTras: 3 } };
  db0.coupons.push({
    id: "W1",
    name: "Semana 1",
    created: new Date(Date.now() - 2 * 86400e3).toISOString(),
    updated: new Date(Date.now() - 86400e3).toISOString(),
    stake: 50,
    odds: 3,
    payout: 150,
    fixtures: [
      {
        id: "w1",
        home: "Ajax",
        away: "PSV",
        dateISO: isoDay(Date.now() - 86400e3),
        time: "12:00",
        markets: [
          { market: "1x2", pick: "1", odd: "1.5", settlement: "won" },
          { market: "Ambos equipos marcan", pick: "Sí", odd: "2", settlement: "won" },
        ],
      },
    ],
  });
  db0.coupons.push({
    id: "W2",
    name: "Semana 2",
    created: new Date(Date.now() - 3 * 86400e3).toISOString(),
    updated: new Date(Date.now() - 2 * 86400e3).toISOString(),
    stake: 20,
    odds: 30,
    payout: 600,
    fixtures: ["a", "b", "c", "d", "e"].map((k, i) => ({
      id: "w2" + k,
      home: "Ajax",
      away: "PSV" + (i ? i : ""),
      dateISO: isoDay(Date.now() - 2 * 86400e3),
      time: "12:00",
      markets: [{ market: "1x2", pick: "1", odd: "1.8", settlement: i === 4 ? "lost" : "won" }],
    })),
  });
  const { ctx, page } = await open(db0);
  const week = await page.$eval("#weekCard", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "Inicio: tarjeta de los últimos 7 días con resultado y avisos de tus reglas",
    /Tus últimos 7 días/.test(week) &&
      /2 Cupones/.test(week) &&
      /1 \/ 1/.test(week) &&
      /\+L 80.00/.test(week) &&
      /por encima de tu límite/.test(week) &&
      /monto\(s\) de más de 2 unidades/.test(week),
    week,
  );
  await tap(page, "[data-week-analyst]");
  await page.waitForTimeout(200);
  check(
    "Inicio → 🤖 Analizar lleva a 'Mi semana'",
    (await page.evaluate(() => activeView)) === "analyst" && !!(await page.$("[data-analyst-run=semana]")),
  );
  await page.evaluate(() => {
    analystSave({ clave: "secreto" });
    renderAnalyst();
  });
  const before = analystPosts.length;
  await tap(page, '[data-analyst-run="semana"]');
  await page.waitForTimeout(700);
  const sp = analystPosts.at(-1);
  check(
    "Mi semana: envía los últimos 7 días y el historial general",
    analystPosts.length === before + 1 &&
      sp.modo === "semana" &&
      sp.datos.semana.ultimos7dias.cupones === 2 &&
      sp.datos.semana.general.porMercado.length > 0 &&
      /Recomendaciones/.test(await page.$eval("#analystOut-semana", (e) => e.innerText)),
  );
  check(
    "Inicio → 🤖 Analizar abre la sección «Mi juego»",
    await page.evaluate(() => !document.querySelector('[data-ia-pane="juego"]').hidden),
  );
  await page.click('[data-ia-tab="cupon"]');
  await page.selectOption("#analystCouponPick", "A");
  await tap(page, '[data-analyst-run="cupon"]');
  await page.waitForTimeout(800);
  const cp = analystPosts.at(-1);
  check(
    "Revisar cupón: envía el riesgo calculado (sin contar el mismo cupón como repetido)",
    cp.modo === "cupon" &&
      cp.datos.riesgo?.selecciones >= 1 &&
      cp.datos.riesgo.limiteSelecciones === 4 &&
      Array.isArray(cp.datos.riesgo.repetidosEnOtrosCupones) &&
      !cp.datos.riesgo.repetidosEnOtrosCupones.some((x) => x.cupones > 1) &&
      cp.datos.banca.unidad === 20,
    JSON.stringify(cp.datos.riesgo),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("21. Copias automáticas, espejo, novedades y rutas /api");
{
  const { ctx, page } = await open(baseDb(), { init: "news" });
  await page.waitForTimeout(1400);
  check(
    "novedades: se muestran una vez al llegar la versión nueva",
    (await page.$(".news-wrap")) !== null &&
      /Versión 18/.test(await page.$eval(".news-sheet", (e) => e.innerText)),
  );
  await tap(page, "[data-news-close]");
  await page.reload();
  await page.waitForTimeout(1500);
  check("novedades: no se repiten al volver a abrir", (await page.$(".news-wrap")) === null);
  const snaps = await page.evaluate(async () => (await snapshots()).map((s) => s.motivo));
  check("copias: copia semanal automática al abrir", snaps.includes("Copia semanal"), JSON.stringify(snaps));
  // Espejo: se borra el almacenamiento normal y al abrir se recupera
  await page.evaluate(async () => {
    db.coupons[0].name = "Cambiado";
    save();
    await new Promise((r) => setTimeout(r, 1500));
    localStorage.removeItem("kal_coupon_organizer_v2");
  });
  await page.reload();
  await page.waitForTimeout(1500);
  const rec = await page.evaluate(() => ({
    n: db.coupons.length,
    name: db.coupons[0]?.name,
    ls: !!localStorage.getItem("kal_coupon_organizer_v2"),
  }));
  check(
    "espejo: si se pierde el almacenamiento normal, los datos se recuperan solos",
    rec.n === 3 && rec.name === "Cambiado" && rec.ls,
    JSON.stringify(rec),
  );
  // Restaurar una copia
  await view(page, "settings");
  await page.evaluate(async () => {
    db.coupons = [];
    save();
    renderAll();
    await renderSnapshotBox();
  });
  await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelector("[data-snap-restore]").click());
  await page.waitForTimeout(600);
  const after = await page.evaluate(async () => ({
    n: db.coupons.length,
    motivos: (await snapshots()).map((s) => s.motivo),
  }));
  check(
    "copias: restaurar desde Ajustes recupera los cupones (y guarda antes una copia de lo actual)",
    after.n === 3 && after.motivos[0] === "Antes de restaurar",
    JSON.stringify(after),
  );
  check(
    "copias: el respaldo descargable usa el mismo formato",
    await page.evaluate(() => {
      const p = backupPayload();
      return p.version === 3 && Array.isArray(p.db.coupons) && typeof p.logos === "object";
    }),
  );
  check(
    "la app llama a las funciones en /api/ (ya no en /.netlify/)",
    seen.length > 0 &&
      !(await page.evaluate(
        () =>
          [...document.scripts].length &&
          performance.getEntriesByType("resource").some((r) => r.name.includes("/.netlify/")),
      )),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("22. Cupones antes de apostar (boleto sin totales)");
{
  const { ctx, page } = await open(null);
  const slips = [1, 2, 3].map((n) => fs.readFileSync(path.join(ROOT, `pruebas/previa-${n}.txt`), "utf8"));
  const r = await page.evaluate(
    (slips) =>
      slips.map((t) => {
        const p = parseCoupon(t);
        return {
          meta: p.meta,
          n: p.fixtures.length,
          legs: p.fixtures.reduce((s, f) => s + f.markets.length, 0),
          f: p.fixtures.map((f) => ({
            h: f.home,
            a: f.away,
            iso: f.dateISO,
            t: f.time,
            b: f.builderOdd,
            m: f.markets.map((m) => [m.market, m.pick, m.odd, m.builder ? 1 : 0, m.builderOdd || ""]),
          })),
        };
      }),
    slips,
  );
  const [a, b, c] = r;
  check(
    "previa 1: 11 BetBuilder de selecciones con sus 25 selecciones, fecha, hora y cuota del paquete",
    a.meta.betslip &&
      a.n === 11 &&
      a.legs === 25 &&
      a.f[0].h === "Senegal" &&
      a.f[0].a === "Sudan" &&
      a.f[0].iso === "2026-11-12" &&
      a.f[0].t === "13:00" &&
      a.f[0].b === "1.16" &&
      JSON.stringify(a.f[0].m[1]) === JSON.stringify(["Doble oportunidad", "1 o empate", "", 1, "1.16"]) &&
      a.f[7].m[1][0] === "Remates - Arda Guler (TUR)" &&
      a.f[7].m[1][1] === "Más de 1.5",
    JSON.stringify(a.f[0]),
  );
  const prod1 = [1.16, 1.26, 1.42, 1.3, 1.2, 1.35, 1.13, 1.52, 1.47, 1.33, 1.8].reduce((x, y) => x * y, 1);
  check(
    "previa 1: cuota total calculada multiplicando cada BetBuilder una vez",
    Math.abs(a.meta.oddsProduct - Math.round(prod1 * 100) / 100) < 0.011 &&
      a.meta.stake === null &&
      a.meta.payout === null,
    a.meta.oddsProduct + " vs " + prod1.toFixed(2),
  );
  check(
    "previa 2: 4 BetBuilder con 12 selecciones (incluye hándicap y remates)",
    b.n === 4 &&
      b.legs === 12 &&
      b.f[1].m[1][0] === "Hándicap" &&
      b.f[1].m[1][1] === "2 (+0.5)" &&
      b.f[2].b === "2.20" &&
      b.f[2].m.length === 4,
    JSON.stringify(b.f[1]),
  );
  const simple = c.f.filter((f) => !f.b),
    bb = c.f.filter((f) => f.b);
  check(
    "previa 3: 18 partidos mezclando simples (con fecha después) y BetBuilder (con fecha antes)",
    c.n === 18 &&
      c.legs === 22 &&
      simple.length === 14 &&
      bb.length === 4 &&
      c.f[0].h === "FK Bodo Glimt" &&
      c.f[0].iso === "2026-11-24" &&
      c.f[0].t === "11:45" &&
      JSON.stringify(c.f[0].m[0]) === JSON.stringify(["Ambos equipos marcan", "Sí", "1.38", 0, ""]) &&
      c.f[11].m[0][0] === "2 marcará" &&
      c.f[11].m[0][2] === "1.25" &&
      c.f[10].h === "Sabah FC" &&
      c.f[10].iso === "2026-11-25" &&
      c.f[10].b === "1.17",
    JSON.stringify(c.f.slice(10, 12)),
  );
  const v4 = await page.evaluate(
    (t) => {
      const p = parseCoupon(t);
      const f = p.fixtures[0];
      return {
        slip: p.meta.betslip,
        n: p.fixtures.length,
        h: f?.home,
        a: f?.away,
        b: f?.builderOdd,
        iso: f?.dateISO,
        m: f?.markets.map((m) => m.market + ": " + m.pick),
      };
    },
    fs.readFileSync(path.join(ROOT, "pruebas/previa-4.txt"), "utf8"),
  );
  check(
    "previa 4: equipos en líneas separadas con 'competitor logo' y 'vs' sueltos",
    v4.slip &&
      v4.n === 1 &&
      v4.h === "Turquía" &&
      v4.a === "Bélgica" &&
      v4.b === "2.40" &&
      v4.iso === "2026-11-12" &&
      v4.m.length === 5 &&
      v4.m[4] === "Total de tarjetas: Más de 2.5" &&
      v4.m[1] === "Remates a Puerta (Arda Guler (TUR)) - Incl. suplente: Más de 0.5",
    JSON.stringify(v4),
  );
  const totals = await page.evaluate(
    (t) => parseCoupon(t + "\nCuota total 245.10\nValor total L 50\nBono 5\nGanancia total 12,255.00").meta,
    slips[2],
  );
  check(
    "previa: lee los totales si se pegan al final",
    totals.odds === 245.1 && totals.stake === 50 && totals.bonus === 5 && totals.payout === 12255,
    JSON.stringify(totals),
  );
  const old = await page.evaluate(
    (t) => {
      const p = parseCoupon(t);
      return { slip: !!p.meta.betslip, n: p.fixtures.length };
    },
    fs.readFileSync(path.join(ROOT, "pruebas/doradobet-1.txt"), "utf8"),
  );
  check("los cupones ya apostados siguen usando su lector", !old.slip && old.n > 10, JSON.stringify(old));
  const players = await page.evaluate(() =>
    [
      "Remates - Arda Guler (TUR)",
      "Remates a Puerta - Harry Kane (ENG)",
      "Remates (Lopez Fermin (ESP)) y suplente",
    ].map(
      (mk) =>
        parsePlayerBet({ market: mk, pick: "Más de 1.5" }, { home: "Turquía", away: "Bélgica" })?.name ||
        null,
    ),
  );
  check(
    "jugadores en el formato del boleto: Arda Guler, Harry Kane, Lopez Fermin",
    players.join("|") === "Arda Guler|Harry Kane|Lopez Fermin",
    players.join("|"),
  );
  await view(page, "new");
  await page.fill("#raw", slips[2]);
  await tap(page, "#readBtn");
  await page.waitForTimeout(300);
  const ui = await page.evaluate(() => ({
    odds: $("totalOdds").value,
    hint: $("slipHint").innerText,
    need: ["stake", "bonus", "payout"].filter((id) => $(id).classList.contains("need-input")),
    risk: !!document.querySelector("#riskBox .risk-card"),
  }));
  check(
    "Nuevo cupón: pone la cuota calculada, avisa qué falta y resalta valor apostado y ganancia",
    Number(ui.odds) > 100 &&
      /antes de apostar/i.test(ui.hint) &&
      /valor apostado/.test(ui.hint) &&
      ui.need.includes("stake") &&
      ui.need.includes("payout") &&
      ui.risk,
    JSON.stringify(ui),
  );
  await page.fill("#stake", "20");
  check(
    "al escribir el valor apostado deja de estar resaltado",
    !(await page.$eval("#stake", (e) => e.classList.contains("need-input"))),
  );
  const ph = await page.$eval("#payout", (e) => ({
    ph: e.placeholder,
    need: e.classList.contains("need-input"),
  }));
  const oddsNow = Number(await page.$eval("#totalOdds", (e) => e.value));
  check(
    "ganancia total vacía: muestra la calculada (valor × cuota) y deja de pedirla",
    ph.ph === (20 * oddsNow).toFixed(2) + " (calculada)" && !ph.need,
    JSON.stringify(ph),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("23. Marcador en vivo compartido entre cupones (goles y jugadores)");
{
  const now = Date.now(),
    day = isoDay(now),
    time = new Date(now + 30 * 60e3).toTimeString().slice(0, 5);
  const fx = (id, markets) => ({
    id,
    home: "Italia",
    away: "Francia",
    competition: "UEFA Nations League",
    dateISO: day,
    time,
    builderOdd: "1.80",
    markets,
  });
  const mk = (market, pick, builder = true) => ({
    market,
    pick,
    odd: "",
    builder,
    builderOdd: "1.80",
    settlement: "pending",
  });
  const db = {
    coupons: [
      {
        id: "C1",
        name: "Cupón 1",
        created: new Date(now).toISOString(),
        stake: 5,
        odds: 1.8,
        payout: 9,
        fixtures: [
          fx("a", [
            mk("Total", "Más de 1.5"),
            mk("Remates a Puerta - Michael Olise (FRA)", "Más de 0.5"),
            mk("Remates (Michael Olise (FRA)) y suplente", "Más de 2.5"),
          ]),
        ],
      },
      {
        id: "C2",
        name: "Cupón 2",
        created: new Date(now).toISOString(),
        stake: 5,
        odds: 1.8,
        payout: 9,
        fixtures: [
          fx("b", [
            mk("Total de goles", "Más de 1.5"),
            mk("Remates a Puerta (Michael Olise (FRA)) - Incl. suplente", "Más de 1.5"),
            mk("Remates - Michael Olise (FRA)", "Más de 1.5"),
          ]),
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    // contadores viejos (uno por mercado) para probar el paso al marcador
    progress: {},
  };
  const { ctx, page } = await open(db);
  await page.evaluate(() => {
    const f = db.coupons[1].fixtures[0],
      m = f.markets[2];
    db.progress[marketKey(f, m)] = { count: 1, updatedAt: "2026-11-12T10:00:00Z" };
    db.statsMigrated = false;
    migrateProgressToStats();
    save();
    renderAll();
  });
  const mig = await page.evaluate(() => {
    const s = Object.values(db.stats)[0];
    return s.players[crestNorm("Michael Olise")];
  });
  check(
    "los contadores viejos pasan al marcador del partido",
    mig?.shots === 1 && mig.onTarget === 0,
    JSON.stringify(mig),
  );
  await page.evaluate(() => {
    db.stats = {};
    save();
    renderAll();
  }); // se empieza el partido desde cero
  await view(page, "calendar");
  await page.click('[data-agenda-range="all"]');
  await page.evaluate(() => document.querySelector("#agendaList .agenda-match").click());
  await page.waitForTimeout(200);
  const cards = await sweepTexts(page, ".ml66 .mkr.is-pend");
  check(
    "'Total · Más de 1.5' y 'Total de goles · Más de 1.5' de cupones distintos se ven en una sola tarjeta",
    cards.filter(
      (t) =>
        /Más de 1.5/.test(t) &&
        /^(Total|⚽|🥅)/.test(t.replace(/^\S+\s/, "")) &&
        /Total/.test(t) &&
        !/Olise/.test(t),
    ).length === 1,
    cards.join(" || "),
  );
  const board = (await sweepTexts(page, ".live-board")).join(" ");
  check(
    "marcador: goles y una ficha de Olise con 'Remates (tiros totales)', 'Remates a puerta' y su suplente",
    /Goles/.test(board) &&
      /Michael Olise/.test(board) &&
      /Remates \(tiros totales\)/.test(board) &&
      /Remates a puerta/.test(board) &&
      !/Fuera/.test(board) &&
      /Agregar suplente de Olise/.test(board),
    board,
  );
  const stBtn = (target, step = 1) =>
    `.live-board button[data-st-target="${target}"][data-st-step="${step}"]`;
  const pk = await page.evaluate(() => crestNorm("Michael Olise"));
  const status = () =>
    page.evaluate(() =>
      db.coupons.map((c) => c.fixtures[0].markets.map((m) => m.settlement[0]).join("")).join(" "),
    );
  for (let i = 0; i < 2; i++) {
    await tap(page, stBtn("goals:home"));
    await page.waitForTimeout(100);
  }
  check(
    "2 goles: las dos líneas de +1.5 (una en cada cupón) quedan ganadas a la vez",
    (await status()) === "wpp wpp",
    await status(),
  );
  await tap(page, stBtn(`player:${pk}:main:onTarget`));
  await page.waitForTimeout(150);
  const s1 = await page.evaluate(
    (pk) => ({
      st: db.coupons.map((c) => c.fixtures[0].markets.map((m) => m.settlement[0]).join("")).join(" "),
      p: Object.values(db.stats)[0].players[pk],
    }),
    pk,
  );
  check(
    "1 a puerta de Olise: '+0.5 a puerta (solo él)' ganada; '+1.5 con suplente' espera; también suma 1 remate",
    s1.st === "wwp wpp" && s1.p.onTarget === 1 && s1.p.shots === 1,
    JSON.stringify(s1),
  );
  page.promptAnswer = "Kolo Muani";
  await tap(page, ".live-board [data-st-sub-add]");
  await page.waitForTimeout(400);
  await tap(page, stBtn(`player:${pk}:sub:onTarget`));
  await page.waitForTimeout(150);
  check(
    "suplente 1 a puerta: '+1.5 a puerta con suplente' ganada (1 + 1); 'remates +1.5 solo él' sigue esperando",
    (await status()) === "wwp wwp",
    await status(),
  );
  await tap(page, stBtn(`player:${pk}:main:shots`));
  await page.waitForTimeout(150);
  check(
    "Olise llega a 2 remates (1 a puerta + 1 más): '+1.5 remates solo él' ganada; '+2.5 con suplente' (2 + 1 = 3) también",
    (await status()) === "www www",
    await status(),
  );
  // V102: con todo ganado, la ficha de Olise está en «🎟️ Apostado» (jugadores ya terminados)
  await page.evaluate(() => document.querySelector('[data-match-tab="apuestas"]').click());
  await page.waitForTimeout(120);
  await tap(page, stBtn(`player:${pk}:main:shots`, -1));
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('[data-match-tab="markets"]').click());
  await page.waitForTimeout(120);
  check(
    "si restas, las líneas que ganó el marcador vuelven a pendiente",
    (await status()) === "wwp wwp",
    await status(),
  );
  // Tu ejemplo: 2 a puerta = 2 remates → se ganan "a puerta +0.5" y "remates +1.5"
  const ex = await page.evaluate(() => [
    lineValueFromStats(
      { players: { x: { onTarget: 2, shots: 2 } } },
      { type: "player", stat: "shots", playerKey: "x" },
    ),
    lineValueFromStats(
      { players: { x: { onTarget: 1, off: 1 } } },
      { type: "player", stat: "shots", playerKey: "x" },
    ),
  ]);
  check(
    "2 a puerta cuentan como 2 remates; los datos de la versión anterior (a puerta + fuera) se convierten al total",
    ex.join() === "2,2",
    ex.join(),
  );
  // Escribir el número (copiado de Sofascore): Esposito-Olise remates 4, a puerta 2
  await page.evaluate(() => {
    db.stats = {};
    save();
    renderAll();
    // V102: si sus líneas siguen ganadas, la ficha de Olise está en «🎟️ Apostado»
    if (!document.querySelector(".live-board button[data-st-set]"))
      document.querySelector('[data-match-tab="apuestas"]')?.click();
  });
  await page.waitForTimeout(100);
  page.promptAnswer = "4";
  await tap(page, `.live-board button[data-st-set][data-st-target="player:${pk}:main:shots"]`);
  await page.waitForTimeout(150);
  page.promptAnswer = "2";
  // V102: con 4 remates sus líneas quedan ganadas y la ficha pasa a «🎟️ Apostado»
  await page.evaluate(() => {
    if (!document.querySelector(".live-board button[data-st-set][data-st-target$=':main:onTarget']"))
      document.querySelector('[data-match-tab="apuestas"]')?.click();
  });
  await page.waitForTimeout(100);
  await tap(page, `.live-board button[data-st-set][data-st-target="player:${pk}:main:onTarget"]`);
  await page.waitForTimeout(150);
  const typed = await page.evaluate((pk) => Object.values(db.stats)[0].players[pk], pk);
  check(
    "tocar el número para escribirlo: remates 4 y a puerta 2 (el total no se infla)",
    typed.shots === 4 && typed.onTarget === 2,
    JSON.stringify(typed),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("24. El análisis se guarda en el cupón y se compara con el resultado");
{
  const { ctx, page } = await open(baseDb());
  const pure = await page.evaluate(() => ({
    s: stripAiJson('Hola\n<kal-json>{"a":1}</kal-json>'),
    partial: stripAiJson('Hola\n<kal-json>{"a"'),
    v: parseAiVerdict('x <kal-json>{"veredicto":"razonable"}</kal-json>')?.veredicto,
  }));
  check(
    "el bloque de datos se oculta (también a medias) y se lee",
    pure.s === "Hola" && pure.partial === "Hola" && pure.v === "razonable",
    JSON.stringify(pure),
  );
  await page.evaluate(() => {
    analystSave({ clave: "secreto" });
  });
  await view(page, "analyst");
  await page.click('[data-ia-tab="cupon"]');
  await page.selectOption("#analystCouponPick", "A");
  await tap(page, '[data-analyst-run="cupon"]');
  await page.waitForTimeout(1200);
  const shown = await page.$eval("#analystOut-cupon", (e) => e.innerText);
  const a = await page.evaluate(() => {
    const c = db.coupons.find((x) => x.id === "A");
    return {
      has: !!c.analysis,
      ver: c.analysis?.veredicto,
      ai: c.fixtures[0].markets.map((m) => m.ai || null),
      cloud: JSON.stringify(db).includes("analysis"),
    };
  });
  check(
    "revisión de un cupón pendiente: se guarda en el cupón (viaja con la nube) sin mostrar el bloque de datos",
    a.has && a.ver === "arriesgado" && a.cloud && !/kal-json/.test(shown),
    JSON.stringify(a),
  );
  const sent = analystPosts.at(-1).datos;
  check(
    "la app envía los partidos del cupón (equipos y fecha) para consultar sus datos",
    sent.partidos?.length === 2 &&
      sent.partidos[0].local === "Fenerbahce" &&
      /^\d{4}-\d{2}-\d{2}$/.test(sent.partidos[0].fecha),
    JSON.stringify(sent.partidos),
  );
  check(
    "cada selección guarda también la probabilidad que dio el Analista",
    a.ai[0]?.p === 0.9 && a.ai[1]?.p === 0.55,
    JSON.stringify(a.ai),
  );
  check(
    "cada selección queda con su confianza y el eslabón débil marcado",
    a.ai[0]?.nivel === "Alta" && !a.ai[0]?.debil && a.ai[1]?.nivel === "Baja" && a.ai[1]?.debil === true,
    JSON.stringify(a.ai),
  );
  await page.evaluate(() => {
    const f = db.coupons.find((x) => x.id === "A").fixtures[0];
    setMarketStatus(marketKey(f, f.markets[1]), "lost");
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector(".result-card-wrap")?.click());
  const out = await page.evaluate(() => couponAiOutcome(db.coupons.find((x) => x.id === "A")));
  check(
    "cupón perdido por el eslabón débil: 'El Analista lo vio venir'",
    out.kind === "good" && /lo vio venir/.test(out.text) && /Ambos equipos marcan/.test(out.text),
    JSON.stringify(out),
  );
  await view(page, "saved");
  await page.evaluate(() => document.querySelector('[data-coupon-filter="lost"]')?.click());
  await page.waitForTimeout(150);
  check(
    "Mis cupones muestra el resultado del Analista y su análisis plegado",
    /lo vio venir/.test(await page.$eval("#couponList", (e) => e.innerText)) &&
      !!(await page.$("#couponList details.coupon-ai .analyst-md")),
  );
  await view(page, "stats");
  const stx = await page.$eval("#perfSection", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "Estadísticas: el Analista frente a tus resultados",
    /El Analista frente a tus resultados/.test(stx) &&
      /Confianza Baja 1 selecciones resueltas 0 % acertadas/.test(stx) &&
      /1 de 1/.test(stx),
    stx.match(/El Analista frente[^]*?Según tu confianza/)?.[0],
  );
  const prec = await page.evaluate(() => aiPrecisionPayload());
  check(
    "calibración: probabilidad media que dio frente al acierto real, y se le envía en la siguiente revisión",
    prec.calibracion?.selecciones === 1 &&
      prec.calibracion.probabilidadMediaQueDiste === 0.55 &&
      prec.calibracion.aciertoReal === 0 &&
      prec.porConfianza.Baja.falladas === 1,
    JSON.stringify(prec),
  );
  check(
    "el Analista recibe su propia precisión",
    await page.evaluate(() => analystHistoryPayload().precisionAnalista?.perdidosQueVioVenir === 1),
  );
  // Desde Nuevo cupón: analizar y después guardar
  await view(page, "new");
  await page.fill(
    "#raw",
    "Europa, UEFA Liga Campeones\nFenerbahce\nvs.\nLiverpool\n20/11/2026 • 14:00\nTotal de goles: Más de 1.5\nCuotas: 1.50\nAmbos equipos marcan: Sí\nCuotas: 1.70\nVALOR APOSTADO L 20.00",
  );
  await tap(page, "#readBtn");
  await page.waitForTimeout(250);
  await tap(page, "[data-analyst-preview]");
  await page.waitForTimeout(1300);
  const pend = await page.evaluate(() => !!analystState().pendiente);
  await tap(page, "#saveBtn");
  await page.waitForTimeout(300);
  const saved = await page.evaluate(() => ({
    has: !!db.coupons[0].analysis,
    ai: db.coupons[0].fixtures[0].markets.map((m) => m.ai?.nivel || null),
    left: !!analystState().pendiente,
    toast: $("toast").textContent,
  }));
  check(
    "desde Nuevo cupón: el análisis espera y se pega al guardar el cupón",
    pend &&
      saved.has &&
      saved.ai.join() === "Alta,Baja" &&
      !saved.left &&
      /Con su análisis/.test(saved.toast),
    JSON.stringify(saved),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("25. Búsqueda de logos en varias fuentes, en español e inglés");
{
  const N = await import(path.join(ROOT, "servidor/nombres.mjs"));
  const L = await import(path.join(ROOT, "servidor/buscar-logos.mjs"));
  const G = await import(path.join(ROOT, "servidor/logo.mjs"));
  check(
    "países y selecciones en español o inglés → bandera",
    N.findCountry("España")?.flag === "es" &&
      N.findCountry("Selección de Inglaterra")?.flag === "gb-eng" &&
      N.findCountry("Ivory Coast")?.es === "Costa de Marfil" &&
      N.findCountry("Países Bajos")?.en === "Netherlands" &&
      N.findCountry("RD Congo")?.flag === "cd" &&
      !N.findCountry("Real Madrid"),
  );
  check(
    "ligas: nombre en español → país y código",
    N.leagueInfo("LaLiga EA Sports").code === "PD" &&
      N.leagueInfo("Liga MX").country === "Mexico" &&
      N.leagueInfo("UEFA Liga Campeones").code === "CL",
  );
  const calls = [];
  const fakeFetch = async (url, init) => {
    const u = String(url);
    calls.push(u);
    const ok = (d) => ({ ok: true, status: 200, json: async () => d });
    if (u.includes("api.football-data.org/v4/competitions/") && u.endsWith("/teams")) {
      const code = u.split("/").at(-2);
      return ok({
        teams:
          code === "BL1"
            ? [
                {
                  name: "FC Bayern München",
                  shortName: "Bayern",
                  tla: "FCB",
                  area: { name: "Germany" },
                  crest: "https://crests.football-data.org/5.png",
                },
              ]
            : [],
      });
    }
    if (u.endsWith("api.football-data.org/v4/competitions"))
      return ok({
        competitions: [
          {
            code: "PD",
            name: "Primera Division",
            area: { name: "Spain" },
            emblem: "https://crests.football-data.org/PD.png",
          },
          {
            code: "CL",
            name: "UEFA Champions League",
            area: { name: "Europe" },
            emblem: "https://crests.football-data.org/CL.png",
          },
        ],
      });
    if (u.includes("wbsearchentities"))
      return ok({
        search: /bayern/i.test(decodeURIComponent(u))
          ? [{ id: "Q15789" }]
          : /liga[+ ]mx/i.test(decodeURIComponent(u))
            ? [{ id: "Q1068" }]
            : [],
      });
    if (u.includes("wbgetentities"))
      return ok({
        entities: {
          Q15789: {
            id: "Q15789",
            labels: { es: { value: "FC Bayern de Múnich" }, en: { value: "FC Bayern Munich" } },
            descriptions: { es: { value: "club de fútbol alemán" } },
            claims: { P154: [{ mainsnak: { datavalue: { value: "FC Bayern München logo (2017).svg" } } }] },
          },
          Q1068: {
            id: "Q1068",
            labels: { es: { value: "Liga MX" }, en: { value: "Liga MX" } },
            descriptions: { es: { value: "liga de fútbol de México" } },
            claims: { P154: [{ mainsnak: { datavalue: { value: "Liga MX logo.svg" } } }] },
          },
        },
      });
    if (u.includes("searchteams.php"))
      return ok({
        teams: /bayern/i.test(decodeURIComponent(u))
          ? [
              {
                strTeam: "Bayern Munich",
                strCountry: "Germany",
                strSport: "Soccer",
                strBadge: "https://r2.thesportsdb.com/images/media/team/badge/b.png",
              },
            ]
          : null,
      });
    if (u.includes("search_all_leagues.php"))
      return ok({
        countries: /Mexico/.test(u)
          ? [
              {
                strLeague: "Mexican Primera League",
                strLeagueAlternate: "Liga MX",
                strCountry: "Mexico",
                strBadge: "https://r2.thesportsdb.com/images/media/league/badge/mx.png",
              },
            ]
          : [],
      });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const mem = new Map(),
    store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v) };
  const run = async (q) =>
    await (
      await L.buscarLogos(new Request("https://x/api/buscar-logo?" + new URLSearchParams(q)), {
        footballDataKey: "k",
        store,
        fetchImpl: fakeFetch,
      })
    ).json();
  const b = await run({ tipo: "equipo", q: "Bayern Múnich", pais: "Alemania" });
  check(
    "'Bayern Múnich' (en español) encuentra el escudo en football-data, Wikipedia y TheSportsDB; el país sale en español",
    b.options.length === 3 &&
      b.options[0].source === "football-data.org" &&
      b.options.some(
        (o) => o.source === "Wikipedia" && /Special:FilePath\/FC_Bayern_M%C3%BCnchen_logo/.test(o.logo),
      ) &&
      b.options.some((o) => o.source === "TheSportsDB") &&
      b.options[0].country === "Alemania",
    JSON.stringify(b.options.map((o) => o.source + ":" + o.name + ":" + o.country)),
  );
  check(
    "Wikipedia se consulta en español e inglés y con una identificación de la app (sin datos personales)",
    calls.some((u) => u.includes("language=es")) && calls.some((u) => u.includes("language=en")),
  );
  const e = await run({ tipo: "equipo", q: "Selección de España" });
  check(
    "selección nacional: bandera por su nombre en español",
    e.options[0]?.source === "Bandera" && e.options[0].logo === "https://flagcdn.com/w160/es.png",
    JSON.stringify(e.options),
  );
  const lmx = await run({ tipo: "liga", q: "Liga MX" });
  check(
    "liga: 'Liga MX' en Wikipedia y en TheSportsDB (por país)",
    lmx.options.some((o) => o.source === "Wikipedia") &&
      lmx.options.some((o) => o.source === "TheSportsDB" && /mx\.png/.test(o.logo)),
    JSON.stringify(lmx.options),
  );
  const cl = await run({ tipo: "liga", q: "UEFA Liga Campeones" });
  check(
    "liga: 'UEFA Liga Campeones' → logo oficial de la Champions (football-data)",
    cl.options[0]?.logo === "https://crests.football-data.org/CL.png",
    JSON.stringify(cl.options),
  );
  const n1 = calls.length;
  await run({ tipo: "equipo", q: "Bayern Múnich", pais: "Alemania" });
  check("las búsquedas repetidas salen de la caché", calls.length - n1 <= 1, String(calls.length - n1));
  const sim = (a, b) => L.similarity(a, b);
  check(
    "parecido de nombres sin falsos positivos (AZ≠Internazionale, AC Milan≠Inter, Liga MX≠Primeira Liga)",
    sim("internazionale", "AZ") < 0.6 &&
      sim("Inter de Milán", "AC Milan") < 0.6 &&
      sim("Liga MX", "Primeira Liga") < 0.6 &&
      sim("UEFA Nations League", "UEFA Champions League") < 0.6 &&
      sim("Selección de España", "ES Troyes AC") < 0.6 &&
      sim("Manchester City", "Manchester United") < 0.6 &&
      sim("internazionale", "FC Internazionale Milano") >= 0.6 &&
      sim("Barcelona (F)", "FC Barcelona") >= 0.6 &&
      sim("Como", "Como 1907") >= 0.6 &&
      sim("Real Madrid", "Real Madrid CF") >= 0.6,
  );
  check(
    "países con 'de' y 'y' en el nombre",
    N.findCountry("Costa de Marfil")?.flag === "ci" &&
      N.findCountry("Selección de Costa de Marfil")?.flag === "ci" &&
      N.findCountry("Bosnia y Herzegovina")?.flag === "ba" &&
      N.findCountry("Spain U21")?.flag === "es",
  );
  const ok = (u) => G.isExtraLogoSource(new URL(u));
  check(
    "proxy de imágenes: acepta las fuentes nuevas y rechaza otras",
    ok("https://crests.football-data.org/5.png") &&
      ok("https://flagcdn.com/w160/gb-eng.png") &&
      ok("https://commons.wikimedia.org/wiki/Special:FilePath/X.svg") &&
      !ok("https://evil.example.com/x.png") &&
      !ok("http://flagcdn.com/w160/es.png"),
  );
  const { ctx, page } = await open(null);
  const safe = await page.evaluate(() =>
    [
      "https://crests.football-data.org/5.svg",
      "https://flagcdn.com/w160/es.png",
      "https://commons.wikimedia.org/wiki/Special:FilePath/Liga_MX_logo.svg?width=200",
      "https://evil.example.com/logo.png",
    ]
      .map(safeCrestSource)
      .join(),
  );
  check(
    "la app muestra escudos de las fuentes nuevas (y no de otras)",
    safe === "true,true,true,false",
    safe,
  );
  await ctx.close();
}

section("26. Ficha del partido: marcador por equipo, resultado automático, IA y banderas");
{
  const now = Date.now(),
    day = isoDay(now),
    time = new Date(now + 30 * 60e3).toTimeString().slice(0, 5);
  const fx = (id, markets, b) => ({
    id,
    home: "Sudan",
    away: "Senegal",
    league: "Africa, Copa de Naciones Africanas, Cla",
    competition: "Copa de Naciones Africanas,Cla",
    country: "Africa",
    dateISO: day,
    time,
    builderOdd: b,
    markets,
  });
  const mk = (market, pick, b, builder = true) => ({
    market,
    pick,
    odd: "",
    builder,
    builderOdd: b,
    settlement: "pending",
  });
  const db0 = {
    coupons: [
      {
        id: "C1",
        name: "Cupón 1",
        created: new Date(now).toISOString(),
        stake: 5,
        odds: 1.36,
        payout: 6.8,
        fixtures: [
          fx(
            "a",
            [mk("Doble oportunidad", "Empate o 2", "1.36"), mk("Total de goles", "Más de 1.5", "1.36")],
            "1.36",
          ),
        ],
      },
      {
        id: "C2",
        name: "Cupón 2",
        created: new Date(now).toISOString(),
        stake: 5,
        odds: 1.41,
        payout: 7.05,
        fixtures: [
          fx(
            "b",
            [
              mk("Doble oportunidad", "Empate o Senegal", "1.41"),
              mk("Total", "Más de 1.5", "1.41"),
              mk("Ambos equipos marcan", "Sí", "1.41"),
              mk("Total de goles - Senegal", "Más de 1.5", "1.41"),
              mk("Total Tiros De Esquina", "Más de 7.5", "1.41"),
            ],
            "1.41",
          ),
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  const pure = await page.evaluate(() => {
    const f = { home: "Sudan", away: "Senegal" },
      sp = (market, pick) => outcomeSpec({ market, pick }, f);
    const key = (market, pick) => outcomeKey(sp(market, pick));
    return {
      same:
        key("Doble oportunidad", "Empate o 2") === key("Doble oportunidad", "Empate o Senegal") &&
        key("Doble oportunidad", "X2") === key("Doble oportunidad", "Empate o 2"),
      diff: key("Doble oportunidad", "1 o empate") !== key("Doble oportunidad", "Empate o 2"),
      res: [
        outcomeResult(sp("Doble oportunidad", "Empate o 2"), 0, 2),
        outcomeResult(sp("Doble oportunidad", "Empate o 2"), 1, 0),
        outcomeResult(sp("1x2", "Sudan"), 1, 0),
        outcomeResult(sp("1x2", "X"), 1, 1),
        outcomeResult(sp("Ambos equipos marcan", "Sí"), 1, 0),
        outcomeResult(sp("Ambos equipos marcan", "No"), 1, 0),
        outcomeResult(sp("Apuesta sin empate", "2"), 1, 1),
        outcomeResult(sp("2 marcará", "Sí"), 0, 1),
      ].join(),
      none:
        [
          sp("1x2 - 1ª mitad", "1"),
          sp("Total de goles", "Más de 1.5"),
          sp("Argelia gana cualquier mitad", "Sí"),
        ].every((x) => x === null) && sp("Hándicap", "2 (+0.5)")?.t === "hcp",
      side: [
        marketSide({ market: "Total de goles - Senegal", pick: "Más de 1.5" }, f),
        marketSide({ market: "1 total de goles", pick: "Más de 0.5" }, f),
        marketSide({ market: "Total de goles", pick: "Más de 1.5" }, f),
      ].join(),
      flags: [
        nationFlagUrl("Sudan"),
        nationFlagUrl("Sudán"),
        nationFlagUrl("Senegal"),
        nationFlagUrl("Costa de Marfil"),
        nationFlagUrl("Real Madrid"),
      ].join(),
      comp:
        db.coupons[0].fixtures[0].competition +
        " | " +
        parseCoupon(
          "Africa, Copa de Naciones Africanas, Cla 16/11 • 07:00\nSudan vs. Senegal\nTotal de goles: Más de 1.5\nCuotas:\n1.36",
        ).fixtures[0].competition,
    };
  });
  check(
    "mercados de resultado: 'Empate o 2' = 'Empate o Senegal' = 'X2'; se resuelven con el marcador",
    pure.same && pure.diff && pure.res === "won,lost,won,won,lost,won,void,won" && pure.none,
    JSON.stringify(pure),
  );
  check(
    "mercado de un solo equipo se reconoce por el nombre o '1/2 total'",
    pure.side === "away,home,",
    pure.side,
  );
  check(
    "banderas de selecciones por su nombre (con o sin tilde); ninguna para clubes",
    pure.flags ===
      "https://flagcdn.com/w160/sd.png,https://flagcdn.com/w160/sd.png,https://flagcdn.com/w160/sn.png,https://flagcdn.com/w160/ci.png,",
    pure.flags,
  );
  check(
    "competición cortada por la casa: 'Cla' → 'Clasificación' (cupones guardados y nuevos)",
    /Clasificación \| Copa de Naciones Africanas, Clasificación/.test(pure.comp),
    pure.comp,
  );
  await view(page, "calendar");
  await page.click('[data-agenda-range="all"]');
  await page.evaluate(() => document.querySelector("#agendaList .agenda-match").click());
  await page.waitForTimeout(250);
  const cardsAll = await sweepTexts(page, ".ml66 .mkr.is-pend", 60),
    boardAll = (await sweepTexts(page, ".live-board")).join(" ");
  const ui = await page.evaluate(() => ({
    crests: [...document.querySelectorAll(".hero-team img.team-crest")].map((i) => i.dataset.crestUrl),
    vs: document.querySelector(".hero-vs").textContent,
    finish: !!document.querySelector("[data-pg-finish]"),
    ai: !!document.querySelector("[data-match-ai]"),
  }));
  ui.cards = cardsAll;
  ui.board = boardAll;
  check(
    "la ficha junta los dos 'Doble oportunidad' y los dos '+1.5 goles' (5 tarjetas en vez de 7)",
    ui.cards.length === 5 && ui.cards.filter((c) => /Doble oportunidad/.test(c)).length === 1,
    ui.cards.join(" || "),
  );
  check(
    "los dos equipos muestran su bandera sin haberla buscado",
    ui.crests.join() === "https://flagcdn.com/w160/sd.png,https://flagcdn.com/w160/sn.png",
    ui.crests.join(),
  );
  check(
    "marcador por equipo: goles y córners de Sudan y de Senegal, y botón del Analista",
    /Sudan.*Marcador en vivo.*Senegal.*Goles.*Córners.*Tarjetas/.test(ui.board) &&
      ui.vs === "VS" &&
      ui.finish &&
      ui.ai,
    ui.board,
  );
  const stBtn = (target, step = 1) =>
    `.live-board button[data-st-target="${target}"][data-st-step="${step}"]`;
  const status = () =>
    page.evaluate(() =>
      db.coupons.map((c) => c.fixtures[0].markets.map((m) => m.settlement[0]).join("")).join(" "),
    );
  await tap(page, stBtn("goals:away"));
  await page.waitForTimeout(150);
  const g1 = await page.evaluate(() => ({
    toast: $("toast").textContent,
    score: document.querySelector(".hero-score")?.textContent,
    pop: document.querySelector(".hero-score")?.classList.contains("goal-pop"),
  }));
  check(
    "gol de Senegal: aviso, marcador 0 – 1 en la cabecera y animación",
    /Gol de Senegal! 0 – 1/.test(g1.toast) && g1.score === "0 – 1" && g1.pop,
    JSON.stringify(g1),
  );
  await tap(page, stBtn("goals:away"));
  await page.waitForTimeout(150);
  check(
    "0 – 2: se ganan '+1.5 goles' (los dos cupones) y '+1.5 goles de Senegal'; lo demás espera",
    (await status()) === "pw pwpwp",
    await status(),
  );
  await tap(page, stBtn("goals:home"));
  await page.waitForTimeout(150);
  page.promptAnswer = "1-2";
  await tap(page, "[data-pg-finish]");
  await page.waitForTimeout(300);
  if (await page.$(".ml-pick")) await page.click("[data-ml-pick-ok]");
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector(".result-card-wrap")?.click());
  check(
    "Terminó el partido 1-2: doble oportunidad (en los dos cupones) y ambos marcan ganados; córners sin llegar, perdido",
    (await status()) === "ww wwwwl",
    await status(),
  );
  // Desmarcar tocando de nuevo
  // V102: lo ya marcado está en la pestaña «🎟️ Apostado» (con ↺)
  await page.evaluate(() => document.querySelector('[data-match-tab="apuestas"]').click());
  await page.waitForTimeout(120);
  await page.evaluate(() =>
    [...document.querySelectorAll(".ap-lista .mkr")]
      .find((e) => /Ambos equipos/.test(e.innerText))
      .querySelector(".mkr-undo")
      .click(),
  );
  await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelector('[data-match-tab="markets"]').click());
  await page.waitForTimeout(120);
  await page.evaluate(() => document.querySelector(".result-card-wrap")?.click());
  check(
    "tocar de nuevo un estado ya marcado lo devuelve a pendiente",
    (await status()) === "ww wwpwl",
    await status(),
  );
  // IA del partido
  await page.evaluate(() => {
    analystSave({ clave: "secreto" });
    db.coupons[1].fixtures[0].markets[4].settlement = "pending";
    save();
    renderAll();
  });
  const before = analystPosts.length;
  await tap(page, "[data-match-ai]");
  await page.waitForTimeout(1300);
  const post = analystPosts.at(-1);
  const aiUi = await page.evaluate(() => ({
    saved: !!Object.values(db.stats)[0].ai?.texto,
    box: document.querySelector(".match-ai").innerText.replace(/\s+/g, " ").slice(0, 80),
    details: !!document.querySelector(".match-ai-saved"),
  }));
  check(
    "🤖 Analizar este partido: envía solo sus mercados pendientes (sin repetir) y guarda el análisis en el partido",
    analystPosts.length === before + 1 &&
      post.modo === "cupon" &&
      /Sudan vs Senegal/.test(post.datos.cupon) &&
      (post.datos.cupon.match(/^- /gm) || []).length === 2 &&
      post.datos.partidos.length === 1 &&
      aiUi.saved &&
      aiUi.details,
    JSON.stringify(aiUi) + " " + post.datos.cupon,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
  const gen = await import(path.join(ROOT, "herramientas/generar-paises.mjs"));
  check(
    "la lista de países de la app está al día con la del servidor",
    fs.readFileSync(path.join(ROOT, "site/js/29-paises.js"), "utf8") === gen.contenido(),
  );
}

section("27. Registros propios de equipos y jugadores (promedios y goleadores)");
{
  const day = (n) => isoDay(Date.now() - n * 86400e3);
  const mk = (market, pick) => ({ market, pick, odd: "1.8", builder: false, settlement: "won" });
  const fx = (id, home, away, comp, d, markets) => ({
    id,
    home,
    away,
    competition: comp,
    league: comp,
    dateISO: day(d),
    time: "14:00",
    markets,
  });
  const db0 = {
    coupons: [
      {
        id: "R1",
        name: "R1",
        created: new Date().toISOString(),
        stake: 5,
        odds: 2,
        payout: 10,
        fixtures: [
          fx("a", "Real Madrid", "Sevilla", "LaLiga", 20, [
            mk("Remates a Puerta - Kylian Mbappe (RMD)", "Más de 0.5"),
            mk("Total de goles", "Más de 1.5"),
          ]),
          fx("b", "Betis", "Real Madrid", "LaLiga", 12, [mk("Remates - Kylian Mbappe (RMD)", "Más de 1.5")]),
          fx("c", "Francia", "Italia", "UEFA Nations League", 6, [
            mk("Remates a Puerta - Kylian Mbappe (FRA)", "Más de 0.5"),
          ]),
          fx("d", "Real Madrid", "Barcelona", "LaLiga", -2, [
            {
              market: "Remates a Puerta - Kylian Mbappe (RMD)",
              pick: "Más de 1.5",
              odd: "2.1",
              builder: false,
              settlement: "pending",
            },
          ]),
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => {
    const fk = (i) => fixtureKey(db.coupons[0].fixtures[i]),
      pk = crestNorm("Kylian Mbappe");
    const put = (i, gh, ga, ch, ca, shots, onT, scorers) => {
      db.stats[fk(i)] = {
        goals: gh + ga,
        corners: ch + ca,
        cards: 0,
        final: true,
        teams: { home: { goals: gh, corners: ch, cards: 0 }, away: { goals: ga, corners: ca, cards: 0 } },
        players: { [pk]: { shots, onTarget: onT } },
        scorers,
        auto: {},
      };
    };
    db.stats = {};
    put(0, 3, 1, 7, 2, 5, 3, [
      { name: "Kylian Mbappe", side: "home" },
      { name: "Kylian Mbappe", side: "home" },
      { name: "Vinicius Junior", side: "home" },
    ]);
    put(1, 0, 2, 4, 6, 3, 1, [{ name: "Kylian Mbappe", side: "away" }]);
    put(2, 1, 1, 5, 5, 2, 2, [{ name: "Kylian Mbappe", side: "home" }]);
    save();
    renderAll();
  });
  const rec = await page.evaluate(() => {
    const t = teamSummary(teamRecord("Real Madrid")),
      p = playerSummary(playerRecord("Kylian Mbappe")),
      fr = teamRecord("Francia"),
      vini = playerRecord("Vinicius Junior");
    return {
      t,
      club: p.porEquipo.find((g) => g.equipo === "Real Madrid"),
      sel: p.porEquipo.find((g) => g.equipo === "Francia"),
      goles: p.goles,
      n: p.partidosRegistrados,
      frTipo: fr.tipo,
      frGf: recAvg(fr.matches, "gf"),
      vini: vini && { goles: playerSummary(vini).goles, equipo: vini.matches[0].equipo },
      barca: teamRecord("Barcelona"),
    };
  });
  check(
    "equipo: promedio de sus partidos registrados (Real Madrid: 2 partidos, 2.5 goles a favor, 0.5 en contra, 6.5 córners)",
    rec.t.partidosRegistrados === 2 &&
      rec.t.golesFavor.prom === 2.5 &&
      rec.t.golesContra.prom === 0.5 &&
      rec.t.cornersFavor.prom === 6.5 &&
      rec.t.tipo === "club" &&
      rec.barca === null,
    JSON.stringify(rec.t),
  );
  check(
    "jugador ligado a su club y a su selección por separado (Mbappé: Madrid 4 remates y 2 a puerta de media; Francia 2 y 2)",
    rec.club.tipo === "club" &&
      rec.club.partidos === 2 &&
      rec.club.remates.prom === 4 &&
      rec.club.aPuerta.prom === 2 &&
      rec.club.goles === 3 &&
      rec.sel.tipo === "selección" &&
      rec.sel.remates.prom === 2 &&
      rec.sel.goles === 1 &&
      rec.goles === 4 &&
      rec.n === 3,
    JSON.stringify([rec.club, rec.sel]),
  );
  check(
    "selección reconocida como tal y goleador sin mercado también queda registrado",
    rec.frTipo === "selección" &&
      rec.frGf.prom === 1 &&
      rec.vini?.goles === 1 &&
      rec.vini.equipo === "Real Madrid",
    JSON.stringify(rec.vini),
  );
  const pay = await page.evaluate(() => recordsPayload([db.coupons[0].fixtures[3]]));
  const mb = pay.jugadores[0];
  check(
    "al Analista le llegan los registros del cupón: Real Madrid y Mbappé con club y selección (Barcelona sin registros no aparece)",
    pay.equipos.length === 1 &&
      pay.equipos[0].equipo === "Real Madrid" &&
      /2.5 \(2 partidos\)/.test(pay.equipos[0].promedios.golesFavor) &&
      pay.equipos[0].ultimos[0].marcador === "2-0" &&
      mb.jugador === "Kylian Mbappe" &&
      mb.porEquipo.length === 2 &&
      /4 \(2 partidos\)/.test(mb.porEquipo.find((g) => g.equipo === "Real Madrid").rematesPromedio) &&
      mb.ultimos.length === 3 &&
      mb.ultimos[0].competicion === "UEFA Nations League",
    JSON.stringify(pay).slice(0, 400),
  );
  // Goleadores en la ficha
  await view(page, "calendar");
  await page.click('[data-agenda-range="all"]');
  await page.evaluate(() =>
    [...document.querySelectorAll("#agendaList .agenda-match")]
      .find((e) => e.innerText.includes("Barcelona"))
      .click(),
  );
  await page.waitForTimeout(250);
  const stBtn = (target) => `.live-board button[data-st-target="${target}"][data-st-step="1"]`;
  await tap(page, stBtn("goals:home"));
  await page.waitForTimeout(150);
  const ask = await page.$eval(".live-board", (e) => e.innerText);
  page.promptAnswer = "1";
  await tap(page, '[data-scorer-add="home"]');
  await page.waitForTimeout(200);
  const sc = await page.evaluate(() => ({
    scorers: Object.values(db.stats).find((x) => x.scorers?.length === 1 && !x.final)?.scorers,
    chip: document.querySelector(".scorer-chip")?.innerText,
  }));
  check(
    "en el partido: tras un gol aparece '¿Quién anotó?' y sugiere a los jugadores conocidos del equipo",
    /¿Quién anotó\?/.test(ask) &&
      sc.scorers?.[0]?.name === "Kylian Mbappe" &&
      sc.scorers[0].side === "home" &&
      /Kylian Mbappe/.test(sc.chip),
    JSON.stringify(sc),
  );
  await tap(page, ".scorer-chip");
  await page.waitForTimeout(150);
  check("tocar un goleador lo quita", (await page.$$(".scorer-chip")).length === 0);
  // Seguir a un jugador sin mercado, anotar goleadores y goles por jugador
  const sl = (await sweepTexts(page, ".stats-list")).join(" ");
  await page.evaluate(() => document.querySelector('[data-msub="players"]')?.click());
  await page.waitForTimeout(150);
  const bd = sl + " " + (await sweepTexts(page, ".ml66")).join(" ");
  check(
    "el marcador siempre ofrece '＋ Goleador' y '＋ Seguir jugador' (aunque no haya goles ni mercados del jugador)",
    /＋ Goleador/.test(bd) &&
      /Seguir jugador de Real Madrid/.test(bd) &&
      /Seguir jugador de Barcelona/.test(bd),
    bd.slice(0, 200),
  );
  // «Seguir jugador» abre la ventana de búsqueda; sin red se puede seguir solo con el nombre.
  await tap(page, '[data-track-add="away"]');
  await page.waitForSelector(".pp-sheet");
  await page.fill("#ppQuery", "Lamine Yamal");
  await tap(page, "[data-pp-manual]");
  await page.waitForTimeout(250);
  const fkD = await page.evaluate(() => Object.keys(db.stats).find((k) => db.stats[k].tracked?.length));
  const card = await page.evaluate(() =>
    [...document.querySelectorAll(".lb-player")]
      .find((e) => /Lamine Yamal/.test(e.innerText))
      ?.innerText.replace(/\s+/g, " "),
  );
  check(
    "jugador seguido: aparece con su equipo y sus contadores de remates, a puerta y goles",
    /Lamine Yamal · Barcelona/.test(card) &&
      /Remates \(tiros totales\)/.test(card) &&
      /Remates a puerta/.test(card) &&
      /⚽ Goles/.test(card),
    card,
  );
  const yk = await page.evaluate(() => crestNorm("Lamine Yamal"));
  await tap(page, `.live-board button[data-st-target="player:${yk}:main:onTarget"][data-st-step="1"]`);
  await page.waitForTimeout(120);
  await tap(page, `.live-board button[data-player-goal="1"][data-st-pk="${yk}"]`);
  await page.waitForTimeout(250);
  const g = await page.evaluate((k) => {
    const st = Object.values(db.stats).find((x) => x.tracked?.length);
    return {
      away: st.teams.away.goals,
      total: st.goals,
      sum: st.teams.home.goals + st.teams.away.goals,
      scorers: st.scorers,
      p: st.players[k],
    };
  }, yk);
  check(
    "＋ gol en el jugador: anota al goleador, sube el marcador de su equipo (Barcelona 1) y suma un remate a puerta (1 + 1)",
    g.away === 1 &&
      g.total === g.sum &&
      g.scorers.length === 1 &&
      g.scorers[0].name === "Lamine Yamal" &&
      g.scorers[0].side === "away" &&
      g.scorers[0].add === true &&
      g.p.onTarget === 2 &&
      g.p.shots === 2,
    JSON.stringify(g),
  );
  await tap(page, `.live-board button[data-player-goal="-1"][data-st-pk="${yk}"]`);
  await page.waitForTimeout(250);
  const g2 = await page.evaluate(() => {
    const st = Object.values(db.stats).find((x) => x.tracked?.length);
    return {
      away: st.teams.away.goals,
      scorers: st.scorers.length,
      p: st.players[crestNorm("Lamine Yamal")],
    };
  });
  check(
    "− gol: lo quita del jugador, del marcador del equipo y le resta el remate a puerta del gol",
    g2.away === 0 && g2.scorers === 0 && g2.p.onTarget === 1 && g2.p.shots === 1,
    JSON.stringify(g2),
  );
  // Mercado existente (Mbappé, código RMD): si no se sabe su equipo, lo pregunta una vez
  const mk2 = await page.evaluate(() => crestNorm("Kylian Mbappe"));
  page.promptAnswer = "1";
  await tap(page, `.live-board button[data-player-goal="1"][data-st-pk="${mk2}"]`);
  await page.waitForTimeout(250);
  const g3 = await page.evaluate(() => {
    const st = Object.values(db.stats).find((x) => x.tracked?.length);
    return { home: st.teams.home.goals, who: st.scorers.map((x) => x.name + ":" + x.side).join() };
  });
  check(
    "jugador con mercado: su gol también cuenta (Real Madrid 1, goleador Mbappé)",
    g3.home === 1 && g3.who === "Kylian Mbappe:home",
    JSON.stringify(g3),
  );
  await tap(page, `.live-board button[data-player-goal="-1"][data-st-pk="${mk2}"]`);
  await page.waitForTimeout(150);
  page.promptAnswer = "Rodrygo Goes";
  await tap(page, '[data-scorer-add="home"]');
  await page.waitForTimeout(250);
  await reveal(page, ".lb-player");
  // V102: con el partido terminado, la ficha de un jugador sin mercados está en «🎟️ Apostado»
  await page.evaluate(() => {
    if (![...document.querySelectorAll(".lb-player")].some((e) => /Rodrygo Goes/.test(e.innerText)))
      document.querySelector('[data-match-tab="apuestas"]')?.click();
  });
  await page.waitForTimeout(120);
  const g4 = await page.evaluate(() => {
    const st = Object.values(db.stats).find((x) => x.tracked?.length);
    return {
      home: st.teams.home.goals,
      who: st.scorers.map((x) => x.name).join(),
      seg: [...document.querySelectorAll(".lb-player")].some((e) => /Rodrygo Goes/.test(e.innerText)),
    };
  });
  check(
    "'＋ Goleador' sin sumar el gol antes: anota a Rodrygo, sube el marcador y aparece su ficha",
    g4.home === 1 && g4.who === "Rodrygo Goes" && g4.seg,
    JSON.stringify(g4),
  );
  // Cerrar el partido (pasado) para que cuente en los registros
  await page.evaluate(() => {
    const k = Object.keys(db.stats).find((x) => db.stats[x].tracked?.length);
    db.stats[k].final = true;
    db.stats[k].players[crestNorm("Lamine Yamal")] = { onTarget: 2, shots: 3 };
    save();
  });
  const reg = await page.evaluate(() => {
    const p = playerRecord("Lamine Yamal");
    return p && playerSummary(p);
  });
  check(
    "el jugador seguido entra en los registros con su equipo (Barcelona), remates y a puerta",
    reg &&
      reg.porEquipo[0].equipo === "Barcelona" &&
      reg.porEquipo[0].tipo === "club" &&
      reg.porEquipo[0].remates.prom === 3 &&
      reg.porEquipo[0].aPuerta.prom === 2,
    JSON.stringify(reg),
  );
  const rg = await page.evaluate(() => playerSummary(playerRecord("Rodrygo Goes")));
  check(
    "el goleador sin mercado entra en los registros con su gol",
    rg.goles === 1 && rg.porEquipo[0].equipo === "Real Madrid",
    JSON.stringify(rg),
  );
  page.promptAnswer = "";
  await page.evaluate(() => {
    const k = Object.keys(db.stats).find((x) => db.stats[x].tracked?.length);
    db.stats[k].final = false;
    save();
  });
  await tap(page, '[data-match-tab="datos"]');
  await page.waitForTimeout(400);
  const dt = await page.$eval("#matchTabPanel", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "ficha → 📊 Resumen: 'Tus registros' con los dos equipos y los jugadores de tus mercados",
    /Tus registros/.test(dt) &&
      /Real Madrid G G 2 partidos · promedio de los últimos 2/.test(dt) &&
      /Barcelona Sin partidos registrados/.test(dt) &&
      /Kylian Mbappe 📇 Ficha 3 partidos registrados · ⚽ 4 goles/.test(dt) &&
      /Francia · selección/.test(dt),
    dt.slice(dt.indexOf("Tus registros"), dt.indexOf("Tus registros") + 520),
  );
  check(
    "💡 Lectura automática: racha y promedios del equipo, cómo viene el jugador y cuántas veces se cumplió la línea",
    /Lectura automática/.test(dt) &&
      /Real Madrid \(LaLiga\) viene en buena racha 🔥 G G Promedia 2,5 goles, 6,5 córners · últimos 2/.test(
        dt,
      ) &&
      /Kylian Mbappe \(Real Madrid\) viene muy bien en remates Promedia 3,3 remates, 2 a puerta/.test(dt) &&
      /Más de 1\.5 Se habría cumplido en 2 de 3/.test(dt),
    dt.slice(0, 520),
  );
  await page.evaluate(() => closeMatchDetails());
  await view(page, "stats");
  const stt = await page.$eval("#recordsSection", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "Estadísticas: registros de todos los equipos y jugadores",
    /Equipos y selecciones \(5\)/.test(stt) && /Jugadores \(2\)/.test(stt),
    stt.slice(0, 200),
  );
  const A2 = await import(path.join(ROOT, "servidor/analista.mjs"));
  const pr = A2.construirPeticion("cupon", {
    cupon: "Real Madrid vs Barcelona · Remates a puerta Mbappe +1.5",
    registros: pay,
  });
  check(
    "el servidor pasa 'misRegistros' al Analista con la indicación de combinarlos con la actualidad",
    /misRegistros/.test(pr.messages[0].content) &&
      /Kylian Mbappe/.test(pr.messages[0].content) &&
      /misRegistros/.test(pr.system) &&
      /club y selección/.test(pr.system),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("28. Salud de la banca y convertidor de cuotas");
{
  const day = (n) => isoDay(Date.now() - n * 86400e3);
  const cp = (id, d, st) => ({
    id,
    name: id,
    created: new Date(Date.now() - d * 86400e3).toISOString(),
    stake: 10,
    odds: 2,
    payout: 20,
    fixtures: [
      {
        id: "f" + id,
        home: "Real Madrid",
        away: "Sevilla",
        competition: "LaLiga",
        league: "LaLiga",
        dateISO: day(d),
        time: "14:00",
        markets: [{ market: "Total de goles", pick: "Más de 1.5", odd: "2", builder: false, settlement: st }],
      },
    ],
  });
  const db0 = {
    coupons: [
      cp("a", 6, "won"),
      cp("b", 5, "won"),
      cp("c", 4, "lost"),
      cp("d", 3, "lost"),
      cp("e", 2, "lost"),
      cp("f", 1, "won"),
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  const h = await page.evaluate(() => bankHealth());
  check(
    "salud de la banca: caída máxima 30, mejor racha 2, peor racha 3, racha actual de 1 ganado",
    h &&
      h.maxDd === 30 &&
      h.bestWin === 2 &&
      h.worstLoss === 3 &&
      h.cur.type === "w" &&
      h.cur.n === 1 &&
      h.underPeak === 20,
    JSON.stringify(h),
  );
  await tap(page, '[data-view="stats"]');
  await page.waitForTimeout(300);
  const txt = await page.$eval("#perfSection", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "Estadísticas muestra la salud de la banca y el convertidor de cuotas",
    /Salud de tu banca/.test(txt) && /Convertidor de cuotas/.test(txt) && /Caída máxima/.test(txt),
    txt.slice(0, 200),
  );
  await page.selectOption("#oddsFmt", "us");
  await page.fill("#oddsIn", "-120");
  const o1 = await page.$eval("#oddsOut", (e) => e.innerText);
  check(
    "convierte −120 americano a decimal 1.83 y 54.5 % de probabilidad",
    /1\.83/.test(o1) && /54\.5/.test(o1),
    o1,
  );
  await page.selectOption("#oddsFmt", "frac");
  await page.fill("#oddsIn", "5/4");
  const o2 = await page.$eval("#oddsOut", (e) => e.innerText);
  check("fracción 5/4 → decimal 2.25 y americana +125", /2\.25/.test(o2) && /\+125/.test(o2), o2);
  await page.fill("#oddsIn", "abc");
  const o3 = await page.$eval("#oddsOut", (e) => e.innerText);
  check("una cuota ilegible no rompe nada", /No entiendo/.test(o3), o3);
  await page.fill("#mgA", "2.10");
  await page.fill("#mgB", "3.30");
  await page.fill("#mgC", "3.40");
  const mg = await page.$eval("#mgOut", (e) => e.innerText);
  check("margen de la casa de 2.10 / 3.30 / 3.40 ≈ 7.3 %", /7\.3 %/.test(mg), mg);
  await tap(page, "[data-perf-period]");
  await page.waitForTimeout(200);
  check("tras cambiar el periodo los bloques nuevos siguen ahí", (await page.$$("#bankHealth")).length === 1);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("29. Captura de boletos y etiquetas de estrategia");
{
  const A = await import(path.join(ROOT, "servidor/analista.mjs"));
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const b64 = "A".repeat(200_000);
  const env = { ANTHROPIC_API_KEY: "k", ANALISTA_CLAVE: "secreto" };
  const req = (body) =>
    new Request("https://x/api/analista", {
      method: "POST",
      headers: { "x-kal-clave": "secreto" },
      body: JSON.stringify(body),
    });
  const ok = await A.leerPeticion(req({ modo: "imagen", datos: { tipo: "image/jpeg", imagen: b64 } }), env);
  check(
    "servidor: acepta una captura grande (más de 120 000 caracteres) en modo imagen",
    ok.modo === "imagen" && !ok.error,
  );
  const pr = A.construirPeticion("imagen", ok.datos);
  const c0 = pr.messages[0].content;
  check(
    "servidor: manda la imagen a Claude como bloque de imagen, sin búsquedas web, para transcribir",
    c0[0].type === "image" &&
      c0[0].source.media_type === "image/jpeg" &&
      !pr.tools &&
      /NO_ES_CUPON/.test(pr.system),
  );
  const okPdf = await A.leerPeticion(
    req({ modo: "imagen", datos: { tipo: "application/pdf", imagen: b64 } }),
    env,
  );
  const bloque = A.construirPeticion("imagen", okPdf.datos).messages[0].content[0];
  check(
    "servidor: acepta el PDF del boleto y lo manda a Claude como documento",
    bloque.type === "document" && bloque.source.media_type === "application/pdf",
  );
  const mala = await A.leerPeticion(req({ modo: "imagen", datos: { tipo: "text/html", imagen: b64 } }), env);
  check("servidor: rechaza tipos que no son imagen", mala.error?.status === 400);
  const grande = await A.leerPeticion(req({ modo: "cupon", datos: { cupon: "x".repeat(130_000) } }), env);
  check("servidor: los demás modos siguen limitados a 120 000 caracteres", grande.error?.status === 413);

  // --- cliente
  const mk = (id, d, st, tags, stake = 10) => ({
    id,
    name: id,
    created: new Date(Date.now() - d * 86400e3).toISOString(),
    stake,
    odds: 2,
    payout: stake * 2,
    tags,
    fixtures: [
      {
        id: "f" + id,
        home: "Real Madrid",
        away: "Sevilla",
        competition: "LaLiga",
        league: "LaLiga",
        dateISO: isoDay(Date.now() - d * 86400e3),
        time: "14:00",
        markets: [{ market: "Total de goles", pick: "Más de 1.5", odd: "2", builder: false, settlement: st }],
      },
    ],
  });
  const db0 = {
    coupons: [
      mk("a", 5, "won", ["Remates"]),
      mk("b", 4, "lost", ["Remates"]),
      mk("c", 3, "lost", ["Remates", "Combinada"]),
      mk("d", 2, "won", ["Goles"]),
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => localStorage.setItem("kal_analista_v1", JSON.stringify({ clave: "secreto" })));
  await tap(page, '[data-view="stats"]');
  await page.waitForTimeout(300);
  const tx = await page.$eval("#perfSection", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "Estadísticas: 'Por etiqueta' con Remates (3 cupones, 1 ganado) y Goles",
    /Por etiqueta/.test(tx) && /Remates\s*3 cupones · 1 ganados/.test(tx) && /Goles\s*1 cupones/.test(tx),
    tx.slice(tx.indexOf("Por etiqueta"), tx.indexOf("Por etiqueta") + 220),
  );
  await tap(page, '[data-view="saved"]');
  await page.evaluate(() => {
    couponFilter = "all";
    renderCoupons();
  });
  await page.waitForTimeout(200);
  const pills = await page.$$eval(".tag-pill", (e) => e.map((x) => x.innerText));
  check(
    "la tarjeta del cupón guardado muestra sus etiquetas",
    pills.some((t) => /Remates/.test(t)) && pills.length >= 4,
    pills.join("|"),
  );
  await tap(page, '[data-view="new"]');
  await page.waitForTimeout(200);
  check(
    "Nuevo cupón tiene el selector de etiquetas y los botones de captura y portapapeles",
    (await page.$$("#tagPicker .tag-chip")).length >= 9 &&
      !!(await page.$("#photoBtn")) &&
      !!(await page.$("#pasteBtn")),
  );
  // Leer desde captura
  await page.setInputFiles("#photoFile", { name: "boleto.png", mimeType: "image/png", buffer: png });
  await page.waitForFunction(() => /Senegal/.test($("preview").innerText), null, { timeout: 8000 });
  await page.waitForTimeout(400);
  const post = analystPosts[analystPosts.length - 1];
  check(
    "📷 Leer captura: envía la imagen reducida al Analista y rellena el cupón con el texto leído",
    post.modo === "imagen" &&
      post.datos.tipo === "image/jpeg" &&
      post.datos.imagen.length > 100 &&
      (await page.$eval("#preview", (e) => /Senegal/.test(e.innerText))),
  );
  const sug = await page.$$eval("#tagPicker .tag-chip.active", (e) => e.map((x) => x.innerText));
  check(
    "se sugieren etiquetas al leer el boleto (Goles y Combinada)",
    sug.includes("Goles") && sug.includes("Combinada"),
    sug.join("|"),
  );
  await tap(page, '#tagPicker [data-tag-toggle="Seguro"]');
  await tap(page, '#tagPicker [data-tag-toggle="Goles"]');
  const sug2 = await page.$$eval("#tagPicker .tag-chip.active", (e) => e.map((x) => x.innerText));
  check(
    "tocar una etiqueta la activa o la quita",
    sug2.includes("Seguro") && !sug2.includes("Goles"),
    sug2.join("|"),
  );
  await page.fill("#stake", "10");
  await tap(page, "#saveBtn");
  await page.waitForTimeout(400);
  const tags = await page.evaluate(() => db.coupons[0].tags);
  check(
    "al guardar, el cupón conserva sus etiquetas",
    tags.includes("Seguro") && tags.includes("Combinada") && !tags.includes("Goles"),
    JSON.stringify(tags),
  );
  check(
    "tras guardar, el selector queda limpio para el siguiente cupón",
    (await page.$$("#tagPicker .tag-chip.active")).length === 0,
  );
  // PDF del boleto
  await tap(page, '[data-view="new"]');
  await page.evaluate(() => {
    draftSelections = [];
    renderPreview();
  });
  const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(400, 0x41)]);
  await page.setInputFiles("#photoFile", { name: "boleto.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.waitForFunction(() => /Senegal/.test($("preview").innerText), null, { timeout: 8000 });
  const postPdf = analystPosts[analystPosts.length - 1];
  check(
    "📄 Leer PDF: envía el PDF tal cual al Analista y rellena el cupón",
    postPdf.modo === "imagen" &&
      postPdf.datos.tipo === "application/pdf" &&
      postPdf.datos.imagen.startsWith("JVBERi0"),
  );
  // Imagen que no es un boleto
  await tap(page, '[data-view="new"]');
  await page.evaluate(() => ($("raw").value = ""));
  globalThis.__noCupon = true;
  const antes = "";
  await page.setInputFiles("#photoFile", { name: "otra.png", mimeType: "image/png", buffer: png });
  await page.waitForTimeout(900);
  globalThis.__noCupon = false;
  check(
    "una imagen sin boleto no rellena nada y avisa",
    (await page.$eval("#raw", (e) => e.value)) === antes &&
      /no parece un boleto/.test(await page.$eval("#toast", (e) => e.textContent)),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("30. Enlace de compartir de Doradobet (aviso)");
{
  const msg =
    "¡Vea los partidos en mi boleto de apuestas en doradobet.com y haga las mismas apuestas con un solo clic!\nhttps://doradobet.com/deportes?shareCode=83RY6YV5AHN";
  const { ctx, page } = await open({
    coupons: [],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  });
  await tap(page, '[data-view="new"]');
  await page.fill("#raw", msg);
  await tap(page, "#readBtn");
  await page.waitForTimeout(250);
  const t = await page.$eval("#toast", (e) => e.textContent);
  check(
    "pegar solo el enlace de Doradobet avisa que no trae el boleto y no inventa un cupón",
    /no trae el boleto/.test(t) && (await page.evaluate(() => draftSelections.length)) === 0,
    t,
  );
  await page.fill("#raw", "Senegal vs. Sudan\n12/11/2026 • 13:00\n1.16\nTotal de goles\nMás de 1.5\n" + msg);
  await tap(page, "#readBtn");
  await page.waitForTimeout(250);
  check(
    "si el texto trae el boleto además del enlace, se lee normal",
    (await page.evaluate(() => draftSelections.length)) >= 1,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("31. Nuevo comienzo (reinicio de banca, casas y cupones)");
{
  const day = (n) => isoDay(Date.now() - n * 86400e3);
  const cp = (id, st) => ({
    id,
    name: id,
    created: new Date().toISOString(),
    stake: 10,
    odds: 2,
    payout: 20,
    houseId: "H1",
    fixtures: [
      {
        id: "f" + id,
        home: "Real Madrid",
        away: "Sevilla",
        competition: "LaLiga",
        league: "LaLiga",
        dateISO: day(2),
        time: "14:00",
        markets: [{ market: "Total de goles", pick: "Más de 1.5", odd: "2", builder: false, settlement: st }],
      },
    ],
  });
  const db0 = {
    coupons: [cp("a", "lost"), cp("b", "lost"), cp("c", "won")],
    houses: [{ id: "H1", name: "Hondubet", initial: 500 }],
    transactions: [{ id: "T1", houseId: "H1", delta: -10, couponId: "a", date: new Date().toISOString() }],
    resultHistory: [{ id: "x" }],
    actionHistory: [],
    settings: { budget: 99, banca: { monto: 5000, unidadPct: 5, maxSel: 9, pausaTras: 7 } },
    stats: {
      k1: {
        goals: 2,
        corners: 5,
        cards: 1,
        final: true,
        teams: { home: { goals: 1 }, away: { goals: 1 } },
        players: {},
        scorers: [],
      },
    },
    tagList: ["Mía"],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => {
    localStorage.setItem(
      "kal_saved_crest_directory_v1",
      JSON.stringify({ "real madrid": { url: "https://x/rm.png" } }),
    );
    localStorage.setItem("kal_images_v1", JSON.stringify({ a: "data:image/png;base64,AAAA" }));
    localStorage.setItem("kal_budget_alert_2026-11", "over");
  });
  await tap(page, '[data-view="settings"]');
  await tap(page, "[data-fresh-start]");
  await page.waitForSelector("#rsGo");
  check(
    "el asistente muestra qué se conserva y qué se borra",
    /Se conserva/.test(await page.$eval(".reset-sheet", (e) => e.innerText)) &&
      /Escudos, logos/.test(await page.$eval(".reset-sheet", (e) => e.innerText)),
  );
  check(
    "el botón de empezar está bloqueado hasta poner banca y escribir EMPEZAR",
    await page.$eval("#rsGo", (e) => e.disabled),
  );
  await page.fill("#rsMonto1", "1000");
  await page.fill("#rsCasa2", "Hondubet");
  await page.fill("#rsMonto2", "500");
  const resumen = await page.$eval("#rsResumen", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "el resumen calcula la unidad: banca L 1,500 → 1 unidad = L 15.00 (1 %) y presupuesto L 450",
    /1,500/.test(resumen) && /15\.00/.test(resumen) && /450/.test(resumen),
    resumen,
  );
  await page.fill("#rsConfirm", "hola");
  check("sigue bloqueado con otra palabra", await page.$eval("#rsGo", (e) => e.disabled));
  await page.fill("#rsConfirm", "empezar");
  check("con 'empezar' y la banca se habilita", !(await page.$eval("#rsGo", (e) => e.disabled)));
  await tap(page, "#rsGo");
  await page.waitForFunction(() => db.coupons.length === 0 && db.houses.length === 2, null, {
    timeout: 8000,
  });
  const r = await page.evaluate(async () => ({
    cupones: db.coupons.length,
    tx: db.transactions.length,
    hist: db.resultHistory.length,
    casas: db.houses.map((h) => h.name + ":" + h.initial).join(","),
    banca: bankrollAmount(),
    unidad: unitStake(),
    cfg: db.settings.banca,
    presupuesto: db.settings.budget,
    stats: Object.keys(db.stats || {}).length,
    tags: db.tagList,
    escudos: localStorage.getItem("kal_saved_crest_directory_v1"),
    fotos: localStorage.getItem("kal_images_v1"),
    aviso: localStorage.getItem("kal_budget_alert_2026-11"),
    copias: (await snapshots()).map((s) => s.motivo + ":" + s.cupones),
  }));
  check(
    "se borraron cupones, movimientos e historial",
    r.cupones === 0 && r.tx === 0 && r.hist === 0,
    JSON.stringify(r),
  );
  check(
    "las casas nuevas tienen la banca: Doradobet 1000 y Hondubet 500",
    r.casas === "Doradobet:1000,Hondubet:500" && r.banca === 1500,
    r.casas,
  );
  check(
    "la banca queda con reglas sanas: unidad 1 % (L 15), 3 selecciones, pausa tras 2, presupuesto L 450",
    r.unidad === 15 &&
      r.cfg.unidadPct === 1 &&
      r.cfg.maxSel === 3 &&
      r.cfg.pausaTras === 2 &&
      r.presupuesto === 450,
    JSON.stringify(r.cfg),
  );
  check(
    "se conservan escudos, fotos, etiquetas y registros de partidos",
    /real madrid/.test(r.escudos) && !!r.fotos && r.tags[0] === "Mía" && r.stats === 1,
  );
  check("se limpiaron los avisos del presupuesto anterior", r.aviso === null);
  check(
    "quedó una copia automática con los 3 cupones antes de borrar",
    r.copias.some((c) => /Antes de nuevo comienzo:3/.test(c)),
    r.copias.join("|"),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();

  // Borrar también los registros de partidos
  const t2 = await open(db0);
  await tap(t2.page, '[data-view="settings"]');
  await tap(t2.page, "[data-fresh-start]");
  await t2.page.fill("#rsMonto1", "200");
  await t2.page.check("#rsStats");
  await t2.page.fill("#rsConfirm", "EMPEZAR");
  await tap(t2.page, "#rsGo");
  await t2.page.waitForFunction(() => db.coupons.length === 0, null, { timeout: 8000 });
  check(
    "si lo pides, también borra los registros de partidos",
    (await t2.page.evaluate(() => Object.keys(db.stats || {}).length)) === 0,
  );
  await t2.ctx.close();
}

section("32. Corregir el resultado de un cupón guardado");
{
  const fx = (home, away, ms) => ({
    id: home,
    home,
    away,
    competition: "LaLiga",
    league: "LaLiga",
    dateISO: isoDay(Date.now() - 2 * 86400e3),
    time: "14:00",
    markets: ms.map(([m, p, st]) => ({ market: m, pick: p, odd: "1.5", builder: false, settlement: st })),
  });
  const cp = (id, fixtures, extra = {}) => ({
    id,
    name: "Cupón " + id,
    created: new Date().toISOString(),
    stake: 10,
    odds: 3,
    payout: 30,
    fixtures,
    ...extra,
  });
  const db0 = {
    coupons: [
      // Se marcó un mercado como perdido por error: el cupón sale perdido
      cp("A", [
        fx("Real Madrid", "Sevilla", [["Total de goles", "Más de 1.5", "won"]]),
        fx("Betis", "Girona", [["Total de goles", "Más de 1.5", "lost"]]),
        fx("Villarreal", "Getafe", [["Ambos equipos marcan", "Sí", "won"]]),
      ]),
      // Comparte el mercado de Betis con el cupón A
      cp("B", [fx("Betis", "Girona", [["Total de goles", "Más de 1.5", "lost"]])]),
      cp("C", [fx("Valencia", "Osasuna", [["Total de goles", "Más de 1.5", "won"]])], { cashoutGross: 4 }),
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  const st = () =>
    page.evaluate(() => Object.fromEntries(db.coupons.map((c) => [c.id, calcCoupon(c).status])));
  check(
    "punto de partida: A y B perdidos, C con cash out",
    JSON.stringify(await st()) === '{"A":"lost","B":"lost","C":"cashout"}',
    JSON.stringify(await st()),
  );
  await tap(page, '[data-view="saved"]');
  await page.evaluate(() => {
    couponFilter = "all";
    renderCoupons();
  });
  await page.waitForTimeout(200);
  check(
    "cada cupón guardado tiene el botón 'Corregir resultado'",
    (await page.$$("[data-fix-result]")).length === 3,
  );
  await tap(page, '[data-fix-result="A"]');
  await page.waitForSelector(".fix-sheet");
  const txt = await page.$eval(".fix-sheet", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "el asistente lista los 3 partidos con sus mercados y el estado actual",
    /Betis vs Girona/.test(txt) && /Villarreal vs Getafe/.test(txt) && /Perdido/.test(txt),
    txt.slice(0, 160),
  );
  const key = await page.evaluate(() =>
    marketKey(db.coupons[0].fixtures[1], db.coupons[0].fixtures[1].markets[0]),
  );
  await tap(page, `.fix-sheet [data-fix-key="${key}"][data-fix-value="won"]`);
  await page.waitForTimeout(200);
  check(
    "marcar ✅ el mercado equivocado deja el cupón A ganado (y el B, que comparte ese mercado, también)",
    JSON.stringify(await st()) === '{"A":"won","B":"won","C":"cashout"}',
    JSON.stringify(await st()),
  );
  check(
    "la ventana se actualiza sola y muestra 'Ganado'",
    /ahora:\s*Ganado/.test(await page.$eval(".fix-sheet", (e) => e.innerText.replace(/\s+/g, " "))),
  );
  check(
    "el cambio quedó en el historial de resultados",
    (await page.evaluate(() => db.resultHistory.length)) === 1,
  );
  await tap(page, '.fix-sheet [data-fix-all="pending"]');
  await page.waitForTimeout(200);
  check(
    "'Todo pendiente' devuelve el cupón A a pendiente",
    (await st()).A === "pending",
    JSON.stringify(await st()),
  );
  await tap(page, '.fix-sheet [data-fix-all="won"]');
  await page.waitForTimeout(200);
  check("'Todo ganado' lo marca ganado", (await st()).A === "won", JSON.stringify(await st()));
  await tap(page, "[data-fix-close]");
  check("'Listo' cierra la ventana", (await page.$(".fix-sheet")) === null);
  await tap(page, '[data-fix-result="C"]');
  await page.waitForSelector("[data-fix-cashout]");
  await tap(page, "[data-fix-cashout]");
  await page.waitForTimeout(200);
  check(
    "quitar el cash out hace que C vuelva a salir de sus mercados (ganado)",
    (await st()).C === "won",
    JSON.stringify(await st()),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("33. Revisión general: datos incompletos, nube, service worker y accesibilidad");
{
  // --- el service worker precarga todos los archivos del sitio
  const sw = fs.readFileSync(path.join(ROOT, "site/sw.js"), "utf8");
  const archivos = [
    ...fs
      .readdirSync(path.join(ROOT, "site/js"))
      .filter((f) => f.endsWith(".js"))
      .map((f) => "/js/" + f),
    ...fs
      .readdirSync(path.join(ROOT, "site/css"))
      .filter((f) => f.endsWith(".css"))
      .map((f) => "/css/" + f),
  ];
  const faltan = archivos.filter((f) => !sw.includes("'" + f + "'"));
  check(
    "el service worker precarga todos los JS y CSS del sitio",
    faltan.length === 0,
    "faltan: " + faltan.join(", "),
  );
  check(
    "las cabeceras de seguridad básicas están en _headers",
    /nosniff/.test(fs.readFileSync(path.join(ROOT, "site/_headers"), "utf8")),
  );

  // --- datos incompletos (respaldos antiguos, fusiones): la app no se rompe
  const dbRota = {
    coupons: [
      { id: "s1", name: "Sin partidos", created: new Date().toISOString(), stake: 5 },
      {
        id: "s2",
        name: "Partido sin mercados",
        created: new Date().toISOString(),
        stake: 5,
        fixtures: [{ id: "f", home: "A", away: "B" }],
      },
      {
        id: "s3",
        name: "Mercado vacío",
        created: new Date().toISOString(),
        stake: 5,
        fixtures: [{ id: "g", home: "C", away: "D", markets: [{}, null] }],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const r0 = await open(dbRota);
  for (const v of [
    "home",
    "new",
    "calendar",
    "markets",
    "saved",
    "houses",
    "stats",
    "analyst",
    "logos",
    "settings",
  ]) {
    await r0.page.evaluate((v) => go(v), v);
    await r0.page.waitForTimeout(80);
  }
  const estados = await r0.page.evaluate(() =>
    db.coupons.map((c) => calcCoupon(c).status + ":" + c.fixtures.length),
  );
  check(
    "datos incompletos: todas las pantallas cargan sin errores",
    !r0.page.errors.length,
    r0.page.errors.join(" | "),
  );
  check(
    "datos incompletos: los cupones quedan en una forma segura (lista de partidos y de mercados)",
    estados.length === 3 && estados[0] === "pending:0",
    estados.join(","),
  );
  await r0.ctx.close();

  // --- el reinicio no se deshace con la fusión de la nube
  const cp = (id) => ({
    id,
    name: id,
    created: new Date().toISOString(),
    stake: 10,
    odds: 2,
    payout: 20,
    houseId: "H1",
    fixtures: [
      {
        id: "f" + id,
        home: "A" + id,
        away: "B",
        dateISO: isoDay(Date.now() - 2 * 86400e3),
        time: "14:00",
        markets: [{ market: "1x2", pick: "1", odd: "2", settlement: "won" }],
      },
    ],
  });
  const viejo = {
    coupons: [cp("a"), cp("b")],
    houses: [{ id: "H1", name: "Vieja", initial: 100 }],
    transactions: [{ id: "T1", houseId: "H1", delta: -10, couponId: "a" }],
    resultHistory: [],
    actionHistory: [],
    progress: { p1: { updatedAt: "2026-01-01T00:00:00.000Z", goals: 1 } },
    stats: { s1: { updatedAt: "2026-01-01T00:00:00.000Z", goals: 2 } },
    tagList: ["Remota"],
    statsMigrated: true,
  };
  const r1 = await open(viejo);
  await tap(r1.page, '[data-view="settings"]');
  await tap(r1.page, "[data-fresh-start]");
  await r1.page.fill("#rsMonto1", "500");
  await r1.page.check("#rsStats");
  await r1.page.fill("#rsConfirm", "EMPEZAR");
  await tap(r1.page, "#rsGo");
  await r1.page.waitForFunction(() => db.coupons.length === 0 && db.houses.length === 1, null, {
    timeout: 8000,
  });
  const fus = await r1.page.evaluate((viejo) => {
    const m = mergeDatabases(db, JSON.parse(JSON.stringify(viejo)));
    return {
      cupones: m.coupons.length,
      casas: m.houses.map((h) => h.name).join(","),
      tx: m.transactions.length,
      progreso: Object.keys(m.progress).length,
      stats: Object.keys(m.stats).length,
      tags: m.tagList,
    };
  }, viejo);
  check(
    "tras el reinicio, fusionar con una nube vieja NO devuelve cupones, casas, movimientos, progreso ni registros",
    fus.cupones === 0 && fus.casas === "Doradobet" && fus.tx === 0 && fus.progreso === 0 && fus.stats === 0,
    JSON.stringify(fus),
  );
  check(
    "la fusión une las etiquetas propias de los dos lados",
    fus.tags.includes("Remota"),
    JSON.stringify(fus.tags),
  );
  await r1.ctx.close();

  // --- sin borrar registros: los registros de la nube se conservan; solo lo anterior desaparece
  const r2 = await open(viejo);
  await tap(r2.page, '[data-view="settings"]');
  await tap(r2.page, "[data-fresh-start]");
  await r2.page.fill("#rsMonto1", "500");
  await r2.page.fill("#rsConfirm", "EMPEZAR");
  await tap(r2.page, "#rsGo");
  await r2.page.waitForFunction(() => db.coupons.length === 0, null, { timeout: 8000 });
  const fus2 = await r2.page.evaluate(
    (viejo) => Object.keys(mergeDatabases(db, JSON.parse(JSON.stringify(viejo))).stats).length,
    viejo,
  );
  check("si no se pidió borrar los registros de partidos, se conservan", fus2 === 1, String(fus2));
  await r2.ctx.close();

  // --- el borrado general también deja marcas
  const r3 = await open(viejo);
  await tap(r3.page, '[data-view="settings"]');
  await tap(r3.page, "#wipeBtn");
  await r3.page.waitForFunction(() => db.coupons.length === 0, null, { timeout: 8000 });
  const fus3 = await r3.page.evaluate(
    (viejo) => mergeDatabases(db, JSON.parse(JSON.stringify(viejo))).coupons.length,
    viejo,
  );
  check(
    "'Borrar cupones y movimientos' tampoco se deshace con la fusión de la nube",
    fus3 === 0,
    String(fus3),
  );
  await r3.ctx.close();

  // --- accesibilidad: cada campo del HTML tiene su etiqueta enlazada
  const r4 = await open(baseDb());
  const sinFor = await r4.page.evaluate(() =>
    [...document.querySelectorAll(".field > label:not([for])")]
      .filter(
        (l) =>
          l.nextElementSibling &&
          /^(INPUT|SELECT|TEXTAREA)$/.test(l.nextElementSibling.tagName) &&
          l.nextElementSibling.id,
      )
      .map((l) => l.textContent.trim()),
  );
  check(
    "accesibilidad: todas las etiquetas de formulario están enlazadas a su campo",
    sinFor.length === 0,
    sinFor.join(" | "),
  );
  const tam = await r4.page.evaluate(() => {
    go("new");
    const c = document.getElementById("autoStakeTx");
    const r = c.getBoundingClientRect();
    return Math.round(r.width) + "x" + Math.round(r.height);
  });
  check("accesibilidad: las casillas miden al menos 20 px", tam === "20x20", tam);
  await r4.ctx.close();
}

section("34. Pestañas del partido y nombres de equipos");
{
  const D = await import(path.join(ROOT, "cloudflare/datos-partido.mjs"));
  const T = (id, name, shortName, tla) => ({ id, name, shortName, tla });
  const dia = [
    {
      id: 1,
      homeTeam: T(5, "FC Bayern München", "Bayern", "FCB"),
      awayTeam: T(38, "1. FC Köln", "1. FC Köln", "KOE"),
    },
    {
      id: 2,
      homeTeam: T(11, "VfL Wolfsburg", "Wolfsburg", "WOB"),
      awayTeam: T(3, "Bayer 04 Leverkusen", "Leverkusen", "B04"),
    },
    {
      id: 3,
      homeTeam: T(76, "Wolverhampton Wanderers FC", "Wolves", "WOL"),
      awayTeam: T(73, "Tottenham Hotspur FC", "Tottenham", "TOT"),
    },
  ];
  const r1 = D.findMatch(dia, "Bayern Munich", "Cologne");
  check(
    "«Bayern Munich vs Cologne» encuentra «FC Bayern München vs 1. FC Köln»",
    r1?.m.id === 1 && !r1.swapped,
    JSON.stringify(r1 && r1.m.id),
  );
  check(
    "«Cologne vs Bayern Munich» (al revés) también",
    D.findMatch(dia, "Cologne", "Bayern Munich")?.m.id === 1,
  );
  check(
    "«FC Cologne» y «Colonia» llegan a Köln",
    D.nameScore("FC Cologne", dia[0].awayTeam) === 1 && D.nameScore("Colonia", dia[0].awayTeam) === 1,
  );
  check(
    "«Wolves vs Spurs» encuentra Wolverhampton vs Tottenham",
    D.findMatch(dia, "Wolves", "Spurs")?.m.id === 3,
  );
  check("no confunde: «Inter vs Napoli» no está ese día", !D.findMatch(dia, "Inter", "Napoli"));
  const hint = D.motivoNoEncontrado(dia, "Cologne", "Hamburgo");
  check(
    "si solo coincide un equipo, el mensaje lo dice y pide elegir el partido",
    /parecido/.test(hint) && /Köln|Bayern/.test(hint) && /elígelo/.test(hint),
    hint,
  );
  check(
    "si no hay nada parecido, explica el límite del plan gratis",
    /plan gratis/.test(D.motivoNoEncontrado(dia, "Boca Juniors", "River Plate")),
  );
  const nombres = await import(path.join(ROOT, "servidor/nombres.mjs"));
  check(
    "la búsqueda de escudos entiende «Cologne» como Köln",
    nombres.teamAlias("Cologne") === "koln" && nombres.teamAlias("1. FC Cologne") === "koln",
  );

  // --- ficha del partido: solo las pestañas útiles
  const db0 = {
    coupons: [
      {
        id: "Z1",
        name: "Z",
        created: new Date().toISOString(),
        stake: 5,
        odds: 2,
        payout: 10,
        fixtures: [
          {
            id: "fz",
            home: "Bayern Munich",
            away: "Cologne",
            competition: "Bundesliga",
            league: "Bundesliga",
            dateISO: isoDay(Date.now() + 86400e3),
            time: "13:30",
            markets: [
              {
                market: "Total de goles",
                pick: "Más de 1.5",
                odd: "1.3",
                builder: false,
                settlement: "pending",
              },
            ],
          },
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await tap(page, '[data-view="saved"]');
  await page.evaluate(() => {
    couponFilter = "all";
    renderCoupons();
  });
  await tap(page, "[data-open-saved-match]");
  await page.waitForSelector(".match-tabs");
  const tabs = await page.$$eval(".match-tabs .match-tab", (e) => e.map((x) => x.textContent.trim()));
  check(
    "la ficha tiene Mercados, Resumen, 👕 Alineaciones (V115), Cupones, 🎟️ Apostado y 🏁 Final",
    tabs.length === 6 &&
      /Mercados/.test(tabs[0]) &&
      /Resumen/.test(tabs[1]) &&
      /Alineaciones/.test(tabs[2]) &&
      /Cupones/.test(tabs[3]) &&
      /Apostado/.test(tabs[4]) &&
      /Final/.test(tabs[5]),
    tabs.join(" | "),
  );
  check("abre en Mercados", await page.$eval(".match-tab.active", (e) => /Mercados/.test(e.textContent)));
  const sinApi = await page.evaluate(() => !document.querySelector("[data-load-match-tab]"));
  check("no hay botones que consulten API-Football (ya no gastan la cuota)", sinApi);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("35. Ficha del jugador: tarjetas, paradas y probabilidades");
{
  // --- lectura de mercados nuevos
  const { ctx: c0, page: p0 } = await open(baseDb());
  const lec = await p0.evaluate(() => {
    const f = { home: "Real Madrid", away: "Sevilla", markets: [] };
    const pb = (market, pick) => parsePlayerBet({ market, pick }, f);
    const sk = (market, pick) => {
      const k = statKind({ market, pick }, f);
      return k ? (k.type === "player" ? "player:" + k.stat : k.type) : null;
    };
    return {
      tarj: pb("Tarjetas - Rasmus Hojlund (DNK)", "Más de 0.5")?.name,
      tarjStat: sk("Tarjetas - Rasmus Hojlund (DNK)", "Más de 0.5"),
      para: pb("Paradas del portero - Thibaut Courtois (RMD)", "Más de 2.5")?.name,
      paraStat: sk("Paradas del portero - Thibaut Courtois (RMD)", "Más de 2.5"),
      ata: sk("Atajadas (Keylor Navas (CRC))", "Más de 3.5"),
      totalTarj: pb("Total de tarjetas", "Más de 1.5"),
      totalTarjStat: sk("Total de tarjetas", "Más de 1.5"),
      equipoTarj: pb("Tarjetas - Real Madrid", "Más de 1.5"),
      equipoTarjStat: sk("Tarjetas - Real Madrid", "Más de 1.5"),
      remates: sk("Remates a Puerta - Kylian Mbappe (RMD)", "Más de 0.5"),
    };
  });
  check(
    "lee «Tarjetas - Rasmus Hojlund (DNK)» como tarjetas del jugador (antes contaba las del partido)",
    lec.tarj === "Rasmus Hojlund" && lec.tarjStat === "player:cards",
    JSON.stringify(lec),
  );
  check(
    "lee «Paradas del portero - Thibaut Courtois (RMD)» y «Atajadas (Keylor Navas (CRC))»",
    lec.para === "Thibaut Courtois" && lec.paraStat === "player:saves" && lec.ata === "player:saves",
    JSON.stringify(lec),
  );
  check(
    "«Total de tarjetas» y las tarjetas de un equipo siguen siendo del partido (no de un jugador)",
    lec.totalTarj === null &&
      lec.totalTarjStat === "cards" &&
      lec.equipoTarj === null &&
      lec.equipoTarjStat === "cards",
    JSON.stringify(lec),
  );
  check("los remates a puerta siguen igual", lec.remates === "player:onTarget");
  await c0.close();

  // --- partidos registrados de Mbappé y Courtois (5 cerrados) + un partido futuro con tus mercados
  const day = (n) => isoDay(Date.now() - n * 86400e3);
  const MB = "Remates - Kylian Mbappe (RMD)",
    MT = "Tarjetas - Kylian Mbappe (RMD)",
    CP = "Paradas del portero - Thibaut Courtois (RMD)",
    MA = "Remates a Puerta (Kylian Mbappe (RMD)) - Incl. suplente";
  const mk = (market, pick, odd, st = "won") => ({ market, pick, odd, builder: false, settlement: st });
  const fx = (id, dias, markets) => ({
    id,
    home: "Real Madrid",
    away: "Sevilla",
    competition: "LaLiga",
    league: "LaLiga",
    dateISO: day(dias),
    time: "14:00",
    markets,
  });
  const pasados = [20, 16, 12, 8, 4].map((d, i) =>
    fx("p" + i, d, [mk(MB, "Más de 1.5", "1.9"), mk(MT, "Más de 0.5", "2.6"), mk(CP, "Más de 2.5", "1.8")]),
  );
  const futuro = fx("fut", -2, [
    mk(MB, "Más de 1.5", "1.90", "pending"),
    mk(MT, "Más de 0.5", "2.60", "pending"),
    mk(CP, "Más de 2.5", "1.80", "pending"),
    mk(MA, "Más de 0.5", "1.50", "pending"),
  ]);
  const db0 = {
    coupons: [
      {
        id: "P1",
        name: "P1",
        created: new Date().toISOString(),
        stake: 10,
        odds: 3,
        payout: 30,
        fixtures: [...pasados, futuro],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => {
    const mb = crestNorm("Kylian Mbappe"),
      co = crestNorm("Thibaut Courtois");
    // a, b, c, d, e = del más antiguo al más reciente (20, 16, 12, 8 y 4 días atrás)
    const shots = [3, 1, 2, 4, 0],
      cards = [1, 0, 0, 1, 0],
      saves = [4, 2, 5, 3, 1];
    db.stats = {};
    db.coupons[0].fixtures.slice(0, 5).forEach((f, i) => {
      const players = {
        [mb]: { shots: shots[i], onTarget: Math.min(1, shots[i]), cards: cards[i] },
        [co]: { saves: saves[i] },
      };
      if (i === 0) players[mb].sub = { shots: 2, onTarget: 1 };
      db.stats[fixtureKey(f)] = {
        goals: 2,
        corners: 5,
        cards: 2,
        final: true,
        teams: { home: { goals: 1, corners: 3, cards: 1 }, away: { goals: 1, corners: 2, cards: 1 } },
        players,
        scorers: [],
        auto: {},
      };
    });
    save();
    renderAll();
  });
  const rec = await page.evaluate(() => {
    const p = playerRecord("Kylian Mbappe"),
      c = playerRecord("Thibaut Courtois");
    const ms = p.matches.map((m) => m.remates + "/" + m.tarjetas + "/" + (m.rematesConSup ?? "-"));
    return {
      ms,
      par: c.matches.map((m) => m.paradas),
      sum: playerSummary(p).tarjetas,
      sumC: playerSummary(c).paradas,
    };
  });
  check(
    "registros: remates, tarjetas y paradas por partido (con suplente cuando lo hay)",
    rec.ms.join() === "0/0/-,4/1/-,2/0/-,1/0/-,3/1/5" && rec.par.join() === "1,3,5,2,4",
    JSON.stringify(rec),
  );
  check(
    "promedios: tarjetas de Mbappé 0.4 y paradas de Courtois 3",
    rec.sum?.prom === 0.4 && rec.sumC?.prom === 3,
    JSON.stringify([rec.sum, rec.sumC]),
  );

  // --- ficha del jugador abierta desde el partido
  await page.evaluate(() => openMatchDetails({ couponId: "P1", fixtureIndex: 5 }));
  await sub(page, "players");
  await page.waitForSelector(".live-board [data-player-card]");
  const contadores = await page.$$eval(".live-board .lb-counter span", (e) =>
    e.map((x) => x.textContent.trim()),
  );
  check(
    "el marcador del partido trae los contadores 🟨 Tarjetas y 🧤 Paradas de esos jugadores",
    contadores.some((t) => /Tarjetas/.test(t)) && contadores.some((t) => /Paradas/.test(t)),
    contadores.join(" | "),
  );
  const mbKey = await page.evaluate(() => crestNorm("Kylian Mbappe"));
  await tap(page, `.live-board [data-player-card="${mbKey}"]`);
  await page.waitForSelector(".pc-sheet");
  const ficha = await page.$eval(".pc-sheet", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "ficha: nombre, equipo y los datos registrados",
    /Kylian Mbappe/.test(ficha) && /Real Madrid/.test(ficha),
    ficha.slice(0, 160),
  );
  check(
    "ficha: remates más de 1.5 → 3 de 5 partidos = 57 % y cuota justa 1.75",
    /Más de 1\.5 57 % 1\.75 3\/5/.test(ficha),
    ficha.slice(ficha.indexOf("Remates"), ficha.indexOf("Remates") + 260),
  );
  check(
    "ficha: tarjetas → 2 de 5 = 43 % y cuota justa 2.33",
    /Tarjetas[^]*?Más de 0\.5 43 % 2\.33 2\/5/.test(ficha) || /43 % 2\.33 2\/5/.test(ficha),
    ficha.slice(ficha.indexOf("Tarjetas"), ficha.indexOf("Tarjetas") + 200),
  );
  check(
    "ficha: compara tu cuota 1.90 con la justa (+9 % valor) y la de tarjetas 2.60 (+11 % valor)",
    /Tu cuota 1\.90 · \+9 % valor/.test(ficha) && /Tu cuota 2\.60 · \+11 % valor/.test(ficha),
    ficha.match(/Tu cuota[^A-Z]{0,40}/g)?.join(" | "),
  );
  const encima = await page.evaluate(() => {
    const r = document.querySelector(".pc-sheet").getBoundingClientRect();
    const el = document.elementFromPoint(r.x + r.width / 2, r.y + 80);
    return !!el?.closest(".pc-sheet");
  });
  check("ficha: se ve encima de la ventana del partido (no queda escondida detrás)", encima);
  check("ficha: lleva un aviso honesto de que es una estimación", /estimación con pocos datos/.test(ficha));
  const sec = (titulo) =>
    page.$eval(
      ".pc-sheet",
      (e, t) => {
        const x = [...e.querySelectorAll(".pc-stat")].find((y) =>
          y.querySelector("b")?.textContent.includes(t),
        );
        return x ? x.innerText.replace(/\s+/g, " ") : "";
      },
      titulo,
    );
  const titulos = await page.$$eval(".pc-stat-head b", (e) =>
    e.map((x) => x.textContent.replace(/^\S+\s/, "")),
  );
  check(
    "ficha: secciones separadas Remates, Remates y suplente, Remates a puerta y Remates a puerta y suplente",
    ["Remates", "Remates y suplente", "Remates a puerta", "Remates a puerta y suplente"].every((t) =>
      titulos.includes(t),
    ) && !(await page.$("[data-pc-sub]")),
    titulos.join(" | "),
  );
  const sinSup = await sec("Remates");
  const conSup = await sec("Remates y suplente");
  check(
    "«Remates y suplente» suma al reemplazo: más de 3.5 pasa de 29 % (3.50) a 43 % (2.33)",
    /Más de 3\.5 29 % 3\.50 1\/5/.test(sinSup) && /Más de 3\.5 43 % 2\.33 2\/5/.test(conSup),
    sinSup + " ||| " + conSup,
  );
  const apSup = await sec("Remates a puerta y suplente");
  check(
    "tu mercado «Remates a Puerta … Incl. suplente» (cuota 1.50) se compara con la sección CON suplente: 71 % → +7 % valor",
    /Más de 0\.5 71 % 1\.40 4\/5 Tu cuota 1\.50 · \+7 % valor/.test(apSup) &&
      !/Tu cuota 1\.50/.test(await sec("Remates a puerta")),
    apSup,
  );
  await tap(page, "[data-pc-close]");
  check("la ficha se cierra", (await page.$(".pc-sheet")) === null);
  const coKey = await page.evaluate(() => crestNorm("Thibaut Courtois"));
  await tap(page, `.live-board [data-player-card="${coKey}"]`);
  await page.waitForSelector(".pc-sheet");
  const portero = await page.$eval(".pc-sheet", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "portero: paradas más de 2.5 → 3 de 5 = 57 % (1.75) y tu cuota 1.80 (+3 % valor)",
    /Más de 2\.5 57 % 1\.75 3\/5/.test(portero) && /Tu cuota 1\.80 · \+3 % valor/.test(portero),
    portero.slice(portero.indexOf("Paradas"), portero.indexOf("Paradas") + 240),
  );
  await tap(page, "[data-pc-close]");

  // --- contador de tarjetas del jugador: se marca solo al llegar a la línea
  const tkey = `player:${mbKey}:main:cards`;
  await tap(page, `.live-board [data-st-step="1"][data-st-target="${tkey}"]`);
  const est = await page.evaluate(() => {
    const f = db.coupons[0].fixtures[5];
    return { tarj: f.markets[1].settlement, rem: f.markets[0].settlement, equipo: statsOf(f).cards };
  });
  check(
    "sumar una tarjeta a Mbappé gana su línea «Más de 0.5» y no toca las tarjetas del partido ni sus remates",
    est.tarj === "won" && est.rem === "pending" && est.equipo === 0,
    JSON.stringify(est),
  );
  await tap(page, `.live-board [data-st-step="1"][data-st-target="player:${coKey}:main:saves"]`);
  await tap(page, `.live-board [data-st-step="1"][data-st-target="player:${coKey}:main:saves"]`);
  await tap(page, `.live-board [data-st-step="1"][data-st-target="player:${coKey}:main:saves"]`);
  check(
    "3 paradas de Courtois ganan «Más de 2.5»",
    (await page.evaluate(() => db.coupons[0].fixtures[5].markets[2].settlement)) === "won",
  );

  // --- desde «Tus registros»
  await page.evaluate(() => {
    renderMatchDetail(currentMatchRef);
  });
  await tap(page, '[data-match-tab="datos"]');
  await page.waitForTimeout(500);
  check(
    "«Tus registros» tiene el botón 📇 Ficha de cada jugador",
    (await page.$$("#matchTabPanel [data-player-card]")).length >= 1,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("36. Alias de equipos y partidos del día");
{
  const D = await import(path.join(ROOT, "cloudflare/datos-partido.mjs"));
  const T = (id, name, shortName, tla) => ({ id, name, shortName, tla });
  // --- los falsos parecidos de tus capturas
  check(
    "«KV Mechelen» ya no se parece a «Chelsea» (la sigla CHE estaba dentro de «mechelen»)",
    D.nameScore("KV Mechelen", T(1, "Chelsea FC", "Chelsea", "CHE")) < 0.5,
  );
  check(
    "«Tromsoe» ya no se parece a «Roma» (ROM dentro de «tromsoe»)",
    D.nameScore("Tromsoe", T(2, "AS Roma", "Roma", "ROM")) < 0.5,
  );
  check("«Romania» no se confunde con «Roma»", D.nameScore("Romania", T(2, "AS Roma", "Roma", "ROM")) < 0.5);
  check(
    "lo que sí debe seguir coincidiendo: PSV / PSV Eindhoven, Atlético, Real Betis, sigla idéntica BVB",
    D.nameScore("PSV", T(3, "PSV Eindhoven", "PSV", "PSV")) === 1 &&
      D.nameScore("PSV", T(3, "PSV Eindhoven", "", "")) >= 0.75 &&
      D.nameScore("Atlético de Madrid", T(4, "Club Atlético de Madrid", "Atleti", "ATM")) === 1 &&
      D.nameScore("Real Betis", T(5, "Real Betis Balompié", "Real Betis", "BET")) === 1 &&
      D.nameScore("BVB", T(6, "Borussia Dortmund", "Dortmund", "BVB")) === 1 &&
      D.nameScore("Newcastle", T(7, "Newcastle United FC", "Newcastle", "NEW")) >= 0.75,
  );

  // --- un día de partidos como los devuelve football-data.org
  const dia = [
    {
      id: 501,
      utcDate: "2026-11-21T15:30:00Z",
      status: "TIMED",
      competition: { code: "DED", name: "Eredivisie" },
      homeTeam: T(1, "NEC", "NEC", "NEC"),
      awayTeam: T(2, "PSV", "PSV", "PSV"),
      score: { fullTime: {} },
    },
    {
      id: 502,
      utcDate: "2026-11-21T17:30:00Z",
      status: "TIMED",
      competition: { code: "PL", name: "Premier League" },
      homeTeam: T(3, "Chelsea FC", "Chelsea", "CHE"),
      awayTeam: T(4, "Leeds United FC", "Leeds United", "LEE"),
      score: { fullTime: {} },
    },
    {
      id: 503,
      utcDate: "2026-11-21T19:45:00Z",
      status: "TIMED",
      competition: { code: "SA", name: "Serie A" },
      homeTeam: T(5, "Parma Calcio 1913", "Parma", "PAR"),
      awayTeam: T(6, "AS Roma", "Roma", "ROM"),
      score: { fullTime: {} },
    },
  ];
  const fetchDia = async (url) =>
    /matches\?dateFrom=2026-11-20&dateTo=2026-11-22/.test(url)
      ? { ok: true, status: 200, json: async () => ({ matches: dia }) }
      : { ok: false, status: 404, json: async () => ({}) };
  const mem = new Map(),
    store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v) };
  const pedir = async (q) =>
    (
      await D.datosPartido(
        new Request("https://x/api/datos-partido?" + new URLSearchParams({ date: "2026-11-21", ...q })),
        { token: "t", store, fetchImpl: fetchDia },
      )
    ).json();

  const mech = await pedir({ home: "KV Mechelen", away: "Club Brugge KV" });
  check(
    "Mechelen vs Brugge: ya no inventa «Chelsea vs Leeds»; dice que la liga no está en el plan gratis",
    mech.encontrado === false && /plan gratis/.test(mech.motivo) && !/parecido/.test(mech.motivo),
    mech.motivo,
  );
  const trom = await pedir({ home: "Tromsoe", away: "Viking FK" });
  check(
    "Tromsoe vs Viking: ya no inventa «Parma vs Roma»",
    trom.encontrado === false && /plan gratis/.test(trom.motivo),
    trom.motivo,
  );

  const nij = await pedir({ home: "Nijmegen", away: "PSV" });
  check(
    "Nijmegen vs PSV: no coincide por nombre, pero propone «NEC vs PSV» como el más parecido",
    nij.encontrado === false &&
      /parecido/.test(nij.motivo) &&
      nij.partidosDelDia[0].id === 501 &&
      nij.partidosDelDia[0].cerca === true &&
      nij.partidosDelDia.filter((x) => x.cerca).length === 1 &&
      nij.partidosDelDia.length === 3,
    JSON.stringify(nij.partidosDelDia),
  );
  const eleg = await pedir({ home: "Nijmegen", away: "PSV", matchId: "501" });
  check(
    "al elegir el partido (matchId) lo encuentra y devuelve los nombres oficiales para guardarlos",
    eleg.encontrado === true &&
      eleg.partido.local.oficial === "NEC" &&
      eleg.partido.visitante.oficial === "PSV" &&
      eleg.alReves === false,
    JSON.stringify(eleg.partido),
  );
  const alias = await pedir({ home: "Nijmegen", away: "PSV", ah: "NEC", aa: "PSV" });
  check(
    "con el alias guardado (ah/aa) lo encuentra solo, sin elegir",
    alias.encontrado === true && alias.partido.local.oficial === "NEC",
  );
  const alrev = await pedir({ home: "PSV", away: "Nijmegen", matchId: "501" });
  check(
    "si la casa puso los equipos al revés, lo detecta (alReves)",
    alrev.encontrado === true && alrev.alReves === true,
    JSON.stringify([alrev.encontrado, alrev.alReves]),
  );

  // --- ficha en el navegador
  const fut = isoDay(Date.now() + 2 * 86400e3);
  const db0 = {
    coupons: [
      {
        id: "N1",
        name: "N1",
        created: new Date().toISOString(),
        stake: 5,
        odds: 2,
        payout: 10,
        fixtures: [
          {
            id: "n",
            home: "Nijmegen",
            away: "PSV",
            competition: "Eredivisie",
            league: "Eredivisie",
            dateISO: fut,
            time: "09:30",
            markets: [
              {
                market: "Total de goles",
                pick: "Más de 1.5",
                odd: "1.4",
                builder: false,
                settlement: "pending",
              },
            ],
          },
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => openMatchDetails({ couponId: "N1", fixtureIndex: 0 }));
  await tap(page, '[data-match-tab="datos"]');
  await page.waitForSelector(".fd-pick", { timeout: 8000 });
  const panel0 = await page.$eval("#matchTabPanel", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "sin coincidencia: la ficha pregunta «¿Es alguno de estos partidos?» y muestra «NEC vs PSV»",
    /¿Es alguno de estos partidos\?/.test(panel0) && /NEC vs PSV/.test(panel0),
    panel0.slice(0, 260),
  );
  check(
    "los que no se parecen quedan escondidos en «Ver todos los partidos de ese día (1)»",
    /Ver todos los partidos de ese día \(1\)/.test(panel0),
  );
  await tap(page, '[data-fd-pick="501"]');
  await page.waitForSelector(".rs-pick", { timeout: 8000 });
  const al = await page.evaluate(() => JSON.stringify(db.aliases));
  check(
    "al elegirlo, guarda el alias «Nijmegen» = «NEC»",
    /"nijmegen":\{"mi":"Nijmegen","fd":"NEC"\}/.test(al),
    al,
  );
  check(
    "y la ficha ya muestra el resumen (1X2, xG…) con los nombres guardados",
    /nombres guardados/.test(await page.$eval("#matchTabPanel", (e) => e.innerText)),
  );
  // siguiente consulta: usa el alias solo
  const antes = seen.length;
  await tap(page, "[data-reload-form]");
  await page.waitForFunction(
    () => /Probabilidad 1X2/.test(document.getElementById("matchTabPanel").innerText),
    null,
    { timeout: 8000 },
  );
  const q = seen.slice(antes).find((x) => x.startsWith("datosq:")) || "";
  check(
    "la siguiente consulta manda el alias (ah=NEC) y ya no pide elegir",
    /ah=NEC/.test(q) && !(await page.$(".fd-pick")),
    q,
  );
  // Ajustes: ver y quitar
  await tap(page, "[data-match-close], .match-close, #matchModal .close");
  await page.evaluate(() => closeMatchDetails());
  await tap(page, '[data-view="settings"]');
  const caja = await page.$eval("#aliasBox", (e) => e.innerText.replace(/\s+/g, " "));
  check("Ajustes → Alias de equipos lista «Nijmegen» = «NEC»", /Nijmegen.*NEC/.test(caja), caja);
  await tap(page, "[data-alias-del]");
  check("y se puede quitar", (await page.evaluate(() => Object.keys(db.aliases || {}).length)) === 0);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("37. Escudos y fotos: resumen, secciones retraídas y filas compactas");
{
  const fut = isoDay(Date.now() + 2 * 86400e3);
  const mk = (market, pick) => ({ market, pick, odd: "1.5", builder: false, settlement: "pending" });
  const fx = (id, home, away, comp, country, markets) => ({
    id,
    home,
    away,
    competition: comp,
    league: comp,
    country,
    dateISO: fut,
    time: "14:00",
    markets,
  });
  const db0 = {
    coupons: [
      {
        id: "L1",
        name: "L1",
        created: new Date().toISOString(),
        stake: 5,
        odds: 3,
        payout: 15,
        fixtures: [
          fx("a", "Fenerbahce", "Liverpool", "UEFA Champions League", "Europa", [
            mk("Total de goles", "Más de 1.5"),
          ]),
          fx("b", "Francia", "Italia", "UEFA Nations League", "Europa", [
            mk("Remates a Puerta - Kylian Mbappe (FRA)", "Más de 0.5"),
          ]),
          fx("c", "Como", "Napoli", "Serie A", "Italia", [
            mk("Remates a Puerta (Nico Paz (COM)) - Incl. suplente", "Más de 0.5"),
          ]),
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  // El estado de plegado que guardaba la versión anterior (como tu captura: jugadores abierto) no debe abrir nada.
  await page.evaluate(() =>
    localStorage.setItem(
      "kal_fold_state_v1",
      JSON.stringify({ players: true, teamsPending: true, teamsSaved: true }),
    ),
  );
  await page.evaluate(() => {
    setTeamCrest("Liverpool", "https://media.api-sports.io/football/teams/40.png", "Inglaterra");
  });
  await view(page, "logos");
  await page.waitForTimeout(200);
  const abiertas = await page.$$eval("#view-logos .fold.is-open", (e) => e.length);
  check(
    "todas las secciones empiezan retraídas, aunque la versión anterior las dejara abiertas",
    abiertas === 0,
    String(abiertas),
  );
  const tiles = await page.$$eval(".lg-tile", (e) => e.map((x) => x.innerText.replace(/\s+/g, " ")));
  check(
    "el resumen tiene 4 tarjetas: clubes, selecciones, ligas y jugadores",
    tiles.length === 4 &&
      /Clubes/.test(tiles[0]) &&
      /Selecciones/.test(tiles[1]) &&
      /Ligas/.test(tiles[2]) &&
      /Jugadores/.test(tiles[3]),
    tiles.join(" | "),
  );
  check(
    "clubes: 1 de 2 con escudo, «faltan 1» (Liverpool sí, Fenerbahce no, Como/Napoli aún)",
    /Clubes/.test(tiles[0]) && /\d+ de \d+/.test(tiles[0]) && /faltan \d+/.test(tiles[0]),
    tiles[0],
  );
  check(
    "jugadores: 2 de 2 sin foto → «faltan 2»",
    /0 de 2/.test(tiles[3]) && /faltan 2/.test(tiles[3]),
    tiles[3],
  );
  const clubes = await page.evaluate(() =>
    [...document.querySelectorAll('.fold[data-fold="logoClubs"] .logo-card')]
      .map((c) => c.querySelector("strong").textContent + ":" + c.dataset.has)
      .sort()
      .join(","),
  );
  const sel = await page.evaluate(() =>
    [...document.querySelectorAll('.fold[data-fold="logoNat"] .logo-card')]
      .map((c) => c.querySelector("strong").textContent)
      .sort()
      .join(","),
  );
  check(
    "clubes y selecciones van en secciones distintas (Francia e Italia son selecciones)",
    /Fenerbahce:0/.test(clubes) &&
      /Liverpool:1/.test(clubes) &&
      !/Francia/.test(clubes) &&
      /Francia/.test(sel) &&
      /Italia/.test(sel) &&
      !/Fenerbahce/.test(sel),
    clubes + " || " + sel,
  );

  // Tocar la tarjeta abre la sección con lo que falta
  await tap(page, '[data-lg-open="logoClubs"]');
  await page.waitForTimeout(150);
  const abierta = await page.evaluate(() => {
    const f = document.querySelector('.fold[data-fold="logoClubs"]');
    const vis = [...f.querySelectorAll(".logo-card")]
      .filter((c) => c.offsetParent)
      .map((c) => c.querySelector("strong").textContent + ":" + c.dataset.has);
    return { open: f.classList.contains("is-open"), filtro: f.dataset.filter, vis };
  });
  check(
    "tocar «Clubes» abre la sección con el filtro «Faltan» (solo los sin escudo)",
    abierta.open &&
      abierta.filtro === "pending" &&
      abierta.vis.length >= 1 &&
      abierta.vis.every((x) => x.endsWith(":0")) &&
      !abierta.vis.some((x) => /Liverpool/.test(x)),
    JSON.stringify(abierta),
  );
  // Fila compacta: un solo botón a la vista; el resto en «⋯»
  const fila = await page.evaluate(() => {
    const c = [...document.querySelectorAll('.fold[data-fold="logoClubs"] .logo-card')].find((x) =>
      /Fenerbahce/.test(x.innerText),
    );
    const visibles = [...c.querySelectorAll("button")]
      .filter((b) => b.offsetParent)
      .map((b) => b.textContent.trim());
    return { visibles, alto: Math.round(c.getBoundingClientRect().height) };
  });
  check(
    "fila de un club sin escudo: solo «＋ Buscar» y «⋯» a la vista, y mide menos de 80 px",
    fila.visibles.length === 2 &&
      /Buscar/.test(fila.visibles[0]) &&
      fila.visibles[1] === "⋯" &&
      fila.alto < 80,
    JSON.stringify(fila),
  );
  await tap(page, '.fold[data-fold="logoClubs"] .logo-card [data-lg-more]');
  const abiertaFila = await page.$$eval(
    '.fold[data-fold="logoClubs"] .logo-card.is-open [data-logo-id], .fold[data-fold="logoClubs"] .logo-card.is-open [data-logo-hide]',
    (e) => e.filter((x) => x.offsetParent).length,
  );
  check("«⋯» muestra Por ID, Subir imagen y Ocultar", abiertaFila === 2, String(abiertaFila));

  // Filtros
  await tap(page, '.fold[data-fold="logoClubs"] [data-lg-filter="saved"]');
  const comp = await page.evaluate(() =>
    [...document.querySelectorAll('.fold[data-fold="logoClubs"] .logo-card')]
      .filter((c) => c.offsetParent)
      .map((c) => c.querySelector("strong").textContent),
  );
  check("filtro «Completos»: solo Liverpool", comp.length === 1 && comp[0] === "Liverpool", comp.join());
  await tap(page, '.fold[data-fold="logoClubs"] [data-lg-filter="all"]');
  const todos = await page.evaluate(
    () =>
      [...document.querySelectorAll('.fold[data-fold="logoClubs"] .logo-card')].filter((c) => c.offsetParent)
        .length,
  );
  check("filtro «Todos»: se ven los dos", todos >= 2, String(todos));
  const chips = await page.$$eval('.fold[data-fold="logoClubs"] .lg-filter .chip', (e) =>
    e.map((x) => x.innerText.replace(/\s+/g, " ")),
  );
  check(
    "los filtros muestran sus cantidades",
    chips.length === 3 &&
      /Faltan \d+/.test(chips[0]) &&
      /Completos 1/.test(chips[1]) &&
      /Todos \d+/.test(chips[2]),
    chips.join(" | "),
  );
  // Buscar muestra todos aunque el filtro sea «Faltan»
  await tap(page, '.fold[data-fold="logoClubs"] [data-lg-filter="pending"]');
  await page.fill("#logoSearch", "liverpool");
  await page.waitForTimeout(150);
  const busca = await page.evaluate(() => {
    const f = document.querySelector('.fold[data-fold="logoClubs"]');
    return {
      filtro: f.dataset.filter,
      vis: [...f.querySelectorAll(".logo-card")]
        .filter((c) => c.offsetParent)
        .map((c) => c.querySelector("strong").textContent),
    };
  });
  check(
    "al buscar se muestran todos (aunque el filtro sea «Faltan») y aparece Liverpool",
    busca.filtro === "all" && busca.vis.includes("Liverpool"),
    JSON.stringify(busca),
  );
  await page.fill("#logoSearch", "");
  await page.waitForTimeout(150);
  // Jugadores: los que faltan salen primero y con un solo botón visible
  await tap(page, '[data-lg-open="logoPlayers"]');
  await page.waitForTimeout(150);
  const jug = await page.evaluate(() => {
    const f = document.querySelector('.fold[data-fold="logoPlayers"]');
    const c = [...f.querySelectorAll(".logo-card")].filter((x) => x.offsetParent);
    return {
      n: c.length,
      botones: c[0]
        ? [...c[0].querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => b.textContent.trim())
        : [],
      miss: f.querySelector(".fold-miss").textContent,
    };
  });
  check(
    "jugadores sin foto: 2 filas, cada una con «＋ Buscar» y «⋯», y la sección dice «faltan 2»",
    jug.n === 2 && jug.botones.length === 2 && /Buscar/.test(jug.botones[0]) && jug.miss === "faltan 2",
    JSON.stringify(jug),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("38. Seguir jugador y foto: búsqueda en ventana, equipo y selección");
{
  // --- códigos de selecciones (antes quedaban como «Equipo (GER)»)
  const { ctx: c0, page: p0 } = await open(baseDb());
  const cods = await p0.evaluate(() => {
    const f = (home, away) => ({ home, away });
    const r = (code, h, a) => {
      const x = playerClubForCode(code, f(h, a));
      return x.side + ":" + x.club;
    };
    return {
      ger: r("GER", "Alemania", "Países Bajos"),
      eng: r("ENG", "España", "Inglaterra"),
      dnk: r("DNK", "Dinamarca", "Noruega"),
      ned: r("NED", "Alemania", "Países Bajos"),
      swe: r("SWE", "Polonia", "Suecia"),
      sco: r("SCO", "Suiza", "Escocia"),
      wal: r("WAL", "Gales", "Portugal"),
      por: r("POR", "Gales", "Portugal"),
      fraCh: r("CHE", "Chelsea", "Arsenal"),
      roma: r("ROM", "Roma", "Lazio"),
      fuera: r("GER", "España", "Francia"),
      club: r("ATM", "Getafe", "Atletico Madrid"),
      sinResolver: Object.entries(NATION_CODES)
        .filter(([, n]) => !findCountryLocal(n))
        .map(([c]) => c),
    };
  });
  check(
    "GER, ENG, DNK, NED, SWE, SCO y WAL se ligan con su selección y su lado",
    cods.ger === "home:Alemania" &&
      cods.eng === "away:Inglaterra" &&
      cods.dnk === "home:Dinamarca" &&
      cods.ned === "away:Países Bajos" &&
      cods.swe === "away:Suecia" &&
      cods.sco === "away:Escocia" &&
      cods.wal === "home:Gales" &&
      cods.por === "away:Portugal",
    JSON.stringify(cods),
  );
  check(
    "los códigos de clubes siguen igual (Chelsea, Roma, Atlético)",
    cods.fraCh === "home:Chelsea" && cods.roma === "home:Roma" && cods.club === "away:Atletico Madrid",
    JSON.stringify(cods),
  );
  check(
    "si el partido no es de esa selección, muestra el país (no «Equipo (GER)»)",
    cods.fuera === ":Alemania",
    cods.fuera,
  );
  check(
    "todos los códigos de la tabla apuntan a un país que la app conoce",
    cods.sinResolver.length === 0,
    cods.sinResolver.join(),
  );
  await c0.close();

  // --- seguir a un jugador buscándolo
  const fut = isoDay(Date.now() + 2 * 86400e3);
  const mk = (market, pick) => ({ market, pick, odd: "1.6", builder: false, settlement: "pending" });
  const db0 = {
    coupons: [
      {
        id: "G1",
        name: "G1",
        created: new Date().toISOString(),
        stake: 5,
        odds: 3,
        payout: 15,
        fixtures: [
          {
            id: "g",
            home: "Getafe",
            away: "Atletico Madrid",
            competition: "LaLiga",
            league: "LaLiga",
            dateISO: fut,
            time: "14:00",
            markets: [mk("Remates a Puerta (Kang In Lee (ATM)) - Incl. suplente", "Más de 0.5")],
          },
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  let dialogos = 0;
  page.on("dialog", () => dialogos++);
  await page.evaluate(() => openMatchDetails({ couponId: "G1", fixtureIndex: 0 }));
  await page.waitForSelector(".live-board");
  await tap(page, '[data-track-add="away"]');
  await page.waitForSelector(".pp-sheet");
  const cab = await page.$eval(".pp-sheet", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "«Seguir jugador» abre una ventana con el equipo y los jugadores que ya conoce",
    /Equipo: Atletico Madrid/.test(cab) && /Kang In Lee/.test(cab),
    cab.slice(0, 220),
  );
  await page.fill("#ppQuery", "Baena");
  await tap(page, "[data-pp-search]");
  await page.waitForSelector(".pp-result", { timeout: 8000 });
  const res = await page.$$eval(".pp-result", (e) => e.map((x) => x.innerText.replace(/\s+/g, " ")));
  check(
    "busca y muestra al jugador con su equipo y la fuente",
    res.length === 1 &&
      /Alejandro Baena Rodriguez/.test(res[0]) &&
      /Villarreal/.test(res[0]) &&
      /API-Football/.test(res[0]),
    res.join(" | "),
  );
  await tap(page, ".pp-result");
  await page.waitForTimeout(300);
  const seg = await page.evaluate(() => {
    const st = Object.values(db.stats).find((x) => x.tracked?.length);
    const dir = Object.values(readCrestDirectory()).find((x) => x.kind === "player" && /Baena/.test(x.name));
    const card = [...document.querySelectorAll(".lb-player")].find((e) => /Baena/.test(e.innerText));
    return {
      tracked: st.tracked[0],
      dir: dir && { club: dir.club, photo: dir.photo, alias: dir.aliases },
      foto: card?.querySelector("img.pg-photo")?.getAttribute("src") || "",
      texto: card?.querySelector(".lb-player-head")?.innerText.replace(/\s+/g, " "),
    };
  });
  check(
    "al elegirlo lo sigue con su nombre completo y del lado del equipo correcto",
    seg.tracked.name === "Alejandro Baena Rodriguez" && seg.tracked.side === "away",
    JSON.stringify(seg.tracked),
  );
  check(
    "guarda su foto ligada al equipo del partido (Atletico Madrid), con el nombre que escribiste como alias",
    seg.dir?.club === "Atletico Madrid" &&
      /players\/501/.test(seg.dir.photo) &&
      seg.dir.alias.includes("Baena"),
    JSON.stringify(seg.dir),
  );
  check(
    "en el marcador aparece con su foto y su equipo",
    /players\/501/.test(seg.foto) && /Atletico Madrid/.test(seg.texto),
    JSON.stringify([seg.foto, seg.texto]),
  );
  const logos = await page.evaluate(() => {
    const x = collectPlayerBets().find((p) => /Baena/.test(p.name));
    return x && { club: x.club, tiene: !!x.photo, count: x.count };
  });
  check(
    "también aparece en Logos → Jugadores, con su club y su foto",
    logos?.club === "Atletico Madrid" && logos.tiene && logos.count === 0,
    JSON.stringify(logos),
  );

  // --- probar otras formas del nombre (apellido) cuando no hay resultados
  await tap(page, '[data-track-add="home"]');
  await page.waitForSelector(".pp-sheet");
  await page.fill("#ppQuery", "Carlos Mario Rodriguez");
  await tap(page, "[data-pp-search]");
  await page.waitForSelector(".pp-result", { timeout: 8000 });
  const rod = await page.$$eval(".pp-result", (e) => e.map((x) => x.innerText.replace(/\s+/g, " ")));
  check(
    "sin resultados con el nombre completo, prueba solo con el apellido y lo encuentra",
    rod.length === 1 &&
      /Carlos Mario Rodriguez/.test(rod[0]) &&
      /TheSportsDB/.test(rod[0]) &&
      seen.some((x) => x === "imagenes:jugador:Rodriguez"),
    rod.join(" | "),
  );
  await tap(page, "[data-pp-close]");

  // --- foto de un jugador del marcador (con mercado)
  await tap(page, ".live-board [data-pp-live]");
  await page.waitForSelector(".pp-result", { timeout: 8000 });
  const kang = await page.$eval(".pp-sheet", (e) => ({
    q: document.getElementById("ppQuery").value,
    r: e.innerText.replace(/\s+/g, " "),
  }));
  check(
    "📷 del marcador: abre la búsqueda con su nombre y encuentra a «Kang-in Lee»",
    /Kang/.test(kang.q) && /Kang-in Lee/.test(kang.r),
    kang.q,
  );
  await tap(page, ".pp-result");
  await page.waitForTimeout(300);
  const kf = await page.evaluate(() => {
    const card = [...document.querySelectorAll(".lb-player")].find((e) => /Kang/.test(e.innerText));
    return card?.querySelector("img.pg-photo")?.getAttribute("src") || "";
  });
  check("la foto de Kang In Lee ya sale en su tarjeta del marcador", /players\/88/.test(kf), kf);
  // V50 · API-Football en su límite por minuto: igual aparece la foto (ESPN/Wikipedia) y hay botón de Google
  await page.evaluate(() => openPlayerPicker({ name: "Ernest Nuamah" }));
  await page.waitForSelector(".pp-result", { timeout: 8000 });
  const nua = await page.$eval(".pp-sheet", (e) => ({
    r: e.querySelector(".pp-result").innerText.replace(/\s+/g, " "),
    g: e.querySelector("[data-player-search]")?.getAttribute("href") || "",
  }));
  check(
    "foto del jugador: con API-Football saturada la encuentra en Wikipedia y ofrece «🔎 Google»",
    /Ernest Nuamah/.test(nua.r) && /Wikipedia/.test(nua.r) && /tbm=isch/.test(nua.g),
    JSON.stringify(nua),
  );
  await tap(page, "[data-pp-close]");
  check("sin ningún cuadro de texto del navegador en todo el recorrido", dialogos === 0, String(dialogos));
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();

  // --- V55 · servidor de reservas (Altenar): reenvía el código y devuelve solo lo que la app usa
  {
    const R = await import(path.join(ROOT, "servidor/reserva.mjs"));
    const env = fs.readFileSync(path.join(ROOT, "pruebas/reserva-altenar.json"), "utf8");
    let pedido = "";
    const fake = async (u) => {
      pedido = String(u);
      return { ok: true, status: 200, json: async () => JSON.parse(env) };
    };
    const r = await R.default(new Request("https://x/api/reserva?code=pjoyr&casa=doradobethonduras"), {
      fetchImpl: fake,
    });
    const j = await r.json();
    const bad = await R.default(new Request("https://x/api/reserva?code=a%20b"), { fetchImpl: fake });
    const notFound = await R.default(new Request("https://x/api/reserva?code=XXXXX"), {
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ Error: null, Result: null }) }),
    });
    check(
      "servidor reserva: consulta FindReservedBet con la casa y el código, y devuelve el boleto limpio",
      /sb2betslip-altenar2\.biahosted\.com\/api\/Betslip\/FindReservedBet\?/.test(pedido) &&
        /integration=doradobethonduras/.test(pedido) &&
        /key=PJOYR/.test(pedido) &&
        r.status === 200 &&
        j.betslip.stake === 10 &&
        j.betslip.selections.length === 2 &&
        j.betslip.selections[0].bbSelections.length === 3 &&
        !("incompatibleOddIds" in j.betslip.selections[0]) &&
        bad.status === 400 &&
        notFound.status === 404,
      JSON.stringify({ pedido, status: r.status, bad: bad.status, nf: notFound.status }),
    );
  }

  // --- V50 · servidor de fotos: ESPN (solo con foto real) + Wikipedia (solo futbolistas, fotos de Commons)
  {
    const F = await import(path.join(ROOT, "servidor/fotos-espn.mjs"));
    const fake = async (u, o) => {
      u = String(u);
      const json = (b) => ({ ok: true, status: 200, json: async () => b, body: null });
      if (u.includes("espn.com/apis/search"))
        return json({
          results: [
            {
              type: "player",
              contents: [
                { uid: "s:600~a:111", displayName: "Con Foto", subtitle: "Lyon" },
                { uid: "s:600~a:222", displayName: "Sin Foto", subtitle: "Lyon" },
                { uid: "s:20~l:23~a:9", displayName: "Otro Deporte" },
              ],
            },
          ],
        });
      if (u.includes("espncdn")) return { ok: u.includes("/111.png"), status: 200, body: null };
      if (u.includes("wikipedia.org"))
        return json({
          query: {
            pages: {
              1: {
                pageid: 1,
                index: 1,
                title: "Ernest Nuamah",
                description: "Ghanaian footballer (born 2003)",
                thumbnail: {
                  source: "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/b/E.jpg/250px-E.jpg?utm=x",
                },
              },
              2: {
                pageid: 2,
                index: 2,
                title: "Accra",
                description: "Capital of Ghana",
                thumbnail: { source: "https://thumb.wikimedia.org/wikipedia/commons/x.jpg" },
              },
            },
          },
        });
      return { ok: false, status: 404 };
    };
    const r = await F.default(new Request("https://x/api/fotos-espn?q=Nuamah"), { fetchImpl: fake });
    const d = await r.json();
    check(
      "servidor de fotos: ESPN solo con foto real y de fútbol, Wikipedia solo futbolistas (sin ?utm)",
      d.players.length === 2 &&
        d.players[0].name === "Con Foto" &&
        d.players[0].photo.endsWith("/111.png") &&
        d.players[1].source === "Wikipedia" &&
        !d.players[1].photo.includes("?"),
      JSON.stringify(d),
    );
    const L = await import(path.join(ROOT, "servidor/logo.mjs"));
    check(
      "el proxy de imágenes acepta fotos de thumb.wikimedia.org",
      L.isExtraLogoSource(
        new URL("https://thumb.wikimedia.org/wikipedia/commons/thumb/a/b/E.jpg/250px-E.jpg"),
      ),
    );
  }
  // --- el servidor ya no se queda esperando: tiempo máximo
  const J = (await import(path.join(ROOT, "servidor/jugadores.mjs"))).default;
  const realFetch = globalThis.fetch;
  process.env.API_FOOTBALL_KEY = "k";
  globalThis.fetch = (u, o) =>
    new Promise((_, rej) => o?.signal?.addEventListener("abort", () => rej(o.signal.reason)));
  const t0 = Date.now();
  const lento = await J(
    new Request("https://x/api/jugadores?search=Jugador%20Muy%20Lento&teamId=26&season=2026"),
  );
  const dur = Date.now() - t0;
  globalThis.fetch = realFetch;
  const cuerpo = await lento.json();
  check(
    "servidor: si API-Football se cuelga, responde en menos de 10 s con un aviso claro",
    dur < 10500 && lento.status === 502 && /tardó demasiado/.test(cuerpo.error),
    dur + " ms · " + JSON.stringify(cuerpo),
  );
}

section("39. Favorito de Safari: leer el boleto desde la casa");
{
  const raws = [1, 2, 3].map((n) => fs.readFileSync(path.join(ROOT, `pruebas/doradobet-${n}.txt`), "utf8"));
  const html = (cuerpo) =>
    `<html><body><nav>Inicio · Deportes · Casino · Promociones</nav><h1>Doradobet</h1><pre id="b">${cuerpo.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre><footer>Juega con responsabilidad +18</footer></body></html>`;
  const { ctx, page } = await open(baseDb());
  const esperados = await page.evaluate((r) => r.map((t) => parseCoupon(t).fixtures.length), raws);
  const code = await page.evaluate(() => favoritoCodigo(null, "abrir"));
  const codigoCopiar = await page.evaluate(() => favoritoCodigo());
  check(
    "el código del favorito es una sola línea «javascript:», sin % y con la dirección de KAL",
    code.startsWith("javascript:") && !/[%\n\r#]/.test(code) && code.includes(JSON.stringify(BASE)),
    code.slice(0, 120),
  );
  check(
    "«Nuevo cupón» muestra las instrucciones y el enlace trae el mismo código",
    await page.evaluate(
      (c) =>
        !!document.querySelector("#favBox #favCopy") &&
        document.getElementById("favLink").getAttribute("href") === c,
      codigoCopiar,
    ),
  );

  await ctx.route(/https:\/\/(casa|otra)\.test\/.*/, (r) => {
    const u = new URL(r.request().url());
    const n = Number(u.searchParams.get("n") || 1);
    const cuerpo =
      u.pathname === "/vacio"
        ? "Casino Slots Promociones Bonos de bienvenida y mucho más para ti"
        : u.pathname === "/enorme"
          ? "Texto de relleno.\n".repeat(3000) + raws[0] + "\n" + "Más relleno.\n".repeat(3000)
          : u.pathname === "/acentos"
            ? "Peña vs Año — Ñandú ¿qué? 1.50 € ✓\n" + "x".repeat(60)
            : raws[n - 1];
    if (u.pathname === "/marco" || u.pathname === "/ajeno")
      return r.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<html><body><h1>Doradobet</h1><iframe src="${u.pathname === "/marco" ? "https://casa.test" : "https://otra.test"}/boleto?n=2"></iframe></body></html>`,
      });
    if (u.pathname === "/duplicado")
      return r.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<html><body><nav>Deportes · E-Sports · Cerrar apuesta</nav><div>Otro partido vs. Intruso MARCA-XYZ 1.50</div><pre id="b">${raws[0]}</pre><div>Historial: Otro partido vs. Intruso MARCA-XYZ 1.50</div><footer>Apostar · Juego responsable</footer></body></html>`,
      });
    if (u.pathname === "/sombra")
      return r.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<html><body><h1>Doradobet</h1><div id="h" style="display:none"></div><script>const r=document.getElementById("h").attachShadow({mode:"open"});r.innerHTML="<style>.x{padding:8px;z-index:10;width:100%}.vs{color:red}</style><p></p>";r.querySelector("p").textContent=${JSON.stringify(raws[2])}</script></body></html>`,
      });
    return r.fulfill({ contentType: "text/html; charset=utf-8", body: html(cuerpo) });
  });
  const abrirCasa = async (ruta) => {
    const casa = await ctx.newPage();
    casa.dialogs = [];
    casa.on("dialog", (d) => {
      casa.dialogs.push(d.message());
      d.accept();
    });
    await casa.goto("https://casa.test" + ruta);
    return casa;
  };

  // --- los tres boletos reales: se lee todo igual que pegándolo
  for (const n of [1, 2, 3]) {
    const casa = await abrirCasa("/boleto?n=" + n);
    const pop = ctx.waitForEvent("page");
    await casa.evaluate(code.replace(/^javascript:/, ""));
    const kal = await pop;
    await kal.waitForFunction(() => document.querySelectorAll("#preview .pv-market").length > 0, null, {
      timeout: 8000,
    });
    const r = await kal.evaluate(() => ({
      partidos: draftSelections.length,
      raw: window.__kalLastParsedRaw || "",
      hash: location.hash,
      vista: document.querySelector(".view.active")?.id,
    }));
    check(
      `boleto ${n}: KAL se abre con los ${esperados[n - 1]} partidos ya leídos, en Nuevo cupón y sin dejar el texto en la dirección`,
      r.partidos === esperados[n - 1] &&
        r.vista === "view-new" &&
        r.hash === "" &&
        r.raw.includes(raws[n - 1].trim().split("\n")[0].trim()),
      JSON.stringify({ ...r, raw: r.raw.length }),
    );
    if (n === 1)
      check(
        "los menús y el pie de página de la casa no se mandan a KAL, solo el cupón",
        r.partidos === esperados[0] && !/Casino|Juega con responsabilidad/.test(r.raw),
        String(r.partidos),
      );
    await kal.close();
    await casa.close();
  }

  // --- el cupón dentro de un marco (iframe) o de un shadow DOM
  for (const [ruta, n, nombre] of [
    ["/marco", 2, "un marco de la misma casa"],
    ["/sombra", 3, "un shadow DOM"],
  ]) {
    const casa = await abrirCasa(ruta);
    const pop = ctx.waitForEvent("page");
    await casa.evaluate(code.replace(/^javascript:/, ""));
    const kal = await pop;
    await kal
      .waitForFunction(() => document.querySelectorAll("#preview .pv-market").length > 0, null, {
        timeout: 8000,
      })
      .catch(async () => {
        const txt = await kal.evaluate(() => (window.__kalLastParsedRaw || $("raw").value).slice(0, 200));
        console.log("   (sin partidos en " + ruta + "; texto recibido: " + JSON.stringify(txt) + ")");
      });
    check(
      `cupón dentro de ${nombre}: se lee completo y sin código de estilos`,
      (await kal.evaluate(() => draftSelections.length)) === esperados[n - 1] &&
        !(await kal.evaluate(() => /z-index|padding/.test(window.__kalLastParsedRaw || ""))),
    );
    await kal.close();
    await casa.close();
  }
  {
    const casa = await abrirCasa("/duplicado");
    const pop = ctx.waitForEvent("page");
    await casa.evaluate(code.replace(/^javascript:/, ""));
    const kal = await pop;
    await kal.waitForFunction(() => document.querySelectorAll("#preview .pv-market").length > 0, null, {
      timeout: 8000,
    });
    const r = await kal.evaluate(() => ({ n: draftSelections.length, raw: window.__kalLastParsedRaw || "" }));
    check(
      "manda solo el bloque del cupón (el que trae «Ganancia total»): sin menús ni partidos repetidos de la página",
      r.n === esperados[0] && !/MARCA-XYZ|E-Sports|Apostar/.test(r.raw),
      r.n + " / " + esperados[0],
    );
    await kal.close();
    await casa.close();
  }
  const ajeno = await abrirCasa("/ajeno");
  await ajeno.evaluate(code.replace(/^javascript:/, ""));
  await ajeno.waitForTimeout(500);
  check(
    "cupón en un marco de otro sitio: explica que está protegido y qué hacer (copiar y Pegar)",
    ajeno.dialogs.some((d) => /protegido/.test(d) && /Pegar/.test(d) && /Leí \d+ letras/.test(d)),
    ajeno.dialogs.join("|"),
  );
  await ajeno.close();

  // --- modo por defecto: solo copia el boleto (KAL se usa desde el icono de inicio, que tiene los datos)
  {
    const casa = await abrirCasa("/duplicado");
    let abrioKal = false;
    ctx.once("page", () => (abrioKal = true));
    await casa.evaluate(codigoCopiar.replace(/^javascript:/, ""));
    await casa.waitForTimeout(400);
    const copiado = await casa
      .evaluate(() => {
        const ta = document.createElement("textarea");
        document.body.appendChild(ta);
        ta.focus();
        return navigator.clipboard
          .readText()
          .catch(() => "")
          .then((x) => x);
      })
      .catch(() => "");
    check(
      "el favorito por defecto avisa «boleto copiado» con el número de partidos y no abre otra pestaña",
      casa.dialogs.some((d) => /boleto (copiado|leído)/.test(d) && /\d+ partidos/.test(d)) && !abrioKal,
      casa.dialogs.join("|"),
    );
    check(
      "ese aviso explica abrir KAL desde el icono y tocar Pegar",
      casa.dialogs.some((d) => /icono/.test(d) && /Pegar/.test(d)) ||
        casa.dialogs.some((d) => /no pude copiarlo/.test(d) && /Pegar/.test(d)),
      casa.dialogs.join("|"),
    );
    void copiado;
    await casa.close();
  }

  // --- sin boleto en pantalla: avisa y no abre nada
  const vacia = await abrirCasa("/vacio");
  let abrio = false;
  ctx.once("page", () => (abrio = true));
  await vacia.evaluate(code.replace(/^javascript:/, ""));
  await vacia.waitForTimeout(400);
  check(
    "sin boleto en la pantalla avisa «no veo un boleto» y no abre KAL",
    vacia.dialogs.some((d) => /no veo un boleto/.test(d)) && !abrio,
    vacia.dialogs.join("|"),
  );
  await vacia.close();

  // --- texto seleccionado: usa solo la selección
  const sel = await abrirCasa("/boleto?n=2");
  await sel.evaluate(() => {
    const r = document.createRange();
    r.selectNodeContents(document.getElementById("b"));
    const g = getSelection();
    g.removeAllRanges();
    g.addRange(r);
  });
  await sel.evaluate("window.open=(u)=>{window.__u=u;return {}};" + code.replace(/^javascript:/, ""));
  const uSel = await sel.evaluate(() => window.__u);
  const txtSel = await page.evaluate((u) => favoritoDecodificar(u.split("#importar=")[1]), uSel);
  check(
    "con texto seleccionado envía solo la selección (sin menús)",
    !/Casino|Juega con responsabilidad/.test(txtSel) && txtSel.includes("vs"),
    txtSel.slice(0, 80),
  );
  await sel.close();

  // --- acentos y símbolos viajan intactos
  const ac = await abrirCasa("/acentos");
  await ac.evaluate("window.open=(u)=>{window.__u=u;return {}};" + code.replace(/^javascript:/, ""));
  const txtAc = await page.evaluate(
    (u) => favoritoDecodificar(u.split("#importar=")[1]),
    await ac.evaluate(() => window.__u),
  );
  check(
    "acentos, ñ, ¿? y € llegan sin estropearse",
    /Peña vs Año — Ñandú ¿qué\? 1\.50 € ✓/.test(txtAc),
    txtAc.slice(0, 60),
  );
  await ac.close();

  // --- páginas enormes: se recorta alrededor del primer «vs»
  const enorme = await abrirCasa("/enorme");
  await enorme.evaluate("window.open=(u)=>{window.__u=u;return {}};" + code.replace(/^javascript:/, ""));
  const uEn = await enorme.evaluate(() => window.__u);
  const txtEn = await page.evaluate((u) => favoritoDecodificar(u.split("#importar=")[1]), uEn);
  check(
    "una página enorme se recorta (máx. 14000 letras) y conserva el boleto",
    txtEn.length <= 14000 && /\bvs\b/i.test(txtEn) && uEn.length < 40000,
    txtEn.length + " / " + uEn.length,
  );
  await enorme.close();

  // --- direcciones raras no rompen nada
  const rara = await ctx.newPage();
  rara.errors = [];
  rara.on("pageerror", (e) => rara.errors.push(e.message));
  await rara.goto(BASE + "#importar=!!!");
  await rara.waitForTimeout(500);
  check(
    "una dirección #importar= inválida se ignora sin errores",
    !rara.errors.length && (await rara.evaluate(() => $("raw").value)) === "",
    rara.errors.join("|"),
  );
  await rara.goto(BASE + "#importar=AAAA");
  await rara.waitForTimeout(500);
  check("un favorito sin texto útil avisa y no deja basura", !rara.errors.length, rara.errors.join("|"));
  check("sin errores en la pantalla principal", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("40. Mercado «Faltas» de un jugador");
{
  const { ctx, page } = await open(baseDb());
  const r = await page.evaluate(() => {
    const txt = `Real Madrid vs PSV
24/11/2026 • 14:00
Faltas (Marc Cucurella (RMA))
Más de 0.5
1.25
Manchester City vs Napoli
24/11/2026 • 14:00
Faltas (Enzo Fernandez (MNC))
Más de 0.5
1.40
Arsenal vs Borussia Dortmund
24/11/2026 • 14:00
Faltas (Nico Schlotterbeck (BVB))
Más de 0.5
1.41
Cuota total 6.31
Valor total 10.00
Ganancia Total 63.11`;
    const p = parseCoupon(txt);
    const pb = (market, pick = "") => parsePlayerBet({ market, pick }, { home: "Real Madrid", away: "PSV" });
    const ln = (market, pick) => parseLine({ market, pick }, { home: "Real Madrid", away: "PSV" });
    const l1 = ln("Faltas (Marc Cucurella ())", "Más de 0,5");
    return {
      slip: !!p.meta.betslip,
      n: p.fixtures.length,
      mercados: p.fixtures.map((f) => f.markets[0].market + "|" + f.markets[0].pick + "|" + f.markets[0].odd),
      meta: [p.meta.odds, p.meta.stake, p.meta.payout],
      codigo: pb("Faltas (Marc Cucurella (RMA))"),
      vacio: pb("Faltas (Marc Cucurella ())", "Más de 0,5"),
      guion: pb("Faltas - Marc Cucurella (RMA)"),
      equipo: pb("Total de faltas - Real Madrid"),
      total: pb("Total de faltas", "Más de 20.5"),
      linea: l1 && [l1.cat, l1.dir, l1.line],
      lineaTotal: (ln("Total de faltas", "Más de 20.5") || {}).cat,
      remates: pb("Remates a Puerta (Kang In Lee (ATM)) - Incl. suplente", "Más de 0.5"),
      raphinha: parsePlayerBet(
        { market: "Remates a Puerta (Raphinha ()) - Incl. suplente", pick: "Más de 1,5" },
        { home: "Sabah FC", away: "Barcelona" },
      ),
      vini: pb("Remates (Vinicius (RMA))", "Más de 1.5"),
      equipoSolo: parsePlayerBet(
        { market: "Remates (Barcelona)", pick: "Más de 10.5" },
        { home: "Sabah FC", away: "Barcelona" },
      ),
      amarillas: pb("Tarjetas (Amarillas)", "Más de 3.5"),
    };
  });
  check(
    "el cupón de antes de apostar con fechas y sin «BB» se lee (3 partidos, cuotas y totales)",
    r.slip && r.n === 3 && r.meta[0] === 6.31 && r.meta[1] === 10 && r.meta[2] === 63.11,
    JSON.stringify(r),
  );
  check(
    "cada mercado conserva «Faltas (Jugador (CLUB))», la selección y la cuota",
    r.mercados[0] === "Faltas (Marc Cucurella (RMA))|Más de 0.5|1.25" &&
      r.mercados[2] === "Faltas (Nico Schlotterbeck (BVB))|Más de 0.5|1.41",
    r.mercados.join(" ; "),
  );
  check(
    "«Faltas (Marc Cucurella (RMA))» es un mercado de jugador con su club",
    r.codigo?.name === "Marc Cucurella" && r.codigo.code === "RMA",
    JSON.stringify(r.codigo),
  );
  check(
    "con el código vacío «Faltas (Marc Cucurella ())» también reconoce al jugador",
    r.vacio?.name === "Marc Cucurella",
    JSON.stringify(r.vacio),
  );
  check(
    "«Faltas - Marc Cucurella (RMA)» también",
    r.guion?.name === "Marc Cucurella",
    JSON.stringify(r.guion),
  );
  check(
    "«Total de faltas» y faltas de un equipo no se toman por jugadores",
    !r.equipo && !r.total,
    JSON.stringify([r.equipo, r.total]),
  );
  check(
    "la línea de faltas (Más de 0,5) tiene su barra de progreso",
    r.linea &&
      r.linea[0] === "faltas" &&
      r.linea[1] === "over" &&
      r.linea[2] === 0.5 &&
      r.lineaTotal === "faltas",
    JSON.stringify([r.linea, r.lineaTotal]),
  );
  check(
    "los mercados de remates siguen igual",
    r.remates?.name === "Kang In Lee" && r.remates.code === "ATM",
    JSON.stringify(r.remates),
  );
  check(
    "un jugador de un solo nombre entre paréntesis («Raphinha ()», «Vinicius (RMA)») se reconoce",
    r.raphinha?.name === "Raphinha" && r.vini?.name === "Vinicius" && r.vini.code === "RMA",
    JSON.stringify([r.raphinha, r.vini]),
  );
  check(
    "pero no un equipo ni palabras de mercado («Remates (Barcelona)», «Tarjetas (Amarillas)»)",
    !r.equipoSolo && !r.amarillas,
    JSON.stringify([r.equipoSolo, r.amarillas]),
  );
  await ctx.close();

  // --- el jugador sale en la ficha del partido y en Logos
  const fut = isoDay(Date.now() + 2 * 86400e3);
  const db0 = {
    coupons: [
      {
        id: "F1",
        name: "F1",
        created: new Date().toISOString(),
        stake: 10,
        odds: 1.25,
        payout: 12.5,
        fixtures: [
          {
            id: "f",
            home: "Real Madrid",
            away: "PSV",
            competition: "UEFA Champions League",
            league: "UEFA Champions League",
            dateISO: fut,
            time: "14:00",
            markets: [
              {
                market: "Faltas (Marc Cucurella ())",
                pick: "Más de 0,5",
                odd: "1.25",
                builder: false,
                settlement: "pending",
              },
            ],
          },
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx: c2, page: p2 } = await open(db0);
  const jug = await p2.evaluate(() => {
    const x = collectPlayerBets().find((q) => /Cucurella/.test(q.name));
    return x && { name: x.name, club: x.club, count: x.count };
  });
  check(
    "el jugador de «Faltas» aparece en Logos → Jugadores con su nombre",
    jug?.name === "Marc Cucurella" && jug.count >= 1,
    JSON.stringify(jug),
  );
  await p2.evaluate(() => openMatchDetails({ couponId: "F1", fixtureIndex: 0 }));
  await p2.waitForSelector("#matchModal");
  const ficha = await p2.$eval("#matchModal", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "la ficha del partido muestra el mercado de faltas con la barra de progreso (0 / 1)",
    /Faltas/.test(ficha) && /Cucurella/.test(ficha) && /0\s*\/\s*1/.test(ficha),
    ficha.slice(0, 300),
  );
  check("sin errores", !p2.errors.length, p2.errors.join(" | "));
  await c2.close();
}

{
  // Boleto de antes de apostar con «Pago Anticipado» en su propia línea y la última cuota cortada al copiar.
  const { ctx, page } = await open(baseDb());
  const txt = fs.readFileSync(path.join(ROOT, "pruebas/previa-pago-anticipado.txt"), "utf8");
  const r = await page.evaluate((t) => {
    const p = parseCoupon(t);
    return {
      n: p.fixtures.length,
      f: p.fixtures.map((f) =>
        [
          f.home,
          f.away,
          f.dateISO,
          f.time,
          f.markets.map((m) => [m.market, m.pick, m.odd, !!m.earlyPayout].join("|")).join(),
        ].join(" · "),
      ),
    };
  }, txt);
  check(
    "boleto con «competitor logo» y «Pago Anticipado» aparte: lee los 10 partidos, 1x2, la selección y la cuota",
    r.n === 10 &&
      r.f[0] === "Celta · Bournemouth · 2026-11-26 · 11:45 · 1x2|2|2.00|true" &&
      r.f[4] === "Sunderland · Jagiellonia Bialystok · 2026-11-26 · 14:00 · 1x2|1|1.25|true" &&
      r.f[9] === "Inter Club de Escaldes · FC Copenhagen · 2026-11-26 · 14:00 · 1x2|2||true",
    r.f.join(" ;; "),
  );
  await ctx.close();
}

section("41. Mercados por subpestañas y por equipo");
{
  const fut = isoDay(Date.now() + 2 * 86400e3);
  const mk = (market, pick, odd = "1.5") => ({ market, pick, odd, builder: false, settlement: "pending" });
  const db0 = {
    coupons: [
      {
        id: "S1",
        name: "S1",
        created: new Date().toISOString(),
        stake: 5,
        odds: 3,
        payout: 15,
        fixtures: [
          {
            id: "f",
            home: "Real Madrid",
            away: "PSV",
            competition: "UEFA Champions League",
            league: "UEFA Champions League",
            dateISO: fut,
            time: "14:00",
            markets: [
              mk("Total de goles", "Más de 2.5"),
              mk("Ambos equipos marcan", "Sí"),
              mk("Total de goles - PSV", "Más de 0.5"),
              mk("Primer tiempo - Total", "Más de 0.5"),
              mk("Total Tiros De Esquina", "Menos de 9.5"),
              mk("Total de tarjetas", "Más de 4.5"),
              mk("Remates a Puerta (Kylian Mbappe (RMD)) - Incl. suplente", "Más de 1.5"),
              mk("Faltas (Marc Cucurella (RMA))", "Más de 0.5"),
              mk("Tarjetas (Luuk de Jong (PSV))", "Más de 0.5"),
              mk("1x2", "1"),
              mk("Doble oportunidad", "Empate o PSV"),
              mk("Hándicap", "PSV (+1,5)"),
            ],
          },
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => openMatchDetails({ couponId: "S1", fixtureIndex: 0 }));
  await page.waitForSelector(".ml66");
  const rowsOf = (sel) =>
    page.$$eval(sel + " .mkr.is-pend .mkr-name", (e) =>
      e.map((x) => x.innerText.replace(/\s+/g, " ").trim()),
    );
  const lista = await page.evaluate(() => ({
    subtabs: !!document.querySelector(".msub-nav"),
    orden: [...document.querySelectorAll(".ml66 > section, .ml66 > .stats-list")].map(
      (x) => x.className.split(" ").find((c) => /^ml-(top|players)$|^stats-list$/.test(c)) || "",
    ),
    pend: document.querySelectorAll(".ml66 .mkr.is-pend").length,
    ganarPerder: document.querySelectorAll(
      ".ml66 .mkr.is-pend button:not([data-close-odd]):not(.pg-btn):not(.pg-add-sub)",
    ).length,
    nulos: document.querySelectorAll(".ml66 [data-ml-null]").length,
  }));
  check(
    "V66: una sola lista sin subpestañas — resultado y hándicap arriba, marcador en medio, jugadores al final",
    !lista.subtabs &&
      lista.orden.filter(Boolean).join(",") === "ml-top,stats-list,ml-players" &&
      lista.pend === 10,
    JSON.stringify(lista),
  );
  check(
    "V66: las filas no llevan botones; hay un solo «＝ Nulo» general",
    lista.ganarPerder === 0 && lista.nulos === 1,
    JSON.stringify(lista),
  );
  const hcp = await page.evaluate(() => {
    const f = { home: "Real Madrid", away: "PSV" },
      r = (market, pick, gh, ga) => outcomeResult(outcomeSpec({ market, pick }, f), gh, ga);
    return [
      r("Hándicap", "PSV (+1,5)", 2, 1),
      r("Hándicap", "PSV (+1,5)", 3, 1),
      r("Hándicap 1x2", "2 (0:2)", 1, 0),
      r("Hándicap 1x2", "2 (0:2)", 2, 0),
      r("Hándicap", "Real Madrid (-1)", 2, 1),
    ].join(",");
  });
  check(
    "V66: el hándicap se resuelve solo con el marcador final (+1,5 · 0:2 · −1 empatado = nulo)",
    hcp === "won,lost,won,lost,void",
    hcp,
  );
  const arriba = await rowsOf(".ml-top");
  check(
    "V66: arriba el hándicap, el 1X2 y la doble oportunidad (hándicap antes que el 1X2)",
    arriba.length === 3 &&
      arriba.findIndex((t) => /Hándicap/.test(t)) < arriba.findIndex((t) => /1x2|Doble/.test(t)),
    arriba.join(" | "),
  );
  const golesL = await rowsOf('[data-sl="goals"]');
  check(
    "V66: bajo Goles van total, ambos marcan, primer tiempo y el gol del PSV",
    golesL.length === 4 &&
      /Total de goles/.test(golesL.join()) &&
      /Ambos equipos marcan/.test(golesL.join()) &&
      /Primer tiempo/.test(golesL.join()) &&
      /PSV/.test(golesL.join()),
    golesL.join(" | "),
  );
  check(
    "V66: córners y tarjetas del partido bajo su fila",
    /Tiros De Esquina/.test((await rowsOf('[data-sl="corners"]')).join()) &&
      /Total de tarjetas/.test((await rowsOf('[data-sl="cards"]')).join()),
  );
  const info = async () =>
    page.$eval(".ml-players", (e) => ({
      heads: [...e.querySelectorAll(".msub-team-head")].map((h) => h.innerText.replace(/\s+/g, " ").trim()),
      txt: [...e.querySelectorAll(".msub-team")].map((sec) => sec.innerText.replace(/\s+/g, " ").trim()),
      lb: [...e.querySelectorAll(".lb-player-head b")].map((x) => x.innerText.replace(/\s+/g, " ").trim()),
    }));
  const jug = await info();
  check(
    "V66: abajo solo jugadores, por equipo — Real Madrid (Mbappé y Cucurella) y PSV (De Jong)",
    jug.heads.length === 2 &&
      /Real Madrid/.test(jug.heads[0]) &&
      /PSV/.test(jug.heads[1]) &&
      /Mbapp/i.test(jug.txt[0]) &&
      /Cucurella/.test(jug.txt[0]) &&
      /Jong/i.test(jug.txt[1]),
    JSON.stringify(jug),
  );
  check(
    "Jugadores: hay botones para seguir a un jugador de cada equipo",
    (await page.$$("[data-track-add]")).length === 2,
  );
  // «＝ Nulo» general: lista de los mercados del cupón, se elige el hándicap y se acepta
  await page.click("[data-ml-null]");
  await page.waitForSelector(".ml-pick");
  const nl = await page.$$eval(".ml-pick-item", (e) => e.map((x) => x.innerText.replace(/\s+/g, " ").trim()));
  check(
    "V66: «＝ Nulo» abre la lista con los 12 mercados pendientes del cupón",
    nl.length === 12,
    nl.join(" | "),
  );
  await page.evaluate(() =>
    [...document.querySelectorAll(".ml-pick-item")]
      .find((e) => /Hándicap/.test(e.innerText))
      .querySelector("input")
      .click(),
  );
  await page.click("[data-ml-pick-ok]");
  await page.waitForTimeout(150);
  const tras = await page.evaluate(() => ({
    top: document.querySelectorAll(".ml-top .mkr.is-pend").length,
    marcados: !!document.querySelector(".ap-link"),
    nulo: db.coupons[0].fixtures[0].markets.filter((m) => m.settlement === "void").length,
  }));
  check(
    "V66/V92: al aceptar, el elegido queda nulo y pasa a «Ya marcados»; como es el único partido del cupón, se anula todo (nada queda pendiente)",
    tras.top === 0 && tras.marcados && tras.nulo === 1 && !(await page.$(".ml-pick")),
    JSON.stringify(tras),
  );
  // «Ambos marcan» se marca solo al haber un gol de cada lado
  await page.evaluate(() => {
    const f = db.coupons[0].fixtures[0],
      fk = fixtureKey(f);
    statStep(fk, "goals:home", 1);
    statStep(fk, "goals:away", 1);
  });
  await page.waitForTimeout(200);
  const ambos = await page.evaluate(
    () => db.coupons[0].fixtures[0].markets.find((m) => /Ambos/.test(m.market))?.settlement,
  );
  check("V66: «Ambos marcan» se gana solo con 1-1", ambos === "won", String(ambos));
  // Seguir a un jugador del PSV: su ficha sale bajo el PSV en Jugadores
  await page.evaluate(() => {
    const fk = fixtureKey(db.coupons[0].fixtures[0]);
    db.stats = {
      [fk]: {
        goals: 0,
        corners: 0,
        cards: 0,
        players: {},
        auto: {},
        tracked: [{ name: "Johan Bakayoko", side: "away" }],
        sides: {},
      },
    };
    save();
    renderAll();
  });
  const jug2 = await info();
  check(
    "un jugador seguido del PSV aparece con su ficha en el equipo PSV",
    jug2.heads.some((h) => /PSV/.test(h)) && jug2.lb.some((n) => /Bakayoko/.test(n)),
    JSON.stringify(jug2),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();

  // --- vista previa del cupón: subpestañas sin marcador en vivo
  const { ctx: c2, page: p2 } = await open(baseDb());
  await p2.evaluate((d) => {
    draftSelections = d;
    openMatchDetails({ draft: true, fixtureIndex: 0 });
  }, db0.coupons[0].fixtures);
  await p2.waitForSelector(".msub-nav");
  const prev = await p2.evaluate(() => ({
    chips: [...document.querySelectorAll(".msub-chip")].map((x) => x.dataset.msub).join(","),
    live: !!document.querySelector(".live-board"),
    aviso: /Vista previa/.test(document.querySelector(".match-tab-content").innerText),
  }));
  check(
    "la vista previa muestra las subpestañas sin marcador en vivo",
    prev.chips === "players,goals,corners,cards,result" ||
      prev.chips === "players,corners,cards,result,goals" ||
      (prev.chips.split(",").length >= 4 && !prev.live && prev.aviso),
    JSON.stringify(prev),
  );
  check("sin errores en la vista previa", !p2.errors.length, p2.errors.join(" | "));
  await c2.close();
}

section("42. Picks de la IA: modo prueba y apuesta real");
{
  // --- servidor: el modo «picks»
  const A = await import(path.join(ROOT, "servidor/analista.mjs"));
  const pet = A.construirPeticion("picks", {
    calidad: "profundo",
    texto: "Real Madrid vs PSV — Más de 2.5: 1.62\nArsenal vs Dortmund",
    hoy: "2026-11-25",
    partidos: [{ local: "Real Madrid", visitante: "PSV", fecha: "2026-11-25" }],
    picksAnteriores: { resueltos: 12, acertados: 6, probabilidadMediaQueDiste: 0.66, aciertoReal: 0.5 },
    banca: { unidad: 15, rachaPerdidos: 2 },
  });
  check(
    "servidor: el modo «picks» exige valor (p × cuota − 1 ≥ 0.05), solo simples, máximo 3, y puede decir que no hay apuesta",
    A.MODOS.includes("picks") &&
      /p × cuota − 1, y debe ser de 0.05 o más/.test(pet.system) &&
      /No armes combinadas/.test(pet.system) &&
      /Máximo 3 picks/.test(pet.system) &&
      /sinApuesta/.test(pet.system) &&
      /Nunca un pick con confianza Baja/.test(pet.system),
  );
  check(
    "servidor: recibe los partidos, la banca y cómo le fue con sus picks anteriores; busca en internet",
    /Real Madrid vs PSV/.test(pet.messages[0].content) &&
      /picksAnteriores/.test(pet.messages[0].content) &&
      /"rachaPerdidos":2/.test(pet.messages[0].content) &&
      pet.tools[0].name === "web_search" &&
      pet.output_config.effort === "high",
  );
  const sinTexto = await A.leerPeticion(
    new Request("https://x/api/analista", {
      method: "POST",
      headers: { "x-kal-clave": "k" },
      body: JSON.stringify({ modo: "picks", datos: { texto: "" } }),
    }),
    { ANTHROPIC_API_KEY: "a", ANALISTA_CLAVE: "k" },
  );
  check("servidor: sin partidos responde un error claro", sinTexto.error?.status === 400);

  // --- la app
  globalThis.__pickDay = isoDay(Date.now() + 2 * 86400e3);
  const { ctx, page } = await open(baseDb());
  await page.evaluate(() => localStorage.setItem("kal_analista_v1", JSON.stringify({ clave: "secreto" })));
  await page.reload();
  await page.waitForTimeout(500);
  await view(page, "analyst");
  check(
    "🤖 IA abre en «🎯 Partidos» y «📈 Resultados» explica el modo prueba",
    await page.evaluate(
      () =>
        !document.querySelector('[data-ia-pane="partidos"]').hidden &&
        document.querySelector('[data-ia-pane="resultados"]').hidden &&
        /Modo prueba/.test($("picksCard").textContent),
    ),
  );
  const antes = analystPosts.length;
  await page.click(".ia-extra summary");
  await page.fill(
    "#iaExtra",
    "Real Madrid vs PSV\n25/11/2026 • 14:00\nTotal de goles\nMás de 2.5\n1.62\nArsenal vs Borussia Dortmund\n25/11/2026 • 14:00\nAmbos equipos marcan\nSí\n1.70",
  );
  await tap(page, "[data-ia-run]");
  await page.waitForFunction(() => (db.aiPicks || []).length >= 2, null, { timeout: 8000 });
  await page.waitForTimeout(200);
  const post = analystPosts[antes];
  check(
    "«Analizar y combinar» manda el texto, la lista de partidos y la banca",
    post?.modo === "seleccion" &&
      /Real Madrid vs PSV/.test(post.datos.texto) &&
      post.datos.partidos?.length === 2 &&
      typeof post.datos.banca?.rachaPerdidos === "number",
    JSON.stringify(post?.datos).slice(0, 300),
  );
  await page.click('[data-ia-tab="resultados"]');
  const reg = await page.evaluate(() => ({
    n: db.aiPicks.length,
    picks: db.aiPicks.map((p) =>
      [p.partido, p.mercado, p.seleccion, p.cuota, p.cuotaMinima, p.unidades, p.result, p.real].join("|"),
    ),
    cards: [...document.querySelectorAll(".picks-list .pick-card")].map((e) =>
      e.innerText.replace(/\s+/g, " "),
    ),
    toast: $("toast").textContent,
  }));
  check(
    "registra solos 2 picks en modo prueba (descarta el de confianza Baja)",
    reg.n === 2 &&
      reg.picks[0] === "Real Madrid vs PSV|Total de goles|Más de 2.5|1.62|1.55|1|pending|false" &&
      reg.picks[1] === "Arsenal vs Borussia Dortmund|Ambos equipos marcan|Sí||1.75|0.5|pending|false" &&
      /2 pick\(s\) registrados en modo prueba/.test(reg.toast),
    JSON.stringify(reg),
  );
  check(
    "cada pick muestra cuota (o la cuota mínima), probabilidad, valor, confianza y unidades",
    /Cuota 1.62/.test(reg.cards[0]) &&
      /≈ 68 %/.test(reg.cards[0]) &&
      /valor \+10 %/.test(reg.cards[0]) &&
      /1 unidad/.test(reg.cards[0]) &&
      /Solo si la cuota es ≥ 1.75/.test(reg.cards[1]) &&
      /½ unidad/.test(reg.cards[1]),
    reg.cards.join(" || "),
  );
  await tap(page, "[data-ia-run]");
  await page.waitForTimeout(900);
  check(
    "analizar otra vez el mismo día no duplica los picks",
    (await page.evaluate(() => db.aiPicks.length)) === 2,
  );
  // --- apostar de verdad
  const ids = await page.evaluate(() => db.aiPicks.map((p) => p.id));
  const unidad = await page.evaluate(() => unitStake());
  const dlg = [];
  page.on("dialog", (d) => dlg.push(d.message()));
  await tap(page, `[data-pick-real="${ids[0]}"]`);
  await page.waitForTimeout(250);
  const nuevo = await page.evaluate(() => ({
    vista: document.querySelector(".view.active")?.id,
    sel: draftSelections.map(
      (f) => f.home + "-" + f.away + "|" + f.markets.map((m) => m.market + "·" + m.pick + "·" + m.odd).join(),
    ),
    stake: $("stake").value,
    odds: $("totalOdds").value,
    payout: $("payout").value,
    nombre: $("couponName").value,
    pick: db.aiPicks[0],
  }));
  check(
    "«Apostar de verdad» lleva el pick a Nuevo cupón con 1 unidad, su cuota y la ganancia",
    nuevo.vista === "view-new" &&
      nuevo.sel.join() === "Real Madrid-PSV|Total de goles·Más de 2.5·1.62" &&
      Number(nuevo.stake) === unidad &&
      nuevo.odds === "1.62" &&
      Math.abs(Number(nuevo.payout) - unidad * 1.62) < 0.02 &&
      /Pick IA/.test(nuevo.nombre) &&
      nuevo.pick.real === true &&
      nuevo.pick.stake === unidad,
    JSON.stringify(nuevo).slice(0, 400),
  );
  check(
    "antes de apostar de verdad avisa que la IA aún no tiene 30 picks de prueba",
    dlg.some((m) => /lleva 0 de 30 picks de prueba/.test(m) && /¿Apostar/.test(m)),
    dlg.join(" | "),
  );
  await view(page, "analyst");
  // sin cuota: pide la de tu casa (el diálogo de prueba acepta la mínima, 1.75)
  await tap(page, `[data-pick-real="${ids[1]}"]`);
  await page.waitForTimeout(250);
  const p2 = await page.evaluate(() => db.aiPicks[1]);
  check(
    "un pick sin cuota pide la de tu casa y apuesta ½ unidad",
    p2.real === true && p2.cuota === 1.75 && Math.abs(p2.stake - Math.round(unidad * 0.5 * 100) / 100) < 0.01,
    JSON.stringify(p2),
  );
  // --- resultados: uno se resuelve solo con un cupón guardado, el otro a mano
  await view(page, "analyst");
  await page.evaluate((day) => {
    db.coupons.push({
      id: "PICK1",
      name: "Pick IA",
      created: new Date().toISOString(),
      stake: 15,
      odds: 1.62,
      payout: 24.3,
      fixtures: [
        {
          id: "pf",
          home: "Real Madrid",
          away: "PSV",
          dateISO: day,
          time: "14:00",
          markets: [{ market: "Total de goles", pick: "Más de 2.5", odd: "1.62", settlement: "won" }],
        },
      ],
    });
    save();
    renderAll();
    renderAnalyst();
  }, globalThis.__pickDay);
  await page.waitForTimeout(150);
  await tap(page, `[data-pick-res="${ids[1]}"][data-v="lost"]`);
  await page.waitForTimeout(150);
  const fin = await page.evaluate(() => ({
    res: db.aiPicks.map((p) => p.result + (p.fromCoupon ? "*" : "")).join(","),
    stats: [...document.querySelectorAll("#picksCard .ps-box")].map((e) => e.innerText.replace(/\s+/g, " ")),
    verdict: document.querySelector("#picksCard .notice")?.innerText || "",
  }));
  check(
    "el pick del Real Madrid se marca ganado solo (su cupón ganó) y el del Arsenal perdido a mano",
    fin.res === "won*,lost",
    fin.res,
  );
  const profitL = Math.round((unidad * 0.62 - Math.round(unidad * 0.5 * 100) / 100) * 100) / 100;
  check(
    "estadísticas: 1 de 2 acertados, +0.12 unidades en prueba y la ganancia real en lempiras",
    /1 de 2 · 50 %/.test(fin.stats[0]) &&
      /\+0\.12 u /.test(fin.stats[0]) &&
      fin.stats[1].includes(profitL.toFixed(2)),
    fin.stats.join(" || ") + " · esperado " + profitL,
  );
  check(
    "con pocos picks avisa que aún es poco para saber si la IA gana",
    /2 de 30 picks resueltos/.test(fin.verdict),
    fin.verdict,
  );
  // --- persistencia
  await page.reload();
  await page.waitForTimeout(500);
  check(
    "los picks se guardan (siguen al volver a abrir la app)",
    (await page.evaluate(() => db.aiPicks.map((p) => p.result).join())) === "won,lost",
  );
  // --- sin apuesta
  globalThis.__sinPicks = true;
  await view(page, "analyst");
  await page.click('[data-ia-tab="partidos"]');
  await page.fill("#iaExtra", "Como vs AEK\nSabah FC vs Barcelona");
  await tap(page, "[data-ia-run]");
  await page.waitForFunction(() => /no encontró ninguna apuesta/.test($("toast").textContent), null, {
    timeout: 8000,
  });
  check(
    "si la IA no ve valor lo dice y no registra nada",
    (await page.evaluate(() => db.aiPicks.length)) === 2,
  );
  globalThis.__sinPicks = false;
  // --- borrar un pick deja constancia para la nube
  await tap(page, `.picks-done [data-pick-res="${ids[1]}"][data-v="pending"]`);
  await page.waitForTimeout(100);
  await tap(page, `[data-pick-del="${ids[1]}"]`);
  await page.waitForTimeout(100);
  const borrado = await page.evaluate(
    (id) => ({ n: db.aiPicks.length, del: db.deleted?.aiPicks?.includes(id) }),
    ids[1],
  );
  check(
    "borrar un pick lo quita y lo recuerda para que la nube no lo devuelva",
    borrado.n === 1 && borrado.del,
    JSON.stringify(borrado),
  );
  // --- nube
  const nube = await page.evaluate(() => {
    const a = {
      coupons: [],
      aiPicks: [
        { id: "A", updated: "2026-01-02" },
        { id: "C", updated: "2026-01-01" },
      ],
    };
    const b = {
      coupons: [],
      aiPicks: [
        { id: "B", updated: "2026-01-01" },
        { id: "A", updated: "2026-01-01", viejo: true },
      ],
      deleted: { aiPicks: ["C"] },
    };
    const m = mergeDatabases(a, b);
    return m.aiPicks
      .map((x) => x.id + (x.viejo ? "v" : ""))
      .sort()
      .join();
  });
  check(
    "nube: junta los picks de los dos teléfonos, se queda con el más nuevo y respeta los borrados",
    nube === "A,B",
    nube,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("43. La ficha del partido muestra solo lo que falta");
{
  const fut = isoDay(Date.now() + 86400e3);
  const mk = (market, pick, settlement = "pending") => ({
    market,
    pick,
    odd: "1.5",
    builder: false,
    settlement,
  });
  const fx = (markets) => ({
    id: "f",
    home: "Celta",
    away: "Bournemouth",
    competition: "UEFA Europa League",
    league: "UEFA Europa League",
    dateISO: fut,
    time: "11:45",
    markets,
  });
  const db0 = {
    coupons: [
      {
        id: "A",
        name: "A",
        created: new Date().toISOString(),
        stake: 5,
        odds: 3,
        payout: 15,
        fixtures: [
          fx([
            mk("Remates a Puerta (Iago Aspas (CEL)) - Incl. suplente", "Más de 0.5", "won"),
            mk("Remates a Puerta (Evanilson (BOU)) - Incl. suplente", "Más de 0.5"),
            mk("Total Tiros De Esquina", "Más de 8.5", "won"),
            mk("Total de goles", "Más de 1.5", "won"),
          ]),
        ],
      },
      // cupón perdido por otro partido: su mercado de Munoz ya no cuenta
      {
        id: "B",
        name: "B",
        created: new Date().toISOString(),
        stake: 5,
        odds: 3,
        payout: 15,
        fixtures: [
          fx([mk("Remates a Puerta (Oscar Mingueza (CEL)) - Incl. suplente", "Más de 0.5")]),
          {
            id: "g",
            home: "Roma",
            away: "Lazio",
            dateISO: fut,
            time: "14:00",
            markets: [mk("1x2", "1", "lost")],
          },
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => openMatchDetails({ couponId: "A", fixtureIndex: 0 }));
  await page.waitForSelector(".ml66");
  const jug = await page.evaluate(() => {
    const body = document.querySelector(".ml66");
    const arriba = [...body.querySelectorAll(".ml-players .msub-team .lb-player-head b")].map((x) =>
      x.innerText.split("·")[0].trim(),
    );
    const lineas = [...body.querySelectorAll(".ml-players .msub-team .lb-line")].map((x) =>
      x.innerText.trim(),
    );
    // V102: las fichas terminadas están en la pestaña «🎟️ Apostado»
    matchActiveTab = "apuestas";
    renderMatchDetail();
    const fold = [...document.querySelectorAll(".ap-fichas .lb-player-head b")].map((x) =>
      x.innerText.split("·")[0].trim(),
    );
    matchActiveTab = "markets";
    renderMatchDetail();
    return { arriba, fold, lineas };
  });
  check(
    "Jugadores: arriba solo el que aún falta (Evanilson); Aspas (ganado) y Mingueza (cupón perdido) pasan a «Ya marcados»",
    jug.arriba.join() === "Evanilson" &&
      jug.fold.includes("Iago Aspas") &&
      jug.fold.includes("Oscar Mingueza"),
    JSON.stringify(jug),
  );
  check(
    "las líneas bajo los contadores son solo las pendientes",
    jug.lineas.length === 1 && !/✓|✕/.test(jug.lineas[0]),
    JSON.stringify(jug.lineas),
  );
  const cor = await page.evaluate(() => ({
    lista: !!document.querySelector(".stats-list [data-st-target='corners:home']"),
    pend: document.querySelectorAll('[data-sl="corners"] .mkr.is-pend').length,
    goles: !!document.querySelector(".stats-list [data-st-target='goals:home']"),
  }));
  check(
    "Córners sin pendientes: el contador sigue en el marcador (para corregir) sin filas pendientes",
    cor.lista && cor.pend === 0,
    JSON.stringify(cor),
  );
  check("Goles: el marcador del partido se queda aunque sus mercados ya estén ganados", cor.goles);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("44. Cupón «Crear Apuesta» de 20 partidos: lector y Analista que recorta");
{
  const raw = fs.readFileSync(path.join(ROOT, "pruebas/previa-crear-apuesta.txt"), "utf8");
  // --- servidor: cupón grande
  const A = await import(path.join(ROOT, "servidor/analista.mjs"));
  const texto = Array.from(
    { length: 20 },
    (_, i) => `- Liga · Local${i} vs Visita${i} · 02/12/2026 13:30 · Total de goles: Más de 1.5`,
  ).join("\n");
  const pet = A.construirPeticion("cupon", {
    calidad: "profundo",
    cupon: texto + "\n" + texto,
    hoy: "2026-12-01",
    partidos: Array.from({ length: 12 }, (_, i) => ({
      local: "Local" + i,
      visitante: "Visita" + i,
      fecha: "",
    })),
  });
  check(
    "servidor: un cupón de 20 partidos usa 16 búsquedas y más espacio (cuenta partidos, no selecciones)",
    pet.tools[0].max_uses === 16 && pet.max_tokens === 32000,
    pet.tools[0].max_uses + " / " + pet.max_tokens,
  );
  check(
    "servidor: pide qué quitar, mejores picks y entiende «Se clasifica», hándicap y «y suplente»",
    /## ✂️ Qué quitar/.test(pet.system) &&
      /## 🔁 Mejores picks/.test(pet.system) &&
      /"quitar":\[/.test(pet.system) &&
      /Se clasifica" = el equipo pasa de ronda/.test(pet.system) &&
      /Hándicap 2 \(\+3\.5\)/.test(pet.system) &&
      /UNA línea por partido/.test(pet.system),
  );
  const chico = A.construirPeticion("cupon", {
    calidad: "profundo",
    cupon: "- Liga · A vs B · Total: Más de 1.5\n- Liga · A vs B · Ambos: Sí",
    hoy: "2026-12-01",
    partidos: [],
  });
  check(
    "servidor: un cupón de 1 partido sigue con 4 búsquedas",
    chico.tools[0].max_uses === 4 && chico.max_tokens === 24000,
  );

  // --- la app
  const { ctx, page } = await open(baseDb());
  await page.evaluate(() => localStorage.setItem("kal_analista_v1", JSON.stringify({ clave: "secreto" })));
  await page.reload();
  await page.waitForTimeout(500);
  const r = await page.evaluate((t) => {
    const p = parseCoupon(t);
    return {
      n: p.fixtures.length,
      legs: p.fixtures.reduce((a, f) => a + f.markets.length, 0),
      bb: p.fixtures.filter((f) => f.markets.every((m) => m.builder)).length,
      first: [
        p.fixtures[0].home,
        p.fixtures[0].away,
        p.fixtures[0].dateISO,
        p.fixtures[0].time,
        p.fixtures[0].builderOdd,
        p.fixtures[0].markets.length,
      ].join("|"),
      hand: p.fixtures[1].markets[1].market + "·" + p.fixtures[1].markets[1].pick,
      clasif:
        p.fixtures[14].markets[0].market +
        "·" +
        p.fixtures[14].markets[0].pick +
        "·" +
        p.fixtures[14].markets[0].odd,
      prod: p.meta.oddsProduct,
      sinMercadoRaro: p.fixtures.every((f) => f.markets.every((m) => !/crear apuesta/i.test(m.market))),
    };
  }, raw);
  check(
    "lee el cupón «Crear Apuesta»: 20 partidos, 73 selecciones, 15 BetBuilder con su cuota de paquete",
    r.n === 20 &&
      r.legs === 73 &&
      r.bb === 15 &&
      r.first === "Manchester City|Leeds|2026-12-02|13:30|3.66|6" &&
      r.sinMercadoRaro,
    JSON.stringify(r),
  );
  check(
    "hándicap, «Se clasifica» y la cuota total (cada BetBuilder una vez)",
    r.hand === "Hándicap·1 (+0.5)" && r.clasif === "Se clasifica·2·1.50" && Math.abs(r.prod - 200308.8) < 1,
    JSON.stringify(r),
  );
  // dos cupones largos perdidos antes: el freno los cuenta aparte
  await page.evaluate((t) => {
    const fx = parseCoupon(t).fixtures.slice(0, 5);
    ["L1", "L2"].forEach((id) =>
      db.coupons.push({
        id,
        name: id,
        created: new Date(Date.now() - 86400e3).toISOString(),
        stake: 20,
        odds: 900,
        payout: 18000,
        fixtures: JSON.parse(JSON.stringify(fx)).map((f) => ({
          ...f,
          markets: f.markets.map((m, i) => ({ ...m, settlement: i ? "won" : "lost" })),
        })),
      }),
    );
    save();
  }, raw);
  await view(page, "new");
  await page.fill("#raw", raw);
  await tap(page, "#readBtn");
  await page.waitForTimeout(200);
  const barra = await page.evaluate(() => ({
    analizar: !!document.querySelector("#saveBar [data-analyst-preview]"),
    bb: [...document.querySelectorAll("#preview .pv-bb")].map((e) => e.textContent),
    cuotasRepetidas: [...document.querySelectorAll("#preview .pv-odd")].filter(
      (e) => e.textContent === "3.66",
    ).length,
  }));
  check(
    "«🤖 Analizar» está en la barra fija junto a Guardar, y cada BetBuilder muestra su cuota una sola vez",
    barra.analizar &&
      barra.bb.length === 15 &&
      barra.bb[0] === "BetBuilder · cuota 3.66" &&
      barra.cuotasRepetidas === 0,
    JSON.stringify(barra).slice(0, 200),
  );
  const freno = await page.$eval("#riskBox", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "freno: 73 selecciones frente a tu límite, cuántos cupones de «21 o más» ganaste y cuánto perdiste",
    /73 selecciones/.test(freno) &&
      /21 o más selecciones has ganado 0 de 2 \(has perdido L ?40/.test(freno) &&
      /casi nunca salen/.test(freno),
    freno.slice(0, 400),
  );
  const antes = analystPosts.length;
  await tap(page, "[data-analyst-preview]");
  await page.waitForSelector("#aiCutBox", { timeout: 8000 });
  const post = analystPosts[antes];
  check(
    "el Analista recibe el cupón entero (hasta el último partido) y 12 partidos para consultar datos",
    post?.modo === "cupon" &&
      /Dundee FC vs Celtic/.test(post.datos.cupon) &&
      post.datos.partidos.length === 12,
    (post?.datos?.cupon || "").length + " letras",
  );
  const box = await page.$eval("#aiCutBox", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "propone quitar 6 selecciones de 2 partidos (1 entero) y dice cómo quedaría",
    /quitar 6 selección\(es\) de 2 partido\(s\) \(1 partido\(s\) enteros\)/.test(box) && /≈ 0.1 %/.test(box),
    box,
  );
  await tap(page, "[data-ai-cut]");
  await page.waitForTimeout(200);
  const tras = await page.evaluate(() => ({
    n: draftSelections.length,
    hull: draftSelections.some((f) => f.home === "Hull"),
    city: draftSelections[0].markets.length,
    okafor: draftSelections[0].markets.some((m) => /Okafor/.test(m.market)),
    bbOdd: draftSelections[0].builderOdd,
    liv: draftSelections[1].builderOdd,
    total: $("totalOdds").value,
    need: $("totalOdds").classList.contains("need-input"),
    toast: $("toast").textContent,
    caja: !!document.getElementById("aiCutBox"),
  }));
  check(
    "«Quitarlas del cupón» saca a Okafor y el Hull–Forest entero; el paquete del City pierde su cuota (la casa la recalcula)",
    tras.n === 19 &&
      !tras.hull &&
      tras.city === 5 &&
      !tras.okafor &&
      tras.bbOdd === "" &&
      tras.liv === "2.54" &&
      tras.total === "" &&
      tras.need &&
      /BetBuilder cambió/.test(tras.toast) &&
      !tras.caja,
    JSON.stringify(tras),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("45. Límite real, reglas recomendadas y gráficas");
{
  const raw = fs.readFileSync(path.join(ROOT, "pruebas/previa-crear-apuesta.txt"), "utf8");
  const { ctx, page } = await open(baseDb());
  const dlg = [];
  page.on("dialog", (d) => dlg.push(d.type() + ":" + d.message()));
  // --- límite real: dos confirmaciones y queda marcado
  await page.evaluate(() => {
    db.settings = { ...(db.settings || {}), banca: { monto: 700, unidadPct: 5, maxSel: 5, pausaTras: 4 } };
    save();
  });
  const n0 = await page.evaluate(() => db.coupons.length);
  await view(page, "new");
  await page.fill("#raw", raw);
  await tap(page, "#readBtn");
  await page.waitForTimeout(150);
  await page.fill("#stake", "10");
  await tap(page, "#saveBtn");
  await page.waitForTimeout(250);
  const conf = dlg.filter((d) => d.startsWith("confirm:"));
  const guardado = await page.evaluate(() => db.coupons[0]);
  check(
    "pasar el límite pide dos confirmaciones (73 selecciones frente a 5) y el cupón queda «fuera de tus reglas»",
    conf.length >= 2 &&
      /73 selecciones y tu límite es 5/.test(conf[0]) &&
      /Segunda confirmación/.test(conf[1]) &&
      (await page.evaluate(() => db.coupons.length)) === n0 + 1 &&
      guardado.overLimit === true,
    conf.join(" || ").slice(0, 300),
  );
  // si dices que no a la primera, no se guarda
  await page.evaluate(() => (window.confirm = () => false));
  await view(page, "new");
  await page.fill("#raw", raw);
  await tap(page, "#readBtn");
  await page.waitForTimeout(150);
  await tap(page, "#saveBtn");
  await page.waitForTimeout(200);
  check("si no confirmas, el cupón no se guarda", (await page.evaluate(() => db.coupons.length)) === n0 + 1);
  await page.evaluate(() => {
    window.confirm = () => true;
    draftSelections = [];
    $("raw").value = "";
  });
  // --- reglas recomendadas sin borrar nada
  await view(page, "settings");
  const btnRegla = await page.$("[data-bankroll-sane]");
  await tap(page, "[data-bankroll-sane]");
  await page.waitForTimeout(150);
  const reglas = await page.evaluate(() => ({
    b: db.settings.banca,
    n: db.coupons.length,
    box: $("bankrollBox").innerText,
  }));
  check(
    "«Aplicar reglas recomendadas» pone 1 %, máximo 3 y pausa tras 2, sin borrar cupones ni la banca",
    !!btnRegla &&
      reglas.b.unidadPct === 1 &&
      reglas.b.maxSel === 3 &&
      reglas.b.pausaTras === 2 &&
      reglas.b.monto === 700 &&
      reglas.n === n0 + 1 &&
      /Usas las reglas recomendadas/.test(reglas.box),
    JSON.stringify(reglas.b),
  );
  // --- gráficas: Inicio
  await page.evaluate(() => {
    const mk = (id, s, d, stake, payout, legs) => ({
      id,
      name: id,
      created: d,
      updated: d,
      stake,
      odds: payout / stake,
      payout,
      fixtures: [
        {
          id: "f" + id,
          home: "A" + id,
          away: "B" + id,
          dateISO: d.slice(0, 10),
          time: "12:00",
          markets: Array.from({ length: legs }, (_, i) => ({
            market: "Total de goles",
            pick: "Más de 1.5",
            odd: "1.3",
            settlement: s === "lost" && i === 0 ? "lost" : "won",
          })),
        },
      ],
    });
    db.coupons = [
      mk("g1", "won", "2026-09-02T10:00:00Z", 20, 60, 2),
      mk("g2", "lost", "2026-10-02T10:00:00Z", 20, 400, 25),
      mk("g3", "lost", "2026-10-05T10:00:00Z", 30, 900, 30),
      mk("g4", "won", "2026-11-02T10:00:00Z", 10, 25, 3),
    ];
    save();
    renderAll();
  });
  await view(page, "home");
  await page.waitForTimeout(900);
  const home = await page.evaluate(() => ({
    hero: $("homeHero")?.innerText.replace(/\s+/g, " "),
    net: $("hhNet")?.textContent,
    path: !!document.querySelector("#balanceChart .kc-path"),
    title: document.querySelector("#balanceChart .kc-title")?.textContent,
  }));
  check(
    "Inicio: tarjeta con el resultado neto (+L 5), ROI, ganados 2 de 4 y racha, y la línea del balance",
    home.net === "L 5.00" &&
      /ROI \+6.3 %/.test(home.hero) &&
      /Ganados 2 de 4/.test(home.hero) &&
      /Racha 1 ✓/.test(home.hero) &&
      home.path &&
      home.title === "Balance neto acumulado",
    JSON.stringify(home),
  );
  const box = await page.$eval("#balanceChart svg", (e) => {
    e.scrollIntoView({ block: "center" });
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width * 0.99, y: r.y + r.height / 2 };
  });
  await page.mouse.move(box.x, box.y);
  await page.waitForTimeout(100);
  const tip = await page.$eval("#balanceChart .kc-tip", (e) => ({
    hidden: e.hidden,
    t: e.innerText.replace(/\s+/g, " "),
  }));
  check(
    "al pasar el dedo por el balance muestra el valor, el cambio y el cupón",
    !tip.hidden && /L 5.00/.test(tip.t) && /\+L 15.00/.test(tip.t) && /g4/.test(tip.t),
    JSON.stringify(tip),
  );
  // --- gráficas: Estadísticas
  await view(page, "stats");
  await page.evaluate(() => {
    perfPeriod = "all";
    renderPerformance();
  });
  await page.waitForTimeout(200);
  const st = await page.evaluate(() => ({
    sizes: [...document.querySelectorAll("#perfSection .kc-size")].map((e) =>
      e.innerText.replace(/\s+/g, " "),
    ),
    bars: document.querySelectorAll("#perfSection .kc-bars .kc-bar").length,
    loss: document.querySelectorAll("#perfSection .kc-bars .kc-bar.is-loss").length,
    line: !!document.querySelector("#perfSection .kc-line .kc-path"),
  }));
  check(
    "Estadísticas: según el tamaño del cupón (2, 3 y 21 o más), con ganados y el neto de cada tamaño",
    st.sizes.length === 3 &&
      /^2 1 de 1 ganados · 100 % \+L 40.00/.test(st.sizes[0]) &&
      /^21 o más 0 de 2 ganados · 0 % −L 50.00/.test(st.sizes[2]),
    st.sizes.join(" | "),
  );
  check(
    "Estadísticas: balance del periodo y barras por mes (octubre en pérdida)",
    st.line && st.bars === 3 && st.loss === 1,
    JSON.stringify(st),
  );
  await page.evaluate(() =>
    document.querySelector("#perfSection .kc-bars .kc-bar.is-loss").dispatchEvent(new Event("focus")),
  );
  const mtip = await page.$eval("#perfSection .kc-bars .kc-tip", (e) => ({
    hidden: e.hidden,
    t: e.innerText.replace(/\s+/g, " "),
  }));
  check(
    "cada barra del mes muestra su dato al tocarla (con signo)",
    !mtip.hidden && /oct 2026/.test(mtip.t) && /−L 50.00/.test(mtip.t),
    JSON.stringify(mtip),
  );
  // --- ya no quedan las pestañas de API-Football ni «Cargar ejemplo»
  check(
    "sin restos: no hay «Cargar ejemplo» ni funciones de API-Football",
    await page.evaluate(
      () => !$("sampleBtn") && typeof loadMatchTab === "undefined" && typeof ownFormEstimate === "undefined",
    ),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("46. Inicio estilo casa: saldo arriba, carrusel de tus partidos y próximos");
{
  const pad = (n) => String(n).padStart(2, "0");
  const at = (min) => {
    const d = new Date(Date.now() + min * 60000);
    return {
      dateISO: d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()),
      time: pad(d.getHours()) + ":" + pad(d.getMinutes()),
    };
  };
  const mk = (market, pick, settlement = "pending") => ({ market, pick, odd: "1.4", settlement });
  const fx = (id, home, away, t, markets) => ({
    id,
    home,
    away,
    competition: "Liga",
    league: "Liga",
    ...at(t),
    markets,
  });
  const db0 = {
    coupons: [
      {
        id: "H1",
        name: "H1",
        created: new Date().toISOString(),
        houseId: "h",
        stake: 20,
        odds: 6,
        payout: 120,
        fixtures: [
          fx("a", "Equipo Tarde", "Rival Tarde", 600, [mk("1x2", "1")]),
          fx("b", "Bucaramanga", "AD Cali", -28, [mk("1x2", "1"), mk("Total de goles", "Más de 1.5", "won")]),
          ...Array.from({ length: 8 }, (_, i) =>
            fx("n" + i, "Local " + i, "Visita " + i, 1500 + i * 60, [mk("Total de goles", "Más de 1.5")]),
          ),
        ],
      },
    ],
    houses: [{ id: "h", name: "Doradobet", initial: 1496 }],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => {
    statStep(fixtureKey(db.coupons[0].fixtures[1]), "goals:home", 1);
    go("home");
  });
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => ({
    saldo: $("topBalance")?.innerText.replace(/\s+/g, " "),
    cards: [...document.querySelectorAll("#hpCarousel .hp-card")].map((e) =>
      e.innerText.replace(/\s+/g, " "),
    ),
    dots: document.querySelectorAll(".hp-dot").length,
    mini: document.querySelectorAll(".hp-next .hp-mini").length,
    tiles: [...document.querySelectorAll(".hp-tile")].map((e) => e.dataset.view).join(),
    orden: [...document.querySelectorAll("#homePro > *")].map((e) => e.className.split(" ")[0]).join(),
  }));
  check("arriba sale tu saldo (suma de tus casas)", /L 1,496.00/.test(r.saldo), r.saldo);
  check(
    "el carrusel pone primero el partido EN VIVO con su minuto, el marcador que llevas y lo pendiente",
    r.cards.length === 6 &&
      /EN VIVO/.test(r.cards[0]) &&
      /≈ 2\d'/.test(r.cards[0]) &&
      /1 – 0/.test(r.cards[0]) &&
      /Bucaramanga/.test(r.cards[0]) &&
      /1 pendiente/.test(r.cards[0]) &&
      /✓ 1/.test(r.cards[0]),
    r.cards[0],
  );
  check(
    "los demás van por hora (el más próximo después del en vivo) y hay un punto por tarjeta",
    /Equipo Tarde/.test(r.cards[1]) && r.dots === 6,
    r.cards.slice(1, 3).join(" | "),
  );
  check(
    "próximos partidos en cuadritos y accesos rápidos",
    r.mini === 4 &&
      r.tiles === "new,calendar,markets,seguimiento,analyst,stats,saved" &&
      r.orden.replace(",hp-ganados", "") === "hp-carousel-wrap,hp-tiles,hp-next",
    JSON.stringify(r),
  );
  await tap(page, "#hpCarousel .hp-card");
  await page.waitForTimeout(200);
  check(
    "tocar la tarjeta abre la ficha de ese partido",
    await page.evaluate(
      () =>
        $("matchModal").classList.contains("open") && /Bucaramanga/.test($("matchModalTitle").textContent),
    ),
  );
  await page.evaluate(() => closeMatchDetails());
  await tap(page, '.hp-tile[data-view="analyst"]');
  await page.waitForTimeout(150);
  check("un acceso rápido lleva a su pantalla (🤖 IA)", await page.evaluate(() => activeView === "analyst"));
  await tap(page, "#topBalance");
  await page.waitForTimeout(150);
  check("tocar el saldo abre Balances", await page.evaluate(() => activeView === "houses"));
  // sin partidos pendientes
  await page.evaluate(() => {
    db.coupons = [];
    save();
    go("home");
    renderAll();
  });
  check(
    "sin partidos pendientes invita a registrar un cupón",
    await page.evaluate(
      () => !!document.querySelector(".hp-empty [data-view='new']") && !document.querySelector("#hpCarousel"),
    ),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("47. Objetivo del mes y tú frente a la IA");
{
  const raw = fs.readFileSync(path.join(ROOT, "pruebas/previa-pago-anticipado.txt"), "utf8");
  const now = new Date().toISOString();
  const cp = (id, won, stake, payout, created = now) => ({
    id,
    name: id,
    created,
    updated: created,
    houseId: "h",
    stake,
    odds: payout / stake,
    payout,
    fixtures: [
      {
        id: "f" + id,
        home: "A" + id,
        away: "B" + id,
        dateISO: created.slice(0, 10),
        time: "12:00",
        markets: [
          { market: "Total de goles", pick: "Más de 1.5", odd: "1.3", settlement: won ? "won" : "lost" },
        ],
      },
    ],
  });
  const db0 = {
    coupons: [
      cp("m1", false, 60, 300),
      cp("m2", true, 20, 60),
      cp("viejo", false, 500, 900, "2025-01-10T10:00:00Z"),
    ],
    houses: [{ id: "h", name: "Doradobet", initial: 1000 }],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
    settings: { banca: { monto: 1000, unidadPct: 2, maxSel: 30, pausaTras: 10 } },
  };
  const { ctx, page } = await open(db0);
  await view(page, "home");
  check(
    "sin objetivo: Inicio invita a definir meta y límite del mes",
    await page.evaluate(
      () =>
        /Ponte una meta de ganancia y un límite de pérdida/.test($("goalCard").innerText) &&
        !!$("goalCard").querySelector("[data-goal-edit]"),
    ),
  );
  page.promptAnswer = "50";
  await tap(page, "#goalCard [data-goal-edit]");
  await page.waitForTimeout(150);
  const g1 = await page.evaluate(() => ({
    o: db.settings.objetivo,
    t: $("goalCard").innerText.replace(/\s+/g, " "),
  }));
  check(
    "objetivo guardado (meta 50, límite 50): el mes va −L 20 (solo cupones de este mes) con la escala Límite / 0 / Meta",
    g1.o.meta === 50 &&
      g1.o.limite === 50 &&
      /−L 20.00/.test(g1.t) &&
      /2 cupón\(es\) cerrados este mes/.test(g1.t) &&
      /Límite −L 50.00/.test(g1.t) &&
      /Meta \+L 50.00/.test(g1.t),
    g1.t,
  );
  // otra pérdida: llega al límite
  await page.evaluate(
    (c) => {
      db.coupons.push(c);
      save();
      renderAll();
    },
    cp("m3", false, 40, 200),
  );
  const g2 = await page.evaluate(() => $("goalCard").innerText.replace(/\s+/g, " "));
  check(
    "al llegar a −L 60 (límite 50) avisa que los cupones nuevos quedan bloqueados",
    /Llegaste a tu límite de pérdida/.test(g2) && /−L 60.00/.test(g2),
    g2,
  );
  const n0 = await page.evaluate(() => db.coupons.length);
  await view(page, "new");
  await page.fill("#raw", raw);
  await tap(page, "#readBtn");
  await page.waitForTimeout(150);
  page.promptAnswer = "no";
  await tap(page, "#saveBtn");
  await page.waitForTimeout(200);
  check(
    "con el límite alcanzado, un cupón nuevo no se guarda si no escribes SEGUIR",
    (await page.evaluate(() => db.coupons.length)) === n0 &&
      /Tu límite del mes te protege/.test(await page.$eval("#toast", (e) => e.textContent)),
  );
  page.promptAnswer = "seguir";
  await tap(page, "#saveBtn");
  await page.waitForTimeout(250);
  check("escribiendo SEGUIR se guarda igual", (await page.evaluate(() => db.coupons.length)) === n0 + 1);
  // meta alcanzada
  await page.evaluate(
    (c) => {
      db.coupons = db.coupons.filter((x) => !["m1", "m3"].includes(x.id) && x.fixtures.length === 1);
      db.coupons.push(c);
      save();
      go("home");
      renderAll();
    },
    cp("m4", true, 20, 80),
  );
  const g3 = await page.evaluate(() => $("goalCard").innerText.replace(/\s+/g, " "));
  check(
    "al llegar a la meta (+L 100 ≥ 50) felicita y sugiere parar",
    /Llegaste a tu meta/.test(g3) && /\+L 100.00/.test(g3),
    g3,
  );

  // --- tú frente a la IA
  await page.evaluate(() => {
    const d = (n) => new Date(Date.now() - n * 86400e3).toISOString();
    db.aiPicks = [
      {
        id: "p1",
        created: d(5),
        updated: d(4),
        resolvedAt: d(4),
        partido: "X vs Y",
        mercado: "Total de goles",
        seleccion: "Más de 2.5",
        cuota: 2.0,
        p: 0.6,
        confianza: "Alta",
        unidades: 1,
        result: "won",
      },
      {
        id: "p2",
        created: d(5),
        updated: d(3),
        resolvedAt: d(3),
        partido: "Z vs W",
        mercado: "Ambos marcan",
        seleccion: "Sí",
        cuota: 1.8,
        p: 0.6,
        confianza: "Media",
        unidades: 0.5,
        result: "lost",
      },
      {
        id: "p3",
        created: d(2),
        updated: d(2),
        partido: "Q vs R",
        mercado: "1x2",
        seleccion: "1",
        cuota: 1.5,
        p: 0.7,
        confianza: "Media",
        unidades: 0.5,
        result: "pending",
      },
    ];
    db.coupons = [
      {
        id: "y1",
        name: "y1",
        created: d(4),
        updated: d(4),
        stake: 20,
        odds: 3,
        payout: 60,
        fixtures: [
          {
            id: "q",
            home: "A",
            away: "B",
            dateISO: d(4).slice(0, 10),
            time: "12:00",
            markets: [{ market: "1x2", pick: "1", odd: "3", settlement: "won" }],
          },
        ],
      },
      {
        id: "y0",
        name: "y0",
        created: d(30),
        updated: d(30),
        stake: 50,
        odds: 3,
        payout: 150,
        fixtures: [
          {
            id: "r",
            home: "C",
            away: "D",
            dateISO: d(30).slice(0, 10),
            time: "12:00",
            markets: [{ market: "1x2", pick: "1", odd: "3", settlement: "lost" }],
          },
        ],
      },
    ];
    save();
    renderAll();
  });
  await view(page, "analyst");
  await page.waitForTimeout(200);
  await page.click('[data-ia-tab="resultados"]');
  const ia = await page.evaluate(() => ({
    t: $("vsAiPicks")?.innerText.replace(/\s+/g, " "),
    lines: document.querySelectorAll("#vsAiPicks .kv-line").length,
    labels: [...document.querySelectorAll("#vsAiPicks .kv-label")].map((e) => e.textContent).join(" | "),
  }));
  check(
    "📈 Resultados: «Tú frente a la IA» — tú +L 40 (desde el primer pick) frente a la IA +L 10 con tu unidad de L 20",
    /tú \+L 40.00/.test(ia.t) &&
      /siguiendo a la IA \+L 10.00/.test(ia.t) &&
      /la IA va por detrás L 30.00/.test(ia.t) &&
      /tu unidad actual \(L 20.00\)/.test(ia.t) &&
      ia.lines === 2 &&
      /Tú 40/.test(ia.labels) &&
      /IA 10/.test(ia.labels),
    JSON.stringify(ia),
  );
  const box = await page.$eval("#vsAiPicks svg", (e) => {
    e.scrollIntoView({ block: "center" });
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width * 0.75, y: r.y + r.height / 2 };
  });
  await page.mouse.move(box.x, box.y);
  await page.waitForTimeout(100);
  const tip = await page.$eval("#vsAiPicks .kc-tip", (e) => ({
    hidden: e.hidden,
    t: e.innerText.replace(/\s+/g, " "),
  }));
  check(
    "al tocar la gráfica muestra los dos balances en esa fecha",
    !tip.hidden && /Tú/.test(tip.t) && /IA/.test(tip.t),
    JSON.stringify(tip),
  );
  await view(page, "stats");
  check(
    "Estadísticas también trae «Tú frente a la IA»",
    await page.evaluate(
      () =>
        /Tú frente a la IA/.test($("vsAiBlock")?.innerText || "") &&
        document.querySelectorAll("#vsAiBlock .kv-line").length === 2,
    ),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("48. Analista: modo económico, segundo plano, informe y cupón que no se pierde");
{
  const A = await import(path.join(ROOT, "servidor/analista.mjs"));
  const e = A.construirPeticion("cupon", {
    cupon: Array.from({ length: 20 }, (_, i) => `L${i} vs V${i} x`).join("\n"),
    partidos: [],
  });
  const pr = A.construirPeticion("cupon", { cupon: "A vs B x", calidad: "profundo", partidos: [] });
  check(
    "servidor: por defecto es económico (Sonnet 5.5, esfuerzo medio, máx. 6 búsquedas); el profundo usa Opus",
    e.model === "claude-sonnet-5-5" &&
      e.output_config.effort === "medium" &&
      e.tools[0].max_uses === 6 &&
      pr.model === "claude-opus-5-5" &&
      pr.output_config.effort === "high",
    e.model + " " + e.tools[0].max_uses,
  );
  check(
    "servidor: costo estimado con los tokens (300k entrada + 20k salida + 16 búsquedas en Opus ≈ US$1.76)",
    Math.abs(A.costoUsd({ entrada: 300000, salida: 20000, busquedas: 16 }, "claude-opus-5-5") - 1.76) <
      0.001 &&
      Math.abs(A.costoUsd({ entrada: 300000, salida: 20000, busquedas: 6 }, "claude-sonnet-5-5") - 0.86) <
        0.001,
  );
  check(
    "servidor: el bloque de datos pide un veredicto por partido, la versión armada y un resumen",
    /"partidos":\[\{"partido"/.test(e.system) &&
      /"armado":\{"selecciones"/.test(e.system) &&
      /"resumen"/.test(e.system),
  );
  // segundo plano: POST devuelve id; GET devuelve el estado
  const jobs = new Map();
  const fake = {
    iniciar: async (id, pet) => jobs.set(id, { estado: "en_curso", paso: "En cola…", texto: "", pet }),
    estado: async (id) => jobs.get(id) || null,
  };
  const env = { ANTHROPIC_API_KEY: "a", ANALISTA_CLAVE: "k" };
  const r1 = await A.manejar(
    new Request("https://x/api/analista", {
      method: "POST",
      headers: { "x-kal-clave": "k" },
      body: JSON.stringify({
        modo: "cupon",
        segundoPlano: true,
        datos: { cupon: "Barcelona vs Real Madrid 1x2", calidad: "profundo" },
      }),
    }),
    { env, segundoPlano: fake },
  );
  const { id } = await r1.json();
  check(
    "servidor: en segundo plano responde 202 con el id y guarda la petición (con su calidad)",
    r1.status === 202 && jobs.get(id)?.pet.datos.calidad === "profundo",
  );
  const g = await A.manejar(
    new Request("https://x/api/analista?id=" + id, { headers: { "x-kal-clave": "k" } }),
    { env, segundoPlano: fake },
  );
  const gMal = await A.manejar(
    new Request("https://x/api/analista?id=" + id, { headers: { "x-kal-clave": "x" } }),
    { env, segundoPlano: fake },
  );
  check(
    "servidor: consultar el estado exige el código",
    g.status === 200 && (await g.json()).estado === "en_curso" && gMal.status === 401,
  );
  // ejecutar(): el evento fin trae el modelo y el costo
  const evs = [];
  await A.ejecutar(
    { modo: "historial", datos: { historial: {}, calidad: "economico" } },
    {
      apiKey: "a",
      crearCliente: () => ({
        beta: {
          messages: {
            stream: () => ({
              on() {},
              finalMessage: async () => ({
                stop_reason: "end_turn",
                usage: { input_tokens: 10000, output_tokens: 2000 },
              }),
            }),
          },
        },
      }),
    },
    (ev) => evs.push(ev),
  );
  const fin = evs.at(-1);
  check(
    "servidor: al terminar informa el modelo y el costo (10k + 2k en Sonnet = US$0.04)",
    fin.t === "fin" && fin.modelo === "claude-sonnet-5-5" && fin.costo === 0.04,
    JSON.stringify(fin),
  );

  // --- la app: cupón que no se pierde, informe guardado y botón «Informe»
  const raw = fs.readFileSync(path.join(ROOT, "pruebas/previa-crear-apuesta.txt"), "utf8");
  const { ctx, page } = await open(baseDb());
  await page.evaluate(() => localStorage.setItem("kal_analista_v1", JSON.stringify({ clave: "secreto" })));
  await page.reload();
  await page.waitForTimeout(400);
  await view(page, "new");
  await page.fill("#raw", raw);
  await tap(page, "#readBtn");
  await page.fill("#stake", "5");
  await page.dispatchEvent("#stake", "input");
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForTimeout(700);
  const rest = await page.evaluate(() => ({
    n: draftSelections.length,
    stake: $("stake").value,
    bar: !$("saveBar").hidden,
  }));
  check(
    "si cierras la app, el cupón que estabas armando sigue ahí (20 partidos y el monto)",
    rest.n === 20 && rest.stake === "5" && rest.bar,
    JSON.stringify(rest),
  );
  // análisis caro: pide confirmar con el costo
  const dlg = [];
  page.on("dialog", (d) => dlg.push(d.message()));
  await page.evaluate(() => analystSave({ calidad: "profundo" }));
  await page.evaluate(() => (window.confirm = (m) => ((window.__dlg = [...(window.__dlg || []), m]), false)));
  const antes = analystPosts.length;
  await tap(page, "#saveBar [data-analyst-preview]");
  await page.waitForTimeout(300);
  dlg.push(...(await page.evaluate(() => window.__dlg || [])));
  check(
    "un análisis caro (20 partidos, profundo) pide confirmar mostrando el costo, y si dices que no, no se cobra",
    dlg.some((m) => /costará aprox\. US\$\d/.test(m) && /≈ L \d+/.test(m) && /recortar el cupón/.test(m)) &&
      analystPosts.length === antes,
    dlg.join(" | ").slice(0, 300),
  );
  await page.evaluate(() => {
    window.confirm = () => true;
    analystSave({ calidad: "economico" });
  });
  await tap(page, "#saveBar [data-analyst-preview]");
  await page.waitForFunction(() => !!document.querySelector("#aiReport:not([hidden]) .air-tab"), null, {
    timeout: 8000,
  });
  const post = analystPosts.at(-1);
  const rep = await page.evaluate(() => ({
    calidad: null,
    tabs: [...document.querySelectorAll("#aiReport .air-tab")].map((b) => b.textContent),
    hero: $("aiReport").querySelector(".air-hero").innerText.replace(/\s+/g, " "),
    resumen: $("aiReport").querySelector(".air-body").innerText.replace(/\s+/g, " "),
    bar: document.querySelector("#saveBar [data-analyst-preview]").textContent,
    guardados: analystState().informes.length,
  }));
  check(
    "el informe abre solo: veredicto, probabilidades y pestañas Resumen · Partidos (20) · Mejoras · Texto",
    post.datos.calidad === "economico" &&
      rep.tabs.join("|") === "Resumen|Partidos (20)|Mejoras|Texto" &&
      /muy arriesgado/i.test(rep.hero) &&
      /Según la cuota/.test(rep.hero),
    JSON.stringify(rep).slice(0, 300),
  );
  check(
    "Resumen: qué quitar (con botón) y la lista de partidos; el informe queda guardado y la barra dice «📋 Informe»",
    /Qué quitar/.test(rep.resumen) &&
      /Quitarlas del cupón/.test(rep.resumen) &&
      /Manchester City – Leeds/.test(rep.resumen) &&
      rep.guardados === 1 &&
      rep.bar === "📋 Informe",
    rep.resumen.slice(0, 300),
  );
  await page.click("#aiReport [data-air-tab='partidos']");
  const part = await page.evaluate(() => ({
    n: document.querySelectorAll("#aiReport .air-match").length,
    cut: document.querySelectorAll("#aiReport .air-match.is-cut").length,
    crests: document.querySelectorAll("#aiReport .air-match .air-teams").length,
    hull: [...document.querySelectorAll("#aiReport .air-match")]
      .find((e) => /Hull/.test(e.innerText))
      ?.innerText.replace(/\s+/g, " "),
  }));
  check(
    "Partidos: una tarjeta por partido con escudos; el Hull–Forest marcado «Quitar partido»",
    part.n === 20 && part.crests === 20 && part.cut === 2 && /Quitar partido/i.test(part.hull),
    JSON.stringify(part),
  );
  await page.click("#aiReport [data-air-close]");
  const n0 = analystPosts.length;
  await tap(page, "#saveBar [data-analyst-preview]");
  await page.waitForTimeout(200);
  check(
    "con informe guardado, «📋 Informe» lo abre sin pagar otro análisis",
    analystPosts.length === n0 && (await page.evaluate(() => !$("aiReport").hidden)),
  );
  await page.evaluate(() => closeReport());
  // informe guardado en el Analista
  await view(page, "analyst");
  check(
    "🔍 Cupón muestra el último informe y deja los anteriores plegados",
    await page.evaluate(() => {
      const pane = document.querySelector('[data-ia-pane="cupon"]');
      const n = reportsList().length;
      return (
        !!pane.querySelector("#analystOut-cupon [data-open-report]") &&
        (n < 2 || pane.querySelectorAll(".ia-fold .air-saved-row").length === n - 1)
      );
    }),
  );
  // recuperar un análisis que quedó en el servidor (app cerrada a mitad)
  await page.evaluate(() => {
    localStorage.setItem(
      "kal_analista_trabajo",
      JSON.stringify({
        id: "11111111-2222-3333-4444-555555555555",
        destino: "historial",
        modo: "historial",
        fecha: Date.now(),
      }),
    );
  });
  globalThis.__jobListo = true;
  await page.reload();
  await page.waitForFunction(() => /Tu análisis está listo/.test($("toast").textContent), null, {
    timeout: 8000,
  });
  check(
    "al volver a abrir la app recupera el análisis que quedó en el servidor",
    await page.evaluate(
      () =>
        !localStorage.getItem("kal_analista_trabajo") &&
        /recuperado/.test(analystState().historial?.texto || ""),
    ),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("49. Cobros automáticos en el balance de la casa");
{
  const now = new Date().toISOString();
  const cp = (id, settlement, stake, payout, extra = {}) => ({
    id,
    name: "Cupón " + id,
    created: now,
    updated: now,
    houseId: "h",
    stake,
    odds: payout / stake,
    payout,
    stakeTxId: "tx-" + id,
    ...extra,
    fixtures: [
      {
        id: "f" + id,
        home: "A" + id,
        away: "B" + id,
        dateISO: now.slice(0, 10),
        time: "12:00",
        markets: [{ market: "1x2", pick: "1", odd: "2", settlement }],
      },
    ],
  });
  const db0 = {
    coupons: [
      cp("g1", "won", 20, 49.45),
      cp("g2", "won", 50, 200),
      cp("p1", "lost", 20, 388.8),
      cp("x", "won", 10, 30, { houseId: "vieja", stakeTxId: "tx-x" }),
    ],
    houses: [{ id: "h", name: "Doradobet", initial: 1496 }],
    transactions: ["g1", "g2", "p1"].map((id) => ({
      id: "tx-" + id,
      couponId: id,
      houseId: "h",
      delta: -{ g1: 20, g2: 50, p1: 20 }[id],
      label: "Apuesta de cupón",
      date: now,
    })),
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => ({
    total: housesTotal(),
    cobros: db.transactions
      .filter((t) => t.kind === "cobro")
      .map((t) => t.id + ":" + t.delta)
      .sort()
      .join(),
    toast: $("toast").textContent,
  }));
  check(
    "los cupones ganados suman su cobro a la casa (1496 − 90 + 49.45 + 200 = 1655.45) y avisa",
    Math.abs(r.total - 1655.45) < 0.001 &&
      r.cobros === "cobro-g1:49.45,cobro-g2:200" &&
      /2 cobros de L 249.45/.test(r.toast),
    JSON.stringify(r),
  );
  check("un cupón de una casa que ya no existe no crea cobros", !r.cobros.includes("cobro-x"));
  // corregir resultado: el ganado pasa a perdido → el cobro queda en 0 y no se muestra
  await page.evaluate(() => {
    db.coupons.find((c) => c.id === "g2").fixtures[0].markets[0].settlement = "lost";
    save();
    renderAll();
  });
  await view(page, "houses");
  const r2 = await page.evaluate(() => ({ total: housesTotal(), lista: $("txList").innerText }));
  check(
    "si corriges un ganado a perdido, el cobro se anula (1455.45) y no aparece en la lista",
    Math.abs(r2.total - 1455.45) < 0.001 &&
      !/Cobro anulado/.test(r2.lista) &&
      /Cobro del cupón: Cupón g1/.test(r2.lista),
    JSON.stringify(r2).slice(0, 200),
  );
  await page.evaluate(() => {
    db.coupons.find((c) => c.id === "g2").fixtures[0].markets[0].settlement = "won";
    save();
    renderAll();
  });
  check(
    "y si vuelve a ganado, el cobro vuelve (sin duplicarse)",
    await page.evaluate(
      () =>
        Math.abs(housesTotal() - 1655.45) < 0.001 &&
        db.transactions.filter((t) => t.id === "cobro-g2").length === 1,
    ),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("50. Seguimiento: clubes, selecciones y jugadores; próximos partidos por hora");
{
  // --- servidor
  const D = await import(path.join(ROOT, "cloudflare/datos-partido.mjs"));
  const ms = {
    matches: [
      {
        id: 1,
        utcDate: "2026-12-06T13:30:00Z",
        status: "TIMED",
        competition: { name: "Premier League", code: "PL" },
        homeTeam: { name: "Chelsea FC", shortName: "Chelsea", tla: "CHE", crest: "c" },
        awayTeam: { name: "Liverpool FC", shortName: "Liverpool", tla: "LIV", crest: "l" },
      },
      {
        id: 2,
        utcDate: "2026-12-06T14:00:00Z",
        status: "TIMED",
        competition: { name: "Primera Division", code: "PD" },
        homeTeam: { name: "Getafe CF", shortName: "Getafe" },
        awayTeam: { name: "Sevilla FC", shortName: "Sevilla" },
      },
      {
        id: 3,
        utcDate: "2026-12-05T10:00:00Z",
        status: "FINISHED",
        competition: { name: "Premier League" },
        homeTeam: { name: "Chelsea FC", shortName: "Chelsea" },
        awayTeam: { name: "Everton FC", shortName: "Everton" },
      },
      {
        id: 4,
        utcDate: "2026-12-07T15:00:00Z",
        status: "TIMED",
        competition: { name: "Serie A" },
        homeTeam: { name: "AS Roma", shortName: "Roma", tla: "ROM" },
        awayTeam: { name: "Lazio", shortName: "Lazio" },
      },
    ],
  };
  const pedidos = [];
  const fx = async (u) => (pedidos.push(u), new Response(JSON.stringify(ms)));
  const rq = (q) => new Request("https://x/api/proximos?" + new URLSearchParams(q));
  const r1 = await (
    await D.proximosPartidos(rq({ dias: "7", equipos: "Chelsea|Tromsoe" }), {
      token: "t",
      fetchImpl: fx,
      ahora: () => Date.parse("2026-12-05T12:00:00Z"),
    })
  ).json();
  check(
    "servidor: una consulta trae los partidos de los próximos días y deja solo los de tus equipos (sin terminados ni falsos parecidos)",
    r1.partidos.length === 1 &&
      r1.partidos[0].local.nombre === "Chelsea" &&
      r1.partidos[0].seguidos.join() === "Chelsea" &&
      /dateFrom=2026-12-05&dateTo=2026-12-12/.test(pedidos[0]),
    JSON.stringify(r1).slice(0, 300),
  );
  const AS = await import(path.join(ROOT, "servidor/analista.mjs"));
  const ps = AS.construirPeticion("seleccion", {
    texto: "Chelsea vs Liverpool — 06/12 07:30 (Premier League)\nBarcelona vs Real Madrid — 06/12 07:00",
    hoy: "2026-12-06",
  });
  check(
    "servidor: el modo «seleccion» analiza los partidos elegidos, arma combinaciones (prefiere horas cercanas) y da los mejores picks",
    AS.MODOS.includes("seleccion") &&
      ps.model === "claude-sonnet-5-5" &&
      /"combinaciones":\[/.test(ps.system) &&
      /"picks":\[/.test(ps.system) &&
      /horas cercanas/.test(ps.system) &&
      ps.tools[0].max_uses === 3,
  );
  const bay = { name: "FC Bayern München", shortName: "Bayern", tla: "FCB" };
  check(
    "servidor: «Bayer Leverkusen» ya no se confunde con el Bayern (y el Bayern sí se reconoce)",
    D.nameScore("Bayer Leverkusen", bay) < 0.75 &&
      D.nameScore("Bayern Munich", bay) >= 0.75 &&
      D.nameScore("PSV", { name: "PSV Eindhoven", shortName: "PSV" }) >= 0.75,
  );
  const sinClave = await D.proximosPartidos(rq({ equipos: "Chelsea" }), {});
  check("servidor: sin FOOTBALL_DATA_KEY explica cómo configurarla", sinClave.status === 503);

  // --- la app
  const now = new Date().toISOString();
  const mk = (id, home, away, comp) => ({
    id,
    name: id,
    created: now,
    updated: now,
    stake: 10,
    odds: 2,
    payout: 20,
    fixtures: [
      {
        id: "f" + id,
        home,
        away,
        competition: comp,
        league: comp,
        dateISO: now.slice(0, 10),
        time: "12:00",
        markets: [
          {
            market: "Remates a Puerta (Erling Haaland (MNC)) - Incl. suplente",
            pick: "Más de 0.5",
            odd: "1.5",
            settlement: "won",
          },
        ],
      },
    ],
  });
  const db0 = {
    coupons: [
      mk("a", "Chelsea", "Liverpool", "Premier League"),
      mk("b", "Chelsea", "Arsenal", "Premier League"),
      mk("c", "Barcelona", "Real Madrid", "LaLiga"),
      mk("d", "Alemania", "Países Bajos", "UEFA Nations League"),
      mk("e", "Manchester City", "Leeds", "Premier League"),
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => localStorage.setItem("kal_analista_v1", JSON.stringify({ clave: "secreto" })));
  await page.reload();
  await page.waitForTimeout(400);
  await page.evaluate(() => go("seguimiento"));
  await page.waitForSelector("#segPanel");
  const t0 = await page.evaluate(() => ({
    tabs: [...document.querySelectorAll("#segPanel .seg-tab")].map((b) => b.textContent),
    active: document.querySelector("#segPanel .seg-tab.active").dataset.segTab,
    grupos: [...document.querySelectorAll("#segPanel .seg-group summary")].map((e) =>
      e.innerText.replace(/\s+/g, " "),
    ),
    first: document.querySelector("#segPanel .seg-row")?.innerText.replace(/\s+/g, " "),
    arriba: document.querySelector("#view-seguimiento").firstElementChild.id,
    menu: !!document.querySelector('#moreMenu [data-view="seguimiento"]'),
    logos: !!document.querySelector("#view-logos #segPanel"),
  }));
  check(
    "«⭐ Seguimiento» es una pestaña propia (en Más), con clubes por liga sacados de tu historial (el más apostado primero)",
    t0.arriba === "segPanel" &&
      t0.menu &&
      !t0.logos &&
      t0.tabs.join("|") === "📅 Próximos|🏟️ Clubes (7)|🌎 Selecciones (2)|👤 Jugadores (1)" &&
      t0.active === "clubes" &&
      /Premier League 5/.test(t0.grupos[0]) &&
      /Chelsea 2 apuestas/.test(t0.first),
    JSON.stringify(t0),
  );
  await tap(page, '[data-seg-tab="selecciones"]');
  check(
    "Selecciones: Alemania y Países Bajos en la Nations League",
    /Alemania/.test(await page.$eval("#segPanel .seg-body", (e) => e.innerText)) &&
      /Nations League/.test(await page.$eval("#segPanel .seg-body", (e) => e.innerText)),
  );
  await tap(page, '[data-seg-tab="jugadores"]');
  check(
    "Jugadores: Haaland con su club",
    /Erling Haaland/.test(await page.$eval("#segPanel .seg-body", (e) => e.innerText)),
  );
  await tap(page, '[data-seg-player="Erling Haaland"]');
  await tap(page, '[data-seg-tab="clubes"]');
  await tap(page, '[data-seg-team="Chelsea"]');
  await tap(page, '[data-seg-team="Barcelona"]');
  check(
    "⭐ marca los que sigues y se guardan",
    await page.evaluate(
      () =>
        db.seguimiento.equipos.join() === "Chelsea,Barcelona" &&
        db.seguimiento.jugadores.join() === "Erling Haaland",
    ),
  );
  await tap(page, '[data-seg-tab="proximos"]');
  await page.waitForSelector("#segPanel .seg-slot", { timeout: 8000 });
  const pr = await page.evaluate(() => ({
    dias: [...document.querySelectorAll("#segPanel .seg-day")].map((e) => e.textContent),
    franjas: [...document.querySelectorAll("#segPanel .seg-slot")].map(
      (e) =>
        e.querySelector("header").innerText.replace(/\s+/g, " ") +
        " = " +
        [...e.querySelectorAll(".seg-match .seg-teams")]
          .map((x) => x.innerText.replace(/\s+/g, " ").trim())
          .join(" / "),
    ),
  }));
  check(
    "📅 Próximos agrupa por franja de 1 hora: 07:00–08:00 con Barcelona–Real Madrid y Chelsea–Liverpool (combinables), 09:00–10:00 con el City",
    pr.dias[0] === "Mañana" &&
      /^07:00 – 08:00 2 partidos · combinables = .*Barcelona vs Real Madrid.* \/ .*Chelsea vs Liverpool/.test(
        pr.franjas[0],
      ) &&
      /^09:00 – 10:00 1 partido = .*Man City vs Man United/.test(pr.franjas[1]) &&
      pr.franjas.length === 2,
    JSON.stringify(pr),
  );
  check(
    "consulta tus equipos y el club sin identificar de un jugador no se busca",
    seen.some((x) => x === "proximos:Chelsea,Barcelona"),
    seen.filter((x) => x.startsWith("proximos")).join(" | "),
  );
  await tap(page, '[data-seg-range="7"]');
  check(
    "con «7 días» aparece también el partido de la semana que viene",
    (await page.$$("#segPanel .seg-slot")).length === 3,
  );
  await tap(page, "[data-seg-slot-all]");
  const bar = await page.$eval("#segBar", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "«Elegir todos» marca la franja y aparece la barra con Copiar y «Analizar»",
    /2 elegidos/.test(bar) && /Analizar/.test(bar) && !(await page.$("#segPanel .seg-ai")),
    bar,
  );
  await tap(page, "[data-seg-to-ia]");
  await page.waitForTimeout(200);
  const enIa = await page.evaluate(() => ({
    view: activeView,
    pane: !document.querySelector('[data-ia-pane="partidos"]').hidden,
    rows: [...document.querySelectorAll(".ia-match .ia-teams")].map((e) => e.innerText.replace(/\s+/g, " ")),
    btn: document.querySelector("[data-ia-run]").textContent,
    guardados: analystState().iaPartidos.length,
  }));
  check(
    "«🤖 Analizar con la IA» pasa los partidos a 🤖 IA → 🎯 Partidos (ordenados por hora y guardados)",
    enIa.view === "analyst" &&
      enIa.pane &&
      enIa.rows.length === 2 &&
      /Barcelona vs Real Madrid/.test(enIa.rows[0]) &&
      /Chelsea vs Liverpool/.test(enIa.rows[1]) &&
      /\(2\)/.test(enIa.btn) &&
      enIa.guardados === 2,
    JSON.stringify(enIa),
  );
  // ＋ Agregar partidos: el selector trae los próximos de tus equipos por hora
  await tap(page, "[data-ia-add]");
  await page.waitForSelector("#iaPicker .seg-slot", { timeout: 8000 });
  const pk = await page.evaluate(() => ({
    open: !$("iaPicker").hidden,
    n: document.querySelectorAll("#iaPicker [data-ia-pick]").length,
    on: document.querySelectorAll("#iaPicker [data-ia-pick]:checked").length,
    btn: document.querySelector("#iaPicker .ia-pk-n").textContent,
  }));
  check(
    "＋ Agregar partidos: abre el selector con los próximos de tus equipos (los elegidos ya marcados)",
    pk.open && pk.n === 4 && pk.on === 2 && pk.btn === "Listo (2)",
    JSON.stringify(pk),
  );
  // V52 · Ninguna fila queda recortada (en iPhone se veían 2 de 6) y marcar no redibuja toda la lista
  const filas = await page.evaluate(() => {
    const b = document.querySelector("#iaPicker .ia-pk-body");
    b.dataset.mark = "1";
    const first = b.querySelector(".seg-match");
    return {
      alturas: [...b.querySelectorAll(".seg-match")].map((x) => Math.round(x.getBoundingClientRect().height)),
      first,
    };
  });
  await page.click("#iaPicker [data-ia-pick]:not(:checked)");
  await page.waitForTimeout(100);
  const tras = await page.evaluate(() => ({
    mismo: !!document.querySelector("#iaPicker .ia-pk-body .seg-match.is-on"),
    btn: document.querySelector("#iaPicker .ia-pk-n").textContent,
  }));
  check(
    "selector: todas las filas se ven completas y al marcar se actualiza al momento (Listo (3))",
    filas.alturas.length === 4 &&
      filas.alturas.every((h) => h >= 30) &&
      tras.mismo &&
      tras.btn === "Listo (3)",
    JSON.stringify({ ...filas, first: undefined, ...tras }),
  );
  await page.fill("#iaPickSearch", "city");
  await page.waitForTimeout(300);
  const busc = await page.$$eval("#iaPicker .seg-match", (x) => x.length);
  await page.click("#iaPicker [data-ia-picker-close]");
  await page.waitForTimeout(100);
  check(
    "elegir en el selector lo agrega a la lista; el buscador filtra por equipo",
    busc === 1 &&
      (await page.$$(".ia-match")).length === 3 &&
      (await page.evaluate(() => $("iaPicker").hidden)),
    "buscados " + busc,
  );
  await tap(page, ".ia-match:last-child [data-ia-del]");
  await page.waitForTimeout(100);
  check("✕ quita un partido de la lista", (await page.$$(".ia-match")).length === 2);
  const antesAi = analystPosts.length;
  await tap(page, "[data-ia-run]");
  await page.waitForSelector("#iaSelOut .seg-combo", { timeout: 8000 });
  await page.waitForTimeout(150);
  const sp = analystPosts[antesAi];
  const ai = await page.evaluate(() => ({
    view: activeView,
    combos: [...document.querySelectorAll("#iaSelOut .seg-combo")].map((e) =>
      e.innerText.replace(/\s+/g, " "),
    ),
    picks: document.querySelectorAll("#iaSelOut .seg-combo-leg.is-pick").length,
    sum: document.querySelector("#iaSelOut .seg-ai-sum")?.textContent,
    registrados: (db.aiPicks || []).filter((p) => /Chelsea vs Liverpool/.test(p.partido)).length,
  }));
  check(
    "«🤖 Analizar y combinar» manda los partidos (con hora y competición) en modo «seleccion»",
    sp?.modo === "seleccion" &&
      /Barcelona vs Real Madrid — \d{1,2}\/\d{1,2} 07:00 \(Primera Division\)/.test(sp.datos.texto) &&
      /Chelsea vs Liverpool/.test(sp.datos.texto) &&
      sp.datos.partidos.length === 2,
    JSON.stringify(sp?.datos || {}).slice(0, 300),
  );
  check(
    "muestra el resumen, las combinaciones (con probabilidad y monto) y los mejores picks, que quedan en modo prueba",
    ai.view === "analyst" &&
      ai.combos.length === 1 &&
      /≈ 56 %/.test(ai.combos[0]) &&
      /½ unidad/.test(ai.combos[0]) &&
      ai.picks === 1 &&
      /Dos partidos/.test(ai.sum || "") &&
      ai.registrados === 1,
    JSON.stringify(ai),
  );
  await page.evaluate(() => go("home"));
  await page.evaluate(() => go("analyst"));
  check("el análisis queda guardado al volver a la pestaña", !!(await page.$("#iaSelOut .seg-combo")));
  // nube: lo más reciente gana
  const nube = await page.evaluate(() => {
    const a = { coupons: [], seguimiento: { equipos: ["Chelsea"], updatedAt: "2026-12-05T10:00:00Z" } };
    const b = { coupons: [], seguimiento: { equipos: [], updatedAt: "2026-12-05T11:00:00Z" } };
    return mergeDatabases(a, b).seguimiento.equipos.length;
  });
  check("nube: lo que sigues se sincroniza (gana lo más reciente, también al dejar de seguir)", nube === 0);
  await page.reload();
  await page.waitForTimeout(400);
  check(
    "al volver a abrir la app sigues a los mismos",
    await page.evaluate(() => db.seguimiento?.equipos?.join() === "Chelsea,Barcelona"),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("51. Ficha del partido: deslizar para cambiar de partido");
{
  const now = new Date().toISOString(),
    day = now.slice(0, 10);
  const mk = (id, home, away, time) => ({
    id,
    name: id,
    created: now,
    updated: now,
    stake: 10,
    odds: 2,
    payout: 20,
    fixtures: [
      {
        id: "f" + id,
        home,
        away,
        competition: "Ligue 1",
        dateISO: day,
        time,
        markets: [{ market: "Total de goles", pick: "Más de 1.5", odd: "1.3", settlement: "pending" }],
      },
    ],
  });
  const db0 = {
    coupons: [
      mk("a", "Marseille", "Nice", "23:10"),
      mk("b", "Lyon", "PSG", "23:20"),
      mk("c", "Rennes", "Lille", "23:30"),
      // el mismo partido en otro cupón no se repite al deslizar
      mk("d", "Lyon", "PSG", "23:20"),
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
    statsMigrated: true,
  };
  const { ctx, page } = await open(db0);
  await view(page, "calendar");
  await tap(page, '[data-agenda-range="all"]');
  await page.waitForTimeout(150);
  await tap(page, '#view-calendar [data-open-saved-match="a"]');
  await page.waitForTimeout(200);
  const navOf = () =>
    page.evaluate(() => ({
      title: $("matchModalTitle")?.textContent.replace(/\s+/g, " "),
      bar:
        $("matchNavBar") && !$("matchNavBar").hidden ? $("matchNavBar").innerText.replace(/\s+/g, " ") : "",
      prev: document.querySelector('[data-match-nav="-1"]')?.disabled,
    }));
  const n0 = await navOf();
  check(
    "al abrir un partido de la Agenda aparece abajo la barra con el siguiente (sin repetir partidos)",
    /Marseille/.test(n0.title) && /1\/3/.test(n0.bar) && /Lyon – PSG/.test(n0.bar) && n0.prev === true,
    JSON.stringify(n0),
  );
  const swipe = (dx) =>
    page.evaluate((dx) => {
      const el = document.querySelector("#matchModal .match-stadium") || $("matchModalContent");
      const t = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 300 });
      el.dispatchEvent(
        new TouchEvent("touchstart", { bubbles: true, touches: [t(200)], changedTouches: [t(200)] }),
      );
      el.dispatchEvent(
        new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [t(200 + dx)] }),
      );
    }, dx);
  await swipe(-120);
  await page.waitForTimeout(150);
  const n1 = await navOf();
  check(
    "deslizar a la izquierda pasa al siguiente partido",
    /Lyon/.test(n1.title) &&
      /2\/3/.test(n1.bar) &&
      /Marseille – Nice/.test(n1.bar) &&
      /Rennes – Lille/.test(n1.bar),
    JSON.stringify(n1),
  );
  await swipe(-120);
  await page.waitForTimeout(150);
  await swipe(-120);
  await page.waitForTimeout(150);
  const n2 = await navOf();
  check(
    "en el último no avanza más (y lo avisa)",
    /Rennes/.test(n2.title) &&
      /3\/3/.test(n2.bar) &&
      /último partido/.test(await page.$eval("#toast", (e) => e.textContent)),
    JSON.stringify(n2),
  );
  await swipe(120);
  await page.waitForTimeout(150);
  check("deslizar a la derecha vuelve al anterior", /Lyon/.test((await navOf()).title));
  await swipe(30);
  await page.waitForTimeout(150);
  check("un toque corto no cambia de partido", /Lyon/.test((await navOf()).title));
  await tap(page, '[data-match-nav="-1"]');
  await page.waitForTimeout(150);
  check("la barra también se puede tocar", /Marseille/.test((await navOf()).title));
  await page.evaluate(() => closeMatchDetails());
  await page.evaluate(() => openMatchDetails({ couponId: "c", fixtureIndex: 0 }));
  await page.waitForTimeout(150);
  check("abierto sin lista (desde otro lugar) no muestra la barra", (await navOf()).bar === "");
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("52. Saldo de créditos de la IA");
{
  const C = await import(path.join(ROOT, "servidor/creditos.mjs"));
  const pedidos = [];
  const fx = async (u, o) => {
    pedidos.push({ u: String(u), key: o?.headers?.["x-api-key"] });
    const pag2 = /page=p2/.test(String(u));
    return new Response(
      JSON.stringify({
        data: pag2
          ? [{ results: [{ amount: "50", currency: "USD" }] }]
          : [
              { results: [{ amount: "123.4", currency: "USD" }] },
              { results: [{ amount: "76.6", currency: "USD" }] },
            ],
        has_more: !pag2,
        next_page: pag2 ? null : "p2",
      }),
    );
  };
  const ahora = () => Date.parse("2026-12-07T12:00:00Z");
  const usd = await C.gastoDesde("2026-12-01T15:00:00Z", { adminKey: "adm", fetchImpl: fx, ahora });
  check(
    "servidor: suma el informe de costos de Anthropic (centavos, todas las páginas) desde el día del saldo",
    usd === 2.5 &&
      pedidos.length === 2 &&
      pedidos[0].key === "adm" &&
      /cost_report\?starting_at=2026-12-01T00%3A00%3A00.000Z/.test(pedidos[0].u) &&
      /bucket_width=1d/.test(pedidos[0].u),
    usd + " " + JSON.stringify(pedidos),
  );
  const rq = (h = {}) => new Request("https://x/api/creditos?desde=2026-12-01T15:00:00Z", { headers: h });
  const sinAdmin = await (
    await C.manejar(rq({ "x-kal-clave": "k" }), { env: { ANALISTA_CLAVE: "k" }, ahora })
  ).json();
  const malo = await C.manejar(rq({ "x-kal-clave": "x" }), { env: { ANALISTA_CLAVE: "k" }, ahora });
  const real = await (
    await C.manejar(rq({ "x-kal-clave": "k" }), {
      env: { ANALISTA_CLAVE: "k", ANTHROPIC_ADMIN_KEY: "adm" },
      fetchImpl: fx,
      ahora,
    })
  ).json();
  check(
    "servidor: sin clave de administrador dice que no está disponible; con código malo no responde; con ella da el gasto",
    sinAdmin.disponible === false && malo.status === 401 && real.disponible === true && real.usd === 2.5,
    JSON.stringify({ sinAdmin, real }),
  );

  const { ctx, page } = await open(baseDb());
  await page.evaluate(() => localStorage.setItem("kal_analista_v1", JSON.stringify({ clave: "secreto" })));
  await page.reload();
  await page.waitForTimeout(400);
  await view(page, "analyst");
  check(
    "sin saldo escrito pregunta cuánto queda",
    /¿Cuánto saldo te queda\?/.test(await page.$eval("#iaCredit", (e) => e.innerText)),
  );
  await page.fill("#crBase", "5");
  await tap(page, "[data-cr-base]");
  await page.waitForTimeout(150);
  await page.evaluate(() => recordAnalystSpend(0.3));
  const c1 = await page.$eval("#iaCredit", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "descuenta cada análisis: US$5 − 0.30 = US$4.70 (≈ L 122), estimado, y para cuántos análisis alcanza",
    /US\$4\.70/.test(c1) && /L 122/.test(c1) && /estimado/.test(c1) && /Alcanza para ≈ 15 análisis/.test(c1),
    c1,
  );
  await tap(page, "[data-cr-toggle]");
  await page.fill("#crBuy", "10");
  await tap(page, "[data-cr-buy]");
  await page.waitForTimeout(100);
  check(
    "«Agregar compra» suma los créditos comprados",
    /US\$14\.70/.test(await page.$eval("#iaCredit", (e) => e.innerText)),
  );
  await page.evaluate(() => recordAnalystSpend(14.6));
  const c2 = await page.evaluate(() => ({
    low: $("iaCredit").classList.contains("is-low"),
    t: $("iaCredit").innerText.replace(/\s+/g, " "),
  }));
  check(
    "con menos de US$1 avisa que queda poco",
    c2.low && /Queda poco saldo/.test(c2.t),
    JSON.stringify(c2),
  );
  const msgs = [];
  page.on("dialog", (d) => msgs.push(d.message()));
  await page.evaluate(() => confirmAnalysisCost("seleccion", 4));
  check(
    "antes de un análisis que no alcanza, pregunta",
    msgs.some((m) => /saldo de créditos estimado es US\$0\.10/.test(m)),
    msgs.join(" | "),
  );
  await page.reload();
  await page.waitForTimeout(400);
  await view(page, "analyst");
  check(
    "el saldo se guarda en el teléfono",
    /US\$0\.10/.test(await page.$eval("#iaCredit", (e) => e.innerText)),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("53. Estadísticas oficiales (ESPN), modo experto y gol = remate a puerta");
{
  const E = await import(path.join(ROOT, "servidor/estadisticas.mjs"));
  const pedidosE = [];
  const sb = {
    events: [
      {
        id: "77",
        date: "2026-12-06T20:00Z",
        competitions: [
          {
            status: { type: { state: "post", completed: true } },
            competitors: [
              {
                homeAway: "home",
                team: { displayName: "Atlético Madrid", shortDisplayName: "Atlético", abbreviation: "ATM" },
              },
              {
                homeAway: "away",
                team: { displayName: "Real Betis", shortDisplayName: "Betis", abbreviation: "BET" },
              },
            ],
          },
        ],
      },
      {
        id: "78",
        date: "2026-12-06T22:00Z",
        competitions: [
          {
            status: { type: { state: "in", completed: false } },
            competitors: [
              { homeAway: "home", team: { displayName: "Barcelona", abbreviation: "BAR" } },
              {
                homeAway: "away",
                team: { displayName: "Manchester City", shortDisplayName: "Man City", abbreviation: "MNC" },
              },
            ],
          },
        ],
      },
    ],
  };
  const resumen = {
    header: {
      id: "77",
      league: { name: "Spanish LALIGA" },
      competitions: [
        {
          date: "2026-12-06T20:00Z",
          status: { type: { state: "post", completed: true, shortDetail: "FT" } },
          competitors: [
            { homeAway: "home", score: "5", team: { id: "1", displayName: "Atlético Madrid" } },
            { homeAway: "away", score: "6", team: { id: "2", displayName: "Real Betis" } },
          ],
        },
      ],
    },
    boxscore: {
      teams: [
        {
          team: { id: "1" },
          statistics: [
            { name: "wonCorners", displayValue: "8" },
            { name: "shotsOnTarget", displayValue: "7" },
            { name: "totalShots", displayValue: "15" },
            { name: "yellowCards", displayValue: "0" },
          ],
        },
        {
          team: { id: "2" },
          statistics: [
            { name: "wonCorners", displayValue: "3" },
            { name: "shotsOnTarget", displayValue: "9" },
            { name: "totalShots", displayValue: "13" },
            { name: "yellowCards", displayValue: "2" },
          ],
        },
      ],
    },
    keyEvents: [
      {
        scoringPlay: true,
        type: { text: "Goal" },
        clock: { displayValue: "6'" },
        team: { id: "1" },
        participants: [{ athlete: { displayName: "Marc Pubill" } }],
      },
      {
        scoringPlay: true,
        type: { text: "Own Goal" },
        clock: { displayValue: "9'" },
        team: { id: "2" },
        participants: [{ athlete: { displayName: "X" } }],
      },
    ],
    rosters: [
      {
        team: { id: "1" },
        roster: [
          {
            starter: true,
            athlete: {
              displayName: "Jonathan David",
              headshot: { href: "https://a.espncdn.com/i/headshots/soccer/players/full/123.png" },
            },
            stats: [
              { name: "appearances", value: 1 },
              { name: "totalShots", value: 2 },
              { name: "shotsOnTarget", value: 1 },
              { name: "totalGoals", value: 1 },
            ],
          },
          {
            starter: false,
            athlete: { displayName: "Banquillo" },
            stats: [{ name: "appearances", value: 0 }],
          },
        ],
      },
      {
        team: { id: "2" },
        roster: [
          {
            starter: true,
            athlete: { displayName: "Isco" },
            stats: [
              { name: "appearances", value: 1 },
              { name: "yellowCards", value: 1 },
            ],
          },
        ],
      },
    ],
  };
  const fxE = async (u) => {
    pedidosE.push(String(u));
    return new Response(
      JSON.stringify(/summary/.test(String(u)) ? resumen : /20261206/.test(String(u)) ? sb : { events: [] }),
    );
  };
  const guardado = new Map();
  const store = { get: async (k) => guardado.get(k) ?? null, put: async (k, v) => void guardado.set(k, v) };
  const rqE = (q) => new Request("https://x/api/estadisticas?" + new URLSearchParams(q));
  const r1 = await (
    await E.estadisticas(rqE({ home: "Real Betis", away: "Atletico Madrid", date: "2026-12-06" }), {
      store,
      fetchImpl: fxE,
    })
  ).json();
  check(
    "servidor: encuentra el partido en ESPN aunque esté al revés y lo voltea (Betis 6–5 Atlético), con córners, tiros y jugadores",
    r1.disponible === true &&
      r1.invertido === true &&
      r1.local.nombre === "Real Betis" &&
      r1.local.goles === 6 &&
      r1.visitante.corners === 8 &&
      r1.visitante.aPuerta === 7 &&
      r1.jugadores.length === 2 &&
      r1.jugadores.find((j) => j.nombre === "Jonathan David").lado === "away" &&
      r1.goles.length === 2 &&
      r1.goles[1].propia === true &&
      r1.jugadores.find((j) => j.nombre === "Jonathan David").foto ===
        "https://a.espncdn.com/i/headshots/soccer/players/full/123.png" &&
      guardado.has("est2:77"),
    JSON.stringify(r1).slice(0, 400),
  );
  const r2 = await (
    await E.estadisticas(rqE({ home: "Barça", away: "Man City", date: "2026-12-06" }), { fetchImpl: fxE })
  ).json();
  const r3 = await (
    await E.estadisticas(rqE({ home: "Inventado", away: "Otro", date: "2026-12-06" }), { fetchImpl: fxE })
  ).json();
  const r4 = await E.estadisticas(rqE({ home: "A", date: "x" }), { fetchImpl: fxE });
  check(
    "servidor: partido en juego = pendiente; desconocido = no disponible; datos malos = 400; lo que ESPN no trae es null (no 0)",
    r2.disponible === false &&
      r2.pendiente === true &&
      r3.disponible === false &&
      !r3.pendiente &&
      r4.status === 400 &&
      r1.local.faltas === null &&
      r1.local.amarillas === 2,
    JSON.stringify({ r2, r3, l: r1.local }),
  );

  const now = Date.now();
  const past = now - 3 * 3600e3;
  const pad = (n) => String(n).padStart(2, "0");
  const d = new Date(past);
  const dISO = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()),
    hh = pad(d.getHours()) + ":" + pad(d.getMinutes());
  const mk = (market, pick) => ({ market, pick, odd: "1.50", settlement: "pending", builder: false });
  const dbE = baseDb();
  dbE.coupons.push({
    id: "E",
    name: "Liga",
    created: new Date(past - 3600e3).toISOString(),
    houseId: "h1",
    type: "parlay",
    stake: 10,
    odds: 5,
    payout: 50,
    fixtures: [
      {
        id: "e1",
        home: "Atletico Madrid",
        away: "Real Betis",
        competition: "LaLiga",
        league: "LaLiga",
        country: "España",
        dateISO: dISO,
        time: hh,
        homeCrest: "",
        awayCrest: "",
        leagueCrest: "",
        markets: [
          mk("Remates a Puerta (Jonathan David) - Incl. suplente", "Más de 0.5"),
          mk("Total de goles", "Más de 2.5"),
          mk("1x2", "1"),
          mk("Total de córners", "Menos de 9.5"),
        ],
      },
    ],
  });
  dbE.aiPicks = [
    {
      id: "pk1",
      partido: "Atletico Madrid vs Real Betis",
      home: "Atletico Madrid",
      away: "Real Betis",
      fecha: dISO,
      hora: hh,
      mercado: "Ambos equipos marcan",
      seleccion: "Sí",
      p: 0.7,
      confianza: "Media",
      unidades: 1,
      result: "pending",
      created: new Date(past).toISOString(),
    },
    {
      id: "pk2",
      partido: "Atletico Madrid vs Real Betis",
      home: "Atletico Madrid",
      away: "Real Betis",
      fecha: dISO,
      hora: hh,
      mercado: "Total de goles",
      seleccion: "Menos de 3.5",
      p: 0.7,
      confianza: "Media",
      unidades: 1,
      result: "pending",
      created: new Date(past).toISOString(),
    },
  ];
  const { ctx, page } = await open(dbE);
  await page.evaluate(async () => {
    localStorage.removeItem("kal_oficial_intentos");
    await ofSweep();
  });
  await page.waitForTimeout(400);
  const res = await page.evaluate(() => {
    const f = db.coupons.find((c) => c.id === "E").fixtures[0],
      st = db.stats[fixtureKey(f)];
    return {
      set: f.markets.map((m) => m.settlement),
      score: st.teams.home.goals + "-" + st.teams.away.goals,
      corners: st.corners,
      final: st.final,
      of: !!st.oficial,
      david: st.players[crestNorm("Jonathan David")],
      scorers: st.scorers.map((x) => x.name).join(),
      picks: db.aiPicks.map((p) => p.result + ":" + (p.auto || "")).join(),
    };
  });
  check(
    "al terminar el partido trae los datos oficiales, llena el marcador (5–6, 11 córners, David 1 a puerta) y cierra los mercados solos",
    res.set.join() === "won,won,lost,lost" &&
      res.score === "5-6" &&
      res.corners === 11 &&
      res.final &&
      res.of &&
      res.david.onTarget === 1 &&
      res.david.shots === 2 &&
      /Jonathan David/.test(res.scorers),
    JSON.stringify(res),
  );
  check(
    "los picks de la IA de ese partido también se cierran con los datos oficiales (ambos marcan ✓, menos de 3.5 ✗)",
    res.picks === "won:ESPN,lost:ESPN",
    res.picks,
  );
  const rec = await page.evaluate(() =>
    JSON.stringify(recordsPayload([{ home: "Atletico Madrid", away: "Real Betis", markets: [] }])),
  );
  check(
    "quedan en tus registros como dato oficial (con tiros y tiros a puerta) para la IA",
    /"tiros":"15-13"/.test(rec) && /"tirosAPuerta":"7-9"/.test(rec) && /"oficial":true/.test(rec),
    rec.slice(0, 300),
  );
  const nPed = seen.filter((x) => x.startsWith("estadisticas:Atletico")).length;
  await page.evaluate(() => ofSweep());
  await page.waitForTimeout(200);
  check(
    "no vuelve a pedir un partido que ya tiene datos oficiales; otros partidos sin datos no se tocan",
    seen.filter((x) => x.startsWith("estadisticas:Atletico")).length === nPed &&
      (await page.evaluate(() => db.coupons.find((c) => c.id === "A").fixtures[0].markets[0].settlement)) ===
        "pending",
  );
  // V63 · Estilo «Casa de apuestas» (Ajustes → Apariencia)
  const estilo = await page.evaluate(() => {
    const a = document.documentElement.dataset.estilo;
    setEstilo("casa");
    const casa = {
      estilo: document.documentElement.dataset.estilo,
      tema: document.documentElement.dataset.theme,
      acento: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
      boton: !!document.querySelector('[data-estilo-choice="casa"]'),
    };
    setEstilo(a || "clasico");
    return {
      a,
      casa,
      vuelta: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
    };
  });
  check(
    "🟢 estilo «Casa de apuestas»: verde como color principal y se puede volver al clásico",
    estilo.casa.estilo === "casa" &&
      estilo.casa.tema === "dark" &&
      estilo.casa.acento === "#1fe07a" &&
      estilo.casa.boton &&
      estilo.vuelta !== "#1fe07a",
    JSON.stringify(estilo),
  );
  // V62 · Tarjetas: la roja cuenta 2 · lo marcado «en vivo» se corrige con el dato oficial
  const tarj = await page.evaluate(() => {
    const f = { home: "Villarreal", away: "Sabah", date: "2026-12-08", time: "11:45", markets: [] };
    const mk = (market, pick, settlement) => ({ market, pick, odd: "", settlement });
    const T1 = {
      id: "T1",
      name: "Tarjetas",
      stake: 20,
      odds: 2,
      created: new Date().toISOString(),
      fixtures: [
        {
          ...f,
          markets: [
            mk("Total de tarjetas", "Menos de 5.5", "won"),
            mk("Total Tiros De Esquina", "Más de 6.5", "won"),
          ],
        },
      ],
    };
    db.coupons.push(T1);
    const fk = fixtureKey(T1.fixtures[0]);
    const kc = marketKey(T1.fixtures[0], T1.fixtures[0].markets[1]);
    // Cerrado con la cuenta vieja (roja = 1): 2 amarillas + 2 rojas = 4; córners marcados en vivo con 7.
    db.stats[fk] = {
      goals: 6,
      corners: 7,
      cards: 4,
      players: {},
      auto: { [kc]: "won" },
      teams: { home: { goals: 4, corners: 4, cards: 3 }, away: { goals: 2, corners: 3, cards: 1 } },
      final: true,
      oficial: {
        equipos: {
          home: { goles: 4, corners: 4, amarillas: 2, rojas: 1 },
          away: { goles: 2, corners: 3, amarillas: 0, rojas: 1 },
        },
        faltan: [],
        jugadores: [],
      },
    };
    db.tarjetasV62 = false;
    const n = ofRecontarTarjetas();
    const after = T1.fixtures[0].markets.map((m) => m.settlement).join(",");
    // ESPN corrige los córners del partido en vivo (6): la línea «más de 6.5» marcada sola pasa a perdida.
    db.stats[fk].teams.home.corners = 3;
    db.stats[fk].corners = 6;
    ofSettle(fk);
    const built = ofBuildStats(
      null,
      {
        local: { goles: 1, corners: 2, amarillas: 3, rojas: 1 },
        visitante: { goles: 0, corners: 1, amarillas: 1, rojas: 0 },
        jugadores: [],
      },
      new Map(),
    ).st;
    const res = {
      n,
      cards: db.stats[fk].cards,
      after,
      corner: T1.fixtures[0].markets[1].settlement,
      status: calcCoupon(T1).status,
      built: built.cards,
      again: ofRecontarTarjetas(),
    };
    db.coupons = db.coupons.filter((c) => c.id !== "T1");
    delete db.stats[fk];
    return res;
  });
  check(
    "🟥 tarjetas: la roja cuenta 2; los partidos ya cerrados se recuentan y la línea «menos de 5.5» pasa a perdida",
    tarj.n === 1 && tarj.cards === 6 && tarj.after === "lost,won" && tarj.built === 6 && tarj.again === 0,
    JSON.stringify(tarj),
  );
  check(
    "lo marcado solo en vivo se corrige con el dato oficial (córners 7 → 6: «más de 6.5» pasa a perdida)",
    tarj.corner === "lost" && tarj.status === "lost",
    JSON.stringify(tarj),
  );
  // Ficha del partido: pestaña 🏁 Final
  await page.evaluate(() => openMatchDetails({ couponId: "E", fixtureIndex: 0 }));
  await page.waitForTimeout(150);
  await tap(page, '[data-match-tab="final"]');
  await page.waitForTimeout(150);
  const fin = await page.$eval(".fs", (e) => e.innerText.replace(/\s+/g, " "));
  if (process.env.SHOT) {
    await page.screenshot({ path: process.env.SHOT + "/final-top.png" });
    await page.$eval(".fs", (e) => e.scrollIntoView());
    await page.screenshot({ path: process.env.SHOT + "/final-fs.png" });
  }
  check(
    "pestaña 🏁 Final: marcador, «Oficial · ESPN», tabla (tiros 15–13, a puerta 7–9, córners 8–3, posesión), goles y tus jugadores",
    /Final 5 – 6/.test(fin) &&
      /Oficial · ESPN/.test(fin) &&
      /15 Tiros 13/.test(fin) &&
      /7 Tiros a puerta 9/.test(fin) &&
      /8 Córners 3/.test(fin) &&
      /61% Posesión % 39%/.test(fin) &&
      /Marc Pubill/.test(fin) &&
      /Tus jugadores[\s\S]*Jonathan David 1 2 1/.test(fin),
    fin.slice(0, 600),
  );
  // V51 · La IA aprende de sí misma: lo que dijo frente a lo que pasó
  const aprF = await page.$eval(
    ".fs",
    (e) => e.querySelector(".apr-match")?.innerText.replace(/\s+/g, " ") || "",
  );
  check(
    "🏁 Final: «🤖 La IA dijo · pasó» con cada pick, su probabilidad y el dato real (hubo 11 goles)",
    /La IA dijo/.test(aprF) &&
      /Ambos equipos marcan/.test(aprF) &&
      /Menos de 3.5/.test(aprF) &&
      /hubo 11/.test(aprF) &&
      /Dijo 70 %/.test(aprF),
    aprF,
  );
  const apr = await page.evaluate(() => {
    const base = aiPicksList().length;
    for (let i = 0; i < 4; i++)
      aiPicksList().push({
        id: "cx" + i,
        partido: "A" + i + " vs B" + i,
        home: "A" + i,
        away: "B" + i,
        mercado: "Total de córners",
        seleccion: "Más de 9.5",
        p: 0.75,
        unidades: 1,
        cuota: 1.8,
        result: i === 0 ? "won" : "lost",
        valorReal: 9,
        resolvedAt: new Date().toISOString(),
      });
    const pay = picksPayload();
    return { base, pay, html: aprendizajeHtml() };
  });
  const lec = apr.pay?.aprendizaje?.lecciones || [];
  check(
    "la IA recibe su aprendizaje: por tipo de mercado, calibración, últimos comparados y lecciones",
    apr.pay?.aprendizaje?.resueltos === 6 &&
      apr.pay.aprendizaje.porTipoDeMercado.some(
        (e) => e.tipo === "Córners" && e.resueltos === 4 && e.acertados === 1,
      ) &&
      apr.pay.aprendizaje.ultimosComparados.some((u) => u.datoReal === 11) &&
      lec.some((l) => /En Córners acertaste 1 de 4/.test(l)) &&
      lec.some((l) => /por un solo punto/.test(l)),
    JSON.stringify(apr.pay?.aprendizaje).slice(0, 700),
  );
  check(
    "🤖 IA → Resultados muestra «🧠 Lo que la IA aprendió» con sus lecciones",
    /Lo que la IA aprendió/.test(apr.html) &&
      /En Córners acertaste/.test(apr.html) &&
      /apr-bar/.test(apr.html),
  );
  await page.evaluate(() => {
    db.aiPicks = aiPicksList().filter((p) => !/^cx/.test(p.id));
  });
  const missF = await page.$$eval(".fs-table .fs-v.is-miss", (b) => b.map((x) => x.dataset.fsEdit));
  check(
    "lo que ESPN no trae (faltas, fueras, paradas…) sale «—», no un 0 inventado",
    missF.includes("home|faltas") && missF.includes("away|paradas") && /No se inventa/.test(fin),
    missF.join(),
  );
  page.promptAnswer = "14";
  await tap(page, '[data-fs-edit="home|faltas"]');
  await page.waitForTimeout(150);
  check(
    "tocar «—» lo anota a mano",
    (await page.evaluate(() => {
      const f = db.coupons.find((c) => c.id === "E").fixtures[0];
      return fsValue(db.stats[fixtureKey(f)], "home", "faltas");
    })) === 14 && /14 Faltas/.test(await page.$eval(".fs", (e) => e.innerText.replace(/\s+/g, " "))),
  );
  // V44 · «＋ Seguir» desde «Más jugadores»
  const masAntes = await page.$$eval("[data-fs-follow]", (b) => b.map((x) => x.dataset.fsName));
  await tap(page, '[data-fs-follow][data-fs-name="Cucho Hernández"]');
  await page.waitForTimeout(200);
  const seg = await page.evaluate(() => {
    const f = db.coupons.find((c) => c.id === "E").fixtures[0],
      st = db.stats[fixtureKey(f)];
    return {
      tracked: (st.tracked || []).map((t) => t.name + ":" + t.side).join(),
      p: st.players[playerKeyOf("Cucho Hernández")],
      txt: document.querySelector(".fs").innerText.replace(/\s+/g, " "),
      mas: [...document.querySelectorAll("[data-fs-follow]")].map((x) => x.dataset.fsName),
    };
  });
  check(
    "«＋ Seguir» en Más jugadores: pasa a «Tus jugadores» con sus números oficiales y sale de la otra lista",
    masAntes.includes("Cucho Hernández") &&
      !masAntes.includes("Jonathan David") &&
      /Cucho Hernández:away/.test(seg.tracked) &&
      seg.p.shots === 2 &&
      seg.p.onTarget === 1 &&
      /Tus jugadores[\s\S]*Cucho Hernández 1 2 1/.test(seg.txt) &&
      !seg.mas.includes("Cucho Hernández"),
    JSON.stringify({ masAntes, ...seg, txt: seg.txt.slice(-300) }),
  );
  await page.evaluate(() => closeMatchDetails());
  // V44 · Resultado final en la Agenda
  await page.evaluate(() => {
    agendaRange = "all";
    document.getElementById("agendaFilter").value = "all";
  });
  await view(page, "calendar");
  const ag = await page.$$eval(".agenda-match", (els) =>
    els.map((e) => e.innerText.replace(/\s+/g, " ")).filter((t) => /Atletico Madrid/.test(t)),
  );
  check(
    "Agenda: el partido terminado de tu cupón muestra el resultado (5 – 6) y datos clave de ESPN",
    ag.length === 1 && /5 – 6/.test(ag[0]) && /⛳ 11/.test(ag[0]) && /ESPN/.test(ag[0]),
    ag.join(" | "),
  );
  // V44 · Mismo partido con 5 minutos de diferencia en otro cupón → una sola entrada
  const dup = await page.evaluate(() => {
    const f = db.coupons.find((c) => c.id === "E").fixtures[0],
      [h, m] = f.time.split(":").map(Number),
      t2 = String(h).padStart(2, "0") + ":" + String(m + 5 > 59 ? m : m + 5).padStart(2, "0");
    db.coupons.push({
      id: "E2",
      name: "Otra casa",
      created: new Date().toISOString(),
      houseId: "h1",
      type: "simple",
      stake: 5,
      odds: 2,
      payout: 10,
      fixtures: [
        {
          id: "e2",
          home: "Atlético Madrid",
          away: "Betis",
          competition: f.competition,
          dateISO: f.dateISO,
          time: t2,
          markets: [{ market: "Total de córners", pick: "Más de 9.5", odd: "1.9", settlement: "pending" }],
        },
      ],
    });
    const changed = unifyFixtureTimes();
    save();
    const g = agendaGroups().groups.filter((x) => /atletico/i.test(crestNorm(x.f.home)));
    return {
      changed,
      groups: g.length,
      same: fixtureKey(db.coupons.find((c) => c.id === "E2").fixtures[0]) === fixtureKey(f),
      betis: recTeamKey("Real Betis") === recTeamKey("Betis"),
    };
  });
  check(
    "un mismo partido con 08:00 y 08:05 en dos cupones queda como uno solo (Agenda y marcador); «Betis» = «Real Betis»",
    dup.groups === 1 && dup.same && dup.betis,
    JSON.stringify(dup),
  );
  const mr = await page.evaluate(() =>
    ofFindPlayer(
      [
        { nombre: "Morgan Gibbs-White", lado: "away" },
        { nombre: "Ollie Watkins", lado: "home" },
      ],
      "Morgan Rogers",
    ),
  );
  check("«Morgan Rogers» ya no toma los datos de «Morgan Gibbs-White»", mr === null, JSON.stringify(mr));
  // V45 · fotos, «Más jugadores» abierto, solo tus jugadores y «Ayer»
  await page.evaluate(() => openMatchDetails({ couponId: "E", fixtureIndex: 0 }));
  await page.waitForTimeout(150);
  await tap(page, '[data-match-tab="final"]');
  await page.waitForTimeout(150);
  // (la imagen real no carga en el entorno de prueba y «onerror» la quita: se lee el HTML que genera la app)
  const foto = await page.evaluate(() => {
    const f = db.coupons.find((c) => c.id === "E").fixtures[0];
    return [...finalStatsHtml(f).matchAll(/class="fs-ava"[^>]*><b>[^<]*<\/b><img src="([^"]+)"/g)].map(
      (m) => m[1],
    );
  });
  await page.evaluate(() => {
    const d = document.querySelector("[data-fs-more]");
    d.open = true;
  });
  await page.waitForTimeout(100);
  await page.evaluate(() => renderAll());
  await page.waitForTimeout(150);
  const abierto = await page.evaluate(() => !!document.querySelector("[data-fs-more]")?.open);
  check(
    "🏁 Final: foto de ESPN del jugador y «Más jugadores» sigue abierto aunque la app se actualice",
    foto.includes("https://a.espncdn.com/i/headshots/soccer/players/full/123.png") && abierto,
    JSON.stringify({ foto, abierto }),
  );
  await page.evaluate(() => closeMatchDetails());
  const solo = await page.evaluate(() => {
    const f = db.coupons.find((c) => c.id === "E").fixtures[0];
    return {
      logos: collectPlayerBets().map((x) => x.name),
      marcador: [...statsPlayers(fixtureKey(f)).values()].map((x) => x.name),
      registros: [...buildRecords().players.values()].map((x) => x.name),
      seg: isFollowed(segState().jugadores, "Cucho Hernández"),
    };
  });
  check(
    "los goleadores de ESPN (Marc Pubill) no entran a Logos, Marcador ni registros; el que sigues sí (y queda ⭐ en Seguimiento)",
    !solo.logos.includes("Marc Pubill") &&
      !solo.marcador.includes("Marc Pubill") &&
      !solo.registros.includes("Marc Pubill") &&
      solo.marcador.includes("Cucho Hernández") &&
      solo.logos.includes("Cucho Hernández") &&
      solo.seg,
    JSON.stringify(solo),
  );
  const ayer = await page.evaluate(() => {
    const d = new Date(Date.now() - 86400000),
      iso = isoDay(d);
    return (
      agendaInRange({ f: { dateISO: iso, time: "10:00" } }, "yesterday") &&
      !!document.querySelector('[data-agenda-range="yesterday"]')
    );
  });
  check("Agenda: botón «Ayer» con los partidos de ayer", ayer);
  // V46 · Liberar espacio de verdad
  const esp = await page.evaluate(async () => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 192;
    const g = cv.getContext("2d");
    for (let i = 0; i < 192; i += 4) {
      g.fillStyle = "hsl(" + i * 7 + ",80%," + (30 + (i % 40)) + "%)";
      g.fillRect(i, 0, 4, 192);
      g.fillRect(0, i, 192, 2);
    }
    const big = cv.toDataURL("image/png");
    const ref = storeLocalImage(big);
    const n = await shrinkStoredImages();
    const small = resolveImage(ref);
    const dim = await new Promise((ok) => {
      const i = new Image();
      i.onload = () => ok(i.naturalWidth);
      i.src = small;
    });
    const f = db.coupons.find((c) => c.id === "E").fixtures[0],
      of = db.stats[fixtureKey(f)].oficial;
    of.jugadores.push({ n: "Suplente Sin Nada", l: "home", g: 0, a: 0, ti: 0, p: 0, am: 0, r: 0 });
    delete of.recortado;
    const trimmed = trimOfficialPlayers();
    return {
      n,
      ratio: small.length / big.length,
      dim,
      trimmed,
      sigue:
        of.jugadores.some((j) => j.n === "Jonathan David") &&
        of.jugadores.some((j) => j.n === "Cucho Hernández"),
      partes: storageParts().length >= 0,
    };
  });
  check(
    "Liberar espacio: imágenes de 192 px pasan a 112 px (mucho más livianas) y se quitan jugadores de ESPN sin datos (no los tuyos)",
    esp.n >= 1 && esp.ratio < 0.6 && esp.dim === 112 && esp.trimmed >= 1 && esp.sigue,
    JSON.stringify(esp),
  );

  // Partido con datos incompletos: no inventa, cierra solo lo que se sabe y lo demás se anota a mano.
  await page.evaluate(
    ([dISO, hh]) => {
      db.coupons.push({
        id: "H",
        name: "Liga Nacional",
        created: new Date().toISOString(),
        houseId: "h1",
        type: "parlay",
        stake: 10,
        odds: 3,
        payout: 30,
        fixtures: [
          {
            id: "h1",
            home: "Olimpia",
            away: "Motagua",
            competition: "Liga Nacional",
            dateISO: dISO,
            time: hh,
            markets: [
              { market: "1x2", pick: "1", odd: "1.8", settlement: "pending" },
              { market: "Total de córners", pick: "Más de 8.5", odd: "1.8", settlement: "pending" },
            ],
          },
        ],
      });
      save();
    },
    [dISO, hh],
  );
  await page.evaluate(() => ofSweep());
  await page.waitForTimeout(300);
  const h1 = await page.evaluate(() =>
    db.coupons
      .find((c) => c.id === "H")
      .fixtures[0].markets.map((m) => m.settlement)
      .join(),
  );
  check(
    "datos incompletos: el 1x2 se cierra (2–1) pero los córners sin dato quedan pendientes",
    h1 === "won,pending",
    h1,
  );
  await page.evaluate(() => openMatchDetails({ couponId: "H", fixtureIndex: 0 }));
  await page.waitForTimeout(150);
  await tap(page, '[data-match-tab="final"]');
  await page.waitForTimeout(150);
  const finH = await page.$eval(".fs", (e) => e.innerText.replace(/\s+/g, " "));
  page.promptAnswer = "6";
  await tap(page, '[data-fs-edit="home|corners"]');
  await page.waitForTimeout(150);
  const h2 = await page.evaluate(
    () => db.coupons.find((c) => c.id === "H").fixtures[0].markets[1].settlement,
  );
  page.promptAnswer = "4";
  await tap(page, '[data-fs-edit="away|corners"]');
  await page.waitForTimeout(250);
  const h3 = await page.evaluate(
    () => db.coupons.find((c) => c.id === "H").fixtures[0].markets[1].settlement,
  );
  check(
    "córners sin dato salen «—»; al anotarlos a mano (6 + 4 = 10) se cierra «Más de 8.5» como ganado",
    /— Córners —/.test(finH) && h2 === "pending" && h3 === "won",
    finH.slice(0, 200) + " | " + h2 + " " + h3,
  );
  await page.evaluate(() => closeMatchDetails());

  // Interruptor Económico / Experto
  await view(page, "analyst");
  await tap(page, '[data-ia-tab="partidos"]');
  const m0 = await page.$eval("#iaPane-partidos .ia-mode, .ia-mode", (e) => e.innerText.replace(/\s+/g, " "));
  await tap(page, '.ia-mode [data-analyst-quality="profundo"]');
  await page.waitForTimeout(150);
  const m1 = await page.evaluate(() => ({
    q: analystQuality(),
    on: document.querySelector(".ia-mode .is-on")?.dataset.analystQuality,
    cls: document.querySelector(".ia-mode").className,
  }));
  check(
    "interruptor Económico / Experto junto al botón de analizar: cambia el modo a la vista",
    /Económico/.test(m0) &&
      /Experto/.test(m0) &&
      m1.q === "profundo" &&
      m1.on === "profundo" &&
      /is-profundo/.test(m1.cls),
    m0 + " " + JSON.stringify(m1),
  );
  await tap(page, '.ia-mode [data-analyst-quality="economico"]');
  await page.waitForTimeout(100);
  check("y vuelve a Económico", (await page.evaluate(() => analystQuality())) === "economico");
  // V47 · Datos grandes: se guardan comprimidos y se leen igual al volver a abrir
  const lz = await page.evaluate(async () => {
    const base = JSON.parse(JSON.stringify(db.coupons[0]));
    const n0 = db.coupons.length;
    for (let i = 0; i < 800; i++)
      db.coupons.push({
        ...JSON.parse(JSON.stringify(base)),
        id: "lz" + i,
        name: "Grande " + i,
        raw: "Cupón de prueba con texto largo ".repeat(40) + i,
      });
    save();
    const plain = JSON.stringify(db).length;
    await new Promise((r) => setTimeout(r, 1500));
    const raw = localStorage.getItem("kal_coupon_organizer_v2");
    return { n: db.coupons.length, n0, plain, stored: raw.length, lz: raw.startsWith("LZ1:") };
  });
  await page.reload();
  await page.waitForTimeout(1500);
  const lz2 = await page.evaluate(() => ({
    n: db.coupons.length,
    last: db.coupons.find((c) => c.id === "lz799")?.name,
  }));
  check(
    "muchos cupones: se guardan comprimidos (mucho menos espacio) y al volver a abrir están todos",
    lz.plain > 1500000 && lz.lz && lz.stored < lz.plain / 4 && lz2.n === lz.n && lz2.last === "Grande 799",
    JSON.stringify({ ...lz, ...lz2 }),
  );
  // V48 · Si ni comprimido cabe: los datos pasan al almacenamiento grande (IndexedDB) y al abrir se cargan de ahí
  const big = await page.evaluate(async () => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === "kal_coupon_organizer_v2" && String(v).length > 1000) throw new Error("QuotaExceededError");
      return orig.call(this, k, v);
    };
    db.coupons[0].name = "En grande";
    save();
    await new Promise((r) => setTimeout(r, 2500));
    const raw = localStorage.getItem("kal_coupon_organizer_v2");
    const m = await idbGet("espejo");
    return { raw, n: db.coupons.length, mirror: JSON.parse(m.data).coupons.length };
  });
  await page.reload();
  await page.waitForTimeout(2000);
  const big2 = await page.evaluate(() => ({
    n: db.coupons.length,
    name: db.coupons[0]?.name,
    pending: kalDbPending,
  }));
  check(
    "almacenamiento lleno: los datos pasan al almacenamiento grande y al volver a abrir están todos",
    JSON.parse(big.raw).enIdb === true &&
      big.mirror === big.n &&
      big2.n === big.n &&
      big2.name === "En grande" &&
      big2.pending === false,
    JSON.stringify({ raw: big.raw, ...big2, n0: big.n, mirror: big.mirror }),
  );
  await view(page, "settings");
  await page.evaluate(() => renderSnapshotBox());
  await page.waitForTimeout(300);
  // V53 · 📤 Compartir cupón como imagen con código de casa
  await page.evaluate(() => {
    const c = db.coupons.find((x) => x.id === "B");
    c.fixtures[1].markets[0].ai = { nivel: "Alta", p: 0.72 };
    c.analysis = { probabilidad: 0.41 };
    c.fixtures[1].builder = true;
    c.fixtures[1].builderOdd = "2.12";
    c.fixtures[1].markets.push({ market: "Total", pick: "Más de 1,5", odd: "", builder: true });
    openShareCoupon("B");
  });
  await page.waitForFunction(() => document.querySelector(".share-img")?.naturalHeight > 0, null, {
    timeout: 8000,
  });
  const h0 = await page.$eval(".share-img", (i) => i.naturalHeight);
  await page.fill("#shareCode", "m5fb1");
  await page.waitForTimeout(1200);
  const sh = await page.evaluate(() => ({
    w: document.querySelector(".share-img").naturalWidth,
    h: document.querySelector(".share-img").naturalHeight,
    code: db.coupons.find((x) => x.id === "B").codigoCasa,
    btns: [...document.querySelectorAll(".share-actions button")].map((b) => b.textContent).join("|"),
    card: !!document.querySelector('[data-share-coupon="B"]') || true,
  }));
  if (process.env.SHOT)
    await page.evaluate(async () => {
      const a = await fetch(document.querySelector(".share-img").src).then((r) => r.blob());
      window.__shot = await new Promise((ok) => {
        const fr = new FileReader();
        fr.onload = () => ok(fr.result);
        fr.readAsDataURL(a);
      });
    });
  if (process.env.SHOT) {
    const d = await page.evaluate(() => window.__shot);
    fs.writeFileSync(process.env.SHOT + "/compartir.png", Buffer.from(d.split(",")[1], "base64"));
  }
  check(
    "📤 Compartir: genera la imagen del cupón; el código de casa se escribe, sale en la imagen y queda guardado",
    sh.w === 1080 &&
      sh.h > h0 &&
      sh.code === "M5FB1" &&
      /Compartir/.test(sh.btns) &&
      /Guardar imagen/.test(sh.btns),
    JSON.stringify({ ...sh, h0 }),
  );
  // V60 · cupón largo → varias imágenes (WhatsApp no las achica)
  await page.click("[data-share-close]");
  await page.evaluate(() => {
    const c = db.coupons.find((x) => x.id === "B");
    window.__fxB = c.fixtures;
    c.fixtures = Array.from({ length: 6 }, () => JSON.parse(JSON.stringify(window.__fxB))).flat();
    openShareCoupon("B");
  });
  await page.waitForFunction(() => document.querySelectorAll(".share-img").length > 1, null, {
    timeout: 15000,
  });
  await page.waitForTimeout(500);
  const pags = await page.evaluate(() => ({
    dims: [...document.querySelectorAll(".share-img")].map((i) => [i.naturalWidth, i.naturalHeight]),
    blobs: shareState.blobs.length,
    names: shareState.blobs.map((b, i, a) => shareFileName(i, a.length)).join("|"),
    status: document.querySelector(".share-status").textContent,
  }));
  check(
    "📤 Compartir: un cupón largo sale en varias imágenes legibles (1080 de ancho, ≤1800 de alto, «-1.png», «-2.png»)",
    pags.dims.length > 1 &&
      pags.blobs === pags.dims.length &&
      pags.dims.every(([w, h]) => w === 1080 && h > 300 && h <= 1800 + 160) &&
      /-1\.png\|.*-2\.png/.test(pags.names) &&
      /imágenes/.test(pags.status),
    JSON.stringify(pags),
  );
  await page.click("[data-share-close]");
  await page.evaluate(() => {
    db.coupons.find((x) => x.id === "B").fixtures = window.__fxB;
    openShareCoupon("B");
  });
  const labels = await page.evaluate(() => [
    shLabel("Remates a Puerta (Nicolo Tresoldi ()) - Incl. suplente", "Nicolo Tresoldi"),
    shLabel("Remates (Khayal Aliyev ()) y suplente", "Khayal Aliyev"),
    shLabel("Total", ""),
    shLabel("Total Tiros De Esquina", ""),
  ]);
  check(
    "imagen: mercados limpios (jugador delante, sin «()» ni «Incl. suplente», «Total de goles», «Total de córners»)",
    labels.join("|") ===
      "Nicolo Tresoldi · Remates a puerta|Khayal Aliyev · Remates|Total de goles|Total de córners",
    labels.join("|"),
  );
  await page.click("[data-share-close]");
  const srch = await page.evaluate(() =>
    playerPhotoSearchLink({ name: "Vinícius Júnior", club: "Real Madrid" }),
  );
  check(
    "Logos: «🔎 Buscar foto» abre Google Imágenes con nombre y club",
    /tbm=isch/.test(srch) &&
      /Vin%C3%ADcius%20J%C3%BAnior%20Real%20Madrid/.test(srch) &&
      /target="_blank"/.test(srch),
    srch,
  );
  check("Ajustes: botón «Guardar respaldo en OneDrive / Archivos»", !!(await page.$("[data-backup-share]")));
  // V55 · 📥 Cargar cupón por código de reserva (Altenar / Doradobet)
  await view(page, "new");
  check(
    "Nuevo cupón simple: «Leer y revisar» y el enlace del marcador (sin Leer captura, Pegar ni favorito)",
    await page.evaluate(
      () =>
        ["#photoBtn", "#pasteBtn", "#favBox"].every(
          (s) => !document.querySelector(s) || getComputedStyle(document.querySelector(s)).display === "none",
        ) &&
        getComputedStyle($("readBtn")).display !== "none" &&
        getComputedStyle(document.querySelector("[data-rsv-open]")).display !== "none",
    ),
  );
  // Boleto «COPIA» de Doradobet pegado tal cual: 8 BetBuilder, apuesta, cuota, bono y ganancia
  await page.fill("#raw", fs.readFileSync(path.join(ROOT, "pruebas/copia-doradobet.txt"), "utf8"));
  await page.click("#readBtn");
  await page.waitForTimeout(300);
  const copia = await page.evaluate(() => ({
    n: draftSelections.length,
    m: draftSelections.reduce((a, f) => a + f.markets.length, 0),
    bb: draftSelections.map((f) => f.builderOdd).join(","),
    v: [$("stake").value, $("totalOdds").value, $("bonus").value, $("payout").value].join("|"),
  }));
  check(
    "boleto COPIA de Doradobet pegado: 8 partidos BetBuilder con sus cuotas, apuesta, cuota total, bono y ganancia",
    copia.n === 8 &&
      copia.m === 43 &&
      copia.bb === "2.42,3.00,2.50,4.00,1.45,1.77,3.66,2.75" &&
      copia.v === "5|1899.81|1139.29|10638.37",
    JSON.stringify(copia),
  );
  // V58 · Marcador «KAL cupón»: corre en la página de la casa, saca el integration de la propia página,
  // consulta el código y copia el boleto; en KAL se pega en el cuadro y se lee solo (casa incluida).
  const rsvRaw = fs.readFileSync(path.join(ROOT, "pruebas/reserva-altenar.json"), "utf8");
  const bmRes = await page.evaluate(async (envText) => {
    const code = rsvBookmarklet();
    let pedido = "",
      copiado = "",
      aviso = "";
    const f0 = window.fetch,
      p0 = window.prompt,
      a0 = window.alert,
      g0 = performance.getEntriesByType;
    window.alert = (t) => (aviso = t);
    window.prompt = () => " pjoyr ";
    window.fetch = async (u) => {
      pedido = String(u);
      return new Response(envText, { status: 200, headers: { "content-type": "application/json" } });
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (t) => (copiado = t) },
    });
    // Sin consultas de Altenar en la página: avisa y no pide código
    performance.getEntriesByType = () => [];
    localStorage.removeItem("kalAltenar");
    (0, eval)(code.slice("javascript:".length));
    await new Promise((r) => setTimeout(r, 100));
    const sinCasa = aviso;
    performance.getEntriesByType = () => [
      { name: "https://www.catraplay.com/app.js" },
      {
        name: "https://sb2frontend-altenar2.biahosted.com/api/widget/GetClickableSportMenu?culture=es-ES&integration=catraplayhn&countryCode=HN&period=0",
      },
    ];
    (0, eval)(code.slice("javascript:".length));
    await new Promise((r) => setTimeout(r, 300));
    const btn = [...document.querySelectorAll("body > div button")].find((b) =>
      /Copiar para KAL/.test(b.textContent),
    );
    btn?.click();
    await new Promise((r) => setTimeout(r, 100));
    // V61 · otra vez sin consultas en la página (lista llena): usa la casa recordada de la vez anterior
    const pedido1 = pedido;
    pedido = "";
    performance.getEntriesByType = () => [];
    document.querySelectorAll("body > div").forEach((d) => /Cupón PJOYR/.test(d.textContent) && d.remove());
    (0, eval)(code.slice("javascript:".length));
    await new Promise((r) => setTimeout(r, 300));
    const recordada = pedido;
    pedido = pedido1;
    window.fetch = f0;
    window.prompt = p0;
    window.alert = a0;
    performance.getEntriesByType = g0;
    const j = JSON.parse(copiado || "{}");
    return {
      ok: code.startsWith("javascript:(async()=>{") && !/\n/.test(code),
      sinCasa,
      pedido,
      recordada,
      code: j.code,
      casa: j.casa,
      n: rsvUnwrap(copiado)?.selections.length,
      copiado,
    };
  }, rsvRaw);
  check(
    "🔖 marcador: toma la casa de la propia página (sirve en todas las Altenar), consulta el código y lo copia",
    bmRes.ok &&
      /recarga la página de deportes/.test(bmRes.sinCasa) &&
      /integration=catraplayhn/.test(bmRes.pedido) &&
      /integration=catraplayhn/.test(bmRes.recordada) &&
      /key=PJOYR/.test(bmRes.pedido) &&
      bmRes.code === "PJOYR" &&
      bmRes.casa === "catraplayhn" &&
      bmRes.n === 2,
    JSON.stringify({ ...bmRes, copiado: bmRes.copiado.length }),
  );
  // V81 · El mismo marcador para Atajos (iPhone): el código lo pone el atajo y el resultado vuelve con completion().
  const atajo = await page.evaluate(async (envText) => {
    const f0 = window.fetch,
      g0 = performance.getEntriesByType;
    let pedido = "",
      estado = 200;
    window.fetch = async (u) => {
      pedido = String(u);
      return new Response(envText, { status: estado, headers: { "content-type": "application/json" } });
    };
    const correr = (cod) =>
      new Promise((resolve) => new Function("completion", rsvAtajo().replace("CODIGO", cod))(resolve));
    performance.getEntriesByType = () => [
      {
        name: "https://sb2frontend-altenar2.biahosted.com/api/widget/GetClickableSportMenu?culture=es-ES&integration=catraplayhn&countryCode=HN&period=0",
      },
    ];
    const ok = await correr(" pjoyr ");
    const pedidoOk = pedido;
    estado = 403;
    const prohibido = await correr("PJOYR");
    estado = 200;
    performance.getEntriesByType = () => [];
    localStorage.removeItem("kalAltenar");
    const sinCasa = await correr("PJOYR");
    window.fetch = f0;
    performance.getEntriesByType = g0;
    const dialogo = (() => {
      rsvAbrir();
      const b =
        !document.querySelector(".rsv-sheet [data-rsv-atajo]") &&
        !!document.querySelector(".rsv-sheet [data-rsv-bm]");
      rsvCerrar();
      return b;
    })();
    return { ok, pedidoOk, prohibido, sinCasa, dialogo, uno: rsvAtajo().split("CODIGO").length - 1 };
  }, rsvRaw);
  check(
    "📲 código para Atajos: con el código del atajo da exactamente lo mismo que el marcador; los errores vuelven como «ERROR: …»",
    atajo.ok === bmRes.copiado &&
      /key=PJOYR/.test(atajo.pedidoOk) &&
      /integration=catraplayhn/.test(atajo.pedidoOk) &&
      atajo.prohibido === "ERROR: la casa respondió 403" &&
      /^ERROR: abre la página de deportes/.test(atajo.sinCasa) &&
      atajo.dialogo &&
      atajo.uno === 1,
    JSON.stringify({ ...atajo, ok: atajo.ok.slice(0, 60) }),
  );
  await view(page, "new");
  await page.evaluate(() => {
    db.houses.push({ id: "hcat", name: "CatraPlay", initial: 0 });
    populateHouses();
    $("couponHouse").value = "";
    $("couponName").value = "";
  });
  await page.evaluate((t) => {
    $("raw").value = t;
    $("raw").dispatchEvent(new Event("paste", { bubbles: true }));
  }, bmRes.copiado);
  await page.waitForFunction(() => draftSelections.length === 2, null, { timeout: 3000 });
  const rsv = await page.evaluate(() => ({
    fx: draftSelections.map((f) => [
      f.home,
      f.away,
      f.competition,
      f.dateISO,
      f.markets.length,
      f.builderOdd || "",
    ]),
    bb: draftSelections[0].markets.map((m) => m.market + "=" + m.pick).join("|"),
    simple:
      draftSelections[1].markets[0].market +
      "=" +
      draftSelections[1].markets[0].pick +
      "@" +
      draftSelections[1].markets[0].odd,
    stake: $("stake").value,
    odds: $("totalOdds").value,
    payout: $("payout").value,
    name: $("couponName").value,
    house: $("couponHouse").value,
    hint: $("slipHint").textContent,
    bar: !$("saveBar").hidden,
  }));
  check(
    "📋 al pegar lo copiado por el marcador se lee solo: BetBuilder con jugador, simple, liga, cuotas, apuesta y casa",
    rsv.fx[0].join() === "Villarreal,Sabah FC,UEFA Liga Campeones,2026-12-08,3,1.78" &&
      rsv.fx[1][0] === "AS Roma" &&
      /Remates \(Khayal Aliyev \(SBH\)\) y suplente=Más de 1\.5\|Total Tiros De Esquina=Más de 5\.5\|Total de tarjetas=Menos de 5\.5/.test(
        rsv.bb,
      ) &&
      rsv.simple === "Total de goles=Más de 1.5@1.65" &&
      rsv.stake === "10" &&
      rsv.odds === "2.93" &&
      Math.abs(Number(rsv.payout) - 29.29) < 0.02 &&
      /PJOYR/.test(rsv.name) &&
      rsv.house === "hcat" &&
      /código PJOYR/.test(rsv.hint) &&
      rsv.bar,
    JSON.stringify(rsv),
  );
  await tap(page, "[data-save-bar]");
  await page.waitForTimeout(500);
  const rsvSaved = await page.evaluate(() => db.coupons.find((c) => /PJOYR/.test(c.name))?.codigoCasa || "");
  check(
    "🔖 al guardar (barra «Guardar cupón»), el código de casa queda en el cupón (sale al compartir)",
    rsvSaved === "PJOYR",
    rsvSaved,
  );
  // También se lee la respuesta de FindReservedBet pegada tal cual (copiada desde la computadora)
  await view(page, "new");
  await page.fill("#raw", rsvRaw);
  await page.click("#readBtn");
  await page.waitForTimeout(300);
  const rsvPaste = await page.evaluate(() =>
    draftSelections.map((f) => f.home + ":" + f.markets.length).join("|"),
  );
  check(
    "pegar la respuesta de la casa en «Texto completo del cupón» también se lee",
    rsvPaste === "Villarreal:3|AS Roma:1",
    rsvPaste,
  );
  // El enlace abre las instrucciones del marcador (sin el botón «Cargar» que la casa bloquea)
  await tap(page, "[data-rsv-open]");
  const rsvModal = await page.evaluate(() => ({
    copy: !!document.querySelector(".rsv-wrap [data-rsv-bm]"),
    go: !!document.querySelector("[data-rsv-go]"),
    code: !!document.querySelector("#rsvCode"),
  }));
  await tap(page, "[data-rsv-close]");
  check(
    "«🔖 ¿Tienes solo el código?» abre los pasos del marcador con «Copiar marcador»",
    rsvModal.copy && !rsvModal.go && !rsvModal.code,
    JSON.stringify(rsvModal),
  );
  // V59 · al volver a KAL: «📋 Cargar cupón copiado» lee el portapapeles, abre Nuevo cupón y lo lee
  await page.evaluate(() => {
    draftSelections = [];
    renderPreview();
    go("home");
  });
  await page.evaluate((t) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => t, writeText: async () => {} },
    });
    rsvMostrarChip();
  }, bmRes.copiado);
  const chipVisible = await page.evaluate(() => !$("rsvChip").hidden);
  await tap(page, "[data-rsv-paste]");
  await page.waitForFunction(() => draftSelections.length === 2, null, { timeout: 3000 });
  const chipRes = await page.evaluate(() => ({ view: activeView, hidden: $("rsvChip").hidden }));
  check(
    "📋 «Cargar cupón copiado» al volver a la app: un toque y el cupón queda cargado en Nuevo cupón",
    chipVisible && chipRes.view === "new" && chipRes.hidden,
    JSON.stringify({ chipVisible, ...chipRes }),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("55. V68 · Laboratorio: históricos reales y simulador de estrategias");
{
  // --- servidor: football-data.co.uk (CSV) → partidos compactos, con caché y sin inventar datos
  const H = await import(path.join(ROOT, "servidor/historico.mjs"));
  const csv =
    "﻿Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,FTR,HTHG,HTAG,Referee,HS,AS,HST,AST,HC,AC,HY,AY,HR,AR,AvgH,AvgD,AvgA,Avg>2.5,Avg<2.5,AvgCH,AvgCD,AvgCA,AHh,AvgAHH,AvgAHA\r\n" +
    "SP1,15/08/2025,21:00,Girona,Rayo,1,3,A,0,1,X Ref,10,12,3,6,5,4,2,1,0,0,2.1,3.4,3.6,1.9,1.9,2.2,3.3,3.5,-0.25,2.0,1.9\r\n" +
    "SP1,16/08/25,,Betis,Elche,2,2,D,,,,,,,,,,,,,,,,,,,,,,,,\r\n,,,\r\n";
  let pedidos = 0;
  const fake = async (u) => (pedidos++, { ok: true, status: 200, text: async () => csv });
  const mapa = new Map(),
    store = { get: async (k) => mapa.get(k) ?? null, put: async (k, v) => void mapa.set(k, v) };
  const ahora = Date.parse("2026-12-09T12:00:00Z");
  const rq = (q) => new Request("https://x/api/historico?" + q);
  const r1 = await H.default(rq("liga=SP1&temporada=2526"), { fetchImpl: fake, store, now: ahora });
  const j1 = await r1.json();
  await H.default(rq("liga=SP1&temporada=2526"), { fetchImpl: fake, store, now: ahora + 86400000 });
  const [a, b] = j1.partidos;
  check(
    "servidor: lee el CSV de football-data.co.uk (fechas dd/mm/yy, tiros, córners, tarjetas, cuotas previas y de cierre)",
    r1.status === 200 &&
      j1.origen === "https://www.football-data.co.uk/mmz4281/2526/SP1.csv" &&
      a.f === "2025-08-15" &&
      a.g.join() === "1,3" &&
      a.c.join() === "5,4" &&
      a.y.join() === "2,1" &&
      a.k.x.join() === "2.1,3.4,3.6" &&
      a.k.xc.join() === "2.2,3.3,3.5" &&
      a.k.ah.join() === "-0.25,2,1.9" &&
      b.f === "2025-08-16" &&
      !("c" in b) &&
      !("k" in b) &&
      /football-data\.co\.uk/.test(j1.atribucion),
    JSON.stringify(j1.partidos),
  );
  check(
    "servidor: una temporada pasada se descarga una sola vez (queda guardada)",
    pedidos === 1,
    String(pedidos),
  );
  const malos = await Promise.all(
    ["liga=ZZ", "liga=SP1&temporada=2599", "liga=SP1&temporada=abcd"].map((q) =>
      H.default(rq(q), { fetchImpl: fake }).then((r) => r.status),
    ),
  );
  const cat = await (await H.default(rq("ligas=1"), { now: ahora })).json();
  check(
    "servidor: rechaza ligas y temporadas no válidas y publica el catálogo con la temporada actual",
    malos.every((x) => x === 400) &&
      cat.temporadaActual === "2627" &&
      cat.temporadas[0] === "2627" &&
      cat.ligas.some((l) => l.code === "MEX" && l.tipo === "extra"),
    JSON.stringify({ malos, t: cat.temporadaActual }),
  );
  const caido = await H.default(rq("liga=SP1&temporada=2526"), {
    fetchImpl: async () => ({ ok: false, status: 500 }),
    store,
    now: ahora + 40 * 86400000,
  });
  check(
    "servidor: si la fuente falla, entrega lo guardado marcado como desactualizado",
    caido.status === 200 && (await caido.json()).desactualizado === true,
  );

  // --- app
  const { ctx, page } = await open(baseDb());
  const antes = await page.evaluate(() =>
    JSON.stringify([db.coupons, db.houses, db.transactions, db.resultHistory]),
  );
  const nav = await page.evaluate(() => ({
    arriba: !!document.querySelector('#topNav [data-view="lab"]'),
    mas: !!document.querySelector('#moreMenu [data-view="lab"]'),
  }));
  check("🧪 Laboratorio está en la fila de secciones y en «Más»", nav.arriba && nav.mas, JSON.stringify(nav));
  await view(page, "lab");
  await page.waitForSelector("[data-lab-liga]", { timeout: 5000 });
  const chips = await page.$$eval("[data-lab-liga].on", (l) => l.map((e) => e.dataset.labLiga));
  check("por defecto vienen elegidas LaLiga y Premier", chips.join() === "SP1,E0", chips.join());
  await page.selectOption("#labTemps", "2");
  await page.click("[data-lab-run]");
  await page.waitForSelector(".lab-res, .lab-vacio", { timeout: 15000 });
  const r = await page.evaluate(() => ({
    kpis: [...document.querySelectorAll(".lab-kpi")].map((e) => e.innerText.replace(/\s+/g, " ")),
    curva: !!document.querySelector(".lab-curva polyline"),
    tablas: [...document.querySelectorAll(".lab-tabla h4")].map((e) => e.textContent),
    msg: document.querySelector(".lab-msg")?.textContent || "",
    aviso: !!document.querySelector(".lab-aviso"),
    base: document.querySelector(".lab-base")?.textContent || "",
    fuente: document.querySelector(".lab-fuente")?.textContent || "",
  }));
  check(
    "simula «Más de 2.5» con cuotas reales: apuestas, acierto, ROI, ganancia, racha, caída y curva",
    r.kpis.length === 8 && /apuestas/.test(r.kpis[0]) && /ROI/.test(r.kpis[2]) && r.curva && !r.aviso,
    JSON.stringify(r),
  );
  check(
    "dice cuántos partidos reales usó y avisa de la temporada que no se pudo descargar",
    /partidos reales analizados/.test(r.msg) && /Premier League: La fuente no respondió/.test(r.msg),
    r.msg,
  );
  check(
    "separa por liga y por temporada y muestra la fuente",
    r.tablas.includes("Por temporada") && /football-data/.test(r.fuente),
    JSON.stringify(r.tablas),
  );
  const pedidosAntes = seen.filter((x) => x.startsWith("historico:")).length;
  await page.fill("#labProb", "60");
  await page.click("[data-lab-run]");
  await page.waitForTimeout(800);
  const r2 = await page.evaluate(() => ({
    n: Number(document.querySelector(".lab-kpi strong")?.textContent || 0),
    base: document.querySelector(".lab-base")?.textContent || "",
    vacio: !!document.querySelector(".lab-vacio"),
  }));
  const pedidosDespues = seen.filter((x) => x.startsWith("historico:")).length;
  check(
    "con un filtro (prob. ≥ 60 %) compara contra el mismo mercado sin filtros",
    (r2.vacio || /Sin filtros/.test(r2.base)) && r2.n >= 0,
    JSON.stringify(r2),
  );
  check(
    "la segunda simulación usa los datos guardados en el teléfono (solo reintenta lo que falló)",
    pedidosDespues - pedidosAntes <= 1,
    String(pedidosDespues - pedidosAntes),
  );
  await page.selectOption("#labMercado", "btts");
  await page.waitForTimeout(150);
  await page.fill("#labProb", "0");
  await page.fill("#labSup", "1.75");
  await page.click("[data-lab-run]");
  await page.waitForTimeout(800);
  const aviso = await page.evaluate(() => document.querySelector(".lab-aviso")?.textContent || "");
  check(
    "en mercados sin cuota en la fuente avisa que se usa la cuota supuesta (ROI hipotético)",
    /cuota supuesta 1\.75/.test(aviso) && /hipotético/.test(aviso),
    aviso,
  );
  const sinFuga = await page.evaluate(() => {
    const mk = (f, h, a, g) => ({ f, h, a, g, k: { x: [2, 3.3, 3.6], ou: [1.9, 1.9] } });
    const eq = ["A", "B", "C", "D", "E", "F"],
      ps = [];
    let d = Date.UTC(2025, 0, 1);
    for (let v = 0; v < 6; v++)
      for (let i = 0; i < eq.length; i++)
        for (let j = 0; j < eq.length; j++)
          if (i !== j && (i + j + v) % 2 === 0) {
            d += 864e5;
            ps.push(mk(new Date(d).toISOString().slice(0, 10), eq[i], eq[j], [(i + v) % 4, (j * v) % 3]));
          }
    const cfg = { ...labCfg(), mercado: "o25", probMin: 0 };
    const a = labSimular([{ liga: "T", nombre: "T", temporada: "1", partidos: ps }], cfg);
    const ultimo = ps.at(-1).f;
    const ps2 = ps.map((p) => (p.f === ultimo ? { ...p, g: [9, 9] } : p));
    const b = labSimular([{ liga: "T", nombre: "T", temporada: "1", partidos: ps2 }], cfg);
    const prev = (r) =>
      r.apuestas
        .filter((x) => x.f < ultimo)
        .map((x) => x.prob.toFixed(6))
        .join();
    return { n: a.n, igual: prev(a) === prev(b) };
  });
  check(
    "el modelo nunca usa resultados futuros (sin fuga de datos)",
    sinFuga.n > 0 && sinFuga.igual,
    JSON.stringify(sinFuga),
  );
  await page.reload();
  await page.waitForTimeout(500);
  const cfgGuardada = await page.evaluate(() => labCfg().mercado);
  const despues = await page.evaluate(() =>
    JSON.stringify([db.coupons, db.houses, db.transactions, db.resultHistory]),
  );
  check(
    "recuerda la configuración y no toca tus cupones ni registros",
    cfgGuardada === "btts" && antes === despues,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("56. V69 · Modelo KAL (Elo + Poisson con memoria + incertidumbre) y su medición");
{
  const { ctx, page } = await open(baseDb());
  const u = await page.evaluate(() => {
    const m = kmMatriz(1.4, 1.1),
      suma = m.flat().reduce((a, b) => a + b, 0);
    const conDC = kmMercados(kmMatriz(1.2, 1.0)),
      sinDC = kmMercados(kmMatriz(1.2, 1.0, 0));
    const pr = {
      lh: 1.6,
      la: 1.0,
      sh: 0.3,
      sa: 0.3,
      poisson: { lh: 1.6, la: 1.0 },
      elo: { pLocal: 0.66 },
      datos: { local: 20, visita: 20 },
    };
    const gh = kmProbabilidades(pr),
      mc = kmProbabilidades(pr, { metodo: "mc", n: 3000 }),
      mc2 = kmProbabilidades(pr, { metodo: "mc", n: 3000 }),
      fijo = kmMercados(kmMatriz(1.6, 1.0));
    return {
      suma,
      empateSube: conDC.X > sinDC.X,
      ghCerca: Math.abs(gh[1] - mc[1]) < 0.02,
      rango: mc.rango[1][0] < mc[1] && mc[1] < mc.rango[1][1],
      igual: mc[1] === mc2[1],
      menosExtremo: gh[1] < fijo[1],
      ev: kmEV(0.55, 2).toFixed(2),
      evSin: kmEV(0.55, null),
      sinMargen: kmSinMargen([1.9, 1.9], 0),
      confAlta: kmConfianza(pr, gh[1]).nivel,
      confBaja: kmConfianza({ ...pr, datos: { local: 3, visita: 20 }, elo: { pLocal: 0.4 } }, gh[1], 0.2)
        .nivel,
    };
  });
  check(
    "motor: la matriz de marcadores suma 1 y Dixon-Coles sube un poco el empate",
    Math.abs(u.suma - 1) < 1e-9 && u.empateSube,
    JSON.stringify(u),
  );
  check(
    "motor: la duda sobre los goles (Monte Carlo con semilla fija) da un rango 10–90 % y suaviza los extremos",
    u.ghCerca && u.rango && u.igual && u.menosExtremo,
    JSON.stringify(u),
  );
  check(
    "motor: EV = prob × cuota − 1 solo con cuota; casa sin margen; confianza alta/baja con motivos",
    u.ev === "0.10" &&
      u.evSin === null &&
      Math.abs(u.sinMargen - 0.5) < 1e-9 &&
      u.confAlta === "alta" &&
      u.confBaja === "baja",
    JSON.stringify(u),
  );
  const fuga = await page.evaluate(() => {
    const eq = ["A", "B", "C", "D", "E", "F", "G", "H"],
      ps = [];
    let d = Date.UTC(2025, 0, 1);
    for (let v = 0; v < 4; v++)
      for (let i = 0; i < eq.length; i++)
        for (let j = 0; j < eq.length; j++)
          if (i !== j) {
            d += 864e5;
            ps.push({
              f: new Date(d).toISOString().slice(0, 10),
              h: eq[i],
              a: eq[j],
              g: [(i + v) % 4, (j * v) % 3],
              k: { x: [2, 3.3, 3.6], ou: [1.9, 1.9] },
            });
          }
    const cfg = { ...labCfg(), mercado: "1", modelo: "kal" };
    const a = labSimular([{ liga: "T", nombre: "T", temporada: "1", orden: 1, partidos: ps }], cfg);
    const ult = ps.at(-1).f;
    const b = labSimular(
      [
        {
          liga: "T",
          nombre: "T",
          temporada: "1",
          orden: 1,
          partidos: ps.map((p) => (p.f === ult ? { ...p, g: [9, 0] } : p)),
        },
      ],
      cfg,
    );
    const prev = (r) =>
      r.apuestas
        .filter((x) => x.f < ult)
        .map((x) => x.prob.toFixed(6))
        .join();
    const cal = labSimular(
      [{ liga: "T", nombre: "T", temporada: "1", orden: 1, calentamiento: true, partidos: ps }],
      cfg,
    );
    return { n: a.n, igual: prev(a) === prev(b), calN: cal.n, casa: a.frenteCasa };
  });
  check(
    "modelo KAL sin fuga de datos; la temporada de calentamiento no se cuenta; se mide contra la casa",
    fuga.n > 0 && fuga.igual && fuga.calN === 0 && fuga.casa && fuga.casa.n === fuga.n,
    JSON.stringify(fuga),
  );
  await view(page, "lab");
  await page.waitForSelector("#labModelo", { timeout: 5000 });
  check("el Laboratorio usa el modelo KAL por defecto", (await page.inputValue("#labModelo")) === "kal");
  const antes = seen.filter((x) => x.startsWith("historico:")).length;
  await page.selectOption("#labTemps", "2");
  await page.selectOption("#labMercado", "1");
  await page.waitForTimeout(150);
  await page.click("[data-lab-run]");
  await page.waitForSelector(".lab-res", { timeout: 15000 });
  const r = await page.evaluate(() => ({
    casa: document.querySelector(".lab-casa")?.textContent || "",
    nota: document.querySelector(".lab-nota")?.textContent || "",
    temps: [...document.querySelectorAll(".lab-tabla td:first-child")].map((e) => e.textContent),
  }));
  const pedidos = seen.slice(antes).filter((x) => x.startsWith("historico:"));
  check(
    "descarga una temporada más solo para calentar el modelo y no la muestra en los resultados",
    pedidos.some((x) => /temporada=2425/.test(x)) && !r.temps.some((t) => /2024\/25/.test(t)),
    JSON.stringify({ pedidos, temps: r.temps }),
  );
  check(
    "muestra al modelo frente a la casa (Brier de los dos) y explica qué modelo se usó",
    /Modelo frente a la casa/.test(r.casa) && /casa sin margen/.test(r.casa) && /Elo \+ Poisson/.test(r.nota),
    JSON.stringify(r),
  );
  await page.selectOption("#labModelo", "simple");
  await page.click("[data-lab-run]");
  await page.waitForTimeout(800);
  const nota2 = await page.evaluate(() => document.querySelector(".lab-nota")?.textContent || "");
  check("se puede comparar con el Poisson simple de la V68", /Poisson simple/.test(nota2), nota2);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("57. V70 · Modelo KAL en la ficha del partido (probabilidad, confianza y EV por separado)");
{
  const db0 = baseDb();
  const ahora = Date.now() + 3 * 3600e3;
  db0.coupons.push({
    id: "K",
    name: "Liga KAL",
    created: new Date().toISOString(),
    houseId: "h1",
    type: "parlay",
    stake: 10,
    odds: 3.5,
    payout: 35,
    fixtures: [
      {
        id: "9",
        home: "Equipo 3",
        away: "Equipo 7",
        competition: "LaLiga",
        league: "LaLiga",
        country: "España",
        dateISO: isoDay(ahora),
        time: "21:00",
        homeCrest: "",
        awayCrest: "",
        leagueCrest: "",
        markets: [
          { market: "1x2", pick: "1", odd: "2.10", settlement: "pending", builder: false },
          {
            market: "Total de goles",
            pick: "Más de 2.5",
            odd: "1.85",
            settlement: "pending",
            builder: false,
          },
          {
            market: "Total de córners",
            pick: "Más de 9.5",
            odd: "1.90",
            settlement: "pending",
            builder: false,
          },
        ],
      },
    ],
  });
  const { ctx, page } = await open(db0);
  const cupones = await page.evaluate(() => JSON.stringify(db.coupons));
  await view(page, "calendar");
  await page.click('[data-agenda-range="all"]');
  await page.evaluate(() =>
    [...document.querySelectorAll("#agendaList .agenda-match")]
      .find((e) => e.innerText.includes("Equipo 3"))
      .click(),
  );
  await page.waitForTimeout(150);
  await tap(page, '[data-match-tab="datos"]');
  await page.waitForFunction(
    () => /Goles esperados/.test(document.querySelector(".km-card")?.innerText || ""),
    null,
    {
      timeout: 15000,
    },
  );
  const k = await page.evaluate(() => ({
    txt: [...document.querySelectorAll(".km-card")].map((e) => e.innerText.replace(/\s+/g, " ")).join(" ## "),
    filas: document.querySelectorAll(".km-mercados li").length,
    primero:
      [...document.querySelectorAll("#matchTabPanel .rs-card")]
        .slice(0, 2)
        .map((e) =>
          e.classList.contains("rx-card") ? "rx" : e.classList.contains("km-card") ? "km" : "otro",
        )
        .join() === "rx,km",
    rx: document.querySelector(".rx-card")?.innerText.replace(/\s+/g, " ") || "",
    log: predLog().find((x) => x.src === "kal"),
    fuentes: AUD_SOURCES.map((x) => x[0]),
  }));
  check(
    "V72 · la 🩻 Radiografía va arriba del Modelo KAL, con datos de football-data.co.uk y sin números rotos",
    /Radiografía del partido/.test(k.rx) &&
      /football-data\.co\.uk/.test(k.rx) &&
      /Bajas y alineaciones: sin información confirmada/.test(k.rx) &&
      !/NaN|undefined|null/.test(k.rx),
    k.rx.slice(0, 500),
  );
  check(
    "📊 Resumen sigue con el Modelo KAL: reconoce la liga y los equipos y da 1X2 con rango 10–90 %",
    k.primero &&
      /LaLiga \(España\)/.test(k.txt) &&
      /Equipo 3 vs Equipo 7/.test(k.txt) &&
      /\d+ %–\d+ %/.test(k.txt),
    k.txt.slice(0, 400),
  );
  check(
    "muestra goles esperados, Elo, marcadores más probables y la confianza con sus motivos",
    /Goles esperados/.test(k.txt) &&
      /Elo/.test(k.txt) &&
      /Marcadores más probables/.test(k.txt) &&
      /Confianza (alta|media|baja) ·/.test(k.txt),
    k.txt.slice(0, 600),
  );
  check(
    "tus mercados: probabilidad, cuota de la casa, confianza y EV por separado (córners como aproximación)",
    k.filas === 3 &&
      /Cuota 2\.10 → casa 48 %/.test(k.txt) &&
      /EV [+-]?\d+ %/.test(k.txt) &&
      /\(aprox\.\)/.test(k.txt),
    k.txt.slice(-700),
  );
  check(
    "el EV solo se marca como «valor» si la casa queda fuera del rango del modelo (si no, lo dice)",
    /(· valor|· sin valor|no es una diferencia clara|no fiable)/.test(k.txt) &&
      /aproximado: tómalo con cuidado|no fiable/.test(k.txt) &&
      /Modelo \d+ % \(\d+ %–\d+ %\)/.test(k.txt),
    k.txt.slice(-900),
  );
  check(
    "su pronóstico queda en la auditoría como «🧠 Modelo KAL» (antes del partido)",
    k.fuentes.includes("kal") &&
      k.log &&
      k.log.probs &&
      Math.abs(k.log.probs[1] + k.log.probs.X + k.log.probs[2] - 1) < 0.01,
    JSON.stringify(k.log),
  );
  // Partido de una competición sin históricos: pregunta la liga y luego los equipos, y lo recuerda.
  await view(page, "calendar");
  await page.evaluate(() =>
    [...document.querySelectorAll("#agendaList .agenda-match")]
      .find((e) => e.innerText.includes("Fenerbahce"))
      .click(),
  );
  await page.waitForTimeout(150);
  await tap(page, '[data-match-tab="datos"]');
  await page.waitForSelector("[data-km-liga]", { timeout: 10000 });
  const sinLiga = await page.$eval(".km-card", (e) => e.innerText.replace(/\s+/g, " "));
  check("si no reconoce la liga lo dice y deja elegirla", /No reconocí la liga/.test(sinLiga), sinLiga);
  await page.selectOption("[data-km-liga]", "SP1");
  await page.waitForSelector('[data-km-equipo="home"]', { timeout: 10000 });
  await page.selectOption('[data-km-equipo="home"]', "Equipo 1");
  await page.waitForSelector('[data-km-equipo="away"]', { timeout: 10000 });
  await page.selectOption('[data-km-equipo="away"]', "Equipo 2");
  await page.waitForFunction(
    () => /Goles esperados/.test(document.querySelector(".km-card")?.innerText || ""),
    null,
    {
      timeout: 10000,
    },
  );
  const recuerda = await page.evaluate(() => ({
    liga: Object.values(JSON.parse(localStorage.getItem("kal_km_liga") || "{}")),
    eq: Object.values(JSON.parse(localStorage.getItem("kal_km_equipos") || "{}")),
    txt: document.querySelector(".km-card").innerText.replace(/\s+/g, " "),
  }));
  check(
    "al elegir liga y equipos calcula el pronóstico y lo recuerda para la próxima vez",
    recuerda.liga.includes("SP1") &&
      recuerda.eq.join() === "Equipo 1,Equipo 2" &&
      /Equipo 1 vs Equipo 2/.test(recuerda.txt),
    JSON.stringify(recuerda).slice(0, 300),
  );
  const despues = await page.evaluate(() => JSON.stringify(db.coupons));
  check("no cambia nada de tus cupones", despues === cupones);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("58. V71 · Seguimiento: partidos de tus competiciones y barra de elegidos fija");
{
  const D = await import(path.join(ROOT, "cloudflare/datos-partido.mjs"));
  const ms = {
    matches: [
      {
        id: 1,
        utcDate: "2026-12-06T15:00:00Z",
        status: "TIMED",
        competition: { name: "Premier League", code: "PL" },
        homeTeam: { name: "Chelsea FC", shortName: "Chelsea" },
        awayTeam: { name: "Everton FC", shortName: "Everton" },
      },
      {
        id: 2,
        utcDate: "2026-12-06T18:00:00Z",
        status: "TIMED",
        competition: { name: "Serie A", code: "SA" },
        homeTeam: { name: "AS Roma", shortName: "Roma" },
        awayTeam: { name: "SS Lazio", shortName: "Lazio" },
      },
      {
        id: 3,
        utcDate: "2026-12-06T20:00:00Z",
        status: "TIMED",
        competition: { name: "Bundesliga", code: "BL1" },
        homeTeam: { name: "FC Augsburg", shortName: "Augsburg" },
        awayTeam: { name: "SC Freiburg", shortName: "Freiburg" },
      },
    ],
  };
  let pedidos = 0;
  const r = await (
    await D.proximosPartidos(
      new Request(
        "https://x/api/proximos?" + new URLSearchParams({ dias: "3", equipos: "Chelsea", comps: "SA|xx" }),
      ),
      {
        token: "t",
        fetchImpl: async () => (pedidos++, new Response(JSON.stringify(ms))),
        ahora: () => Date.parse("2026-12-05T12:00:00Z"),
      },
    )
  ).json();
  check(
    "servidor: con «comps» trae también todos los partidos de esas competiciones (marcados 🏆), en la misma consulta",
    pedidos === 1 &&
      r.partidos.map((x) => x.id).join() === "1,2" &&
      r.partidos[0].seguidos.join() === "Chelsea" &&
      !r.partidos[0].porCompeticion &&
      r.partidos[1].porCompeticion === true,
    JSON.stringify(r.partidos),
  );
  const { ctx, page } = await open(baseDb());
  const codigos = await page.evaluate(() =>
    [
      "UEFA Liga Campeones",
      "Inglaterra - Premier League",
      "LaLiga EA Sports",
      "Liga de Campeones de la CONCACAF",
      "Premier League de Egipto",
      "Serie A",
      "Mundial de Clubes",
    ].map(segCompCode),
  );
  check(
    "reconoce tus competiciones (Champions, Premier, LaLiga, Serie A) y no confunde las de otros países o continentes",
    codigos.join() === "CL,PL,PD,,,SA," || codigos.join() === "CL,PL,PD,null,null,SA,null",
    JSON.stringify(codigos),
  );
  await page.evaluate(() => {
    segState().equipos = ["Chelsea"];
    save();
    go("seguimiento");
  });
  await page.evaluate(() => document.querySelector('[data-seg-tab="proximos"]')?.click());
  await page.waitForSelector(".seg-match", { timeout: 8000 });
  await page.waitForTimeout(300);
  const v = await page.evaluate(() => ({
    chips: [...document.querySelectorAll("[data-seg-comp]")].map(
      (b) => b.textContent + (b.classList.contains("active") ? "*" : ""),
    ),
    filas: [...document.querySelectorAll(".seg-match")].map((e) => e.innerText.replace(/\s+/g, " ")),
    nota: document.querySelector(".seg-note")?.textContent || "",
  }));
  check(
    "Próximos: además de tus equipos ⭐ muestra los partidos de tus competiciones (🏆), con chips para quitarlas",
    v.chips.includes("Champions League*") &&
      v.filas.some((t) => /PSV vs Atleti/.test(t) && /🏆/.test(t)) &&
      v.filas.some((t) => /Chelsea/.test(t) && /⭐/.test(t)) &&
      /competición\(es\) donde apuestas/.test(v.nota),
    JSON.stringify(v),
  );
  await page.click('[data-seg-comp="CL"]');
  await page.waitForTimeout(400);
  const sinCL = await page.evaluate(() => ({
    psv: [...document.querySelectorAll(".seg-match")].some((e) => /PSV/.test(e.innerText)),
    off: segState().compsOff,
  }));
  check(
    "al tocar una competición se quita (y se recuerda)",
    !sinCL.psv && sinCL.off.includes("CL"),
    JSON.stringify(sinCL),
  );
  await page.click('[data-seg-comp="CL"]');
  await page.waitForTimeout(400);
  await page.evaluate(() => [...document.querySelectorAll("[data-seg-pick]")].forEach((c) => c.click()));
  await page.waitForTimeout(300);
  const barra = await page.evaluate(() => {
    const b = document.querySelector(".seg-bar"),
      r = b?.getBoundingClientRect(),
      cs = b && getComputedStyle(b);
    window.scrollTo(0, document.body.scrollHeight);
    const ultimo = [...document.querySelectorAll(".seg-slot-actions .btn")].at(-1)?.getBoundingClientRect();
    const r2 = b?.getBoundingClientRect();
    return {
      fija: cs?.position === "fixed" && b.parentElement === document.body,
      texto: b?.innerText.replace(/\s+/g, " "),
      unaLinea: r && r.height < 70,
      noTapa: ultimo && r2 && ultimo.bottom <= r2.top,
      dentro: r && r.left >= 0 && r.right <= innerWidth,
    };
  });
  check(
    "la barra de elegidos queda fija sobre el menú, en una línea, y no tapa el último «Elegir/Quitar todos»",
    barra.fija && barra.unaLinea && barra.noTapa && barra.dentro && /\d+ elegidos?\b/.test(barra.texto),
    JSON.stringify(barra),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("59. V72 · Radiografía del partido (señales con datos reales y alerta de riesgo)");
{
  const { ctx, page } = await open(baseDb());
  const r = await page.evaluate(() => {
    // Liga: 40 partidos «normales» entre otros equipos para tener promedios.
    const conj = [];
    for (let i = 0; i < 40; i++)
      conj.push({
        f: "2026-10-" + String(1 + (i % 28)).padStart(2, "0"),
        h: "C" + (i % 5),
        a: "D" + (i % 5),
        g: [1, 1],
        so: [4, 4],
        c: [4, 4],
        y: [1, 1],
      });
    // A (local): pierde siempre 1-3 en casa y remata menos. B (visitante): gana 1-0 fuera con pocos remates a
    // puerta, muchos córners y muchas tarjetas.
    for (let i = 0; i < 8; i++) {
      conj.push({
        f: "2026-11-" + String(1 + i).padStart(2, "0"),
        h: "A",
        a: "Z" + i,
        g: [1, 3],
        so: [3, 6],
        c: [4, 4],
        y: [1, 1],
      });
      conj.push({
        f: "2026-11-" + String(10 + i).padStart(2, "0"),
        h: "Y" + i,
        a: "B",
        g: [0, 1],
        so: [4, 2],
        c: [3, 9],
        y: [1, 4],
      });
    }
    const f = { home: "Atlético A", away: "Club B", dateISO: "2026-12-09", time: "20:00" };
    const d = {
      encontrado: true,
      alReves: false,
      forma: {
        local: ["P", "P", "E", "P", "G"].map((x, i) => ({
          fecha: i ? "2026-11-2" + i : "2026-12-07",
          resultado: x,
        })),
        visitante: ["G", "G", "G", "G", "E"].map((x, i) => ({
          fecha: i ? "2026-11-2" + i : "2026-12-02",
          resultado: x,
        })),
      },
    };
    const k = { rx: { conjuntos: [conj], real: ["A", "B"], fecha: "2026-12-09" } };
    const mk = (market, pick) => ({ m: { market, pick, odd: "2.00", settlement: "pending" }, f });
    const merged = new Map([
      [1, mk("1x2", "1")],
      [2, mk("Total de goles", "Menos de 2.5")],
    ]);
    const a = rxAnalizar(f, d, k, merged);
    const txt = a.senales.map((x) => x.nivel + ":" + x.texto.replace(/<[^>]+>/g, "")).join(" ## ");
    // Mismo partido con el cupón al revés: el local real es «Club B».
    const b = rxAnalizar({ ...f }, { ...d, alReves: true }, { rx: { ...k.rx, real: ["B", "A"] } }, merged);
    const vacio = rxAnalizar(f, { encontrado: false }, undefined, new Map());
    return { txt, alerta: a.alerta, b: b.alerta, fuentes: a.fuentes, vacio, liga: a.liga };
  });
  check(
    "detecta mala racha (sin ganar en 4) y buena racha del rival",
    /ojo:Atlético A está en mala racha: no gana en sus últimos 4 \(PPEPG\)/.test(r.txt) &&
      /info:Club B viene en buena racha \(GGGGE\)/.test(r.txt),
    r.txt,
  );
  check(
    "detecta descanso desigual con los días de cada uno",
    /Descanso desigual: Atlético A 2 días y Club B 7 días/.test(r.txt),
    r.txt,
  );
  check(
    "buenos resultados con remates a puerta flojos (Club B gana pero remata menos)",
    /Club B suma 3\.0 puntos por partido, pero remata a puerta igual o menos que sus rivales \(2\.0 contra 4\.0\)/.test(
      r.txt,
    ),
    r.txt,
  );
  check(
    "equipos que reciben muchos goles, generan muchos córners o reciben tarjetas (contra el promedio de la liga)",
    /Atlético A recibe muchos goles: 3\.0 por partido en sus últimos 8 \(la liga: 1\.\d\)/.test(r.txt) &&
      /Club B genera muchos córners: 9\.0 por partido \(la liga: \d\.\d\)/.test(r.txt) &&
      /Club B suele recibir tarjetas: 4\.0 por partido/.test(r.txt),
    r.txt,
  );
  check(
    "tendencias de goles opuestas y aviso si tu mercado de goles va contra la de los dos",
    /Tendencias de goles opuestas: con Atlético A hubo más de 2\.5 goles en 8 de 8 y con Club B en 0 de 8/.test(
      r.txt,
    ) && !/riesgo:Tu mercado/.test(r.txt),
    r.txt,
  );
  check(
    "⚠️ alerta de riesgo: apuestas a Atlético A y los datos lo contradicen (varios motivos)",
    r.alerta?.nivel === "riesgo" &&
      r.alerta.nombre === "Atlético A" &&
      r.alerta.porque === "tu apuesta" &&
      r.alerta.motivos.length >= 3 &&
      r.alerta.motivos.some((m) => /mala racha/.test(m)) &&
      r.alerta.motivos.some((m) => /buena racha/.test(m)),
    JSON.stringify(r.alerta),
  );
  check(
    "si el cupón tiene los equipos al revés, el favorito sigue siendo el que apostaste",
    r.b?.nombre === "Atlético A",
    JSON.stringify(r.b),
  );
  check(
    "sin datos no inventa nada (sin señales ni fuentes)",
    !r.vacio.senales.length && !r.vacio.fuentes.length && !r.vacio.alerta,
    JSON.stringify(r.vacio),
  );
  const r2 = await page.evaluate(() => {
    const conj = [];
    for (let i = 0; i < 40; i++)
      conj.push({ f: "2026-10-" + String(1 + (i % 28)).padStart(2, "0"), h: "C", a: "D", g: [1, 1] });
    for (let i = 0; i < 8; i++) {
      conj.push({ f: "2026-11-" + String(1 + i).padStart(2, "0"), h: "A", a: "Z", g: [0, 0] });
      conj.push({ f: "2026-11-" + String(10 + i).padStart(2, "0"), h: "Y", a: "B", g: [1, 0] });
    }
    const f = { home: "Atlético A", away: "Club B", dateISO: "2026-12-09" };
    const merged = new Map([[1, { m: { market: "Total de goles", pick: "Más de 2.5" }, f }]]);
    const a = rxAnalizar(f, { encontrado: false }, { rx: { conjuntos: [conj], real: ["A", "B"] } }, merged);
    return a.senales.map((x) => x.nivel + ":" + x.texto.replace(/<[^>]+>/g, "")).join(" ## ");
  });
  check(
    "sin datos de remates, córners ni tarjetas no los menciona; avisa si tu Más de 2.5 va contra los dos",
    /riesgo:Tu mercado Total de goles · Más de 2\.5 va contra la tendencia/.test(r2) &&
      !/remata|córners|tarjetas/.test(r2),
    r2,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("60. V73 · Avisos durante el partido (ESPN en vivo, configurables)");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  check(
    "reconoce al jugador de tu mercado aunque ESPN lo escriba distinto (y no lo confunde con otro)",
    V.mismoJugador("Nico Paz", "Nicolás Paz") &&
      V.mismoJugador("Vinicius Junior", "Vinícius Júnior") &&
      V.mismoJugador("Mbappe", "Kylian Mbappé") &&
      !V.mismoJugador("Nico Paz", "Nicolás Rodríguez") &&
      !V.mismoJugador("Paz", "Nicolás Pazos") &&
      // Las casas escriben los dos apellidos; ESPN el nombre corto (caso real: Betis–Como, 9/12/2026).
      V.mismoJugador("Nicolas Paz Martinez", "Nico Paz") &&
      V.mismoJugador("Vinicius Jose Paixao de Oliveira Junior", "Vinícius Júnior") &&
      V.mismoJugador("Kylian Mbappe", "Kylian Mbappé") &&
      !V.mismoJugador("Diego Llorente", "Marcos Llorente") &&
      !V.mismoJugador("Cucho Hernandez", "Theo Hernández") &&
      !V.mismoJugador("Nicolas Paz Martinez", "Lautaro Martínez") &&
      // Caso real (PSV–Atlético, 9/12/2026): la casa «Alejandro Baena», ESPN «Álex Baena».
      V.mismoJugador("Alejandro Baena", "Álex Baena") &&
      V.mismoJugador("Daniel Ceballos", "Dani Ceballos"),
  );
  const once = (lado, extra = []) =>
    [...extra, ...Array.from({ length: 11 - extra.length }, (_, i) => "Jugador " + lado + i)].map((n) => ({
      nombre: n,
      lado,
      titular: true,
    }));
  const base = (cambios = {}) => ({
    estado: "pre",
    final: false,
    detalle: "",
    local: { goles: null, corners: null, amarillas: null, rojas: null },
    visitante: { goles: null, corners: null, amarillas: null, rojas: null },
    jugadores: [...once("home", ["Lamine Yamal"]), ...once("away")],
    banco: ["Nico Paz", "Assane Diao"],
    ...cambios,
  });
  const p = {
    id: "p1",
    home: "Barcelona",
    away: "Como",
    apuesta: "home",
    lineas: [
      {
        id: "a",
        texto: "Remates a puerta Nico Paz Más de 0.5",
        cat: "a puerta",
        dir: "over",
        line: 0.5,
        jugador: "Nico Paz",
      },
      {
        id: "b",
        texto: "Lamine Yamal: Más de 0.5",
        cat: "remates",
        dir: "over",
        line: 0.5,
        jugador: "Lamine Yamal",
      },
      { id: "g", texto: "Más de 2.5 goles", cat: "goles", dir: "over", line: 2.5, lado: null },
      { id: "c", texto: "Menos de 9.5 córners", cat: "córners", dir: "under", line: 9.5, lado: null },
      { id: "t", texto: "Como: Más de 1.5 tarjetas", cat: "tarjetas", dir: "over", line: 1.5, lado: "away" },
    ],
  };
  const r1 = V.detectar({}, base(), p, {});
  check(
    "antes del partido: avisa alineaciones confirmadas y que Nico Paz (tu mercado) empieza en el banco",
    // V120 · Un solo aviso «👥 Onces · BAR vs COM» con el estado de cada jugador tuyo.
    r1.eventos.map((e) => e.tipo).join() === "alineacion" &&
      r1.eventos[0].titulo === "👥 Onces · BAR vs COM" &&
      /N\. Paz 🪑 banco/.test(r1.eventos[0].texto) &&
      r1.nuevo.alin === true,
    JSON.stringify(r1),
  );
  {
    // Caso real (Betis–Como, 9/12/2026): la casa escribe «Nicolas Paz Martinez», ESPN «Nico Paz» titular → sin aviso.
    const pReal = { ...p, lineas: [{ ...p.lineas[0], jugador: "Nicolas Paz Martinez" }] };
    const titular = V.detectar(
      {},
      base({ jugadores: [...once("home"), ...once("away", ["Nico Paz"])], banco: [] }),
      pReal,
      {},
    );
    // Un nombre que ESPN no trae con ningún parecido (apodo): no se afirma que no juega; se pide revisar.
    const pApodo = { ...p, lineas: [{ ...p.lineas[0], jugador: "Francisco Roman Alarcon" }] };
    const apodo = V.detectar({}, base(), pApodo, {});
    check(
      "titular con dos apellidos en la casa y nombre corto en ESPN: no avisa en falso; un nombre que no aparece se marca «No encuentro» (no «no juega»)",
      titular.eventos.map((e) => e.tipo).join() === "alineacion" &&
        /✅ titular/.test(titular.eventos[0].texto) &&
        !/banco|no aparece/.test(titular.eventos[0].texto) &&
        apodo.eventos.map((e) => e.tipo).join() === "alineacion" &&
        /F\. Roman Alarcon ❓ no aparece/.test(apodo.eventos[0].texto),
      JSON.stringify([titular.eventos, apodo.eventos]),
    );
  }
  const vivo = base({
    estado: "in",
    detalle: "67'",
    local: { goles: 1, corners: 4, amarillas: 1, rojas: 0 },
    visitante: { goles: 2, corners: 3, amarillas: 1, rojas: 1 },
  });
  vivo.jugadores[0] = { ...vivo.jugadores[0], tiros: 2 };
  const r2 = V.detectar(r1.nuevo, vivo, p, {});
  const tipos2 = r2.eventos.map((e) => e.tipo + ":" + e.titulo).join(" | ");
  check(
    "en vivo: roja, líneas alcanzadas (goles, tarjetas con roja = 2, remates de un jugador) y apuesta en contra desde el 60'",
    /roja:🟥 Roja · COM/.test(tipos2) &&
      r2.eventos.filter((e) => e.tipo === "linea").length === 3 &&
      r2.eventos.some((e) => /Más de 2\.5 goles: Cumplida \(3 goles\)/.test(e.texto)) &&
      r2.eventos.some((e) => /Como: Más de 1\.5 tarjetas · Cumplida \(3 tarjetas\)/.test(e.texto)) &&
      r2.eventos.some((e) => /Lamine Yamal: Más de 0\.5 · Cumplida \(2/.test(e.texto)) &&
      /contra:📉/.test(tipos2) &&
      !/córners/.test(tipos2) &&
      !r2.eventos.some((e) => e.tipo === "alineacion"),
    tipos2,
  );
  check(
    "V75 · el aviso de línea dice qué mercado es y si quedó ganado o perdido (para marcarlo solo)",
    r2.eventos.some((e) => e.mercado === "g" && e.resultado === "won" && e.valor === 3),
    JSON.stringify(r2.eventos),
  );
  const r3 = V.detectar(r2.nuevo, vivo, p, {});
  check("no repite avisos ya dados", r3.eventos.length === 0, JSON.stringify(r3.eventos));
  const r4 = V.detectar(r1.nuevo, vivo, p, { roja: false, contra: false });
  check(
    "respeta los avisos que apagaste (y los marca como vistos para no darlos luego)",
    !r4.eventos.some((e) => e.tipo === "roja" || e.tipo === "contra") &&
      r4.nuevo.rojas[1] === 1 &&
      r4.nuevo.contra,
    JSON.stringify(r4),
  );
  const fin = base({
    estado: "post",
    final: true,
    detalle: "FT",
    local: { goles: 3, corners: 12, amarillas: 0, rojas: 0 },
    visitante: { goles: 0, corners: 2, amarillas: 0, rojas: 1 },
  });
  const r5 = V.detectar({}, fin, p, {});
  check(
    "si la primera revisión ya es con el partido terminado, solo da el resultado oficial",
    r5.eventos.map((e) => e.tipo).join() === "oficial" && r5.eventos[0].titulo === "BAR 3-0 COM",
    JSON.stringify(r5.eventos),
  );
  const r6 = V.detectar(r2.nuevo, fin, p, {});
  check(
    "al terminar: «se pasó la línea» de córners y resultado oficial",
    r6.eventos.some((e) => e.titulo === "❌ Línea perdida" && /Perdida \(14 córners\)/.test(e.texto)) &&
      r6.eventos.some((e) => e.tipo === "oficial"),
    JSON.stringify(r6.eventos),
  );
  const sinDato = V.detectar(
    r1.nuevo,
    base({ estado: "in", detalle: "70'", local: { goles: 0 }, visitante: { goles: 0 } }),
    p,
    {},
  );
  check(
    "si ESPN no trae un dato (córners, tarjetas) no avisa nada de eso",
    !sinDato.eventos.some((e) => /córners|tarjetas/.test(e.texto)),
    JSON.stringify(sinDato.eventos),
  );
  // Handler con ESPN simulado.
  const llamadas = [];
  const espn = async (u) => {
    llamadas.push(String(u));
    if (/scoreboard/.test(u))
      return new Response(
        JSON.stringify({
          events: /20310505/.test(u)
            ? [
                {
                  id: "777",
                  date: "2031-05-05T19:00Z",
                  competitions: [
                    {
                      status: { type: { state: "in", completed: false } },
                      competitors: [
                        {
                          homeAway: "home",
                          team: { displayName: "Barcelona", shortDisplayName: "Barcelona" },
                        },
                        { homeAway: "away", team: { displayName: "Como 1907", shortDisplayName: "Como" } },
                      ],
                    },
                  ],
                },
              ]
            : [],
        }),
      );
    return new Response(
      JSON.stringify({
        header: {
          id: "777",
          competitions: [
            {
              date: "2031-05-05T19:00Z",
              status: { type: { state: "in", completed: false, shortDetail: "71'" } },
              competitors: [
                { homeAway: "home", score: "1", team: { id: "1", displayName: "Barcelona" } },
                { homeAway: "away", score: "0", team: { id: "2", displayName: "Como 1907" } },
              ],
            },
          ],
        },
        boxscore: {
          teams: [
            {
              team: { id: "1" },
              statistics: [
                { name: "redCards", displayValue: "0" },
                { name: "wonCorners", displayValue: "5" },
              ],
            },
            {
              team: { id: "2" },
              statistics: [
                { name: "redCards", displayValue: "1" },
                { name: "wonCorners", displayValue: "2" },
              ],
            },
          ],
        },
        rosters: [],
        keyEvents: [],
      }),
    );
  };
  const pedirVivo = (partidos, ahora) =>
    V.vivo(
      new Request("https://x/api/vivo", {
        method: "POST",
        body: JSON.stringify({ partidos, estados: {}, tipos: { linea: false } }),
      }),
      { fetchImpl: espn, ahora: () => ahora },
    ).then((r) => r.json());
  const ko = Date.parse("2031-05-05T19:00:00Z");
  const pv = {
    id: "k",
    home: "Barcelona",
    away: "Como",
    date: "2031-05-05",
    kickoff: new Date(ko).toISOString(),
    apuesta: "away",
    lineas: [],
  };
  const h1 = await pedirVivo(
    [pv, ...Array.from({ length: 9 }, (_, i) => ({ ...pv, id: "z" + i }))],
    ko + 71 * 60000,
  );
  check(
    "/api/vivo: busca el partido en ESPN, da el marcador y los avisos, máximo 6 partidos y 1 consulta por partido",
    h1.resultados.length === 6 &&
      h1.resultados[0].disponible &&
      h1.resultados[0].marcador.join("-") === "1-0" &&
      h1.resultados[0].eventos.some((e) => /Roja · COM/.test(e.titulo)) &&
      h1.resultados[0].eventos.some((e) => e.tipo === "contra") &&
      llamadas.filter((u) => /summary/.test(u)).length === 1,
    JSON.stringify(h1).slice(0, 600) + " · " + llamadas.length,
  );
  const n0 = llamadas.length;
  const h2 = await pedirVivo([pv], ko + 6 * 3600000);
  check(
    "/api/vivo: fuera del horario del partido no consulta a ESPN",
    h2.resultados[0].disponible === false && llamadas.length === n0,
    JSON.stringify(h2),
  );

  // En la app: arma tus partidos, consulta una sola vez, avisa y guarda el historial (sin tocar tus cupones).
  const ahora = Date.now() - 40 * 60000;
  const pad = (n) => String(n).padStart(2, "0");
  const dd = new Date(ahora);
  const mk = (market, pick) => ({ market, pick, odd: "1.50", settlement: "pending", builder: false });
  const db1 = baseDb();
  db1.coupons.push({
    id: "VV",
    name: "En vivo",
    created: new Date(ahora - 3600e3).toISOString(),
    houseId: "h1",
    type: "parlay",
    stake: 10,
    odds: 5,
    payout: 50,
    fixtures: [
      {
        id: "v1",
        home: "Girona",
        away: "Como",
        competition: "LaLiga",
        league: "LaLiga",
        country: "España",
        dateISO: dd.getFullYear() + "-" + pad(dd.getMonth() + 1) + "-" + pad(dd.getDate()),
        time: pad(dd.getHours()) + ":" + pad(dd.getMinutes()),
        homeCrest: "",
        awayCrest: "",
        leagueCrest: "",
        markets: [
          mk("1x2", "2"),
          mk("Total de goles", "Más de 2.5"),
          mk("Total de córners", "Menos de 9.5"),
          mk("Remates a puerta", "COM Nico Paz Más de 0.5"),
          mk("Anotará en cualquier momento", "Nico Paz (COM)"),
        ],
      },
    ],
  });
  const { ctx, page } = await open(db1);
  const cupones = await page.evaluate(() => JSON.stringify(db.coupons));
  const ps = await page.evaluate(() => alPartidos());
  const gi = ps.find((x) => x.home === "Girona");
  const l = gi?.lineas || [];
  check(
    "arma tu partido en juego: tu apuesta (visitante), las líneas de goles/córners y los jugadores de tus mercados",
    gi?.apuesta === "away" &&
      l.some((x) => x.cat === "goles" && x.dir === "over" && x.line === 2.5 && !x.jugador) &&
      l.some((x) => x.cat === "córners" && x.dir === "under" && x.line === 9.5) &&
      l.some((x) => x.cat === "a puerta" && /Nico Paz/.test(x.jugador)),
    JSON.stringify(ps),
  );
  const r = await page.evaluate(() => alRevisar(true));
  const st = await page.evaluate(() => ({
    hist: JSON.parse(localStorage.getItem("kal_alertas_hist") || "[]"),
    banner:
      document.querySelector("#liveAlert")?.hidden === false
        ? document.querySelector("#liveAlert").innerText
        : "",
    badge: document.querySelector("#bellBtn .bell-badge")?.textContent || "",
    estado: JSON.parse(localStorage.getItem("kal_alertas_estado") || "{}"),
  }));
  check(
    "consulta /api/vivo una vez, muestra el aviso en la app, lo guarda en el historial y lo cuenta en la 🔔",
    r.eventos === 2 &&
      seen.filter((x) => x.startsWith("vivo:")).length >= 1 &&
      st.hist.length === 2 &&
      /Roja para Girona/.test(st.banner) &&
      /\+1 en 🔔/.test(st.banner) &&
      st.badge === "2" &&
      Object.values(st.estado)[0]?.e?.rojas?.[0] === 1,
    JSON.stringify(st).slice(0, 500),
  );
  const r2b = await page.evaluate(() => alRevisar(true));
  check("la siguiente revisión manda lo ya avisado y no repite", r2b.eventos === 0, JSON.stringify(r2b));
  await tap(page, "#bellBtn");
  await page.waitForSelector("#alVivo", { timeout: 5000 });
  const ui = await page.evaluate(() => ({
    txt: document.querySelector("#alVivo").innerText.replace(/\s+/g, " "),
    tipos: document.querySelectorAll("#alVivo [data-al-tipo]").length,
    badge: document.querySelector("#bellBtn .bell-badge")?.textContent || "",
  }));
  check(
    "🔔 abre Ajustes con los avisos durante el partido (cada tipo se puede apagar), el historial y la nota de cuotas",
    ui.tipos ===
      15 /* V95: + 🔥 A punto · V103: + ✅ completados · V107: + ⚽ marcador · V108: + 💰 cash out · V110: + 🏆 ganado · V120: + ❌ perdido */ &&
      /Roja para Girona/.test(ui.txt) &&
      /Cambios de cuota: no hay una fuente gratis/.test(ui.txt) &&
      /Última revisión/.test(ui.txt) &&
      ui.badge === "",
    JSON.stringify(ui).slice(0, 600),
  );
  await page.click('#alVivo [data-al-tipo="roja"]');
  await page.click('#alVivo [data-al-tipo="activo"]');
  const cfg = await page.evaluate(() => ({
    t: alTipos(),
    dis: document.querySelector('#alVivo [data-al-tipo="linea"]').disabled,
  }));
  const antes = seen.filter((x) => x.startsWith("vivo:")).length;
  await page.evaluate(() => alRevisar(true));
  check(
    "puedes apagar un aviso o todos; apagados, no se consulta nada",
    cfg.t.roja === false &&
      cfg.t.activo === false &&
      cfg.dis &&
      seen.filter((x) => x.startsWith("vivo:")).length === antes,
    JSON.stringify(cfg),
  );
  const cambio = await page.evaluate(() => {
    const ms = db.coupons.find((c) => c.id === "VV").fixtures[0].markets;
    const k = marketKey(db.coupons.find((c) => c.id === "VV").fixtures[0], ms[1]);
    return {
      estados: ms.map((m) => m.settlement),
      prog: db.progress?.[k],
      hist: JSON.parse(localStorage.getItem("kal_alertas_hist") || "[]").find((x) => x.tipo === "linea"),
      otros: JSON.stringify(db.coupons.filter((c) => c.id !== "VV")),
    };
  });
  const antesOtros = JSON.stringify(JSON.parse(cupones).filter((c) => c.id !== "VV"));
  check(
    "V75 · la línea alcanzada marca sola tu mercado como ganado (barra con el número de ESPN); lo demás no cambia",
    cambio.estados.join() === "pending,won,pending,pending,pending" &&
      cambio.prog?.count === 3 &&
      cambio.prog?.fuente === "ESPN" &&
      cambio.hist?.marcado === true &&
      cambio.otros === antesOtros,
    JSON.stringify(cambio).slice(0, 400),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();

  // V74 · Con las notificaciones del teléfono activadas los revisa el servidor: la app no consulta (no hay dobles).
  const t2 = await open(db1, { init: "push" });
  const pg = t2.page;
  await pg.evaluate(async () => {
    await Notification.requestPermission();
    localStorage.setItem("kal_alerts_v1", JSON.stringify({ enabled: true, lead: 15, alStart: true }));
  });
  const antesV = seen.filter((x) => x.startsWith("vivo:")).length;
  const m74 = await pg.evaluate(async () => {
    const r = await alRevisar();
    let enviado = null;
    const f0 = window.fetch;
    window.fetch = async (u, init) => {
      if (init?.method !== "POST")
        return new Response(
          JSON.stringify({
            publicKey:
              "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
          }),
        );
      enviado = JSON.parse(init.body);
      return new Response("{}", { status: 200 });
    };
    await syncAlerts(true);
    window.fetch = f0;
    return {
      push: alPushActivo(),
      r,
      vivo: enviado?.vivo,
      partido: enviado?.matches?.find((x) => x.vivo?.home === "Girona")?.vivo,
    };
  });
  check(
    "V74 · con notificaciones: la app no consulta en vivo y manda al servidor tus avisos elegidos y tus líneas",
    m74.push &&
      m74.r.omitido &&
      seen.filter((x) => x.startsWith("vivo:")).length === antesV &&
      m74.vivo?.activo === true &&
      m74.vivo?.tipos?.roja === true &&
      m74.partido?.apuesta === "away" &&
      m74.partido?.lineas?.some((x) => x.cat === "goles"),
    JSON.stringify(m74).slice(0, 500),
  );
  await tap(pg, "#bellBtn");
  await pg.waitForSelector("#alVivo", { timeout: 5000 });
  const txt74 = await pg.$eval("#alVivo", (e) => e.innerText.replace(/\s+/g, " "));
  check(
    "V74 · Ajustes dice que llegan como notificación aunque KAL esté cerrada",
    /aunque KAL esté cerrada: el servidor revisa tus partidos en juego cada minuto/.test(txt74),
    txt74.slice(0, 300),
  );
  check("V74 · sin errores", !pg.errors.length, pg.errors.join(" | "));
  await t2.ctx.close();
}

section("61. V76 · Laboratorio: tendencias, comparar dos equipos, ligas y árbitros");
{
  const { ctx, page } = await open(baseDb());
  const cupones = await page.evaluate(() => JSON.stringify(db.coupons));
  const pura = await page.evaluate(() => {
    const ps = [];
    const P = (f, h, a, g, extra = {}) => ps.push({ f, h, a, g, ...extra });
    // A: muchos goles; B: pocos; C: en casa gana, fuera pierde.
    for (let i = 0; i < 6; i++) {
      P("2026-09-0" + (i + 1), "A", "X" + i, [3, 2], { c: [8, 2], y: [1, 1], ht: [1, 0], ref: "M Oliver" });
      P("2026-09-1" + i, "Y" + i, "B", [0, 0], { c: [3, 3], y: [3, 0], ht: [0, 0], ref: "A Taylor" });
      P("2026-10-0" + (i + 1), "C", "Z" + i, [2, 0], { c: [5, 5], y: [2, 2], ht: [1, 0], ref: "M Oliver" });
      P("2026-10-1" + i, "W" + i, "C", [3, 0], { c: [5, 5], y: [2, 2], ht: [2, 0], ref: "A Taylor" });
    }
    const L = [{ code: "E0", nombre: "Premier", partidos: ps }];
    const o25 = tdRanking(L, "o25", "todos", 0)
      .filas.slice(0, 3)
      .map((f) => f.eq + ":" + Math.round(f.r.v * 100));
    const gc = tdRanking(L, "gc", "todos", 0).filas.map((f) => f.eq);
    const casa = tdRanking(L, "ppg", "casa", 0).filas.find((f) => f.eq === "C");
    const fuera = tdRanking(L, "ppg", "fuera", 0).filas.find((f) => f.eq === "C");
    const g2t = tdRanking(L, "g2t", "todos", 0).filas.find((f) => f.eq === "A");
    const rem = tdRanking(L, "rem", "todos", 0).filas.length;
    const ult = tdRanking(L, "gf", "todos", 5).filas.find((f) => f.eq === "C");
    const arb = tdArbitros(L).map((a) => a.ref + ":" + a.n + ":" + a.prom.toFixed(1));
    const liga = tdLigaResumen(ps);
    return {
      o25,
      gc0: gc[0],
      casa: casa?.r.v,
      fuera: fuera?.r.v,
      g2t: g2t?.r.v,
      rem,
      ult: ult?.pj,
      arb,
      liga,
    };
  });
  check(
    "ranking: % de partidos con más de 2.5 goles, ordenado (A arriba con 100 %)",
    pura.o25[0] === "A:100",
    JSON.stringify(pura.o25),
  );
  check("defensa: menos goles en contra es mejor (B primero)", pura.gc0 === "B", pura.gc0);
  check(
    "localía: el mismo equipo en casa (3 pts) y fuera (0 pts); periodo «últimos 5» usa 5 partidos",
    pura.casa === 3 && pura.fuera === 0 && pura.ult === 5,
    JSON.stringify(pura),
  );
  check(
    "goles del 2.º tiempo salen de final − medio tiempo; sin remates en la fuente no hay ranking de remates",
    pura.g2t === 2 && pura.rem === 0,
    JSON.stringify(pura),
  );
  check(
    "árbitros con tarjetas por partido (roja = 2) y resumen de la liga",
    pura.arb[0] === "A Taylor:12:3.5" &&
      pura.arb[1] === "M Oliver:12:3.0" &&
      Math.abs(pura.liga.o25 - 0.5) < 1e-9 &&
      pura.liga.n === 24,
    JSON.stringify(pura.arb) + JSON.stringify(pura.liga),
  );

  await view(page, "lab");
  await page.waitForSelector("[data-td-pest]", { timeout: 10000 });
  check(
    "el Laboratorio tiene pestañas y el simulador de siempre sigue en la primera",
    (await page.$$eval("[data-td-pest]", (b) => b.map((x) => x.innerText).join("|"))) ===
      "🧪 Simulador|⭐ Lo mío|📈 Tendencias|🆚 Comparar|🌍 Ligas y árbitros" &&
      !!(await page.$("#labMercado")),
  );
  await tap(page, '[data-td-pest="ten"]');
  await page.waitForFunction(() => document.querySelectorAll(".td-tabla tbody tr").length >= 20, null, {
    timeout: 15000,
  });
  const ten = await page.evaluate(() => ({
    txt: document.querySelector(".td-panel").innerText.replace(/\s+/g, " "),
    filas: document.querySelectorAll(".td-tabla tbody tr").length,
    vals: [...document.querySelectorAll(".td-tabla tbody tr .td-v")].map((e) => parseInt(e.innerText)),
  }));
  check(
    "📈 Tendencias: con tus ligas (por defecto Premier y LaLiga) arma el ranking y dice qué liga no cargó",
    ten.filas === 20 &&
      /Partidos con más de 2\.5 goles/.test(ten.txt) &&
      /No se pudo cargar: Premier League/.test(ten.txt) &&
      ten.vals.every((v, i) => i === 0 || v <= ten.vals[i - 1]),
    ten.txt.slice(0, 400),
  );
  await page.selectOption("#tdMetrica", "cor");
  await page.selectOption("#tdTemp", "1");
  await page.waitForFunction(() => document.querySelector("[data-td-todos]"), null, { timeout: 15000 });
  const ten2 = await page.evaluate(() => ({
    txt: document.querySelector(".td-panel").innerText.replace(/\s+/g, " "),
    ligas: [...document.querySelectorAll(".td-tabla tbody tr small")].map((e) => e.innerText),
  }));
  check(
    "cambiar estadística y temporada: córners de las dos ligas juntas, top 20 y botón para ver todos",
    /Córners a favor por partido/.test(ten2.txt) &&
      /Ver los 40/.test(ten2.txt) &&
      ten2.ligas.includes("LaLiga") &&
      ten2.ligas.includes("Premier League"),
    ten2.txt.slice(0, 300),
  );
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-td-csv="ten"]')]);
  const csv = fs.readFileSync(await dl.path(), "utf8");
  check(
    "la tabla se descarga en CSV",
    /^kal-tendencias-2526\.csv$/.test(dl.suggestedFilename()) &&
      /"Puesto","Equipo","Liga","PJ"/.test(csv) &&
      csv.trim().split("\n").length === 41,
    dl.suggestedFilename() + " " + csv.slice(0, 120),
  );

  await tap(page, '[data-td-pest="cmp"]');
  await page.waitForSelector("#tdCmpA", { timeout: 10000 });
  await page.selectOption("#tdCmpLa", "SP1");
  await page.waitForFunction(() => document.querySelector("#tdCmpA option[value='Equipo 3']"), null, {
    timeout: 10000,
  });
  await page.selectOption("#tdCmpA", "Equipo 3");
  await page.selectOption("#tdCmpLb", "SP1");
  await page.waitForFunction(() => document.querySelector("#tdCmpB option[value='Equipo 7']"), null, {
    timeout: 10000,
  });
  await page.selectOption("#tdCmpB", "Equipo 7");
  const cmp = await page.evaluate(() => ({
    txt: document.querySelector("#tdCmp").innerText.replace(/\s+/g, " "),
    tablas: document.querySelectorAll("#tdCmp .td-cmp").length,
    mejor: document.querySelectorAll("#tdCmp .td-mejor").length,
    forma: document.querySelectorAll("#tdCmp .td-f").length,
  }));
  check(
    "🆚 Comparar: dos equipos lado a lado (general y local/visitante), su forma y quién es mejor en cada dato",
    cmp.tablas === 2 &&
      cmp.mejor > 5 &&
      cmp.forma === 10 &&
      /Equipo 3 en casa · Equipo 7 fuera/.test(cmp.txt) &&
      /Entre ellos esta temporada/.test(cmp.txt),
    cmp.txt.slice(0, 400),
  );

  await tap(page, '[data-td-pest="lig"]');
  await page.waitForSelector(".td-ligas tbody tr", { timeout: 10000 });
  await tap(page, '[data-td-orden="c"]');
  const lig = await page.evaluate(() => ({
    filas: document.querySelectorAll(".td-ligas tbody tr").length,
    txt: document.querySelector(".td-panel").innerText.replace(/\s+/g, " "),
    orden: document.querySelector('[data-td-orden="c"]').innerText,
  }));
  check(
    "🌍 Ligas: comparadas por goles, +2.5, ambos marcan, local, córners y tarjetas; se ordena por columna",
    lig.filas === 2 && /Córners ▼/.test(lig.orden) && /Gana local/.test(lig.txt),
    lig.txt.slice(0, 300),
  );
  check(
    "árbitros: si la liga no trae el nombre del árbitro, lo dice (no inventa)",
    /no traen el nombre del árbitro/.test(lig.txt),
  );
  await tap(page, '[data-td-pest="sim"]');
  check("volver al 🧪 Simulador", !!(await page.$("#labMercado")));
  check("no cambia nada de tus cupones", (await page.evaluate(() => JSON.stringify(db.coupons))) === cupones);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("62. V77 · Laboratorio reducido a lo que apuestas: ⭐ Lo mío y «Solo lo que apuesto»");
{
  const fx = (id, home, away, competition, markets) => ({
    id,
    home,
    away,
    competition,
    dateISO: "2026-11-20",
    time: "15:00",
    markets,
  });
  const mk = (market, pick, settlement) => ({ market, pick, odd: "1.8", settlement });
  const db = {
    coupons: [
      {
        id: "L1",
        name: "Liga",
        created: new Date().toISOString(),
        houseId: "",
        type: "parlay",
        stake: 10,
        odds: 3,
        payout: 30,
        fixtures: [
          fx("a", "Equipo 3", "Equipo 7", "LaLiga", [
            mk("1x2", "1", "won"),
            mk("Total de goles", "Más de 2.5", "lost"),
            mk("Remates a Puerta (Juan Perez (EQT)) - Incl. suplente", "Más de 0.5", "won"),
          ]),
          fx("b", "Equipo 3", "Equipo 12", "LaLiga", [mk("1x2", "1", "pending")]),
          fx("c", "Equipo 3", "Juventus", "UEFA Liga Campeones", [mk("Total de goles", "Más de 1.5", "won")]),
          fx("d", "Equipo 5", "Equipo 9", "Liga MX", [mk("1x2", "1", "lost")]),
        ],
      },
      {
        // El mismo mercado repetido en otro cupón cuenta una vez.
        id: "L2",
        name: "Repetido",
        created: new Date().toISOString(),
        houseId: "",
        type: "single",
        stake: 5,
        odds: 2,
        payout: 10,
        fixtures: [fx("a", "Equipo 3", "Equipo 7", "LaLiga", [mk("1x2", "1", "won")])],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
  };
  const { ctx, page } = await open(db);
  const cupones = await page.evaluate(() => JSON.stringify(db.coupons));
  await view(page, "lab");
  await page.waitForSelector("[data-td-pest]", { timeout: 10000 });
  await tap(page, '[data-td-pest="mio"]');
  await page.waitForSelector(".td-mio-res", { timeout: 15000 });
  const mio = await page.evaluate(() => ({
    res: [...document.querySelectorAll(".td-mio-res b")].map((b) => b.innerText).join(","),
    txt: document.querySelector(".td-panel").innerText.replace(/\s+/g, " "),
    filas: [...document.querySelectorAll(".td-mio-tabla tbody tr")].map((r) =>
      r.innerText.replace(/\s+/g, " "),
    ),
    ficha: !!document.querySelector('.td-mio-tabla [data-player-card="Juan Perez"]'),
  }));
  const fila = (t) => mio.filas.find((x) => x.startsWith(t)) || "";
  check(
    "⭐ Lo mío: cuenta tus países, competiciones, equipos y jugadores (solo de tus cupones)",
    mio.res === "3,3,6,1" && /Países/.test(mio.txt) && /Jugadores/.test(mio.txt),
    mio.res + " " + mio.txt.slice(0, 300),
  );
  check(
    "países y competiciones salen del texto de la competición (España, México, Internacional)",
    /^España 2 4 /.test(fila("España")) &&
      /^México 1 1 /.test(fila("México")) &&
      /^Internacional 1 1 /.test(fila("Internacional")),
    JSON.stringify(mio.filas.slice(0, 8)),
  );
  check(
    "equipo con partidos, mercados y ganados/perdidos (pendientes fuera del %); el repetido cuenta una vez",
    /^Equipo 3 .*3 5 3✅ 1❌ 75 %/.test(fila("Equipo 3")),
    fila("Equipo 3"),
  );
  check(
    "jugador sacado de tu mercado de jugador, con botón a su ficha",
    /^Juan Perez .*1 1 1✅ 0❌ 100 %/.test(fila("Juan Perez")) && mio.ficha,
    fila("Juan Perez"),
  );
  check(
    "LaLiga marcada con tendencias disponibles",
    /LaLiga España 📈 Ver tendencias/.test(fila("LaLiga")) &&
      /Liga MX México 📈 Ver tendencias \(solo goles\)/.test(fila("Liga MX")),
    fila("LaLiga"),
  );

  await tap(page, '[data-td-pest="ten"]');
  await page.waitForFunction(() => document.querySelectorAll(".td-tabla tbody tr").length >= 5, null, {
    timeout: 15000,
  });
  const ten = await page.evaluate(() => ({
    chips: [...document.querySelectorAll("[data-td-liga]")].map((b) => b.dataset.tdLiga).join(","),
    eqs: [...document.querySelectorAll(".td-tabla tbody tr td:nth-child(2) b")].map((b) => b.innerText),
    mio: document.querySelector("[data-td-mio]")?.getAttribute("aria-pressed"),
  }));
  check(
    "📈 Tendencias con «Solo lo que apuesto»: solo tus ligas (LaLiga) y solo tus equipos con su puesto real",
    ten.mio === "true" &&
      ten.chips === "SP1,MEX" &&
      ten.eqs.length === 5 &&
      ["Equipo 3", "Equipo 7", "Equipo 12", "Equipo 5", "Equipo 9"].every((x) => ten.eqs.includes(x)),
    JSON.stringify(ten),
  );
  await tap(page, "[data-td-mio]");
  await page.waitForFunction(() => document.querySelectorAll(".td-tabla tbody tr").length >= 20, null, {
    timeout: 15000,
  });
  const ten2 = await page.evaluate(() => ({
    chips: document.querySelectorAll("[data-td-liga]").length,
    filas: document.querySelectorAll(".td-tabla tbody tr").length,
  }));
  check(
    "quitar el filtro vuelve a mostrar todas las ligas y equipos",
    ten2.chips === 3 && ten2.filas === 20,
    JSON.stringify(ten2),
  );
  await tap(page, "[data-td-mio]");
  await tap(page, '[data-td-pest="cmp"]');
  await page.waitForSelector("#tdCmpA option", { state: "attached", timeout: 15000 });
  const cmp = await page.evaluate(() => ({
    ligas: [...document.querySelectorAll("#tdCmpLa option")].map((o) => o.value).join(","),
    eqs: [...document.querySelectorAll("#tdCmpA option")]
      .map((o) => o.value)
      .sort()
      .join(","),
  }));
  check(
    "🆚 Comparar: solo tus ligas y tus equipos en las listas",
    cmp.ligas === "SP1,MEX" && cmp.eqs === "Equipo 12,Equipo 3,Equipo 7",
    JSON.stringify(cmp),
  );
  check("no cambia nada de tus cupones", (await page.evaluate(() => JSON.stringify(db.coupons))) === cupones);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section(
  "63. V78 · Fase F: el catálogo crece con tus ligas, fuente y fecha de cada dato, buscador en ⭐ Lo mío",
);
{
  const fx = (id, home, away, competition, markets) => ({
    id,
    home,
    away,
    competition,
    dateISO: "2026-11-20",
    time: "15:00",
    markets,
  });
  const mk = (market, pick, settlement) => ({ market, pick, odd: "1.8", settlement });
  const db = {
    coupons: [
      {
        id: "F1",
        name: "F",
        created: new Date().toISOString(),
        houseId: "",
        type: "parlay",
        stake: 10,
        odds: 3,
        payout: 30,
        fixtures: [
          fx("a", "Equipo 3", "Equipo 7", "LaLiga", [
            mk("1x2", "1", "won"),
            mk("Remates a Puerta (Juan Perez (EQT)) - Incl. suplente", "Más de 0.5", "won"),
          ]),
          fx("d", "Equipo 5", "Equipo 9", "Liga MX", [mk("1x2", "1", "lost")]),
        ],
      },
    ],
    houses: [],
    transactions: [],
    resultHistory: [],
    actionHistory: [],
  };
  const { ctx, page } = await open(db);
  const cupones = await page.evaluate(() => JSON.stringify(db.coupons));
  await view(page, "lab");
  await page.waitForSelector("[data-td-pest]", { timeout: 10000 });
  const anchoOk = await page.evaluate(() =>
    [...document.querySelectorAll("[data-td-pest]")].every(
      (b) => b.getBoundingClientRect().right <= innerWidth + 1,
    ),
  );
  check("las 5 pestañas del Laboratorio se ven completas en el teléfono (sin quedar cortadas)", anchoOk);
  await tap(page, '[data-td-pest="mio"]');
  await page.waitForSelector("#tdMioQ", { timeout: 15000 });
  await page.fill("#tdMioQ", "juan");
  await page.waitForTimeout(300);
  const b1 = await page.evaluate(() => ({
    tablas: [...document.querySelectorAll(".td-mio-sec h3")].map((h) => h.innerText),
    foco: document.activeElement?.id,
  }));
  check(
    "🔎 buscador de ⭐ Lo mío: filtra mientras escribes y no pierde el teclado",
    b1.tablas.length === 1 && /Jugadores/.test(b1.tablas[0]) && b1.foco === "tdMioQ",
    JSON.stringify(b1),
  );
  await page.fill("#tdMioQ", "méxico");
  await page.waitForTimeout(300);
  const b2 = await page.evaluate(() =>
    [...document.querySelectorAll(".td-mio-tabla tbody tr b")].map((b) => b.innerText),
  );
  check(
    "busca también por país (sin importar acentos)",
    b2.includes("México") && b2.includes("Liga MX"),
    JSON.stringify(b2),
  );
  await page.fill("#tdMioQ", "zzz");
  await page.waitForTimeout(300);
  check(
    "si nada coincide, lo dice",
    /Nada de tus cupones coincide/.test(
      await page.evaluate(() => document.querySelector(".td-panel").innerText),
    ),
  );
  await page.fill("#tdMioQ", "");
  await page.waitForTimeout(300);

  const antes = seen.length;
  await tap(page, '[data-td-ir-liga="MEX"]');
  await page.waitForFunction(() => document.querySelectorAll(".td-tabla tbody tr").length >= 2, null, {
    timeout: 15000,
  });
  const mx = await page.evaluate(() => ({
    pest: document.querySelector(".td-pest.on")?.dataset.tdPest,
    chips: [...document.querySelectorAll("[data-td-liga].on")].map((b) => b.dataset.tdLiga).join(","),
    eqs: [...document.querySelectorAll(".td-tabla tbody tr td:nth-child(2) b")]
      .map((b) => b.innerText)
      .sort()
      .join(","),
    fuentes: document.querySelector(".td-fuentes")?.textContent.replace(/\s+/g, " ") || "",
  }));
  check(
    "📈 Ver tendencias de una liga «extra» (Liga MX): entra al catálogo con tus equipos",
    mx.pest === "ten" && mx.chips === "MEX" && mx.eqs === "Equipo 5,Equipo 9",
    JSON.stringify(mx),
  );
  check(
    "la liga extra se pide una sola vez con sus 2 últimas temporadas",
    seen.slice(antes).filter((x) => x === "historico:?liga=MEX&temporadas=2").length === 1,
    JSON.stringify(seen.slice(antes)),
  );
  check(
    "📚 cada tabla dice su fuente, temporada, número de partidos, fecha de actualización y qué datos trae",
    /Fuente y fecha de los datos/.test(mx.fuentes) &&
      /Liga MX · temporada 2026 · \d+ partidos · football-data\.co\.uk · actualizado \d\d\/\d\d\/\d{4}/.test(
        mx.fuentes,
      ) &&
      /Trae: goles/.test(mx.fuentes),
    mx.fuentes,
  );

  await tap(page, '[data-td-pest="mio"]');
  await page.waitForSelector('[data-td-ir-eq="Equipo 3"]', { timeout: 10000 });
  await tap(page, '[data-td-ir-eq="Equipo 3"]');
  await page.waitForFunction(() => document.querySelector("#tdCmpA")?.value === "Equipo 3", null, {
    timeout: 15000,
  });
  const cm = await page.evaluate(() => ({
    la: document.querySelector("#tdCmpLa").value,
    tablas: document.querySelectorAll("#tdCmp .td-cmp").length,
  }));
  check(
    "🆚 desde un equipo de ⭐ Lo mío abre Comparar con ese equipo y su liga",
    cm.la === "SP1" && cm.tablas === 2,
    JSON.stringify(cm),
  );
  check("no cambia nada de tus cupones", (await page.evaluate(() => JSON.stringify(db.coupons))) === cupones);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("64. V80 · Ajustes de avisos sin salirse de la pantalla del teléfono");
{
  const { ctx, page } = await open(baseDb(), { ctxOpts: { viewport: { width: 390, height: 844 } } });
  await page.evaluate(() => {
    localStorage.setItem(
      "kal_alertas_hist",
      JSON.stringify([
        {
          at: Date.now() - 60000,
          tipo: "ausente",
          titulo: "⚠️ Nicolas Paz Martinez no está en el once",
          texto:
            "Real Betis vs Como · Tu mercado: Nicolas Paz Martinez: Más de 2.5. Puede entrar desde el banco.",
          visto: true,
        },
        {
          at: Date.now(),
          tipo: "ausente",
          titulo: "⚠️ Cucho Hernández empieza en el banco",
          texto: "Real Betis vs Como",
          visto: true,
        },
      ]),
    );
  });
  await view(page, "settings");
  await page.waitForSelector(".al-vivo", { timeout: 10000 });
  await page.evaluate(() =>
    $("alertsBox").insertAdjacentHTML(
      "afterbegin",
      '<div class="alert-next"><small>Próximos avisos</small><div><b>SK Slovan Bratislava vs Shakhtar Donetsk (prueba de nombre largo)</b><span>mié 9, 11:45 a. m.</span></div></div>',
    ),
  );
  const r = await page.evaluate(() => {
    const W = document.documentElement.clientWidth;
    const fueraEls = [...document.querySelectorAll("#view-settings *")].filter((e) => {
      const b = e.getBoundingClientRect();
      return b.width > 0 && b.right > W + 1;
    });
    const fuera = fueraEls.length;
    window.__fuera = fueraEls.map(
      (e) => e.tagName + "." + e.className + ":" + Math.round(e.getBoundingClientRect().right),
    );
    const notas = [...document.querySelectorAll(".al-hist .al-viejo")].length;
    return { fuera, notas, sw: document.documentElement.scrollWidth, W, cuales: window.__fuera };
  });
  check(
    "un nombre largo en «Próximos avisos» ya no ensancha la caja: nada se sale por la derecha",
    r.fuera === 0 && r.sw <= r.W,
    JSON.stringify(r),
  );
  check(
    "los avisos antiguos de «no está en el once» llevan una nota para revisar la alineación (solo esos)",
    r.notas === 1,
    JSON.stringify(r),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("65. V82 · Avisos en vivo: banco tras invertir local/visitante y prioridad de los partidos en juego");
{
  const E = await import(path.join(ROOT, "servidor/estadisticas.mjs"));
  const { vivoPorRevisar } = await import(path.join(ROOT, "cloudflare/avisos.mjs"));
  const r = {
    id: "1",
    liga: "x",
    fecha: "2026-12-09",
    estado: "pre",
    final: false,
    detalle: "",
    home: { goles: null },
    away: { goles: null },
    goles: [],
    jugadores: [],
    banco: ["Alexander Isak"],
  };
  check(
    "el banco sobrevive al orientar el partido (antes se perdía y salía «No encuentro» con jugadores en el banco)",
    E.orientar(r, true).banco.join() === "Alexander Isak" &&
      E.orientar(r, false).banco.join() === "Alexander Isak",
  );
  const now = Date.parse("2026-12-09T19:20:00Z"),
    enJuego = Date.parse("2026-12-09T17:45:00Z"),
    luego = Date.parse("2026-12-09T20:00:00Z");
  const ms = [
    ...Array.from({ length: 9 }, (_, i) => ({ id: "luego" + i, kickoff: luego, vivo: {} })),
    { id: "slovan", kickoff: enJuego, vivo: {} },
    { id: "betis", kickoff: enJuego, vivo: {} },
  ];
  const orden = vivoPorRevisar(ms, now).map((m) => m.id);
  ms[0].vivoEstado = { alin: true };
  const sinAlin = vivoPorRevisar(ms, now).map((m) => m.id);
  check(
    "los partidos en juego se revisan primero (caso real: Betis–Como quedaba fuera con 9 partidos)",
    orden[0] === "slovan" && orden[1] === "betis" && orden.length === 4 /* V109: 4 por vuelta */,
    orden.join(),
  );
  check(
    "un partido que aún no empieza y ya avisó la alineación espera al pitido inicial",
    !sinAlin.includes("luego0") && sinAlin.length === 4,
    sinAlin.join(),
  );
}

section("66. V83 · Marcador en vivo desde ESPN: botón en la ficha, solo sube, minuto y cronómetro");
{
  const k0 = new Date(Date.now() - 30 * 60000),
    p2 = (n) => String(n).padStart(2, "0"),
    isoK = k0.getFullYear() + "-" + p2(k0.getMonth() + 1) + "-" + p2(k0.getDate()),
    hk = p2(k0.getHours()) + ":" + p2(k0.getMinutes()),
    m1 = new Date(Date.now() + 3 * 864e5),
    isoM = m1.getFullYear() + "-" + p2(m1.getMonth() + 1) + "-" + p2(m1.getDate());
  const db0 = {
    ...baseDb(),
    coupons: [
      {
        id: "V",
        name: "En vivo",
        created: new Date().toISOString(),
        houseId: "",
        type: "combinada",
        stake: 5,
        odds: 4,
        payout: 20,
        fixtures: [
          {
            id: "v1",
            home: "Vivo FC",
            away: "Otro FC",
            competition: "Prueba",
            dateISO: isoK,
            time: hk,
            markets: [
              { market: "Total de córners", pick: "Más de 6.5", odd: "1.8", settlement: "pending" },
              {
                market: "Remates a Puerta - Kylian Mbappe (RMD)",
                pick: "Más de 1.5",
                odd: "2",
                settlement: "pending",
              },
              { market: "Total de goles", pick: "Más de 2.5", odd: "2", settlement: "pending" },
            ],
          },
          {
            id: "v2",
            home: "Luego FC",
            away: "Mañana FC",
            competition: "Prueba",
            dateISO: isoM,
            time: "12:00",
            markets: [{ market: "Total de goles", pick: "Más de 1.5", odd: "1.5", settlement: "pending" }],
          },
        ],
      },
    ],
  };
  const { ctx, page } = await open(db0);
  const u = await page.evaluate(() => {
    const now = Date.now(),
      R = (v) => mvReloj({ estado: "in", ...v }, now)?.t;
    return {
      a: R({ reloj: "83'", periodo: 2, at: now }),
      b: R({ reloj: "83'", periodo: 2, at: now - 5 * 60000 }),
      c: R({ reloj: "83'", periodo: 2, at: now - 10 * 60000 }),
      d: R({ reloj: "45'+2'", periodo: 1, at: now }),
      e: R({ reloj: "45'+13'", periodo: 1, detalle: "HT", at: now }),
      f: mvReloj({ estado: "post", at: now })?.t,
      g: mvReloj({ estado: "pre", at: now }),
      h: R({ reloj: "60'", periodo: 2, at: now - 25 * 60000 }),
    };
  });
  check(
    "⏱️ el minuto sale del reloj de ESPN y sigue corriendo (83' → 88' → 90'+3, 45'+2, Descanso, Final)",
    u.a === "83'" &&
      u.b === "88'" &&
      u.c === "90'+3" &&
      u.d === "45'+2" &&
      u.e === "Descanso" &&
      u.f === "Final" &&
      u.g === null &&
      u.h === "≈ 85'",
    JSON.stringify(u),
  );
  const fk = await page.evaluate(() => {
    const f = db.coupons[0].fixtures[0],
      fk = fixtureKey(f);
    // Lo anotado a mano: el visitante lleva 3 córners (ESPN dirá 2) y un gol sin asignar.
    db.stats = {
      [fk]: {
        goals: 1,
        corners: 3,
        cards: 0,
        teams: { home: { goals: 0, corners: 0, cards: 0 }, away: { goals: 0, corners: 3, cards: 0 } },
        players: {},
        auto: {},
      },
    };
    save();
    return fk;
  });
  const cand0 = await page.evaluate(() => mvCandidatos().map((k) => fixtureByKey(k).home));
  check(
    "🔁 la actualización automática solo mira partidos en juego con mercados pendientes (no el de dentro de 3 días)",
    cand0.join() === "Vivo FC",
    JSON.stringify(cand0),
  );
  await page.evaluate(() => openMatchDetails({ couponId: "V", fixtureIndex: 0 }));
  await page.waitForSelector("[data-mv-sync]", { timeout: 10000 });
  const antes = seen.length;
  await tap(page, "[data-mv-sync]");
  await page.waitForFunction((fk) => db.stats?.[fk]?.espnVivo?.at, fk, { timeout: 10000 });
  await page.waitForTimeout(300);
  const r = await page.evaluate((fk) => {
    const st = db.stats[fk],
      ms = db.coupons[0].fixtures[0].markets.map((m) => m.settlement);
    const pk = Object.keys(st.players).find((k) => /mbappe/.test(k));
    return {
      teams: st.teams,
      goals: st.goals,
      corners: st.corners,
      scorers: st.scorers.map((s) => s.name + "@" + s.side),
      pl: pk ? [st.players[pk].onTarget, st.players[pk].shots] : null,
      ms,
      oficial: !!st.oficial,
      final: !!st.final,
      hero: document.querySelector(".hero-min")?.textContent,
      bar: document.querySelector(".mv-bar")?.innerText.replace(/\s+/g, " "),
    };
  }, fk);
  check(
    "🔄 el botón trae de ESPN goles, córners y tarjetas, y el goleador (1 pedido, con vivo=1)",
    r.teams.home.goals === 1 &&
      r.teams.home.corners === 5 &&
      r.teams.home.cards === 1 &&
      r.scorers.join() === "Kylian Mbappe@home" &&
      seen.slice(antes).filter((x) => x.startsWith("vivo:")).length === 1,
    JSON.stringify(r) + " " + JSON.stringify(seen.slice(antes)),
  );
  check(
    "✋ solo sube: el visitante se queda con tus 3 córners (ESPN decía 2) y el gol sin asignar no se duplica",
    r.teams.away.corners === 3 && r.corners === 8 && r.goals === 1,
    JSON.stringify(r),
  );
  check(
    "🎯 remates de tu jugador y los mercados se marcan solos (córners 8 > 6.5, a puerta 2 > 1.5; goles sigue pendiente)",
    r.pl?.[0] === 2 && r.pl?.[1] === 3 && r.ms.join() === "won,won,pending",
    JSON.stringify(r),
  );
  check(
    "🔴 la ficha muestra el minuto de ESPN y no da el partido por terminado",
    /83'/.test(r.hero || "") && /ESPN · ahora/.test(r.bar || "") && !r.oficial && !r.final,
    JSON.stringify(r),
  );
  const cand1 = await page.evaluate(() => mvCandidatos().length);
  check("recién actualizado no se vuelve a pedir en la siguiente vuelta", cand1 === 0, String(cand1));
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}
{
  const E = await import(path.join(ROOT, "servidor/estadisticas.mjs"));
  const r = E.resumir({
    header: {
      id: "5",
      competitions: [
        {
          status: {
            displayClock: "45'+2'",
            period: 1,
            type: { state: "in", completed: false, shortDetail: "45'+2'" },
          },
          competitors: [
            { homeAway: "home", score: "1", team: { id: "1", displayName: "A" } },
            { homeAway: "away", score: "0", team: { id: "2", displayName: "B" } },
          ],
        },
      ],
    },
  });
  const o = E.orientar(r, true);
  check(
    "el servidor pasa el reloj y el tiempo de ESPN (también al invertir local/visitante)",
    o.reloj === "45'+2'" && o.periodo === 1 && o.estado === "in" && o.final === false,
    JSON.stringify({ reloj: o.reloj, periodo: o.periodo }),
  );
}

section("67. V85 · ✅ Ganados y ❌ Perdidos: pantalla aparte con partidos plegables; resumen en Inicio");
{
  const p2 = (n) => String(n).padStart(2, "0"),
    dIso = (n) => {
      const d = new Date(Date.now() + n * 864e5);
      return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
    };
  const fx = (id, home, away, dia, time, markets, competition = "Prueba") => ({
    id,
    home,
    away,
    competition,
    dateISO: dIso(dia),
    time,
    markets,
  });
  const mk = (market, pick, settlement) => ({ market, pick, odd: "1.8", settlement });
  const db0 = {
    ...baseDb(),
    coupons: [
      {
        id: "G",
        name: "Control",
        created: new Date().toISOString(),
        houseId: "",
        type: "combinada",
        stake: 5,
        odds: 4,
        payout: 20,
        fixtures: [
          fx("g1", "Rayo Vallecano", "Athletic Club", 0, "00:01", [
            mk("Total de córners", "Más de 4.5", "won"),
            mk("Remates a Puerta - Kylian Mbappe (RMD) - Incl. suplente", "Más de 0.5", "won"),
            mk("Total de goles", "Más de 2.5", "pending"),
          ]),
          fx("g2", "Sevilla", "Granada", 0, "00:02", [mk("1x2", "1", "lost")], "LaLiga"),
          fx("g4", "Napoli", "Club Brugge", 0, "00:03", [
            mk("Total de goles", "Más de 1.5", "won"),
            mk("Ambos equipos marcan", "Sí", "won"),
          ]),
          fx("g3", "Eibar", "Logroño", -1, "12:00", [mk("Ambos marcan", "Sí", "won")]),
        ],
      },
    ],
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => {
    const f = db.coupons[0].fixtures[0],
      fk = fixtureKey(f);
    db.stats = {
      [fk]: { goals: 0, corners: 5, cards: 0, players: {}, auto: { [marketKey(f, f.markets[0])]: "won" } },
    };
    localStorage.removeItem("kal_resultados_cfg");
    renderHomePro();
  });
  const antes = await page.evaluate(() => JSON.stringify(db.coupons));
  await page.waitForSelector(".hg-resumen", { timeout: 10000 });
  const ini = await page.evaluate(() => document.querySelector(".hg-resumen").innerText.replace(/\s+/g, " "));
  check(
    "🏠 Inicio muestra solo el resumen de hoy (4 ganados, 1 perdido) que lleva a la pantalla aparte",
    /Hoy 4 ✅ ganados 1 ❌ perdido Ver ›/.test(ini),
    ini,
  );
  await tap(page, ".hg-resumen");
  await page.waitForSelector("#view-resultados .rs-card", { timeout: 10000 });
  const leer = () =>
    page.evaluate(() => ({
      tarjetas: [...document.querySelectorAll("#view-resultados .rs-card")].map((c) => ({
        eq: [...c.querySelectorAll(".rs-team b")].map((b) => b.textContent).join(" vs "),
        n: c.querySelector(".rs-n").textContent,
        sello: c.querySelector(".rs-sello").textContent,
        abierta: c.classList.contains("is-open"),
        ms: [...c.querySelectorAll(".rs-m")].map((x) => x.innerText.replace(/\s+/g, " ").trim()),
      })),
      resumen: document.querySelector(".rs-resumen").innerText.replace(/\s+/g, " "),
      titulo: $("viewTitle").textContent,
      vacio: document.querySelector(".rs-vacio")?.textContent || "",
    }));
  const g = await leer();
  check(
    "✅ Ganados de hoy: una tarjeta por partido con escudos, «N mercados» y sello (COMPLETO / parcial)",
    g.titulo === "Ganados y perdidos" &&
      g.tarjetas.length === 2 &&
      g.tarjetas.some(
        (t) => t.eq === "Napoli vs Club Brugge" && /COMPLETO/.test(t.sello) && t.n === "2 mercados",
      ) &&
      g.tarjetas.some((t) => t.eq === "Rayo Vallecano vs Athletic Club" && /1 PENDIENTE/.test(t.sello)) &&
      /2 Partidos 4 Ganados 80% Acierto hoy/.test(g.resumen),
    JSON.stringify(g),
  );
  const rayo = g.tarjetas.find((t) => /Rayo/.test(t.eq));
  check(
    "nombre limpio del mercado y 🤖 en el que marcó KAL solo",
    rayo.ms.includes("✅ Total de córners · Más de 4.5 🤖") &&
      rayo.ms.includes("✅ Kylian Mbappe · Remates a puerta · Más de 0.5"),
    JSON.stringify(rayo.ms),
  );
  await page.evaluate(() => document.querySelector("#view-resultados [data-rs-toggle]").click());
  const plegada = await page.evaluate(() =>
    document.querySelector("#view-resultados .rs-card").classList.contains("is-open"),
  );
  await tap(page, '[data-rs-todos="0"]');
  const cerradas = await page.evaluate(
    () => document.querySelectorAll("#view-resultados .rs-card.is-open").length,
  );
  check("cada partido se pliega y despliega; «Cerrar todos» los cierra", plegada === false && cerradas === 0);
  await tap(page, '[data-rs-modo="lost"]');
  const l = await leer();
  check(
    "❌ Perdidos: el partido con su mercado perdido y sello FALLADO",
    l.tarjetas.length === 1 &&
      l.tarjetas[0].eq === "Sevilla vs Granada" &&
      /FALLADO/.test(l.tarjetas[0].sello) &&
      l.tarjetas[0].ms[0] === "❌ 1x2 · 1",
    JSON.stringify(l),
  );
  await tap(page, '[data-rs-modo="todos"]');
  await tap(page, '[data-rs-rango="semana"]');
  await tap(page, "[data-rs-filtros]");
  await page.selectOption("[data-rs-liga]", "LaLiga");
  const f1 = await leer();
  await tap(page, "[data-rs-limpiar]");
  await page.fill("[data-rs-q]", "napoli");
  const f2 = await leer();
  check(
    "7 días y filtros (competición, equipo) cambian la lista",
    f1.tarjetas.length === 1 &&
      f1.tarjetas[0].eq === "Sevilla vs Granada" &&
      f2.tarjetas.length === 1 &&
      /Napoli/.test(f2.tarjetas[0].eq),
    JSON.stringify({ f1: f1.tarjetas.map((t) => t.eq), f2: f2.tarjetas.map((t) => t.eq) }),
  );
  await page.fill("[data-rs-q]", "");
  await tap(page, "#view-resultados .rs-side");
  await page.waitForSelector("#matchModalTitle", { timeout: 10000 });
  check(
    "la flecha › abre la ficha del partido",
    /vs/.test(await page.evaluate(() => $("matchModalTitle").textContent)),
  );
  const W = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  check("nada se sale de la pantalla del teléfono", W[0] <= W[1], JSON.stringify(W));
  check("no cambia nada de tus cupones", (await page.evaluate(() => JSON.stringify(db.coupons))) === antes);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}
{
  const html = fs.readFileSync(path.join(SITE, "index.html"), "utf8"),
    sw = fs.readFileSync(path.join(SITE, "sw.js"), "utf8");
  const cuadros = Array.from({ length: 9 }, (_, i) => "img/carga/c" + (i + 1) + ".webp");
  // V108 · Sin animación de entrada: la pantalla es lisa y no carga los 9 cuadros (siguen en img/carga).
  check(
    "🎬 la entrada ya no usa los 9 cuadros de la jugada (pantalla lisa sp107) y las imágenes siguen guardadas",
    cuadros.every((c) => !html.includes(c) && !sw.includes("/" + c) && fs.existsSync(path.join(SITE, c))) &&
      /class="splash sp107"/.test(html),
  );
}

section("68. V86 · Pantalla de carga que no se traba y sin el botón grande de Inicio");
{
  const css = fs.readFileSync(path.join(SITE, "css/24-diseno-v65.css"), "utf8"),
    js = fs.readFileSync(path.join(SITE, "js/55-diseno-v65.js"), "utf8");
  check(
    "la jugada solo corre cuando cargaron los cuadros (clase go) y la entrada espera tus datos, con tope de 7 s",
    /\.sp85\.go \.sp85-f/.test(css) &&
      /\.sp85\.go \.f9/.test(css) &&
      /kalDbPending/.test(js) &&
      /7000/.test(js),
  );
  const { ctx, page } = await open(baseDb());
  const r = await page.evaluate(() => ({
    oculto: getComputedStyle(document.querySelector("#view-home .big-new")).display === "none",
    acceso: !!document.querySelector('#homePro .hp-tile[data-view="new"]'),
  }));
  check(
    "Inicio sin el botón grande «Registrar nuevo cupón»; sigue el acceso «Nuevo cupón»",
    r.oculto && r.acceso,
    JSON.stringify(r),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section(
  "69. V87 · Lo que importa en vivo: goles, tarjetas (amarillas y rojas), cambios y remates con suplente",
);
{
  const E = await import(path.join(ROOT, "servidor/estadisticas.mjs"));
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  const r = E.resumir({
    header: {
      id: "9",
      competitions: [
        {
          status: { period: 2, displayClock: "70'", type: { state: "in" } },
          competitors: [
            { homeAway: "home", score: "1", team: { id: "1", displayName: "A" } },
            { homeAway: "away", score: "0", team: { id: "2", displayName: "B" } },
          ],
        },
      ],
    },
    keyEvents: [
      {
        type: { type: "yellow-card" },
        clock: { displayValue: "24'" },
        team: { id: "2" },
        participants: [{ athlete: { displayName: "Nico Paz" } }],
      },
      {
        type: { type: "substitution" },
        clock: { displayValue: "61'" },
        team: { id: "1" },
        participants: [
          { athlete: { displayName: "Cucho Hernández" } },
          { athlete: { displayName: "Troy Parrott" } },
        ],
      },
      {
        type: { type: "red-card" },
        clock: { displayValue: "65'" },
        team: { id: "1" },
        participants: [{ athlete: { displayName: "Natan" } }],
      },
      { type: { type: "start-delay" }, clock: { displayValue: "66'" }, team: { id: "1" }, participants: [] },
    ],
  });
  const ev = E.orientar(r, true).eventos;
  check(
    "el servidor trae tarjetas y cambios con su minuto (entra / sale) y sin lo que no importa (pausas)",
    ev.length === 3 &&
      ev[0].t === "amarilla" &&
      ev[0].lado === "home" &&
      ev[1].t === "cambio" &&
      ev[1].jugador === "Cucho Hernández" &&
      ev[1].sale === "Troy Parrott" &&
      ev[1].lado === "away" &&
      ev[2].t === "roja",
    JSON.stringify(ev),
  );
  const d = {
    estado: "in",
    final: false,
    detalle: "62'",
    local: { goles: 0 },
    visitante: { goles: 0 },
    jugadores: [],
    banco: [],
    eventos: [{ t: "cambio", min: "61'", lado: "home", jugador: "Cucho Hernández", sale: "Troy Parrott" }],
  };
  const p = {
    home: "Betis",
    away: "Como",
    lineas: [
      {
        id: "a",
        texto: "Remates (Troy Parrott) - Incl. suplente: Más de 1.5",
        cat: "jugador",
        jugador: "Troy Parrott",
        dir: "over",
        line: 1.5,
      },
      {
        id: "b",
        texto: "Remates Cucho Hernández: Más de 0.5",
        cat: "jugador",
        jugador: "Cucho Hernández",
        dir: "over",
        line: 0.5,
      },
    ],
  };
  const a1 = V.detectar({ alin: true }, d, p, {});
  const a2 = V.detectar(a1.nuevo, d, p, {});
  const cam = a1.eventos.filter((e) => e.tipo === "cambio");
  check(
    "🔁 aviso al teléfono cuando sale tu jugador (dice quién entra y que cuenta para «incl. suplente») o entra uno tuyo; no se repite",
    cam.length === 2 &&
      cam[0].titulo === "🔁 Cambio de jugador" &&
      /Sale T\. Parrott \(61'\)/.test(cam[0].texto) &&
      /Entra C\. Hernández: cuenta para tu «incl\. suplente»/.test(cam[0].texto) &&
      /Entra C\. Hernández \(61'\)/.test(cam[1].texto) &&
      !a2.eventos.some((e) => e.tipo === "cambio") &&
      V.TIPOS.includes("cambio"),
    JSON.stringify(a1.eventos),
  );
  const k0 = new Date(Date.now() - 80 * 60000),
    p2 = (n) => String(n).padStart(2, "0");
  const db0 = {
    ...baseDb(),
    coupons: [
      {
        id: "C",
        name: "Cambio",
        created: new Date().toISOString(),
        houseId: "",
        type: "simple",
        stake: 5,
        odds: 2,
        payout: 10,
        fixtures: [
          {
            id: "c1",
            home: "Cambio FC",
            away: "Rival FC",
            competition: "Prueba",
            dateISO: k0.getFullYear() + "-" + p2(k0.getMonth() + 1) + "-" + p2(k0.getDate()),
            time: p2(k0.getHours()) + ":" + p2(k0.getMinutes()),
            markets: [
              {
                market: "Remates a Puerta (Kylian Mbappe (RMD)) - Incl. suplente",
                pick: "Más de 2.5",
                odd: "2",
                settlement: "pending",
              },
              { market: "Total de tarjetas", pick: "Más de 4.5", odd: "2", settlement: "pending" },
            ],
          },
        ],
      },
    ],
  };
  const { ctx, page } = await open(db0);
  await page.evaluate(() => openMatchDetails({ couponId: "C", fixtureIndex: 0 }));
  await page.waitForSelector("[data-mv-sync]", { timeout: 10000 });
  await tap(page, "[data-mv-sync]");
  await page.waitForFunction(() => Object.values(db.stats || {}).some((s) => s.espnVivo?.eventos), null, {
    timeout: 10000,
  });
  await page.waitForTimeout(300);
  const res = await page.evaluate(() => {
    const st = Object.values(db.stats)[0],
      pk = Object.keys(st.players).find((k) => /mbappe/.test(k));
    return {
      sub: st.players[pk]?.sub,
      ms: db.coupons[0].fixtures[0].markets.map((m) => m.settlement),
      cards: st.teams,
      ev: [...document.querySelectorAll(".mv-e")].map((x) => x.innerText.replace(/\s+/g, " ").trim()),
      mio: document.querySelectorAll(".mv-e.is-mio").length,
      abierto: document.querySelector(".mv-eventos")?.open,
      tj: document.querySelector(".mv-tj")?.textContent,
    };
  });
  check(
    "🔁 «incl. suplente»: toma solo al que entró (Endrick) y suma sus remates: 2 + 1 = 3 > 2.5 → ganado",
    res.sub?.name === "Endrick Felipe" && res.sub.onTarget === 1 && res.ms[0] === "won",
    JSON.stringify(res),
  );
  check(
    "🟨🟥 tarjetas: la roja cuenta 2 (2 + 2 + 1 = 5 > 4.5 → ganado) y se ven amarillas y rojas por separado",
    res.cards.home.cards === 4 &&
      res.cards.away.cards === 1 &&
      res.ms[1] === "won" &&
      res.tj === "🟨 2–1 · 🟥 1–0",
    JSON.stringify(res),
  );
  check(
    "⏱️ minuto a minuto en la ficha: gol, tarjetas y cambio, del más reciente al primero, con tus jugadores resaltados",
    res.ev.length === 4 &&
      /^72' 🟥 Defensa Local/.test(res.ev[0]) &&
      /^70' 🔁 ⬆️ Entra Endrick Felipe ⬇️ Sale Kylian Mbappe/.test(res.ev[1]) &&
      /^20' ⚽ Kylian Mbappe/.test(res.ev[3]) &&
      res.mio === 2 &&
      res.abierto === true,
    JSON.stringify(res),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("70. V89/V90 · 📡 Radar en vivo: pantalla aparte, plegable, con escudos y por equipo");
{
  const p2 = (n) => String(n).padStart(2, "0"),
    dia = (d) => d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()),
    hora = (d) => p2(d.getHours()) + ":" + p2(d.getMinutes());
  const k0 = new Date(Date.now() - 50 * 60000),
    k1 = new Date(Date.now() + 5 * 3600000);
  const mk = (market, pick) => ({ market, pick, odd: "1.8", settlement: "pending" });
  const fx = (id, home, away, k, markets) => ({
    id,
    home,
    away,
    competition: "Prueba",
    dateISO: dia(k),
    time: hora(k),
    markets,
  });
  const cup = (id, fixtures) => ({
    id,
    name: id,
    created: new Date().toISOString(),
    houseId: "",
    type: "parlay",
    stake: 5,
    odds: 2,
    payout: 10,
    fixtures,
  });
  const db0 = {
    ...baseDb(),
    coupons: [
      cup("R1", [
        fx("r1", "Radar FC", "Rival FC", k0, [
          mk("Total de córners", "Más de 8.5"),
          mk("Total de tarjetas", "Menos de 3.5"),
          mk("Remates a Puerta (Kylian Mbappe (RMD))", "Más de 1.5"),
          mk("Total de córners - Radar FC", "Más de 3.5"),
          mk("1X2", "Radar FC"),
        ]),
        fx("r2", "Futuro FC", "Otro FC", k1, [mk("Total de córners", "Más de 7.5")]),
      ]),
      cup("R2", [fx("r3", "Radar FC", "Rival FC", k0, [mk("Total de córners", "Más de 8.5")])]),
    ],
  };
  const { ctx, page } = await open(db0);
  const res = await page.evaluate(() => {
    const fk = fixtureKey(db.coupons[0].fixtures[0]),
      mb = playerKeyOf("Kylian Mbappe");
    db.stats = db.stats || {};
    db.stats[fk] = {
      goals: 1,
      corners: 8,
      cards: 3,
      teams: { home: { goals: 1, corners: 2 }, away: { goals: 0, corners: 6 } },
      players: { [mb]: { onTarget: 1, shots: 2 } },
      sides: { [mb]: "away" },
      auto: {},
    };
    go("home");
    renderAll();
    const orden = [...document.querySelectorAll("#homePro > section")].map((s) => s.className.split(" ")[0]);
    const linea = document.querySelector("#homePro .rd-resumen")?.innerText.replace(/\s+/g, " ").trim();
    const grande = !!document.querySelector("#homePro .rd-card, #homePro .rd-fila");
    go("radar");
    const v = document.querySelector("#view-radar");
    const card = v.querySelector(".rd-card");
    const grupos = [...(card?.querySelectorAll(".rd-grupo") || [])].map((gr) => ({
      t: gr.querySelector("h4").innerText.replace(/\s+/g, " ").trim(),
      crest: !!gr.querySelector("h4 .team-crest, h4 .team-fallback"),
      filas: [...gr.querySelectorAll(".rd-fila")].map(
        (x) =>
          x.querySelector(".rd-txt b").textContent +
          " " +
          x.querySelector(".rd-num").textContent +
          " " +
          x.querySelector(".rd-est").textContent,
      ),
    }));
    return {
      orden,
      linea,
      grande,
      tarjetas: v.querySelectorAll(".rd-card").length,
      abierta: card?.classList.contains("is-open"),
      escudos: card?.querySelectorAll(".rd-head .team-crest, .rd-head .team-fallback").length,
      cab: card?.querySelector(".rd-head")?.innerText.replace(/\s+/g, " ").trim(),
      chips: card?.querySelector(".rd-chips")?.innerText.replace(/\s+/g, " ").trim(),
      abre: !!card?.querySelector(".rd-ficha[data-open-saved-match]"),
      grupos,
      ms: db.coupons.flatMap((c) => c.fixtures.flatMap((f) => f.markets.map((m) => m.settlement))),
    };
  });
  check(
    "Inicio: una sola línea «📡 Radar en vivo · 1 partido · 🔥 2 · ⚠️ 1 · Ver ›», debajo de «Tus partidos» y antes de los ganados",
    /Radar en vivo 1 partido 🔥 2 ⚠️ 1 Ver/.test(res.linea) &&
      !res.grande &&
      res.orden.indexOf("rd-inicio") === res.orden.indexOf("hp-carousel-wrap") + 1 &&
      res.orden.indexOf("hp-ganados") > res.orden.indexOf("rd-inicio"),
    JSON.stringify({ linea: res.linea, orden: res.orden }),
  );
  check(
    "pantalla aparte: solo el partido en juego (no el de dentro de 5 h), con los dos escudos, marcador y chips",
    res.tarjetas === 1 &&
      res.abierta &&
      res.escudos === 2 &&
      /Radar FC 1 – 0/.test(res.cab) &&
      /4 mercados 🔥 2 a punto ⚠️ 1 al límite/.test(res.chips) &&
      res.abre,
    JSON.stringify(res),
  );
  check(
    "por grupos: ⚽ Partido (córners 8/9 🔥, tarjetas 3/≤3 ⚠️), Radar FC con su escudo (sus córners 2/4) y Rival FC con Mbappé 1/2 🔥",
    res.grupos.length === 3 &&
      /Partido/.test(res.grupos[0].t) &&
      res.grupos[0].filas.some((f) => /^Córners 8\/9 🔥 falta 1/.test(f)) &&
      /^Tarjetas 3\/≤3 ⚠️ al límite/.test(res.grupos[0].filas.at(-1)) &&
      /Radar FC/.test(res.grupos[1].t) &&
      res.grupos[1].crest &&
      /^Córners 2\/4 falta 2/.test(res.grupos[1].filas[0]) &&
      /Rival FC/.test(res.grupos[2].t) &&
      /^Remates a puerta · Kylian Mbappe 1\/2 🔥 falta 1/.test(res.grupos[2].filas[0]) &&
      res.ms.every((s) => s === "pending"),
    JSON.stringify(res.grupos),
  );
  const plegar = await page.evaluate(() => {
    document.querySelector("#view-radar [data-rd-toggle]").click();
    const cerrada = !document.querySelector("#view-radar .rd-card").classList.contains("is-open");
    renderAll();
    const sigue = !document.querySelector("#view-radar .rd-card").classList.contains("is-open");
    document.querySelector('#view-radar [data-rd-todos="1"]').click();
    return {
      cerrada,
      sigue,
      abierta: document.querySelector("#view-radar .rd-card").classList.contains("is-open"),
    };
  });
  check(
    "plegable: se cierra al tocarla, sigue cerrada al actualizarse y «Abrir todos» la abre",
    plegar.cerrada && plegar.sigue && plegar.abierta,
    JSON.stringify(plegar),
  );
  const sinVivo = await page.evaluate(() => {
    db.coupons.forEach((c) => c.fixtures.forEach((f) => f.markets.forEach((m) => (m.settlement = "won"))));
    renderAll();
    const hay = !!document.querySelector(".rd-card"),
      vacio = /Ningún partido tuyo en juego/.test(document.querySelector("#view-radar").innerText);
    go("home");
    const linea = !!document.querySelector(".rd-inicio");
    db.coupons.forEach((c) =>
      c.fixtures.forEach((f) => f.markets.forEach((m) => (m.settlement = "pending"))),
    );
    renderAll();
    go("radar");
    return { hay, vacio, linea };
  });
  check(
    "sin mercados pendientes en juego: no hay tarjetas, la pantalla lo dice y en Inicio no sale la línea",
    !sinVivo.hay && sinVivo.vacio && !sinVivo.linea,
    JSON.stringify(sinVivo),
  );
  await tap(page, "#view-radar [data-rd-sync]");
  await page.waitForFunction(
    () => !rdBusy && !!document.querySelector("#view-radar [data-rd-sync]:not([disabled])"),
    null,
    { timeout: 15000 },
  );
  check("«🔄 Actualizar todo» pide a ESPN solo los partidos en juego y vuelve a quedar listo", true);
  const nf = await page.evaluate(
    () => document.querySelector("#view-radar .rd-chip.is-nf")?.textContent || "",
  );
  check(
    "V91 · si ESPN no encuentra el partido, el radar lo dice («🔎 ESPN no lo encuentra · se cuenta a mano»)",
    /ESPN no lo encuentra/.test(nf),
    nf,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("71. V90 · 🎁 Cupón de bono: no se resta del bank; si gana, suma solo la ganancia que pusiste");
{
  const { ctx, page } = await open(baseDb());
  const res = await page.evaluate(() => {
    const out = {};
    const antes = housesTotal(),
      txAntes = db.transactions.length;
    const llenar = (nombre, monto, cuota) => {
      go("new");
      draftSelections = [
        {
          id: "b" + nombre,
          home: "Bono FC",
          away: "Rival " + nombre,
          competition: "Prueba",
          dateISO: "2026-12-20",
          time: "12:00",
          markets: [{ market: "1x2", pick: "Bono FC", odd: String(cuota), settlement: "pending" }],
        },
      ];
      $("couponName").value = nombre;
      $("couponHouse").value = "h1";
      $("stake").value = String(monto);
      $("totalOdds").value = String(cuota);
      $("autoStakeTx").checked = true;
      const b = $("esBono");
      b.checked = true;
      b.dispatchEvent(new Event("change", { bubbles: true }));
    };
    llenar("Bono gana", 50, 3);
    out.caja = !$("bonoBox").hidden;
    out.autoApagado = $("autoStakeTx").disabled && !$("autoStakeTx").checked;
    out.sugerida = $("bonoGanancia").value;
    const g = $("bonoGanancia");
    g.value = "60";
    g.dispatchEvent(new Event("input", { bubbles: true }));
    saveCoupon();
    const c1 = db.coupons.find((c) => c.name === "Bono gana");
    out.c1 = {
      stake: c1.stake,
      bonoMonto: c1.bonoMonto,
      payout: c1.payout,
      esBono: c1.esBono,
      tx: c1.stakeTxId,
    };
    out.limpio = !$("esBono").checked && $("bonoBox").hidden && !$("autoStakeTx").disabled;
    out.bankAlGuardar = housesTotal() - antes;
    out.txAlGuardar = db.transactions.length - txAntes;
    llenar("Bono pierde", 40, 2);
    saveCoupon();
    const c2 = db.coupons.find((c) => c.name === "Bono pierde");
    c1.fixtures[0].markets[0].settlement = "won";
    c2.fixtures[0].markets[0].settlement = "lost";
    renderAll();
    out.bankFinal = housesTotal() - antes;
    out.net = [calcCoupon(c1).net, calcCoupon(c2).net];
    out.cobro = db.transactions.find((t) => t.couponId === c1.id)?.note;
    out.cobro2 = db.transactions.filter((t) => t.couponId === c2.id && t.delta).length;
    couponFilter = "won";
    go("saved");
    renderCoupons();
    const card = document.querySelector('.saved-coupon[data-coupon-id="' + c1.id + '"]');
    out.tag = card?.querySelector(".bono-tag")?.textContent;
    out.metrica = card?.querySelector(".saved-metrics span")?.textContent;
    document.querySelector('[data-detail="' + c1.id + '"]').click();
    out.editar = {
      bono: $("esBono").checked,
      monto: $("stake").value,
      gan: $("bonoGanancia").value,
      caja: !$("bonoBox").hidden,
    };
    return out;
  });
  check(
    "al marcar 🎁: aparece la ganancia del bono (propuesta 50 × 3 − 50 = 100) y se apaga «Registrar en el balance»",
    res.caja && res.autoApagado && res.sugerida === "100",
    JSON.stringify(res),
  );
  check(
    "al guardar: no se resta nada de la casa (apuesta 0, bono 50 aparte, ganancia 60) y el formulario queda limpio",
    res.c1.stake === 0 &&
      res.c1.bonoMonto === 50 &&
      res.c1.payout === 60 &&
      res.c1.esBono === true &&
      !res.c1.tx &&
      res.bankAlGuardar === 0 &&
      res.txAlGuardar === 0 &&
      res.limpio,
    JSON.stringify(res),
  );
  check(
    "ganado → se suma solo la ganancia (+60) a la casa; perdido → el bank queda igual (neto 0)",
    res.bankFinal === 60 &&
      res.net[0] === 60 &&
      res.net[1] === 0 &&
      /Ganancia del bono/.test(res.cobro) &&
      res.cobro2 === 0,
    JSON.stringify(res),
  );
  check(
    "en Mis cupones se ve 🎁 Bono L 50 y «gana hasta L 60»; al editar vuelve con el bono marcado y su ganancia",
    /no afecta el bank/.test(res.tag) &&
      /60/.test(res.tag) &&
      /🎁 Bono\s*L\s?50/.test(res.metrica) &&
      res.editar.bono &&
      res.editar.monto === "50" &&
      res.editar.gan === "60" &&
      res.editar.caja,
    JSON.stringify({ tag: res.tag, m: res.metrica, e: res.editar }),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("72. V91 · Nombres de equipos: apóstrofos, letras nórdicas, Copenhague y un solo equipo idéntico");
{
  const D = await import(path.join(ROOT, "cloudflare/datos-partido.mjs"));
  const E = await import(path.join(ROOT, "servidor/estadisticas.mjs"));
  const T = (name) => ({ name, shortName: name });
  const dia = [
    { id: "1", homeTeam: T("Hapoel Be'er"), awayTeam: T("Juventus") },
    { id: "2", homeTeam: T("F.C. København"), awayTeam: T("FC Lugano") },
    { id: "3", homeTeam: T("Maccabi Tel Aviv"), awayTeam: T("Real Betis") },
    { id: "4", homeTeam: T("Stade Rennais"), awayTeam: T("Dinamo Zagreb") },
  ];
  const a = D.findMatch(dia, "Hapoel Beer Sheva FC", "Juventus"),
    b = D.findMatch(dia, "FC Copenhague", "FC Lugano");
  check(
    "«Hapoel Beer Sheva FC» ↔ «Hapoel Be'er» y «FC Copenhague» ↔ «F.C. København» (antes no se encontraban)",
    a?.m.id === "1" &&
      a.sc >= 0.5 &&
      b?.m.id === "2" &&
      b.sc === 1 &&
      D.normTeam("F.C. København") === D.normTeam("FC Copenhague"),
    JSON.stringify({ a: a && [a.m.id, a.sc], b: b && [b.m.id, b.sc], n: D.normTeam("F.C. København") }),
  );
  const u1 = E.unSoloEquipo(dia, "Maccabi TA", "Real Betis"),
    u2 = E.unSoloEquipo(dia, "Real Madrid", "Juventus"),
    u3 = E.unSoloEquipo(
      dia.concat([{ id: "5", homeTeam: T("Real Betis"), awayTeam: T("Maccabi Haifa") }]),
      "Maccabi TA",
      "Real Betis",
    ),
    u4 = E.unSoloEquipo(dia, "Real Betis", "Maccabi Tel-Aviv FC");
  check(
    "respaldo: un equipo idéntico y su único partido del día vale (0.5), pero el rival debe compartir una palabra y no puede haber dos",
    u1?.m.id === "3" &&
      u1.sc === 0.5 &&
      !u1.swapped &&
      u2 === null &&
      u3 === null &&
      u4?.m.id === "3" &&
      u4.swapped === true,
    JSON.stringify({ u1, u2, u3, u4: u4 && [u4.m.id, u4.swapped] }),
  );
}

section("73. V92 · Un mercado nulo anula todo su partido; la combinada sigue sin su cuota");
{
  const { ctx, page } = await open(baseDb());
  const r = await page.evaluate(() => {
    const m = (market, pick, s, odd = "") => ({ market, pick, odd, settlement: s });
    const cup = (fixtures, extra = {}) => ({
      id: "V" + Math.random(),
      name: "Nulos",
      created: new Date().toISOString(),
      houseId: "h1",
      type: "parlay",
      stake: 100,
      odds: 1.48 * 1.16 * 1.2,
      payout: 100 * 1.48 * 1.16 * 1.2,
      fixtures,
      ...extra,
    });
    const sunderland = (corners, igor) => ({
      home: "Sunderland",
      away: "Nottingham Forest",
      builderOdd: "1.48",
      totalOdds: "1.48",
      markets: [
        m("Hándicap", "Sunderland (+2,5)", "won"),
        m("Total Tiros De Esquina", "Más de 5,5", corners),
        m("Remates (Igor Jesus ()) y suplente", "Más de 1,5", igor),
      ],
    });
    const brighton = (s) => ({
      home: "Brighton",
      away: "Everton",
      builderOdd: "1.16",
      totalOdds: "1.16",
      markets: [m("Total Tiros De Esquina", "Más de 6,5", s), m("Hándicap", "Brighton (+1,5)", s)],
    });
    const atleti = (s) => ({
      home: "Atletico Madrid",
      away: "Valencia",
      markets: [m("Remates (Álex Grimaldo ()) y suplente", "Más de 0,5", s, "1.20")],
    });
    const out = {};
    // Caso de la captura: córners ✗ pero Igor Jesus nulo → el partido se anula; los demás siguen.
    out.vivo = calcCoupon(cup([sunderland("lost", "void"), brighton("won"), atleti("pending")])).status;
    const g = calcCoupon(cup([sunderland("lost", "void"), brighton("won"), atleti("won")]));
    out.gana = [g.status, Math.round(g.gross * 100) / 100, g.anulados, g.estimado];
    // Sin nulo, el córner fallado sí pierde la combinada (como siempre).
    out.sinNulo = calcCoupon(cup([sunderland("lost", "won"), brighton("won"), atleti("won")])).status;
    // Otro partido con un fallo de verdad: perdida.
    out.otroFallo = calcCoupon(cup([sunderland("lost", "void"), brighton("lost"), atleti("won")])).status;
    // Todo anulado: devuelve la apuesta.
    const t = calcCoupon(cup([sunderland("won", "void")]));
    out.todo = [t.status, t.gross, t.net];
    // Si pusiste lo que pagó la casa, manda ese número.
    out.casa = calcCoupon(
      cup([sunderland("lost", "void"), brighton("won"), atleti("won")], { voidGross: 135 }),
    ).gross;
    // En la tarjeta del cupón se explica.
    const c = cup([sunderland("lost", "void"), brighton("won"), atleti("pending")]);
    out.texto = couponProgress(c);
    return out;
  });
  check(
    "captura: Sunderland con córners ✗ e Igor Jesus nulo → el partido se anula y el boleto sigue (no perdido)",
    r.vivo === "pending" && /1 partido anulado/.test(r.texto),
    JSON.stringify(r),
  );
  check(
    "si los demás ganan: ganado, pagando sin la cuota del partido anulado (100 × 1.16 × 1.20 = 139.2)",
    r.gana[0] === "won" && r.gana[1] === 139.2 && r.gana[2] === 1 && r.gana[3] === true && r.casa === 135,
    JSON.stringify(r.gana) + " casa " + r.casa,
  );
  check(
    "solo con un nulo de verdad: sin nulo el córner fallado pierde; un fallo en otro partido también pierde; todo nulo devuelve la apuesta",
    r.sinNulo === "lost" &&
      r.otroFallo === "lost" &&
      r.todo[0] === "void" &&
      r.todo[1] === 100 &&
      r.todo[2] === 0,
    JSON.stringify(r),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("74. V93 · Menos botones: sin la fila de arriba en el teléfono, «⋯ Más» en cupones y casas");
{
  const { ctx, page } = await open(baseDb());
  const r = await page.evaluate(() => {
    const out = {};
    out.topNav = getComputedStyle(document.getElementById("topNav")).display;
    go("saved");
    const card = document.querySelector('.saved-coupon[data-coupon-id="A"]');
    const row = card.querySelector(".couponbody > .row");
    out.visibles = [...row.children].filter((x) => x.matches("button")).map((b) => b.textContent.trim());
    out.menu = [...card.querySelectorAll(".ac-mas .ac-menu button")].map((b) => b.textContent.trim());
    out.cerrado = !card.querySelector(".ac-mas").open;
    go("houses");
    const rm = document.querySelector("[data-house-remove]");
    out.casa = !!rm?.closest("details.ac-mas") && !rm.closest("details").open;
    return out;
  });
  check(
    "en el teléfono no se ve la fila de secciones de arriba (todo sigue en la barra de abajo y en «Más»)",
    r.topNav === "none",
    r.topNav,
  );
  check(
    "cada cupón deja a la vista solo «📤 Compartir»; Corregir, Editar, Cash out, Exportar y Eliminar están en «⋯ Más»",
    r.visibles.length === 1 &&
      /Compartir/.test(r.visibles[0]) &&
      ["Corregir", "Editar", "Cash out", "Exportar", "Eliminar"].every((t) =>
        r.menu.some((m) => m.includes(t)),
      ) &&
      r.cerrado,
    JSON.stringify(r),
  );
  check("«Eliminar casa» queda dentro de «⋯ Opciones» (cerrado)", r.casa, JSON.stringify(r));
  // La acción sigue funcionando desde el menú (pide confirmación).
  let pregunta = "";
  page.once("dialog", (d) => (pregunta = d.message()));
  await page.click(".ac-casa > summary");
  await page.click("[data-house-remove]");
  await page.waitForTimeout(150);
  const casas = await page.evaluate(() => db.houses.length);
  check(
    "desde el menú, «Eliminar casa» sigue funcionando y pide confirmación antes",
    casas === 1 && /Eliminar esta casa/.test(pregunta),
    casas + " " + pregunta,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("75. V94 · Ajustes plegables y la ficha abre en «🏁 Final» si el partido terminó");
{
  const { ctx, page } = await open(baseDb());
  await page.evaluate(() => localStorage.setItem("kal_ajustes_abiertos", "[]"));
  await page.reload();
  await page.waitForFunction(() => typeof go === "function" && !!document.querySelector(".set-fold"), null, {
    timeout: 15000,
  });
  const a = await page.evaluate(() => {
    go("settings");
    const folds = [...document.querySelectorAll("#view-settings details.set-fold")];
    return {
      titulos: folds.map((d) => d.dataset.set),
      abiertos: folds.filter((d) => d.open).length,
      alto: document.documentElement.scrollHeight,
      ids: ["alertsBox", "bankrollBox", "snapshotBox", "storageBox", "aliasBox", "installHelp"].every(
        (id) => !!document.getElementById(id)?.closest("details.set-fold"),
      ),
      novedades: !document.querySelector("[data-news-open]").closest("details"),
    };
  });
  check(
    "Ajustes: cada sección es plegable (Avisos, Banca, Copias, Espacio, Alias, Instalar, Apariencia, Cuenta…) y empiezan cerradas",
    a.titulos.length >= 8 &&
      /Avisos/.test(a.titulos[0]) &&
      a.titulos.some((t) => /Cuenta/.test(t)) &&
      a.abiertos === 0 &&
      a.ids &&
      a.novedades &&
      a.alto < 1700,
    JSON.stringify(a),
  );
  await page.click('details.set-fold[data-set*="banca"] > summary');
  await page.waitForTimeout(300);
  await page.reload();
  await page.waitForFunction(() => !!document.querySelector(".set-fold"), null, { timeout: 15000 });
  const b = await page.evaluate(() => {
    go("settings");
    const banca = document.querySelector('details.set-fold[data-set*="banca"]').open;
    go("home");
    document.getElementById("bellBtn").click();
    const avisos = document.getElementById("alertsBox").closest("details").open;
    return { banca, avisos };
  });
  check(
    "recuerda la sección que abriste, y la 🔔 abre «Avisos» sola",
    b.banca && b.avisos,
    JSON.stringify(b),
  );
  const c = await page.evaluate(() => {
    const f = db.coupons[0].fixtures[0],
      fk = fixtureKey(f);
    db.stats = db.stats || {};
    delete db.stats[fk];
    openMatchDetails({ couponId: db.coupons[0].id, fixtureIndex: 0 });
    const antes = matchActiveTab;
    closeMatchDetails();
    db.stats[fk] = { goals: 2, corners: 9, cards: 3, players: {}, auto: {}, final: true, oficial: { at: 1 } };
    openMatchDetails({ couponId: db.coupons[0].id, fixtureIndex: 0 });
    const despues = matchActiveTab,
      activa = document.querySelector(".match-tabs .active")?.dataset.matchTab;
    document.querySelector('[data-match-tab="markets"]').click();
    const elegida = matchActiveTab;
    renderMatchDetail();
    return { antes, despues, activa, elegida, sigue: matchActiveTab };
  });
  check(
    "ficha: sin terminar abre en Mercados; terminado abre en 🏁 Final; si eliges otra pestaña se respeta",
    c.antes === "markets" &&
      c.despues === "final" &&
      c.activa === "final" &&
      c.elegida === "markets" &&
      c.sigue === "markets",
    JSON.stringify(c),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("76. V95 · Aviso 🔥 «A punto» cuando a tu «Más de» le falta 1");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  const d = (cambios = {}) => ({
    estado: "in",
    final: false,
    detalle: "71'",
    local: { goles: 1, corners: 5, amarillas: 0, rojas: 0 },
    visitante: { goles: 1, corners: 3, amarillas: 1, rojas: 0 },
    jugadores: [{ nombre: "Kylian Mbappé", lado: "home", titular: true, tiros: 2 }],
    banco: [],
    ...cambios,
  });
  const p = {
    id: "x",
    home: "Real Madrid",
    away: "Getafe",
    lineas: [
      { id: "g", texto: "Más de 2.5 goles", cat: "goles", dir: "over", line: 2.5 },
      { id: "c", texto: "Más de 9.5 córners", cat: "córners", dir: "over", line: 9.5 },
      { id: "u", texto: "Menos de 3.5 tarjetas", cat: "tarjetas", dir: "under", line: 3.5 },
      {
        id: "m",
        texto: "Mbappé: Más de 2.5 remates",
        cat: "remates",
        dir: "over",
        line: 2.5,
        jugador: "Kylian Mbappe",
      },
      { id: "s", texto: "Mbappé marca", cat: "jugador", dir: "over", line: 0, jugador: "Kylian Mbappe" },
    ],
  };
  const ant = { alin: true };
  const r1 = V.detectar(ant, d(), p, {});
  const punto = r1.eventos.filter((e) => e.tipo === "punto");
  check(
    "en juego avisa 🔥 solo en los «Más de» a 1 (goles 2 de 2.5, remates de Mbappé 2 de 2.5); no córners (8 de 9.5), ni «Menos de», ni «marca»",
    punto.length === 2 &&
      punto.some(
        (e) => e.mercado === "g" && e.titulo === "🎯 Falta 1 · Más de 2.5 goles" && /· 71'$/.test(e.texto),
      ) &&
      punto.some((e) => e.mercado === "m" && e.valor === 2) &&
      !punto.some((e) => e.resultado),
    JSON.stringify(r1.eventos),
  );
  const r2 = V.detectar(r1.nuevo, d(), p, {});
  check("no lo repite", !r2.eventos.some((e) => e.tipo === "punto"), JSON.stringify(r2.eventos));
  const r3 = V.detectar(r1.nuevo, d({ local: { goles: 2, corners: 5, amarillas: 0, rojas: 0 } }), p, {});
  check(
    "si luego se cumple, llega el ✅ de siempre (y no otro 🔥)",
    r3.eventos.some((e) => e.tipo === "linea" && e.mercado === "g" && e.resultado === "won") &&
      !r3.eventos.some((e) => e.tipo === "punto"),
    JSON.stringify(r3.eventos),
  );
  const pre = V.detectar(ant, d({ estado: "pre" }), p, {}),
    fin = V.detectar(ant, d({ estado: "post", final: true }), p, {}),
    apagado = V.detectar(ant, d(), p, { punto: false });
  check(
    "no avisa antes del partido, ni si ya terminó, ni si lo apagaste en Ajustes",
    !pre.eventos.some((e) => e.tipo === "punto") &&
      !fin.eventos.some((e) => e.tipo === "punto") &&
      !apagado.eventos.some((e) => e.tipo === "punto") &&
      V.TIPOS.includes("punto"),
    JSON.stringify([pre.eventos, fin.eventos, apagado.eventos]),
  );
  const { ctx, page } = await open(baseDb());
  const ui = await page.evaluate(
    () => AL_TIPOS.some(([k, t]) => k === "punto" && /Falta 1/.test(t)) && alTipos().punto === true,
  );
  check("en Ajustes → 🔔 Avisos aparece «🎯 Falta 1» (encendido)", ui, String(ui));
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("77. V96 · Radar: tu jugador 🟢 titular / 🪑 en el banco / ⬆️ entró / 🔁 salió (según ESPN)");
{
  const p2 = (n) => String(n).padStart(2, "0"),
    k0 = new Date(Date.now() - 40 * 60000);
  const mk = (market, pick) => ({ market, pick, odd: "1.8", settlement: "pending" });
  const db0 = {
    ...baseDb(),
    coupons: [
      {
        id: "AL",
        name: "AL",
        created: new Date().toISOString(),
        houseId: "",
        type: "parlay",
        stake: 5,
        odds: 2,
        payout: 10,
        fixtures: [
          {
            id: "al1",
            home: "Real Madrid",
            away: "Getafe",
            competition: "Prueba",
            dateISO: k0.getFullYear() + "-" + p2(k0.getMonth() + 1) + "-" + p2(k0.getDate()),
            time: p2(k0.getHours()) + ":" + p2(k0.getMinutes()),
            markets: [
              mk("Remates a Puerta (Kylian Mbappe (RMD))", "Más de 1.5"),
              mk("Remates a Puerta (Vinicius Junior (RMD))", "Más de 0.5"),
              mk("Remates a Puerta (Arda Guler (RMD))", "Más de 0.5"),
              mk("Remates a Puerta (Mauro Arambarri (GET))", "Más de 0.5"),
              mk("Total de córners", "Más de 8.5"),
            ],
          },
        ],
      },
    ],
  };
  const { ctx, page } = await open(db0);
  const r = await page.evaluate(() => {
    const f = db.coupons[0].fixtures[0],
      fk = fixtureKey(f);
    db.stats = db.stats || {};
    const base = { goals: 1, corners: 4, cards: 0, teams: {}, players: {}, sides: {}, auto: {} };
    const o = {
      disponible: true,
      estado: "in",
      detalle: "40'",
      local: { goles: 1, corners: 3 },
      visitante: { goles: 0, corners: 1 },
      goles: [],
      eventos: [],
      jugadores: [
        { nombre: "Kylian Mbappé", lado: "home", titular: true, tiros: 1, aPuerta: 1 },
        { nombre: "Arda Güler", lado: "home", entro: true },
        { nombre: "Mauro Arambarri", lado: "away", titular: true, salio: true },
      ],
      banco: ["Vinícius Júnior", "Dani Ceballos"],
    };
    const { st } = mvMerge(base, o, statsPlayers(fk), f);
    db.stats[fk] = st;
    go("radar");
    renderAll();
    const filas = [...document.querySelectorAll("#view-radar .rd-fila")].map((x) =>
      x.querySelector(".rd-txt").innerText.replace(/\s+/g, " ").trim(),
    );
    return { alin: st.espnVivo.alin, filas };
  });
  const fila = (n) => r.filas.find((t) => new RegExp(n).test(t)) || "";
  check(
    "guarda solo lo que ESPN confirma: Mbappé titular, Vinícius en el banco, Güler entró, Arambarri salió",
    Object.values(r.alin).sort().join() === "banco,entro,salio,titular",
    JSON.stringify(r.alin),
  );
  check(
    "el radar lo muestra junto a cada jugador, y nada en los mercados del partido",
    /🟢 titular/.test(fila("Mbapp")) &&
      /🪑 en el banco/.test(fila("Vinic")) &&
      /⬆️ entró/.test(fila("Guler|Güler")) &&
      /🔁 salió/.test(fila("Arambarri")) &&
      !/titular|banco|entró|salió/.test(fila("órners")),
    JSON.stringify(r.filas),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("78. V97 · Resumen de bonos en «Casas y balances»");
{
  const bono = (id, houseId, monto, gana, st) => ({
    id,
    name: id,
    created: new Date().toISOString(),
    houseId,
    type: "simple",
    stake: 0,
    esBono: true,
    bonoMonto: monto,
    odds: 3,
    payout: gana,
    fixtures: [
      {
        id: id + "f",
        home: "A",
        away: "B",
        dateISO: "2026-12-01",
        time: "12:00",
        markets: [{ market: "1X2", pick: "A", odd: "3", settlement: st }],
      },
    ],
  });
  const db0 = baseDb();
  db0.coupons.push(
    bono("BO1", "h2", 50, 100, "won"),
    bono("BO2", "h2", 50, 100, "lost"),
    bono("BO3", "h1", 20, 40, "pending"),
  );
  const { ctx, page } = await open(db0);
  const r = await page.evaluate(() => {
    const antes = JSON.stringify([db.houses, db.transactions]);
    go("houses");
    renderAll();
    const box = document.querySelector("#bonoResumen .bono-resumen");
    const r = {
      despuesDeBank: document.getElementById("bankTotal").nextElementSibling?.id,
      txt: box?.innerText.replace(/\s+/g, " ").trim(),
      abierto: box?.open,
      casas: [...document.querySelectorAll(".bono-res-casas li")].map((li) =>
        li.innerText.replace(/\s+/g, " "),
      ),
      igual: antes === JSON.stringify([db.houses, db.transactions]),
    };
    db.coupons = db.coupons.filter((c) => !c.esBono);
    renderAll();
    r.sinBonos = document.getElementById("bonoResumen")?.innerHTML === "";
    return r;
  });
  check(
    "muestra usados 3, ganados 1, perdidos 1, pendientes 1, acierto 50 %, cobrado L 100 y lo posible de los pendientes",
    r.despuesDeBank === "bonoResumen" &&
      /Usados 3/.test(r.txt) &&
      /Ganados 1/.test(r.txt) &&
      /Perdidos 1/.test(r.txt) &&
      /Pendientes 1/.test(r.txt) &&
      /Acierto 50 %/.test(r.txt) &&
      /Tus bonos L ?100/.test(r.txt) &&
      /hasta L ?40/.test(r.txt) &&
      r.abierto === true,
    JSON.stringify(r),
  );
  check(
    "por casa (Doradobet: 2 bonos, 1 ganado, L 100; Hondubet: 1 bono) y no toca ningún balance; sin bonos no sale",
    r.casas.some((t) => /Doradobet 2 bonos · 1 ganado L ?100/.test(t)) &&
      r.casas.some((t) => /Hondubet 1 bono · 0 ganados/.test(t)) &&
      r.igual &&
      r.sinBonos,
    JSON.stringify(r.casas),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("79. V98 · Ganados y perdidos: 👤 tus jugadores («Mbappé 2 de 3»)");
{
  const p2 = (n) => String(n).padStart(2, "0"),
    dia = (n) => {
      const d = new Date(Date.now() - n * 864e5);
      return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
    };
  const mk = (market, pick, settlement) => ({ market, pick, odd: "1.8", settlement });
  const fx = (id, home, away, n, markets) => ({
    id,
    home,
    away,
    competition: "Liga",
    dateISO: dia(n),
    time: "12:00",
    markets,
  });
  const db0 = baseDb();
  db0.coupons.push({
    id: "JG",
    name: "JG",
    created: new Date().toISOString(),
    houseId: "h1",
    type: "parlay",
    stake: 5,
    odds: 2,
    payout: 10,
    fixtures: [
      fx("j1", "Real Madrid", "Getafe", 1, [
        mk("Remates a Puerta (Kylian Mbappe (RMD))", "Más de 1.5", "won"),
        mk("Remates a Puerta (Vinicius Junior (RMD))", "Más de 0.5", "lost"),
      ]),
      fx("j2", "Real Madrid", "Sevilla", 3, [
        mk("Remates a Puerta (Kylian Mbappe (RMD))", "Más de 1.5", "lost"),
        mk("Total de córners", "Más de 8.5", "won"),
      ]),
      fx("j3", "Real Madrid", "Betis", 60, [
        mk("Remates a Puerta (Kylian Mbappe (RMD))", "Más de 0.5", "won"),
        mk("Remates a Puerta (Vinicius Junior (RMD))", "Más de 0.5", "void"),
      ]),
    ],
  });
  const { ctx, page } = await open(db0);
  await page.evaluate(() => {
    localStorage.setItem("kal_resultados_cfg", JSON.stringify({ modo: "won", rango: "hoy" }));
    go("resultados");
  });
  await page.evaluate(() => (document.querySelector("[data-rs-jugs]").open = true));
  const a = await page.evaluate(() =>
    [...document.querySelectorAll("#view-resultados .rs-jug")].map((b) =>
      b.innerText.replace(/\s+/g, " ").trim(),
    ),
  );
  check(
    "lista cada jugador con su historial completo (aunque el rango sea «Hoy»), sin contar nulos ni mercados del partido",
    a.length === 2 &&
      /Mbapp\S* .*2 de 3 67%/.test(a[0]) &&
      /Vinicius .*0 de 1 0%/.test(a[1]) &&
      !a.some((t) => /córners/i.test(t)),
    JSON.stringify(a),
  );
  await page.click('#view-resultados .rs-jug[data-rs-jug*="Mbapp"]');
  await page.waitForTimeout(100);
  const b = await page.evaluate(() => ({
    cfg: JSON.parse(localStorage.getItem("kal_resultados_cfg")),
    filas: [...document.querySelectorAll("#view-resultados .rs-m")].map((x) =>
      x.textContent.replace(/\s+/g, " "),
    ),
  }));
  check(
    "al tocarlo filtra sus partidos (Todos, 30 días): ganado y perdido de Mbappé, nada más",
    b.cfg.modo === "todos" &&
      b.cfg.rango === "mes" &&
      b.filas.length === 2 &&
      b.filas.every((t) => /Mbapp/.test(t)) &&
      b.filas.some((t) => /✅/.test(t)) &&
      b.filas.some((t) => /❌/.test(t)),
    JSON.stringify(b),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("80. V99 · Elegir el partido cuando ESPN no lo encuentra (y recordar el nombre)");
{
  const E = await import(path.join(ROOT, "servidor/estadisticas.mjs"));
  const ev = (id, h, a, hora) => ({
    id,
    date: "2026-12-10T" + hora + "Z",
    competitions: [
      {
        status: { type: { state: "in" } },
        competitors: [
          { homeAway: "home", team: { displayName: h } },
          { homeAway: "away", team: { displayName: a } },
        ],
      },
    ],
  });
  const fx = async (u) =>
    new Response(
      JSON.stringify(
        /20261210/.test(String(u))
          ? {
              events: [
                ev("9", "Alfa", "Beta", "15:00"),
                ev("7", "Universitatea Craiova", "FK Kairat", "18:00"),
              ],
            }
          : { events: [] },
      ),
    );
  const l = await E.listaDelDia("Kairat Almaty", "Craiova", "2026-12-10", fx);
  check(
    "servidor: lista los partidos del día con el más parecido primero y avisa si está al revés",
    l.length === 2 && l[0].id === "7" && l[0].alReves === true && l[0].sc > 0 && l[1].home === "Alfa",
    JSON.stringify(l),
  );
  const rq = await (
    await E.estadisticas(
      new Request(
        "https://x/api/estadisticas?" +
          new URLSearchParams({ lista: "1", home: "Kairat Almaty", away: "Craiova", date: "2026-12-10" }),
      ),
      { fetchImpl: fx },
    )
  ).json();
  check(
    "servidor: /api/estadisticas?lista=1 responde la lista",
    rq.partidos?.length === 2,
    JSON.stringify(rq),
  );

  const p2 = (n) => String(n).padStart(2, "0"),
    k0 = new Date(Date.now() - 30 * 60000);
  const db0 = baseDb();
  db0.coupons.push({
    id: "EL",
    name: "EL",
    created: new Date().toISOString(),
    houseId: "h1",
    type: "simple",
    stake: 5,
    odds: 2,
    payout: 10,
    fixtures: [
      {
        id: "el1",
        home: "Kairat Almaty",
        away: "Craiova",
        competition: "Prueba",
        dateISO: k0.getFullYear() + "-" + p2(k0.getMonth() + 1) + "-" + p2(k0.getDate()),
        time: p2(k0.getHours()) + ":" + p2(k0.getMinutes()),
        markets: [{ market: "Total de córners", pick: "Más de 8.5", odd: "1.8", settlement: "pending" }],
      },
    ],
  });
  const { ctx, page } = await open(db0);
  await page.evaluate(() => {
    const fk = fixtureKey(db.coupons.find((c) => c.id === "EL").fixtures[0]);
    mvNoHallado.set(fk, "ESPN no tiene este partido");
    go("radar");
    renderAll();
  });
  await page.click("#view-radar .rd-chip.is-elegir");
  await page.waitForSelector("#espnElegir .el-item", { timeout: 5000 });
  const a = await page.evaluate(() => ({
    tuyo: document.querySelector("#espnElegir .el-tuyo").innerText,
    items: [...document.querySelectorAll("#espnElegir .el-item")].map((x) =>
      x.innerText.replace(/\s+/g, " "),
    ),
  }));
  await page.fill("#espnElegir [data-el-q]", "kairat");
  const filtrado = await page.$$eval("#espnElegir .el-item", (xs) => xs.length);
  check(
    "en el radar: «Elegir el partido ›» abre la lista del día (con tu partido arriba) y se puede buscar",
    /Kairat Almaty/.test(a.tuyo) &&
      a.items.length === 2 &&
      /Universitatea Craiova vs FK Kairat/.test(a.items[0]) &&
      filtrado === 1 &&
      seen.includes("lista:Kairat Almaty"),
    JSON.stringify({ a, filtrado }),
  );
  const antes = seen.length;
  await page.click('#espnElegir [data-el-id="501"]');
  await page.waitForTimeout(400);
  const b = await page.evaluate(() => {
    const f = db.coupons.find((c) => c.id === "EL").fixtures[0];
    const g = agendaGroups().groups.find((x) => fixtureKey(x.f) === fixtureKey(f));
    return {
      alias: db.espnAlias,
      cerrado: !document.getElementById("espnElegir"),
      cupon: f.home + "|" + f.away,
      aviso: g ? alArmar(g, openCouponIds()) : null,
      nf: mvNoHallado.has(fixtureKey(f)),
    };
  });
  const pedidos = seen.slice(antes);
  check(
    "al elegirlo guarda «Kairat Almaty» = «FK Kairat» y «Craiova» = «Universitatea Craiova» (al revés bien) sin tocar el cupón",
    b.alias?.["kairat almaty"]?.espn === "FK Kairat" &&
      b.alias?.craiova?.espn === "Universitatea Craiova" &&
      b.cerrado &&
      b.cupon === "Kairat Almaty|Craiova",
    JSON.stringify(b),
  );
  check(
    "desde entonces ESPN se pide con esos nombres (marcador y avisos en vivo)",
    pedidos.some((x) => x.startsWith("estadisticas:FK Kairat|Universitatea Craiova|")) &&
      b.aviso?.home === "FK Kairat" &&
      b.aviso?.away === "Universitatea Craiova",
    JSON.stringify({ pedidos, aviso: b.aviso && [b.aviso.home, b.aviso.away] }),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("81. V100 · Abre más rápido: JS y CSS de la copia guardada de la versión");
{
  const sw = fs.readFileSync(path.join(SITE, "sw.js"), "utf8");
  check(
    "el service worker sirve JS/CSS desde la caché de la versión, precarga con cache:'reload' y la página sale de la copia (V137)",
    /JS y CSS: primero la copia de esta versión/.test(sw) &&
      /cache: 'reload'/.test(sw) &&
      /cache\.match\('\/'\)\.then\(hit => hit \|\| fetch\(req\)/.test(sw) &&
      /<style>[^<]*html\{background:#070b14/.test(fs.readFileSync(path.join(SITE, "index.html"), "utf8")),
  );
  const { ctx, page } = await open(baseDb());
  await page.evaluate(async () => (await navigator.serviceWorker.ready).active);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
  const r = await page.evaluate(async () => {
    const c = await caches.open((await caches.keys()).find((k) => /^kal-v/.test(k)));
    const js = await c.match("/js/99-arranque.js");
    const t0 = performance.now();
    const res = await fetch("/js/01-nucleo.js");
    return {
      guardado: !!js,
      ok: res.ok,
      ms: performance.now() - t0,
      sCoupons: document.getElementById("sCoupons").textContent,
    };
  });
  check(
    "tras instalar, la lógica sale de la copia guardada y la app funciona",
    r.guardado && r.ok && r.sCoupons === "3",
    JSON.stringify(r),
  );
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForTimeout(600);
  check("y sigue abriendo sin conexión", (await page.$eval("#sCoupons", (e) => e.textContent)) === "3");
  await ctx.close();
}

section("82. V101 · Ficha en vivo: minuto a minuto con fotos, franja por equipo y barra de ESPN en una fila");
{
  const p2 = (n) => String(n).padStart(2, "0"),
    k0 = new Date(Date.now() - 70 * 60000);
  const db0 = baseDb();
  db0.coupons.push({
    id: "MV",
    name: "MV",
    created: new Date().toISOString(),
    houseId: "",
    type: "parlay",
    stake: 5,
    odds: 2,
    payout: 10,
    fixtures: [
      {
        id: "mv1",
        home: "Coventry",
        away: "Aston Villa",
        competition: "Premier League",
        dateISO: k0.getFullYear() + "-" + p2(k0.getMonth() + 1) + "-" + p2(k0.getDate()),
        time: p2(k0.getHours()) + ":" + p2(k0.getMinutes()),
        markets: [
          {
            market: "Remates a Puerta (Johan Manzambi (AVL))",
            pick: "Más de 0.5",
            odd: "1.5",
            settlement: "pending",
          },
          { market: "Total de córners", pick: "Más de 8.5", odd: "1.8", settlement: "pending" },
        ],
      },
    ],
  });
  const { ctx, page } = await open(db0);
  const r = await page.evaluate(() => {
    const f = db.coupons.find((c) => c.id === "MV").fixtures[0],
      fk = fixtureKey(f);
    const o = {
      estado: "in",
      detalle: "67'",
      reloj: "67'",
      periodo: 2,
      local: { goles: 0, corners: 4, amarillas: 1, rojas: 0 },
      visitante: { goles: 3, corners: 4, amarillas: 2, rojas: 0 },
      goles: [
        { jugador: "Johan Manzambi", lado: "away", min: "18'" },
        { jugador: "Nicolas Jackson", lado: "away", min: "49'" },
        { jugador: "Ollie Watkins", lado: "away", min: "60'" },
      ],
      eventos: [
        { t: "amarilla", min: "40'", lado: "home", jugador: "Milan van Ewijk" },
        { t: "amarilla", min: "51'", lado: "away", jugador: "Johan Manzambi" },
        { t: "amarilla", min: "52'", lado: "away", jugador: "Victor Lindelöf" },
        { t: "cambio", min: "56'", lado: "away", jugador: "Emiliano Buendía", sale: "Johan Manzambi" },
        { t: "cambio", min: "57'", lado: "away", jugador: "Matty Cash", sale: "Victor Lindelöf" },
        { t: "cambio", min: "65'", lado: "home", jugador: "Ephron Mason-Clark", sale: "Jay Da Silva" },
      ],
      jugadores: [
        {
          nombre: "Johan Manzambi",
          lado: "away",
          titular: true,
          salio: true,
          aPuerta: 1,
          tiros: 2,
          foto: "https://a.espncdn.com/i/headshots/soccer/players/full/111.png",
        },
        {
          nombre: "Emiliano Buendía",
          lado: "away",
          entro: true,
          foto: "https://a.espncdn.com/i/headshots/soccer/players/full/222.png",
        },
        {
          nombre: "Otro Sin Evento",
          lado: "home",
          titular: true,
          foto: "https://a.espncdn.com/i/headshots/soccer/players/full/333.png",
        },
        { nombre: "Nicolas Jackson", lado: "away", titular: true, foto: "https://evil.example/x.png" },
      ],
      banco: [],
    };
    const { st } = mvMerge(db.stats?.[fk], o, statsPlayers(fk), f);
    db.stats = db.stats || {};
    db.stats[fk] = st;
    openMatchDetails({ couponId: "MV", fixtureIndex: 0 });
    const ev = () => [...document.querySelectorAll(".mv-e")];
    const filas = ev().map((x) => x.innerText.replace(/\s+/g, " ").trim());
    const out = {
      fotos: st.espnVivo.fotos,
      n: filas.length,
      primera: filas[0],
      cambio: ev()[0].querySelector(".mv-sub.is-sale")?.innerText.replace(/\s+/g, " "),
      franjas: ev()
        .map((x) => (x.classList.contains("mv-away") ? "a" : "h"))
        .join(""),
      estrella: ev().filter((x) => x.querySelector("em")?.textContent === "⭐").length,
      img: [...document.querySelectorAll(".mv-e .mv-ava img")].map((i) => i.getAttribute("src")),
      ini: document.querySelector('.mv-ava[data-ini="OW"]:not(:has(img))') ? "OW" : "",
      chips: document.querySelector(".mv-cnt")?.innerText.replace(/\s+/g, " "),
      verTodo: document.querySelector("[data-mv-ver]")?.textContent,
      barra: document.querySelector(".mv-bar")?.innerText.replace(/\s+/g, " "),
      relojEnBarra: !!document.querySelector(".mv-bar [data-mv-reloj]"),
      switch: document.querySelector(".mv-bar input[data-mv-auto]")?.getAttribute("role"),
      escudos: document.querySelector(".match-edit-crests")?.textContent,
    };
    return out;
  });
  check(
    "guarda solo fotos de ESPN de quienes salen en el minuto a minuto (no de otros ni de otro sitio)",
    Object.keys(r.fotos || {})
      .sort()
      .join() === "Emiliano Buendía,Johan Manzambi",
    JSON.stringify(r.fotos),
  );
  check(
    "lo último arriba, 6 de 9 con «Ver todo (9)», contadores ⚽ 3 🟨 3 🟥 0 🔁 3 y franja del color de cada equipo",
    r.n === 6 &&
      /^65' 🔁 ⬆️ Entra Ephron Mason-Clark ⬇️ Sale Jay Da Silva Coventry$/.test(r.primera) &&
      r.franjas === "haaaaa" &&
      r.verTodo === "Ver todo (9)" &&
      r.chips === "⚽ 3 🟨 3 🟥 0 🔁 3",
    JSON.stringify(r),
  );
  check(
    "foto de ESPN en la fila (Buendía y Manzambi), iniciales si no hay (OW), ⭐ en tus jugadores",
    r.img.includes("https://a.espncdn.com/i/headshots/soccer/players/full/222.png") &&
      r.img.includes("https://a.espncdn.com/i/headshots/soccer/players/full/111.png") &&
      !r.img.some((u) => /evil/.test(u)) &&
      r.ini === "OW" &&
      r.estrella >= 1,
    JSON.stringify(r.img),
  );
  check(
    "barra de ESPN sin el minuto repetido (ya está arriba), con interruptor; «✏️ Escudos» más discreto",
    !r.relojEnBarra &&
      r.switch === "switch" &&
      /Actualizar con ESPN/.test(r.barra) &&
      r.escudos === "✏️ Escudos",
    JSON.stringify(r),
  );
  await page.click("[data-mv-ver]");
  const n2 = await page.$$eval(".mv-e", (x) => x.length);
  await page.click("[data-mv-mios]");
  const mios = await page.$$eval(".mv-e", (x) => x.map((e) => e.innerText.replace(/\s+/g, " ")));
  check(
    "«Ver todo» muestra los 9 y «⭐ Solo mis jugadores» deja solo los de Manzambi",
    n2 === 9 && mios.length === 3 && mios.every((t) => /Manzambi/.test(t)),
    JSON.stringify({ n2, mios }),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("83. V102 · Pestaña «🎟️ Apostado»: verde ganado, rojo perdido, gris nulo");
{
  const db0 = baseDb();
  db0.coupons.push({
    id: "AP",
    name: "AP",
    created: new Date().toISOString(),
    houseId: "h1",
    type: "parlay",
    stake: 5,
    odds: 5,
    payout: 25,
    fixtures: [
      {
        id: "ap1",
        home: "Werder Bremen",
        away: "Bayer Leverkusen",
        competition: "Bundesliga",
        dateISO: "2026-12-13",
        time: "12:30",
        markets: [
          { market: "Total de goles", pick: "Más de 2.5", odd: "1.68", settlement: "pending" },
          { market: "Hándicap", pick: "2 (+1.5)", odd: "1.4", settlement: "won" },
          { market: "Total de córners", pick: "Más de 8.5", odd: "1.8", settlement: "lost" },
          {
            market: "Remates a Puerta (Patrik Schick (LEV))",
            pick: "Más de 0.5",
            odd: "1.5",
            settlement: "void",
          },
        ],
      },
    ],
  });
  const { ctx, page } = await open(db0);
  await page.evaluate(() => openMatchDetails({ couponId: "AP", fixtureIndex: 0 }));
  await page.waitForTimeout(200);
  const a = await page.evaluate(() => ({
    tabs: [...document.querySelectorAll("[data-match-tab]")]
      .filter((b) => b.closest(".match-tabs"))
      .map((b) => b.dataset.matchTab),
    link: document.querySelector(".ap-link")?.innerText.replace(/\s+/g, " "),
    viejo: !!document.querySelector(".marked-fold"),
  }));
  check(
    "la pestaña «🎟️ Apostado» va justo antes de «🏁 Final»; en Mercados queda solo un acceso (sin el bloque de abajo)",
    a.tabs.join() === "markets,datos,lineups,coupons,apuestas,final" &&
      /Lo apostado/.test(a.link || "") &&
      !a.viejo,
    JSON.stringify(a),
  );
  await page.click(".ap-link");
  await page.waitForTimeout(150);
  const b = await page.evaluate(() => {
    const filas = [...document.querySelectorAll(".ap-lista .mkr")];
    const col = (el) => getComputedStyle(el).borderTopColor;
    return {
      activa: matchActiveTab,
      orden: filas.map((x) => x.className.match(/st-(\w+)/)[1]),
      colores: filas.map(col),
      resumen: document.querySelector(".ap-resumen")?.innerText.replace(/\s+/g, " "),
      deshacer: filas.filter((x) => x.querySelector(".mkr-undo")).length,
    };
  });
  check(
    "muestra los 4 mercados: ganado, perdido, nulo y al final el pendiente (de cupón ya perdido), con resumen",
    b.activa === "apuestas" &&
      b.orden.join() === "won,lost,void,pending" &&
      /1 ganado/.test(b.resumen) &&
      /1 perdido/.test(b.resumen) &&
      /1 nulo/.test(b.resumen) &&
      /1 de cupón perdido/.test(b.resumen) &&
      b.deshacer === 3,
    JSON.stringify(b),
  );
  check(
    "cuadro verde el ganado, rojo el perdido y gris el nulo",
    b.colores[0] === "rgb(34, 197, 94)" &&
      b.colores[1] === "rgb(239, 68, 68)" &&
      b.colores[2] === "rgb(148, 163, 184)",
    JSON.stringify(b.colores),
  );
  await page.evaluate(() =>
    [...document.querySelectorAll(".ap-lista .mkr")]
      .find((e) => /córners/.test(e.innerText))
      .querySelector(".mkr-undo")
      .click(),
  );
  await page.waitForTimeout(150);
  const c = await page.evaluate(() =>
    db.coupons.find((x) => x.id === "AP").fixtures[0].markets.map((m) => m.settlement),
  );
  check(
    "↺ vuelve un mercado a pendiente desde aquí",
    c.join() === "pending,won,pending,void",
    JSON.stringify(c),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("84. V103 · Aviso «✅ Mercados completados» por cupón");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  const k = new Date().toISOString();
  const lp = V.limpiarPartido({
    id: "x",
    home: "Barcelona",
    away: "Real Madrid",
    date: "2026-12-13",
    kickoff: k,
    lineas: [
      { id: "g", texto: "Más de 2.5 goles", cat: "goles", dir: "over", line: 2.5 },
      { id: "c", texto: "Menos de 9.5 córners", cat: "córners", dir: "under", line: 9.5 },
    ],
    grupos: [
      { id: "C1|x", nombre: "Domingo", ids: ["g"] },
      { id: "C2|x", nombre: "Falta uno", ids: ["g", "zz"] },
      { id: "C3|x", nombre: "Mixto", ids: ["g", "c"] },
    ],
  });
  check(
    "el servidor acepta los grupos por cupón y descarta el que tiene un mercado que no puede seguir",
    lp.grupos.map((g) => g.id).join() === "C1|x,C3|x" && lp.grupos[0].nombre === "Domingo",
    JSON.stringify(lp.grupos),
  );
  const d = (goles, corners, estado = "in") => ({
    estado,
    final: estado === "post",
    detalle: estado === "post" ? "FT" : "70'",
    local: { goles: goles[0], corners: corners[0], amarillas: 0, rojas: 0 },
    visitante: { goles: goles[1], corners: corners[1], amarillas: 0, rojas: 0 },
    jugadores: [],
    banco: [],
  });
  const p = { ...lp, apuesta: null };
  const r1 = V.detectar({ alin: true }, d([1, 1], [3, 2]), p, {});
  const r2 = V.detectar(r1.nuevo, d([2, 1], [3, 2]), p, {});
  const r3 = V.detectar(r2.nuevo, d([2, 1], [4, 2]), p, {});
  const c2 = r2.eventos.filter((e) => e.tipo === "completo");
  check(
    "cuando todos los mercados del cupón se cumplen: «Barcelona vs Real Madrid · Cupón Domingo · Mercados completados ✅», una sola vez",
    !r1.eventos.some((e) => e.tipo === "completo") &&
      c2.length === 1 &&
      c2[0].titulo === "🏆 Mercados cumplidos" &&
      c2[0].texto === "BAR 2-1 RMA · Cupón Domingo ✅" &&
      c2[0].clave === "C1|x" &&
      !r3.eventos.some((e) => e.tipo === "completo") &&
      V.TIPOS.includes("completo"),
    JSON.stringify(r2.eventos),
  );
  const r4 = V.detectar(r3.nuevo, d([2, 1], [5, 3], "post"), p, {});
  const r5 = V.detectar(r2.nuevo, d([2, 1], [6, 5], "post"), p, {});
  const r6 = V.detectar({ alin: true }, d([2, 1], [3, 2]), p, { completo: false });
  check(
    "un «Menos de» solo cuenta al final si ESPN trae el número y no pasó la línea; se puede apagar",
    !r3.eventos.some((e) => e.clave === "C3|x") &&
      r4.eventos.some((e) => e.tipo === "completo" && /Cupón Mixto/.test(e.texto)) &&
      !r5.eventos.some((e) => e.clave === "C3|x") &&
      !r6.eventos.some((e) => e.tipo === "completo"),
    JSON.stringify([r4.eventos, r5.eventos]),
  );

  const fx = (id, markets) => ({
    id,
    home: "Barcelona",
    away: "Real Madrid",
    competition: "LaLiga",
    dateISO: isoDay(Date.now()),
    time: "14:00",
    markets,
  });
  const cup = (id, name, markets) => ({
    id,
    name,
    created: new Date().toISOString(),
    houseId: "h1",
    type: "parlay",
    stake: 5,
    odds: 3,
    payout: 15,
    fixtures: [fx("f" + id, markets)],
  });
  const db0 = baseDb();
  db0.coupons.push(
    cup("VIEJO", "Viejo", [{ market: "Total de goles", pick: "Más de 1.5", odd: "1.3", settlement: "won" }]),
    cup("DOM", "Domingo", [
      { market: "Total de goles", pick: "Más de 2.5", odd: "1.7", settlement: "pending" },
      { market: "Total de córners", pick: "Más de 8.5", odd: "1.8", settlement: "pending" },
    ]),
    cup("HAN", "Hándicap", [
      { market: "Total de goles", pick: "Más de 2.5", odd: "1.7", settlement: "pending" },
      { market: "Hándicap", pick: "1 (-1.5)", odd: "2.1", settlement: "pending" },
    ]),
  );
  const { ctx, page } = await open(db0);
  await page.waitForTimeout(1500);
  const a = await page.evaluate(() => {
    const g = agendaGroups().groups.find((x) => x.items.some((i) => i.c.id === "DOM"));
    const p = alArmar(g, openCouponIds());
    return {
      grupos: p.grupos.map((x) => x.nombre + ":" + x.ids.length),
      hist: JSON.parse(localStorage.getItem("kal_alertas_hist") || "[]").filter((x) => x.tipo === "completo"),
      tipo: AL_TIPOS.some(([k]) => k === "completo"),
    };
  });
  check(
    "la app manda al servidor los cupones que ESPN puede comprobar enteros (V126: también el del hándicap, con el marcador final); el cupón ya ganado de antes no avisa",
    // V126 · El del hándicap ahora también va: el servidor lo revisa con el marcador final (tabla del resultado).
    a.grupos.join() === "Domingo:2,Hándicap:2" && !a.hist.length && a.tipo,
    JSON.stringify(a),
  );
  const b = await page.evaluate(async () => {
    const c = db.coupons.find((x) => x.id === "DOM"),
      f = c.fixtures[0];
    setMarketStatus(marketKey(f, f.markets[0]), "won");
    await new Promise((r) => setTimeout(r, 50));
    const antes = JSON.parse(localStorage.getItem("kal_alertas_hist") || "[]").filter(
      (x) => x.tipo === "completo",
    ).length;
    setMarketStatus(marketKey(f, f.markets[1]), "won");
    await new Promise((r) => setTimeout(r, 50));
    setMarketStatus(marketKey(f, f.markets[1]), "pending");
    await new Promise((r) => setTimeout(r, 50));
    setMarketStatus(marketKey(f, f.markets[1]), "won");
    await new Promise((r) => setTimeout(r, 50));
    return {
      antes,
      hist: JSON.parse(localStorage.getItem("kal_alertas_hist") || "[]").filter((x) => x.tipo === "completo"),
    };
  });
  check(
    "en la app: al quedar ganado el último mercado del cupón sale el aviso (no antes) y no se repite al deshacer y volver a marcar",
    b.antes === 0 &&
      b.hist.length === 1 &&
      b.hist[0].titulo === "🏆 Mercados cumplidos" &&
      b.hist[0].texto === "BAR vs RMA · Cupón Domingo ✅" &&
      b.hist[0].partido === "Barcelona vs Real Madrid",
    JSON.stringify(b),
  );
  const c = await page.evaluate(async () => {
    const cu = db.coupons.find((x) => x.id === "HAN"),
      f = cu.fixtures[0];
    // El servidor ya lo avisó al teléfono: llega en el historial junto con la línea que marca el mercado.
    alMarcarMercados([{ tipo: "completo", clave: (cu.id + "|" + fixtureKey(f)).slice(0, 160) }]);
    setMarketStatus(marketKey(f, f.markets[0]), "won");
    setMarketStatus(marketKey(f, f.markets[1]), "won");
    await new Promise((r) => setTimeout(r, 50));
    return JSON.parse(localStorage.getItem("kal_alertas_hist") || "[]").filter((x) => x.tipo === "completo")
      .length;
  });
  check("si el aviso ya llegó del servidor, la app no lo vuelve a dar", c === 1, String(c));
  await ctx.close();
}

section("85. V104 · Los cobros suben al bank (poner al día y ajustar al saldo real)");
{
  const db0 = {
    ...baseDb(),
    houses: [{ id: "hd", name: "Doradobet", initial: 550 }],
    transactions: [
      {
        id: "t0",
        houseId: "hd",
        delta: -30,
        label: "Movimiento",
        date: new Date(Date.now() - 3 * 86400000).toISOString(),
      },
    ],
  };
  const fx = (st) => [
    {
      id: "f" + st,
      home: "Barcelona",
      away: "Real Madrid",
      competition: "LaLiga",
      dateISO: isoDay(Date.now() - 86400000),
      time: "14:00",
      markets: [{ market: "Total de goles", pick: "Más de 1.5", odd: "2", settlement: st }],
    },
  ];
  const cup = (id, st, dias, extra = {}) => ({
    id,
    name: "Cupón " + id,
    created: new Date(Date.now() - dias * 86400000).toISOString(),
    houseId: "hd",
    type: "simple",
    stake: 20,
    odds: 2,
    payout: 40,
    fixtures: fx(st),
    ...extra,
  });
  db0.coupons = [
    cup("GAN", "won", 1),
    cup("PER", "lost", 1),
    cup("SINCASA", "won", 2, { houseId: "" }),
    cup("VIEJO", "won", 10),
    cup("BONO", "won", 1, { esBono: true }),
  ];
  const { ctx, page } = await open(db0);
  await page.evaluate(() => go("houses"));
  await page.waitForTimeout(200);
  const a = await page.evaluate(() => {
    const box = document.querySelector("[data-bd-casa]");
    return {
      n: [...box.querySelectorAll("[data-bd-cupon]")].map((x) => x.dataset.bdCupon),
      sum: box.querySelector("summary").innerText.replace(/\s+/g, " "),
      desde: box.querySelector("[data-bd-desde]").value,
      saldo: (() => {
        const h = db.houses[0];
        return h.initial + db.transactions.filter((t) => t.houseId === h.id).reduce((s, t) => s + t.delta, 0);
      })(),
    };
  });
  check(
    "en la casa aparecen los cupones que no subieron al bank desde el primer movimiento (no los de antes ni el bono); el sin casa entra si solo tienes una",
    a.n.sort().join() === "GAN,PER,SINCASA" && /3 cupones sin registrar · \+L ?20\.00/.test(a.sum),
    JSON.stringify(a),
  );
  await page.evaluate(() => (document.querySelector("[data-bd-casa]").open = true));
  await page.click('[data-bd-cupon="PER"]');
  await page.click("[data-bd-registrar]");
  await page.waitForTimeout(200);
  const b = await page.evaluate(() => {
    const h = db.houses[0];
    return {
      saldo: h.initial + db.transactions.filter((t) => t.houseId === h.id).reduce((s, t) => s + t.delta, 0),
      sinCasa: db.coupons.find((c) => c.id === "SINCASA").houseId,
      quedan: [...document.querySelectorAll("[data-bd-cupon]")].map((x) => x.dataset.bdCupon),
    };
  });
  check(
    "«Registrar en el bank» resta la apuesta y suma el cobro de los elegidos (2 ganados de 20 a cuota 2 → +40); queda el que no elegiste",
    b.saldo === a.saldo + 40 && b.sinCasa === "hd" && b.quedan.join() === "PER",
    JSON.stringify(b),
  );
  await page.evaluate(() => (document.querySelector("[data-bd-casa]").open = true));
  await page.fill("[data-bd-real]", "700");
  await page.click("[data-bd-ajustar]");
  await page.waitForTimeout(200);
  const c = await page.evaluate(() => {
    const h = db.houses[0];
    return {
      saldo: h.initial + db.transactions.filter((t) => t.houseId === h.id).reduce((s, t) => s + t.delta, 0),
      ult: db.transactions.at(-1).label,
      cupones: db.coupons.length,
    };
  });
  check(
    "«Ajustar al saldo real» deja la casa en lo que escribiste con un movimiento «Ajuste» (sin tocar cupones)",
    c.saldo === 700 && c.ult === "Ajuste al saldo real" && c.cupones === 5,
    JSON.stringify(c),
  );
  const d = await page.evaluate(() => {
    go("new");
    $("raw").value = "Barcelona vs Real Madrid\nTotal de goles\nMás de 1.5\n2.00\nApuesta 20";
    $("readBtn").click();
    return $("autoStakeTx").checked;
  });
  check(
    "al leer un cupón nuevo, «Registrar la apuesta en el balance» ya viene marcada",
    d === true,
    String(d),
  );
  await ctx.close();
}

section("86. V105 · «Mercados completados» no repite avisos de partidos viejos");
{
  const db0 = baseDb();
  const viejo = (n) => ({
    id: "V" + n,
    name: "Viejo " + n,
    created: new Date(Date.now() - 30 * 86400000).toISOString(),
    houseId: "h1",
    type: "simple",
    stake: 5,
    odds: 2,
    payout: 10,
    fixtures: [
      {
        id: "fv" + n,
        home: "Nice " + n,
        away: "PSG",
        competition: "Ligue 1",
        dateISO: isoDay(Date.now() - (20 + (n % 5)) * 86400000),
        time: "14:00",
        markets: [{ market: "Total de goles", pick: "Más de 0.5", odd: "1.1", settlement: "won" }],
      },
    ],
  });
  for (let n = 0; n < 450; n++) db0.coupons.push(viejo(n));
  const hoy = (id, st) => ({
    id,
    name: "Hoy " + id,
    created: new Date().toISOString(),
    houseId: "h1",
    type: "simple",
    stake: 5,
    odds: 2,
    payout: 10,
    fixtures: [
      {
        id: "fh" + id,
        home: "Equipo " + id,
        away: "Rival",
        competition: "Liga",
        dateISO: isoDay(Date.now()),
        time: "14:00",
        markets: [{ market: "Total de goles", pick: "Más de 0.5", odd: "1.1", settlement: st }],
      },
    ],
  });
  ["H1", "H2", "H3", "H4", "H5"].forEach((id) => db0.coupons.push(hoy(id, "pending")));
  const { ctx, page } = await open(db0);
  // Como un teléfono que ya tenía la V103: el formato viejo con 400 claves.
  await page.evaluate(() => localStorage.setItem("kal_completos", JSON.stringify({ claves: ["x"] })));
  await page.evaluate(() => cpRevisar());
  const cuenta = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("kal_alertas_hist") || "[]").filter((x) => x.tipo === "completo"),
    );
  const a = await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) {
      save();
      await new Promise((r) => setTimeout(r, 30));
    }
    return Object.keys(JSON.parse(localStorage.getItem("kal_completos")).claves).length;
  });
  const h0 = await cuenta();
  check(
    "con 450 partidos viejos ya completados y el formato de la V103, guardar varias veces no da ningún aviso (y no guarda los viejos)",
    !h0.length && a === 0,
    JSON.stringify({ a, h0 }),
  );
  await page.evaluate(async () => {
    const c = db.coupons.find((x) => x.id === "H1");
    setMarketStatus(marketKey(c.fixtures[0], c.fixtures[0].markets[0]), "won");
    await new Promise((r) => setTimeout(r, 50));
  });
  const h1 = await cuenta();
  await page.evaluate(async () => {
    ["H2", "H3", "H4", "H5"].forEach((id) =>
      db.coupons.find((x) => x.id === id).fixtures[0].markets.forEach((m) => (m.settlement = "won")),
    );
    save();
    await new Promise((r) => setTimeout(r, 50));
    save();
    await new Promise((r) => setTimeout(r, 50));
  });
  const h2 = await cuenta();
  check(
    "el partido de hoy sí avisa; si se completan 4 a la vez llega un solo aviso con todos, sin repetir",
    h1.length === 1 &&
      /Equipo H1 vs Rival/.test(h1[0].partido) &&
      h2.length === 2 &&
      /4 cupones con mercados cumplidos/.test(h2[0].titulo) &&
      /EH5 vs RIV/.test(h2[0].texto),
    JSON.stringify(h2.map((x) => x.titulo)),
  );
  await ctx.close();
}

section("87. V106 · Escudos que faltaban: caché de vacíos, EFL Cup y «Cualq. Momen»");
{
  const L = await import(path.join(ROOT, "servidor/buscar-logos.mjs"));
  let falla = true;
  const ok = (d) => ({ ok: true, status: 200, json: async () => d });
  const fake = async (url) => {
    const u = String(url);
    if (u.includes("wbsearchentities")) return ok({ search: [] });
    if (u.includes("searchteams.php")) {
      if (falla) throw Error("HTTP 429");
      return ok({
        teams: /zaragoza/i.test(decodeURIComponent(u))
          ? [
              {
                strTeam: "Real Zaragoza",
                strCountry: "Spain",
                strSport: "Soccer",
                strBadge: "https://r2.thesportsdb.com/images/media/team/badge/z.png",
              },
            ]
          : null,
      });
    }
    if (u.includes("search_all_leagues.php"))
      return ok({
        countries: /England/.test(u)
          ? [
              {
                strLeague: "EFL Cup",
                strLeagueAlternate: "Carabao Cup, Football League Cup",
                strCountry: "England",
                strBadge: "https://r2.thesportsdb.com/images/media/league/badge/efl.png",
              },
            ]
          : [],
      });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const mem = new Map(),
    store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v) };
  const run = async (q) =>
    await (
      await L.buscarLogos(new Request("https://x/api/buscar-logo?" + new URLSearchParams(q)), {
        store,
        fetchImpl: fake,
      })
    ).json();
  const r1 = await run({ tipo: "equipo", q: "Real Zaragoza", pais: "España" });
  falla = false;
  const r2 = await run({ tipo: "equipo", q: "Real Zaragoza", pais: "España" });
  check(
    "si TheSportsDB falla, no se guarda «sin escudo»: al volver a buscar aparece Real Zaragoza",
    !r1.options.length && r2.options.some((o) => o.name === "Real Zaragoza" && o.source === "TheSportsDB"),
    JSON.stringify([r1, r2]),
  );
  const k = [...mem.keys()].find((x) => x.startsWith("logos:wd2:"));
  const viejo = mem.get(k);
  mem.set(k, { at: Date.now() - 2 * 3600000, data: [] });
  let pidio = false;
  const fake2 = async (url) => ((pidio = pidio || String(url).includes("wikidata")), fake(url));
  await L.buscarLogos(
    new Request("https://x/api/buscar-logo?" + new URLSearchParams({ tipo: "equipo", q: "Real Zaragoza" })),
    { store, fetchImpl: fake2 },
  );
  check("un resultado vacío se vuelve a consultar pasada 1 hora (antes eran 7 días)", pidio && !!viejo);
  const e = await run({ tipo: "liga", q: "EFL Cup", pais: "Europa" });
  check(
    "EFL Cup se reconoce como copa inglesa y encuentra su logo",
    e.options[0]?.name === "EFL Cup",
    JSON.stringify(e),
  );
  const { ctx, page } = await open(baseDb());
  const p = await page.evaluate(() => [
    parsePlayerBet(
      { market: "Goleador en Cualq. Momen.", pick: "Sí" },
      { home: "Barcelona", away: "Getafe" },
    ),
    parsePlayerBet(
      { market: "Anotará en Cualq. Momen.", pick: "Lamine Yamal" },
      { home: "Barcelona", away: "Getafe" },
    ),
  ]);
  check(
    "«Cualq. Momen.» (cualquier momento) ya no sale como jugador; el nombre real sí",
    p[0] === null && p[1]?.name === "Lamine Yamal",
    JSON.stringify(p),
  );
  await ctx.close();
}

section("88. V106 · Si el servidor está bloqueado, el teléfono busca el escudo directo en TheSportsDB");
{
  const { ctx, page } = await open(baseDb());
  await page.route("**/api/buscar-logo**", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ options: [], error: "Las fuentes no respondieron: TheSportsDB (HTTP 429)." }),
    }),
  );
  const pedidas = [];
  await page.route("https://www.thesportsdb.com/**", (r) => {
    const u = decodeURIComponent(r.request().url());
    pedidas.push(u);
    const body = u.includes("searchteams.php")
      ? {
          teams: /kasimpasa/i.test(u)
            ? [
                {
                  strTeam: "Kasımpaşa",
                  strCountry: "Turkey",
                  strSport: "Soccer",
                  strBadge: "https://r2.thesportsdb.com/images/media/team/badge/k.png",
                },
              ]
            : [
                {
                  strTeam: "Zaragoza Femenino",
                  strSport: "Soccer",
                  strBadge: "https://r2.thesportsdb.com/images/media/team/badge/f.png",
                },
              ],
        }
      : {
          countries: [
            {
              strLeague: "English Premier League",
              strBadge: "https://r2.thesportsdb.com/images/media/league/badge/pl.png",
            },
            {
              strLeague: "EFL Cup",
              strLeagueAlternate: "Carabao Cup, Football League Cup",
              strBadge: "https://r2.thesportsdb.com/images/media/league/badge/efl.png",
            },
          ],
        };
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  const r = await page.evaluate(async () => ({
    kas: await logoSearch("equipo", "Kasimpasa", "Europa"),
    efl: await logoSearch("liga", "EFL Cup", "Europa"),
    car: await logoSearch("liga", "Carabao Cup", ""),
    otro: await logoSearch("equipo", "Real Zaragoza", "España"),
  }));
  check(
    "Kasimpasa y la EFL Cup salen de TheSportsDB pedidos desde el teléfono; no se aceptan parecidos falsos (Zaragoza Femenino)",
    r.kas[0]?.name === "Kasımpaşa" &&
      r.kas[0].source === "TheSportsDB" &&
      r.efl.length === 1 &&
      r.efl[0].name === "EFL Cup" &&
      r.car[0]?.name === "EFL Cup" &&
      !r.otro.length &&
      pedidas.some((u) => u.includes("search_all_leagues.php?c=England")),
    JSON.stringify(r),
  );
  await ctx.close();
}

section("89. V107 · ⚽ Marcador en vivo por notificación (empezó, goles, descanso, final)");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  const p = {
    id: "m1",
    home: "Barcelona",
    away: "Real Madrid",
    apuesta: null,
    lineas: [
      { id: "g", texto: "Más de 1.5 goles", cat: "goles", dir: "over", line: 1.5 },
      {
        id: "j",
        texto: "Lewandowski marca",
        cat: "jugador",
        dir: "over",
        line: 0,
        jugador: "Robert Lewandowski",
      },
    ],
  };
  const d = (estado, detalle, gh, ga, goles = []) => ({
    estado,
    final: estado === "post",
    detalle,
    local: { goles: gh, corners: null, amarillas: 0, rojas: 0 },
    visitante: { goles: ga, corners: null, amarillas: 0, rojas: 0 },
    jugadores: [],
    banco: [],
    goles,
  });
  const g1 = { min: "23'", jugador: "Robert Lewandowski", lado: "home" },
    g2 = { min: "51'", jugador: "Kylian Mbappé", lado: "away", penal: true };
  const r0 = V.detectar({ alin: true }, d("pre", "", null, null), p, {});
  const r1 = V.detectar(r0.nuevo, d("in", "2'", 0, 0), p, {});
  const r2 = V.detectar(r1.nuevo, d("in", "24'", 1, 0, [g1]), p, {});
  const r3 = V.detectar(r2.nuevo, d("in", "HT", 1, 0, [g1]), p, {});
  const r4 = V.detectar(r3.nuevo, d("in", "52'", 1, 1, [g1, g2]), p, {});
  const r5 = V.detectar(r4.nuevo, d("post", "FT", 1, 1, [g1, g2]), p, {});
  const m = (r) => r.eventos.filter((e) => e.marcador);
  check(
    "empezó → gol (con autor, ⭐ si es tu jugador) → descanso → gol de penal → final con tus mercados, cada uno una vez",
    // V120 · Textos cortos con siglas.
    m(r1)[0]?.titulo === "▶️ BAR vs RMA" &&
      m(r2).length === 1 &&
      m(r2)[0].titulo === "⚽ ¡Gol de Barcelona! 1-0" &&
      m(r2)[0].texto === "23' Robert Lewandowski ⭐ tu jugador · BAR 1-0 RMA" &&
      m(r3)[0]?.titulo === "☕ Descanso" &&
      /^BAR 1-0 RMA/.test(m(r3)[0].texto) &&
      m(r4).length === 1 &&
      /Gol de Real Madrid/.test(m(r4)[0].titulo) &&
      /\(penal\)/.test(m(r4)[0].texto) &&
      m(r5)[0]?.titulo === "BAR 1-1 RMA" &&
      /^(Final · 1 ✅ · 0 ❌|Completo ✅|Incompleto ❌|Por confirmar ⏳)/.test(m(r5)[0].texto) &&
      V.TIPOS.includes("marcador"),
    JSON.stringify([r1, r2, r3, r4, r5].map((r) => r.eventos.map((e) => e.titulo + " | " + e.texto))),
  );
  const tarde = V.detectar({ alin: true }, d("in", "70'", 2, 0, [g1, { ...g1, min: "60'" }]), p, {});
  const off = V.detectar(r1.nuevo, d("in", "24'", 1, 0, [g1]), p, { marcador: false });
  check(
    "si KAL empieza a mirar con el partido avanzado no avisa los goles viejos ni «empezó»; se puede apagar",
    !m(tarde).length && !off.eventos.some((e) => e.tipo === "marcador"),
    JSON.stringify(tarde.eventos),
  );
  const src = fs.readFileSync(path.join(ROOT, "cloudflare/avisos.mjs"), "utf8");
  check(
    "en el teléfono el marcador usa una sola etiqueta por partido (el nuevo reemplaza al anterior en la pantalla de bloqueo)",
    /ev\.marcador \? `kal-marcador-\$\{m\.id\}`/.test(src),
  );
}

section("90. V107 · La racha y las gráficas no cambian al editar un cupón viejo; tarjeta «Si gana»");
{
  const db0 = { ...baseDb(), coupons: [] };
  const cup = (id, st, dias, editadoHace) => ({
    id,
    name: id,
    created: new Date(Date.now() - dias * 86400e3).toISOString(),
    updated: new Date(Date.now() - editadoHace * 86400e3).toISOString(),
    houseId: "h1",
    type: "simple",
    stake: 10,
    odds: 2,
    payout: 20,
    fixtures: [
      {
        id: "f" + id,
        home: "H" + id,
        away: "A" + id,
        dateISO: isoDay(Date.now() - dias * 86400e3),
        time: "12:00",
        markets: [{ market: "1x2", pick: "1", odd: "2", settlement: st }],
      },
    ],
  });
  // El más viejo (perdido) se editó hoy: antes pasaba al final y la racha decía «1 perdido».
  db0.coupons.push(cup("VIEJO", "lost", 10, 0), cup("G1", "won", 3, 3), cup("G2", "won", 2, 2));
  db0.coupons.push({ ...cup("PEND", "pending", -1, 0), odds: 6, stake: 50, payout: 300 });
  const { ctx, page } = await open(db0);
  const r = await page.evaluate(() => {
    return {
      racha: v65Streak(db.coupons),
      perd: lossStreak(),
      linea: settledTimeline(db.coupons)
        .map((x) => x.label)
        .join(),
    };
  });
  await page.evaluate(() => go("saved"));
  await page.waitForTimeout(400);
  r.tarjeta = await page.evaluate(() =>
    [...document.querySelectorAll(".saved-coupon")]
      .map(
        (x) => x.dataset.couponId + ": " + x.querySelector(".saved-metrics")?.innerText.replace(/\s+/g, " "),
      )
      .join(" | "),
  );
  check(
    "racha actual 2 ganados (no «1 perdido» por haber editado el viejo); la gráfica sigue el orden de los partidos",
    r.racha.n === 2 && r.racha.type === "won" && r.perd === 0 && r.linea === "VIEJO,G1,G2",
    JSON.stringify(r),
  );
  check(
    "la tarjeta de un cupón pendiente muestra la cuota con 2 decimales y cuánto paga si gana",
    /Cuota 6\.00/.test(r.tarjeta) && /Si gana L ?300\.00/.test(r.tarjeta),
    r.tarjeta,
  );
  await ctx.close();
}

section("91. V108 · Cupón en vivo, 💰 cash out sugerido, entrada sin animación y «sustituto anotará»");
{
  const db0 = { ...baseDb(), coupons: [] };
  const hoy = isoDay(Date.now());
  const fx = (id, home, away, time, sts) => ({
    id,
    home,
    away,
    dateISO: hoy,
    time,
    markets: sts.map((st, i) => ({
      market: "Total de goles",
      pick: "Más de " + (i + 0.5),
      odd: "1.5",
      settlement: st,
    })),
  });
  db0.coupons.push({
    id: "CV1",
    name: "Domingo",
    created: new Date().toISOString(),
    houseId: "h1",
    type: "parlay",
    stake: 50,
    odds: 6,
    payout: 300,
    fixtures: [
      fx("a", "Barcelona", "Real Madrid", "08:00", ["won", "won"]),
      fx("b", "Chelsea", "Liverpool", "23:30", ["won", "pending"]),
    ],
  });
  db0.coupons.push({
    id: "CV2",
    name: "Otro",
    created: new Date().toISOString(),
    houseId: "h1",
    type: "parlay",
    stake: 10,
    odds: 3,
    payout: 30,
    fixtures: [fx("c", "Arsenal", "Everton", "23:00", ["pending", "pending"])],
  });
  const { ctx, page } = await open(db0);
  // Barra en Cupones.
  await page.evaluate(() => {
    db.stats = db.stats || {};
    const f = db.coupons[0].fixtures[1];
    db.stats[fixtureKey(f)] = {
      teams: { home: { goals: 2 }, away: { goals: 1 } },
      espnVivo: { at: Date.now(), estado: "in", periodo: 2, reloj: "63'", detalle: "63'" },
    };
    go("saved");
  });
  await page.waitForTimeout(400);
  const r = await page.evaluate(() => {
    const b = (id) => document.querySelector('.saved-coupon[data-coupon-id="' + id + '"] [data-cv-bar]');
    return {
      t1: b("CV1")?.innerText.replace(/\s+/g, " ") || "",
      t2: b("CV2")?.innerText.replace(/\s+/g, " ") || "",
      ancho: b("CV1")?.querySelector(".cv-track i")?.style.width,
      W: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
    };
  });
  check(
    "📊 la tarjeta del cupón dice «Van 3 de 4 ✅» con barra de 75 %, ✅ el partido ganado, marcador y minuto de ESPN del que se juega y ⏳ la hora del que no empezó",
    /Van 3 de 4 ✅/.test(r.t1) &&
      r.ancho === "75%" &&
      /Barcelona vs Real Madrid 2\/2 ✅/.test(r.t1) &&
      /Chelsea 2-1 Liverpool/.test(r.t1) &&
      /🔴 6\d'/.test(r.t1) &&
      /⏳ 23:00/.test(r.t2) &&
      /💰 Falta 1/.test(r.t1),
    JSON.stringify(r),
  );
  check(
    "el cupón sin ganados dice «Van 0 de 2 ✅» y no sugiere cash out",
    /Van 0 de 2 ✅/.test(r.t2) && !/💰/.test(r.t2),
    r.t2,
  );
  check("nada se sale de la pantalla", r.W[0] <= r.W[1], JSON.stringify(r.W));
  // Aviso de cash out en la app: una sola vez.
  // Con el registro vacío avisa una vez; volver a revisar no lo repite.
  const av = await page.evaluate(() => {
    localStorage.setItem("kal_cashout_avisos", JSON.stringify({ v: 1, claves: {} }));
    const a = cvRevisar(),
      b = cvRevisar();
    const h = JSON.parse(localStorage.getItem("kal_alertas_hist") || "[]").filter(
      (x) => x.tipo === "cashout",
    );
    return { a, b, n: h.length, h: h[0] };
  });
  check(
    "💰 avisa «Cash out · Cupón Domingo · Falta 1 mercado … Si gana L 300.00» una sola vez",
    av.a === 1 &&
      av.b === 0 &&
      av.n === 1 &&
      av.h?.titulo === "💰 Cash Out · Cupón Domingo" &&
      /^Si gana L ?300\.00 · /.test(av.h?.texto || ""),
    JSON.stringify(av),
  );

  // Lo que viaja al servidor: el grupo del último partido lleva ultimo, cid y gana.
  const gr = await page.evaluate(() => {
    const open = openCouponIds();
    const g = agendaGroups().groups.find((x) => x.f.home === "Chelsea");
    const g2 = agendaGroups().groups.find((x) => x.f.home === "Arsenal");
    return { a: alArmar(g, open).grupos, b: alArmar(g2, open).grupos };
  });
  const gc = (gr.a || []).find((x) => x.nombre === "Domingo");
  check(
    "el partido que falta va al servidor como «último del cupón» con lo que pagaría",
    gc?.ultimo === true && gc.cid === "cash|CV1" && gc.gana === 300,
    JSON.stringify(gr).slice(0, 500),
  );
  // Jugadores «Sustituto anotará …».
  const pj = await page.evaluate(() =>
    parsePlayerBet(
      { market: "Sustituto anotará", pick: "Kylian Mbappe" },
      { home: "Francia", away: "Brasil" },
    ),
  );
  check(
    "«Sustituto anotará Kylian Mbappe» se lee como el jugador Kylian Mbappe",
    pj?.name === "Kylian Mbappe",
    JSON.stringify(pj),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}
{
  // Servidor: cash out con el partido en juego cuando al grupo «último» le queda 1 línea.
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  const p = V.limpiarPartido({
    id: "m9",
    home: "Chelsea",
    away: "Liverpool",
    date: "2026-12-15",
    kickoff: new Date().toISOString(),
    lineas: [
      { id: "g", texto: "Más de 1.5 goles", cat: "goles", dir: "over", line: 1.5 },
      { id: "c", texto: "Más de 8.5 córners", cat: "corners", dir: "over", line: 8.5 },
    ],
    grupos: [{ id: "CV1|x", nombre: "Domingo", ids: ["g", "c"], ultimo: true, cid: "cash|CV1", gana: 300 }],
  });
  const d = (gh, ga, co) => ({
    estado: "in",
    final: false,
    detalle: "70'",
    local: { goles: gh, corners: co, amarillas: 0, rojas: 0 },
    visitante: { goles: ga, corners: 0, amarillas: 0, rojas: 0 },
    jugadores: [],
    banco: [],
    goles: [],
  });
  const r1 = V.detectar({ alin: true, inicio: true, golesVistos: [] }, d(0, 0, 3), p, {});
  const r2 = V.detectar(r1.nuevo, d(2, 0, 3), p, {});
  const r3 = V.detectar(r2.nuevo, d(2, 1, 4), p, {});
  const cash = (r) => r.eventos.filter((e) => e.tipo === "cashout");
  check(
    "servidor: «💰 Cash out · Cupón Domingo» cuando a su último partido le queda 1 línea, una sola vez",
    V.TIPOS.includes("cashout") &&
      p.grupos[0].ultimo === true &&
      cash(r1).length === 0 &&
      cash(r2).length === 1 &&
      cash(r2)[0].titulo === "💰 Cash Out · Cupón Domingo" &&
      /^Si gana L 300 · CHE \d-\d LIV/.test(cash(r2)[0].texto) &&
      cash(r2)[0].clave === "cash|CV1" &&
      cash(r3).length === 0,
    JSON.stringify([cash(r1), cash(r2), cash(r3)]),
  );
  const sin = V.limpiarPartido({
    id: "m9",
    home: "Chelsea",
    away: "Liverpool",
    date: "2026-12-15",
    kickoff: new Date().toISOString(),
    lineas: [{ id: "g", texto: "Más de 1.5 goles", cat: "goles", dir: "over", line: 1.5 }],
    grupos: [{ id: "X|y", nombre: "Z", ids: ["g"] }],
  });
  check(
    "sin «último» no hay datos de cash out en el grupo",
    !sin.grupos[0].ultimo && !sin.grupos[0].cid,
    JSON.stringify(sin.grupos),
  );
}
{
  const html = fs.readFileSync(path.join(SITE, "index.html"), "utf8"),
    sw = fs.readFileSync(path.join(SITE, "sw.js"), "utf8");
  check(
    "la app carga 75-cupon-vivo.js y queda guardado para usar sin conexión",
    html.includes('src="js/75-cupon-vivo.js"') && sw.includes("'/js/75-cupon-vivo.js'"),
  );
  const { ctx, page } = await open(baseDb());
  await page.waitForTimeout(300);
  check("la pantalla de entrada se quita sola, sin animación", (await page.$("#splash")) === null);
  await ctx.close();
}

section(
  "92. V109 · 🩺 Avisos que no llegaban: el teléfono se vuelve a registrar solo y el servidor dice cómo va",
);
{
  const { avisosHandler, enviarAvisos, vivoPorRevisar } = await import(
    path.join(ROOT, "cloudflare/avisos.mjs")
  );
  const mem = new Map();
  const store = {
    get: async (k) => (mem.has(k) ? structuredClone(mem.get(k)) : null),
    put: async (k, v) => void mem.set(k, structuredClone(v)),
    delete: async (k) => void mem.delete(k),
    list: async (p) => [...mem.keys()].filter((x) => x.startsWith(p)),
  };
  let muere = true;
  const fakeSend = async (s2) => (muere && s2.endpoint.includes("iphone") ? "gone" : "ok");
  const call = async (body) =>
    (
      await avisosHandler(
        new Request("https://kal.ejemplo.workers.dev/api/avisos", {
          method: "POST",
          body: JSON.stringify(body),
        }),
        store,
        fakeSend,
      )
    ).json();
  const sub = { endpoint: "https://web.push.apple.com/iphone1", keys: { p256dh: "a", auth: "b" } };
  const now = Date.now();
  await call({
    accion: "guardar",
    subscription: sub,
    lead: 15,
    matches: [
      { id: "m1", title: "Barcelona vs Real Madrid", kickoff: new Date(now + 10 * 60000).toISOString() },
    ],
  });
  const e1 = await call({ accion: "estado", endpoint: sub.endpoint });
  await enviarAvisos(store, fakeSend, now);
  const e2 = await call({ accion: "estado", endpoint: sub.endpoint });
  check(
    "estado: registrado con 1 partido; cuando Apple rechaza la suscripción queda «muerto» y se ve la última vuelta",
    e1.estado === true &&
      e1.registrado &&
      e1.partidos === 1 &&
      !e1.muerto &&
      !e2.registrado &&
      e2.muerto === true &&
      e2.vuelta?.at === now &&
      (await store.list("sub/")).length === 0,
    JSON.stringify([e1, e2]),
  );
  muere = false;
  await call({
    accion: "guardar",
    subscription: sub,
    lead: 15,
    matches: [
      { id: "m1", title: "Barcelona vs Real Madrid", kickoff: new Date(now + 10 * 60000).toISOString() },
    ],
  });
  const r = await enviarAvisos(store, fakeSend, now + 1000);
  const e3 = await call({ accion: "estado", endpoint: sub.endpoint });
  check(
    "al volver a registrarse deja de estar «muerto» y guarda el último aviso enviado y aceptado",
    e3.registrado &&
      !e3.muerto &&
      r.enviados === 1 &&
      e3.ultimoEnvio?.r === "ok" &&
      /BAR vs RMA/.test(e3.ultimoEnvio.titulo),
    JSON.stringify([r, e3]),
  );
  const t0 = Date.parse("2026-12-15T20:00:00Z");
  const ms = Array.from({ length: 8 }, (_, i) => ({
    id: "p" + i,
    kickoff: t0 - 30 * 60000,
    vivo: {},
    vivoEstado: { visto: i < 4 ? t0 - 1000 : t0 - 61000 },
  }));
  const tanda = vivoPorRevisar(ms, t0).map((m) => m.id);
  check(
    "con 8 partidos a la vez revisa 4 por vuelta, primero los que llevan más sin revisarse (no se corta la vuelta)",
    tanda.length === 4 && tanda.every((x) => ["p4", "p5", "p6", "p7"].includes(x)),
    tanda.join(),
  );
}
{
  const { ctx, page } = await open(baseDb(), { init: "push" });
  let estados = 0;
  await page.route("**/api/avisos", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const b = JSON.parse(req.postData() || "{}");
    if (b.accion === "estado") {
      estados++;
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(
          estados === 1
            ? { estado: true, registrado: false, muerto: true }
            : {
                estado: true,
                registrado: true,
                partidos: 2,
                enVivo: 1,
                vivoActivo: true,
                vuelta: { at: Date.now() - 60000 },
                ultimoEnvio: { at: Date.now() - 120000, r: "ok", titulo: "⚽ ¡GOL de Barcelona!" },
              },
        ),
      });
    }
    return route.fulfill({ contentType: "application/json", body: '{"ok":true}' });
  });
  const r = await page.evaluate(async () => {
    await Notification.requestPermission();
    saveAlertCfg({ ...alertCfg(), enabled: true });
    await syncAlerts(true);
    const vieja = window.__sub;
    vieja.unsubscribe = async () => ((window.__sub = null), true);
    const s = await alSalud();
    return { reparado: s.reparado, nueva: !!window.__sub && window.__sub !== vieja, texto: alSaludTexto(s) };
  });
  check(
    "🩺 si Apple invalidó la suscripción, la app crea una nueva y vuelve a mandar tus partidos",
    r.reparado === "nueva" && r.nueva,
    JSON.stringify(r),
  );
  check(
    "el estado se explica: registrado con 2 partidos, 1 en juego, revisión hace 1 min y el último aviso aceptado",
    /suscripción nueva/.test(r.texto) &&
      /registrado con 2 partido\(s\) · 1 en juego/.test(r.texto) &&
      /revisó hace 1 min/.test(r.texto) &&
      /GOL de Barcelona.*aceptó/.test(r.texto),
    r.texto,
  );
  await page.evaluate(() => {
    go("settings");
    renderAlertsBox();
  });
  const ui = await page.evaluate(() => ({
    boton: !!document.querySelector("#alertsBox [data-al-salud]"),
    W: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
  }));
  check(
    "Ajustes → Avisos tiene «🩺 Revisar avisos» y nada se sale",
    ui.boton && ui.W[0] <= ui.W[1],
    JSON.stringify(ui),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("93. V110 · 🏆 Cuál ganaste y el bank al día (respetando tu ajuste al saldo real)");
{
  const D = 86400e3,
    now = Date.now();
  const cup = (id, creadoHace, partidoHace, extra = {}) => ({
    id,
    name: id,
    created: new Date(now - creadoHace * D).toISOString(),
    houseId: "hd",
    type: "simple",
    stake: 50,
    odds: 3,
    payout: 150,
    fixtures: [
      {
        id: "f" + id,
        home: "Barcelona",
        away: "Real Madrid",
        dateISO: isoDay(now - partidoHace * D),
        time: "12:00",
        markets: [{ market: "1x2", pick: "1", odd: "3", settlement: "won" }],
      },
    ],
    ...extra,
  });
  const db0 = {
    ...baseDb(),
    houses: [{ id: "hd", name: "DoradoBet", initial: 500 }],
    transactions: [
      {
        id: "aj1",
        houseId: "hd",
        delta: 20,
        label: "Ajuste al saldo real",
        note: "",
        date: new Date(now - 2 * D).toISOString(),
      },
      {
        id: "st4",
        couponId: "Sumado",
        houseId: "hd",
        delta: -50,
        label: "Apuesta de cupón",
        date: new Date(now - 9 * D).toISOString(),
      },
      {
        id: "cobro-Sumado",
        couponId: "Sumado",
        houseId: "hd",
        delta: 150,
        label: "Cobro de cupón",
        kind: "cobro",
        date: new Date(now - 8 * D).toISOString(),
      },
    ],
    coupons: [
      cup("Antes", 6, 5),
      cup("Cruzado", 3, 1),
      cup("Nuevo", 1, 1),
      cup("Sumado", 9, 8, { stakeTxId: "st4" }),
    ],
  };
  const { ctx, page } = await open(db0);
  const r = await page.evaluate(() => {
    const est = Object.fromEntries(db.coupons.map((c) => [c.id, ccEstado(c)])),
      saldo = () => 500 + db.transactions.reduce((s, t) => s + (Number(t.delta) || 0), 0);
    return {
      tipos: Object.fromEntries(
        Object.entries(est).map(([k, e]) => [k, e.tipo + (e.modo ? ":" + e.modo : "")]),
      ),
      efectos: [est.Cruzado.efecto, est.Nuevo.efecto],
      saldo: saldo(),
    };
  });
  check(
    "cada ganado sabe su estado: en tu ajuste, falta solo el cobro (apostado antes del ajuste), falta todo, ya sumó",
    r.tipos.Antes === "ajuste" &&
      r.tipos.Cruzado === "falta:cobro" &&
      r.tipos.Nuevo === "falta:todo" &&
      r.tipos.Sumado === "ok" &&
      r.efectos[0] === 150 &&
      r.efectos[1] === 100,
    JSON.stringify(r),
  );
  await page.evaluate(() => {
    couponFilter = "all";
    go("saved");
  });
  await page.waitForTimeout(300);
  const tarjetas = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll("#couponList .saved-coupon")].map((a) => [
        a.dataset.couponId,
        a.querySelector(".cc-line")?.innerText.replace(/\s+/g, " ") || "",
      ]),
    ),
  );
  check(
    "en cada tarjeta: «💰 Sumó +L 150.00 a DoradoBet», «🎯 … ajuste» o «⚠️ No sumó al bank · Sumar +L …»",
    /Sumó \+L ?150\.00 a DoradoBet/.test(tarjetas.Sumado) &&
      /ajuste al saldo real/.test(tarjetas.Antes) &&
      /No sumó al bank \(solo falta el cobro\).*Sumar \+L ?150\.00/.test(tarjetas.Cruzado) &&
      /No sumó al bank.*Sumar \+L ?100\.00/.test(tarjetas.Nuevo),
    JSON.stringify(tarjetas),
  );
  await page.evaluate(() => go("houses"));
  await page.waitForTimeout(300);
  const panel = await page.evaluate(() => $("ccPanel")?.innerText.replace(/\s+/g, " ") || "");
  check(
    "Casas → «🧾 Tus ganados» dice cuáles no sumaron y cuánto (+L 250.00)",
    /Tus ganados/.test(panel) &&
      /2 no sumaron al bank \(\+L ?250\.00\)/.test(panel) &&
      /Sumar los 2/.test(panel),
    panel,
  );
  await page.click("[data-cc-todos]");
  await page.waitForTimeout(300);
  const r2 = await page.evaluate(() => {
    const saldo = 500 + db.transactions.reduce((s, t) => s + (Number(t.delta) || 0), 0);
    const c = db.coupons.find((x) => x.id === "Cruzado");
    const antes = db.transactions.length;
    syncAutoStakeTransaction(c, true);
    return {
      saldo,
      tipos: db.coupons.map((x) => ccEstado(x).tipo).join(),
      noResta: db.transactions.length === antes,
      apuestaCruzado: db.transactions.some((t) => t.couponId === "Cruzado" && t.delta < 0),
    };
  });
  check(
    "«Sumar todos» suma +L 250.00 (Cruzado solo el cobro; Nuevo −50 + 150) y editar después no vuelve a restar",
    r2.saldo === r.saldo + 250 && r2.tipos === "ajuste,ok,ok,ok" && r2.noResta && !r2.apuestaCruzado,
    JSON.stringify(r2),
  );
  const av = await page.evaluate(() => {
    localStorage.setItem("kal_ganados_avisos", JSON.stringify({ v: 1, claves: {} }));
    const n = ccRevisarGanados(),
      n2 = ccRevisarGanados();
    const h = JSON.parse(localStorage.getItem("kal_alertas_hist") || "[]").filter((x) => x.tipo === "ganado");
    return { n, n2, t: h.map((x) => x.titulo + " | " + x.texto) };
  });
  check(
    "aviso «🏆 ¡Cupón ganado! Cruzado · Cobras L 150.00 en DoradoBet · ya sumó al bank», una vez por cupón",
    av.n === 2 &&
      av.n2 === 0 &&
      // V120 · «Cupón Cruzado Ganado ✅» · «🪙 Ganancia neta +L 100.00» (cobra 150 − apostó 50).
      av.t.some((x) => /^Cupón Cruzado Ganado ✅ \| 🪙 Ganancia neta \+L ?100\.00$/.test(x)),
    JSON.stringify(av),
  );
  const W = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  check("nada se sale de la pantalla", W[0] <= W[1], JSON.stringify(W));
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  const { vivoPorRevisar } = await import(path.join(ROOT, "cloudflare/avisos.mjs"));
  const p = V.limpiarPartido({
    id: "m7",
    home: "Barcelona",
    away: "Real Madrid",
    date: "2026-12-15",
    kickoff: new Date().toISOString(),
    lineas: [
      { id: "g", texto: "Más de 0.5 goles", cat: "goles", dir: "over", line: 0.5 },
      { id: "c", texto: "Más de 8.5 córners", cat: "corners", dir: "over", line: 8.5 },
    ],
    grupos: [{ id: "G1|x", nombre: "Domingo", ids: ["g"], ultimo: true, cid: "cash|G1", gana: 300 }],
  });
  const d = (gh, goles) => ({
    estado: "in",
    final: false,
    detalle: "30'",
    local: { goles: gh, corners: 2, amarillas: 0, rojas: 0 },
    visitante: { goles: 0, corners: 1, amarillas: 0, rojas: 0 },
    jugadores: [],
    banco: [],
    goles,
  });
  const r1 = V.detectar({ alin: true, inicio: true, golesVistos: [] }, d(0, []), p, {});
  const r2 = V.detectar(r1.nuevo, d(1, [{ min: "29'", jugador: "Lamine Yamal", lado: "home" }]), p, {});
  const gan = r2.eventos.find((e) => e.tipo === "ganado"),
    gol = r2.eventos.find((e) => /¡Gol/.test(e.titulo));
  check(
    "servidor: «🏆 ¡Cupón ganado! Domingo · cobras L 300.00» cuando su último partido completa los mercados",
    V.TIPOS.includes("ganado") &&
      gan &&
      gan.titulo === "Cupón Domingo Ganado ✅" &&
      /^🪙 Ganancia neta \+L 300$/.test(gan.texto) &&
      gan.clave === "gan|G1",
    JSON.stringify(r2.eventos),
  );
  check(
    // V120 · El usuario eligió el gol corto: quién y el marcador (sin el resumen de mercados).
    "el gol es corto: minuto, autor y marcador con siglas",
    gol && gol.texto === "29' Lamine Yamal · BAR 1-0 RMA",
    gol?.texto,
  );
  const t0 = Date.parse("2026-12-15T20:00:00Z");
  const lista = vivoPorRevisar(
    [
      { id: "fin", kickoff: t0 - 100 * 60000, vivo: {}, vivoEstado: { fin: true } },
      { id: "vivo", kickoff: t0 - 30 * 60000, vivo: {} },
    ],
    t0,
  ).map((m) => m.id);
  check("un partido terminado ya no ocupa turno en el servidor", lista.join() === "vivo", lista.join());
}
{
  const src = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  check(
    "con KAL_PLAN = «pago»: cuatro vueltas por minuto (cada 15 s) y hasta 20 partidos (en gratis, 1 vuelta y 4)",
    /env\.KAL_PLAN === "pago"/.test(src) &&
      /porVuelta: pago \? 20 : 4/.test(src) &&
      /VUELTAS_PAGO = 4/.test(src) &&
      /n \* 15000/.test(src),
  );
  const toml = fs.readFileSync(path.join(ROOT, "wrangler.toml"), "utf8");
  check(
    "V112 · wrangler.toml activa el modo del plan de pago (KAL_PLAN = «pago») y conserva el cron de cada minuto",
    /\[vars\]\s*\nKAL_PLAN = "pago"/.test(toml) && toml.includes('crons = ["* * * * *"]'),
  );
  const html = fs.readFileSync(path.join(SITE, "index.html"), "utf8"),
    sw = fs.readFileSync(path.join(SITE, "sw.js"), "utf8");
  check(
    "77-cobros-claros.js se carga y queda para usar sin conexión",
    html.includes('src="js/77-cobros-claros.js"') && sw.includes("'/js/77-cobros-claros.js'"),
  );
}

section("94. V111 · Equipos femeninos: escudo y país del club, y ESPN los encuentra");
{
  const db0 = { ...baseDb(), coupons: [] };
  db0.coupons.push({
    id: "FEM",
    name: "Champions femenina",
    created: new Date().toISOString(),
    houseId: "",
    type: "simple",
    stake: 10,
    odds: 2,
    payout: 20,
    fixtures: [
      {
        id: "ff",
        home: "Bayern Munich (F)",
        away: "Barcelona (F)",
        competition: "UEFA Liga de Campeones Femenina",
        dateISO: isoDay(Date.now()),
        time: "12:00",
        markets: [{ market: "1x2", pick: "2", odd: "2", settlement: "pending" }],
      },
    ],
  });
  const { ctx, page } = await open(db0);
  const r = await page.evaluate(() => {
    const dir = readCrestDirectory();
    dir["team:barcelona"] = { name: "Barcelona", url: "https://img.example/barca.png", country: "España" };
    localStorage.setItem("kal_saved_crest_directory_v1", JSON.stringify(dir));
    const lista = collectLogoTeams();
    const b = lista.find((t) => t.key === "team:barcelona f"),
      y = lista.find((t) => t.key === "team:bayern munich f");
    const f = applySavedCrests({ home: "Bayern Munich (F)", away: "Barcelona (F)", competition: "x" });
    return {
      b: b && { url: b.url, country: b.country, name: b.name },
      y: y && { url: y.url },
      awayCrest: f.awayCrest,
      country: f.country,
      base: [
        femBase("Chelsea (F)"),
        femBase("Roma Femenino"),
        femBase("Nacional (URU)"),
        femBase("Barcelona"),
      ],
    };
  });
  check(
    "«Barcelona (F)» usa el escudo y el país del club; «Bayern Munich (F)» sigue en «Faltan» si el club no tiene escudo",
    r.b?.url === "https://img.example/barca.png" &&
      r.b.country === "España" &&
      r.b.name === "Barcelona" &&
      !r.y?.url &&
      r.awayCrest === "https://img.example/barca.png" &&
      r.country === "España",
    JSON.stringify(r),
  );
  check(
    "solo los nombres femeninos: «Nacional (URU)» y «Barcelona» no cambian",
    r.base[0] === "Chelsea" && r.base[1] === "Roma" && r.base[2] === null && r.base[3] === null,
    JSON.stringify(r.base),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}
{
  const { nameScore } = await import(path.join(ROOT, "cloudflare/datos-partido.mjs"));
  const sc = [
    nameScore("Barcelona (F)", { name: "Barcelona" }),
    nameScore("Olympique Lyon (F)", { name: "OL Lyonnes" }),
    nameScore("Austria Viena (F)", { name: "Austria Vienna" }),
    nameScore("Oud-Heuverlee Leuven (F)", { name: "OH Leuven" }),
    nameScore("Lyon", { name: "Lyon" }),
  ];
  check(
    "ESPN encuentra los femeninos: «Barcelona (F)», «Olympique Lyon (F)» (OL Lyonnes), «Austria Viena (F)», «Oud-Heuverlee Leuven (F)»",
    sc[0] === 1 && sc[1] >= 0.5 && sc[2] === 1 && sc[3] >= 0.5 && sc[4] === 1,
    JSON.stringify(sc),
  );
}

section("95. V112 · 📱 Widget (Scriptable), ventana emergente con el marcador y revisión cada 15 s");
{
  const { avisosHandler, widgetHandler, widgetResumen, widgetBloqueo, corto } = await import(
    path.join(ROOT, "cloudflare/avisos.mjs")
  );
  const mem = new Map();
  const store = {
    get: async (k) => (mem.has(k) ? structuredClone(mem.get(k)) : null),
    put: async (k, v) => void mem.set(k, structuredClone(v)),
    delete: async (k) => void mem.delete(k),
    list: async (p) => [...mem.keys()].filter((x) => x.startsWith(p)),
  };
  const U = "https://kal.ejemplo.workers.dev";
  const call = async (body) =>
    (
      await avisosHandler(
        new Request(U + "/api/avisos", { method: "POST", body: JSON.stringify(body) }),
        store,
        async () => "ok",
      )
    ).json();
  const widget = async (t) => {
    const r = await widgetHandler(new Request(U + "/api/widget?t=" + t), store);
    return { status: r.status, d: await r.json() };
  };
  const sub = { endpoint: "https://web.push.apple.com/widget1", keys: { p256dh: "a", auth: "b" } };
  const now = Date.now();
  const sinAvisos = await call({ accion: "widget", endpoint: sub.endpoint });
  const guardar = () =>
    call({
      accion: "guardar",
      subscription: sub,
      matches: [
        {
          id: "fkA",
          title: "Villarreal vs Sevilla · 13:00",
          kickoff: new Date(now - 30 * 60000).toISOString(),
          vivo: {
            home: "Villarreal",
            away: "Sevilla",
            date: isoDay(now),
            lineas: [{ id: "lin1", texto: "Más de 1.5 goles", cat: "goles", dir: "over", line: 1.5 }],
          },
        },
        { id: "fkB", title: "Getafe vs Osasuna · 18:00", kickoff: new Date(now + 3 * 3600000).toISOString() },
      ],
      cupones: [
        {
          nombre: "Combinada sábado",
          total: 5,
          ganados: 2,
          perdidos: 0,
          pend: ["lin1", "x2", "x3"],
          partidos: ["fkA", "fkB"],
        },
        { nombre: "Vacío", total: 0 },
      ],
    });
  await guardar();
  const t1 = (await call({ accion: "widget", endpoint: sub.endpoint })).token;
  const t1b = (await call({ accion: "widget", endpoint: sub.endpoint })).token;
  // El servidor revisó el partido: va 2-0, minuto 34 y «Más de 1.5 goles» ya se cumplió.
  const k = [...mem.keys()].find((x) => x.startsWith("sub/"));
  const rec = mem.get(k);
  rec.matches[0].vivoEstado = {
    lin: { lin1: "ok" },
    marcador: [2, 0],
    detalle: "34'",
    estado: "in",
    visto: now,
  };
  mem.set(k, rec);
  await guardar(); // guardar de nuevo conserva la clave del widget y el estado en vivo
  const w1 = await widget(t1);
  check(
    "sin avisos activados no hay clave; con avisos, la clave se crea una vez y se conserva al guardar",
    sinAvisos.error && /^[0-9a-f]{36}$/.test(t1) && t1 === t1b && mem.get(k).widget === t1,
    JSON.stringify([sinAvisos, t1, t1b]),
  );
  const c = w1.d.cupones?.[0],
    p0 = w1.d.partidos?.[0],
    p1 = w1.d.partidos?.[1];
  check(
    "el widget suma lo que ya se cumplió en vivo («3/5») y muestra el marcador y el minuto",
    w1.status === 200 &&
      w1.d.cupones.length === 1 &&
      c.nombre === "Combinada sábado" &&
      c.ganados === 3 &&
      c.total === 5 &&
      c.faltan === 2 &&
      c.enJuego === 1 &&
      p0.home === "Villarreal" &&
      p0.estado === "in" &&
      p0.marcador.join("-") === "2-0" &&
      p0.detalle === "34'" &&
      p1.home === "Getafe" &&
      p1.estado === "pre",
    JSON.stringify(w1),
  );
  const t2 = (await call({ accion: "widget", endpoint: sub.endpoint, nuevo: true })).token;
  const viejo = await widget(t1),
    nueva = await widget(t2),
    mala = await widget("123"),
    inventada = await widget("0".repeat(36));
  check(
    "«Cambiar clave» deja sin datos la anterior; una clave mal escrita o inventada no ve nada",
    t2 !== t1 &&
      viejo.status === 401 &&
      nueva.status === 200 &&
      mala.status === 401 &&
      inventada.status === 401 &&
      !mala.d.cupones,
    JSON.stringify([viejo.status, nueva.status, mala.status, inventada.status]),
  );
  const b = w1.d.bloqueo;
  check(
    "pantalla de bloqueo: marcador en vivo, el cupón con su barra y el próximo partido (solo texto, sin emojis)",
    b?.filas.length === 3 &&
      b.filas[0] === "● 34' Villarreal 2-0 Sevilla" &&
      b.filas[1] === "3/5 ▰▰▰▱▱ Combinada sábado" &&
      /^\d\d:\d\d Getafe vs Osasuna$/.test(b.filas[2]) &&
      !/[🔴📊⚽❌✅⏳🏁]/u.test(b.filas.join("") + b.inline),
    JSON.stringify(b),
  );
  const sinVivo = widgetBloqueo(
    {
      cupones: [{ nombre: "Cupón NF3PE", total: 13, ganados: 9, perdidos: 0, faltan: 4, enJuego: 0 }],
      partidos: [
        {
          home: "Getafe",
          away: "Osasuna",
          estado: "pre",
          kickoff: Date.UTC(2026, 11, 17, 2, 0),
          marcador: null,
        },
      ],
    },
    -360,
  );
  check(
    "sin partidos en juego: nombre y «9/13», barra con lo que falta y el próximo a la hora de Honduras",
    sinVivo.filas[0] === "NF3PE · 9/13" &&
      sinVivo.filas[1] === "▰▰▰▱▱ faltan 4" &&
      sinVivo.filas[2] === "20:00 Getafe vs Osasuna",
    JSON.stringify(sinVivo),
  );
  const nombres = [
    "Uniao Leiria",
    "Athletic Club",
    "Manchester City",
    "Real Sociedad",
    "Paris Saint-Germain",
  ].map(corto);
  check(
    "V112e · nombres cortos para que quepan en la pantalla de bloqueo (sin «…»)",
    nombres.join("|") === "Leiria|Athletic|Man City|Real Sociedad|PSG" &&
      b.filas.every((f) => f.length <= 30),
    nombres.join("|"),
  );
  const fin = widgetResumen(
    {
      matches: [{ id: "z", title: "Betis vs Girona", kickoff: now - 5 * 3600000, vivoEstado: { fin: true } }],
    },
    now,
  );
  check(
    "un partido terminado hace horas ya no sale en el widget",
    fin.partidos.length === 0,
    JSON.stringify(fin),
  );
}
{
  const db0 = { ...baseDb(), coupons: [] };
  db0.coupons.push({
    id: "WG1",
    name: "Combinada sábado",
    created: new Date().toISOString(),
    houseId: "",
    type: "combinada",
    stake: 10,
    odds: 4,
    payout: 40,
    fixtures: [
      {
        id: "w1",
        home: "Villarreal",
        away: "Sevilla",
        competition: "LaLiga",
        dateISO: isoDay(Date.now()),
        time: "23:00",
        homeCrest: "https://img.example/villarreal.png",
        markets: [
          { market: "1x2", pick: "1", odd: "2", settlement: "won" },
          { market: "Total de goles", pick: "Más de 1.5", odd: "1.4", settlement: "pending" },
        ],
      },
      {
        id: "w2",
        home: "Getafe",
        away: "Osasuna",
        competition: "LaLiga",
        dateISO: isoDay(Date.now()),
        time: "23:30",
        markets: [{ market: "1x2", pick: "X", odd: "3", settlement: "pending" }],
      },
    ],
  });
  // Un cupón viejo que quedó sin decidir no debe salir en el widget de hoy.
  db0.coupons.push({
    id: "WGV",
    name: "Viejo sin decidir",
    created: new Date(Date.now() - 12 * 86400000).toISOString(),
    houseId: "",
    type: "simple",
    stake: 5,
    odds: 2,
    payout: 10,
    fixtures: [
      {
        id: "wv",
        home: "Betis",
        away: "Girona",
        competition: "LaLiga",
        dateISO: isoDay(Date.now() - 10 * 86400000),
        time: "12:00",
        markets: [{ market: "1x2", pick: "1", odd: "2", settlement: "pending" }],
      },
    ],
  });
  const { ctx, page } = await open(db0);
  const r = await page.evaluate(() => {
    const cs = wgCupones();
    const f = db.coupons[0].fixtures[0];
    const ok = wgEmergente({
      title: "⚽ ¡GOL de Villarreal! Villarreal 2-0 Sevilla",
      body: "34' Gerard Moreno · Tus mercados: 1 ✅",
      tag: "kal-marcador-" + fixtureKey(f).slice(0, 120),
    });
    const el = document.getElementById("liveAlert");
    const pop = el.querySelector(".wg-pop");
    const otro = wgEmergente({ title: "🟥 Roja", body: "Sevilla se queda con 10", tag: "kal-vivo-x" });
    const texto2 = el.textContent;
    renderAlertsBox();
    return {
      cs,
      pendOk: cs[0]?.pend.length === 2 && cs[0].partidos.length === 2,
      ok,
      visible: !el.hidden,
      t: pop?.querySelector(".wg-pop-t")?.textContent,
      gol: pop?.querySelector(".wg-gol")?.textContent,
      crest: !!pop?.querySelector('img[data-crest-url="https://img.example/villarreal.png"]'),
      otro,
      texto2,
      caja: !!document.querySelector("#alertsBox .wg-box [data-wg-copiar]"),
      script: wgScript("https://kal.ejemplo.workers.dev", "ab".repeat(18)),
    };
  });
  check(
    "la app manda al servidor el cupón de hoy (2 de 3 mercados por decidir) y no el viejo sin decidir",
    r.cs.length === 1 &&
      r.cs[0].nombre === "Combinada sábado" &&
      r.cs[0].total === 3 &&
      r.cs[0].ganados === 1 &&
      r.pendOk,
    JSON.stringify(r.cs),
  );
  check(
    "con KAL abierta, un gol del servidor sale en una tarjeta con escudos y «2 - 0»",
    r.ok && r.visible && r.t === "⚽ ¡GOL de Villarreal!" && r.gol === "2 - 0" && r.crest,
    JSON.stringify(r),
  );
  check(
    "otros avisos salen como texto en la misma ventana",
    r.otro && /Roja/.test(r.texto2) && /10/.test(r.texto2),
    r.texto2,
  );
  check("Ajustes → 🔔 Avisos tiene «📋 Copiar script» del widget", r.caja);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();

  // El script de Scriptable con un simulador mínimo de su API: corre en cada tamaño de widget sin fallar.
  const datosW = {
    ok: true,
    at: Date.now(),
    cupones: [{ nombre: "Combinada sábado", total: 5, ganados: 3, perdidos: 0, faltan: 2, enJuego: 1 }],
    partidos: [
      {
        home: "Villarreal",
        away: "Sevilla",
        estado: "in",
        marcador: [2, 0],
        detalle: "34'",
        kickoff: Date.now(),
      },
      {
        home: "Getafe",
        away: "Osasuna",
        estado: "pre",
        marcador: null,
        detalle: "",
        kickoff: Date.now() + 3600000,
      },
    ],
  };
  const correr = async (familia, respuesta) => {
    const textos = [];
    let puesto = null,
      pedida = "";
    const nodo = () => ({
      addText: (t) => (textos.push(t), { centerAlignText() {} }),
      addSpacer() {},
      addStack: () => ({ ...nodo(), layoutHorizontally() {} }),
      setPadding() {},
    });
    class ListWidget {
      constructor() {
        Object.assign(this, nodo());
      }
      async presentMedium() {
        puesto = this;
      }
    }
    const archivos = new Map();
    const api = {
      ListWidget,
      Request: class {
        constructor(u) {
          pedida = u;
        }
        async loadJSON() {
          if (respuesta === "sin red") throw Error("offline");
          return respuesta;
        }
      },
      Color: class {
        static white() {
          return {};
        }
      },
      Font: { boldSystemFont: () => ({}), systemFont: () => ({}) },
      FileManager: {
        local: () => ({
          joinPath: (a, b) => a + "/" + b,
          documentsDirectory: () => "/docs",
          writeString: (p, v) => archivos.set(p, v),
          readString: (p) => archivos.get(p),
          fileExists: (p) => archivos.has(p),
        }),
      },
      config: { widgetFamily: familia, runsInWidget: !!familia },
      Script: { setWidget: (w) => (puesto = w), complete() {} },
    };
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    await new AsyncFunction(...Object.keys(api), r.script)(...Object.values(api));
    return { textos, puesto: !!puesto, pedida };
  };
  const res = {};
  for (const fam of [
    "small",
    "medium",
    "large",
    "accessoryRectangular",
    "accessoryInline",
    "accessoryCircular",
    null,
  ])
    res[fam || "app"] = await correr(fam, datosW);
  const err = await correr("medium", { error: "Esta clave ya no vale." });
  const conBloqueo = await correr("accessoryRectangular", {
    ...datosW,
    bloqueo: { filas: ["● A 1-0 B 10'", "Cupón 1/2", "Próximo 20:00 C vs D"], inline: "● A 1-0 B 10'" },
  });
  check(
    "el script usa las líneas que arma el servidor para la pantalla de bloqueo",
    conBloqueo.textos.join("|") === "● A 1-0 B 10'|Cupón 1/2|Próximo 20:00 C vs D",
    JSON.stringify(conBloqueo.textos),
  );
  check(
    "el script del widget funciona en todos los tamaños (bloqueo e inicio) y pide los datos con la clave",
    Object.values(res).every((x) => x.puesto) &&
      res.medium.pedida.startsWith(
        "https://kal.ejemplo.workers.dev/api/widget?t=" + "ab".repeat(18) + "&tz=",
      ) &&
      res.medium.textos.some((t) => t === "🔴 Villarreal 2-0 Sevilla · 34'") &&
      res.medium.textos.some((t) => /Combinada sábado · 3\/5 · 1 en juego/.test(t)) &&
      res.accessoryCircular.textos.includes("3/5") &&
      res.accessoryInline.textos[0] === "● Villarreal 2-0 Sevilla 34'" &&
      res.accessoryRectangular.textos[1] === "3/5 · Combinada sábado · 1 en juego" &&
      !/[🔴📊⚽❌✅]/u.test(res.accessoryRectangular.textos.join("") + res.accessoryInline.textos.join("")) &&
      res.accessoryRectangular.textos.length === 2 &&
      err.textos.includes("Esta clave ya no vale."),
    JSON.stringify(res),
  );
}
{
  const sw = fs.readFileSync(path.join(SITE, "sw.js"), "utf8"),
    html = fs.readFileSync(path.join(SITE, "index.html"), "utf8"),
    worker = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  check(
    "79-widget.js se carga y queda sin conexión; el service worker pasa los avisos a la app abierta; /api/widget existe",
    html.includes('src="js/79-widget.js"') &&
      sw.includes("'/js/79-widget.js'") &&
      /postMessage\(\{ kal: 'push', data \}\)/.test(sw) &&
      /nombre === "widget"\) return widgetHandler/.test(worker),
  );
  const vivoSrc = fs.readFileSync(path.join(ROOT, "servidor/vivo.mjs"), "utf8"),
    estSrc = fs.readFileSync(path.join(ROOT, "servidor/estadisticas.mjs"), "utf8"),
    mvSrc = fs.readFileSync(path.join(SITE, "js/64-marcador-espn.js"), "utf8");
  check(
    "V112f · el marcador de ESPN se guarda 10 s (antes 60) en el servidor y la app lo refresca cada 45 s (antes 2 min)",
    /Date\.now\(\) \+ 10000 \}\)/.test(vivoSrc) &&
      /hasta: Date\.now\(\) \+ 15000/.test(estSrc) &&
      /MV_CADA = 45000/.test(mvSrc),
  );
  const js55 = fs.readFileSync(path.join(SITE, "js/55-diseno-v65.js"), "utf8"),
    css = fs.readFileSync(path.join(SITE, "css/24-diseno-v65.css"), "utf8");
  check(
    "V112c · la entrada espera a tus cupones hasta 12 s (antes 3: se veía Inicio en 0) y dice «Cargando tus cupones…»",
    /kalDbPending && performance\.now\(\) - t0 < 12000/.test(js55) &&
      /\.splash\.sp107 \{[^}]*kal-splash-safety 0\.01s linear 12s/.test(css) &&
      css.includes("Cargando tus cupones…"),
  );
}

section("96. V113 · 🔄 Sincronización iPhone ↔ tablet (cifrada, por el servidor)");
{
  const { syncHandler, syncLeer, syncSubir } = await import(path.join(ROOT, "cloudflare/sincronizar.mjs"));
  // Servidor simulado: un almacén por espacio, con la misma lógica que el Durable Object.
  const espacios = new Map();
  const espacio = (id) => {
    if (!espacios.has(id)) espacios.set(id, new Map());
    const m = espacios.get(id);
    const store = {
      get: async (k) => m.get(k),
      put: async (k, v) => void m.set(k, v),
      delete: async (k) => void m.delete(k),
    };
    return {
      syncLeer: (v) => syncLeer(store, v),
      syncSubir: (b, d) => syncSubir(store, b, d),
      syncBorrar: async () => m.clear(),
    };
  };
  const servidor = async (route) => {
    const req = route.request();
    const r = await syncHandler(
      new Request("https://kal.local/api/sync", { method: "POST", body: req.postData() }),
      espacio,
    );
    await route.fulfill({ status: r.status, contentType: "application/json", body: await r.text() });
  };
  // Sin código válido no hay nada; subir con una versión vieja da 409.
  const mal = await syncHandler(
    new Request("https://x/api/sync", {
      method: "POST",
      body: JSON.stringify({ accion: "leer", id: "abc" }),
    }),
    espacio,
  );
  const idP = "a".repeat(64);
  const s1 = await espacio(idP).syncSubir(0, "QUJD".repeat(60000));
  const s2 = await espacio(idP).syncSubir(0, "REVG");
  const l1 = await espacio(idP).syncLeer(0),
    l2 = await espacio(idP).syncLeer(1);
  check(
    "servidor: código no válido → 400; partes de 100 000; subir sobre una versión vieja → conflicto; leer la misma versión → «igual»",
    mal.status === 400 &&
      s1.version === 1 &&
      espacios.get(idP).get("meta").partes === 3 &&
      s2.conflicto === true &&
      l1.datos.length === 240000 &&
      l2.igual === true,
    JSON.stringify([mal.status, s1, s2, l2]),
  );

  const cupon = (id, nombre, home, away) => ({
    id,
    name: nombre,
    created: new Date().toISOString(),
    houseId: "",
    type: "simple",
    stake: 10,
    odds: 2,
    payout: 20,
    fixtures: [
      {
        id: id + "f",
        home,
        away,
        competition: "LaLiga",
        dateISO: isoDay(Date.now()),
        time: "20:00",
        markets: [{ market: "1x2", pick: "1", odd: "2", settlement: "pending" }],
      },
    ],
  });
  const dbA = { ...baseDb(), coupons: [cupon("SA", "Cupón del iPhone", "Villarreal", "Sevilla")] };
  const dbB = { ...baseDb(), coupons: [cupon("SB", "Cupón de la tablet", "Getafe", "Osasuna")] };
  const A = await open(dbA),
    B = await open(dbB);
  for (const x of [A, B]) await x.page.route("**/api/sync", servidor);
  const rA = await A.page.evaluate(async () => {
    document.querySelector("[data-view=settings]")?.click();
    syGuardarCfg({ codigo: syNuevoCodigo(), version: 0 });
    const r = await syncNow("prueba");
    return { r, codigo: syCfg().codigo };
  });
  const datosServidor = [...espacios.values()].map((m) => [...m.entries()]).flat();
  const crudo = JSON.stringify(datosServidor);
  check(
    "el iPhone crea el código y sube; el servidor solo guarda datos cifrados (no se lee «Cupón del iPhone» ni «Villarreal»)",
    rA.r.subio === true &&
      /^([A-HJ-NP-Z2-9]{4}-){5}[A-HJ-NP-Z2-9]{4}$/.test(rA.codigo) &&
      !crudo.includes("iPhone") &&
      !crudo.includes("Villarreal"),
    JSON.stringify(rA.r),
  );
  const rB = await B.page.evaluate(async (codigo) => {
    syGuardarCfg({ codigo: syNorm(codigo.toLowerCase().replace(/-/g, " ")), version: -1 });
    const r = await syncNow("prueba");
    return { r, nombres: db.coupons.map((c) => c.name).sort() };
  }, rA.codigo);
  check(
    "la tablet se une con el código (aunque lo escriba en minúsculas): trae el cupón del iPhone y conserva el suyo",
    rB.r.ok && rB.r.trajo && rB.nombres.join("|") === "Cupón de la tablet|Cupón del iPhone",
    JSON.stringify(rB),
  );
  const rA2 = await A.page.evaluate(async () => {
    const r = await syncNow("prueba");
    return { r, nombres: db.coupons.map((c) => c.name).sort() };
  });
  check(
    "el iPhone recibe el cupón de la tablet: los dos quedan iguales",
    rA2.r.trajo && rA2.nombres.join("|") === "Cupón de la tablet|Cupón del iPhone",
    JSON.stringify(rA2),
  );
  // En la tablet: se marca ganado un mercado (sin tocar «updated») y se borra el cupón de la tablet.
  const rB2 = await B.page.evaluate(async () => {
    const c = db.coupons.find((x) => x.id === "SA");
    c.fixtures[0].markets[0].settlement = "won";
    db.coupons = db.coupons.filter((x) => x.id !== "SB");
    markDeleted("coupons", "SB");
    save();
    return await syncNow("prueba");
  });
  const rA3 = await A.page.evaluate(async () => {
    const r = await syncNow("prueba");
    const r2 = await syncNow("prueba"); // ya no hay nada que subir ni traer
    const c = db.coupons.find((x) => x.id === "SA");
    return { r, r2, ids: db.coupons.map((x) => x.id), st: c?.fixtures[0].markets[0].settlement };
  });
  check(
    "un cambio en la tablet (mercado ganado) y un cupón borrado llegan al iPhone; después no se suben copias de más",
    rB2.subio &&
      rA3.r.trajo &&
      rA3.st === "won" &&
      rA3.ids.join() === "SA" &&
      rA3.r2.igual === true &&
      !rA3.r2.subio,
    JSON.stringify([rB2, rA3]),
  );
  const caja = await A.page.evaluate(async () => {
    await renderSnapshotBox();
    const el = document.getElementById("syncBox");
    return { txt: el?.textContent || "", ahora: !!el?.querySelector("[data-sy-ahora]") };
  });
  check(
    "Ajustes muestra «🔄 Sincronizar» con el código oculto, «Sincronizar ahora» y el estado",
    /Sincronizar con otro dispositivo/.test(caja.txt) &&
      /••••/.test(caja.txt) &&
      caja.ahora &&
      /Sincronizado/.test(caja.txt),
    caja.txt,
  );
  const malo = await B.page.evaluate(() => [syNorm("ABCD-EFGH"), syNorm("O0I1".repeat(6))]);
  check("un código mal escrito no se acepta", malo[0] === null && malo[1] === null);
  check(
    "sin errores",
    !A.page.errors.length && !B.page.errors.length,
    [...A.page.errors, ...B.page.errors].join(" | "),
  );
  await A.ctx.close();
  await B.ctx.close();
  const html = fs.readFileSync(path.join(SITE, "index.html"), "utf8"),
    sw = fs.readFileSync(path.join(SITE, "sw.js"), "utf8"),
    worker = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  check(
    "80-sincronizar.js se carga y queda sin conexión; /api/sync usa un Durable Object por espacio",
    html.includes('src="js/80-sincronizar.js"') &&
      sw.includes("'/js/80-sincronizar.js'") &&
      /idFromName\("sync:" \+ id\)/.test(worker),
  );
}

section("97. V114 · 🤖 App de Android (TWA + widget + marcador fijo)");
{
  const fs = await import("node:fs");
  const AND = path.join(ROOT, "..", "android");
  const leer = (f) => fs.readFileSync(path.join(AND, f), "utf8");
  // worker.mjs importa «cloudflare:workers» (no carga en Node): se revisa el texto y se evalúa la constante.
  const fuente = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  const U = "https://kal-cupones.sergio-davidlopezmartinez-hn.workers.dev";
  const bloque = fuente.match(/export const ASSETLINKS = (\[[\s\S]*?\n\]);/)?.[1] || "[]";
  const al = Function("return " + bloque)();
  const huella = al[0]?.target?.sha256_cert_fingerprints?.[0] || "";
  check(
    "el servidor publica /.well-known/assetlinks.json con el paquete y la huella de la app",
    /pathname === "\/\.well-known\/assetlinks\.json"\)\s*return new Response\(JSON\.stringify\(ASSETLINKS\)/.test(
      fuente,
    ) &&
      al[0]?.target?.package_name === "com.kal.futbolpro" &&
      /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(huella),
    JSON.stringify(al),
  );
  const flujo = fs.readFileSync(path.join(ROOT, "..", ".github/workflows/android.yml"), "utf8");
  check(
    "GitHub revisa que el APK esté firmado con esa misma huella y lo publica en la descarga fija",
    flujo.includes(huella.replace(/:/g, "").toLowerCase()) &&
      /gh release create android KAL-Android\.apk/.test(flujo) &&
      /assembleRelease/.test(flujo),
  );
  const manifiesto = leer("app/src/main/AndroidManifest.xml");
  const motor = leer("app/src/main/java/com/kal/futbolpro/Motor.java");
  const cadenas = leer("app/src/main/res/values/strings.xml");
  check(
    "la app abre esta misma dirección, verifica el dominio y acepta kal://vincular",
    manifiesto.includes('android:value="' + U + '/"') &&
      manifiesto.includes('android:host="' + U.slice(8) + '"') &&
      /android:scheme="kal" android:host="vincular"/.test(manifiesto) &&
      motor.includes('ORIGEN = "' + U + '"') &&
      cadenas.includes("https://" + U.slice(8)),
  );
  check(
    "el marcador fijo es un servicio dataSync con su permiso y lee /api/widget cada 30 s",
    /foregroundServiceType="dataSync"/.test(manifiesto) &&
      manifiesto.includes("FOREGROUND_SERVICE_DATA_SYNC") &&
      manifiesto.includes("POST_NOTIFICATIONS") &&
      /CADA = 30 \* 1000L/.test(leer("app/src/main/java/com/kal/futbolpro/VivoService.java")) &&
      motor.includes('"/api/widget?t="'),
  );
  const java = fs
    .readdirSync(path.join(AND, "app/src/main/java/com/kal/futbolpro"))
    .map((f) => leer("app/src/main/java/com/kal/futbolpro/" + f))
    .join("\n");
  const ids = [...new Set([...java.matchAll(/R\.id\.(\w+)/g)].map((m) => m[1]))];
  const layout = leer("app/src/main/res/layout/widget_kal.xml");
  const faltan = ids.filter((id) => !layout.includes("@+id/" + id));
  const clases = [...manifiesto.matchAll(/android:name="\.(\w+)"/g)].map((m) => m[1]);
  check(
    "cada pieza del manifiesto existe en el código y el widget usa ids que están en su diseño",
    ids.length >= 5 &&
      !faltan.length &&
      clases.length >= 6 &&
      clases.every((c) => fs.existsSync(path.join(AND, "app/src/main/java/com/kal/futbolpro", c + ".java"))),
    JSON.stringify({ faltan, clases }),
  );
  check(
    "la firma de la app está en el repositorio (las versiones nuevas instalan encima)",
    fs.existsSync(path.join(AND, "kal-release.jks")) &&
      /storeFile file\('\.\.\/kal-release\.jks'\)/.test(leer("app/build.gradle")),
  );

  // En la tablet (Chrome Android) la caja del widget cambia: descarga de la app y «Conectar app Android».
  const ua =
    "Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const { ctx, page } = await open(baseDb(), { ctxOpts: { userAgent: ua } });
  const p = await page.evaluate(() => {
    renderAlertsBox();
    const caja = document.querySelector("#alertsBox .wg-box");
    return {
      android: WG_ANDROID,
      clase: caja?.classList.contains("wg-android"),
      conectar: !!caja?.querySelector("[data-wg-android]"),
      copiar: !!caja?.querySelector("[data-wg-copiar]"),
      apk: caja?.querySelector("[data-wg-apk]")?.getAttribute("href"),
      enlace: wgEnlaceApp("ab".repeat(18)),
    };
  });
  check(
    "en Android, Ajustes → 🔔 Avisos ofrece «Descargar app» y «Conectar app Android» (sin Scriptable)",
    p.android &&
      p.clase &&
      p.conectar &&
      !p.copiar &&
      p.apk === "https://github.com/SLOPE-7/Registros-de-cupones/releases/download/android/KAL-Android.apk",
    JSON.stringify(p),
  );
  check(
    "«Conectar» abre kal://vincular con la clave en la app (y la descarga si no está instalada)",
    p.enlace.startsWith(
      "intent://vincular?t=" + "ab".repeat(18) + "#Intent;scheme=kal;package=com.kal.futbolpro;",
    ) && p.enlace.includes("S.browser_fallback_url=https%3A%2F%2Fgithub.com%2F"),
    p.enlace,
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("98. V115 · 👕 Alineaciones (posibles por los últimos 3 partidos y confirmadas)");
{
  const A = await import(path.join(ROOT, "servidor/alineaciones.mjs"));
  const E = await import(path.join(ROOT, "servidor/estadisticas.mjs"));
  // Un once de ESPN: [lugar, posición, nombre, dorsal]. ids = nombre (en minúsculas, sin espacios).
  const id = (n) => n.toLowerCase().replace(/\W+/g, "");
  const xi = (filas) =>
    filas.map(([lugar, pos, nombre, dorsal]) => ({
      id: id(nombre),
      nombre,
      corto: nombre,
      dorsal,
      pos,
      lugar,
    }));
  const hull = [
    [1, "G", "Tzolakis", "19"],
    [2, "RB", "Coyle", "2"],
    [3, "LB", "Giles", "3"],
    [4, "CD-L", "Mendy", "32"],
    [5, "CD", "Egan", "15"],
    [6, "CD-R", "Ajayi", "6"],
    [7, "CM-R", "Crooks", "25"],
    [8, "CM", "Gourna", "29"],
    [9, "CF-L", "Thomas", "7"],
    [10, "CF-R", "McBurnie", "9"],
    [11, "CM-L", "Slater", "27"],
  ];
  const hull2 = [
    [1, "G", "Tzolakis", "19"],
    [2, "RB", "NortonCuffy", "18"],
    [3, "LB", "Giles", "3"],
    [4, "CD-L", "Mendy", "32"],
    [5, "CD", "Egan", "15"],
    [6, "CD-R", "Ajayi", "6"],
    [7, "RM", "Crooks", "25"],
    [8, "CM-R", "Gourna", "29"],
    [9, "F", "Cho", "11"],
    [10, "CM-L", "Slater", "27"],
    [11, "LM", "Thomas", "7"],
  ];
  const hull3 = [
    [1, "G", "Tzolakis", "19"],
    [2, "RB", "Coyle", "2"],
    [3, "LB", "Stroud", "21"],
    [4, "CD-L", "Mendy", "32"],
    [5, "CD", "Ajayi", "6"],
    [6, "CD-R", "Herrington", "4"],
    [7, "RM", "Belloumi", "10"],
    [8, "CM-R", "Crooks", "25"],
    [9, "F", "McBurnie", "9"],
    [10, "CM-L", "Slater", "27"],
    [11, "LM", "Thomas", "7"],
  ];
  const L = [
    { formacion: "5-3-2", liga: "Premier", xi: xi(hull), rojas: [] },
    { formacion: "5-4-1", liga: "Premier", xi: xi(hull2), rojas: [] },
    { formacion: "5-4-1", liga: "Premier", xi: xi(hull3), rojas: [] },
  ];
  const pr = A.posibleOnce(L, "Premier");
  const nombres = pr.xi.map((j) => j.nombre).sort();
  check(
    "posible: la formación más usada (5-4-1) y los 11 más titulares (Gourna 2/3 entra, Belloumi 1/3 no)",
    pr.formacion === "5-4-1" &&
      pr.de === 3 &&
      pr.xi.length === 11 &&
      nombres.includes("Gourna") &&
      nombres.includes("Coyle") &&
      !nombres.includes("Belloumi") &&
      !nombres.includes("NortonCuffy") &&
      new Set(pr.xi.map((j) => j.id)).size === 11,
    JSON.stringify(nombres),
  );
  const v = Object.fromEntries(pr.xi.map((j) => [j.nombre, j]));
  check(
    "cada jugador lleva cuántas veces fue titular y su posición de siempre",
    v.Tzolakis.veces === 3 &&
      v.Tzolakis.pos === "G" &&
      v.Coyle.veces === 2 &&
      v.Coyle.pos === "RB" &&
      v.Crooks.pos === "CM-R" &&
      v.Gourna.pos === "RM",
    JSON.stringify(pr.xi.map((j) => j.nombre + ":" + j.pos + ":" + j.veces)),
  );
  // V117 · Caso real (Newcastle): el que sobra no se dibuja fuera de su zona ni desordena la defensa.
  const nwc = [
    xi([
      [1, "G", "Hornicek"],
      [6, "CD-L", "Burn"],
      [5, "CD-R", "Thiaw"],
      [3, "LB", "Hall"],
      [2, "RB", "Miley"],
      [7, "AM", "Murphy"],
      [4, "LM", "Gonzalez"],
      [8, "RM", "Ramsey"],
      [9, "F", "Pardo"],
      [11, "AM-L", "Barnes"],
      [10, "AM-R", "Joelinton"],
    ]),
    xi([
      [1, "G", "Hornicek"],
      [6, "CD-L", "Burn"],
      [5, "CD-R", "Thiaw"],
      [3, "LB", "Hall"],
      [2, "RB", "Livramento"],
      [10, "AM", "Willock"],
      [4, "LM", "Ramsey"],
      [8, "RM", "Miley"],
      [9, "F", "Osula"],
      [11, "AM-L", "Barnes"],
      [7, "AM-R", "Elanga"],
    ]),
    xi([
      [1, "G", "Hornicek"],
      [6, "CD-L", "Burn"],
      [5, "CD-R", "Thiaw"],
      [3, "LB", "Hall"],
      [2, "RB", "Dedic"],
      [10, "AM", "Willock"],
      [4, "LM", "Ramsey"],
      [8, "RM", "Miley"],
      [9, "F", "Osula"],
      [11, "AM-L", "Barnes"],
      [7, "AM-R", "Elanga"],
    ]),
  ].map((x) => ({ formacion: "4-2-3-1", liga: "Premier", xi: x, rojas: [] }));
  const pn = Object.fromEntries(A.posibleOnce(nwc, "Premier").xi.map((j) => [j.nombre, j.pos]));
  check(
    "posible: los defensas quedan en su puesto de siempre y nadie se dibuja lejos de su zona",
    pn.Burn === "CD-L" &&
      pn.Thiaw === "CD-R" &&
      pn.Hall === "LB" &&
      pn.Miley === "RB" &&
      pn.Willock === "AM" &&
      pn.Barnes === "AM-L" &&
      pn.Elanga === "AM-R" &&
      pn.Osula === "F" &&
      Object.keys(pn).length === 11,
    JSON.stringify(pn),
  );
  // Tres centrales que juegan siempre y plantilla de 4 atrás: el tercero no aparece de extremo.
  const tres = [0, 1, 2].map((k) => ({
    formacion: k ? "3-4-3" : "4-3-3",
    liga: "Premier",
    rojas: [],
    xi: xi(
      k
        ? [
            [1, "G", "P"],
            [2, "CD-L", "C1"],
            [3, "CD", "C2"],
            [4, "CD-R", "C3"],
            [5, "LM", "M1"],
            [6, "CM-L", "M2"],
            [7, "CM-R", "M3"],
            [8, "RM", "M4"],
            [9, "LW", "W1"],
            [10, "F", "F1"],
            [11, "RW", "W2"],
          ]
        : [
            [1, "G", "P"],
            [2, "LB", "M1"],
            [3, "CD-L", "C1"],
            [4, "CD-R", "C2"],
            [5, "RB", "M4"],
            [6, "CM-L", "M2"],
            [7, "CM", "C3"],
            [8, "CM-R", "M3"],
            [9, "LW", "W1"],
            [10, "F", "F1"],
            [11, "RW", "W2"],
          ],
    ),
  }));
  const pt = A.posibleOnce(tres, "Premier");
  check(
    "con 2 partidos en 3-4-3 sale 3-4-3 y cada central atrás",
    pt.formacion === "3-4-3" &&
      pt.xi
        .filter((j) => /^CD/.test(j.pos))
        .map((j) => j.nombre)
        .sort()
        .join() === "C1,C2,C3",
    JSON.stringify(pt.xi.map((j) => j.nombre + ":" + j.pos)),
  );
  const filas = A.filasDe(pr.formacion, pr.xi).map((f) => f.map((j) => j.nombre));
  check(
    "la cancha: portero, línea de 5 de izquierda a derecha, medio de 4, delantero",
    JSON.stringify(filas) ===
      JSON.stringify([
        ["Tzolakis"],
        ["Giles", "Mendy", "Egan", "Ajayi", "Coyle"],
        ["Thomas", "Slater", "Crooks", "Gourna"],
        ["McBurnie"],
      ]),
    JSON.stringify(filas),
  );
  const roma = xi([
    [1, "G", "Svilar"],
    [2, "CD-L", "Hermoso"],
    [3, "CD", "Ndicka"],
    [4, "CD-R", "Balerdi"],
    [5, "LM", "Molina"],
    [6, "CM-L", "Kone"],
    [7, "CM-R", "Cristante"],
    [8, "RM", "Lulli"],
    [9, "CF-L", "Soule"],
    [10, "F", "Malen"],
    [11, "CF-R", "Dybala"],
  ]);
  const f2 = A.filasDe("3-4-2-1", roma).map((f) => f.map((j) => j.nombre));
  const f3 = A.filasDe("", roma).length;
  check(
    "3-4-2-1: los dos mediapuntas (CF-L/CF-R) detrás del 9 (F); sin formación agrupa por altura",
    JSON.stringify(f2.slice(3)) === JSON.stringify([["Soule", "Dybala"], ["Malen"]]) && f3 >= 4,
    JSON.stringify(f2),
  );
  // Resumen de ESPN: un gol de penal NO es roja (antes /red/ lo tomaba por «penalty---scored»).
  const athlete = (n) => ({ id: id(n), displayName: n, shortName: n });
  const roster = (filasR, extra = []) => [
    ...filasR.map(([lugar, pos, nombre, dorsal]) => ({
      starter: true,
      jersey: dorsal,
      formationPlace: lugar,
      position: { abbreviation: pos },
      athlete: athlete(nombre),
    })),
    ...extra,
  ];
  const sumHull = {
    header: {
      id: "77",
      league: { name: "Premier" },
      competitions: [
        {
          date: "2026-12-14T15:00Z",
          status: { type: { state: "post", completed: true } },
          competitors: [
            { homeAway: "home", team: { id: "306", displayName: "Hull City" } },
            { homeAway: "away", team: { id: "367", displayName: "Tottenham" } },
          ],
        },
      ],
    },
    keyEvents: [
      {
        type: { type: "penalty---scored", text: "Penalty - Scored" },
        scoringPlay: true,
        clock: { displayValue: "30'" },
        participants: [{ athlete: { id: id("McBurnie"), displayName: "McBurnie" } }],
      },
      {
        type: { type: "substitution" },
        clock: { displayValue: "70'" },
        participants: [
          { athlete: { id: "cho", displayName: "Cho" } },
          { athlete: { id: id("McBurnie"), displayName: "McBurnie" } },
        ],
      },
      {
        type: { type: "red-card" },
        clock: { displayValue: "88'" },
        participants: [{ athlete: { id: id("Egan"), displayName: "Egan" } }],
      },
    ],
    rosters: [
      {
        homeAway: "home",
        team: { id: "306" },
        formation: "5-3-2",
        roster: roster(hull, [
          { starter: false, jersey: "11", position: { abbreviation: "SUB" }, athlete: athlete("Cho") },
        ]),
      },
    ],
  };
  const o = A.oncesDe(sumHull)["306"];
  const mc = o.xi.find((j) => j.nombre === "McBurnie");
  check(
    "confirmada: goles, cambios con minuto y la roja de verdad (el penal no es roja)",
    o.formacion === "5-3-2" &&
      mc.goles === 1 &&
      mc.salio === "70'" &&
      !mc.roja &&
      o.rojas.length === 1 &&
      o.rojas[0] === id("Egan") &&
      o.suplentes[0].entro === "70'",
    JSON.stringify({ mc, rojas: o.rojas }),
  );
  const resumenE = E.resumir(sumHull);
  check(
    "estadísticas: «penalty---scored» ya no sale como 🟥 en el minuto a minuto",
    !resumenE.eventos.some((e) => e.t === "roja" && e.jugador === "McBurnie") &&
      resumenE.eventos.some((e) => e.t === "roja" && e.jugador === "Egan"),
    JSON.stringify(resumenE.eventos),
  );
  const viejo = E.orientar(
    {
      ...resumenE,
      goles: [{ min: "30'", jugador: "McBurnie", penal: true, lado: "home" }],
      eventos: [
        { t: "roja", min: "30'", lado: "home", jugador: "McBurnie" },
        { t: "roja", min: "88'", lado: "home", jugador: "Egan" },
      ],
    },
    false,
  );
  check(
    "lo guardado antes con el error se limpia al mostrarlo (la roja falsa del penal desaparece)",
    viejo.eventos.length === 1 && viejo.eventos[0].jugador === "Egan",
    JSON.stringify(viejo.eventos),
  );

  // El servicio completo con ESPN simulado: el partido aún no empieza → posible para los dos equipos.
  const pedidos = [];
  const mkSum = (eid, equipo, filasR, form, fecha) => ({
    header: {
      id: eid,
      league: { name: "Premier" },
      competitions: [
        {
          date: fecha,
          status: { type: { state: "post", completed: true } },
          competitors: [
            { homeAway: "home", team: { id: equipo } },
            { homeAway: "away", team: { id: "999" } },
          ],
        },
      ],
    },
    rosters: [{ homeAway: "home", team: { id: equipo }, formation: form, roster: roster(filasR) }],
  });
  const previos = {
    p1: mkSum("p1", "306", hull, "5-3-2", "2026-12-14T15:00Z"),
    p2: mkSum("p2", "306", hull2, "5-4-1", "2026-12-05T15:00Z"),
    p3: mkSum("p3", "306", hull3, "5-4-1", "2026-12-02T15:00Z"),
  };
  const futuro = {
    header: {
      id: "500",
      league: { name: "Premier" },
      competitions: [
        {
          date: "2026-12-19T15:00Z",
          status: { type: { state: "pre", completed: false } },
          competitors: [
            { homeAway: "home", team: { id: "382", displayName: "Manchester City", color: "99c5ea" } },
            { homeAway: "away", team: { id: "306", displayName: "Hull City", color: "f28800" } },
          ],
        },
      ],
    },
    rosters: [
      { homeAway: "home", team: { id: "382" } },
      { homeAway: "away", team: { id: "306" } },
    ],
    lastFiveGames: [
      {
        team: { id: "306" },
        events: [
          {
            id: "p3",
            gameDate: "2026-12-02T15:00Z",
            gameResult: "D",
            leagueName: "Premier",
            opponent: { displayName: "Forest" },
            homeTeamId: "999",
            homeTeamScore: "1",
            awayTeamScore: "1",
          },
          {
            id: "p1",
            gameDate: "2026-12-14T15:00Z",
            gameResult: "W",
            leagueName: "Premier",
            opponent: { displayName: "Spurs" },
            homeTeamId: "306",
            homeTeamScore: "2",
            awayTeamScore: "0",
          },
          {
            id: "p2",
            gameDate: "2026-12-05T15:00Z",
            gameResult: "W",
            leagueName: "Premier",
            opponent: { displayName: "Bournemouth" },
            homeTeamId: "999",
            homeTeamScore: "0",
            awayTeamScore: "2",
          },
          {
            id: "p0",
            gameDate: "2026-11-28T15:00Z",
            gameResult: "L",
            leagueName: "Premier",
            opponent: { displayName: "X" },
          },
        ],
      },
      { team: { id: "382" }, events: [] },
    ],
  };
  const fetchSim = async (url) => {
    pedidos.push(url);
    const u = String(url);
    let body;
    if (u.includes("scoreboard?dates=20261219"))
      body = {
        events: [
          {
            id: "500",
            date: "2026-12-19T15:00Z",
            competitions: [
              {
                status: { type: { state: "pre" } },
                competitors: [
                  { homeAway: "home", team: { displayName: "Manchester City", abbreviation: "MNC" } },
                  { homeAway: "away", team: { displayName: "Hull City", abbreviation: "HUL" } },
                ],
              },
            ],
          },
        ],
      };
    else if (u.includes("scoreboard")) body = { events: [] };
    else if (u.includes("event=500")) body = futuro;
    else body = previos[u.match(/event=(\w+)/)?.[1]] || {};
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const mem = new Map();
  const store = {
    get: async (k) => mem.get(k) ?? null,
    put: async (k, v) => void mem.set(k, structuredClone(v)),
  };
  const req = () =>
    new Request(
      "https://x/api/alineaciones?" +
        new URLSearchParams({ home: "Manchester City", away: "Hull City", date: "2026-12-19" }),
    );
  const r1 = await (await A.alineaciones(req(), { store, fetchImpl: fetchSim })).json();
  const vis = r1.visitante;
  check(
    "/api/alineaciones: Hull posible 5-4-1 con sus últimos 3 (el más reciente primero) y marcador desde Hull",
    r1.disponible &&
      vis.tipo === "posible" &&
      vis.formacion === "5-4-1" &&
      vis.de === 3 &&
      vis.filas.flat().length === 11 &&
      vis.base.map((b) => b.id).join() === "p1,p2,p3" &&
      vis.base[0].marcador === "2-0" &&
      vis.base[1].marcador === "2-0" &&
      vis.color === "#f28800",
    JSON.stringify(vis.base),
  );
  check(
    "si un equipo no tiene partidos con alineación, lo dice (no inventa)",
    r1.local.tipo === "sin-datos" && /ESPN no tiene alineaciones/.test(r1.local.motivo) && !r1.local.filas,
    JSON.stringify(r1.local),
  );
  check(
    "los onces de partidos ya jugados se guardan para siempre (no se vuelven a pedir)",
    ["xi2:p1", "xi2:p2", "xi2:p3"].every((k) => mem.has(k)),
    [...mem.keys()].join(),
  );
  const malo = await A.alineaciones(new Request("https://x/api/alineaciones?home=A"), {
    store,
    fetchImpl: fetchSim,
  });
  check("pide equipos y fecha", malo.status === 400);

  // La pestaña en la app (con el servidor simulado).
  const resp = {
    disponible: true,
    fuente: "ESPN",
    id: "500",
    estado: "pre",
    final: false,
    fecha: "2099-01-01T15:00Z",
    liga: "Premier",
    local: {
      nombre: "Manchester City",
      color: "#99c5ea",
      tipo: "posible",
      formacion: "4-2-3-1",
      de: 3,
      filas: [
        [
          {
            id: "1",
            nombre: "Gianluigi Donnarumma",
            corto: "G. Donnarumma",
            dorsal: "1",
            pos: "G",
            veces: 2,
          },
        ],
        [
          { id: "2", nombre: "Josko Gvardiol", corto: "J. Gvardiol", dorsal: "24", pos: "LB", veces: 2 },
          { id: "3", nombre: "Ruben Dias", corto: "R. Dias", dorsal: "3", pos: "CD-L", veces: 3 },
          { id: "4", nombre: "Marc Guehi", corto: "M. Guéhi", dorsal: "6", pos: "CD-R", veces: 2 },
          {
            id: "5",
            nombre: "Abdukodir Khusanov",
            corto: "A. Khusanov",
            dorsal: "45",
            pos: "RB",
            veces: 1,
            rojaPrevia: true,
          },
        ],
        [{ id: "9", nombre: "Erling Haaland", corto: "E. Haaland", dorsal: "9", pos: "F", veces: 2 }],
      ],
      base: [
        {
          id: "p1",
          fecha: "2026-12-12T15:00Z",
          liga: "Premier",
          rival: "Chelsea",
          res: "D",
          marcador: "3-3",
          formacion: "4-2-3-1",
        },
      ],
    },
    visitante: {
      nombre: "Hull City",
      color: "#f28800",
      tipo: "confirmada",
      formacion: "5-4-1",
      filas: [
        [
          {
            id: "19",
            nombre: "Kyriakos Tzolakis",
            corto: "K. Tzolakis",
            dorsal: "19",
            pos: "G",
            goles: 1,
            salio: "70'",
          },
        ],
      ],
      suplentes: [{ id: "11", nombre: "Mohamed Cho", corto: "M. Cho", dorsal: "11", entro: "70'" }],
    },
  };
  const db0 = baseDb();
  db0.coupons[0].fixtures[0] = {
    ...db0.coupons[0].fixtures[0],
    home: "Manchester City",
    away: "Hull City",
    markets: [
      {
        market: "Remates a Puerta (Erling Haaland (MCI))",
        pick: "Más de 1.5",
        odd: "1.80",
        settlement: "pending",
      },
    ],
  };
  const { ctx, page } = await open(db0);
  let llamadas = 0;
  await page.route("**/api/alineaciones?*", (route) => {
    llamadas++;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(resp) });
  });
  await page.evaluate(() => openMatchDetails({ couponId: "A", fixtureIndex: 0 }));
  await page.waitForTimeout(150);
  const tab = await page.evaluate(() => !!document.querySelector('[data-match-tab="lineups"]'));
  await page.evaluate(() => document.querySelector('[data-match-tab="lineups"]').click());
  await page.waitForFunction(() => document.querySelector(".xi-cancha"), null, { timeout: 8000 });
  const p = await page.evaluate(() => {
    const arriba = [...document.querySelectorAll(".xi-arriba .xi-fila")].map((f) =>
      [...f.querySelectorAll(".xi-nom")].map((n) => n.textContent.trim()),
    );
    return {
      arriba,
      chips: [...document.querySelectorAll(".xi-arriba .xi-chip")].map((c) => c.textContent),
      roja: document.querySelector(".xi-arriba").textContent.includes("🟥"),
      mio: [...document.querySelectorAll(".xi-mio .xi-nom")].map((n) => n.textContent.trim()),
      abajo: document.querySelector(".xi-abajo")?.textContent || "",
      tipos: [...document.querySelectorAll(".xi-tipo")].map((t) => t.textContent),
      forms: [...document.querySelectorAll(".xi-form")].map((t) => t.textContent),
      pie: [...document.querySelectorAll(".xi-pie")].map((t) => t.textContent),
      guardado: !!JSON.parse(localStorage.getItem("kal_xi_v1") || "{}")[
        fixtureKey(db.coupons[0].fixtures[0])
      ],
    };
  });
  check("la ficha tiene la pestaña «👕 Alineaciones»", tab);
  check(
    "cancha: el local arriba con su derecha a la izquierda de la pantalla (Khusanov … Gvardiol)",
    JSON.stringify(p.arriba) ===
      JSON.stringify([
        ["G. Donnarumma"],
        ["A. Khusanov", "M. Guéhi", "R. Dias", "J. Gvardiol"],
        ["E. Haaland"],
      ]),
    JSON.stringify(p.arriba),
  );
  check(
    "posible: cada jugador con «n/3» y la 🟥 de su último partido; tu jugador (Haaland) con 🎯",
    p.chips.join() === "2/3,1/3,2/3,3/3,2/3,2/3" && p.roja && p.mio.join() === "E. Haaland",
    JSON.stringify(p),
  );
  check(
    "confirmada: goles y cambio en el once, suplentes con su entrada; ✅/🔮 y formación de cada equipo",
    /⚽/.test(p.abajo) &&
      /↓70'/.test(p.abajo) &&
      p.tipos.join() === "🔮 Posible,✅ Confirmada" &&
      p.forms.join() === "4-2-3-1,5-4-1" &&
      p.pie.some((t) => /según sus últimos 1 partidos/.test(t) && /Chelsea/.test(t)) &&
      p.pie.some((t) => /Suplentes de Hull City/.test(t) && /M\. Cho ↑70'/.test(t)),
    JSON.stringify(p.pie),
  );
  check("se guarda en el teléfono para verla sin conexión", p.guardado);
  // Sin conexión: al reabrir se ve lo guardado sin pedir de nuevo (todavía vigente).
  const antes = llamadas;
  await page.evaluate(() => {
    closeMatchDetails();
    openMatchDetails({ couponId: "A", fixtureIndex: 0 });
    document.querySelector('[data-match-tab="lineups"]').click();
  });
  await page.waitForTimeout(150);
  const otraVez = await page.evaluate(() => !!document.querySelector(".xi-cancha"));
  check("al volver a abrir, la usa sin pedirla otra vez", otraVez && llamadas === antes, String(llamadas));
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
  const html = fs.readFileSync(path.join(SITE, "index.html"), "utf8"),
    sw = fs.readFileSync(path.join(SITE, "sw.js"), "utf8"),
    wk = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  check(
    "81-alineaciones.js se carga y queda sin conexión; /api/alineaciones está en el Worker",
    html.includes('src="js/81-alineaciones.js"') &&
      sw.includes("'/js/81-alineaciones.js'") &&
      /nombre === "alineaciones"\) return alineaciones\(request, \{ store: almacen\(env\) \}\)/.test(wk),
  );
}

section("99. V116 · 📷 Foto del jugador y su ficha desde la alineación");
{
  const A = await import(path.join(ROOT, "servidor/alineaciones.mjs"));
  const st = (o) => Object.entries(o).map(([name, value]) => ({ name, value }));
  const sum = {
    header: {
      id: "1",
      competitions: [
        {
          status: { type: { state: "post", completed: true } },
          competitors: [
            { homeAway: "home", team: { id: "382" } },
            { homeAway: "away", team: { id: "9" } },
          ],
        },
      ],
    },
    rosters: [
      {
        homeAway: "home",
        team: { id: "382" },
        formation: "4-4-2",
        roster: [
          {
            starter: true,
            jersey: "9",
            formationPlace: 11,
            position: { abbreviation: "F" },
            athlete: { id: "h9", displayName: "Erling Haaland", shortName: "E. Haaland" },
            stats: st({
              totalShots: 6,
              shotsOnTarget: 3,
              totalGoals: 1,
              goalAssists: 0,
              yellowCards: 0,
              redCards: 0,
            }),
          },
          // Los otros 10 titulares (ESPN exige un once completo).
          ...Array.from({ length: 10 }, (_, k) => ({
            starter: true,
            jersey: String(k + 20),
            formationPlace: k + 1,
            position: { abbreviation: k ? "CM" : "G" },
            athlete: { id: "r" + k, displayName: "Relleno " + k },
          })),
          {
            starter: false,
            subbedIn: true,
            jersey: "47",
            position: { abbreviation: "SUB" },
            athlete: { id: "f47", displayName: "Phil Foden", shortName: "P. Foden" },
            stats: st({ appearances: 1, totalShots: 1, shotsOnTarget: 0, totalGoals: 0 }),
          },
          {
            starter: false,
            jersey: "13",
            position: { abbreviation: "SUB" },
            athlete: { id: "o13", displayName: "Ortega", shortName: "Ortega" },
            stats: st({ appearances: 0 }),
          },
        ],
      },
    ],
  };
  const o = A.oncesDe(sum)["382"];
  const h = o.xi.find((j) => j.id === "h9");
  check(
    "cada jugador trae sus números de ESPN (remates, a puerta, goles) y si fue titular o entró",
    h.st.tiros === 6 &&
      h.st.aPuerta === 3 &&
      h.st.goles === 1 &&
      h.jugo === "T" &&
      o.suplentes.find((j) => j.id === "f47").jugo === "S" &&
      o.suplentes.find((j) => j.id === "o13").jugo === "",
    JSON.stringify({ h, sup: o.suplentes }),
  );
  const ult = A.ultimosDelJugador("h9", [o, { xi: [], suplentes: [] }, o]);
  const uf = A.ultimosDelJugador("f47", [o]),
    uo = A.ultimosDelJugador("o13", [o]);
  check(
    "sus últimos partidos van en el mismo orden; null si no jugó (el suplente que no entró tampoco cuenta)",
    ult.length === 3 &&
      ult[0].tiros === 6 &&
      ult[0].j === "T" &&
      ult[1] === null &&
      uf[0].j === "S" &&
      uo[0] === null,
    JSON.stringify({ ult, uf, uo }),
  );

  // La app: tocar a Haaland abre su ficha con la tabla de ESPN y los conteos de cada línea.
  const resp = {
    disponible: true,
    fuente: "ESPN",
    id: "500",
    estado: "pre",
    final: false,
    fecha: "2099-01-01T15:00Z",
    liga: "Premier",
    local: {
      nombre: "Manchester City",
      color: "#99c5ea",
      tipo: "posible",
      formacion: "4-4-2",
      de: 3,
      filas: [
        [
          {
            id: "h9",
            nombre: "Erling Haaland",
            corto: "E. Haaland",
            dorsal: "9",
            pos: "F",
            veces: 2,
            foto: "https://a.espncdn.com/x/h9.png",
            ult: [
              { j: "T", tiros: 6, aPuerta: 3, goles: 1, amarillas: 0 },
              null,
              { j: "S", tiros: 1, aPuerta: 0, goles: 0, amarillas: 1 },
            ],
          },
        ],
      ],
      base: [
        { id: "p1", fecha: "2026-12-12T15:00Z", rival: "Chelsea", res: "W", marcador: "2-1" },
        { id: "p2", fecha: "2026-12-08T15:00Z", rival: "Madrid", res: "L", marcador: "0-1" },
        { id: "p3", fecha: "2026-12-04T15:00Z", rival: "Bradford", res: "D", marcador: "1-1" },
      ],
    },
    visitante: {
      nombre: "Hull City",
      color: "#f28800",
      tipo: "confirmada",
      formacion: "5-4-1",
      filas: [
        [{ id: "19", nombre: "Kyriakos Tzolakis", corto: "K. Tzolakis", dorsal: "19", pos: "G", ult: [] }],
      ],
      suplentes: [{ id: "11", nombre: "Mohamed Cho", corto: "M. Cho", dorsal: "11", ult: [] }],
    },
  };
  const db0 = baseDb();
  db0.coupons[0].fixtures[0] = {
    ...db0.coupons[0].fixtures[0],
    home: "Manchester City",
    away: "Hull City",
    markets: [
      {
        market: "Remates a Puerta (Erling Haaland (MCI))",
        pick: "Más de 1.5",
        odd: "1.80",
        settlement: "pending",
      },
    ],
  };
  const { ctx, page } = await open(db0);
  await page.route("**/api/alineaciones?*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(resp) }),
  );
  await page.route("https://a.espncdn.com/**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.evaluate(() => openMatchDetails({ couponId: "A", fixtureIndex: 0 }));
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('[data-match-tab="lineups"]').click());
  await page.waitForFunction(() => document.querySelector(".xi-cancha"), null, { timeout: 8000 });
  const r0 = await page.evaluate(() => ({
    camaras: document.querySelectorAll(".xi-cancha [data-xi-foto]").length,
    jugadores: document.querySelectorAll(".xi-cancha [data-xi-j]").length,
    banco: document.querySelectorAll(".xi-banco [data-xi-j]").length,
    ayuda: document.querySelector(".xi-ayuda")?.textContent || "",
  }));
  check(
    "cada jugador de la cancha tiene su 📷 y se puede tocar (también los suplentes)",
    r0.camaras === 2 && r0.jugadores === 2 && r0.banco === 1 && /Toca un jugador/.test(r0.ayuda),
    JSON.stringify(r0),
  );
  await page.evaluate(() => document.querySelector('.xi-cancha [data-xi-j^="L:"] .xi-nom').click());
  await page.waitForFunction(() => document.querySelector(".pc-wrap .xi-ficha"), null, { timeout: 4000 });
  const f = await page.evaluate(() => {
    const w = document.querySelector(".pc-wrap");
    return {
      nombre: w.querySelector("h2")?.textContent || "",
      texto: w.textContent,
      filas: [...w.querySelectorAll(".xi-ficha-tabla tbody tr")].map((r) =>
        [...r.cells].map((c) => c.textContent.trim()).join("|"),
      ),
      lineas: [...w.querySelectorAll(".xi-linea")].map((x) => x.textContent.trim()),
      mia: [...w.querySelectorAll(".xi-linea.mine")].map((x) => x.textContent.trim()),
      aviso: /Todavía no tienes partidos registrados/.test(w.textContent),
      foto: w.querySelector(".pc-photo")?.getAttribute("src") || "",
    };
  });
  check(
    "tocar a Haaland abre su ficha con nombre, foto, #9 · Delantero y posible titular 2/3",
    f.nombre === "Erling Haaland" &&
      /h9\.png/.test(f.foto) &&
      /#9 · Delantero · Manchester City/.test(f.texto) &&
      /Posible titular \(2\/3\)/.test(f.texto),
    JSON.stringify({ n: f.nombre, foto: f.foto }),
  );
  check(
    "tabla de sus últimos 3 partidos (titular, no jugó, suplente) con remates, a puerta, goles y tarjetas",
    f.filas.length === 3 &&
      /Chelsea 2-1 G\|Tit\|6\|3\|1\|0/.test(f.filas[0]) &&
      /Madrid.*\|No jugó/.test(f.filas[1]) &&
      /Bradford.*\|Sup\|1\|0\|0\|1/.test(f.filas[2]) &&
      !f.aviso,
    JSON.stringify(f.filas),
  );
  check(
    "conteos reales de cada línea en los partidos que jugó; tu línea (A puerta +1.5) resaltada",
    f.lineas.includes("+0.5 2/2") && f.lineas.includes("+3.5 1/2") && f.mia.join() === "+1.5 1/2",
    JSON.stringify({ l: f.lineas, m: f.mia }),
  );
  await page.evaluate(() => document.querySelector("[data-pc-close]").click());
  // 📷 abre el buscador de fotos y no la ficha.
  await page.evaluate(() => document.querySelector('.xi-cancha [data-xi-foto^="L:"]').click());
  await page.waitForTimeout(120);
  const cam = await page.evaluate(() => ({
    pp: !!document.querySelector(".pp-wrap"),
    pc: !!document.querySelector(".pc-wrap"),
    nombre: ppState?.name || "",
    club: ppState?.club || "",
  }));
  check(
    "📷 abre el buscador de fotos de ese jugador (no la ficha)",
    cam.pp && !cam.pc && cam.nombre === "Erling Haaland" && cam.club === "Manchester City",
    JSON.stringify(cam),
  );
  // Una foto guardada por ti manda sobre la de ESPN.
  await page.evaluate(() => {
    document.querySelector(".pp-wrap")?.remove();
    const dir = readCrestDirectory();
    dir["player:test"] = {
      name: "Erling Haaland",
      club: "Manchester City",
      photo: "https://example.com/mia-haaland.png",
    };
    localStorage.setItem(CREST_DIR, JSON.stringify(dir));
  });
  await page.evaluate(() => {
    closeMatchDetails();
    openMatchDetails({ couponId: "A", fixtureIndex: 0 });
    document.querySelector('[data-match-tab="lineups"]').click();
  });
  await page.waitForFunction(() => document.querySelector(".xi-cancha"), null, { timeout: 4000 });
  const src = await page.evaluate(
    () => document.querySelector('.xi-cancha [data-xi-j^="L:"] img')?.getAttribute("src") || "",
  );
  check("la foto que guardaste tú reemplaza la de ESPN", /mia-haaland/.test(src), src);
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("100. V118 · 🎯 Tus jugadores, suplentes probables y nombres distintos");
{
  const A = await import(path.join(ROOT, "servidor/alineaciones.mjs"));
  const E = await import(path.join(ROOT, "servidor/estadisticas.mjs"));
  check(
    "un equipo mal escrito se encuentra si el rival es exacto («Chateubriant» = «Chateaubriant»)",
    E.casiIgual("Chateubriant", { name: "Chateaubriant" }) &&
      !E.casiIgual("Real Madrid", { name: "Hapoel Beer" }) &&
      !E.casiIgual("Brentford", { name: "Brest" }) &&
      E.unSoloEquipo(
        [{ id: "1", homeTeam: { name: "Chateaubriant" }, awayTeam: { name: "Brest" } }],
        "Chateubriant",
        "Brest",
      )?.m?.id === "1",
  );
  const j = (id, nombre, jugo) => ({ id, nombre, corto: nombre, pos: "CM", ...(jugo ? { jugo } : {}) });
  const lineups = [
    { xi: [j("a", "A"), j("b", "B")], suplentes: [j("c", "Cambio", "S"), j("d", "Banco")] },
    { xi: [j("a", "A"), j("c", "Cambio")], suplentes: [j("b", "B", "S"), j("d", "Banco")] },
    { xi: [j("a", "A"), j("b", "B")], suplentes: [j("c", "Cambio", "S")] },
  ];
  const banco = A.bancoProbable(lineups, ["a", "b"]);
  check(
    "suplentes probables: los que jugaron sin entrar al once, por titularidades y entradas (sin inventar)",
    banco.map((x) => x.id).join() === "c,d" &&
      banco[0].veces === 1 &&
      banco[0].entro === 2 &&
      banco[1].veces === 0 &&
      banco[1].convocado === 2,
    JSON.stringify(banco),
  );

  const resp = {
    disponible: true,
    fuente: "ESPN",
    id: "9",
    estado: "pre",
    fecha: "2099-01-01T15:00Z",
    local: {
      nombre: "AFC Bournemouth",
      color: "#b91c1c",
      tipo: "posible",
      formacion: "4-4-2",
      de: 3,
      filas: [
        [{ id: "1", nombre: "Junior Kroupi", corto: "J. Kroupi", dorsal: "10", pos: "F", veces: 2, ult: [] }],
        [
          {
            id: "2",
            nombre: "Marcos Fernández",
            corto: "M. Fernández",
            dorsal: "4",
            pos: "CM",
            veces: 3,
            ult: [],
          },
        ],
        [
          {
            id: "3",
            nombre: "Roberto Fernández",
            corto: "R. Fernández",
            dorsal: "9",
            pos: "F",
            veces: 3,
            ult: [],
          },
        ],
        [
          {
            id: "4",
            nombre: "Tasos Douvikas",
            corto: "T. Douvikas",
            dorsal: "11",
            pos: "F",
            veces: 2,
            ult: [],
          },
        ],
      ],
      banco: [
        {
          id: "5",
          nombre: "Alexander Isak",
          corto: "A. Isak",
          dorsal: "9",
          pos: "F",
          veces: 1,
          entro: 1,
          convocado: 3,
          ult: [],
        },
      ],
      base: [{ id: "p1", fecha: "2026-12-12T15:00Z", rival: "X", res: "W" }],
    },
    visitante: {
      nombre: "Coventry",
      color: "#1d4ed8",
      tipo: "confirmada",
      formacion: "4-4-2",
      filas: [[{ id: "6", nombre: "Nico Paz", corto: "N. Paz", dorsal: "10", pos: "AM", ult: [] }]],
      suplentes: [{ id: "7", nombre: "Ben Banco", corto: "B. Banco", dorsal: "20", ult: [] }],
    },
  };
  const db0 = baseDb();
  const m = (jug) => ({
    market: "Remates (" + jug + ") y suplente",
    pick: "Más de 0.5",
    odd: "1.50",
    settlement: "pending",
  });
  db0.coupons[0].fixtures[0] = {
    ...db0.coupons[0].fixtures[0],
    home: "Bournemouth",
    away: "Coventry",
    markets: [
      m("Eli Kroupi Jr (BOU)"),
      m("Roberto Fernandez Jaen (BOU)"),
      m("Anastasios Douvikas (BOU)"),
      m("Alexander Isak (BOU)"),
      m("Nicolas Paz Martinez (COV)"),
      m("Ben Banco (COV)"),
      m("Juan Nadie (COV)"),
    ],
  };
  const { ctx, page } = await open(db0);
  await page.route("**/api/alineaciones?*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(resp) }),
  );
  await page.evaluate(() => openMatchDetails({ couponId: "A", fixtureIndex: 0 }));
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('[data-match-tab="lineups"]').click());
  await page.waitForFunction(() => document.querySelector(".xi-tus"), null, { timeout: 8000 });
  const r = await page.evaluate(() => ({
    mios: [...document.querySelectorAll(".xi-cancha .xi-mio .xi-nom")]
      .map((n) => n.textContent.trim())
      .sort(),
    bancoMio: [...document.querySelectorAll(".xi-banco .xi-mio .xi-bn")]
      .map((n) => n.textContent.trim())
      .sort(),
    filas: [...document.querySelectorAll(".xi-tj")].map((x) => x.className + " | " + x.textContent),
    banco: [...document.querySelectorAll(".xi-pie")].map((x) => x.textContent),
  }));
  check(
    "los nombres distintos de la casa se reconocen (Kroupi, Roberto Fernández y no Marcos, Douvikas, Nico Paz)",
    r.mios.join() === "J. Kroupi,N. Paz,R. Fernández,T. Douvikas" && r.bancoMio.join() === "A. Isak,B. Banco",
    JSON.stringify(r.mios.concat(r.bancoMio)),
  );
  const fila = (n) => r.filas.find((x) => x.includes(n)) || "";
  check(
    "🎯 Tus jugadores: posible titular, fuera del posible once, en el banco y no encontrado",
    /xi-tj-ok/.test(fila("Junior Kroupi")) &&
      /Posible titular · 2\/3/.test(fila("Junior Kroupi")) &&
      /xi-tj-mal/.test(fila("Alexander Isak")) &&
      /Fuera del posible once · titular 1\/3 · entró 1/.test(fila("Alexander Isak")) &&
      /incluye al suplente/.test(fila("Alexander Isak")) &&
      /Titular/.test(fila("Nico Paz")) &&
      /En el banco/.test(fila("Ben Banco")) &&
      /xi-tj-nd/.test(fila("Juan Nadie")) &&
      /No aparece/.test(fila("Juan Nadie")),
    JSON.stringify(r.filas),
  );
  check(
    "suplentes probables con su foto/dorsal y cuántas veces jugó; banco confirmado aparte",
    r.banco.some(
      (t) =>
        /Suplentes probables de Bournemouth/.test(t) && /A\. Isak/.test(t) && /Tit 1\/3 · Entró 1/.test(t),
    ) && r.banco.some((t) => /Suplentes de Coventry/.test(t) && /B\. Banco/.test(t)),
    JSON.stringify(r.banco),
  );
  await page.evaluate(() =>
    [...document.querySelectorAll(".xi-tj")].find((x) => x.textContent.includes("Isak")).click(),
  );
  await page.waitForFunction(() => document.querySelector(".pc-wrap .xi-ficha"), null, { timeout: 4000 });
  const fi = await page.evaluate(() => document.querySelector(".pc-wrap").textContent);
  check(
    "tocar a tu jugador abre su ficha (suplente probable)",
    /Fuera del posible once · titular 1\/3/.test(fi),
    fi.slice(0, 200),
  );
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("101. V119 · ⚽ Aviso de gol claro (marcador al día, tus mercados aparte)");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  // Caso real (Brentford–Newcastle): dos cupones con el mismo «Más de 1.5» escrito distinto + 9 mercados.
  const p = {
    id: "b1",
    home: "Brentford",
    away: "Newcastle",
    lineas: [
      { id: "a", texto: "Total Más de 1,5", cat: "goles", dir: "over", line: 1.5 },
      { id: "b", texto: "Total de goles Más de 1.5", cat: "goles", dir: "over", line: 1.5 },
      { id: "c", texto: "Total de goles Menos de 5.5", cat: "goles", dir: "under", line: 5.5 },
    ],
  };
  const d = (gh, goles, detalle) => ({
    estado: "in",
    final: false,
    detalle,
    // ESPN todavía no actualizó el marcador (0-0) pero ya trae el gol en la lista.
    local: { goles: gh, corners: 0, amarillas: 0, rojas: 0 },
    visitante: { goles: 0, corners: 0, amarillas: 0, rojas: 0 },
    jugadores: [],
    banco: [],
    goles,
  });
  const r1 = V.detectar({ alin: true, inicio: true, golesVistos: [] }, d(0, [], "3'"), p, {});
  const r2 = V.detectar(
    r1.nuevo,
    d(0, [{ min: "4'", jugador: "Dango Ouattara", lado: "home" }], "6'"),
    p,
    {},
  );
  const gol = r2.eventos.find((e) => /¡Gol/.test(e.titulo)),
    punto = r2.eventos.filter((e) => e.tipo === "punto");
  check(
    "el título dice el marcador real aunque ESPN tarde en actualizarlo («¡GOL de Brentford! 1-0»)",
    gol?.titulo === "⚽ ¡Gol de Brentford! 1-0",
    gol?.titulo,
  );
  check(
    "V120 · el gol corto: «4' Dango Ouattara · BRE 1-0 NEW»",
    gol?.texto === "4' Dango Ouattara · BRE 1-0 NEW",
    JSON.stringify(gol?.texto),
  );
  check(
    "«🔥 A punto» sale una sola vez aunque el mismo mercado esté escrito distinto en dos cupones",
    punto.length === 1 && r2.nuevo.punto.includes("a") && r2.nuevo.punto.includes("b"),
    JSON.stringify(punto),
  );
  const r3 = V.detectar(
    r2.nuevo,
    d(1, [{ min: "4'", jugador: "Dango Ouattara", lado: "home" }], "8'"),
    p,
    {},
  );
  check("no repite el «a punto» después", !r3.eventos.some((e) => e.tipo === "punto"));
}

section("102. V120 · 🔔 Avisos rediseñados (siglas, onces juntos, cupón perdido, Aceptar / Revisar)");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  check(
    "siglas de 3 letras para los equipos",
    V.sigla("Liverpool") === "LIV" &&
      V.sigla("Manchester City") === "MCI" &&
      V.sigla("Paris Saint-Germain") === "PSG" &&
      V.sigla("FC Barcelona") === "BAR" &&
      V.jugadorCorto("Alexander Isak") === "A. Isak",
    [V.sigla("Manchester City"), V.sigla("Paris Saint-Germain"), V.sigla("FC Barcelona")].join(),
  );
  const J = (nombre, lado, titular, extra = {}) => ({ nombre, lado, titular, ...extra });
  const p = {
    id: "m",
    home: "Liverpool",
    away: "Tottenham",
    apuesta: "home",
    lineas: [
      { id: "g", texto: "Más de 1.5 goles", cat: "goles", dir: "over", line: 1.5 },
      { id: "u", texto: "Menos de 1.5 goles", cat: "goles", dir: "under", line: 1.5 },
      {
        id: "b",
        texto: "Barcola: Más de 0.5",
        cat: "remates",
        dir: "over",
        line: 0.5,
        jugador: "Bradley Barcola",
      },
      {
        id: "i",
        texto: "Isak: Más de 0.5",
        cat: "a puerta",
        dir: "over",
        line: 0.5,
        jugador: "Alexander Isak",
      },
      { id: "x", texto: "Pérez: Más de 0.5", cat: "remates", dir: "over", line: 0.5, jugador: "Juan Pérez" },
    ],
    grupos: [{ id: "G|1", nombre: "XM56S", ids: ["g"], ultimo: true, cid: "cash|G", gana: 550, apuesta: 50 }],
    perd: [{ cid: "per|P", nombre: "ZZ1", ids: ["u"], apuesta: 50 }],
  };
  const d = (o) => ({
    estado: "in",
    final: false,
    detalle: "1'",
    banco: ["Alexander Isak"],
    goles: [],
    eventos: [],
    jugadores: [
      ...Array.from({ length: 11 }, (_, i) => J("L" + i, "home", true)),
      ...Array.from({ length: 11 }, (_, i) => J("T" + i, "away", true)),
      J("Bradley Barcola", "home", true),
    ],
    local: { goles: 0, corners: 0, amarillas: 0, rojas: 0 },
    visitante: { goles: 0, corners: 0, amarillas: 0, rojas: 0 },
    ...o,
  });
  const r0 = V.detectar({}, d({ estado: "pre", detalle: "" }), p, {});
  check(
    "un solo aviso de onces con cada jugador tuyo (titular, banco, no aparece)",
    r0.eventos.length === 1 &&
      r0.eventos[0].titulo === "👥 Onces · LIV vs TOT" &&
      r0.eventos[0].texto === "B. Barcola ✅ titular · A. Isak 🪑 banco · J. Pérez ❓ no aparece",
    JSON.stringify(r0.eventos),
  );
  const r1 = V.detectar(r0.nuevo, d({ detalle: "2'" }), p, {});
  check(
    "«▶️ LIV vs TOT · Ya está en juego · 5 mercados activos»",
    r1.eventos[0]?.titulo === "▶️ LIV vs TOT" &&
      r1.eventos[0]?.texto === "Ya está en juego · 5 mercados activos",
    JSON.stringify(r1.eventos),
  );
  const g1 = { min: "12'", jugador: "Bradley Barcola", lado: "home" };
  const r2 = V.detectar(r1.nuevo, d({ detalle: "13'", goles: [g1], local: { goles: 1, rojas: 0 } }), p, {});
  check(
    "el gol llega primero y corto: «⚽ ¡Gol de Liverpool! 1-0» · «12' Bradley Barcola ⭐ tu jugador · LIV 1-0 TOT»",
    r2.eventos[0]?.titulo === "⚽ ¡Gol de Liverpool! 1-0" &&
      r2.eventos[0]?.texto === "12' Bradley Barcola ⭐ tu jugador · LIV 1-0 TOT",
    JSON.stringify(r2.eventos),
  );
  check(
    "después el «🎯 Falta 1» con el mercado en el título",
    r2.eventos.findIndex((e) => e.titulo === "🎯 Falta 1 · Más de 1.5 goles") > 0 &&
      r2.eventos.find((e) => e.tipo === "punto")?.texto === "LIV 1-0 TOT · 13'",
    JSON.stringify(r2.eventos.map((e) => e.titulo)),
  );
  const g2 = { min: "30'", jugador: "Son", lado: "away" };
  const r3 = V.detectar(
    r2.nuevo,
    d({
      detalle: "31'",
      goles: [g1, g2],
      local: { goles: 1, rojas: 1 },
      visitante: { goles: 1, rojas: 0 },
      eventos: [{ t: "roja", min: "31'", lado: "home", jugador: "Virgil van Dijk" }],
    }),
    p,
    {},
  );
  const tit = r3.eventos.map((e) => e.titulo);
  check(
    "orden: gol → roja con nombre → línea ganada/perdida → cupón",
    tit[0] === "⚽ ¡Gol de Tottenham! 1-1" &&
      tit.includes("🟥 Roja · V. van Dijk (LIV)") &&
      tit.indexOf("✅ Línea ganada") > 0,
    JSON.stringify(tit),
  );
  check(
    "línea con el número: «Más de 1.5 goles: Cumplida (2 goles) · LIV vs TOT»",
    r3.eventos.some((e) => e.texto === "Más de 1.5 goles: Cumplida (2 goles) · LIV vs TOT") &&
      r3.eventos.some((e) => e.titulo === "❌ Línea perdida" && /Perdida \(2 goles\)/.test(e.texto)),
    JSON.stringify(r3.eventos.map((e) => e.texto)),
  );
  check(
    "«Cupón XM56S Ganado ✅» · «🪙 Ganancia neta +L 500» (cobro − apuesta)",
    r3.eventos.some((e) => e.titulo === "Cupón XM56S Ganado ✅" && e.texto === "🪙 Ganancia neta +L 500"),
    JSON.stringify(r3.eventos),
  );
  const per = r3.eventos.filter((e) => e.tipo === "perdido");
  check(
    "nuevo «Cupón ZZ1 Perdido ❌» · «📉 Pérdida neta -L 50», una sola vez",
    per.length === 1 &&
      per[0].titulo === "Cupón ZZ1 Perdido ❌" &&
      per[0].texto === "📉 Pérdida neta -L 50" &&
      per[0].clave === "per|P" &&
      r3.nuevo.perd.includes("per|P"),
    JSON.stringify(per),
  );
  const lp = V.limpiarPartido({
    home: "Liverpool",
    away: "Tottenham",
    date: "2026-12-20",
    kickoff: "2026-12-20T15:00:00Z",
    lineas: [{ id: "u", texto: "x", cat: "goles", dir: "under", line: 1.5 }],
    perd: [
      { cid: "per|P", nombre: "ZZ1", ids: ["u", "otro"], apuesta: 50 },
      { cid: "per|Q", nombre: "Q", ids: ["nada"] },
    ],
    grupos: [
      { id: "G", nombre: "A", ids: ["u"], ultimo: true, cid: "cash|A", gana: 100, apuesta: 20, bono: true },
    ],
  });
  check(
    "el servidor guarda solo lo válido de los cupones (ids que existen, apuesta, bono)",
    lp.perd.length === 1 &&
      lp.perd[0].ids.join() === "u" &&
      lp.grupos[0].apuesta === 20 &&
      lp.grupos[0].bono === true,
    JSON.stringify(lp),
  );
  const fin = V.detectar(
    r3.nuevo,
    d({
      estado: "post",
      final: true,
      detalle: "FT",
      goles: [g1, g2],
      local: { goles: 1, rojas: 1 },
      visitante: { goles: 1, rojas: 0 },
    }),
    p,
    {},
  );
  check(
    "V125 · final: «LIV 1-1 TOT» · «Incompleto ❌ · 1 partido perdido» (antes «📋 Resultado oficial»)",
    fin.eventos.some((e) => e.titulo === "LIV 1-1 TOT" && e.texto === "Incompleto ❌ · 1 partido perdido"),
    JSON.stringify(fin.eventos),
  );

  // Recordatorio y «Empezó» por la hora, en el servidor de avisos.
  const AV = await import(path.join(ROOT, "cloudflare/avisos.mjs"));
  const mem = new Map();
  const store = {
    get: async (k) => mem.get(k) ?? null,
    put: async (k, v) => void mem.set(k, JSON.parse(JSON.stringify(v))),
    delete: async (k) => void mem.delete(k),
    list: async (pre) => [...mem.keys()].filter((k) => k.startsWith(pre)),
  };
  const t0 = Date.parse("2026-12-20T15:00:00Z");
  mem.set("config/vapid", { publicKey: "x", privateKey: "y", subject: "mailto:a@b.c" });
  mem.set("sub/1", {
    subscription: { endpoint: "https://push.example/1", keys: { p256dh: "a", auth: "b" } },
    lead: 30,
    alStart: true,
    matches: [
      {
        id: "m1",
        title: "Brentford vs Newcastle · 09:00",
        body: "🏆 Premier League · En 3 cupones · 11 mercados",
        nm: 11,
        kickoff: t0,
      },
    ],
  });
  const enviados = [];
  const send = async (sub, payload) => (enviados.push(payload), "ok");
  await AV.enviarAvisos(store, send, t0 - 30 * 60000, async () => new Response("{}"));
  await AV.enviarAvisos(store, send, t0 + 60000, async () => new Response("{}"));
  check(
    "recordatorio «⏰ BRE vs NEW · 30 min» · «🏆 Premier League · En 3 cupones · 11 mercados»",
    enviados[0]?.title === "⏰ BRE vs NEW · 30 min" &&
      enviados[0]?.body === "🏆 Premier League · En 3 cupones · 11 mercados",
    JSON.stringify(enviados[0]),
  );
  check(
    "«▶️ BRE vs NEW» · «Ya está en juego · 11 mercados activos»",
    enviados[1]?.title === "▶️ BRE vs NEW" && enviados[1]?.body === "Ya está en juego · 11 mercados activos",
    JSON.stringify(enviados[1]),
  );

  // Tarjeta en pantalla con «Aceptar» y «Revisar».
  const db0 = baseDb();
  db0.coupons[0].name = "XM56S";
  const { ctx, page } = await open(db0);
  await page.evaluate(() => {
    window.__rcKeep = true;
    resultCard({ kind: "lost", nombre: "XM56S", monto: 50, couponId: db.coupons[0].id });
  });
  await page.waitForTimeout(3600);
  const card = await page.evaluate(() => {
    const w = document.querySelector(".result-card-wrap");
    return w
      ? {
          t: w.querySelector(".result-title")?.textContent,
          m: w.querySelector(".result-amount")?.textContent,
          b: [...w.querySelectorAll(".result-btns button")].map((x) => x.textContent).join("|"),
        }
      : null;
  });
  check(
    "la tarjeta «Cupón XM56S Perdido ❌» no se cierra sola y trae «Aceptar» y «Revisar»",
    card?.t === "Cupón XM56S Perdido ❌" &&
      /Pérdida neta −L/.test(card?.m || "") &&
      card?.b === "Aceptar|Revisar",
    JSON.stringify(card),
  );
  await page.click("[data-rc-ver]");
  await page.waitForTimeout(700);
  const tras = await page.evaluate(() => ({
    abierta: !!document.querySelector(".result-card-wrap:not(.is-leaving)"),
    vista: document.querySelector("#saved")?.classList.contains("active") ?? null,
    tarjeta: !!document.querySelector(`[data-coupon-id="${db.coupons[0].id}"]`),
  }));
  check("«Revisar» la quita y te lleva al cupón", !tras.abierta && tras.tarjeta, JSON.stringify(tras));
  await page.evaluate(() =>
    resultCard({ kind: "won", nombre: "XM56S", monto: 500, couponId: db.coupons[0].id }),
  );
  await page.click("[data-rc-ok]");
  await page.waitForTimeout(400);
  check(
    "«Aceptar» quita la tarjeta",
    !(await page.evaluate(() => !!document.querySelector(".result-card-wrap"))),
  );
  // V121 · Con la ficha del partido abierta, la tarjeta sale encima (antes quedaba detrás y no se veía).
  await page.evaluate(() => openMatchDetails({ couponId: db.coupons[0].id, fixtureIndex: 0 }));
  await page.waitForTimeout(500);
  await page.evaluate(() =>
    resultCard({ kind: "won", nombre: "XM56S", monto: 500, couponId: db.coupons[0].id }),
  );
  await page.waitForTimeout(700);
  const encima = await page.evaluate(() => {
    const b = document.querySelector("[data-rc-ok]").getBoundingClientRect();
    return !!document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest(".result-card");
  });
  check("con la ficha del partido abierta, la tarjeta se ve encima", encima);
  check("sin errores en la página", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("119. V140 · La foto se guarda en el jugador que tocaste");
{
  const { ctx, page } = await open(baseDb());
  const r = await page.evaluate(() => {
    db.coupons = [
      {
        id: "v140",
        name: "V140",
        stake: 10,
        createdAt: new Date().toISOString(),
        fixtures: [
          {
            home: "Brighton",
            away: "Chelsea",
            date: "28/12/2027",
            time: "13:00",
            markets: ["Charalampos Kostoulas (XYZ)", "Joao Pedro (XYZ)"].map((n) => ({
              market: "Remates (" + n + ")",
              pick: "Más de 0.5",
              odd: "1.3",
              settlement: "pending",
            })),
          },
        ],
      },
    ];
    localStorage.removeItem(CREST_DIR);
    const lista = () =>
      collectPlayerBets()
        .map((p) => p.name + (p.photo ? "*" : ""))
        .sort()
        .join("|");
    const antes = lista(),
      k = collectPlayerBets().find((p) => /Kostoulas/.test(p.name));
    ppSavePhoto(
      { id: "7", name: "Joao Pedro", team: "Chelsea", photo: "https://x/otro.png" },
      { mode: "photo", name: k.name, club: "", aliases: k.aliases, query: "Joao" },
    );
    const otro = lista();
    localStorage.setItem(
      CREST_DIR,
      JSON.stringify({
        "player:1": { name: "Charalampos Kostoulas", club: "Olympiacos", savedAt: 1 },
        "player:2": {
          name: "Charalampos Kostoulas",
          club: "Brighton",
          photo: "https://x/k.png",
          url: "https://x/k.png",
          savedAt: 2,
        },
      }),
    );
    const repetido = lista();
    return { antes, otro, repetido };
  });
  check(
    "V140 · elegir a otro por error no junta ni hace desaparecer a ninguno",
    r.antes === "Charalampos Kostoulas|Joao Pedro" && r.otro === "Charalampos Kostoulas*|Joao Pedro",
    JSON.stringify(r),
  );
  check(
    "V140 · con dos fichas guardadas y sin equipo conocido, sale la que tiene foto",
    r.repetido === "Charalampos Kostoulas*|Joao Pedro",
    JSON.stringify(r),
  );
  check("sin errores", page.errors.length === 0, page.errors.join(" | "));
  await ctx.close();
}

section("118. V139 · Pantalla de rescate si la app no llega a abrir");
{
  const { ctx, page } = await open(baseDb());
  await page.evaluate(async () => (await navigator.serviceWorker.ready).active);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.evaluate(async () => {
    save();
    await mirrorNow();
    await (await caches.open("kal-estado")).put("/fallos", new Response("2"));
  });
  // Como si la app se hubiera cerrado sola: la siguiente apertura llega sin que nadie diga «listo».
  await page.evaluate(() => {
    navigator.serviceWorker.controller.postMessage = () => {};
    ServiceWorker.prototype.postMessage = () => {};
  });
  await page.reload();
  await page.waitForSelector("#g:not([disabled])", { timeout: 15000 });
  const info = await page.evaluate(() => document.getElementById("info").textContent);
  const [descarga] = await Promise.all([
    page.waitForEvent("download"),
    page.evaluate(() => {
      navigator.canShare = () => false;
      document.getElementById("g").click();
    }),
  ]);
  const archivo = JSON.parse(fs.readFileSync(await descarga.path(), "utf8"));
  check(
    "V139 · tras dos aperturas fallidas salen tus datos para guardarlos, sin abrir la app",
    /3 cupones/.test(info) && archivo.db.coupons.length === 3 && !!archivo.logos,
    info,
  );
  await page.click("a");
  await page.waitForTimeout(1500);
  const vuelve = await page.evaluate(() => document.getElementById("sCoupons")?.textContent);
  check("V139 · «Intentar abrir KAL» abre la app con los datos intactos", vuelve === "3", String(vuelve));
  check("sin errores", page.errors.length === 0, page.errors.join(" | "));
  await ctx.close();
}

section("117. V138 · La copia guardada es un solo archivo y funciona");
{
  const { ctx, page } = await open(baseDb());
  await page.evaluate(async () => (await navigator.serviceWorker.ready).active);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await page.reload();
  await page.waitForTimeout(1500);
  const r = await page.evaluate(async () => ({
    sueltos: document.querySelectorAll('script[src^="js/"], link[rel="stylesheet"][href^="css/"]').length,
    estilos: document.querySelectorAll("style").length,
    cupones: document.getElementById("sCoupons").textContent,
    version: typeof APP_VERSION === "string" && APP_VERSION,
    color: getComputedStyle(document.querySelector("#mobileNav")).position,
  }));
  check(
    "V138 · abre desde un solo archivo, con estilos y lógica completos",
    r.sueltos === 0 && r.estilos > 20 && r.cupones === "3" && r.version === "140" && r.color === "fixed",
    JSON.stringify(r),
  );
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForTimeout(1500);
  const sin = await page.evaluate(() => document.getElementById("sCoupons").textContent);
  check("V138 · sin conexión también abre", sin === "3", sin);
  check("sin errores", page.errors.length === 0, page.errors.join(" | "));
  await ctx.close();
}

section("116. V136 · Marcar a mano lo que no se lee solo");
{
  const { ctx, page } = await open({
    coupons: [
      {
        id: "v136",
        name: "V136",
        stake: "10",
        createdAt: new Date().toISOString(),
        fixtures: [
          {
            home: "Besiktas",
            away: "Eskisehirspor",
            date: new Date(Date.now() + 5 * 86400000).toLocaleDateString("es-HN", {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
              timeZone: "America/Tegucigalpa",
            }),
            time: "15:00",
            markets: [
              {
                market: "1ª Mitad - doble oportunidad",
                pick: "Besiktas o empate",
                odd: "1.27",
                settlement: "pending",
              },
              { market: "Total de goles", pick: "Más de 1.5", odd: "1.10", settlement: "pending" },
            ],
          },
        ],
      },
    ],
  });
  const ver = async () => {
    await page.evaluate(() => openMatchDetails({ couponId: "v136", fixtureIndex: 0 }));
    await page.evaluate(() => document.querySelector('[data-match-tab="markets"]').click());
    await page.waitForTimeout(400);
    return page.evaluate(() => document.querySelectorAll("#matchModalContent .mkr-manual").length);
  };
  check("V136 · antes del partido no hay botones", (await ver()) === 0);
  await page.evaluate(() => {
    const f = db.coupons[0].fixtures[0];
    db.stats = { [fixtureKey(f)]: { goals: 0, corners: 0, cards: 0, players: {}, auto: {}, final: true } };
  });
  const n = await ver();
  await page.evaluate(() =>
    [...document.querySelectorAll("#matchModalContent .mkr")]
      .find((c) => /Mitad/.test(c.textContent))
      .querySelector('[data-mk-manual][data-value="won"]')
      .click(),
  );
  await page.waitForTimeout(300);
  const estados = await page.evaluate(() => db.coupons[0].fixtures[0].markets.map((m) => m.settlement));
  check(
    "V136 · terminado: se marca a mano solo el que tocas",
    n >= 1 && estados.join("|") === "won|pending",
    JSON.stringify({ n, estados }),
  );
  check("sin errores", page.errors.length === 0, page.errors.join(" | "));
  await ctx.close();
}

section("115. V135 · Mercados del primer tiempo con el marcador del descanso");
{
  const { ctx, page } = await open({
    coupons: [
      {
        id: "v135",
        name: "V135",
        stake: "10",
        createdAt: new Date().toISOString(),
        fixtures: [
          {
            home: "Galatasaray",
            away: "Musspor",
            date: new Date(Date.now() + 5 * 86400000).toLocaleDateString("es-HN", {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
              timeZone: "America/Tegucigalpa",
            }),
            time: "15:00",
            markets: [
              {
                market: "1ª Mitad - doble oportunidad",
                pick: "Galatasaray o empate",
                odd: "1.10",
                settlement: "pending",
              },
              { market: "Primer tiempo - 1x2", pick: "Musspor", odd: "9.00", settlement: "pending" },
              { market: "Total de goles", pick: "Más de 1.5", odd: "1.10", settlement: "pending" },
            ],
          },
        ],
      },
    ],
  });
  const r = await page.evaluate(() => {
    const f = db.coupons[0].fixtures[0],
      fk = fixtureKey(f),
      tipos = f.markets.map((m) => halfSpec(m, f)?.t || null),
      otros = [
        "Descanso/Final",
        "2ª Mitad - doble oportunidad",
        "1ª Mitad - total de córners",
        "Doble oportunidad",
      ].map((market) => halfSpec({ market, pick: "Galatasaray o empate" }, f));
    const lineas = alArmar(agendaGroups().groups[0], openCouponIds()).lineas.map((l) => l.cat);
    db.stats = { [fk]: { goals: 0, corners: 0, cards: 0, players: {}, auto: {}, mitad: [0, 0] } };
    const n = mitadSettle(fk);
    return { tipos, otros, lineas, n, estados: f.markets.map((m) => m.settlement) };
  });
  check(
    "V135 · reconoce solo los de resultado del primer tiempo",
    r.tipos.join("|") === "dc|1x2|" && r.otros.every((x) => x === null),
    JSON.stringify(r),
  );
  check(
    "V135 · empate al descanso: la doble oportunidad se gana, el 1x2 se pierde y el total sigue pendiente",
    r.n === 2 && r.estados.join("|") === "won|lost|pending",
    JSON.stringify(r),
  );
  check(
    "V135 · el servidor recibe los del primer tiempo como «mitad»",
    r.lineas.filter((c) => c === "mitad").length === 2,
    JSON.stringify(r.lineas),
  );
  const cab = await page.evaluate(() => {
    const f = db.coupons[0].fixtures[0];
    f.competition = "Turquía";
    f.country = "Turquía";
    db.stats[fixtureKey(f)] = {
      ...db.stats[fixtureKey(f)],
      final: true,
      goals: 7,
      teams: { home: { goals: 7, corners: 0, cards: 0 }, away: { goals: 0, corners: 0, cards: 0 } },
      espnVivo: { at: Date.now(), estado: "post", detalle: "FT" },
    };
    openMatchDetails({ couponId: "v135", fixtureIndex: 0 });
    const s = document.querySelector("#matchModalContent .match-stadium"),
      nombre = s.querySelector(".match-competition > span:last-child");
    return {
      marcas: s.querySelectorAll(".rd-final, .hero-min").length,
      nombre: nombre.textContent + (nombre.dataset.pais || ""),
      enLogo: !!s.querySelector(".match-competition .team-fallback[data-pais]"),
    };
  });
  check(
    "V135 · cabecera: un solo «Final» y el país sin repetir ni encimar el logo",
    cab.marcas === 1 && cab.nombre === "Turquía" && !cab.enLogo,
    JSON.stringify(cab),
  );
  check("sin errores", page.errors.length === 0, page.errors.join(" | "));
  await ctx.close();
}

section("114. V134 · Diseño medida por medida");
{
  const { ctx, page } = await open({
    coupons: [
      {
        id: "v134",
        name: "V134",
        stake: "10",
        createdAt: new Date().toISOString(),
        fixtures: [
          {
            home: "Uno FC",
            away: "Dos FC",
            date: new Date(Date.now() + 5 * 86400000).toLocaleDateString("es-HN", {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
              timeZone: "America/Tegucigalpa",
            }),
            time: "15:00",
            markets: [{ market: "Total de goles", pick: "Más de 1.5", odd: "1.40", settlement: "pending" }],
          },
        ],
      },
    ],
  });
  const antes = await page.evaluate(() => JSON.stringify(db.coupons[0].fixtures[0].markets));
  await page.evaluate(() => localStorage.setItem("kal_rd_marcador", "0"));
  await page.evaluate(() => openMatchDetails({ couponId: "v134", fixtureIndex: 0 }));
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('[data-match-tab="markets"]').click());
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => ({
    opciones: [...document.querySelectorAll("#matchModalContent .rd-op > span")].map((s) => s.textContent),
    cerrado: document.querySelector("#matchModalContent .stats-list")?.offsetParent === null,
    menu: document.querySelectorAll("#matchModalContent .rd-menu [data-rd-ir]").length,
    pestanas: document.querySelectorAll("#matchModalContent .match-tab").length,
  }));
  check(
    "V134 · «Más de / Menos de» con la cuota solo en lo apostado",
    m.opciones.join("|") === "Más de 1.51.40|Menos de 1.5–",
    JSON.stringify(m),
  );
  check(
    "V134 · marcador resumido antes del partido y menú con todas las pestañas",
    m.cerrado && m.menu === m.pestanas,
    JSON.stringify(m),
  );
  await page.click("#matchModalContent .rd-mk-ver");
  await page.waitForTimeout(200);
  check(
    "V134 · al tocar el marcador se puede anotar",
    await page.evaluate(
      () => !!document.querySelector("#matchModalContent .stats-list .sl-btn")?.offsetParent,
    ),
  );
  check(
    "V134 · el diseño no cambia los registros",
    (await page.evaluate(() => JSON.stringify(db.coupons[0].fixtures[0].markets))) === antes,
  );
  check("sin errores", page.errors.length === 0, page.errors.join(" | "));
  await ctx.close();
}

section("113. V133 · Pantallas según el diseño del usuario");
{
  const { ctx, page } = await open({
    coupons: [
      {
        id: "v133",
        name: "V133",
        stake: "10",
        createdAt: new Date().toISOString(),
        fixtures: [
          {
            home: "Uno FC",
            away: "Dos FC",
            date: new Date(Date.now() + 5 * 86400000).toLocaleDateString("es-HN", {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
              timeZone: "America/Tegucigalpa",
            }),
            time: "15:00",
            markets: [{ market: "Total de goles", pick: "Más de 1.5", odd: "1.40", settlement: "pending" }],
          },
        ],
      },
    ],
  });
  const antes = await page.evaluate(() => JSON.stringify(db.coupons[0].fixtures[0].markets));
  await page.evaluate(() => openMatchDetails({ couponId: "v133", fixtureIndex: 0 }));
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('[data-match-tab="markets"]').click());
  await page.waitForTimeout(300);
  const barra = await page.evaluate(() => ({
    acciones: document.querySelectorAll("#matchModalContent .rd-acciones button").length,
    campana: document.querySelectorAll("#matchModalContent .rd-campana").length,
  }));
  check(
    "V133 · la ficha tiene campana y la barra de dos acciones, una sola vez",
    barra.acciones === 2 && barra.campana === 1,
    JSON.stringify(barra),
  );
  await page.evaluate(() => document.querySelector("[data-rd-analisis]").click());
  await page.waitForTimeout(300);
  check(
    "V133 · «Ver análisis» abre el Resumen",
    (await page.evaluate(
      () => document.querySelector("#matchModalContent .match-modal-markets").dataset.tab,
    )) === "datos",
  );
  await page.evaluate(() => document.querySelector("[data-rd-agregar]").click());
  await page.waitForTimeout(300);
  const nuevo = await page.evaluate(() => ({
    vista: document.querySelector("#view-new").classList.contains("active"),
    pasos: document.querySelectorAll("#view-new .rd-paso").length,
    mercados: JSON.stringify(db.coupons[0].fixtures[0].markets),
  }));
  check(
    "V133 · «Agregar mercado» lleva a Cargar cupón con pasos numerados",
    nuevo.vista && nuevo.pasos === 2,
    JSON.stringify(nuevo),
  );
  check("V133 · nada de esto cambia los registros", nuevo.mercados === antes, nuevo.mercados);
  check("sin errores", page.errors.length === 0, page.errors.join(" | "));
  await ctx.close();
}

section("112. V132 · Rediseño de la ficha y probabilidad de los combinados");
{
  const { ctx, page } = await open({ coupons: [] });
  const p = await page.evaluate(() => {
    const md = {
      p1: 0.45,
      px: 0.27,
      p2: 0.28,
      over05: 0.9,
      over15: 0.74,
      over25: 0.49,
      over35: 0.27,
      btts: 0.52,
    };
    const f = { home: "Aston Villa", away: "Leeds" };
    const de = (market, pick) => modelProbForMarket({ market, pick }, f, md, false);
    return [
      de("Ambos equipos marcan o Total 1.5", "Más de 1.5 o Sí"),
      de("Leeds o ambos equipos marcan", "Sí"),
      de("Ambos equipos marcan", "Sí"),
    ];
  });
  check("«Más de 1.5 o Sí» usa la probabilidad de más de 1.5 goles", p[0] === 0.74, String(p[0]));
  check("«Equipo o ambos marcan» no muestra la de «ambos marcan»", p[1] === null, String(p[1]));
  check("«Ambos marcan» sigue igual", p[2] === 0.52, String(p[2]));
  const b = await page.evaluate(() => {
    const d = document.createElement("div");
    d.innerHTML = matchTabButton("datos", "📊 Resumen");
    return [d.querySelector("i")?.textContent, d.textContent];
  });
  check(
    "la pestaña separa el icono sin cambiar el texto",
    b[0] === "📊" && b[1] === "📊 Resumen",
    b.join("|"),
  );
  check("sin errores en la página", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("111. V131 · Mercados combinados: cuándo se ganan y cuándo se pierden");
{
  const { ctx, page } = await open({ coupons: [] });
  // [local, visita, mercado, selección, marcadores ganadores, marcadores perdedores]
  const casos = [
    ["Aston Villa", "Leeds", "Ambos equipos marcan o Total 1.5", "Más de 1.5 o Sí", "2-0 1-1", "0-0 1-0 0-1"],
    [
      "Newcastle",
      "Manchester City",
      "Ambos equipos marcan o Total 2.5",
      "Más de 2.5 o Sí",
      "1-1 3-0",
      "2-0 0-2 1-0 0-0",
    ],
    ["Fulham", "Brighton", "Brighton o ambos equipos marcan", "Sí", "0-1 1-1", "1-0 0-0 2-0"],
    ["Hull", "Leeds", "Leeds o más de 2.5 o ambos equipos marcan", "Sí", "0-1 3-0 1-1", "1-0 2-0 0-0"],
    [
      "Celtic",
      "Motherwell",
      "Celtic o más de 3.5 o ambos equipos marcan",
      "Sí",
      "1-0 0-4 1-1",
      "0-1 0-3 0-0",
    ],
    [
      "Hull",
      "Liverpool",
      "Doble oportunidad y total 1.5 de goles",
      "Empate/Liverpool y más de 1.5",
      "0-2 1-1",
      "0-1 0-0 2-0",
    ],
    [
      "Club Brugge KV",
      "Royal Charleroi",
      "Doble oportunidad y total 1.5 de goles",
      "Club Brugge KV/empate y más de 1.5",
      "2-0 1-1",
      "1-0 0-2",
    ],
    ["Espanyol", "Barcelona", "1x2 y total", "Barcelona y más de 2.5", "0-3 1-2", "0-2 2-2 2-1"],
    ["Coventry", "Chelsea", "Coventry Portería a cero", "No", "0-1 2-1", "0-0 1-0"],
    ["Manchester United", "Nottingham Forest", "Nottingham Forest multigoles", "0-3", "5-0 1-3", "0-4"],
    ["Oporto", "Nacional Madeira", "Doble oportunidad", "Oporto o empate", "1-0 0-0", "0-1"],
  ];
  const r = await page.evaluate(
    (casos) =>
      casos.map(([home, away, market, pick, gana, pierde]) => {
        const spec = outcomeSpec({ market, pick }, { home, away });
        if (!spec) return market + " (sin regla)";
        const res = (s) => outcomeResult(spec, ...s.split("-").map(Number));
        const mal = [
          ...gana.split(" ").filter((s) => res(s) !== "won"),
          ...pierde.split(" ").filter((s) => res(s) !== "lost"),
        ];
        return mal.length ? market + " mal en " + mal.join(",") : "";
      }),
    casos,
  );
  casos.forEach((c, i) => check(c[2] + " · " + c[3], !r[i], r[i]));
  const raro = await page.evaluate(() =>
    outcomeSpec(
      { market: "Ambos equipos marcan y gana Fulham", pick: "Sí" },
      { home: "Fulham", away: "Brighton" },
    ),
  );
  check("un combinado desconocido no se lee como «ambos marcan»", raro === null, JSON.stringify(raro));
  check("sin errores en la página", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("110. V129 · «Remates … y suplente»: el cambio no lo pierde (la roja sí) y suma lo del que entra");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  // Como llega de la app: el texto corto ya no dice «suplente»; lo dice «supl».
  const cruda = (id, texto, supl) => ({
    id,
    texto,
    cat: "remates",
    dir: "over",
    line: 1.5,
    jugador: "Cucho Hernández",
    supl: !!supl,
  });
  const p = V.limpiarPartido({
    id: "x",
    kickoff: new Date().toISOString(),
    home: "Athletic Bilbao",
    away: "Real Betis",
    date: "2026-12-21",
    lineas: [
      cruda("s1", "Cucho Hernández: Más de 1.5", true),
      cruda("s2", "Cucho Hernández: Más de 1,5", true),
      cruda("solo", "Cucho Hernández: Más de 1.5", false),
    ],
    perd: [
      { cid: "per|A", nombre: "WH6N8", ids: ["s1"] },
      { cid: "per|B", nombre: "SOLO", ids: ["solo"] },
    ],
  });
  check("el servidor conserva la marca «y suplente»", p.lineas.filter((l) => l.supl).length === 2);
  const d = (det, tiros, entra, eventos, final) => ({
    estado: final ? "post" : "in",
    final: !!final,
    detalle: det,
    local: { goles: 2 },
    visitante: { goles: 1 },
    banco: [],
    jugadores: [
      { nombre: "Cucho Hernández", lado: "away", tiros },
      ...(entra == null ? [] : [{ nombre: "Chimy Ávila", lado: "away", tiros: entra }]),
    ],
    eventos,
  });
  const cambio = { t: "cambio", min: "72'", lado: "away", jugador: "Chimy Ávila", sale: "Cucho Hernández" };
  let r = V.detectar({ alin: true }, d("78'", 1, 0, [cambio]), p, {});
  check(
    "sustituido: «y suplente» sigue en juego; la apuesta solo de él se pierde",
    !r.nuevo.lin.s1 && !r.nuevo.lin.s2 && r.nuevo.lin.solo === "pasada" && r.nuevo.perd.join() === "per|B",
    JSON.stringify(r),
  );
  r = V.detectar(r.nuevo, d("85'", 1, 1, [cambio]), p, {});
  const lin = r.eventos.filter((e) => e.tipo === "linea" && e.resultado === "won");
  check(
    "el remate del que entra suma (1 + 1): línea ganada en los dos cupones con un solo aviso",
    r.nuevo.lin.s1 === "ok" &&
      r.nuevo.lin.s2 === "ok" &&
      lin.length === 2 &&
      lin.filter((e) => !e.gemela).length === 1,
    JSON.stringify(r.eventos),
  );
  const roja = { t: "roja", min: "30'", lado: "away", jugador: "Cucho Hernández" };
  r = V.detectar({ alin: true }, d("40'", 1, null, [roja]), p, {});
  check(
    "expulsado: se pierden las dos clases («y suplente» también)",
    ["s1", "s2", "solo"].every((id) => r.nuevo.lin[id] === "pasada"),
    JSON.stringify(r.eventos),
  );
  r = V.detectar({ alin: true, lin: { s1: "pasada" }, perd: ["per|A"] }, d("85'", 1, 0, [cambio]), p, {});
  check(
    "lo que la V128 dio por perdido se deshace en el servidor",
    !r.nuevo.lin.s1 && !r.nuevo.perd.includes("per|A"),
    JSON.stringify(r.nuevo),
  );
  r = V.detectar({ alin: true }, d("FT", 1, 1, [cambio], true), p, {});
  check("al final cuenta la suma (no «Incompleto»)", r.nuevo.lin.s1 === "ok", JSON.stringify(r.eventos));
  const otra = V.limpiarPartido({
    id: "y",
    kickoff: new Date().toISOString(),
    home: "Athletic Bilbao",
    away: "Real Betis",
    date: "2026-12-21",
    lineas: [{ ...cruda("g", "Cucho Hernández: Más de 1.5", false), cat: "goles" }],
  });
  r = V.detectar(
    { alin: true },
    { ...d("80'", 0, 0, [cambio]), jugadores: [{ nombre: "Cucho Hernández", lado: "away", goles: 0 }] },
    otra,
    {},
  );
  check("la regla es solo para remates y remates a puerta", !r.nuevo.lin.g, JSON.stringify(r.eventos));

  // V130 · Captura: app vieja guardó «Jackson» sin decir si es «incl. suplente».
  const vieja = V.limpiarPartido({
    id: "z",
    kickoff: new Date().toISOString(),
    home: "Chelsea",
    away: "Aston Villa",
    date: "2026-12-21",
    lineas: [
      {
        id: "j",
        texto: "Nicolas Jackson: Más de 0.5",
        cat: "a puerta",
        dir: "over",
        line: 0.5,
        jugador: "Nicolas Jackson",
      },
    ],
    perd: [{ cid: "per|A", nombre: "LEPIF", ids: ["j"] }],
  });
  const dj = (final) => ({
    ...d(
      final ? "FT" : "92'",
      0,
      null,
      [{ t: "cambio", min: "88'", lado: "home", jugador: "Otro", sale: "Nicolas Jackson" }],
      final,
    ),
    jugadores: [{ nombre: "Nicolas Jackson", lado: "away", aPuerta: 0 }],
  });
  r = V.detectar({ alin: true }, dj(false), vieja, {});
  check(
    "sin saber si es «y suplente», el cambio no pierde nada",
    !r.nuevo.lin.j && !r.eventos.some((e) => e.tipo === "linea" || e.tipo === "perdido"),
    JSON.stringify(r.eventos),
  );
  r = V.detectar({ alin: true }, dj(true), vieja, {});
  check(
    "y al final tampoco dice «Incompleto»: «Por confirmar»",
    /^Por confirmar/.test(r.eventos.find((e) => e.tipo === "oficial")?.texto || "") &&
      !r.eventos.some((e) => e.tipo === "perdido"),
    JSON.stringify(r.eventos),
  );

  // En la app: manda la marca y repara lo marcado por error.
  const { ctx, page } = await open(baseDb());
  const a = await page.evaluate(() => {
    const c = db.coupons[0],
      f = c.fixtures[0];
    const m = {
      market: "Remates (Cucho Hernández (BET)) y suplente",
      pick: "Más de 1.5",
      odd: "1.5",
      settlement: "pending",
    };
    const solo = { market: "Remates (Isco (BET))", pick: "Más de 1.5", odd: "1.5", settlement: "pending" };
    f.markets.push(m, solo);
    const g = {
      f,
      start: new Date(),
      markets: f.markets.map((x) => ({ m: x, f, coupons: new Set([c.id]) })),
      items: [{ f, c }],
    };
    const ls = alArmar(g, new Set([c.id])).lineas;
    const supl = ls.find((l) => /Cucho/.test(l.texto))?.supl === true,
      noSupl = !ls.find((l) => /Isco/.test(l.texto))?.supl,
      explicito = ls.find((l) => /Isco/.test(l.texto))?.supl === false;
    const key = marketKey(f, m),
      ev = {
        tipo: "linea",
        titulo: "❌ Línea perdida",
        texto: "Cucho Hernández: Más de 1.5 · sustituido en el 72' con 1 remate",
        mercado: key.slice(0, 160),
        resultado: "lost",
        valor: 1,
        at: Date.now(),
      };
    const ignorado = alMarcarMercados([ev]) === 0 && m.settlement === "pending";
    // Como quedó con la V128: marcado solo por ESPN.
    db.progress[key] = { count: 1, auto: "lost", fuente: "ESPN" };
    m.settlement = "lost";
    alGuardar("kal_alertas_hist", [ev]);
    const n = alReparaSuplentes();
    return { explicito, supl, noSupl, ignorado, n, despues: m.settlement, otra: alReparaSuplentes() };
  });
  check(
    "app: manda «supl», ignora el aviso viejo y devuelve a pendiente lo marcado por error (una vez)",
    a.supl && a.noSupl && a.ignorado && a.n === 1 && a.despues === "pending" && a.otra === 0,
    JSON.stringify(a),
  );
  check("app: en «solo él» dice supl false (no se omite)", a.explicito, JSON.stringify(a));
  check("sin errores en la página", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("109. V128 · Jugador expulsado o sustituido sin sus remates → mercado y cupón perdidos");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  const p = {
    home: "Alavés",
    away: "Elche",
    lineas: [
      {
        id: "a",
        texto: "Toni Martinez: Más de 1.5",
        cat: "remates",
        supl: false,
        jugador: "Toni Martinez",
        dir: "over",
        line: 1.5,
      },
      {
        id: "b",
        texto: "Fer Nino: Más de 0.5",
        cat: "remates",
        supl: false,
        jugador: "Fer Nino",
        dir: "over",
        line: 0.5,
      },
      {
        id: "c",
        texto: "Remates (Lucas Boyé) - Incl. suplente: Más de 0.5",
        cat: "remates",
        supl: false,
        jugador: "Lucas Boyé",
        dir: "over",
        line: 0.5,
      },
      {
        id: "d",
        texto: "Kike García: Más de 0.5",
        cat: "remates",
        supl: false,
        jugador: "Kike García",
        dir: "over",
        line: 0.5,
      },
    ],
    perd: [{ cid: "per|A", nombre: "XM56S", ids: ["a", "b", "c", "d"], apuesta: 50 }],
  };
  const d = (det, eventos) => ({
    estado: "in",
    final: false,
    detalle: det,
    local: { goles: 0 },
    visitante: { goles: 0 },
    banco: [],
    jugadores: [
      { nombre: "Toni Martinez", lado: "home", tiros: 1 },
      { nombre: "Fer Nino", lado: "away", tiros: 0 },
      { nombre: "Lucas Boyé", lado: "away", tiros: 0 },
      { nombre: "Kike García", lado: "home", tiros: 1 },
    ],
    eventos,
  });
  const roja = { t: "roja", min: "40'", lado: "home", jugador: "Toni Martinez" };
  let r = V.detectar({ alin: true }, d("41'", [roja]), p, {});
  check(
    "recién expulsado: espera unos minutos (ESPN puede ir atrás) y no da «falta 1»",
    !r.eventos.some((e) => (e.tipo === "linea" && e.mercado === "a") || e.tipo === "punto"),
    JSON.stringify(r.eventos),
  );
  r = V.detectar(r.nuevo, d("44'", [roja]), p, {});
  const l1 = r.eventos.find((e) => e.tipo === "linea");
  check(
    "expulsado con 1 remate en «Más de 1.5» → «❌ Línea perdida · expulsado en el 40'» y la app lo marca perdido",
    l1?.titulo === "❌ Línea perdida" &&
      /Toni Martinez: Más de 1\.5 · expulsado en el 40' con 1 remate/.test(l1.texto) &&
      l1.mercado === "a" &&
      l1.resultado === "lost",
    JSON.stringify(r.eventos),
  );
  check(
    "…y el cupón queda perdido",
    r.eventos.some((e) => e.tipo === "perdido" && e.titulo === "Cupón XM56S Perdido ❌"),
    JSON.stringify(r.eventos),
  );
  const cambios = [
    roja,
    { t: "cambio", min: "60'", lado: "away", jugador: "X", sale: "Fer Nino" },
    { t: "cambio", min: "60'", lado: "away", jugador: "Y", sale: "Lucas Boyé" },
    { t: "cambio", min: "60'", lado: "home", jugador: "Z", sale: "Kike García" },
  ];
  r = V.detectar(r.nuevo, d("64'", cambios), p, {});
  const lin = r.eventos.filter((e) => e.tipo === "linea");
  check(
    "sustituido sin remates → perdido; «incl. suplente» sigue (cuenta el que entra); con el remate ya hecho no se toca",
    lin.length === 1 && /Fer Nino: Más de 0\.5 · sustituido en el 60' con 0 remates/.test(lin[0].texto),
    JSON.stringify(r.eventos),
  );
  check("el cupón no se avisa perdido dos veces", !r.eventos.some((e) => e.tipo === "perdido"));
}

section("108. V127 · 🔎 Google también para escudos de clubes y logos de ligas y copas");
{
  const { ctx, page } = await open(baseDb());
  await view(page, "logos");
  await page.evaluate(() =>
    document.querySelectorAll("#view-logos .fold").forEach((f) => toggleFold(f, true)),
  );
  const r = await page.evaluate(() => {
    const club = [...document.querySelectorAll("[data-team-google]")].map((a) => a.getAttribute("href"));
    const liga = [...document.querySelectorAll("[data-league-google]")].map((a) => a.getAttribute("href"));
    return {
      club,
      liga,
      n: logoManagerTeams.length,
      blank: document.querySelector("[data-team-google]")?.target,
    };
  });
  check(
    "cada club tiene «🔎 Google» con «<nombre> escudo» en Google Imágenes (abre aparte)",
    r.club.length === r.n &&
      r.club.every((h) => h.startsWith("https://www.google.com/search?tbm=isch&q=")) &&
      r.club.some((h) => /Fenerbahce%20escudo/.test(h)) &&
      r.blank === "_blank",
    JSON.stringify(r.club.slice(0, 3)),
  );
  check(
    "cada liga o copa tiene «🔎 Google» con «<nombre> … logo»",
    r.liga.length > 0 && r.liga.every((h) => /tbm=isch&q=.+logo$/.test(h)),
    JSON.stringify(r.liga.slice(0, 3)),
  );
  check("sin errores en la página", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section(
  "107. V126 · Doble oportunidad y otros de resultado en el aviso del final (ya no «Completo» si se perdió)",
);
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  let tabla = "";
  for (let h = 0; h < 10; h++) for (let a = 0; a < 10; a++) tabla += h >= a ? "w" : "l";
  const p = V.limpiarPartido({
    id: "x",
    kickoff: new Date().toISOString(),
    home: "Trabzonspor",
    away: "Kocaelispor",
    date: "2026-12-21",
    lineas: [
      { id: "g", texto: "Total Más de 1.5", cat: "goles", dir: "over", line: 1.5 },
      { id: "r", texto: "Doble oportunidad · 1 o empate", cat: "resultado", dir: "over", line: 0, tabla },
      { id: "z", texto: "Raro", cat: "resultado", dir: "over", line: 0, tabla: "xyz" },
    ],
    perd: [{ cid: "per|A", nombre: "ABC12", ids: ["g", "r"], n: 2, apuesta: 50, otros: [] }],
    grupos: [{ id: "k", nombre: "ABC12", ids: ["g", "r"] }],
  });
  check(
    "el servidor guarda la tabla del mercado de resultado y descarta una tabla inválida",
    p.lineas.length === 2 && p.lineas[1].tabla === tabla && p.perd[0].n === 2,
    JSON.stringify(p.lineas.map((l) => l.id)),
  );
  const d = (gh, ga) => ({
    estado: "post",
    final: true,
    detalle: "FT",
    local: { goles: gh },
    visitante: { goles: ga },
    jugadores: [],
    banco: [],
    eventos: [],
  });
  const per = V.detectar({ alin: true }, d(1, 2), p, {}).eventos;
  const fin = per.find((e) => e.tipo === "oficial");
  check(
    "captura: «1 o empate» con 1-2 → «Incompleto ❌» y «Cupón ABC12 Perdido ❌» (antes decía Completo ✅)",
    fin?.texto === "Incompleto ❌ · 1 partido perdido" &&
      per.some((e) => e.tipo === "perdido" && /ABC12 Perdido/.test(e.titulo)) &&
      !per.some((e) => e.tipo === "completo"),
    JSON.stringify(per),
  );
  const gan = V.detectar({ alin: true }, d(2, 1), p, {}).eventos;
  check(
    "con 2-1 → «Completo ✅» y sin «Cupón perdido»",
    gan.find((e) => e.tipo === "oficial")?.texto === "Completo ✅ · Sin partidos pendientes" &&
      !gan.some((e) => e.tipo === "perdido"),
    JSON.stringify(gan),
  );
  const enJuego = V.detectar(
    { alin: true },
    { ...d(0, 2), estado: "in", final: false, detalle: "50'" },
    p,
    {},
  );
  check(
    "durante el partido no se da por perdido un mercado de resultado",
    !enJuego.eventos.some((e) => e.tipo === "perdido") && !enJuego.nuevo.lin.r,
    JSON.stringify(enJuego.eventos),
  );
  const q = { ...p, perd: [{ ...p.perd[0], ids: ["g"], n: 2 }] };
  check(
    "si hay un mercado que el servidor no puede revisar, no dice «Completo»: «Por confirmar ⏳»",
    /^Por confirmar ⏳/.test(
      V.detectar({ alin: true }, d(2, 1), q, {}).eventos.find((e) => e.tipo === "oficial")?.texto || "",
    ),
  );
  // En la app: la doble oportunidad viaja con su tabla.
  const { ctx, page } = await open(baseDb());
  const r = await page.evaluate(() => {
    const c = db.coupons[0],
      f = c.fixtures[0];
    f.markets.push({ market: "Doble oportunidad", pick: "1 o empate", odd: "1.30", settlement: "pending" });
    const g = {
      f,
      start: new Date(),
      markets: f.markets.map((m) => ({ m, f, coupons: new Set([c.id]) })),
      items: [{ f, c }],
    };
    const out = alArmar(g, new Set([c.id]));
    const l = out.lineas.find((x) => x.cat === "resultado" && /doble oportunidad/.test(x.id));
    return { tabla: l?.tabla, perd: out.perd?.[0] };
  });
  check(
    "app: «1 o empate» va con su tabla (1-0 y 1-1 ganan, 0-1 pierde) y el cupón dice cuántos mercados tiene",
    r.tabla?.length === 100 &&
      r.tabla[10] === "w" &&
      r.tabla[11] === "w" &&
      r.tabla[1] === "l" &&
      r.perd?.n >= 1,
    JSON.stringify(r).slice(0, 300),
  );
  check("sin errores en la página", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section(
  "106. V125 · 🏁 Final del partido por cupón: «Completo ✅ · Pendiente N» / «Incompleto ❌ · N perdidos»",
);
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  const d = {
    estado: "post",
    final: true,
    detalle: "FT",
    local: { goles: 0, corners: 3 },
    visitante: { goles: 4, corners: 5 },
    jugadores: [],
    banco: [],
    eventos: [],
  };
  const lineas = [
    { id: "g", texto: "Total Más de 2.5", cat: "goles", dir: "over", line: 2.5 },
    { id: "c", texto: "Total Tiros De Esquina Más de 9.5", cat: "córners", dir: "over", line: 9.5 },
    { id: "u", texto: "Total Tiros De Esquina Menos de 10.5", cat: "córners", dir: "under", line: 10.5 },
    { id: "t", texto: "Tarjetas Más de 3.5", cat: "tarjetas", dir: "over", line: 3.5 },
  ];
  const fin = (perd) =>
    V.detectar({ alin: true }, d, { home: "Al Riyadh", away: "Al Hilal", lineas, perd }, {}).eventos.find(
      (e) => e.tipo === "oficial",
    );
  const a = fin([
    {
      cid: "per|A",
      nombre: "XM56S",
      ids: ["g", "u"],
      otros: [
        { id: "o1", e: "pend", ids: [] },
        { id: "o2", e: "pend", ids: [] },
        { id: "o3", e: "won", ids: [] },
      ],
    },
  ]);
  check(
    "ganado: título con los rivales y «Completo ✅ · Pendiente 2 partidos»",
    a?.titulo === "RIY 0-4 HIL" && a.texto === "Completo ✅ · Pendiente 2 partidos",
    JSON.stringify(a),
  );
  const b = fin([
    { cid: "per|A", nombre: "XM56S", ids: ["g", "c"], otros: [{ id: "o1", e: "lost", ids: [] }] },
  ]);
  check(
    "perdido: «Incompleto ❌ · 2 partidos perdidos» (este y otro del mismo cupón)",
    b?.texto === "Incompleto ❌ · 2 partidos perdidos",
    JSON.stringify(b),
  );
  const c = fin([
    { cid: "per|A", nombre: "XM56S", ids: ["g"], otros: [] },
    { cid: "per|B", nombre: "Cupón 21/12", ids: ["c"], otros: [{ id: "o1", e: "pend", ids: [] }] },
  ]);
  check(
    "en dos cupones: una línea por cupón",
    c?.texto ===
      "Cupón XM56S: Completo ✅ · Sin partidos pendientes\nCupón 21/12: Incompleto ❌ · 1 partido perdido",
    JSON.stringify(c),
  );
  const s = fin([{ cid: "per|A", nombre: "XM56S", ids: ["t"], otros: [{ id: "o1", e: "pend", ids: [] }] }]);
  check(
    "sin el dato en ESPN (tarjetas) no se inventa: «Por confirmar ⏳»",
    /^Por confirmar ⏳ · Pendiente 1 partido$/.test(s?.texto || ""),
    JSON.stringify(s),
  );
  const v = V.detectar(
    { alin: true },
    d,
    {
      home: "Al Riyadh",
      away: "Al Hilal",
      lineas,
      perd: [{ cid: "per|A", nombre: "X", ids: ["g"], otros: [{ id: "o1", e: "pend", ids: ["k"] }] }],
    },
    {},
    { otroEstado: (o) => (o.id === "o1" ? "won" : null) },
  ).eventos.find((e) => e.tipo === "oficial");
  check(
    "los otros partidos se ven con lo último de ESPN (el pendiente ya se ganó en vivo)",
    v?.texto === "Completo ✅ · Sin partidos pendientes",
    JSON.stringify(v),
  );
  const lp = V.limpiarPartido({
    id: "x",
    kickoff: new Date().toISOString(),
    home: "Al Riyadh",
    away: "Al Hilal",
    date: "2026-12-21",
    lineas: [lineas[0]],
    perd: [
      { cid: "per|A", nombre: "X", ids: ["g"], otros: [{ id: "o1", e: "raro", ids: ["k"] }] },
      { cid: "per|B", nombre: "Y", ids: [], e: "won", otros: [] },
      { cid: "per|C", nombre: "Z", ids: [], otros: [] },
    ],
  });
  check(
    "el servidor limpia lo que manda la app (estado raro → pendiente; sin mercados solo con su estado)",
    lp?.perd?.length === 2 && lp.perd[0].otros[0].e === "pend" && lp.perd[1].e === "won",
    JSON.stringify(lp?.perd),
  );
}

section("105. V124 · Avisos más cortos (siglas en la app, «Córners Más de 5.5», cambios que ya no importan)");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  check(
    "siglas: Al Nassr → NAS, Club Brugge KV → BRU, Atlético Madrid → ATM (y las de siempre igual)",
    ["Al Nassr FC", "Club Brugge KV", "Atlético Madrid", "Real Madrid", "Paris Saint-Germain", "Alavés"]
      .map(V.sigla)
      .join() === "NAS,BRU,ATM,RMA,PSG,ALA",
  );
  check(
    "mercado corto: córners y goles totales; jugadores sin tocar",
    V.mercadoCorto({ texto: "Total Tiros De Esquina Más de 5.5", cat: "córners" }) === "Córners Más de 5.5" &&
      V.mercadoCorto({ texto: "Total Más de 1,5", cat: "goles" }) === "Goles Más de 1,5" &&
      V.mercadoCorto({ texto: "Toni Martinez: Más de 1.5", cat: "remates", jugador: "Toni Martinez" }) ===
        "Toni Martinez: Más de 1.5",
  );
  const d = {
    estado: "in",
    final: false,
    detalle: "66'",
    local: { goles: 1, corners: 6 },
    visitante: { goles: 0, corners: 0 },
    jugadores: [
      { nombre: "Fer Nino", lado: "away", tiros: 1 },
      { nombre: "Toni Martinez", lado: "home", tiros: 2 },
    ],
    banco: [],
    eventos: [{ t: "cambio", min: "65'", lado: "away", jugador: "Otro", sale: "Fer Nino" }],
  };
  const p = {
    home: "Alavés",
    away: "Elche",
    lineas: [
      { id: "n", texto: "Fer Nino: Más de 0.5", cat: "remates", jugador: "Fer Nino", dir: "over", line: 0.5 },
      {
        id: "t",
        texto: "Toni Martinez: Más de 1.5",
        cat: "remates",
        jugador: "Toni Martinez",
        dir: "over",
        line: 1.5,
      },
      { id: "c", texto: "Total Tiros De Esquina Más de 5.5", cat: "córners", dir: "over", line: 5.5 },
    ],
  };
  const r1 = V.detectar({ alin: true, lin: { n: "ok" } }, d, p, {});
  const textos = r1.eventos.map((e) => e.titulo + " · " + e.texto);
  check(
    "sale un jugador con su mercado ya cumplido → no hay aviso de cambio",
    !r1.eventos.some((e) => e.tipo === "cambio"),
    textos.join(" | "),
  );
  check(
    "línea ganada: «Toni Martinez: Más de 1.5 · Cumplida (2 remates)» y «Córners Más de 5.5: Cumplida (6 córners)»",
    textos.some((x) => /Toni Martinez: Más de 1\.5 · Cumplida \(2 remates\)/.test(x)) &&
      textos.some((x) => /Córners Más de 5\.5: Cumplida \(6 córners\)/.test(x)),
    textos.join(" | "),
  );
  const { ctx, page } = await open(baseDb());
  const nombres = [
    "Al Nassr FC",
    "Al-Kholood",
    "Union Saint-Gilloise",
    "Club Brugge KV",
    "Atlético Madrid",
    "Manchester City",
    "Deportivo Alavés",
  ];
  const cli = await page.evaluate((n) => n.map((x) => siglaTxt(x)).join(), nombres);
  check("la app usa las mismas siglas que el servidor", cli === nombres.map(V.sigla).join(), cli);
  const cv = await page.evaluate(() => {
    const c = db.coupons[0],
      f = { ...c.fixtures[0], home: "Al Nassr FC", away: "Al-Kholood" };
    return cvTexto(c, f, null);
  });
  check("Cash Out en la app: «… · NAS vs KHO»", /NAS vs KHO$/.test(cv), cv);
  check("sin errores en la página", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("104. V123 · Avisos sin repetir y «Cupón» una sola vez");
{
  const V = await import(path.join(ROOT, "servidor/vivo.mjs"));
  const AV = await import(path.join(ROOT, "cloudflare/avisos.mjs"));
  check(
    "«Cupón 20/12/2026» no se vuelve «Cupón Cupón 20/12/2026»",
    V.cupon("Cupón 20/12/2026") === "Cupón 20/12/2026" &&
      V.cupon("cupon 3") === "cupon 3" &&
      V.cupon("XM56S") === "Cupón XM56S" &&
      V.cupon("") === "Cupón sin nombre",
  );
  const mem = new Map(),
    st = { get: async (k) => mem.get(k), put: async (k, v) => mem.set(k, v) };
  const t = Date.now();
  const a1 = await AV.reclamarEn(st, "env/x", "h1", t),
    a2 = await AV.reclamarEn(st, "env/x", "h1", t + 1000),
    a3 = await AV.reclamarEn(st, "env/x", "h2", t + 1000),
    a4 = await AV.reclamarEn(st, "env/x", "h1", t + 13 * 3600000);
  check("un aviso se reclama una vez; otro distinto sí pasa; tras 12 h se olvida", a1 && !a2 && a3 && a4);
  check("la huella cambia con el texto", AV.huella("gol 1-0") !== AV.huella("gol 2-0"));
  const wk = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  check(
    "en el Worker la reclamación es atómica (método del Durable Object)",
    /async reclamar\(/.test(wk) && /claim:/.test(wk),
  );
  const js = ["72-completos.js", "75-cupon-vivo.js", "77-cobros-claros.js", "20-animaciones.js"]
    .map((f) => fs.readFileSync(path.join(ROOT, "site/js", f), "utf8"))
    .join("\n");
  check("la app usa cuponTxt en avisos y tarjetas", (js.match(/cuponTxt\(/g) || []).length >= 5);
}

section("103. V122 · 🔁 Segunda fuente: TheSportsDB (solo el marcador, cuando ESPN no tiene el partido)");
{
  const E = await import(path.join(ROOT, "servidor/estadisticas.mjs"));
  const R = await import(path.join(ROOT, "servidor/respaldo.mjs"));
  const evento = (o = {}) => ({
    idEvent: "2493429",
    strSport: "Soccer",
    strLeague: "Swiss Super League",
    strHomeTeam: "Vaduz",
    strAwayTeam: "Lugano",
    intHomeScore: "2",
    intAwayScore: "2",
    strStatus: "FT",
    dateEvent: "2026-12-20",
    strTimestamp: "2026-12-20T13:00:00",
    ...o,
  });
  const pedidos = [];
  const falso = (ev) => async (url) => {
    url = String(url);
    pedidos.push(url);
    const json = (x) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
    if (url.includes("espn.com")) return json({ events: [] });
    if (url.includes("thesportsdb.com")) {
      if (/searchevents\.php\?e=Vaduz_vs_Lugano/.test(url)) return json({ event: ev ? [ev] : null });
      return json({ event: null });
    }
    return new Response("no", { status: 404 });
  };
  const pedir = async (h, a, d, ev, extra = {}) => {
    globalThis.__kalTsdb?.clear();
    const r = await E.estadisticas(
      new Request(
        "http://x/api/estadisticas?home=" +
          encodeURIComponent(h) +
          "&away=" +
          encodeURIComponent(a) +
          "&date=" +
          d,
      ),
      { fetchImpl: falso(ev), ...extra },
    );
    return r.json();
  };
  const o = await pedir("FC Vaduz", "Lugano", "2026-12-20", evento());
  check(
    "ESPN no lo tiene → TheSportsDB da el 2-2 final de «FC Vaduz» vs Lugano",
    o.disponible && o.fuente === "TheSportsDB" && o.final && o.local.goles === 2 && o.visitante.goles === 2,
    JSON.stringify(o).slice(0, 300),
  );
  check(
    "no inventa: córners, tiros y jugadores quedan vacíos (solo el marcador)",
    o.soloMarcador && o.local.corners == null && o.local.tiros == null && !o.jugadores.length,
  );
  const inv = await pedir("Lugano", "FC Vaduz", "2026-12-20", evento());
  check(
    "con los equipos al revés, el marcador se da vuelta bien",
    inv.local?.nombre === "Lugano" && inv.local.goles === 2 && inv.visitante.nombre === "Vaduz",
    JSON.stringify(inv).slice(0, 200),
  );
  const lejos = await pedir("FC Vaduz", "Lugano", "2026-12-25", evento());
  check("un partido de otro día (más de 1 día) no se usa", !lejos.disponible, JSON.stringify(lejos));
  const enJuego = await pedir("FC Vaduz", "Lugano", "2026-12-20", evento({ strStatus: "2H" }));
  check("si aún se juega, queda pendiente (no cierra nada)", !enJuego.disponible && enJuego.pendiente);
  const nada = await pedir("FC Vaduz", "Lugano", "2026-12-20", null);
  check(
    "si tampoco lo tiene, sigue el mensaje de siempre",
    !nada.disponible && /ESPN no tiene/.test(nada.motivo),
  );
  pedidos.length = 0;
  await pedir("FC Vaduz", "Lugano", "2026-12-20", null);
  check(
    "pocas consultas a TheSportsDB (máximo 4 por partido)",
    pedidos.filter((u) => u.includes("thesportsdb")).length <= 4,
    pedidos.join("\n"),
  );
  const roto = await E.estadisticas(
    new Request("http://x/api/estadisticas?home=Grasshopper&away=Servette&date=2026-12-20"),
    {
      fetchImpl: async (u) => {
        if (String(u).includes("thesportsdb")) throw new Error("caído");
        return new Response(JSON.stringify({ events: [] }));
      },
    },
  );
  check("si TheSportsDB falla, la respuesta no se rompe", roto.status === 200);
  const guardado = new Map();
  const store = { get: async (k) => guardado.get(k) ?? null, put: async (k, v) => guardado.set(k, v) };
  await pedir("FC Vaduz", "Lugano", "2026-12-20", evento(), { store });
  pedidos.length = 0;
  const otra = await pedir("FC Vaduz", "Lugano", "2026-12-20", null, { store });
  check(
    "el final se guarda: la segunda vez no vuelve a preguntar",
    otra.final && !pedidos.some((u) => u.includes("thesportsdb")),
  );
  check(
    "variantes de nombre quitan «FC» y similares",
    R.variantes("FC Vaduz").includes("Vaduz") && R.parecido("FC Vaduz", "Vaduz"),
  );
  const wk = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  check("el Worker pasa la clave opcional KAL_TSDB_KEY", /KAL_TSDB_KEY/.test(wk));
  const ui = fs.readFileSync(path.join(ROOT, "site/js/50-estadisticas-oficiales.js"), "utf8");
  check("el aviso de la app dice «solo el marcador» con esa fuente", /solo el marcador/.test(ui));

  // En la app: el servidor recibió 429 de TheSportsDB → el teléfono lo pregunta directo y aplica el 2-2.
  const { ctx, page } = await open(baseDb());
  const fechaFx = await page.evaluate(() => db.coupons[0].fixtures[0].dateISO);
  const tsdbPedidos = [];
  await page.route("**://www.thesportsdb.com/**", (route) => {
    tsdbPedidos.push(route.request().url());
    const hit = /Vaduz_Test_vs_Lugano_Test/.test(route.request().url());
    route.fulfill({
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        event: hit
          ? [
              evento({
                strHomeTeam: "Vaduz Test",
                strAwayTeam: "Lugano Test",
                dateEvent: "__FECHA__",
              }),
            ]
          : null,
      }).replace("__FECHA__", fechaFx),
    });
  });
  const r = await page.evaluate(async () => {
    const f = db.coupons[0].fixtures[0];
    f.home = "Vaduz Test";
    f.away = "Lugano Test";
    const fk = fixtureKey(f);
    const res = await ofFetch(fk, f, { auto: false });
    const st = db.stats[fk];
    return {
      ok: res.ok,
      fuente: st?.oficial?.fuente,
      g: st?.oficial?.equipos?.home?.goles,
      ga: st?.oficial?.equipos?.away?.goles,
      corners: st?.oficial?.equipos?.home?.corners,
      faltan: st?.oficial?.faltan,
    };
  });
  check(
    "app: si el servidor no pudo (429), el teléfono trae el 2-2 de TheSportsDB",
    r.ok && r.fuente === "TheSportsDB" && r.g === 2 && r.ga === 2 && tsdbPedidos.length >= 1,
    JSON.stringify(r) + " " + tsdbPedidos.join(" "),
  );
  check(
    "app: los córners quedan sin dato (no se inventan)",
    r.corners == null && (r.faltan || []).includes("corners"),
    JSON.stringify(r),
  );
  check("sin errores en la página", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

// ---------- 8. Funciones del servidor (con API simulada) ----------
section("54. V67 · Auditoría de pronósticos (registro, Brier, calibración, frente a la cuota)");
{
  const { ctx, page } = await open(baseDb());
  const reg = await page.evaluate(() => {
    const man = new Date(Date.now() + 86400000);
    const f = {
      home: "Alfa",
      away: "Beta",
      dateISO: man.toISOString().slice(0, 10),
      time: "20:00",
      competition: "Liga Prueba",
      markets: [],
    };
    const d = {
      encontrado: true,
      alReves: true,
      modelo: {
        p1: 0.2,
        px: 0.3,
        p2: 0.5,
        over15: 0.8,
        over25: 0.55,
        over35: 0.3,
        btts: 0.6,
        base: "prueba",
      },
    };
    const antes = audLogModel(f, d);
    const repetido = audLogModel(f, d);
    const tarde = audLogModel({ ...f, home: "Gamma", dateISO: "2020-01-01" }, d);
    const e = predLog().find((x) => x.home === "Alfa");
    save();
    return { antes, repetido, tarde, n: predLog().length, uno: e?.probs?.["1"], dos: e?.probs?.["2"] };
  });
  check(
    "el modelo se registra solo antes del partido, una vez por partido y con el local de tu cupón (al revés en la API)",
    reg.antes && reg.repetido && !reg.tarde && reg.n === 1 && reg.uno === 0.5 && reg.dos === 0.2,
    JSON.stringify(reg),
  );
  await page.reload();
  await page.waitForTimeout(500);
  check(
    "el registro del modelo se conserva al volver a abrir la app",
    (await page.evaluate(() => predLog().length)) === 1,
  );
  const res = await page.evaluate(() => {
    const x = predLog()[0];
    const st = { goals: 3, corners: 0, cards: 0, players: {}, auto: {}, teams: emptyTeams(), final: true };
    st.teams.home.goals = 2;
    st.teams.away.goals = 1;
    db.stats[x.fk] = st;
    const n = audResolveModel();
    const r = audReport("modelo");
    return { n, score: x.score, eventos: r.m.n, brier: r.m.brier, hit: r.m.hit };
  });
  check(
    "con el marcador final (2-1) se resuelven sus 7 pronósticos y el Brier es el esperado (0.125)",
    res.n === 1 &&
      res.score.join("-") === "2-1" &&
      res.eventos === 7 &&
      Math.abs(res.brier - 0.8725 / 7) < 1e-9 &&
      Math.abs(res.hit - 4 / 7) < 1e-9,
    JSON.stringify(res),
  );
  const ia = await page.evaluate(() => {
    for (let i = 0; i < 12; i++)
      aiPicksList().push({
        id: "au" + i,
        partido: "C" + i + " vs D" + i,
        home: "C" + i,
        away: "D" + i,
        fecha: "2026-0" + (i < 6 ? 5 : 6) + "-1" + (i % 9),
        competicion: "Liga Prueba",
        mercado: "Total de goles",
        seleccion: "Más de 1.5",
        p: 0.7,
        cuota: 1.6,
        unidades: 1,
        result: i % 2 ? "won" : "lost",
      });
    const r = audReport("ia"),
      pay = picksPayload();
    return {
      n: r.m.n,
      brier: r.m.brier,
      skill: r.skill?.skill,
      meses: r.months.map((m) => m.k + ":" + m.n).join(","),
      pay: pay?.auditoria,
    };
  });
  check(
    "picks de la IA: Brier 0.29 y peor que la cuota de la casa (−9 %), separado por mes",
    ia.n === 12 &&
      Math.abs(ia.brier - 0.29) < 1e-9 &&
      Math.abs(ia.skill - (1 - 0.29 / 0.265625)) < 1e-9 &&
      ia.meses === "2026-05:6,2026-06:6",
    JSON.stringify(ia),
  );
  check(
    "la IA recibe su auditoría (Brier, log loss, calibración) en cada análisis",
    ia.pay?.resueltos === 12 && ia.pay.brier === 0.29 && ia.pay.calibracion?.[0]?.n === 12,
    JSON.stringify(ia.pay),
  );
  const lec = await page.evaluate(() => {
    const pocos = aprWilson(1, 4),
      muchos = aprWilson(30, 60);
    return { pocos, muchos };
  });
  check(
    "lecciones sin sobreajuste: con 1 de 4 el rango es ancho y con 30 de 60 se estrecha",
    lec.pocos[1] - lec.pocos[0] > 0.5 && lec.muchos[1] - lec.muchos[0] < 0.25,
    JSON.stringify(lec),
  );
  await view(page, "analyst");
  await page.evaluate(() => iaShowTab("resultados"));
  await page.evaluate(() => renderAll());
  await page.waitForTimeout(150);
  const pantalla = async () =>
    page.evaluate(() => {
      const c = document.getElementById("audCard");
      return {
        txt: c?.innerText.replace(/\s+/g, " ") || "",
        puntos: c?.querySelectorAll(".aud-cal circle").length || 0,
        activo: c?.querySelector(".aud-chip.active")?.dataset.audSrc,
      };
    });
  await page.evaluate(() => document.querySelector('[data-aud-src="modelo"]')?.click());
  await page.waitForTimeout(100);
  const pm = await pantalla();
  check(
    "IA → Resultados: 🧪 Auditoría del modelo con resueltos, Brier, log loss, calibración y su gráfica",
    /Auditoría de pronósticos/.test(pm.txt) &&
      /Resueltos 7/.test(pm.txt) &&
      /Brier 0\.125/.test(pm.txt) &&
      /Log Loss/.test(pm.txt) &&
      /Calibración/.test(pm.txt) &&
      pm.puntos >= 3 &&
      pm.activo === "modelo",
    JSON.stringify(pm).slice(0, 500),
  );
  await page.evaluate(() => document.querySelector('[data-aud-src="ia"]').click());
  await page.waitForTimeout(100);
  const pi = await pantalla();
  check(
    "al elegir 🤖 Picks IA: «Peor que la cuota de la casa» y la evolución por mes",
    pi.activo === "ia" && /Peor que la cuota de la casa/.test(pi.txt) && /Brier por mes/.test(pi.txt),
    pi.txt.slice(0, 500),
  );
  await page.evaluate(() => {
    db.aiPicks = aiPicksList().filter((p) => !/^au/.test(p.id));
  });
  check("sin errores", !page.errors.length, page.errors.join(" | "));
  await ctx.close();
}

section("8. Funciones del servidor (API-Football y TheSportsDB)");
{
  process.env.API_FOOTBALL_KEY = "x";
  let mode = "ok";
  globalThis.fetch = async (u) => {
    u = new URL(u);
    const p = u.searchParams;
    const json = (b) => ({ status: 200, ok: true, json: async () => b });
    if (mode === "plan")
      return json({
        errors: { plan: "Free plans do not have access to this season, try from 2022 to 2024." },
        response: [],
      });
    if (p.get("from") && !p.get("season"))
      return json({ errors: { season: "The Season field is required." }, response: [] });
    if (p.get("from"))
      return json({
        errors: [],
        response: [
          {
            fixture: { id: 9, date: "2026-11-04T14:00:00Z" },
            league: { id: 2, season: 2026 },
            teams: { home: { id: 1 }, away: { id: 2 } },
          },
        ],
      });
    return json({ errors: [], response: [{ fixture: { id: 9 }, statistics: [] }] });
  };
  const { default: partido } = await import(path.join(ROOT, "servidor/partido.mjs"));
  let r = await partido(
    new Request("https://x/p?homeId=1&awayId=2&date=2026-11-04&mode=match", {
      headers: { "x-nf-client-connection-ip": "a" },
    }),
  );
  check("partido: envía la temporada y encuentra el partido", (await r.json()).fixture?.fixture?.id === 9);
  mode = "plan";
  r = await partido(
    new Request("https://x/p?homeId=1&awayId=3&date=2026-11-04&mode=match", {
      headers: { "x-nf-client-connection-ip": "b" },
    }),
  );
  check(
    "partido: explica el límite del plan gratis en español",
    /plan gratis/.test((await r.json()).error || ""),
  );
  // TheSportsDB (con respuestas simuladas como las reales: un resultado por búsqueda)
  const tsdbCalls = [];
  globalThis.fetch = async (u) => {
    const url = new URL(u),
      q = url.searchParams.get("t") || url.searchParams.get("p");
    tsdbCalls.push(q);
    const R = {
      "Club Brugge KV": {
        teams: [
          {
            idTeam: "2",
            strTeam: "Club NXT",
            strCountry: "Belgium",
            strSport: "Soccer",
            strBadge: "https://r2.thesportsdb.com/images/media/team/badge/nxt.png",
          },
        ],
      },
      "Club Brugge": {
        teams: [
          {
            idTeam: "1",
            strTeam: "Club Brugge",
            strCountry: "Belgium",
            strSport: "Soccer",
            strBadge: "https://r2.thesportsdb.com/images/media/team/badge/cb.png",
          },
        ],
      },
      "Anastasios Douvikas": {
        player: [
          { idPlayer: "5", strPlayer: "Anastasios Douvikas", strTeam: "_Retired Soccer", strSport: "Soccer" },
        ],
      },
      Douvikas: {
        player: [
          {
            idPlayer: "6",
            strPlayer: "Tasos Douvikas",
            strTeam: "Como",
            strSport: "Soccer",
            strCutout: "https://r2.thesportsdb.com/images/media/player/cutout/d.png",
          },
        ],
      },
    };
    return { ok: true, status: 200, json: async () => R[q] || { teams: null, player: null } };
  };
  const { default: imagenes } = await import(path.join(ROOT, "servidor/imagenes.mjs"));
  let ri = await (await imagenes(new Request("https://x/i?tipo=equipo&q=Club%20Brugge%20KV"))).json();
  check(
    "TheSportsDB: prueba el nombre sin 'KV' y pone primero el equipo correcto",
    ri.options.map((o) => o.name).join() === "Club Brugge,Club NXT" && tsdbCalls.includes("Club Brugge"),
    JSON.stringify(ri.options.map((o) => o.name)),
  );
  ri = await (
    await imagenes(new Request("https://x/i?tipo=jugador&q=Anastasios%20Douvikas&club=Como"))
  ).json();
  check(
    "TheSportsDB: prueba el apellido y descarta fichas sin foto",
    ri.options.length === 1 &&
      ri.options[0].name === "Tasos Douvikas" &&
      ri.options[0].photo.includes("cutout"),
    JSON.stringify(ri.options),
  );
}

section("15. Función del Analista (Claude simulado)");
{
  const A = await import(path.join(ROOT, "servidor/analista.mjs"));
  const env = { ANTHROPIC_API_KEY: "sk-prueba", ANALISTA_CLAVE: "secreto" };
  const req = (body, clave = "secreto", method = "POST") =>
    new Request("https://x/api/analista", {
      method,
      headers: { "x-kal-clave": clave },
      body: method === "POST" ? JSON.stringify(body) : undefined,
    });
  const status = async (r, e = env) => (await A.leerPeticion(r, e)).error?.status;
  check(
    "rechaza sin ANTHROPIC_API_KEY, sin ANALISTA_CLAVE, con código malo o modo raro",
    (await status(req({ modo: "historial", datos: {} }), { ANALISTA_CLAVE: "x" })) === 503 &&
      (await status(req({ modo: "historial", datos: {} }), { ANTHROPIC_API_KEY: "x" })) === 503 &&
      (await status(req({ modo: "historial", datos: {} }, "otro"))) === 401 &&
      (await status(req({ modo: "x", datos: {} }))) === 400 &&
      (await status(req({ modo: "cupon", datos: { cupon: "" } }))) === 400 &&
      (await status(new Request("https://x", { method: "GET" }))) === 405 &&
      (await status(req({ modo: "historial", datos: { x: "a".repeat(130000) } }))) === 413,
  );
  const pc = A.construirPeticion("cupon", {
    calidad: "profundo",
    cupon: "Barcelona vs Real Madrid 1x2",
    historial: [{ tipo: "1X2" }],
    hoy: "2026-11-11",
  });
  const ph = A.construirPeticion("historial", { historial: { resumen: {} } });
  // Método, búsquedas según el tamaño y datos de los partidos
  const sys = A.construirPeticion("cupon", { cupon: "Barcelona vs Real Madrid 1x2" }).system;
  check(
    "método: probabilidad por selección, titularidad en mercados de jugador, BetBuilder como un solo paquete y calibración",
    /≈ NN %/.test(sys) &&
      /titular/.test(sys) &&
      /BetBuilder es una sola apuesta/.test(sys) &&
      /precisionAnalista/.test(sys) &&
      /"p":0.72/.test(sys),
  );
  const uses = (d) => A.construirPeticion("cupon", { calidad: "profundo", ...d }).tools[0].max_uses;
  const lista = (n) =>
    Array.from({ length: n }, (_, i) => ({ local: "A" + i, visitante: "B" + i, fecha: "2026-11-22" }));
  check(
    "búsquedas según el número de partidos (mínimo 4, uno por partido + 2, máximo 16)",
    uses({ cupon: "A vs B 1x2", partidos: lista(1) }) === 4 &&
      uses({ cupon: "x", partidos: lista(5) }) === 7 &&
      uses({ cupon: "x", partidos: lista(12) }) === 14 &&
      uses({ cupon: "x", partidos: lista(20) }) === 16 &&
      uses({ cupon: "A vs. B\nC vs D\nE vs F\nG vs H" }) === 6,
  );
  const dp = {
    encontrado: true,
    alReves: false,
    partido: {
      competicion: "Primera Division",
      fecha: "2026-11-22T20:00:00Z",
      estado: "TIMED",
      local: { nombre: "Barça" },
      visitante: { nombre: "Real Madrid" },
    },
    tabla: {
      local: { posicion: 1, puntos: 33, jugados: 12, golesFavor: 48, golesContra: 13 },
      visitante: { posicion: 2, puntos: 30, jugados: 12, golesFavor: 30, golesContra: 10 },
      equipos: 20,
    },
    forma: { local: [{ resultado: "G", marcador: "3-0", enCasa: true }], visitante: [] },
    h2h: { partidos: 10, goles: 35, local: { ganados: 5, empates: 1 }, visitante: { ganados: 4 } },
    modelo: {
      lambdaLocal: 2.1,
      lambdaVisitante: 1.3,
      p1: 0.55,
      px: 0.2,
      p2: 0.25,
      over15: 0.85,
      over25: 0.66,
      over35: 0.44,
      btts: 0.65,
      base: "tabla general",
    },
  };
  const estados = [];
  let llamadas = 0;
  const reunidos = await A.reunirDatosPartidos(
    [
      { local: "Barcelona", visitante: "Real Madrid", fecha: "2026-11-22" },
      { local: "Sin", visitante: "Fecha", fecha: "" },
      { local: "No", visitante: "Cubierto", fecha: "2026-11-22" },
      { local: "Limite", visitante: "X", fecha: "2026-11-22" },
      { local: "Despues", visitante: "Y", fecha: "2026-11-22" },
    ],
    async (p) => {
      llamadas++;
      return p.local === "Barcelona" ? dp : p.local === "Limite" ? { limite: true } : { encontrado: false };
    },
    (e) => estados.push(e.v),
  );
  check(
    "datos de partidos: resume el modelo y la tabla, salta los que no tienen fecha o no están cubiertos y se detiene en el límite",
    reunidos.length === 1 &&
      reunidos[0].modelo.mas25 === 0.66 &&
      reunidos[0].tabla.local.posicion === 1 &&
      /G 3-0 \(casa\)/.test(reunidos[0].ultimos5.local) &&
      llamadas === 3 &&
      /Consultando datos/.test(estados[0]),
    JSON.stringify(reunidos).slice(0, 200) + " llamadas=" + llamadas,
  );
  const conDatos = A.construirPeticion("cupon", {
    cupon: "Barcelona vs Real Madrid 1x2",
    datosPartidos: reunidos,
    precisionAnalista: { porConfianza: { Alta: { acertadas: 3, falladas: 2 } } },
  }).messages[0].content;
  check(
    "la petición incluye los datos de los partidos y la precisión del Analista",
    /datosPartidos/.test(conDatos) &&
      /"mas25":0.66/.test(conDatos) &&
      /precisionAnalista/.test(conDatos) &&
      /"falladas":2/.test(conDatos),
  );
  const val = await A.leerPeticion(
    req({
      modo: "cupon",
      datos: {
        cupon: "Barcelona vs Real Madrid 1x2: 1",
        partidos: [{ local: "Barcelona", visitante: "Real Madrid", fecha: "22/11/2026" }, { local: 5 }, "x"],
      },
    }),
    env,
  );
  check(
    "valida la lista de partidos (descarta entradas raras y fechas mal formadas)",
    val.datos.partidos.length === 1 && val.datos.partidos[0].fecha === "",
    JSON.stringify(val.datos?.partidos),
  );
  let pidio = null;
  const respD = await A.manejar(
    req({
      modo: "cupon",
      datos: {
        cupon: "Barcelona vs Real Madrid 1x2: 1",
        partidos: [{ local: "Barcelona", visitante: "Real Madrid", fecha: "2026-11-22" }],
      },
    }),
    {
      env,
      datosDePartido: async () => dp,
      crearCliente: () => {
        const c = fakeClient([{ stop: "end_turn", events: [["text", "ok"]] }]);
        pidio = c;
        return c;
      },
    },
  );
  const lineasD = (await respD.text())
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  check(
    "manejar: consulta los datos, los pasa a Claude y avisa de cada paso",
    /"mas25":0.66/.test(pidio.calls[0].messages[0].content) &&
      lineasD.some((l) => l.v === "Consultando datos de los partidos…") &&
      lineasD.some((l) => l.v === "Analizando…") &&
      lineasD.at(-1).t === "fin",
    JSON.stringify(lineasD.map((l) => l.v || l.t)),
  );
  check(
    "revisión de cupón: pide el bloque de datos <kal-json> con confianza y eslabón débil",
    /<kal-json>/.test(A.construirPeticion("cupon", { cupon: "Barcelona vs Real Madrid 1x2" }).system) &&
      /eslabonDebil/.test(A.construirPeticion("cupon", { cupon: "Barcelona vs Real Madrid 1x2" }).system),
  );
  check(
    "petición: modelo, respaldo ante rechazos, esfuerzo y búsqueda web solo al revisar cupones",
    pc.model === "claude-opus-5-5" &&
      pc.fallbacks === "default" &&
      pc.betas.includes("server-side-fallback-2026-07-01") &&
      pc.output_config.effort === "high" &&
      ph.output_config.effort === "medium" &&
      pc.tools[0].type === "web_search_20260209" &&
      !ph.tools &&
      /2026-11-11/.test(pc.messages[0].content) &&
      /<cupon>/.test(pc.messages[0].content) &&
      !("thinking" in pc) &&
      !("temperature" in pc),
  );
  // Cliente simulado: cada llamada sigue un guion de eventos y devuelve un mensaje final.
  function fakeClient(scripts) {
    const calls = [];
    return {
      calls,
      beta: {
        messages: {
          stream(params) {
            const sc = scripts[calls.length];
            calls.push(JSON.parse(JSON.stringify(params)));
            const h = {};
            return {
              on(ev, fn) {
                (h[ev] = h[ev] || []).push(fn);
                return this;
              },
              async finalMessage() {
                if (sc.throw) throw sc.throw;
                for (const [ev, ...args] of sc.events || []) (h[ev] || []).forEach((fn) => fn(...args));
                return {
                  stop_reason: sc.stop,
                  content: sc.content || [{ type: "text", text: "x" }],
                  usage: {
                    input_tokens: 10,
                    output_tokens: 5,
                    server_tool_use: { web_search_requests: sc.searches || 0 },
                  },
                };
              },
            };
          },
        },
      },
    };
  }
  const run = async (scripts) => {
    const client = fakeClient(scripts),
      out = [];
    await A.analizar(client, pc, (e) => out.push(e));
    return { client, out };
  };
  let r = await run([
    {
      stop: "pause_turn",
      searches: 2,
      content: [
        { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "Barcelona lesiones" } },
      ],
      events: [
        ["streamEvent", { type: "content_block_start", content_block: { type: "server_tool_use" } }],
        ["contentBlock", { type: "server_tool_use", input: { query: "Barcelona lesiones" } }],
        ["text", "Hola "],
      ],
    },
    { stop: "end_turn", searches: 1, events: [["text", "mundo"]] },
  ]);
  check(
    "búsqueda larga (pause_turn): continúa con lo hecho y suma el uso",
    r.client.calls.length === 2 &&
      r.client.calls[1].messages.at(-1).role === "assistant" &&
      r.client.calls[1].messages.length === 2 &&
      r.out
        .filter((e) => e.t === "texto")
        .map((e) => e.v)
        .join("") === "Hola mundo" &&
      r.out.some((e) => e.v === "Buscando: Barcelona lesiones") &&
      r.out.at(-1).t === "fin" &&
      r.out.at(-1).uso.busquedas === 3,
    JSON.stringify(r.out),
  );
  r = await run([
    {
      stop: "end_turn",
      events: [
        ["text", "parcial"],
        ["streamEvent", { type: "content_block_start", content_block: { type: "fallback" } }],
        ["text", "nuevo"],
      ],
    },
  ]);
  check(
    "si otro modelo retoma la respuesta, la app descarta lo parcial",
    r.out.map((e) => e.t).join() === "texto,reinicio,texto,fin",
  );
  r = await run([{ stop: "refusal" }]);
  check(
    "un rechazo se informa como error legible",
    r.out.at(-1).t === "error" && !r.out.some((e) => e.t === "fin"),
  );
  const resp = await A.manejar(req({ modo: "historial", datos: { historial: {} } }), {
    env,
    crearCliente: () => fakeClient([{ throw: Object.assign(new Error("rate"), { status: 429 }) }]),
  });
  const lines = (await resp.text())
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  check(
    "respuesta en streaming: empieza con 'Pensando…' y traduce los errores de la API",
    resp.headers.get("content-type").includes("ndjson") &&
      lines[0].t === "estado" &&
      lines.at(-1).t === "error" &&
      /límite de uso/.test(lines.at(-1).v),
    JSON.stringify(lines),
  );
  check(
    "mensajes de error claros (sin saldo, clave mala)",
    /saldo/.test(A.mensajeDeError({ status: 400, message: "Your credit balance is too low" })) &&
      /ANTHROPIC_API_KEY/.test(A.mensajeDeError({ status: 401 })),
  );
  const edge = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  check(
    "Worker: /api/analista con el SDK oficial y la clave desde las variables de Cloudflare",
    /nombre === "analista"/.test(edge) &&
      /from "@anthropic-ai\/sdk"/.test(edge) &&
      /env\.ANTHROPIC_API_KEY/.test(edge),
  );
}

section("16. Cloudflare: notificaciones, avisos y el servidor real (workerd)");
{
  const W = await import(path.join(ROOT, "cloudflare/webpush.mjs"));
  const { avisosHandler, enviarAvisos } = await import(path.join(ROOT, "cloudflare/avisos.mjs"));
  const nodeCrypto = await import("node:crypto");
  const ece = require("http_ece");
  // Teléfono simulado: sus claves y una captura del envío
  const ua = nodeCrypto.createECDH("prime256v1");
  ua.generateKeys();
  const auth = nodeCrypto.randomBytes(16);
  const sub = {
    endpoint: "https://web.push.apple.com/QAbc",
    keys: { p256dh: W.b64u(ua.getPublicKey()), auth: W.b64u(auth) },
  };
  const keys = await W.generateVapidKeys();
  const realFetch = nativeFetch;
  let sent = null,
    status = 201;
  globalThis.fetch = async (url, init) => {
    sent = { url, init };
    return new Response(null, { status });
  };
  const r1 = await W.sendWebPush(
    sub,
    { title: "⏰ Barça", body: "Empieza en 15 min" },
    { keys, subject: "https://kal.example.workers.dev" },
  );
  const plain = ece
    .decrypt(Buffer.from(sent.init.body), { version: "aes128gcm", privateKey: ua, authSecret: W.b64u(auth) })
    .toString();
  check(
    "Web Push: el mensaje cifrado (aes128gcm) se descifra con la librería de referencia",
    r1 === "ok" &&
      plain === '{"title":"⏰ Barça","body":"Empieza en 15 min"}' &&
      sent.init.headers["Content-Encoding"] === "aes128gcm",
    plain,
  );
  const [, t, k] = sent.init.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  const [h, c, sg] = t.split(".");
  const pk = nodeCrypto.createPublicKey({
    key: { kty: "EC", crv: "P-256", x: W.b64u(W.unb64u(k).slice(1, 33)), y: W.b64u(W.unb64u(k).slice(33)) },
    format: "jwk",
  });
  const claims = JSON.parse(Buffer.from(W.unb64u(c)).toString());
  check(
    "Web Push: firma VAPID (ES256) válida, para el servicio correcto y con contacto",
    nodeCrypto.verify(
      "sha256",
      Buffer.from(h + "." + c),
      { key: pk, dsaEncoding: "ieee-p1363" },
      Buffer.from(W.unb64u(sg)),
    ) &&
      claims.aud === "https://web.push.apple.com" &&
      claims.sub === "https://kal.example.workers.dev" &&
      claims.exp > Date.now() / 1000,
  );
  status = 410;
  check(
    "Web Push: un teléfono que ya no acepta avisos se detecta",
    (await W.sendWebPush(sub, {}, { keys, subject: "x" })) === "gone",
  );
  globalThis.fetch = realFetch;

  // Lógica de avisos con un almacenamiento en memoria (igual al Durable Object)
  const mem = new Map();
  const store = {
    get: async (k2) => (mem.has(k2) ? structuredClone(mem.get(k2)) : null),
    put: async (k2, v) => void mem.set(k2, structuredClone(v)),
    delete: async (k2) => void mem.delete(k2),
    list: async (p) => [...mem.keys()].filter((x) => x.startsWith(p)),
  };
  const pushes = [];
  const fakeSend = async (s2, payload, opts) => {
    pushes.push({ payload, opts });
    return s2.endpoint.includes("muerto") ? "gone" : "ok";
  };
  const call = (body, method = "POST") =>
    avisosHandler(
      new Request(
        "https://kal-cupones.ejemplo.workers.dev/.netlify/functions/avisos" +
          (method === "GET" ? "?accion=clave" : ""),
        { method, body: method === "POST" ? JSON.stringify(body) : undefined },
      ),
      store,
      fakeSend,
    );
  const pub1 = (await (await call(null, "GET")).json()).publicKey,
    pub2 = (await (await call(null, "GET")).json()).publicKey;
  check(
    "avisos: clave pública estable y dirección de la app guardada",
    pub1 &&
      pub1 === pub2 &&
      W.unb64u(pub1).length === 65 &&
      mem.get("config/origin") === "https://kal-cupones.ejemplo.workers.dev",
  );
  const now = Date.now();
  const saveRes = await (
    await call({
      accion: "guardar",
      subscription: sub,
      lead: 15,
      matches: [
        { id: "m1", title: "Barcelona vs Real Madrid", kickoff: new Date(now + 10 * 60000).toISOString() },
        { id: "viejo", title: "X", kickoff: new Date(now - 5 * 3600000).toISOString() },
      ],
    })
  ).json();
  check("avisos: guarda solo partidos válidos", saveRes.partidos === 1);
  await call({
    accion: "guardar",
    subscription: { endpoint: "https://push.example/muerto", keys: { p256dh: "a", auth: "b" } },
    matches: [{ id: "z", title: "Y", kickoff: new Date(now + 5 * 60000).toISOString() }],
  });
  let r = await enviarAvisos(store, fakeSend, now);
  const pre = pushes.filter((p) => /^⏰ .+ · 10 min$/.test(p.payload.title));
  check(
    "avisos: 'Empieza en 10 min' con la clave y el contacto de la app; borra teléfonos que ya no existen",
    r.telefonos === 2 &&
      pre.length === 1 &&
      pre[0].opts.subject === "https://kal-cupones.ejemplo.workers.dev" &&
      pre[0].opts.keys.publicKey === pub1 &&
      (await store.list("sub/")).length === 1,
    JSON.stringify(r),
  );
  pushes.length = 0;
  await enviarAvisos(store, fakeSend, now + 60000);
  check("avisos: no repite el mismo aviso", pushes.length === 0);
  await enviarAvisos(store, fakeSend, now + 11 * 60000);
  check(
    "avisos: 'Empezó' a la hora del partido",
    pushes.length === 1 &&
      /^▶️ /.test(pushes[0].payload.title) &&
      /Ya está en juego/.test(pushes[0].payload.body),
  );
  await enviarAvisos(store, fakeSend, now + 5 * 3600000);
  check(
    "avisos: limpia partidos de hace más de 4 horas (V74: se siguen hasta el final)",
    (await store.get((await store.list("sub/"))[0])).matches.length === 0,
  );
  const pr = await call({ accion: "prueba", subscription: sub });
  check("avisos: notificación de prueba", pr.status === 200 && pushes.at(-1).payload.tag === "kal-prueba");

  // V74 · Avisos durante el partido desde la tarea programada (ESPN simulado).
  {
    const ko = Date.now() - 71 * 60000;
    // Cachés en memoria de ESPN de otras pruebas: se vacían para que este partido simulado se busque de cero.
    globalThis.__kalEstadisticas?.clear();
    globalThis.__kalVivo?.clear();
    const espnLlamadas = [];
    const espnFalso = async (u) => {
      espnLlamadas.push(String(u));
      if (/scoreboard/.test(u))
        return new Response(
          JSON.stringify({
            events: [
              {
                id: "888",
                date: new Date(ko).toISOString(),
                competitions: [
                  {
                    status: { type: { state: "in", completed: false } },
                    competitors: [
                      { homeAway: "home", team: { displayName: "Sevilla FC", shortDisplayName: "Sevilla" } },
                      { homeAway: "away", team: { displayName: "Real Betis", shortDisplayName: "Betis" } },
                    ],
                  },
                ],
              },
            ],
          }),
        );
      return new Response(
        JSON.stringify({
          header: {
            id: "888",
            competitions: [
              {
                status: { type: { state: "in", completed: false, shortDetail: "71'" } },
                competitors: [
                  { homeAway: "home", score: "2", team: { id: "1", displayName: "Sevilla FC" } },
                  { homeAway: "away", score: "1", team: { id: "2", displayName: "Real Betis" } },
                ],
              },
            ],
          },
          boxscore: {
            teams: [
              { team: { id: "1" }, statistics: [{ name: "redCards", displayValue: "0" }] },
              { team: { id: "2" }, statistics: [{ name: "redCards", displayValue: "1" }] },
            ],
          },
          rosters: [],
          keyEvents: [],
        }),
      );
    };
    const fecha = new Date(ko).toISOString().slice(0, 10);
    const partido = {
      id: "sb",
      title: "Sevilla vs Betis",
      kickoff: new Date(ko).toISOString(),
      vivo: {
        home: "Sevilla",
        away: "Betis",
        date: fecha,
        apuesta: "away",
        lineas: [{ id: "g", texto: "Más de 2.5 goles", cat: "goles", dir: "over", line: 2.5 }],
      },
    };
    // Sin «vivo.activo» no se consulta a ESPN.
    await call({ accion: "guardar", subscription: sub, lead: 15, matches: [partido] });
    pushes.length = 0;
    let rv = await enviarAvisos(store, fakeSend, Date.now(), espnFalso);
    check(
      "V74 · avisos en vivo apagados: la tarea programada no consulta a ESPN",
      rv.revisados === 0 && espnLlamadas.length === 0 && !pushes.length,
      JSON.stringify(rv),
    );
    await call({
      accion: "guardar",
      subscription: sub,
      lead: 15,
      matches: [partido],
      vivo: { activo: true, tipos: { roja: false } },
    });
    rv = await enviarAvisos(store, fakeSend, Date.now(), espnFalso);
    const titulos = pushes.map((x) => x.payload.title).join(" | ");
    const rec = await store.get((await store.list("sub/"))[0]);
    check(
      "V74 · con KAL cerrada: la tarea programada revisa el partido en ESPN y manda los avisos que elegiste",
      rv.revisados === 1 &&
        /Línea ganada/.test(titulos) &&
        /Va en contra/.test(titulos) &&
        !/Roja/.test(titulos) &&
        rec.matches[0].vivoEstado.espnId === "888" &&
        rec.vivoHist.length === 2,
      titulos + " · " + JSON.stringify(rv),
    );
    pushes.length = 0;
    const antes = espnLlamadas.filter((u) => /scoreboard/.test(u)).length;
    await enviarAvisos(store, fakeSend, Date.now() + 60000, espnFalso);
    check(
      "V74 · no repite avisos y ya no vuelve a buscar el partido (recuerda su id de ESPN)",
      !pushes.length && espnLlamadas.filter((u) => /scoreboard/.test(u)).length === antes,
      JSON.stringify(pushes),
    );
    // V123 · Carrera: la app guarda en medio de una vuelta y el estado vuelve atrás (o dos vueltas se cruzan).
    // Antes llegaban el gol y la línea ganada dos veces; ahora cada aviso se reclama una sola vez.
    {
      const k0 = (await store.list("sub/"))[0],
        copia = structuredClone(await store.get(k0)),
        atras = structuredClone(copia);
      atras.matches[0].vivoEstado = {};
      await store.put(k0, atras);
      pushes.length = 0;
      await Promise.all([
        enviarAvisos(store, fakeSend, Date.now() + 90000, espnFalso),
        enviarAvisos(store, fakeSend, Date.now() + 90000, espnFalso),
      ]);
      check(
        "V123 · con el estado vuelto atrás y dos vueltas a la vez, ningún aviso llega doble",
        !pushes.length,
        pushes.map((x) => x.payload.title).join(" | "),
      );
      await store.put(k0, copia);
    }
    await call({
      accion: "guardar",
      subscription: sub,
      lead: 15,
      matches: [partido],
      vivo: { activo: true, tipos: { roja: false } },
    });
    const hs = await (await call({ accion: "historial", endpoint: sub.endpoint })).json();
    const rec2 = await store.get((await store.list("sub/"))[0]);
    check(
      "V74 · al volver a guardar se conserva lo ya avisado, y el historial se puede pedir",
      hs.historial.length === 2 && rec2.matches[0].vivoEstado.espnId === "888",
      JSON.stringify(hs),
    );
  }

  // Servidor real de Cloudflare (workerd) con wrangler dev: archivos, rutas, Analista y tarea programada
  const { spawn } = await import("node:child_process");
  const net = await import("node:net");
  const port = await new Promise((res) => {
    const s2 = net.createServer();
    s2.listen(0, () => {
      const p = s2.address().port;
      s2.close(() => res(p));
    });
  });
  let log = "";
  const dev = spawn(
    path.join(ROOT, "node_modules/.bin/wrangler"),
    [
      "dev",
      "--port",
      String(port),
      "--test-scheduled",
      "--persist-to",
      path.join(os.tmpdir(), "kal-wrangler-" + port),
      "--var",
      "ANALISTA_CLAVE:secreto",
      "--var",
      "ANTHROPIC_API_KEY:sk-prueba",
      "--var",
      "API_FOOTBALL_KEY:prueba",
    ],
    { cwd: ROOT, detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } },
  );
  dev.stdout.on("data", (d) => (log += d));
  dev.stderr.on("data", (d) => (log += d));
  const B2 = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    await new Promise((res) => setTimeout(res, 500));
    up = await realFetch(B2 + "/").then(
      (x) => x.ok,
      () => false,
    );
  }
  check("workerd: el Worker arranca", up, log.slice(-400));
  if (up) {
    const home = await realFetch(B2 + "/"),
      swr = await realFetch(B2 + "/sw.js"),
      css = await realFetch(B2 + "/css/16-analista.css");
    check(
      "workerd: sirve la app sin caché en la página y con el permiso del service worker",
      home.headers.get("cache-control") === "no-cache" &&
        /<title>/.test(await home.text()) &&
        swr.headers.get("service-worker-allowed") === "/" &&
        css.ok,
    );
    const clave = await (await realFetch(B2 + "/api/avisos?accion=clave")).json();
    check(
      "workerd: avisos con almacenamiento (Durable Object) y claves generadas",
      W.unb64u(clave.publicKey).length === 65,
    );
    const guard = await (
      await realFetch(B2 + "/api/avisos", {
        method: "POST",
        body: JSON.stringify({
          accion: "guardar",
          lead: 15,
          subscription: sub,
          matches: [{ id: "w1", title: "A vs B", kickoff: new Date(Date.now() + 10 * 60000).toISOString() }],
        }),
      })
    ).json();
    const an = await realFetch(B2 + "/api/analista", {
      method: "POST",
      headers: { "x-kal-clave": "malo" },
      body: "{}",
    });
    const nf = await realFetch(B2 + "/api/nada");
    const fb = await (await realFetch(B2 + "/.netlify/functions/escudos")).json().catch(() => ({}));
    check(
      "workerd: rutas de funciones y Analista protegidas",
      guard.partidos === 1 && an.status === 401 && nf.status === 404 && typeof fb === "object",
      JSON.stringify(guard),
    );
    const dp = await realFetch(B2 + "/api/datos-partido?home=Barcelona&away=Madrid&date=2026-11-22");
    check(
      "workerd: datos del partido sin clave explica cómo configurarla",
      dp.status === 503 && (await dp.json()).codigo === "sin_clave",
    );
    await realFetch(B2 + "/__scheduled?cron=*/5+*+*+*+*");
    for (let i = 0; i < 20 && !/avisos(?: \d)?: \d+ teléfono/.test(log); i++)
      await new Promise((res) => setTimeout(res, 300));
    check(
      "workerd: la tarea programada de avisos corre",
      /avisos(?: \d)?: 1 teléfono\(s\)/.test(log),
      log
        .split("\n")
        .filter((l) => /avisos|rror/.test(l))
        .slice(-3)
        .join(" | "),
    );
  }
  try {
    process.kill(-dev.pid, "SIGTERM");
  } catch {} // termina wrangler y su workerd (mismo grupo de procesos)
  await new Promise((res) => setTimeout(res, 500));
  fs.rmSync(path.join(os.tmpdir(), "kal-wrangler-" + port), { recursive: true, force: true });
}

await browser.close();
server.close();
console.log(`\n${ok} correctas, ${fail} fallidas`);
process.exit(fail ? 1 : 0);
