import * as Same from '../sameMath.js';
import * as THREE from 'three';
import { holdGeometry } from '../holdShapes.js';
import { HOLD_TYPES } from '../holds.js';
import { HALL_DEF } from './layout.js';
import { WAYS } from './ways.js';
import { panelHoldFrame } from '../frame.js';
import { hallBlocks, unionShape } from './hallShape.js';

/*
 * Building the test hall from the data of layout.js: panels, volumes, holds (in the frame of their panel), crash pads,
 * signs. Returns a "wall" object with the same shape as fixedWall.js: { holds, top, startFor, … } + the hall things
 * (problems, setProblem, sections, betaFor, waysFor).
 *
 * Step a2: the hall also has its SHAPE for the body (`hall.shape`, hallShape.js: union of convex blocks built from the same
 * data as the meshes); main.js switches to it with wall.use(hall.shape) (wallShape.js). Holds have their
 * hold frame (frame.js) and `hold.hallInfo`.
 *
 * Rock texture: "Rock Face" from Poly Haven (Greg Zaal, Dario Barresi), licence CC0 (public domain),
 * https://polyhaven.com/a/rock_face – scaled down to 512 px (assets/textures/rock_face_*_512.jpg). Looks only.
 */

const LINK_COLOR = 0x9a948c; // grey: hold that belongs to no problem
const UP = new THREE.Vector3(0, 1, 0);
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DEG = Math.PI / 180;

// Frame of a face with normal N: U = sideways (horizontal, left → right as seen by the climber), V = up along the
// face (on a roof: towards the lip), N = out of the wall. o = origin.
export function faceFrame(o, N) {
  N = N.clone().normalize();
  const U = Math.abs(N.y) > 0.999 ? v3(1, 0, 0) : v3().crossVectors(UP, N).normalize();
  const V = v3().crossVectors(N, U).normalize();
  return { o: o.clone(), U, V, N };
}
const at = (P, u, v, n = 0) => P.o.clone().addScaledVector(P.U, u).addScaledVector(P.V, v).addScaledVector(P.N, n);

// ---------- Shape of the sections ----------
// Every section: x0 (left edge), width, panels (flat parts with frame and dimensions) and a fixed "body" (block behind the
// panels) to close off the sides and the top.
function layoutSections() {
  const out = [];
  let x = 0, later = false; // later: behind the passage (layout.js)
  for (const s of HALL_DEF.sectionDefs) {
    if (s.gap) { x += s.gap; later = true; }
    const sec = { ...s, later, panels: [] };
    if (s.profileDef) {
      sec.faceWidth = s.faceWidth;
      sec.x0 = x;
      const cx = x + s.faceWidth / 2;
      let y = 0, z = 0, v = 0;
      const pts = [[0, 0]];
      s.profileDef.forEach(([angleDeg, len], k) => {
        const d = v3(0, Same.cos(angleDeg * DEG), Same.sin(angleDeg * DEG));
        const N = v3().crossVectors(v3(1, 0, 0), d); // = (0, −dz, dy): out of the wall
        const P = faceFrame(v3(cx, y, z), N);
        P.V.copy(d); // (equal to faceFrame, but exactly the direction of the profile)
        Object.assign(P, { w: s.faceWidth, len, v0: v, seg: k, key: `${s.id}.${k}` });
        sec.panels.push(P);
        y += d.y * len; z += d.z * len; v += len;
        pts.push([z, y]);
      });
      sec.profilePts = pts;
      sec.vLen = v;
      x += s.faceWidth;
    } else {
      // inside corner (V inward) or arete (point outward): two vertical faces of `faceWidth` m
      const { kindName, opening, faceWidth } = s.faceDefs;
      const half = (opening / 2) * DEG;
      // direction of face L from the left to the middle (the corner/arete), in the xz plane
      const inward = kindName === 'insideCorner';
      const dx = Same.sin(half), dz = Same.cos(half);
      // inside corner: L goes back (−z) to the corner; arete: L comes forward (+z) to the edge
      const dL = inward ? v3(dx, 0, -dz) : v3(Same.cos(half), 0, Same.sin(half));
      const dR = inward ? v3(dx, 0, dz) : v3(Same.cos(half), 0, -Same.sin(half));
      const width = (dL.x + dR.x) * faceWidth;
      sec.faceWidth = width;
      sec.x0 = x;
      const A = v3(x, 0, 0), M = A.clone().addScaledVector(dL, faceWidth), B = M.clone().addScaledVector(dR, faceWidth);
      for (const [key, from, d] of [['L', A, dL], ['R', M, dR]]) {
        const N = v3().crossVectors(d, UP); // d × up = out of the wall (towards the climber)
        const P = faceFrame(from.clone().addScaledVector(d, faceWidth / 2), N);
        Object.assign(P, { w: faceWidth, len: HALL_DEF.heightKey, v0: 0, seg: key, key: `${s.id}.${key}` });
        sec.panels.push(P);
      }
      sec.topPts = [[A.x, A.z], [M.x, M.z], [B.x, B.z]];
      x += width;
    }
    out.push(sec);
  }
  // shift the whole hall so that the vertical section S2 is around x = 0 (same spot as the natural wall)
  const s2 = out.find((s) => s.id === 'S2');
  const shift = -(s2.x0 + s2.faceWidth / 2);
  for (const s of out) {
    s.x0 += shift;
    for (const P of s.panels) P.o.x += shift;
    if (s.topPts) for (const p of s.topPts) p[0] += shift;
  }
  return out;
}

