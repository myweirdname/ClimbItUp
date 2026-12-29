// From the numbers of a stance to the whole body: what every part does and why is explained in stancePose.js; this is the computation. Problem (situation) and body lie in data.ts, the pose comes out in PS.
//   pose(held) → PS       held = the head keeps the turn in O_TURN instead of the easiest one · turnLimb(n) = the pose in PS with only the numbers of limb n changed · footSpot(n) = ankle and ball of foot n if it stood on the hold in SPOT
//   fillAims()            the easiest turns of the head for the pose in PS (the slopes ask for them) · masses() → SEG_M, SEG_C, COM: the parts of the body with their middle
import { g, s, V3, v3, at, dot, cross, sub, sin, cos, asin, acos, atan2, exp, log, hypot2, hypot3 } from "./mem";
import { rotate, norm, comb, nearest, nx, ny, ngap } from "./geo"; import * as W_ from "./wall"; import * as M from "./data"; import { cb, bd, bdv, pb, pbv, lm, lmv, ps, psv, side, D, PS, PS_SIZE, BSHAPE, BHULL, BPOINT, BFRONT } from "./data";
const EPS = 1e-6, HOLD_UP = 0.075, HOLD_OUT = 0.04, FREE_HAND = 0.08; // m: as REACH_EPS, GRIP_AT and FREE_HAND of stancePose.js
const FI = 1 / Math.sqrt(0.0 * 0.0 + 1.0 * 1.0 + 0.25 * 0.25), FINGER_UP = 1.0 * FI, FINGER_OUT = -0.25 * FI, FF = 1 / Math.sqrt(0.0 * 0.0 + 0.07 * 0.07 + 0.14 * 0.14), FOOT_DOWN = -0.07 * FF, FOOT_ON = 0.14 * FF; // directions of the fingers and of a free foot (FINGERS, FREE_FOOT)
@inline function V(i: i32): V3 { return v3(TMP + <usize>(24 * i)); } const TMP = memory.data(24 * 64);
@inline function len(a: V3): f64 { return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
@inline function clamp1(x: f64): f64 { return Math.max(-1, Math.min(1, x)); }
@inline function atan2D(y: f64, x: f64): f64 { return atan2(y, x) / D; } @inline function asinD(x: f64): f64 { return asin(clamp1(x)) / D; } @inline function acosD(x: f64): f64 { return acos(clamp1(x)) / D; }
@inline function two(o: V3, a: V3, p: f64, b: V3, q: f64): void { o.set(a.x * p + b.x * q, a.y * p + b.y * q, a.z * p + b.z * q); } // p·a + q·b
@inline function plus(o: V3, a: V3, b: V3, t: f64): void { o.set(a.x + b.x * t, a.y + b.y * t, a.z + b.z * t); }
@inline function times(o: V3, a: V3, t: f64): void { o.set(a.x * t, a.y * t, a.z * t); }
@inline function perp(o: V3, v: V3, a: V3): void { const d = dot(v, a); o.set(v.x - a.x * d, v.y - a.y * d, v.z - a.z * d); norm(o, o); }
@inline function lerp(o: V3, a: V3, b: V3, t: f64): void { o.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t); }
@inline function sx(i: i32): V3 { return psv(M.O_ROOT + 3 * i); } @inline function mid(i: i32): V3 { return psv(M.O_MID + 3 * i); } @inline function end(i: i32): V3 { return psv(M.O_END + 3 * i); } @inline function tip(i: i32): V3 { return psv(M.O_TIP + 3 * i); }
@inline function put(i: i32, x: f64): void { s(PS, i, x); } @inline function num(i: i32): f64 { return ps(M.O_V + i); } @inline function V3at(p: usize, i: i32): V3 { return v3(p + (<usize>i << 3)); }

// ---- torso: axes of pelvis and chest, and every torso point relative to the hip bone ----
const BONE = memory.data(8 * 12 * 5), T_SHAPE = memory.data(24 * 16), T_HULL = memory.data(24 * 48), T_ROOT = memory.data(24 * 4), T_LUMBAR = v3(memory.data(24)), T_CHESTPT = v3(memory.data(24)), T_HEAD = v3(memory.data(24)), T_NECK = v3(memory.data(24)), AX = memory.data(72), KX = v3(memory.data(24)), BONE_V = v3(memory.data(24)); let bend = 0.0, bends = false;
function bent(o: usize, share: f64): void { const P = PS + (M.O_PELVIS << 3); if (!bends || share == 0) { memory.copy(o, P, 72); return; } for (let i = 0; i < 3; i++) rotate(at(o, i), at(P, i), KX, bend * share); }
@inline function bone(k: i32): usize { return BONE + <usize>(96 * k); }
function onChest(o: V3, p: V3): void { sub(BONE_V, p, bdv(M.TCHEST)); comb(BONE_V, psv(M.O_CHEST), BONE_V.x, BONE_V.y, BONE_V.z); o.set(T_CHESTPT.x + BONE_V.x, T_CHESTPT.y + BONE_V.y, T_CHESTPT.z + BONE_V.z); }
function turnAll(k: V3, a: f64): void { KX.copy(k); for (let i = 0; i < 3; i++) rotate(at(AX, i), at(AX, i), KX, a); }
function torso(): void {
  const r = at(AX, 0), u = at(AX, 1), f = at(AX, 2), PEL = psv(M.O_PELVIS), CH = psv(M.O_CHEST); r.copy(pbv(M.FU)); u.copy(pbv(M.FV)); times(f, pbv(M.FN), -1); turnAll(u, num(3)); turnAll(f, num(4)); turnAll(r, num(5)); memory.copy(PS + (M.O_PELVIS << 3), AX, 72);
  const a = -num(6), b = num(7), c = num(8), w = V(0); w.set(r.x * a + f.x * b + u.x * c, r.y * a + f.y * b + u.y * c, r.z * a + f.z * b + u.z * c); bend = len(w); bends = bend > 1e-9; if (bends) times(KX, w, 1 / bend); // spine: one rotation vector
  bent(PS + (M.O_CHEST << 3), 1); const L0 = bdv(M.TL0), n = <i32>bd(M.NSEG); comb(T_LUMBAR, PEL, L0.x, L0.y, L0.z);
  v3(bone(0)).set(0, 0, 0); memory.copy(bone(0) + 24, PS + (M.O_PELVIS << 3), 72);
  if (n) { T_CHESTPT.set(0, 0, 0); for (let i = 0; i < n; i++) { const q = bdv(M.SEG + 3 * i), o = V(0), B = bone(i + 1); comb(o, v3(bone(i) + 24), q.x, q.y, q.z); T_CHESTPT.set(T_CHESTPT.x + o.x, T_CHESTPT.y + o.y, T_CHESTPT.z + o.z); v3(B).copy(T_CHESTPT); if (i === n - 1) memory.copy(B + 24, PS + (M.O_CHEST << 3), 72); else bent(B + 24, <f64>(i + 1) / <f64>n); } }
  else { const o = V(0); sub(o, bdv(M.TCHEST), L0); comb(o, CH, o.x, o.y, o.z); T_CHESTPT.set(T_LUMBAR.x + o.x, T_LUMBAR.y + o.y, T_LUMBAR.z + o.z); }
  onChest(T_HEAD, bdv(M.THEAD)); if (bd(M.HASNECK) != 0) onChest(T_NECK, bdv(M.TNECK)); onChest(at(T_ROOT, 0), bdv(M.TSH)); onChest(at(T_ROOT, 1), bdv(M.TSH + 3)); for (let i = 0; i < 2; i++) { const h = bdv(M.THIP + 3 * i); comb(at(T_ROOT, 2 + i), PEL, h.x, h.y, h.z); }
  const H = bone(4); v3(H).set(0, 0, 0); v3(H + 24).set(1, 0, 0); v3(H + 48).set(0, 1, 0); v3(H + 72).set(0, 0, 1); // (the balls of the head: relative to the head bone, turned later)
  const nS = <i32>bd(M.NSHAPE); for (let i = 0; i < nS; i++) { const q = BSHAPE + <usize>(48 * i), B = bone(<i32>g(q, 0)), o = V(0), p = v3(B); comb(o, v3(B + 24), g(q, 1), g(q, 2), g(q, 3)); at(T_SHAPE, i).set(p.x + o.x, p.y + o.y, p.z + o.z); }
  const nH = <i32>bd(M.NHULL); for (let i = 0; i < nH; i++) { const q = BHULL + <usize>(144 * i), o = V(0), h = at(T_HULL, i), m = <i32>g(q, 6); h.set(0, 0, 0); for (let k = 0; k < m; k++) { const e = q + <usize>(8 * (7 + 5 * k)), B = bone(<i32>g(e, 0)), p = v3(B), t = g(e, 4); comb(o, v3(B + 24), g(e, 1), g(e, 2), g(e, 3)); h.set(h.x + (p.x + o.x) * t, h.y + (p.y + o.y) * t, h.z + (p.z + o.z) * t); } } // (the part that moves with the trunk)
}

