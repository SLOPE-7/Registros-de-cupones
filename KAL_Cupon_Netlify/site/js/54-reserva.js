// V55 · «📥 Cargar por código»: trae el cupón reservado de la casa (plataforma Altenar: Doradobet y otras)
// con el código (ej. M5FB1) y lo pasa al lector de siempre (readText), como si se hubiera pegado el boleto.
// Plan B: si la casa no deja leerlo desde la app, se puede pegar en "Texto completo del cupón" la respuesta
// de FindReservedBet copiada desde la computadora; también se convierte.
const RSV_CASAS_KEY = "kal_reserva_casas";
const RSV_DEFAULT = "doradobethonduras";
let rsvPending = null; // { code, raw } hasta que se guarde el cupón

function rsvCasas() {
  try {
    return JSON.parse(localStorage.getItem(RSV_CASAS_KEY) || "{}") || {};
  } catch {
    return {};
  }
}
function rsvSetCasa(houseId, integration) {
  try {
    const m = rsvCasas();
    m[houseId || "_"] = integration;
    localStorage.setItem(RSV_CASAS_KEY, JSON.stringify(m));
  } catch {}
}
function rsvIntegrationFor(houseId) {
  const m = rsvCasas();
  if (m[houseId || "_"]) return m[houseId || "_"];
  const h = (db.houses || []).find((x) => x.id === houseId);
  if (!houseId || /dorado/i.test(h?.name || "")) return RSV_DEFAULT;
  return m._ || "";
}

