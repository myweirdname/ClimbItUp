// Step 0b: CATALOGUE of ~24 stance situations (Erika) = the "before" record for the redesign of the stance choice.
// Nothing is fixed here: this only records how the CURRENT stance finder (src/stance.js) stands.
//
// A case = a hall problem + (optionally) the stance after the first k beta moves + (optionally) limbs let go afterwards
// ('release', test mode: 'lf:-' style). Cases 20 (wide feet) needs holds that do not exist in the hall; they live in an extra
// problem 'cat-wide' that this file appends to HALL_DEF.problemDefs at load time – in THIS page only (layout.js is not touched;
// the regression test's hall row never sees it because it runs in its own page). The extra problem is appended LAST, so the
// ids/positions/random turns of the 18 existing problems are unchanged.
//
// Measuring reuses tools/startPose.js (measure/measureAll: same numbers and pictures as the b0 sheet). The moves/releases are
// played inside a wrapper around climber.reset(), so startPose's own rest + measurement follow (1 s extra rest after the last move).
//
//   const K = await import('/tools/catalog.js');
//   const r = await K.run({ port: 8170 });      // measures all, saves sheets 0b-sheet-1..4.png + 0b-table.json through the png sink
//   K.table(r)                                   // markdown table
//
// Step 1: old and new next to each other, per situation: now | new rest | R (letting go) | G (just grabbed), side + oblique, ONE camera (that of "now").
//   const r = await K.compare(3, { port: 8176 }); // sheet 1-sheet-3.png + 1-stances.json (one JSON line per stance)
//   await K.compare([3, 7], { solver })           // solver(cs, role, ctx) => { P, v, cost, forces, version } | { why }  (synchronous)
//   await K.hookTest([3])                         // the pose hook: current pose in = same joints and picture out
// Without a solver the "new" columns show the CURRENT pose put on through the hook (placeholder).
//
// Step 1, part 4: the real search. It runs in Node (tools/searchBench.js), on situations that this page writes out; the sheets show its result.
//   await K.situations([3, 1, 7, 21], { port })   // 1-situations.json: every situation as plain data, with its own piece of the wall
//   await K.sheets([3, 1, 7, 21], { stances, rows, port })  // 1-situation-<n>.png: now | rest | R | G, one row per variant, one camera, with the forces and the
//                                                 // cost of the SOLVER under the picture. stances = result of `searchBench.js pick`
import { HALL_DEF } from '../src/hall/layout.js';
import { getHall, climberFor, FILES } from './hallRow.js';
import * as SP from './startPose.js';
import * as R from './regress.js';
import { wp } from '../src/rig.js';
import { W as STANCE_W } from '../src/stance.js';
import { unionShape } from '../src/hall/hallShape.js';
import { bodySegments, penetration } from '../src/rig.js';
import { drawPose, gripsAt } from '../src/poseRig.js';
import { wall as shape } from '../src/wallShape.js';
import { situationOf } from '../src/stance.js';
import { shoePoints, stancePose } from '../src/stancePose.js';
import { makeProblem, holdNormal } from '../src/stanceCost.js';
import { solveForces } from '../src/body/fastStatics.js';
import { poseOfRig, contactsOfRig } from '../src/body/forceView.js';
import { statics } from '../src/body/statics.js';
import { BODIES } from '../src/bodies.js';
import * as THREE from 'three';

// ---- B8 (unit test): per case ONLY the own section (panels, volumes) and the own holds are shown AND measured ----
// The other holds/blocks of the hall are taken out of H.holds / H.shape (and hidden) while the case is measured, then put back.
function isolate(H, cs) {
  const prob = H.problems.find((p) => p.id === cs.problem), sec = H.section(prob.sectionId);
  const own = new Set(prob.holds);
  const vols = new Set(HALL_DEF.volumes.filter((v) => v.sectionId === prob.sectionId).map((v) => v.id));
  const blocks = H.shape.blocks.filter((b) => b.name.split('.')[0] === prob.sectionId || vols.has(b.name));
  const saved = { holds: H.holds, shape: H.shape, hidden: [] };
  H.holds = prob.holds;
  H.shape = unionShape(blocks, `${H.shape.name}:${prob.sectionId}`);
  const box = new THREE.Box3(), x0 = sec.x0 - 0.05, x1 = sec.x0 + sec.faceWidth + 0.05;
  for (const o of saved.holds) if (!own.has(o) && o.mesh.visible) { o.mesh.visible = false; saved.hidden.push(o.mesh); }
  for (const o of H.group.children) { // panels, bodies, signs, pads, volumes of the other sections
    if (!o.isMesh || !o.visible || saved.hidden.includes(o) || o.userData.hold) continue;
    box.setFromObject(o);
    const cx = (box.min.x + box.max.x) / 2;
    if (cx < x0 || cx > x1) { o.visible = false; saved.hidden.push(o); }
  }
  return () => { H.holds = saved.holds; H.shape = saved.shape; for (const m of saved.hidden) m.visible = true; };
}

// ---- A3 (2 modes per situation): "hang" = the stance finder as it is (rest, straight arms preferred: W.bend); "pull" = ready to
// climb: what the CURRENT finder allows without changing src/stance.js = elbow flexion costs nothing (W.bend = 0). Hip distance
// does NOT respond to any weight (z stays at the start value, step 0 afwerking notes) – it needs the finder of step 1.
// No distance limit in either mode (Zampagni 2011: no norm in cm).
export const MODES = { hang: {}, pull: { bend: 0 } };

// ---- extra problem (only in this page): vertical panel, hands normal, feet WIDE (±0.5 m) ----
const EXTRA = [{
  id: 'cat-wide', sectionId: 'S2', displayName: 'Catalogue: wide feet', colorId: 0x888888, goalText: 'catalogue case 20 (not a hall problem)',
  holdCount: { a: [-0.22, 1.85, 'jug'], b: [0.22, 1.85, 'jug'], c: [-0.5, 0.5, 'edge'], d: [0.5, 0.5, 'edge'] },
  start: 'a b c d', beta: 'rh:b' }]; // (beta only needs one hand move for the parser; never played)
if (!HALL_DEF.problemDefs.some((p) => p.id === 'cat-wide')) HALL_DEF.problemDefs.push(...EXTRA); // before the hall is created (reload the page if not)

