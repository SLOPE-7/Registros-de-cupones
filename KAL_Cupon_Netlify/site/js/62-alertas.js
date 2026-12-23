// V73 · Avisos durante el partido (configurables), con datos en vivo de ESPN por /api/vivo.
// Mientras KAL está abierta, cada 2 minutos se revisan SOLO tus partidos con mercados pendientes, desde 90 min
// antes del inicio hasta 3 h 30 min después (máximo 6 a la vez, una sola consulta para todos). Avisos:
//   📋 alineación confirmada · ⚠️ jugador de tu mercado fuera del once · 🟥 roja · ✅/❌ línea de tu mercado
//   (goles, córners, tarjetas, remates…) · 📉 el partido va en contra de tu apuesta (desde el 60') · 🏁 resultado oficial.
// V74: con las notificaciones activadas, los revisa el servidor cada minuto (V107; antes 5) aunque KAL esté cerrada (cloudflare/
// avisos.mjs) y la app solo trae el historial. Se eligen en Ajustes → 🔔 Avisos. Lo ya avisado se recuerda (kal_alertas_estado) para no repetirlo, y todo queda en
// un historial (kal_alertas_hist). No toca tus cupones ni tu progreso: solo avisa.
"use strict";

const AL_TIPOS_KEY = "kal_alertas_tipos",
  AL_ESTADO_KEY = "kal_alertas_estado",
  AL_HIST_KEY = "kal_alertas_hist";
const AL_TIPOS = [
  ["alineacion", "👥 Onces confirmados, con cómo quedó cada jugador tuyo", "antes de empezar"],
  ["ausente", "⚠️ Tu jugador en el banco o no aparece (si los onces salen ya empezado)", ""],
  ["roja", "🟥 Tarjeta roja, con el nombre del expulsado", ""],
  ["cambio", "🔁 Cambio de un jugador de tu mercado", "sale (y quién entra) o entra desde el banco"],
  ["punto", "🎯 Falta 1: a tu «Más de» le falta 1", "goles, córners, tarjetas, remates…"],
  ["linea", "✅ Línea ganada / ❌ línea perdida", "goles, córners, tarjetas, remates…"],
  ["marcador", "⚽ Marcador en vivo: empezó, cada gol y descanso", "uno por partido que se va actualizando"],
  ["contra", "📉 Va en contra de tu apuesta", "desde el minuto 60"],
  ["oficial", "🏁 Final del partido", "Completo ✅ o Incompleto ❌"],
];
const AL_CADA = 120000;
const alLeer = (k, def) => {
  try {
    return JSON.parse(localStorage.getItem(k) || "null") ?? def;
  } catch {
    return def;
  }
};
const alGuardar = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};
function alTipos() {
  const t = alLeer(AL_TIPOS_KEY, {}) || {},
    r = { activo: t.activo !== false, marcar: t.marcar !== false };
  AL_TIPOS.forEach(([k]) => (r[k] = t[k] !== false));
  return r;
}

