// Step 1, part 2: draws a computed whole-body pose P on the character. Nothing is corrected afterwards (no wallSafe, no push): what is wrong in P is wrong in the picture.
// Chain: stancePose.js (17 numbers → P) → stanceCost.js / movePath.js (which P) → this file (bones). Used by the new body (?body=new).
//
//   drawPose(c, P, gripsAt(holds))                      a stance; holds = { lh, rh, lf, rf }: hold object or null
//   drawPose(c, f.P, gripsAt(holds, { limb, to }, f))   a frame f = { phase, u, P } of movePath.js poseAt; holds = those BEFORE the move, to = the new hold
//
// c = RigClimber, or anything with its { character, B, anat, torsoModel, standF }. The picture depends only on P and the grips: every bone is set from the T-pose, so the
// idle animation, the previous frame and the memory of placeArm / placeLeg play no part. c itself is not changed, only its bones and the place of the character.
//
// P = the format of body/mass.js with the hints of stancePose.js: elAnt / knAnt (front of upper arm / thigh, decides for a straight limb), footAx (sole), look (head).
//   Also a pose read off the model (tools/catalog.js capturePose): it has krot (shin rotation) and no look: then spine, neck and
//   head keep what the game gave them (only bent further), so that the same pose comes back.
//
// HAND. The fingers lie on the hold until R and from G on (phase 0 and 2). In the air (phase 1) the hand turns from the old grip to the new one along with the reach, within the
//   range of forearm and wrist. The shortest turn in space can ask the forearm to go on past half a turn, while the hold needs it at the other end of its range: the hand then flipped 160 degrees in one
//   picture. In such a reach forearm and wrist go from their angles on the old hold straight to those on the new one (flips). The fingers open first, while the hand has hardly left, and close over the last third: in a reach the hand is widest open at about two
//   thirds of the time (Jeannerod 1984, reaching for objects on a table; number not looked up again, and that climbers do the same: [assumption]).
import * as THREE from 'three';
import { shinTurn } from './anatomy.js';
import { rotateWorld, raiseClavicle, gripDirs, GRIP_FINGERS, holdBox, wristTarget, wp } from './rig.js';
import { holdFrame } from './frame.js';
import { frameTurn } from './body/torso.js';
import { NECK_SHARE } from './stancePose.js';
import { progress, OPENED, CLOSING, openAt } from './movePath.js';
export { OPENED, CLOSING, openAt };
import { contactOf, leanOf } from './situation.js';
import { wall } from './wallShape.js';
import { SIDE, PAIR } from './util.js';
import { wayOf } from './makeRoom.js';

const D = Math.PI / 180, HANDS = ['lh', 'rh'], FEET = ['lf', 'rf'];
const LOOSE = 0.35;            // rad per finger joint: an open, relaxed hand (as grip in rig.js without a hold) [assumption]
const CURL_MAX = 1.5, CURL_MISS = 1.1; // rad per joint: most a finger bends · when it does not find the hold (both as grip in rig.js)
const THUMB = [0.4, 0.1];      // rad per joint: thumb on a hold · loose (as grip in rig.js)
const SKIN = 0.006;            // m: a finger tip lies on the hold when it is this near to its box (as grip in rig.js)
const TIP = 0.014;             // m: how far the skin of a finger reaches past its last bone: 1.36 cm, measured on the drawn skin of Erika Archer in a hang; a tip bone stays this far in front of the wall where the hand is turned
const PRO_SHARE = 0.5;         // part of the forearm rotation that sits in the forearm bone, the rest in the wrist (as body/limbs.js)

const V = (a) => (Array.isArray(a) ? new THREE.Vector3(a[0], a[1], a[2]) : new THREE.Vector3(a.x, a.y, a.z));
const axesOf = (F) => ({ r: V(F.r), u: V(F.u), f: V(F.f) });
const perp = (v, a) => v.clone().addScaledVector(a, -v.dot(a)).normalize();

