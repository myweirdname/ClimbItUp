// Passive joint moments: what tendons, ligaments and stretched muscles deliver without muscle activity (step 1). In the new cost
// they are part of the equilibrium: muscle moment = needed moment − passive moment (fastStatics.js).
//
// Signs: positive = towards the positive direction of statics.js (flexion, abduction, internal rotation, plantar flexion, lateral
// bending to the right).
//
// 1. Legs, sagittal plane: Silder et al. 2007 (J Biomech 40:2628, PMC2020832), appendix eq. A.5–A.7 with the mean gains β (1/rad)
//    and offset angles α (deg) of table 4 (20 adults, 11 women; absolute N·m, not scaled to our body – [assumption]). Hip, knee and
//    ankle are coupled through three two-joint muscles (rectus femoris, hamstrings, gastrocnemius).
//    Measured range: hip −15…100°, knee 0…135°, ankle −20…+20° (dorsiflexion +) (table 2). Outside it the curve is extrapolated.
//    SIGNS: the equations of the paper are hard to read as text; the signs below are the ones that give a stretched muscle a moment
//    against the stretch. Notably the rectus femoris offset is taken as −24.4° (the web page shows 24.4, which would give several
//    hundred N·m at ordinary angles). [assumption] until checked against the printed equations.
//    The paper has no passive dorsiflexor moment: the end of plantar flexion uses the generic curve below.
// 2. Everything else (arms, hip sideways and rotation, forearm, wrist, foot turn): no source. [assumption] a share of the
//    maximum moment of 0.1 at the norm limit of anatomy.js and 0.4 at the extreme limit (size taken from the legs), exponential.
import { LIM, boundsOf } from '../anatomy.js';
import { strengthOf } from './strength.js';
import { elbowShare } from './strengthCurves.js';

const D = Math.PI / 180;

export const SILDER = { // table 4: [β proximal joint, β distal joint (two-joint muscles), α (deg)]
  RF: [3.1, 1.9, -24.4], // sign of α: see SIGNS above
  HAM: [5.1, 3.9, 30.8],
  GAS: [4.5, 4.7, 26.0],
  HF: [5.1, 0, 19.5],
  HE: [2.0, 0, 27.3],
  KF: [5.8, 0, 12.8],
  KE: [3.5, 0, 101.9],
  PF: [4.9, 0, -3.4],
};
// 3. Trunk, all three directions: stiffness k = a·exp(b·x) (N·m/°, x in degrees), through the first and last values of McGill, Seguin & Bennett 1994 (Spine 19:696; 37 people,
//    pelvis against the lower end of the breastbone; numbers from the review PMC9293810). Measured to 16° flexion, 22° extension, 20° sideways, 24° twist; the same exponential is used
//    beyond that [assumption], see "Outside the measured range". Check: 61 N·m at 31° flexion, 77 at 33°; Dolan, Mannion & Adams 1994 (149 people) measured 77 N·m in women in full flexion, and
//    Lee & McGill 2017 a full passive flexion of 31–36°. Measured, so it belongs to the group that carries in 'measured'.
const fit = (x0, k0, x1, k1) => { const b = Math.log(k1 / k0) / (x1 - x0); return { a: k0 / Math.exp(b * x0), b }; };
export const TRUNK = { flex: fit(2, 0.29, 16, 1.34), ext: fit(2, 0.17, 22, 0.86), lat: fit(2, 0.32, 20, 2.16), rot: fit(2, 0.13, 24, 0.64) };
export const trunkMoment = (q, x) => (x <= 0 ? 0 : q.a / q.b * (exp(q.b * x) - 1)); // N·m at x degrees
export const ELBOW_END = 155; // degrees: as far as an elbow closes when somebody else pushes (women of 18-29: 155, 95 % interval 154-157; by themselves 149; Zwerus et al. 2017, 57 women). A hard limit
export const AT_NORM = 0.1, AT_EXTREME = 0.4; // [assumption] shares of the maximum moment
const MAX_EXPONENT = 12; // [assumption] numeric guard far outside the measured range

