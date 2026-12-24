// A real (Mixamo) character: loading the model, measuring it in the T-pose and its skeleton. Shared by the old body
// (rigClimber.js) and the new one (plannedClimber.js); how the body moves is not here.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { LIMBS } from './limbNames.js';
import { BODIES, THICK, CLOTHED, CLOTHING } from './bodies.js';
import { measureThickness, deriveDims } from './thickness.js';
import { enableDQS } from './dqs.js';
import { Anatomy, FLEXIBILITY } from './anatomy.js';
import { wp, findBones, footSize } from './rig.js';
import { measureTorso } from './body/torso.js';
import { env, gIsDown } from './wallShape.js';
const ASSETS = new URL('../assets/', import.meta.url).href;
export const YAW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const fbxLoader = new FBXLoader();
const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

// What every character starts with (from the constructor of the class; flexibility may still be set while the model loads)
export function initCharacter(c, scene, file) {
  c.scene = scene;
  c.ready = false;
  // Separate body rules (on/off to be able to measure before/after with tools/poseAudit.js).
  // clav: clavicle goes up/forward too; dqs: skin with dual quaternions; torso: spine/neck active instead of the limp
  // animation; look: head looks at the hold.
  c.fix = { clav: true, dqs: true, torso: true, look: true };
  c.loading = c.loadCharacter(file).catch((e) => { c.loadError = e.message; console.error(e); });
}

export const characterMethods = {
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
  },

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
  },

  // G: centre of mass ≈ 12 cm above the hip bone (relative to gravity; step b: from the body parts)
  comOffset() { return gIsDown() ? new THREE.Vector3(0, 0.12, 0) : env.g.clone().multiplyScalar(-0.12); },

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
  },

  updateMarker() {
    if (this.selected && this.state === 'climbing') {
      this.marker.visible = true;
      this.marker.position.copy(wp(this.B[this.selected][2])).addScaledVector(this.standF.n, 0.08); // (F: away from the wall)
    } else this.marker.visible = false;
  },

  // GLTF/FBX loads parse fresh geometries/materials/textures per instance, and enableDQS creates per-mesh DataTextures/material clones
  disposeCharacter() {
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
  },
};
