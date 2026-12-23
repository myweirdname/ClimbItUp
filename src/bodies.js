// Body measurements of all characters, measured in the T-pose with RigClimber.measureBody()
// (shoulder joint and hip joint relative to the hip bone, arm and leg length in metres).
// The wall check uses them to guarantee that every character can reach the top, even before
// the character has loaded. RigClimber warns in the console if a model no longer matches.
import * as THREE from './three.js';

const body = (sx, sy, hx, hy, arm, leg) => ({
  off: {
    lh: new THREE.Vector3(-sx, sy, 0), rh: new THREE.Vector3(sx, sy, 0),
    lf: new THREE.Vector3(-hx, hy, 0), rf: new THREE.Vector3(hx, hy, 0),
  },
  len: { lh: arm, rh: arm, lf: leg, rf: leg },
});

export const BODIES = {
  'Megan.glb':       body(0.156, 0.402, 0.089, -0.05, 0.5, 0.857),
  'Sophie.glb':      body(0.18, 0.439, 0.103, -0.055, 0.469, 0.805),
  'ErikaArcher.glb': body(0.152, 0.398, 0.082, -0.068, 0.562, 0.889),
  'Ninja.glb':       body(0.205, 0.473, 0.093, -0.061, 0.519, 0.761),
  'Amy.glb':         body(0.128, 0.363, 0.076, -0.048, 0.389, 0.571),
  'XBot.glb':        body(0.152, 0.398, 0.082, -0.068, 0.562, 0.889),
  stick:             body(0.19, 0.52, 0.11, 0, 0.62, 0.89), // = the stick figure (stickClimber.js), default of Rules
};

// key (file) per body: the game rules use it to look up the reachability map (reach.js)
for (const [key, b] of Object.entries(BODIES)) b.key = key;

// Mass (kg), height (m) and sex per body – for body/mass.js and body/strength.js (step 0c: a measure only, the game does not use
// them yet). Height = measured on the model (T-pose, bone HeadTop_End × 0.01 as in rigClimber; Ninja has no such bone → height of
// the mesh box). X Bot = test dummy with Erika's skeleton → Erika's values. Stick figure: 1.80 m (ASSUMPTION).
// Mass = BMI × height², BMI of climbers: women 21.1 (Baláš 2014, J Hum Kinet 44:75: intermediate female climbers 57.4 kg / 1.65 m),
// men 22.4 (Vereide 2022, Front Sports Act Living 4:888061: advanced male climbers 72.5 kg / 1.801 m), child 16.5 (ASSUMPTION:
// ~median at 10 years). Sex from the character's appearance (ASSUMPTION for the stick figure: male).
const BMI = { female: 21.1, male: 22.4, child: 16.5 };
const PHYS = {
  'Megan.glb': [1.746, 'female'], 'Sophie.glb': [1.763, 'female'], 'ErikaArcher.glb': [1.777, 'female'], 'Ninja.glb': [1.752, 'male'],
  'Amy.glb': [1.429, 'female', 'child'], 'XBot.glb': [1.777, 'female'], stick: [1.80, 'male'],
};
for (const [key, [height, sex, group]] of Object.entries(PHYS)) {
  Object.assign(BODIES[key], { height, sex, mass: +(BMI[group || sex] * height * height).toFixed(1) });
}

// Reference body of the natural wall (decision B4, 2026-12-05): holds are added to the wall until THIS
// body reaches the top; the characters themselves are only measured and reported (RPG: one fixed wall, characters differ
// in whether and how they climb it). Average measurements of the adult bodies: Megan, Sophie, Erika Archer, Ninja
// (X Bot = test dummy with exactly Erika's measurements: does not count separately). The joint model (reachability map, reach.js)
// is that of the adult character with the closest arm and leg length, scaled to the average lengths.
export const ADULTS = ['Megan.glb', 'Sophie.glb', 'ErikaArcher.glb', 'Ninja.glb'];
const mean = (f) => ADULTS.reduce((s, k) => s + f(BODIES[k]), 0) / ADULTS.length;
export const REFERENCE = body(mean((b) => b.off.rh.x), mean((b) => b.off.rh.y), mean((b) => b.off.rf.x), mean((b) => b.off.rf.y),
  mean((b) => b.len.lh), mean((b) => b.len.lf));
REFERENCE.key = 'average';
// (mass/height: mean of the adults; sex: 3 of the 4 adults are women – ASSUMPTION)
Object.assign(REFERENCE, { height: mean((b) => b.height), mass: +mean((b) => b.mass).toFixed(1), sex: 'female' });
REFERENCE.like = ADULTS.slice().sort((a, b) => {
  const d = (k) => Math.hypot(BODIES[k].len.lh - REFERENCE.len.lh, BODIES[k].len.lf - REFERENCE.len.lf);
  return d(a) - d(b);
})[0];

