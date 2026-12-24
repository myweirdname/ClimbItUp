// Step 1: does a mistake in the strength of the body show? Two kinds of checks that do not use the code to judge itself:
//   BY HAND    maximum moments, angle factors and joint moments of very simple poses, worked out on paper from the sources (strength.js, mass.js name them). These numbers are never written by a
//              program: when one is red, first find out which of the two is wrong.
//   REFERENCE  what every part of the cost was for 21 real rest stances (strengthReference.json). They only say "nothing changed", not "right". Changed on purpose: write them again, after approval.
// And one that never turns red: TIPPING, whether the choice between two known stances depends on how strong the arms are (tipping).
//
//   node tools/strengthTest.js                 all checks; exit code 1 when something is red
//   node tools/strengthTest.js --tipping       also the tipping check (information; downhill from the stored kinds of stance). --tipping=vert-1 = only those
//   node tools/strengthTest.js --write         writes the reference numbers again
const NODE = typeof process !== 'undefined' && !!process.versions?.node, DIRECT = NODE && /(strength|limb|footKnee|motion)Test\.js$/.test(process.argv[1] || ''), TIP = NODE && process.argv.some((a) => /^--(tipping|pool)/.test(a)), MAIN = NODE && /strengthTest\.js$/.test(process.argv[1] || '');
let ready = false;
async function vectorsOnly() { // Node has no three.js: the few things that are needed, with the small vector class of searchBench.js
  if (ready) return; ready = true;
  const fs = await import('node:fs'), { registerHooks } = await import('node:module'), bench = fs.readFileSync(new URL('./searchBench.js', import.meta.url), 'utf8'), VECTOR = bench.slice(bench.indexOf('class Vector3 {'), bench.indexOf('const THREE_STUB'));
  const url = `data:text/javascript,${encodeURIComponent(`export ${VECTOR} export class Quaternion { setFromRotationMatrix() { return this; } } export class Matrix4 { makeBasis() { return this; } } export class Box3 {} export class Euler {} export class Vector2 {} export const MathUtils = { degToRad: (d) => d * Math.PI / 180 };`)}`;
  // Arms (shoulder, elbow) of another strength: the cost has no such option, so the two numbers get a factor while the files are read. armFactor = 1 changes nothing
  const factor = { 'strength.js': ['* SEX[sx] * s.arm;', '* SEX[sx] * s.arm * (globalThis.armFactor ?? 1);'], 'stanceCost.js': ['ext: ELBOW_EXT }', 'ext: ELBOW_EXT * (globalThis.armFactor ?? 1) }'] };
  registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.endsWith('/three.js') ? { url, shortCircuit: true } : next(spec, ctx)),
    load: (file, ctx, next) => { const q = TIP && factor[file.split('/').at(-1)]; if (!q) return next(file, ctx); const text = fs.readFileSync(new URL(file), 'utf8'); if (text.split(q[0]).length !== 2) throw new Error(`tipping: ${file} has changed, no place for the factor on the arms`); return { format: 'module', source: text.replace(...q), shortCircuit: true }; } });
}
if (DIRECT) await vectorsOnly();
const { makeProblem, strengthFor, neckCost, FOOT_GRIP, FOOT_TILT, COST_VERSION } = await import('../src/stanceCost.js');
const { solveForces } = await import('../src/body/fastStatics.js'), { strengthOf, FMAX_BW, GRIP_BW, MU } = await import('../src/body/strength.js');
const { curveFactor } = await import('../src/body/strengthCurves.js'), { BODIES } = await import('../src/bodies.js'), { SHAPE } = await import('../src/thickness.js');
const KEY = 'ErikaArcher.glb', LIMBS = ['lh', 'rh', 'lf', 'rf'];

