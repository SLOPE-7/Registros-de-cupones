// V55/V58 · Cupón por código de reserva (casas Altenar: Doradobet, CatraPlay…). Altenar solo responde a las
// páginas de sus casas (a KAL le da 403), así que el código se consulta con el marcador «KAL cupón» desde la
// página de la casa y lo copiado se pega en el cuadro: readText lo convierte al formato del boleto.
let rsvPending = null; // { code, raw } hasta que se guarde el cupón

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
      let code = "";
      try {
        code = String(JSON.parse(raw).code || "").toUpperCase();
      } catch {}
      let casa = "";
      try {
        casa = String(JSON.parse(raw).casa || "");
      } catch {}
      const hid = rsvHouseFor(casa);
      if (hid && $("couponHouse")) $("couponHouse").value = hid;
      return rsvCargar(b, /^[A-Z0-9]{3,16}$/.test(code) ? code : "");
    }
  }
  return rsvPrevReadText.apply(this, arguments);
};

// V58 · Marcador «KAL cupón»: se toca estando en la página de la casa (Doradobet, CatraPlay… todas Altenar).
// La consulta sale desde la página de la casa (que Altenar permite), igual que al pegar el código allí.
// Saca solo el "integration" de la casa de las consultas que la propia página ya hizo, así un solo marcador sirve
// en todas. Un botón copia el boleto resumido; en KAL se pega en el cuadro y se lee solo.
function rsvBookmarklet() {
  const src = `(async()=>{var I='',C='HN';try{performance.getEntriesByType('resource').some(function(e){var u=e.name;if(!/biahosted/.test(u))return false;var m=u.match(/[?&]integration=([a-z0-9_-]+)/i);if(!m)return false;I=m[1];var c=u.match(/[?&]countryCode=([A-Z]{2})/);if(c)C=c[1];return true})}catch(e){}if(!I){try{var q=[].map.call(document.querySelectorAll('script[src],iframe[src],link[href]'),function(e){return e.src||e.href}).join(' ').match(/biahosted[^ ]*[?&]integration=([a-z0-9_-]+)/i);if(q)I=q[1]}catch(e){}}if(!I){try{var g=JSON.parse(localStorage.getItem('kalAltenar')||'{}');I=g.i||'';C=g.c||C}catch(e){}}if(!I&&/doradobet/.test(location.hostname))I='doradobethonduras';if(!I){alert('KAL: recarga la página de deportes de tu casa y toca el marcador otra vez.');return}try{localStorage.setItem('kalAltenar',JSON.stringify({i:I,c:C}))}catch(e){}var k=prompt('KAL · Código de reserva (ej. M5FB1)');if(!k)return;k=k.trim().toUpperCase().replace(/ +/g,'');try{var r=await fetch('https://sb2betslip-altenar2.biahosted.com/api/Betslip/FindReservedBet?culture=es-ES&timezoneOffset=360&integration='+I+'&deviceType=1&numFormat=en-GB&countryCode='+C+'&key='+encodeURIComponent(k));if(!r.ok)throw new Error('la casa respondió '+r.status);var j=await r.json();var b=j&&j.Result&&j.Result.Betslip;if(typeof b=='string')b=JSON.parse(b);if(!b||!b.selections||!b.selections.length)throw new Error('no encontré ese código');var o=function(x){return{name:(x&&x.name)||'',price:(x&&x.price)||0}},m=function(x){return{name:(x&&x.name)||'',shortName:(x&&x.shortName)||''}};var t=JSON.stringify({kal:'reserva',code:k,casa:I,betslip:{stake:(b.stakes&&b.stakes[0]&&b.stakes[0].value)||0,selections:b.selections.map(function(s){return{event:{name:s.event&&s.event.name,startDate:s.event&&s.event.startDate},competitors:(s.competitors||[]).map(function(c){return{name:c.name}}),championship:{name:s.championship&&s.championship.name},category:{name:s.category&&s.category.name},odd:o(s.odd),market:m(s.market),bbSelections:(s.bbSelections||[]).map(function(x){return{odd:o(x.odd),market:m(x.market)}})}})}});var d=document.createElement('div');d.style.cssText='position:fixed;left:12px;right:12px;bottom:24px;z-index:2147483647;background:#0f172a;color:#fff;padding:16px;border-radius:16px;font:16px system-ui;box-shadow:0 8px 30px #0008;text-align:center';d.innerHTML='<b>Cupón '+k+' listo ('+b.selections.length+' partidos)</b><br><button style="margin-top:10px;font:bold 18px system-ui;padding:12px 18px;border-radius:12px;border:0;background:#f5c542;color:#111">📋 Copiar para KAL</button>';d.querySelector('button').onclick=function(){navigator.clipboard.writeText(t).then(function(){d.innerHTML='✅ Copiado. En KAL → Nuevo cupón, pega en el cuadro.';setTimeout(function(){d.remove()},5000)},function(e){alert('KAL: no se pudo copiar ('+e.message+')')})};document.body.appendChild(d)}catch(e){alert('KAL: '+e.message)}})()`;
  return "javascript:" + src;
}
// V81 · Lo mismo que el marcador, para un atajo de Atajos (iPhone) que se lanza desde Compartir en Safari:
// «Ejecutar JavaScript en página web» no admite prompt ni botones, así que el código lo pide el atajo (variable
// en lugar de CODIGO) y el resultado vuelve con completion(); el atajo lo copia y en KAL se carga con un toque.
function rsvAtajo() {
  return `var k = "CODIGO".trim().toUpperCase().replace(/ +/g, "");
(async function () {
  try {
    var I = "", C = "HN";
    performance.getEntriesByType("resource").some(function (e) {
      var m = e.name.match(/biahosted.*[?&]integration=([a-z0-9_-]+)/i);
      if (!m) return false;
      I = m[1];
      var c = e.name.match(/[?&]countryCode=([A-Z]{2})/);
      if (c) C = c[1];
      return true;
    });
    if (!I) { try { var g = JSON.parse(localStorage.getItem("kalAltenar") || "{}"); I = g.i || ""; C = g.c || C; } catch (e) {} }
    if (!I && /doradobet/.test(location.hostname)) I = "doradobethonduras";
    if (!I) return completion("ERROR: abre la página de deportes de tu casa y vuelve a probar.");
    var r = await fetch("https://sb2betslip-altenar2.biahosted.com/api/Betslip/FindReservedBet?culture=es-ES&timezoneOffset=360&integration=" + I + "&deviceType=1&numFormat=en-GB&countryCode=" + C + "&key=" + encodeURIComponent(k));
    if (!r.ok) return completion("ERROR: la casa respondió " + r.status);
    var j = await r.json(), b = j && j.Result && j.Result.Betslip;
    if (typeof b == "string") b = JSON.parse(b);
    if (!b || !b.selections || !b.selections.length) return completion("ERROR: no encontré el código " + k);
    var o = function (x) { return { name: (x && x.name) || "", price: (x && x.price) || 0 }; };
    var m = function (x) { return { name: (x && x.name) || "", shortName: (x && x.shortName) || "" }; };
    completion(JSON.stringify({ kal: "reserva", code: k, casa: I, betslip: {
      stake: (b.stakes && b.stakes[0] && b.stakes[0].value) || 0,
      selections: b.selections.map(function (s) { return {
        event: { name: s.event && s.event.name, startDate: s.event && s.event.startDate },
        competitors: (s.competitors || []).map(function (c) { return { name: c.name }; }),
        championship: { name: s.championship && s.championship.name },
        category: { name: s.category && s.category.name },
        odd: o(s.odd), market: m(s.market),
        bbSelections: (s.bbSelections || []).map(function (x) { return { odd: o(x.odd), market: m(x.market) }; }),
      }; }),
    } }));
  } catch (e) { completion("ERROR: " + e.message); }
})();`;
}
async function rsvCopiarAtajo() {
  const code = rsvAtajo();
  try {
    await navigator.clipboard.writeText(code);
    toast("✅ Código del atajo copiado. Pégalo en «Ejecutar JavaScript en página web».");
  } catch {
    const ta = $("rsvBmCode");
    if (ta) {
      ta.hidden = false;
      ta.value = code;
      ta.select();
    }
    toast("No pude copiarlo solo: mantén pulsado el cuadro y elige Copiar.");
  }
}
async function rsvCopiarBoton() {
  const code = rsvBookmarklet();
  try {
    await navigator.clipboard.writeText(code);
    toast("✅ Marcador copiado. Ahora sigue el paso 2.");
  } catch {
    const ta = $("rsvBmCode");
    if (ta) {
      ta.hidden = false;
      ta.value = code;
      ta.select();
    }
    toast("No pude copiarlo solo: mantén pulsado el cuadro y elige Copiar.");
  }
}
// La casa de KAL que corresponde al "integration" de Altenar (doradobethonduras → Doradobet, catraplay… → CatraPlay).
function rsvHouseFor(integration) {
  const i = String(integration || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (!i) return "";
  const h = (db.houses || []).find((x) => {
    const n = String(x.name || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[^a-z0-9]/g, "");
    return n.length >= 4 && i.includes(n);
  });
  return h ? h.id : "";
}
function rsvCerrar() {
  document.querySelector(".rsv-wrap")?.remove();
}
function rsvAbrir() {
  rsvCerrar();
  const w = document.createElement("div");
  w.className = "news-wrap rsv-wrap";
  w.setAttribute("role", "dialog");
  w.setAttribute("aria-modal", "true");
  w.setAttribute("aria-label", "Cupón por código");
  w.innerHTML =
    '<div class="news-sheet rsv-sheet"><h2>🔖 Cupón por código</h2>' +
    '<p class="small muted">Tu casa solo deja leer el código desde su propia página. El marcador <b>KAL cupón</b> lo hace ahí mismo y te lo copia. Sirve en Doradobet, CatraPlay y las demás casas iguales.</p>' +
    '<p class="small"><b>Instalar (una sola vez):</b></p>' +
    '<ol class="small rsv-steps">' +
    '<li><button type="button" class="btn sm gold" data-rsv-bm>📋 Copiar marcador</button></li>' +
    "<li>En <b>Safari</b> abre cualquier página → menú (≡ o ⋯) → <b>Compartir → Añadir marcador</b> → nombre <b>KAL cupón</b> → <b>Guardar</b>.</li>" +
    "<li>Menú → <b>Marcadores</b> 📖 → <b>Editar</b> → toca <b>KAL cupón</b> → borra la dirección → mantén pulsado → <b>Pegar</b> → <b>Listo</b>.</li></ol>" +
    '<p class="small"><b>Cada vez:</b></p>' +
    '<ol class="small rsv-steps">' +
    "<li>En la casa (en Safari) abre <b>Deportes</b> → menú → <b>Marcadores</b> → <b>KAL cupón</b>.</li>" +
    "<li>Escribe el código → <b>📋 Copiar para KAL</b>.</li>" +
    "<li>En KAL → Nuevo cupón: mantén pulsado el cuadro → <b>Pegar</b>. Se lee solo; toca <b>Guardar cupón</b>.</li></ol>" +
    '<details class="rsv-atajo"><summary class="small"><b>📲 O con Atajos (sin abrir el marcador)</b></summary>' +
    '<ol class="small rsv-steps">' +
    "<li>Atajos → nuevo atajo «Cupón a KAL» → ⓘ → activa <b>Mostrar en hoja de compartir</b> y deja solo <b>Páginas web de Safari</b>.</li>" +
    "<li>Acción <b>Pedir entrada</b> (Texto): «Código de reserva».</li>" +
    '<li>Acción <b>Ejecutar JavaScript en página web</b>: toca «Página web» y elige <b>Entrada del atajo</b>. Borra su código y pega este: <button type="button" class="btn sm gold" data-rsv-atajo>📋 Copiar código para Atajos</button></li>' +
    "<li>En la 1.ª línea borra <b>CODIGO</b> (deja las comillas) y pon ahí la variable <b>Entrada proporcionada</b>.</li>" +
    "<li>Acciones <b>Copiar al portapapeles</b> (Resultado de JavaScript) y <b>Mostrar notificación</b>.</li></ol>" +
    '<p class="small muted">Para usarlo: en la casa (Safari) → Compartir → <b>Cupón a KAL</b> → escribe el código. Abre KAL desde su icono y toca <b>📋 Cargar cupón copiado</b>. Si sale «ERROR: …», ahí dice el motivo.</p></details>' +
    '<textarea class="input" id="rsvBmCode" rows="3" hidden readonly></textarea>' +
    '<div class="row share-actions"><button type="button" class="btn" data-rsv-close>Cerrar</button></div></div>';
  document.body.appendChild(w);
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-rsv-open]")) rsvAbrir();
  else if (e.target.closest("[data-rsv-close]")) rsvCerrar();
  else if (e.target.closest("[data-rsv-bm]")) rsvCopiarBoton();
  else if (e.target.closest("[data-rsv-atajo]")) rsvCopiarAtajo();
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
  // El botón tenía la función original enganchada: se cambia por la envoltura (que entiende lo copiado del marcador).
  btn.removeEventListener("click", rsvPrevReadText);
  btn.addEventListener("click", () => readText());
  btn.parentElement.insertAdjacentHTML(
    "afterend",
    '<button type="button" class="link-btn small rsv-open-link" data-rsv-open>🔖 ¿Tienes solo el código? Cárgalo con el marcador</button>',
  );
  // V58 · Leer al pegar: al pegar en el cuadro se lee solo (sin tocar «Leer y revisar»).
  $("raw").addEventListener("paste", (e) => {
    if (e.defaultPrevented) return;
    setTimeout(() => {
      if (($("raw").value || "").trim().length > 20) readText();
    }, 60);
  });
})();

