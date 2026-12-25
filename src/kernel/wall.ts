// Distance to the wall: the numbers behind hall/hallShape.js (union of convex blocks, see the explanation there) and the plane of wallShape.js, both with the crash pad as an option.
//   wallAdd(p, n) → w    the wall from the list of numbers at p (hallShape.js flatWall; a plane: 6 numbers)
//   All questions: w = the wall, floor = height of the top of the pad (not a number = no pad). Same operations in the same order as the JS they replace: same bits.
import { g, s, alloc, heapTop, release } from "./mem";
const HEAD = 12, EDGE = 11; // face: [n, off, box min, box max, edges, real] + per edge [en, eoff, a, ab, abab]
const SEG_EPS = 1e-7, GOLD = (Math.sqrt(5.0) - 1) / 2, CUBE = 0.125, ROOM = 1.5, MOST = 4e6, SAFE = 1e-9, CLEAR = -1e-6;
@unmanaged class Block { x0: f64; y0: f64; z0: f64; x1: f64; y1: f64; z1: f64; faces: usize; count: i32; } // faces = list of pointers
@unmanaged class Cube { near: usize; real: usize; low: usize; one: usize; nears: i32; reals: i32; }
@unmanaged class Wall { plane: i32; blocks: i32; block: usize; real: usize; reals: i32; nx: i32; ny: i32; nz: i32; ox: f64; oy: f64; oz: f64; place: usize; all: Cube; px: f64; py: f64; pz: f64; qx: f64; qy: f64; qz: f64; }
@inline function ptr(list: usize, i: i32): usize { return load<usize>(list + (<usize>i << 2)); }
@inline function edges(F: usize): usize { return F + HEAD * 8; }
@inline function edgeEnd(F: usize): usize { return F + HEAD * 8 + <usize>(<i32>g(F, 10)) * (EDGE * 8); }
@inline function off(F: usize, x: f64, y: f64, z: f64): f64 { return g(F, 0) * x + g(F, 1) * y + g(F, 2) * z - g(F, 3); }
@inline function lost(x: f64, y: f64, z: f64): bool { return x != x || y != y || z != z; }

const START = memory.data(4); let walls = 0; export let generation = 0; // start of the heap of walls
// A wall that the page computes itself (w = 0; only the tests have one)
@external("w", "dist") declare function farDist(x: f64, y: f64, z: f64): f64;
@external("w", "depth") declare function farDepth(ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64, r0: f64, r1: f64): f64;
export function wallsClear(): void { generation++; if (load<usize>(START)) release(load<usize>(START)); walls = 0; }
export function wallRoom(n: i32): usize { if (!load<usize>(START)) store<usize>(START, heapTop()); return alloc(<usize>n << 3); } // room for a list; the caller fills it, then wallAdd
export function wallAdd(p: usize, blocks: i32): usize { // blocks = 0: a plane [o, n]
  const W = changetype<Wall>(alloc(offsetof<Wall>())); walls++; W.blocks = blocks; W.plane = blocks ? 0 : 1; if (!blocks) { W.px = g(p, 0); W.py = g(p, 1); W.pz = g(p, 2); W.qx = g(p, 3); W.qy = g(p, 4); W.qz = g(p, 5); return changetype<usize>(W); }
  W.block = alloc(<usize>blocks * offsetof<Block>()); let q = p, total = 0, real = 0;
  for (let i = 0; i < blocks; i++) { const B = changetype<Block>(W.block + <usize>i * offsetof<Block>()); memory.copy(changetype<usize>(B), q, 48); B.count = <i32>g(q, 6); q += 56; B.faces = alloc(<usize>B.count << 2); for (let k = 0; k < B.count; k++) { store<usize>(B.faces + (<usize>k << 2), q); total++; if (g(q, 11) != 0) real++; q = edgeEnd(q); } }
  W.real = alloc(<usize>real << 2); W.reals = 0; for (let i = 0; i < blocks; i++) { const B = blockOf(W, i); for (let k = 0; k < B.count; k++) { const F = ptr(B.faces, k); if (g(F, 11) != 0) { store<usize>(W.real + (<usize>(W.reals) << 2), F); W.reals++; } } }
  let lx = Infinity, ly = Infinity, lz = Infinity, hx = -Infinity, hy = -Infinity, hz = -Infinity; for (let i = 0; i < blocks; i++) { const B = blockOf(W, i); lx = min(lx, B.x0); ly = min(ly, B.y0); lz = min(lz, B.z0); hx = max(hx, B.x1); hy = max(hy, B.y1); hz = max(hz, B.z1); }
  W.ox = lx - ROOM; W.oy = ly - ROOM; W.oz = lz - ROOM; const nx = Math.ceil((hx + ROOM - W.ox) / CUBE), ny = Math.ceil((hy + ROOM - W.oy) / CUBE), nz = Math.ceil((hz + ROOM - W.oz) / CUBE); W.nx = <i32>nx; W.ny = <i32>ny; W.nz = <i32>nz; W.place = nx * ny * nz > MOST ? 0 : alloc(<usize>(nx * ny * nz) << 2);
  const A = W.all = changetype<Cube>(alloc(offsetof<Cube>())); A.near = alloc(<usize>blocks << 2); A.nears = blocks; for (let i = 0; i < blocks; i++) store<i32>(A.near + (<usize>i << 2), i); A.real = W.real; A.reals = W.reals; return changetype<usize>(W);
}
@inline function blockOf(W: Wall, i: i32): Block { return changetype<Block>(W.block + <usize>i * offsetof<Block>()); }

