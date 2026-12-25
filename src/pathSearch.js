// Step 1: finds the path of a move. refinePath (pathSQP.js) makes a path as good as it gets near where it starts; a move has several such valleys (the knee passes a hold on the left or on the right,
// the pelvis turns one way or the other), so this file decides from where to start:
//   1. ROUGH   several first guesses (A → R → G → B with noise on every control point), a few rounds each on a coarse path
//   2. FULL    the best few as good as they get
//              Nothing usable: once more from other places (`second`): letting go R close to G (or to A) and grabbing G close to R (or to B), found downhill from there (also when that ends just outside what is allowed: it is only a guess), and elbows and knees the way
//              round that is free (wayRound). A stance can be the cheapest of its kind and yet lie behind a joint limit, seen from its neighbour
//              Still nothing: the best attempts once more with every span cut in two (`split`: the same curve, more freedom), at most twice. A path that has to turn and lower the body a lot while the
//              limb is still on its hold does not fit in three spans (mesh refinement, as in direct collocation: Betts 2010, ch. 4)
//   3. ROUNDS  other valleys next to the best path: ONE limb turned over the whole path (elbow or knee to the other side, the knee also together with the foot) or the torso nearer to the wall or tilted, each both ways, and pieces of the
//              path (1–3 control points in a row) disturbed. Each refined again; the best goes on; ends when a whole round brings nothing any more
//   4. FINISH  fine, and with poses added between the ones that count wherever a limit would be broken there
//
//   searchPath(move, { A, R, G, B }, { seed, saved, run }) → Promise of { C, spans, J, ok, … }
//     saved  path (control points) of a similar move and the stances it was made for: { C, A, R, G, B }. Starts there instead of 1 and 2
//     run    does a list of tasks and gives the results in the same order: here one after the other, with workers all at once. The rounds have a fixed size and every task its own random numbers,
//            so the answer does not depend on how many workers there are
//     → also { jump, jumpAt }: the most sudden step of a joint in the finished path, m/s (suddenStep, pathLimits.js; above JUMP it shows). Only reported: it changes no path and refuses none
import { clock, fineFrames, firstGuess, frames, halve, poseAt, spansOf, stanceProblem, fitStance } from './movePath.js';
import { legSlots } from './stancePose.js';
import { makeRng, sqp } from './stanceSearch.js';
import { SCALE } from './stanceCost.js';
import { refinePath } from './pathSQP.js';
import { suddenStep } from './pathLimits.js';

// [all assumption, chosen from measurements] drop = [x, a, y, b]: give up after a rounds when still above x × the best, after b rounds above y ×
export const RULE = { rough: 8, second: 24, keep2: 4, split: 2, noise: 1, keep: 3, pieces: 4, turn: 4, rounds: 8, gain: 0.005,
  opt: { rough: { m: 3, iterations: 12, tol: 1e-2 }, full: { box: 0.5, drop: [1.15, 12, 1.15, 12] }, split: { box: 0.5, iterations: 90 }, finish: { box: 0.3, tol: 1e-4, check: 120 }, saved: { box: 1 },
    piece: { box: 0.3, drop: [1.05, 5, 1.02, 10], near: { iterations: 25, tol: 3e-3, drop: [1.3, 8, 1.08, 16], go: 1.04 } },
    limb: { box: 0.5, drop: [1.15, 6, 1.04, 12], near: { m: 3, iterations: 9, tol: 1e-2, drop: [3, 5, 1.3, 8], go: 1.3 } } } };
const TURNS = [[[9, 1]], [[10, 1]], [[11, 1]], [[12, 1]], [[11, 1], [13, -0.7]], [[12, 1], [14, -0.7]], [[2, 1]], [[5, 1]]]; // [which of the 17 numbers, share]: elbow L, R, knee L, R, knee + foot L, R, body nearer to / further from the wall, pelvis pitch