// Panel and local v of a hold in a profile section (v continuous along the profile)
function panelAt(sec, v) {
  for (const P of sec.panels) if (v <= P.v0 + P.len + 1e-9) return P;
  return sec.panels[sec.panels.length - 1];
}

// ---------- Volumes: faces (polygons) in world coordinates ----------
function volumeFaces(vol, P) {
  const { u, v, b, h, d } = vol, L = u - b / 2, R = u + b / 2, Bo = v - h / 2, T = v + h / 2;
  const p = (uu, vv, nn) => at(P, uu, vv - P.v0, nn);
  let faces;
  if (vol.shapeKind === 'prism') {
    const A = p(L, Bo, 0), B = p(R, Bo, 0), C = p(R, T, 0), D = p(L, T, 0), E = p(L, v, d), F = p(R, v, d);
    faces = { bottom: [A, B, F, E], top: [E, F, C, D], left: [A, E, D], right: [B, C, F] };
  } else if (vol.shapeKind === 'pyramid') {
    const A = p(L, Bo, 0), B = p(R, Bo, 0), C = p(R, T, 0), D = p(L, T, 0), X = p(u, v, d);
    faces = { bottom: [A, B, X], right: [B, C, X], top: [C, D, X], left: [D, A, X] };
  } else { // box
    const A = p(L, Bo, 0), B = p(R, Bo, 0), C = p(R, T, 0), D = p(L, T, 0);
    const A2 = p(L, Bo, d), B2 = p(R, Bo, d), C2 = p(R, T, d), D2 = p(L, T, d);
    faces = { front: [A2, B2, C2, D2], top: [D2, C2, C, D], bottom: [A, B, B2, A2], left: [A, A2, D2, D], right: [B, C, C2, B2] };
  }
  const center = p(u, v, d / 3);
  const out = {};
  for (const [name, pts] of Object.entries(faces)) {
    const c = pts.reduce((s, q) => s.add(q), v3()).multiplyScalar(1 / pts.length);
    // normal (Newell), pointing outward (away from the centre of the volume)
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
const TEX_M = 1.4; // m per repeat of the texture

// flat polygon (convex, in order) as triangles, with uv in metres along frame F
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
// rectangular panel (frame P with width w, length len, bottom edge at the middle P.o)
function panelGeometry(P) {
  const a = at(P, -P.w / 2, 0), b = at(P, P.w / 2, 0), c = at(P, P.w / 2, P.len), d = at(P, -P.w / 2, P.len);
  const F = { ...P, o: at(P, 0, -P.v0) }; // uv continuous over the kinks (v from the floor)
  return polyGeometry([a, b, c, d], F);
}

// the "body" of a section: block behind the panels (sides + top closed)
function sectionBody(sec) {
  const shape = new THREE.Shape();
  let geo;
  if (sec.profilePts) {
    // profile in (−z, y), extruded along x
    const pts = sec.profilePts, zb = Math.min(...pts.map((p) => p[0])) - 0.4, top = pts[pts.length - 1][1];
    shape.moveTo(-pts[0][0], pts[0][1]);
    for (const [z, y] of pts.slice(1)) shape.lineTo(-z, y);
    shape.lineTo(-zb, top);
    shape.lineTo(-zb, 0);
    geo = new THREE.ExtrudeGeometry(shape, { depth: sec.faceWidth, bevelEnabled: false });
    geo.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, sec.x0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1));
  } else {
    // top view in (x, −z), extruded along y
    const pts = sec.topPts, zb = Math.min(...pts.map((p) => p[1])) - 0.4;
    shape.moveTo(pts[0][0], -pts[0][1]);
    for (const [x, z] of pts.slice(1)) shape.lineTo(x, -z);
    shape.lineTo(pts[pts.length - 1][0], -zb);
    shape.lineTo(pts[0][0], -zb);
    geo = new THREE.ExtrudeGeometry(shape, { depth: HALL_DEF.heightKey, bevelEnabled: false });
    geo.applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1));
  }
  geo.computeVertexNormals();
  return geo;
}

