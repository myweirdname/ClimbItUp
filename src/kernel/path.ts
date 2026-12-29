// The quadratic model of a whole path (pathSQP.js has the explanation; pathModel.js lays the poses in this memory), and its answer with qp.ts. It lives in the same instance of the kernel as qp.ts: the model
// goes straight from one to the other. Same operations in the same order as the JavaScript it replaces: same bits.
import { g, s, alloc, release, heapTop, hypot3, sin, cos, acos } from "./mem";
import { bottom, setMark, room as qpRoom, factor, run, again, B as QB, G as QG, RHS as QRHS, FIRST as QFIRST, FROM as QFROM, ID as QID, VA as QVA, X as QX, U as QU, J as QJ, wide } from "./qp";

const DEG: f64 = 3.141592653589793 / 180;
const WAYS = 4; // most control points a pose depends on (three, for a quadratic curve)
const WI = 16; // whole numbers of a pose: 0 has slopes · 1 the second pose of a phase border · 2 number of ways · 3 numbers in u · 4 limits · 5 the slopes of w have a depth · 6 the balance decides the depth · 7 breaks a limit: which (−1 no) · 8 … places of its control points
export const PLACES = memory.data(4 * 40);
@inline function pl(i: i32, x: usize): void { store<i32>(PLACES + (<usize>i << 2), <i32>x); }
@inline function gi(p: usize, i: i32): i32 { return load<i32>(p + (<usize>i << 2)); }
@inline function si(p: usize, i: i32, x: i32): void { store<i32>(p + (<usize>i << 2), x); }

@inline function truthy(x: f64): bool { return x != 0 && x == x; }
@inline function spot(y: i32): i32 { return <i32>((<u32>y * 0x9E3779B1) >> 20); } // place in the list of names

let N: i32, CN: i32, CP: i32, CU: i32, CL: i32, WX: i32;
let I: usize, XS: usize, GR: usize, WW: usize, FL: usize, UM: usize, UU: usize, UK: usize, LA: usize, LX: usize, LK: usize, LON: usize; // per pose: whole numbers · loose numbers · slope of the cost · of the place of the hip bone (×3) · of the bending (4×) · of u · UᵀU, is it known · limits: slopes, value, name, is there a new value
let SC: usize, RT: usize, FIXED: usize, FRAME: usize, HADK: usize, KEYS: usize; // per number: typical step, speed limit (0 = none), stays as it is · axes of the wall · names of the rows that were active
let BO: usize, G0: usize, FROM: usize, ID: usize, VA: usize, RHS: usize, KEY: usize, OF: usize; // the problem as it was asked (the solver works in its own copy)
let X1: usize, ON1: usize, SAVE: usize, X0: usize, XT: usize;
let DW: usize, OWN: usize, NZ: usize, ALONG: usize, O: usize, T: usize, HV: usize, DF: usize, PJ: usize, SLOT: usize, HASH: usize;
let n: i32, m: i32, nz: i32, nv: i32;
let pred: f64 = 0;
const HN = 4096;

