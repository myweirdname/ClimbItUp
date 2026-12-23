// Step 1, part 6: computes and tests the paths of src/movePath.js in Node: one foot move (vert-1) and one hand move (over20-1).
//
//   node tools/movePathTest.js <command> --dir=<folder> [--move=foot|hand] [--passive=measured|penalty] [--option=value …]
//     search    one seed of the ordinary search for A (rest), R (letting go), B (rest on the new hold) or G (just grabbed) → raw-….json   (--role=A|R|B|G --seed=1)
//     stances   takes A, R, G and B from all those results → stances-<move>-<passive>.json
//               (the searches do not depend on each other: run them side by side, each is well under a minute)
//     path      the path through them → path-<move>-<passive>-<seed>.json                       (--seed=1 --sweeps=12)
//     check     the tests on saved paths: allowed in every frame, ends, contacts, speed, straight line fails, …   (--seeds=1,2)
//     connect   does the planner with random intermediate stances find a path as well?  (--seed=1 --tries=6000; --via=1: lets go and grabs where path 1 does, instead of in R and G)
//     smoothness  how even the movement is: speeds and speed changes of every joint
//     knee      one knee in steps of 1/30 s
//     show      a path in numbers, 12 moments
//     export    per move and variant the cheapest of the saved paths, with the time of every frame → paths.json, for tools/moveSheet.js
// <folder> holds 1-moves.json (written by M.moves() in tools/moveSheet.js).
import { registerHooks } from 'node:module';
import fs from 'node:fs';

// the few things of three.js that the wall shape and the cost need: the stub of searchBench.js (Node has no import map)
const bench = fs.readFileSync(new URL('./searchBench.js', import.meta.url), 'utf8'), VECTOR = bench.slice(bench.indexOf('class Vector3 {'), bench.indexOf('const THREE_STUB'));
const STUB = `data:text/javascript,${encodeURIComponent(`export ${VECTOR} export class Quaternion {} export class Matrix4 {} export class Box3 {} export const MathUtils = { degToRad: (d) => d * Math.PI / 180 };`)}`;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.startsWith('https://cdn.jsdelivr.net/npm/three@') ? { url: STUB, shortCircuit: true } : next(spec, ctx)) });
const { Vector3 } = await import(STUB), { unionShape } = await import('../src/hall/hallShape.js'), { search } = await import('../src/stanceSearch.js');
const { moveBetween, COST_VERSION } = await import('../src/stanceCost.js'), { stancePose } = await import('../src/stancePose.js'), { BODIES } = await import('../src/bodies.js');
const MP = await import('../src/movePath.js'), { add, mul, sub, len, dot } = await import('../src/body/mass.js');

const o = Object.fromEntries(process.argv.slice(3).map((a) => { const s = a.replace(/^--/, ''), i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)]; })), cmd = process.argv[2], D = Math.PI / 180;
const isV = (q) => q && typeof q === 'object' && Object.keys(q).length === 3 && 'x' in q && 'y' in q && 'z' in q;
const revive = (q) => (isV(q) ? new Vector3(q.x, q.y, q.z) : Array.isArray(q) ? q.map(revive) : q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).map(([k, v]) => [k, revive(v)])) : q);
const file = (name) => `${o.dir}/${name}`, read = (name) => JSON.parse(fs.readFileSync(file(name))), save = (name, x) => fs.writeFileSync(file(name), JSON.stringify(x));
const IDS = o.move ? [o.move] : ['foot', 'hand'], PASSIVE = o.passive ? [o.passive] : ['measured', 'penalty'], secs = (t) => ((performance.now() - t) / 1000).toFixed(0) + ' s';
function loadMove(id) {
  const m = read('1-moves.json').find((q) => q.id === id), wall = unionShape(revive(m.blocks), m.id);
  return { ...m, before: { ...m.before, wall }, after: { ...m.after, wall } };
}
const JOINTS = ['sh', 'el', 'wr', 'hip', 'kn', 'an', 'toe'];
const jointGap = (P, Q) => { let g = len(sub(P.head, Q.head)); for (const k of JOINTS) for (const n of Object.keys(P[k])) g = Math.max(g, len(sub(P[k][n], Q[k][n]))); return g; };

