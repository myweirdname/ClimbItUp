// Step 1, part 3: what makes a stance possible (hard limits) and what it costs (physics). Used by the new body (?body=new).
//
//   makeProblem(situation, role, { passive, scale, fmax }) → the `problem` that stanceSearch.js searches
//     situation  see stancePose.js · role 'rest' | 'R' | 'G' · passive 'balance' (default) | 'measured' | 'penalty'
//     scale      { legs, assumed } factors on the passive moments (Silder / [assumption]), fmax = factor on the hand capacity: sensitivity tests
//     neck       false = the neck costs nothing (only to measure what it does)
//
// HARD LIMITS (limits: Map(name → excess), ≤ 0 = fine; metres, or degrees / 100, so that 1 cm weighs as much as 1°):
//   miss: every limb reaches its hold · body not through the wall, not through a hold · joints within "extreme" (LIM in anatomy.js, coupled) ·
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
import * as THREE from './three.js';
import { LIM, boundsOf } from './anatomy.js';
import { BODIES } from './bodies.js';
import { wall, withFloor } from './wallShape.js';
import { stancePose, massPose, selfLimits, shoeRoom, turnLimb, legSlots, shoeOf, limbNow, hullOf, HAND_AT, REACH_EPS } from './stancePose.js';
import { solveForces, forceSystem, solveBase, solveNear } from './body/fastStatics.js';
import { passiveMoments, genericShare, ELBOW_END } from './body/passive.js';
import { strengthOf, FMAX_BW, GRIP_BW, MU, G } from './body/strength.js';
import { add, sub, mul, dot, cross, len, lerp, norm, segmentsOf } from './body/mass.js';
import { heldAngles, steadyJoints, signedReach } from './pathLimits.js';
import { geometryOf } from './body/flatStatics.js';
import { slopesOf, known as canSlope, addAlong } from './poseSlopes.js';
import { turnedTooFar } from './footStance.js';

export { selfLimits };
export const COST_VERSION = 'step1-5.6'; // raise it when the cost of a given stance changes (stored with every saved stance)
const D = Math.PI / 180, LIMBS = ['lh', 'rh', 'lf', 'rf'];

// ---- choices (all metres unless said otherwise; the same as the research prototype) ----
const SKIN = 0.01; // knee, elbow (and hip bone, chest, head of a body without a measured shape): thickness + 1 cm from the wall [assumption; TOUCH in wallShape.js is 1 cm the other way]
const FREE_FOOT_R = [0.053, 0.04]; // m: ankle, ball of the foot with the shoe, for a free foot against the holds (as FOOT_R in movePath.js) [assumption]
const HOLD_HIT = 0.015; // a body part may touch a hold this deep (clear.js)
export const HEEL_MAX = 45; // degrees [assumption]: with one contact point and no toes, standing on tiptoe would be free
const NEAR = 0.1, NEAR_HOLD = 0.3; // beyond these distances the clearance along a segment / to a hold is not reported exactly / at all
const FMAX_TYPE = { jug: 'jug', top: 'jug', edge: 'ledge', crimp: 'crimp', sloper: 'sloper' }; // (as forceView.js) [assumption]
export const INCUT = { jug: 1, top: 1 }; // these are cut in as far as the wall leans over (their top stays level); the others run along the wall [assumption]
// Friction a foot may use: climbing rubber slides at 0.76–1.14 and holds still at 0.97–1.21 (Elkington 2024, table 6). The lowest sliding value: a foot that slips a little
// holds again there. That climbers keep this margin is an [assumption]; without it a foot at the very edge of slipping cost nothing. (MU.foot in strength.js = 1.0.)
export const FOOT_GRIP = 0.76;
// Straightening the elbow, women: 36 (SEM 2) N·m (Pinter et al. 2010, 5 women, isometric, the source of the angle curve). strength.js has 47.9 for this body (Gonzalez, scaled).
// Taken as measured, not scaled to the body [assumption]; men keep strength.js.
const ELBOW_EXT = 36;
// Tilt of the foot against the shin, degrees [norm, extreme]: inversion (sole inward), eversion. Norm: AAOS 0–35 and 0–15. Extreme: women 42.1 ± 9.0 in total (50 women of 19-25, arthrometer, 4 N·m; PMC3070499), so
// mean + 2 SD = 60 against 50 for the norm, divided in the same proportion [assumption].
export const FOOT_TILT = { inv: [35, 42], ev: [15, 18] };
// Wrist of a hand that can turn about the edge of its hold (stancePose.js HAND), degrees [norm, extreme] bent back and towards the palm. Norm: what climbers do on such a hold: open hand on a cut-in edge, wall
// leaning over 20 degrees, 11 climbers: 10.2 (SD 9.2) bent back left, 4.4 (7.6) right (Fischer 2024, doi 10.3390/bioengineering11040370, table 5) = together 7.3 (8.9), mean +- 2 SD. The same on steeper walls and on
// a jug [assumption]. Extreme: that of the wrist itself (anatomy.js). It costs as every end of range. On other holds the hand cannot turn and the wrist has to bend: there only the wrist's own range counts, as before.
export const HOOK_WRIST = { back: [25, LIM.wrist.ext[1]], palm: [10.5, LIM.wrist.flex[1]] };
// A hollow back turns less far: 23.8 % (SD 7.8) less in full extension than upright (10 men, pushed; Drake & Callaghan 2008). In between a straight line, full extension = the extreme limit
// of anatomy.js [assumption]. A round back turned 13.8 % further there; that is not used, because it would widen a limit (the furthest turn of 16 people was 41°, McKinnon 2017; the limit is 40°).
const HOLLOW_TWIST = 0.238;
export const twistEnd = (flex) => LIM.spine.rot[1] * (1 - HOLLOW_TWIST * Math.min(1, Math.max(0, -flex) / LIM.spine.ext[1]));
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

