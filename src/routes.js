// Routes like in a climbing gym, made the way a route setter works:
//  1. first a natural, randomly filled wall (like the very first version);
//  2. per difficulty grade a computer climber with the real game rules searches for a way to the top,
//     the easy route with good holds and small steps, the hard one with bad holds and big steps;
//  3. the holds of that way (+ a few alternatives) get the colour of the route;
//  4. if the search gets stuck, one hold is added there ("closing the gap").
// This way every route is guaranteed climbable, with the measurements of the smallest character.
import * as THREE from 'three';
import { Rules, contactPoint, isHand } from './rules.js';

export const TOP_Y = 12.15;
const X_MIN = -1.8, X_MAX = 1.8;
const GRIP = { jug: 0.5, edge: 1.0, crimp: 1.6, sloper: 1.3, top: 0.4 };

export const ROUTE_DEFS = [
  // gripWeight > 0: avoids bad holds; < 0: seeks them out. moveWeight: how strongly few moves count.
  // checkpoints: number of waypoints (left/right); descend: climb back down once
  // band: width of the strip along the path from which the route setter picks holds (m)
  {
    name: 'Yellow', color: 0xf4c430, grade: '4', label: 'easy', gripWeight: 0.9, moveWeight: 0.3, comfort: 0.6,
    filler: 'jug', checkpoints: 1, descend: false, band: 0.42, feetFree: true,
    types: { jug: 0.7, edge: 0.3 }, footTypes: { edge: 0.6, jug: 0.4 },
  },
  {
    name: 'Green', color: 0x2ecc71, grade: '5a', label: 'average', gripWeight: 0.35, moveWeight: 0.35, comfort: 0.65,
    filler: 'edge', checkpoints: 2, descend: false, band: 0.38, feetFree: true,
    types: { jug: 0.3, edge: 0.5, crimp: 0.2 }, footTypes: { edge: 0.8, crimp: 0.2 },
  },
  {
    name: 'Blue', color: 0x3b7bd8, grade: '6a', label: 'hard', gripWeight: -0.15, moveWeight: 0.4, comfort: 0.75,
    filler: 'crimp', checkpoints: 3, descend: true, band: 0.34, feetFree: true,
    types: { edge: 0.4, crimp: 0.35, sloper: 0.25 }, footTypes: { edge: 0.5, crimp: 0.5 },
  },
  {
    name: 'Red', color: 0xe74c3c, grade: '6c', label: 'very hard', gripWeight: -0.4, moveWeight: 0.45, comfort: 0.8,
    filler: 'sloper', checkpoints: 3, descend: true, band: 0.3, feetFree: true,
    types: { crimp: 0.45, sloper: 0.35, edge: 0.2 }, footTypes: { crimp: 0.7, edge: 0.3 },
  },
];

// Routes are built for an average climber (like in a real gym, ±X Bot).
// Smaller characters then have a harder time – just like in reality.
export const SMALL_BODY = {
  off: {
    lh: new THREE.Vector3(-0.18, 0.48, 0), rh: new THREE.Vector3(0.18, 0.48, 0),
    lf: new THREE.Vector3(-0.1, -0.04, 0), rf: new THREE.Vector3(0.1, -0.04, 0),
  },
  len: { lh: 0.56, rh: 0.56, lf: 0.86, rf: 0.86 },
};

const lerp = (a, b, t) => a + (b - a) * t;
const pick = (rand, weights) => {
  let r = rand() * Object.values(weights).reduce((a, b) => a + b, 0);
  for (const [k, w] of Object.entries(weights)) if ((r -= w) <= 0) return k;
  return Object.keys(weights)[0];
};
const clampX = (x) => Math.max(X_MIN, Math.min(X_MAX, x));
const shuffle = (arr, rand) => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };

// ---------- 1. Natural wall ----------
function scatterWall(rand, holds) {
  const tooClose = (x, y, d) => holds.some((h) => Math.hypot(h.x - x, h.y - y) < d);
  for (let y = 0.55; y < TOP_Y - 0.3; y += 0.3 + rand() * 0.08) {
    const count = 2 + Math.floor(rand() * 3); // 2–4 holds per "row"
    for (let k = 0; k < count; k++) {
      for (let tries = 0; tries < 20; tries++) {
        const x = lerp(X_MIN, X_MAX, rand());
        const yy = y + (rand() - 0.5) * 0.14;
        if (tooClose(x, yy, 0.3)) continue;
        const f = y / TOP_Y; // higher = worse holds on average
        const w = { jug: 0.5 - 0.3 * f, edge: 0.3, crimp: 0.1 + 0.25 * f, sloper: 0.1 + 0.08 * f };
        let r = rand() * (w.jug + w.edge + w.crimp + w.sloper), type = 'jug';
        for (const t of ['jug', 'edge', 'crimp', 'sloper']) if ((r -= w[t]) <= 0) { type = t; break; }
        holds.push({ x, y: yy, type, route: -1, role: 'wall' });
        break;
      }
    }
  }
}

