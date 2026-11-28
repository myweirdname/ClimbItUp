// Proef: Mixamo-personage met motion-capture klim/hang-animaties aan de wand
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { createWall } from '../src/wall.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc7e8);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 100);
camera.position.set(1.6, 2.0, 3.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.4, 0);
scene.add(new THREE.HemisphereLight(0xdfefff, 0x5a6b3a, 1.0));
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.position.set(3, 8, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 4, bottom: -2 });
scene.add(sun);
const wall = createWall(scene);

const info = document.getElementById('info');
const log = (s) => { info.textContent += s + '\n'; };

const BASE = '../assets/mixamo/';
const CHARACTER = 'Ch24_nonPBR.fbx';
const ANIMS = ['Hanging Idle', 'Hanging', 'Climbing', 'Climbing2', 'Climbing3', 'Climbing Down', 'Free Hang Hop Right'];

const loader = new FBXLoader();
const load = (f) => new Promise((res, rej) => loader.load(BASE + encodeURIComponent(f), res, undefined, rej));

let mixer, character, current;
const actions = {};

async function main() {
  const t0 = performance.now();
  character = await load(CHARACTER);
  character.scale.setScalar(0.01); // Mixamo werkt in cm
  character.traverse((o) => {
    // frustumCulled uit: bij animaties met verplaatsing in het heupbot ligt de bounding sphere
    // niet meer rond het lichaam en zou three.js het personage onterecht niet tekenen
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; }
  });
  // klimmer kijkt naar de wand (-z)
  character.rotation.y = Math.PI;
  character.position.set(0, 0, 0.35);
  scene.add(character);
  mixer = new THREE.AnimationMixer(character);

  const box = new THREE.Box3().setFromObject(character);
  log(`personage: ${(performance.now() - t0).toFixed(0)} ms, hoogte ${(box.max.y - box.min.y).toFixed(2)} m`);
  let bones = 0;
  character.traverse((o) => { if (o.isBone) bones++; });
  log(`botten: ${bones}`);

  const btns = document.getElementById('buttons');
  btns.textContent = '';
  for (const name of ANIMS) {
    try {
      const a = await load(name + '.fbx');
      const clip = a.animations[0];
      clip.name = name;
      actions[name] = mixer.clipAction(clip);
      const b = document.createElement('button');
      b.textContent = `${name} (${clip.duration.toFixed(1)}s)`;
      b.onclick = () => play(name);
      btns.appendChild(b);
    } catch (e) {
      log(`fout bij ${name}: ${e.message}`);
    }
  }
  play('Hanging Idle');
}

function play(name) {
  const next = actions[name];
  if (current && current !== next) current.fadeOut(0.3);
  next.reset().fadeIn(0.3).play();
  current = next;
}

document.getElementById('pause').onchange = (e) => { if (mixer) mixer.timeScale = e.target.checked ? 0 : +document.getElementById('speed').value; };
document.getElementById('speed').oninput = (e) => { if (mixer && !document.getElementById('pause').checked) mixer.timeScale = +e.target.value; };

// ---------- IK: handen op de grepen ----------
// Two-bone IK (klassieke analytische methode): schouder-elleboog-hand of heup-knie-voet.
const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _bq = new THREE.Quaternion();
const wp = (o) => o.getWorldPosition(new THREE.Vector3());
const clamp1 = (x) => Math.max(-1, Math.min(1, x));
function rotateWorld(bone, q) {
  bone.parent.getWorldQuaternion(_pq);
  bone.getWorldQuaternion(_bq);
  bone.quaternion.copy(_pq.invert().multiply(q.clone().multiply(_bq)));
  bone.updateMatrixWorld(true);
}
function twoBoneIK(upper, lower, end, target) {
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
  // daarna de hele arm richten op het doel
  const from = wp(end).sub(a).normalize(), to = target.clone().sub(a).normalize();
  rotateWorld(upper, _q.setFromUnitVectors(from, to));
}

