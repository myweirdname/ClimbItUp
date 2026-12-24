// Fixed regression test (step 0 of the code audit; HARD / TREND since step 0a of the
// redesign). One call in the console of the game (http://localhost:8123/?wall=natural):
//
//   const R = await import('/tools/regress.js');
//   R.run().then((r) => window._r = r)      // ±7 min: do not wait; progress in R.progress, then R.table(_r)
//   R.saveBaseline(_r)                       // this measurement becomes the baseline (localStorage + .claude/regress-baseline.json)
//   R.quick().then((r) => window._q = r)     // quick (±15 s): golden poses + trace Erika seed 7 (30 moves)
//   R.run({ identical: true })               // pure cleanup: the traces must also stay bit-identical (otherwise they are info)
//
// HARD rows (RED = stop; only what must never happen): golden poses 70/70 per character; repeatable (same seed twice = identical,
// reset = fresh, tilt test, hall anchor); crash / exception / a move that takes far too long (MOVE_LIMIT_MS); Erika on the natural wall
// seeds 1/7/9 and the stick figure reach the top; Erika (natural 1/7/9, arrows, hall row) never with a body part > TOUCH into the
// wall or a hold and never a joint beyond "extreme" (anatomy.js, pose audit level 2).
// TREND rows (an arrow, never red): one score per category before (baseline) → now, weighted with the mass fraction of the segment
// (de Leva 1996, tools/regressTrend.js): joints beyond the norm (°·s), collisions (cm·s), real jumps (°), safety nets (frames,
// extra attempts, jams), contact (cm), compute time (ms p50/p90); other characters and the hall = info lines. R.table(_r) shows
// the hard RED rows + the trend rows; R.table(_r, { all: true }) also the details (INFO).
// Hooks for later (no dependency now): run({ extra: [async () => ({ hard: [...], trend: [...] })] }) – the stance catalogue (0b)
// and "rest stance without equilibrium" (0c) plug in there once they exist.
//
// Old description of the parts (the measurements are still the same; what is hard or trend is decided in compare()):
// Parts:
//   (a) golden poses (anatomyTest.runAll, 5 adults): all ok, otherwise STOP.
//   (b) trace: checksum (FNV-1a) over Math.round(1e5 · world position) of all bones of the character (stick figure:
//       its points), after every frame,
//       same playback as poseAudit (1 s rest, per move startMove + frames until the move is done + rest max(wait, 0.8 s)).
//       h30 = first 30 moves, hAll = the whole beta (or the way up to where the character gets stuck). Must stay bit-identical
//       for pure cleanup. Computing with Math.sin etc. can differ per browser → baseline per machine/browser.
//   (c) key pose audit numbers (poseAudit.audit) for Erika, Megan, Ninja on seeds 1/7/9 (AUDIT_SEEDS, option auditSeeds) with limits (THRESHOLDS below).
//   (d) new checks, measuring only: collision between own limbs (segment distance, Ericson 5.1.9) and collisions with wall/
//       hold as depth × duration (cm·s) + deepest knee behind the wall plane. Since audit 2 step 1 one limit: body in a hold
//       (hold cm·s) at most baseline + THRESHOLDS.holdKey (it may not get worse; the cause – thigh against a hand hold at rest – still to be solved).
//   (e) playback test: Erika, X Bot, stick figure reach the top on seeds 1/7/9; no refused move; hand/foot on the hold
//       at the end of every rest and 0.4 s after setting down (limbError).
//   (f) times, for info: first frame of a move (p50/max), making the wall (wall.info.ms).
//   (g) reset = fresh (audit 2, T1): every adult character that already played the whole run is compared after reset(start seed 7)
//       with a freshly loaded object: EXACTLY the same bone poses and position of the character (ulp = 0) and the same
//       trace (30 moves).
//   (i) tilt test (hall step a1, tools/tiltTest.js): Erika, Megan, Ninja seed 7 (first TILT_MOVES moves) normal and with the
//       whole world tilted (2 tilts) – bones rotated back ≤ 1e-6 m, same choices. The full beta: tiltTest.run().
//   (h) arrows during a move (audit 2, T2): one fixed move (ARROW) in which the arrows during the move shift the hip target
//       > 10 cm (the stance is then replanned); penetration 0, impossible, jumps, trace.
//   (j) test hall (hall step a2, tools/hallRow.js): all 18 problems (Erika) with the real shape of the hall – INFO, the "before"
//       measurement for the steps b–g; ANCHOR: the vertical problems (S2) with the plane z = 0 and with the blocks of the
//       hall give the same trace. R.run({ hall: false }) skips it.
//
// Traces are compared as info (hard only with { identical: true }); a baseline from another browser only gives a warning (INFO).
// Explained and accepted exceptions to a HARD row can be put in KNOWN (with the user's approval): as long as the value does not get
// worse, the row shows "KNOWN" instead of RED (the run then counts as green).
//
// The characters are loaded independently of the game (rulesGap.rig), each with its own wall per seed: reloading with ?char= is
// not needed. The character of the game itself (game.climber) is not used; during (c) game.climber /
// game.wall / game.charFile are replaced for a moment (poseAudit reads them) and restored afterwards.
import * as THREE from 'three';
import { createWall } from '../src/wall.js';
import { StickClimber } from '../src/stickClimber.js';
import { RigClimber } from '../src/rigClimber.js';
import { wp, bodySegments, penetration, SEG_R } from '../src/rig.js';
import { VERSION } from '../src/version.js';
import { segSeg, segSegST } from '../src/util.js';
import { TOUCH, wall as shape } from '../src/wallShape.js';
import * as RG from './rulesGap.js';
import * as AT from './anatomyTest.js';
import * as PA from './poseAudit.js';
import * as TT from './tiltTest.js';
import * as HR from './hallRow.js';
import * as TR from './regressTrend.js';
export const TILT_MOVES = 30;

export const SEEDS = [1, 7, 9];
export const ADULTS = ['ErikaArcher.glb', 'Megan.glb', 'Ninja.glb', 'Sophie.glb', 'XBot.glb'];
export const AUDIT_CHARS = ['ErikaArcher.glb', 'Megan.glb', 'Ninja.glb'];
export const AUDIT_SEEDS = [1, 7, 9]; // pose audit (c): R.run({ auditSeeds: [1, …, 10] })
export const MUST_TOP = ['ErikaArcher.glb', 'stick']; // hard; the other characters: info until step 3 of the redesign
export const MAIN = 'ErikaArcher.glb';                // the character of the hard body rows and of the main trend ("Erika first")
const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const DT = 1 / 30, SETTLE = 0.8, FIRST_REST = 1, N30 = 30;
// Compute time per call as in the game (main.js FRAME_BUDGET, audit step 6): a new stance is spread over a few calls;
// the test finishes every frame (same frames, same trace) and measures the longest call. Infinity = everything in one go.
export let BUDGET = 10;
export const setBudget = (b) => { BUDGET = b; };
const KEY = 'regress-baseline';
const scene = new THREE.Scene();
const short = (f) => (f === 'stick' ? 'stick' : f.replace('.glb', '').replace('Archer', ''));
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
// Let the page breathe between parts WITHOUT a timer: in a hidden tab setTimeout is throttled to ≥ 1 s and, after a few minutes,
// to once a minute (Chrome "intensive throttling" of chained timers) – that is why R.run stood still with a hidden window (12-17:
// 1.5 h). A MessageChannel message is not throttled; the test itself runs synchronously, so the result does not change.
export const pause = () => new Promise((res) => { const ch = new MessageChannel(); ch.port1.onmessage = () => res(); ch.port2.postMessage(0); });
export let progress = '';
const say = (s) => { progress = s; console.log('[regress]', s); };

// Hard limits (absolute, not relative to the baseline: what must never happen).
export const THRESHOLDS = {
  penetrations: 0,   // frames with a body part > TOUCH (1 cm indentation) into the wall or a hold (decision 8 "nothing through the wall")
  impossible: 0,     // frames with a joint beyond extreme + TOL (anatomy.js violations level 2: no human can do this)
  // longest move in clock time (ms: move + rest after it, incl. the measurements of the audit) [assumption: on the development PC the
  // longest move took 4.2 s (X Bot s1 move 2, page hidden; step 0a, 2026-12-18); 30 s = a loop that hardly ends, not a slow computer]
  moveMs: 30000,
  frameCalls: 100000, // update() calls for one frame (frameJob not finished) → stop with an error instead of hanging forever
  timeWarn: 1.5,     // compute time p90 > 1.5 × baseline: warning in the trend line (desktop ≤ now × 1.5 per stance [assumption])
};

