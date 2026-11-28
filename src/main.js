import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createWall, WALL } from './wall.js';
import { Climber, LIMBS, isHand } from './climber.js';
import { RigClimber } from './rigClimber.js';
import { VERSION } from './version.js';

// Personages: echte (Mixamo) personages met animatie + IK, of ons eerste fysische stokpoppetje
const CHARACTERS = [
  ['Megan', 'Megan.glb'], ['Sophie', 'Sophie.glb'], ['Erika Archer', 'ErikaArcher.glb'],
  ['Ninja', 'Ninja.glb'], ['Amy', 'Amy.glb'], ['X Bot (testpop)', 'XBot.glb'], ['Stokpoppetje', 'stick'],
];
const charFile = new URLSearchParams(location.search).get('char') || 'Megan.glb';

// ---------- Scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc7e8);
scene.fog = new THREE.Fog(0x9cc7e8, 25, 70);

const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.05, 200);
camera.position.set(1.2, 2.6, 4.4);

const controls = new OrbitControls(camera, renderer.domElement);
controls.mouseButtons = { LEFT: -1, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 1.5;
controls.maxDistance = 12;
controls.minAzimuthAngle = -1.2;
controls.maxAzimuthAngle = 1.2;
controls.target.set(0, 1.5, 0);

scene.add(new THREE.HemisphereLight(0xdfefff, 0x5a6b3a, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(4, 10, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -4;
sun.shadow.camera.right = 4;
sun.shadow.camera.top = 4;
sun.shadow.camera.bottom = -4;
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

const wall = createWall(scene);
const climber = charFile === 'stick' ? new Climber(scene) : new RigClimber(scene, charFile);
climber.reset(wall.start);

// Keuzelijst: ander personage = pagina herladen met ?char=...
const charSel = document.getElementById('char');
for (const [label, file] of CHARACTERS) charSel.add(new Option(label, file, false, file === charFile));
charSel.onchange = () => { location.search = '?char=' + encodeURIComponent(charSel.value); };
charSel.addEventListener('keydown', (e) => e.stopPropagation()); // Q/E/A/D niet naar het spel sturen
const holdMeshes = wall.holds.map((h) => h.mesh);

// ---------- HUD ----------
const $ = (id) => document.getElementById(id);
const limbEls = Object.fromEntries([...document.querySelectorAll('.limb')].map((el) => [el.dataset.limb, el]));
let toastTimer = 0;
function toast(text) {
  if (!text) return;
  $('toast').textContent = text;
  $('toast').classList.add('show');
  toastTimer = 1.8;
}
function showMsg(html) {
  $('msg').innerHTML = html;
  $('msg').style.display = html ? 'block' : 'none';
}

// ---------- Input ----------
let selected = null;
let hovered = null;
const keys = new Set();
const mouse = new THREE.Vector2(9, 9);
const raycaster = new THREE.Raycaster();
const KEYMAP = { q: 'lh', e: 'rh', a: 'lf', d: 'rf', 1: 'lh', 2: 'rh', 3: 'lf', 4: 'rf' };

let time = 0, best = 0;

function restart() {
  climber.reset(wall.start);
  selected = null;
  time = 0;
  showMsg('');
}

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (KEYMAP[k]) selected = selected === KEYMAP[k] ? null : KEYMAP[k];
  else if (k === 'escape') selected = null;
  else if (k === 'r') restart();
  if (e.key.startsWith('Arrow')) {
    keys.add(e.key);
    e.preventDefault();
  }
});
addEventListener('keyup', (e) => keys.delete(e.key));
addEventListener('blur', () => keys.clear());

renderer.domElement.addEventListener('pointermove', (e) => {
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
});
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || climber.state !== 'climbing' || climber.ready === false) return;
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  const hold = pickHold();
  if (!hold) return;
  let limb = selected;
  if (!limb) {
    limb = climber.autoPick(hold);
    if (!limb) {
      // geef de meest nuttige reden van een passend ledemaat
      const guess = hold.pos.y > climber.hip.y + 0.1 ? ['lh', 'rh'] : ['lf', 'rf'];
      return toast(climber.check(guess[0], hold).reason || climber.check(guess[1], hold).reason || 'Onbereikbaar');
    }
  }
  const res = climber.startMove(limb, hold);
  if (res.ok) selected = null;
  else toast(res.reason);
});