// Lo que cada aviso necesita de un partido de la agenda (tu apuesta, tus líneas y tus jugadores).
function alArmar(g, open) {
  const f = g.f,
    lineas = [];
  let apoyo = 0;
  for (const x of g.markets.filter((y) => marketIsActive(y.m, y.coupons, open))) {
    const t = crestNorm((x.m.market || "") + " " + (x.m.pick || ""));
    const li = parseLine(x.m, x.f),
      bet = parsePlayerBet(x.m, x.f),
      id = marketKey(x.f, x.m).slice(0, 160),
      texto = shortMarket(x.m, x.f);
    if (li && !/mitad|tiempo|half/.test(t)) {
      const lado = li.player ? null : marketSide(x.m, x.f);
      if (lado !== "?")
        lineas.push({
          id,
          texto,
          cat: li.cat,
          dir: li.dir,
          line: li.line,
          lado: lado === "home" || lado === "away" ? lado : null,
          jugador: li.player?.name || null,
          // V129 · «… y suplente / Incl. suplente»: el texto corto no lo trae, así que viaja aparte.
          // V130 · Siempre se dice sí o no: sin este dato el servidor no da por perdido un cambio.
          ...(li.player ? { supl: !!li.incl } : {}),
        });
    } else if (bet) lineas.push({ id, texto, cat: "jugador", dir: "over", line: 0, jugador: bet.name });
    else if (typeof outcomeSpec === "function") {
      // V126 · 1X2, doble oportunidad, ambos marcan, sin empate, hándicap: van con una tabla del resultado para
      // cada marcador de 0-0 a 9-9 (w gana, l pierde, v nulo). El servidor la mira con el marcador final de ESPN.
      // V135 · Los del primer tiempo van igual, pero el servidor los mira con el marcador del descanso.
      const mitad = halfSpec(x.m, x.f),
        spec = mitad || (/mitad|tiempo|half|descanso/.test(t) ? null : outcomeSpec(x.m, x.f));
      if (spec) {
        let tabla = "";
        for (let gh = 0; gh < 10; gh++)
          for (let ga = 0; ga < 10; ga++)
            tabla += { won: "w", lost: "l", void: "v" }[outcomeResult(spec, gh, ga)] || "?";
        if (/^[wlv]{100}$/.test(tabla))
          lineas.push({ id, texto, cat: mitad ? "mitad" : "resultado", dir: "over", line: 0, tabla });
      }
    }
    apoyo += rxRespaldo(x.m, x.f, "p1") - rxRespaldo(x.m, x.f, "p2");
  }
  return {
    id: fixtureKey(f).slice(0, 120),
    home: f.home,
    away: f.away,
    date: scheduleISO(f),
    kickoff: g.start.toISOString(),
    apuesta: apoyo > 0 ? "home" : apoyo < 0 ? "away" : null,
    lineas: lineas.slice(0, 30),
  };
}
// Tus partidos que se pueden revisar ahora (de 90 min antes a 3 h 30 min después del inicio; máximo 6).
function alPartidos(now = Date.now()) {
  const open = openCouponIds();
  return agendaGroups()
    .groups.filter(
      (g) =>
        g.pending &&
        g.start &&
        now >= g.start.getTime() - 90 * 60000 &&
        now <= g.start.getTime() + 210 * 60000,
    )
    .sort((a, b) => a.start - b.start)
    .slice(0, 6)
    .map((g) => alArmar(g, open));
}

// V74 · Con las notificaciones del teléfono activadas, el servidor revisa tus partidos aunque KAL esté cerrada.
const alPushActivo = () =>
  alTipos().activo &&
  alertCfg().enabled &&
  typeof pushSupported === "function" &&
  pushSupported() &&
  Notification.permission === "granted";