// room for cp poses of nn numbers, cu numbers in u, cl limits a pose, cv numbers of all control points together → the places to fill
export function pathRoom(nn: i32, cp: i32, cu: i32, cl: i32, cv: i32): usize {
  release(bottom()); CN = nn; CP = cp; CU = cu; CL = cl; WX = WAT + nn;
  const P = <usize>cp, NN = <usize>nn, top = cv + 2 * cp, steps = <usize>(2 * nn + 12), Z = <usize>(2 * WAYS * nn), rows = P * steps + P * cl + 2 * cv + cp, all = P * (steps * (2 * WAYS + 1) + 10 * (Z + 1)) + P * cl * <usize>(WAYS * nn + 1) + 2 * cv + cp;
  I = alloc(4 * WI * P); XS = alloc(8 * WX * P); GR = alloc(8 * NN * P); WW = alloc(24 * NN * P); FL = alloc(32 * NN * P); UM = alloc(8 * NN * cu * P); UU = alloc(8 * NN * NN * P); UK = alloc(4 * P); LA = alloc(8 * NN * cl * P); LX = alloc(8 * <usize>cl * P); LK = alloc(4 * <usize>cl * P); LON = alloc(4 * <usize>cl * P);
  SC = alloc(8 * NN); RT = alloc(8 * NN); FIXED = alloc(4 * NN); FRAME = alloc(72); HADK = alloc(4 * top); KEYS = alloc(4 * top);
  BO = alloc(8 * top * top); G0 = alloc(8 * top); FROM = alloc(4 * (rows + 1)); ID = alloc(4 * all); VA = alloc(8 * all); RHS = alloc(8 * rows); KEY = alloc(4 * rows); OF = alloc(4 * rows); X1 = alloc(8 * top); ON1 = alloc(rows); XT = alloc(8 * top);
  DW = alloc(24 * Z); OWN = alloc(8 * Z); NZ = alloc(4 * Z); ALONG = alloc(8 * Z); O = alloc(8 * Z); T = alloc(8 * Z); HV = alloc(8 * NN * NN); DF = alloc(8 * NN); PJ = alloc(8 * NN); SLOT = alloc(4 * top); HASH = alloc(4 * HN);
  setMark(heapTop());
  pl(0, I); pl(1, XS); pl(2, GR); pl(3, WW); pl(4, FL); pl(5, UM); pl(6, UK); pl(7, LA); pl(8, LX); pl(9, LK); pl(10, LON); pl(11, SC); pl(12, RT); pl(13, FIXED); pl(14, FRAME); pl(15, HADK); pl(16, KEYS); pl(17, X1);
  return PLACES;
}

// loose numbers of a pose: 0–3 weights of its control points · 4 least time (part of a reach) · 5 time of the step to it · 6 cost · 7–10 bending of the limbs (°) · 11–19 axes of the pelvis · 20 … its numbers
const AIR = 4, TIME = 5, COST = 6, FLEX = 7, PELVIS = 11, WAT = 20;
@inline function xs(i: i32): usize { return XS + <usize>(i * WX) * 8; }
@inline function iw(i: i32): usize { return I + <usize>(i * WI) * 4; }
@inline function row(b: f64, key: i32, src: i32): void { s(RHS, m, b); si(KEY, m, key); si(OF, m, src); m++; si(FROM, m, nz); }
@inline function put(id: i32, a: f64): void { si(ID, nz, id); s(VA, nz, a); nz++; }

function products(i: i32): void { // UᵀU (lower half); two sums at a time, every sum adds in the same order
  const U = UM + <usize>(i * CN * CU) * 8, out = UU + <usize>(i * CN * CN) * 8, K = gi(iw(i), 3);
  for (let a = 0; a < N; a++) { const Ua = U + <usize>(a * CU) * 8; for (let b = 0; b <= a; b++) {
    const V = U + <usize>(b * CU) * 8;
    if (ASC_FEATURE_SIMD) { if (b + 1 <= a) { const W = V + <usize>CU * 8; let x = f64x2.splat(0); for (let k: usize = 0, e = <usize>K * 8; k < e; k += 8) x = f64x2.add(x, f64x2.mul(v128.load64_splat(Ua + k), v128.load64_lane(W + k, v128.load64_zero(V + k), 1))); v128.store(out + <usize>(a * N + b) * 8, x); b++; continue; } }
    { let x: f64 = 0; for (let k = 0; k < K; k++) x += g(Ua, k) * g(V, k); s(out, a * N + b, x); } } }
  si(UK, i, 1);
}
@inline function plus(to: usize, len: i32, f: f64, from: usize): void { // to += f · from
  let o: usize = 0; const end = <usize>len * 8; if (ASC_FEATURE_SIMD) { const v = f64x2.splat(f); for (; o + 8 < end; o += 16) v128.store(to + o, f64x2.add(v128.load(to + o), f64x2.mul(v, v128.load(from + o)))); }
  for (; o < end; o += 8) store<f64>(to + o, load<f64>(to + o) + f * load<f64>(from + o));
}

