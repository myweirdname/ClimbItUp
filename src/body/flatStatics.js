// Fast static equilibrium of a climbing pose (step 1): the same problem as statics.js – same equilibrium, friction pyramids,
// hand caps, joint axes and cost Σ(τ/τmax)² + Σ_hands(|f|/fref)² – solved over the contact forces only (3 per contact).
// statics.js stays as the reference (tools/fastStaticsTest.js compares the two).
//
// Why it is faster: statics.js carries two unknowns per joint axis through the whole QP. Here the joint moments are written as
// functions of the forces, τ = a·f + b, and the 6 equilibrium equations are removed beforehand (f = f0 + Z·y, Z = null space,
// modified Gram–Schmidt). What is left is at most 6 unknowns for 4 contacts. The cost is convex and piecewise quadratic (each
// axis has its own maximum per direction): solve the quadratic of the current signs with the dual active-set method of Goldfarb
// & Idnani (Math. Programming 27, 1983), with an exact line search, until the signs stay.
// Here: what depends on the contacts alone (geometryOf, once per list of contacts). The rest, for every pose, runs in the kernel (kernel/forces.ts).
//
// Joint axes (kernel/forces.ts). Hip: the axes of the hanging leg carried along by the shortest turn from "down" to the thigh (swing without twist: Baerlocher & Boulic 2001). Smooth everywhere
// except straight up. Shoulder: the same carrying. The strengths were measured in the two planes forwards and sideways (Gonzalez 2002); in those planes these are exactly the measured axes, at any
// height of the arm. Only straight up is singular (every way up gives other axes): there the strengths of the four directions run to their mean over the last 20 degrees, so that it does not matter
// which axes they are [assumption]. They differ little (56–70 N·m).
//
// Options on top of statics.js:
//   passive: muscle moment = needed moment − passive moment (passive.js; true, or { legs, assumed } scale factors)
//   shoulder: 'swing' (default) or 'ball' = the axes of statics.js and the prototype, only to compare with them
//   curves:  strength of legs and elbow depends on the joint angle (strengthCurves.js)
// Both need P.ang (joint angles as anatomy.js) and are off by default.
import * as Same from '../sameMath.js';
import { v3, add, sub, mul, dot, cross, len, norm, segmentsOf } from './mass.js';
import { strengthOf, G } from './strength.js';
import { K, LAYOUT as L, view, at } from '../kernel.js';
import { useContacts, useWay, wayOf, useParts } from '../kernelData.js';

const FOOT_EPS = 1e-6; // as statics.js: only makes the foot forces unique
const MAX_N = 12; // at most 4 contacts = 12 force numbers
const dotn = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += a[k] * b[k]; return s; };
const addTo = (a, s, b) => { for (let k = 0; k < a.length; k++) a[k] += s * b[k]; };

// ---- the rows of the kernel: 23 joint axes, then the bent toes (contact.shoe) ----
const AXES = { trunk: ['flex', 'lat', 'rot'], shoulder: ['flex', 'abd', 'rot'], elbow: ['flex'], hip: ['flex', 'abd', 'rot'], knee: ['flex'], ankle: ['plantar', 'turn'], toes: ['flex'] }, of = (joint, type) => AXES[type].map((axis) => ({ joint, axis }));
export const ROWS = [...of('trunk', 'trunk'), ...['lh', 'rh'].flatMap((n) => ['shoulder', 'elbow'].flatMap((t) => of(`${n}.${t}`, t))), ...['lf', 'rf'].flatMap((n) => ['hip', 'knee', 'ankle'].flatMap((t) => of(`${n}.${t}`, t))), ...['lf', 'rf'].flatMap((n) => of(`${n}.toes`, 'toes'))];
const NJ = ROWS.length - 2;

