// The fast search behind a click: one move, searched from the stance she is in now, instead of from the three globally cheapest stances.
//
//   fastMove(move, A, run, options) → Promise of { ok, why, level, C, spans, J, S: { A, R, G, B }, … }
//   run = (tasks) → Promise of all results · run.workers = how many workers there are
//   doTask(move, t)                 one task in a worker; plain data in and out, its answer only depends on the move and on t
//
// 1. STANCES  the rest stance after the move (B), letting go (R) and just grabbed (G), all three downhill from A, with the hip bone moved along with the limb, plus a few jumps.
//             R and G are only a first guess: the path moves them (movePath.js), so nothing is done to make them the cheapest.
// 2. CHOICE   every B within NEAR of the cheapest one that was found may take part, also the one nearest to A: the PATH decides (its cost = time × effort, so a detour costs).
// 3. PATH     several first guesses side by side, briefly; the best few to the end, checked between the poses; the cheapest that passes the full frame check of tools/planHall.js.
// 4. FALLBACK level 1: random starts for the stances and new guesses · level 2: all rough paths so far at the same time, longer · level 3: the ordinary searchPath (without its rounds of improvement) on those stances.
//             Still no stance or no path = "no". A fixed number of tasks, never a clock: the same answer on every computer.
import { firstGuess, spansOf, stanceProblem, frames, fineFrames, clock, drawnBetween, problemAt } from './movePath.js';
import { makeRng, sqp, searchTask, workOut } from './stanceSearch.js';
import { searchPath, doTask as pathTask, shake, RULE as FULL } from './pathSearch.js';
import { refinePath } from './pathSQP.js';
import { makeTeam, doLooks, doSlopes } from './pathTeam.js';
import { sub, dot } from './body/mass.js';

export const RULE = { near: 0.25, plus: 0.02, /* a stance after the move may cost this much more than the cheapest one; wide: the one nearest to A; hold: seconds that it counts */ apart: 1.5, jumps: { B: 6, R: 3, G: 3 }, more: { B: 6, R: 2, G: 3 }, keepB: 3, keepRG: 2, rough: 6, same: 0.005, copy: 0.02, wide: [1.5, 0.1], hold: 1, starts: 24, hops: 16, // [all assumption, chosen on one move]
  opt: { rough: { m: 3, iterations: 10, tol: 1e-2, reuse: 0 }, more: { m: 3, iterations: 20, tol: 1e-2, reuse: 0 }, full: { m: 5, iterations: 30, box: 0.3, tol: 2e-2, check: 60, most: 45, reuse: 0 }, again: { m: 5, iterations: 30, box: 0.5, tol: 2e-2, check: 60, most: 45, reuse: 2 }, hard: { m: 5, iterations: 45, box: 0.5, tol: 2e-2, check: 60, most: 80, reuse: 2 } } };
const FRAMES = 60, tolOf = (k) => (/ hold \d+$/.test(k) ? 1e-9 : / wall$|^mat| mat$/.test(k) ? 1e-3 : 0.01); // as tools/planHall.js

