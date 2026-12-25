// Slopes of everything that only depends on the joint angles of one limb or of the back: limits, tendons, ends of range, strength curves. Used by poseSlopes.js.
//   The values are those of limitsOf / heldAngles / passiveMoments ('measured') / curveFactor / backFactor for the same angles (tools/slopeTest.mjs compares them).
//   Few numbers go in (at most 9), so their slopes are central differences on this small piece alone; angles that never meet in one answer are moved together.
import { LIM } from './anatomy.js';
import { silderLeg, silderWithin, genericShare, trunkMoment, upTo, TRUNK, TRUNK_END, ELBOW_END } from './body/passive.js';
import { curveFactor, elbowShare, backFactor } from './body/strengthCurves.js';

const D = Math.PI / 180, COS75 = Math.cos(75 * D), ACROSS = 1 - Math.cos(30 * D), SQUARE = Math.sin(10 * D); // (as pathLimits.js)
const c01 = (t) => Math.min(1, Math.max(0, t)), mx = (p, q, t, i) => p[i] + (q[i] - p[i]) * c01(t);
const pw = (x, K, i) => { if (x <= K[0][0]) return K[0][1][i]; for (let k = 1; k < K.length; k++) if (x <= K[k][0]) return mx(K[k - 1][1], K[k][1], (x - K[k - 1][0]) / (K[k][0] - K[k - 1][0]), i); return K[K.length - 1][1][i]; };
const Sh = LIM.shoulder, ROT_HI = [[30, Sh.er0], [90, Sh.er90], [120, Sh.erUp]], ROT_LO = [[30, Sh.ir0], [90, Sh.ir90], [150, Sh.ir150]], BEHIND = [[60, Sh.ext0], [90, Sh.ext90], [150, Sh.ext150]], CROSS = [[100, Sh.cross], [150, Sh.crossUp]];
const turned = (x, lo, hi) => { const mid = (hi - lo) / 2; return x - 360 * Math.round((x - mid) / 360); }, hold = (x, lo, hi) => Math.max(-lo, Math.min(hi, x));

