// Step 0c: tests of the static-equilibrium measure (src/body/mass.js, strength.js, statics.js) – unit tests with hand-calculated
// answers and the checks against climbing research. A MEASURE only: nothing in the game uses statics yet.
// The choices (strength tables, body data, μ, fmax, the bands) were fixed BEFORE these tests (notes 0c-vooraf.md): when a check
// fails it is reported, not tuned.
//
//   Browser console:  T = await import('/tools/staticsTest.js'); r = T.run(); T.report(r)
//   (r = T.run({ sens: false, variants: false }) = without the slow parts)
//   Node (with a stub for 'three', see the notes):  node --import <loader> tools/staticsTest.js
//
// Poses are built here with a small stand-alone builder on Erika's skeleton (reachData.js: torso points and segment lengths from the
// T-pose): pelvis position/tilt, spine flexion, elbow and knee direction; arms and legs by two-link IK. Panel frame: x = right
// (the climber faces the wall), y = up along the panel, d = out of the panel towards the climber; angle a > 0 = overhang.
import { BODIES, THICK } from '../src/bodies.js';
import { REACH_DATA } from '../src/reachData.js';
import { strengthOf, FMAX_BW, MU, G } from '../src/body/strength.js';
import { statics, qp, proximalMoment } from '../src/body/statics.js';
import { lumbarFraction, segmentsOf, add, sub, mul, dot, cross, len, norm, lerp } from '../src/body/mass.js';

const D = Math.PI / 180;
const KEY = 'ErikaArcher.glb';

// ---------------------------------------------------------------------------------------------------------------- geometry
const rot = (v, k, a) => { // Rodrigues: v about unit axis k by a
  const c = Math.cos(a), s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
};
export function panel(aDeg) {
  const a = aDeg * D;
  const X = [1, 0, 0], U = [0, Math.cos(a), Math.sin(a)], N = [0, -Math.sin(a), Math.cos(a)];
  return { a: aDeg, X, U, N, at: (x, y, d) => add(add(mul(X, x), mul(U, y)), mul(N, d)), dist: (p) => dot(p, N) };
}
// Skeleton of a body: T-pose torso points relative to the hip bone ([out, up, front]), segment lengths, thicknesses
export function skeleton(key = KEY) {
  const R = REACH_DATA[key], b = BODIES[key], t = R.torso;
  const arm = R.arm || REACH_DATA[R.like].arm, leg = R.leg || REACH_DATA[R.like].leg;
  const T = THICK[key];
  const abs0 = (v) => [Math.abs(v[0]), v[1], v[2]];
  return { key, body: b, hip: abs0(t.hip), sh: abs0(t.sh), chest: abs0(t.chest), head: abs0(t.head),
    arm: [arm.l1, arm.l2], leg: [leg.l1, leg.l2], thick: T };
}
const WRIST = [0, -0.07, 0.03], ANKLE = [0, 0.07, 0.14]; // [x, y, d] from the grip point / toe (ASSUMPTION, notes §3)

// two-link IK: root R, target T, lengths, bulge direction q (⊥ part used); returns { mid, axis, miss } – out of reach: the limb
// is straight towards the target and miss = how far it falls short (m; the search treats it as a penalty, a result needs miss 0)
function ik(R, T, l1, l2, q) {
  const v = sub(T, R), d = len(v);
  const e = mul(v, 1 / d), qq = norm(sub(q, mul(e, dot(q, e))));
  const dd = Math.min(l1 + l2 - 1e-9, Math.max(Math.abs(l1 - l2) + 1e-9, d));
  const c = (l1 * l1 + dd * dd - l2 * l2) / (2 * l1 * dd), s = Math.sqrt(Math.max(0, 1 - c * c));
  return { mid: add(R, add(mul(e, l1 * c), mul(qq, l1 * s))), axis: norm(cross(qq, e)), miss: Math.abs(d - dd) };
}

// Pose from parameters. prm: { X: [x, y, d] hip bone (panel), pitch (+ = top away from the wall), yaw, roll, spine (+ = chest
// forward), arm: { lh, rh } bulge angle of the elbow (0 = elbow down along the panel, + = outward), leg: { lf, rf } (0 = knee away
// from the wall, + = outward), bulge: direction the elbow points to (overrides arm; for hanging arms with the wrist above the shoulder),
// el: { n: point } (elbow given: forearms vertical), free: { lh: true } (arm hangs, no hold) }
// holds: { lh, rh, lf, rf: [x, y] on the panel (d = 0) }.
export function buildPose(sk, pn, holds, prm) {
  const side = { lh: -1, rh: 1, lf: -1, rf: 1 };
  // neutral body frame: facing the wall, along the panel; right = +x
  let r = pn.X, u = pn.U, f = mul(pn.N, -1);
  const turn = (k, a) => { r = rot(r, k, a); u = rot(u, k, a); f = rot(f, k, a); };
  turn(u, prm.yaw || 0); turn(f, prm.roll || 0); turn(r, prm.pitch || 0);
  const pel = { r, u, f };
  const cr = rot(r, mul(r, -1), prm.spine || 0), cu = rot(u, mul(r, -1), prm.spine || 0), cf = rot(f, mul(r, -1), prm.spine || 0);
  const ch = { r: cr, u: cu, f: cf };
  const X = pn.at(...prm.X);
  const off = (F, o, s) => add(add(mul(F.r, o[0] * s), mul(F.u, o[1])), mul(F.f, o[2]));
  const supr0 = [0, sk.sh[1], sk.sh[2]], midh0 = [0, sk.hip[1], sk.hip[2]];
  const lf = lumbarFraction(sk.body.sex), L0 = lerp(supr0, midh0, lf);
  const L = add(X, off(pel, L0, 1));
  const up = (o, s = 1) => add(L, off(ch, sub([o[0] * s, o[1], o[2]], L0), 1));
  const P = { miss: 0, pelvis: pel, chest: ch, lumbar: L, supr: up(supr0), head: up(sk.head), chestPt: up(sk.chest), X,
    sh: {}, el: {}, wr: {}, grip: {}, hip: {}, kn: {}, an: {}, toe: {}, elAxis: {}, knAxis: {} };
  for (const n of ['lh', 'rh']) {
    P.sh[n] = up([sk.sh[0] * side[n], sk.sh[1], sk.sh[2]]);
    const [l1, l2] = sk.arm;
    if (prm.free?.[n]) { // arm hangs straight down (gravity) – no hold
      const g = [0, -1, 0];
      P.el[n] = add(P.sh[n], mul(g, l1)); P.wr[n] = add(P.el[n], mul(g, l2)); P.grip[n] = add(P.wr[n], mul(g, 0.08));
      P.elAxis[n] = norm(cross(g, f));
      continue;
    }
    const grip = pn.at(holds[n][0], holds[n][1], 0), wr = add(grip, pn.at(...WRIST));
    P.grip[n] = grip; P.wr[n] = wr;
    if (prm.el?.[n]) {
      P.el[n] = prm.el[n];
      P.miss += Math.max(0, Math.abs(len(sub(P.el[n], P.sh[n])) - l1) - (prm.armTol ?? 1e-3));
    } else {
      const ref = prm.bulge || rot(mul(pn.U, -1), sub(wr, P.sh[n]).map((v) => v / len(sub(wr, P.sh[n]))), (prm.arm?.[n] || 0) * side[n]);
      const s = ik(P.sh[n], wr, l1, l2, ref);
      P.miss += s.miss;
      P.el[n] = s.mid; P.elAxis[n] = s.axis;
    }
  }
  for (const n of ['lf', 'rf']) {
    P.hip[n] = add(X, off(pel, sk.hip, side[n]));
    if (prm.free?.[n]) { // leg hangs straight down (gravity), foot pointing to the front – no foothold
      const g = [0, -1, 0];
      P.kn[n] = add(P.hip[n], mul(g, sk.leg[0])); P.an[n] = add(P.kn[n], mul(g, sk.leg[1]));
      P.toe[n] = add(P.an[n], add(mul(f, 0.14), mul(g, 0.07))); P.knAxis[n] = norm(cross(f, g));
      continue;
    }
    const toe = pn.at(holds[n][0], holds[n][1], 0), an = add(toe, pn.at(...ANKLE));
    P.toe[n] = toe; P.an[n] = an;
    const e = norm(sub(an, P.hip[n]));
    const ref = rot(pn.N, e, -(prm.leg?.[n] || 0) * side[n]);
    const s = ik(P.hip[n], an, sk.leg[0], sk.leg[1], ref);
    P.miss += s.miss;
    P.kn[n] = s.mid; P.knAxis[n] = s.axis;
  }
  return P;
}

