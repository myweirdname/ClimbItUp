// Step 1, building step 2: the STANCE SERVICE. Computes stances and paths in the background and keeps the answers.
//
//   svc = new StanceService({ wall: wallData(shape, wallKey(shape)), workers, saved })
//   svc.ready                    Promise: saved answers and workers are there (asking before that is allowed, computing waits for it)
//   key = svc.keyOf(job)         cost and search version | variant | body | wall | role | holds: everything the answer depends on, and nothing else
//   svc.get(key)                 → answer | null, at once; null = not known (yet). For the frame loop
//   svc.request(job, prio)       → Promise<answer | null>. Same key = same Promise, computed once. null = cancelled. Rejects when the computation itself fails.
//                                  prio: lower = sooner (0 = the player waits for it); asking again with a lower number moves it forward
//   svc.prefetch([jobs], prio)   the same without an answer to wait for, after everything the player waits for
//   svc.keepOnly(keys)           drops all other work, also what is being computed (stored answers stay) · svc.cancel(key) drops one
//   svc.possible(key)            → true | false | null (not known yet). True as soon as ONE stance within every limit and strength is found, false only after the whole search
//   svc.whenPossible(job, prio)  → Promise of that (null = cancelled); the search goes on for the answer itself
//   svc.export()                 all answers as plain data for a file (`saved`: a list of such objects or of addresses) · svc.stop() ends the workers
//   svc.history()                → Promise of everything ever computed in this browser, of all versions, a "no" too: [{ key, kind, version, wall, job, result, note, evals, ms, at }]. Written once
//                                  per answer to a store of its own that the game never reads (so it costs no time and nothing is thrown away): start stances for a next version of the cost
//
// job = see stanceJobs.js. Order of sources: memory → saved file → browser storage → compute. There is no provisional answer and no shorter search: a job that takes long
// takes long. The answer does not depend on the number of workers or on the order: every task has its own random numbers, and a plan sees the results in the order it asked them.
// A worker that crashed without saying so or hangs is found by its SIGN OF LIFE (stanceWorker.js): busy and silent for `silence` ms = started again,
// its task once more, the second time the job fails. No limit on how long a task or a job takes.
// workers: 0 = everything on the page itself, a task at a time (tests; also when a browser cannot start the worker). Same answer, but the picture stutters.
import * as Jobs from './stanceJobs.js';
import { openWall, wallData } from './stanceWall.js';
import { situationKey, canon, hash } from './situation.js';

export { wallData };
// Two logical cores stay free: one for the page with the picture, one for the rest of the browser and the system. At most 10: two logical cores share one real core, so the last
// workers add little [assumption, tools/freeMovesTest.js T.speed() measures it]
export const defaultWorkers = () => Math.max(1, Math.min(10, (globalThis.navigator?.hardwareConcurrency || 2) - 2));
const GRACE = 1000; // ms a cancelled task may go on before its worker is stopped and started again (starting takes 50–125 ms) [assumption]
const STORE_WAIT = 3000; // ms to wait for the browser storage, then go on without it [assumption]
const PREFETCH = 10; // default priority of prefetch
const SILENCE = 60000; // ms without a sign of life before a busy (or not yet started) worker is given up: far above the seconds between two beats, also on a slow phone [assumption]
const LOADS = 2; // times a worker that does not say it is ready is started before this browser is taken to have no workers
const HISTORY_MAX = 500; // entries of the history that the browser keeps, the oldest go [assumption]
const HISTORY_EVERY = 50; // answers between two clean-ups of the history within one visit [assumption]
const CANCELLED = Symbol('cancelled');

const freeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; }; // (an answer is shared by everyone who asks)
// Turn of the event loop that is not slowed down in a hidden tab, as setTimeout is
const nextTurn = () => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });

const KEYS = {
  stance: (job, wall, version) => situationKey(job.situation, { role: job.role, passive: job.passive, wall, version }),
  path: (job, wall, version) => ['path', job.limb, situationKey(job.before, { role: 'R', passive: job.passive, wall, version }), hash(situationKey(job.after, { role: 'G', passive: job.passive, wall, version })),
    hash(canon([job.A, job.R, job.G, job.B]))].join('|'),
  first: (job, wall, version) => `first|${situationKey(job.situation, { role: 'rest', passive: job.passive, wall, version })}`,
  fast: (job, wall, version) => ['fast', job.limb, situationKey(job.before, { role: 'R', passive: job.passive, wall, version }), hash(situationKey(job.after, { role: 'G', passive: job.passive, wall, version })), hash(canon(job.A)), ...(job.seed > 1 ? [`seed ${job.seed}`] : [])].join('|'),
};

