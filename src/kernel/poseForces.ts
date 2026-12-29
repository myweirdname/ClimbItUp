// Slopes of the force problem of one pose (poseSlopes.js): joint loads, the optimality conditions differentiated, the small linear system, the slopes of every load. Only + − × ÷, in a fixed order:
// every build (plain numbers or two at a time) gives the same bits. This is the source (AssemblyScript); after a change: node tools/buildKernel.js, which writes src/poseForces.js. Places are counted in numbers (8 bytes) from the start of the memory; K = numbers of the pose, lists of slopes lie 3 × K one after the other.
import { soleRows, soleOf, TOE, DTOE, DINTO } from "./soles";
// layout: also read by tools/buildKernel.js, which copies it to the file for the browser
export const PT = 0, PJ = 72, DV = 1656, DJ = 1728, TR = 3456, SPEC = 4176, ZZ = 4368, HH = 4512, IQ = 4656, EU = 5040, EX = 5072, EZ = 5104, FX = 5136, FZ = 5148, GX = 5160, GZ = 5172, OO = 5184, CP = 5188, CH = 5200, PL = 5208, SK = 5212, ST = 5228, FC = 5244, HO = 5256, YY = 5288, Y2 = 5304, SL = 5320, OQ = 5344, OU = 5376, OX = 6144, OZ = 6168, OC = 6192, SC = 6200, SJ = 6248, AA = 7400, RT = 7712, RM = 7738, DT = 7764, DM = 8388, DY = 9012, DF = 9324, WH = 9612, MO = 9664, GG = 9672, SS = 9744, G0 = 9768, G1 = 9792, G2 = 9816, AV = 9840, ACT = 9856, MM = 9900, SIZE = 11400;
@inline function G(i: i32): f64 { return load<f64>(<usize>i << 3); }
@inline function S(i: i32, x: f64): void { store<f64>(<usize>i << 3, x); }
@inline function V(i: i32): v128 { return v128.load(<usize>i << 3); }
@inline function P(i: i32, x: v128): void { v128.store(<usize>i << 3, x); }
// to += f · from
@inline function axpy(to: i32, from: i32, f: f64, n: i32): void { let j = 0; if (ASC_FEATURE_SIMD) { const F = f64x2.splat(f); for (; j + 2 <= n; j += 2) P(to + j, f64x2.add(V(to + j), f64x2.mul(F, V(from + j)))); } for (; j < n; j++) S(to + j, G(to + j) + f * G(from + j)); }
// to −= f · from
@inline function less(to: i32, from: i32, f: f64, n: i32): void { let j = 0; if (ASC_FEATURE_SIMD) { const F = f64x2.splat(f); for (; j + 2 <= n; j += 2) P(to + j, f64x2.sub(V(to + j), f64x2.mul(F, V(from + j)))); } for (; j < n; j++) S(to + j, G(to + j) - f * G(from + j)); }
// to += a · J + b · J' + c · J'' (the three rows of a list of slopes)
@inline function along(to: i32, J: i32, a: f64, b: f64, c: f64, n: i32): void { let j = 0; const q = J + n, r = J + 2 * n; if (ASC_FEATURE_SIMD) { const A = f64x2.splat(a), B = f64x2.splat(b), C = f64x2.splat(c); for (; j + 2 <= n; j += 2) P(to + j, f64x2.add(V(to + j), f64x2.add(f64x2.add(f64x2.mul(A, V(J + j)), f64x2.mul(B, V(q + j))), f64x2.mul(C, V(r + j))))); } for (; j < n; j++) S(to + j, G(to + j) + (a * G(J + j) + b * G(q + j) + c * G(r + j))); }
@inline function zero(to: i32, n: i32): void { for (let j = 0; j < n; j++) S(to + j, 0); }

