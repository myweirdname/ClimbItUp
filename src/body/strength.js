// Maximum voluntary joint moment per joint, axis and direction, and what a hand can hold per hold type (a MEASURE
// only: used by the statics tests and the force arrows of the debug screen, never by the pose). Pure data + arithmetic, no three.js (runs in the browser and in Node).
//
// One basis for all tables (fixed BEFORE the test against climbing data, notes 0c-vooraf.md): isometric peak moment,
// independent of the joint angle, scaled with body weight × height (W·h in N·m, W = m·g), per sex.
//  - Legs: Anderson, Madigan & Nussbaum 2007 (J Biomech 40:3105, table 3, 18–25 y): C1 × W × h (C1 normalised on body weight ×
//    height; weight in N – derived: in kg the moments would be 10× too small). Own column per sex. Peak only; their angle curve
//    C1·cos(C2(θ − C3)) is not used, because the arm table has no angle dependence (same treatment for arms and legs, otherwise the
//    difference in method sets the arm/leg ratio, which is what the test measures).
//  - Arms: Gonzalez et al. 2002 (NASA NTRS 20030002666) table 2, unsuited maximum voluntary torque in N·m (the same values as
//    NASA HIDH rev. 1 table 4.7-3), × k with k = (W·h)/(W·h)_ref × F_ISO × sex factor.
//    (W·h)_ref: their group, table 1: 3 women + 3 men, mean 68.3 kg and 1.702 m. Measured standing, gravity compensated, isokinetic at
//    1.05 rad/s = 60°/s. F_ISO = 1/0.84 (isokinetic → isometric, DERIVED: Anderson's C4, the speed at 75 % of isometric, is 1.4–2.1
//    rad/s; linear at 60°/s; ASSUMPTION: a leg value used for the arms). Sex factor: the table is the mean of a half-female group, so with
//    women = 0.85 × men at equal height and weight (HIDH §4.7.4.3.2: 80–90 %; ASSUMPTION: the middle) women get 0.85 / 0.925 = 0.92 and
//    men 1 / 0.925 = 1.08 of the group mean.
//  - Hip abduction/adduction/rotation (not in Anderson): isometric N·m per kg. Women: abduction 1.30 (range 1.13 hand-held
//    dynamometer, PMC11329127 – 1.44 runners, PMC13559690), adduction 1.37 (PMC13559690); internal/external rotation 40.6 / 36.6 N·m
//    (youngest women, isometric) / 62 kg (ASSUMED group mass). Men × 1.14 (1.29 / 1.13, same study as the 1.13).
//  - Trunk (lumbar): coefficient × W·h. Extension 0.12: ASSUMPTION within the measured range of women (139 N·m for Erika; medians/means
//    88 Pan 2025, 162 Anders 2026, 187 Kienbacher 2014; range 38–168 Spine 1987, PubMed 3589803). The other directions = extension ×
//    the ratios of Pan et al. 2025 (Eur J Med Res 30:471; 61 women, isometric, seated, medians in N·m: flexion 56.9, extension 88.1,
//    lateral 49.5 / 46.2, rotation 34.1 / 35.2): 0.646 / 0.543 / 0.393 → flexion 0.078, lateral 0.065, rotation 0.047.
//    Men / 0.85: ASSUMPTION, unchanged (own constant TRUNK_FEMALE, not the arm factor); Pan finds no sex difference per kg.
// Not in the cost (passive structures or covered by the hand term), information only: wrist, elbow/knee outside the hinge, ankle
// inversion/eversion, neck.
//
// Sensitivity (test (iv)): strengthOf(body, { arm: 0.7 }) scales the arms, likewise leg / hip / trunk.

export const G = 9.81;

const LEG = { // Anderson 2007 table 3, C1 (× W·h)
  female: { hipExt: 0.181, hipFlex: 0.127, kneeExt: 0.159, kneeFlex: 0.080, plantar: 0.104, dorsi: 0.027 },
  male: { hipExt: 0.161, hipFlex: 0.113, kneeExt: 0.163, kneeFlex: 0.087, plantar: 0.095, dorsi: 0.033 },
};
const ARM_NASA = { // Gonzalez 2002 table 2 = HIDH rev. 1 table 4.7-3, unsuited, N·m
  shFlex: 61, shExt: 63, shAbd: 50, shAdd: 54, shEr: 21, shIr: 39, elFlex: 39, elExt: 43, wrFlex: 18, wrExt: 11,
};
const NASA_REF_WH = 68.3 * G * 1.702; // Gonzalez 2002 table 1, group mean
const F_ISO = 1 / 0.84;
const FEMALE = 0.85, GROUP = (1 + FEMALE) / 2; // women / men at equal size; mean of the half-female group
const SEX = { female: FEMALE / GROUP, male: 1 / GROUP }; // relative to the group mean: 0.92 / 1.08
const HIP_PER_KG = { abd: 1.30, add: 1.37, ir: 40.6 / 62, er: 36.6 / 62 }; // women; men × HIP_MALE
const HIP_MALE = 1.29 / 1.13;
const TRUNK = { ext: 0.12, flex: 0.078, lat: 0.065, rot: 0.047 }; // women × W·h; men / TRUNK_FEMALE
const TRUNK_FEMALE = 0.85;

// Turning the shin and the foot against the knee, N m: 20.5 (SD 4.7) ft lb = 27.8 inward at 60 degrees/s, knee at 90 degrees, 30 people (Armour et al. 2004), held still x F_ISO. Outward the same, and not scaled to the body [assumption]:
// women and men did not differ (Torry et al. 2004), inward is the stronger way (Shoemaker & Markolf 1982).
const TURN = 27.8 * F_ISO;

