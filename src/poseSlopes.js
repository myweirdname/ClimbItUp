// Exact slopes of one pose: how the cost (as a sum of squares), every limit and the place of the hip bone change with each of the 17 (or 20) numbers. Used by the searches (stanceSearch.js sqp,
// pathSQP.js slopesAt) instead of computing the pose 17 times more.
//
//   slopesOf(ctx, v, e, { steady }) → { U, nu, xy, L, g, fl, J } or null (a kind of pose this file does not know: the caller takes differences)
//     ctx  made once per problem (stanceCost.js makeProblem) · e = evaluate(v, …) of the same pose, with e.f = the contact forces
//     U    Float64Array nu × K: slopes of e.u (the same order) · xy 2 × K · L Map(limit → K) · g = slope of the cost · fl limb → K (bending of elbow / knee, degrees) · J = slopes of the joints
//     everything per TYPICAL STEP (scale), as the searches want it
//
// How: the pose P is there already (stancePose.js); nothing is searched again.
//   place      hip bone = nearest point in the discs of the limbs: the discs that hold it say how it moves
//   torso      every part turns about a known axis; the bend of the spine with the left Jacobian of the rotation vector
//   limbs      each limb is a function of 9 local numbers (vector root → end, swivel, turn of the torso, foot turn, heel): forward differentiation of exactly the formulas of stancePose.js / anatomy.js
//   foot       the point of the sole on the hold follows from "the shoe just clears the wall": implicit function theorem
//   head       the turn that loads the neck least: idem (the only second differences in here, on six numbers)
//   distances  wall, holds, body against itself: the largest depth moves with the two points where it is (envelope theorem)
//   forces     the same limits stay active: the optimality conditions of the force problem, differentiated: one small linear system, K right-hand sides
//   hand       on a cut-in hold it turns about the edge (stancePose.js HAND): one more number, the slope 8 of an arm
//   fist       of a hand in the air: the largest depth of its points, as the other distances · hooking foot: the bent toes are one more joint per foot, that depends on the forces alone
// Not known here (→ null): a limb without a hold or on its way to hanging free, two contacts that carry (stancePose.js balanceOnTwo), passive other than 'measured'.
import * as THREE from './three.js';
import { LIM } from './anatomy.js';
import { cross, dot, norm, sub, HEAD_UP, DE_LEVA, HAND_AT, FOOT_AT } from './body/mass.js';
import { HAND_AT as HAND_SLOT, rotate, SIDES, CORE, REACH_EPS, NECK_SHARE, EYES, shoeOf, nearestInDiscs, pointsOf, hullOf, DUO, shoeLine } from './stancePose.js';
import { genericShare, AT_NORM, AT_EXTREME } from './body/passive.js';
import { legSlopes, armSlopes, backSlopes, LEG_N, ARM_N, BACK_N, LEG_LIMITS, ARM_LIMITS, BACK_LIMITS, LEG_CURVE, LEG_WITHIN, LEG_COST, LEG_SHARE, LEG_TILT, ARM_CURVE, ARM_COST, ARM_SHARE, BACK_CURVE, BACK_WITHIN, BACK_COST } from './angleSlopes.js';

const D = Math.PI / 180, HANDS = ['lh', 'rh'], FEET = ['lf', 'rf'], LIMBS = [...HANDS, ...FEET], SWIVEL = { lh: 9, rh: 10, lf: 11, rf: 12 }, TURN = { lf: 13, rf: 14 }, HEEL = { lf: 15, rf: 16 };
const G = 9.81;

// ---- numbers with 9 slopes (forward differentiation). A number = 10 places: value, then the slopes; a vector = 3 of those ----
const NJ = 10, POOL = Array.from({ length: 240 }, () => new Float64Array(30)); let used = 0; const vec = () => POOL[used++], num = vec;
const fixed = (a) => { const o = vec(); o.fill(0); o[0] = a[0]; o[10] = a[1]; o[20] = a[2]; return o; };
const turning = (a, k = 5) => { const o = fixed(a), [x, y, z] = a; o[10 + k] = -z; o[20 + k] = y; o[k + 1] = z; o[20 + k + 1] = -x; o[k + 2] = -y; o[10 + k + 2] = x; return o; }; // turns with the torso (slopes 5, 6, 7: about the axes of the world)
const spun = (a, w1, w2) => { const o = fixed(a), p = cross(w1, a), q = cross(w2, a); for (let c = 0; c < 3; c++) { o[10 * c + 8] = p[c]; o[10 * c + 9] = q[c]; } return o; }; // turns with the foot (slopes 8, 9)
const vdot = (a, b) => { const o = num(); o[0] = a[0] * b[0] + a[10] * b[10] + a[20] * b[20]; for (let k = 1; k < NJ; k++) o[k] = a[k] * b[0] + a[0] * b[k] + a[10 + k] * b[10] + a[10] * b[10 + k] + a[20 + k] * b[20] + a[20] * b[20 + k]; return o; };
const vcross = (a, b) => { const o = vec(); for (let c = 0; c < 3; c++) { const p = 10 * ((c + 1) % 3), q = 10 * ((c + 2) % 3), r = 10 * c; o[r] = a[p] * b[q] - a[q] * b[p]; for (let k = 1; k < NJ; k++) o[r + k] = a[p + k] * b[q] + a[p] * b[q + k] - a[q + k] * b[p] - a[q] * b[p + k]; } return o; };
const vmul = (a, s) => { const o = vec(); for (let r = 0; r < 30; r += 10) { o[r] = a[r] * s[0]; for (let k = 1; k < NJ; k++) o[r + k] = a[r + k] * s[0] + a[r] * s[k]; } return o; };
const mix2 = (a, s, b, t) => { const o = vec(); for (let r = 0; r < 30; r += 10) { o[r] = a[r] * s[0] + b[r] * t[0]; for (let k = 1; k < NJ; k++) o[r + k] = a[r + k] * s[0] + a[r] * s[k] + b[r + k] * t[0] + b[r] * t[k]; } return o; };
const vadd = (a, b, s = 1) => { const o = vec(); for (let k = 0; k < 30; k++) o[k] = a[k] + s * b[k]; return o; };
const times = (a, s) => { const o = vec(); for (let k = 0; k < 30; k++) o[k] = a[k] * s; return o; };
const vnorm = (a) => { const o = vec(), l = Math.sqrt(a[0] * a[0] + a[10] * a[10] + a[20] * a[20]), i = l > 1e-12 ? 1 / l : 0; const x = o[0] = a[0] * i, y = o[10] = a[10] * i, z = o[20] = a[20] * i; for (let k = 1; k < NJ; k++) { const d = a[k] * x + a[10 + k] * y + a[20 + k] * z; o[k] = (a[k] - x * d) * i; o[10 + k] = (a[10 + k] - y * d) * i; o[20 + k] = (a[20 + k] - z * d) * i; } return o; };
const fn = (a, val, der) => { const o = num(); o[0] = val; for (let k = 1; k < NJ; k++) o[k] = der * a[k]; return o; }; // a function of one number
const nmul = (a, b) => { const o = num(); o[0] = a[0] * b[0]; for (let k = 1; k < NJ; k++) o[k] = a[k] * b[0] + a[0] * b[k]; return o; };
const atan2 = (y, x) => { const o = num(), r = 1 / Math.max(1e-300, x[0] * x[0] + y[0] * y[0]) / D; o[0] = Math.atan2(y[0], x[0]) / D; for (let k = 1; k < NJ; k++) o[k] = (x[0] * y[k] - y[0] * x[k]) * r; return o; };
const cl = (x) => Math.max(-1, Math.min(1, x)), root = (x) => Math.sqrt(Math.max(1e-14, 1 - x * x)), asin = (a) => fn(a, Math.asin(cl(a[0])) / D, 1 / root(a[0]) / D), acos = (a) => fn(a, Math.acos(cl(a[0])) / D, -1 / root(a[0]) / D);
const perp = (v, a) => vnorm(vadd(v, vmul(a, vdot(v, a)), -1)); // the part of v square to the unit vector a
const val = (a) => [a[0], a[10], a[20]];
// v along with the smallest turn that brings a onto b
const carry = (v, a, b) => { const k = vcross(a, b), c = vdot(a, b), o = mix2(v, c, k, fn(vdot(k, v), vdot(k, v)[0], 1)); const kv = vdot(k, v), f = num(), i = 1 / (1 + c[0]); f[0] = kv[0] * i; for (let q = 1; q < NJ; q++) f[q] = (kv[q] - f[0] * c[q]) * i; return vadd(vadd(vmul(v, c), vcross(k, v)), vmul(k, f)); };

// Two bones from the shoulder / hip over the vector w to wrist / ankle. → { mid (from the root), h: direction of the upper bone, a: of the lower one, bend, axis }
function bones(w0, [l1, l2], ref, phi) {
  const w = fixed(w0); w[1] = 1; w[12] = 1; w[23] = 1; const len2 = vdot(w, w), dist = fn(len2, Math.sqrt(len2[0]), 0.5 / Math.sqrt(len2[0])), lo = Math.abs(l1 - l2) + REACH_EPS, far = dist[0] >= l1 + l2 - 1e-9 || dist[0] <= lo, d = far ? fn(dist, Math.min(l1 + l2 - 1e-9, Math.max(lo, dist[0])), 0) : dist;
  const e = vnorm(w), c = fn(d, (l1 * l1 + d[0] * d[0] - l2 * l2) / (2 * l1 * d[0]), (d[0] * d[0] - l1 * l1 + l2 * l2) / (2 * l1 * d[0] * d[0])), s = fn(c, Math.sqrt(Math.max(0, 1 - c[0] * c[0])), -c[0] / Math.sqrt(Math.max(1e-14, 1 - c[0] * c[0])));
  const side = perp(fixed(ref), e), p = num(), q = num(); p.fill(0); q.fill(0); p[0] = Math.cos(phi); p[4] = -Math.sin(phi); q[0] = Math.sin(phi); q[4] = Math.cos(phi); const out = mix2(side, p, vcross(e, side), q); // (slope 4: the swivel)
  const h = mix2(e, c, out, s), mid = times(h, l1), a = vnorm(vadd(w, mid, -1)); return { mid, h, a, bend: vadd(vmul(e, s), vmul(out, c), -1), axis: vcross(out, e) };
}
function isbRot(n, r, u, f, d, at) { // stancePose.js isbRot
  const ref = vnorm(vadd(vmul(u, vdot(d, f)), vmul(f, vdot(d, u)), -1)), r90 = vcross(d, ref), M = -SIDES[n] * (r90[0] * r[0] + r90[10] * r[10] + r90[20] * r[20]); return atan2(times(vdot(at, r90), M < 0 ? -1 : 1), vdot(at, ref));
}
// Axes of the swing of thigh or upper arm (flatStatics.js swingAxes): h = direction of the bone
function swingAxes(r, u, f, h, side) {
  const down = times(u, -1), f0 = vnorm(vcross(down, f)), a0 = vnorm(times(vcross(down, r), side)), ir = Math.sign(-side * dot(cross(val(f), val(r)), val(down))) || 1, k = vdot(down, h), one = fn(k, 1 / Math.max(1e-6, 1 + k[0]), -1 / Math.max(1e-6, 1 + k[0]) ** 2), dh = vadd(down, h), go = (a) => vnorm(vadd(a, vmul(dh, nmul(vdot(a, h), one)), -1));
  return [go(f0), go(a0), times(h, ir)];
}
const hinge = (a, b, other) => { const c = vcross(a, b), l = (q) => Math.sqrt(q[0] * q[0] + q[10] * q[10] + q[20] * q[20]); return l(c) > 0.05 * l(a) * l(b) ? vnorm(c) : other; };

