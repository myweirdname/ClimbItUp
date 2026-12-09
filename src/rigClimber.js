// Klimmer met een echt (Mixamo-)personage: laden, meten, en per beeld het lichaam aan de wand zetten.
//
// Plaats in de keten: regels (rules.js, via Climber) → kaart (reach.js) → houding per stand (stance.js) → overgang
// (body/transition.js) → BEELD PER BEELD (dit bestand, met body/limbs.js en body/feet.js).
//
// Spelregels, kracht en zetten komen van Climber (climber.js); dit bestand toont ze met het personage. pose() is de
// regisseur van één beeld:
//   1. nieuwe stand? (updateStance: de grepen veranderden of het heupdoel verschoof) → houding per stand oplossen
//      (solveStanceNow → stance.js: bekken, rug, voetstanden, knie-/elleboogdoel) en de overgang plannen (planKeys);
//   2. bekken en rug op de geplande kromme (keyPelvis) en het skelet daar neerzetten;
//   3. doel per ledemaat: op de greep, of onderweg langs het geplande pad (minimum jerk, om grepen en lichaam heen);
//   4. sleutelbeen, armen (placeArm), benen (placeLeg, placeFoot), met de geplande knie-/elleboogstand (keyDir);
//   5. vangnet: van de wand leunen als er nog iets botst (makeSpace; het geplande leunen zit in planKeys); hoofd kijkt
//      naar de greep (lookAt); handen grijpen (grip in rig.js). (shortOff – lichaam bijschuiven als de armen tekortschoten –
//      is weg sinds audit stap 5: het verborg twee fouten in makeSpace, die nu opgelost zijn.)
// De Braced Hang-animatie geeft alleen nog wat leven in rug en nek (TORSO_NEUTRAL); vallen = de drop-animatie.
//
// Laden: GLB/FBX, botnamen gelijktrekken (findBones), gewrichtsassen meten in T-pose (Anatomy), lichaamsmaten voor de
// regels (measureBody → setBody, met de bereikbaarheidskaart van dit personage), romp- en voetmaten, huid met dual
// quaternions (dqs.js).
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Climber } from './climber.js';
import { LIMBS, isHand } from './rules.js';
import { BODIES } from './bodies.js';
import { enableDQS } from './dqs.js';
import { Anatomy, LIM, LENIG, beyond, TOL } from './anatomy.js';
import {
  wp, keepOut, wristTarget, footTargets, findBones, grip, raiseClavicle, rotateWorld, penetration,
  GRIP_FINGERS, gripThumb, footSize, FOOT_VARIANTS,
} from './rig.js';
import { measureTorso, solveStanceGen, bodyAt, frameTurn, NEUTRAL, HIP_Z } from './stance.js';
import { SIDE, PAIR, segDist, smoothDamp1, addMethods, runSync } from './util.js';
import { wall, KNEE_CLEAR, ELBOW_CLEAR } from './wallShape.js';
import { transitionMethods, PREP, HAND_ARC, FOOT_ARC, PATH_HARD, pathLift, mj, slerpVec } from './body/transition.js';
import { feetMethods } from './body/feet.js';
import { limbMethods } from './body/limbs.js';
const ASSETS = new URL('../assets/', import.meta.url).href;
const TORSO_NEUTRAL = 0.85;  // hoeveel van rug/nek uit de neutrale stand komt (rest: de animatie, voor leven)
const LOOK_RATE = 6;         // hoe snel het hoofd naar een nieuw kijkpunt draait (1/s)
const MAX_OUT = 0.25;        // hoogstens zoveel extra van de wand leunen om ruimte te maken (m)
const OUT_SMOOTH = 0.25;     // s: hoe vloeiend het lichaam van de wand weg (of terug) leunt
const OUT_FOLLOW = 0.3;      // m/s: zo snel volgt het lichaam hoogstens een zakkende grens van de handen (makeSpace)
const IDLE_CALM = 0.6;       // animatie dempen voor rustig hangen
const YAW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const DEG = THREE.MathUtils.degToRad;
// Houding (bekken, rug, voetstand, knie-/elleboogdoel) wordt per stand opgelost (stance.js), niet per beeld.
const STANCE_REDECIDE = 0.1; // m: binnen dezelfde stand opnieuw oplossen als het heupdoel zoveel verschoof (pijltjes)
// draaibereik (graden) van de technieken van stance.js (TECH.front = 15°, bekken draait hoogstens 60°)
const TECH_YAW = { frontaal: [-15, 15], 'rechts in': [15, 60], 'links in': [-60, -15] };
const fbxLoader = new FBXLoader();
const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

