// Fast static equilibrium of a climbing pose (step 1): the same problem as statics.js – same equilibrium, friction pyramids,
// hand caps, joint axes and cost Σ(τ/τmax)² + Σ_hands(|f|/fref)² – solved over the contact forces only (3 per contact).
// Pure arithmetic, no three.js (browser and Node). statics.js stays as the reference
// (tools/fastStaticsTest.js compares the two).
//
// Why it is faster: statics.js carries two unknowns per joint axis through the whole QP. Here the joint moments are written as
// functions of the forces, τ = a·f + b, and the 6 equilibrium equations are removed beforehand (f = f0 + Z·y, Z = null space,
// modified Gram–Schmidt). What is left is at most 6 unknowns for 4 contacts. The cost is convex and piecewise quadratic (each
// axis has its own maximum per direction): solve the quadratic of the current signs with the dual active-set method of Goldfarb
// & Idnani (Math. Programming 27, 1983), with an exact line search, until the signs stay.
//
// Options on top of statics.js:
//   passive: muscle moment = needed moment − passive moment (passive.js; true, or { legs, assumed } scale factors)
//   shoulder: 'swing' (default) or 'ball' = the axes of statics.js and the prototype, only to compare with them (see shoulderAxes)
//   curves:  strength of legs and elbow depends on the joint angle (strengthCurves.js)
// Both need P.ang (joint angles as anatomy.js) and are off by default.
import { v3, add, sub, mul, dot, cross, len, norm, segmentsOf } from './mass.js';
import { strengthOf, G } from './strength.js';
import { passiveMoments } from './passive.js';
import { curveFactor, backFactor } from './strengthCurves.js';

const FOOT_EPS = 1e-6; // as statics.js: only makes the foot forces unique
const MAX_SIGN_ITERATIONS = 40;

// ---- joint axes (the same definitions as statics.js, which does not export them) --------------------------------------------
function ballAxes(frame, h, side) {
  const r = v3(frame.r), u = v3(frame.u), f = v3(frame.f), down = mul(u, -1);
  const fRef = norm(cross(down, f)), aRef = norm(cross(down, mul(r, side)));
  const irSign = Math.sign(dot(cross(f, mul(r, -side)), down)) || 1;
  const proj = (a) => sub(a, mul(h, dot(a, h)));
  const pf = proj(fRef), pa = proj(aRef);
  let flex, abd;
  if (len(pf) >= len(pa)) {
    flex = norm(pf); abd = norm(cross(h, flex));
    if (dot(abd, aRef) < 0) abd = mul(abd, -1);
  } else {
    abd = norm(pa); flex = norm(cross(abd, h));
    if (dot(flex, fRef) < 0) flex = mul(flex, -1);
  }
  return [flex, abd, mul(h, irSign)];
}
// Hip axes: the axes of the hanging leg carried along by the shortest turn from "down" to h (swing without twist: Baerlocher & Boulic 2001).
// Smooth everywhere except straight up; ballAxes jumps where the bone points as far sideways as forwards.
function swingAxes(frame, h, side) {
  const r = v3(frame.r), u = v3(frame.u), f = v3(frame.f), down = mul(u, -1);
  const fRef = norm(cross(down, f)), aRef = norm(cross(down, mul(r, side)));
  const irSign = Math.sign(dot(cross(f, mul(r, -side)), down)) || 1;
  const k = 1 / Math.max(1e-6, 1 + dot(down, h)), carry = (a) => norm(sub(a, mul(add(down, h), dot(a, h) * k)));
  return [carry(fRef), carry(aRef), mul(h, irSign)];
}
// Shoulder: the same carrying as the hip. The strengths were measured in the two planes forwards and sideways (Gonzalez 2002); in those planes these are exactly the measured
// axes, at any height of the arm. Only straight up is singular (every way up gives other axes): there the strengths of the four directions run to their mean over the
// last UP degrees, so that it does not matter which axes they are [assumption]. They differ little (56–70 N·m). → [axes, share of the own strength 0..1]
const UP = 20 * Math.PI / 180;
export function shoulderAxes(frame, h, side) {
  const c = dot(h, norm(v3(frame.u))), x = Math.min(1, Math.acos(Math.max(-1, Math.min(1, c))) / UP);
  return [(c > 1 - 2e-6 ? ballAxes : swingAxes)(frame, h, side), x * x * (3 - 2 * x)]; // (within 0.1° of straight up the carrying is not exact any more: any two axes across the arm will do)
}
function hingeAxis(dProx, dDist, fallback) {
  const c = cross(dProx, dDist);
  return len(c) > 0.05 * len(dProx) * len(dDist) ? norm(c) : norm(fallback);
}
// per joint type: [axis, strength for τ ≥ 0, strength for τ < 0]
const AXES = {
  trunk: [['flex', 'flex', 'ext'], ['lat', 'lat', 'lat'], ['rot', 'rot', 'rot']],
  shoulder: [['flex', 'flex', 'ext'], ['abd', 'abd', 'add'], ['rot', 'ir', 'er']],
  hip: [['flex', 'flex', 'ext'], ['abd', 'abd', 'add'], ['rot', 'ir', 'er']],
  elbow: [['flex', 'flex', 'ext']],
  knee: [['flex', 'flex', 'ext']],
  ankle: [['plantar', 'plantar', 'dorsi']],
};

