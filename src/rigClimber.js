// Climber with a real (Mixamo) character: loading, measuring, and putting the body on the wall every frame.
//
// Place in the chain: rules (rules.js, via Climber) → map (reach.js) → pose per stance (stance.js) → transition
// (body/transition.js) → FRAME BY FRAME (this file, with body/limbs.js and body/feet.js).
//
// Game rules, stamina and moves come from Climber (climber.js); this file shows them with the character. pose() is the
// director of one frame:
//   1. new stance? (updateStance: the holds changed or the hip target shifted) → solve the pose per stance
//      (solveStanceNow → stance.js: pelvis, spine, foot variants, knee/elbow target) and plan the transition (planKeys);
//   2. pelvis and spine on the planned curve (keyPelvis) and put the skeleton there;
//   3. target per limb: on the hold, or on its way along the planned path (minimum jerk, around holds and body);
//   4. clavicle, arms (placeArm), legs (placeLeg, placeFoot), with the planned knee/elbow position (keyDir);
//   5. head looks at the hold (lookAt); hands grip (grip in rig.js). Leaning away from the wall is in the plan (planKeys);
//      what that still misses is caught by the safety net per limb (wallSafe, step 4). (shortOff – shifting the body when the arms
//      fell short – is gone since audit step 5; makeSpace – leaning away from the wall per frame if something still collided – since
//      audit 2 step 1: measured to have no effect any more.)
// The Braced Hang animation only still gives some life to spine and neck (TORSO_NEUTRAL); falling = the drop animation.
//
// Loading: GLB/FBX, normalise bone names (findBones), measure joint axes in the T-pose (Anatomy), body measurements for the
// rules (measureBody → setBody, with the reachability map of this character), torso and foot measurements, skin with dual
// quaternions (dqs.js).
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Climber } from './climber.js';
import { LIMBS, isHand } from './rules.js';
import { BODIES, THICK, CLOTHED, CLOTHING } from './bodies.js';
import { measureThickness, deriveDims } from './thickness.js';
import { enableDQS } from './dqs.js';
import { Anatomy, LIM, FLEXIBILITY, beyond, TOL } from './anatomy.js';
import {
  wp, keepOut, wristTarget, footTargets, findBones, grip, raiseClavicle, clavRaise, clavReachQ, rotateWorld,
  gripDirs, footSize, FOOT_VARIANTS, LIMB_R,
} from './rig.js';
import { measureTorso, solveStanceGen, bodyAt, frameTurn, NEUTRAL, HIP_Z, TECH_YAW } from './stance.js';
import { SIDE, PAIR, addMethods, runSync } from './util.js';
import { wall, env, gIsDown } from './wallShape.js';
import { clearKnee, clearElbow } from './body/clear.js';
import { transitionMethods, PREP, HAND_ARC, FOOT_ARC, PATH_HARD, pathLift, mj, slerpVec, shareAt } from './body/transition.js';
import { feetMethods } from './body/feet.js';
import { limbMethods } from './body/limbs.js';
const ASSETS = new URL('../assets/', import.meta.url).href;
const TORSO_NEUTRAL = 0.85;  // how much of spine/neck comes from the neutral pose (rest: the animation, for life)
const LOOK_RATE = 6;         // how fast the head turns to a new look-at point (1/s)
const IDLE_CALM = 0.6;       // damp the animation for calm hanging
const YAW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const DEG = THREE.MathUtils.degToRad;
// Pose (pelvis, spine, foot variant, knee/elbow target) is solved per stance (stance.js), not per frame.
const PREP_SLOW = 2;         // jam attempt "slower": the weight shift takes this many times as long (solveStanceNowGen)
const STANCE_REDECIDE = 0.1; // m: solve again within the same stance if the hip target shifted this much (arrows)
const fbxLoader = new FBXLoader();
const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

export class RigClimber extends Climber {
  constructor(scene, file) {
    super(scene);
    this.scene = scene;
    this.ready = false;
    this.fallVel = 0;
    // Separate body rules (on/off to be able to measure before/after with tools/poseAudit.js). The main path is always on:
    // pose per stance (stance.js: pelvis, spine, foot variant, knee/elbow) and planned transitions (planKeys).
    // clav: clavicle goes up/forward too; dqs: skin with dual quaternions; torso: spine/neck active instead of the limp
    // animation; look: head looks at the hold.
    // (Nothing through the wall – repositioning in planKeys, keeping the technique if a switch sends the knee through the wall
    // (solveStanceNow) and the per-frame safety net (wallSafe in body/limbs.js) – is always on, without a switch.)
    this.fix = { clav: true, dqs: true, torso: true, look: true };
    this.safeOn = {};      // per-limb safety net active (wallSafe)
    this.safetyNow = 0;    // how many limbs the safety net corrected this frame (pose audit)
    this.safetyFallback = 0; // of which without a pose that is both free and within the human range (wallSafe)
    this.keyPlan = null;   // planned transition (planKeys)
    // At most this many extra wall attempts for one new stance (solveStanceNowGen); after that the best so far wins and the
    // per-frame safety net catches the rest. A NUMBER OF ATTEMPTS, not a clock time: with a clock the choice depended on the speed of
    // the computer and on a hidden/throttled tab (Gemini review §1.4). 60 ≈ the former 10 s on the development PC (step 0a, 2026-12-18:
    // one attempt p50 84 ms / p90 163 ms / max 248 ms → 10 s / p90 ≈ 60); the list holds at most 9 attempts, so 60 is a guard only.
    // Can be set with ?tries= (number) to try on a phone.
    this.wallTryLimit = 60;
    // Evaluations per technique for the stance search (stance.js solveStanceGen). Default 45; Infinity = until converged
    // (hall step b0: moves every stance, not yet the default). Can be set in the debug screen or with ?search= (0 = until done).
    this.stanceBudget = 45;
    this.wait = { last: 0, max: 0, n: 0 }; // how long the body was "thinking" before it could go on (ms, clock; debug screen)
    this.keyTau = 0;       // time within that transition (s)
    this.lastAxis = {};    // line joint → wrist/ankle of the previous frame (with this.swiv)
    this.gripOri = {};     // pose (world) of a hand on its hold: { hold, fingers, thumb } (placeArm)
    this.handWorld = {};   // hand pose (world) of the previous frame
    this.stance = null;  // pose of the current stance (solveStance): par, foot variants, knee/elbow targets
    this.pel = null;     // pelvis/spine as they are now (smoothly towards stance.par)
    this.footVar = {};   // foot variant per foot: { hold, shared, from, to (psi in degrees), t (0..1 turning) }
    this.stanceRefs = null; // holds (or destinations) of the 4 limbs at the last foot choice
    this.swiv = {}; // previous direction of elbow/knee (for smooth transitions)
    this.krot = {}; // previous rotation of the shin (degrees)
    this.toePrev = {}; // previous toe direction
    this.flatPrev = {}; // previous direction of a steeply set foot in the wall plane
    this.footPrev = {}; // previous toe direction within the ankle range
    this.ant = {};  // previous front of upper arm/thigh (rotation about its own axis)
    this.handPrev = {}; // previous hand pose (fingers, thumb side)
    this.obstacles = [];  // holds of the wall (set by main.js), so as not to go through them
    this.loading = this.loadCharacter(file).catch((e) => { this.loadError = e.message; console.error(e); });
  }