// ---- the three stances ----
function searchOne(id, passive) {
  const seed = +(o.seed || 1), t0 = performance.now(), r = search(MP.stanceProblem(MP.makeMove(loadMove(id), { passive }), o.role), { seed });
  const all = r.ok ? [{ v: r.v, cost: r.cost }, ...(r.second ? [r.second] : []), ...r.runs.filter((q) => q.ok)].map((q) => ({ v: Array.from(q.v), cost: q.cost })) : [];
  save(`raw-${id}-${passive}-${o.role}-${seed}.json`, all); console.log(`${id} ${passive} ${o.role} ${seed}: ${r.ok ? r.cost.toFixed(4) : 'none: ' + r.blocked.join(', ')} | ${secs(t0)}`);
}
function stances(id, passive) {
  const m = loadMove(id), move = MP.makeMove(m, { passive }), body = BODIES[m.before.body.key], out = { id, passive, version: COST_VERSION };
  // of the stances within 10 % of the cheapest the one with the smallest movement from `prev` (as searchBench.js pick; a joint at least 10 cm elsewhere = another stance)
  const take = (key, prev) => {
    const pb = MP.stanceProblem(move, key), files = fs.readdirSync(o.dir).filter((f) => f.startsWith(`raw-${id}-${passive}-${key}-`));
    const runs = files.map(read), all = runs.flat().sort((a, b) => a.cost - b.cost); if (!all.length) throw new Error(`${id} ${passive}: no stance ${key}`);
    const list = []; for (const s of all) { if (s.cost > all[0].cost * 1.1) break; const P = stancePose(pb.situation, s.v); if (list.every((q) => jointGap(q.P, P) >= 0.1)) list.push({ v: s.v, cost: s.cost, P, move: prev && moveBetween(body, prev, P) }); }
    const best = prev ? list.reduce((a, b) => (b.move < a.move ? b : a)) : list[0], e = pb.eval(best.v), a = e.P.ang;
    console.log(`${id} ${passive} ${key}: seeds ${runs.map((q) => (q[0]?.cost ?? NaN).toFixed(4)).join(' ')} | ${list.length} different within 10 %, taken ${best.cost.toFixed(4)}${prev ? ` (moved ${(100 * best.move).toFixed(1)} cm; all: ${list.map((q) => `+${((q.cost / all[0].cost - 1) * 100).toFixed(0)}% ${(100 * q.move).toFixed(0)}`).join(', ')})` : ''} | hip-wall ${(100 * m.before.wall.dist(new Vector3(...e.P.X))).toFixed(0)} height ${(100 * e.P.xy[1]).toFixed(0)} turn ${(best.v[3] / D).toFixed(0)} elbows ${a.lh.eflex.toFixed(0)}/${a.rh.eflex.toFixed(0)} knees ${a.lf.kflex.toFixed(0)}/${a.rf.kflex.toFixed(0)}`);
    return best;
  };
  const A = take('A', null), R = take('R', A.P), G = take('G', R.P), B = take('B', G.P);
  for (const [k, q] of Object.entries({ A, R, G, B })) out[k] = { v: q.v, cost: q.cost };
  save(`stances-${id}-${passive}.json`, out);
}
const setup = (id, passive, extra = true) => { const m = loadMove(id); return { move: MP.makeMove(m, { passive, extra }), s: read(`stances-${id}-${passive}.json`), m }; };

function path(id, passive) {
  const { move, s } = setup(id, passive), t0 = performance.now(), seed = +(o.seed || 1);
  const p = MP.planPath(move, s.A.v, s.R.v, s.G.v, s.B.v, { seed, sweeps: +(o.sweeps || 12), evals: +(o.evals || 350), log: (k, J) => { if (k % 3 === 0) console.log(`  ${id} ${passive} ${seed} sweep ${k}: ${J.toFixed(2)} ${secs(t0)}`); } });
  save(`path-${id}-${passive}-${seed}.json`, { ...p, id, version: COST_VERSION }); const M = measure(move, p, 30);
  console.log(`${id} ${passive} seed ${seed}: J ${p.J.toFixed(3)} | ${M.text} | ${secs(t0)}`);
}