const UP = 20 * D, edgeTurn = (c) => cross(c.out, c.up).map((x) => x * c.lean); // (how the hand turns with its number: about the edge)
// → { mid, ang: [numbers in the order of angleSlopes.js], dirs: axes of the force problem, own (shoulder), heel, c }
function armOf(S, P, n) {
  const { body, frame: F } = S, C = P.chest, r = turning(C.r), u = turning(C.u), f = turning(C.f), b = bones(sub(P.wr[n], P.sh[n]), body.arm[n], [-F.v[0], -F.v[1], -F.v[2]], P.v[SWIVEL[n]] * SIDES[n]), { h, a, bend: ab } = b, q = body.rest[n], z = body.zero[n], loose = S.limbs[n].loose;
  const hb = turning(norm([0, 1, 2].map((i) => C.r[i] * q[0] + C.u[i] * q[1] + C.f[i] * q[2]))), behind = asin(times(vdot(h, f), -1)), elev = acos(times(vdot(h, u), -1)), crossing = asin(times(vdot(h, r), -SIDES[n])), rot = atan2(vdot(ab, carry(u, hb, h)), vdot(ab, carry(f, hb, h))), eflex = acos(vdot(h, a)); rot[0] -= z.rot;
  const none = num(); none.fill(0); let pro = none, wflex = none, wdev = none;
  if (!loose) {
    const H = P.handAx?.[n], c = H || S.limbs[n], fg = norm([0, 1, -0.25]), along = [0, 1, 2].map((i) => c.up[i] * fg[1] + c.out[i] * fg[2]), fingers = H ? spun(along, edgeTurn(H), [0, 0, 0]) : fixed(along), thumb = fixed(c.side.map((x) => -SIDES[n] * x)), w = eflex[0] * D, cs = fn(eflex, Math.cos(w), -Math.sin(w) * D), sn = fn(eflex, -Math.sin(w), -Math.cos(w) * D);
    const ref = perp(mix2(ab, cs, h, sn), a), palm = times(vcross(a, ref), -SIDES[n]), t0 = perp(thumb, fingers), th = vnorm(vadd(vmul(t0, vdot(fingers, a)), vmul(fingers, vdot(t0, a)), -1)); pro = atan2(vdot(th, palm), vdot(th, ref)); const p = pro[0] * D, cp = fn(pro, Math.cos(p), -Math.sin(p) * D), sp = fn(pro, Math.sin(p), Math.cos(p) * D), nsp = times(sp, -1);
    const tr = mix2(ref, cp, palm, sp), pr = mix2(palm, cp, ref, nsp), fa = vdot(fingers, a); wflex = atan2(vdot(fingers, pr), fa); wdev = atan2(vdot(fingers, tr), fa); pro[0] -= z.pro; wflex[0] -= z.wflex; wdev[0] -= z.wdev;
  }
  const top = vdot(h, u), x = Math.min(1, Math.acos(cl(top[0])) / UP), own = fn(top, x * x * (3 - 2 * x), x < 1 ? 6 * x * (1 - x) * (-1 / root(top[0]) / UP) : 0);
  return { ...b, ang: [behind, elev, crossing, rot, eflex, pro, wflex, wdev, vdot(h, hb)], dirs: [...swingAxes(r, u, f, h, n === 'rh' ? 1 : -1), hinge(h, a, b.axis)], own };
}
function legOf(S, P, n, foot) {
  const { body, frame: F } = S, C = P.pelvis, r = turning(C.r), u = turning(C.u), f = turning(C.f), b = bones(sub(P.an[n], P.hip[n]), body.leg[n], F.n, -P.v[SWIVEL[n]] * SIDES[n]), { h: d, a: sd } = b, at = times(b.bend, -1), z = body.zero[n], A = P.footAx[n], t = spun(A.t, foot.w1, foot.w2), fr = spun(A.r, foot.w1, foot.w2);
  let flex = atan2(vdot(d, f), times(vdot(d, u), -1)), abd = asin(times(vdot(d, r), SIDES[n])), rot = isbRot(n, r, u, f, d, at); const kflex = acos(vdot(d, sd)), k = kflex[0] * D, ck = fn(kflex, Math.cos(k), -Math.sin(k) * D), sk = fn(kflex, Math.sin(k), Math.cos(k) * D);
  const other = Math.abs(P.ang[n].abd - abd[0]) > 1e-6 ? -1 : 1; if (other < 0) abd = times(abd, -1); for (const [q, x] of [[flex, P.ang[n].flex], [abd, P.ang[n].abd], [rot, P.ang[n].rot]]) q[0] = x; // (the other way to name the same thigh: 180° further, abduction the other way round)
  const ref = perp(mix2(at, ck, d, sk), sd), med = times(vcross(sd, ref), -SIDES[n]), x = vdot(t, ref), y = vdot(t, med), yaw = atan2(y, x), h2 = nmul(x, x), y2 = nmul(y, y), hyp = num(); hyp[0] = Math.sqrt(h2[0] + y2[0]); for (let q = 1; q < NJ; q++) hyp[q] = (h2[q] + y2[q]) / 2 / Math.max(1e-12, hyp[0]);
  const dorsi = atan2(hyp, vdot(t, sd)), inv = asin(vdot(fr, sd)); yaw[0] -= z.krot + z.fyaw; dorsi[0] -= z.dorsi; const tilt = times(inv, SIDES[n]);
  const kax = hinge(d, sd, b.axis), c = S.limbs[n], U = fixed(c.up), back = times(t, -1), heel = atan2(vdot(back, U), vdot(back, vcross(fr, U)));
  return { ...b, ang: [flex, abd, rot, kflex, yaw, dorsi, tilt], dirs: [...swingAxes(r, u, f, d, n === 'rf' ? 1 : -1), kax, hinge(t, sd, kax)], front: at, heel };
}

// ---- the foot on its hold ----
const VP = new THREE.Vector3(), VN = new THREE.Vector3(), VA = new THREE.Vector3(), VB = new THREE.Vector3();
function onSole(front, a, b, need) { // standsOn of stancePose.js, the function `at`: the point of the sole nearest to the ball that lies `need` towards the wall
  const g2 = a * a + b * b; let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < front.length; i++) { const [px, py] = front[i], [qx, qy] = front[(i + 1) % front.length], p = px * a + py * b, q = qx * a + qy * b; if ((p >= need) === (q >= need)) continue; const w = (need - p) / (q - p), s = (px + (qx - px) * w) * -b + (py + (qy - py) * w) * a; lo = Math.min(lo, s); hi = Math.max(hi, s); }
  const s = Math.max(lo, Math.min(hi, 0)); return [(need * a - s * b) / g2, (need * b + s * a) / g2];
}
// Axes w1, w2 about which the foot turns with its two numbers, and the slopes (3 × 5: turn, heel, place of the hold x, y, z) of the ball of the foot relative to nothing: the ball itself, and of the ankle
export function footSlopes(S, n, c, psi, A, on, toe) {
  const sg = SIDES[n], s = psi * sg, cs = Math.cos(s), sn = Math.sin(s), h = c.side.map((x, i) => x * sn - c.out[i] * cs), r = A.r, up = cross(h, r), w1 = up.map((x) => x * sg), k = Math.sign(dot(up, c.up)) || 1, w2 = r.map((x) => x * k), W = [w1, w2], m = -sg, [x, y] = on, toeJ = new Float64Array(15), anJ = new Float64Array(15), body = S.body;
  let dx = null, dy = null; const shoe = shoeOf(body.key);
  if (c.room !== undefined && shoe && (x || y)) {
    const { front } = shoe, points = pointsOf(body.key), a = -dot(A.sole, c.out), b = -dot(A.r, c.out) * m, need = x * a + y * b, corner = front.some((q) => q[0] === x && q[1] === y);
    if (!corner) {
      let d = Infinity, arm = null; for (const [px, py, pz] of points) { const q = [0, 1, 2].map((i) => toe[i] + A.sole[i] * px + A.r[i] * m * py + A.up[i] * pz), e = S.wall.dist(VP.set(q[0], q[1], q[2]), d); if (e < d) { d = e; arm = q; } } // the point of the shoe that touches first
      S.wall.normal(VP.set(arm[0], arm[1], arm[2]), VN); const nu = [VN.x, VN.y, VN.z], e = 1e-6, pt = (a1, b1, n1) => onSole(front, a1, b1, n1), diff = (p, q) => [(p[0] - q[0]) / (2 * e), (p[1] - q[1]) / (2 * e)], dn = diff(pt(a, b, need + e), pt(a, b, need - e)), da = diff(pt(a + e, b, need), pt(a - e, b, need)), db = diff(pt(a, b + e, need), pt(a, b - e, need));
      const slide = ([p, q]) => -(dot(nu, A.sole) * p + dot(nu, A.r) * m * q), into = slide(dn), rel = sub(arm, c.p); dx = new Float64Array(5); dy = new Float64Array(5);
      for (let j = 0; j < 5; j++) { let fixedPart, a1 = 0, b1 = 0; if (j < 2) { a1 = -dot(cross(W[j], A.sole), c.out); b1 = -dot(cross(W[j], A.r), c.out) * m; fixedPart = dot(nu, cross(W[j], rel)); } else fixedPart = nu[j - 2]; const via = [da[0] * a1 + db[0] * b1, da[1] * a1 + db[1] * b1], t = Math.abs(into) > 1e-9 ? -(fixedPart + slide(via)) / into : 0; dx[j] = via[0] + dn[0] * t; dy[j] = via[1] + dn[1] * t; }
    }
  }
  const back = [0, 1, 2].map((i) => -A.sole[i] * x - A.r[i] * m * y), heel = [0, 1, 2].map((i) => back[i] - A.t[i] * body.foot);
  for (let j = 0; j < 5; j++) { const p = j < 2 ? cross(W[j], back) : [0, 0, 0], q = j < 2 ? cross(W[j], heel) : [0, 0, 0]; if (j > 1) p[j - 2] = q[j - 2] = 1; for (let i = 0; i < 3; i++) { const move = dx ? -A.sole[i] * dx[j] - A.r[i] * m * dy[j] : 0; toeJ[5 * i + j] = p[i] + move; anJ[5 * i + j] = q[i] + move; } }
  return { w1, w2, toe: toeJ, an: anJ };
}

