// Klimlus-proef: Mixamo-personage in "Braced Hang", handen én voeten op grepen,
// lichaam geplaatst door de houdingsplanner, reiken naar een nieuwe greep.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createWall } from '../src/wall.js';
import { Climber, contactPoint } from '../src/climber.js';
import { wp, twoBoneIK, swingJoint, keepOut, aim, wristTarget, footTargets, findBones, grip, limitTwist } from './rig.js';

// ---------- Scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc7e8);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 100);
camera.position.set(1.2, 1.8, 3.4);
const controls = new OrbitControls(camera, renderer.domElement);
controls.mouseButtons = { LEFT: -1, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.target.set(0, 1.2, 0);
controls.enablePan = false;
scene.add(new THREE.HemisphereLight(0xdfefff, 0x5a6b3a, 1.0));
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.position.set(3, 8, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 });
scene.add(sun, sun.target);
const wall = createWall(scene);
const H = (id) => wall.holds.find((h) => h.id === id);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// De bestaande houdingsplanner (klimregels) bepaalt waar het bekken hangt
const planner = new Climber(new THREE.Scene());

// ---------- Toestand ----------
const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const isHand = (n) => n === 'lh' || n === 'rh';
const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
const NAMES = { lh: 'L hand', rh: 'R hand', lf: 'L voet', rf: 'R voet' };
const START = { lh: 0, rh: 1, lf: 2, rf: 3 };
const contact = {};
let move = null;        // { limb, hold, fromWrist/fromAnkle, t, dur }
let selected = null;
let plan = null;
const hipGoal = new THREE.Vector3();
const HIP_Z = 0.28;                 // heupen dicht bij de wand
const LEAN_FEET = 0.2;              // bovenlijf ~11° naar achter gekanteld met voeten op de wand
const LEAN_HANG = 0.0;              // zonder voeten hangt het lichaam recht onder de handen
let leanNow = LEAN_FEET;
const YAW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const IDLE_CALM = Number(new URLSearchParams(location.search).get('calm') ?? 0.6); // 0 = volle animatie, 1 = stil

function reset() {
  for (const n of LIMBS) contact[n] = H(START[n]);
  move = null;
  selected = null;
  plan = planner.plan(plannedContacts(), null);
  hipGoal.copy(plan);
}
const plannedContacts = (extra) => {
  const list = [];
  for (const n of LIMBS) if (contact[n]) list.push({ name: n, pos: contactPoint(contact[n], n) });
  if (move) list.push({ name: move.limb, pos: contactPoint(move.hold, move.limb) });
  if (extra) {
    const i = list.findIndex((c) => c.name === extra.name);
    if (i >= 0) list.splice(i, 1);
    list.push(extra);
  }
  return list;
};

// ---------- Regels: mag dit ledemaat naar deze greep? ----------
function check(limb, hold) {
  if (move) return 'Wacht tot de vorige beweging klaar is';
  if (contact[limb] === hold) return 'Staat al op die greep';
  const other = LIMBS.find((o) => o !== limb && isHand(o) !== isHand(limb) && contact[o] === hold);
  if (other) return isHand(limb) ? 'Daar staat je voet' : 'Daar zit je hand';
  if (isHand(limb) && !contact[limb === 'lh' ? 'rh' : 'lh']) return 'Houd minstens één hand vast';
  const next = plannedContacts({ name: limb, pos: contactPoint(hold, limb) });
  const p = planner.plan(next, plan);
  const r = planner.solve(next, new THREE.Vector3(), p);
  if (r.viol > 0.04) return 'Te ver';
  if (p.cost > 0.9) return 'Te onnatuurlijke houding';
  return null;
}
function autoPick(hold) {
  const high = hold.pos.y > hipGoal.y + 0.1;
  const groups = high ? [['lh', 'rh'], ['lf', 'rf']] : [['lf', 'rf'], ['lh', 'rh']];
  for (const g of groups) {
    const ok = g.filter((n) => !check(n, hold))
      .sort((a, b) => contactPoint(contact[a], a).distanceTo(hold.pos) - contactPoint(contact[b], b).distanceTo(hold.pos));
    if (ok.length) return ok[0];
  }
  return null;
}
function startMove(limb, hold) {
  const B = bones;
  const from = isHand(limb) ? wp(B[limb][2]) : wp(B[limb][2]);
  const to = isHand(limb) ? wristTarget(hold) : footTargets(hold).ankle;
  move = { limb, hold, from, t: 0, dur: 0.5 + from.distanceTo(to) * 0.7 };
  contact[limb] = null;
}

