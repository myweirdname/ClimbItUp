import * as THREE from 'three';

/*
 * Klimmer als fysisch lichaam: "punten en stokjes" met position-based dynamics (PBD).
 *
 *  - Elk gewricht is een punt met een massa (hoofd, schouders, ellebogen, handen, ...).
 *  - Botten zijn stokjes met een vaste lengte; de romp is een stijf blok.
 *  - Zwaartekracht trekt alles naar beneden; de wand en de grond duwen terug.
 *  - Handen/voeten op een greep zijn vastgepind.
 *  - "Spieren" zijn zachte duwtjes: de romp wil naar een doelpositie (die de speler
 *    met de pijltjes verschuift), knieën/ellebogen buigen de goede kant op, vrije
 *    ledematen nemen een rusthouding aan. Spieren zijn sterker met voeten op de wand
 *    en zwakker als je kracht op raakt.
 *  - Bij een val gaan de spieren uit en wordt het lichaam vanzelf een ragdoll.
 */

export const LIMBS = ['lh', 'rh', 'lf', 'rf'];
export const isHand = (n) => n === 'lh' || n === 'rh';
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------- Afmetingen & instellingen ----------
const GOAL_Z = 0.3;           // gewenste afstand heup tot de wand
const TORSO = 0.52;           // heup -> schouders
const REACH = 0.97;           // maximaal % gestrekt
const OFF = {                 // schouder/heupgewricht t.o.v. bekkencentrum
  lh: V(-0.19, TORSO, 0), rh: V(0.19, TORSO, 0),
  lf: V(-0.11, 0, 0),     rf: V(0.11, 0, 0),
};
const SEG = { lh: [0.31, 0.31], rh: [0.31, 0.31], lf: [0.44, 0.45], rf: [0.44, 0.45] };
const LEN = (n) => SEG[n][0] + SEG[n][1];
const POLE = {                // richting waarin elleboog/knie buigt
  lh: V(-0.35, -0.6, 1), rh: V(0.35, -0.6, 1),   // ellebogen omlaag/naar achter, niet opzij
  lf: V(-0.8, 0.7, 0.9), rf: V(0.8, 0.7, 0.9),   // knieën naar buiten en omhoog (kikkerstand)
};
const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
// Werkgeheugen voor plan() (geen nieuwe objecten per aanroep)
const PLAN = Object.fromEntries(['px', 'py', 'dz2', 'lim', 'near', 'hand', 'above', 'spread'].map((k) => [k, new Float64Array(8)]));
const FOOT_ABOVE_HIP = 0.1;   // hoogste "high step": voet tot net boven heuphoogte
const MAX_DISCOMFORT = 0.8;   // houdingen die "duurder" zijn mag je niet aannemen
// De spelregels van check() op één plek, zodat de computerklimmer (beta.js) exact dezelfde gebruikt
export const RULES = { reach: REACH, slack: 0.06, viol: 0.03, comfort: MAX_DISCOMFORT, hipZ: GOAL_Z };
// Krachtsysteem (ook gebruikt door de computerklimmer, zodat die weet waar hij moet rusten)
export const STAMINA = {
  footSupport: [0, 0.65, 0.8], // deel van het gewicht dat 0 / 1 / 2 voeten dragen
  oneHand: 1.7,                // aan één hand hangen
  bend: 0.5, out: 5, swing: 0.15,
  restBelow: 0.3,              // onder deze belasting herstel je
  drain: 14, drainBase: 0.3, recover: 25,
  move: { hand: 0.8, foot: 0.2 },
};
// Kracht per seconde bij een belasting (negatief = verlies)
export const staminaRate = (load) => (load > STAMINA.restBelow
  ? -((load - STAMINA.restBelow) * STAMINA.drain + STAMINA.drainBase)
  : (STAMINA.restBelow - load) * STAMINA.recover);

const GRAVITY = -9.81;
const SUBSTEPS = 4;
const ITERS = 3;

// Punten van het lichaam: rustpositie t.o.v. bekkencentrum (wand ligt richting -z), massa, straal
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

export function contactPoint(hold, name) {
  return hold.pos.clone().add(isHand(name) ? V(0, 0.03, 0.05) : V(0, 0.05, 0.07));
}


// Two-bone IK: waar het gewricht (elleboog/knie) idealiter zit.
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

