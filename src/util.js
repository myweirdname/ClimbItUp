// Kleine gedeelde hulpstukken: kant van een ledemaat, afstand tot een lijnstuk, gedempte veer, methoden toevoegen.
// Let op: de rekenvolgorde is bewust exact die van de vroegere kopieën – anders verandert het spoor van de
// regressietest (tools/regress.js) door afronding.
import * as THREE from 'three';

// Kant van elk ledemaat (links −1, rechts +1) en het ledemaat aan de andere kant
export const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
export const PAIR = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };

// Afstand van punt p tot lijnstuk a-b
const _ab = new THREE.Vector3(), _ap = new THREE.Vector3();
export function segDist(p, a, b) {
  _ab.subVectors(b, a);
  const t = Math.max(0, Math.min(1, _ap.subVectors(p, a).dot(_ab) / Math.max(_ab.lengthSq(), 1e-9)));
  return p.distanceTo(_ap.copy(a).addScaledVector(_ab, t));
}

// Kritisch gedempte veer (zoals Unity's SmoothDamp): x gaat naar target met snelheid v, zonder overschieten.
// T = halftijd-achtige tijdconstante (s). Drie vormen: Vector3 (in place), rij getallen (in place), één getal.
const dampCoef = (T, dt) => {
  const w = 2 / T, k = w * dt;
  return [w, 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k)];
};
export function smoothDamp(x, v, target, T, dt) {
  const [w, e] = dampCoef(T, dt);
  const change = x.clone().sub(target);
  const temp = v.clone().addScaledVector(change, w).multiplyScalar(dt);
  v.sub(temp.clone().multiplyScalar(w)).multiplyScalar(e);
  x.copy(target).add(change.add(temp).multiplyScalar(e));
}
export function smoothDampArr(x, v, goal, T, dt) {
  const [w, e] = dampCoef(T, dt);
  for (let i = 0; i < x.length; i++) {
    const change = x[i] - goal[i], temp = (v[i] + w * change) * dt;
    v[i] = (v[i] - w * temp) * e;
    x[i] = goal[i] + (change + temp) * e;
  }
  return x;
}
// één getal: geeft [nieuwe x, nieuwe v]
export function smoothDamp1(x, v, target, T, dt) {
  const [w, e] = dampCoef(T, dt);
  const change = x - target, temp = (v + w * change) * dt;
  return [target + (change + temp) * e, (v - w * temp) * e];
}

// Methoden uit een ander bestand aan een klasse hangen, net als gewone klassemethoden (niet opsombaar). Zo blijft
// RigClimber één object (`this`) terwijl elk deel van het lichaam zijn eigen bestand heeft (src/body/*.js).
export function addMethods(cls, ...parts) {
  for (const part of parts) {
    for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(part))) {
      if (k in cls.prototype) throw new Error(`addMethods: ${cls.name}.${k} bestaat al`);
      Object.defineProperty(cls.prototype, k, { ...d, enumerable: false });
    }
  }
}
