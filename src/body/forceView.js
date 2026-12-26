// Force arrows (option in the menu): the contact forces and the centre of mass of the pose on the screen. DRAW ONLY, off by default.
// They are the forces the climber herself is computed with (stanceCost.js): during a move those of the frame that is drawn, at rest those of the
// stance, worked out once. The speed of the body is not in them. One arrow per hand or foot that carries: from the contact, along the force the hold
// exerts on the body, 1 m per body weight. Red ball + plumb line = centre of mass.
import * as THREE from 'three';
import { wp } from '../rig.js';
import { gripWorld } from '../holds.js';
import { wall } from '../wallShape.js';
import { makeSituation } from '../situation.js';
import { makeProblem } from '../stanceCost.js';
import { lumbarFraction, lerp } from './mass.js';

const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const COLOR = { h: 0xff8800, f: 0x10a010, com: 0xff2020 };
const LEAST = 0.01; // body weights: a smaller force gets no arrow
const arr = (v) => [v.x, v.y, v.z];

// Pose of the game rig in the format of mass.js (P). Joint order of the rig: B[hand] = shoulder, elbow, wrist; B[foot] = hip, knee, ankle, toe.
export function poseOfRig(c, body) {
  const B = c.B, A = c.anat;
  const fr = (bone) => { const a = A.axes(bone); return { r: arr(a.r), u: arr(a.u), f: arr(a.f) }; };
  const P = { pelvis: fr(B.hips), chest: fr(A.chest), head: arr(wp(B.head)), sh: {}, el: {}, wr: {}, grip: {}, hip: {}, kn: {}, an: {}, toe: {} };
  for (const n of ['lh', 'rh']) {
    const j = B[n].map((b) => arr(wp(b)));
    [P.sh[n], P.el[n], P.wr[n]] = j;
    const hold = c.limbs[n].hold;
    if (hold) P.grip[n] = arr(gripWorld(hold, true));
    else { // free hand: 8 cm beyond the wrist along the forearm [assumption, only the hand's mass position]
      const d = new THREE.Vector3(...j[2]).sub(new THREE.Vector3(...j[1])).normalize().multiplyScalar(0.08);
      P.grip[n] = [j[2][0] + d.x, j[2][1] + d.y, j[2][2] + d.z];
    }
  }
  for (const n of ['lf', 'rf']) [P.hip[n], P.kn[n], P.an[n], P.toe[n]] = B[n].map((b) => arr(wp(b)));
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  P.supr = mid(P.sh.lh, P.sh.rh);
  P.lumbar = lerp(P.supr, mid(P.hip.lf, P.hip.rf), lumbarFraction(body.sex));
  return P;
}

const onTop = (o) => { o.traverse((m) => { m.renderOrder = 10; m.frustumCulled = false; if (m.material) { m.material.depthTest = false; m.material.transparent = true; } }); return o; };

export class ForceView {
  constructor(scene) {
    this.group = new THREE.Group(); this.group.visible = false; scene.add(this.group);
    this.arrows = Object.fromEntries(LIMBS.map((n) => [n, onTop(new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), undefined, 1, COLOR[n[1]]))]));
    this.com = onTop(new THREE.Group().add(new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 8), new THREE.MeshBasicMaterial({ color: COLOR.com })),
      new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -2, 0)]), new THREE.LineBasicMaterial({ color: COLOR.com }))));
    this.group.add(this.com, ...Object.values(this.arrows)); this.on = false; this.status = 'off'; this.rest = null; this.still = null;
  }
  // The forces of the pose that is drawn now → { P, forces } or null
  answer(c) {
    if (c.move) return c.move.at || null; if (!c.rest) return null;
    if (this.rest !== c.rest) { // (a new stance)
      this.rest = c.rest; const S = { ...makeSituation(c.data, c.grips, c.rest.on, c.options()), wall: wall.shape };
      this.still = makeProblem(S, 'rest', { passive: c.moves.passive }).eval(c.rest.v, { open: true });
    }
    return this.still;
  }
  // every frame, after the climber
  update(c) {
    this.group.visible = false; if (!this.on) { this.status = 'off'; return; }
    const e = this.answer(c), q = e?.forces; if (!q?.F) { this.status = e ? 'no equilibrium' : 'no stance'; return; }
    this.group.visible = true; this.com.position.set(...q.com); const parts = [];
    for (const n of LIMBS) {
      const a = this.arrows[n], f = q.F[n] ? new THREE.Vector3(...q.F[n]).divideScalar(q.W) : null, l = f ? f.length() : 0; a.visible = l > LEAST; if (f) parts.push(`${n} ${l.toFixed(2)}`); if (!a.visible) continue;
      a.position.set(...(n[1] === 'h' ? e.P.grip[n] : e.P.toe[n])); a.setDirection(f.divideScalar(l)); a.setLength(l, Math.min(0.08, l * 0.4), 0.05);
    }
    this.status = parts.join(' · ');
  }
}
