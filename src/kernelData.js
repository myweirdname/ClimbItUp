// Puts the numbers of the pose calculation in the memory of the kernel (kernel/data.ts, same order). Nothing is decided here: every number comes from the file that has its source.
//   constants(q)   thicknesses, choices of the cost: once · useJoints(J)  tendons: once, ends of the ranges: when a body with another table is asked for
//   useBody(q)     skeleton, masses, strength, skin: when another body is asked for
//   useProblem(q)  one situation: frame, holds, typical steps
//   useContacts(q), useWay(w)  what the forces of a problem need · useParts, useNeck  a body that no kernel made (tests, a body in motion)
//   usePose(P, v)  a pose that was made by stancePose.js (nothing to do when it is still there) · useNumbers(v) only its numbers · takePose(ctx, v) → the pose as an object
// LIMITS: the names of all limits with their number in the kernel (kernel/slopes.ts)
import { field } from './shoulder.js';
import * as Same from './sameMath.js';
import { STANDARD, jointsFor } from './anatomy.js';
import { DE_LEVA, HEAD_UP, HAND_AT, FOOT_AT, lumbarFraction, lerp, cross, mul } from './body/mass.js';
import { SILDER, SILDER_END, TRUNK, TRUNK_END, AT_NORM, AT_EXTREME, ELBOW_END } from './body/passive.js';
import { curveOf, AT130, ELBOW_OWN, ELBOW_STEP, BACK } from './body/strengthCurves.js';
import { K, LAYOUT as L, view, at } from './kernel.js';
import { placed } from './kernelWall.js';

const D = Math.PI / 180;
const SOLE = 37.1; // degrees between the line ankle - ball and the sole of a body without a measured shoe: as Erika [assumption]
export const LIMBS = ['lh', 'rh', 'lf', 'rf'], isMale = (body) => body.sex === 'male';
export const NECK_MAX = { female: { ext: 21, flex: 15, lat: 16, rot: 6 }, male: { ext: 52, flex: 30, lat: 36, rot: 15 } }; // N·m about the base of the neck, Vasavada et al. 2001 (Spine 26:1904, abstract; 5 women, 11 men)

// ---- constants ----
const flat = (o, keys) => keys.flatMap((k) => o[k]);
let known = false, joints = null; // the numbers of the joints and tendons themselves: also needed without a stance (body/flatStatics.js, body/passive.js)
// J = the ends of the ranges of the body that is asked for (anatomy.js jointsFor); they are only written again when it is another body than the last one. The tendons are the same for everybody
export function useJoints(J = STANDARD) {
  if (joints === J) return; const F = view(), o = at(K.CB), put = (i, list) => F.set(list, o + i); if (joints) { bodyNow = null; K.forgetPose(); } joints = J; // (what is in the kernel of a pose or a body belongs to the old table)
  const { lim, lithe, tilt, ends, hook, toes } = J, H = lim.hip, S = lim.shoulder, A = lim.ankle;
  put(L.SPINE, flat(lim.spine, ['flex', 'ext', 'lat', 'rot'])); put(L.NECK, flat(lim.neck, ['flex', 'ext', 'lat', 'rot'])); put(L.SHOULDER, flat(S, ['er0', 'er90', 'erUp', 'ir0', 'ir90', 'ir150', 'ext0', 'ext90', 'ext150', 'cross', 'crossUp'])); put(L.ELBOW, lim.elbow.flex); put(L.FOREARM, flat(lim.forearm, ['pro', 'sup'])); put(L.WRIST, flat(lim.wrist, ['flex', 'ext', 'rad', 'uln']));
  put(L.HIP, flat(H, ['flex', 'ext', 'slr', 'abd0', 'abd90', 'add0', 'add90', 'ir0', 'ir90', 'er0', 'er90'])); put(L.KNEE, flat(lim.knee, ['flex', 'ir', 'er'])); put(L.ANKLE, flat(A, ['dorsiStraight', 'dorsiBent', 'plantar', 'yawIn'])); put(L.YAW_OUT, A.yawOut); put(L.TILT, [...tilt.inv, ...tilt.ev]); put(L.HOOKW, [...hook.back, ...hook.palm]); put(L.TOES_OUT, toes);
  put(L.LITHE, [...lithe.hipFlex, ...lithe.hipExt, ...lithe.knee, ...lithe.plantar, ...lithe.elbow, ...lithe.pro, lithe.sides, lithe.most, lithe.degrees, ...ends]); put(L.SLR, [H.slrSlope, ELBOW_END]);
  if (known) return; known = true; new Int8Array(K.memory.buffer, K.SHOULDER_FIELD.value ?? K.SHOULDER_FIELD, field.length).set(field); const flex = curveOf('female', 'elbow.flex').cubic, ext = curveOf('female', 'elbow.ext').cubic; // (the elbow curves are the same for everybody)
  put(L.SILDER, flat(SILDER, ['RF', 'HAM', 'GAS', 'HF', 'HE', 'KF', 'KE', 'PF'])); put(L.SILDER_END, flat(SILDER_END, ['HAM', 'RF', 'GAS', 'HF', 'HE', 'KF', 'KE', 'PF'])); const dirs = ['flex', 'ext', 'lat', 'rot']; put(L.TRUNK, dirs.flatMap((d) => [TRUNK[d].a, TRUNK[d].b])); put(L.TRUNK_END, flat(TRUNK_END, dirs));
  [flex, ext].forEach((c, i) => put(L.CUBIC + 8 * i, [...c.k, ...c.range, c.top])); put(L.ELBOW_OWN, [AT130, ELBOW_OWN, ELBOW_STEP]); put(L.BACKS, [BACK.flexed, BACK.extended, BACK.range, BACK.end]);
  put(L.AT_NORM, [AT_NORM, AT_EXTREME / AT_NORM, HAND_AT, FOOT_AT]); F[o + L.HEAD_UP] = HEAD_UP;
}
export function constants({ HOLLOW_TWIST, EYES, NECK_SHARE, HEEL_MAX, SOLE_LOW, SKIN, NEAR, SHIFT, SHIFT_UNIT, NEAR_HOLD, HOLD_HIT, HAND_LENGTH, CORE, THIGH_TOP, DENT, DUO, FIST, FREE_FOOT }) {
  useJoints(); const F = view(), o = at(K.CB), put = (i, list) => F.set(list, o + i);
  put(L.HOLLOW, [HOLLOW_TWIST, EYES, NECK_SHARE]); put(L.HEEL_MAX, [HEEL_MAX, SKIN, NEAR]); put(L.SHIFT, [SHIFT, SHIFT_UNIT, NEAR_HOLD, HOLD_HIT, HAND_LENGTH, SOLE_LOW]);
  put(L.CORE, flat(CORE, ['thigh', 'shin', 'upperArm', 'forearm', 'foot'])); put(L.DENT, flat(DENT, ['armTorso', 'thighTorso', 'thighs', 'armLeg', 'rest'])); put(L.DUO, [...DUO.hand, ...DUO.shoe.flat()]); put(L.FIST, FIST.flatMap((q) => [q[0], q[1], q[2], q[3] || 0])); put(L.FREE_FOOT, FREE_FOOT); put(L.THIGH_TOP, [THIGH_TOP.from, THIGH_TOP.to, THIGH_TOP.less]);
}

