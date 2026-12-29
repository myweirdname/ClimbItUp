// One step of the pose search (stanceSearch.js sqpExact): the quadratic model of the cost (a sum of squares: Gauss-Newton) with every limit as a line, and its answer with dqp.ts, in the same instance of the
// kernel. The same sums in the same order as the JavaScript it replaces: same bits.
import { g, s, alloc, release, heapTop } from "./mem";
import { bottom, setMark, room as dqpRoom, solveQP, B as QB, G as QG, A as QA, RHS as QR, D as QD } from "./dqp";

@inline function truthy(x: f64): bool { return x != 0 && x == x; }
let PLACES: usize = 0;
let n: i32, nu: i32, count: i32, q: i32;
let U: usize, GF: usize, A: usize, LIM: usize, ROOM: usize, B: usize, G: usize, LEN: usize, X: usize, LIST: usize;
let left: f64 = 0, pred: f64 = 0;

// room for cn numbers, cu squares, cl limits → the places to fill: U (cu × n), slope of the cost, limits: slopes (cl × n), values, what is kept from them; then the answer
export function stepRoom(cn: i32, cu: i32, cl: i32): usize {
  release(bottom()); PLACES = alloc(48); U = alloc(8 * cu * cn); GF = alloc(8 * cn); A = alloc(8 * cl * cn); LIM = alloc(8 * cl); ROOM = alloc(8 * cl); B = alloc(8 * cn * cn); G = alloc(8 * cn); LEN = alloc(8 * cl); X = alloc(8 * cn); LIST = alloc(4 * cl); setMark(heapTop());
  store<i32>(PLACES, <i32>U); store<i32>(PLACES + 4, <i32>GF); store<i32>(PLACES + 8, <i32>A); store<i32>(PLACES + 12, <i32>LIM); store<i32>(PLACES + 16, <i32>ROOM); store<i32>(PLACES + 20, <i32>X); return PLACES;
}
// A new place: everything that does not depend on the size of the step. unit: the cost is measured in units of its own size
export function stepBase(nn: i32, squares: i32, limits: i32, unit: f64): void {
  n = nn; nu = squares; count = limits; const wide = <usize>n * 8;
  for (let i = 0; i < n; i++) { s(G, i, g(GF, i) / unit); let j = 0; const end = U + wide * nu;
    if (ASC_FEATURE_SIMD) for (; j + 1 <= i; j += 2) { let t = f64x2.splat(0); for (let o = U; o < end; o += wide) t = f64x2.add(t, f64x2.mul(v128.load64_splat(o + (<usize>i << 3)), v128.load(o + (<usize>j << 3)))); const x = 2 * f64x2.extract_lane(t, 0) / unit, y = 2 * f64x2.extract_lane(t, 1) / unit; s(B, i * n + j, x); s(B, j * n + i, x); s(B, i * n + j + 1, y); s(B, (j + 1) * n + i, y); }
    for (; j <= i; j++) { let t: f64 = 0; for (let o = U; o < end; o += wide) t += g(o, i) * g(o, j); const x = 2 * t / unit; s(B, i * n + j, x); s(B, j * n + i, x); }
    s(B, i * n + i, g(B, i * n + i) + 1e-3); }
  for (let k = 0; k < count; k++) { let l: f64 = 0; for (let i = 0; i < n; i++) { const a = g(A, k * n + i); l += a * a; } s(LEN, k, Math.sqrt(l)); }
}
// The step within ±size. A limit that is broken gets one unknown: it may stay so at the price rho. bent: once more, with LIM = the limits at the end of the last answer → 1 answered (X) · 0 no answer
export function stepAsk(size: f64, rho: f64, bent: i32): i32 {
  if (bent) for (let k = 0; k < count; k++) { let y = g(LIM, k); for (let i = 0; i < n; i++) y -= g(A, k * n + i) * g(X, i); s(LIM, k, y); }
  q = n; let m = 2 * n; const far = -size * Math.sqrt(<f64>n);
  for (let k = 0; k < count; k++) { const l = g(LEN, k), y = g(LIM, k) + g(ROOM, k); let place = -2; if (!(l < 1e-9) && !(y / l < far)) { place = -1; m++; if (y > 0) { place = q++; m++; } } store<i32>(LIST + (<usize>k << 2), place); }
  dqpRoom(q, m); for (let i = 0; i < n; i++) { s(QG, i, g(G, i)); memory.copy(QB + (<usize>(i * q) << 3), B + (<usize>(i * n) << 3), <usize>n << 3); }
  let r = 0; for (let k = 0; k < count; k++) { const at = load<i32>(LIST + (<usize>k << 2)); if (at < -1) continue; const l = g(LEN, k), y = g(LIM, k) + g(ROOM, k); if (at >= 0) { s(QB, at * q + at, rho * l); s(QG, at, rho * l); s(QA, r * q + at, 1); s(QR, r, 0); r++; s(QA, r * q + at, 1); } for (let i = 0; i < n; i++) s(QA, r * q + i, -g(A, k * n + i) / l); s(QR, r, y / l); r++; }
  for (let i = 0; i < n; i++) { s(QA, r * q + i, 1); s(QR, r++, -size); s(QA, r * q + i, -1); s(QR, r++, -size); }
  if (!solveQP()) return 0; for (let i = 0; i < q; i++) if (!isFinite(g(QD, i))) return 0;
  let t: f64 = 0; for (let k = 0; k < count; k++) { const at = load<i32>(LIST + (<usize>k << 2)); if (at >= 0) t += Math.max(0, g(QD, at)) * g(LEN, k); } left = t; memory.copy(X, QD, <usize>n << 3);
  if (!bent) { let p: f64 = 0; for (let i = 0; i < n; i++) { const d = g(X, i); p -= g(G, i) * d; for (let j = 0; j < n; j++) p -= 0.5 * d * g(B, i * n + j) * g(X, j); } pred = p; }
  return 1;
}
export function stepLeft(): f64 { return left; }
export function stepPred(): f64 { return pred; }