// ---- the head: the turn with the least load on the neck (stancePose.js HEAD) ---- The answers are kept: same chest and same place of the head to the last bit → the same answer
const AIMS = memory.data(8 * 28 * 32), ENDS = memory.data(64); const aimOf = v3(memory.data(24)); let aims = 0, aimNext = 0, aim: usize = 0; // per entry: chest (9), neck → head bone (3), turn of least load (2), per target: [there, direction (3), answer (3)] twice
let h0 = 0.0, h1 = 0.0, h2 = 0.0, g0 = 0.0, g1 = 0.0, g2 = 0.0; // in the axes of the chest (right, up, backward)
export function forgetPose(): void { aims = 0; aimNext = 0; for (let i = 0; i < FEET; i++) s(FOOTS + <usize>(8 * FOOT_N * i), 0, NaN); } // another body
@inline function bothEnds(x: f64, p: i32, m: i32): f64 { return exp(g(ENDS, p) * (x - g(ENDS, p + 1))) + exp(g(ENDS, m) * (-x - g(ENDS, m + 1))); }
function load(p: f64, q: f64): f64 {
  const a = Math.sqrt(p * p + q * q), x = a > 1e-12 ? p / a : 0, y = a > 1e-12 ? q / a : 1, c = cos(a), n = sin(a), u0 = x * y * (1 - c), u1 = c + y * y * (1 - c), u2 = x * n, UP = cb(M.HEAD_UP), b = cb(M.NECK_SHARE) * a; // up axis of the head
  const cn = cos(b), sn = sin(b), d = (x * h0 + y * h1) * (1 - cn), m0 = h0 * cn + y * h2 * sn + x * d + u0 * UP, m1 = h1 * cn - x * h2 * sn + y * d + u1 * UP, m2 = h2 * cn + (x * h1 - y * h0) * sn + u2 * UP; // neck → centre of mass
  const nr = m1 * g2 - m2 * g1, nu = m2 * g0 - m0 * g2, nf = m1 * g0 - m0 * g1; // moment that the muscles have to give
  const f0 = -y * n, f1 = x * n, w = (u0 * -c - u2 * f0) / (1 + u1), r0 = f0 * u1 - u0 * f1 - u2 * w, r2 = -c * u1 - u2 * f1 + u0 * w; // front of the head, the bend of the neck taken off
  const N = M.NECKMAX, A = nr / (nr < 0 ? bd(N + 1) : bd(N)), B = nf / bd(N + 2), C = nu / bd(N + 3), T = cb(M.AT_NORM);
  return A * A + B * B + C * C + T * T * (bothEnds(atan2(-u2, u1) / D, 0, 2) + bothEnds(asin(clamp1(u0)) / D, 4, 4) + bothEnds(atan2(r0, -r2) / D, 6, 6));
}
@inline function curved(x: f64): f64 { return x > 0.002 ? x : 0.02; } // curvature for a step of Newton; where there is none (or a hill) a careful step, still downhill
function useHead(A: usize): void { // the numbers of `load` for this entry
  const r = v3(A), u = v3(A + 24), f = v3(A + 48), h = v3(A + 72), w = bd(M.MASS) * 9.81 * bd(M.HEADPART); h0 = dot(h, r); h1 = dot(h, u); h2 = -dot(h, f); g0 = w * r.y; g1 = w * u.y; g2 = -w * f.y; const k = 2 * log(cb(M.AT_RATIO));
  for (let i = 0; i < 4; i++) { const a = cb(M.NECK + 2 * i), z = cb(M.NECK + 2 * i + 1); s(ENDS, 2 * i, k / Math.max(1, z - a)); s(ENDS, 2 * i + 1, a); }
}
function aimFor(h: V3): usize {
  const C = PS + (M.O_CHEST << 3); for (let i = 0; i < aims; i++) { const A = AIMS + <usize>(224 * i); if (g(A, 9) != h.x || g(A, 10) != h.y || g(A, 11) != h.z) continue; let same = true; for (let k = 0; same && k < 9; k++) same = g(A, k) == g(C, k); if (same) return A; }
  const A = AIMS + <usize>(224 * aimNext); aimNext = (aimNext + 1) & 31; if (aims < 32) aims++; memory.copy(A, C, 72); v3(A + 72).copy(h); s(A, 14, 0); s(A, 21, 0); useHead(A);
  let p = 0.0, q = 0.0, now = load(0, 0); const e = 1e-3;
  for (let i = 0; i < 40; i++) {
    const a1 = load(p + e, q), a2 = load(p - e, q), b1 = load(p, q + e), b2 = load(p, q - e), c1 = load(p + e, q + e), c2 = load(p - e, q - e), gp = (a1 - a2) / (2 * e), gq = (b1 - b2) / (2 * e);
    const AA = (a1 + a2 - 2 * now) / (e * e), G = (b1 + b2 - 2 * now) / (e * e), B = (c1 + c2 - a1 - a2 - b1 - b2 + 2 * now) / (2 * e * e), mid = (AA + G) / 2, dif = hypot2((AA - G) / 2, B), th = atan2(2 * B, AA - G) / 2, cx = cos(th), sn = sin(th);
    const u1 = -(cx * gp + sn * gq) / curved(mid + dif), u2 = (sn * gp - cx * gq) / curved(mid - dif), big = Math.max(1, hypot2(u1, u2) / 0.5), dp = (cx * u1 - sn * u2) / big, dq = (sn * u1 + cx * u2) / big; // always downhill
    let t = 1.0, y = load(p + dp, q + dq); while (y > now && t > 1e-6) { t /= 2; y = load(p + t * dp, q + t * dq); } if (y > now) break; p += t * dp; q += t * dq; now = y; if (t * hypot2(dp, dq) < 1e-9) break;
  }
  s(A, 12, p); s(A, 13, q); return A;
}
const AIMV = v3(memory.data(24)), XV = v3(memory.data(24)), ZV = v3(memory.data(24)); let turnP = 0.0, turnQ = 0.0;
function onEdge(o: f64): void { // direction on the edge of the circle round the target → the turn that points the head there
  const E = cb(M.EYES) * D, cE = cos(E), sE = sin(E), co = cos(o) * sE, so = sin(o) * sE, ga = AIMV.x * cE + XV.x * co + ZV.x * so, gb = AIMV.y * cE + XV.y * co + ZV.y * so, gc = AIMV.z * cE + XV.z * co + ZV.z * so, l = Math.sqrt(ga * ga + gb * gb), b = atan2(l, -gc) / Math.max(1e-12, l); turnP = gb * b; turnQ = -ga * b;
}
@inline function onEdgeLoad(o: f64): f64 { onEdge(o); return load(turnP, turnQ); }
function find(A: usize, to: V3 | null, i: i32, out: usize): void { // → [turn about the right axis, about the up axis, how far beyond the range it was]
  let p = g(A, 12), q = g(A, 13); const S = A + <usize>(8 * (14 + 7 * i)); // (space for the answer per target)
  if (to) {
    if (g(S, 0) != 0 && g(S, 1) == to.x && g(S, 2) == to.y && g(S, 3) == to.z) { memory.copy(out, S + 32, 24); return; }
    const a = Math.sqrt(p * p + q * q), sn = a > 1e-12 ? sin(a) / a : 0, f = V(1), x = V(2); f.set(-q * sn, p * sn, -cos(a)); AIMV.set(dot(to, v3(A)), dot(to, v3(A + 24)), -dot(to, v3(A + 48))); cross(x, f, AIMV);
    if (atan2(len(x), dot(f, AIMV)) > cb(M.EYES) * D) {
      useHead(A); perp(XV, f, AIMV); cross(ZV, AIMV, XV); const e = 1e-3; let o = 0.0, now = onEdgeLoad(0);
      for (let k = 0; k < 40; k++) { const m = onEdgeLoad(o + e), n = onEdgeLoad(o - e), gr = (m - n) / (2 * e), c = (m + n - 2 * now) / (e * e), H = c > 5e-4 ? c : 0.005; let d = Math.max(-0.5, Math.min(0.5, -gr / H)), y = onEdgeLoad(o + d); while (y > now && Math.abs(d) > 1e-9) { d /= 2; y = onEdgeLoad(o + d); } if (y > now) break; o += d; now = y; if (Math.abs(d) < 1e-9) break; }
      onEdge(o); p = turnP; q = turnQ;
    }
  }
  const over = hypot2(q / D / cb(M.NECK + 6), p / D / (p > 0 ? cb(M.NECK + 2) : cb(M.NECK))), b = over > 1; const x = b ? p / over : p, y = b ? q / over : q, z = b ? over : 1; s(out, 0, x); s(out, 1, y); s(out, 2, z);
  if (to) { s(S, 0, 1); v3(S + 8).copy(to); v3(S + 32).set(x, y, z); }
}
function lookAt(A: usize, i: i32, out: usize): void { // at target i of the situation (0: look, 1: lookTo) from where the head is
  const L = i ? M.LOOKTO : M.LOOK; if (pb(L) == 0) { find(A, null, i, out); return; } const to = V(3); sub(to, pbv(L + 1), psv(M.O_AIMHEAD)); norm(to, to); find(A, to, i, out);
}
export function fillAims(): void { const A = aimFor(psv(M.O_AIMOF)), G = PS + (M.O_GOT << 3), mix = pb(M.LOOKTO) != 0 ? pb(M.MIX) : 0; if (1 - mix != 0) lookAt(A, 0, G); if (mix != 0) lookAt(A, 1, G + 48); find(A, null, 0, G + 24); }