// ---------- Personage laden ----------
// Personages: compacte GLB-bestanden in assets/models (gemaakt met tools/convert.html).
// Alle Mixamo-personages delen hetzelfde skelet, dus dezelfde animaties en code werken voor allemaal.
const CHARACTERS = [
  ['Megan', 'Megan.glb'], ['Sophie', 'Sophie.glb'], ['Erika Archer', 'ErikaArcher.glb'],
  ['Ninja', 'Ninja.glb'], ['Amy', 'Amy.glb'], ['X Bot (testpop)', 'XBot.glb'],
];
const charFile = new URLSearchParams(location.search).get('char') || 'Megan.glb';
const sel = document.getElementById('char');
for (const [label, file] of CHARACTERS) sel.add(new Option(label, file, false, file === charFile));
sel.onchange = () => { location.search = '?char=' + encodeURIComponent(sel.value); };

const loader = new FBXLoader();
const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const load = (f) => new Promise((res, rej) => loader.load('../assets/mixamo/' + encodeURIComponent(f), res, undefined, rej));
const loadCharacter = async (f) => (f.endsWith('.glb')
  ? (await gltfLoader.loadAsync('../assets/models/' + encodeURIComponent(f))).scene
  : load(f));
let character, mixer, bones;
const info = document.getElementById('info');

async function main() {
  character = await loadCharacter(charFile);
  // Sommige Mixamo-bestanden gebruiken "mixamorig2..." of "mixamorig:..." als voorvoegsel: gelijktrekken,
  // zodat de animaties (die "mixamorig..." gebruiken) en onze code de botten vinden
  character.traverse((o) => { o.name = o.name.replace(/^mixamorig\d*:?/, 'mixamorig'); });
  character.scale.setScalar(0.01);
  character.rotation.y = Math.PI;
  character.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
  scene.add(character);
  // Skelet zoeken en lichaamsmaten meten in de rustpositie (T-pose), vóór de animatie start
  bones = findBones(character);
  planner.setBody(measureBody(bones));
  mixer = new THREE.AnimationMixer(character);
  const base = await load('Braced Hang.fbx');
  const clip = base.animations[0];
  // Geen verplaatsing van het heupbot uit de animatie: wij bepalen zelf waar het lichaam hangt.
  // (Anders springt het hele personage bij elke herhaling van de animatie.)
  clip.tracks = clip.tracks.filter((t) => !/Hips\.position$/.test(t.name));
  const action = mixer.clipAction(clip);
  // Heen en terug afspelen: het einde van de opname sluit niet aan op het begin, zo is er nooit een sprong
  action.setLoop(THREE.LoopPingPong);
  action.timeScale = 0.6;
  action.play();
  // Rustig hangen: de beweging dempen door te mengen met een stilstaande houding uit dezelfde opname
  const still = mixer.clipAction(clip.clone());
  still.play();
  still.paused = true;
  still.time = 0;
  action.setEffectiveWeight(1 - IDLE_CALM);
  still.setEffectiveWeight(IDLE_CALM);
  mixer.update(0);
  reset();
  info.textContent = '';
}

// Lichaamsmaten van dit personage meten uit het skelet (in rustpositie, schaal al toegepast):
// schouders/heupgewrichten t.o.v. het heupbot, arm- en beenlengte.
function measureBody(B) {
  character.updateMatrixWorld(true);
  const hips = wp(B.hips);
  const off = {}, len = {};
  for (const n of LIMBS) {
    const [a, b, c] = B[n];
    const o = wp(a).sub(hips);
    off[n] = new THREE.Vector3(o.x, o.y, 0);
    len[n] = wp(a).distanceTo(wp(b)) + wp(b).distanceTo(wp(c));
  }
  // links/rechts: links moet negatieve x hebben (klimmer kijkt naar -z)
  for (const [l, r] of [['lh', 'rh'], ['lf', 'rf']]) {
    const half = (Math.abs(off[l].x) + Math.abs(off[r].x)) / 2;
    off[l].x = -half;
    off[r].x = half;
    const y = (off[l].y + off[r].y) / 2;
    off[l].y = off[r].y = y;
    len[l] = len[r] = (len[l] + len[r]) / 2;
  }
  bodySizes = { off, len };
  return bodySizes;
}
let bodySizes = null;

