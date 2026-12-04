// Herbruikbare stukken om een Mixamo-personage aan de wand te zetten:
// two-bone IK, botsing met de wand, grip van de hand, voetplaatsing.
// Wand = vlak z = 0, klimmer staat aan de +z kant en kijkt naar -z.
import * as THREE from 'three';

const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _bq = new THREE.Quaternion();
export const wp = (o) => o.getWorldPosition(new THREE.Vector3());
const clamp1 = (x) => Math.max(-1, Math.min(1, x));

// Draai een bot met een rotatie in wereldcoördinaten
export function rotateWorld(bone, q) {
  bone.parent.getWorldQuaternion(_pq);
  bone.getWorldQuaternion(_bq);
  bone.quaternion.copy(_pq.invert().multiply(q.clone().multiply(_bq)));
  bone.updateMatrixWorld(true);
}

// Klassieke analytische two-bone IK (schouder-elleboog-pols of heup-knie-enkel).
// Het buigvlak blijft dat van de animatie.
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

// Draai de knie (of elleboog) rond de as heup→enkel, zonder dat de voet beweegt.
// `dir` = gewenste richting waarin de knie wijst; `amount` 0..1 hoe sterk.
export function swingJoint(upper, lower, end, dir, amount) {
  const a = wp(upper), b = wp(lower), c = wp(end);
  const axis = c.clone().sub(a).normalize();
  const cur = b.clone().sub(a);
  cur.addScaledVector(axis, -cur.dot(axis));
  const want = dir.clone().addScaledVector(axis, -dir.dot(axis));
  if (cur.lengthSq() < 1e-8 || want.lengthSq() < 1e-8) return;
  cur.normalize();
  want.normalize();
  const ang = Math.atan2(new THREE.Vector3().crossVectors(cur, want).dot(axis), cur.dot(want)) * amount;
  rotateWorld(upper, _q.setFromAxisAngle(axis, ang));
}

// Kies voor elleboog/knie de eerste richting uit `dirs` (rond de lijn begin→eind) waarvoor ok(positie van het
// gewricht) klopt (vrij van wand en lichaam) én test(richting) (bv. niet te sterk verdraaid). Lukt test nergens,
// dan de eerste die ok is; lukt ook dat niet, de laatste. Past niets toe; geeft de richting terug (of null bij
// een gestrekt ledemaat). Toepassen met swingJoint(..., richting, 1).
export function pickSwivel(upper, lower, end, dirs, ok, test) {
  const a = wp(upper), b = wp(lower), c = wp(end);
  const axis = c.clone().sub(a).normalize();
  const off = b.clone().sub(a);
  const along = off.dot(axis);
  const r = off.addScaledVector(axis, -along).length();
  if (r < 0.01) return null;
  const center = a.clone().addScaledVector(axis, along);
  let last = null, fallback = null;
  for (const d of dirs) {
    const p = d.clone().addScaledVector(axis, -d.dot(axis));
    if (p.lengthSq() < 1e-6) continue;
    p.normalize();
    last = p;
    if (ok && !ok(center.clone().addScaledVector(p, r))) continue;
    if (!fallback) fallback = p;
    if (!test || test(p)) return p;
  }
  return fallback || last;
}

// Sleutelbeen: vanaf de rustpositie `bind` omhoog draaien met hoek `raise` (rad), zodat de schouder meegaat
// als de arm boven het hoofd gaat (scapulohumeraal ritme: ~1/3 van de armheffing boven ~30°).
export function raiseClavicle(clav, bind, raise) {
  clav.quaternion.copy(bind);
  clav.updateMatrixWorld(true);
  if (raise <= 0) return;
  const p = wp(clav), arm = wp(clav.children.find((x) => x.isBone) || clav);
  const v = arm.sub(p).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const to = v.clone().multiplyScalar(Math.cos(raise)).addScaledVector(up, Math.sin(raise)).normalize();
  rotateWorld(clav, _q.setFromUnitVectors(v, to));
}

// Draai `bone` zodat `child` minstens op afstand minZ van de wand blijft.
export function keepOut(bone, child, minZ) {
  const p = wp(bone), c = wp(child);
  if (c.z >= minZ) return;
  const len = p.distanceTo(c);
  const dz = minZ - p.z;
  const r = Math.sqrt(Math.max(len * len - dz * dz, 1e-6));
  const flat = new THREE.Vector2(c.x - p.x, c.y - p.y);
  if (flat.lengthSq() < 1e-8) flat.set(0, -1);
  flat.setLength(r);
  const want = new THREE.Vector3(p.x + flat.x, p.y + flat.y, minZ);
  rotateWorld(bone, _q.setFromUnitVectors(c.sub(p).normalize(), want.sub(p).normalize()));
}

// Richt een bot zodat de richting bot→kind naar `dir` wijst
export function aim(bone, child, dir, amount = 1) {
  const from = wp(child).sub(wp(bone)).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(from, dir.clone().normalize());
  rotateWorld(bone, new THREE.Quaternion().slerp(q, amount));
}

