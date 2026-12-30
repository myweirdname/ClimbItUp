// Slopes of everything that only depends on the joint angles of one limb or of the back: limits, tendons, ends of range, strength curves (used by slopes.ts).
//   The values are those of limits.ts / tissue.ts for the same angles. Few numbers go in (at most 9), so their slopes are central differences on this small piece alone; angles that never meet in one answer are moved together.
import { g, s, tan, cos, sin, asin } from "./mem";
import { cb, SPINE, SHOULDER, ELBOW, FOREARM, WRIST, HIP, KNEE, ANKLE, TILT, SLR, LITHE, ELBOW_END, HOLLOW, ZERO, YAW_OUT, bd, D } from "./data";
import * as T from "./tissue";
import { strong, c01, share, shareOf, silderLeg, silderWithin, legCurve, backWithin, backBeyond } from "./tissue";

export const LEG_CURVE = 13, LEG_WITHIN = 19, LEG_COST = 23, LEG_SHARE = 28, LEG_TILT = 30, LEG_N = 32, LEG_LIM = 13; // limits first (order: names in kernelData.js) · curve: hip flex, ext, knee flex, ext, ankle plantar, dorsi · within: hip, knee, ankle (N·m) · cost: hip flex, knee, ankle, hip abd, hip rot (÷ maximum) · shares of the foot turn · of its tilt
export const ARM_CURVE = 12, ARM_COST = 14, ARM_SHARE = 15, ARM_N = 24, ARM_LIM = 12, BACK_N = 12, BACK_CURVE = 5, BACK_WITHIN = 6, BACK_COST = 9;
const ACROSS = 1 - cos(30 * D), COS75 = cos(75 * D), SQUARE = sin(10 * D); // (where the angles start to count less: pathLimits.js)
@inline function m2(p: i32, q: i32, t: f64, i: i32): f64 { const a = cb(p + i); return a + (cb(q + i) - a) * c01(t); }
@inline function pw3(x: f64, x0: f64, p0: i32, x1: f64, p1: i32, x2: f64, p2: i32, i: i32): f64 { return x <= x0 ? cb(p0 + i) : x <= x1 ? m2(p0, p1, (x - x0) / (x1 - x0), i) : x <= x2 ? m2(p1, p2, (x - x1) / (x2 - x1), i) : cb(p2 + i); }
const SH = SHOULDER;
@inline export function rotHi(e: f64, i: i32): f64 { return pw3(e, 30, SH, 90, SH + 2, 120, SH + 4, i); } @inline export function rotLo(e: f64, i: i32): f64 { return pw3(e, 30, SH + 6, 90, SH + 8, 150, SH + 10, i); }
@inline export function behindHi(e: f64, i: i32): f64 { return pw3(e, 60, SH + 12, 90, SH + 14, 150, SH + 16, i); } @inline export function crossHi(e: f64, i: i32): f64 { return e <= 100 ? cb(SH + 18 + i) : e <= 150 ? m2(SH + 18, SH + 20, (e - 100) / (150 - 100), i) : cb(SH + 20 + i); }
// THE ARM BEHIND THE BODY. `behind` (arcsine) folds back: an arm that goes on past straight back, to behind the spine, reads 45 again, and `cross` was only meant for an arm in front of the chest. Two ends that were never
// looked at together let the upper arm go 130-140 degrees round. Here an arm that is both behind and across counts by its whole angle from the long axis, against the same end: no new number.
// THE SHOULDER JOINT ITSELF (SIDE): how far the upper arm is behind the plane of the shoulder blade. Her shoulder blade and collarbone do not move, so the joint may not do what in people the two do together.
// The blade lies BLADE degrees turned inward from sideways: 28 (arm out sideways) to 35 (raised), bone pins, 12 people (Ludewig et al. 2009, doi 10.2106/JBJS.G.01483); middle.
// The joint alone goes to 47-57: passive end in specimens about 57 (Mihata et al. 2015, doi 10.1177/0363546515582025), 49 left of 48 behind the chest with the blade fully back (Fleisig et al. 2023; PMC11784273); middle.
// Behind the chest that is 21 degrees at shoulder height, 29 at 60 and 120 high, and nothing new for an arm that goes straight back low along the body. The same numbers: anatomy.js
const SIDE = true, BLADE = 31.5, JOINT_END = 52.0, BLADE_F = cos(BLADE * D), BLADE_S = sin(BLADE * D);
@inline function whole(b: f64, across: f64): f64 { return b > 0 && across > 0 ? asin(Math.min(1, Math.sqrt(b * b + across * across))) / D : asin(Math.max(-1, Math.min(1, b))) / D; }
export function behindOver(behind: f64, across: f64, end: f64): f64 { // degrees past the end
  const b = sin(behind * D), c = sin(across * D), own = whole(b, c) - end; return SIDE ? Math.max(own, whole(b * BLADE_F - c * BLADE_S, c * BLADE_F + b * BLADE_S) - JOINT_END) : own;
}
@inline export function turned(x: f64, lo: f64, hi: f64): f64 { const mid = (hi - lo) / 2; return x - 360 * Math.round((x - mid) / 360); } @inline export function hold(x: f64, lo: f64, hi: f64): f64 { return Math.max(-lo, Math.min(hi, x)); }

