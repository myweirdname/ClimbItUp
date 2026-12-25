// Pictures of computed stances on the model, two sides each (test helper, in the page ?wall=hall&body=new&ahead=0).
//   const B = await import('./tools/roofShots.js');
//   await B.shots([{ on, v, frame, label }], { name, port, cols })   one sheet: per stance from behind (she faces the wall) and from the side
//   await B.film(list of { steps }, …)                               see below: the frames of moves, as sheets of moments
import * as THREE from 'three';
import { makeProblem } from '../src/stanceCost.js';
import { makeSituation, pathSituations } from '../src/situation.js';
import { makeMove, frames, poseAt } from '../src/movePath.js';
import { drawPose, gripsAt } from '../src/poseRig.js';
import { wall as shape } from '../src/wallShape.js';
const LIMBS = ['lh', 'rh', 'lf', 'rf'], W = 380, H = 520; let rend = null;
const VIEWS = { behind: [0.55, -0.25, 1], side: [-1, -0.12, 0.12] };
function shoot(g, x, y, c, view, at) {
  const { scene } = window.game; rend ||= new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); rend.setPixelRatio(1); rend.setSize(W, H);
  const cam = new THREE.PerspectiveCamera(46, W / H, view === 'side' ? 2.8 : 0.4, 50), d = /* (from the side: cut away what stands in front of her) */ new THREE.Vector3(...VIEWS[view]).normalize(); cam.position.copy(at).addScaledVector(d, 3.9); cam.lookAt(at);
  const lamp = new THREE.HemisphereLight(0xffffff, 0xaab0b8, 2.4); scene.add(lamp); rend.render(scene, cam); scene.remove(lamp); g.drawImage(rend.domElement, x, y);
}
const text = (g, s, x, y) => { g.fillStyle = '#000'; g.font = '17px sans-serif'; s.split('\n').forEach((l, i) => g.fillText(l, x, y + 21 * i)); };
export async function send(cv, name, port = 8234) { const b = await new Promise((ok) => cv.toBlob(ok, 'image/png')); return (await fetch(`http://127.0.0.1:${port}/save?name=${name}.png`, { method: 'POST', body: b })).text(); }
export async function shots(list, { name, port = 8234, cols = 3 } = {}) {
  const c = window.game.climber, cv = document.createElement('canvas'), rows = Math.ceil(list.length / cols), LINE = 50; cv.width = cols * (2 * W + 12); cv.height = rows * (H + LINE); const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  list.forEach(({ on, v, frame, label }, k) => {
    const S = { ...makeSituation(c.data, c.grips, on, { frame, floor: c.floor }), wall: shape.shape }, P = makeProblem(S, 'rest', { passive: 'measured' }).eval(v, { open: true, light: true }).P;
    drawPose(c, P, gripsAt(Object.fromEntries(LIMBS.map((n) => [n, on[n] ? c.byId.get(on[n]) : null])))); c.marker.visible = false; c.character.visible = true; c.character.updateMatrixWorld(true);
    const x = (k % cols) * (2 * W + 12), y = Math.floor(k / cols) * (H + LINE), at = new THREE.Vector3(...P.X).add(new THREE.Vector3(0, 0.1, 0)); ['behind', 'side'].forEach((w, i) => shoot(g, x + i * W, y, c, w, at)); text(g, label, x + 6, y + H + 19);
  });
  return send(cv, name, port);
}
// one move (a step of uit/play-….json with `was` = the holds before it) at `n` equal times
export async function film(step, was, frame, { name, port = 8234, n = 6, label = '' } = {}) {
  const c = window.game.climber, at = { frame, floor: c.floor }, { before, after } = pathSituations(c.data, c.grips, was, { n: step.limb, hold: step.to }, at), move = makeMove({ limb: step.limb, before: { ...before, wall: shape.shape }, after: { ...after, wall: shape.shape } }, { passive: 'measured' });
  const E = frames(step.path, step.frames).map((f, i) => ({ ...f, t: step.time[i] })), T = E.at(-1).t, cv = document.createElement('canvas'); cv.width = n * W; cv.height = 2 * H + 30; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  const holds = Object.fromEntries(LIMBS.map((q) => [q, was[q] ? c.byId.get(was[q]) : null])), to = step.to ? c.byId.get(step.to) : null; let mid = null;
  for (let k = 0; k < n; k++) { const f = poseAt(move, E, T * k / (n - 1)); drawPose(c, f.P, gripsAt(holds, { limb: step.limb, to }, f)); c.marker.visible = false; c.character.updateMatrixWorld(true); mid ||= new THREE.Vector3(...f.P.X).add(new THREE.Vector3(0, 0.1, 0)); shoot(g, k * W, 0, c, 'behind', mid); shoot(g, k * W, H, c, 'side', mid); text(g, `${(T * k / (n - 1)).toFixed(2)} s`, k * W + 6, 20); }
  text(g, label, 6, 2 * H + 21); return send(cv, name, port);
}
// Close pictures of the left hand in a stance, and how far the skin of the hands gets above height `roof` (m, + = through it): measured on the drawn skin, all vertices of the model
export async function handShots({ on, v, frame }, { name, port = 8234, roof = 3 } = {}) {
  const c = window.game.climber, S = { ...makeSituation(c.data, c.grips, on, { frame, floor: c.floor }), wall: shape.shape }, P = makeProblem(S, 'rest', { passive: 'measured' }).eval(v, { open: true, light: true }).P;
  drawPose(c, P, gripsAt(Object.fromEntries(LIMBS.map((n) => [n, on[n] ? c.byId.get(on[n]) : null])))); c.marker.visible = false; c.character.updateMatrixWorld(true);
  let top = -Infinity, over = 0, count = 0; const p = new THREE.Vector3();
  c.character.traverse((m) => { if (!m.isSkinnedMesh) return; m.skeleton.update(); const a = m.geometry.attributes.position, near = ['lh', 'rh'].filter((n) => on[n]).map((n) => c.byId.get(on[n]).pos);
    for (let i = 0; i < a.count; i++) { p.fromBufferAttribute(a, i); m.applyBoneTransform(i, p); p.applyMatrix4(m.matrixWorld); if (!near.some((q) => q.distanceTo(p) < 0.25)) continue; count++; top = Math.max(top, p.y); if (p.y > roof) over++; } });
  const n = on.lh ? 'lh' : 'rh', at = c.byId.get(on[n]).pos.clone().add(new THREE.Vector3(0.1, -0.08, 0)), cv = document.createElement('canvas'); cv.width = 3 * W; cv.height = H; const g = cv.getContext('2d'), { scene } = window.game;
  rend ||= new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); rend.setPixelRatio(1); rend.setSize(W, H); const lamp = new THREE.HemisphereLight(0xffffff, 0xffffff, 2.4); scene.add(lamp);
  [[-1, -0.1, 0.1], [1, -0.1, 0.1], [0.3, -0.35, 1]].forEach((d, i) => { const cam = new THREE.PerspectiveCamera(38, W / H, 0.05, 50); cam.position.copy(at).addScaledVector(new THREE.Vector3(...d).normalize(), 0.8); cam.lookAt(at); rend.render(scene, cam); g.drawImage(rend.domElement, i * W, 0); }); scene.remove(lamp);
  const out = { through: +((top - roof) * 100).toFixed(2) + ' cm', over, count }; await send(cv, name, port); return out;
}
