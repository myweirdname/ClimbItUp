// Hall step b0: the START POSITION of every problem of the test hall (one rest pose on the 4 start holds, no climbing yet).
// Same start as row (j) (tools/hallRow.js / regress.playOne: reset + FIRST_REST of rest frames, own climber with test mode, the real
// hall shape), then measured and shown:
//   - hovering per hand/foot (limbError), deepest body part in the wall (real shape, thicknesses of the character);
//   - pelvis and torso lean relative to GRAVITY and relative to the PANEL of the stance frame (+ = top of the body away from the wall);
//   - hip bone–wall distance; centre of mass (segment masses, de Leva 1996) relative to the support point of the feet,
//     horizontal (perpendicular to g): sideways and deep (+ = further from the wall than the feet);
//   - foot variant, hip/knee/ankle angles (Anatomy.angles), sole angle (+ = heel lower than in the T-pose: "heel low");
//   - safety nets during the rest (steepen, push, clavicle, wallSafe), stance.fails, what the rules say about the start stance.
// Pictures: per problem a side view (orthographic, along the horizontal of the stance frame, wall see-through, plumb line from the
// centre of mass) and an oblique view, all on one sheet, saved through the local png sink (.claude/pngsink.py).
//
//   const SP = await import('/tools/startPose.js');
//   const r = await SP.measureAll();              // 18 problems, Erika (numbers only)
//   SP.text(r)                                     // table as text
//   await SP.sheet(r, { name: 'b0-before.png', port: 8158 })   // overview sheet (needs r from measureAll with pictures: true)
import * as THREE from 'three';
import { getHall, climberFor, FILES } from './hallRow.js';
import { wall as shape } from '../src/wallShape.js';
import { wp, bodySegments, penetration, footVariant } from '../src/rig.js';
import { LIMBS, isHand, contactsOf } from '../src/rules.js';
import * as R from './regress.js';

const DT = 1 / 30, FIRST_REST = 1;
const DEG = 180 / Math.PI, UP = new THREE.Vector3(0, 1, 0);
const r1 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 10) / 10);

// de Leva (1996), male: mass fraction and centre of mass as a fraction from the proximal end of the segment
const SEG_MASS = { head: 0.0694, trunk: 0.4346, upperArm: 0.0271, forearm: 0.0162, hand: 0.0061, thigh: 0.1416, shank: 0.0433, foot: 0.0137 };
const lerp = (a, b, t) => a.clone().lerp(b, t);
// Centre of mass from the segments (bones as segment ends; head and hand approximated: the model has no head top / hand centre
// as a measured point – head = head bone + 10 cm along the neck→head direction, hand = halfway wrist→middle finger root)
export function segmentCom(c) {
  const B = c.B, parts = [];
  const neck = wp(B.neck || B.head), head = wp(B.head), hipMid = lerp(wp(B.lf[0]), wp(B.rf[0]), 0.5);
  const headC = head.clone().addScaledVector(head.clone().sub(neck).normalize(), 0.1);
  parts.push([SEG_MASS.head, headC], [SEG_MASS.trunk, lerp(neck, hipMid, 0.4486)]);
  for (const n of ['lh', 'rh']) {
    const [s, e, w] = B[n].map(wp), g = B[n + 'Grip'];
    parts.push([SEG_MASS.upperArm, lerp(s, e, 0.5772)], [SEG_MASS.forearm, lerp(e, w, 0.4574)],
      [SEG_MASS.hand, g && g.mid ? lerp(w, wp(g.mid), 0.5) : w]);
  }
  for (const n of ['lf', 'rf']) {
    const [h, k, a, t] = B[n].map(wp);
    parts.push([SEG_MASS.thigh, lerp(h, k, 0.4095)], [SEG_MASS.shank, lerp(k, a, 0.4459)], [SEG_MASS.foot, lerp(a, t, 0.5)]);
  }
  const m = parts.reduce((s, [w]) => s + w, 0), com = new THREE.Vector3();
  for (const [w, p] of parts) com.addScaledVector(p, w / m);
  return com;
}

// rest pose (bind pose) of a bone in the space of the skinned mesh: for the flat-foot reference
function restPos(c, bone) {
  let out = null;
  c.character.traverse((o) => {
    if (out || !o.isSkinnedMesh) return;
    const i = o.skeleton.bones.indexOf(bone);
    if (i >= 0) out = new THREE.Vector3().setFromMatrixPosition(o.skeleton.boneInverses[i].clone().invert());
  });
  return out;
}
const elev = (d) => Math.atan2(d.y, Math.hypot(d.x, d.z)) * DEG; // angle above the horizontal (degrees)

