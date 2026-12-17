// Fixed regression test (step 0 of the code audit, .claude/audit-code-2026-12-07.md §3). One call in the console of the
// game (http://localhost:8123/), output = one table GREEN/RED per row against a saved baseline:
//
//   const R = await import('/tools/regress.js');
//   R.run().then((r) => window._r = r)      // ±2–3 min: do not wait; progress in R.progress, then R.table(_r)
//   R.saveBaseline(_r)                       // this measurement becomes the baseline (localStorage + .claude/regress-baseline.json)
//   R.quick().then((r) => window._q = r)     // quick (±15 s): golden poses + trace Erika seed 7 (30 moves)
//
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
// Traces are ALWAYS compared; a baseline from another browser only gives a warning (INFO).
// Explained and accepted exceedances are in KNOWN: as long as the value does not get worse, the row shows "KNOWN"
// instead of RED (the run then counts as green).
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
export const TILT_MOVES = 30;

export const SEEDS = [1, 7, 9];
export const ADULTS = ['ErikaArcher.glb', 'Megan.glb', 'Ninja.glb', 'Sophie.glb', 'XBot.glb'];
export const AUDIT_CHARS = ['ErikaArcher.glb', 'Megan.glb', 'Ninja.glb'];
export const AUDIT_SEEDS = [1, 7, 9]; // pose audit (c): R.run({ auditSeeds: [1, …, 10] })
export const MUST_TOP = ['ErikaArcher.glb', 'XBot.glb', 'stick'];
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
const pause = () => new Promise((res) => setTimeout(res, 0));
export let progress = '';
const say = (s) => { progress = s; console.log('[regress]', s); };

// Limits (c, e) relative to the baseline. d and f = info only.
export const THRESHOLDS = {
  impossible: 0.2,      // % of frames with something impossible, rest and move separately: at most +0.2 points
  severityLimit: 0.1,    // severity beyond extreme (degrees per frame), rest and move: +0.1
  stancesImp: 1,        // number of stances with something impossible: +1
  jumps: 2,          // real jumps: +2
  jumpMax: 30,        // and the largest ≤ 30° (absolute)
  flipCount: 0,            // moves with a flipping knee/elbow: 0 (absolute)
  pelvis: 100,          // pelvis at most 100°/s (absolute)
  collision: 0.3,         // through wall / knee in wall / through hold, rest and move: +0.3 points
  contactCm: 0.2,       // hand/foot ↔ hold (cm), absolute
  penetrations: 0,            // frames with a body part > TOUCH (1 cm) into the wall, rest and move: 0 (absolute, "nothing through the wall")
  safetyNet: 10,          // frames in which the safety net (wallSafe) stepped in, rest and move separately: at most baseline + 10 frames
  arrowImp: 2,           // (h) frames with something impossible: at most baseline + 2
  holdKey: 0.5,           // (d) body > 1 cm into a hold × duration (cm·s), seed 7: at most baseline + 0.5 (audit 2 step 1: since makeSpace is gone
                        //     the thigh rubs against a hand hold at rest, Erika/X Bot ±4.8 cm·s; do not let it get worse until the plan solves it)
};

