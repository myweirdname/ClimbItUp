// Static equilibrium of a climbing pose: which contact forces hold the body still, and what that asks of every joint (step 0c:
// a MEASURE only – nothing in the game uses it yet). Pure arithmetic, no three.js (browser and Node).
//
// Method:
//  - Equilibrium with friction cones: the contact forces must carry the weight (ΣF = 0, ΣM = 0) and each must lie in its friction
//    cone (Bretl & Lall, IEEE T-RO 24(4), 2008). Cone = pyramid with 4 edges |f·t1| + |f·t2| ≤ μ·(f·n) (inscribed: never claims
//    friction that is not there). Hands also have a cap f·n ≤ fmax.
//  - With 3–4 contacts the forces are not unique; the body is assumed to pick the least effort (static optimisation, Crowninshield &
//    Brand, J Biomech 14, 1981, here with n = 2 and joints instead of muscles – ASSUMPTION): minimise
//        Σ_joints,axes (τ / τmax,direction)² + Σ_hands (|f| / fref)²        (+ ε·|f_foot|² only to make the answer unique)
//    with τmax per direction from strength.js (flexion and extension differ). Split per axis as τ = τmax+·u+ − τmax−·u−, u± ≥ 0
//    → a convex quadratic programme with a diagonal Hessian, solved exactly with the dual active-set method of Goldfarb & Idnani
//    (Math. Programming 27, 1983) – qp() below. Infeasible (no equilibrium within the cones) is detected by the method itself.
//  - Joint moment = what the joint's muscles must deliver: minus the moment of all external forces (contacts + gravity) on the
//    distal part about the joint centre. No Jacobian needed. Axes: shoulder and hip in the chest / pelvis frame (flexion/extension,
//    ab/adduction, rotation about the upper arm / thigh), elbow / knee / ankle = hinge (the other components are carried by
//    ligaments and bone: reported as `passive`, not in the cost), lumbar joint = 3 axes in the pelvis frame.
//
// Use: statics(body, P, contacts, opts) – P as in mass.js, contacts = [{ limb: 'lh'|'rh'|'lf'|'rf', p, n, t1?, mu, fmax? (N, the cap), fref? (N, the measure in the cost; default = fmax) }],
// opts = { strength (strengthOf(body)), g: [0, −9.81, 0], eps }. Result: { ok, f, tau, util, effort, parts, share, ... } or
// { ok: false, why }.
import * as Same from '../sameMath.js';
import { v3, add, sub, mul, dot, cross, len, norm, lerp, segmentsOf } from './mass.js';
import { strengthOf, G as G0 } from './strength.js';

const HANDS = ['lh', 'rh'], FEET = ['lf', 'rf'];
const sideSign = (n) => (n[0] === 'r' ? 1 : -1);

