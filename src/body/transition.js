/*
 * Moving between stances: the planned transition (key poses) and the paths of hand and foot.
 *
 * Place in the chain: rules (rules.js) → map (reach.js) → pose per stance (stance.js) → TRANSITION (this file) →
 * frame by frame (rigClimber.js pose, body/limbs.js, body/feet.js).
 *
 * At a new stance (start of a move, or the hip target shifts at rest) planKeys plans three poses once:
 *   A  = as the body is now,
 *   A' = weight shifted (end of PREP: the free limb still holds its old hold, but its shoulder/
 *        hip joint must be able to reach the new hold) – solved with stance.js,
 *   B  = the stance after the move (this.stance, already solved).
 * Pelvis and spine (the 9 numbers of stance.js PAR) go as minimum-jerk curves (Flash & Hogan 1985) through A → A' → B,
 * with a human turning speed (KEY_TURN_RATE). Per knee/elbow the angle around the line joint → wrist/ankle
 * (the "swivel", Tolani, Goswami & Badler 2000) is planned with a shortest-path search over time points × 36 positions:
 * discomfort according to the joint model (anatomy.js) + collision (wall, holds, torso, and since audit step 5 also the own
 * limbs: leg–leg, forearm–thigh) + turning. If the legs go through each other, the cheapest leg gives way. If a
 * knee finds no way without the wall (around the axis: the wall on one side, an impossible hip on the other), the
 * pelvis leans further from the wall, planned, during that part of the transition, and if that is not possible (arms already straight) the path of
 * the moving foot bends away from the wall and down for a moment. The foot variant of a standing foot turns along.
 * A hand/foot that moves follows a minimum-jerk path with a small arc off the wall, around other holds (pathLift)
 * and around shoulder/head/hip (planDetour).
 * Per frame the body reads the plans: keyPelvis (pelvis + spine), keyDir (knee/elbow), movePath (hand/foot).
 *
 * Structure of planKeys (planKeysGen, in this order; every part can be adapted separately, e.g. for slanted walls or a roof):
 *   1. planKeyBody  – clock, intermediate pose A', curve of pelvis + spine, foot variant of a standing foot → KeyPlanning
 *   2. planDetours  – detour of the moving hand/foot around shoulder/head or hip joint
 *   3. planLimbs    – knee/elbow path per limb (planLimb), legs out of each other's way
 *   4. planLean     – knee has no way without the wall: lean (leanMore), reposition (planStretch), bend the foot path (planDip)
 *   5. measurePlan  – what the plan still sends through the wall (wallMiss) / beyond the extreme range (anatMiss)
 * KeyPlanning = the transition under construction: what those parts share (clock, curve P, plan kp) and the questions they ask (body at
 * time tau, joint and wrist/ankle, knee/elbow according to the plan, cost per position around the axis). No game needed: only the climber
 * (body measurements, holds, wall via wallShape.js).
 *
 * Methods of RigClimber (util.js addMethods): `this` is the climber. Keeps track of: keyPlan, keyTau, pel (pelvis/spine now).
 */
import * as THREE from 'three';
import { LIMBS, isHand } from '../rules.js';
import { LIM, carry, beyond, TOL } from '../anatomy.js';
import { HOLD_RADIUS } from '../holds.js';
import { wristTarget, footTargets, penetration, holdsNear, gripPair, clavShoulder } from '../rig.js';
import { solveStanceGen, bodyAt, NEUTRAL, HIP_Z } from '../stance.js';
import { SIDE, PAIR, segSeg, smoothDampArr, runSync } from '../util.js';
import { wall, SAFE } from '../wallShape.js';
import { clearKnee, clearElbow, HOLD_HIT } from './clear.js';
import { IDENT } from '../frame.js';

const DEG = THREE.MathUtils.degToRad;
export const PREP = 0.25;      // part of a move in which the weight shifts first (hand/foot still holds on)
export const HAND_ARC = 0.04, FOOT_ARC = 0.05; // m: small arc away from the wall while reaching / stepping
// How far the path of a moving hand/foot must go away from the wall so as not to go through other holds:
// per hold right next to the straight path a "bump" (cos²) around the point where the path passes it most closely.
// pts = points of the limb relative to wrist/ankle with their thickness (foot: ankle + toes). Returns lift(e) (m, along the normal of
// the stance frame F: x, y = in the wall plane, z = away from the wall; natural wall = world).
export function pathLift(from, to, holds, skip, pts, arc, F = IDENT) {
  if (!F.ident) {
    from = F.toLocal(from); to = F.toLocal(to);
    holds = holds.filter((h) => !skip.includes(h)).map((h) => ({ pos: F.toLocal(h.pos), type: h.type }));
    skip = []; pts = pts.map(([off, r]) => [F.dirToLocal(off), r]);
  }
  const dx = to.x - from.x, dy = to.y - from.y, len2 = Math.max(dx * dx + dy * dy, 1e-9), len = Math.sqrt(len2);
  const bumps = [];
  for (const h of holds) {
    if (skip.includes(h)) continue;
    const s = THREE.MathUtils.clamp(((h.pos.x - from.x) * dx + (h.pos.y - from.y) * dy) / len2, 0, 1);
    for (const [off, r] of pts) {
      const px = from.x + dx * s + off.x, py = from.y + dy * s + off.y;
      const dxy = Math.hypot(px - h.pos.x, py - h.pos.y), R = HOLD_RADIUS[h.type] + r;
      if (dxy >= R) continue;
      const zBase = from.z + (to.z - from.z) * s + Math.sin(Math.PI * s) * arc + off.z;
      const need = h.pos.z + Math.sqrt(R * R - dxy * dxy) - zBase;
      if (need > 0) bumps.push({ s, need, w: Math.min(0.5, 0.12 + R / Math.max(len, 0.05)) });
    }
  }
  if (!bumps.length) return null;
  return (e) => {
    let z = 0;
    for (const b of bumps) {
      const x = Math.abs(e - b.s);
      if (x < b.w) z = Math.max(z, b.need * Math.cos((Math.PI * x) / (2 * b.w)) ** 2);
    }
    return z * Math.min(1, e / 0.12, (1 - e) / 0.12); // depart and arrive on the hold itself
  };
}
const PEL_SMOOTH = 0.35; // s: how smoothly pelvis and spine go to the pose of a new stance (stance.js)
// A knee does not turn through positions that lie more than this many degrees (hip + knee together) outside the human range
// (otherwise it swings "around the back" with a pelvis that turns over, thigh twisted 130°)
export const PATH_HARD = 25;
// ---------- Moving via key poses (planKeys) ----------
const KEY_REST = 0.5;  // s: small planned transition at rest (hip target shifted > 10 cm, arrows)
// °/s: highest turning speed of pelvis and spine during a planned transition. With minimum jerk over the move duration alone
// a technique switch of 50–75° reached 190°/s and A' (in ~0.2 s weight shift) turned up to 240°/s; 100°/s did not look too fast.
const KEY_TURN_RATE = 100;
const KEY_WIDE = 0.25; // m: in the intermediate pose A' the pelvis may be this far from the hip target of the rules
// Knee/elbow path (planKeys): KEY_STAGES time points; KEY_SMOOTH = cost per (90°)² turning between two time points
// (same scale as jointCost: 0.3 = at the norm limit; a collision = COLLIDE 150). (An attraction to the knee/
// elbow position of A' gave knees that turned back and forth for a moment; the body of A' counts via the planned curve.)
const KEY_STAGES = 10, KEY_SMOOTH = 8;
const KEY_HOLD = 20; // the free limb still holds on during the weight shift: per (90°)² away from its position in A
const KEY_END = 1;   // end pose: preference for the knee/elbow position that the solver per stance (B) chose, per (90°)²
// The end pose stays for the whole rest (≥ 0.8 s ≈ 8 time points), an intermediate position only one time point: discomfort or collision
// in the end pose counts KEY_STAY times (otherwise a knee rather stayed impossible than pass a hold for a moment)
const KEY_STAY = 8;
// End position of a KNEE in a gap of one position (both neighbours are not possible: beyond extreme, through hold or wall) counts as a jam
// (measurePlan, kp.sw[n].sliver): at the next move the pelvis shifts, the gap closes and the only free room is often
// on the other side of the wall (Megan seed 8 move 16: standing knee 120°, jump 91°). This way the extra attempts of
// RigClimber.solveStanceNow already look, when setting down, for a stance B with more room. (An end cost "away from the edge" in the knee path did not help
// there – the roomy pocket was on the other side of the wall – and moved hands elsewhere: Erika seed 1 move 29.)
// °/s: a knee/elbow turns at most this fast about its axis during a planned transition (otherwise it rather "jumps"
// 180° in a tenth of a second than touch a hold or the wall for a moment)
const KEY_RATE = 360;
// Knee path: a position beyond the extreme range (impossible according to the pose audit) costs more than a collision (COLLIDE 150)
const IMPOSSIBLE = 300;
// Own body (audit step 5, C2): thigh/shin not through the other leg, forearm not through a thigh. Axis distance (axis to axis)
// smaller than SELF_GAP costs SELF_COST per time point. Deliberately lower than a collision with wall/hold (COLLIDE 150) and with its own
// cost instead of "not free": with 150 (and 6 cm) a leg rather gave way with a hip beyond its extreme limit (Megan
// impossible during moves 1.4 → 3.0%); 20 ≈ a joint ~15° beyond the norm: giving way may be uncomfortable, not impossible.
// 3.5 cm: just above the pose audit limit "through each other" (3 cm); 6 cm also forbade normal poses with the legs close together.
const SELF_GAP = 0.035, SELF_COST = 20;
// Leaning (see planKeys): knee closer than LEAN_SEE to the wall → pelvis further away, LEAN_GAIN × what is missing up to LEAN_AIM
// (pelvis 1 cm further moves the knee less than 1 cm), at most LEAN_MAX; bump at least ±LEAN_HALF s wide; LEAN_N samples
const LEAN_SEE = 0.07, LEAN_AIM = 0.1, LEAN_GAIN = 1.5, LEAN_MAX = 0.25, LEAN_HALF = 0.25, LEAN_N = 40, LEAN_ITER = 4;
// m: a holding arm stays at least this much shorter than straight while leaning (an arm that becomes straight during the transition
// switches from elbow position to rotation of the upper arm: the arm then jumped 15–20° in one frame)
const LEAN_SLACK = 0.03;
// Bending the foot path (see planKeys): away from the wall and down for a moment (each DIP_GAIN × what the knee lacks), at most DIP_MAX, as long as
// the ankle stays within DIP_REACH × the leg length from the hip joint
const DIP_GAIN = 1.5, DIP_MAX = 0.22, DIP_REACH = 0.98;
// Repositioning ("nothing through the wall", 2026-12-08): if the pelvis cannot lean further from the wall (arms already almost straight),
// then the hip joint of the colliding leg moves away from its ankle for a moment (the leg straightens: the circle of the knee gets smaller
// and no longer touches the wall), STRETCH_GAIN × what the knee lacks, at most STRETCH_MAX, as long as the holding arms (LEAN_SLACK)
// and the standing legs (STRETCH_REACH × their length) allow it. That often works where leaning does not: someone who stands up
// on their foot comes closer to their hand holds, someone who leans away from the wall further away.
const STRETCH_GAIN = 1.5, STRETCH_MAX = 0.2, STRETCH_REACH = 0.99;
export const mj = (u) => u * u * u * (10 - 15 * u + 6 * u * u); // minimum jerk (Flash & Hogan 1985): 0 → 1
// Matching: how much (0..1) hand n on hold `hold` makes room for its pair (wristTarget: own half of the hold), while the
// pair reaches to that hold with move `mv` (or departs from it). In step with the reaching hand (mj(u), like movePath), not in one
// frame: Megan seed 7 move 8 the wrist of the holding hand jumped 4.7 cm in the first frame of the move. to = shared after the move.
export function shareAt(hold, mv, u, to) {
  const from = mv.fromHold === hold;
  return from === !!to ? to : (from ? 1 : 0) + ((to ? 1 : 0) - (from ? 1 : 0)) * mj(u);
}
// Quintic segment with acceleration 0 at both ends (minimum jerk) and velocities v0, v1 (× duration): u = 0..1
function quintic(x0, x1, v0, v1, u) {
  const u3 = u * u * u, u4 = u3 * u, u5 = u4 * u;
  return x0 + (x1 - x0) * (10 * u3 - 15 * u4 + 6 * u5) + v0 * (u - 6 * u3 + 8 * u4 - 3 * u5) + v1 * (-4 * u3 + 7 * u4 - 3 * u5);
}
// Curve through knots (ts[k], xs[k]): depart with velocity v0 (per s), arrive at rest; quintic pieces with acceleration 0
// in the knots. Velocity in an intermediate knot: weighted average of the two slopes, 0 if the knot is a peak (no
// overshooting, like Fritsch-Carlson).
function trackN(ts, xs, v0) {
  const n = ts.length, v = new Array(n).fill(0);
  v[0] = v0;
  for (let k = 1; k < n - 1; k++) {
    const T1 = ts[k] - ts[k - 1], T2 = ts[k + 1] - ts[k], s1 = (xs[k] - xs[k - 1]) / T1, s2 = (xs[k + 1] - xs[k]) / T2;
    if (s1 * s2 > 0) v[k] = Math.sign(s1) * Math.min(Math.abs((T2 * s1 + T1 * s2) / (T1 + T2)), 3 * Math.min(Math.abs(s1), Math.abs(s2)));
  }
  return { ts, xs, v, x0: xs[0], x1: xs[n > 2 ? 1 : 0], x2: xs[n - 1] };
}
// A (time 0) → A' (time T1) → B (time T1 + T2); T1 = 0: straight A → B
const track = (x0, x1, x2, v0, T1, T2) => (T1 > 1e-6 ? trackN([0, T1, T1 + T2], [x0, x1, x2], v0) : trackN([0, T2], [x0, x2], v0));
// (k.bump: planned extra shift on top of the curve, e.g. pelvis further from the wall for a moment – see planKeys "leaning")
export function trackAt(k, tau) {
  const x = trackBase(k, tau);
  return k.bump ? x + k.bump(tau) : x;
}
function trackBase(k, tau) {
  const { ts, xs, v } = k, n = ts.length;
  if (tau <= ts[0]) return xs[0];
  if (tau >= ts[n - 1]) return xs[n - 1];
  let i = 0;
  while (i < n - 2 && tau > ts[i + 1]) i++;
  const T = ts[i + 1] - ts[i];
  return quintic(xs[i], xs[i + 1], v[i] * T, v[i + 1] * T, (tau - ts[i]) / T);
}
const wrapPi = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
// Zero direction for the knee/elbow position around the axis joint → wrist/ankle (swing-twist relative to the direction "towards the wall",
// like Baerlocher & Boulic 2001): "down" carried along with the smallest rotation from "towards the wall" to that axis. Only
// undefined if wrist/ankle were straight BEHIND the joint (away from the wall) – that is not possible on a wall. (A reference
// that turns along from the starting pose became unstable when a hand reaches from below to above past the shoulder.)
// (F: "towards the wall" = −n and "down" = −v of the stance frame – geometric, not gravity)
const TO_WALL = new THREE.Vector3(0, 0, -1), DOWN = new THREE.Vector3(0, -1, 0);
const refOf = (ax, F = IDENT) => (F.ident ? DOWN.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(TO_WALL, ax))
  : F.v.clone().negate().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(F.n.clone().negate(), ax)));
