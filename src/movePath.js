// Step 1, part 6: one move of one hand or foot as a path of whole-body poses, A → R → G → B. Not used by the game yet.
// Chain: stancePose.js (17 numbers → body) → stanceCost.js (limits + cost of one pose) → this file (a path in which EVERY pose is allowed) → tools/moveSheet.js.
//
//   move = makeMove({ limb, before, after }, { passive })   before / after = situations (stancePose.js) with the old and the new hold
//   path = planPath(move, A, release, grab, B, { seed })     four stances (17 numbers each) → the path
//   connect(move, phase, from, to, { seed })                 is there any path at all within a phase? (random intermediate stances)
//   clock(move, frames(path, 60))                            the time of every frame, for playback: poseAt(move, clocked, seconds)
//
// PHASES: 0 = four old contacts, the weight goes off the limb · 1 = the limb is in the air (`loose`), three contacts carry · 2 = four new contacts.
//   Statically balanced in every pose, no momentum. R (letting go) and G (just grabbed) are only a first guess: they are two places on the path and both may shift.
// METHOD: the whole path at once (CHOMP / STOMP / TrajOpt family: Schulman et al. 2014; for a climbing robot arXiv 2106.07127). Clamped quadratic B-spline
//   in the 17 numbers, a fixed number of spans per phase, ends fixed at A and B. CMA-ES per control point, to and fro along the path (one point touches at most 3 spans).
//   350 trials per point: with 150 the hips keep a needless detour (path cost 0.8–0.9 instead of 0.40 for the foot move, whatever the seed).
//   Path cost = Σ cost of the pose × time + a heavy penalty per forbidden pose + SPREAD × distance. Time = what the speed limits below ask.
//   Safety net: RRT-Connect (Kuffner & LaValle 2000; the same kind of planner as Bretl 2006): finds a path when there is one, so it tells a bad optimiser from an
//   impossible move.
// EXTRA LIMIT (only here, not in the stance cost): the loose hand / foot against other holds. The body against itself is in the stance cost (selfLimits in stancePose.js).
import { makeProblem, SCALE } from './stanceCost.js';
import { depthOf, cone } from './stancePose.js';
import { makeRng, cmaRun } from './stanceSearch.js';
import { add, sub, mul, dot, len, norm, lerp } from './body/mass.js';

const D = Math.PI / 180, TAU = 2 * Math.PI;
export const SPANS = { h: [0, 0, 0, 1, 1, 2, 2, 2], f: [0, 0, 1, 1, 2, 2] }; // phase of every span; control points = spans + 2
export const REACH_TIME = 0.47; // s: hand from hold to hold (Low 2005, table 6-1: 0.18 speeding up + 0.28–0.30 slowing down); the foot the same [assumption]
const PEAK = 0.8; // exponent of the time in the minimum-jerk curve: top speed at 39 % of the reach instead of 50 % (Low 2005: 0.18 of 0.47 s)
export const ARC = { h: 0.04, f: 0.05 }; // m: arc away from the wall (as HAND_ARC / FOOT_ARC in transition.js) [assumption]
export const RATE = { turn: 100, hip: 0.35, back: 100, limb: 200 }; // °/s pelvis (as the game) · m/s hip bone (Low 2005, table B-6: centre of mass 0.31–0.39 at release) ·
//   °/s spine [assumption: as the pelvis] · °/s elbow and knee swivel and bending, foot turn, heel [assumption]
const HEAD_RATE = 160; // °/s in space: in everyday tasks that need clear sight the head seldom turns faster (160 nodding, 200 turning; thesis 1721.1/36298, MIT)
const SPREAD = 0.05; // path cost per typical step of all numbers: keeps the control points evenly spaced [assumption]
const RUN_UP = 0.2; // s: from standing still to full speed [assumption]
const FOOT_R = [0.053, 0.04], HAND_R = 0.04; // m: radius ankle, ball of the foot (with the shoe) · hand [assumption]
const HOLD_HIT = 0.015; // m: as stanceCost.js
const LIMIT = 1e4; // costs from here on: a broken limit (stanceCost.js)

