// Pose check (yardstick for realism). In the console of the game:
//   const { audit } = await import('/tools/poseAudit.js'); await audit();
// Plays the computer climber's beta with the current character and counts per frame (30/s) how often
// the body does something a human does not (like to) do. Separately for "at rest" and "during a move".
import * as THREE from 'three';
import { wp, bodySegments, penetration, footVariant, footTargets } from '../src/rig.js';
import { TOUCH, wall as shape, env, gIsDown } from '../src/wallShape.js';
import { IDENT } from '../src/frame.js';
import { LIMBS, isHand } from '../src/rules.js';
import { TOL, jointCost, HIP_ROT_MID } from '../src/anatomy.js';
import { solveStance, TECH_YAW } from '../src/stance.js';
import { SIDE, segDist, segSeg } from '../src/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DEG = 180 / Math.PI;

// Direction in which the middle joint (elbow/knee) sticks out, perpendicular to the line start→end
function jointDir(a, b, c) {
  const axis = c.clone().sub(a);
  const len = axis.length();
  axis.normalize();
  const off = b.clone().sub(a);
  off.addScaledVector(axis, -off.dot(axis));
  return { dir: off.length() > 0.02 ? off.normalize() : null, axis, bend: off.length(), len };
}
const angleTo = (u, w) => Math.acos(Math.max(-1, Math.min(1, u.dot(w)))) * DEG;
// project u perpendicular to axis
const perp = (u, axis) => u.clone().addScaledVector(axis, -u.dot(axis)).normalize();
// Environment (step a1): height relative to gravity (G) and distance to the wall (shape); natural wall: p.y and p.z
const heightOf = (p) => (gIsDown() ? p.y : -p.dot(env.g));
const wallOf = (p) => shape.dist(p);


export function measure(c, prevQ, prevHip) {
  const B = c.B, out = {};
  const head = wp(B.body[2][0]), chest = wp(B.body[1][0]), hips = wp(B.hips);
  // Directions relative to the body (chest for the arms, pelvis for the legs), not relative to the wall: the body
  // can turn. Without an anatomical model: the wall (right = +x, up = +y, forward = -z).
  const Fw = c.standF || IDENT; // stance frame of the climber (wall axes)
  const wall = { r: Fw.u.clone(), u: Fw.v.clone(), f: Fw.n.clone().negate() };
  const T = c.anat ? c.anat.axes(c.anat.chest) : wall, P = c.anat ? c.anat.axes(B.hips) : wall;
  const inF = (F, x, y, z) => F.r.clone().multiplyScalar(x).addScaledVector(F.u, y).addScaledVector(F.f, z);
  // Arms: the elbow should point down and somewhat out/back (with arms overhead: sideways-back),
  // not up or towards the wall ("chicken wing"). Reference = (sideways 0.3, down 1, away from the wall 0.6).
  for (const n of ['lh', 'rh']) {
    const [s, e, w] = B[n].map(wp);
    const j = jointDir(s, e, w);
    out[n + 'Dir'] = j.dir; out[n + 'Axis'] = j.axis; // (step 5: turning speed and flipping of the elbow)
    if (j.dir) {
      const ref = perp(inF(T, SIDE[n] * 0.3, -1, -0.6).normalize(), j.axis);
      out[n + 'Elbow'] = angleTo(j.dir, ref); // 0 = natural, 90 = across, 180 = inverted
    }
    // Chicken wing as climbers know it: the elbow is the highest point of the arm and is above the shoulder
    out[n + 'Wing'] = heightOf(e) > heightOf(s) + 0.04 && heightOf(e) > heightOf(w) + 0.02 ? 1 : 0; // (G: highest point)
    out[n + 'ElbowWall'] = wallOf(e);            // elbow in the wall?
    out[n + 'HandHead'] = w.distanceTo(head);    // hand through the face?
    out[n + 'ArmTorso'] = Math.min(segDist(e, hips, head), segDist(w, hips, head)); // arm through the torso?
  }
  // Legs: the climber faces the wall, so anatomically a knee bends towards the wall; close to the wall
  // it turns outward (hip open). Wrong = knee pointing away from the wall (backwards) or inward.
  for (const n of ['lf', 'rf']) {
    const [h, k, f] = B[n].slice(0, 3).map(wp);
    const j = jointDir(h, k, f);
    out[n + 'Dir'] = j.dir; out[n + 'Axis'] = j.axis; // (step 5: turning speed and flipping of the knee)
    if (j.dir) {
      const fw = j.dir.dot(P.f), lat = j.dir.dot(P.r) * SIDE[n];
      out[n + 'KneeBack'] = fw < -0.35 ? 1 : 0;           // points backward (relative to the pelvis) = backwards
      out[n + 'KneeIn'] = lat < -0.3 ? 1 : 0;             // knee inward (knock-knees)
      out[n + 'KneeOut'] = Math.atan2(Math.abs(lat), fw) * DEG; // 0 = forward, 90 = flat sideways
      out[n + 'KneeBend'] = 1 - h.distanceTo(f) / (h.distanceTo(k) + k.distanceTo(f));
    }
    out[n + 'KneeWall'] = wallOf(k);
  }
  // Collisions: which body part sticks deepest into a hold or the wall (cm)
  const holds = game.wall.holds;
  let thruHold = 0, thruWall = 0, holdPart = '', wallPart = '';
  const partWall = {}, partHold = {}; // per body part (bodySegments name): deepest wall / hold depth this frame (m) – trend (step 0a)
  for (const [name, a, b, r, limb] of bodySegments(B)) {
    const l = limb && c.limbs[limb];
    const skip = l ? [l.hold, l.move && l.move.hold, l.move && l.move.fromHold].filter(Boolean) : null;
    const p = penetration(a, b, r, holds, skip);
    if (p.hold > thruHold) { thruHold = p.hold; holdPart = name; }
    if (p.wall > thruWall) { thruWall = p.wall; wallPart = name; }
    if (p.wall > (partWall[name] || 0)) partWall[name] = p.wall;
    if (p.hold > (partHold[name] || 0)) partHold[name] = p.hold;
  }
  out.partWall = partWall;
  out.partHold = partHold;
  out.thruHold = thruHold;
  out.thruWall = thruWall;
  out.holdPart = holdPart;
  out.wallPart = wallPart;
  // per-frame safety net (nothing through the wall): how many limbs took another knee/elbow position than planned this frame
  out.safety = c.safetyNow || 0;
  out.safetyFb = c.safetyFallback || 0; // of which without a position that is both free and within the human range
  // other safety nets (step a1: in the hall they step in more often and may not hide anything): body pushed off the wall (push, m),
  // clavicle shifted towards a hold (m), foot set steeper (number of feet)
  out.push = c.pushNow || 0;
  out.clav = c.clavNow || 0;
  out.steep = c.steepNow || 0;
  // Own body (audit step 5, C2): smallest axis distance (segment to segment) leg–leg (thigh, shin, foot), forearm–thigh,
  // forearm–forearm. Same measure as tools/regress.js (d). Two feet on one hold: separate (legs then normally touch).
  {
    const L = B.lf.map(wp), Rr = B.rf.map(wp), seg = (P) => [[P[0], P[1]], [P[1], P[2]], [P[2], P[3]]];
    const ls = seg(L), rs = seg(Rr);
    let leg = 9;
    for (const a of ls) for (const b of rs) leg = Math.min(leg, segSeg(a[0], a[1], b[0], b[1]));
    const fa = ['lh', 'rh'].map((n) => { const p = B[n].map(wp); return [p[1], p[2]]; });
    let armLeg = 9;
    for (const a of fa) for (const t of [[L[0], L[1]], [Rr[0], Rr[1]]]) armLeg = Math.min(armLeg, segSeg(a[0], a[1], t[0], t[1]));
    out.legAx = leg;
    out.feetShared = !!c.limbs.lf.hold && c.limbs.lf.hold === c.limbs.rf.hold;
    out.armLegAx = armLeg;
    out.armArmAx = segSeg(fa[0][0], fa[0][1], fa[1][0], fa[1][1]);
    // own body through itself, per pair of segment names (trend, step 0a): SELF_AX − axis distance (m) when the axes come closer than
    // SELF_AX – the same measure as the severity below and the counts legThroughLeg/forearmThroughThigh/forearms. (Not the overlap of
    // the sausages: the two thigh sausages always overlap near the pelvis, that is anatomy, not an error.)
    const LN = ['thigh', 'shin', 'foot'], selfPen = {};
    const add = (k, d) => { const p = SELF_AX - d; if (p > (selfPen[k] || 0)) selfPen[k] = p; };
    if (!out.feetShared) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) add([LN[i], LN[j]].sort().join('|'), segSeg(ls[i][0], ls[i][1], rs[j][0], rs[j][1]));
    for (const a of fa) for (const t of [[L[0], L[1]], [Rr[0], Rr[1]]]) add('forearm|thigh', segSeg(a[0], a[1], t[0], t[1]));
    add('forearm|forearm', out.armArmAx);
    out.selfPen = selfPen;
  }
  // Torso backward: angle of hip→chest relative to vertical, backward (away from the wall) positive
  // (away from the wall = stance frame n, vertical = gravity; natural wall: z and y)
  out.torsoLean = Fw.ident && gIsDown() ? Math.atan2(chest.z - hips.z, chest.y - hips.y) * DEG
    : Math.atan2(chest.clone().sub(hips).dot(Fw.n), heightOf(chest) - heightOf(hips)) * DEG;
  out.headWall = wallOf(head);
  out.chestWall = wallOf(chest);
  out.hipWall = wallOf(hips);
  // Popping: largest rotation of a bone since the previous frame (degrees)
  let pop = 0;
  const bones = [B.hips, B.body[1][0], ...B.lh, ...B.rh, ...B.lf.slice(0, 3), ...B.rf.slice(0, 3)];
  const q = bones.map((b) => b.getWorldQuaternion(new THREE.Quaternion()));
  let popBone = '';
  if (prevQ) q.forEach((x, i) => { const a = x.angleTo(prevQ[i]) * DEG; if (a > pop) { pop = a; popBone = bones[i].name; } });
  out.pop = pop;
  // Jolts: how far the hip moves in one frame, and how suddenly that velocity changes
  out.hipPos = hips.clone();
  if (prevHip && prevHip.pos) {
    const v = hips.clone().sub(prevHip.pos);
    out.hipVel = v;
    out.hipStep = v.length();
    out.hipJerk = prevHip.vel ? v.distanceTo(prevHip.vel) : 0;
  }
  out.popBone = popBone.replace('mixamorig', '');
  out.boneRot = prevQ ? q.map((x, i) => x.angleTo(prevQ[i]) * DEG) : null; // rotation per bone since the previous frame
  const Pr = Fw.dirToLocal(P.r); // (pelvis relative to the wall: in the stance frame)
  out.pelYaw = Math.atan2(-Pr.z, Pr.x) * DEG;
  // Joints outside the human range of motion (anatomical model, src/anatomy.js):
  // [name, degrees beyond norm, level 1 extreme / 2 impossible, degrees beyond extreme]
  out.ang = c.anat ? c.anat.angles() : null;
  out.rom = c.anat ? c.anat.violations(out.ang) : [];
  // Knee inward is only wrong if the joint model agrees: the hip rotates inward or adducts beyond the
  // norm. A drop knee (pelvis turned in, knee in/down, hip internal rotation within the range) is a normal
  // climbing technique; the old count (KneeIn, relative to the pelvis) counted that as wrong too (step 3b).
  for (const n of ['lf', 'rf']) {
    out[n + 'KneeInBad'] = !!out[n + 'KneeIn'] &&
      out.rom.some((x) => x[0] === `${n}.hip.internalRotation` || x[0] === `${n}.hip.adduction`);
  }
  // Legs with the foot on a hold: hip rotation (ISB) and ankle relative to the hip joint
  for (const n of ['lf', 'rf']) {
    out[n + 'OnHold'] = !!c.limbs[n].hold;
    out[n + 'AnkleAboveHip'] = heightOf(wp(B[n][2])) - heightOf(wp(B[n][0])); // > 0 = ankle above the hip joint (m, G)
    out[n + 'HipRot'] = out.ang ? out.ang[n].rot : 0;
  }
  // Severity: degrees beyond the norm resp. beyond extreme × weight, per cause; collision in cm × COLLISION_W
  const sev = { norm: {}, extremeLimit: {} };
  for (const k of CAUSES) { sev.norm[k] = 0; sev.extremeLimit[k] = 0; }
  for (const [name, over, , overU] of out.rom) {
    const joint = name.replace(/^(lh|rh|lf|rf)\./, '').split('.')[0];
    const cause = CAUSE[joint] || 'arm', w = (SEV_W[joint] || 1) * (name.endsWith('sideways') ? 2 : 1);
    sev.norm[cause] += w * over;
    if (overU > 0) sev.extremeLimit[cause] += w * overU;
  }
  sev.norm.collision = COLLISION_W * 100 * (Math.max(0, thruHold - 0.01) + Math.max(0, thruWall - 0.01) +
    ['lf', 'rf'].reduce((s, n) => s + Math.max(0, 0.04 - out[n + 'KneeWall']), 0) +
    // own body: axis closer than 3 cm (really through each other)
    (out.feetShared ? 0 : Math.max(0, SELF_AX - out.legAx)) + Math.max(0, SELF_AX - out.armLegAx) + Math.max(0, SELF_AX - out.armArmAx));
  out.sev = sev;
  return { m: out, q };
}
// Severity per cause. Weight per joint (degrees do not count equally everywhere for what you see): forearm, wrist and
// neck half; a knee/elbow that bends sideways double. Collision: 1 cm into a hold/wall or knee into the wall
// counts as COLLISION_W degrees.
const CAUSES = ['hip', 'knee', 'ankle', 'arm', 'backNeck', 'collision'];
const CAUSE = { hip: 'hip', knee: 'knee', ankle: 'ankle', shoulder: 'arm', elbow: 'arm', forearm: 'arm', wrist: 'arm', back: 'backNeck', neck: 'backNeck' };
const SEV_W = { forearm: 0.5, wrist: 0.5, neck: 0.5 };
const COLLISION_W = 5;
const SELF_AX = 0.03; // m: axis distance between two own limbs below which they really go through each other

