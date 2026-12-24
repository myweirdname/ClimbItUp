// Step 1, part 2: tests of moves that were not computed beforehand (src/freeMoves.js).
//
//   Node:     node --no-deprecation tools/freeMovesTest.js quick                              which clicks from the stances of a problem are refused at once, and what is looked at ahead (seconds)
//             node --no-deprecation tools/freeMovesTest.js lf:25,lh:26 --workers=2 --save=plan/free.json     real questions from the start of vert-1, one after the other, with the time of every
//               part (minutes to hours). cpu = processor time of the workers, so not the waiting on a busy machine. --then: every next one from where the last one ended · --passive= · --problem=
//             node --no-deprecation tools/freeMovesTest.js profile                            processor time of single search tasks (about a minute)
//             node --no-deprecation tools/freeMovesTest.js count                              how many stances and paths there are when everything on a problem were computed beforehand
//             Input: plan/hall.json (tools/hallData.js). A saved file is used again: only what is missing is computed
//   Browser:  (?wall=hall&problem=vert-1&body=new&ahead=0&workers=2)   T = await import('/tools/freeMovesTest.js')
//             T.fast()                                    thinking, cancelling, resetting, too far (seconds; nothing is computed to the end)
//             T.faults()                                  the same click again, another route, problems without moves, an error in a frame (seconds; window in view)
//             T.stopping()                                what she thinks about on screen; Escape, right click and the button stop it (seconds)
//             T.lights()                                  what lights up: certainly possible, not known, certainly impossible; a "no" of the search is none of the last (at once)
//             T.queue([['lf', 'g'], ['lh', 'f']], { port })   several clicks, saved after every one
//             T.speed([1, 5, 8, 10, 11])                  poses per second with that many workers, and the longest pause of the picture (half a minute each)
//             T.round({ port })                           the waiting times that count: only on a quiet computer, window in view, address ?wall=hall&problem=vert-1&body=new&ahead=0&fresh=1
//                                                         (no workers= : the number the game chooses). First T.speed, then a foot, a hand and a long "no"
//             T.click('lf', 'g')                          a real click, as a player: → rows of { t, text } and how long it took; also in window._free while it runs
const NODE = typeof process !== 'undefined' && !!process.versions?.node, LIMBS = ['lh', 'rh', 'lf', 'rf'];

