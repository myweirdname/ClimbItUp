import * as THREE from 'three';
import { Climber } from './climber.js';
import { LIMBS, isHand } from './rules.js';
import { SIDE } from './util.js';

/*
 * The stick figure: a simple physical body ("points and sticks", position-based dynamics). Test character.
 *
 * Game rules, stamina and moves come from Climber (climber.js, rules.js); this file shows them with a body of its own:
 *  - Every joint is a point with a mass (head, shoulders, elbows, hands, ...).
 *  - Bones are sticks with a fixed length; the torso is a rigid block.
 *  - Gravity pulls everything down; the wall and the ground push back.
 *  - Hands/feet on a hold are pinned.
 *  - "Muscles" are soft nudges: the torso wants to go to the pelvis target of the rules (hipTarget, the arrows shift
 *    it), knees/elbows bend the right way, free limbs take a rest pose. Muscles are stronger with
 *    feet on the wall and weaker as your stamina runs out.
 *  - In a fall the muscles switch off and the body becomes a ragdoll by itself.
 * The measurements (TORSO, BODY, SEG) are those of BODIES.stick (bodies.js), which the rules compute with for this body.
 */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------- Dimensions & settings ----------
const TORSO = 0.52;           // hip -> shoulders
const SEG = { lh: [0.31, 0.31], rh: [0.31, 0.31], lf: [0.44, 0.45], rf: [0.44, 0.45] };
const POLE = {                // direction in which elbow/knee bends
  lh: V(-0.35, -0.6, 1), rh: V(0.35, -0.6, 1),   // elbows down/back, not sideways
  lf: V(-0.8, 0.7, 0.9), rf: V(0.8, 0.7, 0.9),   // knees out and up (frog position)
};

const GRAVITY = -9.81;
const SUBSTEPS = 4;
const ITERS = 3;

// Points of the body: rest position relative to pelvis centre (the wall is towards -z), mass, radius
const BODY = {
  lH:    { rest: V(-0.11, 0, 0),      m: 9, r: 0.10 },
  rH:    { rest: V(0.11, 0, 0),       m: 9, r: 0.10 },
  lS:    { rest: V(-0.19, TORSO, 0),  m: 8, r: 0.08 },
  rS:    { rest: V(0.19, TORSO, 0),   m: 8, r: 0.08 },
  chest: { rest: V(0, 0.3, -0.09),    m: 10, r: 0.12 },
  head:  { rest: V(0, 0.74, -0.02),   m: 5, r: 0.12 },
  lE: { m: 2, r: 0.05 }, rE: { m: 2, r: 0.05 },
  lHand: { m: 0.8, r: 0.04 }, rHand: { m: 0.8, r: 0.04 },
  lK: { m: 4, r: 0.07 }, rK: { m: 4, r: 0.07 },
  lFoot: { m: 1.5, r: 0.05 }, rFoot: { m: 1.5, r: 0.05 },
};
const TORSO_PTS = ['lH', 'rH', 'lS', 'rS', 'chest'];
const LIMB_P = {
  lh: { root: 'lS', joint: 'lE', end: 'lHand' },
  rh: { root: 'rS', joint: 'rE', end: 'rHand' },
  lf: { root: 'lH', joint: 'lK', end: 'lFoot' },
  rf: { root: 'rH', joint: 'rK', end: 'rFoot' },
};

// Two-bone IK: where the joint (elbow/knee) ideally is.
const _d = V(), _b = V();
function idealJoint(root, end, l1, l2, pole, out) {
  _d.subVectors(end, root);
  const dist = Math.max(_d.length(), 1e-4);
  _d.divideScalar(dist);
  const D = THREE.MathUtils.clamp(dist, 0.05, l1 + l2 - 1e-3);
  const cosA = THREE.MathUtils.clamp((l1 * l1 + D * D - l2 * l2) / (2 * l1 * D), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  _b.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_b.lengthSq() < 1e-6) _b.set(0, 0, 1);
  _b.normalize();
  return out.copy(root).addScaledVector(_d, l1 * cosA).addScaledVector(_b, l1 * sinA);
}