// ---------- Searching for a way (best-first, with the real game rules) ----------
const REACH = 0.97;
let solverClimber = null;
function solver() {
  if (!solverClimber) {
    solverClimber = new Rules(SMALL_BODY);
  }
  return solverClimber;
}

// Search one piece of the route: from state `start` ({lh,rh,lf,rf} = hold indices) until a hand is at `goal`
// ({x,y}, or {top: index} = grab the top hold). H: all holds; usable(i): may this route use hold i.
// Returns { reached, s, path, best }; best = the furthest state if the goal was not reached.
export function findSegment(H, usable, start, goal, def, maxExpand = 300) {
  const c = solver();
  const LIMBS = ['lh', 'rh', 'lf', 'rf'];
  const P = H.map((h) => new THREE.Vector3(h.x, h.y, 0.04));
  const hold = (i) => ({ pos: P[i] });
  const key = (s) => `${s.lh},${s.rh},${s.lf},${s.rf}`;
  const handDist = (s) => Math.min(Math.hypot(H[s.lh].x - goal.x, H[s.lh].y - goal.y), Math.hypot(H[s.rh].x - goal.x, H[s.rh].y - goal.y));
  const reachedGoal = (s) => (goal.top != null ? s.lh === goal.top || s.rh === goal.top : handDist(s) < 0.4);
  // progress: hand close to the goal, and feet up too (otherwise the climber gets stuck)
  const progress = (s) => -handDist(s) * 3 + 1.0 * Math.min(H[s.lf].y, H[s.rf].y) + 0.3 * Math.max(H[s.lf].y, H[s.rf].y);
  const contactsOf = (s) => LIMBS.map((n) => ({ name: n, pos: contactPoint(hold(s[n]), n) }));
  const legal = (s, n, j, hip) => {
    if (s[n] === j) return false;
    if (LIMBS.some((o) => o !== n && isHand(o) !== isHand(n) && s[o] === j)) return false;
    const target = contactPoint(hold(j), n);
    if (hip.clone().add(c.off(n)).distanceTo(target) > c.len(n) * REACH + 0.06) return false;
    const after = contactsOf({ ...s, [n]: j });
    if (c.solve(after, new THREE.Vector3()).viol > 0.03) return false;
    return c.plan(after).cost <= def.comfort;
  };
  const first = { s: { lh: start.lh, rh: start.rh, lf: start.lf, rf: start.rf }, path: [], pen: 0, hands: 0 };
  // hand moves cost (fewer moves = a more fluid route), foot moves hardly (climbers often readjust their feet)
  const value = (o) => progress(o.s) - def.moveWeight * o.hands - 0.05 * (o.path.length - o.hands) - o.pen;
  const open = [first];
  const seen = new Set([key(first.s)]);
  let best = first, expanded = 0;
  while (open.length && expanded < maxExpand) {
    open.sort((a, b) => value(b) - value(a));
    const cur = open.shift();
    const { s, path } = cur;
    expanded++;
    if (progress(s) > progress(best.s)) best = cur;
    if (reachedGoal(s)) return { reached: true, s, path, best: cur };
    const hip = c.plan(contactsOf(s));
    for (const n of LIMBS) {
      const from = H[s[n]];
      for (let j = 0; j < H.length; j++) {
        if (!usable(j, n)) continue;
        const h = H[j];
        if (Math.hypot(h.x - from.x, h.y - from.y) > 0.9) continue;
        if (!isHand(n) && h.y > hip.y + 0.1) continue;
        if (isHand(n) && h.y < hip.y - 0.3) continue; // grabbing slightly lower is allowed too (climbing back down)
        const next = { ...s, [n]: j };
        const k = key(next);
        if (seen.has(k) || !legal(s, n, j, hip)) continue;
        seen.add(k);
        // bad holds cost (easy route) or are sought out (hard route)
        const pen = cur.pen + (isHand(n) ? def.gripWeight * (GRIP[h.type] - 1) : 0);
        open.push({ s: next, path: [...path, [n, j]], pen, hip, hands: cur.hands + (isHand(n) ? 1 : 0) });
      }
    }
  }
  return { reached: false, s: best.s, path: best.path, best };
}

