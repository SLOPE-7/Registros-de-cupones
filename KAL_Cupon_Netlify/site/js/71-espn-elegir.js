// V99 · Cuando ESPN no encuentra un partido por el nombre, eliges tú el correcto de la lista de ese día.
// KAL recuerda cómo llama ESPN a cada equipo (db.espnAlias: nombre de tu casa → nombre de ESPN) y desde entonces lo
// pide con ese nombre: sirve para este partido, para los próximos de esos equipos, para 🏁 Final y para los avisos.
// Botón «🔎 Elegir el partido» en el radar y en la barra de ESPN de la ficha (solo cuando ESPN no lo encontró).
// No cambia tus cupones: los nombres de tus partidos quedan como los escribiste.
"use strict";

function espnNombre(n) {
  const a = db.espnAlias?.[crestNorm(n)];
  return a?.espn || n;
}
function espnAliasDe(f) {
  return [f.home, f.away].map((n) => db.espnAlias?.[crestNorm(n)]).filter(Boolean);
}

// Todas las consultas a ESPN salen con el nombre guardado (sin tocar cada lugar que pide estadísticas).
{
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      if (typeof input === "string" && input.startsWith("/api/estadisticas?") && db.espnAlias) {
        const u = new URL(input, location.origin),
          p = u.searchParams;
        if (p.get("lista") !== "1") {
          let cambio = false;
          for (const k of ["home", "away"]) {
            const v = p.get(k),
              a = v ? espnNombre(v) : v;
            if (a && a !== v) {
              p.set(k, a);
              cambio = true;
            }
          }
          if (cambio) input = u.pathname + "?" + p.toString();
        }
      }
    } catch {}
    return fetchOriginal(input, init);
  };
}
// Los avisos en vivo (app y servidor) también buscan con el nombre de ESPN.
if (typeof alArmar === "function") {
  const prev = alArmar;
  alArmar = function () {
    const p = prev.apply(this, arguments);
    if (p) {
      p.home = espnNombre(p.home);
      p.away = espnNombre(p.away);
    }
    return p;
  };
}

// ---------- Elegir ----------
let elEstado = null; // { fk, f, cargando, error, lista, q }

async function espnElegir(fk) {
  const f = fixtureByKey(fk),
    iso = f && scheduleISO(f);
  if (!f) return;
  if (!iso) return toast("El partido no tiene fecha: no puedo buscarlo en ESPN.");
  if (!navigator.onLine) return toast("Sin conexión: inténtalo cuando vuelva la señal.");
  elEstado = { fk, f, cargando: true, q: "" };
  elPintar();
  try {
    const r = await fetch(
      "/api/estadisticas?" + new URLSearchParams({ lista: "1", home: f.home, away: f.away, date: iso }),
      { cache: "no-store" },
    );
    const o = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(o.error || "ESPN no respondió.");
    if (elEstado?.fk !== fk) return;
    elEstado.lista = Array.isArray(o.partidos) ? o.partidos : [];
  } catch (e) {
    if (elEstado?.fk !== fk) return;
    elEstado.error = e?.message || "ESPN no respondió.";
  }
  elEstado.cargando = false;
  elPintar();
}

