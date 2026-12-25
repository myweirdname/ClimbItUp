// Step 1, part 3: from 17 free numbers to a whole body on the holds. Pure arithmetic on [x, y, z] arrays (browser, worker and Node); used
// by the new body (?body=new). Next in the chain: stanceCost.js (limits and cost), stanceSearch.js (finds the cheapest stance).
//
//   stancePose(situation, v) → P
//
// v (PARAMS): hip bone x, y (along the stance frame) and d (away from the wall), pelvis yaw / roll / pitch, spine flex / lat / rot (order and
//   signs of PAR in stance.js), swivel of elbow L/R and knee L/R about the line shoulder–wrist / hip–ankle, foot turn L/R (+ = toes outward) and
//   heel L/R (angle of ankle above the ball of the foot, in the plane of the hold). Metres and radians.
//   The LENGTHS are solved, not punished: the hip bone slides parallel to the wall to the nearest place where every limb reaches its hold
//   (P.shift); P.miss > 0 = no such place.
// situation (plain data, except wall): made by situationOf() in stance.js (game) or panelSituation() in tools/stanceCostTest.js
//   body: { key, torso: { r-u-f offsets from the hip bone in the T-pose: hip/sh { l, r }, chest, head, seg (bones hip bone → chest) or null },
//           neck (in torso; needed for shape), shape (thickness.js SHAPE: spheres of torso and head, or null),
//           arm: { lh, rh }, leg: { lf, rf } ([upper, lower] length), foot (ankle → ball), zero, rest (anatomy.js), thick (bodies.js THICK) }
//   frame: { o, u, v, n } stance frame (frame.js): sideways, up along the wall, away from the wall
//   limbs: { lh: { type, p, wrist, side, up, out }, lf: { type, p, side, up, out } }: contact point, wrist, axes of the hold frame. A limb that
//          is absent is free: an arm hangs down (beside the body, not through it), a leg has numbers of its own, see FREE LEG below. The foot turns about its contact point (one point, no toes): see SHOE below.
//          room: distance (m) from the contact point of a foot to the wall, set by makeProblem (with S.wall); without it the ball of the foot stands on the contact point
//          loose: true = in the air on its way to a hold (movePath.js): p / wrist / axes say where it should be now. It does not pull the hip bone along, is cut off
//          at its own length (P.lag = how much is missing, m), has no limits or end of range for wrist and forearm, and carries nothing (stanceCost.js)
//          nudge: [k, first] = a limb in the air may leave its fixed way: k times the numbers v[first …] (m, along side, up, out)
//          free: 0..1 (feet) = on its way between this hold (0) and hanging free (1): thigh, knee and foot turn from the one to the other (blendLeg)
//   slots: { lf / rf: [3 indices] } where the numbers of a free leg are (a path of a leg that lets go needs them next to those of the foot on its hold)
//   look: point the head looks at, or none (head straight on the chest) · carry: [limb, limb] or [limb] when only two contacts or one carry (both set by makeProblem)
//   next: { n, at } joint target (wrist / ankle) of the next hold, or null · obstacles: [{ p, r, own: [limbs that hold it] }] · wall: see stanceCost.js
//
// P = the pose format of body/mass.js (toe = the ball of the foot, not always the contact point; + footAx = axes of the feet, on = which point of the sole [forward, inward from
//   the ball, m] is on the contact point, elAxis, knAxis, ang as anatomy.js, elAnt / knAnt / look for tools/catalog.js applyPose).
//
// HEAD. One rule for how it is turned, the same in the calculation and in the picture (headTurn): the turn that loads the neck least, as long as S.look stays within the reach of the
//   eyes (EYES), and never beyond the NORM of LIM.neck (turn 60°, up / down 45°, an ellipse in between). lookTo: [point, 0..1] = on its way to a second aim. Neck bone 40 %, head 60 %.
// TWO CONTACTS (S.carry). Two points cannot resist a moment about the line through them, so the centre of mass has to lie in the vertical plane through
//   both. A search never hits that by chance: it is SOLVED, the hip bone goes to the nearest place where that holds and every limb reaches. P.off = what is left (m).
// ONE CONTACT (S.carry with one limb: hanging on one hand). One point resists no moment at all, so the centre of mass has to lie on the vertical line through it (Bretl & Lall 2008).
//   Solved in the same way, now in both level directions (balanceOnOne).
//
// FREE LEG. Its knee swivel, foot turn and heel have no meaning, so those three numbers are: thigh forward (+), knee bent (+, never the other way), thigh outward (+), from hanging straight
//   down. Down = gravity, forward = the front of the pelvis after the smallest turn that hangs the pelvis upright. No turn of the thigh about its own axis, foot relaxed [assumption].
//   All 0 = straight down. The cost does the rest: the muscles hold the weight of the leg, and its joints have their limits as those of a leg on a hold.
//
// SHOE. The sole lies level on the hold across the foot (the ankle tilts for that: ang.inv). The shoe (thickness.js SHOE, measured) must fit between the contact point and the
//   wall. The part of the sole that stands on the contact point is the point of the front part nearest to the ball of the foot for which the shoe is not in the wall: the ball
//   where there is room, else towards the tip (foot straight ahead) or the inner / outer edge (foot turned). Solved, no weight. Climbers edge with the front part of
//   the foot, on the inner edge, the outer edge or the tip (Richardson 2001), on tiny holds with the tip (Noé 2006); the pressure is highest under the ball at the big toe
//   (climbers, Int J Environ Res Public Health 2022). That they stand as near to the ball as fits is an [assumption].
//
// HAND. On a cut-in hold of an overhang (limbs.lh.lean, situation.js) the hand turns about the edge its fingers hang over: one more number per hand, 0 = flat along the wall … 1 = straight up (the hand
//   turned by the whole lean). Where: S.leanAt (left, right behind it), by default right after the 17; without such a hold there are no such numbers. The wrist goes along, so the number decides
//   how far she reaches, how the arm is loaded and how far the wrist bends (its end of range costs, armAngles). No rule for what it should be: climbers on a cut-in edge of a wall that leans over 20° keep
//   the wrist nearly straight, 10 ± 9° (left) and 4 ± 8° (right) bent back (Fischer 2024, doi 10.3390/bioengineering11040370, table 5, open hand), so the hand follows the forearm.
//
// The torso is the one of stance.js bodyAt (bend divided over the spine bones), the limbs those of anatomy.js solveArm / solveLeg, the angles those
// of anatomy.js angles(); here without three.js. tools/stanceCostTest.js checks that all of them give the same numbers. body.torso.seg = null = one
// hinge at the lumbar joint: the research prototype, kept only for the comparison with it.
import * as THREE from './three.js';
import { LIM } from './anatomy.js';
import { add, sub, mul, dot, cross, len, norm, lerp, lumbarFraction, segmentsOf, HEAD_UP } from './body/mass.js';
import { BODIES } from './bodies.js';
import { AT_NORM, AT_EXTREME } from './body/passive.js';
import { SHOE, SHOE_SKIN, HULL } from './thickness.js';

const D = Math.PI / 180, LIMBS = ['lh', 'rh', 'lf', 'rf'];
// Shoe and body data by name. A Map, not SHOE[key]: the name of a situation comes from JSON or from another worker, and with such a string the browser engine throws
// its fast version of the whole calling function away, again and again (seen in V8: over 100 times in a few seconds).
const SHOES = new Map(Object.entries(SHOE)), BODY = new Map(Object.entries(BODIES));
export const shoeOf = (key) => SHOES.get(key);
const SKINS = new Map(Object.entries(SHOE).map(([k, q]) => [k, SHOE_SKIN[k] ? [...q.points, ...SHOE_SKIN[k]] : q.points])); // all points, also those between the 24
export const pointsOf = (key) => SKINS.get(key);
export const PARAMS = ['x', 'y', 'd', 'yaw', 'roll', 'pitch', 'flex', 'lat', 'rot', 'elL', 'elR', 'knL', 'knR', 'footL', 'footR', 'heelL', 'heelR'];
export const SIDES = { lh: -1, rh: 1, lf: -1, rf: 1 };
const SWIVEL = { lh: 9, rh: 10, lf: 11, rf: 12 }, FOOT_TURN = { lf: 13, rf: 14 }, HEEL = { lf: 15, rf: 16 };
export const REACH_EPS = 1e-6; // m: a limb is never solved longer than its bones minus this
export const NECK_SHARE = 0.4; // part of the turn of the head that the neck bone takes, the rest is in the head bone (as lookAt in rigClimber.js) [assumption]
export const GRIP_AT = [0.075, 0.04]; // m: contact point above the wrist, and back towards the wall, in the axes of the hand (GRIP.hand in holds.js)
export const HAND_AT = { lh: 0, rh: 1 }; // place of the number of each hand from S.leanAt on
const FREE_HAND = 0.08; // m: wrist → middle of the hand of a free arm (as forceView.js) [assumption]
const FREE_FOOT = norm([0, -0.07, 0.14]); // direction ankle → ball of a free foot: (side,) down, forward (as staticsTest.js) [assumption]; the length is that of the foot itself

// ---- small helpers ----
export const rotate = (v, k, a) => { // v about the unit axis k (Rodrigues)
  const c = Math.cos(a), s = Math.sin(a), d = dot(k, v) * (1 - c);
  return [v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * d, v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * d,
    v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * d];
};
const clamp1 = (x) => Math.max(-1, Math.min(1, x));
const atan2D = (y, x) => Math.atan2(y, x) / D, asinD = (x) => Math.asin(clamp1(x)) / D, acosD = (x) => Math.acos(clamp1(x)) / D;
const perp = (v, a) => norm(sub(v, mul(a, dot(v, a))));
const carry = (v, a, b) => { // v along with the smallest rotation that brings a onto b
  const k = cross(a, b), s = len(k);
  return s < 1e-9 ? v : rotate(v, mul(k, 1 / s), Math.atan2(s, dot(a, b)));
};
const comb = (F, o) => add(add(mul(F.r, o[0]), mul(F.u, o[1])), mul(F.f, o[2])); // offset (right, up, front) in the axes F
const twist = (v, r0, r90) => atan2D(dot(v, r90), dot(v, r0));
const excess = (x, lo, hi) => (x > hi ? x - hi : x < lo ? lo - x : 0);

