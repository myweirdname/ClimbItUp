// Step 1, part 4: test bench of the stance search (src/stanceSearch.js) with the real cost (src/stanceCost.js), on real situations of the test hall.
// How often does it find the lowest cost ever found, what does that stance look like in numbers, how long does it take?
//
//   node tools/searchBench.js <command> --situations=<file.json> [--option=value …]        (the file is written by K.situations() in tools/catalog.js)
//     check     same seed = same result, SQP never leaves the limits
//     bench     every problem × --reps (4), compared with the lowest known cost: how often right, how often sure and right / wrong; also warm starts from a neighbour stance
//     deep      very long search to lower the known minima (--starts=480 --sure=99 --reps=4)
//     share     offers the known stances of a situation to its other roles and variants (a stance for letting go is a rest stance too, so rest may never cost more):
//               lowers the known minima where the search missed something, and says where. Run it after every bench or deep
//     score     the same tables again from saved results (--out=a.json,b.json), against the minima known by now
//     time      one process, nothing else running: p50 / p90 per stance, cold and warm
//     table     the known minima in numbers: cost, hip, hands, joints (--out=… also gives the nearly equal stances)
//     pick      the stances for K.sheets(): of the stances within 10 % the one closest to the previous stance (rest → R → G); rest = the cheapest
//               --out=<results> --to=<file.json>
//   which problems: --only=3,1,7,21  --roles=rest,R,G,R_free,G_free  --passive=measured,penalty  --fmax=1  --assumed=1 (lists: every combination)
//                   --mat=0: without the crash pad (it is an obstacle otherwise)
//   the search:     --starts=192 (at least)  --most=480 (at most)  --sure=4 (different starts that must reach the best cost)
//   other options:  --jobs=4 (processes)  --seed=0 (offset)  --known=<file.json> (minima, updated)  --out=<file.json> (results)
//
// The known minimum of a problem is the lowest cost any search ever found for it, whichever search it was.
import { fork } from 'node:child_process';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

// ---- the few things of three.js that the wall shape and the cost need (Node has no import map) ----
class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  clone() { return new Vector3(this.x, this.y, this.z); }
  copy(a) { return this.set(a.x, a.y, a.z); }
  add(a) { return this.set(this.x + a.x, this.y + a.y, this.z + a.z); }
  sub(a) { return this.set(this.x - a.x, this.y - a.y, this.z - a.z); }
  multiplyScalar(s) { return this.set(this.x * s, this.y * s, this.z * s); }
  divideScalar(s) { return this.multiplyScalar(1 / s); }
  addScaledVector(a, s) { return this.set(this.x + a.x * s, this.y + a.y * s, this.z + a.z * s); }
  negate() { return this.multiplyScalar(-1); }
  dot(a) { return this.x * a.x + this.y * a.y + this.z * a.z; }
  length() { return Math.sqrt(this.dot(this)); }
  normalize() { return this.divideScalar(this.length() || 1); }
  distanceToSquared(a) { const x = this.x - a.x, y = this.y - a.y, z = this.z - a.z; return x * x + y * y + z * z; }
  distanceTo(a) { return Math.sqrt(this.distanceToSquared(a)); }
  lerp(a, t) { return this.set(this.x + (a.x - this.x) * t, this.y + (a.y - this.y) * t, this.z + (a.z - this.z) * t); }
}
const THREE_STUB = `data:text/javascript,${encodeURIComponent(`export ${Vector3} export class Quaternion {} export class Matrix4 {} export class Box3 {} export const MathUtils = { degToRad: (d) => d * Math.PI / 180 };`)}`;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.startsWith('https://cdn.jsdelivr.net/npm/three@') ? { url: THREE_STUB, shortCircuit: true } : next(spec, ctx)) });
const { search, sqp, makeRng } = await import('../src/stanceSearch.js'), { makeProblem, moveBetween, COST_VERSION } = await import('../src/stanceCost.js');
const { stancePose } = await import('../src/stancePose.js'), { BODIES } = await import('../src/bodies.js'), { unionShape } = await import('../src/hall/hallShape.js');

