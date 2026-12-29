// Step 1: how far a pose is from being allowed, without jumps. The verdict (allowed or not) stays that of limitsOf (stanceCost.js); only the number that says how much changes, and only where a
// limit is broken. A search with slopes needs that: it looks at how the number changes to find the way back.
//
//   steadyJoints(P, body, limits)  joint limits of a limb with a broken joint limit, in place
//   suddenStep(at, end, names)     how suddenly a joint moves in a finished path, as the game shows it: { jump: m/s, jumpAt } (only reported, never refused; JUMP = above this it shows)
//   signedReach(P, S)              m: how much every limb falls short (> 0) or how much room is left (< 0), when the hip bone may slide parallel to the wall
//
// Where the plain angles jump although the pose hardly changes:
//   - thigh nearly straight out to the side: flexion and rotation turn 180° there (gimbal). Never allowed (abduction ends at 75°); there they count less and less, abduction shows the way back
//   - an angle that passes ±180°: far too much one way becomes far too much the other way. Here the excess is measured to the nearest end of the range, over whichever side
//   - upper arm straight across the chest to the other side (rotation), fingers square to the forearm (the other wrist angle): the same as the thigh
import * as Same from './sameMath.js';
import { bounds, boundsOf, jointsFor } from './anatomy.js';

const D = Math.PI / 180, ACROSS = 1 - Same.cos(30 * D), SQUARE = Same.sin(10 * D); // where the angles start to count less: outside what is allowed [30° and 10°: assumption]
// A sudden step: a joint that is faster in one frame of the screen than in the frame before AND the frame after it (m/s more). Whether such a step falls inside one frame or is cut in two is chance, so
// the same movement is looked at with STARTS different starts of the frames. at(t) = the places of the joints ([x, y, z] each) t seconds after the start. The one measure for the path search
// (pathSearch.js: the computed pose) and the test in the page (tools/plannedTest.js: the drawn model).
export const JUMP = 1; // m/s = 1.7 cm in one frame [assumption]
const RATE = 60, STARTS = 8;
export const JOINTS = ['lh', 'rh', 'lf', 'rf'].flatMap((n) => (n[1] === 'h' ? ['shoulder', 'elbow', 'wrist'] : ['hip', 'knee', 'ankle']).map((x) => `${n} ${x}`)).concat(['hips', 'head']);
export function suddenStep(at, end, names = JOINTS) {
  const out = { jump: 0 };
  for (let o = 0; o < STARTS; o++) {
    const steps = []; let last = null; for (let t = o / STARTS / RATE; t < end; t += 1 / RATE) { const now = at(t); if (last) steps.push(now.map((p, j) => len(p, last[j]) * RATE)); last = now; }
    for (let k = 0; k < steps.length; k++) for (const j of steps[k].keys()) { const d = steps[k][j] - Math.max(steps[k - 1]?.[j] ?? 0, steps[k + 1]?.[j] ?? 0); if (d > out.jump) { out.jump = d; out.jumpAt = `${names[j]} ${Math.round(100 * (k + 1 + o / STARTS) / RATE) / 100} s`; } }
  }
  return out;
}
const len = (a, b) => Same.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// x on the turn of the circle where the nearest end of [−lo, hi] is the one it is compared with
const turned = (x, lo, hi) => { const mid = (hi - lo) / 2; return x - 360 * Math.round((x - mid) / 360); };

