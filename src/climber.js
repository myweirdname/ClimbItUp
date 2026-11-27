import * as THREE from 'three';

/*
 * Vereenvoudigd klimmermodel ("hybride" aanpak):
 *  - Handen/voeten die op een greep staan zijn vaste punten.
 *  - De heup (= het lichaam) wordt berekend zodat alle ledematen hun greep
 *    kunnen bereiken (constraint-solver).
 *  - Armen en benen worden getekend met two-bone inverse kinematics.
 *  - Kracht (stamina) daalt afhankelijk van hoeveel gewicht op de handen staat,
 *    het type grepen en de balans.
 */

export const LIMBS = ['lh', 'rh', 'lf', 'rf'];
export const isHand = (n) => n === 'lh' || n === 'rh';
const V = (x, y, z) => new THREE.Vector3(x, y, z);

const HIP_Z = 0.3;            // afstand heup tot de wand
const TORSO = 0.52;           // heup -> schouders
const REACH = 0.97;           // maximaal % gestrekt
const OFF = {                 // schouder/heupgewricht t.o.v. heupcentrum
  lh: V(-0.19, TORSO, 0), rh: V(0.19, TORSO, 0),
  lf: V(-0.11, 0, 0),     rf: V(0.11, 0, 0),
};
const SEG = { lh: [0.31, 0.31], rh: [0.31, 0.31], lf: [0.44, 0.45], rf: [0.44, 0.45] };
const LEN = (n) => SEG[n][0] + SEG[n][1];
const POLE = {                // richting waarin elleboog/knie buigt
  lh: V(-0.6, -1, 0.6), rh: V(0.6, -1, 0.6),
  lf: V(-0.9, 0.1, 1),  rf: V(0.9, 0.1, 1),
};
const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
const FOOT_ABOVE_HIP = 0.1;   // hoogste "high step": voet tot net boven heuphoogte
const MOVE_COST = { hand: 1.5, foot: 0.5 };

export function contactPoint(hold, name) {
  return hold.pos.clone().add(isHand(name) ? V(0, 0.03, 0.05) : V(0, 0.05, 0.07));
}

// Waar de heup "graag" hangt t.o.v. een greep (arm bijna gestrekt omhoog, been licht gebogen)
function preferredHip(name, p) {
  const h = p.clone().sub(OFF[name]);
  if (isHand(name)) h.y -= 0.45;
  else h.y += 0.72;
  return h;
}

// Two-bone IK: geeft gewricht (elleboog/knie) en eindpunt terug.
const _d = new THREE.Vector3(), _b = new THREE.Vector3();
function solveIK(root, target, l1, l2, pole, outJoint, outEnd) {
  _d.subVectors(target, root);
  const dist = Math.max(_d.length(), 1e-4);
  _d.divideScalar(dist);
  const D = THREE.MathUtils.clamp(dist, 0.05, l1 + l2 - 1e-3);
  const cosA = THREE.MathUtils.clamp((l1 * l1 + D * D - l2 * l2) / (2 * l1 * D), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  _b.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_b.lengthSq() < 1e-6) _b.set(0, 0, 1);
  _b.normalize();
  outJoint.copy(root).addScaledVector(_d, l1 * cosA).addScaledVector(_b, l1 * sinA);
  outEnd.copy(root).addScaledVector(_d, D);
}

export class Climber {
  constructor(scene) {
    this.hip = V(0, 1, HIP_Z);
    this.hipTarget = this.hip.clone();
    this.shift = V(0, 0, 0);
    this.limbs = {};
    for (const n of LIMBS) {
      this.limbs[n] = { name: n, hold: null, pos: V(0, 0, 0), move: null, joint: V(0, 0, 0), end: V(0, 0, 0) };
    }
    this.stamina = 100;
    this.balance = 0;
    this.load = 0;
    this.state = 'climbing';
    this.fallReason = '';
    this.vel = V(0, 0, 0);
    this.spin = 0;
    this.buildMesh(scene);
  }