// Body against itself (selfLimits). CORE: radius (m) of the flesh at the start and the end of a limb, measured: a quarter of the real skin lies nearer to the bone than this
// (THICK in bodies.js is too wide here, it has the clothing in it). Foot: [assumption].
export const CORE = { thigh: [0.105, 0.080], shin: [0.055, 0.042], upperArm: [0.061, 0.043], forearm: [0.052, 0.030], foot: [0.05, 0.04] };
export const DENT = { armTorso: 0.03, thighTorso: 0.04, thighs: 0.03, armLeg: 0.02, rest: 0.01 }; // m: how far two soft parts may press into each other [assumption]

// ---- the body against itself: the one rule for stances (limitsOf) and paths (movePath.js) ----
// Largest depth (m) of cone A in cone B; a cone = [ax, ay, az, bx, by, bz, radius at a, radius at b] (a ball: a = b). depth = the largest value of
// radius(s) + radius(t) − distance(s, t) over both middle lines: one hill without side tops, so exact: either its top lies inside (there the line between the two points makes
// with both middle lines the angle that belongs to the taper), or the largest value is at one of the four ends. (The closest points of the middle lines are not enough: two
// thighs side by side are nearest at the knees and deepest higher up, up to 2.4 cm deeper.)
export const cone = (a, b, r, s = 0) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s, b[0], b[1], b[2], r[0] + (r[1] - r[0]) * s, r[1]]; // from part s of the way on
function pointDepth(x, y, z, r, B, vx, vy, vz, l, k) { // ball (x, y, z, r) against cone B with direction v, length l, taper k (radius per metre)
  const dx = x - B[0], dy = y - B[1], dz = z - B[2]; if (l < 1e-6) return r + B[6] - Math.sqrt(dx * dx + dy * dy + dz * dz);
  const a = dx * vx + dy * vy + dz * vz, h2 = Math.max(0, dx * dx + dy * dy + dz * dz - a * a), t = Math.max(0, Math.min(l, a + k * Math.sqrt(h2 / (1 - k * k))));
  return r + B[6] + k * t - Math.sqrt(h2 + (a - t) * (a - t));
}
export function depthOf(A, B) {
  let ux = A[3] - A[0], uy = A[4] - A[1], uz = A[5] - A[2], vx = B[3] - B[0], vy = B[4] - B[1], vz = B[5] - B[2]; const la = Math.sqrt(ux * ux + uy * uy + uz * uz), lb = Math.sqrt(vx * vx + vy * vy + vz * vz);
  if (la > 1e-6) { ux /= la; uy /= la; uz /= la; } if (lb > 1e-6) { vx /= lb; vy /= lb; vz /= lb; }
  const ka = la > 1e-6 ? (A[7] - A[6]) / la : 0, kb = lb > 1e-6 ? (B[7] - B[6]) / lb : 0;
  if (la < 1e-6) return pointDepth(A[0], A[1], A[2], A[6], B, vx, vy, vz, lb, kb);
  if (lb < 1e-6) return pointDepth(B[0], B[1], B[2], B[6], A, ux, uy, uz, la, ka);
  const c = ux * vx + uy * vy + uz * vz, den = 1 - c * c;
  if (den > 1e-9) { // the top inside? n = direction between the two points: n·u = ka, n·v = −kb
    const rx = A[0] - B[0], ry = A[1] - B[1], rz = A[2] - B[2], g2 = 1 - (ka * ka + kb * kb + 2 * ka * kb * c) / den;
    if (g2 > 0) {
      const w = Math.abs(rx * (uy * vz - uz * vy) + ry * (uz * vx - ux * vz) + rz * (ux * vy - uy * vx)) / Math.sqrt(den), d = w / Math.sqrt(g2); // distance of the middle lines, and of the two points
      const p = d * ka - (rx * ux + ry * uy + rz * uz), q = -d * kb - (rx * vx + ry * vy + rz * vz), s = (p - c * q) / den, t = (c * p - q) / den;
      if (s >= 0 && s <= la && t >= 0 && t <= lb) return A[6] + ka * s + B[6] + kb * t - d;
    }
  }
  return Math.max(pointDepth(A[0], A[1], A[2], A[6], B, vx, vy, vz, lb, kb), pointDepth(A[3], A[4], A[5], A[7], B, vx, vy, vz, lb, kb),
    pointDepth(B[0], B[1], B[2], B[6], A, ux, uy, uz, la, ka), pointDepth(B[3], B[4], B[5], B[7], A, ux, uy, uz, la, ka));
}
// TWO ON ONE HOLD (duo, only then): the hands against each other and the front parts of the shoes against each other. Everywhere else the forearms and 'own shins' (shoe up to the ball of the foot) keep
// them apart, on one hold they are side by side. hand: half the palm of Erika is 4.0-4.7 cm (drawn skin, thumb not counted). shoe: [forward along the sole, up from the sole, radius] at the
// heel, the ball and the toes (measured on the skin, thickness.js SHOE_SKIN: inner edge 4.6, 4.9 and 4.1 cm from the middle). They may press into each other as far as other parts (DENT.rest).
export const DUO = { hand: [0.04, 0.04], shoe: [[-0.11, 0.025, 0.045], [0.02, 0.022, 0.049], [0.085, 0.02, 0.041]] };
export const shoeLine = (P, n) => DUO.shoe.map(([x, z]) => add(P.toe[n], add(mul(P.footAx[n].sole, x), mul(P.footAx[n].up, z))));
// → [[name, excess (m, ≤ 0 = fine)], …]. Parts that meet in a joint are left out near it: the limbs start some way along (upper arm 40 %, 60 % for the torso: below the armpit;
// forearm 15 % for the torso; thigh 30–60 %) and the thighs are not held against the hips. Without a measured shape of torso and head (P.shape empty) only the limbs.
export function selfLimits(P, only = null, duo = '') { // only = one limb: just the pairs it takes part in
  const out = [], C = CORE, torso = [], middle = [], head = []; for (const q of P.shape) { const b = [q.c[0], q.c[1], q.c[2], q.c[0], q.c[1], q.c[2], q.r, q.r]; if (q.bone === 4) head.push(b); else { torso.push(b); if (q.bone > 0) middle.push(b); } }
  const put = (name, dent, as, bs) => { if (!bs.length) return; let m = -Infinity; for (const a of as) for (const b of bs) { const d = depthOf(a, b); if (d > m) m = d; } out.push([name, m - dent]); };
  const mine = (a, b) => !only || a === only || b === only;
  const thigh = (n, s) => cone(P.hip[n], P.kn[n], C.thigh, s), arm = {}, low = {};
  for (const n of ['lh', 'rh']) arm[n] = [cone(P.sh[n], P.el[n], C.upperArm, 0.4), cone(P.el[n], P.wr[n], C.forearm)];
  for (const n of ['lf', 'rf']) low[n] = [cone(P.kn[n], P.an[n], C.shin), cone(P.an[n], P.toe[n], C.foot)];
  for (const n of ['lh', 'rh']) if (mine(n)) { put(OWN[n].head, DENT.rest, arm[n], head); put(OWN[n].torso, DENT.armTorso, [cone(P.sh[n], P.el[n], C.upperArm, 0.6), cone(P.el[n], P.wr[n], C.forearm, 0.15)], torso); }
  if (mine('lh', 'rh')) put('own arms', DENT.rest, arm.lh, arm.rh);
  for (const n of ['lf', 'rf']) if (mine(n)) { put(OWN[n].thigh, DENT.thighTorso, [thigh(n, 0.6)], middle); put(OWN[n].torso, DENT.rest, low[n], torso); put(OWN[n].head, DENT.rest, [thigh(n, 0.5), low[n][0]], head); }
  if (mine('lf', 'rf')) put('own thighs', DENT.thighs, [thigh('lf', 0.5)], [thigh('rf', 0.5)]); put('own shins', DENT.rest, low.lf, low.rf);
  if (mine('lf', 'rf')) put('own lf shin rf thigh', DENT.rest, low.lf, [thigh('rf', 0.3)]); put('own rf shin lf thigh', DENT.rest, low.rf, [thigh('lf', 0.3)]);
  if (duo.includes('h') && mine('lh', 'rh')) put('own hands', DENT.rest, [cone(P.wr.lh, P.grip.lh, DUO.hand)], [cone(P.wr.rh, P.grip.rh, DUO.hand)]);
  if (duo.includes('f') && mine('lf', 'rf')) { const shoe = (n) => { const q = shoeLine(P, n), R = DUO.shoe.map((k) => k[2]); return [cone(q[0], q[1], [R[0], R[1]]), cone(q[1], q[2], [R[1], R[2]])]; }; if (P.footAx.lf.sole && P.footAx.rf.sole) put('own shoes', DENT.rest, shoe('lf'), shoe('rf')); }
  for (const a of ['lh', 'rh']) for (const f of ['lf', 'rf']) if (mine(a, f)) put(OWN[a][f], DENT.armLeg, arm[a], [thigh(f, 0.3), low[f][0]]);
  return out;
}
const OWN = Object.fromEntries(LIMBS.map((n) => [n, n[1] === 'h' ? { head: `own ${n} head`, torso: `own ${n} torso`, lf: `own ${n} lf`, rf: `own ${n} rf` } : { head: `own ${n} head`, thigh: `own ${n} thigh torso`, torso: `own ${n} shin torso` }]));


