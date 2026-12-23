// Step 1, part 3: what makes a stance possible (hard limits) and what it costs (physics). Not used by the game yet.
//
//   makeProblem(situation, role, { passive, scale, fmax }) → the `problem` that stanceSearch.js searches
//     situation  see stancePose.js · role 'rest' | 'R' | 'G' · passive 'balance' (default) | 'measured' | 'penalty'
//     scale      { legs, assumed } factors on the passive moments (Silder / [assumption]), fmax = factor on the hand capacity: sensitivity tests
//     neck       false = the neck costs nothing (only to measure what it does)
//
// HARD LIMITS (limits: Map(name → excess), ≤ 0 = fine; metres, or degrees / 100, so that 1 cm weighs as much as 1°):
//   miss: every limb reaches its hold · body not through the wall, not through a hold · joints within "extreme" (LIM in anatomy.js, coupled) ·
//   heel ≤ 45° · shoe not in the wall or the crash pad (its own hold it may touch) · body not through itself ('own …', selfLimits) · only two contacts carry: 'two contacts' (centre of mass above their line, solved in stancePose.js). And equilibrium inside the friction cones and the hand capacity (not a number: ok / not ok).
// ROLES, one cost: 'rest' = all contacts carry (a limb marked `loose` is in the air and is no contact). Letting go and grabbing are two stances with the same
//   carrying contacts (Bretl 2006), and the body may move between them:
//   'R' (release) = the limb of the next move (situation.next.n) is still on its hold but carries nothing. The situation is the one BEFORE the move.
//   'G' (grab)    = that limb is just on its new hold and carries nothing yet. The situation is the one AFTER the move (limbs[next.n] = the new hold).
//   In both the head looks at the new hold (next.at). In the result `ok` = limits kept and in equilibrium (what the search needs); `can` = also within the strength of
//   every joint: rules that ask "is this possible" read `can`, never `ok`.
//
// COST = Σ over the joint axes of statics.js (muscle moment / maximum)²  +  Σ over the carrying hands (|f| / fmax)²  +  end of range
//        +  neck  +  a tiny term for the slide of the hip bone (SHIFT; it only makes the 17 numbers unique)
//   maximum = strength.js, for the legs × the curve over the joint angle (strengthCurves.js). f = contact forces that make this sum smallest.
// NECK: Σ (moment of the weight of the head about the neck joint / strength)² on the three axes of the chest, + end of range. The same in every variant. The head
//   looks at the next hold (R, G) or at the middle of the carrying hands ('rest') [assumption], as far as the neck goes (stancePose.js): no free numbers.
// PASSIVE MOMENTS (tendons, ligaments, stretched muscles; passive.js), m_i on axis i. The variants differ ONLY in these axes: hip flexion /
//   abduction / rotation, knee flexion, ankle, shoulder rotation, trunk flexion / lateral.
//   'balance': they carry. muscle moment = needed moment − m_i; m_i has no cost of its own.
//   'penalty': they do not carry (decision 24). muscle moment = the whole needed moment; m_i costs (m_i / maximum muscle moment against it)², with
//              the maximum WITHOUT the angle curve (as in question A of the research).
//   'measured': only what was measured carries (legs in the sagittal plane, Silder); the [assumption] curves (hip sideways / rotation, end of
//              plantar flexion, shoulder rotation, trunk) cost as in 'penalty'. An assumption can then never make a pose cheaper.
//   So m_i is counted exactly once: in the equilibrium or in the cost, never in both (that would be the research's rejected 'both').
// END OF RANGE of the angles that passive.js does not give as a moment on a statics axis: forearm, wrist, foot turn, trunk rotation, arm behind /
//   across the body, elbow flexion, tilt of the foot: Σ share², share = 0.1 at the norm limit, 0.4 at the extreme limit [assumption]. The same in both variants. The needed
//   moment about those axes (trunk rotation, shoulder, elbow) is carried by muscle in both variants.
//
// NO EQUILIBRIUM: graded, never flat (a flat penalty made the search get lost): friction cones widened step by step, 400 / 500 / 600 / 700, else
//   1000. Broken limits: 10⁴ · (1 + Σ excess).
import * as THREE from './three.js';
import { LIM, bounds } from './anatomy.js';
import { BODIES } from './bodies.js';
import { SHOE } from './thickness.js';
import { wall, withFloor } from './wallShape.js';
import { stancePose, massPose, selfLimits, shoePoints } from './stancePose.js';
import { solveForces } from './body/fastStatics.js';
import { passiveMoments, genericShare, ELBOW_END } from './body/passive.js';
import { strengthOf, FMAX_BW, MU, G } from './body/strength.js';
import { add, sub, mul, dot, cross, len, lerp, segmentsOf } from './body/mass.js';