// NEAR ITS ENDS THE HIP HAS LITTLE LEFT FOR ANYTHING ELSE: spreading and turning shrink there together (anatomy.js hipRoom: source and numbers). 1 between hanging straight and bent 90°
@inline function hipSpan(f: f64): f64 { const lo = cb(LITHE + 15), hi = cb(LITHE + 16), u = (2 * f - lo - hi) / (hi - lo); return Math.max(0.05, 1 - u * u); }
@inline export function hipRoom(f: f64): f64 { return f > 90 ? Math.sqrt(hipSpan(f) / hipSpan(90)) : f < 0 ? Math.sqrt(hipSpan(f) / hipSpan(0)) : 1; }
// A thigh across the body can hardly turn outward (anatomy.js hipAcross: source): factor on the end of the outward turn, end = how far across it can go
@inline export function hipAcross(abd: f64, end: f64): f64 { const x = Math.max(0, -abd) / end; return Math.sqrt(Math.max(0.05, 1 - x * x)); }
export const LO = memory.data(8 * 8), HI = memory.data(8 * 8); const WT = memory.data(8 * 8), HA = memory.data(8 * 9), AQ = memory.data(8 * 9);
export function legBounds(a: usize, i: i32): void { // end of the range: i = 0 norm, 1 extreme → LO, HI
  const t = g(a, 0) / 90, kb = Math.max(0, g(a, 3)), k = Math.min(1, kb / 90), r = hipRoom(g(a, 0));
  s(HI, 0, Math.min(cb(HIP + i), cb(HIP + 4 + i) + cb(SLR) * kb)); s(LO, 0, cb(HIP + 2 + i)); s(HI, 1, r * m2(HIP + 6, HIP + 8, t, i)); s(LO, 1, r * m2(HIP + 10, HIP + 12, t, i)); s(HI, 2, r * m2(HIP + 14, HIP + 16, t, i)); s(LO, 2, r * m2(HIP + 18, HIP + 20, t, i));
  s(HI, 3, cb(KNEE + i)); s(LO, 3, Infinity); s(HI, 5, m2(ANKLE, ANKLE + 2, kb / 20, i)); s(LO, 5, cb(ANKLE + 4 + i)); s(HI, 4, cb(KNEE + 2 + i) * k + cb(ANKLE + 6 + i)); s(LO, 4, cb(KNEE + 4 + i) * k + cb(YAW_OUT + i));
}
// the ends as limits: with the outward turn of a crossing thigh cut short. Not in the cost and not in lithe.ts: there the ends of legBounds count
@inline function legEnds(a: usize): void { legBounds(a, 1); s(LO, 2, g(LO, 2) * hipAcross(g(a, 1), g(LO, 1))); }
@inline function yawEnds(x: f64): void { const k = Math.min(1, x / 90); s(HI, 4, cb(KNEE + 3) * k + cb(ANKLE + 7)); s(LO, 4, cb(KNEE + 5) * k + cb(YAW_OUT + 1)); }
let elastic = false, nth = 0;
@inline function over(m: f64, p: f64, n: f64): f64 { return m / (m < 0 ? p : n); }
// steady() of pathLimits.js: the angles of a limb that breaks one of its limits, without jumps → q, with the ends in LO, HI and how much each angle still counts in WT; then those angles held at the end of the range. false = no limit broken, q not written
function legTurned(a: usize, q: usize): bool {
  legEnds(a); yawEnds(g(a, 3)); let broken = false; for (let k = 0; k < 6; k++) if (g(a, k) > g(HI, k) || -g(a, k) > g(LO, k)) broken = true; if (!broken) return false; for (let k = 0; k < 8; k++) s(WT, k, 1);
  memory.copy(q, a, 72); if (Math.abs(g(q, 1)) > 90) { s(q, 1, (g(q, 1) > 0 ? 180.0 : -180.0) - g(q, 1)); s(q, 0, g(q, 0) - 180); s(q, 2, g(q, 2) - 180); } s(q, 0, turned(g(q, 0), cb(HIP + 3), cb(HIP + 1))); const side = Math.min(1, cos(g(q, 1) * D) / COS75); s(WT, 0, side); s(WT, 2, side);
  legEnds(q); if (side < 1) { s(HI, 1, side * g(HI, 1) + (1 - side) * cb(HIP + 9)); s(LO, 1, side * g(LO, 1) + (1 - side) * cb(HIP + 13)); }
  yawEnds(g(q, 3)); s(q, 0, turned(g(q, 0), g(LO, 0), g(HI, 0))); s(q, 2, turned(g(q, 2), g(LO, 2), g(HI, 2))); s(q, 5, turned(g(q, 5), g(LO, 5), g(HI, 5))); s(q, 4, turned(g(q, 4), g(LO, 4), g(HI, 4))); return true;
}
function legHeld(q: usize): void { for (let k = 0; k < 6; k++) { const lo = k === 3 ? 0.0 : g(LO, k), hi = g(HI, k), mid = (hi - lo) / 2; s(q, k, mid + g(WT, k) * (hold(g(q, k), lo, hi) - mid)); } }
export function steadyLeg(a: usize, q: usize): void { if (legTurned(a, q)) legHeld(q); }
function legTerms(a: usize, out: usize): bool {
  let q = a; for (let k = 0; k < 8; k++) s(WT, k, 1); const broken = elastic && legTurned(a, HA); if (broken) q = HA; else { legEnds(a); yawEnds(g(a, 3)); }
  const w0 = g(WT, 0), w2 = g(WT, 2); s(out, 0, w0 * (g(q, 0) - g(HI, 0)) / 100); s(out, 1, w0 * (-g(q, 0) - g(LO, 0)) / 100); s(out, 2, (g(q, 1) - g(HI, 1)) / 100); s(out, 3, (-g(q, 1) - g(LO, 1)) / 100); s(out, 4, w2 * (g(q, 2) - g(HI, 2)) / 100); s(out, 5, w2 * (-g(q, 2) - g(LO, 2)) / 100);
  s(out, 6, (g(q, 3) - g(HI, 3)) / 100); s(out, 7, (g(q, 5) - g(HI, 5)) / 100); s(out, 8, (-g(q, 5) - g(LO, 5)) / 100); s(out, 9, (g(q, 4) - g(HI, 4)) / 100); s(out, 10, (-g(q, 4) - g(LO, 4)) / 100); s(out, 11, (g(a, 6) - cb(TILT + 1)) / 100); s(out, 12, (-g(a, 6) - cb(TILT + 3)) / 100);
  if (broken) legHeld(q);
  const f = g(q, 0), k = g(q, 3), d = g(q, 5); s(out, 13, legCurve(0, f)); s(out, 14, legCurve(1, f)); s(out, 15, legCurve(2, k)); s(out, 16, legCurve(3, k)); s(out, 17, legCurve(4, d)); s(out, 18, legCurve(5, d));
  silderWithin(f, k, d); const wh = T.hipM, wk = T.kneeM, wa = T.ankleM; silderLeg(f, k, d); s(out, 19, wh); s(out, 20, wk); s(out, 21, wa);
  legBounds(q, 1); const h1 = g(HI, 1), l1 = g(LO, 1), h2 = g(HI, 2), l2 = g(LO, 2); legBounds(q, 0);
  s(out, 22, T.twist(g(q, 4), k));
  s(out, 23, over(T.hipM - wh, strong(T.HF), strong(T.HE))); s(out, 24, over(T.kneeM - wk, strong(T.KNF), strong(T.KNE))); s(out, 25, over(T.ankleM - wa - shareOf(-d, ANKLE + 4) * strong(T.APL), strong(T.APL), strong(T.ADO)));
  s(out, 26, over(-share(g(q, 1), g(HI, 1), h1) * strong(T.HAB) + share(-g(q, 1), g(LO, 1), l1) * strong(T.HAD), strong(T.HAB), strong(T.HAD))); s(out, 27, over(-share(g(q, 2), g(HI, 2), h2) * strong(T.HIR) + share(-g(q, 2), g(LO, 2), l2) * strong(T.HER), strong(T.HIR), strong(T.HER)));
  const kk = Math.min(1, k / 90); s(out, 28, share(g(q, 4), cb(KNEE + 2) * kk + cb(ANKLE + 6), cb(KNEE + 3) * kk + cb(ANKLE + 7))); s(out, 29, share(-g(q, 4), cb(KNEE + 4) * kk + cb(YAW_OUT), cb(KNEE + 5) * kk + cb(YAW_OUT + 1)));
  s(out, 30, shareOf(g(a, 6), TILT)); s(out, 31, shareOf(-g(a, 6), TILT + 2)); return broken;
}
@inline function keep(q: usize, i: i32, lo: f64, hi: f64, w: f64): void { const mid = (hi - lo) / 2; s(q, i, mid + w * (hold(g(q, i), lo, hi) - mid)); }
let WR_ = 1.0, WF_ = 1.0, WD_ = 1.0; // how much the turn of the upper arm and the two angles of the wrist still count
function armTurned(a: usize, q: usize, n: i32, c: f64): bool { // c: see armTerms
  const e = g(a, 1), rh = rotHi(e, 1), rl = rotLo(e, 1), P1 = cb(FOREARM + 1), S1 = cb(FOREARM + 3), WF = cb(WRIST + 1), WE = cb(WRIST + 3), WR = cb(WRIST + 5), WU = cb(WRIST + 7);
  if (!(g(a, 3) > rh || -g(a, 3) > rl || g(a, 0) > behindHi(e, 1) || g(a, 2) > crossHi(e, 1) || g(a, 4) > cb(ELBOW + 1) || g(a, 5) > P1 || -g(a, 5) > S1 || g(a, 6) > WF || -g(a, 6) > WE || g(a, 7) > WR || -g(a, 7) > WU)) return false;
  memory.copy(q, a, 72); WR_ = Math.min(1, (1 + c) / ACROSS); const z = ZERO + 4 * n, f = (g(a, 6) + bd(z + 2)) * D, v = (g(a, 7) + bd(z + 3)) * D, tf = tan(f), tv = tan(v), along = 1 / Math.sqrt(1 + tf * tf + tv * tv); WF_ = Math.min(1, along / Math.abs(cos(f)) / SQUARE); WD_ = Math.min(1, along / Math.abs(cos(v)) / SQUARE);
  s(q, 3, turned(g(q, 3), rl, rh)); s(q, 5, turned(g(q, 5), S1, P1)); s(q, 6, turned(g(q, 6), WE, WF)); s(q, 7, turned(g(q, 7), WU, WR)); return true;
}
function armHeld(q: usize): void { const e = g(q, 1); keep(q, 3, rotLo(e, 1), rotHi(e, 1), WR_); keep(q, 0, 0, behindHi(e, 1), 1); keep(q, 2, 0, crossHi(e, 1), 1); keep(q, 4, 0, cb(ELBOW + 1), 1); keep(q, 5, cb(FOREARM + 3), cb(FOREARM + 1), 1); keep(q, 6, cb(WRIST + 3), cb(WRIST + 1), WF_); keep(q, 7, cb(WRIST + 7), cb(WRIST + 5), WD_); }
export function steadyArm(a: usize, q: usize, n: i32, c: f64): void { if (armTurned(a, q, n, c)) armHeld(q); }
function armTerms(a: usize, out: usize): bool { // [behind, elev, cross, rot, eflex, pro, wflex, wdev, c] · c = cosine between the upper arm and where it is in the T-pose
  const e = g(a, 1), rh = rotHi(e, 1), rl = rotLo(e, 1), bh = behindHi(e, 1), ch = crossHi(e, 1), E1 = cb(ELBOW + 1), P1 = cb(FOREARM + 1), S1 = cb(FOREARM + 3), WF = cb(WRIST + 1), WE = cb(WRIST + 3), WR = cb(WRIST + 5), WU = cb(WRIST + 7);
  let q = a; WR_ = 1; WF_ = 1; WD_ = 1; const broken = elastic && armTurned(a, AQ, nth, g(a, 8)), wr = WR_, wf = WF_, wd = WD_; if (broken) q = AQ;
  s(out, 0, wr * (g(q, 3) - rh) / 100); s(out, 1, wr * (-g(q, 3) - rl) / 100); s(out, 2, behindOver(g(q, 0), g(q, 2), bh) / 100); s(out, 3, (g(q, 2) - ch) / 100); s(out, 4, (g(q, 4) - E1) / 100); s(out, 5, (g(q, 5) - P1) / 100); s(out, 6, (-g(q, 5) - S1) / 100);
  s(out, 7, wf * (g(q, 6) - WF) / 100); s(out, 8, wf * (-g(q, 6) - WE) / 100); s(out, 9, wd * (g(q, 7) - WR) / 100); s(out, 10, wd * (-g(q, 7) - WU) / 100); s(out, 11, (g(a, 4) - cb(ELBOW_END)) / 100);
  if (broken) armHeld(q);
  s(out, 12, T.elbowFlexCurve(g(q, 4))); s(out, 13, T.elbowExtCurve(g(q, 4)));
  const ir = strong(T.SIR), er = strong(T.SER), m = -share(-g(q, 3), rotLo(e, 0), rl) * ir + share(g(q, 3), rotHi(e, 0), rh) * er; s(out, 14, m / (m < 0 ? ir : er));
  s(out, 15, share(g(q, 0), behindHi(e, 0), bh)); s(out, 16, share(g(q, 2), crossHi(e, 0), ch)); s(out, 17, T.elbowShare(g(q, 4))); s(out, 18, shareOf(g(q, 5), FOREARM)); s(out, 19, shareOf(-g(q, 5), FOREARM + 2)); s(out, 20, shareOf(g(q, 6), WRIST)); s(out, 21, shareOf(-g(q, 6), WRIST + 2)); s(out, 22, shareOf(g(q, 7), WRIST + 4)); s(out, 23, shareOf(-g(q, 7), WRIST + 6));
  return broken;
}
@inline export function twistEnd(flex: f64): f64 { return cb(SPINE + 7) * (1 - cb(HOLLOW) * Math.min(1, Math.max(0, -flex) / cb(SPINE + 3))); }
function backTerms(a: usize, out: usize): bool {
  let f = g(a, 0), l = g(a, 1), r = g(a, 2); const F = cb(SPINE + 1), E = cb(SPINE + 3), L = cb(SPINE + 5), R = cb(SPINE + 7);
  s(out, 0, (f - F) / 100); s(out, 1, (-f - E) / 100); s(out, 2, (Math.abs(l) - L) / 100); s(out, 3, (Math.abs(r) - R) / 100); s(out, 4, (Math.abs(r) - twistEnd(f)) / 100);
  if (elastic && (f > F || -f > E || Math.abs(l) > L || Math.abs(r) > R)) { f = hold(f, E, F); l = hold(l, L, L); r = hold(r, R, R); }
  s(out, 5, T.backFactor(f)); s(out, 6, backWithin(1, -f) - backWithin(0, f)); s(out, 7, backWithin(2, -l) - backWithin(2, l)); s(out, 8, backWithin(3, r) - backWithin(3, -r));
  s(out, 9, over(backBeyond(1, -f) - backBeyond(0, f), strong(T.TFL), strong(T.TEX))); s(out, 10, over(backBeyond(2, -l) - backBeyond(2, l), strong(T.TLA), strong(T.TLA))); s(out, 11, over(backBeyond(3, r) - backBeyond(3, -r), strong(T.TRO), strong(T.TRO))); return false;
}

