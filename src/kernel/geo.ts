// Small geometry shared by the pose, its limits and its slopes: turning a vector, the nearest point inside discs, two cones in each other (what they are for: stancePose.js, poseSlopes.js).
import { g, s, v3, V3, dot, sin, cos, hypot2, hypot3 } from "./mem";
export const T0 = v3(memory.data(24)), T1 = v3(memory.data(24)), T2 = v3(memory.data(24)), T3 = v3(memory.data(24)); // work space (never kept over a call that uses it)
export function rotate(o: V3, v: V3, k: V3, a: f64): void { // v about the unit axis k (Rodrigues)
  const c = cos(a), n = sin(a), d = dot(k, v) * (1 - c), x = v.x, y = v.y, z = v.z; o.set(x * c + (k.y * z - k.z * y) * n + k.x * d, y * c + (k.z * x - k.x * z) * n + k.y * d, z * c + (k.x * y - k.y * x) * n + k.z * d);
}
@inline export function norm(o: V3, a: V3): void { const l = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z), i = 1 / l; if (l > 1e-12) o.set(a.x * i, a.y * i, a.z * i); else o.set(0, 0, 0); }
@inline export function comb(o: V3, F: V3, x: f64, y: f64, z: f64): void { const r = F, u = v3(changetype<usize>(F) + 24), f = v3(changetype<usize>(F) + 48); o.set(r.x * x + u.x * y + f.x * z, r.y * x + u.y * y + f.y * z, r.z * x + u.z * y + f.z * z); } // offset (right, up, front) in the axes F
@inline export function hyp(a: V3): f64 { return hypot3(a.x, a.y, a.z); }

// ---- nearestInDiscs: discs [cx, cy, r] at q → NX = [x, y, gap] ----
export let nx = 0.0, ny = 0.0, ngap = 0.0;
@inline function worst(q: usize, n: i32, a: f64, b: f64): f64 { let m = 0.0; for (let i = 0; i < n; i++) m = Math.max(m, hypot2(a - g(q, 3 * i), b - g(q, 3 * i + 1)) - g(q, 3 * i + 2)); return m; }
let bx = 0.0, by = 0.0, near = 0.0, has = false, lx = 0.0, ly = 0.0, gap = 0.0, had = false, tx = 0.0, ty = 0.0;
function offer(q: usize, n: i32, a: f64, b: f64): void { const m = worst(q, n, a, b), d = hypot2(a - tx, b - ty); if (m <= 1e-9) { if (d < near) { near = d; bx = a; by = b; has = true; } } else if (m < gap) { gap = m; lx = a; ly = b; had = true; } }
export function nearest(x: f64, y: f64, q: usize, n: i32): void {
  let short = 0.0; for (let i = 0; i < n; i++) if (g(q, 3 * i + 2) < 0) short -= g(q, 3 * i + 2); nx = x; ny = y; if (short != 0 && short == short) { ngap = short; return; }
  if (worst(q, n, x, y) <= 1e-9) { ngap = 0; return; } has = false; had = false; near = Infinity; gap = Infinity; tx = x; ty = y;
  for (let i = 0; i < n; i++) {
    const ax = g(q, 3 * i), ay = g(q, 3 * i + 1), ar = g(q, 3 * i + 2), l = hypot2(x - ax, y - ay); if (l > ar) offer(q, n, ax + (x - ax) * ar / l, ay + (y - ay) * ar / l);
    for (let j = i + 1; j < n; j++) {
      const br = g(q, 3 * j + 2), dx = g(q, 3 * j) - ax, dy = g(q, 3 * j + 1) - ay, d = hypot2(dx, dy); if (d < 1e-12) continue; const t = (d * d + ar * ar - br * br) / (2 * d), h2 = ar * ar - t * t;
      if (h2 >= 0) { const h = Math.sqrt(h2); offer(q, n, ax + (dx * t - dy * h) / d, ay + (dy * t + dx * h) / d); offer(q, n, ax + (dx * t - dy * -h) / d, ay + (dy * t + dx * -h) / d); } else if (d > ar + br) { const m = (ar + d - br) / 2; offer(q, n, ax + dx * m / d, ay + dy * m / d); }
    }
  }
  if (has) { nx = bx; ny = by; ngap = 0; } else if (had) { nx = lx; ny = ly; ngap = gap; } else ngap = worst(q, n, x, y);
}