// OUTSIDE THE MEASURED RANGE the curves above are only drawn on. Each measured curve is therefore split in two (scale.part): 'within' = the curve up to the last measured angle, constant
// beyond it, and 'beyond' = the rest. The cost lets only 'within' carry; 'beyond' costs, so that an extrapolation never makes a pose cheaper. Last measured angles (degrees):
// trunk: the last value of McGill's table per direction. Every direction by itself: turning passively stays possible when bent forward (10 men, 14 % further and 19 % less stiff in full flexion,
//    24 % less far and 25 % stiffer in full extension: Drake & Callaghan 2008; actively no less at 28 and 53° flexion: Pearcy 1993), but turning low in the back does get less there (Burnett 2008):
//    no usable curve for combinations, so none is made up.
//    EXCEPTION, a hollow back: drawn on to the extreme limit of anatomy.js the curve gives a share of the strength of only 0.14 beyond the measured range, less than the general curve of a joint
//    nobody measured (0.33); the other directions reach it or more (flexion 10.7, sideways 1.06, turning 0.36). A slack guess may not make a pose cheap, so there 'beyond' follows the general curve.
// legs: one number per muscle group, its stretch in degrees of its upper joint (two-joint muscles: the other joint counts by the ratio of the gains β). One-joint: the end of the trials (table 2).
//    Two-joint: the end of the mean curves in figure 3, because table 2 does not say which angles were reached together: hamstrings hip 80° with knee 15°, rectus femoris hip −15° with
//    knee 110°, gastrocnemius ankle 20° with a straight knee.
export const TRUNK_END = { flex: 16, ext: 22, lat: 20, rot: 24 };
const ratio = ([p, d]) => d / p;
export const SILDER_END = { HAM: 80 - 15 * ratio(SILDER.HAM), RF: 15 + 110 * ratio(SILDER.RF), GAS: 20 * ratio(SILDER.GAS), HF: 15, HE: 100, KF: 0, KE: 135, PF: 20 };
const ROUND = 2; // degrees: the step of McGill's table. Over this distance on both sides of the end the slope goes to 0, so that the moment has no kink for the search [assumption]
export const upTo = (x, end) => (x <= end - ROUND ? x : x >= end + ROUND ? end : x - (x - end + ROUND) ** 2 / (4 * ROUND));

const exp = (x) => Math.exp(Math.min(MAX_EXPONENT, x));

// Sagittal leg moments (N·m) from Silder at hip flexion h, knee flexion k, ankle dorsiflexion q (deg):
// hip and knee + = flexion, ankle + = plantar flexion
export function silderLeg(h, k, q) {
  const { RF, HAM, GAS, HF, HE, KF, KE, PF } = SILDER;
  const ham = exp(HAM[0] * (h - HAM[2]) * D - HAM[1] * k * D);
  const rf = exp(-RF[0] * (h - RF[2]) * D + RF[1] * k * D);
  const gas = exp(-GAS[0] * (k - GAS[2]) * D + GAS[1] * q * D);
  const hf = exp(-HF[0] * (h - HF[2]) * D), he = exp(HE[0] * (h - HE[2]) * D);
  const kf = exp(-KF[0] * (k - KF[2]) * D), ke = exp(KE[0] * (k - KE[2]) * D);
  const pf = exp(PF[0] * (q - PF[2]) * D);
  return {
    hip: hf + rf - he - ham,
    knee: ham * HAM[1] / HAM[0] + kf + gas - ke - rf * RF[1] / RF[0],
    ankle: pf + gas * GAS[1] / GAS[0],
  };
}

// The same with every muscle group stretched no further than it was measured
export function silderWithin(h, k, q) {
  const { RF, HAM, GAS, HF, HE, KF, KE, PF } = SILDER, E = SILDER_END;
  const ham = exp(HAM[0] * (upTo(h - k * ratio(HAM), E.HAM) - HAM[2]) * D);
  const rf = exp(RF[0] * (upTo(k * ratio(RF) - h, E.RF) + RF[2]) * D);
  const gas = exp(GAS[0] * (upTo(q * ratio(GAS) - k, E.GAS) + GAS[2]) * D);
  const hf = exp(HF[0] * (upTo(-h, E.HF) + HF[2]) * D), he = exp(HE[0] * (upTo(h, E.HE) - HE[2]) * D);
  const kf = exp(KF[0] * (upTo(-k, E.KF) + KF[2]) * D), ke = exp(KE[0] * (upTo(k, E.KE) - KE[2]) * D);
  const pf = exp(PF[0] * (upTo(q, E.PF) - PF[2]) * D);
  return {
    hip: hf + rf - he - ham,
    knee: ham * HAM[1] / HAM[0] + kf + gas - ke - rf * RF[1] / RF[0],
    ankle: pf + gas * GAS[1] / GAS[0],
  };
}

// [assumption] share of the maximum moment at x degrees into a direction whose norm / extreme limits are p = [norm, extreme].
// Never cut off at 0 (that gave a jump): both directions of a joint always act, as opposing exponentials, like Silder's for the legs.
export const genericShare = (x, p) => AT_NORM * Math.pow(AT_EXTREME / AT_NORM, (x - p[0]) / Math.max(1, p[1] - p[0]));

