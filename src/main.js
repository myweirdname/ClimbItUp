import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createWall, WALL, HOLD_TYPES } from './wall.js';
import { LIMBS, isHand } from './rules.js';
import { StickClimber } from './stickClimber.js';
import { RigClimber } from './rigClimber.js';
import { VERSION } from './version.js';
import { keepFresh } from './fresh.js';
import { loadReach } from './reach.js';
import { CLOTHING } from './bodies.js';
import { createHall } from './hall/hall.js';
import { enableTestMode } from './hall/testMode.js';
import { wall as wallShape } from './wallShape.js';
import { ForceView } from './body/forceView.js';

// Newer version online? Then reload fresh (especially for phones, see fresh.js).
keepFresh();

// Compute time per frame for the body (ms): the work for a new stance (start of a move) is spread over a few frames
// instead of freezing the whole screen for 50–300 ms (audit step 6, RigClimber.update)
const FRAME_BUDGET = 10;

// Characters: real (Mixamo) characters with animation + IK, or our first physical stick figure
const CHARACTERS = [
  ['Megan', 'Megan.glb'], ['Sophie', 'Sophie.glb'], ['Erika Archer', 'ErikaArcher.glb'],
  ['Ninja', 'Ninja.glb'], ['Amy', 'Amy.glb'], ['X Bot (test dummy)', 'XBot.glb'], ['Stick figure', 'stick'],
];
const params = new URLSearchParams(location.search);
// Default Erika Archer: realistic and reaches the top of every natural wall (which is tuned to the average
// body; Megan and Sophie are smaller than average and often get stuck on it)
const charFile = params.get('char') || 'ErikaArcher.glb';
// Wall: natural (free climbing, all holds), test hall, or with routes (colour = route). Routes/Mixed = old experimental
// route generator (routes.js, loads very slowly): grey at the bottom of the list ("do not use") until it is decided what happens to it;
// still reachable via ?wall=routes / ?wall=mixed.
const WALLS = [['natural', 'Natural'], ['hall', 'Test hall (body testing)'],
  ['routes', 'Routes – do not use', true], ['mixed', 'Mixed – do not use', true]];
const wallMode = WALLS.some(([k]) => k === params.get('wall')) ? params.get('wall') : 'natural';
// Test hall (src/hall/): compact bouldering hall with fixed problems to test the body (not a game). Stamina and falling off,
// the rules only report (hall/testMode.js). The body still assumes "vertical plane z = 0" everywhere (step Z1 = before state).
const isHall = wallMode === 'hall';
const seed = +(params.get('seed') || 7);
// Flexibility of the body (anatomy.js): 1 = average adult (norm), 2 = extremely flexible. Basis for the
// later RPG element (flexibility as a character attribute).
const FLEXIBILITY_OPTIONS = [['1', '1 – average'], ['1.5', '1.5 – flexible'], ['2', '2 – very flexible']];
const flexibility = FLEXIBILITY_OPTIONS.some(([k]) => k === params.get('flexibility')) ? +params.get('flexibility') : 1;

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
// phone/tablet: drag with one finger = rotate, two fingers = zoom (panning is off: the camera follows the climber)
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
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

