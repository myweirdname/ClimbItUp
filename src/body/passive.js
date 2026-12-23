// Passive joint moments: what tendons, ligaments and stretched muscles deliver without muscle activity (step 1). In the new cost
// they are part of the equilibrium: muscle moment = needed moment − passive moment (fastStatics.js). Nothing in the game uses it yet.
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
import { LIM, bounds } from '../anatomy.js';
import { strengthOf } from './strength.js';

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
//    beyond that [assumption]. Check: 61 N·m at 31° flexion, 77 at 33°; Dolan, Mannion & Adams 1994 (149 people) measured 77 N·m in women in full flexion, and
//    Lee & McGill 2017 a full passive flexion of 31–36°. Measured, so it belongs to the group that carries in 'measured'.
const fit = (x0, k0, x1, k1) => { const b = Math.log(k1 / k0) / (x1 - x0); return { a: k0 / Math.exp(b * x0), b }; };
export const TRUNK = { flex: fit(2, 0.29, 16, 1.34), ext: fit(2, 0.17, 22, 0.86), lat: fit(2, 0.32, 20, 2.16), rot: fit(2, 0.13, 24, 0.64) };
export const trunkMoment = (q, x) => (x <= 0 ? 0 : q.a / q.b * (exp(q.b * x) - 1)); // N·m at x degrees
export const ELBOW_END = 155; // degrees: as far as an elbow closes when somebody else pushes (women of 18-29: 155, 95 % interval 154-157; by themselves 149; Zwerus et al. 2017, 57 women). A hard limit
export const AT_NORM = 0.1, AT_EXTREME = 0.4; // [assumption] shares of the maximum moment
const MAX_EXPONENT = 12; // [assumption] numeric guard far outside the measured range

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

// [assumption] share of the maximum moment at x degrees into a direction whose norm / extreme limits are p = [norm, extreme].
// Never cut off at 0 (that gave a jump): both directions of a joint always act, as opposing exponentials, like Silder's for the legs.
export const genericShare = (x, p) => AT_NORM * Math.pow(AT_EXTREME / AT_NORM, (x - p[0]) / Math.max(1, p[1] - p[0]));

// Passive moments of a pose with joint angles P.ang (as anatomy.js: lf/rf { flex, abd, rot, kflex, yaw, dorsi },
// lh/rh { behind, elev, cross, rot, eflex, pro, wflex, wdev }, spine { flex, lat, rot }; degrees). A limb without angles gets none.
// scale = { legs: everything measured (Silder, trunk), assumed: everything [assumption] } (sensitivity tests).
// Returns { moments: [{ joint, axis, m (N·m), max (maximum muscle moment against it) }] for the axes of statics.js,
//           discomfort: Σ share² of the joints that are not in statics (forearm, wrist, foot turn, …) – a cost term }.
export function passiveMoments(body, P, { strength = strengthOf(body), scale = {} } = {}) {
  const S = strength, gs = scale.assumed ?? 1, ls = scale.legs ?? 1;
  const moments = [];
  let discomfort = 0;
  const put = (joint, axis, m, mxPos, mxNeg) => { if (m) moments.push({ joint, axis, m, max: m < 0 ? mxPos : mxNeg }); };
  // x > 0 = into the positive direction: the passive moment there is negative
  const pair = (joint, axis, x, hi, lo, mxPos, mxNeg) =>
    put(joint, axis, gs * (-genericShare(x, hi) * mxPos + genericShare(-x, lo) * mxNeg), mxPos, mxNeg);
  const off = (x) => { discomfort += x * x; };

  for (const n of ['lf', 'rf']) {
    const a = P.ang[n];
    if (!a) continue;
    const s = silderLeg(a.flex, a.kflex, a.dorsi), b = bounds('leg', a);
    put(`${n}.hip`, 'flex', ls * s.hip, S.hip.flex, S.hip.ext);
    put(`${n}.knee`, 'flex', ls * s.knee, S.knee.flex, S.knee.ext);
    put(`${n}.ankle`, 'plantar', ls * s.ankle - gs * genericShare(-a.dorsi, LIM.ankle.plantar) * S.ankle.plantar, S.ankle.plantar, S.ankle.dorsi);
    pair(`${n}.hip`, 'abd', a.abd, b.abd.hi[1], b.abd.lo[1], S.hip.abd, S.hip.add);
    pair(`${n}.hip`, 'rot', a.rot, b.rot.hi[1], b.rot.lo[1], S.hip.ir, S.hip.er);
    const K = LIM.knee, Y = LIM.ankle.yaw, k = Math.min(1, a.kflex / 90); // the shin only turns with a bent knee (anatomy.js)
    off(genericShare(a.yaw, [K.ir[0] * k + Y[0], K.ir[1] * k + Y[1]]));
    off(genericShare(-a.yaw, [K.er[0] * k + Y[0], K.er[1] * k + Y[1]]));
  }
  for (const n of ['lh', 'rh']) {
    const a = P.ang[n];
    if (!a) continue;
    const b = bounds('arm', a);
    // anatomy.js counts rotation + = external, statics + = internal
    pair(`${n}.shoulder`, 'rot', -a.rot, b.rot.lo[1], b.rot.hi[1], S.shoulder.ir, S.shoulder.er);
    off(genericShare(a.behind, b.behind.hi[1]));
    off(genericShare(a.cross, b.cross.hi[1]));
    off(genericShare(a.eflex, b.eflex.hi[1]));
    for (const k of ['pro', 'wflex', 'wdev']) { off(genericShare(a[k], b[k].hi[1])); off(genericShare(-a[k], b[k].lo[1])); }
  }
  const s = P.ang.spine;
  if (s) {
    const { flex, ext, lat, rot } = TRUNK, M = trunkMoment;
    put('trunk', 'flex', ls * (M(ext, -s.flex) - M(flex, s.flex)), S.trunk.flex, S.trunk.ext);
    put('trunk', 'lat', ls * (M(lat, -s.lat) - M(lat, s.lat)), S.trunk.lat, S.trunk.lat);
    put('trunk', 'rot', ls * (M(rot, s.rot) - M(rot, -s.rot)), S.trunk.rot, S.trunk.rot); // (statics + = to the left, spine.rot + = to the right)
  }
  return { moments, discomfort };
}