// ---------- Node ----------
if (NODE) {
  const { registerHooks } = await import('node:module'), fs = await import('node:fs'), { isMainThread, parentPort, workerData, Worker } = await import('node:worker_threads');
  const own = fs.readFileSync(new URL('./situationTest.js', import.meta.url), 'utf8'), stub = new Function(`${own.slice(own.indexOf('function stubThree'), own.indexOf('if (NODE)'))}; return stubThree();`)();
  registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.startsWith('https://cdn.jsdelivr.net/npm/three@') ? { url: stub, shortCircuit: true } : next(spec, ctx)) });
  if (!isMainThread) { // = a browser worker
    const wait = []; let on = null;
    globalThis.self = { location: { search: new URL(workerData).search }, postMessage: (m) => parentPort.postMessage({ ...m, cpu: process.threadCpuUsage() }), set onmessage(f) { on = f; wait.splice(0).forEach((data) => f({ data })); } };
    parentPort.on('message', (data) => (on ? on({ data }) : wait.push(data))); import(workerData);
  } else await main(fs, Worker);
}
async function main(fs, Worker) {
  const { FreeMoves } = await import('../src/freeMoves.js'), { openWall } = await import('../src/stanceWall.js'), { hash } = await import('../src/situation.js'), { SHAPE } = await import('../src/thickness.js'), { COST_VERSION } = await import('../src/stanceCost.js'), os = await import('node:os');
  os.setPriority(0, 19); // (lowest: other programs go first)
  const opt = { workers: '2', save: '', passive: 'measured', problem: 'vert-1', hall: 'plan/hall.json' }, [what = 'quick'] = process.argv.slice(2).filter((a) => !a.startsWith('--')); for (const a of process.argv.slice(2)) { const m = /^--(\w+)(?:=(.*))?$/.exec(a); if (m) opt[m[1]] = m[2] ?? true; }
  const H = JSON.parse(fs.readFileSync(opt.hall)), p = H.problems.find((q) => q.id === opt.problem), set = JSON.parse(fs.readFileSync(`src/hall/moves/${opt.problem}.${opt.passive}.json`)), names = Object.fromEntries(H.problems.flatMap((q) => Object.entries(q.names))); H.body.shape = SHAPE[H.body.key] || null;
  const log = (...a) => console.log(new Date().toLocaleTimeString('en-GB'), ...a), t0 = performance.now(), work = new Map(), jobs = new Map();
  // every worker message tells how much processor time its thread has used: the difference belongs to the job of that task
  const spawn = (url) => {
    const w = new Worker(new URL(import.meta.url), { workerData: String(url) }), last = { cpu: 0, job: 0 }, out = { terminate: () => w.terminate(), onmessage: null, onerror: null, postMessage: (m) => { if (m.type === 'job') jobs.set(m.id, m.job); if (m.type === 'task') last.job = m.job; w.postMessage(m); } };
    w.on('message', ({ cpu, ...data }) => { if (data.beat) { out.onmessage?.({ data }); return; } const all = (cpu.user + cpu.system) / 1e6, q = work.get(last.job) || { cpu: 0, tasks: 0 }; if ('id' in data) { q.cpu += all - last.cpu; q.tasks++; work.set(last.job, q); } last.cpu = all; out.onmessage?.({ data }); }); w.on('error', (e) => out.onerror?.({ message: String(e.stack || e) })); return out;
  };
  const shape = openWall(H.wall), saved = opt.save && fs.existsSync(opt.save) ? [JSON.parse(fs.readFileSync(opt.save))] : [], groups = Object.fromEntries(H.problems.flatMap((q) => Object.keys(q.names).map((h) => [h, q.id])));
  // what else a computation found (stanceJobs.js note): next to the answers, in <save>.notes, one line each. The browser keeps the same in its storage (history())
  const { KINDS } = await import('../src/stanceJobs.js'), noted = Object.fromEntries(Object.entries(KINDS).map(([k, kind]) => [k, { ...kind, plan: (job, ctx, run) => kind.plan(job, ctx, run, (note) => { if (opt.save) fs.appendFileSync(opt.save + '.notes', JSON.stringify({ kind: k, version: kind.version, wall: H.wallId, job, note }) + '\n'); }) }]));
  const M = new FreeMoves([set], opt.passive, { workers: +opt.workers, look: false, service: { store: null, saved, spawn, jobs: { KINDS: noted } } }); M.open({ body: H.body, grips: H.grips, frame: p.frame, floor: H.floor, shape, wallId: H.wallId, groups });
  if (what === 'quick') {
    let on = p.start, sum = [0, 0]; for (const [k, [n, h]] of [...p.beta, [null, null]].entries()) {
      const open = [], no = []; for (const q of LIMBS) for (const g of Object.values(H.grips)) { const s = M.quick(on, q, g.id); (s.state === 'no' ? no : open).push(`${q}:${names[g.id] || g.id}`); }
      sum[0] += open.length; sum[1] += no.length; const mine = open.filter((x) => x.includes(p.id + '/')); log(`stance ${k}: refused at once ${no.length}, to compute ${open.length}, of which ${mine.length} on this problem: ${mine.map((x) => x.replace(p.id + '/', '')).join(' ')} | ahead ${M.likely({ on }).map((q) => `${q.limb}:${names[q.hold].split('/')[1]}`).join(' ')}`); if (n) on = { ...on, [n]: h };
    }
    log('together', sum); process.exit(0);
  }
  if (what === 'profile') { // processor time of single tasks (about a minute): how long a whole search takes = tasks × this
    const { pathSituations, makeSituation } = await import('../src/situation.js'), cpu = () => { const u = process.threadCpuUsage(); return (u.user + u.system) / 1e6; }, at = { frame: p.frame, floor: H.floor };
    const { R, G } = pathSituations(H.body, H.grips, p.start, { n: 'lf', hold: 25 }, at), B = makeSituation(H.body, H.grips, { ...p.start, lf: 25 }, at);
    for (const [name, role, situation] of [['R', 'R', R], ['G', 'G', G], ['rest', 'rest', B]]) {
      const job = { kind: 'stance', situation, role, passive: opt.passive }, pb = KINDS.stance.open(job, shape), t = [], n = []; let v = null; const one = (part) => { const c = cpu(), r = KINDS.stance.task(pb, { do: 'part', part }); t.push(cpu() - c); n.push(r.evals); return r; };
      for (let k = 0; k < 8; k++) { const r = one({ do: 'start', seed: 1, k }); if (r.ok) v ||= r.v; } const a = t.length; if (v) for (let k = 0; k < 4; k++) one({ do: 'jump', seed: 1, k, v }); const avg = (l) => l.reduce((x, y) => x + y, 0) / l.length;
      log(`${name}: a start ${avg(t.slice(0, a)).toFixed(2)} s cpu (${Math.min(...t.slice(0, a)).toFixed(2)}–${Math.max(...t.slice(0, a)).toFixed(2)}), ${avg(n.slice(0, a)).toFixed(0)} poses; a jump ${v ? avg(t.slice(a)).toFixed(2) : '–'} s; ${(1000 * avg(t) / avg(n)).toFixed(3)} ms a pose`);
    }
    process.exit(0);
  }
  if (what === 'count') { // how much there is to compute beforehand: every stance on the holds of this problem that can be reached from the start, as far as the length rule knows
    const ids = Object.keys(p.names).map(Number), y = (h) => H.grips[h].pos[1], x = (h) => H.grips[h].pos[0], key = (o) => LIMBS.map((n) => o[n]).join(), start = p.start;
    const sane = (o) => Math.min(y(o.lh), y(o.rh)) > Math.max(y(o.lf), y(o.rf)) && x(o.lh) <= x(o.rh) + 0.05 && x(o.lf) <= x(o.rf) + 0.05; // hands above the feet, nothing crossed by more than 5 cm [assumption]
    for (const [name, ok] of [['every move', () => true], ['hands above feet, not crossed', (o) => sane(o)], ['the same, only upwards', (o, n, q) => sane(o) && y(o[n]) > y(q)], ['the same, at most two holds higher for that limb', (o, n, q) => sane(o) && y(o[n]) > y(q) && ids.filter((h) => y(h) > y(q) && y(h) < y(o[n]) && Math.sign(x(h)) === Math.sign(x(o[n]))).length < 2]]) {
      const seen = new Map([[key(start), start]]), todo = [start]; let moves = 0;
      while (todo.length) { const on = todo.pop(); for (const n of LIMBS) for (const h of ids) { const o = { ...on, [n]: h }; if (h === on[n] || M.quick(on, n, h).state === 'no' || !M.rules.fits(o) || !ok(o, n, on[n])) continue; moves++; if (!seen.has(key(o))) { seen.set(key(o), o); todo.push(o); } } }
      log(`${name}: ${seen.size} rest stances, ${moves} moves = ${seen.size + 2 * moves} stances to search and ${moves} paths`);
    }
    { // from the stances of the fixed moves: one step aside; and everything the looking ahead would ever propose, step after step
      const on = [p.start]; for (const [n, h] of p.beta) on.push({ ...on.at(-1), [n]: h }); let one = 0; const ends = new Set(); for (const o of on) for (const n of LIMBS) for (const h of ids) { const q = { ...o, [n]: h }; if (h !== o[n] && M.quick(o, n, h).state !== 'no' && sane(q) && y(h) > y(o[n])) { one++; ends.add(key(q)); } }
      log(`one upward step aside from the ${on.length} stances of the fixed moves: ${ends.size} rest stances, ${one} moves`);
      const seen = new Map([[key(start), start]]), todo = [start]; let moves = 0; while (todo.length) { const o = todo.pop(); for (const { limb, hold } of M.likely({ on: o })) { const q = { ...o, [limb]: hold }; if (!sane(q)) continue; moves++; if (!seen.has(key(q))) { seen.set(key(q), q); todo.push(q); } } }
      log(`always one of the nearest higher holds: ${seen.size} rest stances, ${moves} moves`);
    }
    process.exit(0);
  }
  log('cost', COST_VERSION, opt.passive, 'workers', opt.workers, 'known', saved[0]?.answers.length || 0); let rest = M.start(p.start), kept = M.service.memory.size;
  const keep = () => { if (!opt.save || M.service.memory.size === kept) return; kept = M.service.memory.size; fs.writeFileSync(opt.save + '.tmp', JSON.stringify(M.service.export())); fs.renameSync(opt.save + '.tmp', opt.save); }; // (an interrupted run loses only what was not finished)
  for (const q of what.split(',')) {
    const [n, h] = q.split(':'), hold = +h, start = performance.now(), sec = () => ((performance.now() - start) / 1000).toFixed(1), known = new Set(M.service.memory.keys()); let text = '';
    const tick = setInterval(() => { keep(); const now = M.thought().replace(/ \d+:\d\d/, ''); if (now !== text) { text = now; log(`   ${sec()} s: ${text}`); } }, 100), a = await M.request(rest, n, hold); clearInterval(tick);
    log(`${n} → ${names[h]}: ${a.ok ? `yes${a.drop ? ', first ' + a.drop + ' off' : ''}, ${a.steps.map((s) => s.time.at(-1).toFixed(2) + ' s').join(' + ')} long` : `no (${a.why}) ${a.text}`}; ${sec()} s, check number ${hash(JSON.stringify(a))}`);
    for (const [id, w] of work) { const j = jobs.get(id); log(`      ${j.kind} ${j.role || j.limb} ${Object.entries(j.situation?.limbs || j.before.limbs).length} limbs: ${w.cpu.toFixed(0)} s cpu, ${w.tasks} tasks`); } work.clear();
    for (const [k, x] of M.service.memory) if (!known.has(k)) log(`      ${k.split('|').slice(-2)[0].slice(0, 6)} ${k.slice(-8)}: ok ${x.result.ok} cost ${(x.result.cost ?? x.result.J)?.toFixed?.(4)} seeds ${JSON.stringify(x.result.seeds)} agree ${x.result.agree} evals ${x.result.evals ?? ''} ${x.result.ok ? '' : (x.result.blocked || [])}`);
    keep(); if (opt.then && a.ok) rest = a.end;
  }
  log('done', ((performance.now() - t0) / 60000).toFixed(1), 'min'); process.exit(0);
}

