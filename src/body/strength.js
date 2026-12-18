// Maximum voluntary joint moment per joint, axis and direction, and what a hand can hold per hold type (step 0c: a MEASURE
// only – nothing in the game uses it yet). Pure data + arithmetic, no three.js (runs in the browser and in Node).
//
// One basis for all tables (fixed BEFORE the test against climbing data, notes 0c-vooraf.md): isometric peak moment,
// independent of the joint angle, scaled with body weight × height (W·h in N·m, W = m·g), per sex.
//  - Legs: Anderson, Madigan & Nussbaum 2007 (J Biomech 40:3105, table 3, 18–25 y): C1 × W × h (C1 normalised on body weight ×
//    height; weight in N – derived: in kg the moments would be 10× too small). Own column per sex. Peak only; their angle curve
//    C1·cos(C2(θ − C3)) is not used, because the arm table has no angle dependence (same treatment for arms and legs, otherwise the
//    difference in method sets the arm/leg ratio, which is what the test measures).
//  - Arms: NASA Human Integration Design Handbook rev. 1 (2014) table 4.7-3 (unsuited, from Gonzalez et al. 2002), in N·m, × k with
//    k = (W·h)/(W·h)_ref × F_ISO × sex factor. ASSUMPTION: the (unstated) NASA group ≈ the average man of Anderson (72.8 kg, 1.748 m);
//    F_ISO = 1/0.84 (isokinetic → isometric: Anderson's C4, the speed at 75 % of isometric, is 1.4–2.1 rad/s; linear at the ASSUMED
//    60°/s); female = 0.85 (HIDH §4.7.4.3.2: women 80–90 % of men at equal height and weight).
//  - Hip abduction/adduction/rotation (not in Anderson): isometric N·m per kg. Women: abduction 1.30 (range 1.13 hand-held
//    dynamometer, PMC11329127 – 1.44 runners, PMC13559690), adduction 1.37 (PMC13559690); internal/external rotation 40.6 / 36.6 N·m
//    (youngest women, isometric) / 62 kg (ASSUMED group mass). Men × 1.14 (1.29 / 1.13, same study as the 1.13).
//  - Trunk (lumbar): coefficient × W·h. ASSUMPTION within the range of 101 women (Spine 1987, PubMed 3589803: isometric extension
//    38–168 N·m, flexion 19–109 N·m): extension 0.12, flexion 0.08; lateral bending 0.08 and rotation 0.05 without a source (a review
//    finds no reliable norms). Men / 0.85.
// Not in the cost (passive structures or covered by the hand term), information only: wrist, elbow/knee outside the hinge, ankle
// inversion/eversion, neck.
//
// Sensitivity (test (iv)): strengthOf(body, { arm: 0.7 }) scales the arms, likewise leg / hip / trunk.

export const G = 9.81;

const LEG = { // Anderson 2007 table 3, C1 (× W·h)
  female: { hipExt: 0.181, hipFlex: 0.127, kneeExt: 0.159, kneeFlex: 0.080, plantar: 0.104, dorsi: 0.027 },
  male: { hipExt: 0.161, hipFlex: 0.113, kneeExt: 0.163, kneeFlex: 0.087, plantar: 0.095, dorsi: 0.033 },
};
const ARM_NASA = { // HIDH rev. 1 table 4.7-3, unsuited, N·m
  shFlex: 61, shExt: 63, shAbd: 50, shAdd: 54, shEr: 21, shIr: 39, elFlex: 39, elExt: 43, wrFlex: 18, wrExt: 11,
};
const NASA_REF_WH = 72.8 * G * 1.748; // ASSUMPTION: NASA group ≈ Anderson's men
const F_ISO = 1 / 0.84;
const SEX = { female: 0.85, male: 1 };
const HIP_PER_KG = { abd: 1.30, add: 1.37, ir: 40.6 / 62, er: 36.6 / 62 }; // women; men × HIP_MALE
const HIP_MALE = 1.29 / 1.13;
const TRUNK = { ext: 0.12, flex: 0.08, lat: 0.08, rot: 0.05 }; // women × W·h; men / 0.85

// Body data (bodies.js: mass kg, height m, sex 'female' | 'male'; a child uses the female columns – ASSUMPTION).
const sexOf = (b) => (b.sex === 'male' ? 'male' : 'female');

// Maximum moments (N·m, all positive) of a body. scale = { arm, leg, hip, trunk } multiplies the groups (sensitivity tests).
export function strengthOf(body, scale = {}) {
  const sx = sexOf(body), W = body.mass * G, Wh = W * body.height;
  const s = { arm: 1, leg: 1, hip: 1, trunk: 1, ...scale };
  const L = LEG[sx], kArm = (Wh / NASA_REF_WH) * F_ISO * SEX[sx] * s.arm;
  const a = (v) => v * kArm, l = (v) => v * Wh * s.leg;
  const hipK = body.mass * (sx === 'male' ? HIP_MALE : 1) * s.hip;
  const tr = (v) => v * Wh * (sx === 'male' ? 1 / SEX.female : 1) * s.trunk;
  return {
    shoulder: { flex: a(ARM_NASA.shFlex), ext: a(ARM_NASA.shExt), abd: a(ARM_NASA.shAbd), add: a(ARM_NASA.shAdd),
      er: a(ARM_NASA.shEr), ir: a(ARM_NASA.shIr) },
    elbow: { flex: a(ARM_NASA.elFlex), ext: a(ARM_NASA.elExt) },
    wrist: { flex: a(ARM_NASA.wrFlex), ext: a(ARM_NASA.wrExt) }, // information only
    hip: { flex: l(L.hipFlex), ext: l(L.hipExt), abd: HIP_PER_KG.abd * hipK, add: HIP_PER_KG.add * hipK,
      ir: HIP_PER_KG.ir * hipK, er: HIP_PER_KG.er * hipK },
    knee: { flex: l(L.kneeFlex), ext: l(L.kneeExt) },
    ankle: { plantar: l(L.plantar), dorsi: l(L.dorsi) },
    trunk: { flex: tr(TRUNK.flex), ext: tr(TRUNK.ext), lat: tr(TRUNK.lat), rot: tr(TRUNK.rot) },
  };
}

// What one hand can hold on a hold type, as a fraction of body weight (cap on the normal force + cost term (|f| / fmax)²).
// ASSUMPTION – no source with numbers per hold type was found (brondata.md: Vereide 2022 measures a two-handed pull on a 23 mm
// edge, not per hand or per hold type). Hold types as in the game (holds.js). Sensitivity × 0.6 / 1.5 in test (iv).
export const FMAX_BW = { jug: 1.2, ledge: 1.0, crimp: 0.6, sloper: 0.5 };

// Friction coefficients (pyramid with 4 edges in statics.js).
//  - foot: 1.0 HALF FOUNDED (secondary source: ±1.14 shoe rubber on a plastic hold, ±0.68 on rough granite); sensitivity 0.7–1.1.
//  - hand: 0.96 (Fuss & Niegl 2006: static hand–hold friction with chalk powder 0.958 ± 0.145; dry 0.722).
export const MU = { foot: 1.0, hand: 0.96 };
