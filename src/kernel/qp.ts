// The quadratic problem of a path (path.ts): min ½xᵀBx + g·x with row·x ≥ b, one limit at a time (Goldfarb & Idnani 1983, dense B, sparse rows). The rows that were active in a similar problem go
// first (FIRST): the answer is the same, the way shorter. It runs in an instance of its own, so its memory can grow without touching that of the poses. The first nv unknowns belong together (control points), every
// later one is on its own; only used to skip work.
// Same operations in the same order with or without 128-bit vectors: same bits.
import { g, s, alloc, release, heapTop, hypot2 } from "./mem";

// the three inner loops; places are pointers, len is even
@inline function comb(z: usize, j: usize, len: i32, step: usize, a: f64, b: f64, c: f64, d: f64): void {
  const k = j + step, l = k + step, m = l + step, end = <usize>len << 3;
  if (ASC_FEATURE_SIMD) { const va = f64x2.splat(a), vb = f64x2.splat(b), vc = f64x2.splat(c), vd = f64x2.splat(d);
    for (let o: usize = 0; o < end; o += 16) v128.store(z + o, f64x2.add(f64x2.add(f64x2.add(f64x2.add(v128.load(z + o), f64x2.mul(va, v128.load(j + o))), f64x2.mul(vb, v128.load(k + o))), f64x2.mul(vc, v128.load(l + o))), f64x2.mul(vd, v128.load(m + o))));
  } else for (let o: usize = 0; o < end; o += 8) store<f64>(z + o, load<f64>(z + o) + a * load<f64>(j + o) + b * load<f64>(k + o) + c * load<f64>(l + o) + d * load<f64>(m + o));
}
@inline function take(to: usize, from: usize, len: i32, f: f64): void {
  const end = <usize>len << 3;
  if (ASC_FEATURE_SIMD) { const v = f64x2.splat(f); for (let o: usize = 0; o < end; o += 16) v128.store(to + o, f64x2.sub(v128.load(to + o), f64x2.mul(v, v128.load(from + o)))); }
  else for (let o: usize = 0; o < end; o += 8) store<f64>(to + o, load<f64>(to + o) - f * load<f64>(from + o));
}
@inline function turn(p: usize, q: usize, len: i32, c: f64, sn: f64): void {
  const end = <usize>len << 3;
  if (ASC_FEATURE_SIMD) { const vc = f64x2.splat(c), vs = f64x2.splat(sn); for (let o: usize = 0; o < end; o += 16) { const e = v128.load(p + o), y = v128.load(q + o); v128.store(p + o, f64x2.add(f64x2.mul(vc, e), f64x2.mul(vs, y))); v128.store(q + o, f64x2.sub(f64x2.mul(vc, y), f64x2.mul(vs, e))); } }
  else for (let o: usize = 0; o < end; o += 8) { const e = load<f64>(p + o), y = load<f64>(q + o); store<f64>(p + o, c * e + sn * y); store<f64>(q + o, c * y - sn * e); }
}
@inline function gi(p: usize, i: i32): i32 { return load<i32>(p + (<usize>i << 2)); }
@inline function si(p: usize, i: i32, x: i32): void { store<i32>(p + (<usize>i << 2), x); }
@inline function truthy(x: f64): bool { return x != 0 && x == x; }

let mark: usize = 0;
let n: i32, m: i32, nv: i32, count: i32, way: f64;
export let wide: i32 = 0;
export let B: usize = 0, G: usize = 0, RHS: usize = 0, FIRST: usize = 0, FROM: usize = 0, ID: usize = 0, VA: usize = 0, X: usize = 0, U: usize = 0, J: usize = 0;
let Z: usize, R: usize, D: usize, SIZE: usize, ON: usize, AK: usize, AU: usize, LO: usize;
let SEEN: usize, FAR: usize, LONE: usize, LA: usize, CA: usize, ROOM: usize, X0: usize, W: usize, UU: usize, PULL: usize;
let PLACES: usize = 0;
export function bottom(): usize { if (!PLACES) { PLACES = alloc(48); mark = heapTop(); } return PLACES + 48; } // where the memory of others may begin (path.ts) …
export function forget(): void { PLACES = 0; }
export function setMark(p: usize): void { mark = p; } // … and where it ends