// ---------- BY HAND ----------
// Body: 66.6 kg, 1.777 m → weight W = 66.6 · 9.81 = 653.35 N, W · h = 1161.0 N·m. Arms: 1161.0 / (68.3 · 9.81 · 1.702) · 1/0.84 · 0.85/0.925 = 1.1137 × the table of Gonzalez.
const HAND = {
  strength: { // N·m
    'shoulder.flex': 67.94, 'shoulder.ext': 70.16, 'shoulder.abd': 55.69, 'shoulder.add': 60.14, 'shoulder.er': 23.39, 'shoulder.ir': 43.44, // 61 63 50 54 21 39 × 1.1137
    'elbow.flex': 43.44, 'elbow.ext': 36, // 39 × 1.1137; as measured (Pinter)
    'hip.ext': 210.14, 'hip.flex': 147.45, 'knee.ext': 184.60, 'knee.flex': 92.88, 'ankle.plantar': 120.74, 'ankle.dorsi': 31.35, // 0.181 0.127 0.159 0.080 0.104 0.027 × 1161.0
    'hip.abd': 86.58, 'hip.add': 91.24, 'hip.ir': 43.61, 'hip.er': 39.32, // 1.30 1.37 0.6548 0.5903 × 66.6
    'trunk.ext': 139.32, 'trunk.flex': 90.56, 'trunk.lat': 75.46, 'trunk.rot': 54.57, // 0.12 0.078 0.065 0.047 × 1161.0
  },
  // cos(C2 · (angle − C3)), Anderson table 3, women
  curve: [['knee.ext', 90, 0.9386], ['knee.ext', 30, 0.6288], ['knee.flex', 60, 0.9360], ['hip.ext', 60, 0.9908], ['hip.flex', 60, 0.6152], ['ankle.plantar', -20, 0.4700], ['ankle.dorsi', 10, 0.8707]],
};
// Poses in which only one division of the forces is possible: left = right and no friction (μ = 0), so every contact carries W/2 = 326.67 N straight up. Levers in metres.
const FRAME = { r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, -1] }; // right = +x, so the front of the body = −z
const both = (x, y, z, k) => ({ [k === 'h' ? 'lh' : 'lf']: [-x, y, z], [k === 'h' ? 'rh' : 'rf']: [x, y, z] });
const trunkUpright = { pelvis: FRAME, chest: FRAME, lumbar: [0, 1.0, 0], supr: [0, 1.4, 0], head: [0, 1.55, 0] };
const legsDown = { hip: both(0.1, 0.9, 0, 'f'), kn: both(0.1, 0.5, 0, 'f'), an: both(0.1, 0.1, 0, 'f'), toe: both(0.1, 0, 0, 'f') };
const armsDown = (x, y, z) => ({ sh: both(x, y, z, 'h'), el: both(x, y - 0.28, z, 'h'), wr: both(x, y - 0.56, z, 'h'), grip: both(x, y - 0.63, z, 'h') });
const K = 0.0131051536 / 0.63, OVER = 0.2 + 0.2 * K / (0.9999 - K), lean = (s) => [0.2 - OVER * s / 0.63, 1.4 + Math.sqrt(0.63 ** 2 - OVER ** 2) * s / 0.63, 0]; // place at s metres along the arm that leans over the head (see there)
const POSES = {
  // hanging on two straight arms: no lever anywhere. Hands: 2 · (0.5 / 0.93)² = 0.578
  'hang, straight arms': { on: 'h', P: { ...trunkUpright, ...legsDown, sh: both(0.2, 1.4, 0, 'h'), el: both(0.2, 1.68, 0, 'h'), wr: both(0.2, 1.96, 0, 'h'), grip: both(0.2, 2.03, 0, 'h') },
    tau: { 'shoulder.flex': 0, 'shoulder.abd': 0, 'elbow.flex': 0, 'trunk.flex': 0 }, hands: 0.5781 },
  // upper arms straight out to the sides (0.28 m), forearms up: 326.67 · 0.28 − 16.66 · 0.1611 − 9.02 · 0.28 − 3.66 · 0.28 = 85.24 N·m pull the arm down; share 85.24 / 60.14
  'hang, upper arms level': { on: 'h', P: { ...trunkUpright, ...legsDown, sh: both(0.2, 1.4, 0, 'h'), el: both(0.48, 1.4, 0, 'h'), wr: both(0.48, 1.68, 0, 'h'), grip: both(0.48, 1.75, 0, 'h') },
    tau: { 'shoulder.abd': 85.24, 'elbow.flex': 0 }, util: { 'shoulder.abd': 1.417 }, hands: 0.5781 },
  // leaning on the hands, upper arms down, forearms straight out: 326.67 · 0.28 − 9.02 · 0.1277 − 3.66 · 0.28 = 89.29 N·m. The hold pushes the forearm up, towards the upper arm, so the elbow has to
  // straighten: shares 89.29 / 36 and (shoulder, arm down) 89.29 / 60.14
  'support, elbows at 90°': { on: 'h', P: { ...trunkUpright, ...legsDown, sh: both(0.2, 1.4, 0, 'h'), el: both(0.2, 1.12, 0, 'h'), wr: both(0.48, 1.12, 0, 'h'), grip: both(0.48, 1.19, 0, 'h') },
    tau: { 'shoulder.abd': 89.29, 'elbow.flex': 89.29 }, util: { 'elbow.flex': 2.480, 'shoulder.abd': 1.485 }, hands: 0.5781 },
  // ONE HAND: the whole weight: the segments of de Leva add up to 99.99 %, so 653.28 N. Hands: (0.9999 / 0.93)² = 1.1560; allowed because a jug holds 1.2.
  // Both shoulders above the middle of the body, right arm straight up, left arm hanging: no lever anywhere
  'hang on one hand, all in one line': { on: 'h', one: 'rh', P: { ...trunkUpright, ...legsDown, sh: both(0, 1.4, 0, 'h'), el: { lh: [0, 1.12, 0], rh: [0, 1.68, 0] }, wr: { lh: [0, 0.84, 0], rh: [0, 1.96, 0] }, grip: { lh: [0, 0.77, 0], rh: [0, 2.03, 0] } },
    tau: { 'shoulder.flex': 0, 'shoulder.abd': 0, 'elbow.flex': 0, 'trunk.flex': 0, 'trunk.lat': 0 }, hands: 1.1560 },
  // Shoulders 0.2 m to the sides: the straight right arm (0.63 m) leans over the head until the centre of mass is under the grip. The two arms weigh the same and hang from ±0.2, so only the lean of the
  // right one counts: Σ share · place = 0.0255 · 0.161112 + 0.0138 · 0.407652 + 0.0056 · 0.602 = 0.0131051536 per 0.63 m = K = 0.0208018; 0.9999 x = K (x − 0.2) → x = −0.2 K / (0.9999 − K) = −0.0042492.
  // About the shoulder: 653.346 · (0.9999 − K) · 0.2042492 = 653.346 · 0.9999 · 0.2 = 130.66 N·m. The hold pulls the arm outward, so the muscles that raise it sideways hold it. Their strength: the arm is
  // asin(0.20425 / 0.63) = 18.92° from straight up, and over the last 20° it runs to the mean of the four, 63.48 (fastStatics.js UP): x = 0.9459, x² (3 − 2x) = 0.9915, 63.48 − 0.9915 · 7.79 = 55.756; 130.66 / 55.756
  'hang on one hand, shoulders wide': { on: 'h', one: 'rh', P: { ...trunkUpright, ...legsDown, sh: both(0.2, 1.4, 0, 'h'), el: { lh: [-0.2, 1.12, 0], rh: lean(0.28) }, wr: { lh: [-0.2, 0.84, 0], rh: lean(0.56) }, grip: { lh: [-0.2, 0.77, 0], rh: lean(0.63) } },
    tau: { 'shoulder.abd': 130.66, 'trunk.flex': 0, 'trunk.lat': 0 }, util: { 'shoulder.abd': 2.3434 }, hands: 1.1560 },
  // squat on two feet, arms hanging: forward of the pose's zero (= −z): hip −0.25, knee 0.15, ankle −0.05, lumbar −0.20, shoulders 0.05, head 0.10. The centre of all de Leva masses, so the toes: −0.05646.
  // Ground force · lever − weight of what is below: knee 62.96 N·m (straighten), hip 37.82 (straighten); trunk 58.60 from the weight of head, trunk and arms in front of the lumbar joint
  'squat on two feet': { on: 'f', P: { pelvis: FRAME, chest: FRAME, lumbar: [0, 0.62, 0.2], supr: [0, 1.02, -0.05], head: [0, 1.17, -0.1], ...armsDown(0.2, 1.02, -0.05),
    hip: both(0.1, 0.5, 0.25, 'f'), kn: both(0.1, 0.55, -0.15, 'f'), an: both(0.1, 0.15, 0.05, 'f'), toe: both(0.1, 0.05, 0.05645536, 'f') },
  tau: { 'knee.flex': 62.96, 'hip.flex': 37.82, 'trunk.flex': 58.60 }, util: { 'knee.flex': 0.3411, 'hip.flex': 0.1799, 'trunk.flex': 0.4206 } },
  // tiptoe: everything above the toes, only the ankles 10 cm behind; toes 0.6 cm behind it too. 326.67 · 0.09414 − 8.43 · 0.03766 = 30.44 N·m; share 30.44 / 120.74
  tiptoe: { on: 'f', P: { ...trunkUpright, ...armsDown(0.2, 1.4, 0), hip: both(0.1, 0.9, 0, 'f'), kn: both(0.1, 0.5, 0, 'f'), an: both(0.1, 0.1, 0.1, 'f'), toe: both(0.1, 0, 0.0058572, 'f') },
    tau: { 'ankle.plantar': 30.44 }, util: { 'ankle.plantar': 0.2521 } },
};
export function byHand() {
  const red = [], body = BODIES[KEY], S = strengthFor(body); let checks = 0;
  const same = (what, x, y, tol) => { checks++; if (!(Math.abs(x - y) <= tol)) red.push(`${what}: ${(+x).toFixed(4)}, by hand ${y}`); };
  for (const [k, x] of Object.entries(HAND.strength)) { const [j, d] = k.split('.'); same(`strength ${k}`, S[j][d], x, 0.02); if (k !== 'elbow.ext') same(`strength.js ${k}`, strengthOf(body)[j][d], x, 0.02); }
  for (const [k, deg, x] of HAND.curve) same(`angle factor ${k} at ${deg}°`, curveFactor('female', k, deg), x, 1e-4);
  same('effort of a hand on a jug is measured against (body weights)', FMAX_BW.jug, 0.93, 0); same('a hand on a jug can hold (body weights)', GRIP_BW.jug, 1.2, 0); same('a hand on a crimp can hold', GRIP_BW.crimp, 0.6, 0); same('friction of a hand', MU.hand, 0.96, 0); same('friction of a shoe', FOOT_GRIP, 0.76, 0);
  same('tilt of the foot in', FOOT_TILT.inv[1], 42, 0); same('tilt of the foot out', FOOT_TILT.ev[1], 18, 0);
  for (const [name, q] of Object.entries(POSES)) {
    const at = q.on === 'h' ? 'grip' : 'toe', on = q.one ? [q.one] : LIMBS.filter((n) => n[1] === q.on), r = solveForces(body, q.P, on.map((n) => ({ limb: n, p: q.P[at][n], n: [0, 1, 0], t1: [1, 0, 0], mu: 0, fmax: (q.one ? 1.2 : 0.93) * 653.346, fref: 0.93 * 653.346 })), { strength: S });
    if (!r.ok) { red.push(`${name}: no equilibrium`); continue; }
    for (const n of on) same(`${name}: force on ${n}`, r.F[n][1], q.one ? 653.28 : 326.67, 0.1);
    if (q.hands) same(`${name}: cost of the hands`, r.hands, q.hands, 2e-4);
    for (const [what, list, tol] of [['tau', q.tau, 0.05], ['util', q.util || {}, 1e-3]]) for (const [k, x] of Object.entries(list)) { const [j, a] = k.split('.'); for (const n of j === 'trunk' ? [''] : LIMBS.filter((m) => m[1] === (/shoulder|elbow/.test(j) ? 'h' : 'f') && (!q.one || m === q.one)).map((m) => m + '.')) same(`${name}: ${what === 'tau' ? 'moment' : 'share'} ${n}${k}`, Math.abs(r[what][n + j][a]), x, tol); }
  }
  // the head 8 cm in front of the base of the neck: 0.0668 · 653.35 · 0.08 = 3.491 N·m of 21 → (0.1663)² = 0.02764; 8 cm behind it: of 15 → 0.05418; 8 cm to the side: of 16 → 0.04762
  for (const [what, d, x] of [['forward', [0, 0, -0.08], 0.02764], ['backward', [0, 0, 0.08], 0.05418], ['sideways', [0.08, 0, 0], 0.04762]]) {
    const q = POSES['hang, straight arms'].P, P = { ...q, neck: [0, 1.45, 0], head: [d[0], 1.55, d[2]], ang: { neck: { flex: 0, lat: 0, rot: 0 } } }; same(`neck, head ${what}`, neckCost(body, P).moment, x, 5e-5);
  }
  return { ok: !red.length, checks, red };
}