// ---- the head: turn (p, q) about the right and the up axis of the chest, and how it follows the weight g and the aim (both in the axes of the chest) → { p, q, J: 2 × 6 } ----
const NK = { female: [21, 15, 16, 6], male: [52, 30, 36, 15] }, NL = LIM.neck, ENDS = [NL.flex, NL.ext, NL.lat, NL.rot].map(([a, z]) => [2 * Math.log(AT_EXTREME / AT_NORM) / Math.max(1, z - a), a]), both = (x, P, M) => Math.exp(P[0] * (x - P[1])) + Math.exp(M[0] * (-x - M[1]));
function neckLoad(p, q, g0, g1, g2, h0, h1, h2, [sExt, sFlex, sLat, sRot]) { // `load` of aimOf in stancePose.js
  const a = Math.sqrt(p * p + q * q), x = a > 1e-12 ? p / a : 0, y = a > 1e-12 ? q / a : 1, c = Math.cos(a), s = Math.sin(a), u0 = x * y * (1 - c), u1 = c + y * y * (1 - c), u2 = x * s, cn = Math.cos(NECK_SHARE * a), sn = Math.sin(NECK_SHARE * a), d = (x * h0 + y * h1) * (1 - cn);
  const m0 = h0 * cn + y * h2 * sn + x * d + u0 * HEAD_UP, m1 = h1 * cn - x * h2 * sn + y * d + u1 * HEAD_UP, m2 = h2 * cn + (x * h1 - y * h0) * sn + u2 * HEAD_UP, nr = m1 * g2 - m2 * g1, nu = m2 * g0 - m0 * g2, nf = m1 * g0 - m0 * g1, f0 = -y * s, f1 = x * s, w = (u0 * -c - u2 * f0) / (1 + u1), r0 = f0 * u1 - u0 * f1 - u2 * w, r2 = -c * u1 - u2 * f1 + u0 * w;
  return (nr / (nr < 0 ? sFlex : sExt)) ** 2 + (nf / sLat) ** 2 + (nu / sRot) ** 2 + AT_NORM * AT_NORM * (both(Math.atan2(-u2, u1) / D, ENDS[0], ENDS[1]) + both(Math.asin(cl(u0)) / D, ENDS[2], ENDS[2]) + both(Math.atan2(r0, -r2) / D, ENDS[3], ENDS[3]));
}
function headSlopes(C, h, M, sex, to, find, nth) {
  const K = NK[sex === 'male' ? 'male' : 'female'], ax = [C.r, C.u, C.f.map((x) => -x)], g = ax.map((k) => M * k[1]), H = ax.map((k) => dot(h, k)), J = new Float64Array(12), e = 1e-3, load = (p, q, g) => neckLoad(p, q, g[0], g[1], g[2], H[0], H[1], H[2], K); const got = find(to, nth), over = got[2], [p, q] = [got[0] * over, got[1] * over], kq = 1 / D / NL.rot[0], kp = 1 / D / (p > 0 ? NL.ext[0] : NL.flex[0]);
  const done = () => { if (over > 1) for (let i = 0; i < 6; i++) { const a = J[i], b = J[6 + i], d = (kp * kp * p * a + kq * kq * q * b) / (over * over); J[i] = (a - p * d) / over; J[6 + i] = (b - q * d) / over; } return { p: got[0], q: got[1], J }; }; // (cut off at the norm range: back along the ray)
  const fr = find(null, nth), free = [fr[0] * fr[2], fr[1] * fr[2]], aim = to && ax.map((k) => dot(to, k)), a0 = Math.hypot(...free), s0 = a0 > 1e-12 ? Math.sin(a0) / a0 : 0, f0 = [-free[1] * s0, free[0] * s0, -Math.cos(a0)];
  const edge = to && Math.atan2(Math.hypot(...cross(f0, aim)), dot(f0, aim)) > EYES * D && Math.hypot(p - free[0], q - free[1]) > 1e-12;
  if (!edge) {
    const s = load(p, q, g), a1 = load(p + e, q, g), a2 = load(p - e, q, g), b1 = load(p, q + e, g), b2 = load(p, q - e, g), c1 = load(p + e, q + e, g), c2 = load(p - e, q - e, g), A = (a1 + a2 - 2 * s) / (e * e), B = (c1 + c2 - a1 - a2 - b1 - b2 + 2 * s) / (2 * e * e), E = (b1 + b2 - 2 * s) / (e * e), det = A * E - B * B; if (!(det > 1e-12)) return done();
    for (let i = 0; i < 3; i++) { const d = 1e-3 * M, u = g.slice(), w = g.slice(); u[i] += d; w[i] -= d; const gp = (load(p + e, q, u) - load(p - e, q, u) - load(p + e, q, w) + load(p - e, q, w)) / (4 * e * d), gq = (load(p, q + e, u) - load(p, q - e, u) - load(p, q + e, w) + load(p, q - e, w)) / (4 * e * d); J[i] = -(E * gp - B * gq) / det * M; J[6 + i] = -(A * gq - B * gp) / det * M; }
    return done();
  }
  const cE = Math.cos(EYES * D), sE = Math.sin(EYES * D), a = Math.hypot(p, q), sn = a > 1e-12 ? Math.sin(a) / a : 0, f = [-q * sn, p * sn, -Math.cos(a)], x0 = norm(sub(f, aim.map((k) => k * dot(f, aim)))); // place o on the edge of the circle round the aim; here o = 0
  const turn = (o, aim) => { const w = norm(aim), x = norm(sub(x0, w.map((k) => k * dot(x0, w)))), z = cross(w, x), co = Math.cos(o) * sE, so = Math.sin(o) * sE, k = [0, 1, 2].map((i) => w[i] * cE + x[i] * co + z[i] * so), l = Math.hypot(k[0], k[1]), b = Math.atan2(l, -k[2]) / Math.max(1e-12, l); return [k[1] * b, -k[0] * b]; };
  const at = (o, aim, g) => { const [i, j] = turn(o, aim); return load(i, j, g); }, s = at(0, aim, g), curve = (at(e, aim, g) + at(-e, aim, g) - 2 * s) / (e * e), t1 = turn(e, aim), t2 = turn(-e, aim), to_ = [(t1[0] - t2[0]) / (2 * e), (t1[1] - t2[1]) / (2 * e)];
  if (!(curve > 1e-9)) return done();
  for (let i = 0; i < 6; i++) {
    const d = i < 3 ? 1e-3 * M : 1e-3, u = [...g, ...aim], w = [...g, ...aim]; u[i] += d; w[i] -= d; const G1 = u.slice(0, 3), A1 = u.slice(3), G2 = w.slice(0, 3), A2 = w.slice(3), mixed = (at(e, A1, G1) - at(-e, A1, G1) - at(e, A2, G2) + at(-e, A2, G2)) / (4 * e * d), o = -mixed / curve; let dp = to_[0] * o, dq = to_[1] * o;
    if (i > 2) { const y = turn(0, A1), z = turn(0, A2); dp += (y[0] - z[0]) / (2 * d); dq += (y[1] - z[1]) / (2 * d); } J[i] = dp * (i < 3 ? M : 1); J[6 + i] = dq * (i < 3 ? M : 1);
  }
  return done();
}
// left Jacobian of a rotation vector w: how the axis of the extra turn follows a change dw
function leftJ(w, dw) { const a = Math.hypot(...w); if (a < 1e-7) { const c = cross(w, dw); return dw.map((x, i) => x + c[i] / 2); } const k = w.map((x) => x / a), s = Math.sin(a) / a, c = (1 - Math.cos(a)) / a, d = dot(k, dw) * (1 - s), z = cross(k, dw); return dw.map((x, i) => x * s + k[i] * d + z[i] * c); }

// ---- places in 3 × K lists ----
let K = 17;
const J3 = () => new Float64Array(3 * K), addJ = (o, a, s = 1) => { for (let i = 0; i < o.length; i++) o[i] += s * a[i]; return o; }, sum = (a, b, s = 1) => { const o = new Float64Array(3 * K); for (let i = 0; i < o.length; i++) o[i] = a[i] + s * b[i]; return o; };
const putTurn = (o, w, r) => { for (let j = 0; j < K; j++) { const x = w[j], y = w[K + j], z = w[2 * K + j]; if (x || y || z) { o[j] += y * r[2] - z * r[1]; o[K + j] += z * r[0] - x * r[2]; o[2 * K + j] += x * r[1] - y * r[0]; } } return o; }; // + (turn w) × r
const along = (o, J, n, s = 1) => { const a = s * n[0], b = s * n[1], c = s * n[2]; for (let j = 0; j < K; j++) o[j] += a * J[j] + b * J[K + j] + c * J[2 * K + j]; return o; };
const between = (A, B, t) => { const o = new Float64Array(3 * K); for (let i = 0; i < o.length; i++) o[i] = A[i] + (B[i] - A[i]) * t; return o; };

