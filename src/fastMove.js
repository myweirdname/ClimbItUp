// The fast search behind a click: one move, searched from the stance she is in now, instead of from the three globally cheapest stances.
//
//   fastMove(move, A, run, options) → Promise of { ok, why, level, C, spans, J, S: { A, R, G, B }, … }
//   run = (tasks) → Promise of all results · run.workers = how many workers there are
//   doTask(move, t)                 one task in a worker; plain data in and out, its answer only depends on the move and on t
//
// 1. STANCES  the rest stance after the move (B), letting go (R) and just grabbed (G), all three downhill from A, with the hip bone moved along with the limb, plus a few jumps.
//             R and G are only a first guess: the path moves them (movePath.js), so nothing is done to make them the cheapest.
//             A leg hangs free: R and G have to lie on the same side of the other leg as each other (legSide.js); when no pair does, both sides are searched.
// 2. CHOICE   every B within NEAR of the cheapest one that was found may take part, also the one nearest to A: the PATH decides (its cost = time × effort, so a detour costs).
// 3. PATH     several first guesses side by side, briefly; the best few to the end, checked between the poses; the cheapest that passes the full frame check of tools/planHall.js.
// 3b. FRESH   not one good first guess: the stances of the limb that moves turned round, and new guesses with them (`fresh`); when those are no good either they are worked out last, before the answer is no.
// 4. FALLBACK level 1: random starts for the stances and new guesses · level 2: all rough paths so far at the same time, longer · level 3: the ordinary searchPath (without its rounds of improvement) on those stances.
// 5. LAST     before the answer is no because of the path: `loose` (the rows once more with SLACK of room for the thighs, then back to the real limit: first solve an easier problem next to it, then the real one; continuation, Nocedal & Wright 2006,
//             §11.3) and `close` (the best paths of all that failed go on from where they stopped, longer). Every answer has passed the full check with the real limits. [measured: 3 of 6 refusals of moves that can be made become a yes]
//             No path: once more from the start with other random starts (AGAIN), and then `roads`: the ways that came nearest, with the limb on another road through the air. Still no stance or no path = "no". A fixed number of tasks, never a clock: the same answer on every computer.
import * as Same from './sameMath.js';
import { firstGuess, aimed, spansOf, stanceProblem, frames, fineFrames, clock, timed, evalFrame, drawnBetween, problemAt, fitStance, withLimits, nearTurns, widen, touches, frameTol as tolOf } from './movePath.js';
import { makeRng, sqpExact as sqp, startOf, searchTask } from './stanceSearch.js';
import { searchPath, doTask as pathTask, shake, RULE as FULL } from './pathSearch.js';
import { refinePath, setSlack } from './pathSQP.js';
import { tooFar } from './reachProof.js';
import { makeTeam, doLooks, doSlopes } from './pathTeam.js';
import { sub, dot } from './body/mass.js';
import { legWinding, HALF } from './legSide.js'; import { LIMBS } from './limbNames.js';

export const RULE = { near: 0.25, plus: 0.02, /* a stance after the move may cost this much more than the cheapest one; wide: the one nearest to A; hold: seconds that it counts */ apart: 1.5, jumps: { B: 6, R: 3, G: 3 }, more: { B: 6, R: 2, G: 3 }, keepB: 3, keepRG: 2, rough: 10, least: 6, same: 0.005, copy: 0.02, wide: [1.5, 0.1], hold: 1, starts: 24, hops: 16, last: 1, nearly: 2e-3, finish: 2, close: 6, fresh: 8, group: 4, /* nearly: m, summed over the poses: a path that stopped this close to its limits is worth going on with; finish: how many times; group: paths refined at the same time (or one per worker) */ /* 1 = no slow fallbacks (level 2 and 3 found nothing any more that level 1 did not) */ // [all assumption, chosen on one move]
  opt: { rough: { m: 3, iterations: 7, tol: 1e-2, reuse: 0 }, more: { m: 3, iterations: 20, tol: 1e-2, reuse: 0 }, full: { m: 5, iterations: 30, box: 0.3, tol: 2e-2, check: 60, most: 45, reuse: 0 }, again: { m: 5, iterations: 30, box: 0.5, tol: 2e-2, check: 60, most: 45, reuse: 2 }, hard: { m: 5, iterations: 45, box: 0.5, tol: 2e-2, check: 60, most: 80, reuse: 2 } } };
const FRAMES = 60;