const D = Math.PI / 180, HIP = 2, YAW = 3; // number 2 = distance hip–wall, 3 = turn of the pelvis
const NEAR = 0.1; // costs within 10 % count as "nearly equal" [assumption, fixed design]
const APART = 0.1, LOOKS = 0.2; // m: another stance = a joint at least 10 cm elsewhere; 20 cm = also looks different on a sheet [assumption]

// ---- situations ----
const isV = (o) => o && typeof o === 'object' && Object.keys(o).length === 3 && 'x' in o && 'y' in o && 'z' in o;
const revive = (o) => (isV(o) ? new Vector3(o.x, o.y, o.z) : Array.isArray(o) ? o.map(revive) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, revive(v)])) : o);
let cases = null;
function load(file) {
  cases = Object.fromEntries(JSON.parse(fs.readFileSync(file)).map((c) => {
    const wall = unionShape(revive(c.blocks), c.id), S = { ...c.S, wall }, on = (g) => (g ? { ...g, wall, body: { ...g.body, shape: S.body.shape } } : null);
    return [c.n, { ...c, S, G: on(c.G), GFree: on(c.GFree) }];
  }));
}
// q = { n, role, passive, fmax, assumed }; roles of stanceCost.js, '_free' = the move of a limb that is already in the air; shift: the holds of all limbs moved along the wall (metres), for a neighbour stance
function situationFor(q) { // null = this problem does not exist
  const c = cases[q.n]; if (q.role === 'rest') return c.S;
  if (q.role === 'G') return c.G; if (q.role === 'G_free') return c.GFree;
  if (q.role === 'R') return c.S.next ? c.S : null;
  return c.nextFree ? { ...c.S, next: c.nextFree } : null;
}
function problemOf(q, shift = null) {
  let S = situationFor(q); const role = q.role.split('_')[0];
  if (q.mat === 0) S = { ...S, floor: null }; // (floor = top of the crash pad)
  if (shift) {
    const by = Object.fromEntries(Object.entries(S.limbs).map(([n, c], i) => [n, (p) => p.map((x, k) => x + c.side[k] * shift[2 * i] + c.up[k] * shift[2 * i + 1])]));
    S = { ...S, limbs: Object.fromEntries(Object.entries(S.limbs).map(([n, c]) => [n, { ...c, p: by[n](c.p), ...(c.wrist ? { wrist: by[n](c.wrist) } : {}) }])),
      obstacles: S.obstacles.map((h) => (h.own.length ? { ...h, p: by[h.own[0]](h.p) } : h)) };
  }
  return makeProblem(S, role, { passive: q.passive, fmax: q.fmax, scale: { assumed: q.assumed } });
}
const keyOf = (q) => [q.n, q.role, q.passive, ...(q.fmax !== 1 ? [`fmax×${q.fmax}`] : []), ...(q.assumed !== 1 ? [`assumed×${q.assumed}`] : []), ...(q.mat === 0 ? ['no pad'] : [])].join(' ');
const JOINTS = ['sh', 'el', 'wr', 'hip', 'kn', 'an', 'toe'];
function jointGap(P, Q) { // largest distance between the same joint in two poses (m)
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let m = d(P.head, Q.head); for (const k of JOINTS) for (const n of Object.keys(P[k])) m = Math.max(m, d(P[k][n], Q[k][n]));
  return m;
}
const brokenOf = (pb, r) => { if (!r.ok) return 0; const e = pb.eval(r.v); return (e.ok ? 0 : 1) + [...e.limits.values()].filter((x) => x > 0).length; };

