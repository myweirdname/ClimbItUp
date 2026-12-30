// Step 1, part 3: what makes a stance possible (hard limits) and what it costs (physics). Used by the new body (?body=new).
//
//   makeProblem(situation, role, { passive, scale, fmax }) → the `problem` that stanceSearch.js searches
//     situation  see stancePose.js · role 'rest' | 'R' | 'G' · passive 'balance' (default) | 'measured' | 'penalty'
//     scale      { legs, assumed } factors on the passive moments (Silder / [assumption]), fmax = factor on the hand capacity: sensitivity tests
//     neck       false = the neck costs nothing (only to measure what it does)
//
// HARD LIMITS (limits: Map(name → excess), ≤ 0 = fine; metres, or degrees / 100, so that 1 cm weighs as much as 1°):
//   miss: every limb reaches its hold · body not through the wall, not through a hold · joints within "extreme" (LIM in anatomy.js, coupled) ·
//   all joints together ask no more than one flexible person has (LITHE in anatomy.js) · toes not to the back of the pelvis (TOES_OUT in anatomy.js) · upper arm not behind the back (behindOver in anatomy.js) ·
//   heel ≤ 45° · shoe not in the wall or the crash pad (its own hold it may touch) · body not through itself ('own …', selfLimits) · only two contacts carry, or one: 'two contacts' (centre of mass above their line / straight above or below the one, solved in stancePose.js; one name for both, moveRules.js reads it). And equilibrium inside the friction cones and the hand capacity (not a number: ok / not ok).
// ROLES, one cost: 'rest' = all contacts carry (a limb marked `loose` is in the air and is no contact). Letting go and grabbing are two stances with the same
//   carrying contacts (Bretl 2006), and the body may move between them:
//   'R' (release) = the limb of the next move (situation.next.n) is still on its hold but carries nothing. The situation is the one BEFORE the move.
//   'G' (grab)    = that limb is just on its new hold and carries nothing yet. The situation is the one AFTER the move (limbs[next.n] = the new hold).
//   In both the head looks at the new hold (next.at). In the result `ok` = limits kept and in equilibrium (what the search needs); `can` = also within the strength of
//   every joint: rules that ask "is this possible" read `can`, never `ok`.
//
// COST = Σ over the joint axes of statics.js (muscle moment / maximum)²  +  Σ over the carrying hands (|f| / fref)²  +  end of range
//        +  neck  +  a tiny term for the slide of the hip bone (SHIFT; it only makes the 17 numbers unique)
//   maximum = strength.js, for the legs, the elbow and a hollow back × the curve over the joint angle (strengthCurves.js). f = contact forces that make this sum smallest.
// NECK: Σ (moment of the weight of the head about the neck joint / strength)² on the three axes of the chest, + end of range. The same in every variant. The head
//   looks at the next hold (R, G) or at the middle of the carrying hands ('rest') [assumption], as far as the neck goes (stancePose.js): no free numbers.
// PASSIVE MOMENTS (tendons, ligaments, stretched muscles; passive.js), m_i on axis i. The variants differ ONLY in these axes: hip flexion /
//   abduction / rotation, knee flexion, ankle, shoulder rotation, trunk flexion / lateral.
//   'balance': they carry. muscle moment = needed moment − m_i; m_i has no cost of its own.
//   'penalty': they do not carry (decision 24). muscle moment = the whole needed moment; m_i costs (m_i / maximum muscle moment against it)², with
//              the maximum WITHOUT the angle curve (as in question A of the research).
//   'measured': only what was measured carries: legs in the sagittal plane (Silder) and trunk (McGill), up to the last angle that was measured. The part of those curves
//              beyond it is extrapolated and costs as in 'penalty', and so do the [assumption] curves (hip sideways / rotation, end of plantar flexion, shoulder rotation).
//              An assumption can then never make a pose cheaper. Beyond the measured range of a hollow back the general curve is used (passive.js).
//   So m_i is counted exactly once: in the equilibrium or in the cost, never in both (that would be the research's rejected 'both').
// END OF RANGE of the angles that passive.js does not give as a moment on a statics axis: forearm, wrist, foot turn, trunk rotation, arm behind /
//   across the body, elbow flexion, tilt of the foot: Σ share², share = 0.1 at the norm limit, 0.4 at the extreme limit [assumption]; elbow flexion: 1 at 149°, as far as women close it themselves (strengthCurves.js). The same in both variants. The needed
//   moment about those axes (trunk rotation, shoulder, elbow) is carried by muscle in both variants.
//
// NO EQUILIBRIUM: graded, never flat (a flat penalty made the search get lost): friction cones widened step by step, 400 / 500 / 600 / 700, else
//   1000. Broken limits: 10⁴ · (1 + Σ excess).
import * as Same from './sameMath.js';
import * as THREE from './three.js';
import { LIM, FOOT_TILT, jointsFor } from './anatomy.js';
import { wall, withFloor } from './wallShape.js';
import { stancePose, massPose, turnLimb, setContext, legSlots, HAND_AT, REACH_EPS, CORE, THIGH_TOP, DENT, DUO, EYES, NECK_SHARE } from './stancePose.js';
import { solveForces, forceSystem, solveBase, solveNear } from './body/fastStatics.js';
import { passiveMoments, genericShare } from './body/passive.js';
import { strengthFor, FMAX_BW, GRIP_BW, MU, G } from './body/strength.js';
import { add, sub, mul, dot, len, norm, segmentsOf } from './body/mass.js';
import { heldAngles, steadyJoints, signedReach } from './pathLimits.js';
import { geometryOf, shortAnswer, fullAnswer, squares, ELASTIC, CURVES, TENDONS, WEAK } from './body/flatStatics.js';
import { slopesOf, known as canSlope, addAlong } from './poseSlopes.js';
import { constants, useProblem, usePose, useContacts, useWay, wayOf, useNeck, limitList } from './kernelData.js';
import { shoeOf, forBodyOf } from './bodyPlan.js';
import { K, LAYOUT as L, view, at } from './kernel.js';

