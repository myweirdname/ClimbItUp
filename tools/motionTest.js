// Step 1: the forces of a body in motion (acc in fastStatics.js).   node --no-deprecation tools/motionTest.js     exit code 1 when something is red
//   1. no acceleration = exactly the same answer as standing still, joint by joint
//   2. the contact forces give the accelerations: ΣF = M·(g + a), and their moment is that of the segments
//   3. the whole body sped up evenly by a = the same pose with another weight (straight down: every force and moment × (1 + a/g), without tendons)
import { readReference } from './strengthTest.js';
const ref = await readReference(), { solveForces } = await import('../src/body/fastStatics.js'), M = await import('../src/body/mass.js'), { makeProblem, strengthFor } = await import('../src/stanceCost.js'), { BODIES } = await import('../src/bodies.js'), { massPose } = await import('../src/stancePose.js');
const red = [], say = (ok, t) => { console.log(ok ? 'ok   ' : 'RED  ', t); if (!ok) red.push(t); }, G = 9.81, far = (a, b) => { let d = 0; for (const j in a) for (const x in a[j]) d = Math.max(d, Math.abs(a[j][x] - b[j][x])); return d; };
let d1 = 0, d2 = 0, d3 = 0, n = 0; for (const q of ref.list) {
  const S = q.S, body = BODIES[S.body.key], pb = makeProblem(S, 'rest', { passive: 'measured' }), v = q.v, e = pb.eval(v, { open: true }); if (!e.forces?.ok) continue; n++;
  const mp = massPose(e.P), seg = M.segmentsOf(body, mp), zero = seg.segs.map(() => [0, 0, 0]), z = pb.eval(v, { open: true, acc: zero }); d1 = Math.max(d1, far(e.forces.tau, z.forces.tau));
  const some = seg.segs.map((_, i) => [Math.sin(i), Math.cos(2 * i), Math.sin(3 * i + 1)].map((x) => 0.6 * x)), a = pb.eval(v, { open: true, acc: some }); if (a.forces?.ok) {
    const F = Object.entries(a.forces.F), sum = [0, 0, 0], mom = [0, 0, 0]; for (const [l, f] of F) { const m = M.cross(M.sub(pb.situation.limbs[l].p, seg.com), f); for (let i = 0; i < 3; i++) { sum[i] += f[i]; mom[i] += m[i]; } }
    seg.segs.forEach((s, i) => { const w = [some[i][0] * s.m, (some[i][1] + G) * s.m, some[i][2] * s.m], m = M.cross(M.sub(s.com, seg.com), w); for (let k = 0; k < 3; k++) { sum[k] -= w[k]; mom[k] -= m[k]; } }); d2 = Math.max(d2, ...sum.map(Math.abs), ...mom.map(Math.abs)); }
  const C = Object.entries(pb.situation.limbs).map(([l, c]) => ({ limb: l, p: c.p, n: l[1] === 'h' ? c.up : c.up, t1: c.side, mu: 1, fmax: 1e5, fref: 500 })), st = strengthFor(body), s0 = solveForces(body, mp, C, { strength: st, elastic: false, acc: zero }), s1 = solveForces(body, mp, C, { strength: st, acc: seg.segs.map(() => [0, 2, 0]) });
  if (s0.ok && s1.ok) for (const j in s0.tau) for (const x in s0.tau[j]) d3 = Math.max(d3, Math.abs(s1.tau[j][x] - s0.tau[j][x] * (1 + 2 / G)));
}
say(n > 10 && d1 < 1e-3, `no acceleration: the same moments (${n} stances, largest difference ${d1.toExponential(1)} N·m)`); say(d2 < 1e-6, `forces and moments of the contacts = those of the accelerating segments (${d2.toExponential(1)})`); say(d3 < 0.05, `an even push upwards = more weight (${d3.toExponential(1)} N·m)`);
process.exitCode = red.length ? 1 : 0;
