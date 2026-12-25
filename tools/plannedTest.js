// Step 1, part 2: tests of src/plannedClimber.js in the page of the game (?wall=hall&problem=vert-1).
//
//   const T = await import('./tools/plannedTest.js');
//   T.all()                          everything below → { ok, red: [...], … }
//   T.play()                         the fixed moves from start to top, every frame measured on the drawn model. `limbs` = feet, wrists and elbows (limbTest.js), information
//   T.refusals()                     from every rest stance: every limb to every hold; what is refused changes nothing. Without the stance service, so everything that was not computed beforehand is refused
//   T.stillAllowed()                 the saved stances and paths, judged by the limits of the cost of now (they may come from an older one, plannedMoves.js)
//   await T.clicks()                 clicking and resetting during a move and while she thinks (with a pretended stance service)
//   await T.strip({ port })          film strip of the whole climb → <name>.png
import * as THREE from 'three';
import { drawnJoints, jointDiff } from './drawnPose.js';
import { bodySegments, penetration, wp } from '../src/rig.js';
import { shoePoints } from '../src/stancePose.js';
import { wall as shape } from '../src/wallShape.js';
import { LIMBS } from '../src/limbNames.js';
import { makeSituation, pathSituations } from '../src/situation.js';
import { makeProblem, COST_VERSION } from '../src/stanceCost.js';
import { makeMove } from '../src/movePath.js';
import { task } from '../src/pathPlanner.js';
import { suddenStep, JUMP, JOINTS } from '../src/pathLimits.js';
import { tally } from './limbTest.js';

// [allowed]: wall and mat 0 · hold 1.5 cm (HOLD_HIT, stanceCost.js) · joints 0 · model against the computed pose 1 mm · hand and foot on their hold 5 mm · speed of a joint 5 m/s (a reach
// of 1.2 m in 0.47 s with a minimum-jerk curve: top speed about twice the mean) · jump: a joint in one frame faster than in the frame before AND the frame after, 1 m/s = 1.7 cm [assumption]
export const LIMITS = { wall: 0.01, mat: 0.01, hold: 1.5, joint: 0.01, mm: 1, contact: 5, speed: 5, jump: JUMP };
const RATE = 60, still = { x: 0, y: 0 }, r2 = (x) => Math.round(100 * x) / 100;
// tested on: the game of the page, or a climber of its own that no picture loop moves on (tools/regress.js): { climber, wall }
let own = null; export const testOn = (g) => { own = g; };
const game = () => own || window.game;
const tidy = (x) => Math.round(x * 1e9) / 1e9; // m: drawing the same stance again gives the same places up to rounding (1e-16, and it does not grow)
const joints = (c) => ['lh', 'rh', 'lf', 'rf'].flatMap((n) => c.B[n].slice(0, 3).map(wp)).concat([wp(c.B.hips), wp(c.B.head)]);
const state = (c) => JSON.stringify([c.phase, c.rest?.key, LIMBS.map((n) => c.limbs[n].hold?.id ?? null), joints(c).map((p) => p.toArray().map(tidy))]);
const betaOf = () => game().wall.betaFor();

// one frame as it is drawn: cm in the wall, the crash pad and holds, joints past their range (°), mm
export function measure(c) {
  const out = { wall: 0, mat: 0, hold: 0, joint: 0, contact: 0, mm: jointDiff(c.pose0, drawnJoints(c)).mm }, m = c.move, put = (k, x, at) => { if (x > out[k]) { out[k] = x; out[k + 'At'] = at; } };
  for (const [name, a, b, r, limb] of bodySegments(c.B)) {
    const own = limb ? (m && limb === m.limb ? [m.holds[limb], m.hold] : [c.limbs[limb].hold]) : null, p = penetration(a, b, r, c.wallHolds, own);
    put('wall', 100 * p.wall, name); put('hold', 100 * p.hold, name); put('mat', 100 * (c.floor - Math.min(a.y, b.y) + (Array.isArray(r) ? Math.max(...r) : r)), name);
  }
  for (const n of ['lf', 'rf']) for (const q of shoePoints(c.pose0, n, c.data.key)) { put('wall', -100 * shape.dist(new THREE.Vector3(...q)), n + ' shoe'); put('mat', 100 * (c.floor - q[1]), n + ' shoe'); }
  for (const v of c.anat.violations()) if (v[2] === 2) put('joint', v[3], v[0]);
  for (const n of LIMBS) put('contact', 1000 * c.limbError(n), n);
  return out;
}