export class RigClimber extends Climber {
  constructor(scene, file) {
    super(scene);
    this.scene = scene;
    this.ready = false;
    this.fallVel = 0;
    // Losse lichaamsregels (aan/uit om voor/na te kunnen meten met tools/poseAudit.js). Het hoofdpad staat altijd aan:
    // houding per stand (stance.js: bekken, rug, voetstand, knie/elleboog) en geplande overgangen (planKeys).
    // clav: sleutelbeen mee omhoog/naar voren; dqs: huid met dual quaternions; torso: rug/nek actief i.p.v. de slappe
    // animatie; look: hoofd kijkt naar de greep; space: lichaam leunt van de wand weg als er nog iets botst (makeSpace);
    // wall: niets door de wand – herpositioneren in planKeys, techniek houden als een wissel de knie door de wand stuurt
    // (solveStanceNow) en het vangnet per beeld (wallSafe in body/limbs.js); uit = exact stap 5 (voor A/B-metingen)
    this.fix = { clav: true, dqs: true, torso: true, look: true, space: true, wall: true };
    this.safeOn = {};      // vangnet per ledemaat actief (wallSafe)
    this.safetyNow = 0;    // hoeveel ledematen het vangnet dit beeld bijstuurde (meetlat)
    this.safetyFallback = 0; // waarvan zonder stand die vrij én binnen het menselijk bereik is (wallSafe)
    this.keyPlan = null;   // geplande overgang (planKeys)
    this.keyTau = 0;       // tijd binnen die overgang (s)
    this.lastAxis = {};    // lijn gewricht → pols/enkel van het vorige beeld (bij this.swiv)
    this.gripOri = {};     // stand (wereld) van een hand op haar greep: { hold, fingers, thumb } (placeArm)
    this.handWorld = {};   // handstand (wereld) van het vorige beeld
    this.stance = null;  // houding van de huidige stand (solveStance): par, voetstanden, knie-/elleboogdoelen
    this.pel = null;     // bekken/rug zoals ze nu staan (vloeiend naar stance.par)
    this.footVar = {};   // voetstand per voet: { hold, shared, from, to (psi in graden), t (0..1 draaien) }
    this.stanceRefs = null; // grepen (of bestemmingen) van de 4 ledematen bij de laatste voetkeuze
    this.swiv = {}; // vorige richting van elleboog/knie (voor vloeiende overgangen)
    this.krot = {}; // vorige draaiing van het scheenbeen (graden)
    this.toePrev = {}; // vorige teenrichting
    this.flatPrev = {}; // vorige richting van een steil gezette voet in het wandvlak
    this.footPrev = {}; // vorige teenrichting binnen het enkelbereik
    this.ant = {};  // vorige voorkant van bovenarm/dij (draaiing om de eigen as)
    this.handPrev = {}; // vorige handstand (vingers, duimkant)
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
    this.frameJob = null; // (een beeld dat nog aan het rekenen was: weg)
    super.reset(start);
    this.swiv = {};
    this.krot = {};
    this.safeOn = {};
    this.toePrev = {};
    this.flatPrev = {};
    this.footPrev = {};
    this.ant = {};
    this.handPrev = {};
    this.footVar = {};
    this.stanceRefs = null;
    this.stance = null;
    this.pel = null;
    this.stanceMove = null;
    this.keyPlan = null;
    this.keyTau = 0;
    this.lastAxis = {};
    this.gripOri = {};
    this.handWorld = {};
    this.stanceHip = null;
    this.look = null;
    this.bodyOut = this.outGoal = this.outVel = 0;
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
    const shared = this.limbs[PAIR[n]].hold === l.hold;
    const want = isHand(n) ? wristTarget(l.hold, SIDE[n], shared) : footTargets(l.hold, SIDE[n], shared, this.footPsi(n), this.footSize).ankle;
    return wp(this.B[n][2]).distanceTo(want);
  }