  reset(start) {
    for (const n of LIMBS) {
      const l = this.limbs[n];
      l.hold = start[n];
      l.move = null;
      l.pos.copy(contactPoint(start[n], n));
    }
    this.shift.set(0, 0, 0);
    const r = this.solve(this.contacts(), this.shift);
    this.hip.copy(r.p);
    this.hipTarget.copy(r.p);
    this.stamina = 100;
    this.state = 'climbing';
    this.spin = 0;
    this.root.rotation.set(0, 0, 0);
  }

  contacts() {
    return LIMBS.filter((n) => this.limbs[n].hold).map((n) => ({ name: n, pos: this.limbs[n].pos }));
  }

  // Zoek een heuppositie waarbij elk vastgezet ledemaat zijn greep kan bereiken.
  solve(contacts, shift) {
    const base = V(0, 0, 0);
    for (const c of contacts) base.add(preferredHip(c.name, c.pos));
    base.divideScalar(Math.max(contacts.length, 1));
    base.z = HIP_Z;
    const p = base.clone().add(shift);
    p.z = HIP_Z;
    const a = new THREE.Vector3();
    let viol = 0;
    for (let it = 0; it < 40; it++) {
      viol = 0;
      for (const c of contacts) {
        a.copy(p).add(OFF[c.name]);
        const dz = c.pos.z - a.z;
        const max = LEN(c.name) * REACH;
        const maxXY = Math.sqrt(Math.max(max * max - dz * dz, 0.01));
        const dx = c.pos.x - a.x, dy = c.pos.y - a.y;
        const dxy = Math.hypot(dx, dy);
        if (dxy > maxXY) {
          const k = (dxy - maxXY) / dxy;
          p.x += dx * k;
          p.y += dy * k;
          viol = Math.max(viol, dxy - maxXY);
        }
        // Een voet kan niet (veel) hoger staan dan de heup
        if (!isHand(c.name) && p.y < c.pos.y - FOOT_ABOVE_HIP) {
          viol = Math.max(viol, c.pos.y - FOOT_ABOVE_HIP - p.y);
          p.y = c.pos.y - FOOT_ABOVE_HIP;
        }
      }
      if (viol < 1e-4) break;
    }
    if (p.y < 0.6) p.y = 0.6;
    // eindcontrole
    viol = 0;
    for (const c of contacts) {
      a.copy(p).add(OFF[c.name]);
      viol = Math.max(viol, a.distanceTo(c.pos) - LEN(c.name) * REACH);
      if (!isHand(c.name)) viol = Math.max(viol, c.pos.y - FOOT_ABOVE_HIP - p.y);
    }
    return { p, viol, base };
  }

  anchor(name, hip = this.hip) {
    return hip.clone().add(OFF[name]);
  }

  // Kan dit ledemaat deze greep pakken? Geeft {ok, reason}.
  check(name, hold) {
    if (this.state !== 'climbing') return { ok: false, reason: '' };
    const l = this.limbs[name];
    if (l.move) return { ok: false, reason: 'Dat ledemaat is al onderweg' };
    if (l.hold === hold) return { ok: false, reason: 'Staat al op die greep' };
    const busy = LIMBS.some((o) => o !== name && isHand(o) !== isHand(name) &&
      (this.limbs[o].hold === hold || this.limbs[o].move?.hold === hold));
    if (busy) return { ok: false, reason: isHand(name) ? 'Daar staat je voet' : 'Daar zit je hand' };
    const others = this.contacts().filter((c) => c.name !== name);
    if (!others.some((c) => isHand(c.name))) {
      return { ok: false, reason: 'Houd minstens één hand vast!' };
    }
    const target = contactPoint(hold, name);
    // Bereikbaar vanuit de huidige lichaamspositie?
    const reach = this.anchor(name, this.hipTarget).distanceTo(target);
    if (reach > LEN(name) * REACH + 0.04) return { ok: false, reason: 'Te ver – verschuif je lichaam (pijltjes)' };
    // En is de nieuwe houding haalbaar voor alle ledematen samen?
    const r = this.solve([...others, { name, pos: target }], this.shift);
    if (r.viol > 0.03) {
      const high = !isHand(name) && target.y - FOOT_ABOVE_HIP > r.p.y + 0.02;
      return { ok: false, reason: high ? 'Voet te hoog – duw je lichaam eerst omhoog' : 'Die houding gaat niet met je andere ledematen' };
    }
    return { ok: true };
  }

