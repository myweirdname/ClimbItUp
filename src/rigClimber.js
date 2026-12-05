// Klimmer met een echt (Mixamo-)personage.
// Erft alle klimregels, kracht en balans van Climber (src/climber.js); alleen het lichaam is anders:
// motion-capture animatie + IK op de grepen + grip, i.p.v. het fysische stokpoppetje.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Climber, LIMBS, isHand } from './climber.js';
import { BODIES } from './bodies.js';
import { enableDQS } from './dqs.js';
import { Anatomy, ROM, LENIG, WANT_W, carry } from './anatomy.js';
import { HOLD_RADIUS } from './holds.js';
import {
  wp, twoBoneIK, keepOut, aim, wristTarget, footTargets, findBones, grip, raiseClavicle, rotateWorld, penetration,
  GRIP_FINGERS, gripThumb, footSize, FOOT_VARIANTS,
} from './rig.js';
import { measureTorso, solveStance, bodyAt, frameTurn, NEUTRAL } from './stance.js';

const ASSETS = new URL('../assets/', import.meta.url).href;
const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
const HIP_Z = 0.23;          // heupen dicht bij de wand (spanning: bekken naar de wand)
const LEAN_FEET = 0.08;      // bovenlijf nauwelijks naar achter met voeten op de wand
const TORSO_NEUTRAL = 0.85;  // hoeveel van rug/nek uit de neutrale stand komt (rest: de animatie, voor leven)
const LOOK_RATE = 6;         // hoe snel het hoofd naar een nieuw kijkpunt draait (1/s)
const MAX_OUT = 0.25;        // hoogstens zoveel extra van de wand leunen om ruimte te maken (m)
const OUT_SMOOTH = 0.25;     // s: hoe vloeiend het lichaam van de wand weg (of terug) leunt
const LEAN_HANG = 0.0;       // zonder voeten recht onder de handen
const IDLE_CALM = 0.6;       // animatie dempen voor rustig hangen
const YAW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const DEG = THREE.MathUtils.degToRad;
const SWIVEL_RATE = 1.5 * Math.PI; // elleboog/knie draait hoogstens 270°/s naar een nieuwe stand
const TWIST_RATE = 240;          // scheenbeen en hand draaien hoogstens zoveel °/s naar een nieuwe stand
const PRO_SHARE = 0.5;           // deel van de pronatie/supinatie dat in het onderarmbot zit (rest: pols)
const HIP_SMOOTH = 0.3;  // s: hoe snel het gewicht naar de nieuwe houding gaat (gedempte veer)
const PREP = 0.25;      // deel van een zet waarin eerst het gewicht verschuift (hand/voet houdt nog vast)
const HAND_ARC = 0.04, FOOT_ARC = 0.05; // m: kleine boog van de wand af tijdens het reiken / stappen
// Hoeveel het pad van een bewegende hand/voet van de wand weg moet om niet door andere grepen te gaan:
// per greep vlak naast het rechte pad een "bult" (cos²) rond het punt waar het pad er het dichtst langs komt.
// pts = punten van het ledemaat t.o.v. pols/enkel met hun dikte (voet: enkel + tenen). Geeft lift(e) (m).
function pathLift(from, to, holds, skip, pts, arc) {
  const dx = to.x - from.x, dy = to.y - from.y, len2 = Math.max(dx * dx + dy * dy, 1e-9), len = Math.sqrt(len2);
  const bumps = [];
  for (const h of holds) {
    if (skip.includes(h)) continue;
    const s = THREE.MathUtils.clamp(((h.pos.x - from.x) * dx + (h.pos.y - from.y) * dy) / len2, 0, 1);
    for (const [off, r] of pts) {
      const px = from.x + dx * s + off.x, py = from.y + dy * s + off.y;
      const dxy = Math.hypot(px - h.pos.x, py - h.pos.y), R = HOLD_RADIUS[h.type] + r;
      if (dxy >= R) continue;
      const zBase = from.z + (to.z - from.z) * s + Math.sin(Math.PI * s) * arc + off.z;
      const need = h.pos.z + Math.sqrt(R * R - dxy * dxy) - zBase;
      if (need > 0) bumps.push({ s, need, w: Math.min(0.5, 0.12 + R / Math.max(len, 0.05)) });
    }
  }
  if (!bumps.length) return null;
  return (e) => {
    let z = 0;
    for (const b of bumps) {
      const x = Math.abs(e - b.s);
      if (x < b.w) z = Math.max(z, b.need * Math.cos((Math.PI * x) / (2 * b.w)) ** 2);
    }
    return z * Math.min(1, e / 0.12, (1 - e) / 0.12); // vertrekken en aankomen op de greep zelf
  };
}
const SHORT_RATE = 10;   // 1/s: hoe snel het lichaam bijschuift als de armen tekortschieten
const PEL_SMOOTH = 0.35; // s: hoe vloeiend bekken en rug naar de houding van een nieuwe stand gaan (stance.js)
// Met de houdingsoplosser per stand draait een knie niet langs standen die meer dan zoveel graden (heup + knie samen)
// buiten het menselijk bereik liggen (anders zwaait hij bij een omdraaiend bekken "achterlangs", dij 130° verdraaid)
const PATH_HARD = 25;
// Voetstand (tenen / binnenkant / buitenkant, zie footTargets in rig.js): gekozen per stand, niet per beeld.
const FOOT_TURN = 0.5;       // s: zo lang draait een staande voet (rond de bal van de voet) naar een andere stand
const FOOT_REDECIDE = 0.1;   // m: binnen dezelfde stand opnieuw kiezen als het heupdoel zoveel verschoof (pijltjes)
const FOOT_CONFIRM = 0.3;    // s na het neerzetten: keuze bevestigen met de echte heup (gewicht is dan ~ter plaatse)
const FOOT_COLLIDE = 150;    // voet (enkel → bal) door een andere greep: even erg als een knie door de wand (COLLIDE)
// Een voetstand die het been niet kan waarmaken (voet kan binnen enkel en scheenbeen niet in die richting draaien)
// is geen echte stand: de schoen staat dan niet zo op de greep. Kost per (afwijking / 30°)² bovenop solveLeg.
const FOOT_MISS = 4;
// Bij (bijna) gelijke kost de tenen: recht onder het lichaam staat een klimmer op de tenen; de rand is voor als
// het nodig is (kikker, ingedraaide heup). Klein t.o.v. de kosten van een stand die echt wringt (5–100).
const EDGE_BIAS = 0.5;
// Kritisch gedempte veer (zoals Unity's SmoothDamp): x gaat naar target met snelheid v, zonder overschieten
function smoothDamp(x, v, target, T, dt) {
  const w = 2 / T, k = w * dt, e = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
  const change = x.clone().sub(target);
  const temp = v.clone().addScaledVector(change, w).multiplyScalar(dt);
  v.sub(temp.clone().multiplyScalar(w)).multiplyScalar(e);
  x.copy(target).add(change.add(temp).multiplyScalar(e));
}
// ---------- Bewegen via sleutelhoudingen (stap 5, fix.keys) ----------
const KEY_REST = 0.5;  // s: kleine geplande overgang in rust (heupdoel > 10 cm verschoven, pijltjes)
// °/s: hoogste draaisnelheid van bekken en rug tijdens een geplande overgang (stap 5b, fix.turnRate). Zoals het hoogste dat
// stap 4 haalde (veer met smoothstep-doel), dat de gebruiker niet te snel vond; met minimum jerk over de zetduur alleen kwam
// een techniekwissel van 50–75° tot 190°/s en draaide A' (in ~0,2 s gewicht verplaatsen) tot 240°/s.
const KEY_TURN_RATE = 100;
const KEY_WIDE = 0.25; // m: in de tussenhouding A' mag het bekken zoveel van het heupdoel van de regels staan
// Knie-/elleboogpad (planKeys): KEY_STAGES tijdstippen; KEY_SMOOTH = kost per (90°)² draaien tussen twee tijdstippen
// (zelfde schaal als jointCost: 0,3 = aan de normgrens; een botsing = COLLIDE 150); KEY_PULL = aantrekking naar de knie-/
// elleboogstand van A' per (90°)² rond het einde van het gewicht verplaatsen (0: gaf knieën die even heen en terug draaiden;
// het lichaam van A' telt wel mee via de geplande kromme).
const KEY_STAGES = 10, KEY_SMOOTH = 8, KEY_PULL = 0;
const KEY_HOLD = 20; // het vrije ledemaat houdt tijdens het gewicht verplaatsen nog vast: per (90°)² weg van zijn stand in A
const KEY_END = 1;   // eindstand: voorkeur voor de knie-/elleboogstand die de oplosser per stand (B) koos, per (90°)²
// De eindstand blijft de hele rust staan (≥ 0,8 s ≈ 8 tijdstippen), een tussenstand maar één tijdstip: ongemak of botsing
// in de eindstand telt KEY_STAY keer (anders bleef een knie liever onmogelijk staan dan even langs een greep te gaan)
const KEY_STAY = 8;
// °/s: zo snel draait een knie/elleboog hoogstens rond zijn as tijdens een geplande overgang (anders "springt" hij liever
// 180° in een tiende van een seconde dan even een greep of de wand te raken)
const KEY_RATE = 360;
// °/s: hoe snel pronatie en pols hoogstens draaien (in gewrichtsruimte: tussen twee standen binnen het bereik blijft de hand
// binnen het bereik). Ruim onder wat een onderarm kan (een snelle pronatie haalt > 1000°/s), maar zonder sprong.
const HAND_RATE = 300;
const PAIR = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };
const mj = (u) => u * u * u * (10 - 15 * u + 6 * u * u); // minimum jerk (Flash & Hogan 1985): 0 → 1
// Quintisch segment met versnelling 0 aan beide uiteinden (minimum jerk) en snelheden v0, v1 (× duur): u = 0..1
function quintic(x0, x1, v0, v1, u) {
  const u3 = u * u * u, u4 = u3 * u, u5 = u4 * u;
  return x0 + (x1 - x0) * (10 * u3 - 15 * u4 + 6 * u5) + v0 * (u - 6 * u3 + 8 * u4 - 3 * u5) + v1 * (-4 * u3 + 7 * u4 - 3 * u5);
}
// Kromme door knopen (ts[k], xs[k]): vertrek met snelheid v0 (per s), aankomst stil; quintische stukken met versnelling 0
// in de knopen. Snelheid in een tussenknoop: gewogen gemiddelde van de twee hellingen, 0 als de knoop een top is (geen
// overschieten, zoals Fritsch-Carlson).
function trackN(ts, xs, v0) {
  const n = ts.length, v = new Array(n).fill(0);
  v[0] = v0;
  for (let k = 1; k < n - 1; k++) {
    const T1 = ts[k] - ts[k - 1], T2 = ts[k + 1] - ts[k], s1 = (xs[k] - xs[k - 1]) / T1, s2 = (xs[k + 1] - xs[k]) / T2;
    if (s1 * s2 > 0) v[k] = Math.sign(s1) * Math.min(Math.abs((T2 * s1 + T1 * s2) / (T1 + T2)), 3 * Math.min(Math.abs(s1), Math.abs(s2)));
  }
  return { ts, xs, v, x0: xs[0], x1: xs[n > 2 ? 1 : 0], x2: xs[n - 1] };
}
// A (tijd 0) → A' (tijd T1) → B (tijd T1 + T2); T1 = 0: rechtstreeks A → B
const track = (x0, x1, x2, v0, T1, T2) => (T1 > 1e-6 ? trackN([0, T1, T1 + T2], [x0, x1, x2], v0) : trackN([0, T2], [x0, x2], v0));
function trackAt(k, tau) {
  const { ts, xs, v } = k, n = ts.length;
  if (tau <= ts[0]) return xs[0];
  if (tau >= ts[n - 1]) return xs[n - 1];
  let i = 0;
  while (i < n - 2 && tau > ts[i + 1]) i++;
  const T = ts[i + 1] - ts[i];
  return quintic(xs[i], xs[i + 1], v[i] * T, v[i + 1] * T, (tau - ts[i]) / T);
}
const wrapPi = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
// Nulrichting voor de knie-/elleboogstand rond de as gewricht → pols/enkel (swing-twist t.o.v. de richting "naar de wand",
// zoals Baerlocher & Boulic 2001): "omlaag" meegedraaid met de kleinste draaiing van "naar de wand" naar die as. Alleen
// onbepaald als pols/enkel recht ACHTER het gewricht zou zitten (van de wand af) – dat kan aan een wand niet. (Een referentie
// die vanuit de beginstand meedraait, werd onstabiel als een hand van onder naar boven langs de schouder reikt.)
const TO_WALL = new THREE.Vector3(0, 0, -1), DOWN = new THREE.Vector3(0, -1, 0);
const refOf = (ax) => DOWN.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(TO_WALL, ax));
const angAround = (r, d, ax) => Math.atan2(new THREE.Vector3().crossVectors(r, d).dot(ax), r.dot(d));
// richting v vloeiend naar w (zelfde lengte als w): voor de teen van een voet die verzet
function slerpVec(v, w, e) {
  const q = new THREE.Quaternion().setFromUnitVectors(v.clone().normalize(), w.clone().normalize());
  return v.clone().normalize().applyQuaternion(new THREE.Quaternion().slerp(q, e)).multiplyScalar(w.length());
}