// Where two cones are deepest in each other (stancePose.js depthOf): → [s, t] along both, 0..1 from the first end
function pointAt(x, y, z, B, v, l, k) { if (l < 1e-6) return 0; const dx = x - B[0], dy = y - B[1], dz = z - B[2], a = dx * v[0] + dy * v[1] + dz * v[2], h2 = Math.max(0, dx * dx + dy * dy + dz * dz - a * a); return Math.max(0, Math.min(l, a + k * Math.sqrt(h2 / (1 - k * k)))) / l; }
const depthAt = (A, B, s, t) => { const x = A[0] + (A[3] - A[0]) * s - B[0] - (B[3] - B[0]) * t, y = A[1] + (A[4] - A[1]) * s - B[1] - (B[4] - B[1]) * t, z = A[2] + (A[5] - A[2]) * s - B[2] - (B[5] - B[2]) * t; return A[6] + (A[7] - A[6]) * s + B[6] + (B[7] - B[6]) * t - Math.sqrt(x * x + y * y + z * z); };
const DEEP = [0, 0, 0]; // depth, s, t of the last question
function deepest(A, B) {
  const u = [A[3] - A[0], A[4] - A[1], A[5] - A[2]], v = [B[3] - B[0], B[4] - B[1], B[5] - B[2]], la = Math.sqrt(dot(u, u)), lb = Math.sqrt(dot(v, v)); if (la > 1e-6) for (let i = 0; i < 3; i++) u[i] /= la; if (lb > 1e-6) for (let i = 0; i < 3; i++) v[i] /= lb; const ka = la > 1e-6 ? (A[7] - A[6]) / la : 0, kb = lb > 1e-6 ? (B[7] - B[6]) / lb : 0;
  let best = -Infinity; const offer = (s, t) => { const d = depthAt(A, B, s, t); if (d > best) { best = d; DEEP[0] = d; DEEP[1] = s; DEEP[2] = t; } };
  if (la > 1e-6 && lb > 1e-6) { const c = dot(u, v), den = 1 - c * c; if (den > 1e-9) { const r = [A[0] - B[0], A[1] - B[1], A[2] - B[2]], g2 = 1 - (ka * ka + kb * kb + 2 * ka * kb * c) / den; if (g2 > 0) { const w = Math.abs(dot(r, cross(u, v))) / Math.sqrt(den), d = w / Math.sqrt(g2), p = d * ka - dot(r, u), q = -d * kb - dot(r, v), s = (p - c * q) / den, t = (c * p - q) / den; if (s >= 0 && s <= la && t >= 0 && t <= lb) { offer(s / la, t / lb); return best; } } } }
  offer(0, pointAt(A[0], A[1], A[2], B, v, lb, kb)); if (la > 1e-6) offer(1, pointAt(A[3], A[4], A[5], B, v, lb, kb)); if (lb > 1e-6) offer(pointAt(B[3], B[4], B[5], A, u, la, ka), 1); offer(pointAt(B[0], B[1], B[2], A, u, la, ka), 0); return best;
}
// cone from part s0 of the way: { c: numbers, a, b: slopes of its ends }
const cone = (a, b, Ja, Jb, r, s = 0) => ({ c: [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s, b[0], b[1], b[2], r[0] + (r[1] - r[0]) * s, r[1]], a: s ? between(Ja, Jb, s) : Ja, b: Jb });
export function depthSlope(A, B, s, t, out = new Float64Array(K)) { // slope of the depth of two such cones at the places s, t
  const p = [0, 1, 2].map((i) => A.c[i] + (A.c[i + 3] - A.c[i]) * s - B.c[i] - (B.c[i + 3] - B.c[i]) * t), l = Math.hypot(...p) || 1e-12, n = p.map((x) => -x / l); along(out, A.a, n, 1 - s); if (s) along(out, A.b, n, s); if (B.a) along(out, B.a, n, -(1 - t)); if (B.b && t) along(out, B.b, n, -t); return out;
}

// ---- small linear systems: LU with pivoting, many right-hand sides (rows of M: size n + r) ----
function eliminate(M, n, w) {
  for (let c = 0; c < n; c++) { let p = c; for (let k = c + 1; k < n; k++) if (Math.abs(M[k * w + c]) > Math.abs(M[p * w + c])) p = k; if (Math.abs(M[p * w + c]) < 1e-13) return false; if (p !== c) for (let j = c; j < w; j++) { const x = M[c * w + j]; M[c * w + j] = M[p * w + j]; M[p * w + j] = x; }
    const d = 1 / M[c * w + c]; for (let k = c + 1; k < n; k++) { const f = M[k * w + c] * d; if (f) for (let j = c; j < w; j++) M[k * w + j] -= f * M[c * w + j]; } }
  for (let k = n - 1; k >= 0; k--) { const d = 1 / M[k * w + k]; for (let j = n; j < w; j++) { let s = M[k * w + j]; for (let i = k + 1; i < n; i++) s -= M[k * w + i] * M[i * w + j]; M[k * w + j] = s * d; } } return true;
}

