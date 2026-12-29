// Step 1: the whole path of a move at once, with slopes (sequential quadratic programming; the TrajOpt family, Schulman et al. 2014).
// Same path (movePath.js: clamped quadratic B-spline in the 17 numbers), same path cost, same limits as planPath; only the way of searching is different:
// all control points move together, so the path does not get stuck where one point alone cannot improve anything.
//
//   refinePath(move, C, { m }) → { C, J, ok, iterations, evals }
//
// Per round, for every pose of the path: cost, limits and their slopes (differences over the 17 numbers). From those a quadratic model of the whole path:
//   cost of a pose = Σ u² (fastStatics.js, elastic) → Gauss-Newton: u is linearised, so the curvature is known at once
//   time of a step = the largest of the speed limits → one unknown t per step, t ≥ every linearised speed limit (exact at the kinks, where a fast path ends up)
//   time × cost → t·c ≤ t₀c₀ + t₀Δc + c₀Δt + ½(c₀/t₀ Δt² + t₀/c₀ Δc²): never below the true product, equal and with the same slope at the current path
//   limits → linearised; a pose that breaks one now gets one unknown e ≥ 0 with price RHO (exact penalty), so there is always an answer
// The quadratic problem is made and solved in WebAssembly (pathModel.js); the step is kept within a box that grows and shrinks with how well the model did.
import * as Same from './sameMath.js';
import { problemAt, extraLimits, extraSlopes, stepTime, curve, frames, placeOn, LOOK_TIME, spansOf, SPREAD, LIMBS, flexOf, sameBody, touches, evalFrame, fineFrames, frameTol } from './movePath.js';
import { REACH_EPS } from './stancePose.js';
import { SCALE } from './stanceCost.js';
import { dot } from './body/mass.js';
import { steadyJoints, signedReach } from './pathLimits.js';
import { addAlong } from './poseSlopes.js';
import { pathModel } from './pathModel.js';
import { paceOf } from './makeRoom.js';

let N = 17, SC = SCALE; // numbers of a pose of the path and their typical steps: those of the move (set by refinePath)
const D = Math.PI / 180, MARGIN = 2e-4; // the linearised limits keep this distance (as stanceSearch.js) [assumption]
// … but never more than half the room of the two stances at the ends, limit by limit: those are fixed, and a shoe on a hold may stand 0.04 mm from the wall. Asking for more there can never be met: every
// step is then judged by that and the search gets stuck.
let FIX = null; export const setFixed = (l) => { FIX = l; }; // (trial coarse to fine: these numbers stay as they are)
let ROOM = new Map(); const marginOf = (k) => ROOM.get(k) ?? MARGIN;
const nearOf = (e) => { if (!Number.isFinite(e.cost)) return e.over + MARGIN; let m = -1; for (const [k, x] of e.limits) { const y = x + marginOf(k); if (!(y <= m)) m = Number.isFinite(y) ? y : 10; } return m; };
const CLOSE = 5e-5; // m: what the poses in between keep from a limit; the game draws straight lines between frames, which strays 0.03 mm from the path [measured]
const LOOKS = 12; // times that poses in between may be added [assumption]
const H = 1e-4; // step of the differences, in typical steps (as stanceSearch.js)