// id, problem, k = number of beta moves played before measuring, release = limbs let go after that, expect = one sentence
export const CASES = [
  { n: 1, id: 'slab-1 start', problem: 'slab-1', k: 0, section: 'S1', expect: 'weight above the feet (relative to g), heels low, arms light' },
  { n: 2, id: 'slab-2 start', problem: 'slab-2', k: 0, section: 'S1', expect: 'weight above the feet (relative to g), heels low, arms light' },
  { n: 3, id: 'vert-1 start', problem: 'vert-1', k: 0, section: 'S2', expect: 'anchor: calm, frontal, arms not bent without reason' },
  { n: 4, id: 'vert-2 start', problem: 'vert-2', k: 0, section: 'S2', expect: 'anchor: calm, frontal, arms not bent without reason' },
  { n: 5, id: 'over20-1 start', problem: 'over20-1', k: 0, section: 'S3', expect: 'arms straight, hips not far away without reason' },
  { n: 6, id: 'over20-2 start', problem: 'over20-2', k: 0, section: 'S3', expect: 'arms straight, hips not far away without reason' },
  { n: 7, id: 'over40-1 start', problem: 'over40-1', k: 0, section: 'S4', expect: 'body tension, feet keep pressing, straight arms' },
  { n: 8, id: 'over40-2 start', problem: 'over40-2', k: 0, section: 'S4', expect: 'body tension, feet keep pressing, straight arms' },
  { n: 9, id: 'roof-1 start', problem: 'roof-1', k: 0, section: 'S5 (back wall vertical)', expect: 'like vertical' },
  { n: 10, id: 'roof-2 start, feet off', problem: 'roof-2', k: 0, release: ['lf', 'rf'], section: 'S5 (back wall vertical)', expect: 'hanging without feet (the problem starts by letting go)' },
  { n: 11, id: 'kink-1 start', problem: 'kink-1', k: 0, section: 'S6', expect: 'like vertical' },
  { n: 12, id: 'kink-2 start', problem: 'kink-2', k: 0, section: 'S6', expect: 'like vertical' },
  { n: 13, id: 'corner-1 start', problem: 'corner-1', k: 0, section: 'S7', flip: true, expect: 'info only (stemming does not exist yet)' },
  { n: 14, id: 'corner-2 start', problem: 'corner-2', k: 0, section: 'S7', expect: 'info only (stemming does not exist yet)' },
  { n: 15, id: 'vol-1 start', problem: 'vol-1', k: 0, section: 'S9', expect: 'info only (foot on a volume = ordinary hold)' },
  { n: 16, id: 'vol-2 start', problem: 'vol-2', k: 0, section: 'S9', expect: 'info only (foot on a volume = ordinary hold)' },
  { n: 17, id: 'arete-1 start', problem: 'arete-1', k: 0, section: 'S8', expect: 'info only (layback/heel hook do not exist yet)' },
  { n: 18, id: 'arete-2 start', problem: 'arete-2', k: 0, section: 'S8', expect: 'info only (layback/heel hook do not exist yet)' },
  { n: 19, id: 'high foot on the slab (slab-2 after rf:e)', problem: 'slab-2', k: 1, section: 'S1', expect: 'high foot, knee to the chest, weight still on the low foot – "does not look real yet" (user)' },
  { n: 20, id: 'wide feet (cat-wide)', problem: 'cat-wide', k: 0, section: 'S2', expect: 'hips low and close, knees out' },
  { n: 21, id: 'one hand off, vertical (vert-1, rh let go)', problem: 'vert-1', k: 0, release: ['rh'], section: 'S2', expect: 'release posture: weight to the diagonal' },
  { n: 22, id: 'one hand off, 40° (over40-1, lh let go)', problem: 'over40-1', k: 0, release: ['lh'], section: 'S4', expect: 'same on the overhang: feet pull/press, hip turns in' },
  { n: 23, id: 'turned in needed (over40-2 after lf:e)', problem: 'over40-2', k: 1, section: 'S4', expect: 'hip against the wall, frontal impossible without a frog' },
  { n: 24, id: 'drop knee (over20-2 after rf:e)', problem: 'over20-2', k: 1, section: 'S3', expect: 'knee in/down, hip turned in' },
];

const DT = 1 / 30, SETTLE = 0.8;
async function rest(c, secs) {
  for (let t = 0; t < secs; t += DT) { do { c.update(DT, { x: 0, y: 0 }, R.BUDGET); } while (c.frameJob); }
}

// Bring the climber into the state of a case: a wrapper around reset() plays k moves + releases; `body` (which calls startPose,
// i.e. reset + rest) runs inside it, with the case isolated and the stance weights of `mode`.
async function withCase(cs, mode, isolated, body) {
  const c = await climberFor(FILES[0]), H = getHall();
  if (!H.problems.some((p) => p.id === cs.problem)) throw new Error(`problem ${cs.problem} not in the hall: reload the page and import catalog.js first`);
  const origUpdate = c.update;
  let done = false;
  const playMoves = () => {
    const beta = H.betaFor();
    for (let i = 0; i < cs.k; i++) {
      const [limb, hold] = beta[i];
      const res = c.startMove(limb, hold);
      if (!res.ok) throw new Error(`catalog ${cs.n}: move ${i} ${limb} refused: ${res.reason}`);
      for (let t = 0; c.limbs[limb].move && t < 5; t += DT) { do { origUpdate.call(c, DT, { x: 0, y: 0 }, R.BUDGET); } while (c.frameJob); }
      for (let t = 0; t < SETTLE; t += DT) { do { origUpdate.call(c, DT, { x: 0, y: 0 }, R.BUDGET); } while (c.frameJob); }
    }
    for (const n of cs.release || []) {
      const res = c.startMove(n, null);
      if (!res.ok) throw new Error(`catalog ${cs.n}: release ${n} refused: ${res.reason}`);
      for (let t = 0; t < SETTLE; t += DT) { do { origUpdate.call(c, DT, { x: 0, y: 0 }, R.BUDGET); } while (c.frameJob); }
    }
  };
  c.update = function (...a) {
    if (!done) { // first call after reset(): the 1 s rest of startPose begins here – first settle the start, then the moves
      done = true;
      c.update = origUpdate;
      do { origUpdate.call(c, DT, { x: 0, y: 0 }, R.BUDGET); } while (c.frameJob);
      for (let t = 0; t < 1; t += DT) { do { origUpdate.call(c, DT, { x: 0, y: 0 }, R.BUDGET); } while (c.frameJob); }
      playMoves();
    }
    return origUpdate.apply(this, a);
  };
  const W0 = { ...STANCE_W }, undo = isolated ? isolate(H, cs) : () => {};
  Object.assign(STANCE_W, MODES[mode]);
  try {
    return await body(c, H);
  } finally { c.update = origUpdate; Object.assign(STANCE_W, W0); undo(); }
}