// ---- everything ----
const LA = { lh: new Float64Array(ARM_N * 9), rh: new Float64Array(ARM_N * 9), lf: new Float64Array(LEG_N * 7), rf: new Float64Array(LEG_N * 7) }, LV = Object.fromEntries(LIMBS.map((n) => [n, new Float64Array(40)])), BJ = new Float64Array(BACK_N * 3), BV = new Float64Array(BACK_N);
export { deepest, cone, DEEP, along as addAlong };
export const known = (S) => !S.carry && S.body.torso.seg && S.body.torso.neck && LIMBS.every((n) => S.limbs[n] && S.limbs[n].free === undefined);
export function slopesOf(ctx, v, e, { steady = false, plain = !steady, least = -Infinity, limitsToo = true } = {}) { // plain: 'miss' as limitsOf gives it (× 100)
  const { S, body, strength, shape, scale, tilt, twistEnd, names, geometry } = ctx, { P } = e, F = S.frame, B = S.body, T = B.torso, kin = {}; K = v.length; used = 0;
  const unit = (j) => { const o = new Float64Array(K); if (j < K) o[j] = 1; return o; };
  // torso: turns of pelvis (Wp), chest (Wc) and the bones between
  const f1 = rotate([-F.n[0], -F.n[1], -F.n[2]], F.v, v[3]), Wp = J3(), col = (o, j, w) => { o[j] = w[0]; o[K + j] = w[1]; o[2 * K + j] = w[2]; }; col(Wp, 3, F.v); col(Wp, 4, f1); col(Wp, 5, P.pelvis.r);
  const { r, u, f } = P.pelvis, bend = [0, 1, 2].map((i) => -r[i] * v[6] + f[i] * v[7] + u[i] * v[8]), dirs = [r.map((x) => -x), f, u], bones_ = 1 / 3, axesAt = [P.pelvis], turnAt = [Wp]; if (T.seg.length !== 3) return null;
  const ba = Math.hypot(...bend), bk = ba > 1e-9 ? bend.map((x) => x / ba) : null;
  for (let i = 1; i <= 3; i++) { const s = i * bones_, W = Wp.slice(); for (let j = 0; j < 3; j++) { const w = leftJ(bend.map((x) => x * s), dirs[j].map((x) => x * s)); col(W, 6 + j, w); } turnAt.push(W); axesAt.push(i === 3 ? P.chest : bk ? { r: rotate(r, bk, ba * s), u: rotate(u, bk, ba * s), f: rotate(f, bk, ba * s) } : P.pelvis); }
  const Wc = turnAt[3], comb = (A, o) => [0, 1, 2].map((i) => A.r[i] * o[0] + A.u[i] * o[1] + A.f[i] * o[2]), at = [[0, 0, 0]], boneJ = [J3()]; T.seg.forEach((s, i) => { const d = comb(axesAt[i], s); at.push([0, 1, 2].map((k) => at[i][k] + d[k])); boneJ.push(putTurn(boneJ[i].slice(), turnAt[i], d)); });
  const chestJ = boneJ[3], onChest = (p) => putTurn(chestJ.slice(), Wc, sub(p, P.chestPt)), rel = {}; for (const n of HANDS) rel[n] = onChest(P.sh[n]); for (const n of FEET) rel[n] = putTurn(J3(), Wp, sub(P.hip[n], P.X));
  // ends of the limbs
  const turnsAt = ctx.leanAt, end = {}, tip = {}, foot = {}; for (const n of LIMBS) {
    const c = S.limbs[n], N = J3(); if (c.nudge) { const [k, i] = c.nudge; col(N, i, c.side.map((x) => k * x)); col(N, i + 1, c.up.map((x) => k * x)); col(N, i + 2, c.out.map((x) => k * x)); }
    if (n[1] === 'h') { const H = P.handAx?.[n]; tip[n] = N; end[n] = N; if (H && turnsAt >= 0) { end[n] = N.slice(); col(end[n], turnsAt + HAND_SLOT[n], cross(edgeTurn(H), sub(H.wrist, H.p))); } continue; }
    const now = c.nudge ? { ...c, p: [0, 1, 2].map((i) => c.p[i] + c.nudge[0] * (c.side[i] * v[17] + c.up[i] * v[18] + c.out[i] * v[19])) } : c, lag = c.loose ? P.lag || 0 : 0; let toe = P.toe[n]; if (lag > 0) { const w = sub(P.an[n], P.hip[n]), l = Math.hypot(...w); toe = toe.map((x, i) => x + w[i] / l * lag); }
    const q = foot[n] = footSlopes(S, n, now, v[TURN[n]], P.footAx[n], P.on[n], toe), full = (J) => { const o = J3(); for (let i = 0; i < 3; i++) { o[i * K + TURN[n]] = J[5 * i]; o[i * K + HEEL[n]] = J[5 * i + 1]; for (let k = 0; k < 3; k++) { const s = J[5 * i + 2 + k]; if (s) for (let j = 0; j < K; j++) o[i * K + j] += s * N[k * K + j]; } } return o; }; tip[n] = full(q.toe); end[n] = full(q.an);
  }
  // place of the hip bone
  const xy = new Float64Array(2 * K); xy[0] = 1; xy[K + 1] = 1; let gapJ = null;
  if (P.shift > 0 || P.miss > 0) {
    const discs = [], dJ = []; for (const n of LIMBS) { const c = S.limbs[n]; if (c.loose) continue; const root = n[1] === 'h' ? P.sh[n] : P.hip[n], E = n[1] === 'h' ? P.wr[n] : P.an[n], [l1, l2] = n[1] === 'h' ? B.arm[n] : B.leg[n], R = l1 + l2 - REACH_EPS, q = [0, 1, 2].map((i) => E[i] - (root[i] - P.X[i]) - F.o[i]), dd = v[2] - dot(q, F.n), w = R * R - dd * dd, rad = w > 0 ? Math.sqrt(w) : -Math.sqrt(-w), J = sum(end[n], rel[n], -1), cx = along(new Float64Array(K), J, F.u), cy = along(new Float64Array(K), J, F.v), dn = along(new Float64Array(K), J, F.n, -1); dn[2] += 1; discs.push([dot(q, F.u), dot(q, F.v), rad]); dJ.push([cx, cy, dn.map((x) => -dd * x / Math.max(1e-6, Math.abs(rad)) * (rad < 0 ? -1 : 1) * (rad < 0 ? -1 : 1))]); }
    const [x, y] = P.xy, hold_ = discs.map((q, i) => [Math.abs(Math.hypot(x - q[0], y - q[1]) - q[2]), i]).filter(([a]) => a < 1e-7).map(([, i]) => i), [, , gap] = nearestInDiscs(v[0], v[1], discs);
    if (!gap && hold_.length === 1) { const i = hold_[0], [cx, cy, rad] = discs[i], [a, b, c] = dJ[i], wx = v[0] - cx, wy = v[1] - cy, l = Math.hypot(wx, wy), ex = wx / l, ey = wy / l, k = rad / l; for (let j = 0; j < K; j++) { const dx = (j === 0 ? 1 : 0) - a[j], dy = (j === 1 ? 1 : 0) - b[j], s = ex * dx + ey * dy; xy[j] = a[j] + c[j] * ex + k * (dx - ex * s); xy[K + j] = b[j] + c[j] * ey + k * (dy - ey * s); } }
    else if (!gap && hold_.length === 2) { const [i, k] = hold_, [p, q] = [i, k].map((i) => [x - discs[i][0], y - discs[i][1], discs[i][2], dJ[i]]), det = p[0] * q[1] - p[1] * q[0]; if (Math.abs(det) < 1e-12) return null; for (let j = 0; j < K; j++) { const s = ([a, b, R, d]) => a * d[0][j] + b * d[1][j] + R * d[2][j], a = s(p), b = s(q); xy[j] = (a * q[1] - p[1] * b) / det; xy[K + j] = (p[0] * b - a * q[0]) / det; } }
    else if (gap || hold_.length > 2) { // apart, or three at once: differences of this one small question
      const h = 1e-7, z0 = nearestInDiscs(v[0], v[1], discs); gapJ = new Float64Array(K); xy.fill(0); const add = (z, J) => { for (let j = 0; j < K; j++) { xy[j] += (z[0] - z0[0]) / h * J[j]; xy[K + j] += (z[1] - z0[1]) / h * J[j]; gapJ[j] += (z[2] - z0[2]) / h * J[j]; } };
      add(nearestInDiscs(v[0] + h, v[1], discs), unit(0)); add(nearestInDiscs(v[0], v[1] + h, discs), unit(1)); discs.forEach((q, i) => { for (let k = 0; k < 3; k++) { const t = discs.map((z) => z.slice()); t[i][k] += h; add(nearestInDiscs(v[0], v[1], t), dJ[i][k]); } });
    }
  }
  const dX = J3(); for (let i = 0; i < 3; i++) { for (let j = 0; j < K; j++) dX[i * K + j] = F.u[i] * xy[j] + F.v[i] * xy[K + j]; dX[i * K + 2] += F.n[i]; }
  // limbs
  const root = {}, mid = {}, ang = {}, dirJ = {}, dirV = {}, ownV = {}, ownJ = {}, heelJ = {}, frontJ = {}, term = {}, lagJ = {};
  for (const n of LIMBS) {
    const hand = n[1] === 'h', c = S.limbs[n], R = root[n] = sum(dX, rel[n]), dw = sum(end[n], R, -1); used = 0;
    if (c.loose && P.lag > 0) { const w = sub(hand ? P.wr[n] : P.an[n], hand ? P.sh[n] : P.hip[n]), most = Math.hypot(...w), l = most + P.lag, eU = w.map((x) => x / most), s = along(new Float64Array(K), dw, eU), old = dw.slice(); lagJ[n] = s; for (let i = 0; i < 3; i++) for (let j = 0; j < K; j++) dw[i * K + j] = most / l * (old[i * K + j] - eU[i] * s[j]); const back = sum(dw, old, -1); end[n] = sum(end[n], back); tip[n] = sum(tip[n], back); }
    const q = hand ? armOf(S, P, n) : legOf(S, P, n, foot[n]), W = hand ? Wc : Wp, sw = (hand ? 1 : -1) * SIDES[n];
    const spread = (o, row) => { const g = new Float64Array(K); for (let k = 0; k < 3; k++) { const s = o[row + 1 + k], t = o[row + 5 + k]; if (s) for (let j = 0; j < K; j++) g[j] += s * dw[k * K + j]; if (t) for (let j = 0; j < K; j++) g[j] += t * W[k * K + j]; } g[SWIVEL[n]] += o[row + 4] * sw; if (!hand) { g[TURN[n]] += o[row + 8]; g[HEEL[n]] += o[row + 9]; } else if (P.handAx?.[n] && turnsAt >= 0) g[turnsAt + HAND_SLOT[n]] += o[row + 8]; return g; }, spread3 = (o) => { const g = J3(); g.set(spread(o, 0), 0); g.set(spread(o, 10), K); g.set(spread(o, 20), 2 * K); return g; };
    mid[n] = addJ(spread3(q.mid), R); ang[n] = q.ang.map((a) => spread(a, 0)); dirV[n] = q.dirs.map(val); dirJ[n] = q.dirs.map(spread3); if (hand) { ownV[n] = q.own[0]; ownJ[n] = spread(q.own, 0); } else { heelJ[n] = [q.heel[0], spread(q.heel, 0)]; if (limitsToo) frontJ[n] = [q.h, q.front, vcross(q.h, q.front)].map(spread3); }
    const a = Float64Array.from(q.ang, (x) => x[0]); (hand ? armSlopes : legSlopes)(a, { S: strength, sex: body.sex, zero: B.zero[n], tilt, elastic: steady }, LV[n], LA[n]);
    const count = hand ? 9 : 7, N = hand ? ARM_N : LEG_N; term[n] = Array.from({ length: N }, (_, k) => { const g = new Float64Array(K); for (let i = 0; i < count; i++) { const s = LA[n][k * count + i]; if (s) { const A = ang[n][i]; for (let j = 0; j < K; j++) g[j] += s * A[j]; } } return g; });
  }
  // back
  used = 0; const A0 = P.pelvis, cu = turning(P.chest.u), cf = turning(P.chest.f), pr = fixed(A0.r), pu = fixed(A0.u), pf = fixed(A0.f), ff = carry(cf, cu, pu), sp = [atan2(vdot(cu, pf), vdot(cu, pu)), asin(vdot(cu, pr)), atan2(vdot(ff, pr), vdot(ff, pf))], dW = sum(Wc, Wp, -1), spin = sp.map((o) => { const g = new Float64Array(K); for (let k = 0; k < 3; k++) for (let j = 0; j < K; j++) g[j] += o[5 + k] * dW[k * K + j]; return g; });
  backSlopes(sp.map((x) => x[0]), { S: strength, twistEnd, elastic: steady }, BV, BJ); const back = Array.from({ length: BACK_N }, (_, k) => { const g = new Float64Array(K); for (let i = 0; i < 3; i++) if (BJ[3 * k + i]) for (let j = 0; j < K; j++) g[j] += BJ[3 * k + i] * spin[i][j]; return g; });
  // head
  const C = P.chest, h0 = P.aim.h, rawHead = P.aim.head, rawJ = addJ(onChest(rawHead), dX), neckJ = addJ(onChest(P.neck), dX), M = body.mass * 9.81 * (body.sex === 'male' ? 0.0694 : 0.0668), axes = [C.r, C.u, C.f.map((x) => -x)], pq = [0, 0], pqJ = [new Float64Array(K), new Float64Array(K)];
  const aimed = (x, share_, nth) => { if (!share_) return; let to = null, toJ = null; if (x) { const d = sub(x, rawHead), l = Math.hypot(...d); to = norm(d); toJ = J3(); const s = along(new Float64Array(K), rawJ, to, -1); for (let i = 0; i < 3; i++) for (let j = 0; j < K; j++) toJ[i * K + j] = (-rawJ[i * K + j] - to[i] * s[j]) / l; }
    const q = headSlopes(C, h0, M, body.sex, to, P.aim.find, nth), inp = []; for (const k of axes) { const g = new Float64Array(K); for (let j = 0; j < K; j++) g[j] = Wc[2 * K + j] * k[0] - Wc[j] * k[2]; inp.push(g); } for (const k of axes) { const g = new Float64Array(K); if (to) { along(g, toJ, k); const t = cross(k, to); along(g, Wc, t); } inp.push(g); }
    pq[0] += share_ * q.p; pq[1] += share_ * q.q; for (let c = 0; c < 2; c++) for (let i = 0; i < 6; i++) { const s = share_ * q.J[6 * c + i]; if (s) for (let j = 0; j < K; j++) pqJ[c][j] += s * inp[i][j]; } };
  const mixAim = S.lookTo ? S.lookTo[1] : 0; aimed(S.look, 1 - mixAim, 0); if (S.lookTo) aimed(S.lookTo[0], mixAim, 1);
  const phi = [0, 1, 2].map((i) => C.r[i] * pq[0] + C.u[i] * pq[1]), extra = (s) => { const W = Wc.slice(), a = leftJ(phi.map((x) => x * s), C.r.map((x) => x * s)), b = leftJ(phi.map((x) => x * s), C.u.map((x) => x * s)); for (let i = 0; i < 3; i++) for (let j = 0; j < K; j++) W[i * K + j] += a[i] * pqJ[0][j] + b[i] * pqJ[1][j]; return W; };
  const Wh = extra(1), headJ = putTurn(neckJ.slice(), extra(NECK_SHARE), sub(P.head, P.neck)), headCom = P.head.map((x, i) => x + P.skull.u[i] * HEAD_UP), headComJ = putTurn(headJ.slice(), Wh, P.skull.u.map((x) => x * HEAD_UP));

  // ---- forces ----
  const Q = [], U = [], push = (value, g) => { Q.push(value); U.push(g); }, W = body.mass * G; let slackJ = null;
  {
    const T_ = DE_LEVA[body.sex === 'male' ? 'male' : 'female'], xy_ = T_.trunkLen.upt / (T_.trunkLen.upt + T_.trunkLen.mpt), supr = P.supr, suprJ = between(root.lh, root.rh, 0.5), lumbarJ = putTurn(dX.slice(), Wp, sub(P.lumbar, P.X)), xyphJ = between(suprJ, lumbarJ, xy_), hipJ = between(root.lf, root.rf, 0.5), lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], xyph = lerp(supr, P.lumbar, xy_), hipM = lerp(P.hip.lf, P.hip.rf, 0.5);
    const seg = (share_, a, b, Ja, Jb, t) => ({ k: share_, com: lerp(a, b, t), J: between(Ja, Jb, t) }), upper = [seg(T_.upt[0], supr, xyph, suprJ, xyphJ, T_.upt[1] / 100), seg(T_.mpt[0], xyph, P.lumbar, xyphJ, lumbarJ, T_.mpt[1] / 100), { k: T_.head[0], com: headCom, J: headComJ }], lower = [seg(T_.lpt[0], P.lumbar, hipM, lumbarJ, hipJ, T_.lpt[1] / 100)], part = {};
    for (const n of HANDS) part[n] = [seg(T_.upperArm[0], P.sh[n], P.el[n], root[n], mid[n], T_.upperArm[1] / 100), seg(T_.forearm[0], P.el[n], P.wr[n], mid[n], end[n], T_.forearm[1] / 100), seg(T_.hand[0], P.wr[n], P.grip[n], end[n], tip[n], HAND_AT)];
    for (const n of FEET) part[n] = [seg(T_.thigh[0], P.hip[n], P.kn[n], root[n], mid[n], T_.thigh[1] / 100), seg(T_.shank[0], P.kn[n], P.an[n], mid[n], end[n], T_.shank[1] / 100), seg(T_.foot[0], P.an[n], P.toe[n], end[n], tip[n], FOOT_AT)];
    const all = [...upper, ...lower, ...LIMBS.flatMap((n) => part[n])]; let total = 0; for (const s of all) total += s.k; const com = [0, 0, 0], comX = new Float64Array(K), comZ = new Float64Array(K); for (const s of all) { s.k /= total; for (let i = 0; i < 3; i++) com[i] += s.k * s.com[i]; for (let j = 0; j < K; j++) { comX[j] += s.k * s.J[j]; comZ[j] += s.k * s.J[2 * K + j]; } }
    const { C: con, Z, n, nf, w, H0, fx, fz } = geometry, fc = e.f, y = new Float64Array(n), Wt = strength; for (let i = 0; i < n; i++) for (let k = 0; k < nf; k++) y[i] += Z[i * nf + k] * fc[k];
    // f = f0(centre of mass) + Z·y; df0:
    const rows = [], place_ = {}; con.forEach((c, i) => { place_[c.limb] = i; });
    const row = (type, name, p, Jp, segs, limbs, dir, dJ, m0, m1, dm0, dm1, pas = 0, pasJ = null) => {
      const Mo = [0, 0, 0], Ft = [0, 0, 0], dG = J3(); for (const s of segs) { Mo[0] += s.k * (s.com[2] - p[2]); Mo[2] -= s.k * (s.com[0] - p[0]); Ft[1] -= s.k; for (let j = 0; j < K; j++) { dG[j] += s.k * s.J[2 * K + j]; dG[2 * K + j] -= s.k * s.J[j]; } }
      const a = new Float64Array(nf), who = []; for (const l of limbs) { const i = place_[l]; if (i === undefined) continue; who.push(i); const q = sub(con[i].p, p), g = [fc[3 * i], fc[3 * i + 1], fc[3 * i + 2]], c = cross(q, g), b = cross(dir, q); for (let k = 0; k < 3; k++) { Mo[k] += c[k]; Ft[k] += g[k]; a[3 * i + k] = -b[k]; } }
      const t = -dot(dir, Mo) - pas / W, dt = along(new Float64Array(K), dJ, Mo, -1); along(dt, dG, dir, -1); along(dt, Jp, cross(Ft, dir), 1); // −dir · (−dp × Ft) = dp · (Ft × dir)
      if (pasJ) for (let j = 0; j < K; j++) dt[j] -= pasJ[j] / W; const m = t >= 0 ? m0 : m1; rows.push({ a, who, p, Jp, dir, dJ, t, dt, m, dm: (t >= 0 ? dm0 : dm1) });
    };
    const wP = (i, d) => { const o = J3(); return putTurn(o, Wp, d); }, Pl = P.pelvis, d0 = norm(cross(Pl.u, Pl.f)), d1 = norm(cross(Pl.u, Pl.r)), up_ = [...upper, ...part.lh, ...part.rh], zero = new Float64Array(K), tr = Wt.trunk, sc = (g, s) => g.map((x) => x * s);
    row('trunk', 0, P.lumbar, lumbarJ, up_, HANDS, d0, wP(0, d0), tr.flex / W, tr.ext / W * BV[BACK_CURVE], zero, sc(back[BACK_CURVE], tr.ext / W), BV[BACK_WITHIN], back[BACK_WITHIN]);
    row('trunk', 1, P.lumbar, lumbarJ, up_, HANDS, d1, wP(1, d1), tr.lat / W, tr.lat / W, zero, zero, BV[BACK_WITHIN + 1], back[BACK_WITHIN + 1]); row('trunk', 2, P.lumbar, lumbarJ, up_, HANDS, Pl.u, wP(2, Pl.u), tr.rot / W, tr.rot / W, zero, zero, BV[BACK_WITHIN + 2], back[BACK_WITHIN + 2]);
    const s = Wt.shoulder, mean = (s.flex + s.ext + s.abd + s.add) / 4; for (const l of HANDS) { const o = ownV[l], own = (m) => (mean + (m - mean) * o) / W, dOwn = (m) => sc(ownJ[l], (m - mean) / W), d = dirV[l], dj = dirJ[l], tv = LV[l], tj = term[l], g = part[l], E = Wt.elbow;
      row('shoulder', l, P.sh[l], root[l], g, [l], d[0], dj[0], own(s.flex), own(s.ext), dOwn(s.flex), dOwn(s.ext)); row('shoulder', l, P.sh[l], root[l], g, [l], d[1], dj[1], own(s.abd), own(s.add), dOwn(s.abd), dOwn(s.add)); row('shoulder', l, P.sh[l], root[l], g, [l], d[2], dj[2], s.ir / W, s.er / W, zero, zero);
      row('elbow', l, P.el[l], mid[l], g.slice(1), [l], d[3], dj[3], E.flex / W * tv[ARM_CURVE], E.ext / W * tv[ARM_CURVE + 1], sc(tj[ARM_CURVE], E.flex / W), sc(tj[ARM_CURVE + 1], E.ext / W)); }
    for (const l of FEET) { const d = dirV[l], dj = dirJ[l], tv = LV[l], tj = term[l], g = part[l], H = Wt.hip, N = Wt.knee, A = Wt.ankle, c = LEG_CURVE, i = LEG_WITHIN;
      row('hip', l, P.hip[l], root[l], g, [l], d[0], dj[0], H.flex / W * tv[c], H.ext / W * tv[c + 1], sc(tj[c], H.flex / W), sc(tj[c + 1], H.ext / W), tv[i], tj[i]); row('hip', l, P.hip[l], root[l], g, [l], d[1], dj[1], H.abd / W, H.add / W, zero, zero); row('hip', l, P.hip[l], root[l], g, [l], d[2], dj[2], H.ir / W, H.er / W, zero, zero);
      row('knee', l, P.kn[l], mid[l], g.slice(1), [l], d[3], dj[3], N.flex / W * tv[c + 2], N.ext / W * tv[c + 3], sc(tj[c + 2], N.flex / W), sc(tj[c + 3], N.ext / W), tv[i + 1], tj[i + 1]); row('ankle', l, P.an[l], end[l], g.slice(2), [l], d[4], dj[4], A.plantar / W * tv[c + 4], A.dorsi / W * tv[c + 5], sc(tj[c + 4], A.plantar / W), sc(tj[c + 5], A.dorsi / W), tv[i + 2], tj[i + 2]); }
    if (con.some((c) => c.hook)) for (const l of FEET) { const i = place_[l], h = i === undefined ? null : con[i].hook, a = new Float64Array(nf); let t = 0; if (h) for (let k = 0; k < 3; k++) { a[3 * i + k] = h.arm * h.pull[k]; t += a[3 * i + k] * fc[3 * i + k]; } const O = [0, 0, 0], o = J3(); rows.push({ a, who: h ? [i] : [], p: O, Jp: o, dir: O, dJ: o, t, dt: zero, m: t >= 0 ? (h ? h.max / W : 1) : Infinity, dm: zero }); } // bent toes of a hooking foot
    const solved = forces(geometry, rows, y, fc, comX, comZ, com, e.slack || 0, e.missed); if (!solved) return null; const { dy } = solved; slackJ = solved.slack;
    const df = new Float64Array(nf * K); for (let k = 0; k < nf; k++) { for (let j = 0; j < K; j++) df[k * K + j] = fx[k] * comX[j] + fz[k] * comZ[j]; for (let i = 0; i < n; i++) { const z = Z[i * nf + k]; if (z) for (let j = 0; j < K; j++) df[k * K + j] += z * dy[i * K + j]; } }
    for (const q of rows) { const g = q.dt.slice(); for (const i of q.who) for (let k = 3 * i; k < 3 * i + 3; k++) { const a = q.a[k]; if (a) for (let j = 0; j < K; j++) g[j] += a * df[k * K + j]; } const t = q.t / q.m; for (let j = 0; j < K; j++) g[j] = (g[j] - t * q.dm[j]) / q.m; push(t, g); }
    con.forEach((c, i) => { if (c.hand && c.fmax) for (let k = 0; k < 3; k++) push(fc[3 * i + k] * W / c.fref, df.slice((3 * i + k) * K, (3 * i + k + 1) * K).map((x) => x * W / c.fref)); });
  }
  // tendons beyond what was measured, ends of range (the order of passiveMoments: shares first)
  for (const n of FEET) for (let k = 0; k < 2; k++) push(LV[n][LEG_SHARE + k], term[n][LEG_SHARE + k]); for (const n of HANDS) for (let k = 0; k < 9; k++) push(LV[n][ARM_SHARE + k], term[n][ARM_SHARE + k]);
  for (const n of FEET) for (let k = 0; k < 5; k++) push(LV[n][LEG_COST + k], term[n][LEG_COST + k]); for (const n of HANDS) push(LV[n][ARM_COST], term[n][ARM_COST]); for (let k = 0; k < 3; k++) push(BV[BACK_COST + k], back[BACK_COST + k]);
  for (const n of FEET) for (let k = 0; k < 2; k++) push(LV[n][LEG_TILT + k], term[n][LEG_TILT + k]);
  for (const n of ctx.hooked) for (const [p, s] of [[ctx.wrist.back, -1], [ctx.wrist.palm, 1]]) { const z = genericShare(s * P.ang[n].wflex, p); push(z, ang[n][6].map((y) => s * z * Math.log(4) / Math.max(1, p[1] - p[0]) * y)); } // (wrist of a hand that turns about its hold)
  let neckAngJ = null, neckAng = null;
  { // neck: angles from the turn (p, q) alone; the moment of the weight of the head in the axes of the chest
    used = 0; const s = P.look ? P.skull : C, su = turning(s.u), sf = turning(s.f), r_ = fixed(C.r), u_ = fixed(C.u), f_ = fixed(C.f), g = carry(sf, su, u_), an = [atan2(vdot(su, f_), vdot(su, u_)), asin(vdot(su, r_)), atan2(vdot(g, r_), vdot(g, f_))], dH = sum(Wh, Wc, -1); neckAng = an.map((x) => x[0]); neckAngJ = an.map((o) => { const g = new Float64Array(K); for (let k = 0; k < 3; k++) for (let j = 0; j < K; j++) g[j] += o[5 + k] * dH[k * K + j]; return g; });
    if (ctx.neck) {
      const N = NK[body.sex === 'male' ? 'male' : 'female'], [ext, flex, lat, rot] = N, mg = body.mass * DE_LEVA[body.sex === 'male' ? 'male' : 'female'].head[0] / 100 * G, d = sub(headCom, P.neck), dJ = sum(headComJ, neckJ, -1), need = [-d[2] * mg, 0, d[0] * mg], nJ = J3(); for (let j = 0; j < K; j++) { nJ[j] = -dJ[2 * K + j] * mg; nJ[2 * K + j] = dJ[j] * mg; }
      const m = (ax, sg) => { const g = along(new Float64Array(K), nJ, ax, sg); along(g, Wc, cross(ax, need), sg); return [sg * dot(need, ax), g]; }, [mf, gf] = m(C.r, -1), [ml, gl] = m(C.f, 1), [mr, gr] = m(C.u, 1), k = mf > 0 ? flex : ext; push(mf / k, gf.map((x) => x / k)); push(ml / lat, gl.map((x) => x / lat)); push(mr / rot, gr.map((x) => x / rot));
      const [a, b, c] = neckAng, share_ = (x, p, i, sg) => { const z = genericShare(sg * x, p); push(z, neckAngJ[i].map((y) => sg * z * Math.log(4) / Math.max(1, p[1] - p[0]) * y)); }; share_(a, NL.flex, 0, 1); share_(a, NL.ext, 0, -1); share_(b, NL.lat, 1, 1); share_(b, NL.lat, 1, -1); share_(c, NL.rot, 2, 1); share_(c, NL.rot, 2, -1);
    }
  }
  { const g = new Float64Array(K), k = Math.sqrt(1e-4) / 0.06; if (P.shift > 1e-12 && P.shift < 1) { const x = (P.xy[0] - v[0]) / P.shift, y = (P.xy[1] - v[1]) / P.shift; for (let j = 0; j < K; j++) g[j] = k * (x * (xy[j] - (j === 0)) + y * (xy[K + j] - (j === 1))); } push(k * Math.min(1, P.shift), g); }

  // ---- limits ----
  const L = new Map(), J = { X: dX, root, mid, end, tip, xy, foot, lag: lagJ, ang }, lim = e.limits, put = (k, g) => { const x = lim.get(k); if (x !== undefined && x > least) L.set(k, g); };
  if (limitsToo) {
    const wants = (k) => { const x = lim.get(k); return x !== undefined && x > least; }, none = new Float64Array(K);
    for (const n of LIMBS) { const hand = n[1] === 'h', list = hand ? ARM_LIMITS : LEG_LIMITS; for (let k = 0; k < list.length; k++) put(n + list[k], term[n][k]); if (!hand && !S.limbs[n].loose) { const [x, g] = heelJ[n]; put(names.LN[n].heel, g.map((y) => (x - ctx.heelMax >= -90 - x ? y : -y) / 100)); } else if (!hand) { const [x, g] = heelJ[n]; put(names.LN[n].heel, g.map((y) => (x - ctx.heelMax >= -90 - x ? y : -y) / 100)); } }
    for (let k = 0; k < 5; k++) put(BACK_LIMITS[k], back[k]); const [na, nb, nc] = neckAng, sg = (x, g) => g.map((y) => (x < 0 ? -y : y) / 100); put('neck.flexion', neckAngJ[0].map((x) => x / 100)); put('neck.extension', neckAngJ[0].map((x) => -x / 100)); put('neck.lateral', sg(nb, neckAngJ[1])); put('neck.twist', sg(nc, neckAngJ[2]));
    if (lim.has('equilibrium')) put('equilibrium', slackJ || none);
    if (lim.has('miss')) { let g = none; if (P.miss > 0) { g = gapJ ? gapJ.slice() : new Float64Array(K); for (const n of LIMBS) { const hand = n[1] === 'h', [l1, l2] = hand ? B.arm[n] : B.leg[n], w = sub(hand ? P.wr[n] : P.an[n], hand ? P.sh[n] : P.hip[n]), l = Math.hypot(...w); if (l < Math.abs(l1 - l2) + REACH_EPS) along(g, sum(end[n], root[n], -1), w, -1 / l); } if (plain) g = g.map((x) => 100 * x); } put('miss', g); }
    // the torso as balls: centre, slopes
    const balls = P.shape.map((q, i) => { const b = q.bone; let j; if (b === 4) j = putTurn(headJ.slice(), Wh, sub(q.c, P.head)); else j = putTurn(sum(dX, boneJ[b]), turnAt[b], [0, 1, 2].map((k) => q.c[k] - P.X[k] - at[b][k])); return { ...q, J: j }; }), t = B.thick, R = root, Jm = mid, plan = names.plan(P), H = hullOf(B);
    // the skin of trunk and hips: a centre moves with the shares of its bones (the thigh: its direction, front and knee axis)
    const hull = !H ? [] : H.balls.map((q, i) => { const j = J3(), plus = (A, s) => { for (let k = 0; k < j.length; k++) j[k] += s * A[k]; }; for (const [b, p, s] of q.bones) plus(putTurn(sum(dX, boneJ[b]), turnAt[b], comb(axesAt[b], p)), s);
      if (q.leg) { const [l, f, m] = frontJ[q.limb]; plus(R[q.limb], q.share); plus(l, q.share * q.leg[0]); plus(f, q.share * q.leg[1]); plus(m, q.share * q.leg[2]); } return { ...P.hull[i], J: j }; });
    const skins = plan.balls.map((q) => (q.list === 'hull' ? hull : balls)[q.i]);
    const near = (p) => { shape.normal(VP.set(p[0], p[1], p[2]), VN); return [VN.x, VN.y, VN.z]; }, wallAt = (k, p, Jp) => { if (wants(k)) L.set(k, along(new Float64Array(K), Jp, near(p), -1)); };
    skins.forEach((q, i) => wallAt(plan.wall[i], q.c, q.J));
    for (const n of FEET) { const N = names.LN[n]; wallAt(N['knee wall'], P.kn[n], Jm[n]); wallAt(N['hip joint wall'], P.hip[n], R[n]); wallAt(N['ankle wall'], P.an[n], end[n]);
      if (wants(N['shoe wall'])) { const A = P.footAx[n], m = -SIDES[n], b = P.toe[n]; let d = Infinity, best = null; for (const [x, y, z] of pointsOf(B.key)) { const p = [0, 1, 2].map((i) => b[i] + A.sole[i] * x + A.r[i] * m * y + A.up[i] * z), q = shape.dist(VP.set(p[0], p[1], p[2]), d); if (q < d) { d = q; best = p; } } const o = sub(best, b), j = tip[n].slice(), w = [foot[n].w1, foot[n].w2]; [TURN[n], HEEL[n]].forEach((k, i) => { const c = cross(w[i], o); for (let c_ = 0; c_ < 3; c_++) j[c_ * K + k] += c[c_]; }); L.set(N['shoe wall'], along(new Float64Array(K), j, near(best), -1)); } }
    for (const n of HANDS) { const N = names.LN[n]; wallAt(N['elbow wall'], P.el[n], Jm[n]); wallAt(N['shoulder wall'], P.sh[n], R[n]); wallAt(N['hand wall'], P.grip[n], tip[n]);
      const c = S.limbs[n], H = P.handAx?.[n]; if (H && !c.loose && turnsAt >= 0) { const most = c.lean / D / 100; [['hand below the wall', -most], ['hand past upright', most]].forEach(([k, s]) => { const g = new Float64Array(K); g[turnsAt + HAND_SLOT[n]] = s; put(N[k], g); }); }
      if (c.loose && wants(N['fingers wall'])) { let d = Infinity, best = null; for (const p of ctx.fist(n, H || c, P.wr[n], B.arm[n][1])) { const q = shape.dist(VP.set(p[0], p[1], p[2])); if (q < d) { d = q; best = p; } } const j = end[n].slice(); if (H && turnsAt >= 0) { const w = cross(edgeTurn(H), sub(best, P.wr[n])); for (let i = 0; i < 3; i++) j[i * K + turnsAt + HAND_SLOT[n]] += w[i]; } L.set(N['fingers wall'], along(new Float64Array(K), j, near(best), -1)); } }
    const elbow = Math.max(t.upperArm[1] + ctx.skin, t.forearm[0]), parts = plan.links.map(({ a, b, name }) => { const p = skins[a], q = skins[b], r = [p.r, q.r]; return [name, p.c, q.c, p.J, q.J, r, r]; });
    for (const n of HANDS) parts.push([names.LN[n]['upper arm'], P.sh[n], P.el[n], R[n], Jm[n], [t.upperArm[0], elbow], t.upperArm], [names.LN[n].forearm, P.el[n], P.wr[n], Jm[n], end[n], [elbow, 0], t.forearm]);
    for (const n of FEET) { const q = plan.knee ? skins[plan.knee[n]] : { c: P.hip[n], J: R[n], r: t.thigh[0] }; parts.push([names.LN[n].thigh, q.c, P.kn[n], q.J, Jm[n], [q.r, t.thigh[1] + ctx.skin], [q.r, t.thigh[1]]], [names.LN[n].shin, P.kn[n], P.an[n], Jm[n], end[n], [t.thigh[1] + ctx.skin, t.shin[1]], t.shin]); }
    for (const [name, a, b, Ja, Jb, r] of parts) { const k = names.wn(name); if (!wants(k)) continue; if (lim.get(k) <= -ctx.near) { L.set(k, none); continue; } const s = shape.deepestAt(VA.set(a[0], a[1], a[2]), VB.set(b[0], b[1], b[2]), r[0] + ctx.near, r[1] + ctx.near), p = [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * s), nn = near(p), g = new Float64Array(K); if (s < 1) along(g, Ja, nn, s - 1); if (s > 0) along(g, Jb, nn, -s); L.set(k, g); }
    const O = S.obstacles || [], places = plan.places ||= new Map(); for (const [k, x] of lim) { if (!(x > least)) continue; let at_ = places.get(k); if (at_ === undefined) { const m = / hold (\d+)$/.exec(k), j = m ? parts.findIndex((p) => names.hn(p[0], +m[1]) === k) : -1; places.set(k, at_ = j < 0 ? null : [j, +m[1]]); } if (!at_) continue; const i = at_[1], [, a, b, Ja, Jb, , r] = parts[at_[0]], h = O[i].p, u = sub(b, a), uu = Math.max(1e-9, dot(u, u)), q = sub(h, a), s0 = dot(q, u) / uu, s = Math.max(0, Math.min(1, s0)), d = [0, 1, 2].map((c) => a[c] + u[c] * s - h[c]), l = Math.hypot(...d) || 1e-12, g = new Float64Array(K), nn = d.map((x) => -x / l); if (s < 1) along(g, Ja, nn, 1 - s); if (s > 0) along(g, Jb, nn, s);
      if (s0 > 0 && s0 < 1 && uu > 1e-9) { const dr = r[1] - r[0]; if (dr) { const wa = [0, 1, 2].map((c) => (-u[c] - q[c] + 2 * s * u[c]) / uu * dr), wb = [0, 1, 2].map((c) => (q[c] - 2 * s * u[c]) / uu * dr); along(g, Ja, wa); along(g, Jb, wb); } } L.set(k, g); }
    // the body against itself
    const ball = (q) => ({ c: [...q.c, ...q.c, q.r, q.r], a: q.J, b: null }), torso = [], middle = [], head = []; for (const q of balls) { const b = ball(q); if (q.bone === 4) head.push(b); else { torso.push(b); if (q.bone > 0) middle.push(b); } }
    const thigh = (n, s) => cone(P.hip[n], P.kn[n], R[n], Jm[n], CORE.thigh, s), arm = {}, low = {}; for (const n of HANDS) arm[n] = [cone(P.sh[n], P.el[n], R[n], Jm[n], CORE.upperArm, 0.4), cone(P.el[n], P.wr[n], Jm[n], end[n], CORE.forearm)]; for (const n of FEET) low[n] = [cone(P.kn[n], P.an[n], Jm[n], end[n], CORE.shin), cone(P.an[n], P.toe[n], end[n], tip[n], CORE.foot)];
    const own = (name, as, bs) => { if (!wants(name) || !bs.length) return; let m = -Infinity, best = null; for (const a of as) for (const b of bs) { const d = deepest(a.c, b.c); if (d > m) { m = d; best = [a, b, DEEP[1], DEEP[2]]; } } const [a, b, s, t] = best; L.set(name, depthSlope(a, b.b ? b : { c: b.c, a: b.a, b: b.a }, s, t)); };
    for (const n of HANDS) { own(`own ${n} head`, arm[n], head); own(`own ${n} torso`, [cone(P.sh[n], P.el[n], R[n], Jm[n], CORE.upperArm, 0.6), cone(P.el[n], P.wr[n], Jm[n], end[n], CORE.forearm, 0.15)], torso); } own('own arms', arm.lh, arm.rh); if (lim.has('own hands')) own('own hands', ...HANDS.map((n) => [cone(P.wr[n], P.grip[n], end[n], tip[n], DUO.hand)]));
    for (const n of FEET) { own(`own ${n} thigh torso`, [thigh(n, 0.6)], middle); own(`own ${n} shin torso`, low[n], torso); own(`own ${n} head`, [thigh(n, 0.5), low[n][0]], head); }
    own('own thighs', [thigh('lf', 0.5)], [thigh('rf', 0.5)]); own('own shins', low.lf, low.rf); if (lim.has('own shoes')) own('own shoes', ...FEET.map((n) => { const q = shoeLine(P, n), R = DUO.shoe.map((k) => k[2]), J = q.map((at) => { const o = sub(at, P.toe[n]), j = tip[n].slice(); [[TURN[n], foot[n].w1], [HEEL[n], foot[n].w2]].forEach(([k, w]) => { const c = cross(w, o); for (let i = 0; i < 3; i++) j[i * K + k] += c[i]; }); return j; }); return [cone(q[0], q[1], J[0], J[1], [R[0], R[1]]), cone(q[1], q[2], J[1], J[2], [R[1], R[2]])]; })); own('own lf shin rf thigh', low.lf, [thigh('rf', 0.3)]); own('own rf shin lf thigh', low.rf, [thigh('lf', 0.3)]); for (const a of HANDS) for (const f of FEET) own(`own ${a} ${f}`, arm[a], [thigh(f, 0.3), low[f][0]]);
  }
  // per typical step
  const nu = U.length, out = new Float64Array(nu * K), g = new Float64Array(K); for (let i = 0; i < nu; i++) { const u_ = U[i], q = 2 * Q[i]; for (let j = 0; j < K; j++) { const x = u_[j] * scale[j]; out[i * K + j] = x; g[j] += q * x; } } for (const a of L.values()) if (!a.done) { for (let j = 0; j < K; j++) a[j] *= scale[j]; a.done = true; }
  const fl = {}; for (const n of LIMBS) fl[n] = ang[n][n[1] === 'h' ? 4 : 3].map((x, j) => x * scale[j]); return { U: out, nu, u: Q, L, g, fl, J, xy: xy.map((x, i) => x * scale[i % K]), K };
}