// ---------- REFERENCE ----------
const GROUPS = ['trunk', 'shoulder', 'elbow', 'hip', 'knee', 'ankle'], r7 = (x) => Math.round(x * 1e7) / 1e7;
export async function readReference() {
  const url = new URL('./strengthReference.json', import.meta.url), D = NODE ? JSON.parse((await import('node:fs')).readFileSync(url, 'utf8')) : await (await fetch(url, { cache: 'no-cache' })).json();
  const { openWall } = await import('../src/stanceWall.js'), body = { ...D.body, shape: SHAPE[D.body.key] || null }, list = [];
  for (const [id, p] of Object.entries(D.problems)) { const wall = openWall({ id, blocks: p.blocks }); p.stances.forEach((s, k) => list.push({ name: `${id} ${k}`, v: s.v, S: { body, limbs: s.limbs, floor: p.floor, frame: p.frame, next: null, obstacles: [], wall } })); }
  return { D, list };
}
// the cost of one stance in parts; `penalty` = the total of the other variant
export function partsOf(S, v, options = {}) {
  const e = makeProblem(S, 'rest', { passive: 'measured', ...options }).eval(v, { open: true }), out = { ok: e.ok, total: e.cost }; if (!e.forces) return out;
  for (const g of GROUPS) out[g] = 0; for (const [j, axes] of Object.entries(e.forces.util)) for (const u of Object.values(axes)) out[j.split('.').at(-1)] += u * u;
  const { hands, stretch, ends, neck } = e.parts; Object.assign(out, { hands, stretch, ends, neck, feetCarry: e.forces.share.feet, penalty: makeProblem(S, 'rest', { passive: 'penalty', ...options }).eval(v, { open: true }).cost });
  for (const k in out) if (k !== 'ok') out[k] = r7(out[k]); return out;
}
// A part may differ by 0.5 % or by 0.0001 of cost (the lightest stance costs 0.14): far below what matters for a pose, far above rounding [assumption]
const SAME = { part: 0.005, least: 1e-4 };
export async function againstReference() {
  const { D, list } = await readReference(), red = [], worst = {}; if (D.version !== COST_VERSION) red.push(`the reference is of cost ${D.version}, the code has ${COST_VERSION}: look at what changed, then write it again`);
  for (const { name, S, v } of list) {
    const now = partsOf(S, v), ref = D.expected[name], bad = []; if (now.ok !== ref.ok) bad.push(`allowed ${now.ok}, was ${ref.ok}`);
    for (const k in ref) if (k !== 'ok') { const d = Math.abs((now[k] ?? NaN) - ref[k]); if (!(d <= Math.max(SAME.least, SAME.part * Math.abs(ref[k])))) { bad.push(`${k} ${ref[k].toFixed(4)} → ${now[k]?.toFixed(4)}`); } worst[k] = Math.max(worst[k] || 0, d); }
    if (bad.length) red.push(`${name}: ${bad.join(', ')}`);
  }
  return { ok: !red.length, stances: list.length, red, worst };
}