// ---------- 2–4. Setting the routes ----------
export function generateRoutes(rand) {
  const holds = [];
  const add = (x, y, type, route, role) => { holds.push({ x: clampX(x), y, type, route, role }); return holds.length - 1; };
  // start spots and tops spread over the wall (in random order per route)
  const lanes = shuffle([-1.3, -0.45, 0.45, 1.3], rand);
  const tops = shuffle([-1.35, -0.45, 0.45, 1.35], rand);
  const starts = ROUTE_DEFS.map((def, ri) => {
    const L = lanes[ri];
    return {
      lf: add(L - 0.17, 0.32, 'edge', ri, 'start'),
      rf: add(L + 0.17, 0.32, 'edge', ri, 'start'),
      lh: add(L - 0.2, 1.72 + rand() * 0.08, def.grade === '4' ? 'jug' : 'edge', ri, 'start'),
      rh: add(L + 0.2, 1.72 + rand() * 0.08, 'jug', ri, 'start'),
      top: add(tops[ri] + (rand() - 0.5) * 0.2, TOP_Y, 'top', ri, 'top'),
    };
  });
  // natural wall around it (not too close to the start and top holds)
  const fixed = holds.slice();
  const scatter = [];
  scatterWall(rand, scatter);
  for (const h of scatter) if (!fixed.some((f) => Math.hypot(f.x - h.x, f.y - h.y) < 0.3)) holds.push(h);

  const routes = [];
  ROUTE_DEFS.forEach((def, ri) => {
    const st = starts[ri];
    // hands: only holds of this route; feet: with "feet free" also grey holds (like in a real gym)
    const usable = (i, n) => holds[i].route === ri || (def.feetFree && !isHand(n) && holds[i].route === -1);
    // waypoints: alternately left and right on the wall; for hard routes back down once
    const checkpoints = [];
    let cx = holds[st.lh].x, cy = 1.8;
    for (let k = 0; k < def.checkpoints; k++) {
      cy += lerp(1.8, 3.0, rand()) * (9 / Math.max(def.checkpoints, 1) / 2.4);
      const down = def.descend && k === 1;
      const y = Math.min(down ? cy - lerp(0.5, 0.8, rand()) : cy, TOP_Y - 1.2);
      cx = cx > 0 ? lerp(X_MIN + 0.1, -0.5, rand()) : lerp(0.5, X_MAX - 0.1, rand());
      checkpoints.push({ x: cx, y });
    }
    // Step by step: start → waypoint 1 → … → top. If a piece gets stuck, one hold
    // (+ foot hold) is added towards the goal and it continues from the furthest state.
    // split the way via the waypoints into short pieces (±1.2 m), the way a route setter places hold after hold
    const goals = [];
    const via = [{ x: holds[st.lh].x, y: 1.8 }, ...checkpoints, { x: holds[st.top].x, y: holds[st.top].y }];
    for (let k = 1; k < via.length; k++) {
      const a = via[k - 1], b = via[k];
      const parts = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 1.2));
      for (let q = 1; q <= parts; q++) goals.push({ x: lerp(a.x, b.x, q / parts), y: lerp(a.y, b.y, q / parts) });
    }
    goals[goals.length - 1].top = st.top;

    // The route setter picks holds of the natural wall along the path: a strip for the hands,
    // and a strip ±1 m lower for the feet. They are replaced by holds that fit the grade.
    const distToPath = (x, y) => {
      let best = Infinity;
      for (let k = 1; k < via.length; k++) {
        const a = via[k - 1], b = via[k];
        const abx = b.x - a.x, aby = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / (abx * abx + aby * aby || 1)));
        best = Math.min(best, Math.hypot(x - (a.x + abx * t), y - (a.y + aby * t)));
      }
      return best;
    };
    for (const h of holds) {
      if (h.route !== -1) continue;
      if (distToPath(h.x, h.y) < def.band) { h.route = ri; h.type = pick(rand, def.types); }
      else if (h.y < TOP_Y - 1 && distToPath(h.x, h.y + 0.95) < def.band * 0.85) { h.route = ri; h.type = pick(rand, def.footTypes); }
    }

    let state = { lh: st.lh, rh: st.rh, lf: st.lf, rf: st.rf };
    const moves = [];
    let fillers = 0, ok = true;
    for (const goal of goals) {
      let reached = false;
      for (let tries = 0; tries < 14 && !reached; tries++) {
        const r = findSegment(holds, usable, state, goal, def);
        moves.push(...r.path);
        state = r.s;
        reached = r.reached;
        if (reached) break;
        const hi = [holds[state.lh], holds[state.rh]].reduce((a, b) =>
          (Math.hypot(a.x - goal.x, a.y - goal.y) < Math.hypot(b.x - goal.x, b.y - goal.y) ? a : b));
        const d = Math.hypot(goal.x - hi.x, goal.y - hi.y) || 1;
        const stepLen = Math.min(0.38, d);
        const nx = hi.x + ((goal.x - hi.x) / d) * stepLen + (rand() - 0.5) * 0.1;
        const ny = Math.min(hi.y + ((goal.y - hi.y) / d) * stepLen, TOP_Y - 0.3);
        add(nx, ny, def.filler, ri, 'filler');
        add(nx + (rand() - 0.5) * 0.3, Math.max(0.5, ny - 1.0), pick(rand, def.footTypes), ri, 'filler');
        fillers++;
      }
      if (!reached) { ok = false; break; }
    }
    const result = { moves: ok ? moves : null };
    routes.push({
      def, start: { lh: st.lh, rh: st.rh, lf: st.lf, rf: st.rf }, top: st.top,
      beta: result.moves, fillers, checkpoints,
    });
  });
  return { holds, routes };
}
