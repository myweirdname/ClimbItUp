// Leg strength as a function of the joint angle: a factor on the peak moments of strength.js (which are Anderson's C1 values).
// Pure arithmetic, no three.js (browser and Node). A MEASURE only: nothing in the game uses it yet (step 1).
//
// Source: Anderson, Madigan & Nussbaum 2007 (J Biomech 40:3105, doi 10.1016/j.jbiomech.2007.03.022), isometric part of the model,
// T(θ) = C1·cos(C2·(θ − C3)), table 3, 18–25 years, θ in rad, + = flexion / dorsiflexion.
// Elbow: Pinter et al. 2010 (J Electromyogr Kinesiol 20:923), 11 people, isometric, T/Tnorm = a + b·θ + c·θ² + d·θ³, 0 = straight,
// divided by the top of the curve (1.296 / 1.279), held outside the measured range. The same for both sexes.
// Shoulder, trunk and hip ab/adduction/rotation have no curve (no source): factor 1.

const D = Math.PI / 180;

// [C2, C3 (rad)] per direction, table 3
const TABLE = {
  female: { 'hip.ext': [0.697, 1.242], 'hip.flex': [0.650, -0.350], 'knee.ext': [1.187, 1.274], 'knee.flex': [0.873, 0.635],
    'ankle.plantar': [1.399, 0.424], 'ankle.dorsi': [1.079, -0.302] },
  male: { 'hip.ext': [0.958, 0.932], 'hip.flex': [0.738, -0.214], 'knee.ext': [1.258, 1.133], 'knee.flex': [0.869, 0.522],
    'ankle.plantar': [1.391, 0.408], 'ankle.dorsi': [1.510, -0.187] },
};
// The angle is held at the ends of the measured range (rad; Anderson §3): the cosine is not extrapolated.
// Exception, taken over from the research prototype [assumption]: plantar flexion has no lower end, so the calf keeps losing
// strength on a pointed foot until FLOOR (the measured range ends at −0.6 rad).
const RANGE = { hip: [-0.5, 1.3], knee: [0, 1.8], ankle: [-0.6, 0.5] };
const CUBIC = { 'elbow.flex': { k: [0.896, -1.31, 2.01, -0.648], range: [32, 120] }, 'elbow.ext': { k: [-0.417, 4.27, -3.35, 0.773], range: [20, 116] } }; // range in degrees
for (const c of Object.values(CUBIC)) { c.top = 0; for (let d = c.range[0]; d <= c.range[1]; d += 0.01) c.top = Math.max(c.top, cubic(c.k, d * D)); }
function cubic(k, x) { return k[0] + x * (k[1] + x * (k[2] + x * k[3])); }
// Bending an elbow that is already bent far, part of the top: 32 young adults, isometric at 130° against 90°, 0.73–0.85 (Sato et al. 2021, PMC8489980). Held beyond 130° [assumption].
export const AT130 = 0.75;
const NO_LOWER_END = 'ankle.plantar';
const FLOOR = 0.05; // [assumption] never less than 5 % of the peak (nothing is divided by zero)

// Factor (FLOOR..1) for 'hip.ext', 'knee.flex', 'ankle.plantar', … at the joint angle in degrees; 1 where there is no curve.
export function curveFactor(sex, key, deg) {
  if (key === 'elbow.flex' && deg > 120) { const x = cubic(CUBIC[key].k, 120 * D) / CUBIC[key].top; return x + (AT130 - x) * Math.min(1, (deg - 120) / 10); }
  const e = CUBIC[key]; if (e) return Math.max(FLOOR, cubic(e.k, Math.min(e.range[1], Math.max(e.range[0], deg)) * D) / e.top);
  const c = TABLE[sex === 'male' ? 'male' : 'female'][key]; // a child uses the female columns, as in strength.js [assumption]
  if (!c) return 1;
  const range = RANGE[key.slice(0, key.indexOf('.'))];
  const th = Math.min(range[1], Math.max(key === NO_LOWER_END ? -Infinity : range[0], deg * D));
  const x = c[0] * (th - c[1]);
  return Math.abs(x) > Math.PI / 2 ? FLOOR : Math.max(FLOOR, Math.cos(x));
}

// Angle of a joint in the pose angles of anatomy.js (ang = P.ang[n]: flex, kflex, dorsi, eflex in degrees)
export const curveAngle = (joint, ang) => (joint === 'elbow' ? ang.eflex : joint === 'hip' ? ang.flex : joint === 'knee' ? ang.kflex : ang.dorsi);