  // Waar zitten schouder/heupgewricht echt (voor kracht en de keuze van het ledemaat)
  rootPos(name) {
    return this.ready ? wp(this.B[name][0]) : super.rootPos(name);
  }

  startMove(name, hold) {
    this.finishFrame(); // (rekent een beeld nog aan een nieuwe stand: eerst dat beeld afmaken, zoals vroeger)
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

  // Eén beeld. budget (ms, audit stap 6 – hapering): een nieuwe stand (houding B, A', paden, extra wand-pogingen: 50–300 ms
  // op een laptop) wordt in stukjes uitgerekend, hoogstens `budget` ms per aanroep. Is het niet klaar, dan blijft het lichaam
  // dit beeld staan (er is nog niets aan de botten veranderd) en rekent de volgende aanroep verder; de dt van die tussenliggende
  // aanroepen telt niet (het lichaam "denkt" even, de zet begint een paar beelden later). Zelfde rekenwerk en dezelfde
  // getallen als in één keer: het spoor van de regressietest blijft bit-identiek. Standaard Infinity = alles in één aanroep
  // (testhulpjes); het spel (main.js) geeft een budget mee. frameJob = het beeld dat nog loopt.
  update(dt, input, budget = Infinity) {
    if (!this.frameJob) {
      if (!(dt > 0) || !this.ready) return;
      this.frameJob = this.frame(dt, input);
    }
    const end = budget === Infinity ? Infinity : performance.now() + budget;
    for (;;) {
      if (this.frameJob.next().done) { this.frameJob = null; return; }
      if (end !== Infinity && performance.now() >= end) return;
    }
  }

  // Rekent een beeld nog (update met budget), dan dat beeld nu afmaken (bv. vóór een nieuwe zet)
  finishFrame() {
    if (this.frameJob) { runSync(this.frameJob); this.frameJob = null; }
  }

  *frame(dt, input) {
    this.dqs.on = this.fix.dqs;
    if (this.state === 'climbing') this.updatePlan(dt, input);
    const falling = this.state === 'falling' || this.state === 'fallen';
    // nieuwe stand: het enige zware werk, VÓÓR de animatie de botten verandert (het rekent met getallen, niet met de botten:
    // zo blijft het lichaam ongewijzigd in beeld zolang het rekent). Daarna vindt pose() geen nieuwe stand meer.
    if (!falling) yield* this.stanceJob();
    this.mixer.update(dt);
    if (falling) this.fallPose(dt);
    else this.pose(dt);
    this.updateDerivedRig(dt);
    if (this.state === 'climbing') this.updateStamina(dt);
    this.updateMarker();
  }

  // grepen per ledemaat zoals pose() ze gebruikt: vast, of de greep waar het naartoe gaat
  holdOf(n) { return this.limbs[n].hold || (this.limbs[n].move && this.limbs[n].move.hold); }
  sharedOf(n) { const h = this.holdOf(n); return !!h && this.holdOf(PAIR[n]) === h; } // zelfde greep (matchen)
  *stanceJob() {
    yield* this.updateStanceGen((n) => this.holdOf(n), (n) => this.sharedOf(n));
  }

  // ---------- Houding aan de wand ----------
  pose(dt) {
    const B = this.B, ch = this.character;
    const holdOf = (n) => this.holdOf(n), sharedOf = (n) => this.sharedOf(n);
    // Houding per stand (stance.js): bekken, rug en voetstand samen, vóór het lichaam geplaatst wordt; bij een nieuwe
    // stand ook de overgang ernaartoe (planKeys). (Binnen update() al gedaan in frame(), eventueel over beelden gespreid:
    // dan vindt dit niets nieuws meer.)
    this.updateStance(holdOf, sharedOf);

    // Actief bovenlijf: bekken, rug en nek grotendeels in de neutrale (rechte) stand i.p.v. de slappe
    // hang-animatie (holle rug, hoofd achterover = "doorhangen alsof er geen spieren in zitten").
    if (this.fix.torso) for (const [bone, rest] of B.torso) bone.quaternion.slerp(rest, TORSO_NEUTRAL);

    // Lichaam plaatsen: bekken precies zoals gepland (heupbot x, y, afstand tot de wand; draaien, kantelen,
    // voor-achter), dan de borst t.o.v. het bekken, gelijk verdeeld over de rugwervelbotten (de draaiing van de borst is
    // dan exact die van de oplossing)
    ch.quaternion.copy(YAW);
    ch.updateMatrixWorld(true);
    const p = this.keyPelvis(dt), body = bodyAt(this.torsoModel, new THREE.Vector3(), p);
    ch.quaternion.premultiply(frameTurn(this.anat.axes(B.hips), body.P));
    ch.updateMatrixWorld(true);
    const chain = this.torsoModel.chain;
    const part = new THREE.Quaternion().slerp(frameTurn(this.anat.axes(this.anat.chest), body.T), 1 / chain.length);
    for (const bone of chain) rotateWorld(bone, part);
    const [px, py, pz] = p;
    ch.updateMatrixWorld(true);
    const hp = wp(B.hips);
    ch.position.x += px - hp.x;
    ch.position.y += py - hp.y;
    ch.position.z += pz + this.bodyOut - hp.z;
    ch.updateMatrixWorld(true);
    let push = 0;
    for (const [bone, minZ] of B.body) push = Math.max(push, minZ - wall.dist(wp(bone)));
    if (push > 0) { ch.position.addScaledVector(wall.normal(wp(B.hips)), push); ch.updateMatrixWorld(true); }

    // Doelen per ledemaat: op de greep, of onderweg in een boog van de wand af
    const goal = {};
    let reach = null;
    const feetAt = (n, hold, shared) => footTargets(hold, SIDE[n], shared, this.footPsi(n), this.footSize);
    for (const n of LIMBS) {
      const l = this.limbs[n];
      const shared = sharedOf(n); // beide handen (of voeten) op dezelfde greep
      if (l.hold) goal[n] = isHand(n) ? { wrist: wristTarget(l.hold, SIDE[n], shared) } : feetAt(n, l.hold, shared);
      else if (l.move) {
        const m = l.move;
        const e = mj(m.t); // minimum jerk
        const end = isHand(n) ? wristTarget(m.hold, SIDE[n], shared) : feetAt(n, m.hold, shared).ankle;
        const p = m.fromIK.clone().lerp(end, e);
        p.z += m.lift ? m.lift(e) : 0; // om andere grepen heen
        if (isHand(n)) {
          // De hand glijdt dicht langs de wand (kleine boog), met een geplande omweg om schouder en hoofd (planKeys):
          // anders vouwt de arm helemaal dicht en gaat de hand door het gezicht.
          p.z += Math.sin(Math.PI * m.t) * HAND_ARC;
          p.y += Math.sin(Math.PI * m.t) * 0.03;
          const o = m.detour && m.detour(m.t);
          if (o) { p.x += o.x; p.y += o.y; }
          goal[n] = { wrist: p };
        } else {
          // De voet blijft dicht bij de wand en ver genoeg van de heup (geplande omweg, planKeys): de knie plooit niet
          // verder dan het menselijk bereik (zie anatomy.js LIM.knee.flex, norm) – geen hiel tegen het zitvlak.
          p.z += Math.sin(Math.PI * m.t) * FOOT_ARC;
          const o = m.detour && m.detour(m.t);
          if (o) { p.x += o.x; p.y += o.y; }
          if (m.dip) p.add(m.dip(m.t)); // even van de wand weg en omlaag als de knie anders door de wand moet (planKeys)
          const ft = feetAt(n, m.hold, shared);
          let tv = ft.toe.sub(ft.ankle);
          // de voet draait onderweg vloeiend van zijn oude naar zijn nieuwe stand (niet al bij het vertrek)
          if (m.toeFrom) tv = slerpVec(m.toeFrom, tv, e);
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

    // Romp als lijn heup→nek (dikte ±0,12 m): armen mogen daar niet door, en ook niet door grepen
    const torsoA = wp(B.hips), torsoB = wp(B.neck || B.body[2][0]);
    const holds = this.obstacles;
    this.safetyNow = 0;
    this.safetyFallback = 0;
    const own = (n) => { const l = this.limbs[n]; return [l.hold, l.move && l.move.hold, l.move && l.move.fromHold].filter(Boolean); };
    const armClear = (n, p) => {
      const sh = wp(B[n][0]), wr = goal[n].wrist;
      return wall.dist(p) >= ELBOW_CLEAR && segDist(p, torsoA, torsoB) >= 0.15 &&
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
      // De elleboog volgt de geplande stand (planKeys); zonder plan (bv. hangen zonder voeten) een keuze per beeld
      const kd = this.keyDir(n, S, goal[n].wrist);
      let sol = this.anat.solveArm(n, S, goal[n].wrist, GRIP_FINGERS, gripThumb(SIDE[n]), kd
        ? { l1, l2, clear: (p) => armClear(n, p), dirs: [kd] }
        : { l1, l2, clear: (p) => armClear(n, p), prev: this.swiv[n], prevAnt: this.ant[n], ...this.wantOf(n) });
      let planned = !!kd;
      // vangnet: elleboog/arm niet door de wand (zie wallSafe)
      // (anatomisch: het vangnet kiest geen elleboogstand voorbij het uiterste bereik van schouder/elleboog/hand)
      const armBeyond = (d) => beyond('arm', this.anat.solveArm(n, S, goal[n].wrist, GRIP_FINGERS, gripThumb(SIDE[n]), { l1, l2, dirs: [d], all: true })[0].angles);
      const safe = sol && this.fix.wall ? this.wallSafe(n, S, goal[n].wrist, (sol.via || sol).dir, 0.05, 0.04, dt, armBeyond) : null;
      if (safe) {
        sol = this.anat.solveArm(n, S, goal[n].wrist, GRIP_FINGERS, gripThumb(SIDE[n]), { l1, l2, clear: (p) => armClear(n, p), dirs: [safe] });
        planned = true;
        this.safetyNow++;
      }
      if (sol) this.placeArm(n, S, goal[n].wrist, sol, dt, planned);
    }

    // Benen: voet op de greep. De klimmer kijkt naar de wand, dus een knie buigt anatomisch naar de wand toe;
    // dicht bij de wand draait hij naar buiten (heup open) – juist zoveel als nodig om vrij te blijven.
    for (const n of ['lf', 'rf']) {
      const [up, low, foot, toe] = B[n];
      if (goal[n]) {
        // Knie en voet volgens het gewrichtsmodel: heup, knie (scheenbeendraaiing) en enkel binnen het menselijk
        // bereik, knie vrij van de wand, dij en scheen niet door een greep (de eigen voetgreep mag).
        const hipJ = wp(up), ankle = goal[n].ankle, [l1, l2] = this.seg[n];
        const legClear = (p) => wall.dist(p) >= KNEE_CLEAR && penetration(hipJ, p, 0.075, holds).depth < 0.015 &&
          penetration(p, ankle, 0.055, holds, own(n)).depth < 0.015;
        const toeDir = goal[n].toe.clone().sub(ankle).normalize();
        // De knie volgt de geplande stand (planKeys); zonder plan (bv. een voet die net op de wand komt na hangen) een
        // keuze per beeld (solveLeg geeft altijd een stand)
        const kd = this.keyDir(n, hipJ, ankle);
        let sol = this.anat.solveLeg(n, hipJ, ankle, toeDir, kd ? { l1, l2, clear: legClear, dirs: [kd] }
          : { l1, l2, clear: legClear, prev: this.swiv[n], prevAnt: this.ant[n], ...this.wantOf(n), pathHard: PATH_HARD });
        let planned = !!kd;
        // vangnet: dij en scheen niet door de wand (zie wallSafe)
        // (anatomisch: het vangnet kiest geen kniestand voorbij het uiterste bereik van heup/knie)
        const legBeyond = (d) => beyond('leg', this.anat.solveLeg(n, hipJ, ankle, toeDir, { l1, l2, dirs: [d], all: true })[0].angles);
        const safe = this.fix.wall ? this.wallSafe(n, hipJ, ankle, (sol.via || sol).dir, 0.075, 0.055, dt, legBeyond) : null;
        if (safe) {
          sol = this.anat.solveLeg(n, hipJ, ankle, toeDir, { l1, l2, clear: legClear, dirs: [safe] });
          planned = true;
          this.safetyNow++;
        }
        this.placeLeg(n, hipJ, ankle, sol, dt, planned);
        this.placeFoot(n, (sol.via || sol).toe, dt, !!kd);
      } else {
        keepOut(up, low, 0.12);
        keepOut(low, foot, 0.09);
        keepOut(foot, toe, 0.05);
      }
    }

    // Ruimte maken: zit er nog een lichaamsdeel in de wand, een greep of (arm) in de romp, dan leunt het
    // lichaam geleidelijk wat verder van de wand (zoals een klimmer die ruimte maakt); anders langzaam terug.
    if (this.fix.space) this.makeSpace(goal, holds, own, sharedOf, dt);

    // Hoofd: kijkt naar de greep waar een hand of voet naartoe gaat, anders naar de handen
    if (this.fix.look) this.lookAt(goal, reach, dt);

    // Handen: vastgrijpen, of open tijdens het reiken
    for (const n of ['lh', 'rh']) {
      const open = reach && reach.limb === n ? Math.sin(Math.PI * Math.min(1, reach.t * 1.2)) : 0;
      const m = this.limbs[n].move, still = m && m.t === 0 ? m.fromHold : null; // nog vast tijdens gewicht verplaatsen
      grip(B[n + 'Grip'], SIDE[n], this.limbs[n].hold || still, open, this.handWant[n]);
    }
  }

  // ---------- Nieuwe stand: houding (stance.js) + voetstand + geplande overgang ----------
  // Bij elke nieuwe stand (begin van een zet: dan liggen de grepen van alle ledematen na de zet vast) of als het heupdoel
  // > STANCE_REDECIDE verschuift (pijltjes): bekken, rug, voetstanden en knie-/elleboogrichting samen oplossen en de
  // overgang plannen (solveStanceNow), daarna per voet de gekozen voetstand bijhouden (updateFootVariants, body/feet.js).
  updateStance(holdOf, sharedOf) {
    runSync(this.updateStanceGen(holdOf, sharedOf));
  }
  *updateStanceGen(holdOf, sharedOf) {
    const refs = LIMBS.map(holdOf);
    const changed = !this.stanceRefs || refs.some((h, i) => h !== this.stanceRefs[i]);
    const moved = this.stanceHip && this.hipTarget.distanceTo(this.stanceHip) > STANCE_REDECIDE;
    if (changed || moved) {
      this.stanceRefs = refs;
      this.stanceHip = this.hipTarget.clone();
      yield* this.solveStanceNowGen(holdOf, sharedOf);
      this.updateFootVariants(holdOf, sharedOf);
    }
  }

  // ---------- Houding per stand: bekken + rug (stance.js) ----------
  // Bij een nieuwe stand: bekken, rug, voetstanden en knie-/elleboogrichting samen oplossen. Zonder voet op de wand
  // hangt het lichaam recht onder de handen (NEUTRAL(HIP_Z)).
  solveStanceNow(holdOf, sharedOf) {
    runSync(this.solveStanceNowGen(holdOf, sharedOf));
  }
  *solveStanceNowGen(holdOf, sharedOf) {
    const holds = {}, shared = {}, cur = {}, hist = {};
    for (const n of LIMBS) { holds[n] = holdOf(n); shared[n] = sharedOf(n); }
    for (const n of ['lf', 'rf']) {
      const fv = this.footVar[n];
      cur[n] = fv && fv.hold === holds[n] && fv.shared === shared[n] ? fv.to : null;
      // een voet die blijft staan: rekenen met de knie zoals hij nu staat (hij draait niet zomaar naar de andere kant)
      // (het kniegeheugen is een zachte voorkeur, geen harde regel "alleen langs een vrij pad vanaf de huidige knie": die
      // overgang plant planKeys. Hard gaf meer ingedraaide standen, geen geheugen meer botsingen tijdens zetten.)
      hist[n] = cur[n] != null ? { prev: this.swiv[n], prevAnt: this.ant[n], soft: true } : null;
    }
    // de zet die nu loopt (als die er is): bepaalt de klok van de overgang (planKeys)
    this.stanceMove = LIMBS.map((n) => this.limbs[n].move).find(Boolean) || null;
    if (!holds.lf && !holds.rf) {
      this.stance = { par: NEUTRAL(HIP_Z), feet: {}, want: {}, tech: 'hangen' };
      yield* this.planKeysGen(holds, shared);
      return;
    }
    const prev = this.stance && this.stance.tech !== 'hangen' ? this.stance.par : null;
    const techA = this.stance ? this.stance.tech : null;
    const S = { holds, shared, cur, hist, pathHard: PATH_HARD, prev, hip: this.hipTarget.clone() };
    this.stance = yield* solveStanceGen(this, S);
    if (this.stanceProbe) this.stanceProbe(S, this.stance); // metingen (tools/poseAudit.js): zelfde invoer opnieuw oplossen
    const mv = this.stanceMove, fresh = mv && mv.keyFresh;
    // (het plan dat nu loopt: elke extra poging hieronder moet daar vertrekken – planKeys leest de huidige voetstand uit
    // this.keyPlan op this.keyTau; met het plan van de vorige poging las hij diens eindstand: voet sprong 55° in één beeld)
    const kpNow = this.keyPlan;
    yield* this.planKeysGen(holds, shared);
    // Niets door de wand: stuurt het plan een knie/elleboog toch door de wand (ook na leunen en herpositioneren in planKeys), dan
    // dezelfde stand opnieuw oplossen met andere keuzes en de beste nemen (minst door de wand; eerste die vrij is wint):
    //  - de techniek van nu houden (geen wissel, bv. frontaal → links in) – dat lost het meeste op;
    //  - de staande voet die botst anders op zijn greep laten staan (tenen / binnenkant / buitenkant: de voet pivoteert tijdens de
    //    overgang, zoals een klimmer die eerst zijn voet draait en dan zijn knie laat vallen), met of zonder wissel.
    // (Alleen in de zeldzame zetten waar het plan niet vrij is: ±2% van de zetten, elk ±75 ms per poging.)
    const kp = this.keyPlan;
    if (this.fix.wall && kp && kp.wallMiss > 0 && this.stance.tech !== 'hangen') {
      const first = { stance: this.stance, kp, dip: mv && mv.dip, detour: mv && mv.detour };
      let best = first;
      const tries = [];
      const sw = techA && TECH_YAW[techA] && this.stance.tech !== techA;
      if (sw) tries.push({ yawLim: TECH_YAW[techA], why: `techniek ${techA}` });
      const L = kp.wallLeg;
      if (L && !isHand(L) && holds[L] && !shared[L] && this.footSize && (!mv || this.limbs[L].move !== mv)) {
        for (const [name, psi] of Object.entries(FOOT_VARIANTS)) {
          if (psi === this.stance.feet[L]) continue;
          tries.push({ feet: { [L]: [psi] }, why: `${L} ${name}` });
          if (sw) tries.push({ feet: { [L]: [psi] }, yawLim: TECH_YAW[techA], why: `${L} ${name} + techniek ${techA}` });
        }
      }
      for (const t of tries) {
        if (best.kp.wallMiss <= 0) break;
        this.stance = yield* solveStanceGen(this, t.feet ? { ...S, feetVars: t.feet } : S, t.yawLim ? { yawLim: t.yawLim } : {});
        if (mv) { mv.keyFresh = fresh; mv.dip = null; }
        this.keyPlan = kpNow;
        yield* this.planKeysGen(holds, shared);
        // (een poging wint alleen als ze duidelijk helpt: minstens de helft minder door de wand. Ninja seed 7 zet 14: 18,3 → 17,1 cm
        // met de voet 150° gedraaid (binnenkant → buitenkant) – het vangnet moest toch ingrijpen en de draaiende voet sprong 70°)
        // (en ze mag het plan niet onmogelijk maken: geen knie/elleboog verder voorbij het uiterste bereik dan het eerste plan, met de
        // speling TOL van de meetlat – Ninja seed 7 zet 13)
        if (this.keyPlan && this.keyPlan.wallMiss < Math.min(best.kp.wallMiss, kp.wallMiss / 2) &&
          this.keyPlan.anatMiss <= Math.max(TOL, kp.anatMiss)) {
          this.keyPlan.wallFix = `${t.why} (${kp.wallMiss}→${this.keyPlan.wallMiss} cm)`;
          best = { stance: this.stance, kp: this.keyPlan, dip: mv && mv.dip, detour: mv && mv.detour };
        }
      }
      this.stance = best.stance; this.keyPlan = best.kp;
      if (mv) { mv.dip = best.dip; mv.detour = best.detour; }
      this.keyPlan.wallTries = tries.length;
      this.keyPlan.wallMiss0 = kp.wallMiss; // (vóór de extra pogingen, voor metingen)
    }
  }

  makeSpace(goal, holds, own, sharedOf, dt) {
    const B = this.B;
    const hips = wp(B.hips), chest = wp(B.body[1][0]), neck = wp(B.neck || B.body[2][0]);
    let need = Math.max(penetration(hips, chest, 0.12, holds).depth, penetration(chest, neck, 0.11, holds).depth);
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
    // niet verder weg leunen dan de handen die vasthouden toelaten (anders zweeft de hand naast de greep); een hand die
    // onderweg is telt mee met haar nieuwe greep (anders leunt het lichaam tijdens het reiken weg en komt de hand te kort
    // aan – audit stap 3/5: Ninja seed 9 zet 2), en zolang ze nog vasthoudt (gewicht verplaatsen) ook met de oude
    let room = MAX_OUT;
    for (const n of ['lh', 'rh']) {
      const l = this.limbs[n];
      if (!goal[n] || !(l.hold || l.move)) continue;
      const sh = wp(B[n][0]), L = this.len(n) * 0.99;
      const ws = l.hold ? [goal[n].wrist] : [wristTarget(l.move.hold, SIDE[n], sharedOf(n)), ...(l.move.prep > 0 ? [goal[n].wrist] : [])];
      for (const w of ws) {
        const flat2 = (sh.x - w.x) ** 2 + (sh.y - w.y) ** 2;
        room = Math.min(room, this.bodyOut + Math.sqrt(Math.max(L * L - flat2, 0)) - (sh.z - w.z));
      }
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
    const [out, vel] = smoothDamp1(this.bodyOut, this.outVel, this.outGoal, OUT_SMOOTH, dt);
    // Zakt de grens (wat de vasthoudende handen nog reiken) sneller dan de veer volgt, dan volgt het lichaam de grens zelf,
    // met hoogstens OUT_FOLLOW m/s (geen harde sprong): anders kwam een vasthoudende hand tijdens de rust tot 3 cm te kort
    // terwijl het bekken nog draaide (audit stap 3/5: X Bot seed 7 zet 51)
    let o = Math.max(0, out), v = vel;
    if (o > Math.max(0, room)) {
      o = Math.min(o, Math.max(0, room, this.bodyOut - OUT_FOLLOW * dt));
      v = (o - this.bodyOut) / dt;
    }
    this.outVel = v;
    this.bodyOut = o;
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
    if (ang > DEG(LIM.neck.rot[0])) want.copy(wall).lerp(want, DEG(LIM.neck.rot[0]) / ang).normalize();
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

// Overgang, voetstand en ledematen: methoden van RigClimber in hun eigen bestand (src/body/)
addMethods(RigClimber, transitionMethods, feetMethods, limbMethods);