// V59 · Al volver a KAL (o al abrirla) aparece «📋 Cargar cupón copiado»: un toque lee el portapapeles, abre Nuevo
// cupón y lo lee. iOS no deja mirar el portapapeles sin un toque, por eso es un botón y no automático.
let rsvChipTimer = 0;
function rsvOcultarChip() {
  clearTimeout(rsvChipTimer);
  const c = $("rsvChip");
  if (c) c.hidden = true;
}
function rsvMostrarChip() {
  if (!navigator.clipboard?.readText) return;
  if (Array.isArray(draftSelections) && draftSelections.length) return; // ya hay un cupón en revisión
  if (document.querySelector(".news-wrap")) return;
  let c = $("rsvChip");
  if (!c) {
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div class="rsv-chip" id="rsvChip" hidden><button type="button" class="btn gold" data-rsv-paste>📋 Cargar cupón copiado</button><button type="button" class="rsv-chip-x" data-rsv-chip-x aria-label="Cerrar">×</button></div>',
    );
    c = $("rsvChip");
  }
  c.hidden = false;
  clearTimeout(rsvChipTimer);
  rsvChipTimer = setTimeout(rsvOcultarChip, 15000);
}
async function rsvPegarCupon() {
  rsvOcultarChip();
  let txt = "";
  try {
    txt = await navigator.clipboard.readText();
  } catch {
    return toast(
      "El teléfono no dejó leer lo copiado. En Nuevo cupón, mantén pulsado el cuadro y elige Pegar.",
    );
  }
  if (!String(txt || "").trim()) return toast("No hay nada copiado.");
  $("raw").value = txt;
  readText();
  if (typeof go === "function") go("new");
}
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-rsv-paste]")) rsvPegarCupon();
  else if (e.target.closest("[data-rsv-chip-x]")) rsvOcultarChip();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") rsvMostrarChip();
  else rsvOcultarChip();
});
// Al abrir la app instalada (icono de inicio) también aparece.
if (window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone)
  setTimeout(rsvMostrarChip, 1500);
