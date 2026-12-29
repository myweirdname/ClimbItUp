// How far does the DRAWN skin get through the wall, and does the shoe of the model (its points: thickness.js) cover the drawn shoe? (test helper, in the page ?wall=hall&ahead=0)
//   const Q = await import('./tools/shoeSkin.js'); Q.skin({ on, v, frame })
import * as THREE from 'three';
import { makeProblem } from '../src/stanceCost.js';
import { makeSituation, pathSituations } from '../src/situation.js';
import { makeMove, frames, poseAt } from '../src/movePath.js';
import { drawPose, gripsAt } from '../src/poseRig.js';
import { shoePoints } from '../src/stancePose.js';
import { wall as shape } from '../src/wallShape.js';
const LIMBS = ['lh', 'rh', 'lf', 'rf'], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cm = (x) => +(100 * x).toFixed(2);
// Where every point of the skin REALLY is on the screen. The game does not draw the skin of three.js (applyBoneTransform): dqs.js bends it otherwise (up to 14 cm elsewhere) and presses loose cloth flat against the wall
// (cloth.js). So the vertex shader of the game itself writes the place of every point into a picture, which is read back. Checked: with dqs.mix = 0 and no cloth it is applyBoneTransform to 0.002 mm.
const WIDE = 256, probes = new WeakMap();
function probesOf(c) {
  if (probes.has(c.character)) return probes.get(c.character); const R = new THREE.WebGLRenderer(), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(), list = [];
  c.character.traverse((m) => { if (!m.isSkinnedMesh || !m.visible) return; const own = Array.isArray(m.material) ? m.material[0] : m.material, mat = own.clone(), n = m.geometry.attributes.position.count, H = Math.ceil(n / WIDE), wi = m.geometry.attributes.skinWeight, si = m.geometry.attributes.skinIndex, names = m.skeleton.bones.map((b) => b.name.replace(/^mixamorig\d*:?/, '').replace(/_\d+$/, ''));
    mat.onBeforeCompile = (s, r) => { own.onBeforeCompile(s, r); s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec3 vPlace;\nvoid main() {').replace(/}\s*$/, `vPlace = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz; gl_Position = vec4( ( float( gl_VertexID % ${WIDE} ) + 0.5 ) / ${WIDE}.0 * 2.0 - 1.0, ( float( gl_VertexID / ${WIDE} ) + 0.5 ) / ${H}.0 * 2.0 - 1.0, 0.0, 1.0 ); gl_PointSize = 1.0;\n}`); s.fragmentShader = 'varying vec3 vPlace; void main() { gl_FragColor = vec4( vPlace, 1.0 ); }'; };
    mat.customProgramCacheKey = () => `place${H}`; Object.assign(mat, { transparent: false, blending: THREE.NoBlending, toneMapped: false, depthTest: false });
    const bone = Array.from({ length: n }, (_, i) => { let k = 0; for (let j = 1; j < 4; j++) if (wi.getComponent(i, j) > wi.getComponent(i, k)) k = j; return names[si.getComponent(i, k)]; });
    list.push({ m, mat, n, H, bone, target: new THREE.WebGLRenderTarget(WIDE, H, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), at: new Float32Array(4 * WIDE * H) }); });
  const out = { R, scene, cam, list }; probes.set(c.character, out); return out;
}
// P = the pose that is drawn → [{ n, bone, at: x y z 1 per point }]
export function onScreen(c, P) {
  const { R, scene, cam, list } = probesOf(c), { character: ch } = c, home = ch.parent, others = list.map((q) => q.m); if (c.cloth) c.pressCloth(P); ch.updateMatrixWorld(true); scene.add(ch);
  for (const q of list) { const { m, mat } = q, keep = m.material, cull = m.frustumCulled; others.forEach((o) => { o.visible = o === m; }); m.material = mat; m.isMesh = false; m.isPoints = true; m.frustumCulled = false; R.setRenderTarget(q.target); R.setClearColor(0, 0); R.clear(); R.render(scene, cam); R.readRenderTargetPixels(q.target, 0, 0, WIDE, q.H, q.at); m.isMesh = true; delete m.isPoints; m.material = keep; m.frustumCulled = cull; }
  others.forEach((o) => { o.visible = true; }); home?.add(ch); return list;
}
// per bone: the deepest point of the drawn skin
function deepest(c, P) {
  const p = new THREE.Vector3(), worst = {}; for (const { n, bone, at } of onScreen(c, P)) for (let i = 0; i < n; i++) { if (at[4 * i + 3] !== 1) throw new Error('shoeSkin.js: a point was not drawn'); const d = shape.shape.dist(p.set(at[4 * i], at[4 * i + 1], at[4 * i + 2])), q = worst[bone[i]]; if (!q || d < q.d) worst[bone[i]] = { d, at: p.toArray() }; }
  return worst;
}
export function skin({ on, v, frame }) {
  const c = window.game.climber, S = { ...makeSituation(c.data, c.grips, on, { frame, floor: c.floor }), wall: shape.shape }, P = makeProblem(S, 'rest', { passive: 'measured' }).eval(v, { open: true, light: true }).P;
  drawPose(c, P, gripsAt(Object.fromEntries(LIMBS.map((n) => [n, on[n] ? c.byId.get(on[n]) : null])))); c.marker.visible = false; c.character.updateMatrixWorld(true);
  const out = {}, worst = deepest(c, P);
  out.through = Object.fromEntries(Object.entries(worst).filter(([, q]) => q.d < 0.002).sort((a, b) => a[1].d - b[1].d).map(([k, q]) => [k, cm(q.d)]));
  for (const n of ['lf', 'rf']) { if (!on[n]) continue; const A = P.footAx[n], b = P.toe[n], side = n === 'lf' ? 'Left' : 'Right', m = n === 'lf' ? 1 : -1, model = Math.min(...shoePoints(P, n, c.data.key).map((q) => shape.shape.dist(new THREE.Vector3(...q))));
    out[n] = { model: cm(model) }; for (const bone of ['Foot', 'ToeBase', 'Toe_End']) { const q = worst[side + bone]; if (!q) continue; const w = q.at.map((x, i) => x - b[i]); out[n][bone] = { gap: cm(q.d), sole: cm(dot(w, A.sole)), right: cm(dot(w, A.r)), up: cm(dot(w, A.up)) }; } }
  return out;
}
// The same along one move of uit/play-….json (`was` = the holds before it), at n equal times → per bone [deepest cm, second]
export function moveSkin(step, was, frame, n = 24) {
  const c = window.game.climber, { before, after } = pathSituations(c.data, c.grips, was, { n: step.limb, hold: step.to }, { frame, floor: c.floor }), move = makeMove({ limb: step.limb, before: { ...before, wall: shape.shape }, after: { ...after, wall: shape.shape } }, { passive: 'measured' });
  const E = frames(step.path, step.frames).map((f, i) => ({ ...f, t: step.time[i] })), T = E.at(-1).t, holds = Object.fromEntries(LIMBS.map((q) => [q, was[q] ? c.byId.get(was[q]) : null])), to = step.to ? c.byId.get(step.to) : null, out = {};
  for (let k = 0; k < n; k++) { const t = T * k / (n - 1), f = poseAt(move, E, t); drawPose(c, f.P, gripsAt(holds, { limb: step.limb, to }, f)); c.marker.visible = false; c.character.updateMatrixWorld(true); for (const [b, q] of Object.entries(deepest(c, f.P))) if (q.d < 0 && !(out[b] && out[b][0] <= cm(q.d))) out[b] = [cm(q.d), +t.toFixed(2)]; }
  return Object.fromEntries(Object.entries(out).sort((a, b) => a[1][0] - b[1][0]));
}