// the rows of M: size n + r; elimination with pivoting, then back
function eliminate(n: i32, w: i32): bool {
  for (let c = 0; c < n; c++) { let p = c; for (let k = c + 1; k < n; k++) if (Math.abs(G(MM + k * w + c)) > Math.abs(G(MM + p * w + c))) p = k; if (Math.abs(G(MM + p * w + c)) < 1e-13) return false; if (p !== c) for (let j = c; j < w; j++) { const x = G(MM + c * w + j); S(MM + c * w + j, G(MM + p * w + j)); S(MM + p * w + j, x); }
    const d = 1 / G(MM + c * w + c); for (let k = c + 1; k < n; k++) { const f = G(MM + k * w + c) * d; if (f != 0) less(MM + k * w + c, MM + c * w + c, f, w - c); } }
  for (let k = n - 1; k >= 0; k--) { const d = 1 / G(MM + k * w + k), at = MM + k * w + n; for (let i = k + 1; i < n; i++) less(at, MM + i * w + n, G(MM + k * w + i), w - n); for (let j = 0; j < w - n; j++) S(at + j, G(at + j) * d); }
  return true;
}
// parts first … last of the body about the point p of the joint: moment (MO 0–2), force (MO 3–5), slopes of the moment (GG); then the forces of the contacts w0, w1 (−1 = none)
function joint(p: i32, first: i32, last: i32, w0: i32, w1: i32, K: i32): void {
  zero(MO, 6); zero(GG, 3 * K); const x = G(PT + 3 * p), y = G(PT + 3 * p + 1), z = G(PT + 3 * p + 2);
  for (let s = first; s < last; s++) { if (s === 3) continue; const k = G(SK + s), J = SJ + 3 * K * s; S(MO, G(MO) + k * (G(SC + 3 * s + 2) - z)); S(MO + 2, G(MO + 2) - k * (G(SC + 3 * s) - x)); S(MO + 4, G(MO + 4) - k); axpy(GG, J + 2 * K, k, K); less(GG + 2 * K, J, k, K); }
  for (let t = 0; t < 2; t++) { const i = t === 0 ? w0 : w1; if (i < 0) continue; const a = G(CP + 3 * i) - x, b = G(CP + 3 * i + 1) - y, c = G(CP + 3 * i + 2) - z, f = G(FC + 3 * i), g = G(FC + 3 * i + 1), h = G(FC + 3 * i + 2);
    S(MO, G(MO) + (b * h - c * g)); S(MO + 1, G(MO + 1) + (c * f - a * h)); S(MO + 2, G(MO + 2) + (a * g - b * f)); S(MO + 3, G(MO + 3) + f); S(MO + 4, G(MO + 4) + g); S(MO + 5, G(MO + 5) + h); }
}
// one axis of that joint: load t, its slopes at fixed forces, how it depends on the forces (AA)
function axis(r: i32, p: i32, w0: i32, w1: i32, K: i32, nf: i32, W: f64): void {
  const D = DV + 3 * r, d0 = G(D), d1 = G(D + 1), d2 = G(D + 2), A = AA + 12 * r, dt = DT + K * r, dm = DM + K * r, q = SPEC + 8 * r, m0 = G(MO), m1 = G(MO + 1), m2 = G(MO + 2), f0 = G(MO + 3), f1 = G(MO + 4), f2 = G(MO + 5); zero(A, nf); S(WH + 2 * r, w0); S(WH + 2 * r + 1, w1);
  for (let t = 0; t < 2; t++) { const i = t === 0 ? w0 : w1; if (i < 0) continue; const a = G(CP + 3 * i) - G(PT + 3 * p), b = G(CP + 3 * i + 1) - G(PT + 3 * p + 1), c = G(CP + 3 * i + 2) - G(PT + 3 * p + 2); S(A + 3 * i, -(d1 * c - d2 * b)); S(A + 3 * i + 1, -(d2 * a - d0 * c)); S(A + 3 * i + 2, -(d0 * b - d1 * a)); }
  const t = -(d0 * m0 + d1 * m1 + d2 * m2) - G(q + 6) / W; S(RT + r, t); zero(dt, K); along(dt, DJ + 3 * K * r, -m0, -m1, -m2, K); along(dt, GG, -d0, -d1, -d2, K); along(dt, PJ + 3 * K * p, f1 * d2 - f2 * d1, f2 * d0 - f0 * d2, f0 * d1 - f1 * d0, K);
  const pas = <i32>G(q + 7); if (pas >= 0) for (let j = 0; j < K; j++) S(dt + j, G(dt + j) - G(TR + K * pas + j) / W);
  const low: i32 = t >= 0 ? 0 : 1, g = <i32>G(q + 2 + 2 * low), s = G(q + 3 + 2 * low); S(RM + r, G(q + low)); if (g < 0) zero(dm, K); else for (let j = 0; j < K; j++) S(dm + j, G(TR + K * g + j) * s);
}
// ---- the limits of the soles turn with the feet (soles.ts) ----
const RISE = memory.data(8 * 16), FORCE2 = memory.data(8 * 12), PRESS = memory.data(8 * 16), CC = memory.data(8 * 14 * 15); // slope of the cost along every unknown · forces of the second question · how hard every active limit is pressed
@inline function rise(i: i32, x: f64): void { store<f64>(RISE + (<usize>i << 3), x); } @inline function fall(i: i32): f64 { return load<f64>(RISE + (<usize>i << 3)); } @inline function nc(): i32 { return <i32>forceNumbers / 3; } let forceNumbers = 0;
// slope q (0 turn, 1 heel) of the direction of foot h in the list D, times the three numbers at p
@inline function along3(D: usize, h: i32, q: i32, p: i32): f64 { const o = D + <usize>(24 * (2 * h + q)); return load<f64>(o) * G(p) + load<f64>(o, 8) * G(p + 1) + load<f64>(o, 16) * G(p + 2); }
function turned(n: i32, N: i32, nf: i32, m: i32, act: i32, w: i32, size: i32, missed: i32, F: i32): void {
  let any = false; for (let k = 0; k < act; k++) if (<i32>G(ACT + k) >= m - soleRows) any = true; if (!any) return;
  // the slope of the cost = Σ press × limit: least squares over the active limits (independent of each other)
  const R = act + 1; for (let a = 0; a < act; a++) { const p = IQ + <i32>G(ACT + a) * n; for (let b = 0; b < act; b++) { const q = IQ + <i32>G(ACT + b) * n; let x: f64 = missed; for (let i = 0; i < n; i++) x += G(p + i) * G(q + i); store<f64>(CC + (<usize>(a * R + b) << 3), x); } let x = missed ? fall(n) : 0.0; for (let i = 0; i < n; i++) x += G(p + i) * fall(i); store<f64>(CC + (<usize>(a * R + act) << 3), x); }
  for (let c = 0; c < act; c++) { const d = load<f64>(CC + (<usize>(c * R + c) << 3)); if (Math.abs(d) < 1e-14) return; for (let k = 0; k < act; k++) { if (k === c) continue; const f = load<f64>(CC + (<usize>(k * R + c) << 3)) / d; if (f != 0) for (let j = c; j < R; j++) { const p = CC + (<usize>(k * R + j) << 3); store<f64>(p, load<f64>(p) - f * load<f64>(CC + (<usize>(c * R + j) << 3))); } } }
  for (let c = 0; c < act; c++) store<f64>(PRESS + (<usize>c << 3), load<f64>(CC + (<usize>(c * R + act) << 3)) / load<f64>(CC + (<usize>(c * R + c) << 3)));
  for (let k = 0; k < act; k++) { const r = <i32>G(ACT + k) - (m - soleRows); if (r < 0) continue; const h = soleOf(r), c = 3 * <i32>G(HO + 8 * h), l = load<f64>(PRESS + (<usize>k << 3)); for (let q = 0; q < 2; q++) { const j = size + 13 + 2 * q + h, o = MM + (N + k) * w + j; S(o, G(o) - along3(DINTO, h, q, F + c)); for (let i = 0; i < n; i++) { const p = MM + i * w + j; S(p, G(p) + l * along3(DINTO, h, q, ZZ + i * nf + c)); } } }
}
// → 0 no answer, 1 done, 2 done but balanced without the room that was asked for: the caller asks for the smallest slack and calls `second`
export function solve(K: i32, n: i32, nf: i32, m: i32, hooks: i32, missed: i32, slack: f64, W: f64, gu: usize): i32 {
  // parts of the body: place and slopes of their weight, centre of mass
  forceNumbers = nf; let total = 0.0; for (let s = 0; s < 16; s++) total += G(SK + s);
  zero(OC, 3); zero(OX, K); zero(OZ, K);
  for (let s = 0; s < 16; s++) { const J = SJ + 3 * K * s, a: i32 = s < 2 ? s : s === 2 ? 4 : s === 3 ? 2 : 5 + (s - 4) + <i32>((s - 4) / 3), b: i32 = s === 2 ? 4 : a + 1, t = G(ST + s), k = G(SK + s) / total; S(SK + s, k);
    if (s === 2) { for (let i = 0; i < 3; i++) S(SC + 6 + i, G(PT + 12 + i)); for (let j = 0; j < 3 * K; j++) S(J + j, G(PJ + 12 * K + j)); }
    else { for (let i = 0; i < 3; i++) { const x = G(PT + 3 * a + i); S(SC + 3 * s + i, x + (G(PT + 3 * b + i) - x) * t); } const A = PJ + 3 * K * a, B = PJ + 3 * K * b; let j = 0; if (ASC_FEATURE_SIMD) { const T = f64x2.splat(t); for (; j + 2 <= 3 * K; j += 2) { const x = V(A + j); P(J + j, f64x2.add(x, f64x2.mul(f64x2.sub(V(B + j), x), T))); } } for (; j < 3 * K; j++) { const x = G(A + j); S(J + j, x + (G(B + j) - x) * t); } }
    for (let i = 0; i < 3; i++) S(OC + i, G(OC + i) + k * G(SC + 3 * s + i)); axpy(OX, J, k, K); axpy(OZ, J + 2 * K, k, K); }
  for (let i = 0; i < n; i++) { let y = 0.0; for (let k = 0; k < nf; k++) y += G(ZZ + i * nf + k) * G(FC + k); S(YY + i, y); }
  // the rows: trunk 3, arms 3 + 1, legs 3 + 1 + 2, bent toes
  const l0 = <i32>G(PL), l1 = <i32>G(PL + 1); joint(2, 0, 10, l0, l1, K); for (let r = 0; r < 3; r++) axis(r, 2, l0, l1, K, nf, W); let rows = 3;
  for (let h = 0; h < 2; h++) { const c = <i32>G(PL + h), p = 5 + 4 * h, s = 4 + 3 * h; joint(p, s, s + 3, c, -1, K); for (let k = 0; k < 3; k++) axis(rows++, p, c, -1, K, nf, W); joint(p + 1, s + 1, s + 3, c, -1, K); axis(rows++, p + 1, c, -1, K, nf, W); }
  for (let h = 0; h < 2; h++) { const c = <i32>G(PL + 2 + h), p = 13 + 4 * h, s = 10 + 3 * h; joint(p, s, s + 3, c, -1, K); for (let k = 0; k < 3; k++) axis(rows++, p, c, -1, K, nf, W); joint(p + 1, s + 1, s + 3, c, -1, K); axis(rows++, p + 1, c, -1, K, nf, W); joint(p + 2, s + 2, s + 3, c, -1, K); axis(rows++, p + 2, c, -1, K, nf, W); axis(rows++, p + 2, c, -1, K, nf, W); }
  const turning = rows; for (let h = 0; h < hooks; h++) { const i = <i32>G(HO + 8 * h), A = AA + 12 * rows; zero(A, nf); let t = 0.0; if (i >= 0) for (let k = 0; k < 3; k++) { const a = load<f64>(TOE + <usize>(8 * (3 * h + k))); S(A + 3 * i + k, a); t += a * G(FC + 3 * i + k); } S(RT + rows, t); S(RM + rows, t >= 0 ? G(HO + 8 * h + 5) : Infinity); zero(DT + K * rows, K); zero(DM + K * rows, K); if (i >= 0) for (let q = 0; q < 2; q++) S(DT + K * rows + 11 + 2 * q + 2 + h, along3(DTOE, h, q, FC + 3 * i)); S(WH + 2 * rows, i); S(WH + 2 * rows + 1, -1); rows++; }
  // the limits of the forces that are active stay active
  const dx = G(OC) - G(OO), dz = G(OC + 2) - G(OO + 2), N = n + missed; let act = 0; for (let i = 0; i < m; i++) { let s = missed ? slack : 0.0; for (let k = 0; k < n; k++) s += G(IQ + i * n + k) * G(YY + k); if (s - (G(EU + i) + dx * G(EX + i) + dz * G(EZ + i)) < 1e-7) { S(ACT + act, i); act++; } }
  const size = N + act, w = size + K; if (act > N) return 0; zero(MM, size * w);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) S(MM + i * w + j, G(HH + i * n + j)); if (missed) S(MM + n * w + n, 1);
  for (let i = 0; i < n; i++) { const g = G(GX + i), h = G(GZ + i), to = MM + i * w + size; for (let j = 0; j < K; j++) S(to + j, -(g * G(OX + j) + h * G(OZ + j))); }
  for (let i = 0; i < n; i++) { let x = load<f64>(gu + (<usize>i << 3)) + dx * G(GX + i) + dz * G(GZ + i); for (let j = 0; j < n; j++) x += G(HH + i * n + j) * G(YY + j); rise(i, x); } if (missed) rise(n, slack + 1000.0); // (1000: SLACK_PRICE of kernel/forces.ts)
  for (let r = 0; r < rows; r++) {
    const A = AA + 12 * r, rm = G(RM + r), i2 = 1 / (rm * rm), w0 = <i32>G(WH + 2 * r), w1 = <i32>G(WH + 2 * r + 1); if (w0 < 0 && w1 < 0) continue; zero(AV, n); let ax = 0.0, az = 0.0;
    for (let i = 0; i < n; i++) { let s = 0.0; for (let q = 0; q < 2; q++) { const c = q === 0 ? w0 : w1; if (c >= 0) for (let k = 3 * c; k < 3 * c + 3; k++) s += G(ZZ + i * nf + k) * G(A + k); } S(AV + i, s); }
    for (let q = 0; q < 2; q++) { const c = q === 0 ? w0 : w1; if (c >= 0) for (let k = 3 * c; k < 3 * c + 3; k++) { ax += G(A + k) * G(FX + k); az += G(A + k) * G(FZ + k); } }
    for (let i = 0; i < n; i++) { const s = G(AV + i) * i2; rise(i, fall(i) + s * G(RT + r)); if (s != 0) axpy(MM + i * w, AV, s, n); }
    const dt = DT + K * r, dm = DM + K * r, tt = 2 * G(RT + r); for (let j = 0; j < K; j++) S(SS + j, -((G(dt + j) + ax * G(OX + j) + az * G(OZ + j)) - tt * G(dm + j) / rm) * i2);
    for (let i = 0; i < n; i++) { const to = MM + i * w + size, a = G(AV + i); let j = 0; if (ASC_FEATURE_SIMD) { const F = f64x2.splat(a), O = f64x2.splat(0); for (; j + 2 <= K; j += 2) { const s = V(SS + j), x = V(to + j); P(to + j, v128.bitselect(f64x2.add(x, f64x2.mul(s, F)), x, f64x2.ne(s, O))); } } for (; j < K; j++) { const s = G(SS + j); if (s != 0) S(to + j, G(to + j) + s * a); } }
    if (r >= turning) { const t = G(RT + r) * i2, h = r - turning; for (let q = 0; q < 2; q++) for (let i = 0; i < n; i++) { const to = MM + i * w + size + 13 + 2 * q + h; S(to, G(to) - t * along3(DTOE, h, q, ZZ + i * nf + 3 * w0)); } continue; } // (bent toes: they turn with the foot)
    // the arm of the force changes too: da = −(ddir × (p − at) − dir × dat)
    const p: i32 = r < 3 ? 2 : r < 11 ? 5 + 4 * <i32>((r - 3) / 4) + (((r - 3) & 3) === 3 ? 1 : 0) : 13 + 4 * <i32>((r - 11) / 6) + ((r - 11) % 6 < 3 ? 0 : (r - 11) % 6 === 3 ? 1 : 2), t = G(RT + r) * i2, D = DV + 3 * r, d0 = G(D), d1 = G(D + 1), d2 = G(D + 2), Q = DJ + 3 * K * r, J = PJ + 3 * K * p;
    for (let q = 0; q < 2; q++) { const c = q === 0 ? w0 : w1; if (c < 0) continue; const x = G(CP + 3 * c) - G(PT + 3 * p), y = G(CP + 3 * c + 1) - G(PT + 3 * p + 1), z = G(CP + 3 * c + 2) - G(PT + 3 * p + 2);
      let j = 0; if (ASC_FEATURE_SIMD) { const X = f64x2.splat(x), Y = f64x2.splat(y), Z = f64x2.splat(z), E0 = f64x2.splat(d0), E1 = f64x2.splat(d1), E2 = f64x2.splat(d2); for (; j + 2 <= K; j += 2) { const e0 = V(Q + j), e1 = V(Q + K + j), e2 = V(Q + 2 * K + j), a0 = V(J + j), a1 = V(J + K + j), a2 = V(J + 2 * K + j);
        P(G0 + j, f64x2.add(f64x2.neg(f64x2.sub(f64x2.mul(e1, Z), f64x2.mul(e2, Y))), f64x2.sub(f64x2.mul(E1, a2), f64x2.mul(E2, a1)))); P(G1 + j, f64x2.add(f64x2.neg(f64x2.sub(f64x2.mul(e2, X), f64x2.mul(e0, Z))), f64x2.sub(f64x2.mul(E2, a0), f64x2.mul(E0, a2)))); P(G2 + j, f64x2.add(f64x2.neg(f64x2.sub(f64x2.mul(e0, Y), f64x2.mul(e1, X))), f64x2.sub(f64x2.mul(E0, a1), f64x2.mul(E1, a0)))); } }
      for (; j < K; j++) { const e0 = G(Q + j), e1 = G(Q + K + j), e2 = G(Q + 2 * K + j), a0 = G(J + j), a1 = G(J + K + j), a2 = G(J + 2 * K + j); S(G0 + j, -(e1 * z - e2 * y) + (d1 * a2 - d2 * a1)); S(G1 + j, -(e2 * x - e0 * z) + (d2 * a0 - d0 * a2)); S(G2 + j, -(e0 * y - e1 * x) + (d0 * a1 - d1 * a0)); }
      for (let i = 0; i < n; i++) { const to = MM + i * w + size, z0 = G(ZZ + i * nf + 3 * c), z1 = G(ZZ + i * nf + 3 * c + 1), z2 = G(ZZ + i * nf + 3 * c + 2); let j = 0; if (ASC_FEATURE_SIMD) { const A0 = f64x2.splat(z0), A1 = f64x2.splat(z1), A2 = f64x2.splat(z2), T = f64x2.splat(t), O = f64x2.splat(0); for (; j + 2 <= K; j += 2) { const a = V(G0 + j), b = V(G1 + j), c = V(G2 + j), x = V(to + j); P(to + j, v128.bitselect(f64x2.sub(x, f64x2.mul(T, f64x2.add(f64x2.add(f64x2.mul(A0, a), f64x2.mul(A1, b)), f64x2.mul(A2, c)))), x, v128.or(v128.or(f64x2.ne(a, O), f64x2.ne(b, O)), f64x2.ne(c, O)))); } }
        for (; j < K; j++) { const a = G(G0 + j), b = G(G1 + j), c = G(G2 + j); if (a != 0 || b != 0 || c != 0) S(to + j, G(to + j) - t * (z0 * a + z1 * b + z2 * c)); } } }
  }
  for (let k = 0; k < act; k++) { const r = <i32>G(ACT + k), R = N + k; for (let i = 0; i < n; i++) { S(MM + R * w + i, G(IQ + r * n + i)); S(MM + i * w + R, -G(IQ + r * n + i)); } if (missed) { S(MM + R * w + n, 1); S(MM + n * w + R, -1); } const a = G(EX + r), b = G(EZ + r), to = MM + R * w + size; for (let j = 0; j < K; j++) S(to + j, a * G(OX + j) + b * G(OZ + j)); }
  turned(n, N, nf, m, act, w, size, missed, FC); if (!eliminate(size, w)) return 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < K; j++) S(DY + i * K + j, G(MM + i * w + size + j)); if (missed) for (let j = 0; j < K; j++) S(SL + j, G(MM + n * w + size + j));
  // slopes of the forces, then of every load and of the pull of the hands
  for (let k = 0; k < nf; k++) { const to = DF + k * K, a = G(FX + k), b = G(FZ + k); for (let j = 0; j < K; j++) S(to + j, a * G(OX + j) + b * G(OZ + j)); for (let i = 0; i < n; i++) { const z = G(ZZ + i * nf + k); if (z != 0) axpy(to, DY + i * K, z, K); } }
  for (let r = 0; r < rows; r++) { const to = OU + K * r, dt = DT + K * r, dm = DM + K * r, rm = G(RM + r), t = G(RT + r) / rm; for (let j = 0; j < K; j++) S(to + j, G(dt + j)); for (let q = 0; q < 2; q++) { const c = <i32>G(WH + 2 * r + q); if (c >= 0) for (let k = 3 * c; k < 3 * c + 3; k++) { const a = G(AA + 12 * r + k); if (a != 0) axpy(to, DF + k * K, a, K); } } let j = 0; if (ASC_FEATURE_SIMD) { const T = f64x2.splat(t), R = f64x2.splat(rm); for (; j + 2 <= K; j += 2) P(to + j, f64x2.div(f64x2.sub(V(to + j), f64x2.mul(T, V(dm + j))), R)); } for (; j < K; j++) S(to + j, (G(to + j) - t * G(dm + j)) / rm); S(OQ + r, t); }
  for (let c = 0; c < nf; c += 3) { const f = G(CH + <i32>(c / 3)); if (f > 0) for (let k = c; k < c + 3; k++) { S(OQ + rows, G(FC + k) * W / f); for (let j = 0; j < K; j++) S(OU + K * rows + j, G(DF + k * K + j) * W / f); rows++; } }
  S(OC + 3, rows); return missed === 0 && slack > 0 ? 2 : 1;
}
// Balanced, but without the room that was asked for: the division y2 with the smallest slack s2, nearest to y (loosen of flatStatics.js): how that slack moves (SL)
export function second(K: i32, n: i32, m0: i32, s2: f64, room: f64): i32 {
  const m = m0 + soleRows, nf = 3 * nc(), dx = G(OC) - G(OO), dz = G(OC + 2) - G(OO + 2); let act = 0; for (let i = 0; i < m; i++) { let s = s2; for (let k = 0; k < n; k++) s += G(IQ + i * n + k) * G(Y2 + k); if (s - (G(EU + i) + dx * G(EX + i) + dz * G(EZ + i)) - room < 1e-7) { S(ACT + act, i); act++; } }
  if (act > n + 1) return 0; const size = n + 1 + act, w = size + K; zero(MM, size * w); for (let i = 0; i <= n; i++) S(MM + i * w + i, 1); for (let i = 0; i < n; i++) for (let j = 0; j < K; j++) S(MM + i * w + size + j, G(DY + i * K + j));
  for (let k = 0; k < act; k++) { const r = <i32>G(ACT + k), R = n + 1 + k; for (let i = 0; i < n; i++) { S(MM + R * w + i, G(IQ + r * n + i)); S(MM + i * w + R, -G(IQ + r * n + i)); } S(MM + R * w + n, 1); S(MM + n * w + R, -1); const a = G(EX + r), b = G(EZ + r), to = MM + R * w + size; for (let j = 0; j < K; j++) S(to + j, a * G(OX + j) + b * G(OZ + j)); }
  for (let i = 0; i < n; i++) rise(i, G(Y2 + i) - G(YY + i)); rise(n, s2 + 1000.0); for (let k = 0; k < nf; k++) { let x = G(FC + k); for (let i = 0; i < n; i++) x += G(ZZ + i * nf + k) * (G(Y2 + i) - G(YY + i)); store<f64>(FORCE2 + (<usize>k << 3), x); } turned(n, n + 1, nf, m, act, w, size, 1, <i32>(FORCE2 >>> 3));
  if (!eliminate(size, w)) return 0; for (let j = 0; j < K; j++) S(SL + j, G(MM + n * w + size + j)); return 1;
}
