// V83 · Marcador en vivo desde ESPN (gratis, sin clave).
// - En la ficha del partido, sobre el marcador: «🔄 Actualizar con ESPN». Trae goles, córners y tarjetas de cada
//   equipo y, de tus jugadores (los de tus mercados y los que sigues), remates, remates a puerta, tarjetas y paradas.
// - Solo SUBE contadores: si tú ya anotaste más que ESPN, se deja lo tuyo (nunca se baja ni se borra nada).
// - Toma el minuto del reloj de ESPN ("83'", "45'+2'") y el cronómetro sigue corriendo desde ahí.
// - Con KAL abierto, se actualiza solo cada 2 minutos los partidos en juego de tus cupones con mercados pendientes
//   (se puede apagar). Sin conexión no pide nada y todo sigue funcionando a mano.
// - Cuando ESPN da el partido por terminado se cargan las estadísticas oficiales (como ya hacía 🏁 Final).
"use strict";

const MV_AUTO_KEY = "kal_mv_auto", // "0" = sin actualización automática
  MV_CADA = 45000, // V112f · antes cada 2 min: el marcador de la app iba atrasado
  MV_POR_VUELTA = 4;
const mvBusy = new Set();
// V91 · Partidos que ESPN no encontró en la última consulta (fk → motivo). Solo en memoria: se avisa en el radar.
const mvNoHallado = new Map();

const mvAutoOn = () => {
  try {
    return localStorage.getItem(MV_AUTO_KEY) !== "0";
  } catch {
    return true;
  }
};