// ---- one flat list of the 21 joint axes ----
// The arrays below are work space that is overwritten by every call; nothing in them is read before it is written, so an answer never depends on what was asked before.
const ROWS = [...AXES.trunk.map((q) => ['trunk', 'trunk', ...q]), ...['lh', 'rh'].flatMap((n) => ['shoulder', 'elbow'].flatMap((t) => AXES[t].map((q) => [t, `${n}.${t}`, ...q]))),
  ...['lf', 'rf'].flatMap((n) => ['hip', 'knee', 'ankle'].flatMap((t) => AXES[t].map((q) => [t, `${n}.${t}`, ...q])))].map(([type, joint, axis, pos, neg]) => ({ type, joint, axis, pos, neg, kp: `${type}.${pos}`, kn: `${type}.${neg}` }));
const NJ = ROWS.length; for (const n of ['lf', 'rf']) ROWS.push({ type: 'toes', joint: `${n}.toes`, axis: 'flex' }); // toes that hook over an edge (contact.hook); these two rows count only when a foot does so
const NR = ROWS.length, TOES = { lf: NJ, rf: NJ + 1 }, ROW_AT = {}; let NA = NJ; /* number of rows that count now */ ROWS.forEach((q, i) => { (ROW_AT[q.joint] ||= {})[q.axis] = i; });
const FIRST = { trunk: 0, lh: 3, rh: 7, lf: 11, rf: 16 }, CODE = { lh: 1, rh: 2, lf: 4, rf: 8 }; // first row of trunk / limb · one bit per limb
const UPPER = [0, 1, 3, 4, 5, 6, 7, 8, 9], SEG_AT = { lh: 4, rh: 7, lf: 10, rf: 13 }; // places in the list of segmentsOf (mass.js): above the lumbar joint; upper arm / thigh of a limb
const MAX_N = 12, MAX_IQ = 20 + 2 * NR; // at most 4 contacts = 12 force numbers
const RA = new Float64Array(NR * MAX_N), RB = new Float64Array(NR), M0 = new Float64Array(NR), M1 = new Float64Array(NR), DIR = new Float64Array(9);

// Maxima per axis in units of W, once per strength table
const MAXIMA = new WeakMap();
function maximaOf(strength, W) {
  let q = MAXIMA.get(strength);
  if (!q || q.W !== W) { const S = strength.shoulder; MAXIMA.set(strength, q = { W, m0: Float64Array.from(ROWS, (r) => (r.type === 'toes' ? 1 : strength[r.type][r.pos] / W)), m1: Float64Array.from(ROWS, (r) => (r.type === 'toes' ? Infinity : strength[r.type][r.neg] / W)), mean: (S.flex + S.ext + S.abd + S.add) / 4 / W }); }
  return q;
}