// ---- in a worker ----
const judge = (pb, r) => { if (!r.ok) { const o = [...(pb.eval(r.v).limits || [])].filter(([, x]) => x > 0); return { ok: false, cost: r.cost, v: Array.from(r.v), over: o.length ? o.reduce((x, q) => x + q[1], 0) : Infinity, blocked: o.map(([k]) => k) }; } const e = pb.eval(r.v); return { ok: !!e.ok, cost: e.cost, can: !!e.can, tooWeak: e.tooWeak || [], v: Array.from(r.v), ...(freeLeg(pb.situation) ? { side: legWinding(e.P) } : {}) }; };
const freeLeg = (S) => !S.limbs.lf || !S.limbs.rf;
const NEARBY = { iters: 60, tol: 3e-3, trust: 0.3, widest: 0.3 }; // small steps: the valley next to the pose of now, the one she can slide into [assumption]
const SOON = { iters: 40, tol: 3e-3 }; // a first guess does not have to be at the very bottom of its valley
function jump(pb, seed, k, from, wide = 0.4) { // jumpFrom of stanceSearch.js, but SOON [the same numbers there: 0.4 step, cut off at 6]
  const rng = makeRng(Math.imul(seed, 0x9E3779B1) ^ Math.imul(3e6 + k + 1, 0x85EBCA6B)), d = from.map((_, i) => pb.scale[i] * Math.max(-6, Math.min(6, wide * Same.tan(Math.PI * (rng.u() - 0.5)))));
  for (const t of [1, 0.6, 0.35, 0.2]) { const v = from.map((x, i) => x + t * d[i]); if (Number.isFinite(pb.eval(v, { open: true, light: true }).cost)) return sqp(pb, v, SOON); } return { ok: false, cost: Infinity, v: from };
}
// A rough path only looks at 3 poses per span: a leg can go straight through the other one in between and nobody sees it. So it is looked at once with 12 (no search, ± 40 ms); that decides the order. It refuses nothing
function seen(move, r) { if (!r.C || !Number.isFinite(r.rough)) return r; const { last } = refinePath(move, r.C, { m: 12, iterations: 0 }); return { ...r, rough: Math.max(r.rough, last.J + 100 * last.bad), ok: r.ok && last.bad < THROUGH }; }
const CROSS = 16; // looks on the way from one stance to another [assumption, numerical: a leg does not go half a turn round the other in a sixteenth of the way]
const THROUGH = 0.1; // m, summed over the poses: more than that is not a corner that is cut but a limb inside something [assumption; only for the order]
// A path in a trap: still well over its limits (TRAP.far: m, summed over the poses, in every round so far), and the last TRAP.rounds rounds took away less than TRAP.gain of that. The search has come to a place where no small change
// helps (a stationary point of the broken limits: Nocedal & Wright 2006, §18.4-18.5); more rounds end in the same place. A path that ever came near its limits goes on as before, and none stops before round TRAP.from: a path can get worse for some rounds first and then drop to zero at once
const TRAP = { far: 0.05, from: 12, rounds: 6, gain: 0.05 }; // [measured, see the notes of the trial]
const trapped = (h) => { const k = h.length - TRAP.rounds; if (h.length <= TRAP.from) return false; const a = Math.min(...h.slice(0, k)); return a >= TRAP.far && Math.min(...h.slice(k)) > (1 - TRAP.gain) * a; };
// Is the full check of a path of any use? It can only pass when no pose of the search is over a limit, and only one that is nearly there is gone on with (keepOpen)
const worth = (q) => q.ok || q.last.worst <= 0 || q.last.bad < RULE.nearly;
const DO = {
  down(move, { stance, v, near }) { const pb = stanceProblem(move, stance); return judge(pb, sqp(pb, fitStance(pb, v), near ? NEARBY : SOON)); },
  // the same, but only among the stances whose legs wind round each other in the same direction as in the pose with winding `as` (legSide.js; 0 = neither): that side is a region of its own, and the cheapest stance of all may lie in the other one
  sided(move, { stance, v, as }) { const pb = stanceProblem(move, stance), own = { ...pb, slopes: () => null, around: undefined, eval: (x, opt = {}) => { const e = pb.eval(x, opt); return e.limits && e.P ? withLimits(e, new Map([['leg side', -Math.sign(as) * legWinding(e.P)]]), opt.open) : e; } }; return judge(own, searchTask(own, { do: 'warm', seed: 1, v: fitStance(pb, v) })); },
  // Does the straight way between two stances go through the other leg? On the way round the winding changes gradually, on the way through it jumps by a whole turn (legSide.js). The two windings alone do not
  // tell: -0.17 and 0.17 are near each other and still lie on two sides (roof-1, lh:e: every row went through 13 cm of leg)
  crosses(move, { rows }) { return rows.map(([phase, S]) => { const W = widen(move, S), a = phase === 1 ? W.R : W.G || W.R, z = nearTurns(a, phase === 1 ? W.G : W.B); let last = null; for (let i = 0; i <= CROSS; i++) { const w = legWinding(evalFrame(move, phase, i / CROSS, a.map((x, k) => x + (z[k] - x) * i / CROSS), { open: true, light: true }).P); if (last !== null && Math.abs(w - last) > HALF) return true; last = w; } return false; }); }, // (the way as firstGuess makes it)
  warm(move, { stance, v }) { const pb = stanceProblem(move, stance); return judge(pb, searchTask(pb, { do: 'warm', seed: 1, v: fitStance(pb, v) })); }, // around a pose, also where no slope leads to a stance that holds
  jump(move, { stance, v, k, seed, wide }) { const pb = stanceProblem(move, stance); return judge(pb, jump(pb, seed, k, fitStance(pb, v), wide)); },
  // HOP: some starts, and then small jumps from the places where the best of them stopped, still over a limit (monotonic basin hopping: Wales & Doye 1997). The end of a search that failed is much nearer to a stance than a new random start
  hop(move, { stance, k, seed }) { const pb = stanceProblem(move, stance), rng = makeRng(Math.imul(seed, 0x9E3779B1) ^ Math.imul(5e6 + k + 1, 0x85EBCA6B)), ends = []; let last = { ok: false, cost: Infinity, v: startOf(pb, seed, HOP.first + k * HOP.starts) };
    for (let i = 0; i < HOP.starts + HOP.jumps; i++) { let v; if (i < HOP.starts) v = startOf(pb, seed, HOP.first + k * HOP.starts + i); else { if (!ends.length) break; const e = ends[(i - HOP.starts) % ends.length], w = HOP.wide[Math.floor((i - HOP.starts) / HOP.keep) % HOP.wide.length]; v = e.v.map((x, j) => x + (2 * rng.u() - 1) * w * pb.scale[j]); }
      const r = sqp(pb, v, HOP.opt); if (r.ok) { const q = judge(pb, r); if (q.ok) return q; } else if (r.end && Number.isFinite(r.bad) && ends.every((e) => Math.abs(e.bad - r.bad) > 1e-6)) { ends.push({ bad: r.bad, v: Array.from(r.end) }); ends.sort((a, b) => a.bad - b.bad); ends.length = Math.min(ends.length, HOP.keep); last = { ...r, v: ends[0].v }; } }
    return judge(pb, { ok: false, cost: Infinity, v: last.v }); },
  start(move, { stance, k, seed }) { const pb = stanceProblem(move, stance); return judge(pb, sqp(pb, startOf(pb, seed, k), SOON)); },
  guess(move, { S, round, noise, k, opt }) { let C = firstGuess(move, S.A, S.R, S.B, S.G, round); if (round && !noise && JSON.stringify(C) === JSON.stringify(firstGuess(move, S.A, S.R, S.B, S.G, false))) return { ok: false, J: Infinity, rough: Infinity, same: true, C }; if (noise) C = shake(C, 1, C.length - 2, noise, makeRng(k), move.scale); if (opt.coarse) { const { coarse, ...o } = opt; C = refinePath(move, C, { tol: o.tol, reuse: 0, ...coarse }).last.C; return seen(move, pathTask(move, { C, opt: o, best: Infinity })); } return seen(move, pathTask(move, { C, opt, best: Infinity })); }, // (coarse: trial, first a few rounds with fewer poses)
  more: (move, { C, opt }) => seen(move, pathTask(move, { C, opt, best: Infinity })), // a rough one that is not allowed yet: some rounds more
  full(move, { C, opt: { most, ...opt }, best, extra }) { // to the end in one worker, with the poses in between, and the full check
    const c0 = performance.now(), last = [], far = [], q = refinePath(move, C, { ...opt, extra, stop: (it, now) => { last.push(now.J + 100 * now.bad); far.push(now.bad); return it >= most || trapped(far) || (it >= 20 && Math.min(...last.slice(-10)) > 1.5 * best + 0.5); } });
    return { C: q.C, J: q.J, ok: q.ok, last: q.last.J + 100 * q.last.bad, bad: q.last.bad, top: q.last.top, poses: q.poses, iterations: q.iterations, ...(worth(q) ? check(move, q.C) : { wrong: -1 }), ms: performance.now() - c0 };
  },
  looks: (move, { list }) => doLooks(move, list),
  slopes: (move, { list }) => doSlopes(move, list),
  check: (move, { C }) => check(move, C),
  frames: (move, { C, part, of }) => { const path = { C, spans: spansOf(move, C.length - 2) }, [a, b] = cutOf(frames(path, FRAMES).length, part, of); path.more = fineFrames(move, path, FRAMES, [a, b]); const F = frames(path, FRAMES), k = path.more.at.length, E = F.slice(a, b + k).map((f) => ({ ...f, ...evalFrame(move, f.phase, f.u, f.v, { open: true }) })); return { sum: judged(move, E), at: path.more.at, E: E.map(slim) }; },
  drawn: (move, { E }) => { const D = drawnBetween(move, E); return { ...judged(move, D), D: D.map(({ t, P }) => ({ t, P: { skull: P.skull } })) }; },
  value(move, { C, m }) { const r = refinePath(move, C, { m, iterations: 0 }); return { J: r.J, worst: r.last.worst, bad: r.last.bad }; }, // the path cost of any path, measured as in the search
  plain: (move, { t }) => pathTask(move, t),
};
export const doTask = (move, t) => { if (t.aim) move = aimed(move, t.aim); if (!t.slack) return DO[t.do](move, t); setSlack(t.slack); try { return DO[t.do](move, t); } finally { setSlack(0); } };
// The check below divided over the workers: every frame (with the fine ones before it) is looked at by one of them, the time follows here, then the frames as they are drawn in between
const cutOf = (n, part, of) => [Math.floor(n * part / of), Math.floor(n * (part + 1) / of)];
const slim = ({ phase, u, v, w, leg, lean, P }) => ({ phase, u, v, w, leg, lean, P: { X: P.X, pelvis: P.pelvis, skull: P.skull, ang: P.ang, turn: P.turn } }); // (what `timed` and pathPlanner.js read)
function judged(move, E) { let wrong = 0, worst = 0, at = '', weak = 0; for (const f of E) { let bad = !Number.isFinite(f.cost), lag = f.phase === 1 && (move.how === 'hold' || touches(move, f.u)) ? f.P.lag || 0 : 0; if (lag > 1e-4) { bad = true; if (lag > worst) { worst = lag; at = 'limb behind'; } } for (const [k, q] of f.limits) { if (!(q <= tolOf(k))) bad = true; if (q > worst) { worst = q; at = k; } } if (bad) wrong++; if (f.tooWeak?.length) weak++; } return { wrong, worst, at, weak }; }
export async function checkAll(move, C, run) {
  const of = Math.max(1, run.workers || 1), r = await run(Array.from({ length: of }, (_, part) => ({ do: 'frames', C, part, of }))), E = timed(Object.assign(r.flatMap((q) => q.E), { uneven: true }), move.room), n = E.length;
  const s = await run(Array.from({ length: of }, (_, part) => { const [a, b] = cutOf(n - 1, part, of); return { do: 'drawn', E: E.slice(a, b + 1).map(({ phase, u, v, t }) => ({ phase, u, v, t })) }; })), all = [...r.map((q) => q.sum), ...s], top = all.reduce((a, b) => (b.worst > a.worst ? b : a)); return { wrong: all.reduce((x, q) => x + q.wrong, 0), worst: top.worst, at: top.at, weak: all.reduce((x, q) => x + q.weak, 0), frames: n, seconds: E.at(-1).t, seen: { at: r.flatMap((q) => q.at), E, between: s.flatMap((q) => q.D), worst: top.worst } }; // (seen: for pathPlanner.js finish, which starts with exactly these frames)
}
function check(move, C) { // the final check of pathPlanner.js (timed), with the same fine frames, so a path that passes here also passes there; weak = frames that need more than the strength of a joint (only information, planHall does not judge it either)
  const path = { C, spans: spansOf(move, C.length - 2) }; path.more = fineFrames(move, path, FRAMES); const E = clock(move, frames(path, FRAMES)); let wrong = 0, worst = 0, at = '', weak = 0;
  for (const f of [...E, ...drawnBetween(move, E)]) { let bad = !Number.isFinite(f.cost), lag = f.phase === 1 && (move.how === 'hold' || touches(move, f.u)) ? f.P.lag || 0 : 0; if (lag > 1e-4) { bad = true; if (lag > worst) { worst = lag; at = 'limb behind'; } } for (const [k, q] of f.limits) { if (!(q <= tolOf(k))) bad = true; if (q > worst) { worst = q; at = k; } } if (bad) wrong++; if (f.tooWeak?.length) weak++; }
  return { wrong, worst, at, weak, frames: E.length, seconds: E.at(-1).t };
}

