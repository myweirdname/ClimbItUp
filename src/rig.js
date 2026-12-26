// Reusable pieces to put a Mixamo character on the wall: bone names (findBones), where wrist and ankle go on a hold
// (wristTarget, footTargets), collisions (bodySegments, penetration), direction of the fingers on a hold.
// Wall: wallShape.js (shape); hold: hold frame (frame.js, hold.frame – on the natural wall the world: wall = plane z = 0,
// climber on the +z side, facing -z).
import * as Same from './sameMath.js';
import * as THREE from 'three';
import { gripPoint, HOLD_RADIUS } from './holds.js';
import { segDist, segT } from './util.js';
import { wall } from './wallShape.js';
import { holdFrame, IDENT, gravityIn } from './frame.js';
import { STD } from './thickness.js';

const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _bq = new THREE.Quaternion();
export const wp = (o) => o.getWorldPosition(new THREE.Vector3());

// Rotate a bone by a rotation in world coordinates
export function rotateWorld(bone, q) {
  bone.parent.getWorldQuaternion(_pq);
  bone.getWorldQuaternion(_bq);
  bone.quaternion.copy(_pq.invert().multiply(q.clone().multiply(_bq)));
  bone.updateMatrixWorld(true);
}

// ---------- Clavicle ----------
// The child bone that raiseClavicle looks at (the direction of the clavicle) = the child bone furthest from the root, i.e. the
// shoulder head (arm bone). In most Mixamo models the first child is a helper bone of length 0 (…Shoulder_1): along it the
// clavicle would have no direction and raiseClavicle would rotate nothing.
export const clavKid = (clav) => clav.children.filter((x) => x.isBone)
  .reduce((a, x) => (!a || x.position.lengthSq() > a.position.lengthSq() ? x : a), null) || clav;
// Rotation (world, about the clavicle root) of raiseClavicle: direction v (root → child bone; unit, or zero = does not rotate)
// up by angle raise
export function clavRaiseQ(v, raise, up, q = new THREE.Quaternion()) {
  const to = v.clone().multiplyScalar(Same.cos(raise)).addScaledVector(up, Same.sin(raise)).normalize();
  return q.setFromUnitVectors(v, to);
}
// Clavicle: rotate up from the rest position `bind` by angle `raise` (rad), so that the shoulder goes along
// when the arm elevates. (0 = at rest: the climber leaves it there.)
// up = "up" (F: up along the wall, stance frame v; later relative to the torso).
export function raiseClavicle(clav, bind, raise, up = IDENT.y) {
  clav.quaternion.copy(bind);
  clav.updateMatrixWorld(true);
  if (raise <= 0) return;
  const p = wp(clav), arm = wp(clavKid(clav));
  rotateWorld(clav, clavRaiseQ(arm.sub(p).normalize(), raise, up, _q));
}

// ---------- Collisions body ↔ wall and holds ----------
// Body parts are "sausages" (line segment + thickness), holds are spheres. Wall: see wallShape.js (now the plane z = 0).
// Holds nearby: one filter (3D, also works on a roof or kink) – only to speed things up. A hold further than
// (distance to the middle of the segment) − (half length) > thickness + NEAR_PAD cannot touch the segment (NEAR_PAD ≥ the
// largest hold radius HOLD_RADIUS), so filtering more loosely does not change the result.
const NEAR_PAD = 0.1;
const _mid = new THREE.Vector3();
// How deep does segment a-b (thickness r) stick into the wall and into a hold? skip = holds this part may touch.
// r = number (equally thick everywhere) or [r0, r1] (cone, thickness.js): then against a hold the thickness at the point of the segment
// closest to the hold counts (for a gentle cone – slope at most a few cm over 25–45 cm – within ±1 mm of the real
// distance to the cone).
export function penetration(a, b, r, holds, skip) {
  const wallD = wall.depth(a, b, r);
  let hold = 0;
  _mid.addVectors(a, b).multiplyScalar(0.5);
  const cone = typeof r !== 'number', rMax = cone ? Math.max(r[0], r[1]) : r;
  const reach = a.distanceTo(b) / 2 + rMax + NEAR_PAD, reach2 = reach * reach;
  for (const h of holds) {
    if (h.pos.distanceToSquared(_mid) > reach2 || (skip && skip.includes(h))) continue;
    let d;
    if (cone) { const t = segT(h.pos, a, b); d = r[0] + (r[1] - r[0]) * t + HOLD_RADIUS[h.type] - h.pos.distanceTo(_on.lerpVectors(a, b, t)); }
    else d = r + HOLD_RADIUS[h.type] - segDist(h.pos, a, b);
    if (d > hold) hold = d;
  }
  return { wall: wallD, hold, depth: Math.max(wallD, hold) };
}
const _on = new THREE.Vector3();
// The body parts of a Mixamo character as sausages: [name, start, end, thickness, limb (or null)]. Thicknesses: B.R (measured,
// set by character.js on load), otherwise the fixed ones (thickness.js STD).
export function bodySegments(B) {
  const SEG_R = B.R || STD;
  const segs = [
    ['torso', wp(B.hips), wp(B.body[1]), SEG_R.torso, null],
    ['chest', wp(B.body[1]), wp(B.neck || B.body[2]), SEG_R.chest, null],
    ['head', wp(B.body[2]), wp(B.body[2]), SEG_R.head, null],
  ];
  for (const n of ['lh', 'rh']) {
    const [s, e, w] = B[n].map(wp);
    segs.push(['upperArm', s, e, SEG_R.upperArm, null], ['forearm', e, w, SEG_R.forearm, n]);
  }
  for (const n of ['lf', 'rf']) {
    const [h, k, f, t] = B[n].map(wp);
    segs.push(['thigh', h, k, SEG_R.thigh, null], ['shin', k, f, SEG_R.shin, n], ['foot', f, t, SEG_R.foot, n]);
  }
  return segs;
}

