// The small dense quadratic problem of the pose search (src/denseQP.js has the explanation): Goldfarb & Idnani 1983.
// The same sums in the same order as the JavaScript it replaces, so the same answer to the last bit. It takes turns with the other solvers in one memory (src/workKernel.js).
import { g, s, alloc, release, heapTop } from "./mem";

@inline function gi(p: usize, i: i32): i32 { return load<i32>(p + (<usize>i << 2)); }
@inline function si(p: usize, i: i32, x: i32): void { store<i32>(p + (<usize>i << 2), x); }
@inline function truthy(x: f64): bool { return x != 0 && x == x; }

let PLACES: usize = 0, mark: usize = 0;
let n: i32, m: i32, cap: i32;
export let B: usize = 0, G: usize = 0, A: usize = 0, RHS: usize = 0, D: usize = 0;
let U: usize;
export function bottom(): usize { if (!PLACES) { PLACES = alloc(32); mark = heapTop(); } return PLACES + 32; } // where the memory of others may begin (step.ts) …
export function forget(): void { PLACES = 0; }
export function setMark(p: usize): void { mark = p; } // … and where it ends
let AT: usize, LEN: usize, ON: usize, AI: usize, AU: usize, GN: usize, GRAM: usize, TO: usize, T: usize, R: usize, Z: usize, NEW: usize;

// room for n unknowns and m rows → the places to fill: B (n×n), g, rows (m×n), b (m), the answer d, u
export function room(nn: i32, mm: i32): usize {
  bottom(); release(mark); n = nn; m = mm; cap = (m < 200 ? m : 200) + 1;
  B = alloc(8 * n * n); G = alloc(8 * n); A = alloc(8 * m * n); RHS = alloc(8 * m); D = alloc(8 * n); U = alloc(8 * m);
  AT = alloc(4 * m * n); LEN = alloc(4 * m); ON = alloc(m); AI = alloc(4 * cap); AU = alloc(8 * cap); GN = alloc(8 * cap * n); GRAM = alloc(8 * cap * cap); TO = alloc(8 * cap); T = alloc(8 * cap * (cap + 1)); R = alloc(8 * cap); Z = alloc(8 * n); NEW = alloc(8 * n);
  si(PLACES, 0, <i32>B); si(PLACES, 1, <i32>G); si(PLACES, 2, <i32>A); si(PLACES, 3, <i32>RHS); si(PLACES, 4, <i32>D); si(PLACES, 5, <i32>U);
  return PLACES;
}

function solve(z: usize): void { // L Lᵀ z = z, in place (L = the lower half of B)
  for (let i = 0; i < n; i++) { const Li = i * n; let t = g(z, i); for (let k = 0; k < i; k++) t -= g(B, Li + k) * g(z, k); s(z, i, t / g(B, Li + i)); }
  for (let i = n - 1; i >= 0; i--) { let t = g(z, i); for (let k = i + 1; k < n; k++) t -= g(B, k * n + i) * g(z, k); s(z, i, t / g(B, i * n + i)); }
}
function along(k: i32, b: usize): f64 { // row k · b, zeros skipped
  const a = A + (<usize>(k * n) << 3), o = AT + (<usize>(k * n) << 2); let t: f64 = 0;
  for (let i = 0, e = gi(LEN, k); i < e; i++) { const j = gi(o, i); t += g(a, j) * g(b, j); }
  return t;
}