// add a shift (x, y) in the wall plane of the stance frame to point p (planDetour, movePath)
const addUV = (p, F, x, y) => { if (F.ident) { p.x += x; p.y += y; } else p.addScaledVector(F.u, x).addScaledVector(F.v, y); return p; };
const angAround = (r, d, ax) => Math.atan2(new THREE.Vector3().crossVectors(r, d).dot(ax), r.dot(d));
// direction v smoothly to w (same length as w): for the toe of a foot that moves
export function slerpVec(v, w, e) {
  const q = new THREE.Quaternion().setFromUnitVectors(v.clone().normalize(), w.clone().normalize());
  return v.clone().normalize().applyQuaternion(new THREE.Quaternion().slerp(q, e)).multiplyScalar(w.length());
}

// Planned detour of a moving hand/foot, around a point that moves along (shoulder, head, hip joint) at at least
// distance d, computed once per move (a push per frame reverses when the path passes straight in front of the point: the hand
// then jumped to the other side).
// path(u) = path without detour, center(u) = the point, u = 0..1 (progress of the reach). Returns (u) → shift in the
// wall plane (a smooth bump, cos², in one fixed direction: away from the point where the path gets closest to it), or null.
// (F: computed in the stance frame; the shift is (x, y) in its wall plane, see addUV)
function planDetour(path, center, d, F = IDENT) {
  if (!F.ident) { const p0 = path, c0 = center; path = (u) => F.toLocal(p0(u)); center = (u) => F.toLocal(c0(u)); }
  const N = 24, need = [];
  let best = -1, bu = 0, dir = null;
  for (let k = 0; k <= N; k++) {
    const u = k / N, p = path(u), c = center(u), dz = p.z - c.z, R2 = d * d - dz * dz;
    const qx = p.x - c.x, qy = p.y - c.y, q = Math.hypot(qx, qy);
    const nd = R2 > 0 ? Math.sqrt(R2) - q : -1;
    need.push(nd);
    if (nd > best) { best = nd; bu = u; dir = q > 1e-4 ? new THREE.Vector2(qx / q, qy / q) : null; }
  }
  if (best <= 0.005) return null;
  if (!dir) { const a = path(Math.max(0, bu - 0.05)), b = path(Math.min(1, bu + 0.05)); dir = new THREE.Vector2(-(b.y - a.y), b.x - a.x).normalize(); }
  // width: up to where no detour is needed any more (+ margin), amplitude such that every sample gets clear (in direction dir)
  let w = 0.12;
  need.forEach((nd, k) => { if (nd > 0) w = Math.max(w, Math.abs(k / N - bu) + 0.1); });
  let A = 0;
  need.forEach((nd, k) => {
    if (nd <= 0) return;
    const x = Math.abs(k / N - bu), s = x < w ? Math.cos((Math.PI * x) / (2 * w)) ** 2 : 0;
    if (s > 0.2) A = Math.max(A, nd / s);
  });
  A = Math.min(A, 2 * best + 0.02);
  return (u) => {
    const x = Math.abs(u - bu);
    const s = x < w ? A * Math.cos((Math.PI * x) / (2 * w)) ** 2 * Math.min(1, u / 0.1, (1 - u) / 0.1) : 0;
    return new THREE.Vector2(dir.x * s, dir.y * s);
  };
}

// Smooth bump (cos²) with height a around time m, half width h (leaning, repositioning, bending the foot path)
const bumpAt = (a, m, h) => (x) => { const d = Math.abs(x - m); return d < h ? a * Math.cos((Math.PI * d) / (2 * h)) ** 2 : 0; };
// the 36 positions around the axis of a knee/elbow (angle relative to refOf)
const RING = Array.from({ length: 36 }, (_, k) => (2 * Math.PI * k) / 36);
// Angle phi (relative to refOf around axis ax0) carried over to the axis ax1 of the next time point: the same knee/elbow direction in the
// world, projected perpendicular to ax1, as an angle relative to refOf(ax1) (close to phi, without a 2π jump). A step of the knee path
// counts from here: that is how far the knee/elbow turns around its line in the WORLD. refOf itself turns with the axis (the
// smallest rotation from "towards the wall") and with a fast-turning arm can turn much further than the axis in one step:
// measured relative to refOf a step looked like 10°, in the world the elbow swung 16 cm in 0.1 s (Megan seed 7 move 91).
function carryAng(phi, ax0, ax1, F) {
  const d = refOf(ax0, F).applyAxisAngle(ax0, phi);
  d.addScaledVector(ax1, -d.dot(ax1));
  if (d.lengthSq() < 1e-8) return phi;
  return phi + wrapPi(angAround(refOf(ax1, F), d.normalize(), ax1) - phi);
}
// the positions of RING that a step from phi0 over d turns past (strictly between the position of the start and that of the end).
// On position numbers (rounded, like planGap): since the step counts in the world (carryAng) phi0 is almost never on the grid, and
// then the position where the knee/elbow already was (and had already paid for in the previous time point) counted as "turned past". That way
// a gradual path paid an extra position at every step, one big swing only once – the path chose the swing (Megan seed 7 move 33:
// holding elbow 30° in 0.09 s, jump 20° in one frame).
function between(phi0, d) {
  const s = Math.sign(d), a = Math.round(phi0 / RING[1]), b = Math.round((phi0 + d) / RING[1]), out = [];
  for (let i = a + s; s > 0 ? i < b : i > b; i += s) out.push(((i % 36) + 36) % 36);
  return out;
}