// Grip: two feet on holds that lean. A slope of 36° needs μ = 0.727, one of 39° needs 0.810: the first holds, the second slips (0.76 in between)
export async function gripTest() {
  const { list } = await readReference(), { S, v } = list[0], red = [];
  for (const [deg, holds] of [[36, true], [39, false]]) {
    const a = deg * Math.PI / 180, limbs = Object.fromEntries(['lf', 'rf'].map((n) => { const c = S.limbs[n]; return [n, { ...c, up: c.up.map((x, i) => x * Math.cos(a) + c.out[i] * Math.sin(a)) }]; }));
    const e = makeProblem({ ...S, limbs }, 'rest', { passive: 'measured' }).eval(v, { open: true }); if (Number.isFinite(e.cost) !== holds) red.push(`two feet on a slope of ${deg}°: ${holds ? 'should hold' : 'should slip'}`);
  }
  return { ok: !red.length, red };
}

// Hanging on one hand: whatever the pose, the body is put with its centre of mass straight under the hold (1e-8 m), and then only the hold decides: a jug carries the whole weight, a crimp, a sloper
// and (for now) a ledge do not
export async function hangTest() {
  const { list } = await readReference(), { S, v } = list[0], red = []; let poses = 0;
  for (const [type, holds] of [['jug', true], ['edge', false], ['crimp', false], ['sloper', false]]) for (const n of ['lh', 'rh']) for (const turn of [-0.4, 0, 0.4]) {
    const w = v.slice(); w[3] += turn; w[11] += turn; const e = makeProblem({ ...S, limbs: { [n]: { ...S.limbs[n], type } } }, 'rest', { passive: 'measured' }).eval(w, { open: true }); poses++;
    if (!(e.P.off <= 1e-8)) red.push(`${n}, turned ${turn}: centre of mass ${e.P.off} m beside the hold`);
    if (Number.isFinite(e.cost) !== holds) red.push(`hanging on one ${type} (${n}, turned ${turn}): ${holds ? 'should hold' : 'should not hold'}`);
    if (holds && e.forces) { const F = e.forces.F[n], W = e.forces.W; if (Math.hypot(F[0], F[1] - W, F[2]) > 1e-3) red.push(`${n}: force ${F.map((x) => x.toFixed(1))} N, should be the weight ${W.toFixed(1)}`); }
  }
  return { ok: !red.length, red, poses };
}