// ---- values and slopes: → J[answer · count + angle] ----
const H = 1e-4, A1 = memory.data(8 * 10), O1 = memory.data(8 * 40), O2 = memory.data(8 * 40);
// groups of angles moved together (one digit per angle), and which angle an answer hangs on then
const LEG_G = memory.data<i32>([1, 8, 2, 116]), ARM_G = memory.data<i32>([2, 121, 4, 128, 256]), BACK_G = memory.data<i32>([1, 6]); // bits: [0] [3] [1] [2 4 5 6] · [1] [0 3 4 5 6] [2] [7] [8] · [0] [1 2]
const LEG_OF = memory.data<i8>([-1, -1, -1, -1, 2, 2, -1, 5, 5, 4, 4, 6, 6, -1, -1, -1, -1, 5, 5, -1, 5, 5, 4, -1, 5, 5, -1, 2, 4, 4, 6, 6]);
const ARM_OF = memory.data<i8>([3, 3, 0, 2, 4, 5, 5, 6, 6, 6, 6, 4, 4, 4, 3, 0, 2, 4, 5, 5, 6, 6, 6, 6]); // (the weight of the sideways angle of the wrist hangs on wflex too)
const BACK_OF = memory.data<i8>([-1, -1, 1, 2, 2, -1, -1, 1, 2, -1, 1, 2]);
@inline function ask(kind: i32, a: usize, out: usize): bool { return kind === 0 ? legTerms(a, out) : kind === 1 ? armTerms(a, out) : backTerms(a, out); }
@inline function differ(kind: i32, a: usize, n: i32, count: i32, groups: usize, many: i32, hangs: usize, out: usize, J: usize): void {
  const extra = ask(kind, a, out); memory.fill(J, 0, <usize>(n * count) << 3); memory.copy(A1, a, <usize>count << 3);
  for (let q = 0; q < many; q++) { const bits = load<i32>(groups + (<usize>q << 2)), one = (bits & (bits - 1)) === 0; if (bits === 256 && !extra) continue;
    for (let i = 0; i < count; i++) if (bits & (1 << i)) s(A1, i, g(a, i) + H); ask(kind, A1, O1); for (let i = 0; i < count; i++) if (bits & (1 << i)) s(A1, i, g(a, i) - H); ask(kind, A1, O2); for (let i = 0; i < count; i++) if (bits & (1 << i)) s(A1, i, g(a, i));
    for (let k = 0; k < n; k++) { const d = (g(O1, k) - g(O2, k)) / (2 * H); if (d == 0 || d != d) continue; const i = one ? ctz(bits) : <i32>load<i8>(hangs + k); if (i >= 0) s(J, k * count + i, d); } }
}
export function legSlopes(a: usize, steady: bool, out: usize, J: usize): void { elastic = steady; differ(0, a, LEG_N, 7, LEG_G, 4, LEG_OF, out, J); }
export function armSlopes(a: usize, n: i32, steady: bool, out: usize, J: usize): void { elastic = steady; nth = n; differ(1, a, ARM_N, 9, ARM_G, 5, ARM_OF, out, J); }
export function backSlopes(a: usize, steady: bool, out: usize, J: usize): void { elastic = steady; differ(2, a, BACK_N, 3, BACK_G, 2, BACK_OF, out, J); }