let fx = 0.0, fy = 0.0, fz = 0.0, fIn = false;
function faceClosest(F: usize, x: f64, y: f64, z: f64, d0: f64): f64 {
  let inside = true; const e0 = edges(F), e1 = edgeEnd(F);
  for (let e = e0; e < e1; e += EDGE * 8) if (off(e, x, y, z) > 0) { inside = false; break; }
  fIn = inside; if (inside) { fx = x - d0 * g(F, 0); fy = y - d0 * g(F, 1); fz = z - d0 * g(F, 2); return Math.abs(d0); }
  let best = Infinity;
  for (let e = e0; e < e1; e += EDGE * 8) {
    const ax = g(e, 4), ay = g(e, 5), az = g(e, 6), bx = g(e, 7), by = g(e, 8), bz = g(e, 9), t = Math.min(1, Math.max(0, ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / g(e, 10)));
    const qx = ax + bx * t, qy = ay + by * t, qz = az + bz * t, dx = qx - x, dy = qy - y, dz = qz - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz); if (d < best) { best = d; fx = qx; fy = qy; fz = qz; }
  }
  return best;
}
let bnx = 0.0, bny = 0.0, bnz = 0.0, bqx = 0.0, bqy = 0.0, bqz = 0.0;
function blockSd(B: Block, x: f64, y: f64, z: f64, enough: f64): f64 {
  const faces = B.faces, count = B.count; let m = -Infinity, fm: usize = 0;
  for (let i = 0; i < count; i++) { const F = ptr(faces, i), d = off(F, x, y, z); if (d > m) { m = d; fm = F; if (d >= enough && d > 0) return d; } }
  if (m <= 0) { if (fm) { bnx = g(fm, 0); bny = g(fm, 1); bnz = g(fm, 2); bqx = x + bnx * -m; bqy = y + bny * -m; bqz = z + bnz * -m; } return m; }
  let clear = true; for (let e = edges(fm), e1 = edgeEnd(fm); e < e1; e += EDGE * 8) if (!(off(e, x, y, z) < CLEAR)) { clear = false; break; }
  if (clear) { bnx = g(fm, 0); bny = g(fm, 1); bnz = g(fm, 2); bqx = x - m * bnx; bqy = y - m * bny; bqz = z - m * bnz; return m; }
  let best = Infinity, bf: usize = 0, bInt = false;
  for (let i = 0; i < count; i++) { const F = ptr(faces, i), d0 = off(F, x, y, z); if (d0 <= 0 || d0 >= best) continue; const d = faceClosest(F, x, y, z, d0); if (d < best) { best = d; bf = F; bInt = fIn; bqx = fx; bqy = fy; bqz = fz; } }
  if (bInt) { bnx = g(bf, 0); bny = g(bf, 1); bnz = g(bf, 2); } else { const k = 1 / best; bnx = (x - bqx) * k; bny = (y - bqy) * k; bnz = (z - bqz) * k; }
  return best;
}
@inline function boxDist(p: usize, x: f64, y: f64, z: f64): f64 { const dx = Math.max(Math.max(g(p, 0) - x, 0), x - g(p, 3)), dy = Math.max(Math.max(g(p, 1) - y, 0), y - g(p, 4)), dz = Math.max(Math.max(g(p, 2) - z, 0), z - g(p, 5)); return Math.sqrt(dx * dx + dy * dy + dz * dz); }
@inline function span(F: usize, half: f64): f64 { return half * (Math.abs(g(F, 0)) + Math.abs(g(F, 1)) + Math.abs(g(F, 2))) + SAFE; }
function makeCube(W: Wall, ix: i32, iy: i32, iz: i32): Cube {
  const x = W.ox + (<f64>ix + 0.5) * CUBE, y = W.oy + (<f64>iy + 0.5) * CUBE, z = W.oz + (<f64>iz + 0.5) * CUBE, half = CUBE / 2, h = half * Math.sqrt(3.0) + SAFE, nB = W.blocks;
  const C = changetype<Cube>(alloc(offsetof<Cube>())); C.low = alloc(<usize>nB << 3); let least = Infinity; for (let i = 0; i < nB; i++) { const d = blockSd(blockOf(W, i), x, y, z, Infinity); s(C.low, i, d); least = Math.min(least, d); }
  let n = 0; for (let i = 0; i < nB; i++) if (g(C.low, i) <= least + 2 * h) n++; C.near = alloc(<usize>n << 2); C.nears = n; n = 0; for (let i = 0; i < nB; i++) if (g(C.low, i) <= least + 2 * h) store<i32>(C.near + (<usize>(n++) << 2), i); for (let i = 0; i < nB; i++) s(C.low, i, g(C.low, i) - h);
  let rLeast = Infinity; for (let i = 0; i < W.reals; i++) { const F = ptr(W.real, i); rLeast = Math.min(rLeast, faceClosest(F, x, y, z, off(F, x, y, z))); }
  n = 0; for (let i = 0; i < W.reals; i++) { const F = ptr(W.real, i); if (faceClosest(F, x, y, z, off(F, x, y, z)) <= rLeast + 2 * h) n++; } C.real = alloc(<usize>n << 2); C.reals = n; n = 0; for (let i = 0; i < W.reals; i++) { const F = ptr(W.real, i); if (faceClosest(F, x, y, z, off(F, x, y, z)) <= rLeast + 2 * h) store<usize>(C.real + (<usize>(n++) << 2), F); }
  if (C.nears === 1) {
    const B = blockOf(W, load<i32>(C.near)); let F = ptr(B.faces, 0); for (let i = 1; i < B.count; i++) { const f = ptr(B.faces, i); if (off(f, x, y, z) > off(F, x, y, z)) F = f; }
    let sure = least > h || (C.reals === 1 && ptr(C.real, 0) === F); for (let i = 0; i < B.count; i++) { const f = ptr(B.faces, i); if (f !== F && off(f, x, y, z) + span(f, half) >= off(F, x, y, z) - span(F, half)) sure = false; }
    for (let e = edges(F), e1 = edgeEnd(F); e < e1; e += EDGE * 8) if (off(e, x, y, z) + span(e, half) >= CLEAR) sure = false; if (sure) C.one = F;
  }
  return C;
}
function cubeAt(W: Wall, x: f64, y: f64, z: f64): Cube {
  const qx = (x - W.ox) / CUBE, qy = (y - W.oy) / CUBE, qz = (z - W.oz) / CUBE; if (!(qx >= 0 && qx < <f64>W.nx && qy >= 0 && qy < <f64>W.ny && qz >= 0 && qz < <f64>W.nz) || !W.place) return W.all;
  const ix = <i32>qx, iy = <i32>qy, iz = <i32>qz, k = W.place + (<usize>((ix * W.ny + iy) * W.nz + iz) << 2); let c = load<usize>(k); if (!c) { c = changetype<usize>(makeCube(W, ix, iy, iz)); store<usize>(k, c); } return changetype<Cube>(c);
}
// answers of the last question `query`: direction away from the wall and nearest place
export const ON = memory.data(48);
function insideDepth(C: Cube, x: f64, y: f64, z: f64, want: bool): f64 {
  let best = Infinity; for (let i = 0; i < C.reals; i++) { const F = ptr(C.real, i); if (boxDist(F + 32, x, y, z) >= best) continue; const d = faceClosest(F, x, y, z, off(F, x, y, z));
    if (d < best) { best = d; if (want) { s(ON, 3, fx); s(ON, 4, fy); s(ON, 5, fz); if (fIn || d == 0) { s(ON, 0, g(F, 0)); s(ON, 1, g(F, 1)); s(ON, 2, g(F, 2)); } else { const k = 1 / d; s(ON, 0, (fx - x) * k); s(ON, 1, (fy - y) * k); s(ON, 2, (fz - z) * k); } } } }
  return -best;
}
function query(W: Wall, x: f64, y: f64, z: f64, want: bool): f64 {
  if (W.plane) { const d = (x - W.px) * W.qx + (y - W.py) * W.qy + (z - W.pz) * W.qz; if (want) { s(ON, 0, W.qx); s(ON, 1, W.qy); s(ON, 2, W.qz); s(ON, 3, x + W.qx * -d); s(ON, 4, y + W.qy * -d); s(ON, 5, z + W.qz * -d); } return d; }
  if (lost(x, y, z)) return -Infinity; const C = cubeAt(W, x, y, z), F = C.one;
  if (F) { const d = off(F, x, y, z); if (want) { s(ON, 0, g(F, 0)); s(ON, 1, g(F, 1)); s(ON, 2, g(F, 2)); s(ON, 3, x - d * g(F, 0)); s(ON, 4, y - d * g(F, 1)); s(ON, 5, z - d * g(F, 2)); } return d > 0 ? d : -Math.abs(d); }
  let best = Infinity, nearest = -1; for (let i = 0; i < C.nears; i++) { const b = load<i32>(C.near + (<usize>i << 2)), B = blockOf(W, b); if (boxDist(changetype<usize>(B), x, y, z) >= best) continue; const d = blockSd(B, x, y, z, best); if (d < best) { best = d; nearest = b; } }
  if (best <= 0) return insideDepth(C, x, y, z, want);
  if (want) { blockSd(blockOf(W, nearest), x, y, z, Infinity); s(ON, 0, bnx); s(ON, 1, bny); s(ON, 2, bnz); s(ON, 3, bqx); s(ON, 4, bqy); s(ON, 5, bqz); } return best;
}
let tMin = 0.0, tBest = 0.0;
function segMinBlock(B: Block, ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64, r0: f64, r1: f64): f64 {
  const dx = bx - ax, dy = by - ay, dz = bz - az, dr = r1 - r0, f0 = blockSd(B, ax, ay, az, Infinity) - r0, g0 = bnx * dx + bny * dy + bnz * dz - dr, f1 = blockSd(B, bx, by, bz, Infinity) - r1, g1 = bnx * dx + bny * dy + bnz * dz - dr; let v = f0 <= f1 ? f0 : f1; tMin = f0 <= f1 ? 0 : 1;
  if (g0 < 0 && g1 > 0) { let lo = 0.0, hi = 1.0; const L = Math.sqrt(dx * dx + dy * dy + dz * dz); while ((hi - lo) * L > SEG_EPS) { const t = (lo + hi) / 2, f = blockSd(B, ax + dx * t, ay + dy * t, az + dz * t, Infinity) - (r0 + t * dr); if (f < v) { v = f; tMin = t; } if (bnx * dx + bny * dy + bnz * dz - dr < 0) lo = t; else hi = t; } }
  return v;
}
function segLow(B: Block, ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64, r0: f64, r1: f64, enough: f64): f64 {
  let m = -Infinity; for (let i = 0; i < B.count; i++) { const F = ptr(B.faces, i), p = off(F, ax, ay, az) - r0, q = off(F, bx, by, bz) - r1, v = p < q ? p : q; if (v > m) { m = v; if (m > enough) break; } } return m;
}
let SA_x = 0.0, SA_y = 0.0, SA_z = 0.0, SB_x = 0.0, SB_y = 0.0, SB_z = 0.0, S_0 = 0.0, S_1 = 0.0; // the segment, for `real`
function real(W: Wall, t: f64): f64 { const x = t == 0 ? SA_x : t == 1 ? SB_x : SA_x + (SB_x - SA_x) * t, y = t == 0 ? SA_y : t == 1 ? SB_y : SA_y + (SB_y - SA_y) * t, z = t == 0 ? SA_z : t == 1 ? SB_z : SA_z + (SB_z - SA_z) * t, r = t == 0 ? S_0 : t == 1 ? S_1 : S_0 + t * (S_1 - S_0); return query(W, x, y, z, false) - r; }
const TS = memory.data(8 * 256);
function segMin(W: Wall, ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64, r0: f64, r1: f64, enough: f64): f64 {
  if (r0 - r0 == 0 && r1 - r1 == 0) { const none = lost(ax, ay, az); if (none || lost(bx, by, bz)) { tBest = none ? 0 : 1; return -Infinity; } } else enough = Infinity;
  const ex = ax - bx, ey = ay - by, ez = az - bz, L = Math.sqrt(ex * ex + ey * ey + ez * ez), rm = Math.max(r0, r1), mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5, low = cubeAt(W, mx, my, mz).low, far = enough + SAFE, wide = far + L / 2 + rm; let best = Infinity, count = 0;
  for (let i = 0; i < W.blocks; i++) { if (low && g(low, i) > wide) continue; const B = blockOf(W, i); if (boxDist(changetype<usize>(B), mx, my, mz) - L / 2 - rm >= best || segLow(B, ax, ay, az, bx, by, bz, r0, r1, far) > far) continue; const v = segMinBlock(B, ax, ay, az, bx, by, bz, r0, r1); if (v <= 0 && count < 256) s(TS, count++, tMin); if (v < best) { best = v; tBest = tMin; } }
  if (best > 0 || best > -Math.min(r0, r1)) return best;
  SA_x = ax; SA_y = ay; SA_z = az; SB_x = bx; SB_y = by; SB_z = bz; S_0 = r0; S_1 = r1; let v = best, x = real(W, 0); if (x < v) { v = x; tBest = 0; } x = real(W, 1); if (x < v) { v = x; tBest = 1; } for (let i = 0; i < count; i++) { const t = g(TS, i); x = real(W, t); if (x < v) { v = x; tBest = t; } }
  let lo = 0.0, hi = 1.0, x1 = hi - GOLD * (hi - lo), x2 = lo + GOLD * (hi - lo), f1 = real(W, x1), f2 = real(W, x2);
  while ((hi - lo) * L > SEG_EPS * 100) { if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - GOLD * (hi - lo); f1 = real(W, x1); } else { lo = x1; x1 = x2; f1 = f2; x2 = lo + GOLD * (hi - lo); f2 = real(W, x2); } }
  if (f1 < v) { v = f1; tBest = x1; } if (f2 < v) { v = f2; tBest = x2; } return v;
}
// ---- the questions ----
function below(W: Wall, x: f64, y: f64, z: f64, enough: f64): f64 { // the distance when it is below `enough`, otherwise some number ≥ enough
  if (W.plane || !(enough > 0) || enough == Infinity) return query(W, x, y, z, false); if (lost(x, y, z)) return -Infinity; const C = cubeAt(W, x, y, z), F = C.one; let best = enough;
  if (F) { const d = off(F, x, y, z); if (d >= enough) return enough; if (d < enough - SAFE) return d > 0 ? d : -Math.abs(d); }
  for (let i = 0; i < C.nears; i++) { const B = blockOf(W, load<i32>(C.near + (<usize>i << 2))); if (boxDist(changetype<usize>(B), x, y, z) >= best) continue; const d = blockSd(B, x, y, z, best); if (d < best) best = d; } return best <= 0 ? insideDepth(C, x, y, z, false) : best;
}
export function wallDist(w: usize, floor: f64, x: f64, y: f64, z: f64, enough: f64): f64 { if (!w) return farDist(x, y, z); const d = below(changetype<Wall>(w), x, y, z, enough); return floor == floor ? Math.min(d, y - floor) : d; }
export function wallNormal(w: usize, floor: f64, x: f64, y: f64, z: f64): void { // → ON: direction, nearest place
  const d = query(changetype<Wall>(w), x, y, z, true); if (floor == floor && y - floor < d) { s(ON, 0, 0); s(ON, 1, 1); s(ON, 2, 0); s(ON, 3, x); s(ON, 4, floor); s(ON, 5, z); }
}
export function wallSeg(w: usize, floor: f64, ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64): f64 { const W = changetype<Wall>(w), d = W.plane ? Math.min(query(W, ax, ay, az, false), query(W, bx, by, bz, false)) : segMin(W, ax, ay, az, bx, by, bz, 0, 0, Infinity); return floor == floor ? Math.min(Math.min(d, ay - floor), by - floor) : d; }
export function wallDepth(w: usize, floor: f64, ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64, r0: f64, r1: f64): f64 { if (!w) return farDepth(ax, ay, az, bx, by, bz, r0, r1); const d = Math.max(0, -segMin(changetype<Wall>(w), ax, ay, az, bx, by, bz, r0, r1, 0)); return floor == floor ? Math.max(Math.max(d, r0 - ay + floor), r1 - by + floor) : d; }
export function wallDeepest(w: usize, floor: f64, ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64, r0: f64, r1: f64): f64 {
  const W = changetype<Wall>(w); if (floor == floor) { const d = Math.max(0, -segMin(W, ax, ay, az, bx, by, bz, r0, r1, 0)), p = r0 - ay + floor, q = r1 - by + floor; if (!(d >= p && d >= q)) return p >= q ? 0 : 1; }
  segMin(W, ax, ay, az, bx, by, bz, r0, r1, Math.max(0, query(W, ax, ay, az, false) - r0)); return tBest;
}
