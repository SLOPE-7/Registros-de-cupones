// V94 · La ficha del partido abre en la pestaña útil según el momento:
// - antes del partido y en vivo: «◎ Mercados» (como siempre);
// - si ya terminó (datos oficiales o final de ESPN): «🏁 Final».
// Solo al abrir un partido (o al pasar al siguiente deslizando); después la pestaña que elijas se respeta.
"use strict";

let fpUltimaRef = null;
function fpTerminado(ref) {
  if (!ref || ref.draft) return false;
  const c = db.coupons.find((x) => x.id === ref.couponId),
    f = c?.fixtures?.[Number(ref.fixtureIndex)];
  if (!f) return false;
  const st = db.stats?.[fixtureKey(f)];
  return !!(st?.oficial || st?.final || st?.espnVivo?.estado === "post");
}
{
  const prev = renderMatchDetail;
  renderMatchDetail = function (ref = currentMatchRef) {
    if (ref && ref !== fpUltimaRef) {
      fpUltimaRef = ref;
      if (matchActiveTab === "markets" && fpTerminado(ref)) matchActiveTab = "final";
    }
    return prev.call(this, ref);
  };
}