// ---- one job: one problem, one seed ----
function job({ q, seed, set, warm }) {
  const pb = problemOf(q), t0 = performance.now(), r = search(pb, { ...set, seed }), ms = performance.now() - t0;
  const out = { q, key: keyOf(q), seed, cost: r.cost, ok: r.ok, blocked: r.blocked, v: r.v, evals: r.evals, ms, broken: brokenOf(pb, r), second: r.second, trust: r.trust, others: [] };
  if (r.ok) { // stances of about the same cost that look different
    const seen = [stancePose(pb.situation, r.v)];
    for (const s of [r.second, ...r.runs]) {
      if (!s || s.cost > r.cost * (1 + 2 * NEAR) || out.others.length > 3) continue;
      const P = stancePose(pb.situation, s.v); if (seen.some((Q) => jointGap(P, Q) < APART)) continue;
      seen.push(P); out.others.push({ cost: s.cost, v: s.v });
    }
  }
  if (warm) { // neighbour stance: the holds moved by up to 5 cm; its own best stance (from the known best one) is the start
    const rng = makeRng(seed * 7919 + 13), near = problemOf(q, Array.from({ length: 8 }, () => .1 * (rng.u() - .5)));
    const n = search(near, { warm, seed }), t1 = performance.now(), w = search(pb, { warm: n.v, seed });
    out.warm = { cost: w.cost, ok: w.ok, v: w.v, evals: w.evals, ms: performance.now() - t1, near: n.ok, broken: brokenOf(pb, w) };
  }
  return out;
}

// ---- several processes ----
function runAll(jobs, procs, file) {
  if (procs <= 1) return Promise.resolve(jobs.map(job));
  return new Promise((resolve, reject) => {
    const out = []; let next = 0, live = 0;
    for (let p = 0; p < Math.min(procs, jobs.length); p++) {
      const c = fork(fileURLToPath(import.meta.url), ['worker', `--situations=${file}`]); live++;
      const give = () => (next < jobs.length ? c.send(jobs[next++]) : c.disconnect());
      c.on('message', (m) => { if (m !== 'ready') out.push(m); give(); });
      c.on('exit', (code) => { live--; if (code) reject(new Error('worker stopped with code ' + code)); else if (!live) resolve(out); });
    }
  });
}