// Minuto a mostrar a partir de lo último que dijo ESPN, sumando el tiempo que pasó desde entonces.
function mvReloj(v, now = Date.now()) {
  if (!v || !v.at) return null;
  if (v.estado === "post") return { t: "Final", vivo: false };
  if (v.estado !== "in") return null;
  const det = String(v.detalle || "").trim();
  if (/^(HT|descanso|half)/i.test(det)) return { t: "Descanso", vivo: true };
  if (Number(v.periodo) === 5 || /pen/i.test(det)) return { t: "Penales", vivo: true };
  const m = String(v.reloj || det).match(/(\d+)\s*'?\s*(?:\+\s*(\d+))?/);
  if (!m) return { t: det || "En vivo", vivo: true };
  const pasado = Math.max(0, Math.floor((now - v.at) / 60000)),
    tope = [0, 45, 90, 105, 120][Number(v.periodo)] || 90,
    min = Number(m[1]) + Number(m[2] || 0) + pasado,
    viejo = pasado > 20;
  let t = min <= tope ? min + "'" : tope + "'+" + Math.min(min - tope, 15);
  if (viejo) t = "≈ " + t;
  return { t, vivo: true, viejo };
}
const mvRelojDe = (fk) => mvReloj(db.stats?.[fk]?.espnVivo);

function mvHace(at) {
  const m = Math.floor((Date.now() - at) / 60000);
  return m < 1 ? "ahora" : m < 60 ? "hace " + m + " min" : "hace " + Math.floor(m / 60) + " h";
}

// ¿Tiene sentido el botón? Desde 20 min antes del inicio hasta 5 h después (o sin hora conocida).
function mvEnVentana(f, now = Date.now()) {
  const k = kickoffDate(f);
  if (!k) return true;
  return now >= k.getTime() - 20 * 60000 && now <= k.getTime() + 5 * 3600000;
}

// V87 · Minuto a minuto: goles, tarjetas y cambios (lo que importa para tus mercados), ordenados por minuto.
const mvMin = (m) => {
  const x = String(m || "").match(/(\d+)\s*'?\s*(?:\+\s*(\d+))?/);
  return x ? Number(x[1]) + Number(x[2] || 0) / 100 : 0;
};
function mvEventos(o) {
  const goles = (o.goles || [])
    .filter((g) => g.jugador || g.lado)
    .map((g) => ({
      t: "gol",
      min: String(g.min || "").slice(0, 10),
      lado: g.lado === "away" ? "away" : "home",
      jugador: String(g.jugador || "").slice(0, 60),
      ...(g.penal ? { penal: 1 } : {}),
      ...(g.propia ? { propia: 1 } : {}),
    }));
  const otros = (o.eventos || [])
    .filter((e) => ["amarilla", "roja", "cambio"].includes(e.t))
    .map((e) => ({
      t: e.t,
      min: String(e.min || "").slice(0, 10),
      lado: e.lado === "away" ? "away" : "home",
      jugador: String(e.jugador || "").slice(0, 60),
      ...(e.sale ? { sale: String(e.sale).slice(0, 60) } : {}),
    }));
  return [...goles, ...otros].sort((a, b) => mvMin(a.min) - mvMin(b.min)).slice(0, 60);
}
// V101 · Fotos de ESPN de quienes salen en el minuto a minuto y de tus jugadores (solo enlaces de ESPN).
function mvFotosDe(o) {
  const nombres = new Set();
  for (const g of o.goles || []) if (g.jugador) nombres.add(g.jugador);
  for (const e of o.eventos || []) {
    if (e.jugador) nombres.add(e.jugador);
    if (e.sale) nombres.add(e.sale);
  }
  const out = {};
  let n = 0;
  for (const j of o.jugadores || []) {
    if (n >= 50 || !j?.nombre || !/^https:\/\/a\.espncdn\.com\//.test(j.foto || "")) continue;
    if (!nombres.has(j.nombre) && ![...nombres].some((x) => ofFindPlayer([{ nombre: j.nombre }], x)))
      continue;
    out[String(j.nombre).slice(0, 60)] = String(j.foto).slice(0, 300);
    n++;
  }
  return n ? out : null;
}
// Amarillas y rojas de cada equipo por separado (el marcador cuenta la roja como 2).
function mvTarjetas(o) {
  const t = (x) => [ofNum(x?.amarillas), ofNum(x?.rojas)];
  return { home: t(o.local), away: t(o.visitante) };
}
// «Incl. suplente»: si tu jugador salió y aún no anotaste su suplente, se toma el que entró según ESPN.
function mvAutoSubs(st, o, players) {
  const out = [];
  for (const [pk, e] of players) {
    if (!e.incl) continue;
    const obj = (st.players[pk] = st.players[pk] || { onTarget: 0, shots: 0 });
    if (obj.sub?.name) continue;
    const name = e.name || obj.name || pk;
    const ev = (o.eventos || []).find(
      (x) =>
        x.t === "cambio" &&
        x.sale &&
        x.jugador &&
        (ofFindPlayer([{ nombre: x.sale }], name) || ofFindPlayer([{ nombre: name }], x.sale)),
    );
    if (!ev) continue;
    obj.sub = { name: ev.jugador, onTarget: 0, shots: 0, photo: "", auto: 1 };
    out.push({ sale: name, entra: ev.jugador, min: ev.min });
  }
  return out;
}

// Junta lo de ESPN con lo tuyo: solo sube. Devuelve { st, cambios, menos } (menos = datos en que tú llevas más).
function mvMerge(base, o, players, f) {
  const st = JSON.parse(JSON.stringify(base || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} }));
  st.players = st.players || {};
  st.auto = st.auto || {};
  st.teams = st.teams || emptyTeams();
  st.sides = st.sides || {};
  const cambios = [],
    menos = [],
    goles = [];
  const subir = (obj, k, v, etiqueta) => {
    if (v == null) return;
    const cur = Number(obj[k]) || 0;
    if (v > cur) {
      obj[k] = v;
      cambios.push(etiqueta);
    } else if (v < cur) menos.push(etiqueta);
  };
  for (const [side, t] of [
    ["home", o.local],
    ["away", o.visitante],
  ]) {
    const eq = (st.teams[side] = { ...st.teams[side] }),
      quien = side === "home" ? f?.home || "local" : f?.away || "visitante",
      g0 = Number(eq.goals) || 0;
    subir(eq, "goals", ofNum(t?.goles), "goles de " + quien);
    subir(eq, "corners", ofNum(t?.corners), "córners de " + quien);
    const am = ofNum(t?.amarillas),
      ro = ofNum(t?.rojas);
    subir(eq, "cards", am == null && ro == null ? null : cardCount(am, ro), "tarjetas de " + quien);
    if ((Number(eq.goals) || 0) > g0) goles.push(side);
  }
  // El total no baja: si tenías goles «sin asignar», quedan absorbidos por los de cada equipo.
  for (const k of ["goals", "corners", "cards"])
    st[k] = Math.max(Number(st[k]) || 0, teamStat(st, "home", k) + teamStat(st, "away", k));
  // Goleadores de ESPN que aún no tienes (los autogoles no son del jugador).
  st.scorers = Array.isArray(st.scorers) ? st.scorers : [];
  for (const g of o.goles || []) {
    if (!g.jugador || g.propia || (g.lado !== "home" && g.lado !== "away")) continue;
    const delLado = st.scorers.filter((s) => s.side === g.lado);
    if (delLado.length >= teamStat(st, g.lado, "goals")) continue;
    if (
      delLado.some(
        (s) => ofFindPlayer([{ nombre: s.name }], g.jugador) || ofFindPlayer([{ nombre: g.jugador }], s.name),
      )
    )
      continue;
    st.scorers.push({
      name: String(g.jugador).slice(0, 60),
      side: g.lado,
      ...(g.min ? { min: String(g.min).slice(0, 10) } : {}),
    });
  }
  // Tus jugadores: remates, a puerta, tarjetas y paradas (solo si ESPN los trae).
  const jugador = (obj, name, side) => {
    const p = ofFindPlayer(o.jugadores, name, side) || (side ? null : ofFindPlayer(o.jugadores, name));
    if (!p) return null;
    const antes = cambios.length;
    subir(obj, "onTarget", ofNum(p.aPuerta), "a puerta de " + name);
    const tiros = ofNum(p.tiros);
    if (tiros != null || ofNum(p.aPuerta) != null) {
      const cur = shotsOf(obj),
        v = Math.max(Number(obj.onTarget) || 0, tiros ?? 0);
      if (v > cur) {
        obj.shots = v;
        cambios.push("remates de " + name);
      } else if (v < cur) menos.push("remates de " + name);
      else obj.shots = Math.max(Number(obj.shots) || 0, Number(obj.onTarget) || 0);
    }
    if (ofNum(p.amarillas) != null || ofNum(p.rojas) != null)
      subir(obj, "cards", cardCount(ofNum(p.amarillas), ofNum(p.rojas)), "tarjetas de " + name);
    subir(obj, "saves", ofNum(p.paradas), "paradas de " + name);
    if (cambios.length > antes) delete obj.off;
    return p;
  };
  const subs = mvAutoSubs(st, o, players),
    alin = {}; // V96 · titular / banco / entró / salió de tus jugadores (solo lo que ESPN confirma)
  for (const [pk, e] of players) {
    if (!e.lines && !e.tracked) continue;
    const name = e.name || st.players[pk]?.name || pk;
    const obj = (st.players[pk] = st.players[pk] || { onTarget: 0, shots: 0 });
    const p = jugador(obj, name, st.sides[pk] || "");
    const ap = p || ofFindPlayer(o.jugadores, name);
    if (ap) {
      const a = ap.salio ? "salio" : ap.entro ? "entro" : ap.titular ? "titular" : "";
      if (a) alin[pk] = a;
    } else if (
      Array.isArray(o.banco) &&
      ofFindPlayer(
        o.banco.map((n) => ({ nombre: n })),
        name,
      )
    )
      alin[pk] = "banco";
    if (p?.lado && !st.sides[pk]) st.sides[pk] = p.lado;
    if (obj.sub?.name) jugador(obj.sub, obj.sub.name, p?.lado || st.sides[pk] || "");
  }
  st.espnVivo = {
    at: Date.now(),
    estado: o.final ? "post" : o.estado || "in",
    detalle: String(o.detalle || "").slice(0, 20),
    reloj: String(o.reloj || "").slice(0, 12),
    periodo: Number(o.periodo) || 0,
    eventos: mvEventos(o),
    tj: mvTarjetas(o),
    ...(Object.keys(alin).length ? { alin } : {}),
    ...(mvFotosDe(o) ? { fotos: mvFotosDe(o) } : {}),
  };
  if (cambios.length || subs.length) st.updatedAt = new Date().toISOString();
  return { st, cambios, menos, goles, subs };
}

function mvAvisarSubs(subs) {
  const x = subs[0];
  setTimeout(
    () =>
      toast(
        "🔁 Sale " +
          x.sale +
          (x.min ? " (" + x.min + ")" : "") +
          ", entra " +
          x.entra +
          ": cuenta para tu «incl. suplente»" +
          (subs.length > 1 ? " (+" + (subs.length - 1) + ")" : ""),
      ),
    1800,
  );
}
// Al cargar las estadísticas oficiales (al final): también el suplente que entró y el minuto a minuto.
{
  const prev = ofApplyStats;
  ofApplyStats = function (fk, o) {
    db.stats = db.stats || {};
    const base = JSON.parse(
      JSON.stringify(db.stats[fk] || { goals: 0, corners: 0, cards: 0, players: {}, auto: {} }),
    );
    base.players = base.players || {};
    const subs = mvAutoSubs(base, o, statsPlayers(fk));
    if (subs.length) db.stats[fk] = base;
    const missing = prev.apply(this, arguments);
    const of = db.stats[fk]?.oficial;
    if (of) {
      of.eventos = mvEventos(o);
      of.tj = mvTarjetas(o);
    }
    return missing;
  };
}

// Pide a ESPN y aplica. manual = la persona tocó el botón (avisa siempre); auto = en silencio salvo novedades.
async function mvSync(fk, { manual = false } = {}) {
  const f = fixtureByKey(fk);
  if (!f || mvBusy.has(fk)) return null;
  const iso = scheduleISO(f);
  if (!iso) {
    if (manual) toast("El partido no tiene fecha: no puedo buscarlo en ESPN.");
    return null;
  }
  if (!navigator.onLine) {
    if (manual) toast("Sin conexión: sigue anotando a mano, se puede actualizar al volver la señal.");
    return null;
  }
  mvBusy.add(fk);
  mvPintarBotones();
  try {
    const r = await fetch(
      "/api/estadisticas?" + new URLSearchParams({ home: f.home, away: f.away, date: iso, vivo: "1" }),
      { cache: "no-store" },
    );
    const o = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(o.error || "ESPN no respondió.");
    if (o.disponible) mvNoHallado.delete(fk);
    else if (o.estado !== "pre" && !o.pendiente) mvNoHallado.set(fk, String(o.motivo || "").slice(0, 160));
    if (!o.disponible) {
      if (manual) toast("ESPN: " + (o.motivo || "no tiene este partido."));
      if (o.estado === "pre") {
        const st = db.stats?.[fk];
        if (st) {
          st.espnVivo = { at: Date.now(), estado: "pre" };
          save();
        }
      }
      return { ok: false, motivo: o.motivo };
    }
    // Terminado: estadísticas oficiales (lo mismo que hace 🏁 Final al rato del final).
    if (o.final) {
      const tries = ofTries();
      delete tries[fk];
      ofSaveTries(tries);
      const missing = ofApplyStats(fk, o);
      db.stats[fk].espnVivo = {
        at: Date.now(),
        estado: "post",
        detalle: String(o.detalle || "FT").slice(0, 20),
      };
      save();
      const n = ofSettle(fk);
      if (!n) renderAll();
      ofSavePhotos(fk, f);
      toast(
        "🏁 Final según ESPN: " +
          f.home +
          " " +
          o.local.goles +
          "–" +
          o.visitante.goles +
          " " +
          f.away +
          (n ? " · " + n + " mercado(s) cerrados" : "") +
          (missing.length ? " · no encontré a " + missing.slice(0, 2).join(", ") : ""),
      );
      return { ok: true, final: true };
    }
    db.stats = db.stats || {};
    const { st, cambios, menos, goles, subs } = mvMerge(db.stats[fk], o, statsPlayers(fk), f);
    const mitad = mitadDe(o);
    if (mitad) st.mitad = mitad;
    db.stats[fk] = st;
    mitadSettle(fk);
    if (!mvFotosHechas.has(fk) && Array.isArray(o.jugadores) && typeof ofSavePhotos === "function") {
      mvFotosHechas.add(fk);
      ofSavePhotos(
        fk,
        f,
        o.jugadores.map((j) => ({ n: j.nombre, l: j.lado, f: j.foto })),
      ).catch(() => {});
    }
    const reloj = mvReloj(st.espnVivo)?.t || o.detalle || "";
    if (subs.length) mvAvisarSubs(subs);
    if (goles.length) {
      window.__kalGoalPop = fk;
      toast(
        "⚽ ¡Gol de " +
          goles.map((s) => (s === "home" ? f.home : f.away)).join(" y ") +
          "! " +
          teamStat(st, "home", "goals") +
          "–" +
          teamStat(st, "away", "goals") +
          (reloj ? " (" + reloj + ")" : "") +
          " · ESPN",
      );
    } else if (manual)
      toast(
        "🔄 ESPN" +
          (reloj ? " · " + reloj : "") +
          " · " +
          (cambios.length ? cambios.length + " dato(s) actualizado(s)" : "todo al día") +
          (menos.length ? " · tú llevas más en " + menos.slice(0, 2).join(", ") + " (se deja lo tuyo)" : ""),
      );
    if (cambios.length || subs.length || manual) applyStatsToLines(fk);
    else {
      save();
      mvTick();
    }
    return { ok: true, cambios, menos };
  } catch (e) {
    if (manual) toast(e?.message || "No se pudo leer ESPN.");
    return { ok: false, motivo: e?.message };
  } finally {
    mvBusy.delete(fk);
    mvPintarBotones();
  }
}

// Partidos en juego de tus cupones con algo pendiente (uno por clave), los más viejos primero.
function mvCandidatos(now = Date.now()) {
  const out = new Map();
  db.coupons.forEach((c) =>
    c.fixtures.forEach((f) => {
      const fk = fixtureKey(f);
      if (out.has(fk) || !f.markets.some((m) => (m.settlement || "pending") === "pending")) return;
      const st = db.stats?.[fk],
        k = kickoffDate(f);
      if (!k || st?.oficial || st?.final || st?.espnVivo?.estado === "post") return;
      if (now < k.getTime() - 2 * 60000 || now > k.getTime() + 150 * 60000) return;
      if (st?.espnVivo?.at && now - st.espnVivo.at < MV_CADA - 20000) return;
      out.set(fk, k.getTime());
    }),
  );
  return [...out.entries()].sort((a, b) => a[1] - b[1]).map(([fk]) => fk);
}
async function mvAuto() {
  if (!mvAutoOn() || document.visibilityState !== "visible" || !navigator.onLine) return;
  for (const fk of mvCandidatos().slice(0, MV_POR_VUELTA)) await mvSync(fk);
}

// Actualiza los minutos en pantalla sin volver a dibujar la ficha.
function mvTick() {
  document.querySelectorAll("[data-mv-reloj]").forEach((el) => {
    const r = mvRelojDe(el.dataset.mvReloj);
    el.hidden = !r;
    if (r) el.textContent = (r.vivo ? "🔴 " : "🏁 ") + r.t;
  });
  document.querySelectorAll("[data-mv-hace]").forEach((el) => {
    const v = db.stats?.[el.dataset.mvHace]?.espnVivo;
    if (v?.at) el.textContent = "ESPN · " + mvHace(v.at);
  });
}
function mvPintarBotones() {
  document.querySelectorAll("[data-mv-sync]").forEach((b) => {
    const busy = mvBusy.has(b.dataset.mvSync);
    b.disabled = busy;
    b.textContent = busy ? "Buscando en ESPN…" : "🔄 Actualizar con ESPN";
  });
}

function mvBarHtml(f) {
  const fk = fixtureKey(f),
    st = db.stats?.[fk];
  if (st?.oficial || (!mvEnVentana(f) && !st?.espnVivo)) return "";
  // V101: el minuto ya está grande arriba; aquí solo cuándo llegó el último dato.
  const E = esc(fk);
  return (
    '<div class="mv-bar"><button type="button" class="btn sm mv-btn" data-mv-sync="' +
    E +
    '"' +
    (mvBusy.has(fk) ? " disabled" : "") +
    ">" +
    (mvBusy.has(fk) ? "Buscando en ESPN…" : "🔄 Actualizar con ESPN") +
    '</button><label class="mv-auto"><input type="checkbox" role="switch" class="mv-switch" data-mv-auto' +
    (mvAutoOn() ? " checked" : "") +
    "> Auto cada 2 min</label>" +
    (st?.espnVivo?.at
      ? '<small class="mv-hace" data-mv-hace="' + E + '">ESPN · ' + mvHace(st.espnVivo.at) + "</small>"
      : "") +
    "</div>"
  );
}

// V87 · «⏱️ Minuto a minuto»: goles, amarillas, rojas y cambios; tus jugadores resaltados.
const mvFotosHechas = new Set();
// V101 · Minuto a minuto rediseñado: lo último arriba, contadores en etiquetas, franja del color del equipo,
// foto del jugador (ESPN; si no hay, sus iniciales), cambios en dos líneas (⬆️ entra / ⬇️ sale), ⭐ en los tuyos.
// Muestra los últimos 6 con «Ver todo» y el filtro «Solo mis jugadores».
const mvVerTodo = new Set(),
  mvSoloMios = new Set();
const MV_CORTE = 6;
function mvIniciales(n) {
  return String(n || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}
// Las iniciales van en un atributo (se pintan con CSS): así el texto de la fila es solo el minuto y el nombre.
function mvAva(url, name) {
  return (
    '<span class="mv-ava" data-ini="' +
    esc(mvIniciales(name)) +
    '" aria-hidden="true">' +
    (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" onerror="this.remove()">' : "") +
    "</span>"
  );
}
function mvFotoBuscador(f, st) {
  const vivo = st?.espnVivo?.fotos || {},
    of = (st?.oficial?.jugadores || []).filter((j) => j.f).map((j) => ({ nombre: j.n, f: j.f, l: j.l })),
    dir = typeof readCrestDirectory === "function" ? readCrestDirectory() : {},
    lista = Object.entries(vivo).map(([nombre, url]) => ({ nombre, f: url }));
  return (name, lado) => {
    if (!name) return "";
    if (vivo[name]) return vivo[name];
    const a = ofFindPlayer(lista, name) || ofFindPlayer(of, name);
    if (a?.f) return a.f;
    const saved =
      typeof findSavedPlayer === "function"
        ? findSavedPlayer(name, lado === "away" ? f.away : f.home, dir)
        : null;
    return saved ? saved[1].photo || saved[1].url || "" : "";
  };
}
function mvEventosHtml(f) {
  const fk = fixtureKey(f),
    st = db.stats?.[fk],
    src = st?.oficial?.eventos ? st.oficial : st?.espnVivo;
  const evs = src?.eventos;
  if (!Array.isArray(evs) || !evs.length) return "";
  const mios = [];
  for (const [pk, e] of statsPlayers(fk)) {
    if (!e.lines && !e.tracked) continue;
    mios.push(e.name);
    const sub = st?.players?.[pk]?.sub?.name;
    if (sub) mios.push(sub);
  }
  const esMio = (n) =>
    !!n && mios.some((m) => ofFindPlayer([{ nombre: n }], m) || ofFindPlayer([{ nombre: m }], n));
  const foto = mvFotoBuscador(f, st);
  const eq = (l) => esc(l === "away" ? f.away : f.home);
  const cuenta = (t) => evs.filter((e) => e.t === t).length;
  const tj = src.tj,
    tjTxt =
      tj && (tj.home?.[0] != null || tj.away?.[0] != null)
        ? '<span class="mv-tj">🟨 ' +
          (tj.home[0] ?? "–") +
          "–" +
          (tj.away[0] ?? "–") +
          " · 🟥 " +
          (tj.home[1] ?? "–") +
          "–" +
          (tj.away[1] ?? "–") +
          "</span>"
        : "";
  const persona = (n, lado, extra = "") =>
    '<span class="mv-per' + extra + '">' + mvAva(foto(n, lado), n) + "<b>" + esc(n) + "</b></span>";
  const fila = (e) => {
    const ic = { gol: "⚽", amarilla: "🟨", roja: "🟥", cambio: "🔁" }[e.t],
      mio = esMio(e.jugador) || esMio(e.sale);
    const txt =
      e.t === "cambio"
        ? '<span class="mv-sub">⬆️ ' +
          persona(e.jugador || "—", e.lado, esMio(e.jugador) ? " is-mio-n" : "").replace("<b>", "<b>Entra ") +
          '</span><span class="mv-sub is-sale">⬇️ ' +
          persona(e.sale || "—", e.lado, esMio(e.sale) ? " is-mio-n" : "").replace("<b>", "<b>Sale ") +
          "</span>"
        : persona(e.jugador || "Gol", e.lado) +
          (e.penal ? " (penal)" : "") +
          (e.propia ? " (en propia)" : "");
    return (
      '<li class="mv-e mv-' +
      e.t +
      " mv-" +
      (e.lado === "away" ? "away" : "home") +
      (mio ? " is-mio" : "") +
      '"><span class="mv-min">' +
      esc(e.min || "") +
      '</span><i aria-hidden="true">' +
      ic +
      '</i><span class="mv-txt">' +
      txt +
      " <small>" +
      eq(e.lado) +
      "</small></span>" +
      (mio ? '<em title="Tu jugador" aria-label="Tu jugador">⭐</em>' : "") +
      "</li>"
    );
  };
  const soloMios = mvSoloMios.has(fk),
    hayMios = evs.some((e) => esMio(e.jugador) || esMio(e.sale)),
    todos = [...evs].reverse().filter((e) => !soloMios || esMio(e.jugador) || esMio(e.sale)),
    verTodo = mvVerTodo.has(fk),
    vista = verTodo ? todos : todos.slice(0, MV_CORTE);
  const chip = (ic, n) => "<b>" + ic + " " + n + "</b>";
  return (
    '<details class="mv-eventos" data-mv-ev="' +
    esc(fk) +
    '"' +
    (hayMios || mvEvAbierto.get(fk) ? " open" : "") +
    '><summary><span class="mv-ev-t">⏱️ Minuto a minuto</span><span class="mv-cnt">' +
    chip("⚽", cuenta("gol")) +
    chip("🟨", cuenta("amarilla")) +
    chip("🟥", cuenta("roja")) +
    chip("🔁", cuenta("cambio")) +
    "</span></summary>" +
    tjTxt +
    (hayMios
      ? '<div class="mv-ev-fil"><button type="button" class="mv-fchip' +
        (soloMios ? " active" : "") +
        '" data-mv-mios="' +
        esc(fk) +
        '" aria-pressed="' +
        soloMios +
        '">⭐ Solo mis jugadores</button></div>'
      : "") +
    (vista.length
      ? '<ol class="mv-lista">' + vista.map(fila).join("") + "</ol>"
      : '<p class="small muted">Tus jugadores aún no aparecen en el minuto a minuto.</p>') +
    (todos.length > MV_CORTE
      ? '<button type="button" class="linkish mv-vertodo" data-mv-ver="' +
        esc(fk) +
        '">' +
        (verTodo ? "Ver menos" : "Ver todo (" + todos.length + ")") +
        "</button>"
      : "") +
    '<p class="small muted">Fuente: ESPN' +
    (st?.oficial?.eventos ? " (final)" : st?.espnVivo?.at ? " · " + mvHace(st.espnVivo.at) : "") +
    "</p></details>"
  );
}
const mvEvAbierto = new Map();
document.addEventListener(
  "toggle",
  (e) => {
    const d = e.target;
    if (d?.matches?.("[data-mv-ev]")) mvEvAbierto.set(d.dataset.mvEv, d.open);
  },
  true,
);
// «Ver todo» y «Solo mis jugadores»: se vuelve a dibujar solo el bloque (sin mover la ficha).
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-mv-ver],[data-mv-mios]");
  if (!b) return;
  e.preventDefault();
  const fk = b.dataset.mvVer || b.dataset.mvMios,
    set = b.dataset.mvVer ? mvVerTodo : mvSoloMios;
  if (set.has(fk)) set.delete(fk);
  else set.add(fk);
  const f = fixtureByKey(fk),
    viejo = document.querySelector('.mv-eventos[data-mv-ev="' + CSS.escape(fk) + '"]');
  if (!f || !viejo) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = mvEventosHtml(f);
  const nuevo = tmp.firstElementChild;
  if (nuevo) {
    nuevo.open = true;
    viejo.replaceWith(nuevo);
  }
});

