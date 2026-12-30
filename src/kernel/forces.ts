// The forces of a pose and what they cost: how the contacts share the weight, what every joint has to give, tendons, ends of the ranges, neck. What it is and where it comes from: body/flatStatics.js, body/passive.js, stanceCost.js.
//   loads(flags, W)     the division of the forces with the least cost for the pose in PS (masses in SEG_M, SEG_C, COM) → 1 found, 0 no balance; answers in TT, M0, M1, F0, RES
//   evaluate(flags)     loads and then the whole cost of a stance → RES, U (the cost as a list of numbers of which the squares add up)
//   passive(…)          what the tendons give and what the ends of the ranges cost → PM, SHARES · held() the angles kept inside their range · looser(room) for the slopes
// The contacts (flatStatics.js geometryOf) lie where poseForces.ts has them; the page puts them there.
import { g, s, V3, v3, at, dot, cross, sub, acos, atan2, hypot3, tan, cos } from "./mem"; import { norm, comb } from "./geo"; import * as M from "./data"; import { cb, bd, bdv, pb, ps, psv, side, D, PS } from "./data";
import { ZZ, HH, IQ, EU, EX, EZ, FX, FZ, GX, GZ, OO, CP, CH, PL, HO, YY as YS, Y2, OC } from "./poseForces"; import * as T from "./tissue"; import { shoulderOut, shoulderShare, shoulderTurn } from "./shoulder"; import { soles, soleRows, TOE } from "./soles"; import { strong, share, shareOf } from "./tissue"; import { LO, HI, legBounds, steadyLeg, steadyArm, hold } from "./angles"; import { SEG_M, SEG_C, COM, masses, massAll, setMass } from "./pose";
const NR = 25, NJ = 23, MN = 12, INSIDE = 1e-3, SLACK_PRICE = 1000.0, MOST_SIGNS = 40; // rows: 23 joint axes and the bent toes of both feet · most force numbers (4 contacts) · INSIDE, SLACK_PRICE: flatStatics.js
export const CF = memory.data(8 * 512), F_N = 0, F_NF = 1, F_M = 2, F_NC = 3, F_HOOKS = 4, F_MUST = 5, F_NEVER = 6, F_LIMB = 8, F_FU = 12, F_GU = 24, F_MUSTS = 36, F_NEVERS = 60; // the rest of the contacts: how many unknowns, force numbers, limits, contacts · limb of each · f0, g0 = fu + dx·FX + dz·FZ · rows [3] that must be 0, that may not be above 0
export const WAY = memory.data(8 * 16), W_CARRY = 0, W_LEGS = 1, W_ASSUMED = 2, W_PART = 3, W_COSTS = 5, W_PART2 = 6, W_ASSUMED2 = 7; // which tendons carry (CARRY 0/1; how much of the measured ones and of the assumed ones; part of the curves 0 all, 1 within, 2 beyond the measured range) and which cost (COSTS 0/1/2 = as a cost, with a hollow back by the general curve)
export const RES = memory.data(8 * 32), R_COST = 0, R_EFFORT = 1, R_JOINTS = 2, R_HANDS = 3, R_ENDS = 4, R_STRETCH = 5, R_NECK = 6, R_SHIFT = 7, R_SLACK = 8, R_MISSED = 9, R_UNBALANCE = 10, R_COUNT = 11, R_WEAK = 12, R_DISCOMFORT = 13, R_W = 14, R_NECKMOMENT = 15, R_NECKENDS = 16, R_NM = 17, R_NU = 20, R_NSHARE = 23, R_NPM = 24; // NM: moment of the neck flex, lat, rot · NU: the same as a part of what it can
export const RA = memory.data(8 * NR * MN), RB = memory.data(8 * NR), M0 = memory.data(8 * NR), M1 = memory.data(8 * NR), TT = memory.data(8 * NR), F0 = memory.data(8 * MN), U = memory.data(8 * 128), PM = memory.data(8 * 4 * 16), SHARES = memory.data(8 * 24); // PM: [row, N·m, the strength against it] each
const DIR = memory.data(24 * 3), G0 = memory.data(8 * MN), E0 = memory.data(8 * 64); @inline function V(i: i32): V3 { return v3(WV + <usize>(24 * i)); } const WV = memory.data(24 * 24); let NA = NJ, n = 0, nf = 0, W = 0.0;
@inline function G(i: i32): f64 { return load<f64>(<usize>i << 3); } @inline function P(i: i32): usize { return <usize>i << 3; } @inline function cf(i: i32): f64 { return g(CF, i); } @inline function V_len(a: V3): f64 { return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
// strength of every row for a load ≥ 0, < 0
const POS = memory.data<i32>([10, 12, 13, 14, 16, 18, 20, 14, 16, 18, 20, 0, 2, 4, 6, 8, 82, 0, 2, 4, 6, 8, 82]), NEG = memory.data<i32>([11, 12, 13, 15, 17, 19, 21, 15, 17, 19, 21, 1, 3, 5, 7, 9, 82, 1, 3, 5, 7, 9, 82]);

// ---- directions of the axes ----
@inline function put(i: i32, a: V3): void { at(DIR, i).copy(a); }
@inline function times(o: V3, a: V3, t: f64): void { o.set(a.x * t, a.y * t, a.z * t); }
function signOf(f: V3, r: V3, down: V3, sg: f64): f64 { const a = V(0), c = V(1); times(a, r, -sg); cross(c, f, a); const d = dot(c, down); return d > 0 ? 1 : d < 0 ? -1 : 1; }
function carried(o: V3, a: V3, down: V3, h: V3, k: f64): void { const t = dot(a, h) * k; o.set(a.x - (down.x + h.x) * t, a.y - (down.y + h.y) * t, a.z - (down.z + h.z) * t); norm(o, o); }
function refs(X: i32, sg: f64): void { const r = psv(X), u = psv(X + 3), f = psv(X + 6), down = V(2), t = V(0); times(down, u, -1); cross(V(3), down, f); norm(V(3), V(3)); times(t, r, sg); cross(V(4), down, t); norm(V(4), V(4)); } // V(2) down, V(3), V(4) axes of the hanging limb
function swingAxes(X: i32, h: V3, sg: f64): void { refs(X, sg); const down = V(2), k = 1 / Math.max(1e-6, 1 + dot(down, h)); carried(at(DIR, 0), V(3), down, h, k); carried(at(DIR, 1), V(4), down, h, k); times(at(DIR, 2), h, signOf(psv(X + 6), psv(X), down, sg)); }
@inline function across(o: V3, a: V3, h: V3): void { const t = dot(a, h); o.set(a.x - h.x * t, a.y - h.y * t, a.z - h.z * t); }
function ballAxes(X: i32, h: V3, sg: f64): void {
  refs(X, sg); const pf = V(5), pa = V(6), flex = at(DIR, 0), abd = at(DIR, 1); across(pf, V(3), h); across(pa, V(4), h);
  if (V_len(pf) >= V_len(pa)) { norm(flex, pf); cross(abd, h, flex); norm(abd, abd); if (dot(abd, V(4)) < 0) times(abd, abd, -1); } else { norm(abd, pa); cross(flex, abd, h); norm(flex, flex); if (dot(flex, V(3)) < 0) times(flex, flex, -1); } times(at(DIR, 2), h, signOf(psv(X + 6), psv(X), V(2), sg));
}
const UP = 20.0 * Math.PI / 180;
function shoulderAxes(h: V3, sg: f64): f64 { const u = V(7); norm(u, psv(M.O_CHEST + 3)); const c = dot(h, u), x = Math.min(1, acos(Math.max(-1, Math.min(1, c))) / UP); if (c > 1 - 2e-6) ballAxes(M.O_CHEST, h, sg); else swingAxes(M.O_CHEST, h, sg); return x * x * (3 - 2 * x); } // → share of the own strength
function hinge(o: V3, a: V3, b: V3, other: V3): void { const c = V(8); cross(c, a, b); norm(o, V_len(c) > 0.05 * V_len(a) * V_len(b) ? c : other); }

// ---- one row per joint axis: load / W = RA·y + RB ----
function fill(row: i32, count: i32, p: V3, gx: f64, gz: f64, limbs: i32): void {
  const N = <i32>cf(F_NC); for (let i = 0; i < count; i++) {
    const r = row + i, d = at(DIR, i), d0 = d.x, d1 = d.y, d2 = d.z, A = RA + <usize>(8 * r * n); let b = -(d0 * gx + d2 * gz); for (let k = 0; k < n; k++) s(A, k, 0);
    for (let q = 0; q < N; q++) if (limbs & (1 << <i32>cf(F_LIMB + q))) {
      const x = G(CP + 3 * q) - p.x, y = G(CP + 3 * q + 1) - p.y, z = G(CP + 3 * q + 2) - p.z, j = 3 * q, a0 = -(d1 * z - d2 * y), a1 = -(d2 * x - d0 * z), a2 = -(d0 * y - d1 * x); b += a0 * g(F0, j) + a1 * g(F0, j + 1) + a2 * g(F0, j + 2);
      for (let k = 0, o = ZZ + j; k < n; k++, o += nf) s(A, k, g(A, k) + (a0 * G(o) + a1 * G(o + 1) + a2 * G(o + 2)));
    } s(RB, r, b); }
}
function chain(row: i32, count: i32, p: V3, first: i32, last: i32, limbs: i32): void { let gx = 0.0, gz = 0.0; for (let i = first; i <= last; i++) { const c = at(SEG_C, i), k = g(SEG_M, i) / massAll; gx += (c.z - p.z) * k; gz -= (c.x - p.x) * k; } fill(row, count, p, gx, gz, limbs); }
@inline function scale(r: i32, a: f64, b: f64): void { s(M0, r, g(M0, r) * a); s(M1, r, g(M1, r) * b); } @inline function toMean(r: i32, mean: f64, own: f64): void { s(M0, r, mean + (g(M0, r) - mean) * own); s(M1, r, mean + (g(M1, r) - mean) * own); }
let AN: usize = 0, spineOn = false; @inline function an(i: i32): usize { return AN + <usize>(72 * i); } @inline function hasAng(i: i32): bool { return ps(M.O_HASANG + i) != 0; } @inline function sp(i: i32): f64 { return g(AN, 36 + i); }
function jointRows(curves: bool, ball: bool): void {
  for (let r = 0; r < NJ; r++) { s(M0, r, strong(load<i32>(POS + (<usize>r << 2))) / W); s(M1, r, strong(load<i32>(NEG + (<usize>r << 2))) / W); } for (let r = NJ; r < NR; r++) { s(M0, r, 1); s(M1, r, Infinity); } NA = cf(F_HOOKS) != 0 ? NR : NJ;
  const pr = psv(M.O_PELVIS), pu = psv(M.O_PELVIS + 3), pf = psv(M.O_PELVIS + 6), a = V(9), b = V(10), h = V(11), mean = (strong(T.SFL) + strong(T.SEX) + strong(T.SAB) + strong(T.SAD)) / 4 / W; let Mu = 0.0, c0 = 0.0, c2 = 0.0;
  for (let i = 0; i < 10; i++) { if (i === 2) continue; const c = at(SEG_C, i), m = g(SEG_M, i); Mu += m; c0 += c.x * m; c2 += c.z * m; } // trunk: everything above the lumbar joint
  const L = psv(M.O_LUMBAR), k = Mu / massAll; cross(a, pu, pf); norm(at(DIR, 0), a); cross(a, pu, pr); norm(at(DIR, 1), a); put(2, pu); fill(0, 3, L, (c2 / Mu - L.z) * k, -(c0 / Mu - L.x) * k, 3); if (curves && spineOn) s(M1, 0, g(M1, 0) * T.backFactor(sp(0)));
  for (let i = 0; i < 2; i++) {
    const S = psv(M.O_ROOT + 3 * i), E = psv(M.O_MID + 3 * i), R = psv(M.O_END + 3 * i), row = 3 + 4 * i, q = 4 + 3 * i; sub(a, E, S); norm(h, a); let own = 1.0; if (ball) ballAxes(M.O_CHEST, h, side(i)); else own = shoulderAxes(h, side(i)); chain(row, 3, S, q, q + 2, 1 << i); if (own < 1) { toMean(row, mean, own); toMean(row + 1, mean, own); }
    sub(b, R, E); hinge(at(DIR, 0), a, b, psv(M.O_AXIS + 3 * i)); chain(row + 3, 1, E, q + 1, q + 2, 1 << i); if (curves && hasAng(i)) scale(row + 3, T.elbowFlexCurve(g(an(i), 4)), T.elbowExtCurve(g(an(i), 4)));
  }
  for (let i = 2; i < 4; i++) {
    const H = psv(M.O_ROOT + 3 * i), K = psv(M.O_MID + 3 * i), A = psv(M.O_END + 3 * i), row = 11 + 6 * (i - 2), q = 10 + 3 * (i - 2), kax = V(12), t = V(13); sub(a, K, H); sub(b, A, K); norm(h, a); swingAxes(M.O_PELVIS, h, side(i)); chain(row, 3, H, q, q + 2, 1 << i); hinge(kax, a, b, psv(M.O_AXIS + 3 * i)); put(0, kax); chain(row + 3, 1, K, q + 1, q + 2, 1 << i);
    sub(t, psv(M.O_TIP + 3 * i), A); hinge(at(DIR, 0), t, b, kax); chain(row + 4, 1, A, q + 2, q + 2, 1 << i); norm(t, b); times(at(DIR, 0), t, side(i)); chain(row + 5, 1, A, q + 2, q + 2, 1 << i); // (the last: the foot turned about the shin, + = outward)
    if (NA > NJ) { const r = NJ + i - 2, A = RA + <usize>(8 * r * n), o = HO + 8 * (i - 2), c = <i32>G(o); let y = 0.0; for (let k = 0; k < n; k++) s(A, k, 0); if (c >= 0) { s(M0, r, G(o + 6)); for (let e = 0; e < 3; e++) { const f = g(TOE + <usize>(24 * (i - 2)), e), j = 3 * c + e; y += f * g(F0, j); for (let k = 0; k < n; k++) s(A, k, g(A, k) + f * G(ZZ + k * nf + j)); } } s(RB, r, y); } // the bent toes (soles.ts; a foot without a hold: a row of zeros)
    if (curves && hasAng(i)) { const z = an(i), f = g(z, 0), kf = g(z, 3), d = g(z, 5); scale(row, T.legCurve(0, f), T.legCurve(1, f)); scale(row + 3, T.legCurve(2, kf), T.legCurve(3, kf)); scale(row + 4, T.legCurve(4, d), T.legCurve(5, d)); }
  }
}

// ---- tendons and ends of the ranges (body/passive.js passiveMoments) ----
const QA = memory.data(8 * 40), LEGS = memory.data(8 * 6), H1 = memory.data(8 * 8), L1 = memory.data(8 * 8); let nPM = 0, nShare = 0, ends = 0.0, ls = 0.0, gs = 0.0, part = 0, asCost = false; // LEGS: what the legs give within the measured range
export function held(): void { // the angles of a limb or back that breaks its limits held at the end of the range (pathLimits.js heldAngles) → QA
  memory.copy(QA, PS + (M.O_ANG << 3), 312); for (let i = 0; i < 4; i++) if (hasAng(i)) { const q = QA + <usize>(72 * i); if (i > 1) steadyLeg(q, q); else { const h = V(0), b = V(1), r = bdv(M.REST + 3 * i); sub(h, psv(M.O_MID + 3 * i), psv(M.O_ROOT + 3 * i)); comb(b, psv(M.O_CHEST), r.x, r.y, r.z); steadyArm(q, q, i, (h.x * b.x + h.y * b.y + h.z * b.z) / (hypot3(h.x, h.y, h.z) * hypot3(b.x, b.y, b.z))); } }
  const f = g(QA, 36), l = g(QA, 37), r = g(QA, 38), F = cb(M.SPINE + 1), E = cb(M.SPINE + 3), S = cb(M.SPINE + 5), R = cb(M.SPINE + 7); if (spineOn && (f > F || -f > E || Math.abs(l) > S || Math.abs(r) > R)) { s(QA, 36, hold(f, E, F)); s(QA, 37, hold(l, S, S)); s(QA, 38, hold(r, R, R)); } AN = QA;
}
@inline function give(row: i32, m: f64, pos: f64, neg: f64): void { if (m != 0 || part !== 0) { const q = PM + <usize>(24 * nPM++); s(q, 0, row); s(q, 1, m); s(q, 2, m < 0 ? pos : neg); } }
@inline function pair(row: i32, x: f64, hi0: f64, hi1: f64, lo0: f64, lo1: f64, pos: f64, neg: f64): void { give(row, gs == 0 ? 0 : gs * (-share(x, hi0, hi1) * pos + share(-x, lo0, lo1) * neg), pos, neg); }
@inline function off(x: f64): void { ends += x * x; s(SHARES, nShare++, x); }
function back(d: i32, x: f64): f64 { if (d === 1 && (part === 2 || asCost)) return (shareOf(x, M.SPINE + 2) - shareOf(T.upTo(x, T.trunkEnd(1)), M.SPINE + 2)) * strong(T.TEX) + (part === 2 ? 0 : T.trunkMoment(1, T.upTo(x, T.trunkEnd(1)))); if (part === 0) return T.trunkMoment(d, x); const w = T.backWithin(d, x); return part === 1 ? w : T.trunkMoment(d, x) - w; }
// known: `passive` was asked for the same pose with part = within: its ends of the ranges and its legs are taken over
export function passive(legs: f64, assumed: f64, which: i32, costs: bool, known: bool): void {
  ls = legs; gs = assumed; part = which; asCost = costs; nPM = 0; if (!known) { nShare = 0; ends = 0; }
  for (let i = 2; i < 4; i++) if (hasAng(i)) {
    const a = an(i), h = g(a, 0), k = g(a, 3), d = g(a, 5), r = 11 + 6 * (i - 2), Q = LEGS + <usize>(24 * (i - 2)); if (part === 1 || (part === 2 && !known)) { T.silderWithin(h, k, d); s(Q, 0, T.hipM); s(Q, 1, T.kneeM); s(Q, 2, T.ankleM); } if (part !== 1) T.silderLeg(h, k, d);
    let x = T.hipM, y = T.kneeM, z = T.ankleM; if (part === 2) { x -= g(Q, 0); y -= g(Q, 1); z -= g(Q, 2); } legBounds(a, 0); memory.copy(H1, HI, 64); memory.copy(L1, LO, 64); legBounds(a, 1);
    give(r, ls * x, strong(T.HF), strong(T.HE)); give(r + 3, ls * y, strong(T.KNF), strong(T.KNE)); give(r + 4, ls * z - gs * shareOf(-d, M.ANKLE + 4) * strong(T.APL), strong(T.APL), strong(T.ADO));
    pair(r + 1, g(a, 1), g(H1, 1), g(HI, 1), g(L1, 1), g(LO, 1), strong(T.HAB), strong(T.HAD)); pair(r + 2, g(a, 2), g(H1, 2), g(HI, 2), g(L1, 2), g(LO, 2), strong(T.HIR), strong(T.HER));
    if (part !== 2) give(r + 5, ls * T.twist(g(a, 4), k), strong(T.TURN), strong(T.TURN)); if (known) continue; // (no moment beyond the measured turn: the end of the range costs below)
    const kk = Math.min(1, k / 90); off(share(g(a, 4), cb(M.KNEE + 2) * kk + cb(M.ANKLE + 6), cb(M.KNEE + 3) * kk + cb(M.ANKLE + 7))); off(share(-g(a, 4), cb(M.KNEE + 4) * kk + cb(M.YAW_OUT), cb(M.KNEE + 5) * kk + cb(M.YAW_OUT + 1))); // (the shin only turns with a bent knee)
  }
  for (let i = 0; i < 2; i++) if (hasAng(i)) {
    const a = an(i), sh = shoulderShare(shoulderOut(g(a, 0), g(a, 1), g(a, 2), g(a, 3))), w = shoulderTurn(g(a, 0), g(a, 1), g(a, 2), g(a, 3)); give(5 + 4 * i, gs == 0 ? 0 : gs * sh * w * (w < 0 ? strong(T.SIR) : strong(T.SER)), strong(T.SIR), strong(T.SER)); if (known) continue; // (the angles count rotation + = outward, the loads + = inward)
    off(sh * (1 - w * w)); off(0); off(T.elbowShare(g(a, 4))); off(shareOf(g(a, 5), M.FOREARM)); off(shareOf(-g(a, 5), M.FOREARM + 2)); for (let k = 0; k < 2; k++) { off(shareOf(g(a, 6 + k), M.WRIST + 4 * k)); off(shareOf(-g(a, 6 + k), M.WRIST + 4 * k + 2)); }
  }
  if (spineOn) { const f = sp(0), l = sp(1), r = sp(2); give(0, ls * (back(1, -f) - back(0, f)), strong(T.TFL), strong(T.TEX)); give(1, ls * (back(2, -l) - back(2, l)), strong(T.TLA), strong(T.TLA)); give(2, ls * (back(3, r) - back(3, -r)), strong(T.TRO), strong(T.TRO)); }
  s(RES, R_NPM, nPM); s(RES, R_NSHARE, nShare); s(RES, R_DISCOMFORT, ends);
}

// ---- Goldfarb & Idnani 1983: min ½ yᵀHy + g·y with c·y ≥ e (H N × N, positive definite) → y, or false = no solution ----
const LL = memory.data(8 * 13 * 13), GN = memory.data(8 * 13), ZN = memory.data(8 * 13), RR = memory.data(8 * 16), AI = memory.data(4 * 16), AU = memory.data(8 * 16), AG = memory.data(8 * 16 * 13), ON = memory.data(128), DM = memory.data(8 * 16 * 17);
@inline function solveL(N: i32, z: usize): void { for (let i = 0; i < N; i++) { let x = g(z, i); for (let k = 0; k < i; k++) x -= g(LL, i * N + k) * g(z, k); s(z, i, x / g(LL, i * N + i)); } for (let i = N - 1; i >= 0; i--) { let x = g(z, i); for (let k = i + 1; k < N; k++) x -= g(LL, k * N + i) * g(z, k); s(z, i, x / g(LL, i * N + i)); } }
function solveQP(N: i32, H: usize, c: usize, m: i32, C: usize, e: usize, y: usize): bool {
  for (let i = 0; i < N; i++) for (let j = 0; j <= i; j++) { let x = g(H, i * N + j); for (let k = 0; k < j; k++) x -= g(LL, i * N + k) * g(LL, j * N + k); s(LL, i * N + j, i === j ? Math.sqrt(Math.max(x, 1e-18)) : x / g(LL, j * N + j)); }
  for (let i = 0; i < N; i++) s(y, i, -g(c, i)); solveL(N, y); let q = 0; memory.fill(ON, 0, m); const row: usize = <usize>N << 3;
  for (let outer = 0; outer < 200; outer++) {
    let worst = -1e-10, wi = -1, o = C; for (let i = 0; i < m; i++, o += row) { if (load<u8>(ON + i)) continue; let x = 0.0; for (let k = 0; k < N; k++) x += g(o, k) * g(y, k); x -= g(e, i); if (x < worst) { worst = x; wi = i; } }
    if (wi < 0) return true; const w = C + row * wi; let pp = 0.0, pg = 0.0, up = 0.0; memory.copy(GN, w, row); solveL(N, GN); for (let k = 0; k < N; k++) { pp += g(w, k) * g(w, k); pg += g(w, k) * g(GN, k); }
    for (let inner = 0; inner < 100; inner++) {
      if (q) { const R = q + 1; for (let i = 0; i < q; i++) { const ci = C + row * load<i32>(AI + (<usize>i << 2)); for (let j = 0; j < q; j++) { const a = AG + row * j; let x = 0.0; for (let k = 0; k < N; k++) x += g(ci, k) * g(a, k); s(DM, i * R + j, x); } let x = 0.0; for (let k = 0; k < N; k++) x += g(ci, k) * g(GN, k); s(DM, i * R + q, x); } solveDense(q); }
      memory.copy(ZN, GN, row); for (let i = 0; i < q; i++) { const r = g(RR, i), a = AG + row * i; for (let k = 0; k < N; k++) s(ZN, k, g(ZN, k) - r * g(a, k)); }
      let t1 = Infinity, drop = -1; for (let i = 0; i < q; i++) if (g(RR, i) > 1e-11) { const t = g(AU, i) / g(RR, i); if (t < t1) { t1 = t; drop = i; } }
      let zn = 0.0, x = 0.0; for (let k = 0; k < N; k++) { zn += g(ZN, k) * g(w, k); x += g(w, k) * g(y, k); } const full = zn > 1e-10 * pg && pp > 0, t2 = full ? -(x - g(e, wi)) / zn : Infinity; if (!full && t1 == Infinity) return false;
      const t = Math.min(t1, t2); if (full) for (let k = 0; k < N; k++) s(y, k, g(y, k) + t * g(ZN, k)); for (let i = 0; i < q; i++) s(AU, i, g(AU, i) - t * g(RR, i)); up += t;
      if (t == t2) { store<i32>(AI + (<usize>q << 2), wi); s(AU, q, up); store<u8>(ON + wi, 1); memory.copy(AG + row * q, GN, row); q++; break; }
      store<u8>(ON + load<i32>(AI + (<usize>drop << 2)), 0); q--; for (let i = drop; i < q; i++) { store<i32>(AI + (<usize>i << 2), load<i32>(AI + (<usize>(i + 1) << 2))); s(AU, i, g(AU, i + 1)); memory.copy(AG + row * i, AG + row * (i + 1), row); }
    }
  }
  return false;
}
function solveDense(q: i32): void { // elimination with partial pivoting of the q × (q + 1) numbers in DM → RR
  const R = q + 1; for (let c = 0; c < q; c++) { let p = c; for (let k = c + 1; k < q; k++) if (Math.abs(g(DM, k * R + c)) > Math.abs(g(DM, p * R + c))) p = k; if (p !== c) for (let j = 0; j < R; j++) { const x = g(DM, c * R + j); s(DM, c * R + j, g(DM, p * R + j)); s(DM, p * R + j, x); }
    let d = g(DM, c * R + c); if (d == 0 || d != d) d = 1e-300; for (let k = c + 1; k < q; k++) { const f = g(DM, k * R + c) / d; if (f != 0 && f == f) for (let j = c; j < R; j++) s(DM, k * R + j, g(DM, k * R + j) - f * g(DM, c * R + j)); } }
  for (let k = q - 1; k >= 0; k--) { let v = g(DM, k * R + q); for (let j = k + 1; j < q; j++) v -= g(DM, k * R + j) * g(RR, j); let d = g(DM, k * R + k); if (d == 0 || d != d) d = 1e-300; s(RR, k, v / d); }
}

// ---- piecewise quadratic minimum over y of the rows: solve for the signs of now, until they stay ---- Nothing is remembered between two poses
const YY = memory.data(8 * 13), YT = memory.data(8 * 13), YD = memory.data(8 * 13), TN = memory.data(8 * NR), TD = memory.data(8 * NR), W0 = memory.data(8 * NR), W1 = memory.data(8 * NR), SG = memory.data(NR), HQ = memory.data(8 * 13 * 13), GQ = memory.data(8 * 13);
@inline function rowsAt(N: i32, y: usize, out: usize): void { let o = RA; for (let r = 0; r < NA; r++, o += <usize>N << 3) { let x = g(RB, r); for (let i = 0; i < N; i++) x += g(o, i) * g(y, i); s(out, r, x); } }
@inline function used(t: f64, r: i32): f64 { return t >= 0 ? t / g(M0, r) : t / g(M1, r); } @inline function low(t: f64): u8 { return t >= 0 ? 0 : 1; }
function valueAt(N: i32, H: usize, c: usize, y: usize, t: usize): f64 { let x = 0.0; for (let i = 0; i < N; i++) { x += 2 * g(c, i) * g(y, i); for (let j = 0; j < N; j++) x += g(H, i * N + j) * g(y, i) * g(y, j); } for (let r = 0; r < NA; r++) { const u = used(g(t, r), r); x += u * u; } return x; }
function slopeAt(c0: f64, c1: f64, t: f64): f64 { let o = c0 + t * c1; for (let r = 0; r < NA; r++) { const x = g(TT, r) + t * g(TD, r); o += x * g(TD, r) * (x >= 0 ? g(W0, r) : g(W1, r)); } return o; }
function minimise(N: i32, H: usize, c: usize, m: i32, C: usize, e: usize): bool { // → y in YY, the loads there in TT
  for (let r = 0; r < NA; r++) { const a = g(M0, r), b = g(M1, r); s(W0, r, 1 / (a * a)); s(W1, r, 1 / (b * b)); store<u8>(SG + r, low(g(RB, r))); } let found = false, best = Infinity; const row: usize = <usize>N << 3;
  for (let it = 0; it < MOST_SIGNS; it++) {
    memory.copy(HQ, H, row * N); memory.copy(GQ, c, row); let o = RA;
    for (let r = 0; r < NA; r++, o += row) { const w = load<u8>(SG + r) ? g(W1, r) : g(W0, r); for (let i = 0; i < N; i++) { const wa = w * g(o, i); if (wa == 0) continue; s(GQ, i, g(GQ, i) + wa * g(RB, r)); const h = HQ + row * i; for (let j = 0; j <= i; j++) s(h, j, g(h, j) + wa * g(o, j)); } } // (only the lower half: that is all solveQP reads)
    if (!solveQP(N, HQ, GQ, m, C, e, YT)) return found; // (the limits do not depend on the signs: this only happens in the first round)
    rowsAt(N, YT, TN); let same = true; for (let r = 0; r < NA; r++) if (low(g(TN, r)) !== load<u8>(SG + r)) { same = false; break; }
    if (!found) { found = true; memory.copy(YY, YT, row); memory.copy(TT, TN, <usize>NA << 3); if (same) return true; best = valueAt(N, H, c, YY, TT); }
    else {
      let t = 1.0, c0 = 0.0, c1 = 0.0; for (let i = 0; i < N; i++) s(YD, i, g(YT, i) - g(YY, i)); for (let r = 0; r < NA; r++) s(TD, r, g(TN, r) - g(TT, r));
      for (let i = 0; i < N; i++) { let h0 = g(c, i), h1 = 0.0; for (let j = 0; j < N; j++) { h0 += g(H, i * N + j) * g(YY, j); h1 += g(H, i * N + j) * g(YD, j); } c0 += h0 * g(YD, i); c1 += h1 * g(YD, i); }
      if (slopeAt(c0, c1, 1) > 0) { let lo = 0.0, hi = 1.0; for (let k = 0; k < 40; k++) { t = (lo + hi) / 2; if (slopeAt(c0, c1, t) > 0) hi = t; else lo = t; } t = lo; } // the minimum on the segment lies before the target
      for (let i = 0; i < N; i++) s(YT, i, g(YY, i) + t * g(YD, i)); rowsAt(N, YT, TN); const v = valueAt(N, H, c, YT, TN); if (!(v < best - 1e-13)) return true; memory.copy(YY, YT, row); memory.copy(TT, TN, <usize>NA << 3); best = v;
    }
    if (same) return true; for (let r = 0; r < NA; r++) store<u8>(SG + r, low(g(TT, r))); // (the quadratic that was solved is the true cost at its own minimum)
  }
  return found;
}
// How much every limit has to give way: the smallest slack (body weights, at a high price) with c·y + slack ≥ e + room. near = the division it has to stay closest to; 0 = the one with the least cost → YN, slack or NaN
const SH = memory.data(8 * 13 * 13), SR = memory.data(8 * 13), SC = memory.data(8 * 76 * 13), SE = memory.data(8 * 76), YN = memory.data(8 * 13);
function loosen(near: usize, dx: f64, dz: f64, room: f64): f64 {
  const m = <i32>cf(F_M) + soleRows, N = n + 1; memory.fill(SH, 0, <usize>(8 * N * N)); for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) s(SH, i * N + j, near ? (i === j ? 1.0 : 0.0) : G(HH + i * n + j)); s(SR, i, near ? -g(near, i) : cf(F_GU + i) + dx * G(GX + i) + dz * G(GZ + i)); } s(SH, n * N + n, 1); s(SR, n, SLACK_PRICE);
  for (let i = 0; i < m; i++) { for (let k = 0; k < n; k++) s(SC, i * N + k, G(IQ + i * n + k)); s(SC, i * N + n, 1); s(SE, i, G(EU + i) + dx * G(EX + i) + dz * G(EZ + i) + room); } for (let k = 0; k < n; k++) s(SC, m * N + k, 0); s(SC, m * N + n, 1); s(SE, m, 0);
  if (near) return solveQP(N, SH, SR, m + 1, SC, SE, YN) ? Math.max(0, g(YN, n)) : NaN; for (let r = NR - 1; r >= 0; r--) { s(RA, r * N + n, 0); for (let k = n - 1; k >= 0; k--) s(RA, r * N + k, g(RA, r * n + k)); } if (!minimise(N, SH, SR, m + 1, SC, SE)) return NaN; memory.copy(YN, YY, <usize>N << 3); return Math.max(0, g(YY, n)); // (the same rows with one more unknown)
}
export function looser(room: f64): f64 { n = <i32>cf(F_N); const x = loosen(P(YS), G(OC) - G(OO), G(OC + 2) - G(OO + 2), room); memory.copy(P(Y2), YN, <usize>n << 3); return x; } // for the slopes (poseSlopes.js): the division nearest to the one they start from

