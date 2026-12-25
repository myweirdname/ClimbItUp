// Step 1, building step 1: tests of situation.js (holds → situation → key) and of withFloor (wallShape.js: wall + crash pad).
//
//   Node:     node tools/situationTest.js   (own stub for 'three'; saved stances are not in the repository: their folder in the environment variable CLIMB_SAVED, without it that part is skipped)
const NODE = typeof process !== 'undefined' && !!process.versions?.node;

// ---- the few things of three.js that the imported files need in Node ----
function stubThree() {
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
    crossVectors(a, b) { return this.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
    lengthSq() { return this.dot(this); }
    length() { return Math.sqrt(this.dot(this)); }
    normalize() { return this.divideScalar(this.length() || 1); }
    distanceToSquared(a) { const x = this.x - a.x, y = this.y - a.y, z = this.z - a.z; return x * x + y * y + z * z; }
    distanceTo(a) { return Math.sqrt(this.distanceToSquared(a)); }
    lerp(a, t) { return this.set(this.x + (a.x - this.x) * t, this.y + (a.y - this.y) * t, this.z + (a.z - this.z) * t); }
  }
  const src = `export ${Vector3} export class Vector2 {} export class Quaternion { setFromRotationMatrix() { return this; } }
    export class Matrix4 { makeBasis() { return this; } } export class Box3 {} export const MathUtils = { degToRad: (d) => d * Math.PI / 180 };`;
  return `data:text/javascript,${encodeURIComponent(src)}`;
}
if (NODE) {
  const url = stubThree(), { registerHooks } = await import('node:module');
  registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.startsWith('https://cdn.jsdelivr.net/npm/three@') ? { url, shortCircuit: true } : next(spec, ctx)) });
}
const THREE = await import('three');
const { makeSituation, moveSituations, hangSituation, situationKey, wallKey, reachOf, gripsOf, bodyData, frameData, frameOfStart } = await import('../src/situation.js');
const { wall, withFloor, planeShape } = await import('../src/wallShape.js');
const { SHOE } = await import('../src/thickness.js');
const { unionShape } = await import('../src/hall/hallShape.js');
const { makeProblem, COST_VERSION } = await import('../src/stanceCost.js');

const LIMBS = ['lh', 'rh', 'lf', 'rf'], PAIR = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
function report() {
  const lines = [];
  let bad = 0;
  return { lines, say: (ok, text) => { if (!ok) bad++; lines.push(`${ok ? 'ok  ' : 'FAIL'}  ${text}`); }, info: (text) => lines.push(`      ${text}`),
    done: () => ({ green: !bad, failed: bad, text: lines.join('\n') }) };
}
// largest difference between the numbers of two plain objects (Infinity = other keys, lengths or texts)
function diff(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b);
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k) => !(k in b))) return Infinity;
    return Math.max(0, ...ka.map((k) => diff(a[k], b[k])));
  }
  return a === b ? 0 : Infinity;
}