// Everything that depends only on the contacts (points, normals, friction), not on the pose: a problem asks for thousands of poses with the same list of contacts.
// Equilibrium E·f = e (ΣF = up, ΣM about a fixed point o = moment of the weight) → f = f0 + Z·y with f0 = fu + dx·fx + dz·fz, d = centre of mass − o; E and so Z do not
// depend on the pose. From them the constant part of the cost (H0, g0) and the unit rows c·y ≥ e0 + dx·ex + dz·ez of the friction pyramids and hand caps.
// HOOK. Directions of force of a foot that stands on a hold and can also hook over its level edge (contact.hook.edge): the two friction pyramids about n and about the edge, and every sum of them
// (the smallest cone around both). → its 6 sides v, a force f is allowed when f·v ≥ 0 for all; [] = no side left (only with the widened friction of `relax`).
export function hookCone(n, t1, edge, mu) {
  const c = Math.min(1, dot(n, edge)), w0 = sub(edge, mul(n, c)), s = len(w0), w = s > 1e-9 ? mul(w0, 1 / s) : cross(n, t1); if (Same.atan2(s, c) + 2 * Same.atan(mu) > Math.PI - 0.02) return [];
  const back = sub(mul(w, c), mul(n, s)), ray = (a, b, m) => add(a, mul(b, m)), rays = [ray(n, w, -mu), ray(n, t1, mu), ray(edge, t1, mu), ray(edge, back, mu), ray(edge, t1, -mu), ray(n, t1, -mu)], mid = add(n, edge);
  return rays.map((r, i) => { const v = cross(r, rays[(i + 1) % 6]); return dot(v, mid) < 0 ? mul(v, -1) : v; }).filter((v) => len(v) > 1e-9);
}
// A move asks for the same contacts under many situations (every moment of the way has its own): the last ones are kept, and found again by every number that they depend on.
const KEPT = [], MOST = 16; let nextPlace = 0;
function numbersOf(contacts, fmax, W, relax) {
  const o = [W, relax, fmax ?? NaN, contacts.length]; for (const c of contacts) { const h = c.hook; o.push(CODE[c.limb], ...xyz(c.p), ...xyz(c.n), ...(c.t1 ? xyz(c.t1) : NONE), c.mu, c.fmax ?? NaN, c.fref ?? NaN, ...(h ? h.edge : [NaN]), ...(c.shoe ? [c.shoe.arm, c.shoe.max, c.shoe.bend] : [NaN])); } return o;
}
const CODE = { lh: 1, rh: 2, lf: 3, rf: 4 }, NONE = [NaN, NaN, NaN], xyz = (p) => (p.x === undefined ? p : [p.x, p.y, p.z]), sameNumbers = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false; return true; };
const KNOWN = new WeakMap(); // list of contacts → [geometry] (a list of contacts may not be changed after it was used)
export function geometryOf(contacts, fmax, W, relax) {
  let all = KNOWN.get(contacts); if (!all) KNOWN.set(contacts, all = []);
  for (const q of all) if (q.fmax === fmax && q.W === W && q.relax === relax && q.count === contacts.length) return q;
  const key = numbersOf(contacts, fmax, W, relax), old = KEPT.find((q) => sameNumbers(q.key, key)); if (old) { all.push(old); return old; }
  const C = contacts.map((c) => {
    const n = norm(v3(c.n));
    let a = c.t1 ? sub(v3(c.t1), mul(n, dot(v3(c.t1), n))) : null;
    if (!a || len(a) < 1e-6) a = Math.abs(n[1]) < 0.9 ? cross(n, [0, 1, 0]) : cross(n, [1, 0, 0]);
    a = norm(a);
    const hand = c.limb[1] === 'h';
    return { limb: c.limb, p: v3(c.p).slice(), n, t1: a, t2: cross(n, a), mu: c.mu, hook: c.hook, shoe: c.shoe, hand, fmax: hand ? c.fmax ?? fmax : null, fref: hand ? c.fref ?? c.fmax ?? fmax : null };
  });
  const nf = 3 * C.length, o = [0, 0, 0]; if (nf > MAX_N) throw new Error('fastStatics: more than 4 contacts');
  for (const c of C) for (let k = 0; k < 3; k++) o[k] += c.p[k] / C.length;
  const Q = [], f3 = [new Float64Array(nf), new Float64Array(nf), new Float64Array(nf)], must = []; // must: what has to be 0 in a dependent row (contacts on one line)
  for (let i = 0; i < 6; i++) {
    const a = new Float64Array(nf), b = [i === 1 ? 1 : 0, i === 5 ? 1 : 0, i === 3 ? -1 : 0]; // right-hand side = b[0] + dx·b[1] + dz·b[2]
    for (let q = 0; q < C.length; q++) {
      if (i < 3) a[3 * q + i] = 1;
      else { const e = [0, 0, 0]; e[i - 3] = 1; const v = cross(e, sub(C[q].p, o)); a[3 * q] = v[0]; a[3 * q + 1] = v[1]; a[3 * q + 2] = v[2]; }
    }
    for (const [u, ub] of Q) { const t = dotn(a, u); addTo(a, -t, u); for (let k = 0; k < 3; k++) b[k] -= t * ub[k]; }
    const l = Math.sqrt(dotn(a, a));
    if (l < 1e-7) { must.push(b); continue; }
    for (let k = 0; k < nf; k++) a[k] /= l;
    for (let k = 0; k < 3; k++) { b[k] /= l; addTo(f3[k], b[k], a); }
    Q.push([a, b]);
  }
  const Zs = [], dim = nf - Q.length;
  // unit vectors made orthogonal to the rows; first only those with a clear remainder (well conditioned)
  for (const least of [0.2, 1e-3]) {
    for (let i = 0; i < nf && Zs.length < dim; i++) {
      const z = new Float64Array(nf); z[i] = 1;
      for (let rep = 0; rep < 2; rep++) { for (const [u] of Q) addTo(z, -dotn(z, u), u); for (const u of Zs) addTo(z, -dotn(z, u), u); }
      const l = Math.sqrt(dotn(z, z));
      if (l < least) continue;
      for (let k = 0; k < nf; k++) z[k] /= l;
      Zs.push(z);
    }
  }
  const n = Zs.length, Z = new Float64Array(n * nf); Zs.forEach((z, i) => Z.set(z, i * nf));
  const w = new Float64Array(nf); C.forEach((c, q) => { w.fill(c.hand && c.fmax ? Same.sq(W / c.fref) : FOOT_EPS, 3 * q, 3 * q + 3); });
  const H0 = new Float64Array(n * n), g3 = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) { let s = 0; for (let k = 0; k < nf; k++) s += w[k] * Zs[i][k] * Zs[j][k]; H0[i * n + j] = H0[j * n + i] = s; }
    for (let t = 0; t < 3; t++) for (let k = 0; k < nf; k++) g3[t][i] += w[k] * Zs[i][k] * f3[t][k];
  }
  // friction pyramids |f·t1| + |f·t2| ≤ μ f·n and hand caps f·n ≤ fmax
  const rows = [], never = []; // never: rows without any freedom left: broken when their value is above 0
  const push = (q, v, e) => {
    const c = Zs.map((z) => z[3 * q] * v[0] + z[3 * q + 1] * v[1] + z[3 * q + 2] * v[2]), l = Math.sqrt(c.reduce((s, x) => s + x * x, 0));
    const r = f3.map((f, k) => (k ? 0 : e) - (f[3 * q] * v[0] + f[3 * q + 1] * v[1] + f[3 * q + 2] * v[2]));
    if (l > 1e-12) rows.push([c.map((x) => x / l), r.map((x) => x / l)]); else never.push(r);
  };
  for (let q = 0; q < C.length; q++) {
    const { n: nn, t1, t2, hand, fmax: cap } = C[q], mu = C[q].mu * relax;
    if (C[q].hook) for (const v of hookCone(nn, t1, C[q].hook.edge, mu)) push(q, v, 0); else
    for (const s1 of [1, -1]) for (const s2 of [1, -1]) push(q, [mu * nn[0] - s1 * t1[0] - s2 * t2[0], mu * nn[1] - s1 * t1[1] - s2 * t2[1], mu * nn[2] - s1 * t1[2] - s2 * t2[2]], 0);
    if (hand && cap) push(q, mul(nn, -1), (-cap / W) * (relax > 2 ? 4 : 1));
  }
  const m = rows.length, iqC = new Float64Array(m * n), iqE = [0, 1, 2].map((k) => Float64Array.from(rows, (r) => r[1][k])); rows.forEach((r, i) => iqC.set(r[0], i * n));
  const out = { key, hooks: C.some((c) => c.shoe) ? 2 : 0, fmax, W, relax, count: contacts.length, C, nf, n, o, must, never, Z, fu: f3[0], fx: f3[1], fz: f3[2], H0, gu: g3[0], gx: g3[1], gz: g3[2], m, iqC, eu: iqE[0], ex: iqE[1], ez: iqE[2] };
  all.push(out); KEPT[nextPlace] = out; nextPlace = (nextPlace + 1) % MOST; return out;
}

