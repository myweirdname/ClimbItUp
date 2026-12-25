// Small shared helpers: side of a limb, distance to a line segment, adding methods.
import * as THREE from './three.js';

// Side of each limb (left −1, right +1) and the limb on the other side
export const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
export const PAIR = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };

// Distance from point p to segment a-b
const _ab = new THREE.Vector3(), _ap = new THREE.Vector3();
export function segDist(p, a, b) {
  _ab.subVectors(b, a);
  const t = Math.max(0, Math.min(1, _ap.subVectors(p, a).dot(_ab) / Math.max(_ab.lengthSq(), 1e-9)));
  return p.distanceTo(_ap.copy(a).addScaledVector(_ab, t));
}

// Position (0..1) on segment a–b of the point closest to p (same computation as segDist)
export function segT(p, a, b) {
  _ab.subVectors(b, a);
  return Math.max(0, Math.min(1, _ap.subVectors(p, a).dot(_ab) / Math.max(_ab.lengthSq(), 1e-9)));
}
// Attach methods from another file to a class, just like normal class methods (not enumerable). This way
// PlannedClimber stays one object (`this`) while loading and measuring the character has its own file (character.js).
export function addMethods(cls, ...parts) {
  for (const part of parts) {
    for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(part))) {
      if (k in cls.prototype) throw new Error(`addMethods: ${cls.name}.${k} already exists`);
      Object.defineProperty(cls.prototype, k, { ...d, enumerable: false });
    }
  }
}
