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
// SHOE IN THE AIR (limbs.lf.sole = { on: [hold, hold], way: 0..1 }, movePath.js limbAt). In the air the sole stands on nothing. That rule used there as well made the foot slide up to 5 cm over its own sole in a
//   few frames when it passed close to a volume: the point runs along the edge of the sole (vol-1, the ankle 1.6 m/s faster in one frame). So there the place on the sole goes evenly from that on the hold it
//   comes from to that on the hold it goes to, both for the turn and the heel of now: it leaves and arrives as it stands. Staying out of the wall on the way is left to the limits and the path.
//   (Tried: over the ball of the foot halfway. The shoe then comes nearer to the wall than the arc of the way lifts it, so the path has to swing out further.)
//
// HAND. On a cut-in hold of an overhang (limbs.lh.lean, situation.js) the hand turns about the edge its fingers hang over: one more number per hand, 0 = flat along the wall … 1 = straight up (the hand
//   turned by the whole lean). Where: S.leanAt (left, right behind it), by default right after the 17; without such a hold there are no such numbers. The wrist goes along, so the number decides
//   how far she reaches, how the arm is loaded and how far the wrist bends (its end of range costs, armAngles). No rule for what it should be: climbers on a cut-in edge of a wall that leans over 20° keep
//   the wrist nearly straight, 10 ± 9° (left) and 4 ± 8° (right) bent back (Fischer 2024, doi 10.3390/bioengineering11040370, table 5, open hand), so the hand follows the forearm.
//
// The torso is the one of stance.js bodyAt (bend divided over the spine bones), the limbs those of anatomy.js solveArm / solveLeg, the angles those
// of anatomy.js angles(); here without three.js. tools/stanceCostTest.js checks that all of them give the same numbers. body.torso.seg = null = one
// hinge at the lumbar joint: the research prototype, kept only for the comparison with it.
import * as Same from './sameMath.js';
import { add, sub, mul, dot, HEAD_UP } from './body/mass.js';
import { wall } from './wallShape.js';
import { K } from './kernel.js';
import { useProblem, usePose, useNumbers, useSpot, takePose, takeTorso, takeFoot, limbAngles } from './kernelData.js';
import { forBodyOf, pointsOf } from './bodyPlan.js';

const D = Math.PI / 180, LIMBS = ['lh', 'rh', 'lf', 'rf'];
export const PARAMS = ['x', 'y', 'd', 'yaw', 'roll', 'pitch', 'flex', 'lat', 'rot', 'elL', 'elR', 'knL', 'knR', 'footL', 'footR', 'heelL', 'heelR'];
export const SIDES = { lh: -1, rh: 1, lf: -1, rf: 1 };
export const REACH_EPS = 1e-6; // m: a limb is never solved longer than its bones minus this
export const NECK_SHARE = 0.4; // part of the turn of the head that the neck bone takes, the rest is in the head bone (as lookAt in rigClimber.js) [assumption]
export const GRIP_AT = [0.075, 0.04]; // m: contact point above the wrist, and back towards the wall, in the axes of the hand (GRIP.hand in holds.js)
export const HAND_AT = { lh: 0, rh: 1 }; // place of the number of each hand from S.leanAt on
const SWIVEL = { lf: 11, rf: 12 }, FOOT_TURN = { lf: 13, rf: 14 }, HEEL = { lf: 15, rf: 16 };

