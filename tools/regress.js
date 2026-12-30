// Regression test: does she still climb the same, and still without anything that may never happen? In a page of the game, any wall:
//
//   R = await import('/tools/regress.js'); await R.run()         everything (minutes: she really works out her starts and moves) → { green, red: [...], new: [...], rows, print }
//     from the console tool of a hidden page: R.run().then((r) => window._r = r), how far it is: R.progress · as text: R.table(_r)
//   await R.run({ quick: true })                                 the ladder only (its moves are saved): seconds
//   await R.proof()                                              deliberate faults in the ladder: every one has to give red → { ok, rows }. Seconds
//
// WHAT    the ladder (vert-1) from start to top with its saved moves, and per kind of wall in MOVES a start and a short move, worked out again from nothing (no browser storage).
// RED     measured in every frame (limits: tools/plannedTest.js LIMITS): the body, a limb or a shoe through the wall, the mat or a hold, a joint beyond what a human can, a hand or foot off
//         its hold, a jump, the drawn model not in the computed pose; a move that is refused or not found; an error message on the console.
//         The hand or foot that moves against the hold it leaves and the one it goes to (OWN): palm, every finger and the shoe as they are drawn, in the real mesh of the hold, not deeper on the way than at rest before or after.
//         Body = the measured shape of trunk, thighs and head that the calculation keeps out of the wall (not the old, thicker sausages of rig.js, which have the clothing in them). Loose cloth,
//         hands and fingers are NOT measured here: that takes the drawn skin itself.
// PRINT   the fingerprint: the start, the path and every drawn frame as numbers. The search gives the same answer to the last decimal every time, so any difference means that something in the
//         calculation changed. Compared with tools/regressReference.json when that file is there: other = red. Whether a new print is BETTER is for the eye: only write a new
//         reference (R.reference(r) gives the text) after somebody has looked at the moves and agreed.
// She has climbers and walls of her own here: the game in the page is not touched. Only the shape of the wall (wallShape.js) is shared, so do not climb in the page meanwhile.
import * as THREE from 'three';
import { createHall } from '../src/hall/hall.js';
import { loadFixedWall } from '../src/fixedWall.js';
import { PlannedClimber } from '../src/plannedClimber.js';
import { loadMoves } from '../src/plannedMoves.js';
import { wall as shape } from '../src/wallShape.js';
import { hash } from '../src/situation.js';
import { COST_VERSION } from '../src/stanceCost.js';
import { LIMBS } from '../src/limbNames.js';
import { bodySegments, penetration, wp } from '../src/rig.js';
import { bodyOf } from '../src/cloth.js';
import { shoePoints } from '../src/stancePose.js';
import * as T from './plannedTest.js';
import * as S from './hallStarts.js';

const FILE = 'ErikaArcher.glb', RATE = 60, NEAR = 1e-6; // m: joints are compared rounded to this
const LONG = 600; // s: a start or a move that takes longer is red, so that the test always ends [assumption: they take seconds to a minute, a few minutes on a PC that is busy with other work]
// one short move from the start of a problem, per kind of wall [chosen: moves that are found within a minute]
export const MOVES = [
  ['slab', 'slab-1', 'rf:e'], ['overhang 20', 'over20-1', 'rf:e'], ['overhang 40', 'over40-1', 'rf:e'], ['roof', 'roof-2', 'lf:-'], ['kink', 'kink-1', 'rf:e'],
  ['inside corner', 'corner-2', 'rf:e'], ['volumes', 'vol-2', 'rf:e'], ['arete', 'arete-2', 'rh:e'], ['natural wall', null, 'rf:7'],
  ['volumes 1', 'vol-1', 'rf:e'], ['arete 1', 'arete-1', 'rf:e'],
];
// Faults that are known and not solved yet: shown as KNOWN, not counted as red. `own`: hand or shoe in its own hold, cm deeper than at rest. `most`: the limit that is passed and how far it was when it was written down; worse, or another part of the
// body, is red. Take a line away as soon as its fault is gone (the table says so). Never add one without the reason, and never raise a number to get green.
export const KNOWN = {
  'arete 1': { notFound: true, why: 'the search finds no way from the start stance (2026-12-25)' },
  'volumes 1': { notFound: true, why: 'a way exists that keeps every limit, but from the start stance of now the search finds it with 1 of 5 random starts only (2026-12-30)' },
  'ladder': { own: { 'rh Index in k': 0.37 }, why: 'one finger on the last hold, to be tuned together with the other fingers (2026-12-30)' },
  'arete': { own: { 'rh Index in b': 0.5, 'rh Pinky in b': 0.95, 'rh Pinky in e': 0.37 }, why: 'the fingers are drawn 1 to 2 cm in an edge while she simply holds it, and the little finger rolls further into it as the hand tilts on the hold: how a hand is drawn on a hold, not its way (2026-12-29)' },
};
export let progress = '';
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms)), round = (x) => Math.round(x / NEAR), r2 = (x) => Math.round(100 * x) / 100;
const joints = (c) => LIMBS.flatMap((n) => c.B[n].slice(0, 3)).concat(c.B.hips, c.B.head).map((b) => wp(b).toArray());

