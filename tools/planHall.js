// Computes the fixed moves of hall problems beforehand: for every move the rest stance before it, letting go (R), just grabbed (G), and the path between them (movePath.js).
//
//   node --no-deprecation tools/planHall.js vert-1                          everything, both variants; what is on disk already is not computed again
//   node --no-deprecation tools/planHall.js vert-1 over20-1 --passive=measured --workers=3 --src=src --hall=plan/hall.json --out=plan --game=src/hall/moves
//
// Input: plan/hall.json (tools/hallData.js, made in the browser). Output: plan/<cost version>/<problem>/<variant>/*.json = every finished part (set.json = all together), and <game>/<problem>.<variant>.json
// = what plannedClimber.js loads; written again after every part, so an interrupted run leaves a usable set and the same command goes on where it stopped.
// A part is only used again when its key is the same: cost version, variant, body, wall, holds, role (situationKey) and for a path the four stances. A new cost → everything new.
//
// The end of move k is exactly the start of move k + 1: both are the same rest stance. No stance or no path = saved as such (ok: false), nothing takes its place.
//   --only=0,5   only these moves (counted from 0). A move may also let go of a hold (beta: [limb, null]) or grab one from free.
// Search effort: never less than 48 starts and two seeds per stance; seeds that do not agree → more seeds (LEAST … MOST).
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STANCE = { least: 2, most: 8, none: 4, agree: 0.01, starts: 48 }; // two searches within 1 % of the best = found; none = searches before "there is no stance" [assumption]
const PATH = { least: 2, most: 5, none: 4, agree: 0.02 }; // paths: within 2 % [assumption]
const RULES = 4; // raise it when the search of a path changes: seeds that failed are tried again
const FRAMES = 60; // frames per span in the final check and in the game
const tolOf = (k) => (/ hold \d+$/.test(k) ? 1e-9 : / wall$|^mat| mat$/.test(k) ? 1e-3 : 0.01); // what a frame may break a limit by: body in a hold 0 (the cost allows 1.5 cm already), in the wall or crash pad 1 mm, joints and body against body 1° or 1 cm [assumption]
const LIMBS = ['lh', 'rh', 'lf', 'rf'];

// ---- code: three.js replaced by the small vector class of searchBench.js ----
async function loadCode(src) {
  const bench = fs.readFileSync(path.join(ROOT, 'tools/searchBench.js'), 'utf8'), VECTOR = bench.slice(bench.indexOf('class Vector3 {'), bench.indexOf('const THREE_STUB'));
  const STUB = `data:text/javascript,${encodeURIComponent(`export ${VECTOR} export class Quaternion { setFromRotationMatrix() { return this; } } export class Matrix4 { makeBasis() { return this; } } export class Box3 {} export class Euler {} export class Vector2 {} export const MathUtils = { degToRad: (d) => d * Math.PI / 180 };`)}`;
  registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.endsWith('/three.js') ? { url: STUB, shortCircuit: true } : next(spec, ctx)) });
  const get = (f) => import(pathToFileURL(path.join(ROOT, src, f)).href);
  const [SC, SS, MP, PS, ST, SW, TH] = [await get('stanceCost.js'), await get('stanceSearch.js'), await get('movePath.js'), await get('pathSearch.js'), await get('situation.js'), await get('stanceWall.js'), await get('thickness.js')];
  return { SC, SS, MP, PS, ST, SW, TH };
}
function loadHall(file, { SW, TH }) {
  const H = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  H.body.shape = TH.SHAPE[H.body.key] || null; H.shape = SW.openWall(H.wall); return H; // (the measured shape of the body: always that of the code)
}
const withWall = (S, H) => ({ ...S, wall: H.shape });

