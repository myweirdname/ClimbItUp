// Step 1, part 1: tests of fastStatics.js against statics.js (the reference), against the research prototype (passive moments and
// strength curves), left/right symmetry, speed, two passive models side by side, and the imposed climbing poses of staticsTest.js
// with and without passive moments / curves (information only, nothing is tuned).
//
//   Node:     node --import <loader with a stub for 'three' that has Vector3 and Quaternion> tools/fastStaticsTest.js
//             (passive.js imports anatomy.js)
//   Browser:  T = await import('/tools/fastStaticsTest.js'); T.report(await T.run())
// The checks that need joint angles use the research prototype (not in the repository, Node only): its folder in
// the environment variable CLIMB_PROTO; without it they are skipped.
import * as T from './staticsTest.js';
import { statics } from '../src/body/statics.js';
import { solveForces, shoulderAxes } from '../src/body/fastStatics.js';
import { passiveMoments, silderLeg } from '../src/body/passive.js';
import { segmentsOf } from '../src/body/mass.js';
import { MU, G } from '../src/body/strength.js';
import { bounds } from '../src/anatomy.js';

const D = Math.PI / 180;
const OLD_SHOULDER = { shoulder: 'ball' }; // statics.js and the prototype have the first choice of shoulder axes: compared with the same axes (what is different: shoulderTest)
const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const rng = (seed) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-9, Math.abs(b));
const loadProto = async () => {
  try { return await import((await import('node:url')).pathToFileURL(process.env.CLIMB_PROTO + '/lib.mjs').href); } catch { return null; }
};

// ---- 1. random poses of staticsTest's builder: same answer as statics() ------------------------------------------------------
export function againstStatics(sk, n = 300, { apart = false } = {}) { // apart: what a hand can hold and what its effort is measured against are two different numbers
  const R = rng(11), R2 = rng(5), u = (a, b) => a + (b - a) * R();
  const out = { poses: 0, feasible: 0, disagree: 0, referenceWrong: 0, maxCost: 0, maxForce: 0, maxElastic: 0 };
  while (out.poses < n) {
    const pn = T.panel(u(-10, 40)), h = u(1.2, 1.9), w = u(0.15, 0.45);
    const holds = { lh: [-w - u(0, 0.1), h + u(-0.2, 0.2)], rh: [w + u(0, 0.1), h + u(-0.2, 0.2)], lf: [-u(0.1, 0.4), u(-0.1, 0.4)], rf: [u(0.1, 0.4), u(-0.1, 0.4)] };
    const prm = { X: [u(-0.15, 0.15), u(0.55, 1.05), u(0.15, 0.6)], pitch: u(-20, 20) * D, yaw: u(-30, 30) * D, roll: u(-10, 10) * D, spine: u(-10, 25) * D,
      arm: { lh: u(-20, 80) * D, rh: u(-20, 80) * D }, leg: { lf: u(-0.3, 1.5), rf: u(-0.3, 1.5) } };
    const P = T.buildPose(sk, pn, holds, prm);
    if (P.miss > 1e-9) continue;
    out.poses++;
    const drop = R() < 0.3 ? LIMBS[Math.floor(R() * 4)] : null;
    const contacts = T.contactsOf(sk, pn, P, LIMBS.filter((l) => l !== drop), { fmaxBW: u(0.4, 1.2) });
    if (R() < 0.5) { // hand holds with their own direction (tilted towards the wall)
      const t = u(5, 45) * D;
      for (const c of contacts) if (c.limb[1] === 'h') c.n = pn.U.map((v, i) => v * Math.cos(t) - pn.N[i] * Math.sin(t));
    }
    if (apart) for (const c of contacts) if (c.limb[1] === 'h') c.fref = c.fmax * (0.5 + R2());
    const a = statics(sk.body, P, contacts), b = solveForces(sk.body, P, contacts, OLD_SHOULDER), el = solveForces(sk.body, P, contacts, { ...OLD_SHOULDER, elastic: true, light: true });
    // statics() sometimes answers "ok" with forces that do not carry the weight: that is no equilibrium, whatever fast says
    if (a.ok && unbalanced(a, contacts) > 1e-6) { out.referenceWrong++; if (b.ok) out.disagree++; continue; }
    if (a.ok !== b.ok) { out.disagree++; continue; }
    if (!a.ok) continue;
    out.feasible++;
    out.maxCost = Math.max(out.maxCost, rel(b.effort, a.effort)); out.maxElastic = Math.max(out.maxElastic, rel(el.effort, b.effort), rel(el.u.reduce((q, x) => q + x * x, 0), b.effort));
    for (const l in a.f) out.maxForce = Math.max(out.maxForce, Math.hypot(...a.f[l].map((v, i) => v - b.F[l][i])) / a.W);
  }
  return out;
}

