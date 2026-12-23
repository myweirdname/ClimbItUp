// Small shared helpers: side of a limb, distance to a line segment, damped spring, adding methods.
// Note: the order of computation is deliberately exactly that of the former copies – otherwise the trace of the
// regression test (tools/regress.js) changes through rounding.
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
// Like segSeg, but also returns where on both segments: [distance, s (on p1–q1), t (on p2–q2)] (pose audit, cones)
export function segSegST(p1, q1, p2, q2) {
  const d1x = q1.x - p1.x, d1y = q1.y - p1.y, d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x, d2y = q2.y - p2.y, d2z = q2.z - p2.z;
  const rx = p1.x - p2.x, ry = p1.y - p2.y, rz = p1.z - p2.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z, f = d2x * rx + d2y * ry + d2z * rz;
  const EPS = 1e-12;
  let s, t;
  if (a <= EPS && e <= EPS) return [Math.sqrt(rx * rx + ry * ry + rz * rz), 0, 0];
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
  return [Math.sqrt(x * x + y * y + z * z), s, t];
}

// Shortest distance between segments p1–q1 and p2–q2 (Ericson, Real-Time Collision Detection, 5.1.9): collision between two
// limbs (axis to axis)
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

// Critically damped spring (like Unity's SmoothDamp): x goes to target with velocity v, without overshooting.
// T = half-time-like time constant (s). Three forms: Vector3 (in place), array of numbers (in place), one number.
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
// one number: returns [new x, new v]
export function smoothDamp1(x, v, target, T, dt) {
  const [w, e] = dampCoef(T, dt);
  const change = x - target, temp = (v + w * change) * dt;
  return [target + (change + temp) * e, (v - w * temp) * e];
}

// Attach methods from another file to a class, just like normal class methods (not enumerable). This way
// RigClimber stays one object (`this`) while every part of the body has its own file (src/body/*.js).
export function addMethods(cls, ...parts) {
  for (const part of parts) {
    for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(part))) {
      if (k in cls.prototype) throw new Error(`addMethods: ${cls.name}.${k} already exists`);
      Object.defineProperty(cls.prototype, k, { ...d, enumerable: false });
    }
  }
}

// Work in pieces (audit step 6, stutter): the heavy computation of a new stance (stance.js, body/transition.js) is
// a generator that does `yield` after every small piece. runSync computes everything in one go (same result, same
// order of computation); RigClimber.update spreads it over frames (at most a time budget per frame).
export function runSync(gen) {
  for (;;) { const r = gen.next(); if (r.done) return r.value; }
}