export class StickClimber extends Climber {
  constructor(scene) {
    super(scene);
    // Points
    this.p = {};
    for (const [name, def] of Object.entries(BODY)) {
      this.p[name] = {
        name, pos: V(), prev: V(), w: 1 / def.m, m: def.m, r: def.r, pin: null,
        torso: TORSO_PTS.includes(name) || name === 'head',
      };
    }
    this.totalMass = Object.values(BODY).reduce((s, d) => s + d.m, 0);

    // Sticks
    this.sticks = [];
    const stick = (a, b, rest, opts = {}) => this.sticks.push({ a: this.p[a], b: this.p[b], rest, ...opts });
    for (let i = 0; i < TORSO_PTS.length; i++) {
      for (let j = i + 1; j < TORSO_PTS.length; j++) {
        const a = TORSO_PTS[i], b = TORSO_PTS[j];
        stick(a, b, BODY[a].rest.distanceTo(BODY[b].rest));
      }
    }
    for (const a of ['lS', 'rS', 'chest']) stick(a, 'head', BODY[a].rest.distanceTo(BODY.head.rest));
    for (const n of LIMBS) {
      const { root, joint, end } = LIMB_P[n];
      stick(root, joint, SEG[n][0], { limb: n, rootSide: true });
      stick(joint, end, SEG[n][1], { limb: n });
      // not fold up completely
      stick(root, end, isHand(n) ? 0.2 : 0.3, { limb: n, rootSide: true, min: true });
    }
    this.buildMesh(scene);
  }

  // ---------- Start ----------
  reset(start) {
    const r = super.reset(start);
    this.placeBody(r.p);
    this.updateDerived(1 / 60);
    this.comVel.set(0, 0, 0);
  }

  placeBody(center) {
    for (const name of [...TORSO_PTS, 'head']) this.p[name].pos.copy(center).add(BODY[name].rest);
    for (const n of LIMBS) {
      const { root, joint, end } = LIMB_P[n];
      const R = this.p[root].pos;
      const E = this.p[end].pos.copy(this.limbs[n].pos);
      idealJoint(R, E, SEG[n][0], SEG[n][1], POLE[n], this.p[joint].pos);
    }
    for (const pt of Object.values(this.p)) pt.prev.copy(pt.pos);
  }

  rootPos(name) {
    return this.p[LIMB_P[name].root].pos;
  }
  endPos(name) {
    return this.p[LIMB_P[name].end].pos.clone();
  }

  startFall(reason) {
    const was = this.state;
    super.startFall(reason);
    if (was !== 'climbing') return;
    // small push away from the wall
    for (const pt of Object.values(this.p)) pt.prev.z -= 0.004;
  }

  // ---------- Simulation ----------
  update(dt, input) {
    if (!(dt > 0)) return;
    if (this.state === 'climbing') this.updatePlan(dt, input);
    if (this.state === 'falling') {
      this.fallTime += dt;
      if (this.fallTime > 1 && this.com.y < 0.6 && this.comVel.length() < 0.25) this.state = 'fallen';
    }

    this.updatePins();
    const h = dt / SUBSTEPS;
    for (let s = 0; s < SUBSTEPS; s++) this.substep(h);
    this.updateDerived(dt);

    if (this.state === 'climbing') this.updateStamina(dt);
    this.updateMesh();
  }

  updatePins() {
    const alive = this.state === 'climbing' || this.state === 'top';
    for (const n of LIMBS) {
      const l = this.limbs[n];
      const end = this.p[LIMB_P[n].end];
      end.pin = alive && (l.hold || l.move) ? l.pos : null;
    }
  }