// how far contact forces are from equilibrium (in body weights, and body weights × m)
function unbalanced(res, contacts) {
  const sf = [0, -1, 0], sm = [0, 0, 0];
  for (const c of contacts) {
    const f = res.f[c.limb].map((v) => v / res.W), r = c.p.map((v, i) => v - res.com[i]);
    for (let i = 0; i < 3; i++) sf[i] += f[i];
    for (let i = 0; i < 3; i++) sm[i] += r[(i + 1) % 3] * f[(i + 2) % 3] - r[(i + 2) % 3] * f[(i + 1) % 3];
  }
  return Math.max(...sf.map(Math.abs), ...sm.map(Math.abs));
}

// ---- poses with joint angles from the prototype ------------------------------------------------------------------------------
function protoContacts(sk, pb, P) {
  const pn = pb.pn, W = segmentsOf(sk.body, P).M * G, t = (pb.tilt || 0) * D;
  const nh = pn.U.map((v, i) => v * Math.cos(t) - pn.N[i] * Math.sin(t));
  return pb.limbs.map((l) => (l[1] === 'h'
    ? { limb: l, p: P.grip[l], n: nh, t1: pn.X, mu: MU.hand, fmax: pb.fmax * W }
    : { limb: l, p: P.toe[l], n: pn.U, t1: pn.X, mu: MU.foot }));
}
// n poses with equilibrium (with passive moments and curves), from the prototype's random starts (fixed seed)
export function protoPoses(L, n = 50) {
  const R = L.rng(5), walls = [[0, 1.4], [0, 1.7], [-10, 1.5], [20, 1.4], [40, 1.35]], out = [];
  for (let k = 0; out.length < n && k < 20000; k++) {
    const [a, h] = walls[k % walls.length];
    const pb = L.problem(a, { hx: 0.25, h, fx: 0.2 }, { tilt: k % 2 ? 20 : 0, fmax: 1.2 });
    pb.curve = true;
    const P = L.pose(pb, L.start(pb, R));
    if (P.miss > 0 || L.violation(pb, P) > 1.2) continue; // (violation in m + degrees / 100: poses within the limits are too rare)
    const pas = L.passiveOf(P, pb), ref = L.fast(pb, P, pas.c);
    if (ref.ok) out.push({ pb, P, pas, ref });
  }
  return out;
}

// ---- 2. same cost as the prototype --------------------------------------------------------------------------------------------
export function againstProto(sk, L, poses) {
  const out = { poses: poses.length, disagree: 0, over: 0, lower: 0, maxCost: 0, maxDiscomfort: 0, maxPassive: 0, maxTrunk: 0, unmatched: [] };
  for (const { pb, P, pas, ref } of poses) {
    const r = solveForces(sk.body, P, protoContacts(sk, pb, P), { passive: true, curves: true, ...OLD_SHOULDER });
    if (!r.ok) { out.disagree++; continue; }
    const d = rel(r.effort, ref.effort);
    out.maxCost = Math.max(out.maxCost, d);
    if (d > 1e-6) { out.over++; if (r.effort < ref.effort) out.lower++; }
    out.maxDiscomfort = Math.max(out.maxDiscomfort, Math.abs(r.discomfort - pas.extra));
    const mine = passiveMoments(sk.body, P).moments;
    // joint by joint; the trunk apart (measured stiffness here, not in the prototype). A joint that only one of the two has is named: it has no difference in N·m
    const name = (joint, axis) => `${joint}.${axis}`, theirs = new Map(pas.c.map(([joint, axis, m]) => [name(joint, axis), m])), ours = new Map(mine.map((q) => [name(q.joint, q.axis), q.m]));
    for (const k of new Set([...theirs.keys(), ...ours.keys()])) {
      if (k.startsWith('trunk.')) out.maxTrunk = Math.max(out.maxTrunk, Math.abs((ours.get(k) ?? 0) - (theirs.get(k) ?? 0)));
      else if (!theirs.has(k) || !ours.has(k)) { if (!out.unmatched.includes(k)) out.unmatched.push(k); } else out.maxPassive = Math.max(out.maxPassive, Math.abs(ours.get(k) - theirs.get(k)));
    }
  }
  return out;
}