// measure one case with startPose.measureAll (its normal rest + measurement)
async function measureCase(cs, pic, w = 300, h = 400, mode = 'hang', isolated = true) {
  const T0 = performance.now();
  return withCase(cs, mode, isolated, async (c) => {
    const res = await SP.measureAll({ ids: [cs.problem], pictures: pic, cols: 1, w, h });
    const o = res[0];
    const s = c.stance || {};
    o.stanceCost = s.cost ?? null; o.stanceParts = s.parts ?? null; o.stanceMs = s.ms ?? null; o.evals = s.evals ?? null;
    o.totalMs = Math.round(performance.now() - T0);
    o.contacts = ['lh', 'rh', 'lf', 'rf'].map((n) => (c.limbs[n].hold ? n : null)).filter(Boolean).join(' ');
    return { o, canvas: res.canvas };
  });
}

export async function run({ pictures = true, port = 8170, perSheet = 6, cols = 3, only = null, modes = ['hang', 'pull'], isolated = true } = {}) {
  const list = CASES.filter((cs) => !only || only.includes(cs.n)).flatMap((cs) => modes.map((mode) => ({ ...cs, mode })));
  const out = [];
  const cvs = [];
  for (const cs of list) {
    const { o, canvas } = await measureCase(cs, pictures, 300, 400, cs.mode, isolated);
    out.push({ ...o, ...cs });
    if (pictures) cvs.push(canvas);
  }
  if (pictures) {
    const w = cvs[0].width, h = cvs[0].height;
    for (let s = 0; s * perSheet < list.length; s++) {
      const part = list.slice(s * perSheet, (s + 1) * perSheet), rows = Math.ceil(part.length / cols);
      const cv = document.createElement('canvas');
      cv.width = cols * w; cv.height = rows * h;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      part.forEach((cs, i) => {
        const x = (i % cols) * w, y = Math.floor(i / cols) * h, r = out[s * perSheet + i];
        ctx.drawImage(cvs[s * perSheet + i], x, y);
        ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, 22); // replace startPose's label by the catalogue label
        ctx.fillStyle = '#111'; ctx.font = 'bold 15px sans-serif';
        ctx.fillText(`#${cs.n} ${cs.mode} ${cs.id}  (${r.panel}°)  ${r.contacts}`, x + 6, y + 16);
        ctx.strokeStyle = '#999'; ctx.strokeRect(x, y, w, h);
      });
      await SP.save(cv, `afw-sheet-${s + 1}`.replace(/$/, '.png'), port);
    }
    // single sheets per case would be 24 files; the overview sheets above + per-case crops on request: K.one(n)
  }
  const data = out.map((r) => { const { canvas, ...x } = r; return x; });
  if (port) {
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    await fetch(`http://127.0.0.1:${port}/save?name=afw-table.json`, { method: 'POST', body: blob });
  }
  return data;
}

// one case, larger picture (side | oblique), saved as 0b-case-<n>.png
export async function one(n, { port = 8170, w = 520, h = 700, mode = 'hang', isolated = true, name = null } = {}) {
  const cs = CASES.find((c) => c.n === n);
  const { o, canvas } = await measureCase(cs, true, w, h, mode, isolated);
  await SP.save(canvas, name || `0b-case-${n}-${mode}.png`, port);
  return o;
}

const f = (v) => (v == null ? '-' : v);
// markdown table (numbers of the "before" state; hand share / forces: empty column for 0c statics.js)
export function table(res) {
  const head = '| # | situation | panel ° | contacts | tech | hip–wall cm | elbow l/r ° | knee l/r ° | hip l/r ° | CoM side/deep/height cm (vs ball of foot) | pelvis g/panel ° | hand share % (0c) | stance cost | ms (stance) | ms (case) | notes |';
  const sep = '|' + head.split('|').slice(1, -1).map(() => '---').join('|') + '|';
  const rows = res.map((r) => {
    const L = r.legs, A = r.arms;
    const notes = [r.wall.cm > 0 ? `wall ${r.wall.cm} cm (${r.wall.part})` : '', r.stance.fails.length ? `fails: ${r.stance.fails.join(', ')}` : '',
      Object.values(r.hover).some((v) => v > 0.5) ? `hover ${Object.entries(r.hover).filter(([, v]) => v > 0.5).map(([k, v]) => `${k} ${v}`).join(' ')}` : '',
      r.nets.steepen ? `steepen ${r.nets.steepen}` : '', r.nets.push ? `push ${r.nets.push}` : '', r.nets.clavicle ? `clav ${r.nets.clavicle}` : '', r.nets.wallSafe ? `wallSafe ${r.nets.wallSafe}` : ''].filter(Boolean).join('; ') || '-';
    return `| ${r.n} ${r.mode || ''} | ${r.id} | ${r.panel} | ${r.contacts} | ${f(r.stance.tech)} | ${f(r.hipWall)} | ${f(A.lh.elbow)}/${f(A.rh.elbow)} | ${f(L.lf.knee)}/${f(L.rf.knee)} | ${f(L.lf.hip)}/${f(L.rf.hip)} | ${f(r.com.side)}/${f(r.com.deep)}/${f(r.com.height)} | ${f(r.pelvis.g)}/${f(r.pelvis.panel)} |  | ${f(r.stanceCost)} | ${f(r.stanceMs)} | ${r.totalMs} | ${notes} |`;
  });
  return [head, sep, ...rows].join('\n');
}