// ---- one task (worker) ----
if (!isMainThread) {
  const C = await loadCode(workerData.src), H = loadHall(workerData.hall, C), seen = new Map();
  const open = (job) => { // the problem or move of a job; kept as long as its tasks come
    let c = seen.get(job.id); if (c) return c; if (seen.size > 20) seen.clear();
    const { S, before, after, role, limb, passive } = job;
    c = before ? C.MP.makeMove({ limb, before: withWall(before, H), after: withWall(after, H) }, { passive }) : C.SC.makeProblem(withWall(S, H), role, { passive });
    seen.set(job.id, c); return c;
  };
  const say = (pb, v) => { const e = pb.eval(v); return { ok: !!e.ok, cost: e.cost, can: !!e.can, tooWeak: e.tooWeak || [] }; };
  const DO = {
    search(pb, { seed, starts }) { const r = C.SS.search(pb, { seed, starts }); return { v: Array.from(r.v), blocked: r.blocked, evals: r.evals, ...say(pb, r.v), ok: r.ok }; },
    polish(pb, { v }) { const r = C.SS.sqp(pb, v), w = Array.from(r.v || v); return { v: w, ...say(pb, w) }; }, // downhill from a given stance
    path: (move, { t }) => C.PS.doTask(move, t),
    check(move, { path: p }) { // every frame of the finished path, and what the game draws between them, judged by the ordinary cost, and its time
      const E = C.MP.clock(move, C.MP.frames(p, FRAMES)); let wrong = 0, worst = 0, at = '';
      for (const f of [...E, ...(C.MP.drawnBetween?.(move, E) || [])]) { let bad = !Number.isFinite(f.cost), lag = f.phase === 1 ? f.P.lag || 0 : 0; if (lag > 1e-4) { bad = true; if (lag > worst) { worst = lag; at = 'limb behind'; } } for (const [k, q] of f.limits) { if (!(q <= tolOf(k))) bad = true; if (q > worst) { worst = q; at = k; } } if (bad) wrong++; }
      return { wrong, worst, at, time: E.map((f) => f.t), seconds: E.at(-1).t };
    },
  };
  parentPort.on('message', ({ job, what, arg }) => { let out; const t0 = performance.now(); try { out = { result: DO[what](open(job), arg) }; } catch (e) { out = { error: String(e?.stack || e) }; } parentPort.postMessage({ ...out, ms: performance.now() - t0 }); });
} else await main();