// ---- known minima, tables ----
function lower(known, key, q, r, by) {
  const k = known[key]; if (!r?.ok || (k && k.cost <= r.cost + 1e-9)) return;
  known[key] = { q, cost: r.cost, v: r.v, by, version: COST_VERSION };
}
const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };
function report(res, known, keys, pick, title) {
  const rows = [], sum = [0, 0, 0]; let n = 0, bad = 0;
  for (const key of keys) {
    const a = res.filter((r) => r.key === key).map(pick).filter(Boolean), m = known[key]?.cost; if (!a.length) continue;
    if (!m) { rows.push(`${key.padEnd(18)} NO STANCE in ${a.length} searches: ${[...new Set(a.flatMap((r) => r.blocked || []))].join(', ')}`); continue; }
    const w = [.02, .05, .1].map((t) => a.filter((r) => r.ok && r.cost <= m * (1 + t)).length);
    w.forEach((x, i) => { sum[i] += x; }); n += a.length; bad += a.reduce((s, r) => s + r.broken, 0);
    rows.push(`${key.padEnd(18)} min ${m.toFixed(4)} | ≤2% ${w[0]} ≤5% ${w[1]} ≤10% ${w[2]} of ${a.length} | ${(a.reduce((s, r) => s + r.evals, 0) / a.length / 1000).toFixed(1)}k evals | ${a.map((r) => (r.ok ? '+' + ((r.cost / m - 1) * 100).toFixed(1) + (r.trust && !r.trust.sure ? '?' : '') : 'NONE')).join(' ')}`);
  }
  console.log(`\n${title}\n${rows.join('\n')}`);
  if (n) console.log(`all together: ≤2% ${sum[0]}/${n}, ≤5% ${sum[1]}/${n} = ${(sum[1] / n * 100).toFixed(0)} %, ≤10% ${sum[2]}/${n} = ${(sum[2] / n * 100).toFixed(0)} %; broken limits: ${bad}`);
  const t = keys.flatMap((k) => res.filter((r) => r.key === k && known[k]).map(pick).filter((r) => r?.trust).map((r) => [r.trust.sure, r.ok && r.cost <= known[k].cost * 1.02])), of = (a, b) => t.filter((x) => x[0] === a && x[1] === b).length;
  if (t.length) console.log(`the search was sure: right (≤2%) ${of(true, true)}, wrong ${of(true, false)}; not sure (?): right ${of(false, true)}, wrong ${of(false, false)}`);
}
// a stance in numbers
function numbers(q, v) {
  const pb = problemOf(q), e = pb.eval(v), F = e.forces, a = e.P.ang, r = (x) => (x == null ? '-' : Math.round(x)), W = F.W;
  const two = (p, k) => p.map((n) => r(a[n]?.[k])).join('/'), tight = [...e.limits].filter(([, x]) => x > -.003).map(([k]) => k);
  return `cost ${e.cost.toFixed(4)} | hip ${(cases[q.n].S.wall.dist(new Vector3(...e.P.X)) * 100).toFixed(0)} cm | CoM ${(cases[q.n].S.wall.dist(new Vector3(...F.com)) * 100).toFixed(0)} | hands ${(F.share.hands * 100).toFixed(0)} % | force % ${Object.entries(F.F).map(([n, f]) => `${n} ${r(100 * Math.hypot(...f) / W)}`).join(' ')} | pelvis turn/roll/pitch ${[3, 4, 5].map((i) => r(v[i] / D)).join('/')} | back flex/lat/rot ${[a.spine.flex, a.spine.lat, a.spine.rot].map(r).join('/')} | elbows ${two(['lh', 'rh'], 'eflex')} | hip flex ${two(['lf', 'rf'], 'flex')} abd ${two(['lf', 'rf'], 'abd')} rot ${two(['lf', 'rf'], 'rot')} | knees ${two(['lf', 'rf'], 'kflex')} | ankle ${two(['lf', 'rf'], 'dorsi')} heel ${r(v[15] / D)}/${r(v[16] / D)} | heaviest ${F.maxJoint.name} ${r(F.maxJoint.util * 100)} % | parts joints ${e.parts.joints.toFixed(3)} hands ${e.parts.hands.toFixed(3)} stretch ${e.parts.stretch.toFixed(3)} ends ${e.parts.ends.toFixed(3)} neck ${e.parts.neck.toFixed(3)} | neck flex/lat/rot ${[a.neck.flex, a.neck.lat, a.neck.rot].map(r).join('/')} | at a limit: ${tight.join(', ') || 'none'}`;
}
// stances within 10 % of the best that look different, over all searches of a problem (cheapest first)
function alike(res, known, key) {
  const k = known[key], S = problemOf(k.q).situation, out = [k], P = [stancePose(S, k.v)];
  for (const s of res.filter((r) => r.key === key && r.ok).flatMap((r) => [r, ...r.others]).sort((a, b) => a.cost - b.cost)) {
    if (s.cost > k.cost * (1 + NEAR)) break;
    const p = stancePose(S, s.v), gap = Math.min(...P.map((x) => jointGap(x, p))); if (gap < APART) continue;
    P.push(p); out.push({ cost: s.cost, v: s.v, gap });
  }
  return out;
}

// The stance to take among nearly equal ones (within 10 %): the one that asks the smallest movement (moveBetween in stanceCost.js) from the previous stance of the same
// move: rest → R → G; without a previous stance (rest itself) the cheapest. → { all: [{ cost, v, move (m) or null }], best: index in all }
function chosen(res, known, key) {
  const { q } = known[key], all = alike(res, known, key), prev = q.role === 'rest' ? null : known[keyOf({ ...q, role: q.role[0] === 'R' ? 'rest' : q.role.replace('G', 'R') })];
  if (!prev) return { all: all.map((s) => ({ ...s, move: null })), best: 0 };
  const P0 = stancePose(problemOf(prev.q).situation, prev.v), S = problemOf(q).situation, body = BODIES[S.body.key];
  const list = all.map((s) => ({ ...s, move: moveBetween(body, P0, stancePose(S, s.v)) }));
  return { all: list, best: list.reduce((b, s, i) => (s.move < list[b].move ? i : b), 0) };
}