// Sobre de Altenar → boleto ({ stake, selections[] }). Acepta el texto copiado de DevTools o lo que da /api/reserva.
function rsvUnwrap(data) {
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== "object") return null;
  let b = data.betslip ?? data.Result?.Betslip ?? data.Betslip ?? data;
  if (typeof b === "string") {
    try {
      b = JSON.parse(b);
    } catch {
      return null;
    }
  }
  if (!b || !Array.isArray(b.selections) || !b.selections.length) return null;
  if (b.stake == null) b.stake = Number(b.stakes?.[0]?.value) || 0;
  return b;
}
function rsvOdd(p) {
  const n = Number(p);
  return n > 1 ? (Math.round(n * 100) / 100).toFixed(2) : "";
}
function rsvDate(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} • ${p(d.getHours())}:${p(d.getMinutes())}`;
}
const rsvClean = (s) =>
  String(s || "")
    .replace(/\s+/g, " ")
    .trim();
function rsvTeams(s) {
  const c = s.competitors || [];
  if (c.length === 2 && c[0]?.name && c[1]?.name) return rsvClean(c[0].name) + " vs. " + rsvClean(c[1].name);
  return rsvClean(s.event?.name);
}

// Boleto de Altenar → texto en el formato "antes de apostar" que ya entiende parseCoupon.
function reservaATexto(b) {
  const out = [];
  let prod = 1;
  for (const s of b.selections) {
    const vs = rsvTeams(s);
    if (!/\svs\.?\s/i.test(vs)) continue;
    const when = rsvDate(s.event?.startDate);
    const bb = (s.bbSelections || []).filter((x) => x?.market?.name || x?.odd?.name);
    const price = Number(s.odd?.price) || 0;
    if (price > 1) prod *= price;
    if (bb.length) {
      out.push("BB", bb.length + "/" + bb.length);
      if (when) out.push(when);
      out.push(vs);
      if (rsvOdd(price)) out.push(rsvOdd(price));
      bb.forEach((x) =>
        out.push(rsvClean(x.market?.name || x.market?.shortName), rsvClean(x.odd?.name) || "-"),
      );
    } else {
      out.push(vs);
      if (when) out.push(when);
      out.push(rsvClean(s.market?.name || s.market?.shortName), rsvClean(s.odd?.name) || "-");
      if (rsvOdd(price)) out.push(rsvOdd(price));
    }
  }
  const total = Math.round(prod * 100) / 100,
    stake = Number(b.stake) || 0;
  if (total > 1) out.push("Cuota total " + total.toFixed(2));
  if (stake > 0) out.push("Valor total " + stake);
  if (stake > 0 && total > 1)
    out.push("Ganancia total " + (Math.round(stake * total * 100) / 100).toFixed(2));
  return out.join("\n");
}

const RSV_REGIONES =
  /^(europa|europe|internacional|international|mundo|world|américa|america|sudamérica|asia|áfrica|africa)$/i;
// Lo que el texto del boleto no lleva (liga y país) se pone en el borrador después de leerlo.
function rsvCompletarBorrador(b) {
  const sels = b.selections.filter((s) => /\svs\.?\s/i.test(rsvTeams(s)));
  if (!Array.isArray(draftSelections) || draftSelections.length !== sels.length) return;
  draftSelections.forEach((f, i) => {
    const s = sels[i];
    const liga = rsvClean(s.championship?.name),
      pais = rsvClean(s.category?.name);
    if (liga && !f.competition) {
      f.competition = typeof fixCompetitionName === "function" ? fixCompetitionName(liga) : liga;
      f.league = f.league || f.competition;
    }
    if (pais && !RSV_REGIONES.test(pais) && !f.country) f.country = pais;
  });
}

function rsvCargar(b, code) {
  const txt = reservaATexto(b);
  if (!txt) return toast("Ese código no trae partidos de fútbol que pueda leer.");
  if (code && $("couponName") && !$("couponName").value.trim()) $("couponName").value = "Cupón " + code;
  $("raw").value = txt;
  readText();
  rsvCompletarBorrador(b);
  if (typeof renderPreview === "function") renderPreview();
  if (typeof renderLogos === "function") renderLogos();
  rsvPending = code ? { code, raw: txt } : null;
  if ($("slipHint"))
    $("slipHint").innerHTML =
      "📥 <b>Cupón cargado" +
      (code ? " con el código " + esc(code) : "") +
      ".</b> Revisa partidos, mercados y cuotas. La <b>ganancia total</b> es apuesta × cuota: corrígela si tu casa muestra otra (bonos).";
}

// Si en el cuadro de texto pegan la respuesta de FindReservedBet, se convierte antes de leer.
const rsvPrevReadText = readText;
readText = function () {
  const raw = ($("raw")?.value || "").trim();
  if (raw.startsWith("{")) {
    const b = rsvUnwrap(raw);
    if (b) {
      const txt = reservaATexto(b);
      $("raw").value = txt;
      const r = rsvPrevReadText.apply(this, arguments);
      rsvCompletarBorrador(b);
      if (typeof renderPreview === "function") renderPreview();
      return r;
    }
  }
  return rsvPrevReadText.apply(this, arguments);
};

async function rsvBuscar() {
  const code = String($("rsvCode")?.value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  const houseId = $("rsvHouse")?.value || "";
  const casa = String($("rsvCasa")?.value || "")
    .trim()
    .toLowerCase();
  const st = document.querySelector(".rsv-status");
  if (!/^[A-Z0-9]{3,16}$/.test(code)) return toast("Escribe el código tal cual (ej. M5FB1).");
  if (!/^[a-z0-9_-]{3,40}$/.test(casa))
    return toast("Falta el nombre de la casa en la plataforma (ej. doradobethonduras).");
  rsvSetCasa(houseId, casa);
  if (st) st.textContent = "⏳ Buscando el cupón " + code + "…";
  try {
    const r = await fetch(
      "/api/reserva?code=" + encodeURIComponent(code) + "&casa=" + encodeURIComponent(casa),
    );
    const j = await r.json().catch(() => ({}));
    const b = r.ok ? rsvUnwrap(j) : null;
    if (!b) throw new Error(j.error || "HTTP " + r.status);
    rsvCerrar();
    if (houseId && $("couponHouse")) $("couponHouse").value = houseId;
    rsvCargar(b, code);
  } catch (e) {
    if (st)
      st.innerHTML =
        "⚠️ No pude traer ese código (" +
        esc(String(e.message || e).slice(0, 80)) +
        "). Revisa que el código siga vigente y que la casa sea la correcta. " +
        "<b>Plan B:</b> en la computadora, abre el código en la casa, busca <b>FindReservedBet</b> en DevTools → Network → clic derecho → Copy response, y pégalo en «Texto completo del cupón».";
  }
}
function rsvCerrar() {
  document.querySelector(".rsv-wrap")?.remove();
}
function rsvAbrir() {
  rsvCerrar();
  const houses = db.houses || [];
  const sel = $("couponHouse")?.value || "";
  const w = document.createElement("div");
  w.className = "news-wrap rsv-wrap";
  w.setAttribute("role", "dialog");
  w.setAttribute("aria-modal", "true");
  w.setAttribute("aria-label", "Cargar cupón por código");
  w.innerHTML =
    '<div class="news-sheet rsv-sheet"><h2>📥 Cargar cupón por código</h2>' +
    '<p class="small muted">El código de reserva de tu casa (ej. <b>M5FB1</b>). Sirve en las casas de la plataforma Altenar, como Doradobet.</p>' +
    '<label class="share-code"><span>Código de casa</span><input class="input" id="rsvCode" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="16" placeholder="Pega aquí el código"></label>' +
    '<label class="small muted">Casa<select class="input" id="rsvHouse"><option value="">Sin asignar</option>' +
    houses
      .map((h) => `<option value="${esc(h.id)}"${h.id === sel ? " selected" : ""}>${esc(h.name)}</option>`)
      .join("") +
    "</select></label>" +
    '<details class="rsv-adv"><summary class="small">Nombre de la casa en la plataforma</summary>' +
    '<input class="input" id="rsvCasa" autocomplete="off" spellcheck="false" maxlength="40" placeholder="doradobethonduras">' +
    '<p class="small muted">Sale en la dirección de <b>FindReservedBet</b> después de <code>integration=</code>. Doradobet Honduras es <code>doradobethonduras</code>. Se recuerda para cada casa.</p></details>' +
    '<p class="small rsv-status" aria-live="polite"></p>' +
    '<div class="row share-actions"><button type="button" class="btn gold" data-rsv-go>📥 Cargar</button><button type="button" class="btn" data-rsv-close>Cerrar</button></div></div>';
  document.body.appendChild(w);
  const fill = () => ($("rsvCasa").value = rsvIntegrationFor($("rsvHouse").value));
  fill();
  $("rsvHouse").addEventListener("change", fill);
  $("rsvCode").addEventListener("keydown", (e) => {
    if (e.key === "Enter") rsvBuscar();
  });
  setTimeout(() => $("rsvCode")?.focus(), 50);
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-rsv-open]")) rsvAbrir();
  else if (e.target.closest("[data-rsv-go]")) rsvBuscar();
  else if (e.target.closest("[data-rsv-close]")) rsvCerrar();
  else if (e.target.closest("#saveBtn") && rsvPending) {
    // Al guardar, el código queda en el cupón (y aparece al compartirlo).
    const p = rsvPending;
    setTimeout(() => {
      const c = (db.coupons || []).find((x) => x.raw === p.raw && !x.codigoCasa);
      if (!c) return;
      c.codigoCasa = p.code;
      if (typeof touchCoupon === "function") touchCoupon(c);
      save();
      rsvPending = null;
    }, 0);
  }
});

(function initReserva() {
  const btn = $("readBtn");
  if (!btn) return;
  // El botón tenía la función original enganchada: se cambia por la envoltura (que entiende la respuesta pegada).
  btn.removeEventListener("click", rsvPrevReadText);
  btn.addEventListener("click", () => readText());
  btn.parentElement.insertAdjacentHTML(
    "beforeend",
    '<button type="button" class="btn" data-rsv-open>📥 Cargar por código</button>',
  );
})();
