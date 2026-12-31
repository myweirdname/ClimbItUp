import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { nearestHold, NEAR_TOUCH, NEAR_MOUSE } from './tapAssist.js';
import { HOLD_TYPES, TOP_Y } from './holds.js';
import { LIMBS } from './limbNames.js';
import { softLight } from './light.js';
import { VERSION } from './version.js';
import { keepFresh } from './fresh.js';
import { createHall } from './hall/hall.js';
import { effortBars } from './effortBar.js';
import { RouteIntro } from './routeIntro.js';
import { loadFixedWall } from './fixedWall.js';
import { PlannedClimber } from './plannedClimber.js';
import { ContactShadows } from './contactShadow.js';
import { loadMoves } from './plannedMoves.js';
import { wall as wallShape } from './wallShape.js';
import { ForceView } from './body/forceView.js';
import { explain } from './why.js';

// Newer version online? Then reload fresh (especially for phones, see fresh.js). Not once a move has been asked for: that would throw the climb away.
let used = false; // a move asked for or made since the last (re)start
keepFresh(() => !used, () => !used && !window.game?.climber.thinking);

const CHARACTER = 'ErikaArcher.glb'; // (another one: see bodies.js)
// Walls: the test hall (fixed problems, src/hall/) and the natural wall (free climbing, saved as data: fixedWall.js). An address with an unknown wall opens the hall.
const WALLS = [['hall', 'Test hall'], ['natural', 'Natural wall']];
const NATURAL_SEED = 7; // src/natural/seed7.json (another wall: tools/newWall.js)
const params = new URLSearchParams(location.search);
for (const k of ['char', 'body', 'route', 'seed', 'flexibility', 'clothing', 'tries', 'search']) params.delete(k); // choices of old addresses that no longer exist
const isHall = params.get('wall') !== 'natural', wallMode = isHall ? 'hall' : 'natural';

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

const hemi = new THREE.HemisphereLight(0xdfefff, 0x5a6b3a, 1.1); scene.add(hemi);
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
softLight(renderer, scene, hemi, sun);

const wall = isHall ? createHall(scene) : await loadFixedWall(scene, NATURAL_SEED);
// shape of the wall for the body: the hall has its own, otherwise the plane z = 0
wallShape.use(isHall ? wall.shape : null);
if (isHall) {
  wall.setProblem('vert-1'); if (params.get('problem')) wall.setProblem(params.get('problem')); // (vert-1: its start is ready at once)
  scene.background = new THREE.Color(0xc9d3dc);
  scene.fog = new THREE.Fog(0xc9d3dc, 30, 90);
  controls.minAzimuthAngle = -1.5;
  controls.maxAzimuthAngle = 1.5;
}
const startHolds = () => wall.startFor(CHARACTER);
// Moves computed beforehand go at once, any other hold is computed while she thinks (freeMoves.js).
// ?passive=penalty = the other tendon variant · ?workers=2 = that many background workers · ?ahead=0 = computes nothing before it is asked ·
// ?fresh=1 = does not use or keep answers in the browser storage (to measure the waiting time again)
// The start stances of the hall problems are saved too (made and checked by tools/hallStarts.js). Not for this code, body or wall: then she works them out herself.
const STARTS = new URL('./hall/starts.json', import.meta.url).href;
const moves = await loadMoves(isHall ? ['vert-1'] : [], params.get('passive') === 'penalty' ? 'penalty' : 'measured',
  { free: true, look: params.get('ahead') !== '0', service: { saved: isHall ? [STARTS] : [], ...(params.get('fresh') === '1' ? { store: null } : {}) }, ...(+params.get('workers') ? { workers: +params.get('workers') } : {}) });
const climber = new PlannedClimber(scene, CHARACTER, { moves, holds: wall.holds, floor: wall.floor, top: isHall ? null : wall.top, // (the hall has its own message at the top hold)
  groups: Object.fromEntries(isHall ? wall.problems.flatMap((p) => p.holds.map((h) => [h.id, p.id])) : wall.holds.map((h) => [h.id, wallMode])) });
climber.reset(startHolds());