async function climberOn(wall, isHall, workers) {
  shape.use(isHall ? wall.shape : null);
  const moves = await loadMoves(isHall ? ['vert-1'] : [], 'measured', { free: true, look: false, service: { store: null }, ...(workers ? { workers } : {}) });
  const c = new PlannedClimber(new THREE.Scene(), FILE, { moves, holds: wall.holds, floor: wall.floor, top: isHall ? null : wall.top });
  await c.loading; if (c.loadError) throw new Error(c.loadError); return c;
}

// one frame: as measure() of plannedTest.js, but with the real shape of the body (see RED)
// THE LIMB THAT MOVES IN ITS OWN HOLDS. `penetration` leaves those out, so until 2026-12-29 nobody saw that shoe and hand went right through the hold they came to. Measured apart from the rule of the search (ownHold.js): the drawn
// bones of the hand with the thickness of a finger, and the points of the shoe with points between them and its middle line, in the mesh itself. A part may be in the hold as far as it is before or after the move.
const OWN = 0.3, FINGER = 0.008, PALM = 0.012; // cm it may be deeper on the way · m: half a finger, half a palm [measured on the drawn skin, rounded down: a deeper answer is certainly real]
const BOX = { edge: [0.08, 0.0175, 0.03], crimp: [0.045, 0.011, 0.0175], top: [0.25, 0.04, 0.05] }, BALL = { jug: [0.09375, 0.0525, 0.0675], sloper: [0.12, 0.055, 0.045] }; // half sizes of the meshes (holdShapes.js)
const _in = new THREE.Vector3();
export function depthIn(hold, p) { // m, > 0 = in the mesh
  hold.mesh.worldToLocal(_in.copy(p)); const b = BOX[hold.type], e = BALL[hold.type]; if (b) return Math.min(b[0] - Math.abs(_in.x), b[1] - Math.abs(_in.y), b[2] - Math.abs(_in.z));
  const s = Math.hypot(_in.x / e[0], _in.y / e[1], _in.z / e[2]); return s < 1e-9 ? Math.min(...e) : (1 - s) * _in.length() / s; // (along the line from the middle: 0 on the skin, right to a few mm near it)
}
function ownParts(c, n) { // name → points [place, thickness]
  const out = {}, line = (k, a, b, r) => { const m = Math.max(2, Math.ceil(a.distanceTo(b) / 0.007)); for (let i = 0; i <= m; i++) (out[k] ??= []).push([a.clone().lerp(b, i / m), r]); };
  if (n[1] === 'f') { const P = c.pose0, A = P.footAx[n], V = (q) => new THREE.Vector3(...q), t = V(P.toe[n]), so = V(A.sole), up = V(A.up); for (const q of shoePoints(P, n, c.data.key).map(V)) { const x = Math.max(-0.12, Math.min(0.08, q.clone().sub(t).dot(so))); line('shoe', q, t.clone().addScaledVector(so, x).addScaledVector(up, 0.012), 0); } return out; }
  const side = n[0] === 'l' ? 'Left' : 'Right', bone = (k) => c.character.getObjectByName(`mixamorig${side}Hand${k}`), hand = wp(bone(''));
  for (const f of ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb']) { const q = [1, 2, 3, 4].map((i) => bone(f + i)).filter(Boolean).map(wp); if (f !== 'Thumb') line('palm', hand, q[0], PALM); for (let i = 1; i < q.length; i++) line(f, q[i - 1], q[i], FINGER); }
  return out;
}
export function ownDepths(c, n, holds) { const out = {}; for (const [k, list] of Object.entries(ownParts(c, n))) for (const h of holds) if (h) out[`${n} ${k} in ${h.displayName?.split('/')[1] ?? h.id}`] = 100 * Math.max(...list.map(([p, r]) => depthIn(h, p) + r)); return out; } // cm
const SOLID = new Set(['upperArm', 'forearm', 'shin']);
function measure(c) {
  const q = T.measure(c), m = c.move, B = bodyOf(c.pose0, c.data), V = (b) => new THREE.Vector3(b[0], b[1], b[2]), out = { ...q, wall: 0, hold: 0, mat: 0, wallAt: '', holdAt: '', matAt: '' };
  const put = (k, x, at) => { if (x > out[k]) { out[k] = x; out[k + 'At'] = at; } };
  const parts = bodySegments(c.B).filter((s) => SOLID.has(s[0])).concat(B.cones.slice(0, -1).map(([i, j]) => ['body', V(B.balls[i]), V(B.balls[j]), [B.balls[i][3], B.balls[j][3]], null])); // (the last cone is the neck: an assumption)
  for (const [name, a, b, r, limb] of parts) {
    const p = penetration(a, b, r, c.wallHolds, limb ? (m && limb === m.limb ? [m.holds[limb], m.hold] : [c.limbs[limb].hold]) : null), [r0, r1] = Array.isArray(r) ? r : [r, r];
    put('wall', 100 * p.wall, name); put('hold', 100 * p.hold, name); if (c.floor != null) put('mat', 100 * Math.max(c.floor - a.y + r0, c.floor - b.y + r1), name);
  }
  for (const n of ['lf', 'rf']) for (const p of shoePoints(c.pose0, n, c.data.key)) { put('wall', -100 * shape.dist(new THREE.Vector3(...p)), `${n} shoe`); if (c.floor != null) put('mat', 100 * (c.floor - p[1]), `${n} shoe`); }
  return out;
}

// one move from where she stands: worked out if it is not saved, then played and measured in every frame. fault(c): spoils the drawn frame (proof)
async function move(c, limb, hold, fault = null, known = null) {
  const row = { move: `${limb}:${hold ? hold.displayName?.split('/')[1] ?? hold.id : '-'}`, red: [], known: [] }, bad = (t, is) => (is ? row.known : row.red).push(t), worst = {}, trace = [], t0 = performance.now();
  const said = c.startMove(limb, hold); if (!said.ok) { bad(`refused: ${said.reason}`); return row; }
  while (c.next && !c.next.answer) { if (performance.now() - t0 > 1000 * LONG) { c.stopThinking(); bad(`not found in ${LONG} s`); return row; } await nap(50); } if (!c.next && !c.move) { bad(`not found: ${c.notice}`, known?.notFound); return row; }
  row.search = r2((performance.now() - t0) / 1000); if (!c.move) c.begin(); if (!c.move) { bad(c.notice); return row; }
  const paths = [], own = {}, mine = c.move && [c.move.holds[limb], c.move.hold], look = (rest) => { if (!mine) return; for (const [k, x] of Object.entries(ownDepths(c, limb, mine))) { const q = (own[k] ??= { rest: 0, way: -99, at: 0 }); if (rest) q.rest = Math.max(q.rest, x); else if (x > q.way) { q.way = x; q.at = frames; } } }; let now = null, frames = 0; look(true);
  for (let k = 0; k < 60 * RATE; k++) {
    if (c.move && c.move !== now) { now = c.move; paths.push([now.answer.path.C, now.answer.path.spans, now.answer.time]); if (!fault) { const j = T.jumpOf(c); if (j.jump > (worst.jump ?? 0)) { worst.jump = j.jump; worst.jumpAt = j.jumpAt; } } }
    const going = !!c.move; c.update(1 / RATE); fault?.(c, k); if (c.move && c.move.limb === limb) look(false); const q = measure(c), J = joints(c); trace.push(J.map((p) => p.map(round))); frames++;
    if (trace.length > 2) { const at = (i, j) => Math.hypot(...trace.at(i)[j].map((x, d) => x - trace.at(i - 1)[j][d])) * NEAR * RATE; q.speed = Math.max(...J.map((_, j) => at(-1, j))); }
    for (const id of Object.keys(T.LIMITS)) if (q[id] > (worst[id] ?? 0)) { worst[id] = q[id]; worst[id + 'At'] = `${q[id + 'At'] || ''} ${r2(k / RATE)} s`; }
    if (!going && !c.queue.length) break;
  }
  for (const [id, most] of Object.entries(T.LIMITS)) if (worst[id] > most) bad(`${id} ${r2(worst[id])} ${worst[id + 'At'] || ''}`, known?.most?.[id] && worst[id] <= known.most[id][0] && worst[id + 'At'].startsWith(known.most[id][1]));
  look(true); for (const [k, q] of Object.entries(own)) { const x = q.way - q.rest; if (x > (row.own ?? 0)) row.own = r2(x); if (x > OWN) bad(`own hold ${k}: ${r2(q.way)} cm, at rest ${r2(q.rest)} ${r2(q.at / RATE)} s`, x <= known?.own?.[k]); }
  return Object.assign(row, { frames, seconds: r2(frames / RATE), end: c.rest.v, print: { path: hash(JSON.stringify(paths)), drawn: hash(JSON.stringify(trace)) } });
}

async function oneCase(name, c, wall, start, list, fault) {
  const row = { name, red: [], known: [], moves: [] }, known = fault ? null : KNOWN[name], t0 = performance.now(); c.reset(start);
  while (c.starting) { progress = `${name}: ${c.noStart || 'start'} ${r2((performance.now() - t0) / 1000)} s`; if (performance.now() - t0 > 1000 * LONG) { row.red.push(`no start in ${LONG} s`); return row; } await nap(100); }
  if (!c.rest) { row.red.push(`no start: ${c.noStart}`); return row; }
  row.search = r2((performance.now() - t0) / 1000); row.start = Array.from(c.rest.v);
  for (const [limb, hold] of list) { progress = `${name} ${limb}`; const m = await move(c, limb, hold, fault, known); row.moves.push(m); row.red.push(...m.red.map((t) => `${m.move} ${t}`)); row.known.push(...m.known.map((t) => `${m.move} ${t} [${known.why}]`)); if (!m.print) break; }
  row.gone = !!known && !row.known.length && !row.red.length; row.print = hash(JSON.stringify([row.start, row.moves.map((m) => m.print)])); return row;
}

const ladder = (hall) => hall.betaFor();
export async function run({ quick = false, only = null, workers = 0, reference = undefined } = {}) {
  const was = shape.shape, rows = [], errors = [], say = console.error, t0 = performance.now(); console.error = (...a) => { errors.push(a.map((x) => String(x?.message || x)).join(' ')); say(...a); };
  // A worker of the game itself has to start here (2026-12-26 to 29 not one did: everything still gave the same answers, only much slower)
  const lame = await new Promise((ok) => { const w = new Worker(new URL('../src/stanceWorker.js', import.meta.url), { type: 'module' }), end = (x) => { clearTimeout(late); w.terminate(); ok(x); }, late = setTimeout(() => end('no answer in 30 s'), 30000); w.onmessage = () => end(null); w.onerror = (e) => { e.preventDefault(); end(e.message || 'did not load'); }; });
  let hall = null, c = null, stone = null, starts = [];
  try {
    hall = createHall(new THREE.Scene()); c = await climberOn(hall, true, workers); hall.setProblem('vert-1');
    if (!only || only.includes('ladder')) {
      const row = await oneCase('ladder', c, hall, hall.start, ladder(hall)); if (!c.holdsTop(hall.top)) row.red.push('top not reached'); rows.push(row);
    }
    if (!only) { progress = 'saved starts'; starts = (await S.check({ climber: c, wall: hall, again: false })).red; } // (whether they fit this code, not worked out again: that is S.check() itself)
    for (const [name, id, text] of quick ? [] : MOVES) {
      if (only && !only.includes(name)) continue; const [limb, h] = text.split(':');
      if (id) { shape.use(hall.shape); hall.setProblem(id); rows.push(await oneCase(name, c, hall, hall.start, [[limb, h === '-' ? null : hall.holds.find((q) => q.displayName === `${id}/${h}`)]])); continue; }
      const rock = await loadFixedWall(new THREE.Scene(), 7); stone = await climberOn(rock, false, workers); rows.push(await oneCase(name, stone, rock, rock.startFor(FILE), [[limb, rock.holds[+h]]]));
    }
  } catch (e) { errors.push(`the test itself stopped: ${e.stack || e}`); } finally { console.error = say; shape.use(was); c?.moves.stop(); stone?.moves.stop(); c?.dispose(); stone?.dispose(); }
  const red = rows.flatMap((r) => r.red.map((t) => `${r.name}: ${t}`)).concat(starts.map((t) => `saved start ${t}`), errors.map((t) => `error message: ${t}`), lame ? [`the background workers do not start: ${lame}`] : []), fresh = [], ref = reference === undefined ? await saved() : reference;
  for (const r of rows) { const old = ref?.prints[r.name]; r.was = old || null; if (!old) fresh.push(r.name); else if (old !== r.print) red.push(`${r.name}: other movement than in the reference (${old} → ${r.print})`); }
  progress = 'done'; return { green: !red.length, red, new: fresh, rows, cost: COST_VERSION, print: hash(JSON.stringify(rows.map((r) => r.print))), seconds: r2((performance.now() - t0) / 1000) };
}
async function saved() { const r = await fetch(new URL('./regressReference.json', import.meta.url), { cache: 'no-cache' }); return r.ok ? r.json() : null; }

export const table = (r) => [r.green ? 'GREEN' : `RED (${r.red.length})`, ...r.red.map((t) => `  ${t}`), ...r.rows.flatMap((q) => [...q.known.map((t) => `  KNOWN ${q.name}: ${t}`), ...(q.gone ? [`  no longer a fault, take it out of KNOWN: ${q.name}`] : [])]), ...r.rows.map((q) => `${q.red.length ? 'RED' : q.known.length ? 'KNO' : 'ok '} ${q.name.padEnd(14)} start ${q.search ?? '-'} s, ${q.moves.length} moves (search ${q.moves.map((m) => m.search ?? '-').join(' ')} s), print ${q.print ?? '-'}${q.was ? (q.was === q.print ? ' = reference' : ' OTHER') : ' (no reference)'}`), `cost ${r.cost}, ${r.seconds} s`].join('\n');
// The text of a new reference: only after somebody looked at the moves and agreed
export const reference = (r) => JSON.stringify({ about: 'Fingerprints of the regression test (regress.js). Written only after the moves were looked at and agreed on.', cost: r.cost, prints: Object.fromEntries(r.rows.map((q) => [q.name, q.print])) }, null, 1) + '\n';

// Deliberate faults in the ladder. A test that cannot turn red proves nothing
export async function proof() {
  const was = shape.shape, hall = createHall(new THREE.Scene()), c = await climberOn(hall, true, 1), rows = [], first = () => ladder(hall).slice(0, 1); hall.setProblem('vert-1');
  const shift = (x, y, z) => { c.character.position.add(new THREE.Vector3(x, y, z)); c.character.updateMatrixWorld(true); }, run_ = (name, fault) => oneCase(name, c, hall, hall.start, first(), fault);
  try {
    const good = await run_('nothing wrong', () => {}); rows.push({ fault: 'none', red: good.red, print: good.print, ok: !good.red.length });
    const one = async (fault, name, spoil) => { const r = await run_(name, spoil); rows.push({ fault: name, red: r.red.slice(0, 4), print: r.print, ok: r.red.some((t) => t.includes(fault)) && r.print !== good.print }); };
    await one('wall', 'body 10 cm towards the wall', () => shift(0, 0, -0.1));
    { // the hold it goes to, put for a moment where the shoe is halfway its reach (only the hold moves, so the print of the body stays the same)
      let m = null, home = null; const r = await run_('a hold in the way of its own shoe', () => { const v = c.move; if (v?.hold && !m) { m = v.hold.mesh; home = m.position.clone(); } if (!m) return; m.position.copy(home); if (v?.at?.phase === 1 && v.at.u > 0.4 && v.at.u < 0.6) { const p = new THREE.Vector3(...c.pose0.toe[v.limb]); m.position.copy(m.parent ? m.parent.worldToLocal(p) : p); } m.updateMatrixWorld(true); });
      rows.push({ fault: 'a hold in the way of its own shoe', red: r.red.slice(0, 4), ok: r.red.some((t) => t.includes('own hold')) });
    }
    await one('speed', 'one frame 20 cm aside', (_, k) => { if (k === 20) shift(0.2, 0, 0); });
    await one('joint', 'elbow bent 200 degrees', () => { c.B.lh[1].rotateOnAxis(new THREE.Vector3(0, 0, 1), 3.5); c.character.updateMatrixWorld(true); });
    { // a stance that is one thousandth of a degree different: nothing you can see, only the print may notice
      const r = c.moves.start(Object.fromEntries(LIMBS.map((n) => [n, hall.start[n]?.id ?? null]))), v = r.v; r.v = v.map((x, i) => (i === 3 ? x + 1.7e-5 : x)); c.reset(hall.start); const p = hash(JSON.stringify([Array.from(c.rest.v)])); r.v = v; c.reset(hall.start);
      rows.push({ fault: 'stance 0.001 degree different', red: [], ok: p !== hash(JSON.stringify([Array.from(c.rest.v)])) });
    }
    const refused = await oneCase('impossible move', c, hall, hall.start, [['lh', hall.holds.find((h) => c.check('lh', h).reason === 'Too far from your other holds')]]); rows.push({ fault: 'a move that is refused', red: refused.red, ok: refused.red.some((t) => t.includes('refused')) });
  } finally { shape.use(was); c.moves.stop(); c.dispose(); }
  return { ok: rows.every((r) => r.ok), rows };
}