// Body data (bodies.js: mass kg, height m, sex 'female' | 'male'; a child uses the female columns – ASSUMPTION).
const sexOf = (b) => (b.sex === 'male' ? 'male' : 'female');

// Maximum moments (N·m, all positive) of a body. scale = { arm, leg, hip, trunk } multiplies the groups (sensitivity tests).
export function strengthOf(body, scale = {}) {
  const sx = sexOf(body), W = body.mass * G, Wh = W * body.height;
  const s = { arm: 1, leg: 1, hip: 1, trunk: 1, ...scale };
  const L = LEG[sx], kArm = (Wh / NASA_REF_WH) * F_ISO * SEX[sx] * s.arm;
  const a = (v) => v * kArm, l = (v) => v * Wh * s.leg;
  const hipK = body.mass * (sx === 'male' ? HIP_MALE : 1) * s.hip;
  const tr = (v) => v * Wh * (sx === 'male' ? 1 / TRUNK_FEMALE : 1) * s.trunk;
  return {
    shoulder: { flex: a(ARM_NASA.shFlex), ext: a(ARM_NASA.shExt), abd: a(ARM_NASA.shAbd), add: a(ARM_NASA.shAdd),
      er: a(ARM_NASA.shEr), ir: a(ARM_NASA.shIr) },
    elbow: { flex: a(ARM_NASA.elFlex), ext: a(ARM_NASA.elExt) },
    wrist: { flex: a(ARM_NASA.wrFlex), ext: a(ARM_NASA.wrExt) }, // information only
    hip: { flex: l(L.hipFlex), ext: l(L.hipExt), abd: HIP_PER_KG.abd * hipK, add: HIP_PER_KG.add * hipK,
      ir: HIP_PER_KG.ir * hipK, er: HIP_PER_KG.er * hipK },
    knee: { flex: l(L.kneeFlex), ext: l(L.kneeExt) },
    ankle: { plantar: l(L.plantar), dorsi: l(L.dorsi), turn: TURN * s.leg },
    trunk: { flex: tr(TRUNK.flex), ext: tr(TRUNK.ext), lat: tr(TRUNK.lat), rot: tr(TRUNK.rot) },
  };
}

// Two numbers per hold type for one hand, as a fraction of body weight.
// GRIP_BW = what it can hold: a hard limit on the normal force (new body, stanceCost.js).
// FMAX_BW = what its effort is measured against: cost term (|f| / fref)². For the new body only a measure, no statement about her strength: with a higher one the arms get cheaper against
//           the legs and she squats more [decided: stays as it was]. The force arrows of the old body (forceView.js) and statics.js use it for both.
// GRIP_BW jug 1.2 [derived, not measured: nobody measured women who climb with one hand on a big hold; range 0.95 to 1.35]. Two ways, both through Young et al. 2009 (bar / hand grip = 1.54 for women):
//   hand grip of women who climb 6.1 ± 0.9 N/kg (n = 14, González-Martín et al. 2025, doi 10.3390/app15137161, table 2) × 1.54 / 9.81 = 0.96, one SD higher 1.10
//   0.935 (Young, women who do not climb) × climbers / others in the same table 2: three fingers 5.1 / 3.7 → 1.29, half crimp 5.6 / 3.9 → 1.34
//   A short largest force, not one she can keep up. The other types: the sources below.
//  - jug (FMAX_BW): women, one hand on a fixed horizontal bar of 25 mm, largest force before the hand slips: 0.94 ± 0.18 and 0.93 ± 0.14 (Young et al. 2009, tables 2 and 3,
//    two groups of 6, not climbers; men 1.17 and 1.07). Probably on the low side for women who climb.
//  - ledge: the same [assumption: a ledge does not hold better than a big hold].
//  - crimp: women who climb, one hand on an edge of 23 mm: 0.47 to 0.71 (Augste et al. 2022, Zihlmann et al. 2025).
//  - sloper: [assumption], no source found.
// Hold types as in the game (holds.js). Sensitivity × 0.6 / 1.5 in test (iv).
export const FMAX_BW = { jug: 0.93, ledge: 0.93, crimp: 0.6, sloper: 0.5 };
export const GRIP_BW = { jug: 1.2, ledge: 0.93, crimp: 0.6, sloper: 0.5 };

// Friction coefficients (pyramid with 4 edges in statics.js).
//  - foot: 1.0 HALF FOUNDED (secondary source: ±1.14 shoe rubber on a plastic hold, ±0.68 on rough granite); sensitivity 0.7–1.1.
//  - hand: 0.96 (Fuss & Niegl 2006: static hand–hold friction with chalk powder 0.958 ± 0.145; dry 0.722).
export const MU = { foot: 1.0, hand: 0.96 };

// ---- with what is better known for the cost of a stance (stanceCost.js) ----
// Straightening the elbow, women: 36 (SEM 2) N·m (Pinter et al. 2010, 5 women, isometric, the source of the angle curve). strengthOf has 47.9 for this body (Gonzalez, scaled).
// Taken as measured, not scaled to the body [assumption]; men keep strengthOf.
const ELBOW_EXT = 36;
const STRONG = new WeakMap(); // (once per body: a path makes a problem for every pose)
export function strengthFor(body) { let q = STRONG.get(body); if (!q) { const s = strengthOf(body, body.strong); STRONG.set(body, q = body.sex === 'male' ? s : { ...s, elbow: { ...s.elbow, ext: ELBOW_EXT * (body.strong?.arm ?? 1) } }); } return q; }