const holds = wall.holds;
const holdById = (id) => holds.find((h) => h.id === id);
// Welke greep elke hand vasthoudt
const gripHold = { lh: holdById(0), rh: holdById(1) };
// Polspositie uit de echte vorm van de greep: net onder de bovenrand en voor de voorkant,
// zodat de knokkels bij de bovenrand liggen en de vingers erover kunnen haken.
function wristTarget(hold) {
  const box = new THREE.Box3().setFromObject(hold.mesh);
  return new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y - 0.075, box.max.z + 0.04);
}
const target = { lh: wristTarget(gripHold.lh), rh: wristTarget(gripHold.rh) };
let useIK = true;
const SHOULDER_Z = 0.27;
const B = {};
function bones() {
  if (B.lh) return B;
  const g = (n) => character.getObjectByName('mixamorig' + n);
  B.lh = [g('LeftArm'), g('LeftForeArm'), g('LeftHand')];
  B.rh = [g('RightArm'), g('RightForeArm'), g('RightHand')];
  B.lf = [g('LeftUpLeg'), g('LeftLeg'), g('LeftFoot'), g('LeftToeBase')];
  B.rf = [g('RightUpLeg'), g('RightLeg'), g('RightFoot'), g('RightToeBase')];
  B.body = [[g('Hips'), 0.2], [g('Spine2'), 0.2], [g('Head'), 0.16]];
  for (const [k, s] of [['lhGrip', 'Left'], ['rhGrip', 'Right']]) {
    // per vinger een keten van 3 kootjes + vingertop; basishouding bewaard om telkens opnieuw op te bouwen
    const chains = [];
    for (const f of FINGERS) {
      const bonesF = [1, 2, 3].map((i) => g(`${s}Hand${f}${i}`));
      if (bonesF.some((x) => !x)) continue;
      chains.push({ name: f, bones: bonesF, base: bonesF.map((x) => x.quaternion.clone()), tip: g(`${s}Hand${f}4`) || bonesF[2] });
    }
    const thumbBones = [2, 3].map((i) => g(`${s}HandThumb${i}`)).filter(Boolean);
    const thumb = { bones: thumbBones, base: thumbBones.map((x) => x.quaternion.clone()) };
    B[k] = { hand: g(s + 'Hand'), mid: g(`${s}HandMiddle1`), index: g(`${s}HandIndex1`), pinky: g(`${s}HandPinky1`), chains, thumb, curl: null };
    if (!B[k].mid || !B[k].index || !B[k].pinky || !chains.length) B[k] = null;
  }
  return B;
}
function applyIK() {
  if (!character || !useIK) return;
  const b = bones();
  target.lh = wristTarget(gripHold.lh);
  target.rh = wristTarget(gripHold.rh);
  character.updateMatrixWorld(true);
  // 1. lichaam verschuiven zodat het midden van de handen bij het midden van de grepen ligt
  const handMid = wp(b.lh[2]).add(wp(b.rh[2])).multiplyScalar(0.5);
  const holdMid = target.lh.clone().add(target.rh).multiplyScalar(0.5);
  character.position.add(holdMid.sub(handMid));
  character.updateMatrixWorld(true);
  // schouders dicht bij de wand houden (zoals een klimmer), niet waar de animatie ze zette
  const shZ = (wp(b.lh[0]).z + wp(b.rh[0]).z) / 2;
  character.position.z += SHOULDER_Z - shZ;
  character.updateMatrixWorld(true);
  // romp/hoofd mogen de wand niet raken: anders het hele lichaam naar achter
  let push = 0;
  for (const [bone, minZ] of b.body) push = Math.max(push, minZ - wp(bone).z);
  if (push > 0) { character.position.z += push; character.updateMatrixWorld(true); }
  // 2. elke arm precies op zijn greep
  twoBoneIK(...b.lh, target.lh);
  twoBoneIK(...b.rh, target.rh);
  ikErr = Math.max(wp(b.lh[2]).distanceTo(target.lh), wp(b.rh[2]).distanceTo(target.rh));
  // 3. benen uit de wand houden: per bot net genoeg wegdraaien
  for (const legBones of [b.lf, b.rf]) {
    const [up, low, foot, toe] = legBones;
    keepOut(up, low, 0.12);    // knie
    keepOut(low, foot, 0.09);  // enkel
    keepOut(foot, toe, 0.05);  // tenen
  }
  // 4. hand in grijphouding: handpalm naar de wand, vingers omhoog en gekruld
  grip(b.lhGrip, -1, gripHold.lh);
  grip(b.rhGrip, 1, gripHold.rh);
}

// Draai `bone` zodat `child` minstens op afstand minZ van de wand (z = 0) blijft.
function keepOut(bone, child, minZ) {
  const p = wp(bone), c = wp(child);
  if (c.z >= minZ) return;
  const len = p.distanceTo(c);
  const want = c.clone();
  want.z = minZ;
  // zelfde botlengte behouden: punt op de bol rond `bone` met z = minZ
  const dz = minZ - p.z;
  const r = Math.sqrt(Math.max(len * len - dz * dz, 1e-6));
  const flat = new THREE.Vector2(want.x - p.x, want.y - p.y);
  if (flat.lengthSq() < 1e-8) flat.set(0, -1);
  flat.setLength(r);
  want.set(p.x + flat.x, p.y + flat.y, minZ);
  rotateWorld(bone, _q.setFromUnitVectors(c.sub(p).normalize(), want.sub(p).normalize()));
}