export async function run() { const hand = byHand(), reference = await againstReference(), grip = await gripTest(), hang = await hangTest(); return { ok: hand.ok && reference.ok && grip.ok && hang.ok, hand, reference, grip, hang }; }
export function report(r) { // lines; a red one with its first reasons
  const line = (q, text) => [`${q.ok ? 'ok   ' : 'RED  '}${text}`, ...q.red.slice(0, 6).map((x) => `       ${x}`), ...(q.red.length > 6 ? [`       … and ${q.red.length - 6} more`] : [])];
  return [...line(r.hand, `strengths, angle factors, joint moments and neck against numbers worked out by hand: ${r.hand.checks} numbers`), ...line(r.reference, `cost of every part of ${r.reference.stances} rest stances = reference (0.5 %)`), ...line(r.grip, 'a shoe holds on a slope of 36° and slips at 39°'), ...line(r.hang, `one hand: the body hangs straight under the hold; a jug carries her, a ledge, crimp or sloper does not (${r.hang.poses} poses)`)].join('\n');
}

// ---------- TIPPING (information, never red) ----------
// Which of the known kinds of stance is the cheapest with arms 0.7 ×, 1 × and 1.5 × as strong? Another winner = the two are as good as each other as far as we know (the strength of an arm is not known better
// than that), so the choice says nothing about what looks natural. The other kinds of stance (`others` in strengthReference.json) come from a long search, done once (--pool); every one goes
// downhill again here for each strength. A better kind that the search did not find is not seen, and after a change of the cost the list gets old.
export const ARMS = [0.7, 1, 1.5];
const OTHER = 0.1, NEAR = 1.6; // m: a joint this far away = another stance (as movePathTest.js) · others up to 1.6 × the cheapest are kept [assumption]
const PARTS = ['sh', 'el', 'wr', 'hip', 'kn', 'an'], gapOf = (P, Q) => Math.max(...PARTS.flatMap((k) => Object.keys(P[k]).map((n) => Math.hypot(...P[k][n].map((x, i) => x - Q[k][n][i])))));
const withArms = (x, f) => { globalThis.armFactor = x; try { return f(makeProblem); } finally { globalThis.armFactor = 1; } };
const kindOf = (P) => `hip ${Math.round(100 * P.xy[1])} cm, knees ${Math.round(P.ang.lf.kflex)}/${Math.round(P.ang.rf.kflex)}°, elbows ${Math.round(P.ang.lh.eflex)}/${Math.round(P.ang.rh.eflex)}°`;
export async function tipping(only = null) {
  const { D, list } = await readReference(), { sqp } = await import('../src/stanceSearch.js'), rows = [];
  for (const { name, S, v } of list) {
    if (only && !name.startsWith(only)) continue; const kinds = [v, ...(D.others?.[name] || [])], row = { name, kinds: kinds.length, at: {} }; rows.push(row);
    for (const x of ARMS) withArms(x, (make) => {
      const pb = make(S, 'rest', { passive: 'measured' }), all = kinds.map((w) => { const e0 = pb.eval(w), r = sqp(pb, w), e = r.v ? pb.eval(Array.from(r.v)) : e0; return e.ok && !(e0.ok && e0.cost < e.cost) ? e : e0; }).filter((e) => e.ok).sort((a, b) => a.cost - b.cost), other = all.find((e) => gapOf(e.P, all[0].P) > OTHER);
      row.at[x] = { cost: all[0]?.cost, P: all[0]?.P, next: other?.cost, nextKind: other && kindOf(other.P) };
    });
    const now = row.at[1]; row.tips = ARMS.filter((x) => x !== 1 && row.at[x].P && now.P && gapOf(row.at[x].P, now.P) > OTHER); row.gap = row.tips.map((x) => Math.round(100 * gapOf(row.at[x].P, now.P)));
  }
  return rows;
}
export function tippingReport(rows) {
  return [`info  arms ${ARMS.join(' / ')} × as strong: the choice changes for ${rows.filter((r) => r.tips.length).length} of ${rows.length} stances`, ...rows.map((r) => `       ${r.name} (${r.kinds} kinds): ${ARMS.map((x) => `${x}× ${r.at[x].cost?.toFixed(3)}${r.at[x].next ? ` (next ${r.at[x].next.toFixed(3)})` : ''}`).join(' · ')}${r.tips.length ? ` · CHANGES at ${r.tips.map((x, i) => `${x}× (${r.gap[i]} cm)`).join(', ')}: ${kindOf(r.at[1].P)} → ${kindOf(r.at[r.tips[0]].P)}` : ''}`)].join('\n');
}
// the long search for one stance: every strength its own search, and what stands with the hips 25 and 50 cm higher or lower
async function pool({ S, v }, seed = 1) {
  const { search, sqp } = await import('../src/stanceSearch.js'), found = [];
  for (const x of ARMS) withArms(x, (make) => {
    const pb = make(S, 'rest', { passive: 'measured' }), r = search(pb, { seed, sure: 1, starts: 24, most: 24 });
    for (const q of [r, r.second, ...(r.runs || [])]) if (q?.v && q.ok !== false) found.push(Array.from(q.v));
    for (const d of [-0.5, -0.25, 0.25, 0.5]) { const w = v.slice(); w[1] += d; const q = sqp(pb, w); if (q.v) found.push(Array.from(q.v)); }
  });
  const pb = makeProblem(S, 'rest', { passive: 'measured' }), all = found.map((w) => { const r = sqp(pb, w), u = r.v ? Array.from(r.v) : w; return { v: u, e: pb.eval(u) }; }).filter((q) => q.e.ok).sort((a, b) => a.e.cost - b.e.cost), keep = [{ v, e: pb.eval(v) }];
  for (const q of all) if (keep.length < 7 && q.e.cost < NEAR * keep[0].e.cost && keep.every((k) => gapOf(k.e.P, q.e.P) > OTHER)) keep.push(q);
  return keep.slice(1).map((q) => q.v.map((x) => Math.round(x * 1e6) / 1e6));
}

