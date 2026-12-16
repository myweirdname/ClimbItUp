// Step 5 – summary of two saved audits (tools/poseAudit.js runAudit) side by side, per character:
//   const KR = await import('/tools/keysReport.js'); KR.table('key-off', 'key')
// Numbers rest/move % frames (like the pose audit), jumps, flips/turn-backs and turning speeds per move.
export function row(tag, characterName) {
  const all = JSON.parse(localStorage.getItem('audits') || '{}'), a = all[tag + ':' + characterName];
  if (!a) return null;
  const rz = (k) => `${a.rest[k]}/${a.move[k]}`, b = a.movement || {}, s = a.stanceStats;
  return {
    impossible: rz('impossible'), severityLimit: `${a.severity.rest.extremeLimit.total}/${a.severity.move.extremeLimit.total}`,
    severityNorm: `${a.severity.rest.norm.total}/${a.severity.move.norm.total}`,
    throughWall: rz('throughWall'), kneeInWall: rz('kneeInWall'), throughHold: rz('throughHold'), armThroughTorso: rz('armThroughTorso'),
    kneeInwardBad: rz('kneeInwardBad'), popping: rz('popping'),
    jumps: b.jumps != null ? `${b.jumps} (max ${b.jumpMax}°)` : '-',
    movesFlip: b.movesWithFlip, movesBack: b.movesWithTurnBack, moveList: b.moveList,
    kneeMaxSpeed: b.kneeMax, elbowMaxSpeed: b.elbowMax, pelvisMaxSpeed: b.pelvisMax,
    stancesImpossible: `${s.withoutHigh.impossible}/${s.withoutHigh.nTotal} + ${s.withHigh.impossible}/${s.withHigh.nTotal}`,
    pelvisTurnedIn: `${s.pelvis.turnedPct}%${s.pelvis.atLimitPct != null ? ` (+${s.pelvis.atLimitPct}% at 15°, >30°: ${s.pelvis.turned30Pct}%, avg ${s.pelvis.avgTurn}°)` : ''}`, hipWallDist: `${a.hipWallCm.p10}/${a.hipWallCm.median}/${a.hipWallCm.p90}`,
    golden: a.golden,
  };
}
export function table(tagA, tagB, characterList = ['Megan.glb', 'Sophie.glb', 'Ninja.glb', 'XBot.glb', 'ErikaArcher.glb']) {
  const out = {};
  for (const p of characterList) {
    const A = row(tagA, p), B = row(tagB, p);
    if (!A || !B) { out[p] = 'measurement missing'; continue; }
    out[p] = Object.fromEntries(Object.keys(B).map((k) => [k, `${A[k]} → ${B[k]}`]));
  }
  return out;
}
