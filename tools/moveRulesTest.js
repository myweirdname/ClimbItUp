// Step 1, building step 3: tests of the move rules (src/moveRules.js).
//
//   node tools/moveRulesTest.js                              rules with a stand-in service, the length rule, timing (seconds)
//   node tools/moveRulesTest.js bounds <situations.json>     the radii of the length rule against random and saved stances
//   node tools/moveRulesTest.js table <situations.json> <out folder> [workers] [minutes]
//        96 random moves from the stances #1, #3, #5 and #7: the length rule against what the body can really do (the full search of the stance
//        service; hours). Every answer is saved: run it again with the same folder to go on. The result is <out>/table.txt, also while it runs.
//   situations.json = a saved input, not in the repository: the situations of 24 stances in the hall
const NODE = typeof process !== 'undefined' && !!process.versions?.node;
if (NODE) {
  const { registerHooks } = await import('node:module'), fs = await import('node:fs');
  const own = fs.readFileSync(new URL('./situationTest.js', import.meta.url), 'utf8'), stub = new Function(`${own.slice(own.indexOf('function stubThree'), own.indexOf('if (NODE)'))}; return stubThree();`)();
  registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.startsWith('https://cdn.jsdelivr.net/npm/three@') ? { url: stub, shortCircuit: true } : next(spec, ctx)) });
  const { isMainThread, parentPort, workerData } = await import('node:worker_threads');
  if (!isMainThread) { // = a browser worker (as stanceServiceTest.js)
    const wait = []; let on = null;
    globalThis.self = { location: { search: new URL(workerData).search }, postMessage: (m) => parentPort.postMessage(m), set onmessage(f) { on = f; wait.splice(0).forEach((data) => f({ data })); } };
    parentPort.on('message', (data) => (on ? on({ data }) : wait.push(data)));
    import(workerData); // (not awaited)
  }
}
const THREE = await import('three');
const { MoveRules, senseCheck, inReach, lengthOk, reachRadii, reasonText, TEXT } = await import('../src/moveRules.js');
const { canon, wallKey } = await import('../src/situation.js');
const { stancePose } = await import('../src/stancePose.js');
const { makeProblem } = await import('../src/stanceCost.js');
const { makeRng } = await import('../src/stanceSearch.js');
const { unionShape } = await import('../src/hall/hallShape.js');
const { SHAPE } = await import('../src/thickness.js');
const { add, sub, mul, dot, len } = await import('../src/body/mass.js');

