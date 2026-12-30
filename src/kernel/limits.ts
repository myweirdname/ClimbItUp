// The limits of one pose: what may never happen (joints beyond their range, a body part in the wall, in a hold or in the body itself, a hold out of reach). What each of them means and where its numbers come from:
// stanceCost.js; the numbers themselves are in data.ts (filled by kernelData.js), the names in kernelData.js. A new limit = a number I_…, its name there, and a line here.
//   limits(role, most, only) → how many (LIM_ID: which, LIM_X: by how much, > 0 = broken, in the order of the names in the page), BAD = the sum of what is broken; -1 = certainly more than `most` broken: given up
//     role 1 = also the reach of the next hold (A') · only = one limb: just what depends on it, -1 = all
import { g, s, V3, v3, at, dot, cross, sub, atan2, acos, asin, sin, cos, hypot3 } from "./mem";
import { c01 } from "./tissue"; import { together } from "./lithe"; import { cone, coneTop, ball, norm, depthOf } from "./geo"; import { twistEnd, hipRoom, hipAcross, rotHi, rotLo, behindHi, crossHi, behindOver } from "./angles";
import * as W_ from "./wall"; import * as M from "./data"; import { cb, bd, pb, lm, lmv, ps, psv, side, D, BSHAPE, BHULL, BSKIN, BLINK, BPOINT, OB } from "./data";
import { I_BACK, I_NECK, I_MISS, I_KNEE, I_HIPJ, I_ANKLE, I_SHOE, I_ELBOW, I_SHOULDER, I_HAND, I_BELOW, I_PAST, I_FINGERS, I_OWN, I_SKIN, I_PART } from "./slopes";
// A FOOT CANNOT ROLL OVER: the angle between its left-right axis and the hinge of the knee. The angles of the ankle look at the direction ankle – ball and at how far the foot is tilted (asin), and neither knows on
// which side the sole is: a foot turned 180° about its own length read as straight. The most follows from the ends that are there: shin and ankle turned out as far as they go, and the foot tilted in as far as it goes: 70°
// with the knee bent 90° or more, 46° with a straight knee (the shin cannot turn then: the same share as 'foot in' and 'foot out')
@inline export function rollTurn(kf: f64): f64 { return (cb(M.KNEE + 5) * Math.min(1, kf / 90) + cb(M.YAW_OUT + 1)) * D; }
@inline export function mostRoll(kf: f64): f64 { return acos(cos(rollTurn(kf)) * cos(cb(M.TILT + 1) * D)) / D; }
// THE TOES DO NOT POINT BACKWARD: the angle between the sole and straight ahead of the pelvis (anatomy.js TOES_OUT), here as what is beyond the end. An end above 90° says how far the toes may point to the back of the pelvis. An
// end below it (a stiffer body) counts only for the part of the sole that lies flat (as seen from the pelvis): toes straight down or up are not turned outward
@inline export function toesPast(f: i32): f64 {
  const so = psv(M.O_FOOT + 12 * f + 6), F = psv(M.O_PELVIS + 6), end = cb(M.TOES_OUT + 1) - 90, back = asin(Math.max(-1, Math.min(1, -dot(so, F)))) / D; if (end >= 0) return back - end;
  const x = dot(so, F), y = dot(so, psv(M.O_PELVIS)); return back - asin(sin(end * D) * Math.min(1, Math.sqrt(x * x + y * y))) / D;
}
// what HEEL measures (the line ankle – ball, seen from the hold) for a sole that lies flat on its hold: the ankle is above the sole. The same in every pose: Erika 37°
@inline export function flatHeel(f: i32): f64 { const F = M.O_FOOT + 12 * f, a = psv(M.O_END + 3 * (f + 2)), b = psv(M.O_TIP + 3 * (f + 2)), so = psv(F + 6), U = psv(F + 9), x = a.x - b.x, y = a.y - b.y, z = a.z - b.z; return atan2(x * U.x + y * U.y + z * U.z, -(x * so.x + y * so.y + z * so.z)) / D; }
export const I_HEEL = 50, I_KNEEBACK = 104, I_TURNED = 106, I_TOES = 108, I_TWO = 110, I_NEXT = 111, I_ROLL = 112, I_LITHE = 114, I_BACKWARD = 115, HOLD_ID = 1048576; // HOLD_ID + 4096 · part + hold: a part of the body against a hold

