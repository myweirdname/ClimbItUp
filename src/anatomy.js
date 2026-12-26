// Anatomical joint model: joint angles the way a physiotherapist measures them (flexion/extension, abduction, rotation)
// and the normal ranges of motion from published reference tables. Works for any Mixamo character: the axes of
// every bone are measured once in the T-pose (constructor), after that everything is in anatomical terms.
//
// Conventions (as in the clinic):
//  - shoulder rotation measured with the arm 90° out to the side (like the T-pose): forearm forward = 0, up = external
//    rotation (+), down = internal rotation (−). Any other arm position: via the smallest rotation from the T-pose (swing-twist,
//    Baerlocher & Boulic 2001); the only impossible position (arm straight through the chest) lies outside the range.
//  - forearm: thumb forward with the palm down (T-pose) = neutral; pronation (+) turns the thumb towards the palm.
//  - hip: flexion/abduction/rotation according to ISB (Wu et al. 2002) and Grood & Suntay 1983, the way a physiotherapist
//    measures: first flex in the sagittal plane, then abduct, then rotate about the thigh. Rotation 0 = front of the thigh
//    perpendicular to the left-right axis of the pelvis (standing: forward, sitting: up), no matter how far the knee
//    is out to the side; internal rotation (+) turns the front of the thigh inward (sitting: foot outward).
//  - knee: the shin can only rotate once the knee is bent ("locked" when straight).
//  - limits have two levels (see LIM): "norm" (average adult) and "extreme" (flexible people); they depend
//    on each other (hip abduction/rotation on hip flexion, hip flexion on the knee, ankle on the knee, shoulder on the
//    arm height). One function (bounds) supplies them to the cost of a stance and to the check of a drawn pose (violations).
//
// Place in the chain: the yardstick for joints – stanceCost.js, pathLimits.js and body/passive.js take their limits from it, poseRig.js sets the bones with it,
// tools/plannedTest.js and tools/regress.js check the drawn body with violations().
import * as Same from './sameMath.js';
import * as THREE from './three.js';
import { SIDE } from './util.js';

const D = 180 / Math.PI;

// Sources of the normal ranges of motion (the numbers themselves are in LIM below; the former table ROM with a single
// level has been merged into the norm values of LIM).
//  AAOS = American Academy of Orthopaedic Surgeons, table "Normal ROM values according to AAOS"
//         (Hendriks et al. 2020, PRS Global Open, appendix SDC1)
//  L&H  = Luttgens & Hamilton 1997, Kinesiology (table on WikEM "Range of motion by joint")
//  Knee rotation: ~45° external / ~25° internal between 30° and 90° flexion (passive rotation, 17 normal knees);
//         Mossberg & Smith 1983: 35–44° in total at 70–110° flexion. Straight knee: ~0 ("screw-home").
export const TOL = 5; // slack: the measurement error of a goniometer is ±5°

