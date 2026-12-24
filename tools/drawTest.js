// Does the picture stay what was computed, however long she stands still? drawPose() (src/poseRig.js) is called every frame and turns the character on from the frame before: a rounding error that
// grows tears the body apart after some seconds. Draws a stance many times, with the pelvis turned more and more, and measures how far the drawn joints are from the computed ones.
// Whether an error of the last decimal grows by itself is chance (at some angles it happens to be exactly zero); so every row starts with the same tiny error, NUDGE.
//   Browser (?wall=hall&problem=vert-1&body=new):   T = await import('/tools/drawTest.js'); await T.run()      → { ok, red, rows } · a second or two
//   T.run(module): the same with another poseRig.js
import * as THREE from 'three';
import * as now from '../src/poseRig.js';
import { makeSituation } from '../src/situation.js';
import { makeProblem } from '../src/stanceCost.js';
import { wall } from '../src/wallShape.js';

const FRAMES = 1200; // 20 seconds at 60 pictures a second
const NUDGE = 1e-9;  // the length of the quaternion is this much more than 1 at the start: a rounding error after some moves [assumption]
const TURNS = [-86, -69, -57, -40, -20, 0, 20, 40, 57, 61, 69, 86]; // degrees of the pelvis: up to 69 occurs in computed stances (start of roof-2, and sideways on the vertical wall)
const CLOSE = 0.1;   // cm: a drawn joint is this near to its computed place (it is about 0.001 cm)
// A computed rest stance (cost step1-5.3), pelvis turned 57 degrees: reached from the start of the "Ladder" by climbing sideways to the problem next to it. Turned further it only serves the drawing
const TURNED = { on: { lh: 'vert-2/g', rh: 'vert-1/h', lf: 'vert-2/f', rf: 'vert-1/e' }, v: [-0.3066277981732922, 1.6660629078719527, 0.21829064585801097, -0.9880264673728217, 0.438924339881601, -0.2113016978227131, 0.3191937098413719, -0.2816015537619535, 0.33458280675398655, -0.981653112666423, -0.7182763161397855, 4.545369534232954, 1.7196120874197833, -1.5019098643116449, 1.5429613516555905, 0.785063060181073, 0.19990967071645413] };

export async function run(rig = now, frames = FRAMES) {
  const { climber: c, wall: hall, problem } = window.game, red = [], rows = [];
  if (hall.problem.id !== 'vert-1') problem('vert-1'); await c.loading; if (!c.rest) throw new Error('open vert-1: it has a saved start');
  const hold = (name) => c.wallHolds.find((h) => h.displayName === name), turned = Object.fromEntries(Object.entries(TURNED.on).map(([n, name]) => [n, hold(name)]));
  const poseOf = (on, v) => makeProblem({ ...makeSituation(c.data, c.grips, on, c.options()), wall: wall.shape }, 'rest', { passive: c.moves.passive }).eval(v, { open: true, light: true }).P;
  const at = new THREE.Vector3(), off = (P) => { let far = 0; for (const n of ['lh', 'rh', 'lf', 'rf']) for (const [bone, p] of [[c.B[n][0], P[n[1] === 'h' ? 'sh' : 'hip'][n]], [c.B[n][1], P[n[1] === 'h' ? 'el' : 'kn'][n]]]) far = Math.max(far, 100 * bone.getWorldPosition(at).distanceTo(new THREE.Vector3(...(Array.isArray(p) ? p : [p.x, p.y, p.z])))); return +far.toFixed(4); };
  const on = Object.fromEntries(Object.entries(turned).map(([n, h]) => [n, h.id])), grips = rig.gripsAt(turned);
  for (const turn of TURNS) {
    const v = TURNED.v.slice(); v[3] = turn * Math.PI / 180; const P = poseOf(on, v); let torn = null, far = 0;
    c.character.quaternion.copy(c.turn0); rig.drawPose(c, P, grips); const q = c.character.quaternion; q.set(q.x * (1 + NUDGE), q.y * (1 + NUDGE), q.z * (1 + NUDGE), q.w * (1 + NUDGE));
    for (let k = 1; k <= frames; k++) { rig.drawPose(c, P, grips); if (k % 10) continue; const d = off(P); far = Math.max(far, Number.isFinite(d) ? d : Infinity); if (torn === null && !(d <= CLOSE)) torn = k; if (!Number.isFinite(d)) break; }
    rows.push({ turn, farthest: far, quaternion: q.length(), wrongAfter: torn && `${torn} frames = ${(torn / 60).toFixed(1)} s` }); if (torn) red.push(`pelvis turned ${turn} degrees: a joint is up to ${far} cm from its place, wrong after ${torn} frames`);
  }
  c.character.quaternion.copy(c.turn0); c.draw(); return { ok: !red.length, red, rows };
}