const smooth = (x) => x * x * x * (10 - 15 * x + 6 * x * x); // minimum jerk (Flash & Hogan 1985)
export const progress = (u) => smooth(Math.pow(Math.max(0, Math.min(1, u)), PEAK));
const mean = (a) => mul(a.reduce(add), 1 / a.length);
const handsOf = (S) => ['lh', 'rh'].filter((n) => S.limbs[n]).map((n) => S.limbs[n].p);

// ---- the move: which contacts when ----
export function makeMove({ limb, before, after }, { passive = 'measured', extra = true } = {}) {
  if (!before.limbs[limb] || !after.limbs[limb]) throw new Error(`${limb} has no old or no new hold`);
  const a = before.limbs[limb], b = after.limbs[limb], held = (S) => (h) => S.obstacles.find((q) => q.p.every((x, i) => Math.abs(x - h.p[i]) < 1e-9))?.own.includes(limb);
  const own = before.obstacles.map((h) => (held(after)(h) && !h.own.includes(limb) ? { ...h, own: [...h.own, limb] } : h)); // in the air: shin / forearm may touch both holds
  return { limb, kind: limb[1], before, after, passive, extra, from: a, to: b, airObstacles: own, seen: new Map(),
    look: { a: mean(handsOf(before)), goal: before.next.at, b: mean(handsOf(after)) } };
}
// Hand or foot in the air at u = 0..1: contact data as a situation wants them
export function limbAt(move, u) {
  const { from: a, to: b, kind } = move, w = progress(u), up = norm(lerp(a.up, b.up, w));
  let out = lerp(a.out, b.out, w); out = norm(sub(out, mul(up, dot(out, up))));
  let side = lerp(a.side, b.side, w); side = sub(side, mul(up, dot(side, up))); side = norm(sub(side, mul(out, dot(side, out))));
  const lift = mul(out, 4 * w * (1 - w) * ARC[kind]), at = (k) => add(lerp(a[k], b[k], w), lift);
  return { type: w < 0.5 ? a.type : b.type, p: at('p'), ...(kind === 'h' ? { wrist: at('wrist') } : {}), side, up, out, loose: true };
}
// The problem (stanceCost.js) at a place of the path. The head turns from the hands to the goal before letting go, and back after grabbing
export function problemAt(move, phase, u) {
  const key = phase + ':' + u; let pb = move.seen.get(key);
  if (!pb) {
    const { before, after, limb, look } = move;
    const S = phase === 1 ? { ...before, obstacles: move.airObstacles, limbs: { ...before.limbs, [limb]: limbAt(move, u) }, look: look.goal }
      : phase === 0 ? { ...before, look: look.a, lookTo: [look.goal, smooth(u)] } : { ...after, look: look.b, lookTo: [look.goal, 1 - smooth(u)] };
    if (move.seen.size > 5000) move.seen.clear();
    move.seen.set(key, pb = makeProblem(S, 'rest', { passive: move.passive }));
  }
  return pb;
}


// ---- extra limits ----
// → Map(name → excess, ≤ 0 = fine; m)
export function extraLimits(move, phase, P) {
  const out = new Map(), L = move.limb; if (phase !== 1) return out;
  const part = L[1] === 'f' ? cone(P.an[L], P.toe[L], FOOT_R) : cone(P.wr[L], P.grip[L], [HAND_R, HAND_R]);
  for (const [i, h] of move.airObstacles.entries()) if (!h.own.includes(L)) out.set(`${L} against hold ${i}`, depthOf(part, cone(h.p, h.p, [h.r, h.r])) - HOLD_HIT);
  return out;
}