// ---- on the page: deals out the tasks ----
const SLACK = 0.05; // m [assumption, numerical: a first path only; the paths the older rule found were at most 4.6 cm over the limit of the thighs]
const TAU = 2 * Math.PI, cheap = (a, b) => a.cost - b.cost;
// AGAIN. Whether a hard move is found hangs on the random starts: with other ones the same search finds a way where this one gave up. So before "no way" everything once more with other start numbers [measured: over20-2 rf:h 'no' with 1,
// 'yes' with 2 and 3]. A move that is found the first time is not touched; only that answer takes longer. Also when a stance is missing [measured: vert-1 rf:g has none with 1 and a way with 2]. A random search that starts afresh when it takes too long: Luby et al. 1993
const AGAIN = 1; // times
// ROADS. The way of a limb through the air has three numbers of its own (nudge, movePath.js limbAt), and every first guess has them at zero: a path that comes to its hold from the wrong side is stuck there, whatever the stances are [measured, vol-1 rf:e:
// heel, hip and the edge of the hold all 8 mm over at the moment of grabbing; of 7 such paths 4 became allowed with another road]. So, only where the answer would be no: the paths that came nearest, each from 6 other roads. by: m, beside the road
// halfway; far: m, summed over the poses, further from its limits than that is not the road; ways: how many paths; at: ways at the same time [all assumption, chosen on one move]
// HOP. Only where the answer would be no because a stance is missing: look for that one with `hop` (above); what it finds is given to one more search. rows: how many times, each with its own starts, for a stance that is missing · more: the same when every stance is there but no path: other stances, other paths [kink-2 rh:j: 4 seeds no without, 3 of 3 yes with them]; roads after it [all assumption; measured: a stance
// that 15 s of random starts did not find came after 1 s]
const HOP = { rows: 4, more: 10, starts: 8, jumps: 48, keep: 6, wide: [1, 0.5, 0.25], first: 5000, opt: { iters: 60, tol: 3e-3 } };
const ROLES = { hold: ['B', 'R', 'G'], on: ['B', 'G'], off: ['B', 'R'] };
const ROADS = { by: 0.3, far: 0.05, ways: 8, at: 2 };
export async function fastMove(move, A, run, options = {}) {
  const { seed = 1, study = null, log = null } = options, near = []; let a = await searchOnce(move, A, run, { ...options, near });
  for (let k = 1; k <= AGAIN && !a.ok && a.why !== 'length' && !study; k++) { log?.('again', seed + k); const b = await searchOnce(move, A, run, { ...options, seed: seed + k, near }); if (b.ok) return { ...b, again: k }; }
  if (!a.ok && a.why !== 'length' && !study) { const b = await hopped(move, A, run, a, options, near); if (b) return b; }
  return a;
}
async function hopped(move, A, run, a, options, near) { const { log = null } = options, seed = (options.seed ?? 1) + AGAIN + 1, given = {}, gone = a.why === 'stance' && a.missing, roles = gone || ROLES[move.how] || ROLES.hold, rows = gone ? HOP.rows : HOP.more; let whole = true;
  for (const stance of roles) { const ok = (await run(Array.from({ length: rows }, (_, k) => ({ do: 'hop', stance, seed, k })))).filter((q) => q.ok).sort((p, q) => p.cost - q.cost); log?.('hop', stance, ok.map((q) => q.cost.toFixed(2)).join(' ')); if (ok.length) given[stance] = ok; else if (gone) { whole = false; break; } }
  if (whole && Object.keys(given).length) { const b = await searchOnce(move, A, run, { ...options, seed, near, given }); if (b.ok) return { ...b, hop: true }; } // (a seed of its own: the numbers of the searches before it were tried)
  return near.length && move.how === 'hold' ? await near.at(-1).roads(near) : null; }