  // Kies automatisch het beste ledemaat voor een greep.
  autoPick(hold) {
    const high = hold.pos.y > this.hip.y + 0.1;
    const order = high ? [['lh', 'rh'], ['lf', 'rf']] : [['lf', 'rf'], ['lh', 'rh']];
    for (const group of order) {
      const ok = group
        .filter((n) => this.check(n, hold).ok)
        .sort((a, b) => this.anchor(a).distanceTo(hold.pos) - this.anchor(b).distanceTo(hold.pos));
      if (ok.length) return ok[0];
    }
    return null;
  }

  startMove(name, hold) {
    const res = this.check(name, hold);
    if (!res.ok) return res;
    const l = this.limbs[name];
    const to = contactPoint(hold, name);
    const dist = l.pos.distanceTo(to);
    l.hold = null;
    l.move = { from: l.pos.clone(), to, hold, t: 0, dur: 0.3 + dist * 0.35 };
    this.stamina -= isHand(name) ? MOVE_COST.hand : MOVE_COST.foot;
    return { ok: true };
  }

  startFall(reason) {
    if (this.state !== 'climbing') return;
    this.state = 'falling';
    this.fallReason = reason;
    for (const n of LIMBS) {
      this.limbs[n].hold = null;
      this.limbs[n].move = null;
    }
    this.vel.set((Math.random() - 0.5) * 0.6, 0.3, 1.0);
    this.spin = (Math.random() - 0.5) * 2;
  }

  update(dt, input) {
    if (this.state === 'climbing') this.updateClimbing(dt, input);
    else if (this.state === 'falling') this.updateFalling(dt);
    else if (this.state === 'top') this.hip.lerp(this.hipTarget, 1 - Math.exp(-6 * dt));
    this.updateLimbPoses(dt);
    this.updateMesh();
  }

  updateClimbing(dt, input) {
    // Lichaam verschuiven met pijltjes
    this.shift.x += input.x * dt * 0.9;
    this.shift.y += input.y * dt * 0.9;

    // Ledematen in beweging
    for (const n of LIMBS) {
      const l = this.limbs[n];
      if (!l.move) continue;
      const m = l.move;
      m.t = Math.min(1, m.t + dt / m.dur);
      const e = m.t < 0.5 ? 2 * m.t * m.t : 1 - Math.pow(-2 * m.t + 2, 2) / 2;
      l.pos.lerpVectors(m.from, m.to, e);
      l.pos.z += Math.sin(Math.PI * m.t) * 0.18; // boogje weg van de wand
      if (m.t >= 1) {
        l.pos.copy(m.to);
        l.hold = m.hold;
        l.move = null;
        if (m.hold.type === 'top' && isHand(n)) {
          this.state = 'top';
          return;
        }
      }
    }

    const cs = this.contacts();
    if (!cs.some((c) => isHand(c.name))) {
      this.startFall('Geen hand meer aan de wand');
      return;
    }

    // Lichaamspositie oplossen
    const r = this.solve(cs, this.shift);
    this.hipTarget.copy(r.p);
    this.shift.copy(r.p).sub(r.base);
    this.shift.z = 0;
    this.hip.lerp(this.hipTarget, 1 - Math.exp(-7 * dt));

    // --- Kracht & balans ---
    const hands = cs.filter((c) => isHand(c.name));
    const feet = cs.length - hands.length;
    const grip = hands.reduce((s, c) => s + this.limbs[c.name].hold.grip, 0) / hands.length;
    const footSupport = feet === 0 ? 0 : feet === 1 ? 0.5 : 0.78;
    // Steunvlak: x-bereik van alle contacten; zwaartepunt ≈ heup
    const xs = cs.map((c) => c.pos.x);
    const minX = Math.min(...xs) - 0.05, maxX = Math.max(...xs) + 0.05;
    const out = Math.max(0, minX - this.hip.x, this.hip.x - maxX);
    // Met één hand en voeten aan één kant draai je weg ("barn door")
    this.balance = out;
    let load = (1 - footSupport) * (hands.length === 1 ? 1.7 : 1) * grip + out * 5;
    // Hoe hoger de heup t.o.v. de handen, hoe meer je "duwt" i.p.v. hangt → lichter
    this.load = load;
    if (load > 0.3) this.stamina -= (load - 0.3) * 14 * dt + 0.5 * dt;
    else this.stamina += (0.3 - load) * 14 * dt;
    this.stamina = THREE.MathUtils.clamp(this.stamina, 0, 100);
    if (this.stamina <= 0) this.startFall('Je armen zijn op!');
  }

