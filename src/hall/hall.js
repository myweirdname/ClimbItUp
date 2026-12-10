import * as THREE from 'three';
import { holdGeometry } from '../wall.js';
import { HOLD_TYPES } from '../holds.js';
import { ZAAL } from './zaal.js';
import { panelHoldFrame } from '../frame.js';

/*
 * De testzaal bouwen uit de gegevens van zaal.js: panelen, volumes, grepen (in het frame van hun paneel), valmatten,
 * bordjes. Geeft een "wand"-object met dezelfde vorm als createWall (wall.js): { holds, routes, start, top, startFor,
 * betaFor, … } + de zaal-dingen (problemen, setProblem, secties).
 *
 * Stap Z1 (testzaal): ALLEEN uitzicht en gegevens. De vorm voor het lichaam (wallShape.js) is NIET aangepast: het lichaam
 * rekent nog overal met "verticaal vlak z = 0". Grepen krijgen wel al hun frame (normaal, opzij, omhoog, pakrichting) in
 * `hold.zaal`, voor stap a1.
 *
 * Rotstextuur: "Rock Face" van Poly Haven (Greg Zaal, Dario Barresi), licentie CC0 (publiek domein),
 * https://polyhaven.com/a/rock_face – verkleind tot 512 px (assets/textures/rock_face_*_512.jpg). Alleen uitzicht.
 */

const UP = new THREE.Vector3(0, 1, 0);
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DEG = Math.PI / 180;

// Frame van een vlak met normaal N: U = opzij (horizontaal, links → rechts gezien van de klimmer), V = omhoog langs het
// vlak (op een dak: naar de lip), N = uit de wand. o = oorsprong.
export function faceFrame(o, N) {
  N = N.clone().normalize();
  const U = Math.abs(N.y) > 0.999 ? v3(1, 0, 0) : v3().crossVectors(UP, N).normalize();
  const V = v3().crossVectors(N, U).normalize();
  return { o: o.clone(), U, V, N };
}
const at = (P, u, v, n = 0) => P.o.clone().addScaledVector(P.U, u).addScaledVector(P.V, v).addScaledVector(P.N, n);

// ---------- Vorm van de secties ----------
// Elke sectie: x0 (linkerrand), breedte, panelen (vlakke stukken met frame en maten) en een vaste "romp" (blok achter de
// panelen) om de zijkanten en de bovenkant dicht te maken.
function layoutSections() {
  const out = [];
  let x = 0;
  for (const s of ZAAL.secties) {
    const sec = { ...s, panels: [] };
    if (s.profiel) {
      sec.breed = s.breed;
      sec.x0 = x;
      const cx = x + s.breed / 2;
      let y = 0, z = 0, v = 0;
      const pts = [[0, 0]];
      s.profiel.forEach(([hoek, len], k) => {
        const d = v3(0, Math.cos(hoek * DEG), Math.sin(hoek * DEG));
        const N = v3().crossVectors(v3(1, 0, 0), d); // = (0, −dz, dy): uit de wand
        const P = faceFrame(v3(cx, y, z), N);
        P.V.copy(d); // (gelijk aan faceFrame, maar exact de richting van het profiel)
        Object.assign(P, { w: s.breed, len, v0: v, seg: k, key: `${s.id}.${k}` });
        sec.panels.push(P);
        y += d.y * len; z += d.z * len; v += len;
        pts.push([z, y]);
      });
      sec.profilePts = pts;
      sec.vLen = v;
      x += s.breed;
    } else {
      // binnenhoek (V naar binnen) of ribbe (punt naar buiten): twee verticale vlakken van `breed` m
      const { soort, opening, breed } = s.vlakken;
      const half = (opening / 2) * DEG;
      // richting van vlak L van links naar het midden (de hoek/ribbe), in het xz-vlak
      const inward = soort === 'binnenhoek';
      const dx = Math.sin(half), dz = Math.cos(half);
      // binnenhoek: L gaat naar achteren (−z) naar de hoek; ribbe: L gaat naar voren (+z) naar de rand
      const dL = inward ? v3(dx, 0, -dz) : v3(Math.cos(half), 0, Math.sin(half));
      const dR = inward ? v3(dx, 0, dz) : v3(Math.cos(half), 0, -Math.sin(half));
      const width = (dL.x + dR.x) * breed;
      sec.breed = width;
      sec.x0 = x;
      const A = v3(x, 0, 0), M = A.clone().addScaledVector(dL, breed), B = M.clone().addScaledVector(dR, breed);
      for (const [key, from, d] of [['L', A, dL], ['R', M, dR]]) {
        const N = v3().crossVectors(d, UP); // d × omhoog = uit de wand (naar de klimmer)
        const P = faceFrame(from.clone().addScaledVector(d, breed / 2), N);
        Object.assign(P, { w: breed, len: ZAAL.hoogte, v0: 0, seg: key, key: `${s.id}.${key}` });
        sec.panels.push(P);
      }
      sec.topPts = [[A.x, A.z], [M.x, M.z], [B.x, B.z]];
      x += width;
    }
    out.push(sec);
  }
  // hele zaal zo verschuiven dat de verticale sectie S2 rond x = 0 staat (zelfde plek als de natuurlijke wand)
  const s2 = out.find((s) => s.id === 'S2');
  const shift = -(s2.x0 + s2.breed / 2);
  for (const s of out) {
    s.x0 += shift;
    for (const P of s.panels) P.o.x += shift;
    if (s.topPts) for (const p of s.topPts) p[0] += shift;
  }
  return out;
}