// ---- a cone = [a, b, radius at a, radius at b] (8 numbers; a ball: a = b) ----
export function cone(o: usize, a: V3, b: V3, r0: f64, r1: f64, t: f64): usize { s(o, 0, a.x + (b.x - a.x) * t); s(o, 1, a.y + (b.y - a.y) * t); s(o, 2, a.z + (b.z - a.z) * t); s(o, 3, b.x); s(o, 4, b.y); s(o, 5, b.z); s(o, 6, r0 + (r1 - r0) * t); s(o, 7, r1); return o; } // from part t of the way on
export function coneTop(o: usize, a: V3, b: V3, r0: f64, r1: f64, t: f64, e: f64, less: f64): usize { cone(o, a, b, r0 - less, r1 - less, t); s(o, 3, a.x + (b.x - a.x) * e); s(o, 4, a.y + (b.y - a.y) * e); s(o, 5, a.z + (b.z - a.z) * e); s(o, 7, r0 + (r1 - r0) * e - less); return o; } // from part t to part e of the way, thinner by less
@inline export function ball(o: usize, a: V3, r: f64): usize { s(o, 0, a.x); s(o, 1, a.y); s(o, 2, a.z); s(o, 3, a.x); s(o, 4, a.y); s(o, 5, a.z); s(o, 6, r); s(o, 7, r); return o; }
// Where two cones are deepest in each other → deep, at s and t along both (0..1 from the first end)
export let deep = 0.0, deepS = 0.0, deepT = 0.0; let best = 0.0;
@inline function pointAt(x: f64, y: f64, z: f64, B: usize, vx: f64, vy: f64, vz: f64, l: f64, k: f64): f64 { if (l < 1e-6) return 0; const dx = x - g(B, 0), dy = y - g(B, 1), dz = z - g(B, 2), a = dx * vx + dy * vy + dz * vz, h2 = Math.max(0, dx * dx + dy * dy + dz * dz - a * a); return Math.max(0, Math.min(l, a + k * Math.sqrt(h2 / (1 - k * k)))) / l; }
function put(A: usize, B: usize, p: f64, q: f64): void { const x = g(A, 0) + (g(A, 3) - g(A, 0)) * p - g(B, 0) - (g(B, 3) - g(B, 0)) * q, y = g(A, 1) + (g(A, 4) - g(A, 1)) * p - g(B, 1) - (g(B, 4) - g(B, 1)) * q, z = g(A, 2) + (g(A, 5) - g(A, 2)) * p - g(B, 2) - (g(B, 5) - g(B, 2)) * q, d = g(A, 6) + (g(A, 7) - g(A, 6)) * p + g(B, 6) + (g(B, 7) - g(B, 6)) * q - Math.sqrt(x * x + y * y + z * z); if (d > best) { best = d; deep = d; deepS = p; deepT = q; } }
export function deepest(A: usize, B: usize): f64 {
  let ux = g(A, 3) - g(A, 0), uy = g(A, 4) - g(A, 1), uz = g(A, 5) - g(A, 2), vx = g(B, 3) - g(B, 0), vy = g(B, 4) - g(B, 1), vz = g(B, 5) - g(B, 2); const la = Math.sqrt(ux * ux + uy * uy + uz * uz), lb = Math.sqrt(vx * vx + vy * vy + vz * vz);
  if (la > 1e-6) { ux /= la; uy /= la; uz /= la; } if (lb > 1e-6) { vx /= lb; vy /= lb; vz /= lb; } const ka = la > 1e-6 ? (g(A, 7) - g(A, 6)) / la : 0, kb = lb > 1e-6 ? (g(B, 7) - g(B, 6)) / lb : 0; best = -Infinity;
  if (la > 1e-6 && lb > 1e-6) { const c = ux * vx + uy * vy + uz * vz, den = 1 - c * c; if (den > 1e-9) { const rx = g(A, 0) - g(B, 0), ry = g(A, 1) - g(B, 1), rz = g(A, 2) - g(B, 2), g2 = 1 - (ka * ka + kb * kb + 2 * ka * kb * c) / den; if (g2 > 0) {
    const w = Math.abs(rx * (uy * vz - uz * vy) + ry * (uz * vx - ux * vz) + rz * (ux * vy - uy * vx)) / Math.sqrt(den), d = w / Math.sqrt(g2), p = d * ka - (rx * ux + ry * uy + rz * uz), q = -d * kb - (rx * vx + ry * vy + rz * vz), i = (p - c * q) / den, j = (c * p - q) / den; if (i >= 0 && i <= la && j >= 0 && j <= lb) { put(A, B, i / la, j / lb); return best; } } } }
  put(A, B, 0, pointAt(g(A, 0), g(A, 1), g(A, 2), B, vx, vy, vz, lb, kb)); if (la > 1e-6) put(A, B, 1, pointAt(g(A, 3), g(A, 4), g(A, 5), B, vx, vy, vz, lb, kb)); if (lb > 1e-6) put(A, B, pointAt(g(B, 3), g(B, 4), g(B, 5), A, ux, uy, uz, la, ka), 1); put(A, B, pointAt(g(B, 0), g(B, 1), g(B, 2), A, ux, uy, uz, la, ka), 0); return best;
}
// Largest depth of cone A in cone B, the value alone (stancePose.js depthOf: why this is exact)
@inline function pointDepth(x: f64, y: f64, z: f64, r: f64, B: usize, vx: f64, vy: f64, vz: f64, l: f64, k: f64): f64 {
  const dx = x - g(B, 0), dy = y - g(B, 1), dz = z - g(B, 2); if (l < 1e-6) return r + g(B, 6) - Math.sqrt(dx * dx + dy * dy + dz * dz);
  const a = dx * vx + dy * vy + dz * vz, h2 = Math.max(0, dx * dx + dy * dy + dz * dz - a * a), t = Math.max(0, Math.min(l, a + k * Math.sqrt(h2 / (1 - k * k)))); return r + g(B, 6) + k * t - Math.sqrt(h2 + (a - t) * (a - t));
}
export function depthOf(A: usize, B: usize): f64 {
  let ux = g(A, 3) - g(A, 0), uy = g(A, 4) - g(A, 1), uz = g(A, 5) - g(A, 2), vx = g(B, 3) - g(B, 0), vy = g(B, 4) - g(B, 1), vz = g(B, 5) - g(B, 2); const la = Math.sqrt(ux * ux + uy * uy + uz * uz), lb = Math.sqrt(vx * vx + vy * vy + vz * vz);
  if (la > 1e-6) { ux /= la; uy /= la; uz /= la; } if (lb > 1e-6) { vx /= lb; vy /= lb; vz /= lb; } const ka = la > 1e-6 ? (g(A, 7) - g(A, 6)) / la : 0, kb = lb > 1e-6 ? (g(B, 7) - g(B, 6)) / lb : 0;
  if (la < 1e-6) return pointDepth(g(A, 0), g(A, 1), g(A, 2), g(A, 6), B, vx, vy, vz, lb, kb); if (lb < 1e-6) return pointDepth(g(B, 0), g(B, 1), g(B, 2), g(B, 6), A, ux, uy, uz, la, ka);
  const c = ux * vx + uy * vy + uz * vz, den = 1 - c * c;
  if (den > 1e-9) { const rx = g(A, 0) - g(B, 0), ry = g(A, 1) - g(B, 1), rz = g(A, 2) - g(B, 2), g2 = 1 - (ka * ka + kb * kb + 2 * ka * kb * c) / den; if (g2 > 0) {
    const w = Math.abs(rx * (uy * vz - uz * vy) + ry * (uz * vx - ux * vz) + rz * (ux * vy - uy * vx)) / Math.sqrt(den), d = w / Math.sqrt(g2), p = d * ka - (rx * ux + ry * uy + rz * uz), q = -d * kb - (rx * vx + ry * vy + rz * vz), i = (p - c * q) / den, j = (c * p - q) / den;
    if (i >= 0 && i <= la && j >= 0 && j <= lb) return g(A, 6) + ka * i + g(B, 6) + kb * j - d; } }
  return Math.max(Math.max(pointDepth(g(A, 0), g(A, 1), g(A, 2), g(A, 6), B, vx, vy, vz, lb, kb), pointDepth(g(A, 3), g(A, 4), g(A, 5), g(A, 7), B, vx, vy, vz, lb, kb)), Math.max(pointDepth(g(B, 0), g(B, 1), g(B, 2), g(B, 6), A, ux, uy, uz, la, ka), pointDepth(g(B, 3), g(B, 4), g(B, 5), g(B, 7), A, ux, uy, uz, la, ka)));
}