// reachability maps of the characters (the game rules compute with the anatomical body)
await loadReach();
const wall = isHall ? createHall(scene) : createWall(scene, { mode: wallMode, seed });
// shape of the wall for the body: the hall has its own (step a2), otherwise the plane z = 0
wallShape.use(isHall ? wall.shape : null);
if (isHall) {
  wall.setProblem(params.get('problem'));
  scene.background = new THREE.Color(0xc9d3dc);
  scene.fog = new THREE.Fog(0xc9d3dc, 30, 90);
  controls.minAzimuthAngle = -1.5;
  controls.maxAzimuthAngle = 1.5;
}
const hasRoutes = wall.routes.length > 0;
let route = hasRoutes ? wall.routes[Math.min(+(params.get('route') || 0), wall.routes.length - 1)] : null;
let routeOnly = hasRoutes; // like bouldering: only holds of your own route
const startHolds = () => (route ? route.start : wall.startFor(charFile));
// ?body=new (hall, Erika, problems with a computed start): the new body (plannedClimber.js). Moves computed beforehand go at once, any other hold is computed while she thinks
// (freeMoves.js). ?passive=penalty = the other tendon variant · ?workers=2 = that many background workers · ?ahead=0 = computes nothing before it is asked ·
// ?fresh=1 = does not use or keep answers in the browser storage (to measure the waiting time again)
const newBody = isHall && params.get('body') === 'new' && charFile === 'ErikaArcher.glb';
async function plannedClimber() {
  const [{ PlannedClimber }, { loadMoves }] = await Promise.all([import('./plannedClimber.js'), import('./plannedMoves.js')]);
  document.documentElement.classList.add('newbody'); // the arrow keys do nothing for this body: grey
  return new PlannedClimber(scene, charFile, { moves: await loadMoves(['vert-1'], params.get('passive') === 'penalty' ? 'penalty' : 'measured', { free: true, look: params.get('ahead') !== '0', service: params.get('fresh') === '1' ? { store: null } : {}, ...(+params.get('workers') ? { workers: +params.get('workers') } : {}) }),
    holds: wall.holds, floor: wall.floor, groups: Object.fromEntries(wall.problems.flatMap((p) => p.holds.map((h) => [h.id, p.id]))) });
}
const climber = newBody ? await plannedClimber() : charFile === 'stick' ? new StickClimber(scene) : new RigClimber(scene, charFile);
// Limit on the extra wall attempts per stance (RigClimber.wallTryLimit, a number of attempts, default 200): choice in the debug
// screen, remembered via ?tries= (number of attempts)
if (params.get('tries') && climber.wallTryLimit != null) climber.wallTryLimit = Math.max(0, Math.round(+params.get('tries')) || 0);
const tryLimitSel = document.getElementById('tryLimit');
if (tryLimitSel && climber.wallTryLimit != null) {
  const cur = climber.wallTryLimit;
  const opts = [0, 1, 2, 3, 5, 10, 20, 60, 200, 500];
  if (!opts.includes(cur)) opts.push(cur), opts.sort((a, b) => a - b);
  for (const s of opts) tryLimitSel.add(new Option(s === 0 ? '0 (none)' : `${s} ${s === 1 ? 'try' : 'tries'}`, s, false, s === cur));
  tryLimitSel.onchange = () => {
    climber.wallTryLimit = +tryLimitSel.value;
    params.set('tries', tryLimitSel.value);
    history.replaceState(null, '', '?' + params);
  };
} else if (tryLimitSel) tryLimitSel.parentElement.style.display = 'none';
// Limit on the stance search (RigClimber.stanceBudget, evaluations per technique, default 45; 0 = until converged): choice in
// the debug screen, remembered via ?search=
const DEFAULT_SEARCH = climber.stanceBudget;
if (params.get('search') && climber.stanceBudget != null) climber.stanceBudget = +params.get('search') || Infinity;
const searchSel = document.getElementById('searchLimit');
if (searchSel && climber.stanceBudget != null) {
  const cur = climber.stanceBudget;
  const opts = [45, 100, 200, Infinity];
  if (!opts.includes(cur)) opts.push(cur), opts.sort((a, b) => a - b);
  for (const s of opts) searchSel.add(new Option(s === Infinity ? 'until done' : `${s} tries`, s === Infinity ? 0 : s, false, s === cur));
  searchSel.onchange = () => {
    climber.stanceBudget = +searchSel.value || Infinity;
    if (climber.stanceBudget === DEFAULT_SEARCH) params.delete('search'); else params.set('search', searchSel.value);
    history.replaceState(null, '', '?' + params);
  };
} else if (searchSel) searchSel.parentElement.style.display = 'none';
// Clothing counts as thickness (bodies.js CLOTHING, ?clothing=0 = not): choice in the debug screen; reloads (the wall depends on it)
const clothingSel = document.getElementById('clothing');
if (clothingSel) {
  clothingSel.value = CLOTHING ? '1' : '0';
  clothingSel.onchange = () => {
    if (clothingSel.value === '1') params.delete('clothing'); else params.set('clothing', '0');
    location.search = '?' + params;
  };
}
climber.flexibility = flexibility;
if (isHall) enableTestMode(climber);
climber.obstacles = wall.holds; // the body may not go through holds
climber.reset(startHolds());