// Known exceptions to a HARD row (explained and accepted by the user). `rowName` = exactly the text of the row, `acceptedValue` =
// the accepted value: as long as the row is not worse (now ≤ acceptedValue) it shows KNOWN instead of RED; worse → RED again.
// The old KNOWN list (Ninja jump/flip, Erika severity beyond extreme) was about rows that are now trend / info (step 0a).
// `deep`: how DEEP it may be per seed or problem (cm beyond TOUCH, or degrees beyond extreme): the same number of frames with a body part deeper in the wall is worse too. The values are those of
// the 0a baseline (degrees: first measured 2026-12-24 on the same poses). Not in the list = nothing accepted there. DEEP_PLAY = rounding of the saved numbers.
// Step 0 afwerking (user decision A1, 2026-12-18): the six red hard rows of the 0a baseline are known faults that steps 1-2 must
// solve; the accepted value is the frame count (rest + move, summed over the seeds) in the saved baseline. Worse -> RED again.
const A1 = { date: '2026-12-18', reasonText: 'known fault, solved in steps 1-2 (decision A1)' };
const DEEP_PLAY = 0.011;
export const BEKEND = [
  { rowName: 'Erika natural s7/s1/s9: body > TOUCH into a hold', acceptedValue: 546, deep: { s7: 3.31, s1: 2.81, s9: 4.73 }, ...A1, reasonText: 'thigh/forearm against a hold (open point "thigh against hold")' },
  { rowName: 'Erika natural s7/s1/s9: joint beyond extreme', acceptedValue: 26, deep: { s7: 12.7, s1: 7.4, s9: 18.5 }, ...A1 },
  { rowName: 'Erika s7 arrows during move 9: joint beyond extreme', acceptedValue: 1, deep: { arrows: 7.8 }, ...A1 },
  { rowName: 'hall (18 problems, Erika): body > TOUCH into the wall', acceptedValue: 458, ...A1,
    deep: { 'roof-1': 43.8, 'roof-2': 13.44, 'corner-1': 9.1, 'vol-1': 10.48, 'vol-2': 5.51, 'arete-1': 3.29, 'arete-2': 2.76 }, reasonText: 'hall = b0 "before" measurement (was info)' },
  { rowName: 'hall (18 problems, Erika): body > TOUCH into a hold', acceptedValue: 630, ...A1,
    deep: { 'slab-1': 0.83, 'slab-2': 5.97, 'vert-1': 0.67, 'over20-1': 3.09, 'over20-2': 3.2, 'over40-1': 0.72, 'over40-2': 0.22, 'roof-1': 7.64, 'roof-2': 12.12, 'kink-1': 0.21, 'kink-2': 2.65,
      'corner-1': 0.63, 'corner-2': 3.81, 'vol-2': 1.44, 'arete-1': 2.43, 'arete-2': 0.58 }, reasonText: 'hall = b0 "before" measurement (was info)' },
  { rowName: 'hall (18 problems, Erika): joint beyond extreme', acceptedValue: 1207, ...A1,
    deep: { 'slab-2': 49.2, 'roof-1': 59.7, 'roof-2': 94.3, 'kink-1': 8.4, 'kink-2': 5.7, 'vol-1': 91.2, 'arete-1': 28.5, 'arete-2': 101.2 }, reasonText: 'hall = b0 "before" measurement (was info)' },
];
const known = (rowName) => BEKEND.find((b) => b.rowName === rowName);

// ---------- Small math helpers ----------
function fnv() {
  let h = 0x811c9dc5;
  return {
    mix(v) { h = Math.imul(h ^ (Math.round(v * 1e5) | 0), 16777619) >>> 0; },
    get hex() { return h.toString(16).padStart(8, '0'); },
  };
}
const quant = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
// Shortest distance between segments: same function as the body (src/util.js, Ericson 5.1.9)
export { segSeg };

