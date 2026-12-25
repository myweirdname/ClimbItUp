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
import * as THREE from '../three.js';

// Thickness of the band of blocks behind a panel (m). Only the back of the band is not a real surface (the meshes are solid
// further back). Inside the wall the depth is exact down to BAND / 2 (deeper, the middle of the band is nearer to its back
// than to the front): 50 cm, far beyond anything the body does. The limit upwards is the
// shortest segment (S3/S4: 0.4 m vertical at the bottom) – the pieces must stay convex (checked in makeBlock).
export const BAND = 1;
// Bisection along a segment stops when the interval is smaller than this (m along the segment): far below every margin in
// the body (TOUCH = 1 cm).
const SEG_EPS = 1e-7;
const GOLD = (Math.sqrt(5) - 1) / 2;
// The cubes: edge, room around the blocks that is divided (m; a question outside it looks at all blocks), most cubes (a larger wall does without them), and the margin
// that keeps rounding (1e-15 m) out of the choice of what is left out
const CUBE = 0.125, ROOM = 1.5, MOST = 4e6, SAFE = 1e-9;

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

// ---------- distances ----------
// The numbers of a face in one flat list (the distance is asked a few hundred times per pose): [n, off, box min, box max] + per edge [en, eoff, a, ab, abab]
const HEAD = 10, EDGE = 11;
function flatFace(f) {
  const out = [f.n.x, f.n.y, f.n.z, f.off, f.box.min.x, f.box.min.y, f.box.min.z, f.box.max.x, f.box.max.y, f.box.max.z];
  for (const e of f.edges) out.push(e.en.x, e.en.y, e.en.z, e.eoff, e.a.x, e.a.y, e.a.z, e.ab.x, e.ab.y, e.ab.z, e.abab);
  return Float64Array.from(out);
}
// Closest point of a face polygon to (x, y, z) (s = distance to its plane) → distance; the point in fx, fy, fz, fIn = the projection lies inside the polygon
let fx = 0, fy = 0, fz = 0, fIn = false;
function faceClosest(F, x, y, z, s) {
  let inside = true;
  for (let i = HEAD; i < F.length; i += EDGE) if (F[i] * x + F[i + 1] * y + F[i + 2] * z - F[i + 3] > 0) { inside = false; break; }
  fIn = inside;
  if (inside) { fx = x - s * F[0]; fy = y - s * F[1]; fz = z - s * F[2]; return Math.abs(s); }
  let best = Infinity;
  for (let i = HEAD; i < F.length; i += EDGE) {
    const ax = F[i + 4], ay = F[i + 5], az = F[i + 6], bx = F[i + 7], by = F[i + 8], bz = F[i + 9];
    const t = Math.min(1, Math.max(0, ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / F[i + 10]));
    const qx = ax + bx * t, qy = ay + by * t, qz = az + bz * t, dx = qx - x, dy = qy - y, dz = qz - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < best) { best = d; fx = qx; fy = qy; fz = qz; }
  }
  return best;
}
// Signed distance of (x, y, z) to block B (convex: inside = largest plane distance, outside = nearest face polygon). enough: the caller only needs to know
// whether it is below this. Afterwards: bn = normal (gradient), bq = closest surface point.
const CLEAR = -1e-6; // m: the projection lies clearly inside the largest face: then no other face can be nearer, not even by rounding
let bnx = 0, bny = 0, bnz = 0, bqx = 0, bqy = 0, bqz = 0;
function blockSd(B, x, y, z, enough = Infinity) {
  const faces = B.flat; let m = -Infinity, fm = null;
  for (let i = 0; i < faces.length; i++) { const F = faces[i], s = F[0] * x + F[1] * y + F[2] * z - F[3]; if (s > m) { m = s; fm = F; if (s >= enough && s > 0) return s; } } // (the plane distance is a lower bound)
  if (m <= 0) { // (no face at all: the point is not a number; the result stays -Infinity, "deep inside")
    if (fm) { bnx = fm[0]; bny = fm[1]; bnz = fm[2]; bqx = x + bnx * -m; bqy = y + bny * -m; bqz = z + bnz * -m; }
    return m;
  }
  let clear = true; for (let i = HEAD; i < fm.length; i += EDGE) if (!(fm[i] * x + fm[i + 1] * y + fm[i + 2] * z - fm[i + 3] < CLEAR)) { clear = false; break; }
  if (clear) { bnx = fm[0]; bny = fm[1]; bnz = fm[2]; bqx = x - m * bnx; bqy = y - m * bny; bqz = z - m * bnz; return m; }
  let best = Infinity, bf = null, bInt = false;
  for (let i = 0; i < faces.length; i++) {
    const F = faces[i], s = F[0] * x + F[1] * y + F[2] * z - F[3];
    if (s <= 0 || s >= best) continue;
    const d = faceClosest(F, x, y, z, s);
    if (d < best) { best = d; bf = F; bInt = fIn; bqx = fx; bqy = fy; bqz = fz; }
  }
  if (bInt) { bnx = bf[0]; bny = bf[1]; bnz = bf[2]; } else { const k = 1 / best; bnx = (x - bqx) * k; bny = (y - bqy) * k; bnz = (z - bqz) * k; }
  return best;
}