// ---------- Holds ----------
// Box of the hold IN ITS HOLD FRAME (frame.js; natural wall = world), computed once per hold: bounding box
// of the geometry × (frame⁻¹ · matrixWorld), like Box3.setFromObject (on the natural wall exactly that); again if the hold
// has been moved. Do not modify: whoever wants to enlarge the box makes a copy.
const _boxes = new WeakMap();
export function holdBox(hold) {
  const mesh = hold.mesh, F = holdFrame(hold);
  mesh.updateWorldMatrix(false, false);
  const c = _boxes.get(mesh), e = mesh.matrixWorld.elements;
  if (c && c.F === F && c.m.every((v, i) => v === e[i])) return c.box;
  let box;
  if (F.ident) box = new THREE.Box3().setFromObject(mesh);
  else {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const g = mesh.geometry.boundingBox, p = new THREE.Vector3();
    box = new THREE.Box3();
    for (let k = 0; k < 8; k++) {
      p.set(k & 1 ? g.max.x : g.min.x, k & 2 ? g.max.y : g.min.y, k & 4 ? g.max.z : g.min.z).applyMatrix4(mesh.matrixWorld);
      box.expandByPoint(F.toLocal(p, p));
    }
  }
  _boxes.set(mesh, { box, F, m: e.slice() });
  return box;
}
// Hold in its frame: centre (frame coordinates) – on the natural wall hold.pos itself
const holdLocal = (hold, F) => (F.ident ? hold.pos : F.toLocal(hold.pos));

// Wrist position: knuckles at the top edge of the hold, so that the fingers hook over it
// If two hands (or feet) share the same hold ("matching"), each gets its own half:
// side = -1 left, +1 right, shared = true if the other hand/foot is on the same hold (or a number 0..1: halfway through
// making room when matching).
function sideX(box, side, shared) {
  const cx = (box.min.x + box.max.x) / 2;
  if (!shared) return cx;
  const quarter = Math.max((box.max.x - box.min.x) / 4, 0.045);
  return cx + side * quarter * +shared;
}
// Height and distance to the wall come from gripPoint (holds.js): the one definition of where a wrist or ankle goes.
// (everything in the hold frame, at the end to the world)
export function wristTarget(hold, side = 0, shared = false) {
  const F = holdFrame(hold), box = holdBox(hold), h = holdLocal(hold, F);
  const g = gripPoint(h.x, h.y, hold.type, true);
  return F.toWorld(new THREE.Vector3(sideX(box, side, shared), g.y, g.z));
}
// ---------- Foot on a hold ----------
// On the toes, straight towards the wall. (How the foot really turns on the hold is chosen with the stance, stancePose.js.)
const TOE_VEC = new THREE.Vector3(0, -0.06, -0.11); // ankle → toes: foot ~29° down (heel slightly higher than the ball)

// Length ankle → ball of the foot (ToeBase bone), from the skeleton in the T-pose
export function footSize(B) {
  let len = 0;
  for (const n of ['lf', 'rf']) len += wp(B[n][2]).distanceTo(wp(B[n][3])) / 2;
  return { len };
}

