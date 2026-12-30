// A soft dark patch where a hand or foot is on the wall, so that it sits on the rock instead of floating in front of it.
// The patch is cut out of the wall itself (DecalGeometry): it follows corners and volumes and can neither float nor go through.
// It is made once per hold and limb and then only shown or hidden: four small meshes to draw.
import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { LIMBS, contactPoint, isHand } from './limbNames.js';

const SIZE_HAND = 0.3, SIZE_FOOT = 0.26; // m across [assumption: by eye]
const DARK = 0.6;        // opacity in the middle [assumption: by eye]
const DOWN = 0.03;       // m: the patch sits a little below the contact, the light comes from above [assumption]
const DEPTH = 0.16;      // m: how far in front of and behind the surface the wall is taken
const FRONT = 0.05;      // m: from this far in front of the hold the wall behind it is looked for

function patch() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(0.45, 'rgba(0,0,0,0.85)'); r.addColorStop(0.75, 'rgba(0,0,0,0.35)'); r.addColorStop(1, 'rgba(0,0,0,0)'); // (the middle is mostly behind the hold)
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}

// The triangles of the wall near the patch, as a small mesh. DecalGeometry itself would go through every triangle of the wall,
// on the natural wall tens of milliseconds for every hold.
function nearPart(wall, box) {
  if (!wall.userData.world) { // once per wall: its triangles in the world, one after the other
    const g = wall.geometry.index ? wall.geometry.toNonIndexed() : wall.geometry.clone();
    g.applyMatrix4(wall.matrixWorld);
    wall.userData.world = { p: g.attributes.position.array, n: g.attributes.normal.array };
    g.dispose();
  }
  const { p, n } = wall.userData.world, pos = [], nrm = [], { min, max } = box;
  for (let i = 0; i < p.length; i += 9) {
    if (Math.max(p[i], p[i + 3], p[i + 6]) < min.x || Math.min(p[i], p[i + 3], p[i + 6]) > max.x ||
      Math.max(p[i + 1], p[i + 4], p[i + 7]) < min.y || Math.min(p[i + 1], p[i + 4], p[i + 7]) > max.y ||
      Math.max(p[i + 2], p[i + 5], p[i + 8]) < min.z || Math.min(p[i + 2], p[i + 5], p[i + 8]) > max.z) continue;
    for (let k = i; k < i + 9; k++) { pos.push(p[k]); nrm.push(n[k]); }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return new THREE.Mesh(g);
}

// Keeps only the triangles that face the way the patch looks (no streaks on side faces)
function facing(geo, n) {
  const { position: p, normal: m, uv } = geo.attributes, pos = [], tex = [], v = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    if (v.fromBufferAttribute(m, i).dot(n) < 0.35) continue;
    for (let k = i; k < i + 3; k++) { pos.push(p.getX(k), p.getY(k), p.getZ(k)); tex.push(uv.getX(k), uv.getY(k)); }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
  return out;
}

export class ContactShadows {
  constructor(scene) {
    this.scene = scene;
    this.material = new THREE.MeshBasicMaterial({ map: patch(), color: 0x000000, transparent: true, opacity: DARK, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.cache = new Map(); // hold id + limb → mesh, or null if there is no wall behind it
    this.shown = Object.fromEntries(LIMBS.map((n) => [n, null]));
    this.walls = null;
    this.ray = new THREE.Raycaster();
  }

  // every surface that shadows fall on, without the holds, the climber and the blocks behind the panels (userData.backing)
  #walls() {
    const out = [];
    this.scene.updateMatrixWorld(true);
    this.scene.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && o.receiveShadow && !o.userData.hold && !o.userData.backing) out.push(o); });
    return out;
  }

  #make(hold, limb) {
    this.walls ||= this.#walls();
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(hold.mesh.quaternion), size = isHand(limb) ? SIZE_HAND : SIZE_FOOT;
    // on the hold (contactPoint is where the wrist or ankle is, a hand's breadth off it); of the contact only the sideways place counts, so two on one hold have two patches
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(hold.mesh.quaternion), at = hold.pos.clone().addScaledVector(side, contactPoint(hold, limb).clone().sub(hold.pos).dot(side)), down = new THREE.Vector3(0, -1, 0).addScaledVector(n, n.y);
    at.addScaledVector(down, DOWN);
    this.ray.set(at.clone().addScaledVector(n, FRONT), n.clone().negate()); this.ray.far = 0.3;
    const hit = this.ray.intersectObjects(this.walls, false)[0];
    if (!hit) return null;
    const turn = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n));
    const box = new THREE.Box3().setFromCenterAndSize(hit.point, new THREE.Vector3(size, size, size)), parts = [], bounds = new THREE.Box3();
    for (const w of this.walls) {
      if (!bounds.setFromObject(w).intersectsBox(box)) continue;
      const part = nearPart(w, box);
      if (!part) continue;
      const d = new DecalGeometry(part, hit.point, turn, new THREE.Vector3(size, size, DEPTH));
      part.geometry.dispose();
      const kept = facing(d, n); d.dispose();
      if (kept.attributes.position.count) parts.push(kept); else kept.dispose();
    }
    if (!parts.length) return null;
    const mesh = new THREE.Group();
    for (const g of parts) { const m = new THREE.Mesh(g, this.material); m.renderOrder = 1; mesh.add(m); }
    mesh.visible = false; this.scene.add(mesh);
    return mesh;
  }

  // every frame: a patch under every hand and foot that is on a hold
  update(climber) {
    for (const n of LIMBS) {
      const hold = climber.ready ? climber.limbs[n].hold : null;
      let mesh = null;
      if (hold) {
        const key = `${hold.id}|${n}`;
        if (!this.cache.has(key)) this.cache.set(key, this.#make(hold, n));
        mesh = this.cache.get(key);
      }
      if (mesh === this.shown[n]) continue;
      if (this.shown[n]) this.shown[n].visible = false;
      if (mesh) mesh.visible = true;
      this.shown[n] = mesh;
    }
  }
}
