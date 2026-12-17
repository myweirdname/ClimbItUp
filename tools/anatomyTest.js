// Golden poses: known human poses with an EXPECTED verdict (normal / extreme but human /
// impossible) and the source or reason. The expectations were written down before the joint model (src/anatomy.js)
// judged them – otherwise you test the model against itself. A pose is put on the real skeleton with
// Anatomy.setFrame, described the way a human would describe it (direction of thigh/shin/upper arm/forearm in the
// frame of the pelvis or the chest), not in the angles of the model.
//
// In the console of the game:
//   const AT = await import('/tools/anatomyTest.js');
//   AT.run()            → current character: { ok, total, errorList, tableRows }
//   await AT.runAll()   → all adult characters (loads the models separately, does not touch the game)
//
// Coordinates: [sideways (outward), up, forward] relative to the pelvis (legs) or the chest (arms), for the
// right side; left is tested mirrored (both must get the expected verdict).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Anatomy, LIM } from '../src/anatomy.js';
import { findBones, rotateWorld } from '../src/rig.js';
import { SIDE } from '../src/util.js';

const D = Math.PI / 180;
const LEVEL = ['plain', 'extreme', 'impossible'];
export const ADULTS = ['Megan.glb', 'Sophie.glb', 'ErikaArcher.glb', 'Ninja.glb', 'XBot.glb'];

// thigh direction with clinical flexion/abduction (ISB: first flex in the sagittal plane, then sideways)
const fa = (flex, abd) => [Math.sin(abd * D), -Math.cos(abd * D) * Math.cos(flex * D), Math.cos(abd * D) * Math.sin(flex * D)];
// sitting (hip 90°, knee 90°): shin straight down, foot swung x° inward (external rotation) or outward (internal
// rotation) – exactly how a physiotherapist measures hip rotation while sitting (shin = goniometer arm)
const sitRot = (x) => [Math.sin(x * D), -Math.cos(x * D), 0];          // + = foot outward = internal rotation
// prone (hip 0°, knee 90°): shin points back (= ceiling), foot inward = external rotation
const proneRot = (x) => [Math.sin(x * D), 0, -Math.cos(x * D)];        // + = foot outward = internal rotation
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };

