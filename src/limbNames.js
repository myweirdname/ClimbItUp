// The four limbs and where each of them touches its hold. Shared by both bodies and the screen; no game rules.
import * as THREE from 'three';
import { gripWorld } from './holds.js';

export const LIMBS = ['lh', 'rh', 'lf', 'rf'];
export const isHand = (n) => n === 'lh' || n === 'rh';
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// Where wrist/ankle goes on this hold (see gripPoint in holds.js: same point as the visible character)
export function contactPoint(hold, name) {
  if (!hold.type) return hold.pos.clone().add(isHand(name) ? V(0, 0.03, 0.05) : V(0, 0.05, 0.07)); // old route code
  return gripWorld(hold, isHand(name)); // (world, via the hold frame)
}

// Limbs that are holding a hold now, as contacts { name, pos, hold } (limbs = Climber.limbs)
export function contactsOf(limbs) {
  return LIMBS.filter((n) => limbs[n].hold).map((n) => ({ name: n, pos: limbs[n].pos, hold: limbs[n].hold }));
}