// ---- small helpers ----
export const rotate = (v, k, a) => { // v about the unit axis k (Rodrigues)
  const c = Same.cos(a), s = Same.sin(a), d = dot(k, v) * (1 - c);
  return [v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * d, v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * d,
    v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * d];
};
// Body against itself (selfLimits). CORE: radius (m) of the flesh at the start and the end of a limb, measured: a quarter of the real skin lies nearer to the bone than this
// (THICK in bodies.js is too wide here, it has the clothing in it). Foot: [assumption].
export const CORE = { thigh: [0.105, 0.080], shin: [0.055, 0.042], upperArm: [0.061, 0.043], forearm: [0.052, 0.030], foot: [0.05, 0.04] };
// THIGHS ACROSS EACH OTHER. Two thighs that both go inward meet close to the hip, at a quarter of their length [measured: 9 stances]. Held against each other from the middle on alone, they went through each other there: 9 to 12 cm deep
// on the drawn skin, and no body can do that. So the upper part [from, to] counts as well, thinner by `less` (m): beside each other they touch with their inner side, 7.7-8.3 cm from the bone line, while CORE has 9.5-9.9 there (front 10.7,
// back 9.2, outer side 10.8 [measured on the drawn trousers, 46 stances]). How much thinner is chosen on 260 drawn poses [measured]: of 22 stances that are refused, 21 are 5.6-11.8 cm deep on the skin; none that is let through is over 7.8.
// One leg across the other stays possible. DENT.thighs stays what it was.
export const THIGH_TOP = { from: 0.2, to: 0.5, less: 0.01 };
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
// Which parts are held against each other (kernel/limits.ts selfLimits): parts that meet in a joint are left out near it: the limbs start some way along (upper arm 40 %, 60 % for the torso: below the armpit;
// forearm 15 % for the torso; thigh 30–60 %) and the thighs are not held against the hips. Without a measured shape of torso and head only the limbs.

// ---- how the pose is found (kernel/pose.ts) ----
// Direction of a FREE ARM: straight down like a pendulum, unless the own body is there; then it lies against it: the direction nearest to straight down (straight arm) that
// goes through nothing (the same radii and dents as selfLimits). From the shoulder every ball of the body hides a round patch of directions (axis, cosine of its half angle); the
// legs count as rows of balls. The nearest direction outside all patches is: down itself, its projection on the edge of one patch, or a corner where two edges cross
// (as with the discs below). No free place at all: straight down, and the limits say what is wrong.
// Which point of the sole [forward, inward] from the ball stands on the contact point: the nearest to the ball for which the shoe fits in front of the wall. The further that
// point lies towards the wall (`need`, m, square to the hold), the further the shoe is from it. For one flat wall `need` follows from the room; where another panel begins near
// the hold it is solved on the real wall (dist): 0 = the shoe just clears it.
//
// Nearest point to (x, y) that lies in all discs [cx, cy, r] (r < 0: that limb is short by about −r even straight in front of its hold).
// Exact: the answer is the point itself, its projection on one disc, or a corner where two circles cross. So it does not depend on the order of the
// limbs (left/right) and moves continuously with the numbers. → [x, y, gap]; gap > 0 (m) = no common point
//
// HEAD: the turn (no roll: axis square to "straight ahead") with the least load on the neck, moment + end of range as neckCost, while the target stays within EYES degrees of
// straight ahead of the head. 1. least load of all (Newton in two numbers: turn about the right and about the up axis of the chest) · 2. target too far aside there: the best place on
// the edge of the circle round the target (one number) · 3. never beyond the norm range of the neck: beyond that the eyes do the rest, as before.
export const EYES = 22; // degrees to each side that the eyes take by themselves: half of the customary range of 44 (SD 23.8; Stahl 1999)
//
// The head takes the turn that loads the neck least (headAim). Where two turns are equally good, the head goes to the other side, the centre of mass goes along, there the first turn is the better one again, and
// the steps to the balance never settle (0.2 to 0.5 mm were left). The answer lies in between: the turn from which the head wants to go to neither side, found by halving, with the balance solved for every turn
// that is tried. So while the body passes such a place the head goes from the one side to the other without a jump (taking one of the two sides made it flip by 66 degrees from one frame to the next).
//
// The place of the hip bone nearest to X0 where the centre of mass lies in the vertical plane through the two carrying contacts and every limb still reaches
// its hold → [P, distance from X0 (m), what is left (m)]. One unknown t (m, square to that plane): at every t the hip bone goes to the nearest point at that
// level inside the reach of all limbs (nearestInDiscs), and t is solved until the centre of mass is in the plane.
//
// One carrying contact: the place of the hip bone near X0 where the centre of mass lies on the vertical line through that contact → [P, distance from X0 (m), what is left (m)]. Two unknowns
// (x, z, level); the height is the one nearest to X0 at which every limb reaches its hold. The centre of mass moves nearly as far as the body, so what is still missing is the next step
// (about 9 steps). The best try counts: when a loose arm falls to another side the steps may not settle, and then P.off says so and the pose is refused.