const HAND_STEP = 8 * D; // typical step of the angle of a hand on its hold (stancePose.js HAND), as the heel
// The typical steps of the two numbers for the hands: that angle as a part of the largest turn of the holds given; [] = no hand can turn
export function handScale(...limbs) { const most = Math.max(0, ...limbs.flatMap((l) => [l.lh?.lean || 0, l.rh?.lean || 0])); return most ? [HAND_STEP / most, HAND_STEP / most] : []; }
// typical step of every number (metres, radians): the scale of the search
export const SCALE = [0.05, 0.06, 0.06, 15 * D, 6 * D, 8 * D, 8 * D, 6 * D, 8 * D, 20 * D, 20 * D, 20 * D, 20 * D, 25 * D, 25 * D, 8 * D, 8 * D];

// contact normal of a hand: along the panel, for a cut-in hold on an overhang turned into the wall by the angle of the overhang.
// c.tilt (degrees) and c.fmax (body weights: the limit and the measure of the cost) override the hold type.
export const overhangOf = (out) => Math.max(0, Math.asin(Math.max(-1, Math.min(1, -out[1])))); // radians the wall leans over at a hold
export function holdNormal(c) {
  const over = overhangOf(c.out) / D;
  const t = (c.tilt ?? (INCUT[c.type] ? over : 0)) * D;
  return add(mul(c.up, Math.cos(t)), mul(c.out, -Math.sin(t)));
}
// THE FOOT ON A CUT-IN HOLD OF AN OVERHANG (c.hook). The edge of such a hold is level, so it can carry a foot straight up just like a hand (holdNormal). This comes ON TOP of what the foot could do
// already (friction about c.up): both and every sum of the two (hookCone in body/flatStatics.js). Friction under the shoe holds what
// it always held: a pull towards the wall of at most FOOT_GRIP × the push along the wall. What the foot pulls beyond that hangs on the bent toes: moment = pull × distance from the ball of the
// foot (the joint of the toes) to the hold. That is one more joint with a strength of its own: it counts as (moment / strength)² and above 100 % the stance cannot be held.
// TOE_FLEX: largest moment of the toe flexors, one foot, N·m per kg: 0.22 ± 0.05, 28 male sport students (Goldmann & Zedler 2021; also the non-sprinters of the sprint study of that group);
// only the summaries were read, the lowest of the values found (gymnasts, women: 0.41–0.45). The same per kg for other women [assumption]. Without a climbing shoe.
export const TOE_FLEX = 0.22;
const TOE_PART = 0.5; // the hold lies halfway the part of the shoe beyond the ball [assumption]; the length of that part comes from the shoe itself (thickness.js SHOE: Erika 12.3 cm)
const toeArm = (key) => { const s = shoeOf(key); return TOE_PART * (s ? Math.max(...s.front.map((q) => q[0])) : 0.12); }; // m
const hookOf = (S, c, body) => ({ pull: c.out.map((x, i) => -x - FOOT_GRIP * c.up[i]), arm: toeArm(S.body.key), max: TOE_FLEX * body.mass, edge: holdNormal(c) }); // moment = arm × (pull · force)
function contactsOf(S, load, body, factor) {
  const W = body.mass * G;
  return load.map((n) => { // (c.part: only a part of the fingers is on the hold, makeRoom.js)
    const c = S.limbs[n], part = c.part ?? 1;
    return n[1] === 'h'
      ? { limb: n, p: c.p, n: holdNormal(c), t1: c.side, mu: MU.hand, fmax: (c.fmax ?? GRIP_BW[FMAX_TYPE[c.type]]) * factor * W * part, fref: (c.fmax ?? FMAX_BW[FMAX_TYPE[c.type]]) * factor * W * part }
      : c.hook ? { limb: n, p: c.p, n: c.up, t1: c.side, mu: FOOT_GRIP, hook: hookOf(S, c, body) } : { limb: n, p: c.p, n: c.up, t1: c.side, mu: FOOT_GRIP };
  });
}