async function main() {
  const opt = { passive: 'measured,penalty', workers: 3, src: 'src', hall: 'plan/hall.json', out: 'plan', game: 'src/hall/moves', more: '', only: '' }, ids = [];
  for (const a of process.argv.slice(2)) { const m = /^--(\w+)=(.*)$/.exec(a); if (m) opt[m[1]] = m[2]; else ids.push(a); }
  const more = Object.fromEntries(opt.more.split(',').filter(Boolean).map((x) => x.split(':'))); // --more=path5:8 → at least 8 seeds for that one
  const log = (...a) => console.log(new Date().toLocaleTimeString('en-GB'), ...a);
  const C = await loadCode(opt.src), H = loadHall(opt.hall, C), VERSION = C.SC.COST_VERSION;
  if (!ids.length) { console.log('which problem? ' + H.problems.map((p) => p.id).join(' ')); return; }
  log('start', ids.join(' '), opt, 'cost', VERSION);

  // -- workers: one list of tasks, first come first served; the answers do not depend on who does what
  const queue = [], idle = []; let ms = 0;
  const give = () => { while (queue.length && idle.length) { const w = idle.pop(), q = queue.shift(); w.q = q; w.postMessage(q.msg); } };
  for (let i = 0; i < +opt.workers; i++) {
    const w = new Worker(new URL(import.meta.url), { workerData: { src: opt.src, hall: opt.hall } }); idle.push(w);
    w.on('message', (r) => { const { q } = w; ms += r.ms; w.q = null; idle.push(w); if (r.error) q.no(new Error(r.error)); else q.yes(r.result); give(); });
    w.on('error', (e) => { log('WORKER STOPPED', e.stack); process.exit(1); });
  }
  const ask = (job, what, arg) => new Promise((yes, no) => { queue.push({ msg: { job, what, arg }, yes, no }); give(); });
  const write = (file, x) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(x)); fs.renameSync(file + '.tmp', file); };
  const read = (file, key) => { try { const x = JSON.parse(fs.readFileSync(file, 'utf8')); return x.key === key ? x : null; } catch { return null; } };
  // several searches with different seeds until they agree; every seed is saved on its own
  async function seeds(name, dir, key, rule, value, one, again = null) { // again: judges a saved answer once more, by the rules of now
    const done = [], enough = () => { const ok = done.filter((r) => r.ok), b = Math.min(...ok.map(value)); return !ok.length ? done.length >= rule.none : ok.filter((r) => value(r) <= b * (1 + rule.agree)).length >= 2 || done.length >= rule.most; };
    const run = async (seed) => { const f = path.join(dir, 'seeds', `${name}-${seed}.json`), old = read(f, key); if (old && (!again || (!old.C && old.rules === RULES))) return old; if (old?.C) { const c = await again(old, seed); if (c === old) return old; if (c) { write(f, c); return c; } } const r = { key, seed, ...await one(seed) }; write(f, r); return r; };
    done.push(...await Promise.all(Array.from({ length: Math.max(rule.least, +more[name] || 0) }, (_, i) => run(i + 1)))); while (!enough()) done.push(await run(done.length + 1));
    const ok = done.filter((r) => r.ok).sort((a, b) => value(a) - value(b)), agree = ok.filter((r) => value(r) <= value(ok[0]) * (1 + rule.agree)).length >= 2;
    return { best: ok[0] || done[0], agree, all: done.map((r) => (r.ok ? +value(r).toFixed(4) : null)) };
  }

  for (const passive of opt.passive.split(',')) for (const id of ids) {
    const p = H.problems.find((q) => q.id === id); if (!p) throw new Error(`no problem ${id}`);
    const dir = path.join(ROOT, opt.out, VERSION, id, passive), at = { frame: p.frame, floor: H.floor }, keyOf = (S, role) => C.ST.situationKey(S, { role, passive, wall: H.wallId }), pick = ({ ok, v, cost, can, tooWeak, blocked }) => ({ ok, v, cost, can, tooWeak, blocked });
    // -- the chain of holds
    const on = [p.start]; for (const [n, h] of p.beta) on.push({ ...on.at(-1), [n]: h });
    // before / after = the situations of the path; R / G = those of letting go and just grabbed. A foot that lets go for good: no G (the leg hangs free as in the rest stance after it); a free foot that goes to a hold: no R
    const movesOf = (n, hold, k) => {
      if (hold == null) { const before = C.ST.makeSituation(H.body, H.grips, on[k], at), after = C.ST.makeSituation(H.body, H.grips, on[k + 1], at), hands = ['lh', 'rh'].map((h) => before.limbs[h].p); return { before, after, R: { ...before, next: { n, at: before.limbs[n].p }, look: hands[0].map((x, i) => (x + hands[1][i]) / 2) }, G: null }; }
      const { before, after, R, G } = C.ST.moveSituations(H.body, H.grips, on[k], { n, hold }, at); return { before, after, R: on[k][n] == null ? null : R, G };
    };
    const rests = on.map((o, k) => ({ k, on: o, S: C.ST.makeSituation(H.body, H.grips, o, at) })), moves = p.beta.map(([limb, hold], k) => ({ k, limb, from: on[k][limb], to: hold, ...movesOf(limb, hold, k) })).filter((m) => !opt.only || opt.only.split(',').includes(String(m.k)));
    const need = new Set(moves.flatMap((m) => [m.k, m.k + 1]));
    for (const r of rests) r.key = keyOf(r.S, 'rest');
    // the set for the game: only what it needs to draw and to refuse. The whole story (cost, seeds, R and G, checks) stays in <out>.
    const save = () => {
      const part = (o, keep) => Object.fromEntries(keep.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]])), none = { ok: null };
      write(path.join(dir, 'set.json'), { made: new Date().toISOString(), rests: rests.map(({ key, on: o, answer, agree, all }) => ({ key, on: o, agree, seeds: all, ...(answer || none) })),
        moves: moves.map(({ limb, from, to, keyR, keyG, R, G, out }) => ({ limb, from, to, keyR, keyG, R: { ...R?.answer, agree: R?.agree, seeds: R?.all }, G: { ...G?.answer, agree: G?.agree, seeds: G?.all }, ...(out || none) })) });
      write(path.join(ROOT, opt.game, `${id}.${passive}.json`), { problem: id, passive, version: VERSION, frames: FRAMES,
        rests: rests.map((r) => ({ key: r.key, on: r.on, ...(r.answer ? part(r.answer, ['ok', 'v']) : none) })),
        moves: moves.map((m) => ({ limb: m.limb, from: m.from, to: m.to, keyR: m.keyR, keyG: m.keyG, ...(m.out ? part(m.out, m.out.ok ? ['ok', 'C', 'spans', 'time'] : ['ok', 'why', 'blocked']) : none) })) });
    };
    const stance = async (name, S, role, key) => {
      const job = { id: `${passive} ${id} ${name}`, S, role, passive }, r = await seeds(name, dir, key, STANCE, (q) => q.cost, (seed) => ask(job, 'search', { seed, starts: STANCE.starts }));
      log(passive, id, name, r.best.ok ? r.best.cost.toFixed(3) : 'NO STANCE ' + JSON.stringify(r.best.blocked), r.best.ok && !r.best.can ? 'too weak: ' + r.best.tooWeak : '', 'seeds', JSON.stringify(r.all), r.agree ? '' : 'DO NOT AGREE'); return { answer: pick(r.best), agree: r.agree, all: r.all, job };
    };
    const todo = rests.filter((r) => need.has(r.k)).map((r) => async () => { Object.assign(r, await stance(`rest${r.k}`, r.S, 'rest', r.key)); save(); });
    for (const m of moves) for (const role of ['R', 'G']) if (m[role]) todo.push(async () => { const S = m[role], key = keyOf(S, role); m['key' + role] = key; m[role] = { S, ...await stance(`${role}${m.k}`, S, role, key) }; save(); });
    await Promise.all(todo.map((f) => f()));
    // -- R before a move and G after it stand on the same holds as the rest stance: a rest stance may never be dearer than what lies downhill from those (found: use it)
    for (const r of rests) { if (!need.has(r.k)) continue;
      const from = [moves.find((m) => m.k === r.k)?.R?.answer, moves.find((m) => m.k === r.k - 1)?.G?.answer].filter((a) => a?.ok), f = path.join(dir, `rest${r.k}.json`), key = r.key + JSON.stringify(from.map((a) => a.v)); let q = read(f, key);
      if (!q) { const list = await Promise.all(from.map((a) => ask(r.job, 'polish', { v: a.v }))); q = { key, best: list.filter((a) => a.ok).sort((a, b) => a.cost - b.cost)[0] || null }; write(f, q); }
      if (q.best && (!r.answer.ok || q.best.cost < r.answer.cost * (1 - 1e-6))) { log(passive, id, `rest${r.k}`, 'cheaper from a neighbour:', r.answer.ok ? r.answer.cost.toFixed(4) : 'none', '→', q.best.cost.toFixed(4)); r.answer = pick(q.best); }
    }
    save(); log(passive, id, 'stances ready', rests.filter((r) => r.answer?.ok).length, 'of', need.size, 'rest;', moves.filter((m) => (!m.R || m.R.answer.ok) && (!m.G || m.G.answer.ok)).length, 'of', moves.length, 'moves with R and G');
    // -- paths
    const one = async (m) => {
      const A = rests[m.k], B = rests[m.k + 1], aR = m.R ? m.R.answer : A.answer, aG = m.G ? m.G.answer : B.answer;
      const none = [['A', A.answer], ['R', aR], ['G', aG], ['B', B.answer]].filter(([, a]) => !a.ok); if (none.length) { m.out = { ok: false, why: 'stance', blocked: none.map(([k, a]) => [k, a.blocked]) }; return; }
      const S = { A: A.answer.v, R: aR.v, G: aG.v, B: B.answer.v }, job = { id: `${passive} ${id} path${m.k}`, limb: m.limb, before: m.before, after: m.after, passive }, key = [m.keyR, m.keyG, C.ST.hash(JSON.stringify(S))].join('|'), move = C.MP.makeMove({ limb: m.limb, before: withWall(m.before, H), after: withWall(m.after, H) }, { passive });
      const r = await seeds(`path${m.k}`, dir, key, PATH, (q) => q.J, async (seed) => {
        const t0 = performance.now(), q = await C.PS.searchPath(move, S, { seed, run: (list) => Promise.all(list.map((t) => ask(job, 'path', { t }))) }); if (!q.C) return { ok: false, why: 'path', rules: RULES };
        const p = { C: q.C, spans: q.spans }, c = await ask(job, 'check', { path: p }), ok = q.ok && !c.wrong;
        log(passive, id, `path${m.k} ${m.limb} seed ${seed}`, 'J', q.J?.toFixed(4), 'wrong', c.wrong, 'worst', c.worst.toFixed(5), c.at, `${c.seconds.toFixed(2)} s long`, 'searched', ((performance.now() - t0) / 1000).toFixed(0), 's work', (q.cost.ms / 1000).toFixed(0), 's poses', q.cost.evals, 'slopes', q.cost.slopes, 'spans', q.spans.length); return { cost: q.cost, ok, rules: RULES, ...(ok ? {} : { why: 'path' }), ...p, J: q.J, ...c };
      }, async (old, seed) => { // a saved path that a frame between its poses does not allow: only its last step again, from where it was
        if (!old.ok && old.rules === RULES) return old; const c = await ask(job, 'check', { path: { C: old.C, spans: old.spans } }); if (old.ok && !c.wrong) return old;
        const q = await ask(job, 'path', { t: { C: old.C, opt: C.PS.RULE.opt.finish, best: Infinity } }), d = await ask(job, 'check', { path: { C: q.C, spans: old.spans } });
        log(passive, id, `path${m.k} ${m.limb} seed ${seed} again:`, c.wrong, 'wrong', c.at, (1000 * c.worst).toFixed(2), 'mm → J', old.J?.toFixed(4), '→', q.J?.toFixed(4), 'wrong', d.wrong, 'worst', d.at, (1000 * d.worst).toFixed(2), 'mm', q.ok ? '' : 'FAILED');
        if (!q.ok || d.wrong) return null; const { why, ...rest } = old; return { ...rest, ok: true, C: q.C, J: q.J, ...d, rules: RULES }; // (null: search from the start)
      });
      if (r.best.ok) Object.assign(r.best, await ask(job, 'check', { path: { C: r.best.C, spans: r.best.spans } })); // (always again: a change of the clock does not need a new search)
      const { ok, why, C: cp, spans, J, time, wrong, worst, at: where, seconds } = r.best; m.out = { ok, why, key, C: cp, spans, J, time, wrong, worst, where, seconds, agree: r.agree, seeds: r.all };
      log(passive, id, `path${m.k}`, ok ? `ready ${J.toFixed(4)}` : 'NO PATH', JSON.stringify(r.all), r.agree ? '' : 'DO NOT AGREE'); save();
    };
    const left = moves.slice(), lane = async () => { while (left.length) await one(left.shift()); }; await Promise.all([lane(), lane()]); // two at a time: a worker never waits for the last task of a round
    save(); log(passive, id, 'READY', moves.filter((m) => m.out.ok).length, 'of', moves.length, 'paths; work', (ms / 60000).toFixed(1), 'min');
  }
  log('ALL DONE'); process.exit(0);
}
