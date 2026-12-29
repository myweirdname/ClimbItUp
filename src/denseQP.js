// The small dense quadratic problem of the pose search (stanceSearch.js): min ½ dᵀBd + g·d with a·d ≥ b for each row { a, b } (Goldfarb & Idnani 1983) → { d, u } (u = multipliers) or null.
// The solver itself is src/kernel/dqp.ts (WebAssembly); here the problem is laid flat in its memory. An instance of the kernel of its own, so that nothing else moves in that memory.
import { load } from './kernel.js';

const Q = await load();
export function solveQP(B, g, rows) {
  const n = g.length, m = rows.length, places = Q.dqpRoom(n, m), mem = Q.memory.buffer, [pB, pG, pA, pRhs, pD, pU] = new Int32Array(mem, places, 6);
  const L = new Float64Array(mem, pB, n * n); for (let i = 0; i < n; i++) L.set(B[i], i * n);
  new Float64Array(mem, pG, n).set(g);
  const A = new Float64Array(mem, pA, m * n), rhs = new Float64Array(mem, pRhs, m); for (let k = 0; k < m; k++) { A.set(rows[k].a, k * n); rhs[k] = rows[k].b; }
  if (!Q.dqpSolve()) return null;
  return { d: new Float64Array(Q.memory.buffer, pD, n).slice(), u: new Float64Array(Q.memory.buffer, pU, m).slice() };
}