// Another wall = reload the page
const wallSel = document.getElementById('wall');
for (const [key, label] of WALLS) wallSel.add(new Option(label, key, false, key === wallMode));
wallSel.onchange = () => { params.set('wall', wallSel.value); params.delete('problem'); location.search = params.toString(); };

// Test hall: problem choice (per section) + play beta
const probSel = document.getElementById('problem'), waySel = document.getElementById('way');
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
    showRoute();
    probSel.blur(); // (else the next key goes to the list)
  };
  waySel.onchange = () => { waySel.blur(); playBeta(); };
  document.getElementById('betaBtn').addEventListener('click', () => playBeta());
}
// do not send Q/E/A/D to the game while a select is open
for (const el of [wallSel, probSel, waySel]) el.addEventListener('keydown', (e) => e.stopPropagation());
const dot = (color) => `<i style="background:#${color.toString(16).padStart(6, '0')}"></i>`;
// What is said about clicking on holds, on both walls
const HOW = 'Choose a hand or foot to see what it can reach: bright = yes, faint = maybe, dark = no. She needs a moment to work out a move, now and then minutes; ✕ Stop cancels.';
if (!isHall) {
  document.getElementById('legend').innerHTML = Object.values(HOLD_TYPES).map((t) => `<span>${dot(t.color)}${t.label}</span>`).join('');
  document.getElementById('shapes').textContent = `Climb to the top, any hold is allowed. Colour = type of hold (jug = easy, crimp and sloper = hard). ${HOW} Higher up she may find no way on: try other holds or start again.`;
}
// Test hall: legend = the problems of this section (colour = problem)
function hallLegend() {
  const p = wall.problem;
  document.getElementById('legend').innerHTML = wall.problems.filter((q) => q.sectionId === p.sectionId)
    .map((q) => `<span>${dot(q.colorId)}${q === p ? '<b>' + q.displayName + '</b>' : q.displayName}</span>`).join('');
  // more than one way up: the player picks which one "show me" plays
  waySel.replaceChildren(...p.ways.map((w, i) => new Option(w.name, i)));
  waySel.style.display = p.ways.length > 1 ? '' : 'none';
  document.getElementById('shapes').textContent = `${p.displayName}: ${p.goalText}. Each colour is one route (grey = extra hold), but you may use any hold. ${HOW} ▶ show me plays one way up.`;
}
if (isHall) hallLegend();
const holdMeshes = wall.holds.map((h) => h.mesh);

