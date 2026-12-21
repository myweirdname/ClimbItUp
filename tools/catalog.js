// Step 0b: CATALOGUE of ~24 stance situations (Erika) = the "before" record for the redesign of the stance choice
// (.claude/aanpak-klaar.md §4). Nothing is fixed here: this only records how the CURRENT stance finder (src/stance.js) stands.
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
import { HALL_DEF } from '../src/hall/layout.js';
import { getHall, climberFor, FILES } from './hallRow.js';
import * as SP from './startPose.js';
import * as R from './regress.js';
import { wp } from '../src/rig.js';
import { W as STANCE_W } from '../src/stance.js';
import { unionShape } from '../src/hall/hallShape.js';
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
  { n: 13, id: 'corner-1 start', problem: 'corner-1', k: 0, section: 'S7', expect: 'info only (stemming does not exist yet)' },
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

// measure one case: wrapper around reset() plays k moves + releases, then startPose.measureAll does its normal rest + measurement
async function measureCase(cs, pic, w = 300, h = 400, mode = 'hang', isolated = true) {
  const c = await climberFor(FILES[0]), H = getHall();
  if (!H.problems.some((p) => p.id === cs.problem)) throw new Error(`problem ${cs.problem} not in the hall: reload the page and import catalog.js first`);
  const T0 = performance.now();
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
  let res;
  const W0 = { ...STANCE_W }, undo = isolated ? isolate(H, cs) : () => {};
  Object.assign(STANCE_W, MODES[mode]);
  try {
    res = await SP.measureAll({ ids: [cs.problem], pictures: pic, cols: 1, w, h });
  } finally { c.update = origUpdate; Object.assign(STANCE_W, W0); undo(); }
  const o = res[0];
  const s = c.stance || {};
  o.stanceCost = s.cost ?? null; o.stanceParts = s.parts ?? null; o.stanceMs = s.ms ?? null; o.evals = s.evals ?? null;
  o.totalMs = Math.round(performance.now() - T0);
  o.contacts = ['lh', 'rh', 'lf', 'rf'].map((n) => (c.limbs[n].hold ? n : null)).filter(Boolean).join(' ');
  return { o, canvas: res.canvas };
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