// Paneel en lokale v van een greep in een profielsectie (v doorlopend langs het profiel)
function panelAt(sec, v) {
  for (const P of sec.panels) if (v <= P.v0 + P.len + 1e-9) return P;
  return sec.panels[sec.panels.length - 1];
}

// ---------- Volumes: vlakken (veelhoeken) in wereldcoördinaten ----------
function volumeFaces(vol, P) {
  const { u, v, b, h, d } = vol, L = u - b / 2, R = u + b / 2, Bo = v - h / 2, T = v + h / 2;
  const p = (uu, vv, nn) => at(P, uu, vv - P.v0, nn);
  let faces;
  if (vol.vorm === 'prisma') {
    const A = p(L, Bo, 0), B = p(R, Bo, 0), C = p(R, T, 0), D = p(L, T, 0), E = p(L, v, d), F = p(R, v, d);
    faces = { onder: [A, B, F, E], boven: [E, F, C, D], links: [A, E, D], rechts: [B, C, F] };
  } else if (vol.vorm === 'piramide') {
    const A = p(L, Bo, 0), B = p(R, Bo, 0), C = p(R, T, 0), D = p(L, T, 0), X = p(u, v, d);
    faces = { onder: [A, B, X], rechts: [B, C, X], boven: [C, D, X], links: [D, A, X] };
  } else { // doos
    const A = p(L, Bo, 0), B = p(R, Bo, 0), C = p(R, T, 0), D = p(L, T, 0);
    const A2 = p(L, Bo, d), B2 = p(R, Bo, d), C2 = p(R, T, d), D2 = p(L, T, d);
    faces = { voor: [A2, B2, C2, D2], boven: [D2, C2, C, D], onder: [A, B, B2, A2], links: [A, A2, D2, D], rechts: [B, C, C2, B2] };
  }
  const center = p(u, v, d / 3);
  const out = {};
  for (const [name, pts] of Object.entries(faces)) {
    const c = pts.reduce((s, q) => s.add(q), v3()).multiplyScalar(1 / pts.length);
    // normaal (Newell), naar buiten gericht (weg van het midden van het volume)
    const n = v3();
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], q = pts[(i + 1) % pts.length];
      n.x += (a.y - q.y) * (a.z + q.z); n.y += (a.z - q.z) * (a.x + q.x); n.z += (a.x - q.x) * (a.y + q.y);
    }
    n.normalize();
    if (n.dot(c.clone().sub(center)) < 0) { n.negate(); pts.reverse(); }
    const F = faceFrame(c, n);
    Object.assign(F, { pts, v0: 0, seg: name, key: `${vol.id}.${name}` });
    out[name] = F;
  }
  return out;
}

