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
import * as Same from '../sameMath.js';
import { solveForces as solveFlat, hookCone } from './flatStatics.js';
import { v3, add, sub, mul, dot, cross, len, norm, segmentsOf } from './mass.js';
import { strengthOf, G } from './strength.js';
import { passiveMoments } from './passive.js';
import { curveFactor, curveAngle, backFactor } from './strengthCurves.js';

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
  const c = dot(h, norm(v3(frame.u))), x = Math.min(1, Same.acos(Math.max(-1, Math.min(1, c))) / UP);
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
  ankle: [['plantar', 'plantar', 'dorsi'], ['turn', 'turn', 'turn']], // (turn: of the foot about the shin, + = outward)
};

const CURVED = Object.fromEntries(['hip', 'knee', 'ankle', 'elbow'].map((t) => [t, AXES[t].map(([, p, n]) => [`${t}.${p}`, `${t}.${n}`])]));
// One row per joint axis: τ / W = a·f + b (W = weight, f = contact forces in units of W), maxima m0 / m1 in units of W.
function jointRows(body, P, seg, C, strength, curves, shoulder, only = null, pull = null) { // pull = what every segment weighs while the body speeds up (see solveForces acc) · only = one limb: its own rows (and the trunk's for an arm: they carry its weight)
  const nf = 3 * C.length, W = seg.M * G, rows = [];
  const byLimb = {};
  let Mu = 0, cu = [0, 0, 0];
  for (const s of seg.segs) {
    if (s.limb) (byLimb[s.limb] ||= []).push(s);
    if (s.group === 'upper') { Mu += s.m; cu = add(cu, mul(s.com, s.m)); }
  }
  cu = mul(cu, 1 / Mu);

  const joint = (type, name, at, segs, limbs, dirs, own = 1) => {
    // gravity moment of the distal part about the joint, per unit of body weight: r × (0, −m/M, 0)
    let gx = 0, gz = 0;
    let gy = 0; if (pull) for (const s of type === 'trunk' ? seg.segs.filter((q) => q.group === 'upper') : segs) { const w = pull.get(s), g = cross(sub(s.com, at), w); gx += g[0]; gy += g[1]; gz += g[2]; }
    else for (const s of segs) { const k = s.m / seg.M; gx += (s.com[2] - at[2]) * k; gz -= (s.com[0] - at[0]) * k; }
    const ang = curves && P.ang[limbs[0]];
    dirs.forEach((dir, i) => {
      const [axis, pos, neg] = AXES[type][i];
      let m0 = strength[type][pos] / W, m1 = strength[type][neg] / W;
      if (own < 1 && i < 2) { const S = strength[type], m = (S.flex + S.ext + S.abd + S.add) / 4 / W; m0 = m + (m0 - m) * own; m1 = m + (m1 - m) * own; }
      const K = ang && CURVED[type]?.[i];
      if (K) { const deg = curveAngle(type, ang); m0 *= curveFactor(body.sex, K[0], deg); m1 *= curveFactor(body.sex, K[1], deg); }
      if (curves && type === 'trunk' && axis === 'flex' && P.ang.spine) m1 *= backFactor(P.ang.spine.flex);
      const a = new Float64Array(nf);
      for (let q = 0; q < C.length; q++) if (limbs.includes(C[q].limb)) {
        const p = C[q].p, x = p[0] - at[0], y = p[1] - at[1], z = p[2] - at[2];
        a[3 * q] = -(dir[1] * z - dir[2] * y); a[3 * q + 1] = -(dir[2] * x - dir[0] * z); a[3 * q + 2] = -(dir[0] * y - dir[1] * x);
      }
      rows.push({ joint: name, axis, a, b: -(dir[0] * gx + (pull ? dir[1] * gy : 0) + dir[2] * gz), m0, m1 });
    });
  };

  const pel = { r: v3(P.pelvis.r), u: v3(P.pelvis.u), f: v3(P.pelvis.f) }, ch = { r: v3(P.chest.r), u: v3(P.chest.u), f: v3(P.chest.f) };
  const elbowFallback = norm(cross(mul(ch.u, -1), ch.f)), kneeFallback = norm(cross(pel.u, pel.f));
  if (!only || only[1] === 'h') joint('trunk', 'trunk', v3(P.lumbar), [{ m: Mu, com: cu }], ['lh', 'rh'],
    [norm(cross(pel.u, pel.f)), norm(cross(pel.u, pel.r)), pel.u]);
  for (const n of ['lh', 'rh']) if (!only || only === n) {
    const sh = v3(P.sh[n]), el = v3(P.el[n]), wr = v3(P.wr[n]), segs = byLimb[n];
    const h = norm(sub(el, sh)), side = n === 'rh' ? 1 : -1, [axes, own] = shoulder === 'ball' ? [ballAxes(ch, h, side), 1] : shoulderAxes(ch, h, side);
    joint('shoulder', `${n}.shoulder`, sh, segs, [n], axes, own);
    joint('elbow', `${n}.elbow`, el, segs.slice(1), [n],
      [hingeAxis(sub(el, sh), sub(wr, el), P.elAxis?.[n] ? v3(P.elAxis[n]) : elbowFallback)]);
  }
  for (const n of ['lf', 'rf']) if (!only || only === n) {
    const hp = v3(P.hip[n]), kn = v3(P.kn[n]), an = v3(P.an[n]), toe = v3(P.toe[n]), segs = byLimb[n];
    joint('hip', `${n}.hip`, hp, segs, [n], swingAxes(pel, norm(sub(kn, hp)), n === 'rf' ? 1 : -1));
    const kax = hingeAxis(sub(kn, hp), sub(an, kn), P.knAxis?.[n] ? v3(P.knAxis[n]) : kneeFallback);
    joint('knee', `${n}.knee`, kn, segs.slice(1), [n], [kax]);
    joint('ankle', `${n}.ankle`, an, segs.slice(2), [n], [hingeAxis(sub(toe, an), sub(an, kn), kax), mul(norm(sub(an, kn)), n === 'rf' ? 1 : -1)]);
  }
  if (C.some((c) => c.shoe)) for (const n of ['lf', 'rf']) if (!only || only === n) { // bent toes (contact.shoe, kernel/soles.ts). One row for each foot, at the end, as in flatStatics.js; zeros for a foot without a hold
    const q = C.findIndex((c) => c.limb === n && c.shoe), a = new Float64Array(nf), max = q >= 0 ? C[q].shoe.max : W; if (q >= 0) { const { sole, up } = P.footAx[n]; for (let k = 0; k < 3; k++) a[3 * q + k] = C[q].shoe.arm * (sole[k] - C[q].mu * up[k]); }
    rows.push({ joint: `${n}.toes`, axis: 'flex', a, b: 0, m0: max / W, m1: Infinity });
  }
  return rows;
}

