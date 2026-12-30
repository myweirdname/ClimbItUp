// Step 1, building step 2: tests of the stance service (src/stanceService.js).
//
//   Node:     node tools/stanceServiceTest.js                          the service itself, with toy jobs (seconds)
//             node tools/stanceServiceTest.js real <situations.json> [3,7] [rest,R] [0,1,2]    real searches with that many workers (minutes; the file is one of the saved inputs, not in the repository).
//               Can be split: every line has a check number of the whole answer, equal numbers = exactly the same answer
//             node tools/stanceServiceTest.js path <situations.json> 3 x [1,2]              the stances A, R, G, B of the next move and the path through them
//   Browser:  T = await import('/tools/stanceServiceTest.js'); await T.run()      the same with toy jobs, plus the browser storage
//             await T.real({ workers: [0, 1, 2] })                     a real stance in the hall; also how long the longest pause of the page is
//             await T.frames()                                         pictures per second while two workers compute, and without (the browser pane has to be visible)
// This file is also the module with the toy jobs in the workers, and in Node the worker itself (no browser workers there).
const NODE = typeof process !== 'undefined' && !!process.versions?.node;
const isPage = typeof document !== 'undefined';

// ---------- toy jobs ----------
const spin = (ms) => { const end = performance.now() + ms; let x = 0; while (performance.now() < end) x++; return x; };
const mix = (a, b) => (Math.imul(a ^ (b + 0x9E3779B9), 0x01000193) >>> 0) / 7;
export const log = []; // (in the page only: the order in which the toy plans finish)
const toy = {
  version: 'v1',
  key(job) { return `toy|${this.version}|${job.name}`; },
  open: (job, shape) => ({ job, shape }),
  task({ job, shape }, t) {
    if (job.fail && t.i === 1) throw new Error('toy failure');
    if (job.forever) for (;;) spin(1000);
    if (job.beats) { const end = performance.now() + job.ms; while (performance.now() < end) shape.dist({ x: 0, y: 0, z: 1 }); } // (long, but asks the wall all the time, as a search does)
    else spin(job.ms ?? 3);
    return { x: mix(t.seed, t.i), good: t.i === job.good };
  },
  yes: (r) => r.good,
  async plan(job, ctx, run, note) {
    let seed = job.name.length * 31 + job.name.charCodeAt(0); const all = [];
    for (let round = 0; round < 3; round++) { const r = await run(Array.from({ length: job.n ?? 5 }, (_, i) => ({ seed, i }))); all.push(...r.map((q) => q.x)); seed = Math.floor(r.reduce((s, q, i) => s + q.x * (i + 1), 0)) >>> 0; }
    note({ rounds: 3 }); log.push(job.name); return { ok: true, possible: job.good !== undefined, all };
  },
};
export const KINDS = { toy };