// ---- the body ----
// the balls of torso and head: [bone, side (-1 left, 1 right, 0 middle)] each; a body without the three pieces of the back has none (stancePose.js torsoOf)
export const shapeOf = (B) => (B.torso.seg?.length === 3 ? B.shape || [] : []);
const room = (n, most, what) => { if (n > most) throw new Error(`kernelData: more than ${most} ${what}`); return n; };
let bodyNow = null, strengthNow = null, sexNow = null, listsNow = null; const shoed = () => listsNow.shoe;
// what the muscles and the neck can give, by angle: of the body of a stance, or of any other one (then the skeleton that is in the kernel is written again when it is needed)
function useStrength(body, S) {
  const sex = isMale(body) ? 'male' : 'female'; if (strengthNow === S && sexNow === sex) return; strengthNow = S; sexNow = sex; bodyNow = null; const F = view(), o = at(K.BD), put = (i, list) => F.set(list, o + i), N = NECK_MAX[sex];
  const { hip: h, knee: k, ankle: a, trunk: b, shoulder: s, elbow: e } = S; put(L.STRONG, [h.flex, h.ext, h.abd, h.add, h.ir, h.er, k.flex, k.ext, a.plantar, a.dorsi, b.flex, b.ext, b.lat, b.rot, s.flex, s.ext, s.abd, s.add, s.ir, s.er, e.flex, e.ext]); put(L.NECKMAX, [N.ext, N.flex, N.lat, N.rot]); put(L.TURN_STRONG, [a.turn]);
  put(L.CURVE, ['hip.flex', 'hip.ext', 'knee.flex', 'knee.ext', 'ankle.plantar', 'ankle.dorsi'].flatMap((key) => { const q = curveOf(body.sex, key); return [...q.c, q.low, q.high]; }));
}
// bones: skeleton as in a situation (only lengths and torso are enough for a pose; without zero, rest and thick its angles and limits mean nothing) · body: masses, sex (bodies.js) · shoe { front, points, pitch } or null · hull, plan: skin and its links (bodyPlan.js)
export function useBody({ bones: B, body, strength: S, shoe, hull, plan }) {
  useJoints(jointsFor(B)); if (bodyNow === B && strengthNow === S) return; useStrength(body, S); bodyNow = B; K.forgetPose(); const F = view(), o = at(K.BD), put = (i, list) => F.set(list, o + i), T = B.torso, t = B.thick, rest = B.rest || { lh: [], rh: [] }, sex = isMale(body) ? 'male' : 'female', M = DE_LEVA[sex];
  put(L.LEN, LIMBS.flatMap((n) => (n[1] === 'h' ? B.arm : B.leg)[n])); put(L.FOOTLEN, [B.foot, isMale(body) ? 1 : 0, body.mass]); put(L.REST, [...rest.lh, ...rest.rh]); put(L.ZERO, LIMBS.flatMap((n) => { const z = B.zero?.[n] || {}; return n[1] === 'h' ? [z.rot, z.pro, z.wflex, z.wdev] : [z.rot, z.krot, z.fyaw, z.dorsi]; }));
  put(L.SEG, (T.seg || []).flat()); F[o + L.NSEG] = room((T.seg || []).length, 3, 'bones of the back'); put(L.TSH, [...T.sh.l, ...T.sh.r]); put(L.THIP, [...T.hip.l, ...T.hip.r]); put(L.THEAD, T.head); if (T.neck) put(L.TNECK, T.neck); put(L.TCHEST, T.chest); F[o + L.HASNECK] = T.neck ? 1 : 0; const mid = (q) => [(q.r[0] + q.l[0]) / 2, (q.r[1] + q.l[1]) / 2, (q.r[2] + q.l[2]) / 2]; put(L.TL0, lerp(mid(T.sh), mid(T.hip), lumbarFraction(B.sex))); // the lumbar joint, fixed to the pelvis (mass.js)
  if (t) put(L.THICK, [...t.upperArm, ...t.forearm, ...t.thigh, ...t.shin, t.torso, t.chest, t.head]); 
  put(L.LEVA, [...M.head, ...M.upt, ...M.mpt, ...M.lpt, ...M.upperArm, ...M.forearm, ...M.hand, ...M.thigh, ...M.shank, ...M.foot, M.trunkLen.upt / (M.trunkLen.upt + M.trunkLen.mpt), lumbarFraction(body.sex), isMale(body) ? 0.0694 : 0.0668]);
  const shape = shapeOf(B).flatMap(([i, x, y, z, r]) => (x ? [-1, 1] : [0]).map((s) => [i, s * x, y, z, r, s])), balls = hull ? hull.balls : [];
  put(L.NSHAPE, [room(shape.length, 16, 'balls'), room(balls.length, 40, 'balls of the skin'), room(plan ? plan.balls.length : 0, 64, 'balls'), room(plan ? plan.links.length : 0, 94, 'links')]); put(L.KNEES, plan?.knee ? [plan.knee.lf, plan.knee.rf] : [-1, -1]); put(L.NPOINT, [room(shoe ? shoe.points.length : 0, 256, 'points of the shoe'), room(shoe ? shoe.front.length : 0, 32, 'points of the sole')]); const pitch = (shoe ? shoe.pitch : SOLE) * D; put(L.PITCH, [Same.cos(pitch), Same.sin(pitch)]);
  listsNow = { shoe: !!shoe, balls: shape.map(([bone, , , , r, side]) => ({ bone, side, r })), skin: balls.map((q) => ({ side: q.side, limb: q.limb, r: q.r })) };
  F.set(shape.flat(), at(K.BSHAPE)); balls.forEach((q, i) => { room(q.bones.length, 2, 'bones of a ball'); F.set([q.r, q.limb ? LIMBS.indexOf(q.limb) : -1, q.share, ...(q.leg || [0, 0, 0]), q.bones.length, ...q.bones.flatMap(([k, p, s]) => [k, ...p, s])], at(K.BHULL) + 18 * i); });
  if (plan && plan.balls.length) { F.set(plan.balls.flatMap((q) => [q.list === 'hull' ? 1 : 0, q.i]), at(K.BSKIN)); F.set(plan.links.flatMap((q) => [q.a, q.b]), at(K.BLINK)); } if (shoe) { F.set(shoe.points.flatMap((q) => q.slice(0, 3)), at(K.BPOINT)); F.set(shoe.front.flatMap((q) => q.slice(0, 2)), at(K.BFRONT)); }
}

