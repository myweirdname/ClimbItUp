// EXAMPLES for the net (src/poseNet.js), out of whole moves with the code as it is now. Node only; it computes for hours, so it is never started by the game or by a test.
//
//   node tools/netExamples.js make  <folder> [slot] [slots] [walls]   climbs on made walls (netWalls.js) and writes every move with its answers to <folder>/w<slot>.jsonl. Several slots can run next to each other;
//                                                                     started again it goes on with the next wall. A file STOP in the folder ends it
//   node tools/netExamples.js again <folder>                          after a change of the body or the cost: every kept answer is finished again with the code of now, which is much cheaper than a new move. Only a move whose
//                                                                     own answer no longer holds is worked out anew. The old file stays as .old
//   node tools/netExamples.js count <folder>                          how many, and whether they belong to the code of now
// Then: python tools/netTrain.py <folder> <tag> …                     → <folder>/<tag>.js, to be put in place of src/poseNetWeights.js by hand
//
// AN EXAMPLE = one move of one limb: { id, seed, gen, kind, sort, ver, on, next, frame, A, ok, why, ans: [{ c, v, y, used }], x }. A = the pose before it · ans = every different stance after the move that the click has found,
// cheapest first · used = the path ends in that one, so it can really be reached · x, y = the same as the net sees it. Failed moves are kept too, but not learned from: the net never says that something cannot be done.
// The body comes from plan/hall.json (tools/hallData.js), as for tools/planHall.js.
import './netNode.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { makeWall, frameOf, makeRng, GEN } = await import('./netWalls.js'), { makeSituation, pathSituations, hash } = await import('../src/situation.js'), { KINDS } = await import('../src/stanceJobs.js'), { COST_VERSION } = await import('../src/stanceCost.js'), { SHAPE } = await import('../src/thickness.js'), { tooFar } = await import('../src/reachProof.js');
const { inputOf, toNet, placeOf, mirrorOf, bodyMark, INPUT, PARTS, POSE, UNIT, TURNS, MIRROR } = await import('../src/poseNet.js');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), LIMBS = ['lh', 'rh', 'lf', 'rf'], PAIR = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' }, isHand = (n) => n[1] === 'h', round = (x, k) => Math.round(x * k) / k;
const [what, folder, slot = 0, slots = 1, walls = Infinity] = process.argv.slice(2), at = (f) => path.join(folder, f), body = JSON.parse(fs.readFileSync(path.join(ROOT, 'plan/hall.json'), 'utf8')).body; body.shape = SHAPE[body.key] || null;