const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(b))))) / D;
// Hard limits for the rough search (harness only; extreme values of LIM in anatomy.js, ASSUMPTION for the elbow) and collisions
// with the panel (thicknesses of bodies.js THICK + 1 cm). Returns a list of what is violated (empty = fine).
export function checkPose(sk, pn, P, { skip = {} } = {}) {
  const bad = [], T = sk.thick, m = 0.01;
  bad.amt = 0; // total amount of violation (m, or degrees / 100) – lets the search walk out of a forbidden region
  const over = (v, what) => { if (v > 0) { bad.push(what); bad.amt += v; } };
  const need = (p, r, what) => over(r + m - pn.dist(p), what);
  need(P.X, T.torso, 'hips in wall'); need(P.chestPt, T.chest, 'chest in wall'); need(P.head, T.head, 'head in wall');
  for (const n of ['lf', 'rf']) {
    need(P.kn[n], T.thigh[1], `${n} knee in wall`);
    const kf = ang(sub(P.kn[n], P.hip[n]), sub(P.an[n], P.kn[n]));
    over((kf - 155) / 100, `${n} knee flex ${kf.toFixed(0)}`);
    const h = norm(sub(P.kn[n], P.hip[n])), s = n[0] === 'r' ? 1 : -1;
    const flex = Math.atan2(dot(h, P.pelvis.f), -dot(h, P.pelvis.u)) / D, abd = Math.asin(Math.max(-1, Math.min(1, dot(h, mul(P.pelvis.r, s))))) / D;
    over((flex - 142) / 100, `${n} hip flex ${flex.toFixed(0)}`); over((-25 - flex) / 100, `${n} hip ext ${flex.toFixed(0)}`);
    const abdMax = 43 + (75 - 43) * Math.min(1, Math.max(0, flex / 90));
    over((abd - abdMax) / 100, `${n} hip abd ${abd.toFixed(0)}`); over((-26 - abd) / 100, `${n} hip add ${abd.toFixed(0)}`);
    const a = ang(sub(P.toe[n], P.an[n]), sub(P.kn[n], P.an[n])); // 90 = neutral; < 90 dorsiflexion
    over((90 - a - 39) / 100, `${n} ankle dorsi ${(90 - a).toFixed(0)}`); over((a - 90 - 65) / 100, `${n} ankle plantar ${(a - 90).toFixed(0)}`);
  }
  for (const n of ['lh', 'rh']) {
    if (skip[n]) continue;
    need(P.el[n], T.upperArm[1], `${n} elbow in wall`);
    const ef = ang(sub(P.el[n], P.sh[n]), sub(P.wr[n], P.el[n]));
    over((ef - 150) / 100, `${n} elbow flex ${ef.toFixed(0)}`);
  }
  return bad;
}
// search cost of a pose that is not allowed: large, but decreasing towards allowed poses
const BIG = 1e4;
export const penalty = (P, bad, extra = 0) => (P.miss > 1e-9 || bad.length || extra > 0 ? BIG * (1 + 100 * P.miss + bad.amt + extra) : 0);
export const valid = (sk, pn, P, o) => P && P.miss <= 1e-9 && checkPose(sk, pn, P, o).length === 0;
export const kneeFlex = (P, n) => ang(sub(P.kn[n], P.hip[n]), sub(P.an[n], P.kn[n]));
export const elbowFlex = (P, n) => ang(sub(P.el[n], P.sh[n]), sub(P.wr[n], P.el[n]));

// contacts of a pose: hands on crimps (normal = up along the panel), feet on footholds (same normal)
export function contactsOf(sk, pn, P, limbs, { muFoot = MU.foot, muHand = MU.hand, fmaxBW = FMAX_BW.crimp } = {}) {
  const W = sk.body.mass * G;
  return limbs.map((n) => (n[1] === 'h'
    ? { limb: n, p: P.grip[n], n: pn.U, t1: pn.X, mu: muHand, fmax: fmaxBW * W }
    : { limb: n, p: P.toe[n], n: pn.U, t1: pn.X, mu: muFoot }));
}

// ------------------------------------------------------------------------------------------------------------- rough search
// Pattern search (deterministic) over named parameters; f(p) → cost (Infinity = not allowed). Multi-start: best of the starts.
export function patternSearch(f, starts, steps, { budget = 3000, shrink = 6 } = {}) {
  let best = null, evals = 0;
  for (const s0 of starts) {
    let p = { ...s0 }, c = f(p); evals++;
    const st = { ...steps };
    for (let k = 0; k < shrink && evals < budget;) {
      let moved = false;
      for (const key of Object.keys(st)) {
        for (const sg of [1, -1]) {
          const q = { ...p, [key]: p[key] + sg * st[key] };
          const cq = f(q); evals++;
          if (cq < c - 1e-9) { p = q; c = cq; moved = true; break; }
        }
      }
      if (!moved) { for (const key of Object.keys(st)) st[key] *= 0.5; k++; }
    }
    if (!best || c < best.c) best = { p, c };
  }
  return { ...best, evals };
}

// ------------------------------------------------------------------------------------------------------------ scenarios
// Noé, Quaine & Martin 2001: holds 2 × shoulder width apart (shoulder width = joint distance + 6 cm, ASSUMPTION), hands–feet
// vertical distance = body height; hand holds at the top.
export function noeHolds(sk) {
  const w = 2 * (2 * sk.sh[0] + 0.06), h = sk.body.height;
  return { lh: [-w / 2, h], rh: [w / 2, h], lf: [-w / 2, 0], rf: [w / 2, 0] };
}
// pose for symmetric parameters (vector form for the search)
const symPrm = (q) => ({ X: [0, q.y, q.d], pitch: q.pitch, spine: q.spine, arm: { lh: q.arm, rh: q.arm }, leg: { lf: q.leg, rf: q.leg } });