  // (do not call it "load": Climber already uses this.load for the load in the stamina system)
  async loadCharacter(file) {
    const character = file.endsWith('.glb')
      ? (await gltfLoader.loadAsync(ASSETS + 'models/' + encodeURIComponent(file))).scene
      : await fbxLoader.loadAsync(ASSETS + 'mixamo/' + encodeURIComponent(file));
    // normalise prefixes ("mixamorig2Hips" → "mixamorigHips")
    character.traverse((o) => {
      o.name = o.name.replace(/^mixamorig\d*:?/, 'mixamorig');
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; }
    });
    character.scale.setScalar(0.01);
    character.quaternion.copy(YAW);
    this.homePos = character.position.clone(); // position as loaded (reset puts it back, see there)
    this.scene.add(character);
    this.character = character;
    this.B = findBones(character);
    // look direction of the head in its own axes (the character faces the wall at rest, −z)
    character.updateMatrixWorld(true);
    this.headFwd = this.B.head && new THREE.Vector3(0, 0, -1).applyQuaternion(this.B.head.getWorldQuaternion(new THREE.Quaternion()).invert());
    this.anat = new Anatomy(character, this.B); // measure joint axes in the T-pose (see anatomy.js)
    // flexibility: choice in the menu (main.js sets this.flexibility), otherwise that of the character (FLEXIBILITY), otherwise 1 = norm
    this.anat.flexibility = this.flexibility ?? FLEXIBILITY[file] ?? 1;
    this.footSize = footSize(this.B); // foot measurements (ankle → ball, width) for the foot variants, in the T-pose
    this.torsoModel = measureTorso(this.B, this.anat); // torso (hip/shoulder joints, spine chain) for stance.js
    // Thicknesses of torso, arms, legs (thickness.js, in the T-pose) → all distances to the wall (dims): sausages (B.R), torso/chest/
    // head to the wall (B.body), knee/elbow clear (clear.js), safety net (wallSafe). The rules compute with bodies.js THICK.
    // Used: the table (bodies.js THICK: the rules already compute with it, even before the character has loaded); measuring here
    // only checks whether the model still matches. Unknown model: the measurement itself.
    const measured = measureThickness(character, this.B), knownT = THICK[file];
    this.thick = knownT || measured;
    this.dims = deriveDims(this.thick);
    this.B.R = this.dims.seg;
    this.B.body = [[this.B.body[0][0], this.dims.minZ.hips], [this.B.body[1][0], this.dims.minZ.chest], [this.B.body[2][0], this.dims.minZ.head]];
    const off = (a, b) => [a].flat().some((x, i) => Math.abs(x - [b].flat()[i]) > 0.002);
    const skip = CLOTHING ? {} : CLOTHED[file] || {}; // (without clothing: those parts come from another character)
    if (knownT && Object.keys(measured).some((k) => !skip[k] && off(knownT[k], measured[k]))) {
      console.warn(`Thicknesses of ${file} differ from bodies.js THICK – update the table`, measured);
    }
    this.dqs = enableDQS(character); // skin without folds at shoulder/hip (see dqs.js)
    const body = this.measureBody();
    body.key = file; // reachability map of this character (reach.js): the game rules compute with its body
    this.setBody(body);
    // The wall check computes with the measurements from bodies.js: warn if the model no longer matches them
    const known = BODIES[file];
    if (known && Math.abs(known.len.lh - this.body.len.lh) + Math.abs(known.off.rh.y - this.body.off.rh.y) > 0.01) {
      console.warn(`Body measurements of ${file} differ from bodies.js – update the table`, this.body);
    }

