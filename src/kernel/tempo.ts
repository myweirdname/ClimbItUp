// The tempo of a finished path (src/pathTempo.js has the explanation): the inner rounds, Gauss-Newton on the times at which the path is passed.
// The same sums in the same order as the JavaScript it replaces, so the same answer to the last bit. It takes turns with the other solvers in one memory (src/workKernel.js).
import { g, s, alloc, release, heapTop } from "./mem";

@inline function gi(p: usize, i: i32): i32 { return load<i32>(p + (<usize>i << 2)); }
@inline function si(p: usize, i: i32, x: i32): void { store<i32>(p + (<usize>i << 2), x); }

const WALL: f64 = 300; // price of going faster than a cap (per square of the excess share) and of going back [numerical]
const BAND = 4, WB = 5;
@unmanaged class Room { J: f64; n: usize; v: usize; w: usize; c: usize; over: usize; under: usize; u0: usize; ua: usize; ub: usize; ud: usize; } // what a try needs, per knot

let PLACES: usize = 0, mark: usize = 0, F = 0, M = 0, N = 0, K = 0, room = false, END: f64 = 0, PRICE: f64 = 0, TAU: f64 = 0;
let U0: usize, UA: usize, UB: usize, T: usize, PHASE: usize, SIZE: usize, CAP: usize, X0: usize, Y: usize; // the poses: M numbers each, time, phase, how many numbers, highest speed · X0 the times that are improved, Y the next try
let now: Room = changetype<Room>(0), next: Room = changetype<Room>(0), A: usize, L: usize, b: usize, x: usize, du: usize, ds: usize, P: usize, Q: usize, ks: usize, js: usize;

export function forget(): void { PLACES = 0; }
function makeRoom(): Room {
  const r = changetype<Room>(alloc(offsetof<Room>())); r.n = alloc(4 * K); r.v = alloc(8 * K); r.w = alloc(8 * K); r.c = alloc(8 * K); r.over = alloc(8 * K); r.under = alloc(8 * K);
  r.u0 = alloc(8 * K * M); r.ua = alloc(8 * K * M); r.ub = alloc(8 * K * M); r.ud = alloc(8 * K * M); return r;
}
// room for f poses of m numbers and n steps → the places to fill: u0, ua, ub (f×m), time, phase, count (whole numbers), cap; the times s
export function tempoRoom(f: i32, m: i32, n: i32, sameSize: i32, end: f64, price: f64, tau: f64): usize {
  if (!PLACES) { PLACES = alloc(32); mark = heapTop(); } release(mark); F = f; M = m; N = n; K = n + 1; room = sameSize != 0; END = end; PRICE = price; TAU = tau;
  U0 = alloc(8 * f * m); UA = alloc(8 * f * m); UB = alloc(8 * f * m); T = alloc(8 * f); PHASE = alloc(4 * f); SIZE = alloc(4 * f); CAP = alloc(8 * f); X0 = alloc(8 * K); Y = alloc(8 * K);
  now = makeRoom(); next = makeRoom(); A = alloc(8 * K * WB); L = alloc(8 * K * WB); b = alloc(8 * K); x = alloc(8 * K); du = alloc(8 * K * M * 3); ds = alloc(8 * K * M); P = alloc(8 * M); Q = alloc(8 * M); ks = alloc(4 * 6); js = alloc(8 * 6);
  si(PLACES, 0, <i32>U0); si(PLACES, 1, <i32>UA); si(PLACES, 2, <i32>UB); si(PLACES, 3, <i32>T); si(PLACES, 4, <i32>PHASE); si(PLACES, 5, <i32>SIZE); si(PLACES, 6, <i32>CAP); si(PLACES, 7, <i32>X0); return PLACES;
}