// Grijphouding: oriënteer de hand en krul de vingers.
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];
function grip(g, side, hold) {
  if (!g) return;
  const { hand, mid, index, pinky, chains, thumb } = g;
  // Huidige assen van de hand: vingerrichting en dwarsrichting (pink -> wijsvinger)
  const basisOf = (fing, acr) => {
    const x = acr.clone().addScaledVector(fing, -acr.dot(fing)).normalize();
    const z = new THREE.Vector3().crossVectors(x, fing);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, fing, z));
  };
  const cur = basisOf(wp(mid).sub(wp(hand)).normalize(), wp(index).sub(wp(pinky)).normalize());
  // Gewenst: vingers omhoog en iets naar de wand, handpalm tegen de wand.
  // Hand plat tegen een muur, vingers omhoog: bij de linkerhand wijst de wijsvinger naar rechts (+x).
  const want = basisOf(new THREE.Vector3(0, 1, -0.25).normalize(), new THREE.Vector3(-side, 0, 0));
  rotateWorld(hand, want.multiply(cur.invert()));

  // Krulrichting één keer meten: welke lokale as + richting beweegt de vingertop naar de wand?
  if (!g.curl) g.curl = measureCurl(chains[0]);
  const { axis, sign } = g.curl;
  const setCurl = (ch, c) => {
    ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]).multiply(_q.setFromAxisAngle(axis, c * sign * [1, 1, 0.8][i])));
    ch.bones[0].updateMatrixWorld(true);
  };
  // Elke vinger krult tot de vingertop de greep raakt (halveringsmethode), niet verder
  const box = new THREE.Box3().setFromObject(hold.mesh).expandByScalar(0.006);
  const inside = (ch, c) => { setCurl(ch, c); return box.containsPoint(wp(ch.tip)); };
  for (const ch of chains) {
    let lo = 0, hi = 1.5;
    if (inside(ch, lo)) { setCurl(ch, 0); continue; }     // al in contact
    if (!inside(ch, hi)) { setCurl(ch, 1.1); continue; } // raakt niets: natuurlijke halve krul
    for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (inside(ch, m)) hi = m; else lo = m; }
    setCurl(ch, hi);
  }
  // duim licht gebogen
  thumb.bones.forEach((bn, i) => bn.quaternion.copy(thumb.base[i]).multiply(_q.setFromAxisAngle(axis, 0.4 * sign)));
  hand.updateMatrixWorld(true);
}

function measureCurl(ch) {
  let best = null;
  for (const axis of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) {
    for (const sign of [1, -1]) {
      ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]));
      ch.bones[0].updateMatrixWorld(true);
      const before = wp(ch.tip);
      ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]).multiply(_q.setFromAxisAngle(axis, 0.6 * sign)));
      ch.bones[0].updateMatrixWorld(true);
      // buigen (naar de handpalm) brengt een omhoog wijzende vinger naar beneden en naar de wand
      const d = wp(ch.tip).sub(before);
      const score = -d.y - d.z;
      if (!best || score > best.score) best = { axis, sign, score };
    }
  }
  return best;
}
let ikErr = 0;

// Klik op een greep: de dichtstbijzijnde hand gaat ernaartoe
const ray = new THREE.Raycaster();
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  const hit = ray.intersectObjects(holds.map((h) => h.mesh))[0];
  if (!hit) return;
  const hold = hit.object.userData.hold;
  const p = wristTarget(hold);
  const side = p.distanceTo(target.lh) < p.distanceTo(target.rh) ? 'lh' : 'rh';
  gripHold[side] = hold;
});
const ikBox = document.createElement('label');
ikBox.innerHTML = '<input type="checkbox" checked> handen op grepen (IK)';
ikBox.querySelector('input').onchange = (e) => { useIK = e.target.checked; if (!useIK) character.position.set(0, 0, 0.35); };
document.getElementById('ui').insertBefore(ikBox, info);

const clock = new THREE.Clock();
function frame() {
  const dt = clock.getDelta();
  if (mixer) mixer.update(dt);
  applyIK();
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
frame();
main().catch((e) => log('FOUT: ' + e.message));
window.mx = { scene, camera, controls, actions, play, applyIK, target, holds, bones,
  gripHold, holdById, get ikErr() { return ikErr; }, get character() { return character; }, get mixer() { return mixer; }, render: () => renderer.render(scene, camera) };