// ====================================================================================================================
// Step 1: put a given pose P on the model, and show now | new rest | new R | new G next to each other.
// P = the format of src/body/mass.js (pelvis/chest axes, joint positions, world). Optional hints: krot: {lf, rf} (shin rotation,
// deg), elAnt: {lh, rh} / knAnt: {lf, rf} ([x, y, z] bending direction, only used for a straight limb). Head and neck: straight on
// the chest, turned by P.look ({ k, a }, see stancePose.js). A pose without `look` (capturePose) keeps the look direction of pose().
// ====================================================================================================================
const V = (a) => (Array.isArray(a) ? new THREE.Vector3(...a) : new THREE.Vector3(a.x, a.y, a.z));

// Called through the hook at the end of RigClimber.pose() (c.poseOverride): the pose P on the holds the climber has now (src/poseRig.js: no memory of the frame before).
export const applyPose = (c, P) => drawPose(c, P, gripsAt(Object.fromEntries(Object.keys(c.limbs).map((n) => [n, c.limbs[n].hold]))));

// The pose on the model now, in P format, with the hints applyPose needs to reproduce it
export function capturePose(c) {
  const P = poseOfRig(c, BODIES[FILES[0]]);
  const ant = (n) => (c.ant[n] || c.standF.n).toArray();
  P.krot = { ...c.krot };
  P.elAnt = { lh: ant('lh'), rh: ant('rh') };
  P.knAnt = { lf: ant('lf'), rf: ant('rf') };
  return P;
}

const JOINTS = ['sh', 'el', 'wr', 'hip', 'kn', 'an', 'toe'];
// largest distance between the joints (and head) of two poses, mm
export function jointDiff(A, B) {
  let mm = 0, at = '';
  const one = (a, b, name) => { const d = V(a).distanceTo(V(b)) * 1000; if (d > mm) { mm = d; at = name; } };
  for (const k of JOINTS) for (const n of Object.keys(A[k])) one(A[k][n], B[k][n], `${k}.${n}`);
  one(A.head, B.head, 'head');
  return { mm: +mm.toFixed(3), at };
}

// one frame of the game with the pose hook set to fn (null = an ordinary frame)
function frameWith(c, fn) {
  c.poseOverride = fn;
  try { do { c.update(DT, { x: 0, y: 0 }, R.BUDGET); } while (c.frameJob); } finally { c.poseOverride = null; }
}

// ---------- pictures: side | oblique (| back) with a FIXED camera target (the same for all columns) ----------
let rend = null;
// clear = plain light wall and a brighter picture: the figure is dark and its pose hard to see against the hall's own wall
const PLAIN = new THREE.MeshStandardMaterial({ color: 0x8f8b84, roughness: 1 });
function lights(scene) {
  if (scene.children.some((o) => o.isHemisphereLight)) return; // (same lights as tools/startPose.js)
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
  const d = new THREE.DirectionalLight(0xffffff, 1.8);
  d.position.set(2, 5, 6);
  scene.add(d);
  scene.background = new THREE.Color(0xe9edf2);
}
function drawViews(ctx, x, y, w, h, cam, c, H, views = ['side', 'oblique'], clear = false) {
  const own = [], lit = [];
  lights(H.group.parent); // (before the brighter picture: also the first one)
  if (clear) {
    H.group.traverse((o) => { if (o.isMesh && [].concat(o.material).some((m) => m.normalMap)) { own.push([o, o.material]); o.material = [].concat(o.material).length > 1 ? o.material.map((m) => (m.normalMap ? PLAIN : m)) : PLAIN; } });
    for (const l of H.group.parent.children) if (l.isLight) { lit.push([l, l.intensity]); l.intensity *= 2.2; }
  }
  try { drawPlain(ctx, x, y, w, h, cam, c, H, views, clear ? 0.45 : 0.22); } finally { for (const [o, m] of own) o.material = m; for (const [l, i] of lit) l.intensity = i; }
}
function drawPlain(ctx, x, y, w, h, cam, c, H, views, wallOpacity) {
  const scene = H.group.parent;
  lights(scene);
  rend = rend || new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  rend.setPixelRatio(1);
  rend.setSize(w, h, false);
  c.marker.visible = false;
  const { tgt, side, nh } = cam || { tgt: new THREE.Vector3(), side: new THREE.Vector3(1, 0, 0), nh: new THREE.Vector3(0, 0, 1) }, holds = new Set(H.holds.map((o) => o.mesh)), was = [];
  H.group.traverse((o) => { // side view: wall see-through, holds solid
    if (!o.isMesh || holds.has(o)) return;
    for (const m of [].concat(o.material)) if (!was.some((s) => s.m === m)) {
      was.push({ m, op: m.opacity, tr: m.transparent, dw: m.depthWrite });
      m.transparent = true; m.opacity = wallOpacity; m.depthWrite = false; m.needsUpdate = true;
    }
  });
  const half = 1.25, oc = new THREE.OrthographicCamera(-half * w / h, half * w / h, half, -half, 0.05, 20);
  oc.position.copy(tgt).addScaledVector(side, 6);
  oc.lookAt(tgt);
  views.forEach((v, i) => { if (v === 'side') { rend.render(scene, oc); ctx.drawImage(rend.domElement, x + i * w, y, w, h); }
    if (typeof v !== 'string') { // close-up: { at: point, from: direction towards the camera, up, half: half the height (m), far: distance of the camera (what is behind it is cut away) }, wall see-through as well
      const q = new THREE.OrthographicCamera(-v.half * w / h, v.half * w / h, v.half, -v.half, 0.001, 20); q.up.copy(v.up); q.position.copy(v.at).addScaledVector(v.from, v.far || 3); q.lookAt(v.at);
      rend.render(scene, q); ctx.drawImage(rend.domElement, x + i * w, y, w, h);
    } });
  for (const s of was) { s.m.opacity = s.op; s.m.transparent = s.tr; s.m.depthWrite = s.dw; s.m.needsUpdate = true; }
  const pc = new THREE.PerspectiveCamera(40, w / h, 0.05, 30);
  views.forEach((v, i) => {
    if (v === 'side' || typeof v !== 'string') return;
    pc.position.copy(tgt); // 'oblique' = right behind and a bit above, 'back' = straight behind the climber
    if (v === 'back') pc.position.addScaledVector(nh, 3.4).add(new THREE.Vector3(0, 0.2, 0));
    else pc.position.addScaledVector(nh, 2.6).addScaledVector(side, 1.9).add(new THREE.Vector3(0, 0.6, 0));
    pc.lookAt(tgt);
    rend.render(scene, pc);
    ctx.drawImage(rend.domElement, x + i * w, y, w, h);
  });
}
const cameraOf = (o, c) => ({ tgt: wp(c.B.hips).lerp(wp(c.B.head), 0.3), side: o._side, nh: o._nh });