// ---- measuring ----
const TOL = 0.01; // 1 cm or 1°
const COMS = (E) => E.map((f) => f.forces?.com);
function measure(move, p, m = 60) {
  const F = MP.frames(p, m), E = MP.clock(move, F), r = { frames: F.length, bad: 0, small: 0, noBalance: 0, cost: 0, where: {}, hip: [0, 0, 0], turn: 0, effort: 0, lag: 0, extra: {}, strictBad: 0 };
  E.forEach((f, i) => {
    let worst = 0; for (const [k, x] of f.limits) if (x > 0) { worst = Math.max(worst, x); if (x > (r.where[k] || 0)) r.where[k] = x; }
    if (worst > TOL) r.bad++; else if (worst > 0) r.small++;
    if (!Number.isFinite(f.cost)) r.noBalance++; else if (f.cost > r.cost) { r.cost = f.cost; r.costAt = f.t; }
    r.lag = Math.max(r.lag, f.P.lag || 0);
    if (i) { const g = E[i - 1], d = len(sub(f.P.X, g.P.X)), dt = f.t - g.t; r.hip[f.phase] += d; if (dt > 1e-6) { r.turn = Math.max(r.turn, turnRate(g, f, dt)); if (Number.isFinite(f.cost)) r.effort += dt * f.cost; } }
  });
  const at = (ph) => E.filter((f) => f.phase <= ph).at(-1).t; r.time = [at(0), at(1) - at(0), at(2) - at(1)]; r.E = E; r.total = at(2);
  const top = Object.entries(r.where).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, x]) => `${k} ${(100 * x).toFixed(1)}`).join(', ');
  r.text = `${r.bad} wrong of ${r.frames} (${r.small} below 1 cm / 1°), no balance ${r.noBalance}, highest cost ${r.cost.toFixed(2)} at ${r.costAt?.toFixed(2)} s, effort × time ${r.effort.toFixed(2)}, hips ${r.hip.map((x) => (100 * x).toFixed(0)).join('/')} cm, time ${r.time.map((x) => x.toFixed(2)).join('/')} s, pelvis ≤ ${r.turn.toFixed(0)}°/s, limb short ${(100 * r.lag).toFixed(0)} cm${top ? ' | ' + top : ''}`;
  return r;
}
const turnRate = (a, b, dt) => { let tr = 0; for (const k of ['r', 'u', 'f']) tr += dot(a.P.pelvis[k], b.P.pelvis[k]); return Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) / D / dt; };

function show(id, passive) {
  const { move } = setup(id, passive), p = read(`path-${id}-${passive}-${o.seed || 1}.json`), M = measure(move, p), n = +(o.n || 12), r = (x) => String(Math.round(x)).padStart(4), wall = move.before.wall;
  console.log(`${id} ${passive}: ${M.text}\n   time ph  u    hip-wall height side | turn roll pitch | back flex lat rot | elbows | knees | neck turn | com side wall | cost | at a limit`);
  const F0 = move.before.frame, X0 = M.E[0].forces.com;
  for (let k = 0; k < n; k++) {
    const f = MP.poseAt(move, M.E, M.total * k / (n - 1)), a = f.P.ang, c = f.forces?.com;
    console.log(`  ${f.t.toFixed(2)}  ${f.phase} ${f.u.toFixed(2)} | ${r(100 * wall.dist(new Vector3(...f.P.X)))} ${r(100 * f.P.xy[1])} ${r(100 * f.P.xy[0])} | ${[3, 4, 5].map((i) => r(f.v[i] / D)).join('')} | ${[a.spine.flex, a.spine.lat, a.spine.rot].map(r).join('')} | ${r(a.lh.eflex)}${r(a.rh.eflex)} | ${r(a.lf.kflex)}${r(a.rf.kflex)} | ${r(a.neck.rot)}${r(a.neck.flex)} | ${c ? r(100 * dot(sub(c, X0), F0.u)) + r(100 * wall.dist(new Vector3(...c))) : ''} | ${f.cost.toFixed(2)} | ${[...f.limits].filter(([, x]) => x > -0.003).map(([q]) => q).slice(0, 6).join(', ')}`);
  }
}