const dotn = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += a[k] * b[k]; return s; };
const addTo = (a, s, b) => { for (let k = 0; k < a.length; k++) a[k] += s * b[k]; };

// Equilibrium E·f = e (ΣF = up, ΣM about the centre of mass = 0) → f = f0 + Z·y. null: no forces at these points can balance.
function eliminate(C, com, needs = null) { // needs = [ΣF, ΣM about com] the contacts have to give; default: carry the weight
  const nf = 3 * C.length;
  const Q = [], f0 = new Float64Array(nf);
  for (let i = 0; i < 6; i++) {
    const a = new Float64Array(nf);
    let b = needs ? needs[i] : i === 1 ? 1 : 0;
    for (let q = 0; q < C.length; q++) {
      if (i < 3) a[3 * q + i] = 1;
      else {
        const e = [0, 0, 0]; e[i - 3] = 1;
        const v = cross(e, sub(C[q].p, com));
        a[3 * q] = v[0]; a[3 * q + 1] = v[1]; a[3 * q + 2] = v[2];
      }
    }
    for (const [o, ob] of Q) { const t = dotn(a, o); addTo(a, -t, o); b -= t * ob; }
    const l = Math.sqrt(dotn(a, a));
    if (l < 1e-7) { if (Math.abs(b) > 1e-7) return null; continue; } // dependent row (contacts on one line)
    for (let k = 0; k < nf; k++) a[k] /= l;
    Q.push([a, b / l]);
    addTo(f0, b / l, a);
  }
  const Z = [], dim = nf - Q.length;
  // unit vectors made orthogonal to the rows; first only those with a clear remainder (well conditioned)
  for (const least of [0.2, 1e-3]) {
    for (let i = 0; i < nf && Z.length < dim; i++) {
      const z = new Float64Array(nf); z[i] = 1;
      for (let rep = 0; rep < 2; rep++) {
        for (const [o] of Q) addTo(z, -dotn(z, o), o);
        for (const o of Z) addTo(z, -dotn(z, o), o);
      }
      const l = Math.sqrt(dotn(z, z));
      if (l < least) continue;
      for (let k = 0; k < nf; k++) z[k] /= l;
      Z.push(z);
    }
  }
  return { f0, Z };
}