// ---------- The transition under construction (planKeys) ----------
// Everything the parts of planKeys share: the climber (cl), stance B, the clock (T1m, T2m, T, Tend), the planned curve of
// pelvis + spine (P) and the plan itself (kp). And the questions every part asks: how is the body at time tau (bodyT), where
// are joint and wrist/ankle of a limb (geo), where is the knee/elbow according to its plan (midAt), and what does
// every position around the axis cost (ringCost). One per planKeys call; lives on afterwards as kp.geo (measurements).
class KeyPlanning {
  constructor(cl, holds, shared, f) {
    Object.assign(this, f);
    this.cl = cl; this.holds = holds; this.shared = shared;
    this.F = cl.standF || IDENT; // stance frame (pelvis curve P and hip0 are in it)
    // holds nearby (thigh/shin collision) and the bodies per time point (kept until a bump changes the curve)
    this.near = holdsNear(cl.obstacles, this.F.toWorld(this.hip0));
    this.bodies = new Map();
    this.bad = new Map(); // which positions around the axis are not possible, per limb and time point (ringCost → planGap)
    this.J = KEY_STAGES;
    this.taus = Array.from({ length: this.J + 1 }, (_, j) => (this.Tend * j) / this.J);
  }
  // the body (bodyAt) at time tau according to the planned curve of pelvis + spine
  bodyT(tau) {
    const key = tau.toFixed(4);
    let b = this.bodies.get(key);
    if (!b) { const x = this.P.map((k) => trackAt(k, tau)); b = bodyAt(this.M, new THREE.Vector3(x[0], x[1], x[2]), x, this.F); this.bodies.set(key, b); }
    return b;
  }
  psiAt(n, tau) {
    const { kp, free, st } = this;
    return kp.psi[n] ? trackAt(kp.psi[n], tau) : n === free ? st.feet[n] ?? 0 : this.curPsi[n];
  }
  // where joint (R) and wrist/ankle (E) of limb n are at time tau. The shoulder as pose sets it: with the clavicle
  // up/towards the hold (rig.js clavShoulder), not the one of the torso model at rest (b.sh) – otherwise the elbow path lay around a
  // different axis than in the image (Ninja seed 7 moves 9–13: shoulder 10–12 cm off, safety net for the whole rest).
  geo(n, tau) {
    const { cl, kp, free, mv, st, holds, shared } = this;
    const b = this.bodyT(tau);
    let E, toe = null;
    if (n === free) {
      const u = this.moveU(tau);
      E = u <= 0 ? mv.fromIK.clone() : cl.movePath(n, mv, u, shared[n], st.feet[n] ?? 0);
      if (!isHand(n)) { const f = footTargets(mv.hold, SIDE[n], shared[n], st.feet[n] ?? 0, cl.footSize); toe = f.toe.sub(f.ankle).normalize(); }
    } else if (isHand(n)) E = wristTarget(holds[n], SIDE[n], PAIR[n] === free ? shareAt(holds[n], mv, this.moveU(tau), shared[n]) : shared[n]);
    else {
      // (standing foot: making room when matching, in step with the other foot, like a hand – shareAt; it used to be on its
      // half in the plan already from time 0, per frame only when setting down: Megan seed 9 move 13, knee shifted 4.7 cm)
      const sh = PAIR[n] === free ? shareAt(holds[n], mv, this.moveU(tau), shared[n]) : shared[n];
      const f = footTargets(holds[n], SIDE[n], sh, this.psiAt(n, tau), cl.footSize); E = f.ankle; toe = f.toe.sub(f.ankle).normalize();
    }
    const R = isHand(n) ? clavShoulder(b, n, E, this.F, cl.seg[n][0] + cl.seg[n][1]) : b.hip[n];
    return { b, R, E, toe, ax: E.clone().sub(R).normalize() };
  }
  // Progress u (0..1) of the moving hand/foot at time tau. Fresh move: weight shift (T1m), then reach (T2m).
  // Replanned in the middle of a move (arrows): the move continues as in the game (climber.js: first the rest of the
  // weight shift, prepLeft, then m.t += dt / motion) – not standing still at its current spot (audit 2, T2). In the
  // frame of the planning the move has already advanced a frame (dt0), the plan's own clock (keyTime) is then at dt0.
  moveU(tau) {
    if (this.kp.m) return Math.min(1, tau <= this.T1m ? 0 : (tau - this.T1m) / this.T2m);
    const mv = this.mv, s = Math.max(0, tau - this.dt0);
    return this.prepLeft > 0 ? Math.min(1, Math.max(0, (s - this.prepLeft) / mv.motion)) : Math.min(1, this.u0 + s / mv.motion);
  }
  straightArm(n, g) { return isHand(n) && this.cl.anat.circle(g.R, g.E, ...this.cl.seg[n]).r < 0.02; }
  // knee/elbow of limb m at time tau according to its plan (null: not planned yet)
  midAt(m, tau) {
    const sp = this.kp.sw[m];
    if (!sp) return null;
    const g = this.geo(m, tau), c = this.cl.anat.circle(g.R, g.E, ...this.cl.seg[m]);
    return { R: g.R, E: g.E, K: c.center.clone().addScaledVector(refOf(g.ax, this.F).applyAxisAngle(g.ax, trackAt(sp.tr, tau)), c.r) };
  }
  // Own body (audit C2): thigh and shin not through the other leg, forearm not through a thigh. Axis distance ≥ SELF_GAP
  // (axis to axis; legs may touch each other). Two feet on one hold: the shins may come together, only the thighs count.
  // (look up the other limbs once per (n, tau), then test every candidate knee/elbow p)
  selfClearAt(n, tau) {
    const { holds, free } = this;
    if (isHand(n)) {
      const legs = ['lf', 'rf'].map((m) => this.midAt(m, tau)).filter(Boolean);
      return (R, p, E) => legs.every((o) => segSeg(p, E, o.R, o.K) >= SELF_GAP);
    }
    const o = this.midAt(PAIR[n], tau), arms = ['lh', 'rh'].map((m) => this.midAt(m, tau)).filter(Boolean);
    const sharedFeet = !!holds[n] && holds[n] === holds[PAIR[n]] && n !== free && PAIR[n] !== free;
    return (R, p, E) => {
      if (o) {
        if (segSeg(R, p, o.R, o.K) < SELF_GAP || segSeg(R, p, o.K, o.E) < SELF_GAP || segSeg(p, E, o.R, o.K) < SELF_GAP) return false;
        if (!sharedFeet && segSeg(p, E, o.K, o.E) < SELF_GAP) return false;
      }
      return arms.every((a) => segSeg(R, p, a.K, a.E) >= SELF_GAP);
    };
  }
  // does the planned path of n go through another limb somewhere?
  selfHit(n) {
    if (!this.kp.sw[n]) return false;
    const J = this.J;
    for (let j = 0; j <= 2 * J; j++) {
      const tau = (this.Tend * j) / (2 * J), o = this.midAt(n, tau);
      if (!this.selfClearAt(n, tau)(o.R, o.K, o.E)) return true;
    }
    return false;
  }
  ownOf(n) { return [this.holds[n], n === this.free ? this.mv.fromHold : null].filter(Boolean); }
  clearOf(n, g) {
    return isHand(n) ? clearElbow(g.b.X, g.b.neck, null, this.cl.dims) : clearKnee(g.R, g.E, this.near, this.ownOf(n), this.cl.dims);
  }
  ringDirs(n, g) {
    const r0 = refOf(g.ax, this.F), neg = this.straightArm(n, g);
    return RING.map((a) => { const d = r0.clone().applyAxisAngle(g.ax, a); return neg ? d.negate() : d; });
  }
  // time points where the chosen path of limb n goes through a position that is not possible (also the positions a step turns past)
  gapsOf(n) {
    const xs = this.kp.sw[n].tr.xs, out = [];
    for (let j = 1; j <= this.J; j++) {
      const bad = this.bad.get(`${n}@${this.taus[j].toFixed(4)}`);
      if (!bad) continue;
      // (compare on the position numbers, not on the raw angles: if the knee stays at the same position, that one is always
      // checked – it used to be only if both angles were equal bit for bit; a rounding error of 1e-15 skipped it and
      // made the plan depend on how the wall is rotated: tilt test Ninja seed 7 move 13)
      const a = Math.round(xs[j - 1] / RING[1]), b = Math.round(xs[j] / RING[1]), s = Math.sign(b - a) || 1;
      for (let i = a + (b === a ? 0 : s); s > 0 ? i <= b : i >= b; i += s) if (bad[((i % 36) + 36) % 36]) { out.push(this.taus[j]); break; }
    }
    return out;
  }
  // largest turn of a knee/elbow between two time points (only KEY_RATE: no lower bound any more; if a move is too fast for
  // a knee/elbow, then the jam attempt "slower" in RigClimber.solveStanceNowGen)
  maxStep() { return DEG(KEY_RATE) * this.Tend / this.J; }
  // Can the knee/elbow of n, from how it is now, have a position at every time point that is possible (not beyond extreme, not through
  // hold or wall – ringCost, c.bad), with steps < maxStep through positions that are also possible? Returns the first time point at which that
  // no longer works ("jam"), or null. (The chosen path may cross over earlier: that is cheaper, not necessary.)
  stuckAt(n) {
    const sw = this.kp.sw[n];
    if (!sw) return null;
    const maxStep = this.maxStep();
    let reach = [sw.tr.xs[0]], ax0 = sw.ax0;
    for (let j = 1; j <= this.J; j++) {
      const bad = this.bad.get(`${n}@${this.taus[j].toFixed(4)}`);
      if (!bad) return null;
      const ax1 = this.geo(n, this.taus[j]).ax, from = reach.map((p) => carryAng(p, ax0, ax1, this.F)); // (step in the world)
      ax0 = ax1;
      const next = RING.filter((th, k) => !bad[k] && from.some((p) => {
        const d = wrapPi(th - p);
        return Math.abs(d) <= maxStep - 1e-9 && between(p, d).every((i) => !bad[i]);
      }));
      if (!next.length) return this.taus[j];
      reach = next;
    }
    return null;
  }
  // All 36 knee/elbow positions around the axis (relative to refOf) of limb n at time tau: discomfort according to the
  // joint model + COLLIDE on a collision (wall, hold, torso, own limbs; same rules as per frame in pose:
  // a margin turned good positions into a "collision" and forced detours)
  // ks: only these positions (the others stay empty; planLimb: the positions a step between two time points turns past,
  // at the moment it passes them). Without ks: all 36, and also c.bad for this time point (planGap, stuckAt).
  // x: what is the same for every position at this moment (ringCtx; planLimb keeps it for a moment between two time points)
  ringCost(n, tau, ks = null, x = this.ringCtx(n, tau)) {
    const cl = this.cl, near = this.near, { g, l1, l2, ring, clear, self, c } = x;
    const at = ks || RING.map((th, k) => k), dirs = ks ? ks.map((k) => ring[k]) : ring; // (dirs[i] = position at[i])
    // (a position beyond the EXTREME range – anatomy.js beyond > TOL – costs IMPOSSIBLE, more than a collision: touching is allowed,
    // impossible never. The path used to prefer a knee 7° beyond the extreme (cost ±60) over a knee close to the wall
    // (150) – Ninja seed 7 move 13, for the whole rest)
    const part = isHand(n) ? 'arm' : 'leg', bad = RING.map(() => false), cost = new Array(RING.length); // bad[k]: position k is not possible (beyond extreme, through hold or wall)
    (isHand(n) ? cl.anat.solveArm(n, g.R, g.E, ...gripPair(this.holds[n], SIDE[n], this.F), { l1, l2, T: g.b.T, all: true, dirs, clear })
      : cl.anat.solveLeg(n, g.R, g.E, g.toe, { l1, l2, P: g.b.P, all: true, dirs, clear }))
      .forEach((s, i) => { const k = at[i]; if (beyond(part, s.angles) > TOL) { bad[k] = true; cost[k] = s.cost + IMPOSSIBLE; } else cost[k] = s.cost; });
    if (!(isHand(n) && c.r < 0.02)) dirs.forEach((d, i) => { if (!self(g.R, c.center.clone().addScaledVector(d, c.r), g.E)) cost[at[i]] += SELF_COST; });
    // thigh/shin THROUGH a hold is as bad as impossible (a knee close to the wall = touching stays COLLIDE): otherwise the path
    // with IMPOSSIBLE chose a thigh through a hold (Ninja seed 7 moves 16–17)
    if (!isHand(n)) {
      const own = this.ownOf(n);
      dirs.forEach((d, i) => {
        const K = c.center.clone().addScaledVector(d, c.r), k = at[i];
        if (penetration(g.R, K, cl.dims.seg.thigh, near).depth >= HOLD_HIT || penetration(K, g.E, cl.dims.seg.shin, near, own).depth >= HOLD_HIT) { cost[k] += IMPOSSIBLE; bad[k] = true; }
      });
    }
    // likewise through the WALL: a sausage more than SAFE into the wall (what the per-frame safety net would catch; same measure as measurePlan)
    // is as bad as through a hold. With only COLLIDE (= also "knee just touches") the path rather went straight through the
    // wall for one time point to a slightly more comfortable end pose (Erika seed 7 move 59: standing knee 110° over in 0.08 s, thigh 9 cm into the wall)
    const [r1, r2] = isHand(n) ? cl.dims.limb.arm : cl.dims.limb.leg;
    dirs.forEach((d, i) => {
      const K = c.center.clone().addScaledVector(d, c.r), k = at[i];
      if (wall.depth(g.R, K, r1) > SAFE || wall.depth(K, g.E, r2) > SAFE) { cost[k] += IMPOSSIBLE; bad[k] = true; }
    });
    if (!ks) this.bad.set(`${n}@${tau.toFixed(4)}`, bad); // (planGap)
    return cost;
  }
  ringCtx(n, tau) {
    const g = this.geo(n, tau), [l1, l2] = this.cl.seg[n];
    return { g, l1, l2, ring: this.ringDirs(n, g), clear: this.clearOf(n, g), self: this.selfClearAt(n, tau), c: this.cl.anat.circle(g.R, g.E, l1, l2) };
  }
  // bumps on PAR[0..2] (hip bone x, y, distance to the wall): leaning (z) + repositioning (direction str.v)
  setBumps(lean, str, amp) {
    const P = this.P;
    P[0].bump = str && amp ? (x) => amp * str.v.x * str.shape(x) : null;
    P[1].bump = str && amp ? (x) => amp * str.v.y * str.shape(x) : null;
    P[2].bump = lean || (str && amp) ? (x) => (lean ? lean(x) : 0) + (str && amp ? amp * str.v.z * str.shape(x) : 0) : null;
    this.bodies.clear();
  }
  // do the holding hands reach (arm LEAN_SLACK shorter than straight) at 5 time points around mid (± half)?
  handsReach(mid, half) {
    const { cl, holds, free, shared } = this;
    for (let j = -2; j <= 2; j++) {
      const b = this.bodyT(mid + (j * half) / 3);
      for (const n of ['lh', 'rh']) {
        if (!holds[n] || n === free) continue;
        const w = wristTarget(holds[n], SIDE[n], shared[n]);
        if (b.sh[n].distanceTo(w) > cl.seg[n][0] + cl.seg[n][1] - LEAN_SLACK) return false;
      }
    }
    return true;
  }
}