// ---- which hand holds what ----
// (close: 0-1 = how far the thumb lies against the fingers, because the other hand is beside it on the same hold)
// → { lh, rh, lf, rf }: { hold } on a hold, { from, to, u, wrists } in the air (u = part of the reach; wrists = where the wrist is on both holds), or null = free
export function gripsAt(holds, move = null, f = null) {
  const out = {};
  for (const n of [...HANDS, ...FEET]) {
    const q = PAIR[n], next = (x) => (move && x === move.limb ? move.to : holds[x]), was = !!holds[n] && holds[n] === holds[q], is = !!next(n) && next(n) === next(q);
    if (!move || n !== move.limb) out[n] = holds[n] ? { hold: holds[n] } : null;
    else if (f.phase !== 1) out[n] = { hold: f.phase === 0 ? holds[n] : move.to };
    else {
      out[n] = { from: holds[n], to: move.to, u: f.u }; const at = (h) => wristTarget(h, SIDE[n], holds[PAIR[n]] === h);
      if (n[1] === 'h') out[n].reach = f.reach; if (n[1] === 'h') out[n].wrists = { from: at(holds[n]), to: at(move.to) };
    }
    if (n[1] === 'h' && out[n] && (was || is)) { const x = !move ? 0 : n !== move.limb ? progress(wayOf({ n, joins: is }, f.phase, f.u)) : f.phase === 1 ? progress(f.u) : f.phase / 2; out[n].close = (was ? 1 - x : 0) + (is ? x : 0); }
  }
  return out;
}
// How far the hand is open at part u of the reach: 0 = as on the hold, 1 = open

// ---- the T-pose of every bone: as measured at loading (rig.js findBones), the others (eyes, base of the thumb, …) from the skin ----
const rests = new WeakMap();
function restOf(character, B) {
  let list = rests.get(character);
  if (!list) {
    const bind = new Map(), m = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3(); list = [];
    character.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.bones.forEach((b, i) => { if (!bind.has(b)) bind.set(b, o.skeleton.boneInverses[i].clone().invert()); }); });
    const known = new Map([...B.torso, ...B.bind]);
    for (const [b, w] of bind) if (known.has(b)) list.push([b, known.get(b)]); else if (bind.has(b.parent)) { const q = new THREE.Quaternion(); m.copy(bind.get(b.parent)).invert().multiply(w).decompose(p, q, s); list.push([b, q]); }
    rests.set(character, list); fingerSkins(character, B);
  }
  return list;
}

// Outermost points of the skin that goes along with each bone of fingers and thumb (all but the first of a finger: at the knuckle bending does not help), in the axes of that bone. A bone does not
// carry only the skin round itself: in some models it also moves (part of) the finger next to it, up to 2.7 cm away (Erika Archer, left index finger). So the skin itself, not a radius.
const skins = new WeakMap(), AROUND = []; for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) for (let z = -2; z <= 2; z++) if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) === 2) AROUND.push([x, y, z]); // 98 directions
function fingerSkins(character, B) {
  const all = new Map(), v = new THREE.Vector3(); for (const n of HANDS) for (const ch of [...B[n + 'Grip'].chains, B[n + 'Grip'].thumb]) for (const b of ch.bones.slice(1)) all.set(b, []);
  character.traverse((o) => {
    if (!o.isSkinnedMesh) return; const { position, skinIndex, skinWeight } = o.geometry.attributes, { bones, boneInverses } = o.skeleton;
    for (let i = 0; i < position.count; i++) { let k = 0; for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, k)) k = j; const at = skinIndex.getComponent(i, k), list = all.get(bones[at]); if (list) list.push(v.fromBufferAttribute(position, i).applyMatrix4(o.bindMatrix).applyMatrix4(boneInverses[at]).clone()); }
  });
  for (const [b, list] of all) { const far = new Set(); if (list.length) for (const [x, y, z] of AROUND) { let best = null, most = -Infinity; for (const p of list) { const d = p.x * x + p.y * y + p.z * z; if (d > most) { most = d; best = p; } } far.add(best); } skins.set(b, [...far]); }
}

