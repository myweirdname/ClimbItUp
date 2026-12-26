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
import * as Same from '../sameMath.js';
import { K, LAYOUT as L, view, at } from '../kernel.js';
import { useJoints, useParts, wayOf } from '../kernelData.js';
import { ROWS } from './flatStatics.js';
import { strengthOf } from './strength.js';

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
const fit = (x0, k0, x1, k1) => { const b = Same.log(k1 / k0) / (x1 - x0); return { a: k0 / Same.exp(b * x0), b }; };
export const TRUNK = { flex: fit(2, 0.29, 16, 1.34), ext: fit(2, 0.17, 22, 0.86), lat: fit(2, 0.32, 20, 2.16), rot: fit(2, 0.13, 24, 0.64) };
export const trunkMoment = (q, x) => (x <= 0 ? 0 : q.a / q.b * (exp(q.b * x) - 1)); // N·m at x degrees
export const ELBOW_END = 155; // degrees: as far as an elbow closes when somebody else pushes (women of 18-29: 155, 95 % interval 154-157; by themselves 149; Zwerus et al. 2017, 57 women). A hard limit
export const AT_NORM = 0.1, AT_EXTREME = 0.4; // [assumption] shares of the maximum moment
const exp = (x) => Same.exp(Math.min(12, x)); // [assumption] 12: numeric guard far outside the measured range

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
export const upTo = (x, end) => (x <= end - ROUND ? x : x >= end + ROUND ? end : x - Same.sq(x - end + ROUND) / (4 * ROUND));

// Sagittal leg moments (N·m) from Silder at hip flexion h, knee flexion k, ankle dorsiflexion q (deg):
// hip and knee + = flexion, ankle + = plantar flexion. silderWithin: the same with every muscle group stretched no further than it was measured. (Computed in kernel/tissue.ts.)
const silder = (h, k, q, within) => { useJoints(); K.silder(h, k, q, within); const F = view(), o = at(K.PM); return { hip: F[o], knee: F[o + 1], ankle: F[o + 2] }; };
export const silderLeg = (h, k, q) => silder(h, k, q, 0), silderWithin = (h, k, q) => silder(h, k, q, 1);

// [assumption] share of the maximum moment at x degrees into a direction whose norm / extreme limits are p = [norm, extreme].
// Never cut off at 0 (that gave a jump): both directions of a joint always act, as opposing exponentials, like Silder's for the legs.
export const genericShare = (x, p) => AT_NORM * Same.pow(AT_EXTREME / AT_NORM, (x - p[0]) / Math.max(1, p[1] - p[0]));

// Passive moments of a pose with joint angles P.ang (as anatomy.js: lf/rf { flex, abd, rot, kflex, yaw, dorsi },
// lh/rh { behind, elev, cross, rot, eflex, pro, wflex, wdev }, spine { flex, lat, rot }; degrees). A limb without angles gets none.
// scale = { legs: everything measured (Silder, trunk), assumed: everything [assumption] } (sensitivity tests), costs: true = the moments are a cost, not a support ('all' then ends as 'beyond'),
//           part: of the measured curves 'all' (default), 'within' or 'beyond' the measured range }.
// Returns { moments: [{ joint, axis, m (N·m), max (maximum muscle moment against it) }] for the axes of statics.js,
//           discomfort: Σ share² of the joints that are not in statics (forearm, wrist, foot turn, …) – a cost term, shares: those shares }.
// The computation runs in the kernel (kernel/forces.ts, `passive`).
export function passiveMoments(body, P, { strength = strengthOf(body), scale = {} } = {}) {
  useParts(body, strength, P, null); const w = wayOf(scale, false); K.passive(w[1], w[2], w[3], scale.costs ? 1 : 0, 0); const F = view(), o = at(K.RES), n = F[o + L.R_NPM], m = at(K.PM), s = at(K.SHARES), moments = [];
  for (let i = 0; i < n; i++) moments.push({ ...ROWS[F[m + 3 * i]], m: F[m + 3 * i + 1], max: F[m + 3 * i + 2] }); return { moments, discomfort: F[o + L.R_DISCOMFORT], shares: Array.from(F.subarray(s, s + F[o + L.R_NSHARE])) };
}