export const transitionMethods = {
  // ---------- Moving between stances: key poses ----------
  // At the start of a move three poses: A = as the body is now, A' = weight shifted (end of PREP: the
  // free limb is still on its old hold but no longer carries; its shoulder/hip joint must be able to reach the new hold),
  // B = the stance after the move (this.stance, already solved). Pelvis + spine (hip bone x, y and the 7 other numbers
  // of PAR), the knee/elbow position of every limb (angle around the line joint → wrist/ankle, the "swivel" of Tolani,
  // Goswami & Badler 2000) and the foot variant of a standing foot go as minimum-jerk curves (Flash & Hogan 1985) through
  // A → A' → B. Per knee/elbow the turning direction is chosen along the intermediate poses (least discomfort according to the
  // joint model, not through wall, hold or torso) – once per move, not per frame. Also the standing limbs.
  // Without a move (hip target shifted > 10 cm, arrows) or replanning in the middle of a move: same, without A'.
  // (planKeysGen = the same in pieces, generator: see runSync in util.js; RigClimber.update spreads it over frames)
  planKeys(holds, shared) {
    return runSync(this.planKeysGen(holds, shared));
  },
  // The steps of a transition, in this order (every part below has its own explanation):
  //   1. planKeyBody   – clock, intermediate pose A', curve of pelvis + spine, foot variant of a standing foot
  //   2. planDetours   – detour of the moving hand/foot around shoulder/head or hip joint
  //   3. planLimbs     – knee/elbow path per limb (planLimb), legs out of each other's way
  //   4. planGap       – does a leg have NO valid knee position somewhere (pelvis curve): extra key pose A''
  //   5. planLean      – if a knee finds no way without the wall: lean, reposition (planStretch), bend the foot path (planDip)
  //   6. measurePlan   – what the plan still sends through the wall / beyond the extreme range (wallMiss, anatMiss)
  *planKeysGen(holds, shared) {
    if (!this.pel || !this.torsoModel) { this.keyPlan = null; return; }
    const t0 = performance.now();
    const c = yield* this.planKeyBody(holds, shared);
    this.planDetours(c);
    yield* this.planLimbs(c);
    yield* this.planGap(c);
    yield* this.planLean(c);
    yield* this.measurePlan(c);
    const kp = c.kp;
    kp.ms = +(performance.now() - t0).toFixed(1);
    kp.geo = (n, tau) => c.geo(n, tau); // (measurements: planned position of joint and wrist/ankle at time tau)
    this.keyPlan = kp;
    if (this.keyLog) this.keyLog.push(kp);
  },

  // 1. The body: clock, A' and the curve of pelvis + spine A → (A' →) B. Returns the transition under construction (KeyPlanning).
  *planKeyBody(holds, shared) {
    const st = this.stance;
    const M = this.torsoModel, hip0 = this.hipTarget.clone();
    const abs = (par) => [hip0.x + par[0], hip0.y + par[1], ...par.slice(2)];
    const rel = (X) => [X[0] - hip0.x, X[1] - hip0.y, ...X.slice(2)];
    const XB = abs(st.par), XA = this.pel.x.slice(), VA = this.pel.v.slice();
    // clock: a fresh move determines the time (weight shift = PREP, then reach); otherwise a clock of its own
    const mv = this.stanceMove, free = mv ? LIMBS.find((n) => this.limbs[n].move === mv) || null : null;
    const fresh = !!free && !!mv.keyFresh;
    if (mv) mv.keyFresh = false;
    const T1m = fresh ? mv.prep0 : 0;
    const T2m = fresh ? mv.motion : free ? Math.max(0.25, mv.prep > 0 ? mv.prep + mv.motion : (1 - mv.t) * mv.motion) : KEY_REST;
    const curPsi = { lf: this.footPsi('lf'), rf: this.footPsi('rf') };
    // A': the free limb still on its old hold, the others on their hold; the weight goes to the new stance (hip target
    // of the rules for B, but the pelvis may stay up to KEY_WIDE behind), with a cost if the joint of the free
    // limb cannot reach the new hold (stance.js W.reach). A standing foot chooses from its variant now or in B.
    let A1 = null, XA1 = null;
    // (this.keyNoA1: jam attempt "without A'" in RigClimber.solveStanceNowGen – the weight goes straight to B)
    if (fresh && st.tech !== 'hanging' && !this.keyNoA1) {
      const h1 = { ...holds, [free]: mv.fromHold || null }, sh1 = {}, cur1 = {}, hist1 = {}, fv1 = {};
      for (const n of LIMBS) sh1[n] = !!h1[n] && h1[n] === h1[PAIR[n]];
      for (const n of ['lf', 'rf']) {
        const fv = this.footVar[n];
        cur1[n] = hist1[n] = null;
        if (!h1[n] || !fv || fv.hold !== h1[n] || fv.shared !== sh1[n]) continue;
        cur1[n] = fv.to;
        hist1[n] = { prev: this.swiv[n], prevAnt: this.ant[n] };
        fv1[n] = n === free || st.feet[n] == null ? [fv.to] : [...new Set([fv.to, st.feet[n]])];
      }
      if (h1.lf || h1.rf) {
        const target = isHand(free) ? wristTarget(mv.hold, SIDE[free], shared[free])
          : footTargets(mv.hold, SIDE[free], shared[free], st.feet[free] ?? 0, this.footSize).ankle;
        // (A' may only turn as much as is possible in the time of the weight shift at KEY_TURN_RATE, with minimum jerk:
        // peak = 1.875 × average)
        const dy = (KEY_TURN_RATE * T1m) / 1.875, y0 = XA[3] / DEG(1);
        A1 = yield* solveStanceGen(this, { holds: h1, shared: sh1, cur: cur1, hist: hist1, pathHard: PATH_HARD, prev: rel(XA), hip: hip0,
          wide: KEY_WIDE, reach: { n: free, target }, feetVars: fv1, extra: [st.par], near: rel(XA),
          histArm: Object.fromEntries(['lh', 'rh'].map((n) => [n, { prev: this.swiv[n], prevAnt: this.ant[n] }])) },
        { yawLim: [y0 - dy, y0 + dy] });
        XA1 = abs(A1.par);
        // (transition check, only measured: how far the free limb falls short of its new hold from A', m)
        const b1 = bodyAt(M, new THREE.Vector3(XA1[0], XA1[1], XA1[2]), XA1, this.standF), [l1, l2] = this.seg[free];
        A1.reachShort = (isHand(free) ? b1.sh[free] : b1.hip[free]).distanceTo(target) - (l1 + l2);
      }
    }
    const T1 = XA1 ? T1m : 0, T2 = XA1 ? T2m : T1m + T2m, T = T1m + T2m;
    // Turning (pelvis + spine: PAR[3..8]) at a human speed: A' already turns along (that helps the
    // standing legs in a technique switch), but at most what is possible in the time of the weight shift (yawLim above);
    // the rest of the turn A' → B takes as long as needed so that the peak (1.875 × average) stays ≤ KEY_TURN_RATE,
    // if need be into the rest after setting down. Without A' (at rest, or replanning in the middle of a move): straight.
    const rot = Math.max(...[3, 4, 5, 6, 7, 8].map((i) => Math.abs(XB[i] - (XA1 ? XA1[i] : XA[i]))));
    const Tend = XA1 ? T1 + Math.max(T2, (1.875 * rot) / DEG(KEY_TURN_RATE)) : Math.max(T, (1.875 * rot) / DEG(KEY_TURN_RATE));
    const P = XA.map((x0, i) => (i >= 3 && Tend > T
      ? (XA1 ? trackN([0, T1, Tend], [x0, XA1[i], XB[i]], VA[i]) : trackN([0, Tend], [x0, XB[i]], VA[i]))
      : track(x0, XA1 ? XA1[i] : x0, XB[i], VA[i], T1, T2)));
    const kp = { m: fresh ? mv : null, free, T1m, T2m, T, Tend, clock: 0, after: 0, done: false, hip0, P, sw: {}, psi: {}, psiHold: {}, A1, B: st, ms: 0 };
    // foot variant of a standing foot: now → A' → B
    for (const n of ['lf', 'rf']) {
      const fv = this.footVar[n];
      if (n === free || !holds[n] || st.feet[n] == null || !fv || fv.hold !== holds[n]) continue;
      kp.psi[n] = track(curPsi[n], A1 ? A1.feet[n] ?? curPsi[n] : curPsi[n], st.feet[n], 0, T1, T2);
      kp.psiHold[n] = holds[n];
    }
    // a foot that moves: the toe turns on the way from its old variant to the new one (pose)
    if (fresh && !isHand(free) && mv.fromHold) {
      const o = footTargets(mv.fromHold, SIDE[free], !!this.footVar[free]?.shared, curPsi[free], this.footSize);
      mv.toeFrom = o.toe.sub(o.ankle);
    }
    // (move that is already running: how far it is now, for KeyPlanning.moveU)
    const u0 = free ? mv.t : 0, prepLeft = free && mv.prep > 0 ? mv.prep : 0, dt0 = this.frameDt || 0;
    return new KeyPlanning(this, holds, shared, { st, M, hip0, mv, free, fresh, T1m, T2m, T, Tend, curPsi, P, kp, u0, prepLeft, dt0 });
  },

  // 2. Moving hand/foot: planned detour around shoulder and head (hand) or the hip joint (foot: knee not further than the
  // human range), once, along the planned body movement (planDetour). Only for a fresh move.
  planDetours(c) {
    const { fresh, mv, free, shared, st, T1m, T2m } = c;
    if (!fresh) return;
    const tauOf = (u) => T1m + u * T2m, path = (u) => this.movePath(free, mv, u, shared[free], st.feet[free] ?? 0), F = c.F;
    if (isHand(free)) {
      const a = planDetour(path, (u) => c.bodyT(tauOf(u)).sh[free], 0.55 * this.len(free), F);
      const pathA = a ? (u) => { const p = path(u), o = a(u); return addUV(p, F, o.x, o.y); } : path;
      const b = planDetour(pathA, (u) => c.bodyT(tauOf(u)).head, 0.2, F);
      mv.detour = a || b ? (u) => { const o = a ? a(u) : new THREE.Vector2(); if (b) o.add(b(u)); return o; } : null;
    } else {
      const [l1, l2] = this.seg[free], kf = THREE.MathUtils.degToRad(180 - LIM.knee.flex[0] + 10);
      mv.detour = planDetour(path, (u) => c.bodyT(tauOf(u)).hip[free], Math.sqrt(l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(kf)), F);
    }
  },

  // 3. Knee/elbow path of all limbs. Arms first (they do not know the legs yet), then each leg separately (without the other
  // leg). If the legs go through each other, one leg gives way to the other: both choices planned, the cheapest (discomfort +
  // collision of both paths) wins. Finally an arm again if it still goes through a thigh. (Again after every bump, planLean.)
  *planLimbs(c) {
    const kp = c.kp;
    kp.sw = {};
    for (const n of ['lh', 'rh']) yield* this.planLimb(c, n);
    const solo = {};
    for (const n of ['lf', 'rf']) {
      const o = kp.sw[PAIR[n]];
      delete kp.sw[PAIR[n]];
      yield* this.planLimb(c, n);
      solo[n] = kp.sw[n];
      if (o) kp.sw[PAIR[n]] = o;
    }
    if (solo.lf && solo.rf && c.selfHit('lf')) {
      const opts = [];
      for (const n of ['lf', 'rf']) {
        kp.sw.lf = solo.lf; kp.sw.rf = solo.rf;
        yield* this.planLimb(c, n); // n gives way to the other leg
        opts.push({ lf: kp.sw.lf, rf: kp.sw.rf, V: kp.sw.lf.V + kp.sw.rf.V });
      }
      const pick = opts[0].V <= opts[1].V ? opts[0] : opts[1];
      kp.sw.lf = pick.lf; kp.sw.rf = pick.rf;
    }
    for (const n of ['lh', 'rh']) if (c.selfHit(n)) yield* this.planLimb(c, n);
  },

  // Knee/elbow path of one limb n: the angle around its line joint → wrist/ankle, from A (as it is now) to B,
  // searched along the planned body movement (shortest path over time points × positions). Writes kp.sw[n] (and kp.handB).
  *planLimb(c, n) {
    const { kp, holds, st, free, T, Tend, J, taus } = c;
    const dA = this.swiv[n], axA = this.lastAxis[n];
    if (!dA || !axA || !holds[n] || !st.want[n] || (n !== free && !this.limbs[n].hold)) return;
    const F = c.F, dirAt = (tau, phi) => { const ax = c.geo(n, tau).ax; return refOf(ax, F).applyAxisAngle(ax, phi); };
    // angle (around the axis, relative to refOf) of the knee/elbow direction `want` at time tau
    const angOf = (want, tau) => {
      const g = c.geo(n, tau), w = want.clone().addScaledVector(g.ax, -want.dot(g.ax));
      if (w.lengthSq() < 1e-6) return null;
      w.normalize();
      if (c.straightArm(n, g)) w.negate(); // (straight arm: the solver gives the front of the upper arm)
      return angAround(refOf(g.ax, F), w, g.ax);
    };
    const phiA = angAround(refOf(axA, F), dA.clone().addScaledVector(axA, -dA.dot(axA)).normalize(), axA);
    // Standing arm: the elbow in B with the memory of how it is now (as the solver per stance already does for the knee
    // of a standing foot, S.hist): only switch for a clear gain (choose). The body of B does not change.
    let wantB = st.want[n];
    if (isHand(n) && n !== free) {
      const g = c.geo(n, Tend), [l1, l2] = this.seg[n];
      const sol = this.anat.solveArm(n, g.R, g.E, ...gripPair(holds[n], SIDE[n], c.F), { l1, l2, T: g.b.T,
        prev: carry(dA, axA, g.ax), prevAnt: this.ant[n] ? carry(this.ant[n], axA, g.ax) : null,
        clear: clearElbow(g.b.X, g.b.neck, null, this.dims) });
      if (sol) wantB = sol.dir || sol.ant;
    }
    const phiB = angOf(wantB, Tend);
    if (phiB == null) return;
    // Shortest path (dynamic programming) over J time points × 36 positions: cost = discomfort + collision per position + KEY_SMOOTH
    // per (90°)² turning between two time points. Start = how the limb is now. End: also chosen (discomfort in B +
    // KEY_END per (90°)² away from the choice of the solver per stance): for a standing foot that one chooses with the knee memory
    // (S.hist) and so sometimes came out in an impossible frog that the leg then avoided per frame.
    // A step between two time points turns the knee/elbow past the positions in between (the curve goes through them): the most expensive
    // of those counts. Otherwise a standing knee jumped over the wall to the other side in one step (only start and end
    // were counted; Erika seed 7 move 59: −90° → −200°, thigh 9 cm into the wall, safety net, jump 100°).
    // Every position in between counts at the MOMENT the step passes it, not at the next time point: of the positions between start
    // and end (on position numbers, between) the q-th at q/(count + 1) of the step. A position that closes or opens between two time
    // points would otherwise only be seen by the path at the next time point: Ninja seed 7 move 16 (standing knee 110° → 140° while 120°/130°
    // still go through a hold at that moment: thigh 2.5 cm into the hold) and the arrows test Erika seed 7 move 9 (a "touching" band slides
    // over the elbow; the gradual path seemed to go through it later and it chose one swing of 30° in 0.075 s).
    // ringCost in between only for the positions a step needs, every position at every moment once (mid: part of the step →
    // moment, ringCtx, cost per position), and only for steps that can still win (see below).
    let mid = null;
    const midCost = (j, f, i) => {
      let e = mid.get(f);
      if (!e) { const tau = taus[j - 1] + f * (taus[j] - taus[j - 1]); mid.set(f, (e = { tau, x: c.ringCtx(n, tau), cost: [] })); }
      if (e.cost[i] === undefined) e.cost[i] = c.ringCost(n, e.tau, [i], e.x)[i];
      return e.cost[i];
    };
    // (cap: as soon as base + "past" gets above cap, the step can no longer win: do not compute the rest of the positions → Infinity)
    const swept = (j, phi0, d, base = 0, cap = Infinity) => {
      const s = between(phi0, d);
      let m = 0;
      for (let q = 0; q < s.length; q++) {
        m = Math.max(m, midCost(j, (q + 1) / (s.length + 1), s[q]));
        if (base + m > cap) return Infinity;
      }
      return m;
    };
    // Steps in the world: every position of the previous time point first carried over to the axis of this time point (carryAng).
    let layer = [{ phi: phiA, V: 0, from: -1 }], ax0 = axA, endBad = null;
    const layers = [layer], maxStep = c.maxStep();
    // (− 1e-9: a step of exactly maxStep – the grid is 10°, maxStep often 30° – depended on rounding; now always "too large".
    // The other way (+ 1e-9) always allowed them: then an arm swung 21° in one frame (X Bot s7 move 7) – for short transitions
    // 30° per time point is faster than KEY_RATE.)
    const ok = (d) => Math.abs(d) <= maxStep - 1e-9;
    for (let j = 1; j <= J; j++) {
      const last = j === J, cost = c.ringCost(n, taus[j]), ax1 = c.geo(n, taus[j]).ax;
      if (last && !isHand(n)) endBad = c.bad.get(`${n}@${taus[j].toFixed(4)}`); // (knee in B: gap? see sliver)
      const from = layers[j - 1].map((ps) => carryAng(ps.phi, ax0, ax1, F));
      ax0 = ax1;
      mid = new Map();
      layer = [];
      for (let k = 0; k < RING.length; k++) {
        const th = RING[k];
        // allowed steps to position k; base = everything except "turned past" (that is always added on top, ≥ 0)
        const steps = [];
        layers[j - 1].forEach((ps, pi) => { const d = wrapPi(th - from[pi]); if (ok(d)) steps.push({ pi, d, base: ps.V + KEY_SMOOTH * (d / (Math.PI / 2)) ** 2 }); });
        let best = null;
        if (steps.length) {
          // The cheapest base first; a step whose base (+ what "past" already costs) gets above the best so far can no longer win:
          // do not compute its "past" (further). Same choice as computing everything, also at equal cost (then the first position
          // of the previous time point wins, pi, as before).
          steps.sort((a, b) => a.base - b.base || a.pi - b.pi);
          for (const s of steps) {
            if (best && s.base > best.V) break;
            const V = s.base + swept(j, from[s.pi], s.d, s.base, best ? best.V : Infinity);
            if (!best || V < best.V || (V === best.V && s.pi < best.from)) best = { phi: from[s.pi] + s.d, V, from: s.pi };
          }
        } else layers[j - 1].forEach((ps, pi) => { // (only if there is no other way: a larger step)
          const p0 = from[pi], d = wrapPi(th - p0), V = ps.V + KEY_SMOOTH * (d / (Math.PI / 2)) ** 2 + swept(j, p0, d);
          if (!best || V + 1e3 < best.V) best = { phi: p0 + d, V: V + 1e3, from: pi, big: true };
        });
        let cst = last ? KEY_STAY * cost[k] + KEY_END * (wrapPi(th - phiB) / (Math.PI / 2)) ** 2 : cost[k];
        // the free limb still holds on during the weight shift and stays as in A
        if (!last && n === free && taus[j] < c.T1m) cst += KEY_HOLD * (wrapPi(th - phiA) / (Math.PI / 2)) ** 2;
        best.V += cst;
        layer.push(best);
        yield; // (per position: "past" in between can cost a few ringCost positions)
      }
      layers.push(layer);
    }
    const xs = new Array(J + 1);
    let kEnd = 0;
    layers[J].forEach((st2, k) => { if (st2.V < layers[J][kEnd].V) kEnd = k; });
    let big = 0; // (steps larger than maxStep: the limb is jammed, see measurePlan)
    for (let j = J, k = kEnd; j >= 0; j--) { xs[j] = layers[j][k].phi; if (layers[j][k].big) big++; k = layers[j][k].from; }
    // sliver: the knee ends in a gap of one position (both neighbours are not possible) – counts as a jam (measurePlan, see above KEY_RATE)
    const N = RING.length, sliver = !!endBad && !endBad[kEnd] && endBad[(kEnd + 1) % N] && endBad[(kEnd + N - 1) % N];
    kp.sw[n] = { tr: trackN(taus.slice(), xs, 0), V: layers[J][kEnd].V, ax0: axA, big, sliver };
    const p2 = trackAt(kp.sw[n].tr, T); // (position when setting down; with a longer turn the path still continues)
    // moving hand: hand angles with which it grabs the new hold in the planned pose B (placeArm goes towards them on the way
    // in joint space). If "fingers up" is unreachable there (both pronation limits about equally good), then
    // on the side where the hand is now (otherwise the forearm turns over 160° on the way).
    const hA = this.handPrev[n];
    if (n === free && isHand(n) && kp.m && hA && hA.pro != null) {
      const g = c.geo(n, T), d = dirAt(T, p2), [l1, l2] = this.seg[n];
      const sol = this.anat.solveArm(n, g.R, g.E, ...gripPair(holds[n], SIDE[n], c.F), { l1, l2, T: g.b.T,
        dirs: [c.straightArm(n, g) ? d.negate() : d], prevPro: hA.pro });
      if (sol) kp.handB = { pro: sol.angles.pro, wflex: sol.angles.wflex, wdev: sol.angles.wdev };
    }
  },

  // 4. Gap in the pelvis curve (knee path step, 2026-12-15): A, A' and B are each a valid pose, but the curve in between
  // can pass through poses in which a leg cannot have a knee around its axis that connects (on one side the wall, on the
  // other beyond the extreme range; or the part that is possible shifts to the other side of the wall) – Erika seed 7
  // move 38: standing lf at τ 0.6–0.9. The knee path had to go through there somewhere (through the wall or 100° beyond the extreme).
  // Then an extra key pose A'' in the middle of that part, with the same solver per stance (stance.js, like A'): the holds that
  // are held at that moment, the free limb must be able to reach its spot of that moment, close to the current
  // curve, and not turning faster than KEY_TURN_RATE from A' and to B. The curve then also goes through A''; only if that makes the
  // gap smaller (otherwise the curve stays as it was). If that fails (technique switch in which the standing leg cannot
  // be anywhere), the extra attempts of RigClimber.solveStanceNow try another stance (anatMiss).
  *planGap(c) {
    const gaps = (n) => c.gapsOf(n);
    const count = () => ['lf', 'rf'].reduce((s, n) => s + (c.kp.sw[n] ? gaps(n).length : 0), 0);
    const before = count();
    if (!before) return;
    // the leg with the largest gap; A'' halfway between its first and last time point without a valid position
    // (A'' at the jam moment, stuckAt, instead of here: Megan seed 7 move 88 not better, Erika move 60 and Ninja move 9 worse)
    const n0 = ['lf', 'rf'].filter((n) => c.kp.sw[n]).sort((a, b) => gaps(b).length - gaps(a).length)[0], g0 = gaps(n0);
    const tau = (g0[0] + g0[g0.length - 1]) / 2;
    if (tau >= c.Tend - 1e-6) return; // (only at the end: that is B itself)
    const { kp, holds, shared, free, mv, P, hip0 } = c;
    const X = P.map((k) => trackAt(k, tau)), rel = [X[0] - hip0.x, X[1] - hip0.y, ...X.slice(2)];
    // holds at time tau: the free limb still hangs on its old hold as long as the weight is shifting
    const u = free ? c.moveU(tau) : 0, h = { ...holds };
    if (free) h[free] = u <= 0 ? mv.fromHold || null : null;
    const sh = {}, cur = {}, fv = {};
    for (const n of LIMBS) sh[n] = !!h[n] && h[n] === h[PAIR[n]];
    for (const n of ['lf', 'rf']) if (h[n]) { cur[n] = c.psiAt(n, tau); fv[n] = [cur[n]]; }
    if (!h.lf && !h.rf) return;
    const reach = free && !h[free] ? { n: free, target: c.geo(free, tau).E } : null;
    // turning (pelvis + spine, PAR[3..8]): from the previous key pose (A' or A) to tau at most KEY_TURN_RATE (minimum jerk:
    // peak = 1.875 × average). From A'' to B takes as long as needed (like A' → B in planKeyBody: if need be into the rest).
    const rate = DEG(KEY_TURN_RATE), lim = {};
    for (let i = 3; i < 9; i++) {
      const { ts, xs } = P[i], j = ts.reduce((m, t, k) => (t < tau - 1e-6 ? k : m), 0), d = (rate * (tau - ts[j])) / 1.875;
      lim[i] = [xs[j] - d, xs[j] + d];
    }
    const A2 = yield* solveStanceGen(this, { holds: h, shared: sh, cur, hist: {}, pathHard: PATH_HARD, prev: rel, hip: hip0,
      wide: KEY_WIDE, reach, feetVars: fv, near: rel }, { lim });
    const XA2 = [hip0.x + A2.par[0], hip0.y + A2.par[1], ...A2.par.slice(2)];
    // the curve of every parameter through A'' at tau; then to B. Pelvis and spine arrive in B at Tend2 (the transition gets
    // longer if needed), the position of the pelvis at its own end time (or also Tend2 if that was already before tau).
    const old = P.slice(), oldTend = c.Tend, oldTaus = c.taus;
    const turn = Math.max(...[3, 4, 5, 6, 7, 8].map((i) => Math.abs(P[i].xs[P[i].xs.length - 1] - XA2[i])));
    const Tend2 = Math.max(c.Tend, tau + (1.875 * turn) / rate);
    P.forEach((k, i) => {
      const { ts, xs } = k, last = ts[ts.length - 1], keep = ts.map((t, q) => q).filter((q) => q < ts.length - 1 && ts[q] < tau - 1e-6);
      const end = i >= 3 || last <= tau + 1e-6 ? Tend2 : last;
      const tn = [...keep.map((q) => ts[q]), tau, ...(i < 3 && last > tau + 1e-6 ? ts.filter((t) => t > tau + 1e-6).slice(0, -1) : []), end];
      const xn = [...keep.map((q) => xs[q]), XA2[i], ...(i < 3 && last > tau + 1e-6 ? xs.filter((x, q) => ts[q] > tau + 1e-6).slice(0, -1) : []), xs[xs.length - 1]];
      P[i] = trackN(tn, xn, k.v[0]);
    });
    const setClock = (T) => { c.Tend = kp.Tend = T; c.taus = Array.from({ length: c.J + 1 }, (_, j) => (T * j) / c.J); };
    setClock(Tend2);
    // (if a parameter of pelvis or spine now turns faster than KEY_TURN_RATE somewhere – or than the plan without A'' already did: the part
    // A → A' sometimes already tilts faster, only the yaw of A' is limited – then no: A'' never makes the movement faster)
    const peak = (k) => {
      let m = 0;
      for (let j = 0; j < LEAN_N; j++) {
        const t0 = (c.Tend * j) / LEAN_N, t1 = (c.Tend * (j + 1)) / LEAN_N;
        m = Math.max(m, Math.abs(trackAt(k, t1) - trackAt(k, t0)) / (t1 - t0));
      }
      return m;
    };
    const fast = P.some((k, i) => i >= 3 && k !== old[i] && peak(k) > Math.max(DEG(KEY_TURN_RATE), peak(old[i])) + 1e-9);
    c.bodies.clear(); c.bad.clear();
    if (!fast) yield* this.planLimbs(c);
    const after = fast ? Infinity : count();
    kp.gap = { tau: +tau.toFixed(2), n: n0, before: before, after: fast ? 'too fast' : after, fails: A2.fails.length, tech: A2.tech,
      longer: +(Tend2 - oldTend).toFixed(2) }; // (measurements)
    if (after < before) { kp.A2 = A2; return; }
    old.forEach((k, i) => { P[i] = k; });
    c.Tend = kp.Tend = oldTend; c.taus = oldTaus;
    c.bodies.clear(); c.bad.clear();
    yield* this.planLimbs(c);
  },

  // 5. Leaning (audit step 5, C1): if a knee finds no way without the wall (around the axis the wall is on one side, an
  // impossible hip rotation on the other – often a standing leg while the pelvis turns, or a foot that moves through under the
  // body), the pelvis goes further from the wall during that part of the transition: the circle of the knee moves
  // outward with it and the leg straightens (smaller circle). A smooth bump on the distance hip bone–wall (PAR[2]), 0 at A and
  // at B, as large as needed but not further than the holding hands reach; then replan everything (planLimbs).
  // If it cannot lean further: reposition (planStretch), and otherwise bend the foot path (planDip). At most LEAN_ITER times.
  // Keeps in L: A (leaning), S (repositioning), D (foot path), applied (the lean bump last planned with), stretch.
  *planLean(c) {
    const L = { A: 0, D: 0, S: 0, applied: null, stretch: null };
    for (let it = 0; it < LEAN_ITER; it++) {
      const w = this.leanScan(c);
      if (!w.worst) break;
      w.mid = (w.t0w + w.t1w) / 2;
      w.half = Math.min(Math.max(LEAN_HALF, (w.t1w - w.t0w) / 2 + LEAN_HALF / 2), w.mid, c.Tend - w.mid);
      if (w.half < 0.08) break; // (collision at the start or the end: that is A or B itself, leaning does not help there)
      const ok = (yield* this.leanMore(c, L, w)) || (yield* this.planStretch(c, L, w)) || (yield* this.planDip(c, L, w));
      if (!ok) break;
      c.kp.lean.it = it + 1;
    }
  },
  // Where does a knee get too close to the wall (< LEAN_SEE), at LEAN_N time points: how much is missing (worst, up to LEAN_AIM), in which
  // part of the transition (t0w..t1w), which leg is worst (leg, at time tw), and whether it is the foot that moves (onFree). Also arms
  // that would go through the wall (see below).
  leanScan(c) {
    let worst = 0, t0w = Infinity, t1w = -Infinity, onFree = false, leg = null, tw = 0;
    for (const n of ['lf', 'rf']) {
      if (!c.kp.sw[n]) continue;
      for (let j = 0; j <= LEAN_N; j++) {
        const tau = (c.Tend * j) / LEAN_N, o = c.midAt(n, tau);
        const kz = wall.dist(o.K);
        if (kz < LEAN_SEE) {
          if (LEAN_AIM - kz > worst) { leg = n; tw = tau; }
          worst = Math.max(worst, LEAN_AIM - kz); t0w = Math.min(t0w, tau); t1w = Math.max(t1w, tau);
          if (n === c.free) onFree = true;
        }
      }
    }
    // Also what measurePlan measures: if a sausage (thigh/shin, upper arm/forearm) goes more than SAFE into the wall, that much is missing. An
    // elbow has no "too close" threshold of its own like the knee above (Megan seed 7 move 91: the moving hand, shoulder 18 cm
    // from the wall, a band of positions through the wall slid over the elbow path). If the path crosses over earlier than needed (the knee
    // only jams later, stuckAt), then the part runs up to that jam moment: that is where the room must come (Megan seed 7 move 88: the moving
    // foot crosses over at τ 0.05, jam at τ 0.75 – a part of 0.06 s counted as "A itself" and leaning/bending the foot path gave up).
    // Lean, or for the moving hand/foot bend its path (planDip); planStretch only for legs (leg stays a leg).
    for (const n of LIMBS) {
      if (!c.kp.sw[n]) continue;
      const [r1, r2] = isHand(n) ? this.dims.limb.arm : this.dims.limb.leg;
      let t0 = Infinity, t1 = -Infinity, wn = 0;
      for (let j = 0; j <= LEAN_N; j++) {
        const tau = (c.Tend * j) / LEAN_N, o = c.midAt(n, tau);
        const d = Math.max(wall.depth(o.R, o.K, r1), wall.depth(o.K, o.E, r2)) - SAFE;
        if (d > 0) { wn = Math.max(wn, d); t0 = Math.min(t0, tau); t1 = Math.max(t1, tau); }
      }
      if (!wn) continue;
      const ts = c.stuckAt(n);
      if (ts != null && ts > t1) t1 = ts;
      worst = Math.max(worst, wn); t0w = Math.min(t0w, t0); t1w = Math.max(t1w, t1);
      if (n === c.free) onFree = true;
    }
    return { worst, t0w, t1w, onFree, leg, tw };
  },
  // (1) lean: pelvis further from the wall, not further than the holding hands reach. Once repositioned (S > 0)
  // no more leaning. Returns true if there is a new plan.
  *leanMore(c, L, w) {
    const { P } = c, { mid, half, worst } = w;
    const reachOk = (a) => { P[2].bump = bumpAt(a, mid, half); c.bodies.clear(); return c.handsReach(mid, half); };
    let a = L.S ? L.A : Math.min(LEAN_MAX, L.A + LEAN_GAIN * worst);
    while (a > L.A + 0.005 && !reachOk(a)) a = L.A + 0.7 * (a - L.A);
    c.setBumps(L.applied, L.stretch, L.S);
    if (!(a > L.A + 0.005)) return false;
    L.A = a; P[2].bump = L.applied = bumpAt(L.A, mid, half); c.bodies.clear();
    yield* this.planLimbs(c);
    c.kp.lean = { A: +L.A.toFixed(3), D: L.D, S: L.S, mid: +mid.toFixed(2), half: +half.toFixed(2), it: 0 };
    return true;
  },
  // (1b) reposition: the hip joint of the colliding leg away from its ankle for a moment (leg straightens), not towards the wall,
  // as long as the holding arms (LEAN_SLACK) and the standing legs (STRETCH_REACH) allow it. Not for the moving foot
  // if only that one collides. Returns true if there is a new plan.
  *planStretch(c, L, w) {
    const { holds, free } = c, { mid, half, worst, leg, tw, onFree } = w;
    if (!(leg && (!onFree || leg !== free))) return false;
    if (!L.stretch) {
      const g = c.geo(leg, tw), v = c.F.dirToLocal(g.R.clone().sub(g.E)); // (in the stance frame, like the bumps on P[0..2])
      v.z = Math.max(v.z, 0);
      if (v.lengthSq() > 1e-6) L.stretch = { v: v.normalize(), shape: bumpAt(1, mid, half) };
    }
    if (!L.stretch) return false;
    const leanFn = L.applied;
    const bodyOk = (s) => {
      c.setBumps(leanFn, L.stretch, s);
      for (let j = -2; j <= 2; j++) {
        const tau = mid + (j * half) / 3, b = c.bodyT(tau);
        for (const n of ['lh', 'rh']) {
          if (!holds[n] || n === free) continue;
          const wr = wristTarget(holds[n], SIDE[n], c.shared[n]);
          if (b.sh[n].distanceTo(wr) > this.seg[n][0] + this.seg[n][1] - LEAN_SLACK) return false;
        }
        for (const n of ['lf', 'rf']) {
          if (!holds[n] || n === free) continue;
          if (b.hip[n].distanceTo(c.geo(n, tau).E) > STRETCH_REACH * (this.seg[n][0] + this.seg[n][1])) return false;
        }
      }
      return true;
    };
    let s = Math.min(STRETCH_MAX, L.S + STRETCH_GAIN * worst);
    while (s > L.S + 0.005 && !bodyOk(s)) s = L.S + 0.7 * (s - L.S);
    if (s > L.S + 0.005) {
      L.S = s; c.setBumps(leanFn, L.stretch, L.S);
      yield* this.planLimbs(c);
      c.kp.lean = { A: +L.A.toFixed(3), D: L.D, S: +L.S.toFixed(3), mid: +mid.toFixed(2), half: +half.toFixed(2), it: 0 };
      return true;
    }
    c.setBumps(leanFn, L.stretch, L.S);
    return false;
  },
  // (2) bend the foot path: if the body cannot lean further (arms already straight) and it is the foot that moves (fresh move): its
  // path bends away from the wall and down for a moment (mv.dip; leg straighter, smaller circle), like pathLift around holds – as long as
  // the leg reaches (DIP_REACH). A moving hand likewise: away from the wall and further from the shoulder, in the direction of its
  // hold (arm straighter, smaller circle of the elbow; Megan seed 7 move 91, the other arm allowed no leaning).
  // Returns true if there is a new plan.
  *planDip(c, L, w) {
    const { mv, free, fresh, shared, st, T1m, T2m } = c, { mid, half, worst, t0w, t1w, onFree } = w;
    if (!onFree || !fresh) return false;
    const hand = isHand(free), tgt = hand ? wristTarget(mv.hold, SIDE[free], shared[free]) : null;
    const rootAt = (u) => { const b = c.bodyT(T1m + u * T2m); return hand ? b.sh[free] : b.hip[free]; };
    const uOf = (tau) => THREE.MathUtils.clamp((tau - T1m) / T2m, 0, 1);
    const um = uOf(mid), uh = Math.min(Math.max(0.15, (uOf(t1w) - uOf(t0w)) / 2 + 0.1), um, 1 - um);
    if (uh < 0.05) return false;
    const legOk = (d) => {
      const F = c.F; // (foot: down and away from the wall in the stance frame; hand: away from the wall and from the shoulder towards its hold)
      const out = F.dirToWorld(new THREE.Vector3(0, 0, 1));
      mv.dip = !d ? null : hand ? ((b) => (u) => tgt.clone().sub(rootAt(u)).normalize().add(out).multiplyScalar(b(u)))(bumpAt(d, um, uh))
        : ((b) => (u) => F.dirToWorld(new THREE.Vector3(0, -b(u), b(u))))(bumpAt(d, um, uh));
      const [l1, l2] = this.seg[free];
      for (let j = -2; j <= 2; j++) {
        const u = um + (j * uh) / 3;
        if (rootAt(u).distanceTo(this.movePath(free, mv, u, shared[free], st.feet[free] ?? 0)) > DIP_REACH * (l1 + l2)) return false;
      }
      return true;
    };
    let d = Math.min(DIP_MAX, L.D + DIP_GAIN * worst);
    while (d > L.D + 0.005 && !legOk(d)) d = L.D + 0.7 * (d - L.D);
    if (d <= L.D + 0.005) { legOk(L.D); return false; }
    L.D = d; legOk(L.D);
    yield* this.planLimbs(c);
    c.kp.lean = { A: +L.A.toFixed(3), D: +L.D.toFixed(3), S: +L.S.toFixed(3), mid: +mid.toFixed(2), half: +half.toFixed(2), it: 0 };
    return true;
  },

  // 6. Measure the plan (after leaning/repositioning), for the extra attempts in RigClimber.solveStanceNow and the measurements.
  *measurePlan(c) {
    const kp = c.kp;
    // What the plan still sends through the wall: how deep a sausage (thigh/shin, upper arm/forearm) would be more than SAFE into the
    // wall, cm (0 = clear) – same measure as the per-frame safety net (wallSafe), which catches it.
    // RigClimber.solveStanceNow then tries another stance without a technique switch; tools/wallDiag.js counts it.
    let miss = 0, leg = null;
    for (const n of LIMBS) {
      if (!kp.sw[n]) continue;
      const [r1, r2] = isHand(n) ? this.dims.limb.arm : this.dims.limb.leg;
      for (let j = 0; j <= LEAN_N; j++) {
        const o = c.midAt(n, (c.Tend * j) / LEAN_N);
        const d = Math.max(wall.depth(o.R, o.K, r1) - SAFE, wall.depth(o.K, o.E, r2) - SAFE);
        if (d > miss) { miss = d; leg = n; }
      }
    }
    kp.wallMiss = +(100 * miss).toFixed(1);
    kp.wallLeg = leg; // (which limb; RigClimber.solveStanceNow then possibly lets that foot pivot)
    // How many degrees the plan sends a joint beyond the EXTREME range (largest over the planned knee/elbow positions
    // at the J+1 time points; anatomy.js beyond, > TOL = impossible). RigClimber.solveStanceNow: an extra attempt may not make the plan
    // impossible (Ninja seed 7 move 13: "keep the technique" got the knee out of the wall but caught it in external rotation +7°
    // beyond the extreme, for the whole rest).
    let over = 0, overLeg = null;
    for (const n of LIMBS) {
      if (!kp.sw[n]) continue;
      const [l1, l2] = this.seg[n];
      for (const tau of c.taus) {
        const g = c.geo(n, tau), d = refOf(g.ax, c.F).applyAxisAngle(g.ax, trackAt(kp.sw[n].tr, tau));
        if (c.straightArm(n, g)) d.negate();
        const s = isHand(n) ? this.anat.solveArm(n, g.R, g.E, ...gripPair(c.holds[n], SIDE[n], c.F), { l1, l2, T: g.b.T, all: true, dirs: [d] })[0]
          : this.anat.solveLeg(n, g.R, g.E, g.toe, { l1, l2, P: g.b.P, all: true, dirs: [d] })[0];
        const o = beyond(isHand(n) ? 'arm' : 'leg', s.angles);
        if (o > over) { over = o; overLeg = n; }
      }
      yield;
    }
    kp.anatMiss = +over.toFixed(1);
    kp.anatLeg = overLeg; // (which limb; RigClimber.solveStanceNow then possibly lets that foot pivot)
    // Jam: at how many time points the knee path found no continuous free way – it goes through or past a position that is not possible
    // (gapsOf) or makes a step larger than maxStep (planLimb), or the knee ends in a gap of one position (sliver) – and the leg that is most jammed (standing or free;
    // RigClimber.solveStanceNow then tries a stance B with that knee on the side where it is now).
    // How far a holding hand falls short in B (cm, shoulder with clavicle as per frame – clavShoulder – to the wrist):
    // a jam attempt may not make that larger (RigClimber.solveStanceNow; Sophie seed 9 move 46: technique switch, hand 0.9 cm next to
    // the hold while the stance solver allows 2 cm of clavicle)
    kp.armShort = 0;
    for (const n of ['lh', 'rh']) {
      if (!c.holds[n] || n === c.free) continue;
      const g = c.geo(n, c.Tend), [l1, l2] = this.seg[n];
      kp.armShort = Math.max(kp.armShort, +(100 * (g.R.distanceTo(g.E) - (l1 + l2))).toFixed(2));
    }
    kp.jam = 0; kp.jamBig = 0; kp.jamLeg = null; kp.jamT = Infinity; // (jamT: first time point without a continuous free way)
    let most = 0;
    for (const n of LIMBS) {
      const gaps = kp.sw[n] ? c.gapsOf(n) : [], b = kp.sw[n] ? kp.sw[n].big + gaps.length + (kp.sw[n].sliver ? 1 : 0) : 0;
      if (gaps.length) kp.jamT = Math.min(kp.jamT, gaps[0]);
      kp.jam += b;
      kp.jamBig = (kp.jamBig || 0) + (kp.sw[n] ? kp.sw[n].big : 0); // (of which steps that are too large)
      if (b > most && !isHand(n)) { most = b; kp.jamLeg = n; }
    }
  },

  // Path of a moving hand/foot (wrist/ankle), with the detour m.detour if it is already planned. u = m.t. One definition for the
  // planning (planKeys) and the rendering (pose): minimum jerk from the old to the new hold, away from the wall around other
  // holds (m.lift), a small arc (HAND_ARC/FOOT_ARC; the hand slides close along the wall and slightly up), the planned detour around
  // shoulder/head or hip joint (m.detour: otherwise the arm folds shut and the hand goes through the face, or the knee bends
  // further than the human range), and for a foot possibly away from the wall and down for a moment (m.dip).
  movePath(n, m, u, shared, psi = this.footPsi(n)) {
    const e = mj(u);
    const end = isHand(n) ? wristTarget(m.hold, SIDE[n], shared) : footTargets(m.hold, SIDE[n], shared, psi, this.footSize).ankle;
    const p = m.fromIK.clone().lerp(end, e), F = this.standF;
    const lift = m.lift ? m.lift(e) : 0, arc = Math.sin(Math.PI * u) * (isHand(n) ? HAND_ARC : FOOT_ARC);
    if (F.ident) {
      p.z += lift;
      p.z += arc;
      if (isHand(n)) p.y += Math.sin(Math.PI * u) * 0.03;
    } else { // (F: away from the wall along n, up along v)
      p.addScaledVector(F.n, lift).addScaledVector(F.n, arc);
      if (isHand(n)) p.addScaledVector(F.v, Math.sin(Math.PI * u) * 0.03);
    }
    const o = m.detour && m.detour(u);
    if (o) addUV(p, F, o.x, o.y);
    if (m.dip) p.add(m.dip(u)); // (foot path away from the wall and down for a moment, planKeys)
    return p;
  },

  // Time within the planned transition: during a fresh move from the progress of the move itself (weight shift, then
  // reach), otherwise a clock of its own. Once per frame (keyPelvis).
  keyTime(kp, dt) {
    if (kp.m) {
      const m = kp.m;
      if (this.limbs[kp.free].move === m) return m.prep > 0 ? kp.T1m * (1 - m.prep / m.prep0) : kp.T1m + kp.T2m * m.t;
      // after setting down: own clock until the end of the (possibly longer) turn
      const tau = Math.min(kp.Tend, kp.T + kp.after);
      kp.after += dt;
      return tau;
    }
    kp.clock = Math.min(kp.Tend, kp.clock + dt);
    return kp.clock;
  },

  // Pelvis and spine (hip bone x, y absolute + PAR[2..8]) on the planned curve; after the transition (and without a plan) as a critically
  // damped spring towards the stance (e.g. if the hip target shifts at rest).
  keyPelvis(dt) {
    const par = this.stance ? this.stance.par : NEUTRAL(HIP_Z);
    const goal = [this.hipTarget.x + par[0], this.hipTarget.y + par[1], ...par.slice(2)];
    if (!this.pel) this.pel = { x: goal.slice(), v: goal.map(() => 0) };
    const kp = this.keyPlan;
    this.keyTau = kp ? this.keyTime(kp, dt) : 0;
    if (kp && !kp.done) {
      if (this.keyTau >= kp.Tend) kp.done = true;
      const x = kp.P.map((k) => trackAt(k, this.keyTau));
      x[0] += this.hipTarget.x - kp.hip0.x; // (arrows during a move: the hip target shifts along)
      x[1] += this.hipTarget.y - kp.hip0.y;
      this.pel.v = x.map((xi, i) => (xi - this.pel.x[i]) / dt);
      this.pel.x = x;
      return x;
    }
    return smoothDampArr(this.pel.x, this.pel.v, goal, PEL_SMOOTH, dt);
  },

  // Planned knee/elbow direction now (world) for limb n with joint R and wrist/ankle E, or null (no plan: then
  // the solver chooses per frame, e.g. when hanging without feet). For a straight arm the front of the
  // upper arm (that is what solveArm expects).
  keyDir(n, R, E) {
    const kp = this.keyPlan, sp = kp && kp.sw[n];
    if (!sp) return null;
    const ax = E.clone().sub(R).normalize();
    const d = refOf(ax, this.standF).applyAxisAngle(ax, trackAt(sp.tr, this.keyTau));
    if (isHand(n) && this.anat.circle(R, E, ...this.seg[n]).r < 0.02) d.negate();
    return d;
  },
};