// Everything that depends only on the contacts (points, normals, friction), not on the pose: a problem asks for thousands of poses with the same list of contacts.
// Equilibrium E·f = e (ΣF = up, ΣM about a fixed point o = moment of the weight) → f = f0 + Z·y with f0 = fu + dx·fx + dz·fz, d = centre of mass − o; E and so Z do not
// depend on the pose. From them the constant part of the cost (H0, g0) and the unit rows c·y ≥ e0 + dx·ex + dz·ez of the friction pyramids and hand caps.
// HOOK. Directions of force of a foot that stands on a hold and can also hook over its level edge (contact.hook.edge): the two friction pyramids about n and about the edge, and every sum of them
// (the smallest cone around both). → its 6 sides v, a force f is allowed when f·v ≥ 0 for all; [] = no side left (only with the widened friction of `relax`).
export function hookCone(n, t1, edge, mu) {
  const c = Math.min(1, dot(n, edge)), w0 = sub(edge, mul(n, c)), s = len(w0), w = s > 1e-9 ? mul(w0, 1 / s) : cross(n, t1); if (Math.atan2(s, c) + 2 * Math.atan(mu) > Math.PI - 0.02) return [];
  const back = sub(mul(w, c), mul(n, s)), ray = (a, b, m) => add(a, mul(b, m)), rays = [ray(n, w, -mu), ray(n, t1, mu), ray(edge, t1, mu), ray(edge, back, mu), ray(edge, t1, -mu), ray(n, t1, -mu)], mid = add(n, edge);
  return rays.map((r, i) => { const v = cross(r, rays[(i + 1) % 6]); return dot(v, mid) < 0 ? mul(v, -1) : v; }).filter((v) => len(v) > 1e-9);
}
const KNOWN = new WeakMap(); // list of contacts → [geometry] (a list of contacts may not be changed after it was used)
export function geometryOf(contacts, fmax, W, relax) {
  let all = KNOWN.get(contacts); if (!all) KNOWN.set(contacts, all = []);
  for (const q of all) if (q.fmax === fmax && q.W === W && q.relax === relax && q.count === contacts.length) return q;
  const C = contacts.map((c) => {
    const n = norm(v3(c.n));
    let a = c.t1 ? sub(v3(c.t1), mul(n, dot(v3(c.t1), n))) : null;
    if (!a || len(a) < 1e-6) a = Math.abs(n[1]) < 0.9 ? cross(n, [0, 1, 0]) : cross(n, [1, 0, 0]);
    a = norm(a);
    const hand = c.limb[1] === 'h';
    return { limb: c.limb, code: CODE[c.limb], p: v3(c.p).slice(), n, t1: a, t2: cross(n, a), mu: c.mu, hook: c.hook, hand, fmax: hand ? c.fmax ?? fmax : null, fref: hand ? c.fref ?? c.fmax ?? fmax : null };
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
  const w = new Float64Array(nf); C.forEach((c, q) => { w.fill(c.hand && c.fmax ? (W / c.fref) ** 2 : FOOT_EPS, 3 * q, 3 * q + 3); });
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
  const out = { fmax, W, relax, count: contacts.length, C, nf, n, o, must, never, Z, fu: f3[0], fx: f3[1], fz: f3[2], H0, gu: g3[0], gx: g3[1], gz: g3[2], m, iqC, eu: iqE[0], ex: iqE[1], ez: iqE[2] };
  out.loose = (y, dx, dz, room) => loosen(out, y, dx, dz, room);
  all.push(out); return out;
}

// One row per joint axis: τ / W = a·f + b (W = weight, f = contact forces in units of W), maxima M0 / M1 in units of W; written straight away as a function of y
// (f = f0 + Z·y): τ / W = RA·y + RB.
function jointRows(body, P, seg, K, f0, strength, curves, shoulder) {
  const { C, Z, n, nf } = K, free = n, S = seg.segs, M = seg.M, mx = maximaOf(strength, K.W);
  M0.set(mx.m0); M1.set(mx.m1); NA = C.some((c) => c.hook) ? NR : NJ;
  const fill = (row, count, at, gx, gz, limbs) => { // gx, gz = gravity moment of the distal part about the joint, per unit of body weight: r × (0, −m/M, 0)
    for (let i = 0; i < count; i++) {
      const r = row + i, d0 = DIR[3 * i], d1 = DIR[3 * i + 1], d2 = DIR[3 * i + 2]; let b = -(d0 * gx + d2 * gz);
      for (let k = 0; k < n; k++) RA[r * n + k] = 0;
      for (let q = 0; q < C.length; q++) if (C[q].code & limbs) {
        const p = C[q].p, x = p[0] - at[0], y = p[1] - at[1], z = p[2] - at[2], j = 3 * q;
        const a0 = -(d1 * z - d2 * y), a1 = -(d2 * x - d0 * z), a2 = -(d0 * y - d1 * x);
        b += a0 * f0[j] + a1 * f0[j + 1] + a2 * f0[j + 2];
        for (let k = 0, o = j; k < n; k++, o += nf) RA[r * n + k] += a0 * Z[o] + a1 * Z[o + 1] + a2 * Z[o + 2];
      }
      RB[r] = b;
    }
  };
  const chain = (row, count, at, first, last, limbs) => { let gx = 0, gz = 0; for (let i = first; i <= last; i++) { const s = S[i], k = s.m / M; gx += (s.com[2] - at[2]) * k; gz -= (s.com[0] - at[0]) * k; } fill(row, count, at, gx, gz, limbs); };
  const curve = (row, deg) => { M0[row] *= curveFactor(body.sex, ROWS[row].kp, deg); M1[row] *= curveFactor(body.sex, ROWS[row].kn, deg); };
  const setDir = (i, d) => { DIR[3 * i] = d[0]; DIR[3 * i + 1] = d[1]; DIR[3 * i + 2] = d[2]; };

  const pel = { r: v3(P.pelvis.r), u: v3(P.pelvis.u), f: v3(P.pelvis.f) }, ch = { r: v3(P.chest.r), u: v3(P.chest.u), f: v3(P.chest.f) };
  { // trunk: everything above the lumbar joint
    let Mu = 0, c0 = 0, c2 = 0; for (const i of UPPER) { const s = S[i]; Mu += s.m; c0 += s.com[0] * s.m; c2 += s.com[2] * s.m; }
    const at = v3(P.lumbar), k = Mu / M; setDir(0, norm(cross(pel.u, pel.f))); setDir(1, norm(cross(pel.u, pel.r))); setDir(2, pel.u);
    fill(0, 3, at, (c2 / Mu - at[2]) * k, -(c0 / Mu - at[0]) * k, 3);
    if (curves && P.ang.spine) M1[0] *= backFactor(P.ang.spine.flex);
  }
  const elbowFallback = cross(mul(ch.u, -1), ch.f), kneeFallback = cross(pel.u, pel.f);
  for (const n of ['lh', 'rh']) {
    const sh = v3(P.sh[n]), el = v3(P.el[n]), wr = v3(P.wr[n]), row = FIRST[n], g = SEG_AT[n], a = sub(el, sh);
    const h = norm(a), side = n === 'rh' ? 1 : -1, [axes, own] = shoulder === 'ball' ? [ballAxes(ch, h, side), 1] : shoulderAxes(ch, h, side);
    setDir(0, axes[0]); setDir(1, axes[1]); setDir(2, axes[2]); chain(row, 3, sh, g, g + 2, CODE[n]);
    if (own < 1) for (let r = row; r < row + 2; r++) { M0[r] = mx.mean + (M0[r] - mx.mean) * own; M1[r] = mx.mean + (M1[r] - mx.mean) * own; }
    setDir(0, hingeAxis(a, sub(wr, el), P.elAxis?.[n] ? v3(P.elAxis[n]) : elbowFallback)); chain(row + 3, 1, el, g + 1, g + 2, CODE[n]);
    if (curves && P.ang[n]) curve(row + 3, P.ang[n].eflex);
  }
  for (const n of ['lf', 'rf']) {
    const hp = v3(P.hip[n]), kn = v3(P.kn[n]), an = v3(P.an[n]), toe = v3(P.toe[n]), row = FIRST[n], g = SEG_AT[n], d = sub(kn, hp), s = sub(an, kn);
    const axes = swingAxes(pel, norm(d), n === 'rf' ? 1 : -1); setDir(0, axes[0]); setDir(1, axes[1]); setDir(2, axes[2]); chain(row, 3, hp, g, g + 2, CODE[n]);
    const kax = hingeAxis(d, s, P.knAxis?.[n] ? v3(P.knAxis[n]) : kneeFallback);
    setDir(0, kax); chain(row + 3, 1, kn, g + 1, g + 2, CODE[n]);
    setDir(0, hingeAxis(sub(toe, an), s, kax)); chain(row + 4, 1, an, g + 2, g + 2, CODE[n]);
    const q = C.findIndex((c) => c.limb === n && c.hook), r = TOES[n]; if (NA > NJ) { RB[r] = 0; for (let k = 0; k < free; k++) RA[r * free + k] = 0; } // (a foot that does not hook: a row of zeros)
    if (q >= 0) { const { pull, arm, max } = C[q].hook; M0[r] = max / K.W; for (let i = 0; i < 3; i++) { const a = arm * pull[i], j = 3 * q + i; RB[r] += a * f0[j]; for (let k = 0; k < free; k++) RA[r * free + k] += a * Z[k * nf + j]; } }
    const ang = curves && P.ang[n]; if (ang) { curve(row, ang.flex); curve(row + 3, ang.kflex); curve(row + 4, ang.dorsi); }
  }
}

const dotn = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += a[k] * b[k]; return s; };
const addTo = (a, s, b) => { for (let k = 0; k < a.length; k++) a[k] += s * b[k]; };

// Goldfarb & Idnani 1983: min ½ yᵀHy + g·y with c·y ≥ e (small dense problem, H positive definite; H n × n, c m × n, flat). → y in `y`, or false = no solution.
const LL = new Float64Array(MAX_N * MAX_N), GN = new Float64Array(MAX_N), ZZ = new Float64Array(MAX_N), RR = new Float64Array(MAX_N + 2), ACT_I = new Int32Array(MAX_N + 2), ACT_U = new Float64Array(MAX_N + 2),
  ACT_G = new Float64Array((MAX_N + 2) * MAX_N), ON = new Uint8Array(MAX_IQ), DM = new Float64Array((MAX_N + 2) * (MAX_N + 3));
function solveL(n, z) {
  for (let i = 0; i < n; i++) { let s = z[i]; for (let k = 0; k < i; k++) s -= LL[i * n + k] * z[k]; z[i] = s / LL[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { let s = z[i]; for (let k = i + 1; k < n; k++) s -= LL[k * n + i] * z[k]; z[i] = s / LL[i * n + i]; }
}
function solveQP(n, H, g, m, C, e, y) {
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = H[i * n + j];
    for (let k = 0; k < j; k++) s -= LL[i * n + k] * LL[j * n + k];
    LL[i * n + j] = i === j ? Math.sqrt(Math.max(s, 1e-18)) : s / LL[j * n + j];
  }
  for (let i = 0; i < n; i++) y[i] = -g[i];
  solveL(n, y); let q = 0; for (let i = 0; i < m; i++) ON[i] = 0;
  for (let outer = 0; outer < 200; outer++) {
    let worst = -1e-10, wi = -1;
    for (let i = 0, o = 0; i < m; i++, o += n) { if (ON[i]) continue; let s = 0; for (let k = 0; k < n; k++) s += C[o + k] * y[k]; s -= e[i]; if (s < worst) { worst = s; wi = i; } }
    if (wi < 0) return true;
    const w = wi * n; let pp = 0, pg = 0, up = 0;
    for (let k = 0; k < n; k++) GN[k] = C[w + k];
    solveL(n, GN);
    for (let k = 0; k < n; k++) { pp += C[w + k] * C[w + k]; pg += C[w + k] * GN[k]; }
    for (let inner = 0; inner < 100; inner++) {
      if (q) {
        const W = q + 1;
        for (let i = 0; i < q; i++) { const ci = ACT_I[i] * n; for (let j = 0; j < q; j++) { let s = 0; for (let k = 0; k < n; k++) s += C[ci + k] * ACT_G[j * n + k]; DM[i * W + j] = s; } let s = 0; for (let k = 0; k < n; k++) s += C[ci + k] * GN[k]; DM[i * W + q] = s; }
        solveDense(q);
      }
      for (let k = 0; k < n; k++) ZZ[k] = GN[k];
      for (let i = 0; i < q; i++) { const r = RR[i]; for (let k = 0; k < n; k++) ZZ[k] -= r * ACT_G[i * n + k]; }
      let t1 = Infinity, drop = -1;
      for (let i = 0; i < q; i++) if (RR[i] > 1e-11) { const t = ACT_U[i] / RR[i]; if (t < t1) { t1 = t; drop = i; } }
      let zn = 0, s = 0; for (let k = 0; k < n; k++) { zn += ZZ[k] * C[w + k]; s += C[w + k] * y[k]; }
      const full = zn > 1e-10 * pg && pp > 0, t2 = full ? -(s - e[wi]) / zn : Infinity;
      if (!full && t1 === Infinity) return false;
      const t = Math.min(t1, t2);
      if (full) for (let k = 0; k < n; k++) y[k] += t * ZZ[k];
      for (let i = 0; i < q; i++) ACT_U[i] -= t * RR[i];
      up += t;
      if (t === t2) { ACT_I[q] = wi; ACT_U[q] = up; ON[wi] = 1; for (let k = 0; k < n; k++) ACT_G[q * n + k] = GN[k]; q++; break; }
      ON[ACT_I[drop]] = 0; q--;
      for (let i = drop; i < q; i++) { ACT_I[i] = ACT_I[i + 1]; ACT_U[i] = ACT_U[i + 1]; for (let k = 0; k < n; k++) ACT_G[i * n + k] = ACT_G[(i + 1) * n + k]; }
    }
  }
  return false;
}
// Gaussian elimination with partial pivoting on the augmented q × (q+1) matrix DM → RR
function solveDense(q) {
  const W = q + 1;
  for (let c = 0; c < q; c++) {
    let p = c;
    for (let k = c + 1; k < q; k++) if (Math.abs(DM[k * W + c]) > Math.abs(DM[p * W + c])) p = k;
    if (p !== c) for (let j = 0; j < W; j++) { const x = DM[c * W + j]; DM[c * W + j] = DM[p * W + j]; DM[p * W + j] = x; }
    const d = DM[c * W + c] || 1e-300;
    for (let k = c + 1; k < q; k++) { const f = DM[k * W + c] / d; if (f) for (let j = c; j < W; j++) DM[k * W + j] -= f * DM[c * W + j]; }
  }
  for (let k = q - 1; k >= 0; k--) {
    let v = DM[k * W + q];
    for (let j = k + 1; j < q; j++) v -= DM[k * W + j] * RR[j];
    RR[k] = v / (DM[k * W + k] || 1e-300);
  }
}

// Piecewise quadratic minimum over y of the rows RA, RB, M0, M1 (along a line only one number per row) → true: y in YY, the moments there in TT
// Nothing is remembered between two poses: the answer may not depend on what was asked before (needed for background workers).
const YY = new Float64Array(MAX_N), YT = new Float64Array(MAX_N), YD = new Float64Array(MAX_N), TT = new Float64Array(NR), TN = new Float64Array(NR), TD = new Float64Array(NR), W0 = new Float64Array(NR), W1 = new Float64Array(NR),
  SG = new Uint8Array(NR), HH = new Float64Array(MAX_N * MAX_N), GG = new Float64Array(MAX_N);
function rowsAt(n, y, out) { for (let r = 0, o = 0; r < NA; r++, o += n) { let s = RB[r]; for (let i = 0; i < n; i++) s += RA[o + i] * y[i]; out[r] = s; } }
function valueAt(n, H0, g0, y, t) {
  let s = 0;
  for (let i = 0; i < n; i++) { s += 2 * g0[i] * y[i]; for (let j = 0; j < n; j++) s += H0[i * n + j] * y[i] * y[j]; }
  for (let r = 0; r < NA; r++) { const u = t[r] >= 0 ? t[r] / M0[r] : t[r] / M1[r]; s += u * u; }
  return s;
}
function slopeAt(c0, c1, s) { let o = c0 + s * c1; for (let r = 0; r < NA; r++) { const x = TT[r] + s * TD[r]; o += x * TD[r] * (x >= 0 ? W0[r] : W1[r]); } return o; }
function minimise(n, H0, g0, m, C, e) {
  for (let r = 0; r < NA; r++) { W0[r] = 1 / (M0[r] * M0[r]); W1[r] = 1 / (M1[r] * M1[r]); SG[r] = RB[r] >= 0 ? 0 : 1; }
  let found = false, best = Infinity;
  for (let it = 0; it < MAX_SIGN_ITERATIONS; it++) {
    for (let i = 0; i < n * n; i++) HH[i] = H0[i];
    for (let i = 0; i < n; i++) GG[i] = g0[i];
    for (let r = 0, o = 0; r < NA; r++, o += n) { // (only the lower half: that is all solveQP reads)
      const w = SG[r] ? W1[r] : W0[r];
      for (let i = 0; i < n; i++) { const wa = w * RA[o + i]; if (wa === 0) continue; GG[i] += wa * RB[r]; for (let j = 0; j <= i; j++) HH[i * n + j] += wa * RA[o + j]; }
    }
    if (!solveQP(n, HH, GG, m, C, e, YT)) return found; // (the constraints do not depend on the signs: this only happens in the first round)
    rowsAt(n, YT, TN); let same = true; for (let r = 0; r < NA; r++) if ((TN[r] >= 0 ? 0 : 1) !== SG[r]) { same = false; break; }
    if (!found) { found = true; YY.set(YT); TT.set(TN); if (same) return true; best = valueAt(n, H0, g0, YY, TT); }
    else {
      let s = 1, c0 = 0, c1 = 0;
      for (let i = 0; i < n; i++) YD[i] = YT[i] - YY[i];
      for (let r = 0; r < NA; r++) TD[r] = TN[r] - TT[r];
      for (let i = 0; i < n; i++) { let h0 = g0[i], h1 = 0; for (let j = 0; j < n; j++) { h0 += H0[i * n + j] * YY[j]; h1 += H0[i * n + j] * YD[j]; } c0 += h0 * YD[i]; c1 += h1 * YD[i]; }
      if (slopeAt(c0, c1, 1) > 0) { // the minimum on the segment lies before the target: bisect the slope (the segment is feasible)
        let lo = 0, hi = 1;
        for (let k = 0; k < 40; k++) { s = (lo + hi) / 2; if (slopeAt(c0, c1, s) > 0) hi = s; else lo = s; }
        s = lo;
      }
      for (let i = 0; i < n; i++) YT[i] = YY[i] + s * YD[i];
      rowsAt(n, YT, TN); const c = valueAt(n, H0, g0, YT, TN);
      if (!(c < best - 1e-13)) return true;
      YY.set(YT); TT.set(TN); best = c;
    }
    if (same) return true; // the quadratic that was solved is the true cost at its own minimum
    for (let r = 0; r < NA; r++) SG[r] = TT[r] >= 0 ? 0 : 1;
  }
  return found;
}

// How much every limit has to give way: the smallest slack s >= 0 (body weights, at a high price) with c.y' + s >= e + room, as in fastStatics.js. near = the division it has to stay closest to; null = the one
// with the least cost over the joints (the rows RA, RB). -> [y', s] or null
const INSIDE = 1e-3, SLACK_PRICE = 1000, SH = new Float64Array(MAX_N * MAX_N), SGR = new Float64Array(MAX_N), SC = new Float64Array(MAX_IQ * MAX_N), SE = new Float64Array(MAX_IQ), SY = new Float64Array(MAX_N);
function loosen(K, near, dx, dz, room) {
  const { n, m } = K, N = n + 1; SH.fill(0); SGR.fill(0);
  for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) SH[i * N + j] = near ? +(i === j) : K.H0[i * n + j]; SGR[i] = near ? -near[i] : K.gu[i] + dx * K.gx[i] + dz * K.gz[i]; } SH[n * N + n] = 1; SGR[n] = SLACK_PRICE;
  for (let i = 0; i < m; i++) { for (let k = 0; k < n; k++) SC[i * N + k] = K.iqC[i * n + k]; SC[i * N + n] = 1; SE[i] = K.eu[i] + dx * K.ex[i] + dz * K.ez[i] + room; } for (let k = 0; k < n; k++) SC[m * N + k] = 0; SC[m * N + n] = 1; SE[m] = 0;
  if (near) return solveQP(N, SH, SGR, m + 1, SC, SE, SY) ? [SY.slice(0, n), Math.max(0, SY[n])] : null;
  for (let r = NR - 1; r >= 0; r--) { RA[r * N + n] = 0; for (let k = n - 1; k >= 0; k--) RA[r * N + k] = RA[r * n + k]; } // (the same rows with one more unknown)
  return minimise(N, SH, SGR, m + 1, SC, SE) ? [YY.slice(0, n), Math.max(0, YY[n])] : null;
}

