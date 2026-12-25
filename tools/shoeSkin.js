// How far does the DRAWN skin get through the wall, and does the shoe of the model (its points: thickness.js) cover the drawn shoe? (test helper, in the page ?wall=hall&body=new&ahead=0)
//   const Q = await import('./tools/shoeSkin.js'); Q.skin({ on, v, frame })
import * as THREE from 'three';
import { makeProblem } from '../src/stanceCost.js';
import { makeSituation, pathSituations } from '../src/situation.js';
import { makeMove, frames, poseAt } from '../src/movePath.js';
import { drawPose, gripsAt } from '../src/poseRig.js';
import { shoePoints } from '../src/stancePose.js';
import { wall as shape } from '../src/wallShape.js';
const LIMBS = ['lh', 'rh', 'lf', 'rf'], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cm = (x) => +(100 * x).toFixed(2);
// per bone: the deepest point of the drawn skin
function deepest(c) {
  const p = new THREE.Vector3(), worst = {}; // per bone: deepest point of the skin
  c.character.traverse((m) => { if (!m.isSkinnedMesh) return; m.skeleton.update(); const a = m.geometry.attributes.position, wi = m.geometry.attributes.skinWeight, si = m.geometry.attributes.skinIndex;
    for (let i = 0; i < a.count; i++) {
      p.fromBufferAttribute(a, i); m.applyBoneTransform(i, p); p.applyMatrix4(m.matrixWorld); let k = 0; for (let j = 1; j < 4; j++) if (wi.getComponent(i, j) > wi.getComponent(i, k)) k = j;
      const bone = m.skeleton.bones[si.getComponent(i, k)].name.replace(/^mixamorig\d*:?/, ''), d = shape.shape.dist(p), q = worst[bone]; if (!q || d < q.d) worst[bone] = { d, at: p.toArray() }; } });
  return worst;
}
export function skin({ on, v, frame }) {
  const c = window.game.climber, S = { ...makeSituation(c.data, c.grips, on, { frame, floor: c.floor }), wall: shape.shape }, P = makeProblem(S, 'rest', { passive: 'measured' }).eval(v, { open: true, light: true }).P;
  drawPose(c, P, gripsAt(Object.fromEntries(LIMBS.map((n) => [n, on[n] ? c.byId.get(on[n]) : null])))); c.marker.visible = false; c.character.updateMatrixWorld(true);
  const out = {}, worst = deepest(c);
  out.through = Object.fromEntries(Object.entries(worst).filter(([, q]) => q.d < 0.002).sort((a, b) => a[1].d - b[1].d).map(([k, q]) => [k, cm(q.d)]));
  for (const n of ['lf', 'rf']) { if (!on[n]) continue; const A = P.footAx[n], b = P.toe[n], side = n === 'lf' ? 'Left' : 'Right', m = n === 'lf' ? 1 : -1, model = Math.min(...shoePoints(P, n, c.data.key).map((q) => shape.shape.dist(new THREE.Vector3(...q))));
    out[n] = { model: cm(model) }; for (const bone of ['Foot', 'ToeBase', 'Toe_End']) { const q = worst[side + bone]; if (!q) continue; const w = q.at.map((x, i) => x - b[i]); out[n][bone] = { gap: cm(q.d), sole: cm(dot(w, A.sole)), right: cm(dot(w, A.r)), up: cm(dot(w, A.up)) }; } }
  return out;
}
// The same along one move of uit/play-….json (`was` = the holds before it), at n equal times → per bone [deepest cm, second]
export function moveSkin(step, was, frame, n = 24) {
  const c = window.game.climber, { before, after } = pathSituations(c.data, c.grips, was, { n: step.limb, hold: step.to }, { frame, floor: c.floor }), move = makeMove({ limb: step.limb, before: { ...before, wall: shape.shape }, after: { ...after, wall: shape.shape } }, { passive: 'measured' });
  const E = frames(step.path, step.frames).map((f, i) => ({ ...f, t: step.time[i] })), T = E.at(-1).t, holds = Object.fromEntries(LIMBS.map((q) => [q, was[q] ? c.byId.get(was[q]) : null])), to = step.to ? c.byId.get(step.to) : null, out = {};
  for (let k = 0; k < n; k++) { const t = T * k / (n - 1), f = poseAt(move, E, t); drawPose(c, f.P, gripsAt(holds, { limb: step.limb, to }, f)); c.marker.visible = false; c.character.updateMatrixWorld(true); for (const [b, q] of Object.entries(deepest(c))) if (q.d < 0 && !(out[b] && out[b][0] <= cm(q.d))) out[b] = [cm(q.d), +t.toFixed(2)]; }
  return Object.fromEntries(Object.entries(out).sort((a, b) => a[1][0] - b[1][0]));
}