export { strengthFor };
export const COST_VERSION = 'step1-6.4'; // raise it when the cost of a given stance changes (stored with every saved stance)
const D = Math.PI / 180, LIMBS = ['lh', 'rh', 'lf', 'rf'];

// ---- choices (all metres unless said otherwise; the same as the research prototype) ----
const SKIN = 0.01; // knee, elbow (and hip bone, chest, head of a body without a measured shape): thickness + 1 cm from the wall [assumption; TOUCH in wallShape.js is 1 cm the other way]
const FREE_FOOT_R = [0.053, 0.04]; // m: ankle, ball of the foot with the shoe, for a free foot against the holds (as FOOT_R in movePath.js) [assumption]
const HOLD_HIT = 0.015; // a body part may touch a hold this deep (clear.js)
// SOLE_LOW: how far the sole of a standing foot slopes down from the toes to the heel, seen from the hold (hard, on every wall). The front of the shoe lies on the hold; when the heel drops the toes stay there
// and bend down against the rest of the foot. The joint of the toes bends down 23 to 45° (overviews of the big toe, only the summaries were read): 45 = what nobody passes. A rounded hold or a soft shoe is not
// counted [assumption]. Without this limit (it was 127°, free) a leg stood upside down on its hold: knee under the foot, toes straight up. On a roof the hold looks down into the wall, there a knee under the foot is ordinary.
export const SOLE_LOW = 45, TOE_BEND = 23; // degrees (TOE_BEND: how far toes that carry are bent, below)
export const HEEL_MAX = 45; // degrees [assumption]: with one contact point and no toes, standing on tiptoe would be free
const NEAR = 0.1, NEAR_HOLD = 0.3; // beyond these distances the clearance along a segment / to a hold is not reported exactly / at all
const FMAX_TYPE = { jug: 'jug', top: 'jug', edge: 'ledge', crimp: 'crimp', sloper: 'sloper' }; // (as forceView.js) [assumption]
export const INCUT = { jug: 1, top: 1 }; // these are cut in as far as the wall leans over (their top stays level); the others run along the wall [assumption]
// Friction a foot may use: climbing rubber slides at 0.76–1.14 and holds still at 0.97–1.21 (Elkington 2024, table 6). The lowest sliding value: a foot that slips a little
// holds again there. That climbers keep this margin is an [assumption]; without it a foot at the very edge of slipping cost nothing. (MU.foot in strength.js = 1.0.)
export const FOOT_GRIP = 0.76;
export { FOOT_TILT }; // (the ends of every joint of a body: anatomy.js)
// A hollow back turns less far: 23.8 % (SD 7.8) less in full extension than upright (10 men, pushed; Drake & Callaghan 2008). In between a straight line, full extension = the extreme limit
// of anatomy.js [assumption]. A round back turned 13.8 % further there; that is not used, because it would widen a limit (the furthest turn of 16 people was 41°, McKinnon 2017; the limit is 40°).
const HOLLOW_TWIST = 0.238;
export const twistEnd = (flex, lim = LIM) => lim.spine.rot[1] * (1 - HOLLOW_TWIST * Math.min(1, Math.max(0, -flex) / lim.spine.ext[1]));
const SHIFT = 1e-4, SHIFT_UNIT = 0.06; // cost of 6 cm slide
// Hand of a free arm: wrist → tip of the middle finger, straight, as a share of the forearm. Measured on the skeleton of the standard body: 9.5 + 3.7 + 3.0 + 2.8 = 19.0 cm against 28.3 cm.
// The same share for the other bodies, and a hanging hand as long as a straight one [assumption].
const HAND_LENGTH = 0.67;
// A hand in the air can bend its fingers but not get smaller than a fist. FIST = outermost points of it from the wrist, skin included: [up along the hand, towards the palm
// (the wall), sideways], as shares of the forearm (28.3 cm). Measured on the drawn skin of Erika Archer: knuckles 10.4 cm up and 5 cm towards the wall, bent
// fingers [9.7, 6.2], [8.1, 7.6] and [7, 7.7] cm, 4.6 cm to each side; tip of the bent thumb [2.3, 8.5] cm, 4.2 cm to the side of the thumb.
const FIST = [[10.4, 5, 4.6], [10.4, 5, -4.6], [9.7, 6.2, 4.6], [9.7, 6.2, -4.6], [8.1, 7.6, 4.6], [8.1, 7.6, -4.6], [7, 7.7, 4.6], [7, 7.7, -4.6], [2.3, 8.5, 4.2, 1]].map((q) => [...q.slice(0, 3).map((x) => x / 28.3), q[3]]);
// room (m) between the fist of hand n and the wall (dist): c = its axes, w = its wrist, l = length of the forearm
const fistPoints = (n, c, w, l) => FIST.map(([u, o, a, thumb]) => { const s = thumb && n === 'rh' ? -a : a; return w.map((x, i) => x + l * (u * c.up[i] - o * c.out[i] + s * c.side[i])); });
function fistRoom(dist, n, c, w, l) { let d = Infinity; for (const p of fistPoints(n, c, w, l)) d = Math.min(d, dist(p)); return d; }
// How deep that fist would be in the wall with the hand on hold c: there the fingers lie on the hold, they make no fist. A hand that leaves or reaches a hold may be that deep as far as it still has the
// shape of the hold (`spare` in movePath.js limbAt). A hand that can turn about its hold needs none.
export function fistDepth(S, n, c) { if (c.lean) return 0; const W = S.wall || wall.shape; return Math.max(0, -fistRoom((p) => W.dist(VA.set(p[0], p[1], p[2])), n, c, c.wrist, S.body.arm[n][1])); }
const HEAD_LENGTH = 0.17; // m: head bone → crown (thickness.js SHAPE)
const LEG_AT = { lf: [11, 13, 15], rf: [12, 14, 16] };
const RELAX = [[1.25, 400], [1.7, 500], [3, 600], [8, 700]]; // [cones × , penalty] when there is no equilibrium
const NOTHING = 1000;
constants({ HOLLOW_TWIST, EYES, NECK_SHARE, HEEL_MAX, SOLE_LOW, SKIN, NEAR, SHIFT, SHIFT_UNIT, NEAR_HOLD, HOLD_HIT, HAND_LENGTH, CORE, THIGH_TOP, DENT, DUO, FIST, FREE_FOOT: FREE_FOOT_R }); // (the kernel gets them from here: there are no numbers of the cost in it)