function elHora(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const p2 = (n) => String(n).padStart(2, "0");
  return p2(d.getDate()) + "/" + p2(d.getMonth() + 1) + " " + p2(d.getHours()) + ":" + p2(d.getMinutes());
}
function elFiltrada() {
  const q = crestNorm(elEstado.q || "")
    .split(/\s+/)
    .filter(Boolean);
  return (elEstado.lista || [])
    .filter((x) => !q.length || q.every((w) => crestNorm(x.home + " " + x.away).includes(w)))
    .slice(0, 40);
}
function elListaHtml() {
  const e = elEstado;
  if (e.cargando)
    return '<p class="muted"><span class="spinner"></span> Buscando los partidos de ese día en ESPN…</p>';
  if (e.error) return '<p class="notice">' + esc(e.error) + "</p>";
  const xs = elFiltrada();
  if (!xs.length)
    return (
      '<p class="muted">' +
      (e.q ? "Ningún partido con ese nombre." : "ESPN no tiene partidos ese día.") +
      "</p>"
    );
  return (
    '<ul class="el-lista">' +
    xs
      .map(
        (x) =>
          '<li><button type="button" class="el-item" data-el-id="' +
          esc(x.id) +
          '"><b>' +
          esc(x.home) +
          "</b> vs <b>" +
          esc(x.away) +
          "</b><small>" +
          esc(elHora(x.fecha)) +
          (x.estado === "in" ? " · 🔴 en juego" : x.estado === "post" ? " · terminado" : "") +
          (x.sc >= 1 ? " · parecido" : "") +
          "</small></button></li>",
      )
      .join("") +
    "</ul>"
  );
}
function elPintar() {
  let el = document.getElementById("espnElegir");
  if (!elEstado) {
    el?.remove();
    return;
  }
  const f = elEstado.f,
    guardados = espnAliasDe(f);
  if (!el) {
    el = document.createElement("div");
    el.id = "espnElegir";
    el.className = "el-sheet";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Elegir el partido en ESPN");
    document.body.appendChild(el);
    el.innerHTML =
      '<div class="el-back" data-el-cerrar></div><section class="el-box"><header><h3>🔎 Elegir el partido en ESPN</h3><button type="button" class="btn sm" data-el-cerrar>Cerrar</button></header><p class="small el-tuyo"></p><input class="input" type="search" data-el-q placeholder="Busca un equipo (ej.: Hapoel)" autocomplete="off"><div class="el-res"></div><div class="el-pie"></div></section>';
  }
  el.querySelector(".el-tuyo").innerHTML =
    "Tu cupón: <b>" +
    esc(f.home) +
    "</b> vs <b>" +
    esc(f.away) +
    "</b> · " +
    esc(scheduleISO(f) || "") +
    " " +
    esc(f.time || "");
  el.querySelector(".el-res").innerHTML = elListaHtml();
  el.querySelector(".el-pie").innerHTML =
    (guardados.length
      ? '<p class="small muted">Guardado: ' +
        guardados.map((a) => "«" + esc(a.mi) + "» = «" + esc(a.espn) + "»").join(" · ") +
        ' <button type="button" class="linkish" data-el-olvidar>Olvidar</button></p>'
      : "") +
    '<p class="small muted">KAL recordará cómo llama ESPN a estos equipos. Tus cupones no cambian.</p>';
}
function elCerrar() {
  elEstado = null;
  elPintar();
}

function elGuardar(x) {
  const f = elEstado.f,
    fk = elEstado.fk,
    pares = [
      [f.home, x.alReves ? x.away : x.home],
      [f.away, x.alReves ? x.home : x.away],
    ];
  db.espnAlias = { ...(db.espnAlias || {}) };
  const nuevos = [];
  for (const [mi, espn] of pares) {
    const k = crestNorm(mi);
    if (!k) continue;
    if (k === crestNorm(espn)) delete db.espnAlias[k];
    else {
      db.espnAlias[k] = { mi, espn };
      nuevos.push("«" + mi + "» = «" + espn + "»");
    }
  }
  save();
  if (typeof queueCloudSync === "function") queueCloudSync();
  if (typeof mvNoHallado !== "undefined") mvNoHallado.delete(fk);
  elCerrar();
  toast(nuevos.length ? "Guardado: " + nuevos.join(" · ") : "Listo: ese es el partido.");
  renderAll();
  if (typeof mvSync === "function") mvSync(fk, { manual: true });
}

document.addEventListener("click", (e) => {
  const abrir = e.target.closest?.("[data-el-abrir]");
  if (abrir) {
    e.preventDefault();
    e.stopPropagation();
    espnElegir(abrir.dataset.elAbrir);
    return;
  }
  if (!e.target.closest?.("#espnElegir")) return;
  if (e.target.closest("[data-el-cerrar]")) return elCerrar();
  if (e.target.closest("[data-el-olvidar]")) {
    const f = elEstado.f;
    [f.home, f.away].forEach((n) => db.espnAlias && delete db.espnAlias[crestNorm(n)]);
    save();
    if (typeof queueCloudSync === "function") queueCloudSync();
    toast("Nombres olvidados: se vuelve a buscar con los de tu cupón.");
    return elPintar();
  }
  const it = e.target.closest("[data-el-id]");
  if (it) {
    const x = (elEstado.lista || []).find((y) => y.id === it.dataset.elId);
    if (x) elGuardar(x);
  }
});
document.addEventListener("input", (e) => {
  if (!e.target.matches?.("#espnElegir [data-el-q]") || !elEstado) return;
  elEstado.q = e.target.value.slice(0, 40);
  document.querySelector("#espnElegir .el-res").innerHTML = elListaHtml();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && elEstado) elCerrar();
});

// Botón en la barra de ESPN de la ficha (solo si ESPN no lo encontró).
if (typeof mvBarHtml === "function") {
  const prev = mvBarHtml;
  mvBarHtml = function (f) {
    const h = prev.apply(this, arguments),
      fk = fixtureKey(f);
    if (!h || typeof mvNoHallado === "undefined" || !mvNoHallado.has(fk)) return h;
    return h.replace(
      /<\/div>$/,
      '<button type="button" class="btn sm el-btn" data-el-abrir="' +
        esc(fk) +
        '">🔎 Elegir el partido</button></div>',
    );
  };
}
