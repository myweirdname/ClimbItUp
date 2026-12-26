// A small neural net that GUESSES where the search for the stance after a move could start. It never decides: a guess is one more start next to the ones that were there already, it is searched to the bottom and
// measured like every other start (fastMove.js), and a move that fails with the guesses is worked out again without them (stanceJobs.js). So it can only save the search from missing a good stance.
//
//   guessStances(move, A) → [stance, …] (19 numbers each: the 17 of a stance + the angle of each hand on its hold; fitStance in movePath.js cuts them to what the problem has) · [] = the net has nothing to say
//   NET_MARK              → '' or '+net-<tag>': part of the version of the answers, because other starts can give another answer
//   netState()            → why it is on or off, for the debug screen and the tests
//
// THE WEIGHTS are in poseNetWeights.js (null = there is no net yet), written by tools/netTrain.py. They belong to one body, one cost and one input: with any other of these the net says nothing and the game
// computes exactly what it computes without it. The size and the sort of net are only known to the file and to SHAPES below; what goes in (PARTS) and what comes out (19 numbers per guess) do not depend on it.
import * as Same from './sameMath.js';
import FILE from './poseNetWeights.js';
import { SCALE, COST_VERSION } from './stanceCost.js';
import { SHOE } from './thickness.js';
import { PAIR } from './util.js';
import { sub, dot } from './body/mass.js';

export const INPUT = 1; // version of PARTS and of the numbers of a pose below: raise it when one of them changes
const MOST = 4; // guesses that are used, most likely first [measured on 24 made walls: 4 starts of the net come within 10 % of the best stance as often as 4 kept similar moves, and more often than 4 random jumps]
const LIMBS = ['lh', 'rh', 'lf', 'rf'], TAU = 2 * Math.PI, wrap = (a) => a - TAU * Math.round(a / TAU), clamp = (x, a, b) => Math.max(a, Math.min(b, x)), line = (a, b, n) => Array.from({ length: n }, (_, i) => a + (b - a) * i / (n - 1)), zeros = (n) => new Array(n).fill(0);

// ---- a pose as the net knows it ----
// The numbers of a stance (stancePose.js), the place measured from the middle of the contacts that stay, every number in typical steps of the search. Then a net does not have to learn that a move to the left of the wall is the same as one to the right
export const POSE = 19, UNIT = [...SCALE, 0.15, 0.15], TURNS = [3, 9, 10, 11, 12, 13, 14]; // UNIT: 0.15 = a typical step of the angle of a hand on its hold (1 = straight up, also where it cannot turn) [assumption] · TURNS = numbers that are the same after a whole turn
export function placeOf(move) { // → the frame of the question: o = the middle of the contacts that stay, F = the axes of the stance frame, at = where the stance frame lies in it
  const S = move.after, F = S.frame, stay = LIMBS.filter((n) => S.limbs[n] && n !== move.limb), P = (stay.length ? stay : LIMBS.filter((n) => S.limbs[n])).map((n) => S.limbs[n].p), o = [0, 1, 2].map((i) => P.reduce((s, p) => s + p[i], 0) / P.length), d = sub(F.o, o);
  return { o, F, at: [dot(d, F.u), dot(d, F.v), dot(d, F.n)] };
}
export function toNet(place, v) { const w = [...v.slice(0, 17), v[17] ?? 1, v[18] ?? 1]; for (let i = 0; i < 3; i++) w[i] += place.at[i]; for (const i of TURNS) w[i] = wrap(w[i]); return w.map((x, i) => x / UNIT[i]); }
export function fromNet(place, y) { const w = Array.from(y, (x, i) => x * UNIT[i]); for (let i = 0; i < 3; i++) w[i] -= place.at[i]; for (const i of TURNS) w[i] = wrap(w[i]); for (const i of [17, 18]) w[i] = clamp(w[i], 0, 1); return w; }

