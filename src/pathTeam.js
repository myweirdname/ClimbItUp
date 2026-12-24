// Speed trial: MADE by tools/makeTeam.py from pathSQP.js, do not edit. refinePath with the poses and slopes of one path divided over all workers:
//   makeTeam({ looks(list), slopes(list) }) → async refinePath; list = [{ phase, u, v }] → results of lookAt / slopesAt in the same order (doLooks, doSlopes: in a worker)
import { lookAt, slopesAt, sizeOf } from './pathSQP.js';
import { problemAt, extraLimits, stepTime, curve, frames, placeOn, LOOK_TIME, spansOf, RATE, REACH_TIME, SPREAD, LIMBS, flexOf, sameBody, touches } from './movePath.js';
import { rotate, REACH_EPS } from './stancePose.js';
import { SCALE } from './stanceCost.js';
import { dot } from './body/mass.js';
import { steadyJoints, signedReach } from './pathLimits.js';


const small = (e) => ({ cost: e.cost, u: e.u, limits: e.limits, w: e.w, leg: e.leg, over: e.over, top: e.top, P: { pelvis: e.P.pelvis, X: e.P.X, xy: e.P.xy, ang: Object.fromEntries(LIMBS.map((n) => [n, { kflex: e.P.ang[n]?.kflex, eflex: e.P.ang[n]?.eflex }])) } });
export const doLooks = (move, list) => { sizeOf(move); return list.map((f) => small(lookAt(move, f, f.v))); };
export const doSlopes = (move, list) => { sizeOf(move); return list.map((f) => slopesAt(move, f, f.v, lookAt(move, f, f.v))); };
export function makeTeam(team) {
let N = 17, SC = SCALE; // numbers of a pose of the path and their typical steps: those of the move (set by refinePath)
const D = Math.PI / 180, MARGIN = 2e-4; // the linearised limits keep this distance (as stanceSearch.js) [assumption]
// … but never more than half the room of the two stances at the ends, limit by limit: those are fixed, and a shoe on a hold may stand 0.04 mm from the wall. Asking for more there can never be met: every
// step is then judged by that and the search gets stuck.
let ROOM = new Map(); const marginOf = (k) => ROOM.get(k) ?? MARGIN;
const nearOf = (e) => { if (!Number.isFinite(e.cost)) return e.over + MARGIN; let m = -1; for (const [k, x] of e.limits) { const y = x + marginOf(k); if (!(y <= m)) m = Number.isFinite(y) ? y : 10; } return m; };
const CLOSE = 5e-5; // m: what the poses in between keep from a limit; the game draws straight lines between frames, which strays 0.03 mm from the path [measured]
const LOOKS = 12; // times that poses in between may be added [assumption]
const H = 1e-4; // step of the differences, in typical steps (as stanceSearch.js)

// ---- min ½xᵀBx + g·x with row·x ≥ b (Goldfarb & Idnani 1983, dense B, sparse rows { i, a, b }) → { x, u, active, rounds } or null ----
// first (optional) = Uint8Array: rows that were active in a similar problem; the way starts there (the answer is the same, the way shorter)
function solveSparseQP(B, g, rows, first = null) {
  const n = g.length, L = B.map((r) => Float64Array.from(r)), m = rows.length;
  for (let i = 0; i < n; i++) { const Li = L[i]; for (let j = 0; j <= i; j++) { const Lj = L[j]; let s = Li[j]; for (let k = 0; k < j; k++) s -= Li[k] * Lj[k]; Li[j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / Lj[j]; } }
  const J = new Float64Array(n * n); // column c of L⁻ᵀ at J[c·n …]
  for (let c = 0; c < n; c++) { // rows of L⁻¹ = columns of L⁻ᵀ
    const o = c * n, Lc = L[c]; for (let k = 0; k < c; k++) { const f = Lc[k]; if (f) { const p = k * n; for (let i = 0; i <= k; i++) J[o + i] -= f * J[p + i]; } }
    J[o + c] = 1; const f = 1 / Lc[c]; for (let i = 0; i <= c; i++) J[o + i] *= f;
  }
  const x = new Float64Array(n); for (let c = 0; c < n; c++) { let s = 0; const o = c * n; for (let i = 0; i <= c; i++) s += J[o + i] * g[i]; for (let i = 0; i <= c; i++) x[i] -= s * J[o + i]; }
  const from = new Int32Array(m + 1); for (let k = 0; k < m; k++) from[k + 1] = from[k] + rows[k].i.length; const id = new Int32Array(from[m]), va = new Float64Array(from[m]), rhs = new Float64Array(m); // (rows scaled to length 1)
  const size = new Float64Array(m); for (let k = 0; k < m; k++) { const r = rows[k]; let s = 0; for (const y of r.a) s += y * y; const l = Math.sqrt(s) || 1; size[k] = l; rhs[k] = r.b / l; for (let j = 0, o = from[k]; j < r.i.length; j++, o++) { id[o] = r.i[j]; va[o] = r.a[j] / l; } }
  const R = [], act = [], on = new Uint8Array(m), d = new Float64Array(n), z = new Float64Array(n); let rounds = 0;
  const project = (f0, f1, q) => { let dd = 0, zn = 0; for (let c = 0, o = 0; c < n; c++, o += n) { let s = 0; for (let j = f0; j < f1; j++) s += J[o + id[j]] * va[j]; d[c] = s; dd += s * s; if (c >= q) zn += s * s; } z.fill(0); for (let c = q; c < n; c++) { const s = d[c]; if (s) for (let i = 0, o = c * n; i < n; i++) z[i] += s * J[o + i]; } return [dd, zn]; };
  const add = (k, u, q, zn) => { // one reflection turns d[q …] into (∓l, 0, …); the free columns of J go along (J·w = z ± l · column q is known already)
    const l = Math.sqrt(zn), sg = d[q] >= 0 ? 1 : -1, w0 = d[q] + sg * l, beta = 1 / (l * (l + Math.abs(d[q]))), oq = q * n; for (let i = 0; i < n; i++) z[i] += sg * l * J[oq + i];
    for (let c = q; c < n; c++) { const f = beta * (c === q ? w0 : d[c]); if (f) for (let i = 0, o = c * n; i < n; i++) J[o + i] -= f * z[i]; }
    const col = new Float64Array(q + 1); for (let i = 0; i < q; i++) col[i] = d[i]; col[q] = -sg * l; R.push(col); act.push({ k, u }); on[k] = 1;
  };
  const remove = (drop) => {
    on[act[drop].k] = 0; act.splice(drop, 1); R.splice(drop, 1);
    for (let c = drop; c < R.length; c++) {
      const col = R[c], a = col[c], b = col[c + 1], h = Math.hypot(a, b) || 1e-300, cs = a / h, sn = b / h, o = c * n, p = o + n; for (let i = 0; i < n; i++) { const e = J[o + i], y = J[p + i]; J[o + i] = cs * e + sn * y; J[p + i] = cs * y - sn * e; }
      for (let k = c; k < R.length; k++) { const e = R[k][c], y = R[k][c + 1]; R[k][c] = cs * e + sn * y; R[k][c + 1] = cs * y - sn * e; } R[c] = col.subarray(0, c + 1);
    }
  };
  if (first) { // start with all of those rows held at once; let go of the ones that would have to pull, until all push. Then it is a valid place for the method below to go on from
    const x0 = x.slice(); for (let k = 0; k < m && act.length < n; k++) if (first[k]) { const q = act.length, [dd, zn] = project(from[k], from[k + 1], q); if (zn > 1e-10 * dd) { add(k, 0, q, zn); rounds++; } }
    for (;;) {
      const q = act.length, w = new Float64Array(q), u = new Float64Array(q); for (let i = 0; i < q; i++) { const k = act[i].k; let s = rhs[k]; for (let j = from[k]; j < from[k + 1]; j++) s -= va[j] * x0[id[j]]; for (let j = 0; j < i; j++) s -= R[i][j] * w[j]; w[i] = s / R[i][i]; }
      for (let i = q - 1; i >= 0; i--) { let s = w[i]; for (let k = i + 1; k < q; k++) s -= R[k][i] * u[k]; u[i] = s / R[i][i]; } const pull = []; for (let i = 0; i < q; i++) if (u[i] < 0) pull.push(i);
      if (!pull.length) { x.set(x0); for (let i = 0; i < q; i++) { act[i].u = u[i]; for (let j = 0, o = i * n; j < n; j++) x[j] += w[i] * J[o + j]; } break; } for (const i of pull.reverse()) { remove(i); rounds++; }
    }
  }
  for (; rounds < 5000; rounds++) {
    let ws = -1e-9, wi = -1; for (let k = 0; k < m; k++) if (!on[k]) { let s = -rhs[k]; for (let j = from[k], e = from[k + 1]; j < e; j++) s += va[j] * x[id[j]]; if (s < ws) { ws = s; wi = k; } }
    if (wi < 0) { const u = new Float64Array(m); for (const A of act) u[A.k] = A.u / size[A.k]; return { x, u, active: act.length, rounds }; }
    const f0 = from[wi], f1 = from[wi + 1]; let up = 0;
    for (;;) {
      const q = act.length, [dd, zn] = project(f0, f1, q);
      const v = new Float64Array(q); for (let i = q - 1; i >= 0; i--) { let s = d[i]; for (let k = i + 1; k < q; k++) s -= R[k][i] * v[k]; v[i] = s / R[i][i]; } // R[k] = column k
      let t1 = Infinity, drop = -1; for (let i = 0; i < q; i++) if (v[i] > 1e-12) { const t = act[i].u / v[i]; if (t < t1) { t1 = t; drop = i; } }
      const full = zn > 1e-12 * dd; let s = -rhs[wi]; for (let j = f0; j < f1; j++) s += va[j] * x[id[j]];
      const t2 = full ? -s / zn : Infinity; if (t1 === Infinity && !full) return null;
      const t = Math.min(t1, t2); if (full) for (let i = 0; i < n; i++) x[i] += t * z[i]; for (let i = 0; i < q; i++) act[i].u -= t * v[i]; up += t;
      if (t === t2) { add(wi, up, q, zn); break; }
      remove(drop);
    }
  }
  return null;
}

// ---- the poses of the path and how they depend on the control points ----
// win = [first, last] control point that may move (none = all). mid(a, b): the pose halfway two poses of the same span.
// spline weight of every control point in a pose; same = the second time a pose at a phase border comes by (its own limits, no time)
function layout(move, m, win = null, pieces = 0) {
  const spans = spansOf(move, pieces), n = spans.length, air = spans.filter((p) => p === 1).length, [lo, hi] = win || [1, n], one = Array.from({ length: n + 2 }, (_, i) => Array.from({ length: n + 2 }, (_q, j) => +(i === j)));
  const path = { spans, at: curve(one) }, first = [0, 1, 2].map((p) => spans.indexOf(p)), count = [0, 1, 2].map((p) => spans.filter((x) => x === p).length);
  const pose = (f, same = false) => ({ phase: f.phase, u: f.u, w: f.v.map((x, k) => [k, x]).filter(([, x]) => x > 1e-12), same }), ways = (f) => { f.moves = f.w.filter(([k]) => k >= lo && k <= hi).map(([k, x]) => [(k - lo) * N, x]); return f; };
  const list = frames(path, m).map((f, i, all) => pose(f, i > 0 && all[i - 1].phase !== f.phase)); for (const f of list) { f.air = f.phase === 1 && !f.same ? 1 / (m * air) : 0; ways(f); }
  const mid = (a, b) => { const t = (a.u + b.u) / 2 * count[a.phase], s = Math.min(count[a.phase] - 1, Math.floor(t)), f = ways(pose(placeOn(path, path.at, first[a.phase] + s, t - s))); f.air = b.air / 2; return f; };
  return { n, list, lo, hi, mid };
}
const at = (C, f) => { const v = new Array(N).fill(0); for (const [k, x] of f.w) for (let i = 0; i < N; i++) v[i] += x * C[k][i]; return v; };
const turnBetween = (A, B) => { let tr = 0; for (const k of ['r', 'u', 'f']) tr += dot(A[k], B[k]); return Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) / D; };
function pelvisOf(move, v) { // axes of the pelvis alone (as torsoOf in stancePose.js)
  const F = move.before.frame; let r = F.u, u = F.v, f = [-F.n[0], -F.n[1], -F.n[2]]; const turn = (k, a) => { r = rotate(r, k, a); u = rotate(u, k, a); f = rotate(f, k, a); };
  turn(u, v[3]); turn(f, v[4]); turn(r, v[5]); return { r, u, f };
}
// limits that only exist on the path; the limb on its hold also says how far inside it is: a limit that is flat until it breaks cannot be seen coming
function pathLimits(move, f, P, out) {
  steadyJoints(P, move.before.body, out);
  if (out.has('miss')) { const S = problemAt(move, f.phase, f.u).situation, far = S.carry ? (P.miss > 1e-5 ? P.miss : -0.01) : signedReach(P, S, REACH_EPS); out.set('miss', P.miss > 1e-5 ? Math.max(far, 1e-6) : Math.min(far, 0)); } // (in metres like the others, and also how much room is left)
  sameBody(move, f.phase, f.u, P, out); if (f.phase !== 1) return; if (move.extra) for (const [k, x] of extraLimits(move, 1, P)) out.set(k, x);
  // over the whole reach, not only at its ends: a hand or foot that waits for the body does so on a straight arm or leg, and the elbow or knee snaps straight (170° → 180° in 4 ms)
  if (move.how === 'hold' || touches(move, f.u)) { const L = move.limb, [a, b, l] = move.kind === 'h' ? [P.sh[L], P.wr[L], move.before.body.arm[L]] : [P.hip[L], P.an[L], move.before.body.leg[L]]; out.set('limb on its hold', P.lag > 0 ? P.lag : Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - l[0] - l[1] + 1e-6); }
}
// One pose of the path → { cost, u, limits, P, w, over: the limit that is broken most (≤ 0 = none), top: its name }
function lookAt_(move, f, v) { const r = problemAt(move, f.phase, f.u).eval(v, { open: true, light: true, elastic: true }); return finish(move, f, v, r); }
function finish(move, f, v, r) {
  const w = v.slice(); w[0] = r.P.xy[0]; w[1] = r.P.xy[1]; pathLimits(move, f, r.P, r.limits); r.w = w; r.leg = move.how !== 'hold'; r.over = -1; r.top = '';
  if (!Number.isFinite(r.cost)) { r.over = 10; r.top = 'equilibrium'; } else for (const [k, x] of r.limits) if (!(x <= r.over)) { r.over = Number.isFinite(x) ? x : 10; r.top = k; } return r;
}
// Its slopes per typical step → { U: [17 × Float64Array], w: [17 × [x, y]], L: Map(limit → Float64Array(17)), g: slope of the cost }
function slopesAt_(move, f, v, e) {
  const q = problemAt(move, f.phase, f.u).around(v, H, e), U = [], w = [], fl = Object.fromEntries(LIMBS.map((n) => [n, new Float64Array(N)])), L = new Map(), g = new Float64Array(N), u0 = q.u; for (const [k, x] of e.limits) if (x > FAR) L.set(k, new Float64Array(N));
  for (let j = 0; j < N; j++) {
    const t = q.turns?.[j], du = new Float64Array(u0 ? u0.length : 0); U.push(du); if (!t) { w.push([0, 0]); continue; }
    for (let k = 0; k < du.length; k++) { du[k] = (t.u[k] - u0[k]) / t.s; g[j] += 2 * u0[k] * du[k]; } w.push([(t.P.xy[0] - e.w[0]) / t.s, (t.P.xy[1] - e.w[1]) / t.s]); for (const n of LIMBS) fl[n][j] = (flexOf(t.P, n) - flexOf(e.P, n)) / t.s;
    pathLimits(move, f, t.P, t.limits); for (const [k, x] of t.limits) { const a = L.get(k); if (a) a[j] = (x - e.limits.get(k)) / t.s; }
  }
  return { U, w, L, g, fl };
}
// The slopes after a step, without computing them again: the smallest change that explains what the step did (Broyden 1965; MINPACK does the same as long as the steps go well)
function nudge(q, v0, v1, e0, e1) {
  const d = v1.map((x, j) => (x - v0[j]) / SC[j]); let dd = 0; for (const x of d) dd += x * x; if (dd < 1e-16 || !e1.u || e1.u.length !== e0.u?.length) return q;
  const n = e1.u.length, U = q.U.map((a) => a.slice()), g = new Float64Array(N), L = new Map(), w = q.w.map((a) => a.slice());
  for (let k = 0; k < n; k++) { let y = e1.u[k] - e0.u[k]; for (let j = 0; j < N; j++) y -= U[j][k] * d[j]; y /= dd; for (let j = 0; j < N; j++) U[j][k] += y * d[j]; }
  for (let j = 0; j < N; j++) for (let k = 0; k < n; k++) g[j] += 2 * e1.u[k] * U[j][k];
  for (const c of [0, 1]) { let y = e1.w[c] - e0.w[c]; for (let j = 0; j < N; j++) y -= w[j][c] * d[j]; y /= dd; for (let j = 0; j < N; j++) w[j][c] += y * d[j]; }
  for (const [k, x] of e1.limits) { if (!(x > FAR)) continue; const a = q.L.get(k), x0 = e0.limits.get(k); if (!a || x0 === undefined) return null_(q); const b = a.slice(); let y = x - x0; for (let j = 0; j < N; j++) y -= b[j] * d[j]; y /= dd; for (let j = 0; j < N; j++) b[j] += y * d[j]; L.set(k, b); }
  return { U, w, L, g, fl: q.fl };
}
const null_ = (q) => ({ ...q, renew: true }); // (a limit came near that was not looked at before: this pose needs real slopes)
const FAR = -0.3; // m: limits further away than this are not looked at in one step [assumption: a step never moves anything that far]

const refinePath = (move, C0, options) => { N = move.n; SC = move.scale; return refine(move, C0, options); };
async function refine(move, C0, { m = 5, iterations = 60, box = 1, tol = 1e-3, rho = 100, check = 0, log = null, extra = [], reuse = 2, tried = null, stop = null, win = null } = {}) {
  const { n, list, lo, hi } = layout(move, m, win, C0.length - 2), nv = N * (hi - lo + 1), count = list.length, T = { eval: 0, slope: 0, build: 0, qp: 0 }; let evals = 0, slopes = 0, C = C0.map((c) => Array.from(c));
  const clock = async (k, f) => { const t = performance.now(), r = await f(); T[k] += performance.now() - t; return r; };
  const step = (a, b) => { let t = 0; for (let i = 0; i < N; i++) t += ((a.w[i] - b.w[i]) / SC[i]) ** 2; return Math.sqrt(t / 17); };
  const watch = extra.slice(); // poses between the ones that count: only their limits (see `check`)
  const total = (E) => { let J = 0, bad = 0, worst = -1, top = ''; for (let i = 0; i < E.length; i++) { const e = E[i]; if (i && i !== count - 1) bad += Math.max(0, nearOf(e)); if (e.over > worst) { worst = e.over; top = `${i} ${e.top}`; } if (i && i < count) J += (e.t = stepTime(E[i - 1], e, list[i].air)) * (Number.isFinite(e.cost) ? e.cost : 1e3) + SPREAD * step(E[i - 1], e); } return { J, bad, worst, top }; };
  const all = (Q, ends) => clock('eval', async () => { const ask = [], out = [...list, ...watch].map((f, i) => { if (ends && !f.moves.length) return ends[i]; evals++; ask.push([i, { phase: f.phase, u: f.u, v: at(Q, f) }]); return null; }), r = await team.looks(ask.map(([, q]) => q)); ask.forEach(([i], k) => { out[i] = r[k]; }); return out; });
  const slopesOf = async (which) => { const got = await team.slopes(which.map((i) => { const f = i < count ? list[i] : watch[i - count]; slopes++; return { phase: f.phase, u: f.u, v: at(C, f) }; })); return new Map(which.map((i, k) => [i, got[k]])); };
  ROOM = new Map(); let E = await all(C); for (const e of [E[0], E[count - 1]]) if (Number.isFinite(e.cost)) for (const [k, x] of e.limits) ROOM.set(k, Math.max(0, Math.min(marginOf(k), -0.5 * x)));
  let now = total(E), best = null, D0 = box, G = null, it = 0, stuck = false, checked = !check, rejected = 0, quiet = 0, had = new Set(), rounds = 0, stale = 0; const keep = () => { if (now.worst <= 0 && (!best || now.J < best.J) && !(check && E.some((e, i) => i && i !== count - 1 && tooClose(e)))) best = { J: now.J, C: C.map((c) => c.slice()) }; }; keep(); log?.(0, now, D0, evals);
  const merit = (q) => q.J + rho * q.bad;
  // Between the poses that count: is a limit broken there? Then those poses take part from now on (true: go on). Every way out of the search comes by here: a path nobody looked at in between is not `ok`
  let looks = 0; const look = async () => {
    stuck = false; quiet = 0; if (!check || !best) return false; const more = await between(move, best.C, m, check, watch); evals += more.looked; if (!more.length) { checked = !more.broken; return false; }
    if (++looks > LOOKS) return false; watch.push(...more); C = best.C.map((c) => c.slice()); best = null; G = null; D0 = Math.max(D0, 0.1); iterations = Math.max(iterations, it + 30); E = await all(C); now = total(E); keep(); log?.(it, now, D0, evals, null); return true;
  };
  while (it < iterations) {
    if (stop?.(it, now)) break; it++; const F0 = [...list, ...watch]; if (G) { const m = await clock('slope', () => slopesOf(G.map((q, i) => (q?.renew ? i : -1)).filter((i) => i >= 0))); G = G.map((q, i) => m.get(i) || q); } if (!G) { const m = await clock('slope', () => slopesOf(F0.map((f, i) => (f.moves.length ? i : -1)).filter((i) => i >= 0))); G = E.map((_, i) => m.get(i) || null); stale = 0; }
    const bad = []; E.forEach((e, i) => { if (F0[i].moves.length && nearOf(e) > 0) bad.push(i); });
    const [B, g, rows, size] = await clock('build', () => model(move, F0, count, E, G, bad, nv, D0, rho));
    const first = Uint8Array.from(rows, (q) => +had.has(q.key)); let s = await clock('qp', () => solveSparseQP(B, g, rows, first)); if (!s) { log?.(it, 'no answer', D0, evals); D0 *= 0.3; if (D0 < 1e-3) { if (!(await look())) break; } continue; }
    const go = async (x) => { const Q = C.map((c, k) => (k >= lo && k <= hi ? c.map((y, j) => y + x[(k - lo) * N + j] * SC[j]) : c)), F = await all(Q, E); tried?.push({ Q }); return { Q, F, next: total(F) }; };
    let pred = 0; for (let a = 0; a < size; a++) { pred -= g[a] * s.x[a]; const o = B[a]; let x = 0; for (let b = 0; b < size; b++) x += o[b] * s.x[b]; pred -= 0.5 * x * s.x[a]; } for (const i of bad) pred += rho * nearOf(E[i]);
    let r = await go(s.x), gain = merit(now) - merit(r.next), again = false;
    if (gain < 0.5 * pred && r.next.bad > now.bad * 0.1 + 1e-5) { // the limits are curved: once more with their value at the new place (second-order correction)
      const R2 = rows.map((q) => { if (!q.of) return q; const [i, k] = q.of, y = r.F[i].limits.get(k); if (y === undefined) return q; let x = 0; for (let j = 0; j < q.i.length; j++) if (q.i[j] < nv) x += q.a[j] * s.x[q.i[j]]; return { ...q, b: y + marginOf(k) + x }; });
      const s2 = await clock('qp', () => solveSparseQP(B, g, R2, Uint8Array.from(s.u, (x) => +(x > 0)))); if (s2) { const r2 = await go(s2.x), g2 = merit(now) - merit(r2.next); if (g2 > gain) { r = r2; gain = g2; s = s2; again = true; } }
    }
    had = new Set(); rows.forEach((q, k) => { if (s.u[k] > 0) had.add(q.key); }); rounds += s.rounds; let big = 0; for (let a = 0; a < nv; a++) big = Math.max(big, Math.abs(s.x[a])); log?.(it, r.next, D0, evals, { gain, pred, rows: rows.length, active: s.active, rounds: s.rounds, big, again });
    if (gain > 1e-4 * Math.abs(pred)) { const old = E, from = C; C = r.Q; E = r.F; now = r.next; if (gain > 0.5 * pred && stale < reuse) { stale++; G = await clock('slope', () => G.map((q, i) => q && nudge(q, at(from, F0[i]), at(C, F0[i]), old[i], E[i]))); } else G = null; keep(); if (gain > 0.7 * pred && big > 0.9 * D0) D0 = Math.min(4, D0 * 2); else if (gain < 0.25 * pred) D0 = Math.max(big * 0.5, 1e-3); } else { rejected++; if (stale) { G = null; D0 = Math.min(D0, big) * 0.7; } else D0 = Math.min(D0, big) * 0.35; if (D0 < 1e-3) stuck = true; }
    if (now.worst <= 0 && pred < tol * now.J) { if (stale) G = null; quiet++; } else quiet = 0;
    if ((quiet >= 2 || stuck || it === iterations) && !(await look())) break; // nothing left to gain, no step helps any more, or no rounds left
  }
  return { C: best ? best.C : C, J: best ? best.J : now.J, ok: !!best && checked, last: { ...now, C }, iterations: it, rejected, evals, slopes, rounds, watch: watch.length, T };
}
// Too near a limit to be sure of what lies between two poses. Never more than half of what the search itself keeps (marginOf). The best path so far has to pass this too: one that does not would
// be refused in the end, and the good one after it forgotten
function tooClose(e) { if (!Number.isFinite(e.cost) || e.over > 0) return true; for (const [k, x] of e.limits) if (x > -Math.min(CLOSE, marginOf(k) / 2)) return true; return false; }
// Poses between the ones of the search (`check` per span, and between those as fine as LOOK_TIME) that break a limit: of every row of them the worst one
async function between(move, C, m, check, watch) {
  const { list: some, mid } = layout(move, check, null, C.length - 2), list = [], E = [], out = []; let run = null, broken = 0; // (broken without a new pose: that pose takes part already and still breaks its limit)
  const looks = (F) => team.looks(F.map((f) => ({ phase: f.phase, u: f.u, v: at(C, f) }))); let F = some.slice(), Q = await looks(F), open = F.map(() => true); // (level by level: the same poses as one after the other)
  for (let depth = 10; depth > 0; depth--) { const at_ = []; for (let i = 1; i < F.length; i++) if (open[i] && !F[i].same && stepTime(Q[i - 1], Q[i], F[i].air) > LOOK_TIME) at_.push(i); if (!at_.length) break;
    const H = at_.map((i) => mid(F[i - 1], F[i])), q = await looks(H), F2 = [], Q2 = [], o2 = []; let k = 0; for (let i = 0; i < F.length; i++) { const cut = at_[k] === i; if (cut) { F2.push(H[k]); Q2.push(q[k]); o2.push(true); k++; } F2.push(cut ? { ...F[i], air: F[i].air / 2 } : F[i]); Q2.push(Q[i]); o2.push(cut); } F = F2; Q = Q2; open = o2; }
  list.push(...F); E.push(...Q);
  for (const [i, f] of list.entries()) { const e = E[i]; if (i && i < E.length - 1 && tooClose(e)) { broken++; if (!run || e.over > run.over) run = { f, over: e.over }; } else if (run) { out.push(run.f); run = null; } } if (run) out.push(run.f);
  const key = (f) => f.phase + ':' + f.u.toFixed(9), had = new Set(watch.map(key)); return Object.assign(out.filter((f) => !had.has(key(f))), { looked: list.length, broken });
}

// ---- the quadratic model of the whole path ----
// unknowns: control points 1..n (typical steps), then the time of every step, then e of every pose that breaks a limit
function model(move, F, count, E, G, bad, nv, D0, rho) {
  const steps = []; for (let i = 1; i < count; i++) if (!F[i].same && (G[i] || G[i - 1])) steps.push(i);
  const size = nv + steps.length + bad.length, B = Array.from({ length: size }, () => new Float64Array(size)), g = new Float64Array(size), rows = [], k0 = SPREAD / Math.sqrt(17);
  for (let i = 0; i < nv; i++) B[i][i] = 1e-4; // (keeps it solvable where nothing depends on a number)
  const Hv = new Float64Array(N * N), slot = new Int32Array(nv).fill(-1);
  steps.forEach((i, s) => {
    const q = nv + s, e = E[i], p = E[i - 1], S = G[i], R = G[i - 1], t0 = Math.max(e.t, 1e-4), c0 = Math.max(e.cost, 1e-3); g[q] += c0; B[q][q] += c0 / t0;
    if (S) { // t₀ · (2 u·U + UᵀU) + t₀/c₀ · slope²
      for (let a = 0; a < N; a++) for (let b = 0; b <= a; b++) { let x = 0; const Ua = S.U[a], Ub = S.U[b]; for (let k = 0; k < Ua.length; k++) x += Ua[k] * Ub[k]; Hv[a * N + b] = Hv[b * N + a] = 2 * t0 * x + t0 / c0 * S.g[a] * S.g[b]; }
      for (const [o, x] of F[i].moves) { for (let a = 0; a < N; a++) g[o + a] += t0 * x * S.g[a]; for (const [o2, y] of F[i].moves) for (let a = 0; a < N; a++) { const r = B[o + a]; for (let b = 0; b < N; b++) r[o2 + b] += x * y * Hv[a * N + b]; } }
    }
    // the 17 numbers with the true place of the hip bone: how their change over this step depends on the unknowns nz
    const nz = []; for (const [k, sg] of [[i, 1], [i - 1, -1]]) if (G[k]) for (const [o] of F[k].moves) if (slot[o] < 0) { for (let j = 0; j < N; j++) { slot[o + j] = nz.length; nz.push(o + j); } }
    const z = nz.length, dw = Array.from({ length: N }, () => new Float64Array(z)), pull = (k, a, out, sg) => { for (const [o, x] of F[k].moves) { const c = slot[o]; for (let j = 0; j < N; j++) out[c + j] += sg * x * a[j]; } };
    for (const [k, sg] of [[i, 1], [i - 1, -1]]) if (G[k]) for (const [o, x] of F[k].moves) { const c = slot[o], W = G[k].w; for (let j = 0; j < N; j++) { dw[0][c + j] += sg * x * W[j][0]; dw[1][c + j] += sg * x * W[j][1]; if (j > 1) dw[j][c + j] += sg * x * SC[j]; } }
    const df = e.w.map((x, j) => x - p.w[j]), along = new Float64Array(z); let l2 = 0; for (let j = 0; j < N; j++) l2 += (df[j] / SC[j]) ** 2; const len = Math.sqrt(l2) + 1e-3;
    for (let k = 0; k < z; k++) { let x = 0; for (let j = 0; j < N; j++) x += df[j] / SC[j] / len * dw[j][k] / SC[j]; along[k] = x; g[nz[k]] += k0 * x; }
    for (let a = 0; a < z; a++) { const r = B[nz[a]], ja = a % N; for (let b = 0; b < z; b++) { let x = dw[0][a] * dw[0][b] / SC[0] ** 2 + dw[1][a] * dw[1][b] / SC[1] ** 2; if (ja > 1 && ja === b % N) x += dw[ja][a] * dw[ja][b] / SC[ja] ** 2; r[nz[b]] += k0 / len * (x - along[a] * along[b]); } }
    // t ≥ every speed limit (those that can matter within the box)
    const limit = (value, o, name, f = 1) => { let reach = 0; for (let k = 0; k < z; k++) reach += Math.abs(o[k]); if (value + reach * Math.abs(f) * D0 < 0.3 * t0) return; const id = [], a = []; for (let k = 0; k < z; k++) if (o[k]) { id.push(nz[k]); a.push(-f * o[k]); } id.push(q); a.push(1); rows.push({ i: id, a, b: value - t0, key: i + name }); };
    rows.push({ i: [q], a: [1], b: F[i].air * REACH_TIME - t0, key: i + 'air' });
    for (let j = 6; j < (e.leg ? N : 17); j++) { const rate = (j < 9 ? RATE.back : RATE.limb) * D; limit(df[j] / rate, dw[j], '+' + j, 1 / rate); limit(-df[j] / rate, dw[j], '-' + j, -1 / rate); }
    for (const n of LIMBS) { const x = (flexOf(e.P, n) - flexOf(p.P, n)) / RATE.limb, o = new Float64Array(z); if (S) pull(i, S.fl[n], o, 1); if (R) pull(i - 1, R.fl[n], o, -1); limit(x, o, 'flex' + n, 1 / RATE.limb); limit(-x, o, 'back' + n, -1 / RATE.limb); }
    const hip = Math.hypot(df[0], df[1], df[2]); if (hip > 1e-9) { const o = new Float64Array(z); for (let k = 0; k < z; k++) o[k] = (df[0] * dw[0][k] + df[1] * dw[1][k] + df[2] * dw[2][k]) / hip / RATE.hip; limit(hip / RATE.hip, o, 'hip'); }
    const tn = turnBetween(p.P.pelvis, e.P.pelvis); if (tn > 1e-6) { const o = new Float64Array(z), a = new Float64Array(N); for (const [k, x, y] of [[i, e, p], [i - 1, p, e]]) if (G[k]) { for (let j = 3; j < 6; j++) { const v = x.w.slice(); v[j] += 1e-5; a[j] = (turnBetween(pelvisOf(move, v), y.P.pelvis) - tn) / 1e-5 * SC[j] / RATE.turn; } pull(k, a, o, 1); } limit(tn / RATE.turn, o, 'turn'); }
    for (const k of nz) slot[k] = -1;
  });
  const own = new Map(bad.map((i, k) => [i, nv + steps.length + k])); for (const q of own.values()) { g[q] = rho; B[q][q] = 1e-3 * rho; rows.push({ i: [q], a: [1], b: 0, key: 'e' + q }); }
  for (let i = 1; i < E.length; i++) if (G[i]) for (const [k, a] of G[i].L) {
    const x = E[i].limits.get(k) + marginOf(k); let reach = 0; for (let j = 0; j < N; j++) reach += Math.abs(a[j]); if (x + reach * D0 < 0 || reach < 1e-12) continue;
    const id = [], c = []; for (const [o, y] of F[i].moves) for (let j = 0; j < N; j++) if (a[j]) { id.push(o + j); c.push(-y * a[j]); } if (own.has(i)) { id.push(own.get(i)); c.push(1); } rows.push({ i: id, a: c, b: x, of: [i, k], key: i + k });
  }
  for (let k = 0; k < nv; k++) { rows.push({ i: [k], a: [1], b: -D0, key: 'lo' + k }); rows.push({ i: [k], a: [-1], b: -D0, key: 'hi' + k }); }
  return [B, g, rows, size];
}

return refinePath;
}
