// V94 · Ajustes en secciones plegables (Avisos, Banca, Copias, Espacio, Alias, Instalar, Apariencia, Cuenta…).
// Cada título (h3) y lo que va debajo pasan a un <details>; los elementos se mueven tal cual (mismos id), así todo lo
// que ya dibuja o lee Ajustes sigue funcionando. Se recuerda qué secciones dejaste abiertas.
// Si algo pide ir a una parte de Ajustes (🔔 → Avisos), su sección se abre sola.
"use strict";

const SET_KEY = "kal_ajustes_abiertos";
function setAbiertos() {
  try {
    const v = localStorage.getItem(SET_KEY);
    if (v === "*") return "*";
    return new Set(JSON.parse(v || "[]"));
  } catch {
    return new Set();
  }
}
function setGuardar() {
  const abiertos = [...document.querySelectorAll("#view-settings details.set-fold[open]")].map(
    (d) => d.dataset.set,
  );
  try {
    localStorage.setItem(SET_KEY, JSON.stringify(abiertos));
  } catch {}
}
const setTitulo = (h) => h.textContent.replace(/\s+/g, " ").trim();

function setPlegar() {
  const pb = document.querySelector("#view-settings > .panel > .pb");
  if (!pb) return;
  const abiertos = setAbiertos();
  const hijos = [...pb.children];
  let grupo = null;
  const grupos = [];
  for (const el of hijos) {
    if (el.matches("details.set-fold")) {
      grupo = null;
      continue;
    }
    const h = el.matches("h3") ? el : el.querySelector(":scope > h3");
    if (h) {
      grupo = { h, els: [el] };
      grupos.push(grupo);
    } else if (el.matches("[data-news-open]"))
      continue; // «🆕 Novedades» queda siempre a la vista
    else if (grupo) grupo.els.push(el);
  }
  grupos.forEach(({ h, els }) => {
    const t = setTitulo(h),
      d = document.createElement("details"),
      s = document.createElement("summary");
    d.className = "set-fold";
    d.dataset.set = t;
    d.open = abiertos === "*" || abiertos.has(t);
    s.className = "set-head";
    s.textContent = t;
    d.appendChild(s);
    els[0].before(d);
    const body = document.createElement("div");
    body.className = "set-body";
    els.forEach((x) => body.appendChild(x));
    h.classList.add("set-h-oculto");
    d.appendChild(body);
    d.addEventListener("toggle", setGuardar);
  });
}
setPlegar();
// Lo que se agregue a Ajustes más tarde también se pliega.
if (typeof VIEW_RENDER !== "undefined") {
  const prev = VIEW_RENDER.settings;
  VIEW_RENDER.settings = function () {
    prev?.apply(this, arguments);
    setPlegar();
  };
}

// Abrir la sección que contiene un elemento antes de mostrarlo.
function setAbrirPara(el) {
  const d = el?.closest?.("#view-settings details.set-fold");
  if (d && !d.open) d.open = true;
}
{
  const prev = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function () {
    setAbrirPara(this);
    return prev.apply(this, arguments);
  };
}
document.addEventListener("click", (e) => {
  if (e.target.closest("#bellBtn")) setAbrirPara($("alertsBox"));
});