// ---------- Node: three.js (no import map, no imports from the web) and workers ----------
if (NODE) {
  const { registerHooks } = await import('node:module'), fs = await import('node:fs');
  const own = fs.readFileSync(new URL('./situationTest.js', import.meta.url), 'utf8'), stub = new Function(`${own.slice(own.indexOf('function stubThree'), own.indexOf('if (NODE)'))}; return stubThree();`)();
  registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.startsWith('https://cdn.jsdelivr.net/npm/three@') ? { url: stub, shortCircuit: true } : next(spec, ctx)) });
  const { isMainThread, parentPort, workerData } = await import('node:worker_threads');
  if (!isMainThread) { // = a browser worker
    const wait = []; let on = null;
    globalThis.self = { location: { search: new URL(workerData).search }, postMessage: (m) => parentPort.postMessage(m), set onmessage(f) { on = f; wait.splice(0).forEach((data) => f({ data })); } };
    parentPort.on('message', (data) => (on ? on({ data }) : wait.push(data)));
    import(workerData); // (not awaited: it imports this file again, for the toy jobs)
  }
}
async function spawner() {
  if (!NODE) return null;
  const { Worker } = await import('node:worker_threads');
  return (url) => {
    const w = new Worker(new URL(import.meta.url), { workerData: String(url) }), out = { postMessage: (m) => w.postMessage(m), terminate: () => w.terminate(), onmessage: null, onerror: null };
    w.on('message', (data) => out.onmessage?.({ data })); w.on('error', (e) => out.onerror?.({ message: String(e.stack || e) })); return out;
  };
}
const service = () => import('../src/stanceService.js');
const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
const within = (p, ms) => Promise.race([p, later(ms).then(() => 'TOO LATE')]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function report() {
  const lines = []; let bad = 0;
  const line = (s) => { lines.push(s); if (NODE) console.log(s); };
  return { say: (ok, text) => { if (!ok) bad++; line(`${ok ? 'ok  ' : 'FAIL'}  ${text}`); }, info: (text) => line(`      ${text}`), done: () => ({ green: !bad, failed: bad, text: lines.join('\n') }) };
}

// ---------- 1. the service with toy jobs ----------
export async function run() {
  const { StanceService } = await service(), spawn = await spawner(), r = report(), { say } = r;
  const make = (o = {}) => new StanceService({ wall: null, workers: 1, store: null, jobs: { KINDS }, jobsUrl: import.meta.url, spawn, ...o });
  const job = (name, o = {}) => ({ kind: 'toy', name, ...o }), names = ['a', 'bb', 'ccc', 'dddd'];

  // same answer for every number of workers and every order
  const answers = [];
  for (const [workers, order] of [[0, names], [1, names], [2, names], [2, [...names].reverse()], [3, names]]) {
    const s = make({ workers }); const got = await Promise.all(order.map((n, i) => s.request(job(n), i % 2))); answers.push(Object.fromEntries(order.map((n, i) => [n, got[i]]))); s.stop();
  }
  say(answers.every((a) => names.every((n) => same(a[n], answers[0][n]))) && !same(answers[0].a, answers[0].bb), '0, 1, 2 and 3 workers, other order: exactly the same answers');

  // asked twice = computed once
  {
    const s = make({ workers: 2 }), p = s.request(job('a')), q = s.request(job('a')), k = s.keyOf(job('a'));
    s.prefetch([job('a'), job('a')]); say(p === q && s.get(k) === null && s.state(k) !== 'known', 'same question twice: the same Promise; get() = null until it is known');
    const a = await p, b = await s.request(job('a')); say(a === b && s.get(k) === a && s.count.computed === 1 && s.count.tasks === 15, `computed once (${s.count.tasks} tasks), afterwards from memory`);
    say(Object.isFrozen(a.all), 'an answer cannot be changed by who gets it');

    // files
    const file = JSON.parse(JSON.stringify(s.export())), t = make({ saved: [file] }); await t.ready;
    say(same(t.get(k), a) && same(await t.request(job('a')), a) && t.count.computed === 0, 'a saved file gives the answer, nothing is computed');
    const other = make({ saved: [file], jobs: { KINDS: { toy: { ...toy, version: 'v2' } } } }); await other.ready;
    const c = await other.request(job('a')); say(other.get(k) === null && other.count.computed === 1 && !!c, 'another version does not use the saved answer');
    const wall = make({ saved: [file], wall: { id: 'other', plane: { o: [0, 0, 0], n: [0, 0, 1] } } }); await wall.ready; say(wall.get(k) === null, 'nor does another wall');
    for (const x of [s, t, other, wall]) x.stop();
  }

  // cancelling: waiting, busy, and a task that never ends
  {
    const s = make({ workers: 2 }); await s.ready;
    const forever = s.request(job('loop', { forever: true, n: 2 })), waiting = names.map((n) => s.request(job(n), 5)); await later(200);
    const t0 = performance.now(); s.keepOnly([s.keyOf(job('bb'))]);
    const out = await within(Promise.all([forever, waiting[0], waiting[2], waiting[3]]), 500);
    say(Array.isArray(out) && out.every((x) => x === null) && performance.now() - t0 < 100, `keepOnly: everything else gives null at once (${(performance.now() - t0).toFixed(0)} ms)`);
    say(same(await within(waiting[1], 5000), answers[0].bb), 'what was kept still gets its answer');
    say(s.count.restarts === 2, `workers stuck in a cancelled task are started again (${s.count.restarts})`);
    const again = s.request(job('ccc')); s.cancel(s.keyOf(job('ccc'))); const twice = s.request(job('ccc'));
    say(await within(again, 500) === null && same(await within(twice, 5000), answers[0].ccc), 'cancelled and asked again: the first gives null, the second the answer');
    s.request(job('late', { ms: 50 })); const p = s.request(job('late', { ms: 50 })); await later(30); s.stop(); say(await within(p, 500) === null && await within(s.request(job('x')), 500) === null, 'after stop() nothing is left waiting');
    say(!s.work.size && !s.tasks.length, 'no work left behind');
  }
  {
    const s = make({ workers: 0 }), p = s.request(job('page', { ms: 20 })); await later(30); s.cancel(s.keyOf(job('page'))); say(await within(p, 500) === null && same(await within(s.request(job('a')), 5000), answers[0].a), 'cancelling without workers'); s.stop();
  }

  // sign of life: a worker that died without a word or hangs is started again; a long computation is left alone
  {
    const warn = console.warn, error = console.error; console.warn = console.error = () => {};
    const real = spawn || ((url) => new Worker(url, { type: 'module' })); let made = 0, lose = 1;
    const lossy = (url) => { // the first `lose` workers die silently at their first task
      const w = real(url), dies = made++ < lose; let dead = false;
      const out = { onmessage: null, onerror: null, terminate: () => w.terminate(), postMessage: (m) => { dead ||= dies && m.type === 'task'; if (!dead) w.postMessage(m); } };
      w.onmessage = (e) => out.onmessage?.(e); w.onerror = (e) => out.onerror?.(e); return out;
    };
    const fast = { silence: 800, beat: 50 };
    const s = make({ spawn: lossy, ...fast }), got = await within(s.request(job('a')), 8000);
    say(same(got, answers[0].a) && s.count.restarts === 1, `a worker that dies without a word is started again and the job gets its answer (${s.count.restarts} restart)`); s.stop();
    made = 0; lose = 99; const t = make({ spawn: lossy, ...fast }), end = await within(t.request(job('a')).then(() => 'answer', (e) => e.message), 8000);
    say(/no sign of life/.test(end) && t.count.restarts === 2 && !t.work.size, `dead twice on the same task: the job fails (${end}, ${t.count.restarts} restarts)`); t.stop();
    const h = make({ ...fast }), hung = await within(h.request(job('hang', { forever: true, n: 1 })).then(() => 'answer', (e) => e.message), 8000);
    say(/no sign of life/.test(hung) && same(await within(h.request(job('a')), 5000), answers[0].a), 'a task that hangs fails, the next job is computed'); h.stop();
    const l = make({ ...fast, wall: { id: 'w', plane: { o: [0, 0, 0], n: [0, 0, 1] } } }), long = await within(l.request(job('long', { beats: true, ms: 1600, n: 1 })), 20000);
    say(long?.ok === true && l.count.restarts === 0, `a task twice as long as the silence limit is left alone while it gives signs of life (${l.count.restarts} restarts)`); l.stop();
    const mute = make({ workers: 2, ...fast, spawn: () => ({ postMessage() {}, terminate() {} }) });
    say(same(await within(mute.request(job('a')), 8000), answers[0].a), 'workers that never say they are ready: the page computes'); mute.stop();
    console.warn = warn; console.error = error;
  }

  // failure, priority, "possible"
  {
    const error = console.error; console.error = () => {};
    const s = make({ workers: 1 }), bad = s.request(job('bad', { fail: true })).then(() => 'answer', (e) => (/toy failure/.test(e.message) ? 'error' : String(e))), good = s.request(job('a'));
    say(await within(bad, 5000) === 'error' && same(await within(good, 5000), answers[0].a), 'a failing job rejects, the others go on'); console.error = error;
    log.length = 0; s.prefetch(['p1', 'p2', 'p3'].map((n) => job(n, { ms: 10 }))); await later(40);
    await s.request(job('now', { ms: 10 })); say(log[0] === 'now', `what the player waits for goes first, also when prefetching has begun (${log.join(', ')})`);
    s.request(job('p3', { ms: 10 }), 0); await s.request(job('p3', { ms: 10 })); say(log[1] === 'p3', `asking again moves it forward (${log.join(', ')})`);
    const yes = job('yes', { good: 0, ms: 20 }), k = s.keyOf(yes), all = s.request(yes); say(s.possible(k) === null, 'possible() = null before anything is known');
    say(await s.whenPossible(yes) === true && s.get(k) === null && s.possible(k) === true, '"possible" is known before the answer'); await all;
    say(await s.whenPossible(job('no')) === false && s.get(s.keyOf(job('no'))) !== null, '"not possible" only together with the answer'); s.stop();
  }

  // a browser that cannot start the worker
  {
    const warn = console.warn; let warned = 0; console.warn = () => warned++;
    const s = make({ workers: 2, spawn: () => { const w = { postMessage() {}, terminate() {} }; setTimeout(() => w.onerror({ message: 'no workers here' })); return w; } });
    say(same(await within(s.request(job('a')), 5000), answers[0].a) && warned === 1, 'workers that do not start: the page computes, with one warning, same answer'); console.warn = warn; s.stop();
  }

  // browser storage
  if (globalThis.indexedDB) {
    const name = 'climbitup-test-' + Math.random().toString(36).slice(2), one = make({ store: name }), a = await one.request(job('a')); await later(100); const [h] = await one.history();
    say(same(h.result, a) && same(h.job, job('a')) && h.note.rounds === 3 && h.ms > 0, 'history: question, answer, note and time are kept'); one.stop();
    const two = make({ store: name }); await two.ready; say(same(two.get(two.keyOf(job('a'))), a) && two.count.computed === 0, 'browser storage: a new service knows the answer'); two.stop();
    const v2 = { KINDS: { toy: { ...toy, version: 'v2' } } }, three = make({ store: name, jobs: v2 }); await three.ready; await three.request(job('a')); say(three.count.computed === 1, 'browser storage: another version computes again'); await later(100); three.stop();
    const four = make({ store: name }); await four.ready; say(four.get(four.keyOf(job('a'))) === null, 'browser storage: answers of an old version are gone'); say((await four.history()).every((x) => x.version === 'v1'), 'history: entries of another version are gone'); four.stop();
    const five = make({ store: name, historyMax: 2 }); await five.ready; for (const k of ['a', 'b', 'c']) { await five.request(job(k)); await later(20); } await later(100); five.stop();
    const six = make({ store: name, historyMax: 2 }); await six.ready; say((await six.history()).map((x) => x.job.name).sort().join() === 'b,c' && six.get(six.keyOf(job('a'))) !== null, 'history: no more than the limit, the oldest go, the answers stay'); six.stop(); indexedDB.deleteDatabase(name);
  }

  // one address for three.js
  const read = async (f) => (NODE ? (await import('node:fs')).readFileSync(new URL(f, import.meta.url), 'utf8') : (await fetch(new URL(f, import.meta.url))).text());
  const map = JSON.parse((await read('../index.html')).match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports.three; say((await read('../src/three.js')).includes(`'${map}'`), 'src/three.js and the import map of the page: the same address');
  // Everything a worker loads: a module worker has no import map, so one bare 'three' anywhere in the chain and not one worker starts (that happened on 2026-12-26: the page then computed everything itself, with only a warning)
  { const seen = new Set(), bare = [], walk = async (f, by) => { if (seen.has(f)) return; seen.add(f); for (const [, to] of (await read(f)).replace(/^\s*\/\/.*$/gm, '').matchAll(/\b(?:import\s*\(?|(?:import|export)\s*[\w*{][\w\s,*{}$]*\bfrom)\s*['"]([^'"\n]+)['"]/g)) { if (/^\.{1,2}\//.test(to)) await walk(new URL(to, new URL(f, import.meta.url)).href, f); else if (!/^https?:/.test(to)) bare.push(`${f.split('/').pop()}: ${to}`); } };
    for (const f of ['../src/stanceWorker.js', '../src/planWorker.js', '../src/stanceJobs.js', '../src/stanceWall.js']) await walk(new URL(f, import.meta.url).href); say(seen.size > 30 && !bare.length, `a worker can load all its ${seen.size} files: none asks for a bare name${bare.length ? ': ' + bare.join(', ') : ''}`); }
  if (isPage) say((await import('three')).Vector3 === (await import('../src/three.js')).Vector3, 'the page has one three.js');
  return r.done();
}

// ---------- 2. real searches ----------
// The longest time the page did not get its turn (not slowed down in a hidden tab, as setTimeout is)
function pauses() {
  const c = new MessageChannel(); let last = performance.now(), on = true; const gaps = [];
  c.port1.onmessage = () => { const t = performance.now(); if (t - last > 4) gaps.push(t - last); last = t; if (on) c.port2.postMessage(0); }; c.port2.postMessage(0);
  return () => { on = false; c.port1.close(); return { longest: Math.max(0, ...gaps), over16: gaps.filter((g) => g > 16.7).length }; };
}
// Own work of the page for one job: its plan once more with the results that the workers gave, each step 5 times. The shortest of the 5, because a busy computer
// takes the core away now and then, and that is not the work of the service. → longest step (ms)
async function ownWork(kind, job, wall, given) {
  const { openWall } = await import('../src/stanceWall.js'), shape = openWall(wall), steps = [];
  for (let k = 0; k < 5; k++) {
    let i = 0, t = performance.now(); const step = () => { const d = performance.now() - t; steps[i] = Math.min(steps[i] ?? Infinity, d); i++; };
    const ctx = kind.open(job, shape); await kind.plan(job, ctx, async (list) => { const own = list.map((x) => structuredClone(x)).length; step(); await later(0); t = performance.now(); return given.get(JSON.stringify(list)) || own; }); step();
  }
  return Math.max(...steps);
}
async function compare(r, wall, jobs, list) {
  const { StanceService } = await service(), Real = await import('../src/stanceJobs.js'), spawn = await spawner(), all = [], given = new Map();
  const listen = (kind) => ({ ...kind, plan: (job, ctx, run) => kind.plan(job, ctx, async (l) => { const out = await run(l); given.set(JSON.stringify(l), out); return out; }) }), kinds = Object.fromEntries(Object.entries(Real.KINDS).map(([k, x]) => [k, listen(x)]));
  for (const workers of list) {
    given.clear(); const s = new StanceService({ wall, workers, store: null, spawn, jobs: { KINDS: kinds } }); await s.ready; const stop = pauses(), t0 = performance.now(); let first = 0;
    const early = Promise.all(jobs.map((j) => s.whenPossible(j).then(() => { first ||= performance.now() - t0; }))), a = await Promise.all(jobs.map((j) => s.request(j))), sec = (performance.now() - t0) / 1000, p = stop(); await early; s.stop(); all.push(a);
    r.info(`${workers} workers: ${sec.toFixed(1)} s, ${s.count.tasks} tasks, first "possible" after ${(first / 1000).toFixed(2)} s; longest pause of the page (also from other programs) ${p.longest.toFixed(0)} ms, ${p.over16} above 16.7 ms`);
    r.info(`   ${a.map((q) => (q.J !== undefined ? `ok ${q.ok}, path cost ${q.J.toFixed(4)}, ${q.wrong} wrong frames, ${q.time.at(-1).toFixed(2)} s` : q.ok ? `cost ${q.cost.toFixed(5)}, can ${q.can}, near ${q.near.length}, seeds ${q.seeds}, agree ${q.agree}, ${q.evals} poses` : `none (${q.blocked.join(', ')}), seeds ${q.seeds}`)).join(' | ')}`);
    if (workers) for (const j of jobs) { const own = await ownWork(Real.KINDS[j.kind], j, wall, given); r.say(own < 16.7 / 2, `work of the page itself for ${j.kind} ${j.role || ''}: longest step ${own.toFixed(1)} ms (at most half a picture)`); }
  }
  const { hash } = await import('../src/situation.js'); all.forEach((a, i) => r.info(`check number with ${list[i]} workers: ${a.map((q) => hash(JSON.stringify(q))).join(' ')}`));
  if (list.length > 1) r.say(all.every((a) => same(a, all[0])), `${jobs.length} job(s), workers ${list.join(', ')}: exactly the same answers`); return all[0];
}
// Two stances of the first move of vert-1 in the real hall
export async function real({ workers = [0, 1, 2], problem = 'vert-1', passive = 'measured', roles = ['rest', 'R'] } = {}) {
  const { jobs, wall } = await hallJobs(problem, passive), r = report(); await compare(r, wall, roles.map((k) => jobs[k]), workers); return r.done();
}
async function hallJobs(problem, passive) {
  const { wallData } = await service(), { bodyData, gripsOf, frameOfStart, makeSituation, moveSituations, wallKey } = await import('../src/situation.js'), { wall: shape } = await import('../src/wallShape.js');
  const { climber: c, wall: H } = window.game; await c.loading; if (!H.problems) throw new Error('open the page with ?wall=hall'); const p = H.problems.find((q) => q.id === problem), before = shape.shape; shape.use(H.shape);
  try {
    const body = bodyData(c), grips = gripsOf(H.holds, body.foot), on = Object.fromEntries(Object.entries(p.start).filter(([, h]) => h).map(([n, h]) => [n, h.id])), opts = { frame: frameOfStart(p.start), floor: H.floor };
    const [n, h] = p.beta[0], { R, G } = moveSituations(body, grips, on, { n, hold: h.id }, opts), job = (situation, role) => ({ kind: 'stance', situation, role, passive });
    return { jobs: { rest: job(makeSituation(body, grips, on, opts), 'rest'), R: job(R, 'R'), G: job(G, 'G') }, wall: wallData(H.shape, wallKey(H.shape)) };
  } finally { shape.use(before); }
}
// Pictures of the running game (index.html), first without and then with two workers busy
export async function frames({ seconds = 5, workers = 2 } = {}) {
  const { StanceService } = await service(), { jobs, wall } = await hallJobs('vert-1', 'measured');
  const count = async () => { const d = []; let last = 0, on = true; const go = (t) => { if (last) d.push(t - last); last = t; if (on) requestAnimationFrame(go); }; requestAnimationFrame(go); await later(1000 * seconds); on = false; d.sort((a, b) => a - b);
    return d.length ? { pictures: d.length, median: +d[d.length >> 1].toFixed(1), p95: +d[Math.floor(.95 * d.length)].toFixed(1), longest: +d.at(-1).toFixed(1) } : 'no pictures: the tab is hidden'; };
  const idle = await count(), s = new StanceService({ wall, workers, store: null }); await s.ready; s.prefetch(Object.values(jobs)); const busy = await count(), working = s.work.size; s.stop(); return { idle, busy, working };
}

if (NODE && process.argv[1]?.endsWith('stanceServiceTest.js') && (await import('node:worker_threads')).isMainThread) {
  const [,, what, file, which = '3', roles = 'rest,R', counts = '0,1,2'] = process.argv, workers = counts.split(',').map(Number); let out;
  if (what === 'real' || what === 'path') {
    const fs = await import('node:fs'), r = report(), cases = JSON.parse(fs.readFileSync(file)).filter((c) => which.split(',').includes(String(c.n)));
    for (const c of cases) {
      const { wall: _, ...S } = c.S, G = c.G && { ...c.G, wall: undefined }, wall = { id: c.id, blocks: c.blocks }, job = (situation, role) => ({ kind: 'stance', situation, role, passive: 'measured' }); r.info(`#${c.n} ${c.id}`);
      if (what === 'real') { await compare(r, wall, roles.split(',').map((k) => job(k === 'G' ? G : S, k)), workers); continue; }
      const [A, R, GG, B] = await compare(r, wall, [job(S, 'rest'), job(S, 'R'), job(G, 'G'), job({ ...G, next: null }, 'rest')], [2]);
      if ([A, R, GG, B].every((q) => q.ok)) await compare(r, wall, [{ kind: 'path', limb: S.next.n, before: S, after: G, A: A.v, R: R.v, G: GG.v, B: B.v, passive: 'measured' }], workers);
    }
    out = r.done();
  } else out = await run();
  console.log(out.green ? 'all green' : `${out.failed} FAILED`); process.exit(out.green ? 0 : 1);
}
