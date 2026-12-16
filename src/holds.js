import * as THREE from 'three';
import { holdFrame } from './frame.js';

// Hold types: how well you can hold them (grip: higher = harder on your arms),
// how far they stick out of the wall and their colour on the natural wall (colour = type).
// top/front: top of the hold relative to the centre and front (distance to the wall), measured on the real
// meshes (averaged over the random tilt) – needed to place wrist and ankle correctly.
export const HOLD_TYPES = {
  jug:    { color: 0xf28c28, grip: 0.5, depth: 0.065, top: 0.064, front: 0.098, label: 'jug' },
  edge:   { color: 0x3fbf5f, grip: 1.0, depth: 0.06,  top: 0.026, front: 0.06,  label: 'ledge' },
  crimp:  { color: 0x3b7bd8, grip: 1.6, depth: 0.035, top: 0.016, front: 0.035, label: 'crimp' },
  sloper: { color: 0x9b59b6, grip: 1.3, depth: 0.045, top: 0.069, front: 0.066, label: 'sloper' },
  top:    { color: 0xffd23f, grip: 0.4, depth: 0.1,   top: 0.04,  front: 0.10,  label: 'top' },
};

// Holds as a sphere (for collisions with the body): radius per type, centre on the hold
export const HOLD_RADIUS = { jug: 0.07, edge: 0.065, crimp: 0.04, sloper: 0.08, top: 0.06 };

// Where the wrist (hand) or ankle (foot) goes when they are on a hold: the fingers hook over the top,
// the toes stand on the top. One definition for the game rules and the visible body (rig.js),
// otherwise the planner thinks an arm is straight while the character has to bend it.
export const GRIP = {
  hand: { below: 0.075, out: 0.04 }, // wrist 7.5 cm below the top, 4 cm in front of the hold
  foot: { above: 0.08, out: 0.1 },   // ankle 8 cm above the top, 10 cm in front of the hold
};
// x, y = centre of the hold in its hold frame (frame.js; natural wall = world), result also in that frame
// (z = distance to the wall surface). To the world: gripWorld below.
export function gripPoint(x, y, type, hand) {
  const t = HOLD_TYPES[type];
  return hand
    ? { x, y: y + t.top - GRIP.hand.below, z: t.front + GRIP.hand.out }
    : { x, y: y + t.top + GRIP.foot.above, z: t.front + GRIP.foot.out };
}

// Wrist (hand) / ankle (foot) on hold `hold` in the world, via its hold frame
export function gripWorld(hold, hand) {
  const F = holdFrame(hold);
  const h = F.ident ? hold.pos : F.toLocal(hold.pos), g = gripPoint(h.x, h.y, hold.type, hand);
  return F.toWorld(new THREE.Vector3(g.x, g.y, g.z));
}

// Matching (two hands or feet on one hold): each its own half, a quarter of the width of the hold next to the
// centre (at least 4.5 cm) – like sideX in rig.js with the bounding box of the (tilted) hold. Width from the shape
// in wall.js: jug/sloper = flattened sphere (half axes a × b), edge/crimp/top = bar (w × h). rot = rotation of the hold about
// its normal (holdRot: natural wall mesh.rotation.z, hall hold.rot = holdTurn).
export const holdRot = (hold) => hold.rot ?? hold.mesh?.rotation.z ?? 0;
const SHAPE = { jug: [0.09375, 0.0525, 1], sloper: [0.12, 0.055, 1], edge: [0.08, 0.0175, 0], crimp: [0.045, 0.011, 0], top: [0.25, 0.04, 0] };
export function shareOffset(type, rot = 0) {
  const [a, b, round] = SHAPE[type] || SHAPE.edge, c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
  const half = round ? Math.sqrt((a * c) ** 2 + (b * s) ** 2) : a * c + b * s;
  return Math.max(half / 2, 0.045);
}

export const TOP_Y = 12.15;   // height of the top hold
export const X_LIMIT = 1.75;  // holds stay within the wall (|x|)