const HAND_STEP = 8 * D; // typical step of the angle of a hand on its hold (stancePose.js HAND), as the heel
// The typical steps of the two numbers for the hands: that angle as a part of the largest turn of the holds given; [] = no hand can turn
export function handScale(...limbs) { const most = Math.max(0, ...limbs.flatMap((l) => [l.lh?.lean || 0, l.rh?.lean || 0])); return most ? [HAND_STEP / most, HAND_STEP / most] : []; }
// typical step of every number (metres, radians): the scale of the search
export const SCALE = [0.05, 0.06, 0.06, 15 * D, 6 * D, 8 * D, 8 * D, 6 * D, 8 * D, 20 * D, 20 * D, 20 * D, 20 * D, 25 * D, 25 * D, 8 * D, 8 * D];

// contact normal of a hand: along the panel, for a cut-in hold on an overhang turned into the wall by the angle of the overhang.
// c.tilt (degrees) and c.fmax (body weights: the limit and the measure of the cost) override the hold type.
export const overhangOf = (out) => Math.max(0, Same.asin(Math.max(-1, Math.min(1, -out[1])))); // radians the wall leans over at a hold
export function holdNormal(c) {
  const over = overhangOf(c.out) / D;
  const t = (c.tilt ?? (INCUT[c.type] ? over : 0)) * D;
  return add(mul(c.up, Same.cos(t)), mul(c.out, -Same.sin(t)));
}
// THE FOOT ON A CUT-IN HOLD OF AN OVERHANG (c.hook). The edge of such a hold is level, so it can carry a foot straight up just like a hand (holdNormal). This comes ON TOP of what the foot could do
// already (friction about c.up): both and every sum of the two (hookCone in body/flatStatics.js).
// THE SOLE CARRIES (c.shoe, every foot on a hold; kernel/soles.ts). A hold can only push against the sole of a shoe: the force on the foot also has to fit the shoe, however it is turned. Without this a foot
// below its hold, toes up, hung on it as on a hand: leg and foot in one line, nothing in the ankle, almost free. In the axes of the shoe: friction under the sole holds a force towards the toes of at most
// FOOT_GRIP × the force square into the sole. What is beyond that hangs on the bent toes: moment = that part × distance from the ball of the foot (the joint of the toes) to the hold. One more joint with a
// strength of its own: it counts as (moment / strength)² and above 100 % the stance cannot be held. And the toes bend down no further than TOE_BEND, so the force is never further than that + the friction
// angle (23 + 37 = 60°) from square into the sole. The other way (heel up) nothing is asked: the sole goes on round the tip of a climbing shoe, and HEEL_MAX is there. Hooks with the heel or the top of the
// toes are other contacts, that do not exist here.
// TOE_BEND: the joint of the toes bends down 23 to 45° (overviews of the big toe, only the summaries were read). The lowest value: at the end of that range the toe flexors have no force left, and a
// climbing shoe is stiffer than a bare foot [assumption].
// TOE_FLEX: largest moment of the toe flexors, one foot, N·m per kg: 0.22 ± 0.05, 28 male sport students (Goldmann & Zedler 2021; also the non-sprinters of the sprint study of that group);
// only the summaries were read, the lowest of the values found (gymnasts, women: 0.41–0.45). The same per kg for other women [assumption]. Without a climbing shoe.
// That is with the ankle and toes in their best position. Toes that hook under a pointed foot are weaker: 6.3 against 14.2 N·m in the best position (20 men, Goldmann & Brüggemann 2012, doi
// 10.1111/j.1469-7580.2012.01524.x, only the summary was read): 0.22 × 6.3 / 14.2 = 0.098. A hanging foot is always such a foot.
export const TOE_FLEX = 0.098;
const TOE_PART = 0.5; // the hold lies halfway the part of the shoe beyond the ball [assumption]; the length of that part comes from the shoe itself (thickness.js SHOE: Erika 12.3 cm)
const toeArm = (key) => { const s = shoeOf(key); return TOE_PART * (s ? Math.max(...s.front.map((q) => q[0])) : 0.12); }; // m
const shoeHold = (S, body) => (shoeOf(S.body.key) ? { shoe: { arm: toeArm(S.body.key), max: TOE_FLEX * body.mass, bend: TOE_BEND * D } } : {}); // (a body without a measured shoe has no sole)
function contactsOf(S, load, body, factor) { const grip = body.strong?.grip ?? 1;
  const W = body.mass * G;
  return load.map((n) => { // (c.part: only a part of the fingers is on the hold, makeRoom.js)
    const c = S.limbs[n], part = c.part ?? 1;
    return n[1] === 'h'
      ? { limb: n, p: c.p, n: holdNormal(c), t1: c.side, mu: MU.hand, fmax: (c.fmax ?? GRIP_BW[FMAX_TYPE[c.type]]) * factor * W * part * grip, fref: (c.fmax ?? FMAX_BW[FMAX_TYPE[c.type]]) * factor * W * part * grip }
      : { limb: n, p: c.p, n: c.up, t1: c.side, mu: FOOT_GRIP, ...(c.hook ? { hook: { edge: holdNormal(c) } } : {}), ...shoeHold(S, body) };
  });
}