  substep(h) {
    const alive = this.state === 'climbing' || this.state === 'top';
    const damp = alive ? 0.995 : 0.999;
    const g = GRAVITY * h * h;
    const muscle = alive ? this.torsoMuscle(h) : null;
    // 1. Verlet integration
    for (const pt of Object.values(this.p)) {
      if (pt.pin) {
        pt.prev.copy(pt.pos);
        pt.pos.copy(pt.pin);
        continue;
      }
      const vx = (pt.pos.x - pt.prev.x) * damp;
      const vy = (pt.pos.y - pt.prev.y) * damp;
      const vz = (pt.pos.z - pt.prev.z) * damp;
      pt.prev.copy(pt.pos);
      pt.pos.x += vx;
      pt.pos.y += vy + g;
      pt.pos.z += vz;
      if (muscle && pt.torso) {
        pt.pos.x += muscle.x * h * h;
        pt.pos.y += muscle.y * h * h;
        pt.pos.z += muscle.z * h * h;
      }
    }
    // 2. Constraints
    for (let it = 0; it < ITERS; it++) {
      for (const s of this.sticks) this.solveStick(s);
      if (alive) this.muscles();
      else this.ragdollJoints();
      this.collide();
    }
  }

  solveStick(s) {
    const { a, b } = s;
    let wa = a.pin ? 0 : a.w;
    const wb = b.pin ? 0 : b.w;
    // A moving limb follows the body, but does not carry it
    if (s.rootSide && this.limbs[s.limb].move) wa = 0;
    const W = wa + wb;
    if (W === 0) return;
    const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y, dz = b.pos.z - a.pos.z;
    const len = Math.hypot(dx, dy, dz) || 1e-6;
    if (s.min && len >= s.rest) return;
    const k = (len - s.rest) / (len * W);
    a.pos.x += dx * k * wa; a.pos.y += dy * k * wa; a.pos.z += dz * k * wa;
    b.pos.x -= dx * k * wb; b.pos.y -= dy * k * wb; b.pos.z -= dz * k * wb;
  }

  // Muscle force on the torso: a spring-damper towards the target position, with a maximum.
  // Returns an acceleration (m/s²).
  torsoMuscle(h) {
    const p = this.p;
    const feet = LIMBS.filter((n) => !isHand(n) && this.limbs[n].hold).length;
    const tired = 0.4 + 0.6 * (this.stamina / 100);
    const kp = (feet === 2 ? 70 : feet === 1 ? 45 : 18) * tired;
    const kd = 2 * Math.sqrt(kp);
    const cx = (p.lH.pos.x + p.rH.pos.x) / 2, cy = (p.lH.pos.y + p.rH.pos.y) / 2, cz = (p.lH.pos.z + p.rH.pos.z) / 2;
    const vx = ((p.lH.pos.x - p.lH.prev.x) + (p.rH.pos.x - p.rH.prev.x)) / (2 * h);
    const vy = ((p.lH.pos.y - p.lH.prev.y) + (p.rH.pos.y - p.rH.prev.y)) / (2 * h);
    const vz = ((p.lH.pos.z - p.lH.prev.z) + (p.rH.pos.z - p.rH.prev.z)) / (2 * h);
    // Without feet you cannot "push" your body sideways: then gravity determines
    // the position (pendulum under your hands, barn door on one hand).
    const side = feet === 0 ? 0 : 1;
    // Legs (and arms when pulling up) carry part of the weight: compensate gravity
    const carry = (feet === 2 ? 1.0 : feet === 1 ? 0.75 : 0.35) * -GRAVITY * tired;
    const a = V(
      side * (kp * (this.hipTarget.x - cx) - kd * vx),
      carry + kp * (this.hipTarget.y - cy) - kd * vy,
      2 * kp * (this.hipTarget.z - cz) - kd * vz
    );
    const maxA = 30 * tired;
    if (a.length() > maxA) a.setLength(maxA);
    return a;
  }