// Draaiing van een bot om zijn eigen lengteas (lokale Y bij Mixamo) t.o.v. de rustpositie, in radialen
export function twistOf(bone, bind) {
  const rel = bind.clone().invert().multiply(bone.quaternion);
  return 2 * Math.atan2(rel.y, rel.w);
}
// Begrens die draaiing tot ±max (gewrichten kunnen maar beperkt om hun as draaien)
// Rond ±180° is niet te zeggen aan welke kant de grens ligt; dan blijven we aan de kant van het vorige beeld
// (anders klapt het bot in één beeld van +max naar −max: zichtbaar "verspringen").
export function limitTwist(bone, bind, max) {
  const t = twistOf(bone, bind);
  const wrapped = Math.atan2(Math.sin(t), Math.cos(t));
  const last = bone.userData.twist;
  if (Math.abs(wrapped) <= max) { bone.userData.twist = wrapped; return; }
  const side = last != null && Math.abs(wrapped) > Math.PI - 0.8 ? Math.sign(last) || 1 : Math.sign(wrapped);
  bone.userData.twist = side * max;
  const fix = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), side * max - wrapped);
  bone.quaternion.multiply(fix);
  bone.updateMatrixWorld(true);
}

// ---------- Grepen ----------
export const holdBox = (hold) => new THREE.Box3().setFromObject(hold.mesh);

// Polspositie: knokkels bij de bovenrand van de greep, zodat de vingers erover haken
// Delen twee handen (of voeten) dezelfde greep ("matchen"), dan krijgt elk zijn eigen helft:
// side = -1 links, +1 rechts, shared = true als de andere hand/voet op dezelfde greep zit.
function sideX(box, side, shared) {
  const cx = (box.min.x + box.max.x) / 2;
  if (!shared) return cx;
  const quarter = Math.max((box.max.x - box.min.x) / 4, 0.045);
  return cx + side * quarter;
}
export function wristTarget(hold, side = 0, shared = false) {
  const box = holdBox(hold);
  return new THREE.Vector3(sideX(box, side, shared), box.max.y - 0.075, box.max.z + 0.04);
}
// Voet: tenen op de bovenkant van de greep, enkel erboven en iets van de wand af
export function footTargets(hold, side = 0, shared = false) {
  const box = holdBox(hold);
  const cx = sideX(box, side, shared);
  return {
    ankle: new THREE.Vector3(cx, box.max.y + 0.08, box.max.z + 0.1),
    toe: new THREE.Vector3(cx, box.max.y + 0.02, box.max.z - 0.01),
  };
}

// ---------- Skelet ----------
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
  // rustpositie (T-pose) van arm- en beenbotten, om draaiing om de eigen as te kunnen begrenzen
  B.clav = { lh: g('LeftShoulder'), rh: g('RightShoulder') };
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

// Grip: hand met handpalm naar de wand, vingers krullen tot ze de greep raken.
// hold = null → open hand (tijdens het reiken), `open` 0..1 hoe ver geopend.
export function grip(g, side, hold, open = 0) {
  const { hand, mid, index, pinky, chains, thumb } = g;
  const basisOf = (fing, acr) => {
    const x = acr.clone().addScaledVector(fing, -acr.dot(fing)).normalize();
    const z = new THREE.Vector3().crossVectors(x, fing);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, fing, z));
  };
  const cur = basisOf(wp(mid).sub(wp(hand)).normalize(), wp(index).sub(wp(pinky)).normalize());
  // Hand plat tegen de muur, vingers omhoog: bij de linkerhand wijst de wijsvinger naar rechts (+x)
  const want = basisOf(new THREE.Vector3(0, 1, -0.25).normalize(), new THREE.Vector3(-side, 0, 0));
  const q = want.multiply(cur.invert());
  rotateWorld(hand, new THREE.Quaternion().slerp(q, 1 - open * 0.5));

  if (!g.curl) g.curl = measureCurl(chains[0]);
  const { axis, sign } = g.curl;
  const setCurl = (ch, c) => {
    ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]).multiply(_q.setFromAxisAngle(axis, c * sign * [1, 1, 0.8][i])));
    ch.bones[0].updateMatrixWorld(true);
  };
  if (!hold) {
    for (const ch of chains) setCurl(ch, 0.35 * (1 - open));
  } else {
    const box = holdBox(hold).expandByScalar(0.006);
    const inside = (ch, c) => { setCurl(ch, c); return box.containsPoint(wp(ch.tip)); };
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

// Welke lokale as + richting buigt een vinger (vingertop naar beneden en naar de wand)?
function measureCurl(ch) {
  let best = null;
  for (const axis of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) {
    for (const sign of [1, -1]) {
      ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]));
      ch.bones[0].updateMatrixWorld(true);
      const before = wp(ch.tip);
      ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]).multiply(_q.setFromAxisAngle(axis, 0.6 * sign)));
      ch.bones[0].updateMatrixWorld(true);
      const d = wp(ch.tip).sub(before);
      const score = -d.y - d.z;
      if (!best || score > best.score) best = { axis, sign, score };
    }
  }
  return best;
}