// Child size: the wall is not filled in for them by default (that makes it overcrowded)
export const KIDS = ['Amy.glb'];

// Thicknesses (m) per character, measured on load with measureThickness (thickness.js: in the T-pose, skin weights, 90th
// percentile; torso/chest/head = one radius = depth to the front; arms/legs = cone [start radius, end radius]). Needed before the
// character has loaded (the rules use them: knee/elbow clear of the wall, reach.js CLEAR_Z). RigClimber uses THIS
// table and warns if the model no longer matches. Foot: measured, not used yet (thickness.js). Stick figure: STD.
const thick = (torso, chest, head, upperArm, forearm, thigh, shin, foot) => ({ torso, chest, head, upperArm, forearm, thigh, shin, foot });
export const THICK = {
  'Megan.glb':       thick(0.146, 0.148, 0.151, [0.064, 0.04], [0.041, 0.03], [0.112, 0.067], [0.071, 0.066], [0.074, 0.057]),
  'Sophie.glb':      thick(0.154, 0.15, 0.143, [0.071, 0.06], [0.056, 0.04], [0.101, 0.066], [0.07, 0.046], [0.107, 0.066]),
  'ErikaArcher.glb': thick(0.149, 0.116, 0.123, [0.098, 0.042], [0.057, 0.04], [0.146, 0.104], [0.092, 0.053], [0.094, 0.075]),
  'Ninja.glb':       thick(0.128, 0.163, 0.119, [0.096, 0.063], [0.069, 0.05], [0.116, 0.113], [0.106, 0.066], [0.12, 0.083]),
  'Amy.glb':         thick(0.104, 0.079, 0.115, [0.046, 0.03], [0.027, 0.022], [0.082, 0.066], [0.055, 0.05], [0.089, 0.06]),
  'XBot.glb':        thick(0.123, 0.081, 0.125, [0.054, 0.052], [0.052, 0.042], [0.115, 0.073], [0.072, 0.049], [0.081, 0.057]),
};
// Clothing counts as thickness (decision 2026-12-14): Erika's long tunic and boots make her thigh and shin thicker
// (knee further from the wall). For comparison (debug screen "clothing", ?clothing=0): clothing does NOT count – where loose clothing
// sits without a body under it in the model, the shape of a character with the SAME skeleton (same measurements in BODIES):
//  - Erika: tunic down past the knee + boots with a wide shaft → thigh and shin of X Bot (bare test dummy, Erika's skeleton).
// (Tight clothing – jeans, T-shirt, sweater, Ninja suit – is the only body the model has: always stays.)
export const CLOTHED = { 'ErikaArcher.glb': { thigh: 'XBot.glb', shin: 'XBot.glb' } };
export const CLOTHING = typeof location === 'undefined' || new URLSearchParams(location.search).get('clothing') !== '0';
if (!CLOTHING) {
  for (const [key, parts] of Object.entries(CLOTHED)) {
    THICK[key] = { ...THICK[key] };
    for (const [k, src] of Object.entries(parts)) THICK[key][k] = THICK[src][k];
  }
}
// reference body: average thickness of the adults (like the measurements above; cones per end)
const PARTS = Object.keys(thick());
const avg = (f) => ADULTS.reduce((s, k) => s + f(THICK[k]), 0) / ADULTS.length;
THICK[REFERENCE.key] = Object.fromEntries(PARTS.map((k) => [k, typeof THICK['Megan.glb'][k] === 'number' ? avg((t) => t[k]) : [0, 1].map((i) => avg((t) => t[k][i]))]));
// thicknesses of a body (key as in BODIES); unknown (stick figure) = null → the fixed STD values
export const thickOf = (key) => THICK[key] || null;

// Characters with the same measurements only need to be checked once
export function uniqueBodies() {
  const out = [];
  for (const [key, b] of Object.entries(BODIES)) {
    const same = out.find((o) => o.body.len.lh === b.len.lh && o.body.len.lf === b.len.lf &&
      o.body.off.rh.x === b.off.rh.x && o.body.off.rh.y === b.off.rh.y &&
      JSON.stringify(thickOf(o.body.key)) === JSON.stringify(thickOf(key))); // (thicknesses: knee/elbow clear in the rules)
    if (same) same.keys.push(key);
    else out.push({ keys: [key], body: b, kid: KIDS.includes(key) });
  }
  return out;
}
