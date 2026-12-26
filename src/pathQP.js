// The quadratic problem of a path (pathSQP.js): min ½xᵀBx + g·x with row·x ≥ b, one limit at a time (Goldfarb & Idnani 1983, dense B, sparse rows { i, a, b }) → { x, u, active, rounds } or null.
// first (optional) = Uint8Array: rows that were active in a similar problem; the way starts there (the answer is the same, the way shorter)
// The same numbers in the same order as the plain version it replaces, so the same answer to the last bit, with less work: vectors for the long loops (vectorKernel.js), and no look at a limit that cannot have been reached yet.
import * as Same from './sameMath.js';
import { kernel } from './vectorKernel.js';

export function solveSparseQP(B, g, rows, first = null, nv = g.length) { // nv: the first nv unknowns belong together (control points), every later one is on its own; only used to skip work
  const n = g.length, L = B.map((r) => Float64Array.from(r)), m = rows.length;
  const lo = new Int32Array(n); for (let i = 0; i < n; i++) { const Li = L[i]; let c = 0; while (c < i && Li[c] === 0) c++; lo[i] = c; } // (left of its first number a line stays empty)
  for (let i = 0; i < n; i++) { const Li = L[i], li = lo[i]; for (let j = li; j <= i; j++) { const Lj = L[j]; let s = Li[j]; for (let k = li > lo[j] ? li : lo[j]; k < j; k++) s -= Li[k] * Lj[k]; Li[j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / Lj[j]; } }
  const wide = n + n % 2, K = kernel((n + 1) * wide), J = K.data, Z = n * wide; J.fill(0, 0, (n + 1) * wide); // column c of L⁻ᵀ at J[c·wide …], z after the last one
  for (let c = 0; c < n; c++) { // rows of L⁻¹ = columns of L⁻ᵀ
    const o = c * wide, Lc = L[c]; for (let k = lo[c]; k < c; k++) { const f = Lc[k]; if (f) K.take(o, k * wide, k + 1 + (k + 1) % 2, f); }
    J[o + c] = 1; const f = 1 / Lc[c]; for (let i = 0; i <= c; i++) J[o + i] *= f;
  }
  const x = new Float64Array(n); for (let c = 0; c < n; c++) { let s = 0; const o = c * wide; for (let i = 0; i <= c; i++) s += J[o + i] * g[i]; for (let i = 0; i <= c; i++) x[i] -= s * J[o + i]; }
  const from = new Int32Array(m + 1); for (let k = 0; k < m; k++) from[k + 1] = from[k] + rows[k].i.length; const id = new Int32Array(from[m]), va = new Float64Array(from[m]), rhs = new Float64Array(m); // (rows scaled to length 1)
  const size = new Float64Array(m); for (let k = 0; k < m; k++) { const r = rows[k]; let s = 0; for (const y of r.a) s += y * y; const l = Math.sqrt(s) || 1; size[k] = l; rhs[k] = r.b / l; for (let j = 0, o = from[k]; j < r.i.length; j++, o++) { id[o] = r.i[j]; va[o] = r.a[j] / l; } }
  const R = new Float64Array(n * n), act = [], on = new Uint8Array(m), d = new Float64Array(n), z = J.subarray(Z, Z + n); let rounds = 0;
  const project = (f0, f1, q) => { let dd = 0, zn = 0; for (let c = 0, o = 0; c < n; c++, o += wide) { let s = 0; for (let j = f0; j < f1; j++) s += J[o + id[j]] * va[j]; d[c] = s; dd += s * s; if (c >= q) zn += s * s; } z.fill(0); let c = q; for (; c + 3 < n; c += 4) K.comb(Z, c * wide, wide, wide, d[c], d[c + 1], d[c + 2], d[c + 3]); for (; c < n; c++) if (d[c]) K.take(Z, c * wide, wide, -d[c]); return [dd, zn]; };
  const add = (k, u, q, zn) => { // one reflection turns d[q …] into (∓l, 0, …); the free columns of J go along (J·w = z ± l · column q is known already)
    const l = Math.sqrt(zn), sg = d[q] >= 0 ? 1 : -1, w0 = d[q] + sg * l, beta = 1 / (l * (l + Math.abs(d[q]))), oq = q * wide; for (let i = 0; i < n; i++) z[i] += sg * l * J[oq + i];
    for (let c = q; c < n; c++) { const f = beta * (c === q ? w0 : d[c]); if (f) K.take(c * wide, Z, wide, f); }
    for (let i = 0; i < q; i++) R[i * n + q] = d[i]; R[q * n + q] = -sg * l; act.push({ k, u }); on[k] = 1;
  };
  const remove = (drop) => {
    on[act[drop].k] = 0; act.splice(drop, 1); const q = act.length; for (let i = 0; i <= q; i++) R.copyWithin(i * n + drop, i * n + drop + 1, i * n + q + 1); // (every line one column shorter)
    for (let c = drop; c < q; c++) {
      const rc = c * n, rd = rc + n, a = R[rc + c], b = R[rd + c], h = Same.hypot(a, b) || 1e-300, cs = a / h, sn = b / h, o = c * wide; K.turn(o, o + wide, wide, cs, sn);
      for (let k = c; k < q; k++) { const e = R[rc + k], y = R[rd + k]; R[rc + k] = cs * e + sn * y; R[rd + k] = cs * y - sn * e; }
    }
  };
  if (first) { // start with all of those rows held at once; let go of the ones that would have to pull, until all push. Then it is a valid place for the method below to go on from
    const x0 = x.slice(); for (let k = 0; k < m && act.length < n; k++) if (first[k]) { const q = act.length, [dd, zn] = project(from[k], from[k + 1], q); if (zn > 1e-10 * dd) { add(k, 0, q, zn); rounds++; } }
    for (;;) {
      const q = act.length, w = new Float64Array(q), u = new Float64Array(q); for (let i = 0; i < q; i++) { const k = act[i].k; let s = rhs[k]; for (let j = from[k]; j < from[k + 1]; j++) s -= va[j] * x0[id[j]]; for (let j = 0; j < i; j++) s -= R[j * n + i] * w[j]; w[i] = s / R[i * n + i]; }
      for (let i = q - 1; i >= 0; i--) { let s = w[i]; for (let k = i + 1; k < q; k++) s -= R[i * n + k] * u[k]; u[i] = s / R[i * n + i]; } const pull = []; for (let i = 0; i < q; i++) if (u[i] < 0) pull.push(i);
      if (!pull.length) { x.set(x0); for (let i = 0; i < q; i++) { act[i].u = u[i]; for (let j = 0, o = i * wide; j < n; j++) x[j] += w[i] * J[o + j]; } break; } for (const i of pull.reverse()) { remove(i); rounds++; }
    }
  }
  // The room of a row changes by at most (its length) × (the way x has gone) since it was last looked at, the control points together and a lone unknown by itself: most rows need no look. Looking first at the
  // one that was worst makes that most of all. The choice stays the same: the row that is broken most, the first of equals
  const seen = new Float64Array(m), far = new Float64Array(n - nv + 1), lone = new Int32Array(m).fill(n - nv), la = new Float64Array(m), ca = new Float64Array(m), room = new Float64Array(m); let way = 0;
  const look = (k) => { let s = -rhs[k]; for (let j = from[k], e = from[k + 1]; j < e; j++) s += va[j] * x[id[j]]; room[k] = s; seen[k] = ca[k] * way + la[k] * far[lone[k]]; return s; };
  for (let k = 0; k < m; k++) { let s = 0, alone = 0; for (let j = from[k]; j < from[k + 1]; j++) if (id[j] < nv) s += va[j] * va[j]; else { alone++; lone[k] = id[j] - nv; la[k] = Math.abs(va[j]) * 1.000001; } if (alone > 1) throw new Error('a row with two lone unknowns'); ca[k] = Math.sqrt(s) * 1.000001; look(k); }
  for (; rounds < 5000; rounds++) {
    let ws = -1e-9, wi = -1, k0 = -1, low = Infinity; for (let k = 0; k < m; k++) if (!on[k] && room[k] < low) { low = room[k]; k0 = k; } if (k0 >= 0) { const s = look(k0); if (s < ws) { ws = s; wi = k0; } }
    for (let k = 0; k < m; k++) if (!on[k] && k !== k0 && room[k] + seen[k] - ca[k] * way - la[k] * far[lone[k]] < ws + 1e-12) { const s = look(k); if (s < ws || (s === ws && k < wi)) { ws = s; wi = k; } }
    if (wi < 0) { const u = new Float64Array(m); for (const A of act) u[A.k] = A.u / size[A.k]; return { x, u, active: act.length, rounds }; }
    const f0 = from[wi], f1 = from[wi + 1]; let up = 0;
    for (;;) {
      const q = act.length, [dd, zn] = project(f0, f1, q);
      const v = new Float64Array(q); for (let i = q - 1; i >= 0; i--) { const o = i * n; let s = d[i]; for (let k = i + 1; k < q; k++) s -= R[o + k] * v[k]; v[i] = s / R[o + i]; }
      let t1 = Infinity, drop = -1; for (let i = 0; i < q; i++) if (v[i] > 1e-12) { const t = act[i].u / v[i]; if (t < t1) { t1 = t; drop = i; } }
      const full = zn > 1e-12 * dd; let s = -rhs[wi]; for (let j = f0; j < f1; j++) s += va[j] * x[id[j]];
      const t2 = full ? -s / zn : Infinity; if (t1 === Infinity && !full) return null;
      const t = Math.min(t1, t2); if (full) { let s = 0; for (let i = 0; i < nv; i++) { const y = t * z[i]; s += y * y; x[i] += y; } way += Math.sqrt(s); for (let i = nv; i < n; i++) { const y = t * z[i]; x[i] += y; far[i - nv] += Math.abs(y); } } for (let i = 0; i < q; i++) act[i].u -= t * v[i]; up += t;
      if (t === t2) { add(wi, up, q, zn); break; }
      remove(drop);
    }
  }
  return null;
}

