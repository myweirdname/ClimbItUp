// Step 1: feet that stay as they were put down (src/footStance.js) and a knee that keeps the speed limit in what is DRAWN (fineFrames in src/movePath.js), on the saved moves of vert-1.
//   node --no-deprecation tools/footKneeTest.js        exit code 1 when something is red
//   1. turnOf reads the same turn from a pose as the numbers of the path say, on both feet
//   2. a stance is refused for a turned foot exactly when the turn is more than `play`; without `stand` nothing changes (cost and limits the same)
//   3. with the poses of fineFrames no elbow or knee is drawn faster than RATE.limb (looked at every LOOK_TIME, half a frame of the screen; 5 % for the straight lines between poses), and the poses themselves stay on the same path
import fs from 'node:fs';
const { readReference } = await import('./strengthTest.js'), ref = await readReference(), MP = await import('../src/movePath.js'), FS = await import('../src/footStance.js'), { makeProblem } = await import('../src/stanceCost.js');
const D = Math.PI / 180, set = JSON.parse(fs.readFileSync(new URL('../src/hall/moves/vert-1.measured.json', import.meta.url), 'utf8')), p = ref.D.problems['vert-1'], base = ref.list.find((q) => q.name.startsWith('vert-1 ')).S, at = new Map(); for (const s of p.stances) for (const n in s.limbs) at.set(`${n} ${s.on[n]}`, s.limbs[n]);
const sit = (on, next) => ({ ...base, limbs: Object.fromEntries(Object.entries(on).map(([n, h]) => [n, at.get(`${n} ${h}`)])), next }), red = [], say = (ok, text) => { console.log(ok ? 'ok   ' : 'RED  ', text); if (!ok) red.push(text); };
let off = 0, wrong = 0, same = 0; for (const r of set.rests) {
  const S = sit(r.on, null), pb = makeProblem(S, 'rest', { passive: 'measured' }), e = pb.eval(r.v);
  for (const [n, i] of [['lf', 13], ['rf', 14]]) {
    const d = FS.turnOf(e.P, n, S.limbs[n]) - r.v[i]; off = Math.max(off, Math.abs(Math.sin(d / 2)) * 2 / D);
    for (const [turn, play, no] of [[19, 20, false], [21, 20, true], [-19, 20, false], [-21, 20, true], [359, 20, false]]) { const q = makeProblem({ ...S, stand: { [n]: { at: r.v[i] + turn * D, play: play * D } } }, 'rest', { passive: 'measured' }).eval(r.v, { open: true }), x = q.limits.get(`${n} foot turned`); if ((x > 0) !== no) wrong++; if (q.cost !== e.cost) same++; }
  }
}
say(off < 1e-6, `the turn read from the pose = the number of the path (largest difference ${off.toExponential(1)}°)`); say(!wrong, `a foot turned further than its play is refused, others are not (${wrong} wrong)`); say(!same, `the cost of a stance does not depend on it (${same} different)`);
for (const [k, m] of set.moves.entries()) {
  const goal = at.get(`${m.limb} ${m.to}`), b = sit(set.rests[k].on, { n: m.limb, at: goal.wrist || goal.p }), a = { ...sit(set.rests[k + 1].on, null), next: b.next }, move = MP.makeMove({ limb: m.limb, before: b, after: a }, { passive: 'measured' }), path = { C: m.C, spans: m.spans };
  const fastest = (E) => { let v = 0; const dt = MP.LOOK_TIME; let last = null; for (let t = 0; t < E.at(-1).t; t += dt) { const { P } = MP.poseAt(move, E, t), now = MP.LIMBS.map((n) => MP.flexOf(P, n)); if (last) now.forEach((x, i) => { v = Math.max(v, Math.abs(x - last[i]) / dt); }); last = now; } return v; };
  const before = fastest(MP.clock(move, MP.frames(path, 60))), more = MP.fineFrames(move, path, 60), list = MP.frames({ ...path, more }, 60), after = fastest(MP.clock(move, list));
  say(after <= 1.05 * MP.RATE.limb && list.length === MP.frames(path, 60).length + more.at.length, `move ${k + 1}: fastest elbow or knee ${before.toFixed(0)} → ${after.toFixed(0)}°/s (limit ${MP.RATE.limb}), ${more.at.length} poses added`);
}
process.exitCode = red.length ? 1 : 0;
