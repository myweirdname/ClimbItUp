// Reusable pieces to put a Mixamo character on the wall:
// two-bone IK, collision with the wall, hand grip, foot placement.
// Wall: wallShape.js (shape); hold: hold frame (frame.js, hold.frame – on the natural wall the world: wall = plane z = 0,
// climber on the +z side, facing -z); stance: stance frame of the climber (frame.js).
// Used by the last steps of the chain (stance.js, body/*.js, rigClimber.js): where wrist and ankle go on a hold
// (wristTarget, footTargets), collisions (penetration), grip of the fingers, bone names (findBones).
import * as THREE from 'three';
import { gripPoint, GRIP, HOLD_RADIUS } from './holds.js';
import { segDist, segT } from './util.js';
import { wall } from './wallShape.js';
import { holdFrame, IDENT, gravityIn } from './frame.js';
import { STD } from './thickness.js';

const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _bq = new THREE.Quaternion();
export const wp = (o) => o.getWorldPosition(new THREE.Vector3());
const clamp1 = (x) => Math.max(-1, Math.min(1, x));

// Rotate a bone by a rotation in world coordinates
export function rotateWorld(bone, q) {
  bone.parent.getWorldQuaternion(_pq);
  bone.getWorldQuaternion(_bq);
  bone.quaternion.copy(_pq.invert().multiply(q.clone().multiply(_bq)));
  bone.updateMatrixWorld(true);
}

// Classic analytic two-bone IK (shoulder-elbow-wrist or hip-knee-ankle).
// The bending plane stays that of the animation.
export function twoBoneIK(upper, lower, end, target) {
  const a = wp(upper), b = wp(lower), c = wp(end);
  const lab = a.distanceTo(b), lcb = b.distanceTo(c);
  const lat = THREE.MathUtils.clamp(a.distanceTo(target), 0.01, lab + lcb - 0.001);
  const ac = c.clone().sub(a).normalize(), ab = b.clone().sub(a).normalize();
  const ba = a.clone().sub(b).normalize(), bc = c.clone().sub(b).normalize();
  const acab0 = Math.acos(clamp1(ac.dot(ab))), babc0 = Math.acos(clamp1(ba.dot(bc)));
  const acab1 = Math.acos(clamp1((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat)));
  const babc1 = Math.acos(clamp1((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb)));
  const axis = new THREE.Vector3().crossVectors(ac, ab);
  if (axis.lengthSq() > 1e-8) {
    axis.normalize();
    rotateWorld(upper, _q.setFromAxisAngle(axis, acab1 - acab0));
    rotateWorld(lower, _q.setFromAxisAngle(axis, babc1 - babc0));
  }
  const from = wp(end).sub(a).normalize(), to = target.clone().sub(a).normalize();
  rotateWorld(upper, _q.setFromUnitVectors(from, to));
}

// ---------- Clavicle: where the shoulder is ----------
// One definition for the rendering (RigClimber.pose: the bones) and the planning (body/transition.js geo: the elbow path around the line
// shoulder → wrist). The plan used to compute with the shoulder at rest (stance.js bodyAt), while pose raised the clavicle up to 49°:
// Ninja's left shoulder was 10–12 cm off the plan, the planned elbow path lay around a different axis and the safety net
// kept the elbow of a holding hand out of the wall for the whole rest (seed 7 moves 9, 10, 12, 13).
// The child bone that raiseClavicle looks at (the direction of the clavicle) = the child bone furthest from the root, i.e. the
// shoulder head (arm bone). In most Mixamo models the first child is a helper bone of length 0 (…Shoulder_1): along it the
// clavicle would have no direction and raiseClavicle would rotate nothing (it used to be so for Erika, Megan, Sophie and X Bot).
export const clavKid = (clav) => clav.children.filter((x) => x.isBone)
  .reduce((a, x) => (!a || x.position.lengthSq() > a.position.lengthSq() ? x : a), null) || clav;