// What counts as "wrong" (thresholds deliberately generous: only really strange things)
const CHECKS = {
  chickenWing: (m) => ['lh', 'rh'].some((n) => m[n + 'Wing']),
  elbowInWall: (m) => ['lh', 'rh'].some((n) => m[n + 'ElbowWall'] < 0.04),
  handThroughHead: (m) => ['lh', 'rh'].some((n) => m[n + 'HandHead'] < 0.13),
  armThroughTorso: (m) => ['lh', 'rh'].some((n) => m[n + 'ArmTorso'] < 0.07),
  kneeBackwards: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeBack'] && m[n + 'KneeBend'] > 0.05),
  frogExtreme: (m) => ['lf', 'rf'].every((n) => m[n + 'KneeOut'] > 85 && m[n + 'KneeBend'] > 0.2),
  // old count (knee points inward relative to the pelvis; also counts a drop knee), kept for comparisons
  kneeInward: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeIn'] && m[n + 'KneeBend'] > 0.1),
  // knee inward and the hip rotates/adducts beyond the norm (joint model): a real error, not a drop knee
  kneeInwardBad: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeInBad'] && m[n + 'KneeBend'] > 0.1),
  kneeInWall: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeWall'] < 0.04),
  bodyInWall: (m) => m.headWall < 0.1 || m.chestWall < 0.1 || m.hipWall < 0.12,
  popping: (m) => m.pop > 20, // > 600°/s
  bodyJolts: (m) => m.hipJerk > 0.012, // velocity changes > 0.36 m/s in one frame (1/30 s)
  throughHold: (m) => m.thruHold > 0.02,   // body part > 2 cm into a hold
  throughWall: (m) => m.thruWall > 0.02,    // body part > 2 cm into the wall
  // nothing through the wall (decision 2026-12-08): touching is allowed, a body part (sausage with its thickness) that is more than
  // TOUCH (1 cm indentation, wallShape.js) into the wall = error. Target 0.
  penetrationWall: (m) => m.thruWall > TOUCH,
  safetyNet: (m) => m.safety > 0,          // the per-frame safety net had to step in (counts: it may not hide anything)
  // own body (audit step 5): axis distance < 3 cm = really through each other (like tools/regress.js (d))
  legThroughLeg: (m) => !m.feetShared && m.legAx < SELF_AX,
  legThroughLegTogether: (m) => m.feetShared && m.legAx < SELF_AX, // two feet on one hold (separate: legs then normally touch)
  forearmThroughThigh: (m) => m.armLegAx < SELF_AX,
  forearms: (m) => m.armArmAx < SELF_AX,
  torsoBackward: (m) => m.torsoLean > 25,
  outOfRange: (m) => m.rom.length > 0,               // a joint > 5° beyond the norm (extreme or worse)
  impossible: (m) => m.rom.some((x) => x[2] === 2),    // a joint > 5° beyond extreme (no human can do this)
  // thigh rotated more than 100° about its axis (hip rotation according to ISB): knee points back/down
  thighTwisted: (m) => ['lf', 'rf'].some((n) => Math.abs(m[n + 'HipRot']) > 100),
  // ankle of a foot on a hold above the hip joint (game rule FOOT_ABOVE_HIP allows it)
  ankleAboveHip: (m) => ['lf', 'rf'].some((n) => m[n + 'OnHold'] && m[n + 'AnkleAboveHip'] > 0),
};

const charKey = () => game.charFile;