    this.mixer = new THREE.AnimationMixer(character);
    const clipOf = async (f) => {
      const clip = (await fbxLoader.loadAsync(ASSETS + 'mixamo/' + encodeURIComponent(f))).animations[0];
      clip.tracks = clip.tracks.filter((t) => !/Hips\.position$/.test(t.name)); // no root motion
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

  // Body measurements from the skeleton (in the T-pose): shoulder/hip joint relative to the hip bone, arm/leg length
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
    // length of upper arm/forearm and thigh/shin (for placing elbow and knee)
    this.seg = Object.fromEntries(LIMBS.map((n) => [n, [wp(B[n][0]).distanceTo(wp(B[n][1])), wp(B[n][1]).distanceTo(wp(B[n][2]))]]));
    for (const [l, r] of [['lh', 'rh'], ['lf', 'rf']]) {
      const half = (Math.abs(off[l].x) + Math.abs(off[r].x)) / 2;
      off[l].x = -half; off[r].x = half;
      off[l].y = off[r].y = (off[l].y + off[r].y) / 2;
      len[l] = len[r] = (len[l] + len[r]) / 2;
    }
    this.standHipY = hips.y - this.character.position.y; // hip height when the character stands
    return { off, len };
  }

  reset(start) {
    if (!this.ready) { this.pendingStart = start; return; }
    this.frameJob = null; // (a frame that was still computing: gone)
    super.reset(start);
    // Character back to its position from after loading. pose() ADJUSTS the character every frame (position += target − hip bone),
    // so the new position depends in the last decimal on the previous one; without this a used character was ±1e-16 m
    // off a freshly loaded one after reset and then moved slightly differently (audit 2, T1: Sophie seed 7 different trace). Also after
    // a fall (fallPose moves the character). The bones themselves need not go back: animation and pose() set them again.
    this.character.position.copy(this.homePos);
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
    this.com.copy(this.hip).add(this.comOffset());
    this.comVel.set(0, 0, 0);
  }

  // G: centre of mass ≈ 12 cm above the hip bone (relative to gravity; step b: from the body parts)
  comOffset() { return gIsDown() ? new THREE.Vector3(0, 0.12, 0) : env.g.clone().multiplyScalar(-0.12); }

  // How far is the character's wrist/ankle from where it belongs on the hold? (test measure: realism)
  limbError(n) {
    const l = this.limbs[n];
    if (!this.ready || !l.hold) return 0;
    const shared = this.limbs[PAIR[n]].hold === l.hold;
    const want = isHand(n) ? wristTarget(l.hold, SIDE[n], shared) : footTargets(l.hold, SIDE[n], shared, this.footPsi(n), this.footSize).ankle;
    return wp(this.B[n][2]).distanceTo(want);
  }

  // Where the shoulder/hip joint really is (for stamina and the choice of the limb)
  rootPos(name) {
    return this.ready ? wp(this.B[name][0]) : super.rootPos(name);
  }

  startMove(name, hold) {
    this.finishFrame(); // (if a frame is still computing a new stance: finish that frame first, as before)
    const fromHold = this.limbs[name].hold;
    const res = super.startMove(name, hold);
    if (res.ok) {
      const m = this.limbs[name].move;
      m.fromIK = wp(this.B[name][2]);
      m.fromHold = fromHold;
      const to = isHand(name) ? wristTarget(hold) : footTargets(hold).ankle;
      m.dur = 0.5 + m.fromIK.distanceTo(to) * 0.7; // calmer than the stick figure (same time as in beta.js)
      // First the weight shift (hand/foot still holds on, the head already looks), only then the reach.
      // Together as long as before, so that the stamina use (and the wall check) does not change.
      m.prep = PREP * m.dur;
      m.prep0 = m.prep;
      m.keyFresh = true; // (planKeys: this move determines the clock of the transition)
      m.motion = m.dur - m.prep;
      // path around other holds (away from the wall where the straight path passes too close to a hold)
      const pts = isHand(name) ? [[new THREE.Vector3(), 0.05]]
        : [[new THREE.Vector3(), 0.05], [footTargets(hold).toe.sub(footTargets(hold).ankle), 0.03]];
      m.lift = pathLift(m.fromIK, to, this.obstacles, [fromHold, hold], pts, isHand(name) ? HAND_ARC : FOOT_ARC, this.standF);
    }
    return res;
  }

  // During the "weight shift" the move is still standing still (m.t stays 0); after that the reach takes m.motion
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

  // One frame. budget (ms, audit step 6 – stutter): a new stance (pose B, A', paths, extra wall attempts: 50–300 ms
  // on a laptop) is computed in pieces, at most `budget` ms per call. If it is not done, the body stays
  // put this frame (nothing has changed on the bones yet) and the next call continues computing; the dt of those intermediate
  // calls does not count (the body "thinks" for a moment, the move starts a few frames later). Same computation and the same
  // numbers as in one go: the trace of the regression test stays bit-identical. Default Infinity = everything in one call
  // (test tools); the game (main.js) passes a budget. frameJob = the frame that is still running.
  update(dt, input, budget = Infinity) {
    if (!this.frameJob) {
      if (!(dt > 0) || !this.ready) return;
      this.frameJob = this.frame(dt, input);
      this.jobT0 = performance.now(); this.jobCalls = 0;
    }
    this.jobCalls++;
    const end = budget === Infinity ? Infinity : performance.now() + budget;
    for (;;) {
      if (this.frameJob.next().done) {
        this.frameJob = null;
        if (this.jobCalls > 1) { // spread over several frames: the body stood still for that long
          const w = this.wait; w.last = performance.now() - this.jobT0; w.max = Math.max(w.max, w.last); w.n++;
        }
        return;
      }
      if (end !== Infinity && performance.now() >= end) return;
    }
  }

  // If a frame is still computing (update with budget), finish that frame now (e.g. before a new move)
  finishFrame() {
    if (this.frameJob) { runSync(this.frameJob); this.frameJob = null; }
  }