  // Soft "muscle forces" for posture (internal, give the body no net push)
  muscles() {
    const p = this.p;
    const cx = (p.lH.pos.x + p.rH.pos.x) / 2, cz = (p.lH.pos.z + p.rH.pos.z) / 2;

    // Keep the torso upright and with the chest towards the wall. That is only possible if you can push off
    // against something: with feet on the wall. If you hang from your hands only, the body
    // rotates freely (barn door).
    const feet = LIMBS.filter((n) => !isHand(n) && this.limbs[n].hold).length;
    const up = 0.0075 * feet;
    const sx = (p.lS.pos.x + p.rS.pos.x) / 2, sz = (p.lS.pos.z + p.rS.pos.z) / 2;
    const ux = (cx - sx) * up, uz = (cz + 0.02 - sz) * up;
    for (const name of ['lS', 'rS', 'chest', 'head']) {
      p[name].pos.x += ux;
      p[name].pos.z += uz;
    }
    const ratio = (31 / 18);  // mass of upper body / mass of pelvis
    for (const name of ['lH', 'rH']) {
      p[name].pos.x -= ux * ratio;
      p[name].pos.z -= uz * ratio;
    }
    const tw = 0.015 * feet;
    const twist = (p.rS.pos.z - p.lS.pos.z) * tw;
    p.lS.pos.z += twist; p.rS.pos.z -= twist;
    const twistH = (p.rH.pos.z - p.lH.pos.z) * tw;
    p.lH.pos.z += twistH; p.rH.pos.z -= twistH;

    // Elbows/knees the right way, free limbs in rest pose.
    // Every nudge gets a counter-nudge on shoulder/hip, so that it stays an internal force.
    const ideal = V();
    for (const n of LIMBS) {
      const { root, joint, end } = LIMB_P[n];
      const R = p[root], J = p[joint], E = p[end];
      idealJoint(R.pos, E.pos, SEG[n][0], SEG[n][1], POLE[n], ideal);
      const l = this.limbs[n];
      // If you hang from a hold without feet, the arm may not "hold" the body
      const free = !l.hold && !l.move;
      this.nudge(J, ideal, (l.hold || free) && feet === 0 ? 0.01 : 0.35, R);
      if (free) {
        const rest = isHand(n) ? V(SIDE[n] * 0.12, -0.5, 0.15) : V(SIDE[n] * 0.1, -0.8, 0.12);
        this.nudge(E, rest.add(R.pos), feet === 0 ? 0.002 : 0.03, R);
      }
    }
  }

  // Push point `pt` a fraction towards `target`, with an equal counter-push on `counter`.
  nudge(pt, target, frac, counter) {
    if (pt.pin) return;
    const dx = (target.x - pt.pos.x) * frac, dy = (target.y - pt.pos.y) * frac, dz = (target.z - pt.pos.z) * frac;
    pt.pos.x += dx; pt.pos.y += dy; pt.pos.z += dz;
    if (counter.pin) return;
    const k = pt.m / counter.m;
    counter.pos.x -= dx * k; counter.pos.y -= dy * k; counter.pos.z -= dz * k;
  }

  // During a fall: only prevent knees/elbows from buckling the wrong way
  ragdollJoints() {
    const ideal = V();
    for (const n of LIMBS) {
      const { root, joint, end } = LIMB_P[n];
      idealJoint(this.p[root].pos, this.p[end].pos, SEG[n][0], SEG[n][1], POLE[n], ideal);
      this.p[joint].pos.lerp(ideal, 0.04);
    }
  }

  collide() {
    for (const pt of Object.values(this.p)) {
      if (pt.pin) continue;
      // wall (plane z = 0)
      if (pt.pos.y < 13 && pt.pos.z < pt.r) pt.pos.z = pt.r;
      // ground / crash pad
      const floor = Math.abs(pt.pos.x) < 1.5 && pt.pos.z < 1.35 ? 0.12 : 0;
      if (pt.pos.y < floor + pt.r) {
        pt.pos.y = floor + pt.r;
        // friction
        pt.prev.x = pt.pos.x - (pt.pos.x - pt.prev.x) * 0.6;
        pt.prev.z = pt.pos.z - (pt.pos.z - pt.prev.z) * 0.6;
      }
    }
  }

  updateDerived(dt) {
    const p = this.p;
    this.hip.addVectors(p.lH.pos, p.rH.pos).multiplyScalar(0.5);
    const prevCom = this.com.clone();
    this.com.set(0, 0, 0);
    for (const pt of Object.values(p)) this.com.addScaledVector(pt.pos, pt.m);
    this.com.divideScalar(this.totalMass);
    const vel = V().subVectors(this.com, prevCom).divideScalar(Math.max(dt, 1e-4));
    this.comVel.lerp(vel, 0.2); // smoothed
    for (const n of LIMBS) {
      const l = this.limbs[n];
      if (!l.hold && !l.move) l.pos.copy(p[LIMB_P[n].end].pos);
    }
  }