// Variant (B9): maximum moments that depend on the joint angle (opt.curve; without it: opt.strength or the default constants).
//  - knee: Anderson 2007 eq. C1·cos(C2(θ − C3)), table 3, 18–25 y (θ = knee flexion, rad) → factor on the peak C1; at least 0.05
//    [assumption, only so that nothing is divided by zero near the ends of the range];
//  - shoulder FLEXION only: Aronis et al. 2026 (doi 10.3390/jfmk11010020, 14 men, isometric, 90–160° elevation): −0.6317·x + 157.21 % of
//    the best value; x = angle between the upper arm and the trunk's down axis. Below 90° 1, above 160° the value at 160° [assumption:
//    not extrapolated]. No curve for the other shoulder directions or the elbow (no source).
const KNEE_CURVE = { female: { ext: [1.187, 1.274], flex: [0.873, 0.635] }, male: { ext: [1.258, 1.133], flex: [0.869, 0.522] } };
export function curveFactors(sk, P) {
  const K = KNEE_CURVE[sk.body.sex === 'male' ? 'male' : 'female'], out = { kneeExt: {}, kneeFlex: {}, shFlex: {} };
  for (const n of ['lf', 'rf']) {
    const th = kneeFlex(P, n) * D, f = ([c2, c3]) => Math.max(0.05, Math.cos(c2 * (th - c3)));
    out.kneeExt[n] = f(K.ext); out.kneeFlex[n] = f(K.flex);
  }
  for (const n of ['lh', 'rh']) {
    const x = Math.min(160, Math.max(90, ang(sub(P.el[n], P.sh[n]), mul(P.chest.u, -1))));
    out.shFlex[n] = Math.min(1, (157.21 - 0.6317 * x) / 100);
  }
  return out;
}
// statics() takes one value for both sides and reads it once per side, left first: a getter hands out left, then right (checked in
// unitTests: utilisation = moment / own maximum on both sides).
function strengthFor(sk, P, opt) {
  if (!opt.curve) return opt.strength;
  const s = opt.strength || strengthOf(sk.body), c = curveFactors(sk, P);
  const sided = (v, f, [l, r]) => { let k = 0; return { enumerable: true, get: () => v * f[k++ % 2 ? r : l] }; };
  return { ...s,
    knee: Object.defineProperties({}, { flex: sided(s.knee.flex, c.kneeFlex, ['lf', 'rf']), ext: sided(s.knee.ext, c.kneeExt, ['lf', 'rf']) }),
    shoulder: Object.defineProperty({ ...s.shoulder }, 'flex', sided(s.shoulder.flex, c.shFlex, ['lh', 'rh'])) };
}
// Variant (B9): hip bone at least opt.hipMin from the panel (m); returns how much is missing (0 without the option)
const hipShort = (pn, P, opt) => Math.max(0, (opt.hipMin ?? -Infinity) - pn.dist(P.X));

// (i) imposed Noé pose: forearms vertical (elbow straight below the wrist), trunk as close to the panel as the thicknesses allow
// (minimise the distance of hip bone + chest to the panel), legs reach; the effort is NOT used to choose this pose.
export function noeImposed(sk, aDeg, opt = {}) {
  const pn = panel(aDeg), holds = noeHolds(sk);
  const el = {};
  for (const n of ['lh', 'rh']) {
    const wr = add(pn.at(holds[n][0], holds[n][1], 0), pn.at(...WRIST));
    // forearm vertical (gravity), but the elbow not in the wall: at least its thickness + 1 cm from the panel (the wrist of the
    // grip geometry is only 3 cm from the panel – deviation from "exactly vertical" up to a few degrees, reported)
    let e = add(wr, [0, -sk.arm[1], 0]);
    const target = sk.thick.upperArm[1] + 0.01 + 1e-4;
    if (pn.dist(e) < target) { // on the circle of radius l2 around the wrist: exactly `target` from the panel, otherwise downwards
      const dd = target - pn.dist(wr), down = norm(sub([0, -1, 0], mul(pn.N, dot([0, -1, 0], pn.N))));
      e = add(wr, add(mul(pn.N, dd), mul(down, Math.sqrt(sk.arm[1] ** 2 - dd * dd))));
    }
    el[n] = e;
  }
  const mk = (q) => ({ ...symPrm(q), el, armTol: Infinity });
  const s = noeSearch(sk, pn, holds, mk, opt);
  const P = buildPose(sk, pn, holds, mk(s.p));
  const miss = P ? Math.abs(len(sub(P.el.rh, P.sh.rh)) - sk.arm[0]) : Infinity;
  const ok = miss < 0.005 && valid(sk, pn, P);
  const res = ok ? statics(sk.body, P, contactsOf(sk, pn, P, ['lh', 'rh', 'lf', 'rf'], opt), { strength: strengthFor(sk, P, opt) })
    : { ok: false, why: `imposed pose not possible (upper arm misses ${(miss * 100).toFixed(1)} cm; ${checkPose(sk, pn, P).join(', ')})` };
  return { pn, P, prm: s.p, miss, res, evals: s.evals };
}

// Search for the imposed pose: hip bone + chest as close to the panel as allowed. The arm length is a condition, not a penalty: the pelvis
// height is SOLVED from it (bisection), so only d, pitch and spine are searched; starts on a grid. (Until 12-22 it was a penalty term; that
// narrow valley stopped the search early, chest 4 cm too far at 10° and 48 instead of 54 % on the hands. Same criterion, better search.)
function noeSearch(sk, pn, holds, mk, opt) {
  const gap = (q) => { const P = buildPose(sk, pn, holds, mk(q)); return len(sub(P.el.rh, P.sh.rh)) - sk.arm[0]; };
  const cost = (q) => {
    let best = Infinity;
    for (let y = 0.7, g0 = gap({ ...q, y }); y < 1.1; y += 0.02) {
      const g1 = gap({ ...q, y: y + 0.02 });
      if (g0 * g1 <= 0) {
        let lo = y, hi = y + 0.02;
        for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (gap({ ...q, y: m }) * g0 > 0) lo = m; else hi = m; }
        const P = buildPose(sk, pn, holds, mk({ ...q, y: lo }));
        const c = penalty(P, checkPose(sk, pn, P), hipShort(pn, P, opt)) || pn.dist(P.X) + pn.dist(P.chestPt);
        if (c < best) { best = c; q.y = lo; }
      }
      g0 = g1;
    }
    return best;
  };
  const starts = [];
  for (const d of [0.18, 0.23, 0.28]) for (const pitch of [-20, -8, 4]) for (const spine of [-12, 0, 12]) starts.push({ d, pitch: pitch * D, spine: spine * D, arm: 0, leg: 0.6 });
  return patternSearch(cost, starts, { d: 0.02, pitch: 6 * D, spine: 6 * D }, { budget: 20000, shrink: 5 });
}