// ---- a leg: angles [flex, abd, rot, kflex, yaw, dorsi, inv] ----
export const LEG = { flex: 0, abd: 1, rot: 2, kflex: 3, yaw: 4, dorsi: 5, inv: 6 };
export const LEG_LIMITS = [' hip.flexion', ' hip.extension', ' hip.abduction', ' hip.adduction', ' hip.internalRotation', ' hip.externalRotation', ' knee.flexion', ' ankle.dorsiflexion', ' ankle.plantarflexion', ' foot in', ' foot out', ' foot tilt in', ' foot tilt out'];
export const LEG_CURVE = 13, LEG_WITHIN = 19, LEG_COST = 22, LEG_SHARE = 27, LEG_TILT = 29, LEG_N = 31; // curve: hip flex, ext, knee flex, ext, ankle plantar, dorsi · within: hip, knee, ankle (N·m) · cost: hip flex, knee, ankle, hip abd, hip rot (÷ maximum) · shares of the foot turn · of its tilt
const LO = new Float64Array(8), HI = new Float64Array(8), WT = new Float64Array(8), HA = new Float64Array(9);
function legBounds(a, i) { // end of the range: i = 0 norm, 1 extreme → LO, HI
  const H = LIM.hip, K = LIM.knee, A = LIM.ankle, t = a[0] / 90, kb = Math.max(0, a[3]), k = Math.min(1, kb / 90);
  HI[0] = Math.min(H.flex[i], H.slr[i] + H.slrSlope * kb); LO[0] = H.ext[i]; HI[1] = mx(H.abd0, H.abd90, t, i); LO[1] = mx(H.add0, H.add90, t, i); HI[2] = mx(H.ir0, H.ir90, t, i); LO[2] = mx(H.er0, H.er90, t, i);
  HI[3] = K.flex[i]; LO[3] = Infinity; HI[5] = mx(A.dorsiStraight, A.dorsiBent, kb / 20, i); LO[5] = A.plantar[i]; HI[4] = K.ir[i] * k + A.yaw[i]; LO[4] = K.er[i] * k + A.yaw[i];
}
const KF = LIM.knee, YA = LIM.ankle.yaw;
export function legTerms(a, { S, sex, tilt, elastic }, out) {
  legBounds(a, 1); let q = a, broken = false; const kr = Math.min(1, a[3] / 90); HI[4] = KF.ir[1] * kr + YA[1]; LO[4] = KF.er[1] * kr + YA[1];
  if (elastic) for (let k = 0; k < 6; k++) if (a[k] > HI[k] || -a[k] > LO[k]) broken = true;
  WT.fill(1);
  if (broken) { // steady() of pathLimits.js
    HA.set(a); q = HA; if (Math.abs(q[1]) > 90) { q[1] = (q[1] > 0 ? 180 : -180) - q[1]; q[0] -= 180; q[2] -= 180; } q[0] = turned(q[0], LIM.hip.ext[1], LIM.hip.flex[1]); const side = WT[0] = WT[2] = Math.min(1, Math.cos(q[1] * D) / COS75);
    legBounds(q, 1); if (side < 1) { HI[1] = side * HI[1] + (1 - side) * LIM.hip.abd90[1]; LO[1] = side * LO[1] + (1 - side) * LIM.hip.add90[1]; }
    const k2 = Math.min(1, q[3] / 90); HI[4] = KF.ir[1] * k2 + YA[1]; LO[4] = KF.er[1] * k2 + YA[1]; for (const k of [0, 2, 5, 4]) q[k] = turned(q[k], LO[k], HI[k]);
  }
  out[0] = WT[0] * (q[0] - HI[0]) / 100; out[1] = WT[0] * (-q[0] - LO[0]) / 100; out[2] = (q[1] - HI[1]) / 100; out[3] = (-q[1] - LO[1]) / 100; out[4] = WT[2] * (q[2] - HI[2]) / 100; out[5] = WT[2] * (-q[2] - LO[2]) / 100;
  out[6] = (q[3] - HI[3]) / 100; out[7] = (q[5] - HI[5]) / 100; out[8] = (-q[5] - LO[5]) / 100; out[9] = (q[4] - HI[4]) / 100; out[10] = (-q[4] - LO[4]) / 100; out[11] = (a[6] - tilt.inv[1]) / 100; out[12] = (-a[6] - tilt.ev[1]) / 100;
  if (broken) for (let k = 0; k < 6; k++) { const lo = k === 3 ? 0 : LO[k], hi = HI[k], mid = (hi - lo) / 2; q[k] = mid + WT[k] * (hold(q[k], lo, hi) - mid); }
  const f = q[0], k = q[3], d = q[5]; let c = LEG_CURVE; out[c++] = curveFactor(sex, 'hip.flex', f); out[c++] = curveFactor(sex, 'hip.ext', f); out[c++] = curveFactor(sex, 'knee.flex', k); out[c++] = curveFactor(sex, 'knee.ext', k); out[c++] = curveFactor(sex, 'ankle.plantar', d); out[c++] = curveFactor(sex, 'ankle.dorsi', d);
  const w = silderWithin(f, k, d), l = silderLeg(f, k, d); out[c++] = w.hip; out[c++] = w.knee; out[c++] = w.ankle;
  legBounds(q, 1); const h1 = HI[1], l1 = LO[1], h2 = HI[2], l2 = LO[2]; legBounds(q, 0); const over = (m, p, n) => m / (m < 0 ? p : n);
  out[c++] = over(l.hip - w.hip, S.hip.flex, S.hip.ext); out[c++] = over(l.knee - w.knee, S.knee.flex, S.knee.ext); out[c++] = over(l.ankle - w.ankle - genericShare(-d, LIM.ankle.plantar) * S.ankle.plantar, S.ankle.plantar, S.ankle.dorsi);
  out[c++] = over(-share(q[1], HI[1], h1) * S.hip.abd + share(-q[1], LO[1], l1) * S.hip.add, S.hip.abd, S.hip.add); out[c++] = over(-share(q[2], HI[2], h2) * S.hip.ir + share(-q[2], LO[2], l2) * S.hip.er, S.hip.ir, S.hip.er);
  const kk = Math.min(1, q[3] / 90); out[c++] = share(q[4], KF.ir[0] * kk + YA[0], KF.ir[1] * kk + YA[1]); out[c++] = share(-q[4], KF.er[0] * kk + YA[0], KF.er[1] * kk + YA[1]);
  out[c++] = genericShare(a[6], tilt.inv); out[c++] = genericShare(-a[6], tilt.ev);
}
const share = (x, p0, p1) => 0.1 * Math.pow(4, (x - p0) / Math.max(1, p1 - p0)); // genericShare without a pair (0.4 / 0.1 = 4)
// which angle an answer hangs on when rot, yaw, dorsi and inv are moved together
const LEG_OF = Int8Array.of(-1, -1, -1, -1, 2, 2, -1, 5, 5, 4, 4, 6, 6, -1, -1, -1, -1, 5, 5, -1, 5, 5, -1, 5, 5, -1, 2, 4, 4, 6, 6);

