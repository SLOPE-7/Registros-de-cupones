// V111 · Equipos femeninos: la casa escribe «Barcelona (F)», «Chelsea (F)»… y KAL los guardaba aparte del club
// («team:barcelona f»), así que salían sin escudo y sin país aunque el del club ya estuviera guardado.
// Ahora, si el femenino no tiene escudo propio, usa el del club (es el mismo escudo) y su país. Si le pones uno propio
// con «＋ Buscar», ese manda. Solo rellena escudos vacíos (como ya se hacía con los del catálogo).
"use strict";

// «Barcelona (F)», «Chelsea Women», «Roma Femenino» → «barcelona», «chelsea», «roma». null si no es femenino.
const FEM_RE =
  /\s*(?:\((?:f|w|fem\.?|femenino|femenina|femenil|women)\)|\b(?:women|womens|femenino|femenina|femenil|ladies)\b)\s*$/i;
function femBase(nombre) {
  const s = String(nombre || "").trim();
  if (!FEM_RE.test(s)) return null;
  const b = s.replace(FEM_RE, "").trim();
  return b.length >= 2 ? b : null;
}
// Escudo y país del club, para el femenino que no tiene los suyos.
function femDelClub(nombre, dir) {
  const b = femBase(nombre);
  if (!b) return null;
  const x = (dir || readCrestDirectory())[savedCrestKey("team", b)];
  return x?.url ? x : null;
}
if (typeof applySavedCrests === "function") {
  const femApplyOriginal = applySavedCrests;
  applySavedCrests = function (f) {
    const r = femApplyOriginal(f);
    try {
      const dir = crestDirectoryForRender();
      if (!f.homeCrest) f.homeCrest = femDelClub(f.home, dir)?.url || "";
      if (!f.awayCrest) f.awayCrest = femDelClub(f.away, dir)?.url || "";
      if (!f.country) f.country = femDelClub(f.home, dir)?.country || femDelClub(f.away, dir)?.country || "";
    } catch {}
    return r;
  };
}
if (typeof collectLogoTeams === "function") {
  const femCollectOriginal = collectLogoTeams;
  collectLogoTeams = function () {
    const lista = femCollectOriginal(),
      dir = readCrestDirectory();
    for (const t of lista) {
      // La clave guarda el nombre tal como vino («team:barcelona f»): de ahí se sabe que es femenino.
      if (t.url && t.country) continue;
      const crudo = dir[t.key]?.name || t.key.replace(/^team:/, "");
      const club = femDelClub(/\b(f|w)$/.test(crudo) ? crudo.replace(/\s(f|w)$/, " (F)") : crudo, dir);
      if (!club) continue;
      if (!t.url) t.url = club.url;
      if (!t.country) t.country = club.country || "";
      t.femenino = true;
    }
    return lista;
  };
}