// The kernel solved the forces: what the search needs → { ok, effort, joints, hands, discomfort }, and everything
export const ELASTIC = 1, CURVES = 2, TENDONS = 4, BALL = 8, WEAK = 16; // (flags of kernel/forces.ts)
export function shortAnswer() { const F = view(), o = at(K.RES); return { ok: true, effort: F[o + L.R_EFFORT], joints: F[o + L.R_JOINTS], hands: F[o + L.R_HANDS], discomfort: F[o + L.R_DISCOMFORT] }; }
export function fullAnswer(q) {
  const M = view(), o = at(K.RES), f = at(K.F0), t0 = at(K.TT), p = at(K.M0), m = at(K.M1), W = M[o + L.R_W], F = {}, share = { hands: 0, feet: 0 }, tau = {}, util = {}, maxJoint = { name: null, util: 0 }, c = at(K.COM_AT);
  q.C.forEach((k, i) => { const fi = [M[f + 3 * i], M[f + 3 * i + 1], M[f + 3 * i + 2]]; F[k.limb] = mul(fi, W); share[k.hand ? 'hands' : 'feet'] += fi[1]; });
  for (let r = 0; r < (q.hooks ? ROWS.length : NJ); r++) { const { joint, axis } = ROWS[r], t = M[t0 + r], u = t >= 0 ? t / M[p + r] : t / M[m + r]; (tau[joint] ||= {})[axis] = t * W; (util[joint] ||= {})[axis] = u; if (Math.abs(u) > maxJoint.util) { maxJoint.util = Math.abs(u); maxJoint.name = `${joint}.${axis}`; } }
  const tooWeak = M[o + L.R_WEAK] ? Object.entries(util).flatMap(([j, x]) => Object.entries(x).filter(([, u]) => Math.abs(u) > 1).map(([a]) => `${j}.${a}`)) : []; // more than 100 % somewhere, and no other division of the forces with every joint within its strength
  return { ok: true, tooWeak, effort: M[o + L.R_EFFORT], joints: M[o + L.R_JOINTS], hands: M[o + L.R_HANDS], F, tau, util, maxJoint, share, discomfort: M[o + L.R_DISCOMFORT], W, com: [M[c], M[c + 1], M[c + 2]] };
}
// The cost as a list of numbers of which the squares add up: `n` numbers that the kernel left in U
export function squares(n) { const F = view(), o = at(K.U), u = new Array(n); for (let i = 0; i < n; i++) u[i] = F[o + i]; return u; }