// ---------- Meshes ----------
function rockMaterials() {
  const tl = new THREE.TextureLoader();
  const map = tl.load('assets/textures/rock_face_diff_512.jpg');
  const nrm = tl.load('assets/textures/rock_face_nor_512.jpg');
  for (const t of [map, nrm]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
  map.colorSpace = THREE.SRGBColorSpace;
  return {
    face: new THREE.MeshStandardMaterial({ map, normalMap: nrm, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.95,
      color: 0xf2efea, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    body: new THREE.MeshStandardMaterial({ color: 0x6d6964, roughness: 1 }),
    volume: new THREE.MeshStandardMaterial({ color: 0xc9b48a, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -1 }),
  };
}
const TEX_M = 1.4; // m per herhaling van de textuur

// vlakke veelhoek (bolle, in volgorde) als driehoeken, met uv in meter langs het frame F
function polyGeometry(pts, F, uvScale = TEX_M) {
  const pos = [], uv = [], nrm = [];
  const push = (q) => {
    const d = q.clone().sub(F.o);
    pos.push(q.x, q.y, q.z);
    uv.push(d.dot(F.U) / uvScale, d.dot(F.V) / uvScale);
    nrm.push(F.N.x, F.N.y, F.N.z);
  };
  for (let i = 1; i < pts.length - 1; i++) { push(pts[0]); push(pts[i]); push(pts[i + 1]); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
// rechthoekig paneel (frame P met breedte w, lengte len, onderrand in het midden P.o)
function panelGeometry(P) {
  const a = at(P, -P.w / 2, 0), b = at(P, P.w / 2, 0), c = at(P, P.w / 2, P.len), d = at(P, -P.w / 2, P.len);
  const F = { ...P, o: at(P, 0, -P.v0) }; // uv doorlopend over de knikken (v vanaf de vloer)
  return polyGeometry([a, b, c, d], F);
}

// de "romp" van een sectie: blok achter de panelen (zijkanten + bovenkant dicht)
function sectionBody(sec) {
  const shape = new THREE.Shape();
  let geo;
  if (sec.profilePts) {
    // profiel in (−z, y), uitgetrokken langs x
    const pts = sec.profilePts, zb = Math.min(...pts.map((p) => p[0])) - 0.4, top = pts[pts.length - 1][1];
    shape.moveTo(-pts[0][0], pts[0][1]);
    for (const [z, y] of pts.slice(1)) shape.lineTo(-z, y);
    shape.lineTo(-zb, top);
    shape.lineTo(-zb, 0);
    geo = new THREE.ExtrudeGeometry(shape, { depth: sec.breed, bevelEnabled: false });
    geo.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, sec.x0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1));
  } else {
    // bovenaanzicht in (x, −z), uitgetrokken langs y
    const pts = sec.topPts, zb = Math.min(...pts.map((p) => p[1])) - 0.4;
    shape.moveTo(pts[0][0], -pts[0][1]);
    for (const [x, z] of pts.slice(1)) shape.lineTo(x, -z);
    shape.lineTo(pts[pts.length - 1][0], -zb);
    shape.lineTo(pts[0][0], -zb);
    geo = new THREE.ExtrudeGeometry(shape, { depth: ZAAL.hoogte, bevelEnabled: false });
    geo.applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1));
  }
  geo.computeVertexNormals();
  return geo;
}

// bordje met de naam van de sectie
function signMesh(text) {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 96;
  const g = cv.getContext('2d');
  g.fillStyle = '#1d2430'; g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#fff'; g.font = 'bold 40px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 50);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.3), new THREE.MeshBasicMaterial({ map: tex }));
}

// ---------- Problemen ontleden ----------
const LIMB_ORDER = ['lh', 'rh', 'lf', 'rf'];
function parseProblem(p) {
  const start = p.start.trim().split(/\s+/);
  const beta = p.beta.trim().split(/\s+/).map((s) => s.split(':'));
  const lastHand = [...beta].reverse().find(([n, g]) => n[1] === 'h' && g !== '-');
  return { start: Object.fromEntries(LIMB_ORDER.map((n, k) => [n, start[k]])), beta, top: p.top || lastHand[1] };
}

// ---------- De zaal ----------
export function createHall(scene) {
  const group = new THREE.Group();
  scene.add(group);
  const M = rockMaterials();
  const secs = layoutSections();
  const byId = Object.fromEntries(secs.map((s) => [s.id, s]));

  // panelen + romp + bordjes + valmatten
  const matMat = new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: 0.85 });
  for (const s of secs) {
    const body = new THREE.Mesh(sectionBody(s), M.body);
    body.castShadow = body.receiveShadow = true;
    group.add(body);
    for (const P of s.panels) {
      const m = new THREE.Mesh(panelGeometry(P), M.face);
      m.receiveShadow = true;
      group.add(m);
    }
    const maxZ = Math.max(0, ...s.panels.map((P) => Math.max(P.o.z, at(P, 0, P.len).z)));
    const topY = Math.max(...s.panels.map((P) => at(P, 0, P.len).y));
    const sign = signMesh(`${s.id} · ${s.naam}`);
    const backZ = Math.min(...s.panels.map((P) => Math.min(P.o.z, at(P, 0, P.len).z)));
    sign.position.set(s.x0 + s.breed / 2, topY + 0.35, backZ - 0.05);
    group.add(sign);
    // valmat: van de wand tot 1,8 m voorbij het verste punt van de sectie
    const depth = maxZ + 1.8, mat = new THREE.Mesh(new THREE.BoxGeometry(s.breed - 0.02, ZAAL.mat, depth), matMat);
    mat.position.set(s.x0 + s.breed / 2, ZAAL.mat / 2, 0.03 + depth / 2);
    mat.receiveShadow = true;
    group.add(mat);
    s.center = v3(s.x0 + s.breed / 2, 1.8, maxZ / 2);
  }

  // vloer van de zaal
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 40), new THREE.MeshStandardMaterial({ color: 0xa9a49c, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = 10;
  floor.receiveShadow = true;
  scene.add(floor);

  // volumes
  const faces = {};
  for (const vol of ZAAL.volumes) {
    const sec = byId[vol.sectie];
    const F = volumeFaces(vol, panelAt(sec, vol.v));
    for (const [name, f] of Object.entries(F)) {
      faces[`${vol.id}.${name}`] = f;
      const m = new THREE.Mesh(polyGeometry(f.pts, f), M.volume);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
  }

  // grepen
  const holds = [];
  const problems = [];
  let spin = 0;
  for (const [pi, p] of ZAAL.problemen.entries()) {
    const sec = byId[p.sectie];
    const parsed = parseProblem(p);
    const H = {};
    for (const [key, [u, v, type, opt = {}]] of Object.entries(p.grepen)) {
      let P, vl;
      if (opt.op && faces[opt.op]) { P = faces[opt.op]; vl = v; }
      else if (opt.op) { P = sec.panels.find((q) => q.seg === opt.op); vl = v; }
      else { P = panelAt(sec, v); vl = v - P.v0; }
      if (!P) throw new Error(`zaal: greep ${p.id}/${key} – onbekend vlak ${opt.op}`);
      const { geo, depth } = holdGeometry(type);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: p.kleur, roughness: 0.6, transparent: true }));
      const pos = at(P, u, vl, depth / 2);
      mesh.position.copy(pos);
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(P.U, P.V, P.N));
      // kleine willekeurige draaiing zoals op de natuurlijke wand (vast: zelfde zaal bij elke start), + pakrichting
      spin = (spin * 9301 + 49297) % 233280;
      const draai = opt.draai ?? (spin / 233280 - 0.5) * 0.4, pak = opt.pak ?? 0;
      mesh.rotateZ(draai + pak);
      mesh.castShadow = true;
      group.add(mesh);
      const hold = {
        id: holds.length, naam: `${p.id}/${key}`, type, pos: mesh.position.clone(), mesh, grip: HOLD_TYPES[type].grip,
        route: pi, role: 'zaal',
        // greepframe (frame.js): paneel gedraaid over de pakrichting (níet over draai: alleen uitzicht); oorsprong op het paneel
        frame: panelHoldFrame(at(P, u, vl, 0), P.U, P.V, P.N, pak),
        rot: draai, // (matchbreedte, holds.js shareOffset: draaiing rond de normaal, zoals mesh.rotation.z op de natuurlijke wand)
        zaal: { sectie: sec.id, vlak: P.key, u, v: vl, draai, pak, n: P.N.clone(), up: null, side: null },
      };
      hold.zaal.up = hold.frame.up.clone(); hold.zaal.side = hold.frame.side.clone(); // (volgen de pakrichting, Z1-fout)
      mesh.userData.hold = hold;
      holds.push(hold);
      H[key] = hold;
    }
    const get = (k) => {
      if (k === '-') return null;
      if (!H[k]) throw new Error(`zaal: probleem ${p.id} – onbekende greep ${k}`);
      return H[k];
    };
    problems.push({
      id: p.id, index: pi, sectie: sec.id, naam: p.naam, doel: p.doel, kleur: p.kleur, holds: Object.values(H),
      start: Object.fromEntries(Object.entries(parsed.start).map(([n, k]) => [n, get(k)])),
      beta: parsed.beta.map(([n, k]) => [n, get(k)]),
      top: get(parsed.top),
    });
  }
  // controle: grepen die elkaar raken (ontwerpfout in de gegevens)
  for (let i = 0; i < holds.length; i++) {
    for (let j = i + 1; j < holds.length; j++) {
      const d = holds[i].pos.distanceTo(holds[j].pos);
      if (d < 0.15) console.warn(`zaal: grepen ${holds[i].naam} en ${holds[j].naam} staan maar ${(d * 100).toFixed(0)} cm uit elkaar`);
    }
  }

  let cur = problems[0];
  const hall = {
    mode: 'zaal', seed: 0, group, holds, routes: [], sections: secs, problems, info: {},
    get problem() { return cur; },
    get start() { return cur.start; },
    get top() { return cur.top; },
    setProblem(id) { cur = problems.find((p) => p.id === id) || cur; return cur; },
    startFor: () => cur.start,
    betaFor: () => cur.beta.map(([n, h]) => [n, h]),
    section: (id) => byId[id],
    // camera voor een probleem: doel = midden van de startgrepen, positie = doel + vaste verschuiving per sectie
    cameraFor(p = cur) {
      const hs = Object.values(p.start);
      const target = hs.reduce((s, h) => s.add(h.pos), v3()).multiplyScalar(1 / hs.length);
      target.y += 0.2;
      const off = v3(...(byId[p.sectie].cam || [1, 0.5, 3.6]));
      return { target, pos: target.clone().add(off) };
    },
  };
  return hall;
}