export class Climber {
  constructor(scene) {
    // Punten
    this.p = {};
    for (const [name, def] of Object.entries(BODY)) {
      this.p[name] = {
        name, pos: V(), prev: V(), w: 1 / def.m, m: def.m, r: def.r, pin: null,
        torso: TORSO_PTS.includes(name) || name === 'head',
      };
    }
    this.totalMass = Object.values(BODY).reduce((s, d) => s + d.m, 0);

    // Stokjes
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
      // niet helemaal dichtvouwen
      stick(root, end, isHand(n) ? 0.2 : 0.3, { limb: n, rootSide: true, min: true });
    }

    this.limbs = {};
    for (const n of LIMBS) this.limbs[n] = { name: n, hold: null, pos: V(), move: null };

    this.hip = V(0, 1, GOAL_Z);       // bekkencentrum (afgeleid van de punten)
    this.hipTarget = this.hip.clone(); // doel voor de "spieren"
    this.com = V();
    this.comVel = V();
    this.shift = V();
    this.stamina = 100;
    this.balance = 0;
    this.load = 0;
    this.state = 'climbing';
    this.fallReason = '';
    this.fallTime = 0;
    this.buildMesh(scene);
  }

  // ---------- Start ----------
  reset(start) {
    for (const n of LIMBS) {
      const l = this.limbs[n];
      l.hold = start[n];
      l.move = null;
      l.pos.copy(contactPoint(start[n], n));
    }
    this.shift.set(0, 0, 0);
    this.planned = this.plan(this.contacts());
    const r = this.solve(this.contacts(), this.shift, this.planned);
    this.hipTarget.copy(r.p);
    this.placeBody(r.p);
    this.stamina = 100;
    this.state = 'climbing';
    this.fallTime = 0;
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

  contacts() {
    return LIMBS.filter((n) => this.limbs[n].hold).map((n) => ({ name: n, pos: this.limbs[n].pos }));
  }

  // Houdingsplanner: welke bekkenpositie zou een klimmer kiezen?
  // Klimregels als "kosten": armen zo gestrekt mogelijk, benen niet diep gehurkt,
  // voet niet boven de heup, zwaartepunt boven de voeten. We zoeken het minimum.
  // De kosten hebben soms twee dalen (laag hangen met gebogen benen, of hoog staan met gebogen armen).
  // Daarom zoeken we vanuit twee vaste beginpunten (hangend en staand) en nemen we het beste dal:
  // dezelfde grepen geven zo altijd dezelfde houding, in het spel én in de wandcontrole (beta.js).
  plan(contacts) {
    // Per contact alles vooraf uitrekenen (dit wordt duizenden keren per wandcontrole aangeroepen)
    const n = contacts.length, { px: PX, py: PY, dz2: DZ2, lim: LIM, near: NEAR, hand: HAND, above: ABOVE, spread: SPREAD } = PLAN;
    // Balanspunt: boven de voeten (dubbel gewicht), tussen de handen als je hangt
    let bx = 0, bw = 0, nh = 0, nf = 0, seedH = 0, seedF = 0;
    for (let i = 0; i < n; i++) {
      const c = contacts[i], o = this.off(c.name), len = this.len(c.name), h = isHand(c.name);
      PX[i] = c.pos.x - o.x;                 // waar de heup moet zijn om recht onder/boven het contact te zitten
      PY[i] = c.pos.y - o.y;
      DZ2[i] = (c.pos.z - GOAL_Z) * (c.pos.z - GOAL_Z);
      LIM[i] = len * REACH;                  // verder kan niet
      NEAR[i] = h ? len * REACH * 0.97 : 0.75 * len; // dichter = arm gebogen / diep gehurkt
      HAND[i] = h ? 1 : 0;
      ABOVE[i] = c.pos.y - FOOT_ABOVE_HIP;   // voet niet hoger dan dit boven de heup
      SPREAD[i] = 0.23 * len;                // zoveel mag een voet op heuphoogte opzij staan
      bx += c.pos.x * (h ? 1 : 2);
      bw += h ? 1 : 2;
      if (h) { nh++; seedH += PY[i] - 0.84 * len; } else { nf++; seedF += PY[i] + 0.81 * len; }
    }
    bx /= Math.max(bw, 1);
    const wBal = nf ? 4 : 0.5;
    const cost = (x, y) => {
      let c = wBal * (x - bx) * (x - bx);
      for (let i = 0; i < n; i++) {
        const dx = PX[i] - x, dy = PY[i] - y;
        const d = Math.sqrt(dx * dx + dy * dy + DZ2[i]);
        const t = NEAR[i] - d;
        if (HAND[i]) {
          if (t > 0) c += 4 * t * t;         // arm gebogen
          if (dy < 0) c += 3 * dy * dy;      // schouder boven de hand = opdrukken
        } else {
          if (t > 0) c += 3 * t * t;         // diep gehurkt
          const above = ABOVE[i] - y;
          if (above > 0) c += 500 * above * above;
          // spagaat: hoe hoger de voet, hoe minder ver opzij (±40° vanaf loodrecht + wat ruimte
          // voor knieën naar buiten). Een high step vlak onder het lichaam blijft mogelijk.
          const wide = Math.abs(dx) - (SPREAD[i] + 0.8 * Math.max(0, -dy));
          if (wide > 0) c += 8 * wide * wide;
        }
        if (d > LIM[i]) c += 500 * (d - LIM[i]) * (d - LIM[i]);
      }
      return c;
    };
    // Eenvoudige patroonzoektocht (robuust en snel genoeg) vanuit elk beginpunt
    let bestX = 0, bestY = 0, bestC = Infinity;
    const descend = (x, y) => {
      let best = cost(x, y), s = 0.2;
      for (let it = 0; it < 200 && s > 0.004; it++) {
        let moved = false;
        for (let k = 0; k < 8; k++) {
          const nx = x + DIRS[k][0] * s, ny = y + DIRS[k][1] * s;
          const c = cost(nx, ny);
          if (c < best) { best = c; x = nx; y = ny; moved = true; break; }
        }
        if (!moved) s *= 0.5;
      }
      if (best < bestC - 1e-9) { bestC = best; bestX = x; bestY = y; }
    };
    if (nh) descend(bx, seedH / nh);   // hangend
    if (nf) descend(bx, seedF / nf);   // staand
    if (!nh && !nf) descend(bx, 1);
    const p = V(bestX, Math.max(bestY, 0.6), GOAL_Z);
    p.cost = bestC; // hoe "ongemakkelijk" de beste houding is
    return p;
  }

  // Zoek een bekkenpositie waarbij elk vastgezet ledemaat zijn greep kan bereiken.
  // `base` is de gewenste houding (planner); zonder base gebruiken we een snelle schatting.
  solve(contacts, shift, givenBase = null) {
    const base = V();
    if (givenBase) base.copy(givenBase);
    else {
      for (const c of contacts) base.add(this.preferredHip(c.name, c.pos));
      base.divideScalar(Math.max(contacts.length, 1));
    }
    base.z = GOAL_Z;
    const p = base.clone().add(shift);
    p.z = GOAL_Z;
    const a = V();
    let viol = 0;
    for (let it = 0; it < 40; it++) {
      viol = 0;
      for (const c of contacts) {
        a.copy(p).add(this.off(c.name));
        const dz = c.pos.z - a.z;
        const max = this.len(c.name) * REACH;
        const maxXY = Math.sqrt(Math.max(max * max - dz * dz, 0.01));
        const dx = c.pos.x - a.x, dy = c.pos.y - a.y;
        const dxy = Math.hypot(dx, dy);
        if (dxy > maxXY) {
          const k = (dxy - maxXY) / dxy;
          p.x += dx * k;
          p.y += dy * k;
          viol = Math.max(viol, dxy - maxXY);
        }
        if (!isHand(c.name) && p.y < c.pos.y - FOOT_ABOVE_HIP) {
          viol = Math.max(viol, c.pos.y - FOOT_ABOVE_HIP - p.y);
          p.y = c.pos.y - FOOT_ABOVE_HIP;
        }
      }
      if (viol < 1e-4) break;
    }
    if (p.y < 0.6) p.y = 0.6;
    viol = 0;
    for (const c of contacts) {
      a.copy(p).add(this.off(c.name));
      viol = Math.max(viol, a.distanceTo(c.pos) - this.len(c.name) * REACH);
      if (!isHand(c.name)) viol = Math.max(viol, c.pos.y - FOOT_ABOVE_HIP - p.y);
    }
    return { p, viol, base };
  }

  // ---------- Lichaamsmaten ----------
  // Standaard de maten van het eenvoudige spel-lichaam; een echt personage kan zijn eigen
  // gemeten maten geven met setBody({ off: {lh,rh,lf,rf: Vector3 t.o.v. heup}, len: {lh,rh,lf,rf} }).
  setBody(body) {
    this.body = body;
  }
  off(name) {
    return (this.body && this.body.off[name]) || OFF[name];
  }
  len(name) {
    return (this.body && this.body.len[name]) || LEN(name);
  }
  preferredHip(name, p) {
    const h = p.clone().sub(this.off(name));
    // hand: arm bijna gestrekt omhoog; voet: been licht gebogen
    if (isHand(name)) h.y -= 0.84 * this.len(name);
    else h.y += 0.81 * this.len(name);
    return h;
  }

  rootPos(name) {
    return this.p[LIMB_P[name].root].pos;
  }
  // Schouder/heupgewricht volgens het model: geplande heuppositie + lichaamsmaat (voor de spelregels)
  ruleRoot(name) {
    const p = this.hipTarget.clone().add(this.off(name));
    p.z = GOAL_Z;
    return p;
  }

  // ---------- Regels: kan dit ledemaat deze greep pakken? ----------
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
    // Bereikbaar vanuit de houding waar het lichaam naartoe gaat? (het model, niet het animatiebot:
    // anders hangt "te ver" af van het moment in de animatie en kan de wandcontrole niets garanderen)
    const reach = this.ruleRoot(name).distanceTo(target);
    if (reach > this.len(name) * RULES.reach + RULES.slack) return { ok: false, reason: 'Te ver – verschuif je lichaam (pijltjes)' };
    // En is de nieuwe houding haalbaar voor alle ledematen samen?
    const after = [...others, { name, pos: target }];
    const r = this.solve(after, this.shift);
    if (r.viol < RULES.viol && this.plan(after).cost > RULES.comfort) {
      return { ok: false, reason: 'Te onnatuurlijke houding (spagaat?)' };
    }
    if (r.viol > RULES.viol) {
      const high = !isHand(name) && target.y - FOOT_ABOVE_HIP > r.p.y + 0.02;
      return { ok: false, reason: high ? 'Voet te hoog – duw je lichaam eerst omhoog' : 'Die houding gaat niet met je andere ledematen' };
    }
    return { ok: true };
  }

  autoPick(hold) {
    const high = hold.pos.y > this.hip.y + 0.1;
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
    const from = this.p[LIMB_P[name].end].pos.clone();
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
    // klein duwtje van de wand af
    for (const pt of Object.values(this.p)) pt.prev.z -= 0.004;
  }

  // ---------- Simulatie ----------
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

  // Wat de klimmer "wil": ledematen verplaatsen en doelpositie voor de romp.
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
      l.pos.z += Math.sin(Math.PI * m.t) * 0.18;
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
    for (const n of LIMBS) if (this.limbs[n].move) planned.push({ name: n, pos: this.limbs[n].move.to });
    this.planned = this.plan(planned);
    const r = this.solve(planned, this.shift, this.planned);
    this.hipTarget.copy(r.p);
    this.shift.copy(r.p).sub(r.base);
    this.shift.z = 0;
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
    // 1. Verlet-integratie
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
    // Een bewegend ledemaat volgt het lichaam, maar draagt het niet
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

  // Spierkracht op de romp: een veer-demper naar de doelpositie, met een maximum.
  // Geeft een versnelling (m/s²) terug.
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
    // Zonder voeten kan je je lichaam niet zijwaarts "duwen": dan bepaalt de zwaartekracht
    // de positie (slinger onder je handen, barn door bij één hand).
    const side = feet === 0 ? 0 : 1;
    // Benen (en armen bij optrekken) dragen een deel van het gewicht: compenseer de zwaartekracht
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

  // Zachte "spierkrachten" voor houding (intern, geven het lichaam geen netto duw)
  muscles() {
    const p = this.p;
    const cx = (p.lH.pos.x + p.rH.pos.x) / 2, cz = (p.lH.pos.z + p.rH.pos.z) / 2;

    // Romp rechtop houden en met de borst naar de wand. Dat kan alleen als je je ergens
    // tegen af kan zetten: met voeten op de wand. Hang je enkel aan je handen, dan draait
    // het lichaam vrij (barn door).
    const feet = LIMBS.filter((n) => !isHand(n) && this.limbs[n].hold).length;
    const up = 0.0075 * feet;
    const sx = (p.lS.pos.x + p.rS.pos.x) / 2, sz = (p.lS.pos.z + p.rS.pos.z) / 2;
    const ux = (cx - sx) * up, uz = (cz + 0.02 - sz) * up;
    for (const name of ['lS', 'rS', 'chest', 'head']) {
      p[name].pos.x += ux;
      p[name].pos.z += uz;
    }
    const ratio = (31 / 18);  // massa bovenlijf / massa bekken
    for (const name of ['lH', 'rH']) {
      p[name].pos.x -= ux * ratio;
      p[name].pos.z -= uz * ratio;
    }
    const tw = 0.015 * feet;
    const twist = (p.rS.pos.z - p.lS.pos.z) * tw;
    p.lS.pos.z += twist; p.rS.pos.z -= twist;
    const twistH = (p.rH.pos.z - p.lH.pos.z) * tw;
    p.lH.pos.z += twistH; p.rH.pos.z -= twistH;

    // Ellebogen/knieën de goede kant op, vrije ledematen in rusthouding.
    // Elk duwtje krijgt een tegenduw op schouder/heup, zodat het een interne kracht blijft.
    const ideal = V();
    for (const n of LIMBS) {
      const { root, joint, end } = LIMB_P[n];
      const R = p[root], J = p[joint], E = p[end];
      idealJoint(R.pos, E.pos, SEG[n][0], SEG[n][1], POLE[n], ideal);
      const l = this.limbs[n];
      // Hang je zonder voeten aan een greep, dan mag de arm het lichaam niet "vasthouden"
      const free = !l.hold && !l.move;
      this.nudge(J, ideal, (l.hold || free) && feet === 0 ? 0.01 : 0.35, R);
      if (free) {
        const rest = isHand(n) ? V(SIDE[n] * 0.12, -0.5, 0.15) : V(SIDE[n] * 0.1, -0.8, 0.12);
        this.nudge(E, rest.add(R.pos), feet === 0 ? 0.002 : 0.03, R);
      }
    }
  }

  // Duw punt `pt` een fractie richting `target`, met een gelijke tegenduw op `counter`.
  nudge(pt, target, frac, counter) {
    if (pt.pin) return;
    const dx = (target.x - pt.pos.x) * frac, dy = (target.y - pt.pos.y) * frac, dz = (target.z - pt.pos.z) * frac;
    pt.pos.x += dx; pt.pos.y += dy; pt.pos.z += dz;
    if (counter.pin) return;
    const k = pt.m / counter.m;
    counter.pos.x -= dx * k; counter.pos.y -= dy * k; counter.pos.z -= dz * k;
  }

  // Tijdens een val: alleen voorkomen dat knieën/ellebogen verkeerd om knikken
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
      // wand (vlak z = 0)
      if (pt.pos.y < 13 && pt.pos.z < pt.r) pt.pos.z = pt.r;
      // grond / valmat
      const floor = Math.abs(pt.pos.x) < 1.5 && pt.pos.z < 1.35 ? 0.12 : 0;
      if (pt.pos.y < floor + pt.r) {
        pt.pos.y = floor + pt.r;
        // wrijving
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
    this.comVel.lerp(vel, 0.2); // afgevlakt
    for (const n of LIMBS) {
      const l = this.limbs[n];
      if (!l.hold && !l.move) l.pos.copy(p[LIMB_P[n].end].pos);
    }
  }

  // ---------- Kracht & balans ----------
  updateStamina(dt) {
    const cs = this.contacts();
    const hands = cs.filter((c) => isHand(c.name));
    if (!hands.length) return;
    const feet = cs.length - hands.length;
    const grip = hands.reduce((s, c) => s + this.limbs[c.name].hold.grip, 0) / hands.length;
    const footSupport = STAMINA.footSupport[Math.min(feet, 2)];
    // Steunvlak: x-bereik van de contacten; zwaartepunt buiten dat bereik = uit balans
    const xs = cs.map((c) => c.pos.x);
    const minX = Math.min(...xs) - 0.05, maxX = Math.max(...xs) + 0.05;
    const out = Math.max(0, minX - this.com.x, this.com.x - maxX);
    this.balance = out;
    // Gebogen armen kosten meer kracht dan gestrekte armen
    let bend = 0;
    for (const c of hands) bend += Math.max(0, 1 - this.ruleRoot(c.name).distanceTo(c.pos) / this.len(c.name));
    const swing = Math.min(this.comVel.length(), 2);
    const load = (1 - footSupport) * ((hands.length === 1 ? STAMINA.oneHand : 1) * grip + bend * STAMINA.bend) +
      out * STAMINA.out + swing * STAMINA.swing;
    this.load = load;
    this.stamina += staminaRate(load) * dt;
    this.stamina = THREE.MathUtils.clamp(this.stamina, 0, 100);
    if (this.stamina <= 0) this.startFall('Je armen zijn op!');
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
}