// ---- one pose of the path ----
// → { cost, ok, limits, P, forces, w }: cost as stanceCost.js (≥ 300 = not balanced, ≥ 1e4 = a broken limit), w = the 17 numbers with the place where the hip bone really is
export function evalFrame(move, phase, u, v, { open = false, light = false } = {}) {
  const e = problemAt(move, phase, u).eval(v, { open, light }), w = v.slice(), more = move.extra ? extraLimits(move, phase, e.P) : new Map();
  w[0] = e.P.xy[0]; w[1] = e.P.xy[1];
  if (phase === 1 && (u <= 0 || u >= 1)) more.set('limb on its hold', 100 * e.P.lag - 1e-3); // letting go and grabbing happen on the holds
  return { ...withLimits(e, more, open), w };
}
function withLimits(e, more, open) {
  if (!e.limits) return e; // (given up early: certainly above the bound)
  let bad = 0; for (const x of more.values()) if (x > 0) bad += x;
  return { ...e, limits: new Map([...e.limits, ...more]), ok: e.ok && !bad, can: e.can && !bad, cost: bad && !open ? (e.cost >= LIMIT ? e.cost : LIMIT) + LIMIT * bad : e.cost };
}
// The search problem of one of the stances: 'A' rest on the old holds, 'R' letting go (the limb still on its old hold, carries nothing), 'G' just grabbed (on its new hold,
// carries nothing yet), 'B' rest on the new holds. R and G lie on a border between two phases: allowed on both sides of it.
export function stanceProblem(move, key) {
  if (key === 'A' || key === 'B') return makeProblem(key === 'A' ? move.before : move.after, 'rest', { passive: move.passive });
  const S = key === 'R' ? move.before : { ...move.after, next: { n: move.limb, at: move.before.next.at } }, pb = makeProblem(S, key, { passive: move.passive });
  return !move.extra ? pb : { ...pb, eval: (v, opt = {}) => { const e = pb.eval(v, opt); if (!e.limits) return e; const air = evalFrame(move, 1, key === 'R' ? 0 : 1, v, { open: true, light: true }); return withLimits(e, new Map([...air.limits].filter(([k, x]) => x > 0 && !(e.limits?.get(k) > 0))), opt.open); } };
}

// ---- time ----
const turnOf = (A, B) => { let tr = 0; for (const k of ['r', 'u', 'f']) tr += dot(A[k], B[k]); return Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) / D; };
export function stepTime(p, q, air = 0) { // seconds from pose p to pose q; air = part of the reach between them
  let limb = 0, back = 0; for (let i = 6; i < 9; i++) back = Math.max(back, Math.abs(p.w[i] - q.w[i]) / D); for (let i = 9; i < 17; i++) limb = Math.max(limb, Math.abs(p.w[i] - q.w[i]) / D);
  return Math.max(turnOf(p.P.pelvis, q.P.pelvis) / RATE.turn, len(sub(p.P.X, q.P.X)) / RATE.hip, back / RATE.back, limb / RATE.limb, air * REACH_TIME);
}

// ---- the curve ----
export const nearTurns = (a, b) => b.map((x, i) => (i >= 9 && i <= 14 ? x - TAU * Math.round((x - a[i]) / TAU) : x)); // the same swivel / foot turn, at most half a turn from a
const stepOf = (a, b) => { let t = 0; for (let i = 0; i < 17; i++) t += ((a[i] - b[i]) / SCALE[i]) ** 2; return Math.sqrt(t / 17); };
function curve(C) { // clamped quadratic B-spline (de Boor), t = 0 .. spans
  const n = C.length - 2, K = [0, 0, 0]; for (let i = 1; i < n; i++) K.push(i); K.push(n, n, n);
  return (t) => {
    if (t <= 0) return C[0].slice(); if (t >= n) return C[n + 1].slice();
    const k = Math.min(n - 1, Math.floor(t)) + 2, d = [C[k - 2], C[k - 1], C[k]];
    for (let r = 1; r <= 2; r++) for (let j = 2; j >= r; j--) { const i = j + k - 2, a = (t - K[i]) / (K[i + 3 - r] - K[i]); d[j] = d[j].map((x, q) => d[j - 1][q] * (1 - a) + x * a); }
    return d[2];
  };
}
// path = { C: control points, spans }. Place (span s, part q = 0..1) → { phase, u, v }; both sides of a phase border exist
export function placeOn(path, f, s, q) {
  const phase = path.spans[s], first = path.spans.indexOf(phase), n = path.spans.filter((x) => x === phase).length;
  return { phase, u: (s - first + q) / n, v: f(s + q) };
}
export function frames(path, m = 12) { // m steps per span; the border between two phases appears twice (once in each phase)
  const f = path.at || curve(path.C), out = [];
  for (let s = 0; s < path.spans.length; s++) for (let q = 0; q <= m; q++) if (q || !s || path.spans[s] !== path.spans[s - 1]) out.push(placeOn(path, f, s, q / m));
  return out;
}
// The straight lines A → R → G → B in the 17 numbers: the first guess of the planner, and what the path is compared with
// turn = what is added to the shortest turns: per stretch (A→R, R→G, G→B) { number: whole turns } (see wayRound)
export function straightPath(A, release, grab, B, turn = [{}, {}, {}]) {
  const near = (a, q, k) => { const w = nearTurns(a, q); for (const i in turn[k]) w[i] += TAU * turn[k][i]; return w; };
  const b = near(A, release, 0), g = near(b, grab, 1), c = near(g, B, 2), mix = (p, q, t) => p.map((x, i) => x + (q[i] - x) * t);
  return { spans: [0, 1, 2], end: c, at: (t) => (t <= 1 ? mix(A, b, t) : t <= 2 ? mix(b, g, t - 1) : mix(g, c, t - 2)) };
}

