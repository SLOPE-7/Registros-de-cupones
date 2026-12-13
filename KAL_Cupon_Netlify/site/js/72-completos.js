// V103 · ✅ «Mercados completados»: cuando TODOS tus mercados de un cupón en un partido quedan ganados, avisa
//   «Barcelona vs Real Madrid · Cupón (nombre) · Mercados completados ✅».
// Dos caminos, sin repetir el aviso:
//   1. En vivo (servidor / ESPN): el partido lleva «grupos» por cupón; si todas sus líneas se cumplen, llega como
//      notificación aunque KAL esté cerrada. Solo se manda el grupo si todos sus mercados pendientes se pueden
//      seguir con ESPN (goles, córners, tarjetas, remates…) y ninguno está perdido o nulo.
//   2. En la app: cada vez que se guarda, si un cupón tiene todos sus mercados de un partido en «ganado»
//      (marcados a mano, por el resultado oficial o por ESPN), se avisa una vez.
// No toca tus cupones: solo avisa. Se apaga en Ajustes → 🔔 Avisos.
"use strict";

const CP_KEY = "kal_completos";
if (typeof AL_TIPOS !== "undefined" && !AL_TIPOS.some(([k]) => k === "completo")) {
  const i = AL_TIPOS.findIndex(([k]) => k === "linea");
  AL_TIPOS.splice(i + 1, 0, [
    "completo",
    "✅ Mercados completados: todos los de un cupón en un partido ganados",
    "",
  ]);
}
const cpClave = (c, f) => (String(c.id) + "|" + fixtureKey(f)).slice(0, 160);
const cpLeer = () => {
  try {
    return JSON.parse(localStorage.getItem(CP_KEY) || "null");
  } catch {
    return null;
  }
};
const cpGuardar = (v) => {
  try {
    localStorage.setItem(CP_KEY, JSON.stringify(v));
  } catch {}
};
// Los cupones de un partido que ya tienen todos sus mercados ganados.
function cpCompletos() {
  const r = [];
  for (const c of db.coupons || [])
    for (const f of c.fixtures || [])
      if (f.markets?.length && f.markets.every((m) => m.settlement === "won"))
        r.push({ clave: cpClave(c, f), c, f });
  return r;
}
function cpRecordar(claves) {
  const st = cpLeer() || { claves: [] },
    s = new Set(st.claves);
  claves.forEach((k) => s.add(k));
  cpGuardar({ claves: [...s].slice(-400) });
}
// Revisa y avisa los nuevos. La primera vez solo recuerda los que ya estaban (no una lluvia de avisos viejos).
function cpRevisar() {
  const st = cpLeer(),
    hechos = cpCompletos();
  if (!st) return (cpGuardar({ claves: hechos.map((x) => x.clave) }), 0);
  const ya = new Set(st.claves),
    nuevos = hechos.filter((x) => !ya.has(x.clave));
  if (!nuevos.length) return 0;
  cpRecordar(nuevos.map((x) => x.clave));
  const t = typeof alTipos === "function" ? alTipos() : {};
  if (t.completo === false || typeof alAvisar !== "function") return 0;
  alAvisar(
    nuevos.map(({ clave, c, f }) => ({
      tipo: "completo",
      titulo: `${f.home} vs ${f.away}`,
      texto: `Cupón ${c.name || "sin nombre"} · Mercados completados ✅`,
      partido: `${f.home} vs ${f.away}`,
      clave,
    })),
  );
  return nuevos.length;
}

// Los avisos que trae el servidor ya se mostraron: se recuerdan antes de que ESPN marque los mercados.
if (typeof alMarcarMercados === "function") {
  const cpMarcarOriginal = alMarcarMercados;
  alMarcarMercados = function (eventos) {
    const cl = (eventos || []).filter((e) => e.tipo === "completo" && e.clave).map((e) => e.clave);
    if (cl.length) cpRecordar(cl);
    return cpMarcarOriginal(eventos);
  };
}
// Cada partido lleva sus grupos por cupón para que el servidor pueda avisar en vivo.
if (typeof alArmar === "function") {
  const cpArmarOriginal = alArmar;
  alArmar = function (g, open) {
    const p = cpArmarOriginal(g, open),
      ids = new Set((p.lineas || []).filter((l) => l.cat !== "jugador").map((l) => l.id)),
      grupos = [];
    for (const { f, c } of g.items || []) {
      if (open && !open.has(c.id)) continue;
      const ms = f.markets || [];
      if (!ms.length || ms.some((m) => !/^(won|pending)$/.test(m.settlement || "pending"))) continue;
      const pend = ms.filter((m) => (m.settlement || "pending") === "pending");
      const gi = pend.map((m) => marketKey(f, m).slice(0, 160));
      if (!gi.length || !gi.every((k) => ids.has(k))) continue;
      grupos.push({ id: cpClave(c, f), nombre: String(c.name || "sin nombre").slice(0, 60), ids: gi });
    }
    p.grupos = grupos.slice(0, 10);
    return p;
  };
}
if (typeof save === "function") {
  const cpSaveOriginal = save;
  let cpPend = false;
  save = function (...a) {
    const r = cpSaveOriginal.apply(this, a);
    if (!cpPend) {
      cpPend = true;
      setTimeout(() => {
        cpPend = false;
        try {
          cpRevisar();
        } catch {}
      }, 0);
    }
    return r;
  };
}
setTimeout(() => {
  try {
    cpRevisar();
  } catch {}
}, 1200);