// ---- the turn of the pelvis between two poses (stancePose.js rotate, pathSQP.js) ----
const AX = memory.data(72);
function rotate(v: usize, kx: f64, ky: f64, kz: f64, c: f64, sn: f64): void {
  const x = g(v, 0), y = g(v, 1), z = g(v, 2), d = (kx * x + ky * y + kz * z) * (1 - c);
  s(v, 0, x * c + (ky * z - kz * y) * sn + kx * d); s(v, 1, y * c + (kz * x - kx * z) * sn + ky * d); s(v, 2, z * c + (kx * y - ky * x) * sn + kz * d);
}
@inline function turnAll(k: usize, a: f64): void { const c = cos(a), sn = sin(a), x = g(k, 0), y = g(k, 1), z = g(k, 2); rotate(AX, x, y, z, c, sn); rotate(AX + 24, x, y, z, c, sn); rotate(AX + 48, x, y, z, c, sn); }
function pelvisOf(a3: f64, a4: f64, a5: f64): void { memory.copy(AX, FRAME, 72); turnAll(AX + 24, a3); turnAll(AX + 48, a4); turnAll(AX, a5); }
function turnBetween(A: usize, Q: usize): f64 { let tr: f64 = 0; for (let k = 0; k < 9; k += 3) tr += g(A, k) * g(Q, k) + g(A, k + 1) * g(Q, k + 1) + g(A, k + 2) * g(Q, k + 2); return acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) / DEG; }

let z: i32, t0: f64, box: f64, q: i32;
function pull(k: i32, a: usize, sg: f64): void { const p = iw(k), x = xs(k); for (let w = 0, e = gi(p, 2); w < e; w++) plus(O + <usize>gi(SLOT, gi(p, 8 + w)) * 8, N, sg * g(x, w), a); }
@inline function clearO(): void { memory.fill(O, 0, <usize>z * 8); }
function limit(value: f64, key: i32, f: f64): void { // t ≥ this speed limit, if it can matter within the box
  let reach: f64 = 0; for (let k = 0; k < z; k++) reach += Math.abs(g(O, k)); if (value + reach * Math.abs(f) * box < 0.3 * t0) return;
  for (let k = 0; k < z; k++) { const o = g(O, k); if (truthy(o)) put(gi(NZ, k), -f * o); } put(q, 1); row(value - t0, key, -1);
}