  *frame(dt, input) {
    this.frameDt = dt; // (planKeys: a transition that is replanned in the middle of a move already counts this frame - KeyPlanning.moveU)
    this.dqs.on = this.fix.dqs;
    if (this.state === 'climbing') this.updatePlan(dt, input);
    const falling = this.state === 'falling' || this.state === 'fallen';
    // new stance: the only heavy work, BEFORE the animation changes the bones (it computes with numbers, not with the bones:
    // so the body stays unchanged on screen while it computes). After that pose() no longer finds a new stance.
    if (!falling) yield* this.stanceJob();
    this.mixer.update(dt);
    if (falling) this.fallPose(dt);
    else this.pose(dt);
    this.updateDerivedRig(dt);
    if (this.state === 'climbing') this.updateStamina(dt);
    this.updateMarker();
  }

  // holds per limb as pose() uses them: attached, or the hold it is going to
  holdOf(n) { return this.limbs[n].hold || (this.limbs[n].move && this.limbs[n].move.hold); }
  sharedOf(n) { const h = this.holdOf(n); return !!h && this.holdOf(PAIR[n]) === h; } // same hold (matching)
  *stanceJob() {
    yield* this.updateStanceGen((n) => this.holdOf(n), (n) => this.sharedOf(n));
  }

  // ---------- Pose on the wall ----------
  pose(dt) {
    const B = this.B, ch = this.character;
    const holdOf = (n) => this.holdOf(n), sharedOf = (n) => this.sharedOf(n);
    // Pose per stance (stance.js): pelvis, spine and foot variant together, before the body is placed; for a new
    // stance also the transition towards it (planKeys). (Within update() already done in frame(), possibly spread over frames:
    // then this finds nothing new.)
    this.updateStance(holdOf, sharedOf);

    // Active upper body: pelvis, spine and neck largely in the neutral (straight) pose instead of the limp
    // hanging animation (hollow back, head back = "sagging as if there are no muscles in it").
    if (this.fix.torso) for (const [bone, rest] of B.torso) bone.quaternion.slerp(rest, TORSO_NEUTRAL);

    // Place the body: pelvis exactly as planned (hip bone x, y, distance to the wall; turn, tilt,
    // fore-aft), then the chest relative to the pelvis, divided equally over the spine bones (the rotation of the chest is
    // then exactly that of the solution)
    ch.quaternion.copy(YAW);
    ch.updateMatrixWorld(true);
    // (pelvis parameters p in the stance frame; bodyAt gives the axes in the world)
    const F = this.standF, p = this.keyPelvis(dt), body = bodyAt(this.torsoModel, new THREE.Vector3(), p, F);
    ch.quaternion.premultiply(frameTurn(this.anat.axes(B.hips), body.P));
    ch.updateMatrixWorld(true);
    const chain = this.torsoModel.chain;
    const part = new THREE.Quaternion().slerp(frameTurn(this.anat.axes(this.anat.chest), body.T), 1 / chain.length);
    for (const bone of chain) rotateWorld(bone, part);
    const { x: px, y: py, z: pz } = F.arrToWorld(p);
    ch.updateMatrixWorld(true);
    const hp = wp(B.hips);
    ch.position.x += px - hp.x;
    ch.position.y += py - hp.y;
    ch.position.z += pz - hp.z;
    ch.updateMatrixWorld(true);
    // Torso/chest/head not closer to the wall than B.body allows: stance.js keeps that distance (MIN_Z) in the stances themselves,
    // but in the middle of a transition (keyPelvis between the key poses) the chest or head can get just under it. Measured
    // (audit 2 step 1, full regression test, ±122,000 frames, without makeSpace): 23 frames, at most 1.1 cm – X Bot 15
    // (head at 'left in', chest at frontal), Erika 7 (chest), Sophie 1. Small but not zero: stays.
    let push = 0;
    for (const [bone, minZ] of B.body) push = Math.max(push, minZ - wall.dist(wp(bone)));
    if (push > 0) { ch.position.addScaledVector(wall.normal(wp(B.hips)), push); ch.updateMatrixWorld(true); }
    this.pushNow = Math.max(0, push); // (safety net counted in the pose audit: m)
    this.clavNow = 0; this.steepNow = 0;

    // Targets per limb: on the hold, or on its way in an arc away from the wall
    const goal = {};
    let reach = null;
    const feetAt = (n, hold, shared) => footTargets(hold, SIDE[n], shared, this.footPsi(n), this.footSize);
    for (const n of LIMBS) {
      const l = this.limbs[n];
      const shared = sharedOf(n); // both hands (or feet) on the same hold
      // (holding hand: making room when matching, in step with the reaching hand, body/transition.js shareAt)
      // (standing foot likewise: body/transition.js geo)
      const pm = this.limbs[PAIR[n]].move, sh = pm ? shareAt(l.hold, pm, pm.t, shared) : shared;
      if (l.hold) goal[n] = isHand(n) ? { wrist: wristTarget(l.hold, SIDE[n], sh) } : feetAt(n, l.hold, sh);
      else if (l.move) {
        const m = l.move;
        // wrist/ankle along the path of the move (body/transition.js movePath: minimum jerk, around holds and body)
        const p = this.movePath(n, m, m.t, shared);
        if (isHand(n)) goal[n] = { wrist: p };
        else {
          const ft = feetAt(n, m.hold, shared);
          let tv = ft.toe.sub(ft.ankle);
          // the foot turns smoothly on the way from its old to its new variant (not already at departure)
          if (m.toeFrom) tv = slerpVec(m.toeFrom, tv, mj(m.t));
          goal[n] = { ankle: p, toe: p.clone().add(tv) };
        }
        reach = { limb: n, t: m.t };
      }
    }

    // Clavicles: from rest, and up too when the arm has to go above the shoulder (otherwise "weird shoulders"). The angle follows from the
    // shoulder with the clavicle at rest (rig.js clavRaise – as the plan predicts it, transition.js geo), not from the pose
    // that the animation or the previous frame left behind.
    if (this.fix.clav) {
      for (const n of ['lh', 'rh']) {
        const clav = B.clav[n];
        if (!clav) continue;
        raiseClavicle(clav, B.bind.get(clav), 0);
        const raise = goal[n] ? clavRaise(wp(B[n][0]), goal[n].wrist, F) : 0;
        raiseClavicle(clav, B.bind.get(clav), raise, F.v);
      }
    }

    // Torso as a line hip→neck (thickness ±0.12 m): arms may not go through it, nor through holds
    const torsoA = wp(B.hips), torsoB = wp(B.neck || B.body[2][0]);
    const holds = this.obstacles;
    this.safetyNow = 0;
    this.safetyFallback = 0;
    const own = (n) => { const l = this.limbs[n]; return [l.hold, l.move && l.move.hold, l.move && l.move.fromHold].filter(Boolean); };
    // If a straight arm just does not reach the hold, the shoulder blade goes along (protraction/elevation): the
    // clavicle rotates the shoulder at most 5 cm (and 20°) towards the hold, like a real climber (rig.js clavReachQ).
    if (this.fix.clav) {
      for (const n of ['lh', 'rh']) {
        const clav = B.clav[n];
        if (!clav || !goal[n]) continue;
        const [l1, l2] = this.seg[n], S0 = wp(B[n][0]);
        const q = clavReachQ(wp(clav), S0, goal[n].wrist, l1 + l2);
        if (q) rotateWorld(clav, q);
        this.clavNow = Math.max(this.clavNow, wp(B[n][0]).distanceTo(S0)); // (safety net counted in the pose audit: m)
      }
    }
    this.handWant = {};
    for (const n of ['lh', 'rh']) {
      if (!goal[n]) continue;
      // Elbow according to the joint model (anatomy.js): the position with the least uncomfortable shoulder rotation,
      // forearm and wrist (hand on the hold), preferably low, without touching wall, torso or hold.
      const S = wp(B[n][0]), [l1, l2] = this.seg[n];
      // (elbow clear: wall, torso, holds – body/clear.js)
      const armClear = clearElbow(torsoA, torsoB, { S, W: goal[n].wrist, holds, own: own(n) }, this.dims);
      // The elbow follows the planned position (planKeys); without a plan (e.g. hanging without feet) a choice per frame
      const kd = this.keyDir(n, S, goal[n].wrist);
      const gd = gripDirs(this.holdOf(n), SIDE[n], F); // fingers/thumb in the hold frame
      let sol = this.anat.solveArm(n, S, goal[n].wrist, gd.fingers, gd.thumb, kd
        ? { l1, l2, clear: armClear, dirs: [kd] }
        : { l1, l2, clear: armClear, prev: this.swiv[n], prevAnt: this.ant[n], ...this.wantOf(n) });
      let planned = !!kd;
      // safety net: elbow/arm not through the wall (see wallSafe)
      // (anatomical: the safety net does not pick an elbow position beyond the extreme range of shoulder/elbow/hand)
      const armBeyond = (d) => beyond('arm', this.anat.solveArm(n, S, goal[n].wrist, gd.fingers, gd.thumb, { l1, l2, dirs: [d], all: true })[0].angles);
      const safe = sol ? this.wallSafe(n, S, goal[n].wrist, (sol.via || sol).dir, ...this.dims.limb.arm, dt, armBeyond) : null;
      if (safe) {
        sol = this.anat.solveArm(n, S, goal[n].wrist, gd.fingers, gd.thumb, { l1, l2, clear: armClear, dirs: [safe] });
        planned = true;
        this.safetyNow++;
      }
      if (sol) this.placeArm(n, S, goal[n].wrist, sol, dt, planned);
    }

    // Legs: foot on the hold. The climber faces the wall, so anatomically a knee bends towards the wall;
    // close to the wall it turns outward (hip open) – just as much as needed to stay clear.
    for (const n of ['lf', 'rf']) {
      const [up, low, foot, toe] = B[n];
      if (goal[n]) {
        // Knee and foot according to the joint model: hip, knee (shin rotation) and ankle within the human
        // range, knee clear of the wall, thigh and shin not through a hold (the own foot hold is allowed).
        const hipJ = wp(up), ankle = goal[n].ankle, [l1, l2] = this.seg[n];
        const legClear = clearKnee(hipJ, ankle, holds, own(n), this.dims);
        const toeDir = goal[n].toe.clone().sub(ankle).normalize();
        // The knee follows the planned position (planKeys); without a plan (e.g. a foot that just comes onto the wall after hanging) a
        // choice per frame (solveLeg always returns a position)
        const kd = this.keyDir(n, hipJ, ankle);
        let sol = this.anat.solveLeg(n, hipJ, ankle, toeDir, kd ? { l1, l2, clear: legClear, dirs: [kd] }
          : { l1, l2, clear: legClear, prev: this.swiv[n], prevAnt: this.ant[n], ...this.wantOf(n), pathHard: PATH_HARD });
        let planned = !!kd;
        // safety net: thigh and shin not through the wall (see wallSafe)
        // (anatomical: the safety net does not pick a knee position beyond the extreme range of hip/knee)
        const legBeyond = (d) => beyond('leg', this.anat.solveLeg(n, hipJ, ankle, toeDir, { l1, l2, dirs: [d], all: true })[0].angles);
        const safe = this.wallSafe(n, hipJ, ankle, (sol.via || sol).dir, ...this.dims.limb.leg, dt, legBeyond);
        if (safe) {
          sol = this.anat.solveLeg(n, hipJ, ankle, toeDir, { l1, l2, clear: legClear, dirs: [safe] });
          planned = true;
          this.safetyNow++;
        }
        this.placeLeg(n, hipJ, ankle, sol, dt, planned);
        this.placeFoot(n, (sol.via || sol).toe, dt, !!kd);
      } else {
        keepOut(up, low, 0.12, F);
        keepOut(low, foot, 0.09, F);
        keepOut(foot, toe, 0.05, F);
      }
    }

    // Head: looks at the hold a hand or foot is going to, otherwise at the hands
    if (this.fix.look) this.lookAt(goal, reach, dt);

    // Hands: grip, or open while reaching
    for (const n of ['lh', 'rh']) {
      const open = reach && reach.limb === n ? Math.sin(Math.PI * Math.min(1, reach.t * 1.2)) : 0;
      const m = this.limbs[n].move, still = m && m.t === 0 ? m.fromHold : null; // still holding on during the weight shift
      grip(B[n + 'Grip'], SIDE[n], this.limbs[n].hold || still, open, this.handWant[n], F);
    }
  }