// Direction of a FREE ARM: straight down like a pendulum, unless the own body is there; then it lies against it: the direction nearest to straight down (straight arm) that
// goes through nothing (the same radii and dents as selfLimits). From the shoulder every ball of the body hides a round patch of directions (axis, cosine of its half angle); the
// legs count as rows of balls. The nearest direction outside all patches is: down itself, its projection on the edge of one patch, or a corner where two edges cross
// (as nearestInDiscs). No free place at all: straight down, and selfLimits says what is wrong.
const ROW = 0.03, FIT = 0.003; // m: distance between the balls of a leg · extra room, for what the legs bulge between two balls (≤ 1.6 mm)
export function hangDirection(P, n, [l1, l2]) {
  const O = P.sh[n], down = [0, -1, 0], U = CORE.upperArm, F = CORE.forearm, caps = [];
  // smallest cosine that is still free: ball (centre at distance d, radius r less the dent) against the arm between s0 and s1 (m from the shoulder, radius a → b)
  const edge = (d, r, s0, s1, a, b) => { const q = (b - a) / (s1 - s0), p = r + a - q * s0, k = d * d - p * p, s = k > 0 ? Math.min(s1, Math.max(s0, Math.sqrt(k / (1 - q * q)))) : s0; return (s * s + d * d - (p + q * s) ** 2) / (2 * s * d); };
  const ball = (c, r, dent, from, low) => { // the arm counts from the part `from` of the upper arm and the part `low` of the forearm on
    const w = sub(c, O), d = len(w), R = r - dent + FIT, cos = Math.min(edge(d, R, from * l1, l1, U[0] + (U[1] - U[0]) * from, U[1]), edge(d, R, l1 + low * l2, l1 + l2, F[0] + (F[1] - F[0]) * low, F[1]));
    if (cos < 1) caps.push([mul(w, 1 / d), cos]);
  };
  for (const q of P.shape) if (q.bone === 4) ball(q.c, q.r, DENT.rest, 0.4, 0); else ball(q.c, q.r, DENT.armTorso, 0.6, 0.15);
  for (const f of ['lf', 'rf']) for (const [a, b, r, s0] of [[P.hip[f], P.kn[f], CORE.thigh, 0.3], [P.kn[f], P.an[f], CORE.shin, 0]]) {
    const k = Math.ceil(len(sub(b, a)) * (1 - s0) / ROW); for (let i = 0; i <= k; i++) { const s = s0 + (1 - s0) * i / k; ball(lerp(a, b, s), r[0] + (r[1] - r[0]) * s, DENT.armLeg, 0.4, 0); }
  }
  const free = (h) => { for (const [a, c] of caps) if (h[0] * a[0] + h[1] * a[1] + h[2] * a[2] > c + 1e-9) return false; return true; };
  if (free(down)) return down;
  let best = null, most = -2; const offer = (h) => { if (-h[1] > most && free(h)) { most = -h[1]; best = h; } };
  for (const [a, c] of caps) if (c > -1) { const side = sub(down, mul(a, -a[1])), l = len(side); if (l > 1e-9) offer(add(mul(a, c), mul(side, Math.sqrt(1 - c * c) / l))); }
  for (let i = 0; i < caps.length; i++) for (let j = i + 1; j < caps.length; j++) { // h = x·a + y·b ± z·(a × b) with h·a = ca, h·b = cb, |h| = 1
    const [a, ca] = caps[i], [b, cb] = caps[j], g = dot(a, b), k = 1 - g * g; if (k < 1e-9) continue;
    const x = (ca - g * cb) / k, y = (cb - g * ca) / k, z2 = (1 - x * ca - y * cb) / k; if (z2 < 0) continue;
    const m = add(mul(a, x), mul(b, y)), w = mul(cross(a, b), Math.sqrt(z2)); offer(add(m, w)); offer(sub(m, w));
  }
  return best || down;
}

// ---- joint angles (degrees), the same definitions as anatomy.js: isbRot, hipAngles, angles(), arm(), trunk() ----
function isbRot(n, P, d, at) {
  const M = mul(P.r, -SIDES[n]);
  let ref = add(mul(P.u, dot(d, P.f)), mul(P.f, -dot(d, P.u)));
  ref = dot(ref, ref) < 1e-8 ? P.f : norm(ref);
  let r90 = cross(d, ref);
  if (dot(r90, M) < 0) r90 = mul(r90, -1);
  return atan2D(dot(at, r90), dot(at, ref));
}
function hipAngles(n, P, d, at, zeroRot) {
  const L = mul(P.r, SIDES[n]), fw = (x) => (x <= -90 ? x + 360 : x > 270 ? x - 360 : x);
  const a = { flex: fw(atan2D(dot(d, P.f), -dot(d, P.u))), abd: asinD(dot(d, L)), rot: isbRot(n, P, d, at) };
  if (Math.abs(a.abd) < 45 && a.flex > -60 && a.flex < 150) return a;
  const wrap = (x) => (x > 180 ? x - 360 : x <= -180 ? x + 360 : x);
  const b = { flex: fw(a.flex + 180), abd: (a.abd >= 0 ? 180 : -180) - a.abd, rot: wrap(a.rot + 180) }, H = LIM.hip;
  const over = (o) => excess(o.flex, -H.ext[0], H.flex[0]) + excess(o.abd, -H.add90[0], H.abd90[0]) + excess(o.rot - zeroRot, -H.er0[0], H.ir0[0]);
  return over(b) < over(a) ? b : a;
}
// P = pelvis axes; d, sd = direction of thigh, shin; at = front of the thigh; toe = ankle → ball. yaw = shin rotation + foot turn together (the
// shin rotation follows the foot; anatomy.js splits the same sum in krot and fyaw)
export function legAngles(n, P, d, sd, at, toe, zero) {
  const h = hipAngles(n, P, d, at, zero.rot), kflex = acosD(dot(d, sd)), kr = kflex * D;
  const refS = perp(add(mul(at, Math.cos(kr)), mul(d, Math.sin(kr))), sd), medS = mul(cross(sd, refS), -SIDES[n]);
  const t = norm(toe), yaw = twist(t, refS, medS) - zero.krot - zero.fyaw;
  return { flex: h.flex, abd: h.abd, rot: h.rot - zero.rot, kflex, yaw, dorsi: atan2D(Math.hypot(dot(t, refS), dot(t, medS)), dot(t, sd)) - zero.dorsi };
}
// C = chest axes; h, a = direction of upper arm, forearm; ab = front of the upper arm; fingers, thumb = directions of the hand
export function armAngles(n, C, h, a, ab, fingers, thumb, zero, rest) {
  const hb = norm(comb(C, rest));
  const o = { behind: asinD(-dot(h, C.f)), elev: acosD(-dot(h, C.u)), cross: asinD(-dot(h, C.r) * SIDES[n]) };
  o.rot = twist(ab, carry(C.f, hb, h), carry(C.u, hb, h)) - zero.rot;
  o.eflex = acosD(dot(h, a));
  const fr = o.eflex * D;
  const thumbRef = perp(add(mul(ab, Math.cos(fr)), mul(h, -Math.sin(fr))), a), palmRef = mul(cross(a, thumbRef), -SIDES[n]);
  const t0 = perp(thumb, fingers), th = norm(add(mul(t0, dot(fingers, a)), mul(fingers, -dot(t0, a))));
  const pro = twist(th, thumbRef, palmRef), p = pro * D;
  const tr = add(mul(thumbRef, Math.cos(p)), mul(palmRef, Math.sin(p))), pr = add(mul(palmRef, Math.cos(p)), mul(thumbRef, -Math.sin(p)));
  o.pro = pro - zero.pro;
  o.wflex = atan2D(dot(fingers, pr), dot(fingers, a)) - zero.wflex;
  o.wdev = atan2D(dot(fingers, tr), dot(fingers, a)) - zero.wdev;
  return o;
}
export function trunkAngles(P, C) {
  const f = carry(C.f, C.u, P.u);
  return { flex: atan2D(dot(C.u, P.f), dot(C.u, P.u)), lat: asinD(dot(C.u, P.r)), rot: atan2D(dot(f, P.r), dot(f, P.f)) };
}

// ---- the skin of trunk and hips (thickness.js HULL): spheres of which the centre moves with two bones ----
// Per body: { balls: [{ name, side, r, limb: the leg it goes along with or null, bones: [[bone, place relative to it, share]], leg: [place along the thigh, its front, knee axis] and share }], links, knee }
const HULLS = new Map();
export function hullOf(body) {
  if (!body.shape || body.torso.seg?.length !== 3 || !HULL[body.key]) return null; let H = HULLS.get(body); if (H) return H; if (HULLS.size > 20) HULLS.clear();
  const { balls, links, across, knee, thigh } = HULL[body.key], at = [[0, 0, 0]]; for (const s of body.torso.seg) at.push(add(at.at(-1), s));
  const l = norm(thigh), f = perp([0, 0, 1], l), m = mul(cross(l, f), -1); // (right, up, front is a left-handed set of axes)
  const list = [], id = new Map(); balls.forEach(([name, x, y, z, r, a, b, w, one], i) => { for (const s of x && !one ? [-1, 1] : [0]) {
    const p = [s ? s * x : x, y, z], n = s < 0 ? 'lf' : 'rf', q = { name: s ? `${name} ${s < 0 ? 'l' : 'r'}` : name, side: s, r, limb: null, bones: [], leg: null, share: 0 };
    for (const [k, t] of [[a, 1 - w], [b, w]]) if (t > 0) { if (k === 'leg') { const o = sub(p, s < 0 ? body.torso.hip.l : body.torso.hip.r); q.limb = n; q.share = t; q.leg = [dot(o, l), dot(o, f), dot(o, m)]; } else q.bones.push([k, sub(p, at[k]), t]); }
    id.set(`${i} ${s}`, list.length); list.push(q);
  } });
  const of = (i, s) => id.get(`${i} ${s}`) ?? id.get(`${i} 0`), pairs = [], once = new Set(), join = (a, b) => { const k = `${a} ${b}`; if (!once.has(k)) { once.add(k); pairs.push([a, b]); } };
  for (const [i, j] of links) for (const s of [-1, 1]) join(of(i, s), of(j, s)); for (const i of across) join(of(i, -1), of(i, 1));
  H = { balls: list, links: pairs, knee: { lf: of(knee, -1), rf: of(knee, 1) } }; HULLS.set(body, H); return H;
}
const thighAxes = (P, n) => { const l = norm(sub(P.kn[n], P.hip[n])), f = perp(P.knAnt[n], l); return [l, f, cross(l, f)]; };
// the centres for a pose; only = one leg that moved: the others stay
function hullAt(H, fixed, P, only = null) {
  const axes = {}; return H.balls.map((q, i) => {
    if (only && q.limb !== only) return P.hull[i]; let c = fixed[i]; const n = q.limb;
    if (n) { const [l, f, m] = axes[n] ||= thighAxes(P, n), h = P.hip[n], [x, y, z] = q.leg, s = q.share; c = [0, 1, 2].map((k) => c[k] + s * (h[k] + l[k] * x + f[k] * y + m[k] * z)); }
    return { side: q.side, limb: n, c, r: q.r };
  });
}