// sign with the name of the section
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

// ---------- Parsing problems ----------
const LIMB_ORDER = ['lh', 'rh', 'lf', 'rf'];
const movesOf = (text) => text.trim().split(/\s+/).map((s) => s.split(':'));
function parseProblem(p) {
  const start = p.start.trim().split(/\s+/);
  const beta = movesOf(p.beta);
  const lastHand = [...beta].reverse().find(([n, g]) => n[1] === 'h' && g !== '-');
  return { start: Object.fromEntries(LIMB_ORDER.map((n, k) => [n, start[k]])), beta, top: p.top || lastHand[1] };
}

// ---------- The hall ----------
export function createHall(scene) {
  const group = new THREE.Group();
  scene.add(group);
  const M = rockMaterials();
  const secs = layoutSections();
  const byId = Object.fromEntries(secs.map((s) => [s.id, s]));

  // panels + body + signs + crash pads
  const matMat = new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: 0.85 });
  for (const s of secs) {
    const body = new THREE.Mesh(sectionBody(s), M.body);
    body.castShadow = body.receiveShadow = true;
    body.userData.backing = true; // (behind the panels: not a surface that is seen)
    group.add(body);
    for (const P of s.panels) {
      const m = new THREE.Mesh(panelGeometry(P), M.face);
      m.receiveShadow = true;
      group.add(m);
    }
    const maxZ = Math.max(0, ...s.panels.map((P) => Math.max(P.o.z, at(P, 0, P.len).z)));
    const topY = Math.max(...s.panels.map((P) => at(P, 0, P.len).y));
    const sign = signMesh(`${s.id} · ${s.displayName}`);
    const backZ = Math.min(...s.panels.map((P) => Math.min(P.o.z, at(P, 0, P.len).z)));
    sign.position.set(s.x0 + s.faceWidth / 2, topY + 0.35, backZ - 0.05);
    group.add(sign);
    // crash pad: from the wall to 1.8 m beyond the furthest point of the section
    const back = s.later && s.topPts ? Math.max(0, ...s.topPts.map((p) => -p[1])) : 0; // (a wide open corner: the pad goes into it, the walls hide the rest)
    const depth = maxZ + 1.8 + back, mat = new THREE.Mesh(new THREE.BoxGeometry(s.faceWidth - 0.02, HALL_DEF.mat, depth), matMat);
    mat.position.set(s.x0 + s.faceWidth / 2, HALL_DEF.mat / 2, 0.03 - back + depth / 2);
    mat.receiveShadow = true;
    group.add(mat);
    s.center = v3(s.x0 + s.faceWidth / 2, 1.8, maxZ / 2);
  }

  // floor of the hall
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 40), new THREE.MeshStandardMaterial({ color: 0xa9a49c, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = 10;
  floor.receiveShadow = true;
  scene.add(floor);

  // volumes
  const faces = {}, volFaces = {}, volPanels = {};
  for (const vol of HALL_DEF.volumes) {
    const sec = byId[vol.sectionId];
    const P = panelAt(sec, vol.v), F = volumeFaces(vol, P);
    volFaces[vol.id] = F; volPanels[vol.id] = P;
    for (const [name, f] of Object.entries(F)) {
      faces[`${vol.id}.${name}`] = f;
      const m = new THREE.Mesh(polyGeometry(f.pts, f), M.volume);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
  }

  // holds
  const holds = [];
  const problems = [];
  // one hold on section `sec` from its data [u, v, type, opt]; route = index of its problem, −1 = linking hold
  const addHold = (sec, displayName, [u, v, type, opt = {}], colorId, route, turn) => {
    let P, vl;
    if (opt.on && faces[opt.on]) { P = faces[opt.on]; vl = v; }
    else if (opt.on) { P = sec.panels.find((q) => q.seg === opt.on); vl = v; }
    else { P = panelAt(sec, v); vl = v - P.v0; }
    if (!P) throw new Error(`hall: hold ${displayName} – unknown face ${opt.on}`);
    const { geo, depth } = holdGeometry(type);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: colorId, roughness: 0.6, transparent: true }));
    const pos = at(P, u, vl, depth / 2);
    mesh.position.copy(pos);
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(P.U, P.V, P.N));
    const holdTurn = opt.holdTurn ?? turn, grabAngle = opt.grabAngle ?? 0;
    { const h = (holdTurn + grabAngle) / 2; mesh.quaternion.multiply(new THREE.Quaternion(0, 0, Same.sin(h), Same.cos(h))); } // rotateZ, with sin and cos that are the same in every browser: the box of the hold (rig.js) follows from it
    mesh.castShadow = true;
    group.add(mesh);
    const hold = {
      id: holds.length, displayName, type, pos: mesh.position.clone(), mesh, grip: HOLD_TYPES[type].grip,
      route, role: 'hall',
      // hold frame (frame.js): panel rotated by the grip direction (not by holdTurn: looks only); origin on the panel
      frame: panelHoldFrame(at(P, u, vl, 0), P.U, P.V, P.N, grabAngle),
      rot: holdTurn, // (match width, holds.js shareOffset: rotation about the normal, like mesh.rotation.z on the natural wall)
      hallInfo: { sectionId: sec.id, faceKey: P.key, u, v: vl, holdTurn, grabAngle, n: P.N.clone(), up: null, side: null },
    };
    hold.hallInfo.up = hold.frame.up.clone(); hold.hallInfo.side = hold.frame.side.clone(); // (follow the grip direction, Z1 bug)
    mesh.userData.hold = hold;
    holds.push(hold);
    return hold;
  };
  let spin = 0;
  for (const [pi, p] of HALL_DEF.problemDefs.entries()) {
    const sec = byId[p.sectionId];
    const parsed = parseProblem(p);
    const H = {};
    for (const [key, def] of Object.entries(p.holdCount)) {
      // small random rotation like on the natural wall (fixed: same hall at every start), + grip direction
      spin = (spin * 9301 + 49297) % 233280;
      H[key] = addHold(sec, `${p.id}/${key}`, def, p.colorId, pi, (spin / 233280 - 0.5) * 0.4);
    }
    const get = (k) => {
      if (k === '-') return null;
      if (!H[k]) throw new Error(`hall: problem ${p.id} – unknown hold ${k}`);
      return H[k];
    };
    problems.push({
      id: p.id, index: pi, sectionId: sec.id, displayName: p.displayName, goalText: p.goalText, colorId: p.colorId, holds: Object.values(H),
      start: Object.fromEntries(Object.entries(parsed.start).map(([n, k]) => [n, get(k)])),
      beta: parsed.beta.map(([n, k]) => [n, get(k)]),
      ways: (WAYS[p.id] ?? [['Way 1', p.beta]]).map(([name, moves, costs]) => ({ name, moves: movesOf(moves).map(([n, k]) => [n, get(k)]), costs: costs?.split(' ').map(Number) })),
      top: get(parsed.top),
    });
  }
  // linking holds: after all problem holds (their numbers are stored in saved moves), no random rotation
  for (const link of HALL_DEF.linkHolds) {
    for (const [key, def] of Object.entries(link.holdCount)) addHold(byId[link.sectionId], `link/${key}`, def, LINK_COLOR, -1, 0);
  }
  // check: holds that touch each other (design error in the data)
  for (let i = 0; i < holds.length; i++) {
    for (let j = i + 1; j < holds.length; j++) {
      const d = holds[i].pos.distanceTo(holds[j].pos);
      if (d < 0.15) console.warn(`hall: holds ${holds[i].displayName} and ${holds[j].displayName} are only ${(d * 100).toFixed(0)} cm apart`);
    }
  }

  // the shape for the body (step a2): blocks of all sections and volumes
  const shape = unionShape(hallBlocks(secs, volFaces, volPanels, HALL_DEF.heightKey));

  let cur = problems[0];
  const hall = {
    mode: 'hall', seed: 0, group, holds, routes: [], sections: secs, problems, info: {}, shape, floor: HALL_DEF.mat,
    get problem() { return cur; },
    get start() { return cur.start; },
    get top() { return cur.top; },
    setProblem(id) { cur = problems.find((p) => p.id === id) || cur; return cur; },
    startFor: () => cur.start,
    betaFor: () => cur.beta.map(([n, h]) => [n, h]),
    waysFor: () => cur.ways, // what "show me" can play (ways.js)
    section: (id) => byId[id],
    // camera for a problem: target = centre of the start holds, position = target + fixed offset per section
    cameraFor(p = cur) {
      const hs = Object.values(p.start);
      const target = hs.reduce((s, h) => s.add(h.pos), v3()).multiplyScalar(1 / hs.length);
      target.y += 0.2;
      const off = v3(...(byId[p.sectionId].cam || [1, 0.5, 3.6]));
      return { target, pos: target.clone().add(off) };
    },
  };
  return hall;
}