// ---- the problem ----
let problemNow = null, holdsNow = null;
const NOWHERE = [0, 0, 0], ANY = [NaN, NaN], put3 = (F, q, p) => { F[q] = p[0]; F[q + 1] = p[1]; F[q + 2] = p[2]; };
function limbRow(F, q, c) { const nudge = c.nudge || ANY; F[q] = 1; F[q + 1] = c.loose ? 1 : 0; F[q + 2] = c.free ?? NaN; F[q + 3] = c.room ?? NaN; F[q + 4] = c.lean ?? NaN; F[q + 5] = nudge[0]; F[q + 6] = nudge[1]; F[q + 7] = c.spare || 0; F[q + 23] = c.sole ? c.sole.way : NaN; if (c.sole) c.sole.on.forEach((h, i) => limbRow(F, at(K.SOLE_ON) + 32 * i, h)); put3(F, q + 8, c.p); put3(F, q + 11, c.side); put3(F, q + 14, c.up); put3(F, q + 17, c.out); put3(F, q + 20, c.wrist || NOWHERE); }
export const useSpot = (c) => limbRow(view(), at(K.SPOT), c); // a hold that is no hold of the situation
// A path goes from one situation to the next and back many times: from the second time on its numbers are kept as they lie in the kernel (`laid`), with the two holds of a foot in the air
const LAID = 224, SOLES = 64;
// situation S (stanceCost.js makeProblem), shape = the wall with its crash pad
export function useProblem(ctx) {
  const { S, shape, scale, leanAt, neck, hooked, role } = ctx; useBody(ctx.forBody); const { w, floor } = placed(shape), F = view(), o = at(K.PB); F[o + L.WALL] = w; F[o + L.FLOOR] = floor; if (problemNow === ctx) return; const m = at(K.MEMO); if (problemNow) (problemNow.memo ||= new Float64Array(64)).set(F.subarray(m, m + 64)); if (ctx.memo) F.set(ctx.memo, m); else F.fill(0, m, m + 64); problemNow = ctx; // (memo: what was found last for this situation, kernel/pose.ts)
  const O = S.obstacles || []; if (ctx.laid) { F.set(ctx.laid, o); if (ctx.soles) F.set(ctx.soles, at(K.SOLE_ON)); F[o + L.WALL] = w; F[o + L.FLOOR] = floor; useHolds(F, O); return; }
  const put = (i, list) => F.set(list, o + i), G = S.frame;
  F[o + L.N_] = scale.length; F[o + L.LEANAT] = leanAt; F[o + L.HASNECKCOST] = neck ? 1 : 0; put(L.LOOK, S.look ? [1, ...S.look] : [0]); put(L.LOOKTO, S.lookTo ? [1, ...S.lookTo[0], S.lookTo[1]] : [0, 0, 0, 0, 0]); put(L.HOOKED, ['lh', 'rh'].map((n) => (hooked.includes(n) ? 1 : 0))); put(L.DUOS, ['h', 'f'].map((k) => ((S.duo || '').includes(k) ? 1 : 0)));
  put(L.FO, [...G.o, ...G.u, ...G.v, ...G.n]); F.fill(0, o + L.SCALE, o + L.SCALE + 24); put(L.SCALE, scale); if (scale.length > 24 || O.length > 4096) throw new Error('kernelData: more than 24 numbers or 4096 holds');
  put(L.STAND, ['lf', 'rf'].flatMap((n) => { const q = S.stand?.[n]; return q ? [1, q.at, q.play] : [0, 0, 0]; })); F[o + L.CARRY] = S.carry ? 1 : 0; put(L.NEXT, role === "A'" ? [LIMBS.indexOf(S.next.n), ...S.next.at] : [-1, 0, 0, 0]); F[o + L.HASDEPTH] = shape.depth ? 1 : 0;
  for (let i = 0; i < 4; i++) { const c = S.limbs[LIMBS[i]], q = o + L.LIMB + 32 * i; if (c) limbRow(F, q, c); else F[q] = 0; }
  F[o + L.BARE] = S.wall ? 1 : 0; F[o + L.LEANV] = S.leanAt ?? 17; put(L.CARRIES, S.carry ? [LIMBS.indexOf(S.carry[0]), LIMBS.indexOf(S.carry[1])] : [-1, -1]); put(L.SLOTS, ['lf', 'rf'].flatMap((n, i) => S.slots?.[n] || [11 + i, 13 + i, 15 + i])); // (places of the numbers of a free leg: legSlots in stancePose.js)
  F[o + L.NOB] = O.length; useHolds(F, O); if (ctx.met) { ctx.laid = F.slice(o, o + LAID); if (LIMBS.some((n) => S.limbs[n]?.sole)) ctx.soles = F.slice(at(K.SOLE_ON), at(K.SOLE_ON) + SOLES); } ctx.met = true;
}
const HELD = new WeakMap(); // list of holds → its numbers in the kernel
function useHolds(F, O) {
  if (holdsNow === O) return; holdsNow = O; let q = HELD.get(O); if (!q) { HELD.set(O, q = new Float64Array(6 * O.length)); O.forEach((h, i) => q.set([...h.p, h.r, LIMBS.reduce((m, n, k) => m | (h.own?.includes(n) ? 1 << k : 0), 0)], 6 * i)); } F.set(q, at(K.OB));
}

