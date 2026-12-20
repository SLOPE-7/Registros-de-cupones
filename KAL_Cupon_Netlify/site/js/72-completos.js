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
// V105 · Solo cuentan partidos de ayer, hoy o mañana: un aviso de un partido viejo nunca sirve. (En la V103 se
// guardaban como máximo 400 claves; con más partidos completados, las viejas se olvidaban y se volvían a avisar.)
const cpDia = (ms) => {
  const d = new Date(ms);
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
};
function cpReciente(f, now = Date.now()) {
  const d = scheduleISO(f);
  return !!d && d >= cpDia(now - 86400000) && d <= cpDia(now + 86400000);
}
// Los cupones de un partido reciente que ya tienen todos sus mercados ganados.
function cpCompletos() {
  const r = [];
  for (const c of db.coupons || [])
    for (const f of c.fixtures || [])
      if (f.markets?.length && cpReciente(f) && f.markets.every((m) => m.settlement === "won"))
        r.push({ clave: cpClave(c, f), c, f });
  return r;
}
// Guardado: { v: 2, claves: { clave: cuándo } }; se olvidan a los 7 días (para entonces el partido ya no es reciente).
function cpEstado() {
  const st = cpLeer();
  return st && st.v === 2 && st.claves && typeof st.claves === "object" ? st : null;
}
function cpRecordar(claves) {
  const st = cpEstado() || { v: 2, claves: {} },
    now = Date.now();
  claves.forEach((k) => (st.claves[k] = st.claves[k] || now));
  for (const k of Object.keys(st.claves)) if (now - st.claves[k] > 7 * 86400000) delete st.claves[k];
  cpGuardar(st);
}
// Revisa y avisa los nuevos. La primera vez (o con el formato viejo) solo recuerda los que ya estaban.
function cpRevisar() {
  const st = cpEstado(),
    hechos = cpCompletos();
  if (!st) {
    cpGuardar({ v: 2, claves: {} });
    cpRecordar(hechos.map((x) => x.clave));
    return 0;
  }
  const nuevos = hechos.filter((x) => !st.claves[x.clave]);
  if (!nuevos.length) return 0;
  cpRecordar(nuevos.map((x) => x.clave));
  const t = typeof alTipos === "function" ? alTipos() : {};
  if (t.completo === false || typeof alAvisar !== "function") return 0;
  // Varios a la vez (por ejemplo, al llegar los resultados oficiales): un solo aviso con todos.
  const evs =
    nuevos.length > 3
      ? [
          {
            tipo: "completo",
            titulo: `🏆 ${nuevos.length} cupones con mercados cumplidos`,
            texto: nuevos.map(({ c, f }) => `${f.home} vs ${f.away} (${c.name || "Cupón"})`).join(" · "),
            partido: "",
          },
        ]
      : nuevos.map(({ clave, c, f }) => ({
          tipo: "completo",
          // V120 · «🏆 Mercados cumplidos» · «Liverpool vs Tottenham · Cupón X ✅».
          titulo: "🏆 Mercados cumplidos",
          texto: `${f.home} vs ${f.away} · Cupón ${c.name || "sin nombre"} ✅`,
          partido: `${f.home} vs ${f.away}`,
          clave,
        }));
  alAvisar(evs);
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