// ---- torso: axes of pelvis and chest, and every torso point relative to the hip bone ----
export function torsoOf(body, frame, v) {
  let r = frame.u, u = frame.v, f = mul(frame.n, -1); // facing the wall
  const turn = (k, a) => { r = rotate(r, k, a); u = rotate(u, k, a); f = rotate(f, k, a); };
  turn(u, v[3]); turn(f, v[4]); turn(r, v[5]);
  const pelvis = { r, u, f }, T = body.torso;
  // spine: one rotation vector (flex forward about −r, lateral about f, rotation about u), as bodyAt
  const w = add(add(mul(r, -v[6]), mul(f, v[7])), mul(u, v[8])), ang = len(w), k = ang > 1e-9 ? mul(w, 1 / ang) : null;
  const bent = (share) => (k && share ? { r: rotate(r, k, ang * share), u: rotate(u, k, ang * share), f: rotate(f, k, ang * share) } : pelvis);
  const chest = bent(1);
  const mid = (o) => [(o.r[0] + o.l[0]) / 2, (o.r[1] + o.l[1]) / 2, (o.r[2] + o.l[2]) / 2];
  const L0 = lerp(mid(T.sh), mid(T.hip), lumbarFraction(body.sex)), lumbar = comb(pelvis, L0); // fixed to the pelvis (mass.js)
  let chestPt; const bones = [[[0, 0, 0], pelvis]]; // position and axes of every bone from the hips to the chest
  if (T.seg) { chestPt = [0, 0, 0]; T.seg.forEach((s, i) => { chestPt = add(chestPt, comb(bent(i / T.seg.length), s)); bones.push([chestPt, bent((i + 1) / T.seg.length)]); }); }
  else chestPt = add(lumbar, comb(chest, sub(T.chest, L0)));
  const up = (o) => add(chestPt, comb(chest, sub(o, T.chest)));
  const head = up(T.head), shape = []; // spheres: { bone, side (-1 left, 1 right, 0 middle), c, r }; those of the head relative to the head bone, turned later
  bones.push([[0, 0, 0], { r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1] }]);
  if (body.shape && T.seg?.length === 3) for (const [i, x, y, z, rad] of body.shape) for (const s of x ? [-1, 1] : [0]) shape.push({ bone: i, side: s, c: add(bones[i][0], comb(bones[i][1], [s * x, y, z])), r: rad });
  const H = hullOf(body), hull = H && H.balls.map((q) => { let c = [0, 0, 0]; for (const [k, p, t] of q.bones) c = add(c, mul(add(bones[k][0], comb(bones[k][1], p)), t)); return { c, t: 1 - q.share }; }); // (the part that moves with the trunk)
  return { pelvis, chest, lumbar, chestPt, shape, hull, head, neck: T.neck && up(T.neck), sh: { lh: up(T.sh.l), rh: up(T.sh.r) }, hip: { lf: comb(pelvis, T.hip.l), rf: comb(pelvis, T.hip.r) } };
}

// two bones between R and Q; the joint sticks out to the side of `q`. short = how much too close together the ends are (m)
function twoBones(R, Q, [l1, l2], q) {
  const w = sub(Q, R), dist = len(w), e = mul(w, 1 / dist), lo = Math.abs(l1 - l2) + REACH_EPS;
  const d = Math.min(l1 + l2 - 1e-9, Math.max(lo, dist)), c = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), s = Math.sqrt(Math.max(0, 1 - c * c));
  const out = perp(q, e);
  // bend = across the first bone, to the side the second bone folds to (also right for a straight and for a fully folded limb)
  return { mid: add(R, add(mul(e, l1 * c), mul(out, l1 * s))), out, e, bend: sub(mul(e, s), mul(out, c)), short: Math.max(0, lo - dist) };
}

// Finger and thumb direction of a hand on its hold, as rig.js GRIP_FINGERS / gripThumb: up along the hold and slightly into the wall
const FINGERS = norm([0, 1, -0.25]);
const handDirs = (n, c) => [add(mul(c.up, FINGERS[1]), mul(c.out, FINGERS[2])), mul(c.side, -SIDES[n])];
// Ankle for foot turn psi (+ = toes outward) and heel angle phi
export function ankleOf(n, c, psi, phi, foot) {
  const s = psi * SIDES[n], cp = Math.cos(phi);
  return add(c.p, mul(add(add(mul(c.side, -Math.sin(s) * cp), mul(c.up, Math.sin(phi))), mul(c.out, Math.cos(s) * cp)), foot));
}

// Axes of a foot on hold axes c, turn psi, heel phi: t = ankle → ball, r = its right (level on the hold), sole = forward along the sole, up = square to the sole
const TILT = new Map(Object.entries(SHOE).map(([k, q]) => [k, [Math.cos(q.pitch * D), Math.sin(q.pitch * D)]]));
function footAxes(n, c, psi, phi, key) {
  const s = psi * SIDES[n], cs = Math.cos(s), sn = Math.sin(s), h = add(mul(c.side, sn), mul(c.out, -cs)), r = add(mul(c.side, cs), mul(c.out, sn));
  return soleAxes(add(mul(h, Math.cos(phi)), mul(c.up, -Math.sin(phi))), r, key);
}
function soleAxes(t, r, key) {
  const n = cross(r, t), q = TILT.get(key); if (!q) return { t, r };
  return { t, r, sole: add(mul(t, q[0]), mul(n, q[1])), up: add(mul(n, q[0]), mul(t, -q[1])) };
}
// The points of the shoe in the world; ball = where the ball of the foot is
// The distance of the shoe to a wall: those points one by one, without making a list of them
export function shoeRoom(P, n, key, shape) {
  const { sole, up, r } = P.footAx[n], b = P.toe[n], m = -SIDES[n], q = pointsOf(key); let d = Infinity;
  for (let i = 0; i < q.length; i++) { const p = q[i], x = p[0], y = p[1], z = p[2]; d = Math.min(d, shape.dist(at3.set(b[0] + sole[0] * x + r[0] * m * y + up[0] * z, b[1] + sole[1] * x + r[1] * m * y + up[1] * z, b[2] + sole[2] * x + r[2] * m * y + up[2] * z), d)); }
  return d;
}
export function shoePoints(P, n, key) {
  const { sole, up, r } = P.footAx[n], b = P.toe[n], m = -SIDES[n];
  return pointsOf(key).map(([x, y, z]) => [b[0] + sole[0] * x + r[0] * m * y + up[0] * z, b[1] + sole[1] * x + r[1] * m * y + up[1] * z, b[2] + sole[2] * x + r[2] * m * y + up[2] * z]);
}
// Which point of the sole [forward, inward] from the ball stands on the contact point: the nearest to the ball for which the shoe fits in front of the wall. The further that
// point lies towards the wall (`need`, m, square to the hold), the further the shoe is from it. For one flat wall `need` follows from the room; where another panel begins near
// the hold it is solved on the real wall (dist): 0 = the shoe just clears it.
let ARMS = new Float64Array(0); const SPOT = [0.5, 0.5, 0.5]; // (work space of standsOn)
const FITS = 1e-4, NEAR_ZERO = 1e-8; // m: the shoe stays this far from the wall (rounding)
export function standsOn(n, A, c, room, key, dist = null) {
  const { front } = shoeOf(key), points = pointsOf(key), m = -SIDES[n], a = -dot(A.sole, c.out), b = -dot(A.r, c.out) * m, u = -dot(A.up, c.out), g2 = a * a + b * b;
  let far = -Infinity, first = 0; for (let i = 0; i < points.length; i++) { const p = points[i], q = p[0] * a + p[1] * b + p[2] * u; if (q > far) { far = q; first = i; } }
  let most = -Infinity, top = null; for (const q of front) { const p = q[0] * a + q[1] * b; if (p > most) { most = p; top = q; } }
  const at = (need) => { // the points at least that far towards the wall lie beyond one straight line across the front of the sole, so the nearest is on that line
    if (need <= 0) return [0, 0]; if (need >= most) return top;
    let lo = Infinity, hi = -Infinity; // along the line x·a + y·b = need
    for (let i = 0; i < front.length; i++) {
      const [px, py] = front[i], [qx, qy] = front[(i + 1) % front.length], p = px * a + py * b, q = qx * a + qy * b; if ((p >= need) === (q >= need)) continue;
      const w = (need - p) / (q - p), s = (px + (qx - px) * w) * -b + (py + (qy - py) * w) * a; lo = Math.min(lo, s); hi = Math.max(hi, s);
    }
    const s = Math.max(lo, Math.min(hi, 0)); return [(need * a - s * b) / g2, (need * b + s * a) / g2];
  };
  let x0 = Math.max(0, Math.min(most, far - Math.max(0, room - FITS))); if (!dist) return at(x0);
  const S = A.sole, R = A.r, U = A.up, count = points.length, arms = ARMS.length >= 3 * count ? ARMS : (ARMS = new Float64Array(6 * count));
  for (let k = 0; k < count; k++) { const p = points[k === 0 ? first : k <= first ? k - 1 : k], x = p[0], y = m * p[1], z = p[2], o = 3 * k; arms[o] = S[0] * x + R[0] * y + U[0] * z; arms[o + 1] = S[1] * x + R[1] * y + U[1] * z; arms[o + 2] = S[2] * x + R[2] * y + U[2] * z; } // (the point nearest to a flat wall first: then the others are soon known to be further away)
  const lack = (need) => { // how much the shoe is short of fitting
    const [x, y] = at(need), o = sub(sub(c.p, mul(A.sole, x)), mul(A.r, m * y)); let d = Infinity; for (let k = 0; k < 3 * count; k += 3) { SPOT[0] = o[0] + arms[k]; SPOT[1] = o[1] + arms[k + 1]; SPOT[2] = o[2] + arms[k + 2]; d = Math.min(d, dist(SPOT, d)); } return FITS - d;
  };
  let f0 = lack(x0); if (Math.abs(f0) < NEAR_ZERO || (f0 < 0 && !x0) || (f0 > 0 && x0 >= most)) return at(x0);
  // a bracket: from the first guess in steps of what is missing, then the regula falsi (Illinois)
  let x1 = x0, f1 = f0; for (let i = 0; i < 40 && f1 * f0 > 0; i++) { x0 = x1; f0 = f1; x1 = Math.max(0, Math.min(most, x1 + 1.5 * f1 + Math.sign(f1) * 1e-6)); if (x1 === x0) return at(x1); f1 = lack(x1); }
  for (let i = 0; i < 60 && Math.abs(f1) >= NEAR_ZERO && Math.abs(x1 - x0) > 1e-12; i++) { const x = x1 - f1 * (x1 - x0) / (f1 - f0), f = lack(x); if (f * f1 < 0) { x0 = x1; f0 = f1; } else f0 /= 2; x1 = x; f1 = f; }
  return at(x1);
}