// A place that is not a number (a pose that could not be worked out) counts as endlessly deep in the wall
const lost = (x, y, z) => x !== x || y !== y || z !== z;

// Distance from a point to a box (0 inside): lower bound for the distance to everything inside the box. The box = six numbers of F from place i on
function boxDist(F, i, x, y, z) {
  const dx = Math.max(F[i] - x, 0, x - F[i + 3]), dy = Math.max(F[i + 1] - y, 0, y - F[i + 4]), dz = Math.max(F[i + 2] - z, 0, z - F[i + 5]);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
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
    if (s.profilePts) {
      // profile in (z, y); inward normal of segment A → B: (−dy, dz)/len (the climber is at +z / below a roof)
      const inward = (A, B) => { const dz = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dz, dy); return [-dy / l, dz / l]; };
      const toWorld = ([z, y], x) => new THREE.Vector3(x, y, z);
      blocks.push(...bandBlocks(s.id, s.profilePts, toWorld, [-1, 0], s.x0, s.x0 + s.faceWidth, inward));
    } else {
      // top view (x, z), faces from left to right; the climber is at +z: inward normal of A → B = (dz, −dx)/len
      const inward = (A, B) => { const dx = B[0] - A[0], dz = B[1] - A[1], l = Math.hypot(dx, dz); return [dz / l, -dx / l]; };
      const toWorld = ([x, z], y) => new THREE.Vector3(x, y, z);
      blocks.push(...bandBlocks(s.id, s.topPts, toWorld, [0, -1], 0, height, inward));
    }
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
    on.sort((a, b) => Math.atan2(a.clone().sub(c).dot(P.V), a.clone().sub(c).dot(P.U)) - Math.atan2(b.clone().sub(c).dot(P.V), b.clone().sub(c).dot(P.U)));
    polys.push({ pts: on, real: false }); // (lies on the panel: not a surface of its own)
    blocks.push(makeBlock(id, polys));
  }
  return blocks;
}