// (ii) free pose: same holds, the rough search minimises the statics effort (no other preference); hard: collisions, limits
export function freePose(sk, aDeg, holds, opt = {}) {
  const pn = panel(aDeg);
  const limbs = ['lh', 'rh', 'lf', 'rf'];
  const cost = (q) => {
    const P = buildPose(sk, pn, holds, symPrm(q));
    const pen = penalty(P, checkPose(sk, pn, P), hipShort(pn, P, opt));
    if (pen) return pen;
    const r = statics(sk.body, P, contactsOf(sk, pn, P, limbs, opt), { strength: strengthFor(sk, P, opt) });
    return r.ok ? r.effort : Infinity;
  };
  const starts = [];
  for (const y of [0.75, 0.95]) for (const d of [0.22, 0.4]) for (const arm of [0, 40 * D]) starts.push({ y, d, pitch: 0, spine: 0, arm, leg: 0.6 });
  if (opt.start) starts.push(opt.start);
  const s = patternSearch(cost, starts, { y: 0.06, d: 0.06, pitch: 8 * D, spine: 8 * D, arm: 20 * D, leg: 20 * D }, { budget: opt.budget ?? 4000 });
  if (!(s.c < BIG)) return { pn, P: null, res: { ok: false, why: 'no allowed pose found' }, prm: null };
  const P = buildPose(sk, pn, holds, symPrm(s.p));
  const res = statics(sk.body, P, contactsOf(sk, pn, P, limbs, opt), { strength: strengthFor(sk, P, opt) });
  // smallest collision-free hip–panel distance for this pose family (only d changes): how close could the trunk be?
  let dMin = s.p.d;
  for (let d = s.p.d; d > 0.05; d -= 0.002) {
    const Q = buildPose(sk, pn, holds, symPrm({ ...s.p, d }));
    if (Q.miss > 1e-9 || checkPose(sk, pn, Q).some((b) => /in wall/.test(b))) break;
    dMin = d;
  }
  return { pn, P, res, prm: s.p, evals: s.evals, hipWall: pn.dist(P.X), chestWall: pn.dist(P.chestPt), dMin };
}

// (iii) Bonelli 2025: feet 0.46 m apart, right hand 1.44 m above the right foot (participants < 1.75 m; Erika 1.777 m would get
// 1.62 m – both are run). UP = knees ≤ 10° bent, DOWN = right elbow ≤ 10° bent; left arm hangs; the rest free (minimum effort).
export function bonelli(sk, aDeg, mode, opt = {}) {
  const pn = panel(aDeg), hy = opt.handY ?? 1.44;
  const holds = { rh: [0.23, hy], lf: [-0.23, 0], rf: [0.23, 0] };
  const limbs = ['rh', 'lf', 'rf'];
  const prmOf = (q) => ({ X: [q.x, q.y, q.d], pitch: q.pitch, yaw: q.yaw, roll: q.roll, spine: q.spine,
    arm: { rh: q.arm }, leg: { lf: q.legL, rf: q.legR }, free: { lh: true } });
  const cost = (q) => {
    const P = buildPose(sk, pn, holds, prmOf(q));
    const ex = mode === 'UP' ? Math.max(0, kneeFlex(P, 'lf') - 10, kneeFlex(P, 'rf') - 10) / 100 : Math.max(0, elbowFlex(P, 'rh') - 10) / 100;
    const pen = penalty(P, checkPose(sk, pn, P, { skip: { lh: true } }), ex + hipShort(pn, P, opt));
    if (pen) return pen;
    const r = statics(sk.body, P, contactsOf(sk, pn, P, limbs, opt), { strength: strengthFor(sk, P, opt) });
    return r.ok ? r.effort : Infinity;
  };
  const starts = [];
  const ys = mode === 'UP' ? [0.92, 0.97] : [0.6, 0.75];
  for (const y of ys) for (const d of [0.2, 0.3, 0.45]) for (const x of [0, 0.1]) starts.push({ x, y, d, pitch: 0, yaw: 0, roll: 0, spine: 0, arm: 0, legL: 0.5, legR: 0.5 });
  if (opt.start) starts.unshift(opt.start); // first: the budget may run out before the last start
  const s = patternSearch(cost, starts, { x: 0.04, y: 0.04, d: 0.05, pitch: 8 * D, yaw: 10 * D, roll: 6 * D, spine: 8 * D, arm: 20 * D, legL: 20 * D, legR: 20 * D },
    { budget: opt.budget ?? 8000 });
  if (!(s.c < BIG)) return { pn, P: null, res: { ok: false, why: 'no allowed pose found' } };
  const P = buildPose(sk, pn, holds, prmOf(s.p));
  const res = statics(sk.body, P, contactsOf(sk, pn, P, limbs, opt), { strength: strengthFor(sk, P, opt) });
  return { pn, P, res, prm: s.p, evals: s.evals, knee: Math.max(kneeFlex(P, 'lf'), kneeFlex(P, 'rf')), elbow: elbowFlex(P, 'rh') };
}

// ------------------------------------------------------------------------------------------------------------- unit tests
function kkt(r) { // KKT conditions of the QP answer: feasible, multipliers ≥ 0, stationarity G·x = Σ u·a
  const { g, eq, iq, sol } = r;
  const x = sol.x, n = x.length;
  let feas = 0;
  for (const c of eq) feas = Math.max(feas, Math.abs(dot2(c.a, x) / Math.hypot(...c.a) - c.b / Math.hypot(...c.a)));
  for (const c of iq) { const l = Math.hypot(...c.a); if (l) feas = Math.max(feas, -(dot2(c.a, x) - c.b) / l); }
  const grad = x.map((v, k) => g[k] * v);
  for (const A of sol.active) for (let k = 0; k < n; k++) grad[k] -= A.u * A.a[k];
  const stat = Math.max(...grad.map(Math.abs)), dual = Math.min(0, ...sol.active.filter((A) => !A.eq).map((A) => A.u));
  return { feas, stat, dual };
}
const dot2 = (a, x) => a.reduce((s, v, k) => s + v * x[k], 0);

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// body hanging/standing with the contact points placed straight above/below the centre of mass (iterate: the points move the
// hands a little, which moves the centre of mass a little)
function centred(sk, pn, holds, prm, limbs, which) {
  let P = null;
  for (let it = 0; it < 40; it++) {
    P = buildPose(sk, pn, holds, prm);
    if (P.miss > 1e-9) return null;
    const res = statics(sk.body, P, contactsOf(sk, pn, P, limbs), {});
    const c = res.com;
    for (const n of limbs) holds[n] = [holds[n][0], holds[n][1]];
    // shift the pelvis so that the centre of mass lies on the vertical line through the contacts' midpoint
    const mid = mul(limbs.reduce((s, n) => add(s, which === 'hands' ? P.grip[n] : P.toe[n]), [0, 0, 0]), 1 / limbs.length);
    prm = { ...prm, X: [prm.X[0] + (mid[0] - c[0]), prm.X[1], prm.X[2] + (mid[2] - c[2])] };
  }
  return buildPose(sk, pn, holds, prm);
}