// room for n unknowns, m rows with nz numbers together → the places to fill: B (n×n), g, from (m + 1, whole numbers), id (nz, whole numbers), a (nz), b (m), first (m bytes), x, u
export function room(nn: i32, mm: i32, nz: i32, nvv: i32): usize {
  bottom(); release(mark); n = nn; m = mm; nv = nvv; wide = n + n % 2;
  B = alloc(8 * n * n); G = alloc(8 * n); FROM = alloc(4 * (m + 1)); ID = alloc(4 * nz); VA = alloc(8 * nz); RHS = alloc(8 * m); FIRST = alloc(m); X = alloc(8 * n); U = alloc(8 * m);
  J = alloc(8 * (n + 1) * wide); Z = J + 8 * n * wide; R = alloc(8 * n * n); D = alloc(8 * n); SIZE = alloc(8 * m); ON = alloc(m); AK = alloc(4 * (n + 1)); AU = alloc(8 * (n + 1)); LO = alloc(4 * n);
  SEEN = alloc(8 * m); FAR = alloc(8 * (n - nv + 1)); LONE = alloc(4 * m); LA = alloc(8 * m); CA = alloc(8 * m); ROOM = alloc(8 * m); X0 = alloc(8 * n); W = alloc(8 * n); UU = alloc(8 * n); PULL = alloc(4 * n);
  si(PLACES, 0, <i32>B);  si(PLACES, 1, <i32>G);  si(PLACES, 2, <i32>FROM);  si(PLACES, 3, <i32>ID);  si(PLACES, 4, <i32>VA);  si(PLACES, 5, <i32>RHS);  si(PLACES, 6, <i32>FIRST);  si(PLACES, 7, <i32>X);  si(PLACES, 8, <i32>U);
  return PLACES;
}

let dd: f64, zn: f64;
function project(f0: i32, f1: i32, q: i32): void {
  let sd: f64 = 0, sz: f64 = 0;
  for (let c = 0; c < n; c++) { const o = J + (<usize>(c * wide) << 3); let t: f64 = 0; for (let j = f0; j < f1; j++) t += g(o, gi(ID, j)) * g(VA, j); s(D, c, t); sd += t * t; if (c >= q) sz += t * t; }
  memory.fill(Z, 0, <usize>wide << 3); let c = q; const step = <usize>wide << 3;
  for (; c + 3 < n; c += 4) comb(Z, J + <usize>c * step, wide, step, g(D, c), g(D, c + 1), g(D, c + 2), g(D, c + 3));
  for (; c < n; c++) if (truthy(g(D, c))) take(Z, J + <usize>c * step, wide, -g(D, c));
  dd = sd; zn = sz;
}
function add(k: i32, u: f64, q: i32, z2: f64): void { // one reflection turns d[q …] into (∓l, 0, …); the free columns of J go along (J·w = z ± l · column q is known already)
  const l = Math.sqrt(z2), dq = g(D, q), sg: f64 = dq >= 0 ? 1 : -1, w0 = dq + sg * l, beta = 1 / (l * (l + Math.abs(dq))), step = <usize>wide << 3, oq = J + <usize>q * step;
  for (let i = 0; i < n; i++) s(Z, i, g(Z, i) + sg * l * g(oq, i));
  for (let c = q; c < n; c++) { const f = beta * (c == q ? w0 : g(D, c)); if (truthy(f)) take(J + <usize>c * step, Z, wide, f); }
  for (let i = 0; i < q; i++) s(R, i * n + q, g(D, i)); s(R, q * n + q, -sg * l); si(AK, count, k); s(AU, count, u); count++; store<u8>(ON + k, 1);
}
function remove(drop: i32): void {
  store<u8>(ON + gi(AK, drop), 0); for (let i = drop + 1; i < count; i++) { si(AK, i - 1, gi(AK, i)); s(AU, i - 1, g(AU, i)); } count--;
  const q = count; for (let i = 0; i <= q; i++) memory.copy(R + (<usize>(i * n + drop) << 3), R + (<usize>(i * n + drop + 1) << 3), <usize>(q - drop) << 3); // (every line one column shorter)
  for (let c = drop; c < q; c++) {
    const rc = c * n, rd = rc + n, a = g(R, rc + c), b = g(R, rd + c); let h = hypot2(a, b); if (!truthy(h)) h = 1e-300; const cs = a / h, sn = b / h, o = J + (<usize>(c * wide) << 3); turn(o, o + (<usize>wide << 3), wide, cs, sn);
    for (let k = c; k < q; k++) { const e = g(R, rc + k), y = g(R, rd + k); s(R, rc + k, cs * e + sn * y); s(R, rd + k, cs * y - sn * e); }
  }
}
function look(k: i32): f64 {
  let t = -g(RHS, k); for (let j = gi(FROM, k), e = gi(FROM, k + 1); j < e; j++) t += g(VA, j) * g(X, gi(ID, j));
  s(ROOM, k, t); s(SEEN, k, g(CA, k) * way + g(LA, k) * g(FAR, gi(LONE, k))); return t;
}