// Play the beta as in the game (same steps as replayBeta), without rendering. onFrame(phase, move, frameNo) after
// every frame; onStance(move) at the end of every rest phase (= a stance of the beta).
// timing (optional object): the longest move in clock time (ms, move + rest after it, incl. the measurements) – hard row of the
// regression test (step 0a: a move that takes far too long = a loop that hardly ends).
function play(c, beta, { dt, settle, maxMoves }, onFrame, onStance, timing = null) {
  const still = { x: 0, y: 0 };
  let f = 0;
  const step = (phase, i) => { c.update(dt, still); onFrame(phase, i, f++); };
  c.reset(game.wall.startFor(charKey()));
  for (let t = 0; t < 1; t += dt) step('rest', -1);
  const n = Math.min(beta.length, maxMoves);
  for (let i = 0; i < n; i++) {
    const [limb, hold, wait] = beta[i];
    const t0 = performance.now();
    if (!c.startMove(limb, hold).ok) break;
    for (let t = 0; c.limbs[limb].move && t < 5; t += dt) step('move', i);
    for (let t = 0; t < Math.max(wait ?? settle, settle); t += dt) step('rest', i);
    if (timing) { const ms = performance.now() - t0; if (ms > timing.moveMsMax) Object.assign(timing, { moveMsMax: Math.round(ms), moveMsAt: i }); }
    if (onStance) onStance(i);
    if (c.state !== 'climbing') break;
  }
  return f;
}

// names of the bones in measure() (boneRot), for jumpAt
const BONE_NAMES = ['pelvis', 'chest', 'lh.upper', 'lh.lower', 'lh.hand', 'rh.upper', 'rh.lower', 'rh.hand', 'lf.thigh', 'lf.shin', 'lf.foot', 'rf.thigh', 'rf.shin', 'rf.foot'];
const quant = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