// flags: 1 elastic (when nothing balances: with how much slack it would) · 2 curves (strength by angle) · 4 tendons as in WAY · 8 any two axes for the shoulder · 16 is there a division with every joint within its strength?
export function loads(flags: i32, weight: f64): i32 {
  W = weight; n = <i32>cf(F_N); nf = <i32>cf(F_NF); soles(n, nf, <i32>cf(F_M), CF + (F_FU << 3)); const m = <i32>cf(F_M) + soleRows, dx = COM.x - G(OO), dz = COM.z - G(OO + 2), elastic = (flags & 1) !== 0; if (!AN) AN = PS + (M.O_ANG << 3);
  for (let i = 0, k = <i32>cf(F_MUST); i < k; i++) { const b = CF + <usize>(8 * (F_MUSTS + 3 * i)); if (Math.abs(g(b, 0) + dx * g(b, 1) + dz * g(b, 2)) > 1e-7) return 0; } for (let i = 0, k = <i32>cf(F_NEVER); i < k; i++) { const b = CF + <usize>(8 * (F_NEVERS + 3 * i)); if (g(b, 0) + dx * g(b, 1) + dz * g(b, 2) > 1e-9) return 0; } // no forces at these points can balance
  for (let k = 0; k < nf; k++) s(F0, k, cf(F_FU + k) + dx * G(FX + k) + dz * G(FZ + k)); for (let i = 0; i < n; i++) s(G0, i, cf(F_GU + i) + dx * G(GX + i) + dz * G(GZ + i)); for (let i = 0; i < m; i++) s(E0, i, G(EU + i) + dx * G(EX + i) + dz * G(EZ + i));
  jointRows((flags & 2) !== 0, (flags & 8) !== 0); if (flags & 4) { passive(g(WAY, W_LEGS), g(WAY, W_ASSUMED), <i32>g(WAY, W_PART), false, false); for (let i = 0; i < nPM; i++) { const q = PM + <usize>(24 * i), r = <i32>g(q, 0); s(RB, r, g(RB, r) - g(q, 1) / W); } } // muscle = needed − passive
  let slack = 0.0, missed = false; if (!minimise(n, P(HH), G0, m, P(IQ), E0)) { if (!elastic) return 0; slack = loosen(0, dx, dz, 0); if (slack != slack) return 0; missed = true; }
  else if (elastic) { let least = Infinity; for (let i = 0; i < m; i++) { let x = -g(E0, i); for (let k = 0; k < n; k++) x += G(IQ + i * n + k) * g(YY, k); if (x < least) least = x; } if (least < INSIDE) { slack = loosen(YY, dx, dz, INSIDE); if (slack != slack) slack = 0; } }
  for (let i = 0; i < n; i++) for (let k = 0; k < nf; k++) s(F0, k, g(F0, k) + g(YY, i) * G(ZZ + i * nf + k));
  let j = 0.0, h = 0.0, most = 0.0; for (let q = 0, N = <i32>cf(F_NC); q < N; q++) { const f = G(CH + q); if (f != 0) { const a = g(F0, 3 * q), b = g(F0, 3 * q + 1), c = g(F0, 3 * q + 2), k = W / f; h += (a * a + b * b + c * c) * (k * k); } } for (let r = 0; r < NA; r++) { const u = used(g(TT, r), r); j += u * u; most = Math.max(most, Math.abs(u)); }
  s(RES, R_EFFORT, j + h); s(RES, R_JOINTS, j); s(RES, R_HANDS, h); s(RES, R_SLACK, slack); s(RES, R_MISSED, missed ? 1 : 0); s(RES, R_UNBALANCE, missed ? slack : slack - INSIDE); s(RES, R_WEAK, 0); s(RES, R_W, W); if (!(flags & 4)) s(RES, R_DISCOMFORT, 0);
  if ((flags & 16) && most > 1) { // more than 100 % somewhere
    memory.copy(TK, TT, 8 * NR); memory.copy(SC, P(IQ), <usize>(8 * m * n)); memory.copy(SE, E0, <usize>m << 3); let i = m; for (let r = 0; r < NA; r++) { const A = RA + <usize>(8 * r * n); let l = 0.0; for (let k = 0; k < n; k++) l += g(A, k) * g(A, k); l = Math.sqrt(l);
      for (let t = -1; t < 2; t += 2) { const e = t < 0 ? g(RB, r) - g(M0, r) : -g(M1, r) - g(RB, r); for (let k = 0; k < n; k++) s(SC, i * n + k, l > 1e-12 ? <f64>t * g(A, k) / l : 0); s(SE, i++, l > 1e-12 ? e / l : e > 1e-9 ? e : -1); } } if (!minimise(n, P(HH), G0, i, SC, SE)) s(RES, R_WEAK, 1); memory.copy(TT, TK, 8 * NR);
  }
  return 1;
}
const TK = memory.data(8 * NR);