// the body against itself ('own …') and the loose limb against other holds, deepest first
const near = (move, ph, e) => [...[...e.limits].filter(([k]) => k.startsWith('own ')), ...MP.extraLimits(move, ph, e.P)].sort((p, q) => q[1] - p[1]);
// the straight line, and how near the stances themselves are to those limits
function line(id, passive) {
  const { move, s } = setup(id, passive), M = measure(move, MP.straightPath(s.A.v, s.R.v, s.G.v, s.B.v), 40); console.log(`${id} ${passive} STRAIGHT LINE: ${M.text}`);
  for (const [k, ph, u, v] of [['A', 0, 0, s.A.v], ['R', 0, 1, s.R.v], ['R in the air', 1, 0, s.R.v], ['G in the air', 1, 1, s.G.v], ['G', 2, 0, s.G.v], ['B', 2, 1, s.B.v]]) {
    const e = MP.evalFrame(move, ph, u, v), x = near(move, ph, e).slice(0, 4);
    console.log(`  ${k}: cost ${e.cost.toFixed(4)} (search ${s[k[0]].cost.toFixed(4)}) | nearest to itself or a hold: ${x.map(([n, q]) => `${n} ${(100 * q).toFixed(1)}`).join(', ')}`);
  }
}

// ---- the tests on the saved paths, 60 frames per span ----
const say = (ok, text) => console.log((ok ? 'ok   ' : 'RED  ') + text);
function check(id, passive) {
  const { move, s } = setup(id, passive), seeds = (o.seeds || '1,2').split(',').filter((k) => fs.existsSync(file(`path-${id}-${passive}-${k}.json`))), tag = `${id} ${passive}`;
  for (const k of seeds) {
    const p = read(`path-${id}-${passive}-${k}.json`), M = measure(move, p), E = M.E, first = E[0], last = E.at(-1);
    say(!M.bad && !M.noBalance, `${tag} seed ${k}: ${M.text}`);
    // 1. ends = A and B, contacts on their holds in every phase
    const gap = (P, Q) => jointGap(P, Q), PA = stancePose(MP.stanceProblem(move, 'A').situation, s.A.v), PB = stancePose(MP.stanceProblem(move, 'B').situation, s.B.v);
    const under = (P, n) => { const A = P.footAx[n], [x, y] = P.on[n]; return add(add(P.toe[n], mul(A.sole, x)), mul(A.r, (n === 'lf' ? 1 : -1) * y)); }; // the point of the sole that stands on the hold
    let slip = 0; for (const f of E) { const S = f.phase === 2 ? move.after : move.before; for (const [n, c] of Object.entries(S.limbs)) if (!(f.phase === 1 && n === move.limb)) slip = Math.max(slip, n[1] === 'h' ? Math.max(len(sub(f.P.wr[n], c.wrist)), Math.abs(len(sub(f.P.el[n], f.P.wr[n])) - move.before.body.arm[n][1])) : Math.max(len(sub(under(f.P, n), c.p)), Math.abs(len(sub(f.P.kn[n], f.P.an[n])) - move.before.body.leg[n][1]))); }
    say(gap(first.P, PA) < 1e-9 && gap(last.P, PB) < 1e-9 && Math.abs(first.cost - s.A.cost) < 1e-9 && Math.abs(last.cost - s.B.cost) < 1e-9 && slip < 1e-6, `  ends = A and B (${(1000 * Math.max(gap(first.P, PA), gap(last.P, PB))).toExponential(1)} mm), contacts stay (${(1000 * slip).toExponential(1)} mm)`);
    // (information) how far the contact moves along the sole while the foot stands: the foot rolls or slides over its hold when it turns
    const roll = {}; for (let i = 1; i < E.length; i++) for (const n of ['lf', 'rf']) if (n !== move.limb && E[i].P.on[n] && E[i - 1].P.on[n]) roll[n] = (roll[n] || 0) + Math.hypot(...E[i].P.on[n].map((x, k) => x - E[i - 1].P.on[n][k]));
    console.log(`     contact along the sole of a standing foot, whole move: ${Object.entries(roll).map(([n, x]) => `${n} ${(100 * x).toFixed(1)} cm`).join(', ')}`);
    // the body does not jump where the phase changes, nor between two frames (largest speed of a joint)
    let jump = 0, fast = 0, where = ''; for (let i = 1; i < E.length; i++) { const g = jointGap(E[i - 1].P, E[i].P), dt = E[i].t - E[i - 1].t; if (dt < 1e-9) jump = Math.max(jump, g); else if (g / dt > fast) { fast = g / dt; where = `phase ${E[i].phase} u ${E[i].u.toFixed(2)}`; } }
    say(jump < 1e-3, `  jump at a phase border ${(1000 * jump).toFixed(2)} mm; fastest joint ${fast.toFixed(2)} m/s (${where})`);
    // 5. pelvis
    say(M.turn <= 100.5, `  pelvis at most ${M.turn.toFixed(1)}°/s, whole move ${M.total.toFixed(2)} s`);
    // what the search does not limit: pad, the moving hand / foot against its OWN old and new hold, body parts against each other
    let pad = Infinity, own = 0, ownAt = ''; const top = {};
    for (const f of E) {
      for (const P of [f.P]) for (const q of [P.X, ...Object.values(P.kn), ...Object.values(P.an), ...Object.values(P.toe)]) pad = Math.min(pad, q[1] - move.before.floor);
      if (f.phase === 1) { const L = move.limb, tip = L[1] === 'f' ? f.P.toe[L] : f.P.grip[L]; for (const h of move.airObstacles.filter((q) => q.own.includes(L))) { const x = h.r - len(sub(tip, h.p)); if (x > own) { own = x; ownAt = `u ${f.u.toFixed(2)}`; } } }
      for (const [n, x] of near(move, f.phase, f)) { const g = n.replace(/ \d+$/, ''); top[g] = Math.max(top[g] ?? -9, x); }
    }
    const close = Object.entries(top).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([n, x]) => `${n} ${(100 * x).toFixed(1)}`).join(', ');
    console.log(`     lowest joint ${(100 * pad).toFixed(0)} cm above the pad; middle of the moving hand / ball of the foot at most ${(100 * own).toFixed(1)} cm inside its own old or new hold ${ownAt}; nearest to itself or a hold (cm): ${close}`);
  }
  // 3. same seed = same path (one short run, twice)
  if (o.again) { const run = () => JSON.stringify(MP.planPath(MP.makeMove(loadMove(id), { passive }), s.A.v, s.R.v, s.G.v, s.B.v, { seed: 7, sweeps: 1, evals: 24 }).C); say(run() === run(), `${tag}: same seed = same path`); }
  // 4. the straight line fails, otherwise the test measures nothing
  const L = measure(move, MP.straightPath(s.A.v, s.R.v, s.G.v, s.B.v)); say(L.bad > 0, `${tag} straight line: ${L.bad} wrong of ${L.frames}, no balance ${L.noBalance}`);
}
// 6. random intermediate stances, independent of the smooth path: A → R on four contacts, R → G in the air (G = just grabbed, its own search), G → B on the new contacts
function connect(id, passive) {
  const { move, s } = setup(id, passive), seed = +(o.seed || 1), t0 = performance.now(), F = o.via && MP.frames(read(`path-${id}-${passive}-${o.via}.json`), 2), b = MP.nearTurns(s.A.v, F ? F.find((f) => f.phase === 1).v : s.R.v); let still = 0;
  for (let k = 0; k <= 40; k++) if (!(MP.evalFrame(move, 1, k / 40, b).cost < 300)) still++;
  const raw = fs.readdirSync(o.dir).filter((f) => f.startsWith(`raw-${id}-${passive}-G-`)).flatMap(read).sort((x, y) => x.cost - y.cost), alike = raw.filter((q) => q.cost <= raw[0].cost * 1.1), body = BODIES[setup(id, passive).m.before.body.key];
  if (!raw.length) { say(false, `${id} ${passive}: no stance G (just grabbed)`); return; }
  const PR = stancePose(MP.stanceProblem(move, 'R').situation, b), of = (q) => moveBetween(body, PR, stancePose(MP.stanceProblem(move, 'G').situation, q.v)), G = alike.reduce((x, y) => (of(y) < of(x) ? y : x)), g = MP.nearTurns(b, F ? F.find((f) => f.phase === 2).v : G.v), c = MP.nearTurns(g, s.B.v), out = [];
  console.log(`${id} ${passive}: just grabbed costs ${G.cost.toFixed(3)}; reach with the body still in R: ${still} of 41 wrong`);
  for (const [name, phase, from, to] of [['A → R', 0, s.A.v, b], ['R → grab', 1, b, g], ['grab → B', 2, g, c]]) {
    if (o.phase && +o.phase !== phase) continue;
    const r = MP.connect(move, phase, from, to, { seed, tries: +(o.tries || 6000) }); out.push(r);
    say(r.ok, `${id} ${passive} planner ${name}: ${r.ok ? `path of ${r.path.length - 1} pieces` : 'no path'} after ${r.tries} tries, ends allowed ${r.ends}, ${secs(t0)}; in the way: ${r.blocked.map(([k, x]) => `${k} ${x}×`).join(', ')}`);
  }
}