// One task = one refinePath; plain data in and out. near: first a cheaper look (win: only the control points win[0]..win[1] move; or fewer poses); the real thing follows only when that came close to the best.
export function doTask(move, t) {
  if (t.stance) { const c0 = performance.now(), pb = stanceProblem(move, t.stance), r = sqp(pb, fitStance(pb, t.v)), v = Array.from(r.v), e = pb.eval(v); return { v, ok: !!e.ok, J: e.cost, evals: r.evals || 0, slopes: 0, ms: performance.now() - c0 }; }
  const r = onePath(move, t); return t.jump && r.ok ? { ...r, ...jumpOf(move, { C: r.C, spans: spansOf(move, r.C.length - 2), more: fineFrames(move, { C: r.C, spans: spansOf(move, r.C.length - 2) }) }) } : r;
}
const LIMBS = ['lh', 'rh', 'lf', 'rf'];
// The most sudden step of a joint while the game plays this path (m = frames per span with a time, as pathPlanner.js FRAMES)
export function jumpOf(move, path, m = 60) {
  const F = frames(path, m), E = path.more?.play && path.more.m === m ? F : clock(move, F);
  return suddenStep((t) => jointsOf(poseAt(move, E, t).P), E.at(-1).t);
}
export const jointsOf = (P) => [...LIMBS.flatMap((n) => (n[1] === 'h' ? [P.sh[n], P.el[n], P.wr[n]] : [P.hip[n], P.kn[n], P.an[n]])), P.X, P.head];
function onePath(move, { C, opt: { drop, near, ...opt }, best, win }) {
  const c0 = performance.now(), sum = { evals: 0, slopes: 0, iterations: 0 }, one = (C1, o, d) => { const r = refinePath(move, C1, { reuse: 0, ...o, stop: d && best < Infinity ? (it, now) => { const J = now.J + 100 * now.bad; return (it >= d[1] && J > d[0] * best) || (it >= d[3] && J > d[2] * best); } : null }); for (const k in sum) sum[k] += r[k]; return r; };
  let r; if (near) { const { drop: d, go, ...o } = near; r = one(C, win ? { ...o, win } : o, d); if (r.last.J + 100 * r.last.bad < go * best) r = one(r.last.C, opt, drop); else r.ok = false; } else r = one(C, opt, drop);
  return { C: r.ok ? r.C : r.last.C, J: r.ok ? r.J : Infinity, rough: r.last.J + 100 * r.last.bad, ok: r.ok, ...sum, watch: r.watch, ms: performance.now() - c0 };
}
export const turnLimbs = (C, js, size, scale = SCALE) => C.map((q, i) => { const h = Math.min(1, i / 2, (C.length - 1 - i) / 2), y = q.slice(); for (const [j, f] of js) y[j] += size * f * h * scale[j]; return y; });
export const shake = (C, c, w, size, rng, scale = SCALE) => C.map((q, i) => (i >= c && i < c + w ? q.map((y, j) => y + size * rng.g() * scale[j]) : q));
// a saved path on other stances: its detour from its own first guess, on top of the first guess of this move
export function adapt(move, S, saved) { let a = firstGuess(move, S.A, S.R, S.B, S.G), b = firstGuess(move, saved.A, saved.R, saved.B, saved.G); while (a.length < saved.C.length) { a = halve(a); b = halve(b); } return a.map((q, i) => (i && i < a.length - 1 ? q.map((y, j) => y + saved.C[i][j] - b[i][j]) : q)); }