// The character in its T-pose, facing the wall, at the origin → a function that puts everything back (cloth.js measures in it)
export function tPose(c) {
  const { character: ch, B } = c, keep = [ch.position.clone(), ch.quaternion.clone(), restOf(ch, B).map(([b]) => [b, b.quaternion.clone()])];
  for (const [b, q] of restOf(ch, B)) b.quaternion.copy(q); ch.position.set(0, 0, 0); ch.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI); ch.updateMatrixWorld(true);
  return () => { for (const [b, q] of keep[2]) b.quaternion.copy(q); ch.position.copy(keep[0]); ch.quaternion.copy(keep[1]); ch.updateMatrixWorld(true); };
}

// ---- the whole body ----
export function drawPose(c, P, grips) {
  const { B, anat: an, character: ch } = c;
  const readOff = P.look === undefined;
  for (const [b, q] of restOf(ch, B)) if (!readOff || !B.torso.some(([t]) => t === b)) b.quaternion.copy(q);
  ch.updateMatrixWorld(true);

  // Torso: pelvis, then the bend divided over the spine bones; the hip joints in their place
  const pelvis = axesOf(P.pelvis), chain = c.torsoModel.chain, part = new THREE.Quaternion();
  const bend = (q) => { part.identity().slerp(q, 1 / chain.length); for (const b of chain) rotateWorld(b, part); };
  if (readOff) bend(frameTurn(an.axes(B.hips), an.axes(an.chest)).invert());
  ch.quaternion.premultiply(frameTurn(an.axes(B.hips), pelvis)).normalize(); ch.updateMatrixWorld(true); // (it goes on from the frame before: with the pelvis turned more than 60 degrees a rounding error grows every frame, and without normalize the body is torn after some seconds: tools/drawTest.js)
  bend(frameTurn(pelvis, axesOf(P.chest)));
  ch.position.add(V(P.hip.lf).add(V(P.hip.rf)).sub(wp(B.lf[0])).sub(wp(B.rf[0])).multiplyScalar(0.5)); ch.updateMatrixWorld(true);

  // Neck and head: straight on the chest, turned by P.look
  if (P.look) for (const [b, share] of [[B.neck, NECK_SHARE], [B.head, 1 - NECK_SHARE]]) rotateWorld(b, new THREE.Quaternion().setFromAxisAngle(V(P.look.k), share * P.look.a));

  for (const n of HANDS) drawArm(c, P, n, grips[n]);
  for (const n of FEET) drawLeg(c, P, n);
}

// Upper and lower bone from the three joints of P. The bones start where the parent bone ends: the directions of P are used, not its places.
// → { d, s: directions, ant: front of the first bone, bend: angle between the two (rad) }; back = -1: the second bone folds backward (knee)
function twoBones(root, mid, end, hint, back) {
  const d = V(mid).sub(V(root)).normalize(), s = V(end).sub(V(mid)).normalize(), fold = s.clone().addScaledVector(d, -s.dot(d));
  const ant = hint ? perp(V(hint), d) : fold.multiplyScalar(back).normalize();
  return { d, s, ant, bend: Math.acos(Math.max(-1, Math.min(1, d.dot(s)))) };
}

// forearm: thumb side and palm side when it is not rotated (as placeArm); s = its direction
function plainArm(P, n) {
  const { d, s, ant, bend } = twoBones(P.sh[n], P.el[n], P.wr[n], P.elAnt?.[n], 1), thumb0 = perp(ant.clone().multiplyScalar(Math.cos(bend)).addScaledVector(d, -Math.sin(bend)), s);
  return { d, s, ant, thumb0, palm0: new THREE.Vector3().crossVectors(s, thumb0).multiplyScalar(-SIDE[n]) };
}
const wanted = (P, g, n, F) => (g && P.handAx?.[n] ? turnedDirs(P.handAx[n], SIDE[n]) : handDirs(g, n, F));
// does the turn in space take the forearm past half a turn somewhere in this reach? (looked at once per reach)
const flipped = new WeakMap();
function flips(c, g, n) {
  const r = g?.reach; if (!r) return false; if (flipped.has(r)) return flipped.get(r); let was = null, yes = false;
  for (const { u, P } of r.air) { const { s, thumb0, palm0 } = plainArm(P, n), want = wanted(P, { ...g, u }, n, c.standF), across = perp(want.thumb, want.fingers), pro = c.anat.twist(across.clone().multiplyScalar(want.fingers.dot(s)).addScaledVector(want.fingers, -across.dot(s)).normalize(), thumb0, palm0); if (was !== null && Math.abs(pro - was) > 180) yes = true; was = pro; }
  flipped.set(r, yes); return yes;
}