// Numbers under a picture: from the pose ON THE MODEL, with one and the same measure (statics.js) for all columns
function numbers(c) {
  const body = BODIES[FILES[0]], P = poseOfRig(c, body), res = statics(body, P, contactsOfRig(c, body, P), {});
  const hipWall = +(shape.dist(wp(c.B.hips)) * 100).toFixed(1);
  if (!res.ok) return { hipWall, equilibrium: false, why: res.why };
  return { hipWall, equilibrium: true, handShare: Math.round(res.share.hands * 100), joint: res.maxAt,
    jointUtil: Math.round(res.maxUtil * 100), effort: +res.effort.toFixed(3),
    forces: Object.fromEntries(Object.entries(res.f).map(([n, f]) => [n, f.map((v) => +v.toFixed(1))])) };
}

export const ROLES = ['rest', 'R', 'G']; // see stanceCost.js
const placeholder = (cs, role, ctx) => ({ P: ctx.now, v: null, cost: null, forces: null, version: 'current-pose (placeholder)' });

async function compareOne(cs, { solver, w, h, isolated }) {
  return withCase(cs, 'hang', isolated, async () => {
    const top = 24, foot = 42, cv = document.createElement('canvas');
    cv.width = 2 * (1 + ROLES.length) * w; cv.height = top + h + foot;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    const cols = [], lines = [];
    await SP.measure(cs.problem, { view: (o, c, H) => { // (synchronous: the wall shape of the case is active only here)
      const now = capturePose(c), cam = cameraOf(o, c);
      const label = (i, text, y = 17, bold = true) => {
        ctx.fillStyle = '#111'; ctx.font = bold ? 'bold 15px sans-serif' : '14px sans-serif';
        ctx.fillText(text, 2 * i * w + 6, y);
      };
      const show = (i, title, extra) => {
        const m = numbers(c);
        drawViews(ctx, 2 * i * w, top, w, h, cam, c, H);
        label(i, title);
        label(i, `${m.equilibrium ? `hands ${m.handShare} %` : `NO EQUILIBRIUM (${m.why})`}   hip–wall ${m.hipWall} cm`, top + h + 17, false);
        if (m.equilibrium) label(i, `heaviest ${m.joint} ${m.jointUtil} %   effort ${m.effort}${extra}`, top + h + 35, false);
        return m;
      };
      cols.push({ role: 'now', ...show(0, `#${cs.n} ${cs.id} (${o.panel}°) — now`, '') });
      ROLES.forEach((role, i) => {
        const s = solver(cs, role, { c, H, now, body: BODIES[FILES[0]] });
        if (!s?.P) {
          label(i + 1, `new ${role}: none — ${s?.why || 'not found'}`);
          cols.push({ role, why: s?.why || 'not found' });
          return;
        }
        frameWith(c, (cc) => applyPose(cc, s.P));
        const m = show(i + 1, `new ${role}${s.version?.includes('placeholder') ? ' (placeholder: current pose)' : ''}`,
          s.cost != null ? `   cost ${+s.cost.toFixed(3)}` : '');
        cols.push({ role, ...m, cost: s.cost ?? null });
        lines.push(JSON.stringify({ situation: cs.n, id: cs.id, role, v: s.v ? Array.from(s.v) : null, cost: s.cost ?? null,
          forces: s.forces ?? m.forces ?? null, costVersion: s.version ?? null }));
      });
      frameWith(c, null); // back to the game's own pose
      ctx.strokeStyle = '#888';
      for (let i = 0; i < 3; i++) ctx.strokeRect(2 * i * w, 0, 2 * w, cv.height);
    } });
    return { cv, cols, lines };
  });
}

// ns = case number(s). Saves one sheet per case (1-sheet-<n>.png) and all new stances as JSON lines (1-stances.json).
export async function compare(ns, { solver = placeholder, port = 8176, w = 300, h = 400, isolated = true } = {}) {
  const out = [], lines = [];
  for (const n of [].concat(ns)) {
    const cs = CASES.find((q) => q.n === n);
    const r = await compareOne(cs, { solver, w, h, isolated });
    if (port) await SP.save(r.cv, `1-sheet-${n}.png`, port);
    out.push({ n, id: cs.id, cols: r.cols });
    lines.push(...r.lines);
  }
  if (port) await fetch(`http://127.0.0.1:${port}/save?name=1-stances.json`, { method: 'POST', body: lines.join('\n') + '\n' });
  return { cases: out, lines };
}

// The hook test per case. plain: one ordinary frame later (reference, only the idle animation moved on); same: one frame with the
// current pose put on through the hook; back: a clearly different pose first (25° turned, ±18 cm shifted), then the current one on
// top (= the result does not depend on what was on the model). Joint difference in mm, differing pixels in %.
export async function hookTest(ns, { w = 300, h = 400, isolated = true } = {}) {
  const out = [];
  for (const n of [].concat(ns)) {
    const cs = CASES.find((q) => q.n === n);
    out.push(await withCase(cs, 'hang', isolated, async () => {
      let res = null;
      await SP.measure(cs.problem, { view: (o, c, H) => {
        const now = capturePose(c), cam = cameraOf(o, c);
        const shot = () => {
          const cv = document.createElement('canvas');
          cv.width = 2 * w; cv.height = h;
          const ctx = cv.getContext('2d', { willReadFrequently: true });
          drawViews(ctx, 0, 0, w, h, cam, c, H);
          return ctx.getImageData(0, 0, 2 * w, h).data;
        };
        const img0 = shot();
        const diff = () => {
          const b = shot();
          let k = 0;
          for (let i = 0; i < b.length; i += 4) if (Math.abs(img0[i] - b[i]) + Math.abs(img0[i + 1] - b[i + 1]) + Math.abs(img0[i + 2] - b[i + 2]) > 24) k++;
          return { ...jointDiff(now, capturePose(c)), pixels: +(100 * k / (b.length / 4)).toFixed(3) };
        };
        frameWith(c, null);
        const plain = diff();
        frameWith(c, (cc) => applyPose(cc, now));
        const same = diff();
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.44), o0 = V(now.hip.lf);
        const move = (p) => V(p).sub(o0).applyQuaternion(q).add(o0).add(new THREE.Vector3(0.15, 0.1, 0.05)).toArray();
        const other = { ...now, head: move(now.head), pelvis: {}, chest: {} };
        for (const k of JOINTS) other[k] = Object.fromEntries(Object.entries(now[k]).map(([m, p]) => [m, move(p)]));
        for (const F of ['pelvis', 'chest']) for (const a of ['r', 'u', 'f']) other[F][a] = V(now[F][a]).applyQuaternion(q).toArray();
        let movedMm = 0;
        frameWith(c, (cc) => { applyPose(cc, other); movedMm = jointDiff(now, capturePose(cc)).mm; applyPose(cc, now); });
        const back = { ...diff(), movedFirstMm: movedMm };
        frameWith(c, null);
        res = { n, plain, same, back };
      } });
      return res;
    }));
  }
  return out;
}