// ---- joint angles (degrees), the same definitions as anatomy.js ----
function carry2(o1: V3, a1: V3, o2: V3, a2: V3, a: V3, b: V3): void { // two vectors along with the smallest rotation that brings a onto b
  const k = V(4); cross(k, a, b); const n = len(k); if (n < 1e-9) { o1.copy(a1); o2.copy(a2); return; } times(k, k, 1 / n); const w = atan2(n, dot(a, b)); rotate(o1, a1, k, w); rotate(o2, a2, k, w);
}
@inline function twist(v: V3, r0: V3, r90: V3): f64 { return atan2D(dot(v, r90), dot(v, r0)); }
@inline function excess(x: f64, lo: f64, hi: f64): f64 { return x > hi ? x - hi : x < lo ? lo - x : 0; }
@inline function fw(x: f64): f64 { return x <= -90 ? x + 360 : x > 270 ? x - 360 : x; }
@inline function ang(n: i32): usize { return PS + (<usize>(M.O_ANG + 9 * n) << 3); } @inline function zero(n: i32, i: i32): f64 { return bd(M.ZERO + 4 * n + i); }
@inline function beyond(flex: f64, abd: f64, rot: f64): f64 { const H = M.HIP; return excess(flex, -cb(H + 2), cb(H)) + excess(abd, -cb(H + 12), cb(H + 8)) + excess(rot, -cb(H + 18), cb(H + 14)); }
// The foot under the shin (anatomy.js THE FOOT): the shin turns in the knee about its own length as far as the knee goes, the ankle does the rest; then up and down about the axis across the shin, tilt, turn about the axis square to the sole
export function kneeTurn(turn: f64, kf: f64): f64 { const k = Math.min(1, Math.max(0, kf) / 90); return Math.max(-cb(M.KNEE + 5) * k, Math.min(cb(M.KNEE + 3) * k, turn)); }
function legAngles(n: i32, d: V3, sd: V3, front: V3): void { // d, sd = direction of thigh, shin; front = front of the thigh; the foot: its axes in O_FOOT. yaw = shin rotation + foot turn together
  const r = psv(M.O_PELVIS), u = psv(M.O_PELVIS + 3), f = psv(M.O_PELVIS + 6), sg = side(n), df = dot(d, f), du = dot(d, u), ref = V(5), r90 = V(6), A = ang(n); let flex = fw(atan2D(df, -du)), abd = asinD(d.x * (r.x * sg) + d.y * (r.y * sg) + d.z * (r.z * sg));
  two(ref, u, df, f, -du); if (dot(ref, ref) < 1e-8) ref.copy(f); else norm(ref, ref); cross(r90, d, ref); if (r90.x * (r.x * -sg) + r90.y * (r.y * -sg) + r90.z * (r.z * -sg) < 0) times(r90, r90, -1); let rot = atan2D(dot(front, r90), dot(front, ref)); const z = zero(n, 0);
  if (!(Math.abs(abd) < 45 && flex > -60 && flex < 150)) { const x = rot + 180, f2 = fw(flex + 180), a2 = (abd >= 0 ? 180.0 : -180.0) - abd, r2 = x > 180 ? x - 360 : x <= -180 ? x + 360 : x; if (beyond(f2, a2, r2 - z) < beyond(flex, abd, rot - z)) { flex = f2; abd = a2; rot = r2; } }
  const kf = acosD(dot(d, sd)), kr = kf * D, S = V(5), m = V(6), so = psv(M.O_FOOT + 12 * (n - 2) + 6), U = psv(M.O_FOOT + 12 * (n - 2) + 9); two(S, front, cos(kr), d, sin(kr)); perp(S, S, sd); cross(m, sd, S); times(m, m, -sg); // S, m = front and inner side of the shin before it turns
  const w = kneeTurn(atan2D(dot(so, m), dot(so, S)), kf), cw = cos(w * D), nw = sin(w * D), uS = dot(U, S) * cw + dot(U, m) * nw, uM = dot(U, m) * cw - dot(U, S) * nw, us = dot(U, sd), oS = dot(so, S) * cw + dot(so, m) * nw, oM = dot(so, m) * cw - dot(so, S) * nw, os = dot(so, sd);
  s(A, 0, flex); s(A, 1, abd); s(A, 2, rot - z); s(A, 3, kf); s(A, 4, w + atan2D(oM, os * uS - oS * us) - zero(n, 1) - zero(n, 2)); s(A, 5, atan2D(-uS, -us) - zero(n, 3)); s(A, 6, -asinD(uM)); put(M.O_HASANG + n, 1); // (6: tilt of the foot against the shin: + = sole turned inward)
}
function armAngles(n: i32, h: V3, a: V3, ab: V3, fi: V3, th: V3): void { // h, a = direction of upper arm, forearm; ab = front of the upper arm; fi, th = direction of the fingers, the thumb
  const C = psv(M.O_CHEST), Cr = C, Cu = psv(M.O_CHEST + 3), Cf = psv(M.O_CHEST + 6), sg = side(n), A = ang(n), hb = V(10), R = bdv(M.REST + 3 * n), c1 = V(11), c2 = V(12);
  comb(hb, C, R.x, R.y, R.z); norm(hb, hb); s(A, 0, asinD(-dot(h, Cf))); s(A, 1, acosD(-dot(h, Cu))); s(A, 2, asinD(-dot(h, Cr) * sg)); carry2(c1, Cf, c2, Cu, hb, h); s(A, 3, twist(ab, c1, c2) - zero(n, 0));
  const ef = acosD(dot(h, a)), fr = ef * D, T = V(11), P = V(12), t0 = V(13); s(A, 4, ef); two(T, ab, cos(fr), h, -sin(fr)); perp(T, T, a); cross(P, a, T); times(P, P, -sg); perp(t0, th, fi); two(t0, t0, dot(fi, a), fi, -dot(t0, a)); norm(t0, t0);
  const pro = twist(t0, T, P), p = pro * D, cp = cos(p), sp = sin(p), tr = V(13), pr = V(14), fa = dot(fi, a); two(tr, T, cp, P, sp); two(pr, P, cp, T, -sp); s(A, 5, pro - zero(n, 1)); s(A, 6, atan2D(dot(fi, pr), fa) - zero(n, 2)); s(A, 7, atan2D(dot(fi, tr), fa) - zero(n, 3)); put(M.O_HASANG + n, 1);
}
export const DIRS = memory.data(24 * 5); // directions for `angles`: of thigh, shin, front of the thigh (its foot: whatever stands in O_FOOT) · of upper arm, forearm, front of the upper arm, fingers, thumb
export function angles(n: i32): void { if (n > 1) legAngles(n, at(DIRS, 0), at(DIRS, 1), at(DIRS, 2)); else armAngles(n, at(DIRS, 0), at(DIRS, 1), at(DIRS, 2), at(DIRS, 3), at(DIRS, 4)); } // of limb n by itself, with the axes in PS
function trunkAngles(o: i32, P: i32, C: i32): void { const Cu = psv(C + 3), f = V(5), x = V(6), Pr = psv(P), Pu = psv(P + 3), Pf = psv(P + 6); carry2(f, psv(C + 6), x, Cu, Cu, Pu); put(o, atan2D(dot(Cu, Pf), dot(Cu, Pu))); put(o + 1, asinD(dot(Cu, Pr))); put(o + 2, atan2D(dot(f, Pr), dot(f, Pf))); }