// ---------- HUD ----------
const $ = (id) => document.getElementById(id);
const limbEls = Object.fromEntries([...document.querySelectorAll('.limb')].map((el) => [el.dataset.limb, el]));
let toastTimer = 0;
function toast(text) {
  if (!text) return;
  const more = explain(text, document.documentElement.classList.contains('touch')), el = $('toast'); // (a "no" gets a sentence under it, why.js)
  el.textContent = more ? text.replace(/ \(.*\)$/, '') : text; // (the bracket is said in the sentence)
  if (more) el.appendChild(document.createElement('small')).textContent = more;
  el.classList.add('show');
  toastTimer = more ? Math.min(9, 2 + more.length / 18) : 1.8; // s: time to read it [assumption]
}
// What every click on a hold that had to be computed has taken, newest first. The text can be selected and copied.
const timesEl = document.createElement('details');
timesEl.className = 'panel times'; // (closed until opened)
timesEl.innerHTML = '<summary>Waiting times</summary><div></div>'; $('hud').appendChild(timesEl);
const effort = effortBars($('effort'));
let timesShown = '';
function showTimes() {
  const name = (id) => { const h = wall.holds.find((q) => q.id === id); return !h ? 'off' : isHall ? h.displayName.replace(`${wall.problem.id}/`, '') : `${HOLD_TYPES[h.type].label} ${id}`; };
  const lines = (moves.log || []).slice(-8).reverse().map((q) => moves.times(q, name)), text = lines.join('\n') || 'Click a hold without a saved move: its times appear here.';
  if (text === timesShown || (timesEl.contains(getSelection()?.anchorNode) && !getSelection().isCollapsed)) return; // (a selection stays)
  timesShown = text; timesEl.lastElementChild.textContent = text;
}
// While a move is being computed, what she is thinking about stays on screen, with the way to stop it (Escape, right click, the button)
const thinkingEl = document.createElement('div');
const LIMB_NAMES = { lh: 'left hand', rh: 'right hand', lf: 'left foot', rf: 'right foot' };
thinkingEl.id = 'thinking'; thinkingEl.className = 'panel';
const isTouch = document.documentElement.classList.contains('touch');
thinkingEl.style.cssText = `display:none;left:50%;transform:translateX(-50%);${isTouch ? 'bottom:max(186px, calc(env(safe-area-inset-bottom) + 176px))' : 'top:12px'};width:max-content;max-width:${isTouch ? '90vw' : '420px'};text-align:center;pointer-events:auto;line-height:1.45`;
thinkingEl.innerHTML = `<b></b><div></div><button type="button" style="margin-top:4px;padding:6px 16px;border:0;border-radius:8px;background:#ffe08a;color:#1d2430;font:600 14px system-ui,sans-serif;cursor:pointer;touch-action:manipulation">✕ Stop</button>${isTouch ? '' : '<small style="display:block;opacity:0.7">or press Esc, or right-click</small>'}`;
thinkingEl.querySelector('button').addEventListener('click', () => stopThinking());
$('hud').appendChild(thinkingEl);
const stopThinking = () => climber.stopThinking();
// "Diagonal to the right, hold f"
function holdText(hold) {
  if (!hold) return 'off the wall';
  if (!isHall) return `${HOLD_TYPES[hold.type].label} ${hold.id}`;
  const p = wall.problems.find((q) => q.holds.includes(hold));
  return p ? `${p.displayName}, hold ${hold.displayName.split('/')[1]}` : 'a grey linking hold';
}
function showThinking() {
  const t = climber.thinkingAbout;
  thinkingEl.style.display = t ? 'block' : 'none';
  if (!t) return;
  const [title, text] = thinkingEl.children, head = `Thinking about: ${LIMB_NAMES[t.limb]} → ${holdText(t.hold)}`;
  if (title.textContent !== head) title.textContent = head;
  if (text.textContent !== t.text) text.textContent = t.text;
}
function showMsg(html) {
  $('msg').innerHTML = html;
  $('msg').style.display = html ? 'block' : 'none';
}

// ---------- Input ----------
const TAP_MOVE = 12, TAP_TIME = 500; // px, ms: less than this is a click or a tap, not a drag
let selected = null;
let hovered = null;
const mouse = new THREE.Vector2(9, 9);
const raycaster = new THREE.Raycaster();
const KEYMAP = { q: 'lh', e: 'rh', a: 'lf', d: 'rf', 1: 'lh', 2: 'rh', 3: 'lf', 4: 'rf' };

let time = 0, best = 0;
// Test hall: play the fixed moves live (auto), top hold reached (topShown)
let auto = null, topShown = false, topMsgTimer = 0;
function playBeta() {
  restart();
  const ways = wall.waysFor(), way = ways[waySel.value] ?? ways[0];
  auto = { beta: way.moves, i: 0, t: 1.0 };
  toast(`${ways.length > 1 ? way.name : 'Beta'}: ${auto.beta.length} moves`);
}
// camera on the chosen problem (fixed view per section)
function aimCamera() {
  const c = wall.cameraFor();
  controls.target.copy(c.target);
  camera.position.copy(c.pos);
  controls.update();
}

// The whole route (hall: the holds of the problem, natural wall: up to the top) before play, see routeIntro.js
const followPoint = () => (isHall ? climber.hip.clone().add(new THREE.Vector3(0, 0.35, 0)) : new THREE.Vector3(climber.hip.x * 0.6, climber.hip.y + 0.45, 0));
const intro = new RouteIntro(camera, controls, renderer.domElement, followPoint);
function showRoute() {
  const points = isHall ? wall.problem.holds.map((h) => h.pos) : [wall.top.pos, new THREE.Vector3(0, 0, 0), ...Object.values(startHolds()).filter(Boolean).map((h) => h.pos)];
  const c = isHall ? wall.cameraFor() : null, dir = c ? c.pos.clone().sub(c.target) : new THREE.Vector3(0.08, 0.05, 1);
  dir.y *= 0.4; // (more level than the playing view: the route reads better)
  intro.start(points, dir, document.documentElement.classList.contains('touch') ? { top: 190, bottom: 70 } : { top: 30, bottom: 30 });
}