// Friction pyramids |f·t1| + |f·t2| ≤ μ f·n and hand caps f·n ≤ fmax, as unit rows c·y ≥ e
function inequalities(C, f0, Z, W, relax, P) {
  const n = Z.length, out = [];
  const push = (q, v, e) => {
    const c = new Array(n);
    let l = 0;
    for (let i = 0; i < n; i++) { const z = Z[i]; c[i] = z[3 * q] * v[0] + z[3 * q + 1] * v[1] + z[3 * q + 2] * v[2]; l += c[i] * c[i]; }
    l = Math.sqrt(l);
    const r = e - (f0[3 * q] * v[0] + f0[3 * q + 1] * v[1] + f0[3 * q + 2] * v[2]);
    if (l > 1e-12) out.push({ c: c.map((x) => x / l), e: r / l });
    else if (r > 1e-9) out.push({ c: c.fill(0), e: r }); // violated and no freedom left
  };
  for (let q = 0; q < C.length; q++) {
    const { n: nn, t1, t2, hand, fmax } = C[q], mu = C[q].mu * relax;
    if (C[q].hook) for (const v of hookCone(nn, t1, C[q].hook.edge, mu)) push(q, v, 0); else for (const s1 of [1, -1]) for (const s2 of [1, -1]) {
      push(q, [mu * nn[0] - s1 * t1[0] - s2 * t2[0], mu * nn[1] - s1 * t1[1] - s2 * t2[1], mu * nn[2] - s1 * t1[2] - s2 * t2[2]], 0);
    }
    if (hand && fmax) push(q, mul(nn, -1), (-fmax / W) * (relax > 2 ? 4 : 1));
  }
  for (const n of ['lf', 'rf']) { const q = C.findIndex((c) => c.limb === n && c.shoe); if (q < 0) continue; const { sole, up } = P.footAx[n], c = Same.cos(C[q].shoe.bend), s = Same.sin(C[q].shoe.bend), mu = C[q].mu * relax; push(q, add(mul(up, mu * c + s), mul(sole, mu * s - c)), 0); } // the hold presses on the sole (kernel/soles.ts)
  return out;
}

// Goldfarb & Idnani 1983: min ½ yᵀHy + g·y with c·y ≥ e (small dense problem, H positive definite). null = no solution.
function solveQP(H, g, iq) {
  const n = g.length, L = H.map((r) => r.slice());
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = L[i][j];
    for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-18)) : s / L[j][j];
  }
  const solveH = (b) => {
    const z = b.slice();
    for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) z[i] -= L[i][k] * z[k]; z[i] /= L[i][i]; }
    for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) z[i] -= L[k][i] * z[k]; z[i] /= L[i][i]; }
    return z;
  };
  const y = solveH(g.map((v) => -v)), act = [];
  for (let outer = 0; outer < 200; outer++) {
    let worst = -1e-10, wi = -1;
    for (let i = 0; i < iq.length; i++) {
      const s = dotn(iq[i].c, y) - iq[i].e;
      if (s < worst && !act.some((A) => A.i === i)) { worst = s; wi = i; }
    }
    if (wi < 0) return y;
    const np = iq[wi].c, gn = solveH(np);
    let up = 0;
    for (let inner = 0; inner < 100; inner++) {
      const q = act.length, r = q ? solveDense(act.map((A) => [...act.map((B) => dotn(A.np, B.gn)), dotn(A.np, gn)]), q) : [];
      const z = gn.slice();
      for (let i = 0; i < q; i++) addTo(z, -r[i], act[i].gn);
      let t1 = Infinity, drop = -1;
      for (let i = 0; i < q; i++) if (r[i] > 1e-11) { const t = act[i].u / r[i]; if (t < t1) { t1 = t; drop = i; } }
      const zn = dotn(z, np), full = zn > 1e-10 * dotn(np, gn) && dotn(np, np) > 0;
      const t2 = full ? -(dotn(np, y) - iq[wi].e) / zn : Infinity;
      if (!full && t1 === Infinity) return null;
      const t = Math.min(t1, t2);
      if (full) addTo(y, t, z);
      for (let i = 0; i < q; i++) act[i].u -= t * r[i];
      up += t;
      if (t === t2) { act.push({ i: wi, np, gn, u: up }); break; }
      act.splice(drop, 1);
    }
  }
  return null;
}
// Gaussian elimination with partial pivoting on an augmented q × (q+1) matrix
function solveDense(M, q) {
  for (let c = 0; c < q; c++) {
    let p = c;
    for (let k = c + 1; k < q; k++) if (Math.abs(M[k][c]) > Math.abs(M[p][c])) p = k;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-300;
    for (let k = c + 1; k < q; k++) { const f = M[k][c] / d; if (f) for (let j = c; j <= q; j++) M[k][j] -= f * M[c][j]; }
  }
  const x = new Array(q);
  for (let k = q - 1; k >= 0; k--) {
    let v = M[k][q];
    for (let j = k + 1; j < q; j++) v -= M[k][j] * x[j];
    x[k] = v / (M[k][k] || 1e-300);
  }
  return x;
}