export const LIM_ID = memory.data(4 * 8192), LIM_X = memory.data(8 * 8192), BAD = memory.data(8); let count = 0, bad = 0.0;
@inline function note(x: f64): void { if (!(x <= 0)) bad += isFinite(x) ? x : 100; }
@inline function set(id: i32, x: f64): void { if (count < 8192) { store<i32>(LIM_ID + (<usize>count << 2), id); s(LIM_X, count, x); count++; } note(x); }
// the joints come first (cheapest) but last in the list
const JID = memory.data(4 * 128), JX = memory.data(8 * 128); let joints = 0;
@inline function put(id: i32, x: f64): void { store<i32>(JID + (<usize>joints << 2), id); s(JX, joints, x); joints++; note(x); }
@inline function high(id: i32, x: f64, hi: f64): void { if (isFinite(x)) put(id, (x - hi) / 100); } @inline function low(id: i32, x: f64, lo: f64): void { if (isFinite(x)) put(id, (-x - lo) / 100); }

// ---- distance to the wall, with the last answers ---- In a slope or a path most points and segments are exactly those of the pose before: then the answer is the same too. Compared on the whole question.
const SPOTS = 320, PTS = memory.data(8 * 4 * 320), SEGS = memory.data(8 * 9 * 128), SHOES = memory.data(8 * 13 * 2); let wall: usize = 0, floor = NaN, walls = -1;
function useWall(w: usize, f: f64): void { if (w === wall && w && walls === W_.generation && (f == floor || (f != f && floor != floor))) return; wall = w; floor = f; walls = W_.generation; for (let i = 0; i < 4 * SPOTS; i++) s(PTS, i, NaN); for (let i = 0; i < 9 * 128; i++) s(SEGS, i, NaN); for (let i = 0; i < 26; i++) s(SHOES, i, NaN); }
function dist(i: i32, p: V3): f64 { const o = PTS + (<usize>i << 5); if (g(o, 0) == p.x && g(o, 1) == p.y && g(o, 2) == p.z) return g(o, 3); const d = W_.wallDist(wall, floor, p.x, p.y, p.z, Infinity); s(o, 0, p.x); s(o, 1, p.y); s(o, 2, p.z); s(o, 3, d); return d; }
function depth(j: i32, a: V3, b: V3, r0: f64, r1: f64): f64 {
  const o = SEGS + <usize>(72 * j); if (g(o, 0) == a.x && g(o, 1) == a.y && g(o, 2) == a.z && g(o, 3) == b.x && g(o, 4) == b.y && g(o, 5) == b.z && g(o, 6) == r0 && g(o, 7) == r1) return g(o, 8);
  const d = W_.wallDepth(wall, floor, a.x, a.y, a.z, b.x, b.y, b.z, r0, r1); s(o, 0, a.x); s(o, 1, a.y); s(o, 2, a.z); s(o, 3, b.x); s(o, 4, b.y); s(o, 5, b.z); s(o, 6, r0); s(o, 7, r1); s(o, 8, d); return d;
}
function shoeDist(i: i32): f64 { // the points of the shoe one by one (stancePose.js shoeRoom)
  const F = M.O_FOOT + 12 * i, r = psv(F + 3), so = psv(F + 6), up = psv(F + 9), m = -side(i + 2), b = psv(M.O_TIP + 3 * (i + 2)), o = SHOES + <usize>(104 * i), A = changetype<usize>(r); // (r, sole, up: 9 numbers in a row)
  let same = g(o, 0) == b.x && g(o, 1) == b.y && g(o, 2) == b.z; for (let k = 0; same && k < 9; k++) same = g(o, 3 + k) == g(A, k); if (same) return g(o, 12);
  let d = Infinity; const n = <i32>bd(M.NPOINT); for (let k = 0; k < n; k++) { const q = at(BPOINT, k), x = q.x, y = q.y, z = q.z; d = Math.min(d, W_.wallDist(wall, floor, b.x + so.x * x + r.x * m * y + up.x * z, b.y + so.y * x + r.y * m * y + up.y * z, b.z + so.z * x + r.z * m * y + up.z * z, d)); }
  s(o, 0, b.x); s(o, 1, b.y); s(o, 2, b.z); memory.copy(o + 24, A, 72); s(o, 12, d); return d;
}
// ---- the body against itself (stancePose.js selfLimits) ----
const CONES = memory.data(64 * 40), TORSO = memory.data(64 * 20), MIDDLE = memory.data(64 * 20), HEADS = memory.data(64 * 20), SHOE3 = memory.data(24 * 3), v0 = v3(memory.data(24)), v1 = v3(memory.data(24)); let torsos = 0, middle = 0, heads = 0; // TORSO: all of it, MIDDLE: without the hips
@inline function C(i: i32): usize { return CONES + <usize>(64 * i); }
function own(id: i32, dent: f64, a: usize, na: i32, b: usize, nb: i32): void { if (!nb) return; let m = -Infinity; for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) { const d = depthOf(a + <usize>(64 * i), b + <usize>(64 * j)); if (d > m) m = d; } set(I_OWN + id, m - dent); }
function shoeCones(o: usize, n: i32): void { // the front part of a shoe: two cones
  const F = M.O_FOOT + 12 * (n - 2), so = psv(F + 6), up = psv(F + 9), t = psv(M.O_TIP + 3 * n); for (let k = 0; k < 3; k++) { const x = cb(M.DUO + 2 + 3 * k), z = cb(M.DUO + 3 + 3 * k); at(SHOE3, k).set(t.x + (so.x * x + up.x * z), t.y + (so.y * x + up.y * z), t.z + (so.z * x + up.z * z)); }
  for (let k = 0; k < 2; k++) cone(o + <usize>(64 * k), at(SHOE3, k), at(SHOE3, k + 1), cb(M.DUO + 4 + 3 * k), cb(M.DUO + 7 + 3 * k), 0);
}
// per arm (n = 0, 1) 4 cones from 4n: upper arm from 40 %, forearm, upper arm from 60 %, forearm from 15 % · per leg 6 from 8 + 6 (n - 2): shin, foot, thigh from 60 %, 50 %, 30 % and shin
function selfLimits(only: i32): void {
  const nS = <i32>bd(M.NSHAPE); torsos = 0; middle = 0; heads = 0; for (let i = 0; i < nS; i++) { const c = psv(M.O_SHAPE + 3 * i), r = g(BSHAPE, 6 * i + 4), b = g(BSHAPE, 6 * i); if (b == 4) ball(HEADS + <usize>(64 * heads++), c, r); else { if (b > 0) ball(MIDDLE + <usize>(64 * middle++), c, r); ball(TORSO + <usize>(64 * torsos++), c, r); } }
  const U0 = cb(M.CORE + 4), U1 = cb(M.CORE + 5), F0 = cb(M.CORE + 6), F1 = cb(M.CORE + 7), T0 = cb(M.CORE), T1 = cb(M.CORE + 1), S0 = cb(M.CORE + 2), S1 = cb(M.CORE + 3), O0 = cb(M.CORE + 8), O1 = cb(M.CORE + 9), REST = cb(M.DENT + 4), LEGARM = cb(M.DENT + 3);
  for (let n = 0; n < 2; n++) { const a = psv(M.O_ROOT + 3 * n), e = psv(M.O_MID + 3 * n), w = psv(M.O_END + 3 * n), o = 4 * n; cone(C(o), a, e, U0, U1, 0.4); cone(C(o + 1), e, w, F0, F1, 0); cone(C(o + 2), a, e, U0, U1, 0.6); cone(C(o + 3), e, w, F0, F1, 0.15); }
  for (let n = 2; n < 4; n++) { const a = psv(M.O_ROOT + 3 * n), e = psv(M.O_MID + 3 * n), w = psv(M.O_END + 3 * n), t = psv(M.O_TIP + 3 * n), o = 8 + 6 * (n - 2); cone(C(o), e, w, S0, S1, 0); cone(C(o + 1), w, t, O0, O1, 0); cone(C(o + 2), a, e, T0, T1, 0.6); cone(C(o + 3), a, e, T0, T1, 0.5); cone(C(o + 4), a, e, T0, T1, 0.3); memory.copy(C(o + 5), C(o), 64); }
  const all = only < 0, hands = all || only < 2, feet = all || only > 1;
  for (let n = 0; n < 2; n++) if (all || only === n) { own(2 * n, REST, C(4 * n), 2, HEADS, heads); own(2 * n + 1, cb(M.DENT), C(4 * n + 2), 2, TORSO, torsos); }
  if (hands) own(4, REST, C(0), 2, C(4), 2);
  for (let n = 2; n < 4; n++) if (all || only === n) { const o = 8 + 6 * (n - 2), k = 6 + 3 * (n - 2); own(k, cb(M.DENT + 1), C(o + 2), 1, MIDDLE, middle); own(k + 1, REST, C(o), 2, TORSO, torsos); memory.copy(C(30), C(o + 3), 64); memory.copy(C(31), C(o), 64); own(k + 2, REST, C(30), 2, HEADS, heads); }
  if (feet) { for (let n = 0; n < 2; n++) { memory.copy(C(34 + 2 * n), C(11 + 6 * n), 64); coneTop(C(35 + 2 * n), psv(M.O_ROOT + 3 * (n + 2)), psv(M.O_MID + 3 * (n + 2)), T0, T1, cb(M.THIGH_TOP), cb(M.THIGH_TOP + 1), cb(M.THIGH_TOP + 2)); } own(12, cb(M.DENT + 2), C(34), 2, C(36), 2); } own(13, REST, C(8), 2, C(14), 2);
  if (feet) own(15, REST, C(8), 2, C(18), 1); own(16, REST, C(14), 2, C(12), 1);
  if (pb(M.DUOS) != 0 && hands) { for (let n = 0; n < 2; n++) cone(C(30 + n), psv(M.O_END + 3 * n), psv(M.O_TIP + 3 * n), cb(M.DUO), cb(M.DUO + 1), 0); own(5, REST, C(30), 1, C(31), 1); }
  if (pb(M.DUOS + 1) != 0 && feet && bd(M.NPOINT) > 0) { shoeCones(C(30), 2); shoeCones(C(32), 3); own(14, REST, C(30), 2, C(32), 2); }
  for (let a = 0; a < 2; a++) for (let f = 2; f < 4; f++) if (all || only === a || only === f) own(17 + 2 * a + f - 2, LEGARM, C(4 * a), 2, C(12 + 6 * (f - 2)), 2);
}
// ---- parts of the body between two points ---- [a, b, radius for the wall at a, b (not a number: not held against the wall), for the holds at a, b, distance to the wall at a, b, middle, radius of the ball around it]
const PARTS = memory.data(8 * 16 * 128), PART_ID = memory.data(4 * 128), PART_OWN = memory.data(4 * 128); let parts = 0;
@inline function P_(j: i32): usize { return PARTS + (<usize>j << 7); }
function part(id: i32, a: V3, b: V3, w0: f64, w1: f64, h0: f64, h1: f64, limb: i32, da: f64, db: f64): void { const q = P_(parts); v3(q).copy(a); v3(q + 24).copy(b); s(q, 6, w0); s(q, 7, w1); s(q, 8, h0); s(q, 9, h1); s(q, 10, da); s(q, 11, db); store<i32>(PART_ID + (<usize>parts << 2), id); store<i32>(PART_OWN + (<usize>parts << 2), limb < 0 ? 0 : 1 << limb); parts++; }
let tx = 0.0, ty = 0.0, tz = 0.0, tr = 0.0;
@inline function away(x: f64, y: f64, z: f64, r: f64): bool { return x * x + y * y + z * z > r * r; }
function ballsAround(trunk: i32): void {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let j = 0; j < parts; j++) {
    const q = P_(j), a = v3(q), b = v3(q + 24), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, z = (a.z + b.z) / 2, dx = b.x - x, dy = b.y - y, dz = b.z - z; s(q, 12, x); s(q, 13, y); s(q, 14, z); s(q, 15, Math.sqrt(dx * dx + dy * dy + dz * dz) + Math.max(g(q, 8), g(q, 9)) + 1e-9);
    if (j < trunk) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z); x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z); }
  }
  if (!trunk) { tx = ty = tz = 0; tr = Infinity; return; } tx = (x0 + x1) / 2; ty = (y0 + y1) / 2; tz = (z0 + z1) / 2; let most = 0.0;
  for (let j = 0; j < trunk; j++) { const q = P_(j), dx = g(q, 12) - tx, dy = g(q, 13) - ty, dz = g(q, 14) - tz, d = Math.sqrt(dx * dx + dy * dy + dz * dz) + g(q, 15); if (!(d <= most)) most = d; } tr = most + 1e-9; // (a pose without a place: not a number, then nothing is left out)
}
// ---- joints ----
function legJoints(n: i32, i: i32): void {
  const a = PS_ANG(n), flex = g(a, 0), kf = g(a, 3), t = (flex == flex ? flex : 0) / 90, kb = Math.max(0, kf == kf ? kf : 0), abd = g(a, 1), rot = g(a, 2), dor = g(a, 5), H = M.HIP, h = hipRoom(flex == flex ? flex : 0);
  high(i, flex, Math.min(cb(H + 1), cb(H + 5) + cb(M.SLR) * kb)); low(i + 1, flex, cb(H + 3)); high(i + 2, abd, h * m2(H + 7, H + 9, t)); const across = h * m2(H + 11, H + 13, t); low(i + 3, abd, across); high(i + 4, rot, h * m2(H + 15, H + 17, t)); low(i + 5, rot, h * m2(H + 19, H + 21, t) * hipAcross(abd == abd ? abd : 0, across));
  high(i + 6, kf, cb(M.KNEE + 1)); high(i + 7, dor, m2(M.ANKLE + 1, M.ANKLE + 3, kb / 20)); low(i + 8, dor, cb(M.ANKLE + 5));
  const k = Math.min(1, kf / 90), yaw = g(a, 4), inv = g(a, 6); put(i + 9, (yaw - cb(M.KNEE + 3) * k - cb(M.ANKLE + 7)) / 100); put(i + 10, (-yaw - cb(M.KNEE + 5) * k - cb(M.YAW_OUT + 1)) / 100); put(i + 11, (inv - cb(M.TILT + 1)) / 100); put(i + 12, (-inv - cb(M.TILT + 3)) / 100);
}
@inline function PS_ANG(n: i32): usize { return M.PS + (<usize>(M.O_ANG + 9 * n) << 3); }
@inline function m2(p: i32, q: i32, t: f64): f64 { const a = cb(p); return a + (cb(q) - a) * c01(t); }
function armJoints(n: i32, i: i32): void {
  const a = PS_ANG(n), e = g(a, 1), W = M.WRIST; high(i, g(a, 3), rotHi(e, 1)); low(i + 1, g(a, 3), rotLo(e, 1)); if (isFinite(g(a, 0))) put(i + 2, behindOver(g(a, 0), g(a, 2), behindHi(e, 1)) / 100); high(i + 3, g(a, 2), crossHi(e, 1)); high(i + 4, g(a, 4), cb(M.ELBOW + 1)); high(i + 5, g(a, 5), cb(M.FOREARM + 1)); low(i + 6, g(a, 5), cb(M.FOREARM + 3));
  high(i + 7, g(a, 6), cb(W + 1)); low(i + 8, g(a, 6), cb(W + 3)); high(i + 9, g(a, 7), cb(W + 5)); low(i + 10, g(a, 7), cb(W + 7)); put(i + 11, (g(a, 4) - cb(M.ELBOW_END)) / 100);
}
@inline function trunk4(i: i32, p: i32, c: i32): void { const f = ps(p), l = Math.abs(ps(p + 1)), r = Math.abs(ps(p + 2)); high(i, f, cb(c + 1)); low(i + 1, f, cb(c + 3)); high(i + 2, l, cb(c + 5)); high(i + 3, r, cb(c + 7)); }