// ---- the pose ----
const AXES = ['r', 'u', 'f'], ARM = ['behind', 'elev', 'cross', 'rot', 'eflex', 'pro', 'wflex', 'wdev'], LEG = ['flex', 'abd', 'rot', 'kflex', 'yaw', 'dorsi', 'inv'];
const AXIS = [['sh', 'el', 'wr', 'grip', 'elAxis', 'elAnt'], ['hip', 'kn', 'an', 'toe', 'knAxis', 'knAnt']]; let poseNow = null; // (the pose that is in the kernel now: it is not written again)
export function useNumbers(v, turn = null) { if (v.length > 24) throw new Error('kernelData: more than 24 numbers'); const F = view(), o = at(K.PS); for (let i = 0; i < v.length; i++) F[o + L.O_V + i] = v[i]; F[o + L.O_NV] = v.length; if (turn) { F[o + L.O_TURN] = turn[0]; F[o + L.O_TURN + 1] = turn[1]; } }
// The pose in the kernel as an object (its parts are only read: whoever changes one makes a new object)
const three = (F, q) => [F[q], F[q + 1], F[q + 2]], axesAt = (F, q) => ({ r: three(F, q), u: three(F, q + 3), f: three(F, q + 6) }), trunkAt = (F, q) => ({ flex: F[q], lat: F[q + 1], rot: F[q + 2] });
class Pose {
  constructor(F, o, v, neck) {
    const looked = F[o + L.O_LOOKED] !== 0, a3 = (i) => three(F, o + i); this.v = v; this.miss = F[o + L.O_MISS]; this.look = looked ? { k: a3(L.O_LOOKK), a: F[o + L.O_LOOKA] } : null; this.turn = neck ? [F[o + L.O_TURN], F[o + L.O_TURN + 1]] : undefined;
    this.pelvis = axesAt(F, o + L.O_PELVIS); this.chest = axesAt(F, o + L.O_CHEST); this.skull = looked ? axesAt(F, o + L.O_SKULL) : this.chest; this.X = a3(L.O_X); this.lumbar = a3(L.O_LUMBAR); this.chestPt = a3(L.O_CHESTPT); this.head = a3(L.O_HEAD); this.neck = neck ? a3(L.O_NECK) : undefined; this.supr = a3(L.O_SUPR);
    this.sh = {}; this.el = {}; this.wr = {}; this.grip = {}; this.hip = {}; this.kn = {}; this.an = {}; this.toe = {}; this.elAxis = {}; this.knAxis = {}; this.elAnt = {}; this.knAnt = {}; this.ang = neck ? { neck: trunkAt(F, o + L.O_NECKANG) } : {}; this.footAx = {}; this.on = {}; this.handAx = {}; this.bend = undefined; this.lag = undefined;
    this.shift = F[o + L.O_SHIFT]; this.off = F[o + L.O_OFF]; this.xy = [F[o + L.O_XY], F[o + L.O_XY + 1]]; this.aim = neck ? { h: a3(L.O_AIMH), of: a3(L.O_AIMOF), head: a3(L.O_AIMHEAD) } : null;
    const { balls, skin } = this.lists = listsNow, nb = 3 * balls.length, n = nb + 3 * skin.length, c = this.balls = new Array(n), p = o + L.O_SHAPE, q = o + L.O_HULL - nb; for (let i = 0; i < nb; i++) c[i] = F[p + i]; for (let i = nb; i < n; i++) c[i] = F[q + i];
  }
  // the balls of torso and head, and of the skin: only made for who asks (drawing, tests); `balls` = their places, one after the other
  get shape() { return this.lists.balls.map((q, i) => ({ bone: q.bone, side: q.side, c: this.balls.slice(3 * i, 3 * i + 3), r: q.r })); }
  get hull() { const n = this.lists.balls.length; return this.lists.skin.map((q, i) => ({ side: q.side, limb: q.limb, c: this.balls.slice(3 * (n + i), 3 * (n + i) + 3), r: q.r })); }
}
export function takePose({ S }, v) {
  const F = view(), o = at(K.PS), a3 = (i) => three(F, o + i), P = new Pose(F, o, v, !!S.body.torso.neck);
  for (let i = 0; i < 4; i++) {
    const n = LIMBS[i], hand = i < 2, c = S.limbs[n], [root, mid, end, tip, axis, ant] = AXIS[hand ? 0 : 1], q = o + L.O_ANG + 9 * i, j = 3 * i; P[root][n] = a3(L.O_ROOT + j); P[mid][n] = a3(L.O_MID + j); P[end][n] = a3(L.O_END + j); P[tip][n] = a3(L.O_TIP + j); P[axis][n] = a3(L.O_AXIS + j); P[ant][n] = a3(L.O_ANT + j); if (c && c.loose) P.lag = F[o + L.O_LAG];
    if (hand) { if (c) P.ang[n] = { behind: F[q], elev: F[q + 1], cross: F[q + 2], rot: F[q + 3], eflex: F[q + 4], pro: F[q + 5], wflex: F[q + 6], wdev: F[q + 7] }; const h = L.O_HANDAX + 18 * i; if (F[o + h] !== 0) P.handAx[n] = { ...c, p: a3(h + 3), side: a3(h + 6), up: a3(h + 9), out: a3(h + 12), wrist: a3(h + 15), part: F[o + h + 2] }; continue; }
    P.ang[n] = { flex: F[q], abd: F[q + 1], rot: F[q + 2], kflex: F[q + 3], yaw: F[q + 4], dorsi: F[q + 5], inv: F[q + 6] }; const k = L.O_FOOT + 12 * (i - 2), u = o + L.O_ON + 2 * (i - 2); P.footAx[n] = shoed() ? { t: a3(k), r: a3(k + 3), sole: a3(k + 6), up: a3(k + 9) } : { t: a3(k), r: a3(k + 3) }; if (c) P.on[n] = [F[u], F[u + 1]]; if (F[o + L.O_HASBEND + i - 2] !== 0) P.bend = { ...P.bend, [n]: F[o + L.O_BEND + i - 2] };
  }
  P.ang.spine = trunkAt(F, o + L.O_SPINE); return poseNow = P;
}
export function takeTorso() { poseNow = null; const F = view(), o = at(K.PS), r = (i) => three(F, o + L.O_ROOT + 3 * i); return { X: three(F, o + L.O_X), lh: r(0), rh: r(1), lf: r(2), rf: r(3) }; } // hip bone, shoulders, hip joints
export function takeFoot(n) { poseNow = null; const F = view(), o = at(K.PS), a3 = (i) => [F[o + i], F[o + i + 1], F[o + i + 2]], j = 3 * LIMBS.indexOf(n); return [a3(L.O_END + j), a3(L.O_TIP + j)]; } // ankle, ball
// Angles of one limb by itself: A = axes of pelvis or chest, dirs as DIRS in kernel/pose.ts
export function limbAngles(n, A, dirs, zero, rest = null) {
  const F = view(), i = LIMBS.indexOf(n), hand = i < 2, o = at(K.PS) + (hand ? L.O_CHEST : L.O_PELVIS), b = at(K.BD), q = at(K.PS) + L.O_ANG + 9 * i; bodyNow = poseNow = null; F.set([...A.r, ...A.u, ...A.f], o); F.set(zero, b + L.ZERO + 4 * i); if (rest) F.set(rest, b + L.REST + 3 * i); F.set(dirs.flat(), at(K.DIRS)); K.angles(i); // (a leg: hip and knee only, the angles of a foot need its sole)
  return Object.fromEntries((hand ? ARM : LEG.slice(0, 4)).map((k, j) => [k, F[q + j]]));
}
export function usePose(P, v = P.v) {
  useNumbers(v); if (P === poseNow) return; poseNow = P;
  const F = view(), o = at(K.PS), v3 = (i, p) => { const q = o + i; F[q] = p[0]; F[q + 1] = p[1]; F[q + 2] = p[2]; }, axes = (i, A) => { v3(i, A.r); v3(i + 3, A.u); v3(i + 6, A.f); };
  axes(L.O_PELVIS, P.pelvis); axes(L.O_CHEST, P.chest); axes(L.O_SKULL, P.skull); v3(L.O_X, P.X); v3(L.O_LUMBAR, P.lumbar); v3(L.O_CHESTPT, P.chestPt); v3(L.O_HEAD, P.head); if (P.neck) v3(L.O_NECK, P.neck); v3(L.O_SUPR, P.supr);
  F[o + L.O_MISS] = P.miss; F[o + L.O_SHIFT] = P.shift; F[o + L.O_OFF] = P.off; F[o + L.O_LAG] = P.lag || 0; F[o + L.O_XY] = P.xy[0]; F[o + L.O_XY + 1] = P.xy[1]; F[o + L.O_LOOKED] = P.look ? 1 : 0; if (P.look) { v3(L.O_LOOKK, P.look.k); F[o + L.O_LOOKA] = P.look.a; } if (P.turn) { F[o + L.O_TURN] = P.turn[0]; F[o + L.O_TURN + 1] = P.turn[1]; } if (P.aim) { v3(L.O_AIMH, P.aim.h); v3(L.O_AIMOF, P.aim.of); v3(L.O_AIMHEAD, P.aim.head); } const { spine: sp, neck: nk } = P.ang; F[o + L.O_SPINE] = sp.flex; F[o + L.O_SPINE + 1] = sp.lat; F[o + L.O_SPINE + 2] = sp.rot; if (nk) { F[o + L.O_NECKANG] = nk.flex; F[o + L.O_NECKANG + 1] = nk.lat; F[o + L.O_NECKANG + 2] = nk.rot; }
  for (let i = 0; i < 4; i++) {
    const n = LIMBS[i], hand = i < 2, a = P.ang[n], q = o + L.O_ANG + 9 * i, names = hand ? ARM : LEG; v3(L.O_ROOT + 3 * i, (hand ? P.sh : P.hip)[n]); v3(L.O_MID + 3 * i, (hand ? P.el : P.kn)[n]); v3(L.O_END + 3 * i, (hand ? P.wr : P.an)[n]); v3(L.O_TIP + 3 * i, (hand ? P.grip : P.toe)[n]); if (P.elAnt) { v3(L.O_AXIS + 3 * i, (hand ? P.elAxis : P.knAxis)[n]); v3(L.O_ANT + 3 * i, (hand ? P.elAnt : P.knAnt)[n]); } F[o + L.O_HASANG + i] = a ? 1 : 0; if (a) for (let k = 0; k < names.length; k++) F[q + k] = a[names[k]];
    if (hand) { const H = P.handAx?.[n], h = L.O_HANDAX + 18 * i; F[o + h] = H ? 1 : 0; if (H) { F[o + h + 1] = H.lean; F[o + h + 2] = H.part; v3(h + 3, H.p); v3(h + 6, H.side); v3(h + 9, H.up); v3(h + 12, H.out); v3(h + 15, H.wrist); } }
    else { const A = P.footAx[n], h = L.O_FOOT + 12 * (i - 2), on = P.on[n]; v3(h, A.t); v3(h + 3, A.r); if (A.sole) { v3(h + 6, A.sole); v3(h + 9, A.up); } F[o + L.O_ON + 2 * (i - 2)] = on ? on[0] : 0; F[o + L.O_ON + 2 * (i - 2) + 1] = on ? on[1] : 0; const b = P.bend?.[n]; F[o + L.O_HASBEND + i - 2] = b === undefined ? 0 : 1; F[o + L.O_BEND + i - 2] = b; }
  }
  const c = P.balls, nb = 3 * P.lists.balls.length; for (let i = 0; i < nb; i++) F[o + L.O_SHAPE + i] = c[i]; for (let i = nb; i < c.length; i++) F[o + L.O_HULL + i - nb] = c[i];
}
// ---- the forces ----
// The contacts and what they allow (flatStatics.js geometryOf): the same for every pose of a problem. weight = that of the slopes (kernel/poseForces.ts)
let contactsNow = null;
export function useContacts(q, weight) {
  if (contactsNow === q) return; contactsNow = q; const F = view(), c = at(K.CF); F.set(q.Z, L.ZZ); F.set(q.H0, L.HH); F.set(q.iqC, L.IQ); F.set(q.eu, L.EU); F.set(q.ex, L.EX); F.set(q.ez, L.EZ); F.set(q.fx, L.FX); F.set(q.fz, L.FZ); F.set(q.gx, L.GX); F.set(q.gz, L.GZ); F[L.OO] = q.o[0]; F[L.OO + 2] = q.o[2];
  q.C.forEach((k, i) => { F.set(k.p, L.CP + 3 * i); F[L.CH + i] = k.hand && k.fmax ? k.fref : 0; F[c + L.F_LIMB + i] = LIMBS.indexOf(k.limb); }); for (let k = 0; k < 4; k++) F[L.PL + k] = q.C.findIndex((x) => x.limb === LIMBS[k]);
  for (let h = 0; h < 2; h++) { const i = F[L.PL + 2 + h], k = i < 0 ? null : q.C[i].shoe, o = L.HO + 8 * h; F[o] = k ? i : -1; if (k) F.set([k.arm, q.C[i].mu, Same.cos(k.bend), Same.sin(k.bend)], o + 1); F[o + 5] = k ? k.max / weight : 1; F[o + 6] = k ? k.max / q.W : 1; F[o + 7] = k ? q.C[i].mu * q.relax : 0; } // sole and bent toes of a foot (kernel/soles.ts)
  F.set([q.n, q.nf, q.m, q.C.length, q.hooks, q.must.length, q.never.length], c); F.set(q.fu, c + L.F_FU); F.set(q.gu, c + L.F_GU); q.must.forEach((b, i) => F.set(b, c + L.F_MUSTS + 3 * i)); q.never.forEach((b, i) => F.set(b, c + L.F_NEVERS + 3 * i));
}
// Tendons and ends of the ranges: which carry and which cost (body/passive.js). a, b = { legs, assumed, part, costs } or false → 10 numbers for useWay
const PARTS = { all: 0, within: 1, beyond: 2 }, one = (s) => [s.legs ?? 1, s.assumed ?? 1, PARTS[s.part ?? 'all']];
export function wayOf(a, b) { const [l, x, p] = one(a || b || {}), [, y, q] = one(b || {}); return Float64Array.of(a ? 1 : 0, l, x, p, 0, b ? (b.costs ? 2 : 1) : 0, q, y); }
export const useWay = (w) => view().set(w, at(K.WAY));
// A body that was not made by the kernel. P as in body/mass.js, seg = its parts (segmentsOf); only what the forces ask for
export function useParts(body, strength, P, seg) {
  useJoints(jointsFor(body)); useStrength(body, strength); poseNow = null; const F = view(), o = at(K.PS), v3 = (i, p) => { F[i] = p[0]; F[i + 1] = p[1]; F[i + 2] = p[2]; }, xyz = (p) => (p.x === undefined ? p : [p.x, p.y, p.z]), put = (i, p) => v3(o + i, xyz(p)), back = P.ang?.spine;
  if (seg) {
    for (const [i, A] of [[L.O_PELVIS, P.pelvis], [L.O_CHEST, P.chest]]) { put(i, A.r); put(i + 3, A.u); put(i + 6, A.f); } put(L.O_LUMBAR, P.lumbar); const p = P.pelvis, c = P.chest, side = [cross(mul(xyz(c.u), -1), xyz(c.f)), cross(xyz(p.u), xyz(p.f))]; // (side: when the pose has no axes of elbows and knees)
    LIMBS.forEach((n, i) => { const hand = i < 2, [root, mid, end, tip, axis] = AXIS[hand ? 0 : 1], j = 3 * i; put(L.O_ROOT + j, P[root][n]); put(L.O_MID + j, P[mid][n]); put(L.O_END + j, P[end][n]); put(L.O_TIP + j, P[tip][n]); put(L.O_AXIS + j, P[axis]?.[n] || side[hand ? 0 : 1]); const A = hand ? null : P.footAx?.[n]; if (A?.up) { put(L.O_FOOT + 12 * (i - 2) + 6, A.sole); put(L.O_FOOT + 12 * (i - 2) + 9, A.up); } });
    const m = at(K.SEG_M), c3 = at(K.SEG_C); seg.segs.forEach((q, i) => { F[m + i] = q.m; v3(c3 + 3 * i, q.com); }); v3(at(K.COM_AT), seg.com);
  }
  LIMBS.forEach((n, i) => { const a = P.ang?.[n], q = o + L.O_ANG + 9 * i, names = i < 2 ? ARM : LEG; F[o + L.O_HASANG + i] = a ? 1 : 0; if (a) for (let k = 0; k < names.length; k++) F[q + k] = a[names[k]]; }); if (back) { F[o + L.O_SPINE] = back.flex; F[o + L.O_SPINE + 1] = back.lat; F[o + L.O_SPINE + 2] = back.rot; }
  K.given(seg ? seg.M : 0, !!back);
}
// Moment of the head about the base of the neck. head = { m, com } (body/mass.js)
export function useNeck(body, strength, P, head) {
  useJoints(jointsFor(body)); useStrength(body, strength); poseNow = null; const F = view(), o = at(K.PS), a = P.ang.neck; F.set([...P.chest.r, ...P.chest.u, ...P.chest.f], o + L.O_CHEST); F.set(P.neck, o + L.O_NECK); F.set([a.flex, a.lat, a.rot], o + L.O_NECKANG); F[at(K.SEG_M) + 3] = head.m; F.set(head.com, at(K.SEG_C) + 9); K.neckOnly();
}
// ---- names of the limits ----
export const LEG_LIMITS = [' hip.flexion', ' hip.extension', ' hip.abduction', ' hip.adduction', ' hip.internalRotation', ' hip.externalRotation', ' knee.flexion', ' ankle.dorsiflexion', ' ankle.plantarflexion', ' foot in', ' foot out', ' foot tilt in', ' foot tilt out'];
export const ARM_LIMITS = [' shoulder a', ' shoulder b', ' shoulder.range', ' shoulder c', ' elbow.flexion', ' forearm.pronation', ' forearm.supination', ' wrist.flexion', ' wrist.extension', ' wrist.radial', ' wrist.ulnar', ' elbow end'];
const hands = (k) => ['lh ' + k, 'rh ' + k], feet = (k) => ['lf ' + k, 'rf ' + k];
const FIXED = [...['lh', 'rh'].flatMap((n) => ARM_LIMITS.map((k) => n + k)), ...['lf', 'rf'].flatMap((n) => LEG_LIMITS.map((k) => n + k)), ...feet('heel'), 'back.flexion', 'back.extension', 'back.lateral', 'back.twist', 'twist of a hollow back', 'neck.flexion', 'neck.extension', 'neck.lateral', 'neck.twist', 'equilibrium', 'miss',
  ...['knee wall', 'hip joint wall', 'ankle wall', 'shoe wall'].flatMap(feet), ...['elbow wall', 'shoulder wall', 'hand wall', 'hand below the wall', 'hand past upright', 'fingers wall'].flatMap(hands),
  ...['lh', 'rh'].flatMap((n) => [`own ${n} head`, `own ${n} torso`]), 'own arms', 'own hands', ...['lf', 'rf'].flatMap((n) => [`own ${n} thigh torso`, `own ${n} shin torso`, `own ${n} head`]), 'own thighs', 'own shins', 'own shoes', 'own lf shin rf thigh', 'own rf shin lf thigh', ...['lh', 'rh'].flatMap((a) => ['lf', 'rf'].map((f) => `own ${a} ${f}`)), ...['knee back', 'foot turned', 'toes wall'].flatMap(feet), 'two contacts', 'next hold', ...feet('foot rolled over'), 'flexibility of one person', ...feet('toes backward')];