// Elbow and knee turn about the line from shoulder to hand / hip to foot. The shortest way round can lead straight through the body (knee inward) where the longer one is free, and no small
// change of a path gets it from one to the other. So for every turn of more than a quarter the first guess takes the way round with the lowest path cost.
const QUARTER = Math.PI / 2;
export function wayRound(move, A, release, grab, B, m = 8) {
  const turn = [{}, {}, {}], value = () => { const path = straightPath(A, release, grab, B, turn); let sum = 0; for (const { phase, u, v } of frames(path, m)) sum += penalty(evalFrame(move, phase, u, v, { light: true }).cost); return sum; };
  let best = value();
  for (let k = 0; k < 3; k++) for (let i = 9; i <= 14; i++) {
    const P = straightPath(A, release, grab, B, turn), d = P.at(k + 1)[i] - P.at(k + 1e-12)[i]; if (Math.abs(d) < QUARTER) continue;
    turn[k][i] = d > 0 ? -1 : 1; const x = value(); if (x < best) best = x; else delete turn[k][i];
  }
  return turn;
}

// ---- the whole path at once ----
const penalty = (c) => (c >= LIMIT ? 10 + 100 * Math.min(5, c / LIMIT - 1) : c >= 300 ? 5 + (c - 300) / 100 : 0);
// Path cost of the spans s0..s1; stops when it is certainly above `bound`. ends = Map: the poses at the two outer borders do not depend on the control point that is being
// tried (their spline weight is 0): computed once, and used again only when all 17 numbers are exactly the same
export function pathValue(move, spans, Q, s0, s1, m, bound = Infinity, ends = null) {
  const air = spans.filter((x) => x === 1).length, f = curve(Q), path = { spans }; let sum = 0, p = null;
  for (let s = s0; s <= s1; s++) for (let q = 0; q <= m; q++) {
    if (!q && s > s0 && spans[s] === spans[s - 1]) continue;
    const { phase, u, v } = placeOn(path, f, s, q / m), edge = ends && ((s === s0 && !q) || (s === s1 && q === m)), old = edge && ends.get(s * 100 + q); let r;
    if (old && old.v.every((x, i) => x === v[i])) r = old.r; else { r = evalFrame(move, phase, u, v, { light: true }); if (edge) ends.set(s * 100 + q, { v, r }); }
    sum += penalty(r.cost); if (p) sum += stepTime(p, r, phase === 1 && q ? 1 / (m * air) : 0) * (r.cost < 300 ? r.cost : 1) + SPREAD * stepOf(p.w, r.w);
    p = r; if (sum > bound) return sum;
  }
  return sum;
}
export function planPath(move, A, release, grab, B, { seed = 1, sweeps = 12, m = 5, evals = 350, sigma = 0.5, start = null, log = null } = {}) {
  const spans = SPANS[move.kind], n = spans.length, rng = makeRng(seed), count = (p) => spans.filter((x) => x === p).length;
  // first guess (elbows and knees the way round that is free): straight to R, on to G while the limb is in the air, on to B
  const line = straightPath(A, release, grab, B, wayRound(move, A, release, grab, B)), guess = start || ((phase, u) => line.at(phase + u));
  let C = Array.from({ length: n + 2 }, (_, i) => {
    const t = i === 0 ? 0 : i === n + 1 ? n - 1e-9 : i - 0.5, s = Math.min(n - 1, Math.floor(t)), p = spans[s]; return guess(p, (t - spans.indexOf(p)) / count(p));
  });
  C[0] = A.slice(); C[n + 1] = line.end.slice();
  const value = (Q, s0, s1, bound, ends) => pathValue(move, spans, Q, s0, s1, m, bound, ends);
  let total = value(C, 0, n - 1), step = sigma; log?.(0, total);
  for (let k = 1; k <= sweeps; k++) {
    const order = Array.from({ length: n }, (_, i) => i + 1); if (k % 2 === 0) order.reverse();
    for (const i of order) {
      const s0 = Math.max(0, i - 2), s1 = Math.min(n - 1, i), ends = new Map(), f = (v, o) => { const Q = C.slice(); Q[i] = v; return { cost: value(Q, s0, s1, o?.bound, ends), ok: true }; };
      const now = f(C[i]).cost, run = cmaRun(f, C[i], SCALE, rng, { sigma: step }); run.go(evals); if (run.best.cost < now) C[i] = Array.from(run.best.v);
    }
    const t = value(C, 0, n - 1); log?.(k, t);
    if (t < 5 && total - t < 0.01 * t && k > 4) { total = t; break; }
    total = t; if (t < 20) step = Math.max(0.15, step * 0.8);
  }
  return { C, spans, J: total, seed, passive: move.passive, limb: move.limb };
}