// ---------- browser ----------
const RATE = 60, still = { x: 0, y: 0 }, game = () => window.game, holdOf = (name) => game().wall.holds.find((h) => h.displayName === name || h.displayName === `${game().wall.problem.id}/${name}`);
const tidy = (x) => Math.round(x * 1e9) / 1e9, bones = (c) => LIMBS.flatMap((n) => c.B[n].slice(0, 3)).concat([c.B.hips, c.B.head]).map((b) => { const p = b.getWorldPosition(c.hip.clone()); return [p.x, p.y, p.z].map(tidy); });
const state = (c) => JSON.stringify([c.phase, c.rest?.key, LIMBS.map((n) => c.limbs[n].hold?.id ?? null), bones(c)]);

// Everything around the computing: nothing here takes long
export async function fast() {
  await game().climber.loading;
  const { climber: c, wall } = game(), M = c.moves, red = [], no = (bad, t) => { if (bad) red.push(t); }, run = (s) => { for (let t = 0; t < s; t += 1 / RATE) c.update(1 / RATE, still); }, turn = () => new Promise((ok) => { const m = new MessageChannel(); m.port1.onmessage = () => ok(); m.port2.postMessage(0); });
  c.reset(wall.start); const fresh = state(c), free = holdOf('g'), other = holdOf('f'), [n0, h0] = wall.betaFor()[0], svc = M.service, busy = () => svc.work.size;
  no(!c.startMove('lf', free).ok || c.phase !== 'thinks', 'an unknown hold does not make her think'); await turn(); run(0.1); no(!/^Thinking/.test(c.thinkingAbout?.text), `no "Thinking": ${c.thinkingAbout?.text}`); no(!busy(), 'nothing is asked of the service'); no(JSON.stringify(JSON.parse(state(c)).slice(1)) !== JSON.stringify(JSON.parse(fresh).slice(1)), 'she moves while she thinks');
  const keys = [...svc.work.keys()]; no(!c.startMove('lh', other).ok, 'another click is refused'); await turn(); no([...svc.work.keys()].some((k) => keys.includes(k)), 'the first question still runs after another click'); no(c.next?.hold !== other, 'the second click did not replace the first');
  no(!c.startMove(n0, h0).ok || c.phase !== 'moves', 'a saved move does not go at once while something is computed'); await turn(); no(busy(), 'the question still runs after a click on a saved move'); while (c.move) c.update(1 / RATE, still);
  c.reset(wall.start); c.startMove('lf', free); await turn(); c.reset(wall.start); await turn(); no(busy(), 'the question still runs after a reset'); no(state(c) !== fresh, 'reset while thinking does not give the start stance');
  const far = wall.holds.find((h) => c.check('lh', h).reason === 'Too far from your other holds'); no(!far || c.startMove('lh', far).ok || state(c) !== fresh || busy(), 'too far: not refused at once');
  // looking ahead: after everything the player waits for; from the stance she is going to as soon as she moves; stops at a reset
  const look = M.look; try {
    M.look = true; c.reset(wall.start); await turn(); const first = [...svc.work.values()].map((e) => [e.key, e.prio]); no(!first.length || first.some((e) => e[1] < 5), 'looking ahead does not run, or not last');
    c.startMove('lf', far && holdOf('i')); await turn(); no(![...svc.work.values()].some((e) => e.prio <= 0), 'a click while looking ahead does not go first'); c.startMove(n0, h0); await turn(); no(!busy() || [...svc.work.keys()].some((k) => first.some((e) => e[0] === k)), 'does not look ahead from the stance she is going to');
  } finally { M.look = look; c.reset(wall.start); } await turn(); no(busy(), 'looking ahead goes on after a reset');
  c.reset(wall.start); return { ok: !red.length, red };
}

