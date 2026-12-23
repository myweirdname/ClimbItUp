// Pose per stance: the pelvis (position + turn / sideways tilt / fore-aft) and the spine are solved TOGETHER with arms
// and legs, with one cost function, once per stance (not per frame). A real climber solves a lot with the hip:
// turning in (hip against the wall, drop knee, backstep), tilting the pelvis, bending sideways – without that all
// adjustment has to come from arms and legs (frog, "karate kick", twisted thigh).
//
// Place in the chain: rules (rules.js) → map (reach.js) → POSE PER STANCE (this file) → transition
// (body/transition.js) → frame by frame (rigClimber.js). Called by RigClimber.solveStanceNow (stance B) and
// planKeys (intermediate pose A').
//
// Input: the 4 holds of the stance (after the move), the foot variants (toes / inside edge / outside edge, rig.js) and where the
// game rules put the pelvis (hipTarget). Output: 9 numbers (PAR) + the chosen foot variant per foot + the chosen
// knee/elbow direction (world), which the per-frame solver gets as a target.
//
// Cost = anatomical cost of arms and legs (solveArm/solveLeg in anatomy.js, foot variant as in RigClimber.footStanceCost)
//      + spine (same limits as the pose audit) + collision of the torso with wall and holds
//      + effort (centre of mass horizontally above the feet, ⊥ gravity, when the feet are on the wall; arms not bent needlessly)
//      + small preference (facing the wall, upright with respect to gravity, close to where the game rules put the pelvis).
// Search: a handful of starting poses per technique (frontal at different distances, turned in left/right, the
// previous solution), then local refinement with a pattern search (like plan() in rules.js).
import * as THREE from 'three';
import { SIDE, runSync } from './util.js';
import { wp, penetration, holdsNear, wristTarget, footTargets, FOOT_VARIANTS, gripPair, clavKid } from './rig.js';
import { DIMS_STD } from './thickness.js';
import { LIM, jointCost } from './anatomy.js';
import { wall, env } from './wallShape.js';
import { clearElbow } from './body/clear.js';
import { IDENT, gravityIn } from './frame.js';
import { gripWorld, HOLD_RADIUS } from './holds.js';
import { SHAPE } from './thickness.js';

const DEG = Math.PI / 180;

// Parameters: pelvis relative to where the rules put it (dx, dy in m), distance hip bone–wall (z, m), pelvis turn
// about the vertical axis (yaw: + = right hip towards the wall), sideways tilt (roll: + = right hip down),
// fore-aft (pitch: + = upper body back, relative to the stance frame), spine relative to the pelvis (flex: + = forward, lat, rot) in radians.
export const PAR = ['dx', 'dy', 'z', 'yaw', 'roll', 'pitch', 'flex', 'lat', 'rot'];
const YAW_MAX = 60, FRONT = 15; // degrees: the pelvis turns at most YAW_MAX; up to FRONT it is still called frontal (see TECH)
const LO = [-0.12, -0.12, 0.18, -YAW_MAX * DEG, -25 * DEG, -20 * DEG, -25 * DEG, -30 * DEG, -40 * DEG];
const HI = [0.12, 0.12, 0.55, YAW_MAX * DEG, 25 * DEG, 25 * DEG, 45 * DEG, 30 * DEG, 40 * DEG];
const STEP = [0.04, 0.04, 0.05, 15 * DEG, 8 * DEG, 8 * DEG, 10 * DEG, 8 * DEG, 12 * DEG];
export const NEUTRAL = (z) => [0, 0, z, 0, 0, 0, 0, 0, 0];
export const HIP_Z = 0.23; // hip bone–wall when hanging without feet: the pose is then NEUTRAL(HIP_Z)