export async function audit({ dt = 1 / 30, settle = 0.8, maxMoves = Infinity, worstN = 10 } = {}) {
  const c = game.climber;
  await c.loading;
  const key = charKey();
  const beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key));
  if (!beta || !c.B) return 'no beta or no real character';
  // 1. Golden poses first: is the joint model itself still right? (tools/anatomyTest.js)
  const AT = await import('./anatomyTest.js');
  const g = AT.run();
  const golden = { ok: `${g.ok}/${g.total}`, errorList: g.errorList };
  // 2. Play the beta and measure every frame
  const tally = { rest: { frames: 0 }, move: { frames: 0 } };
  for (const t of Object.values(tally)) for (const k of Object.keys(CHECKS)) t[k] = 0;
  const sevSum = {};
  for (const ph of ['rest', 'move']) sevSum[ph] = { norm: Object.fromEntries(CAUSES.map((k) => [k, 0])), extremeLimit: Object.fromEntries(CAUSES.map((k) => [k, 0])) };
  const worst = {}, popBones = {}, hitParts = {}, rom = {};
  const legs = { frames: 0, thigh100: 0, ankleAbove: 0 }, hipZ = [];
  const byMove = new Map(); // per move the worst frame (for the grid)
  // through the wall (0 tolerance): per phase frames, depth beyond TOUCH × duration (cm·s), deepest, which part, which moves
  const penetrations = {};
  for (const ph of ['rest', 'move']) penetrations[ph] = { frameCount: 0, cms: 0, deepestCm: 0, deepestMove: null, partList: {}, moveList: [], safetyNet: 0, safetyNetLimit: 0, push: 0, clavicleKey: 0, steepened: 0 };
  const stances = { n: 0, impossible: 0, extreme: 0, ownRange: 0, frog: 0, frogImp: 0, frogOwn: 0, whereList: [],
    // separately: stances with an ankle above the hip joint (game rule FOOT_ABOVE_HIP = step 4) and without
    highCount: 0, highImp: 0, lowImp: 0, lowWhere: [],
    // pelvis and spine (step 3): how often turned in / tilted, and the spine angles
    // switchSide = how often the pelvis (turned > 15°) turns to the other side relative to the previous turned stance
    pelvis: { turnedIn: 0, turned30: 0, atLimit: 0, switchSide: 0, tilted: 0, spineTwist: 0, spineLateral: 0, avgTurn: 0 } };
  let lastSide = 0;
  // foot variant per foot on a hold (end of rest phase); separately for a leg in frog position (hip beyond abduction)
  const foot = { overall: { toes: 0, inside: 0, outside: 0 }, frogLeg: { toes: 0, inside: 0, outside: 0 },
    // achieved? angle between the real foot (ankle → ball) and the desired direction of that variant; on the toes ~15–30° is
    // normal (foot set steeper so that the toes stay out of the wall, placeFoot)
    deviationAvg: { toes: 0, inside: 0, outside: 0 }, deviationOver30: { toes: 0, inside: 0, outside: 0 } };
  let prev = null, prevHip = null, last = null, lastF = 0;
  const stanceFrames = []; // frame number at the end of every rest phase (for a grid of stances)
  // Step 5 – movement: per move (move + rest after it) the highest turning speed of knee/elbow (around the line joint → wrist/
  // ankle) and of the pelvis (turn), flips (> 45° in one frame) or turn-backs (first ≥ 30° one way, then ≥ 30°
  // back) of a knee/elbow during the move, real jumps (a bone rotates > 15° in one frame and > 2× as much as in the
  // frame before and after: a spike, not a fast smooth movement), impossible frames during the move and in the rest after it.
  const perMoveStats = [];
  let zr = null, pelPrev = null;
  const sw = {}; // per limb: previous direction, accumulated rotation (+/−), largest excursion per side
  let rot2 = null, rot1 = null, jumps = 0, jumpMax = 0;
  const jumpAt = [];
  // Raw numbers for the trend of the regression test (step 0a, tools/regressTrend.js weights them with the mass fraction of the
  // segment, de Leva 1996): per joint degrees beyond the norm × duration (°·s, left and right together), per body part depth beyond
  // TOUCH into the wall / beyond 1 cm into a hold × duration (cm·s), per pair of own segments overlap × duration (cm·s), per bone the
  // degrees of real jumps; frame counts for the hard rows (impossible, wall/hold > TOUCH); safety nets per new transition plan.
  const trend = { degS: {}, wallCmS: {}, holdCmS: {}, selfCmS: {}, jumpDeg: {},
    frames: { rest: 0, move: 0 }, impossible: { rest: 0, move: 0 }, wallFrames: { rest: 0, move: 0 }, holdFrames: { rest: 0, move: 0 },
    holdDeep: { cm: 0, move: null, part: '' }, wallDeep: { cm: 0, move: null, part: '' }, impAt: [], impDeep: { deg: 0, move: null, joint: '' }, // (degrees beyond extreme)
    nets: { safety: 0, fallback: 0, push: 0, clavicle: 0, steeper: 0, plans: 0, triesDone: 0, tryStop: 0, jam: 0 } };
  let lastKp = null;
  const addTo = (o, k, x) => { if (x > 0) o[k] = (o[k] || 0) + x; };
  const onFrame = (phase, i, fno) => {
    const { m, q } = measure(c, prev, prevHip);
    {
      const T = trend;
      T.frames[phase]++;
      for (const [name, over] of m.rom) addTo(T.degS, name.replace(/^(lh|rh|lf|rf)\./, ''), over * dt);
      if (m.rom.some((x) => x[2] === 2)) { T.impossible[phase]++; if (T.impAt.length < 12 && !T.impAt.includes(i)) T.impAt.push(i); }
      for (const x of m.rom) if (x[2] === 2 && x[3] > T.impDeep.deg) T.impDeep = { deg: +x[3].toFixed(2), move: i, joint: x[0] };
      for (const [k, d] of Object.entries(m.partWall)) addTo(T.wallCmS, k, (d - TOUCH) * 100 * dt);
      for (const [k, d] of Object.entries(m.partHold)) addTo(T.holdCmS, k, (d - TOUCH) * 100 * dt);
      for (const [k, d] of Object.entries(m.selfPen)) addTo(T.selfCmS, k, d * 100 * dt);
      if (m.thruWall > TOUCH) { T.wallFrames[phase]++; if (100 * (m.thruWall - TOUCH) > T.wallDeep.cm) T.wallDeep = { cm: +(100 * (m.thruWall - TOUCH)).toFixed(2), move: i, part: m.wallPart }; }
      if (m.thruHold > TOUCH) { T.holdFrames[phase]++; if (100 * (m.thruHold - TOUCH) > T.holdDeep.cm) T.holdDeep = { cm: +(100 * (m.thruHold - TOUCH)).toFixed(2), move: i, part: m.holdPart }; }
      const N = T.nets;
      if (m.safety) N.safety++;
      if (m.safetyFb) N.fallback++;
      if (m.push > 0) N.push++;
      if (m.clav > 0.01) N.clavicle++;
      if (m.steep > 0) N.steeper++;
      const kp = c.keyPlan;
      if (kp && kp !== lastKp) { // a new transition plan (planKeys) – extra wall attempts and jams are counted once per plan
        lastKp = kp; N.plans++;
        N.triesDone += kp.wallTriesDone || 0;
        if (kp.wallTryStop) N.tryStop++;
        if (kp.jam > 0) N.jam++;
      }
    }
    lastF = fno;
    prev = q;
    prevHip = { pos: m.hipPos, vel: m.hipVel };
    last = m;
    if (i >= 0 && (!zr || zr.move !== i)) {
      zr = { move: i, limbName: beta[i][0], techBefore: perMoveStats.length ? perMoveStats[perMoveStats.length - 1].techAfter : '-', techAfter: '-',
        moveFrames: 0, moveImp: 0, restImp: 0, kneeMax: 0, elbowMax: 0, pelvisMax: 0, flipCount: 0, turnBack: 0 };
      perMoveStats.push(zr);
      for (const k of LIMBS) sw[k] = { d: null, acc: 0, hi: 0, lo: 0, flip: false, back: false };
    }
    if (zr) {
      const impCount = m.rom.some((x) => x[2] === 2);
      if (phase === 'move') { zr.moveFrames++; if (impCount) zr.moveImp++; } else if (impCount) zr.restImp++;
      zr.techAfter = c.stance ? c.stance.tech : '-';
      for (const k of LIMBS) {
        const d = m[k + 'Dir'], ax = m[k + 'Axis'], s = sw[k];
        if (d && s.d) {
          const a = s.d.angleTo(d) * DEG, sg = Math.sign(new THREE.Vector3().crossVectors(s.d, d).dot(ax)) || 1;
          if (isHand(k)) zr.elbowMax = Math.max(zr.elbowMax, a / dt); else zr.kneeMax = Math.max(zr.kneeMax, a / dt);
          if (phase === 'move') {
            if (a > 45) s.flip = true;
            s.acc += sg * a; s.hi = Math.max(s.hi, s.acc); s.lo = Math.min(s.lo, s.acc);
            if ((s.hi >= 30 && s.acc <= s.hi - 30) || (s.lo <= -30 && s.acc >= s.lo + 30)) s.back = true;
          }
        }
        s.d = d ? d.clone() : null;
      }
      zr.flipCount = LIMBS.filter((k) => sw[k].flip).length;
      zr.turnBack = LIMBS.filter((k) => sw[k].back).length;
      if (pelPrev != null) { let dy = Math.abs(m.pelYaw - pelPrev); if (dy > 180) dy = 360 - dy; zr.pelvisMax = Math.max(zr.pelvisMax, dy / dt); }
    }
    pelPrev = m.pelYaw;
    const r0 = m.boneRot;
    if (rot2 && rot1 && r0) rot1.forEach((x, b) => {
      if (x > 15 && x > 2 * Math.max(rot2[b], r0[b])) {
        jumps++; jumpMax = Math.max(jumpMax, x); if (jumpAt.length < 12) jumpAt.push(`${i}:${Math.round(x)}:${BONE_NAMES[b]}`);
        addTo(trend.jumpDeg, BONE_NAMES[b].replace(/^(lh|rh|lf|rf)\./, ''), x);
      }
    });
    rot2 = rot1; rot1 = r0;
    const t = tally[phase];
    t.frames++;
    if (m.pop > 20) popBones[m.popBone] = (popBones[m.popBone] || 0) + 1;
    if (m.thruHold > 0.02) hitParts[m.holdPart] = (hitParts[m.holdPart] || 0) + 1;
    if (m.safety) penetrations[phase].safetyNet++;
    if (m.safetyFb) penetrations[phase].safetyNetLimit++;
    if (m.push > 0) penetrations[phase].push++;           // (frames with: body pushed off the wall,
    if (m.clav > 0.01) penetrations[phase].clavicleKey++; //  clavicle shifted > 1 cm,
    if (m.steep > 0) penetrations[phase].steepened++;       //  a foot set steeper)
    if (m.thruWall > TOUCH) {
      const e = penetrations[phase], cm = (m.thruWall - TOUCH) * 100;
      e.frameCount++; e.cms += cm * dt;
      e.partList[m.wallPart] = (e.partList[m.wallPart] || 0) + 1;
      if (cm > e.deepestCm) { e.deepestCm = cm; e.deepestMove = i; }
      if (e.moveList.length < 12 && !e.moveList.includes(i)) e.moveList.push(i);
    }
    const seen = new Set(), seenU = new Set(); // left and right together: % of frames in which that joint goes too far
    for (const [name, over, level] of m.rom) {
      const k = name.replace(/^(lh|rh|lf|rf)\./, '');
      const r = rom[k] || (rom[k] = { rest: 0, move: 0, restBeyond: 0, moveBeyond: 0, max: 0, whereList: [] });
      if (!seen.has(k)) r[phase]++;
      seen.add(k);
      if (level === 2 && !seenU.has(k)) { r[phase + 'U']++; seenU.add(k); }
      if (over > r.max) r.max = over;
      if (r.whereList.length < 4 && !r.whereList.includes(i)) r.whereList.push(i);
    }
    for (const [k, f] of Object.entries(CHECKS)) {
      if (f(m)) {
        t[k]++;
        if (!worst[k]) worst[k] = [];
        if (worst[k].length < 6 && !worst[k].includes(i)) worst[k].push(i);
      }
    }
    for (const lvl of ['norm', 'extremeLimit']) for (const k of CAUSES) sevSum[phase][lvl][k] += m.sev[lvl][k] || 0;
    for (const n of ['lf', 'rf']) {
      if (!m[n + 'OnHold']) continue;
      legs.frames++;
      if (Math.abs(m[n + 'HipRot']) > 100) legs.thigh100++;
      if (m[n + 'AnkleAboveHip'] > 0) legs.ankleAbove++;
    }
    hipZ.push(m.hipWall);
    // score for "worst frame": beyond extreme counts 3× as heavily as beyond the norm
    const score = CAUSES.reduce((s, k) => s + (m.sev.norm[k] || 0) + 3 * (m.sev.extremeLimit[k] || 0), 0);
    const b = byMove.get(i);
    if (!b || score > b.score) {
      const top = [...m.rom].sort((x, y) => (y[3] > 0 ? 100 + y[3] : y[1]) - (x[3] > 0 ? 100 + x[3] : x[1])).slice(0, 3)
        .map(([nm, o, l]) => `${nm} +${Math.round(o)}${l === 2 ? '!' : ''}`);
      if (m.sev.norm.collision > 0) top.push(`collision ${(m.sev.norm.collision / COLLISION_W).toFixed(1)} cm`);
      byMove.set(i, { f: fno, move: i, phaseName: phase, score: Math.round(score), whyText: top.join(', ') });
    }
  };
  // 3. Per stance (end of every rest phase): which verdict does the pose get? = gap rules ↔ body
  // Beyond the OWN range of this character (flexibility L): limit = norm + (L − 1)·(extreme − norm); with
  // [over, overU] = degrees beyond norm/extreme, (extreme − norm) = over − overU.
  const L = c.anat ? c.anat.flexibility : 1;
  const beyondOwn = (x) => x[1] > (x[1] - x[3]) * (L - 1) + TOL;
  const onStance = (i) => {
    if (!last) return;
    stanceFrames[i] = lastF;
    stances.n++;
    const lvl = Math.max(0, ...last.rom.map((x) => x[2]));
    if (lvl === 2) { stances.impossible++; if (stances.whereList.length < 12) stances.whereList.push(i); }
    if (lvl >= 1) stances.extreme++;
    if (last.rom.some(beyondOwn)) stances.ownRange++;
    const high = ['lf', 'rf'].some((n) => last[n + 'OnHold'] && last[n + 'AnkleAboveHip'] > 0);
    if (high) { stances.highCount++; if (lvl === 2) stances.highImp++; }
    else if (lvl === 2) { stances.lowImp++; if (stances.lowWhere.length < 16) stances.lowWhere.push(i); }
    if (c.anat) {
      // pelvis relative to the wall: turn (about vertical) and sideways tilt; spine relative to the pelvis
      const Pr = (c.standF || IDENT).dirToLocal(c.anat.axes(c.B.hips).r); // (stance frame)
      const yaw = Math.atan2(-Pr.z, Pr.x) * DEG, roll = Math.asin(Math.max(-1, Math.min(1, Pr.y))) * DEG;
      // Turned in = more than 15° + 0.5° (step 5b): the technique "frontal" may turn up to exactly 15° (stance.js TECH.front)
      // and the solver lands on exactly that in ~1/3 of the stances; without a margin rounding noise decided whether such a stance
      // counted as turned in (same beta: 41 / 54 / 62% on repetition). At the limit is counted separately.
      if (Math.abs(yaw) > 15.5) stances.pelvis.turnedIn++;
      else if (Math.abs(yaw) >= 14.5) stances.pelvis.atLimit++;
      if (Math.abs(yaw) > 30) stances.pelvis.turned30++;
      stances.pelvis.avgTurn += Math.abs(yaw);
      const side = Math.abs(yaw) > 15.5 ? Math.sign(yaw) : 0;
      if (side) { if (lastSide && side !== lastSide) stances.pelvis.switchSide++; lastSide = side; }
      if (Math.abs(roll) > 10) stances.pelvis.tilted++;
      if (last.ang && Math.abs(last.ang.spine.rot) > 10) stances.pelvis.spineTwist++;
      if (last.ang && Math.abs(last.ang.spine.lat) > 10) stances.pelvis.spineLateral++;
    }
    // frog position = hip flexed and far abducted (abduction beyond the norm)
    const frog = last.rom.filter((x) => x[0].endsWith('hip.abduction'));
    if (frog.length) {
      stances.frog++;
      if (frog.some((x) => x[2] === 2)) stances.frogImp++;
      if (frog.some(beyondOwn)) stances.frogOwn++;
    }
    for (const n of ['lf', 'rf']) {
      if (!c.limbs[n].hold || !c.footPsi) continue;
      const psi = c.footPsi(n), v = footVariant(psi);
      foot.overall[v]++;
      if (frog.some((x) => x[0] === n + '.hip.abduction')) foot.frogLeg[v]++;
      const ft = footTargets(c.limbs[n].hold, SIDE[n], !!c.footVar[n]?.shared, psi, c.footSize);
      const miss = wp(c.B[n][3]).sub(wp(c.B[n][2])).angleTo(ft.toe.sub(ft.ankle)) * DEG;
      foot.deviationAvg[v] += miss;
      if (miss > 30) foot.deviationOver30[v]++;
    }
  };
  const timing = { moveMsMax: 0, moveMsAt: null };
  const frames = play(c, beta, { dt, settle, maxMoves }, onFrame, onStance, timing);
  Object.assign(trend, timing);
  for (const v of Object.keys(foot.overall)) foot.deviationAvg[v] = Math.round(foot.deviationAvg[v] / Math.max(foot.overall[v], 1));
  const pct = (t) => Object.fromEntries(Object.keys(CHECKS).map((k) => [k, +(100 * t[k] / Math.max(t.frames, 1)).toFixed(1)]));
  // per joint: % of frames beyond the norm (rest/move), of which beyond extreme, worst degrees, example moves
  const fr = (ph) => Math.max(tally[ph].frames, 1);
  const ranges = Object.fromEntries(Object.entries(rom).sort((a, b) => (b[1].rest + b[1].move) - (a[1].rest + a[1].move)).map(([k, r]) =>
    [k, `${(100 * r.rest / fr('rest')).toFixed(1)}/${(100 * r.move / fr('move')).toFixed(1)}% (impossible ${(100 * r.restBeyond / fr('rest')).toFixed(1)}/${(100 * r.moveBeyond / fr('move')).toFixed(1)}%) max +${r.max.toFixed(0)}° (move ${r.whereList.join(',')})`]));
  // severity: average per frame, per cause
  const severity = {};
  for (const ph of ['rest', 'move']) {
    severity[ph] = {};
    for (const lvl of ['norm', 'extremeLimit']) {
      const o = Object.fromEntries(CAUSES.map((k) => [k, +(sevSum[ph][lvl][k] / fr(ph)).toFixed(1)]));
      o.total = +CAUSES.reduce((s, k) => s + o[k], 0).toFixed(1);
      if (lvl === 'extremeLimit') delete o.collision;
      severity[ph][lvl] = o;
    }
  }
  const worstMoments = [...byMove.values()].sort((a, b) => b.score - a.score).slice(0, worstN);
  // movement (step 5): summary over the moves
  const zq = (k) => { const xs = perMoveStats.map((z) => z[k]); return `${Math.round(quant(xs, 0.5))}/${Math.round(quant(xs, 0.9))}/${Math.round(Math.max(0, ...xs))}`; };
  const movement = {
    moveList: perMoveStats.length, jumps, jumpMax: Math.round(jumpMax), jumpAt,
    // °/s median/p90/max over the moves (highest per move)
    kneeMax: zq('kneeMax'), elbowMax: zq('elbowMax'), pelvisMax: zq('pelvisMax'),
    movesWithFlip: perMoveStats.filter((z) => z.flipCount).length, movesWithTurnBack: perMoveStats.filter((z) => z.turnBack).length,
    movesWithImpossible: perMoveStats.filter((z) => z.moveImp).length, techSwitches: perMoveStats.filter((z) => z.techBefore !== z.techAfter).length,
    impossibleOnTechSwitch: perMoveStats.filter((z) => z.techBefore !== z.techAfter).reduce((s, z) => s + z.moveImp, 0),
    impossibleWithoutSwitch: perMoveStats.filter((z) => z.techBefore === z.techAfter).reduce((s, z) => s + z.moveImp, 0),
    worstMoves: [...perMoveStats].sort((a, b) => (b.moveImp + b.restImp + 5 * b.flipCount) - (a.moveImp + a.restImp + 5 * a.flipCount)).slice(0, 8)
      .filter((z) => z.moveImp + z.restImp + z.flipCount > 0)
      .map((z) => `move ${z.move} ${z.limbName} ${z.techBefore}→${z.techAfter}: impossible ${z.moveImp}/${z.moveFrames} move, ${z.restImp} rest; flip ${z.flipCount}, back ${z.turnBack}`),
  };
  for (const e of Object.values(penetrations)) { e.cms = +e.cms.toFixed(2); e.deepestCm = +e.deepestCm.toFixed(2); }
  for (const k of ['degS', 'wallCmS', 'holdCmS', 'selfCmS', 'jumpDeg']) for (const [n, x] of Object.entries(trend[k])) trend[k][n] = +x.toFixed(3);
  return {
    characterName: key, golden, frameCount: frames, trend, rest: pct(tally.rest), move: pct(tally.move), severity, penetrations,
    stanceStats: { nTotal: stances.n, impossiblePct: +(100 * stances.impossible / Math.max(stances.n, 1)).toFixed(1),
      extremePct: +(100 * stances.extreme / Math.max(stances.n, 1)).toFixed(1), flexibility: L,
      beyondOwnPct: +(100 * stances.ownRange / Math.max(stances.n, 1)).toFixed(1),
      frog: `${stances.frog} (impossible ${stances.frogImp}, beyond own range ${stances.frogOwn})`,
      impossibleAt: stances.whereList,
      // target of step 3: stances WITHOUT an ankle above the hip joint (with = game rule, step 4)
      withoutHigh: { nTotal: stances.n - stances.highCount, impossible: stances.lowImp,
        impossiblePct: +(100 * stances.lowImp / Math.max(stances.n - stances.highCount, 1)).toFixed(1), atWhere: stances.lowWhere },
      withHigh: { nTotal: stances.highCount, impossible: stances.highImp },
      pelvis: { ...stances.pelvis, turnedPct: +(100 * stances.pelvis.turnedIn / Math.max(stances.n, 1)).toFixed(0),
        turned30Pct: +(100 * stances.pelvis.turned30 / Math.max(stances.n, 1)).toFixed(0),
        atLimitPct: +(100 * stances.pelvis.atLimit / Math.max(stances.n, 1)).toFixed(0),
        avgTurn: Math.round(stances.pelvis.avgTurn / Math.max(stances.n, 1)) } },
    footStance: foot,
    legs: { frameCount: legs.frames, thighTwistedPct: +(100 * legs.thigh100 / Math.max(legs.frames, 1)).toFixed(1),
      ankleAboveHipPct: +(100 * legs.ankleAbove / Math.max(legs.frames, 1)).toFixed(1) },
    hipWallCm: { p10: Math.round(100 * quant(hipZ, 0.1)), median: Math.round(100 * quant(hipZ, 0.5)), p90: Math.round(100 * quant(hipZ, 0.9)) },
    ranges, worstMoments, examples: worst, poppingBones: popBones, throughHoldPart: hitParts, stanceFrames, movement, perMoveStats,
  };
}