// ---- limits ----

const VA = new THREE.Vector3();
// Wall with pad: one object per wall and height, so that all situations on that wall (every frame of a path is one) share what is kept for it
const PADS = new WeakMap();
function paddedWall(w, y) { let m = PADS.get(w); if (!m) PADS.set(w, m = new Map()); let s = m.get(y); if (!s) { if (m.size > 20) m.clear(); m.set(y, s = withFloor(w, y)); } return s; }
// The limits of the pose P (kernel/limits.ts) → Map(name → excess) in a fixed order. bound: the caller only needs to know that the penalty is above it → null as soon as that is certain · only = one limb: just the limits
// that depend on it. broken = the sum of what is broken in the last answer (not a number counts 100)
let broken = 0;
function limitsIn(ctx, P, bound = Infinity, only = null) {
  useProblem(ctx); usePose(P); const n = K.limits(ctx.role === "A'" ? 1 : 0, bound < Infinity ? (bound / 1e4 - 1) * (1 + 1e-9) + 1e-9 : Infinity, only ? LIMBS.indexOf(only) : -1); if (n < 0) return null;
  const { plan } = ctx.forBody, out = limitList(plan.names, n); if (plan.balls.length) broken = view()[at(K.BAD)]; else { broken = 0; for (const x of out.values()) if (!(x <= 0)) broken += Number.isFinite(x) ? x : 100; } return out; // (without a measured shape two of them have the same name)
}
// (one pose by itself)
export const limitsOf = (S, P, shape, role = 'rest', bound = Infinity, only = null) => limitsIn({ S, shape, role, scale: SCALE, leanAt: -1, neck: true, hooked: [], forBody: forBodyOf(S.body) }, P, bound, only);

