import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createWall, WALL, HOLD_TYPES } from './wall.js';
import { LIMBS, isHand } from './rules.js';
import { StickClimber } from './stickClimber.js';
import { RigClimber } from './rigClimber.js';
import { VERSION } from './version.js';
import { keepFresh } from './fresh.js';
import { loadReach } from './reach.js';
import { createHall } from './hall/hall.js';
import { enableTestMode } from './hall/testMode.js';

// Nieuwere versie online? Dan vers herladen (vooral voor de gsm, zie fresh.js).
keepFresh();

// Rekentijd per beeld voor het lichaam (ms): het werk van een nieuwe stand (begin van een zet) wordt over enkele beelden
// gespreid i.p.v. het hele scherm 50–300 ms te bevriezen (audit stap 6, RigClimber.update)
const FRAME_BUDGET = 10;

// Personages: echte (Mixamo) personages met animatie + IK, of ons eerste fysische stokpoppetje
const CHARACTERS = [
  ['Megan', 'Megan.glb'], ['Sophie', 'Sophie.glb'], ['Erika Archer', 'ErikaArcher.glb'],
  ['Ninja', 'Ninja.glb'], ['Amy', 'Amy.glb'], ['X Bot (testpop)', 'XBot.glb'], ['Stokpoppetje', 'stick'],
];
const params = new URLSearchParams(location.search);
// Standaard Erika Archer: realistisch en haalt de top van elke natuurlijke wand (die is afgesteld op het gemiddelde
// lichaam; Megan en Sophie zijn kleiner dan gemiddeld en lopen er vaak op vast)
const charFile = params.get('char') || 'ErikaArcher.glb';
// Wand: natuurlijk (vrij klimmen, alle grepen), testzaal, of met routes (kleur = route). Routes/Gemengd = oude experimentele
// routegenerator (routes.js, laadt heel traag): grijs onderaan de lijst ("do not use") tot er beslist is wat ermee gebeurt;
// via ?wall=routes / ?wall=mixed nog bereikbaar.
const WALLS = [['natural', 'Natuurlijk'], ['zaal', 'Testzaal (lichaam testen)'],
  ['routes', 'Routes – do not use', true], ['mixed', 'Gemengd – do not use', true]];
const wallMode = WALLS.some(([k]) => k === params.get('wall')) ? params.get('wall') : 'natural';
// Testzaal (src/hall/): compacte boulderzaal met vaste problemen om het lichaam te testen (geen spel). Kracht en vallen uit,
// de regels melden alleen (hall/testMode.js). Het lichaam denkt nog overal "verticaal vlak z = 0" (stap Z1 = voor-toestand).
const isHall = wallMode === 'zaal';
const seed = +(params.get('seed') || 7);
// Lenigheid van het lichaam (anatomy.js): 1 = gemiddelde volwassene (norm), 2 = uiterst lenig. Basis voor het
// latere RPG-element (lenigheid als eigenschap van een personage).
const LENIG_OPTIONS = [['1', '1 – gemiddeld'], ['1.5', '1,5 – lenig'], ['2', '2 – zeer lenig']];
const lenig = LENIG_OPTIONS.some(([k]) => k === params.get('lenig')) ? +params.get('lenig') : 1;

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
// gsm/tablet: één vinger slepen = draaien, twee vingers = zoomen (verschuiven staat uit: de camera volgt de klimmer)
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

// bereikbaarheidskaarten van de personages (de spelregels rekenen met het anatomische lichaam)
await loadReach();
const wall = isHall ? createHall(scene) : createWall(scene, { mode: wallMode, seed });
if (isHall) {
  wall.setProblem(params.get('probleem'));
  scene.background = new THREE.Color(0xc9d3dc);
  scene.fog = new THREE.Fog(0xc9d3dc, 30, 90);
  controls.minAzimuthAngle = -1.5;
  controls.maxAzimuthAngle = 1.5;
}
const hasRoutes = wall.routes.length > 0;
let route = hasRoutes ? wall.routes[Math.min(+(params.get('route') || 0), wall.routes.length - 1)] : null;
let routeOnly = hasRoutes; // zoals boulderen: alleen grepen van je eigen route
const startHolds = () => (route ? route.start : wall.startFor(charFile));
const climber = charFile === 'stick' ? new StickClimber(scene) : new RigClimber(scene, charFile);
// Limiet op de extra wand-pogingen per stand (RigClimber.wallTryLimit, standaard 10 s): keuze in het debugscherm, onthouden via
// ?pogingen= (seconden)
if (params.get('pogingen') && climber.wallTryLimit != null) climber.wallTryLimit = 1000 * +params.get('pogingen');
const tryLimitSel = document.getElementById('tryLimit');
if (tryLimitSel && climber.wallTryLimit != null) {
  const cur = climber.wallTryLimit / 1000;
  const opts = [0, 0.1, 0.25, 0.5, 1, 2, 5, 10];
  if (!opts.includes(cur)) opts.push(cur), opts.sort((a, b) => a - b);
  for (const s of opts) tryLimitSel.add(new Option(s === 0 ? '0 (geen)' : `${s} s`, s, false, s === cur));
  tryLimitSel.onchange = () => {
    climber.wallTryLimit = 1000 * +tryLimitSel.value;
    params.set('pogingen', tryLimitSel.value);
    history.replaceState(null, '', '?' + params);
  };
} else if (tryLimitSel) tryLimitSel.parentElement.style.display = 'none';
climber.lenig = lenig;
if (isHall) enableTestMode(climber);
climber.obstacles = wall.holds; // het lichaam mag niet door grepen gaan
climber.reset(startHolds());