// body: { mass, height, sex }; P: pose as mass.js (+ elAxis, knAxis; + ang for passive / curves);
// contacts: [{ limb, p, n, t1?, mu, fmax? (N, hands: the cap), fref? (N, hands: the measure in the cost; default = fmax), hook? { edge } (foot on a level edge of an overhang), shoe? { arm (m), max (N·m), bend (radians) } (foot: the force has to press on the sole, kernel/soles.ts; needs P.footAx) }]
// opts: fmax (N, for hand contacts without their own), passive, curves, strength (strengthOf(body)),
//       relax (≥ 1: μ × relax and from 2 on the hand cap × 4; for a graded penalty when there is no equilibrium [assumption]).
// Result { ok: true, effort = joints + hands, joints, hands (both cost terms), F (N per limb), tau, util (joint → axis),
//          tooWeak (joints above 100 % although the forces may be divided in any way), maxJoint: { name, util }, share: { hands, feet } (part of the weight carried), discomfort (passive on), W, com }
//        or { ok: false, W, com }.
export function solveForces(body, P, contacts, { fmax = null, passive = false, curves = false, strength = strengthOf(body), relax = 1, light = false, elastic = false, shoulder = 'swing', seg = segmentsOf(body, P) } = {}) {
  const W = seg.M * G, q = geometryOf(contacts, fmax, W, relax); useContacts(q, body.mass * G); useWay(wayOf(passive === true ? {} : passive, false)); useParts(body, strength, P, seg);
  if (!K.loads((elastic ? ELASTIC : 0) | (curves ? CURVES : 0) | (passive ? TENDONS : 0) | (shoulder === 'ball' ? BALL : 0) | (light ? 0 : WEAK), W)) return { ok: false, W, com: seg.com };
  if (!light) return fullAnswer(q); const out = shortAnswer(); if (!elastic) return out; // elastic: the cost as a sum of squares, and what is missing for equilibrium (<= 0 = balanced with room to spare, in body weights)
  const F = view(), o = at(K.RES), f = at(K.F0), u = []; for (let r = 0; r < (q.hooks ? ROWS.length : NJ); r++) { const t = F[at(K.TT) + r]; u.push(t >= 0 ? t / F[at(K.M0) + r] : t / F[at(K.M1) + r]); } q.C.forEach((c, i) => { if (c.hand && c.fmax) for (let k = 0; k < 3; k++) u.push(F[f + 3 * i + k] * W / c.fref); });
  return { ...out, u, unbalance: F[o + L.R_UNBALANCE], shares: passive ? Array.from(F.subarray(at(K.SHARES), at(K.SHARES) + F[o + L.R_NSHARE])) : null, f: F.slice(f, f + q.nf), slack: F[o + L.R_SLACK], missed: F[o + L.R_MISSED] !== 0 };
}