// ---- what goes in ----
// Parts with a name, so that a net can use some of them (`parts` in its file) and a new one can be added without touching the rest. All of it follows from the move (its two situations with the wall) and the pose A before it.
//   size · make(q) → numbers, q = { move, A, place, to(a): direction in the frame, at(p): place in the frame } · swap(k) → [part, number, sign]: where number k comes from when left and right are swapped
const TYPES = ['jug', 'edge', 'crimp', 'sloper'], HOWS = ['hold', 'on', 'off'], GRID = { x: line(-0.9, 0.9, 7), y: line(-1.5, 1.5, 11), out: [0, 0.3, 0.6] }, MAP = { x: line(-1, 1, 9), y: line(-1.4, 1.6, 11), wide: 0.1 }; // m [assumption: as far as the arms and legs of a stance come]
const LEFT = [1, 0, 2, 3, 4, 5, 6, 7, 8, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17].map((k, i) => (i < 2 ? i : k)), FLIP = LEFT.map((_, i) => ([0, 3, 4, 7, 8].includes(i) ? -1 : 1)); // a pose in the mirror: number i = FLIP[i] · number LEFT[i] (sideways, yaw, roll, bend and turn of the spine change sign; the rest changes side)
export const MIRROR = { from: LEFT, sign: FLIP };
const rows = (n, name) => (k) => { const c = k % n; return [name, k - c + n - 1 - c, 1]; }, sided = (word, n) => (k) => [`${word} ${PAIR[n]}`, k, k === 1 || k === 4 || k === 7 ? -1 : 1];
export const PARTS = {
  up: { size: 3, make: (q) => q.to([0, 1, 0]), swap: (k) => ['up', k, k ? 1 : -1] }, // how far the wall leans over
  height: { size: 1, make: (q) => [Math.min(3, q.place.o[1] - (q.move.after.floor ?? -9))] }, // above the crash pad, m
  limb: { size: 4, make: (q) => LIMBS.map((n) => +(n === q.move.limb)), swap: (k) => ['limb', k ^ 1, 1] },
  how: { size: 3, make: (q) => HOWS.map((h) => +(h === q.move.how)) },
  // every limb after the move: is it on a hold, where, which way does the hold face, what sort of hold
  ...Object.fromEntries(LIMBS.map((n) => [`on ${n}`, { size: 14, swap: sided('on', n), make: (q) => { const c = q.move.after.limbs[n]; return c ? [1, ...q.at(c.p), ...q.to(c.up), ...q.to(c.out), ...TYPES.map((t) => +(t === (c.type === 'top' ? 'jug' : c.type)))] : zeros(14); } }])),
  ...Object.fromEntries(LIMBS.map((n) => [`from ${n}`, { size: 4, swap: sided('from', n), make: (q) => (n === q.move.limb && q.move.before.limbs[n] ? [1, ...q.at(q.move.before.limbs[n].p)] : zeros(4)) }])), // where the limb that moves comes from
  A: { size: 1 + POSE, make: (q) => [1, ...toNet(q.place, q.A)], swap: (k) => (k ? ['A', 1 + LEFT[k - 1], FLIP[k - 1]] : ['A', 0, 1]) }, // the pose before the move
  turns: { size: 2 * TURNS.length, make: (q) => { const a = toNet(q.place, q.A); return TURNS.flatMap((i) => [Same.sin(a[i] * UNIT[i]), Same.cos(a[i] * UNIT[i])]); }, swap: (k) => { const i = TURNS[k >> 1]; return ['turns', 2 * TURNS.indexOf(LEFT[i]) + (k & 1), k & 1 ? 1 : FLIP[i]]; } }, // its angles without the jump after a whole turn
  wall: { size: GRID.x.length * GRID.y.length * GRID.out.length, swap: rows(GRID.x.length, 'wall'), make: (q) => { const { o, F } = q.place, w = q.move.after.wall, l = []; for (const z of GRID.out) for (const y of GRID.y) for (const x of GRID.x) { const [a, b, c] = [0, 1, 2].map((i) => o[i] + x * F.u[i] + y * F.v[i] + z * F.n[i]); l.push(clamp(w.dist({ x: a, y: b, z: c }), -0.3, 0.9)); } return l; } }, // how far the wall is from the places round her
  holds: { size: MAP.x.length * MAP.y.length, swap: rows(MAP.x.length, 'holds'), make: (q) => { const l = zeros(MAP.x.length * MAP.y.length); for (const h of q.move.after.obstacles) { const [a, b, c] = q.at(h.p); if (Math.abs(a) > 1.3 || b < -1.7 || b > 1.9 || Math.abs(c) > 0.8) continue; MAP.y.forEach((y, j) => MAP.x.forEach((x, i) => { const d = ((a - x) * (a - x) + (b - y) * (b - y)) / (2 * MAP.wide * MAP.wide); if (d < 12) l[j * MAP.x.length + i] += Same.exp(-d); })); } return l; } }, // where the holds round her are
};
export function inputOf(move, A, parts = Object.keys(PARTS)) {
  const place = placeOf(move), { o, F } = place, to = (a) => [dot(a, F.u), dot(a, F.v), dot(a, F.n)], q = { move, A, place, to, at: (p) => to(sub(p, o)) }; return Float32Array.from(parts.flatMap((n) => PARTS[n].make(q)));
}
export function mirrorOf(parts = Object.keys(PARTS)) { // for the training: number i of the question in the mirror = sign[i] · number from[i]
  const at = {}, from = [], sign = []; let i = 0; for (const n of parts) { at[n] = i; i += PARTS[n].size; } for (const n of parts) for (let k = 0; k < PARTS[n].size; k++) { const [m, j, s] = PARTS[n].swap?.(k) || [n, k, 1]; from.push(at[m] + j); sign.push(s); } return { from, sign, at, size: i };
}