// ---- in a worker ----
const judge = (pb, r) => { if (!r.ok) return { ok: false, cost: r.cost, v: Array.from(r.v), blocked: [...(pb.eval(r.v).limits || [])].filter(([, x]) => x > 0).map(([k]) => k) }; const e = pb.eval(r.v); return { ok: !!e.ok, cost: e.cost, can: !!e.can, tooWeak: e.tooWeak || [], v: Array.from(r.v) }; };
const SOON = { iters: 40, tol: 3e-3 }; // a first guess does not have to be at the very bottom of its valley
function jump(pb, seed, k, from) { // jumpFrom of stanceSearch.js, but SOON [the same numbers there: 0.4 step, cut off at 6]
  const rng = makeRng(Math.imul(seed, 0x9E3779B1) ^ Math.imul(3e6 + k + 1, 0x85EBCA6B)), d = from.map((_, i) => pb.scale[i] * Math.max(-6, Math.min(6, 0.4 * Math.tan(Math.PI * (rng.u() - 0.5)))));
  for (const t of [1, 0.6, 0.35, 0.2]) { const v = from.map((x, i) => x + t * d[i]); if (Number.isFinite(pb.eval(v, { open: true, light: true }).cost)) return sqp(pb, v, SOON); } return { ok: false, cost: Infinity, v: from };
}
const DO = {
  down(move, { stance, v }) { const pb = stanceProblem(move, stance); let r = sqp(pb, v, SOON); if (!r.ok) r = searchTask(pb, { do: 'warm', seed: 1, v }); return judge(pb, r); },
  jump(move, { stance, v, k, seed }) { const pb = stanceProblem(move, stance); return judge(pb, jump(pb, seed, k, v)); },
  start(move, { stance, k, seed }) { const pb = stanceProblem(move, stance); return judge(pb, workOut(pb, seed, k)); },
  guess(move, { S, round, noise, k, opt }) { let C = firstGuess(move, S.A, S.R, S.B, S.G, round); if (round && !noise && JSON.stringify(C) === JSON.stringify(firstGuess(move, S.A, S.R, S.B, S.G, false))) return { ok: false, J: Infinity, rough: Infinity, same: true, C }; if (noise) C = shake(C, 1, C.length - 2, noise, makeRng(k), move.scale); return pathTask(move, { C, opt, best: Infinity }); },
  more: (move, { C, opt }) => pathTask(move, { C, opt, best: Infinity }), // a rough one that is not allowed yet: some rounds more
  full(move, { C, opt: { most, ...opt }, best }) { // to the end in one worker, with the poses in between, and the full check
    const c0 = performance.now(), last = [], q = refinePath(move, C, { ...opt, stop: (it, now) => { last.push(now.J + 100 * now.bad); return it >= most || (it >= 20 && Math.min(...last.slice(-10)) > 1.5 * best + 0.5); } });
    return { C: q.C, J: q.J, ok: q.ok, last: q.last.J + 100 * q.last.bad, iterations: q.iterations, ...(q.last.bad < 0.1 || q.ok ? check(move, q.C) : { wrong: -1 }), ms: performance.now() - c0 };
  },
  looks: (move, { list }) => doLooks(move, list),
  slopes: (move, { list }) => doSlopes(move, list),
  check: (move, { C }) => check(move, C),
  value(move, { C, m }) { const r = refinePath(move, C, { m, iterations: 0 }); return { J: r.J, worst: r.last.worst, bad: r.last.bad }; }, // the path cost of any path, measured as in the search
  plain: (move, { t }) => pathTask(move, t),
};
export const doTask = (move, t) => DO[t.do](move, t);
function check(move, C) { // the final check of pathPlanner.js (timed), with the same fine frames, so a path that passes here also passes there; weak = frames that need more than the strength of a joint (only information, planHall does not judge it either)
  const path = { C, spans: spansOf(move, C.length - 2) }; path.more = fineFrames(move, path, FRAMES); const E = clock(move, frames(path, FRAMES)); let wrong = 0, worst = 0, at = '', weak = 0;
  for (const f of [...E, ...drawnBetween(move, E)]) { let bad = !Number.isFinite(f.cost), lag = f.phase === 1 ? f.P.lag || 0 : 0; if (lag > 1e-4) { bad = true; if (lag > worst) { worst = lag; at = 'limb behind'; } } for (const [k, q] of f.limits) { if (!(q <= tolOf(k))) bad = true; if (q > worst) { worst = q; at = k; } } if (bad) wrong++; if (f.tooWeak?.length) weak++; }
  return { wrong, worst, at, weak, frames: E.length, seconds: E.at(-1).t };
}

