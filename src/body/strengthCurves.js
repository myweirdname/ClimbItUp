// Leg strength as a function of the joint angle: a factor on the peak moments of strength.js (which are Anderson's C1 values).
// Pure arithmetic, no three.js (browser and Node).
//
// Source: Anderson, Madigan & Nussbaum 2007 (J Biomech 40:3105, doi 10.1016/j.jbiomech.2007.03.022), isometric part of the model,
// T(θ) = C1·cos(C2·(θ − C3)), table 3, 18–25 years, θ in rad, + = flexion / dorsiflexion.
// Elbow: Pinter et al. 2010 (J Electromyogr Kinesiol 20:923), 11 people, isometric, T/Tnorm = a + b·θ + c·θ² + d·θ³, 0 = straight,
// divided by the top of the curve (1.296 / 1.279), held outside the measured range. The same for both sexes.
// Bending the back backwards: Graves et al. 1990 (see BACK). Shoulder, the other trunk directions and hip ab/adduction/rotation have no curve (no source): factor 1.

import * as Same from '../sameMath.js';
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
// Bending an elbow that is already bent far, part of the top: 32 young adults, isometric at 130° against 90°, 0.73–0.85 (Sato et al. 2021, PMC8489980).
export const AT130 = 0.75;
// An elbow that is almost closed. Women of 18-29 close it to 149° by themselves (Zwerus et al. 2017, 57 women): there the muscles give all they have just to keep it closed (share 1) and nothing is
// left to pull with. Further needs a push from outside. No source gives the course before that: [assumption] as steep as the general end-of-range curve (passive.js), ×4 per 10°.
// The share is an end-of-range cost (passive.js); the strength that is left falls from AT130 at 130° to nothing at 149° along the same curve.
export const ELBOW_OWN = 149, ELBOW_STEP = 10;
export const elbowShare = (deg) => Same.pow(4, (deg - ELBOW_OWN) / ELBOW_STEP);
// Straightening the back: Graves et al. 1990 (Spine 15:289, 80 women, isometric, pelvis fixed): 237.3 N·m in full flexion, 134.6 in full extension, a straight line over 72° ("linear and descending
// from flexion to extension"). The normal range in anatomy.js is 45° flexion + 25° extension = 70°, so their full extension = 25° hollow [assumption]. strength.js is taken as the upright value.
// Held beyond 25° hollow. A round back gets no more than the upright value: the gain measured there (54 N·m) is less than what the stretched tissue gives (61 N·m at 31° in passive.js), which counts already.
export const BACK = { flexed: 237.3, extended: 134.6, range: 72, end: 25 };
const BACK_ROUND = 2; // degrees on both sides of upright and of the end without a kink, as ROUND in passive.js [assumption]
const ramp = (x) => (x <= -BACK_ROUND ? 0 : x >= BACK_ROUND ? x : Same.sq(x + BACK_ROUND) / (4 * BACK_ROUND));
export function backFactor(flex) { // flex: + = round, − = hollow (degrees)
  const slope = (BACK.flexed - BACK.extended) / BACK.range, upright = BACK.extended + slope * BACK.end;
  return 1 - slope / upright * (ramp(-flex) - ramp(-flex - BACK.end));
}
const NO_LOWER_END = 'ankle.plantar';
// What every name needs, by name. A Map, not TABLE[sex][key]: a name put together at run time makes the browser engine throw its fast version of curveFactor away at every call (seen in V8: 700 times in a few seconds)
const CURVE = Object.fromEntries(['female', 'male'].map((s) => [s, new Map(Object.entries(TABLE[s]).map(([k, c]) => { const range = RANGE[k.slice(0, k.indexOf('.'))]; return [k, { cubic: null, bend: false, c, low: k === NO_LOWER_END ? -Infinity : range[0], high: range[1] }]; }))]));
for (const m of Object.values(CURVE)) for (const [k, e] of Object.entries(CUBIC)) m.set(k, { cubic: e, bend: k === 'elbow.flex', c: null, low: 0, high: 0 });
export const curveOf = (sex, key) => (sex === 'male' ? CURVE.male : CURVE.female).get(key); // the numbers of a curve
const FLOOR = 0.05; // [assumption] never less than 5 % of the peak (nothing is divided by zero)

// Factor (FLOOR..1) for 'hip.ext', 'knee.flex', 'ankle.plantar', … at the joint angle in degrees; 1 where there is no curve.
export function curveFactor(sex, key, deg) {
  const q = (sex === 'male' ? CURVE.male : CURVE.female).get(key); if (!q) return 1; // a child uses the female columns, as in strength.js [assumption]
  const e = q.cubic; if (e) {
    if (q.bend && deg > 130) return Math.max(FLOOR, AT130 * (1 - elbowShare(deg)) / (1 - elbowShare(130)));
    if (q.bend && deg > 120) { const x = cubic(e.k, 120 * D) / e.top; return x + (AT130 - x) * (deg - 120) / 10; }
    return Math.max(FLOOR, cubic(e.k, Math.min(e.range[1], Math.max(e.range[0], deg)) * D) / e.top);
  }
  const c = q.c, th = Math.min(q.high, Math.max(q.low, deg * D));
  const x = c[0] * (th - c[1]);
  return Math.abs(x) > Math.PI / 2 ? FLOOR : Math.max(FLOOR, Same.cos(x));
}

// Angle of a joint in the pose angles of anatomy.js (ang = P.ang[n]: flex, kflex, dorsi, eflex in degrees)
export const curveAngle = (joint, ang) => (joint === 'elbow' ? ang.eflex : joint === 'hip' ? ang.flex : joint === 'knee' ? ang.kflex : ang.dorsi);