export { selfLimits };
export const COST_VERSION = 'step1-5.1'; // raise it when the cost of a given stance changes (stored with every saved stance)
const D = Math.PI / 180, LIMBS = ['lh', 'rh', 'lf', 'rf'];

// ---- choices (all metres unless said otherwise; the same as the research prototype) ----
const SKIN = 0.01; // knee, elbow (and hip bone, chest, head of a body without a measured shape): thickness + 1 cm from the wall [assumption; TOUCH in wallShape.js is 1 cm the other way]
const HIP_SOFT = 0.02; // the thigh is measured at its thickest: at the hip joint 2 cm may be pressed in [assumption]
const HOLD_HIT = 0.015; // a body part may touch a hold this deep (clear.js)
export const HEEL_MAX = 45; // degrees [assumption]: with one contact point and no toes, standing on tiptoe would be free
const NEAR = 0.1, NEAR_HOLD = 0.3; // beyond these distances the clearance along a segment / to a hold is not reported exactly / at all
const FMAX_TYPE = { jug: 'jug', top: 'jug', edge: 'ledge', crimp: 'crimp', sloper: 'sloper' }; // (as forceView.js) [assumption]
const INCUT = { jug: 1, top: 1 }; // these are cut in as far as the wall leans over (their top stays level); the others run along the wall [assumption]
// Friction a foot may use: climbing rubber slides at 0.76–1.14 and holds still at 0.97–1.21 (Elkington 2024, table 6). The lowest sliding value: a foot that slips a little
// holds again there. That climbers keep this margin is an [assumption]; without it a foot at the very edge of slipping cost nothing. (MU.foot in strength.js = 1.0.)
export const FOOT_GRIP = 0.76;
// Straightening the elbow, women: 36 (SEM 2) N·m (Pinter et al. 2010, 5 women, isometric, the source of the angle curve). strength.js has 47.9 for this body (Gonzalez, scaled).
// Taken as measured, not scaled to the body [assumption]; men keep strength.js.
const ELBOW_EXT = 36;
// Tilt of the foot against the shin, degrees [norm, extreme]: inversion (sole inward), eversion. Norm: AAOS 0–35 and 0–15. Extreme: women 42.1 ± 9.0 in total (50 women of 19-25, arthrometer, 4 N·m; PMC3070499), so
// mean + 2 SD = 60 against 50 for the norm, divided in the same proportion [assumption].
export const FOOT_TILT = { inv: [35, 42], ev: [15, 18] };
const SHIFT = 1e-4, SHIFT_UNIT = 0.06; // cost of 6 cm slide
const HEAD_LENGTH = 0.17; // m: head bone → crown (thickness.js SHAPE)
const RELAX = [[1.25, 400], [1.7, 500], [3, 600], [8, 700]]; // [cones × , penalty] when there is no equilibrium
const NOTHING = 1000;

// typical step of every number (metres, radians): the scale of the search
export const SCALE = [0.05, 0.06, 0.06, 15 * D, 6 * D, 8 * D, 8 * D, 6 * D, 8 * D, 20 * D, 20 * D, 20 * D, 20 * D, 25 * D, 25 * D, 8 * D, 8 * D];