function restart() {
  clearTimeout(topMsgTimer);
  topMsgTimer = 0;
  auto = null;
  topShown = false;
  used = false;
  climber.reset(startHolds());
  best = 0;
  selected = null;
  time = 0;
  showMsg((shownNoStart = climber.ready === false ? '' : noStartMsg()));
}

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (KEYMAP[k]) selected = selected === KEYMAP[k] ? null : KEYMAP[k];
  else if (k === 'escape') { if (!stopThinking()) selected = null; } // (first stops a computation, else drops the chosen limb)
  else if (k === 'r') restart();
});

renderer.domElement.addEventListener('pointermove', (e) => {
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
});
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
// Mouse: immediately on press (as always). Finger: only on release, and only if it was a tap (see below),
// otherwise every one-finger camera move would grab a hold.
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' || e.button !== 0) return;
  grabAt(e.clientX, e.clientY, NEAR_MOUSE);
});

// Right click (without dragging, that turns the camera) stops a computation
let rightAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' && e.button === 2) rightAt = { x: e.clientX, y: e.clientY, moved: false }; });
renderer.domElement.addEventListener('pointermove', (e) => { if (rightAt && Math.hypot(e.clientX - rightAt.x, e.clientY - rightAt.y) > TAP_MOVE) rightAt.moved = true; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'touch' || e.button !== 2) return;
  if (rightAt && !rightAt.moved) stopThinking();
  rightAt = null;
});

// ---------- Touch: tap vs drag ----------
// Tap = one finger, moved < TAP_MOVE px, < TAP_TIME ms. Dragging (one finger) rotates the camera, two fingers zoom:
// OrbitControls does that itself (controls.touches). A second finger never turns it into a tap.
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
  if (e.type === 'pointerup' && t && t.id === e.pointerId && performance.now() - t.t < TAP_TIME) grabAt(t.x, t.y, NEAR_TOUCH);
  if (!fingers.size) mouse.set(9, 9); // no "hovering" with a finger: highlight gone after release
};
cvs.addEventListener('pointerup', fingerUp);
cvs.addEventListener('pointercancel', fingerUp);

function grabAt(x, y, near) { // near: how far from a hold a miss still counts (px)
  if (climber.state !== 'climbing' || climber.ready === false) return;
  mouse.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  const hold = pickHold(near);
  if (!hold) return;
  let limb = selected;
  if (!limb) {
    limb = climber.autoPick(hold);
    if (!limb) {
      // give the most useful reason of a suitable limb
      const guess = hold.pos.y > climber.hip.y + 0.1 ? ['lh', 'rh'] : ['lf', 'rf'];
      return toast(climber.check(guess[0], hold).reason || climber.check(guess[1], hold).reason || 'Out of reach');
    }
  }
  const res = climber.startMove(limb, selected && climber.letsGo(limb, hold) ? null : hold); // (a chosen foot on its own hold: it lets go)
  if (res.ok) selected = null;
  else toast(res.reason);
}

// ---------- Touch buttons (only visible with class "touch", see index.html) ----------
const againKey = isTouch ? 'tap ↺' : 'press R';
if (isTouch) {
  // choose a limb = tap the HUD box (like Q E A D)
  for (const [n, el] of Object.entries(limbEls)) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); selected = selected === n ? null : n; });
  }
  $('resetBtn').addEventListener('click', () => restart());
  $('helpBtn').addEventListener('click', () => $('help').classList.toggle('open'));
  $('gearBtn').addEventListener('click', () => $('settings').classList.toggle('open'));
  for (const el of document.querySelectorAll('.tbtn, .limb')) el.addEventListener('contextmenu', (e) => e.preventDefault());
}