// Selects: another character or another wall = reload the page (the wall is rebuilt)
function reloadWith(key, value) {
  params.set(key, value);
  if (key === 'wall') params.delete('route');
  location.search = params.toString();
}
const charSel = document.getElementById('char');
for (const [label, file] of CHARACTERS) charSel.add(new Option(label, file, false, file === charFile));
charSel.onchange = () => reloadWith('char', charSel.value);
const wallSel = document.getElementById('wall');
for (const [key, label, off] of WALLS) {
  const o = new Option(label, key, false, key === wallMode);
  o.disabled = !!off && key !== wallMode;
  wallSel.add(o);
}
wallSel.onchange = () => reloadWith('wall', wallSel.value);
// Flexibility: apply immediately (no reload), remembered in the address bar. The stick figure has no joint model.
// (an old index.html from the browser cache does not have the select yet: then just skip)
const flexibilitySel = document.getElementById('flexibility');
if (flexibilitySel) {
  for (const [key, label] of FLEXIBILITY_OPTIONS) flexibilitySel.add(new Option(label, key, false, +key === flexibility));
  document.getElementById('flexibilityPick').style.display = charFile === 'stick' ? 'none' : '';
  flexibilitySel.onchange = () => {
    climber.flexibility = +flexibilitySel.value;
    if (climber.anat) climber.anat.flexibility = climber.flexibility;
    params.set('flexibility', flexibilitySel.value);
    history.replaceState(null, '', '?' + params);
  };
}

// Route choice (only for a wall with routes) + legend
const routeSel = document.getElementById('route');
document.getElementById('routePick').style.display = hasRoutes ? '' : 'none';
document.getElementById('routeOnlyPick').style.display = hasRoutes ? '' : 'none';
for (const r of wall.routes) routeSel.add(new Option(`${r.name} – ${r.grade} (${r.label})`, r.index, false, r === route));
routeSel.onchange = () => {
  route = wall.routes[+routeSel.value];
  params.set('route', route.index);
  history.replaceState(null, '', '?' + params);
  applyRouteLook();
  restart();
};
// Test hall: problem choice (per section) + play beta
const probSel = document.getElementById('problem');
if (probSel) {
  document.getElementById('problemPick').style.display = isHall ? '' : 'none';
  document.getElementById('hallRow').style.display = isHall ? '' : 'none';
  if (isHall) {
    for (const s of wall.sections) {
      const grp = document.createElement('optgroup');
      grp.label = `${s.id} · ${s.displayName}`;
      for (const p of wall.problems.filter((q) => q.sectionId === s.id)) grp.appendChild(new Option(p.displayName, p.id, false, p === wall.problem));
      probSel.appendChild(grp);
    }
    probSel.onchange = () => {
      wall.setProblem(probSel.value);
      params.set('problem', probSel.value);
      history.replaceState(null, '', '?' + params);
      restart();
      aimCamera();
      hallLegend();
    };
    document.getElementById('betaBtn').addEventListener('click', () => playBeta());
  }
}
// do not send Q/E/A/D and arrows to the game while a select is open
for (const el of [charSel, wallSel, flexibilitySel, routeSel, probSel]) el?.addEventListener('keydown', (e) => e.stopPropagation());
const onlyBox = document.getElementById('routeOnly');
onlyBox.onchange = () => { routeOnly = onlyBox.checked; applyRouteLook(); };
const dot = (color) => `<i style="background:#${color.toString(16).padStart(6, '0')}"></i>`;
document.getElementById('legend').innerHTML = hasRoutes
  ? wall.routes.map((r) => `<span>${dot(r.color)}${r.name} ${r.grade}</span>`).join('')
  : Object.values(HOLD_TYPES).map((t) => `<span>${dot(t.color)}${t.label}</span>`).join('');
document.getElementById('shapes').textContent = hasRoutes
  ? 'Colour = route · shape = hold type: ball = jug, bar = ledge, small bar = crimp, flat ball = sloper, wide bar = top'
  : 'Free climbing: all holds allowed. Colour = hold type (jug = easy, crimp and sloper = hard).' + tooHard();
