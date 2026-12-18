// V115 · 👕 Alineaciones en la ficha del partido: la cancha con los dos onces (como en las apps de resultados).
// - ✅ Confirmadas: cuando ESPN publica los onces (≈1 h antes). En vivo y al final marcan goles, tarjetas y cambios.
// - 🔮 Posibles: antes de eso, el once más repetido de los últimos 3 partidos de cada equipo, sobre su formación
//   más usada. Cada jugador lleva cuántas veces fue titular («3/3»). No sabe de lesiones ni sanciones.
// Los datos los arma el servidor (/api/alineaciones, gratis, ESPN). Lo último visto queda guardado en el teléfono
// para verlo sin conexión. Tus jugadores (los de tus mercados) salen con un aro dorado 🎯.
"use strict";

const XI_KEY = "kal_xi_v1";
const xiMem = new Map(),
  xiPendiente = new Set();

function xiLeerGuardado() {
  try {
    return JSON.parse(localStorage.getItem(XI_KEY) || "{}") || {};
  } catch {
    return {};
  }
}
function xiGuardar(fk, v) {
  try {
    const todo = xiLeerGuardado();
    todo[fk] = v;
    // Solo los últimos 25 partidos (lo demás se vuelve a pedir si hace falta).
    const llaves = Object.keys(todo).sort((a, b) => (todo[b].at || 0) - (todo[a].at || 0));
    llaves.slice(25).forEach((k) => delete todo[k]);
    localStorage.setItem(XI_KEY, JSON.stringify(todo));
  } catch {}
}
function xiDe(fk) {
  if (!xiMem.has(fk)) {
    const g = xiLeerGuardado()[fk];
    if (g) xiMem.set(fk, g);
  }
  return xiMem.get(fk) || null;
}
// Cuánto sirve lo que ya hay antes de volver a preguntar.
function xiVigencia(d) {
  if (!d?.disponible) return 10 * 60000;
  if (d.final) return Infinity;
  const tipos = [d.local?.tipo, d.visitante?.tipo];
  if (d.estado === "in") return 60000;
  if (tipos.every((t) => t === "confirmada")) return 5 * 60000;
  // Posible: se revisa cada 2 min en la última hora antes del partido (es cuando salen los onces) y si no cada 10.
  const falta = Date.parse(d.fecha) - Date.now();
  return Number.isFinite(falta) && falta < 75 * 60000 ? 2 * 60000 : 10 * 60000;
}
function xiUrl(f) {
  const nombre = (n) => (typeof espnNombre === "function" ? espnNombre(n) : n);
  return (
    "/api/alineaciones?" +
    new URLSearchParams({ home: nombre(f.home), away: nombre(f.away), date: scheduleISO(f) || "" })
  );
}
async function xiPedir(f, forzar = false) {
  const fk = fixtureKey(f),
    actual = xiDe(fk);
  if (xiPendiente.has(fk)) return actual;
  if (!forzar && actual && Date.now() - actual.at < xiVigencia(actual.d)) return actual;
  if (!scheduleISO(f)) {
    const v = { at: Date.now(), d: { disponible: false, motivo: "El partido no tiene fecha." } };
    xiMem.set(fk, v);
    return v;
  }
  xiPendiente.add(fk);
  try {
    const r = await fetch(xiUrl(f), { headers: { accept: "application/json" } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(d?.error || "El servidor respondió " + r.status);
    const v = { at: Date.now(), d };
    xiMem.set(fk, v);
    xiGuardar(fk, v);
    return v;
  } catch (e) {
    // Sin conexión o error: se queda lo último guardado y se avisa; se reintenta en 2 min.
    const v = actual
      ? { ...actual, error: e?.message || "Sin conexión", at: Date.now() - xiVigencia(actual.d) + 120000 }
      : { at: Date.now() - 10 * 60000 + 120000, d: null, error: e?.message || "Sin conexión" };
    xiMem.set(fk, v);
    return v;
  } finally {
    xiPendiente.delete(fk);
  }
}
// Vuelve a pintar la ficha si sigue abierta en este partido y en esta pestaña.
function xiRepintar(fk) {
  if (typeof matchActiveTab === "undefined" || matchActiveTab !== "lineups" || !currentMatchRef) return;
  const ref = currentMatchRef,
    c = ref.draft ? { fixtures: draftSelections } : db.coupons.find((x) => x.id === ref.couponId),
    f = ref.draft ? draftSelections[Number(ref.fixtureIndex)] : c?.fixtures?.[Number(ref.fixtureIndex)];
  if (f && fixtureKey(f) === fk && $("matchModal")?.classList.contains("open")) renderMatchDetail(ref);
}

// ---------- Tus jugadores ----------
function xiApostados(merged) {
  const out = [];
  (merged ? [...merged.values()] : []).forEach((e) => {
    try {
      const p = typeof parsePlayerBet === "function" ? parsePlayerBet(e.m, e.f) : null;
      if (p?.name) out.push(p.name);
    } catch {}
  });
  return out;
}
function xiEsMio(nombre, apuestas) {
  if (!apuestas.length || typeof playerNameParts !== "function") return false;
  const partes = playerNameParts(nombre);
  return apuestas.some((a) => {
    if (samePlayerName(a, nombre)) return true;
    // «Haaland» a secas (como lo escriben algunas casas) = el apellido del jugador.
    const pa = playerNameParts(a);
    return pa.length === 1 && pa[0].length > 2 && partes.includes(pa[0]);
  });
}

// ---------- Dibujo ----------
const XI_RES = { W: "G", D: "E", L: "P" };
function xiColor(t, otro) {
  const c = /^#[0-9a-f]{6}$/i.test(t?.color || "") ? t.color : "";
  // Blanco o negro puro se ven mal en la cancha: se usa un tono por defecto (y distinto del rival).
  const defecto = otro === "#1d4ed8" ? "#b91c1c" : "#1d4ed8";
  if (!c || /^#(000000|ffffff)$/i.test(c)) return defecto;
  // Dos camisetas casi del mismo color (rojo y rojo): el visitante cambia para distinguirlos.
  if (otro && xiDistancia(c, otro) < 120) return defecto === otro ? "#0f766e" : defecto;
  return c;
}
function xiDistancia(a, b) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = rgb(a),
    y = rgb(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
function xiTextoSobre(hex) {
  const n = parseInt(hex.slice(1), 16),
    r = (n >> 16) & 255,
    g = (n >> 8) & 255,
    b = n & 255;
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#0b1220" : "#ffffff";
}
function xiFotoDe(j, equipo) {
  if (j.foto) return playerImageUrl(j.foto);
  try {
    const s = findSavedPlayer(j.nombre, equipo, readCrestDirectory());
    if (s && (s[1].photo || s[1].url)) return playerImageUrl(s[1].photo || s[1].url);
  } catch {}
  return "";
}
function xiChips(j, tipo, de) {
  if (tipo === "posible") {
    const n = Number(j.veces) || 0,
      cls = n >= de ? "xi-c3" : n >= 2 ? "xi-c2" : "xi-c1";
    return (
      '<span class="xi-chip ' +
      cls +
      '" title="Titular en ' +
      n +
      " de sus últimos " +
      de +
      ' partidos">' +
      n +
      "/" +
      de +
      "</span>" +
      (j.rojaPrevia
        ? '<span class="xi-ev" title="Expulsado en su último partido: puede estar sancionado">🟥</span>'
        : "")
    );
  }
  const ev = [];
  if (j.goles) ev.push("⚽" + (j.goles > 1 ? "×" + j.goles : ""));
  if (j.amarillas && !j.roja) ev.push("🟨");
  if (j.roja) ev.push("🟥");
  if (j.salio) ev.push('<span class="xi-sale">↓' + esc(String(j.salio === true ? "" : j.salio)) + "</span>");
  return ev.length ? '<span class="xi-ev">' + ev.join(" ") + "</span>" : "";
}
function xiJugador(j, t, color, apuestas) {
  const foto = xiFotoDe(j, t.nombre),
    mio = xiEsMio(j.nombre, apuestas);
  return (
    '<div class="xi-j' +
    (mio ? " xi-mio" : "") +
    '" title="' +
    esc(j.nombre + (j.pos ? " · " + j.pos : "") + (mio ? " · en tu cupón" : "")) +
    '"><div class="xi-foto" style="--xi-c:' +
    color +
    ";--xi-t:" +
    xiTextoSobre(color) +
    '">' +
    (foto
      ? '<img src="' +
        esc(foto) +
        '" alt="" loading="lazy" onerror="this.closest(\'.xi-j\')?.classList.add(\'xi-sinfoto\');this.remove()">'
      : "") +
    "<span>" +
    esc(j.dorsal || "") +
    "</span>" +
    (mio ? '<i class="xi-tuyo">🎯</i>' : "") +
    '</div><div class="xi-chips">' +
    xiChips(j, t.tipo, t.de || 3) +
    // Con foto el dorsal va junto al nombre; sin foto ya está en el círculo.
    '</div><div class="xi-nom">' +
    (foto && j.dorsal ? "<b>" + esc(j.dorsal) + "</b> " : "") +
    esc(j.corto || j.nombre) +
    "</div></div>"
  );
}
// arriba: el local ataca hacia abajo; su derecha queda a la izquierda de la pantalla.
function xiMitad(t, color, apuestas, arriba) {
  if (t?.tipo === "sin-datos" || !t?.filas?.length)
    return '<div class="xi-mitad xi-vacia"><p>' + esc(t?.motivo || "Sin alineación todavía.") + "</p></div>";
  let filas = t.filas.map((f) => (arriba ? [...f].reverse() : f));
  if (!arriba) filas = [...filas].reverse();
  return (
    '<div class="xi-mitad ' +
    (arriba ? "xi-arriba" : "xi-abajo") +
    '">' +
    filas
      .map(
        (f) =>
          '<div class="xi-fila" style="--xi-n:' +
          f.length +
          '">' +
          f.map((j) => xiJugador(j, t, color, apuestas)).join("") +
          "</div>",
      )
      .join("") +
    "</div>"
  );
}
function xiCabeza(t, f, lado, color) {
  const escudo = (lado === "local" ? f.homeCrest : f.awayCrest) || t?.escudo || "",
    nombre = (lado === "local" ? f.home : f.away) || t?.nombre || "";
  const tipo =
    t?.tipo === "confirmada"
      ? '<span class="xi-tipo xi-ok">✅ Confirmada</span>'
      : t?.tipo === "posible"
        ? '<span class="xi-tipo xi-pos">🔮 Posible</span>'
        : '<span class="xi-tipo">Sin datos</span>';
  return (
    '<div class="xi-cab" style="--xi-c:' +
    color +
    '">' +
    (escudo ? crestHTML(escudo, nombre) : "") +
    "<b>" +
    esc(nombre) +
    "</b>" +
    tipo +
    (t?.formacion ? '<span class="xi-form">' + esc(t.formacion) + "</span>" : "") +
    "</div>"
  );
}
function xiPie(t, nombre) {
  if (!t) return "";
  if (t.tipo === "posible" && t.base?.length)
    return (
      '<div class="xi-pie"><b>🔮 ' +
      esc(nombre) +
      "</b> · según sus últimos " +
      t.base.length +
      " partidos:<ul>" +
      t.base
        .map(
          (b) =>
            "<li>" +
            esc(new Date(b.fecha).toLocaleDateString("es-HN", { day: "numeric", month: "short" })) +
            " · " +
            esc(b.liga || b.comp || "") +
            " · vs " +
            esc(b.rival) +
            (b.marcador ? " " + esc(b.marcador) : "") +
            (XI_RES[b.res]
              ? ' <span class="xi-res xi-res-' + XI_RES[b.res] + '">' + XI_RES[b.res] + "</span>"
              : "") +
            (b.formacion ? ' <span class="muted">(' + esc(b.formacion) + ")</span>" : "") +
            "</li>",
        )
        .join("") +
      "</ul></div>"
    );
  if (t.tipo === "confirmada" && t.suplentes?.length)
    return (
      '<div class="xi-pie"><b>🪑 Suplentes de ' +
      esc(nombre) +
      '</b><div class="xi-banco">' +
      t.suplentes
        .map(
          (s) =>
            '<span class="' +
            (s.entro ? "xi-entro" : "") +
            '">' +
            (s.dorsal ? "<i>" + esc(s.dorsal) + "</i> " : "") +
            esc(s.corto || s.nombre) +
            (s.entro ? " ↑" + esc(String(s.entro === true ? "" : s.entro)) : "") +
            (s.goles ? " ⚽" : "") +
            (s.roja ? " 🟥" : s.amarillas ? " 🟨" : "") +
            "</span>",
        )
        .join("") +
      "</div></div>"
    );
  return "";
}
function xiPanel(f, merged) {
  const fk = fixtureKey(f),
    v = xiDe(fk);
  if (!v || Date.now() - v.at >= xiVigencia(v.d)) {
    xiPedir(f).then(() => xiRepintar(fk));
    if (!v?.d)
      return '<div class="xi-wrap"><p class="muted xi-cargando"><span class="spinner"></span> Buscando las alineaciones en ESPN…</p></div>';
  }
  const d = v.d;
  if (!d?.disponible)
    return (
      '<div class="xi-wrap"><div class="empty">👕 ' +
      esc(d?.motivo || v.error || "No se pudieron cargar las alineaciones.") +
      '</div><button type="button" class="btn sm" data-xi-actualizar>↻ Reintentar</button></div>'
    );
  const apuestas = xiApostados(merged),
    cl = xiColor(d.local),
    cv = xiColor(d.visitante, cl);
  const ambasPosibles = d.local?.tipo !== "confirmada" && d.visitante?.tipo !== "confirmada";
  const titulo = [d.local?.tipo, d.visitante?.tipo].every((t) => t === "confirmada")
    ? "✅ Alineaciones confirmadas"
    : ambasPosibles
      ? "🔮 Posibles alineaciones"
      : "👕 Alineaciones";
  const hora = new Date(v.at).toLocaleTimeString("es-HN", { hour: "numeric", minute: "2-digit" });
  return (
    '<div class="xi-wrap"><div class="xi-titulo"><b>' +
    titulo +
    '</b><button type="button" class="btn sm" data-xi-actualizar title="Volver a consultar ESPN">↻ ' +
    esc(hora) +
    "</button></div>" +
    (ambasPosibles
      ? '<p class="small muted xi-aviso">Armadas con los onces de sus últimos 3 partidos (el número es cuántas veces fue titular). No toman en cuenta lesiones ni sanciones: las confirmadas salen ≈1 h antes del partido y aparecen aquí solas.</p>'
      : "") +
    (v.error ? '<p class="small muted">⚠️ Sin conexión: se muestra lo último guardado.</p>' : "") +
    xiCabeza(d.local, f, "local", cl) +
    '<div class="xi-cancha">' +
    xiMitad(d.local, cl, apuestas, true) +
    '<div class="xi-centro"></div>' +
    xiMitad(d.visitante, cv, apuestas, false) +
    "</div>" +
    xiCabeza(d.visitante, f, "visitante", cv) +
    (apuestas.length ? '<p class="small muted">🎯 = jugador de tus mercados.</p>' : "") +
    xiPie(d.local, f.home) +
    xiPie(d.visitante, f.away) +
    '<p class="small muted xi-fuente">Fuente: ESPN' +
    (d.local?.tipo === "posible" || d.visitante?.tipo === "posible"
      ? " (onces de partidos anteriores)"
      : "") +
    ".</p></div>"
  );
}

// La pestaña usa el panel de la ficha (como 🏁 Final).
{
  const prevPanel = renderMatchDataPanel;
  renderMatchDataPanel = function (tab, f, merged) {
    if (tab === "lineups") return xiPanel(f, merged);
    return prevPanel.apply(this, arguments);
  };
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-xi-actualizar]");
  if (!b || !currentMatchRef) return;
  const ref = currentMatchRef,
    c = ref.draft ? { fixtures: draftSelections } : db.coupons.find((x) => x.id === ref.couponId),
    f = ref.draft ? draftSelections[Number(ref.fixtureIndex)] : c?.fixtures?.[Number(ref.fixtureIndex)];
  if (!f) return;
  b.disabled = true;
  b.textContent = "Consultando…";
  await xiPedir(f, true);
  xiRepintar(fixtureKey(f));
});
// Con la pestaña abierta, se pone al día sola (en vivo cada minuto; antes del partido, cuando salen los onces).
if (!navigator.webdriver)
  setInterval(() => {
    if (document.visibilityState !== "visible" || matchActiveTab !== "lineups" || !currentMatchRef) return;
    if (!$("matchModal")?.classList.contains("open")) return;
    const ref = currentMatchRef,
      c = ref.draft ? { fixtures: draftSelections } : db.coupons.find((x) => x.id === ref.couponId),
      f = ref.draft ? draftSelections[Number(ref.fixtureIndex)] : c?.fixtures?.[Number(ref.fixtureIndex)];
    const v = f && xiDe(fixtureKey(f));
    if (f && v && Date.now() - v.at >= xiVigencia(v.d)) xiPedir(f).then(() => xiRepintar(fixtureKey(f)));
  }, 30000);