// ---- limbs ----
export const SPOT = memory.data(8 * 32); // a hold that is no hold of the situation (footSpot)
export const SOLE_ON = memory.data(8 * 64); // the two holds that the foot in the air goes from and to (stancePose.js SHOE IN THE AIR)
const NOW = memory.data(8 * 32); // the hold where it is now: [.., place (8), sideways, up, out, wrist] as in the situation
let part = 0.0, twoShort = 0.0; const OUT = v3(memory.data(24)), E_ = v3(memory.data(24)), BEND = v3(memory.data(24)), Q_ = v3(memory.data(24));
function limbNow(L: usize, n: i32): bool { // → NOW; true = a hand that turns about its hold (part = how far)
  memory.copy(NOW, L, 256); const k = g(L, M.L_NK), p = V3at(NOW, M.L_P), a = V3at(NOW, M.L_SIDE), up = V3at(NOW, M.L_UP), out = V3at(NOW, M.L_OUT), w = V3at(NOW, M.L_WRIST);
  if (k == k) { const i = <i32>g(L, M.L_NI), x = num(i), y = num(i + 1), z = num(i + 2), dx = (a.x * x + up.x * y + out.x * z) * k, dy = (a.y * x + up.y * y + out.y * z) * k, dz = (a.z * x + up.z * y + out.z * z) * k; p.set(p.x + dx, p.y + dy, p.z + dz); w.set(w.x + dx, w.y + dy, w.z + dz); } // its own deviation from the fixed way
  const lean = g(L, M.L_LEAN); if (n > 1 || lean != lean) return false; const j = <i32>pb(M.LEANV) + n; part = j < <i32>ps(M.O_NV) ? num(j) : 1;
  const t = part * lean, c = cos(t), q = sin(t), ux = up.x * c - out.x * q, uy = up.y * c - out.y * q, uz = up.z * c - out.z * q; out.set(out.x * c + up.x * q, out.y * c + up.y * q, out.z * c + up.z * q); up.set(ux, uy, uz);
  w.set(p.x - ux * HOLD_UP + out.x * HOLD_OUT, p.y - uy * HOLD_UP + out.y * HOLD_OUT, p.z - uz * HOLD_UP + out.z * HOLD_OUT); return true;
}
function handOn(n: i32): void { const L = M.PB + (<usize>(M.LIMB + 32 * n) << 3), on = limbNow(L, n), H = M.O_HANDAX + 18 * n; tip(n).copy(V3at(NOW, M.L_P)); end(n).copy(V3at(NOW, M.L_WRIST)); put(H, on ? 1 : 0); if (on) { put(H + 1, g(L, M.L_LEAN)); put(H + 2, part); psv(H + 3).copy(V3at(NOW, M.L_P)); psv(H + 6).copy(V3at(NOW, M.L_SIDE)); psv(H + 9).copy(V3at(NOW, M.L_UP)); psv(H + 12).copy(V3at(NOW, M.L_OUT)); psv(H + 15).copy(V3at(NOW, M.L_WRIST)); } }
@inline function toe(n: i32): i32 { return M.O_FOOT + 12 * (n - 2); }
function soleAxes(F: i32): void { const t = psv(F), r = psv(F + 3), n = V(15); cross(n, r, t); const c = bd(M.PITCH), q = bd(M.PITCH + 1); two(psv(F + 6), t, c, n, q); two(psv(F + 9), n, c, t, -q); }
// Which point of the sole stands on the contact point (stancePose.js: "the nearest to the ball for which the shoe fits in front of the wall") → soleX, soleY
let soleX = 0.0, soleY = 0.0, topX = 0.0, topY = 0.0, reach = 0.0; const ARMS = memory.data(24 * 256);
function onSole(a: f64, b: f64, need: f64): void { // the points at least `need` towards the wall lie beyond one straight line across the front of the sole, so the nearest is on that line
  if (need <= 0) { soleX = 0; soleY = 0; return; } if (need >= reach) { soleX = topX; soleY = topY; return; } const g2 = a * a + b * b, N = <i32>bd(M.NFRONT); let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < N; i++) { const j = i + 1 === N ? 0 : i + 1, px = g(BFRONT, 2 * i), py = g(BFRONT, 2 * i + 1), qx = g(BFRONT, 2 * j), qy = g(BFRONT, 2 * j + 1), p = px * a + py * b, q = qx * a + qy * b; if ((p >= need) === (q >= need)) continue; const w = (need - p) / (q - p), t = (px + (qx - px) * w) * -b + (py + (qy - py) * w) * a; lo = Math.min(lo, t); hi = Math.max(hi, t); }
  const t = Math.max(lo, Math.min(hi, 0)); soleX = (need * a - t * b) / g2; soleY = (need * b + t * a) / g2;
}
const FITS = 1e-4, NEAR_ZERO = 1e-8; let count = 0;
function lack(need: f64, a: f64, b: f64, m: f64, p: V3, so: V3, r: V3): f64 { // how much the shoe is short of fitting
  onSole(a, b, need); const y = m * soleY, ox = p.x - so.x * soleX - r.x * y, oy = p.y - so.y * soleX - r.y * y, oz = p.z - so.z * soleX - r.z * y, w = <usize>pb(M.WALL); let d = Infinity; for (let k = 0; k < count; k++) { const q = at(ARMS, k); d = Math.min(d, W_.wallDist(w, NaN, ox + q.x, oy + q.y, oz + q.z, d)); } return FITS - d;
}
function standsOn(n: i32, F: i32, p: V3, room: f64, cO: V3): void {
  const so = psv(F + 6), r = psv(F + 3), U = psv(F + 9), m = -side(n), a = -dot(so, cO), b = -dot(r, cO) * m, u = -dot(U, cO); count = <i32>bd(M.NPOINT);
  let far = -Infinity, first = 0; for (let i = 0; i < count; i++) { const q = at(BPOINT, i), x = q.x * a + q.y * b + q.z * u; if (x > far) { far = x; first = i; } } reach = -Infinity; const N = <i32>bd(M.NFRONT); for (let i = 0; i < N; i++) { const x = g(BFRONT, 2 * i) * a + g(BFRONT, 2 * i + 1) * b; if (x > reach) { reach = x; topX = g(BFRONT, 2 * i); topY = g(BFRONT, 2 * i + 1); } }
  let x0 = Math.max(0, Math.min(reach, far - Math.max(0, room - FITS))); if (pb(M.BARE) == 0) { onSole(a, b, x0); return; }
  for (let k = 0; k < count; k++) { const q = at(BPOINT, k === 0 ? first : k <= first ? k - 1 : k), x = q.x, y = m * q.y, z = q.z; at(ARMS, k).set(so.x * x + r.x * y + U.x * z, so.y * x + r.y * y + U.y * z, so.z * x + r.z * y + U.z * z); } // (the point nearest to a flat wall first: then the others are soon known to be further away)
  let f0 = lack(x0, a, b, m, p, so, r); if (Math.abs(f0) < NEAR_ZERO || (f0 < 0 && x0 == 0) || (f0 > 0 && x0 >= reach)) { onSole(a, b, x0); return; }
  let x1 = x0, f1 = f0; for (let i = 0; i < 40 && f1 * f0 > 0; i++) { x0 = x1; f0 = f1; x1 = Math.max(0, Math.min(reach, x1 + 1.5 * f1 + Math.sign(f1) * 1e-6)); if (x1 == x0) { onSole(a, b, x1); return; } f1 = lack(x1, a, b, m, p, so, r); } // a bracket, then the regula falsi (Illinois)
  for (let i = 0; i < 60 && Math.abs(f1) >= NEAR_ZERO && Math.abs(x1 - x0) > 1e-12; i++) { const x = x1 - f1 * (x1 - x0) / (f1 - f0), f = lack(x, a, b, m, p, so, r); if (f * f1 < 0) { x0 = x1; f0 = f1; } else f0 /= 2; x1 = x; f1 = f; }
  onSole(a, b, x1);
}
// The last feet put down (a foot that stands stays the same along a path): [foot, turn, heel, wall, generation, its hold (15 numbers: place, axes, room …)] → axes (12), place on the sole (2), ankle, ball
const FEET = 16, FOOT_N = 40, FOOTS = memory.data(8 * 40 * 16); let footNext = 0;
function footOn(n: i32, L: usize): void {
  const way = g(L, M.L_SOLE), air = way == way; let airX = 0.0, airY = 0.0; for (let k = 0; air && k < 2; k++) { const w = k === 0 ? 1 - way : way; soleSpot(n, k); airX += w * ps(M.O_ON + 2 * (n - 2)); airY += w * ps(M.O_ON + 2 * (n - 2) + 1); }
  limbNow(L, n); const psi = num(9 + n + 2), phi = num(11 + n + 2), p = V3at(NOW, M.L_P), a = V3at(NOW, M.L_SIDE), up = V3at(NOW, M.L_UP), out = V3at(NOW, M.L_OUT), room = g(NOW, M.L_ROOM), F = toe(n), wall = pb(M.BARE) != 0 ? pb(M.WALL) : -1, known = wall != 0 && !air; // (a wall that the page computes is asked every time)
  for (let i = 0; known && i < FEET; i++) { const q = FOOTS + <usize>(8 * FOOT_N * i); if (g(q, 0) != <f64>n || g(q, 1) != psi || g(q, 2) != phi || g(q, 3) != wall || g(q, 4) != <f64>W_.generation || !(g(q, 5) == room || (room != room && g(q, 5) != g(q, 5)))) continue; let same = true; for (let k = 0; same && k < 12; k++) same = g(q, 6 + k) == g(NOW, M.L_P + k); if (!same) continue;
    memory.copy(PS + (<usize>F << 3), q + 144, 96); put(M.O_ON + 2 * (n - 2), g(q, 30)); put(M.O_ON + 2 * (n - 2) + 1, g(q, 31)); end(n).copy(v3(q + 256)); tip(n).copy(v3(q + 280)); return; }
  const sg = side(n), t = psi * sg, cs = cos(t), sn = sin(t), cp = cos(phi), sp = sin(phi), h = V(16), T = psv(F), R = psv(F + 3), len_ = bd(M.FOOTLEN); two(h, a, sn, out, -cs); two(R, a, cs, out, sn); two(T, h, cp, up, -sp); soleAxes(F);
  const x = -sn * cp, z = cs * cp, E = end(n), B = tip(n); E.set(p.x + (a.x * x + up.x * sp + out.x * z) * len_, p.y + (a.y * x + up.y * sp + out.y * z) * len_, p.z + (a.z * x + up.z * sp + out.z * z) * len_); B.copy(p); let ox = 0.0, oy = 0.0;
  if (room == room && bd(M.NPOINT) > 0) { if (air) { ox = airX; oy = airY; } else { standsOn(n, F, p, room, out); ox = soleX; oy = soleY; } const so = psv(F + 6), y = sg * oy, bx = R.x * y - so.x * ox, by = R.y * y - so.y * ox, bz = R.z * y - so.z * ox; B.set(B.x + bx, B.y + by, B.z + bz); E.set(E.x + bx, E.y + by, E.z + bz); } // the ball of the foot is not (always) on the contact point
  put(M.O_ON + 2 * (n - 2), ox); put(M.O_ON + 2 * (n - 2) + 1, oy); if (!known) return;
  const q = FOOTS + <usize>(8 * FOOT_N * footNext); footNext = (footNext + 1) % FEET; s(q, 0, <f64>n); s(q, 1, psi); s(q, 2, phi); s(q, 3, wall); s(q, 4, <f64>W_.generation); s(q, 5, room); memory.copy(q + 48, NOW + (M.L_P << 3), 96); memory.copy(q + 144, PS + (<usize>F << 3), 96); s(q, 30, ox); s(q, 31, oy); v3(q + 256).copy(E); v3(q + 280).copy(B);
}
export function footSpot(n: i32): void { footOn(n, SPOT); }
export function soleSpot(n: i32, k: i32): void { footOn(n, SOLE_ON + (<usize>k << 8)); }
function cutOff(n: i32): void { // a loose limb reaches no further than its own length: its end (and the tip beyond it) comes back along the line to shoulder / hip
  const w = V(17), e = end(n), t = tip(n); sub(w, e, sx(n)); const l = len(w), most = bd(2 * n) + bd(2 * n + 1) - EPS; if (l <= most) { put(M.O_LAG, 0); return; } const b = most / l - 1, x = w.x * b, y = w.y * b, z = w.z * b; e.set(e.x + x, e.y + y, e.z + z); t.set(t.x + x, t.y + y, t.z + z); put(M.O_LAG, l - most);
}
function twoBones(n: i32, q: V3): void { // two bones between root and end; the joint sticks out to the side of q → mid, OUT, E_, BEND (across the first bone, to the side the second folds to), twoShort
  const R = sx(n), l1 = bd(2 * n), l2 = bd(2 * n + 1), w = V(18); sub(w, end(n), R); const dist = len(w); times(E_, w, 1 / dist); const lo = Math.abs(l1 - l2) + EPS, d = Math.min(l1 + l2 - 1e-9, Math.max(lo, dist)), c = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), t = Math.sqrt(Math.max(0, 1 - c * c)); perp(OUT, q, E_);
  const a = l1 * c, b = l1 * t; mid(n).set(R.x + (E_.x * a + OUT.x * b), R.y + (E_.y * a + OUT.y * b), R.z + (E_.z * a + OUT.z * b)); BEND.set(E_.x * t - OUT.x * c, E_.y * t - OUT.y * c, E_.z * t - OUT.z * c); twoShort = Math.max(0, lo - dist);
}
// A hand that turns about its hold, asked again on the same torso with the wrist and the fingers at the same place to the last digit: its angles are taken over, although its turn can differ in the last digit.
// So the last digit of these angles can depend on the pose before. It is kept because every answer has to stay the same as before this kernel; without `known` and `keep` it is gone.
// Per situation (kernelData.js useProblem changes it): the 6 numbers of the torso, how often they changed, per hand: that count, swivel, shoulder, wrist, fingers, angles (8)
export const MEMO = memory.data(8 * 64);
@inline function sameV(p: usize, a: V3): bool { return g(p, 0) == a.x && g(p, 1) == a.y && g(p, 2) == a.z; }
function known(n: i32): bool { const q = MEMO + <usize>(64 + 192 * n); if (!(g(q, 0) == g(MEMO, 6) && g(q, 1) == num(9 + n) && sameV(q + 16, sx(n)) && sameV(q + 40, end(n)) && sameV(q + 64, tip(n)))) return false; memory.copy(ang(n), q + 88, 64); put(M.O_HASANG + n, 1); return true; }
function keep(n: i32): void { const q = MEMO + <usize>(64 + 192 * n); s(q, 0, g(MEMO, 6)); s(q, 1, num(9 + n)); v3(q + 16).copy(sx(n)); v3(q + 40).copy(end(n)); v3(q + 64).copy(tip(n)); memory.copy(q + 88, ang(n), 64); }
function sameTorso(): void { let same = g(MEMO, 6) != 0; for (let i = 0; i < 6; i++) if (g(MEMO, i) != num(3 + i)) { same = false; s(MEMO, i, num(3 + i)); } if (!same) s(MEMO, 6, g(MEMO, 6) + 1); }
function oneArm(n: i32, whole: bool): void {
  const loose = lm(n, M.L_LOOSE) != 0, H = M.O_HANDAX + 18 * n, e = V(19), F = V(20), h = V(21), a = V(22), A = ang(n); if (loose) cutOff(n); sub(e, end(n), sx(n)); norm(e, e); times(F, pbv(M.FV), -1); rotate(Q_, F, e, num(9 + n) * side(n)); twoBones(n, Q_); put(M.O_MISS, ps(M.O_MISS) + twoShort);
  const X = psv(M.O_AXIS + 3 * n), B = psv(M.O_ANT + 3 * n); cross(X, OUT, E_); norm(X, X); sub(h, mid(n), sx(n)); norm(h, h); sub(a, end(n), mid(n)); norm(a, a); B.copy(BEND); // the forearm bends towards the front of the upper arm
  const t = ps(H) != 0; if (t && whole && !loose && known(n)) return; const up = t ? psv(H + 9) : lmv(n, M.L_UP), out = t ? psv(H + 12) : lmv(n, M.L_OUT), fi = V(8), th = V(9); two(fi, up, FINGER_UP, out, FINGER_OUT); times(th, t ? psv(H + 6) : lmv(n, M.L_SIDE), -side(n)); armAngles(n, h, a, B, fi, th); if (loose) { s(A, 5, 0); s(A, 6, 0); s(A, 7, 0); } else if (t && whole) keep(n); // (the hand turns freely: the middle of the range: no limit, and practically no cost)
}
// A leg without a hold, or on its way to one: [thigh, its front, bend, foot and right of the foot in the axes of the shin]
const HANG = memory.data(24 * 5), LEGA = memory.data(72), LEGB = memory.data(72), SHIN = memory.data(72), DOWN = v3(memory.data<f64>([0, -1, 0])), UP_ = v3(memory.data<f64>([-0.0, 1, -0.0])); let hangBend = 0.0;
function hangingLeg(n: i32): void { // → HANG
  const S = M.SLOTS + 3 * (n - 2), vi = num(<i32>pb(S)), vj = num(<i32>pb(S + 1)), vk = num(<i32>pb(S + 2)), up = V(23), x = V(24), f = V(25), r = V(26), d = at(HANG, 0), sd = V(27), Pf = psv(M.O_PELVIS + 6); times(up, psv(M.O_PELVIS + 3), -1); const c = dot(up, DOWN); cross(x, up, DOWN); const l = len(x);
  if (l < 1e-9) { if (c > 0) f.copy(Pf); else times(f, Pf, -1); } else { times(x, x, 1 / l); rotate(f, Pf, x, atan2(l, c)); } cross(r, f, UP_); const w = -vk * side(n); rotate(d, DOWN, f, w); rotate(sd, r, f, w); rotate(d, d, sd, vi); rotate(at(HANG, 1), f, sd, vi); hangBend = vj; at(HANG, 2).set(-FOOT_DOWN, FOOT_ON, 0); at(HANG, 3).set(0, 0, 1);
}
@inline function inAxes(o: V3, A: usize, q: V3): void { const a = at(A, 0), b = at(A, 1), c = at(A, 2), x = q.x, y = q.y, z = q.z; o.set(a.x * x + b.x * y + c.x * z, a.y * x + b.y * y + c.y * z, a.z * x + b.z * y + c.z * z); }
function shinAxes(o: usize, d: V3, front: V3, sd: V3 | null, bend: f64): void { const c = cos(bend), q = sin(bend), n = V(28); if (sd) at(o, 0).copy(sd); else at(o, 0).set(d.x * c - front.x * q, d.y * c - front.y * q, d.z * c - front.z * q); two(at(o, 1), front, c, d, q); times(n, d, -1); cross(at(o, 2), front, n); }
function setLeg(n: i32, d: V3, front: V3, bend: f64, t: V3, r: V3): void { // thigh, knee and foot from such a description
  shinAxes(SHIN, d, front, null, bend); const sd = at(SHIN, 0), foot = V(29), h = sx(n), k = mid(n), e = end(n), F = toe(n), l1 = bd(2 * n), l2 = bd(2 * n + 1); inAxes(foot, SHIN, t); inAxes(psv(F + 3), SHIN, r); psv(F).copy(foot); plus(k, h, d, l1); plus(e, k, sd, l2); plus(tip(n), e, foot, bd(M.FOOTLEN));
  times(psv(M.O_AXIS + 3 * n), at(SHIN, 2), -1); psv(M.O_ANT + 3 * n).copy(front); soleAxes(F); put(M.O_BEND + n - 2, bend); put(M.O_HASBEND + n - 2, 1); legAngles(n, d, sd, front);
}
function between(o: usize, A: usize, B: usize, w: f64): void { // the axes A turned the part w of the way to the axes B
  let tr = 0.0; const k = V(30), c = V(31); k.set(0, 0, 0); for (let i = 0; i < 3; i++) { tr += dot(at(A, i), at(B, i)); cross(c, at(A, i), at(B, i)); k.set(k.x + c.x, k.y + c.y, k.z + c.z); } const l = len(k) / 2, a = atan2(l, (tr - 1) / 2); if (l < 1e-9) { memory.copy(o, w < 0.5 ? A : B, 72); return; } times(k, k, 0.5 / l); for (let i = 0; i < 3; i++) rotate(at(o, i), at(A, i), k, a * w);
}
function blendLeg(n: i32, w: f64): void { // a leg between its hold (w = 0) and hanging free (w = 1)
  const d = at(LEGA, 0), front = at(LEGA, 1), sd = V(32), m = V(33), F = toe(n), bend = g(ang(n), 3) * D; sub(d, mid(n), sx(n)); norm(d, d); sub(sd, end(n), mid(n)); norm(sd, sd); front.copy(psv(M.O_ANT + 3 * n)); hangingLeg(n); shinAxes(SHIN, d, front, sd, bend); at(LEGA, 2).copy(at(SHIN, 2));
  at(LEGB, 0).copy(at(HANG, 0)); at(LEGB, 1).copy(at(HANG, 1)); times(m, at(HANG, 0), -1); cross(at(LEGB, 2), at(HANG, 1), m); const O1 = V(34), O2 = V(37); between(changetype<usize>(O1), LEGA, LEGB, w);
  const t = psv(F), r = psv(F + 3); for (let i = 0; i < 2; i++) { const q = i ? r : t; at(LEGA, i).set(dot(at(SHIN, 0), q), dot(at(SHIN, 1), q), dot(at(SHIN, 2), q)); at(LEGB, i).copy(at(HANG, 2 + i)); } cross(at(LEGA, 2), at(LEGA, 0), at(LEGA, 1)); cross(at(LEGB, 2), at(LEGB, 0), at(LEGB, 1)); between(changetype<usize>(O2), LEGA, LEGB, w);
  setLeg(n, O1, V(35), bend + (hangBend - bend) * w, O2, V(38));
}
function oneLeg(n: i32): void {
  if (lm(n, M.L_LOOSE) != 0) cutOff(n); const e = V(40), d = V(41), sd = V(42); sub(e, end(n), sx(n)); norm(e, e); rotate(Q_, pbv(M.FN), e, -num(9 + n) * side(n)); twoBones(n, Q_); put(M.O_MISS, ps(M.O_MISS) + twoShort);
  const X = psv(M.O_AXIS + 3 * n), B = psv(M.O_ANT + 3 * n); cross(X, OUT, E_); norm(X, X); sub(d, mid(n), sx(n)); norm(d, d); sub(sd, end(n), mid(n)); norm(sd, sd); times(B, BEND, -1); legAngles(n, d, sd, B); // the shin bends backward
  const free = lm(n, M.L_FREE); if (free > 0) blendLeg(n, free);
}
function freeLeg(n: i32): void { hangingLeg(n); setLeg(n, at(HANG, 0), at(HANG, 1), hangBend, at(HANG, 2), at(HANG, 3)); }
// The skin of trunk and hips: its balls move with the trunk (fixed) and with the thigh · only = one leg that moved: the others stay
function hull(X: V3, only: i32): void {
  const N = <i32>bd(M.NHULL), l = V(44), f = V(45), m = V(46); let last = -1;
  for (let i = 0; i < N; i++) { const q = BHULL + <usize>(144 * i), n = <i32>g(q, 1), t = g(q, 2), T = at(T_HULL, i), c = psv(M.O_HULL + 3 * i), k = 1 - t; if (only >= 0 && n !== only) continue; const cx = X.x * k + T.x, cy = X.y * k + T.y, cz = X.z * k + T.z; if (n < 0) { c.set(cx, cy, cz); continue; }
    if (n !== last) { last = n; sub(l, mid(n), sx(n)); norm(l, l); perp(f, psv(M.O_ANT + 3 * n), l); cross(m, l, f); } const h = sx(n), x = g(q, 3), y = g(q, 4), z = g(q, 5); c.set(cx + t * (h.x + l.x * x + f.x * y + m.x * z), cy + t * (h.y + l.y * x + f.y * y + m.y * z), cz + t * (h.z + l.z * x + f.z * y + m.z * z)); }
}
// Direction of a free arm (stancePose.js: straight down like a pendulum, unless the own body is there) → HANGS
const CAPS = memory.data(32 * 512), HANGS = v3(memory.data(24)), HB = v3(memory.data(24)), ROW = 0.03, FIT = 0.003; let caps = 0, most = 0.0, found = false;
@inline function edge(d: f64, r: f64, s0: f64, s1: f64, a: f64, b: f64): f64 { const q = (b - a) / (s1 - s0), p = r + a - q * s0, k = d * d - p * p, t = k > 0 ? Math.min(s1, Math.max(s0, Math.sqrt(k / (1 - q * q)))) : s0, e = p + q * t; return (t * t + d * d - e * e) / (2 * t * d); } // smallest cosine that is still free
function cap(n: i32, x: f64, y: f64, z: f64, r: f64, dent: f64, from: f64, low: f64): void {
  const O = sx(n), wx = x - O.x, wy = y - O.y, wz = z - O.z, d = Math.sqrt(wx * wx + wy * wy + wz * wz), R = r - dent + FIT, l1 = bd(2 * n), l2 = bd(2 * n + 1), U0 = cb(M.CORE + 4), U1 = cb(M.CORE + 5), F0 = cb(M.CORE + 6), F1 = cb(M.CORE + 7);
  const c = Math.min(edge(d, R, from * l1, l1, U0 + (U1 - U0) * from, U1), edge(d, R, l1 + low * l2, l1 + l2, F0 + (F1 - F0) * low, F1)); if (c < 1 && caps < 512) { const q = CAPS + <usize>(32 * caps++), i = 1 / d; v3(q).set(wx * i, wy * i, wz * i); s(q, 3, c); }
}
function clear(h: V3): bool { for (let i = 0; i < caps; i++) { const q = CAPS + <usize>(32 * i); if (h.x * g(q, 0) + h.y * g(q, 1) + h.z * g(q, 2) > g(q, 3) + 1e-9) return false; } return true; }
function offerArm(h: V3): void { if (-h.y > most && clear(h)) { most = -h.y; HANGS.copy(h); found = true; } }
function hangDirection(n: i32): void {
  caps = 0; const nS = <i32>bd(M.NSHAPE); for (let i = 0; i < nS; i++) { const c = psv(M.O_SHAPE + 3 * i), r = g(BSHAPE, 6 * i + 4); if (g(BSHAPE, 6 * i) == 4) cap(n, c.x, c.y, c.z, r, cb(M.DENT + 4), 0.4, 0); else cap(n, c.x, c.y, c.z, r, cb(M.DENT), 0.6, 0.15); }
  for (let f = 2; f < 4; f++) for (let j = 0; j < 2; j++) { const a = j ? mid(f) : sx(f), b = j ? end(f) : mid(f), r0 = cb(M.CORE + 2 * j), r1 = cb(M.CORE + 2 * j + 1), s0 = j ? 0.0 : 0.3, w = V(47); sub(w, b, a); const k = Math.ceil(len(w) * (1 - s0) / ROW); for (let i = 0.0; i <= k; i += 1) { const t = s0 + (1 - s0) * i / k; cap(n, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t, r0 + (r1 - r0) * t, cb(M.DENT + 3), 0.4, 0); } }
  HANGS.copy(DOWN); if (clear(DOWN)) return; most = -2; found = false;
  for (let i = 0; i < caps; i++) { const a = v3(CAPS + <usize>(32 * i)), c = g(CAPS, 4 * i + 3); if (!(c > -1)) continue; const w = V(47), m = -a.y; w.set(DOWN.x - a.x * m, DOWN.y - a.y * m, DOWN.z - a.z * m); const l = len(w); if (l > 1e-9) { two(HB, a, c, w, Math.sqrt(1 - c * c) / l); offerArm(HB); } }
  for (let i = 0; i < caps; i++) for (let j = i + 1; j < caps; j++) { // on the edge of two patches
    const a = v3(CAPS + <usize>(32 * i)), b = v3(CAPS + <usize>(32 * j)), ca = g(CAPS, 4 * i + 3), cc = g(CAPS, 4 * j + 3), q = dot(a, b), k = 1 - q * q; if (k < 1e-9) continue; const x = (ca - q * cc) / k, y = (cc - q * ca) / k, z2 = (1 - x * ca - y * cc) / k; if (z2 < 0) continue;
    const m = V(47), w = V(48); two(m, a, x, b, y); cross(w, a, b); times(w, w, Math.sqrt(z2)); HB.set(m.x + w.x, m.y + w.y, m.z + w.z); offerArm(HB); HB.set(m.x - w.x, m.y - w.y, m.z - w.z); offerArm(HB);
  }
  if (!found) HANGS.copy(DOWN);
}