// ---------- (d) new checks per frame ----------
// Radius of the sausages: the same as bodySegments (B.R = thicknesses of the character, otherwise SEG_R in rig.js).
const PEN = 0.02, AX = 0.03, AX6 = 0.06; // penetration > 2 cm; axis distance < 3 cm (and < 6 cm for comparison with the audit)
function newSelf() {
  const cat = () => ({ n: 0, legsPen: 0, legsAx3: 0, legsAx6: 0, armThighPen: 0, armThighAx3: 0, armArmPen: 0, armArmAx3: 0 });
  return { rest: cat(), move: cat(), together: cat(), overall: cat(), legsMin: { d: 9, move: null }, armThighMin: { d: 9, move: null }, armArmMin: { d: 9, move: null },
    wallCms: 0, holdCms: 0, kneeMin: { z: 9, move: null }, kneeBehindWall: 0, episodes: [], ep: null,
    penetrations: { rest: 0, move: 0 }, penetrationDeep: { cm: 0, move: null, bodyPart: '' }, safetyNet: { rest: 0, move: 0 }, safetyNetLimit: { rest: 0, move: 0 },
    otherNets: { push: { rest: 0, move: 0 }, clavicleKey: { rest: 0, move: 0 }, steepened: { rest: 0, move: 0 } } };
}
function selfFrame(S, c, holds, phase, move) {
  const B = c.B, SR = B.R || SEG_R;
  const R_LEG = [SR.thigh, SR.shin, SR.foot], R_FARM = SR.forearm, R_THIGH = SR.thigh;
  // thickness of sausage r (number or cone [r0, r1], thickness.js) at position s (0..1) of the segment
  const rAt = (r, s) => (typeof r === 'number' ? r : r[0] + (r[1] - r[0]) * s);
  // penetration of two sausages: same numbers as before for plain sausages (distance with segSeg), cones at the closest points
  const pen2 = (ra, rb, p1, q1, p2, q2) => {
    if (typeof ra === 'number' && typeof rb === 'number') { const d = segSeg(p1, q1, p2, q2); return [ra + rb - d, d]; }
    const [d, s, t] = segSegST(p1, q1, p2, q2);
    return [rAt(ra, s) + rAt(rb, t) - d, d];
  };
  const L = B.lf.map(wp), Rr = B.rf.map(wp); // hip, knee, ankle, toe
  const legSeg = (P) => [[P[0], P[1]], [P[1], P[2]], [P[2], P[3]]];
  const ls = legSeg(L), rs = legSeg(Rr);
  let legPen = -9, legAx = 9;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const [pen, d] = pen2(R_LEG[i], R_LEG[j], ls[i][0], ls[i][1], rs[j][0], rs[j][1]);
    legPen = Math.max(legPen, pen);
    legAx = Math.min(legAx, d);
  }
  const fa = ['lh', 'rh'].map((n) => { const p = B[n].map(wp); return [p[1], p[2]]; }); // elbow → wrist
  const th = [[L[0], L[1]], [Rr[0], Rr[1]]];
  let adPen = -9, adAx = 9;
  for (const a of fa) for (const t of th) {
    const [pen, d] = pen2(R_FARM, R_THIGH, a[0], a[1], t[0], t[1]);
    adPen = Math.max(adPen, pen);
    adAx = Math.min(adAx, d);
  }
  const [aaPen, aaAx] = pen2(R_FARM, R_FARM, fa[0][0], fa[0][1], fa[1][0], fa[1][1]);
  const matched = !!c.limbs.lf.hold && c.limbs.lf.hold === c.limbs.rf.hold;
  for (const k of ['overall', matched ? 'together' : phase]) {
    const T = S[k];
    T.n++;
    if (legPen > PEN) T.legsPen++;
    if (legAx < AX) T.legsAx3++;
    if (legAx < AX6) T.legsAx6++;
    if (adPen > PEN) T.armThighPen++;
    if (adAx < AX) T.armThighAx3++;
    if (aaPen > PEN) T.armArmPen++;
    if (aaAx < AX) T.armArmAx3++;
  }
  if (legAx < S.legsMin.d) S.legsMin = { d: legAx, move };
  if (adAx < S.armThighMin.d) S.armThighMin = { d: adAx, move };
  if (aaAx < S.armArmMin.d) S.armArmMin = { d: aaAx, move };
  // wall/hold: deepest body part (same sausages and exceptions as poseAudit.measure), depth beyond 1 cm × duration
  let wall = 0, hold = 0, part = '';
  for (const [name, a, b, r, limb] of bodySegments(B)) {
    const l = limb && c.limbs[limb];
    const skip = l ? [l.hold, l.move && l.move.hold, l.move && l.move.fromHold].filter(Boolean) : null;
    const p = penetration(a, b, r, holds, skip);
    if (p.wall > wall) { wall = p.wall; if (p.wall >= hold) part = name; }
    if (p.hold > hold) { hold = p.hold; if (p.hold >= wall) part = name; }
  }
  S.wallCms += Math.max(0, wall - TOUCH) * 100 * DT;
  // nothing through the wall (0 tolerance): frames with a part > TOUCH into the wall, separately rest / move (incl. feet together)
  {
    const ph = phase === 'move' ? 'move' : 'rest';
    if (wall > TOUCH) {
      S.penetrations[ph]++;
      if (wall - TOUCH > S.penetrationDeep.cm / 100) S.penetrationDeep = { cm: r2(100 * (wall - TOUCH)), move, bodyPart: part };
    }
    if (c.safetyNow) S.safetyNet[ph]++;
    if (c.safetyFallback) S.safetyNetLimit[ph]++;
    // other safety nets (step a1, measuring only): body pushed off the wall, clavicle shifted > 1 cm, foot set steeper
    if (c.pushNow > 0) S.otherNets.push[ph]++;
    if (c.clavNow > 0.01) S.otherNets.clavicleKey[ph]++;
    if (c.steepNow > 0) S.otherNets.steepened[ph]++;
  }
  S.holdCms += Math.max(0, hold - 0.01) * 100 * DT;
  for (const K of [L[1], Rr[1]]) {
    const kz = shape.dist(K); // (distance knee–wall, via the wall shape)
    if (kz < S.kneeMin.z) S.kneeMin = { z: kz, move };
    if (kz < 0) S.kneeBehindWall++;
  }
  // collision episode = consecutive frames with wall or hold depth > 2 cm
  const depth = Math.max(wall, hold);
  if (depth > 0.02) {
    if (!S.ep) S.ep = { move, frameCount: 0, maxCm: 0, cms: 0, bodyPart: part };
    S.ep.frameCount++; S.ep.cms += depth * 100 * DT;
    if (depth * 100 > S.ep.maxCm) { S.ep.maxCm = depth * 100; S.ep.bodyPart = part; }
  } else if (S.ep) { S.episodes.push(S.ep); S.ep = null; }
}
function selfSummary(S) {
  if (S.ep) { S.episodes.push(S.ep); S.ep = null; }
  const pc = (T, k) => (T.n ? r2(100 * T[k] / T.n) : 0);
  const cat = (T) => ({ frameCount: T.n, legsPen: pc(T, 'legsPen'), legsAx3: pc(T, 'legsAx3'), legsAx6: pc(T, 'legsAx6'),
    armThighPen: pc(T, 'armThighPen'), armThighAx3: pc(T, 'armThighAx3'), armArmPen: pc(T, 'armArmPen'), armArmAx3: pc(T, 'armArmAx3') });
  const ep = S.episodes.sort((a, b) => b.cms - a.cms);
  return {
    overall: cat(S.overall), rest: cat(S.rest), move: cat(S.move), together: cat(S.together),
    legsMinCm: { cm: r2(100 * S.legsMin.d), move: S.legsMin.move }, armThighMinCm: { cm: r2(100 * S.armThighMin.d), move: S.armThighMin.move },
    armArmMinCm: { cm: r2(100 * S.armArmMin.d), move: S.armArmMin.move },
    wallCms: r2(S.wallCms), holdCms: r2(S.holdCms), kneeMinCm: { cm: r2(100 * S.kneeMin.z), move: S.kneeMin.move },
    kneeBehindWallFrames: S.kneeBehindWall, collisions: ep.length,
    penetrations: S.penetrations, penetrationDeep: S.penetrationDeep, safetyNet: S.safetyNet, safetyNetLimit: S.safetyNetLimit, otherSafetyNets: S.otherNets,
    worstVal: ep.slice(0, 5).map((e) => ({ move: e.move, bodyPart: e.bodyPart, maxCm: r2(e.maxCm), frameCount: e.frameCount, cms: r2(e.cms) })),
  };
}

// ---------- Walls ----------
async function walls(seeds) {
  const out = {};
  for (const seed of seeds) {
    say(`wall seed ${seed}`);
    await pause();
    const w = createWall(scene, { mode: 'natural', seed });
    scene.remove(w.group);
    out[seed] = w;
  }
  return out;
}

// ---------- (b) + (d) + (e) + (f): one playback per character × seed ----------
// Playback exactly like poseAudit.play (same steps and times), and in addition: trace (h30/hAll), own-body and
// wall collisions, hand/foot contact, time of the first frame of every move.
// push = { move, input, frames }: during move `move` the arrows `input` for the first `frames` frames (h); onFrame(phase, move) after
// every frame (extra measurements).
export async function playOne(file, wall, { maxMoves = Infinity, self = true, climber = null, push = null, onFrame = null } = {}) {
  await pause();
  const T0 = performance.now();
  const stick = file === 'stick';
  const own = !climber && stick;
  const c = climber || (stick ? new StickClimber(scene) : await RG.rig(file));
  try {
    if (stick) c.root.visible = false;
    c.obstacles = wall.holds;
    const full = wall.betaFor(file), beta = full || (wall.pathFor && wall.pathFor(file));
    if (!beta) return { file, errorMsg: 'no beta' };
    const bones = [];
    if (!stick) c.character.traverse((o) => { if (o.isBone) bones.push(o); });
    const H = fnv(), v = new THREE.Vector3();
    let h30 = null, frames = 0;
    const S = self && !stick ? newSelf() : null;
    const err = { hand: 0, foot: 0 }, landed = { hand: 0, foot: 0 }, errAt = { hand: null, foot: null }, landAt = { hand: null, foot: null };
    const contact = (dst, atWhere, i) => {
      if (!c.limbError || c.state !== 'climbing') return;
      for (const m of LIMBS) {
        const k = m[1] === 'h' ? 'hand' : 'foot', e = c.limbError(m) * 100;
        if (e > dst[k]) { dst[k] = e; atWhere[k] = i; }
      }
    };
    const still = { x: 0, y: 0 };
    const calls = [], waits = [];
    let pushLeft = 0;
    const step = (phase, i) => {
      let k = 0;
      const input = pushLeft > 0 ? push.input : still;
      if (pushLeft > 0) pushLeft--;
      do {
        const t0 = performance.now(); c.update(DT, input, BUDGET); calls.push(performance.now() - t0); k++;
        if (k > THRESHOLDS.frameCalls) throw new Error(`frame job not finished after ${k} calls (move ${i})`);
      } while (c.frameJob);
      if (k > 1) waits.push(k - 1); // (calls in which the body stood still because it was still computing)
      frames++;
      for (const b of bones) { b.getWorldPosition(v); H.mix(v.x); H.mix(v.y); H.mix(v.z); }
      if (stick) for (const pt of Object.values(c.p)) { H.mix(pt.pos.x); H.mix(pt.pos.y); H.mix(pt.pos.z); } // stick figure: its points (PBD)
      if (S) selfFrame(S, c, wall.holds, phase, i);
      if (onFrame) onFrame(phase, i);
    };
    c.reset(wall.startFor(file));
    for (let t = 0; t < FIRST_REST; t += DT) step('rest', -1);
    const n = Math.min(beta.length, maxMoves), firstMs = [];
    let refused = null, done = 0, moveMsMax = 0, moveMsAt = null;
    for (let i = 0; i < n; i++) {
      const [limb, hold, wait] = beta[i];
      const tm = performance.now();
      const r = c.startMove(limb, hold);
      if (!r.ok) { refused = { move: i, limbName: limb, reasonText: r.reason }; break; }
      if (push && push.move === i) pushLeft = push.frames;
      let first = true;
      for (let t = 0; c.limbs[limb].move && t < 5; t += DT) {
        const t0 = first ? performance.now() : 0;
        step('move', i);
        if (first) { firstMs.push(performance.now() - t0); first = false; }
      }
      let k = 0;
      for (let t = 0; t < Math.max(wait ?? SETTLE, SETTLE); t += DT) {
        step('rest', i);
        if (++k === 12) contact(landed, landAt, i); // 0.4 s after setting down
      }
      contact(err, errAt, i); // end of the rest
      { const ms = performance.now() - tm; if (ms > moveMsMax) { moveMsMax = Math.round(ms); moveMsAt = i; } }
      done = i + 1;
      if (i === N30 - 1) h30 = H.hex;
      if (c.state !== 'climbing') break;
    }
    if (!h30) h30 = H.hex;
    const top = c.state === 'top';
    return {
      file, ms: Math.round(performance.now() - T0), partial: !full, moveList: beta.length, played: done, frameCount: frames, h30, hAll: H.hex,
      top, endState: c.state, refusals: refused, staminaLeft: r2(c.stamina), moveMs: { max: moveMsMax, at: moveMsAt },
      contactCm: { hand: r3(err.hand), foot: r3(err.foot), atWhere: errAt }, landCm: { hand: r3(landed.hand), foot: r3(landed.foot), atWhere: landAt },
      firstFrameMs: firstMs.length ? { p50: r2(quant(firstMs, 0.5)), max: r2(Math.max(...firstMs)), n: firstMs.length } : null,
      perCallMs: { p50: r2(quant(calls, 0.5)), p99: r2(quant(calls, 0.99)), max: r2(Math.max(...calls)), n: calls.length, budget: BUDGET },
      waitFramesAll: { n: waits.length, p50: quant(waits, 0.5), max: Math.max(0, ...waits) },
      _firstMs: firstMs,
      ownRange: S ? selfSummary(S) : null,
    };
  } finally {
    if (own) c.dispose();
  }
}

