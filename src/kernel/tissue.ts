// What tendons, the ends of the ranges and the strength of a muscle are at given joint angles (degrees). The formulas of body/passive.js and body/strengthCurves.js (sources and signs: there), with their numbers (CB, BD).
import { g, exp, pow, cos } from "./mem";
import { cb, bd, CB, BD, D, AT_NORM, AT_RATIO, KNEE, ANKLE, SILDER, SILDER_END, TRUNK, TRUNK_END, CUBIC, ELBOW_OWN, BACKS, CURVE, SPINE, STRONG, YAW_OUT } from "./data";
export const HF = 0, HE = 1, HAB = 2, HAD = 3, HIR = 4, HER = 5, KNF = 6, KNE = 7, APL = 8, ADO = 9, TFL = 10, TEX = 11, TLA = 12, TRO = 13, SFL = 14, SEX = 15, SAB = 16, SAD = 17, SIR = 18, SER = 19, EFL = 20, EEX = 21, TURN = 82; // strengths: hip flex ext abd add ir er · knee flex ext · ankle plantar dorsi · trunk flex ext lat rot · shoulder flex ext abd add ir er · elbow flex ext · shin (TURN_STRONG)
@inline export function strong(i: i32): f64 { return g(BD, STRONG + i); }
@inline export function c01(t: f64): f64 { return Math.min(1, Math.max(0, t)); }
@inline export function share(x: f64, p0: f64, p1: f64): f64 { return cb(AT_NORM) * pow(cb(AT_RATIO), (x - p0) / Math.max(1, p1 - p0)); } // genericShare
// DISCOMFORT STARTS EARLY: 0 in the middle of the range, straight up to the old share at the end; squared in the cost it is a parabola (Cruse et al. 1990: per joint, hardly dependent on the others; joints add up, Rossetti et al. 1994)
@inline export function early(x: f64, p1: f64): f64 { return x <= 0 ? 0 : cb(AT_NORM) * cb(AT_RATIO) * x / Math.max(1, p1); }
@inline export function earlyOf(x: f64, i: i32): f64 { return early(x, cb(i + 1)); }
@inline export function shareOf(x: f64, i: i32): f64 { return share(x, cb(i), cb(i + 1)); } // of the range at place i of the constants
@inline function e12(x: f64): f64 { return exp(Math.min(12, x)); }
const ROUND = 2.0; @inline export function upTo(x: f64, end: f64): f64 { const q = x - end + ROUND; return x <= end - ROUND ? x : x >= end + ROUND ? end : x - q * q / (4 * ROUND); }
@inline export function trunkMoment(d: i32, x: f64): f64 { const a = cb(TRUNK + 2 * d), b = cb(TRUNK + 2 * d + 1); return x <= 0 ? 0 : a / b * (e12(b * x) - 1); }
@inline export function trunkEnd(d: i32): f64 { return cb(TRUNK_END + d); }
@inline function sd(m: i32, i: i32): f64 { return cb(SILDER + 3 * m + i); } @inline function ratio(m: i32): f64 { return sd(m, 1) / sd(m, 0); } @inline function end(i: i32): f64 { return cb(SILDER_END + i); }
export let hipM = 0.0, kneeM = 0.0, ankleM = 0.0; // answers of the next two
@inline function put(hf: f64, rf: f64, he: f64, ham: f64, kf: f64, gas: f64, ke: f64, pf: f64): void { hipM = hf + rf - he - ham; kneeM = ham * sd(1, 1) / sd(1, 0) + kf + gas - ke - rf * sd(0, 1) / sd(0, 0); ankleM = pf + gas * sd(2, 1) / sd(2, 0); }
export function silderLeg(h: f64, k: f64, q: f64): void { // RF 0, HAM 1, GAS 2, HF 3, HE 4, KF 5, KE 6, PF 7
  const ham = e12(sd(1, 0) * (h - sd(1, 2)) * D - sd(1, 1) * k * D), rf = e12(-sd(0, 0) * (h - sd(0, 2)) * D + sd(0, 1) * k * D), gas = e12(-sd(2, 0) * (k - sd(2, 2)) * D + sd(2, 1) * q * D);
  const hf = e12(-sd(3, 0) * (h - sd(3, 2)) * D), he = e12(sd(4, 0) * (h - sd(4, 2)) * D), kf = e12(-sd(5, 0) * (k - sd(5, 2)) * D), ke = e12(sd(6, 0) * (k - sd(6, 2)) * D), pf = e12(sd(7, 0) * (q - sd(7, 2)) * D); put(hf, rf, he, ham, kf, gas, ke, pf);
}
export function silderWithin(h: f64, k: f64, q: f64): void { // every muscle group stretched no further than it was measured; ends: HAM RF GAS HF HE KF KE PF
  const ham = e12(sd(1, 0) * (upTo(h - k * ratio(1), end(0)) - sd(1, 2)) * D), rf = e12(sd(0, 0) * (upTo(k * ratio(0) - h, end(1)) + sd(0, 2)) * D), gas = e12(sd(2, 0) * (upTo(q * ratio(2) - k, end(2)) + sd(2, 2)) * D);
  const hf = e12(sd(3, 0) * (upTo(-h, end(3)) + sd(3, 2)) * D), he = e12(sd(4, 0) * (upTo(h, end(4)) - sd(4, 2)) * D), kf = e12(sd(5, 0) * (upTo(-k, end(5)) + sd(5, 2)) * D), ke = e12(sd(6, 0) * (upTo(k, end(6)) - sd(6, 2)) * D), pf = e12(sd(7, 0) * (upTo(q, end(7)) - sd(7, 2)) * D); put(hf, rf, he, ham, kf, gas, ke, pf);
}
// The foot turned against the plane of the knee (yaw: the shin turns in the knee, the foot under the ankle; + = inward), knee k degrees bent: what the tissue does on the foot, N m, + = outward.
// Fitted to 3, 6, 9 N m at 17, 32, 44 degrees outward and 13, 24, 32 inward (Almquist et al. 2011, 30 to 90 degrees of flexion; 58 % of the range is outward: Almquist et al. 2013). The device read about twice the turn of the bones,
// because hip, ankle and foot give along (Almquist et al. 2002; Shoemaker & Markolf 1982): so it is the turn of the foot, as here. A straighter knee turns less far: in proportion to the ends of the range [assumption].
// Never more than what was measured (as silderWithin).
const TWIST = 15.5, TWIST_OUT = 0.0104, TWIST_IN = 0.0143, TWIST_END_OUT = 44.0, TWIST_END_IN = 32.0;
export function twist(yaw: f64, k: f64): f64 {
  const inward = yaw > 0, most = cb(inward ? KNEE + 2 : KNEE + 4), y0 = cb(inward ? ANKLE + 6 : YAW_OUT), x = Math.abs(yaw) * (most + y0) / (most * Math.min(1, Math.max(0, k) / 90) + y0), q = upTo(x, inward ? TWIST_END_IN : TWIST_END_OUT), m = TWIST * (e12((inward ? TWIST_IN : TWIST_OUT) * q) - 1); return inward ? m : -m;
}
const FLOOR = 0.05;
export function legCurve(i: i32, deg: f64): f64 { // i: hip.flex hip.ext knee.flex knee.ext ankle.plantar ankle.dorsi
  const c = CURVE + 4 * i, th = Math.min(bd(c + 3), Math.max(bd(c + 2), deg * D)), x = bd(c) * (th - bd(c + 1)); return Math.abs(x) > Math.PI / 2 ? FLOOR : Math.max(FLOOR, cos(x));
}
@inline export function elbowShare(deg: f64): f64 { return pow(4, (deg - cb(ELBOW_OWN + 1)) / cb(ELBOW_OWN + 2)); }
@inline function cubic(c: i32, x: f64): f64 { return cb(c) + x * (cb(c + 1) + x * (cb(c + 2) + x * cb(c + 3))); }
export function elbowFlexCurve(deg: f64): f64 { const top = cb(CUBIC + 6); if (deg > 130) return Math.max(FLOOR, cb(ELBOW_OWN) * (1 - elbowShare(deg)) / (1 - elbowShare(130))); if (deg > 120) { const x = cubic(CUBIC, 120 * D) / top; return x + (cb(ELBOW_OWN) - x) * (deg - 120) / 10; } return plainElbow(CUBIC, deg); }
@inline function plainElbow(c: i32, deg: f64): f64 { return Math.max(FLOOR, cubic(c, Math.min(cb(c + 5), Math.max(cb(c + 4), deg)) * D) / cb(c + 6)); }
export function elbowExtCurve(deg: f64): f64 { return plainElbow(CUBIC + 8, deg); }
@inline function ramp(x: f64): f64 { return x <= -2 ? 0 : x >= 2 ? x : (x + 2) * (x + 2) / 8; }
export function backFactor(flex: f64): f64 { const slope = (cb(BACKS) - cb(BACKS + 1)) / cb(BACKS + 2), upright = cb(BACKS + 1) + slope * cb(BACKS + 3); return 1 - slope / upright * (ramp(-flex) - ramp(-flex - cb(BACKS + 3))); }
// the back within the measured range (d: 0 flex, 1 ext, 2 lat, 3 rot), and what costs beyond it
@inline export function backWithin(d: i32, x: f64): f64 { return 0; }
@inline export function backBeyond(d: i32, x: f64): f64 { return trunkMoment(d, x) - backWithin(d, x) + earlyOf(x, SPINE + 2 * d) * strong(d === 0 ? TFL : d === 1 ? TEX : d === 2 ? TLA : TRO); }
