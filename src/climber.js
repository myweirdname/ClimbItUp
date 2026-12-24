import * as THREE from 'three';
import { Rules, LIMBS, isHand, contactPoint } from './rules.js';
import { ClimberState } from './climberState.js';
import { STAMINA, staminaRate, armLoad } from './stamina.js';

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

export class Climber extends ClimberState {
  constructor(scene) {
    super(scene);
    this.rules = new Rules();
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

  // ---------- Start ----------
  // Limbs on their start holds (climberState.js), pelvis as the rules plan it. Returns the solution { p } (the subclass sets
  // the body with it).
  reset(start) {
    this.resetHolds(start);
    this.rules.setFrame(this.standF);
    this.planned = this.plan(this.contacts());
    const r = this.solve(this.contacts(), this.shift, this.planned);
    this.hipTarget.copy(r.p);
    this.hipYaw = r.p.yaw || 0;
    return r;
  }

  rootPos(name) {
    return this.ruleRoot(name);
  }

  // ---------- Rules: can this limb take this hold? (rules.js) ----------
  check(name, hold) {
    if (this.state !== 'climbing') return { ok: false, reason: '' };
    return this.rules.check(this.limbs, this.hipTarget, this.hipYaw, name, hold);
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
}