// ---- an arm: angles [behind, elev, cross, rot, eflex, pro, wflex, wdev, c] · c = cosine between the upper arm and where it is in the T-pose ----
export const ARM_LIMITS = [' shoulder.externalRotation', ' shoulder.internalRotation', ' shoulder.extension', ' shoulder.crossing', ' elbow.flexion', ' forearm.pronation', ' forearm.supination', ' wrist.flexion', ' wrist.extension', ' wrist.radial', ' wrist.ulnar', ' elbow end'];
export const ARM_CURVE = 12, ARM_COST = 14, ARM_SHARE = 15, ARM_N = 24;
const AQ = new Float64Array(9);
export function armTerms(a, { S, sex, zero, elastic }, out) {
  const F = LIM.forearm, W = LIM.wrist, E = LIM.elbow.flex, e = a[1]; let rh = pw(e, ROT_HI, 1), rl = pw(e, ROT_LO, 1); const bh = pw(e, BEHIND, 1), ch = pw(e, CROSS, 1);
  let q = a, broken = false, wr = 1, wf = 1, wd = 1;
  if (elastic) broken = a[3] > rh || -a[3] > rl || a[0] > bh || a[2] > ch || a[4] > E[1] || a[5] > F.pro[1] || -a[5] > F.sup[1] || a[6] > W.flex[1] || -a[6] > W.ext[1] || a[7] > W.rad[1] || -a[7] > W.uln[1];
  if (broken) {
    AQ.set(a); q = AQ; wr = Math.min(1, (1 + a[8]) / ACROSS); const f = (a[6] + zero.wflex) * D, v = (a[7] + zero.wdev) * D, along = 1 / Math.sqrt(1 + Math.tan(f) ** 2 + Math.tan(v) ** 2); wf = Math.min(1, along / Math.abs(Math.cos(f)) / SQUARE); wd = Math.min(1, along / Math.abs(Math.cos(v)) / SQUARE);
    q[3] = turned(q[3], rl, rh); q[5] = turned(q[5], F.sup[1], F.pro[1]); q[6] = turned(q[6], W.ext[1], W.flex[1]); q[7] = turned(q[7], W.uln[1], W.rad[1]);
  }
  out[0] = wr * (q[3] - rh) / 100; out[1] = wr * (-q[3] - rl) / 100; out[2] = (q[0] - bh) / 100; out[3] = (q[2] - ch) / 100; out[4] = (q[4] - E[1]) / 100; out[5] = (q[5] - F.pro[1]) / 100; out[6] = (-q[5] - F.sup[1]) / 100;
  out[7] = wf * (q[6] - W.flex[1]) / 100; out[8] = wf * (-q[6] - W.ext[1]) / 100; out[9] = wd * (q[7] - W.rad[1]) / 100; out[10] = wd * (-q[7] - W.uln[1]) / 100; out[11] = (a[4] - ELBOW_END) / 100;
  if (broken) { const h = (i, lo, hi, w) => { const mid = (hi - lo) / 2; q[i] = mid + w * (hold(q[i], lo, hi) - mid); }; h(3, rl, rh, wr); h(0, 0, bh, 1); h(2, 0, ch, 1); h(4, 0, E[1], 1); h(5, F.sup[1], F.pro[1], 1); h(6, W.ext[1], W.flex[1], wf); h(7, W.uln[1], W.rad[1], wd); }
  out[12] = curveFactor(sex, 'elbow.flex', q[4]); out[13] = curveFactor(sex, 'elbow.ext', q[4]);
  const m = -share(-q[3], pw(e, ROT_LO, 0), rl) * S.shoulder.ir + share(q[3], pw(e, ROT_HI, 0), rh) * S.shoulder.er; out[14] = m / (m < 0 ? S.shoulder.ir : S.shoulder.er);
  out[15] = share(q[0], pw(e, BEHIND, 0), bh); out[16] = share(q[2], pw(e, CROSS, 0), ch); out[17] = elbowShare(q[4]); out[18] = genericShare(q[5], F.pro); out[19] = genericShare(-q[5], F.sup); out[20] = genericShare(q[6], W.flex); out[21] = genericShare(-q[6], W.ext); out[22] = genericShare(q[7], W.rad); out[23] = genericShare(-q[7], W.uln);
  return broken;
}
const ARM_OF = Int8Array.of(3, 3, 0, 2, 4, 5, 5, 6, 6, 6, 6, 4, 4, 4, 3, 0, 2, 4, 5, 5, 6, 6, 6, 6); // (the weight of the sideways angle of the wrist hangs on wflex too)