export class StanceService {
  // jobs, jobsUrl: another module with KINDS (tests) · store: name of the browser database, or null · spawn(url): makes a worker (Node)
  constructor({ wall, workers = defaultWorkers(), saved = [], store = 'climbitup-stances', historyMax = HISTORY_MAX, jobs = Jobs, jobsUrl = null, spawn = null, silence = SILENCE, beat = null }) {
    Object.assign(this, { wall, kinds: jobs.KINDS, jobsUrl, spawn, saved, storeName: store, historyMax, silence, beat, puts: 0 });
    this.memory = new Map(); // key → { key, kind, version, wall, result }
    this.work = new Map(); //   key → what is waiting or being computed
    this.tasks = []; //         tasks that no worker has yet
    this.count = { computed: 0, tasks: 0, restarts: 0 };
    this.startTally();
    this.serial = 0; this.loaded = false; this.stopped = false; this.shape = null;
    this.slots = Array.from({ length: workers }, () => this.#workerSlot());
    if (!workers) this.slots.push(this.#pageSlot());
    const read = this.#load().catch((e) => console.warn('stance service: no saved answers', e)).then(() => {
      this.loaded = true;
      for (const e of [...this.work.values()]) if (this.memory.has(e.key)) this.#finish(e, this.memory.get(e.key).result);
      this.#pump();
    });
    this.ready = Promise.all([read, ...this.slots.map((s) => s.ready)]).then(() => this);
    if (workers) this.#watch();
  }

