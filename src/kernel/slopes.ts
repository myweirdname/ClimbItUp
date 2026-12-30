// Exact slopes of one pose: how the cost (a sum of squares), every limit and the place of the hip bone change with each number of the pose. What it does and why: poseSlopes.js; this is the whole computation.
//   slopesA(steady, missed, slack, W) → 0 not known, 1 done, 2: the page has to ask for the smallest slack first (poseSlopes.js) · slopesB(own, s2, plain) → rows of the cost + 65536 × rows of limits
//   in: problem, body, pose (data.ts), the forces and their geometry (poseForces.ts), LV = the value of every limit (WANT) · out: UOUT, QOUT, GOUT, FLOUT, the list of limits LIST with their slopes LROW, the places J
import { g, s, v3, V3, at, dot, cross, sub, sin, cos, asin, acos, atan2, exp, log, pow, hypot2, hypot3 } from "./mem";
import { K, K1, K3, setK, clear, copy, addTo, sum, between, scaled, mix, along, putTurn, col, colAdd } from "./row";
import * as A from "./ad";
import { vec, none, val, vx, vy, vz, fixed, still, turning, spun, vdot, vcross, vmul, mix2, vadd, times, ntimes, vnorm, fn, nmul, nadd, perp, carry, cl, root } from "./ad";
import { rotate, norm, comb, hyp, nearest, nx, ny, ngap, cone, coneTop, ball, deepest, deep, deepS, deepT } from "./geo";
import * as W_ from "./wall"; import * as KF from "./poseForces"; import * as T from "./tissue"; import { strong, shareOf } from "./tissue";
import { legSlopes, armSlopes, backSlopes, LEG_CURVE, LEG_WITHIN, LEG_COST, LEG_SHARE, LEG_TILT, LEG_N, LEG_LIM, ARM_CURVE, ARM_COST, ARM_SHARE, ARM_N, ARM_LIM, BACK_N, BACK_CURVE, BACK_WITHIN, BACK_COST } from "./angles";
import { soleSpot, SOLE_ON, kneeTurn } from "./pose"; import { flatHeel, I_ROLL, I_LITHE, I_BACKWARD, rollTurn, mostRoll } from "./limits"; import { together, litheSlope } from "./lithe"; import { soles, soleRows, soleTurns } from "./soles"; import { CF, F_FU, F_GU } from "./forces"; import * as M from "./data"; import { cb, bd, bdv, pb, pbv, lm, lmv, ps, psv, side, D, BSHAPE, BHULL, BSKIN, BLINK, BPOINT, BFRONT, OB, LIMB } from "./data";

// ---- limits by number (names in kernelData.js, same order) ----
export const I_BACK = 52, I_NECK = 57, I_EQ = 61, I_MISS = 62, I_KNEE = 63, I_HIPJ = 65, I_ANKLE = 67, I_SHOE = 69, I_ELBOW = 71, I_SHOULDER = 73, I_HAND = 75, I_BELOW = 77, I_PAST = 79, I_FINGERS = 81, I_OWN = 83, I_SKIN = 117, I_PART = 178, I_COUNT = 282; // 0-11 lh, 12-23 rh, 24-36 lf, 37-49 rf, 50 51 heel
export const WANT = memory.data(8 * 282), HOLDS = memory.data(4 * 2048); // value of every limit (NaN = not there) · pairs [part · 4096 + hold] that are asked
export const LIST = memory.data(4 * 1024), LROW = memory.data(8 * 24 * 1024); let count = 0; let least = -Infinity;
// ---- results ----
export const R_ROWS = 93; export const JM = memory.data(8 * 24 * 96), UOUT = memory.data(8 * 24 * 160), QOUT = memory.data(8 * 160), GOUT = memory.data(8 * 24), FLOUT = memory.data(8 * 24 * 4);
export const R_X = 0, R_ROOT = 3, R_END = 15, R_TIP = 27, R_LAG = 39, R_XY = 43, R_MID = 45, R_ANG = 57; // rows in JM
@inline function J(r: i32): usize { return JM + <usize>r * K1; }
@inline function rootJ(n: i32): usize { return J(R_ROOT + 3 * n); } @inline function endJ(n: i32): usize { return J(R_END + 3 * n); } @inline function tipJ(n: i32): usize { return J(R_TIP + 3 * n); } @inline function midJ(n: i32): usize { return J(R_MID + 3 * n); } @inline function angJ(n: i32, i: i32): usize { return J(R_ANG + 9 * n + i); }
const B3 = 8 * 24 * 3; // bytes kept for three rows
const WP = memory.data(8 * 24 * 3 * 4), BJ = memory.data(8 * 24 * 3 * 5), RELJ = memory.data(8 * 24 * 3 * 4), DIRJ = memory.data(8 * 24 * 3 * 24), DIRV = memory.data(8 * 3 * 24), OWNJ = memory.data(8 * 24 * 2), HEELJ = memory.data(8 * 24 * 2), ROLLJ = memory.data(8 * 24 * 2), PASTJ = memory.data(8 * 24 * 2), FRONTJ = memory.data(8 * 24 * 3 * 6), TERM = memory.data(8 * 24 * 32 * 4), HAS = memory.data(4 * 32 * 4), LV = memory.data(8 * 40 * 4), LA = memory.data(8 * 280), BV = memory.data(8 * 12), BA = memory.data(8 * 36), BACKJ = memory.data(8 * 24 * 12), OWNV = memory.data(16), HEELV = memory.data(16), LAGGED = memory.data(16);
const FW = memory.data(8 * 12), FTOE = memory.data(8 * 15), FAN = memory.data(8 * 15), AXES = memory.data(8 * 9 * 5), BAT = memory.data(8 * 3 * 5), Z = memory.data(8 * 24 * 3), Y = memory.data(8 * 24 * 3), X = memory.data(8 * 24 * 3), ZERO = memory.data(8 * 24), ONE = memory.data(8 * 24);
const HEADJ = memory.data(8 * 24 * 3), HEADCOMJ = memory.data(8 * 24 * 3), NECKJ = memory.data(8 * 24 * 3), RAWJ = memory.data(8 * 24 * 3), WH = memory.data(8 * 24 * 3), PQJ = memory.data(8 * 24 * 2), NAJ = memory.data(8 * 24 * 3), NAV = memory.data(24), HEADCOM = memory.data(24), GAPJ = memory.data(8 * 24), DISC = memory.data(96), DISCJ = memory.data(8 * 24 * 12), LIMBOF = memory.data(8 * 4);
const t0 = v3(memory.data(24)), t1 = v3(memory.data(24)), t2 = v3(memory.data(24)), t3 = v3(memory.data(24)), t4 = v3(memory.data(24)), t5 = v3(memory.data(24)), b3 = v3(memory.data(24)), pq = memory.data(16);
const UQ = memory.data(8 * 64), UP = memory.data(4 * 64), UX = memory.data(8 * 24 * 64); let nu = 0, hasGap = false, turnsAt = -1, wall: usize = 0, floor = NaN;
@inline function term(n: i32, k: i32): usize { return TERM + <usize>(32 * n + k) * K1; } @inline function lv(n: i32, k: i32): f64 { return g(LV, 40 * n + k); } @inline function back(k: i32): usize { return BACKJ + <usize>k * K1; } @inline function turnJ(i: i32): usize { return WP + <usize>i * B3; } @inline function boneJ(i: i32): usize { return BJ + <usize>i * B3; }
@inline function swivel(n: i32): i32 { return 9 + n; } @inline function turnOf(n: i32): i32 { return 11 + n; } @inline function heelOf(n: i32): i32 { return 13 + n; } // (n = 2, 3: the feet)
@inline function wants(i: i32): bool { return g(WANT, i) > least; }
// room for the slopes of limit i in the list
@inline function row(i: i32): usize { store<i32>(LIST + (<usize>count << 2), i); return LROW + <usize>(count++) * K1; }
@inline function push(q: f64, p: usize): void { s(UQ, nu, q); store<usize>(UP + (<usize>nu << 2), p); nu++; }
@inline function newRow(): usize { return UX + <usize>nu * K1; }