// Known exceptions: explained and accepted (CLAUDE.md). `rowName` = exactly the text of the row, `acceptedValue` = the accepted
// value: as long as the row is not worse (now ≤ acceptedValue) it shows KNOWN instead of RED; worse → RED again.
export const BEKEND = [
  { rowName: 'Ninja: largest jump °', acceptedValue: 84, date: '2026-12-09',
    reasonText: 'Ninja s7 move 11: jam move (knee between wall and extreme range), safety net jumps over it; user decision A (leave it), to be solved with the refusal rule' },
  { rowName: 'Ninja: moves with flips', acceptedValue: 1, date: '2026-12-09',
    reasonText: 'same move as the 84° jump (Ninja s7 move 11), decision A' },
  { rowName: 'Erika: severity beyond extreme move', acceptedValue: 0.3, date: '2026-12-09',
    reasonText: '"never impossible": 0.1 → 0.3 accepted (CLAUDE.md "Nothing through the wall"); with the baseline of 2026-12-09, 0.3 is the baseline itself' },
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
      do { const t0 = performance.now(); c.update(DT, input, BUDGET); calls.push(performance.now() - t0); k++; } while (c.frameJob);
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
    let refused = null, done = 0;
    for (let i = 0; i < n; i++) {
      const [limb, hold, wait] = beta[i];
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
      done = i + 1;
      if (i === N30 - 1) h30 = H.hex;
      if (c.state !== 'climbing') break;
    }
    if (!h30) h30 = H.hex;
    const top = c.state === 'top';
    return {
      file, ms: Math.round(performance.now() - T0), partial: !full, moveList: beta.length, played: done, frameCount: frames, h30, hAll: H.hex,
      top, endState: c.state, refusals: refused, staminaLeft: r2(c.stamina),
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
  const m = { frameCount: 0, penetrations: 0, impossible: 0, safetyNet: 0, jumps: 0, jumpMax: 0, replanned: 0, hipShiftCm: 0 };
  let prev = null, prevHip = null, rot1 = null, rot2 = null, hipRef = null, hip0 = null;
  const onFrame = (phase, i) => {
    if (i < P.move) return;
    const { m: f, q } = PA.measure(c, prev, prevHip);
    prev = q; prevHip = { pos: f.hipPos, vel: f.hipVel };
    m.frameCount++;
    if (f.thruWall > TOUCH) m.penetrations++;
    if (f.rom.some((x) => x[2] === 2)) m.impossible++;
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
  if (wallParam === 'hall' || (typeof window !== 'undefined' && window.game?.isHall)) {
    const msg = `${fnName}() refused: this page is loaded with ?wall=hall (global wallShape is set to the hall blocks, which corrupts natural-wall tests). Open http://localhost:8123/ without ?wall=hall and run it there.`;
    say(msg);
    throw new Error(msg);
  }
}

// ---------- Full run ----------
export async function run({ seeds = SEEDS, files = [...ADULTS, 'stick'], audit = AUDIT_CHARS, selfSeeds = [7], compareTo = 'saved',
  resetCheck = true, arrows = true, tilt = true, hall = true, auditSeeds = AUDIT_SEEDS } = {}) {
  assertNotHall('R.run');
  const T0 = performance.now();
  const res = { version: VERSION, ua: navigator.userAgent, date: new Date().toISOString(), seeds };
  // (a)
  say('golden poses');
  const g = await AT.runAll();
  res.golden = { ok: g.ok, perCharacter: g.perCharacter };
  if (!g.ok) {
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
      const q = await playOne('ErikaArcher.glb', W[7], { maxMoves: N30, self: false });
      res.repeatRun = { firstRun: q.h30 };
    }
    // (b) (d) (e) (f)
    res.gameRuns = {};
    const allFirst = {};
    for (const seed of seeds) for (const f of files) {
      say(`playback ${short(f)} seed ${seed}`);
      const p = await playOne(f, W[seed], { self: selfSeeds.includes(seed) });
      (allFirst[f] ||= []).push(...(p._firstMs || []));
      delete p._firstMs;
      res.gameRuns[`${f}|${seed}`] = p;
    }
    if (res.repeatRun) res.repeatRun.later = res.gameRuns['ErikaArcher.glb|7'].h30;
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
      res.poseAuditRes[seed === 7 ? f : `${f}|${seed}`] = await auditOne(f, W[seed]);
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
        res.reset[f] = await resetOne(f, W[7], used.h30);
      }
    }
    // (h)
    if (W[ARROW.seed] && arrows) {
      say(`arrows during move ${ARROW.move} (${short(ARROW.file)} seed ${ARROW.seed})`);
      await pause();
      res.arrow = await arrowsOne(W[ARROW.seed]);
    }
  } finally {
    for (const w of Object.values(W)) w.dispose();
  }
  // (i)
  if (tilt) {
    say('tilt test');
    await pause();
    const t = await TT.run({ maxMoves: TILT_MOVES });
    res.tiltRow = t.rows.map((r) => ({ ...r, maxM: +r.maxM.toExponential(2) }));
  }
  // (j)
  if (hall) {
    const TJ = performance.now();
    res.hall = await HR.run({ say });
    res.hall.s = Math.round((performance.now() - TJ) / 1000);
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
export function baseline() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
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

// ---------- Compare: one line per row ----------
// status: GREEN / RED (limit exceeded) / KNOWN (red, but explained and not worse than in KNOWN) / INFO (measuring
// only) / NEW (no baseline). `val` = number that KNOWN compares with (default `curVal`).
export function compare(cur, base) {
  const rows = [];
  const row = (rowGroup, rowName, baseVal, curVal, threshold, status, val = curVal) => {
    const r = { rowGroup, rowName, baseVal: baseVal ?? '–', curVal, threshold: threshold ?? '', status };
    const k = status === 'RED' && known(rowName);
    if (k && typeof val === 'number' && val <= k.acceptedValue + 1e-9) Object.assign(r, { status: 'KNOWN', reasonText: `${k.reasonText} (${k.date}, accepted ≤ ${k.acceptedValue})` });
    rows.push(r);
  };
  const sameUA = base && base.ua === cur.ua;
  const uaWarn = base && !sameUA ? 'baseline from another browser (version): traces compared anyway – RED may then be caused by the browser' : null;
  // (a)
  row('a golden', 'golden poses 5 adults', base?.golden && Object.values(base.golden.perCharacter).join(' '),
    Object.values(cur.golden.perCharacter).join(' '), 'all ok', cur.golden.ok ? 'GREEN' : 'RED');
  if (cur.stop) { row('a golden', 'STOP', '', 'rest not measured', '', 'RED'); return rows; }
  // quick variant
  if (cur.quickRun) {
    const b = base?.gameRuns?.['ErikaArcher.glb|7'];
    const st = !b ? 'NEW' : b.h30 === cur.quickTrace.h30 ? 'GREEN' : 'RED';
    if (uaWarn) row('b trace', 'note', '', uaWarn, '', 'INFO');
    row('b trace', 'Erika seed 7, 30 moves', b?.h30, cur.quickTrace.h30, 'identical', st);
    return rows;
  }
  // repeatable
  if (cur.repeatRun) row('b trace', 'repeatable (Erika s7, played 2×)', cur.repeatRun.firstRun, cur.repeatRun.later, 'identical',
    cur.repeatRun.firstRun === cur.repeatRun.later ? 'GREEN' : 'RED');
  // (b)
  if (uaWarn) row('b trace', 'note', base.ua, uaWarn, '', 'INFO');
  for (const [k, p] of Object.entries(cur.gameRuns)) {
    if (!p.h30) continue;
    const [f, seed] = k.split('|'), b = base?.gameRuns?.[k];
    const st = !b ? 'NEW' : b.h30 === p.h30 && b.hAll === p.hAll ? 'GREEN' : 'RED';
    row('b trace', `${short(f)} seed ${seed} (30 moves / whole way, ${p.played} z.)`, b && `${b.h30} / ${b.hAll}`, `${p.h30} / ${p.hAll}`, 'identical', st);
  }
  // (c)
  for (const [key, m] of Object.entries(cur.poseAuditRes || {})) {
    const [f, seed] = key.split('|'), b = base?.poseAuditRes?.[key], who = short(f) + (seed ? ` s${seed}` : '');
    const rel = (rowName, k, d) => {
      const isNew = b?.[k] == null; // (check that did not exist yet at the time of the baseline)
      const ok = isNew || m[k] <= b[k] + d + 1e-9;
      row('c audit', `${who}: ${rowName}`, b?.[k], m[k], `≤ base + ${d}`, isNew ? 'NEW' : ok ? 'GREEN' : 'RED');
    };
    const abs = (rowName, k, lim, cmp = (x) => x <= lim) => row('c audit', `${who}: ${rowName}`, b?.[k], m[k], `≤ ${lim}`, cmp(m[k]) ? 'GREEN' : 'RED');
    row('c audit', `${who}: golden in audit`, b?.golden, m.golden, 'all ok', /^(\d+)\/\1$/.test(m.golden) ? 'GREEN' : 'RED');
    rel('impossible rest %', 'impRest', THRESHOLDS.impossible);
    rel('impossible move %', 'impMove', THRESHOLDS.impossible);
    rel('severity beyond extreme rest', 'beyondLimitRest', THRESHOLDS.severityLimit);
    rel('severity beyond extreme move', 'beyondLimitMove', THRESHOLDS.severityLimit);
    rel(`stances impossible (of ${m.stanceStats})`, 'stancesImp', THRESHOLDS.stancesImp);
    rel('real jumps', 'jumps', THRESHOLDS.jumps);
    abs('largest jump °', 'jumpMax', THRESHOLDS.jumpMax);
    abs('moves with flips', 'flipCount', THRESHOLDS.flipCount);
    abs('pelvis max °/s', 'pelvisMax', THRESHOLDS.pelvis);
    for (const [rowName, k] of [['through wall', 'throughWall'], ['knee in wall', 'kneeInWall'], ['through hold', 'throughHold'],
      ['leg through leg', 'legThroughLeg'], ['forearm through thigh', 'forearmThroughThigh']]) {
      rel(`${rowName} rest %`, k + 'Rest', THRESHOLDS.collision);
      rel(`${rowName} move %`, k + 'Move', THRESHOLDS.collision);
    }
    abs('wall penetration rest (frames > 1 cm)', 'penetrationRest', THRESHOLDS.penetrations);
    abs('wall penetration move (frames > 1 cm)', 'penetrationMove', THRESHOLDS.penetrations);
    row('c audit', `${who}: penetration cm·s / deepest cm`, b && `${b.penetrationCms} / ${b.penetrationDeepCm}`, `${m.penetrationCms} / ${m.penetrationDeepCm}`, 'measure', 'INFO');
    rel('safety net rest (frames)', 'safetyNetRest', THRESHOLDS.safetyNet);
    rel('safety net move (frames)', 'safetyNetMove', THRESHOLDS.safetyNet);
    row('c audit', `${who}: safety net without free stance within range`, b && b.safetyNetLimitRest != null ? `${b.safetyNetLimitRest}/${b.safetyNetLimitMove}` : null, `${m.safetyNetLimitRest}/${m.safetyNetLimitMove}`, 'measure', 'INFO');
  }
  // (e)
  const sp = Object.values(cur.gameRuns);
  for (const f of MUST_TOP) {
    const mine = SEEDS.map((s) => cur.gameRuns[`${f}|${s}`]).filter(Boolean);
    if (!mine.length) continue;
    const miss = mine.filter((p) => !p.top);
    row('e playback', `${short(f)} reaches the top (seeds ${cur.seeds.join('/')})`, '', miss.length ? `NOT: ${miss.map((p) => `${p.endState} after move ${p.played}`).join('; ')}` : `${mine.length}/${mine.length}`,
      'overall', miss.length ? 'RED' : 'GREEN');
  }
  const ref = sp.filter((p) => p.refusals);
  row('e playback', 'refused moves (everyone)', '', ref.length ? ref.map((p) => `${short(p.file)} move ${p.refusals.move} ${p.refusals.limbName}: ${p.refusals.reasonText}`).join('; ') : 0,
    '0', ref.length ? 'RED' : 'GREEN');
  // contact: end of the rest absolute ≤ 0.2 cm; 0.4 s after setting down ≤ 0.2 cm, or – where the baseline was already above that
  // (known: X Bot seed 7 ±1.2 cm, the pelvis is still turning then; Ninja ±0.3 cm) – not worse than the baseline + 0.05 cm
  for (const f of ADULTS) {
    const mine = Object.entries(cur.gameRuns).filter(([k]) => k.startsWith(f + '|'));
    if (!mine.length) continue;
    const worst = (list, key) => {
      let w = { cm: 0, whereList: '' };
      for (const [k, p] of list) for (const h of ['hand', 'foot']) if (p[key][h] > w.cm) w = { cm: p[key][h], whereList: `${h} s${k.split('|')[1]} move ${p[key].atWhere[h]}` };
      return w;
    };
    const bm = base && Object.entries(base.gameRuns || {}).filter(([k]) => k.startsWith(f + '|'));
    for (const [rowName, key, rel] of [['end rest', 'contactCm', false], ['0.4 s after placing', 'landCm', true]]) {
      const w = worst(mine, key), b = bm && bm.length ? worst(bm, key) : null;
      const lim = rel && b ? Math.max(THRESHOLDS.contactCm, b.cm + 0.05) : THRESHOLDS.contactCm;
      row('e playback', `${short(f)} contact cm, ${rowName}`, b && `${b.cm} (${b.whereList})`, `${w.cm} (${w.whereList})`,
        rel ? `≤ ${THRESHOLDS.contactCm} or ≤ base + 0.05` : `≤ ${THRESHOLDS.contactCm}`, w.cm <= lim + 1e-9 ? 'GREEN' : 'RED');
    }
  }
  // (d) measuring only
  for (const [k, p] of Object.entries(cur.gameRuns)) {
    if (!p.ownRange || !k.endsWith('|7')) continue;
    const e = p.ownRange, b = base?.gameRuns?.[k]?.ownRange, who = short(p.file);
    const fmt = (x) => x && `legs axis<3 ${x.overall.legsAx3}% (<6 ${x.overall.legsAx6}%), pen>2 ${x.overall.legsPen}% | rest ${x.rest.legsAx3}/${x.rest.legsPen}, move ${x.move.legsAx3}/${x.move.legsPen}, feet together ${x.together.legsAx3}/${x.together.legsPen} (${x.together.frameCount} b.)`;
    row('d new', `${who} s7: leg–leg`, fmt(b), fmt(e), 'measure', 'INFO');
    const fa = (x) => x && `forearm–thigh axis<3 ${x.overall.armThighAx3}%, pen>2 ${x.overall.armThighPen}%; forearm–forearm axis<3 ${x.overall.armArmAx3}%, pen>2 ${x.overall.armArmPen}%`;
    row('d new', `${who} s7: forearm`, fa(b), fa(e), 'measure', 'INFO');
    const wb = (x) => x && `wall ${x.wallCms} cm·s, hold ${x.holdCms} cm·s, deepest knee ${x.kneeMinCm.cm} cm (move ${x.kneeMinCm.move}), knee behind wall ${x.kneeBehindWallFrames} b.`;
    row('d new', `${who} s7: wall/hold`, wb(b), wb(e), 'measure', 'INFO');
    row('d new', `${who} s7: body in hold cm·s`, b?.holdCms, e.holdCms, `≤ base + ${THRESHOLDS.holdKey}`,
      b?.holdCms == null ? 'NEW' : e.holdCms <= b.holdCms + THRESHOLDS.holdKey + 1e-9 ? 'GREEN' : 'RED');
    if (e.penetrations) {
      const eb = (x) => x?.penetrations && `${x.penetrations.rest}/${x.penetrations.move} f. (deepest ${x.penetrationDeep.cm} cm ${x.penetrationDeep.bodyPart} move ${x.penetrationDeep.move}); safety net ${x.safetyNet.rest}/${x.safetyNet.move} (limit ${x.safetyNetLimit?.rest ?? '-'}/${x.safetyNetLimit?.move ?? '-'})`;
      row('d new', `${who} s7: wall penetration rest/move`, eb(b), eb(e), '0 / 0', e.penetrations.rest + e.penetrations.move <= THRESHOLDS.penetrations ? 'GREEN' : 'RED');
      for (const ph of ['rest', 'move']) {
        const baseVal = b?.safetyNet?.[ph];
        row('d new', `${who} s7: safety net ${ph} (frames)`, baseVal, e.safetyNet[ph], `≤ base + ${THRESHOLDS.safetyNet}`,
          baseVal == null ? 'NEW' : e.safetyNet[ph] <= baseVal + THRESHOLDS.safetyNet ? 'GREEN' : 'RED');
      }
    }
  }
  // (d) other safety nets (step a1): measuring only
  for (const [k, p] of Object.entries(cur.gameRuns || {})) {
    const a = p.ownRange?.otherSafetyNets;
    if (!a) continue;
    const f = k.split('|')[0], b = base?.gameRuns?.[k]?.ownRange?.otherSafetyNets;
    const txt = (x) => x && `push ${x.push.rest}/${x.push.move}, clavicle ${x.clavicleKey.rest}/${x.clavicleKey.move}, foot steeper ${x.steepened.rest}/${x.steepened.move}`;
    row('d new', `${short(f)} s7: other safety nets rest/move (frames)`, txt(b), txt(a), 'measure', 'INFO');
  }
  // (i) tilt test
  for (const r of cur.tiltRow || []) {
    row('i tilt', `${r.characterName} ${r.tiltName}: ${r.moveList} moves, bones rotated back`, '–',
      `max ${r.maxM} m, choices differing ${r.choicesDiffering}, frames ${r.frameCount.join('/')}`, `≤ ${TT.TOL} m, 0 choices`, r.ok ? 'GREEN' : 'RED');
  }
  // (j) test hall: INFO per problem (trace compared if the baseline has one), anchor = limit
  if (cur.hall) {
    for (const [k, r] of Object.entries(cur.hall.problems)) {
      const b = base?.hall?.problems?.[k];
      row('j hall', `${k.split('|')[1]} (${short(k.split('|')[0])}): trace ${r.hAll}${b ? (b.hAll === r.hAll ? ' = base' : ' ≠ base') : ''}`, b && HR.line(b), HR.line(r), 'info (before b–g)', 'INFO');
    }
    for (const a of cur.hall.anchor || []) {
      row('j hall', `ANCHOR ${a.problemId} (${short(a.file)}): plane z = 0 vs blocks of the hall`, '–',
        `${a.plane} / ${a.blocks}, ${a.moves} moves, ms ${a.msPlane} / ${a.msBlocks}`, 'same trace', a.same ? 'GREEN' : 'RED');
    }
    const sp = cur.hall.speed;
    if (sp) row('j hall', 'shape µs per call: dist / normal / segDist / depth (cone)', `plane ${Object.values(sp.plane).join(' / ')}`,
      `hall ${Object.values(sp.hall).join(' / ')}`, 'info', 'INFO');
    row('j hall', 'hall row s', base?.hall?.s, cur.hall.s, 'info', 'INFO');
  }
  // (g) reset = fresh
  for (const [f, r] of Object.entries(cur.reset || {})) {
    // value for KNOWN: 1 if the trace differs + number of bones that are not exactly equal (ulp)
    const ok = r.differing === 0 && r.ulp === 0 && r.sameTrace, txt = (x) => x && `${x.differing} bones differ > 1e-12 (${x.ulp ?? '–'} in the last decimal, max ${x.maxQ ?? '–'}), trace ${x.sameTrace ? 'same' : 'different'}`;
    row('g reset', `${short(f)}: reset = fresh`, txt(base?.reset?.[f]),
      `${txt(r)}${r.differing ? ` (max ${r.maxGraden}°, ${r.maxPosM} m; ${r.whichBones.join(', ')}…)` : ''}; trace fresh ${r.freshH30}${r.sameTrace ? '' : ` ≠ used ${r.reusedH30}`}`,
      'trace identical, everything exactly equal (ulp 0)', ok ? 'GREEN' : 'RED', (r.sameTrace ? 0 : 1) + r.ulp);
  }
  // (h) arrows during a move
  if (cur.arrow) {
    const p = cur.arrow, b = base?.arrow, who = `${short(ARROW.file)} s${ARROW.seed} move ${ARROW.move}`;
    row('h arrows', `${who}: replanned during the move`, b && `${b.replanned}× (hip target ${b.hipShiftCm} cm)`, `${p.replanned}× (hip target ${p.hipShiftCm} cm)`,
      '≥ 1 (otherwise it tests nothing)', p.replanned >= 1 && !p.refusals ? 'GREEN' : 'RED');
    row('h arrows', `${who}: wall penetration (frames)`, b?.penetrations, p.penetrations, `≤ ${THRESHOLDS.penetrations}`, p.penetrations <= THRESHOLDS.penetrations ? 'GREEN' : 'RED');
    const relP = (rowName, k, d) => row('h arrows', `${who}: ${rowName}`, b?.[k], p[k], `≤ base + ${d}`, b?.[k] == null ? 'NEW' : p[k] <= b[k] + d ? 'GREEN' : 'RED');
    relP(`impossible (frames of ${p.frameCount})`, 'impossible', THRESHOLDS.arrowImp);
    relP('real jumps', 'jumps', THRESHOLDS.jumps);
    row('h arrows', `${who}: largest jump °`, b?.jumpMax, p.jumpMax, `≤ ${THRESHOLDS.jumpMax}`, p.jumpMax <= THRESHOLDS.jumpMax ? 'GREEN' : 'RED');
    relP('safety net (frames)', 'safetyNet', THRESHOLDS.safetyNet);
    row('h arrows', `${who}: trace`, b?.trace, p.trace, 'identical', !b ? 'NEW' : b.trace === p.trace ? 'GREEN' : 'RED');
  }
  // (f) for info only
  for (const [f, t] of Object.entries(cur.firstFrame || {})) {
    const b = base?.firstFrame?.[f];
    row('f time', `${short(f)}: first frame of a move ms p50/p90/max`, b && `${b.p50}/${b.p90}/${b.max}`, `${t.p50}/${t.p90}/${t.max}`, 'info', 'INFO');
  }
  // longest call of update() (= longest frame for the body; target audit step 6: ≤ 33 ms) and how many frames the body
  // stood still while computing a new stance (per move: median / max)
  const per = {};
  for (const [k, p] of Object.entries(cur.gameRuns || {})) {
    if (!p.perCallMs) continue;
    const f = k.split('|')[0], o = (per[f] ||= { max: 0, p99: 0, wp50: 0, wmax: 0 });
    o.max = Math.max(o.max, p.perCallMs.max); o.p99 = Math.max(o.p99, p.perCallMs.p99);
    o.wp50 = Math.max(o.wp50, p.waitFramesAll.p50); o.wmax = Math.max(o.wmax, p.waitFramesAll.max); o.budget = p.perCallMs.budget;
  }
  for (const [f, o] of Object.entries(per)) {
    row('f time', `${short(f)}: longest call ms (p99 / max; budget ${o.budget}); wait frames per move p50/max`, '–',
      `${r2(o.p99)} / ${r2(o.max)}; ${o.wp50}/${o.wmax}`, 'goal ≤ 33 ms', 'INFO');
  }
  row('f time', 'wall build ms (seeds)', base?.wallBuildMs && JSON.stringify(base.wallBuildMs), JSON.stringify(cur.wallBuildMs), 'info', 'INFO');
  const sumMs = (sp) => sp && Math.round(Object.values(sp).reduce((a, p) => a + (p.ms || 0), 0) / 1000);
  row('f time', 'playback total s / audit s', base && `${sumMs(base.gameRuns)} / ${base.poseAuditS ?? '–'}`, `${sumMs(cur.gameRuns)} / ${cur.poseAuditS ?? '–'}`, 'info', 'INFO');
  row('f time', 'whole run s', base?.s, cur.s, 'info', 'INFO');
  return rows;
}

// Table as text (for a report): only RED, or everything
export function table(res = lastResult, { all = true } = {}) {
  const rows = (res?.rows || []).filter((r) => all || r.status === 'RED' || r.status === 'KNOWN');
  return rows.map((r) => `${r.status.padEnd(6)} | ${r.rowGroup} | ${r.rowName} | base ${r.baseVal} | now ${r.curVal} | ${r.threshold}${r.reasonText ? ' | ' + r.reasonText : ''}`).join('\n');
}
