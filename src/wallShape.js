// The rock wall as a SHAPE for the body: how far is a point or a body part from the wall, and in which direction is
// "away from the wall". All collisions of the body with the wall go through these functions (no more loose `z >= …`), so
// that a real 3D wall with relief will later only need another implementation here.
//
// Place in the chain: the yardstick "wall" next to anatomy.js (joints) – used by the stance and path search (stanceCost.js, through situation.js),
// rig.js (penetration), cloth.js and the tests (tools/plannedTest.js, tools/regress.js).
//
// ENVIRONMENT (hall step a1, 2026-12-10): the chain is given its environment instead of assuming "wall = plane z = 0, up = +y":
//  - `wall` = the SHAPE (dist, normal, segDist, depth, closest), selectable with wall.use(shape); default the plane z = 0 (+ z = in front of
//    the wall, the climber's side). Only this decides about collisions ("through the wall"). The test hall uses its own
//    shape (hall/hallShape.js, step a2: union of convex blocks).
//  - `env.g` = GRAVITY (unit vector, default (0, −1, 0)): for everything that has to do with weight (elbow preferably
//    low, centre of mass, falling; balance and "upright").
//  - the frames of hold and stance are in frame.js (hold frame, stance frame).
//
// Rule (decision 2026-12-08): TOUCHING the wall is allowed (knee, foot, forearm against the rock is just climbing),
// going THROUGH it is not. A body part is a "sausage" (segment + thickness r, see bodySegments in rig.js); it goes through the
// wall if it is more than TOUCH deeper than r. TOUCH = 1 cm: the skin may be pressed in this much (and the fixed thicknesses are
// approximations: thigh 7.5 cm radius over its whole length, while a knee is ±5 cm) – a coarser margin would hide real
// errors, a smaller one would count plain touching as an error.
// Later: deliberately leaning on the wall as a technique (pressing up with the knee, knee bar, forearm against the rock). That fits
// this rule as is: touching (depth ≤ TOUCH) never counts as an error; what a deliberate contact needs is a target "knee on the wall"
// (distance = thickness, plus a push force in the balance), with this same dist/normal; the 0 tolerance for THROUGH stays in force.

import * as THREE from './three.js';

export const TOUCH = 0.01;

// Gravity: direction (unit vector) and magnitude. Do not replace, only set the contents (env.g.copy(…)): modules keep
// a reference to this vector.
export const env = { g: new THREE.Vector3(0, -1, 0), G: 9.81 };
// Does gravity coincide with −y? Then "up" is simply y.
export const gIsDown = () => env.g.x === 0 && env.g.y === -1 && env.g.z === 0;

// Shape "plane z = 0" (the natural wall)
const PLANE_Z0 = {
  name: 'plane z = 0',
  dist(p) { return p.z; },
  normal(p, out) { return out.set(0, 0, 1); },
  segDist(a, b) { return Math.min(a.z, b.z); },
  closest(p, out) { return out.set(p.x, p.y, 0); },
};
// The wall together with the crash pad below it (its top at height y; null = no pad), with all functions of a shape. Only for the
// stance cost; the drawing does not know the pad. `depth` only if the shape has its own (hall): the cost asks for it then.
export const withFloor = (w, y) => (y == null ? w : {
  name: `${w.name} + pad`,
  dist: (p, enough) => Math.min(w.dist(p, enough), p.y - y), // (enough: see hallShape.js)
  normal: (p, out = new THREE.Vector3()) => (p.y - y < w.dist(p) ? out.set(0, 1, 0) : w.normal(p, out)),
  segDist: (a, b) => Math.min(w.segDist(a, b), a.y - y, b.y - y),
  closest: (p, out = new THREE.Vector3()) => (p.y - y < w.dist(p) ? out.set(p.x, y, p.z) : w.closest(p, out)),
  depth: w.depth && ((a, b, r) => {
    const r0 = typeof r === 'number' ? r : r[0], r1 = typeof r === 'number' ? r : r[1];
    return Math.max(w.depth(a, b, r), r0 - a.y + y, r1 - b.y + y);
  }),
  deepestAt: w.deepestAt && ((a, b, r0, r1) => { const d = w.depth(a, b, [r0, r1]), p = r0 - a.y + y, q = r1 - b.y + y; return d >= p && d >= q ? w.deepestAt(a, b, r0, r1) : p >= q ? 0 : 1; }),
});
// A plane through point o with normal n (unit vector, points to the climber)
export function planeShape(o, n) {
  const O = o.clone(), N = n.clone().normalize();
  const d = (p) => (p.x - O.x) * N.x + (p.y - O.y) * N.y + (p.z - O.z) * N.z;
  return {
    name: 'plane', o: O, n: N,
    dist: d,
    normal(p, out) { return out.copy(N); },
    segDist(a, b) { return Math.min(d(a), d(b)); },
    closest(p, out) { return out.copy(p).addScaledVector(N, -d(p)); },
  };
}

export const wall = {
  shape: PLANE_Z0,
  // Choose another shape (null = back to the plane z = 0)
  use(shape) { this.shape = shape || PLANE_Z0; },
  // Distance from point p to the wall surface (m; negative = behind/in the wall)
  dist(p) { return this.shape.dist(p); },
  // Direction away from the wall at point p (unit vector)
  normal(p, out = new THREE.Vector3()) { return this.shape.normal(p, out); },
  // Smallest distance from segment a–b to the wall (for a plane: the closest end point)
  segDist(a, b) { return this.shape.segDist(a, b); },
  // How deep the sausage a–b with thickness r sticks into the wall (m, 0 = clear or just touching). r = number (equally thick everywhere) or [r0, r1]
  // (cone: sphere r0 at a, sphere r1 at b and everything in between – thickness.js). Cone against a PLANE: the deepest point is always at
  // an end (the depth r(t) − distance(t) is linear in t), so exact = the deeper of the two end spheres. (For a
  // curved shape – step h – that is an approximation.)
  // A shape can bring its own `depth` (hall: exact along the segment, hallShape.js); the plane uses these end formulas.
  depth(a, b, r) {
    if (this.shape.depth) return this.shape.depth(a, b, r);
    if (typeof r === 'number') return Math.max(0, r - this.segDist(a, b));
    return Math.max(0, r[0] - this.shape.dist(a), r[1] - this.shape.dist(b));
  },
  // Closest point on the wall surface
  closest(p, out = new THREE.Vector3()) { return this.shape.closest(p, out); },
};