let fa = 0, fb = 0, fk: f64 = 0; // the two poses around a place on the path, and how far between them
function find(at: f64): void {
  let a = 0, z = F - 1; while (z - a > 1) { const m = (a + z) >> 1; if (g(T, m) <= at) a = m; else z = m; }
  fk = 0; if (g(T, z) - g(T, a) < 1e-9) { fa = fb = a; return; }
  if (gi(PHASE, a) == gi(PHASE, z) && (!room || gi(SIZE, a) == gi(SIZE, z))) { fa = a; fb = z; fk = Math.max(0, Math.min(1, (at - g(T, a)) / (g(T, z) - g(T, a)))); } else fa = fb = z;
}
@inline function mix(t: usize, out: usize): i32 { // the numbers at that place
  const n = gi(SIZE, fa), a = t + (<usize>(fa * M) << 3), z = t + (<usize>(fb * M) << 3), k = fk;
  if (fa == fb) for (let m = 0; m < n; m++) s(out, m, g(a, m)); else for (let m = 0; m < n; m++) { const y = g(a, m); s(out, m, y + (g(z, m) - y) * k); } return n;
}
function value(S: usize, h: f64, R: Room): void { // cost and, per knot, what the linear steps need (in R)
  let J = PRICE * <f64>N * h; const row = <usize>M << 3;
  for (let i = 0; i <= N; i++) {
    const s0 = i ? g(S, i - 1) : g(S, 0), s1 = i < N ? g(S, i + 1) : g(S, N), si0 = g(S, i), v = (s1 - s0) / (2 * h), a = (s1 - 2 * si0 + s0) / (h * h), o = <usize>i * row, u0 = R.u0 + o, ua = R.ua + o, ub = R.ub + o, ud = R.ud + o, up = ud - row;
    find(si0); const n = mix(U0, u0), c = Math.min(g(CAP, fa), g(CAP, fb)), w = (i && i < N ? 1.0 : 0.5) * h; mix(UA, ua); mix(UB, ub); for (let m = 0; m < n; m++) s(ud, m, g(ua, m) * a + g(ub, m) * v * v);
    let e: f64 = 0, r: f64 = 0; const like = !i || gi(R.n, i - 1) == n;
    if (!like) for (let m = 0; m < n; m++) { const q = g(u0, m) + g(ud, m); e += q * q; }
    else if (!i) for (let m = 0; m < n; m++) { const y = g(ud, m), q = g(u0, m) + y; e += q * q; r += y * y; }
    else for (let m = 0; m < n; m++) { const y = g(ud, m), q = g(u0, m) + y, d = y - g(up, m); e += q * q; r += d * d; }
    if (i == N) for (let m = 0; m < n; m++) { const y = g(ud, m); r += y * y; }
    const over = Math.max(0, v / c - 1), under = Math.max(0, -v); J += w * e + TAU * TAU / h * r + w * WALL * (over * over + under * under); si(R.n, i, n); s(R.v, i, v); s(R.w, i, w); s(R.c, i, c); s(R.over, i, over); s(R.under, i, under);
  }
  R.J = J;
}
@inline function put(n: i32, res: f64, w: f64): void { // (A, L: element (i, j) at [i · WB + i − j], the lower half only)
  for (let p = 0; p < n; p++) { const r = gi(ks, p), f = w * g(js, p); s(b, r, g(b, r) - f * res); const o = A + (<usize>(r * WB + r) << 3); for (let q = 0; q < n; q++) { const c = gi(ks, q); if (c <= r) { const z = o - (<usize>c << 3); store<f64>(z, load<f64>(z) + f * g(js, q)); } } }
}
// The same as the calls of `put` for a knot in the middle, where the four knots that take part all differ: every place of A and b gets the same numbers in the same order, kept at hand instead of written back each time.
function middle(i: i32, n: i32, w: f64, r: f64, u0: usize, ud: usize, up: usize, D: usize, C: usize, E: usize): void {
  const oa = A + (<usize>((i - 2) * WB) << 3), ob = oa + 8 * WB, oc = ob + 8 * WB, od = oc + 8 * WB; // rows i − 2, i − 1, i, i + 1
  let aa = g(oa, 0), bb = g(ob, 0), ba = g(ob, 1), cc = g(oc, 0), cb = g(oc, 1), ca = g(oc, 2), dd = g(od, 0), dc = g(od, 1), db = g(od, 2), da = g(od, 3), ra = g(b, i - 2), rb = g(b, i - 1), rc = g(b, i), rd = g(b, i + 1);
  for (let m = 0; m < n; m++) {
    const d = D + (<usize>(3 * m) << 3), e = C + (<usize>(3 * m) << 3), y = g(ud, m), p0 = g(d, 0), p1 = g(d, 1), p2 = g(d, 2), t = p1 + g(E, m), res = g(u0, m) + y;
    let f0 = w * p0, f1 = w * t, f2 = w * p2; rb -= f0 * res; bb += f0 * p0; rc -= f1 * res; cb += f1 * p0; cc += f1 * t; rd -= f2 * res; db += f2 * p0; dc += f2 * t; dd += f2 * p2;
    const p3 = -g(e, 0), p4 = -g(e, 1), p5 = -g(e, 2), z = y - g(up, m), f3 = r * p3, f4 = r * p4, f5 = r * p5; f0 = r * p0; f1 = r * p1; f2 = r * p2;
    rb -= f0 * z; bb += f0 * p0; ba += f0 * p3; bb += f0 * p4; rc -= f1 * z; cb += f1 * p0; cc += f1 * p1; ca += f1 * p3; cb += f1 * p4; cc += f1 * p5; rd -= f2 * z; db += f2 * p0; dc += f2 * p1; dd += f2 * p2; da += f2 * p3; db += f2 * p4; dc += f2 * p5;
    ra -= f3 * z; aa += f3 * p3; rb -= f4 * z; bb += f4 * p0; ba += f4 * p3; bb += f4 * p4; rc -= f5 * z; cb += f5 * p0; cc += f5 * p1; ca += f5 * p3; cb += f5 * p4; cc += f5 * p5;
  }
  s(oa, 0, aa); s(ob, 0, bb); s(ob, 1, ba); s(oc, 0, cc); s(oc, 1, cb); s(oc, 2, ca); s(od, 0, dd); s(od, 1, dc); s(od, 2, db); s(od, 3, da); s(b, i - 2, ra); s(b, i - 1, rb); s(b, i, rc); s(b, i + 1, rd);
}
function solve(mu: f64): void { // (A with a heavier diagonal, without the two ends that stay) · x = b
  const n = N - 1;
  for (let i = 0; i < n; i++) { const o = (i + 1) * WB; for (let j = i > BAND ? i - BAND : 0; j <= i; j++) { let t = g(A, o + i - j); if (i == j) t = t * (1 + mu) + 1e-9; for (let k = i > BAND ? i - BAND : 0; k < j; k++) t -= g(L, i * WB + i - k) * g(L, j * WB + j - k); s(L, i * WB + i - j, i == j ? Math.sqrt(Math.max(t, 1e-14)) : t / g(L, j * WB)); } }
  for (let i = 0; i < n; i++) { let t = g(b, i + 1); for (let k = i > BAND ? i - BAND : 0; k < i; k++) t -= g(L, i * WB + i - k) * g(x, k); s(x, i, t / g(L, i * WB)); }
  for (let i = n - 1; i >= 0; i--) { let t = g(x, i); for (let k = i + 1, e = i + BAND < n - 1 ? i + BAND : n - 1; k <= e; k++) t -= g(L, k * WB + k - i) * g(x, k); s(x, i, t / g(L, i * WB)); }
}
@inline function near(i: i32, j: i32): i32 { const k = i - 1 + j; return k < 0 ? 0 : k > N ? N : k; }