// Angle (rad) by which the clavicle rotates up from rest when the arm of shoulder S0 (clavicle at rest) points to wrist W:
// the normal co-movement (scapulohumeral rhythm) of the clavicle. Measured with bone pins (Ludewig et al. 2009, JBJS 91:378,
// 12 subjects, averaged over three planes): the clavicle goes up 6° (11° → 17°) while the arm elevates from 15° to 120°;
// linear in between, not extrapolated outside (not measured). It used to be ~1/3 of the arm elevation above 30°, up to 40°: that
// is the whole shoulder girdle together (Inman 1944) – a shrug of ~7 cm. What a climber actively reaches extra (protraction/
// elevation, active range ±45° up) is done by clavReachQ. F = stance frame (up = F.v).
export function clavRaise(S0, W, F = IDENT) {
  const dir = W.clone().sub(S0).normalize();
  // 0 = arm down, π = straight up (F: up along the wall; later relative to the torso)
  const lift = Math.acos(clamp1(F.ident ? -dir.y : -dir.dot(F.v)));
  return CLAV_RISE * Math.min(1, Math.max(0, (lift - LIFT_LO) / (LIFT_HI - LIFT_LO)));
}
const deg = THREE.MathUtils.degToRad;
const CLAV_RISE = deg(6), LIFT_LO = deg(15), LIFT_HI = deg(120), DEG20 = deg(20);
// Rotation (world, about the clavicle root) of raiseClavicle: direction v (root → child bone; unit, or zero = does not rotate)
// up by angle raise
export function clavRaiseQ(v, raise, up, q = new THREE.Quaternion()) {
  const to = v.clone().multiplyScalar(Math.cos(raise)).addScaledVector(up, Math.sin(raise)).normalize();
  return q.setFromUnitVectors(v, to);
}
// Clavicle: rotate up from the rest position `bind` by angle `raise` (rad), so that the shoulder goes along
// when the arm elevates (scapulohumeral rhythm, clavRaise).
// up = "up" (F: up along the wall, stance frame v; later relative to the torso).
export function raiseClavicle(clav, bind, raise, up = IDENT.y) {
  clav.quaternion.copy(bind);
  clav.updateMatrixWorld(true);
  if (raise <= 0) return;
  const p = wp(clav), arm = wp(clavKid(clav));
  rotateWorld(clav, clavRaiseQ(arm.sub(p).normalize(), raise, up, _q));
}
// If the arm (len = upper arm + forearm) from shoulder S just falls short of wrist W, the clavicle (root C) rotates the shoulder
// towards W, like a real climber (protraction/elevation): at most 5 cm at a time, 3 times (the shoulder rotates on a sphere, not
// everything comes towards W), at most 20° in total. Returns that rotation (world, about C), or null.
export function clavReachQ(C, S, W, len) {
  let q = null;
  const s = S.clone();
  for (let it = 0; it < 3; it++) {
    const short = s.distanceTo(W) - len * 0.999;
    if (short <= 1e-4) break;
    const v = s.clone().sub(C), want = s.clone().addScaledVector(W.clone().sub(s).normalize(), Math.min(short, 0.05)).sub(C);
    const r = new THREE.Quaternion().setFromUnitVectors(v.normalize(), want.normalize());
    s.sub(C).applyQuaternion(r).add(C);
    q = q ? q.premultiply(r) : r;
  }
  if (!q) return null;
  const ang = 2 * Math.acos(Math.min(1, Math.abs(q.w))); // (= quaternion.angleTo of the bone before/after)
  return ang > DEG20 ? new THREE.Quaternion().slerp(q, DEG20 / ang) : q;
}
// Shoulder of arm n as pose sets it (clavicle up + reach), for a body b of stance.js bodyAt (b.sh = shoulder with
// the clavicle at rest, b.clav = clavicle root, b.clavV = direction to its child bone) and wrist W. Without a clavicle: b.sh.
export function clavShoulder(b, n, W, F, len) {
  const C = b.clav && b.clav[n];
  if (!C) return b.sh[n];
  const raise = clavRaise(b.sh[n], W, F);
  const S = raise > 0 ? b.sh[n].clone().sub(C).applyQuaternion(clavRaiseQ(b.clavV[n], raise, F.v)).add(C) : b.sh[n].clone();
  const q = clavReachQ(C, S, W, len);
  return q ? S.sub(C).applyQuaternion(q).add(C) : S;
}

// Rotate `bone` so that `child` stays at least minZ away from the wall. (F: the rotation computes with the tangent plane of the
// stance frame F – leg without a hold, falling; rough, to be replaced for hanging in the roof (step e).)
export function keepOut(bone, child, minZ, F = IDENT) {
  const p = F.toLocal(wp(bone)), c = F.toLocal(wp(child));
  if (wall.dist(F.toWorld(c)) >= minZ) return;
  const len = p.distanceTo(c);
  const dz = minZ - p.z;
  const r = Math.sqrt(Math.max(len * len - dz * dz, 1e-6));
  const flat = new THREE.Vector2(c.x - p.x, c.y - p.y);
  if (flat.lengthSq() < 1e-8) flat.set(0, -1);
  flat.setLength(r);
  const want = new THREE.Vector3(p.x + flat.x, p.y + flat.y, minZ);
  const from = F.dirToWorld(c.sub(p).normalize()), to = F.dirToWorld(want.sub(p).normalize());
  rotateWorld(bone, _q.setFromUnitVectors(from, to));
}