// ---- commands ----
async function main() {
  const [cmd, ...rest] = process.argv.slice(2), o = Object.fromEntries(rest.map((a) => { const s = a.replace(/^--/, ''), i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)]; }));
  if (!['check', 'bench', 'deep', 'share', 'score', 'time', 'table', 'pick', 'worker'].includes(cmd) || !o.situations) { console.log('commands: check | bench | deep | share | score | time | table | pick, with --situations=<file>'); return; }
  load(o.situations);
  if (cmd === 'worker') { process.on('message', (m) => process.send(job(m))); process.send('ready'); return; }
  const list = (x, all) => (x ? x.split(',') : all), t0 = performance.now(), problems = [];
  for (const n of list(o.only, Object.keys(cases)).map(Number)) for (const role of list(o.roles, ['rest', 'R', 'G', 'R_free', 'G_free'])) for (const passive of list(o.passive, ['measured', 'penalty']))
    for (const fmax of list(o.fmax, [1]).map(Number)) for (const assumed of list(o.assumed, [1]).map(Number)) for (const mat of list(o.mat, [1]).map(Number)) if (situationFor({ n, role })) problems.push({ n, role, passive, fmax, assumed, ...(mat ? {} : { mat: 0 }) });
  const keys = problems.map(keyOf), known = o.known && fs.existsSync(o.known) ? JSON.parse(fs.readFileSync(o.known)) : {};
  for (const [k, m] of Object.entries(known)) if (m.version !== COST_VERSION) delete known[k]; // another cost: not comparable
  const saved = () => (o.out ? o.out.split(',').flatMap((f) => JSON.parse(fs.readFileSync(f))) : []);
  const tables = (res) => { report(res, known, keys, (r) => r, 'cold'); if (res.some((r) => r.warm)) report(res, known, keys, (r) => r.warm, 'warm start from a neighbour stance'); };
  if (cmd === 'check') { check(problems); return; }
  if (cmd === 'share') {
    const list = problems.map((q) => ({ q, key: keyOf(q), pb: problemOf(q) })); let n = 0;
    for (let again = true, k = 0; again && k < 3; k++) { again = false; // (a better stance is offered to the others once more)
      for (const a of list) for (const b of list) {
        const from = known[b.key]; if (a === b || a.q.n !== b.q.n || !from) continue; n++;
        const r = search(a.pb, { warm: from.v }), old = known[a.key]?.cost; if (!r.ok || (old && r.cost > old * (1 - 1e-3))) continue;
        console.log(`${a.key.padEnd(18)} ${old ? old.toFixed(4) : 'no stance'} → ${r.cost.toFixed(4)} from ${b.key}`); lower(known, a.key, a.q, r, `from ${b.key}`); again = true;
      }
    }
    if (o.known) fs.writeFileSync(o.known, JSON.stringify(known)); console.log(`share: ${n} stances offered`); return;
  }
  if (cmd === 'score') { tables(saved()); return; }
  if (cmd === 'table') {
    const res = saved();
    for (const key of keys) if (known[key]) { console.log(`\n${key}\n  ${numbers(known[key].q, known[key].v)}`); const c = chosen(res, known, key), cm = (s) => (s.move == null ? '' : `, moved ${(100 * s.move).toFixed(1)} cm from the previous stance`); console.log(`  cheapest${cm(c.all[0])}; taken: ${c.best ? 'number ' + c.best : 'the cheapest'}`); for (const s of c.all.slice(1)) console.log(`  +${((s.cost / known[key].cost - 1) * 100).toFixed(1)} %, a joint ${(s.gap * 100).toFixed(0)} cm elsewhere${cm(s)}: ${numbers(known[key].q, s.v)}`); }
    return;
  }
  if (cmd === 'pick') { fs.writeFileSync(o.to, JSON.stringify(pick(problems, saved(), known))); return; }
  const deep = cmd === 'deep', reps = +(o.reps || 4), starts = +(o.starts || (deep ? 480 : 192)), set = { starts, most: +(o.most || Math.max(480, starts)), sure: +(o.sure || (deep ? 99 : 4)) }, jobs = [];
  for (let i = 0; i < reps; i++) for (const q of problems) jobs.push({ q, seed: +(o.seed || 0) + i + 1, set, warm: deep ? null : known[keyOf(q)]?.v });
  const res = await runAll(jobs, cmd === 'time' ? 1 : +(o.jobs || 4), o.situations);
  for (const r of res) { const by = `${r.trust.starts} starts, seed ${r.seed}`; lower(known, r.key, r.q, r, by); if (r.second) lower(known, r.key, r.q, { ...r.second, ok: true }, `other valley, ${by}`); lower(known, r.key, r.q, r.warm, `warm, seed ${r.seed}`); }
  if (o.known) fs.writeFileSync(o.known, JSON.stringify(known)); if (o.out) fs.writeFileSync(o.out, JSON.stringify(res));
  tables(res);
  if (cmd === 'time') for (const [name, a] of [...keys.map((k) => [k, res.filter((r) => r.key === k)]), ['all', res]]) {
    const c = a.map((r) => r.ms), w = a.filter((r) => r.warm).map((r) => r.warm.ms); if (!c.length) continue;
    console.log(`time ${name.padEnd(18)} cold p50 ${(pct(c, .5) / 1000).toFixed(2)} s p90 ${(pct(c, .9) / 1000).toFixed(2)} s${w.length ? ` | warm p50 ${pct(w, .5).toFixed(0)} ms p90 ${pct(w, .9).toFixed(0)} ms` : ''}`);
  }
  console.log(`(${((performance.now() - t0) / 1000).toFixed(0)} s)`);
}