  // ---------- New stance: pose (stance.js) + foot variant + planned transition ----------
  // At every new stance (start of a move: then the holds of all limbs after the move are fixed) or if the hip target
  // shifts > STANCE_REDECIDE (arrows): solve pelvis, spine, foot variants and knee/elbow direction together and plan the
  // transition (solveStanceNow), then keep track of the chosen foot variant per foot (updateFootVariants, body/feet.js).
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

  // ---------- Pose per stance: pelvis + spine (stance.js) ----------
  // At a new stance: solve pelvis, spine, foot variants and knee/elbow direction together. Without a foot on the wall
  // the body hangs straight under the hands (NEUTRAL(HIP_Z)).
  solveStanceNow(holdOf, sharedOf) {
    runSync(this.solveStanceNowGen(holdOf, sharedOf));
  }
  *solveStanceNowGen(holdOf, sharedOf) {
    const holds = {}, shared = {}, cur = {}, hist = {};
    for (const n of LIMBS) { holds[n] = holdOf(n); shared[n] = sharedOf(n); }
    for (const n of ['lf', 'rf']) {
      const fv = this.footVar[n];
      cur[n] = fv && fv.hold === holds[n] && fv.shared === shared[n] ? fv.to : null;
      // a foot that stays put: compute with the knee as it is now (it does not just turn to the other side)
      // (the knee memory is a soft preference, not a hard rule "only along a free path from the current knee": that
      // transition is planned by planKeys. Hard gave more turned-in stances, no memory gave more collisions during moves.)
      hist[n] = cur[n] != null ? { prev: this.swiv[n], prevAnt: this.ant[n], soft: true } : null;
    }
    // the move that is running now (if there is one): determines the clock of the transition (planKeys)
    this.stanceMove = LIMBS.map((n) => this.limbs[n].move).find(Boolean) || null;
    if (!holds.lf && !holds.rf) {
      this.stance = { par: NEUTRAL(HIP_Z), feet: {}, want: {}, tech: 'hanging' };
      yield* this.planKeysGen(holds, shared);
      return;
    }
    const prev = this.stance && this.stance.tech !== 'hanging' ? this.stance.par : null;
    const techA = this.stance ? this.stance.tech : null;
    const S = { holds, shared, cur, hist, pathHard: PATH_HARD, prev, hip: this.hipTarget.clone() };
    this.stance = yield* solveStanceGen(this, S);
    if (this.stanceProbe) this.stanceProbe(S, this.stance); // measurements (tools/poseAudit.js): solve the same input again
    const mv = this.stanceMove, fresh = mv && mv.keyFresh;
    // (the plan that is running now: every extra attempt below must depart from it – planKeys reads the current foot variant from
    // this.keyPlan at this.keyTau; with the plan of the previous attempt it read that one's end pose: foot jumped 55° in one frame)
    const kpNow = this.keyPlan;
    yield* this.planKeysGen(holds, shared);
    // Nothing through the wall: if the plan still sends a knee/elbow through the wall (also after leaning and repositioning in planKeys), or
    // beyond the extreme range (anatMiss > TOL: where the knee path found no possible way – Erika seed 7 move 38, hip 72° beyond
    // the extreme during a technique switch), then solve the same stance again with other choices and take the best (the first
    // that is free and possible wins):
    //  - keep the current technique (no switch, e.g. frontal → left in) – that solves most;
    //  - leave the standing foot that collides differently on its hold (toes / inside edge / outside edge: the foot pivots during the
    //    transition, like a climber who first turns the foot and then drops the knee), with or without a switch.
    // (Only in the rare moves where the plan is not free: ±2% of the moves, each ±75 ms per attempt.)
    const kp = this.keyPlan;
    const over = (k) => Math.max(0, k.anatMiss - TOL); // degrees beyond the extreme, outside the measurement error
    if (kp && (kp.wallMiss > 0 || over(kp) > 0 || kp.jam > 0) && this.stance.tech !== 'hanging') {
      // (clock of the move: weight shift prep/prep0, reach motion; the attempts "slower" and "without A'" change it)
      const timing = () => mv && { prep: mv.prep, prep0: mv.prep0, motion: mv.motion, dur: mv.dur };
      const first = { stance: this.stance, kp, dip: mv && mv.dip, detour: mv && mv.detour, time: timing() };
      let best = first;
      const tries = [];
      const sw = techA && TECH_YAW[techA] && this.stance.tech !== techA;
      if (sw) tries.push({ yawLim: TECH_YAW[techA], why: `technique ${techA}` });
      // - jam (knee path without a continuous free way: the knee of a leg must go through or past a position that is not possible, or faster
      //   than KEY_RATE, to the other side): stance B with the knee of that leg (standing or free) on the side where it is now
      //   (knee memory as a hard preference, choose in anatomy.js: the closest knee, with its cost if it is not free there – this way
      //   the solver looks for a pelvis in which that side stays free) – with or without a technique switch.
      const KL = kp.jamLeg;
      if (KL && holds[KL] && this.swiv[KL]) {
        const hard = { ...hist, [KL]: { prev: this.swiv[KL], prevAnt: this.ant[KL], soft: false, keep: this.swiv[KL] } };
        tries.push({ hist: hard, why: `${KL} knee on its side` });
        if (sw) tries.push({ hist: hard, yawLim: TECH_YAW[techA], why: `${KL} knee on its side + technique ${techA}` });
      }
      const L = kp.wallMiss > 0 ? kp.wallLeg : kp.anatLeg;
      if (L && !isHand(L) && holds[L] && !shared[L] && this.footSize && (!mv || this.limbs[L].move !== mv)) {
        for (const [name, psi] of Object.entries(FOOT_VARIANTS)) {
          if (psi === this.stance.feet[L]) continue;
          tries.push({ feet: { [L]: [psi] }, why: `${L} ${name}` });
          if (sw) tries.push({ feet: { [L]: [psi] }, yawLim: TECH_YAW[techA], why: `${L} ${name} + technique ${techA}` });
        }
      }
      // The same stance B, a different transition (at the back: only if the other attempts do not solve it):
      // - too fast (jamBig: a knee/elbow has to turn further in one step than KEY_RATE allows): shift the weight more slowly
      //   – the body waits for the knee/elbow. Ninja seed 5 move 5: a standing arm folds during the weight shift (0.19 s)
      //   while its elbow points at the wall; turning away needs 60° in 0.15 s (KEY_RATE: 54°), so it jumped 39° in one frame.
      // - jam before or at A' (the intermediate pose of the weight shift): without A', the weight straight to B. A' must let the
      //   free limb reach its new hold; when matching on the hold of the standing foot that puts the pelvis above that
      //   foot in a high step in which the knee has less than one position (10°) of room between the wall and the extreme range, and the
      //   hands do not reach further to lean (Ninja seed 8 move 35: thigh 4.8 cm through the wall, safety net).
      // Only for a fresh move (the weight shift is still running). "Without A'" only for a real jam (the first plan goes through
      // the wall, beyond the extreme or with a step that is too large): without A' the body does not first shift its weight to the standing
      // foot/hand, which looks worse than a light jam (X Bot seed 7 move 35: jam 1, otherwise free – with A' the move looked better).
      const prep0 = fresh && mv.prep > 0 ? mv.prep0 : 0;
      const severe = kp.wallMiss > 0 || over(kp) > 0 || kp.jamBig > 0;
      if (kp.jamBig > 0 && prep0) tries.push({ slow: PREP_SLOW, why: 'slower' });
      if (severe && kp.jamT <= kp.T1m + 1e-6 && kp.A1 && prep0) tries.push({ noA1: true, why: "without A'" });
      const tStart = performance.now();
      let done = 0, stopped = false;
      for (const t of tries) {
        if (best.kp.wallMiss <= 0 && over(best.kp) <= 0 && !(best.kp.jam > 0)) break;
        if (done >= this.wallTryLimit) { stopped = true; break; }
        done++;
        // (slower: same stance, the weight shift takes t.slow times as long; the clock of the move just keeps running)
        // (without A': there is no intermediate pose to go to, so no waiting phase either – the free limb departs now and reaches
        // in the rest of the move's time (same total duration), while the hip moves along right away. With the waiting phase the body
        // stood still for a quarter of the move and then suddenly came up: X Bot seed 7 move 35)
        if (prep0) {
          const T0 = first.time, e = T0.prep0 - T0.prep, f = t.slow || 1; // e = already elapsed
          Object.assign(mv, t.noA1 ? { prep0: e, prep: 0, motion: T0.motion + T0.prep, dur: T0.motion + T0.prep }
            : { prep0: T0.prep0 * f, prep: T0.prep0 * f - e, motion: T0.motion, dur: T0.dur });
        }
        this.keyNoA1 = !!t.noA1;
        this.stance = t.slow || t.noA1 ? first.stance : yield* solveStanceGen(this, { ...S, ...(t.feet ? { feetVars: t.feet } : {}), ...(t.hist ? { hist: t.hist } : {}) }, t.yawLim ? { yawLim: t.yawLim } : {});
        if (mv) { mv.keyFresh = fresh; mv.dip = null; }
        this.keyPlan = kpNow;
        yield* this.planKeysGen(holds, shared);
        this.keyNoA1 = false;
        // (an attempt only wins if it clearly helps: at least half less through the wall. Ninja seed 7 move 14: 18.3 → 17.1 cm
        // with the foot turned 150° (inside → outside edge) – the safety net had to step in anyway and the turning foot jumped 70°)
        // (and it may not make the plan impossible: no knee/elbow further beyond the extreme range than the first plan, with the
        // TOL slack of the pose audit – Ninja seed 7 move 13)
        // Same rule the other way round for a plan beyond the extreme: at least half less beyond (outside TOL), and not more
        // through the wall than the first plan.
        const k = this.keyPlan;
        if (k) k.tryWhy = t.why; // (measurements)
        const wallWin = k && k.wallMiss < Math.min(best.kp.wallMiss, kp.wallMiss / 2) && k.anatMiss <= Math.max(TOL, kp.anatMiss);
        const anatWin = k && over(k) < Math.min(over(best.kp), over(kp) / 2) && k.wallMiss <= Math.min(best.kp.wallMiss, kp.wallMiss);
        // Jam: fewer time points without a continuous free way, and not more through the wall or beyond the extreme than the first
        // plan. If the first plan was only lightly jammed (not through the wall, not beyond the extreme, no step too large), the
        // attempt may not make anything worse, not even within the TOL slack: otherwise it moved a knee that did nothing wrong to a side
        // that the next move squeezes shut (Megan seed 7 move 87 → 88).
        const jamWin = k && k.jam < best.kp.jam && k.wallMiss <= kp.wallMiss && (severe ? over(k) <= over(kp) : k.anatMiss <= kp.anatMiss) &&
          k.armShort <= Math.max(0, kp.armShort) + 0.1; // (hands not shorter: transition.js measurePlan armShort)
        if (wallWin || anatWin || jamWin) {
          k.wallFix = wallWin ? `${t.why} (${kp.wallMiss}→${k.wallMiss} cm)` : anatWin ? `${t.why} (${kp.anatMiss}°→${k.anatMiss}°)` : `${t.why} (jam ${kp.jam}→${k.jam})`;
          best = { stance: this.stance, kp: this.keyPlan, dip: mv && mv.dip, detour: mv && mv.detour, time: timing() };
        }
      }
      this.stance = best.stance; this.keyPlan = best.kp;
      if (mv) { mv.dip = best.dip; mv.detour = best.detour; }
      if (prep0) Object.assign(mv, best.time);
      this.keyPlan.wallTries = tries.length;
      this.keyPlan.wallTriesDone = done;           // of which actually tried (limit or free earlier)
      this.keyPlan.wallTryStop = stopped;          // stopped by wallTryLimit
      this.keyPlan.wallTryMs = +(performance.now() - tStart).toFixed(1); // clock, incl. frames in between if the game spreads the work
      this.keyPlan.wallMiss0 = kp.wallMiss; // (before the extra attempts, for measurements)
    }
  }