// ---- starts ----
const Y_FREE = [-1.05, -0.35]; // m: hip bone relative to the hands when no foot has a hold [assumption]
function placeOf(S) { // where the contacts are in the stance frame: middle, height of the feet, height of the hands above them
  const at = (p) => { const q = sub(p, S.frame.o); return [dot(q, S.frame.u), dot(q, S.frame.v)]; };
  const all = Object.values(S.limbs).map((c) => at(c.p)), feet = ['lf', 'rf'].filter((n) => S.limbs[n]).map((n) => at(S.limbs[n].p)[1]);
  const hands = ['lh', 'rh'].filter((n) => S.limbs[n]).map((n) => at(S.limbs[n].p)[1]);
  const x = all.reduce((s, q) => s + q[0], 0) / all.length;
  if (!feet.length) return { x, y: (a) => Math.min(...hands) + Y_FREE[0] + (Y_FREE[1] - Y_FREE[0]) * a };
  const low = Math.min(...feet), h = hands.length ? Math.min(...hands) - low : 1.5;
  return { x, y: (a) => low + (0.3 + 0.6 * a) * h }; // a = 0..1: 30–90 % of the way from the lowest foot to the lowest hand
}

// ---- neck ----
// Moment of the weight of the head about the base of the neck against what the neck can give (NECK_MAX in kernelData.js), and the ends of its range. Computed in kernel/forces.ts (`neck`)
const weakNeck = () => { const F = view(), o = at(K.RES) + L.R_NU; return ['flex', 'lat', 'rot'].filter((_, i) => Math.abs(F[o + i]) > 1).map((k) => 'neck.' + k); };
export function neckCost(body, P, seg = null) {
  if (!P.neck) return { cost: 0, tooWeak: [] };
  useNeck(body, strengthFor(body), P, (seg || segmentsOf(body, massPose(P))).segs.find((s) => s.name === 'head')); const F = view(), o = at(K.RES), m = o + L.R_NM;
  return { cost: F[o + L.R_NECK], moment: F[o + L.R_NECKMOMENT], ends: F[o + L.R_NECKENDS], m: { flex: F[m], lat: F[m + 1], rot: F[m + 2] }, tooWeak: weakNeck(), u: squares(9) }; // m: what the muscles have to give, flex + = bending forward (as trunkAngles) · u: the cost as a sum of squares
}

// ---- how far a body moved ----
// From pose P to pose Q (m): root of the mean square displacement of all the mass, every part a uniform rod between its joints and the trunk a uniform plate
// between shoulders and hips [assumption] (masses: de Leva). So turning on the spot counts too, as in the kinetic energy of that movement in a given time; it does
// not depend on which angles describe the pose.
export function moveBetween(body, P, Q) {
  const mass = Object.fromEntries(segmentsOf(body, P).segs.map((s) => [s.name, s.m])), d = (k, n) => sub(Q[k][n], P[k][n]); let sum = 0, M = 0;
  const put = (m, s) => { sum += m * s; M += m; }, rod = (m, a, b) => put(m, (dot(a, a) + dot(a, b) + dot(b, b)) / 3);
  const [a, b, c, e] = [d('sh', 'lh'), d('sh', 'rh'), d('hip', 'rf'), d('hip', 'lf')]; // the corners of the plate in order
  put(mass.upt + mass.mpt + mass.lpt, (dot(a, a) + dot(b, b) + dot(c, c) + dot(e, e) + dot(a, b) + dot(b, c) + dot(c, e) + dot(e, a) + (dot(a, c) + dot(b, e)) / 2) / 9);
  const crown = (R) => add(R.head, mul(R.skull.u, HEAD_LENGTH)); rod(mass.head, sub(Q.neck || Q.supr, P.neck || P.supr), sub(crown(Q), crown(P)));
  for (const n of ['lh', 'rh']) { rod(mass[`${n}.upperArm`], d('sh', n), d('el', n)); rod(mass[`${n}.forearm`], d('el', n), d('wr', n)); rod(mass[`${n}.hand`], d('wr', n), d('grip', n)); }
  for (const n of ['lf', 'rf']) { rod(mass[`${n}.thigh`], d('hip', n), d('kn', n)); rod(mass[`${n}.shank`], d('kn', n), d('an', n)); rod(mass[`${n}.foot`], d('an', n), d('toe', n)); }
  return Math.sqrt(sum / M);
}

// two hands ('h') or two feet ('f') on one hold, or both, or neither ('')
export const duoOf = (S) => ['h', 'f'].filter((k) => (S.obstacles || []).some((o) => o.own.includes('l' + k) && o.own.includes('r' + k))).join('');

// where the head looks
function lookOf(S, load, role) {
  if (role !== 'rest') return S.next.at;
  const h = load.filter((n) => n[1] === 'h').map((n) => S.limbs[n].p);
  return h.length ? mul(h.reduce(add), 1 / h.length) : null;
}

// is the limb of the move already on the hold it goes to? (hand: the wrist is there; foot: the ankle at its place on the toes is one foot length from the contact)
function onNext({ limbs, next, body }) {
  const c = limbs[next.n]; if (!c || c.loose) return false;
  return next.n[1] === 'h' ? len(sub(c.wrist, next.at)) < 1e-6 : Math.abs(len(sub(c.p, next.at)) - body.foot) < 1e-6;
}

