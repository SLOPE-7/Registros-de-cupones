// V133 · Mercados, ficha y Cargar cupón como en el diseño del usuario: barra de abajo «Agregar mercado / Ver
// análisis», campana en la ficha y números de paso. No quita nada de lo que había.
"use strict";

{
  const prev = renderMatchDetail;
  renderMatchDetail = function () {
    const r = prev.apply(this, arguments);
    const caja = $("matchModalContent"),
      cuerpo = caja?.querySelector(".match-modal-markets"),
      tab = cuerpo?.dataset.tab;
    if (cuerpo && (tab === "markets" || tab === "datos") && !cuerpo.querySelector(".rd-acciones"))
      cuerpo.insertAdjacentHTML(
        "beforeend",
        '<div class="rd-acciones"><button type="button" class="btn" data-rd-agregar>＋ Agregar mercado</button>' +
          '<button type="button" class="btn gold" data-rd-analisis>📊 Ver análisis</button></div>',
      );
    const estadio = caja?.querySelector(".match-stadium");
    if (estadio && !estadio.querySelector(".rd-campana"))
      estadio.insertAdjacentHTML(
        "beforeend",
        '<button type="button" class="rd-campana" data-rd-campana aria-label="Avisos">🔔</button>',
      );
    return r;
  };
}
document.addEventListener("click", (e) => {
  const salir = () => document.querySelector("#matchModal [data-close-match]")?.click();
  if (e.target.closest("[data-rd-agregar]")) {
    salir();
    document.querySelector('#mobileNav [data-view="saved"]')?.click();
    document.querySelector('[data-view="new"]')?.click();
  } else if (e.target.closest("[data-rd-campana]")) {
    salir();
    $("bellBtn")?.click();
  } else if (e.target.closest("[data-rd-analisis]")) {
    // En Resumen lleva al Analista de este partido (Mercados); en Mercados, al Resumen.
    const tab = document.querySelector("#matchModalContent .match-modal-markets")?.dataset.tab;
    document
      .querySelector('#matchModalContent [data-match-tab="' + (tab === "datos" ? "markets" : "datos") + '"]')
      ?.click();
    if (tab === "datos")
      setTimeout(() =>
        document.querySelector("#matchModalContent .match-ai")?.scrollIntoView({ block: "center" }),
      );
  }
});

// Pasos numerados en «Cargar cupón».
document.querySelectorAll("#view-new .ph h2").forEach((h) => {
  const m = h.textContent.match(/^(\d)\.\s*(.+)$/);
  if (m) h.innerHTML = '<i class="rd-paso">' + m[1] + "</i> " + esc(m[2]);
});
