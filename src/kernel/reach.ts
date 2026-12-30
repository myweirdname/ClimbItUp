// min over p of max_i √(|p − c_i|² + z_i) − R_i: the answer hangs on 1, 2 or 3 of the discs (src/pathLimits.js signedReach). Newton on those that hold it up, starting from where it is now.
// DISCS: per limb the place in the plane (2), z = the square of the distance to the plane, R · DISC_AT: where the answer lies. More room than `room`: just −room
import { g, s, hypot2 } from "./mem";
export const DISCS = memory.data(8 * 16), DISC_AT = memory.data(8 * 2); const E = memory.data(8 * 9);
let n: i32 = 0, best: f64 = Infinity;
@inline function far(i: i32, x: f64, y: f64): f64 { const a = g(DISCS, 4 * i), b = g(DISCS, 4 * i + 1); return Math.sqrt((x - a) * (x - a) + (y - b) * (y - b) + g(DISCS, 4 * i + 2)); }
function most(x: f64, y: f64): f64 { let m = -Infinity; for (let i = 0; i < n; i++) m = Math.max(m, far(i, x, y) - g(DISCS, 4 * i + 3)); return m; }
function offer(x: f64, y: f64): void { const v = most(x, y); if (v < best) { best = v; s(DISC_AT, 0, x); s(DISC_AT, 1, y); } } // the value at the answer; every other candidate is higher
@inline function apart(i: i32, j: i32, t: f64): f64 { const ax = g(DISCS, 4 * i), ay = g(DISCS, 4 * i + 1), x = ax + (g(DISCS, 4 * j) - ax) * t, y = ay + (g(DISCS, 4 * j + 1) - ay) * t; return far(i, x, y) - g(DISCS, 4 * i + 3) - far(j, x, y) + g(DISCS, 4 * j + 3); }
export function discs(count: i32, room: f64): f64 {
  n = count; s(DISC_AT, 0, 0); s(DISC_AT, 1, 0); if (!n || most(0, 0) <= -room) return -room; best = Infinity;
  for (let i = 0; i < n; i++) offer(g(DISCS, 4 * i), g(DISCS, 4 * i + 1));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { // two: on the line between the centres, where both are equal
    const ax = g(DISCS, 4 * i), ay = g(DISCS, 4 * i + 1), bx = g(DISCS, 4 * j), by = g(DISCS, 4 * j + 1), g0 = apart(i, j, 0), g1 = apart(i, j, 1);
    if (g0 * g1 < 0) { let l: f64 = 0, h: f64 = 1; const up = g1 > 0; for (let k = 0; k < 40; k++) { const t = (l + h) / 2; if ((apart(i, j, t) > 0) == up) h = t; else l = t; } const t = (l + h) / 2; offer(ax + (bx - ax) * t, ay + (by - ay) * t); }
    for (let k = j + 1; k < n; k++) { // three: all equal
      let x = (ax + bx + g(DISCS, 4 * k)) / 3, y = (ay + by + g(DISCS, 4 * k + 1)) / 3;
      for (let it = 0; it < 30; it++) {
        for (let q = 0; q < 3; q++) { const w = q == 0 ? i : q == 1 ? j : k, r = far(w, x, y), d = r != 0 && r == r ? r : 1e-9; s(E, 3 * q, (x - g(DISCS, 4 * w)) / d); s(E, 3 * q + 1, (y - g(DISCS, 4 * w + 1)) / d); s(E, 3 * q + 2, d - g(DISCS, 4 * w + 3)); }
        const p0 = g(E, 3) - g(E, 0), p1 = g(E, 4) - g(E, 1), p2 = g(E, 2) - g(E, 5), r0 = g(E, 6) - g(E, 0), r1 = g(E, 7) - g(E, 1), r2 = g(E, 2) - g(E, 8), det = p0 * r1 - p1 * r0; if (Math.abs(det) < 1e-9) break;
        let dx = (p2 * r1 - p1 * r2) / det, dy = (p0 * r2 - p2 * r0) / det; const l = hypot2(dx, dy); if (l > 0.3) { dx *= 0.3 / l; dy *= 0.3 / l; } x += dx; y += dy; if (l < 1e-13) break;
      }
      if (isFinite(x + y)) offer(x, y);
    }
  }
  return Math.max(-room, best);
}
