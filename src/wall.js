import * as THREE from 'three';
import { generateRoutes } from './routes.js';
import { HOLD_TYPES, TOP_Y } from './holds.js';
import { naturalLayout, makeClimbable } from './naturalWall.js';
import { uniqueBodies } from './bodies.js';
export { HOLD_TYPES };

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
const NEUTRAL = 0x9a948c; // grey: hold that belongs to no route

export function holdGeometry(type) { // (also used by the test hall, src/hall/hall.js)
  switch (type) {
    case 'jug': {
      const g = new THREE.SphereGeometry(0.075, 14, 10);
      g.scale(1.25, 0.7, 0.9);
      return { geo: g, depth: 0.065 };
    }
    case 'edge':
      return { geo: new THREE.BoxGeometry(0.16, 0.035, 0.06), depth: 0.06 };
    case 'crimp':
      return { geo: new THREE.BoxGeometry(0.09, 0.022, 0.035), depth: 0.035 };
    case 'sloper': {
      const g = new THREE.SphereGeometry(0.1, 14, 10);
      g.scale(1.2, 0.55, 0.45);
      return { geo: g, depth: 0.045 };
    }
    case 'top':
      return { geo: new THREE.BoxGeometry(0.5, 0.08, 0.1), depth: 0.1 };
  }
}

// mode: 'natural' = free wall (all holds, colour = hold type), 'routes'/'mixed' = routes (colour = route)
export function createWall(scene, { mode = 'natural', seed = 7 } = {}) {
  const rand = makeRng(seed);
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
      Math.sin(x * 2.1 + phases[0]) * Math.sin(y * 1.7 + phases[1]) * 0.5 +
      Math.sin(x * 5.3 + y * 3.1 + phases[2]) * 0.3 +
      Math.sin(x * 11.0 + phases[3]) * Math.sin(y * 9.0 + phases[4]) * 0.2;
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
    new THREE.BoxGeometry(3, 0.12, 1.2),
    new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: 0.8 })
  );
  pad.position.set(0, 0.06, 0.75);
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

  // --- Holds: one colour per route (like in a climbing gym); the shape shows the hold type ---
  const holds = [];
  function addHold(x, y, type, color, routeIndex, rot) {
    const { geo, depth } = holdGeometry(type);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6, transparent: true });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, depth / 2);
    if (type !== 'top') mesh.rotation.z = rot ?? (rand() - 0.5) * 0.5;
    mesh.castShadow = true;
    group.add(mesh);
    const hold = { id: holds.length, type, pos: mesh.position.clone(), mesh, grip: HOLD_TYPES[type].grip, route: routeIndex };
    mesh.userData.hold = hold;
    holds.push(hold);
    return hold;
  }

  // All geometries and materials in `group` are created per createWall() call (only rockMat is shared across the 14 rocks of this wall).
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

  if (mode === 'natural') {
    // The very first wall (seed 7) or another seed; then checked and filled in where needed,
    // so that every adult character can reach the top. A child (Amy) falls outside that guarantee
    // (deliberate choice: maybe later a character with other strengths/level); Amy only gets
    // a starting position that fits Amy's height.
    const t0 = performance.now();
    const L = naturalLayout(rand);
    // Filled in for the reference body (average adult, bodies.js, decision B4); every character (also Amy and
    // the stick figure) is measured afterwards: does it reach the top, and if not, where does it get stuck (info.report). That measuring only happens
    // when someone asks for that character (startFor, betaFor, …: the game only for the chosen character; audit step 6,
    // loading); info.measureAll() measures everyone.
    const fix = makeClimbable(L.holds, L.start, L.top, makeRng(seed * 7919 + 13), { bodies: uniqueBodies(), lazy: true });
    const ms = Math.round(performance.now() - t0);
    const made = L.holds.map((h) => {
      const m = addHold(h.x, h.y, h.type, HOLD_TYPES[h.type].color, -1, h.rot);
      m.role = h.role;
      return m;
    });
    const toHolds = (st) => st && Object.fromEntries(Object.entries(st).map(([n, i]) => [n, made[i]]));
    return {
      mode, seed, group, holds: made, routes: [], top: made[L.top], start: toHolds(L.start),
      startFor: (key) => { fix.measure(key); return toHolds(fix.starts[key]) || toHolds(L.start); },
      betaFor: (key) => { fix.measure(key); return fix.betas[key] && fix.betas[key].map(([n, i, ...rest]) => [n, made[i], ...rest]); },
      // best way of the computer climber, also if this character does not reach the top (up to where it got stuck)
      pathFor: (key) => { fix.measure(key); return fix.partial[key] && fix.partial[key].map(([n, i, ...rest]) => [n, made[i], ...rest]); },
      // does this character reach the top on this wall? (report of the wall check)
      resultFor: (key) => { fix.measure(key); return fix.report.find((r) => r.keys.includes(key)); },
      // ms = making the wall + reference body (without measuring the other characters); report fills up as measuring happens
      info: { fillers: fix.fillers, ms, report: fix.report, measureAll: () => { fix.measureAll(); return fix.report; } },
      dispose,
    };
  }

  // One natural wall; routes are set by a "route setter" (see routes.js).
  // Holds that belong to no route are grey (free climbing).
  const gen = generateRoutes(rand);
  const made = gen.holds.map((h) =>
    addHold(h.x, h.y, h.type, h.route >= 0 ? gen.routes[h.route].def.color : NEUTRAL, h.route));
  const routes = gen.routes.map((r, ri) => ({
    ...r.def,
    index: ri,
    holds: made.filter((h) => h.route === ri),
    start: Object.fromEntries(Object.entries(r.start).map(([n, i]) => [n, made[i]])),
    top: made[r.top],
    beta: r.beta && r.beta.map(([n, i]) => [n, made[i]]),
    fillers: r.fillers,
    checkpoints: r.checkpoints,
  }));

  return {
    mode, seed, group, holds, routes, start: routes[0].start, top: routes[0].top,
    startFor: () => routes[0].start, betaFor: () => null, info: {},
    dispose,
  };
}