// ---------- Limits with two levels: [norm, extreme] in degrees ----------
// norm    = average adult (reference tables); within the norm = "normal"
// extreme = what flexible people reach (mean + 2 SD where an SD is published, otherwise measured under load
//           or in athletes); between norm and extreme = "extreme but human", beyond extreme = "impossible".
// ESTIMATE = no open source found: provisional number, with the reason given (like LIM.ankle.yaw).
// Sources:
//  AAOS table = "Normative values for hip ROM according to AAOS", Sports Health 2021;13(2):149, table 1
//               (https://pmc.ncbi.nlm.nih.gov/articles/PMC8167346/table/table1-1941738120953418), mean ± SD
//  Han 2015   = Han et al., J Phys Ther Sci 27:441 (n = 151): hip rotation sitting (hip 90°) and prone (hip 0°)
//  Boyd 2012  = Boyd & Villa, BMC Musculoskelet Disord 13:245: straight leg raise 57 ± 17° (ankle extended)
//  Baumbach 2014 = BMC Musculoskelet Disord 15:246 (https://pmc.ncbi.nlm.nih.gov/articles/PMC4118219/): ankle
//               dorsiflexion unloaded 4° (knee straight) / 20° (knee bent), loaded 25° / 39°; from 20° knee flexion
//               on, the calf muscle no longer plays a role
//  CDC        = Soucie et al. 2010, Haemophilia (CDC Joint ROM study, age 20–44): knee 138–142°, ankle plantar
//               55–62°, elbow 145–150° (means)
//  N&W        = Norkin & White (goniometry): shoulder horizontal adduction 45° (beyond straight ahead)
export const LIM = {
  hip: {
    flex: [128, 142],   // AAOS table 128.4 ± 6.7 (knee bent)
    slr: [57, 91],      // hip flexion with a straight knee (hamstrings): Boyd 2012, 57 ± 17
    // per degree of knee flexion the hip may flex this much further. ESTIMATE: the straight leg raise (57° with a straight
    // knee) and the "active knee extension" test (hip 90°, knee ~25–30° short) give ~1.2.
    slrSlope: 1.2,
    ext: [17, 25],      // AAOS table 17.0 ± 3.9
    abd0: [33, 43],     // AAOS table 33.0 ± 4.8 (in extension)
    // ESTIMATE (no open source for abduction in flexion): sitting with the knees 45° open is everyday (≥ 45°),
    // flexible climbers and dancers reach the frog position (~70° at 80° flexion).
    abd90: [50, 75],
    add0: [14, 26],     // AAOS table 13.8 ± 6.3
    add90: [25, 40],    // ESTIMATE: crossing the legs goes further in flexion (sitting cross-legged)
    ir0: [47, 67], er0: [51, 73],   // Han 2015 prone: IR 46.6 ± 10.3; ER 51.3 ± 11.1 → +2 SD
    ir90: [43, 59], er90: [43, 60], // Han 2015 sitting: IR 42.7 ± 8.3; ER 42.5 ± 8.5 → +2 SD (AAOS table 42/44)
  },
  knee: {
    flex: [135, 155],   // AAOS 135; extreme ESTIMATE: CDC mean 138–142, deep squatting/kneeling needs ~150–155
    ir: [13, 25], er: [27, 40], // shin rotation, knee bent 90° or more. By themselves 40° in all, two thirds outward (85 women, Mossberg & Smith 1983) [divided: derived]; pushed 56–76° in all (Almquist 2011, 2013) [derived]
    hinge: [25, 35],    // sideways bending: in reality ~0–5°, the rest is measurement error of the model (formerly HINGE_MAX)
  },
  ankle: {
    dorsiBent: [20, 39], dorsiStraight: [4, 25], // Baumbach 2014: unloaded (norm) / loaded (extreme)
    plantar: [50, 65],  // AAOS 50; extreme ESTIMATE (CDC mean for women 62)
    yaw: [8, 15],       // foot in/out under the ankle [assumption]
  },
  shoulder: {
    // rotation (swing-twist from the T-pose = clinical with the arm 90° out) as a function of arm height:
    // low (≤ 30°), out to the side (90°), overhead (≥ 150°)
    er0: [70, 90],      // arm low: Open Orthop J 2013;7:310 table 2, passive 72–75 ± 9 (position not stated)
    ir0: [120, 135],    // ESTIMATE: hand on the lower back (everyday action) measures ~118° in this measure
    er90: [90, 110], ir90: [90, 105], // L&H 90/90 with the arm out; extreme ESTIMATE
    erUp: [130, 150],   // from 120° height on. ESTIMATE: hand behind the head (elbow out, arm ~120° high,
                        // everyday action) measures ~125–130° in this measure
    ir150: [60, 80],    // ESTIMATE: overhead, internal rotation is limited
    ext0: [60, 75], ext90: [45, 60], ext150: [20, 35], // arm behind the body plane: AAOS 60 (low); rest ESTIMATE
    cross: [45, 60],    // arm beyond straight ahead to the other side (horizontal adduction): N&W 45; extreme ESTIMATE
    crossUp: [15, 30],  // ESTIMATE: overhead (≥ 150°) the arm can barely cross the midline (elevation ≤ ~180°)
  },
  elbow: { flex: [150, 160], hinge: [25, 35] },        // AAOS 150 (CDC 145–150); extreme ESTIMATE
  forearm: { pro: [80, 90], sup: [80, 90] },          // L&H; extreme ESTIMATE
  wrist: { flex: [80, 90], ext: [70, 80], rad: [20, 30], uln: [30, 40] }, // AAOS/L&H; extreme ESTIMATE
  spine: { flex: [45, 60], ext: [25, 35], lat: [25, 35], rot: [30, 40] }, // L&H; extreme ESTIMATE
  neck: { flex: [45, 60], ext: [45, 60], lat: [45, 55], rot: [60, 80] },  // AAOS; extreme ESTIMATE
};
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const lv = (p, L) => p[0] + (L - 1) * (p[1] - p[0]);
const mix = (p, q, t) => [p[0] + (q[0] - p[0]) * clamp01(t), p[1] + (q[1] - p[1]) * clamp01(t)];
// piecewise linear: knots = [[x0, pair0], [x1, pair1], ...]
const pw = (x, knots) => {
  if (x <= knots[0][0]) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    const [x1, p1] = knots[i];
    if (x <= x1) { const [x0, p0] = knots[i - 1]; return mix(p0, p1, (x - x0) / (x1 - x0)); }
  }
  return knots[knots.length - 1][1];
};