// Test hall: legend = the problems of this section (colour = problem)
function hallLegend() {
  const p = wall.problem;
  document.getElementById('legend').innerHTML = wall.problems.filter((q) => q.sectionId === p.sectionId)
    .map((q) => `<span>${dot(q.colorId)}${q === p ? '<b>' + q.displayName + '</b>' : q.displayName}</span>`).join('');
  document.getElementById('shapes').textContent = `Test hall – ${p.displayName}: ${p.goalText}. Colour = problem, shape = hold type; ` +
    (newBody ? 'new body: starts on the red “Ladder” problem. Its own moves go at once; any other hold has to be computed first, which takes minutes. Stamina and falling are off. ▶ plays the fixed moves.'
      : 'all holds allowed. Stamina and falling are off, the rules only report. ▶ plays the fixed moves.');
}
if (isHall) hallLegend();
// The natural wall is tuned to an average adult (bodies.js); if the chosen character cannot climb it to the top according to the
// computer climber, we say so (later: RPG level per character)
function tooHard() {
  const r = wall.resultFor && wall.resultFor(charFile);
  if (!r || r.ok) return '';
  const name = (CHARACTERS.find(([, f]) => f === charFile) || [charFile])[0];
  return r.stuckY ? ` Note: this wall is too hard for ${name} (stuck at ${r.stuckY.toFixed(1).replace('.', ',')} m).`
    : ` Note: this wall is too hard for ${name}.`;
}
// Show holds of other routes translucent when you may only use your own route
function applyRouteLook() {
  for (const h of wall.holds) {
    const mine = !routeOnly || h.route === route.index;
    h.mesh.material.opacity = mine ? 1 : 0.28;
    h.mesh.material.depthWrite = mine;
    h.mesh.castShadow = mine;
  }
}
if (hasRoutes) applyRouteLook();
const allowed = (hold) => !routeOnly || hold.route === route.index;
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
// New body: what every click on a hold that had to be computed has taken, newest first. The text can be selected and copied.
const timesEl = newBody ? document.createElement('details') : null;
if (timesEl) {
  timesEl.className = 'panel times'; timesEl.open = !document.documentElement.classList.contains('touch');
  timesEl.innerHTML = '<summary>Waiting times</summary><div></div>'; $('hud').appendChild(timesEl);
}
let timesShown = '';
function showTimes() {
  const { moves } = climber, name = (id) => wall.holds.find((h) => h.id === id)?.displayName.replace(`${wall.problem.id}/`, '') ?? 'off';
  const lines = (moves.log || []).slice(-8).reverse().map((q) => moves.times(q, name)), text = lines.join('\n') || 'Click a hold without a saved move: its times appear here.';
  if (text === timesShown || (timesEl.contains(getSelection()?.anchorNode) && !getSelection().isCollapsed)) return; // (a selection stays)
  timesShown = text; timesEl.lastElementChild.textContent = text;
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
// Test hall: play the fixed moves live (auto), top hold reached (topShown)
let auto = null, topShown = false, topMsgTimer = 0;
function playBeta() {
  restart();
  auto = { beta: wall.betaFor(charFile), i: 0, t: 1.0 };
  toast(`Beta: ${auto.beta.length} moves`);
}
// camera on the chosen problem (fixed view per section)
function aimCamera() {
  const c = wall.cameraFor();
  controls.target.copy(c.target);
  camera.position.copy(c.pos);
  controls.update();
}

function restart() {
  clearTimeout(topMsgTimer);
  topMsgTimer = 0;
  auto = null;
  topShown = false;
  climber.reset(startHolds());
  best = 0;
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
// Mouse: immediately on press (as always). Finger: only on release, and only if it was a tap (see below),
// otherwise every one-finger camera move would grab a hold.
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' || e.button !== 0) return;
  grabAt(e.clientX, e.clientY);
});

// ---------- Touch: tap vs drag ----------
// Tap = one finger, moved < TAP_MOVE px, < TAP_TIME ms. Dragging (one finger) rotates the camera, two fingers zoom:
// OrbitControls does that itself (controls.touches). A second finger never turns it into a tap.
const TAP_MOVE = 12, TAP_TIME = 500;
const fingers = new Set();
let tap = null;
const cvs = renderer.domElement;
cvs.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch') return;
  fingers.add(e.pointerId);
  tap = fingers.size === 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() } : null;
});
cvs.addEventListener('pointermove', (e) => {
  if (tap && e.pointerId === tap.id && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_MOVE) tap = null;
});
const fingerUp = (e) => {
  if (e.pointerType !== 'touch') return;
  fingers.delete(e.pointerId);
  const t = tap;
  tap = null;
  if (e.type === 'pointerup' && t && t.id === e.pointerId && performance.now() - t.t < TAP_TIME) grabAt(t.x, t.y);
  if (!fingers.size) mouse.set(9, 9); // no "hovering" with a finger: highlight gone after release
};
cvs.addEventListener('pointerup', fingerUp);
cvs.addEventListener('pointercancel', fingerUp);

