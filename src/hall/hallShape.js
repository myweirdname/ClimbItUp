// The SHAPE of the test hall for the body (hall step a2): the walls as a union of convex blocks, with an exact distance
// function per block (signed distance function, the standard technique; see e.g. Inigo Quilez, "distance functions", and
// Ericson, "Real-Time Collision Detection" §5.1 for the closest point on a convex polygon/polyhedron). Same interface as the
// plane in wallShape.js: { dist, normal, segDist, depth, closest } → `wall.use(hall.shape)`.
//
// Blocks (built from the same data as the meshes, hall.js):
//  - PROFILE section (S1–S6, S9): every segment of the profile is a convex prism: the panel itself in front, a band of
//    BAND m behind it, extruded over the width of the section. At a kink two neighbouring pieces meet on the bisector
//    ("miter"), so that every point in front of or just behind a panel has its own panel as the nearest face. Ends of the
//    profile (floor, top of the wall): cut horizontally, like the mesh. A segment of 90° (roof) is just one of the pieces.
//  - FACES of an inside corner / arete (S7, S8): the same in the top view (polyline of the faces, band behind, extruded
//    upwards over the wall height).
//  - VOLUMES (S9): the convex polyhedron itself (faces of hall.js volumeFaces + its back face on the panel).
// Distance to the union = the smallest distance to a block: exact everywhere on the climber's side (outside the wall), also
// in an inside corner and around an edge. Inside the wall (a body part that went through) the depth is the distance to the
// nearest real surface face (exposed face, not a seam between two pieces and not the back of the band).
//
// segDist / depth (sausage against the wall): along a segment the distance to ONE convex block is a convex function, so
// its minimum follows from the sign of the derivative (gradient · direction): at an end if the derivative there points
// the right way, otherwise bisection; then the minimum over the blocks. On a single flat face this gives exactly the end
// formulas of the plane (min(a.z, b.z), the deeper end sphere of a cone) – the anchor test (vertical section S2 = plane z = 0)
// is bit-identical.
// Speed: a block is only computed if the distance to its bounding box (a lower bound) can beat the best so far, and only
// the blocks that can be the nearest at that place are looked at: the space is divided into small cubes, and for each cube
// (made when a question first falls in it) it is worked out once which blocks and faces can be the nearest for ANY point in
// it (a distance never changes more than the point moves). The lists depend only on the cube, never on earlier questions,
// and what is left out is more than SAFE further away: the answer is the same to the last bit as without them.
import * as Same from '../sameMath.js';
import * as THREE from '../three.js';
import { kernelShape } from '../kernelWall.js';

// Thickness of the band of blocks behind a panel (m). Only the back of the band is not a real surface (the meshes are solid
// further back). Inside the wall the depth is exact down to BAND / 2 (deeper, the middle of the band is nearer to its back
// than to the front): 50 cm, far beyond anything the body does. The limit upwards is the
// shortest segment (S3/S4: 0.4 m vertical at the bottom) – the pieces must stay convex (checked in makeBlock).
export const BAND = 1;

// ---------- one convex block ----------
// face = { n: [x, y, z] (unit, outward), off (n·p on the face), pts, edges: [{ a, b, ab, abab, en, eoff }], real, box }
function makeFace(pts, inside, real) {
  const c = pts.reduce((s, q) => s.add(q), new THREE.Vector3()).multiplyScalar(1 / pts.length);
  // Newell normal (robust for any polygon), pointing away from `inside`
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], q = pts[(i + 1) % pts.length];
    n.x += (a.y - q.y) * (a.z + q.z); n.y += (a.z - q.z) * (a.x + q.x); n.z += (a.x - q.x) * (a.y + q.y);
  }
  n.normalize();
  if (n.dot(c.clone().sub(inside)) < 0) n.negate();
  for (const k of ['x', 'y', 'z']) if (Math.abs(n[k]) < 1e-15) n[k] = 0; // (axis-aligned faces: exact 0 components)
  const off = n.x * pts[0].x + n.y * pts[0].y + n.z * pts[0].z;
  const edges = pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length], ab = b.clone().sub(a);
    const en = new THREE.Vector3().crossVectors(ab, n).normalize();
    if (en.dot(c.clone().sub(a)) > 0) en.negate(); // pointing out of the polygon
    return { a: a.clone(), b: b.clone(), ab, abab: ab.dot(ab), en, eoff: en.dot(a) };
  });
  return { n, off, pts: pts.map((q) => q.clone()), edges, real, box: new THREE.Box3().setFromPoints(pts) };
}

// Block from its faces (polygons with a flag `real` = a real surface of the wall). All vertices together give the
// inside point for the orientation.
function makeBlock(name, polys) {
  const all = polys.flatMap((f) => f.pts);
  const inside = all.reduce((s, q) => s.add(q), new THREE.Vector3()).multiplyScalar(1 / all.length);
  const faces = polys.map((f) => makeFace(f.pts, inside, f.real));
  for (const f of faces) for (const q of all) {
    if (f.n.dot(q) - f.off > 1e-9) throw new Error(`hallShape: block ${name} is not convex`);
  }
  return { name, faces, box: new THREE.Box3().setFromPoints(all) };
}