// ---- the poses of the path and how they depend on the control points ----
// win = [first, last] control point that may move (none = all). mid(a, b): the pose halfway two poses of the same span.
// spline weight of every control point in a pose; same = the second time a pose at a phase border comes by (its own limits, no time)
function layout(move, m, win = null, pieces = 0) {
  const spans = spansOf(move, pieces), n = spans.length, air = spans.filter((p) => p === 1).length, [lo, hi] = win || [1, n], one = Array.from({ length: n + 2 }, (_, i) => Array.from({ length: n + 2 }, (_q, j) => +(i === j)));
  const path = { spans, at: curve(one) }, first = [0, 1, 2].map((p) => spans.indexOf(p)), count = [0, 1, 2].map((p) => spans.filter((x) => x === p).length);
  const pose = (f, same = false) => ({ phase: f.phase, u: f.u, w: f.v.map((x, k) => [k, x]).filter(([, x]) => x > 1e-12), same }), ways = (f) => { f.moves = f.w.filter(([k]) => k >= lo && k <= hi).map(([k, x]) => [(k - lo) * N, x]); return f; };
  const list = frames(path, m).map((f, i, all) => pose(f, i > 0 && all[i - 1].phase !== f.phase)); list.forEach((f, i) => { f.air = f.phase === 1 && !f.same ? 1 / (m * air) : i && !f.same ? paceOf(move.room, list[i - 1], f) : 0; ways(f); }); // (air: the least time of this step, as a part of a whole reach)
  const mid = (a, b) => { const t = (a.u + b.u) / 2 * count[a.phase], s = Math.min(count[a.phase] - 1, Math.floor(t)), f = ways(pose(placeOn(path, path.at, first[a.phase] + s, t - s))); f.air = b.air / 2; return f; };
  return { n, list, lo, hi, mid };
}
const at = (C, f) => { const v = new Array(N).fill(0); for (const [k, x] of f.w) for (let i = 0; i < N; i++) v[i] += x * C[k][i]; return v; };
// limits that only exist on the path; the limb on its hold also says how far inside it is: a limit that is flat until it breaks cannot be seen coming
function pathLimits(move, f, P, out) {
  steadyJoints(P, move.before.body, out);
  if (out.has('miss')) { const S = problemAt(move, f.phase, f.u).situation, far = S.carry ? (P.miss > 1e-5 ? P.miss : -0.01) : signedReach(P, S, REACH_EPS); out.set('miss', P.miss > 1e-5 ? Math.max(far, 1e-6) : Math.min(far, 0)); } // (in metres like the others, and also how much room is left)
  sameBody(move, f.phase, f.u, P, out); if (f.phase !== 1) return; if (move.extra) for (const [k, x] of extraLimits(move, 1, P, f.u)) out.set(k, x);
  // over the whole reach, not only at its ends: a hand or foot that waits for the body does so on a straight arm or leg, and the elbow or knee snaps straight (170° → 180° in 4 ms)
  if (move.how === 'hold' || touches(move, f.u)) { const L = move.limb, [a, b, l] = move.kind === 'h' ? [P.sh[L], P.wr[L], move.before.body.arm[L]] : [P.hip[L], P.an[L], move.before.body.leg[L]]; out.set('limb on its hold', P.lag > 0 ? P.lag : Same.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - l[0] - l[1] + 1e-6); }
}
// One pose of the path → { cost, u, limits, P, w, over: the limit that is broken most (≤ 0 = none), top: its name }
export function lookAt(move, f, v) { const r = problemAt(move, f.phase, f.u).eval(v, { open: true, light: true, elastic: true }); return finish(move, f, v, r); }
// Two contacts or one: the balance also moves the hip bone in depth (stancePose.js), so there number 2 is not where it is. The speed limit of the hip counts its true way: without the depth the model
// expects time to be won that is not there, and its steps shrink to nothing (0.6 to 0.8 of the cost of a move on two hands). → its true depth in the stance frame, or null: number 2 is right
const depthOf = (move, f, P) => { const S = problemAt(move, f.phase, f.u).situation, F = S.frame; return S.carry ? dot([P.X[0] - F.o[0], P.X[1] - F.o[1], P.X[2] - F.o[2]], F.n) : null; };
// Room for the thighs, for a first path only (fastMove.js, `loose`): the search may pass there and is brought back to the real limit after it. The checks do not know it (evalFrame)
const SLACK = 'own thighs'; let slack = 0; export const setSlack = (x) => { slack = x; };
function finish(move, f, v, r) {
  const w = v.slice(), deep = depthOf(move, f, r.P); w[0] = r.P.xy[0]; w[1] = r.P.xy[1]; if (deep !== null) w[2] = deep; pathLimits(move, f, r.P, r.limits); if (slack) r.limits.set(SLACK, r.limits.get(SLACK) - slack); r.w = w; r.deep = deep !== null; r.leg = move.how !== 'hold'; r.lean = move.lean; r.over = -1; r.top = '';
  if (!Number.isFinite(r.cost)) { r.over = 10; r.top = 'equilibrium'; } else for (const [k, x] of r.limits) if (!(x <= r.over)) { r.over = Number.isFinite(x) ? x : 10; r.top = k; } return r;
}
// Its slopes per typical step → { U: [17 × Float64Array], w: [17 × [x, y]] (and the depth, where the balance decides it), L: Map(limit → Float64Array(17)), g: slope of the cost }
export function slopesAt(move, f, v, e) { return (!slow && exactAt(move, f, v, e)) || aroundAt(move, f, v, e); }
let slow = false; export const setSlow = (x) => { slow = x; }; // (only to compare)
function exactAt(move, f, v, e) { // exact slopes (poseSlopes.js) where they are known
  const pb = problemAt(move, f.phase, f.u), q = pb.slopes(v, e, { steady: true, least: FAR }); if (!q || q.nu !== e.u.length) return null; const { L, J, nu } = q, S = pb.situation, K = N, zero = () => new Float64Array(K);
  const miss = e.limits.get('miss'); if (miss !== undefined) { const g = zero(), why = {}; signedReach(e.P, S, REACH_EPS, why); if (e.P.miss > 1e-5 ? why.value > 1e-6 : why.value < 0) for (const [n, k] of why.pull) { addAlong(g, J.end[n], k); addAlong(g, J.root[n], k, -1); } for (let j = 0; j < K; j++) g[j] *= SC[j]; L.set('miss', g); }
  if (f.phase === 1) for (const [k, g] of extraSlopes(move, e.P, J, e.limits, FAR, f.u)) L.set(k, g);
  for (const [k, x] of e.limits) if (x > FAR && !L.has(k)) return null; // (a limit nobody knows here)
  const U = Array.from({ length: K }, (_, j) => { const a = new Float64Array(nu); for (let k = 0; k < nu; k++) a[k] = q.U[k * K + j]; return a; }); return { U, w: U.map((_, j) => [q.xy[j], q.xy[K + j]]), L, g: q.g, fl: q.fl };
}
function aroundAt(move, f, v, e) {
  const q = problemAt(move, f.phase, f.u).around(v, H, e), U = [], w = [], fl = Object.fromEntries(LIMBS.map((n) => [n, new Float64Array(N)])), L = new Map(), g = new Float64Array(N), u0 = q.u; for (const [k, x] of e.limits) if (x > FAR) L.set(k, new Float64Array(N));
  for (let j = 0; j < N; j++) {
    const t = q.turns?.[j], du = new Float64Array(u0 ? u0.length : 0); U.push(du); if (!t) { w.push(e.deep ? [0, 0, 0] : [0, 0]); continue; }
    for (let k = 0; k < du.length; k++) { du[k] = (t.u[k] - u0[k]) / t.s; g[j] += 2 * u0[k] * du[k]; } const deep = depthOf(move, f, t.P); w.push([(t.P.xy[0] - e.w[0]) / t.s, (t.P.xy[1] - e.w[1]) / t.s, ...(deep === null ? [] : [(deep - e.w[2]) / t.s])]); for (const n of LIMBS) fl[n][j] = (flexOf(t.P, n) - flexOf(e.P, n)) / t.s;
    pathLimits(move, f, t.P, t.limits); for (const [k, x] of t.limits) { const a = L.get(k); if (a) a[j] = (x - e.limits.get(k)) / t.s; }
  }
  return { U, w, L, g, fl, exact: false };
}
// The slopes after a step, without computing them again: the smallest change that explains what the step did (Broyden 1965; MINPACK does the same as long as the steps go well)
function nudge(q, v0, v1, e0, e1) {
  const d = v1.map((x, j) => (x - v0[j]) / SC[j]); let dd = 0; for (const x of d) dd += x * x; if (dd < 1e-16 || !e1.u || e1.u.length !== e0.u?.length) return q;
  const n = e1.u.length, U = q.U.map((a) => a.slice()), g = new Float64Array(N), L = new Map(), w = q.w.map((a) => a.slice());
  for (let k = 0; k < n; k++) { let y = e1.u[k] - e0.u[k]; for (let j = 0; j < N; j++) y -= U[j][k] * d[j]; y /= dd; for (let j = 0; j < N; j++) U[j][k] += y * d[j]; }
  for (let j = 0; j < N; j++) for (let k = 0; k < n; k++) g[j] += 2 * e1.u[k] * U[j][k];
  for (let c = 0; c < w[0].length; c++) { let y = e1.w[c] - e0.w[c]; for (let j = 0; j < N; j++) y -= w[j][c] * d[j]; y /= dd; for (let j = 0; j < N; j++) w[j][c] += y * d[j]; }
  for (const [k, x] of e1.limits) { if (!(x > FAR)) continue; const a = q.L.get(k), x0 = e0.limits.get(k); if (!a || x0 === undefined) return null_(q); const b = a.slice(); let y = x - x0; for (let j = 0; j < N; j++) y -= b[j] * d[j]; y /= dd; for (let j = 0; j < N; j++) b[j] += y * d[j]; L.set(k, b); }
  return { U, w, L, g, fl: q.fl };
}
const null_ = (q) => ({ ...q, renew: true }); // (a limit came near that was not looked at before: this pose needs real slopes)
const FAR = -0.3; // m: limits further away than this are not looked at in one step [assumption: a step never moves anything that far]