// ---------- Houding per frame ----------
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

function pose(dt) {
  const B = bones;
  // 1. Plan: waar wil het bekken zijn met de huidige (en komende) contacten?
  plan = planner.plan(plannedContacts(), plan);
  hipGoal.lerp(plan, 1 - Math.exp(-3.5 * dt)); // gewicht verplaatst zich geleidelijk
  // 2. Lichaam plaatsen zoals een klimmer: heupen dicht bij de wand, bovenlijf licht naar achter
  //    gekanteld (met voeten op de wand), of recht onder de handen (zonder voeten).
  const feetOn = (contact.lf ? 1 : 0) + (contact.rf ? 1 : 0);
  leanNow += ((feetOn ? LEAN_FEET : LEAN_HANG) - leanNow) * (1 - Math.exp(-4 * dt));
  character.quaternion.copy(YAW);
  character.updateMatrixWorld(true);
  const s = wp(B.lh[0]).add(wp(B.rh[0])).multiplyScalar(0.5).sub(wp(B.hips)); // heup → schouders
  const pitch = leanNow - Math.atan2(s.z, s.y);
  character.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, pitch));
  character.updateMatrixWorld(true);
  const hp = wp(B.hips);
  character.position.x += hipGoal.x - hp.x;
  character.position.y += hipGoal.y - hp.y;
  character.position.z += HIP_Z - hp.z;
  character.updateMatrixWorld(true);
  let push = 0;
  for (const [bone, minZ] of B.body) push = Math.max(push, minZ - wp(bone).z);
  if (push > 0) { character.position.z += push; character.updateMatrixWorld(true); }

  // 3. Waar moet elk ledemaat zijn?
  const goal = {};
  for (const n of LIMBS) {
    if (contact[n]) goal[n] = isHand(n) ? { wrist: wristTarget(contact[n]) } : footTargets(contact[n]);
  }
  let reachT = 1;
  if (move) {
    const n = move.limb;
    const e = ease(move.t);
    const end = isHand(n) ? wristTarget(move.hold) : footTargets(move.hold).ankle;
    const p = move.from.clone().lerp(end, e);
    p.z += Math.sin(Math.PI * move.t) * (isHand(n) ? 0.14 : 0.12); // boog weg van de wand
    p.y += Math.sin(Math.PI * move.t) * 0.03;
    if (isHand(n)) goal[n] = { wrist: p };
    else {
      const ft = footTargets(move.hold);
      goal[n] = { ankle: p, toe: p.clone().add(ft.toe.sub(ft.ankle)) };
    }
    reachT = move.t;
  }

  // 4. Armen en benen met IK. Schieten de armen tekort, dan schuift het lichaam mee (zoals
  //    een klimmer die zich naar de greep trekt) en lossen we de armen opnieuw op.
  for (const n of ['lh', 'rh']) if (goal[n]) twoBoneIK(...B[n], goal[n].wrist);
  const short = new THREE.Vector3();
  let cnt = 0;
  for (const n of ['lh', 'rh']) if (contact[n]) { short.add(goal[n].wrist.clone().sub(wp(B[n][2]))); cnt++; }
  if (cnt && short.divideScalar(cnt).length() > 0.005) {
    short.clampLength(0, 0.2);
    character.position.add(short);
    character.updateMatrixWorld(true);
    for (const n of ['lh', 'rh']) if (goal[n]) twoBoneIK(...B[n], goal[n].wrist);
  }
  // bovenarm kan maar beperkt om zijn as draaien
  for (const n of ['lh', 'rh']) {
    if (!goal[n]) continue;
    limitTwist(B[n][0], B.bind.get(B[n][0]), THREE.MathUtils.degToRad(70));
    twoBoneIK(...B[n], goal[n].wrist);
  }
  for (const n of ['lf', 'rf']) {
    const [up, low, foot, toe] = B[n];
    if (goal[n]) {
      twoBoneIK(up, low, foot, goal[n].ankle);
      // Knie naar buiten en van de wand af (kikkerstand) – alleen zoveel als het been gebogen is:
      // bij een gestrekt been zou dat enkel het dijbeen om zijn as draaien ("uit de kom").
      const reach = wp(up).distanceTo(wp(foot)) / bodySizes.len[n];
      const bend = THREE.MathUtils.clamp((0.97 - reach) / 0.3, 0, 1);
      swingJoint(up, low, foot, new THREE.Vector3(SIDE[n] * 0.7, 0.2, 1), 0.7 * bend);
      // Gewrichtsgrenzen: dijbeen max ±40° om zijn as, knie is een scharnier (±10°)
      limitTwist(up, B.bind.get(up), THREE.MathUtils.degToRad(40));
      limitTwist(low, B.bind.get(low), THREE.MathUtils.degToRad(10));
      twoBoneIK(up, low, foot, goal[n].ankle); // voet weer precies op de greep
      aim(foot, toe, goal[n].toe.clone().sub(wp(foot)));
    } else {
      keepOut(up, low, 0.12);
      keepOut(low, foot, 0.09);
      keepOut(foot, toe, 0.05);
    }
  }

  // 5. Handen: vastgrijpen of open tijdens het reiken
  for (const n of ['lh', 'rh']) {
    const open = move && move.limb === n ? Math.sin(Math.PI * Math.min(1, reachT * 1.2)) : 0;
    grip(B[n + 'Grip'], SIDE[n], contact[n], open);
  }
}