// Short summary of an audit (the numbers that step 3 follows up), rest/move where it is per frame
export function brief(r) {
  const s = r.stanceStats, rz = (k) => `${r.rest[k]}/${r.move[k]}`;
  return {
    impossibleWithoutHigh: `${s.withoutHigh.impossible}/${s.withoutHigh.nTotal} (${s.withoutHigh.impossiblePct}%)`,
    impossibleWithHigh: `${s.withHigh.impossible}/${s.withHigh.nTotal}`, stancesImpossible: s.impossiblePct, frog: s.frog,
    pelvis: s.pelvis, severityLimit: `${r.severity.rest.extremeLimit.total}/${r.severity.move.extremeLimit.total}`,
    severityNorm: `${r.severity.rest.norm.total}/${r.severity.move.norm.total}`,
    impossible: rz('impossible'), thighTwisted: rz('thighTwisted'), kneeInward: rz('kneeInward'),
    kneeInwardBad: rz('kneeInwardBad'),
    kneeBackwards: rz('kneeBackwards'), armThroughTorso: rz('armThroughTorso'), throughWall: rz('throughWall'),
    throughHold: rz('throughHold'), kneeInWall: rz('kneeInWall'), legThroughLeg: rz('legThroughLeg'), legThroughLegTogether: rz('legThroughLegTogether'),
    forearmThroughThigh: rz('forearmThroughThigh'), forearms: rz('forearms'), popping: rz('popping'), jolts: rz('bodyJolts'),
    penetrationWall: r.penetrations && `${r.penetrations.rest.frameCount}/${r.penetrations.move.frameCount} frames, ${r.penetrations.rest.cms}/${r.penetrations.move.cms} cm·s, deepest ${Math.max(r.penetrations.rest.deepestCm, r.penetrations.move.deepestCm)} cm`,
    safetyNet: r.penetrations && `${r.penetrations.rest.safetyNet}/${r.penetrations.move.safetyNet} frames (no free stance within range ${r.penetrations.rest.safetyNetLimit}/${r.penetrations.move.safetyNetLimit})`,
    otherSafetyNets: r.penetrations && `rest/move frames: push ${r.penetrations.rest.push}/${r.penetrations.move.push}, clavicle ${r.penetrations.rest.clavicleKey}/${r.penetrations.move.clavicleKey}, foot steeper ${r.penetrations.rest.steepened}/${r.penetrations.move.steepened}`,
    hipWallDist: r.hipWallCm, worstMoments: r.worstMoments.slice(0, 3).map((x) => `move ${x.move} ${x.phaseName} ${x.score}: ${x.whyText}`),
    movement: r.movement && { jumps: `${r.movement.jumps} (max ${r.movement.jumpMax}°)`, knee: r.movement.kneeMax, elbow: r.movement.elbowMax,
      pelvis: r.movement.pelvisMax, flipCount: r.movement.movesWithFlip, turnBack: r.movement.movesWithTurnBack, moveList: r.movement.moveList },
  };
}