function pickHold() {
  raycaster.setFromCamera(mouse, camera);
  const hit = raycaster.intersectObjects(holdMeshes, false)[0];
  return hit ? hit.object.userData.hold : null;
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- Debugscherm (3x klikken rechtsboven) ----------
let debugClicks = 0, debugClickTimer = 0, debugRefresh = 0, fps = 60;
$('debugZone').addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  debugClicks = performance.now() - debugClickTimer < 500 ? debugClicks + 1 : 1;
  debugClickTimer = performance.now();
  if (debugClicks >= 3) {
    debugClicks = 0;
    $('debug').classList.toggle('show');
  }
});
function updateDebug(dt) {
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.1;
  if (!$('debug').classList.contains('show') || (debugRefresh -= dt) > 0) return;
  debugRefresh = 0.2;
  const v = (p) => `${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}`;
  const row = (k, val) => `<span class="k">${k}</span>${val}<br>`;
  const limbs = LIMBS.map((n) => {
    const l = climber.limbs[n];
    return `${n}:${l.hold ? l.hold.type : l.move ? '→' : '–'}`;
  }).join(' ');
  $('debug').innerHTML =
    row('versie', `<b>${VERSION}</b>`) +
    row('fps', fps.toFixed(0)) +
    row('toestand', climber.state) +
    row('kracht', climber.stamina.toFixed(1)) +
    row('belasting', climber.load.toFixed(2)) +
    row('balans', climber.balance.toFixed(2)) +
    row('heup', v(climber.hip)) +
    row('doel', v(climber.hipTarget)) +
    row('zwaartept', v(climber.com)) +
    row('snelheid', climber.comVel.length().toFixed(2) + ' m/s') +
    row('ledematen', limbs) +
    row('geselect.', selected || '–');
}

// ---------- Greep-markering ----------
const GREEN = new THREE.Color(0x2fbf4f), RED = new THREE.Color(0xd03030), BLACK = new THREE.Color(0);
function updateHighlights() {
  hovered = climber.state === 'climbing' ? pickHold() : null;
  for (const h of wall.holds) {
    const mat = h.mesh.material;
    let color = BLACK, intensity = 0;
    if (climber.state === 'climbing') {
      if (selected && climber.check(selected, h).ok) {
        color = GREEN;
        intensity = 0.45;
      }
      if (h === hovered) {
        const ok = selected ? climber.check(selected, h).ok : !!climber.autoPick(h);
        color = ok ? GREEN : RED;
        intensity = 0.9;
      }
    }
    mat.emissive.copy(color);
    mat.emissiveIntensity = intensity;
  }
  renderer.domElement.style.cursor = hovered ? 'pointer' : 'default';
}

// ---------- Loop ----------
const clock = new THREE.Clock();
let wasLoading = false;
function frame() {
  const dt = Math.min(clock.getDelta(), 1 / 30);

  const input = {
    x: (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0),
    y: (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0),
  };
  const wasState = climber.state;
  const loading = climber.ready === false;
  if (loading) showMsg(climber.loadError ? `Laden mislukt<small>${climber.loadError}</small>` : 'Personage laden…');
  else if (wasLoading) showMsg('');
  wasLoading = loading;
  climber.setSelected(selected);
  climber.update(dt, input);
  if (climber.state === 'climbing' && !loading) time += dt;

  if (wasState !== climber.state) {
    if (climber.state === 'top') {
      showMsg(`🏔️ Top bereikt!<small>${time.toFixed(1)} s · druk R om opnieuw te klimmen</small>`);
    } else if (climber.state === 'falling') {
      selected = null;
      showMsg(`Gevallen!<small>${climber.fallReason} · druk R om opnieuw te proberen</small>`);
    }
  }

  updateHighlights();

  // Camera volgt de klimmer
  const desired = new THREE.Vector3(climber.hip.x * 0.6, climber.hip.y + 0.45, 0);
  const newTarget = controls.target.clone().lerp(desired, 1 - Math.exp(-3 * dt));
  camera.position.add(newTarget.clone().sub(controls.target));
  controls.target.copy(newTarget);
  controls.update();
  sun.position.set(climber.hip.x + 4, climber.hip.y + 8, 8);
  sun.target.position.set(climber.hip.x, climber.hip.y, 0);

  // HUD
  const h = Math.max(0, climber.hip.y - 0.9);
  if (climber.state === 'climbing' || climber.state === 'top') best = Math.max(best, h);
  const s = climber.stamina;
  $('stamina').style.width = s + '%';
  $('stamina').style.background = s > 50 ? '#3fbf5f' : s > 25 ? '#f5b700' : '#e03131';
  $('height').textContent = `${h.toFixed(1)} m / ${(WALL.topY - 1.5).toFixed(0)} m`;
  $('best').textContent = `${best.toFixed(1)} m`;
  $('time').textContent = `${time.toFixed(1)} s`;
  const bal = climber.state !== 'climbing' ? '–'
    : climber.balance > 0.15 ? '⚠️ slecht' : climber.balance > 0.02 ? 'matig' : 'goed';
  $('balance').textContent = bal;
  for (const n of LIMBS) {
    const l = climber.limbs[n];
    limbEls[n].className = 'limb' + (l.hold ? ' attached' : '') + (l.move ? ' moving' : '') + (selected === n ? ' selected' : '');
  }
  if (toastTimer > 0 && (toastTimer -= dt) <= 0) $('toast').classList.remove('show');
  updateDebug(dt);

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
frame();

// handig om te debuggen in de console
window.game = {
  climber, wall, scene, camera, controls, isHand,
  render: () => renderer.render(scene, camera),
  // camera direct op de klimmer richten (voor testen)
  look: () => {
    const t = new THREE.Vector3(climber.hip.x * 0.6, climber.hip.y + 0.45, 0);
    camera.position.add(t.clone().sub(controls.target));
    controls.target.copy(t);
    controls.update();
    renderer.render(scene, camera);
  },
};