// ---- is there a path at all? RRT-Connect within one phase ----
// Phase 1: the place of the limb (u = 0 → 1) is an 18th number, so body and limb may move together (no momentum: a pose that is allowed may also be passed backwards).
const U_STEP = 0.15, U_GRID = 200; // part of the reach that counts as one typical step [assumption] · u rounded to this grid when a pose is checked
export function connect(move, phase, from, to, { seed = 1, tries = 20000, reach = 0.35, fine = 0.05 } = {}) {
  const air = phase === 1, rng = makeRng(seed), pb = problemAt(move, phase, 0.5), why = new Map(); to = nearTurns(from, to);
  if (air) { from = [...from, 0]; to = [...to, 1]; }
  const stepOf = (a, b) => { let t = air ? ((a[17] - b[17]) / U_STEP) ** 2 : 0; for (let i = 0; i < 17; i++) t += ((a[i] - b[i]) / SCALE[i]) ** 2; return Math.sqrt(t / 17); };
  const fits = (q) => { const v = q.slice(0, 17), e = evalFrame(move, phase, air ? Math.round(Math.max(0, Math.min(1, q[17])) * U_GRID) / U_GRID : 0.5, v); if (e.cost < 300) return true; let k = 'equilibrium', x = 0; for (const [q, y] of e.limits) if (y > x) { x = y; k = q; } why.set(k, (why.get(k) || 0) + 1); return false; };
  const mix = (p, q, t) => p.map((x, i) => x + (q[i] - x) * t);
  const free = (p, q) => { const n = Math.max(1, Math.ceil(stepOf(p, q) / fine)); for (let k = 1; k <= n; k++) if (!fits(mix(p, q, k / n))) return false; return true; };
  const ends = [fits(from), fits(to)]; why.clear();
  const trees = [[{ v: from, up: -1 }], [{ v: to, up: -1 }]];
  const grow = (T, x) => { // one step towards x: 0 = blocked, 1 = a step, 2 = there
    let near = 0, d = Infinity; T.forEach((q, i) => { const s = stepOf(q.v, x); if (s < d) { d = s; near = i; } });
    const y = d <= reach ? x : mix(T[near].v, x, reach / d); if (!free(T[near].v, y)) return 0; T.push({ v: y, up: near }); return d <= reach ? 2 : 1;
  };
  const back = (T) => { const o = []; for (let k = T.length - 1; k >= 0; k = T[k].up) o.push(T[k].v); return o; };
  let path = null, i = 0;
  if (ends[0] && ends[1]) for (; i < tries && !path; i++) {
    const a = rng.u(), m = mix(from, to, rng.u()), w = 0.5 + 2 * rng.u(), x = a < 0.1 ? to : a < 0.7 ? m.map((z, k) => (k < 17 ? z + rng.g() * SCALE[k] * w : Math.max(0, Math.min(1, z + 0.2 * rng.g())))) : [...nearTurns(m, pb.start(rng)), ...(air ? [rng.u()] : [])], T = i % 2;
    if (!grow(trees[T], x)) continue;
    const z = trees[T].at(-1).v; let r; do r = grow(trees[1 - T], z); while (r === 1);
    if (r === 2) path = [...back(trees[0]).reverse(), ...back(trees[1]).slice(1)];
  }
  if (path) for (let k = 0; k < 400; k++) { // shortcuts
    const p = Math.floor(rng.u() * path.length), q = Math.floor(rng.u() * path.length), x = Math.min(p, q), y = Math.max(p, q); if (y - x > 1 && free(path[x], path[y])) path.splice(x + 1, y - x - 1);
  }
  return { ok: !!path, path, tries: i, ends, blocked: [...why].sort((p, q) => q[1] - p[1]).slice(0, 6) };
}