function leftJ(o: V3, w: V3, dw: V3): void { // left Jacobian of a rotation vector w: how the axis of the extra turn follows a change dw
  const a = hyp(w); if (a < 1e-7) { const x = w.y * dw.z - w.z * dw.y, y = w.z * dw.x - w.x * dw.z, z = w.x * dw.y - w.y * dw.x; o.set(dw.x + x / 2, dw.y + y / 2, dw.z + z / 2); return; }
  const k0 = w.x / a, k1 = w.y / a, k2 = w.z / a, n = sin(a) / a, c = (1 - cos(a)) / a, d = (k0 * dw.x + k1 * dw.y + k2 * dw.z) * (1 - n), x = k1 * dw.z - k2 * dw.y, y = k2 * dw.x - k0 * dw.z, z = k0 * dw.y - k1 * dw.x; o.set(dw.x * n + k0 * d + x * c, dw.y * n + k1 * d + y * c, dw.z * n + k2 * d + z * c);
}
// ---- limbs ----
// Two bones from the shoulder / hip over the vector w to wrist / ankle → mid (from the root), h: direction of the upper bone, a: of the lower one, bend, axis
let bMid: usize = 0, bH: usize = 0, bA: usize = 0, bBend: usize = 0, bAxis: usize = 0;
function bones(wx: f64, wy: f64, wz: f64, l1: f64, l2: f64, ref: usize, phi: f64): void {
  const w = fixed(wx, wy, wz); s(w, 1, 1); s(w, 12, 1); s(w, 23, 1); const len2 = vdot(w, w), l = Math.sqrt(val(len2)), dist = fn(len2, l, 0.5 / l), lo = Math.abs(l1 - l2) + 1e-6, far = val(dist) >= l1 + l2 - 1e-9 || val(dist) <= lo, d = far ? fn(dist, Math.min(l1 + l2 - 1e-9, Math.max(lo, val(dist))), 0) : dist, d0 = val(d);
  const e = vnorm(w), c0 = (l1 * l1 + d0 * d0 - l2 * l2) / (2 * l1 * d0), c = fn(d, c0, (d0 * d0 - l1 * l1 + l2 * l2) / (2 * l1 * d0 * d0)), n = fn(c, Math.sqrt(Math.max(0, 1 - c0 * c0)), -c0 / Math.sqrt(Math.max(1e-14, 1 - c0 * c0)));
  const sd = perp(ref, e), p = none(), q = none(), cs = cos(phi), sn = sin(phi); s(p, 0, cs); s(p, 4, -sn); s(q, 0, sn); s(q, 4, cs); const out = mix2(sd, p, vcross(e, sd), q); // (slope 4: the swivel)
  bH = mix2(e, c, out, n); bMid = times(bH, l1); bA = vnorm(vadd(w, bMid, -1)); bBend = vadd(vmul(e, n), vmul(out, c), -1); bAxis = vcross(out, e);
}
// Axes of the swing of thigh or upper arm (flatStatics.js swingAxes): h = direction of the bone
let sw0: usize = 0, sw1: usize = 0, sw2: usize = 0;
@inline function go(a: usize, dh: usize, h: usize, one: usize): usize { return vnorm(vadd(a, vmul(dh, nmul(vdot(a, h), one)), -1)); }
function swingAxes(r: usize, u: usize, f: usize, h: usize, sd: f64): void {
  const down = times(u, -1), f0 = vnorm(vcross(down, f)), a0 = vnorm(times(vcross(down, r), sd)), c0 = vy(f) * vz(r) - vz(f) * vy(r), c1 = vz(f) * vx(r) - vx(f) * vz(r), c2 = vx(f) * vy(r) - vy(f) * vx(r), i = Math.sign(-sd * (c0 * vx(down) + c1 * vy(down) + c2 * vz(down))), ir = i != 0 && i == i ? i : 1, k = vdot(down, h), m = Math.max(1e-6, 1 + val(k)), one = fn(k, 1 / m, -1 / (m * m)), dh = vadd(down, h);
  sw0 = go(f0, dh, h, one); sw1 = go(a0, dh, h, one); sw2 = times(h, ir);
}
@inline function hinge(a: usize, b: usize, other: usize): usize { const c = vcross(a, b); return A.vlen(c) > 0.05 * A.vlen(a) * A.vlen(b) ? vnorm(c) : other; }
const Q = memory.data(4 * 19); @inline function setQ(i: i32, p: usize): void { store<usize>(Q + (<usize>i << 2), p); } @inline function getQ(i: i32): usize { return load<usize>(Q + (<usize>i << 2)); } // angles 0-8, axes 9-13, own / heel 14, front 15, shin 16, knee against foot 17, toes 18
const AXX = v3(memory.data(24)), NIL = v3(memory.data(24)), tip3 = v3(memory.data(24));
// how the hand turns with its number: about the edge
@inline function edgeTurn(o: V3, up: V3, out: V3, lean: f64): void { o.set((out.y * up.z - out.z * up.y) * lean, (out.z * up.x - out.x * up.z) * lean, (out.x * up.y - out.y * up.x) * lean); }
function armOf(n: i32): void {
  const sd = side(n), r = turning(ps(33), ps(34), ps(35)), u = turning(ps(36), ps(37), ps(38)), f = turning(ps(39), ps(40), ps(41)), W = psv(M.O_END + 3 * n), S = psv(M.O_ROOT + 3 * n), V = pbv(M.FV); bones(W.x - S.x, W.y - S.y, W.z - S.z, bd(2 * n), bd(2 * n + 1), fixed(-V.x, -V.y, -V.z), ps(swivel(n)) * sd);
  const h = bH, a = bA, ab = bBend, C = psv(M.O_CHEST), q = bdv(M.REST + 3 * n), z = M.ZERO + 4 * n, loose = lm(n, M.L_LOOSE) != 0; comb(t0, C, q.x, q.y, q.z); norm(t0, t0); const hb = turning(t0.x, t0.y, t0.z);
  const behind = A.vasin(ntimes(vdot(h, f), -1)), elev = A.vacos(ntimes(vdot(h, u), -1)), crossing = A.vasin(ntimes(vdot(h, r), -sd)), rot = A.atan2(vdot(ab, carry(u, hb, h)), vdot(ab, carry(f, hb, h))), eflex = A.vacos(vdot(h, a)); s(rot, 0, val(rot) - bd(z));
  let pro = none(), wflex = pro, wdev = pro;
  if (!loose) {
    const H = M.O_HANDAX + 18 * n, on = ps(H) != 0, up = on ? psv(H + 9) : lmv(n, M.L_UP), out = on ? psv(H + 12) : lmv(n, M.L_OUT), sde = on ? psv(H + 6) : lmv(n, M.L_SIDE), fl = Math.sqrt(1.0625), f1 = 1 * (1 / fl), f2 = -0.25 * (1 / fl), x = up.x * f1 + out.x * f2, y = up.y * f1 + out.y * f2, zz = up.z * f1 + out.z * f2;
    let fingers: usize; if (on) { edgeTurn(t1, up, out, ps(H + 1)); fingers = spun(x, y, zz, t1, NIL); } else fingers = fixed(x, y, zz); const thumb = fixed(-sd * sde.x, -sd * sde.y, -sd * sde.z), w = val(eflex) * D, cw = cos(w), nw = sin(w), cs = fn(eflex, cw, -nw * D), sn = fn(eflex, -nw, -cw * D);
    const ref = perp(mix2(ab, cs, h, sn), a), palm = times(vcross(a, ref), -sd), t0_ = perp(thumb, fingers), th = vnorm(vadd(vmul(t0_, vdot(fingers, a)), vmul(fingers, vdot(t0_, a)), -1)); pro = A.atan2(vdot(th, palm), vdot(th, ref)); const p = val(pro) * D, cp_ = cos(p), sp_ = sin(p), cp = fn(pro, cp_, -sp_ * D), sp = fn(pro, sp_, cp_ * D), nsp = ntimes(sp, -1);
    const tr = mix2(ref, cp, palm, sp), pr = mix2(palm, cp, ref, nsp), fa = vdot(fingers, a); wflex = A.atan2(vdot(fingers, pr), fa); wdev = A.atan2(vdot(fingers, tr), fa); s(pro, 0, val(pro) - bd(z + 1)); s(wflex, 0, val(wflex) - bd(z + 2)); s(wdev, 0, val(wdev) - bd(z + 3));
  }
  const top = vdot(h, u), UP = 20 * D, x = Math.min(1, acos(cl(val(top))) / UP), own = fn(top, x * x * (3 - 2 * x), x < 1 ? 6 * x * (1 - x) * (-1 / root(val(top)) / UP) : 0);
  setQ(0, behind); setQ(1, elev); setQ(2, crossing); setQ(3, rot); setQ(4, eflex); setQ(5, pro); setQ(6, wflex); setQ(7, wdev); setQ(8, vdot(h, hb)); swingAxes(r, u, f, h, n === 1 ? 1 : -1); setQ(9, sw0); setQ(10, sw1); setQ(11, sw2); setQ(12, hinge(h, a, bAxis)); setQ(14, own);
}
function isbRot(sd: f64, r: usize, u: usize, f: usize, d: usize, a: usize): usize { // stancePose.js isbRot
  const ref = vnorm(vadd(vmul(u, vdot(d, f)), vmul(f, vdot(d, u)), -1)), r90 = vcross(d, ref), m = -sd * (vx(r90) * vx(r) + vy(r90) * vy(r) + vz(r90) * vz(r)); return A.atan2(ntimes(vdot(a, r90), m < 0 ? -1 : 1), vdot(a, ref));
}
function toesOf(so: usize, r: usize, f: usize): usize { // limits.ts toesPast, without the fixed end
  const x = vdot(so, f), back = A.vasin(ntimes(x, -1)), end = cb(M.TOES_OUT + 1) - 90; if (end >= 0) return back; const y = vdot(so, r), h2 = nadd(nmul(x, x), nmul(y, y)), h = Math.sqrt(val(h2)); return nadd(back, A.vasin(fn(h2, sin(end * D) * h, h > 1e-9 ? sin(end * D) * 0.5 / h : 0)), -1);
}
function legOf(n: i32): void {
  const sd = side(n), r = turning(ps(24), ps(25), ps(26)), u = turning(ps(27), ps(28), ps(29)), f = turning(ps(30), ps(31), ps(32)), E = psv(M.O_END + 3 * n), S = psv(M.O_ROOT + 3 * n); bones(E.x - S.x, E.y - S.y, E.z - S.z, bd(2 * n), bd(2 * n + 1), still(pbv(M.FN)), -ps(swivel(n)) * sd);
  const d = bH, sh = bA, front = times(bBend, -1), z = M.ZERO + 4 * n, F = M.O_FOOT + 12 * (n - 2), ft = psv(F), fr_ = psv(F + 3), w1 = v3(FW + <usize>(48 * (n - 2))), w2 = v3(FW + <usize>(48 * (n - 2) + 24)), t = spun(ft.x, ft.y, ft.z, w1, w2), fr = spun(fr_.x, fr_.y, fr_.z, w1, w2), a0 = M.O_ANG + 9 * n;
  const flex = A.atan2(vdot(d, f), ntimes(vdot(d, u), -1)); let abd = A.vasin(ntimes(vdot(d, r), sd)); const rot = isbRot(sd, r, u, f, d, front), kflex = A.vacos(vdot(d, sh)), k = val(kflex) * D, ck_ = cos(k), sk_ = sin(k), ck = fn(kflex, ck_, -sk_ * D), sk = fn(kflex, sk_, ck_ * D);
  if (Math.abs(ps(a0 + 1) - val(abd)) > 1e-6) abd = ntimes(abd, -1); s(flex, 0, ps(a0)); s(abd, 0, ps(a0 + 1)); s(rot, 0, ps(a0 + 2)); // (the other way to name the same thigh: 180° further, abduction the other way round)
  const ref = perp(mix2(front, ck, d, sk), sh), med = times(vcross(sh, ref), -sd), so_ = psv(F + 6), up_ = psv(F + 9), so = spun(so_.x, so_.y, so_.z, w1, w2), up = spun(up_.x, up_.y, up_.z, w1, w2);
  const all = A.atan2(vdot(so, med), vdot(so, ref)), at_ = val(all), w = kneeTurn(at_, val(kflex)), sw = w === at_ ? all : fn(kflex, w, val(kflex) < 90 ? w / Math.max(1e-9, val(kflex)) : 0), cw = fn(sw, cos(w * D), -sin(w * D) * D), nw = fn(sw, sin(w * D), cos(w * D) * D), fro = mix2(ref, cw, med, nw), inn = mix2(med, cw, ref, ntimes(nw, -1)); // (kernel/pose.ts legAngles)
  const uS = vdot(up, fro), us = vdot(up, sh), under = nadd(nmul(vdot(so, sh), uS), nmul(vdot(so, fro), us), -1), yaw = nadd(A.atan2(vdot(so, inn), under), sw);
  const dorsi = A.atan2(ntimes(uS, -1), ntimes(us, -1)), tilt = A.vasin(ntimes(vdot(up, inn), -1)); s(yaw, 0, val(yaw) - (bd(z + 1) + bd(z + 2))); s(dorsi, 0, val(dorsi) - bd(z + 3));
  const kax = hinge(d, sh, bAxis), U = still(lmv(n, M.L_UP)), bk = times(t, -1), heel = A.atan2(vdot(bk, U), vdot(bk, vcross(fr, U)));
  setQ(0, flex); setQ(1, abd); setQ(2, rot); setQ(3, kflex); setQ(4, yaw); setQ(5, dorsi); setQ(6, tilt); swingAxes(r, u, f, d, n === 3 ? 1 : -1); setQ(9, sw0); setQ(10, sw1); setQ(11, sw2); setQ(12, kax); setQ(13, hinge(t, sh, kax)); setQ(14, heel); setQ(15, front); setQ(16, times(sh, sd)); setQ(17, A.vacos(ntimes(vdot(fr, kax), -1))); setQ(18, toesOf(so, r, f));
}
// ---- the foot on its hold ----
let soleX = 0.0, soleY = 0.0;
function onSole(a: f64, b: f64, need: f64): void { // the point of the sole nearest to the ball that lies `need` towards the wall
  const g2 = a * a + b * b, N = <i32>bd(M.NFRONT); let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < N; i++) { const j = i + 1 === N ? 0 : i + 1, px = g(BFRONT, 2 * i), py = g(BFRONT, 2 * i + 1), qx = g(BFRONT, 2 * j), qy = g(BFRONT, 2 * j + 1), p = px * a + py * b, q = qx * a + qy * b; if ((p >= need) === (q >= need)) continue; const w = (need - p) / (q - p), t = (px + (qx - px) * w) * -b + (py + (qy - py) * w) * a; lo = Math.min(lo, t); hi = Math.max(hi, t); }
  const t = Math.max(lo, Math.min(hi, 0)); soleX = (need * a - t * b) / g2; soleY = (need * b + t * a) / g2;
}
let difX = 0.0, difY = 0.0; function diff(a1: f64, b1: f64, n1: f64, a2: f64, b2: f64, n2: f64): void { const e = 1e-6; onSole(a1, b1, n1); const x = soleX, y = soleY; onSole(a2, b2, n2); difX = (x - soleX) / (2 * e); difY = (y - soleY) / (2 * e); }
// Axes w1, w2 (FW) about which foot n turns with its two numbers, and the slopes (3 × 5: turn, heel, place of the hold x, y, z) of the ball of the foot (FTOE) and of the ankle (FAN)
const fdx = memory.data(40), fdy = memory.data(40), nu_ = v3(memory.data(24)), arm = v3(memory.data(24)), rel_ = v3(memory.data(24));
function turnAxes(n: i32, L: usize, r: V3, w1: V3, w2: V3): void { // of a foot on the hold L (r = its right)
  const sg = side(n), a_ = ps(turnOf(n)) * sg, cs = cos(a_), sn = sin(a_), cS = v3(L + (M.L_SIDE << 3)), cO = v3(L + (M.L_OUT << 3)), cU = v3(L + (M.L_UP << 3));
  t0.set(cS.x * sn - cO.x * cs, cS.y * sn - cO.y * cs, cS.z * sn - cO.z * cs); cross(t1, t0, r); w1.set(t1.x * sg, t1.y * sg, t1.z * sg); const k_ = Math.sign(dot(t1, cU)), k = k_ != 0 && k_ == k_ ? k_ : 1; w2.set(r.x * k, r.y * k, r.z * k);
}
// How the place on the sole (x, y) that stands on the hold L (at p) follows the five → fdx, fdy; false = it stays
function soleSlopes(n: i32, L: usize, p: V3, toe: V3, w1: V3, w2: V3): bool {
  const F = M.O_FOOT + 12 * (n - 2), r = psv(F + 3), so = psv(F + 6), Au = psv(F + 9), m = -side(n), cO = v3(L + (M.L_OUT << 3)), room = g(L, M.L_ROOM), x = ps(M.O_ON + 2 * (n - 2)), y = ps(M.O_ON + 2 * (n - 2) + 1); if (!(room == room && bd(M.NPOINT) > 0 && (x != 0 || y != 0))) return false;
  const a = -dot(so, cO), b = -dot(r, cO) * m, need = x * a + y * b, NF = <i32>bd(M.NFRONT); for (let i = 0; i < NF; i++) if (g(BFRONT, 2 * i) == x && g(BFRONT, 2 * i + 1) == y) return false; // (a corner)
  let d = Infinity; const NP = <i32>bd(M.NPOINT); for (let i = 0; i < NP; i++) { const q = at(BPOINT, i), X_ = toe.x + so.x * q.x + r.x * m * q.y + Au.x * q.z, Y_ = toe.y + so.y * q.x + r.y * m * q.y + Au.y * q.z, Z_ = toe.z + so.z * q.x + r.z * m * q.y + Au.z * q.z, e = W_.wallDist(wall, NaN, X_, Y_, Z_, d); if (e < d) { d = e; arm.set(X_, Y_, Z_); } } // the point of the shoe that touches first
  W_.wallNormal(wall, NaN, arm.x, arm.y, arm.z); nu_.copy(at(W_.ON, 0)); const e = 1e-6; diff(a, b, need + e, a, b, need - e); const dnx = difX, dny = difY; diff(a + e, b, need, a - e, b, need); const dax = difX, day = difY; diff(a, b + e, need, a, b - e, need); const dbx = difX, dby = difY;
  const ns = dot(nu_, so), nr = dot(nu_, r), into = -(ns * dnx + nr * m * dny); sub(rel_, arm, p);
  for (let j = 0; j < 5; j++) { let fixedPart: f64, a1 = 0.0, b1 = 0.0; if (j < 2) { const w = j === 0 ? w1 : w2; cross(t2, w, so); a1 = -dot(t2, cO); cross(t2, w, r); b1 = -dot(t2, cO) * m; cross(t2, w, rel_); fixedPart = dot(nu_, t2); } else fixedPart = g(changetype<usize>(nu_), j - 2);
    const vX = dax * a1 + dbx * b1, vY = day * a1 + dby * b1, t = Math.abs(into) > 1e-9 ? -(fixedPart + -(ns * vX + nr * m * vY)) / into : 0; s(fdx, j, vX + dnx * t); s(fdy, j, vY + dny * t); }
  return true;
}
const AX1 = v3(memory.data(24)), AX2 = v3(memory.data(24)), KEEP = memory.data(8 * 20), SUMX = memory.data(40), SUMY = memory.data(40);
function footSlopes(n: i32, p: V3, toe: V3): void {
  const L = M.PB + (<usize>(M.LIMB + 32 * n) << 3), F = M.O_FOOT + 12 * (n - 2), O = M.O_ON + 2 * (n - 2), At = psv(F), r = psv(F + 3), so = psv(F + 6), w1 = v3(FW + <usize>(48 * (n - 2))), w2 = v3(FW + <usize>(48 * (n - 2) + 24)), m = -side(n), x = ps(O), y = ps(O + 1), way = g(L, M.L_SOLE); let moves = false;
  turnAxes(n, L, r, w1, w2);
  if (way == way) { // in the air: the place on the sole follows the turn and the heel as on the two holds in SOLE_ON (pose.ts footOn), and not the way
    moves = true; memory.fill(SUMX, 0, 40); memory.fill(SUMY, 0, 40); memory.copy(KEEP, M.PS + (<usize>F << 3), 96); v3(KEEP + 96).copy(psv(M.O_END + 3 * n)); v3(KEEP + 120).copy(psv(M.O_TIP + 3 * n));
    for (let k = 0; k < 2; k++) { const H = SOLE_ON + (<usize>k << 8), q = k === 0 ? 1 - way : way; soleSpot(n, k); turnAxes(n, H, r, AX1, AX2); if (soleSlopes(n, H, v3(H + (M.L_P << 3)), psv(M.O_TIP + 3 * n), AX1, AX2)) for (let j = 0; j < 2; j++) { s(SUMX, j, g(SUMX, j) + q * g(fdx, j)); s(SUMY, j, g(SUMY, j) + q * g(fdy, j)); } }
    memory.copy(fdx, SUMX, 40); memory.copy(fdy, SUMY, 40); memory.copy(M.PS + (<usize>F << 3), KEEP, 96); psv(M.O_END + 3 * n).copy(v3(KEEP + 96)); psv(M.O_TIP + 3 * n).copy(v3(KEEP + 120)); s(M.PS, O, x); s(M.PS, O + 1, y);
  } else moves = soleSlopes(n, L, p, toe, w1, w2);
  const len = bd(M.FOOTLEN), back = t3, heel = t4; back.set(-so.x * x - r.x * m * y, -so.y * x - r.y * m * y, -so.z * x - r.z * m * y); heel.set(back.x - At.x * len, back.y - At.y * len, back.z - At.z * len);
  for (let j = 0; j < 5; j++) { const P = changetype<usize>(t2), Q_ = changetype<usize>(t5); if (j < 2) { const w = j === 0 ? w1 : w2; cross(t2, w, back); cross(t5, w, heel); } else { t2.set(0, 0, 0); t5.set(0, 0, 0); s(P, j - 2, 1); s(Q_, j - 2, 1); }
    for (let i = 0; i < 3; i++) { const move = moves ? -g(changetype<usize>(so), i) * g(fdx, j) - g(changetype<usize>(r), i) * m * g(fdy, j) : 0; s(FTOE, 5 * i + j, g(P, i) + move); s(FAN, 5 * i + j, g(Q_, i) + move); } }
}
function full(o: usize, q: usize, n: i32, N: usize): void { clear(o, K3); for (let i = 0; i < 3; i++) { const r = o + <usize>i * K1; s(r, turnOf(n), g(q, 5 * i)); s(r, heelOf(n), g(q, 5 * i + 1)); for (let k = 0; k < 3; k++) { const f = g(q, 5 * i + 2 + k); if (f != 0) addTo(r, N + <usize>k * K1, f, K1); } } }