// Piecewise quadratic minimum over y (flat arrays; along a line only one number per row)
// Nothing is remembered between two poses: the answer may not depend on what was asked before (needed for background workers).
function minimise(red, H0, g0, iq) {
  const n = g0.length, R = red.length, A = new Float64Array(R * n), b = new Float64Array(R), t = new Float64Array(R), td = new Float64Array(R), sg = new Uint8Array(R);
  for (let r = 0; r < R; r++) { const q = red[r]; b[r] = q.b; for (let i = 0; i < n; i++) A[r * n + i] = q.a[i]; }
  const at = (y, out) => { for (let r = 0; r < R; r++) { let s = b[r]; for (let i = 0; i < n; i++) s += A[r * n + i] * y[i]; out[r] = s; } };
  const value = (y, t) => {
    let s = 0;
    for (let i = 0; i < n; i++) { s += 2 * g0[i] * y[i]; const h = H0[i]; for (let j = 0; j < n; j++) s += h[j] * y[i] * y[j]; }
    for (let r = 0; r < R; r++) { const u = t[r] >= 0 ? t[r] / red[r].m0 : t[r] / red[r].m1; s += u * u; }
    return s;
  };
  for (let r = 0; r < R; r++) sg[r] = b[r] >= 0 ? 0 : 1;
  let y = null, best = Infinity; const tt = new Float64Array(R);
  for (let it = 0; it < MAX_SIGN_ITERATIONS; it++) {
    const H = H0.map((r) => r.slice()), g = g0.slice();
    for (let r = 0; r < R; r++) {
      const m = sg[r] ? red[r].m1 : red[r].m0, w = 1 / (m * m), o = r * n;
      for (let i = 0; i < n; i++) { const wa = w * A[o + i]; g[i] += wa * b[r]; const h = H[i]; for (let j = 0; j < n; j++) h[j] += wa * A[o + j]; }
    }
    const target = solveQP(H, g, iq);
    if (!target) return y; // (the constraints do not depend on the signs: this only happens in the first round)
    at(target, tt);
    if (!y) { y = target; t.set(tt); best = value(y, t); }
    else {
      const d = target.map((v, i) => v - y[i]); let s = 1, c0 = 0, c1 = 0;
      for (let r = 0; r < R; r++) td[r] = tt[r] - t[r];
      for (let i = 0; i < n; i++) { let h0 = g0[i], h1 = 0; const h = H0[i]; for (let j = 0; j < n; j++) { h0 += h[j] * y[j]; h1 += h[j] * d[j]; } c0 += h0 * d[i]; c1 += h1 * d[i]; }
      const slope = (s) => { let o = c0 + s * c1; for (let r = 0; r < R; r++) { const x = t[r] + s * td[r], m = x >= 0 ? red[r].m0 : red[r].m1; o += x * td[r] / (m * m); } return o; };
      if (slope(1) > 0) { // the minimum on the segment lies before the target: bisect the slope (the segment is feasible)
        let lo = 0, hi = 1;
        for (let k = 0; k < 40; k++) { s = (lo + hi) / 2; if (slope(s) > 0) hi = s; else lo = s; }
        s = lo;
      }
      const next = y.map((v, i) => v + s * d[i]), tn = new Float64Array(R); at(next, tn); const c = value(next, tn);
      if (!(c < best - 1e-13)) return y;
      y = next; t.set(tn); best = c;
    }
    let same = true; for (let r = 0; r < R; r++) if ((tt[r] >= 0 ? 0 : 1) !== sg[r]) { same = false; break; }
    if (same) return y; // the quadratic that was solved is the true cost at its own minimum
    for (let r = 0; r < R; r++) sg[r] = t[r] >= 0 ? 0 : 1;
  }
  return y;
}