async function searchOnce(move, A, run, { seed = 1, rule = RULE, log = null, t0 = performance.now(), study = null, hints = [], near = [], given = {} } = {}) { // near: receives the paths that stopped close to their limits, for `roads` · hints: stances to start from as well, for B (the guesses of poseNet.js) · study (off in the game): receives every start with where it came from, and what it became when it was searched to the end
  const far = (a, b) => Same.size(a.map((x, i) => { let d = x - b[i]; if (i === 3 || (i >= 9 && i <= 14)) d -= TAU * Math.round(d / TAU); return d / move.scale[i]; }).slice(0, 17)), got = { B: [...(given.B || [])], R: [...(given.R || [])], G: [...(given.G || [])] }, lost = { B: [], R: [], G: [] }, mark = {}, out = { level: 0, mark };
  const note = (k) => { mark[k] ??= Math.round(performance.now() - t0); }, roles = move.how === 'on' ? ['B', 'G'] : move.how === 'off' ? ['B', 'R'] : ['B', 'R', 'G'], have = () => roles.every((r) => got[r].length);
  const keep = (list, r) => { r.forEach((q, i) => { const k = list[i].stance; if (q.ok) got[k].push(q); else lost[k].push(q); }); for (const k of roles) got[k].sort(cheap); if (have()) note('stances'); }, go = async (list) => keep(list, await run(list));
  // the hip bone goes along with the limb: by a part of its way (in the stance frame)
  const F = problemAt(move, 0, 0).situation.frame, d = move.from && move.to ? sub(move.to.p, move.from.p) : [0, 0, 0], from = move.lean ? [...A.slice(0, 17), ...['lh', 'rh'].map((n, i) => (n !== move.limb && move.before.limbs[n]?.lean ? A[17 + i] ?? null : null))] : A, along = (v, x) => { const w = v.slice(); // (from: A, the angle of the hand that moves is still to be guessed on its new hold)
    w[0] += x * dot(d, F.u); w[1] += x * dot(d, F.v); w[2] += x * dot(d, F.n); return w; };
  const differ = (list, count) => { const o = []; for (const q of list) if (o.length < count && o.every((p) => far(p.v, q.v) > rule.apart && Math.abs(q.cost - p.cost) > rule.copy * p.cost)) o.push(q); return o; };
  const jumps = (stance, count, from, k0) => (from.length ? Array.from({ length: count }, (_, i) => ({ do: 'jump', stance, seed, k: k0 + i, v: from[i % from.length] })) : []), down = (stance, list) => list.map((v) => ({ do: 'down', stance, v })), slide = (stance, list) => list.map((v) => ({ do: 'down', stance, v, near: true }));
  const has = (r) => roles.includes(r);
  const second = async (k) => { const Bs = differ(got.B, 3).map((q) => q.v), Rs = differ(got.R, 1).map((q) => q.v), Gs = differ(got.G, 2).map((q) => q.v);
    await go([...jumps('B', rule.more.B, Bs.slice(0, 2), 10 + k), ...(has('G') ? [...down('G', [...Bs, ...Rs]), ...slide('G', [...Bs.slice(0, 2), ...Rs]), ...jumps('G', rule.more.G, Gs, 210 + k)] : []), ...(has('R') ? [...down('R', [...Gs.slice(0, 1), ...Bs.slice(0, 1)]), ...jumps('R', rule.more.R, Rs, 110 + k)] : [])]); };
  const first = async () => { await go([...down('B', [from, along(from, 0.25), along(from, 0.5)]), ...slide('B', [along(from, 0.25)]), ...(has('R') ? slide('R', [A]) : []), ...(has('G') ? slide('G', [from, along(from, 0.25)]) : []), ...jumps('B', rule.jumps.B, [along(from, 0.25), from], 0), ...(has('R') ? [...down('R', [A]), ...jumps('R', rule.jumps.R, [A], 100)] : []), ...(has('G') ? [...down('G', [from, along(from, 0.25)]), ...jumps('G', rule.jumps.G, [along(from, 0.25)], 200)] : []), ...down('B', hints)]);
    await second(0); log?.('stances', Object.fromEntries(roles.map((r) => [r, got[r].slice(0, 5).map((q) => +q.cost.toFixed(3))])), Math.round(performance.now() - t0));
  };
  const widen_ = async () => { out.level = Math.max(out.level, 1); // random starts: another part of the room
    // (both kinds: some stances are only found from the pose of now, others only from far away; chances per try measured with tools/chance.mjs: at least 1 in 10 and 1 in 5 on the hardest click)
    const list = roles.filter((r) => !got[r].length || r === 'B').flatMap((r) => [...Array.from({ length: rule.starts }, (_, k) => ({ do: 'start', stance: r, seed, k })), ...(got[r].length ? [] : Array.from({ length: rule.starts }, (_, k) => ({ do: 'jump', stance: r, seed, k: 900 + k, v: k % 2 ? along(r === 'R' ? A : from, 0.5) : r === 'R' ? A : from, wide: 0.8 })))]), none = roles.filter((r) => !got[r].length), first = list.filter((t) => none.includes(t.stance)), a = await run(first); // (first only what is missing: without it there is no move, however many others are found)
    if (none.some((k) => !a.some((q, i) => q.ok && first[i].stance === k))) { keep(first, a); return; } const rest = list.filter((t) => !none.includes(t.stance)), b = await run(rest); keep(list, list.map((t) => (none.includes(t.stance) ? a[first.indexOf(t)] : b[rest.indexOf(t)]))); // (in the old order: the same answer)
    await go(roles.flatMap((r) => jumps(r, rule.hops, differ(got[r], 4).map((q) => q.v), 400))); };
  const no = (why, more) => { note('done'); return { ...out, ok: false, why, blocked: roles.filter((r) => !got[r].length).map((r) => [r, lost[r].sort(cheap)[0]?.blocked]), ...more }; };
  if (tooFar(move.after)) return no('length'); // proven: no torso reaches all these holds
  // Nothing found for one of them: some stances (a hand just on its hold, a foot in the air) hold only in a small corner, and no slope leads there
  const around = async () => { const known = [...differ(got.B, 3).map((q) => q.v), ...differ(got.R, 1).map((q) => q.v)]; await go(roles.filter((r) => !got[r].length).flatMap((r) => [r === 'R' ? A : from, along(r === 'R' ? A : from, 0.25), ...known].map((v) => ({ do: 'warm', stance: r, v })))); };
  // Only letting go or grabbing is missing (one hand and one foot: some of those stances are a pocket that 1 in 400 random starts hits): they are first guesses, the path moves them anyway. So the nearest ones that are a hair over their limits will do;
  // every pose of the path still has to pass all limits and the full check. One try, no wider search: a hopeless move is refused almost as soon as before
  const nearly = () => { if (!got.B.length) return false; for (const k of roles) if (!got[k].length) got[k] = lost[k].filter((q) => q.over < THROUGH).sort((p, q) => p.over - q.over).slice(0, 4).map((q) => ({ ...q, cost: q.over })); out.loose = have(); return out.loose; };
  await first(); if (!have()) { await around(); if (have()) await second(500); } if (!have()) { await widen_(); if (have()) await second(500); else { out.missing = roles.filter((r) => !got[r].length); } if (!have() && !nearly()) return no('stance'); }

  // A leg that hangs free (legSide.js): when every pair of letting go and grabbing lies on two sides, all rows go through a leg. Then each of the two is looked for once more on the side of the other
  const cut = new Map(), apart = (p, q) => !!cut.get(p)?.get(q), know = async () => { // cut: stance → the next one in the row → does the way go through a leg
    const l = []; for (const [a, b] of has('G') ? [['R', 'G'], ['G', 'B']] : [['R', 'B']]) for (const p of got[a]) for (const q of got[b]) if (p.side !== undefined && q.side !== undefined && !cut.get(p)?.has(q)) l.push([p, q, b === 'G' ? [1, { A, R: p.v, G: q.v, B: got.B[0].v }] : [2, { A, R: has('G') ? got.R[0]?.v ?? null : p.v, G: has('G') ? p.v : null, B: q.v }]]); if (!l.length) return;
    const n = Math.max(1, run.workers || 1), r = await run(Array.from({ length: n }, (_, i) => ({ do: 'crosses', rows: l.filter((_q, k) => k % n === i).map((x) => x[2]) }))); l.forEach(([p, q], k) => { if (!cut.has(p)) cut.set(p, new Map()); cut.get(p).set(q, r[k % n][Math.floor(k / n)]); }); };
  await know();
  if (has('R') && has('G') && got.R.every((p) => got.G.every((q) => apart(p, q)))) {
    note('sides'); const near = (stance, list) => differ(list, 2).flatMap((q) => [q.v, stance === 'R' ? A : got.B[0].v].map((v) => ({ do: 'sided', stance, v, as: q.side }))); await go([...near('G', got.R), ...near('R', got.G)]);
    log?.('sides', ['R', 'G'].map((k) => got[k].map((q) => `${q.cost.toFixed(2)} (${q.side.toFixed(2)})`)), Math.round(performance.now() - t0));
  }
  const through = (l) => l.some((q, i) => i > 0 && apart(l[i - 1], q)); // a row that goes through a leg
  // Not one first guess is any good: then it is the stances, not the noise (measured: of 360 rows of the stances at hand not one was good). The jumps above mostly move the torso; that the foot or the elbow of the limb that moves
  // points the other way is a valley of its own, which they only find by chance. So: the best stances with only that limb turned all the way round, and the jumps with another start number. → rows with at least one new stance
  const fresh = async (salt) => { const old = new Set(roles.flatMap((r) => got[r])), i = LIMBS.indexOf(move.limb), round = i < 2 ? [[1.6, 0], [-1.6, 0], [0.8, 0], [-0.8, 0], [Math.PI, 0]] : [[0, Math.PI / 2], [0, -Math.PI / 2], [0, Math.PI], [0.8, 0], [-0.8, 0]]; // (elbow or knee, direction of the foot)
    const turned = (stance) => differ(got[stance], 2).flatMap((q) => round.map(([a, b]) => { const v = q.v.slice(); v[9 + i] += a; if (b) v[11 + i] += b; return { do: 'down', stance, v }; })), again = (stance, from) => jumps(stance, rule.jumps[stance], from, 600 + salt).map((t) => ({ ...t, seed: seed + 1 }));
    await go([...roles.flatMap(turned), ...again('B', [along(from, 0.25), from]), ...(has('R') ? again('R', [A]) : []), ...(has('G') ? again('G', [along(from, 0.25)]) : [])]); await know();
    const main = has('G') ? 'G' : 'R', isNew = (q) => q && !old.has(q), top = got.B[0].cost, Bs = got.B.filter((q) => q.cost <= top * (1 + rule.near) + rule.plus), d2 = (a, b) => Same.sq(far(a, b)), rows = [], put = (g, bs) => { let least = Infinity, row = null; for (const b of bs) for (const r of main === 'G' && has('R') ? got.R : [null]) { if (!isNew(g) && !isNew(b) && !isNew(r)) continue; const l = [r, g, b].filter(Boolean); if (through(l)) continue; let x = 0, p = A; for (const q of l) { x += d2(q.v, p); p = q.v; } if (x < least) { least = x; row = { b, S: { A, R: main === 'G' ? r && r.v : g.v, G: main === 'G' ? g.v : null, B: b.v } }; } } if (row && !rows.some((q) => q.S.R === row.S.R && q.S.G === row.S.G && q.S.B === row.S.B)) rows.push(row); };
    for (const g of differ(got[main].filter(isNew), rule.fresh - 2)) put(g, Bs); for (const b of differ(Bs.filter(isNew), 2)) { let least = null, x0 = Infinity; for (const g of got[main]) { const x = d2(g.v, b.v); if (x < x0 && !through([g, b])) { x0 = x; least = g; } } if (least) put(least, [b]); } return rows; };

  const late = [], spare = [], open = [], failed = [], fail = (r, q) => { if (Number.isFinite(q.last)) failed.push({ C: q.C, poses: q.poses, floor: r.floor, rough: q.last, b: r.b, S: r.S }); if (q.bad < ROADS.far) near.push({ C: q.C, bad: q.bad, b: r.b, S: r.S, roads }); }, allowed = (q, c) => c && !c.wrong && (q.ok || c.worst <= 0); // the search says so itself (as planHall asks), or not one frame breaks any limit at all, without the tolerance of the check
  // One group of paths at the same time, each in its own worker; the cheapest that is allowed. The ones that stopped with hardly anything over a limit come in `open`: to go on with from where they are
  const side = async (list, opt, name) => {
    const full = (await run(list.map((r) => ({ do: 'full', C: r.C, opt: r.floor ? { ...opt, floor: r.floor } : opt, extra: r.poses, best: r.rough, ...(r.aim ? { aim: r.aim } : {}) })))).map((q, i) => ({ q, r: list[i], i })); log?.(name, full.map(({ q, r }) => `${r.times ? '+' : ''}${q.last.toFixed(2)} ${q.iterations}it ${q.ok ? 'ok' : ''} wrong ${q.wrong} ${q.at || ''} ${q.worst?.toExponential?.(1) || ''} bad ${q.bad.toFixed(4)} ${q.top} ${Math.round(q.ms)}ms`), Math.round(performance.now() - t0));
    for (const { q, r } of full) if (!allowed(q, q)) { keepOpen(r, q, opt.most); fail(r, q); } const w = full.filter(({ q }) => allowed(q, q)).sort((x, y) => x.q.J + rule.hold * x.r.b.cost - y.q.J - rule.hold * y.r.b.cost)[0]; return w && { ...w.q, b: w.r.b, S: w.r.S, rank: w.i, ...(w.r.aim ? { aim: w.r.aim } : {}) };
  };
  // Worth going on with: its rounds were up while hardly anything was left over a limit (one that stopped by itself found nothing better there: going on ends in the same place). Or it passed, but a drawn frame is a hair over: then a little further from the limits
  const keepOpen = (r, q, most) => { const hair = q.ok && q.worst < 1e-3; if (q.wrong >= 0 && (r.times || 0) < rule.finish && (hair || (!q.ok && q.iterations >= most && q.bad < rule.nearly))) open.push({ C: q.C, poses: q.poses, floor: hair ? 5e-5 : r.floor, rough: q.last, b: r.b, S: r.S, times: (r.times || 0) + 1, ...(r.aim ? { aim: r.aim } : {}) }); };
  // In groups: first those that are nearly there, the rest of the group are new starts. (Starting anew costs all rounds again and often ends in the same place; all starts at once makes a good one wait for the hopeless ones.)
  const byGroup = async (all, opt, name) => { const wait = all.slice().sort((p, q) => p.rough - q.rough).slice(0, rule.rough), n = Math.max(rule.group, run.workers || 1);
    while (wait.length || open.length) { open.sort((p, q) => p.rough + rule.hold * p.b.cost - q.rough - rule.hold * q.b.cost); const list = open.splice(0, n); open.length = 0; list.push(...wait.splice(0, n - list.length)); const good = await side(list, opt, name); if (good) { open.length = 0; return good; } } return null; };
  // A second try starts from OTHER rows than the first: the smoothest ones that differ from everything tried so far (one of the three stances further than `apart`). B from the reasonable ones first, then any B.
  const begun = [], other = (count, Bl, from) => { const o = [], n = (list) => (list.length ? list : [null]), Rl = n(has('R') ? got.R : []), Gl = n(has('G') ? got.G : []), D = (a, b) => Same.sq(far(a, b));
    const AR = Rl.map((q) => (q ? D(A, q.v) : 0)), RG = Rl.map((q) => Gl.map((g) => (g ? D(q ? q.v : A, g.v) : 0))), GB = Gl.map((g) => Bl.map((b) => (g ? D(g.v, b.v) : 0))), RB = Rl.map((q) => Bl.map((b) => (Gl[0] ? 0 : D(q ? q.v : A, b.v)))), rows = [];
    Rl.forEach((_, i) => Gl.forEach((_g, j) => Bl.forEach((_b, k) => rows.push([AR[i] + RG[i][j] + GB[j][k] + RB[i][k], i, j, k])))); rows.sort((x, y) => x[0] - y[0]); const alike = (a, b) => (!a && !b) || (a && b && far(a, b) < rule.apart);
    for (const [, i, j, k] of rows) { if (o.length >= count) break; if (through([Rl[i], Gl[j], Bl[k]].filter(Boolean))) continue; const S = { A, R: Rl[i]?.v ?? null, G: Gl[j]?.v ?? null, B: Bl[k].v }; if ([...from, ...begun, ...o.map((q) => q.S)].some((q) => alike(q.R, S.R) && alike(q.G, S.G) && alike(q.B, S.B))) continue; o.push({ b: Bl[k], S }); } return o; };
  const attempt = async (salt) => {
    await know();
    const b0 = got.B[0].cost, near = (list) => list.slice().sort((p, q) => far(p.v, A) - far(q.v, A))[0], Bs = differ([near(got.B.filter((q) => q.cost <= b0 * rule.wide[0] + rule.wide[1])), got.B[0], near(got.B.filter((q) => q.cost <= b0 * (1 + rule.near) + rule.plus)), ...got.B.filter((q) => q.cost <= b0 * (1 + rule.near) + rule.plus)], rule.keepB); // the nearest one may be somewhat dearer
    // The whole row A → R → G → B decides, not one neighbour: the sum of the squared distances is least when no piece has to turn far at once (a leg that must swing round between R and G goes through the other leg).
    // After that: G nearest to B, and the cheapest R and G
    const rs = has('R') ? got.R : [null], gs = has('G') ? got.G : [null], d2 = (a, b) => Same.sq(far(a, b)), row = (b, r, g) => { const l = [A, r?.v, g?.v, b.v].filter(Boolean); let x = through([r, g, b].filter(Boolean)) ? 1e6 : 0; for (let i = 1; i < l.length; i++) x += d2(l[i], l[i - 1]); return x; }, set = (b, r, g) => ({ b, cut: through([r, g, b].filter(Boolean)), S: { A, R: r && r.v, G: g && g.v, B: b.v } });
    const least = (list, f) => { let m = Infinity, o = null; for (const q of list) { const x = f(q); if (x < m) { m = x; o = q; } } return o; }, pairs = rs.flatMap((r) => gs.map((g) => [r, g])), smooth = (b) => { const q = least(pairs, ([r, g]) => row(b, r, g)); return set(b, ...q); };
    const nearA = rs[0] && least(rs, (r) => far(r.v, A)), nearB = (b) => gs[0] && least(gs, (g) => far(g.v, b.v)), all = [...got.B].filter((q) => q.cost <= b0 * rule.wide[0] + rule.wide[1]), close = least(all, (b) => Math.min(...pairs.map(([r, g]) => row(b, r, g))));
    const sets = Bs.map(smooth); if (close && !Bs.includes(close)) sets.splice(1, 0, smooth(close));
    // from where: every B by its smoothest row; the same with elbows and knees the way round that is free (wayRound); by the nearest and the cheapest R and G; then with noise
    const from = [], names = new Set(), sameWay = (s) => { const q = s.S, a = firstGuess(move, q.A, q.R, q.B, q.G, false), b = firstGuess(move, q.A, q.R, q.B, q.G, true); return a.length === b.length && a[0].every((_, j) => { const d = b[0][j] - a[0][j]; return Math.abs(d - TAU * Math.round(d / TAU)) < 1e-9 && a.every((c, i) => Math.abs(b[i][j] - c[j] - d) < 1e-9); }); }, // (the other way round is the same way when all of it is only whole turns further)
      put = (s, round, noise, src = '') => { if (s.cut && sets.some((q) => !q.cut)) return; if (round && !noise && sameWay(s)) return; const id = JSON.stringify([s.S.R, s.S.G, s.S.B, round]); if (noise || !names.has(id)) { names.add(id); from.push([s, round, noise, src]); } };
    if (begun.length) { const a = other(6, all, []); for (const s of [...a, ...other(4, got.B, a.map((q) => q.S))]) put(s, false, 0, 'other'); }
    if (!from.length) { for (const s of sets) put(s, false, 0, s.b === close && !Bs.includes(close) ? 'closest row' : 'smooth B' + Bs.indexOf(s.b)); for (const b of Bs) put(set(b, nearA, nearB(b)), false, 0, 'nearest R G B' + Bs.indexOf(b)); put(set(Bs[0], rs[0], gs[0]), false, 0, 'cheapest R G'); for (const s of sets) put(s, true, 0, 'way round'); for (let k = 0; from.length < rule.least; k++) { const l = sets.some((q) => !q.cut) ? sets.filter((q) => !q.cut) : sets; put(l[k % l.length], k % 2 === 1, 1, 'noise'); } } begun.push(...from.map(([q]) => q.S));
    const list = from.slice(0, rule.rough).map(([s, round, noise, src], k) => [{ do: 'guess', S: s.S, round, noise, k: 7919 * seed + salt + k, opt: rule.opt.rough }, s.b, src]);
    let rough = (await run(list.map(([t]) => t))).map((r, i) => ({ ...r, b: list[i][1], S: list[i][0].S, src: list[i][2], round: list[i][0].round })).filter((r) => !r.same); note('rough');
    if (!rough.some((r) => r.ok)) { const m = await run(rough.map((r) => ({ do: 'more', C: r.C, opt: rule.opt.more }))); rough = rough.map((r, i) => ({ ...r, ...m[i] })); out.more = true; } // a hard one: longer
    if (!rough.some((r) => r.ok)) { const t1 = performance.now(), keepOld = Object.fromEntries(roles.map((r) => [r, got[r].slice()])), rows = await fresh(salt), g = await run(rows.map((s, k) => ({ do: 'guess', S: s.S, round: false, noise: 0, k: 7919 * seed + salt + 20 + k, opt: rule.opt.rough }))), more = rows.map((s, k) => ({ ...g[k], ...s, src: 'fresh', round: false })); note('fresh'); log?.('fresh', more.map((r) => `${r.rough.toFixed(2)}(${r.b.cost.toFixed(2)})${r.ok ? '' : '!'}`), Math.round(performance.now() - t1), Math.round(performance.now() - t0));
      if (more.some((r) => r.ok)) { rough.push(...more); begun.push(...rows.map((q) => q.S)); out.fresh = true; } else { Object.assign(got, keepOld); late.push(...more); } } // (nothing good among them either: exactly on as before, and these come at the very end)
    const value = (r) => r.rough + rule.hold * r.b.cost; rough.sort((p, q) => value(p) - value(q)); log?.('rough', rough.map((r) => `${r.rough.toFixed(2)}(${r.b.cost.toFixed(2)})${r.ok ? '' : '!'}`), Math.round(performance.now() - t0)); // effort of the path + of staying `hold` seconds in the stance after it
    if (study) { const f = await run(rough.map((q) => ({ do: 'full', C: q.C, opt: rule.opt.again, best: Infinity }))); study.push(...rough.map((q, i) => ({ src: q.src, round: q.round, S: q.S, costB: q.b.cost, rough: q.rough, roughOk: q.ok, ok: allowed(f[i], f[i]), J: f[i].J, last: f[i].last, wrong: f[i].wrong, at: f[i].at, iterations: f[i].iterations, ms: f[i].ms, seconds: f[i].seconds, C: f[i].C, place: i, salt }))); }
    const top = []; for (const q of rough) if (top.length < rule.rough && top.every((p) => Math.abs(p.rough - q.rough) > rule.same * p.rough)) top.push(q); // (the same path found twice: once is enough)
    if (log) (out.tops ||= []).push(...top.map((q) => ({ C: q.C, rough: q.rough, ok: q.ok }))); // (to look at a failure afterwards)
    // one path at a time, its poses divided over all workers (the same answer as in one worker: tools/check5.mjs); in the order of the rough ones, the first that is allowed
    const split = async (what, list) => { const n = Math.max(1, Math.min(run.workers || 1, list.length)), parts = Array.from({ length: n }, (_, i) => list.filter((_q, k) => k % n === i)), r = await run(parts.map((l) => ({ do: what, list: l }))); return list.map((_, k) => r[k % n][Math.floor(k / n)]); };
    let good = null; const team = async (i, C, { most, ...o }) => { const best = top[i].rough, last = [], far = [], t = performance.now(), q = await makeTeam({ looks: (l) => split('looks', l), slopes: (l) => split('slopes', l) })(move, C, { ...o, stop: (it, now) => { last.push(now.J + 100 * now.bad); far.push(now.bad); return it >= most || trapped(far) || (it >= 15 && Math.min(...last.slice(-10)) > 1.5 * best + 0.5); } }); // (ten rounds in a row far above the best rough one: this goes nowhere)
      out.rounds = (out.rounds || 0) + q.iterations; const c = worth(q) ? await checkAll(move, q.C, run) : null; log?.('full', i, q.ok, +(q.last.J + 100 * q.last.bad).toFixed(3), q.last.top, q.iterations, 'wrong', c?.wrong, c?.at, c?.worst.toExponential(1), Math.round(performance.now() - t), Object.fromEntries(Object.entries(q.T).map(([k, x]) => [k, Math.round(x)])), Math.round(performance.now() - t0));
      if (!allowed(q, c) && c) keepOpen(top[i], { ...c, C: q.C, poses: q.poses, last: q.last.J + 100 * q.last.bad, bad: q.last.bad, ok: q.ok, iterations: q.iterations }, most);
      if (!allowed(q, c)) fail(top[i], { C: q.C, poses: q.poses, last: q.last.J + 100 * q.last.bad });
      if (allowed(q, c)) good = { ...c, C: q.C, J: q.J, b: top[i].b, S: top[i].S, rank: i }; return { q, c }; };
    if (top.length) { const { q, c } = await team(0, top[0].C, rule.opt.full); if (!good && q.ok && c && c.worst < 1e-3) await team(0, q.C, { ...rule.opt.full, floor: 5e-5, iterations: 15 }); } // (the drawn frame between two poses goes straight, the path is curved: a hair over a limit. Once more, a little further from it)
    if (!good) good = await byGroup(open.length ? top.slice(1) : top, rule.opt.again, 'side'); // (the first one goes on, or starts again with other settings)
    spare.push(...top.slice(0, 5)); // (also the one that failed: the longer search has other settings)
    return { good, rough };
  };
  const yes = (r) => { note('done'); const { b, S, C, J, wrong, worst, at, weak, seconds } = r; return { ...out, ok: true, C, spans: spansOf(move, C.length - 2), J, S, wrong, worst, at, weak, seconds, seen: r.seen, rank: r.rank, costB: b.cost, canB: b.can, bestB: got.B[0].cost, ...(r.aim ? { aim: r.aim } : {}) }; };
  async function roads(all) { note('roads'); const ways = [], z = 17; for (const q of all.slice().sort((x, y) => x.bad - y.bad)) if (ways.length < ROADS.ways && ways.every((p) => Math.abs(p.bad - q.bad) > rule.same * p.bad)) ways.push(q); open.length = 0;
    const other = ways.map((q) => [0, 1, 2].flatMap((i) => [ROADS.by, -ROADS.by].map((d) => ({ C: q.C.map((v, k) => (k && k < q.C.length - 1 ? v.map((x, j) => (j === z + i ? x + d : x)) : v)), rough: Infinity, b: q.b, S: q.S }))));
    for (let i = 0; i < other.length; i += ROADS.at) { const good = await side(other.slice(i, i + ROADS.at).flat(), rule.opt.hard, 'roads'); if (good) { out.roads = true; return yes(good); } }
    const good = open.length ? await byGroup([], rule.opt.hard, 'roads on') : null; if (good) { out.roads = true; return yes(good); } return null; }
  let a = await attempt(0); if (a.good) return yes(a.good); if (out.loose) return no('stance');
  if (!out.level) { await widen_(); await second(500); } a = await attempt(50); if (a.good) return yes(a.good); // (also when the stances already needed the wide search: other rows)
  // The fresh rows that were no good at once: worked out too before the answer is no (measured: 6 of 27 moves that had no way get one)
  if (late.length) { note('late'); const good = await byGroup(late, rule.opt.again, 'late'); if (good) { out.late = true; return yes(good); } }
  { note('loose'); const S = begun.slice(0, 2 * rule.rough), g = (await run(S.map((q, k) => ({ do: 'guess', S: q, round: false, noise: 0, k: 7919 * seed + 300 + k, opt: rule.opt.rough, slack: SLACK })))).map((q, k) => ({ ...q, S: S[k], b: got.B.find((b) => b.v === S[k].B) || got.B[0] })).filter((q) => Number.isFinite(q.rough)).sort((x, y) => x.rough - y.rough), list = [];
    for (const q of g) if (list.length < rule.close && list.every((p) => Math.abs(p.rough - q.rough) > rule.same * p.rough)) list.push(q); log?.('loose', g.map((q) => q.rough.toFixed(1)), Math.round(performance.now() - t0));
    const f = await run(list.map((q) => ({ do: 'full', C: q.C, opt: rule.opt.again, best: Infinity, slack: SLACK }))), near = f.map((q, i) => ({ C: q.C, poses: q.poses, rough: q.last, bad: q.bad, b: list[i].b, S: list[i].S })).filter((q) => q.bad < THROUGH); log?.('loose', f.map((q) => `${q.last.toFixed(2)} bad ${q.bad.toFixed(4)} ${q.top} ${Math.round(q.ms)}`), Math.round(performance.now() - t0));
    if (near.length) { const good = await side(near, rule.opt.hard, 'tight'); if (good) { out.loosened = true; return yes(good); }
      const half = await run(near.map((q) => ({ do: 'full', C: q.C, opt: rule.opt.hard, best: Infinity, slack: SLACK * 0.4 }))), then = half.map((q, i) => ({ C: q.C, poses: q.poses, rough: q.last, bad: q.bad, b: near[i].b, S: near[i].S })).filter((q) => q.bad < THROUGH); log?.('half', half.map((q) => `${q.last.toFixed(2)} bad ${q.bad.toFixed(4)} ${q.top}`), Math.round(performance.now() - t0)); // (the last 5 cm at once is too much for some: first to 2 cm)
      if (then.length) { const g2 = await side(then, rule.opt.hard, 'tight 2'); if (g2) { out.loosened = true; return yes(g2); } } } }
  if (failed.length) { note('close'); const list = []; for (const q of failed.sort((x, y) => x.rough - y.rough)) if (list.length < rule.close && list.every((p) => Math.abs(p.rough - q.rough) > rule.same * p.rough)) list.push(q); if (log) out.closed = list; const good = await side(list, rule.opt.hard, 'close'); if (good) { out.close = true; return yes(good); } }
  if (rule.last < 2) return no('path');
  out.level = 2; note('hard'); { const good = await byGroup(spare, rule.opt.hard, 'hard'); if (good) return yes(good); } out.level = 3; note('level3'); let tried = 0; const seen = new Set();
  for (const r of a.rough) { const id = JSON.stringify(r.S.B); if (seen.has(id) || tried >= 2) continue; seen.add(id); tried++;
    const q = await searchPath(move, r.S, { seed, rule: { ...FULL, rounds: 0 }, run: (list) => run(list.map((t) => ({ do: 'plain', t }))) }); log?.('level 3', q.ok, q.J, Math.round(performance.now() - t0)); if (!q.C) continue;
    const [c] = await run([{ do: 'check', C: q.C }]); if (q.ok && !c.wrong) return yes({ ...r, ...c, C: q.C, J: q.J }); }
  return no('path');
}