// Limits for a given pose (coupled). Returns per angle { x, hi: [name, [norm, extreme]], lo: [name, pair] }:
// x > hi = too far on the high side, −x > lo = too far on the low side. part: 'arm' | 'leg' | 'spine' | 'neck'.
// Used by violations() and by range(): exactly the same limits.
const ONCE = [], KEEP = 8; let next = 0; // the last answers of boundsOf, by the angles themselves (an object that is not changed any more)
export function boundsOf(part, a) { // = bounds, for the same angles asked several times in a row; the answer is only read
  for (let i = 0; i < ONCE.length; i++) if (ONCE[i].a === a) return ONCE[i].B;
  const q = { a, B: bounds(part, a) }; ONCE[next] = q; next = (next + 1) % KEEP; return q.B;
}
export function bounds(part, a) {
  if (part === 'leg') {
    const H = LIM.hip, K = LIM.knee, A = LIM.ankle;
    const t = (a.flex || 0) / 90;                    // 0 = hip extended, 1 = flexed 90°
    const kneeBend = Math.max(0, a.kflex || 0);
    const slr = [H.slr[0] + H.slrSlope * kneeBend, H.slr[1] + H.slrSlope * kneeBend];
    const k = Math.min(1, kneeBend / 90);            // the shin only rotates with the knee bent
    return {
      flex: { x: a.flex, hi: ['hip.flexion', [Math.min(H.flex[0], slr[0]), Math.min(H.flex[1], slr[1])]], lo: ['hip.extension', H.ext] },
      abd: { x: a.abd, hi: ['hip.abduction', mix(H.abd0, H.abd90, t)], lo: ['hip.adduction', mix(H.add0, H.add90, t)] },
      rot: { x: a.rot, hi: ['hip.internalRotation', mix(H.ir0, H.ir90, t)], lo: ['hip.externalRotation', mix(H.er0, H.er90, t)] },
      kflex: { x: a.kflex, hi: ['knee.flexion', K.flex] },
      krot: { x: a.krot, hi: ['knee.internalRotation', [K.ir[0] * k, K.ir[1] * k]], lo: ['knee.externalRotation', [K.er[0] * k, K.er[1] * k]] },
      khinge: { x: a.khinge, hi: ['knee.sideways', K.hinge] },
      dorsi: { x: a.dorsi, hi: ['ankle.dorsiflexion', mix(A.dorsiStraight, A.dorsiBent, kneeBend / 20)], lo: ['ankle.plantarflexion', A.plantar] },
      // turning the foot in/out under the ankle relative to the shin (ESTIMATE); since step 2 also in the pose audit (toes into
      // the wall with the knee out to the side must stand out)
      fyaw: { x: a.fyaw, hi: ['ankle.footInward', A.yaw], lo: ['ankle.footOutward', A.yaw] },
    };
  }
  if (part === 'arm') {
    const S = LIM.shoulder, W = LIM.wrist, e = a.elev ?? 90;
    return {
      rot: { x: a.rot, hi: ['shoulder.externalRotation', pw(e, [[30, S.er0], [90, S.er90], [120, S.erUp]])],
        lo: ['shoulder.internalRotation', pw(e, [[30, S.ir0], [90, S.ir90], [150, S.ir150]])] },
      behind: { x: a.behind, hi: ['shoulder.extension', pw(e, [[60, S.ext0], [90, S.ext90], [150, S.ext150]])] },
      cross: { x: a.cross, hi: ['shoulder.crossing', pw(e, [[100, S.cross], [150, S.crossUp]])] },
      eflex: { x: a.eflex, hi: ['elbow.flexion', LIM.elbow.flex] },
      ehinge: { x: a.ehinge, hi: ['elbow.sideways', LIM.elbow.hinge] },
      pro: { x: a.pro, hi: ['forearm.pronation', LIM.forearm.pro], lo: ['forearm.supination', LIM.forearm.sup] },
      wflex: { x: a.wflex, hi: ['wrist.flexion', W.flex], lo: ['wrist.extension', W.ext] },
      wdev: { x: a.wdev, hi: ['wrist.radial', W.rad], lo: ['wrist.ulnar', W.uln] },
    };
  }
  const R = LIM[part], nm = part === 'spine' ? 'back' : 'neck';
  return {
    flex: { x: a.flex, hi: [nm + '.flexion', R.flex], lo: [nm + '.extension', R.ext] },
    lat: { x: Math.abs(a.lat), hi: [nm + '.lateral', R.lat] },
    rot: { x: Math.abs(a.rot), hi: [nm + '.twist', R.rot] },
  };
}
// How many degrees a limb pose lies beyond the EXTREME range (largest excess over the joints in `a`; angles
// that are missing do not count). > TOL = "impossible" (violations level 2). Independent of flexibility: the
// extreme limit is the most a human can do.
export function beyond(part, a) {
  let m = 0;
  for (const b of Object.values(bounds(part, a))) {
    if (!Number.isFinite(b.x)) continue;
    if (b.hi) m = Math.max(m, b.x - b.hi[1][1]);
    if (b.lo) m = Math.max(m, -b.x - b.lo[1][1]);
  }
  return m;
}
// Degrees outside a range
const excess = (x, lo, hi) => (x > hi ? x - hi : x < lo ? lo - x : 0);
const wq = (b) => b.getWorldQuaternion(new THREE.Quaternion());
const wpos = (b) => b.getWorldPosition(new THREE.Vector3());
const atan2D = (y, x) => Same.atan2(y, x) * D;
const asinD = (x) => Same.asin(Math.max(-1, Math.min(1, x))) * D;
const acosD = (x) => Same.acos(Math.max(-1, Math.min(1, x))) * D;
const _q = new THREE.Quaternion();
// carry v along with the smallest rotation that brings direction a onto direction b
export const carry = (v, a, b) => v.clone().applyQuaternion(_q.setFromUnitVectors(a, b));
// v perpendicular to axis (normalised)
export const perp = (v, axis) => v.clone().addScaledVector(axis, -v.dot(axis)).normalize();
const comb = (fr, v) => fr.r.clone().multiplyScalar(v.x).addScaledVector(fr.u, v.y).addScaledVector(fr.f, v.z);