  // Neck (40%) and head (60%) turn to the look-at point, limited and smooth
  lookAt(goal, reach, dt) {
    const B = this.B;
    if (!B.head || !B.neck || !this.headFwd) return;
    let target;
    if (reach) target = isHand(reach.limb) ? goal[reach.limb].wrist : goal[reach.limb].ankle;
    else if (goal.lh && goal.rh) target = goal.lh.wrist.clone().add(goal.rh.wrist).multiplyScalar(0.5);
    else target = (goal.lh || goal.rh).wrist.clone();
    const head = wp(B.head);
    const want = target.clone().sub(head).normalize();
    // not further than the range of the neck (AAOS: rotation 60°) relative to the chest
    const wall = this.anat ? this.anat.axes(this.anat.chest).f : this.standF.n.clone().negate();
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

  // ---------- Falling ----------
  // First version: the "drop" animation plays and the body falls until it stands on the ground.
  // (Later: a real ragdoll with Jolt.)
  fallPose(dt) {
    const ch = this.character;
    if (this.state === 'falling') {
      // G: fall along gravity, slightly away from the wall (F: n), to the floor (height relative to gravity)
      const down = gIsDown(), up = env.g.clone().negate();
      this.fallVel += 9.81 * dt;
      if (down) { ch.position.y -= this.fallVel * dt; ch.position.z += 0.4 * dt; }
      else ch.position.addScaledVector(env.g, this.fallVel * dt).addScaledVector(this.standF.n, 0.4 * dt);
      ch.updateMatrixWorld(true);
      const hipY = down ? wp(this.B.hips).y : wp(this.B.hips).dot(up);
      const floor = this.standHipY * 0.75; // bend the knees slightly on landing
      if (hipY <= floor) {
        if (down) ch.position.y += floor - hipY; else ch.position.addScaledVector(up, floor - hipY);
        this.state = 'fallen';
      }
    }
    for (const n of ['lf', 'rf']) {
      const [up, low, foot, toe] = this.B[n];
      keepOut(up, low, 0.12, this.standF);
      keepOut(low, foot, 0.09, this.standF);
      keepOut(foot, toe, 0.05, this.standF);
    }
  }

  updateDerivedRig(dt) {
    this.hip.copy(wp(this.B.hips));
    const prev = this.com.clone();
    this.com.copy(this.hip).add(this.comOffset()); // centre of mass ≈ slightly above the hip bone (G)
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
      this.marker.position.copy(wp(this.B[this.selected][2])).addScaledVector(this.standF.n, 0.08); // (F: away from the wall)
    } else this.marker.visible = false;
  }

  // GLTF/FBX loads parse fresh geometries/materials/textures per instance, and enableDQS creates per-mesh DataTextures/material clones
  dispose() {
    super.dispose();
    this.mixer?.stopAllAction();
    if (this.character) {
      this.mixer?.uncacheRoot(this.character);
      this.character.parent?.remove(this.character);
      const geos = new Set(), mats = new Set(), texs = new Set();
      this.character.traverse((o) => {
        if (!o.isMesh) return;
        if (o.geometry) geos.add(o.geometry);
        if (o.userData?.dqs?.tex) texs.add(o.userData.dqs.tex);
        if (o.isSkinnedMesh) o.skeleton?.dispose();
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) {
          if (!m) continue;
          mats.add(m);
          for (const v of Object.values(m)) if (v?.isTexture) texs.add(v);
        }
      });
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
      this.character = null;
    }
  }
}

// Transition, foot variant and limbs: methods of RigClimber in their own file (src/body/)
addMethods(RigClimber, transitionMethods, feetMethods, limbMethods);