// Weights (same scale as jointCost in anatomy.js: 0.3 = at the norm limit, 6 = 10° beyond the norm)
export const W = {
  shift: 0.5,    // per (8 cm)² away from where the game rules put the pelvis (balance above the feet)
  effort: 1.0,   // per (10 cm)² centre of mass horizontally (⊥ gravity) further from the feet than EFFORT_Z (only with a foot on the wall)
  bend: 1.0,     // per (90°)² elbow flexion of an arm on a hold (hanging with straight arms saves stamina)
  yaw: 0.3, roll: 0.4, pitch: 0.4, // preference for facing the wall (yaw, roll) and upright w.r.t. gravity (pitch): per (30°)² / (15°)² / (15°)²
  hit: 8,        // per cm torso/head in the wall or a hold (B.body distances as pose() enforces them)
  short: 50,     // per cm that an arm falls more than 2 cm short (the clavicle can give ~2–5 cm) or a leg falls short
  // Intermediate pose A' of a move (S.reach): per cm that the shoulder/hip joint of the free limb is further
  // from its NEW hold than REACH_A × its length. Soft (the body still moves on towards B while reaching),
  // but clear: 1 cm costs as much as a joint ~3° beyond its norm.
  reach: 2,
  // A' (S.near): the weight shift is a small movement (PREP = a quarter of the move); per (10 cm)² that the pelvis
  // is further from the current pose A, and nearTurn per (30°)² that pelvis or spine turns/tilts differently: the weight
  // shifts, the body only turns along during the reach (A' → B). Without this the pelvis turned up to 460°/s in those ~0.2 s.
  near: 0.5, nearTurn: 3,
};
const REACH_A = 0.95;
// m: a centre of mass up to this far (horizontally) in front of the feet costs no extra stamina. Calibrated on the vertical wall,
// where the feet stand on the wall and "in front of the feet" = "from the wall" (hall step b0: one rule "centre of mass above the
// feet", review-testzaal §2.6; the real balance with force cones follows in step c).
const EFFORT_Z = 0.25;

// Choosing the technique. On a vertical wall with the feet under you, frontal (chest and pelvis
// towards the wall) is the normal stance; turning in (drop knee, backstep, hip against the wall) is a technique you choose
// because it gains something. Measured after step 3 (Megan, 105 stances): in 2 of 3 stances turned in differed less than
// 2 points from frontal, usually only because the centre of mass got a few cm closer to the wall – yet the
// pelvis was turned in > 15° in 81% of the stances ("too often", user's verdict). That is why each technique is
// searched separately and a turned-in stance only wins by a clear margin:
//  - turn: this is the cost of a joint that has to go 5° (the measurement error, TOL) beyond its norm (jointCost: 1 + 5·0.5² = 2.25,
//    minus 0.3 at the norm limit) → turn in if frontal would otherwise need a joint clearly beyond the norm (frog,
//    twisted thigh) or if it gains as much elsewhere;
//  - flip: the brake against turning over only applies to switching sides (+50° → −50°: the legs cross during the move),
//    not to going back to frontal. Same threshold;
//  - front: up to this much turn is still called frontal (like the pose audit: > 15° = turned in).
const TECH = { turn: 2, flip: 2, front: FRONT * DEG };
// turning range (degrees) of every technique: one source for the solver below and for RigClimber (keeping the technique, yawLim)
export const TECH_YAW = { frontal: [-FRONT, FRONT], 'right in': [FRONT, YAW_MAX], 'left in': [-YAW_MAX, -FRONT] };
// Torso/chest/head to the wall: c.dims.minZ (thicknesses of the character + margin, thickness.js; same as B.body: otherwise pose pushes
// the body away)

const qa = (axis, ang) => new THREE.Quaternion().setFromAxisAngle(axis, ang);
const basis = (F) => new THREE.Matrix4().makeBasis(F.r, F.u, F.f);
// Rotation (world) that brings frame A onto B
export function frameTurn(A, Bf) {
  return new THREE.Quaternion().setFromRotationMatrix(basis(Bf).multiply(basis(A).transpose()));
}

