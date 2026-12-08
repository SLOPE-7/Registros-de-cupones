// V53 · 📤 Compartir mi cupón como imagen.
// - Dibuja el cupón tal cual: escudos, liga, mercados, fotos de jugadores, cuotas, probabilidades de la IA (si las
//   hay), cuota total y lo apostado. Las imágenes pasan por /api/logo (o la caché de escudos) para poder exportar.
// - Casilla «Código de casa» (p. ej. M5FB1): sale grande en la imagen y se guarda en el cupón (c.codigoCasa).
// - «📤 Compartir» abre el menú del iPhone (WhatsApp, Instagram, Fotos…); si no se puede, descarga el PNG.
"use strict";

const SH_W = 1080,
  SH_PAD = 44,
  SH_C = {
    bg1: "#0d1526",
    bg2: "#05080f",
    panel: "#111b2e",
    line: "#24324d",
    text: "#f2f5fb",
    muted: "#8f9bb3",
    gold: "#f5c542",
    gold2: "#ffd766",
    blue: "#4c8dff",
    green: "#26d995",
    red: "#ff626b",
  },
  SH_FONT = '-apple-system, "SF Pro Display", "Segoe UI", Inter, Roboto, sans-serif';
let shareState = null;

// ---------- Imágenes ----------
const shImgCache = new Map();
function shLoadImage(url) {
  url = resolveImage(String(url || "").trim());
  if (!url || !(/^https?:\/\//i.test(url) || /^data:image\//i.test(url))) return Promise.resolve(null);
  if (shImgCache.has(url)) return shImgCache.get(url);
  const job = (async () => {
    try {
      const blob = /^data:image\//i.test(url) ? await (await fetch(url)).blob() : await loadCrestImage(url);
      if (!blob) return null;
      const src = URL.createObjectURL(blob);
      const img = new Image();
      img.decoding = "async";
      await new Promise((ok, ko) => {
        img.onload = ok;
        img.onerror = ko;
        img.src = src;
      });
      return img;
    } catch {
      return null;
    }
  })();
  shImgCache.set(url, job);
  return job;
}

// ---------- Datos del cupón para la imagen ----------
function shareModel(c) {
  return (c.fixtures || []).map((f) => ({
    f,
    markets: (f.markets || []).map((m) => {
      const pb = typeof parsePlayerBet === "function" ? parsePlayerBet(m, f) : null;
      let photo = "";
      if (pb?.name && typeof savedPlayerPhoto === "function")
        try {
          photo = savedPlayerPhoto(marketKey(f, m), f, m) || "";
        } catch {}
      const player = pb?.name || "";
      return {
        m,
        player,
        photo,
        label: shLabel(m.market, player),
        p: Number(m.ai?.p) > 0 ? Number(m.ai.p) : null,
      };
    }),
  }));
}
// V54 · Nombre del mercado limpio: sin «()» vacíos ni «Incl. suplente», y el jugador delante.
function shLabel(market, player) {
  let t = String(market || "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s*-\s*Incl\.?\s*suplente/gi, "")
    .replace(/\s+y\s+suplente/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (player) {
    t = t
      .replace(/\(([^()]*(?:\([^()]*\))?[^()]*)\)/g, "")
      .replace(/\s+/g, " ")
      .trim();
    t = player + " · " + (t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : "");
  }
  return t
    .replace(/^Total$/i, "Total de goles")
    .replace(/^Total Tiros De Esquina$/i, "Total de córners")
    .replace(/Tiros De Esquina/g, "córners")
    .replace(/\s+·\s*$/, "");
}
const shProb = (x) => {
  const n = Number(x);
  if (!(n > 0)) return null;
  return n <= 1 ? Math.round(n * 100) : Math.round(n);
};

// ---------- Dibujo ----------
function shRound(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function shText(ctx, s, x, y, { size = 30, weight = 600, color = SH_C.text, align = "left", max = 0 } = {}) {
  ctx.font = weight + " " + size + "px " + SH_FONT;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  s = String(s ?? "");
  if (max && ctx.measureText(s).width > max) {
    while (s.length > 1 && ctx.measureText(s + "…").width > max) s = s.slice(0, -1);
    s += "…";
  }
  ctx.fillText(s, x, y);
  return ctx.measureText(s).width;
}
function shAvatar(ctx, img, x, y, d, label, ring = SH_C.line) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
  ctx.fillStyle = "#1a2740";
  ctx.fill();
  ctx.clip();
  if (img) {
    const s = Math.min(img.width / d, img.height / d),
      w = img.width / s,
      h = img.height / s;
    ctx.drawImage(img, x + (d - w) / 2, y, w, h);
  } else
    shText(
      ctx,
      String(label || "?")
        .slice(0, 2)
        .toUpperCase(),
      x + d / 2,
      y + d / 2,
      {
        size: d * 0.36,
        weight: 800,
        color: SH_C.gold,
        align: "center",
      },
    );
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = ring;
  ctx.stroke();
}
function shCrest(ctx, img, x, y, d, name) {
  if (!img) return shAvatar(ctx, null, x, y, d, name);
  const s = Math.max(img.width / d, img.height / d),
    w = img.width / s,
    h = img.height / s;
  ctx.drawImage(img, x + (d - w) / 2, y + (d - h) / 2, w, h);
}
const SH_ROW = 112,
  SH_ROW_S = 92, // fila sin foto de jugador
  SH_FX_HEAD = 196,
  SH_BB = 74; // pie «BetBuilder · cuota»
const shRowH = (it) => (it.player ? SH_ROW : SH_ROW_S);
const shFxH = (fx) =>
  SH_FX_HEAD +
  fx.markets.reduce((a, it) => a + shRowH(it), 0) +
  (fx.f.builder && fx.f.builderOdd ? SH_BB : 0);
function shareHeight(model, st) {
  let h = 210; // cabecera
  model.forEach((fx) => (h += shFxH(fx) + 28));
  h += 210; // resumen
  if (st.code) h += 230;
  return h + 80;
}
async function drawShareCanvas(c, st) {
  const model = shareModel(c);
  const urls = new Set();
  model.forEach(({ f, markets }) => {
    [f.homeCrest, f.awayCrest, f.leagueCrest].forEach((u) => u && urls.add(u));
    markets.forEach((x) => x.photo && urls.add(x.photo));
  });
  const imgs = new Map();
  await Promise.all([...urls].map(async (u) => imgs.set(u, await shLoadImage(u))));
  const img = (u) => (u ? imgs.get(u) || null : null);

  const H = shareHeight(model, st),
    cv = document.createElement("canvas");
  cv.width = SH_W;
  cv.height = H;
  const ctx = cv.getContext("2d");
  // Fondo
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, SH_C.bg1);
  g.addColorStop(1, SH_C.bg2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SH_W, H);
  const glow = ctx.createRadialGradient(SH_W / 2, 0, 0, SH_W / 2, 0, 700);
  glow.addColorStop(0, "rgba(245,197,66,0.16)");
  glow.addColorStop(1, "rgba(245,197,66,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, SH_W, 700);

  // Cabecera
  let y = SH_PAD;
  shText(ctx, "⚽ KAL", SH_PAD, y + 22, { size: 34, weight: 900, color: SH_C.gold });
  const house = typeof houseName === "function" ? houseName(c.houseId) : "";
  shText(ctx, house || "", SH_W - SH_PAD, y + 22, {
    size: 28,
    weight: 700,
    color: SH_C.muted,
    align: "right",
  });
  y += 70;
  const nSel = model.reduce((a, x) => a + x.markets.length, 0);
  shText(ctx, c.name || "Mi cupón", SH_PAD, y + 26, { size: 46, weight: 900, max: SH_W - SH_PAD * 2 });
  y += 64;
  shText(
    ctx,
    (c.type === "parlay" ? "Combinada" : "Simple") +
      " · " +
      nSel +
      " selecci" +
      (nSel === 1 ? "ón" : "ones") +
      " · " +
      model.length +
      " partido" +
      (model.length === 1 ? "" : "s"),
    SH_PAD,
    y + 16,
    { size: 26, weight: 600, color: SH_C.muted },
  );
  y += 56;

  // Partidos
  const W = SH_W - SH_PAD * 2;
  const cortes = []; // V60: dónde se puede partir la imagen en páginas (antes de cada partido y del resumen)
  for (const fx of model) {
    const { f, markets } = fx,
      h = shFxH(fx);
    cortes.push(y - 14);
    shRound(ctx, SH_PAD, y, W, h, 30);
    ctx.fillStyle = SH_C.panel;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = SH_C.line;
    ctx.stroke();
    // Liga y hora
    let x = SH_PAD + 28;
    if (f.leagueCrest) {
      shCrest(ctx, img(f.leagueCrest), x, y + 22, 36, f.competition);
      x += 48;
    }
    const when = [f.dateISO ? f.dateISO.split("-").reverse().slice(0, 2).join("/") : "", f.time || ""]
      .filter(Boolean)
      .join(" · ");
    shText(ctx, f.competition || f.league || "", x, y + 40, {
      size: 24,
      weight: 700,
      color: SH_C.muted,
      max: SH_W - SH_PAD - 230 - x,
    });
    shText(ctx, when, SH_W - SH_PAD - 28, y + 40, {
      size: 24,
      weight: 700,
      color: SH_C.muted,
      align: "right",
    });
    // Equipos
    const cy = y + 120,
      cd = 76;
    shCrest(ctx, img(f.homeCrest), SH_PAD + 28, cy - cd / 2, cd, f.home);
    shCrest(ctx, img(f.awayCrest), SH_W - SH_PAD - 28 - cd, cy - cd / 2, cd, f.away);
    shText(ctx, f.home, SH_PAD + 28 + cd + 18, cy, { size: 34, weight: 800, max: 330 });
    shText(ctx, f.away, SH_W - SH_PAD - 28 - cd - 18, cy, {
      size: 34,
      weight: 800,
      align: "right",
      max: 330,
    });
    shText(ctx, "vs", SH_W / 2, cy, { size: 26, weight: 700, color: SH_C.muted, align: "center" });
    // Mercados
    let ry = y + SH_FX_HEAD;
    markets.forEach((it) => {
      ctx.fillStyle = SH_C.line;
      ctx.fillRect(SH_PAD + 24, ry - 6, W - 48, 2);
      const set = it.m.settlement,
        ring = set === "won" ? SH_C.green : set === "lost" ? SH_C.red : it.player ? SH_C.gold : SH_C.line;
      const rh = shRowH(it),
        mid = ry + rh / 2 - 6;
      let tx = SH_PAD + 28;
      if (it.player) {
        shAvatar(ctx, img(it.photo), tx, mid - 30, 72, it.player, ring);
        tx += 92;
      } else {
        ctx.beginPath();
        ctx.arc(tx + 14, mid + 6, 8, 0, Math.PI * 2);
        ctx.fillStyle = set === "won" ? SH_C.green : set === "lost" ? SH_C.red : SH_C.gold;
        ctx.fill();
        tx += 44;
      }
      const right = SH_W - SH_PAD - 28,
        textMax = right - 200 - tx;
      shText(ctx, it.label || it.m.market || "", tx, mid - 18, {
        size: 25,
        weight: it.player ? 700 : 600,
        color: it.player ? "#c9d3e6" : SH_C.muted,
        max: textMax,
      });
      shText(ctx, it.m.pick || "", tx, mid + 20, { size: 32, weight: 800, max: textMax });
      // Cuota y probabilidad
      const odd = String(it.m.odd || "").trim(),
        oc = mid + 6 - (it.p ? 14 : 0);
      if (odd) {
        shRound(ctx, right - 150, oc - 26, 150, 52, 16);
        ctx.fillStyle = "rgba(245,197,66,0.14)";
        ctx.fill();
        ctx.strokeStyle = "rgba(245,197,66,0.55)";
        ctx.lineWidth = 2;
        ctx.stroke();
        shText(ctx, odd, right - 75, oc + 1, { size: 30, weight: 900, color: SH_C.gold, align: "center" });
      }
      const p = shProb(it.p);
      if (p != null)
        shText(ctx, "IA " + p + " %", right - 75, oc + (odd ? 44 : 0), {
          size: 22,
          weight: 800,
          color: SH_C.blue,
          align: "center",
        });
      if (set === "won" || set === "lost")
        shText(ctx, set === "won" ? "✓" : "✕", right - (odd ? 175 : 20), oc + 1, {
          size: 34,
          weight: 900,
          color: set === "won" ? SH_C.green : SH_C.red,
          align: "center",
        });
      ry += shRowH(it);
    });
    // BetBuilder: la casa da una sola cuota para todo el partido.
    if (f.builder && f.builderOdd) {
      ctx.fillStyle = SH_C.line;
      ctx.fillRect(SH_PAD + 24, ry - 6, W - 48, 2);
      shText(ctx, "🧩 BetBuilder · " + markets.length + " selecciones", SH_PAD + 28, ry + 32, {
        size: 25,
        weight: 800,
        color: SH_C.gold,
      });
      const right = SH_W - SH_PAD - 28;
      shRound(ctx, right - 150, ry + 6, 150, 52, 16);
      ctx.fillStyle = SH_C.gold;
      ctx.fill();
      shText(ctx, String(f.builderOdd), right - 75, ry + 33, {
        size: 30,
        weight: 900,
        color: "#1b1405",
        align: "center",
      });
    }
    y += h + 28;
  }

  // Resumen
  cortes.push(y - 14);
  cv.cortes = cortes;
  shRound(ctx, SH_PAD, y, W, 180, 30);
  const sg = ctx.createLinearGradient(SH_PAD, y, SH_W - SH_PAD, y + 180);
  sg.addColorStop(0, "rgba(245,197,66,0.20)");
  sg.addColorStop(1, "rgba(245,197,66,0.06)");
  ctx.fillStyle = sg;
  ctx.fill();
  ctx.strokeStyle = SH_C.gold;
  ctx.lineWidth = 3;
  ctx.stroke();
  const cols = [["Cuota total", c.odds ? Number(c.odds).toFixed(2) : "—", SH_C.gold]];
  if (st.amounts) {
    const pay = Number(c.payout) || (Number(c.stake) || 0) * (Number(c.odds) || 0);
    cols.push(["Apuesta", money(Number(c.stake) || 0), SH_C.text]);
    cols.push(["Paga", pay ? money(pay) : "—", SH_C.green]);
  }
  const pc = shProb(c.analysis?.probabilidad);
  if (pc != null && cols.length < 3) cols.push(["Prob. IA", pc + " %", SH_C.blue]);
  const cw = W / cols.length;
  cols.forEach(([t, v, col], i) => {
    const cx = SH_PAD + cw * i + cw / 2;
    shText(ctx, t, cx, y + 56, { size: 24, weight: 700, color: SH_C.muted, align: "center" });
    shText(ctx, v, cx, y + 118, {
      size: i === 0 ? 58 : 44,
      weight: 900,
      color: col,
      align: "center",
      max: cw - 20,
    });
  });
  y += 180;
  if (pc != null && cols.length >= 3) {
    shText(ctx, "Probabilidad según la IA ≈ " + pc + " %", SH_W / 2, y + 26, {
      size: 24,
      weight: 700,
      color: SH_C.blue,
      align: "center",
    });
  }
  y += 30;

  // Código de casa
  if (st.code) {
    y += 20;
    shRound(ctx, SH_PAD, y, W, 190, 30);
    ctx.fillStyle = "#0a101c";
    ctx.fill();
    ctx.setLineDash([14, 10]);
    ctx.strokeStyle = SH_C.gold;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.setLineDash([]);
    shText(ctx, "CÓDIGO DE CASA" + (house ? " · " + house.toUpperCase() : ""), SH_W / 2, y + 42, {
      size: 24,
      weight: 800,
      color: SH_C.muted,
      align: "center",
    });
    shText(ctx, st.code, SH_W / 2, y + 104, {
      size: 76,
      weight: 900,
      color: SH_C.gold2,
      align: "center",
      max: W - 40,
    });
    shText(ctx, "Cárgalo en tu casa de apuestas para copiar este cupón", SH_W / 2, y + 160, {
      size: 22,
      weight: 600,
      color: SH_C.muted,
      align: "center",
    });
    y += 190;
  }
  shText(ctx, "Hecho con KAL · Apuesta con responsabilidad · +18", SH_W / 2, H - 40, {
    size: 22,
    weight: 600,
    color: "#5d6a85",
    align: "center",
  });
  return cv;
}

// V60 · Cupones largos: WhatsApp achica las imágenes muy altas y no se lee nada al hacer zoom. Se parten en
// páginas de ~4:5 (1080 × ≤1600), cortando siempre entre partidos; cada página lleva «KAL · 2/3».
const SH_PAGE_MAX = 1600;
function shPaginas(cv) {
  if (cv.height <= SH_PAGE_MAX + 200 || !cv.cortes?.length) return [cv];
  const trozos = [];
  let ini = 0;
  const puntos = [...cv.cortes.filter((y) => y > 0), cv.height];
  for (let i = 0; i < puntos.length; i++) {
    const hasta = puntos[i];
    if (hasta - ini <= SH_PAGE_MAX) continue;
    const corte = puntos[i - 1] > ini ? puntos[i - 1] : hasta; // un partido más alto que la página va solo
    trozos.push([ini, corte]);
    ini = corte;
  }
  if (ini < cv.height) {
    // El final (resumen + código) no queda solo si cabe con lo anterior.
    const ult = trozos[trozos.length - 1];
    if (ult && cv.height - ult[0] <= SH_PAGE_MAX + 200) ult[1] = cv.height;
    else trozos.push([ini, cv.height]);
  }
  const n = trozos.length;
  return trozos.map(([a, b], i) => {
    const top = i ? 90 : 0,
      bottom = i < n - 1 ? 70 : 0;
    const pg = document.createElement("canvas");
    pg.width = SH_W;
    pg.height = b - a + top + bottom;
    const ctx = pg.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 0, pg.height);
    g.addColorStop(0, SH_C.bg1);
    g.addColorStop(1, SH_C.bg2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, SH_W, pg.height);
    ctx.drawImage(cv, 0, a, SH_W, b - a, 0, top, SH_W, b - a);
    if (i) {
      shText(ctx, "⚽ KAL", SH_PAD, 52, { size: 30, weight: 900, color: SH_C.gold });
      shText(ctx, "Página " + (i + 1) + " de " + n, SH_W - SH_PAD, 52, {
        size: 26,
        weight: 700,
        color: SH_C.muted,
        align: "right",
      });
    }
    if (i < n - 1)
      shText(ctx, "Sigue en la página " + (i + 2) + " de " + n + " →", SH_W / 2, pg.height - 28, {
        size: 24,
        weight: 700,
        color: SH_C.muted,
        align: "center",
      });
    return pg;
  });
}

// ---------- Ventana ----------
const shToBlob = (cv) => new Promise((ok) => cv.toBlob((b) => ok(b), "image/png"));
async function renderShare() {
  const st = shareState;
  if (!st) return;
  const c = db.coupons.find((x) => x.id === st.id);
  const w = document.querySelector(".share-wrap");
  if (!c || !w) return;
  const token = ++st.token;
  w.querySelector(".share-status").textContent = "Generando imagen…";
  try {
    const cv = await drawShareCanvas(c, st);
    if (token !== st.token) return;
    const paginas = shPaginas(cv);
    const blobs = await Promise.all(paginas.map(shToBlob));
    if (token !== st.token || blobs.some((b) => !b)) return;
    (st.urls || []).forEach((u) => URL.revokeObjectURL(u));
    st.blobs = blobs;
    st.blob = blobs[0];
    st.urls = blobs.map((b) => URL.createObjectURL(b));
    st.url = st.urls[0];
    const prev = w.querySelector(".share-preview");
    prev.querySelectorAll(".share-img").forEach((im, i) => i && im.remove());
    prev.querySelector(".share-img").src = st.urls[0];
    st.urls
      .slice(1)
      .forEach((u, i) =>
        prev
          .querySelector(".share-status")
          .insertAdjacentHTML(
            "beforebegin",
            '<img class="share-img" alt="Página ' + (i + 2) + '" src="' + u + '">',
          ),
      );
    w.querySelector(".share-status").textContent =
      st.urls.length > 1 ? "📄 " + st.urls.length + " imágenes para que se lea bien en WhatsApp." : "";
  } catch (e) {
    w.querySelector(".share-status").textContent = "No se pudo generar la imagen: " + (e?.message || "error");
  }
}
function openShareCoupon(id) {
  const c = db.coupons.find((x) => x.id === id);
  if (!c) return toast("No encontré ese cupón.");
  shareState = { id, code: c.codigoCasa || "", amounts: true, token: 0, blob: null, url: "" };
  document.querySelector(".share-wrap")?.remove();
  const w = document.createElement("div");
  w.className = "news-wrap share-wrap";
  w.setAttribute("role", "dialog");
  w.setAttribute("aria-modal", "true");
  w.setAttribute("aria-label", "Compartir cupón");
  w.innerHTML =
    '<div class="news-sheet share-sheet"><h2>📤 Compartir cupón</h2>' +
    '<label class="share-code"><span>Código de casa</span><input class="input" id="shareCode" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="24" placeholder="Pega aquí el código (ej. M5FB1)" value="' +
    esc(shareState.code) +
    '"></label>' +
    '<label class="small share-opt"><input type="checkbox" id="shareAmounts" checked> Mostrar lo apostado y lo que paga</label>' +
    '<div class="share-preview"><img class="share-img" alt="Vista previa del cupón"><p class="small muted share-status" aria-live="polite"></p></div>' +
    '<div class="row share-actions"><button type="button" class="btn gold" data-share-send>📤 Compartir</button><button type="button" class="btn" data-share-save>⬇ Guardar imagen</button><button type="button" class="btn" data-share-close>Cerrar</button></div></div>';
  document.body.appendChild(w);
  renderShare();
}
function closeShare() {
  (shareState?.urls || (shareState?.url ? [shareState.url] : [])).forEach((u) => URL.revokeObjectURL(u));
  shareState = null;
  document.querySelector(".share-wrap")?.remove();
}
function shareFileName(i = 0, n = 1) {
  return (
    "cupon-KAL" +
    (shareState?.code ? "-" + shareState.code.replace(/[^\w-]/g, "") : "") +
    (n > 1 ? "-" + (i + 1) : "") +
    ".png"
  );
}
async function sendShare(save = false) {
  const st = shareState;
  if (!st?.blobs?.length) return toast("La imagen aún se está generando.");
  const n = st.blobs.length;
  const files = st.blobs.map((b, i) => new File([b], shareFileName(i, n), { type: "image/png" }));
  if (!save && navigator.canShare?.({ files })) {
    try {
      await navigator.share({
        files,
        ...(st.code ? { text: "Código de casa: " + st.code } : {}),
      });
      return;
    } catch (e) {
      if (e?.name === "AbortError") return;
    }
  }
  st.urls.forEach((u, i) => {
    const a = document.createElement("a");
    a.href = u;
    a.download = files[i].name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
  toast(
    (n > 1 ? n + " imágenes guardadas" : "Imagen guardada") +
      ". En iPhone: mantén el dedo sobre la imagen → «Guardar en Fotos».",
  );
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-share-coupon]");
  if (b) return openShareCoupon(b.dataset.shareCoupon);
  if (!shareState) return;
  if (e.target.closest("[data-share-close]") || e.target.classList?.contains("share-wrap"))
    return closeShare();
  if (e.target.closest("[data-share-send]")) return sendShare(false);
  if (e.target.closest("[data-share-save]")) return sendShare(true);
});
document.addEventListener("input", (e) => {
  if (e.target.id !== "shareCode" || !shareState) return;
  const code = e.target.value.trim().toUpperCase().slice(0, 24);
  shareState.code = code;
  const c = db.coupons.find((x) => x.id === shareState.id);
  if (c && (c.codigoCasa || "") !== code) {
    if (code) c.codigoCasa = code;
    else delete c.codigoCasa;
    touchCoupon(c);
    clearTimeout(renderShare.saveT);
    renderShare.saveT = setTimeout(save, 600);
  }
  clearTimeout(renderShare.t);
  renderShare.t = setTimeout(renderShare, 350);
});
document.addEventListener("change", (e) => {
  if (e.target.id !== "shareAmounts" || !shareState) return;
  shareState.amounts = e.target.checked;
  renderShare();
});