// Cada partido de los avisos de siempre lleva también lo que el servidor necesita para revisarlo en vivo.
if (typeof upcomingMatches === "function") {
  const alUpcomingOriginal = upcomingMatches;
  upcomingMatches = function () {
    const ms = alUpcomingOriginal();
    if (!alTipos().activo) return ms;
    const open = openCouponIds(),
      extra = new Map();
    agendaGroups().groups.forEach((g) => {
      if (g.pending && g.start) {
        const p = alArmar(g, open);
        extra.set(p.id, p);
      }
    });
    const conVivo = (p) => ({
      home: p.home,
      away: p.away,
      date: p.date,
      apuesta: p.apuesta,
      lineas: p.lineas,
      grupos: p.grupos || [],
      perd: p.perd || [],
    });
    const lista = ms.map((m) => (extra.has(m.id) ? { ...m, vivo: conVivo(extra.get(m.id)) } : m));
    // Al guardar en el servidor también van los partidos ya en juego (si no, dejaría de seguirlos a mitad).
    if (alIncluirEnJuego) {
      const ya = new Set(lista.map((m) => m.id)),
        now = Date.now();
      for (const p of extra.values()) {
        const t = Date.parse(p.kickoff);
        if (ya.has(p.id) || now < t || now > t + 210 * 60000) continue;
        lista.push({
          id: p.id,
          name: p.home + " vs " + p.away,
          title: p.home + " vs " + p.away,
          body: "",
          kickoff: p.kickoff,
          start: new Date(t),
          vivo: conVivo(p),
        });
      }
    }
    return lista;
  };
}
let alIncluirEnJuego = false;
if (typeof syncAlerts === "function") {
  const alSyncOriginal = syncAlerts;
  syncAlerts = async function (force) {
    alIncluirEnJuego = true;
    try {
      return await alSyncOriginal(force);
    } finally {
      alIncluirEnJuego = false;
    }
  };
}
if (typeof postAlerts === "function") {
  const alPostOriginal = postAlerts;
  postAlerts = function (body) {
    if (body?.accion === "guardar") {
      const t = alTipos();
      body = { ...body, vivo: { activo: t.activo, tipos: t } };
    }
    return alPostOriginal(body);
  };
}
// Trae del servidor los avisos que ya te llegaron al teléfono (para el historial y la 🔔).
async function alSincHistorial() {
  if (!alPushActivo()) return 0;
  try {
    const sub = await pushSubscription(false);
    if (!sub) return 0;
    const d = await postAlerts({ accion: "historial", endpoint: sub.endpoint });
    const hist = alLeer(AL_HIST_KEY, []) || [],
      ya = new Set(hist.map((x) => x.at + "|" + x.titulo + (x.gemela ? "|" + x.mercado : "")));
    const nuevos = (d.historial || [])
      .filter((x) => !ya.has(x.at + "|" + x.titulo + (x.gemela ? "|" + x.mercado : "")))
      .map((x) => ({ ...x, visto: false, telefono: true }));
    if (!nuevos.length) return 0;
    alMarcarMercados(nuevos);
    alGuardar(AL_HIST_KEY, [...nuevos, ...hist].sort((a, b) => b.at - a.at).slice(0, 40));
    alBadge();
    return nuevos.length;
  } catch {
    return 0;
  }
}

let alOcupado = false,
  alUltima = alLeer("kal_alertas_ultima", null);
async function alRevisar(forzar = false) {
  const t = alTipos();
  if (!t.activo || alOcupado || (document.hidden && !forzar)) return { n: 0, omitido: true };
  if (alPushActivo()) {
    // Las revisa el servidor y llegan como notificación; aquí solo se trae el historial.
    if (!forzar) return { n: 0, omitido: true };
    return { n: alPartidos().length, eventos: await alSincHistorial(), telefono: true };
  }
  const ps = alPartidos();
  if (!ps.length) return { n: 0 };
  alOcupado = true;
  try {
    const estados = alLeer(AL_ESTADO_KEY, {}) || {};
    const r = await fetch("/api/vivo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        partidos: ps,
        estados: Object.fromEntries(ps.map((p) => [p.id, estados[p.id]?.e || {}])),
        tipos: t,
      }),
      signal: AbortSignal.timeout(25000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(d.error || "El servicio en vivo no respondió.");
    const nuevos = [];
    for (const x of d.resultados || []) {
      if (x.disponible) estados[x.id] = { e: x.nuevo || {}, at: Date.now() };
      const p = ps.find((y) => y.id === x.id);
      for (const ev of x.eventos || []) nuevos.push({ ...ev, partido: p ? p.home + " vs " + p.away : "" });
    }
    const limite = Date.now() - 3 * 86400000;
    Object.keys(estados).forEach((k) => estados[k].at < limite && delete estados[k]);
    alGuardar(AL_ESTADO_KEY, estados);
    alUltima = {
      at: Date.now(),
      n: ps.length,
      vistos: (d.resultados || []).filter((x) => x.disponible).length,
    };
    alGuardar("kal_alertas_ultima", alUltima);
    if (nuevos.length) {
      alMarcarMercados(nuevos);
      // V129 · La copia del mismo mercado en otro cupón se marca, pero no se avisa dos veces.
      const visibles = nuevos.filter((e) => !e.gemela);
      if (visibles.length) alAvisar(visibles);
    }
    return { n: ps.length, eventos: nuevos.length };
  } catch (e) {
    return { n: ps.length, error: e.message };
  } finally {
    alOcupado = false;
  }
}