// ---- 3. mirrored pose -------------------------------------------------------------------------------------------------------
export function mirrorPose(P) {
  const pt = (p) => [-p[0], p[1], p[2]], ax = (p) => [p[0], -p[1], -p[2]]; // axes (right, hinge) also change their sense
  const frame = (F) => ({ r: ax(F.r), u: pt(F.u), f: pt(F.f) });
  const swap = (o, f = pt) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [(k[0] === 'l' ? 'r' : 'l') + k.slice(1), f(v)]));
  const Q = { pelvis: frame(P.pelvis), chest: frame(P.chest), lumbar: pt(P.lumbar), supr: pt(P.supr), head: pt(P.head),
    elAxis: swap(P.elAxis, ax), knAxis: swap(P.knAxis, ax) };
  for (const k of ['sh', 'el', 'wr', 'grip', 'hip', 'kn', 'an', 'toe']) Q[k] = swap(P[k]);
  if (P.ang) {
    const { spine, ...limbs } = P.ang;
    Q.ang = swap(limbs, (v) => v);
    Q.ang.spine = { flex: spine.flex, lat: -spine.lat, rot: -spine.rot };
  }
  return Q;
}
export function mirrored(sk, poses) {
  let max = 0, disagree = 0;
  for (const { pb, P } of poses) {
    const C = protoContacts(sk, pb, P);
    const M = C.map((c) => ({ ...c, limb: (c.limb[0] === 'l' ? 'r' : 'l') + c.limb[1], p: [-c.p[0], c.p[1], c.p[2]], n: [-c.n[0], c.n[1], c.n[2]] }));
    const opt = { passive: true, curves: true };
    const a = solveForces(sk.body, P, C, opt), b = solveForces(sk.body, mirrorPose(P), M, opt);
    if (a.ok !== b.ok) disagree++;
    else if (a.ok) max = Math.max(max, rel(b.effort + b.discomfort, a.effort + a.discomfort));
  }
  return { poses: poses.length, disagree, maxCost: max };
}

// ---- 3b. axes of the shoulder: in the two planes of the measurement (arm forwards, arm sideways) the measured axes at every height; and nothing jumps when the arm points
// straight up. The cost of one moment for arm directions on a small circle round "up" (radius `off` degrees) must be the same all round: spread = (max − min) / min
export function shoulderTest() {
  const F = { r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1] }, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], out = { plane: 0, spread: 0, unblended: 0, step: 0 }, S = [70, 56, 60, 64], R = rng(3), Sm = S.reduce((a, b) => a + b) / 4;
  for (const side of [-1, 1]) {
    for (let e = 0; e <= 175; e += 5) {
      const s = Math.sin(e * D), c = -Math.cos(e * D);
      out.plane = Math.max(out.plane, 1 - Math.abs(dot(shoulderAxes(F, [0, c, s], side)[0][0], F.r)), 1 - Math.abs(dot(shoulderAxes(F, [side * s, c, 0], side)[0][1], F.f)));
    }
    const cost = (h, m, blend = true) => { const [ax, own] = shoulderAxes(F, h, side), k = blend ? own : 1; return [0, 1].reduce((sum, i) => { const x = dot(m, ax[i]), q = x > 0 ? S[2 * i] : S[2 * i + 1]; return sum + (x / (Sm + (q - Sm) * k)) ** 2; }, 0); };
    for (let k = 0; k < 40; k++) {
      const m = [R() - 0.5, 0, R() - 0.5], at = (off, a) => [Math.sin(off) * Math.cos(a), Math.cos(off), Math.sin(off) * Math.sin(a)];
      for (const [key, blend] of [['spread', true], ['unblended', false]]) { const all = Array.from({ length: 36 }, (_, i) => cost(at(0.05 * D, i * 10 * D), m, blend)); out[key] = Math.max(out[key], (Math.max(...all) - Math.min(...all)) / Math.min(...all)); }
      for (let e = 0; e < 40; e += 0.25) { const a = k * 9 * D, x = cost(at((e + 0.1) * D, a), m), y = cost(at((e + 0.11) * D, a), m); out.step = Math.max(out.step, Math.abs(x / y - 1)); } // a step of 0.01°
    }
  }
  return out;
}