// lean of direction d in the plane (gravity up, horizontal wall normal): + = top away from the wall
function leanG(d, nh) { return Math.atan2(d.dot(nh), d.dot(UP)) * DEG; }
function leanF(d, F) { return Math.atan2(d.dot(F.n), d.dot(F.v)) * DEG; }

// one problem: reset + rest exactly as playOne, then measure (synchronous after loading: nothing of the game runs in between)
export async function measure(id, { file = FILES[0], view = null } = {}) {
  const H = getHall(), c = await climberFor(file);
  H.setProblem(id);
  c.obstacles = H.holds;
  shape.use(H.shape);
  try {
    const nets = { steepen: 0, push: 0, clavicle: 0, wallSafe: 0, fallback: 0 };
    c.reset(H.startFor(file));
    for (let t = 0; t < FIRST_REST; t += DT) {
      do { c.update(DT, { x: 0, y: 0 }, R.BUDGET); } while (c.frameJob);
      if (c.steepNow > 0) nets.steepen++;
      if (c.pushNow > 0) nets.push++;
      if (c.clavNow > 0.01) nets.clavicle++;
      if (c.safetyNow > 0) nets.wallSafe++;
      if (c.safetyFallback > 0) nets.fallback++;
    }
    const out = { id, section: H.problem.sectionId, nets };
    const F = c.standF, B = c.B, an = c.anat;
    out.panel = r1(-Math.asin(Math.max(-1, Math.min(1, F.n.y))) * DEG); // angle of the stance frame's panel (+ = overhanging)
    const nh = new THREE.Vector3(F.n.x, 0, F.n.z).normalize(); // horizontal direction away from the wall
    const side = new THREE.Vector3().crossVectors(UP, nh).normalize(); // horizontal along the wall
    // hovering, wall
    out.hover = Object.fromEntries(LIMBS.map((n) => [n, r1(c.limbError(n) * 100)]));
    let deep = 0, part = '';
    for (const [name, a, b, rad, limb] of bodySegments(B)) {
      const l = limb && c.limbs[limb];
      const p = penetration(a, b, rad, H.holds, l ? [l.hold].filter(Boolean) : null);
      if (p.wall > deep) { deep = p.wall; part = name; }
    }
    out.wall = { cm: r1(deep * 100), part };
    // pelvis and torso
    const P = an.axes(B.hips), T = an.axes(an.chest), hips = wp(B.hips), neck = wp(B.neck || B.head);
    const trunk = neck.clone().sub(hips).normalize();
    out.pelvis = { g: r1(leanG(P.u, nh)), panel: r1(leanF(P.u, F)) };
    out.chest = { g: r1(leanG(T.u, nh)), panel: r1(leanF(T.u, F)) };
    out.trunk = { g: r1(leanG(trunk, nh)), panel: r1(leanF(trunk, F)) }; // line hip bone → neck
    out.hipWall = r1(shape.dist(hips) * 100);
    out.chestWall = r1(shape.dist(wp(an.chest)) * 100);
    // centre of mass vs. support point of the feet: the ball of the foot (toe base bone), where the shoe presses on the hold.
    // (deepAnkle: the same vs. the ankle, which stands ~10 cm further from the wall – the reference of the first b0 measurement)
    const com = segmentCom(c), feet = ['lf', 'rf'].filter((n) => c.limbs[n].hold);
    out.com = { wall: r1(shape.dist(com) * 100), old: r1(shape.dist(c.com) * 100) };
    if (feet.length) {
      const sp = new THREE.Vector3(), sa = new THREE.Vector3();
      for (const n of feet) { sp.add(wp(B[n][3])); sa.add(wp(B[n][2])); }
      sp.divideScalar(feet.length); sa.divideScalar(feet.length);
      const d = com.clone().sub(sp);
      out.com.side = r1(d.dot(side) * 100);
      out.com.deep = r1(d.dot(nh) * 100);
      out.com.height = r1(d.dot(UP) * 100);
      out.com.deepAnkle = r1(com.clone().sub(sa).dot(nh) * 100);
    }
    // legs, feet
    const A = an.angles();
    out.legs = {};
    for (const n of ['lf', 'rf']) {
      const [, , ank, toe] = B[n], rest = elev(restPos(c, toe).sub(restPos(c, ank)));
      const sole = elev(wp(toe).sub(wp(ank))) - rest;
      out.legs[n] = { variant: c.stance?.feet?.[n] != null ? footVariant(c.stance.feet[n]) : '-',
        hip: r1(A[n].flex), knee: r1(A[n].kflex), ankle: r1(A[n].dorsi), sole: r1(sole) };
    }
    out.arms = Object.fromEntries(['lh', 'rh'].map((n) => [n, { elbow: r1(A[n].eflex) }]));
    // stance
    const s = c.stance || {};
    out.stance = { tech: s.tech, fails: s.fails || [], par: s.par ? s.par.map((v, i) => (i < 3 ? r1(v * 100) : r1(v * DEG))) : null, parts: s.parts };
    const pl = c.rules.plan(contactsOf(c.limbs));
    out.rules = { viol: r1(pl.viol * 100), cost: r1(pl.cost) };
    out._com = com; out._F = F; out._nh = nh; out._side = side;
    if (view) view(out, c, H);
    return out;
  } finally { shape.use(null); }
}