// The faults a player can run into: the same click again, an error in a frame, a problem without computed moves, a hold of another route. Seconds; nothing is computed to the end
export async function faults() {
  await game().climber.loading;
  const G = game(), { climber: c, wall } = G, M = c.moves, red = [], no = (bad, t) => { if (bad) red.push(t); }, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), own = wall.problem.id, asked = () => M.log?.length ?? 0;
  // three clicks on the same hold = one computation, also with another limb chosen by itself
  c.reset(wall.start); const hold = holdOf('g'), n = asked(); c.startMove(c.autoPick(hold) || 'lf', hold); const q = c.next, limb = q?.limb;
  for (let k = 0; k < 2; k++) { await wait(100); c.startMove(c.autoPick(hold) || 'lf', hold); }
  no(asked() - n !== 1 || c.next !== q || c.next?.limb !== limb, `three clicks on one hold: ${asked() - n} computations`);
  // a hold of another route can be chosen like any other hold: it is computed
  c.reset(wall.start); const other = holdOf('vert-2/f'), m = asked(), res = c.startMove('lf', other);
  no(!res.ok || asked() !== m + 1 || c.phase !== 'thinks', `a hold of another route is not computed: ${res.reason}`);
  // every problem without computed moves: she is visible, stands outside the wall, and the message says why
  const without = [];
  for (const p of wall.problems.filter((p) => p.id !== own)) {
    G.problem(p.id); await wait(0); if (c.rest) continue; without.push(p.id); c.update(1 / RATE, still);
    const deep = LIMBS.flatMap((l) => c.B[l].slice(0, 3)).concat([c.B.hips, c.B.head]).map((b) => b.getWorldPosition(c.hip.clone())).filter((x) => wall.shape.dist(x) < 0.03 || x.y < wall.floor - 0.03);
    no(!c.character.visible, `${p.id}: invisible`); no(deep.length, `${p.id}: ${deep.length} joints in the wall or the pad`); no(!c.noStart || !document.getElementById('msg').textContent.includes(c.noStart.replace(/ \d+ s$/, '')), `${p.id}: no message`); // (without the seconds, that go on)
    no(c.startMove('lh', p.start.lh).ok, `${p.id}: a move is accepted`);
  }
  G.problem(own); c.update(1 / RATE, still); no(!c.rest || !c.character.visible || document.getElementById('msg').textContent, 'back on the first problem: not as before');
  // an error in a frame: the loop goes on, shown and logged once
  const update = c.update, error = console.error; let calls = 0, logged = 0; console.error = () => logged++;
  c.update = function (...a) { if (++calls <= 3) throw new Error('test fault'); return update.apply(this, a); };
  try { await wait(600); } finally { c.update = update; console.error = error; }
  const shown = document.getElementById('gameError');
  no(calls <= 3, `after an error in a frame the loop stops (${calls} frames${document.hidden ? '; the window has to be in view' : ''})`); no(logged !== 1, `three equal errors: logged ${logged} times`); no(!shown?.textContent.includes('test fault'), 'the error is not shown');
  if (shown) shown.style.display = 'none'; G.frameErrors?.splice(0); c.reset(wall.start);
  return { ok: !red.length, red, problemsWithoutMoves: without.length };
}

