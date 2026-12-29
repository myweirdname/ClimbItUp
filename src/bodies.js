// Body measurements of the character, measured in the T-pose with character.js measureBody()
// (shoulder joint and hip joint relative to the hip bone, arm and leg length in metres). character.js warns in the console if the
// model no longer matches. One row per character: another one needs a row in every table here and in thickness.js (SHAPE, HULL, SHOE).
import * as THREE from './three.js';

const body = (sx, sy, hx, hy, arm, leg) => ({
  off: {
    lh: new THREE.Vector3(-sx, sy, 0), rh: new THREE.Vector3(sx, sy, 0),
    lf: new THREE.Vector3(-hx, hy, 0), rf: new THREE.Vector3(hx, hy, 0),
  },
  len: { lh: arm, rh: arm, lf: leg, rf: leg },
});

export const BODIES = {
  'ErikaArcher.glb': body(0.152, 0.398, 0.082, -0.068, 0.562, 0.889),
};
for (const [key, b] of Object.entries(BODIES)) b.key = key;
// A body may also have joints and strength of its own: limber = { reach, shift } (anatomy.js jointsOf), strong = { arm, leg, hip, trunk, grip }: factors on the strength that follows from mass, height and sex. Erika has neither: she is
// the standard body, a flexible woman (2 SD beyond the average).

// Mass (kg), height (m) and sex per body – for body/mass.js and body/strength.js. Height = measured on the model (T-pose, bone HeadTop_End × 0.01).
// Mass = BMI × height², BMI of climbers: women 21.1 (Baláš 2014, J Hum Kinet 44:75: intermediate female climbers 57.4 kg / 1.65 m),
// men 22.4 (Vereide 2022, Front Sports Act Living 4:888061: advanced male climbers 72.5 kg / 1.801 m). Sex from the character's appearance.
const BMI = { female: 21.1, male: 22.4 };
const PHYS = { 'ErikaArcher.glb': [1.777, 'female'] };
for (const [key, [height, sex]] of Object.entries(PHYS)) Object.assign(BODIES[key], { height, sex, mass: +(BMI[sex] * height * height).toFixed(1) });

// Thicknesses (m) per character, measured on load with measureThickness (thickness.js: in the T-pose, skin weights, 90th
// percentile; torso/chest/head = one radius = depth to the front; arms/legs = cone [start radius, end radius]). character.js uses THIS
// table and warns if the model no longer matches. Foot: measured, not used (thickness.js).
// Clothing counts as thickness (decision 2026-12-14): Erika's long tunic and boots make her thigh and shin thicker.
const thick = (torso, chest, head, upperArm, forearm, thigh, shin, foot) => ({ torso, chest, head, upperArm, forearm, thigh, shin, foot });
export const THICK = {
  'ErikaArcher.glb': thick(0.149, 0.116, 0.123, [0.098, 0.042], [0.057, 0.04], [0.146, 0.104], [0.092, 0.053], [0.094, 0.075]),
};