export function unitTests(sk) {
  const out = [];
  const t = (name, ok, info) => out.push({ name, ok: !!ok, info });
  // QP on hand-calculated cases
  let r = qp([2, 2], [{ a: [1, 1], b: 1 }], []);
  t('QP: min x²+y², x+y=1 → (0.5, 0.5)', r.ok && Math.abs(r.x[0] - 0.5) < 1e-9 && Math.abs(r.x[1] - 0.5) < 1e-9, r.x);
  r = qp([2, 2], [{ a: [1, 1], b: 1 }], [{ a: [-1, 0], b: -0.2 }]);
  t('QP: + x ≤ 0.2 → (0.2, 0.8)', r.ok && Math.abs(r.x[0] - 0.2) < 1e-9 && Math.abs(r.x[1] - 0.8) < 1e-9, r.x);
  r = qp([2, 8], [{ a: [1, 1], b: 1 }], []);
  t('QP: min x²+4y², x+y=1 → (0.8, 0.2)', r.ok && Math.abs(r.x[0] - 0.8) < 1e-9 && Math.abs(r.x[1] - 0.2) < 1e-9, r.x);
  r = qp([2, 2], [], [{ a: [1, 0], b: 1 }, { a: [-1, 0], b: 0 }]);
  t('QP: x ≥ 1 and x ≤ 0 → infeasible', !r.ok, r.why);
  r = qp([2, 2], [{ a: [1, 1], b: 1 }, { a: [2, 2], b: 2 }], [{ a: [1, 0], b: 0.7 }]);
  t('QP: duplicate equality + x ≥ 0.7 → (0.7, 0.3)', r.ok && Math.abs(r.x[0] - 0.7) < 1e-9, r.x);
  // random problems: KKT conditions
  const R = rng(7);
  let worst = { feas: 0, stat: 0, dual: 0 }, solved = 0, infeas = 0;
  for (let k = 0; k < 200; k++) {
    const n = 8, g = Array.from({ length: n }, () => 0.1 + 3 * R());
    const eq = Array.from({ length: 2 }, () => ({ a: Array.from({ length: n }, () => R() * 2 - 1), b: R() * 2 - 1 }));
    const iq = Array.from({ length: 10 }, () => ({ a: Array.from({ length: n }, () => R() * 2 - 1), b: R() * 2 - 1.5 }));
    const s = qp(g, eq, iq);
    if (!s.ok) { infeas++; continue; }
    solved++;
    const q = kkt({ g, eq, iq, sol: s });
    worst = { feas: Math.max(worst.feas, q.feas), stat: Math.max(worst.stat, q.stat), dual: Math.min(worst.dual, q.dual) };
  }
  t(`QP: 200 random problems, KKT holds (${solved} solved, ${infeas} infeasible)`, worst.feas < 1e-8 && worst.stat < 1e-8 && worst.dual > -1e-9,
    worst);

  // hanging on two hands, no feet, arms straight up: each hand 50 %
  const pn = panel(0);
  const hangHolds = { lh: [-0.2, 2.0], rh: [0.2, 2.0], lf: [-0.1, 0], rf: [0.1, 0] };
  const hangPrm = { X: [0, 2.0 - 0.07 - sk.arm[0] - sk.arm[1] + 0.03 - sk.sh[1], -0.03], pitch: 0, spine: 0, free: { lf: true, rf: true } };
  let P = centred(sk, pn, hangHolds, hangPrm, ['lh', 'rh'], 'hands');
  let res = P && statics(sk.body, P, contactsOf(sk, pn, P, ['lh', 'rh']), {});
  // (legs: buildPose needs foot targets; they only place the legs – no foot contacts are given)
  t('hang on 2 hands: equilibrium exists', res?.ok, res?.why);
  if (res?.ok) {
    const a = res.f.lh[1] / res.W, b = res.f.rh[1] / res.W;
    t('hang on 2 hands: each 50 % of the weight', Math.abs(a - 0.5) < 1e-6 && Math.abs(b - 0.5) < 1e-6, [a, b]);
    t('hang: hands carry 100 %', Math.abs(res.share.hands - 1) < 1e-9, res.share);
  }
  // hanging with the centre of mass 5 cm in front of the line of the hands → no equilibrium (point contacts cannot twist)
  if (P) {
    const Pm = { ...P };
    const off = statics(sk.body, P, contactsOf(sk, pn, P, ['lh', 'rh']).map((c) => ({ ...c, p: add(c.p, [0, 0, -0.05]) })), {});
    t('hang with the centre of mass 5 cm off the line of the hands → no equilibrium', !off.ok, off.why);
  }

  // standing upright on two feet (horizontal ground = feet contacts with an up normal under the toes), no hands: 100 % on the feet
  const standHolds = { lh: [-0.3, 2.2], rh: [0.3, 2.2], lf: [-0.12, 0], rf: [0.12, 0] };
  const standPrm = { X: [0, 0.07 + sk.leg[0] + sk.leg[1] - 0.04 + sk.hip[1] * -1, 0.1], pitch: 0, spine: 0, free: { lh: true, rh: true } };
  const ground = { a: 0, X: [1, 0, 0], U: [0, 1, 0], N: [0, 0, 1], at: (x, y, d) => [x, y, d], dist: (p) => p[2] };
  P = centred(sk, ground, standHolds, standPrm, ['lf', 'rf'], 'feet');
  res = P && statics(sk.body, P, contactsOf(sk, ground, P, ['lf', 'rf']), {});
  t('stand on 2 feet: equilibrium exists', res?.ok, res?.why);
  if (res?.ok) {
    t('stand on 2 feet: feet carry 100 %, 50 % each', Math.abs(res.share.feet - 1) < 1e-9 && Math.abs(res.f.lf[1] / res.W - 0.5) < 1e-6, res.share);
    // ankle by hand: plantar-flexion moment = (toe − ankle) × F_contact − moment of the foot's own weight, about the hinge axis
    const n = 'rf', an = P.an[n], toe = P.toe[n], F = res.f[n];
    const footCom = lerp(an, toe, 0.4), mFoot = sk.body.mass * 1.29 / 100;
    const Mext = add(cross(sub(toe, an), F), cross(sub(footCom, an), [0, -G * mFoot, 0]));
    const axis = norm(cross(sub(toe, an), sub(an, P.kn[n])));
    const hand = -dot(Mext, axis), got = res.tau[`${n}.ankle`].plantar;
    t('stand: ankle moment = hand calculation', Math.abs(hand - got) < 1e-6, { hand, got });
    t('stand: ankle moment is plantar flexion (> 0, calf)', got > 0, got);
  }

  // symmetry + Newton's third law on the imposed Noé pose
  const noe = noeImposed(sk, 0);
  if (noe.res?.ok) {
    const f = noe.res.f;
    const sym = Math.max(Math.abs(f.lh[0] + f.rh[0]), Math.abs(f.lh[1] - f.rh[1]), Math.abs(f.lh[2] - f.rh[2]),
      Math.abs(f.lf[0] + f.rf[0]), Math.abs(f.lf[1] - f.rf[1]), Math.abs(f.lf[2] - f.rf[2]));
    t('symmetric pose → mirrored forces (< 0.01 N)', sym < 0.01, sym);
    let worstJ = 0;
    const C = contactsOf(sk, noe.pn, noe.P, ['lh', 'rh', 'lf', 'rf']);
    for (const j of Object.keys(noe.res.tau)) {
      const pm = proximalMoment(sk.body, noe.P, C, noe.res, j);
      for (const a of pm.axes) worstJ = Math.max(worstJ, Math.abs(a.tau - noe.res.tau[j][a.name]));
    }
    t('joint moments from the distal and the proximal side agree (< 1e-6 N·m)', worstJ < 1e-6, worstJ);
    const q = kkt(noe.res._qp);
    t('Noé pose: QP answer satisfies KKT', q.feas < 1e-8 && q.stat < 1e-8 && q.dual > -1e-9, q);
  } else t('imposed Noé pose built and in equilibrium', false, noe.res?.why || 'no pose');

  // angle-dependent strength (variant B9): each side gets its own maximum
  {
    const pv = panel(0), P2 = buildPose(sk, pv, { lh: [-0.3, 1.7], rh: [0.3, 1.5], lf: [-0.2, 0], rf: [0.2, 0.35] },
      { X: [0, 0.85, 0.3], pitch: 0, spine: 0, arm: { lh: 0, rh: 0 }, leg: { lf: 0.6, rf: 0.6 } });
    const s2 = statics(sk.body, P2, contactsOf(sk, pv, P2, ['lh', 'rh', 'lf', 'rf']), { strength: strengthFor(sk, P2, { curve: true }) });
    const c = curveFactors(sk, P2), s0 = strengthOf(sk.body);
    let w = s2.ok ? 0 : Infinity;
    if (s2.ok) for (const n of ['lf', 'rf']) {
      const tq = s2.tau[`${n}.knee`].flex, mx = tq >= 0 ? s0.knee.flex * c.kneeFlex[n] : s0.knee.ext * c.kneeExt[n];
      w = Math.max(w, Math.abs(tq / mx - s2.util[`${n}.knee`].flex));
    }
    if (s2.ok) for (const n of ['lh', 'rh']) {
      const tq = s2.tau[`${n}.shoulder`].flex, mx = tq >= 0 ? s0.shoulder.flex * c.shFlex[n] : s0.shoulder.ext;
      w = Math.max(w, Math.abs(tq / mx - s2.util[`${n}.shoulder`].flex));
    }
    t('angle-dependent strength: own maximum per side', w < 1e-9 && Math.abs(c.kneeExt.lf - c.kneeExt.rf) > 0.05, { w, ext: c.kneeExt });
  }

  // 40° overhang, two good hand holds (jugs) + two footholds: the feet still carry (> 0)
  const pn40 = panel(40), h40 = { lh: [-0.3, 1.45], rh: [0.3, 1.45], lf: [-0.25, 0.2], rf: [0.25, 0.2] };
  const p40 = { X: [0, 0.75, 0.3], pitch: 0, spine: 0, arm: { lh: 0, rh: 0 }, leg: { lf: 0.6, rf: 0.6 } };
  P = buildPose(sk, pn40, h40, p40);
  res = P && statics(sk.body, P, contactsOf(sk, pn40, P, ['lh', 'rh', 'lf', 'rf'], { fmaxBW: FMAX_BW.jug }), {});
  t('40° overhang, 2 jugs + 2 footholds: equilibrium exists', res?.ok, res?.why || (P ? '' : 'pose out of reach'));
  if (res?.ok) t('40° overhang: the feet carry weight (> 0)', res.share.feet > 0.01, res.share);
  return out;
}