// Gauss-Newton with a line search, `rounds` at most, on the times in the list s → the cost
export function tempoImprove(h: f64, rounds: i32): f64 {
  value(X0, h, now); let mu: f64 = 1e-6; const e1 = (END / <f64>N) * 1e-3, d0 = -1 / (2 * h), d2 = 1 / (2 * h), a0 = 1 / h / h, a1 = -2 / h / h, row = <usize>M << 3;
  for (let it = 0; it < rounds; it++) {
    memory.fill(A, 0, 8 * K * WB); memory.fill(b, 0, 8 * K);
    for (let i = 0; i <= N; i++) { // d(ud)/ds of the knots i−1, i, i+1; d(u)/ds
      const at = g(X0, i), n = gi(now.n, i), v = g(now.v, i), o = <usize>i * row, hi = Math.min(END, at + e1), lo = Math.max(0, at - e1), l = hi - lo, ua = now.ua + o, ub = now.ub + o, D = du + 3 * o, E = ds + o; find(hi); const n1 = mix(U0, P); find(lo); const like = mix(U0, Q) == n1 && n1 == n;
      for (let m = 0; m < n; m++) { const y = g(ua, m), z = 2 * g(ub, m) * v, q = 3 * m; s(D, q, y * a0 + z * d0); s(D, q + 1, y * a1 + z * 0); s(D, q + 2, y * a0 + z * d2); s(E, m, like ? (g(P, m) - g(Q, m)) / l : 0); }
    }
    for (let i = 0; i <= N; i++) {
      const n = gi(now.n, i), o = <usize>i * row, w = g(now.w, i), r = TAU * TAU / h, like = i && gi(now.n, i - 1) == n, u0 = now.u0 + o, ud = now.ud + o, up = ud - row, D = du + 3 * o, C = D - 3 * row, E = ds + o; for (let j = 0; j < 3; j++) { si(ks, j, near(i, j)); si(ks, j + 3, near(i - 1, j)); }
      if (i > 1 && i < N && like) middle(i, n, w, r, u0, ud, up, D, C, E); else for (let m = 0; m < n; m++) {
        const q = 3 * m, y = g(ud, m), mid = g(D, q + 1); s(js, 0, g(D, q)); s(js, 1, mid + g(E, m)); s(js, 2, g(D, q + 2)); put(3, g(u0, m) + y, w); s(js, 1, mid);
        if (!i) put(3, y, r); else if (like) { s(js, 3, -g(C, q)); s(js, 4, -g(C, q + 1)); s(js, 5, -g(C, q + 2)); put(6, y - g(up, m), r); } if (i == N) put(3, y, r);
      }
      const over = g(now.over, i), under = g(now.under, i), c = g(now.c, i);
      if (over != 0 && over == over) { s(js, 0, d0 / c); s(js, 1, 0.0 / c); s(js, 2, d2 / c); put(3, over, w * WALL); } if (under != 0 && under == under) { s(js, 0, -d0); s(js, 1, -0.0); s(js, 2, -d2); put(3, under, w * WALL); }
    }
    let ok = false;
    for (let t = 0; t < 8 && !ok; t++) {
      solve(mu); memory.copy(Y, X0, 8 * K); for (let i = 1; i < N; i++) s(Y, i, Math.max(0, Math.min(END, g(X0, i) + g(x, i - 1)))); value(Y, h, next);
      if (next.J < now.J) { const gain = now.J - next.J, old = now, z = X0; X0 = Y; Y = z; now = next; next = old; mu = Math.max(1e-9, mu / 5); ok = true; if (gain < 1e-6 * now.J) return done(); } else mu = Math.max(1e-6, mu * 10);
    }
    if (!ok) break;
  }
  return done();
}
function done(): f64 { si(PLACES, 7, <i32>X0); return now.J; } // (the two lists of times change places)