// Nearest point to (x, y) that lies in all discs [cx, cy, r] (r < 0: that limb is short by about −r even straight in front of its hold).
// Exact: the answer is the point itself, its projection on one disc, or a corner where two circles cross. So it does not depend on the order of the
// limbs (left/right) and moves continuously with the numbers. → [x, y, gap]; gap > 0 (m) = no common point
const IN_DISC = 1e-9;
export function nearestInDiscs(x, y, discs) {
  let short = 0; for (const q of discs) if (q[2] < 0) short -= q[2];
  if (short) return [x, y, short];
  const worst = (a, b) => { let g = 0; for (const q of discs) g = Math.max(g, Math.hypot(a - q[0], b - q[1]) - q[2]); return g; };
  if (worst(x, y) <= IN_DISC) return [x, y, 0];
  let best = null, near = Infinity, least = null, gap = Infinity;
  const offer = (a, b) => {
    const g = worst(a, b), d = Math.hypot(a - x, b - y);
    if (g <= IN_DISC) { if (d < near) { near = d; best = [a, b, 0]; } } else if (g < gap) { gap = g; least = [a, b, g]; }
  };
  for (let i = 0; i < discs.length; i++) {
    const [ax, ay, ar] = discs[i], l = Math.hypot(x - ax, y - ay);
    if (l > ar) offer(ax + (x - ax) * ar / l, ay + (y - ay) * ar / l);
    for (let j = i + 1; j < discs.length; j++) {
      const [bx, by, br] = discs[j], dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy);
      if (d < 1e-12) continue;
      const t = (d * d + ar * ar - br * br) / (2 * d), h2 = ar * ar - t * t; // corners at distance t along the line between the centres
      if (h2 >= 0) { const h = Math.sqrt(h2); for (const s of [h, -h]) offer(ax + (dx * t - dy * s) / d, ay + (dy * t + dx * s) / d); }
      else if (d > ar + br) { const m = (ar + d - br) / 2; offer(ax + dx * m / d, ay + dy * m / d); } // apart: the middle of the gap
    }
  }
  return best || least || [x, y, worst(x, y)];
}

// HEAD: the turn (no roll: axis square to "straight ahead") with the least load on the neck, moment + end of range as neckCost, while the target stays within EYES degrees of
// straight ahead of the head. 1. least load of all (Newton in two numbers: turn about the right and about the up axis of the chest) · 2. target too far aside there: the best place on
// the edge of the circle round the target (one number) · 3. never beyond the norm range of the neck: beyond that the eyes do the rest, as before.
export const EYES = 22; // degrees to each side that the eyes take by themselves: half of the customary range of 44 (SD 23.8; Stahl 1999)
const NK = { female: [21, 15, 16, 6], male: [52, 30, 36, 15] }; // ext, flex, lat, rot (Vasavada 2001), as neckCost
// The load is written out in numbers, in the axes of the chest (right, up, backward: there the chest itself is the unit frame): it is asked for some 60 times per pose.
const NECK_ENDS = [LIM.neck.flex, LIM.neck.ext, LIM.neck.lat, LIM.neck.rot].map(([a, z]) => [2 * Math.log(AT_EXTREME / AT_NORM) / Math.max(1, z - a), a]), bothEnds = (x, P, M) => Math.exp(P[0] * (x - P[1])) + Math.exp(M[0] * (-x - M[1])); // square of genericShare / AT_NORM
export function headTurn(C, h, to, M, sex) { return headAim(C, h, M, sex)(to); }
// The same in two parts: step 1 does not depend on the target, so it is done once per chest
// The search changes one number at a time and most of them (place of the hips, elbows, knees, feet) leave the chest as it was: the last answers are kept. Same input to the last
// bit → the same answer, so this changes nothing but the time.
const AIMS = []; let aimNext = 0; const AIM_KEEP = 32; // (more than one round of the 17 numbers up and down leaves in between)
function headAim(C, h, M, sex) {
  const { r, u, f } = C;
  for (const a of AIMS) { const k = a.k; if (k[0] === r[0] && k[1] === r[1] && k[2] === r[2] && k[3] === u[0] && k[4] === u[1] && k[5] === u[2] && k[6] === f[0] && k[7] === f[1] && k[8] === f[2] && k[9] === h[0] && k[10] === h[1] && k[11] === h[2] && a.M === M && a.sex === sex) return a.aim; }
  const aim = aimOf({ r: [...r], u: [...u], f: [...f] }, [...h], M, sex); AIMS[aimNext] = { k: [...r, ...u, ...f, ...h], M, sex, aim }; aimNext = (aimNext + 1) % AIM_KEEP; return aim;
}
function aimOf(C, h, M, sex) { // h = neck -> head bone, M = weight of the head (N), to = direction of the target or null -> turn about C.r, about C.u (radians)
  const [sExt, sFlex, sLat, sRot] = NK[sex === 'male' ? 'male' : 'female'], N = LIM.neck, E = EYES * D, [endF, endE, endL, endR] = NECK_ENDS;
  const h0 = dot(h, C.r), h1 = dot(h, C.u), h2 = -dot(h, C.f), g0 = M * C.r[1], g1 = M * C.u[1], g2 = -M * C.f[1]; // g = the weight, upward
  const load = (p, q) => {
    const a = Math.sqrt(p * p + q * q), x = a > 1e-12 ? p / a : 0, y = a > 1e-12 ? q / a : 1, c = Math.cos(a), s = Math.sin(a), u0 = x * y * (1 - c), u1 = c + y * y * (1 - c), u2 = x * s; // up axis of the head
    const cn = Math.cos(NECK_SHARE * a), sn = Math.sin(NECK_SHARE * a), d = (x * h0 + y * h1) * (1 - cn), m0 = h0 * cn + y * h2 * sn + x * d + u0 * HEAD_UP, m1 = h1 * cn - x * h2 * sn + y * d + u1 * HEAD_UP, m2 = h2 * cn + (x * h1 - y * h0) * sn + u2 * HEAD_UP; // neck -> centre of mass
    const nr = m1 * g2 - m2 * g1, nu = m2 * g0 - m0 * g2, nf = m1 * g0 - m0 * g1; // moment that the muscles have to give
    const f0 = -y * s, f1 = x * s, w = (u0 * -c - u2 * f0) / (1 + u1), r0 = f0 * u1 - u0 * f1 - u2 * w, r2 = -c * u1 - u2 * f1 + u0 * w; // front of the head, the bend of the neck taken off (trunkAngles)
    return (nr / (nr < 0 ? sFlex : sExt)) ** 2 + (nf / sLat) ** 2 + (nu / sRot) ** 2
      + AT_NORM * AT_NORM * (bothEnds(Math.atan2(-u2, u1) / D, endF, endE) + bothEnds(Math.asin(clamp1(u0)) / D, endL, endL) + bothEnds(Math.atan2(r0, -r2) / D, endR, endR));
  };
  const bent = (x) => (x > 0.002 ? x : 0.02); // curvature for a step of Newton; where there is none (or a hill) a careful step, still downhill
  let p = 0, q = 0, s = load(0, 0); const e = 1e-3;
  for (let i = 0; i < 40; i++) {
    const a1 = load(p + e, q), a2 = load(p - e, q), b1 = load(p, q + e), b2 = load(p, q - e), c1 = load(p + e, q + e), c2 = load(p - e, q - e), gp = (a1 - a2) / (2 * e), gq = (b1 - b2) / (2 * e);
    const A = (a1 + a2 - 2 * s) / (e * e), G = (b1 + b2 - 2 * s) / (e * e), B = (c1 + c2 - a1 - a2 - b1 - b2 + 2 * s) / (2 * e * e), mid = (A + G) / 2, dif = Math.hypot((A - G) / 2, B), th = Math.atan2(2 * B, A - G) / 2, cx = Math.cos(th), sx = Math.sin(th);
    const u1 = -(cx * gp + sx * gq) / bent(mid + dif), u2 = (sx * gp - cx * gq) / bent(mid - dif), big = Math.max(1, Math.hypot(u1, u2) / 0.5), dp = (cx * u1 - sx * u2) / big, dq = (sx * u1 + cx * u2) / big; // always downhill
    let t = 1, y = load(p + dp, q + dq); while (y > s && t > 1e-6) { t /= 2; y = load(p + t * dp, q + t * dq); } if (y > s) break; p += t * dp; q += t * dq; s = y; if (t * Math.hypot(dp, dq) < 1e-9) break;
  }
  const p0 = p, q0 = q; return (to) => {
  p = p0; q = q0;
  if (to) {
    const a = Math.sqrt(p * p + q * q), sn = a > 1e-12 ? Math.sin(a) / a : 0, f = [-q * sn, p * sn, -Math.cos(a)], aim = [dot(to, C.r), dot(to, C.u), -dot(to, C.f)]; // both in the axes of the chest
    if (Math.atan2(len(cross(f, aim)), dot(f, aim)) > E) {
      const x = perp(f, aim), z = cross(aim, x), cE = Math.cos(E), sE = Math.sin(E), turn = (o) => { // direction g on the edge of the circle → the turn that points the head there
        const co = Math.cos(o) * sE, so = Math.sin(o) * sE, ga = aim[0] * cE + x[0] * co + z[0] * so, gb = aim[1] * cE + x[1] * co + z[1] * so, gc = aim[2] * cE + x[2] * co + z[2] * so, l = Math.sqrt(ga * ga + gb * gb), b = Math.atan2(l, -gc) / Math.max(1e-12, l); return [gb * b, -ga * b];
      };
      const at = (o) => { const [i, k] = turn(o); return load(i, k); }; let o = 0; s = at(0);
      for (let i = 0; i < 40; i++) { const m = at(o + e), n = at(o - e), g = (m - n) / (2 * e), c = (m + n - 2 * s) / (e * e), H = c > 5e-4 ? c : 0.005; let d = Math.max(-0.5, Math.min(0.5, -g / H)), y = at(o + d); while (y > s && Math.abs(d) > 1e-9) { d /= 2; y = at(o + d); } if (y > s) break; o += d; s = y; if (Math.abs(d) < 1e-9) break; }
      [p, q] = turn(o);
    }
  }
  const over = Math.hypot(q / D / N.rot[0], p / D / (p > 0 ? N.ext[0] : N.flex[0])); return over > 1 ? [p / over, q / over, over] : [p, q, 1]; // (the third number only for poseSlopes.js)
  };
}
// The pose for body/mass.js: that takes the head's centre of mass along the chest's up axis, here the head can be turned
export const massPose = (P) => (P.look ? { ...P, head: add(P.head, mul(sub(P.skull.u, P.chest.u), HEAD_UP)) } : P);