// ---------- 1. synthetic holds: keys, order, R and G ----------
function fakeGrips(list) {
  return Object.fromEntries(list.map(([id, x, y, type = 'jug']) => {
    const at = (dx) => ({ ankle: [x + dx, y + 0.1, 0.16], ball: [x + dx, y + 0.06, 0.05] });
    return [id, { id, type, pos: [x, y, 0.03], r: 0.07, side: [1, 0, 0], up: [0, 1, 0], out: [0, 0, 1],
      hand: { 0: [x, y - 0.02, 0.1], '-1': [x - 0.05, y - 0.02, 0.1], 1: [x + 0.05, y - 0.02, 0.1] }, foot: { 0: at(0), '-1': at(-0.05), 1: at(0.05) } }];
  }));
}
function keysTest(say) {
  const body = { key: 'test', arm: { lh: [0.28, 0.28], rh: [0.28, 0.28] }, leg: { lf: [0.44, 0.44], rf: [0.44, 0.44] }, foot: 0.14,
    torso: { hip: { l: [-0.08, -0.07, 0], r: [0.08, -0.07, 0] }, sh: { l: [-0.15, 0.4, 0], r: [0.15, 0.4, 0] } } };
  const list = [['a', -0.3, 2], ['b', 0.3, 2.1], ['c', -0.2, 0.8, 'edge'], ['d', 0.25, 0.9, 'edge'], ['e', 0.1, 2.5], ['far', 0, 9]];
  const grips = fakeGrips(list), shuffled = fakeGrips([...list].reverse()), frame = { o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] };
  const opts = { frame, floor: 0.3 }, on = { lh: 'a', rh: 'b', lf: 'c', rf: 'd' }, key = (S, role = 'rest') => situationKey(S, { role, wall: 'w1' });
  const S = makeSituation(body, grips, on, opts);
  // two routes to the same holds: by moves (the next one still in the call) and straight
  const other = makeSituation(body, shuffled, { rf: 'd', lf: 'c', rh: 'b', lh: 'a' }, opts);
  say(key(S) === key(other) && diff(S, other) === 0, 'other order of holds and limbs: same situation, same key');
  const m1 = moveSituations(body, grips, { ...on, rh: 'e' }, { n: 'rh', hold: 'b' }, opts), back = makeSituation(body, grips, { ...on, rh: m1.G ? 'b' : null }, opts);
  say(key(back) === key(S), 'holds reached by a move (rh e → b): same key as straight');
  say(diff(m1.G.limbs, S.limbs) === 0, 'G has the limbs of the situation after the move');
  const withNext = makeSituation(body, grips, on, { ...opts, next: { n: 'rh', hold: 'e' } });
  say(key(withNext) === key(S), "role 'rest' does not depend on the next move");
  const { R, G } = moveSituations(body, grips, on, { n: 'rh', hold: 'e' }, opts);
  say(R.next.n === 'rh' && diff(R.next, G.next) === 0 && diff(R.obstacles.map((h) => h.p), G.obstacles.map((h) => h.p)) === 0, 'R and G: same next, same holds in the way');
  say(key(R, 'R') !== key(G, 'G') && key(R, 'R') !== key(S) && key(S) !== situationKey(S, { wall: 'w2' }) && key(S) !== situationKey(S, { wall: 'w1', passive: 'penalty' })
    && key(S) !== situationKey(S, { wall: 'w1', version: 'x' }) && key(S) !== key(makeSituation(body, grips, on, { frame })), 'key differs by role, wall, variant, version, pad');
  { // another shoe = another key (the shoe decides where a foot can stand); with the shoe of the saved sets the key has no extra part, so those still fit
    const erika = () => makeSituation({ ...body, key: 'ErikaArcher.glb' }, grips, on, opts), shoe = SHOE['ErikaArcher.glb'], was = shoe.pitch, before = key(erika());
    shoe.pitch = was + 1; const after = key(erika()); shoe.pitch = was;
    say(before !== after && key(erika()) === before, 'key differs with another shape of the shoe');
    say(!before.split('|')[3].includes('+'), 'the shoe of the saved sets adds nothing to the key (a changed SHOE needs the sets computed again)');
  }
  say(S.obstacles.length === 5 && S.obstacles.every((h) => h.p[1] < 5), `holds out of reach (${reachOf(body).toFixed(2)} m) are left out`);
  say(S.obstacles.find((h) => h.p[0] === -0.3).own.join() === 'lh', 'own hold of a limb is marked');
  // two hands on one hold: each its half; in G the partner stays where it was
  const match = moveSituations(body, grips, on, { n: 'rh', hold: 'a' }, opts), after = makeSituation(body, grips, { ...on, rh: 'a' }, opts);
  say(match.G.limbs.rh.wrist[0] === grips.a.hand['1'][0] && match.G.limbs.lh.wrist[0] === grips.a.hand['0'][0] && after.limbs.lh.wrist[0] === grips.a.hand['-1'][0],
    'matching: G keeps the partner, the situation after the move gives both their half');
  say(match.R.next.at[0] === grips.a.hand['1'][0], 'matching: the target is the own half');
  // letting go
  const off = moveSituations(body, grips, on, { n: 'lf', hold: null }, opts);
  say(off.R.next === null && off.G === null && !makeSituation(body, grips, { ...on, lf: null }, opts).limbs.lf, 'a limb that lets go: no G; absent = free');
  const two = { lh: 'a', rh: 'b', lf: null, rf: null }, hang = hangSituation(body, grips, two, 'rh', opts);
  say(hang && Object.keys(hang.limbs).join() === 'lh' && key(hang) === key(makeSituation(body, grips, { lh: 'a' }, opts)) && hangSituation(body, grips, on, 'rh', opts) === null && hangSituation(body, grips, { ...two, lh: null, lf: 'c' }, 'rh', opts) === null, 'hanging between two holds: only when one hand is all that carries');
  say(JSON.stringify(S) === JSON.stringify(JSON.parse(JSON.stringify(S))), 'plain data (survives JSON)');
}

