import * as THREE from 'three';
import { gripPoint, shareOffset } from './holds.js';
import { REACH as REACH_MAPS, Q as RQ } from './reach.js';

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
const FOOT_ABOVE_HIP = 0.17;  // hoogste "high step": voet tot net boven heuphoogte (gemeten aan de enkel, ±8 cm boven de greep)
const MAX_DISCOMFORT = 0.8;   // houdingen die "duurder" zijn mag je niet aannemen
// De spelregels van check() op één plek, zodat de computerklimmer (beta.js) exact dezelfde gebruikt
// slack: kleine marge bovenop 97% van de arm/het been (het contactpunt is nu de echte pols/enkel, geen vingertop meer)
// body: 'anat' = de regels rekenen met het anatomische lichaam van het personage (bereikbaarheidskaart, reach.js;
//       stap 4 van de analyse), 'oud' = het vroegere puntlichaam (heup op GOAL_Z, bollen van 0,97 × de lengte,
//       FOOT_ABOVE_HIP, spagaat-kost). Alleen om voor/na te meten; zonder kaart (niet geladen) altijd 'oud'.
// comfortAnat: grootste anatomische ongemak van een stand (planAnat, zelfde schaal als p.cost) – zie ANAT.
export const RULES = { reach: REACH, slack: 0.015, viol: 0.03, comfort: MAX_DISCOMFORT, hipZ: GOAL_Z, body: 'anat', comfortAnat: 2.5 };
// ---------- Regels met het anatomische lichaam (stap 4) ----------
// Het bekken (heupbot) heeft 4 vrijheden: x, y, afstand tot de wand z en draaien (yaw: + = rechterheup naar de wand,
// zoals stance.js); de rug staat recht (de houdingsoplosser per stand mag daarna verfijnen: hij kan alles wat de regels
// kunnen, dus wat de regels toelaten kan het lichaam ook). Kost = anatomisch ongemak van de 4 ledematen (kaart) +
// balans (zwaartepunt boven de voeten) + romp/hoofd niet in de wand + inspanning (zwaartepunt ver van de wand, zoals
// stance.js) + lichte voorkeur recht naar de wand. Een ledemaat dat niet kan (te ver, buiten het gewrichtsbereik van
// de regels, knie/elleboog in de wand) maakt de stand onhaalbaar (viol > 0).
export const ANAT = {
  bal: 60,          // per m² zwaartepunt (bekken) naast het balanspunt (10 cm = 0,6)
  yaw: 0.3,         // per (30°)² gedraaid (stance.js W.yaw)
  hit: 8,           // per cm romp/hoofd te dicht bij de wand (stance.js W.hit, MIN_Z)
  effort: 1,        // per (10 cm)² zwaartepunt verder dan 25 cm van de wand, met een voet op de wand (stance.js)
  pen: 20,          // ledemaat kan niet (bovenop de kost van de kaart): de zoektocht gaat er weg van
  scale: 0.05,      // p.cost = anatomische kost × scale (zelfde grootteorde als vroeger, voor poseWeight in beta.js)
  zMin: 0.15, zMax: 0.6, yawMax: 60 * Math.PI / 180,
  gridY: 5, gridZ: [0.24, 0.34, 0.46], // grof raster van de planner (hoogte tussen hangend en staand, afstand tot de wand)
  tryTurn: 12,      // recht naar de wand kost meer dan dit (of kan niet): ook ingedraaid proberen
  turnSeed: 0.55,   // rad (~31°): beginpunt van het ingedraaide raster
  minStep: 0.004,   // m: fijnste stap van de lokale zoektocht (geprobeerd 8 mm: 15% sneller, maar op seed 9 liepen
                    // Sophie en Ninja vast – de wand is gevoelig voor kleine verschillen in de gekozen houding)
  violJoint: 0.05,  // viol (m) als een ledemaat buiten zijn gewrichtsbereik moet of in de wand botst
};
const APLAN = Object.fromEntries(['tx', 'ty', 'tz', 'L', 'U', 'F', 's'].map((k) => [k, new Float64Array(8)]));
const AMAP = new Array(8);
const _rf = new THREE.Vector3();
const DEG30 = Math.PI / 6;
const ASTEP = [0.08, 0.08, 0.06, 0.26];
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