// Passive moments of a pose with joint angles P.ang (as anatomy.js: lf/rf { flex, abd, rot, kflex, yaw, dorsi },
// lh/rh { behind, elev, cross, rot, eflex, pro, wflex, wdev }, spine { flex, lat, rot }; degrees). A limb without angles gets none.
// scale = { legs: everything measured (Silder, trunk), assumed: everything [assumption] } (sensitivity tests), costs: true = the moments are a cost, not a support ('all' then ends as 'beyond'),
//           part: of the measured curves 'all' (default), 'within' or 'beyond' the measured range }.
// Returns { moments: [{ joint, axis, m (N·m), max (maximum muscle moment against it) }] for the axes of statics.js,
//           discomfort: Σ share² of the joints that are not in statics (forearm, wrist, foot turn, …) – a cost term }.
// known = the answer 'within' for the same pose, when the caller has it: the ends of range and the measured legs in it are taken over.
export function passiveMoments(body, P, { strength = strengthOf(body), scale = {}, known = null } = {}) {
  const S = strength, gs = scale.assumed ?? 1, ls = scale.legs ?? 1, part = scale.part ?? 'all';
  const leg = part === 'all' ? silderLeg : part === 'within' ? silderWithin
    : (h, k, q, n) => { const a = silderLeg(h, k, q), b = known ? known.legs[n] : silderWithin(h, k, q); return { hip: a.hip - b.hip, knee: a.knee - b.knee, ankle: a.ankle - b.ankle }; };
  const hollow = (x) => (genericShare(x, LIM.spine.ext) - genericShare(upTo(x, TRUNK_END.ext), LIM.spine.ext)) * S.trunk.ext; // N·m beyond the measured range
  const back = (d, x) => { const q = TRUNK[d]; if (d === 'ext' && (part === 'beyond' || scale.costs)) return hollow(x) + (part === 'beyond' ? 0 : trunkMoment(q, upTo(x, TRUNK_END.ext))); if (part === 'all') return trunkMoment(q, x); const w = trunkMoment(q, upTo(x, TRUNK_END[d])); return part === 'within' ? w : trunkMoment(q, x) - w; };
  const moments = [], shares = known ? known.shares : [], legs = {};
  let discomfort = known ? known.discomfort : 0;
  const put = (joint, axis, m, mxPos, mxNeg) => { if (m || part !== 'all') moments.push({ joint, axis, m, max: m < 0 ? mxPos : mxNeg }); }; // (split curves: a 0 stays in the list, so that a slope over the end of the range compares the same joints)
  // x > 0 = into the positive direction: the passive moment there is negative
  const pair = (joint, axis, x, hi, lo, mxPos, mxNeg) => gs === 0 ? put(joint, axis, 0, mxPos, mxNeg) :
    put(joint, axis, gs * (-genericShare(x, hi) * mxPos + genericShare(-x, lo) * mxNeg), mxPos, mxNeg);
  const off = (x) => { discomfort += x * x; shares.push(x); };

  for (const n of ['lf', 'rf']) {
    const a = P.ang[n];
    if (!a) continue;
    const s = legs[n] = leg(a.flex, a.kflex, a.dorsi, n), b = boundsOf('leg', a);
    put(`${n}.hip`, 'flex', ls * s.hip, S.hip.flex, S.hip.ext);
    put(`${n}.knee`, 'flex', ls * s.knee, S.knee.flex, S.knee.ext);
    put(`${n}.ankle`, 'plantar', ls * s.ankle - gs * genericShare(-a.dorsi, LIM.ankle.plantar) * S.ankle.plantar, S.ankle.plantar, S.ankle.dorsi);
    pair(`${n}.hip`, 'abd', a.abd, b.abd.hi[1], b.abd.lo[1], S.hip.abd, S.hip.add);
    pair(`${n}.hip`, 'rot', a.rot, b.rot.hi[1], b.rot.lo[1], S.hip.ir, S.hip.er);
    if (known) continue; const K = LIM.knee, Y = LIM.ankle.yaw, k = Math.min(1, a.kflex / 90); // the shin only turns with a bent knee (anatomy.js)
    off(genericShare(a.yaw, [K.ir[0] * k + Y[0], K.ir[1] * k + Y[1]]));
    off(genericShare(-a.yaw, [K.er[0] * k + Y[0], K.er[1] * k + Y[1]]));
  }
  for (const n of ['lh', 'rh']) {
    const a = P.ang[n];
    if (!a) continue;
    const b = boundsOf('arm', a);
    // anatomy.js counts rotation + = external, statics + = internal
    pair(`${n}.shoulder`, 'rot', -a.rot, b.rot.lo[1], b.rot.hi[1], S.shoulder.ir, S.shoulder.er);
    if (known) continue; off(genericShare(a.behind, b.behind.hi[1]));
    off(genericShare(a.cross, b.cross.hi[1]));
    off(elbowShare(a.eflex));
    for (const k of ['pro', 'wflex', 'wdev']) { off(genericShare(a[k], b[k].hi[1])); off(genericShare(-a[k], b[k].lo[1])); }
  }
  const s = P.ang.spine;
  if (s) {
    put('trunk', 'flex', ls * (back('ext', -s.flex) - back('flex', s.flex)), S.trunk.flex, S.trunk.ext);
    put('trunk', 'lat', ls * (back('lat', -s.lat) - back('lat', s.lat)), S.trunk.lat, S.trunk.lat);
    put('trunk', 'rot', ls * (back('rot', s.rot) - back('rot', -s.rot)), S.trunk.rot, S.trunk.rot); // (statics + = to the left, spine.rot + = to the right)
  }
  return { moments, discomfort, shares, legs };
}
