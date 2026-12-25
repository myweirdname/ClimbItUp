// Step 1: the forces of a body in motion (acc in fastStatics.js).   node --no-deprecation tools/motionTest.js     exit code 1 when something is red
//   1. no acceleration = exactly the same answer as standing still, joint by joint
//   2. the contact forces give the accelerations: ΣF = M·(g + a), and their moment is that of the segments
//   3. the whole body sped up evenly by a = the same pose with another weight (straight down: every force and moment × (1 + a/g), without tendons)
//   4. on two contacts or one: the body turns about them as a pendulum · 5. a foot that hooks · 6. the turn of the head: a jump is spread out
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
// 4. hanging on two contacts or one: the whole body gives way by a turn about the line through them (or about the point) and by nothing else, and the forces fit the accelerations it then has
let d4 = 0, n4 = 0; for (const q of ref.list) for (const on of [['lh', 'rh'], ['lh', 'rf'], ['lh'], ['rh']]) {
  const S = q.S, body = BODIES[S.body.key]; if (!on.every((l) => S.limbs[l])) continue; const P = makeProblem(S, 'rest', { passive: 'measured' }).eval(q.v, { open: true }).P, mp = massPose(P), seg = M.segmentsOf(body, mp), some = seg.segs.map((_, i) => [Math.sin(i), Math.cos(2 * i), Math.sin(3 * i + 1)]);
  const C = on.map((l) => ({ limb: l, p: S.limbs[l].p, n: [0, 1, 0], t1: [1, 0, 0], mu: 1e3, fmax: 1e5, fref: 500 })), r = solveForces(body, mp, C, { strength: strengthFor(body), acc: some }); if (!r.ok) continue; n4++;
  // what is left of ΣF = Σ m (g + a) must be Σ m (turn × r), with one turn for the forces and for the moment about the first contact
  const p0 = C[0].p, F = Object.values(r.F), left = [0, 0, 0], mom = [0, 0, 0], turned = (w) => { const f = [0, 0, 0], m = [0, 0, 0]; for (const s of seg.segs) { const x = M.sub(s.com, p0), a = M.cross(w, x).map((y) => y * s.m), k = M.cross(x, a); for (let i = 0; i < 3; i++) { f[i] += a[i]; m[i] += k[i]; } } return [...f, ...m]; };
  F.forEach((f, i) => { const m = M.cross(M.sub(C[i].p, p0), f); for (let k = 0; k < 3; k++) { left[k] += f[k]; mom[k] += m[k]; } }); seg.segs.forEach((s, i) => { const w = [some[i][0] * s.m, (some[i][1] + G) * s.m, some[i][2] * s.m], m = M.cross(M.sub(s.com, p0), w); for (let k = 0; k < 3; k++) { left[k] -= w[k]; mom[k] -= m[k]; } });
  const axes = on.length === 2 ? [M.norm(M.sub(C[1].p, p0))] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]], A = axes.map(turned), y = [...left, ...mom], x = axes.map(() => 0); for (let it = 0; it < 3000; it++) axes.forEach((_, j) => { let s = 0, g = 0; for (let k = 0; k < 6; k++) { let e = y[k]; for (let i = 0; i < x.length; i++) if (i !== j) e -= A[i][k] * x[i]; s += e * A[j][k]; g += A[j][k] ** 2; } x[j] = s / g; });
  d4 = Math.max(d4, ...y.map((e, k) => Math.abs(e - A.reduce((s, a, i) => s + a[k] * x[i], 0))));
}
say(n4 > 20 && d4 < 1e-5, `on two contacts or one the body gives way like a pendulum (${n4} cases, ${d4.toExponential(1)})`);
// 5. a foot that hooks (stanceCost.js TOE_FLEX): its bent toes are one more joint. Without acceleration the same as standing still, in motion the forces fit and the moment of the toes is that of the force on them
let d5 = 0, d6 = 0, n5 = 0, most = 0; for (const q of ref.list) {
  const S = q.S, body = BODIES[S.body.key], feet = ['lf', 'rf'].filter((l) => S.limbs[l]); if (!feet.length) continue; const T = { ...S, limbs: Object.fromEntries(Object.entries(S.limbs).map(([l, c]) => [l, c && feet.includes(l) ? { ...c, hook: true } : c])) }, pb = makeProblem(T, 'rest', { passive: 'measured' }), e = pb.eval(q.v, { open: true }); if (!e.forces?.ok) continue;
  const mp = massPose(e.P), seg = M.segmentsOf(body, mp), z = pb.eval(q.v, { open: true, acc: seg.segs.map(() => [0, 0, 0]) }), acc = seg.segs.map((_, i) => [Math.sin(i), Math.cos(2 * i), Math.sin(3 * i + 1)].map((x) => 0.6 * x)), a = pb.eval(q.v, { open: true, acc }); if (!a.forces?.ok || !z.forces?.ok) continue; n5++; d5 = Math.max(d5, far(e.forces.tau, z.forces.tau));
  const sum = [0, 0, 0]; for (const f of Object.values(a.forces.F)) for (let i = 0; i < 3; i++) sum[i] += f[i]; seg.segs.forEach((s, i) => { for (let k = 0; k < 3; k++) sum[k] -= (acc[i][k] + (k === 1 ? G : 0)) * s.m; }); d6 = Math.max(d6, ...sum.map(Math.abs)); for (const l of feet) most = Math.max(most, ...Object.values(a.forces.tau[`${l}.toes`] || {}).map(Math.abs));
}
say(n5 > 5 && d5 < 1e-3 && d6 < 1e-6 && most > 0, `a foot that hooks: the same standing still (${n5} stances, ${d5.toExponential(1)} N·m), the forces fit in motion (${d6.toExponential(1)}), toes up to ${most.toFixed(1)} N·m`);
// 6. headTrack.js: a wanted turn with two jumps → never faster than allowed, both ends kept, and untouched where it was slow enough
{ const { slowTrack } = await import('../src/headTrack.js'), t = Array.from({ length: 401 }, (_, i) => i / 100), x = t.map((q) => 0.1 * q + (q > 1.5 ? 0.8 : 0) - (q > 3 ? 0.5 : 0)), y = slowTrack(t, x, 2);
  let fast = 0; for (let i = 1; i < t.length; i++) fast = Math.max(fast, Math.abs(y[i] - y[i - 1]) / (t[i] - t[i - 1])); const away = t.map((q, i) => (Math.abs(q - 1.5) > 0.45 && Math.abs(q - 3) > 0.3 ? Math.abs(y[i] - x[i]) : 0)), ends = Math.max(Math.abs(y[0] - x[0]), Math.abs(y[400] - x[400]));
  say(fast < 2 + 1e-9 && ends < 1e-12 && Math.max(...away) < 1e-12, `the head turns through a jump: at most ${fast.toFixed(2)} of 2 per second, elsewhere the same (${Math.max(...away).toExponential(0)})`); }
process.exitCode = red.length ? 1 : 0;