// ---------- Input ----------
const msgEl = document.getElementById('msg');
let msgT = 0;
const say = (t) => { msgEl.textContent = t; msgEl.style.display = 'block'; msgT = 2; };
const limbsEl = document.getElementById('limbs');
function drawLimbs() {
  limbsEl.innerHTML = LIMBS.map((n) => `<span class="${selected === n ? 'sel' : ''}">${NAMES[n]}</span>`).join(' · ');
}
drawLimbs();
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  const map = { q: 'lh', e: 'rh', a: 'lf', d: 'rf' };
  if (map[k]) selected = selected === map[k] ? null : map[k];
  if (k === 'r') reset();
  drawLimbs();
});
const ray = new THREE.Raycaster();
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !bones) return;
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  const hit = ray.intersectObjects(wall.holds.map((h) => h.mesh))[0];
  if (!hit) return;
  tryHold(hit.object.userData.hold);
});
function tryHold(hold) {
  let limb = selected;
  if (!limb) {
    limb = autoPick(hold);
    if (!limb) {
      const guess = hold.pos.y > hipGoal.y + 0.1 ? 'lh' : 'lf';
      return say(check(guess, hold) || 'Onbereikbaar'), false;
    }
  }
  const why = check(limb, hold);
  if (why) return say(why), false;
  startMove(limb, hold);
  selected = null;
  drawLimbs();
  return true;
}

// ---------- Loop ----------
const clock = new THREE.Clock();
function step(dt) {
  if (!bones) return;
  mixer.update(dt);
  if (move) {
    move.t = Math.min(1, move.t + dt / move.dur);
    if (move.t >= 1) { contact[move.limb] = move.hold; move = null; }
  }
  pose(dt);
  // camera volgt het lichaam
  const t = new THREE.Vector3(hipGoal.x * 0.7, hipGoal.y + 0.35, 0);
  const d = t.clone().sub(controls.target).multiplyScalar(1 - Math.exp(-3 * dt));
  controls.target.add(d);
  camera.position.add(d);
  sun.position.set(hipGoal.x + 3, hipGoal.y + 7, 6);
  sun.target.position.set(hipGoal.x, hipGoal.y, 0);
  if (msgT > 0 && (msgT -= dt) <= 0) msgEl.style.display = 'none';
}
function frame() {
  const dt = Math.min(clock.getDelta(), 1 / 30);
  if (dt > 0) step(dt);
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
frame();
main().catch((e) => { info.textContent = 'FOUT: ' + e.message; console.error(e); });

window.cl = {
  step, tryHold, H, contact, get move() { return move; }, get plan() { return plan; }, hipGoal, camera, controls,
  get bones() { return bones; }, get character() { return character; }, render: () => renderer.render(scene, camera), check,
};