// contact normal of a hand: along the panel, for a cut-in hold on an overhang turned into the wall by the angle of the overhang.
// c.tilt (degrees) and c.fmax (body weights) override the hold type.
export function holdNormal(c) {
  const over = Math.max(0, Math.asin(Math.max(-1, Math.min(1, -c.out[1]))) / D);
  const t = (c.tilt ?? (INCUT[c.type] ? over : 0)) * D;
  return add(mul(c.up, Math.cos(t)), mul(c.out, -Math.sin(t)));
}
function contactsOf(S, load, body, factor) {
  const W = body.mass * G;
  return load.map((n) => {
    const c = S.limbs[n];
    return n[1] === 'h'
      ? { limb: n, p: c.p, n: holdNormal(c), t1: c.side, mu: MU.hand, fmax: (c.fmax ?? FMAX_BW[FMAX_TYPE[c.type]]) * factor * W }
      : { limb: n, p: c.p, n: c.up, t1: c.side, mu: FOOT_GRIP };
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
function planOf(P) {
  const key = P.shape.length, count = {}, balls = P.shape.map((q) => ({ bone: q.bone, side: q.side, name: `${BONE[q.bone]} ${count[q.bone] = (count[q.bone] || 0) + 1}` }));
  balls.forEach((q, i) => { q.i = i; });
  return { key, wall: balls.map((q) => q.name + ' wall'), links: linksOf(balls).map(([a, b]) => ({ a: a.i, b: b.i, name: `${a.name}-${b.name}` })) };
}
const LN = Object.fromEntries(LIMBS.map((n) => [n, Object.fromEntries(['knee wall', 'hip joint wall', 'ankle wall', 'toes wall', 'shoe wall', 'foot tilt in', 'foot tilt out', 'elbow wall', 'shoulder wall', 'hand wall', 'foot in', 'foot out', 'heel', 'elbow end', 'upper arm', 'forearm', 'thigh', 'shin'].map((k) => [k, `${n} ${k}`]))]));
const JN = new Map(); const jn = (n, k) => { let m = JN.get(n); if (!m) JN.set(n, m = new Map()); let s = m.get(k); if (!s) m.set(k, s = n + k); return s; };
const HN = new Map(); const hn = (name, i) => { let a = HN.get(name); if (!a) HN.set(name, a = []); return a[i] ||= `${name} hold ${i}`; };
const WN = new Map(); const wn = (name) => { let a = WN.get(name); if (!a) WN.set(name, a = `${name} wall`); return a; };
// bound: the caller only needs to know that the penalty is above it → null as soon as that is certain
export function limitsOf(S, P, shape, role = 'rest', bound = Infinity) {
  const out = new Map(), t = S.body.thick, dist = (p) => shape.dist(VA.set(p[0], p[1], p[2]));
  let bad = 0; const most = bound < Infinity ? (bound / 1e4 - 1) * (1 + 1e-9) + 1e-9 : Infinity;
  const note = (x) => { if (!(x <= 0)) bad += Number.isFinite(x) ? x : 100; };
  // cheap ones first (joints), kept aside so that the order in the map stays the same
  const J = []; const put = (k, x) => { J.push(k, x); note(x); };
  const joints = (n, part, a) => {
    const B = bounds(part, a); for (const k in B) { const q = B[k]; if (!Number.isFinite(q.x)) continue;
      if (q.hi) put(jn(n, q.hi[0]), (q.x - q.hi[1][1]) / 100); if (q.lo) put(jn(n, q.lo[0]), (-q.x - q.lo[1][1]) / 100); }
  };
  for (const n of LIMBS) {
    const a = P.ang[n]; if (!a) continue;
    joints(n + ' ', n[1] === 'h' ? 'arm' : 'leg', a); if (n[1] === 'h') put(LN[n]['elbow end'], (a.eflex - ELBOW_END) / 100);
    if (n[1] === 'f') {
      const K = LIM.knee, Y = LIM.ankle.yaw, k = Math.min(1, a.kflex / 90);
      put(LN[n]['foot in'], (a.yaw - K.ir[1] * k - Y[1]) / 100); put(LN[n]['foot out'], (-a.yaw - K.er[1] * k - Y[1]) / 100);
      put(LN[n]['foot tilt in'], (a.inv - FOOT_TILT.inv[1]) / 100); put(LN[n]['foot tilt out'], (-a.inv - FOOT_TILT.ev[1]) / 100);
      const c = S.limbs[n], q = sub(P.an[n], P.toe[n]);
      const up = Math.atan2(dot(q, c.up), dot(q, cross(P.footAx[n].r, c.up))) / D; put(LN[n].heel, Math.max(up - HEEL_MAX, -90 - up) / 100); // (beyond ± 90° the foot would be upside down)
    }
  }
  joints('', 'spine', P.ang.spine); if (P.ang.neck) joints('', 'neck', P.ang.neck);
  if (S.carry) put('two contacts', P.off > 1e-8 ? P.off : -1e-3);
  if (role === "A'") { // (the former "ready to let go": R + this; only until nothing asks for it any more)
    const { n, at } = S.next, hand = n[1] === 'h', [l1, l2] = hand ? S.body.arm[n] : S.body.leg[n];
    put('next hold', len(sub(at, hand ? P.sh[n] : P.hip[n])) - (l1 + l2));
  }
  if (bad > most) return null;
  const set = (k, x) => { out.set(k, x); note(x); };
  set('miss', 100 * P.miss - 1e-3); if (bad > most) return null;
  for (const [k, x] of selfLimits(P)) set(k, x); if (bad > most) return null;
  const shaped = P.shape.length > 0; let plan = null, bd = null;
  if (shaped) {
    plan = NAMES.get(S.body.shape); if (!plan || plan.key !== P.shape.length) NAMES.set(S.body.shape, plan = planOf(P));
    bd = new Float64Array(P.shape.length); for (let i = 0; i < bd.length; i++) { const q = P.shape[i]; bd[i] = dist(q.c); set(plan.wall[i], q.r - bd[i]); }
  } else { set('hips wall', t.torso + SKIN - dist(P.X)); set('chest wall', t.chest + SKIN - dist(P.chestPt)); set('head wall', t.head + SKIN - dist(P.head)); }
  if (bad > most) return null;
  for (const n of ['lf', 'rf']) {
    const N = LN[n]; set(N['knee wall'], t.thigh[1] + SKIN - dist(P.kn[n])); set(N['hip joint wall'], t.thigh[0] - HIP_SOFT - dist(P.hip[n])); set(N['ankle wall'], t.shin[1] - dist(P.an[n]));
    if (SHOE[S.body.key]) { let m = Infinity; for (const p of shoePoints(P, n, S.body.key)) m = Math.min(m, dist(p)); set(N['shoe wall'], -m); } else if (!S.limbs[n] || S.limbs[n].loose) set(N['toes wall'], 0 - dist(P.toe[n]));
    if (bad > most) return null;
  }
  for (const n of ['lh', 'rh']) {
    const N = LN[n]; set(N['elbow wall'], t.upperArm[1] + SKIN - dist(P.el[n])); set(N['shoulder wall'], t.upperArm[0] - dist(P.sh[n]));
    if (!S.limbs[n]) set(N['hand wall'], t.forearm[1] - dist(P.grip[n]));
    if (S.limbs[n]?.loose) set(N['hand wall'], 0 - dist(P.grip[n]));
  }
  // body parts between those points: [name, a, b, radius for the wall, radius for the holds, limb, distance to the wall at a, b (torso and head only)]
  const parts = shaped ? plan.links.map(({ a, b, name }) => { const p = P.shape[a], q = P.shape[b], r = [p.r, q.r]; return [name, p.c, q.c, r, r, undefined, bd[a], bd[b]]; })
    : [['torso', P.X, P.chestPt, [t.torso + SKIN, t.chest + SKIN], [t.torso, t.torso]], ['chest', P.chestPt, P.supr, [t.chest, t.chest], [t.chest, t.chest]],
      ['head', P.head, P.head, null, [t.head, t.head]]];
  for (const n of ['lh', 'rh']) parts.push([LN[n]['upper arm'], P.sh[n], P.el[n], [t.upperArm[0], t.upperArm[1] + SKIN], t.upperArm],
    [LN[n].forearm, P.el[n], P.wr[n], [t.upperArm[1] + SKIN, 0], t.forearm, n]);
  for (const n of ['lf', 'rf']) parts.push([LN[n].thigh, P.hip[n], P.kn[n], [t.thigh[0] - HIP_SOFT, t.thigh[1] + SKIN], t.thigh],
    [LN[n].shin, P.kn[n], P.an[n], [t.thigh[1] + SKIN, t.shin[1]], t.shin, n]);
  if (shape.depth) for (const [name, a, b, r, , , da, db] of parts) if (r) {
    let far = false; // (as before; for the limbs of a shaped body the distances are computed here)
    if (shaped) { const x = (da ?? dist(a)) - r[0], y = (db ?? dist(b)) - r[1]; far = Math.min(x, y) - (len(sub(a, b)) + Math.abs(r[0] - r[1])) / 2 > NEAR; }
    set(wn(name), far ? -NEAR : shape.depth(VA.set(a[0], a[1], a[2]), VB.set(b[0], b[1], b[2]), [r[0] + NEAR, r[1] + NEAR]) - NEAR);
    if (bad > most) return null;
  }
  const O = S.obstacles || [];
  for (let i = 0; i < O.length; i++) { const h = O[i], [hx, hy, hz] = h.p; for (let j = 0; j < parts.length; j++) {
    const q = parts[j], own = q[5]; if (own && h.own?.includes(own)) continue;
    const a = q[1], b = q[2], r = q[4], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const s = Math.max(0, Math.min(1, ((hx - a[0]) * ux + (hy - a[1]) * uy + (hz - a[2]) * uz) / Math.max(1e-9, ux * ux + uy * uy + uz * uz)));
    const x = hx - (a[0] + (b[0] - a[0]) * s), y = hy - (a[1] + (b[1] - a[1]) * s), z = hz - (a[2] + (b[2] - a[2]) * s), rr = r[0] + (r[1] - r[0]) * s + h.r - HOLD_HIT, reach = rr + NEAR_HOLD + 1e-6;
    if (x * x + y * y + z * z > reach * reach) continue;
    const e = rr - len([x, y, z]); if (e > -NEAR_HOLD) set(hn(q[0], i), e);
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
  for (const [x, p] of [[a.flex, L.flex], [-a.flex, L.ext], [a.lat, L.lat], [-a.lat, L.lat], [a.rot, L.rot], [-a.rot, L.rot]]) ends += genericShare(x, p) ** 2;
  const tooWeak = Object.entries({ flex: m.flex / (m.flex > 0 ? S.flex : S.ext), lat: m.lat / S.lat, rot: m.rot / S.rot }).filter(([, x]) => Math.abs(x) > 1).map(([k]) => 'neck.' + k);
  return { cost: moment + ends, moment, ends, m, tooWeak };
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

// where the head looks
function lookOf(S, load, role) {
  if (role !== 'rest') return S.next.at;
  const h = load.filter((n) => n[1] === 'h').map((n) => S.limbs[n].p);
  return h.length ? mul(h.reduce(add), 1 / h.length) : null;
}

// strength.js with what is better known for this cost
export function strengthFor(body) { const s = strengthOf(body); return body.sex === 'male' ? s : { ...s, elbow: { ...s.elbow, ext: ELBOW_EXT } }; }

// is the limb of the move already on the hold it goes to? (hand: the wrist is there; foot: the ankle at its place on the toes is one foot length from the contact)
function onNext({ limbs, next, body }) {
  const c = limbs[next.n]; if (!c || c.loose) return false;
  return next.n[1] === 'h' ? len(sub(c.wrist, next.at)) < 1e-6 : Math.abs(len(sub(c.p, next.at)) - body.foot) < 1e-6;
}

export function makeProblem(S0, role = 'rest', { passive = 'balance', scale = {}, fmax = 1, neck = true } = {}) {
  let S = S0;
  if (!['rest', 'R', 'G', "A'"].includes(role)) throw new Error(`unknown role ${role}`);
  if (!['balance', 'measured', 'penalty'].includes(passive)) throw new Error(`unknown passive ${passive}`);
  if (role !== 'rest' && !S.next) throw new Error(`no next hold: ${role} does not exist`);
  if (role === 'G' && !onNext(S)) throw new Error('G asks for the situation after the move: limbs[next.n] on the new hold');
  const body = BODIES[S0.body.key], strength = strengthFor(body), shape = withFloor(S.wall || wall.shape, S.floor);
  const load = LIMBS.filter((n) => S.limbs[n] && !S.limbs[n].loose && !(role !== 'rest' && n === S.next.n)), contacts = contactsOf(S, load, body, fmax);
  const wallOnly = S.wall || wall.shape, limbs = { ...S.limbs }; // (room in front of the wall for the shoe; the crash pad is a limit only)
  for (const n of ['lf', 'rf']) if (limbs[n]) { const p = limbs[n].p; limbs[n] = { ...limbs[n], room: wallOnly.dist(VA.set(p[0], p[1], p[2])) }; }
  S = { ...S, limbs, wall: wallOnly, look: S.look !== undefined ? S.look : lookOf(S, load, role), carry: load.length === 2 ? load : null };
  const legs = scale.legs ?? 1, assumed = scale.assumed ?? 1;
  const inBalance = passive === 'penalty' ? false : { legs, assumed: passive === 'measured' ? 0 : assumed }; // carries
  const inCost = passive === 'balance' ? null : { legs: passive === 'measured' ? 0 : legs, assumed }; // costs

  const evaluate = (v, { open = false, bound = Infinity, light = false } = {}) => {
    const P = stancePose(S, v), limits = limitsOf(S, P, shape, role, open ? Infinity : bound); if (!limits) return { cost: 1e9, ok: false };
    let bad = 0; for (const x of limits.values()) if (!(x <= 0)) bad += Number.isFinite(x) ? x : 100;
    if (bad && !open) return { cost: 1e4 * (1 + bad), ok: false, limits, P };
    const mp = massPose(P), seg = segmentsOf(body, mp), forces = solveForces(body, mp, contacts, { passive: inBalance, curves: true, strength, light, seg });
    if (forces.ok) {
      let ends = forces.discomfort, stretch = 0; // (discomfort = the end of range terms)
      if (inCost) {
        const m = passiveMoments(body, P, { strength, scale: inCost });
        ends = m.discomfort; for (const q of m.moments) stretch += (q.m / q.max) ** 2;
      }
      for (const n of ['lf', 'rf']) if (P.ang[n]) { const x = P.ang[n].inv; ends += genericShare(x, FOOT_TILT.inv) ** 2 + genericShare(-x, FOOT_TILT.ev) ** 2; }
      const shift = SHIFT * (Math.min(1, P.shift) / SHIFT_UNIT) ** 2;
      const q = neck ? neckCost(body, P, seg) : null, nk = q ? q.cost : 0;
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

  const place = placeOf(S), heel = HEEL_MAX * D;
  return {
    n: 17, scale: SCALE, situation: S, role, passive, version: `${COST_VERSION} ${passive}`, eval: evaluate,
    start(rng) { // hip bone somewhere between the contacts, turned any way
      const u = (a, b) => a + (b - a) * rng.u(), yaw = rng.u() < 0.4 ? u(-20, 20) : u(-75, 75), knee = () => u(20, 100) * D * (rng.u() < 0.15 ? -0.5 : 1);
      return [place.x + u(-0.15, 0.15), place.y(u(0, 0.75)), u(0.17, 0.65), yaw * D, u(-10, 10) * D, u(-25, 25) * D, u(-10, 35) * D, u(-10, 10) * D, u(-15, 15) * D,
        u(-20, 80) * D, u(-20, 80) * D, knee(), knee(), u(-30, 60) * D, u(-30, 60) * D, u(5, 40) * D, u(5, 40) * D];
    },
    spread: [{ i: 2, at: [0.18, 0.24, 0.31, 0.4, 0.5, 0.6], jitter: 0.025 }, { i: 3, at: [-55 * D, -20 * D, 20 * D, 55 * D], jitter: 10 * D },
      { i: 1, lo: place.y(0), hi: place.y(1) }, { i: 15, lo: 0, hi: heel }, { i: 16, lo: 0, hi: heel }],
    valley: { i: 2, gap: 0.1 },
  };
}