// ------------------------------------------------------------------------------------------------------------- checks (i)–(iv)
const pct = (v) => Math.round(v * 1000) / 10;
// |f|/W = length of the contact force vector / body weight (what Bonelli 2024 tabulate); `share` = only the vertical part (Noé).
// handF / feetF = sum over the hands / the feet of |f|/W ([assumption]: Bonelli's "feet together" = sum of the two |F|/BW).
const fRel = (r, limbs) => limbs.reduce((t, n) => t + (r.f[n] ? len(r.f[n]) / r.W : 0), 0);
const summ = (o) => o && o.res?.ok ? { hands: pct(o.res.share.hands), feet: pct(o.res.share.feet), handF: +fRel(o.res, ['lh', 'rh']).toFixed(3),
  feetF: +fRel(o.res, ['lf', 'rf']).toFixed(3), effort: +o.res.effort.toFixed(3),
  maxUtil: +o.res.maxUtil.toFixed(2), maxAt: o.res.maxAt } : { fail: o?.res?.why || 'no pose' };

// ---------------------------------------------------------------------------------------------------------- Exel 2023 test (B7)
// Exel et al. 2023 (doi 10.3389/fspor.2023.1251089), Table 1: 17 climbers (1.70 m, 62 kg), hanging on two holds, feet free, elbow
// 180/135/90°; EXTERNAL joint moments in N·m/kg, mean ± SD (notes brondata.md Table 7d). The bands were fixed before this test;
// when a value falls outside it is reported, not tuned. Pure mechanics: the answer follows from the geometry and the contact forces.
export const EXEL = {
  180: { shSag: [0.41, 0.15], shFront: [0.19, 0.09], shTransv: [0.07, 0.03], elSag: [0.13, 0.07], wrSag: [0.30, 0.04] },
  135: { shSag: [0.49, 0.16], shFront: [0.45, 0.16], shTransv: [0.23, 0.07], elSag: [0.24, 0.14], wrSag: [0.31, 0.05] },
  90: { shSag: [0.56, 0.18], shFront: [0.53, 0.22], shTransv: [0.41, 0.10], elSag: [0.39, 0.16], wrSag: [0.30, 0.04] },
};
// Pose and forces as in the paper (read 12-22):
//  - §2.2: forearm VERTICAL, the distance between the handles adjusted to that; elbow angle with a goniometer; 22 mm edge, open crimp;
//  - figure 2 (seen from behind): elbows point SIDEWAYS, upper arm in the frontal plane, trunk upright (figure: ASSUMPTION exactly so);
//  - §2.3/2.4: only vertical and medio-lateral forces, applied at the finger markers; per arm; "peak" of the middle of the trial;
//  - axes: OpenSim, Rajagopal model: shoulder flexion about the trunk's left–right axis, then adduction (front–back axis), then
//    rotation about the upper arm; elbow flexion about its hinge. (Order from Rajagopal2016.osim; Exel "slightly modified" the model.)
//  - NOT in the paper: grip distance in m, wrist–finger offset (here WRIST), side/direction of the lateral force.
// No optimisation: with the centre of mass under the holds each hand carries W/2; opt.lateral (N per hand, + = hold pushes the hand
// outward) is the only freedom left in a symmetric hang. At 180° the arm is straight from shoulder to wrist (tilts about 1°).
export function exelHang(sk, elbowDeg, { lateral = 0 } = {}) {
  const pn = panel(0), [l1, l2] = sk.arm, E = elbowDeg * D, m = sk.body.mass, H = 2.2, straight = elbowDeg >= 179.9;
  const legs = { lf: [-0.1, 0], rf: [0.1, 0] };
  let X = [0, H - 0.5 - sk.sh[1], 0.05], hw = sk.sh[0], P = null, err = Infinity;
  for (let it = 0; it < 300 && err > 1e-9; it++) {
    const P0 = buildPose(sk, pn, { lh: [-hw, H], rh: [hw, H], ...legs }, { X, pitch: 0, spine: 0, free: { lf: true, rf: true }, bulge: pn.N });
    const s = P0.sh.rh, w = P0.wr.rh, el = {};
    let wantY, wantHw;
    if (straight) {
      const lat = w[0] - s[0], dz = w[2] - s[2];
      wantY = w[1] - Math.sqrt((l1 + l2) ** 2 - lat * lat - dz * dz); wantHw = sk.sh[0];
      for (const n of ['lh', 'rh']) el[n] = lerp(P0.sh[n], P0.wr[n], l1 / (l1 + l2));
    } else {
      const dz = s[2] - w[2];
      wantY = w[1] - l2 + l1 * Math.cos(E); wantHw = sk.sh[0] + Math.sqrt(Math.max(0, (l1 * Math.sin(E)) ** 2 - dz * dz));
      for (const n of ['lh', 'rh']) el[n] = add(P0.wr[n], [0, -l2, 0]);
    }
    P = buildPose(sk, pn, { lh: [-hw, H], rh: [hw, H], ...legs }, { X, pitch: 0, spine: 0, free: { lf: true, rf: true }, el, armTol: Infinity });
    const com = segmentsOf(sk.body, P).com;
    err = Math.max(Math.abs(wantY - s[1]), Math.abs(wantHw - hw), Math.abs(com[2]), Math.abs(len(sub(P.el.rh, P.sh.rh)) - l1));
    if (err > 1e-9) { X = [X[0], X[1] + (wantY - s[1]), X[2] - com[2]]; hw = wantHw; }
  }
  if (err > 1e-6) return { ok: false, why: `pose not found (${err})` };
  const W = segmentsOf(sk.body, P).M * G, f = { lh: [-lateral, W / 2, 0], rh: [lateral, W / 2, 0] };
  const C = contactsOf(sk, pn, P, ['lh', 'rh']), v = { shSag: 0, shFront: 0, shTransv: 0, elSag: 0, wrSag: 0 };
  for (const n of ['lh', 'rh']) {
    const sh = proximalMoment(sk.body, P, C, { f }, `${n}.shoulder`).M, el = proximalMoment(sk.body, P, C, { f }, `${n}.elbow`);
    const h = norm(sub(P.el[n], P.sh[n])), k = 1 / 2 / m;
    v.shSag += Math.abs(dot(sh, P.chest.r)) * k; v.shFront += Math.abs(dot(sh, P.chest.f)) * k; v.shTransv += Math.abs(dot(sh, h)) * k;
    v.elSag += Math.abs(el.axes[0].tau) * k;
    v.wrSag += Math.abs(dot(cross(sub(P.grip[n], P.wr[n]), f[n]), pn.X)) * k; // hand weight neglected [assumption]
  }
  return { ok: true, P, v, elbow: elbowFlex(P, 'rh'), gripWidth: 2 * hw, shoulderBehindHold: P.sh.rh[2], headFromBoard: pn.dist(P.head) };
}

