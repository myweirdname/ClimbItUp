// Computerklimmer: zoekt een "beta" (de reeks zetten van start tot top) met dezelfde regels
// als het spel (Climber.check): reikwijdte vanuit schouder/heup, een haalbare houding voor alle
// ledematen samen (solve), geen te onnatuurlijke houding (plan), geen hand en voet op dezelfde greep.
// Omdat het echte personage nooit precies hangt waar de planner denkt (animatie, kanteling van het
// bovenlijf), is de computerklimmer een beetje strenger dan het spel (SAFETY).
//
// Zoeken = "best-first": altijd verder vanaf de toestand die het verst staat (progress) en het
// minste zetten kostte. Loopt hij vast, dan kan er een greep bijgezet worden (suggest + addHold)
// en zoekt hij verder zonder opnieuw te beginnen.
import * as THREE from 'three';
import { Climber, contactPoint, RULES, STAMINA, staminaRate } from './climber.js';
import { HOLD_TYPES, TOP_Y, X_LIMIT } from './holds.js';

export const LIMBS = ['lh', 'rh', 'lf', 'rf'];
export const SAFETY = { reach: 0.045, viol: 0.006, comfort: 0.1 };
// Met het anatomische lichaam (RULES.body = 'anat', stap 4) rekenen spel en computerklimmer met exact dezelfde
// planner (zelfde grepen → zelfde houding, ook in het spel): alleen een kleine marge op het reiken en het ongemak.
export const SAFETY_ANAT = { reach: 0.01, comfort: 0.1 };
const ZERO = new THREE.Vector3();
const _root = new THREE.Vector3();

// Eén rekenlichaam per set lichaamsmaten (plan/solve van Climber met die maten)
const solvers = new Map();
export function solverFor(body) {
  let c = solvers.get(body);
  if (!c) {
    c = new Climber(new THREE.Scene());
    if (body) c.setBody(body);
    solvers.set(body, c);
  }
  return c;
}

// Contactpunten van een greep voor een hand en een voet (zoals in het spel)
function holdPoints(h) {
  const pos = new THREE.Vector3(h.x, h.y, HOLD_TYPES[h.type].depth / 2);
  return { hand: contactPoint({ pos, type: h.type }, 'lh'), foot: contactPoint({ pos, type: h.type }, 'lf') };
}
// Waar de heup uitkomt als het lichaam rust (zoals hipTarget in het spel: plan + solve)
function settled(c, contacts, plan) {
  if (c.rb()) return plan; // anatomisch: de planner geeft de houding zelf (x, y, afstand tot de wand, draaien)
  const p = c.solve(contacts, ZERO, plan).p;
  p.cost = plan.cost;
  return p;
}
const keyOf = (s) => ((s[0] * 1024 + s[1]) * 1024 + s[2]) * 1024 + s[3];