// The same minimum with one extra unknown: every limit may be missed by `slack`, at a high price. → { y, slack }
const INSIDE = 1e-3, SLACK_PRICE = 1000; // body weights: room asked for, so that a path never ends a rounding error outside [assumption] · price per body weight [assumption: far above any joint cost]
function loosen(red, H0, g0, iq, room) {
  const n = g0.length, H = [...H0.map((r) => [...r, 0]), [...new Array(n).fill(0), 1]], rows = iq.map((q) => ({ c: [...q.c, 1], e: q.e + room })); rows.push({ c: [...new Array(n).fill(0), 1], e: 0 });
  const y = minimise(red.map((r) => ({ ...r, a: [...r.a, 0] })), H, [...g0, SLACK_PRICE], rows); return y && { y: y.slice(0, n), slack: Math.max(0, y[n]) };
}

// ---- the same solution for a pose that is almost the same: for slopes ----
// Per set of contacts fixed: the ways to change the forces without changing their sum and moment (Z), the directions of the limits, and f0 = part[0] + x · part[1] + z · part[2]
// for a centre of mass at (x, z). Near a solved pose the same limits stay active and every joint keeps the direction of its moment, so one small linear system is left.
export function forceSystem(body, contacts) {
  const W = body.mass * G, C = contacts.map((c) => { const n = norm(v3(c.n)); let a = c.t1 ? sub(v3(c.t1), mul(n, dot(v3(c.t1), n))) : null; if (!a || len(a) < 1e-6) a = Math.abs(n[1]) < 0.9 ? cross(n, [0, 1, 0]) : cross(n, [1, 0, 0]); a = norm(a); const hand = c.limb[1] === 'h'; return { limb: c.limb, p: v3(c.p), n, t1: a, t2: cross(n, a), mu: c.mu, hook: c.hook, shoe: c.shoe, hand, fmax: hand ? c.fmax ?? null : null, fref: hand ? c.fref ?? c.fmax ?? null : null }; });
  const o = C[0].p, at = (x, z) => eliminate(C, [o[0] + x, o[1], o[2] + z]), e = at(0, 0), ex = at(1, 0), ez = at(0, 1); if (!e || !ex || !ez) return null; // (contacts on one line: no fixed system)
  const nf = 3 * C.length, n = e.Z.length, w = new Float64Array(nf), H0 = [], part = [e.f0, ex.f0.map((x, k) => x - e.f0[k]), ez.f0.map((x, k) => x - e.f0[k])];
  for (let q = 0; q < C.length; q++) w[3 * q] = w[3 * q + 1] = w[3 * q + 2] = C[q].hand && C[q].fmax ? Same.sq(W / C[q].fref) : FOOT_EPS;
  for (let i = 0; i < n; i++) H0.push(e.Z.map((z) => { let s = 0; for (let k = 0; k < nf; k++) s += w[k] * e.Z[i][k] * z[k]; return s; }));
  return { C, W, Z: e.Z, part, o, w, H0, n, nf };
}
// → { rows, f, y, active, hold } of a solved pose, or null when there is no regular solution (then the caller uses solveForces for the differences too)
export function solveBase(sys, body, P, seg, { passive, strength }) {
  const rows = jointRows(body, P, seg, sys.C, strength, true, 'swing'), pas = passive ? passiveMoments(body, P, { strength, scale: passive }) : null; if (pas) takePassive(rows, pas, sys.W);
  const f0 = f0At(sys, seg.com), { Z, H0, n, nf, w } = sys, g0 = Z.map((z) => { let s = 0; for (let k = 0; k < nf; k++) s += w[k] * z[k] * f0[k]; return s; });
  const red = rows.map((r) => ({ a: Z.map((z) => dotn(r.a, z)), b: r.b + dotn(r.a, f0), m0: r.m0, m1: r.m1 })), iq = inequalities(sys.C, f0, Z, sys.W, 1, P), y = minimise(red, H0, g0, iq); if (!y) return null;
  let least = Infinity; const active = []; iq.forEach((q, i) => { const s = dotn(q.c, y) - q.e; if (s < least) least = s; if (s < 1e-7) active.push(i); });
  if (least < INSIDE && loosen([], H0.map((r, i) => r.map((_, j) => +(i === j))), y.map((x) => -x), iq, INSIDE).slack > 0) return null;
  if (active.length > n) return null; const f = Float64Array.from(f0); Z.forEach((z, i) => addTo(f, y[i], z));
  const sign = rows.map((r) => dotn(r.a, f) + r.b >= 0); return { rows, y, active, sign, redA: red.map((r) => r.a), u: squares(sys, rows, f, sign), shares: pas ? pas.shares : null };
}
const f0At = (sys, com) => { const x = com[0] - sys.o[0], z = com[2] - sys.o[2], [a, b, c] = sys.part, f = new Float64Array(sys.nf); for (let k = 0; k < f.length; k++) f[k] = a[k] + x * b[k] + z * c[k]; return f; };
const takePassive = (rows, pas, W) => { for (const q of pas.moments) { const r = rows.find((x) => x.joint === q.joint && x.axis === q.axis); if (r) r.b -= q.m / W; } };
const squares = (sys, rows, f, sign) => { const u = rows.map((r, i) => (dotn(r.a, f) + r.b) / (sign[i] ? r.m0 : r.m1)); for (let q = 0; q < sys.C.length; q++) if (sys.C[q].hand && sys.C[q].fmax) for (let k = 0; k < 3; k++) u.push(f[3 * q + k] * sys.W / sys.C[q].fref); return u; };
// The forces of a pose close to the one of `base` → { u, shares } (or null: singular). only = the one limb that differs
export function solveNear(sys, base, body, P, seg, { passive, strength }, only = null) {
  const own = jointRows(body, P, seg, sys.C, strength, true, 'swing', only), pas = passive ? passiveMoments(body, P, { strength, scale: passive }) : null; if (pas) takePassive(own, pas, sys.W);
  const { Z, n, nf, w, H0 } = sys; let rows = own, A = null; if (only) { const by = new Map(own.map((r) => [r.joint + r.axis, r])); rows = base.rows.map((r) => by.get(r.joint + r.axis) || r); A = rows.map((r, i) => (r === base.rows[i] ? base.redA[i] : Z.map((z) => dotn(r.a, z)))); } else A = rows.map((r) => Z.map((z) => dotn(r.a, z)));
  const f0 = f0At(sys, seg.com), q = base.active.length, size = n + q, M = Array.from({ length: size }, () => new Array(size + 1).fill(0));
  for (let i = 0; i < n; i++) { let s = 0; const z = Z[i]; for (let k = 0; k < nf; k++) s += w[k] * z[k] * f0[k]; M[i][size] = -s; for (let j = 0; j < n; j++) M[i][j] = H0[i][j]; }
  for (let r = 0; r < rows.length; r++) { const R = rows[r], m = base.sign[r] ? R.m0 : R.m1, k = 1 / (m * m), a = A[r], b = R.b + dotn(R.a, f0); for (let i = 0; i < n; i++) { const x = k * a[i], Mi = M[i]; Mi[size] -= x * b; for (let j = 0; j < n; j++) Mi[j] += x * a[j]; } }
  if (q) { const iq = inequalities(sys.C, f0, Z, sys.W, 1, P); for (let t = 0; t < q; t++) { const c = iq[base.active[t]]; for (let i = 0; i < n; i++) { M[n + t][i] = c.c[i]; M[i][n + t] = -c.c[i]; } M[n + t][size] = c.e; } }
  const y = solveDense(M, size), f = Float64Array.from(f0); for (let i = 0; i < n; i++) { if (!Number.isFinite(y[i]) || Math.abs(y[i]) > 1e3) return null; addTo(f, y[i], Z[i]); }
  return { u: squares(sys, rows, f, base.sign), shares: pas ? pas.shares : null };
}