// ---------- (c) pose audit via poseAudit (game.* replaced for a moment) ----------
// (climber: an own climber instead of the shared one of rulesGap.rig – the hall row uses one with test mode)
export async function auditOne(file, wall, climber = null) {
  const c = climber || await RG.rig(file);
  c.obstacles = wall.holds;
  const g = window.game, keep = { climber: g.climber, wall: g.wall, charFile: g.charFile };
  try {
    Object.assign(g, { climber: c, wall, charFile: file });
    const r = await PA.audit();
    const s = r.stanceStats, b = r.movement;
    return {
      golden: r.golden.ok, frameCount: r.frameCount, moveList: b.moveList,
      impRest: r.rest.impossible, impMove: r.move.impossible,
      beyondLimitRest: r.severity.rest.extremeLimit.total, beyondLimitMove: r.severity.move.extremeLimit.total,
      stancesImp: s.withoutHigh.impossible + s.withHigh.impossible, stanceStats: s.nTotal,
      jumps: b.jumps, jumpMax: b.jumpMax, flipCount: b.movesWithFlip,
      pelvisMax: +String(b.pelvisMax).split('/')[2],
      throughWallRest: r.rest.throughWall, throughWallMove: r.move.throughWall, kneeInWallRest: r.rest.kneeInWall, kneeInWallMove: r.move.kneeInWall,
      throughHoldRest: r.rest.throughHold, throughHoldMove: r.move.throughHold,
      // own body (audit step 5): axis < 3 cm, in the pose audit itself
      legThroughLegRest: r.rest.legThroughLeg, legThroughLegMove: r.move.legThroughLeg,
      forearmThroughThighRest: r.rest.forearmThroughThigh, forearmThroughThighMove: r.move.forearmThroughThigh,
      // nothing through the wall (0 tolerance, touching ≤ TOUCH is allowed): frames and cm·s, and how often the safety net stepped in
      penetrationRest: r.penetrations.rest.frameCount, penetrationMove: r.penetrations.move.frameCount, penetrationCms: r2(r.penetrations.rest.cms + r.penetrations.move.cms),
      penetrationDeepCm: Math.max(r.penetrations.rest.deepestCm, r.penetrations.move.deepestCm), safetyNetRest: r.penetrations.rest.safetyNet, safetyNetMove: r.penetrations.move.safetyNet,
      safetyNetLimitRest: r.penetrations.rest.safetyNetLimit, safetyNetLimitMove: r.penetrations.move.safetyNetLimit,
      // step 0a: raw numbers for the hard rows and the trend (poseAudit.audit().trend)
      trend: r.trend,
      brief: PA.brief(r),
    };
  } finally { Object.assign(g, keep); }
}

// ---------- (g) reset = fresh (audit 2, T1) ----------
// The character from rulesGap.rig has already played the whole run (other seeds, pose audit). After reset(start seed 7) it must be exactly
// (to the last decimal, also the position of the character itself)
// as a freshly loaded object (local rotation and position of every bone), and 30 moves must give the same trace as
// a fresh object. Trace of the used object = row (b) seed 7 (it played seed 1 first).
async function resetOne(file, wall, usedH30) {
  const fresh = new RigClimber(scene, file);
  try {
    await fresh.loading;
    const used = await RG.rig(file), start = wall.startFor(file);
    used.obstacles = fresh.obstacles = wall.holds;
    used.reset(start); fresh.reset(start);
    const bonesOf = (c) => { const out = []; c.character.traverse((o) => { if (o.isBone) out.push(o); }); return out; };
    const A = bonesOf(used), B = bonesOf(fresh);
    let n = 0, ulp = 0, maxDeg = 0, maxPos = 0, maxQ = 0;
    const names = [];
    // the character itself (position and rotation): that was the cause of T1
    const ca = used.character, cb = fresh.character;
    if (!ca.position.equals(cb.position) || !ca.quaternion.equals(cb.quaternion)) { ulp++; names.push('character'); }
    for (let i = 0; i < A.length; i++) {
      const qa = A[i].quaternion, qb = B[i].quaternion;
      const dq = Math.max(Math.abs(qa.x - qb.x), Math.abs(qa.y - qb.y), Math.abs(qa.z - qb.z), Math.abs(qa.w - qb.w));
      const dp = A[i].position.distanceTo(B[i].position);
      // Exact (ulp) vs. really different (> 1e-12). Until audit 2 step 2, after reset 12–14 bones (neck,
      // head, arms) differed in the last decimal (±1e-15) for ALL characters and for Sophie that grew into another trace (T1). Cause: the position
      // of the character (pose() adjusts it); reset now puts it back → the test is exact (ulp = 0).
      if (dq > 0 || dp > 0) { ulp++; maxQ = Math.max(maxQ, dq, dp); }
      if (dq > 1e-12 || dp > 1e-12) {
        n++;
        maxDeg = Math.max(maxDeg, 2 * Math.acos(Math.min(1, Math.abs(qa.dot(qb)))) * 180 / Math.PI);
        maxPos = Math.max(maxPos, dp);
        if (names.length < 6) names.push(A[i].name.replace(/^mixamorig\d*:?/, ''));
      }
    }
    const p = await playOne(file, wall, { maxMoves: N30, self: false, climber: fresh });
    return { nBones: A.length, differing: n, ulp, maxGraden: +maxDeg.toPrecision(3), maxQ: +maxQ.toPrecision(3), maxPosM: +maxPos.toPrecision(3), whichBones: names,
      freshH30: p.h30, reusedH30: usedH30, sameTrace: p.h30 === usedH30 };
  } finally {
    fresh.dispose();
  }
}