// The numbers of the blocks in one flat list, for the kernel (kernel/wall.ts): per block [box min, box max, faces], per face [n, off, box min, box max, edges, real] + per edge [en, eoff, a, ab, abab]
function flatWall(blocks) {
  const out = [], v = (q) => out.push(q.x, q.y, q.z);
  for (const B of blocks) { v(B.box.min); v(B.box.max); out.push(B.faces.length); for (const f of B.faces) { v(f.n); out.push(f.off); v(f.box.min); v(f.box.max); out.push(f.edges.length, f.real ? 1 : 0); for (const e of f.edges) { v(e.en); out.push(e.eoff); v(e.a); v(e.ab); out.push(e.abab); } } }
  return Float64Array.from(out);
}

// ---------- building the blocks from the hall layout ----------
// A band behind a polyline (2D points [s, t] in the plane spanned by axes S and T, offset o), extruded along axis E from e0
// to e1. `back` = 2D direction into the wall at the open ends (horizontal). Returns one block per segment.
function bandBlocks(name, pts2, toWorld, back, e0, e1, inwardOf) {
  const n = pts2.length;
  // inward offset point per vertex: open ends straight back (horizontal), kinks on the bisector (miter: distance BAND from
  // both panels)
  const Q = pts2.map((P, i) => {
    if (i === 0 || i === n - 1) return [P[0] + back[0] * BAND, P[1] + back[1] * BAND];
    const a = inwardOf(pts2[i - 1], P), b = inwardOf(P, pts2[i + 1]), k = BAND / (1 + a[0] * b[0] + a[1] * b[1]);
    return [P[0] + (a[0] + b[0]) * k, P[1] + (a[1] + b[1]) * k];
  });
  const blocks = [];
  for (let i = 0; i < n - 1; i++) {
    const quad = [pts2[i], pts2[i + 1], Q[i + 1], Q[i]];
    const lo = quad.map((q) => toWorld(q, e0)), hi = quad.map((q) => toWorld(q, e1));
    // faces: 0 = panel (real), 1 = end/seam at i+1, 2 = back (fake), 3 = end/seam at i; caps at e0/e1 (sides: real)
    const seamOrEnd = (k) => (k === 0 || k === n - 1); // an open end of the profile is a real surface (top of the wall, floor)
    const polys = [
      { pts: [lo[0], lo[1], hi[1], hi[0]], real: true },
      { pts: [lo[1], lo[2], hi[2], hi[1]], real: seamOrEnd(i + 1) },
      { pts: [lo[2], lo[3], hi[3], hi[2]], real: false },
      { pts: [lo[3], lo[0], hi[0], hi[3]], real: seamOrEnd(i) },
      { pts: lo, real: true },
      { pts: hi, real: true },
    ];
    blocks.push(makeBlock(`${name}.${i}`, polys));
  }
  return blocks;
}

// Blocks of the hall: secs = layoutSections() of hall.js (after the shift), volFaces = { 'V1': { top: face, … }, … } from
// volumeFaces (faces with pts in world coordinates), volPanels = { 'V1': panel frame it sits on }
export function hallBlocks(secs, volFaces, volPanels, height) {
  const blocks = [];
  for (const s of secs) {
    const n0 = blocks.length;
    if (s.profilePts) {
      // profile in (z, y); inward normal of segment A → B: (−dy, dz)/len (the climber is at +z / below a roof)
      const inward = (A, B) => { const dz = B[0] - A[0], dy = B[1] - A[1], l = Same.hypot(dz, dy); return [-dy / l, dz / l]; };
      const toWorld = ([z, y], x) => new THREE.Vector3(x, y, z);
      blocks.push(...bandBlocks(s.id, s.profilePts, toWorld, [-1, 0], s.x0, s.x0 + s.faceWidth, inward));
    } else {
      // top view (x, z), faces from left to right; the climber is at +z: inward normal of A → B = (dz, −dx)/len
      const inward = (A, B) => { const dx = B[0] - A[0], dz = B[1] - A[1], l = Same.hypot(dx, dz); return [dz / l, -dx / l]; };
      const toWorld = ([x, z], y) => new THREE.Vector3(x, y, z);
      blocks.push(...bandBlocks(s.id, s.topPts, toWorld, [0, -1], 0, height, inward));
    }
    if (s.later) for (const B of blocks.slice(n0)) B.later = true; // (behind the passage: situation.js wallKey)
  }
  for (const [id, faces] of Object.entries(volFaces)) {
    const P = volPanels[id];
    const polys = Object.values(faces).map((f) => ({ pts: f.pts, real: true }));
    // back face: the vertices on the panel, in order around their centre
    const on = [];
    for (const f of Object.values(faces)) for (const q of f.pts) {
      if (Math.abs(q.clone().sub(P.o).dot(P.N)) < 1e-9 && !on.some((r) => r.distanceToSquared(q) < 1e-18)) on.push(q);
    }
    const c = on.reduce((s, q) => s.add(q), new THREE.Vector3()).multiplyScalar(1 / on.length);
    on.sort((a, b) => Same.atan2(a.clone().sub(c).dot(P.V), a.clone().sub(c).dot(P.U)) - Same.atan2(b.clone().sub(c).dot(P.V), b.clone().sub(c).dot(P.U)));
    polys.push({ pts: on, real: false }); // (lies on the panel: not a surface of its own)
    blocks.push(makeBlock(id, polys));
  }
  return blocks;
}

// ---------- the union as a wall shape ----------
// The distances themselves are computed in the kernel (kernel/wall.ts; what is written above is what it does)
export const unionShape = (blocks, name = 'hall') => ({ name, blocks, ...kernelShape(flatWall(blocks), blocks.length) });