// ---- the body it was made for ----
// (to 0.01 mm, so that rounding in another browser does not matter; FNV-1a as `hash` in situation.js, which the workers do not load)
export function bodyMark(body) {
  const text = JSON.stringify([body, SHOE[body.key] ?? null], (_, x) => (typeof x === 'number' ? Math.round(x * 1e5) / 1e5 + 0 : x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x)); let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); return (h >>> 0).toString(16).padStart(8, '0');
}

// ---- the sorts of net ----
// SHAPES[name](weights) → (x: the input) → [{ y: 19 numbers, score }, …]. Another sort of net = one more line here, nothing else changes
const floats = (s) => new Float32Array(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer), FAR = 8; // FAR: an input this many deviations from the examples counts as that far, as in the training
const SHAPES = {
  // Layers of knots (negative = 0) and a straight line from input to output: `heads` poses, then a score for each
  layers({ mean, std, layers, skip, heads }) {
    mean = floats(mean); std = floats(std); skip = floats(skip); layers = layers.map((l) => ({ m: l.m, W: floats(l.W), b: floats(l.b) })); const out = heads * (POSE + 1), into = (o, a, W) => { for (let i = 0; i < a.length; i++) { const x = a[i], r = i * o.length; if (x) for (let j = 0; j < o.length; j++) o[j] += x * W[r + j]; } return o; };
    return (x) => { if (x.length !== mean.length) return []; const x0 = Float64Array.from(x, (q, i) => clamp((q - mean[i]) / std[i], -FAR, FAR)); let a = x0; layers.forEach(({ m, W, b }, k) => { a = into(Float64Array.from({ length: m }, (_, j) => b[j]), a, W); if (k < layers.length - 1) a = a.map((q) => Math.max(0, q)); });
      into(a, x0, skip); return Array.from({ length: heads }, (_, k) => ({ y: Array.from(a.subarray(k * POSE, (k + 1) * POSE)), score: a[heads * POSE + k] })); };
  },
};

// ---- the net of the game ----
const why = !FILE ? 'no weights' : FILE.cost !== COST_VERSION ? `made for cost ${FILE.cost}` : FILE.input !== INPUT ? `made for input ${FILE.input}` : !SHAPES[FILE.shape] || !FILE.parts.every((n) => PARTS[n]) ? 'unknown shape or part' : null; let ask = null;
export const NET_MARK = why ? '' : `+net-${FILE.tag}`;
export const netState = (body = null) => ({ on: !why && (!body || FILE.body === bodyMark(body)), why: why || (body && FILE.body !== bodyMark(body) ? 'made for another body' : null), tag: FILE?.tag ?? null });
export function guessStances(move, A) {
  if (!netState(move.after.body).on) return []; ask ||= SHAPES[FILE.shape](FILE.weights); const place = placeOf(move);
  return ask(inputOf(move, A, FILE.parts)).filter((g) => g.y.every(Number.isFinite)).sort((p, q) => q.score - p.score).slice(0, MOST).map((g) => fromNet(place, g.y));
}