  // Looks now and then whether every busy worker still gives signs of life. A timer that comes much too late means the whole page stood still (computer asleep,
  // tab slowed down): then the silence says nothing about the workers and counting starts again.
  #watch() {
    const every = this.silence / 4; let last = performance.now();
    this.watch = setInterval(() => {
      const now = performance.now(), frozen = now - last > 2 * every; last = now;
      for (const s of this.slots) if (s.check) { if (frozen) s.heard = now; else s.check(now); }
    }, every);
  }

  // What the urgent questions (not prefetch) have cost since the last call: { evals: poses tried, ms: time in the workers, tasks, known: answers that were there already or on their way }
  startTally() { return (this.tally = { evals: 0, ms: 0, tasks: 0, known: 0, seen: new Set() }); }
  #tallyKnown(key, prio, known) { const c = this.tally; if (prio < PREFETCH && !c.seen.has(key)) { c.seen.add(key); if (known) c.known++; } }

  // ---- asking ----
  keyOf(job) {
    const kind = this.kinds[job.kind]; if (!kind) throw new Error(`stance service: unknown kind ${job.kind}`);
    return kind.key ? kind.key(job, this.wall?.id) : KEYS[job.kind](job, this.wall.id, kind.version);
  }
  get(key) { return this.memory.get(key)?.result ?? null; }
  request(job, prio = 0) { return this.#ask(job, prio).answer; }
  prefetch(jobs, prio = PREFETCH) { for (const job of jobs) this.#ask(job, prio); }
  keepOnly(keys) { const keep = new Set(keys); for (const e of [...this.work.values()]) if (!keep.has(e.key)) this.#drop(e); }
  cancel(key) { const e = this.work.get(key); if (e) this.#drop(e); }
  possible(key) { const a = this.get(key); return a ? !!(a.possible ?? a.ok) : this.work.get(key)?.yes ? true : null; }
  whenPossible(job, prio = 0) { return this.#ask(job, prio).possible; }
  // 'known' | 'computing' | 'waiting' | null
  noteOf(key) { return this.work.get(key)?.note ?? null; } // what the plan said last about how far it is
  state(key) { const e = this.work.get(key); return this.memory.has(key) ? 'known' : e ? (e.ctx ? 'computing' : 'waiting') : null; }
  export() { return { format: 1, answers: [...this.memory.values()] }; }
  stop() { this.stopped = true; clearInterval(this.watch); this.lead?.terminate(); for (const e of [...this.work.values()]) this.#drop(e); for (const s of this.slots) s.stop(); this.db?.then((d) => d?.close()); }

  #ask(job, prio) {
    const key = this.keyOf(job), known = this.memory.get(key); this.#tallyKnown(key, prio, !!known || this.work.get(key)?.prio >= PREFETCH);
    if (known) return { answer: Promise.resolve(known.result), possible: Promise.resolve(this.possible(key)) };
    if (this.stopped) return { answer: Promise.resolve(null), possible: Promise.resolve(null) };
    let e = this.work.get(key);
    if (!e) {
      e = { key, job, prio, id: ++this.serial, ctx: null, dead: false, yes: false, note: null, evals: 0, ms: 0 };
      e.answer = new Promise((ok, no) => { e.resolve = ok; e.reject = no; }); e.possible = new Promise((ok, no) => { e.sayPossible = ok; e.failPossible = no; });
      e.answer.catch(() => {}); e.possible.catch(() => {}); // (nobody has to wait for it, e.g. prefetch; #fail reports it)
      this.work.set(key, e);
    } else e.prio = Math.min(e.prio, prio);
    this.#pump();
    return e;
  }

  // ---- dealing out ----
  // A free worker takes the most urgent task. A job only starts when a worker would have nothing better to do, so a long list of prefetch jobs costs nothing until its turn.
  #pump() {
    if (!this.loaded || this.stopped) return;
    for (const slot of this.slots) {
      if (slot.dead || !slot.up || slot.task) continue;
      let t = null; for (const q of this.tasks) if (!t || q.e.prio < t.e.prio || (q.e.prio === t.e.prio && q.e.id < t.e.id)) t = q;
      let e = null; for (const q of this.work.values()) if (!q.ctx && (!e || q.prio < e.prio)) e = q;
      if (e && (!t || e.prio < t.e.prio)) { this.#start(e); return; } // (its tasks come a moment later and pump again)
      if (!t) return;
      this.tasks.splice(this.tasks.indexOf(t), 1); slot.task = t; this.count.tasks++; slot.run(t);
    }
  }
  #start(e) {
    const kind = this.kinds[e.job.kind]; this.shape ||= this.wall && openWall(this.wall);
    const run = (list) => new Promise((ok, no) => {
      if (e.dead) return no(CANCELLED);
      const out = new Array(list.length); let left = list.length; if (!left) return ok(out);
      e.stopRun ||= new Set(); const stop = () => no(CANCELLED); e.stopRun.add(stop);
      list.forEach((task, i) => this.tasks.push({ e, task, tries: 0, no,
        done: (r) => { out[i] = r; if (!e.yes && kind.yes?.(r)) { e.yes = true; e.sayPossible(true); } if (!--left) { e.stopRun.delete(stop); ok(out); } } }));
      queueMicrotask(() => this.#pump()); // (several lists asked at the same time: first all of them in the queue)
    });
    run.workers = this.slots.filter((s) => !s.dead).length;
    const go = async () => { if (kind.lead && !this.spawn && this.slots.some((s) => s.check && !s.dead)) return this.#leadPlan(e, run); e.ctx = kind.open(e.job, this.shape); return kind.plan(e.job, e.ctx, run, (note) => { e.note = note; }); };
    e.ctx = true;
    go().then((r) => { if (!e.dead) { this.count.computed++; this.#keep(e, r); this.#finish(e, r); } }, (x) => { if (x !== CANCELLED && !e.dead) this.#fail(e, x); }).finally(() => this.#pump());
    queueMicrotask(() => this.#pump()); // (a plan without tasks yet: others may use the free workers)
  }
  // The plan of a kind with `lead` in a worker of its own (planWorker.js): it sends the tasks here, they are dealt out as always
  #leadPlan(e, run) {
    this.leading ||= new Map(); // job id → { e, run, ok, no }
    if (!this.lead) {
      const url = new URL('./planWorker.js', import.meta.url); if (this.jobsUrl) url.searchParams.set('jobs', this.jobsUrl);
      const w = this.lead = new Worker(url, { type: 'module' }), wait = []; w.send = (m) => wait.push(m); // (what is sent before it listens would be lost)
      w.onmessage = ({ data: m }) => {
        if (m.ready) { w.send = (x) => w.postMessage(x); w.send({ type: 'wall', wall: this.wall }); for (const x of wait.splice(0)) w.send(x); return; }
        const q = this.leading.get(m.id); if (!q) return;
        if (m.ask) q.run(m.ask).then((out) => { if (this.leading.has(m.id)) w.send({ type: 'results', id: m.id, n: m.n, out }); }, q.no);
        else if (m.note) q.e.note = m.note; else if (m.error) q.no(new Error(m.error)); else q.ok(m.result);
      };
      w.onerror = (x) => { x.preventDefault?.(); w.terminate(); if (this.lead === w) this.lead = null; for (const q of [...this.leading.values()]) q.no(new Error(x.message || 'plan worker stopped')); };
    }
    return new Promise((ok, no) => { this.leading.set(e.id, { e, run, ok, no }); this.lead.send({ type: 'plan', id: e.id, job: e.job, workers: run.workers }); });
  }
  #taken(slot, { result, error, ms = 0 }) { // a slot has finished its task
    const t = slot.task; slot.task = null;
    if (t && !t.e.dead && t.e.prio < PREFETCH) { this.tally.tasks++; this.tally.ms += ms; this.tally.evals += result?.evals || 0; }
    if (t) { t.e.ms += ms; t.e.evals += result?.evals || 0; }
    if (t && !t.e.dead) { if (error) this.#fail(t.e, new Error(error)); else t.done(result); }
    this.#pump();
  }
  #end(e) {
    e.dead = true; this.work.delete(e.key); if (this.leading?.delete(e.id)) this.lead?.send({ type: 'drop', id: e.id }); this.tasks = this.tasks.filter((t) => t.e !== e);
    for (const stop of e.stopRun || []) stop();
    for (const s of this.slots) s.forget(e);
  }
  #finish(e, r) { this.#end(e); e.resolve(this.get(e.key) ?? r); e.sayPossible(this.possible(e.key)); }
  #fail(e, x) { console.error('stance service:', e.key, x); this.#end(e); e.reject(x); e.failPossible(x); }
  #drop(e) { this.#end(e); e.resolve(null); e.sayPossible(null); this.#pump(); }

  // ---- where tasks are done ----
  #workerSlot() {
    const slot = { task: null, up: false, dead: false, sent: new Set(), heard: 0 }; let w = null, started = null, loads = 0;
    slot.ready = new Promise((ok) => { started = ok; });
    const make = () => {
      slot.up = false; slot.sent.clear(); slot.heard = performance.now();
      const url = new URL('./stanceWorker.js', import.meta.url);
      if (this.jobsUrl) url.searchParams.set('jobs', this.jobsUrl);
      if (this.beat) url.searchParams.set('beat', this.beat);
      const mine = w = this.spawn ? this.spawn(url) : new Worker(url, { type: 'module' });
      w.onmessage = ({ data: m }) => {
        if (mine !== w) return;
        slot.heard = performance.now(); if (m.beat) return;
        if (!m.ready) { this.#taken(slot, m); return; }
        w.postMessage({ type: 'wall', wall: this.wall || null }); slot.up = true; loads = 0; started(); this.#pump();
      };
      w.onerror = (x) => { x.preventDefault?.(); if (mine === w) (slot.up ? broken : hopeless)(x.message || 'worker did not load'); };
    };
    const hopeless = (why) => { // this browser cannot start the worker: without any worker the page does the work itself
      slot.dead = true; w.terminate(); started();
      if (!this.stopped && this.slots.every((s) => s.dead)) { console.warn('stance service: no workers, computing on the page.', why); this.slots.push(this.#pageSlot()); }
      this.#pump();
    };
    const broken = (why) => { // stopped halfway (memory?): the task once more, then it fails
      const t = slot.task; slot.restart();
      if (t && !t.e.dead) { if (t.tries++) this.#fail(t.e, new Error(why)); else this.tasks.unshift(t); } // (in front: that same task is tried again first)
      this.#pump();
    };
    slot.check = (now) => {
      if (slot.dead || (slot.up && !slot.task) || now - slot.heard <= this.silence) return;
      const why = `worker gave no sign of life for ${Math.round(this.silence / 1000)} s`; console.warn('stance service:', why);
      if (slot.up) broken(why); else if (++loads < LOADS) slot.restart(); else hopeless(why);
    };
    slot.run = (t) => {
      slot.heard = performance.now();
      try {
        if (!slot.sent.has(t.e.id)) { w.postMessage({ type: 'job', id: t.e.id, job: t.e.job }); slot.sent.add(t.e.id); }
        w.postMessage({ type: 'task', id: t.e.id, job: t.e.id, task: t.task });
      } catch (x) { slot.task = null; this.#fail(t.e, x); } // (something that cannot be sent)
    };
    slot.restart = () => { w.terminate(); this.count.restarts++; slot.task = null; if (!this.stopped) make(); };
    slot.forget = (e) => {
      if (slot.sent.delete(e.id)) w.postMessage({ type: 'drop', job: e.id });
      const t = slot.task; if (t?.e === e) setTimeout(() => { if (slot.task === t && !this.stopped) slot.restart(); }, GRACE);
    };
    slot.stop = () => { w.terminate(); started(); };
    make();
    return slot;
  }
  #pageSlot() {
    const slot = { task: null, up: true, dead: false, ready: Promise.resolve(), forget() {}, stop() {} };
    slot.run = async (t) => {
      await nextTurn(); if (t.e.dead) { this.#taken(slot, {}); return; } const t0 = performance.now();
      let m; try { m = { result: structuredClone(this.kinds[t.e.job.kind].task(t.e.ctx, structuredClone(t.task))) }; } catch (x) { m = { error: String(x?.stack || x) }; } // (cloned as for a worker)
      this.#taken(slot, { ...m, ms: performance.now() - t0 });
    };
    return slot;
  }

  // ---- keeping ----
  #fits(a) { const id = this.wall?.id ?? null; return a && (a.wall === id || (id !== null && a.wall === id.split('+')[0])) && this.kinds[a.kind]?.version === a.version; }
  #keep(e, result) {
    const a = { key: e.key, kind: e.job.kind, version: this.kinds[e.job.kind].version, wall: this.wall?.id ?? null, result: freeze(result) };
    this.memory.set(e.key, a);
    this.db?.then((d) => { if (!d) return; const put = (store, x) => d.transaction(store, 'readwrite').objectStore(store).put(x); put('answers', a); put('history', { ...a, job: e.job, note: e.note, evals: e.evals, ms: Math.round(e.ms), at: new Date().toISOString() }); if (++this.puts % HISTORY_EVERY === 0) this.#prune(d); })
      .catch((x) => console.warn('stance service: not stored', x));
  }
  async history() { const d = await this.db; return d ? new Promise((ok, no) => { const q = d.transaction('history').objectStore('history').getAll(); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }) : []; }
  async #load() {
    if (globalThis.indexedDB && this.storeName) this.db = this.#open();
    this.db?.then((d) => { if (d) this.#prune(d); }).catch((x) => console.warn('stance service: history not cleaned up', x)); // (nobody waits for it)
    const kept = this.db ? await this.#stored() : [];
    for (const a of kept) this.memory.set(a.key, { ...a, result: freeze(a.result) });
    for (const s of this.saved) { // (after the storage: the file counts when both have the answer)
      const f = typeof s === 'string' ? await fetch(s).then((r) => (r.ok ? r.json() : null)).catch(() => null) : s;
      if (!f) { console.warn('stance service: no file', s); continue; }
      for (const a of f.answers) if (this.#fits(a)) this.memory.set(a.key, { ...a, result: freeze(a.result) });
    }
  }
  #open() {
    return new Promise((ok) => {
      const q = indexedDB.open(this.storeName, 2), none = () => ok(null); setTimeout(none, STORE_WAIT);
      q.onupgradeneeded = () => { for (const s of ['answers', 'history']) if (!q.result.objectStoreNames.contains(s)) q.result.createObjectStore(s, { keyPath: 'key' }); };
      q.onsuccess = () => ok(q.result); q.onerror = none; q.onblocked = none; // (private window, no room: then without)
    });
  }
  // The history has a limit: entries of another version go, and of the rest the oldest above historyMax
  #prune(d) {
    const store = d.transaction('history', 'readwrite').objectStore('history'), q = store.openCursor(), kept = [];
    q.onsuccess = () => {
      const c = q.result;
      if (c) { if (this.kinds[c.value.kind]?.version !== c.value.version) c.delete(); else kept.push([c.value.at || '', c.primaryKey]); c.continue(); return; }
      kept.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      for (const [, key] of kept.slice(0, Math.max(0, kept.length - this.historyMax))) store.delete(key);
    };
  }
  // The answers for this wall; those of another version are thrown away (they can never be used again)
  async #stored() {
    const d = await this.db; if (!d) return [];
    return new Promise((ok) => {
      const out = [], q = d.transaction('answers', 'readwrite').objectStore('answers').openCursor(); q.onerror = () => ok(out);
      q.onsuccess = () => { const c = q.result; if (!c) { ok(out); return; } if (this.#fits(c.value)) out.push(c.value); else if (this.kinds[c.value.kind]?.version !== c.value.version) c.delete(); c.continue(); };
    });
  }
}