// body: { mass, height, sex }; P: pose as mass.js (+ elAxis, knAxis; + ang for passive / curves);
// contacts: [{ limb, p, n, t1?, mu, fmax? (N, hands: the cap), fref? (N, hands: the measure in the cost; default = fmax), hook? { pull, arm (m), max (N·m) } (foot: toes over an edge) }]
// opts: fmax (N, for hand contacts without their own), passive, curves, strength (strengthOf(body)),
//       relax (≥ 1: μ × relax and from 2 on the hand cap × 4; for a graded penalty when there is no equilibrium [assumption]).
// Result { ok: true, effort = joints + hands, joints, hands (both cost terms), F (N per limb), tau, util (joint → axis),
//          tooWeak (joints above 100 % although the forces may be divided in any way), maxJoint: { name, util }, share: { hands, feet } (part of the weight carried), discomfort (passive on), W, com }
//        or { ok: false, W, com }.
const F0 = new Float64Array(MAX_N), G0 = new Float64Array(MAX_N), IQ_C = new Float64Array(MAX_IQ * MAX_N), IQ_E = new Float64Array(MAX_IQ);
export function solveForces(body, P, contacts, { fmax = null, passive = false, curves = false, strength = strengthOf(body), relax = 1, light = false, elastic = false, shoulder = 'swing', seg = segmentsOf(body, P), pas = null } = {}) { // pas = the passive moments, when the caller has them
  const W = seg.M * G, fail = { ok: false, W, com: seg.com }, K = geometryOf(contacts, fmax, W, relax), { C, Z, n, nf, m } = K, dx = seg.com[0] - K.o[0], dz = seg.com[2] - K.o[2];
  for (const b of K.must) if (Math.abs(b[0] + dx * b[1] + dz * b[2]) > 1e-7) return fail; // no forces at these points can balance
  for (const e of K.never) if (e[0] + dx * e[1] + dz * e[2] > 1e-9) return fail; // violated and no freedom left
  for (let k = 0; k < nf; k++) F0[k] = K.fu[k] + dx * K.fx[k] + dz * K.fz[k];
  for (let i = 0; i < n; i++) G0[i] = K.gu[i] + dx * K.gx[i] + dz * K.gz[i];
  for (let i = 0; i < m; i++) IQ_E[i] = K.eu[i] + dx * K.ex[i] + dz * K.ez[i];

  jointRows(body, P, seg, K, F0, strength, curves, shoulder);
  if (passive) {
    pas ||= passiveMoments(body, P, { strength, scale: passive === true ? {} : passive });
    for (const q of pas.moments) RB[ROW_AT[q.joint][q.axis]] -= q.m / W; // muscle = needed − passive
  }
  let slack = 0, missed = false;
  if (!minimise(n, K.H0, G0, m, K.iqC, IQ_E)) { if (!elastic) return fail; const q = loosen(K, null, dx, dz, 0); if (!q) return fail; YY.set(q[0]); slack = q[1]; missed = true; }
  else if (elastic) { let least = Infinity; for (let i = 0; i < m; i++) { let s = -IQ_E[i]; for (let k = 0; k < n; k++) s += K.iqC[i * n + k] * YY[k]; if (s < least) least = s; } if (least < INSIDE) { const q = loosen(K, YY, dx, dz, INSIDE); slack = q ? q[1] : 0; } }

  const f = F0; // (from here on the forces themselves)
  for (let i = 0; i < n; i++) for (let k = 0; k < nf; k++) f[k] += YY[i] * Z[i * nf + k];
  if (light) { // the search only needs the cost
    let j = 0, h = 0;
    for (let q = 0; q < C.length; q++) if (C[q].hand && C[q].fmax) h += (f[3 * q] * f[3 * q] + f[3 * q + 1] * f[3 * q + 1] + f[3 * q + 2] * f[3 * q + 2]) * (W / C[q].fref) ** 2;
    for (let r = 0; r < NA; r++) { const t = TT[r], u = t >= 0 ? t / M0[r] : t / M1[r]; j += u * u; }
    const out = { ok: true, effort: j + h, joints: j, hands: h, discomfort: pas ? pas.discomfort : 0 };
    if (elastic) { // the cost as a sum of squares, and what is missing for equilibrium (<= 0 = balanced with room to spare, in body weights)
      const u = []; for (let r = 0; r < NA; r++) { const t = TT[r]; u.push(t >= 0 ? t / M0[r] : t / M1[r]); } for (let q = 0; q < C.length; q++) if (C[q].hand && C[q].fmax) for (let k = 0; k < 3; k++) u.push(f[3 * q + k] * W / C[q].fref);
      out.u = u; out.unbalance = missed ? slack : slack - INSIDE; out.shares = pas ? pas.shares : null; out.f = f.slice(0, nf); out.slack = slack; out.missed = missed;
    }
    return out;
  }
  const F = {}, share = { hands: 0, feet: 0 };
  let handCost = 0;
  C.forEach((c, q) => {
    const fi = [f[3 * q], f[3 * q + 1], f[3 * q + 2]];
    F[c.limb] = mul(fi, W);
    share[c.hand ? 'hands' : 'feet'] += fi[1];
    if (c.hand && c.fmax) handCost += dot(fi, fi) * (W / c.fref) ** 2;
  });
  const tau = {}, util = {};
  let jointCost = 0;
  const maxJoint = { name: null, util: 0 };
  for (let r = 0; r < NA; r++) {
    const { joint, axis } = ROWS[r], t = TT[r], u = t >= 0 ? t / M0[r] : t / M1[r];
    (tau[joint] ||= {})[axis] = t * W;
    (util[joint] ||= {})[axis] = u;
    jointCost += u * u;
    if (Math.abs(u) > maxJoint.util) { maxJoint.util = Math.abs(u); maxJoint.name = `${joint}.${axis}`; }
  }
  // More than 100 % somewhere: is there another division of the forces with every joint within its strength? tooWeak = the overloaded joints when there is none
  let tooWeak = [];
  if (maxJoint.util > 1) {
    IQ_C.set(K.iqC); let i = m;
    for (let r = 0; r < NA; r++) {
      let l = 0; for (let k = 0; k < n; k++) l += RA[r * n + k] * RA[r * n + k]; l = Math.sqrt(l);
      for (const s of [-1, 1]) { const e = s < 0 ? RB[r] - M0[r] : -M1[r] - RB[r]; for (let k = 0; k < n; k++) IQ_C[i * n + k] = l > 1e-12 ? s * RA[r * n + k] / l : 0; IQ_E[i++] = l > 1e-12 ? e / l : e > 1e-9 ? e : -1; }
    }
    if (!minimise(n, K.H0, G0, i, IQ_C, IQ_E)) tooWeak = Object.entries(util).flatMap(([j, q]) => Object.entries(q).filter(([, u]) => Math.abs(u) > 1).map(([a]) => `${j}.${a}`));
  }
  return { ok: true, tooWeak, effort: jointCost + handCost, joints: jointCost, hands: handCost, F, tau, util, maxJoint, share,
    discomfort: pas ? pas.discomfort : 0, W, com: seg.com };
}