// What was found last for a situation, with the exact numbers it was made of. A slope asks for the same pose with ONE number a little different: most parts are then made of
// exactly the same numbers and are taken over. Every part is a function of the numbers it is compared on and of the situation alone, so an answer never depends on what
// was asked before. A situation may therefore not be changed after its first use (make a new one), and the parts of a P are only read.
const LAST = new WeakMap();
const lastOf = (S) => { let L = LAST.get(S); if (!L) LAST.set(S, L = { torso: { v: new Array(6), T: null }, foot: {}, limb: {} }); return L; };
function torsoFor(S, L, v) {
  const q = L.torso; let same = !!q.T; for (let i = 0; i < 6; i++) if (q.v[i] !== v[3 + i]) { same = false; q.v[i] = v[3 + i]; }
  if (same) q.T.aim = null; else q.T = torsoOf(S.body, S.frame, v); // (aim: chosen again for every pose, see aimFor)
  return q.T;
}
// The search for the easiest turn of the head magnifies the rounding of h (a last digit there is 1e-8 in the angle). So what was found before is only taken over for exactly
// the same h, and then also per aim (0: S.look, 1: S.lookTo) for exactly the same direction.
function aimFor(T, h, M, sex) {
  const q = T.aimed; if (q && same3(q.h, h)) return q.aim;
  const find = headAim(T.chest, h, M, sex), seen = [null, null];
  const aim = (to, i) => { const s = seen[i]; if (s && to && same3(s.to, to)) return s.out; const out = find(to); if (to) seen[i] = { to, out }; return out; };
  T.aimed = { h, aim }; return aim;
}
function footFor(S, n, c, psi, phi) { // ankle, ball, axes, place of the sole on the contact point (c = the hold where it is now)
  const { body } = S, A = footAxes(n, c, psi, phi, body.key), out = { psi, phi, p: c.p, toe: c.p, an: ankleOf(n, c, psi, phi, body.foot), A, on: [0, 0] };
  if (c.room !== undefined && shoeOf(body.key)) { // the ball of the foot is not (always) on the contact point
    const [x, y] = standsOn(n, A, c, c.room, body.key, S.wall && ((p, enough) => S.wall.dist(at3.set(p[0], p[1], p[2]), enough))), back = sub(mul(A.r, SIDES[n] * y), mul(A.sole, x)); out.on = [x, y]; out.toe = add(out.toe, back); out.an = add(out.an, back);
  }
  return out;
}

const DOWN = [0, -1, 0];
const at3 = new THREE.Vector3();
export function stancePose(S, v, turn = null) { // turn: the head is held at this turn instead of the best one (headTrack.js)
  const { body, frame: F, limbs } = S, L = lastOf(S), T = torsoFor(S, L, v);
  const grip = {}, wr = {}, toe = {}, an = {}, footAx = {}, on = {}, reach = []; // reach: [target of wrist / ankle, shoulder / hip from the hip bone, longest length]
  // where wrist and ankle have to be, and with it a disc of allowed hip bone positions at distance d for every limb
  const discs = [];
  const disc = (end, root, [l1, l2]) => {
    reach.push([end, root, l1 + l2 - REACH_EPS]);
    const c = sub(sub(end, root), F.o), dd = v[2] - dot(c, F.n), R = l1 + l2 - REACH_EPS, q = R * R - dd * dd;
    discs.push([dot(c, F.u), dot(c, F.v), q > 0 ? Math.sqrt(q) : -Math.sqrt(-q)]);
  };
  const handAx = {}; for (const n of ['lh', 'rh']) if (limbs[n]) { const c = limbNow(S, v, n); grip[n] = c.p; wr[n] = c.wrist; if (c.lean !== undefined) handAx[n] = c; if (!limbs[n].loose) disc(wr[n], T.sh[n], body.arm[n]); }
  for (const n of ['lf', 'rf']) if (limbs[n]) {
    footOn(S, v, n, { toe, an, footAx, on }, L);
    if (!limbs[n].loose) disc(an[n], T.hip[n], body.leg[n]);
  }
  const place = (x, y) => add(add(add(F.o, mul(F.u, x)), mul(F.v, y)), mul(F.n, v[2]));
  const at = (X, held = turn) => bodyOn(S, v, T, X, { held, grip: { ...grip }, wr: { ...wr }, toe: { ...toe }, an: { ...an }, footAx: { ...footAx }, on, handAx }, L);
  const balance = (body) => (S.carry.length === 1 ? balanceOnOne : balanceOnTwo)(S, place(v[0], v[1]), body, reach);
  let two = S.carry && balance(at);
  if (!turn && two && two[2] > UNSETTLED && two[0].turn) two = betweenTurns(balance, at, two);
  if (two) { const [P, d, off] = two, q = sub(P.X, F.o); P.shift = d; P.off = off; P.xy = [dot(q, F.u), dot(q, F.v)]; return P; }
  const [x, y, gap] = nearestInDiscs(v[0], v[1], discs), P = at(place(x, y));
  P.miss += gap; P.off = 0; P.shift = Math.hypot(x - v[0], y - v[1]); P.xy = [x, y];
  return P;
}

// The head takes the turn that loads the neck least (headAim). Where two turns are equally good, the head goes to the other side, the centre of mass goes along, there the first turn is the better one again, and
// the steps to the balance never settle (0.2 to 0.5 mm were left). The answer lies in between: the turn from which the head wants to go to neither side, found by halving, with the balance solved for every turn
// that is tried. So while the body passes such a place the head goes from the one side to the other without a jump (taking one of the two sides made it flip by 66 degrees from one frame to the next).
const TURN_END = 1e-7; // rad: near enough
function betweenTurns(balance, at, two) {
  const held = (h) => { const r = balance((X) => at(X, h)); return r && r[2] <= UNSETTLED ? [r, at(r[0].X).turn] : null; }, A = two[0].turn, first = held(A); if (!first) return two; // (it is not the head that keeps it from settling)
  const d = [first[1][0] - A[0], first[1][1] - A[1]], size = Math.hypot(...d); if (size < TURN_END) return first[0];
  let lo = 0, hi = 1, best = first[0]; for (let t = 1; ; t = (lo + hi) / 2) { const h = [A[0] + d[0] * t, A[1] + d[1] * t], r = held(h); if (!r) return two; best = r[0]; const on = (r[1][0] - h[0]) * d[0] + (r[1][1] - h[1]) * d[1]; if (on >= 0) lo = t; else hi = t; if ((hi - lo) * size < TURN_END) return best; }
}