// ---- 4. speed (warm, one core) ------------------------------------------------------------------------------------------------
export function speed(sk, poses, rounds = 100) {
  const jobs = poses.map(({ pb, P }) => [P, protoContacts(sk, pb, P)]);
  const time = (fn) => {
    for (let k = 0; k < 20; k++) for (const [P, C] of jobs) fn(P, C);
    const t0 = performance.now();
    for (let k = 0; k < rounds; k++) for (const [P, C] of jobs) fn(P, C);
    return (performance.now() - t0) / (rounds * jobs.length);
  };
  return { plain: time((P, C) => solveForces(sk.body, P, C)), full: time((P, C) => solveForces(sk.body, P, C, { passive: true, curves: true })),
 };
}

// ---- 5. passive moments: Silder 2007 next to Anderson 2007 (information) ------------------------------------------------------
// Anderson table 3, women 18–25: T = B1·e^(k1·θ) + B2·e^(k2·θ), N·m, θ in rad, + = flexion /
// dorsiflexion; here with the signs of silderLeg: hip and knee + = flexion, ankle + = plantar flexion.
const ANDERSON = { hip: [1.753, -6.358, -0.239, 3.872], knee: [0, 0, 8.033, -5.25], ankle: [-5.218e-3, -4.875, 0.470, 6.425] };
const RANGES = { // measured range in degrees: Silder table 2, Anderson §3
  silder: { hip: [-15, 100], knee: [0, 135], ankle: [-20, 20] }, anderson: { hip: [-29, 74], knee: [0, 103], ankle: [-34, 29] },
};
const anderson = (j, deg) => { const [b1, k1, b2, k2] = ANDERSON[j], t = deg * D; return b1 * Math.exp(k1 * t) + b2 * Math.exp(k2 * t); };
export function passiveTables() {
  const mark = (who, j, x, v) => `${v.toFixed(1)}${x < RANGES[who][j][0] || x > RANGES[who][j][1] ? '*' : ''}`;
  const table = (title, j, from, to, columns) => {
    const lines = [`${title}  [N·m; * = outside the measured range]`, ['angle', 'Anderson', ...columns.map((c) => c[0])].join('\t')];
    for (let x = from; x <= to; x += 10) lines.push([x, mark('anderson', j, x, anderson(j, x)), ...columns.map(([, f]) => mark('silder', j, x, f(x)))].join('\t'));
    return lines.join('\n');
  };
  return [
    table('hip (angle = flexion; + = flexor moment)', 'hip', -20, 140, [['Silder knee 0', (x) => silderLeg(x, 0, 0).hip], ['Silder knee 90', (x) => silderLeg(x, 90, 0).hip]]),
    table('knee (angle = flexion; + = flexor moment)', 'knee', 0, 150, [['Silder hip 0', (x) => silderLeg(0, x, 0).knee], ['Silder hip 70', (x) => silderLeg(70, x, 0).knee]]),
    table('ankle (angle = dorsiflexion; + = plantar moment)', 'ankle', -60, 40, [['Silder knee 0', (x) => silderLeg(45, 0, x).ankle], ['Silder knee 90', (x) => silderLeg(45, 90, x).ankle]]),
  ].join('\n\n');
}

// ---- 6. the imposed poses of staticsTest.js with / without passive moments and curves (information) ---------------------------
function anglesOf(L, pn, P) {
  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
  const perp = (v, a) => unit(sub(v, a.map((x) => x * dot(v, a))));
  const ang = { spine: L.trunkAngles(P.pelvis, P.chest) };
  for (const n of ['lh', 'rh']) {
    if (Math.abs(P.wr[n][0] - P.sh[n][0]) + Math.abs(P.wr[n][2] - P.sh[n][2]) < 1e-9) continue; // hanging free arm: no angles
    const h = unit(sub(P.el[n], P.sh[n])), a = unit(sub(P.wr[n], P.el[n])), e = unit(sub(P.wr[n], P.sh[n])), q = perp(h, e);
    const side = n === 'rh' ? 1 : -1;
    ang[n] = L.armAngles(n, P.chest, h, a, perp(q.map((v) => -v), h), pn.at(0, 0.970143, -0.242536), pn.at(-side, 0, 0));
  }
  for (const n of ['lf', 'rf']) {
    const d = unit(sub(P.kn[n], P.hip[n])), sd = unit(sub(P.an[n], P.kn[n])), e = unit(sub(P.an[n], P.hip[n])), q = perp(d, e);
    ang[n] = L.legAngles(n, P.pelvis, d, sd, perp(q, d), sub(P.toe[n], P.an[n]));
  }
  return ang;
}
// the angles computed here from joint positions must be those the prototype computes while building the pose
export function angleCheck(L, poses) {
  let max = 0;
  for (const { pb, P } of poses) {
    const mine = anglesOf(L, pb.pn, P);
    for (const n in P.ang) for (const k in P.ang[n]) if (k !== 'elev' && Number.isFinite(mine[n]?.[k])) max = Math.max(max, Math.abs(((mine[n][k] - P.ang[n][k] + 540) % 360) - 180));
  }
  return max;
}
// joints of a pose beyond the extreme limit of anatomy.js (degrees beyond), worst side only
function beyond(ang) {
  const out = {};
  for (const n in ang) {
    const b = bounds(n === 'spine' ? 'spine' : n[1] === 'h' ? 'arm' : 'leg', ang[n]);
    for (const q of Object.values(b)) {
      if (!Number.isFinite(q.x)) continue;
      for (const [x, lim] of [[q.x, q.hi], [-q.x, q.lo]]) if (lim && x > lim[1][1] + 0.5) out[lim[0]] = Math.max(out[lim[0]] || 0, Math.round(x - lim[1][1]));
    }
  }
  return Object.entries(out).map(([k, v]) => `${k} +${v}°`).join(', ') || 'none';
}