// ====================================================================================================================
// Step 1, part 4: situations for the search in Node, and the sheets with its stances.
// ====================================================================================================================
const nextOf = (cs, H) => { const m = H.betaFor()[cs.k || 0]; return m && m[1] ? { n: m[0], hold: m[1] } : null; }; // the next move of the problem

// The next move of a limb that was let go before measuring (case 21: the free hand), or null
const freeNextOf = (cs, H) => { const m = H.betaFor().slice(cs.k || 0).find(([n, hold]) => hold && cs.release?.includes(n)); return m ? { n: m[0], hold: m[1] } : null; };
// The situation AFTER a move (role G): the limb on its new hold, the other limbs exactly where they were; next = the limb that just arrived
function afterMove(c, next) {
  if (!next) return null;
  const at = situationOf(c, next).next.at, shares = Object.keys(c.limbs).some((n) => n !== next.n && n[1] === next.n[1] && c.limbs[n].hold === next.hold);
  const S = situationOf(c, null, { floor: HALL_DEF.mat, holdOf: (n) => (n === next.n ? next.hold : c.limbs[n].hold), sharedOf: (n) => (n === next.n ? shares : c.sharedOf(n)) });
  return { ...S, next: { n: next.n, at } };
}
// The situation and the role of stanceCost.js for a role of the sheets: 'rest' | 'R' | 'G' = the next move; 'R free' | 'G free' = the move of a limb that is already free
const roleOf = (role) => role.split(' ')[0], moveOf = (cs, H, role) => (role.endsWith(' free') ? freeNextOf(cs, H) : nextOf(cs, H));
const situationFor = (c, move, role) => (roleOf(role) === 'G' ? afterMove(c, move) : situationOf(c, move, { floor: HALL_DEF.mat }));

// Plain data of every case: S = the situation now (stancePose.js; for rest and R), G = the one after the next move (for G); nextFree, GFree = the same for the move of a limb
// that is already free (R free: S with next = nextFree); wall blocks (hallShape.js)
export async function situations(ns, { port = 8178 } = {}) {
  const out = [];
  for (const n of [].concat(ns)) {
    const cs = CASES.find((q) => q.n === n);
    await withCase(cs, 'hang', true, () => SP.measure(cs.problem, { view: (o, c, H) => {
      out.push({ n, id: cs.id, panel: o.panel, S: situationOf(c, nextOf(cs, H), { floor: HALL_DEF.mat }), G: afterMove(c, nextOf(cs, H)), nextFree: situationOf(c, freeNextOf(cs, H)).next, GFree: afterMove(c, freeNextOf(cs, H)),
        blocks: shape.shape.blocks, mat: HALL_DEF.mat });
    } }));
  }
  if (port) await fetch(`http://127.0.0.1:${port}/save?name=1-situations.json`, { method: 'POST', body: JSON.stringify(out) });
  return out;
}

// Letting go or grabbing with only two contacts left, both on the same side of the body: not a stance one can hold still
const passing = (S, role) => { if (role === 'rest') return false; const n = Object.keys(S.limbs).filter((m) => S.limbs[m] && m !== S.next.n); return n.length === 2 && n[0][0] === n[1][0]; };

// flip: look from the other side (a corner wall stands in the way of the usual camera)
const camSide = (cs, o) => (cs.flip ? o._side.clone().negate() : o._side);

const LIMB_NAME = { lh: 'L hand', rh: 'R hand', lf: 'L foot', rf: 'R foot' };
// The words on the sheets; `words` of sheets() and overview() replaces some of them (e.g. for a reader of another language)
const WORDS = {
  passing: 'passing point, not a held pose', heavy: (names) => `too heavy: ${names.join(', ')} above 100 %`, none: 'no stance', now: 'now (the game today)', loose: 'no equilibrium with these holds',
  title: (cs) => `#${cs.n} ${cs.id}`, foot: null, variant: { measured: 'tendons', penalty: 'muscles' }, cost: (x) => `cost ${x.toFixed(2)}`,
  overview: 'Rest stance of every case. In each frame: left = tendons help (only what was measured), right = muscles carry everything',
};
// Text under a picture: what every contact carries (force on the body, % of the body weight), share of the hands, hip–wall, heaviest joint, cost
function forceText(F, share, W, maxJoint, hipWall, cost, load) {
  const pc = (n) => `${LIMB_NAME[n]} ${load.includes(n) ? Math.round(100 * Math.hypot(...F[n]) / W) : 0}`;
  return [`force, % of body weight: ${Object.keys(LIMB_NAME).filter((n) => F[n] || !load.includes(n)).map(pc).join(' · ')}`,
    `hands carry ${Math.round(share.hands * 100)} %   hip–wall ${(hipWall * 100).toFixed(0)} cm`,
    `heaviest joint ${maxJoint.name} ${Math.round(maxJoint.util * 100)} %${cost == null ? '' : `   cost ${cost.toFixed(3)}`}`];
}
// The game's own stance through the same solver (contact points and hold directions of the situation; muscles only, no angle curves)
function forcesNow(c, P, S) {
  const body = BODIES[FILES[0]], Q = { ...P, grip: { ...P.grip } };
  const C = contactsOfRig(c, body, P).map((k) => { if (k.limb[1] === 'h') Q.grip[k.limb] = S.limbs[k.limb].p; return { ...k, p: S.limbs[k.limb].p, n: k.limb[1] === 'h' ? holdNormal(S.limbs[k.limb]) : k.n }; });
  return solveForces(body, Q, C);
}