function pickHold(near = NEAR_MOUSE) {
  raycaster.setFromCamera(mouse, camera);
  const hit = raycaster.intersectObjects(holdMeshes, false)[0];
  return hit ? hit.object.userData.hold : nearestHold(wall.holds, camera, mouse, near, innerWidth, innerHeight);
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- Debug screen (click 3x top right) ----------
// Force arrows (menu): drawing only, off by default
const contactShadows = new ContactShadows(scene);
const forceView = new ForceView(scene); forceView.on = $('showForces').checked;
$('showForces').onchange = (e) => { forceView.on = e.target.checked; };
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
  $('debugInfo').innerHTML =
    row('version', `<b>${VERSION}</b>`) +
    row('wall', isHall ? `hall · ${wall.problem.id}` : `natural · seed ${wall.seed}`) +
    row('fps', fps.toFixed(0)) +
    row('state', climber.state) +
    row('hip', v(climber.hip)) +
    row('com', v(climber.com)) +
    row('speed', climber.comVel.length().toFixed(2) + ' m/s') +
    row('limbs', limbs) +
    (forceView.on ? row('forces', forceView.status) : '') +
    row('selected', selected || '–');
}

// ---------- Hold highlight ----------
const WHITE = new THREE.Color(0xffffff), RED = new THREE.Color(0xd03030), BLACK = new THREE.Color(0);
function updateHighlights() {
  hovered = climber.state === 'climbing' ? pickHold() : null;
  for (const h of wall.holds) {
    const mat = h.mesh.material, t = climber.tint(selected, h, h === hovered);
    mat.emissive.copy(t ? (t.ok ? WHITE : RED) : BLACK); mat.emissiveIntensity = t ? t.light : 0;
  }
  renderer.domElement.style.cursor = hovered ? 'pointer' : 'default';
}