export const sizeOf = (move) => { N = move.n; SC = move.scale; }; // (speed trial: lookAt / slopesAt in a worker that never ran refinePath)
const FINE = 5; // poses per span: a path with fewer is a rough one, a first guess
export function refinePath(move, C0, options) { if ((slack || options?.m < FINE) && move.rough) move = move.rough; N = move.n; SC = move.scale; return refine(move, C0, options); }
function refine(move, C0, { m = 5, iterations = 60, box = 1, tol = 1e-3, rho = 100, check = 0, log = null, extra = [], reuse = 2, tried = null, stop = null, win = null, floor = 0 } = {}) { // floor: keep at least this far (m) from every limit, also from one that an end pose almost touches
  const { n, list, lo, hi } = layout(move, m, win, C0.length - 2), nv = N * (hi - lo + 1), count = list.length, T = { eval: 0, slope: 0, qp: 0 }; let evals = 0, slopes = 0, C = C0.map((c) => Array.from(c));
  const clock = (k, f) => { const t = performance.now(), r = f(); T[k] += performance.now() - t; return r; };
  const step = (a, b) => { let t = 0; for (let i = 0; i < N; i++) t += Same.sq((a.w[i] - b.w[i]) / SC[i]); return Math.sqrt(t / 17); };
  const watch = extra.slice(); // poses between the ones that count: only their limits (see `check`)
  const total = (E) => { let J = 0, bad = 0, worst = -1, top = ''; for (let i = 0; i < E.length; i++) { const e = E[i]; if (i && i !== count - 1) bad += Math.max(0, nearOf(e)); if (e.over > worst) { worst = e.over; top = `${i} ${e.top}`; } if (i && i < count) J += (e.t = stepTime(E[i - 1], e, list[i].air)) * (Number.isFinite(e.cost) ? e.cost : 1e3) + SPREAD * step(E[i - 1], e); } return { J, bad, worst, top }; };
  const all = (Q, ends) => clock('eval', () => [...list, ...watch].map((f, i) => { if (ends && !f.moves.length) return ends[i]; evals++; return lookAt(move, f, at(Q, f)); }));
  ROOM = new Map(); let E = all(C); for (const e of [E[0], E[count - 1]]) if (Number.isFinite(e.cost)) for (const [k, x] of e.limits) ROOM.set(k, Math.max(floor, Math.min(marginOf(k), -0.5 * x)));
  // The same for the fingers of a hand just off or just on its hold: a small hold puts them exactly at their limit there (`spare`, movePath.js), whatever the body does. The limit itself stays.
  if (move.spare) for (let i = 1; i < count - 1; i++) if (list[i].phase === 1 && move.spare[list[i].u] > 0) { const k = `${move.limb} fingers wall`, x = E[i].limits?.get(k); if (x <= 0) ROOM.set(k, Math.min(marginOf(k), -0.5 * x)); }
  let now = total(E), best = null, D0 = box, G = null, it = 0, stuck = false, checked = !check, rejected = 0, quiet = 0, rounds = 0, stale = 0, dearer = 0; const keep = () => { if (now.worst <= 0 && (!best || now.J < best.J) && !(check && E.some((e, i) => i && i !== count - 1 && tooClose(e)))) best = { J: now.J, C: C.map((c) => c.slice()) }; }; keep(); log?.(0, now, D0, evals);
  const merit = (q) => q.J + rho * q.bad, M = pathModel(move, { N, SC, nv, count, marginOf, fixed: FIX });
  // Between the poses that count: is a limit broken there? Then those poses take part from now on (true: go on). Every way out of the search comes by here: a path nobody looked at in between is not `ok`
  let looks = 0; const look = () => {
    stuck = false; quiet = 0; if (!check || !best) return false; let more = between(move, best.C, m, check, watch); evals += more.looked; if (!more.length && !more.broken) { const no = refused(move, best.C, check, watch); if (no.length) more = no; } if (!more.length) { if (more.broken) log?.(it, "BROKEN " + more.broken + " " + more.what, D0, evals); checked = !more.broken; return false; }
    if (++looks > LOOKS) return false; watch.push(...more); C = best.C.map((c) => c.slice()); best = null; G = null; D0 = Math.max(D0, 0.1); iterations = Math.max(iterations, it + 30); E = all(C); now = total(E); keep(); log?.(it, now, D0, evals, null); return true;
  };
  while (it < iterations) {
    if (stop?.(it, now)) break; it++; const F0 = [...list, ...watch]; if (G) G = clock('slope', () => G.map((q, i) => { if (!q?.renew) return q; slopes++; return slopesAt(move, F0[i], at(C, F0[i]), E[i]); })); if (!G) { G = clock('slope', () => E.map((e, i) => { if (!F0[i].moves.length) return null; slopes++; return slopesAt(move, F0[i], at(C, F0[i]), e); })); stale = 0; }
    const bad = []; E.forEach((e, i) => { if (F0[i].moves.length && nearOf(e) > 0) bad.push(i); });
    let s = clock('qp', () => M.ask(F0, E, G, bad, D0, rho)); if (!s) { log?.(it, 'no answer', D0, evals); D0 *= 0.3; if (D0 < 1e-3) { if (!look()) break; } continue; }
    const go = (x) => { const Q = C.map((c, k) => (k >= lo && k <= hi ? c.map((y, j) => y + x[(k - lo) * N + j] * SC[j]) : c)), F = all(Q, E); tried?.push({ Q }); return { Q, F, next: total(F) }; };
    let pred = s.pred; for (const i of bad) pred += rho * nearOf(E[i]);
    let r = go(s.x), gain = merit(now) - merit(r.next), again = false;
    if (gain < 0.5 * pred && r.next.bad > now.bad * 0.1 + 1e-5) { // the limits are curved: once more with their value at the new place (second-order correction)
      const s2 = clock('qp', () => M.correct(r.F)); if (s2) { const r2 = go(s2.x), g2 = merit(now) - merit(r2.next); if (g2 > gain) { r = r2; gain = g2; s = s2; again = true; } }
    }
    M.done(again); rounds += s.rounds; let big = 0; for (let a = 0; a < nv; a++) big = Math.max(big, Math.abs(s.x[a])); log?.(it, r.next, D0, evals, { gain, pred, rows: M.rows(), active: s.active, rounds: s.rounds, big, again });
    if (gain > 1e-4 * Math.abs(pred)) { const old = E, from = C; C = r.Q; E = r.F; now = r.next; if (gain > 0.5 * pred && stale < reuse) { stale++; G = clock('slope', () => G.map((q, i) => q && nudge(q, at(from, F0[i]), at(C, F0[i]), old[i], E[i]))); } else G = null; keep(); if (gain > 0.7 * pred && big > 0.9 * D0) D0 = Math.min(4, D0 * 2); else if (gain < 0.25 * pred) D0 = Math.max(big * 0.5, 1e-3); } else { rejected++; if (stale) { G = null; D0 = Math.min(D0, big) * 0.7; } else D0 = Math.min(D0, big) * 0.35; if (D0 < 1e-3) stuck = true; }
    if (now.worst <= 0 && pred < tol * now.J) { if (stale) G = null; quiet++; } else quiet = 0;
    // Stuck with a limit that is still broken by a hair (< 1 mm, 0.1 degree): there the price of the limit is less than the small jumps of the cost (an arm that is nearly straight). Then the price goes up, so that the limit goes first
    // (exact penalty: the price has to be above the multipliers; Nocedal & Wright 2006, §18.5). The limit itself stays where it is.
    if ((stuck || quiet >= 2 || it === iterations) && !best && dearer < 2 && now.worst < 1e-3) { dearer++; rho *= 30; D0 = 0.05; G = null; stuck = false; quiet = 0; iterations = Math.max(iterations, it + 10); } // (also: nothing broken and nothing to gain, but nearer to a limit than a path may stay, see tooClose)
    if ((quiet >= 2 || stuck || (dearer && best) || it === iterations) && !look()) break; // (at the higher price the cost hardly counts any more: the first one that passes is good enough) nothing left to gain, no step helps any more, or no rounds left
  }
  return { C: best ? best.C : C, J: best ? best.J : now.J, ok: !!best && checked, last: { ...now, C }, iterations: it, rejected, evals, slopes, rounds, watch: watch.length, poses: watch, T };
}
// Too near a limit to be sure of what lies between two poses. Never more than half of what the search itself keeps (marginOf). The best path so far has to pass this too: one that does not would
// be refused in the end, and the good one after it forgotten
function tooClose(e) { if (!Number.isFinite(e.cost) || e.over > 0) return true; for (const [k, x] of e.limits) if (x > -Math.min(CLOSE, marginOf(k) / 2)) return true; return false; }
// Which poses of a row to add: for EVERY limit the worst pose of each stretch where it is broken (or too near). With only the worst pose of all limits together,
// a second limit in the same stretch waits for a next round: up to twelve rounds of adding on one path, and then the rounds are up (limits that hold over a whole interval, solved by local reduction: all local maxima count; Hettich & Kortanek 1993, doi 10.1137/1035089)
function peaks(E) {
  const keys = new Set(), out = new Set(); for (let i = 1; i < E.length - 1; i++) if (Number.isFinite(E[i].cost)) for (const [k, x] of E[i].limits) if (x > -Math.min(CLOSE, marginOf(k) / 2)) keys.add(k);
  const row = (on, x) => { for (let i = 1; i < E.length - 1; i++) { if (!on(i)) continue; let top = i; while (i + 1 < E.length - 1 && on(i + 1)) if (x(++i) > x(top)) top = i; out.add(top); } };
  for (const k of keys) { const near = -Math.min(CLOSE, marginOf(k) / 2), x = (i) => (Number.isFinite(E[i].cost) ? E[i].limits.get(k) ?? -Infinity : -Infinity); row((i) => x(i) > near, x); }
  row((i) => !Number.isFinite(E[i].cost) || (E[i].over > 0 && ![...E[i].limits].some(([k, x]) => keys.has(k) && x > -Math.min(CLOSE, marginOf(k) / 2))), (i) => E[i].over); // (no pose at all there)
  return [...out].sort((a, b) => a - b);
}
// Poses between the ones of the search (`check` per span, and between those as fine as LOOK_TIME) that break a limit
function between(move, C, m, check, watch) {
  const { list: some, mid } = layout(move, check, null, C.length - 2), list = [], E = [], out = []; let broken = 0; // (broken without a new pose: that pose takes part already and still breaks its limit)
  const look = (f) => lookAt(move, f, at(C, f));
  const add = (f, e, depth) => { // (first what lies between, then the pose itself)
    const a = list.at(-1), p = E.at(-1); if (a && !f.same && depth && stepTime(p, e, f.air) > LOOK_TIME) { const h = mid(a, f), q = look(h); add(h, q, depth - 1); add({ ...f, air: f.air / 2 }, e, depth - 1); return; }
    list.push(f); E.push(e);
  };
  for (const f of some) add(f, look(f), 10);
  for (let i = 1; i < E.length - 1; i++) if (tooClose(E[i])) broken++;
  for (const i of peaks(E)) out.push(list[i]);
  const key = (f) => f.phase + ':' + f.u.toFixed(9), had = new Set(watch.map(key)); return Object.assign(out.filter((f) => !had.has(key(f))), { looked: list.length, broken, what: list.flatMap((f, i) => (i && i < E.length - 1 && tooClose(E[i]) ? [`${key(f)}${had.has(key(f)) ? 'W' : ''} ${E[i].top} ${E[i].over.toExponential(1)} ` + [...E[i].limits].filter(([k, x]) => x > -Math.min(CLOSE, marginOf(k) / 2)).map(([k, x]) => k + ' ' + x.toExponential(2) + ' m ' + marginOf(k).toExponential(1)).join(',')] : [])).slice(0, 6).join(' ; ') });
}