// 'sagittal' = Silder only (the passive curves with a source), 'passive' = Silder and the [assumption] curves
const VARIANTS = [['none', {}], ['curves', { curves: true }], ['sagittal', { passive: { assumed: 0 } }], ['passive', { passive: true }],
  ['curves+sagittal', { curves: true, passive: { assumed: 0 } }], ['both', { curves: true, passive: true }]];
export function climbers(sk, L) {
  const solve = (r, limbs) => {
    const P = { ...r.P, ang: anglesOf(L, r.pn, r.P) }, C = T.contactsOf(sk, r.pn, P, limbs);
    const out = Object.fromEntries(VARIANTS.map(([name, opt]) => {
      const q = solveForces(sk.body, P, C, opt);
      return [name, q.ok ? { hands: 100 * q.share.hands, feet: 100 * q.share.feet } : null];
    }));
    out.beyond = beyond(P.ang);
    return out;
  };
  const rows = [];
  for (const [a, name, key, lo, hi] of [[0, 'Noé vertical: feet 45–69 %', 'feet', 45, 69], [10, 'Noé 10°: hands 53–71 %', 'hands', 53, 71]]) {
    const v = solve(T.noeImposed(sk, a), LIMBS);
    rows.push({ name, beyond: v.beyond, values: Object.fromEntries(VARIANTS.map(([k]) => [k, v[k] && +v[k][key].toFixed(1)])),
      ok: Object.fromEntries(VARIANTS.map(([k]) => [k, !!v[k] && v[k][key] >= lo && v[k][key] <= hi])) });
  }
  for (const hy of [1.44, 1.62]) for (const a of [-5, 0, 5]) {
    const up = solve(T.bonelli(sk, a, 'UP', { handY: hy }), ['rh', 'lf', 'rf']);
    const down = solve(T.bonelli(sk, a, 'DOWN', { handY: hy }), ['rh', 'lf', 'rf']);
    rows.push({ name: `Bonelli ${hy} m ${a}°: hand DOWN > UP`, beyond: `DOWN: ${down.beyond} | UP: ${up.beyond}`,
      values: Object.fromEntries(VARIANTS.map(([k]) => [k, `${down[k]?.hands.toFixed(1)} > ${up[k]?.hands.toFixed(1)}`])),
      ok: Object.fromEntries(VARIANTS.map(([k]) => [k, !!down[k] && !!up[k] && down[k].hands > up[k].hands])) });
  }
  return rows;
}

export async function run({ climb = true } = {}) {
  const sk = T.skeleton();
  const { byHand } = await import('./strengthTest.js');
  const out = { hand: byHand(), statics: againstStatics(sk), apart: againstStatics(sk, 300, { apart: true }), shoulder: shoulderTest(), tables: passiveTables() };
  const L = await loadProto();
  if (L) {
    const poses = protoPoses(L);
    out.proto = againstProto(sk, L, poses);
    out.mirror = mirrored(sk, poses);
    out.angles = angleCheck(L, poses);
    out.speed = speed(sk, poses);
    if (climb) out.climbers = climbers(sk, L);
  }
  return out;
}