// V75 · Línea alcanzada (Más de) → ganado; línea pasada (Menos de) → perdido. Solo si el mercado sigue pendiente,
// con setMarketStatus (queda en el historial y se puede deshacer). La barra de progreso toma el número de ESPN.
const alConSuplente = (m) =>
  /incl\.?\s*suplente|y suplente|incl\.?\s*sub/i.test((m?.market || "") + " " + (m?.pick || ""));
// V129 · Una vez: lo que la V128 marcó «perdido» por un cambio en un mercado «y suplente» vuelve a pendiente.
// Solo lo que marcó sola la app (ESPN) y cuyo aviso decía «sustituido en el»; lo marcado a mano no se toca.
function alReparaSuplentes() {
  const hist = (alLeer(AL_HIST_KEY, []) || []).filter(
    (x) => x.tipo === "linea" && /sustituido en el/.test(x.texto || ""),
  );
  if (!hist.length || !db?.coupons) return 0;
  const claves = new Set(),
    cupones = new Set();
  for (const c of db.coupons)
    for (const f of c.fixtures)
      for (const m of f.markets) {
        const key = marketKey(f, m),
          p = db.progress?.[key];
        if (m.settlement !== "lost" || p?.auto !== "lost" || p?.fuente !== "ESPN" || !alConSuplente(m))
          continue;
        if (!hist.some((x) => x.mercado === key.slice(0, 160))) continue;
        claves.add(key);
        cupones.add("per|" + c.id);
      }
  if (!claves.size) return 0;
  for (const key of claves) delete db.progress[key].auto;
  setMarketStatus([...claves].join("||"), "pending");
  // Si después se pierde de verdad, se vuelve a avisar.
  const per = alLeer("kal_perdidos_avisos", null);
  if (Array.isArray(per))
    alGuardar(
      "kal_perdidos_avisos",
      per.filter((k) => !cupones.has(k)),
    );
  toast("Corregido: " + claves.size + " mercado(s) «y suplente» volvieron a pendiente.");
  return claves.size;
}
setTimeout(() => {
  try {
    alReparaSuplentes();
  } catch {}
}, 2500);

function alMarcarMercados(eventos) {
  if (!alTipos().marcar) return 0;
  let n = 0;
  for (const ev of eventos) {
    if (ev.tipo !== "linea" || !ev.mercado || !/^(won|lost)$/.test(ev.resultado || "")) continue;
    let key = null,
      m = null;
    for (const c of db.coupons)
      for (const f of c.fixtures)
        for (const x of f.markets)
          if (!key && marketKey(f, x).slice(0, 160) === ev.mercado) ((key = marketKey(f, x)), (m = x));
    if (!key || (m.settlement && m.settlement !== "pending")) continue;
    // V129 · Error de la V128: «sustituido» no pierde un «y suplente» (avisos viejos que aún llegan).
    if (ev.resultado === "lost" && /sustituido en el/.test(ev.texto || "") && alConSuplente(m)) continue;
    const valor = Number(ev.valor);
    if (Number.isFinite(valor)) {
      db.progress = db.progress || {};
      const p = { ...(db.progress[key] || { count: 0 }) };
      if (valor > (Number(p.count) || 0)) p.count = valor;
      p.auto = ev.resultado;
      p.fuente = "ESPN";
      p.updatedAt = new Date().toISOString();
      db.progress[key] = p;
    }
    setMarketStatus(key, ev.resultado);
    ev.marcado = true;
    n++;
  }
  return n;
}