// ---- playback: a time for every frame ----
const AWHILE = 0.05; // s: three frames [assumption]
// What the path numbers do not show: the turn of the head (the body may stand almost still while the eyes go to the next hold) and the bending of elbow and knee (just before a limb is
// straight, a small step of the body is a big one of the joint: 14° in one frame). The limb in the air keeps the pace of the reach. (Not in stepTime: the search does not count it.)
function bodyTime(move, p, q) {
  let bend = 0; for (const n of ['lh', 'rh', 'lf', 'rf']) { const a = p.P.ang[n], b = q.P.ang[n], k = n[1] === 'h' ? 'eflex' : 'kflex'; if (a && b && !(q.phase === 1 && n === move.limb)) bend = Math.max(bend, Math.abs(a[k] - b[k])); }
  return Math.max(turnOf(p.P.skull, q.P.skull) / HEAD_RATE, bend / RATE.limb);
}
// Speed along the path as high as the speed limits allow, with a run-up of RUN_UP. During the reach the limb keeps one pace (its own speed curve is in limbAt).
export function clock(move, list) {
  const E = list.map((f) => ({ ...f, ...evalFrame(move, f.phase, f.u, f.v, { open: true }) })), n = E.length, air = E.filter((f) => f.phase === 1).length - 1;
  const need = [0]; for (let i = 1; i < n; i++) need.push(E[i].phase === 1 && E[i - 1].phase !== 1 || E[i].phase === 2 && E[i - 1].phase === 1 ? 0 : Math.max(stepTime(E[i - 1], E[i], E[i].phase === 1 ? 1 / air : 0), E[i].phase === 1 ? 0 : bodyTime(move, E[i - 1], E[i])));
  // the reach has one pace, so there the limits of bodyTime count over AWHILE, not over one step of some 4 ms
  const reach = E.map((_, i) => i).filter((i) => i && E[i].phase === 1 && E[i - 1].phase === 1), body = reach.map((i) => bodyTime(move, E[i - 1], E[i])), w = Math.max(1, Math.round(AWHILE / REACH_TIME * air));
  const slow = Math.max(...reach.map((i) => need[i]), ...body.map((_, i) => body.slice(i, i + w).reduce((t, x) => t + x, 0) / w));
  for (let i = 1; i < n; i++) if (E[i].phase === 1 && E[i - 1].phase === 1) need[i] = slow;
  // rate r = part of the full speed: r² changes by at most 2 · Δτ / RUN_UP over a piece that lasts Δτ at full speed
  const r = new Array(n).fill(1); r[0] = r[n - 1] = 0;
  for (let i = 1; i < n; i++) r[i] = Math.min(r[i], Math.sqrt(r[i - 1] ** 2 + 2 * need[i] / RUN_UP));
  for (let i = n - 2; i >= 0; i--) r[i] = Math.min(r[i], Math.sqrt(r[i + 1] ** 2 + 2 * need[i + 1] / RUN_UP));
  let t = 0; E[0].t = 0; for (let i = 1; i < n; i++) E[i].t = t += need[i] ? 2 * need[i] / (r[i] + r[i - 1]) : 0;
  return E;
}
// The frame at time t (s): the 17 numbers between two clocked frames, evaluated in the phase they belong to → { phase, u, v, P, … }
export function poseAt(move, E, t) {
  let i = E.findIndex((f) => f.t > t); if (i < 0) i = E.length - 1; const a = E[Math.max(0, i - 1)], b = E[i];
  const k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1, same = a.phase === b.phase, u = same ? a.u + (b.u - a.u) * k : b.u, v = same ? a.v.map((x, j) => x + (b.v[j] - x) * k) : b.v;
  return { t, phase: b.phase, u, v, ...evalFrame(move, b.phase, u, v, { open: true }) };
}