// leg: thigh = direction hip→knee; knee = knee flexion (shin bends back relative to the front of the thigh);
//      shank = direction knee→ankle (then the front of the thigh follows from the knee hinge); front = front of
//      the thigh (default as much "up/forward" as possible = no rotation); dorsi = ankle (+ = toes up).
// arm: upper = direction shoulder→elbow; forearm = elbow→wrist (then the front of the upper arm follows from the
//      elbow hinge); front = front of the upper arm for a straight arm.
export const POSES = [
  // ---------- Legs ----------
  { id: 'standing', limb: 'leg', expect: 'plain', why: 'anatomical neutral position',
    thigh: [0, -1, 0], knee: 0, front: [0, 0, 1] },
  { id: 'sitting, knees together', limb: 'leg', expect: 'plain', why: 'everyday; hip 90° < AAOS 120–128°, knee 90° < 135°',
    thigh: fa(90, 0), shank: [0, -1, 0] },
  { id: 'sitting, knees 45° apart', limb: 'leg', expect: 'plain', why: 'everyday sitting pose (analysis §1: currently wrongly "too far")',
    thigh: fa(90, 45), shank: [0, -1, 0] },
  { id: 'sitting external rotation 30°', limb: 'leg', expect: 'plain', why: 'Han et al. 2015 sitting ER 42 ± 8°; AAOS table 44 ± 8°',
    thigh: fa(90, 0), shank: sitRot(-30) },
  { id: 'sitting external rotation 55°', limb: 'leg', expect: 'extreme', why: 'above the mean 42–44°, below mean + 2 SD (~60°)',
    thigh: fa(90, 0), shank: sitRot(-55) },
  { id: 'sitting internal rotation 75°', limb: 'leg', expect: 'impossible', why: 'Han 2015 sitting IR 43 ± 8° → 75° is > +3 SD',
    thigh: fa(90, 0), shank: sitRot(75) },
  { id: 'prone external rotation 45°', limb: 'leg', expect: 'plain', why: 'Han 2015 prone ER 51 ± 11° (an extended hip rotates further outward than when sitting)',
    thigh: fa(0, 0), shank: proneRot(-45) },
  { id: 'sitting, shin straight up (thigh twisted 180°)', limb: 'leg', expect: 'impossible', why: 'knee would bend backwards; hip rotation far outside any range',
    thigh: fa(90, 0), shank: [0, 1, 0] },
  { id: 'frog: hip flexed 80°, 70° to the side, shin straight down', limb: 'leg', expect: 'extreme', why: 'climbing technique/frog stretch: flexible climbers and dancers, not the average adult',
    thigh: fa(80, 70), shank: [0, -1, 0] },
  { id: 'deep squat (hip 115°, knee 150°, ankle 35°)', limb: 'leg', expect: 'extreme', why: 'above the AAOS norm (knee 135°, ankle 20°), but an everyday resting pose worldwide; ankle under load up to 39° (Baumbach 2014)',
    thigh: fa(115, 20), knee: 150, dorsi: 35 },
  { id: 'knee to the chest (hip 120°, knee 130°)', limb: 'leg', expect: 'plain', why: 'AAOS table hip flexion 128 ± 7° (with bent knee)',
    thigh: fa(120, 10), knee: 130 },
  { id: 'straight leg 60° up', limb: 'leg', expect: 'plain', why: 'straight leg raise: Boyd & Villa 2012 57 ± 17°; textbooks 70–90°',
    thigh: fa(60, 0), knee: 0 },
  { id: 'straight leg 85° up', limb: 'leg', expect: 'extreme', why: 'straight leg raise well above average (hamstrings), flexible people reach it',
    thigh: fa(85, 0), knee: 0 },
  { id: 'straight leg 120° up ("karate kick")', limb: 'leg', expect: 'impossible', why: 'Boyd 2012: > +3.5 SD; only trained dancers/martial artists',
    thigh: fa(120, 0), knee: 0 },
  { id: 'drop knee: hip 45°, knee inward (internal rotation ~30°), knee 100°', limb: 'leg', expect: 'plain', why: 'climbing technique; internal rotation 30° < norm 42–47°',
    thigh: fa(45, 10), knee: 100, rot: 30 },
  { id: 'slab stance (15° slab): hip 25°, knee 30°, heel low (ankle 10°)', limb: 'leg', expect: 'plain',
    why: 'standing upright on the feet on a slab, weight above the feet, heels low (Wikipedia Slab climbing, REI); all well below AAOS hip 128°, knee 135°, ankle 20°',
    thigh: fa(25, 10), knee: 30, dorsi: 10 },
  { id: 'knee bent 50° sideways', limb: 'leg', expect: 'impossible', why: 'the knee is a hinge: a few degrees sideways at most',
    thigh: fa(90, 0), front: [0, 1, 0], shank: [Math.sin(50 * D), -Math.cos(50 * D), 0] },
  { id: 'straight knee, ankle 35° dorsiflexion', limb: 'leg', expect: 'impossible', why: 'calf muscle crosses the knee: under load 25° [22–28] (Baumbach 2014)',
    thigh: [0, -1, 0], knee: 0, front: [0, 0, 1], dorsi: 35 },
  // Foot variant (step 2). toe = direction of the toes in the horizontal plane of the pelvis (0 = straight forward/into the
  // wall, + = outward); shin and foot rotate together as favourably as possible (shin first, up to its norm).
  { id: 'frog on the inside of the foot (toes 70° outward, like the knee)', limb: 'leg', expect: 'extreme',
    why: 'same hip position as the frog above (abduction ~70° at 80° flexion = flexible climber); the foot follows the knee, so shin and foot are neutral',
    thigh: fa(80, 70), shank: [0, -1, 0], toe: 70 },
  { id: 'frog with the toes straight into the wall (knee 70° to the side)', limb: 'leg', expect: 'impossible',
    why: 'the foot must go ~70° inward relative to the knee: shin at most ~25° (norm, 35° extreme) + foot at most ~15–25° (ESTIMATE FOOT_YAW) = not enough',
    thigh: fa(80, 70), shank: [0, -1, 0], toe: 0 },
  // ---------- Arms ----------
  { id: 'arm along the body, elbow 90°', limb: 'arm', expect: 'plain', why: 'neutral position for rotation (clinical)',
    upper: [0, -1, 0], forearm: [0, 0, 1] },
  { id: 'arm to the side, forearm up (external rotation 90°)', limb: 'arm', expect: 'plain', why: 'L&H external rotation 90° with arm 90° to the side (throwing position)',
    upper: [1, 0, 0], forearm: [0, 1, 0] },
  { id: 'arm to the side, forearm rotated 150° backward', limb: 'arm', expect: 'impossible', why: 'far beyond external rotation 90° (L&H)',
    upper: [1, 0, 0], forearm: [0, 0.5, -0.866] },
  { id: 'hand behind the head, elbow to the side', limb: 'arm', expect: 'plain', why: 'everyday action (combing/washing hair)',
    upper: [0.87, 0.5, 0], forearm: unit([-0.85, 0.2, -0.45]) },
  { id: 'arm crossed 40° horizontally in front of the chest', limb: 'arm', expect: 'plain', why: 'horizontal adduction 45° (Norkin & White)',
    upper: [-0.643, 0, 0.766], front: [0, 1, 0] },
  { id: 'hand on the other shoulder', limb: 'arm', expect: 'plain', why: 'everyday action (washing the armpit)',
    upper: unit([-0.45, -0.2, 0.87]), forearm: unit([-0.6, 0.55, -0.58]) },
  { id: 'hand on the lower back (arm behind the back)', limb: 'arm', expect: 'plain', why: 'everyday action (tucking in a shirt)',
    upper: unit([0.15, -0.95, -0.27]), forearm: unit([-0.97, 0.1, -0.15]) },
  { id: 'arm straight up', limb: 'arm', expect: 'plain', why: 'elevation 180° (AAOS)',
    upper: [0, 1, 0], front: [0, 0, 1] },
  { id: 'arm 45° past vertical over the head', limb: 'arm', expect: 'impossible', why: 'elevation does not go beyond ~180° (AAOS); this is 225° without bending the back',
    upper: [-0.707, 0.707, 0], front: [0, 0, 1] },
  // ---------- Spine (chest relative to pelvis; step 3) ----------
  // The rotation is divided equally over the spine bones between pelvis and chest (Spine, Spine1, Spine2), about an
  // axis of the pelvis: rot = about the long axis (twisting the torso), lat = about the fore-aft axis (side bending),
  // flex = about the left-right axis (+ = forward). Left/right = both directions.
  // Sources: L&H (thoracolumbar) rotation 30°, lateral 25°, flexion 45°, extension 25°; Montgomery, Boocock & Hing (AUT):
  // seated torso rotation with the pelvis fixed ~40° (fixing = +3.3° = +9%, so ~37 → ~40°).
  { id: 'spine twisted 20° (pelvis straight)', limb: 'spine', expect: 'plain', why: 'below L&H 30° and ~40° measured with the pelvis fixed (Montgomery)',
    rot: 20 },
  { id: 'spine twisted 70° (pelvis straight)', limb: 'spine', expect: 'impossible', why: 'almost double the ~40° measured with the pelvis fixed (Montgomery); L&H 30°',
    rot: 70 },
  { id: 'spine bent 20° sideways', limb: 'spine', expect: 'plain', why: 'below L&H 25°',
    lat: 20 },
  { id: 'spine bent 50° sideways', limb: 'spine', expect: 'impossible', why: 'double L&H 25° (without tilting the pelvis)',
    lat: 50 },
  { id: 'spine bent 30° forward', limb: 'spine', expect: 'plain', why: 'below L&H 45° (flexion)',
    flex: 30 },
  { id: 'spine extended 10° (trunk upright over a pelvis tilted forward, slab)', limb: 'spine', expect: 'plain',
    why: 'below L&H 25° (extension); the upright slab stance of hall step b0 (pelvis ~10° forward, trunk upright)',
    flex: -10 },
];