function grabAt(x, y) {
  if (climber.state !== 'climbing' || climber.ready === false) return;
  mouse.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  const hold = pickHold();
  if (!hold) return;
  if (!allowed(hold)) return toast(`That hold is not part of route ${route.name}`);
  let limb = selected;
  if (!limb) {
    limb = climber.autoPick(hold);
    if (!limb) {
      // give the most useful reason of a suitable limb
      const guess = hold.pos.y > climber.hip.y + 0.1 ? ['lh', 'rh'] : ['lf', 'rf'];
      return toast(climber.check(guess[0], hold).reason || climber.check(guess[1], hold).reason || 'Out of reach');
    }
  }
  const res = climber.startMove(limb, hold);
  if (res.ok) selected = null;
  else toast(res.reason);
  if (res.ok && res.note) toast(`Rules: ${res.note} (hall: allowed anyway)`);
}

// ---------- Touch buttons (only visible with class "touch", see index.html) ----------
const isTouch = document.documentElement.classList.contains('touch');
const againKey = isTouch ? 'tap ↺' : 'press R';
if (isTouch) {
  // choose a limb = tap the HUD box (like Q E A D)
  for (const [n, el] of Object.entries(limbEls)) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); selected = selected === n ? null : n; });
  }
  // arrow pad: holding down = holding down an arrow key (same `keys`)
  for (const b of document.querySelectorAll('#tpad [data-key]')) {
    const k = b.dataset.key;
    const up = () => { keys.delete(k); b.classList.remove('down'); };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      keys.add(k);
      b.classList.add('down');
      try { b.setPointerCapture(e.pointerId); } catch { /* finger already gone */ }
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, up);
  }
  $('resetBtn').addEventListener('click', () => restart());
  $('helpBtn').addEventListener('click', () => $('help').classList.toggle('open'));
  $('gearBtn').addEventListener('click', () => $('settings').classList.toggle('open'));
  for (const el of document.querySelectorAll('.tbtn, .limb')) el.addEventListener('contextmenu', (e) => e.preventDefault());
}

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

// ---------- Debug screen (click 3x top right) ----------
// Force arrows (V7): contact forces + centre of mass from src/body/statics.js, drawing only, off by default
const forceView = climber instanceof RigClimber ? new ForceView(scene, charFile) : null;
const forceBox = document.getElementById('showForces');
if (forceBox && forceView?.body) forceBox.onchange = () => { forceView.on = forceBox.checked; };
else if (forceBox) forceBox.parentElement.style.display = 'none';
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
  if (forceView?.on) forceView.update(climber, 0.2); // (this function runs every 0.2 s while the debug screen is open)
  $('debugInfo').innerHTML =
    row('version', `<b>${VERSION}</b>`) +
    row('wall', `${wallMode} · seed ${seed}` + (wall.info.fillers != null ? ` · +${wall.info.fillers} holds · ${wall.info.ms} ms` : '')) +
    row('fps', fps.toFixed(0)) +
    row('state', climber.state) +
    row('stamina', climber.stamina.toFixed(1)) +
    row('load', climber.load.toFixed(2)) +
    row('balance', climber.balance.toFixed(2)) +
    row('hip', v(climber.hip)) +
    row('goal', v(climber.hipTarget)) +
    row('com', v(climber.com)) +
    row('speed', climber.comVel.length().toFixed(2) + ' m/s') +
    row('limbs', limbs) +
    (forceView?.on ? row('forces', forceView.status) : '') +
    row('selected', selected || '–') +
    (climber.wait ? row('thinking', `last ${(climber.wait.last / 1000).toFixed(2)} s · max ${(climber.wait.max / 1000).toFixed(2)} s` +
      ` · ${climber.wait.n}×`) : '');
}