const LIMBS = ['lh', 'rh', 'lf', 'rf'];
function report() {
  let bad = 0;
  return { say: (ok, text) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${text}`); }, info: (text) => console.log(`      ${text}`), done: () => { console.log(bad ? `${bad} FAILED` : 'all green'); return bad; } };
}

// ---------- a made-up body and holds ----------
const BODY = { key: 'ErikaArcher.glb', sex: 'female', arm: { lh: [0.28, 0.27], rh: [0.28, 0.27] }, leg: { lf: [0.43, 0.42], rf: [0.43, 0.42] }, foot: 0.14, shape: null, zero: { lf: { krot: 0, dorsi: 0, fyaw: 0 }, rf: { krot: 0, dorsi: 0, fyaw: 0 } },
  thick: { torso: 0.11, chest: 0.12, head: 0.1, upperArm: [0.05, 0.04], forearm: [0.04, 0.03], thigh: [0.08, 0.05], shin: [0.05, 0.03] },
  torso: { hip: { l: [-0.09, -0.07, 0], r: [0.09, -0.07, 0] }, sh: { l: [-0.17, 0.42, 0], r: [0.17, 0.42, 0] }, chest: [0, 0.29, 0], neck: [0, 0.46, 0], head: [0, 0.56, 0], seg: [[0, 0.1, 0], [0, 0.09, 0], [0, 0.1, 0]] } };
const FRAME = { o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] };
function grip(id, x, y, type = 'jug') {
  const at = (dx) => ({ ankle: [x + dx, y + 0.1, 0.16], ball: [x + dx, y + 0.06, 0.05] });
  return { id, type, pos: [x, y, 0.03], r: 0.07, side: [1, 0, 0], up: [0, 1, 0], out: [0, 0, 1],
    hand: { 0: [x, y - 0.02, 0.1], '-1': [x - 0.05, y - 0.02, 0.1], 1: [x + 0.05, y - 0.02, 0.1] }, foot: { 0: at(0), '-1': at(-0.05), 1: at(0.05) } };
}
const gripMap = (list) => Object.fromEntries(list.map((g) => [g.id, g]));
// hands a b, feet c (low) d (higher); e: within reach · hi: only with the foot c off · far: never
const GRIPS = gripMap([grip('a', -0.25, 2.0), grip('b', 0.25, 2.0), grip('c', -0.2, 0.7, 'edge'), grip('d', 0.2, 1.0, 'edge'), grip('e', 0.1, 2.3), grip('far', 0, 6)]);
const ON = { lh: 'a', rh: 'b', lf: 'c', rf: 'd' };

// A stand-in for the stance service: `rule(job)` says whether there is a stance; answers come a moment later, or never (hold: true)
function standIn(rule, { hold = false } = {}) {
  const s = { asked: [], cancelled: [], answers: new Map(), waiting: new Map(),
    keyOf: (job) => `${job.kind}|${job.role ?? ''}|${canon(job.kind === 'path' ? [job.limb, job.A] : [job.situation.limbs, job.situation.next])}`,
    get: (key) => s.answers.get(key) ?? null,
    request(job, prio) { const key = s.keyOf(job); s.asked.push({ key, job, prio }); if (!s.waiting.has(key)) { let ok; const p = new Promise((r) => { ok = r; }); s.waiting.set(key, { p, ok }); if (!hold) queueMicrotask(() => s.answer(key, job)); } return s.waiting.get(key).p; },
    whenPossible(job, prio) { return s.request(job, prio).then((a) => (a === null ? null : a.ok)); },
    answer(key, job) { const ok = rule(job), a = job.kind === 'path' ? { ok, wrong: ok ? 0 : 3 } : { ok, possible: ok, v: new Array(17).fill(0), blocked: ok ? [] : ['lh elbow wall', 'rf hold 2'], tooWeak: [] }; s.answers.set(key, a); s.waiting.get(key).ok(a); },
    cancel(key) { s.cancelled.push(key); s.waiting.get(key)?.ok(null); s.waiting.delete(key); },
  };
  return s;
}
const rulesWith = (service, grips = GRIPS) => new MoveRules({ body: BODY, grips, frame: FRAME, floor: 0.3, service });
const feetOn = (job) => ['lf', 'rf'].filter((n) => job.situation.limbs[n]);

async function rulesTest({ say, info }) {
  say(senseCheck(ON, 'lh', 'a') === TEXT.same && senseCheck(ON, 'lh', 'c') === TEXT.footThere && senseCheck(ON, 'lf', 'a') === TEXT.handThere && senseCheck(ON, 'lh', 'b') === null
    && senseCheck({ lh: 'a', rh: null, lf: 'c' }, 'lh', 'e') === TEXT.oneHand && senseCheck({ lh: 'a', lf: 'c' }, 'lh', null) === TEXT.oneHand && senseCheck(ON, 'lh', null) === null
    && senseCheck({ lh: 'a', rh: 'b' }, 'lf', null) === TEXT.free, 'common sense: same hold, hand on a foot and back, last hand, letting go');
  {
    const rules = rulesWith(standIn(() => true));
    say(rules.quick(ON, 'rh', 'e').state === 'unknown' && rules.quick(ON, 'rh', 'far').state === 'no' && rules.quick(ON, 'rh', 'far').text === TEXT.length, 'quick: near = unknown, far = red without asking the body');
    const v = await rules.judge(ON, 'rh', 'far').promise;
    say(!v.ok && v.why === 'length' && rules.service.asked.length === 0, 'too far: "length", nothing is computed');
  }
  { // yes at once
    const rules = rulesWith(standIn(() => true)), v = await rules.judge(ON, 'rh', 'e').promise;
    say(v.ok && v.drop === null && v.on.rh === 'e' && rules.service.asked.map((q) => q.job.role).join() === 'R,G,rest' && rules.quick(ON, 'rh', 'e').state === 'yes', 'possible: R, G, then a stance to stay in; verdict kept for the colour');
    const prio = rules.service.asked.map((q) => q.prio);
    say(prio[1] < prio[0] && prio[2] < prio[1], 'every next question is more urgent than the one before');
    await rules.judge(ON, 'rh', 'e').promise;
    say(rules.service.asked.length === 3, 'asked again: same answer, nothing asked');
  }
  { // only without the low foot: the lowest foot first
    const rules = rulesWith(standIn((job) => feetOn(job).length < 2)), v = await rules.judge(ON, 'rh', 'e').promise;
    const first = rules.service.asked.find((q) => feetOn(q.job).length === 1).job;
    say(v.ok && v.drop === 'lf' && v.text === TEXT.foot && v.on.lf === null && first.role === 'rest' && !first.situation.limbs.lf && rules.quick(ON, 'rh', 'e').state === 'foot', 'no as it is: the lowest foot comes off first (rest without it, then R and G)');
  }
  { // only without the high foot: second in line; hands are never taken off
    const rules = rulesWith(standIn((job) => feetOn(job).join() === 'lf')), v = await rules.judge(ON, 'rh', 'e').promise;
    say(v.ok && v.drop === 'rf' && rules.service.asked.every((q) => q.job.situation.limbs.lh), 'the other foot is tried second; never a hand off');
  }
  { // nothing works: "no" with what is in the way
    const rules = rulesWith(standIn(() => false)), v = await rules.judge(ON, 'rh', 'e').promise;
    say(!v.ok && v.why === 'stance' && v.text === `${TEXT.stance} (the wall is in the way, a hold is in the way)`, `no stance: "${v.text}"`);
    say(rules.service.asked.length === 3 && rules.service.cancelled.length === 0, 'R fails → G is not asked; then the two feet (rest only)');
    say(rules.quick(ON, 'rh', 'e').state === 'no', 'and it stays red');
  }
  { // too far as it is, possible with a foot off: not red, and the direct way is not computed
    const grips = gripMap([...Object.values(GRIPS), grip('hi', 0.3, 0.7 + reachRadii(BODY).foot + reachRadii(BODY).hand - 0.02 + 0.3)]);
    const rules = rulesWith(standIn(() => true), grips), q = rules.quick(ON, 'rh', 'hi');
    const v = await rules.judge(ON, 'rh', 'hi').promise;
    say(q.state === 'unknown' && v.ok && v.drop === 'lf' && rules.service.asked.every((x) => !x.job.situation.limbs.lf), 'out of reach only because of the low foot: that foot comes off');
  }
  { // a hold on another face of the wall (another route, around a corner): the quick rules only measure lengths, whatever way the hold faces
    const side = { ...grip('side', 0.6, 2.0), side: [0, 0, -1], out: [1, 0, 0] }, under = { ...grip('roof', 0.2, 2.3), up: [0, 0, 1], out: [0, -1, 0] };
    const rules = rulesWith(standIn(() => true), gripMap([...Object.values(GRIPS), side, under]));
    say(rules.quick(ON, 'rh', 'side').state === 'unknown' && rules.quick(ON, 'rh', 'roof').state === 'unknown', 'a hold around a corner or under a roof within reach is not refused at once');
  }
  { // letting go
    const rules = rulesWith(standIn(() => true)), v = await rules.judge(ON, 'lf', null).promise;
    say(v.ok && v.on.lf === null && rules.service.asked.length === 1 && rules.service.asked[0].job.role === 'rest' && !rules.service.asked[0].job.situation.limbs.lf, 'letting go: a resting stance without that limb');
  }
  { // cancelling
    const service = standIn(() => true, { hold: true }), rules = rulesWith(service);
    const h1 = rules.judge(ON, 'rh', 'e'), h2 = rules.judge(ON, 'rh', 'e');
    h1.cancel();
    const v1 = await h1.promise;
    say(v1.why === 'cancelled' && service.cancelled.length === 0, 'cancel: the verdict is "cancelled" at once; a search somebody else waits for goes on');
    h2.cancel();
    await h2.promise;
    say(service.cancelled.length === 1 && rules.quick(ON, 'rh', 'e').state === 'unknown', 'the last one cancels: the search is stopped, nothing is remembered');
    const h3 = rules.judge(ON, 'rh', 'e');
    for (let k = 0; k < 3; k++) { for (const q of service.asked.slice(-1)) service.answer(q.key, q.job); await new Promise((ok) => setTimeout(ok, 5)); }
    say((await h3.promise).ok, 'and asking again after that works');
  }
  { // the path
    const rules = rulesWith(standIn(() => true));
    const early = await rules.path(ON, 'rh', 'e').promise;
    await rules.judge(ON, 'rh', 'e').promise;
    const v = await rules.path(ON, 'rh', 'e').promise;
    say(early.unsupported && v.ok && v.steps.length === 1 && v.steps[0].path.ok && ['A', 'R', 'G', 'B'].every((k) => v.steps[0].v[k]?.length === 17), 'path: after judge(), with the four stances');
    const mine = new Array(17).fill(0.5), own = await rules.path(ON, 'rh', 'e', { rest: (o) => (o.rh === 'b' ? mine : null) }).promise;
    say(own.steps[0].v.A === mine && own.steps[0].v.B !== mine, 'path: starts in the stance she stands in');
    const bad = rulesWith(standIn((job) => job.kind !== 'path'));
    await bad.judge(ON, 'rh', 'e').promise;
    const w = await bad.path(ON, 'rh', 'e').promise;
    say(!w.ok && w.why === 'path' && w.text === TEXT.path && !w.unsupported, 'no path: "Can\'t get there from here"');
  }
  { // first a foot off: two movements, the second starts where the first one ends
    const rules = rulesWith(standIn((job) => job.kind === 'path' || feetOn(job).length < 2 || (job.role === 'R' && job.situation.next?.n === 'lf') || (job.role === 'rest' && !job.situation.limbs.rh)));
    await rules.judge(ON, 'rh', 'e').promise; const v = await rules.path(ON, 'rh', 'e', { rest: (o) => (o.lf === 'c' ? new Array(17).fill(0.5) : null) }).promise, [a, b] = v.steps || [];
    say(v.ok && v.drop === 'lf' && v.steps.length === 2 && a.limb === 'lf' && a.to === null && a.G === null && b.limb === 'rh' && b.on.lf === null && a.v.B === b.v.A && a.v.G === a.v.B, 'a foot off first: two movements, one after the other');
    const hand = await rules.judge(ON, 'rh', null).promise, w = await rules.path(ON, 'rh', null).promise; say(!w.ok && w.unsupported && hand, 'a hand does not let go into the air');
  }
  info(`radii of the made-up body: hand ${reachRadii(BODY).hand.toFixed(3)} m, foot ${reachRadii(BODY).foot.toFixed(3)} m; "${reasonText({ tooWeak: ['lh.elbow.flex'] })}"`);
}

// The solver of the length rule: never "no" when there is a place, and "no" agrees with a slow minimisation of max(distance − radius)
function reachSolverTest({ say, info }) {
  const rng = makeRng(7), u = (a, b) => a + (b - a) * rng.u();
  const some = () => { const n = 2 + Math.floor(rng.u() * 4); return Array.from({ length: n }, () => ({ c: [u(-1, 1), u(0, 2.5), u(-0.3, 0.6)], r: u(0.5, 1.4) })); };
  let wrong = 0;
  for (let i = 0; i < 50000; i++) {
    const balls = some(), low = rng.u() < 0.5 ? -Infinity : u(0, 1), p = [u(-0.5, 0.5), 0, u(-0.3, 0.3)];
    p[1] = Math.max(low, u(0.5, 1.8));
    // radii just large enough for p, some of them exactly
    for (const b of balls) b.r = len(sub(p, b.c)) + (rng.u() < 0.5 ? 1e-9 : u(0, 0.3));
    if (!inReach(balls, low)) wrong++;
  }
  say(wrong === 0, `50,000 sets of balls with a common point (half of the spheres only just): refused ${wrong}`);
  // slow and sure: subgradient descent on max(|p − c| − r), points below `low` lifted
  const slow = (balls, low) => {
    let p = [0, 1, 0], best = Infinity;
    for (let k = 1; k < 4000; k++) {
      p[1] = Math.max(p[1], low);
      let worst = null, x = -Infinity;
      for (const b of balls) { const e = len(sub(p, b.c)) - b.r; if (e > x) { x = e; worst = b; } }
      best = Math.min(best, x);
      const d = sub(p, worst.c);
      p = sub(p, mul(d, 0.5 / Math.sqrt(k) / Math.max(1e-9, len(d))));
    }
    return best;
  };
  let refused = 0, unfounded = 0, missed = 0, empty = 0;
  for (let i = 0; i < 1500; i++) {
    const balls = some(), low = rng.u() < 0.5 ? -Infinity : u(0, 1), ok = inReach(balls, low), x = slow(balls, low);
    refused += !ok; empty += x > 0.02;
    if (!ok && x <= 0) unfounded++;
    if (ok && x > 0.02) missed++;
  }
  say(unfounded === 0 && missed === 0, `against a slow solver, 1,500 random sets: ${refused} refused, ${unfounded} without ground; ${missed} of ${empty} empty by more than 2 cm let through`);
  info('');
}

function timingTest({ say }) {
  const list = [...Object.values(GRIPS)];
  const rng = makeRng(3);
  for (let i = 0; i < 300; i++) list.push(grip(`t${i}`, -2.5 + 5 * rng.u(), 0.3 + 4.5 * rng.u()));
  const grips = gripMap(list), rules = rulesWith(standIn(() => true), grips), ids = list.map((g) => g.id);
  const all = () => { let n = 0; for (const limb of LIMBS) for (const id of ids) { rules.quick(ON, limb, id); n++; } return n; };
  all();
  let n = 0;
  const t0 = performance.now();
  for (let k = 0; k < 5; k++) n += all();
  const ms = (performance.now() - t0) / n, counts = {};
  for (const limb of LIMBS) for (const id of ids) { const s = rules.quick(ON, limb, id).state; counts[s] = (counts[s] || 0) + 1; }
  say(ms <= 0.1, `quick(): ${ms.toFixed(4)} ms per hold (${ids.length} holds × 4 limbs, ${JSON.stringify(counts)}); limit 0.1 ms`);
}

// ---------- saved situations ----------
async function load(file) {
  const fs = await import('node:fs');
  const isV = (o) => o && typeof o === 'object' && Object.keys(o).length === 3 && 'x' in o && 'y' in o && 'z' in o;
  const revive = (o) => (isV(o) ? new THREE.Vector3(o.x, o.y, o.z) : Array.isArray(o) ? o.map(revive) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, revive(v)])) : o);
  return JSON.parse(fs.readFileSync(file)).map((c) => {
    const S = { ...c.S, body: { ...c.S.body, shape: SHAPE[c.S.body.key] || null } }; // (the body of today)
    return { ...c, S, shape: unionShape(revive(c.blocks), c.id) };
  });
}

async function boundsTest({ say }, file) {
  const cases = await load(file), R = reachRadii(cases[0].S.body);
  let n = 0, over = 0, refused = 0, hand = 0, foot = 0;
  for (const c of cases) {
    const S = { ...c.S, wall: c.shape }, problem = makeProblem(S, 'rest'), rng = makeRng(c.n);
    for (let i = 0; i < 4000; i++) {
      const P = stancePose(problem.situation, problem.start(rng));
      if (P.miss > 1e-5) continue; // (not allowed: a limb does not reach)
      n++;
      for (const l of LIMBS) {
        if (!S.limbs[l]) continue;
        const d = len(sub(l[1] === 'h' ? S.limbs[l].wrist : S.limbs[l].p, P.X)), max = l[1] === 'h' ? R.hand : R.foot;
        if (d > max) over++;
        if (l[1] === 'h') hand = Math.max(hand, d); else foot = Math.max(foot, d);
      }
    }
    if (!lengthOk(c.S)) refused++;
  }
  say(n > 1000 && over === 0 && refused === 0, `${n} random bodies that reach all holds: ${over} contacts beyond the radius; hand ${hand.toFixed(3)} of ${R.hand.toFixed(3)} m, foot ${foot.toFixed(3)} of ${R.foot.toFixed(3)} m; ${refused} of ${cases.length} saved situations refused`);
}

// ---------- the table: 96 random moves ----------
// The targets of an earlier study of cheap rules: a random edge for one hand or foot, around the hands / above the feet. [stance, seed, how many]
const SETS = [[1, 2, 25], [3, 1, 29], [5, 4, 25], [7, 1, 17]];
const FIRST = 90; // s per stance in the quick round
// ankle of a foot that stands on such an edge: one foot length from the contact point, above and in front of it in the direction of that study [assumption]
const ankleAt = (c, foot) => { const d = add(mul(c.up, 0.066), mul(c.out, 0.12)); return add(c.p, mul(d, foot / len(d))); };
const gripFrom = (id, type, pos, r, side, up, out) => ({ id, type, pos, r, side, up, out, hand: {}, foot: {} });
const VARIANTS = ['0', '-1', '1'];

// A saved situation as holds: the holds in the way, with the limbs on theirs
function holdsOf(S) {
  const grips = {}, on = {};
  const first = S.limbs.lh || S.limbs.rh;
  S.obstacles.forEach((h, i) => { grips[`o${i}`] = gripFrom(`o${i}`, 'jug', h.p, h.r, first.side, first.up, first.out); });
  for (const n of LIMBS) {
    const c = S.limbs[n];
    if (!c) continue;
    const i = S.obstacles.findIndex((h) => h.own?.includes(n)), id = i < 0 ? `l${n}` : `o${i}`;
    grips[id] ||= gripFrom(id, c.type, c.p, 0.06, c.side, c.up, c.out);
    Object.assign(grips[id], { type: c.type, side: c.side, up: c.up, out: c.out });
    for (const v of VARIANTS) { if (n[1] === 'h') grips[id].hand[v] = c.wrist; else grips[id].foot[v] = { ankle: ankleAt(c, S.body.foot), ball: c.p }; }
    on[n] = id;
  }
  return { grips, on };
}

function movesOf(cases) {
  const out = [];
  for (const [n, seed, count] of SETS) {
    const c = cases.find((q) => q.n === n), S = c.S, F = S.frame, rng = makeRng(seed), base = holdsOf(S);
    const loc = (p) => [F.u, F.v, F.n].map((a) => dot(a, sub(p, F.o))), pt = (x, y, d) => add(F.o, add(mul(F.u, x), add(mul(F.v, y), mul(F.n, d))));
    const mx = LIMBS.map((l) => loc(S.limbs[l].p)[0]).reduce((a, b) => a + b) / 4;
    for (let k = 0; k < count;) {
      const limb = LIMBS[k % 4], hand = limb[1] === 'h', x = mx + (hand ? 1.1 : 1.0) * (2 * rng.u() - 1), y0 = loc(S.limbs[limb].p)[1], y = hand ? y0 - 0.7 + 1.9 * rng.u() : y0 + 1.6 * rng.u();
      const p = pt(x, y, 0.03);
      if (p[1] < (S.floor ?? 0) + 0.1 || S.obstacles.some((o) => len(sub(o.p, p)) < 0.16) || c.shape.dist(new THREE.Vector3(...p)) < 0.02) continue;
      const hold = gripFrom('t', 'ledge', p, 0.065, F.u, F.v, F.n);
      hold.type = 'edge';
      const contact = { p: pt(x, y + 0.04, 0.04), up: F.v, out: F.n };
      for (const v of VARIANTS) { hold.hand[v] = pt(x, y - 0.049, 0.1); hold.foot[v] = { ankle: ankleAt(contact, S.body.foot), ball: contact.p }; }
      out.push({ id: `${n}.${k}`, n, limb, x: +(x - mx).toFixed(2), y: +(y - y0).toFixed(2), grips: { ...base.grips, t: hold }, on: base.on });
      k++;
    }
  }
  return out;
}

async function table({ say, info }, file, dir, workers = 2, minutes = Infinity) {
  const fs = await import('node:fs'), path = await import('node:path'), { Worker } = await import('node:worker_threads');
  const { StanceService, wallData } = await import('../src/stanceService.js');
  const spawn = (url) => {
    const w = new Worker(new URL(import.meta.url), { workerData: String(url) }), out = { postMessage: (m) => w.postMessage(m), terminate: () => w.terminate(), onmessage: null, onerror: null };
    w.on('message', (data) => out.onmessage?.({ data })); w.on('error', (e) => out.onerror?.({ message: String(e.stack || e) })); return out;
  };
  const cases = await load(file), moves = movesOf(cases);
  fs.mkdirSync(dir, { recursive: true });
  const read = (f, or) => (fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f))) : or);
  const write = (f, text) => { fs.writeFileSync(path.join(dir, f + '.tmp'), text); fs.renameSync(path.join(dir, f + '.tmp'), path.join(dir, f)); };
  const rows = read('rows.json', {});
  const open = new Map(); // stance → { service, rules per set of holds }
  const serviceFor = (n) => {
    let q = open.get(n);
    if (!q) {
      for (const [m, old] of open) { old.service.stop(); open.delete(m); }
      const c = cases.find((x) => x.n === n), wall = wallData(c.shape, wallKey(c.shape));
      q = { c, service: new StanceService({ wall, workers, store: null, spawn, saved: [read(`answers-${n}.json`, { format: 1, answers: [] })] }) };
      open.set(n, q);
    }
    return q;
  };
  const save = (n) => { write(`answers-${n}.json`, JSON.stringify(open.get(n).service.export())); write('rows.json', JSON.stringify(rows)); write('table.txt', summary()); };
  const rulesFor = (m, service) => new MoveRules({ body: cases.find((c) => c.n === m.n).S.body, grips: m.grips, frame: cases.find((c) => c.n === m.n).S.frame, floor: cases.find((c) => c.n === m.n).S.floor, service });

  // 1. the length rule for all moves (at once)
  for (const m of moves) {
    const rules = rulesFor(m, null), after = { ...m.on, [m.limb]: 't' }, row = rows[m.id] ||= { id: m.id, limb: m.limb, x: m.x, y: m.y };
    row.length = rules.fits(after);
    let best = Infinity;
    for (let k = 0; k < 3; k++) { const t0 = performance.now(); rules.quick(m.on, m.limb, 't'); best = Math.min(best, performance.now() - t0); }
    row.ms = +best.toFixed(3);
  }
  const start = Date.now(), late = () => (Date.now() - start) / 60000 > minutes;

  function summary() {
    const all = Object.values(rows).filter((r) => r.length !== undefined), done = all.filter((r) => r.can !== undefined), can = done.filter((r) => r.can), cannot = done.filter((r) => !r.can);
    const refused = all.filter((r) => !r.length), refDone = refused.filter((r) => r.can !== undefined);
    const lines = [
      `moves: ${all.length} · body checked: ${done.length} (possible as it is: ${can.length}, not: ${cannot.length})`,
      `length rule refuses ${refused.length} moves; checked by the body: ${refDone.length}, of which the body CAN do: ${refDone.filter((r) => r.can).length}  (must be 0)`,
      `length rule lets through ${cannot.filter((r) => r.length).length} of ${cannot.length} impossible moves`,
    ];
    const feet = cannot.filter((r) => r.verdict !== undefined);
    lines.push(`not possible as it is, tried with a foot off: ${feet.length} of ${cannot.length}; then possible: ${feet.filter((r) => r.verdict.ok).length}`);
    for (const r of Object.values(rows)) {
      lines.push(`${r.id.padEnd(5)} ${r.limb} x ${String(r.x).padStart(5)} y ${String(r.y).padStart(5)}  length ${r.length ? 'ok ' : 'NO '}  body ${r.can === undefined ? '  ?' : r.can ? 'yes' : 'NO '}`
        + (r.verdict ? `  verdict ${r.verdict.ok ? `yes, ${r.verdict.drop} off` : `no (${r.verdict.why}) ${r.verdict.text}`}` : '') + (r.seconds ? `  ${r.seconds} s` : ''));
    }
    return lines.join('\n') + '\n';
  }

  // 2. a quick round: a "yes" is known within seconds, a "no" only after the whole search; a move without a "yes" within FIRST s waits for round 3
  const ask = async (m, q, rules, limit) => {
    let step = 0;
    for (const { job } of rules.stancesOf(m.on, m.limb, 't', null)) {
      let timer;
      // (more urgent than the one before, else it waits for the rest of that search)
      const can = await Promise.race([q.service.whenPossible(job, -step++), new Promise((ok) => { timer = setTimeout(ok, limit, undefined); })]);
      clearTimeout(timer);
      if (!can) return can; // false = no · undefined = not found yet
    }
    return true;
  };
  for (const n of SETS.map((s) => s[0])) {
    for (const m of moves.filter((q) => q.n === n)) {
      const row = rows[m.id];
      if (row.can !== undefined || row.tried) continue;
      if (late()) break;
      const q = serviceFor(n), t0 = Date.now(), can = await ask(m, q, rulesFor(m, q.service), FIRST * 1000);
      q.service.keepOnly([]); // (a yes is enough here: the rest of that search is not needed)
      if (can === undefined) row.tried = true; else row.can = can;
      row.seconds = Math.round((Date.now() - t0) / 1000);
      save(n);
      console.log(`${new Date().toTimeString().slice(0, 8)} first ${m.id} ${m.limb}: length ${row.length ? 'ok' : 'NO'}, body ${can === undefined ? 'open' : can ? 'yes' : 'NO'} (${row.seconds} s)`);
    }
  }

  // 3. the whole search for the others: first the moves the length rule refuses (that is the claim to check) · 4. with a foot off where it cannot
  const jobs = [...moves.filter((m) => !rows[m.id].length), ...moves.filter((m) => rows[m.id].length)];
  for (const phase of ['body', 'feet']) {
    for (const n of SETS.map((s) => s[0])) {
      for (const m of (phase === 'body' ? jobs : moves).filter((q) => q.n === n)) {
        const row = rows[m.id];
        if (phase === 'body' ? row.can !== undefined : row.can !== false || row.verdict !== undefined) continue;
        if (late()) break;
        const q = serviceFor(n), rules = rulesFor(m, q.service), t0 = Date.now();
        if (phase === 'body') {
          row.can = await ask(m, q, rules, 2 ** 31 - 1);
          q.service.keepOnly([]);
        } else {
          const v = await rules.judge(m.on, m.limb, 't').promise;
          row.verdict = { ok: v.ok, why: v.why, drop: v.drop, text: v.text };
          q.service.keepOnly([]);
        }
        row.seconds = (row.seconds || 0) + Math.round((Date.now() - t0) / 1000);
        save(n);
        console.log(`${new Date().toTimeString().slice(0, 8)} ${phase} ${m.id} ${m.limb}: length ${row.length ? 'ok' : 'NO'}, body ${row.can ? 'yes' : 'NO'}${row.verdict ? `, verdict ${row.verdict.ok ? `${row.verdict.drop} off` : row.verdict.why}` : ''} (${Math.round((Date.now() - t0) / 1000)} s)`);
      }
    }
  }
  for (const q of open.values()) q.service.stop();
  write('rows.json', JSON.stringify(rows));
  write('table.txt', summary());
  const all = Object.values(rows);
  say(all.every((r) => r.length || r.can !== true), 'the length rule refuses no move the body can do (of those checked)');
  say(Math.max(...all.map((r) => r.ms)) <= 0.1, `quick() on these moves: at most ${Math.max(...all.map((r) => r.ms))} ms`);
  info(summary().split('\n').slice(0, 4).join('\n      '));
}

if (NODE) {
  const { isMainThread } = await import('node:worker_threads');
  if (isMainThread) {
    const [mode, a, b, c, d] = process.argv.slice(2), r = report();
    if (!mode) { await rulesTest(r); reachSolverTest(r); timingTest(r); } else if (mode === 'bounds') await boundsTest(r, a);
    else if (mode === 'table') await table(r, a, b, c ? +c : 2, d ? +d : Infinity);
    process.exitCode = r.done() ? 1 : 0;
  }
}