export function limits(role: i32, most: f64, only: i32): i32 {
  const all = only < 0, SK = cb(M.SKIN), T = M.THICK, UA = bd(T), LA = bd(T + 1), FA = bd(T + 2), FB = bd(T + 3), TA = bd(T + 4), TB = bd(T + 5), SB = bd(T + 7), elbow = Math.max(LA + SK, FA), shaped = bd(M.NSHAPE) > 0, NS = <i32>bd(M.NSKIN), NL = <i32>bd(M.NLINK); useWall(<usize>pb(M.WALL), pb(M.FLOOR)); count = 0; joints = 0; bad = 0; parts = 0;
  for (let n = 0; n < 4; n++) {
    if (ps(M.O_HASANG + n) == 0 || !(all || only === n)) continue; const on = lm(n, M.L_ON) != 0, loose = on && lm(n, M.L_LOOSE) != 0;
    if (n < 2) { armJoints(n, 12 * n); const H = M.O_HANDAX + 18 * n; if (!loose && ps(H) != 0) { const x = ps(H + 1) / D / 100; put(I_BELOW + n, -ps(H + 2) * x); put(I_PAST + n, (ps(H + 2) - 1) * x); } continue; }
    const f = n - 2; legJoints(n, 24 + 13 * f); const bend = ps(M.O_BEND + f); if (ps(M.O_HASBEND + f) != 0) put(I_KNEEBACK + f, -bend / D / 100);
    const F = M.O_FOOT + 12 * f, r = psv(F + 3); if (pb(M.STAND + 3 * f) != 0 && on && !loose) { const TAU = 2 * Math.PI, d = side(n) * atan2(dot(r, lmv(n, M.L_OUT)), dot(r, lmv(n, M.L_SIDE))) - pb(M.STAND + 3 * f + 1); put(I_TURNED + f, (Math.abs(d - TAU * Math.round(d / TAU)) - pb(M.STAND + 3 * f + 2)) / D / 100); }
    put(I_ROLL + f, (acos(Math.max(-1, Math.min(1, -dot(r, psv(M.O_AXIS + 3 * n))))) / D - mostRoll(ps(M.O_ANG + 9 * n + 3))) / 100); // (always: also of a foot in the air)
    if (!on || lm(n, M.L_FREE) == lm(n, M.L_FREE)) continue; const U = lmv(n, M.L_UP); sub(v0, psv(M.O_END + 3 * n), psv(M.O_TIP + 3 * n)); cross(v1, r, U); const up = atan2(dot(v0, U), dot(v0, v1)) / D; put(I_HEEL + f, Math.max(up - cb(M.HEEL_MAX), flatHeel(f) - cb(M.SOLE_LOW) - up) / 100);
    put(I_BACKWARD + f, toesPast(f) / 100); // (on a hold and all the way from hold to hold; not of a leg that hangs free: with the heel pulled up behind her the toes point back without any turn)
  }
  if (all) { trunk4(I_BACK, M.O_SPINE, M.SPINE); put(I_BACK + 4, (Math.abs(ps(M.O_SPINE + 2)) - twistEnd(ps(M.O_SPINE))) / 100); if (bd(M.HASNECK) != 0) trunk4(I_NECK, M.O_NECKANG, M.NECK); }
  put(I_LITHE, (together() - cb(M.LITHE + 13)) * cb(M.LITHE + 14) / 100); // (hangs on all limbs: also asked for one of them)
  if (pb(M.CARRY) != 0) put(I_TWO, ps(M.O_OFF) > 1e-8 ? ps(M.O_OFF) : -1e-3);
  if (role) { const n = <i32>pb(M.NEXT); sub(v0, v3(M.PB + (<usize>(M.NEXT + 1) << 3)), psv(M.O_ROOT + 3 * n)); put(I_NEXT, Math.sqrt(v0.x * v0.x + v0.y * v0.y + v0.z * v0.z) - (bd(2 * n) + bd(2 * n + 1))); }
  if (bad > most) return -1;
  set(I_MISS, 100 * ps(M.O_MISS) - 1e-3); if (bad > most) return -1;
  selfLimits(only); if (bad > most) return -1;
  if (shaped) { for (let i = 0; i < NS; i++) { const q = skin(i); if (!all && limbOf(i) !== only) { s(NEAREST, i, NaN); continue; } const d = dist(i, q); s(NEAREST, i, d); set(I_SKIN + i, skinR(i) - d); } } // (only a leg: the balls that go along with it)
  else if (all) { set(I_SKIN, bd(T + 8) + SK - dist(0, psv(M.O_X))); set(I_SKIN + 1, bd(T + 9) + SK - dist(1, psv(M.O_CHESTPT))); set(I_SKIN + 2, bd(T + 10) + SK - dist(2, psv(M.O_HEAD))); }
  if (bad > most) return -1; const knees = shaped && bd(M.KNEES) >= 0, S = 64;
  for (let f = 0; f < 2; f++) { const n = f + 2; if (!(all || only === n)) continue; const on = lm(n, M.L_ON) != 0;
    set(I_KNEE + f, TB + SK - dist(S + f, psv(M.O_MID + 3 * n))); if (!knees) set(I_HIPJ + f, TA - dist(S + 2 + f, psv(M.O_ROOT + 3 * n))); set(I_ANKLE + f, SB - dist(S + 4 + f, psv(M.O_END + 3 * n)));
    if (bd(M.NPOINT) > 0) set(I_SHOE + f, -shoeDist(f)); else if (!on || lm(n, M.L_LOOSE) != 0) set(I_TOES + f, 0 - dist(S + 6 + f, psv(M.O_TIP + 3 * n))); if (bad > most) return -1; }
  for (let n = 0; n < 2; n++) { if (!(all || only === n)) continue; const on = lm(n, M.L_ON) != 0, w = psv(M.O_END + 3 * n), grip = psv(M.O_TIP + 3 * n), l = bd(2 * n + 1);
    set(I_ELBOW + n, elbow - dist(S + 8 + n, psv(M.O_MID + 3 * n))); set(I_SHOULDER + n, UA - dist(S + 10 + n, psv(M.O_ROOT + 3 * n)));
    if (!on) { set(I_HAND + n, FB - dist(S + 12 + n, grip)); sub(v0, grip, w); norm(v0, v0); const h = cb(M.HAND_LENGTH) * l; v1.set(w.x + v0.x * h, w.y + v0.y * h, w.z + v0.z * h); set(I_FINGERS + n, 0 - dist(S + 14 + n, v1)); }
    else if (lm(n, M.L_LOOSE) != 0) { // a hand in the air is not smaller than a fist
      set(I_HAND + n, 0 - dist(S + 12 + n, grip)); const H = M.O_HANDAX + 18 * n, is = ps(H) != 0, U = is ? psv(H + 9) : lmv(n, M.L_UP), O = is ? psv(H + 12) : lmv(n, M.L_OUT), A = is ? psv(H + 6) : lmv(n, M.L_SIDE); let d = Infinity;
      for (let k = 0; k < 9; k++) { const u = cb(M.FIST + 4 * k), o = cb(M.FIST + 4 * k + 1), q = cb(M.FIST + 4 * k + 2), a = cb(M.FIST + 4 * k + 3) != 0 && n === 1 ? -q : q; d = Math.min(d, W_.wallDist(wall, floor, w.x + l * (u * U.x - o * O.x + a * A.x), w.y + l * (u * U.y - o * O.y + a * A.y), w.z + l * (u * U.z - o * O.z + a * A.z), d)); }
      set(I_FINGERS + n, 0 - d - lm(n, M.L_SPARE)); } }
  // the parts between those points
  if (shaped) { for (let j = 0; j < NL; j++) { const a = <i32>g(BLINK, 2 * j), b = <i32>g(BLINK, 2 * j + 1); if (!all && limbOf(a) !== only && limbOf(b) !== only) continue; const p = skinR(a), q = skinR(b); part(j, skin(a), skin(b), p, q, p, q, -1, g(NEAREST, a), g(NEAREST, b)); } }
  else if (all) { const to = bd(T + 8), ch = bd(T + 9), he = bd(T + 10); part(0, psv(M.O_X), psv(M.O_CHESTPT), to + SK, ch + SK, to, to, -1, NaN, NaN); part(1, psv(M.O_CHESTPT), psv(M.O_SUPR), ch, ch, ch, ch, -1, NaN, NaN); part(2, psv(M.O_HEAD), psv(M.O_HEAD), NaN, NaN, he, he, -1, NaN, NaN); }
  const trunk = parts;
  for (let n = 0; n < 2; n++) if (all || only === n) { const e = psv(M.O_MID + 3 * n); part(NL + 2 * n, psv(M.O_ROOT + 3 * n), e, UA, elbow, UA, LA, -1, NaN, NaN); part(NL + 2 * n + 1, e, psv(M.O_END + 3 * n), elbow, 0, FA, FB, n, NaN, NaN); }
  for (let f = 0; f < 2; f++) { const n = f + 2; if (!(all || only === n)) continue; const k = <i32>bd(M.KNEES + f), a = knees ? skin(k) : psv(M.O_ROOT + 3 * n), r = knees ? skinR(k) : TA, e = psv(M.O_MID + 3 * n), w = psv(M.O_END + 3 * n);
    part(NL + 4 + 2 * f, a, e, r, TB + SK, r, TB, -1, NaN, NaN); part(NL + 5 + 2 * f, e, w, TB + SK, SB, bd(T + 6), SB, n, NaN, NaN); if (lm(n, M.L_ON) == 0) part(NL + 8 + f, w, psv(M.O_TIP + 3 * n), NaN, NaN, cb(M.FREE_FOOT), cb(M.FREE_FOOT + 1), -1, NaN, NaN); }
  if (pb(M.HASDEPTH) != 0) { const NEAR = cb(M.NEAR); for (let j = 0; j < parts; j++) {
    const q = P_(j), r0 = g(q, 6), r1 = g(q, 7); if (r0 != r0) continue; const a = v3(q), b = v3(q + 24), id = load<i32>(PART_ID + (<usize>j << 2)); let far = false;
    if (shaped) { const da = g(q, 10), db = g(q, 11), x = (da == da ? da : dist(96 + id, a)) - r0, y = (db == db ? db : dist(208 + id, b)) - r1; sub(v0, a, b); far = Math.min(x, y) - (Math.sqrt(v0.x * v0.x + v0.y * v0.y + v0.z * v0.z) + Math.abs(r0 - r1)) / 2 > NEAR; }
    set(I_PART + id, far ? -NEAR : depth(id, a, b, r0 + NEAR, r1 + NEAR) - NEAR); if (bad > most) return -1; } }
  // A ball around every part, and one around all parts of the trunk: 19 in 20 pairs of a hold and a part are too far apart to report, and that is seen from the balls alone
  const NO = <i32>pb(M.NOB), HIT = cb(M.HOLD_HIT), FAR = cb(M.NEAR_HOLD); if (NO) ballsAround(trunk);
  for (let i = 0; i < NO; i++) {
    const h = OB + <usize>(48 * i), hx = g(h, 0), hy = g(h, 1), hz = g(h, 2), R = g(h, 3), hr = R - HIT + FAR + 2e-6, mine = <i32>g(h, 4);
    for (let j = away(hx - tx, hy - ty, hz - tz, tr + hr) ? trunk : 0; j < parts; j++) {
      const q = P_(j); if (away(hx - g(q, 12), hy - g(q, 13), hz - g(q, 14), g(q, 15) + hr)) continue; if (load<i32>(PART_OWN + (<usize>j << 2)) & mine) continue;
      const a = v3(q), b = v3(q + 24), ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, r0 = g(q, 8), r1 = g(q, 9), t = Math.max(0, Math.min(1, ((hx - a.x) * ux + (hy - a.y) * uy + (hz - a.z) * uz) / Math.max(1e-9, ux * ux + uy * uy + uz * uz)));
      const x = hx - (a.x + ux * t), y = hy - (a.y + uy * t), z = hz - (a.z + uz * t), rr = r0 + (r1 - r0) * t + R - HIT, reach = rr + FAR + 1e-6; if (x * x + y * y + z * z > reach * reach) continue;
      const e = rr - Math.sqrt(x * x + y * y + z * z); if (e > -FAR) set(HOLD_ID + 4096 * load<i32>(PART_ID + (<usize>j << 2)) + i, e);
    }
    if (bad > most) return -1;
  }
  for (let i = 0; i < joints; i++) { if (count >= 8192) break; store<i32>(LIM_ID + (<usize>count << 2), load<i32>(JID + (<usize>i << 2))); s(LIM_X, count, g(JX, i)); count++; }
  let sum = 0.0; for (let i = 0; i < count; i++) { const x = g(LIM_X, i); if (!(x <= 0)) sum += isFinite(x) ? x : 100; } s(BAD, 0, sum); return count; // (once more, in the order of the list)
}
const NEAREST = memory.data(8 * 64);
@inline function skin(i: i32): V3 { const k = <i32>g(BSKIN, 2 * i + 1); return psv((g(BSKIN, 2 * i) != 0 ? M.O_HULL : M.O_SHAPE) + 3 * k); }
@inline function skinR(i: i32): f64 { const k = <i32>g(BSKIN, 2 * i + 1); return g(BSKIN, 2 * i) != 0 ? g(BHULL, 18 * k) : g(BSHAPE, 6 * k + 4); }
@inline function limbOf(i: i32): i32 { const k = <i32>g(BSKIN, 2 * i + 1); return g(BSKIN, 2 * i) != 0 ? <i32>g(BHULL, 18 * k + 1) : -1; }