// a joint that is faster in one frame than in the frame before AND after it, on the drawn model (the same measure as in the path search: suddenStep)
export function jumpOf(c) {
  const m = c.move, t0 = m.t, out = suddenStep((t) => { m.t = t; c.draw(); c.updateDerivedRig(1); return joints(c).map((p) => p.toArray()); }, m.end, JOINTS);
  m.t = t0; c.draw(); c.updateDerivedRig(1); return out;
}

export function play({ from = 0 } = {}) {
  const { climber: c, wall } = game(), rows = [], red = [], times = [], beta = betaOf(), body = tally(); c.reset(wall.start); const trace = [];
  let last = joints(c);
  for (const [i, [n, hold]] of beta.entries()) {
    const res = c.startMove(n, hold), row = { move: i + 1, limb: n, to: hold?.displayName, ok: res.ok, reason: res.reason, frames: 0 }; rows.push(row); if (!res.ok) { red.push(`move ${i + 1} refused: ${res.reason}`); break; }
    row.seconds = r2(c.move.end); const jump = jumpOf(c), standing = ['lf', 'rf'].filter((f) => f !== n && c.limbs[f].hold), up = Object.fromEntries(standing.map((f) => [f, c.grips[c.limbs[f].hold.id].up])); body.start();
    for (let k = 0; k < 40 * RATE; k++) { // (until she stands still again, and one frame of the rest stance after it)
      const moving = !!c.move, t0 = performance.now(); c.update(1 / RATE, still); times.push(performance.now() - t0); const q = measure(c), now = joints(c); body.add(c.pose0, 1 / RATE, { standing, up, where: `move ${i + 1}, ${r2(row.frames / RATE)} s` }); q.speed = Math.max(...now.map((p, j) => p.distanceTo(last[j]) * RATE)); last = now; trace.push(now.map((p) => p.toArray().map(tidy))); row.frames++;
      for (const k2 of Object.keys(LIMITS)) if (q[k2] > (row[k2] ?? -1)) { row[k2] = q[k2]; if (q[k2 + 'At']) row[k2 + 'At'] = `${q[k2 + 'At']} ${r2(row.frames / RATE)} s`; }
      if (!moving) break;
    }
    Object.assign(row, jump);
    for (const [k, x] of Object.entries(LIMITS)) { if (row[k] > x) red.push(`move ${i + 1}: ${k} ${r2(row[k])} ${row[k + 'At'] || ''}`); row[k] = r2(row[k]); }
  }
  const top = LIMBS.some((n) => n[1] === 'h' && c.limbs[n].hold === wall.top); if (!top) red.push('top not reached');
  times.sort((a, b) => a - b); return { ok: !red.length, red, top, rows, limbs: body.table(), ms: { median: r2(times[times.length >> 1]), p95: r2(times[Math.floor(times.length * 0.95)]), max: r2(times.at(-1)) }, trace: JSON.stringify(trace) };
}

export function refusals() {
  const { climber: c, wall } = game(), beta = betaOf(), red = [], said = {}, { request } = c.moves; c.reset(wall.start); let tried = 0; c.moves.request = null; try {
  for (let i = 0; i <= beta.length; i++) {
    const before = state(c);
    for (const n of LIMBS) for (const h of wall.holds) { if (c.check(n, h).ok) continue; tried++; const r = c.startMove(n, h); if (r.ok || !r.reason) red.push(`stance ${i}: ${n} ${h.displayName} not refused, or without a reason`); said[r.reason] = (said[r.reason] || 0) + 1; }
    if (state(c) !== before) red.push(`stance ${i}: something changed`); c.update(1 / RATE, still); if (state(c) !== before) red.push(`stance ${i}: something changed one frame later`);
    if (i === beta.length || !c.startMove(...beta[i]).ok) break; while (c.move) c.update(1 / RATE, still);
  } } finally { c.moves.request = request; }
  return { ok: !red.length, red: red.slice(0, 10), tried, said };
}