const ROW = { measured: 'Tendons help (only what was measured)', penalty: 'Muscles carry everything', balance: 'Tendons help, assumed ones too' };
// → the argument of K.sheets(): per problem the best stance and, when there is one, the cheapest nearly equal stance that looks different
function pick(problems, res, known) {
  const out = [];
  for (const q of problems) {
    let sheet = out.find((s) => s.n === q.n); if (!sheet) out.push(sheet = { n: q.n, rows: [] });
    let row = sheet.rows.find((r) => r.passive === q.passive); if (!row) sheet.rows.push(row = { title: ROW[q.passive], passive: q.passive, cells: [] });
    const key = keyOf(q), name = { rest: 'rest', R: 'letting go', G: 'grabbing', R_free: 'free limb, before', G_free: 'free limb, grabbing' }[q.role], options = { fmax: q.fmax, scale: { assumed: q.assumed } };
    if (!known[key]) { row.cells.push({ title: name, why: `no stance found: ${[...new Set(res.filter((r) => r.key === key).flatMap((r) => r.blocked))].join(', ')}` }); continue; }
    const pb = problemOf(q), S = pb.situation, { all, best } = chosen(res, known, key), P0 = stancePose(S, all[best].v), more = (s) => `${s.cost > all[0].cost ? '+' : ''}${((s.cost / all[0].cost - 1) * 100).toFixed(0)} %`;
    const far = all.filter((s, i) => i !== best && jointGap(P0, stancePose(S, s.v)) >= LOOKS), other = best && far.includes(all[0]) ? all[0] : far[0], cell = (s, title) => row.cells.push({ title, role: q.role.replace('_', ' '), options, cost: s.cost, v: s.v, move: s.move });
    cell(all[best], best ? `${name}, closest to the previous stance (${more(all[best])})` : name);
    if (other) cell(other, other === all[0] ? `${name}, cheapest` : `${name}, nearly equal (${more(other)})`);
  }
  return out;
}

function check(problems) {
  let out = 0, steps = 0, none = [];
  for (const q of problems) {
    const pb = problemOf(q), a = search(pb, { starts: 6, most: 6, seed: 5 }), b = search(problemOf(q), { starts: 6, most: 6, seed: 5 });
    if (JSON.stringify([a.v, a.cost, a.second]) !== JSON.stringify([b.v, b.cost, b.second])) console.log('RED ' + keyOf(q) + ': same seed, other result');
    if (!a.ok) none.push(`${keyOf(q)} (${a.blocked.join(', ')})`);
    for (const r of a.runs) if (r.ok) { const s = sqp(pb, r.v, { iters: 8 }); steps++; if (s.ok && brokenOf(pb, s)) out++; }
  }
  console.log(`check: ${problems.length} problems, ${steps} SQP results, ${out} outside the limits${none.length ? `; nothing found with 6 starts: ${none.join('; ')}` : ''}`);
}
await main();
