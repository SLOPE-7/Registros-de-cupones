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

// V118 · Tus jugadores con sus mercados (para el bloque «🎯 Tus jugadores»).
function xiApostadosDet(merged) {
  const out = new Map();
  (merged ? [...merged.values()] : []).forEach((e) => {
    try {
      const p = typeof parsePlayerBet === "function" ? parsePlayerBet(e.m, e.f) : null;
      if (!p?.name) return;
      const k = crestNorm(p.name);
      if (!out.has(k)) out.set(k, { name: p.name, mercados: [] });
      const txt = String((e.m.market || "") + " → " + (e.m.pick || "")).trim();
      if (!out.get(k).mercados.includes(txt)) out.get(k).mercados.push(txt);
    } catch {}
  });
  return [...out.values()];
}
// V118 · Qué tanto se parece el nombre de la casa al de ESPN: 3 igual · 2.5 apellido + nombre compatible
// («Nicolas Paz Martinez» / «Nico Paz», «Anastasios Douvikas» / «Tasos Douvikas») · 2 apellido único sin nombre
// («Eli Kroupi Jr» / «Junior Kroupi») · 1 solo el apellido · 0 nada.
const XI_SUFIJOS = new Set(["jr", "junior", "sr", "ii", "iii", "filho", "neto"]);
function xiPartes(n) {
  return String(n || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((t) => t.length >= 2);
}
function xiParecido(apuesta, nombre) {
  try {
    if (samePlayerName(apuesta, nombre)) return 3;
  } catch {}
  const B = xiPartes(apuesta).filter((t) => !XI_SUFIJOS.has(t)),
    E = xiPartes(nombre).filter((t) => !XI_SUFIJOS.has(t));
  if (!B.length || !E.length) return 0;
  if (E.length === 1) return B.includes(E[0]) && E[0].length >= 4 ? (B.length === 1 ? 3 : 2) : 0;
  if (B.length === 1) return E.includes(B[0]) && B[0].length >= 4 ? 2 : 0;
  const ap = E[E.length - 1];
  if (!B.includes(ap) || ap.length < 3) return 0;
  const nom = E[0];
  const compatible = B.some(
    (t) =>
      t !== ap &&
      (t === nom ||
        (Math.min(t.length, nom.length) >= 3 && (t.startsWith(nom) || nom.startsWith(t) || t.endsWith(nom)))),
  );
  return compatible ? 2.5 : 1;
}
// Para cada apuesta, el jugador que mejor coincide entre todos los dibujados (los dos equipos, banco incluido).
function xiResolver(apuestas, todos) {
  return apuestas.map((a) => {
    let mejor = 0,
      hits = [];
    for (const x of todos) {
      const sc = xiParecido(a.name, x.j.nombre);
      if (sc > mejor) {
        mejor = sc;
        hits = [x];
      } else if (sc && sc === mejor) hits.push(x);
    }
    // Solo el apellido cuenta si nadie más lo tiene.
    const ok = mejor >= 2 || (mejor === 1 && hits.length === 1);
    return { ...a, hit: ok ? hits[0] : null };
  });
}
let xiMios = new Set();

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
// V116 · La foto que guardaste tú (📷) manda; si no hay, la de ESPN. Devuelve la dirección tal cual (sin resolver).
function xiFotoCruda(j, equipos) {
  try {
    const dir = readCrestDirectory();
    for (const eq of equipos.filter(Boolean)) {
      const s = findSavedPlayer(j.nombre, eq, dir);
      if (s && (s[1].photo || s[1].url)) return s[1].photo || s[1].url;
    }
    const s = findSavedPlayer(j.nombre, "", dir);
    if (s && (s[1].photo || s[1].url)) return s[1].photo || s[1].url;
  } catch {}
  return j.foto || "";
}
function xiFotoDe(j, equipos) {
  const u = xiFotoCruda(j, equipos);
  return u ? playerImageUrl(u) : "";
}
// Jugadores dibujados (para abrir su ficha o cambiar su foto sin meter todo en el HTML).
const xiJug = new Map();
function xiRegistrar(j, t) {
  const k = (t._lado || "") + ":" + (j.id || j.nombre);
  xiJug.set(k, { j, t });
  return k;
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
  const foto = xiFotoDe(j, [t._kal, t.nombre]),
    k = xiRegistrar(j, t),
    mio = xiMios.has(k);
  return (
    '<div class="xi-j' +
    (mio ? " xi-mio" : "") +
    '" role="button" tabindex="0" data-xi-j="' +
    esc(k) +
    '" title="' +
    esc(
      j.nombre + (j.pos ? " · " + j.pos : "") + (mio ? " · en tu cupón" : "") + " · toca para ver su ficha",
    ) +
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
    '<button type="button" class="xi-cam" data-xi-foto="' +
    esc(k) +
    '" aria-label="Cambiar la foto de ' +
    esc(j.nombre) +
    '">📷</button></div><div class="xi-chips">' +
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
// V118 · Banco con foto: los suplentes (confirmada) o los suplentes probables (posible), y la lista de partidos.
function xiBancoHtml(t, nombre, color) {
  const lista = t.tipo === "confirmada" ? t.suplentes || [] : t.tipo === "posible" ? t.banco || [] : [];
  if (!lista.length) return "";
  const de = t.de || 3;
  const tarjeta = (s0) => {
    const s = t.tipo === "posible" ? { ...s0, _rol: "banco" } : s0;
    const k = xiRegistrar(s, t),
      foto = xiFotoDe(s, [t._kal, t.nombre]),
      mio = xiMios.has(k);
    let sub = "";
    if (t.tipo === "confirmada")
      sub = [
        s.entro ? "↑" + (s.entro === true ? "" : s.entro) : "",
        s.goles ? "⚽" + (s.goles > 1 ? "×" + s.goles : "") : "",
        s.roja ? "🟥" : s.amarillas ? "🟨" : "",
      ]
        .filter(Boolean)
        .join(" ");
    else
      sub =
        (s.veces ? "Tit " + s.veces + "/" + de : "") +
        (s.entro ? (s.veces ? " · " : "") + "Entró " + s.entro : "") +
        (!s.veces && !s.entro ? "Convocado " + s.convocado + "/" + de : "");
    return (
      '<button type="button" class="xi-b' +
      (t.tipo === "confirmada" && s.entro ? " xi-entro" : "") +
      (mio ? " xi-mio" : "") +
      '" data-xi-j="' +
      esc(k) +
      '" title="' +
      esc(s.nombre + " · toca para ver su ficha") +
      '"><span class="xi-bf" style="--xi-c:' +
      color +
      ";--xi-t:" +
      xiTextoSobre(color) +
      '">' +
      (foto ? '<img src="' + esc(foto) + '" alt="" loading="lazy" onerror="this.remove()">' : "") +
      "<i>" +
      esc(s.dorsal || "") +
      "</i>" +
      (mio ? '<em class="xi-tuyo">🎯</em>' : "") +
      '</span><span class="xi-bn">' +
      esc(s.corto || s.nombre) +
      "</span>" +
      (sub ? "<small> " + esc(sub) + "</small>" : "") +
      "</button>"
    );
  };
  return (
    '<div class="xi-pie"><b>🪑 ' +
    (t.tipo === "posible" ? "Suplentes probables de " : "Suplentes de ") +
    esc(nombre) +
    "</b>" +
    (t.tipo === "posible"
      ? '<p class="small muted xi-pie-nota">Los que más jugaron en esos partidos sin entrar al posible once.</p>'
      : "") +
    '<div class="xi-banco">' +
    lista.map(tarjeta).join("") +
    "</div></div>"
  );
}
function xiPie(t, nombre) {
  if (!t) return "";
  if (t.tipo === "posible" && t.base?.length)
    return (
      '<details class="xi-pie xi-base"><summary><b>📋 ' +
      esc(nombre) +
      "</b> · según sus últimos " +
      t.base.length +
      " partidos</summary><ul>" +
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
      "</ul></details>"
    );
  return "";
}
// V118 · «🎯 Tus jugadores»: dónde está cada jugador de tus mercados en estas alineaciones.
function xiTusJugadores(res) {
  if (!res.length) return "";
  const fila = (r) => {
    const h = r.hit,
      j = h?.j,
      t = h?.t,
      de = t?.de || 3,
      incl = r.mercados.some((m) => /suplente|sustituto/i.test(m));
    let ico = "❓",
      txt = "",
      cls = "xi-tj-nd";
    if (!h) {
      txt = "No aparece en estas alineaciones" + (incl ? " · tu mercado incluye al suplente" : "");
    } else if (t.tipo === "confirmada" && h.donde === "xi") {
      ico = "✅";
      cls = "xi-tj-ok";
      txt = "Titular" + (j.salio ? " · salió " + (j.salio === true ? "" : j.salio) : "");
    } else if (t.tipo === "confirmada") {
      ico = j.entro ? "🔄" : "🪑";
      cls = j.entro ? "xi-tj-ok" : "xi-tj-mal";
      txt =
        (j.entro ? "Entró " + (j.entro === true ? "" : j.entro) : "En el banco") +
        (!j.entro && incl ? " · tu mercado incluye al suplente" : "");
    } else if (h.donde === "xi") {
      ico = "🔮";
      cls = j.veces >= 2 ? "xi-tj-ok" : "xi-tj-duda";
      txt = "Posible titular · " + (j.veces || 0) + "/" + de + " de titular";
    } else {
      ico = "⚠️";
      cls = "xi-tj-mal";
      txt =
        "Fuera del posible once · titular " +
        (j.veces || 0) +
        "/" +
        de +
        (j.entro ? " · entró " + j.entro : "") +
        (incl ? " · tu mercado incluye al suplente" : "");
    }
    return (
      "<" +
      (h ? 'button type="button" data-xi-j="' + esc(h.k) + '"' : "div") +
      ' class="xi-tj ' +
      cls +
      '"><span class="xi-tj-i">' +
      ico +
      '</span><span class="xi-tj-t"><b>' +
      esc(j?.nombre || r.name) +
      (t ? ' <small class="muted">· ' + esc(t._kal || t.nombre || "") + "</small>" : "") +
      "</b><small>" +
      esc(txt) +
      '</small><small class="muted">' +
      esc(r.mercados.join(" · ")) +
      "</small></span>" +
      (h ? '<span class="xi-tj-v">›</span></button>' : "</div>")
    );
  };
  return '<div class="xi-tus"><b>🎯 Tus jugadores</b>' + res.map(fila).join("") + "</div>";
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
  // Copias con lo que necesita la ficha de cada jugador (sin tocar lo guardado).
  xiJug.clear();
  const L = d.local && { ...d.local, _lado: "L", _kal: f.home, _estado: d.estado, _fk: fk },
    V = d.visitante && { ...d.visitante, _lado: "V", _kal: f.away, _estado: d.estado, _fk: fk };
  // Todos los dibujados (cancha y banco de los dos) para ubicar a tus jugadores.
  const clave = (t, j) => (t._lado || "") + ":" + (j.id || j.nombre);
  const todos = [];
  for (const t of [L, V].filter((x) => x && x.tipo !== "sin-datos")) {
    (t.filas || []).flat().forEach((j) => todos.push({ j, t, donde: "xi", k: clave(t, j) }));
    (t.tipo === "confirmada" ? t.suplentes || [] : t.banco || []).forEach((j) =>
      todos.push({ j, t, donde: "banco", k: clave(t, j) }),
    );
  }
  const tus = xiResolver(xiApostadosDet(merged), todos);
  xiMios = new Set(tus.filter((r) => r.hit).map((r) => r.hit.k));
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
    xiTusJugadores(tus) +
    xiCabeza(L, f, "local", cl) +
    '<div class="xi-cancha">' +
    xiMitad(L, cl, apuestas, true) +
    '<div class="xi-centro"></div>' +
    xiMitad(V, cv, apuestas, false) +
    "</div>" +
    xiCabeza(V, f, "visitante", cv) +
    '<p class="small muted xi-ayuda">👆 Toca un jugador para ver su ficha · 📷 cambia su foto' +
    (xiMios.size ? " · 🎯 = jugador de tus mercados" : "") +
    ".</p>" +
    (L ? xiBancoHtml(L, f.home, cl) : "") +
    (V ? xiBancoHtml(V, f.away, cv) : "") +
    xiPie(L, f.home) +
    xiPie(V, f.away) +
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

// ---------- V116 · Ficha del jugador desde la alineación ----------
const XI_POS = {
  G: "Portero",
  GK: "Portero",
  CD: "Central",
  "CD-L": "Central",
  "CD-R": "Central",
  CB: "Central",
  SW: "Líbero",
  LB: "Lateral izquierdo",
  RB: "Lateral derecho",
  LWB: "Carrilero izquierdo",
  RWB: "Carrilero derecho",
  DM: "Mediocentro defensivo",
  CM: "Mediocampista",
  "CM-L": "Mediocampista",
  "CM-R": "Mediocampista",
  LM: "Volante izquierdo",
  RM: "Volante derecho",
  AM: "Mediapunta",
  "AM-L": "Mediapunta",
  "AM-R": "Mediapunta",
  LW: "Extremo izquierdo",
  RW: "Extremo derecho",
  F: "Delantero",
  ST: "Delantero",
  S: "Delantero",
  CF: "Delantero centro",
  "CF-L": "Delantero",
  "CF-R": "Delantero",
  SUB: "Suplente",
};
const xiEsPortero = (j) => /^(G|GK)$/i.test(j?.pos || "");

// Clave de tus registros: la del jugador si ya lo anotaste (aunque el nombre venga distinto); si no, su nombre.
function xiClaveRegistro(nombre) {
  try {
    const ps = buildRecords().players;
    for (const [k, p] of ps) if (samePlayerName(p.name || k, nombre)) return k;
    const ap = String(nombre).trim().split(/\s+/).pop();
    if (ap && ap.length > 3)
      for (const [k, p] of ps) {
        const n = String(p.name || k)
          .trim()
          .split(/\s+/);
        if (n.length === 1 && crestNorm(n[0]) === crestNorm(ap)) return k;
      }
  } catch {}
  return crestNorm(nombre);
}

function xiAbrirFicha(k) {
  const x = xiJug.get(k);
  if (!x) return;
  const { j, t } = x;
  const pk = xiClaveRegistro(j.nombre);
  openPlayerCard(pk, t._fk || currentMatchFixtureKey());
  pcState.espn = {
    nombre: j.nombre,
    dorsal: j.dorsal || "",
    pos: j.pos || "",
    equipo: t._kal || t.nombre || "",
    foto: xiFotoCruda(j, [t._kal, t.nombre]),
    st: j.st || null,
    jugo: j.jugo || "",
    ult: j.ult || [],
    base: t.base || [],
    estado: t._estado || "",
    tipo: t.tipo,
    veces: j.veces,
    de: t.de || 3,
    titular: j._rol === "banco" ? false : !(t.suplentes || []).includes(j),
    rol: j._rol || "",
    entro: j.entro,
    salio: j.salio,
  };
  renderPlayerCard();
}

function xiAbrirFoto(k) {
  const x = xiJug.get(k);
  if (!x || typeof openPlayerPicker !== "function") return;
  const { j, t } = x;
  openPlayerPicker({
    mode: "photo",
    name: j.nombre,
    club: t._kal || t.nombre || "",
    aliases: [...new Set([j.nombre, j.corto].filter(Boolean))],
  });
}

// Conteo real de una línea en los partidos que jugó (sin inventar: «—» si ESPN no trae el dato).
function xiConteo(vals, linea) {
  const v = vals.filter((n) => n != null);
  return v.length ? v.filter((n) => n > linea).length + "/" + v.length : "—";
}

function xiFichaEspn(e, mine) {
  const jugados = e.ult.map((u, i) => ({ u, b: e.base[i] })).filter((x) => x.b),
    con = jugados.filter((x) => x.u),
    portero = /^(G|GK)$/i.test(e.pos);
  const estado =
    e.tipo === "posible" && e.rol === "banco"
      ? "🪑 Fuera del posible once · titular " +
        (e.veces || 0) +
        "/" +
        e.de +
        (e.entro ? " · entró " + e.entro : "")
      : e.tipo === "posible"
        ? "🔮 Posible titular" + (e.veces ? " (" + e.veces + "/" + e.de + ")" : "")
        : e.tipo === "confirmada"
          ? e.titular
            ? "✅ Titular confirmado"
            : "🪑 Suplente" + (e.entro ? " · entró " + (e.entro === true ? "" : e.entro + "'") : "")
          : "";
  let h =
    '<section class="pc-stat xi-ficha"><div class="pc-stat-head"><b>📡 Sus últimos partidos (ESPN)</b><small class="muted">' +
    esc([e.dorsal ? "#" + e.dorsal : "", XI_POS[e.pos] || e.pos, e.equipo].filter(Boolean).join(" · ")) +
    "</small></div>" +
    (estado ? '<p class="small xi-ficha-estado">' + esc(estado) + "</p>" : "");
  if (e.estado && e.estado !== "pre" && e.st && (e.titular || e.entro)) {
    const s = e.st;
    h +=
      '<p class="small xi-ficha-hoy"><b>' +
      (e.estado === "in" ? "🔴 En este partido" : "🏁 En este partido") +
      ":</b> " +
      [
        "Remates " + (s.tiros ?? "—"),
        "A puerta " + (s.aPuerta ?? "—"),
        s.goles ? "⚽ " + s.goles : "",
        s.asist ? "🅰️ " + s.asist : "",
        s.amarillas ? "🟨" : "",
        s.rojas ? "🟥" : "",
        portero && s.paradas != null ? "🧤 " + s.paradas : "",
      ]
        .filter(Boolean)
        .join(" · ") +
      "</p>";
  }
  if (!jugados.length)
    return (
      h + '<div class="empty small">ESPN no tiene sus partidos anteriores con alineación.</div></section>'
    );
  h +=
    '<table class="dp-table xi-ficha-tabla"><thead><tr><th>Partido</th><th>J</th><th>Rem</th><th>Pta</th><th>⚽</th><th>🟨</th>' +
    (portero ? "<th>🧤</th>" : "") +
    "</tr></thead><tbody>" +
    jugados
      .map(({ u, b }) => {
        const fecha = new Date(b.fecha).toLocaleDateString("es-HN", { day: "numeric", month: "short" });
        const celdas = u
          ? [
              u.j === "S" ? "Sup" : "Tit",
              u.tiros ?? "—",
              u.aPuerta ?? "—",
              u.goles ?? "—",
              u.rojas ? "🟥" : (u.amarillas ?? "—"),
              ...(portero ? [u.paradas ?? "—"] : []),
            ]
          : ["No jugó", "", "", "", "", ...(portero ? [""] : [])];
        return (
          "<tr" +
          (u ? "" : ' class="muted"') +
          "><td>" +
          esc(fecha + " · " + (b.rival || "—") + (b.marcador ? " " + b.marcador : "")) +
          (XI_RES[b.res]
            ? ' <span class="xi-res xi-res-' + XI_RES[b.res] + '">' + XI_RES[b.res] + "</span>"
            : "") +
          "</td>" +
          celdas.map((c) => "<td>" + esc(String(c)) + "</td>").join("") +
          "</tr>"
        );
      })
      .join("") +
    "</tbody></table>";
  if (con.length) {
    const tiros = con.map((x) => x.u.tiros),
      pta = con.map((x) => x.u.aPuerta),
      goles = con.map((x) => x.u.goles),
      par = con.map((x) => x.u.paradas);
    const mia = (id, l) => mine.some((m) => m.id === id && m.line === l);
    const fila = (ico, nombre, id, vals, lineas) =>
      '<div class="xi-lineas"><b>' +
      ico +
      " " +
      nombre +
      "</b>" +
      lineas
        .map(
          (l) =>
            '<span class="xi-linea' +
            (mia(id, l) ? " mine" : "") +
            '">' +
            (id === "goles" ? "Marca gol" : "+" + l) +
            " <b>" +
            xiConteo(vals, l) +
            "</b></span>",
        )
        .join("") +
      "</div>";
    h +=
      '<div class="xi-lineas-wrap"><p class="small muted">Veces que pasó la línea en los partidos que jugó:</p>' +
      (portero
        ? fila("🧤", "Paradas", "paradas", par, [1.5, 2.5, 3.5])
        : fila("🎯", "Remates", "remates", tiros, [0.5, 1.5, 2.5, 3.5]) +
          fila("🥅", "A puerta", "aPuerta", pta, [0.5, 1.5, 2.5]) +
          fila("⚽", "Gol", "goles", goles, [0.5])) +
      "</div>";
  }
  h +=
    '<p class="small muted">Datos de ESPN de sus últimos ' +
    jugados.length +
    " partidos con alineación (todas las competiciones). Pocos partidos: úsalos como referencia, no como certeza.</p></section>";
  return h;
}

{
  const prevInfo = pcPlayerInfo;
  pcPlayerInfo = function (pk) {
    const r = prevInfo.apply(this, arguments);
    const e = pcState?.espn;
    if (e && pcState.pk === pk) return { name: r.name || e.nombre, photo: r.photo || e.foto };
    return r;
  };
  const prevHtml = pcHtml;
  pcHtml = function () {
    let h = prevHtml.apply(this, arguments);
    const e = pcState?.espn;
    if (!e) return h;
    // Sin registros tuyos, el aviso se cambia por los datos de ESPN (y van arriba, justo bajo el nombre).
    const sinRegistros = /<div class="notice small">Todavía no tienes partidos registrados/.test(h);
    h = h.replace(/<div class="notice small">Todavía no tienes partidos registrados[\s\S]*?<\/div>/, "");
    const sec = xiFichaEspn(e, pcMine(pcState.pk, pcState.fk));
    const cabeza = h.indexOf("</div></div>");
    if (sinRegistros && cabeza >= 0)
      return (
        h.slice(0, cabeza + 12) +
        sec +
        h.slice(cabeza + 12).replace(/<p class="small muted">Probabilidad =[\s\S]*?<\/p>/, "")
      );
    const corte = h.indexOf('<p class="small muted">Probabilidad =');
    return corte >= 0 ? h.slice(0, corte) + sec + h.slice(corte) : h + sec;
  };
}

document.addEventListener("click", (e) => {
  const cam = e.target.closest("[data-xi-foto]");
  if (cam) {
    e.preventDefault();
    e.stopPropagation();
    return xiAbrirFoto(cam.dataset.xiFoto);
  }
  const j = e.target.closest("[data-xi-j]");
  if (j) {
    e.preventDefault();
    xiAbrirFicha(j.dataset.xiJ);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const j = e.target.closest?.("[data-xi-j]");
  if (!j || e.target.closest("[data-xi-foto]")) return;
  e.preventDefault();
  xiAbrirFicha(j.dataset.xiJ);
});