// ---- the whole body with the hip bone at X ----
const BASE = memory.data(8 * 128), XB = v3(memory.data(24)); // hands and feet as they are on their holds (BASE), before a limb that does not reach them is cut off
const E0 = 0, T0 = 12, F0 = 24, N0 = 48, H0 = 52;
@inline function keepEnds(): void { memory.copy(BASE, PS + (M.O_END << 3), 96); memory.copy(BASE + 96, PS + (M.O_TIP << 3), 96); memory.copy(BASE + 192, PS + (M.O_FOOT << 3), 192); }
@inline function takeEnds(): void { memory.copy(PS + (M.O_END << 3), BASE, 96); memory.copy(PS + (M.O_TIP << 3), BASE + 96, 96); memory.copy(PS + (M.O_FOOT << 3), BASE + 192, 192); }
@inline function onX(i: i32, t: V3): void { psv(i).set(XB.x + t.x, XB.y + t.y, XB.z + t.z); }
const PQ = memory.data(24), PZ = memory.data(24);
function bodyOn(x: f64, y: f64, z: f64, held: bool, hp: f64, hq: f64): void {
  XB.set(x, y, z); takeEnds(); put(M.O_MISS, 0); put(M.O_LAG, 0); psv(M.O_X).copy(XB); onX(M.O_LUMBAR, T_LUMBAR); onX(M.O_CHESTPT, T_CHESTPT); onX(M.O_HEAD, T_HEAD); for (let i = 0; i < 4; i++) { put(M.O_HASANG + i, 0); if (i < 2) put(M.O_HASBEND + i, 0); } memory.copy(PS + (M.O_SKULL << 3), PS + (M.O_CHEST << 3), 72); put(M.O_LOOKED, 0);
  const hd = psv(M.O_HEAD), nk = psv(M.O_NECK), C = psv(M.O_CHEST), Cu = psv(M.O_CHEST + 3);
  if (bd(M.HASNECK) != 0) {
    onX(M.O_NECK, T_NECK); const h = psv(M.O_AIMH); sub(h, hd, nk); psv(M.O_AIMHEAD).copy(hd); if (!aim) { aim = aimFor(h); aimOf.copy(h); } psv(M.O_AIMOF).copy(aimOf); let p = hp, q = hq; // (chosen once for all places of the hip bone that are tried)
    if (!held) { lookAt(aim, 0, PQ); p = g(PQ, 0); q = g(PQ, 1); if (pb(M.LOOKTO) != 0) { lookAt(aim, 1, PZ); const t = pb(M.MIX); p += (g(PZ, 0) - p) * t; q += (g(PZ, 1) - q) * t; } } // (on its way from one aim to the other)
    put(M.O_TURN, p); put(M.O_TURN + 1, q); const l = hypot2(p, q); if (!(l < 1e-9)) { const k = psv(M.O_LOOKK), i = 1 / l, w = V(49); put(M.O_LOOKED, 1); k.set((C.x * p + Cu.x * q) * i, (C.y * p + Cu.y * q) * i, (C.z * p + Cu.z * q) * i); put(M.O_LOOKA, l); sub(w, hd, nk); rotate(w, w, k, cb(M.NECK_SHARE) * l); hd.set(nk.x + w.x, nk.y + w.y, nk.z + w.z); for (let j = 0; j < 3; j++) rotate(psv(M.O_SKULL + 3 * j), psv(M.O_CHEST + 3 * j), k, l); }
    trunkAngles(M.O_NECKANG, M.O_CHEST, M.O_SKULL);
  }
  const nS = <i32>bd(M.NSHAPE); for (let i = 0; i < nS; i++) { const q = at(T_SHAPE, i); if (g(BSHAPE, 6 * i) == 4) { const o = V(49); comb(o, psv(M.O_SKULL), q.x, q.y, q.z); psv(M.O_SHAPE + 3 * i).set(hd.x + o.x, hd.y + o.y, hd.z + o.z); } else onX(M.O_SHAPE + 3 * i, q); }
  for (let i = 0; i < 4; i++) onX(M.O_ROOT + 3 * i, at(T_ROOT, i)); lerp(psv(M.O_SUPR), sx(0), sx(1), 0.5);
  for (let n = 0; n < 2; n++) if (lm(n, M.L_ON) != 0) oneArm(n, true); for (let n = 2; n < 4; n++) if (lm(n, M.L_ON) == 0) freeLeg(n); else oneLeg(n); hull(XB, -1);
  for (let n = 0; n < 2; n++) if (lm(n, M.L_ON) == 0) { hangDirection(n); const h = HANGS; plus(mid(n), sx(n), h, bd(2 * n)); plus(end(n), mid(n), h, bd(2 * n + 1)); plus(tip(n), end(n), h, FREE_HAND); const X = psv(M.O_AXIS + 3 * n), Cf = psv(M.O_CHEST + 6); cross(X, h, Cf); norm(X, X); perp(psv(M.O_ANT + 3 * n), Cf, h); } // free arm: hangs down beside the body
  trunkAngles(M.O_SPINE, M.O_PELVIS, M.O_CHEST);
}
// ---- masses (body/mass.js segmentsOf, with the head turned: stancePose.js massPose) ---- upt mpt lpt head, per arm: upper arm, forearm, hand, per leg: thigh, shank, foot
export const SEG_M = memory.data(8 * 16), SEG_C = memory.data(24 * 16), COM = v3(memory.data(24)); export let massAll = 0.0; export function setMass(m: f64): void { massAll = m; }
@inline function leva(i: i32): f64 { return bd(M.LEVA + i); }
@inline function seg(i: i32, k: i32, a: V3, b: V3, t: f64): void { s(SEG_M, i, bd(M.MASS) * leva(k) / 100); lerp(at(SEG_C, i), a, b, t); }
export function masses(): void {
  const su = V(50), mh = V(51), xy = V(52), L = psv(M.O_LUMBAR), hd = psv(M.O_HEAD), Cu = psv(M.O_CHEST + 3), UP = cb(M.HEAD_UP); su.copy(psv(M.O_SUPR)); lerp(mh, sx(2), sx(3), 0.5); lerp(xy, su, L, leva(17)); seg(0, 1, su, xy, leva(2) / 100); seg(1, 3, xy, L, leva(4) / 100); seg(2, 5, L, mh, leva(6) / 100);
  let x = hd.x, y = hd.y, z = hd.z; if (ps(M.O_LOOKED) != 0) { const k = psv(M.O_SKULL + 3); x += (k.x - Cu.x) * UP; y += (k.y - Cu.y) * UP; z += (k.z - Cu.z) * UP; } s(SEG_M, 3, bd(M.MASS) * leva(0) / 100); at(SEG_C, 3).set(x + Cu.x * UP, y + Cu.y * UP, z + Cu.z * UP);
  for (let n = 0; n < 2; n++) { const i = 4 + 3 * n; seg(i, 7, sx(n), mid(n), leva(8) / 100); seg(i + 1, 9, mid(n), end(n), leva(10) / 100); seg(i + 2, 11, end(n), tip(n), cb(M.HAND_AT)); } for (let n = 2; n < 4; n++) { const i = 4 + 3 * n; seg(i, 12, sx(n), mid(n), leva(13) / 100); seg(i + 1, 14, mid(n), end(n), leva(15) / 100); seg(i + 2, 16, end(n), tip(n), cb(M.FOOT_AT)); }
  let Ms = 0.0; x = 0; y = 0; z = 0; for (let i = 0; i < 16; i++) { const m = g(SEG_M, i), c = at(SEG_C, i); Ms += m; x += c.x * m; y += c.y * m; z += c.z * m; } massAll = Ms; const k = 1 / Ms; COM.set(x * k, y * k, z * k);
}

