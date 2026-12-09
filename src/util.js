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

// Kortste afstand tussen lijnstukken p1–q1 en p2–q2 (Ericson, Real-Time Collision Detection, 5.1.9): botsing tussen twee
// ledematen (as tot as)
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export function segSeg(p1, q1, p2, q2) {
  const d1x = q1.x - p1.x, d1y = q1.y - p1.y, d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x, d2y = q2.y - p2.y, d2z = q2.z - p2.z;
  const rx = p1.x - p2.x, ry = p1.y - p2.y, rz = p1.z - p2.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z, f = d2x * rx + d2y * ry + d2z * rz;
  const EPS = 1e-12;
  let s, t;
  if (a <= EPS && e <= EPS) return Math.sqrt(rx * rx + ry * ry + rz * rz);
  if (a <= EPS) { s = 0; t = clamp01(f / e); } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= EPS) { t = 0; s = clamp01(-c / a); } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z, den = a * e - b * b;
      s = den !== 0 ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  const x = rx + d1x * s - d2x * t, y = ry + d1y * s - d2y * t, z = rz + d1z * s - d2z * t;
  return Math.sqrt(x * x + y * y + z * z);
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

// Werk in stukjes (audit stap 6, hapering): het zware rekenwerk van een nieuwe stand (stance.js, body/transition.js) is
// een generator die na elk klein stukje `yield` doet. runSync rekent alles in één keer uit (zelfde resultaat, zelfde
// rekenvolgorde); RigClimber.update spreidt het over beelden (hoogstens een tijdsbudget per beeld).
export function runSync(gen) {
  for (;;) { const r = gen.next(); if (r.done) return r.value; }
}