// rows: [{ title, passive, cells: [{ title, role, options, v } | { title, why }] }] (built by `searchBench.js pick`): row 0 starts with "now".
// across: one ROW per kind of stance and the variants next to each other (rows of the list become columns; without "now"). words: see WORDS; words.foot(e, hip–wall in m) → the
// lines under a picture. views: 'side' | 'oblique' | 'back'. Every stance is computed again here: `check` = largest difference with the cost found in Node.
export async function sheets(list, { port = 8178, w = 300, h = 400, views = ['side', 'oblique'], prefix = '1-situation-', across = false, words = {} } = {}) {
  const out = [], W = { ...WORDS, ...words };
  for (const { n, rows, title } of list) {
    const cs = CASES.find((q) => q.n === n);
    out.push(await withCase(cs, 'hang', true, async () => {
      const most = Math.max(...rows.map((r) => r.cells.length)), cols = across ? rows.length : 1 + most, cw = views.length * w, bar = 30, top = 24, foot = 62, rh = bar + top + h + foot;
      const cv = document.createElement('canvas'); cv.width = cols * cw; cv.height = bar + (across ? most * (rh - bar) + bar : rows.length * rh);
      const ctx = cv.getContext('2d'), res = { n, cells: [], check: 0 };
      const text = (x, y, s, font = '14px sans-serif', col = '#111') => { ctx.fillStyle = col; ctx.font = font; ctx.fillText(s, x, y); };
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      text(8, 21, title || W.title(cs), 'bold 19px sans-serif');
      await SP.measure(cs.problem, { view: (o, c, H) => {
        const now = capturePose(c), S0 = situationOf(c, nextOf(cs, H), { floor: HALL_DEF.mat });
        const mean = (kind) => { const a = Object.keys(S0.limbs).filter((m) => m[1] === kind).map((m) => V(S0.limbs[m].p)); return a.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / a.length); };
        const hangs = !Object.keys(S0.limbs).some((m) => m[1] === 'f'); // (feet off: they hang about 1.4 m under the hands)
        const tgt = mean('h').lerp(hangs ? mean('h').add(new THREE.Vector3(0, -1.4, 0)) : mean('f'), 0.45).addScaledVector(o._nh, 0.3);
        const cam = { tgt, side: camSide(cs, o), nh: o._nh, half: 1.25 }; // around the holds: the same for all columns and variants
        const place = (i, j) => (across ? [j * cw, 2 * bar + (i - 1) * (rh - bar)] : [i * cw, bar + j * rh + bar]);
        const cell = (i, j, name, lines) => {
          const [x, y] = place(i, j);
          text(x + 8, y + 17, name, 'bold 15px sans-serif');
          if (lines.why) text(x + 8, y + top + 40, lines.why, '16px sans-serif');
          else { drawViews(ctx, x, y + top, w, h, cam, c, H, views, true); lines.forEach((s, k) => text(x + 8, y + top + h + 17 + 18 * k, s)); }
          ctx.strokeStyle = '#888'; ctx.strokeRect(x, y, cw, rh - bar);
        };
        const f0 = forcesNow(c, now, S0), hip0 = shape.dist(wp(c.B.hips));
        rows.forEach((row, j) => {
          const [bx, by] = across ? [j * cw, bar] : [0, bar + j * rh]; ctx.fillStyle = '#dde5ee'; ctx.fillRect(bx, by, across ? cw : cv.width, bar);
          text(bx + 8, by + 21, row.title, 'bold 17px sans-serif');
          frameWith(c, null);
          if (!across) cell(0, j, W.now, f0.ok ? forceText(f0.F, f0.share, f0.W, f0.maxJoint, hip0, null, Object.keys(f0.F))
            : [W.loose]);
          row.cells.forEach((q, i) => {
            if (!q.v) { cell(i + 1, j, q.title, { why: q.why }); return; }
            const move = moveOf(cs, H, q.role), S = situationFor(c, move, q.role), pr = makeProblem(S, roleOf(q.role), { passive: row.passive, ...q.options }), e = pr.eval(q.v);
            const l = roleOf(q.role) === 'G' ? c.limbs[move.n] : null, old = l && l.hold; if (l) l.hold = move.hold; // (the fingers close on the new hold)
            try {
            res.check = Math.max(res.check, e.ok ? Math.abs(e.cost / q.cost - 1) : Infinity);
            frameWith(c, (cc) => applyPose(cc, stancePose(pr.situation, q.v)));
            const F = e.forces, mm = jointDiff(e.P, capturePose(c)), deep = {}; // deep: the MODEL (its sausages) in the wall / in a hold, cm
            for (const [part, a, b, rad, limb] of bodySegments(c.B)) {
              const p = penetration(a, b, rad, H.holds, limb && c.limbs[limb]?.hold ? [c.limbs[limb].hold] : null);
              for (const k of ["wall", "hold"]) if (100 * p[k] > (deep[k] || 0)) { deep[k] = +(100 * p[k]).toFixed(1); deep[k + "Part"] = part; }
            }
            cell(i + 1, j, q.title, W.foot ? W.foot(e, shape.dist(V(e.P.X))) : forceText(F.F, F.share, F.W, F.maxJoint, shape.dist(V(e.P.X)), e.cost, Object.keys(F.F)));
            [passing(S, q.role) && W.passing, e.can === false && W.heavy(e.tooWeak)].filter(Boolean).forEach((label, k) => { // (over the picture)
              const [x0, y0] = place(i + 1, j), x = x0 + 8, y = y0 + top + 22 + 24 * k;
              ctx.font = 'bold 16px sans-serif';
              ctx.fillStyle = '#fff'; ctx.fillRect(x - 4, y - 17, ctx.measureText(label).width + 8, 23);
              text(x, y, label, 'bold 16px sans-serif', '#b00020');
            });
            res.cells.push({ row: row.passive, title: q.title, cost: e.cost, can: e.can, modelMm: mm.mm, at: mm.at, deep });
            } finally { if (l) l.hold = old; }
          });
        });
        frameWith(c, null);
      } });
      if (port) await SP.save(cv, `${prefix}${n}.png`, port);
      return res;
    }));
  }
  return out;
}