// ---------- the union as a wall shape ----------
export function unionShape(blocks, name = 'hall') {
  const nB = blocks.length, flat = blocks.map((B) => ({ box: Float64Array.of(B.box.min.x, B.box.min.y, B.box.min.z, B.box.max.x, B.box.max.y, B.box.max.z), flat: B.faces.map(flatFace) }));
  const realFaces = blocks.flatMap((B, i) => flat[i].flat.filter((_, k) => B.faces[k].real));

  // ---- the cubes ----
  const lo = [0, 1, 2].map((k) => Math.min(...flat.map((B) => B.box[k])) - ROOM), [ox, oy, oz] = lo;
  const [nx, ny, nz] = lo.map((o, k) => Math.ceil((Math.max(...flat.map((B) => B.box[k + 3])) + ROOM - o) / CUBE)), ALL = { near: flat, real: realFaces, low: null, one: null };
  let place = null; const cubes = [null]; // place of a cube → its number in the list (0 = not made yet)
  // near = the blocks that can be the nearest one, real = the real faces that can be the nearest one (both in the order of the whole list), low = per block: no point in the cube is
  // nearer to it than this, one = the only face that counts here, with every projection inside it: then the distance to its plane is the answer (null = more than one)
  function makeCube(ix, iy, iz) {
    const x = ox + (ix + 0.5) * CUBE, y = oy + (iy + 0.5) * CUBE, z = oz + (iz + 0.5) * CUBE, half = CUBE / 2, h = half * Math.sqrt(3) + SAFE;
    const reach = (F, i) => half * (Math.abs(F[i]) + Math.abs(F[i + 1]) + Math.abs(F[i + 2])) + SAFE, off = (F, i) => F[i] * x + F[i + 1] * y + F[i + 2] * z - F[i + 3]; // (of a plane, over the whole cube)
    const d = flat.map((B) => blockSd(B, x, y, z)), least = Math.min(...d), near = flat.filter((_, i) => d[i] <= least + 2 * h);
    const r = realFaces.map((F) => faceClosest(F, x, y, z, off(F, 0))), rLeast = Math.min(...r), real = realFaces.filter((_, i) => r[i] <= rLeast + 2 * h);
    let one = null;
    if (near.length === 1) {
      const faces = near[0].flat, F = faces.reduce((a, b) => (off(b, 0) > off(a, 0) ? b : a)); let sure = least > h || (real.length === 1 && real[0] === F);
      for (const f of faces) if (f !== F && off(f, 0) + reach(f, 0) >= off(F, 0) - reach(F, 0)) sure = false;
      for (let i = HEAD; i < F.length; i += EDGE) if (off(F, i) + reach(F, i) >= CLEAR) sure = false;
      if (sure) one = F;
    }
    return { near, real, low: Float64Array.from(d, (q) => q - h), one };
  }
  function cubeAt(x, y, z) {
    const qx = (x - ox) / CUBE, qy = (y - oy) / CUBE, qz = (z - oz) / CUBE;
    if (!(qx >= 0 && qx < nx && qy >= 0 && qy < ny && qz >= 0 && qz < nz)) return ALL; // (also if a number is not a number)
    if (!place) { if (nx * ny * nz > MOST) return ALL; place = new Int32Array(nx * ny * nz); }
    const ix = Math.floor(qx), iy = Math.floor(qy), iz = Math.floor(qz), k = (ix * ny + iy) * nz + iz; let i = place[k];
    if (i === 0) { i = place[k] = cubes.length; cubes.push(makeCube(ix, iy, iz)); }
    return cubes[i];
  }

  // inside the wall: depth = distance to the nearest REAL face (not a seam, not the back of the band)
  function insideDepth(faces, x, y, z, outN, outQ) {
    let best = Infinity;
    for (let i = 0; i < faces.length; i++) {
      const F = faces[i]; if (boxDist(F, 4, x, y, z) >= best) continue;
      const d = faceClosest(F, x, y, z, F[0] * x + F[1] * y + F[2] * z - F[3]);
      if (d < best) {
        best = d;
        if (outQ) outQ.set(fx, fy, fz);
        if (outN) { if (fIn || d === 0) outN.set(F[0], F[1], F[2]); else { const k = 1 / d; outN.set((fx - x) * k, (fy - y) * k, (fz - z) * k); } }
      }
    }
    return -best;
  }
  // signed distance of the union (+ normal, closest point); no memory of earlier questions
  function query(p, outN, outQ) {
    const { x, y, z } = p; if (lost(x, y, z)) return -Infinity;
    const C = cubeAt(x, y, z), F = C.one;
    if (F) {
      const s = F[0] * x + F[1] * y + F[2] * z - F[3];
      if (outN) outN.set(F[0], F[1], F[2]); if (outQ) outQ.set(x - s * F[0], y - s * F[1], z - s * F[2]);
      return s > 0 ? s : -Math.abs(s);
    }
    const near = C.near; let best = Infinity, nearest = null;
    for (let i = 0; i < near.length; i++) {
      const B = near[i]; if (boxDist(B.box, 0, x, y, z) >= best) continue;
      const d = blockSd(B, x, y, z, best);
      if (d < best) { best = d; nearest = B; }
    }
    if (best <= 0) return insideDepth(C.real, x, y, z, outN, outQ);
    if (outN || outQ) { blockSd(nearest, x, y, z); if (outN) outN.set(bnx, bny, bnz); if (outQ) outQ.set(bqx, bqy, bqz); }
    return best;
  }

  // smallest value of f(t) = sd_B(a + t(b − a)) − (r0 + t(r1 − r0)) over t ∈ [0, 1] for one block (convex in t) → the value; its t in `tMin`
  let tMin = 0;
  function segMinBlock(B, a, b, r0, r1) {
    const ax = a.x, ay = a.y, az = a.z, dx = b.x - ax, dy = b.y - ay, dz = b.z - az, dr = r1 - r0;
    const f0 = blockSd(B, ax, ay, az) - r0, g0 = bnx * dx + bny * dy + bnz * dz - dr;
    const f1 = blockSd(B, b.x, b.y, b.z) - r1, g1 = bnx * dx + bny * dy + bnz * dz - dr;
    let v = f0 <= f1 ? f0 : f1; tMin = f0 <= f1 ? 0 : 1;
    if (g0 < 0 && g1 > 0) { // minimum inside: bisection on the sign of the derivative
      let lo = 0, hi = 1;
      const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
      while ((hi - lo) * L > SEG_EPS) {
        const t = (lo + hi) / 2, f = blockSd(B, ax + dx * t, ay + dy * t, az + dz * t) - (r0 + t * dr);
        if (f < v) { v = f; tMin = t; }
        if (bnx * dx + bny * dy + bnz * dz - dr < 0) lo = t; else hi = t;
      }
    }
    return v;
  }
  // f is nowhere below this for block B: the distance to a plane of B is never more than the distance to B, and along the segment it is smallest at an end
  function segLow(B, a, b, r0, r1, enough) {
    const faces = B.flat; let m = -Infinity;
    for (let i = 0; i < faces.length; i++) {
      const F = faces[i], p = F[0] * a.x + F[1] * a.y + F[2] * a.z - F[3] - r0, q = F[0] * b.x + F[1] * b.y + F[2] * b.z - F[3] - r1, v = p < q ? p : q;
      if (v > m) { m = v; if (m > enough) break; }
    }
    return m;
  }
  // smallest f over the union (min over the blocks), with the exact depth if it is inside the wall. enough (≥ 0): the caller only needs the answer when it is not above this
  const P = new THREE.Vector3(); let tBest = 0; // place of the last answer, 0..1
  function segMin(a, b, r0, r1, enough = Infinity) {
    if (r0 - r0 === 0 && r1 - r1 === 0) { const none = lost(a.x, a.y, a.z); if (none || lost(b.x, b.y, b.z)) { tBest = none ? 0 : 1; return -Infinity; } } else enough = Infinity; // (a thickness that is not a number: the full way)
    const L = a.distanceTo(b), rm = Math.max(r0, r1), mx = (a.x + b.x) * 0.5, my = (a.y + b.y) * 0.5, mz = (a.z + b.z) * 0.5;
    let best = Infinity; // no memory of earlier questions
    const ts = [], low = cubeAt(mx, my, mz).low, far = enough + SAFE, wide = far + L / 2 + rm;
    for (let i = 0; i < nB; i++) {
      const B = flat[i]; if (low !== null && low[i] > wide) continue;
      if (boxDist(B.box, 0, mx, my, mz) - L / 2 - rm >= best || segLow(B, a, b, r0, r1, far) > far) continue;
      const v = segMinBlock(B, a, b, r0, r1);
      if (v <= 0) ts.push(tMin);
      if (v < best) { best = v; tBest = tMin; }
    }
    if (best > 0 || best > -Math.min(r0, r1)) return best; // clear of the wall, or only the added thickness is in it: exact
    // (part of) the segment inside the wall: the block values may stop at a seam between two pieces or at the back of a
    // volume, so the depth is taken to the REAL surface (insideDepth). Along one real face that depth is linear in t
    // (deepest at an end); near a kink or an edge it is not: candidates = both ends, the block minima, and a golden-section
    // search on the real depth.
    const g = (t) => {
      const pt = t === 0 ? a : t === 1 ? b : P.copy(a).lerp(b, t);
      const rt = t === 0 ? r0 : t === 1 ? r1 : r0 + t * (r1 - r0);
      const d = query(pt);
      return d - rt;
    };
    let v = best; const offer = (t, x) => { if (x < v) { v = x; tBest = t; } }; offer(0, g(0)); offer(1, g(1));
    for (const t of ts) offer(t, g(t));
    let lo = 0, hi = 1, x1 = hi - GOLD * (hi - lo), x2 = lo + GOLD * (hi - lo), f1 = g(x1), f2 = g(x2);
    while ((hi - lo) * L > SEG_EPS * 100) {
      if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - GOLD * (hi - lo); f1 = g(x1); }
      else { lo = x1; x1 = x2; f1 = f2; x2 = lo + GOLD * (hi - lo); f2 = g(x2); }
    }
    offer(x1, f1); offer(x2, f2); return v;
  }

  return {
    name, blocks,
    // enough (optional): the caller only wants to know the distance when it is below this; otherwise the answer is some number ≥ enough
    dist(p, enough = Infinity) {
      if (!(enough > 0) || enough === Infinity) return query(p);
      const { x, y, z } = p; if (lost(x, y, z)) return -Infinity;
      const C = cubeAt(x, y, z), F = C.one, near = C.near; let best = enough;
      if (F) { const s = F[0] * x + F[1] * y + F[2] * z - F[3]; if (s >= enough) return enough; if (s < enough - SAFE) return s > 0 ? s : -Math.abs(s); } // (in between: rounding decides, so the full way)
      for (let i = 0; i < near.length; i++) { const B = near[i]; if (boxDist(B.box, 0, x, y, z) >= best) continue; const d = blockSd(B, x, y, z, best); if (d < best) best = d; }
      return best <= 0 ? insideDepth(C.real, x, y, z) : best;
    },
    normal(p, out) { query(p, out); return out; },
    closest(p, out) { query(p, null, out); return out; },
    segDist: (a, b) => segMin(a, b, 0, 0),
    deepestAt(a, b, r0, r1) { segMin(a, b, r0, r1, Math.max(0, query(a) - r0)); return tBest; }, // where along a-b the cone goes deepest (0..1): for slopes
    // depth of a sausage (r = number) or cone (r = [r0, r1]) into the wall (≥ 0)
    depth(a, b, r) {
      return typeof r === 'number' ? Math.max(0, -segMin(a, b, r, r, 0)) : Math.max(0, -segMin(a, b, r[0], r[1], 0));
    },
  };
}