// ------------------------------------------------------------------------------------------------------------ Noé variants (B9)
// Which cause explains the low hand share at 10° (48 %, Noé 62 ± 9)? Next to the base, which stays as it is; information, no verdict.
//  a) hip 5 cm further from the wall than in the base of the same situation (Zampagni 2011: experts' centre of mass ±5 cm further);
//  b) angle-dependent strength of knee and shoulder flexion together (curveFactors); c) both.
// A variant of (ii)/(iii) also starts from the base pose (moved out by the 5 cm).
// down: null = no pose found for at least one case (then nothing can be compared).
export function noeVariants(sk, out, { hy = 1.62 } = {}) {
  const T = {}, holds = noeHolds(sk), angles = [-10, 0, 10, 20, 40];
  const comDist = (r) => +r.pn.dist(segmentsOf(sk.body, r.P).com).toFixed(3);
  const row = (r) => ({ ...summ(r), ...(r.P ? { hipWall: +r.pn.dist(r.P.X).toFixed(3), com: comDist(r), knee: +kneeFlex(r.P, 'rf').toFixed(0),
    elbow: +elbowFlex(r.P, 'rh').toFixed(0), kneeTau: r.res.ok ? +r.res.tau['rf.knee'].flex.toFixed(1) : null,
    shTau: r.res.ok ? +r.res.tau['rh.shoulder'].flex.toFixed(1) : null } : {}) });
  for (const [name, hip, curve] of [['base', 0, false], ['a', 0.05, false], ['b', 0, true], ['c', 0.05, true]]) {
    const t = T[name] = { i: {}, ii: {}, iii: {} }, base = name === 'base';
    const o = (b) => ({ curve, start: { ...b._r.prm, d: b._r.prm.d + hip }, ...(hip ? { hipMin: b._r.pn.dist(b._r.P.X) + hip } : {}) });
    for (const a of [0, 10]) t.i[a] = row(base ? out.i[a]._r : noeImposed(sk, a, o(out.i[a])));
    for (const a of angles) t.ii[a] = row(base ? out.ii[a]._r : freePose(sk, a, holds, o(out.ii[a])));
    for (const a of [-5, 0, 5]) for (const m of ['UP', 'DOWN']) {
      const b = out.iii[hy][`${m} ${a}`];
      t.iii[`${m} ${a}`] = row(base ? b._r : bonelli(sk, a, m, { handY: hy, ...o(b) }));
    }
    t.bands = [t.i[0].feet >= 45 && t.i[0].feet <= 69, t.i[10].hands >= 53 && t.i[10].hands <= 71];
    t.trend = angles.every((a, k) => !k || t.ii[a].hands > t.ii[angles[k - 1]].hands);
    t.down = Object.values(t.iii).some((q) => q.fail) ? null : [-5, 0, 5].every((a) => t.iii[`DOWN ${a}`].hands > t.iii[`UP ${a}`].hands);
  }
  return T;
}