// All paths for the page: per move and variant the cheapest of the saved seeds
function exportAll() {
  const out = { version: COST_VERSION, note: 'v = the 17 numbers of src/stancePose.js; t in s; phase 0 = four old holds, 1 = the limb in the air (u = 0..1), 2 = four new holds', moves: {} }, r6 = (x) => +x.toFixed(9);
  for (const id of IDS) for (const passive of PASSIVE) {
    const { move, s } = setup(id, passive), all = fs.readdirSync(o.dir).filter((f) => f.startsWith(`path-${id}-${passive}-`)).map(read).sort((a, b) => a.J - b.J), p = all[0], M = measure(move, p), tip = (P) => (move.kind === 'h' ? P.grip : P.toe)[move.limb];
    (out.moves[id] ||= {})[passive] = { name: id === 'foot' ? 'Foot move on the vertical wall (vert-1, right foot)' : 'Hand move on the 20° overhang (over20-1, left hand)', seed: p.seed, J: p.J, seeds: all.map((q) => [q.seed, q.J]), total: M.total, stances: { A: s.A, release: s.R, grab: s.G, B: s.B }, spans: p.spans, C: p.C,
      frames: M.E.map((f) => ({ t: r6(f.t), phase: f.phase, u: r6(f.u), v: f.v, cost: f.cost, hip: f.P.X.map(r6), tip: tip(f.P).map(r6), com: f.forces?.com?.map(r6) })) };
    console.log(`${id} ${passive}: seed ${p.seed} of ${all.map((q) => `${q.seed} (${q.J.toFixed(3)})`).join(', ')} | ${M.text}`);
  }
  save('paths.json', out);
}

