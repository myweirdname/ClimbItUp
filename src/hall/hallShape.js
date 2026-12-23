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
// Speed: a block is only computed if the distance to its bounding box (a lower bound) can beat the best so far; the
// block that was nearest last time is tried first. So only the blocks around the body are computed ("local blocks"),
// without a fixed radius.
import * as THREE from '../three.js';

// Thickness of the band of blocks behind a panel (m). Only the back of the band is not a real surface (the meshes are solid
// further back). Inside the wall the depth is exact down to BAND / 2 (deeper, the middle of the band is nearer to its back
// than to the front): 50 cm, far beyond anything the body does (the safety net keeps it at ≤ SAFE). The limit upwards is the
// shortest segment (S3/S4: 0.4 m vertical at the bottom) – the pieces must stay convex (checked in makeBlock).
export const BAND = 1;
// Bisection along a segment stops when the interval is smaller than this (m along the segment): far below every margin in
// the body (TOUCH = 1 cm, SAFE = 5 mm).
const SEG_EPS = 1e-7;
const GOLD = (Math.sqrt(5) - 1) / 2;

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

// Closest point of face polygon f to p: writes it into q, returns { d (≥ 0), interior (projection inside the polygon) }
const tmp = new THREE.Vector3();
function faceClosest(f, p, q) {
  const n = f.n, s = n.x * p.x + n.y * p.y + n.z * p.z - f.off;
  let inside = true;
  for (const e of f.edges) if (e.en.x * p.x + e.en.y * p.y + e.en.z * p.z - e.eoff > 0) { inside = false; break; }
  if (inside) {
    q.set(p.x - s * n.x, p.y - s * n.y, p.z - s * n.z);
    return { d: Math.abs(s), interior: true, s };
  }
  let best = Infinity;
  for (const e of f.edges) {
    const t = Math.min(1, Math.max(0, ((p.x - e.a.x) * e.ab.x + (p.y - e.a.y) * e.ab.y + (p.z - e.a.z) * e.ab.z) / e.abab));
    tmp.copy(e.a).addScaledVector(e.ab, t);
    const d = tmp.distanceTo(p);
    if (d < best) { best = d; q.copy(tmp); }
  }
  return { d: best, interior: false, s };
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

// Signed distance of p to block B (convex: inside = largest plane distance, outside = nearest face polygon). Writes the
// normal (gradient) into outN and the closest surface point into outQ if given.
const qq = new THREE.Vector3();
function blockSd(B, p, outN, outQ) {
  let m = -Infinity, fm = null;
  for (const f of B.faces) {
    const s = f.n.x * p.x + f.n.y * p.y + f.n.z * p.z - f.off;
    if (s > m) { m = s; fm = f; }
  }
  if (m <= 0) {
    // (no face at all: p is not a number; the result stays -Infinity, "deep inside", and the outputs stay untouched)
    if (outN && fm) outN.copy(fm.n);
    if (outQ && fm) outQ.copy(p).addScaledVector(fm.n, -m);
    return m;
  }
  let best = Infinity, bf = null, bInt = false;
  for (const f of B.faces) {
    const s = f.n.x * p.x + f.n.y * p.y + f.n.z * p.z - f.off;
    if (s <= 0 || s >= best) continue; // (the plane distance is a lower bound)
    const r = faceClosest(f, p, tmp2);
    if (r.d < best) { best = r.d; bf = f; bInt = r.interior; (outQ || qq).copy(tmp2); }
  }
  if (outN) {
    if (bInt) outN.copy(bf.n);
    else outN.copy(p).sub(outQ || qq).divideScalar(best);
  }
  return best;
}
const tmp2 = new THREE.Vector3();

// Distance from p to a box (0 inside): lower bound for the distance to everything inside the box
function boxDist(b, p) {
  const dx = Math.max(b.min.x - p.x, 0, p.x - b.max.x), dy = Math.max(b.min.y - p.y, 0, p.y - b.max.y),
    dz = Math.max(b.min.z - p.z, 0, p.z - b.max.z);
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
  let last = 0; // block that was nearest last time: tried first (good bound right away)
  const order = (i) => (i === 0 ? last : i === last ? 0 : i);
  const nB = blocks.length;
  const realFaces = blocks.flatMap((B) => B.faces.filter((f) => f.real));
  const N = new THREE.Vector3(), Q = new THREE.Vector3(), P = new THREE.Vector3(), Pa = new THREE.Vector3();

  // inside the wall: depth = distance to the nearest REAL face (not a seam, not the back of the band)
  function insideDepth(p, outN, outQ) {
    let best = Infinity;
    for (const f of realFaces) {
      if (boxDist(f.box, p) >= best) continue;
      const r = faceClosest(f, p, tmp2);
      if (r.d < best) {
        best = r.d;
        if (outQ) outQ.copy(tmp2);
        if (outN) { if (r.interior || r.d === 0) outN.copy(f.n); else outN.copy(tmp2).sub(p).divideScalar(r.d); }
      }
    }
    return -best;
  }
  // signed distance of the union (+ normal, closest point)
  function query(p, outN, outQ) {
    last = 0; // (no memory of earlier questions)
    let best = Infinity, bi = -1;
    for (let k = 0; k < nB; k++) {
      const i = order(k), B = blocks[i];
      if (boxDist(B.box, p) >= best) continue;
      const d = blockSd(B, p);
      if (d < best) { best = d; bi = i; }
    }
    last = bi;
    if (best <= 0) return insideDepth(p, outN, outQ);
    if (outN || outQ) blockSd(blocks[bi], p, outN, outQ);
    return best;
  }

  // smallest value of f(t) = sd_B(a + t(b − a)) − (r0 + t(r1 − r0)) over t ∈ [0, 1] for one block (convex in t). Returns
  // { v, t }.
  function segMinBlock(B, a, b, r0, r1) {
    const D = Pa.copy(b).sub(a), dr = r1 - r0;
    const f0 = blockSd(B, a, N) - r0, g0 = N.dot(D) - dr;
    const f1 = blockSd(B, b, N) - r1, g1 = N.dot(D) - dr;
    let v = f0 <= f1 ? f0 : f1, tv = f0 <= f1 ? 0 : 1;
    if (g0 < 0 && g1 > 0) { // minimum inside: bisection on the sign of the derivative
      let lo = 0, hi = 1;
      const L = D.length();
      while ((hi - lo) * L > SEG_EPS) {
        const t = (lo + hi) / 2;
        P.copy(a).addScaledVector(D, t);
        const f = blockSd(B, P, N) - (r0 + t * dr);
        if (f < v) { v = f; tv = t; }
        if (N.dot(D) - dr < 0) lo = t; else hi = t;
      }
    }
    return { v, t: tv };
  }
  // smallest f over the union (min over the blocks), with the exact depth if it is inside the wall
  function segMin(a, b, r0, r1) {
    const L = a.distanceTo(b), rm = Math.max(r0, r1);
    P.copy(a).add(b).multiplyScalar(0.5);
    const mid = P.clone();
    let best = Infinity, bi = -1; last = 0; // (no memory of earlier questions)
    const ts = [];
    for (let k = 0; k < nB; k++) {
      const i = order(k), B = blocks[i];
      if (boxDist(B.box, mid) - L / 2 - rm >= best) continue;
      const r = segMinBlock(B, a, b, r0, r1);
      if (r.v <= 0) ts.push(r.t);
      if (r.v < best) { best = r.v; bi = i; }
    }
    if (bi >= 0) last = bi;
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
    let v = Math.min(best, g(0), g(1));
    for (const t of ts) v = Math.min(v, g(t));
    let lo = 0, hi = 1, x1 = hi - GOLD * (hi - lo), x2 = lo + GOLD * (hi - lo), f1 = g(x1), f2 = g(x2);
    while ((hi - lo) * L > SEG_EPS * 100) {
      if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - GOLD * (hi - lo); f1 = g(x1); }
      else { lo = x1; x1 = x2; f1 = f2; x2 = lo + GOLD * (hi - lo); f2 = g(x2); }
    }
    return Math.min(v, f1, f2);
  }

  return {
    name, blocks,
    dist: (p) => query(p),
    normal(p, out) { query(p, out); return out; },
    closest(p, out) { query(p, null, out); return out; },
    segDist: (a, b) => segMin(a, b, 0, 0),
    // depth of a sausage (r = number) or cone (r = [r0, r1]) into the wall (≥ 0)
    depth(a, b, r) {
      return typeof r === 'number' ? Math.max(0, -segMin(a, b, r, r)) : Math.max(0, -segMin(a, b, r[0], r[1]));
    },
  };
}