// The place of the hip bone nearest to X0 where the centre of mass lies in the vertical plane through the two carrying contacts and every limb still reaches
// its hold → [P, distance from X0 (m), what is left (m)]. One unknown t (m, square to that plane): at every t the hip bone goes to the nearest point at that
// level inside the reach of all limbs (nearestInDiscs), and t is solved until the centre of mass is in the plane.
const ON_LINE = 1e-10, UNSETTLED = 1e-8; // m: solved · from here on the pose is refused ('two contacts' in stanceCost.js)
function balanceOnTwo(S, X0, at, reach) {
  const [a, b] = S.carry.map((n) => S.limbs[n].p), h = cross(sub(b, a), DOWN);
  if (len(h) < 1e-3) return null; // straight above each other: no plane
  const s = norm(h), e2 = [0, 1, 0], e1 = cross(e2, s), body = BODY.get(S.body.key); // (s is level: e1, e2 span the plane)
  const balls = reach.map(([end, root, R]) => { const c = sub(sub(end, root), X0); return [dot(c, e1), dot(c, e2), dot(c, s), R]; });
  const pose = (t) => {
    const [x, y, gap] = nearestInDiscs(0, 0, balls.map(([p, q, z, R]) => { const w = R * R - (t - z) ** 2; return [p, q, w > 0 ? Math.sqrt(w) : -Math.sqrt(-w)]; }));
    const P = at(add(X0, add(mul(s, t), add(mul(e1, x), mul(e2, y))))); P.miss += gap;
    return { t, P, d: Math.hypot(t, x, y), g: dot(sub(segmentsOf(body, massPose(P)).com, a), s) };
  };
  // the centre of mass moves nearly as far as the body: secant, and once the root is between two values regula falsi (Illinois)
  let p = pose(0), q = null, half = 0; if (Math.abs(p.g) < ON_LINE) return [p.P, p.d, Math.abs(p.g)];
  q = pose(-p.g);
  for (let i = 0; i < 40 && Math.abs(q.g) >= ON_LINE; i++) {
    const gp = p.g / 2 ** half, step = q.g === gp ? -q.g : -q.g * (q.t - p.t) / (q.g - gp), across = p.g * q.g < 0;
    const r = pose(q.t + (across ? step : Math.max(-0.5, Math.min(0.5, step))));
    if (r.g * q.g < 0 || !across) { p = q; half = 0; } else half++;
    q = r;
  }
  return [q.P, q.d, Math.abs(q.g)];
}

// One carrying contact: the place of the hip bone near X0 where the centre of mass lies on the vertical line through that contact → [P, distance from X0 (m), what is left (m)]. Two unknowns
// (x, z, level); the height is the one nearest to X0 at which every limb reaches its hold. The centre of mass moves nearly as far as the body, so what is still missing is the next step
// (about 9 steps). The best try counts: when a loose arm falls to another side the steps may not settle, and then P.off says so and the pose is refused.
function balanceOnOne(S, X0, at, reach) {
  const p = S.limbs[S.carry[0]].p, body = BODY.get(S.body.key), roots = reach.map(([end, root, R]) => [sub(sub(end, root), X0), R]); let x = 0, z = 0, best = null;
  for (let i = 0; i < 25; i++) {
    let lo = -Infinity, hi = Infinity, gap = 0;
    for (const [c, R] of roots) { const q = R * R - (x - c[0]) ** 2 - (z - c[2]) ** 2, w = q > 0 ? Math.sqrt(q) : 0; if (q < 0) gap += Math.sqrt(-q); lo = Math.max(lo, c[1] - w); hi = Math.min(hi, c[1] + w); }
    if (lo > hi) gap += lo - hi;
    const y = lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, 0)), P = at(add(X0, [x, y, z])); P.miss += gap;
    const com = segmentsOf(body, massPose(P)).com, dx = com[0] - p[0], dz = com[2] - p[2], off = Math.hypot(dx, dz);
    if (!best || off < best[2]) best = [P, Math.hypot(x, y, z), off]; if (off < ON_LINE) break;
    x -= dx; z -= dz;
  }
  return best;
}

// A loose limb reaches no further than its own length: its end (and the tip beyond it) comes back along the line to shoulder / hip. → how much was missing (m)
function cutOff(n, root, [l1, l2], end, tip) {
  const w = sub(end[n], root), l = len(w), most = l1 + l2 - REACH_EPS; if (l <= most) return 0;
  const back = mul(w, most / l - 1); end[n] = add(end[n], back); tip[n] = add(tip[n], back);
  return l - most;
}

// The last limb solved between these two ends with this swivel, on the same torso (see LAST); tip = ball of the foot, axes = of the foot
const same3 = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
function taken(L, n, T, root, end, swivel, tip, axes) {
  const q = L.limb[n]; return q && q.T === T && q.swivel === swivel && q.axes === axes && same3(q.root, root) && same3(q.end, end) && (tip === null || same3(q.tip, tip)) ? q.out : null;
}
const keep = (L, n, T, root, end, swivel, tip, axes, out) => { L.limb[n] = { T, swivel, root, end, tip, axes, out }; };
// The same pose with only the elbow / knee swivel, foot turn or heel of ONE limb changed and the hip bone where it was: only that limb is computed again. (Only for limbs with a hold or
// a place in the air, and only when no other limb hangs against it: a free arm lies against the legs.)
export function turnLimb(S, v, P, n) {
  const { body, limbs } = S, Q = { ...P, el: { ...P.el }, kn: { ...P.kn }, an: { ...P.an }, wr: { ...P.wr }, grip: { ...P.grip }, toe: { ...P.toe }, elAxis: { ...P.elAxis }, knAxis: { ...P.knAxis }, elAnt: { ...P.elAnt }, knAnt: { ...P.knAnt }, ang: { ...P.ang } };
  if (!limbs[n]) { Q.footAx = { ...P.footAx }; freeLeg(S, v, { pelvis: P.pelvis }, Q, n); if (P.fixed) Q.hull = hullAt(hullOf(body), P.fixed, Q, n); return Q; }
  if (n[1] === 'h') { const c = limbNow(S, v, n); Q.wr[n] = c.wrist; Q.grip[n] = c.p; if (c.lean !== undefined) Q.handAx = { ...P.handAx, [n]: c }; oneArm(S, v, { chest: P.chest }, Q, n); } else { Q.footAx = { ...P.footAx }; Q.on = { ...P.on }; footOn(S, v, n, Q); oneLeg(S, v, { pelvis: P.pelvis }, Q, n); if (P.fixed) Q.hull = hullAt(hullOf(body), P.fixed, Q, n); }
  return Q;
}
// Hold (or place in the air) of a limb, with its own deviation from the fixed way, and a hand turned as far as its number says (see HAND)
export function limbNow(S, v, n) { return S.limbs[n].lean === undefined ? moved(S, v, n) : turned(moved(S, v, n), v[(S.leanAt ?? 17) + HAND_AT[n]] ?? 1); }
function turned(c, part) {
  const a = part * c.lean, cs = Math.cos(a), sn = Math.sin(a), up = sub(mul(c.up, cs), mul(c.out, sn)), out = add(mul(c.out, cs), mul(c.up, sn));
  return { ...c, up, out, part, wrist: add(sub(c.p, mul(up, GRIP_AT[0])), mul(out, GRIP_AT[1])) };
}
function moved(S, v, n) {
  const c = S.limbs[n]; if (!c.nudge) return c;
  const [k, i] = c.nudge, d = mul(add(add(mul(c.side, v[i]), mul(c.up, v[i + 1])), mul(c.out, v[i + 2])), k);
  return { ...c, p: add(c.p, d), ...(c.wrist ? { wrist: add(c.wrist, d) } : {}) };
}
// Ankle and ball of foot n if it stood on hold c, with the turn and heel of v
export function footAt(S, v, n, c) { const Q = { toe: {}, an: {}, footAx: {}, on: {} }; footOn({ body: S.body, wall: S.wall, limbs: { [n]: c } }, v, n, Q); return [Q.an[n], Q.toe[n]]; }
export const legSlots = (S, n) => S.slots?.[n] || [SWIVEL[n], FOOT_TURN[n], HEEL[n]];

