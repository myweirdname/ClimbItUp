// Proef: full-body IK met closed-chain-ik (damped least squares, gewrichtsgrenzen, rustpositie)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Solver, Joint, Link, Goal, DOF, SOLVE_STATUS_NAMES } from 'https://esm.sh/closed-chain-ik@0.0.3/src/core/index.js?external=three';
import { createWall } from '../src/wall.js';
import { StickClimber as Climber } from '../src/stickClimber.js';
import { contactPoint } from '../src/rules.js';

// ---------- Scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc7e8);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 100);
const controls = new OrbitControls(camera, renderer.domElement);
scene.add(new THREE.HemisphereLight(0xdfefff, 0x5a6b3a, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(4, 10, 8);
scene.add(sun);
const wall = createWall(scene);
const H = wall.holds;

// ---------- Lichaam als kinematische boom ----------
// Assen: x = rechts, y = omhoog, z = van de wand af. De klimmer kijkt naar -z (de wand).
// Rotatie rond X met positieve hoek draait een naar beneden wijzend ledemaat naar voren (-z).
const D = (deg) => (deg * Math.PI) / 180;
const KNEE_OUT = Number(new URLSearchParams(location.search).get('kneeOut') ?? 30); // heuprotatie (graden)
const body = { joints: {}, links: {}, goals: {} };

function link(name) {
  const l = new Link();
  body.links[name] = l;
  return l;
}
function joint(name, parent, pos, dofs, min, max, rest) {
  const j = new Joint();
  j.setPosition(...pos);
  if (dofs.length) {
    j.setDoF(...dofs);
    j.setMinLimits(...min);
    j.setMaxLimits(...max);
    j.setRestPoseValues(...rest);
    j.setDoFValues(...rest);
    j.restPoseSet = true;
  }
  parent.addChild(j);
  body.joints[name] = j;
  return j;
}
const BALL = [DOF.EX, DOF.EY, DOF.EZ];

const world = link('world');
// Bekken zweeft vrij (6 vrijheidsgraden); rustpositie = doel van de houdingsplanner
// Positie van het bekken: een echt doel (target) uit de houdingsplanner, die de
// zwaartekracht-regels kent. IK zelf weet niets van zwaartekracht.
const rootJ = joint('root', world, [0, 1, 0.3], [], [], [], []);
const rootLink = link('rootLink'); rootJ.addChild(rootLink);
// Oriëntatie van het bekken: vrij binnen grenzen, liefst rechtop
// EX > 0 = achterover leunen (weg van de wand): dat beperken we sterk
const rotJ = joint('rootRot', rootLink, [0, 0, 0], BALL, [D(-25), D(-35), D(-30)], [D(5), D(35), D(30)], [D(-5), 0, 0]);
const pelvis = link('pelvis'); rotJ.addChild(pelvis);
const spineJ = joint('spine', pelvis, [0, 0.1, 0], BALL, [D(-25), D(-30), D(-20)], [D(10), D(30), D(20)], [0, 0, 0]);
const chest = link('chest'); spineJ.addChild(chest);
const neckJ = joint('neck', chest, [0, 0.47, 0], [], [], [], []);
neckJ.addChild(link('head'));

function arm(side) { // side: -1 links, +1 rechts
  const s = side < 0 ? 'l' : 'r';
  // schouder: flexie (arm naar voren/omhoog), draaiing, abductie (arm opzij)
  const sh = joint(s + 'Shoulder', chest, [0.19 * side, 0.42, 0], BALL,
    [D(-40), D(-70), side < 0 ? D(-170) : D(-30)],
    [D(180), D(70), side < 0 ? D(30) : D(170)],
    [D(150), 0, D(15) * side]);
  const upper = link(s + 'UpperArm'); sh.addChild(upper);
  const el = joint(s + 'Elbow', upper, [0, -0.31, 0], [DOF.EX], [0], [D(145)], [D(20)]);
  const fore = link(s + 'ForeArm'); el.addChild(fore);
  const wr = joint(s + 'Wrist', fore, [0, -0.31, 0], [], [], [], []);
  const hand = link(s + 'Hand'); wr.addChild(hand);
  return hand;
}
function leg(side) {
  const s = side < 0 ? 'l' : 'r';
  // heup: flexie (been naar voren/omhoog), draaiing (knie naar buiten), abductie (been opzij)
  const hp = joint(s + 'Hip', pelvis, [0.11 * side, 0, 0], BALL,
    [D(-20), D(-45), side < 0 ? D(-75) : D(-15)],
    [D(125), D(45), side < 0 ? D(15) : D(75)],
    [D(45), D(KNEE_OUT) * side, D(-25) * side * -1]);
  const thigh = link(s + 'Thigh'); hp.addChild(thigh);
  const kn = joint(s + 'Knee', thigh, [0, -0.44, 0], [DOF.EX], [D(-150)], [0], [D(-70)]);
  const shin = link(s + 'Shin'); kn.addChild(shin);
  const an = joint(s + 'Ankle', shin, [0, -0.45, 0], [], [], [], []);
  const foot = link(s + 'Foot'); an.addChild(foot);
  return foot;
}
const ends = { lh: arm(-1), rh: arm(1), lf: leg(-1), rf: leg(1) };

const solver = new Solver([world]);
Object.assign(solver, {
  maxIterations: 1,
  divergeThreshold: 1e9,
  useSVD: false,
  dampingFactor: 0.005,
  restPoseFactor: 0.02,
  translationConvergeThreshold: 1e-3,
  translationErrorClamp: 0.05,
  rotationErrorClamp: 0.05,
});

function setGoals(contacts) {
  // oude doelen weg
  for (const g of Object.values(body.goals)) {
    const l = g.child;
    l.closureJoints.splice(l.closureJoints.indexOf(g), 1);
  }
  body.goals = {};
  for (const [n, pos] of Object.entries(contacts)) {
    const g = new Goal();
    g.setDoF(DOF.X, DOF.Y, DOF.Z);      // alleen positie, oriëntatie van hand/voet vrij
    g.setPosition(pos.x, pos.y, pos.z);
    g.makeClosure(ends[n]);
    body.goals[n] = g;
  }
  solver.updateStructure();
}

// ---------- Weergave ----------
const mat = {
  shirt: new THREE.MeshStandardMaterial({ color: 0xd64545 }),
  pants: new THREE.MeshStandardMaterial({ color: 0x34495e }),
  skin: new THREE.MeshStandardMaterial({ color: 0xf1c27d }),
};
const cyl = new THREE.CylinderGeometry(1, 1, 1, 10), sph = new THREE.SphereGeometry(1, 14, 10);
const segs = [];
function seg(a, b, r, m) { const mesh = new THREE.Mesh(cyl, m); mesh.userData = { a, b, r }; scene.add(mesh); segs.push(mesh); }
seg('root', 'neck', 0.13, mat.shirt);
seg('lShoulder', 'rShoulder', 0.07, mat.shirt);
seg('lHip', 'rHip', 0.085, mat.pants);
for (const s of ['l', 'r']) {
  seg(s + 'Shoulder', s + 'Elbow', 0.045, mat.shirt);
  seg(s + 'Elbow', s + 'Wrist', 0.038, mat.skin);
  seg(s + 'Hip', s + 'Knee', 0.07, mat.pants);
  seg(s + 'Knee', s + 'Ankle', 0.055, mat.pants);
}
const head = new THREE.Mesh(sph, mat.skin); head.scale.setScalar(0.11); scene.add(head);
const balls = ['lWrist', 'rWrist', 'lAnkle', 'rAnkle', 'lElbow', 'rElbow', 'lKnee', 'rKnee'].map((n) => {
  const m = new THREE.Mesh(sph, n.includes('Ankle') ? mat.pants : mat.skin);
  m.scale.setScalar(0.05); m.userData.j = n; scene.add(m); return m;
});
const tmp = new Float32Array(3);
const wp = (name) => { body.joints[name].getWorldPosition(tmp); return new THREE.Vector3(tmp[0], tmp[1], tmp[2]); };
function draw() {
  world.updateMatrixWorld(true);
  for (const m of segs) {
    const a = wp(m.userData.a), b = wp(m.userData.b);
    const d = b.clone().sub(a), len = d.length();
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.scale.set(m.userData.r, len, m.userData.r);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  }
  const n = wp('neck');
  head.position.copy(n).add(new THREE.Vector3(0, 0.12, 0));
  for (const b of balls) b.position.copy(wp(b.userData.j));
}

// Ter vergelijking: de huidige (oude) klimmer, in grijs, iets naar rechts geschoven
const oldScene = new THREE.Group();
scene.add(oldScene);
const old = new Climber(oldScene);
const grey = new THREE.MeshStandardMaterial({ color: 0x999999, transparent: true, opacity: 0.55 });
old.root.traverse((o) => { if (o.isMesh) o.material = grey; });
oldScene.position.x = 1.4;

// ---------- Scenario's ----------
const SCEN = {
  'Start': { lh: 0, rh: 1, lf: 2, rf: 3 },
  'Hoge voet R': { lh: 0, rh: 1, lf: 2, rf: 7 },
  'Spagaat (jouw screenshot)': { lh: 0, rh: 1, lf: 9, rf: 3 },
  'Kikker': { lh: 13, rh: 1, lf: 6, rf: 7 },
  'Hangen zonder voeten': { lh: 0, rh: 1 },
  'Ver opzij reiken': { lh: 12, rh: 1, lf: 2, rf: 3 },
};
let current = null;
function load(name) {
  current = name;
  const sc = SCEN[name];
  const contacts = {};
  for (const [n, id] of Object.entries(sc)) contacts[n] = contactPoint(H[id], n);
  // Doel voor het bekken uit de bestaande houdingsplanner
  const plan = old.plan(Object.entries(contacts).map(([name, pos]) => ({ name, pos })), null);
  rootJ.setPosition(plan.x, plan.y, plan.z);
  // Start vanuit de nulhouding: vanuit de rustpositie convergeert de solver slechter
  // (getest: 2–18 cm afwijking na 300 iteraties). De rustpositie trekt wel tijdens het oplossen.
  for (const j of Object.values(body.joints)) if (j.dof.length) j.setDoFValues(...j.dof.map(() => 0));
  setGoals(contacts);
  // oude klimmer in dezelfde houding
  const start = {};
  for (const n of ['lh', 'rh', 'lf', 'rf']) start[n] = H[sc[n] ?? 2];
  old.reset(start);
  for (const n of ['lf', 'rf']) if (sc[n] === undefined) old.limbs[n].hold = null;
  for (let t = 0; t < 3; t += 1 / 60) old.update(1 / 60, { x: 0, y: 0 });
  // IK oplossen en meten
  const t0 = performance.now();
  let res;
  for (let i = 0; i < 300; i++) res = solver.solve();
  const ms = performance.now() - t0;
  draw();
  const errs = Object.entries(body.goals).map(([n, g]) => {
    ends[n].getWorldPosition(tmp);
    return `${n} ${(Math.hypot(tmp[0] - g.position[0], tmp[1] - g.position[1], tmp[2] - g.position[2]) * 100).toFixed(1)}cm`;
  });
  rootJ.getWorldPosition(tmp);
  const hipErr = Math.hypot(tmp[0] - plan.x, tmp[1] - plan.y, tmp[2] - plan.z) * 100;
  info.textContent = `${name}\nbekken t.o.v. plan: ${hipErr.toFixed(1)} cm\nstatus: ${res.map((r) => SOLVE_STATUS_NAMES[r]).join(',')}\n300 iteraties: ${ms.toFixed(1)} ms (${(ms / 300).toFixed(3)} ms/iter)\nafwijking: ${errs.join('  ')}\nplanner kost: ${plan.cost.toFixed(2)}`;
  const c = new THREE.Vector3(plan.x + 0.6, plan.y + 0.4, 0);
  controls.target.copy(c);
  camera.position.set(c.x + 0.3, c.y + 0.6, 3.6);
  controls.update();
}
const info = document.getElementById('info');
for (const name of Object.keys(SCEN)) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => load(name);
  document.getElementById('buttons').appendChild(b);
}
document.getElementById('compare').onchange = (e) => { oldScene.visible = e.target.checked; };
load('Start');

function frame() {
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
frame();
window.ik = { load, body, solver, scene, camera, controls, render: () => renderer.render(scene, camera), SCEN };