// Waar pols/enkel komt op deze greep (zie gripPoint in holds.js: zelfde punt als het zichtbare personage)
export function contactPoint(hold, name) {
  if (!hold.type) return hold.pos.clone().add(isHand(name) ? V(0, 0.03, 0.05) : V(0, 0.05, 0.07)); // oude routecode
  const p = gripPoint(hold.pos.x, hold.pos.y, hold.type, isHand(name));
  return V(p.x, p.y, p.z);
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
    this.hipTarget = this.hip.clone(); // doel voor de "spieren" (met de anatomische regels ook de afstand tot de wand)
    this.hipYaw = 0;                   // draaiing van het bekken volgens de regels (alleen RULES.body = 'anat')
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
    this.hipYaw = r.p.yaw || 0;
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
    return LIMBS.filter((n) => this.limbs[n].hold).map((n) => ({ name: n, pos: this.limbs[n].pos, hold: this.limbs[n].hold }));
  }

  // Houdingsplanner: welke bekkenpositie zou een klimmer kiezen?
  // Klimregels als "kosten": armen zo gestrekt mogelijk, benen niet diep gehurkt,
  // voet niet boven de heup, zwaartepunt boven de voeten. We zoeken het minimum.
  // De kosten hebben soms twee dalen (laag hangen met gebogen benen, of hoog staan met gebogen armen).
  // Daarom zoeken we vanuit twee vaste beginpunten (hangend en staand) en nemen we het beste dal:
  // dezelfde grepen geven zo altijd dezelfde houding, in het spel én in de wandcontrole (beta.js).
  plan(contacts) {
    if (this.rb()) return this.planAnat(contacts);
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
    if (this.rb()) return this.solveAnat(contacts, shift, givenBase);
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

  // ---------- Regels met het anatomische lichaam (stap 4, zie ANAT en reach.js) ----------
  // Kaarten van dit lichaam (null = oude regels: schakelaar uit of kaarten niet geladen)
  rb() {
    if (RULES.body !== 'anat') return null;
    return REACH_MAPS[(this.body && this.body.key) || 'stick'] || null;
  }
  // Schouder-/heupgewricht van ledemaat `name` als het bekken (heupbot) in p staat, gedraaid over yaw
  rootAt(name, p, yaw = 0, out = V()) {
    const R = this.rb();
    if (!R) { const o = this.off(name); return out.set(p.x + o.x, p.y + o.y, GOAL_Z); }
    const t = isHand(name) ? R.torso.sh : R.torso.hip, L = SIDE[name] * t[0], c = Math.cos(yaw), s = Math.sin(yaw);
    return out.set(p.x + L * c - t[2] * s, p.y + t[1], p.z - L * s - t[2] * c);
  }
  // Kan ledemaat `name` vanuit gewricht `root` (bekken gedraaid over yaw) doel t pakken? Kost (≥ 0) of −1 (RQ.why)
  limbQuery(name, root, t, yaw = 0, margin = 0) {
    const R = this.rb(), map = isHand(name) ? R.arm : R.leg, s = SIDE[name], c = Math.cos(yaw), sn = Math.sin(yaw);
    const dx = t.x - root.x, dy = t.y - root.y, dz = t.z - root.z;
    return map.query(s * (dx * c - dz * sn), dy, -dx * sn - dz * c, s, c, sn, root.z, map.reach - margin);
  }
  // Reikt ledemaat `name` tot t vanuit het gewricht zoals het lichaam nu staat (pose p, yaw)? = "te ver?" in check().
  // Alleen de afstand (volle lengte van arm/been): de gewrichtshoeken worden gecontroleerd in de NIEUWE stand (planAnat
  // met de 4 grepen) – een klimmer verplaatst eerst zijn heup en reikt dan; die nieuwe stand is daarvoor zelf een
  // geldige tussenstand (3 grepen vast, het vrije ledemaat reikt). Geprobeerd: ook de gewrichtshoeken vanuit de huidige
  // stand eisen → vanaf de startgrepen kon geen enkele greep meer (heup mag niet bijschuiven).
  reachFrom(name, p, yaw, t, margin = 0) {
    const R = this.rb(), map = isHand(name) ? R.arm : R.leg;
    return this.rootAt(name, p, yaw, _rf).distanceTo(t) <= map.reach - margin;
  }

  // Matchen: delen twee handen (of voeten) een greep, dan pakt elk zijn helft (zoals het zichtbare personage, rig.js)
  shareX(contacts, i) {
    const c = contacts[i];
    if (!c.hold) return 0;
    for (const o of contacts) {
      if (o !== c && o.hold === c.hold && isHand(o.name) === isHand(c.name)) {
        return SIDE[c.name] * shareOffset(c.hold.type, c.hold.rot ?? c.hold.mesh?.rotation.z ?? 0);
      }
    }
    return 0;
  }

  planAnat(contacts) {
    const R = this.rb(), T = R.torso, n = contacts.length, P = APLAN;
    let bx = 0, bw = 0, hx = 0, nh = 0, nf = 0, seedH = 0, seedF = 0;
    for (let i = 0; i < n; i++) {
      const c = contacts[i], h = isHand(c.name), t = h ? T.sh : T.hip, s = SIDE[c.name];
      P.tx[i] = c.pos.x + this.shareX(contacts, i); P.ty[i] = c.pos.y; P.tz[i] = c.pos.z;
      P.L[i] = s * t[0]; P.U[i] = t[1]; P.F[i] = t[2]; P.s[i] = s;
      const map = h ? R.arm : R.leg;
      AMAP[i] = map;
      if (h) { nh++; hx += c.pos.x; seedH += c.pos.y - t[1] - 0.84 * map.reach; } else { nf++; bx += c.pos.x; bw++; seedF += c.pos.y - t[1] + 0.81 * map.reach; }
    }
    // balanspunt: boven de voeten; zonder voeten recht onder de handen
    bx = nf ? bx / bw : nh ? hx / nh : 0;
    // Snelle, exacte voorcontrole: schouders en heupen staan op een vaste hoogte boven/onder het bekken (draaien verandert
    // dat niet), dus het bekken moet op een hoogte staan waar elke greep binnen arm-/beenlengte ligt; ook opzij moeten
    // twee grepen samen binnen bereik liggen. Kan dat niet, dan kan geen enkele houding het (de zoektocht vindt dan
    // zeker niets) – meer dan de helft van de standen die de computerklimmer probeert, valt hier al af.
    let yLo = -Infinity, yHi = Infinity;
    for (let i = 0; i < n; i++) {
      const r = AMAP[i].reach;
      yLo = Math.max(yLo, P.ty[i] - P.U[i] - r);
      yHi = Math.min(yHi, P.ty[i] - P.U[i] + r);
    }
    let gapY = yLo - Math.max(yHi, 0.6);
    if (gapY <= 0) {
      for (let i = 0; i < n && gapY <= 0; i++) {
        // grootste horizontale reikwijdte van ledemaat i binnen de toegelaten hoogtes van het bekken
        const ri = AMAP[i].reach, ci = P.ty[i] - P.U[i];
        const hi_ = Math.sqrt(Math.max(0, ri * ri - Math.max(0, Math.max(yLo, 0.6) - ci, ci - yHi) ** 2));
        for (let j = i + 1; j < n; j++) {
          const rj = AMAP[j].reach, cj = P.ty[j] - P.U[j];
          const hj = Math.sqrt(Math.max(0, rj * rj - Math.max(0, Math.max(yLo, 0.6) - cj, cj - yHi) ** 2));
          const span = Math.hypot(P.L[i] - P.L[j], P.F[i] - P.F[j]); // afstand tussen de twee gewrichten (draaien verandert die niet)
          const d = Math.hypot(P.tx[i] - P.tx[j], P.tz[i] - P.tz[j]) - (hi_ + hj + span);
          if (d > gapY) gapY = d;
        }
      }
    }
    if (gapY > 0) {
      const p = V(bx, Math.max(0.6, (yLo + yHi) / 2), 0.32);
      p.yaw = 0; p.viol = gapY; p.anat = 100; p.cost = 100 * ANAT.scale;
      return p;
    }
    const feet = nf > 0, ch = T.chest, hd = T.head, W = ANAT;
    let viol = 0, far = 0;
    // bound: de zoektocht neemt dit punt toch niet als de kost al hoger is (stopt na het ledemaat dat erover gaat;
    // viol/far zijn dan niet volledig – het eindpunt wordt altijd volledig herrekend)
    const cost = (x, y, z, yaw, bound = Infinity) => {
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      let tot = W.bal * (x - bx) * (x - bx) + W.yaw * (yaw / DEG30) * (yaw / DEG30), v = 0, f = 0;
      const cz = z - ch[2] * c, hz = z - hd[2] * c;
      tot += W.hit * (Math.max(0, 0.2 - z) + Math.max(0, 0.2 - cz) + Math.max(0, 0.16 - hz)) / 0.01;
      if (feet) { const com = 0.5 * z + 0.35 * cz + 0.15 * hz - 0.25; if (com > 0) tot += W.effort * (com / 0.1) * (com / 0.1); }
      for (let i = 0; i < n && tot < bound; i++) {
        const rx = x + P.L[i] * c - P.F[i] * sn, ry = y + P.U[i], rz = z - P.L[i] * sn - P.F[i] * c;
        const dx = P.tx[i] - rx, dy = P.ty[i] - ry, dz = P.tz[i] - rz, s = P.s[i];
        const q = AMAP[i].query(s * (dx * c - dz * sn), dy, -dx * sn - dz * c, s, c, sn, rz);
        if (q >= 0) tot += q;
        else if (RQ.why === 1) { tot += 32 + W.pen + 2000 * RQ.excess * RQ.excess; if (RQ.excess > v) v = RQ.excess; if (RQ.excess > f) f = RQ.excess; }
        else { tot += RQ.cost + W.pen + (RQ.why === 3 ? 5000 * RQ.excess * RQ.excess : 0); if (v < W.violJoint) v = W.violJoint; }
      }
      viol = v; far = f;
      return tot;
    };
    // Zoeken in twee stappen (de kost heeft plateaus en meerdere dalen: hangend/staand, dicht/ver van de wand, links/
    // rechts ingedraaid). 1: recht naar de wand – grof raster over hoogte en afstand tot de wand, dan verfijnen.
    // 2: alleen als dat niet kan of duur is – ingedraaid naar rechts en naar links (raster + verfijnen, ook het draaien).
    const ys = [];
    if (nh) ys.push(seedH / nh);
    if (nf) ys.push(seedF / nf);
    if (!ys.length) ys.push(1);
    const y0 = Math.min(...ys) - 0.1, y1 = Math.max(...ys) + 0.1;
    let best = this.stageAnat(cost, bx, y0, y1, 0, false);
    // (geprobeerd: niet ingedraaid zoeken als een ledemaat recht naar de wand > 12 cm tekortschiet – 12% sneller per
    // stand, maar op seed 9 liepen Ninja en Erika vast: draaien + andere afstand tot de wand haalt soms toch meer)
    if (viol > 0 || best[4] > ANAT.tryTurn) {
      for (const yw of [ANAT.turnSeed, -ANAT.turnSeed]) {
        const b = this.stageAnat(cost, bx, y0, y1, yw, true);
        if (b[4] < best[4]) best = b;
      }
    }
    const p = V(best[0], best[1], best[2]);
    const raw = cost(best[0], best[1], best[2], best[3]);
    p.yaw = best[3];
    p.viol = viol;
    p.anat = raw;               // anatomische kost (zelfde schaal als stance.js)
    p.cost = raw * ANAT.scale;  // zoals vroeger: hoe "ongemakkelijk" de beste houding is
    return p;
  }
  // Eén stap van planAnat: raster over hoogte (y0..y1) × afstand tot de wand bij draaiing yaw, dan patroonzoektocht
  // vanuit het beste rasterpunt (turn: ook het draaien, binnen dezelfde kant). Geeft [x, y, z, yaw, kost].
  stageAnat(cost, bx, y0, y1, yaw, turn) {
    const W = ANAT;
    let bp = null, bc = Infinity;
    for (let i = 0; i < W.gridY; i++) {
      const y = Math.max(0.6, y0 + ((y1 - y0) * i) / (W.gridY - 1));
      for (const z of W.gridZ) { const c = cost(bx, y, z, yaw, bc); if (c < bc) { bc = c; bp = [bx, y, z, yaw]; } }
    }
    const lo = [-Infinity, 0.6, W.zMin, turn ? (yaw > 0 ? 0.05 : -W.yawMax) : 0];
    const hi = [Infinity, Infinity, W.zMax, turn ? (yaw > 0 ? W.yawMax : -0.05) : 0];
    const st = [0.05, 0.05, 0.05, turn ? 0.2 : 0], q = [0, 0, 0, 0], K = turn ? 4 : 3;
    for (let it = 0; it < 300 && st[0] > W.minStep; it++) {
      let moved = false;
      for (let k = 0; k < K && !moved; k++) {
        for (let sg = -1; sg <= 1; sg += 2) {
          q[0] = bp[0]; q[1] = bp[1]; q[2] = bp[2]; q[3] = bp[3];
          q[k] = Math.min(hi[k], Math.max(lo[k], q[k] + sg * st[k]));
          if (q[k] === bp[k]) continue;
          const c = cost(q[0], q[1], q[2], q[3], bc - 1e-9);
          if (c < bc - 1e-9) { bc = c; bp[k] = q[k]; moved = true; break; }
        }
      }
      if (!moved) for (let k = 0; k < 4; k++) st[k] *= 0.5;
    }
    cost(bp[0], bp[1], bp[2], bp[3]); // (zet viol voor dit punt)
    return [...bp, bc];
  }
  // Patroonzoektocht over (x, y, z, yaw) vanuit elk beginpunt (gebruikt door solveAnat: pijltjes van de speler)
  searchAnat(cost, seeds, pull = null) {
    const W = ANAT, lo = [-Infinity, 0.6, W.zMin, -W.yawMax], hi = [Infinity, Infinity, W.zMax, W.yawMax];
    let bestP = null, bestC = Infinity;
    const p = [0, 0, 0, 0], q = [0, 0, 0, 0], st = [0, 0, 0, 0];
    for (const sd of seeds) {
      if (!sd) continue;
      p[0] = sd[0]; p[1] = Math.max(sd[1], 0.6); p[2] = sd[2] ?? 0.32; p[3] = sd[3] ?? 0;
      let cur = cost(p[0], p[1], p[2], p[3]);
      for (let k = 0; k < 4; k++) st[k] = ASTEP[k] * (pull ? 0.5 : 1);
      for (let it = 0; it < 400 && st[0] > 0.003; it++) {
        let moved = false;
        for (let k = 0; k < 4 && !moved; k++) {
          for (let sg = -1; sg <= 1; sg += 2) {
            q[0] = p[0]; q[1] = p[1]; q[2] = p[2]; q[3] = p[3];
            q[k] = Math.min(hi[k], Math.max(lo[k], q[k] + sg * st[k]));
            if (q[k] === p[k]) continue;
            const cq = cost(q[0], q[1], q[2], q[3]);
            if (cq < cur - 1e-9) { cur = cq; p[k] = q[k]; moved = true; break; }
          }
        }
        if (!moved) for (let k = 0; k < 4; k++) st[k] *= 0.5;
      }
      if (cur < bestC - 1e-9) { bestC = cur; bestP = p.slice(); }
    }
    return bestP;
  }
  // Bekken zo dicht mogelijk bij base + shift (pijltjes van de speler), maar zo dat alle ledematen hun greep houden
  solveAnat(contacts, shift, givenBase) {
    const base = givenBase || this.planAnat(contacts);
    const keep = (p) => { const o = V(p.x, p.y, p.z); o.yaw = p.yaw; o.viol = p.viol; o.cost = p.cost; o.anat = p.anat; return o; };
    if (!shift || (Math.abs(shift.x) < 1e-6 && Math.abs(shift.y) < 1e-6)) return { p: keep(base), viol: base.viol, base };
    // zelfde kost als planAnat + een trekkracht naar de gewenste plek
    const wx = base.x + shift.x, wy = base.y + shift.y;
    const R = this.rb(), T = R.torso, n = contacts.length;
    const ev = (x, y, z, yaw) => {
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      let v = 0, tot = 0;
      for (let i = 0; i < n; i++) {
        const name = contacts[i].name, t = isHand(name) ? T.sh : T.hip, L = SIDE[name] * t[0];
        const tg = { x: contacts[i].pos.x + this.shareX(contacts, i), y: contacts[i].pos.y, z: contacts[i].pos.z };
        const rx = x + L * c - t[2] * sn, ry = y + t[1], rz = z - L * sn - t[2] * c;
        const q = this.limbQuery(name, { x: rx, y: ry, z: rz }, tg, yaw);
        if (q >= 0) tot += 0.1 * q;
        else if (RQ.why === 1) { tot += 50 + 2000 * RQ.excess * RQ.excess; v = Math.max(v, RQ.excess); }
        else { tot += 50 + RQ.cost; v = Math.max(v, ANAT.violJoint); }
      }
      ev.viol = v;
      return tot + 400 * ((x - wx) * (x - wx) + (y - wy) * (y - wy)) + 0.5 * ((z - base.z) / 0.1) ** 2 + 0.5 * ((yaw - base.yaw) / DEG30) ** 2;
    };
    const b = this.searchAnat(ev, [[wx, wy, base.z, base.yaw]], true);
    ev(b[0], b[1], b[2], b[3]);
    const p = V(b[0], b[1], b[2]);
    p.yaw = b[3]; p.viol = ev.viol; p.cost = base.cost; p.anat = base.anat;
    return { p, viol: ev.viol, base };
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
    if (this.rb()) return this.rootAt(name, this.hipTarget, this.hipYaw);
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
    const after = [...others, { name, pos: target, hold }];
    if (this.rb()) {
      // Anatomisch (stap 4): kan het ledemaat de greep pakken terwijl het lichaam nog staat zoals nu (gewrichten binnen
      // hun bereik, knie/elleboog niet in de wand), en kan het lichaam daarna zo staan?
      if (!this.reachFrom(name, this.hipTarget, this.hipYaw, target)) return { ok: false, reason: 'Te ver – verschuif je lichaam (pijltjes)' };
      const p = this.plan(after);
      if (p.viol > 0) {
        // welk ledemaat kan in de beste houding niet, en waarom?
        let why = 'Die houding gaat niet met je andere ledematen';
        for (const c of after) {
          if (this.limbQuery(c.name, this.rootAt(c.name, p, p.yaw), c.pos, p.yaw) >= 0) continue;
          const own = c.name === name, hand = isHand(c.name);
          why = RQ.why === 3 ? (hand ? 'Elleboog zou in de wand gaan' : 'Knie zou in de wand gaan')
            : !hand && own && c.pos.y > p.y ? 'Voet te hoog – duw je lichaam eerst omhoog'
              : own ? (hand ? 'Zo kan je arm niet' : 'Zo kan je been niet (te ver opzij of te hoog)') : why;
          break;
        }
        return { ok: false, reason: why };
      }
      if (p.cost > RULES.comfortAnat) return { ok: false, reason: 'Te onnatuurlijke houding' };
      return { ok: true };
    }
    // Bereikbaar vanuit de houding waar het lichaam naartoe gaat? (het model, niet het animatiebot:
    // anders hangt "te ver" af van het moment in de animatie en kan de wandcontrole niets garanderen)
    const reach = this.ruleRoot(name).distanceTo(target);
    if (reach > this.len(name) * RULES.reach + RULES.slack) return { ok: false, reason: 'Te ver – verschuif je lichaam (pijltjes)' };
    // En is de nieuwe houding haalbaar voor alle ledematen samen?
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
    for (const n of LIMBS) if (this.limbs[n].move) planned.push({ name: n, pos: this.limbs[n].move.to, hold: this.limbs[n].move.hold });
    this.planned = this.plan(planned);
    const r = this.solve(planned, this.shift, this.planned);
    this.hipTarget.copy(r.p);
    this.hipYaw = r.p.yaw || 0;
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
