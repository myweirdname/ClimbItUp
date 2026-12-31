// Step 1, building step 2: what the stance service (stanceService.js) can compute. Loaded by the page AND by every worker, so no game code in here.
//
// A KIND of job:
//   version                part of the key: answers of another version are never used
//   open(job, shape)       → ctx: what the tasks and the plan need (the problem). shape = the wall
//   plan(job, ctx, run, note) → Promise of the answer (plain data). Runs on the page, so it only deals out work: run(list of tasks) → Promise of the results in the same order
//   task(ctx, t)           one task, in a worker; plain data in and out. Its answer may ONLY depend on the job and on t: then the answer is the same for any number of workers
//                          note(data) = what else was found on the way (plain data): kept for later study, the game never reads it
//   yes(result) (optional) this result of a task already proves that it is possible (the answer itself still comes from the whole search)
//
// 'stance': job = { kind, situation, role, passive } → { ok, v, cost, can, tooWeak, possible, blocked, near: [{ v, cost, can }], seeds, agree, evals }
//   ok = there is an allowed stance in balance · can = within the strength of every joint too (stanceCost.js) · possible = some stance that was found can ·
//   near = the different stances within 10 %, cheapest (= v) first: whoever knows the previous stance chooses the smallest movement among them
// 'first': job as 'stance' → { ok, v, cost, can, blocked, tooWeak, evals }: a stance to START a problem from. The same search with fewer islands (FIRST), nothing to compare it with
// 'fast': job = { kind, limb, before, after, A, passive } → { ok, why, blocked, C, spans, more, S: { A, R, G, B }, frames, time, … }: a whole move from the stance A she is in (fastMove.js). job.seed: other random starts (tests; the game leaves it out = 1).
//   lead: its plan computes much itself, so it runs in a worker of its own (planWorker.js)
// 'path': job = { kind, limb, before, after, A, R, G, B, passive } → what pathPlanner.js gives. before / after = situations R and G of moveSituations (situation.js)
import * as Same from './sameMath.js';
import { makeProblem, COST_VERSION } from './stanceCost.js';
import * as Search from './stanceSearch.js';
import { makeMove, aimed } from './movePath.js';
import * as Paths from './pathPlanner.js';
import { fastMove, doTask as fastTask } from './fastMove.js';
import { guessStances, NET_MARK } from './poseNet.js';

// The search is only known through its task list: searchPlan(problem, { seed }) is a generator that yields lists of tasks and returns the result of search();
// searchTask(problem, t) does one of them. A version of stanceSearch.js without a task list also works: then one whole search is one task.
const PARTS = !!Search.searchPlan;
const SEARCH = PARTS ? Search.SEARCH_VERSION : 'whole-1';

// How often to search. One search often misses the cheapest stance, so: go on until two searches agree on the cost
const AGREE = 0.01; // within 1 % = the same [assumption]
const SEEDS = { least: 3, none: 4, most: 6 }; // least: two searches agreed on a stance that was 12 % too expensive (measured); 3 = at least 12 islands. none = searches before "there is no stance" (one hard case was missed in 6 of 8) [assumption]
const WIDE = 0.25; // different stances within 25 % go in the note: another cost may prefer one of them [assumption]
const NEAR = 0.1, APART = 2; // nearly equal: within 10 % · another stance: more than 2 typical steps away (as stanceSearch.js) [assumption]

const judge = (pb, v) => { const e = pb.eval(v); return { ok: !!e.ok, cost: e.cost, can: !!e.can, tooWeak: e.tooWeak || [] }; };

async function searchOnce(pb, seed, run) {
  if (!PARTS) return (await run([{ do: 'whole', seed }]))[0];
  const g = Search.searchPlan(pb, { seed });
  for (let q = g.next(); ; q = g.next(await run(q.value.map((part) => ({ do: 'part', part }))))) if (q.done) return summary(pb, q.value);
}
const summary = (pb, r) => ({ ok: r.ok, cost: r.cost, v: Array.from(r.v), blocked: r.blocked, evals: r.evals, trust: r.trust ?? null, runs: r.runs.map(({ ok, cost, v, root }) => ({ ok: !!ok, cost, v: Array.from(v), root })), all: !r.ok ? [] : different(pb, [r, ...(r.second ? [r.second] : []), ...r.runs.filter((q) => q.ok)]) });
function different(pb, list, within = NEAR) { // cheapest first, each really different from the ones before it
  const s = list.slice().sort((a, b) => a.cost - b.cost), out = [];
  for (const q of s) { if (q.cost > s[0].cost * (1 + within)) break; if (out.every((p) => Same.size(p.v.map((x, i) => (x - q.v[i]) / pb.scale[i])) > APART)) out.push({ v: Array.from(q.v), cost: q.cost }); }
  return out;
}