// ---------- Loop ----------
// An error in one frame may not stop the game: the loop goes on, and every different error is shown once on the screen and logged.
const frameErrors = [];
function reportError(e) {
  const text = String(e?.message || e); if (frameErrors.includes(text) || frameErrors.length >= 20) return;
  frameErrors.push(text); console.error('game loop:', e);
  let el = document.getElementById('gameError');
  if (!el) {
    el = document.createElement('div'); el.id = 'gameError'; el.onclick = () => { el.style.display = 'none'; };
    el.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);max-width:90%;padding:8px 14px;border-radius:8px;background:#8b1e1e;color:#fff;font:13px system-ui,sans-serif;z-index:20;cursor:pointer';
    document.body.appendChild(el);
  }
  el.style.display = 'block'; el.textContent = `Something went wrong: ${text}. Press R to restart, or reload the page. (click to close)`;
}
function guard(part) { try { part(); } catch (e) { reportError(e); } }
// A problem without a computed start: the message stays on screen (it is also given as a short notice)
const noStartMsg = () => (climber.noStart ? `${climber.noStart.replace(/ (\d+) s$/, ' <span style="white-space:nowrap">$1 s</span>')}<small>${climber.starting ? (isHall ? 'Another problem can be chosen meanwhile.' : '') : isHall ? 'Choose another problem.' : ''}</small>` : '');
let shownNoStart = '';
const clock = new THREE.Clock();
let overview = false;
let wasLoading = false;
function frame() {
  requestAnimationFrame(frame); // first: whatever fails below, there is a next frame
  const dt = Math.min(clock.getDelta(), 1 / 30);
  guard(() => simulate(dt));
  guard(updateHighlights);
  guard(bodyFrame);
  if (isHall) guard(() => hallFrame(dt));
  guard(() => view(dt));
  guard(() => renderer.render(scene, camera));
}
function simulate(dt) {
  const wasState = climber.state;
  const loading = climber.ready === false;
  if (loading) showMsg(climber.loadError ? `Loading failed<small>${climber.loadError}</small>` : 'Loading character…');
  else if (wasLoading || noStartMsg() !== shownNoStart) showMsg((shownNoStart = noStartMsg()));
  wasLoading = loading;
  climber.setSelected(selected);
  climber.update(dt);
  if (climber.next || climber.move) used = true;
  if (climber.state === 'climbing' && !loading) time += dt;

  if (wasState !== climber.state && climber.state === 'top') showMsg(`🏔️ Top reached!<small>${time.toFixed(1)} s · ${againKey} to climb again</small>`);
}
function view(dt) {
  // Camera follows the climber (not in the overview of the whole wall, see game.overview)
  if (intro.active) intro.update(climber.ready !== false);
  else if (!overview) {
    const desired = followPoint();
    const newTarget = controls.target.clone().lerp(desired, 1 - Math.exp(-3 * dt));
    camera.position.add(newTarget.clone().sub(controls.target));
    controls.target.copy(newTarget);
  }
  controls.update();
  sun.position.set(climber.hip.x + 4, climber.hip.y + 8, 8);
  sun.target.position.set(climber.hip.x, climber.hip.y, 0);

  // HUD
  const h = Math.max(0, climber.hip.y - 0.9);
  best = Math.max(best, h);
  $('height').textContent = isHall ? `${h.toFixed(1)} m` : `${h.toFixed(1)} m / ${(TOP_Y - 1.5).toFixed(0)} m`;
  $('best').textContent = `${best.toFixed(1)} m`;
  $('time').textContent = `${time.toFixed(1)} s`;
  effort.draw(climber.efforts, isHall ? wall.waysFor() : []);
  for (const n of LIMBS) {
    const l = climber.limbs[n];
    limbEls[n].className = 'limb' + (l.hold ? ' attached' : '') + (l.move ? ' moving' : '') + (selected === n ? ' selected' : '');
  }
  if (toastTimer > 0 && (toastTimer -= dt) <= 0) $('toast').classList.remove('show');
  forceView.update(climber);
  contactShadows.update(climber);
  updateDebug(dt);
}
// What she has to say, the waiting times and what she is thinking about
function bodyFrame() {
  if (climber.notice) { toast(climber.notice); climber.notice = ''; }
  if (timesEl.open) showTimes();
  showThinking();
}
// Test hall per frame: play the fixed moves (next move once nothing is on its way and she is no longer thinking),
// and report when a hand has the top hold of the problem.
function hallFrame(dt) {
  if (auto && climber.ready !== false && !climber.thinking && !LIMBS.some((n) => climber.limbs[n].move)) {
    const q = auto.asked; // the move before: did it get there? Otherwise stop: the rest starts from where it would have ended
    if (q && (climber.base?.on[q.n] ?? null) !== (q.hold?.id ?? null)) {
      showMsg(`Beta stopped at move ${auto.i} of ${auto.beta.length}<small>${q.what}: did not get there. You can go on yourself, or ${againKey} to start over.</small>`);
      clearTimeout(topMsgTimer); topMsgTimer = setTimeout(() => showMsg(''), 6000); auto = null;
    } else if ((auto.t -= dt) <= 0) {
      if (auto.i >= auto.beta.length) auto = null;
      else {
        const [n, hold] = auto.beta[auto.i++];
        const res = climber.startMove(n, hold); auto.asked = { n, hold, what: `${LIMB_NAMES[n]} ${hold ? '→ ' + hold.displayName.split('/')[1] : 'lets go'}` };
        toast(`Move ${auto.i}/${auto.beta.length}: ${n} ${hold ? '→ ' + hold.displayName.split('/')[1] : 'let go'}` +
          (res.ok ? '' : ` · REFUSED: ${res.reason}`));
        auto.t = 0.8;
        if (!res.ok) auto = null; // (the rest was computed from where this move ends)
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
showRoute();
frame();

// handy for debugging in the console
window.game = {
  climber, wall, scene, camera, controls, isHall, playBeta, aimCamera, showThinking, frameErrors, charFile: CHARACTER,
  // test hall: choose another problem without reloading (for the measuring tools; see also the select)
  problem: (id) => { intro.cancel(); wall.setProblem(id); probSel.value = wall.problem.id; restart(); aimCamera(); hallLegend(); return wall.problem; },
  render: () => renderer.render(scene, camera),
  // whole wall in view (for screenshots); game.overview(false) = follow the climber again
  overview: (on = true) => {
    intro.cancel(); overview = on;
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
    intro.cancel();
    const t = new THREE.Vector3(climber.hip.x * 0.6, climber.hip.y + 0.45, 0);
    camera.position.add(t.clone().sub(controls.target));
    controls.target.copy(t);
    controls.update();
    renderer.render(scene, camera);
  },
};