let hook = null; export const setHook = (f) => { hook = f; }; // (only to measure)
export function makeProblem(S0, role = 'rest', { passive = 'balance', scale = {}, fmax = 1, neck = true } = {}) {
  let S = S0;
  if (!['rest', 'R', 'G', "A'"].includes(role)) throw new Error(`unknown role ${role}`);
  if (!['balance', 'measured', 'penalty'].includes(passive)) throw new Error(`unknown passive ${passive}`);
  if (role !== 'rest' && !S.next) throw new Error(`no next hold: ${role} does not exist`);
  if (role === 'G' && !onNext(S)) throw new Error('G asks for the situation after the move: limbs[next.n] on the new hold');
  const { body } = forBodyOf(S0.body), strength = strengthFor(body), shape = paddedWall(S.wall || wall.shape, S.floor);
  const load = LIMBS.filter((n) => S.limbs[n] && !S.limbs[n].loose && !(role !== 'rest' && n === S.next.n)), contacts = contactsOf(S, load, body, fmax);
  const wallOnly = S.wall || wall.shape, limbs = { ...S.limbs }; // (room in front of the wall for the shoe; the crash pad is a limit only)
  const roomed = (c) => ({ ...c, room: wallOnly.dist(VA.set(c.p[0], c.p[1], c.p[2])), ...(c.sole ? { sole: { ...c.sole, on: c.sole.on.map(roomed) } } : {}) }); for (const n of ['lf', 'rf']) if (limbs[n]) limbs[n] = roomed(limbs[n]);
  S = { ...S, duo: S.duo ?? duoOf(S), limbs, wall: wallOnly, look: S.look !== undefined ? S.look : lookOf(S, load, role), carry: load.length === 1 || load.length === 2 ? load : null };
  const own = S.scale ? [] : handScale(S.limbs), steps = S.scale || (own.length ? [...SCALE, ...own] : SCALE), leanAt = S.leanAt ?? 17, turns = S.scale ? S.leanAt !== undefined : own.length > 0; // (turns: there are numbers for the angle of the hands)
  const legs = scale.legs ?? 1, assumed = scale.assumed ?? 1;
  const inBalance = passive === 'penalty' ? false : passive === 'measured' ? { legs, assumed: 0, part: 'within' } : { legs, assumed }; // carries
  const inCost = passive === 'balance' ? null : passive === 'measured' ? { legs, assumed, part: 'beyond' } : { legs, assumed, costs: true }; // costs

  const ctx = { S, shape, role, scale: steps, leanAt: turns ? leanAt : -1, neck, hooked: ['lh', 'rh'].filter((n) => S.limbs[n]?.lean && !S.limbs[n].loose), forBody: forBodyOf(S.body) }; setContext(S, ctx); // what the kernel has to know (kernelData.js)
  const way = wayOf(inBalance, inCost); // (which tendons carry, which cost)
  const alive = () => wallOnly.dist(VA.set(0, 0, 0), 0); // one question to the wall itself per pose: a worker shows with it that it is still busy (stanceWorker.js); everything else is asked in the kernel, where nobody sees it
  const { tilt, hook: wrist } = jointsFor(S.body), tiltOf = (P, n) => { const x = P.ang[n].inv; return [genericShare(x, tilt.inv), genericShare(-x, tilt.ev)]; }; // (ends of the range of the foot's tilt)
  const { hooked } = ctx, wristOf = (P, n) => { const x = P.ang[n].wflex; return [genericShare(-x, wrist.back), genericShare(x, wrist.palm)]; };
  const evaluate = (v, { open = false, bound = Infinity, light = false, elastic = false, only = false, acc = null, turn = null } = {}) => { // only: just the pose and its limits · acc: fastStatics.js (the body in motion)
    alive(); const P = stancePose(S, v, turn), limits = limitsIn(ctx, P, open ? Infinity : bound), bad = broken; if (!limits) return { cost: 1e9, ok: false };
    if (bad && !open) return { cost: 1e4 * (1 + bad), ok: false, limits, P }; if (only) return { cost: 0, ok: !bad, limits, P };
    const W = ctx.weight ||= segmentsOf(body, massPose(P)).M * G, flags = CURVES | (elastic ? ELASTIC : 0) | (inBalance ? TENDONS : 0) | (light || elastic ? 0 : WEAK); let g = geometryOf(contacts, null, W, 1), forces = null, ok; // (the weight does not depend on the pose)
    if (!acc) { useContacts(g, body.mass * G); useWay(way); ok = K.evaluate(flags); }
    else { // a body in motion: its forces come from fastStatics.js, the rest of the cost from the kernel
      const mp = massPose(elastic ? heldAngles(P, S.body) : P), seg = segmentsOf(body, mp), q = solveForces(body, mp, contacts, { passive: inBalance, curves: true, strength, light, elastic, seg, acc }); ok = q.ok;
      if (ok) { forces = q; useProblem(ctx); usePose(P, v); useWay(way); if (q.u) view().set(q.u, at(K.U)); K.others(flags, q.effort, q.u ? q.u.length : 0); }
    }
    if (ok) {
      const F = view(), o = at(K.RES), cost = F[o + L.R_COST];
      if (elastic) { const missing = forces ? forces.unbalance : F[o + L.R_UNBALANCE], f = at(K.F0); limits.set('equilibrium', missing); return { cost, ok: !bad && missing <= 0, limits, P, u: squares(F[o + L.R_COUNT]), f: forces ? undefined : F.slice(f, f + g.nf), slack: forces ? undefined : F[o + L.R_SLACK], missed: forces ? undefined : F[o + L.R_MISSED] !== 0 }; }
      forces ||= light ? shortAnswer() : fullAnswer(g); const weak = light ? null : [...forces.tooWeak, ...(neck ? weakNeck() : [])]; // joints that need more than 100 % whatever the division over the contacts
      return { cost, ok: !bad, can: light ? undefined : !bad && !weak.length, tooWeak: weak, limits, P, forces, parts: { joints: forces.joints, hands: forces.hands, stretch: F[o + L.R_STRETCH], ends: F[o + L.R_ENDS], neck: F[o + L.R_NECK], shift: F[o + L.R_SHIFT] } };
    }
    if (open) return { cost: Infinity, ok: false, limits, P };
    for (const [relax, base] of RELAX) { g = geometryOf(contacts, null, W, relax); useContacts(g, body.mass * G); if (acc) { useProblem(ctx); usePose(P, v); K.others(0, 0, 0); } if (K.relaxed()) return { cost: base + Math.min(90, view()[at(K.RES) + L.R_EFFORT]), ok: false, limits, P }; }
    return { cost: NOTHING, ok: false, limits, P };
  };

  // Slopes of one pose: → { ...evaluate(v, elastic), turns: [17 × { u, w, limits }] }: what u, the place of the hip bone and the limits become when number j is `h` typical steps larger.
  // A turn of one limb only (the hip bone stays): only that limb is computed again. The forces: the same limits stay active (fastStatics.js solveNear).
  let made; const systemOf = () => (made === undefined ? (made = forceSystem(body, contacts)) : made); // (only `around` asks for it)
  const free = !S.limbs.lh || !S.limbs.rh, SC = steps, NV = SC.length; // (free: an arm that hangs lies against the legs)
  const OF = Array.from({ length: NV }, (_, j) => { if (j < 9) return null; if (j < 17 && S.slots) for (const n in S.slots) if (!S.limbs[n] && LEG_AT[n].includes(j)) return 'none'; if (j < 17) return ['lh', 'rh', 'lf', 'rf', 'lf', 'rf', 'lf', 'rf'][j - 9];
    for (const n of ['lh', 'rh']) if (turns && j === leanAt + HAND_AT[n]) return S.limbs[n]?.lean ? n : 'none'; // (the angle of a hand)
    for (const n in S.slots) if (S.slots[n].includes(j) && (!S.limbs[n] || S.limbs[n].free !== undefined)) return n; for (const n of LIMBS) if (S.limbs[n]?.nudge) return n; return 'none'; }); // which limb a number belongs to; 'none' = it does nothing here
  const held = (P) => massPose(heldAngles(P, S.body));
  const around = (v, h, known = null) => { // known = evaluate(v, elastic), when the caller has it
    const base = { ...(known || evaluate(v, { open: true, light: true, elastic: true })) }; if (!base.u) return { ...base, turns: null }; const system = systemOf();
    const near = system && !(base.limits.get('equilibrium') > -1e-3 + 1e-12) ? solveBase(system, body, held(base.P), segmentsOf(body, held(base.P)), { passive: inBalance, strength }) : null, q0 = near && neck ? neckCost(body, base.P).u : [], turns = [];
    const full = base.u, sq = (u) => { let s = 0; for (const x of u) s += x * x; return s; }; if (near) base.u = joined(near, base.P, q0); // (the two ways of computing differ by up to 5e-4 of the cost: never compare one with the other)
    const from = near ? sq(base.u) : 0;
    const count = base.u.length;
    for (let j = 0; j < NV; j++) for (const s of OF[j] === 'none' ? [] : [h, -h]) {
      const y = v.slice(); y[j] += s * SC[j]; const n = OF[j], only = n && !free && !S.carry && near && (j < 13 || base.P.shift === 0 || !S.limbs[n] || S.limbs[n].loose) ? n : null; let P, limits, u = null;
      if (near) {
        P = only ? turnLimb(S, y, base.P, only) : stancePose(S, y); limits = limitsIn(ctx, P, Infinity, only); const mp = held(P), r = solveNear(system, near, body, mp, segmentsOf(body, mp), { passive: inBalance, strength }, only);
        if (r) u = joined(r, P, only ? q0 : neck ? neckCost(body, P).u : []); if (u && !(Math.abs(sq(u) - from) <= 0.01 * from)) u = null; // (a jump: other limits hold the forces now, or the system is nearly singular)
      }
      if (!u) { const e = evaluate(y, { open: true, light: true, elastic: true }); P = e.P; limits = e.limits; u = e.u && near && full.length === count && e.u.length === count ? e.u.map((x, i) => base.u[i] + x - full[i]) : e.u; turns.slow = (turns.slow || 0) + 1; }
      if (u && u.length === count) { turns[j] = { s, u, xy: P.xy, P, limits, only }; break; } turns[j] = null;
    }
    for (let j = 9; j < NV; j++) if (OF[j] === 'none') turns[j] = { s: h, u: base.u, xy: base.P.xy, P: base.P, limits: new Map(), only: null };
    return { ...base, turns };
  };
  const joined = (r, P, nk) => { const u = r.u; if (r.shares && !inCost) u.push(...r.shares); if (inCost) { const m = passiveMoments(body, heldAngles(P, S.body), { strength, scale: inCost }); u.push(...m.shares, ...m.moments.map((q) => q.m / q.max)); } for (const n of ['lf', 'rf']) if (P.ang[n]) u.push(...tiltOf(P, n)); for (const n of hooked) u.push(...wristOf(P, n)); u.push(...nk, Math.sqrt(SHIFT) * Math.min(1, P.shift) / SHIFT_UNIT); return u; };

  // Exact slopes (poseSlopes.js): of a pose already evaluated (elastic) -> { U, nu, xy, L, g, fl, J } per typical step, or null (this kind of pose or problem is not known there)
  let able; const slopes = (v, e, opt) => {
    if (able === undefined) { able = false; if (passive === 'measured' && legs === 1 && assumed === 1 && canSlope(S) && shape.deepestAt) { const g = geometryOf(contacts, null, segmentsOf(body, massPose(e.P)).M * G, 1); if (!g.must.length && !g.never.length) { ctx.geometry = g; able = true; } } }
    alive(); const q = able && e && e.f ? slopesOf(ctx, v, e, opt) : null;
    if (q && opt?.reach && e.limits.has('miss')) { const a = new Float64Array(q.K), why = {}; signedReach(e.P, S, REACH_EPS, why); if (e.P.miss > 1e-5 ? why.value > 1e-6 : why.value < 0) for (const [k, p] of why.pull) { addAlong(a, q.J.end[k], p); addAlong(a, q.J.root[k], p, -1); } q.L.set('miss', a.map((x, i) => x * opt.reach * SC[i])); } // (the signed reach of stanceSearch.js; here, because J is only good until the next call)
    return q;
  };

  const steadyLimits = (e) => { steadyJoints(e.P, S.body, e.limits); return e.limits; };

  const place = placeOf(S), heel = HEEL_MAX * D;
  return {
    n: steps.length, scale: steps, situation: S, role, passive, version: `${COST_VERSION} ${passive}`, eval: hook ? (v, o) => { const t = performance.now(), r = evaluate(v, o); hook('eval' + (o?.elastic ? ' elastic' : o?.light ? '' : ' full'), performance.now() - t); return r; } : evaluate, around: hook ? (v, h, k) => { const t = performance.now(), r = around(v, h, k); hook('around', performance.now() - t); return r; } : around,
    slopes: hook ? (v, e, o) => { const t = performance.now(), r = slopes(v, e, o); hook('slopes', performance.now() - t); return r; } : slopes,
    steady: steadyLimits, // the joint limits of an evaluated pose without jumps (pathLimits.js), in place
    start(rng) { // hip bone somewhere between the contacts, turned any way
      const u = (a, b) => a + (b - a) * rng.u(), yaw = rng.u() < 0.4 ? u(-20, 20) : u(-75, 75), knee = () => u(20, 100) * D * (rng.u() < 0.15 ? -0.5 : 1);
      const v = [place.x + u(-0.15, 0.15), place.y(u(0, 0.75)), u(0.17, 0.65), yaw * D, u(-10, 10) * D, u(-25, 25) * D, u(-10, 35) * D, u(-10, 10) * D, u(-15, 15) * D,
        u(-20, 80) * D, u(-20, 80) * D, knee(), knee(), u(-30, 60) * D, u(-30, 60) * D, u(5, 40) * D, u(5, 40) * D];
      for (const n of ['lf', 'rf']) if (!S.limbs[n]) { const [i, j, k] = legSlots(S, n); v[i] = u(-15, 90) * D; v[j] = u(0, 100) * D; v[k] = u(-5, 25) * D; } // free leg [assumption]
      if (turns) for (const n of ['lh', 'rh']) v[leanAt + HAND_AT[n]] = u(0, 1);
      return v;
    },
    spread: [{ i: 2, at: [0.18, 0.24, 0.31, 0.4, 0.5, 0.6], jitter: 0.025 }, { i: 3, at: [-55 * D, -20 * D, 20 * D, 55 * D], jitter: 10 * D },
      { i: 1, lo: place.y(0), hi: place.y(1) }, ...[['lf', 15], ['rf', 16]].filter(([n]) => S.limbs[n]).map(([, i]) => ({ i, lo: 0, hi: heel }))],
    valley: { i: 2, gap: 0.1 },
  };
}