function drawArm(c, P, n, g) {
  const { B, anat: an } = c, clav = B.clav[n], [up, low] = B[n];
  if (clav) { // the shoulder joint in its place (a computed pose has the clavicle at rest, a pose read off the model may have it raised)
    raiseClavicle(clav, B.bind.get(clav), 0); const o = wp(clav);
    rotateWorld(clav, new THREE.Quaternion().setFromUnitVectors(wp(up).sub(o).normalize(), V(P.sh[n]).sub(o).normalize()));
  }
  const { d, s, ant, thumb0, palm0 } = plainArm(P, n);
  an.setFrame(up, d, ant);
  const want = wanted(P, g, n, c.standF), z = an.zero[n], R = an.range('arm', {}), part = (k) => { const { from, to } = g.reach; return Math.max(R[k][0], Math.min(R[k][1], from[k] + (to[k] - from[k]) * progress(g.u))); };
  const hand = flips(c, g, n) ? an.handFrom(s, thumb0, palm0, z, part('pro'), part('wflex'), part('wdev')) : want ? an.handWithin(s, thumb0, palm0, want.fingers, want.thumb, z) : an.handFrom(s, thumb0, palm0, z, 0, 0, 0); // free: straight along the forearm
  const p = PRO_SHARE * hand.pro * D;
  an.setFrame(low, s, thumb0.multiplyScalar(Math.cos(p)).addScaledVector(palm0, Math.sin(p)));
  drawHand(B[n + 'Grip'], n, hand, g, P.handAx?.[n]);
}

function drawLeg(c, P, n) {
  const { B, anat: an } = c, [up, low, foot] = B[n], { d, s, ant, bend } = twoBones(P.hip[n], P.kn[n], P.an[n], P.knAnt?.[n], -1);
  an.setFrame(up, d, ant);
  const front = perp(ant.clone().multiplyScalar(Math.cos(bend)).addScaledVector(d, Math.sin(bend)), s), inner = new THREE.Vector3().crossVectors(s, front).multiplyScalar(-SIDE[n]);
  const toe = V(P.toe[n]).sub(V(P.an[n])).normalize(), z = an.zero[n];
  const line = P.footAx?.[n]?.sole ? V(P.footAx[n].sole) : an.sole(n, toe, P.footAx?.[n] ? V(P.footAx[n].r) : an.axes(foot).r).so; // (which part of the turn is in the shin: as the calculation has it)
  const k = (P.krot?.[n] ?? z.krot + shinTurn(an.twist(line, front, inner) - z.krot, bend / D, an.joints)) * D;
  an.setFrame(low, s, front.multiplyScalar(Math.cos(k)).addScaledVector(inner, Math.sin(k)));
  an.setFrame(foot, toe, P.footAx?.[n] ? V(P.footAx[n].r) : an.axes(low).r, 'r');
}

