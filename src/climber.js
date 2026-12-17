import * as THREE from 'three';
import { Rules, LIMBS, isHand, contactPoint, contactsOf } from './rules.js';
import { STAMINA, staminaRate, armLoad } from './stamina.js';
import { IDENT, standFrame } from './frame.js';
import { env, gIsDown } from './wallShape.js';

/*
 * The climber in the game: what it is holding, where it wants to go, how much stamina it has left.
 *
 * Place in the chain: rules (rules.js) → map (reach.js) → pose per stance (stance.js) → transition
 * (body/transition.js) → frame by frame. This class is the game side: it applies the rules to the state of the
 * climber, and leaves the body to a subclass:
 *   - StickClimber (stickClimber.js): the physical stick figure (points and sticks), test character;
 *   - RigClimber (rigClimber.js): the real Mixamo character.
 *
 * State: per limb (lh, rh, lf, rf) a hold (`hold`), the contact point (`pos`) or a move in progress (`move`);
 * the pelvis target of the rules (`hipTarget`, `hipYaw`: in the stance frame `standF`, see frame.js – on the natural wall the
 * world); stamina, load and balance; 'climbing' / 'top' / 'falling' / 'fallen'. The subclass keeps `hip`, `com` (centre of mass) and `comVel` up to date and calls updatePlan and
 * updateStamina every frame.
 */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const START_Z = 0.3; // hip-to-wall distance before the first reset