// The light of a hold. A "no" of the search is no proof: weak like a hold that is not known, not red, its own message, and it only counts for exactly the stance that was searched from
export async function lights() {
  await game().climber.loading;
  const { moveName } = await import('../src/plannedMoves.js'), { climber: c, wall } = game(), M = c.moves, red = [], no = (bad, t) => { if (bad) red.push(t); }, asked = () => M.log.length; c.reset(wall.start);
  const [n0, sure] = wall.betaFor()[0], open = holdOf('vert-2/f'), far = wall.holds.find((h) => LIMBS.every((n) => M.quick(c.rest.on, n, h.id).why === 'length')), mine = c.limbs.rh.hold, at = (n, h, over = false) => c.tint(n, h, over);
  const yes = at(n0, sure), maybe = at('lf', open);
  no(!yes?.ok || !maybe?.ok || !(yes.light > 2 * maybe.light), `possible (${yes?.light}) is not clearly brighter than not known (${maybe?.light})`); no(!(maybe?.light >= 0.15), 'not known is hardly visible');
  for (const [n, h, why] of [['lf', far, 'too far'], ['lf', mine, 'a foot on the hold of a hand']]) { no(at(n, h), `${why}: lights up`); no(at(n, h, true)?.ok !== false, `${why}: not red when pointed at`); no(c.startMove(n, h).ok, `${why}: accepted`); }
  // the search found nothing from this stance (pretended)
  const name = moveName(c.rest, 'lf', open.id), stance = c.rest; M.moves.set(name, { ok: false, why: 'stance', text: "Can't find a way to hold that (no balance)", blocked: [] });
  try {
    const n = asked(), said = c.startMove('lf', open); no(at('lf', open)?.light !== maybe.light || !at('lf', open, true)?.ok, 'a "no" of the search looks impossible');
    no(said.ok || said.reason !== 'Not found from this stance (no balance)', `a "no" of the search says: ${said.reason}`); no(asked() !== n, 'the same search is done again'); no(c.check('lf', open).ok, 'the game chooses a limb that was tried already');
    c.rest = { ...stance, v: stance.v.map((x, i) => (i ? x : x + 0.01)) }; no(c.judge('lf', open).tried || c.judge('lf', open).ok !== null, 'the "no" also counts for another stance on the same holds');
  } finally { M.moves.delete(name); c.reset(wall.start); }
  return { ok: !red.length, red, light: { possible: yes?.light, notKnown: maybe?.light } };
}

