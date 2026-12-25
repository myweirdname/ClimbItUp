// Lists of slopes: a row = one slope per number of the pose, K of them (even: an unused one at the end costs less than a remainder in every loop); a place or turn = 3 rows one after the other (J).
import { g, s, v3, V3, dot } from "./mem";
export let K: i32 = 18, K1: usize = 144, K3: usize = 432; // numbers, bytes of a row, bytes of three
export function setK(k: i32): void { K = k + (k & 1); K1 = <usize>K << 3; K3 = 3 * K1; }
@inline export function clear(o: usize, bytes: usize): void { memory.fill(o, 0, bytes); }
@inline export function copy(o: usize, a: usize, bytes: usize): void { memory.copy(o, a, bytes); }
// o += f · a   (bytes long)
@inline export function addTo(o: usize, a: usize, f: f64, bytes: usize): void { if (ASC_FEATURE_SIMD) { const F = f64x2.splat(f); for (let j: usize = 0; j < bytes; j += 16) v128.store(o + j, f64x2.add(v128.load(o + j), f64x2.mul(F, v128.load(a + j)))); } else for (let j: usize = 0; j < bytes; j += 8) store<f64>(o + j, load<f64>(o + j) + f * load<f64>(a + j)); }
// o = a + f · b
@inline export function sum(o: usize, a: usize, b: usize, f: f64, bytes: usize): void { if (ASC_FEATURE_SIMD) { const F = f64x2.splat(f); for (let j: usize = 0; j < bytes; j += 16) v128.store(o + j, f64x2.add(v128.load(a + j), f64x2.mul(F, v128.load(b + j)))); } else for (let j: usize = 0; j < bytes; j += 8) store<f64>(o + j, load<f64>(a + j) + f * load<f64>(b + j)); }
// o = a + (b − a) · t
@inline export function between(o: usize, a: usize, b: usize, t: f64, bytes: usize): void { if (ASC_FEATURE_SIMD) { const T = f64x2.splat(t); for (let j: usize = 0; j < bytes; j += 16) { const x = v128.load(a + j); v128.store(o + j, f64x2.add(x, f64x2.mul(f64x2.sub(v128.load(b + j), x), T))); } } else for (let j: usize = 0; j < bytes; j += 8) { const x = load<f64>(a + j); store<f64>(o + j, x + (load<f64>(b + j) - x) * t); } }
// o = a · f
@inline export function scaled(o: usize, a: usize, f: f64, bytes: usize): void { if (ASC_FEATURE_SIMD) { const F = f64x2.splat(f); for (let j: usize = 0; j < bytes; j += 16) v128.store(o + j, f64x2.mul(v128.load(a + j), F)); } else for (let j: usize = 0; j < bytes; j += 8) store<f64>(o + j, load<f64>(a + j) * f); }
// row o += (a, b, c) · J
@inline export function mix(o: usize, J: usize, a: f64, b: f64, c: f64): void { const q = J + K1, r = q + K1; if (ASC_FEATURE_SIMD) { const A = f64x2.splat(a), B = f64x2.splat(b), C = f64x2.splat(c); for (let j: usize = 0; j < K1; j += 16) v128.store(o + j, f64x2.add(v128.load(o + j), f64x2.add(f64x2.add(f64x2.mul(A, v128.load(J + j)), f64x2.mul(B, v128.load(q + j))), f64x2.mul(C, v128.load(r + j))))); } else for (let j: usize = 0; j < K1; j += 8) store<f64>(o + j, load<f64>(o + j) + (a * load<f64>(J + j) + b * load<f64>(q + j) + c * load<f64>(r + j))); }
export function along(o: usize, J: usize, n: V3, f: f64): void { mix(o, J, f * n.x, f * n.y, f * n.z); }
// J: o += (turn w) × r   (a number of the pose that does not turn it leaves o as it was, also the sign of a zero)
export function putTurn(o: usize, w: usize, x: f64, y: f64, z: f64): void {
  const o1 = o + K1, o2 = o1 + K1, w1 = w + K1, w2 = w1 + K1;
  if (ASC_FEATURE_SIMD) { const X = f64x2.splat(x), Y = f64x2.splat(y), Z = f64x2.splat(z), O = f64x2.splat(0); for (let j: usize = 0; j < K1; j += 16) { const a = v128.load(w + j), b = v128.load(w1 + j), c = v128.load(w2 + j), on = v128.or(v128.or(f64x2.ne(a, O), f64x2.ne(b, O)), f64x2.ne(c, O)), p = v128.load(o + j), q = v128.load(o1 + j), r = v128.load(o2 + j);
    v128.store(o + j, v128.bitselect(f64x2.add(p, f64x2.sub(f64x2.mul(b, Z), f64x2.mul(c, Y))), p, on)); v128.store(o1 + j, v128.bitselect(f64x2.add(q, f64x2.sub(f64x2.mul(c, X), f64x2.mul(a, Z))), q, on)); v128.store(o2 + j, v128.bitselect(f64x2.add(r, f64x2.sub(f64x2.mul(a, Y), f64x2.mul(b, X))), r, on)); } }
  else for (let j: usize = 0; j < K1; j += 8) { const a = load<f64>(w + j), b = load<f64>(w1 + j), c = load<f64>(w2 + j); if (a != 0 || b != 0 || c != 0) { store<f64>(o + j, load<f64>(o + j) + (b * z - c * y)); store<f64>(o1 + j, load<f64>(o1 + j) + (c * x - a * z)); store<f64>(o2 + j, load<f64>(o2 + j) + (a * y - b * x)); } }
}
// column j of J: (x, y, z), and added to it
@inline export function col(o: usize, j: i32, x: f64, y: f64, z: f64): void { s(o, j, x); s(o, K + j, y); s(o, 2 * K + j, z); }
@inline export function colAdd(o: usize, j: i32, x: f64, y: f64, z: f64): void { s(o, j, g(o, j) + x); s(o, K + j, g(o, K + j) + y); s(o, 2 * K + j, g(o, 2 * K + j) + z); }