// ---------- pictures ----------
let rend = null, lit = false;
function renderer(w, h) {
  if (!rend) rend = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  rend.setPixelRatio(1);
  rend.setSize(w, h, false);
  return rend;
}
function lights(scene) {
  if (lit) return;
  lit = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
  const d = new THREE.DirectionalLight(0xffffff, 1.8);
  d.position.set(2, 5, 6);
  scene.add(d);
  scene.background = new THREE.Color(0xe9edf2);
}
// wall see-through (holds of the problem stay solid)
function seeThrough(H, on) {
  const holdMeshes = new Set(H.holds.map((h) => h.mesh));
  H.group.traverse((o) => {
    if (!o.isMesh || holdMeshes.has(o)) return;
    for (const m of [].concat(o.material)) {
      if (m.userData.op0 == null) m.userData.op0 = { op: m.opacity, tr: m.transparent, dw: m.depthWrite };
      m.transparent = on ? true : m.userData.op0.tr; m.opacity = on ? 0.22 : m.userData.op0.op; m.depthWrite = on ? false : m.userData.op0.dw;
      m.needsUpdate = true;
    }
  });
}
// markers: centre of mass (red ball + plumb line), support point of the feet (green), stance-frame normal at the hip (blue)
function markers(scene, o, c) {
  const g = new THREE.Group();
  const ball = (p, col, r = 0.035) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), new THREE.MeshBasicMaterial({ color: col, depthTest: false })); m.position.copy(p); m.renderOrder = 10; g.add(m); };
  const line = (a, b, col) => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: col, depthTest: false })); l.renderOrder = 10; g.add(l); };
  ball(o._com, 0xff2020);
  line(o._com, o._com.clone().add(new THREE.Vector3(0, -2.2, 0)), 0xff2020);
  const feet = ['lf', 'rf'].filter((n) => c.limbs[n].hold);
  if (feet.length) { const sp = new THREE.Vector3(); for (const n of feet) sp.add(wp(c.B[n][2])); ball(sp.divideScalar(feet.length), 0x10a010, 0.03); }
  scene.add(g);
  return g;
}
// two views of the current pose into canvas ctx at (x, y), each w × h
function draw(ctx, x, y, w, h, o, c, H, front = false) {
  const scene = H.group.parent;
  lights(scene);
  const hips = wp(c.B.hips), head = wp(c.B.head);
  const tgt = hips.clone().lerp(head, 0.3);
  const mk = markers(scene, o, c);
  const r = renderer(w, h);
  // side view: orthographic, looking along the horizontal of the wall (from the right), wall see-through
  seeThrough(H, true);
  const half = 1.25, cam = new THREE.OrthographicCamera(-half * w / h, half * w / h, half, -half, 0.05, 20);
  cam.position.copy(tgt).addScaledVector(o._side, 6).addScaledVector(o._nh, 0.0);
  cam.up.set(0, 1, 0);
  cam.lookAt(tgt);
  r.render(scene, cam);
  ctx.drawImage(r.domElement, x, y, w, h);
  // oblique view: perspective, front right and a bit above, wall solid
  seeThrough(H, false);
  const pc = new THREE.PerspectiveCamera(40, w / h, 0.05, 30);
  pc.position.copy(tgt).addScaledVector(o._nh, 2.6).addScaledVector(o._side, 1.9).add(new THREE.Vector3(0, 0.6, 0));
  pc.lookAt(tgt);
  r.render(scene, pc);
  ctx.drawImage(r.domElement, x + w, y, w, h);
  if (front) { // front view (from the climber's back, straight along the wall normal)
    const fc = new THREE.PerspectiveCamera(40, w / h, 0.05, 30);
    fc.position.copy(tgt).addScaledVector(o._nh, 3.4).add(new THREE.Vector3(0, 0.2, 0));
    fc.lookAt(tgt);
    r.render(scene, fc);
    ctx.drawImage(r.domElement, x + 2 * w, y, w, h);
  }
  scene.remove(mk);
}