// ---------- (h) arrows during a move (audit 2, T2) ----------
// One fixed move; during the first `frames` frames of that move the arrows `input` → hip target shifts > 10 cm → the stance is
// replanned in the middle of the move. Measured from that move up to and including `after` moves after it (poseAudit.measure per frame).
export const ARROW = { file: 'ErikaArcher.glb', seed: 7, move: 9, input: { x: 0, y: 1 }, frames: 8, after: 2 }; // move 9: hip target +23 cm, replanned 2× (move 10: arrows blocked)
async function arrowsOne(wall) {
  const P = ARROW, c = new RigClimber(scene, P.file);
  await c.loading;
  c.obstacles = wall.holds;
  const g = window.game, keep = { wall: g.wall };
  const m = { frameCount: 0, penetrations: 0, impossible: 0, impDeg: 0, safetyNet: 0, jumps: 0, jumpMax: 0, replanned: 0, hipShiftCm: 0 };
  let prev = null, prevHip = null, rot1 = null, rot2 = null, hipRef = null, hip0 = null;
  const onFrame = (phase, i) => {
    if (i < P.move) return;
    const { m: f, q } = PA.measure(c, prev, prevHip);
    prev = q; prevHip = { pos: f.hipPos, vel: f.hipVel };
    m.frameCount++;
    if (f.thruWall > TOUCH) m.penetrations++;
    if (f.rom.some((x) => x[2] === 2)) m.impossible++;
    for (const x of f.rom) if (x[2] === 2) m.impDeg = Math.max(m.impDeg, r2(x[3]));
    if (f.safety) m.safetyNet++;
    const r0 = f.boneRot;
    if (rot2 && rot1 && r0) rot1.forEach((x, b) => { if (x > 15 && x > 2 * Math.max(rot2[b], r0[b])) { m.jumps++; m.jumpMax = Math.max(m.jumpMax, Math.round(x)); } });
    rot2 = rot1; rot1 = r0;
    if (i === P.move && phase === 'move') {
      if (!hip0) hip0 = c.hipTarget.clone();
      else if (c.stanceHip && c.stanceHip !== hipRef) m.replanned++; // new stance in the middle of the move (not the first frame)
      m.hipShiftCm = Math.max(m.hipShiftCm, r2(100 * c.hipTarget.distanceTo(hip0)));
    }
    hipRef = c.stanceHip;
  };
  try {
    g.wall = wall;
    const p = await playOne(P.file, wall, { maxMoves: P.move + 1 + P.after, self: false, climber: c, push: P, onFrame });
    return { ...m, trace: p.hAll, played: p.played, refusals: p.refusals };
  } finally { Object.assign(g, keep); c.dispose(); }
}

function assertNotHall(fnName) {
  const wallParam = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('wall') : null;
  if (typeof window !== 'undefined' && (window.game ? window.game.isHall : wallParam !== 'natural')) { // (the hall is what the page shows by itself)
    const msg = `${fnName}() refused: this page shows the hall (global wallShape is set to the hall blocks, which corrupts natural-wall tests). Open http://localhost:8123/?wall=natural and run it there.`;
    say(msg);
    throw new Error(msg);
  }
}

// ---------- Full run ----------
export async function run({ seeds = SEEDS, files = [...ADULTS, 'stick'], audit = AUDIT_CHARS, selfSeeds = [7], compareTo = 'saved',
  resetCheck = true, arrows = true, tilt = true, hall = true, auditSeeds = AUDIT_SEEDS, identical = false, extra = [] } = {}) {
  assertNotHall('R.run');
  const T0 = performance.now();
  const res = { version: VERSION, ua: navigator.userAgent, date: new Date().toISOString(), seeds, identical, crashes: [] };
  // crash / exception in one part = a hard RED row (the rest of the run goes on); returns null
  const guard = async (where, fn) => {
    try { return await fn(); } catch (e) { res.crashes.push({ where, msg: String(e && e.message || e).slice(0, 200) }); console.error('[regress]', where, e); return null; }
  };
  // (a)
  say('golden poses');
  const g = await guard('golden poses', () => AT.runAll());
  res.golden = g ? { ok: g.ok, perCharacter: g.perCharacter } : { ok: false, perCharacter: {} };
  if (!res.golden.ok) {
    say('STOP: golden poses not all ok');
    res.stop = 'golden poses';
    res.s = r2((performance.now() - T0) / 1000);
    return finish(res, compareTo);
  }
  const W = {};
  try {
    Object.assign(W, await walls(seeds));
    res.wallBuildMs = Object.fromEntries(seeds.map((s) => [s, W[s].info.ms]));
    res.wallAt = Object.fromEntries(seeds.map((s) => [s, W[s].info.fillers]));
    // repeatability: first Erika seed 7, 30 moves, separately; later again in the full series
    if (W[7] && files.includes('ErikaArcher.glb')) {
      say('repeatable? Erika seed 7, 30 moves');
      const q = await guard('repeat Erika s7', () => playOne('ErikaArcher.glb', W[7], { maxMoves: N30, self: false }));
      if (q) res.repeatRun = { firstRun: q.h30 };
    }
    // (b) (d) (e) (f)
    res.gameRuns = {};
    const allFirst = {}, allCalls = {};
    for (const seed of seeds) for (const f of files) {
      say(`playback ${short(f)} seed ${seed}`);
      const p = await guard(`playback ${short(f)} s${seed}`, () => playOne(f, W[seed], { self: selfSeeds.includes(seed) }));
      if (!p) continue;
      (allFirst[f] ||= []).push(...(p._firstMs || []));
      delete p._firstMs;
      res.gameRuns[`${f}|${seed}`] = p;
    }
    if (res.repeatRun) res.repeatRun.later = res.gameRuns['ErikaArcher.glb|7']?.h30;
    res.firstFrame = Object.fromEntries(Object.entries(allFirst).filter(([, xs]) => xs.length)
      .map(([f, xs]) => [f, { p50: r2(quant(xs, 0.5)), p90: r2(quant(xs, 0.9)), max: r2(Math.max(...xs)), n: xs.length }]));
    // (c)
    const TM = performance.now();
    // (key: character for seed 7 – like the baseline –, `character|seed` for the other seeds; walls that (b) did not build,
    // added here)
    res.poseAuditRes = {};
    res.poseAuditSeeds = auditSeeds;
    Object.assign(W, await walls(auditSeeds.filter((s) => !W[s])));
    for (const seed of [...auditSeeds].sort((a, b) => (b === 7) - (a === 7) || a - b)) for (const f of audit) {
      say(`audit ${short(f)} seed ${seed}`);
      await pause();
      const a = await guard(`audit ${short(f)} s${seed}`, () => auditOne(f, W[seed]));
      if (a) res.poseAuditRes[seed === 7 ? f : `${f}|${seed}`] = a;
    }
    res.poseAuditS = Math.round((performance.now() - TM) / 1000);
    // (g)
    if (W[7] && resetCheck) {
      res.reset = {};
      for (const f of files.filter((x) => x !== 'stick')) {
        const used = res.gameRuns[`${f}|7`];
        if (!used) continue;
        say(`reset = fresh? ${short(f)}`);
        await pause();
        const r = await guard(`reset ${short(f)}`, () => resetOne(f, W[7], used.h30));
        if (r) res.reset[f] = r;
      }
    }
    // (h)
    if (W[ARROW.seed] && arrows) {
      say(`arrows during move ${ARROW.move} (${short(ARROW.file)} seed ${ARROW.seed})`);
      await pause();
      res.arrow = await guard('arrows', () => arrowsOne(W[ARROW.seed]));
    }
  } finally {
    for (const w of Object.values(W)) w.dispose();
  }
  // (i)
  if (tilt) {
    say('tilt test');
    await pause();
    const t = await guard('tilt test', () => TT.run({ maxMoves: TILT_MOVES }));
    if (t) res.tiltRow = t.rows.map((r) => ({ ...r, maxM: +r.maxM.toExponential(2) }));
  }
  // (j)
  if (hall) {
    const TJ = performance.now();
    res.hall = await guard('hall row', () => HR.run({ say }));
    if (res.hall) res.hall.s = Math.round((performance.now() - TJ) / 1000);
  }
  // hooks (catalogue 0b, statics 0c – later): each returns { hard: [{ rowName, curVal, ok }], trend: [{ rowName, value, detail }] }
  res.extra = [];
  for (const [i, fn] of extra.entries()) {
    say(`extra ${i + 1}/${extra.length}`);
    const x = await guard(`extra ${i + 1}`, () => fn());
    if (x) res.extra.push(x);
  }
  res.s = r2((performance.now() - T0) / 1000);
  say(`done in ${res.s} s`);
  return finish(res, compareTo);
}