// Save a measurement under a label (localStorage), to compare before/after later:
//   const { runAudit, compareAudits } = await import('/tools/poseAudit.js'); await runAudit('after');
export async function runAudit(tag, opts) {
  const r = await audit(opts);
  const all = JSON.parse(localStorage.getItem('audits') || '{}');
  const { rest, move, ranges, severity, stanceStats, footStance, legs, hipWallCm, worstMoments, golden, movement } = r;
  all[tag + ':' + r.characterName] = { rest, move, ranges, severity, stanceStats, footStance, legs, hipWallCm, worstMoments, golden: golden.ok, movement };
  localStorage.setItem('audits', JSON.stringify(all));
  return r;
}
// Table per check for two labels (e.g. 'before-step1' and 'after'), only what differs; severity and stances included
export function compareAudits(a, b, characterName = charKey()) {
  const all = JSON.parse(localStorage.getItem('audits') || '{}');
  const A = all[a + ':' + characterName], Bm = all[b + ':' + characterName];
  if (!A || !Bm) return 'measurement missing';
  const rows = {};
  for (const k of Object.keys(Bm.rest)) {
    const x = `${A.rest[k] ?? '-'}/${A.move[k] ?? '-'}`, y = `${Bm.rest[k]}/${Bm.move[k]}`;
    if (x !== y) rows[k] = `${x} → ${y}`;
  }
  if (A.severity && Bm.severity) {
    for (const lvl of ['norm', 'extremeLimit']) for (const k of [...CAUSES, 'total']) {
      if (Bm.severity.rest[lvl][k] === undefined) continue;
      const x = `${A.severity.rest[lvl][k]}/${A.severity.move[lvl][k]}`, y = `${Bm.severity.rest[lvl][k]}/${Bm.severity.move[lvl][k]}`;
      if (x !== y) rows[`severity ${lvl} ${k}`] = `${x} → ${y}`;
    }
  }
  for (const k of ['stanceStats', 'legs', 'hipWallCm', 'footStance']) if (A[k] && Bm[k]) rows[k] = `${JSON.stringify(A[k])} → ${JSON.stringify(Bm[k])}`;
  // per joint (range): only what differs, brief (rest/move % beyond norm)
  const brief = (s) => (s ? s.split(' (')[0] : '-');
  for (const k of new Set([...Object.keys(A.ranges || {}), ...Object.keys(Bm.ranges || {})])) {
    const x = brief(A.ranges?.[k]), y = brief(Bm.ranges?.[k]);
    if (x !== y) rows['ranges ' + k] = `${x} → ${y}`;
  }
  return rows;
}