function alAvisar(nuevos) {
  const hist = alLeer(AL_HIST_KEY, []) || [];
  const ahora = Date.now();
  nuevos.forEach((ev, i) => hist.unshift({ ...ev, at: ahora + i, visto: false }));
  alGuardar(AL_HIST_KEY, hist.slice(0, 40));
  alBadge();
  const ev = nuevos[0],
    mas = nuevos.length > 1 ? ` <small>(+${nuevos.length - 1} en 🔔)</small>` : "";
  if (alertCfg().inApp !== false && typeof showLiveAlert === "function")
    showLiveAlert(`<b>${esc(ev.titulo)}</b> ${esc(ev.texto)}${mas}`, { title: ev.partido });
  // Si la app está en segundo plano y diste permiso, también como notificación del teléfono.
  try {
    if (document.hidden && alertCfg().enabled && Notification.permission === "granted")
      navigator.serviceWorker.ready.then((reg) =>
        nuevos.forEach((x) =>
          reg.showNotification(x.titulo, {
            body: x.texto,
            tag: x.marcador ? "kal-marcador-" + (x.partido || "") : "kal-vivo-" + x.tipo + "-" + x.at,
            renotify: true,
            data: { url: "/" },
          }),
        ),
      );
  } catch {}
}

// Número de avisos sin ver en la campana 🔔.
function alBadge() {
  const b = $("bellBtn");
  if (!b) return;
  const n = (alLeer(AL_HIST_KEY, []) || []).filter((x) => !x.visto).length;
  let s = b.querySelector(".bell-badge");
  if (!n) return s?.remove();
  if (!s) {
    s = document.createElement("span");
    s.className = "bell-badge";
    b.appendChild(s);
  }
  s.textContent = n > 9 ? "9+" : String(n);
  b.setAttribute("aria-label", `Avisos de partidos (${n} sin ver)`);
}
function alMarcarVistos() {
  const hist = alLeer(AL_HIST_KEY, []) || [];
  if (!hist.some((x) => !x.visto)) return;
  alGuardar(
    AL_HIST_KEY,
    hist.map((x) => ({ ...x, visto: true })),
  );
  alBadge();
}

