// V93 · Menos botones a la vista (no se quita ninguna acción).
// - Cada cupón: «📤 Compartir» visible y el resto (Corregir, Editar, Cash out, Exportar, Eliminar) en «⋯ Más».
// - Cada casa: «Eliminar casa» dentro de «⋯» (sigue pidiendo confirmación), así no se toca por error.
// Los botones se mueven tal cual: sus acciones siguen funcionando igual.
"use strict";

function acMenu(clase, titulo, botones) {
  const d = document.createElement("details");
  d.className = "ac-mas " + clase;
  d.innerHTML = '<summary class="btn sm" aria-label="' + esc(titulo) + '">⋯ ' + esc(titulo) + "</summary>";
  const box = document.createElement("div");
  box.className = "ac-menu";
  botones.forEach((b) => box.appendChild(b));
  d.appendChild(box);
  return d;
}

{
  const prev = renderCoupons;
  renderCoupons = function () {
    prev.apply(this, arguments);
    document.querySelectorAll(".saved-coupon[data-coupon-id]").forEach((card) => {
      const row = card.querySelector(".couponbody > .row");
      if (!row || row.querySelector(".ac-mas")) return;
      const resto = [...row.children].filter((b) => b.matches("button") && !b.matches("[data-share-coupon]"));
      if (!resto.length) return;
      row.classList.add("ac-row");
      row.appendChild(acMenu("ac-cupon", "Más", resto));
    });
  };
}

{
  const prev = renderHouses;
  renderHouses = function () {
    prev.apply(this, arguments);
    document.querySelectorAll("[data-house-remove]").forEach((b) => {
      if (b.closest(".ac-mas")) return;
      const item = b.parentElement;
      item.appendChild(acMenu("ac-casa", "Opciones", [b]));
    });
  };
}

// Al tocar fuera, o elegir una acción, el menú se cierra.
document.addEventListener("click", (e) => {
  document.querySelectorAll("details.ac-mas[open]").forEach((d) => {
    if (!d.contains(e.target) || e.target.closest(".ac-menu button")) d.open = false;
  });
});
