// Debug view (step 0 afwerking, V7): contact force arrows + centre of mass of the CURRENT game pose, from the static-equilibrium
// measure (statics.js, mass.js). DRAW ONLY: nothing in the game reads the result; it is off by default (debug screen, checkbox
// "force arrows"). One arrow per hand/foot that holds a hold: from the contact point, along the force the hold exerts on the body,
// 1 m per body weight. Red ball + plumb line = centre of mass (de Leva segment masses, mass.js). While a limb moves, or when no
// equilibrium exists within the friction cones, there are no arrows and the reason is reported.
import * as THREE from 'three';
import { wp } from '../rig.js';
import { holdFrame } from '../frame.js';
import { gripWorld } from '../holds.js';
import { BODIES } from '../bodies.js';
import { lumbarFraction, lerp } from './mass.js';
import { statics } from './statics.js';
import { FMAX_BW, MU, G } from './strength.js';

const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const FMAX_KEY = { jug: 'jug', top: 'jug', edge: 'ledge', ledge: 'ledge', crimp: 'crimp', sloper: 'sloper' }; // top = jug, edge = ledge [assumption]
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

// Contacts of the limbs that hold a hold: normal axis = "up" of the hold frame, tangent = its side (as in tools/staticsTest.js)
export function contactsOfRig(c, body, P) {
  const W = body.mass * G, out = [];
  for (const n of LIMBS) {
    const hold = c.limbs[n].hold;
    if (!hold) continue;
    const F = holdFrame(hold), up = arr(F.up), side = arr(F.side);
    if (n[1] === 'h') out.push({ limb: n, p: P.grip[n], n: up, t1: side, mu: MU.hand, fmax: (FMAX_BW[FMAX_KEY[hold.type]] ?? FMAX_BW.crimp) * W });
    else out.push({ limb: n, p: P.toe[n], n: up, t1: side, mu: MU.foot });
  }
  return out;
}

export class ForceView {
  constructor(scene, charFile) {
    this.body = BODIES[charFile] || null;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.status = this.body ? 'off' : 'no body data';
    this.timer = 0;
  }
  get on() { return this.group.visible; }
  set on(v) { this.group.visible = !!v; if (!v) this.clear(); }
  clear() { for (const o of [...this.group.children]) { this.group.remove(o); o.traverse?.((m) => { m.geometry?.dispose(); m.material?.dispose(); }); } }
  // dt = seconds since the last call; recomputes about 5 times a second
  update(c, dt) {
    if (!this.on || !this.body || !c.anat || c.state !== 'climbing') return;
    if ((this.timer -= dt) > 0) return;
    this.timer = 0.2;
    this.clear();
    if (LIMBS.some((n) => c.limbs[n].move)) { this.status = 'a limb is moving'; return; }
    const P = poseOfRig(c, this.body), C = contactsOfRig(c, this.body, P);
    if (!C.length) { this.status = 'no contacts'; return; }
    const res = statics(this.body, P, C, {});
    const com = new THREE.Vector3(...res.com);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff2020, depthTest: false }));
    ball.position.copy(com); ball.renderOrder = 10; this.group.add(ball);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([com, com.clone().add(new THREE.Vector3(0, -2, 0))]),
      new THREE.LineBasicMaterial({ color: 0xff2020, depthTest: false }));
    line.renderOrder = 10; this.group.add(line);
    if (!res.ok) { this.status = `no equilibrium (${res.why})`; return; }
    const parts = [];
    for (const k of C) {
      const f = new THREE.Vector3(...res.f[k.limb]), l = f.length() / res.W;
      parts.push(`${k.limb} ${l.toFixed(2)}`);
      if (l < 1e-3) continue;
      const a = new THREE.ArrowHelper(f.clone().normalize(), new THREE.Vector3(...k.p), l, k.limb[1] === 'h' ? 0xff8800 : 0x10a010, 0.08 * Math.min(1, l + 0.3), 0.05);
      a.line.material.depthTest = a.cone.material.depthTest = false; a.renderOrder = a.line.renderOrder = a.cone.renderOrder = 10;
      this.group.add(a);
    }
    this.status = `|f|/W ${parts.join(' · ')}`;
  }
}
