// Checking thicknesses per character (step "thicknesses", 2026-12-14): distribution of the skin vertices per sausage, in the T-pose.
// TD = await import('/tools/thickDiag.js'); await TD.stats('ErikaArcher.glb')
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { findBones } from '../src/rig.js';
import { skinSamples } from '../src/thickness.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const YAW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

export async function load(file) {
  const ch = (await loader.loadAsync('/assets/models/' + encodeURIComponent(file))).scene;
  ch.traverse((o) => { o.name = o.name.replace(/^mixamorig\d*:?/, 'mixamorig'); });
  ch.scale.setScalar(0.01);
  ch.quaternion.copy(YAW);
  ch.updateMatrixWorld(true);
  return { ch, B: findBones(ch) };
}

const pct = (a, p) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
export async function stats(file, opt = {}) {
  const { ch, B } = await load(file);
  const S = skinSamples(ch, B, opt);
  const out = {};
  for (const [k, s] of Object.entries(S)) {
    const all = s.map((x) => x.d), front = s.filter((x) => x.front).map((x) => x.d);
    out[k] = { n: all.length, p50: +pct(all, 0.5).toFixed(3), p90: +pct(all, 0.9).toFixed(3), p99: +pct(all, 0.99).toFixed(3),
      max: +Math.max(...all).toFixed(3), nF: front.length, f90: front.length ? +pct(front, 0.9).toFixed(3) : null,
      f99: front.length ? +pct(front, 0.99).toFixed(3) : null };
  }
  return out;
}

// Per sausage: which meshes, and how far the skin reaches forward / backward / sideways (percentile of the projection), and the radius
// per slice along the segment (t in 5 pieces).
export async function detail(file, p = 0.9) {
  const { ch, B } = await load(file);
  const S = skinSamples(ch, B);
  const out = {};
  for (const [k, s] of Object.entries(S)) {
    const meshes = {};
    for (const x of s) meshes[x.mesh] = (meshes[x.mesh] || 0) + 1;
    const q = (f) => +pct(s.map(f), p).toFixed(3);
    const slices = [0, 1, 2, 3, 4].map((i) => { const a = s.filter((x) => x.t >= i / 5 && x.t < (i + 1) / 5 + (i === 4 ? 1e-9 : 0)); return a.length ? +pct(a.map((x) => x.d), p).toFixed(3) : null; });
    out[k] = { meshes, front: q((x) => x.f), backward: q((x) => -x.f), lateral: q((x) => x.s), inside: q((x) => -x.s), up: q((x) => x.u), downward: q((x) => -x.u), slices };
  }
  return out;
}

// Image per character: skin vertices per sausage (colour), front view (x, y) and side view (z, y), with the sausages as outline
// for the radii in `radii` (same order as PART_NAMES). Returns a canvas; save() sends it to the pngsink.
const COL = { torso: '#e6194b', chest: '#f58231', head: '#911eb4', upperArm: '#3cb44b', forearm: '#008080', thigh: '#4363d8', shin: '#42d4f4', foot: '#9a6324' };
export async function sheet(file, radii = {}, old = {}, opt = {}) {
  const { ch } = await load(file);
  const S = skinSamples(ch, null, { keep: true });
  const segsOf = segments(ch);
  const W = 520, H = 760, sc = 380; // px per m
  const cv = document.createElement('canvas'); cv.width = 2 * W; cv.height = H;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, H);
  const y0 = H - 20, views = [[(p) => -p.x, W / 2], [(p) => -p.z, W + W / 2]];
  // the model itself (rendered grey), same scale: front view from −z (wall), side view from +x
  if (opt.model !== false) {
    const rd = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
    rd.setSize(W, H); rd.setPixelRatio(1);
    const sceneM = new THREE.Scene(); sceneM.add(new THREE.AmbientLight(0xffffff, 1.2)); const dl = new THREE.DirectionalLight(0xffffff, 1.5); dl.position.set(1, 2, -3); sceneM.add(dl);
    sceneM.add(ch);
    ch.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    for (const [i, pos] of [[0, new THREE.Vector3(0, 0, -5)], [1, new THREE.Vector3(5, 0, 0)]]) {
      const cam = new THREE.OrthographicCamera(-W / 2 / sc, W / 2 / sc, (H - 20) / sc, -20 / sc, 0.1, 20);
      cam.position.copy(pos); cam.lookAt(0, pos.y, 0);
      if (i === 1) { cam.position.set(5, 0, 0); cam.up.set(0, 1, 0); cam.lookAt(0, 0, 0); }
      rd.render(sceneM, cam);
      g.globalAlpha = 0.35; g.drawImage(rd.domElement, i * W, 0); g.globalAlpha = 1;
    }
    rd.dispose();
  }
  for (const [h, cx] of views) {
    for (const [k, s] of Object.entries(opt.dots === false ? {} : S)) {
      g.fillStyle = COL[k] + '55';
      for (const x of s) g.fillRect(cx + h(x.p) * sc, y0 - x.p.y * sc, 1.2, 1.2);
    }
    const capsule = (a, b, r, col, dash) => {
      g.strokeStyle = col; g.lineWidth = 1.5; g.setLineDash(dash);
      const ax = cx + h(a) * sc, ay = y0 - a.y * sc, bx = cx + h(b) * sc, by = y0 - b.y * sc;
      const RA = (typeof r === 'number' ? r : r[0]) * sc, RB = (typeof r === 'number' ? r : r[1]) * sc; // (cone: two radii)
      const L = Math.hypot(bx - ax, by - ay), nx = L ? -(by - ay) / L : 0, ny = L ? (bx - ax) / L : 0;
      g.beginPath(); g.arc(ax, ay, RA, 0, 7); g.stroke(); g.beginPath(); g.arc(bx, by, RB, 0, 7); g.stroke();
      g.beginPath(); g.moveTo(ax + nx * RA, ay + ny * RA); g.lineTo(bx + nx * RB, by + ny * RB);
      g.moveTo(ax - nx * RA, ay - ny * RA); g.lineTo(bx - nx * RB, by - ny * RB); g.stroke();
    };
    for (const [k, list] of Object.entries(segsOf)) for (const { a, b } of list) {
      if (old[k]) capsule(a, b, old[k], '#888', [4, 3]);
      if (radii[k]) capsule(a, b, radii[k], COL[k], []);
    }
  }

  g.setLineDash([]); g.fillStyle = '#000'; g.font = '16px sans-serif';
  g.fillText(file + ' – front view (from the wall) | side view (wall on the right)   grey dash = old fixed thicknesses, colour = thicknesses used (bodies.js THICK)', 10, 20);
  return cv;
}
import { PART_SEGS, measureThickness } from '../src/thickness.js';
export async function thick(file, pct) { const { ch, B } = await load(file); return measureThickness(ch, B, pct); }
function segments(ch) {
  const bone = (n) => ch.getObjectByName('mixamorig' + n), out = {};
  for (const [k, P] of Object.entries(PART_SEGS)) out[k] = (P.side ? ['Left', 'Right'] : ['']).map((s) => ({
    a: bone(s + P.seg[0]).getWorldPosition(new THREE.Vector3()), b: bone(s + P.seg[1]).getWorldPosition(new THREE.Vector3()) }));
  return out;
}
export async function save(cv, name, port = 8148) {
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  return (await fetch(`http://127.0.0.1:${port}/save?name=${name}`, { method: 'POST', body: blob })).text();
}