// ---- the whole cost of a stance (stanceCost.js evaluate) ---- flags as `loads` · the pose in PS, its limits already looked at
let nU = 0; @inline function push(x: f64): void { s(U, nU++, x); }
export function neckOnly(): void { nU = 0; neck(); }
function neck(): void { // moment of the weight of the head about the base of the neck and the ends of its range (stanceCost.js neckCost) → RES, 9 numbers behind U
  const h = at(SEG_C, 3), k = psv(M.O_NECK), a = V(0), w = V(1), q = V(2), C = M.O_CHEST, N = M.NECKMAX, A = M.O_NECKANG; sub(a, h, k); w.set(0, g(SEG_M, 3) * 9.81, 0); cross(q, a, w); const f = -dot(q, psv(C)), l = dot(q, psv(C + 6)), r = dot(q, psv(C + 3)), x = f / (f > 0 ? bd(N + 1) : bd(N)), y = l / bd(N + 2), z = r / bd(N + 3); push(x); push(y); push(z); let e = 0.0;
  for (let i = 0; i < 6; i++) { const u = shareOf((i & 1 ? -1.0 : 1.0) * ps(A + (i >> 1)), M.NECK + (i < 2 ? 2 * i : i < 4 ? 4 : 6)); e += u * u; push(u); } const m = x * x + y * y + z * z; s(RES, R_NECKMOMENT, m); s(RES, R_NECKENDS, e); s(RES, R_NECK, m + e); s(RES, R_NM, f); s(RES, R_NM + 1, l); s(RES, R_NM + 2, r); s(RES, R_NU, x); s(RES, R_NU + 1, y); s(RES, R_NU + 2, z);
}
@inline function two(a: f64, b: f64, e: f64): f64 { push(a); push(b); return e + (a * a + b * b); }
function begin(flags: i32): void { masses(); spineOn = true; if (flags & 1) held(); else AN = PS + (M.O_ANG << 3); }
export function evaluate(flags: i32): i32 {
  begin(flags); if (!loads(flags, massAll * 9.81)) return 0;
  nU = 0; for (let r = 0; r < NA; r++) push(used(g(TT, r), r)); for (let q = 0, N = <i32>cf(F_NC); q < N; q++) { const f = G(CH + q); if (f != 0) for (let k = 0; k < 3; k++) push(g(F0, 3 * q + k) * W / f); }
  rest(flags); return 1;
}
// the forces come from somewhere else (a body in motion, fastStatics.js): their cost and the first `count` numbers of U
export function others(flags: i32, effort: f64, count: i32): void { begin(flags); s(RES, R_DISCOMFORT, 0); if (flags & 4) passive(g(WAY, W_LEGS), g(WAY, W_ASSUMED), <i32>g(WAY, W_PART), false, false); s(RES, R_EFFORT, effort); nU = count; rest(flags); }
// more friction and stronger hands than there are (stanceCost.js RELAX): the contacts were made for it
export function relaxed(): i32 { AN = PS + (M.O_ANG << 3); return loads(2, massAll * 9.81); }
// a body that is not made by the kernel (flatStatics.js, passive.js): its masses, places and angles were written, spine = with angles of the back
export function given(mass: f64, spine: bool): void { setMass(mass); AN = PS + (M.O_ANG << 3); spineOn = spine; }
export function silder(h: f64, k: f64, d: f64, within: bool): void { if (within) T.silderWithin(h, k, d); else T.silderLeg(h, k, d); s(PM, 0, T.hipM); s(PM, 1, T.kneeM); s(PM, 2, T.ankleM); }
function rest(flags: i32): void {
  let e = g(RES, R_DISCOMFORT), stretch = 0.0; const c = <i32>g(WAY, W_COSTS), carries = (flags & 4) !== 0;
  if (c) { const p = <i32>g(WAY, W_PART2); passive(g(WAY, W_LEGS), g(WAY, W_ASSUMED2), p, c === 2, carries && p === 2); e = ends; for (let i = 0; i < nPM; i++) { const q = PM + <usize>(24 * i), x = g(q, 1) / g(q, 2); stretch += x * x; } } if (c || carries) for (let i = 0; i < nShare; i++) push(g(SHARES, i)); if (c) for (let i = 0; i < nPM; i++) { const q = PM + <usize>(24 * i); push(g(q, 1) / g(q, 2)); }
  for (let i = 2; i < 4; i++) if (hasAng(i)) { const x = ps(M.O_ANG + 9 * i + 6); e = two(shareOf(x, M.TILT), shareOf(-x, M.TILT + 2), e); } for (let i = 0; i < 2; i++) if (pb(M.HOOKED + i) != 0) { const x = ps(M.O_ANG + 9 * i + 6); e = two(shareOf(-x, M.HOOKW), shareOf(x, M.HOOKW + 2), e); }
  const t = Math.min(1, ps(M.O_SHIFT)) / cb(M.SHIFT_UNIT), shift = cb(M.SHIFT) * (t * t); if (pb(M.HASNECKCOST) != 0 && bd(M.HASNECK) != 0) neck(); else s(RES, R_NECK, 0); push(Math.sqrt(shift));
  s(RES, R_ENDS, e); s(RES, R_STRETCH, stretch); s(RES, R_SHIFT, shift); s(RES, R_COUNT, nU); s(RES, R_COST, g(RES, R_EFFORT) + e + stretch + g(RES, R_NECK) + shift);
}