// ---- the door to the kernel ----
// The pose for body/mass.js: that takes the head's centre of mass along the chest's up axis, here the head can be turned
export const massPose = (P) => (P.look ? { ...P, head: add(P.head, mul(sub(P.skull.u, P.chest.u), HEAD_UP)) } : P);

// What the kernel has to know of a situation, once per situation: it may not be changed after its first use (make a new one). makeProblem (stanceCost.js) gives its own, a situation by itself gets one here
const CTX = new WeakMap(); export const setContext = (S, ctx) => CTX.set(S, ctx);
function contextOf(S) { let q = CTX.get(S); if (!q) CTX.set(S, q = { S, shape: S.wall || wall.shape, role: 'rest', scale: [], leanAt: -1, neck: true, hooked: [], forBody: forBodyOf(S.body) }); return q; }
// turn: the head is held at this turn instead of the best one (headTrack.js)
export function stancePose(S, v, turn = null) { const ctx = contextOf(S); useProblem(ctx); useNumbers(v, turn); K.pose(turn ? 1 : 0); return takePose(ctx, v); }
// Only the hip bone X, the shoulders (lh, rh) and the hip joints (lf, rf) of the pose of a situation without holds: the same points as stancePose, without head, arms and legs
export function torsoPoints(S, v) { useProblem(contextOf(S)); useNumbers(v); K.torsoOnly(); return takeTorso(); }
// The same pose with only the elbow / knee swivel, foot turn or heel of ONE limb changed and the hip bone where it was: only that limb is computed again. (Only for limbs with a hold or
// a place in the air, and only when no other limb hangs against it: a free arm lies against the legs.)
export function turnLimb(S, v, P, n) { const ctx = contextOf(S); useProblem(ctx); usePose(P); useNumbers(v); K.turnLimb(LIMBS.indexOf(n)); useNumbers(P.v); return takePose(ctx, P.v); }
// Ankle and ball of foot n if it stood on hold c, with the turn and heel of v
export function footAt(S, v, n, c) { useProblem(contextOf(S)); useNumbers(v); useSpot(c); K.footSpot(LIMBS.indexOf(n)); return takeFoot(n); }
export const legSlots = (S, n) => S.slots?.[n] || [SWIVEL[n], FOOT_TURN[n], HEEL[n]];
export function shoePoints(P, n, key) {
  const { sole, up, r } = P.footAx[n], b = P.toe[n], m = -SIDES[n];
  return pointsOf(key).map(([x, y, z]) => [b[0] + sole[0] * x + r[0] * m * y + up[0] * z, b[1] + sole[1] * x + r[1] * m * y + up[1] * z, b[2] + sole[2] * x + r[2] * m * y + up[2] * z]);
}
// Joint angles of a limb from its directions, as in the pose (only the tests ask for them by themselves; definitions: kernel/pose.ts). P = pelvis axes; d, sd = direction of thigh, shin; at = front of the thigh; hip and knee only. In a pose: yaw = shin
// rotation + foot turn together (the shin rotation follows the foot; anatomy.js splits the same sum in krot and fyaw) · C = chest axes; h, a = direction of upper arm, forearm; ab = front of the upper arm; fingers, thumb = directions of the hand
export const legAngles = (n, P, d, sd, at, zero) => limbAngles(n, P, [d, sd, at], [zero.rot, zero.krot, zero.fyaw, zero.dorsi]);
export const armAngles = (n, C, h, a, ab, fingers, thumb, zero, rest) => limbAngles(n, C, [h, a, ab, fingers, thumb], [zero.rot, zero.pro, zero.wflex, zero.wdev], rest);