export function report(r) { // sets r.red (how many) and r.skipped
  const s = r.statics, lines = []; r.red = 0; r.skipped = !r.proto;
  const check = (ok, text) => { if (!ok) r.red++; lines.push(`${ok ? 'ok ' : 'RED'} ${text}`); };
  check(r.hand.ok, `strengths, angle factors, joint moments and neck against numbers worked out by hand (strengthTest.js): ${r.hand.checks} numbers${r.hand.red.map((x) => `\n      ${x}`).join('')}`);
  check(s.disagree === 0 && s.maxCost <= 5e-4, `vs statics(): ${s.poses} poses (${s.feasible} with equilibrium), ${s.disagree} disagreements, ${s.referenceWrong} invalid answers of statics() (forces do not balance), cost ≤ ${(100 * s.maxCost).toExponential(1)} %, forces ≤ ${s.maxForce.toExponential(1)} BW`);
  const w = r.apart;
  check(w.disagree === 0 && w.maxCost <= 5e-4 && s.maxElastic <= 5e-4 && w.maxElastic <= 5e-4, `cap and measure of a hand two numbers: slow = fast in ${w.feasible} poses (cost rel. diff ≤ ${w.maxCost.toExponential(1)}), the version with slopes = fast (≤ ${Math.max(s.maxElastic, w.maxElastic).toExponential(1)}), ${w.disagree} disagreements`);
  const h = r.shoulder;
  check(h.plane < 1e-9 && h.spread < 0.005 && h.step < 0.005, `shoulder axes: measured planes off by ${h.plane.toExponential(1)}; arm straight up: cost differs ${(100 * h.spread).toFixed(2)} % round the top (${(100 * h.unblended).toFixed(0)} % without the transition), at most ${(100 * h.step).toFixed(2)} % per 0.01°`);
  if (!r.proto) lines.push('SKIPPED: prototype not found (prototype, mirror, speed, climbing poses)');
  else {
    const p = r.proto, m = r.mirror;
    // the prototype has the old trunk and elbow (before step1-5.1), so only who can stand at all is compared; the numbers are information
    check(p.maxPassive < 1e-6 && !p.unmatched.length, `passive moments of arms and legs = prototype's (≤ ${p.maxPassive.toExponential(1)} N·m)${p.unmatched.length ? `, only in one of the two: ${p.unmatched.join(', ')}` : ''}; the trunk, measured since step1-5.1, differs up to ${p.maxTrunk.toFixed(1)} N·m on purpose`);
    check(p.disagree === 0, `[numbers differ by trunk and elbow on purpose] vs prototype (passive + curves): ${p.poses} poses, ${p.disagree} disagreements, cost rel. diff ≤ ${p.maxCost.toExponential(1)} (${p.over} over 1e-6, ${p.lower} of them lower here), passive moment (without the trunk) diff ≤ ${p.maxPassive.toExponential(1)} N·m, discomfort diff ≤ ${p.maxDiscomfort.toExponential(1)}`);
    check(m.disagree === 0 && m.maxCost <= 1e-6, `mirrored: ${m.poses} poses, ${m.disagree} disagreements, cost rel. diff ≤ ${m.maxCost.toExponential(1)}`);
    check(r.speed.plain <= 0.15 && r.speed.full <= 0.15, `speed (warm): ${r.speed.plain.toFixed(3)} ms plain, ${r.speed.full.toFixed(3)} ms with passive + curves`);
  }
  if (r.climbers) {
    check(r.angles < 1e-6, `joint angles computed for the climbing poses = prototype's (≤ ${r.angles.toExponential(1)}°)`);
    lines.push('', ['Climbing poses (information)', ...VARIANTS.map(([k]) => k)].join('\t'));
    for (const c of r.climbers) lines.push([c.name, ...VARIANTS.map(([k]) => `${c.values[k]}${c.ok[k] ? '' : ' OUT'}`)].join('\t'));
    lines.push('', 'Joints beyond the extreme limit in these poses:', ...r.climbers.map((c) => `  ${c.name} — ${c.beyond}`));
  }
  return lines.join('\n');
}

// Node: run directly
if (typeof window === 'undefined' && typeof process !== 'undefined' && process.argv[1]?.endsWith('fastStaticsTest.js')) {
  const r = await run();
  console.log(report(r));
  if (process.argv.includes('--tables')) console.log('\n' + r.tables);
  process.exitCode = r.red ? 1 : r.skipped ? 2 : 0; // 2 = nothing red, but the prototype was not there, so half was not checked
}