// ---------------------------------------------------------------------------------------------------------------------------
// Convex QP:  min ½ xᵀ diag(g) x   s.t.  aᵢ·x = bᵢ (eq),  aᵢ·x ≥ bᵢ (ineq).  g > 0. Dual active set (Goldfarb & Idnani 1983):
// start at the unconstrained minimum x = 0, add the most violated constraint, step in primal and dual space, drop a constraint
// whose multiplier would turn negative. Every step re-solves the small system of the active set (n ≤ ~60: cheap enough here).
// Returns { ok, x, active: [{ i, eq, u }], iters } or { ok: false, why }.
export function qp(g, eq, iq, { tol = 1e-9, maxIter = 1000 } = {}) {
  const n = g.length, gi = g.map((v) => 1 / v);
  const cons = [];
  for (const c of eq) cons.push({ a: c.a, b: c.b, eq: true });
  for (const c of iq) cons.push({ a: c.a, b: c.b, eq: false });
  for (const c of cons) { // unit rows: one tolerance for all
    const l = Same.size(c.a);
    if (l < 1e-14) { c.zero = true; continue; }
    c.a = c.a.map((v) => v / l); c.b /= l;
  }
  const x = new Float64Array(n);
  // active set: { c, s: ±1 (an equality may be flipped), u, nv: signed normal, gn: G⁻¹·nv }; B = Nᵀ G⁻¹ N kept up to date
  const act = [], B = [];
  const slack = (c, s = 1) => { let v = 0; for (let k = 0; k < n; k++) v += c.a[k] * x[k]; return s * (v - c.b); };
  const dotn = (a, b) => { let v = 0; for (let k = 0; k < n; k++) v += a[k] * b[k]; return v; };
  let iters = 0;
  // direction for adding normal np: z (primal), r (dual, one per active)
  const step = (np, w) => {
    const q = act.length;
    const rhs = act.map((A) => dotn(A.nv, w));
    const r = solve(B, rhs);
    const z = Float64Array.from(w);
    for (let i = 0; i < q; i++) { const gn = act[i].gn, ri = r[i]; for (let k = 0; k < n; k++) z[k] -= ri * gn[k]; }
    return { z, r };
  };
  const push = (c, s, u, np, w) => {
    const row = act.map((A) => dotn(A.nv, w));
    for (let i = 0; i < B.length; i++) B[i].push(row[i]);
    row.push(dotn(np, w)); B.push(row);
    act.push({ c, s, u, nv: np, gn: w }); c.active = true;
  };
  const drop = (k) => {
    act[k].c.active = false; act.splice(k, 1);
    B.splice(k, 1); for (const row of B) row.splice(k, 1);
  };
  const addCon = (c, isEq) => {
    let s = 1, sp = slack(c);
    if (isEq) { if (Math.abs(sp) <= tol) sp = 0; else if (sp > 0) { s = -1; sp = -sp; } }
    const np = Float64Array.from(c.a, (v) => v * s), w = Float64Array.from(np, (v, k) => v * gi[k]);
    const wn = dotn(np, w);
    let up = 0;
    for (;;) {
      if (++iters > maxIter) return 'maxIter';
      const { z, r } = step(np, w);
      let t1 = Infinity, k = -1;
      for (let i = 0; i < act.length; i++) {
        if (act[i].c.eq || r[i] <= tol) continue;
        const t = act[i].u / r[i];
        if (t < t1) { t1 = t; k = i; }
      }
      const zn = dotn(z, np);
      const full = zn > 1e-10 * wn; // relative: z = 0 means n_p depends on the active normals
      const t2 = full ? -sp / zn : Infinity;
      if (!full && isEq && sp === 0) return 'ok'; // redundant equality, already satisfied
      if (!full && t1 === Infinity) return 'infeasible';
      const t = Math.min(t1, t2);
      if (full) for (let j = 0; j < n; j++) x[j] += t * z[j];
      for (let i = 0; i < act.length; i++) act[i].u -= t * r[i];
      up += t;
      sp = slack(c, s);
      if (t === t2) { push(c, s, up, np, w); return 'ok'; }
      drop(k); // a multiplier reached 0: drop that constraint and continue with the same one
    }
  };
  for (const c of cons) if (c.eq) {
    if (c.zero) { if (Math.abs(c.b) > tol) return { ok: false, why: 'inconsistent equality' }; continue; }
    const st = addCon(c, true);
    if (st !== 'ok') return { ok: false, why: st };
  }
  for (;;) {
    let worst = null, ws = -tol;
    for (const c of cons) {
      if (c.eq || c.zero || c.active) continue;
      const s = slack(c);
      if (s < ws) { ws = s; worst = c; }
    }
    if (!worst) break;
    const st = addCon(worst, false);
    if (st !== 'ok') return { ok: false, why: st };
  }
  return { ok: true, x: Array.from(x), iters, active: act.map((A) => ({ i: cons.indexOf(A.c), eq: A.c.eq, u: A.u * A.s, a: A.c.a, b: A.c.b })) };
}

