// The quadratic problem of a path (pathSQP.js): min ½xᵀBx + g·x with row·x ≥ b, one limit at a time (Goldfarb & Idnani 1983, dense B, sparse rows { i, a, b }) → { x, u, active, rounds } or null.
// first (optional) = Uint8Array: rows that were active in a similar problem; the way starts there (the answer is the same, the way shorter)
// The solver itself is src/kernel/qp.ts (WebAssembly); here the problem is laid flat in its memory. It has an instance of the kernel of its own, so its memory can grow without touching that of the poses.
import { load } from './kernel.js';

let Q = await load();
export const useVectors = async (x) => { Q = await load(x); }; // (only to compare)
export function solveSparseQP(B, g, rows, first = null, nv = g.length) { // nv: the first nv unknowns belong together (control points), every later one is on its own; only used to skip work
  const n = g.length, m = rows.length; let nz = 0; for (let k = 0; k < m; k++) nz += rows[k].i.length;
  const places = Q.qpRoom(n, m, nz, nv), mem = Q.memory.buffer, [pB, pG, pFrom, pId, pA, pRhs, pFirst, pX, pU] = new Int32Array(mem, places, 9);
  const L = new Float64Array(mem, pB, n * n); for (let i = 0; i < n; i++) L.set(B[i].length === n ? B[i] : B[i].slice(0, n), i * n);
  new Float64Array(mem, pG, n).set(g);
  const from = new Int32Array(mem, pFrom, m + 1), id = new Int32Array(mem, pId, nz), va = new Float64Array(mem, pA, nz), rhs = new Float64Array(mem, pRhs, m);
  for (let k = 0, o = 0; k < m; k++) { const r = rows[k]; from[k] = o; for (let j = 0; j < r.i.length; j++, o++) { id[o] = r.i[j]; va[o] = r.a[j]; } rhs[k] = r.b; } from[m] = nz;
  if (first) { const f = new Uint8Array(mem, pFirst, m); for (let k = 0; k < m; k++) f[k] = first[k] ? 1 : 0; }
  const ok = Q.qpSolve(first ? 1 : 0); if (ok < 0) throw new Error('a row with two lone unknowns'); if (!ok) return null;
  const [active, rounds] = new Int32Array(Q.memory.buffer, places + 36, 2);
  return { x: new Float64Array(Q.memory.buffer, pX, n).slice(), u: new Float64Array(Q.memory.buffer, pU, m).slice(), active, rounds };
}