// Measure the torso in the T-pose (once, on load): hip joints relative to the hip bone, the spine chain up to the chest,
// shoulders/neck/head relative to the chest. In the T-pose pelvis and chest axes are the anatomical axes of the body.
// Clavicle (if the model has one): root relative to the chest and direction to the shoulder head (rig.js clavKid), which
// raiseClavicle looks at – so that the plan can predict the shoulder the way pose sets it (rig.js clavShoulder).
export function measureTorso(B, an) {
  const hips = wp(B.hips), chest = wp(an.chest), P = an.axes(B.hips);
  const chain = [];
  for (let b = an.chest; b && b !== B.hips; b = b.parent) chain.unshift(b);
  const seg = [];
  let prev = hips;
  for (const b of chain) { const p = wp(b); seg.push(p.clone().sub(prev)); prev = p; }
  return {
    r0: P.r.clone(), u0: P.u.clone(), f0: P.f.clone(), chain, seg,
    hip: { lf: wp(B.lf[0]).sub(hips), rf: wp(B.rf[0]).sub(hips) },
    sh: { lh: wp(B.lh[0]).sub(chest), rh: wp(B.rh[0]).sub(chest) },
    neck: wp(B.neck || B.head).sub(chest), head: wp(B.head).sub(chest),
    clav: B.clav && B.clav.lh && B.clav.rh ? { lh: wp(B.clav.lh).sub(chest), rh: wp(B.clav.rh).sub(chest) } : null,
    clavV: B.clav && B.clav.lh && B.clav.rh
      ? { lh: wp(clavKid(B.clav.lh)).sub(wp(B.clav.lh)).normalize(), rh: wp(clavKid(B.clav.rh)).sub(wp(B.clav.rh)).normalize() } : null,
  };
}

// Body for parameters p with the hip bone at X: axes of pelvis (P) and chest (T), hip and shoulder joints,
// chest, neck, head. The spine rotation is divided equally over the spine bones (the way pose() sets them).
// X and p in the stance frame F (frame.js; the T-pose axes of M = the stance frame), result in the world: the rotation of F comes
// before the pelvis rotation (natural wall: F = IDENT, nothing converted).
export function bodyAt(M, X, p, F = IDENT) {
  const b = bodyLocal(M, X, p);
  if (F.ident) return b;
  b.Q.premultiply(F.q); b.QT.premultiply(F.q);
  for (const A of [b.P, b.T]) for (const k of ['r', 'u', 'f']) F.dirToWorld(A[k], A[k]);
  for (const v of [b.X, b.chest, b.hip.lf, b.hip.rf, b.sh.lh, b.sh.rh, b.neck, b.head]) F.toWorld(v, v);
  if (b.clav) { for (const n of ['lh', 'rh']) { F.toWorld(b.clav[n], b.clav[n]); F.dirToWorld(b.clavV[n], b.clavV[n]); } }
  return b;
}
function bodyLocal(M, X, p) {
  const Q = qa(M.u0, p[3]).multiply(qa(M.f0, p[4])).multiply(qa(M.r0, p[5]));
  const w = M.r0.clone().multiplyScalar(-p[6]).addScaledVector(M.f0, p[7]).addScaledVector(M.u0, p[8]);
  const ang = w.length();
  const Qs = ang > 1e-9 ? qa(w.divideScalar(ang), ang) : new THREE.Quaternion();
  const part = new THREE.Quaternion().slerp(Qs, 1 / M.seg.length);
  const cum = new THREE.Quaternion(), chest = X.clone();
  for (const s of M.seg) { chest.add(s.clone().applyQuaternion(cum).applyQuaternion(Q)); cum.multiply(part); }
  const QT = Q.clone().multiply(Qs);
  const F = (q) => ({ r: M.r0.clone().applyQuaternion(q), u: M.u0.clone().applyQuaternion(q), f: M.f0.clone().applyQuaternion(q) });
  const at = (o, q, from) => from.clone().add(o.clone().applyQuaternion(q));
  return {
    Q, QT, P: F(Q), T: F(QT), X: X.clone(), chest,
    hip: { lf: at(M.hip.lf, Q, X), rf: at(M.hip.rf, Q, X) },
    sh: { lh: at(M.sh.lh, QT, chest), rh: at(M.sh.rh, QT, chest) },
    neck: at(M.neck, QT, chest), head: at(M.head, QT, chest),
    // clavicle (rig.js clavShoulder): root and direction to its child bone
    clav: M.clav ? { lh: at(M.clav.lh, QT, chest), rh: at(M.clav.rh, QT, chest) } : null,
    clavV: M.clav ? { lh: M.clavV.lh.clone().applyQuaternion(QT), rh: M.clavV.rh.clone().applyQuaternion(QT) } : null,
  };
}

