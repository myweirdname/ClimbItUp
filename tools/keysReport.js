// Stap 5 – samenvatting van twee bewaarde audits (tools/poseAudit.js runAudit) naast elkaar, per personage:
//   const KR = await import('/tools/keysReport.js'); KR.table('sleutel-uit', 'sleutel')
// Cijfers rust/zet % beelden (zoals de meetlat), sprongen, omklappen/terugdraaien en draaisnelheden per zet.
export function row(tag, personage) {
  const all = JSON.parse(localStorage.getItem('audits') || '{}'), a = all[tag + ':' + personage];
  if (!a) return null;
  const rz = (k) => `${a.rust[k]}/${a.zet[k]}`, b = a.bewegen || {}, s = a.standen;
  return {
    onmogelijk: rz('onmogelijk'), ernstUiterst: `${a.ernst.rust.uiterst.totaal}/${a.ernst.zet.uiterst.totaal}`,
    ernstNorm: `${a.ernst.rust.norm.totaal}/${a.ernst.zet.norm.totaal}`,
    doorWand: rz('doorWand'), knieInWand: rz('knieInWand'), doorGreep: rz('doorGreep'), armDoorRomp: rz('armDoorRomp'),
    knieNaarBinnenFout: rz('knieNaarBinnenFout'), verspringen: rz('verspringen'),
    sprongen: b.sprongen != null ? `${b.sprongen} (max ${b.sprongMax}°)` : '-',
    zettenOmklap: b.zettenMetOmklap, zettenTerug: b.zettenMetTerugdraaien, zetten: b.zetten,
    knieMaxSnelheid: b.knieMax, elleboogMaxSnelheid: b.elleboogMax, bekkenMaxSnelheid: b.bekkenMax,
    standenOnmogelijk: `${s.zonderHoog.onmogelijk}/${s.zonderHoog.aantal} + ${s.metHoog.onmogelijk}/${s.metHoog.aantal}`,
    bekkenIngedraaid: `${s.bekken.gedraaidPct}%${s.bekken.opGrensPct != null ? ` (+${s.bekken.opGrensPct}% op 15°, >30°: ${s.bekken.gedraaid30Pct}%, gem ${s.bekken.gemDraaiing}°)` : ''}`, heupWand: `${a.heupWandCm.p10}/${a.heupWandCm.mediaan}/${a.heupWandCm.p90}`,
    gouden: a.gouden,
  };
}
export function table(tagA, tagB, personages = ['Megan.glb', 'Sophie.glb', 'Ninja.glb', 'XBot.glb', 'ErikaArcher.glb']) {
  const out = {};
  for (const p of personages) {
    const A = row(tagA, p), B = row(tagB, p);
    if (!A || !B) { out[p] = 'meting ontbreekt'; continue; }
    out[p] = Object.fromEntries(Object.keys(B).map((k) => [k, `${A[k]} → ${B[k]}`]));
  }
  return out;
}