// Of a body with these links of its skin: → { names: number → name, idOf(name) → its number, 4096 · part + hold + HOLD for a part of the body against a hold, or -1 }
export const HOLD = 1 << 20;
export function limitNames(plan) {
  const names = [...FIXED], parts = [...plan.links.map((q) => q.name), ...['lh', 'rh'].flatMap((n) => [`${n} upper arm`, `${n} forearm`]), ...['lf', 'rf'].flatMap((n) => [`${n} thigh`, `${n} shin`]), 'lf foot', 'rf foot'], ids = new Map(), holds = []; plan.wall.forEach((k, i) => { names[L.I_SKIN + i] = k; }); parts.forEach((k, i) => { names[L.I_PART + i] = `${k} wall`; });
  names.forEach((k, i) => ids.set(k, i)); return { names, idOf(k) { let i = ids.get(k); if (i === undefined) { const m = /^(.*) hold (\d+)$/.exec(k), j = m ? parts.indexOf(m[1]) : -1; ids.set(k, i = j < 0 ? -1 : HOLD + 4096 * j + +m[2]); } return i; }, holdName(h) { const j = h >> 12, i = h & 4095, a = holds[j] ||= []; return a[i] ||= `${parts[j]} hold ${i}`; } };
}
// The n limits that the kernel found last → Map(name → excess)
let ids = new Int32Array(0); const FREE = 8192; // (the most that one pose can have)
export function limitList(names, n) {
  const F = view(), o = at(K.LIM_X), out = new Map(); if (ids.buffer !== F.buffer) ids = new Int32Array(F.buffer, K.LIM_ID, FREE);
  for (let i = 0; i < n; i++) { const k = ids[i]; out.set(k < HOLD ? names.names[k] : names.holdName(k - HOLD), F[o + i]); } return out;
}