// ---- limits ----

// Which spheres of the shape are joined (a sausage between them, against edges of the wall and holds): the two of a pair, each to the nearest of the
// level above on its own side, and those of the head to each other. Torso and head are not joined: the neck is thinner than both.
const BONE = ['hips', 'waist', 'belly', 'chest', 'head'];
function linksOf(balls) {
  const out = [], rows = []; for (const q of balls) if (q.side === 1) rows.at(-1).push(q); else rows.push([q]);
  for (const r of rows) if (r.length > 1) out.push(r);
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i]; if ((a[0].bone === 4) !== (b[0].bone === 4)) continue;
    for (let k = 0; k < Math.max(a.length, b.length); k++) out.push([a[Math.min(k, a.length - 1)], b[Math.min(k, b.length - 1)]]);
  }
  return out;
}

const NAMES = new WeakMap(), VA = new THREE.Vector3(), VB = new THREE.Vector3(); // names and links are the same for every pose of a body
function planOf(body, P) { // balls: which spheres [list of P, place in it, leg it goes along with]: the skin of trunk and hips (HULL) and the head, or without a HULL all of SHAPE
  const H = hullOf(body), count = {}, name = (q) => `${BONE[q.bone]} ${count[q.bone] = (count[q.bone] || 0) + 1}`, own = P.shape.map((q, i) => ({ bone: q.bone, side: q.side, name: name(q), list: 'shape', i })).filter((q) => !H || q.bone === 4);
  const balls = H ? [...H.balls.map((q, i) => ({ name: q.name, list: 'hull', i, limb: q.limb })), ...own] : own; balls.forEach((q, k) => { q.k = k; });
  const links = [...(H ? H.links.map(([a, b]) => [balls[a], balls[b]]) : []), ...linksOf(own)];
  return { key: P.shape.length, balls, wall: balls.map((q) => q.name + ' wall'), knee: H?.knee, links: links.map(([a, b]) => ({ a: a.k, b: b.k, limbs: [a.limb, b.limb], name: `${a.name}-${b.name}` })) };
}
const planFor = (body, P) => { let q = NAMES.get(body.shape); if (!q || q.key !== P.shape.length) NAMES.set(body.shape, q = planOf(body, P)); return q; };
const LN = Object.fromEntries(LIMBS.map((n) => [n, Object.fromEntries(['knee wall', 'hip joint wall', 'ankle wall', 'toes wall', 'shoe wall', 'foot tilt in', 'foot tilt out', 'elbow wall', 'shoulder wall', 'hand wall', 'fingers wall', 'foot in', 'foot out', 'foot turned', 'heel', 'knee back', 'foot', 'elbow end', 'hand below the wall', 'hand past upright', 'upper arm', 'forearm', 'thigh', 'shin'].map((k) => [k, `${n} ${k}`]))]));
const LIMB_PART = new Set(LIMBS.flatMap((n) => ['upper arm', 'forearm', 'thigh', 'shin', 'foot'].map((k) => LN[n][k])));
const JN = new Map(); const jn = (n, k) => { let m = JN.get(n); if (!m) JN.set(n, m = new Map()); let s = m.get(k); if (!s) m.set(k, s = n + k); return s; };
const HN = new Map(); const hn = (name, i) => { let a = HN.get(name); if (!a) HN.set(name, a = []); return a[i] ||= `${name} hold ${i}`; };
const WN = new Map(); const wn = (name) => { let a = WN.get(name); if (!a) WN.set(name, a = `${name} wall`); return a; };
// The last answers of a wall, per place in the order in which limitsOf asks, with the exact numbers of the question. In a slope most points and segments are exactly those of
// the pose before (one number changed, so one limb moved): then the answer is the same too. Compared on the whole question, so it never depends on what was asked before.
const ASKED = new WeakMap(), WHOLE = 80, ONE = 16, PLACES = WHOLE + 4 * ONE; // (places for a whole body, then a few for each limb asked alone)
function askedOf(shape) {
  let A = ASKED.get(shape); if (A) return A;
  const pt = new Float64Array(4 * PLACES).fill(NaN), sg = new Float64Array(9 * PLACES).fill(NaN); let i = 0, j = 0;
  A = {
    begin(only) { const k = only ? WHOLE + ONE * LIMBS.indexOf(only) : 0; i = 4 * k; j = 9 * k; },
    dist(p) {
      if (i >= 4 * PLACES) i = 0;
      const o = i; i += 4; if (pt[o] === p[0] && pt[o + 1] === p[1] && pt[o + 2] === p[2]) return pt[o + 3];
      pt[o] = p[0]; pt[o + 1] = p[1]; pt[o + 2] = p[2]; return (pt[o + 3] = shape.dist(VA.set(p[0], p[1], p[2])));
    },
    depth(a, b, r0, r1) {
      if (j >= 9 * PLACES) j = 0;
      const o = j; j += 9; if (sg[o] === a[0] && sg[o + 1] === a[1] && sg[o + 2] === a[2] && sg[o + 3] === b[0] && sg[o + 4] === b[1] && sg[o + 5] === b[2] && sg[o + 6] === r0 && sg[o + 7] === r1) return sg[o + 8];
      sg[o] = a[0]; sg[o + 1] = a[1]; sg[o + 2] = a[2]; sg[o + 3] = b[0]; sg[o + 4] = b[1]; sg[o + 5] = b[2]; sg[o + 6] = r0; sg[o + 7] = r1;
      return (sg[o + 8] = shape.depth(VA.set(a[0], a[1], a[2]), VB.set(b[0], b[1], b[2]), [r0, r1]));
    },
    shoe: {}, // foot → { toe, ax, d }
    joints: {}, // name of the limb → { a, list }: the limits of its joint angles (a = the angles, an object that is never changed)
  };
  ASKED.set(shape, A); return A;
}
// Wall with pad: one object per wall and height, so that all situations on that wall (every frame of a path is one) share the answers kept above
const PADS = new WeakMap();
function paddedWall(w, y) { let m = PADS.get(w); if (!m) PADS.set(w, m = new Map()); let s = m.get(y); if (!s) { if (m.size > 20) m.clear(); m.set(y, s = withFloor(w, y)); } return s; }
// Distance of the shoe to wall and pad; a foot that did not move (same objects from stancePose) keeps its answer
function shoeDist(asked, P, n, key, shape) {
  const toe = P.toe[n], ax = P.footAx[n], q = asked.shoe[n]; if (q && q.toe === toe && q.ax === ax) return q.d;
  const d = shoeRoom(P, n, key, shape);
  asked.shoe[n] = { toe, ax, d }; return d;
}
// Balls around the parts of the body [middle, radius with the flesh] (AROUND), and around those at the front of the list that belong to no limb (TRUNK_BALL, trunkParts = how many)
let AROUND = new Float64Array(400), trunkParts = 0; const TRUNK_BALL = new Float64Array(4);
const away = (B, o, x, y, z, more) => { const dx = x - B[o], dy = y - B[o + 1], dz = z - B[o + 2], r = B[o + 3] + more; return dx * dx + dy * dy + dz * dz > r * r; };
function ballsAround(parts) {
  const n = parts.length; if (AROUND.length < 4 * n) AROUND = new Float64Array(8 * n); let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, k = 0, on = true;
  for (let j = 0; j < n; j++) {
    const q = parts[j], a = q[1], b = q[2], r = q[4], x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2, z = (a[2] + b[2]) / 2, dx = b[0] - x, dy = b[1] - y, dz = b[2] - z, o = 4 * j;
    AROUND[o] = x; AROUND[o + 1] = y; AROUND[o + 2] = z; AROUND[o + 3] = Math.sqrt(dx * dx + dy * dy + dz * dz) + Math.max(r[0], r[1]) + 1e-9;
    if (on && LIMB_PART.has(q[0])) on = false; if (on) { k++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z); x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z); }
  }
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2, z = (z0 + z1) / 2; let most = 0; trunkParts = k; if (!k) { TRUNK_BALL[0] = TRUNK_BALL[1] = TRUNK_BALL[2] = 0; TRUNK_BALL[3] = Infinity; return; }
  for (let j = 0; j < k; j++) { const o = 4 * j, dx = AROUND[o] - x, dy = AROUND[o + 1] - y, dz = AROUND[o + 2] - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) + AROUND[o + 3]; if (!(d <= most)) most = d; } // (a pose without a place: NaN, then nothing is left out)
  TRUNK_BALL[0] = x; TRUNK_BALL[1] = y; TRUNK_BALL[2] = z; TRUNK_BALL[3] = most + 1e-9;
}
// bound: the caller only needs to know that the penalty is above it → null as soon as that is certain
export function limitsOf(S, P, shape, role = 'rest', bound = Infinity, only = null) { // only = one limb: just the limits that depend on it
  const out = new Map(), t = S.body.thick, elbow = Math.max(t.upperArm[1] + SKIN, t.forearm[0]), asked = askedOf(shape), dist = asked.dist; asked.begin(only);
  let bad = 0; const most = bound < Infinity ? (bound / 1e4 - 1) * (1 + 1e-9) + 1e-9 : Infinity;
  const note = (x) => { if (!(x <= 0)) bad += Number.isFinite(x) ? x : 100; };
  // cheap ones first (joints), kept aside so that the order in the map stays the same
  const J = []; const put = (k, x) => { J.push(k, x); note(x); };
  const joints = (n, part, a) => {
    const known = asked.joints[n]; if (known && known.a === a) { const q = known.list; for (let i = 0; i < q.length; i += 2) put(q[i], q[i + 1]); return; }
    const from = J.length, B = boundsOf(part, a); for (const k in B) { const q = B[k]; if (!Number.isFinite(q.x)) continue;
      if (q.hi) put(jn(n, q.hi[0]), (q.x - q.hi[1][1]) / 100); if (q.lo) put(jn(n, q.lo[0]), (-q.x - q.lo[1][1]) / 100); }
    asked.joints[n] = { a, list: J.slice(from) };
  };
  for (const n of LIMBS) {
    const a = P.ang[n]; if (!a || (only && n !== only)) continue;
    joints(n + ' ', n[1] === 'h' ? 'arm' : 'leg', a); if (n[1] === 'h') { put(LN[n]['elbow end'], (a.eflex - ELBOW_END) / 100); const c = S.limbs[n].loose ? null : P.handAx?.[n]; if (c) { const most = c.lean / D / 100; put(LN[n]['hand below the wall'], -c.part * most); put(LN[n]['hand past upright'], (c.part - 1) * most); } }
    if (n[1] === 'f') {
      const K = LIM.knee, Y = LIM.ankle.yaw, k = Math.min(1, a.kflex / 90);
      put(LN[n]['foot in'], (a.yaw - K.ir[1] * k - Y[1]) / 100); put(LN[n]['foot out'], (-a.yaw - K.er[1] * k - Y[1]) / 100);
      put(LN[n]['foot tilt in'], (a.inv - FOOT_TILT.inv[1]) / 100); put(LN[n]['foot tilt out'], (-a.inv - FOOT_TILT.ev[1]) / 100);
      if (P.bend?.[n] !== undefined) put(LN[n]['knee back'], -P.bend[n] / D / 100); // (a free leg: the knee only bends one way)
      const turned = turnedTooFar(S, P, n); if (turned !== null) put(LN[n]['foot turned'], turned / 100); // (a foot that stands stays the way it was put down)
      const c = S.limbs[n], q = sub(P.an[n], P.toe[n]); if (!c || c.free !== undefined) continue;
      const up = Math.atan2(dot(q, c.up), dot(q, cross(P.footAx[n].r, c.up))) / D; put(LN[n].heel, Math.max(up - HEEL_MAX, -90 - up) / 100); // (beyond ± 90° the foot would be upside down)
    }
  }
  if (!only) joints('', 'spine', P.ang.spine); if (!only) put('twist of a hollow back', (Math.abs(P.ang.spine.rot) - twistEnd(P.ang.spine.flex)) / 100); if (!only && P.ang.neck) joints('', 'neck', P.ang.neck);
  if (S.carry) put('two contacts', P.off > 1e-8 ? P.off : -1e-3);
  if (role === "A'") { // (the former "ready to let go": R + this; only until nothing asks for it any more)
    const { n, at } = S.next, hand = n[1] === 'h', [l1, l2] = hand ? S.body.arm[n] : S.body.leg[n];
    put('next hold', len(sub(at, hand ? P.sh[n] : P.hip[n])) - (l1 + l2));
  }
  if (bad > most) return null;
  const set = (k, x) => { out.set(k, x); note(x); };
  set('miss', 100 * P.miss - 1e-3); if (bad > most) return null;
  for (const [k, x] of selfLimits(P, only, S.duo)) set(k, x); if (bad > most) return null;
  const shaped = P.shape.length > 0; let plan = null, bd = null;
  let balls = null; if (shaped) { // (only a leg: the spheres that go along with it)
    plan = planFor(S.body, P); balls = plan.balls.map((q) => P[q.list][q.i]);
    bd = new Float64Array(balls.length); for (let i = 0; i < bd.length; i++) { const limb = plan.balls[i].limb; if (only && limb !== only) { bd[i] = NaN; continue; } const q = balls[i]; bd[i] = dist(q.c); set(plan.wall[i], q.r - bd[i]); }
  } else if (!only) { set('hips wall', t.torso + SKIN - dist(P.X)); set('chest wall', t.chest + SKIN - dist(P.chestPt)); set('head wall', t.head + SKIN - dist(P.head)); }
  if (bad > most) return null;
  for (const n of ['lf', 'rf']) if (!only || n === only) {
    const N = LN[n]; set(N['knee wall'], t.thigh[1] + SKIN - dist(P.kn[n])); if (!plan?.knee) set(N['hip joint wall'], t.thigh[0] - dist(P.hip[n])); set(N['ankle wall'], t.shin[1] - dist(P.an[n]));
    if (shoeOf(S.body.key)) set(N['shoe wall'], -shoeDist(asked, P, n, S.body.key, shape)); else if (!S.limbs[n] || S.limbs[n].loose) set(N['toes wall'], 0 - dist(P.toe[n]));
    if (bad > most) return null;
  }
  for (const n of ['lh', 'rh']) if (!only || n === only) {
    const N = LN[n]; set(N['elbow wall'], elbow - dist(P.el[n])); set(N['shoulder wall'], t.upperArm[0] - dist(P.sh[n]));
    if (!S.limbs[n]) { set(N['hand wall'], t.forearm[1] - dist(P.grip[n])); set(N['fingers wall'], 0 - dist(add(P.wr[n], mul(norm(sub(P.grip[n], P.wr[n])), HAND_LENGTH * S.body.arm[n][1])))); }
    if (S.limbs[n]?.loose) { set(N['hand wall'], 0 - dist(P.grip[n])); set(N['fingers wall'], 0 - fistRoom(dist, n, P.handAx?.[n] || S.limbs[n], P.wr[n], S.body.arm[n][1]) - (S.limbs[n].spare || 0)); }
  }
  // body parts between those points: [name, a, b, radius for the wall, radius for the holds, limb, distance to the wall at a, b (torso and head only)]
  const known = (x) => (x === x ? x : undefined), parts = shaped ? (only ? plan.links.filter((q) => q.limbs.includes(only)) : plan.links).map(({ a, b, name }) => { const p = balls[a], q = balls[b], r = [p.r, q.r]; return [name, p.c, q.c, r, r, undefined, known(bd[a]), known(bd[b])]; })
    : only ? []
    : [['torso', P.X, P.chestPt, [t.torso + SKIN, t.chest + SKIN], [t.torso, t.torso]], ['chest', P.chestPt, P.supr, [t.chest, t.chest], [t.chest, t.chest]],
      ['head', P.head, P.head, null, [t.head, t.head]]];
  for (const n of ['lh', 'rh']) if (!only || n === only) parts.push([LN[n]['upper arm'], P.sh[n], P.el[n], [t.upperArm[0], elbow], t.upperArm],
    [LN[n].forearm, P.el[n], P.wr[n], [elbow, 0], t.forearm, n]);
  for (const n of ['lf', 'rf']) if (!only || n === only) { const k = plan?.knee?.[n], q = k === undefined ? { c: P.hip[n], r: t.thigh[0] } : balls[k]; parts.push([LN[n].thigh, q.c, P.kn[n], [q.r, t.thigh[1] + SKIN], [q.r, t.thigh[1]]],
    [LN[n].shin, P.kn[n], P.an[n], [t.thigh[1] + SKIN, t.shin[1]], t.shin, n], ...(S.limbs[n] ? [] : [[LN[n].foot, P.an[n], P.toe[n], null, FREE_FOOT_R]])); }
  if (shape.depth) for (const [name, a, b, r, , , da, db] of parts) if (r) {
    let far = false; // (as before; for the limbs of a shaped body the distances are computed here)
    if (shaped) { const x = (da ?? dist(a)) - r[0], y = (db ?? dist(b)) - r[1]; far = Math.min(x, y) - (len(sub(a, b)) + Math.abs(r[0] - r[1])) / 2 > NEAR; }
    set(wn(name), far ? -NEAR : asked.depth(a, b, r[0] + NEAR, r[1] + NEAR) - NEAR);
    if (bad > most) return null;
  }
  // First a ball around every part, and one around all parts of the trunk: 19 in 20 pairs of a hold and a part are too far apart to report, and that is seen from the balls alone
  const O = S.obstacles || [], np = parts.length; if (O.length) ballsAround(parts);
  for (let i = 0; i < O.length; i++) { const h = O[i], [hx, hy, hz] = h.p, hr = h.r - HOLD_HIT + NEAR_HOLD + 2e-6; for (let j = away(TRUNK_BALL, 0, hx, hy, hz, hr) ? trunkParts : 0; j < np; j++) {
    if (away(AROUND, 4 * j, hx, hy, hz, hr)) continue;
    const q = parts[j], own = q[5]; if (own && h.own?.includes(own)) continue;
    const a = q[1], b = q[2], r = q[4], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const s = Math.max(0, Math.min(1, ((hx - a[0]) * ux + (hy - a[1]) * uy + (hz - a[2]) * uz) / Math.max(1e-9, ux * ux + uy * uy + uz * uz)));
    const x = hx - (a[0] + (b[0] - a[0]) * s), y = hy - (a[1] + (b[1] - a[1]) * s), z = hz - (a[2] + (b[2] - a[2]) * s), rr = r[0] + (r[1] - r[0]) * s + h.r - HOLD_HIT, reach = rr + NEAR_HOLD + 1e-6;
    if (x * x + y * y + z * z > reach * reach) continue;
    const e = rr - Math.sqrt(x * x + y * y + z * z); if (e > -NEAR_HOLD) set(hn(q[0], i), e);
  } if (bad > most) return null; }
  for (let i = 0; i < J.length; i += 2) out.set(J[i], J[i + 1]);
  return out;
}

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
// Maximum moment (N·m), Vasavada et al. 2001 (Spine 26:1904, abstract; 5 women, 11 men), about the base of the neck
const NECK = { female: { ext: 21, flex: 15, lat: 16, rot: 6 }, male: { ext: 52, flex: 30, lat: 36, rot: 15 } };
export function neckCost(body, P, seg = null) {
  if (!P.neck) return { cost: 0, tooWeak: [] };
  const S = NECK[body.sex === 'male' ? 'male' : 'female'], C = P.chest, h = (seg || segmentsOf(body, massPose(P))).segs.find((s) => s.name === 'head');
  const need = cross(sub(h.com, P.neck), [0, h.m * G, 0]); // what the muscles have to give: the opposite of the moment of the weight
  const m = { flex: -dot(need, C.r), lat: dot(need, C.f), rot: dot(need, C.u) }, L = LIM.neck, a = P.ang.neck; // flex + = bending forward (as trunkAngles)
  let moment = 0, ends = 0;
  moment += (m.flex / (m.flex > 0 ? S.flex : S.ext)) ** 2 + (m.lat / S.lat) ** 2 + (m.rot / S.rot) ** 2;
  const u = [m.flex / (m.flex > 0 ? S.flex : S.ext), m.lat / S.lat, m.rot / S.rot]; // (u: the cost as a sum of squares)
  for (const [x, p] of [[a.flex, L.flex], [-a.flex, L.ext], [a.lat, L.lat], [-a.lat, L.lat], [a.rot, L.rot], [-a.rot, L.rot]]) { const g = genericShare(x, p); ends += g ** 2; u.push(g); }
  const tooWeak = Object.entries({ flex: m.flex / (m.flex > 0 ? S.flex : S.ext), lat: m.lat / S.lat, rot: m.rot / S.rot }).filter(([, x]) => Math.abs(x) > 1).map(([k]) => 'neck.' + k);
  return { cost: moment + ends, moment, ends, m, tooWeak, u };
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

// strength.js with what is better known for this cost
const STRONG = new WeakMap(); // (once per body: a path makes a problem for every pose)
export function strengthFor(body) { let q = STRONG.get(body); if (!q) { const s = strengthOf(body); STRONG.set(body, q = body.sex === 'male' ? s : { ...s, elbow: { ...s.elbow, ext: ELBOW_EXT } }); } return q; }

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
  const body = BODIES[S0.body.key], strength = strengthFor(body), shape = paddedWall(S.wall || wall.shape, S.floor);
  const load = LIMBS.filter((n) => S.limbs[n] && !S.limbs[n].loose && !(role !== 'rest' && n === S.next.n)), contacts = contactsOf(S, load, body, fmax);
  const wallOnly = S.wall || wall.shape, limbs = { ...S.limbs }; // (room in front of the wall for the shoe; the crash pad is a limit only)
  for (const n of ['lf', 'rf']) if (limbs[n]) { const p = limbs[n].p; limbs[n] = { ...limbs[n], room: wallOnly.dist(VA.set(p[0], p[1], p[2])) }; }
  S = { ...S, duo: S.duo ?? duoOf(S), limbs, wall: wallOnly, look: S.look !== undefined ? S.look : lookOf(S, load, role), carry: load.length === 1 || load.length === 2 ? load : null };
  const own = S.scale ? [] : handScale(S.limbs), steps = S.scale || (own.length ? [...SCALE, ...own] : SCALE), leanAt = S.leanAt ?? 17, turns = S.scale ? S.leanAt !== undefined : own.length > 0; // (turns: there are numbers for the angle of the hands)
  const legs = scale.legs ?? 1, assumed = scale.assumed ?? 1;
  const inBalance = passive === 'penalty' ? false : passive === 'measured' ? { legs, assumed: 0, part: 'within' } : { legs, assumed }; // carries
  const inCost = passive === 'balance' ? null : passive === 'measured' ? { legs, assumed, part: 'beyond' } : { legs, assumed, costs: true }; // costs

  const tiltOf = (P, n) => { const x = P.ang[n].inv; return [genericShare(x, FOOT_TILT.inv), genericShare(-x, FOOT_TILT.ev)]; }; // (ends of the range of the foot's tilt)
  const hooked = ['lh', 'rh'].filter((n) => S.limbs[n]?.lean && !S.limbs[n].loose), wristOf = (P, n) => { const x = P.ang[n].wflex; return [genericShare(-x, HOOK_WRIST.back), genericShare(x, HOOK_WRIST.palm)]; };
  const evaluate = (v, { open = false, bound = Infinity, light = false, elastic = false, only = false, acc = null, turn = null } = {}) => { // only: just the pose and its limits · acc: fastStatics.js (the body in motion)
    const P = stancePose(S, v, turn), limits = limitsOf(S, P, shape, role, open ? Infinity : bound); if (!limits) return { cost: 1e9, ok: false };
    let bad = 0; for (const x of limits.values()) if (!(x <= 0)) bad += Number.isFinite(x) ? x : 100;
    if (bad && !open) return { cost: 1e4 * (1 + bad), ok: false, limits, P }; if (only) return { cost: 0, ok: !bad, limits, P };
    const Q = elastic ? heldAngles(P, S.body) : P, mp = massPose(Q), seg = segmentsOf(body, mp), pas = inBalance ? passiveMoments(body, mp, { strength, scale: inBalance }) : null, forces = solveForces(body, mp, contacts, { passive: inBalance, curves: true, strength, light, elastic, seg, acc, pas });
    if (forces.ok) {
      let ends = forces.discomfort, stretch = 0; const u = elastic ? [...forces.u] : null; // (discomfort = the end of range terms)
      if (u && forces.shares && !inCost) u.push(...forces.shares);
      if (inCost) {
        const m = passiveMoments(body, Q, { strength, scale: inCost, known: passive === 'measured' ? pas : null });
        ends = m.discomfort; for (const q of m.moments) stretch += (q.m / q.max) ** 2; if (u) u.push(...m.shares, ...m.moments.map((q) => q.m / q.max));
      }
      for (const n of ['lf', 'rf']) if (P.ang[n]) { const [x, y] = tiltOf(P, n); ends += x ** 2 + y ** 2; if (u) u.push(x, y); }
      for (const n of hooked) { const [x, y] = wristOf(P, n); ends += x ** 2 + y ** 2; if (u) u.push(x, y); }
      const shift = SHIFT * (Math.min(1, P.shift) / SHIFT_UNIT) ** 2;
      const q = neck ? neckCost(body, P, seg) : null, nk = q ? q.cost : 0;
      if (u) { limits.set('equilibrium', forces.unbalance); if (q) u.push(...q.u); u.push(Math.sqrt(shift)); return { cost: forces.effort + ends + stretch + nk + shift, ok: !bad && forces.unbalance <= 0, limits, P, u, f: forces.f, slack: forces.slack, missed: forces.missed }; }
      const weak = light ? null : [...forces.tooWeak, ...(q ? q.tooWeak : [])]; // joints that need more than 100 % whatever the division over the contacts
      return { cost: forces.effort + ends + stretch + nk + shift, ok: !bad, can: light ? undefined : !bad && !weak.length, tooWeak: weak, limits, P, forces, parts: { joints: forces.joints, hands: forces.hands, stretch, ends, neck: nk, shift } };
    }
    if (open) return { cost: Infinity, ok: false, limits, P };
    for (const [relax, base] of RELAX) {
      const q = solveForces(body, massPose(P), contacts, { curves: true, strength, relax });
      if (q.ok) return { cost: base + Math.min(90, q.effort), ok: false, limits, P };
    }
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
        P = only ? turnLimb(S, y, base.P, only) : stancePose(S, y); limits = limitsOf(S, P, shape, role, Infinity, only); const mp = held(P), r = solveNear(system, near, body, mp, segmentsOf(body, mp), { passive: inBalance, strength }, only);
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
  let ctx; const slopes = (v, e, opt) => {
    if (ctx === undefined) { ctx = null; if (passive === 'measured' && legs === 1 && assumed === 1 && canSlope(S) && shape.deepestAt) { const g = geometryOf(contacts, null, segmentsOf(body, massPose(e.P)).M * G, 1); if (!g.must.length && !g.never.length) ctx = { S, body, strength, shape, scale: SC, tilt: FOOT_TILT, twistEnd, geometry: g, neck, heelMax: HEEL_MAX, skin: SKIN, near: NEAR, hooked, wrist: HOOK_WRIST, leanAt: turns ? leanAt : -1, fist: fistPoints, names: { LN, wn, hn, plan: (P) => planFor(S.body, P) } }; } }
    const q = ctx && e && e.f ? slopesOf(ctx, v, e, opt) : null;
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
