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
  MV_CADA = 2 * 60000,
  MV_POR_VUELTA = 4;
const mvBusy = new Set();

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
  for (const [pk, e] of players) {
    if (!e.lines && !e.tracked) continue;
    const name = e.name || st.players[pk]?.name || pk;
    const obj = (st.players[pk] = st.players[pk] || { onTarget: 0, shots: 0 });
    const p = jugador(obj, name, st.sides[pk] || "");
    if (p?.lado && !st.sides[pk]) st.sides[pk] = p.lado;
    if (obj.sub?.name) jugador(obj.sub, obj.sub.name, p?.lado || st.sides[pk] || "");
  }
  st.espnVivo = {
    at: Date.now(),
    estado: o.final ? "post" : o.estado || "in",
    detalle: String(o.detalle || "").slice(0, 20),
    reloj: String(o.reloj || "").slice(0, 12),
    periodo: Number(o.periodo) || 0,
  };
  if (cambios.length) st.updatedAt = new Date().toISOString();
  return { st, cambios, menos, goles };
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
    const { st, cambios, menos, goles } = mvMerge(db.stats[fk], o, statsPlayers(fk), f);
    db.stats[fk] = st;
    const reloj = mvReloj(st.espnVivo)?.t || o.detalle || "";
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
    if (cambios.length || manual) applyStatsToLines(fk);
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
  const r = mvReloj(st?.espnVivo),
    E = esc(fk);
  return (
    '<div class="mv-bar"><span class="mv-reloj" data-mv-reloj="' +
    E +
    '"' +
    (r ? "" : " hidden") +
    ">" +
    (r ? (r.vivo ? "🔴 " : "🏁 ") + esc(r.t) : "") +
    '</span><button type="button" class="btn sm mv-btn" data-mv-sync="' +
    E +
    '"' +
    (mvBusy.has(fk) ? " disabled" : "") +
    ">" +
    (mvBusy.has(fk) ? "Buscando en ESPN…" : "🔄 Actualizar con ESPN") +
    '</button><label class="mv-auto"><input type="checkbox" data-mv-auto' +
    (mvAutoOn() ? " checked" : "") +
    "> Auto cada 2 min</label>" +
    (st?.espnVivo?.at
      ? '<small class="mv-hace" data-mv-hace="' + E + '">ESPN · ' + mvHace(st.espnVivo.at) + "</small>"
      : "") +
    "</div>"
  );
}

// Barra sobre el marcador de la ficha.
{
  const prev = statsListHtml;
  statsListHtml = function (f) {
    const html = prev.apply(this, arguments);
    if (!html) return html;
    return html.replace('<section class="stats-list live-board">', (s) => s + mvBarHtml(f));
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