let rounds: i32 = 0;
// Everything that only depends on B and g: L⁻ᵀ in J, the lowest point without rows in X
export function factor(): void {
  const step = <usize>wide << 3;
  for (let i = 0; i < n; i++) { let c = 0; while (c < i && g(B, i * n + c) == 0) c++; si(LO, i, c); } // (left of its first number a line stays empty)
  for (let i = 0; i < n; i++) { const Li = i * n, li = gi(LO, i); for (let j = li; j <= i; j++) { const Lj = j * n; let t = g(B, Li + j); const lj = gi(LO, j); for (let k = li > lj ? li : lj; k < j; k++) t -= g(B, Li + k) * g(B, Lj + k); s(B, Li + j, i == j ? Math.sqrt(Math.max(t, 1e-12)) : t / g(B, Lj + j)); } }
  memory.fill(J, 0, <usize>(n + 1) * step); // column c of L⁻ᵀ at J[c·wide …], z after the last one
  for (let c = 0; c < n; c++) { // rows of L⁻¹ = columns of L⁻ᵀ
    const o = J + <usize>c * step, Lc = c * n; for (let k = gi(LO, c); k < c; k++) { const f = g(B, Lc + k); if (truthy(f)) take(o, J + <usize>k * step, k + 1 + (k + 1) % 2, f); }
    s(o, c, 1); const f = 1 / g(B, Lc + c); for (let i = 0; i <= c; i++) s(o, i, g(o, i) * f);
  }
  for (let c = 0; c < n; c++) { let t: f64 = 0; const o = J + <usize>c * step; for (let i = 0; i <= c; i++) t += g(o, i) * g(G, i); for (let i = 0; i <= c; i++) s(X, i, g(X, i) - t * g(o, i)); }
}
export function again(): void { memory.fill(U, 0, <usize>m << 3); memory.fill(ON, 0, m); memory.fill(FAR, 0, <usize>(n - nv + 1) << 3); memory.fill(R, 0, <usize>(n * n) << 3); } // (as after `room`, for a second run on the same J and X)
// → 1 answered · 0 no answer · −1 a row with two lone unknowns
export function run(hasFirst: i32): i32 {
  count = 0; way = 0; rounds = 0; const step = <usize>wide << 3;
  for (let k = 0; k < m; k++) { let t: f64 = 0; const f0 = gi(FROM, k), f1 = gi(FROM, k + 1); for (let j = f0; j < f1; j++) { const y = g(VA, j); t += y * y; } let l = Math.sqrt(t); if (!truthy(l)) l = 1; s(SIZE, k, l); s(RHS, k, g(RHS, k) / l); for (let j = f0; j < f1; j++) s(VA, j, g(VA, j) / l); } // (rows scaled to length 1)
  if (hasFirst) { // start with all of those rows held at once; let go of the ones that would have to pull, until all push. Then it is a valid place for the method below to go on from
    memory.copy(X0, X, <usize>n << 3);
    for (let k = 0; k < m && count < n; k++) if (load<u8>(FIRST + k)) { const q = count; project(gi(FROM, k), gi(FROM, k + 1), q); if (zn > 1e-10 * dd) { add(k, 0, q, zn); rounds++; } }
    for (;;) {
      const q = count;
      for (let i = 0; i < q; i++) { const k = gi(AK, i); let t = g(RHS, k); for (let j = gi(FROM, k), e = gi(FROM, k + 1); j < e; j++) t -= g(VA, j) * g(X0, gi(ID, j)); for (let j = 0; j < i; j++) t -= g(R, j * n + i) * g(W, j); s(W, i, t / g(R, i * n + i)); }
      for (let i = q - 1; i >= 0; i--) { let t = g(W, i); for (let k = i + 1; k < q; k++) t -= g(R, i * n + k) * g(UU, k); s(UU, i, t / g(R, i * n + i)); }
      let pulls = 0; for (let i = 0; i < q; i++) if (g(UU, i) < 0) si(PULL, pulls++, i);
      if (!pulls) { memory.copy(X, X0, <usize>n << 3); for (let i = 0; i < q; i++) { s(AU, i, g(UU, i)); const o = J + <usize>i * step, wi = g(W, i); for (let j = 0; j < n; j++) s(X, j, g(X, j) + wi * g(o, j)); } break; }
      for (let i = pulls - 1; i >= 0; i--) { remove(gi(PULL, i)); rounds++; }
    }
  }
  // The room of a row changes by at most (its length) × (the way x has gone) since it was last looked at, the control points together and a lone unknown by itself: most rows need no look. Looking first at the
  // one that was worst makes that most of all. The choice stays the same: the row that is broken most, the first of equals
  for (let k = 0; k < m; k++) { let t: f64 = 0; let alone = 0; si(LONE, k, n - nv); for (let j = gi(FROM, k), e = gi(FROM, k + 1); j < e; j++) { const i = gi(ID, j); if (i < nv) t += g(VA, j) * g(VA, j); else { alone++; si(LONE, k, i - nv); s(LA, k, Math.abs(g(VA, j)) * 1.000001); } } if (alone > 1) return -1; s(CA, k, Math.sqrt(t) * 1.000001); look(k); }
  for (; rounds < 5000; rounds++) {
    let ws: f64 = -1e-9, low: f64 = Infinity; let wi = -1, k0 = -1;
    for (let k = 0; k < m; k++) if (!load<u8>(ON + k) && g(ROOM, k) < low) { low = g(ROOM, k); k0 = k; }
    if (k0 >= 0) { const t = look(k0); if (t < ws) { ws = t; wi = k0; } }
    for (let k = 0; k < m; k++) if (!load<u8>(ON + k) && k != k0 && g(ROOM, k) + g(SEEN, k) - g(CA, k) * way - g(LA, k) * g(FAR, gi(LONE, k)) < ws + 1e-12) { const t = look(k); if (t < ws || (t == ws && k < wi)) { ws = t; wi = k; } }
    if (wi < 0) { for (let i = 0; i < count; i++) { const k = gi(AK, i); s(U, k, g(AU, i) / g(SIZE, k)); } si(PLACES, 9, count); si(PLACES, 10, rounds); return 1; }
    const f0 = gi(FROM, wi), f1 = gi(FROM, wi + 1); let up: f64 = 0;
    for (;;) {
      const q = count; project(f0, f1, q);
      for (let i = q - 1; i >= 0; i--) { const o = i * n; let t = g(D, i); for (let k = i + 1; k < q; k++) t -= g(R, o + k) * g(W, k); s(W, i, t / g(R, o + i)); } // W = v
      let t1: f64 = Infinity; let drop = -1; for (let i = 0; i < q; i++) if (g(W, i) > 1e-12) { const t = g(AU, i) / g(W, i); if (t < t1) { t1 = t; drop = i; } }
      const full = zn > 1e-12 * dd; let t0 = -g(RHS, wi); for (let j = f0; j < f1; j++) t0 += g(VA, j) * g(X, gi(ID, j));
      const t2: f64 = full ? -t0 / zn : Infinity; if (t1 == Infinity && !full) return 0;
      const t = Math.min(t1, t2);
      if (full) { let sum: f64 = 0; for (let i = 0; i < nv; i++) { const y = t * g(Z, i); sum += y * y; s(X, i, g(X, i) + y); } way += Math.sqrt(sum); for (let i = nv; i < n; i++) { const y = t * g(Z, i); s(X, i, g(X, i) + y); s(FAR, i - nv, g(FAR, i - nv) + Math.abs(y)); } }
      for (let i = 0; i < q; i++) s(AU, i, g(AU, i) - t * g(W, i)); up += t;
      if (t == t2) { add(wi, up, q, zn); break; }
      remove(drop);
    }
  }
  return 0;
}
export function qpRounds(): i32 { return rounds; }
export function qpActive(): i32 { return count; }