export const IDS = () => getHall().problems.map((p) => p.id);

// measure all problems and draw the overview sheet: cols problems per row, each problem = side | oblique
export async function measureAll({ ids = null, file = FILES[0], pictures = true, w = 260, h = 340, cols = 6, name = null, port = 8158, front = false } = {}) {
  await climberFor(file);
  const list = ids || IDS();
  const rows = Math.ceil(list.length / cols), lab = 22, k = front ? 3 : 2;
  const cv = document.createElement('canvas');
  cv.width = cols * k * w; cv.height = rows * (h + lab);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  const res = [];
  for (const [i, id] of list.entries()) {
    const x = (i % cols) * k * w, y = Math.floor(i / cols) * (h + lab);
    const o = await measure(id, { file, view: pictures ? (oo, c, H) => draw(ctx, x, y + lab, w, h, oo, c, H, front) : null });
    if (pictures) {
      ctx.fillStyle = '#111'; ctx.font = 'bold 15px sans-serif';
      ctx.fillText(`${id}  (${o.panel}°)  pelvis g ${o.pelvis.g}° / panel ${o.pelvis.panel}°  CoM deep ${o.com.deep ?? '-'} cm`, x + 6, y + 16);
      ctx.strokeStyle = '#999'; ctx.strokeRect(x, y + lab, k * w, h);
    }
    for (const k of Object.keys(o)) if (k[0] === '_') delete o[k];
    res.push(o);
  }
  if (pictures && name) await save(cv, name, port);
  res.canvas = cv;
  return res;
}
export async function save(cv, name, port = 8158) {
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
  return fetch(`http://127.0.0.1:${port}/save?name=${name}`, { method: 'POST', body: blob }).then((r) => r.status);
}

// table as text (markdown)
export function text(res) {
  const head = '| problem | panel ° | hover lh/rh/lf/rf cm | wall cm (part) | pelvis g/panel ° | chest g/panel ° | hip–wall cm | CoM side/deep/height cm | CoM–wall (old) cm | feet | hip/knee/ankle/sole ° (lf; rf) | nets st/pu/cl/ws | fails | rules viol | tech, par z/yaw/roll/pitch/flex |';
  const sep = '|' + head.split('|').slice(1, -1).map(() => '---').join('|') + '|';
  const rows = res.map((o) => {
    const L = o.legs, f = (n) => `${L[n].hip}/${L[n].knee}/${L[n].ankle}/${L[n].sole}`;
    const p = o.stance.par;
    return `| ${o.id} | ${o.panel} | ${LIMBS.map((n) => o.hover[n]).join('/')} | ${o.wall.cm}${o.wall.cm > 0 ? ` (${o.wall.part})` : ''} | ${o.pelvis.g}/${o.pelvis.panel} | ${o.chest.g}/${o.chest.panel} | ${o.hipWall} | ${o.com.side ?? '-'}/${o.com.deep ?? '-'}/${o.com.height ?? '-'} | ${o.com.wall} (${o.com.old}) | ${L.lf.variant}/${L.rf.variant} | ${f('lf')}; ${f('rf')} | ${o.nets.steepen}/${o.nets.push}/${o.nets.clavicle}/${o.nets.wallSafe} | ${o.stance.fails.join(', ') || '-'} | ${o.rules.viol} | ${o.stance.tech} ${p ? [p[2], p[3], p[4], p[5], p[6]].join('/') : '-'} |`;
  });
  return [head, sep, ...rows].join('\n');
}
