// The small dense quadratic problem of the pose search (stanceSearch.js): min ½ dᵀBd + g·d with a·d ≥ b for each row { a, b } (Goldfarb & Idnani 1983) → { d, u } (u = multipliers) or null.
// The solver itself is src/kernel/dqp.ts (WebAssembly); here the problem is laid flat in its memory.
import { Q, claim } from './workKernel.js';

const turn = () => { if (claim('dense')) cap = [0, 0, 0]; }; // (somebody else worked in this memory)
export function solveQP(B, g, rows) {
  turn(); const n = g.length, m = rows.length, places = Q.dqpRoom(n, m), mem = Q.memory.buffer, [pB, pG, pA, pRhs, pD, pU] = new Int32Array(mem, places, 6);
  const L = new Float64Array(mem, pB, n * n); for (let i = 0; i < n; i++) L.set(B[i], i * n);
  new Float64Array(mem, pG, n).set(g);
  const A = new Float64Array(mem, pA, m * n), rhs = new Float64Array(mem, pRhs, m); for (let k = 0; k < m; k++) { A.set(rows[k].a, k * n); rhs[k] = rows[k].b; }
  if (!Q.dqpSolve()) return null;
  return { d: new Float64Array(Q.memory.buffer, pD, n).slice(), u: new Float64Array(Q.memory.buffer, pU, m).slice() };
}

// ---- one step of sqpExact (src/kernel/step.ts) ----
// STEP.base(G, value, room, unit)   a new place. G: { U, nu, gf, J: Map(limit → slopes) }, value(limit), room(limit) = what is kept from it
// STEP.ask(size, rho) → { d, left, pred } or null     within ±size; left: how much of the broken limits stays, pred: what the model expects of the cost
// STEP.again(value, size, rho) → { d, left } or null  the same with the limits at their value at the end of that step
let cap = [0, 0, 0], p = null, mem = null, X = null, now = null;
const put = (to, value) => { let k = to / 8; for (const name of now.J.keys()) X[k++] = value(name); };
const ask = (size, rho, bent) => { const ok = Q.stepAsk(size, rho, bent); if (mem !== Q.memory.buffer) X = new Float64Array(mem = Q.memory.buffer); return ok ? { d: X.slice(p[5] / 8, p[5] / 8 + now.gf.length), left: Q.stepLeft(), pred: Q.stepPred() } : null; };
export const STEP = {
  base(G, value, room, unit) {
    turn(); now = G; const n = G.gf.length, need = [n, G.nu, G.J.size]; if (need.some((x, i) => x > cap[i])) { cap = need.map((x, i) => Math.max(cap[i], Math.ceil(x * 1.25))); const at = Q.stepRoom(...cap); p = [...new Int32Array(Q.memory.buffer, at, 6)]; }
    if (mem !== Q.memory.buffer) X = new Float64Array(mem = Q.memory.buffer);
    X.set(G.U.length === G.nu * n ? G.U : G.U.subarray(0, G.nu * n), p[0] / 8); X.set(G.gf, p[1] / 8); let o = p[2] / 8; for (const a of G.J.values()) { X.set(a, o); o += n; } put(p[3], value); put(p[4], room); Q.stepBase(n, G.nu, G.J.size, unit);
  },
  limits: (value) => put(p[3], value), // (the same place, after a step that did not help)
  ask: (size, rho) => ask(size, rho, 0),
  again: (value, size, rho) => { put(p[3], value); return ask(size, rho, 1); },
};