export class Anatomy {
  // Call while the skeleton is in the T-pose and the character faces the wall.
  constructor(character, B) {
    this.B = B;
    this.chest = B.body[1];
    character.updateMatrixWorld(true);
    const cq = wq(character);
    // anatomical axes in the T-pose: right, up, forward (Mixamo faces +z, left = +x)
    const R0 = new THREE.Vector3(-1, 0, 0).applyQuaternion(cq);
    const U0 = new THREE.Vector3(0, 1, 0).applyQuaternion(cq);
    const F0 = new THREE.Vector3(0, 0, 1).applyQuaternion(cq);
    this.ax = new Map();
    const bones = [B.hips, this.chest, B.head, ...B.lh, ...B.rh, ...B.lf, ...B.rf].filter(Boolean);
    for (const b of bones) {
      const inv = wq(b).invert();
      this.ax.set(b, { r: R0.clone().applyQuaternion(inv), u: U0.clone().applyQuaternion(inv), f: F0.clone().applyQuaternion(inv) });
    }
    // long axis of every limb bone in its own axes (direction to the next joint)
    this.long = new Map();
    for (const n of ['lh', 'rh', 'lf', 'rf']) for (const i of [0, 1]) this.long.set(B[n][i], B[n][i + 1].position.clone().normalize());
    for (const n of ['lf', 'rf']) if (B[n][3]) this.long.set(B[n][2], B[n][3].position.clone().normalize()); // foot → toes
    // T-pose direction of upper arm and thigh in the frame of torso/pelvis
    this.rest = {};
    for (const n of ['lh', 'rh', 'lf', 'rf']) {
      const dir = wpos(B[n][1]).sub(wpos(B[n][0])).normalize();
      this.rest[n] = new THREE.Vector3(dir.dot(R0), dir.dot(U0), dir.dot(F0));
    }
    // Angles that should be neutral in the T-pose (rotations, wrist, ankle): the small deviation of the model
    // at rest becomes the zero position.
    this.zero = null;
    this.zero = this.angles();
    this.flexibility = 1; // 1 = norm (average adult), 2 = extreme: the range() a hand is kept in lies between them
  }