if (MAIN) {
  const poolArg = process.argv.find((a) => a.startsWith('--pool=')); // --pool=<name of a stance>: one line of JSON, so that several can run side by side; --others=<file with those lines> puts them in the reference
  if (poolArg) { const q = (await readReference()).list.find((s) => s.name === poolArg.slice(7)), t = performance.now(), others = await pool(q); console.error(`${q.name}: ${others.length} others, ${Math.round((performance.now() - t) / 1000)} s`); console.log(JSON.stringify([q.name, others])); process.exit(0); }
  if (process.argv.includes('--write')) {
    const fs = await import('node:fs'), { D, list } = await readReference(); D.version = COST_VERSION; D.expected = Object.fromEntries(list.map(({ name, S, v }) => [name, partsOf(S, v)])); fs.writeFileSync(new URL('./strengthReference.json', import.meta.url), JSON.stringify(D) + '\n'); console.log(`written: ${list.length} stances, cost ${COST_VERSION}`);
  }
  const others = process.argv.find((a) => a.startsWith('--others='));
  if (others) { const fs = await import('node:fs'), { D } = await readReference(); D.others = Object.fromEntries(fs.readFileSync(others.slice(9), 'utf8').trim().split('\n').map((l) => JSON.parse(l))); fs.writeFileSync(new URL('./strengthReference.json', import.meta.url), JSON.stringify(D) + '\n'); }
  const r = await run(); console.log(report(r)); process.exitCode = r.ok ? 0 : 1;
  const tip = process.argv.find((a) => a.startsWith('--tipping')); if (tip) console.log(tippingReport(await tipping(tip.split('=')[1])));
}