// Barra sobre el marcador de la ficha.
{
  const prev = statsListHtml;
  statsListHtml = function (f) {
    const html = prev.apply(this, arguments);
    if (!html) return html;
    return html.replace(
      '<section class="stats-list live-board">',
      (s) => s + mvBarHtml(f) + mvEventosHtml(f),
    );
  };
}
// Minuto bajo el marcador grande de la ficha.
{
  const prev = heroScoreHtml;
  heroScoreHtml = function (f) {
    const html = prev.apply(this, arguments);
    if (currentMatchRef?.draft) return html;
    const fk = fixtureKey(f),
      r = mvRelojDe(fk);
    if (!r) return html;
    return (
      '<span class="hero-mid">' +
      html +
      '<small class="hero-min" data-mv-reloj="' +
      esc(fk) +
      '">' +
      (r.vivo ? "🔴 " : "🏁 ") +
      esc(r.t) +
      "</small></span>"
    );
  };
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-mv-sync]");
  if (b) {
    e.preventDefault();
    mvSync(b.dataset.mvSync, { manual: true });
  }
});
document.addEventListener("change", (e) => {
  const c = e.target.closest("[data-mv-auto]");
  if (!c) return;
  try {
    localStorage.setItem(MV_AUTO_KEY, c.checked ? "1" : "0");
  } catch {}
  document.querySelectorAll("[data-mv-auto]").forEach((x) => (x.checked = c.checked));
  toast(
    c.checked
      ? "🔄 Se actualiza solo cada 2 min mientras KAL esté abierto."
      : "Actualización automática apagada: usa el botón.",
  );
  if (c.checked) mvAuto();
});

setInterval(mvTick, 30000);
setInterval(mvAuto, MV_CADA);
setTimeout(mvAuto, 6000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    mvTick();
    setTimeout(mvAuto, 2000);
  }
});
