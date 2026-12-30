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
//   limbs      each limb is a function of 9 local numbers (vector root → end, swivel, turn of the torso, foot turn, heel): forward differentiation of exactly the formulas of stancePose.js / anatomy.js (kernel/ad.ts)
//   foot       the point of the sole on the hold follows from "the shoe just clears the wall": implicit function theorem
//   head       the turn that loads the neck least: idem (the only second differences in here, on six numbers)
//   distances  wall, holds, body against itself: the largest depth moves with the two points where it is (envelope theorem)
//   forces     the same limits stay active: the optimality conditions of the force problem, differentiated: one small linear system, K right-hand sides
//   hand       on a cut-in hold it turns about the edge (stancePose.js HAND): one more number, the slope 8 of an arm
//   fist       of a hand in the air: the largest depth of its points, as the other distances · hooking foot: the bent toes are one more joint per foot, that depends on the forces alone
// Not known here (→ null): a limb without a hold or on its way to hanging free, two contacts that carry (stancePose.js balanceOnTwo), passive other than 'measured'.
// The computation itself runs in the kernel (kernel/slopes.ts, WebAssembly): here the question goes in and the answer comes out.
import * as Same from './sameMath.js';
import { cross, dot } from './body/mass.js';
import { K as KN, LAYOUT as A, view, at } from './kernel.js';
import { useProblem, usePose, useContacts, LIMBS, HOLD } from './kernelData.js';

const INSIDE = 1e-3; // (INSIDE of kernel/forces.ts)
const addAlong = (o, J, n, s = 1) => { const K = o.length, a = s * n[0], b = s * n[1], c = s * n[2]; for (let j = 0; j < K; j++) o[j] += a * J[j] + b * J[K + j] + c * J[2 * K + j]; return o; };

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
export function depthSlope(A, B, s, t, out = new Float64Array(A.a.length / 3)) { // slope of the depth of two such cones at the places s, t
  const p = [0, 1, 2].map((i) => A.c[i] + (A.c[i + 3] - A.c[i]) * s - B.c[i] - (B.c[i + 3] - B.c[i]) * t), l = Same.size(p) || 1e-12, n = p.map((x) => -x / l); addAlong(out, A.a, n, 1 - s); if (s) addAlong(out, A.b, n, s); if (B.a) addAlong(out, B.a, n, -(1 - t)); if (B.b && t) addAlong(out, B.b, n, -t); return out;
}

// Places J: a copy of the memory, unpacked where somebody asks. Lists of 3 × K, per limb
class Places {
  constructor(list, K) { this.list = list; this.n = K; this.row = K + (K & 1); }
  rows(r, many) { const { list, n, row } = this, o = new Float64Array(many * n); for (let i = 0; i < many; i++) for (let j = 0, p = (r + i) * row; j < n; j++) o[i * n + j] = list[p + j]; return o; }
  each(name, first, step, many) { const o = {}; LIMBS.forEach((n, i) => { o[n] = this.rows(first + step * i, many); }); Object.defineProperty(this, name, { value: o }); return o; }
  get X() { const value = this.rows(A.R_X, 3); Object.defineProperty(this, 'X', { value }); return value; }
  get root() { return this.each('root', A.R_ROOT, 3, 3); } get mid() { return this.each('mid', A.R_MID, 3, 3); } get end() { return this.each('end', A.R_END, 3, 3); } get tip() { return this.each('tip', A.R_TIP, 3, 3); }
  get lag() { const o = this.each('lag', A.R_LAG, 1, 1); for (const n of LIMBS) if (!this.lagged.includes(n)) delete o[n]; return o; } // (only of a limb that does not reach where it should go)
}
export { deepest, DEEP, addAlong };
export const known = (S) => !S.carry && S.body.torso.seg?.length === 3 && S.body.torso.neck && LIMBS.every((n) => S.limbs[n] && S.limbs[n].free === undefined);
export function slopesOf(ctx, v, e, { steady = false, plain = !steady, least = -Infinity, limitsToo = true } = {}) { // plain: 'miss' as limitsOf gives it (× 100)
  const { P, limits } = e, K = v.length, row = K + (K & 1), g = ctx.geometry; const { names } = ctx.forBody.plan; useProblem(ctx); usePose(P, v); KN.fillAims(); const weight = ctx.forBody.body.mass * 9.81; useContacts(g, weight); let F = view(); F.set(e.f, A.FC);
  // the limits that are asked for: everything above `least`
  let holds = 0; if (limitsToo) { const want = at(KN.WANT), list = new Int32Array(F.buffer, KN.HOLDS, 2048); F.fill(NaN, want, want + A.I_COUNT); for (const [k, x] of limits) { const i = names.idOf(k); if (i < 0) continue; if (i < HOLD) F[want + i] = x; else if (x > least) list[holds++] = i - HOLD; } }
  const own = !!e.missed, done = KN.slopesA(steady, limitsToo, least, g.n, g.nf, g.m, g.hooks, own ? 1 : 0, e.slack || 0, weight); if (!done) return null;
  if (done === 2) { const least = KN.looser(INSIDE); if (Number.isNaN(least) || !KN.second(row, g.n, g.m, least, INSIDE)) return null; }
  const r = KN.slopesB(own || done === 2, limitsToo, plain, holds); F = view(); // (the kernel can have asked for more memory: the old view is empty then)
  const nu = r & 65535, rows = r >>> 16, L = new Map(), fl = {}, xy = new Float64Array(2 * K);
  // Two copies of the memory instead of a list of its own for every limit (making one costs more than filling it): `keep` = what goes on to the search and between workers, `work` = what is read once
  const lr = rows * row, keep = new Float64Array(lr + 5 * K), un = nu * K, jn = A.R_ROWS * row, work = new Float64Array(jn + un), part = (i, n) => keep.subarray(i, i + n), copy = (to, i, p, n) => to.set(F.subarray(at(p), at(p) + n), i); copy(keep, 0, KN.LROW, lr); copy(keep, lr, KN.GOUT, K); copy(keep, lr + K, KN.FLOUT, 4 * K); copy(work, 0, KN.JM, jn); copy(work, jn, KN.UOUT, un); const J = new Places(work.subarray(0, jn), K);
  if (rows) { const list = new Int32Array(F.buffer, KN.LIST, rows), hold = new Int32Array(F.buffer, KN.HOLDS, holds); for (let i = 0; i < rows; i++) { const k = list[i], h = k < 1000 ? 0 : hold[k - 1000]; L.set(k < 1000 ? names.names[k] : names.holdName(h), part(i * row, K)); } }
  J.lagged = LIMBS.filter((n) => ctx.S.limbs[n].loose && P.lag > 0); LIMBS.forEach((n, i) => { fl[n] = part(lr + K + i * K, K); }); for (let i = 0; i < 2; i++) for (let j = 0; j < K; j++) xy[i * K + j] = J.list[(A.R_XY + i) * row + j] * ctx.scale[j];
  return { U: work.subarray(jn), nu, u: Array.from(F.subarray(at(KN.QOUT), at(KN.QOUT) + nu)), L, g: part(lr, K), fl, J, xy, K };
}