// ---- on the page: deals out the tasks ----
const TAU = 2 * Math.PI, cheap = (a, b) => a.cost - b.cost;
export async function fastMove(move, A, run, { seed = 1, rule = RULE, log = null, t0 = performance.now() } = {}) {
  const far = (a, b) => Math.hypot(...a.map((x, i) => { let d = x - b[i]; if (i === 3 || (i >= 9 && i <= 14)) d -= TAU * Math.round(d / TAU); return d / move.scale[i]; }).slice(0, 17)), got = { B: [], R: [], G: [] }, lost = { B: [], R: [], G: [] }, mark = {}, out = { level: 0, mark };
  const note = (k) => { mark[k] ??= Math.round(performance.now() - t0); }, roles = move.how === 'on' ? ['B', 'G'] : move.how === 'off' ? ['B', 'R'] : ['B', 'R', 'G'], have = () => roles.every((r) => got[r].length);
  const go = async (list) => { const r = await run(list); r.forEach((q, i) => { const k = list[i].stance; if (q.ok) got[k].push(q); else lost[k].push(q); }); for (const k of roles) got[k].sort(cheap); if (have()) note('stances'); };
  // the hip bone goes along with the limb: by a part of its way (in the stance frame)
  const F = problemAt(move, 0, 0).situation.frame, d = move.from && move.to ? sub(move.to.p, move.from.p) : [0, 0, 0], along = (v, x) => { const w = v.slice(); w[0] += x * dot(d, F.u); w[1] += x * dot(d, F.v); w[2] += x * dot(d, F.n); return w; };
  const differ = (list, count) => { const o = []; for (const q of list) if (o.length < count && o.every((p) => far(p.v, q.v) > rule.apart && Math.abs(q.cost - p.cost) > rule.copy * p.cost)) o.push(q); return o; };
  const jumps = (stance, count, from, k0) => (from.length ? Array.from({ length: count }, (_, i) => ({ do: 'jump', stance, seed, k: k0 + i, v: from[i % from.length] })) : []), down = (stance, list) => list.map((v) => ({ do: 'down', stance, v }));
  const has = (r) => roles.includes(r);
  await go([...down('B', [A, along(A, 0.25), along(A, 0.5)]), ...jumps('B', rule.jumps.B, [along(A, 0.25), A], 0), ...(has('R') ? [...down('R', [A]), ...jumps('R', rule.jumps.R, [A], 100)] : []), ...(has('G') ? [...down('G', [A, along(A, 0.25)]), ...jumps('G', rule.jumps.G, [along(A, 0.25)], 200)] : [])]);
  const second = async (k) => { const Bs = differ(got.B, 3).map((q) => q.v), Rs = differ(got.R, 1).map((q) => q.v), Gs = differ(got.G, 2).map((q) => q.v);
    await go([...jumps('B', rule.more.B, Bs.slice(0, 2), 10 + k), ...(has('G') ? [...down('G', [...Bs, ...Rs]), ...jumps('G', rule.more.G, Gs, 210 + k)] : []), ...(has('R') ? [...down('R', [...Gs.slice(0, 1), ...Bs.slice(0, 1)]), ...jumps('R', rule.more.R, Rs, 110 + k)] : [])]); };
  await second(0); log?.('stances', Object.fromEntries(roles.map((r) => [r, got[r].slice(0, 5).map((q) => +q.cost.toFixed(3))])), Math.round(performance.now() - t0));
  const widen_ = async () => { out.level = Math.max(out.level, 1); // random starts: another part of the room
    for (const r of roles) if (!got[r].length || r === 'B') await go(Array.from({ length: rule.starts }, (_, k) => ({ do: 'start', stance: r, seed, k }))); await go(roles.flatMap((r) => jumps(r, rule.hops, differ(got[r], 4).map((q) => q.v), 400))); };
  const no = (why, more) => { note('done'); return { ...out, ok: false, why, blocked: roles.filter((r) => !got[r].length).map((r) => [r, lost[r].sort(cheap)[0]?.blocked]), ...more }; };
  if (!have()) { await widen_(); if (!have()) return no('stance'); await second(500); }

  const spare = [], allowed = (q, c) => c && !c.wrong && (q.ok || c.worst <= 0); // the search says so itself (as planHall asks), or not one frame breaks any limit at all, without the tolerance of the check
  const hard = async () => { // no first one came through: all of them at the same time, each in its own worker, longer; the cheapest that is allowed
    const list = spare.sort((p, q) => p.rough - q.rough).slice(0, 10), full = (await run(list.map((r) => ({ do: 'full', C: r.C, opt: rule.opt.hard, best: r.rough })))).map((q, i) => ({ q, r: list[i], i })); log?.('all', full.map(({ q }) => `${q.last.toFixed(2)} ${q.iterations}it ${q.ok ? 'ok' : ''} wrong ${q.wrong} ${q.at || ''} ${Math.round(q.ms)}ms`), Math.round(performance.now() - t0));
    const w = full.filter(({ q }) => allowed(q, q)).sort((x, y) => x.q.J + rule.hold * x.r.b.cost - y.q.J - rule.hold * y.r.b.cost)[0]; return w && { ...w.q, b: w.r.b, S: w.r.S, rank: w.i };
  };
  const attempt = async (salt) => {
    const b0 = got.B[0].cost, near = (list) => list.slice().sort((p, q) => far(p.v, A) - far(q.v, A))[0], Bs = differ([near(got.B.filter((q) => q.cost <= b0 * rule.wide[0] + rule.wide[1])), got.B[0], near(got.B.filter((q) => q.cost <= b0 * (1 + rule.near) + rule.plus)), ...got.B.filter((q) => q.cost <= b0 * (1 + rule.near) + rule.plus)], rule.keepB); // the nearest one may be somewhat dearer
    // letting go: nearest to A, grabbing: nearest to B (the cheapest one often faces another way: then the path has to turn there and back), then the cheapest
    const pick = (r, from) => (has(r) ? differ([got[r].slice().sort((p, q) => far(p.v, from) - far(q.v, from))[0], got[r][0]], rule.keepRG).map((q) => q.v) : [null]);
    const Rs = pick('R', A), of = (b, Gs, k) => ({ b, S: { A, R: Rs[Math.min(k, Rs.length - 1)], G: Gs[Math.min(k, Gs.length - 1)], B: b.v } }), sets = Bs.map((b) => { const Gs = pick('G', b.v); return [of(b, Gs, 0), of(b, Gs, 1)]; });
    // from where: every B by the nearest R and G; the same with elbows and knees the way round that is free (wayRound); by the cheapest R and G; then with noise
    const from = [...sets.map((q) => [q[0], false, 0]), ...sets.map((q) => [q[0], true, 0]), ...sets.slice(0, 1).map((q) => [q[1], false, 0])]; for (let k = 0; from.length < rule.rough; k++) from.push([sets[k % sets.length][0], k % 2 === 1, 1]);
    const list = from.slice(0, Math.max(rule.rough, 0)).map(([s, round, noise], k) => [{ do: 'guess', S: s.S, round, noise, k: 7919 * seed + salt + k, opt: rule.opt.rough }, s.b]);
    let rough = (await run(list.map(([t]) => t))).map((r, i) => ({ ...r, b: list[i][1], S: list[i][0].S })).filter((r) => !r.same); note('rough');
    if (!rough.some((r) => r.ok)) { const m = await run(rough.map((r) => ({ do: 'more', C: r.C, opt: rule.opt.more }))); rough = rough.map((r, i) => ({ ...r, ...m[i] })); out.more = true; } // a hard one: longer
    const value = (r) => r.rough + rule.hold * r.b.cost; rough.sort((p, q) => value(p) - value(q)); log?.('rough', rough.map((r) => `${r.rough.toFixed(2)}(${r.b.cost.toFixed(2)})${r.ok ? '' : '!'}`), Math.round(performance.now() - t0)); // effort of the path + of staying `hold` seconds in the stance after it
    const top = []; for (const q of rough) if (top.length < rule.rough && top.every((p) => Math.abs(p.rough - q.rough) > rule.same * p.rough)) top.push(q); // (the same path found twice: once is enough)
    // one path at a time, its poses divided over all workers (the same answer as in one worker); in the order of the rough ones, the first that is allowed
    const split = async (what, list) => { const n = Math.max(1, Math.min(run.workers || 1, list.length)), parts = Array.from({ length: n }, (_, i) => list.filter((_q, k) => k % n === i)), r = await run(parts.map((l) => ({ do: what, list: l }))); return list.map((_, k) => r[k % n][Math.floor(k / n)]); };
    let good = null; const tries = !top.length ? [] : !top[0].ok ? [[0, rule.opt.full]] : [[0, rule.opt.full], [0, rule.opt.again], ...(top[1]?.ok ? [[1, rule.opt.again]] : [])]; for (const [i, set] of tries) {
      if (good) break;
      const best = top[i].rough, last = [], { most, ...o } = set, t = performance.now(), q = await makeTeam({ looks: (l) => split('looks', l), slopes: (l) => split('slopes', l) })(move, top[i].C, { ...o, stop: (it, now) => { last.push(now.J + 100 * now.bad); return it >= most || (it >= 15 && Math.min(...last.slice(-10)) > 1.5 * best + 0.5); } }); // (ten rounds in a row far above the best rough one: this goes nowhere)
      out.rounds = (out.rounds || 0) + q.iterations; const c = q.ok || q.last.bad < 0.1 ? (await run([{ do: 'check', C: q.C }]))[0] : null; log?.('full', i, q.ok, +(q.last.J + 100 * q.last.bad).toFixed(3), q.last.top, q.iterations, 'wrong', c?.wrong, c?.at, Math.round(performance.now() - t), Object.fromEntries(Object.entries(q.T).map(([k, x]) => [k, Math.round(x)])), Math.round(performance.now() - t0));
      if (allowed(q, c)) good = { ...c, C: q.C, J: q.J, b: top[i].b, S: top[i].S, rank: i }; }
    spare.push(...top.slice(0, 5)); // (also the one that failed: the longer search has other settings)
    return { good, rough };
  };
  const yes = (r) => { note('done'); const { b, S, C, J, wrong, worst, at, weak, seconds } = r; return { ...out, ok: true, C, spans: spansOf(move, C.length - 2), J, S, wrong, worst, at, weak, seconds, rank: r.rank, costB: b.cost, canB: b.can, bestB: got.B[0].cost }; };
  let a = await attempt(0); if (a.good) return yes(a.good);
  if (!out.level) { await widen_(); await second(500); a = await attempt(50); if (a.good) return yes(a.good); }
  out.level = 2; note('hard'); { const good = await hard(); if (good) return yes(good); } out.level = 3; note('level3'); let tried = 0; const seen = new Set();
  for (const r of a.rough) { const id = JSON.stringify(r.S.B); if (seen.has(id) || tried >= 2) continue; seen.add(id); tried++;
    const q = await searchPath(move, r.S, { seed, rule: { ...FULL, rounds: 0 }, run: (list) => run(list.map((t) => ({ do: 'plain', t }))) }); log?.('level 3', q.ok, q.J, Math.round(performance.now() - t0)); if (!q.C) continue;
    const [c] = await run([{ do: 'check', C: q.C }]); if (q.ok && !c.wrong) return yes({ ...r, ...c, C: q.C, J: q.J }); }
  return no('path');
}