// ---- a leg without a hold ----
// { d: thigh, at: its front, bend (radians), t: ankle → ball and r: right of the foot, both in the axes of the shin [shin, its front, r of the thigh] }
function hangingLeg(S, v, pelvis, n) {
  const [i, j, k] = legSlots(S, n), up = mul(pelvis.u, -1), c = dot(up, DOWN), x = cross(up, DOWN), s = len(x);
  const f = s < 1e-9 ? (c > 0 ? pelvis.f : mul(pelvis.f, -1)) : rotate(pelvis.f, mul(x, 1 / s), Math.atan2(s, c)), r = cross(f, mul(DOWN, -1)); // (r = right)
  let d = rotate(DOWN, f, -v[k] * SIDES[n]); const side = rotate(r, f, -v[k] * SIDES[n]);
  d = rotate(d, side, v[i]); return { d, at: rotate(f, side, v[i]), bend: v[j], t: [-FREE_FOOT[1], FREE_FOOT[2], 0], r: [0, 0, 1] };
}
const inAxes = (A, q) => add(add(mul(A[0], q[0]), mul(A[1], q[1])), mul(A[2], q[2])), ofAxes = (A, q) => A.map((a) => dot(a, q));
// thigh, knee and foot from such a description
function setLeg(S, T, P, n, { d, at, bend, t, r }) {
  const { body } = S, [l1, l2] = body.leg[n], right = cross(at, mul(d, -1)), c = Math.cos(bend), s = Math.sin(bend), sd = sub(mul(d, c), mul(at, s)), A = [sd, add(mul(at, c), mul(d, s)), right];
  const foot = inAxes(A, t); P.kn[n] = add(P.hip[n], mul(d, l1)); P.an[n] = add(P.kn[n], mul(sd, l2)); P.toe[n] = add(P.an[n], mul(foot, body.foot));
  P.knAxis[n] = mul(right, -1); P.knAnt[n] = at; P.footAx[n] = soleAxes(foot, inAxes(A, r), body.key); P.bend = { ...P.bend, [n]: bend };
  P.ang[n] = legAngles(n, T.pelvis, d, sd, at, foot, body.zero[n]); P.ang[n].inv = asinD(dot(P.footAx[n].r, sd)) * SIDES[n];
}
const freeLeg = (S, v, T, P, n) => setLeg(S, T, P, n, hangingLeg(S, v, T.pelvis, n));
// The axes A turned the part w of the way to the axes B
function between(A, B, w) {
  let tr = 0, k = [0, 0, 0]; for (let i = 0; i < 3; i++) { tr += dot(A[i], B[i]); k = add(k, cross(A[i], B[i])); }
  const s = len(k) / 2, a = Math.atan2(s, (tr - 1) / 2); if (s < 1e-9) return w < 0.5 ? A : B; const e = mul(k, 0.5 / s); return A.map((q) => rotate(q, e, a * w));
}
// A leg between its hold (P has it there, w = 0) and hanging free (w = 1)
function blendLeg(S, v, T, P, n, w) {
  const d = norm(sub(P.kn[n], P.hip[n])), sd = norm(sub(P.an[n], P.kn[n])), at = P.knAnt[n], bend = P.ang[n].kflex * D, F = hangingLeg(S, v, T.pelvis, n), c = Math.cos(bend), s = Math.sin(bend);
  const axes = (d, at) => [d, at, cross(at, mul(d, -1))], foot = (t, r) => [t, r, cross(t, r)], shin = [sd, add(mul(at, c), mul(d, s)), cross(at, mul(d, -1))], { t, r } = P.footAx[n];
  const [d1, at1] = between(axes(d, at), axes(F.d, F.at), w), [t1, r1] = between(foot(ofAxes(shin, t), ofAxes(shin, r)), foot(F.t, F.r), w);
  setLeg(S, T, P, n, { d: d1, at: at1, bend: bend + (F.bend - bend) * w, t: t1, r: r1 });
}
// Foot n on its hold: ball, ankle, axes and the point of the sole that is on the contact point, into Q. L (see LAST, optional): the foot found last is taken over if nothing changed
function footOn(S, v, n, { toe, an, footAx, on }, L = null) {
  const c = limbNow(S, v, n), psi = v[FOOT_TURN[n]], phi = v[HEEL[n]]; let q = L && L.foot[n];
  if (!(q && q.psi === psi && q.phi === phi && same3(q.p, c.p))) { q = footFor(S, n, c, psi, phi); if (L) L.foot[n] = q; }
  toe[n] = q.toe; an[n] = q.an; footAx[n] = q.A; on[n] = q.on;
}
function oneArm(S, v, T, P, n, L = null) {
  const { body, frame: F, limbs } = S, [l1, l2] = body.arm[n];
  if (limbs[n].loose) P.lag = cutOff(n, P.sh[n], body.arm[n], P.wr, P.grip);
  const H = P.handAx?.[n] || limbs[n], tip = P.handAx?.[n] ? P.grip[n] : null; // (the hand as it is turned now)
  const known = L && taken(L, n, T, P.sh[n], P.wr[n], v[SWIVEL[n]], tip, null); if (known) { P.miss += known.short; P.el[n] = known.mid; P.elAxis[n] = known.axis; P.elAnt[n] = known.ant; P.ang[n] = known.ang; return; }
  const e = norm(sub(P.wr[n], P.sh[n])), k = twoBones(P.sh[n], P.wr[n], [l1, l2], rotate(mul(F.v, -1), e, v[SWIVEL[n]] * SIDES[n]));
  P.miss += k.short; P.el[n] = k.mid; P.elAxis[n] = norm(cross(k.out, k.e));
  const h = norm(sub(P.el[n], P.sh[n])), a = norm(sub(P.wr[n], P.el[n]));
  P.elAnt[n] = k.bend; // the forearm bends towards the front of the upper arm
  P.ang[n] = armAngles(n, T.chest, h, a, P.elAnt[n], ...handDirs(n, H), body.zero[n], body.rest[n]);
  if (limbs[n].loose) Object.assign(P.ang[n], { pro: 0, wflex: 0, wdev: 0 }); // (the hand turns freely: the middle of the range: no limit, and practically no cost)
  if (L) keep(L, n, T, P.sh[n], P.wr[n], v[SWIVEL[n]], tip, null, { short: k.short, mid: k.mid, axis: P.elAxis[n], ant: P.elAnt[n], ang: P.ang[n] });
}
function oneLeg(S, v, T, P, n, L = null) {
  if (S.limbs[n].loose) P.lag = cutOff(n, P.hip[n], S.body.leg[n], P.an, P.toe);
  const known = L && taken(L, n, T, P.hip[n], P.an[n], v[SWIVEL[n]], P.toe[n], P.footAx[n]);
  if (known) { P.miss += known.short; P.kn[n] = known.mid; P.knAxis[n] = known.axis; P.knAnt[n] = known.ant; P.ang[n] = known.ang; } else heldLeg(S, v, T, P, n, L);
  if (S.limbs[n].free > 0) blendLeg(S, v, T, P, n, S.limbs[n].free); // (makes new angles and axes: what is kept stays as it was)
}
function heldLeg(S, v, T, P, n, L) {
  const { body, frame: F } = S, [l1, l2] = body.leg[n];
  const e = norm(sub(P.an[n], P.hip[n])), k = twoBones(P.hip[n], P.an[n], [l1, l2], rotate(F.n, e, -v[SWIVEL[n]] * SIDES[n]));
  P.miss += k.short; P.kn[n] = k.mid; P.knAxis[n] = norm(cross(k.out, k.e));
  const d = norm(sub(P.kn[n], P.hip[n])), sd = norm(sub(P.an[n], P.kn[n]));
  P.knAnt[n] = mul(k.bend, -1); // the shin bends backward
  P.ang[n] = legAngles(n, T.pelvis, d, sd, P.knAnt[n], sub(P.toe[n], P.an[n]), body.zero[n]);
  P.ang[n].inv = asinD(dot(P.footAx[n].r, sd)) * SIDES[n]; // tilt of the foot against the shin: + = sole turned inward (inversion)
  if (L) keep(L, n, T, P.hip[n], P.an[n], v[SWIVEL[n]], P.toe[n], P.footAx[n], { short: k.short, mid: k.mid, axis: P.knAxis[n], ant: P.knAnt[n], ang: P.ang[n] });
}

// the whole body with the hip bone at X; ends = where hands and feet are
function bodyOn(S, v, T, X, ends, L) {
  const { body, frame: F, limbs } = S;
  const P = { v, miss: 0, look: null, pelvis: T.pelvis, chest: T.chest, skull: T.chest, sh: {}, el: {}, hip: {}, kn: {}, elAxis: {}, knAxis: {}, elAnt: {}, knAnt: {}, ang: {}, ...ends };
  P.X = X; P.lumbar = add(X, T.lumbar); P.chestPt = add(X, T.chestPt); P.head = add(X, T.head);
  if (T.neck) {
    P.neck = add(X, T.neck);
    const b = BODY.get(body.key), M = b.mass * 9.81 * (b.sex === 'male' ? 0.0694 : 0.0668), h = sub(P.head, P.neck), aim = T.aim ||= aimFor(T, h, M, b.sex), one = (x, i) => aim(x ? norm(sub(x, P.head)) : null, i); // (share of the head: de Leva)
    P.aim = { h, find: aim, head: P.head }; // (for poseSlopes.js: the same question gets the same answer at once)
    let [p, q] = P.held || one(S.look, 0); if (S.lookTo && !P.held) { const z = one(S.lookTo[0], 1), t = S.lookTo[1]; p += (z[0] - p) * t; q += (z[1] - q) * t; } // (on its way from one aim to the other)
    P.turn = [p, q];
    const l = Math.hypot(p, q); P.look = l < 1e-9 ? null : { k: mul(add(mul(T.chest.r, p), mul(T.chest.u, q)), 1 / l), a: l };
    if (P.look) { const { k, a } = P.look, C = T.chest; P.head = add(P.neck, rotate(sub(P.head, P.neck), k, NECK_SHARE * a)); P.skull = { r: rotate(C.r, k, a), u: rotate(C.u, k, a), f: rotate(C.f, k, a) }; }
    P.ang.neck = trunkAngles(T.chest, P.skull);
  }
  P.shape = T.shape.map((q) => ({ ...q, c: q.bone === 4 ? add(P.head, comb(P.skull, q.c)) : add(X, q.c) }));
  for (const n of ['lh', 'rh']) P.sh[n] = add(X, T.sh[n]);
  for (const n of ['lf', 'rf']) P.hip[n] = add(X, T.hip[n]);
  P.supr = lerp(P.sh.lh, P.sh.rh, 0.5); const H = T.hull && hullOf(body); if (H) P.fixed = T.hull.map((q) => add(mul(X, q.t), q.c));

  for (const n of ['lh', 'rh']) {
    if (!limbs[n]) continue; // (free arm: below, when the legs are known)
    oneArm(S, v, T, P, n, L);
  }
  for (const n of ['lf', 'rf']) {
    if (!limbs[n]) { P.footAx = { ...P.footAx }; freeLeg(S, v, T, P, n); continue; }
    oneLeg(S, v, T, P, n, L);
  }
  P.hull = H ? hullAt(H, P.fixed, P) : [];
  for (const n of ['lh', 'rh']) if (!limbs[n]) { // free arm: hangs down beside the body
    const [l1, l2] = body.arm[n], h = hangDirection(P, n, body.arm[n]);
    P.el[n] = add(P.sh[n], mul(h, l1)); P.wr[n] = add(P.el[n], mul(h, l2)); P.grip[n] = add(P.wr[n], mul(h, FREE_HAND));
    P.elAxis[n] = norm(cross(h, T.chest.f)); P.elAnt[n] = perp(T.chest.f, h);
  }
  P.ang.spine = trunkAngles(T.pelvis, T.chest);
  return P;
}