// Keuzelijsten: ander personage of andere wand = pagina herladen (de wand wordt opnieuw gebouwd)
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
// Lenigheid: meteen toepassen (geen herladen), onthouden in de adresbalk. Het stokpoppetje heeft geen gewrichtsmodel.
// (een oude index.html uit de browsercache heeft de keuzelijst nog niet: dan gewoon overslaan)
const lenigSel = document.getElementById('lenig');
if (lenigSel) {
  for (const [key, label] of LENIG_OPTIONS) lenigSel.add(new Option(label, key, false, +key === lenig));
  document.getElementById('lenigPick').style.display = charFile === 'stick' ? 'none' : '';
  lenigSel.onchange = () => {
    climber.lenig = +lenigSel.value;
    if (climber.anat) climber.anat.lenig = climber.lenig;
    params.set('lenig', lenigSel.value);
    history.replaceState(null, '', '?' + params);
  };
}

// Routekeuze (alleen bij een wand met routes) + legende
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
// Testzaal: keuze probleem (per sectie) + beta afspelen
const probSel = document.getElementById('problem');
if (probSel) {
  document.getElementById('problemPick').style.display = isHall ? '' : 'none';
  document.getElementById('hallRow').style.display = isHall ? '' : 'none';
  if (isHall) {
    for (const s of wall.sections) {
      const grp = document.createElement('optgroup');
      grp.label = `${s.id} · ${s.naam}`;
      for (const p of wall.problems.filter((q) => q.sectie === s.id)) grp.appendChild(new Option(p.naam, p.id, false, p === wall.problem));
      probSel.appendChild(grp);
    }
    probSel.onchange = () => {
      wall.setProblem(probSel.value);
      params.set('probleem', probSel.value);
      history.replaceState(null, '', '?' + params);
      restart();
      aimCamera();
      hallLegend();
    };
    document.getElementById('betaBtn').addEventListener('click', () => playBeta());
  }
}
// Q/E/A/D en pijltjes niet naar het spel sturen terwijl een keuzelijst open is
for (const el of [charSel, wallSel, lenigSel, routeSel, probSel]) el?.addEventListener('keydown', (e) => e.stopPropagation());
const onlyBox = document.getElementById('routeOnly');
onlyBox.onchange = () => { routeOnly = onlyBox.checked; applyRouteLook(); };
const dot = (color) => `<i style="background:#${color.toString(16).padStart(6, '0')}"></i>`;
document.getElementById('legend').innerHTML = hasRoutes
  ? wall.routes.map((r) => `<span>${dot(r.color)}${r.name} ${r.grade}</span>`).join('')
  : Object.values(HOLD_TYPES).map((t) => `<span>${dot(t.color)}${t.label}</span>`).join('');
document.getElementById('shapes').textContent = hasRoutes
  ? 'Kleur = route · vorm = soort greep: bol = jug, balkje = richel, klein balkje = crimp, platte bol = sloper, brede balk = top'
  : 'Vrij klimmen: alle grepen mogen. Kleur = soort greep (jug = makkelijk, crimp en sloper = zwaar).' + tooHard();
