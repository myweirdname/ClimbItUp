// Coordinate frames (hall step a1, 2026-12-10). The body no longer computes
// with "wall = plane z = 0, up = +y", but in two kinds of frames (+ gravity env.g and the shape `wall`, see
// wallShape.js):
//  - HOLD FRAME (per hold, hold.frame): o = point on the wall surface at the hold, n = normal (away from the wall), up =
//    grip direction (where the edge points to: the fingers hook over it), side = sideways (up × n). Wrist/ankle
//    (gripPoint), fingers/thumb, the foot, matching and the box of the hold live in it. No hold.frame = the world (natural wall).
//  - STANCE FRAME (per climber, ClimberState.standF): o, u (sideways, ⊥ gravity), v (up along the wall), n (away from the wall).
//    The numbers of a stance (pelvis: place, distance to the wall, rotation …) and the zero direction of knee/elbow live in it:
//    in this frame the wall *is* "z = 0" again.
// On the natural wall both are the world (ident): every conversion then takes the fast path (nothing to convert).
// The stance frame is chosen at reset and then stays; there is no switch to another frame on the way (kink, roof).
import * as Same from './sameMath.js';
import * as THREE from './three.js';
import { wall, env } from './wallShape.js';

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const isAxis = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;

export class Frame {
  // o = origin; x, y, z = axes (unit vectors, right-handed). Stance frame: (u, v, n); hold frame: (side, up, n).
  constructor(o, x, y, z) {
    this.o = o.clone(); this.x = x.clone().normalize(); this.y = y.clone().normalize(); this.z = z.clone().normalize();
    this.ident = isAxis(this.o, new THREE.Vector3()) && isAxis(this.x, X) && isAxis(this.y, Y) && isAxis(this.z, Z);
    this.q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(this.x, this.y, this.z));
  }
  // names for the stance frame (u sideways, v up along the wall, n away from the wall) and the hold frame (side, up, n)
  get u() { return this.x; } get v() { return this.y; } get n() { return this.z; }
  get side() { return this.x; } get up() { return this.y; }
  // point (world ↔ frame); out may be p itself
  toWorld(p, out = new THREE.Vector3()) {
    if (this.ident) return out.copy(p);
    const { x, y, z } = p;
    return out.copy(this.o).addScaledVector(this.x, x).addScaledVector(this.y, y).addScaledVector(this.z, z);
  }
  toLocal(p, out = new THREE.Vector3()) {
    if (this.ident) return out.copy(p);
    const dx = p.x - this.o.x, dy = p.y - this.o.y, dz = p.z - this.o.z, { x, y, z } = this;
    return out.set(dx * x.x + dy * x.y + dz * x.z, dx * y.x + dy * y.y + dz * y.z, dx * z.x + dy * z.y + dz * z.z);
  }
  // direction (without origin)
  dirToWorld(d, out = new THREE.Vector3()) {
    if (this.ident) return out.copy(d);
    const { x, y, z } = d;
    return out.set(0, 0, 0).addScaledVector(this.x, x).addScaledVector(this.y, y).addScaledVector(this.z, z);
  }
  dirToLocal(d, out = new THREE.Vector3()) {
    if (this.ident) return out.copy(d);
    const { x, y, z } = this, a = d.x, b = d.y, c = d.z;
    return out.set(a * x.x + b * x.y + c * x.z, a * y.x + b * y.y + c * y.z, a * z.x + b * z.y + c * z.z);
  }
}

// The world as a frame (natural wall)
export const IDENT = new Frame(new THREE.Vector3(), X, Y, Z);

// Frame of a hold (no hold.frame = world)
export const holdFrame = (hold) => (hold && hold.frame) || IDENT;
// Hold frame on a panel: panel axes (U sideways, V up, N away from the wall) rotated by the grip direction `grabAngle` about N
// (π = undercling). `holdTurn` (small rotation for looks, as on the natural wall) does NOT belong in the frame.
export function panelHoldFrame(o, U, V, N, grabAngle = 0) {
  const c = Same.cos(grabAngle), s = Same.sin(grabAngle);
  const side = U.clone().multiplyScalar(c).addScaledVector(V, s), up = V.clone().multiplyScalar(c).addScaledVector(U, -s);
  return new Frame(o, side, up, N);
}

// Gravity seen from a stance frame F (hall step b0): `pitch` = the pelvis pitch (rad, + = upper body back, as in stancePose.js)
// at which the body is upright with respect to gravity (slab 15° → +15°, overhang 20° → −20°), and hy, hz = the horizontal
// direction away from the wall (⊥ gravity, in the plane of v and n) as components along v and n: a point at height y (along v) and
// distance d from the wall is d·hz + (y − y_feet)·hy horizontally in front of the feet (the feet stand on the wall, z = 0).
// Vertical wall (natural wall, S2): pitch 0, hy 0, hz 1 exactly – nothing changes there.
export function gravityIn(F, g = env.g) {
  const d = F.dirToLocal(g, new THREE.Vector3());
  const hy = -d.z * d.y, hz = 1 - d.z * d.z, len = Same.hypot(-d.z * d.x, hy, hz);
  return { pitch: Same.atan2(-d.z, -d.y), hy: hy / len, hz: hz / len };
}

// Stance frame around the contact points `points` (world): n = wall normal at the wall point closest to their centre, u = sideways
// (horizontal: ⊥ gravity and ⊥ n), v = n × u (up along the wall), o = point of that tangent plane closest to the
// origin of the world (so heights in the frame stay comparable with the world: there is a floor). Natural
// wall: exactly the world (IDENT). Under a roof (n ∥ gravity) "sideways" is undefined: then world x (step e: along the lip).
const SAME_WALL = Math.cos(10 * Math.PI / 180); // up to 10 degrees apart is the same wall [assumption: the sections of the hall differ by 15 degrees or more, the natural wall bends gradually]
export function standFrame(points, g = env.g) {
  const m = new THREE.Vector3();
  for (const p of points) m.add(p);
  if (points.length) m.divideScalar(points.length);
  const c = wall.closest(m), n = wall.normal(c);
  // The wall in the middle may be a part that no hand or foot is on: a volume that sticks out between hands and feet (vol-1: its slanted underside, 40 degrees off the wall she climbs). In that frame "away from the wall" is wrong,
  // and a stance higher up is looked for a metre from the wall. Then the wall at the contacts themselves counts: the mean of their normals, at the mean of their places
  const at = points.map((p) => wall.closest(p)), ns = at.map((p) => wall.normal(p));
  if (ns.length && ns.every((q) => q.dot(n) < SAME_WALL)) { const sum = new THREE.Vector3(); for (const q of ns) sum.add(q); if (sum.lengthSq() > 0.25) { n.copy(sum.normalize()); c.set(0, 0, 0); for (const p of at) c.add(p); c.divideScalar(at.length); } }
  const u = new THREE.Vector3().crossVectors(n, g);
  if (u.lengthSq() < 1e-12) u.copy(X).addScaledVector(n, -n.x); // (roof: world x, made perpendicular to n)
  u.normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const o = n.clone().multiplyScalar(c.dot(n));
  const F = new Frame(o, u, v, n);
  return F.ident ? IDENT : F;
}
