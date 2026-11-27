import * as THREE from 'three';

// Kleine, voorspelbare random-generator zodat dezelfde seed dezelfde route geeft.
export function makeRng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const WALL = { width: 4.4, height: 12.6, topY: 12.15 };

export const HOLD_TYPES = {
  jug:    { color: 0xf28c28, grip: 0.5, label: 'jug' },
  edge:   { color: 0x3fbf5f, grip: 1.0, label: 'richel' },
  crimp:  { color: 0x3b7bd8, grip: 1.6, label: 'crimp' },
  sloper: { color: 0x9b59b6, grip: 1.3, label: 'sloper' },
  top:    { color: 0xffd23f, grip: 0.4, label: 'top' },
};

function holdGeometry(type) {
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

export function createWall(scene, seed = 7) {
  const rand = makeRng(seed);
  const group = new THREE.Group();
  scene.add(group);

  // --- Rotswand: een vlak met wat ruis voor een rotsachtig uiterlijk ---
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

  // Achterkant/dikte van de wand en een plateau bovenaan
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

  // Vlag op de top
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

  // Grond + valmat
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ color: 0x7aa35a, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(3, 0.12, 1.2),
    new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: 0.8 })
  );
  pad.position.set(0, 0.06, 0.75);
  pad.receiveShadow = true;
  scene.add(pad);

  // Wat losse rotsblokken als decor
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x81776f, roughness: 1, flatShading: true });
  for (let i = 0; i < 14; i++) {
    const r = 0.6 + rand() * 2.2;
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), rockMat);
    const side = i % 2 ? 1 : -1;
    rock.position.set(side * (W / 2 + r * 0.6 + rand() * 2), r * 0.6 + rand() * (H * 0.7), -0.5 - rand() * 2);
    rock.rotation.set(rand() * 3, rand() * 3, rand() * 3);
    rock.castShadow = rock.receiveShadow = true;
    scene.add(rock);
  }

  // --- Grepen ---
  const holds = [];
  function addHold(x, y, type) {
    const { geo, depth } = holdGeometry(type);
    const mat = new THREE.MeshStandardMaterial({ color: HOLD_TYPES[type].color, roughness: 0.6 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, depth / 2);
    if (type !== 'top') mesh.rotation.z = (rand() - 0.5) * 0.5;
    mesh.castShadow = true;
    group.add(mesh);
    const hold = { id: holds.length, type, pos: mesh.position.clone(), mesh, grip: HOLD_TYPES[type].grip };
    mesh.userData.hold = hold;
    holds.push(hold);
    return hold;
  }

  const start = {
    lh: addHold(-0.22, 1.85, 'jug'),
    rh: addHold(0.22, 1.85, 'jug'),
    lf: addHold(-0.2, 0.32, 'edge'),
    rf: addHold(0.2, 0.32, 'edge'),
  };
  const top = addHold(0, WALL.topY, 'top');

  const tooClose = (x, y) => holds.some((h) => Math.hypot(h.pos.x - x, h.pos.y - y) < 0.38);
  for (let y = 0.6; y < WALL.topY - 0.2; y += 0.32 + rand() * 0.08) {
    const count = 2 + (rand() < 0.5 ? 1 : 0);
    for (let k = 0; k < count; k++) {
      for (let tries = 0; tries < 20; tries++) {
        const x = (rand() * 2 - 1) * 1.7;
        const yy = y + (rand() - 0.5) * 0.1;
        if (tooClose(x, yy)) continue;
        const h = y / WALL.topY;
        const w = { jug: 0.55 - 0.35 * h, edge: 0.3, crimp: 0.08 + 0.25 * h, sloper: 0.07 + 0.08 * h };
        let r = rand() * (w.jug + w.edge + w.crimp + w.sloper);
        let type = 'jug';
        for (const t of ['jug', 'edge', 'crimp', 'sloper']) {
          if ((r -= w[t]) <= 0) { type = t; break; }
        }
        addHold(x, yy, type);
        break;
      }
    }
  }

  return { group, holds, start, top };
}