// ---------- Hold highlight ----------
// (test hall: white = the rules allow it, red = the rules would refuse it – you may do it anyway)
const ruleOk = (r) => r.ok && !r.note;
const WHITE = new THREE.Color(0xffffff), RED = new THREE.Color(0xd03030), BLACK = new THREE.Color(0);
function updateHighlights() {
  hovered = climber.state === 'climbing' ? pickHold() : null;
  for (const h of wall.holds) {
    const mat = h.mesh.material;
    let color = BLACK, intensity = 0;
    if (climber.tint) { // (the new body knows more than yes or no)
      const t = climber.tint(selected, h, h === hovered); mat.emissive.copy(t ? (t.ok ? WHITE : RED) : BLACK); mat.emissiveIntensity = t ? t.light : 0; continue;
    }
    // Holds have route colours now: reachable = light up white, not reachable = red
    if (climber.state === 'climbing' && allowed(h)) {
      if (selected && ruleOk(climber.check(selected, h))) {
        color = WHITE;
        intensity = 0.35;
      }
      if (h === hovered) {
        const ok = selected ? ruleOk(climber.check(selected, h)) : !!climber.autoPick(h);
        color = ok ? WHITE : RED;
        intensity = ok ? 0.6 : 0.9;
      }
    } else if (h === hovered) {
      color = RED;
      intensity = 0.6;
    }
    mat.emissive.copy(color);
    mat.emissiveIntensity = intensity;
  }
  renderer.domElement.style.cursor = hovered ? 'pointer' : 'default';
}

