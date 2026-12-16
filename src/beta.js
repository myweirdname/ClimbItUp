// Computer climber: searches for a "beta" (the sequence of moves from start to top) with the same rules
// as the game (Rules.check in rules.js): reach from shoulder/hip, a feasible pose for all
// limbs together (plan: viol = 0), no overly unnatural pose (plan: cost), no hand and foot on the same hold.
// Game and computer climber use exactly the same planner (same holds → same pose, also in the game); the
// computer climber only keeps a small margin on reach and discomfort (SAFETY).
//
// Search = "best-first": always continue from the state that is furthest along (progress) and took the
// fewest moves. If it gets stuck, a hold can be added (suggest + addHold)
// and it continues searching without starting over.
import * as THREE from 'three';
import { Rules, contactPoint, RULES } from './rules.js';
import { STAMINA, staminaRate, armLoad } from './stamina.js';
import { HOLD_TYPES, TOP_Y, X_LIMIT } from './holds.js';

export const LIMBS = ['lh', 'rh', 'lf', 'rf'];
export const SAFETY = { reach: 0.01, comfort: 0.1 };
const _root = new THREE.Vector3();

// One set of game rules per body (rules.js: plan/solve/reachFrom with those measurements and that reachability map)
const solvers = new Map();
export function solverFor(body) {
  let c = solvers.get(body);
  if (!c) {
    c = new Rules(body || null);
    solvers.set(body, c);
  }
  return c;
}

// Contact points of a hold for a hand and a foot (as in the game)
function holdPoints(h) {
  const pos = new THREE.Vector3(h.x, h.y, HOLD_TYPES[h.type].depth / 2);
  return { hand: contactPoint({ pos, type: h.type }, 'lh'), foot: contactPoint({ pos, type: h.type }, 'lf') };
}
const keyOf = (s) => ((s[0] * 1024 + s[1]) * 1024 + s[2]) * 1024 + s[3];

// Small binary heap (highest f first)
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

// State s = [lh, rh, lf, rf] (hold indices).
// o.goal(s), o.progress(s): goal reached / how far; o.usable(j, limb): may that limb use hold j;
// o.handCost / o.footCost: cost per move; o.patience: this many expansions without progress = stuck.
// Every state also remembers the stamina (like updateStamina in the game): the computer climber rests on
// good holds and does not pick a way on which it would get exhausted.
const REACT = 0.4;              // hang for a moment after every move (s)
const REST_WHEN = 75, REST_TO = 95, MIN_STAMINA = 15, LOAD_MARGIN = 0.03;
export class Climb {
  constructor(H, body, start, o) {
    this.H = H;
    this.c = solverFor(body);
    this.o = { handCost: 0.2, footCost: 0.1, poseWeight: 0, patience: 500, usable: () => true, ...o };
    this.pts = H.map(holdPoints);
    this.open = new Heap();
    this.seen = new Map();   // state → highest stamina with which we already got there
    this.states = new Map(); // state → { ok, hip, load } (depends only on the holds)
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
    // progress − moves + stamina left − discomfort of the pose (natural rather than folded up)
    const f = prog - this.o.handCost * nh - this.o.footCost * nf + 0.3 * (st / 100) - this.o.poseWeight * (hip.cost || 0);
    return { s, hip, parent, move, nh, nf, prog, st, wait, f };
  }

  contacts(s) {
    return LIMBS.map((n, k) => ({ name: n, pos: k < 2 ? this.pts[s[k]].hand : this.pts[s[k]].foot, hold: this.H[s[k]] }));
  }

  // Can the body hang like this (plan), and where does the hip end up? Computed once per state.
  state(s, key, cache) {
    let st = cache ? this.states.get(key) : null;
    if (st) return st;
    const c = this.c, after = this.contacts(s);
    st = { ok: false };
    const plan = c.plan(after);
    if (plan.viol <= 0 && plan.cost <= RULES.comfort - SAFETY.comfort) st = { ok: true, hip: plan, load: this.load(s, -1, plan) };
    if (cache) this.states.set(key, st);
    return st;
  }

  // Load on the arms as in Climber.updateStamina (stamina.js armLoad, without swinging; skip = limb that is in the
// air; the centre of mass = the pelvis of the planned pose)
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
      const d = c.rootAt(LIMBS[k], hip, hip.yaw, _root).distanceTo(p); // shoulder as in Climber.ruleRoot
      bend += Math.max(0, 1 - d / c.len(LIMBS[k]));
    }
    const out = Math.max(0, minX - 0.05 - hip.x, hip.x - maxX - 0.05);
    return armLoad(nf, nh, grip / nh, bend, out);
  }

  // May limb k go from state `node` to hold j? Returns { ns, key, hip, load } or null.
  // temp = trial hold (suggest): remember nothing.
  legal(node, k, j, temp = false) {
    const s = node.s, n = LIMBS[k], c = this.c;
    if (s[k] === j) return null;
    const hand = k < 2;
    if (hand ? s[2] === j || s[3] === j : s[0] === j || s[1] === j) return null; // hand + foot on one hold
    const t = hand ? this.pts[j].hand : this.pts[j].foot;
    // does the limb reach the hold while the body is still as in this state? (like check() in the game)
    if (!c.reachFrom(n, node.hip, node.hip.yaw, t, SAFETY.reach)) return null;
    const ns = s.slice();
    ns[k] = j;
    const key = keyOf(ns);
    if (!temp && this.seen.get(key) >= Math.min(node.st, REST_TO)) return null; // nothing to gain
    const st = this.state(ns, key, !temp);
    return st.ok ? { ns, key, hip: st.hip, load: st.load } : null;
  }

  // Stamina after move k → j: the move itself, the motion with one limb off, then hanging for a moment;
  // on a real rest point (you recover at least 1%/s) the climber rests when tired.
  // LOAD_MARGIN: the real body swings and never hangs exactly like the model, so count a bit heavier.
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

  // Try move (k → j); true if that reaches the goal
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

  // Search until the goal ('goal'), until there has been no progress for a long time ('stuck') or until the budget is used up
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

  // A hold was added: all states visited so far may now use it too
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

  // Where would a route setter add a hold? Around the states that got furthest, within reach,
  // not too close to other holds, with the most progress. Returns {x, y, limb, tired} or null.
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

  // The moves found: [limb, hold, rest time after it (s), expected stamina after it]
  path(node = this.done) {
    const out = [];
    for (let p = node; p && p.move; p = p.parent) out.push([...p.move, +p.wait.toFixed(2), Math.round(p.st)]);
    return out.reverse();
  }
}

// Can this body hang in pose s = [lh, rh, lf, rf]? (like reset() in the game)
export function stance(H, body, s) {
  const c = solverFor(body);
  const contacts = LIMBS.map((n, k) => ({ name: n, pos: holdPoints(H[s[k]])[k < 2 ? 'hand' : 'foot'], hold: H[s[k]] }));
  const hip = c.plan(contacts);
  return { ok: hip.viol <= 0 && hip.cost <= RULES.comfort - SAFETY.comfort, cost: hip.cost, hip };
}

// Starting position for a body: the normal start holds if that works; otherwise (e.g. a small character)
// the low holds closest to them that give a comfortable pose.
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
      if (best && near > best.score) continue; // cannot get any better
      const st = stance(H, body, s);
      if (st.ok && (!best || near + st.cost < best.score)) best = { s, score: near + st.cost };
    }
  }
  return best && { lh: best.s[0], rh: best.s[1], lf: best.s[2], rf: best.s[3] };
}