  // Range [low, high] per angle at this character's flexibility (same bounds as violations)
  range(part, a) {
    const b = bounds(part, a), L = this.flexibility, out = {};
    for (const [k, v] of Object.entries(b)) out[k] = [v.lo ? -lv(v.lo[1], L) : -Infinity, v.hi ? lv(v.hi[1], L) : Infinity];
    return out;
  }

  // Hip rotation according to ISB (Wu et al. 2002) / Grood & Suntay 1983: rotation about the long axis of the thigh, measured
  // relative to the "floating axis" (perpendicular to the thigh and to the left-right axis of the pelvis). This is how a
  // physiotherapist measures: standing = front of the thigh forward = 0, sitting = up = 0, also with the knee out.
  // P = axes of the pelvis, d = direction hip→knee, at = front of the thigh. + = internal rotation. Raw (without
  // zero position). Shared by angles() (hence also violations) and solveLeg.
  isbRot(n, P, d, at) {
    const M = P.r.clone().multiplyScalar(-SIDE[n]); // inward (medial)
    const ref = P.u.clone().multiplyScalar(d.dot(P.f)).addScaledVector(P.f, -d.dot(P.u));
    if (ref.lengthSq() < 1e-8) ref.copy(P.f); // thigh straight out to the side: rotation undefined (gimbal lock)
    ref.normalize();
    const r90 = new THREE.Vector3().crossVectors(d, ref);
    if (r90.dot(M) < 0) r90.negate();
    return atan2D(at.dot(r90), at.dot(ref));
  }

  // Hip: flexion, abduction (ISB order) and rotation (isbRot), raw (without zero position on the rotation). If the thigh is
  // above horizontal and far out to the side, there are two Euler solutions (gimbal): e.g. "extension 160° + abduction 60°"
  // or "flexion 20° + abduction 120°". We take the one with the smallest excess over the norm, so that the pose audit names
  // the real cause; the rotation then turns 180° with it. Shared by angles() and solveLeg.
  hipAngles(n, P, d, at) {
    const L = P.r.clone().multiplyScalar(SIDE[n]);
    // flexion runs from −90° (extension) to 270°: a thigh straight up and slightly back is "flexed 190°", not
    // "extended 170°" (same position, different notation; the smallest excess counts)
    const fw = (x) => (x <= -90 ? x + 360 : x > 270 ? x - 360 : x);
    const a = { flex: fw(atan2D(d.dot(P.f), -d.dot(P.u))), abd: asinD(d.dot(L)), rot: this.isbRot(n, P, d, at) };
    if (Math.abs(a.abd) < 45 && a.flex > -60 && a.flex < 150) return a;
    const wrap = (x) => (x > 180 ? x - 360 : x <= -180 ? x + 360 : x);
    const b = { flex: fw(a.flex + 180), abd: (a.abd >= 0 ? 180 : -180) - a.abd, rot: wrap(a.rot + 180) };
    const zr = this.zero ? this.zero[n].rot : 0, H = LIM.hip;
    const over = (o) => excess(o.flex, -H.ext[0], H.flex[0]) + excess(o.abd, -H.add90[0], H.abd90[0]) +
      excess(o.rot - zr, -H.er0[0], H.ir0[0]);
    return over(b) < over(a) ? b : a;
  }