// Quick: golden poses + trace Erika seed 7 (30 moves), compared with the baseline
export async function quick() {
  assertNotHall('R.quick');
  const T0 = performance.now();
  const res = { version: VERSION, ua: navigator.userAgent, date: new Date().toISOString(), quickRun: true };
  say('golden poses');
  const g = await AT.runAll();
  res.golden = { ok: g.ok, perCharacter: g.perCharacter };
  if (g.ok) {
    const W = await walls([7]);
    try {
      say('trace Erika seed 7, 30 moves');
      const p = await playOne('ErikaArcher.glb', W[7], { maxMoves: N30, self: false });
      res.quickTrace = { file: 'ErikaArcher.glb', seed: 7, h30: p.h30 };
    } finally {
      for (const w of Object.values(W)) w.dispose();
    }
  } else res.stop = 'golden poses';
  res.s = r2((performance.now() - T0) / 1000);
  say(`quick done in ${res.s} s`);
  return finish(res, 'saved');
}

function finish(res, compareTo) {
  const base = compareTo === 'saved' ? baseline() : compareTo;
  res.rows = compare(res, base);
  res.green = res.rows.every((r) => r.status !== 'RED');
  lastResult = res;
  console.table(res.rows);
  return res;
}
export let lastResult = null;

// ---------- Baseline ----------
export function baseline(key = KEY) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}
// Save a full run as baseline: localStorage, and a copy as .claude/regress-baseline.json via the helper
// `python .claude/pngsink.py .claude 8137` (if it is running; otherwise copy the JSON itself: R.baselineJSON()).
export async function saveBaseline(res = lastResult, { port = 8137 } = {}) {
  if (!res || res.quickRun) return 'no full run to save';
  const keep = { ...res };
  delete keep.rows; delete keep.green;
  const json = JSON.stringify(keep, null, 1);
  localStorage.setItem(KEY, json);
  let file = 'not saved to file (pngsink not reachable)';
  try {
    const r = await fetch(`http://127.0.0.1:${port}/save?name=regress-baseline.json`, { method: 'POST', body: json });
    file = r.ok ? await r.text() : `file NOT saved (helper on port ${port} answers ${r.status}: old version that only accepts .png?)`;
  } catch { /* helper is not running */ }
  return `baseline saved (localStorage, ${json.length} chars); ${file}`;
}
export const baselineJSON = () => localStorage.getItem(KEY);
// Restore the baseline from the copy in .claude/ (e.g. after clearing the browser data)
export async function loadBaseline(url = '/.claude/regress-baseline.json') {
  const t = await (await fetch(url, { cache: 'reload' })).text();
  JSON.parse(t);
  localStorage.setItem(KEY, t);
  return 'baseline loaded from ' + url;
}