// Testzaal: legende = de problemen van deze sectie (kleur = probleem)
function hallLegend() {
  const p = wall.problem;
  document.getElementById('legend').innerHTML = wall.problems.filter((q) => q.sectie === p.sectie)
    .map((q) => `<span>${dot(q.kleur)}${q === p ? '<b>' + q.naam + '</b>' : q.naam}</span>`).join('');
  document.getElementById('shapes').textContent = `Testzaal – ${p.naam}: ${p.doel}. Kleur = probleem, vorm = soort greep; ` +
    'alle grepen mogen. Kracht en vallen staan uit, de regels melden alleen. ▶ speelt de vaste zetten af.';
}
if (isHall) hallLegend();
// De natuurlijke wand is afgesteld op een gemiddelde volwassene (bodies.js); kan het gekozen personage hem volgens de
// computerklimmer niet uitklimmen, dan zeggen we het (later: RPG-niveau per personage)
function tooHard() {
  const r = wall.resultFor && wall.resultFor(charFile);
  if (!r || r.ok) return '';
  const name = (CHARACTERS.find(([, f]) => f === charFile) || [charFile])[0];
  return r.stuckY ? ` Let op: deze wand is te moeilijk voor ${name} (vast op ${r.stuckY.toFixed(1).replace('.', ',')} m).`
    : ` Let op: deze wand is te moeilijk voor ${name}.`;
}
// Grepen van andere routes doorschijnend tonen als je alleen je eigen route mag gebruiken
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
// Testzaal: vaste zetten live afspelen (auto), topgreep gehaald (topShown)
let auto = null, topShown = false;
function playBeta() {
  restart();
  auto = { beta: wall.betaFor(charFile), i: 0, t: 1.0 };
  toast(`Beta: ${auto.beta.length} zetten`);
}
// camera op het gekozen probleem (vaste stand per sectie)
function aimCamera() {
  const c = wall.cameraFor();
  controls.target.copy(c.target);
  camera.position.copy(c.pos);
  controls.update();
}

function restart() {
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
// Muis: meteen bij het indrukken (zoals altijd). Vinger: pas bij het loslaten, en alleen als het een tik was (zie onder),
// anders zou elke camerabeweging met één vinger een greep vastpakken.
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' || e.button !== 0) return;
  grabAt(e.clientX, e.clientY);
});

// ---------- Touch: tikken vs slepen ----------
// Tik = één vinger, < TAP_MOVE px bewogen, < TAP_TIME ms. Slepen (één vinger) draait de camera, twee vingers zoomen:
// dat doet OrbitControls zelf (controls.touches). Een tweede vinger maakt er nooit een tik van.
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
  if (!fingers.size) mouse.set(9, 9); // geen "zweven" met een vinger: markering weg na het loslaten
};
cvs.addEventListener('pointerup', fingerUp);
cvs.addEventListener('pointercancel', fingerUp);

function grabAt(x, y) {
  if (climber.state !== 'climbing' || climber.ready === false) return;
  mouse.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  const hold = pickHold();
  if (!hold) return;
  if (!allowed(hold)) return toast(`Die greep hoort niet bij route ${route.name}`);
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
  if (res.ok && res.note) toast(`Regels: ${res.note} (zaal: toch toegelaten)`);
}

// ---------- Touch-knoppen (alleen zichtbaar met klasse "touch", zie index.html) ----------
const isTouch = document.documentElement.classList.contains('touch');
const againKey = isTouch ? 'tik op ↺' : 'druk R';
if (isTouch) {
  // ledemaat kiezen = tikken op het HUD-vakje (zoals Q E A D)
  for (const [n, el] of Object.entries(limbEls)) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); selected = selected === n ? null : n; });
  }
  // pijltjeskruis: ingedrukt houden = pijltjestoets ingedrukt houden (zelfde `keys`)
  for (const b of document.querySelectorAll('#tpad [data-key]')) {
    const k = b.dataset.key;
    const up = () => { keys.delete(k); b.classList.remove('down'); };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      keys.add(k);
      b.classList.add('down');
      try { b.setPointerCapture(e.pointerId); } catch { /* vinger al weg */ }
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
  $('debugInfo').innerHTML =
    row('versie', `<b>${VERSION}</b>`) +
    row('wand', `${wallMode} · seed ${seed}` + (wall.info.fillers != null ? ` · +${wall.info.fillers} grepen · ${wall.info.ms} ms` : '')) +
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
    row('geselect.', selected || '–') +
    (climber.wait ? row('denken', `laatste ${(climber.wait.last / 1000).toFixed(2)} s · max ${(climber.wait.max / 1000).toFixed(2)} s` +
      ` · ${climber.wait.n}×`) : '');
}

