// V134 · Ficha y Cargar cupón como en el diseño del usuario: campana y menú arriba, barra «Agregar mercado / Ver
// análisis», marcador resumido antes del partido y sub-pestañas de Alineaciones. No quita nada de lo que había.
"use strict";

const RD_MK = "kal_rd_marcador";
let rdSub = "xi";

function rdEmpezado(f) {
  const ko = kickoffDate(f),
    s = scoreOf(f);
  return !!s.touched || !!statsOf(f)?.final || (!!ko && ko <= new Date());
}
// Antes del partido, el marcador se ve resumido; al tocarlo se abre completo para anotar.
function rdMarcador(cuerpo, f) {
  const tablero = cuerpo.querySelector(".ml66 > .stats-list");
  if (!tablero || cuerpo.querySelector(".rd-marcador")) return;
  const st = statsOf(f),
    abierto = localStorage.getItem(RD_MK) === "1";
  if (rdEmpezado(f)) return;
  // Las líneas de goles, córners y tarjetas se ven arriba con los demás mercados, sin abrir el marcador.
  const n = (lado, tipo) => teamStat(st, lado, tipo);
  const eq = (lado, cls) =>
    '<span class="' +
    cls +
    '">' +
    crestHTML(lado === "home" ? f.homeCrest : f.awayCrest, f[lado]) +
    "<span>" +
    esc(f[lado]) +
    "<b>" +
    n(lado, "goals") +
    "</b></span></span>";
  const caja = document.createElement("div");
  caja.className = "rd-marcador";
  caja.innerHTML =
    '<button type="button" class="rd-mk-ver"><div class="rd-mk-t"><span>📊 Marcador en vivo</span><small>Tocar para anotar</small></div>' +
    '<div class="rd-mk-box"><div class="rd-mk-eq">' +
    eq("home", "rd-mk-l") +
    '<i class="rd-mk-est" style="font-style:normal">Por jugar</i>' +
    eq("away", "rd-mk-v") +
    '</div><div class="rd-mk-st">' +
    [
      ["⚽ Goles", "goals"],
      ["🚩 Córners", "corners"],
      ["🟨 Tarjetas", "cards"],
    ]
      .map(([t, k]) => "<span>" + t + "<b>" + n("home", k) + " - " + n("away", k) + "</b></span>")
      .join("") +
    "</div></div></button>";
  tablero.before(caja);
  let cerrado = !abierto;
  // Con el marcador cerrado, las líneas de goles, córners y tarjetas se ven arriba; al abrirlo vuelven a su fila.
  const lineas = [...tablero.querySelectorAll(".sl-lines")].map((bloque) => ({
    bloque,
    hijos: [...bloque.children],
  }));
  const colocar = () => {
    let arriba = cuerpo.querySelector(".ml66 > .ml-top");
    if (!arriba && lineas.length) {
      caja.insertAdjacentHTML("beforebegin", '<section class="ml-sec ml-top"></section>');
      arriba = caja.previousElementSibling;
    }
    lineas.forEach(({ bloque, hijos }) => (cerrado ? arriba : bloque).append(...hijos));
    tablero.classList.toggle("rd-plegado", cerrado);
    caja.querySelector("small").textContent = cerrado ? "Tocar para anotar" : "Tocar para cerrar";
    caja.querySelector(".rd-mk-ver").setAttribute("aria-expanded", String(!cerrado));
    if (cerrado) rdOpciones(cuerpo, f);
  };
  colocar();
  caja.querySelector(".rd-mk-ver").addEventListener("click", () => {
    cerrado = !cerrado;
    localStorage.setItem(RD_MK, cerrado ? "0" : "1");
    colocar();
  });
}
function rdAlineaciones(cuerpo) {
  const wrap = cuerpo.querySelector(".xi-wrap");
  if (!wrap?.querySelector(".xi-cancha")) return;
  wrap.dataset.sub = rdSub;
  if (wrap.querySelector(".rd-xi-tabs")) return;
  const tipos = [...wrap.querySelectorAll(".xi-cab .xi-tipo")];
  const probable = tipos.some((t) => !t.classList.contains("xi-ok"));
  wrap.insertAdjacentHTML(
    "afterbegin",
    '<div class="rd-xi-tabs">' +
      [
        ["xi", probable ? "Alineación probable" : "Alineación"],
        ["sup", "Suplentes"],
        ["det", "Detalles"],
      ]
        .map(
          ([id, t]) =>
            '<button type="button" data-rd-sub="' +
            id +
            '" class="' +
            (rdSub === id ? "active" : "") +
            '">' +
            t +
            "</button>",
        )
        .join("") +
      "</div>",
  );
  const hora = wrap.querySelector(".xi-titulo [data-xi-actualizar]")?.textContent.replace("↻", "").trim();
  wrap.insertAdjacentHTML(
    "beforeend",
    '<div class="rd-xi-info"><span>ⓘ</span><span>' +
      esc(
        wrap.querySelector(".xi-aviso")?.textContent || "Fuente: ESPN. Toca un jugador para ver su ficha.",
      ) +
      '</span><button type="button" data-xi-actualizar>↻ Actualizado<br>' +
      esc(hora || "") +
      "</button></div>",
  );
}
function rdPintar() {
  const caja = $("matchModalContent"),
    cuerpo = caja?.querySelector(".match-modal-markets"),
    dlg = document.querySelector("#matchModal .match-dialog"),
    ref = currentMatchRef;
  if (!cuerpo || !dlg || !ref) return;
  const tab = cuerpo.dataset.tab,
    estadio = caja.querySelector(".match-stadium"),
    f = fixtureByKey(cuerpo.querySelector("[data-st-fk]")?.dataset.stFk) || rdFixture(ref);
  const barraTabs = caja.querySelector(".match-tabs");
  const terminado = !!f && (!!statsOf(f)?.final || !!scoreOf(f).touched);
  barraTabs?.classList.toggle("es-pastilla", terminado || !["markets", "datos"].includes(tab));
  // La pestaña abierta queda completa a la vista (se repite cuando la ficha ya tomó su tamaño).
  const aLaVista = () => {
    const activa = barraTabs?.querySelector(".match-tab.active");
    if (!activa) return;
    const a = activa.getBoundingClientRect(),
      b = barraTabs.getBoundingClientRect();
    if (a.right > b.right - 6) barraTabs.scrollLeft += a.right - b.right + 8;
    else if (a.left < b.left + 6) barraTabs.scrollLeft -= b.left - a.left + 8;
  };
  requestAnimationFrame(aLaVista);
  setTimeout(aLaVista, 250);
  if (estadio && !estadio.querySelector(".rd-campana")) {
    const logos = estadio.querySelector("[data-market-edit-logos]");
    estadio.insertAdjacentHTML(
      "beforeend",
      '<button type="button" class="rd-campana" data-rd-campana aria-label="Avisos">🔔</button>' +
        '<button type="button" class="rd-menu-btn" data-rd-menu aria-label="Más opciones">⋮</button>' +
        '<div class="rd-menu" hidden>' +
        (logos
          ? '<button type="button" data-market-edit-logos data-home="' +
            esc(logos.dataset.home) +
            '" data-away="' +
            esc(logos.dataset.away) +
            '">✏️ Escudos</button>'
          : "") +
        [...caja.querySelectorAll(".match-tabs .match-tab")]
          .map(
            (b) =>
              '<button type="button" data-rd-ir="' +
              b.dataset.matchTab +
              '">' +
              esc(b.textContent) +
              "</button>",
          )
          .join("") +
        "</div>",
    );
  }
  // Pastillas de la cabecera: el icono lo pone la hoja de estilos.
  estadio?.querySelectorAll(".match-info-chips > span").forEach((c, i) => {
    const primero = c.firstChild;
    if (i < 3 && primero?.nodeType === 3) primero.textContent = primero.textContent.replace(/^[▦◷◎]\s*/, "");
  });
  if (tab === "coupons") {
    const badge = cuerpo.querySelector(".match-market-heading .badge");
    if (badge) badge.textContent = cuerpo.querySelectorAll(".match-coupon-link").length + " cupón(es)";
  }
  // V136 · Nombres largos de una sola palabra («Eskisehirspor»): letra más chica para que no se corten.
  estadio?.querySelectorAll(".hero-team strong").forEach((n) => {
    n.classList.toggle(
      "rd-largo",
      n.textContent.split(/\s+/).some((p) => p.length > 10),
    );
  });
  rdMinutos(cuerpo);
  if (f)
    cuerpo.querySelectorAll(".lb-track [data-track-add]").forEach((b) => {
      if (b.querySelector(".team-crest, .team-fallback, img")) return;
      const casa = b.dataset.trackAdd === "home";
      b.insertAdjacentHTML("afterbegin", crestHTML(casa ? f.homeCrest : f.awayCrest, casa ? f.home : f.away));
    });
  cuerpo.classList.toggle("rd-terminado", terminado);
  if (
    terminado &&
    estadio &&
    !estadio.querySelector(".rd-final, .hero-min") &&
    estadio.querySelector(".hero-score") &&
    statsOf(f)?.final
  )
    estadio
      .querySelector(".hero-score")
      .insertAdjacentHTML("beforeend", '<small class="rd-final">🏁 Final</small>');
  if (tab === "markets" && f) {
    rdMarcador(cuerpo, f);
    rdOpciones(cuerpo, f);
  }
  if (tab === "lineups") rdAlineaciones(cuerpo);
  // Barra de acciones (solo antes de terminar, en Mercados y Resumen).
  const quiere = (tab === "markets" || tab === "datos") && !terminado;
  let barra = caja.querySelector(":scope > .rd-acciones");
  if (quiere && !barra)
    caja.insertAdjacentHTML(
      "beforeend",
      '<div class="rd-acciones"><button type="button" class="btn" data-rd-agregar>＋ Agregar mercado</button>' +
        '<button type="button" class="btn" data-rd-analisis>📊 Ver análisis</button></div>',
    );
  else if (!quiere) barra?.remove();
  dlg.classList.toggle("rd-con-acciones", quiere);
  cuerpo.querySelector(":scope > .rd-nav")?.remove();
  const nav = dlg.querySelector(":scope > .mnav");
  if (quiere && nav && !nav.hidden) {
    const copia = document.createElement("div");
    copia.className = "rd-nav";
    copia.innerHTML = [...nav.children]
      .map((e) =>
        e.dataset.matchNav
          ? '<button type="button" data-match-nav="' +
            e.dataset.matchNav +
            '"' +
            (e.disabled ? " disabled" : "") +
            ">" +
            esc(e.textContent) +
            "</button>"
          : e.outerHTML,
      )
      .join("");
    cuerpo.append(copia);
  }
}
// Filas «1 · X · 2» y «Más de / Menos de» como en el diseño: la cuota solo en lo que apostaste (no se inventa).
function rdOpciones(cuerpo, f) {
  cuerpo.querySelectorAll(".ml-top .mkr.is-pend").forEach((c) => {
    if (c.querySelector(".rd-op")) return;
    const titulo = c.querySelector(".mkr-name b")?.textContent.trim() || "",
      pick = c.querySelector(".mkr-name em")?.textContent.trim() || "",
      cuota = c.querySelector(".mkr-odd")?.textContent || "",
      igual = (a, b) => a.toLowerCase() === String(b).toLowerCase();
    let ops = null;
    const total = pick.match(/^(más|menos) de (\d+(?:[.,]5)?)$/i);
    if (/^1\s*x\s*2$/i.test(titulo)) {
      const mia =
        igual(pick, f.home) || pick === "1"
          ? 0
          : igual(pick, f.away) || pick === "2"
            ? 2
            : /^(x|empate)$/i.test(pick)
              ? 1
              : -1;
      if (mia >= 0) ops = ["1", "X", "2"].map((t, i) => [t, i === mia]);
    } else if (/^total( de goles)?$/i.test(titulo) && total)
      ops = ["Más", "Menos"].map((t) => [t + " de " + total[2], igual(t, total[1])]);
    if (!ops) return;
    c.querySelector(".mkr-top").insertAdjacentHTML(
      "afterend",
      '<div class="rd-op" style="--n:' +
        ops.length +
        '">' +
        ops
          .map(
            ([t, mia]) =>
              '<span class="' +
              (mia ? "is-mia" : "") +
              '">' +
              esc(t) +
              "<b>" +
              esc(mia && cuota ? cuota : "–") +
              "</b></span>",
          )
          .join("") +
        "</div>",
    );
  });
}
// Flechas de los cambios en círculo verde y rojo (el texto no cambia).
function rdMinutos(cuerpo) {
  cuerpo.querySelectorAll(".mv-sub").forEach((s) => {
    const t = s.firstChild;
    if (t?.nodeType !== 3) return;
    const m = t.textContent.match(/^(⬆️|⬇️)/);
    if (!m) return;
    t.textContent = t.textContent.slice(m[0].length);
    s.insertAdjacentHTML(
      "afterbegin",
      '<i class="rd-fl ' + (m[0] === "⬆️" ? "is-up" : "is-down") + '">' + m[0] + "</i>",
    );
  });
}
function rdFixture(ref) {
  const c = ref.draft ? null : db.coupons.find((x) => x.id === ref.couponId);
  return c?.fixtures?.[ref.fixtureIndex] || null;
}
{
  const prev = renderMatchDetail;
  renderMatchDetail = function () {
    const r = prev.apply(this, arguments);
    rdPintar();
    return r;
  };
}
// Las alineaciones, la barra de partidos y otros datos llegan después: se vuelve a repasar cuando cambia la ficha.
{
  let pendiente = 0;
  const dlg = document.querySelector("#matchModal .match-dialog");
  if (dlg)
    new MutationObserver(() => {
      if (pendiente) return;
      pendiente = requestAnimationFrame(() => {
        pendiente = 0;
        const cuerpo = document.querySelector("#matchModalContent .match-modal-markets");
        if (!cuerpo) return;
        const faltaXi = cuerpo.querySelector(".xi-cancha") && !cuerpo.querySelector(".rd-xi-tabs"),
          faltaNav =
            dlg.classList.contains("rd-con-acciones") &&
            dlg.querySelector(":scope > .mnav:not([hidden])") &&
            !cuerpo.querySelector(":scope > .rd-nav");
        if (faltaXi || faltaNav) rdPintar();
      });
    }).observe(dlg, { childList: true, subtree: true });
}
document.addEventListener("click", (e) => {
  const salir = () => document.querySelector("#matchModal [data-close-match]")?.click();
  const menu = document.querySelector("#matchModal .rd-menu");
  if (e.target.closest("[data-rd-menu]")) {
    if (menu) menu.hidden = !menu.hidden;
    return;
  }
  if (menu) menu.hidden = true;
  const ir = e.target.closest("[data-rd-ir]"),
    sub = e.target.closest("[data-rd-sub]");
  if (ir)
    document
      .querySelector('#matchModalContent .match-tabs [data-match-tab="' + ir.dataset.rdIr + '"]')
      ?.click();
  else if (sub) {
    rdSub = sub.dataset.rdSub;
    const wrap = sub.closest(".xi-wrap");
    wrap.dataset.sub = rdSub;
    wrap.querySelectorAll("[data-rd-sub]").forEach((b) => b.classList.toggle("active", b === sub));
  } else if (e.target.closest("[data-rd-agregar]")) {
    salir();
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

// Agenda: datos del partido terminado separados por líneas, como en el diseño.
{
  const prev = agendaCard;
  agendaCard = function () {
    return prev
      .apply(this, arguments)
      .replace(
        /(<span class="agenda-final">.*?<small>)(.*?)(<\/small>)/,
        (m, a, b, c) => a + b.split(" · ").join("<i></i>") + c,
      );
  };
}
{
  const fecha = $("agendaDate");
  if (fecha) {
    fecha.insertAdjacentHTML("afterend", '<i class="rd-cal" aria-hidden="true"></i>');
    const pinta = () => fecha.classList.toggle("rd-con", !!fecha.value);
    document.addEventListener("click", () => setTimeout(pinta));
    fecha.addEventListener("change", pinta);
  }
}
// «Cargar cupón»: título con estadio, pasos numerados y el ojo en «Vista previa».
document
  .querySelector("#view-new .grid")
  ?.insertAdjacentHTML(
    "afterbegin",
    '<div class="rd-banner"><div><b>Cargar Cupón</b><span>Importa tu cupón y analiza sus selecciones</span></div></div>',
  );
document.querySelectorAll("#view-new .ph h2").forEach((h) => {
  const m = h.textContent.match(/^(\d)\.\s*(.+)$/);
  if (m) h.innerHTML = '<i class="rd-paso">' + m[1] + "</i> " + esc(m[2]);
  else h.innerHTML = '<i class="rd-ojo"></i> ' + h.innerHTML;
});