// ---------- Compare: hard rows + trend rows ----------
// status: RED (hard limit exceeded) / GREEN (hard limit kept) / KNOWN (red, but explained and not worse than in KNOWN) /
// TREND (score before → now with an arrow, never red) / INFO (details, measuring only) / NEW (hard row without baseline value
// where one is needed). `val` = number that KNOWN compares with (default `curVal`).
const HARD = 'HARD', TRD = 'TREND';
export function compare(cur, base) {
  const rows = [];
  const row = (rowGroup, rowName, baseVal, curVal, threshold, status, val = curVal, depths = null) => { // depths: { seed or problem: how deep }, where that was measured
    const r = { rowGroup, rowName, baseVal: baseVal ?? '–', curVal, threshold: threshold ?? '', status };
    const k = status === 'RED' && known(rowName);
    const deeper = k?.deep && depths ? Object.entries(depths).filter(([n, x]) => x > (k.deep[n] ?? 0) + DEEP_PLAY) : [];
    if (deeper.length) r.reasonText = `known fault, but deeper than accepted: ${deeper.map(([n, x]) => `${n} ${x} (≤ ${k.deep[n] ?? 0})`).join(', ')}`;
    else if (k && typeof val === 'number' && val <= k.acceptedValue + 1e-9) Object.assign(r, { status: 'KNOWN', reasonText: `${k.reasonText} (${k.date}, accepted ≤ ${k.acceptedValue})` });
    rows.push(r);
  };
  const hard = (rowName, curVal, threshold, ok, baseVal, val, depths) => row(HARD, rowName, baseVal, curVal, threshold, ok ? 'GREEN' : 'RED', val, depths);
  const info = (group, rowName, baseVal, curVal) => row(group, rowName, baseVal, curVal, 'info', 'INFO');
  const sameUA = base && base.ua === cur.ua;
  const uaWarn = base && !sameUA ? 'baseline from another browser (version): traces compared anyway – differences may then be caused by the browser' : null;
  // ===== HARD =====
  // (a) golden poses (fundament)
  hard('golden poses 5 adults', Object.values(cur.golden.perCharacter).join(' '), 'all ok', cur.golden.ok,
    base?.golden && Object.values(base.golden.perCharacter).join(' '));
  for (const c of cur.crashes || []) hard(`crash / exception: ${c.where}`, c.msg, 'none', false);
  if (cur.stop) { hard('STOP', 'rest not measured', '', false); return rows; }
  if (cur.quickRun) {
    const b = base?.gameRuns?.['ErikaArcher.glb|7'];
    if (uaWarn) info('trace', 'note', '', uaWarn);
    row('trace', 'Erika seed 7, 30 moves', b?.h30, cur.quickTrace.h30, 'identical', !b ? 'NEW' : b.h30 === cur.quickTrace.h30 ? 'GREEN' : 'RED');
    return rows;
  }
  if (!(cur.crashes || []).length) hard('crash / exception', 0, 'none', true);
  // repeatable (fundament): same seed twice, reset = fresh, tilt test, hall anchor
  if (cur.repeatRun) hard('repeatable (Erika s7, played 2×)', `${cur.repeatRun.firstRun} / ${cur.repeatRun.later}`, 'identical',
    cur.repeatRun.firstRun === cur.repeatRun.later);
  for (const [f, r] of Object.entries(cur.reset || {})) {
    const ok = r.differing === 0 && r.ulp === 0 && r.sameTrace;
    hard(`${short(f)}: reset = fresh`, `${r.differing} bones > 1e-12, ${r.ulp} in the last decimal, trace ${r.sameTrace ? 'same' : 'different'}`,
      'everything exactly equal', ok, null, (r.sameTrace ? 0 : 1) + r.ulp);
  }
  const tiltBad = (cur.tiltRow || []).filter((r) => !r.ok);
  if (cur.tiltRow) hard(`tilt test (${cur.tiltRow.length} rows: bones rotated back ≤ ${TT.TOL} m, same choices)`,
    tiltBad.length ? tiltBad.map((r) => `${r.characterName} ${r.tiltName}: ${r.maxM} m, ${r.choicesDiffering} choices`).join('; ') : 'all ok', 'all ok', !tiltBad.length);
  for (const a of cur.hall?.anchor || []) hard(`hall ANCHOR ${a.problemId}: plane z = 0 vs blocks`, `${a.plane} / ${a.blocks}`, 'same trace', a.same);
  // a move that takes far too long (clock): playbacks and audits
  {
    let w = { ms: 0, where: '' };
    for (const [k, p] of Object.entries(cur.gameRuns || {})) if (p.moveMs?.max > w.ms) w = { ms: p.moveMs.max, where: `${short(p.file)} s${k.split('|')[1]} move ${p.moveMs.at}` };
    for (const [k, a] of Object.entries(cur.poseAuditRes || {})) if (a.trend?.moveMsMax > w.ms) w = { ms: a.trend.moveMsMax, where: `audit ${short(k.split('|')[0])} ${k.split('|')[1] ? 's' + k.split('|')[1] : 's7'} move ${a.trend.moveMsAt}` };
    hard('longest move (clock ms)', `${w.ms} (${w.where})`, `≤ ${THRESHOLDS.moveMs}`, w.ms <= THRESHOLDS.moveMs, null, w.ms);
  }
  // top: Erika natural 1/7/9 + stick figure
  for (const f of MUST_TOP) {
    const mine = cur.seeds.map((s) => [s, cur.gameRuns[`${f}|${s}`]]);
    const miss = mine.filter(([, p]) => !p || !p.top);
    hard(`${short(f)} reaches the top (seeds ${cur.seeds.join('/')})`,
      miss.length ? `NOT: ${miss.map(([s, p]) => (p ? `s${s} ${p.endState} after move ${p.played}${p.refusals ? ` (refused ${p.refusals.limbName}: ${p.refusals.reasonText})` : ''}` : `s${s} not played`)).join('; ')}` : `${mine.length}/${mine.length}`,
      'all', !miss.length);
  }
  // body > TOUCH into the wall / a hold, joints beyond extreme: Erika natural (audit seeds), arrows, hall row
  const erikaAudits = Object.entries(cur.poseAuditRes || {}).filter(([k]) => k.split('|')[0] === MAIN).map(([k, a]) => [`s${k.split('|')[1] || 7}`, a.trend]);
  const hallAudits = Object.entries(cur.hall?.problems || {}).filter(([k]) => k.split('|')[0] === MAIN).map(([k, r]) => [k.split('|')[1], r.audit?.trend]);
  const bodyHard = (label, list, key, deepKey, what) => {
    const bad = list.filter(([, t]) => t && t[key].rest + t[key].move > THRESHOLDS[what]);
    const missing = list.filter(([, t]) => !t).length;
    const txt = (n, t) => `${n} ${t[key].rest}/${t[key].move} fr` + (deepKey ? ` (${t[deepKey].cm} cm ${t[deepKey].part} move ${t[deepKey].move})` : ` (moves ${t.impAt.join(',')}${t.impDeep ? `; +${t.impDeep.deg}° ${t.impDeep.joint} move ${t.impDeep.move}` : ''})`);
    const total = list.reduce((s, [, t]) => s + (t ? t[key].rest + t[key].move : 0), 0);
    hard(label, bad.length ? bad.map(([n, t]) => txt(n, t)).join('; ') : `0 frames in ${list.length}${missing ? ` (${missing} without measurement)` : ''}`,
      `${THRESHOLDS[what]} frames (rest/move)`, !bad.length && !missing, null, total,
      Object.fromEntries(bad.map(([n, t]) => [n, deepKey ? t[deepKey].cm : t.impDeep?.deg]).filter(([, x]) => typeof x === 'number')));
  };
  if (erikaAudits.length) {
    const seedsTxt = erikaAudits.map(([n]) => n).join('/');
    bodyHard(`Erika natural ${seedsTxt}: body > TOUCH into the wall`, erikaAudits, 'wallFrames', 'wallDeep', 'penetrations');
    bodyHard(`Erika natural ${seedsTxt}: body > TOUCH into a hold`, erikaAudits, 'holdFrames', 'holdDeep', 'penetrations');
    bodyHard(`Erika natural ${seedsTxt}: joint beyond extreme`, erikaAudits, 'impossible', null, 'impossible');
  }
  if (cur.arrow) {
    const p = cur.arrow, who = `${short(ARROW.file)} s${ARROW.seed} arrows during move ${ARROW.move}`;
    hard(`${who}: replanned (otherwise it tests nothing)`, `${p.replanned}× (hip target ${p.hipShiftCm} cm)`, '≥ 1, not refused', p.replanned >= 1 && !p.refusals);
    hard(`${who}: body > TOUCH into the wall`, p.penetrations, `${THRESHOLDS.penetrations} frames`, p.penetrations <= THRESHOLDS.penetrations);
    hard(`${who}: joint beyond extreme`, p.impossible, `${THRESHOLDS.impossible} frames`, p.impossible <= THRESHOLDS.impossible, null, p.impossible, p.impDeg === undefined ? null : { arrows: p.impDeg });
  }
  if (hallAudits.length) {
    bodyHard(`hall (${hallAudits.length} problems, Erika): body > TOUCH into the wall`, hallAudits, 'wallFrames', 'wallDeep', 'penetrations');
    bodyHard(`hall (${hallAudits.length} problems, Erika): body > TOUCH into a hold`, hallAudits, 'holdFrames', 'holdDeep', 'penetrations');
    bodyHard(`hall (${hallAudits.length} problems, Erika): joint beyond extreme`, hallAudits, 'impossible', null, 'impossible');
  }
  // traces: hard only for pure cleanup (identical: true), otherwise one info line
  {
    const list = Object.entries(cur.gameRuns || {}).filter(([, p]) => p.h30);
    const diff = list.filter(([k, p]) => { const b = base?.gameRuns?.[k]; return !b || b.h30 !== p.h30 || b.hAll !== p.hAll; });
    const txt = diff.length ? `${list.length - diff.length}/${list.length} identical; different: ${diff.map(([k]) => `${short(k.split('|')[0])} s${k.split('|')[1]}`).join(', ')}` : `${list.length}/${list.length} identical`;
    const arrowSame = !cur.arrow || !base?.arrow || cur.arrow.trace === base.arrow.trace;
    if (cur.identical) hard('traces bit-identical to the baseline (identical: true)', txt + (arrowSame ? '' : '; arrows trace different'), 'identical', !diff.length && arrowSame && !!base);
    else info('trace', 'traces vs baseline (hard only with { identical: true })', '', txt + (arrowSame ? '' : '; arrows trace different'));
    if (uaWarn) info('trace', 'note', base.ua, uaWarn);
  }
  for (const x of cur.extra || []) for (const h of x.hard || []) hard(h.rowName, h.curVal, h.threshold || '', h.ok);
  // ===== TREND (main: Erika natural, audit seeds; weighted with de Leva) =====
  const sumOf = (res, who) => TR.sumTrends(Object.entries(res?.poseAuditRes || {}).filter(([k]) => k.split('|')[0] === who).map(([, a]) => a.trend));
  const trendRow = (rowName, b, n, unit, detail) => {
    const a = TR.arrow(b, n);
    row(TRD, rowName, b == null ? '–' : r2(b), `${r2(n)} ${unit}`, `${a.arrowSign} ${a.change}`, 'TREND');
    if (detail) rows[rows.length - 1].detail = detail;
  };
  const trendBlock = (label, curT, baseT, file) => {
    const sex = TR.sexOf(file), sc = TR.scores(curT, file), sb = baseT ? TR.scores(baseT, file) : null;
    const hasBase = baseT && Object.keys(baseT.degS || {}).length;
    trendRow(`${label}: joints beyond the norm (°·s × mass fraction)`, hasBase ? sb.joints : null, sc.joints, '°·s', TR.top(curT.degS, 'joint', sex));
    trendRow(`${label}: collisions wall/hold/own body (cm·s × mass fraction)`, hasBase ? sb.collisions : null, sc.collisions, 'cm·s',
      `wall ${TR.top(curT.wallCmS, 'part', sex, 2) || 0}; hold ${TR.top(curT.holdCmS, 'part', sex, 2) || 0}; own ${TR.top(curT.selfCmS, 'self', sex, 2) || 0}`);
    trendRow(`${label}: real jumps (° × mass fraction)`, hasBase ? sb.jumps : null, sc.jumps, '°', TR.top(curT.jumpDeg, 'bone', sex));
    const N = curT.nets;
    trendRow(`${label}: safety nets (frames + extra attempts + jams, goal 0)`, hasBase ? sb.nets : null, sc.nets, '',
      `wallSafe ${N.safety || 0} (fallback ${N.fallback || 0}), push ${N.push || 0}, clavicle ${N.clavicle || 0}, steeper ${N.steeper || 0}, extra attempts ${N.triesDone || 0} (stopped ${N.tryStop || 0}), jam ${N.jam || 0} of ${N.plans || 0} plans`);
  };
  const mainCur = sumOf(cur, MAIN), mainBase = base ? sumOf(base, MAIN) : null;
  if (Object.keys(cur.poseAuditRes || {}).some((k) => k.split('|')[0] === MAIN)) trendBlock(`Erika natural s${(cur.poseAuditSeeds || []).join('/')}`, mainCur, mainBase, MAIN);
  // contact (hover cm, max over Erika's playbacks): end of rest / 0.4 s after placing
  {
    const worst = (res, key) => {
      let w = { cm: 0, where: '' };
      for (const [k, p] of Object.entries(res?.gameRuns || {})) if (k.startsWith(MAIN + '|')) for (const h of ['hand', 'foot']) if (p[key][h] > w.cm) w = { cm: p[key][h], where: `${h} s${k.split('|')[1]} move ${p[key].atWhere[h]}` };
      return w;
    };
    const c1 = worst(cur, 'contactCm'), c2 = worst(cur, 'landCm'), b1 = base && worst(base, 'contactCm'), b2 = base && worst(base, 'landCm');
    trendRow('Erika contact hand/foot ↔ hold, end of rest (cm, max)', b1?.cm, c1.cm, 'cm', c1.where);
    trendRow('Erika contact 0.4 s after placing (cm, max)', b2?.cm, c2.cm, 'cm', c2.where);
  }
  // compute time (all playbacks): longest call p99 and first frame of a move p50/p90 – warning above timeWarn × baseline
  {
    const calls = (res) => { const xs = Object.values(res?.gameRuns || {}).filter((p) => p.perCallMs).map((p) => p.perCallMs); return xs.length ? { p50: Math.max(...xs.map((x) => x.p50)), p99: Math.max(...xs.map((x) => x.p99)) } : null; };
    const ff = (res) => res?.firstFrame?.[MAIN];
    const c = calls(cur), b = calls(base), f = ff(cur), fb = ff(base);
    const warn = (n, o) => (o && n > THRESHOLDS.timeWarn * o ? ` – WARNING > ${THRESHOLDS.timeWarn}× baseline` : '');
    if (c) row(TRD, 'compute time per update() call ms p50 / p99 (max over playbacks)', b ? `${b.p50} / ${b.p99}` : '–', `${c.p50} / ${c.p99}${warn(c.p99, b?.p99)}`, 'info', 'TREND');
    if (f) row(TRD, 'Erika first frame of a move ms p50 / p90', fb ? `${fb.p50} / ${fb.p90}` : '–', `${f.p50} / ${f.p90}${warn(f.p90, fb?.p90)}`, 'info', 'TREND');
  }
  // hall: same trend categories, summed over the problems of the row
  if (cur.hall) {
    const hs = (res) => TR.sumTrends(Object.entries(res?.hall?.problems || {}).filter(([k]) => k.split('|')[0] === MAIN).map(([, r]) => r.audit?.trend));
    const bh = base?.hall ? hs(base) : null;
    trendBlock(`hall ${Object.keys(cur.hall.problems).length} problems`, hs(cur), bh, MAIN);
    const top = Object.values(cur.hall.problems).filter((r) => r.topInPicture).length;
    const btop = base?.hall && Object.values(base.hall.problems).filter((r) => r.topInPicture).length;
    row(TRD, 'hall: top in the picture (problems)', btop ?? '–', `${top}/${Object.keys(cur.hall.problems).length}`, 'info', 'TREND');
  }
  for (const x of cur.extra || []) for (const t of x.trend || []) row(TRD, t.rowName, t.base ?? '–', t.value, t.detail || '', 'TREND');
  // other characters: info until step 3 (top, and the same weighted scores)
  for (const f of [...ADULTS, 'stick'].filter((x) => x !== MAIN && !MUST_TOP.includes(x))) {
    const mine = cur.seeds.map((s) => cur.gameRuns[`${f}|${s}`]).filter(Boolean);
    if (!mine.length) continue;
    const t = sumOf(cur, f), has = Object.keys(cur.poseAuditRes || {}).some((k) => k.split('|')[0] === f);
    const sc = has ? TR.scores(t, f) : null, bt = base && has ? TR.scores(sumOf(base, f), f) : null;
    const tops = mine.filter((p) => p.top).length;
    const num = (s) => s && `joints ${r2(s.joints)}, collisions ${r2(s.collisions)}, jumps ${r2(s.jumps)}, nets ${s.nets}`;
    info('other', `${short(f)}: top ${tops}/${mine.length}${has ? ', weighted scores' : ''}`, bt && num(bt), (has ? num(sc) + '; ' : '') +
      mine.filter((p) => !p.top).map((p) => `${p.endState} after ${p.played}${p.refusals ? ' (refused)' : ''}`).join('; '));
  }
  // ===== details (INFO) =====
  for (const [k, p] of Object.entries(cur.gameRuns)) {
    if (!p.h30) continue;
    const b = base?.gameRuns?.[k];
    info('trace', `${short(p.file)} seed ${k.split('|')[1]} (30 moves / whole way, ${p.played} moves)${b ? (b.h30 === p.h30 && b.hAll === p.hAll ? ' = base' : ' ≠ base') : ''}`, b && `${b.h30} / ${b.hAll}`, `${p.h30} / ${p.hAll}`);
  }
  for (const [key, m] of Object.entries(cur.poseAuditRes || {})) {
    const who = short(key.split('|')[0]) + ` s${key.split('|')[1] || 7}`, b = base?.poseAuditRes?.[key];
    const txt = (x) => x && `golden ${x.golden}; imp % ${x.impRest}/${x.impMove}; beyond ${x.beyondLimitRest}/${x.beyondLimitMove}; jumps ${x.jumps} (max ${x.jumpMax}°); flips ${x.flipCount}; pelvis ${x.pelvisMax}°/s; wall pen ${x.penetrationRest}/${x.penetrationMove} fr; safety ${x.safetyNetRest}/${x.safetyNetMove}`;
    info('audit', who, txt(b), txt(m));
  }
  for (const [k, r] of Object.entries(cur.hall?.problems || {})) {
    const b = base?.hall?.problems?.[k];
    info('hall', `${k.split('|')[1]}: trace ${r.hAll}${b ? (b.hAll === r.hAll ? ' = base' : ' ≠ base') : ''}`, b && HR.line(b), HR.line(r));
  }
  for (const [k, p] of Object.entries(cur.gameRuns)) if (p.ownRange?.otherSafetyNets) {
    const a = p.ownRange.otherSafetyNets;
    info('nets', `${short(p.file)} s${k.split('|')[1]}: push/clavicle/steeper rest/move`, '', `${a.push.rest}/${a.push.move}, ${a.clavicleKey.rest}/${a.clavicleKey.move}, ${a.steepened.rest}/${a.steepened.move}`);
  }
  info('time', 'wall build ms (seeds)', base?.wallBuildMs && JSON.stringify(base.wallBuildMs), JSON.stringify(cur.wallBuildMs));
  const sumMs = (sp) => sp && Math.round(Object.values(sp).reduce((a, p) => a + (p.ms || 0), 0) / 1000);
  info('time', 'playback total s / audit s / hall s', base && `${sumMs(base.gameRuns)} / ${base.poseAuditS ?? '–'} / ${base.hall?.s ?? '–'}`, `${sumMs(cur.gameRuns)} / ${cur.poseAuditS ?? '–'} / ${cur.hall?.s ?? '–'}`);
  info('time', 'whole run s', base?.s, cur.s);
  if (TR.unknown.size) info('trend', 'measurement names without a de Leva segment (weight 0)', '', [...TR.unknown].join(', '));
  return rows;
}