// Foot on the hold: { ankle, toe }. ankle = gripPoint (holds.js). foot = footSize.
// (everything in the hold frame – toes "down and into the wall" = relative to the hold –, at the end to the world)
// On a slab (panel leaning back, gravity partly into the panel) the whole foot turns about the ball of the foot until
// the sole is as steep relative to gravity as on a vertical wall: the body weight presses the forefoot onto the top of
// the hold and the heel drops ("heel low" on slabs). Without this the foot would stay fixed to the panel and the heel
// would stand as many degrees higher as the slab leans back. On a vertical wall and on overhangs (where the toes pull
// the foot into the wall) the foot keeps its pose relative to the panel; a vertical panel (natural wall) is untouched.
export function footTargets(hold, side = 0, shared = false, foot = null) {
  const F = holdFrame(hold), h = holdLocal(hold, F), g = gripPoint(h.x, h.y, hold.type, false);
  const ankle = new THREE.Vector3(sideX(holdBox(hold), side, shared), g.y, g.z), r = { ankle, toe: ankle.clone().add(TOE_VEC) };
  if (F.ident) return r;
  const tilt = gravityIn(F).pitch; // hold frame x is horizontal (hall faceFrame), so gravity lies in its y–z plane
  if (tilt > 1e-9) {
    const ball = r.ankle.clone().addScaledVector(_toeDir, foot ? foot.len : TOE_VEC.length()), turn = new THREE.Quaternion(Same.sin(tilt / 2), 0, 0, Same.cos(tilt / 2)); // about the x axis (three.js would ask the browser for sin and cos)
    for (const k of ['ankle', 'toe']) r[k].sub(ball).applyQuaternion(turn).add(ball);
  }
  for (const k of ['ankle', 'toe']) F.toWorld(r[k], r[k]);
  return r;
}
const _toeDir = TOE_VEC.clone().normalize();

// ---------- Skeleton ----------
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];
export function findBones(character) {
  const g = (n) => character.getObjectByName('mixamorig' + n);
  const B = {
    hips: g('Hips'),
    body: [g('Hips'), g('Spine2'), g('Head')],
    lh: [g('LeftArm'), g('LeftForeArm'), g('LeftHand')],
    rh: [g('RightArm'), g('RightForeArm'), g('RightHand')],
    lf: [g('LeftUpLeg'), g('LeftLeg'), g('LeftFoot'), g('LeftToeBase')],
    rf: [g('RightUpLeg'), g('RightLeg'), g('RightFoot'), g('RightToeBase')],
  };
  // rest position (T-pose) of arm and leg bones, every pose is set from it
  B.clav = { lh: g('LeftShoulder'), rh: g('RightShoulder') };
  // Torso, neck and head with their rest position (T-pose = straight back), to be able to put
  // it back. Also duplicate bones (Megan: Spine1_1, Spine1_2, …).
  B.torso = [];
  character.traverse((o) => {
    if (o.isBone && /^mixamorig(Hips|Spine|Neck|Head)\d*(_\d+)?$/.test(o.name)) B.torso.push([o, o.quaternion.clone()]);
  });
  B.neck = g('Neck');
  B.head = g('Head');
  B.bind = new Map();
  for (const n of ['lh', 'rh', 'lf', 'rf']) for (const bone of B[n]) if (bone) B.bind.set(bone, bone.quaternion.clone());
  for (const bone of Object.values(B.clav)) if (bone) B.bind.set(bone, bone.quaternion.clone());
  for (const [k, s] of [['lh', 'Left'], ['rh', 'Right']]) {
    const chains = [];
    for (const f of FINGERS) {
      const bonesF = [1, 2, 3].map((i) => g(`${s}Hand${f}${i}`));
      if (bonesF.some((x) => !x)) continue;
      chains.push({ name: f, bones: bonesF, base: bonesF.map((x) => x.quaternion.clone()), tip: g(`${s}Hand${f}4`) || bonesF[2] });
    }
    const thumbBones = [2, 3].map((i) => g(`${s}HandThumb${i}`)).filter(Boolean);
    B[k + 'Grip'] = {
      hand: g(s + 'Hand'), mid: g(`${s}HandMiddle1`), index: g(`${s}HandIndex1`), pinky: g(`${s}HandPinky1`),
      chains, thumb: { bones: thumbBones, base: thumbBones.map((x) => x.quaternion.clone()) }, curl: null,
    };
  }
  return B;
}

// Desired hand pose on a hold: hand flat against the wall, fingers up (and slightly over the hold towards the wall);
// for the left hand the thumb side (index finger) points right (+x). `want` = {fingers, thumb} replaces this
// (e.g. the pose within the range of wrist and forearm, see anatomy.js handWithin).
export const GRIP_FINGERS = new THREE.Vector3(0, 1, -0.25).normalize();
export const gripThumb = (side) => new THREE.Vector3(-side, 0, 0);
// Desired finger direction and thumb side on hold `hold` (in its hold frame: fingers along the grip direction, slightly into the wall), or
// without a hold in frame F (stance frame). Natural wall: GRIP_FINGERS / gripThumb themselves.
export function gripDirs(hold, side, F = IDENT) {
  const H = hold ? holdFrame(hold) : F;
  if (H.ident) return { fingers: GRIP_FINGERS, thumb: gripThumb(side) };
  return { fingers: H.dirToWorld(GRIP_FINGERS), thumb: H.dirToWorld(gripThumb(side)) };
}