// One limb: null when all its joint limits hold, else { a: angles in the steady notation, w: how much each still counts (1 … 0 where it loses its meaning), ends: { angle: [lo, hi] }, side }
function steady(P, body, n) {
  const a0 = P.ang[n]; if (!a0) return null; const hand = n[1] === 'h', part = hand ? 'arm' : 'leg', J = jointsFor(body), { lim } = J, K = lim.knee, A = lim.ankle;
  const yaw = (a) => { const k = Math.min(1, a.kflex / 90); return [K.er[1] * k + A.yawOut[1], K.ir[1] * k + A.yawIn[1]]; }; let B = boundsOf(part, a0, J), broken = false;
  if (!hand) { const [lo, hi] = yaw(a0); broken = a0.yaw > hi || -a0.yaw > lo; } for (const k in B) { const q = B[k]; if (Number.isFinite(q.x) && ((q.hi && q.x > q.hi[1][1]) || (q.lo && -q.x > q.lo[1][1]))) broken = true; } if (!broken) return null;
  const a = { ...a0 }, w = {}, ends = {}; let side = 1;
  if (!hand) {
    if (Math.abs(a.abd) > 90) { a.abd = (a.abd > 0 ? 180 : -180) - a.abd; a.flex -= 180; a.rot -= 180; } // back to the notation with abduction up to 90°
    a.flex = turned(a.flex, lim.hip.ext[1], lim.hip.flex[1]); side = w.flex = w.rot = Math.min(1, Same.cos(a.abd * D) / Same.cos(lim.hip.abd90[1] * D)); // (from the furthest it can be spread on)
  } else {
    const h = P.el[n].map((x, i) => (x - P.sh[n][i])), r = body.rest[n], C = P.chest, hb = [0, 1, 2].map((i) => C.r[i] * r[0] + C.u[i] * r[1] + C.f[i] * r[2]); w.rot = Math.min(1, (1 + (h[0] * hb[0] + h[1] * hb[1] + h[2] * hb[2]) / (Same.size(h) * Same.size(hb))) / ACROSS);
    const z = body.zero[n], f = (a.wflex + z.wflex) * D, v = (a.wdev + z.wdev) * D, along = 1 / Math.sqrt(1 + Same.sq(Same.tan(f)) + Same.sq(Same.tan(v))); w.wflex = Math.min(1, along / Math.abs(Same.cos(f)) / SQUARE); w.wdev = Math.min(1, along / Math.abs(Same.cos(v)) / SQUARE);
  }
  B = bounds(part, a, J);
  for (const k in B) {
    const q = B[k]; if (!Number.isFinite(q.x)) continue; let hi = q.hi?.[1][1], lo = q.lo?.[1][1]; if (k === 'abd' && side < 1) { hi = side * hi + (1 - side) * lim.hip.abd90[1]; lo = side * lo + (1 - side) * lim.hip.add90[1]; }
    if (hi !== undefined && lo !== undefined && k !== 'abd') a[k] = turned(a[k], lo, hi); ends[k] = [lo, hi, q];
  }
  if (!hand) { const [lo, hi] = yaw(a); a.yaw = turned(a.yaw, lo, hi); ends.yaw = [lo, hi, null]; }
  return { a, w, ends };
}
export function steadyJoints(P, body, limits) {
  for (const n of ['lh', 'rh', 'lf', 'rf']) {
    const s = steady(P, body, n); if (!s) continue;
    for (const k in s.ends) { const [lo, hi, q] = s.ends[k], x = s.a[k], f = (s.w[k] ?? 1) / 100; if (hi !== undefined) limits.set(q ? `${n} ${q.hi[0]}` : `${n} foot in`, f * (x - hi)); if (lo !== undefined) limits.set(q ? `${n} ${q.lo[0]}` : `${n} foot out`, f * (-x - lo)); }
  }
}
// The pose with the angles of a limb (or back) that breaks its limits held at the end of the range: tendons and strength have no meaning beyond it (their moment grows like eˣ there and would drown
// the rest). A pose that keeps all its limits comes back unchanged, so its cost is the same.
export function heldAngles(P, body) {
  let ang = null; const S = jointsFor(body).lim.spine, c = P.ang.spine, hold = (x, lo, hi) => Math.max(-lo, Math.min(hi, x));
  for (const n of ['lh', 'rh', 'lf', 'rf']) { const s = steady(P, body, n); if (!s) continue; const a = s.a; for (const k in s.ends) { const lo = s.ends[k][0] ?? 0, hi = s.ends[k][1], w = s.w[k] ?? 1, mid = (hi - lo) / 2; a[k] = mid + w * (hold(a[k], lo, hi) - mid); } (ang ||= { ...P.ang })[n] = a; }
  if (c && (c.flex > S.flex[1] || -c.flex > S.ext[1] || Math.abs(c.lat) > S.lat[1] || Math.abs(c.rot) > S.rot[1])) (ang ||= { ...P.ang }).spine = { ...c, flex: hold(c.flex, S.ext[1], S.flex[1]), lat: hold(c.lat, S.lat[1], S.lat[1]), rot: hold(c.rot, S.rot[1], S.rot[1]) };
  return ang ? { ...P, ang } : P;
}