const perp = (v, axis) => v.clone().addScaledVector(axis, -v.dot(axis)).normalize();

function poseLeg(an, B, n, p) {
  const s = SIDE[n], P = an.axes(B.hips), z = an.zero[n];
  const W = (v) => P.r.clone().multiplyScalar(s * v[0]).addScaledVector(P.u, v[1]).addScaledVector(P.f, v[2]).normalize();
  const d = W(p.thigh);
  let sd, at;
  if (p.shank) {
    sd = W(p.shank);
    at = p.front ? perp(W(p.front), d) : perp(sd, d).negate(); // hinge: shin bends back
  } else {
    // front of the thigh: turned along with the flexion in the sagittal plane (standing: forward, sitting: up),
    // optionally rotated p.rot° inward (front towards the midline = internal rotation)
    if (p.front) at = perp(W(p.front), d);
    else {
      const fl = Math.atan2(p.thigh[2], -p.thigh[1]);
      at = perp(W([0, Math.sin(fl), Math.cos(fl)]), d);
    }
    if (p.rot) {
      const med = P.r.clone().multiplyScalar(-s);
      const a1 = at.clone().applyAxisAngle(d, p.rot * D), a2 = at.clone().applyAxisAngle(d, -p.rot * D);
      at = a1.dot(med) > a2.dot(med) ? a1 : a2;
    }
    const k = (p.knee || 0) * D;
    sd = d.clone().multiplyScalar(Math.cos(k)).addScaledVector(at, -Math.sin(k)).normalize();
  }
  an.setFrame(B[n][0], d, at);
  const kf = Math.acos(Math.max(-1, Math.min(1, d.dot(sd))));
  const refS = kf < 1e-3 ? at.clone() : perp(at.clone().multiplyScalar(Math.cos(kf)).addScaledVector(d, Math.sin(kf)), sd);
  // Toes in a given direction (p.toe): how far must the foot turn inward relative to the shin (without shin
  // rotation)? First the shin rotates (up to its norm, at this knee flexion), the foot does the rest.
  let yaw = p.yaw || 0;
  if (p.toe !== undefined) {
    const medS = new THREE.Vector3().crossVectors(sd, refS).multiplyScalar(-s);
    const h = perp(W([Math.sin(p.toe * D), 0, Math.cos(p.toe * D)]), sd);
    const need = Math.atan2(h.dot(medS), h.dot(refS)) / D; // + = inward
    const k = Math.min(1, kf / D / 90); // the shin only rotates with the knee bent (like bounds)
    const kr = Math.max(-LIM.knee.er[0] * k, Math.min(LIM.knee.ir[0] * k, need));
    const r = kr * D;
    refS.copy(refS.clone().multiplyScalar(Math.cos(r)).addScaledVector(medS, Math.sin(r)));
    yaw = need - kr;
  }
  an.setFrame(B[n][1], sd, refS);
  // foot: relative to the zero position of this model (T-pose = standing upright = anatomically neutral)
  const sh = an.axes(B[n][1]), as = perp(sh.f, sd), med = perp(sh.r.clone().multiplyScalar(-s), sd);
  const ph = (z.dorsi + (p.dorsi || 0)) * D, ps = (z.fyaw + yaw) * D;
  const toe = sd.clone().multiplyScalar(Math.cos(ph))
    .addScaledVector(as.clone().multiplyScalar(Math.cos(ps)).addScaledVector(med, Math.sin(ps)), Math.sin(ph)).normalize();
  an.setFrame(B[n][2], toe, sh.r, 'r');
}

