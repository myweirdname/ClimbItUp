// Node only: the few things of three.js that the search, the made walls (netWalls.js) and the wall shape need, so that tools/netExamples.js can run without a browser. Import this before anything of src/.
import { registerHooks } from 'node:module';
class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  clone() { return new Vector3(this.x, this.y, this.z); }
  copy(a) { return this.set(a.x, a.y, a.z); }
  add(a) { return this.set(this.x + a.x, this.y + a.y, this.z + a.z); }
  sub(a) { return this.set(this.x - a.x, this.y - a.y, this.z - a.z); }
  subVectors(a, b) { return this.set(a.x - b.x, a.y - b.y, a.z - b.z); }
  multiplyScalar(s) { return this.set(this.x * s, this.y * s, this.z * s); }
  divideScalar(s) { return this.multiplyScalar(1 / s); }
  addScaledVector(a, s) { return this.set(this.x + a.x * s, this.y + a.y * s, this.z + a.z * s); }
  negate() { return this.multiplyScalar(-1); }
  dot(a) { return this.x * a.x + this.y * a.y + this.z * a.z; }
  crossVectors(a, b) { return this.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
  lengthSq() { return this.dot(this); }
  length() { return Math.sqrt(this.dot(this)); }
  normalize() { return this.divideScalar(this.length() || 1); }
  distanceToSquared(a) { const x = this.x - a.x, y = this.y - a.y, z = this.z - a.z; return x * x + y * y + z * z; }
  distanceTo(a) { return Math.sqrt(this.distanceToSquared(a)); }
  lerp(a, t) { return this.set(this.x + (a.x - this.x) * t, this.y + (a.y - this.y) * t, this.z + (a.z - this.z) * t); }
}
class Box3 {
  constructor() { this.min = new Vector3(Infinity, Infinity, Infinity); this.max = new Vector3(-Infinity, -Infinity, -Infinity); }
  setFromPoints(l) { for (const q of l) for (const k of ['x', 'y', 'z']) { this.min[k] = Math.min(this.min[k], q[k]); this.max[k] = Math.max(this.max[k], q[k]); } return this; }
}
const src = `export ${Vector3} export ${Box3} export class Vector2 {} export class Quaternion { setFromRotationMatrix() { return this; } } export class Matrix4 { makeBasis() { return this; } } export const MathUtils = { degToRad: (d) => d * Math.PI / 180 };`, url = `data:text/javascript,${encodeURIComponent(src)}`;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.startsWith('https://cdn.jsdelivr.net/npm/three@') ? { url, shortCircuit: true } : next(spec, ctx)) });