// What an example belongs to. code = the print of everything a move is made of, also without a new version number
const files = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith('.js') && !['version.js', 'poseNetWeights.js', 'main.js'].includes(f.name)).map((f) => `${d}/${f.name}`).sort();
const ver = { cost: COST_VERSION, body: bodyMark(body), input: INPUT, code: hash([...files('src'), ...files('src/body'), ...files('src/hall')].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n')) }, current = (r) => JSON.stringify(r.ver) === JSON.stringify(ver);

// ---- one move ----
const jobOf = (wall, on, next, frame, A) => { const { before, after } = pathSituations(body, wall.grips, on, next, { frame, floor: wall.floor }); return { kind: 'fast', limb: next.n, before, after, A, passive: 'measured' }; };
const runner = (kind, ctx, seen) => Object.assign(async (list) => list.map((t) => { const r = structuredClone(kind.task(ctx, structuredClone(t))); seen?.(t, r); return r; }), { workers: 1 }); // (in this process, one at a time: the answer does not depend on the number of workers)
const far = (move, a, b) => Math.hypot(...a.slice(0, 17).map((x, i) => { let d = x - b[i]; if (TURNS.includes(i)) d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); return d / move.scale[i]; }));
function different(move, list) { const o = []; for (const q of list.sort((a, b) => a.cost - b.cost)) { const p = o.find((p) => Math.abs(p.cost - q.cost) < 0.01 * p.cost && far(move, p.v, q.v) < 1); if (!p) o.push(q); else p.used ||= q.used; } return o; } // (within 1 % and one typical step = the same stance [assumption])
async function whole(wall, on, next, frame, A) { // the whole move as a click works it out
  const job = jobOf(wall, on, next, frame, A), kind = KINDS.fast, move = kind.open(job, wall.shape), found = [], r = await kind.plan(job, move, runner(kind, move, (t, q) => { if (t.stance === 'B' && q.ok) found.push({ cost: q.cost, v: q.v }); }));
  if (r.ok) found.push({ cost: r.costB, v: Array.from(r.S.B), used: true }); return { move, r, ans: different(move, found) };
}
function row(move, A, r, ans, more) {
  const place = placeOf(move), x = inputOf(move, A); return { ...more, ver, A: A.map((q) => round(q ?? 1, 1e9)), ok: !!r.ok, why: r.why || undefined, ans: ans.filter((q, i) => i < 8 || q.used).map((q) => ({ c: round(q.cost, 1e9), v: q.v.map((k) => round(k, 1e9)), y: toNet(place, q.v).map((k) => round(k, 1e4)), ...(q.used ? { used: true } : {}) })), x: Buffer.from(x.buffer).toString('base64') };
}

// ---- climbing ----
// Two sorts of moves: 'random' (70 %) = any limb to any hold that is not proven too far, spread over directions, distances and sorts of holds, so that the net also sees what a player may try; 'logical' (30 %) = the limb that is
// furthest behind goes on towards a goal. Every move starts in the stance where the one before it ended, as in the game. [the shares are an assumption]
const DIST = (d) => (d < 0.35 ? 0 : d < 0.7 ? 1 : 2), FEET = 1.25; // m: classes of distance · feet below the hands [assumption]
async function* climb(wall, starts = 2, moves = 6) {
  const r = makeRng(Math.imul(wall.seed, 0x2545F491) ^ 77), R = (a, b) => a + (b - a) * r(), one = (l) => l[Math.floor(r() * l.length)], pl = wall.place, ids = Object.keys(pl).map(Number), spread = (l, f) => { const m = new Map(); for (const x of l) { const k = f(x); m.set(k, [...(m.get(k) || []), x]); } return one([...m.values()]); };
  const nearest = (a, b, used, most) => { let o = null; for (const i of ids) if (!used.includes(i)) { const d = Math.hypot(pl[i][0] - a, pl[i][1] - b); if (d < most) { most = d; o = i; } } return o; };
  const sense = (on, n, i) => i !== on[n] && !LIMBS.some((m) => isHand(m) !== isHand(n) && on[m] === i) && (!isHand(n) || on[PAIR[n]] != null), late = (on, n, i, frame) => tooFar(pathSituations(body, wall.grips, on, { n, hold: i }, { frame, floor: wall.floor }).after);
  for (let s = 0, tries = 0; s < starts && tries < 30; tries++) {
    const a = R(-1, 1) * Math.max(0, wall.wide / 2 - 0.5), b = R(0.45, Math.max(0.6, wall.long - 1.3)), up = R(0.95, 1.65); let on = {};
    for (const [n, x, y] of [['lf', a - R(0.12, 0.35), b], ['rf', a + R(0.12, 0.35), b], ['lh', a - R(0.12, 0.35), b + up], ['rh', a + R(0.12, 0.35), b + up]]) on[n] = nearest(x, y + R(-0.15, 0.15), Object.values(on), 0.35);
    if (LIMBS.some((n) => on[n] == null)) continue; const frame = frameOf(wall.shape, LIMBS.map((n) => (isHand(n) ? wall.grips[on[n]].hand[0] : wall.grips[on[n]].foot[0].ankle))), situation = makeSituation(body, wall.grips, on, { frame, floor: wall.floor }); if (tooFar(situation)) continue;
    const job = { kind: 'first', situation, role: 'rest', passive: 'measured' }, pb = KINDS.first.open(job, wall.shape), start = await KINDS.first.plan(job, pb, runner(KINDS.first, pb)); if (!start.ok) continue; s++;
    let A = Array.from(start.v), last = null, failed = 0; const sort = r() < 0.3 ? 'logical' : 'random', g = r() < 0.75 ? [R(-0.35, 0.35), 1] : [r() < 0.5 ? -1 : 1, R(-0.4, 0.6)], goal = g.map((x) => x / Math.hypot(...g)), along = (p) => p[0] * goal[0] + p[1] * goal[1];
    for (let k = 1; k <= moves && failed < 3; k++) {
      const own = LIMBS.filter((n) => on[n] != null), mid = [0, 1].map((i) => own.reduce((t, n) => t + pl[on[n]][i] / own.length, 0)); let next = null;
      if (sort === 'random') for (let t = 0; t < 12 && !next; t++) {
        const free = LIMBS.filter((n) => on[n] == null), n = free.length && r() < 0.4 ? one(free) : one(LIMBS), p = on[n] != null ? pl[on[n]] : mid; if (!isHand(n) && on[n] != null && r() < 0.06) { next = { n, hold: null }; break; } // (now and then a foot lets go)
        const l = ids.filter((i) => sense(on, n, i)).map((i) => { const x = pl[i][0] - p[0], y = pl[i][1] - p[1]; return { i, way: Math.round(Math.atan2(y, x) / (Math.PI / 4)) & 7, far: DIST(Math.hypot(x, y)), d: Math.hypot(x, y), type: wall.grips[i].type }; }).filter((q) => q.d < 1.7);
        for (let u = 0; u < 25 && l.length && !next; u++) { const q = one(spread(spread(spread(l, (z) => z.way), (z) => z.far), (z) => z.type)); if (late(on, n, q.i, frame)) l.splice(l.indexOf(q), 1); else next = { n, hold: q.i }; }
      } else for (const n of LIMBS.filter((m) => m !== last).sort((x, y) => behind(x) - behind(y))) {
        const p = on[n] != null ? pl[on[n]] : [mid[0], mid[1] - FEET / 2], d = R(0.3, 0.6), i = nearest((p[0] + mid[0] + (n[0] === 'l' ? -0.2 : 0.2)) / 2 + goal[0] * d, p[1] + goal[1] * d, own.filter((m) => m !== PAIR[n]).map((m) => on[m]), 0.35);
        if (i != null && sense(on, n, i) && !(on[n] != null && along(pl[i]) - along(p) < 0.1) && !late(on, n, i, frame)) { next = { n, hold: i }; break; }
      }
      function behind(n) { return on[n] == null ? -9 : along(pl[on[n]]) + (isHand(n) ? 0 : FEET * goal[1]); }
      if (!next) break; const t0 = performance.now(), { move, r: q, ans } = await whole(wall, on, next, frame, A);
      yield row(move, A, q, ans, { id: `${wall.seed}-${s}-${k}`, seed: wall.seed, gen: GEN, kind: wall.kind, sort, on, next, frame, ms: Math.round(performance.now() - t0) });
      if (!q.ok) { failed++; last = next.n; continue; } on = { ...on, [next.n]: next.hold }; A = Array.from(q.S.B); last = next.n;
    }
  }
}

// ---- the commands ----
const rows = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }), all = () => fs.readdirSync(folder).filter((f) => /^w\d+\.jsonl$/.test(f)), stopped = () => fs.existsSync(at('STOP'));
const meta = () => fs.writeFileSync(at('meta.json'), JSON.stringify({ ver, parts: Object.fromEntries(Object.entries(PARTS).map(([n, p]) => [n, p.size])), mirror: mirrorOf(), pose: { size: POSE, unit: UNIT, turns: TURNS, mirror: MIRROR } })); // (all that netTrain.py has to know about the numbers)
if (what === 'make') {
  fs.mkdirSync(folder, { recursive: true }); meta(); const f = at(`w${slot}.jsonl`), mark = at(`w${slot}.seed`), old = fs.existsSync(f) ? rows(f).find((r) => !current(r)) : null; if (old) throw new Error('the examples here were made with other code: run "again" first');
  for (let n = fs.existsSync(mark) ? +fs.readFileSync(mark, 'utf8') + 1 : 0, done = 0; done < +walls && !stopped(); n++, done++) { const seed = 1 + +slot + n * +slots; fs.writeFileSync(mark, String(n)); for await (const r of climb(makeWall(seed, body.foot))) { fs.appendFileSync(f, JSON.stringify(r) + '\n'); if (stopped()) break; } }
} else if (what === 'again') {
  const sum = { same: 0, finished: 0, anew: 0, gone: 0 };
  for (const name of all()) {
    const out = at(name + '.new'), have = new Set(fs.existsSync(out) ? rows(out).map((r) => r.id) : []); // (stopped halfway: it goes on)
    for (const old of rows(at(name))) {
      if (have.has(old.id)) continue; if (stopped()) process.exit(0); const keep = (r) => fs.appendFileSync(out, JSON.stringify(r) + '\n'); if (current(old)) { sum.same++; keep(old); continue; } if (old.gen !== GEN) { sum.gone++; continue; }
      const { id, seed, gen, kind, sort, on, next, frame } = old, wall = makeWall(seed, body.foot), job = jobOf(wall, on, next, frame, old.A), move = KINDS.fast.open(job, wall.shape), finish = (stance, v) => KINDS.fast.task(move, { do: 'down', stance, v }), more = { id, seed, gen, kind, sort, on, next, frame };
      const a = finish('A', old.A); if (!a.ok) { sum.gone++; continue; } const ans = different(move, old.ans.map((q) => ({ ...finish('B', q.v), used: q.used })).filter((q) => q.ok).map(({ cost, v, used }) => ({ cost, v, used }))); // (the pose before it settles first: without that pose there is no such move any more)
      if (old.ok && ans.some((q) => q.used)) { sum.finished++; keep(row(move, a.v, { ok: true }, ans, more)); } else { sum.anew++; const w = await whole(wall, on, next, frame, a.v); keep(row(w.move, a.v, w.r, w.ans, more)); }
    }
    if (!fs.existsSync(out)) fs.writeFileSync(out, ''); fs.renameSync(at(name), at(name + '.old')); fs.renameSync(out, at(name));
  }
  meta(); console.log(sum);
} else if (what === 'count') { const l = all().flatMap((f) => rows(at(f))); console.log({ examples: l.length, possible: l.filter((r) => r.ok).length, ofNow: l.filter(current).length, walls: new Set(l.map((r) => r.seed)).size, ver }); } else console.log('make | again | count, see the top of this file');