  updateFalling(dt) {
    this.vel.y -= 9.81 * dt;
    this.vel.z *= 1 - 1.5 * dt;
    this.hip.addScaledVector(this.vel, dt);
    this.root.rotation.z += this.spin * dt;
    const groundY = 0.55;
    if (this.hip.y <= groundY) {
      this.hip.y = groundY;
      this.state = 'fallen';
    }
  }

  // Vrije ledematen laten hangen / zwaaien
  updateLimbPoses(dt) {
    for (const n of LIMBS) {
      const l = this.limbs[n];
      if (l.hold || l.move) continue;
      const a = this.anchor(n);
      let target;
      if (this.state === 'falling' || this.state === 'fallen') {
        target = isHand(n) ? a.clone().add(V(SIDE[n] * 0.35, this.state === 'fallen' ? -0.3 : 0.35, 0.2))
                           : a.clone().add(V(SIDE[n] * 0.2, -0.75, 0.3));
      } else {
        target = isHand(n) ? a.clone().add(V(SIDE[n] * 0.12, -0.5, 0.15))
                           : a.clone().add(V(SIDE[n] * 0.1, -0.8, 0.1));
      }
      l.pos.lerp(target, 1 - Math.exp(-8 * dt));
    }
  }

  // ---------- Weergave ----------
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
    // Markering voor het geselecteerde ledemaat
    this.marker = new THREE.Mesh(
      new THREE.TorusGeometry(0.09, 0.015, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xffc400 })
    );
    this.marker.visible = false;
    scene.add(this.marker);
  }

  setSelected(name) {
    this.selected = name;
  }

  updateMesh() {
    const place = (m, a, b) => {
      const d = new THREE.Vector3().subVectors(b, a);
      const len = Math.max(d.length(), 1e-4);
      m.position.addVectors(a, b).multiplyScalar(0.5);
      m.scale.set(m.userData.r, len, m.userData.r);
      m.quaternion.setFromUnitVectors(V(0, 1, 0), d.divideScalar(len));
    };
    // In de val draaien we de hele groep rond de heup; we tekenen dus lokaal t.o.v. heup.
    const falling = this.state === 'falling' || this.state === 'fallen';
    const hip = falling ? V(0, 0, 0) : this.hip;
    this.root.position.copy(falling ? this.hip : V(0, 0, 0));
    if (!falling) this.root.rotation.set(0, 0, 0);

    const neck = hip.clone().add(V(0, TORSO + 0.05, 0));
    const lS = hip.clone().add(OFF.lh), rS = hip.clone().add(OFF.rh);
    const lH = hip.clone().add(OFF.lf), rH = hip.clone().add(OFF.rf);
    place(this.m.torso, hip.clone().add(V(0, 0.08, 0)), hip.clone().add(V(0, TORSO - 0.06, 0)));
    place(this.m.shoulders, lS, rS);
    place(this.m.pelvis, lH, rH);
    place(this.m.neck, neck, neck.clone().add(V(0, 0.08, 0)));
    // hoofd kijkt licht omhoog/naar de wand
    this.m.head.position.copy(neck).add(V(0, 0.17, -0.02));

    for (const n of LIMBS) {
      const l = this.limbs[n];
      const root = hip.clone().add(OFF[n]);
      const target = falling ? l.pos.clone().sub(this.hip) : l.pos;
      solveIK(root, target, SEG[n][0], SEG[n][1], POLE[n], l.joint, l.end);
      const mm = this.m[n];
      place(mm.upper, root, l.joint);
      place(mm.lower, l.joint, l.end);
      mm.root.position.copy(root);
      mm.joint.position.copy(l.joint);
      mm.end.position.copy(l.end);
    }

    if (this.selected && !falling) {
      this.marker.visible = true;
      this.marker.position.copy(this.limbs[this.selected].end).add(V(0, 0, 0.06));
    } else this.marker.visible = false;
  }
}