// ---------- Loop ----------
const clock = new THREE.Clock();
let overview = false;
let wasLoading = false;
function frame() {
  const dt = Math.min(clock.getDelta(), 1 / 30);

  const input = {
    x: (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0),
    y: (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0),
  };
  const wasState = climber.state;
  const loading = climber.ready === false;
  if (loading) showMsg(climber.loadError ? `Loading failed<small>${climber.loadError}</small>` : 'Loading character…');
  else if (wasLoading) showMsg('');
  wasLoading = loading;
  climber.setSelected(selected);
  climber.update(dt, input, FRAME_BUDGET);
  if (climber.state === 'climbing' && !loading) time += dt;

  if (wasState !== climber.state) {
    if (climber.state === 'top') {
      showMsg(`🏔️ Top reached!<small>${time.toFixed(1)} s · ${againKey} to climb again</small>`);
    } else if (climber.state === 'falling') {
      selected = null;
      showMsg(`You fell!<small>${climber.fallReason} · ${againKey} to try again</small>`);
    }
  }

  updateHighlights();
  if (isHall) hallFrame(dt);

  // Camera follows the climber (not in the overview of the whole wall, see game.overview)
  if (!overview) {
    const desired = isHall ? climber.hip.clone().add(new THREE.Vector3(0, 0.35, 0))
      : new THREE.Vector3(climber.hip.x * 0.6, climber.hip.y + 0.45, 0);
    const newTarget = controls.target.clone().lerp(desired, 1 - Math.exp(-3 * dt));
    camera.position.add(newTarget.clone().sub(controls.target));
    controls.target.copy(newTarget);
  }
  controls.update();
  sun.position.set(climber.hip.x + 4, climber.hip.y + 8, 8);
  sun.target.position.set(climber.hip.x, climber.hip.y, 0);

  // HUD
  const h = Math.max(0, climber.hip.y - 0.9);
  if (climber.state === 'climbing' || climber.state === 'top') best = Math.max(best, h);
  const s = climber.stamina;
  $('stamina').style.width = s + '%';
  $('stamina').style.background = s > 50 ? '#3fbf5f' : s > 25 ? '#f5b700' : '#e03131';
  $('height').textContent = isHall ? `${h.toFixed(1)} m` : `${h.toFixed(1)} m / ${(WALL.topY - 1.5).toFixed(0)} m`;
  $('best').textContent = `${best.toFixed(1)} m`;
  $('time').textContent = `${time.toFixed(1)} s`;
  const bal = climber.state !== 'climbing' ? '–'
    : climber.balance > 0.15 ? '⚠️ bad' : climber.balance > 0.02 ? 'fair' : 'good';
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
// Test hall per frame: play the fixed moves (next move once nothing is on its way and the body is no longer "thinking"),
// and report when a hand has the top hold of the problem.
function hallFrame(dt) {
  if (climber.notice) { toast(climber.notice); climber.notice = ''; }
  if (timesEl?.open) showTimes();
  if (auto && climber.ready !== false && !climber.frameJob && !climber.thinking && !LIMBS.some((n) => climber.limbs[n].move)) {
    if ((auto.t -= dt) <= 0) {
      if (auto.i >= auto.beta.length) auto = null;
      else {
        const [n, hold] = auto.beta[auto.i++];
        const res = climber.startMove(n, hold);
        toast(`Move ${auto.i}/${auto.beta.length}: ${n} ${hold ? '→ ' + hold.displayName.split('/')[1] : 'let go'}` +
          (res.ok ? (res.note && hold ? ` · rules: ${res.note}` : '') : ` · REFUSED: ${res.reason}`));
        auto.t = 0.8;
        if (!res.ok && climber.ownRules) auto = null; // (the rest was computed from where this move ends)
      }
    }
  }
  if (!topShown && climber.holdsTop(wall.top)) {
    topShown = true;
    showMsg(`Top!<small>${wall.problem.displayName} · ${againKey} to start over</small>`);
    clearTimeout(topMsgTimer);
    topMsgTimer = setTimeout(() => { if (topShown) showMsg(''); }, 2500);
  }
}
if (isHall) aimCamera();
frame();

// Test: play the computer climber's beta in the real game, with the real character and its
// real shoulders, stamina and balance. Returns where it goes wrong (or that the top was reached).
// Also works when the browser pane is hidden (steps the simulation itself).
async function replayBeta(beta = wall.betaFor(charFile) || (wall.pathFor && wall.pathFor(charFile)), { settle = 1.2, dt = 1 / 30 } = {}) {
  if (climber.loading) await climber.loading;
  if (!beta) return { ok: false, reason: 'no beta for this character' };
  restart();
  const still = { x: 0, y: 0 };
  const step = (secs) => { for (let t = 0; t < secs; t += dt) climber.update(dt, still); };
  step(settle);
  let low = 100;
  const err = { hand: 0, foot: 0 }; // largest distance wrist/ankle ↔ hold (cm), visible realism
  const measure = () => {
    if (!climber.limbError) return;
    for (const n of LIMBS) {
      const k = isHand(n) ? 'hand' : 'foot';
      err[k] = Math.max(err[k], Math.round(climber.limbError(n) * 100));
    }
  };
  const result = (o) => ({ ...o, of: beta.length, minStamina: +low.toFixed(1), errCm: err });
  for (let i = 0; i < beta.length; i++) {
    const [n, hold, wait] = beta[i];
    const res = climber.startMove(n, hold);
    if (!res.ok) return result({ ok: false, at: i, limb: n, hold: hold.id, y: +hold.pos.y.toFixed(2), reason: res.reason });
    for (let t = 0; climber.limbs[n].move && t < 5; t += dt) climber.update(dt, still);
    step(wait ?? settle); // rest as the computer climber planned
    low = Math.min(low, climber.stamina);
    if (climber.state !== 'climbing') return result({ ok: climber.state === 'top', at: i, state: climber.state, reason: climber.fallReason });
    measure();
  }
  if (isHall && climber.holdsTop(wall.top)) return result({ ok: true, notes: climber.testMode.notes.slice() });
  return result({ ok: false, reason: 'beta finished, but top not reached' });
}

// handy for debugging in the console
window.game = {
  climber, wall, scene, camera, controls, isHand, replayBeta, charFile, isHall, playBeta, aimCamera,
  // test hall: choose another problem without reloading (for the measuring tools; see also the select)
  problem: (id) => { wall.setProblem(id); if (probSel) probSel.value = wall.problem.id; restart(); aimCamera(); hallLegend(); return wall.problem; },
  render: () => renderer.render(scene, camera),
  // show added holds (wall check) with a white ring, so they can be judged
  markFillers: (on = true) => {
    if (!window._fillerRings) {
      window._fillerRings = new THREE.Group();
      const geo = new THREE.TorusGeometry(0.13, 0.012, 6, 24), mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      for (const h of wall.holds.filter((x) => x.role === 'filler')) {
        const ring = new THREE.Mesh(geo, mat);
        ring.position.copy(h.pos).setZ(0.09);
        window._fillerRings.add(ring);
      }
      scene.add(window._fillerRings);
    }
    window._fillerRings.visible = on;
  },
  // whole wall in view (for screenshots); game.overview(false) = follow the climber again
  overview: (on = true) => {
    overview = on;
    controls.maxDistance = on ? 30 : 12;
    if (on && isHall) {
      camera.position.set(16, 6.5, 19);
      controls.target.set(8, 1.8, 0);
    } else if (on) {
      camera.position.set(0, 6.4, 15.5);
      controls.target.set(0, 6.3, 0);
    }
    controls.update();
    renderer.render(scene, camera);
  },
  // point the camera straight at the climber (for testing)
  look: () => {
    const t = new THREE.Vector3(climber.hip.x * 0.6, climber.hip.y + 0.45, 0);
    camera.position.add(t.clone().sub(controls.target));
    controls.target.copy(t);
    controls.update();
    renderer.render(scene, camera);
  },
};