// ---- the head: turn (p, q) about the right and the up axis of the chest, and how it follows the weight and the aim (both in the axes of the chest) ----
let hx = 0.0, hy_ = 0.0, hz = 0.0; // neck → head bone in those axes
@inline function both(x: f64, i: i32, j: i32): f64 { const N = M.NECK; return exp(2 * log(cb(M.AT_RATIO)) / Math.max(1, cb(N + i + 1) - cb(N + i)) * (x - cb(N + i))) + exp(2 * log(cb(M.AT_RATIO)) / Math.max(1, cb(N + j + 1) - cb(N + j)) * (-x - cb(N + j))); }
export function neckLoad(p: f64, q: f64, g0: f64, g1: f64, g2: f64, h0: f64, h1: f64, h2: f64): f64 { // the load on the neck with the head turned (p, q): moment + ends of range (aimOf in stancePose.js)
  const ND = cb(M.NECK_SHARE), HU = cb(M.HEAD_UP), a = Math.sqrt(p * p + q * q), x = a > 1e-12 ? p / a : 0, y = a > 1e-12 ? q / a : 1, c = cos(a), n = sin(a), u0 = x * y * (1 - c), u1 = c + y * y * (1 - c), u2 = x * n, cn = cos(ND * a), sn = sin(ND * a), d = (x * h0 + y * h1) * (1 - cn);
  const m0 = h0 * cn + y * h2 * sn + x * d + u0 * HU, m1 = h1 * cn - x * h2 * sn + y * d + u1 * HU, m2 = h2 * cn + (x * h1 - y * h0) * sn + u2 * HU, nr = m1 * g2 - m2 * g1, nu = m2 * g0 - m0 * g2, nf = m1 * g0 - m0 * g1, f0 = -y * n, f1 = x * n, w = (u0 * -c - u2 * f0) / (1 + u1), r0 = f0 * u1 - u0 * f1 - u2 * w, r2 = -c * u1 - u2 * f1 + u0 * w;
  const A1 = nr / (nr < 0 ? bd(M.NECKMAX + 1) : bd(M.NECKMAX)), A2 = nf / bd(M.NECKMAX + 2), A3 = nu / bd(M.NECKMAX + 3), AN = cb(M.AT_NORM);
  return A1 * A1 + A2 * A2 + A3 * A3 + AN * AN * (both(atan2(-u2, u1) / D, 0, 2) + both(asin(cl(u0)) / D, 4, 4) + both(atan2(r0, -r2) / D, 6, 6));
}
const HJ = memory.data(96), gv = memory.data(24), av = memory.data(24), gu = memory.data(24), gw = memory.data(24), au = memory.data(24), aw = memory.data(24), x0 = v3(memory.data(24)), hw = v3(memory.data(24)), hxv = v3(memory.data(24)), hzv = v3(memory.data(24)); let turnP = 0.0, turnQ = 0.0;
@inline function ld(p: f64, q: f64, w: usize): f64 { return neckLoad(p, q, g(w, 0), g(w, 1), g(w, 2), hx, hy_, hz); }
function turnTo(o: f64, a: usize): void { // direction on the edge of the circle round the aim a → the turn that points the head there
  const cE = cos(cb(M.EYES) * D), sE = sin(cb(M.EYES) * D); norm(hw, v3(a)); const d = dot(x0, hw); hxv.set(x0.x - hw.x * d, x0.y - hw.y * d, x0.z - hw.z * d); norm(hxv, hxv); cross(hzv, hw, hxv); const co = cos(o) * sE, so = sin(o) * sE, k0 = hw.x * cE + hxv.x * co + hzv.x * so, k1 = hw.y * cE + hxv.y * co + hzv.y * so, k2 = hw.z * cE + hxv.z * co + hzv.z * so, l = hypot2(k0, k1), b = atan2(l, -k2) / Math.max(1e-12, l); turnP = k1 * b; turnQ = -k0 * b;
}
function atO(o: f64, a: usize, w: usize): f64 { turnTo(o, a); return ld(turnP, turnQ, w); }
function headSlopes(MW: f64, to: V3 | null, nth: i32): void { // → HJ (2 × 6): how the turn follows the weight and the aim
  const C = M.O_CHEST, h = psv(M.O_AIMH), e = 1e-3, G = M.O_GOT + 6 * nth, o0 = ps(G), o1 = ps(G + 1), over = ps(G + 2), p = o0 * over, q = o1 * over, kq = 1 / D / cb(M.NECK + 6), kp = 1 / D / (p > 0 ? cb(M.NECK + 2) : cb(M.NECK)); clear(HJ, 96);
  for (let i = 0; i < 3; i++) { const a = psv(C + 3 * i), f: f64 = i === 2 ? -1 : 1; s(gv, i, MW * (i === 2 ? -a.y : a.y)); const x = i === 2 ? h.x * -a.x + h.y * -a.y + h.z * -a.z : dot(h, a); if (i === 0) hx = x; else if (i === 1) hy_ = x; else hz = x; if (to) s(av, i, i === 2 ? to.x * -a.x + to.y * -a.y + to.z * -a.z : dot(to, a)); }
  const fr = ps(M.O_GOT + 5), f0 = ps(M.O_GOT + 3) * fr, f1 = ps(M.O_GOT + 4) * fr, a0 = hypot2(f0, f1), s0 = a0 > 1e-12 ? sin(a0) / a0 : 0; t0.set(-f1 * s0, f0 * s0, -cos(a0)); let edge = false; if (to) { const am = v3(av); cross(t1, t0, am); edge = atan2(hyp(t1), dot(t0, am)) > cb(M.EYES) * D && hypot2(p - f0, q - f1) > 1e-12; }
  if (!edge) {
    const L = ld(p, q, gv), a1 = ld(p + e, q, gv), a2 = ld(p - e, q, gv), b1 = ld(p, q + e, gv), b2 = ld(p, q - e, gv), c1 = ld(p + e, q + e, gv), c2 = ld(p - e, q - e, gv), AA = (a1 + a2 - 2 * L) / (e * e), BB = (c1 + c2 - a1 - a2 - b1 - b2 + 2 * L) / (2 * e * e), E = (b1 + b2 - 2 * L) / (e * e), det = AA * E - BB * BB;
    if (det > 1e-12) for (let i = 0; i < 3; i++) { const d = 1e-3 * MW; copy(gu, gv, 24); copy(gw, gv, 24); s(gu, i, g(gu, i) + d); s(gw, i, g(gw, i) - d); const gp = (ld(p + e, q, gu) - ld(p - e, q, gu) - ld(p + e, q, gw) + ld(p - e, q, gw)) / (4 * e * d), gq = (ld(p, q + e, gu) - ld(p, q - e, gu) - ld(p, q + e, gw) + ld(p, q - e, gw)) / (4 * e * d); s(HJ, i, -(E * gp - BB * gq) / det * MW); s(HJ, 6 + i, -(AA * gq - BB * gp) / det * MW); }
  } else {
    const a = hypot2(p, q), sn = a > 1e-12 ? sin(a) / a : 0, am = v3(av); t0.set(-q * sn, p * sn, -cos(a)); const d_ = dot(t0, am); t1.set(t0.x - am.x * d_, t0.y - am.y * d_, t0.z - am.z * d_); norm(x0, t1); // place o on the edge of the circle round the aim; here o = 0
    const L = atO(0, av, gv), curve = (atO(e, av, gv) + atO(-e, av, gv) - 2 * L) / (e * e); turnTo(e, av); let tp = turnP, tq = turnQ; turnTo(-e, av); tp = (tp - turnP) / (2 * e); tq = (tq - turnQ) / (2 * e);
    if (curve > 1e-9) for (let i = 0; i < 6; i++) {
      const d = i < 3 ? 1e-3 * MW : 1e-3; copy(gu, gv, 24); copy(gw, gv, 24); copy(au, av, 24); copy(aw, av, 24); if (i < 3) { s(gu, i, g(gu, i) + d); s(gw, i, g(gw, i) - d); } else { s(au, i - 3, g(au, i - 3) + d); s(aw, i - 3, g(aw, i - 3) - d); }
      const mixed = (atO(e, au, gu) - atO(-e, au, gu) - atO(e, aw, gw) + atO(-e, aw, gw)) / (4 * e * d), o = -mixed / curve; let dp = tp * o, dq = tq * o; if (i > 2) { turnTo(0, au); const yp = turnP, yq = turnQ; turnTo(0, aw); dp += (yp - turnP) / (2 * d); dq += (yq - turnQ) / (2 * d); } const f = i < 3 ? MW : 1.0; s(HJ, i, dp * f); s(HJ, 6 + i, dq * f); }
  }
  if (over > 1) for (let i = 0; i < 6; i++) { const a = g(HJ, i), b = g(HJ, 6 + i), d = (kp * kp * p * a + kq * kq * q * b) / (over * over); s(HJ, i, (a - p * d) / over); s(HJ, 6 + i, (b - q * d) / over); } // (cut off at the norm range: back along the ray)
  s(pq, 2, o0); s(pq, 3, o1);
}
const toV = v3(memory.data(24)), PQ4 = memory.data(16);
function aimed(looks: i32, f: f64, nth: i32, MW: f64): void { // looks = place of [is there one, x, y, z] in the problem
  if (f == 0 || f != f) return; const raw = psv(M.O_AIMHEAD), on = pb(looks) != 0; if (on) { sub(t2, pbv(looks + 1), raw); const l = hyp(t2); norm(toV, t2); clear(Y, K1); along(Y, RAWJ, toV, -1); for (let i = 0; i < 3; i++) { const o = Z + <usize>i * K1, a = RAWJ + <usize>i * K1, t = g(changetype<usize>(toV), i); for (let j: usize = 0; j < K1; j += 8) store<f64>(o + j, (-load<f64>(a + j) - t * load<f64>(Y + j)) / l); } }
  headSlopes(MW, on ? toV : null, nth); s(PQ4, 0, g(PQ4, 0) + f * g(pq, 2)); s(PQ4, 1, g(PQ4, 1) + f * g(pq, 3)); const Wc = turnJ(3);
  for (let i = 0; i < 6; i++) { const a = psv(M.O_CHEST + 3 * (i % 3)), neg = i % 3 === 2; t3.set(neg ? -a.x : a.x, neg ? -a.y : a.y, neg ? -a.z : a.z); clear(X, K1); if (i < 3) { for (let j: usize = 0; j < K1; j += 8) store<f64>(X + j, load<f64>(Wc + 2 * K1 + j) * t3.x - load<f64>(Wc + j) * t3.z); } else if (on) { along(X, Z, t3, 1); cross(t4, t3, toV); along(X, Wc, t4, 1); }
    for (let c = 0; c < 2; c++) { const q = f * g(HJ, 6 * c + i); if (q != 0) addTo(PQJ + <usize>c * K1, X, q, K1); } }
}
function extra(o: usize, f: f64): void { // turn of the head: that of the chest and the part f of its own
  copy(o, turnJ(3), K3); const r = psv(M.O_CHEST), u = psv(M.O_CHEST + 3), p = g(PQ4, 0), q = g(PQ4, 1); t0.set((r.x * p + u.x * q) * f, (r.y * p + u.y * q) * f, (r.z * p + u.z * q) * f); t1.set(r.x * f, r.y * f, r.z * f); leftJ(t2, t0, t1); t1.set(u.x * f, u.y * f, u.z * f); leftJ(t3, t0, t1);
  for (let i = 0; i < 3; i++) { const a = g(changetype<usize>(t2), i), b = g(changetype<usize>(t3), i), w = o + <usize>i * K1; for (let j: usize = 0; j < K1; j += 8) store<f64>(w + j, load<f64>(w + j) + (a * load<f64>(PQJ + j) + b * load<f64>(PQJ + K1 + j))); }
}