// The final check (check() of fastMove.js) also looks at the pictures of fineFrames, and those are not all among the poses of `between`: just after a foot let go she was out of balance for 2 ms, the search said "found", the check
// refused it, and going on from there gave the same path again (vert-1, rf:g). So what that check would refuse takes part too: of every stretch the pose that is furthest over. Nothing refused = nothing changes. → poses to add
function refused(move, C, check, watch) {
  if (slack) return []; const { list, mid } = layout(move, check, null, C.length - 2), key = (f) => f.phase + ':' + f.u.toFixed(9), had = new Set(watch.map(key)), out = []; let run = null;
  for (const [i, q] of fineFrames(move, { C, spans: spansOf(move, C.length - 2) }, check).at) { let a = list[i - 1], b = list[i], f = mid(a, b), x = 0.5; for (let d = 0.25; Math.abs(x - q) > 1e-9; d /= 2) { if (q > x) { a = f; x += d; } else { b = f; x -= d; } f = mid(a, b); }
    const v = at(C, f), e = evalFrame(move, f.phase, f.u, v, { open: true }); if (Number.isFinite(e.cost) && [...e.limits].every(([k, y]) => y <= frameTol(k))) { run = null; continue; }
    const over = lookAt(move, f, v).over; if (!run) out.push(run = { f, over }); else if (over > run.over) Object.assign(run, { f, over }); }
  return out.map((q) => q.f).filter((f) => !had.has(key(f)));
}