// How the division of the forces follows the pose. rows: τ = a·f + b with slopes; active limits stay active. y = Zᵀf, missed = the forces only exist with a slack
const ROOM = 1e-3; // (INSIDE of fastStatics.js)
function forces(geo, rows, y, f, comX, comZ, com, slack, missed) {
  const { n, nf, Z, H0, w, fx, fz, m, iqC, eu, ex, ez, o } = geo, dx = com[0] - o[0], dz = com[2] - o[2], extra = missed ? 1 : 0, act = []; for (let i = 0; i < m; i++) { let s = extra ? slack : 0; for (let k = 0; k < n; k++) s += iqC[i * n + k] * y[k]; if (s - (eu[i] + dx * ex[i] + dz * ez[i]) < 1e-7) act.push(i); }
  const N = n + extra, size = N + act.length, W = size + K, M = new Float64Array(size * W); if (act.length > N) return null;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) M[i * W + j] = H0[i * n + j]; if (extra) M[n * W + n] = 1;
  const g0x = geo.gx, g0z = geo.gz; for (let i = 0; i < n; i++) for (let j = 0; j < K; j++) M[i * W + size + j] = -(g0x[i] * comX[j] + g0z[i] * comZ[j]); // dg0
  const A = new Float64Array(n); for (const q of rows) {
    A.fill(0); for (let i = 0; i < n; i++) for (const c of q.who) for (let k = 3 * c; k < 3 * c + 3; k++) A[i] += Z[i * nf + k] * q.a[k]; const i2 = 1 / (q.m * q.m); q.A = A.slice(); if (!q.who.length) continue; let ax = 0, az = 0; for (const c of q.who) for (let k = 3 * c; k < 3 * c + 3; k++) { ax += q.a[k] * fx[k]; az += q.a[k] * fz[k]; }
    for (let i = 0; i < n; i++) { const s = A[i] * i2; if (s) for (let j = 0; j < n; j++) M[i * W + j] += s * A[j]; }
    for (let j = 0; j < K; j++) { const s = -((q.dt[j] + ax * comX[j] + az * comZ[j]) - 2 * q.t * q.dm[j] / q.m) * i2; if (s) for (let i = 0; i < n; i++) M[i * W + size + j] += s * A[i]; }
    // the arm of the force changes too: da = −(ddir × (p − at) − dir × dat)
    const t = q.t * i2, d = q.dir; for (const c of q.who) { const p = geo.C[c].p, x = p[0] - q.p[0], yy = p[1] - q.p[1], z = p[2] - q.p[2]; for (let j = 0; j < K; j++) { const d0 = q.dJ[j], d1 = q.dJ[K + j], d2 = q.dJ[2 * K + j], a0 = q.Jp[j], a1 = q.Jp[K + j], a2 = q.Jp[2 * K + j]; const g0 = -(d1 * z - d2 * yy) + (d[1] * a2 - d[2] * a1), g1 = -(d2 * x - d0 * z) + (d[2] * a0 - d[0] * a2), g2 = -(d0 * yy - d1 * x) + (d[0] * a1 - d[1] * a0); if (g0 || g1 || g2) for (let i = 0; i < n; i++) M[i * W + size + j] -= t * (Z[i * nf + 3 * c] * g0 + Z[i * nf + 3 * c + 1] * g1 + Z[i * nf + 3 * c + 2] * g2); } }
  }
  act.forEach((r, k) => { const R = n + extra + k; for (let i = 0; i < n; i++) { M[R * W + i] = iqC[r * n + i]; M[i * W + R] = -iqC[r * n + i]; } if (extra) { M[R * W + n] = 1; M[n * W + R] = -1; } for (let j = 0; j < K; j++) M[R * W + size + j] = ex[r] * comX[j] + ez[r] * comZ[j]; });
  if (!eliminate(M, size, W)) return null; const dy = new Float64Array(n * K); for (let i = 0; i < n; i++) for (let j = 0; j < K; j++) dy[i * K + j] = M[i * W + size + j]; if (extra) return { dy, slack: M.slice(n * W + size, n * W + size + K) };
  if (!(slack > 0)) return { dy, slack: null };
  // balanced, but without the room that was asked for: the smallest slack s with (y', s) nearest to y (loosen of fastStatics.js): min ½|y' − y|² + ½s² + price·s, C·y' + s ≥ e + room
  const near = geo.loose(y, dx, dz, ROOM); if (!near) return null; const [y2, s2] = near, a2 = []; for (let i = 0; i < m; i++) { let s = s2; for (let k = 0; k < n; k++) s += iqC[i * n + k] * y2[k]; if (s - (eu[i] + dx * ex[i] + dz * ez[i]) - ROOM < 1e-7) a2.push(i); } if (a2.length > n + 1) return null;
  const z2 = n + 1 + a2.length, W2 = z2 + K, N2 = new Float64Array(z2 * W2); for (let i = 0; i <= n; i++) N2[i * W2 + i] = 1; for (let i = 0; i < n; i++) for (let j = 0; j < K; j++) N2[i * W2 + z2 + j] = dy[i * K + j]; a2.forEach((r, k) => { const R = n + 1 + k; for (let i = 0; i < n; i++) { N2[R * W2 + i] = iqC[r * n + i]; N2[i * W2 + R] = -iqC[r * n + i]; } N2[R * W2 + n] = 1; N2[n * W2 + R] = -1; for (let j = 0; j < K; j++) N2[R * W2 + z2 + j] = ex[r] * comX[j] + ez[r] * comZ[j]; });
  if (!eliminate(N2, z2, W2)) return null; return { dy, slack: N2.slice(n * W2 + z2, n * W2 + z2 + K) };
}
