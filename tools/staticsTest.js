// Step 0c: tests of the static-equilibrium measure (src/body/mass.js, strength.js, statics.js) – unit tests with hand-calculated
// answers and the checks against climbing research. A MEASURE only: nothing in the game uses statics yet.
// The choices (strength tables, body data, μ, fmax, the bands) were fixed BEFORE these tests (notes 0c-vooraf.md): when a check
// fails it is reported, not tuned.
//
//   Browser console:  T = await import('/tools/staticsTest.js'); r = T.run(); T.report(r)
//   Node (with a stub for 'three', see the notes):  node --import <loader> tools/staticsTest.js
//
// Poses are built here with a small stand-alone builder on Erika's skeleton (reachData.js: torso points and segment lengths from the
// T-pose): pelvis position/tilt, spine flexion, elbow and knee direction; arms and legs by two-link IK. Panel frame: x = right
// (the climber faces the wall), y = up along the panel, d = out of the panel towards the climber; angle a > 0 = overhang.
import { BODIES, THICK } from '../src/bodies.js';
import { REACH_DATA } from '../src/reachData.js';
import { strengthOf, FMAX_BW, MU, G } from '../src/body/strength.js';
import { statics, qp, proximalMoment } from '../src/body/statics.js';
import { lumbarFraction, add, sub, mul, dot, cross, len, norm, lerp } from '../src/body/mass.js';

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
  const cost = (q) => {
    const P = buildPose(sk, pn, holds, mk(q));
    const miss = Math.abs(len(sub(P.el.rh, P.sh.rh)) - sk.arm[0]); // the upper arm must fit between shoulder and elbow
    const pen = penalty(P, checkPose(sk, pn, P));
    if (pen) return pen + 10 * miss;
    return pn.dist(P.X) + pn.dist(P.chestPt) + 1e3 * miss * miss + 10 * miss;
  };
  const starts = [];
  for (const y of [0.85, 0.95]) for (const d of [0.25, 0.35]) starts.push({ y, d, pitch: 0, spine: 0, arm: 0, leg: 0.6 });
  const s = patternSearch(cost, starts, { y: 0.05, d: 0.05, pitch: 8 * D, spine: 8 * D, leg: 15 * D }, { budget: 6000 });
  const P = buildPose(sk, pn, holds, mk(s.p));
  const miss = P ? Math.abs(len(sub(P.el.rh, P.sh.rh)) - sk.arm[0]) : Infinity;
  const ok = miss < 0.005 && valid(sk, pn, P);
  const res = ok ? statics(sk.body, P, contactsOf(sk, pn, P, ['lh', 'rh', 'lf', 'rf'], opt), { strength: opt.strength })
    : { ok: false, why: `imposed pose not possible (upper arm misses ${(miss * 100).toFixed(1)} cm; ${checkPose(sk, pn, P).join(', ')})` };
  return { pn, P, prm: s.p, miss, res, evals: s.evals };
}

