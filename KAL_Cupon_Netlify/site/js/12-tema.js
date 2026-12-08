// Tema oscuro, claro o automático.
"use strict";
const THEME_KEY = "kal_theme_v1";
function themePref() {
  try {
    return localStorage.getItem(THEME_KEY) || "dark";
  } catch {
    return "dark";
  }
}
function applyTheme(pref) {
  const dark = pref === "auto" ? matchMedia("(prefers-color-scheme: dark)").matches : pref !== "light";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#070b14" : "#0b5038");
  const tg = $("themeToggle");
  if (tg) {
    tg.textContent = dark ? "☀" : "☾";
    tg.title = dark ? "Cambiar a modo claro" : "Cambiar a modo oscuro";
  }
  document
    .querySelectorAll("[data-theme-choice]")
    .forEach((b) => b.classList.toggle("active", b.dataset.themeChoice === pref));
  if (typeof applyEstilo === "function" && document.documentElement.dataset.estilo) applyEstilo(estiloPref());
}
function setTheme(pref) {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {}
  applyTheme(pref);
}
document.addEventListener("click", (e) => {
  if (e.target.closest("#themeToggle")) {
    setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
    return;
  }
  const c = e.target.closest("[data-theme-choice]");
  if (c) setTheme(c.dataset.themeChoice);
});
try {
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (themePref() === "auto") applyTheme("auto");
  });
} catch {}
applyTheme(themePref());

// V63 · Estilo «Casa de apuestas» (por defecto) o «Clásico». El de casa va con el tema oscuro.
const ESTILO_KEY = "kal_estilo_v1";
function estiloPref() {
  try {
    return localStorage.getItem(ESTILO_KEY) || "casa";
  } catch {
    return "casa";
  }
}
function applyEstilo(pref) {
  document.documentElement.dataset.estilo = pref;
  if (pref === "casa" && document.documentElement.dataset.theme === "dark")
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#111419");
  document
    .querySelectorAll("[data-estilo-choice]")
    .forEach((b) => b.classList.toggle("active", b.dataset.estiloChoice === pref));
}
function setEstilo(pref) {
  try {
    localStorage.setItem(ESTILO_KEY, pref);
  } catch {}
  if (pref === "casa" && document.documentElement.dataset.theme !== "dark") setTheme("dark");
  applyEstilo(pref);
}
document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-estilo-choice]");
  if (c) setEstilo(c.dataset.estiloChoice);
});
applyEstilo(estiloPref());
