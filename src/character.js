// A real (Mixamo) character: loading the model, measuring it in the T-pose and its skeleton. How the body moves is not here (plannedClimber.js).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { LIMBS } from './limbNames.js';
import { BODIES, THICK } from './bodies.js';
import { measureThickness, STD, SHOE } from './thickness.js';
import { enableDQS } from './dqs.js';
import { Anatomy, jointsFor } from './anatomy.js';
import { wp, findBones, footSize } from './rig.js';
import { measureTorso } from './body/torso.js';
import { env, gIsDown } from './wallShape.js';
const ASSETS = new URL('../assets/', import.meta.url).href;
export const YAW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const BEHIND = 15; // cm in the file: everything else she wears comes nearer to her spine than this (measured on ErikaArcher.glb: hood -18 to 14, flap -16 to -6; quiver and arrows -24 to -15.5)
const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

// What every character starts with
export function initCharacter(c, scene, file) {
  c.scene = scene;
  c.ready = false;
  c.loading = c.loadCharacter(file).catch((e) => { c.loadError = e.message; console.error(e); });
}

// Leaves out the quiver with its arrows: loose pieces of the mesh that hang completely behind her back. It stuck in the rock under the roof and in the corners.
// On the model as it is loaded (T-pose, facing +z), triangles without an index. Pieces = triangles that share a corner.
export function dropQuiver(model) {
  model.updateMatrixWorld(true); const v = new THREE.Vector3(); let dropped = 0;
  model.traverse((o) => {
    if (!o.isSkinnedMesh || o.geometry.index) return;
    const g = o.geometry, n = g.attributes.position.count, up = Int32Array.from({ length: n }, (_, i) => i), z = new Float32Array(n), corner = new Map();
    const root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    for (let i = 0; i < n; i++) {
      o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld); z[i] = v.z; const k = v.toArray().map((x) => x.toFixed(3)).join();
      if (corner.has(k)) up[root(i)] = root(corner.get(k)); else corner.set(k, i);
      if (i % 3) up[root(i)] = root(i - 1);
    }
    const front = new Float32Array(n).fill(-Infinity); for (let i = 0; i < n; i++) front[root(i)] = Math.max(front[root(i)], z[i]);
    const keep = []; for (let i = 0; i < n; i++) if (front[root(i)] > -BEHIND) keep.push(i);
    if (keep.length === n) return; dropped += n - keep.length;
    for (const [name, a] of Object.entries(g.attributes)) {
      const size = a.itemSize, { array } = a.data || a, step = a.data?.stride ?? size, at = a.offset || 0, to = new array.constructor(keep.length * size); // (a.data: several attributes in one array)
      keep.forEach((i, j) => { for (let k = 0; k < size; k++) to[j * size + k] = array[i * step + at + k]; });
      g.setAttribute(name, new THREE.BufferAttribute(to, size, a.normalized));
    }
  });
  return dropped; // corners of triangles
}

export const characterMethods = {
  async loadCharacter(file) {
    const character = (await gltfLoader.loadAsync(ASSETS + 'models/' + encodeURIComponent(file))).scene;
    dropQuiver(character);
    // normalise prefixes ("mixamorig2Hips" → "mixamorigHips")
    character.traverse((o) => {
      o.name = o.name.replace(/^mixamorig\d*:?/, 'mixamorig');
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; }
    });
    character.scale.setScalar(0.01);
    character.quaternion.copy(YAW);
    this.scene.add(character);
    this.character = character;
    this.B = findBones(character);
    character.updateMatrixWorld(true);
    this.anat = new Anatomy(character, this.B, SHOE[file]?.pitch, jointsFor(BODIES[file])); // measure joint axes in the T-pose (see anatomy.js)
    this.footSize = footSize(this.B); // length ankle → ball, in the T-pose
    this.torsoModel = measureTorso(this.B, this.anat); // torso (hip/shoulder joints, spine chain) for situation.js
    // Thicknesses of torso, arms, legs (thickness.js, in the T-pose). Used: the table (bodies.js THICK); measuring here only checks whether the model
    // still matches. Unknown model: the measurement itself. B.R = those of the sausages (rig.js bodySegments).
    const measured = measureThickness(character, this.B), knownT = THICK[file];
    this.thick = knownT || measured;
    this.B.R = { ...STD, ...this.thick, foot: STD.foot };
    const off = (a, b) => [a].flat().some((x, i) => Math.abs(x - [b].flat()[i]) > 0.002);
    if (knownT && Object.keys(measured).some((k) => off(knownT[k], measured[k]))) {
      console.warn(`Thicknesses of ${file} differ from bodies.js THICK – update the table`, measured);
    }
    this.dqs = enableDQS(character); // skin without folds at shoulder/hip (see dqs.js)
    const body = this.measureBody();
    body.key = file; for (const k of ['limber', 'strong']) if (BODIES[file]?.[k]) body[k] = BODIES[file][k]; // (joints and strength of its own: bodies.js)
    this.body = body;
    const known = BODIES[file];
    if (known && Math.abs(known.len.lh - this.body.len.lh) + Math.abs(known.off.rh.y - this.body.off.rh.y) > 0.01) {
      console.warn(`Body measurements of ${file} differ from bodies.js – update the table`, this.body);
    }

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
    // length of upper arm/forearm and thigh/shin (situation.js)
    this.seg = Object.fromEntries(LIMBS.map((n) => [n, [wp(B[n][0]).distanceTo(wp(B[n][1])), wp(B[n][1]).distanceTo(wp(B[n][2]))]]));
    for (const [l, r] of [['lh', 'rh'], ['lf', 'rf']]) {
      const half = (Math.abs(off[l].x) + Math.abs(off[r].x)) / 2;
      off[l].x = -half; off[r].x = half;
      off[l].y = off[r].y = (off[l].y + off[r].y) / 2;
      len[l] = len[r] = (len[l] + len[r]) / 2;
    }
    return { off, len };
  },

  // G: centre of mass ≈ 12 cm above the hip bone (relative to gravity); only for the screen, the balance uses body/mass.js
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

  // Loading parses fresh geometries/materials/textures per instance, and enableDQS creates per-mesh DataTextures/material clones
  disposeCharacter() {
    if (this.character) {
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