// ---------- Greep-markering ----------
// (testzaal: wit = de regels vinden het goed, rood = de regels zouden het weigeren – je mag het toch)
const ruleOk = (r) => r.ok && !r.note;
const WHITE = new THREE.Color(0xffffff), RED = new THREE.Color(0xd03030), BLACK = new THREE.Color(0);
function updateHighlights() {
  hovered = climber.state === 'climbing' ? pickHold() : null;
  for (const h of wall.holds) {
    const mat = h.mesh.material;
    let color = BLACK, intensity = 0;
    // Grepen hebben nu routekleuren: bereikbaar = wit oplichten, niet bereikbaar = rood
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
  if (loading) showMsg(climber.loadError ? `Laden mislukt<small>${climber.loadError}</small>` : 'Personage laden…');
  else if (wasLoading) showMsg('');
  wasLoading = loading;
  climber.setSelected(selected);
  climber.update(dt, input, FRAME_BUDGET);
  if (climber.state === 'climbing' && !loading) time += dt;

  if (wasState !== climber.state) {
    if (climber.state === 'top') {
      showMsg(`🏔️ Top bereikt!<small>${time.toFixed(1)} s · ${againKey} om opnieuw te klimmen</small>`);
    } else if (climber.state === 'falling') {
      selected = null;
      showMsg(`Gevallen!<small>${climber.fallReason} · ${againKey} om opnieuw te proberen</small>`);
    }
  }

  updateHighlights();
  if (isHall) hallFrame(dt);

  // Camera volgt de klimmer (niet in het overzicht van de hele wand, zie game.overview)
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
// Testzaal per beeld: de vaste zetten afspelen (volgende zet als niets meer onderweg is en het lichaam niet meer "denkt"),
// en melden als een hand de topgreep van het probleem heeft.
function hallFrame(dt) {
  if (auto && climber.ready !== false && !climber.frameJob && !LIMBS.some((n) => climber.limbs[n].move)) {
    if ((auto.t -= dt) <= 0) {
      if (auto.i >= auto.beta.length) auto = null;
      else {
        const [n, hold] = auto.beta[auto.i++];
        const res = climber.startMove(n, hold);
        toast(`Zet ${auto.i}/${auto.beta.length}: ${n} ${hold ? '→ ' + hold.naam.split('/')[1] : 'los'}` +
          (res.ok ? (res.note && hold ? ` · regels: ${res.note}` : '') : ` · GEWEIGERD: ${res.reason}`));
        auto.t = 0.8;
      }
    }
  }
  if (!topShown && climber.holdsTop(wall.top)) {
    topShown = true;
    showMsg(`Top!<small>${wall.problem.naam} · ${againKey} om opnieuw te beginnen</small>`);
    setTimeout(() => { if (topShown) showMsg(''); }, 2500);
  }
}
if (isHall) aimCamera();
frame();

// Test: speel de beta van de computerklimmer af in het échte spel, met het echte personage en zijn
// echte schouders, kracht en balans. Geeft terug waar het misloopt (of dat de top gehaald is).
// Werkt ook als het browserpaneel verborgen is (stapt de simulatie zelf).
async function replayBeta(beta = wall.betaFor(charFile) || (wall.pathFor && wall.pathFor(charFile)), { settle = 1.2, dt = 1 / 30 } = {}) {
  if (climber.loading) await climber.loading;
  if (!beta) return { ok: false, reason: 'geen beta voor dit personage' };
  restart();
  const still = { x: 0, y: 0 };
  const step = (secs) => { for (let t = 0; t < secs; t += dt) climber.update(dt, still); };
  step(settle);
  let low = 100;
  const err = { hand: 0, foot: 0 }; // grootste afstand pols/enkel ↔ greep (cm), zichtbare echtheid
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
    step(wait ?? settle); // rusten zoals de computerklimmer plande
    low = Math.min(low, climber.stamina);
    if (climber.state !== 'climbing') return result({ ok: climber.state === 'top', at: i, state: climber.state, reason: climber.fallReason });
    measure();
  }
  if (isHall && climber.holdsTop(wall.top)) return result({ ok: true, notes: climber.testMode.notes.slice() });
  return result({ ok: false, reason: 'beta af, maar top niet bereikt' });
}

// handig om te debuggen in de console
window.game = {
  climber, wall, scene, camera, controls, isHand, replayBeta, charFile, isHall, playBeta, aimCamera,
  // testzaal: ander probleem kiezen zonder herladen (voor de meethulpjes; zie ook de keuzelijst)
  problem: (id) => { wall.setProblem(id); if (probSel) probSel.value = wall.problem.id; restart(); aimCamera(); hallLegend(); return wall.problem; },
  render: () => renderer.render(scene, camera),
  // bijgezette grepen (wandcontrole) met een witte ring tonen, om ze te kunnen beoordelen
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
  // hele wand in beeld (voor screenshots); game.overview(false) = weer de klimmer volgen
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
  // camera direct op de klimmer richten (voor testen)
  look: () => {
    const t = new THREE.Vector3(climber.hip.x * 0.6, climber.hip.y + 0.45, 0);
    camera.position.add(t.clone().sub(controls.target));
    controls.target.copy(t);
    controls.update();
    renderer.render(scene, camera);
  },
};