function poseArm(an, B, n, p) {
  const s = SIDE[n], T = an.axes(an.chest);
  const W = (v) => T.r.clone().multiplyScalar(s * v[0]).addScaledVector(T.u, v[1]).addScaledVector(T.f, v[2]).normalize();
  const h = W(p.upper);
  const a = p.forearm ? W(p.forearm) : h.clone();
  const ab = p.forearm ? perp(a, h) : perp(W(p.front), h); // the forearm bends towards the front of the upper arm
  an.setFrame(B[n][0], h, ab);
  const fl = Math.acos(Math.max(-1, Math.min(1, h.dot(a))));
  const thumb = fl < 1e-3 ? ab.clone() : perp(ab.clone().multiplyScalar(Math.cos(fl)).addScaledVector(h, -Math.sin(fl)), a);
  an.setFrame(B[n][1], a, thumb); // no pronation
  const hand = B[n][2];
  hand.quaternion.copy(B.bind.get(hand)); // wrist neutral
  hand.updateMatrixWorld(true);
}

// Spine: rotate the chest relative to the pelvis, divided equally over the spine bones (side 'r' / 'l' = both directions)
export function spineChain(an, B) {
  const chain = [];
  for (let b = an.chest; b && b !== B.hips; b = b.parent) chain.unshift(b);
  return chain;
}
function poseSpine(an, B, side, p) {
  const chain = spineChain(an, B);
  // from the T-pose (as the expectation was written), not on top of the spine as the game happened to set it:
  // otherwise the result depended on the last pose (after an audit 62–63/66, step 3b)
  const T0 = new Map(B.torso || []); // [bone, T-pose] of hip/spine/neck/head (findBones in rig.js)
  for (const b of chain) if (T0.has(b)) b.quaternion.copy(T0.get(b));
  B.hips.updateMatrixWorld(true);
  const P = an.axes(B.hips), s = side === 'r' ? 1 : -1;
  // forward = about the right axis such that "up" tilts forward (negative angle, see Anatomy.trunk)
  const parts = [[P.u, (p.rot || 0) * s], [P.f, (p.lat || 0) * s], [P.r, -(p.flex || 0)]];
  for (const [axis, deg] of parts) {
    if (!deg) continue;
    const q = new THREE.Quaternion().setFromAxisAngle(axis, (deg * D) / chain.length);
    for (const b of chain) rotateWorld(b, q);
  }
}