// (ii) free pose: same holds, the rough search minimises the statics effort (no other preference); hard: collisions, limits
export function freePose(sk, aDeg, holds, opt = {}) {
  const pn = panel(aDeg);
  const limbs = ['lh', 'rh', 'lf', 'rf'];
  const cost = (q) => {
    const P = buildPose(sk, pn, holds, symPrm(q));
    const pen = penalty(P, checkPose(sk, pn, P));
    if (pen) return pen;
    const r = statics(sk.body, P, contactsOf(sk, pn, P, limbs, opt), { strength: opt.strength });
    return r.ok ? r.effort : Infinity;
  };
  const starts = [];
  for (const y of [0.75, 0.95]) for (const d of [0.22, 0.4]) for (const arm of [0, 40 * D]) starts.push({ y, d, pitch: 0, spine: 0, arm, leg: 0.6 });
  const s = patternSearch(cost, starts, { y: 0.06, d: 0.06, pitch: 8 * D, spine: 8 * D, arm: 20 * D, leg: 20 * D }, { budget: opt.budget ?? 4000 });
  if (!(s.c < BIG)) return { pn, P: null, res: { ok: false, why: 'no allowed pose found' }, prm: null };
  const P = buildPose(sk, pn, holds, symPrm(s.p));
  const res = statics(sk.body, P, contactsOf(sk, pn, P, limbs, opt), { strength: opt.strength });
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
    const pen = penalty(P, checkPose(sk, pn, P, { skip: { lh: true } }), ex);
    if (pen) return pen;
    const r = statics(sk.body, P, contactsOf(sk, pn, P, limbs, opt), { strength: opt.strength });
    return r.ok ? r.effort : Infinity;
  };
  const starts = [];
  const ys = mode === 'UP' ? [0.92, 0.97] : [0.6, 0.75];
  for (const y of ys) for (const d of [0.2, 0.3, 0.45]) for (const x of [0, 0.1]) starts.push({ x, y, d, pitch: 0, yaw: 0, roll: 0, spine: 0, arm: 0, legL: 0.5, legR: 0.5 });
  const s = patternSearch(cost, starts, { x: 0.04, y: 0.04, d: 0.05, pitch: 8 * D, yaw: 10 * D, roll: 6 * D, spine: 8 * D, arm: 20 * D, legL: 20 * D, legR: 20 * D },
    { budget: opt.budget ?? 8000 });
  if (!(s.c < BIG)) return { pn, P: null, res: { ok: false, why: 'no allowed pose found' } };
  const P = buildPose(sk, pn, holds, prmOf(s.p));
  const res = statics(sk.body, P, contactsOf(sk, pn, P, limbs, opt), { strength: opt.strength });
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
// Hang on two holds 0.4 m apart (about shoulder width + a bit [assumption]), arms symmetric, elbow bent to `elbowDeg` (interior angle
// between upper arm and forearm), elbows pointing away from the wall (anatomical: the forearm folds forward, so the elbow goes back).
// The pelvis height is found so that shoulder–wrist distance matches the elbow angle; x and d put the centre of mass under the hands.
export function exelHang(sk, elbowDeg) {
  const pn = panel(0), [l1, l2] = sk.arm;
  const dT = Math.min(l1 + l2 - 1e-4, Math.sqrt(l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(elbowDeg * D)));
  const holds = { lh: [-0.2, 2.2], rh: [0.2, 2.2], lf: [-0.1, 0], rf: [0.1, 0] };
  let prm = { X: [0, 2.2 - 0.07 - dT - sk.sh[1], 0.05], pitch: 0, spine: 0, free: { lf: true, rf: true }, bulge: pn.N };
  // strength limits must not block the mechanics (this is a check of the moments, not of the effort): all strengths ×10
  const strength = strengthOf(sk.body, { arm: 10, trunk: 10, leg: 10, hip: 10 });
  let P = null, res = null;
  for (let it = 0; it < 80; it++) {
    P = buildPose(sk, pn, holds, prm);
    res = statics(sk.body, P, contactsOf(sk, pn, P, ['lh', 'rh'], { fmaxBW: 3 }), { strength });
    if (!res.ok && !res.com) return { ok: false, why: res.why };
    const mid = mul(add(P.grip.lh, P.grip.rh), 0.5), c = res.com;
    const dist = len(sub(P.wr.rh, P.sh.rh));
    if (res.ok && Math.abs(dist - dT) < 1e-5) break; // converged: P and res belong together (the centre of mass is on the line of the holds)
    prm = { ...prm, X: [prm.X[0] + (mid[0] - c[0]), prm.X[1] + 0.7 * (dist - dT), prm.X[2] + (mid[2] - c[2])] };
  }
  if (P.miss > 1e-6) return { ok: false, why: `arm out of reach (${P.miss})` };
  if (!res.ok) return { ok: false, why: res.why };
  const C = contactsOf(sk, pn, P, ['lh', 'rh']), m = sk.body.mass, v = { shSag: 0, shFront: 0, shTransv: 0, elSag: 0, wrSag: 0 };
  for (const n of ['lh', 'rh']) {
    const sh = proximalMoment(sk.body, P, C, res, `${n}.shoulder`), el = proximalMoment(sk.body, P, C, res, `${n}.elbow`);
    const tau = (pm, a) => pm.axes.find((x) => x.name === a).tau;
    v.shSag += Math.abs(tau(sh, 'flex')) / 2 / m; v.shFront += Math.abs(tau(sh, 'abd')) / 2 / m; v.shTransv += Math.abs(tau(sh, 'rot')) / 2 / m;
    v.elSag += Math.abs(tau(el, 'flex')) / 2 / m;
    // wrist: moment of the hold force about the wrist, component about the left–right axis (hand weight neglected [assumption])
    v.wrSag += Math.abs(dot(cross(sub(P.grip[n], P.wr[n]), res.f[n]), pn.X)) / 2 / m;
  }
  return { ok: true, P, res, v, elbow: elbowFlex(P, 'rh'), com: res.com };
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
  // (v) Exel 2023: hanging, external joint moments (N·m/kg) inside mean ± SD (SD band)
  for (const e of [180, 135, 90]) {
    const h = exelHang(sk, e);
    out.exel[e] = h.ok ? { elbow: +h.elbow.toFixed(1), ...Object.fromEntries(Object.entries(h.v).map(([k, x]) => [k, +x.toFixed(3)])) } : { fail: h.why };
    for (const [k, [mu, sd]] of Object.entries(EXEL[e])) {
      const x = h.ok ? h.v[k] : NaN;
      v(`(v) Exel hang, elbow ${e}°: ${k} ${mu} ± ${sd} N·m/kg`, Math.abs(x - mu) <= sd, +x.toFixed(3));
    }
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

export function run({ key = KEY, sens = true } = {}) {
  const sk = skeleton(key);
  const t0 = Date.now();
  const unit = unitTests(sk);
  const ch = checks(sk, { sens });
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
  return lines.join('\n');
}

// Node: run directly
if (typeof window === 'undefined' && typeof process !== 'undefined' && process.argv[1]?.endsWith('staticsTest.js')) {
  const r = run({ sens: !process.argv.includes('--nosens') });
  console.log(report(r, { all: process.argv.includes('--all') }));
  if (process.argv.includes('--json')) console.log(JSON.stringify({ exel: r.out.exel, i: r.out.i, ii: r.out.ii, iii: r.out.iii, iv: r.out.iv, strength: r.strength, body: r.body },
    (k, v) => (k === '_r' ? undefined : typeof v === 'number' ? +v.toFixed(4) : v), 1));
}