// ---- the parts of the computation ----
function torso(): void {
  const V = pbv(M.FV), N = pbv(M.FN), Wp = turnJ(0), P = psv(M.O_PELVIS), u = psv(M.O_PELVIS + 3), f = psv(M.O_PELVIS + 6); t0.set(-N.x, -N.y, -N.z); rotate(t1, t0, V, ps(3)); clear(Wp, K3); col(Wp, 3, V.x, V.y, V.z); col(Wp, 4, t1.x, t1.y, t1.z); col(Wp, 5, P.x, P.y, P.z);
  b3.set(-P.x * ps(6) + f.x * ps(7) + u.x * ps(8), -P.y * ps(6) + f.y * ps(7) + u.y * ps(8), -P.z * ps(6) + f.z * ps(7) + u.z * ps(8)); const ba = hyp(b3), bent = ba > 1e-9; if (bent) t4.set(b3.x / ba, b3.y / ba, b3.z / ba); copy(AXES, PSat(M.O_PELVIS), 72);
  for (let i = 1; i <= 3; i++) { const q = <f64>i * (1.0 / 3.0), W = turnJ(i), Ax = AXES + <usize>(72 * i); copy(W, Wp, K3); t0.set(b3.x * q, b3.y * q, b3.z * q); for (let j = 0; j < 3; j++) { if (j === 0) t1.set(-P.x * q, -P.y * q, -P.z * q); else { const a = j === 1 ? f : u; t1.set(a.x * q, a.y * q, a.z * q); } leftJ(t2, t0, t1); col(W, 6 + j, t2.x, t2.y, t2.z); }
    if (i === 3) copy(Ax, PSat(M.O_CHEST), 72); else if (bent) for (let j = 0; j < 3; j++) rotate(at(Ax, j), psv(M.O_PELVIS + 3 * j), t4, ba * q); else copy(Ax, PSat(M.O_PELVIS), 72); }
  clear(BAT, 24); clear(boneJ(0), K3); for (let i = 0; i < 3; i++) { const q = bdv(M.SEG + 3 * i); comb(t0, v3(AXES + <usize>(72 * i)), q.x, q.y, q.z); const a = at(BAT, i); at(BAT, i + 1).set(a.x + t0.x, a.y + t0.y, a.z + t0.z); copy(boneJ(i + 1), boneJ(i), K3); putTurn(boneJ(i + 1), turnJ(i), t0.x, t0.y, t0.z); }
  const c = psv(M.O_CHESTPT), x = psv(M.O_X); for (let n = 0; n < 4; n++) { const o = RELJ + <usize>n * B3, r = psv(M.O_ROOT + 3 * n); if (n < 2) { copy(o, boneJ(3), K3); putTurn(o, turnJ(3), r.x - c.x, r.y - c.y, r.z - c.z); } else { clear(o, K3); putTurn(o, Wp, r.x - x.x, r.y - x.y, r.z - x.z); } }
}
@inline function PSat(i: i32): usize { return M.PS + (<usize>i << 3); }
function ends(): void {
  for (let n = 0; n < 4; n++) {
    clear(Y, K3); const k = lm(n, M.L_NK), sd = lmv(n, M.L_SIDE), up = lmv(n, M.L_UP), out = lmv(n, M.L_OUT), nudged = k == k; if (nudged) { const i = <i32>lm(n, M.L_NI); col(Y, i, k * sd.x, k * sd.y, k * sd.z); col(Y, i + 1, k * up.x, k * up.y, k * up.z); col(Y, i + 2, k * out.x, k * out.y, k * out.z); }
    if (n < 2) { copy(tipJ(n), Y, K3); copy(endJ(n), Y, K3); const H = M.O_HANDAX + 18 * n; if (ps(H) != 0 && turnsAt >= 0) { edgeTurn(t0, psv(H + 9), psv(H + 12), ps(H + 1)); sub(t1, psv(H + 15), psv(H + 3)); cross(t2, t0, t1); col(endJ(n), turnsAt + n, t2.x, t2.y, t2.z); } continue; }
    const p = lmv(n, M.L_P); t5.copy(p); if (nudged) { const a = ps(17), b = ps(18), c = ps(19); t5.set(p.x + k * (sd.x * a + up.x * b + out.x * c), p.y + k * (sd.y * a + up.y * b + out.y * c), p.z + k * (sd.z * a + up.z * b + out.z * c)); } rel5.copy(t5);
    const lag = lm(n, M.L_LOOSE) != 0 ? ps(M.O_LAG) : 0; tip3.copy(psv(M.O_TIP + 3 * n)); if (lag > 0) { sub(t0, psv(M.O_END + 3 * n), psv(M.O_ROOT + 3 * n)); const l = hyp(t0); tip3.set(tip3.x + t0.x / l * lag, tip3.y + t0.y / l * lag, tip3.z + t0.z / l * lag); }
    footSlopes(n, rel5, tip3); full(tipJ(n), FTOE, n, Y); full(endJ(n), FAN, n, Y);
  }
}
const rel5 = v3(memory.data(24)), DX = memory.data(96);
@inline function dj(i: i32, k: i32): usize { return DISCJ + <usize>(3 * i + k) * K1; }
@inline function gather(h: f64, x: f64, y: f64, gp: f64, J_: usize, xy: usize): void { const a = (nx - x) / h, b = (ny - y) / h, c = (ngap - gp) / h; for (let j = 0; j < K; j++) { const q = g(J_, j); s(xy, j, g(xy, j) + a * q); s(xy, K + j, g(xy, K + j) + b * q); s(GAPJ, j, g(GAPJ, j) + c * q); } }
function place(): bool { // of the hip bone
  const xy = J(R_XY), X_ = J(R_X), v0 = ps(0), v1 = ps(1); clear(xy, 2 * K1); s(xy, 0, 1); s(xy, K + 1, 1); hasGap = false; const FU = pbv(M.FU), FV = pbv(M.FV), FN = pbv(M.FN), FO = pbv(M.FO), PX = psv(M.O_X);
  if (ps(M.O_SHIFT) > 0 || ps(M.O_MISS) > 0) {
    let m = 0; for (let n = 0; n < 4; n++) { if (lm(n, M.L_LOOSE) != 0) continue; const r = psv(M.O_ROOT + 3 * n), E = psv(M.O_END + 3 * n), R = bd(2 * n) + bd(2 * n + 1) - 1e-6; t0.set(E.x - (r.x - PX.x) - FO.x, E.y - (r.y - PX.y) - FO.y, E.z - (r.z - PX.z) - FO.z); const dd = ps(2) - dot(t0, FN), w = R * R - dd * dd, rad = w > 0 ? Math.sqrt(w) : -Math.sqrt(-w);
      sum(Z, endJ(n), RELJ + <usize>n * B3, -1, K3); const a = dj(m, 0), b = dj(m, 1), c = dj(m, 2); clear(a, 3 * K1); along(a, Z, FU, 1); along(b, Z, FV, 1); along(c, Z, FN, -1); s(c, 2, g(c, 2) + 1); const q = Math.max(1e-6, Math.abs(rad)); for (let j = 0; j < K; j++) s(c, j, -dd * g(c, j) / q); s(DISC, 3 * m, dot(t0, FU)); s(DISC, 3 * m + 1, dot(t0, FV)); s(DISC, 3 * m + 2, rad); m++; }
    const x = ps(M.O_XY), y = ps(M.O_XY + 1); let holds = 0, i0 = 0, i1 = 0; for (let i = 0; i < m; i++) if (Math.abs(hypot2(x - g(DISC, 3 * i), y - g(DISC, 3 * i + 1)) - g(DISC, 3 * i + 2)) < 1e-7) { if (holds === 0) i0 = i; else if (holds === 1) i1 = i; holds++; } nearest(v0, v1, DISC, m); const gap = ngap, out = gap != 0 && gap == gap;
    if (!out && holds === 1) { const a = dj(i0, 0), b = dj(i0, 1), c = dj(i0, 2), rad = g(DISC, 3 * i0 + 2), wx = v0 - g(DISC, 3 * i0), wy = v1 - g(DISC, 3 * i0 + 1), l = hypot2(wx, wy), ex = wx / l, ey = wy / l, k = rad / l; for (let j = 0; j < K; j++) { const dx = (j === 0 ? 1.0 : 0.0) - g(a, j), dy = (j === 1 ? 1.0 : 0.0) - g(b, j), q = ex * dx + ey * dy; s(xy, j, g(a, j) + g(c, j) * ex + k * (dx - ex * q)); s(xy, K + j, g(b, j) + g(c, j) * ey + k * (dy - ey * q)); } }
    else if (!out && holds === 2) { const p0 = x - g(DISC, 3 * i0), p1 = y - g(DISC, 3 * i0 + 1), pR = g(DISC, 3 * i0 + 2), q0 = x - g(DISC, 3 * i1), q1 = y - g(DISC, 3 * i1 + 1), qR = g(DISC, 3 * i1 + 2), det = p0 * q1 - p1 * q0; if (Math.abs(det) < 1e-12) return false; for (let j = 0; j < K; j++) { const a = p0 * g(dj(i0, 0), j) + p1 * g(dj(i0, 1), j) + pR * g(dj(i0, 2), j), b = q0 * g(dj(i1, 0), j) + q1 * g(dj(i1, 1), j) + qR * g(dj(i1, 2), j); s(xy, j, (a * q1 - p1 * b) / det); s(xy, K + j, (p0 * b - a * q0) / det); } }
    else if (out || holds > 2) { // apart, or three at once: differences of this one small question
      const h = 1e-7, x_ = nx, y_ = ny, g_ = ngap; hasGap = true; clear(GAPJ, K1); clear(xy, 2 * K1); clear(ONE, K1); s(ONE, 0, 1); nearest(v0 + h, v1, DISC, m); gather(h, x_, y_, g_, ONE, xy); s(ONE, 0, 0); s(ONE, 1, 1); nearest(v0, v1 + h, DISC, m); gather(h, x_, y_, g_, ONE, xy);
      for (let i = 0; i < m; i++) for (let k = 0; k < 3; k++) { copy(DX, DISC, <usize>(24 * m)); s(DX, 3 * i + k, g(DX, 3 * i + k) + h); nearest(v0, v1, DX, m); gather(h, x_, y_, g_, dj(i, k), xy); }
    }
  }
  for (let i = 0; i < 3; i++) { const o = X_ + <usize>i * K1, a = g(changetype<usize>(FU), i), b = g(changetype<usize>(FV), i); for (let j = 0; j < K; j++) s(o, j, a * g(xy, j) + b * g(xy, K + j)); s(o, 2, g(o, 2) + g(changetype<usize>(FN), i)); } return true;
}
// a number with 9 slopes → row g
function spread(o: usize, r: usize, dw: usize, W: usize, s4: i32, sw: f64, s8: i32, s9: i32): void { for (let k = 0; k < 3; k++) { const a = g(o, 1 + k), b = g(o, 5 + k), d = <usize>k * K1; if (a != 0) addTo(r, dw + d, a, K1); if (b != 0) addTo(r, W + d, b, K1); } s(r, s4, g(r, s4) + g(o, 4) * sw); if (s8 >= 0) s(r, s8, g(r, s8) + g(o, 8)); if (s9 >= 0) s(r, s9, g(r, s9) + g(o, 9)); }
function limbs(steady: bool, limitsToo: bool): void {
  const X_ = J(R_X), dw = Z;
  for (let n = 0; n < 4; n++) {
    const hand = n < 2, R = rootJ(n), E = endJ(n), T_ = tipJ(n); sum(R, X_, RELJ + <usize>n * B3, 1, K3); sum(dw, E, R, -1, K3); A.reset(); store<i32>(LAGGED + (<usize>n << 2), 0); const lagged = lm(n, M.L_LOOSE) != 0 && ps(M.O_LAG) > 0;
    if (lagged) { store<i32>(LAGGED + (<usize>n << 2), 1); sub(t0, psv(M.O_END + 3 * n), psv(M.O_ROOT + 3 * n)); const most = hyp(t0), l = most + ps(M.O_LAG); t1.set(t0.x / most, t0.y / most, t0.z / most); const L = J(R_LAG + n); clear(L, K1); along(L, dw, t1, 1); copy(Y, dw, K3); for (let i = 0; i < 3; i++) { const e = g(changetype<usize>(t1), i); for (let j = 0; j < K; j++) s(dw, i * K + j, most / l * (g(Y, i * K + j) - e * g(L, j))); } sum(X, dw, Y, -1, K3); sum(E, E, X, 1, K3); sum(T_, T_, X, 1, K3); }
    if (hand) armOf(n); else legOf(n); const W = hand ? turnJ(3) : turnJ(0), sw = (hand ? 1.0 : -1.0) * side(n), s4 = swivel(n), s8 = hand ? (ps(M.O_HANDAX + 18 * n) != 0 && turnsAt >= 0 ? turnsAt + n : -1) : turnOf(n), s9 = hand ? -1 : heelOf(n), cnt = hand ? 9 : 7, N = hand ? ARM_N : LEG_N;
    const m = midJ(n); clear(m, K3); for (let c = 0; c < 3; c++) spread(bMid + <usize>(80 * c), m + <usize>c * K1, dw, W, s4, sw, s8, s9); addTo(m, R, 1, K3);
    for (let i = 0; i < cnt; i++) { const a = angJ(n, i); clear(a, K1); spread(getQ(i), a, dw, W, s4, sw, s8, s9); s(AV_, i, val(getQ(i))); }
    const nd = hand ? 4 : 6; for (let i = 0; i < nd; i++) { const q = getQ(i === 5 ? 16 : 9 + i), o = DIRJ + <usize>(6 * n + i) * B3; at(DIRV, 6 * n + i).set(vx(q), vy(q), vz(q)); clear(o, K3); for (let c = 0; c < 3; c++) spread(q + <usize>(80 * c), o + <usize>c * K1, dw, W, s4, sw, s8, s9); }
    if (hand) { const o = OWNJ + <usize>n * K1; s(OWNV, n, val(getQ(14))); clear(o, K1); spread(getQ(14), o, dw, W, s4, sw, s8, s9); armSlopes(AV_, n, steady, LV + <usize>(320 * n), LA); }
    else { const o = HEELJ + <usize>(n - 2) * K1; s(HEELV, n - 2, val(getQ(14))); clear(o, K1); spread(getQ(14), o, dw, W, s4, sw, s8, s9); const ro = ROLLJ + <usize>(n - 2) * K1; clear(ro, K1); spread(getQ(17), ro, dw, W, s4, sw, s8, s9); const po = PASTJ + <usize>(n - 2) * K1; clear(po, K1); spread(getQ(18), po, dw, W, s4, sw, s8, s9); if (limitsToo) { const fr = getQ(15), ax = vcross(bH, fr); for (let i = 0; i < 3; i++) { const q = i === 0 ? bH : i === 1 ? fr : ax, p = FRONTJ + <usize>(3 * (n - 2) + i) * B3; clear(p, K3); for (let c = 0; c < 3; c++) spread(q + <usize>(80 * c), p + <usize>c * K1, dw, W, s4, sw, s8, s9); } } legSlopes(AV_, steady, LV + <usize>(320 * n), LA); }
    const lims = hand ? ARM_LIM : LEG_LIM, base = hand ? 12 * n : 24 + 13 * (n - 2); for (let k = 0; k < N; k++) { const on = k >= lims || (limitsToo && wants(base + k)); store<i32>(HAS + (<usize>(32 * n + k) << 2), on ? 1 : 0); if (!on) continue; const o = term(n, k); clear(o, K1); for (let i = 0; i < cnt; i++) { const f = g(LA, k * cnt + i); if (f != 0) addTo(o, angJ(n, i), f, K1); } } // (a limit that is far away: nobody asks for its slopes)
  }
}
const AV_ = memory.data(72);
@inline function spin(o: usize, a: usize, dW: usize): void { clear(o, K1); for (let k = 0; k < 3; k++) addTo(o, dW + <usize>k * K1, g(a, 5 + k), K1); }
function backPart(steady: bool): void {
  A.reset(); const P = M.O_PELVIS, cu = turning(ps(36), ps(37), ps(38)), cf = turning(ps(39), ps(40), ps(41)), pr = still(psv(P)), pu = still(psv(P + 3)), pf = still(psv(P + 6)), ff = carry(cf, cu, pu), a = A.atan2(vdot(cu, pf), vdot(cu, pu)), b = A.vasin(vdot(cu, pr)), c = A.atan2(vdot(ff, pr), vdot(ff, pf));
  sum(Z, turnJ(3), turnJ(0), -1, K3); spin(Y, a, Z); spin(Y + K1, b, Z); spin(Y + 2 * K1, c, Z); s(AV_, 0, val(a)); s(AV_, 1, val(b)); s(AV_, 2, val(c)); backSlopes(AV_, steady, BV, BA);
  for (let k = 0; k < BACK_N; k++) { const o = back(k); clear(o, K1); for (let i = 0; i < 3; i++) { const f = g(BA, 3 * k + i); if (f != 0) addTo(o, Y + <usize>i * K1, f, K1); } }
}
function headPart(): void {
  const c = psv(M.O_CHESTPT), raw = psv(M.O_AIMHEAD), nk = psv(M.O_NECK), hd = psv(M.O_HEAD), X_ = J(R_X), MW = bd(M.MASS) * 9.81 * bd(M.HEADPART), mixAim = pb(M.LOOKTO) != 0 ? pb(M.MIX) : 0, HU = cb(M.HEAD_UP), su = psv(M.O_SKULL + 3);
  copy(RAWJ, boneJ(3), K3); putTurn(RAWJ, turnJ(3), raw.x - c.x, raw.y - c.y, raw.z - c.z); addTo(RAWJ, X_, 1, K3); copy(NECKJ, boneJ(3), K3); putTurn(NECKJ, turnJ(3), nk.x - c.x, nk.y - c.y, nk.z - c.z); addTo(NECKJ, X_, 1, K3); clear(PQ4, 16); clear(PQJ, 2 * K1);
  aimed(M.LOOK, 1 - mixAim, 0, MW); if (pb(M.LOOKTO) != 0) aimed(M.LOOKTO, mixAim, 1, MW);
  extra(WH, 1); extra(Z, cb(M.NECK_SHARE)); copy(HEADJ, NECKJ, K3); putTurn(HEADJ, Z, hd.x - nk.x, hd.y - nk.y, hd.z - nk.z); v3(HEADCOM).set(hd.x + su.x * HU, hd.y + su.y * HU, hd.z + su.z * HU); copy(HEADCOMJ, HEADJ, K3); putTurn(HEADCOMJ, WH, su.x * HU, su.y * HU, su.z * HU);
}
// ---- what the force problem needs, in its own places (poseForces.ts, counted in numbers) ----
@inline function F_(i: i32, x: f64): void { store<f64>(<usize>i << 3, x); }
@inline function at_(i: i32, p: V3, q: usize): void { v3(<usize>(KF.PT + 3 * i) << 3).copy(p); copy((<usize>KF.PJ << 3) + K3 * <usize>i, q, K3); }
@inline function share_(i: i32, q: f64, t: f64): void { F_(KF.SK + i, q); F_(KF.ST + i, t); }
@inline function dir(r: i32, d: V3, q: usize): void { v3(<usize>(KF.DV + 3 * r) << 3).copy(d); copy((<usize>KF.DJ << 3) + K3 * <usize>r, q, K3); }
@inline function term_(i: i32, q: usize): void { copy((<usize>KF.TR << 3) + K1 * <usize>i, q, K1); }
@inline function spec(r: i32, m0: f64, m1: f64, g0: f64, s0: f64, g1: f64, s1: f64, pas: f64, pasJ: f64): void { const q = KF.SPEC + 8 * r; F_(q, m0); F_(q + 1, m1); F_(q + 2, g0); F_(q + 3, s0); F_(q + 4, g1); F_(q + 5, s1); F_(q + 6, pas); F_(q + 7, pasJ); }
@inline function leva(i: i32): f64 { return bd(M.LEVA + i); }
@inline function mean(o: V3, a: V3, b: V3, t: f64): V3 { return o.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t); }
function forces(W: f64): void {
  const X_ = J(R_X), xy = leva(17), sp = psv(M.O_SUPR), lu = psv(M.O_LUMBAR), PX = psv(M.O_X), Wp = turnJ(0); between(X, rootJ(0), rootJ(1), 0.5, K3); at_(0, sp, X); copy(Y, X_, K3); putTurn(Y, Wp, lu.x - PX.x, lu.y - PX.y, lu.z - PX.z); at_(2, lu, Y); between(Z, X, Y, xy, K3); at_(1, mean(t0, sp, lu, xy), Z); between(Z, rootJ(2), rootJ(3), 0.5, K3); at_(3, mean(t0, psv(M.O_ROOT + 6), psv(M.O_ROOT + 9), 0.5), Z); at_(4, v3(HEADCOM), HEADCOMJ);
  share_(0, leva(1), leva(2) / 100); share_(1, leva(3), leva(4) / 100); share_(2, leva(0), 0); share_(3, leva(5), leva(6) / 100); const pr = psv(M.O_PELVIS), pu = psv(M.O_PELVIS + 3), pf = psv(M.O_PELVIS + 6); cross(t1, pu, pf); norm(t1, t1); cross(t2, pu, pr); norm(t2, t2);
  for (let i = 0; i < 3; i++) { const d = i === 0 ? t1 : i === 1 ? t2 : pu; clear(Z, K3); putTurn(Z, Wp, d.x, d.y, d.z); dir(i, d, Z); term_(1 + i, back(BACK_WITHIN + i)); } term_(0, back(BACK_CURVE));
  const tf = strong(T.TFL), te = strong(T.TEX), tl = strong(T.TLA), tr = strong(T.TRO); spec(0, tf / W, te / W * g(BV, BACK_CURVE), -1, 0, 0, te / W, g(BV, BACK_WITHIN), 1); spec(1, tl / W, tl / W, -1, 0, -1, 0, g(BV, BACK_WITHIN + 1), 2); spec(2, tr / W, tr / W, -1, 0, -1, 0, g(BV, BACK_WITHIN + 2), 3);
  const sf = strong(T.SFL), se = strong(T.SEX), sa = strong(T.SAB), sd = strong(T.SAD), si = strong(T.SIR), sx = strong(T.SER), mn = (sf + se + sa + sd) / 4, ef = strong(T.EFL), ex = strong(T.EEX);
  for (let h = 0; h < 2; h++) { const o = g(OWNV, h), b = 5 + 4 * h, q = 3 + 4 * h, gg = 4 + 3 * h, i = 4 + 3 * h, G: f64 = gg; at_(b, psv(M.O_ROOT + 3 * h), rootJ(h)); at_(b + 1, psv(M.O_MID + 3 * h), midJ(h)); at_(b + 2, psv(M.O_END + 3 * h), endJ(h)); at_(b + 3, psv(M.O_TIP + 3 * h), tipJ(h)); share_(i, leva(7), leva(8) / 100); share_(i + 1, leva(9), leva(10) / 100); share_(i + 2, leva(11), cb(M.HAND_AT));
    for (let k = 0; k < 4; k++) dir(q + k, at(DIRV, 6 * h + k), DIRJ + <usize>(6 * h + k) * B3); term_(gg, OWNJ + <usize>h * K1); term_(gg + 1, term(h, ARM_CURVE)); term_(gg + 2, term(h, ARM_CURVE + 1));
    spec(q, (mn + (sf - mn) * o) / W, (mn + (se - mn) * o) / W, G, (sf - mn) / W, G, (se - mn) / W, 0, -1); spec(q + 1, (mn + (sa - mn) * o) / W, (mn + (sd - mn) * o) / W, G, (sa - mn) / W, G, (sd - mn) / W, 0, -1); spec(q + 2, si / W, sx / W, -1, 0, -1, 0, 0, -1); spec(q + 3, ef / W * lv(h, ARM_CURVE), ex / W * lv(h, ARM_CURVE + 1), G + 1, ef / W, G + 2, ex / W, 0, -1); }
  const c = LEG_CURVE, w = LEG_WITHIN; for (let h = 0; h < 2; h++) { const l = 2 + h, b = 13 + 4 * h, q = 11 + 6 * h, gg = 10 + 10 * h, i = 10 + 3 * h, G: f64 = gg; at_(b, psv(M.O_ROOT + 3 * l), rootJ(l)); at_(b + 1, psv(M.O_MID + 3 * l), midJ(l)); at_(b + 2, psv(M.O_END + 3 * l), endJ(l)); at_(b + 3, psv(M.O_TIP + 3 * l), tipJ(l)); share_(i, leva(12), leva(13) / 100); share_(i + 1, leva(14), leva(15) / 100); share_(i + 2, leva(16), cb(M.FOOT_AT));
    for (let k = 0; k < 6; k++) dir(q + k, at(DIRV, 6 * l + k), DIRJ + <usize>(6 * l + k) * B3); for (let k = 0; k < 6; k++) term_(gg + k, term(l, c + k)); for (let k = 0; k < 4; k++) term_(gg + 6 + k, term(l, w + k));
    const hf = strong(T.HF) / W, he = strong(T.HE) / W, kf = strong(T.KNF) / W, ke = strong(T.KNE) / W, ap = strong(T.APL) / W, ad = strong(T.ADO) / W; spec(q, hf * lv(l, c), he * lv(l, c + 1), G, hf, G + 1, he, lv(l, w), G + 6); spec(q + 1, strong(T.HAB) / W, strong(T.HAD) / W, -1, 0, -1, 0, 0, -1); spec(q + 2, strong(T.HIR) / W, strong(T.HER) / W, -1, 0, -1, 0, 0, -1);
    spec(q + 3, kf * lv(l, c + 2), ke * lv(l, c + 3), G + 2, kf, G + 3, ke, lv(l, w + 1), G + 7); spec(q + 4, ap * lv(l, c + 4), ad * lv(l, c + 5), G + 4, ap, G + 5, ad, lv(l, w + 2), G + 8); const tu = strong(T.TURN) / W; spec(q + 5, tu, tu, -1, 0, -1, 0, lv(l, w + 3), G + 9); }
}
export function slopesA(steady: bool, limitsToo: bool, far: f64, n: i32, nf: i32, m: i32, hooks: i32, missed: i32, slack: f64, W: f64): i32 {
  setK(<i32>pb(M.N_)); least = far; turnsAt = <i32>pb(M.LEANAT); wall = <usize>pb(M.WALL); floor = pb(M.FLOOR); torso(); ends(); if (!place()) return 0; limbs(steady, limitsToo); backPart(steady); headPart(); forces(W); soles(n, nf, m, CF + (F_FU << 3)); soleTurns(FW); return KF.solve(K, n, nf, m + soleRows, hooks, missed, slack, W, CF + (F_GU << 3));
}
// ---- after the forces: own costs, limits, everything per typical step ----
function shareRow(z: f64, p: i32, sg: f64, a: usize): void { const o = newRow(), k = sg * z * log(4) / Math.max(1, cb(p + 1) - cb(p)); for (let j = 0; j < K; j++) s(o, j, k * g(a, j)); push(z, o); }
function ownCosts(): void {
  for (let n = 2; n < 4; n++) for (let k = 0; k < 2; k++) push(lv(n, LEG_SHARE + k), term(n, LEG_SHARE + k)); for (let n = 0; n < 2; n++) for (let k = 0; k < 9; k++) push(lv(n, ARM_SHARE + k), term(n, ARM_SHARE + k));
  for (let n = 2; n < 4; n++) for (let k = 0; k < 5; k++) push(lv(n, LEG_COST + k), term(n, LEG_COST + k)); for (let n = 0; n < 2; n++) push(lv(n, ARM_COST), term(n, ARM_COST)); for (let k = 0; k < 3; k++) push(g(BV, BACK_COST + k), back(BACK_COST + k)); for (let n = 2; n < 4; n++) for (let k = 0; k < 2; k++) push(lv(n, LEG_TILT + k), term(n, LEG_TILT + k));
  for (let n = 0; n < 2; n++) if (pb(M.HOOKED + n) != 0) { const x = ps(M.O_ANG + 9 * n + 6); shareRow(shareOf(-1 * x, M.HOOKW), M.HOOKW, -1, angJ(n, 6)); shareRow(shareOf(1 * x, M.HOOKW + 2), M.HOOKW + 2, 1, angJ(n, 6)); } // (wrist of a hand that turns about its hold)
  // neck: angles from the turn (p, q) alone; the moment of the weight of the head in the axes of the chest
  A.reset(); const S = ps(M.O_LOOKED) != 0 ? M.O_SKULL : M.O_CHEST, C = M.O_CHEST, su = turning(ps(S + 3), ps(S + 4), ps(S + 5)), sf = turning(ps(S + 6), ps(S + 7), ps(S + 8)), r_ = still(psv(C)), u_ = still(psv(C + 3)), f_ = still(psv(C + 6)), gg = carry(sf, su, u_), a = A.atan2(vdot(su, f_), vdot(su, u_)), b = A.vasin(vdot(su, r_)), c = A.atan2(vdot(gg, r_), vdot(gg, f_));
  sum(Z, WH, turnJ(3), -1, K3); s(NAV, 0, val(a)); s(NAV, 1, val(b)); s(NAV, 2, val(c)); spin(NAJ, a, Z); spin(NAJ + K1, b, Z); spin(NAJ + 2 * K1, c, Z);
  if (pb(M.HASNECKCOST) != 0) {
    const mg = bd(M.MASS) * leva(0) / 100 * 9.81, nk = psv(M.O_NECK), hc = v3(HEADCOM); sum(X, HEADCOMJ, NECKJ, -1, K3); clear(Y, K3); for (let j = 0; j < K; j++) { s(Y, j, -g(X, 2 * K + j) * mg); s(Y, 2 * K + j, g(X, j) * mg); } t5.set(-(hc.z - nk.z) * mg, 0, (hc.x - nk.x) * mg);
    for (let i = 0; i < 3; i++) { const ax = psv(C + (i === 0 ? 0 : i === 1 ? 6 : 3)), sg: f64 = i === 0 ? -1 : 1, o = newRow(); clear(o, K1); along(o, Y, ax, sg); cross(t4, ax, t5); along(o, turnJ(3), t4, sg); const v = sg * dot(t5, ax), k = i === 0 ? (v > 0 ? bd(M.NECKMAX + 1) : bd(M.NECKMAX)) : bd(M.NECKMAX + 1 + i); for (let j = 0; j < K; j++) s(o, j, g(o, j) / k); push(v / k, o); }
    const N = M.NECK; for (let i = 0; i < 6; i++) { const p = i < 2 ? N + 2 * i : i < 4 ? N + 4 : N + 6, sg: f64 = (i & 1) ? -1 : 1, w = i >> 1; shareRow(shareOf(sg * g(NAV, w), p), p, sg, NAJ + <usize>w * K1); }
  }
  const o = newRow(), k = Math.sqrt(cb(M.SHIFT)) / cb(M.SHIFT_UNIT), sh = ps(M.O_SHIFT), xy = J(R_XY); clear(o, K1); if (sh > 1e-12 && sh < 1) { const x = (ps(M.O_XY) - ps(0)) / sh, y = (ps(M.O_XY + 1) - ps(1)) / sh; for (let j = 0; j < K; j++) s(o, j, k * (x * (g(xy, j) - (j === 0 ? 1.0 : 0.0)) + y * (g(xy, K + j) - (j === 1 ? 1.0 : 0.0)))); } push(k * Math.min(1, sh), o);
}
@inline function over(o: usize, a: usize, f: f64): void { for (let j = 0; j < K; j++) s(o, j, g(a, j) / f); }
// balls of head and torso, of the skin: slopes of the centre, made the first time somebody asks
const BALLJ = memory.data(8 * 24 * 3 * 64), MADE = memory.data(4 * 64), BONEX = memory.data(8 * 24 * 3 * 4); let bonesMade = 0;
@inline function onBone(b: i32): usize { const o = BONEX + <usize>b * B3; if (!(bonesMade & (1 << b))) { bonesMade |= 1 << b; sum(o, J(R_X), boneJ(b), 1, K3); } return o; }
@inline function shapeC(i: i32): V3 { return psv(M.O_SHAPE + 3 * i); } @inline function shapeB(i: i32): i32 { return <i32>g(BSHAPE, 6 * i); } @inline function shapeR(i: i32): f64 { return g(BSHAPE, 6 * i + 4); }
function shapeJ(i: i32): usize { // ball i of the shape (thickness.js SHAPE)
  const o = BALLJ + <usize>(48 + i) * B3, f = MADE + (<usize>(48 + i) << 2); if (load<i32>(f)) return o; store<i32>(f, 1); const b = shapeB(i), c = shapeC(i), X_ = psv(M.O_X);
  if (b === 4) { const h = psv(M.O_HEAD); copy(o, HEADJ, K3); putTurn(o, WH, c.x - h.x, c.y - h.y, c.z - h.z); } else { const a = at(BAT, b); copy(o, onBone(b), K3); putTurn(o, turnJ(b), c.x - X_.x - a.x, c.y - X_.y - a.y, c.z - X_.z - a.z); } return o;
}
function hullJ(i: i32): usize { // ball i of the skin of trunk and hips (HULL): it moves with the shares of its bones (the thigh: its direction, front and knee axis)
  const o = BALLJ + <usize>i * B3, f = MADE + (<usize>i << 2); if (load<i32>(f)) return o; store<i32>(f, 1); clear(o, K3); const q = BHULL + <usize>(144 * i), nb = <i32>g(q, 6);
  for (let k = 0; k < nb; k++) { const z = q + <usize>(56 + 40 * k), b = <i32>g(z, 0); comb(t0, v3(AXES + <usize>(72 * b)), g(z, 1), g(z, 2), g(z, 3)); copy(X, onBone(b), K3); putTurn(X, turnJ(b), t0.x, t0.y, t0.z); addTo(o, X, g(z, 4), K3); }
  const n = <i32>g(q, 1); if (n >= 0) { const w = g(q, 2), P = FRONTJ + <usize>(3 * (n - 2)) * B3; addTo(o, rootJ(n), w, K3); addTo(o, P, w * g(q, 3), K3); addTo(o, P + B3, w * g(q, 4), K3); addTo(o, P + 2 * B3, w * g(q, 5), K3); } return o;
}
@inline function skinIsHull(i: i32): bool { return g(BSKIN, 2 * i) != 0; } @inline function skinI(i: i32): i32 { return <i32>g(BSKIN, 2 * i + 1); }
@inline function skinC(i: i32): V3 { return skinIsHull(i) ? psv(M.O_HULL + 3 * skinI(i)) : shapeC(skinI(i)); } @inline function skinR(i: i32): f64 { return skinIsHull(i) ? g(BHULL, 18 * skinI(i)) : shapeR(skinI(i)); } @inline function skinJ(i: i32): usize { return skinIsHull(i) ? hullJ(skinI(i)) : shapeJ(skinI(i)); }
@inline function nearWall(p: V3): V3 { W_.wallNormal(wall, floor, p.x, p.y, p.z); return at(W_.ON, 0); }
function wallAt(i: i32, p: V3, q: usize): void { if (!wants(i)) return; const o = row(i); clear(o, K1); along(o, q, nearWall(p), -1); }
// Parts of the body between two points (links of the skin, then upper arm and forearm of both hands, thigh and shin of both feet): place, slopes, radii for the wall (a, b) and for the holds (c, d)
let pA = NIL, pB = NIL, pJA: usize = 0, pJB: usize = 0, ra = 0.0, rb = 0.0, rc = 0.0, rd = 0.0;
function partOf(j: i32, withJ: bool): void {
  const NL = <i32>bd(M.NLINK), t = M.THICK, SK = cb(M.SKIN); if (j < NL) { const a = <i32>g(BLINK, 2 * j), b = <i32>g(BLINK, 2 * j + 1); pA = skinC(a); pB = skinC(b); if (withJ) { pJA = skinJ(a); pJB = skinJ(b); } ra = rc = skinR(a); rb = rd = skinR(b); return; }
  const k = j - NL, n = k >> 1, low = (k & 1) === 1; if (!low) { pA = psv(M.O_ROOT + 3 * n); pB = psv(M.O_MID + 3 * n); pJA = rootJ(n); pJB = midJ(n); } else { pA = psv(M.O_MID + 3 * n); pB = psv(M.O_END + 3 * n); pJA = midJ(n); pJB = endJ(n); }
  if (n < 2) { const elbow = Math.max(bd(t + 1) + SK, bd(t + 2)); if (!low) { ra = rc = bd(t); rb = elbow; rd = bd(t + 1); } else { ra = elbow; rb = 0; rc = bd(t + 2); rd = bd(t + 3); } }
  else if (!low) { const q = <i32>bd(M.KNEES + n - 2); if (q >= 0) { pA = skinC(q); if (withJ) pJA = skinJ(q); ra = skinR(q); } else ra = bd(t + 4); rc = ra; rb = bd(t + 5) + SK; rd = bd(t + 5); } else { ra = bd(t + 5) + SK; rb = bd(t + 7); rc = bd(t + 6); rd = bd(t + 7); }
}
function holdSlope(o: usize, h: V3): void { // slope of the depth of a hold at h in the part of partOf
  const u0 = pB.x - pA.x, u1 = pB.y - pA.y, u2 = pB.z - pA.z, uu = Math.max(1e-9, u0 * u0 + u1 * u1 + u2 * u2), q0 = h.x - pA.x, q1 = h.y - pA.y, q2 = h.z - pA.z, s0 = (q0 * u0 + q1 * u1 + q2 * u2) / uu, p = Math.max(0, Math.min(1, s0)), d0 = pA.x + u0 * p - h.x, d1 = pA.y + u1 * p - h.y, d2 = pA.z + u2 * p - h.z, l_ = hypot3(d0, d1, d2), l = l_ != 0 && l_ == l_ ? l_ : 1e-12, n0 = -d0 / l, n1 = -d1 / l, n2 = -d2 / l; clear(o, K1);
  if (p < 1) { const w = 1 - p; mix(o, pJA, w * n0, w * n1, w * n2); } if (p > 0) mix(o, pJB, p * n0, p * n1, p * n2);
  const dr = rd - rc; if (dr != 0 && dr == dr && s0 > 0 && s0 < 1 && uu > 1e-9) { const t = 2 * p; mix(o, pJA, (-u0 - q0 + t * u0) / uu * dr, (-u1 - q1 + t * u1) / uu * dr, (-u2 - q2 + t * u2) / uu * dr); mix(o, pJB, (q0 - t * u0) / uu * dr, (q1 - t * u1) / uu * dr, (q2 - t * u2) / uu * dr); }
}
// ---- the body against itself: cones with the slopes of their ends ----
const CONES = memory.data(96 * 40); let cones = 0; // [cone 8 numbers · slopes of the ends a, b · part of the way where it starts (its a lies between the two), where it ends]
@inline function cAt(i: i32): usize { return CONES + <usize>(96 * i); }
function limb(a: V3, b: V3, Ja: usize, Jb: usize, r: i32, t: f64): i32 { const q = cAt(cones); cone(q, a, b, cb(r), cb(r + 1), t); store<usize>(q, Ja, 64); store<usize>(q, Jb, 72); store<f64>(q, t, 80); store<f64>(q, 1, 88); return cones++; } // [cone, slopes of a and b, part where it starts, part where it ends]
let bestA = 0, bestB = 0, bestS = 0.0, bestT = 0.0, most = -Infinity;
@inline function tryPair(a: i32, b: i32): void { const d = deepest(cAt(a), cAt(b)); if (d > most) { most = d; bestA = a; bestB = b; bestS = deepS; bestT = deepT; } }
const nn = v3(memory.data(24));
@inline function startJ(q: usize, work: usize): usize { const t = load<f64>(q, 80), a = load<usize>(q, 64); if (!(t != 0)) return a; between(work, a, load<usize>(q, 72), t, K3); return work; }
@inline function stopJ(q: usize, work: usize): usize { const t = load<f64>(q, 88), b = load<usize>(q, 72); if (t == 1) return b; between(work, load<usize>(q, 64), b, t, K3); return work; }
function between2(o: usize, A_: usize, B_: usize, u: f64, t: f64, balls: bool, Ja: usize): void { // depthSlope
  const p = g(A_, 0) + (g(A_, 3) - g(A_, 0)) * u - g(B_, 0) - (g(B_, 3) - g(B_, 0)) * t, q = g(A_, 1) + (g(A_, 4) - g(A_, 1)) * u - g(B_, 1) - (g(B_, 4) - g(B_, 1)) * t, r = g(A_, 2) + (g(A_, 5) - g(A_, 2)) * u - g(B_, 2) - (g(B_, 5) - g(B_, 2)) * t, l_ = hypot3(p, q, r), l = l_ != 0 && l_ == l_ ? l_ : 1e-12; nn.set(-p / l, -q / l, -r / l); clear(o, K1);
  along(o, startJ(A_, X), nn, 1 - u); if (u != 0 && u == u) along(o, stopJ(A_, X), nn, u); along(o, balls ? Ja : startJ(B_, Y), nn, -(1 - t)); if (t != 0 && t == t) along(o, balls ? Ja : stopJ(B_, Y), nn, -t);
}
const BC = memory.data(64); let ballI = 0;
@inline function against(i: i32, a0: i32, a1: i32, b0: i32, b1: i32): void { if (!wants(I_OWN + i)) return; most = -Infinity; for (let a = a0; a < a1; a++) for (let b = b0; b < b1; b++) tryPair(a, b); between2(row(I_OWN + i), cAt(bestA), cAt(bestB), bestS, bestT, false, 0); }
function ballsOf(i: i32, a0: i32, a1: i32, kind: i32): void { // kind: 0 head, 1 torso, 2 torso without the hips
  if (!wants(I_OWN + i)) return; const NS = <i32>bd(M.NSHAPE); most = -Infinity; let any = false; for (let a = a0; a < a1; a++) for (let q = 0; q < NS; q++) { const b = shapeB(q); if (kind === 0 ? b !== 4 : b === 4 || (kind === 2 && b <= 0)) continue; any = true; const d = deepest(cAt(a), ball(BC, shapeC(q), shapeR(q))); if (d > most) { most = d; bestA = a; ballI = q; bestS = deepS; bestT = deepT; } }
  if (!any) return; ball(BC, shapeC(ballI), shapeR(ballI)); between2(row(I_OWN + i), cAt(bestA), BC, bestS, bestT, true, shapeJ(ballI));
}
function shoeLine(n: i32, i: i32, o: V3): void { const F = M.O_FOOT + 12 * (n - 2), so = psv(F + 6), up = psv(F + 9), t = psv(M.O_TIP + 3 * n), x = cb(M.DUO + 2 + 3 * i), z = cb(M.DUO + 3 + 3 * i); o.set(t.x + (so.x * x + up.x * z), t.y + (so.y * x + up.y * z), t.z + (so.z * x + up.z * z)); }
const SHOEJ = memory.data(8 * 24 * 3 * 6), sp3 = memory.data(24 * 6);
function withFoot(o: usize, n: i32, x: f64, y: f64, z: f64): void { for (let i = 0; i < 2; i++) { const w = v3(FW + <usize>(48 * (n - 2) + 24 * i)), k = i === 0 ? turnOf(n) : heelOf(n); colAdd(o, k, w.y * z - w.z * y, w.z * x - w.x * z, w.x * y - w.y * x); } } // + the turn of the foot about its ball
const best3 = v3(memory.data(24)), fup = v3(memory.data(24));
function limits(own: bool, plain: bool, holds: i32): void {
  bonesMade = 0; memory.fill(MADE, 0, 256);
  for (let n = 0; n < 4; n++) { const hand = n < 2, L = hand ? ARM_LIM : LEG_LIM, base = hand ? 12 * n : 24 + 13 * (n - 2); for (let k = 0; k < L; k++) if (load<i32>(HAS + (<usize>(32 * n + k) << 2))) copy(row(base + k), term(n, k), K1); if (!hand && wants(48 + n)) { const x = g(HEELV, n - 2), h = HEELJ + <usize>(n - 2) * K1, o = row(48 + n), f = x - cb(M.HEEL_MAX) >= flatHeel(n - 2) - cb(M.SOLE_LOW) - x; for (let j = 0; j < K; j++) s(o, j, (f ? g(h, j) : -g(h, j)) / 100); }
    if (!hand && wants(I_ROLL + n - 2)) { const h = ROLLJ + <usize>(n - 2) * K1, o = row(I_ROLL + n - 2), kf = ps(M.O_ANG + 9 * n + 3), kj = angJ(n, 3), more = kf < 90 ? sin(rollTurn(kf)) * cos(cb(M.TILT + 1) * D) / sin(mostRoll(kf) * D) * cb(M.KNEE + 5) / 90 : 0; for (let j = 0; j < K; j++) s(o, j, (g(h, j) - more * g(kj, j)) / 100); }
    if (!hand && wants(I_BACKWARD + n - 2)) { const h = PASTJ + <usize>(n - 2) * K1, o = row(I_BACKWARD + n - 2); for (let j = 0; j < K; j++) s(o, j, g(h, j) / 100); } }
  for (let k = 0; k < 5; k++) if (wants(I_BACK + k)) copy(row(I_BACK + k), back(k), K1); for (let k = 0; k < 4; k++) if (wants(I_NECK + k)) { const i = k < 2 ? 0 : k - 1, a = NAJ + <usize>i * K1, neg = k === 1 || (k > 1 && g(NAV, i) < 0), o = row(I_NECK + k); for (let j = 0; j < K; j++) s(o, j, (neg ? -g(a, j) : g(a, j)) / 100); }
  if (wants(I_LITHE)) { const o = row(I_LITHE), root = together(), f = cb(M.LITHE + 14) / 100; clear(o, K1); if (root > 1e-6) { for (let n = 0; n < 4; n++) if (ps(M.O_HASANG + n) != 0) for (let i = 0, many = n < 2 ? 6 : 7; i < many; i++) { const d = litheSlope(n, i, root); if (d != 0) addTo(o, angJ(n, i), f * d, K1); }
    for (let i = 0; i < 3; i++) { const d = litheSlope(4, i, root); if (d != 0) addTo(o, back(i ? i + 1 : 0), 100 * f * d, K1); } } }
  if (wants(I_EQ)) { const o = row(I_EQ); if (own) copy(o, <usize>KF.SL << 3, K1); else clear(o, K1); }
  if (wants(I_MISS)) { const o = row(I_MISS); clear(o, K1); if (ps(M.O_MISS) > 0) { if (hasGap) copy(o, GAPJ, K1); for (let n = 0; n < 4; n++) { sub(t0, psv(M.O_END + 3 * n), psv(M.O_ROOT + 3 * n)); const l = hyp(t0); if (l < Math.abs(bd(2 * n) - bd(2 * n + 1)) + 1e-6) { sum(X, endJ(n), rootJ(n), -1, K3); along(o, X, t0, -1 / l); } } if (plain) for (let j = 0; j < K; j++) s(o, j, 100 * g(o, j)); } }
  const NK = <i32>bd(M.NSKIN); for (let i = 0; i < NK; i++) if (wants(I_SKIN + i)) wallAt(I_SKIN + i, skinC(i), skinJ(i));
  for (let n = 2; n < 4; n++) { const i = n - 2; wallAt(I_KNEE + i, psv(M.O_MID + 3 * n), midJ(n)); wallAt(I_HIPJ + i, psv(M.O_ROOT + 3 * n), rootJ(n)); wallAt(I_ANKLE + i, psv(M.O_END + 3 * n), endJ(n));
    if (wants(I_SHOE + i)) { const F = M.O_FOOT + 12 * i, r = psv(F + 3), so = psv(F + 6), up = psv(F + 9), m = -side(n), b = psv(M.O_TIP + 3 * n), NP = <i32>bd(M.NPOINT); let d = Infinity; for (let k = 0; k < NP; k++) { const q = at(BPOINT, k), x = b.x + so.x * q.x + r.x * m * q.y + up.x * q.z, y = b.y + so.y * q.x + r.y * m * q.y + up.y * q.z, z = b.z + so.z * q.x + r.z * m * q.y + up.z * q.z, e = W_.wallDist(wall, floor, x, y, z, d); if (e < d) { d = e; best3.set(x, y, z); } }
      copy(X, tipJ(n), K3); withFoot(X, n, best3.x - b.x, best3.y - b.y, best3.z - b.z); const o = row(I_SHOE + i); clear(o, K1); along(o, X, nearWall(best3), -1); } }
  for (let n = 0; n < 2; n++) { wallAt(I_ELBOW + n, psv(M.O_MID + 3 * n), midJ(n)); wallAt(I_SHOULDER + n, psv(M.O_ROOT + 3 * n), rootJ(n)); wallAt(I_HAND + n, psv(M.O_TIP + 3 * n), tipJ(n)); const H = M.O_HANDAX + 18 * n, on = ps(H) != 0, loose = lm(n, M.L_LOOSE) != 0;
    if (on && !loose && turnsAt >= 0) { const f = lm(n, M.L_LEAN) / D / 100; if (wants(I_BELOW + n)) { const o = row(I_BELOW + n); clear(o, K1); s(o, turnsAt + n, -f); } if (wants(I_PAST + n)) { const o = row(I_PAST + n); clear(o, K1); s(o, turnsAt + n, f); } }
    if (loose && wants(I_FINGERS + n)) { const up = on ? psv(H + 9) : lmv(n, M.L_UP), out = on ? psv(H + 12) : lmv(n, M.L_OUT), sd = on ? psv(H + 6) : lmv(n, M.L_SIDE), w = psv(M.O_END + 3 * n), l = bd(2 * n + 1); let d = Infinity; for (let k = 0; k < 9; k++) { const u = cb(M.FIST + 4 * k), o = cb(M.FIST + 4 * k + 1), a = cb(M.FIST + 4 * k + 2), t = cb(M.FIST + 4 * k + 3) != 0 && n === 1 ? -a : a, x = w.x + l * (u * up.x - o * out.x + t * sd.x), y = w.y + l * (u * up.y - o * out.y + t * sd.y), z = w.z + l * (u * up.z - o * out.z + t * sd.z), e = W_.wallDist(wall, floor, x, y, z, Infinity); if (e < d) { d = e; best3.set(x, y, z); } }
      copy(X, endJ(n), K3); if (on && turnsAt >= 0) { edgeTurn(t0, up, out, ps(H + 1)); sub(t1, best3, w); cross(t2, t0, t1); colAdd(X, turnsAt + n, t2.x, t2.y, t2.z); } const o = row(I_FINGERS + n); clear(o, K1); along(o, X, nearWall(best3), -1); } }
  const NP = <i32>bd(M.NLINK) + 8, NR = cb(M.NEAR); for (let j = 0; j < NP; j++) { if (!wants(I_PART + j)) continue; const o = row(I_PART + j); clear(o, K1); if (g(WANT, I_PART + j) <= -NR) continue; partOf(j, true); const p = W_.wallDeepest(wall, floor, pA.x, pA.y, pA.z, pB.x, pB.y, pB.z, ra + NR, rb + NR); t0.set(pA.x + (pB.x - pA.x) * p, pA.y + (pB.y - pA.y) * p, pA.z + (pB.z - pA.z) * p); nn.copy(nearWall(t0)); if (p < 1) along(o, pJA, nn, p - 1); if (p > 0) along(o, pJB, nn, -p); }
  let last = -1; for (let i = 0; i < holds; i++) { const q = load<i32>(HOLDS + (<usize>i << 2)), j = q >> 12, h = q & 4095; partOf(j, true); holdSlope(row(1000 + i), v3(OB + <usize>(48 * h))); }
  // the body against itself (order and pairs: selfLimits in stancePose.js)
  cones = 0; const up4 = M.CORE + 4, fo = M.CORE + 6, th = M.CORE, sh = M.CORE + 2, ft = M.CORE + 8; // cones 0-3: arms (upper, lower) · 4-7: legs below the knee (shin, foot) · 8-11: arms for the torso · 12-19 thighs from 0.6, 0.5, 0.3 on
  for (let n = 0; n < 2; n++) { limb(psv(M.O_ROOT + 3 * n), psv(M.O_MID + 3 * n), rootJ(n), midJ(n), up4, 0.4); limb(psv(M.O_MID + 3 * n), psv(M.O_END + 3 * n), midJ(n), endJ(n), fo, 0); } for (let n = 2; n < 4; n++) { limb(psv(M.O_MID + 3 * n), psv(M.O_END + 3 * n), midJ(n), endJ(n), sh, 0); limb(psv(M.O_END + 3 * n), psv(M.O_TIP + 3 * n), endJ(n), tipJ(n), ft, 0); }
  for (let n = 0; n < 2; n++) { limb(psv(M.O_ROOT + 3 * n), psv(M.O_MID + 3 * n), rootJ(n), midJ(n), up4, 0.6); limb(psv(M.O_MID + 3 * n), psv(M.O_END + 3 * n), midJ(n), endJ(n), fo, 0.15); }
  for (let n = 2; n < 4; n++) { const a = psv(M.O_ROOT + 3 * n), b = psv(M.O_MID + 3 * n), p = rootJ(n), q = midJ(n); limb(a, b, p, q, th, 0.6); limb(a, b, p, q, th, 0.5); copy(cAt(cones), cAt(4 + 2 * (n - 2)), 96); cones++; limb(a, b, p, q, th, 0.3); copy(cAt(cones), cAt(4 + 2 * (n - 2)), 96); cones++; } // 12: 0.6, 13: 0.5, 14: shin, 15: 0.3, 16: shin · 17-21 the same for rf
  for (let n = 0; n < 2; n++) { ballsOf(2 * n, 2 * n, 2 * n + 2, 0); ballsOf(2 * n + 1, 8 + 2 * n, 10 + 2 * n, 1); } against(4, 0, 2, 2, 4);
  if (wants(I_OWN + 5)) { const c = cones; for (let n = 0; n < 2; n++) limb(psv(M.O_END + 3 * n), psv(M.O_TIP + 3 * n), endJ(n), tipJ(n), M.DUO, 0); against(5, c, c + 1, c + 1, c + 2); }
  for (let i = 0; i < 2; i++) { const c = 12 + 5 * i; ballsOf(6 + 3 * i, c, c + 1, 2); ballsOf(7 + 3 * i, 4 + 2 * i, 6 + 2 * i, 1); ballsOf(8 + 3 * i, c + 1, c + 3, 0); } if (wants(I_OWN + 12)) { const c = cones; for (let n = 2; n < 4; n++) { copy(cAt(cones), cAt(13 + 5 * (n - 2)), 96); cones++; const a = psv(M.O_ROOT + 3 * n), b = psv(M.O_MID + 3 * n), i = limb(a, b, rootJ(n), midJ(n), th, cb(M.THIGH_TOP)); coneTop(cAt(i), a, b, cb(th), cb(th + 1), cb(M.THIGH_TOP), cb(M.THIGH_TOP + 1), cb(M.THIGH_TOP + 2)); store<f64>(cAt(i), cb(M.THIGH_TOP + 1), 88); } against(12, c, c + 2, c + 2, c + 4); } against(13, 4, 6, 6, 8);
  if (wants(I_OWN + 14)) { const c = cones; for (let n = 2; n < 4; n++) { const k = 3 * (n - 2), t = psv(M.O_TIP + 3 * n); for (let i = 0; i < 3; i++) { const p = at(sp3, k + i), o = SHOEJ + <usize>(k + i) * B3; shoeLine(n, i, p); copy(o, tipJ(n), K3); withFoot(o, n, p.x - t.x, p.y - t.y, p.z - t.z); } for (let i = 0; i < 2; i++) { const q = cAt(cones); cone(q, at(sp3, k + i), at(sp3, k + i + 1), cb(M.DUO + 4 + 3 * i), cb(M.DUO + 7 + 3 * i), 0); store<usize>(q, SHOEJ + <usize>(k + i) * B3, 64); store<usize>(q, SHOEJ + <usize>(k + i + 1) * B3, 72); store<f64>(q, 0, 80); store<f64>(q, 1, 88); cones++; } } against(14, c, c + 2, c + 2, c + 4); }
  against(15, 4, 6, 20, 21); against(16, 6, 8, 15, 16); for (let a = 0; a < 2; a++) for (let f = 0; f < 2; f++) against(17 + 2 * a + f, 2 * a, 2 * a + 2, 15 + 5 * f, 17 + 5 * f);
}