// Grid with the worst frames (r = result of audit, or a saved measurement): plays the beta again and
// takes a snapshot at every chosen frame. Then saveSheet('name.png') to save it as a file.
export async function worstSheet(list, { title = '', cols = 5, view = 'side', dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber;
  await c.loading;
  const key = charKey(), beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key));
  const want = new Map(list.map((w, k) => [w.f, { ...w, rank: k + 1 }]));
  const cv = document.querySelector('#app canvas');
  const W = 360, H = 400, TOP = title ? 34 : 0, rows = Math.ceil(list.length / cols);
  let grid = document.getElementById('sheet');
  if (!grid) {
    grid = document.createElement('canvas');
    grid.id = 'sheet';
    grid.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#222;max-width:100vw;max-height:100vh';
    document.body.appendChild(grid);
  }
  grid.width = cols * W; grid.height = rows * H + TOP;
  const g = grid.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, grid.width, grid.height);
  if (title) { g.fillStyle = '#fff'; g.font = 'bold 22px sans-serif'; g.fillText(title, 10, 25); }
  game.overview(true); // do not let the camera follow
  const V = game.camera.position.constructor;
  const off = { front: new V(0.0, 0.35, 2.4), side: new V(1.5, 0.45, 2.1), close: new V(0.9, 0.5, 1.6) }[view];
  const wrap = (text, x, y, maxW, lh) => {
    let line = '';
    for (const word of text.split(' ')) {
      const t = line ? line + ' ' + word : word;
      if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = word; } else line = t;
    }
    if (line) g.fillText(line, x, y);
  };
  let slot = 0;
  play(c, beta, { dt, settle, maxMoves: Infinity }, (phase, i, fno) => {
    const w = want.get(fno);
    if (!w) return;
    const h = c.hip;
    game.camera.position.copy(h).add(off);
    game.controls.target.set(h.x, h.y + 0.2, 0.1);
    game.controls.update();
    game.render();
    const sw = cv.width, sh = cv.height, s = Math.min(sw / W, sh / H) * 0.7;
    const cw = W * s, ch = H * s, x0 = (w.rank - 1) % cols * W, y0 = TOP + Math.floor((w.rank - 1) / cols) * H;
    g.drawImage(cv, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x0, y0, W, H);
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x0, y0, W, 66);
    g.fillStyle = '#ff0'; g.font = 'bold 15px sans-serif';
    g.fillText(`#${w.rank} ${key.replace('.glb', '')} move ${w.move} (${w.phaseName}) severity ${w.score}`, x0 + 6, y0 + 18);
    g.fillStyle = '#fff'; g.font = '12px sans-serif';
    wrap(w.whyText || '', x0 + 6, y0 + 35, W - 12, 14);
    slot++;
  });
  game.overview(false);
  return `${slot}/${list.length} frames`;
}
// Film strip (step 5): per move `cols` moments from the start of the move to the landing (+ a frame of rest), with a fixed
// camera (from the hip at the start of the move), one row per setting of climber.fix (e.g. with/without look). Then
// saveSheet('name.png').   await PA.moveStrip([21, 34], { variants: [['without look', { look: false }], ['now', {}]] })
// (The former switches pelvis/front/keys/turnRate/feet no longer exist: comparing with steps 2–5 is only possible with
// an old commit.)
export async function moveStrip(moveList, { variants = [['now', {}]], cols = 8, title = '',
  view = 'side', dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber;
  await c.loading;
  const key = charKey(), beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key)), keep = { ...c.fix };
  const cv = document.querySelector('#app canvas');
  const W = 250, H = 300, TOP = 40, LEFT = 110, rows = moveList.length * variants.length;
  let grid = document.getElementById('sheet');
  if (!grid) {
    grid = document.createElement('canvas');
    grid.id = 'sheet';
    grid.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#222;max-width:100vw;max-height:100vh';
    document.body.appendChild(grid);
  }
  grid.width = LEFT + cols * W; grid.height = TOP + rows * H;
  const g = grid.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, grid.width, grid.height);
  g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif';
  g.fillText(title || `${key.replace('.glb', '')} – moves from start to landing`, 10, 26);
  game.overview(true);
  const V = game.camera.position.constructor;
  const off = { front: new V(0.0, 0.35, 2.4), side: new V(1.5, 0.45, 2.1), close: new V(0.9, 0.5, 1.6) }[view];
  const still = { x: 0, y: 0 }, want = new Set(moveList);
  const shoot = (row, col, label, cam) => {
    game.camera.position.copy(cam.pos);
    game.controls.target.copy(cam.target);
    game.controls.update();
    game.render();
    const sw = cv.width, sh = cv.height, sc = Math.min(sw / W, sh / H) * 0.62, cw = W * sc, ch = H * sc;
    const x0 = LEFT + col * W, y0 = TOP + row * H;
    g.drawImage(cv, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x0, y0, W, H);
    const bad = c.anat ? c.anat.violations(c.anat.angles()).filter((x) => x[2] === 2) : [];
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x0, y0, W, bad.length ? 34 : 18);
    g.fillStyle = '#ff0'; g.font = 'bold 12px sans-serif'; g.fillText(label, x0 + 4, y0 + 13);
    if (bad.length) { g.fillStyle = '#f66'; g.font = '11px sans-serif'; g.fillText('IMPOSSIBLE: ' + bad.map((x) => x[0]).join(', ').slice(0, 40), x0 + 4, y0 + 28); }
    g.strokeStyle = '#555'; g.strokeRect(x0 + 0.5, y0 + 0.5, W - 1, H - 1);
  };
  try {
    variants.forEach(([vname, fx], vi) => {
      Object.assign(c.fix, keep, fx);
      c.reset(game.wall.startFor(key));
      for (let t = 0; t < 1; t += dt) c.update(dt, still);
      const last = Math.max(...moveList);
      for (let i = 0; i <= Math.min(last, beta.length - 1); i++) {
        const [n, h, w] = beta[i];
        const techA = c.stance ? c.stance.tech : '-';
        if (!c.startMove(n, h).ok) break;
        if (want.has(i)) {
          const row = moveList.indexOf(i) * variants.length + vi, m = c.limbs[n].move;
          const nf = Math.ceil((m.prep0 + m.motion) / dt) + 1, at = new Set();
          for (let k = 0; k < cols - 1; k++) at.add(Math.round((k * (nf - 1)) / (cols - 2)));
          const hp = c.hip.clone(), cam = { pos: hp.clone().add(off), target: new V(hp.x, hp.y + 0.2, 0.1) };
          let f = 0, col = 0;
          for (let t = 0; c.limbs[n].move && t < 5; t += dt, f++) {
            c.update(dt, still);
            const mv = c.limbs[n].move;
            if (at.has(f) && col < cols - 1) shoot(row, col++, `${vname} · ${mv ? (mv.prep > 0 ? 'weight' : 'reach ' + Math.round(100 * mv.t) + '%') : 'landed'}`, cam);
          }
          if (col < cols - 1) shoot(row, col++, `${vname} · landed`, cam); // (short move: fewer frames than estimated)
          for (let t = 0; t < 0.4; t += dt) c.update(dt, still);
          shoot(row, cols - 1, `${vname} · rest`, cam);
          g.fillStyle = '#fff'; g.font = 'bold 13px sans-serif';
          const y = TOP + row * H + 20;
          g.fillText(`move ${i} (${n})`, 6, y); g.font = '12px sans-serif';
          g.fillText(vname, 6, y + 18);
          g.fillText(`${techA} →`, 6, y + 36); g.fillText(`${c.stance ? c.stance.tech : '-'}`, 6, y + 52);
          for (let t = 0; t < Math.max(w ?? settle, settle) - 0.4; t += dt) c.update(dt, still);
        } else {
          for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
          for (let t = 0; t < Math.max(w ?? settle, settle); t += dt) c.update(dt, still);
        }
        if (c.state !== 'climbing') break;
      }
    });
  } finally { Object.assign(c.fix, keep); game.overview(false); }
  return `${rows} rows × ${cols}`;
}
// Save the grid as PNG via a local helper (see the project notes): POST to 127.0.0.1:8125
export async function saveSheet(name, port = 8125) {
  const grid = document.getElementById('sheet');
  const blob = await new Promise((r) => grid.toBlob(r, 'image/png'));
  const res = await fetch(`http://127.0.0.1:${port}/save?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
  return res.text();
}
export const unsheet = () => document.getElementById('sheet')?.remove();

// Play the beta until right after move `upto` (or halfway through that move with mid = true), without rendering: to examine
// one moment (c.anat.angles(), c.anat.violations(), ...).
export function stepTo(upto, { mid = false, dt = 1 / 30 } = {}) {
  const c = game.climber, key = game.charFile;
  const beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key)), still = { x: 0, y: 0 };
  c.reset(game.wall.startFor(key));
  for (let t = 0; t < 1; t += dt) c.update(dt, still);
  for (let i = 0; i < Math.min(upto, beta.length); i++) {
    const [n, h, w] = beta[i];
    c.startMove(n, h);
    const last = mid && i === upto - 1;
    for (let t = 0; c.limbs[n].move && t < 5; t += dt) { if (last && c.limbs[n].move.t > 0.5) break; c.update(dt, still); }
    if (!last) for (let t = 0; t < Math.max(w ?? 0.8, 0.8); t += dt) c.update(dt, still);
  }
  return beta[upto - 1];
}
// ---------- Pelvis turned in or frontal? (step 3b) ----------
// Cost per leg joint as solveLeg computes it (anatomy.js), to see which joint makes a stance expensive
function legJointCosts(an, a) {
  const R = an.range('leg', a);
  return { hipFlexion: jointCost(a.flex, R.flex[0], R.flex[1], 50), hipAbduction: jointCost(a.abd, R.abd[0], R.abd[1], 10),
    hipRotation: jointCost(a.rot, R.rot[0], R.rot[1], HIP_ROT_MID), knee: jointCost(a.kflex, 0, R.kflex[1], 60) };
}
const r2 = (x) => +x.toFixed(2);
// Solve the same stance (same input as in the game) again without previous stance (no hysteresis, no
// turn-over cost): unconstrained, frontal only (|turn| ≤ 10°) and turned in only (≥ 15° left or right, the cheapest).
function probeStance(c, S, st) {
  const S0 = { ...S, prev: null };
  const unconstrained = solveStance(c, S0), front = solveStance(c, S0, { yawLim: [-10, 10] });
  const rin = solveStance(c, S0, { yawLim: TECH_YAW['right in'] }), lin = solveStance(c, S0, { yawLim: TECH_YAW['left in'] });
  const inn = rin.cost <= lin.cost ? rin : lin;
  const yaw = (x) => Math.round(x.par[3] / DEG_R);
  const legs = (x) => Object.fromEntries(Object.entries(x.legs || {}).map(([n, l]) =>
    [n, Object.fromEntries(Object.entries(legJointCosts(c.anat, l.angles)).map(([k, v]) => [k, r2(v)]))]));
  // cost items: frontal − turned in (> 0 = frontal more expensive because of that item)
  const parts = Object.fromEntries(Object.keys(front.parts).map((k) => [k, r2(front.parts[k] - inn.parts[k])]));
  const lf = legs(front), li = legs(inn), joints = {};
  for (const n of Object.keys(lf)) for (const k of Object.keys(lf[n])) joints[k] = r2((joints[k] || 0) + lf[n][k] - (li[n]?.[k] || 0));
  return { chosen: { yaw: yaw(st), tech: st.tech, cost: st.cost }, unconstrained: { yaw: yaw(unconstrained), cost: unconstrained.cost },
    frontal: { yaw: yaw(front), cost: front.cost, parts: front.parts, legs: lf },
    turnedInto: { yaw: yaw(inn), cost: inn.cost, parts: inn.parts, legs: li },
    diff: r2(front.cost - inn.cost), costItems: parts, jointList: joints };
}
const DEG_R = Math.PI / 180;
// Which stance (index of the move in the beta) does a solution belong to? The stance of move i is solved in the first
// frame of move i (startMove has happened, onFrame not yet) and possibly again during move i or the rest after it.
function tracker(c) {
  let cur = -1, phase = 'rest';
  return {
    onFrame: (ph, i) => { phase = ph; cur = i; },
    idx: () => (phase === 'rest' && LIMBS.some((n) => c.limbs[n].move) ? cur + 1 : cur),
  };
}

// All stances of the beta: why does turning in win? Summary + per stance (move = index in the beta, 0 = first move).
// Takes ~3× an audit (4 extra solutions per stance): start without waiting.
export async function diagnose({ dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber;
  await c.loading;
  const beta = (game.wall.betaFor(charKey()) || game.wall.pathFor?.(charKey()));
  const tr = tracker(c), per = new Map();
  c.stanceProbe = (S, st) => { if (S.holds.lf || S.holds.rf) per.set(tr.idx(), probeStance(c, S, st)); };
  try { play(c, beta, { dt, settle, maxMoves: Infinity }, tr.onFrame); }
  finally { c.stanceProbe = null; }
  const all = [...per.entries()].map(([move, d]) => ({ move, ...d }));
  const n = all.length, pct = (f) => Math.round((100 * all.filter(f).length) / Math.max(n, 1));
  const avg = (get) => r2(all.reduce((s, d) => s + get(d), 0) / Math.max(n, 1));
  const keys = (o) => Object.keys(o || {});
  const costItems = Object.fromEntries(keys(all[0]?.costItems).map((k) => [k, avg((d) => d.costItems[k])]));
  const jointList = Object.fromEntries(['hipFlexion', 'hipAbduction', 'hipRotation', 'knee'].map((k) => [k, avg((d) => d.jointList[k] || 0)]));
  const ds = all.map((d) => d.diff);
  return {
    stanceStats: n, flexibility: c.anat.flexibility,
    chosenTurnedPct: pct((d) => Math.abs(d.chosen.yaw) > 15), unconstrainedTurnedPct: pct((d) => Math.abs(d.unconstrained.yaw) > 15),
    // how often turned in is cheaper than frontal, and by how much
    turnedInCheaperPct: pct((d) => d.diff > 0), clearlyCheaperPct: pct((d) => d.diff > 1),
    diff: { p25: r2(quant(ds, 0.25)), median: r2(quant(ds, 0.5)), p75: r2(quant(ds, 0.75)) },
    // chosen turned in while frontal (without previous stance) is cheaper = hysteresis / turn-over cost
    sticky: pct((d) => Math.abs(d.chosen.yaw) > 15 && d.diff <= 0), prevWon: pct((d) => d.chosen.tech === 'previous'),
    frontalImpossible: pct((d) => d.frontal.parts.legs > 20), costItems, jointList, per: all };
}

// Grid of N random rest moments (fixed seed, same moments on every run; Megan: moves 5, 16, 25, 34, 37,
// 44, 58, 67, 75, 80, 93, 103), from behind and slightly above. Per tile: pelvis turn, hip–wall distance, tilt,
// technique, foot variant, high foot; with diag also frontal vs. turned in (cost without previous stance). Then
// saveSheet('name.png'). Returns the numbers per moment (same as on the tile).
export async function restSheet({ N = 12, seed = 20261204, cols = 4, title = '', diag = true, dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber;
  await c.loading;
  const key = charKey(), beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key));
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const chunk = beta.length / N, pick = [];
  for (let k = 0; k < N; k++) pick.push(Math.min(beta.length, Math.floor(k * chunk + rnd() * chunk) + 1));
  const cv = document.querySelector('#app canvas');
  const W = 360, H = 440, TOP = 50, rows = Math.ceil(N / cols);
  let grid = document.getElementById('sheet');
  if (!grid) {
    grid = document.createElement('canvas');
    grid.id = 'sheet';
    grid.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#222;max-width:100vw;max-height:100vh';
    document.body.appendChild(grid);
  }
  grid.width = cols * W; grid.height = rows * H + TOP;
  const g = grid.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, grid.width, grid.height);
  g.fillStyle = '#fff'; g.font = 'bold 22px sans-serif';
  g.fillText(title || `${key.replace('.glb', '')} – ${N} random rest moments`, 10, 25);
  g.font = '13px sans-serif';
  g.fillText('pelvis: how many degrees turned in (0 = facing the wall), hip–wall distance, technique chosen by the solver, foot stance left/right' +
    (diag ? '; cost frontal vs. turned in (without previous stance)' : ''), 10, 43);
  game.overview(true);
  const want = new Set(pick.map((z) => z - 1)), out = [];
  const tr = tracker(c), probes = new Map();
  if (diag) c.stanceProbe = (S, st) => { const i = tr.idx(); if (want.has(i) && (S.holds.lf || S.holds.rf)) probes.set(i, probeStance(c, S, st)); };
  let k = 0;
  try {
    play(c, beta, { dt, settle, maxMoves: Infinity }, tr.onFrame, (i) => {
      if (!want.has(i)) return;
      const h = c.hip, x = c.pel ? c.pel.x : [0, 0, 0.3, 0, 0];
      game.camera.position.set(h.x, h.y + 0.8, h.z + 2.2);
      game.controls.target.set(h.x, h.y + 0.1, 0.1);
      game.controls.update();
      game.render();
      const sw = cv.width, sh = cv.height, sc = Math.min(sw / W, sh / H) * 0.75, cw = W * sc, ch = H * sc;
      const x0 = (k % cols) * W, y0 = TOP + Math.floor(k / cols) * H;
      g.drawImage(cv, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x0, y0, W, H);
      const yaw = Math.round(x[3] / DEG_R), roll = Math.round(x[4] / DEG_R), z = Math.round(100 * x[2]);
      const feet = ['lf', 'rf'].map((n) => (c.limbs[n].hold && c.footPsi ? footVariant(c.footPsi(n)) : '–')).join('/');
      const high = ['lf', 'rf'].filter((n) => c.limbs[n].hold && heightOf(wp(c.B[n][2])) > heightOf(wp(c.B[n][0])));
      const d = probes.get(i);
      const row = { move: i + 1, yaw, z, roll, tech: c.stance?.tech, feetKey: feet, highCount: high, diag: d };
      out.push(row);
      const turn = Math.abs(yaw) < 5 ? 'straight' : `${Math.abs(yaw)}° turned in (${yaw > 0 ? 'right' : 'left'}hip to the wall)`;
      const lines = [`hip ${z} cm from the wall · tilt ${roll}° · technique: ${row.tech}`,
        `feet ${feet}${high.length ? ' · HIGH FOOT (' + high.join(',') + ')' : ''}`];
      if (d) {
        const top = Object.entries(d.costItems).filter(([, v]) => Math.abs(v) >= 0.3).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
          .slice(0, 2).map(([p, v]) => `${p} ${v > 0 ? '+' : ''}${v.toFixed(1)}`).join(', ');
        lines.push(`frontal ${d.frontal.cost.toFixed(1)} · in ${d.turnedInto.yaw}° ${d.turnedInto.cost.toFixed(1)}${top ? ' (' + top + ')' : ''}`);
      }
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(x0, y0, W, 20 + 15 * lines.length);
      g.fillStyle = '#ff0'; g.font = 'bold 14px sans-serif';
      g.fillText(`#${k + 1} move ${i + 1} (rest): ${turn}`, x0 + 5, y0 + 16);
      g.fillStyle = '#fff'; g.font = '12px sans-serif';
      lines.forEach((t, j) => g.fillText(t, x0 + 5, y0 + 32 + 15 * j));
      g.strokeStyle = '#555'; g.strokeRect(x0 + 0.5, y0 + 0.5, W - 1, H - 1);
      k++;
    });
  } finally { c.stanceProbe = null; game.overview(false); }
  return out;
}
// Per stance (index of the move): how many rest frames show something impossible, with the technique before → after and the leg angles
// (hip flexion/abduction/rotation, knee) that the solver per stance wanted vs. what the frame shows. To see whether the leg
// per frame does not reach the chosen stance (knee memory during transitions, step 5).
export function restReport({ dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber, key = charKey(), beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key)), still = { x: 0, y: 0 };
  const fmt = (a) => [a.flex, a.abd, a.rot, a.kflex].map(Math.round).join('/');
  const tech = (st) => (st ? `${st.tech} ${Math.round(st.par[3] / DEG_R)}°` : '-');
  c.reset(game.wall.startFor(key));
  for (let t = 0; t < 1; t += dt) c.update(dt, still);
  const out = [];
  let prev = null;
  for (let i = 0; i < beta.length; i++) {
    const [n, h, w] = beta[i];
    if (!c.startMove(n, h).ok) break;
    for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
    let bad = 0, frames = 0, worst = '';
    for (let t = 0; t < Math.max(w ?? settle, settle); t += dt) {
      c.update(dt, still);
      frames++;
      const v = c.anat.violations(c.anat.angles()).filter((x) => x[2] === 2);
      if (v.length) { bad++; worst = v.map((x) => `${x[0]} +${Math.round(x[3])}`).join(', '); }
    }
    const st = c.stance, ang = c.anat.angles();
    if (bad) {
      const legs = Object.entries(st?.legs || {}).map(([f, l]) => `${f} ${fmt(l.angles)} → ${fmt(ang[f])}`).join('; ');
      const high = ['lf', 'rf'].some((f) => c.limbs[f].hold && heightOf(wp(c.B[f][2])) > heightOf(wp(c.B[f][0])));
      out.push(`${i} ${n} ${bad}/${frames}${high ? ' HIGH' : ''} ${prev} → ${tech(st)} | ${worst} | ${legs}`);
    }
    prev = tech(st);
    if (c.state !== 'climbing') break;
  }
  return out;
}
// A/B: the same audit with two settings of climber.fix (clav, dqs, torso, look), saved under two labels.
//   await PA.abAudit(['pelvis-m3b', { front: false }], ['pelvis-3b', { front: true }])
export async function abAudit([tagA, fixA], [tagB, fixB], opts) {
  const c = game.climber, keep = { ...c.fix }, out = {};
  const short = (r) => {
    const k = brief(r), b = k.pelvis;
    return { turnedIn: `${b.turnedIn}/${r.stanceStats.nTotal} (${b.turnedPct}%), >30°: ${b.turned30Pct}%, switch ${b.switchSide}`,
      withoutHigh: k.impossibleWithoutHigh, withHigh: k.impossibleWithHigh, frog: k.frog, impossible: k.impossible,
      severityLimit: k.severityLimit, severityNorm: k.severityNorm, thighTwisted: k.thighTwisted, kneeBackwards: k.kneeBackwards,
      throughWall: k.throughWall, popping: k.popping, kneeInward: k.kneeInward, kneeInwardBad: k.kneeInwardBad,
      kneeInWall: k.kneeInWall, throughHold: k.throughHold, armThroughTorso: k.armThroughTorso,
      hipWallDist: `${k.hipWallDist.p10}/${k.hipWallDist.median}/${k.hipWallDist.p90}`, golden: r.golden.ok, movement: k.movement };
  };
  try {
    for (const [tag, fx] of [[tagA, fixA], [tagB, fixB]]) { Object.assign(c.fix, keep, fx); out[tag] = short(await runAudit(tag, opts)); }
  } finally { Object.assign(c.fix, keep); }
  return out;
}