// How even is the movement? Per joint the speed over 1/30 s (what one sees), its top and the largest change from one such step to the next
function smoothness(id, passive) {
  const { move } = setup(id, passive), dt = 1 / 30;
  for (const k of (o.seeds || '1').split(',')) {
    const M = measure(move, read(`path-${id}-${passive}-${k}.json`)), n = Math.floor(M.total / dt), P = Array.from({ length: n + 1 }, (_, i) => MP.poseAt(move, M.E, i * dt)), rows = [];
    for (const j of ['X', 'head', ...JOINTS.flatMap((q) => Object.keys(P[0].P[q]).map((m) => `${q}.${m}`))]) {
      const at = (f) => { const [q, m] = j.split('.'); return m ? f.P[q][m] : f.P[q]; }, v = P.slice(1).map((f, i) => sub(at(f), at(P[i])).map((x) => x / dt)), s = v.map(len), dv = v.slice(1).map((x, i) => len(sub(x, v[i]))), a = s.indexOf(Math.max(...s)), b = dv.indexOf(Math.max(...dv));
      rows.push([j, s[a], a * dt, dv[b], (b + 1) * dt]);
    }
    const b1 = M.time[0], b2 = b1 + M.time[1];
    console.log(`${id} ${passive} seed ${k} (lets go ${b1.toFixed(2)}, grabs ${b2.toFixed(2)}, end ${M.total.toFixed(2)} s) | hips top ${rows[0][1].toFixed(2)} m/s, change ${rows[0][3].toFixed(2)} at ${rows[0][4].toFixed(2)} | largest changes: ${rows.sort((x, y) => y[3] - x[3]).slice(0, 6).map((q) => `${q[0]} ${q[3].toFixed(2)} m/s at ${q[4].toFixed(2)} (top ${q[1].toFixed(2)} at ${q[2].toFixed(2)})`).join(', ')}`);
    // what the limb still carries in the last pose before letting go, and carries at once after grabbing (% of the body weight)
    const load = (f) => { const F = f.forces; return F?.F?.[move.limb] ? (100 * len(F.F[move.limb]) / F.W).toFixed(0) : '-'; }, i = M.E.findIndex((f) => f.phase === 1), g = M.E.findIndex((f) => f.phase === 2);
    console.log(`     the limb carries ${load(M.E[0])} % at the start, ${load(M.E[i - 1])} % in the last pose before letting go, ${load(M.E[g])} % right after grabbing, ${load(M.E.at(-1))} % at the end; cost ${M.E[i - 1].cost.toFixed(2)} → ${M.E[i].cost.toFixed(2)} and ${M.E[g - 1].cost.toFixed(2)} → ${M.E[g].cost.toFixed(2)}`);
  }
}