// Solve the stance. c = RigClimber; S = { holds: {lh, rh, lf, rf}, shared: {...}, hip: Vector3 (rules),
// cur: { lf, rf } (current foot variant if the foot is already on that hold, otherwise null), hist: { lf, rf } (knee as
// it is now, for a foot that stays put), pathHard (see choose in anatomy.js), prev: previous solution }.
// yawLim = [min, max] in degrees: only for measurements (tools/poseAudit.js: best frontal vs. best turned-in stance).
// Intermediate pose A' of a move (body/transition.js planKeys): S.reach = { n, target } (the free limb is still on its
// old hold in S.holds; its joint must be able to reach its new hold: cost W.reach), S.feetVars = { lf: [psi…] }
// (allowed foot variants), S.wide (m: how far the pelvis may be from S.hip), S.extra = [par…] (extra starting poses),
// S.histArm = { lh: { prev, prevAnt } } (elbow as it is now: like S.hist for the knee), S.near = par of A.
// solveStanceGen = the same in pieces (generator: `yield` after every evaluation, see runSync in util.js); the game spreads
// the work over a few frames this way (RigClimber.update), same computation and result.
// budget = evaluations per technique for the pattern search; default c.stanceBudget (RigClimber, debug screen / ?search=,
// default 45), Infinity = search until converged.
export function solveStance(c, S, opts) {
  return runSync(solveStanceGen(c, S, opts));
}
export function* solveStanceGen(c, S, { steps = 12, budget = c.stanceBudget ?? 45, yawLim = null, lim = null } = {}) {
  const t0 = performance.now();
  const M = c.torsoModel, an = c.anat;
  const D = c.dims || DIMS_STD, MIN_Z = D.minZ, R = D.seg; // distances and thicknesses of this body
  const hands = ['lh', 'rh'].filter((n) => S.holds[n]), feet = ['lf', 'rf'].filter((n) => S.holds[n]);
  const Fs = c.standF || IDENT; // stance frame of the climber (S.hip and the pelvis parameters are in it)
  const near = holdsNear(c.obstacles, Fs.toWorld(S.hip));
  const wrist = {}, ft = {};
  for (const n of hands) wrist[n] = wristTarget(S.holds[n], SIDE[n], S.shared[n]);
  for (const n of feet) {
    const vars = S.shared[n] || !c.footSize ? [0] : S.feetVars?.[n] || Object.values(FOOT_VARIANTS);
    ft[n] = vars.map((psi) => [psi, footTargets(S.holds[n], SIDE[n], S.shared[n], psi, c.footSize)]);
  }
  // spine range at this character's flexibility (same LIM as the pose audit), zero position as in angles()
  const L = an.flexibility, lv = (p) => p[0] + (L - 1) * (p[1] - p[0]), Z = an.zero.spine;
  const SP = { flex: [-lv(LIM.spine.ext), lv(LIM.spine.flex)], lat: lv(LIM.spine.lat), rot: lv(LIM.spine.rot) };
  // gravity in the stance frame (frame.js gravityIn): upright pitch and the horizontal direction away from the wall; height of the
  // feet along the wall (their holds, like the contacts of the game rules)
  const G = gravityIn(Fs, env.g), _l = new THREE.Vector3();
  let footY = 0;
  for (const n of feet) footY += Fs.toLocal(gripWorld(S.holds[n], false), _l).y / feet.length;

  const legCache = new Map();
  let evals = 0;
  const evalP = (p, fine = false) => {
    evals++;
    const b = bodyAt(M, new THREE.Vector3(S.hip.x + p[0], S.hip.y + p[1], p[2]), p, Fs), X = b.X; // (X: hip bone, world)
    const parts = { legs: 0, arms: 0, back: 0, collision: 0, effort: 0, preference: 0, reach: 0 };
    // legs (depend only on the pelvis: in the cache)
    const key = fine ? null : p.slice(0, 6).map((v) => v.toFixed(4)).join();
    let legs = key && legCache.get(key);
    if (!legs) {
      legs = { cost: 0, pick: {} };
      for (const n of feet) {
        let best = null, cur = null;
        for (const [psi, f] of ft[n]) {
          const r = c.footStanceCost(n, b.hip[n], S.holds[n], S.shared[n], psi, { P: b.P, steps: fine ? undefined : steps, holds: near, ft: f,
            hist: S.hist?.[n], pathHard: S.pathHard });
          r.psi = psi;
          // hard condition: the ankle is on the hold (a leg cannot give like a clavicle)
          const [l1, l2] = c.seg[n], short = b.hip[n].distanceTo(f.ankle) - (l1 + l2) * 0.995;
          if (short > 0) r.c += W.short * short / 0.01;
          if (!best || r.c < best.c) best = r;
          if (psi === S.cur?.[n]) cur = r;
        }
        // hysteresis: the current foot variant stays at (almost) equal cost
        if (cur && cur.c <= best.c + 0.3 + 0.1 * best.c) best = cur;
        legs.cost += best.c;
        legs.pick[n] = best;
      }
      if (key) legCache.set(key, legs);
    }
    parts.legs = legs.cost;
    // arms
    const arms = {};
    for (const n of hands) {
      const [l1, l2] = c.seg[n], Sh = b.sh[n];
      const clear = clearElbow(X, b.neck, null, c.dims);
      const sol = an.solveArm(n, Sh, wrist[n], ...gripPair(S.holds[n], SIDE[n], Fs), { l1, l2, T: b.T, clear, steps: fine ? undefined : steps,
        ...(S.histArm?.[n] || {}) });
      let cost = sol ? sol.cost + W.bend * (sol.angles.eflex / 90) ** 2 : 0;
      const short = Sh.distanceTo(wrist[n]) - (l1 + l2);
      if (short > 0.02) cost += W.short * (short - 0.02) / 0.01;
      parts.arms += cost;
      arms[n] = sol;
    }
    // A': can the free limb reach its new hold from here?
    if (S.reach) {
      const n = S.reach.n, root = n[1] === 'h' ? b.sh[n] : b.hip[n], [l1, l2] = c.seg[n];
      const over = root.distanceTo(S.reach.target) - REACH_A * (l1 + l2);
      if (over > 0) parts.reach = W.reach * over / 0.01;
    }
    // spine (chest relative to pelvis), measured as in Anatomy.angles()
    const tr = an.trunk(b.P, b.T);
    parts.back = jointCost(tr.flex - Z.flex, SP.flex[0], SP.flex[1], 0) + jointCost(tr.lat - Z.lat, -SP.lat, SP.lat, 0) +
      jointCost(tr.rot - Z.rot, -SP.rot, SP.rot, 0);
    // torso and head: not in the wall or a hold
    let hit = Math.max(0, MIN_Z.hips - wall.dist(X)) + Math.max(0, MIN_Z.chest - wall.dist(b.chest)) + Math.max(0, MIN_Z.head - wall.dist(b.head));
    hit += penetration(X, b.chest, R.torso, near).hold + penetration(b.chest, b.neck, R.chest, near).hold +
      penetration(b.head, b.head, R.head, near).hold;
    parts.collision = W.hit * hit / 0.01;
    // effort: centre of mass (torso + head, rough distribution) horizontally above the feet when the feet help carry.
    // comD = how far it is in front of the feet; free = how far it has to be at least, with the body EFFORT_Z from the wall at
    // this height (slab: ≤ 0, i.e. it can be right above the feet; overhang: the wall itself leans out). Vertical wall: comD =
    // distance to the wall, free = EFFORT_Z.
    if (feet.length) {
      const up = (P) => (Fs.toLocal(P, _l).y - footY) * G.hy;
      const comH = 0.5 * up(X) + 0.35 * up(b.chest) + 0.15 * up(b.head);
      const comD = 0.5 * wall.dist(X) * G.hz + 0.35 * wall.dist(b.chest) * G.hz + 0.15 * wall.dist(b.head) * G.hz + comH;
      const free = Math.max(0, EFFORT_Z * G.hz + comH);
      parts.effort = W.effort * (Math.max(0, Math.abs(comD) - free) / 0.1) ** 2;
    }
    if (S.near) for (let i = 0; i < 9; i++) parts.preference += (i < 3 ? W.near : W.nearTurn) * ((p[i] - S.near[i]) / (i < 3 ? 0.1 : 30 * DEG)) ** 2;
    parts.preference += W.shift * (p[0] * p[0] + p[1] * p[1]) / 0.0064 + W.yaw * (p[3] / (30 * DEG)) ** 2 +
      W.roll * (p[4] / (15 * DEG)) ** 2 + W.pitch * ((p[5] - G.pitch) / (15 * DEG)) ** 2;
    const cost = parts.legs + parts.arms + parts.back + parts.collision + parts.effort + parts.preference + parts.reach;
    return { cost, parts, b, legs, arms, tr };
  };

  const lo = LO.slice(), hi = HI.slice();
  // pitch range: the same range around upright w.r.t. gravity (slab: further back, overhang: further forward relative to the panel)
  lo[5] += Math.min(0, G.pitch); hi[5] += Math.max(0, G.pitch);
  if (yawLim) { lo[3] = yawLim[0] * DEG; hi[3] = yawLim[1] * DEG; }
  // lim = { i: [min, max] } (radians, PAR index): extra limits, e.g. the intermediate pose A'' of a transition (body/transition.js
  // planGap: not turning faster than KEY_TURN_RATE from the previous key pose)
  if (lim) for (const [i, [a, b]] of Object.entries(lim)) { lo[i] = Math.max(lo[i], a); hi[i] = Math.min(hi[i], b); }
  if (S.wide) { lo[0] = lo[1] = -S.wide; hi[0] = hi[1] = S.wide; }
  // yr = [min, max] turn for this technique (within lo/hi)
  const clampP = (p, yr = [lo[3], hi[3]]) => p.map((v, i) => (i === 3 ? Math.min(yr[1], Math.max(yr[0], v)) : Math.min(hi[i], Math.max(lo[i], v))));
  // pattern search from p0: every parameter ±step, take the first improvement; no improvement → halve the steps (at most 3
  // times) or stop when the budget (evaluations) is used up. Hall step b0: the default budget of 45 per technique stops
  // almost every stance before it has converged (start stance on the hall: 17 of 18 problems); searching until converged
  // (budget Infinity) moves every stance and with it every move of the natural wall – left for a later step.
  const search = function* (p0, left, yr) {
    let p = clampP(p0, yr), best = evalP(p).cost;
    yield;
    const st = STEP.slice();
    for (let shrink = 0; shrink < 3 && left > 0;) {
      let moved = false;
      for (let i = 0; i < PAR.length && left > 0; i++) {
        for (const s of [1, -1]) {
          const q = p.slice();
          q[i] += s * st[i];
          const qq = clampP(q, yr);
          if (qq[i] === p[i]) continue;
          left--;
          const cst = evalP(qq).cost;
          yield;
          if (cst < best - 1e-6) { best = cst; p = qq; moved = true; break; }
        }
      }
      if (!moved) { for (let i = 0; i < st.length; i++) st[i] *= 0.5; shrink++; }
    }
    return { p, cost: best };
  };

  // starting poses per technique: frontal (at three distances), turned in left/right (chest turns half back)
  const z0 = 0.3;
  const seeds = [
    ['frontal', [0, 0, z0 - 0.06, 0, 0, 0, 0, 0, 0]], ['frontal', [0, 0, z0, 0, 0, 0, 0, 0, 0]],
    ['frontal', [0, 0, z0 + 0.08, 0, 0, 0, 0, 0, 0]],
    ['right in', [0, 0, z0, 35 * DEG, 0, 0, 0, 0, -15 * DEG]], ['left in', [0, 0, z0, -35 * DEG, 0, 0, 0, 0, 15 * DEG]],
  ];
  // each technique separately (turning within its own range), from its best starting pose or the previous
  // solution if that belongs to this technique; then choose with the thresholds of TECH
  const range = Object.fromEntries(Object.entries(TECH_YAW).map(([k, [a, b]]) => [k, [a * DEG, b * DEG]]));
  const res = {};
  for (const [tech, [a, b]] of Object.entries(range)) {
    const yr = [Math.max(a, lo[3]), Math.min(b, hi[3])];
    if (yr[0] > yr[1]) continue; // (only for measurements with yawLim)
    const cand = seeds.filter((sd) => sd[0] === tech).map(([, p]) => p);
    if (S.prev && S.prev[3] >= yr[0] && S.prev[3] <= yr[1]) cand.push(S.prev);
    for (const p of S.extra || []) if (p[3] >= yr[0] - 1e-9 && p[3] <= yr[1] + 1e-9) cand.push(p);
    const sc = [];
    for (const p of cand) { sc.push({ p, cost: evalP(clampP(p, yr)).cost }); yield; }
    const start = sc.sort((x, y) => x.cost - y.cost)[0];
    const found = yield* search(start.p, budget, yr);
    res[tech] = { tech, ...found };
  }
  const front = res.frontal, right = res['right in'], left = res['left in'];
  let turned = right && left ? (right.cost <= left.cost ? right : left) : right || left;
  // previous stance turned in: to the other side only for a clear gain over the same side
  const same = S.prev ? (S.prev[3] > TECH.front ? right : S.prev[3] < -TECH.front ? left : null) : null;
  if (same && right && left) { const other = same === right ? left : right; turned = other.cost < same.cost - TECH.flip ? other : same; }
  const win = front && !(turned && turned.cost < front.cost - TECH.turn) ? front : turned;
  const results = [front, right, left].filter(Boolean);

  // compute the end pose finely (36 positions for knee/elbow): foot variants and knee/elbow direction (world) as target
  // (in the world, not relative to the pelvis: during the move the pelvis still turns, the hold does not)
  yield;
  const fin = evalP(win.p, true);
  const want = {}, feetPick = {};
  for (const n of feet) {
    const pk = fin.legs.pick[n];
    feetPick[n] = pk.psi;
    want[n] = (pk.sol.dir || pk.sol.ant).clone();
  }
  for (const n of hands) if (fin.arms[n]) want[n] = (fin.arms[n].dir || fin.arms[n].ant).clone();
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +v.toFixed(2)]));
  const legs = Object.fromEntries(feet.map((n) => [n, { cost: +fin.legs.pick[n].c.toFixed(2), angles: fin.legs.pick[n].sol.angles }]));
  // joint angles of the solution as Anatomy.angles() measures them (for violations(): verdict on the stance itself,
  // independent of how the leg per frame moves towards it later – gap rules ↔ body, step 4)
  const angles = { spine: { flex: fin.tr.flex - Z.flex, lat: fin.tr.lat - Z.lat, rot: fin.tr.rot - Z.rot } };
  for (const n of feet) angles[n] = fin.legs.pick[n].sol.angles;
  for (const n of hands) if (fin.arms[n]) angles[n] = fin.arms[n].angles;
  // what the body does NOT manage in this pose: a limb does not reach its hold (leg > 99.5% of its length, arm
  // > 2 cm short), knee/elbow collides (wall, hold, torso), torso/head collides
  const fails = [];
  for (const n of feet) {
    const pk = fin.legs.pick[n], f = ft[n].find(([psi]) => psi === pk.psi)[1], [l1, l2] = c.seg[n];
    const sh = fin.b.hip[n].distanceTo(f.ankle) - (l1 + l2) * 0.995;
    if (sh > 0.005) fails.push(`${n} cannot reach (${(sh * 100).toFixed(1)} cm)`);
    if (!pk.sol.ok) fails.push(`${n} knee collides`);
  }
  for (const n of hands) {
    const [l1, l2] = c.seg[n], sh = fin.b.sh[n].distanceTo(wrist[n]) - (l1 + l2) - 0.02;
    if (sh > 0.005) fails.push(`${n} cannot reach (${(sh * 100).toFixed(1)} cm)`);
    if (fin.arms[n] && !fin.arms[n].ok) fails.push(`${n} elbow collides`);
  }
  if (fin.parts.collision > 0.5) fails.push(`torso collides (${(fin.parts.collision / W.hit).toFixed(1)} cm)`);
  return { par: win.p, cost: +fin.cost.toFixed(2), parts: round(fin.parts), legs, angles, fails, tech: win.tech, feet: feetPick, want,
    alt: results.map((r) => `${r.tech} ${Math.round(r.p[3] / DEG)}° ${r.cost.toFixed(2)}`), evals,
    ms: +(performance.now() - t0).toFixed(1) };
}