// Stopping a computation: the screen says what she is thinking about and how to stop; Escape, a right click and the button stop it and nothing has changed. Seconds
export async function stopping() {
  await game().climber.loading;
  const G = game(), { climber: c, wall } = G, M = c.moves, red = [], no = (bad, t) => { if (bad) red.push(t); }, wait = () => new Promise((ok) => setTimeout(ok, 100));
  const canvas = document.querySelector('#app canvas'), panel = () => document.getElementById('thinking'), shown = () => !!panel() && panel().style.display !== 'none';
  const key = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  const mouse = (type, x, button = 2) => canvas.dispatchEvent(new PointerEvent(type, { button, pointerType: 'mouse', pointerId: 1, clientX: x, clientY: 300, bubbles: true }));
  const rightClick = () => { mouse('pointerdown', 300); mouse('pointerup', 300); };
  const other = holdOf('vert-2/f'), ask = () => { c.reset(wall.start); c.startMove('lf', other); G.showThinking?.(); };
  c.reset(wall.start); const fresh = state(c);
  ask(); const said = shown() ? panel().textContent : '';
  no(!said.includes('Diagonal to the right') || !said.includes('hold f') || !said.includes('left foot'), `the screen does not say what she thinks about: "${said}"`);
  no(!/Esc/.test(said) || !panel()?.querySelector('button'), 'the screen does not say how to stop, or there is no button');
  for (const [name, stop] of [['Escape', key], ['right click', rightClick], ['button', () => panel()?.querySelector('button').click()]]) {
    ask(); stop(); await wait(); G.showThinking?.();
    no(c.phase !== 'rest' || c.thinkingAbout, `${name} does not stop the computation`); no(M.service.work.size, `${name}: the search still runs`); no(state(c) !== fresh, `${name}: something changed`); no(shown(), `${name}: the panel stays`);
  }
  // after 90 s she says that it is a hard one and how to stop, and goes on (the clock of the question is put back, nobody waits here)
  ask(); no(/hard move/.test(panel().textContent), 'says at once that it is a hard move'); M.asked.since -= 91000; G.showThinking?.(); no(!/hard move.*stop/.test(panel().textContent), 'after 90 s: not a word about a hard move'); no(!M.service.work.size || !c.thinkingAbout, 'after 90 s: the search has stopped');
  ask(); mouse('pointerdown', 300); mouse('pointermove', 420); mouse('pointerup', 420); no(c.phase !== 'thinks', 'turning the camera (right drag) stops the computation');
  // the next click works at once, and Escape without a computation changes nothing
  const [n0, h0] = wall.betaFor()[0]; key(); await wait(); no(!c.startMove(n0, h0).ok || c.phase !== 'moves', 'a saved move does not go at once after stopping'); key(); no(c.phase !== 'moves', 'Escape stops a movement');
  // thinking about the next move while she moves: stopped, the movement goes on
  c.startMove('lf', other); G.showThinking?.(); no(!shown(), 'no panel while computing during a move'); key(); no(c.next || c.phase !== 'moves', 'during a move: the computation is not stopped, or the movement is');
  c.reset(wall.start); G.showThinking?.(); return { ok: !red.length, red };
}