export function slopesB(own: bool, limitsToo: bool, plain: bool, holds: i32): i32 {
  const N = <i32>pb(M.N_), SC = M.PB + (<usize>M.SCALE << 3); nu = 0; ownCosts(); count = 0; if (limitsToo) limits(own, plain, holds);
  const forced = <i32>g(<usize>(KF.OC + 3) << 3, 0), all = forced + nu; clear(GOUT, 192); let o = UOUT; // per typical step
  for (let i = 0; i < all; i++) { const u = i < forced ? (<usize>KF.OU << 3) + <usize>i * K1 : load<usize>(UP + (<usize>(i - forced) << 2)), q = i < forced ? g(<usize>KF.OQ << 3, i) : g(UQ, i - forced), q2 = 2 * q; s(QOUT, i, q); for (let j = 0; j < N; j++) { const x = g(u, j) * g(SC, j); store<f64>(o, x); o += 8; s(GOUT, j, g(GOUT, j) + q2 * x); } }
  for (let i = 0; i < count; i++) { const a = LROW + <usize>i * K1; for (let j = 0; j < N; j++) s(a, j, g(a, j) * g(SC, j)); } for (let n = 0; n < 4; n++) { const a = angJ(n, n < 2 ? 4 : 3), f = FLOUT + <usize>(n * N) * 8; for (let j = 0; j < N; j++) s(f, j, g(a, j) * g(SC, j)); } return all | (count << 16);
}