function alVivoHtml() {
  const t = alTipos(),
    hist = alLeer(AL_HIST_KEY, []) || [];
  const hora = (ms) =>
    new Date(ms).toLocaleString("es-HN", {
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const tipos = AL_TIPOS.map(
    ([k, lab, nota]) =>
      `<label class="check"><input type="checkbox" data-al-tipo="${k}"${t[k] ? " checked" : ""}${t.activo ? "" : " disabled"}> <span>${esc(lab)}${nota ? `<small class="muted al-nota">${esc(nota)}</small>` : ""}</span></label>`,
  ).join("");
  const lista = hist.length
    ? `<ul class="al-hist">${hist
        .slice(0, 15)
        .map(
          (x) =>
            `<li${x.visto ? "" : ' class="is-nuevo"'}><small>${esc(hora(x.at))}</small><b>${esc(x.titulo)}</b><span>${esc(x.texto)}</span>${x.marcado ? '<i class="al-marcado">🏷️ Marcado en tu cupón (se puede deshacer)</i>' : ""}${
              x.tipo === "ausente" && / no está en el once$/.test(x.titulo || "")
                ? '<i class="al-viejo">ℹ️ Aviso anterior a la V79: con nombres de dos apellidos podía fallar (Nico Paz sí era titular). Revisa la alineación.</i>'
                : ""
            }</li>`,
        )
        .join("")}</ul>`
    : '<p class="small muted">Aún no hay avisos.</p>';
  const ultima = alUltima?.at
    ? `Última revisión: ${hora(alUltima.at)} · ${alUltima.n} partido${alUltima.n === 1 ? "" : "s"}`
    : "Todavía no se ha revisado ningún partido.";
  return `<div class="al-vivo" id="alVivo"><h4>⚽ Avisos durante el partido</h4>
    <label class="check"><input type="checkbox" data-al-tipo="activo"${t.activo ? " checked" : ""}> Revisar mis partidos en vivo (ESPN, gratis)</label>
    <div class="al-tipos">${tipos}</div>
    <label class="check"><input type="checkbox" data-al-tipo="marcar"${t.marcar ? " checked" : ""}${t.activo ? "" : " disabled"}> <span>🏷️ Marcar solo mi mercado como ganado o perdido cuando ESPN confirme la línea<small class="muted al-nota">necesita el aviso de línea encendido; se puede deshacer</small></span></label>
    ${
      alPushActivo()
        ? '<p class="notice ok">📲 Te llegan como notificación del teléfono aunque KAL esté cerrada: el servidor revisa tus partidos en juego cada minuto.</p>'
        : '<p class="small muted">Funcionan mientras KAL está abierta (cada 2 minutos). Para recibirlos con KAL cerrada, activa arriba «🔔 Activar avisos en este teléfono».</p>'
    }
    <p class="small muted">Solo se revisan tus partidos con mercados pendientes, desde 90 min antes hasta el final. Si un dato no lo publica ESPN (por ejemplo, córners de una liga pequeña), ese aviso no se da.</p>
    <p class="small muted">💱 Cambios de cuota: no hay una fuente gratis y confiable de cuotas en vivo, así que ese aviso no está disponible.</p>
    <div class="row"><button type="button" class="btn sm" data-al-revisar>↻ Revisar ahora</button><span class="small muted al-ultima">${esc(ultima)}</span></div>
    <h4>🗂️ Historial de avisos</h4>${lista}</div>`;
}

if (typeof renderAlertsBox === "function") {
  const alRenderAlertsBoxOriginal = renderAlertsBox;
  renderAlertsBox = function () {
    alRenderAlertsBoxOriginal();
    const el = $("alertsBox");
    if (!el) return;
    el.insertAdjacentHTML("beforeend", alVivoHtml());
    if (activeView === "settings") alMarcarVistos();
  };
}
document.addEventListener("change", (e) => {
  const c = e.target.closest("[data-al-tipo]");
  if (!c) return;
  const t = alLeer(AL_TIPOS_KEY, {}) || {};
  t[c.dataset.alTipo] = c.checked;
  alGuardar(AL_TIPOS_KEY, t);
  renderAlertsBox();
  if (typeof syncAlerts === "function") syncAlerts(true).catch(() => {});
});
document.addEventListener("click", async (e) => {
  if (!e.target.closest("[data-al-revisar]")) return;
  const b = e.target.closest("[data-al-revisar]");
  b.disabled = true;
  const r = await alRevisar(true);
  b.disabled = false;
  renderAlertsBox();
  toast(
    !alTipos().activo
      ? "Activa «Revisar mis partidos en vivo» primero."
      : r.error
        ? r.error
        : !r.n
          ? "Ahora no hay partidos tuyos por empezar o en juego."
          : r.eventos
            ? r.eventos + " aviso(s) nuevo(s)."
            : r.telefono
              ? "Los avisos te llegan al teléfono; no hay nuevos en el historial."
              : "Revisado: nada nuevo por ahora.",
  );
});
setInterval(() => alRevisar(), AL_CADA);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (alPushActivo()) alSincHistorial();
  else if (!alUltima?.at || Date.now() - alUltima.at > 60000) alRevisar();
});
setTimeout(alSincHistorial, 4000);
// Primera revisión unos segundos después de abrir (la app termina de cargar antes).
setTimeout(alBadge, 1500);
setTimeout(() => alRevisar(), 15000);