// → 1 answered · 0 no answer
export function solveQP(): i32 {
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { const Li = i * n, Lj = j * n; let t = g(B, Li + j); for (let k = 0; k < j; k++) t -= g(B, Li + k) * g(B, Lj + k); s(B, Li + j, i == j ? Math.sqrt(Math.max(t, 1e-14)) : t / g(B, Lj + j)); }
  for (let k = 0; k < m; k++) { const a = A + (<usize>(k * n) << 3), o = AT + (<usize>(k * n) << 2); let c = 0; for (let i = 0; i < n; i++) if (g(a, i) != 0) si(o, c++, i); si(LEN, k, c); }
  for (let i = 0; i < n; i++) s(D, i, -g(G, i));
  solve(D);
  let q = 0; // rows that are active
  for (let outer = 0; outer < 200; outer++) {
    let ws: f64 = -1e-9, wi = -1;
    for (let i = 0; i < m; i++) if (!load<u8>(ON + i)) { const x = along(i, D) - g(RHS, i); if (x < ws) { ws = x; wi = i; } }
    if (wi < 0) { for (let i = 0; i < q; i++) s(U, gi(AI, i), g(AU, i)); return 1; }
    const na = A + (<usize>(wi * n) << 3); memory.copy(NEW, na, <usize>n << 3); solve(NEW);
    const nn = along(wi, NEW); for (let i = 0; i < q; i++) s(TO, i, along(gi(AI, i), NEW));
    let up: f64 = 0, added = false;
    for (let inner = 0; inner < 100 && !added; inner++) {
      if (q) { // (NᵀB⁻¹N) r = NᵀB⁻¹n by elimination with pivoting
        const w = q + 1; for (let k = 0; k < q; k++) { const o = k * w; memory.copy(T + (<usize>o << 3), GRAM + (<usize>(k * cap) << 3), <usize>q << 3); s(T, o + q, g(TO, k)); }
        for (let c = 0; c < q; c++) {
          let p = c; for (let k = c + 1; k < q; k++) if (Math.abs(g(T, k * w + c)) > Math.abs(g(T, p * w + c))) p = k;
          const e = c * w; if (p != c) for (let j = c, o = p * w; j <= q; j++) { const x = g(T, e + j); s(T, e + j, g(T, o + j)); s(T, o + j, x); }
          let pv = g(T, e + c); if (!truthy(pv)) pv = 1e-300;
          for (let k = c + 1; k < q; k++) { const o = k * w, f = g(T, o + c) / pv; if (truthy(f)) for (let j = c; j <= q; j++) s(T, o + j, g(T, o + j) - f * g(T, e + j)); }
        }
        for (let k = q - 1; k >= 0; k--) { const o = k * w; let t = g(T, o + q); for (let j = k + 1; j < q; j++) t -= g(T, o + j) * g(R, j); let dv = g(T, o + k); if (!truthy(dv)) dv = 1e-300; s(R, k, t / dv); }
      }
      memory.copy(Z, NEW, <usize>n << 3);
      for (let i = 0; i < q; i++) { const f = g(R, i), h = GN + (<usize>(i * n) << 3); for (let k = 0; k < n; k++) s(Z, k, g(Z, k) - f * g(h, k)); }
      let t1: f64 = Infinity, kd = -1; for (let i = 0; i < q; i++) if (g(R, i) > 1e-11) { const t = g(AU, i) / g(R, i); if (t < t1) { t1 = t; kd = i; } }
      const zn = along(wi, Z), full = zn > 1e-10 * nn, t2: f64 = full ? (g(RHS, wi) - along(wi, D)) / zn : Infinity;
      if (!full && t1 == Infinity) return 0; // rows contradict each other
      const t = Math.min(t1, t2);
      if (full) for (let k = 0; k < n; k++) s(D, k, g(D, k) + t * g(Z, k));
      for (let i = 0; i < q; i++) s(AU, i, g(AU, i) - t * g(R, i)); up += t;
      if (t == t2) {
        for (let k = 0; k < q; k++) s(GRAM, k * cap + q, g(TO, k));
        si(AI, q, wi); s(AU, q, up); memory.copy(GN + (<usize>(q * n) << 3), NEW, <usize>n << 3); q++;
        for (let j = 0; j < q; j++) s(GRAM, (q - 1) * cap + j, along(wi, GN + (<usize>(j * n) << 3)));
        store<u8>(ON + wi, 1); added = true;
      } else {
        if (kd < 0) return 0; // (not a number somewhere: the JavaScript stopped with an error here)
        store<u8>(ON + gi(AI, kd), 0); const left = q - kd - 1;
        memory.copy(AI + (<usize>kd << 2), AI + (<usize>(kd + 1) << 2), <usize>left << 2); memory.copy(AU + (<usize>kd << 3), AU + (<usize>(kd + 1) << 3), <usize>left << 3); memory.copy(TO + (<usize>kd << 3), TO + (<usize>(kd + 1) << 3), <usize>left << 3);
        memory.copy(GN + (<usize>(kd * n) << 3), GN + (<usize>((kd + 1) * n) << 3), <usize>(left * n) << 3);
        for (let i = kd; i < q - 1; i++) memory.copy(GRAM + (<usize>(i * cap) << 3), GRAM + (<usize>((i + 1) * cap) << 3), <usize>q << 3);
        q--; for (let i = 0; i < q; i++) memory.copy(GRAM + (<usize>(i * cap + kd) << 3), GRAM + (<usize>(i * cap + kd + 1) << 3), <usize>(q - kd) << 3);
      }
    }
    if (!added) return 0;
  }
  return 0;
}