// ---- hand and fingers ----
// Direction of fingers and thumb side: that of the hold, in the air on the way from the old to the new one. null = free hand
function handDirs(g, n, F) {
  if (!g) return null; if (g.hold) return gripDirs(g.hold, SIDE[n], F);
  const a = gripDirs(g.from, SIDE[n], F), b = gripDirs(g.to, SIDE[n], F), q = new THREE.Quaternion().slerp(basis(b.fingers, b.thumb).multiply(basis(a.fingers, a.thumb).invert()), progress(g.u));
  return { fingers: a.fingers.clone().applyQuaternion(q), thumb: a.thumb.clone().applyQuaternion(q) };
}
// fingers and thumb of a hand that is turned about the edge of its hold, or on its way to or from such a hold (stancePose.js HAND): the same axes as in the calculation
function turnedDirs({ side, up, out }, s) { return { fingers: V(up).multiplyScalar(GRIP_FINGERS.y).addScaledVector(V(out), GRIP_FINGERS.z), thumb: V(side).multiplyScalar(-s) }; }
const basis = (fingers, thumb) => { const x = perp(thumb, fingers); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, fingers, new THREE.Vector3().crossVectors(x, fingers))); };

const _q = new THREE.Quaternion();
function curl(ch, axis, a) { ch.bones.forEach((b, i) => b.quaternion.copy(ch.base[i]).multiply(_q.setFromAxisAngle(axis, a * (i === 2 ? 0.8 : 1)))); ch.bones[0].updateMatrixWorld(true); }
// Own axis (with sign) about which the fingers bend towards the palm
const axisOf = new WeakMap();
function curlAxis(g, palm) {
  let best = axisOf.get(g);
  if (!best) {
    const ch = g.chains[0]; let most = -Infinity;
    for (let i = 0; i < 6; i++) {
      const axis = new THREE.Vector3().setComponent(i % 3, i < 3 ? 1 : -1); curl(ch, axis, 0); const p = wp(ch.tip); curl(ch, axis, 0.6);
      const s = wp(ch.tip).sub(p).dot(palm); if (s > most) { most = s; best = axis; }
    }
    axisOf.set(g, best);
  }
  return best;
}
const turnedOn = (hold) => leanOf(hold.type, holdFrame(hold).z.toArray()) > 0; // (a hold about which the hand can turn)
// How far finger ch bends until its tip lies on the hold; off = how far the hand is away from its place on that hold (world)
function touching(ch, axis, hold, off) {
  const box = holdBox(hold).clone().expandByScalar(SKIN), H = holdFrame(hold), on = (a) => { curl(ch, axis, a); return box.containsPoint(H.toLocal(wp(ch.tip).sub(off))); };
  if (turnedOn(hold)) { // the hand points at the wall here: straight fingers would go through it. Smallest bend with the tip on the hold and in front of the wall (steps of 1 degree)
    for (let a = 0; a <= CURL_MAX; a += D) if (on(a) && H.toLocal(wp(ch.tip).sub(off)).z >= TIP) return a;
  }
  if (on(0)) return 0; if (!on(CURL_MAX)) return CURL_MISS;
  let lo = 0, hi = CURL_MAX; for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (on(m)) hi = m; else lo = m; }
  return hi;
}
// ROOM. A finger bends further until none of its joints is nearer than `need` (m) to the wall and none of its skin is in it: an open hand below a roof would otherwise go through it. a = the bend it has.
// Not possible → the bend with the most room. The thumb the same. (Bend in steps of 5 degrees, then halved: the bend follows the hand without jumps.)
const FAR = 0.06, _p = new THREE.Vector3(); // m: a joint this far from the wall has no skin near it
function gap(ch, need) { // m: room of the joints, or `need` minus how deep the skin is in the wall
  let d = need; for (const b of [...ch.bones.slice(1), ch.tip]) { const r = wall.shape.dist(wp(b), FAR); d = Math.min(d, r); if (r < FAR) for (const p of skins.get(b) || []) d = Math.min(d, need + wall.shape.dist(_p.copy(p).applyMatrix4(b.matrixWorld), 1e-3)); }
  return d;
}
function roomFor(ch, axis, a, need) {
  curl(ch, axis, a); let best = a, most = gap(ch, need); if (most >= need) return;
  for (let lo = a; lo < CURL_MAX;) {
    let hi = Math.min(CURL_MAX, lo + 5 * D); curl(ch, axis, hi); const d = gap(ch, need); if (d > most) { most = d; best = hi; }
    if (d >= need) { for (let k = 0; k < 6; k++) { const m = (lo + hi) / 2; curl(ch, axis, m); if (gap(ch, need) < need) lo = m; else hi = m; } best = hi; break; }
    lo = hi;
  }
  curl(ch, axis, best);
}
// TWO HANDS ON ONE HOLD: a thumb that stands out reaches 6.7-7.5 cm from the middle of the hand, the palm 4-4.7 cm, and there are 9-10 cm between the two (drawn skin of Erika). So the thumb goes against the
// side of the fingers, as with fingers and thumb closed: turned in the plane of the palm until it points the way of the fingers. part = 0-1. → its bones without a bend
const THUMB_IN = 0.4; // rad past the direction of the fingers, partly under the index finger: then only the bases of the thumbs touch, 1.0 cm deep (measured; skin gives way) [assumption]
function thumbIn(g, dirs, part) {
  const b = g.thumb.bones[0]; g.thumb.bones.forEach((x, i) => x.quaternion.copy(g.thumb.base[i])); g.hand.updateMatrixWorld(true);
  const d = wp(g.thumb.bones.at(-1)).sub(wp(b)), x = perp(dirs.thumb, dirs.fingers), k = new THREE.Vector3().crossVectors(x, dirs.fingers).normalize(), a = Math.atan2(d.dot(x), d.dot(dirs.fingers));
  const p = b.parent.getWorldQuaternion(new THREE.Quaternion()); const turn = p.clone().invert().multiply(new THREE.Quaternion().setFromAxisAngle(k, (Math.max(0, a) + THUMB_IN) * part)).multiply(p);
  return g.thumb.base.map((q, i) => (i ? q : turn.multiply(q)));
}
function drawHand(g, n, dirs, state, ax = null) { // ax = the hand as the calculation has it, on a hold about which it can turn
  const cur = basis(wp(g.mid).sub(wp(g.hand)).normalize(), wp(g.index).sub(wp(g.pinky)).normalize());
  rotateWorld(g.hand, basis(dirs.fingers, dirs.thumb).multiply(cur.invert()));
  const axis = curlAxis(g, new THREE.Vector3().crossVectors(dirs.fingers, dirs.thumb).multiplyScalar(-SIDE[n]));
  const open = !state ? 1 : state.hold ? 0 : openAt(state.u), off = new THREE.Vector3(); let hold = state?.hold;
  if (state && !hold) { const near = state.u < (OPENED + CLOSING) / 2 ? 'from' : 'to'; hold = state[near]; if (ax) { const H = holdFrame(hold); off.copy(V(ax.p)).sub(V(contactOf(state.wrists[near].toArray(), H.y.toArray(), H.z.toArray()))); } else off.copy(wp(g.hand)).sub(state.wrists[near]); } // bent as on the hold it leaves or goes to
  for (const ch of g.chains) { const shut = open < 1 ? touching(ch, axis, hold, off) : LOOSE; const a = shut + (Math.min(LOOSE, shut) - shut) * open; roomFor(ch, axis, a, TIP); } // (also on a hold: on a narrow edge the tip can lie on the hold and still behind the plane of the wall)
  const t = THUMB[0] + (THUMB[1] - THUMB[0]) * open, th = { bones: g.thumb.bones, base: state?.close ? thumbIn(g, dirs, state.close) : g.thumb.base, tip: g.thumb.bones.at(-1) }; th.tip = th.tip.children.find((b) => /Thumb4$/.test(b.name)) || th.tip; // (its real tip)
  th.bones.forEach((b, i) => b.quaternion.copy(th.base[i]).multiply(_q.setFromAxisAngle(axis, t)));
  g.hand.updateMatrixWorld(true); if (gap(th, TIP) < TIP) roomFor(th, axis, t, TIP);
  else g.thumb.bones.forEach((b, i) => b.quaternion.copy(th.base[i]).multiply(_q.setFromAxisAngle(axis, t)));
  g.hand.updateMatrixWorld(true);
}