export async function clicks() {
  const { climber: c, wall } = game(), beta = betaOf(), red = [], no = (bad, t) => { if (bad) red.push(t); }, run = (s) => { for (let t = 0; t < s; t += 1 / RATE) c.update(1 / RATE, still); }, bad = wall.holds.find((h) => c.check('lh', h).reason === 'Too far from your other holds');
  c.reset(wall.start); const fresh = state(c);
  // a click during a move: judged from the stance she goes to; a wrong one is refused and the move goes on; the next one follows without a pause
  c.startMove(...beta[0]); run(c.move.end / 2); const end = c.move.answer.end;
  no(c.startMove('lh', bad).ok, 'an impossible hold during a move was not refused'); no(c.phase !== 'moves' || c.next, 'a refused click disturbed the move');
  no(!c.startMove(...beta[1]).ok, 'the next move was refused during a move'); no(c.move.limb !== beta[0][0], 'the next move started too early'); while (c.move.limb === beta[0][0]) c.update(1 / RATE, still);
  no(c.move?.limb !== beta[1][0] || c.rest !== end, 'the next move did not start from where the first one ended');
  // reset during a move, with one waiting
  run(c.move.end / 2); c.reset(wall.start); no(state(c) !== fresh, 'reset during a move does not give the start stance'); run(0.5); no(state(c) !== fresh, 'after a reset something still moves');
  // thinking: a pretended service that knows the answer of the first move later
  const M = c.moves, { request } = M, key = [...M.moves.keys()].find((k) => M.moves.get(k) === M.get(c.rest, beta[0][0], beta[0][1].id)), answer = M.moves.get(key); M.moves.delete(key);
  try {
    let give; M.request = () => new Promise((ok) => { give = ok; }); const wait = async () => { for (let k = 0; k < 20; k++) await null; }; // (no setTimeout: the loop of the game could run in between and take the notice)
    no(!c.startMove(...beta[0]).ok || c.phase !== 'thinks', 'does not think'); run(0.5); no(c.phase !== 'thinks' || c.limbs[beta[0][0]].move, 'moves before the answer is there');
    give(answer); await wait(); c.update(1 / RATE, still); no(c.phase !== 'moves', 'does not go when the answer is there'); c.reset(wall.start);
    c.startMove(...beta[0]); c.reset(wall.start); give(answer); await wait(); run(0.2); no(state(c) !== fresh, 'an answer after a reset still starts a move');
    c.startMove(...beta[0]); give({ ok: false, why: 'path' }); await wait(); no(c.phase !== 'rest' || !c.notice.startsWith('Not found from this stance'), 'a "no" is not reported'); run(0.2); no(state(c) !== fresh, 'a "no" changed something');
    c.startMove(...beta[0]); const first = give; c.startMove('lh', wall.holds.find((h) => c.judge('lh', h).ok === null)); first(answer); await wait(); no(c.phase !== 'thinks', 'the replaced question still started a move');
  } finally { M.request = request; M.moves.set(key, answer); c.reset(wall.start); }
  return { ok: !red.length, red };
}