// The accelerations of the segments together with the turn (rad/s²) of the whole body about its one contact, or about the line through its two, that leaves no moment there
function giveWay(p, segs, acc) {
  const r = segs.map((q) => sub(q.com, p[0])), M = [0, 0, 0], I = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  segs.forEach((q, i) => { const m = cross(r[i], [-acc[i][0] * q.m, (-G - acc[i][1]) * q.m, -acc[i][2] * q.m]), d = dot(r[i], r[i]); for (let j = 0; j < 3; j++) { M[j] += m[j]; for (let k = 0; k < 3; k++) I[j][k] += q.m * ((j === k ? d : 0) - r[i][j] * r[i][k]); } });
  let turn; if (p.length === 2) { const e = norm(sub(p[1], p[0])); turn = mul(e, dot(e, M) / dot(e, I.map((q) => dot(q, e)))); }
  else { const c = [cross(I[1], I[2]), cross(I[2], I[0]), cross(I[0], I[1])], det = dot(I[0], c[0]); turn = [0, 1, 2].map((j) => (c[0][j] * M[0] + c[1][j] * M[1] + c[2][j] * M[2]) / det); }
  return acc.map((a, i) => { const x = cross(turn, r[i]); return a.map((y, j) => y + x[j]); });
}

// body: { mass, height, sex }; P: pose as mass.js (+ elAxis, knAxis; + ang for passive / curves);
// contacts: [{ limb, p, n, t1?, mu, fmax? (N, hands: the cap), fref? (N, hands: the measure in the cost; default = fmax), hook? { pull, arm (m), max (N·m) } (foot: toes over an edge) }]
// opts: fmax (N, for hand contacts without their own), passive, curves, strength (strengthOf(body)),
//       acc (accelerations of the segments: the body in motion),
//       relax (≥ 1: μ × relax and from 2 on the hand cap × 4; for a graded penalty when there is no equilibrium [assumption]).
// Result { ok: true, effort = joints + hands, joints, hands (both cost terms), F (N per limb), tau, util (joint → axis),
//          tooWeak (joints above 100 % although the forces may be divided in any way), maxJoint: { name, util }, share: { hands, feet } (part of the weight carried), discomfort (passive on), W, com }
//        or { ok: false, W, com }.
let oldWay = false; export const setOldWay = (x) => { oldWay = x; }; // (only for the comparison in tools/slopeTest.mjs)
export function solveForces(body, P, contacts, { fmax = null, passive = false, curves = false, strength = strengthOf(body), relax = 1, light = false, elastic = false, shoulder = 'swing', seg = segmentsOf(body, P), acc = null, pas = null } = {}) {
  if (!acc && (!elastic || (light && !oldWay))) return solveFlat(body, P, contacts, { fmax, passive, curves, strength, relax, light, elastic, shoulder, seg, pas }); // the same calculation on flat lists of numbers, faster (flatStatics.js)
  const W = seg.M * G;
  const C = contacts.map((c) => {
    const n = norm(v3(c.n));
    let a = c.t1 ? sub(v3(c.t1), mul(n, dot(v3(c.t1), n))) : null;
    if (!a || len(a) < 1e-6) a = Math.abs(n[1]) < 0.9 ? cross(n, [0, 1, 0]) : cross(n, [1, 0, 0]);
    a = norm(a);
    const hand = c.limb[1] === 'h';
    return { limb: c.limb, p: v3(c.p), n, t1: a, t2: cross(n, a), mu: c.mu, hook: c.hook, shoe: c.shoe, hand, fmax: hand ? c.fmax ?? fmax : null, fref: hand ? c.fref ?? c.fmax ?? fmax : null };
  });
  const fail = { ok: false, W, com: seg.com };
  // acc = [acceleration (m/s²) of every segment, in the order of seg.segs]: the body in motion. A segment then pulls with m·(g − a) instead of m·g (d'Alembert); its own turning is left out (point masses)
  // ONE OR TWO CONTACTS cannot hold a turn about the point or the line through them: what the moving limbs ask there, the body gives way to by turning as a whole about it, like a pendulum (giveWay).
  if (acc && C.length < 3) acc = giveWay(C.map((c) => c.p), seg.segs, acc);
  let pull = null, needs = null; if (acc) { pull = new Map(seg.segs.map((q, i) => [q, [-acc[i][0], -G - acc[i][1], -acc[i][2]].map((x) => x * q.m / W)])); needs = [0, 0, 0, 0, 0, 0]; for (const [q, w] of pull) { const m = cross(sub(q.com, seg.com), w); for (let i = 0; i < 3; i++) { needs[i] -= w[i]; needs[3 + i] -= m[i]; } } }
  const eq = eliminate(C, seg.com, needs);
  if (!eq) return fail;
  const { f0, Z } = eq, nf = 3 * C.length, n = Z.length;

  const rows = jointRows(body, P, seg, C, strength, curves, shoulder, null, pull);
  if (passive) {
    pas ||= passiveMoments(body, P, { strength, scale: passive === true ? {} : passive });
    for (const q of pas.moments) {
      const r = rows.find((x) => x.joint === q.joint && x.axis === q.axis);
      r.b -= q.m / W; // muscle = needed − passive
    }
  }

  const w = new Float64Array(nf);
  for (let q = 0; q < C.length; q++) {
    const k = C[q].hand && C[q].fmax ? Same.sq(W / C[q].fref) : FOOT_EPS;
    w[3 * q] = w[3 * q + 1] = w[3 * q + 2] = k;
  }
  const H0 = [], g0 = new Array(n).fill(0);
  for (let i = 0; i < n; i++) H0.push(new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) { let s = 0; for (let k = 0; k < nf; k++) s += w[k] * Z[i][k] * Z[j][k]; H0[i][j] = H0[j][i] = s; }
    for (let k = 0; k < nf; k++) g0[i] += w[k] * Z[i][k] * f0[k];
  }
  const red = rows.map((r) => ({ a: Z.map((z) => dotn(r.a, z)), b: r.b + dotn(r.a, f0), m0: r.m0, m1: r.m1 }));
  const iq = inequalities(C, f0, Z, W, relax, P); let y = minimise(red, H0, g0, iq), slack = 0;
  if (elastic) { // how far from balanced, as a number with a slope: the path search needs a way back
    let least = Infinity; if (y) for (const q of iq) least = Math.min(least, dotn(q.c, y) - q.e);
    if (!y) { const q = loosen(red, H0, g0, iq, 0); if (!q) return fail; y = q.y; slack = q.slack + INSIDE; }
    else if (least < INSIDE) slack = loosen([], H0.map((r, i) => r.map((_, j) => +(i === j))), y.map((x) => -x), iq, INSIDE).slack; // is there a division with some room everywhere?
  }
  if (!y) return fail;

  const f = Float64Array.from(f0);
  if (light) { // the search only needs the cost
    Z.forEach((z, i) => addTo(f, y[i], z)); let j = 0, h = 0;
    for (let q = 0; q < C.length; q++) if (C[q].hand && C[q].fmax) h += (f[3 * q] * f[3 * q] + f[3 * q + 1] * f[3 * q + 1] + f[3 * q + 2] * f[3 * q + 2]) * Same.sq(W / C[q].fref);
    for (const r of rows) { const t = dotn(r.a, f) + r.b, u = t >= 0 ? t / r.m0 : t / r.m1; j += u * u; }
    const out = { ok: true, effort: j + h, joints: j, hands: h, discomfort: pas ? pas.discomfort : 0 };
    if (elastic) { // the cost as a sum of squares, and what is missing for equilibrium (≤ 0 = balanced with room to spare, in body weights)
      const u = []; for (const r of rows) { const t = dotn(r.a, f) + r.b; u.push(t >= 0 ? t / r.m0 : t / r.m1); }
      for (let q = 0; q < C.length; q++) if (C[q].hand && C[q].fmax) for (let k = 0; k < 3; k++) u.push(f[3 * q + k] * W / C[q].fref);
      out.u = u; out.unbalance = slack - INSIDE; out.shares = pas ? pas.shares : null;
    }
    return out;
  }
  Z.forEach((z, i) => addTo(f, y[i], z));
  const F = {}, share = { hands: 0, feet: 0 };
  let handCost = 0;
  C.forEach((c, q) => {
    const fi = [f[3 * q], f[3 * q + 1], f[3 * q + 2]];
    F[c.limb] = mul(fi, W);
    share[c.hand ? 'hands' : 'feet'] += fi[1];
    if (c.hand && c.fmax) handCost += dot(fi, fi) * Same.sq(W / c.fref);
  });
  const tau = {}, util = {};
  let jointCost = 0;
  const maxJoint = { name: null, util: 0 };
  for (const r of rows) {
    const t = dotn(r.a, f) + r.b, u = t >= 0 ? t / r.m0 : t / r.m1;
    (tau[r.joint] ||= {})[r.axis] = t * W;
    (util[r.joint] ||= {})[r.axis] = u;
    jointCost += u * u;
    if (Math.abs(u) > maxJoint.util) { maxJoint.util = Math.abs(u); maxJoint.name = `${r.joint}.${r.axis}`; }
  }
  // More than 100 % somewhere: is there another division of the forces with every joint within its strength? tooWeak = the overloaded joints when there is none
  let tooWeak = [];
  if (maxJoint.util > 1) {
    const cap = red.flatMap((r) => [[-1, r.b - r.m0], [1, -r.m1 - r.b]].map(([s, e]) => { const l = Math.sqrt(dotn(r.a, r.a)); return l > 1e-12 ? { c: r.a.map((x) => s * x / l), e: e / l } : { c: r.a.map(() => 0), e: e > 1e-9 ? e : -1 }; }));
    if (!minimise(red, H0, g0, [...iq, ...cap])) tooWeak = Object.entries(util).flatMap(([j, q]) => Object.entries(q).filter(([, u]) => Math.abs(u) > 1).map(([a]) => `${j}.${a}`));
  }
  return { ok: true, tooWeak, effort: jointCost + handCost, joints: jointCost, hands: handCost, F, tau, util, maxJoint, share,
    discomfort: pas ? pas.discomfort : 0, W, com: seg.com };
}