// Gaussian elimination with partial pivoting (small dense systems)
function solve(A, b) {
  const q = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < q; c++) {
    let p = c;
    for (let r = c + 1; r < q; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-300;
    for (let r = c + 1; r < q; r++) { const f = M[r][c] / d; if (f) for (let k = c; k <= q; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(q).fill(0);
  for (let r = q - 1; r >= 0; r--) { let v = M[r][q]; for (let k = r + 1; k < q; k++) v -= M[r][k] * x[k]; x[r] = v / (M[r][r] || 1e-300); }
  return x;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Joint axes of a pose. Each axis: { joint, name, dir, pos: name of the strength for τ > 0, neg: for τ < 0 }.
// Positive directions are defined by the movement itself (a rotation about axis a turns v towards a × v), so they do not depend
// on the handedness of the body frames (r = anatomical right, u = up, f = front; that frame is left-handed in a right-handed world):
//  - shoulder/hip flexion: the axis that turns "down" (−u) towards "front" (f); abduction: turns −u towards "out" (side·r);
//    internal rotation: about the long axis, sign such that with the limb hanging the front (f) turns towards medial (−side·r);
//  - elbow/knee flexion: proximal × distal direction (the distal part folds back); plantar flexion: toe direction × shank direction;
//  - lumbar flexion: turns u towards f; lateral bending: turns u towards r; rotation: about u (symmetric strength).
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
  return { flex, abd, rot: mul(h, irSign) };
}
// Hip axes: the axes of the hanging leg carried along by the shortest turn from "down" to h (swing without twist: Baerlocher & Boulic 2001).
// Smooth everywhere except straight up; ballAxes jumps where the bone points as far sideways as forwards.
function swingAxes(frame, h, side) {
  const r = v3(frame.r), u = v3(frame.u), f = v3(frame.f), down = mul(u, -1);
  const fRef = norm(cross(down, f)), aRef = norm(cross(down, mul(r, side)));
  const irSign = Math.sign(dot(cross(f, mul(r, -side)), down)) || 1;
  const k = 1 / Math.max(1e-6, 1 + dot(down, h)), carry = (a) => norm(sub(a, mul(add(down, h), dot(a, h) * k)));
  return { flex: carry(fRef), abd: carry(aRef), rot: mul(h, irSign) };
}
function hingeAxis(dProx, dDist, fallback) {
  const c = cross(dProx, dDist);
  return len(c) > 0.05 * len(dProx) * len(dDist) ? norm(c) : norm(fallback);
}

function jointsOf(P, seg) {
  const p = v3, J = [];
  const pel = { r: v3(P.pelvis.r), u: v3(P.pelvis.u), f: v3(P.pelvis.f) }, ch = { r: v3(P.chest.r), u: v3(P.chest.u), f: v3(P.chest.f) };
  const upper = seg.segs.filter((s) => s.group === 'upper');
  const limbSegs = (n, parts) => seg.segs.filter((s) => s.limb === n && parts.includes(s.part));
  const elbowFallback = norm(cross(mul(ch.u, -1), ch.f)), kneeFallback = norm(cross(pel.u, pel.f));
  J.push({ name: 'trunk', at: p(P.lumbar), segs: upper, limbs: HANDS, axes: [
    { name: 'flex', dir: norm(cross(pel.u, pel.f)), pos: ['trunk', 'flex'], neg: ['trunk', 'ext'] },
    { name: 'lat', dir: norm(cross(pel.u, pel.r)), pos: ['trunk', 'lat'], neg: ['trunk', 'lat'] },
    { name: 'rot', dir: pel.u, pos: ['trunk', 'rot'], neg: ['trunk', 'rot'] }] });
  for (const n of HANDS) {
    const sh = p(P.sh[n]), el = p(P.el[n]), wr = p(P.wr[n]), sd = sideSign(n);
    const b = ballAxes(ch, norm(sub(el, sh)), sd);
    J.push({ name: `${n}.shoulder`, at: sh, segs: limbSegs(n, ['upperArm', 'forearm', 'hand']), limbs: [n], axes: [
      { name: 'flex', dir: b.flex, pos: ['shoulder', 'flex'], neg: ['shoulder', 'ext'] },
      { name: 'abd', dir: b.abd, pos: ['shoulder', 'abd'], neg: ['shoulder', 'add'] },
      { name: 'rot', dir: b.rot, pos: ['shoulder', 'ir'], neg: ['shoulder', 'er'] }] });
    const ax = hingeAxis(sub(el, sh), sub(wr, el), P.elAxis?.[n] ? v3(P.elAxis[n]) : elbowFallback);
    J.push({ name: `${n}.elbow`, at: el, segs: limbSegs(n, ['forearm', 'hand']), limbs: [n], hinge: true, axes: [
      { name: 'flex', dir: ax, pos: ['elbow', 'flex'], neg: ['elbow', 'ext'] }] });
  }
  for (const n of FEET) {
    const hp = p(P.hip[n]), kn = p(P.kn[n]), an = p(P.an[n]), toe = p(P.toe[n]), sd = sideSign(n);
    const b = swingAxes(pel, norm(sub(kn, hp)), sd);
    J.push({ name: `${n}.hip`, at: hp, segs: limbSegs(n, ['thigh', 'shank', 'foot']), limbs: [n], axes: [
      { name: 'flex', dir: b.flex, pos: ['hip', 'flex'], neg: ['hip', 'ext'] },
      { name: 'abd', dir: b.abd, pos: ['hip', 'abd'], neg: ['hip', 'add'] },
      { name: 'rot', dir: b.rot, pos: ['hip', 'ir'], neg: ['hip', 'er'] }] });
    const kax = hingeAxis(sub(kn, hp), sub(an, kn), P.knAxis?.[n] ? v3(P.knAxis[n]) : kneeFallback);
    J.push({ name: `${n}.knee`, at: kn, segs: limbSegs(n, ['shank', 'foot']), limbs: [n], hinge: true, axes: [
      { name: 'flex', dir: kax, pos: ['knee', 'flex'], neg: ['knee', 'ext'] }] });
    const aax = hingeAxis(sub(toe, an), sub(an, kn), kax);
    J.push({ name: `${n}.ankle`, at: an, segs: limbSegs(n, ['foot']), limbs: [n], hinge: true, axes: [
      { name: 'plantar', dir: aax, pos: ['ankle', 'plantar'], neg: ['ankle', 'dorsi'] },
      { name: 'turn', dir: mul(norm(sub(an, kn)), sd), pos: ['ankle', 'turn'], neg: ['ankle', 'turn'] }] });
  }
  return J;
}

// tangent of a contact: given t1, or any unit vector ⊥ n
function tangents(n, t1) {
  let a = t1 ? sub(t1, mul(n, dot(t1, n))) : null;
  if (!a || len(a) < 1e-6) a = Math.abs(n[1]) < 0.9 ? cross(n, [0, 1, 0]) : cross(n, [1, 0, 0]);
  a = norm(a);
  return [a, cross(n, a)];
}

// ---------------------------------------------------------------------------------------------------------------------------
export function statics(body, P, contacts, { strength = strengthOf(body), g = [0, -G0, 0], eps = 1e-6 } = {}) {
  const seg = segmentsOf(body, P), gv = v3(g), gl = len(gv), W = seg.M * gl;
  const up = mul(gv, -1 / gl);
  const C = contacts.map((c) => {
    const n = norm(v3(c.n)), [t1, t2] = tangents(n, c.t1 && v3(c.t1));
    return { ...c, p: v3(c.p), n, t1, t2, hand: c.limb[1] === 'h' };
  });
  const joints = jointsOf(P, seg);
  const axes = [];
  for (const j of joints) for (const a of j.axes) {
    const smax = [strength[a.pos[0]][a.pos[1]], strength[a.neg[0]][a.neg[1]]];
    axes.push({ joint: j, ...a, max: smax });
  }
  const nf = 3 * C.length, nx = nf + 2 * axes.length;
  const g2 = new Array(nx).fill(2); // u±: cost u² → ½·2·u²
  C.forEach((c, i) => {
    const fm = c.hand && c.fmax ? (c.fref ?? c.fmax) / W : null;
    for (let k = 0; k < 3; k++) g2[3 * i + k] = fm ? 2 / (fm * fm) : 2 * eps;
  });
  const row = () => new Array(nx).fill(0);
  const eq = [], iq = [];
  // ΣF: Σ f̂ = up (forces in units of body weight)
  for (let k = 0; k < 3; k++) { const a = row(); C.forEach((c, i) => { a[3 * i + k] = 1; }); eq.push({ a, b: up[k] }); }
  // ΣM about the centre of mass: Σ (p − com) × f̂ = 0  → component k: f̂ · (e_k × r)
  for (let k = 0; k < 3; k++) {
    const e = [0, 0, 0]; e[k] = 1;
    const a = row();
    C.forEach((c, i) => { const v = cross(e, sub(c.p, seg.com)); for (let m = 0; m < 3; m++) a[3 * i + m] = v[m]; });
    eq.push({ a, b: 0 });
  }
  // joint axes: τ = a·M_J, M_J = −Σ_distal (r × F); in units of W: (τmax+/W)u+ − (τmax−/W)u− + Σ_c (a × r_c)·f̂_c = −a·Mg/W
  const grav = new Map();
  for (const j of joints) {
    let Mg = [0, 0, 0];
    for (const s of j.segs) Mg = add(Mg, cross(sub(s.com, j.at), mul(gv, s.m)));
    grav.set(j, Mg);
  }
  axes.forEach((ax, q) => {
    const a = row(), j = ax.joint;
    C.forEach((c, i) => {
      if (!j.limbs.includes(c.limb)) return;
      const v = cross(ax.dir, sub(c.p, j.at));
      for (let m = 0; m < 3; m++) a[3 * i + m] = v[m];
    });
    a[nf + 2 * q] = ax.max[0] / W; a[nf + 2 * q + 1] = -ax.max[1] / W;
    eq.push({ a, b: -dot(ax.dir, grav.get(j)) / W });
  });
  // cones (pyramid, 4 edges) and hand caps
  C.forEach((c, i) => {
    for (const s1 of [1, -1]) for (const s2 of [1, -1]) {
      const a = row();
      for (let m = 0; m < 3; m++) a[3 * i + m] = c.mu * c.n[m] - s1 * c.t1[m] - s2 * c.t2[m];
      iq.push({ a, b: 0 });
    }
    if (c.hand && c.fmax) { const a = row(); for (let m = 0; m < 3; m++) a[3 * i + m] = -c.n[m]; iq.push({ a, b: -c.fmax / W }); }
  });
  for (let k = nf; k < nx; k++) { const a = row(); a[k] = 1; iq.push({ a, b: 0 }); }

  const sol = qp(g2, eq, iq);
  if (!sol.ok) return { ok: false, why: sol.why, W, com: seg.com, M: seg.M };
  const x = sol.x;
  // The active-set solver can stop on a dependent constraint with an answer that does not meet the equations: then there is no equilibrium
  const sum = (r) => { let t = 0; for (let k = 0; k < nx; k++) t += r.a[k] * x[k]; return t; };
  if (eq.some((r) => !(Math.abs(sum(r) - r.b) < 1e-6)) || iq.some((r) => !(sum(r) - r.b > -1e-6))) return { ok: false, why: 'solver', W, com: seg.com, M: seg.M };
  const f = {}, tau = {}, util = {}, passive = {};
  let handCost = 0, jointCost = 0, handUp = 0, footUp = 0, maxUtil = 0, maxAt = null;
  C.forEach((c, i) => {
    const fi = [x[3 * i], x[3 * i + 1], x[3 * i + 2]];
    f[c.limb] = mul(fi, W);
    if (c.hand && c.fmax) handCost += dot(fi, fi) / Same.sq((c.fref ?? c.fmax) / W);
    if (c.hand) handUp += dot(fi, up); else footUp += dot(fi, up);
  });
  axes.forEach((ax, q) => {
    const up_ = x[nf + 2 * q], un = x[nf + 2 * q + 1], t = ax.max[0] * up_ - ax.max[1] * un;
    (tau[ax.joint.name] ||= {})[ax.name] = t;
    const u = t >= 0 ? t / ax.max[0] : t / ax.max[1];
    (util[ax.joint.name] ||= {})[ax.name] = u;
    jointCost += u * u;
    if (Math.abs(u) > maxUtil) { maxUtil = Math.abs(u); maxAt = `${ax.joint.name}.${ax.name}`; }
  });
  // full moment vector per hinge joint: the part outside the hinge axis is carried passively (information)
  for (const j of joints) if (j.hinge) {
    let Mx = mul(grav.get(j), -1);
    for (const c of C) if (j.limbs.includes(c.limb)) Mx = sub(Mx, cross(sub(c.p, j.at), f[c.limb]));
    const a = j.axes[0].dir;
    passive[j.name] = len(sub(Mx, mul(a, dot(Mx, a))));
  }
  return {
    ok: true, W, M: seg.M, com: seg.com, f, tau, util, passive, maxUtil, maxAt,
    effort: jointCost + handCost, parts: { joints: jointCost, hands: handCost },
    share: { hands: handUp, feet: footUp }, // vertical (against gravity) part of the weight carried by hands / feet
    iters: sol.iters,
    _qp: { g: g2, eq, iq, sol }, // for the KKT check in tools/staticsTest.js
  };
}

// Joint moment computed from the OTHER side (proximal part: everything not distal of the joint) – must equal the distal answer
// (Newton's third law); only for tools/staticsTest.js.
export function proximalMoment(body, P, contacts, res, jointName) {
  const seg = segmentsOf(body, P), gv = [0, -G0, 0];
  const j = jointsOf(P, seg).find((q) => q.name === jointName);
  const distal = new Set(j.segs);
  let M = [0, 0, 0];
  for (const s of seg.segs) if (!distal.has(s)) M = add(M, cross(sub(s.com, j.at), mul(gv, s.m)));
  for (const c of contacts) if (!j.limbs.includes(c.limb)) M = add(M, cross(sub(v3(c.p), j.at), res.f[c.limb]));
  // the proximal part feels −M_J; so M_J = +(moment of external forces on the proximal part)
  return { M, axes: j.axes.map((a) => ({ name: a.name, tau: dot(a.dir, M) })) };
}
export { lerp };