export async function searchPath(move, S, { seed = 1, saved = null, rule = RULE, run = null, log = null } = {}) {
  run ||= async (list) => list.map((t) => doTask(move, t)); const O = rule.opt, base = firstGuess(move, S.A, S.R, S.B, S.G), rng = (k) => makeRng(7919 * seed + k), cost = { evals: 0, slopes: 0, ms: 0, tasks: 0 };
  const go = async (what, list) => { const out = await run(list); for (const r of out) { cost.evals += r.evals; cost.slopes += r.slopes; cost.ms += r.ms; cost.tasks++; } const b = out.reduce((a, r) => (!a || r.J < a.J ? r : a), null); log?.(what, b?.J, out, cost); return out; };
  const least = (list) => list.filter((r) => r.ok).sort((a, b) => a.J - b.J)[0] || null; let best = null, n = base.length - 2;
  if (saved) best = least(await go('saved', [{ C: adapt(move, S, saved), opt: O.saved, best: Infinity }]));
  if (!best) {
    const first = await go('rough', Array.from({ length: rule.rough }, (_, k) => ({ C: k ? shake(base, 1, n, rule.noise, rng(k), move.scale) : base, opt: O.rough, best: Infinity }))), top = first.slice().sort((a, b) => a.rough - b.rough).slice(0, rule.keep);
    best = least(await go('full', top.map((r) => ({ C: r.C, opt: O.full, best: top[0].rough }))));
    if (!best) { // the numbers of the moving limb on (or off) its hold stay those of the stance they belong to
      const own = legSlots({}, move.limb), mix = (v, w) => v.map((x, i) => (move.how !== 'hold' && own.includes(i) ? w[i] : x)), R = S.R || S.A, G = S.G || S.B, wish = [];
      if (move.how !== 'on') wish.push(['R', mix(G, S.A)], ['R', mix(G, R)], ['R', S.A]); if (move.how !== 'off') wish.push(['G', mix(R, S.B)], ['G', mix(R, G)], ['G', S.B]);
      const got = await go('near', wish.map(([stance, v]) => ({ stance, v }))), pick = (k) => got.filter((q, i) => wish[i][0] === k).map((q) => q.v), Rs = [R, ...pick('R')], Gs = [G, ...pick('G')], pairs = Rs.flatMap((r) => Gs.map((g) => [r, g])), guess = pairs.flatMap(([r, g]) => [true, false].map((round) => firstGuess(move, S.A, r, S.B, g, round)));
      const more = await go('second', Array.from({ length: rule.second }, (_, k) => ({ C: k < guess.length ? guess[k] : shake(guess[k % guess.length], 1, n, rule.noise, rng(500 + k), move.scale), opt: O.rough, best: Infinity }))), t2 = more.slice().sort((a, b) => a.rough - b.rough).slice(0, rule.keep2);
      let tries = await go('second full', t2.map((r) => ({ C: r.C, opt: { ...O.full, drop: null }, best: Infinity }))); best = least(tries);
      for (let k = 0; k < rule.split && !best; k++) { tries = await go('split ' + (k + 1), tries.sort((a, b) => a.rough - b.rough).slice(0, rule.keep2).map((r) => ({ C: halve(r.C), opt: O.split, best: Infinity }))); best = least(tries); }
    }
    if (!best) return { ok: false, cost };
  }
  n = best.C.length - 2; let both = null; for (let k = 1; k <= rule.rounds; k++) {
    const list = both ? [{ C: both, opt: O.full, best: best.J }] : []; for (const js of TURNS) for (const x of [1, -1]) list.push({ C: turnLimbs(best.C, js, x * rule.turn, move.scale), opt: O.limb, best: best.J });
    for (let i = 0; i < rule.pieces; i++) { const g = rng(1000 * k + i), w = 1 + Math.floor(g.u() * 3), c = 1 + Math.floor(g.u() * (n - w + 1)); list.push({ C: shake(best.C, c, w, g.u() < 0.5 ? 1 : 2, g, move.scale), opt: O.piece, best: best.J, win: [Math.max(1, c - 1), Math.min(n, c + w)] }); }
    const better = (await go('round ' + k, list)).filter((r) => r.ok && r.J < best.J).sort((a, b) => a.J - b.J), old = best; if (better.length) best = better[0]; if (!better.length || best.J > old.J * (1 - rule.gain)) break;
    both = better[1] ? best.C.map((q, i) => q.map((x, j) => x + better[1].C[i][j] - old.C[i][j])) : null; // (the two best changes together: often about different limbs)
  }
  const last = least(await go('finish', [{ C: best.C, opt: O.finish, best: Infinity, jump: true }])); // (none: somewhere between the poses that count a limit stays broken; not a path to use: search without `saved`)
  return { ok: !!last, C: (last || best).C, spans: spansOf(move, best.C.length - 2), J: (last || best).J, seed, limb: move.limb, passive: move.passive, watch: last?.watch, jump: last?.jump, jumpAt: last?.jumpAt, cost };
}