// One knee in steps of 1/30 s: angle, how much hip–ankle is short of the full leg, swivel number, step of the knee and of the hip (--knee=lf --from= --to= in s)
function knee(id, passive) {
  const { move } = setup(id, passive), M = measure(move, read(`path-${id}-${passive}-${o.seed || 1}.json`)), n = o.knee || 'lf', l = move.before.body.leg[n]; let p = null;
  for (let t = +(o.from || 0); t <= +(o.to || 9) && t <= M.total; t += 1 / 30) {
    const f = MP.poseAt(move, M.E, t), P = f.P; console.log(`  ${t.toFixed(2)} s ph ${f.phase} | ${n} knee ${P.ang[n].kflex.toFixed(1)}° | leg short ${(1000 * (l[0] + l[1] - len(sub(P.hip[n], P.an[n])))).toFixed(1)} mm | swivel ${(f.v[n === 'lf' ? 11 : 12] / D).toFixed(0)}° | knee moved ${p ? (100 * len(sub(P.kn[n], p.kn[n]))).toFixed(1) : '-'} cm, hip joint ${p ? (100 * len(sub(P.hip[n], p.hip[n]))).toFixed(1) : '-'} cm`); p = P;
  }
}

const RUN = { search: searchOne, stances, path, show, line, check, connect, smoothness, knee };
if (cmd) { if (!(RUN[cmd] || cmd === 'export') || !o.dir) console.log(`commands: ${Object.keys(RUN).join(' | ')} | export, with --dir=<folder>`); else if (cmd === 'export') exportAll(); else for (const id of IDS) for (const passive of PASSIVE) RUN[cmd](id, passive); }