// ---- only one or two contacts carry: the hip bone moves until the centre of mass is above or below them (stancePose.js balanceOnOne, balanceOnTwo) ----
const REACH = memory.data(8 * 16), BALLS = memory.data(8 * 16), DISCS = memory.data(8 * 12), BEST = memory.data(8 * 512), KEPT = memory.data(8 * 512), TWO = memory.data(8 * 512), XS = v3(memory.data(24)); let limbs = 0, away = 0.0, left = 0.0, lastT = 0.0; // REACH: end - root, longest length
const ON_LINE = 1e-10, UNSETTLED = 1e-8, TURN_END = 1e-7; let holdHead = false, holdP = 0.0, holdQ = 0.0;
let tAt = 0.0, tD = 0.0, tG = 0.0; const S_ = v3(memory.data(24)), E1 = v3(memory.data(24)), E2 = v3(memory.data<f64>([0, 1, 0])), PA = v3(memory.data(24));
function atT(t: f64): void {
  for (let i = 0; i < limbs; i++) { const b = BALLS + <usize>(32 * i), z = t - g(b, 2), R = g(b, 3), w = R * R - z * z; s(DISCS, 3 * i, g(b, 0)); s(DISCS, 3 * i + 1, g(b, 1)); s(DISCS, 3 * i + 2, w > 0 ? Math.sqrt(w) : -Math.sqrt(-w)); } nearest(0, 0, DISCS, limbs); const x = nx, y = ny, gap = ngap;
  bodyOn(XS.x + (S_.x * t + (E1.x * x + E2.x * y)), XS.y + (S_.y * t + (E1.y * x + E2.y * y)), XS.z + (S_.z * t + (E1.z * x + E2.z * y)), holdHead, holdP, holdQ); put(M.O_MISS, ps(M.O_MISS) + gap); masses(); const c = V(53); sub(c, COM, PA); tAt = t; tD = hypot3(t, x, y); tG = dot(c, S_);
}
function onTwo(): bool {
  const a = lmv(<i32>pb(M.CARRIES), M.L_P), b = lmv(<i32>pb(M.CARRIES + 1), M.L_P), h = V(54), c = V(55); PA.copy(a); sub(c, b, a); cross(h, c, DOWN); if (len(h) < 1e-3) return false; norm(S_, h); cross(E1, E2, S_); // (straight above each other: no plane · S_ is level: E1, E2 span the plane)
  for (let i = 0; i < limbs; i++) { const q = REACH + <usize>(32 * i), o = BALLS + <usize>(32 * i); sub(c, v3(q), XS); s(o, 0, dot(c, E1)); s(o, 1, dot(c, E2)); s(o, 2, dot(c, S_)); s(o, 3, g(q, 3)); }
  atT(0); let pt = tAt, pg = tG; if (Math.abs(pg) < ON_LINE) { away = tD; left = Math.abs(pg); return true; } atT(-pg); let qt = tAt, qg = tG, qd = tD, half = 1.0; // the centre of mass moves nearly as far as the body: secant, and once the root is between two values regula falsi (Illinois)
  for (let i = 0; i < 40 && Math.abs(qg) >= ON_LINE; i++) { const gp = pg / half, step = qg == gp ? -qg : -qg * (qt - pt) / (qg - gp), across = pg * qg < 0; atT(qt + (across ? step : Math.max(-0.5, Math.min(0.5, step)))); if (tG * qg < 0 || !across) { pt = qt; pg = qg; half = 1; } else half *= 2; qt = tAt; qg = tG; qd = tD; }
  away = qd; left = Math.abs(qg); lastT = qt; return true;
}
function onOne(): bool {
  const p = lmv(<i32>pb(M.CARRIES), M.L_P); let x = 0.0, z = 0.0, has = false; for (let i = 0; i < limbs; i++) { const q = v3(REACH + <usize>(32 * i)), o = BALLS + <usize>(32 * i); sub(v3(o), q, XS); s(o, 3, g(REACH, 4 * i + 3)); }
  for (let i = 0; i < 25; i++) {
    let lo = -Infinity, hi = Infinity, gap = 0.0; for (let j = 0; j < limbs; j++) { const o = BALLS + <usize>(32 * j), R = g(o, 3), a = x - g(o, 0), b = z - g(o, 2), q = R * R - a * a - b * b, w = q > 0 ? Math.sqrt(q) : 0; if (q < 0) gap += Math.sqrt(-q); lo = Math.max(lo, g(o, 1) - w); hi = Math.min(hi, g(o, 1) + w); }
    if (lo > hi) gap += lo - hi; const y = lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, 0)); bodyOn(XS.x + x, XS.y + y, XS.z + z, holdHead, holdP, holdQ); put(M.O_MISS, ps(M.O_MISS) + gap); masses(); const dx = COM.x - p.x, dz = COM.z - p.z, off = hypot2(dx, dz);
    if (!has || off < left) { has = true; left = off; away = hypot3(x, y, z); memory.copy(BEST, PS, PS_SIZE << 3); } if (off < ON_LINE) break; x -= dx; z -= dz;
  }
  memory.copy(PS, BEST, PS_SIZE << 3); return true;
}
// The steps of onTwo can stop beside a place where the body almost balances (a leg on its way that is just stretched: the knee, and with it the centre of mass, moves much faster than the hip bone).
// Then: outward from there, both ways, until the centre of mass passes the plane, and in between by halves. Nothing found: everything stays as it was
const STUCK = memory.data(8 * 512), FIRST_STEP = 1e-6, STEP_GROWS = 1.3, WIDEST = 0.05; // m; WIDEST: no further than this from the place that was found [assumption]
function further(): void {
  memory.copy(STUCK, PS, PS_SIZE << 3); const t0 = lastT, held = holdHead, p = holdP, q = holdQ; atT(t0); const g0 = tG; let l = t0, lg = g0, r = t0, rg = g0, d = FIRST_STEP;
  if (Math.abs(g0) > ON_LINE) for (; d < WIDEST; d *= STEP_GROWS) { let a = 0.0, ag = 0.0, b = 0.0, hit = false;
    atT(t0 + d); if (tG * rg < 0) { a = r; ag = rg; b = tAt; hit = true; } else { r = tAt; rg = tG; atT(t0 - d); if (tG * lg < 0) { a = l; ag = lg; b = tAt; hit = true; } else { l = tAt; lg = tG; } }
    if (!hit) continue; for (let i = 0; i < 60; i++) { atT((a + b) / 2); if (Math.abs(tG) < ON_LINE) break; if (tG * ag < 0) b = tAt; else { a = tAt; ag = tG; } } if (Math.abs(tG) < UNSETTLED) { put(M.O_SHIFT, tD); put(M.O_OFF, Math.abs(tG)); holdHead = held; holdP = p; holdQ = q; return; } break; }
  memory.copy(PS, STUCK, PS_SIZE << 3);
}
@inline function balance(): bool { return pb(M.CARRIES + 1) < 0 ? onOne() : onTwo(); }
// Where two turns of the head are equally good the steps to the balance never settle: the answer lies in between (stancePose.js betweenTurns). In: PS = what was found; out: PS
let wantP = 0.0, wantQ = 0.0;
function withTurn(p: f64, q: f64): bool { // balanced with the head at this turn → KEPT, and the turn that the head wants there
  holdHead = true; holdP = p; holdQ = q; const ok = balance(); holdHead = false; if (!ok || !(left <= UNSETTLED)) return false; put(M.O_SHIFT, away); put(M.O_OFF, left); memory.copy(KEPT, PS, PS_SIZE << 3); const X = psv(M.O_X); bodyOn(X.x, X.y, X.z, false, 0, 0); wantP = ps(M.O_TURN); wantQ = ps(M.O_TURN + 1); return true;
}
function betweenTurns(): void {
  const ap = ps(M.O_TURN), aq = ps(M.O_TURN + 1); put(M.O_SHIFT, away); put(M.O_OFF, left); memory.copy(TWO, PS, PS_SIZE << 3); if (!withTurn(ap, aq)) { memory.copy(PS, TWO, PS_SIZE << 3); return; } // (it is not the head that keeps it from settling)
  const dp = wantP - ap, dq = wantQ - aq, size = hypot2(dp, dq); if (!(size < TURN_END)) { let lo = 0.0, hi = 1.0; for (let t = 1.0; ; t = (lo + hi) / 2) { const hp = ap + dp * t, hq = aq + dq * t; if (!withTurn(hp, hq)) { memory.copy(PS, TWO, PS_SIZE << 3); return; } if ((wantP - hp) * dp + (wantQ - hq) * dq >= 0) lo = t; else hi = t; if ((hi - lo) * size < TURN_END) break; } }
  memory.copy(PS, KEPT, PS_SIZE << 3);
}