export class Climber {
  constructor(scene) {
    this.rules = new Rules();
    this.limbs = {};
    for (const n of LIMBS) this.limbs[n] = { name: n, hold: null, pos: V(), move: null };
    this.standF = IDENT;               // stance frame (frame.js): chosen at reset from the start holds
    this.hip = V(0, 1, START_Z);      // pelvis centre as the body is now (world)
    this.hipTarget = this.hip.clone(); // where the rules want the pelvis (stance frame: x sideways, y up, z distance to the wall)
    this.hipYaw = 0;                   // rotation of the pelvis according to the rules
    this.com = V();
    this.comVel = V();
    this.shift = V();                  // pelvis shift by the player (arrows; stance frame)
    this.stamina = 100;
    this.balance = 0;
    this.load = 0;
    this.state = 'climbing';
    this.fallReason = '';
    this.fallTime = 0;
    // ring around the selected limb (setSelected)
    this.marker = new THREE.Mesh(
      new THREE.TorusGeometry(0.09, 0.015, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xffc400 })
    );
    this.marker.visible = false;
    scene.add(this.marker);
  }

  // ---------- Rules (rules.js) for the body of this climber ----------
  setBody(body) { this.rules.setBody(body); }
  get body() { return this.rules.body; }
  off(name) { return this.rules.off(name); }
  len(name) { return this.rules.len(name); }
  plan(contacts) { return this.rules.plan(contacts); }
  solve(contacts, shift, givenBase = null) { return this.rules.solve(contacts, shift, givenBase); }
  // Shoulder/hip joint according to the model: planned hip position + body measurement (for the game rules and the stamina; world)
  ruleRoot(name) {
    const r = this.rules.rootAt(name, this.hipTarget, this.hipYaw);
    return this.standF.ident ? r : this.standF.toWorld(r, r);
  }
  contacts() {
    return contactsOf(this.limbs);
  }

  // ---------- Start ----------
  // Limbs on their start holds, pelvis as the rules plan it. Returns the solution { p } (the subclass sets
  // the body with it).
  reset(start) {
    for (const n of LIMBS) {
      const l = this.limbs[n];
      l.hold = start[n];
      l.move = null;
      l.pos.copy(contactPoint(start[n], n));
    }
    // stance frame around the start holds (natural wall: the world); stays until the next reset
    this.standF = standFrame(LIMBS.filter((n) => start[n]).map((n) => this.limbs[n].pos));
    this.rules.setFrame(this.standF);
    this.shift.set(0, 0, 0);
    this.planned = this.plan(this.contacts());
    const r = this.solve(this.contacts(), this.shift, this.planned);
    this.hipTarget.copy(r.p);
    this.hipYaw = r.p.yaw || 0;
    this.stamina = 100;
    this.state = 'climbing';
    this.fallTime = 0;
    return r;
  }

  // Where the shoulder/hip joint of the body is now (choice of the limb in autoPick); the subclass gives the real one
  rootPos(name) {
    return this.ruleRoot(name);
  }
  // Where the hand/foot of the body is now (departure point of a move)
  endPos(name) {
    return this.limbs[name].pos.clone();
  }

  // ---------- Rules: can this limb take this hold? (rules.js) ----------
  check(name, hold) {
    if (this.state !== 'climbing') return { ok: false, reason: '' };
    return this.rules.check(this.limbs, this.hipTarget, this.hipYaw, name, hold);
  }

  autoPick(hold) {
    // G: hold higher than the hip (relative to gravity)
    const high = gIsDown() ? hold.pos.y > this.hip.y + 0.1 : -hold.pos.clone().sub(this.hip).dot(env.g) > 0.1;
    const order = high ? [['lh', 'rh'], ['lf', 'rf']] : [['lf', 'rf'], ['lh', 'rh']];
    for (const group of order) {
      const ok = group
        .filter((n) => this.check(n, hold).ok)
        .sort((a, b) => this.rootPos(a).distanceTo(hold.pos) - this.rootPos(b).distanceTo(hold.pos));
      if (ok.length) return ok[0];
    }
    return null;
  }

  startMove(name, hold) {
    const res = this.check(name, hold);
    if (!res.ok) return res;
    const l = this.limbs[name];
    const to = contactPoint(hold, name);
    const from = this.endPos(name);
    l.hold = null;
    l.move = { from, to, hold, t: 0, dur: 0.3 + from.distanceTo(to) * 0.35 };
    this.stamina -= isHand(name) ? STAMINA.move.hand : STAMINA.move.foot;
    return { ok: true };
  }

  startFall(reason) {
    if (this.state !== 'climbing') return;
    this.state = 'falling';
    this.fallReason = reason;
    this.fallTime = 0;
    for (const n of LIMBS) {
      this.limbs[n].hold = null;
      this.limbs[n].move = null;
    }
  }

  // ---------- Per frame ----------
  // What the climber "wants": move limbs and a target position for the pelvis (rules).
  updatePlan(dt, input) {
    this.shift.x += input.x * dt * 0.9;
    this.shift.y += input.y * dt * 0.9;

    for (const n of LIMBS) {
      const l = this.limbs[n];
      if (!l.move) continue;
      const m = l.move;
      m.t = Math.min(1, m.t + dt / m.dur);
      const e = m.t < 0.5 ? 2 * m.t * m.t : 1 - Math.pow(-2 * m.t + 2, 2) / 2;
      l.pos.lerpVectors(m.from, m.to, e);
      l.pos.addScaledVector(this.standF.n, Math.sin(Math.PI * m.t) * 0.18); // (F: arc away from the wall)
      if (m.t >= 1) {
        l.pos.copy(m.to);
        l.hold = m.hold;
        l.move = null;
        if (m.hold.type === 'top' && isHand(n)) this.state = 'top';
      }
    }
    if (this.state !== 'climbing') return;

    const cs = this.contacts();
    if (!cs.some((c) => isHand(c.name))) {
      this.startFall('No hand left on the wall');
      return;
    }
    // The target already accounts for limbs that are on their way, so that the body
    // moves along and does not "jolt" when the hand/foot arrives.
    const planned = [...cs];
    for (const n of LIMBS) if (this.limbs[n].move) planned.push({ name: n, pos: this.limbs[n].move.to, hold: this.limbs[n].move.hold });
    this.planned = this.plan(planned);
    const r = this.solve(planned, this.shift, this.planned);
    this.hipTarget.copy(r.p);
    this.hipYaw = r.p.yaw || 0;
    this.shift.copy(r.p).sub(r.base);
    this.shift.z = 0;
  }

  // ---------- Stamina & balance (stamina.js) ----------
  updateStamina(dt) {
    const cs = this.contacts();
    const hands = cs.filter((c) => isHand(c.name));
    if (!hands.length) return;
    const feet = cs.length - hands.length;
    const grip = hands.reduce((s, c) => s + this.limbs[c.name].hold.grip, 0) / hands.length;
    // Support base: x range of the contacts; centre of mass outside that range = out of balance (F: sideways in the stance frame; step b:
    // "centre of mass above the feet" relative to gravity)
    const F = this.standF, ux = (p) => (F.ident ? p.x : F.toLocal(p).x);
    const xs = cs.map((c) => ux(c.pos)), comX = ux(this.com);
    const minX = Math.min(...xs) - 0.05, maxX = Math.max(...xs) + 0.05;
    const out = Math.max(0, minX - comX, comX - maxX);
    this.balance = out;
    // Bent arms cost more stamina than straight arms
    let bend = 0;
    for (const c of hands) bend += Math.max(0, 1 - this.ruleRoot(c.name).distanceTo(c.pos) / this.len(c.name));
    const swing = Math.min(this.comVel.length(), 2);
    const load = armLoad(feet, hands.length, grip, bend, out, swing);
    this.load = load;
    this.stamina += staminaRate(load) * dt;
    this.stamina = THREE.MathUtils.clamp(this.stamina, 0, 100);
    if (this.stamina <= 0) this.startFall('Your arms are spent!');
  }

  setSelected(name) {
    this.selected = name;
  }

  //marker geometry/material are created per Climber instance, not shared
  dispose() {
    if (this.marker) {
      this.marker.parent?.remove(this.marker);
      this.marker.geometry?.dispose();
      this.marker.material?.dispose();
      this.marker = null;
    }
  }
}