// min over the place (x, y) of the hip bone of the largest (distance shoulder–wrist or hip–ankle − length): one convex problem in two unknowns. More room than ROOM: just ROOM.
const ROOM = 0.03; // m [assumption: a step does not use up more]
export function signedReach(P, S, eps, why = null) { // why: receives { value, pull: [[limb, slope to the vector root → end]] } for the slopes
  const q = [], F = S.frame, { body } = S, who = []; let short = -ROOM, close = null;
  for (const n of ['lh', 'rh', 'lf', 'rf']) {
    const c = S.limbs[n]; if (!c || c.loose) continue; const hand = n[1] === 'h', [l1, l2] = hand ? body.arm[n] : body.leg[n], end = hand ? P.wr[n] : P.an[n], root = hand ? P.sh[n] : P.hip[n], d = [0, 1, 2].map((i) => end[i] - root[i]), along = (k) => d[0] * k[0] + d[1] * k[1] + d[2] * k[2];
    q.push([along(F.u), along(F.v), Same.sq(along(F.n)), l1 + l2 - eps]); const x = Math.abs(l1 - l2) + eps - Same.size(d); if (x > short) { short = x; close = [n, d]; } if (why) who.push([n, d]);
  }
  const at = why && [0, 0, 0], m = minmax(q, at), out = Math.max(short, m); if (!why) return out;
  why.value = out; why.pull = []; if (out <= -ROOM) return out; if (short >= m) { const [n, d] = close, l = Same.size(d); why.pull.push([n, d.map((x) => -x / l)]); return out; }
  // the largest of the distances is least at (x, y): the 1, 2 or 3 limbs that hold it there share the slope so that nothing is left in the plane (envelope theorem)
  const [x, y] = at, on = q.map(([a, b, z, R], i) => { const s = Math.sqrt(Same.sq(x - a) + Same.sq(y - b) + z) || 1e-12; return { i, v: s - R, gx: (x - a) / s, gy: (y - b) / s, s }; }).sort((a, b) => b.v - a.v).filter((r) => r.v > m - 1e-7).slice(0, 3); let share = [1];
  if (on.length === 2) { const a = Same.hypot(on[0].gx, on[0].gy), b = Same.hypot(on[1].gx, on[1].gy); share = a + b > 1e-12 ? [b / (a + b), a / (a + b)] : [1, 0]; }
  if (on.length === 3) { const [a, b, c] = on, det = (b.gx - a.gx) * (c.gy - a.gy) - (c.gx - a.gx) * (b.gy - a.gy); if (Math.abs(det) > 1e-12) { const p = (-a.gx * (c.gy - a.gy) + (c.gx - a.gx) * a.gy) / det, r = (-(b.gx - a.gx) * a.gy + a.gx * (b.gy - a.gy)) / det; share = [1 - p - r, p, r]; } else share = [1, 0, 0]; }
  on.forEach((r, k) => { const [n, d] = who[r.i], z = (d[0] * F.n[0] + d[1] * F.n[1] + d[2] * F.n[2]) / r.s; why.pull.push([n, [0, 1, 2].map((c) => share[k] * (z * F.n[c] - r.gx * F.u[c] - r.gy * F.v[c]))]); }); return out;
}
// min over p of max_i √(|p − c_i|² + z_i) − R_i: the answer hangs on 1, 2 or 3 of the discs. Newton on those that hold it up, starting from where it is now.
function minmax(q, at = null) {
  const f = (x, y) => { let m = -Infinity; for (const [a, b, z, R] of q) m = Math.max(m, Math.sqrt(Same.sq(x - a) + Same.sq(y - b) + z) - R); return m; };
  if (!q.length || f(0, 0) <= -ROOM) return -ROOM;
  let best = Infinity; const n = q.length, offer = (x, y) => { const v = f(x, y); if (v < best) { best = v; if (at) { at[0] = x; at[1] = y; } } }; // the value at the answer; every other candidate is higher
  for (const [a, b] of q) offer(a, b);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { // two: on the line between the centres, where both are equal
    const A = q[i], B = q[j], g = (t) => { const x = A[0] + (B[0] - A[0]) * t, y = A[1] + (B[1] - A[1]) * t; return Math.sqrt(Same.sq(x - A[0]) + Same.sq(y - A[1]) + A[2]) - A[3] - Math.sqrt(Same.sq(x - B[0]) + Same.sq(y - B[1]) + B[2]) + B[3]; };
    if (g(0) * g(1) < 0) { let l = 0, h = 1; const up = g(1) > 0; for (let k = 0; k < 40; k++) { const t = (l + h) / 2; if (g(t) > 0 === up) h = t; else l = t; } const t = (l + h) / 2; offer(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t); }
    for (let k = j + 1; k < n; k++) { // three: all equal
      const Q3 = [A, B, q[k]]; let x = (A[0] + B[0] + Q3[2][0]) / 3, y = (A[1] + B[1] + Q3[2][1]) / 3;
      for (let it = 0; it < 30; it++) { const e = Q3.map(([a, b, z, R]) => { const s = Math.sqrt(Same.sq(x - a) + Same.sq(y - b) + z) || 1e-9; return [(x - a) / s, (y - b) / s, s - R]; }), p = [e[1][0] - e[0][0], e[1][1] - e[0][1], e[0][2] - e[1][2]], r = [e[2][0] - e[0][0], e[2][1] - e[0][1], e[0][2] - e[2][2]], det = p[0] * r[1] - p[1] * r[0]; if (Math.abs(det) < 1e-9) break; let dx = (p[2] * r[1] - p[1] * r[2]) / det, dy = (p[0] * r[2] - p[2] * r[0]) / det; const l = Same.hypot(dx, dy); if (l > 0.3) { dx *= 0.3 / l; dy *= 0.3 / l; } x += dx; y += dy; if (l < 1e-13) break; }
      if (Number.isFinite(x + y)) offer(x, y);
    }
  }
  return Math.max(-ROOM, best);
}