export function pose(held: bool): void {
  const heldP = ps(M.O_TURN), heldQ = ps(M.O_TURN + 1), F = pbv(M.FO), u = pbv(M.FU), v = pbv(M.FV), nn = pbv(M.FN), v0 = num(0), v1 = num(1), v2 = num(2); torso(); sameTorso(); aim = 0; limbs = 0; const c = V(56);
  for (let n = 0; n < 4; n++) { if (lm(n, M.L_ON) == 0) { if (n > 1) { put(M.O_ON + 2 * (n - 2), 0); put(M.O_ON + 2 * (n - 2) + 1, 0); } else put(M.O_HANDAX + 18 * n, 0); continue; } if (n < 2) handOn(n); else footOn(n, M.PB + (<usize>(M.LIMB + 32 * n) << 3)); if (lm(n, M.L_LOOSE) != 0) continue;
    const q = REACH + <usize>(32 * limbs), R = bd(2 * n) + bd(2 * n + 1) - EPS; sub(v3(q), end(n), at(T_ROOT, n)); s(q, 3, R); sub(c, v3(q), F); const dd = v2 - dot(c, nn), w = R * R - dd * dd; s(DISCS, 3 * limbs, dot(c, u)); s(DISCS, 3 * limbs + 1, dot(c, v)); s(DISCS, 3 * limbs + 2, w > 0 ? Math.sqrt(w) : -Math.sqrt(-w)); limbs++; }
  keepEnds();
  if (pb(M.CARRY) != 0) { XS.set(F.x + u.x * v0 + v.x * v1 + nn.x * v2, F.y + u.y * v0 + v.y * v1 + nn.y * v2, F.z + u.z * v0 + v.z * v1 + nn.z * v2); holdHead = held; holdP = heldP; holdQ = heldQ;
    if (balance()) { if (!held && left > UNSETTLED && bd(M.HASNECK) != 0) betweenTurns(); else { put(M.O_SHIFT, away); put(M.O_OFF, left); } if (ps(M.O_OFF) > UNSETTLED && pb(M.CARRIES + 1) >= 0) { holdHead = held; holdP = heldP; holdQ = heldQ; further(); } holdHead = false; sub(c, psv(M.O_X), F); put(M.O_XY, dot(c, u)); put(M.O_XY + 1, dot(c, v)); return; } holdHead = false; }
  nearest(v0, v1, DISCS, limbs); const x = nx, y = ny, gap = ngap; bodyOn(F.x + u.x * x + v.x * y + nn.x * v2, F.y + u.y * x + v.y * y + nn.y * v2, F.z + u.z * x + v.z * y + nn.z * v2, held, heldP, heldQ);
  put(M.O_MISS, ps(M.O_MISS) + gap); put(M.O_OFF, 0); put(M.O_SHIFT, hypot2(x - v0, y - v1)); put(M.O_XY, x); put(M.O_XY + 1, y);
}
// Only the hip bone, the hip joints and the shoulders of a pose without holds (its numbers as for `pose`): what the length rules ask for thousands of bends of the back. No head, arms or legs
export function torsoOnly(): void {
  const F = pbv(M.FO), u = pbv(M.FU), v = pbv(M.FV), nn = pbv(M.FN), x = num(0), y = num(1), z = num(2); torso(); sameTorso(); aim = 0; XB.set(F.x + u.x * x + v.x * y + nn.x * z, F.y + u.y * x + v.y * y + nn.y * z, F.z + u.z * x + v.z * y + nn.z * z);
  psv(M.O_X).copy(XB); for (let i = 0; i < 4; i++) onX(M.O_ROOT + 3 * i, at(T_ROOT, i));
}
export function turnLimb(n: i32): void {
  if (lm(n, M.L_ON) == 0) freeLeg(n); else if (n < 2) { handOn(n); oneArm(n, false); } else { footOn(n, M.PB + (<usize>(M.LIMB + 32 * n) << 3)); oneLeg(n); } if (n > 1 && bd(M.NHULL) > 0) { torso(); hull(psv(M.O_X), n); }
}