  // Set a bone so that its long axis points to `long` and its front (anatomical) to `ant` (world).
  // This fully determines the pose of upper arm/forearm and thigh/shin: a real hinge, no accidental rotation.
  // (key: which anatomical axis of the bone must point to `ant`; default the front 'f', for the foot 'r')
  setFrame(bone, long, ant, key = 'f') {
    const L1 = this.long.get(bone), L2 = perp(this.ax.get(bone)[key], L1), L3 = new THREE.Vector3().crossVectors(L1, L2);
    const W1 = long.clone().normalize(), W2 = perp(ant, W1), W3 = new THREE.Vector3().crossVectors(W1, W2);
    const Mw = new THREE.Matrix4().makeBasis(W1, W2, W3), Ml = new THREE.Matrix4().makeBasis(L1, L2, L3).transpose();
    const q = new THREE.Quaternion().setFromRotationMatrix(Mw.multiply(Ml));
    bone.quaternion.copy(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q));
    bone.updateMatrixWorld(true);
  }

  // anatomical axes of a bone now (world)
  axes(bone) {
    const q = wq(bone), a = this.ax.get(bone);
    return { r: a.r.clone().applyQuaternion(q), u: a.u.clone().applyQuaternion(q), f: a.f.clone().applyQuaternion(q) };
  }

  // ---------- Angles from the current pose of the skeleton ----------
  angles() {
    const B = this.B, z = this.zero;
    const out = {};
    const T = this.axes(this.chest), P = this.axes(B.hips);
    for (const n of ['lh', 'rh']) {
      const s = SIDE[n];
      const [S, E, W] = B[n].map(wpos);
      const g = B[n + 'Grip'];
      const a = this.arm(n, T, S, E, W, this.axes(B[n][0]).f,
        wpos(g.index).sub(wpos(g.pinky)).normalize(), wpos(g.mid).sub(wpos(g.hand)).normalize());
      if (z) for (const k of ['rot', 'pro', 'wflex', 'wdev']) a[k] -= z[n][k];
      out[n] = a;
      void s;
    }
    for (const n of ['lf', 'rf']) {
      const s = SIDE[n];
      const [H, K, A, Toe] = B[n].map(wpos);
      const L = P.r.clone().multiplyScalar(s);
      const d = K.clone().sub(H).normalize();
      const th = this.axes(B[n][0]), sh = this.axes(B[n][1]);
      const at = perp(th.f, d);
      const o = this.hipAngles(n, P, d, at); // flexion, abduction, rotation (+ = internal rotation) according to ISB
      const sd = A.clone().sub(K).normalize();
      o.kflex = acosD(d.dot(sd));
      o.khinge = o.kflex > 20 ? acosD(perp(sd, d).dot(at.clone().negate())) : 0;
      const kr = o.kflex / D;
      const refS = perp(at.clone().multiplyScalar(Same.cos(kr)).addScaledVector(d, Same.sin(kr)), sd);
      const medS = perp(th.r.clone().multiplyScalar(-s), sd);
      const as = perp(sh.f, sd);
      o.krot = this.twist(as, refS, medS); // + = internal rotation of the shin
      const t = Toe.clone().sub(A).normalize();
      const medShank = perp(sh.r.clone().multiplyScalar(-s), sd);
      o.dorsi = atan2D(t.dot(as), t.dot(sd));              // shin-foot angle (larger = toes up)
      o.fyaw = atan2D(t.dot(medShank), t.dot(as));         // toes in (+) / out (−)
      if (z) for (const k of ['rot', 'krot', 'dorsi', 'fyaw']) o[k] -= z[n][k];
      out[n] = o;
    }
    // Spine (chest relative to pelvis) and neck (head relative to chest)
    out.spine = this.trunk(P, T);
    if (B.head) out.neck = this.trunk(T, this.axes(B.head));
    if (z) for (const k of ['spine', 'neck']) if (out[k]) for (const m of ['flex', 'lat', 'rot']) out[k][m] -= z[k][m];
    return out;
  }

  // Signed angle of v about an axis, measured from ref0 (0°) to ref90 (+90°)
  twist(v, ref0, ref90) { return atan2D(v.dot(ref90), v.dot(ref0)); }

  // Arm: shoulder (S), elbow (E), wrist (W), front of the upper arm (ant), thumb side (thumb) and finger direction
  // of the hand. Also usable for a candidate pose that is not on the skeleton yet (see pickArm).
  arm(n, T, S, E, W, ant, thumb, fingers) {
    const s = SIDE[n];
    const L = T.r.clone().multiplyScalar(s);
    const h = E.clone().sub(S).normalize();
    const o = { flex: atan2D(h.dot(T.f), -h.dot(T.u)), abd: asinD(h.dot(L)), behind: asinD(-h.dot(T.f)),
      elev: acosD(-h.dot(T.u)),      // arm height: 0 = along the body, 180 = straight up
      cross: asinD(-h.dot(L)) };     // arm beyond the midplane to the other side (+)
    const hb = comb(T, this.rest[n]).normalize();
    const ab = perp(ant, h);
    o.rot = this.twist(ab, carry(T.f, hb, h), carry(T.u, hb, h)); // + = external rotation
    const a = W.clone().sub(E).normalize();
    o.eflex = acosD(h.dot(a));
    o.ehinge = o.eflex > 20 ? acosD(perp(a, h).dot(ab)) : 0;
    // Forearm: the thumb reference turns with the flexion of the elbow (hinge)
    const fr = o.eflex / D;
    const thumbRef = perp(ab.clone().multiplyScalar(Same.cos(fr)).addScaledVector(h, -Same.sin(fr)), a);
    const palmRef = new THREE.Vector3().crossVectors(a, thumbRef).multiplyScalar(-s);
    // thumb side perpendicular to the fingers; the "forearm rotation" is the direction in the plane (thumb side, fingers) that
    // is perpendicular to the forearm (exactly the reverse order of handWithin: first rotate, then wrist)
    const T0 = perp(thumb, fingers), th = T0.clone().multiplyScalar(fingers.dot(a)).addScaledVector(fingers, -T0.dot(a)).normalize();
    o.pro = this.twist(th, thumbRef, palmRef);
    const p = o.pro / D;
    const thumbRot = thumbRef.clone().multiplyScalar(Same.cos(p)).addScaledVector(palmRef, Same.sin(p));
    const palmRot = palmRef.clone().multiplyScalar(Same.cos(p)).addScaledVector(thumbRef, -Same.sin(p));
    o.wflex = atan2D(fingers.dot(palmRot), fingers.dot(a));  // + = palm side (flexion)
    o.wdev = atan2D(fingers.dot(thumbRot), fingers.dot(a));  // + = thumb side (radial)
    return o;
  }

  // ---------- Choosing elbow/knee within the human range ----------
  // Hand pose as close as possible to the desired one (fingers F*, thumb side T*), but with pronation and wrist within range
  // (z = zero position of this model in the T-pose: the limits are relative to that zero position, as in angles())
  // prev (step 5, planned transition): angles of the previous frame { pro, wflex, wdev } (degrees, relative to the zero position; a
  // number = pronation only). If the desired angle lies roughly opposite the range (up to 60° off: e.g. forearm down,
  // "fingers up" is then a press grip and both limits are equally good), then the limit where the hand already is – otherwise
  // the hand jumps at ±180° from one limit to the other (formerly hidden by the rate limiter in placeArm).
  handWithin(a, thumbRef, palmRef, F, Tm, z, prev = null) {
    const pv = typeof prev === 'number' ? { pro: prev } : prev || {};
    const cont = (x, lo, hi, p) => {
      let r = Math.max(lo, Math.min(hi, x));
      if (p != null && (x < lo || x > hi)) {
        const w = (y) => Math.abs(((y % 360) + 540) % 360 - 180), dLo = w(x - lo), dHi = w(x - hi);
        if (Math.abs(dLo - dHi) < 120) r = Math.abs(p - lo) < Math.abs(p - hi) ? lo : hi;
      }
      return r;
    };
    const T0 = perp(Tm, F), th = T0.clone().multiplyScalar(F.dot(a)).addScaledVector(F, -T0.dot(a)).normalize();
    const R = this.range('arm', {}); // forearm/wrist: not coupled
    const pro = cont(this.twist(th, thumbRef, palmRef), z.pro + R.pro[0], z.pro + R.pro[1], pv.pro != null ? pv.pro + z.pro : null);
    const p = pro / D;
    const thumbRot = thumbRef.clone().multiplyScalar(Same.cos(p)).addScaledVector(palmRef, Same.sin(p));
    const palmRot = palmRef.clone().multiplyScalar(Same.cos(p)).addScaledVector(thumbRef, -Same.sin(p));
    const fa = F.dot(a);
    const wflex = cont(atan2D(F.dot(palmRot), fa), z.wflex + R.wflex[0], z.wflex + R.wflex[1], pv.wflex != null ? pv.wflex + z.wflex : null);
    const wdev = cont(atan2D(F.dot(thumbRot), fa), z.wdev + R.wdev[0], z.wdev + R.wdev[1], pv.wdev != null ? pv.wdev + z.wdev : null);
    return this.handFrom(a, thumbRef, palmRef, z, pro - z.pro, wflex - z.wflex, wdev - z.wdev);
  }

  // Hand from its angles (pronation, wrist flexion/deviation, relative to the zero position as angles() measures them) for this forearm.
  // Also used to go from one hold to the other in joint space while reaching (step 5).
  handFrom(a, thumbRef, palmRef, z, pro, wflex, wdev) {
    const p = (pro + z.pro) / D;
    const thumbRot = thumbRef.clone().multiplyScalar(Same.cos(p)).addScaledVector(palmRef, Same.sin(p));
    const palmRot = palmRef.clone().multiplyScalar(Same.cos(p)).addScaledVector(thumbRef, -Same.sin(p));
    const fingers = a.clone().addScaledVector(palmRot, Same.tan((wflex + z.wflex) / D)).addScaledVector(thumbRot, Same.tan((wdev + z.wdev) / D)).normalize();
    return { pro, wflex, wdev, fingers, thumb: perp(thumbRot, fingers) };
  }

  trunk(P, C) {
    const flex = atan2D(C.u.dot(P.f), C.u.dot(P.u));
    const lat = asinD(C.u.dot(P.r));
    const f = carry(C.f, C.u, P.u);
    return { flex, lat, rot: atan2D(f.dot(P.r), f.dot(P.f)) };
  }

  // ---------- Outside the human range? ----------
  // Returns a list [name, degrees beyond the norm, level, degrees beyond extreme] for whatever lies more than TOL beyond the
  // norm. Level 1 = extreme but human (beyond the norm), 2 = impossible (also beyond extreme).
  // Same limits as the solver (bounds), independent of the character's flexibility: the pose audit measures against the
  // population.
  violations(A = this.angles(), tol = TOL) {
    const v = [];
    const over = (name, val, pair) => {
      if (!(val > pair[0] + tol)) return;
      v.push([name, +(val - pair[0]).toFixed(1), val > pair[1] + tol ? 2 : 1, +(val - pair[1]).toFixed(1)]);
    };
    const parts = [['lh', 'arm'], ['rh', 'arm'], ['lf', 'leg'], ['rf', 'leg'], ['spine', 'spine'], ['neck', 'neck']];
    for (const [key, part] of parts) {
      if (!A[key]) continue;
      const pre = part === 'arm' || part === 'leg' ? key + '.' : '';
      for (const b of Object.values(bounds(part, A[key]))) {
        if (b.hi) over(pre + b.hi[0], b.x, b.hi[1]);
        if (b.lo) over(pre + b.lo[0], -b.x, b.lo[1]);
      }
    }
    return v;
  }

  // Verdict on the whole pose (or one limb with prefix 'rf.' etc.): 0 normal, 1 extreme, 2 impossible
  verdict(v = this.violations(), prefix = '') {
    let lvl = 0;
    for (const x of v) if (x[0].startsWith(prefix)) lvl = Math.max(lvl, x[2]);
    return lvl;
  }
}
