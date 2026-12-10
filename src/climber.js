import * as THREE from 'three';
import { Rules, LIMBS, isHand, contactPoint, contactsOf } from './rules.js';
import { STAMINA, staminaRate, armLoad } from './stamina.js';
import { IDENT, standFrame } from './frame.js';
import { env, gIsDown } from './wallShape.js';

/*
 * De klimmer in het spel: wat hij vasthoudt, waar hij naartoe wil, hoeveel kracht hij nog heeft.
 *
 * Plaats in de keten: regels (rules.js) → kaart (reach.js) → houding per stand (stance.js) → overgang
 * (body/transition.js) → beeld per beeld. Deze klasse is de spelkant: ze past de regels toe op de toestand van de
 * klimmer, en laat het lichaam aan een onderklasse over:
 *   - StickClimber (stickClimber.js): het fysische stokpoppetje (punten en stokjes), testpersonage;
 *   - RigClimber (rigClimber.js): het echte Mixamo-personage.
 *
 * Toestand: per ledemaat (lh, rh, lf, rf) een greep (`hold`), het contactpunt (`pos`) of een zet die bezig is (`move`);
 * het bekkendoel van de regels (`hipTarget`, `hipYaw`: in het standframe `standF`, zie frame.js – op de natuurlijke wand de
 * wereld); kracht, belasting en balans; 'climbing' / 'top' / 'falling' / 'fallen'. De onderklasse houdt `hip`, `com` (zwaartepunt) en `comVel` bij en roept per beeld updatePlan en
 * updateStamina op.
 */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const START_Z = 0.3; // afstand heup tot de wand vóór de eerste reset

export class Climber {
  constructor(scene) {
    this.rules = new Rules();
    this.limbs = {};
    for (const n of LIMBS) this.limbs[n] = { name: n, hold: null, pos: V(), move: null };
    this.standF = IDENT;               // standframe (frame.js): gekozen bij reset uit de startgrepen
    this.hip = V(0, 1, START_Z);      // bekkencentrum zoals het lichaam nu staat (wereld)
    this.hipTarget = this.hip.clone(); // waar de regels het bekken willen (standframe: x opzij, y omhoog, z afstand tot de wand)
    this.hipYaw = 0;                   // draaiing van het bekken volgens de regels
    this.com = V();
    this.comVel = V();
    this.shift = V();                  // verschuiving van het bekken door de speler (pijltjes; standframe)
    this.stamina = 100;
    this.balance = 0;
    this.load = 0;
    this.state = 'climbing';
    this.fallReason = '';
    this.fallTime = 0;
    // ring rond het gekozen ledemaat (setSelected)
    this.marker = new THREE.Mesh(
      new THREE.TorusGeometry(0.09, 0.015, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xffc400 })
    );
    this.marker.visible = false;
    scene.add(this.marker);
  }

  // ---------- Regels (rules.js) voor het lichaam van deze klimmer ----------
  setBody(body) { this.rules.setBody(body); }
  get body() { return this.rules.body; }
  off(name) { return this.rules.off(name); }
  len(name) { return this.rules.len(name); }
  plan(contacts) { return this.rules.plan(contacts); }
  solve(contacts, shift, givenBase = null) { return this.rules.solve(contacts, shift, givenBase); }
  // Schouder/heupgewricht volgens het model: geplande heuppositie + lichaamsmaat (voor de spelregels en de kracht; wereld)
  ruleRoot(name) {
    const r = this.rules.rootAt(name, this.hipTarget, this.hipYaw);
    return this.standF.ident ? r : this.standF.toWorld(r, r);
  }
  contacts() {
    return contactsOf(this.limbs);
  }

  // ---------- Start ----------
  // Ledematen op hun startgrepen, bekken zoals de regels het plannen. Geeft de oplossing { p } (de onderklasse zet er
  // het lichaam mee).
  reset(start) {
    for (const n of LIMBS) {
      const l = this.limbs[n];
      l.hold = start[n];
      l.move = null;
      l.pos.copy(contactPoint(start[n], n));
    }
    // standframe rond de startgrepen (natuurlijke wand: de wereld); blijft tot de volgende reset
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

  // Waar schouder/heupgewricht van het lichaam nu zit (keuze van het ledemaat in autoPick); de onderklasse geeft de echte
  rootPos(name) {
    return this.ruleRoot(name);
  }
  // Waar de hand/voet van het lichaam nu is (vertrekpunt van een zet)
  endPos(name) {
    return this.limbs[name].pos.clone();
  }

  // ---------- Regels: kan dit ledemaat deze greep pakken? (rules.js) ----------
  check(name, hold) {
    if (this.state !== 'climbing') return { ok: false, reason: '' };
    return this.rules.check(this.limbs, this.hipTarget, this.hipYaw, name, hold);
  }

  autoPick(hold) {
    // G: greep hoger dan de heup (t.o.v. de zwaartekracht)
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

  // ---------- Per beeld ----------
  // Wat de klimmer "wil": ledematen verplaatsen en doelpositie voor het bekken (regels).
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
      l.pos.addScaledVector(this.standF.n, Math.sin(Math.PI * m.t) * 0.18); // (F: boog van de wand weg)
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
      this.startFall('Geen hand meer aan de wand');
      return;
    }
    // Het doel houdt al rekening met ledematen die onderweg zijn, zodat het lichaam
    // meebeweegt en niet "schokt" als de hand/voet aankomt.
    const planned = [...cs];
    for (const n of LIMBS) if (this.limbs[n].move) planned.push({ name: n, pos: this.limbs[n].move.to, hold: this.limbs[n].move.hold });
    this.planned = this.plan(planned);
    const r = this.solve(planned, this.shift, this.planned);
    this.hipTarget.copy(r.p);
    this.hipYaw = r.p.yaw || 0;
    this.shift.copy(r.p).sub(r.base);
    this.shift.z = 0;
  }

  // ---------- Kracht & balans (stamina.js) ----------
  updateStamina(dt) {
    const cs = this.contacts();
    const hands = cs.filter((c) => isHand(c.name));
    if (!hands.length) return;
    const feet = cs.length - hands.length;
    const grip = hands.reduce((s, c) => s + this.limbs[c.name].hold.grip, 0) / hands.length;
    // Steunvlak: x-bereik van de contacten; zwaartepunt buiten dat bereik = uit balans (F: opzij in het standframe; stap b:
    // "zwaartepunt boven de voeten" t.o.v. de zwaartekracht)
    const F = this.standF, ux = (p) => (F.ident ? p.x : F.toLocal(p).x);
    const xs = cs.map((c) => ux(c.pos)), comX = ux(this.com);
    const minX = Math.min(...xs) - 0.05, maxX = Math.max(...xs) + 0.05;
    const out = Math.max(0, minX - comX, comX - maxX);
    this.balance = out;
    // Gebogen armen kosten meer kracht dan gestrekte armen
    let bend = 0;
    for (const c of hands) bend += Math.max(0, 1 - this.ruleRoot(c.name).distanceTo(c.pos) / this.len(c.name));
    const swing = Math.min(this.comVel.length(), 2);
    const load = armLoad(feet, hands.length, grip, bend, out, swing);
    this.load = load;
    this.stamina += staminaRate(load) * dt;
    this.stamina = THREE.MathUtils.clamp(this.stamina, 0, 100);
    if (this.stamina <= 0) this.startFall('Je armen zijn op!');
  }

  setSelected(name) {
    this.selected = name;
  }
}
