// Klimmer met een echt (Mixamo-)personage.
// Erft alle klimregels, kracht en balans van Climber (src/climber.js); alleen het lichaam is anders:
// motion-capture animatie + IK op de grepen + grip, i.p.v. het fysische stokpoppetje.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Climber, LIMBS, isHand } from './climber.js';
import { BODIES } from './bodies.js';
import {
  wp, twoBoneIK, swingJoint, keepOut, aim, wristTarget, footTargets, findBones, grip, limitTwist,
} from './rig.js';

const ASSETS = new URL('../assets/', import.meta.url).href;
const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
const HIP_Z = 0.28;          // heupen dicht bij de wand
const LEAN_FEET = 0.2;       // bovenlijf licht naar achter met voeten op de wand
const LEAN_HANG = 0.0;       // zonder voeten recht onder de handen
const IDLE_CALM = 0.6;       // animatie dempen voor rustig hangen
const YAW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const DEG = THREE.MathUtils.degToRad;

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
    this.setBody(this.measureBody());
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
    const want = isHand(n) ? wristTarget(l.hold, SIDE[n], shared) : footTargets(l.hold, SIDE[n], shared).ankle;
    return wp(this.B[n][2]).distanceTo(want);
  }

  // Waar zitten schouder/heupgewricht echt (voor kracht en de keuze van het ledemaat)
  rootPos(name) {
    return this.ready ? wp(this.B[name][0]) : super.rootPos(name);
  }

  startMove(name, hold) {
    const res = super.startMove(name, hold);
    if (res.ok) {
      const m = this.limbs[name].move;
      m.fromIK = wp(this.B[name][2]);
      const to = isHand(name) ? wristTarget(hold) : footTargets(hold).ankle;
      m.dur = 0.5 + m.fromIK.distanceTo(to) * 0.7; // rustiger dan het stokpoppetje
    }
    return res;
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
    this.hipGoal.lerp(this.hipTarget, 1 - Math.exp(-3.5 * dt)); // gewicht verplaatst zich geleidelijk

    // Lichaam plaatsen: heupen bij de wand, bovenlijf licht gekanteld (of recht hangen zonder voeten)
    const feetOn = (this.limbs.lf.hold ? 1 : 0) + (this.limbs.rf.hold ? 1 : 0);
    this.leanNow += ((feetOn ? LEAN_FEET : LEAN_HANG) - this.leanNow) * (1 - Math.exp(-4 * dt));
    ch.quaternion.copy(YAW);
    ch.updateMatrixWorld(true);
    const s = wp(B.lh[0]).add(wp(B.rh[0])).multiplyScalar(0.5).sub(wp(B.hips));
    ch.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, this.leanNow - Math.atan2(s.z, s.y)));
    ch.updateMatrixWorld(true);
    const hp = wp(B.hips);
    ch.position.x += this.hipGoal.x - hp.x;
    ch.position.y += this.hipGoal.y - hp.y;
    ch.position.z += HIP_Z - hp.z;
    ch.updateMatrixWorld(true);
    let push = 0;
    for (const [bone, minZ] of B.body) push = Math.max(push, minZ - wp(bone).z);
    if (push > 0) { ch.position.z += push; ch.updateMatrixWorld(true); }

    // Doelen per ledemaat: op de greep, of onderweg in een boog van de wand af
    const goal = {};
    let reach = null;
    const PAIR = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };
    const holdOf = (n) => this.limbs[n].hold || (this.limbs[n].move && this.limbs[n].move.hold);
    for (const n of LIMBS) {
      const l = this.limbs[n];
      const h = holdOf(n);
      const shared = !!h && holdOf(PAIR[n]) === h; // beide handen (of voeten) op dezelfde greep
      if (l.hold) goal[n] = isHand(n) ? { wrist: wristTarget(l.hold, SIDE[n], shared) } : footTargets(l.hold, SIDE[n], shared);
      else if (l.move) {
        const m = l.move;
        const e = m.t < 0.5 ? 2 * m.t * m.t : 1 - Math.pow(-2 * m.t + 2, 2) / 2;
        const end = isHand(n) ? wristTarget(m.hold, SIDE[n], shared) : footTargets(m.hold, SIDE[n], shared).ankle;
        const p = m.fromIK.clone().lerp(end, e);
        p.z += Math.sin(Math.PI * m.t) * (isHand(n) ? 0.14 : 0.12);
        p.y += Math.sin(Math.PI * m.t) * 0.03;
        if (isHand(n)) goal[n] = { wrist: p };
        else {
          const ft = footTargets(m.hold, SIDE[n], shared);
          goal[n] = { ankle: p, toe: p.clone().add(ft.toe.sub(ft.ankle)) };
        }
        reach = { limb: n, t: m.t };
      }
    }

    // Armen; schieten ze tekort, dan schuift het lichaam mee
    for (const n of ['lh', 'rh']) if (goal[n]) twoBoneIK(...B[n], goal[n].wrist);
    const short = new THREE.Vector3();
    let cnt = 0;
    for (const n of ['lh', 'rh']) if (this.limbs[n].hold) { short.add(goal[n].wrist.clone().sub(wp(B[n][2]))); cnt++; }
    if (cnt && short.divideScalar(cnt).length() > 0.005) {
      ch.position.add(short.clampLength(0, 0.2));
      ch.updateMatrixWorld(true);
      for (const n of ['lh', 'rh']) if (goal[n]) twoBoneIK(...B[n], goal[n].wrist);
    }
    for (const n of ['lh', 'rh']) {
      if (!goal[n]) continue;
      limitTwist(B[n][0], B.bind.get(B[n][0]), DEG(70));
      twoBoneIK(...B[n], goal[n].wrist);
    }

    // Benen: voet op de greep, knie naar buiten zoveel het been gebogen is, gewrichtsgrenzen
    for (const n of ['lf', 'rf']) {
      const [up, low, foot, toe] = B[n];
      if (goal[n]) {
        twoBoneIK(up, low, foot, goal[n].ankle);
        const bend = THREE.MathUtils.clamp((0.97 - wp(up).distanceTo(wp(foot)) / this.len(n)) / 0.3, 0, 1);
        swingJoint(up, low, foot, new THREE.Vector3(SIDE[n] * 0.7, 0.2, 1), 0.7 * bend);
        limitTwist(up, B.bind.get(up), DEG(40));
        limitTwist(low, B.bind.get(low), DEG(10));
        twoBoneIK(up, low, foot, goal[n].ankle);
        aim(foot, toe, goal[n].toe.clone().sub(wp(foot)));
      } else {
        keepOut(up, low, 0.12);
        keepOut(low, foot, 0.09);
        keepOut(foot, toe, 0.05);
      }
    }

    // Handen: vastgrijpen, of open tijdens het reiken
    for (const n of ['lh', 'rh']) {
      const open = reach && reach.limb === n ? Math.sin(Math.PI * Math.min(1, reach.t * 1.2)) : 0;
      grip(B[n + 'Grip'], SIDE[n], this.limbs[n].hold, open);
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