// Verdict of the model for one limb: 0 normal, 1 extreme, 2 impossible (old model without levels: 'outside')
function judge(an, n) {
  const v = an.violations().filter(([name]) => name.startsWith(n + '.'));
  if (!v.length) return { level: 0, v };
  const lv = v.some((x) => x[2] !== undefined) ? Math.max(...v.map((x) => x[2] || 1)) : -1;
  return { level: lv, v };
}

// All poses on one skeleton (B, an); the skeleton is restored afterwards.
export function testSkeleton(an, B, root) {
  const saved = [];
  root.traverse((o) => { if (o.isBone) saved.push([o, o.quaternion.clone()]); });
  const rows = [];
  try {
    for (const p of POSES) {
      const sides = { leg: ['rf', 'lf'], arm: ['rh', 'lh'], spine: ['r', 'l'] }[p.limb];
      for (const n of sides) {
        for (const [b, q] of saved) b.quaternion.copy(q);
        root.updateMatrixWorld(true);
        ({ leg: poseLeg, arm: poseArm, spine: poseSpine })[p.limb](an, B, n, p);
        const j = p.limb === 'spine' ? judge(an, 'back') : judge(an, n);
        const got = j.level < 0 ? 'outside' : LEVEL[j.level];
        const A = an.angles()[p.limb === 'spine' ? 'spine' : n];
        rows.push({ id: p.id, sideName: n, expected: p.expect, model: got, ok: got === p.expect,
          tooFar: j.v.map((x) => `${x[0].replace(/^(lh|rh|lf|rf)\./, '')} +${x[1]}${x[2] === 2 ? '!' : ''}`).join(', '),
          angleList: Object.fromEntries(Object.entries(A).map(([k, x]) => [k, Math.round(x)])) });
      }
    }
  } finally {
    for (const [b, q] of saved) b.quaternion.copy(q);
    root.updateMatrixWorld(true);
  }
  return rows;
}

const summary = (rows, who) => ({
  characterName: who, ok: rows.filter((r) => r.ok).length, total: rows.length,
  errorList: rows.filter((r) => !r.ok).map((r) => `${r.id} [${r.sideName}]: expected ${r.expected}, model ${r.model} (${r.tooFar || '-'})`),
  tableRows: rows,
});

// Current character in the game
export function run() {
  const c = window.game.climber;
  if (!c.anat) return 'no anatomical model (stick figure?)';
  const who = game.charFile;
  return summary(testSkeleton(c.anat, c.B, c.character), who);
}

// All adult characters: load the models separately (T-pose), independent of the game
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
export async function runAll(files = ADULTS, { flexibility } = {}) {
  const out = {};
  for (const f of files) {
    const ch = (await loader.loadAsync(new URL('../assets/models/' + f, import.meta.url).href)).scene;
    ch.traverse((o) => { o.name = o.name.replace(/^mixamorig\d*:?/, 'mixamorig'); });
    ch.scale.setScalar(0.01);
    ch.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    ch.updateMatrixWorld(true);
    const B = findBones(ch);
    const an = new Anatomy(ch, B);
    if (flexibility !== undefined) an.flexibility = flexibility;
    out[f] = summary(testSkeleton(an, B, ch), f);
    ch.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); } });
  }
  // table pose × character
  const tableRows = {};
  for (const p of POSES) {
    tableRows[p.id] = { expected: p.expect };
    for (const f of files) {
      const r = out[f].tableRows.filter((x) => x.id === p.id);
      tableRows[p.id][f.replace('.glb', '')] = r.every((x) => x.ok) ? 'ok' : r.map((x) => `${x.sideName}:${x.model}`).join(' ');
    }
  }
  return { ok: files.every((f) => out[f].ok === out[f].total), perCharacter: Object.fromEntries(files.map((f) => [f, `${out[f].ok}/${out[f].total}`])), tableRows, details: out };
}