// ---------- Step 1: the stance as plain data for the new cost (stancePose.js, stanceCost.js); the game itself does not use it yet ----------
// c = RigClimber on its holds; next = { n, hold } = the next move (for A') or null. holds/shared: other holds than the current ones.
// floor = height of the top of the crash pad (m), or null.
const GRIP_AT = [0.075, 0.04]; // m: fingers on the hold = above the wrist, back towards the wall (GRIP.hand in holds.js: the wrist is placed from this point)
export function situationOf(c, next = null, { holdOf = (n) => c.limbs[n].hold, sharedOf = (n) => c.sharedOf(n), floor = null } = {}) {
  const M = c.torsoModel, arr = (v) => [v.x, v.y, v.z], local = (v) => [v.dot(M.r0), v.dot(M.u0), v.dot(M.f0)];
  const chest = M.seg.reduce((s, q) => s.add(q), new THREE.Vector3()), up = (o) => local(o.clone().add(chest));
  const rest = Object.fromEntries(['lh', 'rh'].map((n) => [n, arr(c.anat.rest[n])]));
  const body = {
    key: c.body.key, sex: c.body.sex,
    torso: { hip: { l: local(M.hip.lf), r: local(M.hip.rf) }, sh: { l: up(M.sh.lh), r: up(M.sh.rh) }, chest: local(chest), neck: up(M.neck), head: up(M.head), seg: M.seg.map(local) },
    arm: { lh: c.seg.lh.slice(), rh: c.seg.rh.slice() }, leg: { lf: c.seg.lf.slice(), rf: c.seg.rf.slice() },
    foot: c.footSize.len, zero: c.anat.zero, rest, thick: c.thick, shape: SHAPE[c.body.key] || null,
  };
  const F = c.standF, limbs = {};
  const wristOn = (n, hold, shared) => arr(wristTarget(hold, SIDE[n], shared));
  const foot = (n, hold, shared) => footTargets(hold, SIDE[n], shared, 0, c.footSize);
  for (const n of ['lh', 'rh', 'lf', 'rf']) {
    const hold = holdOf(n); if (!hold) continue;
    const H = hold.frame || IDENT, L = limbs[n] = { type: hold.type, side: arr(H.side), up: arr(H.up), out: arr(H.n) };
    if (n[1] === 'h') {
      L.wrist = wristOn(n, hold, sharedOf(n));
      L.p = L.wrist.map((x, i) => x + L.up[i] * GRIP_AT[0] - L.out[i] * GRIP_AT[1]);
    } else {
      const t = foot(n, hold, sharedOf(n)); // contact = ball of the foot
      L.p = arr(t.toe.clone().sub(t.ankle).setLength(c.footSize.len).add(t.ankle));
    }
  }
  const on = Object.fromEntries(Object.keys(limbs).map((n) => [n, holdOf(n)]));
  const pair = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };
  return {
    body, limbs, floor, frame: { o: arr(F.o), u: arr(F.u), v: arr(F.v), n: arr(F.n) },
    next: next && next.hold ? { n: next.n, at: next.n[1] === 'h' ? wristOn(next.n, next.hold, on[pair[next.n]] === next.hold)
      : arr(foot(next.n, next.hold, on[pair[next.n]] === next.hold).ankle) } : null,
    obstacles: holdsNear(c.obstacles, wp(c.B.hips)).map((h) => ({ p: arr(h.pos), r: HOLD_RADIUS[h.type], own: Object.keys(on).filter((n) => on[n] === h) })),
  };
}