  // ---------- Rendering ----------
  buildMesh(scene) {
    this.root = new THREE.Group();
    scene.add(this.root);
    const shirt = new THREE.MeshStandardMaterial({ color: 0xd64545, roughness: 0.7 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x34495e, roughness: 0.8 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.6 });
    const shoe = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6 });
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
    const sph = new THREE.SphereGeometry(1, 14, 10);
    const seg = (mat, r) => {
      const m = new THREE.Mesh(cyl, mat);
      m.userData.r = r;
      m.castShadow = true;
      this.root.add(m);
      return m;
    };
    const ball = (mat, r) => {
      const m = new THREE.Mesh(sph, mat);
      m.scale.setScalar(r);
      m.castShadow = true;
      this.root.add(m);
      return m;
    };
    this.m = {
      torso: seg(shirt, 0.13),
      shoulders: seg(shirt, 0.07),
      pelvis: seg(pants, 0.085),
      head: ball(skin, 0.11),
      neck: seg(skin, 0.045),
    };
    for (const n of LIMBS) {
      const hand = isHand(n);
      this.m[n] = {
        upper: seg(hand ? shirt : pants, hand ? 0.045 : 0.07),
        lower: seg(hand ? skin : pants, hand ? 0.038 : 0.055),
        root: ball(hand ? shirt : pants, hand ? 0.055 : 0.075),
        joint: ball(hand ? skin : pants, hand ? 0.042 : 0.06),
        end: ball(hand ? skin : shoe, hand ? 0.045 : 0.06),
      };
    }
  }

  updateMesh() {
    const p = this.p;
    const place = (m, a, b) => {
      const d = V().subVectors(b, a);
      const len = Math.max(d.length(), 1e-4);
      m.position.addVectors(a, b).multiplyScalar(0.5);
      m.scale.set(m.userData.r, len, m.userData.r);
      m.quaternion.setFromUnitVectors(V(0, 1, 0), d.divideScalar(len));
    };
    const pelvisC = V().addVectors(p.lH.pos, p.rH.pos).multiplyScalar(0.5);
    const shoulderC = V().addVectors(p.lS.pos, p.rS.pos).multiplyScalar(0.5);
    const up = V().subVectors(shoulderC, pelvisC).normalize();
    place(this.m.torso, pelvisC.clone().addScaledVector(up, 0.08), shoulderC.clone().addScaledVector(up, -0.06));
    place(this.m.shoulders, p.lS.pos, p.rS.pos);
    place(this.m.pelvis, p.lH.pos, p.rH.pos);
    const neckBase = shoulderC.clone().addScaledVector(up, 0.04);
    place(this.m.neck, neckBase, neckBase.clone().lerp(p.head.pos, 0.6));
    this.m.head.position.copy(p.head.pos);

    for (const n of LIMBS) {
      const { root, joint, end } = LIMB_P[n];
      const mm = this.m[n];
      place(mm.upper, p[root].pos, p[joint].pos);
      place(mm.lower, p[joint].pos, p[end].pos);
      mm.root.position.copy(p[root].pos);
      mm.joint.position.copy(p[joint].pos);
      mm.end.position.copy(p[end].pos);
    }

    const alive = this.state === 'climbing';
    if (this.selected && alive) {
      this.marker.visible = true;
      this.marker.position.copy(p[LIMB_P[this.selected].end].pos).add(V(0, 0, 0.06));
    } else this.marker.visible = false;
  }

  // All geometries/materials in this.root are created per StickClimber instance in buildMesh()
  dispose() {
    super.dispose();
    if (this.root) {
      this.root.parent?.remove(this.root);
      const geos = new Set(), mats = new Set();
      this.root.traverse((o) => {
        if (!o.isMesh) return;
        if (o.geometry) geos.add(o.geometry);
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) if (m) mats.add(m);
      });
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      this.root = null;
    }
  }
}