export function checks(sk, { sens = true } = {}) {
  const out = { i: {}, ii: {}, iii: {}, iv: {}, exel: {} }, verdict = [], info = [];
  const v = (name, ok, info) => verdict.push({ name, ok: !!ok, info });
  // (i) imposed Noé
  for (const a of [0, 10]) {
    const r = noeImposed(sk, a);
    out.i[a] = { ...summ(r), hipWall: r.P && +r.pn.dist(r.P.X).toFixed(3), chestWall: r.P && +r.pn.dist(r.P.chestPt).toFixed(3),
      armMiss_mm: +(r.miss * 1000).toFixed(1), elbow: r.P && +elbowFlex(r.P, 'rh').toFixed(0), knee: r.P && +kneeFlex(r.P, 'rf').toFixed(0),
      _r: r };
  }
  v('(i) vertical: feet 57 ± 12 % (band 45–69)', out.i[0].feet >= 45 && out.i[0].feet <= 69, out.i[0].feet);
  v('(i) 10° overhang: hands 62 ± 9 % (band 53–71)', out.i[10].hands >= 53 && out.i[10].hands <= 71, out.i[10].hands);
  // (ii) free pose + trend
  const holds = noeHolds(sk);
  let prev = -Infinity, mono = true;
  for (const a of [-10, 0, 10, 20, 40]) {
    const r = freePose(sk, a, holds);
    out.ii[a] = { ...summ(r), hipWall: r.P && +r.hipWall.toFixed(3), chestWall: r.P && +r.chestWall.toFixed(3), dMin: r.P && +r.dMin.toFixed(3),
      elbow: r.P && +elbowFlex(r.P, 'rh').toFixed(0), knee: r.P && +kneeFlex(r.P, 'rf').toFixed(0), _r: r };
    if (!(out.ii[a].hands > prev)) mono = false;
    prev = out.ii[a].hands;
  }
  for (const a of [0, 10]) v(`(ii) free pose ${a}°: trunk close (hip–wall ≤ closest + 5 cm)`, out.ii[a].hipWall <= out.ii[a].dMin + 0.05,
    { hipWall: out.ii[a].hipWall, closest: out.ii[a].dMin });
  v('(ii) trend hands: slab −10° < 0° < 10° < 20° < 40°', mono, [-10, 0, 10, 20, 40].map((a) => out.ii[a].hands));
  // (iii) Bonelli
  for (const hy of [1.44, 1.62]) {
    const row = out.iii[hy] = {};
    for (const a of [-5, 0, 5]) for (const m of ['UP', 'DOWN']) {
      const r = bonelli(sk, a, m, { handY: hy });
      row[`${m} ${a}`] = { ...summ(r), knee: r.P && +r.knee.toFixed(0), elbow: r.P && +r.elbow.toFixed(0), _r: r };
    }
    for (const a of [-5, 0, 5]) v(`(iii) hand ${hy} m, ${a}°: DOWN hand > UP hand`, row[`DOWN ${a}`].hands > row[`UP ${a}`].hands,
      [row[`DOWN ${a}`].hands, row[`UP ${a}`].hands]);
    for (const m of ['UP', 'DOWN']) v(`(iii) hand ${hy} m, ${m}: hand share rises slab < vertical < overhang`,
      row[`${m} -5`].hands < row[`${m} 0`].hands && row[`${m} 0`].hands < row[`${m} 5`].hands,
      [row[`${m} -5`].hands, row[`${m} 0`].hands, row[`${m} 5`].hands]);
  }
  // |f|/W against Bonelli 2024 Table I (brondata 7g; hand 1.44 m; −5/0/5° = slab/vertical/overhang): information, no band
  const BON = { UP: { hand: [0.02, 0.10, 0.20], feet: [1.01, 0.95, 0.88] }, DOWN: { hand: [0.34, 0.39, 0.44], feet: [0.71, 0.67, 0.64] } };
  for (const hy of [1.44, 1.62]) for (const m of ['UP', 'DOWN']) {
    const mine = [-5, 0, 5].map((a) => out.iii[hy][`${m} ${a}`]);
    info.push({ name: `|f|/W Bonelli, hand ${hy} m, ${m} (slab/vert/overhang)`,
      info: { hand: mine.map((x) => x.handF), handBonelli: BON[m].hand, feet: mine.map((x) => x.feetF), feetBonelli: BON[m].feet } });
  }
  // (v) Exel 2023: hanging, external joint moments (N·m/kg) next to mean ± SD. Information, no verdict (user decision 12-22): the paper
  // does not give the wrist–finger distance, the trunk angle or the direction of the lateral force, and these set the moments.
  for (const e of [180, 135, 90]) {
    const h = exelHang(sk, e);
    out.exel[e] = h.ok ? { elbow: +h.elbow.toFixed(1), ...Object.fromEntries(Object.entries(h.v).map(([k, x]) => [k, +x.toFixed(3)])),
      gripWidth: +h.gripWidth.toFixed(3), shoulderBehindHold: +h.shoulderBehindHold.toFixed(3), headFromBoard: +h.headFromBoard.toFixed(3) } : { fail: h.why };
    for (const [k, [mu, sd]] of Object.entries(EXEL[e])) {
      const x = h.ok ? h.v[k] : NaN;
      info.push({ name: `(v) Exel hang, elbow ${e}°: ${k} ${mu} ± ${sd} N·m/kg`, info: { model: +x.toFixed(3), inside: Math.abs(x - mu) <= sd } });
    }
  }
  // information: lateral hold force of 5 kg per hand (paper: "in the order of 4 to 6 kg" higher in the lock-offs; per hand and direction not
  // stated), outward and inward
  for (const e of [180, 135, 90]) for (const s of [1, -1]) {
    const h = exelHang(sk, e, { lateral: s * 5 * G });
    info.push({ name: `Exel hang ${e}°, lateral ${s > 0 ? 'outward' : 'inward'} 5 kg per hand`, info: h.ok ? h.v : h.why });
  }
  // (iv) sensitivity
  if (sens) {
    const variants = [['arm×0.7', { strength: strengthOf(sk.body, { arm: 0.7 }) }], ['arm×1.3', { strength: strengthOf(sk.body, { arm: 1.3 }) }],
      ['μfoot 0.7', { muFoot: 0.7 }], ['μfoot 1.1', { muFoot: 1.1 }], ['fmax×0.6', { fmaxBW: FMAX_BW.crimp * 0.6 }], ['fmax×1.5', { fmaxBW: FMAX_BW.crimp * 1.5 }]];
    for (const [name, opt] of variants) {
      const row = out.iv[name] = {};
      for (const a of [0, 10]) row[`i ${a}`] = summ(noeImposed(sk, a, opt));
      let pv = -Infinity, mo = true;
      for (const a of [-10, 0, 10, 20, 40]) { const s = summ(freePose(sk, a, holds, { ...opt, budget: 2500 })); row[`ii ${a}`] = s; if (!(s.hands > pv)) mo = false; pv = s.hands; }
      for (const a of [-5, 0, 5]) for (const m of ['UP', 'DOWN']) row[`iii ${m} ${a}`] = summ(bonelli(sk, a, m, { ...opt, budget: 5000 }));
      const bandI = row['i 0'].feet >= 45 && row['i 0'].feet <= 69 && row['i 10'].hands >= 53 && row['i 10'].hands <= 71;
      const down = [-5, 0, 5].every((a) => row[`iii DOWN ${a}`].hands > row[`iii UP ${a}`].hands);
      v(`(iv) ${name}: (i) in the bands`, bandI, [row['i 0'].feet, row['i 10'].hands]);
      v(`(iv) ${name}: (ii) trend`, mo, [-10, 0, 10, 20, 40].map((a) => row[`ii ${a}`].hands));
      v(`(iv) ${name}: (iii) DOWN > UP`, down, [-5, 0, 5].map((a) => [row[`iii DOWN ${a}`].hands, row[`iii UP ${a}`].hands]));
    }
  }
  return { out, verdict, info };
}

export function run({ key = KEY, sens = true, variants = true } = {}) {
  const sk = skeleton(key);
  const t0 = Date.now();
  const unit = unitTests(sk);
  const ch = checks(sk, { sens });
  if (variants) ch.out.variants = noeVariants(sk, ch.out);
  return { key, body: { mass: sk.body.mass, height: sk.body.height, sex: sk.body.sex }, strength: strengthOf(sk.body), unit, ...ch,
    ms: Date.now() - t0 };
}

export function report(r, { all = false } = {}) {
  const lines = [];
  const show = (x) => JSON.stringify(x, (k, v) => (k === '_r' ? undefined : typeof v === 'number' ? +v.toFixed(4) : v));
  const red = r.unit.filter((u) => !u.ok), vr = r.verdict.filter((u) => !u.ok);
  lines.push(`unit tests: ${r.unit.length - red.length}/${r.unit.length} green; checks: ${r.verdict.length - vr.length}/${r.verdict.length} green; ${r.ms} ms`);
  for (const u of (all ? r.unit : red)) lines.push(`${u.ok ? 'ok ' : 'RED'} ${u.name} ${show(u.info)}`);
  if (all) for (const u of r.info) lines.push(`info ${u.name} ${show(u.info)}`);
  for (const u of (all ? r.verdict : vr)) lines.push(`${u.ok ? 'ok ' : 'RED'} ${u.name} ${show(u.info)}`);
  for (const [k, x] of Object.entries(r.out.variants || {})) lines.push(`variant ${k}: vertical feet ${x.i[0].feet}, 10° hands ${x.i[10].hands}, `
    + `trend ${x.trend} ${[-10, 0, 10, 20, 40].map((a) => x.ii[a].hands)}, DOWN > UP ${x.down}`);
  return lines.join('\n');
}

// Node: run directly
if (typeof window === 'undefined' && typeof process !== 'undefined' && process.argv[1]?.endsWith('staticsTest.js')) {
  const r = run({ sens: !process.argv.includes('--nosens') });
  console.log(report(r, { all: process.argv.includes('--all') }));
  if (process.argv.includes('--json')) console.log(JSON.stringify({ exel: r.out.exel, i: r.out.i, ii: r.out.ii, iii: r.out.iii, iv: r.out.iv, variants: r.out.variants, strength: r.strength, body: r.body },
    (k, v) => (k === '_r' ? undefined : typeof v === 'number' ? +v.toFixed(4) : v), 1));
}
