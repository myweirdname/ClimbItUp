import * as THREE from 'three';
import { holdFrame } from './frame.js';

// Soorten grepen: hoe goed je ze kan vasthouden (grip: hoger = zwaarder voor je armen),
// hoe diep ze uit de wand steken en hun kleur op de natuurlijke wand (kleur = soort).
// top/front: bovenkant van de greep t.o.v. het midden en voorkant (afstand tot de wand), gemeten op de echte
// meshes (gemiddeld over de willekeurige kanteling) – nodig om pols en enkel juist te plaatsen.
export const HOLD_TYPES = {
  jug:    { color: 0xf28c28, grip: 0.5, depth: 0.065, top: 0.064, front: 0.098, label: 'jug' },
  edge:   { color: 0x3fbf5f, grip: 1.0, depth: 0.06,  top: 0.026, front: 0.06,  label: 'richel' },
  crimp:  { color: 0x3b7bd8, grip: 1.6, depth: 0.035, top: 0.016, front: 0.035, label: 'crimp' },
  sloper: { color: 0x9b59b6, grip: 1.3, depth: 0.045, top: 0.069, front: 0.066, label: 'sloper' },
  top:    { color: 0xffd23f, grip: 0.4, depth: 0.1,   top: 0.04,  front: 0.10,  label: 'top' },
};

// Grepen als bol (voor botsingen met het lichaam): straal per soort, middelpunt op de greep
export const HOLD_RADIUS = { jug: 0.07, edge: 0.065, crimp: 0.04, sloper: 0.08, top: 0.06 };

// Waar pols (hand) of enkel (voet) komt als ze een greep vasthebben: de vingers haken over de bovenkant,
// de tenen staan op de bovenkant. Eén definitie voor de spelregels én het zichtbare lichaam (rig.js),
// anders denkt de planner dat een arm gestrekt is terwijl het personage hem moet buigen.
export const GRIP = {
  hand: { below: 0.075, out: 0.04 }, // pols 7,5 cm onder de bovenkant, 4 cm voor de greep
  foot: { above: 0.08, out: 0.1 },   // enkel 8 cm boven de bovenkant, 10 cm voor de greep
};
// x, y = middelpunt van de greep in zijn greepframe (frame.js; natuurlijke wand = wereld), uitkomst ook in dat frame
// (z = afstand tot het wandoppervlak). Naar de wereld: gripWorld hieronder.
export function gripPoint(x, y, type, hand) {
  const t = HOLD_TYPES[type];
  return hand
    ? { x, y: y + t.top - GRIP.hand.below, z: t.front + GRIP.hand.out }
    : { x, y: y + t.top + GRIP.foot.above, z: t.front + GRIP.foot.out };
}

// Pols (hand) / enkel (voet) op greep `hold` in de wereld, via zijn greepframe
export function gripWorld(hold, hand) {
  const F = holdFrame(hold);
  const h = F.ident ? hold.pos : F.toLocal(hold.pos), g = gripPoint(h.x, h.y, hold.type, hand);
  return F.toWorld(new THREE.Vector3(g.x, g.y, g.z));
}

// Matchen (twee handen of voeten op één greep): elk zijn eigen helft, een kwart van de breedte van de greep naast het
// midden (minstens 4,5 cm) – zoals sideX in rig.js met de bounding box van de (gekantelde) greep. Breedte uit de vorm
// in wall.js: jug/sloper = afgeplatte bol (halve assen a × b), edge/crimp/top = balkje (w × h). rot = draaiing van de greep rond
// zijn normaal (holdRot: natuurlijke wand mesh.rotation.z, zaal hold.rot = draai).
export const holdRot = (hold) => hold.rot ?? hold.mesh?.rotation.z ?? 0;
const SHAPE = { jug: [0.09375, 0.0525, 1], sloper: [0.12, 0.055, 1], edge: [0.08, 0.0175, 0], crimp: [0.045, 0.011, 0], top: [0.25, 0.04, 0] };
export function shareOffset(type, rot = 0) {
  const [a, b, round] = SHAPE[type] || SHAPE.edge, c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
  const half = round ? Math.sqrt((a * c) ** 2 + (b * s) ** 2) : a * c + b * s;
  return Math.max(half / 2, 0.045);
}

export const TOP_Y = 12.15;   // hoogte van de topgreep
export const X_LIMIT = 1.75;  // grepen blijven binnen de wand (|x|)