export function stillAllowed() {
  const { climber: c, wall } = game(), { passive } = c.moves, at = c.options(), red = [], here = (S) => ({ ...S, wall: shape.shape }), made = new Set(); c.reset(wall.start); let rest = c.rest, wrong = 0, stances = 0, moves = 0;
  const stance = (r, k) => { const e = makeProblem(here(makeSituation(c.data, c.grips, r.on, at)), 'rest', { passive }).eval(r.v); stances++; made.add(r.version); if (!e.ok || !e.can) red.push(`saved stance ${k} is not allowed any more: ${[...e.limits].filter(([, x]) => x > 0).map(([n]) => n).join(', ') || 'too weak'}`); };
  stance(rest, 0);
  for (const [k, [n, hold]] of betaOf().entries()) {
    const a = c.moves.get(rest, n, hold.id); if (!a?.ok) { red.push(`saved move ${k + 1} is missing`); break; } const { before, after } = pathSituations(c.data, c.grips, rest.on, { n, hold: hold.id }, at), move = makeMove({ limb: n, before: here(before), after: here(after) }, { passive });
    const C = a.path.C.map((q) => [...q, ...new Array(Math.max(0, (move.n || 0) - q.length)).fill(0)]), t = task(move, { do: 'time', path: { C, spans: a.path.spans } }); wrong += t.wrong; moves++; if (t.wrong) red.push(`saved move ${k + 1}: ${t.wrong} poses are not allowed any more`);
    rest = a.end; stance(rest, k + 1);
  }
  return { ok: !red.length, red, stances, moves, wrong, made: [...made].join(), now: COST_VERSION };
}

export async function all() {
  const s = stillAllowed(), a = play(), b = play(), r = refusals(), k = await clicks(), red = [...a.red, ...(a.trace === b.trace ? [] : ['the second time not the same movement']), ...s.red, ...r.red, ...k.red]; delete a.trace;
  return { ok: !red.length, red, play: a, refusals: r, clicks: k, saved: s };
}

// ---- film strip: per move the stance before it, letting go, half way, grabbing; last the stance at the top ----
export async function strip({ port = 8184, w = 190, h = 330, name = 'climb-strip', views = [-1.6], perRow = 12 } = {}) {
  const { climber: c, wall, scene } = game(), beta = betaOf(), shots = []; c.reset(wall.start); const rend = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); rend.setPixelRatio(1); rend.setSize(w, h, false); rend.shadowMap.enabled = false;
  const take = (text) => { const cv = document.createElement('canvas'); cv.width = w * views.length; cv.height = h; const x = cv.getContext('2d'); views.forEach((side, i) => { const cam = new THREE.PerspectiveCamera(42, w / h, 0.05, 30), mid = c.hip.clone().add(new THREE.Vector3(0, 0.1, 0)); cam.position.copy(mid).add(new THREE.Vector3(side, 0.35, 2.3)); cam.lookAt(mid); cam.updateMatrixWorld(true); rend.render(scene, cam); x.drawImage(rend.domElement, i * w, 0); }); shots.push([cv, text]); };
  const seen = c.marker.visible; c.marker.visible = false; c.update(1e-6, still);
  for (const [i, [n, hold]] of beta.entries()) {
    if (!c.startMove(n, hold).ok) break; const E = c.move.clocked, air = E.filter((f) => f.phase === 1), at = [[0, 'rest'], [air[0].t, 'lets go'], [(air[0].t + air.at(-1).t) / 2, 'reaches'], [air.at(-1).t, 'grabs']];
    for (const [t, what] of at) { c.move.t = t; c.draw(); c.updateDerivedRig(1); take(`${i + 1} ${n}→${hold.displayName.split('/')[1]}  ${what}  ${t.toFixed(2)} s`); }
    while (c.move) c.update(1 / RATE, still);
  }
  take('end'); c.marker.visible = seen; rend.dispose();
  const W = w * views.length, rows = Math.ceil(shots.length / perRow), cv = document.createElement('canvas'); cv.width = W * perRow; cv.height = 30 + rows * (h + 22); const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); x.fillStyle = '#111'; x.font = 'bold 18px sans-serif';
  x.fillText(`${wall.problem.id} "${wall.problem.displayName}" - ${c.moves.passive} - ${c.moves.version} (preliminary)`, 8, 21); x.font = '12px sans-serif'; shots.forEach(([s, text], i) => { const X = (i % perRow) * W, Y = 30 + Math.floor(i / perRow) * (h + 22); x.drawImage(s, X, Y); x.fillText(text, X + 4, Y + h + 15); });
  await fetch(`http://127.0.0.1:${port}/save?name=${name}.png`, { method: 'POST', body: await new Promise((ok) => cv.toBlob(ok, 'image/png')) }); c.reset(wall.start); return { shots: shots.length, w: cv.width, h: cv.height };
}