// Aim a bone so that the direction bone→child points to `dir`
export function aim(bone, child, dir, amount = 1) {
  const from = wp(child).sub(wp(bone)).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(from, dir.clone().normalize());
  rotateWorld(bone, new THREE.Quaternion().slerp(q, amount));
}

// ---------- Collisions body ↔ wall and holds ----------
// Body parts are "sausages" (line segment + thickness), holds are spheres. Wall: see wallShape.js (now the plane z = 0).
// Holds nearby: one filter (3D, also works on a roof or kink) – only to speed things up. A hold further than
// (distance to the middle of the segment) − (half length) > thickness + NEAR_PAD cannot touch the segment (NEAR_PAD ≥ the
// largest hold radius HOLD_RADIUS), so filtering more loosely does not change the result.
const NEAR_PAD = 0.1;
// Holds within distance R of point c (pose per stance and planned transition: around the pelvis, wide enough for torso and legs)
export const NEAR_BODY = 2.5;
export const holdsNear = (holds, c, R = NEAR_BODY) => holds.filter((h) => h.pos.distanceToSquared(c) < R * R);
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
// Thickness (radius, m) of every sausage: the FIXED values (thickness.js STD). A character has its own measured thicknesses
// (RigClimber.dims, thickness.js deriveDims; B.R = dims.seg); this table only applies without a character.
export const SEG_R = STD;
// [upper, lower] sausage of an arm or leg
export const LIMB_R = { arm: [SEG_R.upperArm, SEG_R.forearm], leg: [SEG_R.thigh, SEG_R.shin] };
// The body parts of a Mixamo character as sausages: [name, start, end, thickness, limb (or null)]. Thicknesses: B.R (measured,
// set by RigClimber on load), otherwise the fixed SEG_R.
export function bodySegments(B) {
  const SEG_R = B.R || STD;
  const segs = [
    ['torso', wp(B.hips), wp(B.body[1][0]), SEG_R.torso, null],
    ['chest', wp(B.body[1][0]), wp(B.neck || B.body[2][0]), SEG_R.chest, null],
    ['head', wp(B.body[2][0]), wp(B.body[2][0]), SEG_R.head, null],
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
// making room when matching, body/transition.js shareAt).
function sideX(box, side, shared) {
  const cx = (box.min.x + box.max.x) / 2;
  if (!shared) return cx;
  const quarter = Math.max((box.max.x - box.min.x) / 4, 0.045);
  return cx + side * quarter * +shared;
}
// Height and distance to the wall come from gripPoint (holds.js): exactly the point the game rules compute with.
// (everything in the hold frame, at the end to the world)
export function wristTarget(hold, side = 0, shared = false) {
  const F = holdFrame(hold), box = holdBox(hold), h = holdLocal(hold, F);
  const g = gripPoint(h.x, h.y, hold.type, true);
  return F.toWorld(new THREE.Vector3(sideX(box, side, shared), g.y, g.z));
}
// ---------- Foot: three variants on a hold ----------
// Real foot technique: on the TOES (foot straight towards the wall; straight under the body), on the INSIDE EDGE (foot almost
// parallel to the wall, toes outward: frog position, knee out) or on the OUTSIDE EDGE (toes inward:
// turned-in hip, drop knee/backstep). The foot rotates about the ball of the foot (ToeBase bone): on the
// inside edge the ankle is ~12 cm further inward and ~4 cm closer to the wall than on the toes.
// psi = rotation of the foot about the vertical axis relative to "toes straight into the wall", in degrees (+ = toes outward).
export const FOOT_EDGE = 75; // inside/outside edge: foot ~parallel to the wall, heel slightly off the wall
export const FOOT_VARIANTS = { toes: 0, inside: FOOT_EDGE, outside: -FOOT_EDGE };
export const footVariant = (psi) => (Math.abs(psi) < 1 ? 'toes' : psi > 0 ? 'inside' : 'outside');
const TOE_VEC = new THREE.Vector3(0, -0.06, -0.11); // toe variant (as before): ankle → toes
const TOE_PITCH = Math.atan2(-TOE_VEC.y, -TOE_VEC.z); // foot ~29° down (heel slightly higher than the ball)
const EDGE_ON = 0.015; // m: the edge of the shoe is this far behind the front of the hold (on the hold)

// Foot measurements from the skeleton (call in the T-pose): length ankle → ball of the foot (ToeBase) and the half width of the
// forefoot on the inside and outside (measured from the ToeBase bone).
// Width is not in the skeleton. ESTIMATE: foot length = 1.25 × (ankle → toe tip, horizontal; heel ≈ 20% of the
// foot behind the ankle) or 2 × (ankle → ball) without a toe tip bone; foot width ≈ 0.39 × foot length (ANSUR II:
// 9.4/24.4 cm women, 10.3/27.0 cm men); the ToeBase bone lies at 40% of the width from the inside
// (measured on the X Bot mesh: 4.2 / 6.3 cm).
export function footSize(B) {
  const out = { len: 0, med: 0, lat: 0, foot: 0 };
  for (const n of ['lf', 'rf']) {
    const [, , A, T] = B[n].map((b) => b && wp(b));
    let end = null; // toe tip (Megan first has a duplicate bone ToeBase_1)
    if (B[n][3]) B[n][3].traverse((c) => { if (!end && c.isBone && /Toe_End$/.test(c.name)) end = c; });
    const flat = (v) => Math.hypot(v.x - A.x, v.z - A.z);
    const foot = end ? 1.25 * flat(wp(end)) : 2 * flat(T);
    out.len += A.distanceTo(T) / 2;
    out.foot += foot / 2;
  }
  const breadth = 0.39 * out.foot;
  out.med = 0.4 * breadth;
  out.lat = 0.6 * breadth;
  return out;
}

// Foot on the hold: ankle and toes for foot variant psi (see above). psi = 0 (or no foot measurements): on the toes, exactly
// as before (ankle = gripPoint, the point the game rules compute with). Intermediate values (a foot that is turning)
// blend smoothly: the ball of the foot slides from the toe position to the edge position, the ankle rotates around it.
// Returns { ankle, toe, psi, ball }.
// (everything in the hold frame – toes "down and into the wall" = relative to the hold –, at the end to the world)
// On a slab (panel leaning back, gravity partly into the panel) the whole foot turns about the ball of the foot until
// the sole is as steep relative to gravity as on a vertical wall: the body weight presses the forefoot onto the top of
// the hold and the heel drops ("heel low" on slabs). Without this the foot would stay fixed to the panel and the heel
// would stand as many degrees higher as the slab leans back. On a vertical wall and on overhangs (where the toes pull
// the foot into the wall) the foot keeps its pose relative to the panel; a vertical panel (natural wall) is untouched.
export function footTargets(hold, side = 0, shared = false, psi = 0, foot = null) {
  const F = holdFrame(hold), r = footLocal(hold, F, side, shared, psi, foot);
  if (F.ident) return r;
  const tilt = gravityIn(F).pitch; // hold frame x is horizontal (hall faceFrame), so gravity lies in its y–z plane
  if (tilt > 1e-9) {
    const ball = r.ball || r.ankle.clone().addScaledVector(_toeDir, foot ? foot.len : TOE_VEC.length());
    for (const k of ['ankle', 'toe']) r[k].sub(ball).applyAxisAngle(_X, tilt).add(ball);
  }
  for (const k of ['ankle', 'toe', 'ball']) if (r[k]) F.toWorld(r[k], r[k]);
  return r;
}
const _X = new THREE.Vector3(1, 0, 0), _toeDir = TOE_VEC.clone().normalize();
function footLocal(hold, F, side, shared, psi, foot) {
  const box = holdBox(hold), h = holdLocal(hold, F);
  const cx = sideX(box, side, shared);
  const g = gripPoint(h.x, h.y, hold.type, false);
  const ankle = new THREE.Vector3(cx, g.y, g.z);
  if (!psi || !foot || !side) return { ankle, toe: ankle.clone().add(TOE_VEC), psi: 0 };
  const s = Math.sign(side), cp = Math.cos(TOE_PITCH), sp = Math.sin(TOE_PITCH), L = foot.len;
  const dirOf = (a) => new THREE.Vector3(s * Math.sin(a) * cp, -sp, -Math.cos(a) * cp);
  const ball0 = ankle.clone().addScaledVector(dirOf(0), L); // ball of the foot in the toe variant
  // edge variant: the inside (or outside) edge of the forefoot on the hold, the ball of the foot half a foot width
  // next to it (away from the edge, perpendicular to the foot)
  const e = Math.sign(psi), pe = (FOOT_EDGE * Math.PI) / 180, w = e > 0 ? foot.med : foot.lat;
  const front = g.z - GRIP.foot.out;
  const ballE = new THREE.Vector3(cx + e * s * w * Math.cos(pe), ball0.y, front - EDGE_ON + w * Math.sin(pe));
  const ball = ball0.lerp(ballE, Math.min(1, Math.abs(psi) / FOOT_EDGE));
  const d = dirOf((psi * Math.PI) / 180);
  const a = ball.clone().addScaledVector(d, -L);
  return { ankle: a, toe: a.clone().addScaledVector(d, TOE_VEC.length()), psi, ball };
}

// ---------- Skeleton ----------
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];
export function findBones(character) {
  const g = (n) => character.getObjectByName('mixamorig' + n);
  const B = {
    hips: g('Hips'),
    body: [[g('Hips'), 0.2], [g('Spine2'), 0.2], [g('Head'), 0.16]],
    lh: [g('LeftArm'), g('LeftForeArm'), g('LeftHand')],
    rh: [g('RightArm'), g('RightForeArm'), g('RightHand')],
    lf: [g('LeftUpLeg'), g('LeftLeg'), g('LeftFoot'), g('LeftToeBase')],
    rf: [g('RightUpLeg'), g('RightLeg'), g('RightFoot'), g('RightToeBase')],
  };
  // rest position (T-pose) of arm and leg bones, to be able to limit rotation about their own axis
  B.clav = { lh: g('LeftShoulder'), rh: g('RightShoulder') };
  // Torso, neck and head with their rest position (T-pose = straight back), to be able to replace the limp hanging
  // animation by an active posture. Also duplicate bones (Megan: Spine1_1, Spine1_2, …).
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

// Grip: hand with the palm towards the wall, fingers curl until they touch the hold.
// hold = null → open hand (while reaching), `open` 0..1 how far opened.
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
// (same as array [fingers, thumb], to pass to solveArm)
export const gripPair = (hold, side, F = IDENT) => { const d = gripDirs(hold, side, F); return [d.fingers, d.thumb]; };
// F = frame without a hold (stance frame of the climber)
export function grip(g, side, hold, open = 0, wantDir = null, F = IDENT) {
  const { hand, mid, index, pinky, chains, thumb } = g;
  const basisOf = (fing, acr) => {
    const x = acr.clone().addScaledVector(fing, -acr.dot(fing)).normalize();
    const z = new THREE.Vector3().crossVectors(x, fing);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, fing, z));
  };
  const cur = basisOf(wp(mid).sub(wp(hand)).normalize(), wp(index).sub(wp(pinky)).normalize());
  const gd = wantDir || gripDirs(hold, side, F);
  const want = basisOf(gd.fingers, gd.thumb);
  const q = want.multiply(cur.invert());
  // (with a hand pose within the wrist range (wantDir) always fully; otherwise half released while reaching)
  rotateWorld(hand, new THREE.Quaternion().slerp(q, wantDir ? 1 : 1 - open * 0.5));

  if (!g.curl) g.curl = measureCurl(chains[0], hold ? holdFrame(hold) : F);
  const { axis, sign } = g.curl;
  const setCurl = (ch, c) => {
    ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]).multiply(_q.setFromAxisAngle(axis, c * sign * [1, 1, 0.8][i])));
    ch.bones[0].updateMatrixWorld(true);
  };
  if (!hold) {
    for (const ch of chains) setCurl(ch, 0.35 * (1 - open));
  } else {
    const box = holdBox(hold).clone().expandByScalar(0.006), H = holdFrame(hold); // (box in the hold frame)
    const inside = (ch, c) => { setCurl(ch, c); return box.containsPoint(H.toLocal(wp(ch.tip))); };
    for (const ch of chains) {
      let lo = 0, hi = 1.5;
      if (inside(ch, lo)) { setCurl(ch, 0); continue; }
      if (!inside(ch, hi)) { setCurl(ch, 1.1); continue; }
      for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (inside(ch, m)) hi = m; else lo = m; }
      setCurl(ch, hi);
    }
  }
  thumb.bones.forEach((bn, i) => bn.quaternion.copy(thumb.base[i]).multiply(_q.setFromAxisAngle(axis, (hold ? 0.4 : 0.1) * sign)));
  hand.updateMatrixWorld(true);
}

// Which local axis + direction bends a finger (fingertip down and towards the wall)? Measured at the first hold, with the
// hand in gripping position: "down" and "into the wall" in frame H of that hold (natural wall: −y and −z).
function measureCurl(ch, H = IDENT) {
  let best = null;
  for (const axis of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) {
    for (const sign of [1, -1]) {
      ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]));
      ch.bones[0].updateMatrixWorld(true);
      const before = wp(ch.tip);
      ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]).multiply(_q.setFromAxisAngle(axis, 0.6 * sign)));
      ch.bones[0].updateMatrixWorld(true);
      const d = H.dirToLocal(wp(ch.tip).sub(before));
      const score = -d.y - d.z;
      if (!best || score > best.score) best = { axis, sign, score };
    }
  }
  return best;
}