// ---------- 2. withFloor: every function against the smaller of wall and floor ----------
function floorTest(say) {
  const y = 0.3, base = planeShape(V([0, 0, 0]), V([0, -0.3, 1])), w = withFloor(base, y), floor = planeShape(V([0, y, 0]), V([0, 1, 0]));
  let worst = 0, s = 3;
  const rnd = (a, b) => a + (b - a) * ((s = (s * 16807) % 2147483647) / 2147483647), out = new THREE.Vector3(), want = new THREE.Vector3();
  for (let i = 0; i < 2000; i++) {
    const p = V([rnd(-1, 1), rnd(-0.2, 2), rnd(-0.3, 1)]), q = V([rnd(-1, 1), rnd(-0.2, 2), rnd(-0.3, 1)]), near = base.dist(p) <= floor.dist(p) ? base : floor;
    worst = Math.max(worst, Math.abs(w.dist(p) - near.dist(p)), w.normal(p, out).distanceTo(near.normal(p, want)), w.closest(p, out).distanceTo(near.closest(p, want)),
      Math.abs(w.segDist(p, q) - Math.min(base.segDist(p, q), floor.segDist(p, q))));
  }
  say(worst < 1e-12 && w.depth === undefined && withFloor(base, null) === base, `withFloor on a plane: distance, normal, closest point, segment as the nearer of the two (${worst.toExponential(1)}); no pad = the wall itself`);
}

// ---------- 3. saved stances (Node) ----------
async function savedTest(say, info) {
  const fs = await import('node:fs'), dir = process.env.CLIMB_SAVED;
  if (!dir || !fs.existsSync(dir)) { info('no saved stances (CLIMB_SAVED): anchor skipped'); return; }
  const read = (f) => JSON.parse(fs.readFileSync(`${dir}/${f}`));
  const isV = (o) => o && typeof o === 'object' && Object.keys(o).length === 3 && 'x' in o && 'y' in o && 'z' in o;
  const revive = (o) => (isV(o) ? new THREE.Vector3(o.x, o.y, o.z) : Array.isArray(o) ? o.map(revive) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, revive(v)])) : o);
  const cases = read('situations.json'), minima = Object.values(read('minima.json'));
  // Anchor: the vertical section S2 is the plane z = 0, so "plane + pad" and "blocks + pad" must give the same cost. Also with the body pushed down into the pad.
  let worst = 0, n = 0, onPad = 0, allowed = 0;
  for (const c of cases.filter((c) => /^(vert-|wide|one hand off, vertical)/.test(c.id))) {
    const blocks = unionShape(revive(c.blocks), c.id);
    for (const m of minima.filter((m) => m.q.n === c.n && m.q.role === 'rest')) for (const low of [0, -0.3, -0.7, -1.1]) {
      const v = m.v.slice(); v[1] += low;
      // (the plane gets the depth along a segment from its two ends, as wall.depth does: without it the cost skips that limit on a plane)
      const plane = { ...wall.shape, depth: (p, q, r) => Math.max(0, r[0] - wall.shape.dist(p), r[1] - wall.shape.dist(q)) };
      const [a, b] = [plane, blocks].map((shape) => makeProblem({ ...c.S, wall: shape }, 'rest', { passive: m.q.passive }).eval(v));
      if (!a.limits) continue;
      n++; allowed += a.ok && b.ok; onPad += [...a.limits].some(([k, x]) => x > 0 && k.endsWith('wall'));
      const d = Math.abs(a.cost - b.cost) / Math.max(1, Math.abs(a.cost));
      if (a.ok !== b.ok || !(d <= 1e-9)) worst = Math.max(worst, d || 1);
    }
  }
  say(n > 0 && allowed > 0 && !worst, `anchor S2, plane + pad against blocks + pad: ${n} stances (${allowed} allowed, ${onPad} into wall or pad, penalty included), largest relative difference above 1e-9: ${worst.toExponential(1)}`);
}

export async function run() {
  const r = report();
  keysTest(r.say);
  floorTest(r.say);
  if (NODE) await savedTest(r.say, r.info);
  return r.done();
}

if (NODE && process.argv[1]?.endsWith('situationTest.js')) {
  const out = await run();
  console.log(out.text);
  console.log(out.green ? 'all green' : `${out.failed} FAILED`);
  process.exitCode = out.green ? 0 : 1;
}