const stance = {
  version: `${COST_VERSION}+${SEARCH}`,
  open: (job, shape) => makeProblem({ ...job.situation, wall: shape }, job.role, { passive: job.passive }),
  task(pb, t) {
    if (t.do === 'judge') return judge(pb, t.v);
    if (t.do === 'whole') { const r = Search.search(pb, { seed: t.seed }); return { ...summary(pb, r), can: r.ok && judge(pb, r.v).can }; }
    const r = Search.searchTask(pb, t.part); return { ...r, can: !!r.ok && judge(pb, r.v).can };
  },
  yes: (r) => !!r.can,
  async plan(job, pb, run0, note = () => {}) {
    let possible = false; const run = async (list) => { const out = await run0(list); for (const r of out) possible ||= !!r.can; return out; };
    const best = () => Math.min(...done.map((r) => (r.ok ? r.cost : Infinity)));
    const enough = () => { const b = best(); return done.length >= SEEDS.most || (b === Infinity ? done.length >= SEEDS.none : done.filter((r) => r.ok && r.cost <= b * (1 + AGREE)).length >= 2); };
    const done = await Promise.all(Array.from({ length: SEEDS.least }, (_, k) => searchOnce(pb, k + 1, run)));
    while (!enough()) done.push(await searchOnce(pb, done.length + 1, run));
    const evals = done.reduce((s, r) => s + r.evals, 0), base = { seeds: done.length, evals };
    note({ seeds: done.map(({ all, ...r }) => r), wide: different(pb, done.flatMap((r) => r.runs.filter((q) => q.ok)), WIDE) });
    if (best() === Infinity) { // nothing allowed: the stance that came closest, and which limits it breaks
      const r = done.reduce((a, b) => (b.cost < a.cost ? b : a)); return { ok: false, v: r.v, cost: r.cost, can: false, tooWeak: [], possible: false, blocked: r.blocked, near: [], agree: false, ...base };
    }
    const near = different(pb, done.flatMap((r) => r.all)), seen = await run(near.map((q) => ({ do: 'judge', v: q.v })));
    return { ok: true, v: near[0].v, cost: near[0].cost, can: seen[0].can, tooWeak: seen[0].tooWeak, possible, blocked: [], near: near.map((q, i) => ({ ...q, can: seen[i].can })),
      agree: done.filter((r) => r.ok && r.cost <= best() * (1 + AGREE)).length >= 2, ...base };
  },
};

// How often to search for a path. One search depends on its random numbers, so: until two searches agree, the cheapest counts (the same rule as tools/planHall.js)
const PATHS = { least: 2, none: 4, most: 5, agree: 0.02 }; // none = searches before "there is no path" · agree = within 2 % [assumption]
async function pathPlan(job, move, run, note = () => {}) {
  const seed = (k) => Paths.plan(move, job, run, { seed: k + 1 }), done = await Promise.all(Array.from({ length: PATHS.least }, (_, k) => seed(k)));
  const good = () => done.filter((r) => r.ok), best = () => good().reduce((a, r) => (a && a.J <= r.J ? a : r), null), close = () => good().filter((r) => r.J <= best().J * (1 + PATHS.agree)).length >= 2;
  while (best() ? !close() && done.length < PATHS.most : done.length < PATHS.none) done.push(await seed(done.length));
  note({ seeds: done }); // (where R and G ended = the places in C where the phase changes, spansOf() in movePath.js)
  return { ...(best() || done[0]), seeds: done.map((r) => (r.ok ? r.J : null)), agree: !!best() && close() };
}

const path = {
  version: `${COST_VERSION}+${Paths.VERSION}+seeds-1`,
  open: ({ limb, before, after, passive }, shape) => makeMove({ limb, before: { ...before, wall: shape }, after: { ...after, wall: shape } }, { passive }),
  task: (move, t) => Paths.task(move, t),
  plan: pathPlan,
};

