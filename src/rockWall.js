// The natural wall as scenery: the rock, the pad, the boulders, and a way to put holds on it (fixedWall.js). Knows no rules and no body.
import * as Same from './sameMath.js';
import * as THREE from 'three';
import { HOLD_TYPES, TOP_Y } from './holds.js';
import { holdGeometry } from './holdShapes.js';

// Small, predictable random generator so that the same seed gives the same route.
export function makeRng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const WALL = { width: 4.4, height: 12.6, topY: TOP_Y };
export const PAD_TOP = 0.12; // m: top of the crash pad

// rand: the numbers are drawn in a fixed order, first the rock, then the boulders, then whatever the caller draws
export function rockScene(scene, rand) {
  const group = new THREE.Group();
  scene.add(group);

  // --- Rock wall: a plane with some noise for a rocky look ---
  const W = WALL.width + 2.0;
  const H = WALL.height + 1.0;
  const geo = new THREE.PlaneGeometry(W, H, 80, 180);
  geo.translate(0, H / 2, 0);
  const phases = Array.from({ length: 6 }, () => rand() * Math.PI * 2);
  const colors = [];
  const base = new THREE.Color(0x8a8078);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const n =
      Same.sin(x * 2.1 + phases[0]) * Same.sin(y * 1.7 + phases[1]) * 0.5 +
      Same.sin(x * 5.3 + y * 3.1 + phases[2]) * 0.3 +
      Same.sin(x * 11.0 + phases[3]) * Same.sin(y * 9.0 + phases[4]) * 0.2;
    pos.setZ(i, -0.03 + n * 0.03);
    const c = base.clone().offsetHSL(0, 0, n * 0.08 + (rand() - 0.5) * 0.03);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const wallMesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true })
  );
  wallMesh.receiveShadow = true;
  group.add(wallMesh);

  // Back/thickness of the wall and a plateau on top
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(W, H, 1.5),
    new THREE.MeshStandardMaterial({ color: 0x766c64, roughness: 1 })
  );
  back.position.set(0, H / 2, -0.8);
  group.add(back);
  const ledge = new THREE.Mesh(
    new THREE.BoxGeometry(W + 0.4, 0.3, 2.2),
    new THREE.MeshStandardMaterial({ color: 0x6f8f4e, roughness: 1 })
  );
  ledge.position.set(0, H + 0.15, -0.6);
  ledge.receiveShadow = true;
  group.add(ledge);

  // Flag on the top
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.02, 1.2),
    new THREE.MeshStandardMaterial({ color: 0xdddddd })
  );
  pole.position.set(0.8, H + 0.9, -0.3);
  group.add(pole);
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(0.5, 0.3),
    new THREE.MeshStandardMaterial({ color: 0xe63946, side: THREE.DoubleSide })
  );
  flag.position.set(1.05, H + 1.33, -0.3);
  group.add(flag);

  // Ground + crash pad
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ color: 0x7aa35a, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(3, PAD_TOP, 1.2),
    new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: 0.8 })
  );
  pad.position.set(0, PAD_TOP / 2, 0.75);
  pad.receiveShadow = true;
  group.add(pad);

  // Some loose boulders as scenery
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x81776f, roughness: 1, flatShading: true });
  for (let i = 0; i < 14; i++) {
    const r = 0.6 + rand() * 2.2;
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), rockMat);
    const side = i % 2 ? 1 : -1;
    rock.position.set(side * (W / 2 + r * 0.6 + rand() * 2), r * 0.6 + rand() * (H * 0.7), -0.5 - rand() * 2);
    rock.rotation.set(rand() * 3, rand() * 3, rand() * 3);
    rock.castShadow = rock.receiveShadow = true;
    group.add(rock);
  }

  // --- Holds: colour and shape show the hold type ---
  const holds = [];
  function addHold(x, y, type, color, routeIndex, rot) {
    const { geo, depth } = holdGeometry(type);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6, transparent: true });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, depth / 2);
    const z = type === 'top' ? 0 : rot ?? (rand() - 0.5) * 0.5; mesh.quaternion.set(0, 0, Same.sin(z / 2), Same.cos(z / 2)); // rotation.z = z, with sin and cos that are the same in every browser: the box of the hold (rig.js) follows from it
    mesh.castShadow = true;
    group.add(mesh);
    const hold = { id: holds.length, type, pos: mesh.position.clone(), mesh, grip: HOLD_TYPES[type].grip, route: routeIndex, rot: z };
    mesh.userData.hold = hold;
    holds.push(hold);
    return hold;
  }

  // All geometries and materials in `group` are created per rockScene() call (only rockMat is shared across the 14 rocks of this wall).
  const dispose = () => {
    group.parent?.remove(group);
    const geos = new Set(), mats = new Set();
    group.traverse((o) => {
      if (!o.isMesh) return;
      if (o.geometry) geos.add(o.geometry);
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) if (m) mats.add(m);
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
  };

  return { group, holds, addHold, dispose };
}