// Tenen uit de wand: is de voet (lengte L vanaf de enkel op afstand az van de wand) langer dan de ruimte, dan staat
// hij steiler (hiel hoger), in dezelfde richting in het wandvlak; pf = vorige richting in het wandvlak (telt 30% mee:
// wijst de voet bijna recht naar de wand, dan is die richting onbepaald en klapt de voet anders om). Geeft
// { d, f } (nieuwe richting, richting in het wandvlak) of null als de voet niet hoeft.
function steepen(az, d, L, pf = new THREE.Vector2(0, -1)) {
  if (!(az + d.z * L < TOE_CLEAR && L > 1e-3)) return null;
  const dz = Math.max(-1, (TOE_CLEAR - az) / L), rest = Math.sqrt(Math.max(1 - dz * dz, 0));
  const f = new THREE.Vector2(d.x, d.y).addScaledVector(pf, 0.3).normalize();
  return { d: new THREE.Vector3(f.x * rest, f.y * rest, dz), f };
}
// Voet richten naar het tenenpunt, maar de tenen blijven uit de wand: is de voet langer dan de ruimte,
// dan staat hij steiler (hiel hoger, zoals een echte voet op een kleine greep).
function aimFoot(foot, toe, target) {
  const a = wp(foot), L = a.distanceTo(wp(toe));
  const d = target.clone().sub(a).normalize();
  const tipZ = a.z + d.z * L;
  if (tipZ < TOE_CLEAR && L > 1e-3) {
    const dz = (TOE_CLEAR - a.z) / L, rest = Math.sqrt(Math.max(1 - dz * dz, 0)), flat = Math.hypot(d.x, d.y) || 1;
    d.set((d.x / flat) * rest, (d.y / flat) * rest, dz);
  }
  aim(foot, toe, d);
}
const TOE_CLEAR = 0.045; // tenen (bot) minstens zo ver van de wand
// Een richting loodrecht op v
const perpOf = (v) => (Math.abs(v.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(v).normalize();
// Duw punt p (in het vlak van de wand) weg van c tot minstens afstand d
function keepAway(p, c, d) {
  const dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z;
  const flat2 = dx * dx + dy * dy, need2 = d * d - dz * dz;
  if (need2 <= 0 || flat2 >= need2) return;
  const flat = Math.sqrt(flat2), want = Math.sqrt(need2);
  if (flat < 1e-4) { p.x = c.x + want; return; }
  p.x = c.x + (dx / flat) * want;
  p.y = c.y + (dy / flat) * want;
}
// Geplande omweg (stap 5) van een hand/voet die verzet, om een punt dat meebeweegt (schouder, hoofd, heupgewricht) op
// minstens afstand d (zoals keepAway, maar één keer per zet berekend i.p.v. per beeld: keepAway duwt elk beeld weg van het
// punt, en gaat het pad er recht vóór langs, dan keert die richting in één beeld om en springt de hand naar de andere kant).
// path(u) = pad zonder omweg, center(u) = het punt, u = 0..1 (voortgang van het reiken). Geeft (u) → verschuiving in het
// wandvlak (een vloeiende bult, cos², in één vaste richting: weg van het punt waar het pad er het dichtst bij komt), of null.
function planDetour(path, center, d) {
  const N = 24, need = [];
  let best = -1, bu = 0, dir = null;
  for (let k = 0; k <= N; k++) {
    const u = k / N, p = path(u), c = center(u), dz = p.z - c.z, R2 = d * d - dz * dz;
    const qx = p.x - c.x, qy = p.y - c.y, q = Math.hypot(qx, qy);
    const nd = R2 > 0 ? Math.sqrt(R2) - q : -1;
    need.push(nd);
    if (nd > best) { best = nd; bu = u; dir = q > 1e-4 ? new THREE.Vector2(qx / q, qy / q) : null; }
  }
  if (best <= 0.005) return null;
  if (!dir) { const a = path(Math.max(0, bu - 0.05)), b = path(Math.min(1, bu + 0.05)); dir = new THREE.Vector2(-(b.y - a.y), b.x - a.x).normalize(); }
  // breedte: tot waar geen omweg meer nodig is (+ marge), amplitude zodat elk monster vrij komt (in richting dir)
  let w = 0.12;
  need.forEach((nd, k) => { if (nd > 0) w = Math.max(w, Math.abs(k / N - bu) + 0.1); });
  let A = 0;
  need.forEach((nd, k) => {
    if (nd <= 0) return;
    const x = Math.abs(k / N - bu), s = x < w ? Math.cos((Math.PI * x) / (2 * w)) ** 2 : 0;
    if (s > 0.2) A = Math.max(A, nd / s);
  });
  A = Math.min(A, 2 * best + 0.02);
  return (u) => {
    const x = Math.abs(u - bu);
    const s = x < w ? A * Math.cos((Math.PI * x) / (2 * w)) ** 2 * Math.min(1, u / 0.1, (1 - u) / 0.1) : 0;
    return new THREE.Vector2(dir.x * s, dir.y * s);
  };
}
// Afstand van punt p tot lijnstuk a-b
function segDist(p, a, b) {
  const ab = b.clone().sub(a);
  const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1);
  return p.distanceTo(a.clone().addScaledVector(ab, t));
}

const fbxLoader = new FBXLoader();
const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

export class RigClimber extends Climber {
  constructor(scene, file) {
    super(scene);
    this.root.visible = false; // het stokpoppetje van de basisklasse niet tonen
    this.scene = scene;
    this.ready = false;
    this.hipGoal = new THREE.Vector3();
    this.leanNow = LEAN_FEET;
    this.fallVel = 0;
    // Houdingsregels (aan/uit om voor/na te kunnen meten met tools/poseAudit.js). Elleboog, knie, voet en hand
    // volgen altijd het anatomische gewrichtsmodel (anatomy.js).
    // pelvis: bekken + rug per stand samen met armen en benen opgelost (stance.js); uit = bekken vierkant naar de wand
    // front: frontaal is de gewone stand, indraaien alleen bij duidelijke winst (stance.js, stap 3b); uit = zoals stap 3
    // kneeMem: de oplosser per stand rekent ook voor de voet die verzet met de knie zoals hij nu staat (geprobeerd in
    // stap 3b: helpt Megan/X Bot, maakt Ninja slechter → staat uit tot de overgangen geregeld zijn, stap 5)
    // planSeed: de bekkenstand waarmee de anatomische spelregels de stand goedkeurden als extra beginpunt voor stance.js
    // (stap 4). Staat UIT: gemeten (Sophie, seed 7) gaf het meer ingedraaide standen en techniekwissels die het been per
    // beeld niet volgt (rustbeelden met iets onmogelijks 0,6 → 9,7%); zonder blijft de kloof regels ↔ lichaam ≈ 0
    // (1 van 1380 standen), want het lichaam vindt die houdingen ook zelf.
    // keys: bewegen tussen standen via sleutelhoudingen A → A' → B (stap 5, planKeys); uit = exact stap 4 (knie/elleboog
    // per beeld gekozen met choose(), bekken met een smoothstep-doel)
    // turnRate: bekken/rug draaien hoogstens KEY_TURN_RATE °/s, ook in A' (stap 5b); uit = exact stap 5
    this.fix = { clav: true, dqs: true, torso: true, look: true, space: true, feet: true, pelvis: true, front: true, kneeMem: false, planSeed: false, keys: true, turnRate: true };
    this.keyPlan = null;   // geplande overgang (planKeys)
    this.keyTau = 0;       // tijd binnen die overgang (s)
    this.lastAxis = {};    // lijn gewricht → pols/enkel van het vorige beeld (bij this.swiv)
    this.gripOri = {};     // stand (wereld) van een hand op haar greep: { hold, fingers, thumb } (placeArm)
    this.handWorld = {};   // handstand (wereld) van het vorige beeld
    this.stance = null;  // houding van de huidige stand (solveStance): par, voetstanden, knie-/elleboogdoelen
    this.pel = null;     // bekken/rug zoals ze nu staan (vloeiend naar stance.par)
    this.footVar = {};   // voetstand per voet: { hold, shared, from, to (psi in graden), t (0..1 draaien) }
    this.footCost = {};  // laatste kosten per voetstand (om te testen)
    this.stanceRefs = null; // grepen (of bestemmingen) van de 4 ledematen bij de laatste voetkeuze
    this.swiv = {}; // vorige richting van elleboog/knie (voor vloeiende overgangen)
    this.krot = {}; // vorige draaiing van het scheenbeen (graden)
    this.toePrev = {}; // vorige teenrichting
    this.flatPrev = {}; // vorige richting van een steil gezette voet in het wandvlak
    this.footPrev = {}; // vorige teenrichting binnen het enkelbereik
    this.ant = {};  // vorige voorkant van bovenarm/dij (draaiing om de eigen as)
    this.handPrev = {}; // vorige handstand (vingers, duimkant)
    this.hipVel = new THREE.Vector3();   // snelheid van de heup (gedempte veer)
    this.shortOff = new THREE.Vector3(); // lichaam bijgeschoven omdat de armen tekortschieten
    this.outGoal = 0;
    this.outVel = 0;
    this.bodyOut = 0;     // lichaam weg van de wand geleund om ruimte te maken (knie, arm, romp vs grepen)
    this.obstacles = [];  // grepen van de wand (main.js zet ze), om er niet door te gaan
    this.loading = this.loadCharacter(file).catch((e) => { this.loadError = e.message; console.error(e); });
  }

  // (niet "load" noemen: Climber gebruikt this.load al voor de belasting in het krachtsysteem)
  async loadCharacter(file) {
    const character = file.endsWith('.glb')
      ? (await gltfLoader.loadAsync(ASSETS + 'models/' + encodeURIComponent(file))).scene
      : await fbxLoader.loadAsync(ASSETS + 'mixamo/' + encodeURIComponent(file));
    // voorvoegsels gelijktrekken ("mixamorig2Hips" → "mixamorigHips")
    character.traverse((o) => {
      o.name = o.name.replace(/^mixamorig\d*:?/, 'mixamorig');
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; }
    });
    character.scale.setScalar(0.01);
    character.quaternion.copy(YAW);
    this.scene.add(character);
    this.character = character;
    this.B = findBones(character);
    // kijkrichting van het hoofd in zijn eigen assen (het personage kijkt in rust naar de wand, −z)
    character.updateMatrixWorld(true);
    this.headFwd = this.B.head && new THREE.Vector3(0, 0, -1).applyQuaternion(this.B.head.getWorldQuaternion(new THREE.Quaternion()).invert());
    this.anat = new Anatomy(character, this.B); // gewrichtsassen meten in T-pose (zie anatomy.js)
    // lenigheid: keuze in het menu (main.js zet this.lenig), anders die van het personage (LENIG), anders 1 = norm
    this.anat.lenig = this.lenig ?? LENIG[file] ?? 1;
    this.footSize = footSize(this.B); // voetmaten (enkel → bal, breedte) voor de voetstanden, in T-pose
    this.torsoModel = measureTorso(this.B, this.anat); // romp (heup-/schoudergewrichten, rugketen) voor stance.js
    this.dqs = enableDQS(character); // huid zonder plooien aan schouder/heup (zie dqs.js)
    const body = this.measureBody();
    body.key = file; // bereikbaarheidskaart van dit personage (reach.js): de spelregels rekenen met zijn lichaam
    this.setBody(body);
    // De wandcontrole rekent met de maten uit bodies.js: waarschuw als het model daar niet meer bij past
    const known = BODIES[file];
    if (known && Math.abs(known.len.lh - this.body.len.lh) + Math.abs(known.off.rh.y - this.body.off.rh.y) > 0.01) {
      console.warn(`Lichaamsmaten van ${file} wijken af van bodies.js – pas de tabel aan`, this.body);
    }

    this.mixer = new THREE.AnimationMixer(character);
    const clipOf = async (f) => {
      const clip = (await fbxLoader.loadAsync(ASSETS + 'mixamo/' + encodeURIComponent(f))).animations[0];
      clip.tracks = clip.tracks.filter((t) => !/Hips\.position$/.test(t.name)); // geen root motion
      return clip;
    };
    const hang = await clipOf('Braced Hang.fbx');
    this.hang = this.mixer.clipAction(hang);
    this.hang.setLoop(THREE.LoopPingPong);
    this.hang.timeScale = 0.6;
    this.still = this.mixer.clipAction(hang.clone());
    this.still.paused = true;
    this.drop = this.mixer.clipAction(await clipOf('Braced Hang Drop.fbx'));
    this.drop.setLoop(THREE.LoopOnce);
    this.drop.clampWhenFinished = true;

    this.ready = true;
    if (this.pendingStart) this.reset(this.pendingStart);
  }

  // Lichaamsmaten uit het skelet (in T-pose): schouder-/heupgewricht t.o.v. heupbot, arm-/beenlengte
  measureBody() {
    const B = this.B;
    this.character.updateMatrixWorld(true);
    const hips = wp(B.hips);
    const off = {}, len = {};
    for (const n of LIMBS) {
      const [a, b, c] = B[n];
      const o = wp(a).sub(hips);
      off[n] = new THREE.Vector3(o.x, o.y, 0);
      len[n] = wp(a).distanceTo(wp(b)) + wp(b).distanceTo(wp(c));
    }
    // lengte van bovenarm/onderarm en dij/scheen (voor het plaatsen van elleboog en knie)
    this.seg = Object.fromEntries(LIMBS.map((n) => [n, [wp(B[n][0]).distanceTo(wp(B[n][1])), wp(B[n][1]).distanceTo(wp(B[n][2]))]]));
    for (const [l, r] of [['lh', 'rh'], ['lf', 'rf']]) {
      const half = (Math.abs(off[l].x) + Math.abs(off[r].x)) / 2;
      off[l].x = -half; off[r].x = half;
      off[l].y = off[r].y = (off[l].y + off[r].y) / 2;
      len[l] = len[r] = (len[l] + len[r]) / 2;
    }
    this.standHipY = hips.y - this.character.position.y; // heuphoogte als het personage staat
    return { off, len };
  }

  reset(start) {
    if (!this.ready) { this.pendingStart = start; return; }
    super.reset(start);
    this.swiv = {};
    this.krot = {};
    this.toePrev = {};
    this.flatPrev = {};
    this.footPrev = {};
    this.ant = {};
    this.handPrev = {};
    this.footVar = {};
    this.footCost = {};
    this.stanceRefs = null;
    this.stance = null;
    this.pel = null;
    this.stanceFrom = this.stanceMove = null;
    this.keyPlan = null;
    this.keyTau = 0;
    this.lastAxis = {};
    this.gripOri = {};
    this.handWorld = {};
    this.footHip = null;
    this.footConfirm = 0;
    this.wasMoving = false;
    this.look = null;
    this.hipVel.set(0, 0, 0);
    this.shortOff.set(0, 0, 0);
    this.bodyOut = this.outGoal = this.outVel = 0;
    this.hipGoal.copy(this.hipTarget);
    this.leanNow = LEAN_FEET;
    this.fallVel = 0;
    this.mixer.stopAllAction();
    this.hang.reset().play();
    this.still.reset().play();
    this.still.paused = true;
    this.hang.setEffectiveWeight(1 - IDLE_CALM);
    this.still.setEffectiveWeight(IDLE_CALM);
    this.mixer.update(0);
    this.pose(1);
    this.hip.copy(wp(this.B.hips));
    this.com.copy(this.hip).add(new THREE.Vector3(0, 0.12, 0));
    this.comVel.set(0, 0, 0);
  }

  // Hoe ver zit de pols/enkel van het personage van waar hij op de greep hoort? (testmaat: echtheid)
  limbError(n) {
    const l = this.limbs[n];
    if (!this.ready || !l.hold) return 0;
    const PAIR = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };
    const shared = this.limbs[PAIR[n]].hold === l.hold;
    const want = isHand(n) ? wristTarget(l.hold, SIDE[n], shared) : footTargets(l.hold, SIDE[n], shared, this.footPsi(n), this.footSize).ankle;
    return wp(this.B[n][2]).distanceTo(want);
  }

  // Waar zitten schouder/heupgewricht echt (voor kracht en de keuze van het ledemaat)
  rootPos(name) {
    return this.ready ? wp(this.B[name][0]) : super.rootPos(name);
  }

  startMove(name, hold) {
    const fromHold = this.limbs[name].hold;
    const res = super.startMove(name, hold);
    if (res.ok) {
      const m = this.limbs[name].move;
      m.fromIK = wp(this.B[name][2]);
      m.fromHold = fromHold;
      const to = isHand(name) ? wristTarget(hold) : footTargets(hold).ankle;
      m.dur = 0.5 + m.fromIK.distanceTo(to) * 0.7; // rustiger dan het stokpoppetje (zelfde tijd als in beta.js)
      // Eerst het gewicht verplaatsen (hand/voet houdt nog vast, het hoofd kijkt al), dan pas reiken.
      // Samen even lang als voorheen, zodat het krachtverbruik (en de wandcontrole) niet verandert.
      m.prep = PREP * m.dur;
      m.prep0 = m.prep;
      m.keyFresh = true; // (planKeys: deze zet bepaalt de klok van de overgang)
      m.motion = m.dur - m.prep;
      // pad om andere grepen heen (van de wand weg waar het rechte pad te dicht langs een greep komt)
      const pts = isHand(name) ? [[new THREE.Vector3(), 0.05]]
        : [[new THREE.Vector3(), 0.05], [footTargets(hold).toe.sub(footTargets(hold).ankle), 0.03]];
      m.lift = pathLift(m.fromIK, to, this.obstacles, [fromHold, hold], pts, isHand(name) ? HAND_ARC : FOOT_ARC);
    }
    return res;
  }

  // Tijdens het "gewicht verplaatsen" staat de zet nog stil (m.t blijft 0); daarna duurt het reiken m.motion
  updatePlan(dt, input) {
    const held = [];
    for (const n of LIMBS) {
      const m = this.limbs[n].move;
      if (m && m.prep > 0) { m.prep -= dt; held.push([m, m.dur]); m.dur = Infinity; }
    }
    super.updatePlan(dt, input);
    for (const [m, d] of held) m.dur = m.prep > 0 ? d : m.motion;
  }

  startFall(reason) {
    const was = this.state;
    super.startFall(reason);
    if (was !== 'climbing' || !this.ready) return;
    this.fallVel = 0;
    this.hang.fadeOut(0.2);
    this.still.fadeOut(0.2);
    this.drop.reset().fadeIn(0.2).play();
  }

  update(dt, input) {
    if (!(dt > 0) || !this.ready) return;
    this.dqs.on = this.fix.dqs;
    if (this.state === 'climbing') this.updatePlan(dt, input);
    this.mixer.update(dt);
    if (this.state === 'falling' || this.state === 'fallen') this.fallPose(dt);
    else this.pose(dt);
    this.updateDerivedRig(dt);
    if (this.state === 'climbing') this.updateStamina(dt);
    this.updateMarker();
  }

  // ---------- Houding aan de wand ----------
  pose(dt) {
    const B = this.B, ch = this.character;
    // Gewicht verplaatst zich geleidelijk, als een gedempte veer: rustig optrekken en afremmen, geen schok
    // wanneer het doel plots verspringt (begin of einde van een zet).
    smoothDamp(this.hipGoal, this.hipVel, this.hipTarget, HIP_SMOOTH, dt);
    const PAIR = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };
    const holdOf = (n) => this.limbs[n].hold || (this.limbs[n].move && this.limbs[n].move.hold);
    const sharedOf = (n) => { const h = holdOf(n); return !!h && holdOf(PAIR[n]) === h; }; // zelfde greep (matchen)
    // Houding per stand (stance.js): bekken, rug en voetstand samen, vóór het lichaam geplaatst wordt
    const pelvis = this.fix.pelvis && !!this.torsoModel;
    const keys = pelvis && this.fix.keys; // stap 5: geplande overgang (bekken, knie/elleboog, voetstand)
    if (pelvis) this.updateFeet(dt, holdOf, sharedOf);

    // Actief bovenlijf: bekken, rug en nek grotendeels in de neutrale (rechte) stand i.p.v. de slappe
    // hang-animatie (holle rug, hoofd achterover = "doorhangen alsof er geen spieren in zitten").
    if (this.fix.torso) for (const [bone, rest] of B.torso) bone.quaternion.slerp(rest, TORSO_NEUTRAL);

    // Lichaam plaatsen: heupen bij de wand, bovenlijf licht gekanteld (of recht hangen zonder voeten)
    const feetOn = (this.limbs.lf.hold ? 1 : 0) + (this.limbs.rf.hold ? 1 : 0);
    this.leanNow += ((feetOn ? LEAN_FEET : LEAN_HANG) - this.leanNow) * (1 - Math.exp(-4 * dt));
    ch.quaternion.copy(YAW);
    ch.updateMatrixWorld(true);
    let pz = HIP_Z, px = 0, py = 0;
    if (pelvis) {
      // Bekken precies zoals de oplosser het wil (draaien, kantelen, voor-achter), dan de borst t.o.v. het bekken,
      // gelijk verdeeld over de rugwervelbotten (de draaiing van de borst is dan exact die van de oplossing)
      // (sleutelhoudingen: p[0], p[1] = waar het heupbot staat; anders t.o.v. het heupdoel hipGoal)
      const p = keys ? this.keyPelvis(dt) : this.pelvisNow(dt), body = bodyAt(this.torsoModel, new THREE.Vector3(), p);
      ch.quaternion.premultiply(frameTurn(this.anat.axes(B.hips), body.P));
      ch.updateMatrixWorld(true);
      const chain = this.torsoModel.chain;
      const part = new THREE.Quaternion().slerp(frameTurn(this.anat.axes(this.anat.chest), body.T), 1 / chain.length);
      for (const bone of chain) rotateWorld(bone, part);
      [px, py, pz] = p;
    } else {
      const s = wp(B.lh[0]).add(wp(B.rh[0])).multiplyScalar(0.5).sub(wp(B.hips));
      ch.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, this.leanNow - Math.atan2(s.z, s.y)));
    }
    ch.updateMatrixWorld(true);
    const hp = wp(B.hips);
    ch.position.x += (keys ? 0 : this.hipGoal.x) + px - hp.x;
    ch.position.y += (keys ? 0 : this.hipGoal.y) + py - hp.y;
    ch.position.z += pz + this.bodyOut - hp.z;
    ch.updateMatrixWorld(true);
    let push = 0;
    for (const [bone, minZ] of B.body) push = Math.max(push, minZ - wp(bone).z);
    if (push > 0) { ch.position.z += push; ch.updateMatrixWorld(true); }

    // Doelen per ledemaat: op de greep, of onderweg in een boog van de wand af
    const goal = {};
    let reach = null;
    if (!pelvis) this.updateFeet(dt, holdOf, sharedOf); // voetstand per stand: tenen / binnenkant / buitenkant
    const feetAt = (n, hold, shared) => footTargets(hold, SIDE[n], shared, this.footPsi(n), this.footSize);
    for (const n of LIMBS) {
      const l = this.limbs[n];
      const shared = sharedOf(n); // beide handen (of voeten) op dezelfde greep
      if (l.hold) goal[n] = isHand(n) ? { wrist: wristTarget(l.hold, SIDE[n], shared) } : feetAt(n, l.hold, shared);
      else if (l.move) {
        const m = l.move;
        // (sleutelhoudingen: minimum jerk i.p.v. kwadratisch versnellen/remmen, zelfde duur)
        const e = keys ? mj(m.t) : m.t < 0.5 ? 2 * m.t * m.t : 1 - Math.pow(-2 * m.t + 2, 2) / 2;
        const end = isHand(n) ? wristTarget(m.hold, SIDE[n], shared) : feetAt(n, m.hold, shared).ankle;
        const p = m.fromIK.clone().lerp(end, e);
        p.z += m.lift ? m.lift(e) : 0; // om andere grepen heen
        if (isHand(n)) {
          // De hand glijdt dicht langs de wand (kleine boog), en blijft uit de buurt van schouder en hoofd:
          // anders vouwt de arm helemaal dicht en gaat de hand door het gezicht.
          p.z += Math.sin(Math.PI * m.t) * HAND_ARC;
          p.y += Math.sin(Math.PI * m.t) * 0.03;
          if (keys && m.detour !== undefined) { const o = m.detour && m.detour(m.t); if (o) { p.x += o.x; p.y += o.y; } }
          else { keepAway(p, wp(B[n][0]), 0.55 * this.len(n)); keepAway(p, wp(B.body[2][0]), 0.2); }
          goal[n] = { wrist: p };
        } else {
          // De voet blijft dicht bij de wand en ver genoeg van de heup: de knie plooit niet verder dan
          // het menselijk bereik (zie anatomy.js ROM.knee.flex) – geen hiel tegen het zitvlak.
          p.z += Math.sin(Math.PI * m.t) * FOOT_ARC;
          const [l1, l2] = this.seg[n], kf = THREE.MathUtils.degToRad(180 - ROM.knee.flex + 10);
          const dmin = Math.sqrt(l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(kf));
          if (keys && m.detour !== undefined) { const o = m.detour && m.detour(m.t); if (o) { p.x += o.x; p.y += o.y; } }
          else keepAway(p, wp(B[n][0]), dmin);
        }
        if (isHand(n)) { /* doel staat al */ }
        else {
          const ft = feetAt(n, m.hold, shared);
          let tv = ft.toe.sub(ft.ankle);
          // sleutelhoudingen: de voet draait onderweg vloeiend van zijn oude naar zijn nieuwe stand (niet al bij het vertrek)
          if (keys && m.toeFrom) tv = slerpVec(m.toeFrom, tv, e);
          goal[n] = { ankle: p, toe: p.clone().add(tv) };
        }
        reach = { limb: n, t: m.t };
      }
    }

    // Sleutelbeenderen: vanuit rust, en mee omhoog als de arm boven de schouder moet (anders "rare schouders")
    if (this.fix.clav) {
      for (const n of ['lh', 'rh']) {
        const clav = B.clav[n];
        if (!clav) continue;
        let raise = 0;
        if (goal[n]) {
          const dir = goal[n].wrist.clone().sub(wp(B[n][0])).normalize();
          const lift = Math.acos(THREE.MathUtils.clamp(-dir.y, -1, 1)); // 0 = arm omlaag, π = recht omhoog
          raise = Math.min(DEG(40), 0.35 * Math.max(0, lift - DEG(30)));
        }
        raiseClavicle(clav, B.bind.get(clav), raise);
      }
    }

    // Armen; schieten ze tekort, dan schuift het lichaam mee
    for (const n of ['lh', 'rh']) if (goal[n]) twoBoneIK(...B[n], goal[n].wrist);
    const short = new THREE.Vector3();
    let cnt = 0;
    for (const n of ['lh', 'rh']) if (this.limbs[n].hold) { short.add(goal[n].wrist.clone().sub(wp(B[n][2]))); cnt++; }
    if (cnt) short.divideScalar(cnt).setZ(0).clampLength(0, 0.2); // alleen in het vlak van de wand
    // Geleidelijk bijsturen: laat een hand los, dan telt nog maar één arm en zou het lichaam anders verspringen
    this.shortOff.lerp(short, 1 - Math.exp(-SHORT_RATE * dt));
    if (this.shortOff.lengthSq() > 1e-6) {
      ch.position.add(this.shortOff);
      ch.updateMatrixWorld(true);
      for (const n of ['lh', 'rh']) if (goal[n]) twoBoneIK(...B[n], goal[n].wrist);
    }
    // Romp als lijn heup→nek (dikte ±0,12 m): armen mogen daar niet door, en ook niet door grepen
    const torsoA = wp(B.hips), torsoB = wp(B.neck || B.body[2][0]);
    const holds = this.obstacles;
    const own = (n) => { const l = this.limbs[n]; return [l.hold, l.move && l.move.hold, l.move && l.move.fromHold].filter(Boolean); };
    const armClear = (n, p) => {
      const sh = wp(B[n][0]), wr = goal[n].wrist;
      return p.z >= 0.07 && segDist(p, torsoA, torsoB) >= 0.15 &&
        segDist(sh.clone().lerp(p, 0.5), torsoA, torsoB) >= 0.15 && segDist(p.clone().lerp(wr, 0.5), torsoA, torsoB) >= 0.14 &&
        penetration(sh, p, 0.05, holds).depth < 0.015 && penetration(p, wr, 0.04, holds, own(n)).depth < 0.015;
    };
    // Reikt een gestrekte arm net niet tot de greep, dan schuift het schouderblad mee (protractie/elevatie): het
    // sleutelbeen draait de schouder hoogstens 5 cm (en 20°) naar de greep, zoals bij een echte klimmer.
    if (this.fix.clav) {
      for (const n of ['lh', 'rh']) {
        const clav = B.clav[n];
        if (!clav || !goal[n]) continue;
        const [l1, l2] = this.seg[n], q0 = clav.quaternion.clone();
        // een paar keer, want het sleutelbeen draait de schouder op een bol: niet alles komt richting greep
        for (let it = 0; it < 3; it++) {
          const S = wp(B[n][0]);
          const short = S.distanceTo(goal[n].wrist) - (l1 + l2) * 0.999;
          if (short <= 1e-4) break;
          const C = wp(clav), v = S.clone().sub(C);
          const want = S.clone().addScaledVector(goal[n].wrist.clone().sub(S).normalize(), Math.min(short, 0.05)).sub(C);
          rotateWorld(clav, new THREE.Quaternion().setFromUnitVectors(v.normalize(), want.normalize()));
        }
        // hoogstens 20° t.o.v. de stand ervoor
        const ang = clav.quaternion.angleTo(q0);
        if (ang > DEG(20)) { clav.quaternion.copy(q0.slerp(clav.quaternion, DEG(20) / ang)); clav.updateMatrixWorld(true); }
      }
    }
    this.handWant = {};
    for (const n of ['lh', 'rh']) {
      if (!goal[n]) continue;
      // Elleboog volgens het gewrichtsmodel (anatomy.js): de stand met de minst ongemakkelijke schouderdraaiing,
      // onderarm en pols (hand op de greep), liefst laag, zonder wand, romp of greep te raken.
      const S = wp(B[n][0]), [l1, l2] = this.seg[n];
      // Sleutelhoudingen: de elleboog volgt de geplande stand (planKeys), geen keuze per beeld
      const kd = keys && this.keyDir(n, S, goal[n].wrist);
      const sol = this.anat.solveArm(n, S, goal[n].wrist, GRIP_FINGERS, gripThumb(SIDE[n]), kd
        ? { l1, l2, clear: (p) => armClear(n, p), dirs: [kd] }
        : { l1, l2, clear: (p) => armClear(n, p), prev: this.swiv[n], prevAnt: this.ant[n], ...this.wantOf(n) });
      if (sol) this.placeArm(n, S, goal[n].wrist, sol, dt, !!kd);
    }

    this.legNeed = 0; // hoeveel verder van de wand de heup moet om de benen menselijk te kunnen plaatsen
    // Benen: voet op de greep. De klimmer kijkt naar de wand, dus een knie buigt anatomisch naar de wand toe;
    // dicht bij de wand draait hij naar buiten (heup open) – juist zoveel als nodig om vrij te blijven.
    for (const n of ['lf', 'rf']) {
      const [up, low, foot, toe] = B[n];
      if (goal[n]) {
        // Knie en voet volgens het gewrichtsmodel: heup, knie (scheenbeendraaiing) en enkel binnen het menselijk
        // bereik, knie vrij van de wand, dij en scheen niet door een greep (de eigen voetgreep mag).
        const hipJ = wp(up), ankle = goal[n].ankle, [l1, l2] = this.seg[n];
        const legClear = (p) => p.z >= 0.1 && penetration(hipJ, p, 0.075, holds).depth < 0.015 &&
          penetration(p, ankle, 0.055, holds, own(n)).depth < 0.015;
        const toeLen = goal[n].toe.distanceTo(ankle);
        const toeDir = goal[n].toe.clone().sub(ankle).normalize();
        const opts = { l1, l2, clear: legClear, prev: this.swiv[n], prevAnt: this.ant[n], ...this.wantOf(n),
          ...(pelvis ? { pathHard: PATH_HARD } : {}) };
        // Sleutelhoudingen: de knie volgt de geplande stand (planKeys), geen keuze per beeld
        const kd = keys && this.keyDir(n, hipJ, ankle);
        const sol = this.anat.solveLeg(n, hipJ, ankle, toeDir, kd ? { l1, l2, clear: legClear, dirs: [kd] } : opts);
        let toeGoal = goal[n].toe;
        if (sol) {
          this.placeLeg(n, hipJ, ankle, sol, dt, !!kd);
          toeGoal = ankle.clone().addScaledVector(sol.toe, toeLen);
          this.placeFoot(n, (sol.via || sol).toe, dt, !!kd);
          // Laat deze heupstand geen menselijke beenhouding toe (bv. hoge voet, heup te dicht bij de wand)?
          // Zoek hoeveel verder van de wand de heup moet; makeSpace laat het lichaam daar vloeiend naartoe gaan.
          // (Met de houdingsoplosser per stand niet: die koos de afstand tot de wand al samen met de benen.)
          if (!pelvis && this.limbs[n].hold && (sol.hard > 3 || !sol.ok)) this.legNeed = Math.max(this.legNeed, this.legRoom(n, hipJ, ankle, toeDir, opts));
        } else {
          twoBoneIK(up, low, foot, ankle);
          aimFoot(foot, toe, toeGoal);
        }
      } else {
        keepOut(up, low, 0.12);
        keepOut(low, foot, 0.09);
        keepOut(foot, toe, 0.05);
      }
    }

    // Ruimte maken: zit er nog een lichaamsdeel in de wand, een greep of (arm) in de romp, dan leunt het
    // lichaam geleidelijk wat verder van de wand (zoals een klimmer die ruimte maakt); anders langzaam terug.
    if (this.fix.space) this.makeSpace(goal, holds, own, dt);

    // Hoofd: kijkt naar de greep waar een hand of voet naartoe gaat, anders naar de handen
    if (this.fix.look) this.lookAt(goal, reach, dt);

    // Handen: vastgrijpen, of open tijdens het reiken
    for (const n of ['lh', 'rh']) {
      const open = reach && reach.limb === n ? Math.sin(Math.PI * Math.min(1, reach.t * 1.2)) : 0;
      const m = this.limbs[n].move, still = m && m.t === 0 ? m.fromHold : null; // nog vast tijdens gewicht verplaatsen
      grip(B[n + 'Grip'], SIDE[n], this.limbs[n].hold || still, open, this.handWant[n]);
    }
  }

  // ---------- Voetstand: tenen / binnenkant / buitenkant (zie footTargets in rig.js) ----------
  // Bij elke nieuwe stand (begin van een zet: dan liggen de grepen van alle ledematen na de zet vast) kiest elk been
  // de voetstand met de laagste anatomische kost (solveLeg: heup, knie, enkel binnen het bereik + botsing), gerekend
  // voor waar het heupgewricht na de zet staat. Een voet die blijft staan draait vloeiend (rond de bal van de voet)
  // naar zijn nieuwe stand terwijl de zet loopt; een voet die verzet, landt meteen in zijn stand. Wisselen alleen bij
  // duidelijke winst (zoals choose in anatomy.js), anders flippert de voet.
  updateFeet(dt, holdOf, sharedOf) {
    const refs = LIMBS.map(holdOf);
    const changed = !this.stanceRefs || refs.some((h, i) => h !== this.stanceRefs[i]);
    const moved = this.footHip && this.hipTarget.distanceTo(this.footHip) > FOOT_REDECIDE;
    // Bevestigen in het begin van de rustfase (FOOT_CONFIRM na het neerzetten), met de heup waar hij echt staat: de
    // keuze bij het begin van de zet rekende met een voorspelde heup (wegleunen/bijschuiven kan anders uitkomen).
    const moving = LIMBS.some((n) => this.limbs[n].move);
    if (this.wasMoving && !moving) this.footConfirm = FOOT_CONFIRM;
    this.wasMoving = moving;
    let confirm = false;
    if (this.footConfirm > 0 && (this.footConfirm -= dt) <= 0) confirm = true;
    // Met de houdingsoplosser per stand (fix.pelvis) kiest stance.js de voetstand samen met bekken en rug; het lichaam
    // staat dan waar de oplosser het zet, dus bevestigen met de echte heup is niet nodig.
    const pelvis = this.fix.pelvis && !!this.torsoModel;
    if (pelvis ? changed || moved : changed || moved || confirm) {
      this.stanceRefs = refs;
      this.footHip = this.hipTarget.clone();
      if (pelvis) this.solveStanceNow(holdOf, sharedOf);
      for (const n of ['lf', 'rf']) {
        const h = holdOf(n);
        if (!h) { delete this.footVar[n]; continue; }
        const shared = sharedOf(n), fv = this.footVar[n];
        const same = fv && fv.hold === h && fv.shared === shared;
        const pick = pelvis ? this.stance.feet[n] ?? 0 : this.chooseFoot(n, h, shared, same ? fv.to : null);
        if (same) {
          if (pick !== fv.to) Object.assign(fv, { from: this.footPsi(n), to: pick, t: 0 });
          continue;
        }
        // nieuwe greep (of matchen): de voet staat meteen in zijn stand; is hij onderweg, dan het pad om andere
        // grepen heen opnieuw met de echte voetvorm (enkel + tenen van deze stand)
        this.footVar[n] = { hold: h, shared, from: pick, to: pick, t: 1 };
        const m = this.limbs[n].move;
        if (m && m.hold === h && pick) {
          const ft = footTargets(h, SIDE[n], shared, pick, this.footSize);
          m.lift = pathLift(m.fromIK, ft.ankle, this.obstacles, [m.fromHold, h],
            [[new THREE.Vector3(), 0.05], [ft.toe.clone().sub(ft.ankle), 0.03]], FOOT_ARC);
        }
      }
    }
    for (const fv of Object.values(this.footVar)) if (fv.t < 1) fv.t = Math.min(1, fv.t + dt / FOOT_TURN);
  }

  // Huidige voetstand (graden, vloeiend tijdens het draaien)
  footPsi(n) {
    const fv = this.footVar[n];
    if (!fv) return 0;
    // sleutelhoudingen: een staande voet draait mee met de geplande overgang (A → A' → B)
    if (this.fix.keys && this.fix.pelvis && this.torsoModel) {
      const k = this.keyPlan && this.keyPlan.psi[n];
      return k && this.keyPlan.psiHold[n] === fv.hold ? trackAt(k, this.keyTau) : fv.to;
    }
    const e = fv.t * fv.t * (3 - 2 * fv.t);
    return fv.from + (fv.to - fv.from) * e;
  }

  // Goedkoopste voetstand voor voet n op greep `hold`, voor het heupgewricht waar het na de zet staat. cur = huidige
  // stand (hysterese); is die er, dan staat de voet al op deze greep en rekenen we met de knie zoals hij nu staat
  // (zelfde geheugen als de beenoplosser in pose: een knie draait niet zomaar door de wand naar de andere kant), zodat
  // we alleen kiezen wat het been ook echt haalt. Bij matchen (twee voeten op één greep) altijd op de tenen: anders
  // kruisen de enkels.
  // ---------- Houding per stand: bekken + rug (stance.js) ----------
  // Bij een nieuwe stand: bekken, rug, voetstanden en knie-/elleboogrichting samen oplossen. Zonder voet op de wand
  // hangt het lichaam recht onder de handen (zoals vroeger).
  solveStanceNow(holdOf, sharedOf) {
    const holds = {}, shared = {}, cur = {}, hist = {};
    for (const n of LIMBS) { holds[n] = holdOf(n); shared[n] = sharedOf(n); }
    for (const n of ['lf', 'rf']) {
      const fv = this.footVar[n];
      cur[n] = fv && fv.hold === holds[n] && fv.shared === shared[n] ? fv.to : null;
      // een voet die blijft staan: rekenen met de knie zoals hij nu staat (hij draait niet zomaar naar de andere kant)
      // kneeMem (proef stap 3b, staat uit): ook een voet die verzet – het been per beeld neemt het kniegeheugen van de
      // oude greep mee en kan de knie (nog) niet vrij naar de andere kant zwaaien (overgangen: stap 5). Megan zet 100:
      // 611 → 14 onmogelijke rustbeelden, maar Ninja zet 101 juist slechter (voet klapt om).
      hist[n] = cur[n] != null || (this.fix.kneeMem && this.ant[n]) ? { prev: this.swiv[n], prevAnt: this.ant[n] } : null;
      // sleutelhoudingen (stap 5): het kniegeheugen alleen als zachte voorkeur, niet meer als harde regel "alleen langs een
      // vrij pad vanaf de huidige knie" – die overgang wordt nu gepland (planKeys). Gemeten (Erika, seed 7): hard geheugen →
      // bekken in 65% van de standen ingedraaid (stap 4: 41%), geen geheugen → meer botsingen tijdens zetten (door wand 3,1%),
      // zacht: 54% ingedraaid, door wand 2,1%.
      if (this.fix.keys && hist[n]) hist[n].soft = true;
    }
    // Tijdens een zet gaat het bekken mee met de hand/voet die verzet (zie pelvisNow): vertrekken vanuit waar het nu
    // staat, aankomen in de nieuwe stand wanneer de hand/voet landt
    this.stanceFrom = this.pel ? this.pel.x.slice() : null;
    this.stanceMove = LIMBS.map((n) => this.limbs[n].move).find(Boolean) || null;
    if (!holds.lf && !holds.rf) {
      this.stance = { par: NEUTRAL(HIP_Z), feet: {}, want: {}, tech: 'hangen' };
      if (this.fix.keys) this.planKeys(holds, shared);
      return;
    }
    const prev = this.stance && this.stance.tech !== 'hangen' ? this.stance.par : null;
    const S = { holds, shared, cur, hist, pathHard: PATH_HARD, prev, hip: this.hipTarget.clone() };
    // anatomische spelregels (stap 4): de bekkenstand waarmee de regels deze stand goedkeurden als vertrekpunt (fix.planSeed)
    if (this.rb() && this.fix.planSeed) { S.zHint = this.hipTarget.z; S.planPar = [0, 0, this.hipTarget.z, this.hipYaw, 0, 0, 0, 0, 0]; }
    this.stance = solveStance(this, S);
    if (this.stanceLog) this.stanceLog.push(this.stance);
    if (this.stanceProbe) this.stanceProbe(S, this.stance); // metingen (tools/poseAudit.js): zelfde invoer opnieuw oplossen
    if (this.fix.keys) this.planKeys(holds, shared);
  }

  // Bekken en rug zoals ze nu staan: elk getal als kritisch gedempte veer naar de houding van de stand. Tijdens een
  // zet schuift het doel mee met de voortgang van de zet (0 tijdens het gewicht verplaatsen, dan vloeiend tot 1 bij
  // het landen): de oude stand past bij de hand/voet die nog op de oude greep staat, de nieuwe bij de nieuwe greep.
  // (De overgang zelf wordt nog niet gecontroleerd: stap 5.)
  pelvisNow(dt) {
    let goal = this.stance ? this.stance.par : NEUTRAL(HIP_Z);
    const m = this.stanceMove, from = this.stanceFrom;
    if (m && m.t < 1 && from && LIMBS.some((n) => this.limbs[n].move === m)) {
      const s = m.t * m.t * (3 - 2 * m.t);
      goal = goal.map((g, i) => from[i] + (g - from[i]) * s);
    }
    if (!this.pel) this.pel = { x: goal.slice(), v: goal.map(() => 0) };
    const { x, v } = this.pel, w = 2 / PEL_SMOOTH, k = w * dt, e = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
    for (let i = 0; i < x.length; i++) {
      const change = x[i] - goal[i], temp = (v[i] + w * change) * dt;
      v[i] = (v[i] - w * temp) * e;
      x[i] = goal[i] + (change + temp) * e;
    }
    return x;
  }

  // ---------- Bewegen tussen standen: sleutelhoudingen (stap 5 van de analyse, fix.keys) ----------
  // Bij het begin van een zet drie houdingen: A = zoals het lichaam nu staat, A' = gewicht verplaatst (einde van PREP: het
  // vrije ledemaat staat nog op zijn oude greep maar draagt niet meer; zijn schouder-/heupgewricht moet de nieuwe greep
  // kunnen bereiken), B = de stand na de zet (this.stance, al opgelost). Bekken + rug (heupbot x, y en de 7 andere getallen
  // van PAR), de knie-/elleboogstand van elk ledemaat (hoek rond de lijn gewricht → pols/enkel, de "swivel" van Tolani,
  // Goswami & Badler 2000) en de voetstand van een staande voet gaan als minimum-jerk-krommen (Flash & Hogan 1985) door
  // A → A' → B. Per knie/elleboog wordt de draairichting gekozen langs de tussenstanden (minste ongemak volgens het
  // gewrichtsmodel, niet door wand, greep of romp) – één keer per zet, niet per beeld. Ook de staande ledematen.
  // Zonder zet (heupdoel > 10 cm verschoven, pijltjes) of opnieuw plannen midden in een zet: zelfde, zonder A'.
  planKeys(holds, shared) {
    const st = this.stance;
    if (!this.pel || !this.torsoModel) { this.keyPlan = null; return; }
    const t0 = performance.now(), M = this.torsoModel, hip0 = this.hipTarget.clone();
    const abs = (par) => [hip0.x + par[0], hip0.y + par[1], ...par.slice(2)];
    const rel = (X) => [X[0] - hip0.x, X[1] - hip0.y, ...X.slice(2)];
    const XB = abs(st.par), XA = this.pel.x.slice(), VA = this.pel.v.slice();
    // klok: een verse zet bepaalt de tijd (gewicht verplaatsen = PREP, dan reiken); anders een eigen klok
    const mv = this.stanceMove, free = mv ? LIMBS.find((n) => this.limbs[n].move === mv) || null : null;
    const fresh = !!free && !!mv.keyFresh;
    if (mv) mv.keyFresh = false;
    const T1m = fresh ? mv.prep0 : 0;
    const T2m = fresh ? mv.motion : free ? Math.max(0.25, mv.prep > 0 ? mv.prep + mv.motion : (1 - mv.t) * mv.motion) : KEY_REST;
    const curPsi = { lf: this.footPsi('lf'), rf: this.footPsi('rf') };
    // A': het vrije ledemaat nog op zijn oude greep, de andere op hun greep; het gewicht gaat naar de nieuwe stand (heupdoel
    // van de regels voor B, maar het bekken mag tot KEY_WIDE terugblijven), met een kost als het gewricht van het vrije
    // ledemaat de nieuwe greep niet kan bereiken (stance.js W.reach). Een staande voet kiest uit zijn stand nu of in B.
    let A1 = null, XA1 = null;
    if (fresh && st.tech !== 'hangen') {
      const h1 = { ...holds, [free]: mv.fromHold || null }, sh1 = {}, cur1 = {}, hist1 = {}, fv1 = {};
      for (const n of LIMBS) sh1[n] = !!h1[n] && h1[n] === h1[PAIR[n]];
      for (const n of ['lf', 'rf']) {
        const fv = this.footVar[n];
        cur1[n] = hist1[n] = null;
        if (!h1[n] || !fv || fv.hold !== h1[n] || fv.shared !== sh1[n]) continue;
        cur1[n] = fv.to;
        hist1[n] = { prev: this.swiv[n], prevAnt: this.ant[n] };
        fv1[n] = n === free || st.feet[n] == null ? [fv.to] : [...new Set([fv.to, st.feet[n]])];
      }
      if (h1.lf || h1.rf) {
        const target = isHand(free) ? wristTarget(mv.hold, SIDE[free], shared[free])
          : footTargets(mv.hold, SIDE[free], shared[free], st.feet[free] ?? 0, this.footSize).ankle;
        // (stap 5b, fix.turnRate: A' mag maar zoveel draaien als in de tijd van het gewicht verplaatsen kan aan KEY_TURN_RATE,
        // met minimum jerk: piek = 1,875 × gemiddelde)
        const dy = this.fix.turnRate !== false ? (KEY_TURN_RATE * T1m) / 1.875 : null, y0 = XA[3] / DEG(1);
        A1 = solveStance(this, { holds: h1, shared: sh1, cur: cur1, hist: hist1, pathHard: PATH_HARD, prev: rel(XA), hip: hip0,
          wide: KEY_WIDE, reach: { n: free, target }, feetVars: fv1, extra: [st.par], near: rel(XA),
          histArm: Object.fromEntries(['lh', 'rh'].map((n) => [n, { prev: this.swiv[n], prevAnt: this.ant[n] }])) },
        dy != null ? { yawLim: [y0 - dy, y0 + dy] } : undefined);
        XA1 = abs(A1.par);
        // (overgangscontrole, alleen gemeten: hoeveel reikt het vrije ledemaat vanuit A' te kort tot zijn nieuwe greep, m)
        const b1 = bodyAt(M, new THREE.Vector3(XA1[0], XA1[1], XA1[2]), XA1), [l1, l2] = this.seg[free];
        A1.reachShort = (isHand(free) ? b1.sh[free] : b1.hip[free]).distanceTo(target) - (l1 + l2);
      }
    }
    const T1 = XA1 ? T1m : 0, T2 = XA1 ? T2m : T1m + T2m, T = T1m + T2m;
    // Draaien (bekken + rug: PAR[3..8]) met een menselijke snelheid (stap 5b, fix.turnRate): A' draait al mee (dat helpt de
    // staande benen bij een techniekwissel), maar hoogstens wat in de tijd van het gewicht verplaatsen kan (yawLim hierboven);
    // de rest van de draai A' → B duurt zo lang als nodig opdat de piek (1,875 × gemiddelde) ≤ KEY_TURN_RATE blijft,
    // desnoods tot in de rust na het neerzetten. Zonder A' (in rust, of opnieuw plannen midden in een zet): rechtstreeks.
    const turn = this.fix.turnRate !== false;
    const rot = Math.max(...[3, 4, 5, 6, 7, 8].map((i) => Math.abs(XB[i] - (XA1 ? XA1[i] : XA[i]))));
    const Tend = !turn ? T : XA1 ? T1 + Math.max(T2, (1.875 * rot) / DEG(KEY_TURN_RATE)) : Math.max(T, (1.875 * rot) / DEG(KEY_TURN_RATE));
    const P = XA.map((x0, i) => (turn && i >= 3 && Tend > T
      ? (XA1 ? trackN([0, T1, Tend], [x0, XA1[i], XB[i]], VA[i]) : trackN([0, Tend], [x0, XB[i]], VA[i]))
      : track(x0, XA1 ? XA1[i] : x0, XB[i], VA[i], T1, T2)));
    const kp = { m: fresh ? mv : null, free, T1m, T2m, T, Tend, clock: 0, after: 0, done: false, hip0, P, sw: {}, psi: {}, psiHold: {}, A1, B: st, ms: 0 };
    // voetstand van een staande voet: nu → A' → B
    for (const n of ['lf', 'rf']) {
      const fv = this.footVar[n];
      if (n === free || !holds[n] || st.feet[n] == null || !fv || fv.hold !== holds[n]) continue;
      kp.psi[n] = track(curPsi[n], A1 ? A1.feet[n] ?? curPsi[n] : curPsi[n], st.feet[n], 0, T1, T2);
      kp.psiHold[n] = holds[n];
    }
    // een voet die verzet: teen draait onderweg van zijn oude stand naar de nieuwe (pose)
    if (fresh && !isHand(free) && mv.fromHold) {
      const o = footTargets(mv.fromHold, SIDE[free], !!this.footVar[free]?.shared, curPsi[free], this.footSize);
      mv.toeFrom = o.toe.sub(o.ankle);
    }

    // ---- knie-/elleboogpad: per ledemaat de hoek rond zijn lijn gewricht → pols/enkel, van A (zoals hij nu staat) naar B,
    // gezocht langs de geplande lichaamsbeweging (zie verder: kortste pad over tijdstippen × standen)
    const near = this.obstacles.filter((h) => Math.abs(h.pos.x - hip0.x) < 1.4 && Math.abs(h.pos.y - hip0.y) < 1.7);
    const bodies = new Map();
    const bodyT = (tau) => {
      const key = tau.toFixed(4);
      let b = bodies.get(key);
      if (!b) { const x = P.map((k) => trackAt(k, tau)); b = bodyAt(M, new THREE.Vector3(x[0], x[1], x[2]), x); bodies.set(key, b); }
      return b;
    };
    const psiAt = (n, tau) => (kp.psi[n] ? trackAt(kp.psi[n], tau) : n === free ? st.feet[n] ?? 0 : curPsi[n]);
    // waar staan gewricht (R) en pols/enkel (E) van ledemaat n op tijd tau
    const geo = (n, tau) => {
      const b = bodyT(tau), R = isHand(n) ? b.sh[n] : b.hip[n];
      let E, toe = null;
      if (n === free) {
        const u = kp.m ? Math.min(1, tau <= T1m ? 0 : (tau - T1m) / T2m) : mv.t;
        E = u <= 0 ? mv.fromIK.clone() : this.movePath(n, mv, u, shared[n], st.feet[n] ?? 0);
        if (!isHand(n)) { const f = footTargets(mv.hold, SIDE[n], shared[n], st.feet[n] ?? 0, this.footSize); toe = f.toe.sub(f.ankle).normalize(); }
      } else if (isHand(n)) E = wristTarget(holds[n], SIDE[n], shared[n]);
      else { const f = footTargets(holds[n], SIDE[n], shared[n], psiAt(n, tau), this.footSize); E = f.ankle; toe = f.toe.sub(f.ankle).normalize(); }
      return { b, R, E, toe, ax: E.clone().sub(R).normalize() };
    };
    const straightArm = (n, g) => isHand(n) && this.anat.circle(g.R, g.E, ...this.seg[n]).r < 0.02;
    // hand/voet die verzet: geplande omweg om schouder en hoofd (hand) of het heupgewricht (voet: knie niet verder dan het
    // menselijk bereik) – zoals keepAway in pose, maar één keer, langs de geplande lichaamsbeweging (planDetour)
    if (fresh) {
      const tauOf = (u) => T1m + u * T2m, path = (u) => this.movePath(free, mv, u, shared[free], st.feet[free] ?? 0);
      if (isHand(free)) {
        const a = planDetour(path, (u) => bodyT(tauOf(u)).sh[free], 0.55 * this.len(free));
        const pathA = a ? (u) => { const p = path(u), o = a(u); p.x += o.x; p.y += o.y; return p; } : path;
        const b = planDetour(pathA, (u) => bodyT(tauOf(u)).head, 0.2);
        mv.detour = a || b ? (u) => { const o = a ? a(u) : new THREE.Vector2(); if (b) o.add(b(u)); return o; } : null;
      } else {
        const [l1, l2] = this.seg[free], kf = THREE.MathUtils.degToRad(180 - ROM.knee.flex + 10);
        mv.detour = planDetour(path, (u) => bodyT(tauOf(u)).hip[free], Math.sqrt(l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(kf)));
      }
    }
    // Alle 36 knie-/elleboogstanden rond de as (t.o.v. refOf) van ledemaat n op tijd tau: ongemak volgens het
    // gewrichtsmodel + COLLIDE bij een botsing (wand, greep, romp; zelfde regels als per beeld in pose: een marge maakte
    // goede standen tot "botsing" en dwong omwegen af)
    const ring = Array.from({ length: 36 }, (_, k) => (2 * Math.PI * k) / 36);
    const ringCost = (n, tau) => {
      const g = geo(n, tau), [l1, l2] = this.seg[n], r0 = refOf(g.ax), neg = straightArm(n, g);
      const dirs = ring.map((a) => { const d = r0.clone().applyAxisAngle(g.ax, a); return neg ? d.negate() : d; });
      if (isHand(n)) {
        return this.anat.solveArm(n, g.R, g.E, GRIP_FINGERS, gripThumb(SIDE[n]), { l1, l2, T: g.b.T, all: true, dirs,
          clear: (p) => p.z >= 0.07 && segDist(p, g.b.X, g.b.neck) >= 0.15 }).map((c) => c.cost);
      }
      const own = [holds[n], n === free ? mv.fromHold : null].filter(Boolean);
      return this.anat.solveLeg(n, g.R, g.E, g.toe, { l1, l2, P: g.b.P, all: true, dirs,
        clear: (p) => p.z >= 0.1 && penetration(g.R, p, 0.075, near).depth < 0.015 && penetration(p, g.E, 0.055, near, own).depth < 0.015 }).map((c) => c.cost);
    };
    const J = KEY_STAGES, taus = Array.from({ length: J + 1 }, (_, j) => (Tend * j) / J);
    for (const n of LIMBS) {
      const dA = this.swiv[n], axA = this.lastAxis[n];
      if (!dA || !axA || !holds[n] || !st.want[n] || (n !== free && !this.limbs[n].hold)) continue;
      const dirAt = (tau, phi) => { const ax = geo(n, tau).ax; return refOf(ax).applyAxisAngle(ax, phi); };
      // hoek (rond de as, t.o.v. refOf) van de knie-/elleboogrichting `want` op tijd tau
      const angOf = (want, tau) => {
        const g = geo(n, tau), w = want.clone().addScaledVector(g.ax, -want.dot(g.ax));
        if (w.lengthSq() < 1e-6) return null;
        w.normalize();
        if (straightArm(n, g)) w.negate(); // (gestrekte arm: de oplosser geeft de voorkant van de bovenarm)
        return angAround(refOf(g.ax), w, g.ax);
      };
      const phiA = angAround(refOf(axA), dA.clone().addScaledVector(axA, -dA.dot(axA)).normalize(), axA);
      // Staande arm: de elleboog in B met het geheugen van hoe hij nu staat (zoals de oplosser per stand al doet voor de knie
      // van een staande voet, S.hist): alleen wisselen bij duidelijke winst (choose). Het lichaam van B verandert niet.
      let wantB = st.want[n];
      if (isHand(n) && n !== free) {
        const g = geo(n, Tend), [l1, l2] = this.seg[n];
        const sol = this.anat.solveArm(n, g.R, g.E, GRIP_FINGERS, gripThumb(SIDE[n]), { l1, l2, T: g.b.T,
          prev: carry(dA, axA, g.ax), prevAnt: this.ant[n] ? carry(this.ant[n], axA, g.ax) : null,
          clear: (p) => p.z >= 0.07 && segDist(p, g.b.X, g.b.neck) >= 0.15 });
        if (sol) wantB = sol.dir || sol.ant;
      }
      const phiB = angOf(wantB, Tend);
      if (phiB == null) continue;
      // A' (houding na het gewicht verplaatsen): de knie/elleboog wordt daar naartoe getrokken; het vrije ledemaat houdt
      // tijdens het gewicht verplaatsen nog vast en blijft zoals in A
      const phiA1 = A1 && XA1 ? (n === free ? phiA : A1.want[n] ? angOf(A1.want[n], T1) : null) : null;
      // Kortste pad (dynamisch programmeren) over J tijdstippen × 36 standen: kost = ongemak + botsing per stand + KEY_SMOOTH
      // per (90°)² draaien tussen twee tijdstippen. Begin = hoe het ledemaat nu staat. Einde: ook gekozen (ongemak in B +
      // KEY_END per (90°)² weg van de keuze van de oplosser per stand): die kiest voor een staande voet met het kniegeheugen
      // (S.hist, zoals per beeld vroeger) en kwam zo soms in een onmogelijke kikker uit die het been per beeld dan ontweek.
      let layer = [{ phi: phiA, V: 0, from: -1 }];
      const layers = [layer], maxStep = Math.max(Math.PI / 6, DEG(KEY_RATE) * Tend / J);
      for (let j = 1; j <= J; j++) {
        const last = j === J, cost = ringCost(n, taus[j]);
        layer = ring.map((th, k) => {
          let best = null, loose = null;
          layers[j - 1].forEach((ps, pi) => {
            const d = wrapPi(th - ps.phi), V = ps.V + KEY_SMOOTH * (d / (Math.PI / 2)) ** 2;
            if (Math.abs(d) <= maxStep) { if (!best || V < best.V) best = { phi: ps.phi + d, V, from: pi }; }
            else if (!loose || V + 1e3 < loose.V) loose = { phi: ps.phi + d, V: V + 1e3, from: pi }; // (alleen als het niet anders kan)
          });
          best = best || loose;
          let c = last ? KEY_STAY * cost[k] + KEY_END * (wrapPi(th - phiB) / (Math.PI / 2)) ** 2 : cost[k];
          if (!last && phiA1 != null && Math.abs(taus[j] - T1) <= Tend / (2 * J)) c += KEY_PULL * (wrapPi(th - phiA1) / (Math.PI / 2)) ** 2;
          if (!last && n === free && taus[j] < T1m) c += KEY_HOLD * (wrapPi(th - phiA) / (Math.PI / 2)) ** 2;
          best.V += c;
          return best;
        });
        layers.push(layer);
      }
      const xs = new Array(J + 1);
      let kEnd = 0;
      layers[J].forEach((st2, k) => { if (st2.V < layers[J][kEnd].V) kEnd = k; });
      for (let j = J, k = kEnd; j >= 0; j--) { xs[j] = layers[j][k].phi; k = layers[j][k].from; }
      kp.sw[n] = { tr: trackN(taus.slice(), xs, 0) };
      const p2 = trackAt(kp.sw[n].tr, T); // (stand bij het neerzetten; bij een langere draai loopt het pad nog door)
      // hand die verzet: handhoeken waarmee ze de nieuwe greep vastpakt in de geplande houding B (placeArm gaat er onderweg
      // in gewrichtsruimte naartoe). Is "vingers omhoog" daar onbereikbaar (beide pronatiegrenzen ongeveer even goed), dan
      // aan de kant waar de hand nu staat (anders draait de onderarm onderweg 160° om).
      const hA = this.handPrev[n];
      if (n === free && isHand(n) && kp.m && hA && hA.pro != null) {
        const g = geo(n, T), d = dirAt(T, p2), [l1, l2] = this.seg[n];
        const sol = this.anat.solveArm(n, g.R, g.E, GRIP_FINGERS, gripThumb(SIDE[n]), { l1, l2, T: g.b.T,
          dirs: [straightArm(n, g) ? d.negate() : d], prevPro: hA.pro });
        if (sol) kp.handB = { pro: sol.angles.pro, wflex: sol.angles.wflex, wdev: sol.angles.wdev };
      }
    }
    kp.ms = +(performance.now() - t0).toFixed(1);
    kp.geo = geo; // (metingen: geplande ligging van gewricht en pols/enkel op tijd tau)
    this.keyPlan = kp;
    if (this.keyLog) this.keyLog.push(kp);
  }

  // Pad van een hand/voet die verzet, zonder de correcties per beeld (keepAway): zoals pose() het doet. u = m.t.
  movePath(n, m, u, shared, psi = this.footPsi(n)) {
    const e = mj(u);
    const end = isHand(n) ? wristTarget(m.hold, SIDE[n], shared) : footTargets(m.hold, SIDE[n], shared, psi, this.footSize).ankle;
    const p = m.fromIK.clone().lerp(end, e);
    p.z += (m.lift ? m.lift(e) : 0) + Math.sin(Math.PI * u) * (isHand(n) ? HAND_ARC : FOOT_ARC);
    if (isHand(n)) p.y += Math.sin(Math.PI * u) * 0.03;
    const o = m.detour && m.detour(u);
    if (o) { p.x += o.x; p.y += o.y; }
    return p;
  }

  // Tijd binnen de geplande overgang: tijdens een verse zet uit de voortgang van de zet zelf (gewicht verplaatsen, dan
  // reiken), anders een eigen klok. Eén keer per beeld (keyPelvis).
  keyTime(kp, dt) {
    if (kp.m) {
      const m = kp.m;
      if (this.limbs[kp.free].move === m) return m.prep > 0 ? kp.T1m * (1 - m.prep / m.prep0) : kp.T1m + kp.T2m * m.t;
      // na het neerzetten: eigen klok tot het einde van de (eventueel langere) draai (stap 5b)
      const tau = Math.min(kp.Tend, kp.T + kp.after);
      kp.after += dt;
      return tau;
    }
    kp.clock = Math.min(kp.Tend, kp.clock + dt);
    return kp.clock;
  }

  // Bekken en rug (heupbot x, y absoluut + PAR[2..8]) op de geplande kromme; na de overgang (en zonder plan) als kritisch
  // gedempte veer naar de stand, zoals pelvisNow (bv. als het heupdoel in rust verschuift).
  keyPelvis(dt) {
    const par = this.stance ? this.stance.par : NEUTRAL(HIP_Z);
    const goal = [this.hipTarget.x + par[0], this.hipTarget.y + par[1], ...par.slice(2)];
    if (!this.pel) this.pel = { x: goal.slice(), v: goal.map(() => 0) };
    const kp = this.keyPlan;
    this.keyTau = kp ? this.keyTime(kp, dt) : 0;
    if (kp && !kp.done) {
      if (this.keyTau >= kp.Tend) kp.done = true;
      const x = kp.P.map((k) => trackAt(k, this.keyTau));
      x[0] += this.hipTarget.x - kp.hip0.x; // (pijltjes tijdens een zet: het heupdoel schuift mee)
      x[1] += this.hipTarget.y - kp.hip0.y;
      this.pel.v = x.map((xi, i) => (xi - this.pel.x[i]) / dt);
      this.pel.x = x;
      return x;
    }
    const { x, v } = this.pel, w = 2 / PEL_SMOOTH, k = w * dt, e = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
    for (let i = 0; i < x.length; i++) {
      const change = x[i] - goal[i], temp = (v[i] + w * change) * dt;
      v[i] = (v[i] - w * temp) * e;
      x[i] = goal[i] + (change + temp) * e;
    }
    return x;
  }

  // Geplande knie-/elleboogrichting nu (wereld) voor ledemaat n met gewricht R en pols/enkel E, of null (geen plan: dan
  // kiest de oplosser per beeld zoals vroeger, bv. bij hangen zonder voeten). Bij een gestrekte arm de voorkant van de
  // bovenarm (zo verwacht solveArm het).
  keyDir(n, R, E) {
    const kp = this.keyPlan, sp = kp && kp.sw[n];
    if (!sp) return null;
    const ax = E.clone().sub(R).normalize();
    const d = refOf(ax).applyAxisAngle(ax, trackAt(sp.tr, this.keyTau));
    if (isHand(n) && this.anat.circle(R, E, ...this.seg[n]).r < 0.02) d.negate();
    return d;
  }

  // Knie-/elleboogrichting die de oplosser per stand koos (wereld): doel voor de oplosser per beeld. Voor een ledemaat
  // dat onderweg is telt het doel pas mee naarmate de zet vordert (t²): bij het vertrek staat de hand/voet nog op de
  // oude greep, en daar past de knie-/elleboogstand van de nieuwe greep niet (anders zwaait de knie rond).
  wantOf(n) {
    const w = this.fix.pelvis && this.stance && this.stance.want[n];
    if (!w) return {};
    const m = this.limbs[n].move, k = m ? m.t * m.t : 1;
    return k > 0 ? { want: w, wantW: WANT_W * k } : {};
  }

  // Kost van voetstand psi voor voet n op greep `hold`, met het heupgewricht in H (bekkenassen P, standaard zoals het
  // bekken nu staat). Gedeeld door chooseFoot (bekken vast) en de houdingsoplosser per stand (stance.js).
  footStanceCost(n, H, hold, shared, psi, { P, hist = null, steps, holds = this.obstacles, ft, pathHard } = {}) {
    const [l1, l2] = this.seg[n], own = [hold];
    ft = ft || footTargets(hold, SIDE[n], shared, psi, this.footSize);
    const A = ft.ankle;
    const clear = (p) => p.z >= 0.1 && penetration(H, p, 0.075, holds).depth < 0.015 &&
      penetration(p, A, 0.055, holds, own).depth < 0.015;
    const want = ft.toe.clone().sub(A).normalize();
    const h = hist || { prev: null, prevAnt: null };
    const sol = this.anat.solveLeg(n, H, A, want, { l1, l2, clear, ...h, P, steps, pathHard });
    let c = sol.cost + FOOT_MISS * (sol.toe.angleTo(want) / (Math.PI / 6)) ** 2 + (psi ? EDGE_BIAS : 0);
    c += this.steepCost(n, A, sol);
    const short = H.distanceTo(A) - (l1 + l2) * 0.995; // reikt het been niet tot deze enkelstand
    if (short > 0) c += 2 + 40 * (short / 0.1) ** 2;
    if (psi && penetration(A, ft.ball, 0.04, holds, own).depth > 0.015) c += FOOT_COLLIDE;
    return { c, sol };
  }

  chooseFoot(n, hold, shared, cur) {
    if (shared || !this.fix.feet || !this.footSize) { this.footCost[n] = { shared }; return 0; }
    const B = this.B;
    // heupgewricht na de zet ≈ nu + (doel − huidige stand van het gewicht), in het wandvlak
    const H = wp(B[n][0]).add(new THREE.Vector3(this.hipTarget.x - this.hipGoal.x, this.hipTarget.y - this.hipGoal.y, 0));
    const costs = {};
    let best = 0, bc = Infinity;
    for (const psi of Object.values(FOOT_VARIANTS)) {
      const hist = cur != null ? { prev: this.swiv[n], prevAnt: this.ant[n] } : null;
      const { c } = this.footStanceCost(n, H, hold, shared, psi, { hist });
      costs[psi] = +c.toFixed(2);
      if (c < bc) { bc = c; best = psi; }
    }
    this.footCost[n] = costs;
    if (cur != null && costs[cur] !== undefined && costs[cur] <= bc + 0.3 + 0.1 * bc) return cur;
    return best;
  }

  // Wat kost de voet zoals hij echt getoond wordt? Komen de tenen te dicht bij de wand, dan zet placeFoot de voet
  // steiler (steepen); dan kan de enkel (dorsaal/plantair, voet in/uit t.o.v. het scheenbeen van deze beenstand) buiten
  // zijn bereik gaan. Zelfde straf als jointCost buiten de grens.
  steepCost(n, A, sol) {
    const st = steepen(A.z, sol.toe, this.footSize.len);
    if (!st || !sol.sd) return 0;
    const an = this.anat, z = an.zero[n], k = DEG(sol.krot), t = st.d;
    const as = sol.refS.clone().multiplyScalar(Math.cos(k)).addScaledVector(sol.medS, Math.sin(k));
    const med = sol.medS.clone().multiplyScalar(Math.cos(k)).addScaledVector(sol.refS, -Math.sin(k));
    const R = an.range('leg', { kflex: sol.angles.kflex });
    const dorsi = THREE.MathUtils.radToDeg(Math.atan2(t.dot(as), t.dot(sol.sd))) - z.dorsi;
    const fyaw = THREE.MathUtils.radToDeg(Math.atan2(t.dot(med), t.dot(as))) - z.fyaw;
    const out = (x, [lo, hi]) => { const o = x > hi ? x - hi : x < lo ? lo - x : 0; return o > 0 ? 1 + 5 * (o / 10) ** 2 : 0; };
    return out(dorsi, R.dorsi) + out(fyaw, R.fyaw);
  }

  // Richting `want` volgen vanaf `prev`, hoogstens `max` radialen per beeld (en loodrecht op `axis` houden)
  limitDir(prev, want, max, axis) {
    if (!prev) return want.clone();
    const p = prev.clone().addScaledVector(axis, -prev.dot(axis)).normalize();
    const ang = p.angleTo(want);
    if (!(ang > max)) return want.clone();
    const ax = new THREE.Vector3().crossVectors(p, want);
    if (ax.lengthSq() < 1e-8) ax.copy(axis.lengthSq() > 1e-8 ? axis : perpOf(p)); // precies tegengesteld
    return p.applyAxisAngle(ax.normalize(), max).normalize();
  }

  // Arm plaatsen uit de gekozen elleboogstand: bovenarm en onderarm rechtstreeks gericht (scharnier), een deel
  // van de pronatie in de onderarm (de huid draait geleidelijk van elleboog naar pols), hand vloeiend.
  // planned = stand komt uit een geplande overgang (stap 5): geen snelheidsbegrenzers, die volgt al een vloeiende kromme
  placeArm(n, S, W, sol, dt, planned = false) {
    const B = this.B, an = this.anat, [l1, l2] = this.seg[n];
    const c = an.circle(S, W, l1, l2);
    this.lastAxis[n] = c.axis.clone();
    let h, a, ab;
    const to = sol.via || sol; // (langs het vrije pad, zie choose in anatomy.js)
    if (sol.dir && to.dir) {
      const want = to.dir.clone().addScaledVector(c.axis, -to.dir.dot(c.axis)).normalize();
      const d = planned ? want : this.limitDir(this.swiv[n], want, SWIVEL_RATE * dt, c.axis);
      this.swiv[n] = d;
      const E = c.center.clone().addScaledVector(d, c.r);
      h = E.clone().sub(S).normalize();
      a = c.end.clone().sub(E).normalize();
      ab = a.clone().addScaledVector(h, -a.dot(h)).normalize();
    } else {
      h = a = c.axis.clone();
      const wa = to.ant.clone().addScaledVector(h, -to.ant.dot(h)).normalize();
      ab = planned ? wa : this.limitDir(this.ant[n], wa, DEG(TWIST_RATE) * dt, h);
      this.swiv[n] = ab.clone().negate(); // de elleboog steekt uit tegenover de buigrichting
    }
    this.ant[n] = ab;
    an.setFrame(B[n][0], h, ab);
    const fl = Math.acos(THREE.MathUtils.clamp(h.dot(a), -1, 1));
    const thumbRef = ab.clone().multiplyScalar(Math.cos(fl)).addScaledVector(h, -Math.sin(fl));
    thumbRef.addScaledVector(a, -thumbRef.dot(a)).normalize();
    const palmRef = new THREE.Vector3().crossVectors(a, thumbRef).multiplyScalar(-SIDE[n]);
    // hand binnen het bereik van onderarm en pols, voor de onderarm zoals hij nu werkelijk staat
    // Geplande overgang (stap 5): de hand wordt in gewrichtsruimte gezet (pronatie, pols buigen/opzij). Op een greep: de
    // ideale greep binnen het bereik, en ligt die tegenover het bereik (onderarm omlaag of recht naar de wand: "vingers
    // omhoog" onbereikbaar, beide grenzen even goed), dan aan de kant waar de hand al staat. Onderweg: van loslaten naar
    // vastpakken in de geplande houding B (planKeys: handB). Tot slot hoogstens HAND_RATE °/s per hoek: zo blijft de hand
    // altijd binnen haar bereik (de oude begrenzer hieronder werkte in de wereld en liet de hand dan buiten haar bereik).
    const l = this.limbs[n], m = l.move, kp = this.keyPlan, hp = this.handPrev[n];
    // een hand die vasthoudt draait niet op haar greep: doel = de stand (wereld) waarmee ze op deze greep landde
    const on = l.hold || (m && m.prep > 0 ? m.fromHold : null);
    if (planned && on && this.gripOri[n]?.hold !== on) {
      const w = this.handWorld[n];
      this.gripOri[n] = { hold: on, fingers: w ? w.fingers.clone() : GRIP_FINGERS.clone(), thumb: w ? w.thumb.clone() : gripThumb(SIDE[n]) };
    }
    const held = planned && on ? this.gripOri[n] : null;
    let hand = an.handWithin(a, thumbRef, palmRef, held ? held.fingers : GRIP_FINGERS, held ? held.thumb : gripThumb(SIDE[n]), an.zero[n], planned ? hp : null);
    if (planned && hp && hp.pro != null) {
      let ang = [hand.pro, hand.wflex, hand.wdev];
      if (!l.hold && m && m.prep <= 0 && kp && kp.m === m && kp.free === n && kp.handB) {
        const h0 = kp.hand0 || (kp.hand0 = { ...hp }), hB = kp.handB, e = mj(m.t);
        ang = ['pro', 'wflex', 'wdev'].map((k) => h0[k] + (hB[k] - h0[k]) * e);
      }
      const max = HAND_RATE * dt;
      ang = ['pro', 'wflex', 'wdev'].map((k, i) => hp[k] + THREE.MathUtils.clamp(ang[i] - hp[k], -max, max));
      hand = an.handFrom(a, thumbRef, palmRef, an.zero[n], ...ang);
    }
    const p = DEG(PRO_SHARE * hand.pro);
    an.setFrame(B[n][1], a, thumbRef.clone().multiplyScalar(Math.cos(p)).addScaledVector(palmRef, Math.sin(p)));
    // handstand vloeiend volgen (hoogstens TWIST_RATE °/s), gerekend t.o.v. de onderarm: zo blijft de pols binnen
    // zijn bereik, ook als de onderarm tijdens een zet snel draait
    const fq = B[n][1].getWorldQuaternion(new THREE.Quaternion()), inv = fq.clone().invert();
    const loc = { fingers: hand.fingers.clone().applyQuaternion(inv), thumb: hand.thumb.clone().applyQuaternion(inv) };
    const prev = this.handPrev[n], max = DEG(TWIST_RATE) * dt;
    const turn = (from, to) => {
      const ang = from.angleTo(to);
      return ang <= max ? to.clone() : from.clone().lerp(to, max / ang).normalize();
    };
    this.handPrev[n] = prev && !planned ? { fingers: turn(prev.fingers, loc.fingers), thumb: turn(prev.thumb, loc.thumb) } : loc;
    Object.assign(this.handPrev[n], { pro: hand.pro, wflex: hand.wflex, wdev: hand.wdev });
    this.handWant[n] = { fingers: this.handPrev[n].fingers.clone().applyQuaternion(fq), thumb: this.handPrev[n].thumb.clone().applyQuaternion(fq) };
    this.handWorld[n] = this.handWant[n];
  }

  // Voet rechtstreeks zetten: tenen naar de (vloeiend gevolgde) teenrichting, maar niet in de wand (dan staat de
  // voet steiler, hiel hoger), en de dwarsas van de voet gelijk met die van het scheenbeen (enkel = scharnier).
  placeFoot(n, toeDir, dt, planned = false) {
    const B = this.B, foot = B[n][2], toe = B[n][3];
    const d = planned ? toeDir.clone() : this.limitDir(this.toePrev[n], toeDir, DEG(TWIST_RATE) * dt, new THREE.Vector3());
    this.toePrev[n] = d.clone();
    d.copy(this.anat.footWithin(n, d, this.footPrev[n])); // binnen het enkelbereik t.o.v. het scheenbeen zoals het nu staat
    this.footPrev[n] = d.clone();
    const a = wp(foot), L = a.distanceTo(wp(toe));
    // steiler zetten (hiel hoger), in dezelfde richting in het wandvlak (zie steepen)
    const st = steepen(a.z, d, L, this.flatPrev[n]);
    if (st) { this.flatPrev[n] = st.f.clone(); d.copy(st.d); }
    this.anat.setFrame(foot, d, this.anat.axes(B[n][1]).r, 'r');
  }

  // Been plaatsen uit de gekozen kniestand: dij en scheen rechtstreeks gericht, scheenbeen gedraaid (vloeiend)
  placeLeg(n, H, A, sol, dt, planned = false) {
    const B = this.B, an = this.anat, [l1, l2] = this.seg[n];
    const c = an.circle(H, A, l1, l2);
    this.lastAxis[n] = c.axis.clone();
    let d, sd, at;
    const to = sol.via || sol;
    if (sol.dir && to.dir) {
      const want = to.dir.clone().addScaledVector(c.axis, -to.dir.dot(c.axis)).normalize();
      const dd = planned ? want : this.limitDir(this.swiv[n], want, SWIVEL_RATE * dt, c.axis);
      this.swiv[n] = dd;
      const K = c.center.clone().addScaledVector(dd, c.r);
      d = K.clone().sub(H).normalize();
      sd = c.end.clone().sub(K).normalize();
      at = sd.clone().addScaledVector(d, -sd.dot(d)).normalize().negate();
    } else {
      d = sd = c.axis.clone();
      const wa = to.ant.clone().addScaledVector(d, -to.ant.dot(d)).normalize();
      at = planned ? wa : this.limitDir(this.ant[n], wa, DEG(TWIST_RATE) * dt, d);
      this.swiv[n] = at.clone(); // de knie wijst naar de voorkant van de dij
    }
    this.ant[n] = at;
    an.setFrame(B[n][0], d, at);
    const kf = Math.acos(THREE.MathUtils.clamp(d.dot(sd), -1, 1));
    const refS = at.clone().multiplyScalar(Math.cos(kf)).addScaledVector(d, Math.sin(kf));
    refS.addScaledVector(sd, -refS.dot(sd)).normalize();
    const medS = new THREE.Vector3().crossVectors(sd, refS).multiplyScalar(-SIDE[n]);
    const prevK = this.krot[n] ?? sol.krot, maxK = TWIST_RATE * dt;
    this.krot[n] = planned ? sol.krot : prevK + THREE.MathUtils.clamp(sol.krot - prevK, -maxK, maxK);
    const k = DEG(this.krot[n]);
    an.setFrame(B[n][1], sd, refS.multiplyScalar(Math.cos(k)).addScaledVector(medS, Math.sin(k)));
  }

  // Hoeveel verder van de wand moet het heupgewricht om dit been binnen het menselijk bereik te plaatsen?
  legRoom(n, H, A, toe, opts) {
    for (let dz = 0.04; dz <= MAX_OUT + 1e-6; dz += 0.04) {
      const sol = this.anat.solveLeg(n, H.clone().setZ(H.z + dz), A, toe, { ...opts, prev: null, prevAnt: null });
      if (!sol || (sol.ok && sol.hard <= 3)) return dz;
    }
    return MAX_OUT;
  }

  makeSpace(goal, holds, own, dt) {
    const B = this.B;
    const hips = wp(B.hips), chest = wp(B.body[1][0]), neck = wp(B.neck || B.body[2][0]);
    let need = Math.max(penetration(hips, chest, 0.12, holds).depth, penetration(chest, neck, 0.11, holds).depth, this.legNeed || 0);
    for (const n of ['lf', 'rf']) {
      if (!goal[n]) continue;
      const [h, k, f] = B[n].slice(0, 3).map(wp);
      need = Math.max(need, penetration(h, k, 0.075, holds).depth, penetration(k, f, 0.055, holds, own(n)).depth);
    }
    for (const n of ['lh', 'rh']) {
      if (!goal[n]) continue;
      const [s, e, w] = B[n].map(wp);
      need = Math.max(need, 0.15 - segDist(e, hips, neck), 0.14 - segDist(e.clone().lerp(w, 0.5), hips, neck));
    }
    // niet verder weg leunen dan de handen die vasthouden toelaten (anders zweeft de hand naast de greep)
    let room = MAX_OUT;
    for (const n of ['lh', 'rh']) {
      if (!this.limbs[n].hold || !goal[n]) continue;
      const sh = wp(B[n][0]), w = goal[n].wrist, L = this.len(n) * 0.99;
      const flat2 = (sh.x - w.x) ** 2 + (sh.y - w.y) ** 2;
      room = Math.min(room, this.bodyOut + Math.sqrt(Math.max(L * L - flat2, 0)) - (sh.z - w.z));
    }
    // ...en ook niet verder dan de benen op hun grepen reiken (anders staat de voet naast de greep)
    for (const n of ['lf', 'rf']) {
      if (!this.limbs[n].hold || !goal[n]) continue;
      const hj = wp(B[n][0]), a = goal[n].ankle, L = (this.seg[n][0] + this.seg[n][1]) * 0.99;
      const flat2 = (hj.x - a.x) ** 2 + (hj.y - a.y) ** 2;
      room = Math.min(room, this.bodyOut + Math.sqrt(Math.max(L * L - flat2, 0)) - (hj.z - a.z));
    }
    // doel bijstellen, en het lichaam er vloeiend (gedempte veer) naartoe laten bewegen
    if (need > 0.008) this.outGoal = Math.max(0, Math.min(MAX_OUT, room, this.bodyOut + need));
    else if (this.outGoal > room) this.outGoal = Math.max(0, room);
    else this.outGoal = Math.max(0, this.outGoal - 0.06 * dt);
    const w = 2 / OUT_SMOOTH, k = w * dt, e = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
    const change = this.bodyOut - this.outGoal, temp = (this.outVel + w * change) * dt;
    this.outVel = (this.outVel - w * temp) * e;
    this.bodyOut = Math.max(0, this.outGoal + (change + temp) * e);
  }

  // Nek (40%) en hoofd (60%) draaien naar het kijkpunt, begrensd en vloeiend
  lookAt(goal, reach, dt) {
    const B = this.B;
    if (!B.head || !B.neck || !this.headFwd) return;
    let target;
    if (reach) target = isHand(reach.limb) ? goal[reach.limb].wrist : goal[reach.limb].ankle;
    else if (goal.lh && goal.rh) target = goal.lh.wrist.clone().add(goal.rh.wrist).multiplyScalar(0.5);
    else target = (goal.lh || goal.rh).wrist.clone();
    const head = wp(B.head);
    const want = target.clone().sub(head).normalize();
    // niet verder dan het bereik van de nek (AAOS: draaien 60°) t.o.v. de borst
    const wall = this.anat ? this.anat.axes(this.anat.chest).f : new THREE.Vector3(0, 0, -1);
    const ang = want.angleTo(wall);
    if (ang > DEG(ROM.neck.rot)) want.copy(wall).lerp(want, DEG(ROM.neck.rot) / ang).normalize();
    this.look = this.look ? this.look.lerp(want, 1 - Math.exp(-LOOK_RATE * dt)).normalize() : want.clone();
    const q = new THREE.Quaternion();
    for (const [bone, part] of [[B.neck, 0.4], [B.head, 1]]) {
      const fwd = this.headFwd.clone().applyQuaternion(B.head.getWorldQuaternion(q)).normalize();
      const turn = new THREE.Quaternion().setFromUnitVectors(fwd, this.look);
      rotateWorld(bone, new THREE.Quaternion().slerp(turn, part));
    }
  }

  // ---------- Vallen ----------
  // Eerste versie: de "drop"-animatie speelt en het lichaam valt tot het op de grond staat.
  // (Later: echte ragdoll met Jolt.)
  fallPose(dt) {
    const ch = this.character;
    if (this.state === 'falling') {
      this.fallVel += 9.81 * dt;
      ch.position.y -= this.fallVel * dt;
      ch.position.z += 0.4 * dt;
      ch.updateMatrixWorld(true);
      const hipY = wp(this.B.hips).y;
      const floor = this.standHipY * 0.75; // licht door de knieën bij de landing
      if (hipY <= floor) {
        ch.position.y += floor - hipY;
        this.state = 'fallen';
      }
    }
    for (const n of ['lf', 'rf']) {
      const [up, low, foot, toe] = this.B[n];
      keepOut(up, low, 0.12);
      keepOut(low, foot, 0.09);
      keepOut(foot, toe, 0.05);
    }
  }

  updateDerivedRig(dt) {
    this.hip.copy(wp(this.B.hips));
    const prev = this.com.clone();
    this.com.copy(this.hip).add(new THREE.Vector3(0, 0.12, 0)); // zwaartepunt ≈ iets boven het heupbot
    const vel = this.com.clone().sub(prev).divideScalar(dt);
    this.comVel.lerp(vel, 0.2);
    for (const n of LIMBS) {
      const l = this.limbs[n];
      if (!l.hold && !l.move) l.pos.copy(wp(this.B[n][2]));
    }
  }

  updateMarker() {
    if (this.selected && this.state === 'climbing') {
      this.marker.visible = true;
      this.marker.position.copy(wp(this.B[this.selected][2])).add(new THREE.Vector3(0, 0, 0.08));
    } else this.marker.visible = false;
  }
}