// ---- free climbing: a start for a problem, and a move from where she is ----
const FIRST = { sure: 1, starts: 48, most: 96, valleys: false }; // 2 islands; nothing allowed found: 4 [assumption, see the measurement of the 18 problems]
const first = {
  version: `${COST_VERSION}+${SEARCH}+first-1`,
  open: stance.open, task: stance.task,
  async plan(job, pb, run) {
    const g = Search.searchPlan(pb, FIRST); let q = g.next(); while (!q.done) q = g.next(await run(q.value.map((part) => ({ do: 'part', part }))));
    const r = q.value, base = { evals: r.evals, islands: r.trust?.starts / 24 }; if (!r.ok) return { ok: false, v: Array.from(r.v), cost: r.cost, can: false, blocked: r.blocked, tooWeak: [], ...base };
    const list = different(pb, r.runs.filter((x) => x.ok), 1).slice(0, 12), seen = await run(list.map((x) => ({ do: 'judge', v: x.v }))), k = Math.max(0, seen.findIndex((x) => x.can)); // the cheapest within the strength of every joint
    return { ok: seen[k].ok && seen[k].can, v: list[k].v, cost: list[k].cost, can: seen[k].can, blocked: [], tooWeak: seen[k].tooWeak, ...base };
  },
};
async function fastOnce(job, move, run, note, hints) {
  const r = await fastMove(move, Array.from(job.A), run, { seed: job.seed ?? 1, log: (stage) => note({ stage }), hints }), { level, mark } = r; if (!r.ok) return { ok: false, why: r.why, blocked: [...new Set((r.blocked || []).flatMap(([, list]) => list || []))], level, mark };
  const { C, spans, S, J, canB, costB, bestB, weak, seconds, aim } = r, looks = aim ? Object.assign((l) => run(l.map((q) => ({ ...q, aim }))), { workers: run.workers }) : run, t = await Paths.finish(aim ? aimed(move, aim) : move, { C, spans }, looks, { seen: r.seen, jump: true });
  return { ok: !t.wrong, why: t.wrong ? 'path' : null, C, spans, more: t.more, S, J, frames: Paths.FRAMES, time: t.time, wrong: t.wrong, worst: t.worst, jump: t.jump, jumpAt: t.jumpAt, level, mark, canB, costB, bestB, weak, seconds, ...(aim ? { aim } : {}) };
}
const ONCE = new Set(['down', 'jump', 'start', 'warm', 'hop', 'sided', 'crosses', 'guess', 'more', 'full']); // (the large tasks; the answer of a task only depends on the task)
function remember(run) { // the same run, but a task that was asked before is not computed again
  const known = new Map(), key = (t) => (ONCE.has(t.do) ? JSON.stringify(t.do === 'guess' && !t.noise ? { ...t, k: 0 } : t) : null); // (k of a first guess only seeds its noise)
  return Object.assign(async (list) => {
    const keys = list.map(key), old = keys.map((k) => known.has(k)), fresh = list.filter((_, i) => !old[i]), out = fresh.length ? await run(fresh) : []; let n = 0;
    return keys.map((k, i) => { if (old[i]) return structuredClone(known.get(k)); const r = out[n++]; if (k) known.set(k, structuredClone(r)); return r; });
  }, { workers: run.workers });
}
const fast = {
  version: `${COST_VERSION}+fast-16${NET_MARK}`, lead: true,
  open: path.open,
  task: (move, t) => (t.do === 'finish' ? Paths.task(t.aim ? aimed(move, t.aim) : move, t) : fastTask(move, t)),
  async plan(job, move, run, note = () => {}) { // (a guess of the net never costs a move: what fails with the guesses is worked out again without them, and that answer counts)
    const twice = remember(run), hints = guessStances(move, job.A); if (!hints.length) return fastOnce(job, move, twice, note, []); // (twice: the second try of fastMove.js asks many of the same stances again)
    const a = await fastOnce(job, move, twice, note, hints); return a.ok || a.why === 'length' ? a : fastOnce(job, move, twice, note, []);
  },
};

export const KINDS = { stance, path, first, fast };