// A real click: how long until "she can hold it", until the stances are there, until she moves; then every frame of the movement measured as in plannedTest.js
export async function click(limb, name, { then = false } = {}) {
  await game().climber.loading; const { measure, LIMITS } = await import('./plannedTest.js'), { hash } = await import('../src/situation.js'), { climber: c, wall } = game(); if (!then) c.reset(wall.start); const hold = holdOf(name), rows = [], out = (window._free = { limb, name, rows, red: [], done: false }), t0 = performance.now(), from = c.rest, before = JSON.parse(state(c));
  const known = !!c.moves.get(c.rest, limb, hold.id), r = c.startMove(limb, hold); if (!r.ok) return Object.assign(out, { done: true, refused: r.reason, ms: performance.now() - t0 });
  let text = '', slow = 0, last = performance.now(), frames = 0; Object.assign(out, { known });
  let drawn = performance.now(); const draw = () => { drawn = performance.now(); if (!out.done) requestAnimationFrame(draw); }; requestAnimationFrame(draw);
  await new Promise((ok) => { const tick = () => { // (the loop of the page itself goes on; this only looks)
    const now = performance.now(); slow = Math.max(slow, now - last); last = now; frames++; const s = c.thinking ? c.moves.thought().replace(/ \d+:\d\d/, '') : ''; if (s !== text) { text = s; rows.push({ t: Math.round((now - t0) / 100) / 10, text: s || '—' }); }
    if (now - drawn > 500 && c.thinking) c.update(1 / RATE, still); if (c.thinking) setTimeout(tick, 16); else ok(); }; tick(); }); // (a page out of view has no loop of its own, also when document.hidden says it is in view)
  Object.assign(out, { line: c.moves.times?.(c.moves.log.at(-1), () => name), wait: Math.round((performance.now() - t0) / 100) / 10, longestPause: Math.round(slow), frames });
  const a = c.moves.get(from, limb, hold.id); if (!a?.ok) { const now = JSON.parse(state(c)); if (JSON.stringify(now.slice(1)) !== JSON.stringify(before.slice(1))) out.red.push('a "no" changed something'); return Object.assign(out, { done: true, no: a, notice: document.getElementById('toast').textContent}); }
  return Object.assign(out, playOut(limb, hold, from, measure, LIMITS, hash), { done: true });
}
// She stands in a given rest stance
function standIn(c, rest) {
  c.reset(game().wall.start); for (const n of LIMBS) { const l = c.limbs[n], h = c.byId.get(rest.on[n]) || null; l.hold = h; l.move = null; } c.rest = rest; c.stand = c.poseOf(rest); c.update(1e-6, still);
}
// The movement from the stance before it, frame by frame, twice. moves = what happened: a foot that comes off first is a movement of its own
function playOut(limb, hold, rest, measure, LIMITS, hash) {
  const { climber: c } = game(), red = [], most = {}, traces = [], moves = [];
  for (let k = 0; k < 2; k++) {
    standIn(c, rest); if (!c.startMove(limb, hold).ok) { red.push('a known move is refused'); break; } const trace = []; let n = 0, now = null; if (c.phase === 'rest') red.push('a known move does not go at once'); c.update(1e-6, still);
    while ((c.move || c.queue.length) && n++ < 40 * RATE) { if (!k && c.move && c.move !== now) { now = c.move; moves.push(`${now.limb} → ${now.hold?.displayName ?? 'off'} ${now.end.toFixed(2)} s`); } c.update(1 / RATE, still); const q = measure(c); trace.push(bones(c)); for (const m of Object.keys(LIMITS)) if (q[m] > (most[m] ?? -1)) { most[m] = q[m]; most[m + 'At'] = q[m + 'At']; } }
    traces.push(hash(JSON.stringify(trace))); if (!k) most.seconds = Math.round(100 * n / RATE) / 100; if (c.limbs[limb].hold !== hold) red.push('did not arrive');
  }
  if (traces[0] !== traces[1]) red.push('the second time not the same movement'); for (const [m, x] of Object.entries(LIMITS)) if (most[m] > x) red.push(`${m} ${most[m]} ${most[m + 'At'] || ''}`);
  return { red, most, moves, trace: traces[0], v: c.rest.v };
}
// Several clicks one after the other: [limb, hold, true = from where the last one ended]. port: a small server that saves the rows (POST /save?name=), after every click
export async function queue(list, { port = 0, name = 'free-clicks' } = {}) {
  const all = (window._all = []);
  for (const [limb, hold, then] of list) {
    let r; try { r = await click(limb, hold, { then }); } catch (e) { r = { limb, name: hold, error: String(e.stack || e) }; } const s = game().climber.moves.service;
    all.push({ ...r, workers: s.slots.length, answers: s.export().answers.length, count: { ...s.count } }); if (port) await fetch(`http://127.0.0.1:${port}/save?name=${name}.json`, { method: 'POST', body: JSON.stringify(all) }).catch((e) => console.warn(e));
  }
  return all;
}
// How many poses a second the workers try together. The same work for every number: the stances of one foot move, thrown away afterwards. One worker alone tells whether the computer is quiet
export async function speed(list = [1, 5, 8, 10, 11], { warm = 6, seconds = 20 } = {}) {
  await game().climber.loading; const { StanceService } = await import('../src/stanceService.js'), { pathSituations, makeSituation } = await import('../src/situation.js'), { climber: c } = game(), M = c.moves, { body, grips, frame, floor } = M.rules, at = { frame, floor }, wait = (s) => new Promise((ok) => setTimeout(ok, 1000 * s)), rows = (window._speed = []);
  c.reset(game().wall.start); const hold = holdOf('g').id, on = c.rest.on, { R, G } = pathSituations(body, grips, on, { n: 'lf', hold }, at), B = makeSituation(body, grips, { ...on, lf: hold }, at);
  for (const workers of list) {
    const s = new StanceService({ wall: M.service.wall, workers, store: null }); await s.ready; for (const [situation, role] of [[R, 'R'], [G, 'G'], [B, 'rest']]) s.request({ kind: 'stance', situation, role, passive: M.passive });
    await wait(warm); let slow = 0, frames = 0, last = performance.now(), go = true; const tick = (now) => { slow = Math.max(slow, now - last); last = now; frames++; if (go) requestAnimationFrame(tick); }; requestAnimationFrame((now) => { last = now; requestAnimationFrame(tick); });
    const n = s.startTally(), t0 = performance.now(); await wait(seconds); const t = (performance.now() - t0) / 1000; go = false; rows.push({ workers, posesPerSecond: Math.round(n.evals / t), msPerPose: Math.round(1000 * n.ms / n.evals) / 1000, longestFrame: Math.round(slow), framesPerSecond: Math.round(frames / t), hidden: document.hidden }); s.stop(); await wait(1);
  }
  return rows;
}
export async function round({ port = 0, name = 'free-round', list = [['lf', 'g'], ['lh', 'f'], ['lh', 'vert-2/h']] } = {}) {
  if (!(await Promise.race([new Promise((ok) => requestAnimationFrame(() => ok(true))), new Promise((ok) => setTimeout(ok, 2000))]))) throw new Error('the window has to be in view'); await game().climber.loading; const M = game().climber.moves; if (M.look || M.service.storeName) throw new Error('open the page with &ahead=0&fresh=1');
  const rows = await speed(), save = (o) => port && fetch(`http://127.0.0.1:${port}/save?name=${name}-speed.json`, { method: 'POST', body: JSON.stringify(o) }).catch((e) => console.warn(e)); await save(rows);
  return { speed: rows, cores: navigator.hardwareConcurrency, clicks: await queue(list, { port, name }) };
}