// Kleine binaire heap (hoogste f eerst)
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(x) {
    const a = this.a;
    a.push(x);
    for (let i = a.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (a[p].f >= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].f > a[m].f) m = l;
        if (r < a.length && a[r].f > a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

// Toestand s = [lh, rh, lf, rf] (greepnummers).
// o.goal(s), o.progress(s): doel bereikt / hoe ver; o.usable(j, limb): mag dat ledemaat greep j gebruiken;
// o.handCost / o.footCost: kost per zet; o.patience: zoveel uitbreidingen zonder vooruitgang = vast.
// Elke toestand onthoudt ook de kracht (zoals updateStamina in het spel): de computerklimmer rust op
// goede grepen en kiest geen weg waarop hij uitgeput zou raken.
const REACT = 0.4;              // even hangen na elke zet (s)
const REST_WHEN = 75, REST_TO = 95, MIN_STAMINA = 15, LOAD_MARGIN = 0.03;
export class Climb {
  constructor(H, body, start, o) {
    this.H = H;
    this.c = solverFor(body);
    this.o = { handCost: 0.2, footCost: 0.1, poseWeight: 0, patience: 500, usable: () => true, ...o };
    this.pts = H.map(holdPoints);
    this.open = new Heap();
    this.seen = new Map();   // toestand → hoogste kracht waarmee we er al kwamen
    this.states = new Map(); // toestand → { ok, hip, load } (hangt alleen van de grepen af)
    this.closed = [];
    this.expanded = 0;
    this.sinceBest = 0;
    const s = [start.lh, start.rh, start.lf, start.rf];
    const st = this.state(s, keyOf(s), true);
    this.startOk = st.ok;
    const hip = st.hip || this.c.plan(this.contacts(s));
    const root = this.node(s, hip, null, null, 100, 0);
    this.seen.set(keyOf(s), 100);
    this.open.push(root);
    this.best = root;
    this.done = this.o.goal(s) ? root : null;
  }

  node(s, hip, parent, move, st, wait) {
    const k = move ? LIMBS.indexOf(move[0]) : -1;
    const nh = (parent ? parent.nh : 0) + (k === 0 || k === 1 ? 1 : 0);
    const nf = (parent ? parent.nf : 0) + (k >= 2 ? 1 : 0);
    const prog = this.o.progress(s);
    // vooruitgang − zetten + kracht over − ongemak van de houding (liever natuurlijk dan opgevouwen)
    const f = prog - this.o.handCost * nh - this.o.footCost * nf + 0.3 * (st / 100) - this.o.poseWeight * (hip.cost || 0);
    return { s, hip, parent, move, nh, nf, prog, st, wait, f };
  }

  contacts(s) {
    return LIMBS.map((n, k) => ({ name: n, pos: k < 2 ? this.pts[s[k]].hand : this.pts[s[k]].foot, hold: this.H[s[k]] }));
  }

  // Kan het lichaam zo hangen (solve + plan), en waar komt de heup? Eén keer per toestand berekend.
  state(s, key, cache) {
    let st = cache ? this.states.get(key) : null;
    if (st) return st;
    const c = this.c, after = this.contacts(s);
    st = { ok: false };
    if (c.rb()) {
      const plan = c.plan(after);
      if (plan.viol <= 0 && plan.cost <= RULES.comfortAnat - SAFETY_ANAT.comfort) st = { ok: true, hip: plan, load: this.load(s, -1, plan) };
    } else if (c.solve(after, ZERO).viol <= RULES.viol - SAFETY.viol) {
      const plan = c.plan(after);
      if (plan.cost <= RULES.comfort - SAFETY.comfort) {
        const hip = settled(c, after, plan);
        st = { ok: true, hip, load: this.load(s, -1, hip) };
      }
    }
    if (cache) this.states.set(key, st);
    return st;
  }

  // Belasting van de armen zoals Climber.updateStamina (skip = ledemaat dat in de lucht is)
  load(s, skip, hip) {
    const c = this.c;
    let grip = 0, nh = 0, nf = 0, bend = 0, minX = Infinity, maxX = -Infinity;
    for (let k = 0; k < 4; k++) {
      if (k === skip) continue;
      const p = k < 2 ? this.pts[s[k]].hand : this.pts[s[k]].foot;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (k >= 2) { nf++; continue; }
      nh++;
      grip += HOLD_TYPES[this.H[s[k]].type].grip;
      const d = c.rootAt(LIMBS[k], hip, hip.yaw, _root).distanceTo(p); // schouder zoals in Climber.ruleRoot
      bend += Math.max(0, 1 - d / c.len(LIMBS[k]));
    }
    const out = Math.max(0, minX - 0.05 - hip.x, hip.x - maxX - 0.05);
    return (1 - STAMINA.footSupport[nf]) * ((nh === 1 ? STAMINA.oneHand : 1) * (grip / nh) + STAMINA.bend * bend) +
      STAMINA.out * out;
  }

  // Mag ledemaat k vanuit toestand `node` naar greep j? Geeft { ns, key, hip, load } of null.
  // temp = proefgreep (suggest): niets onthouden.
  legal(node, k, j, temp = false) {
    const s = node.s, n = LIMBS[k], c = this.c;
    if (s[k] === j) return null;
    const hand = k < 2;
    if (hand ? s[2] === j || s[3] === j : s[0] === j || s[1] === j) return null; // hand + voet op één greep
    const t = hand ? this.pts[j].hand : this.pts[j].foot;
    if (c.rb()) {
      // reikt het ledemaat tot de greep terwijl het lichaam nog staat zoals in deze toestand? (zoals check() in het spel)
      if (!c.reachFrom(n, node.hip, node.hip.yaw, t, SAFETY_ANAT.reach)) return null;
    } else {
      const off = c.off(n);
      const d = Math.hypot(node.hip.x + off.x - t.x, node.hip.y + off.y - t.y, RULES.hipZ + off.z - t.z);
      if (d > c.len(n) * RULES.reach + RULES.slack - SAFETY.reach) return null;
    }
    const ns = s.slice();
    ns[k] = j;
    const key = keyOf(ns);
    if (!temp && this.seen.get(key) >= Math.min(node.st, REST_TO)) return null; // niets te winnen
    const st = this.state(ns, key, !temp);
    return st.ok ? { ns, key, hip: st.hip, load: st.load } : null;
  }

  // Kracht na zet k → j: de zet zelf, de beweging met één ledemaat los, dan even hangen;
  // op een echt rustpunt (je herstelt minstens 1%/s) rust de klimmer als hij moe is.
  // LOAD_MARGIN: het echte lichaam zwaait en hangt nooit exact zoals het model, dus iets zwaarder rekenen.
  stamina(node, k, j, r) {
    const hand = k < 2;
    let st = node.st - (hand ? STAMINA.move.hand : STAMINA.move.foot);
    const from = hand ? this.pts[node.s[k]].hand : this.pts[node.s[k]].foot;
    const to = hand ? this.pts[j].hand : this.pts[j].foot;
    st += staminaRate(this.load(node.s, k, r.hip) + 0.05 + LOAD_MARGIN) * (0.5 + from.distanceTo(to) * 0.7);
    const rate = staminaRate(r.load + LOAD_MARGIN);
    let wait = REACT;
    st = Math.min(100, st + rate * wait);
    if (rate >= 1 && st < REST_WHEN) { wait += (REST_TO - st) / rate; st = REST_TO; }
    return { st, wait };
  }

  expand(node) {
    for (let k = 0; k < 4; k++) {
      const n = LIMBS[k];
      for (let j = 0; j < this.H.length; j++) {
        if (!this.o.usable(j, n)) continue;
        if (this.push(node, k, j)) return true;
      }
    }
    return false;
  }

  // Probeer zet (k → j); true als daarmee het doel bereikt is
  push(node, k, j) {
    const r = this.legal(node, k, j);
    if (!r) return false;
    const { st, wait } = this.stamina(node, k, j, r);
    if (st < MIN_STAMINA || this.seen.get(r.key) >= st - 3) return false;
    this.seen.set(r.key, st);
    const child = this.node(r.ns, r.hip, node, [LIMBS[k], j], st, wait);
    if (this.o.goal(r.ns)) { this.done = child; return true; }
    this.open.push(child);
    return false;
  }

  // Zoek tot het doel ('goal'), tot er lang geen vooruitgang meer is ('stuck') of tot het budget op is
  run(budget = 20000) {
    if (this.done) return 'goal';
    const stop = this.expanded + budget;
    while (this.open.size && this.expanded < stop) {
      const node = this.open.pop();
      this.expanded++;
      this.closed.push(node);
      if (node.prog > this.best.prog + 0.03) { this.best = node; this.sinceBest = 0; }
      else if (++this.sinceBest > this.o.patience) return 'stuck';
      if (this.expand(node)) return 'goal';
    }
    return this.open.size ? 'budget' : 'stuck';
  }

  // Een greep werd bijgezet: alle al bezochte toestanden mogen hem nu ook gebruiken
  addHold(j) {
    this.pts[j] = holdPoints(this.H[j]);
    this.sinceBest = 0;
    for (const node of this.closed) {
      for (let k = 0; k < 4; k++) {
        if (this.o.usable(j, LIMBS[k]) && this.push(node, k, j)) return true;
      }
    }
    return false;
  }

  // Waar zou een routebouwer een greep bijzetten? Rond de verst gekomen toestanden, binnen bereik,
  // niet te dicht bij andere grepen, met de grootste vooruitgang. Geeft {x, y, limb, tired} of null.
  suggest(rand, { gap = 0.3, tries = 6, accept = () => true, radii = [0.55, 0.7, 0.82], angles = 16 } = {}) {
    const c = this.c;
    const nodes = this.closed.slice().sort((a, b) => b.prog - a.prog).slice(0, tries);
    const temp = this.H.length;
    let best = null;
    for (const node of nodes) {
      for (let k = 0; k < 4; k++) {
        const n = LIMBS[k], root = c.rootAt(n, node.hip, node.hip.yaw, _root), L = c.len(n) * RULES.reach;
        const rx = root.x, ry = root.y;
        for (const f of radii) {
          for (let a = 0; a < angles; a++) {
            const ang = (a / angles) * Math.PI * 2 + rand() * 0.2;
            const x = rx + Math.cos(ang) * L * f, y = ry + Math.sin(ang) * L * f - (k < 2 ? 0.03 : 0.05);
            if (Math.abs(x) > X_LIMIT || y < 0.3 || y > TOP_Y - 0.3) continue;
            if (this.H.some((h) => Math.hypot(h.x - x, h.y - y) < gap)) continue;
            const h = { x, y, type: 'jug' };
            if (!accept(h, n)) continue;
            this.H.push(h);
            this.pts[temp] = holdPoints(h);
            const r = this.legal(node, k, temp, true);
            const score = r ? this.o.progress(r.ns) + 0.3 * (node.st / 100) + rand() * 0.05 : -Infinity;
            this.H.pop();
            this.pts.length = temp;
            if (r && (!best || score > best.score)) best = { x, y, limb: n, score, tired: node.st < 50 };
          }
        }
      }
    }
    return best;
  }

  // De gevonden zetten: [ledemaat, greep, rusttijd erna (s), verwachte kracht erna]
  path(node = this.done) {
    const out = [];
    for (let p = node; p && p.move; p = p.parent) out.push([...p.move, +p.wait.toFixed(2), Math.round(p.st)]);
    return out.reverse();
  }
}

// Kan dit lichaam in houding s = [lh, rh, lf, rf] hangen? (zoals reset() in het spel)
export function stance(H, body, s) {
  const c = solverFor(body);
  const contacts = LIMBS.map((n, k) => ({ name: n, pos: holdPoints(H[s[k]])[k < 2 ? 'hand' : 'foot'], hold: H[s[k]] }));
  if (c.rb()) {
    const hip = c.plan(contacts);
    return { ok: hip.viol <= 0 && hip.cost <= RULES.comfortAnat - SAFETY_ANAT.comfort, cost: hip.cost, hip };
  }
  const viol = c.solve(contacts, ZERO).viol;
  const hip = c.plan(contacts);
  return { ok: viol <= RULES.viol - SAFETY.viol && hip.cost <= RULES.comfort - SAFETY.comfort, cost: hip.cost, hip };
}

// Startpositie voor een lichaam: de gewone startgrepen als dat lukt; anders (bv. een klein personage)
// de lage grepen die er het dichtst bij liggen en een comfortabele houding geven.
export function pickStart(H, body, official) {
  const o = [official.lh, official.rh, official.lf, official.rf];
  if (stance(H, body, o).ok) return { ...official };
  const hands = [], feet = [];
  H.forEach((h, i) => {
    if (h.type === 'top') return;
    if (h.y > 0.7 && h.y < 2.3) hands.push(i);
    if (h.y > 0.15 && h.y < 1.1) feet.push(i);
  });
  const d = (i, j) => Math.hypot(H[i].x - H[j].x, H[i].y - H[j].y);
  let best = null;
  for (const a of hands) for (const b of hands) {
    if (H[a].x > H[b].x) continue;
    for (const p of feet) for (const q of feet) {
      if (H[p].x > H[q].x || p === a || p === b || q === a || q === b) continue;
      const s = [a, b, p, q];
      const near = d(a, o[0]) + d(b, o[1]) + 0.5 * (d(p, o[2]) + d(q, o[3]));
      if (best && near > best.score) continue; // kan niet beter worden
      const st = stance(H, body, s);
      if (st.ok && (!best || near + st.cost < best.score)) best = { s, score: near + st.cost };
    }
  }
  return best && { lh: best.s[0], rh: best.s[1], lf: best.s[2], rf: best.s[3] };
}