// Table as text (for a report): RED (+ KNOWN) and TREND rows; { all: true } = also GREEN and INFO
export function table(res = lastResult, { all = false } = {}) {
  const rows = (res?.rows || []).filter((r) => all || r.status === 'RED' || r.status === 'KNOWN' || r.status === 'TREND');
  const green = (res?.rows || []).filter((r) => r.rowGroup === HARD && r.status === 'GREEN').length;
  const head = `${res?.green ? 'GREEN' : 'RED'}: hard rows ${green} green, ${(res?.rows || []).filter((r) => r.status === 'RED').length} red`;
  return [head, ...rows.map((r) => `${r.status.padEnd(6)} | ${r.rowName} | base ${r.baseVal} | now ${r.curVal} | ${r.threshold}${r.detail ? ' | ' + r.detail : ''}${r.reasonText ? ' | ' + r.reasonText : ''}`)].join('\n');
}

// Candidate baseline (step 0a): only in localStorage under its own key, NOT the baseline itself and not to a file – the baseline is
// replaced only after the user's approval (R.saveBaseline). R.run({ compareTo: R.baseline(R.CANDIDATE) }) compares with it.
export const CANDIDATE = 'regress-baseline-candidate';
export function saveCandidate(res = lastResult, key = CANDIDATE) {
  if (!res || res.quickRun) return 'no full run to save';
  const keep = { ...res };
  delete keep.rows; delete keep.green;
  const json = JSON.stringify(keep);
  localStorage.setItem(key, json);
  return `candidate saved in localStorage['${key}'] (${json.length} chars)`;
}