// ---- the back: [flex, lat, rot] ----
export const BACK_LIMITS = ['back.flexion', 'back.extension', 'back.lateral', 'back.twist', 'twist of a hollow back'], BACK_N = 12, BACK_CURVE = 5, BACK_WITHIN = 6, BACK_COST = 9;
const SP = LIM.spine, tm = (q, x) => trunkMoment(q, x);
export function backTerms(a, { S, twistEnd, elastic }, out) {
  let [f, l, r] = a; out[0] = (f - SP.flex[1]) / 100; out[1] = (-f - SP.ext[1]) / 100; out[2] = (Math.abs(l) - SP.lat[1]) / 100; out[3] = (Math.abs(r) - SP.rot[1]) / 100; out[4] = (Math.abs(r) - twistEnd(f)) / 100;
  if (elastic && (f > SP.flex[1] || -f > SP.ext[1] || Math.abs(l) > SP.lat[1] || Math.abs(r) > SP.rot[1])) { f = hold(f, SP.ext[1], SP.flex[1]); l = hold(l, SP.lat[1], SP.lat[1]); r = hold(r, SP.rot[1], SP.rot[1]); }
  out[5] = backFactor(f); const T = S.trunk, wi = (d, x) => tm(TRUNK[d], upTo(x, TRUNK_END[d])), be = (d, x) => (d === 'ext' ? (genericShare(x, SP.ext) - genericShare(upTo(x, TRUNK_END.ext), SP.ext)) * T.ext : tm(TRUNK[d], x) - wi(d, x));
  out[6] = wi('ext', -f) - wi('flex', f); out[7] = wi('lat', -l) - wi('lat', l); out[8] = wi('rot', r) - wi('rot', -r); const o = (m, p, n) => m / (m < 0 ? p : n);
  out[9] = o(be('ext', -f) - be('flex', f), T.flex, T.ext); out[10] = o(be('lat', -l) - be('lat', l), T.lat, T.lat); out[11] = o(be('rot', r) - be('rot', -r), T.rot, T.rot);
}
const BACK_OF = Int8Array.of(-1, -1, 1, 2, 2, -1, -1, 1, 2, -1, 1, 2);

// ---- values and slopes: → J[answer · count + angle] ----
const H = 1e-4, A1 = new Float64Array(9), O1 = new Float64Array(40), O2 = new Float64Array(40);
function differ(f, a, opt, n, count, groups, of, out, J) {
  const extra = f(a, opt, out); J.fill(0); A1.set(a);
  for (const g of groups) {
    if (g[0] === 8 && !extra) continue; for (const i of g) A1[i] = a[i] + H; f(A1, opt, O1); for (const i of g) A1[i] = a[i] - H; f(A1, opt, O2); for (const i of g) A1[i] = a[i];
    for (let k = 0; k < n; k++) { const d = (O1[k] - O2[k]) / (2 * H); if (!d) continue; if (g.length === 1) J[k * count + g[0]] = d; else if (of[k] >= 0) J[k * count + of[k]] = d; }
  }
}
export const legSlopes = (a, opt, out, J) => differ(legTerms, a, opt, LEG_N, 7, [[0], [3], [1], [2, 4, 5, 6]], LEG_OF, out, J);
export const armSlopes = (a, opt, out, J) => differ(armTerms, a, opt, ARM_N, 9, [[1], [0, 2, 3, 4, 5, 6], [7], [8]], ARM_OF, out, J);
export const backSlopes = (a, opt, out, J) => differ(backTerms, a, opt, BACK_N, 3, [[0], [1, 2]], BACK_OF, out, J);