// poses: all of them; the first `count` are the path itself, the others only bring their limits. first: how many names of active rows are in HADK → 1 answered (X1) · 0 no answer · −1 a row with two lone unknowns
export function pathAsk(nn: i32, poses: i32, count: i32, nvv: i32, bad: i32, D0: f64, rho: f64, air: f64, rLimb: f64, rHip: f64, rTurn: f64, spread: f64, names: i32): i32 {
  N = nn; nv = nvv; box = D0; m = 0; nz = 0; let steps = 0; for (let i = 1; i < count; i++) if (!gi(iw(i), 1) && (gi(iw(i), 0) || gi(iw(i - 1), 0))) steps++;
  n = nv + steps + bad; const step = <usize>n * 8; memory.fill(BO, 0, step * n); memory.fill(G0, 0, step); si(FROM, 0, 0); for (let i = 0; i < nv; i++) { s(BO, i * n + i, 1e-4); si(SLOT, i, -1); } // (keeps it solvable where nothing depends on a number)
  const s0 = g(SC, 0) * g(SC, 0), s1 = g(SC, 1) * g(SC, 1), s2 = g(SC, 2) * g(SC, 2); q = nv - 1;
  for (let i = 1; i < count; i++) {
    const ei = iw(i), pi = iw(i - 1), hasS = gi(ei, 0), hasR = gi(pi, 0); if (gi(ei, 1) || !(hasS || hasR)) continue; q++;
    const e = xs(i), p = xs(i - 1), ew = e + WAT * 8, pw = p + WAT * 8; t0 = Math.max(g(e, TIME), 1e-4); const c0 = Math.max(g(e, COST), 1e-3); s(G0, q, g(G0, q) + c0); s(BO, q * n + q, g(BO, q * n + q) + c0 / t0);
    if (hasS) { // t₀ · (2 u·U + UᵀU) + t₀/c₀ · slope²
      if (!gi(UK, i)) products(i); const uu = UU + <usize>(i * CN * CN) * 8, gr = GR + <usize>(i * CN) * 8, ways = gi(ei, 2);
      for (let a = 0; a < N; a++) for (let b = 0; b <= a; b++) { const y = 2 * t0 * g(uu, a * N + b) + t0 / c0 * g(gr, a) * g(gr, b); s(HV, b * N + a, y); s(HV, a * N + b, y); }
      for (let w = 0; w < ways; w++) { const o = gi(ei, 8 + w), x = g(e, w); plus(G0 + <usize>o * 8, N, t0 * x, gr); for (let v = 0; v < ways; v++) { const o2 = gi(ei, 8 + v), xy = x * g(e, v); for (let a = 0; a < N; a++) plus(BO + <usize>((o + a) * n + o2) * 8, N, xy, HV + <usize>(a * N) * 8); } }
    }
    // the 17 numbers with the true place of the hip bone: how their change over this step depends on the unknowns NZ. DW: the first three; OWN: the others, each of which only depends on itself
    z = 0; for (let k = i; k > i - 2; k--) { const f = iw(k); if (gi(f, 0)) for (let w = 0, end = gi(f, 2); w < end; w++) { const o = gi(f, 8 + w); if (gi(SLOT, o) < 0) for (let j = 0; j < N; j++) { si(SLOT, o + j, z); si(NZ, z, o + j); z++; } } }
    const d0 = DW, d1 = DW + <usize>z * 8, d2 = d1 + <usize>z * 8; memory.fill(DW, 0, <usize>z * 24); memory.fill(OWN, 0, <usize>z * 8);
    for (let k = i; k > i - 2; k--) { const f = iw(k), sg: f64 = k == i ? 1 : -1; if (gi(f, 0)) for (let w = 0, end = gi(f, 2), W = WW + <usize>(k * CN * 3) * 8, three = gi(f, 5); w < end; w++) { const c = gi(SLOT, gi(f, 8 + w)), x = sg * g(xs(k), w);
      for (let j = 0; j < N; j++) { s(d0, c + j, g(d0, c + j) + x * g(W, 3 * j)); s(d1, c + j, g(d1, c + j) + x * g(W, 3 * j + 1)); if (three) s(d2, c + j, g(d2, c + j) + x * g(W, 3 * j + 2)); }
      if (!three) s(d2, c + 2, g(d2, c + 2) + x * g(SC, 2)); for (let j = 3; j < N; j++) s(OWN, c + j, g(OWN, c + j) + x * g(SC, j)); } }
    let l2: f64 = 0; for (let j = 0; j < N; j++) { const y = g(ew, j) - g(pw, j); s(DF, j, y); const r = y / g(SC, j); l2 += r * r; } const len = Math.sqrt(l2) + 1e-3; for (let j = 0; j < N; j++) s(PJ, j, g(DF, j) / g(SC, j) / len);
    const p0 = g(PJ, 0), p1 = g(PJ, 1), p2 = g(PJ, 2), k0 = spread, kl = k0 / len;
    for (let k = 0, j = 0; k < z; k++) { let x: f64 = 0; x += p0 * g(d0, k) / g(SC, 0); x += p1 * g(d1, k) / g(SC, 1); x += p2 * g(d2, k) / g(SC, 2); if (j > 2) x += g(PJ, j) * g(OWN, k) / g(SC, j); s(ALONG, k, x); const o = gi(NZ, k); s(G0, o, g(G0, o) + k0 * x); if (++j == N) j = 0; }
    const deep = gi(ei, 6) || gi(pi, 6);
    for (let a = 0, ja = 0; a < z; a++) {
      const r = BO + <usize>(gi(NZ, a) * n) * 8, x0 = g(d0, a), x1 = g(d1, a), x2 = g(d2, a), al = g(ALONG, a);
      let b = 0; if (ASC_FEATURE_SIMD) { const v0 = f64x2.splat(x0), v1 = f64x2.splat(x1), v2 = f64x2.splat(x2), w0 = f64x2.splat(s0), w1 = f64x2.splat(s1), w2 = f64x2.splat(s2);
        for (; b + 1 < z; b += 2) { const o = <usize>b * 8; let x = f64x2.add(f64x2.div(f64x2.mul(v0, v128.load(d0 + o)), w0), f64x2.div(f64x2.mul(v1, v128.load(d1 + o)), w1)); if (deep) x = f64x2.add(x, f64x2.div(f64x2.mul(v2, v128.load(d2 + o)), w2)); v128.store(T + o, x); } }
      for (; b < z; b++) { let x = x0 * g(d0, b) / s0 + x1 * g(d1, b) / s1; if (deep) x += x2 * g(d2, b) / s2; s(T, b, x); }
      if (ja > (deep ? 2 : 1)) { const own = ja == 2 ? d2 : OWN, xo = g(own, a), so = g(SC, ja) * g(SC, ja); for (let k = ja; k < z; k += N) s(T, k, g(T, k) + xo * g(own, k) / so); }
      for (let c = 0; c < z; c += N) { const to = r + <usize>gi(NZ, c) * 8, t = T + <usize>c * 8, an = ALONG + <usize>c * 8; let j = 0;
        if (ASC_FEATURE_SIMD) { const vk = f64x2.splat(kl), va = f64x2.splat(al); for (; j + 1 < N; j += 2) { const o = <usize>j * 8; v128.store(to + o, f64x2.add(v128.load(to + o), f64x2.mul(vk, f64x2.sub(v128.load(t + o), f64x2.mul(va, v128.load(an + o)))))); } }
        for (; j < N; j++) s(to, j, g(to, j) + kl * (g(t, j) - al * g(an, j))); }
      if (++ja == N) ja = 0;
    }
    // t ≥ every speed limit (those that can matter within the box)
    const key = i << 16; put(q, 1); row(g(e, AIR) * air - t0, key, -1);
    for (let j = 6; j < N; j++) { const rate = g(RT, j); if (rate == 0) continue; clearO(); for (let k = j; k < z; k += N) s(O, k, g(OWN, k)); const f = 1 / rate; limit(g(DF, j) / rate, key + 1 + 2 * j, f); limit(-g(DF, j) / rate, key + 2 + 2 * j, -f); }
    for (let l = 0; l < 4; l++) { const x = (g(e, FLEX + l) - g(p, FLEX + l)) / rLimb, f = 1 / rLimb; clearO(); if (hasS) pull(i, FL + <usize>((i * 4 + l) * CN) * 8, 1); if (hasR) pull(i - 1, FL + <usize>(((i - 1) * 4 + l) * CN) * 8, -1); limit(x, key + 200 + l, f); limit(-x, key + 210 + l, -f); }
    const hip = hypot3(g(DF, 0), g(DF, 1), g(DF, 2)); if (hip > 1e-9) { for (let k = 0; k < z; k++) s(O, k, (g(DF, 0) * g(d0, k) + g(DF, 1) * g(d1, k) + g(DF, 2) * g(d2, k)) / hip / rHip); limit(hip / rHip, key + 220, 1); }
    const pe = e + PELVIS * 8, pp = p + PELVIS * 8, tn = turnBetween(pp, pe);
    if (tn > 1e-6) { clearO(); for (let k = i; k > i - 2; k--) if (gi(iw(k), 0)) { const x = k == i ? ew : pw, y = k == i ? pp : pe; memory.fill(T, 0, <usize>N * 8); for (let j = 3; j < 6; j++) { pelvisOf(j == 3 ? g(x, 3) + 1e-5 : g(x, 3), j == 4 ? g(x, 4) + 1e-5 : g(x, 4), j == 5 ? g(x, 5) + 1e-5 : g(x, 5)); s(T, j, (turnBetween(AX, y) - tn) / 1e-5 * g(SC, j) / rTurn); } pull(k, T, 1); } limit(tn / rTurn, key + 221, 1); }
    for (let k = 0; k < z; k++) si(SLOT, gi(NZ, k), -1);
  }
  const e0 = nv + steps; for (let k = 0; k < bad; k++) { const c = e0 + k; s(G0, c, rho); s(BO, c * n + c, 1e-3 * rho); put(c, 1); row(0, 0x40000000 + c, -1); }
  for (let i = 1; i < poses; i++) { const f = iw(i); if (!gi(f, 0)) continue; const lone = gi(f, 7), ways = gi(f, 2), x = xs(i); for (let l = 0, end = gi(f, 4); l < end; l++) {
    const at = i * CL + l, a = LA + <usize>(at * CN) * 8, v = g(LX, at); let reach: f64 = 0; for (let j = 0; j < N; j++) reach += Math.abs(g(a, j)); if (v + reach * D0 < 0 || reach < 1e-12) continue;
    for (let w = 0; w < ways; w++) { const o = gi(f, 8 + w), y = g(x, w); for (let j = 0; j < N; j++) { const c = g(a, j); if (truthy(c)) put(o + j, -y * c); } } if (lone >= 0) put(e0 + lone, 1); row(v, (i << 16) + 1000 + gi(LK, at), at);
  } }
  for (let k = 0, j = 0; k < nv; k++) { const D: f64 = gi(FIXED, j) ? 0 : D0; put(k, 1); row(-D, 0x50000000 + k, -1); put(k, -1); row(-D, 0x60000000 + k, -1); if (++j == N) j = 0; }
  // the solver gets a copy; the rows that were active in the last round go first
  qpRoom(n, m, nz, nv); memory.copy(QB, BO, step * n); memory.copy(QG, G0, step); memory.copy(QFROM, FROM, <usize>(m + 1) * 4); memory.copy(QID, ID, <usize>nz * 4); memory.copy(QVA, VA, <usize>nz * 8); memory.copy(QRHS, RHS, <usize>m * 8);
  memory.fill(HASH, 0, 4 * HN); for (let k = 0; k < names; k++) { const y = gi(HADK, k); let h = spot(y); while (gi(HASH, h)) h = (h + 1) & (HN - 1); si(HASH, h, y); } for (let k = 0; k < m; k++) { const y = gi(KEY, k); let h = spot(y), c = gi(HASH, h); while (c && c != y) { h = (h + 1) & (HN - 1); c = gi(HASH, h); } store<u8>(QFIRST + k, c ? 1 : 0); }
  factor(); const size = <usize>(n + 1) * wide * 8; SAVE = alloc(size); X0 = alloc(step); memory.copy(SAVE, QJ, size); memory.copy(X0, QX, step);
  const ok = run(1); if (ok != 1) return ok; memory.copy(X1, QX, step); for (let k = 0; k < m; k++) store<u8>(ON1 + k, g(QU, k) > 0 ? 1 : 0);
  memory.fill(XT, 0, step); for (let b = 0; b < n; b++) plus(XT, n, g(X1, b), BO + <usize>(b * n) * 8); // (B · x; B is the same both ways, so every sum still adds from left to right)
  let y: f64 = 0; for (let a = 0; a < n; a++) { const x = g(X1, a); y -= g(G0, a) * x; y -= 0.5 * g(XT, a) * x; } pred = y; return 1;
}
// Once more with the limits at their value at the new place (LX, for those with LON). The same matrix, so the same start. The answer is in X of the solver
export function pathCorrect(): i32 {
  memory.copy(QID, ID, <usize>nz * 4); memory.copy(QVA, VA, <usize>nz * 8); memory.copy(QRHS, RHS, <usize>m * 8); memory.copy(QFIRST, ON1, m);
  for (let k = 0; k < m; k++) { const at = gi(OF, k); if (at < 0 || !gi(LON, at)) continue; let x: f64 = 0; for (let j = gi(FROM, k), e = gi(FROM, k + 1); j < e; j++) { const c = gi(ID, j); if (c < nv) x += g(VA, j) * g(X1, c); } s(QRHS, k, g(LX, at) + x); }
  again(); memory.copy(QJ, SAVE, <usize>(n + 1) * wide * 8); memory.copy(QX, X0, <usize>n * 8); return run(1);
}
// The names of the active rows of the first or the second answer, in KEYS → how many
export function pathActive(second: i32): i32 { let c = 0; for (let k = 0; k < m; k++) if (second ? g(QU, k) > 0 : <bool>load<u8>(ON1 + k)) si(KEYS, c++, gi(KEY, k)); return c; }
export function pathPred(): f64 { return pred; }
export function pathRows(): i32 { return m; }
export function pathX(): usize { return QX; }