// Close-ups of the feet. list: [{ n, rows: [{ title, passive, role, old, v }] }]: old = the 17 numbers of an earlier stance, drawn as it was then (the ball of the foot on the
// contact point, the sole turned with the shin), v = the stance now. Every foot from just above the shoe (the wall at the top of the picture) and from the side along the wall.
export async function feet(list, { port = 8178, w = 250, h = 250, prefix = '1-feet-' } = {}) {
  const out = [];
  for (const { n, rows } of list) {
    const cs = CASES.find((q) => q.n === n), cols = ['before: left foot', 'before: right foot', 'now: left foot', 'now: right foot'], rh = h + 48;
    const cv = document.createElement('canvas'); cv.width = cols.length * 2 * w; cv.height = 30 + rows.length * (rh + 26); const ctx = cv.getContext('2d');
    const text = (x, y, s, font = '14px sans-serif') => { ctx.fillStyle = '#111'; ctx.font = font; ctx.fillText(s, x, y); };
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); text(8, 21, `#${n} ${cs.id}: the feet, each from above (wall at the top) and from the side`, 'bold 18px sans-serif');
    await withCase(cs, 'hang', true, () => SP.measure(cs.problem, { view: (o, c, H) => rows.forEach((row, j) => {
      const y = 30 + j * (rh + 26); ctx.fillStyle = '#dde5ee'; ctx.fillRect(0, y, cv.width, 26); text(8, y + 18, row.title, 'bold 15px sans-serif');
      const pr = makeProblem(situationFor(c, moveOf(cs, H, row.role), row.role), roleOf(row.role), { passive: row.passive }), S = pr.situation;
      [row.old, row.v].forEach((v, now) => {
        if (!v) return;
        const P = stancePose(now ? S : { ...S, limbs: Object.fromEntries(Object.entries(S.limbs).map(([k, l]) => [k, { ...l, room: undefined }])) }, v);
        const deep = Object.fromEntries(['lf', 'rf'].filter((k) => S.limbs[k]).map((k) => [k, Math.max(...shoePoints(P, k, S.body.key).map((p) => -shape.dist(V(p))))]));
        if (!now) P.footAx = null;
        frameWith(c, (cc) => applyPose(cc, P));
        ['lf', 'rf'].forEach((k, i) => {
          const l = S.limbs[k], x = (2 * now + i) * 2 * w; if (!l) return;
          const at = V(l.p).addScaledVector(V(l.out), 0.06), up = V(l.up), half = 0.2;
          drawViews(ctx, x, y + 26 + 22, w, h, null, c, H, [{ at, from: up, up: V(l.out).negate(), half, far: 0.12 }, { at, from: V(l.side).multiplyScalar(k === 'lf' ? -1 : 1), up, half }], true);
          text(x + 6, y + 26 + 16, `${cols[2 * now + i]}: turned ${Math.round(v[k === 'lf' ? 13 : 14] * 180 / Math.PI)}°, ${deep[k] > 5e-4 ? `shoe ${(100 * deep[k]).toFixed(1)} cm in the wall` : 'shoe clear of the wall'}`);
          ctx.strokeStyle = '#888'; ctx.strokeRect(x, y + 26, 2 * w, rh);
        });
      });
      frameWith(c, null);
    }) }));
    if (port) await SP.save(cv, `${prefix}${n}.png`, port); out.push(n);
  }
  return out;
}

// One sheet with the rest stances of all cases next to each other (oblique view), per case the two variants side by side.
// list = the argument of sheets(); variant = 'measured' | 'penalty': only that one, from the side and obliquely
export async function overview(list, { port = 8178, w = 210, h = 290, perRow = 4, name = '1-overview-rest.png', variant = null, words = {} } = {}) {
  const W = { ...WORDS, ...words };
  const top = 42, cw = 2 * w, rh = top + h;
  const cv = document.createElement('canvas'); cv.width = perRow * cw; cv.height = 30 + Math.ceil(list.length / perRow) * rh;
  const ctx = cv.getContext('2d');
  const text = (x, y, s, font = '13px sans-serif', col = '#111') => { ctx.fillStyle = col; ctx.font = font; ctx.fillText(s, x, y); };
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  text(8, 21, W.overview, 'bold 17px sans-serif');
  let k = 0;
  for (const { n, rows } of list) {
    const cs = CASES.find((q) => q.n === n), x = (k % perRow) * cw, y = 30 + Math.floor(k / perRow) * rh; k++;
    await withCase(cs, 'hang', true, () => SP.measure(cs.problem, { view: (o, c, H) => {
      const S0 = situationOf(c, nextOf(cs, H), { floor: HALL_DEF.mat });
      const mean = (kind) => { const a = Object.keys(S0.limbs).filter((m) => m[1] === kind).map((m) => V(S0.limbs[m].p)); return a.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / a.length); };
      const hangs = !Object.keys(S0.limbs).some((m) => m[1] === 'f');
      const cam = { tgt: mean('h').lerp(hangs ? mean('h').add(new THREE.Vector3(0, -1.4, 0)) : mean('f'), 0.45).addScaledVector(o._nh, 0.3), side: camSide(cs, o), nh: o._nh };
      text(x + 8, y + 17, `${W.title(cs)} (${o.panel}°)`, 'bold 14px sans-serif');
      rows.filter((row) => !variant || row.passive === variant).forEach((row, j) => {
        const q = row.cells.find((a) => a.role === 'rest' && a.v);
        if (!q) { text(x + j * w + 8, y + top + 20, W.none); return; }
        const pr = makeProblem(S0, 'rest', { passive: row.passive, ...q.options });
        frameWith(c, (cc) => applyPose(cc, stancePose(pr.situation, q.v)));
        drawViews(ctx, x + j * w, y + top, w, h, cam, c, H, variant ? ['side', 'oblique'] : ['oblique'], true);
        text(x + j * w + 8, y + 36, `${W.variant[row.passive]}  ${W.cost(q.cost)}`);
      });
      frameWith(c, null);
      ctx.strokeStyle = '#444'; ctx.lineWidth = 2; ctx.strokeRect(x, y, cw, rh); ctx.lineWidth = 1;
    } }));
  }
  if (port) await SP.save(cv, name, port);
  return { cases: k };
}
