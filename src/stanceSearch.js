// Step 1, part 4: finds the cheapest stance of a `problem`. Knows only the problem, not the body and not the cost.
//
//   search(problem, { seed = 1, sure = 4, starts = 96, most = 288, warm = null }) → { v, cost, ok, blocked, runs, evals, second, trust }
//
// The problem (made by stanceCost.js):
//   n, scale[n]         number of free numbers and the size of a typical step in each
//   start(rng)          one random start; rng = { u(): 0..1, g(): normal }
//   eval(v)             { cost, ok, limits: Map(name → excess, ≤ 0 = fine), … }; ok = every limit kept and in equilibrium. When not ok the
//                       cost is a graded penalty that falls towards the allowed region (never flat, or the search gets lost)
//   eval(v, {open:true}) the same, but the cost WITHOUT a penalty for broken limits (Infinity without equilibrium): SQP handles the limits
//                       itself and needs the true cost just outside them
//   spread (optional)   how to spread the starts: [{ i, at: [values], jitter }] = grid cells, [{ i, lo, hi }] = evenly divided
//   valley (optional)   { i, gap }: a stance at least `gap` away in number i counts as another valley (hip distance, 10 cm)
//   turn (optional)     which number is a full turn (radians; the pelvis about the vertical, number 3 when not given; null = none): every other start is turned any way
//
// Method: ISLANDS (independent small searches) that have to agree. Each island = 24 starts, a local search from EVERY one of them, then 5 rounds of 16 jumps (basin hopping).
//   1. 24 starts, spread over the grid. Each: a short CMA-ES run (Hansen, arXiv 1604.00772), then SQP to the bottom (Nocedal & Wright 2006, ch. 18:
//      quadratic model + linearised limits + damped BFGS + second-order correction). SQP may begin from a stance that breaks limits: it repairs them far better than
//      CMA-ES. When that fails: more CMA-ES, SQP again. No start is dropped because it looks bad early: measured, the start that led to the best stance was once
//      number 190 of 192 after CMA-ES.
//   2. Jumps (monotonic basin hopping with SQP, as for spacecraft trajectories; Wales & Doye 1997): all numbers at once, mostly a little and now and then very far (Cauchy
//      steps: Englander & Englander 2014). Measured: a jump finds the best stance with about 5 times less work than a start. They leave from `basesOf` below.
//   3. TRUST: on how many islands was the best cost reached (within 1 %)? Fewer than `sure` → another island, up to `most` starts. Islands know nothing of each other, so this counts
//      independent finds; confirmations inside one search do not (measured: 22 of them, and still 12 % too expensive). It stays an indication, NO proof: a stance that one
//      island in 13 finds is missed by 4 islands 7 times out of 10. For stances that are kept: several seeds (stanceJobs.js).
//   Tested and left out because it did not help: dropping starts half-way (good and bad ones only differ when nearly all the work is done), jumping from one stance per hip
//      distance, mixing two stances, a trust-region ratio test in SQP, starts with the knees and elbows turned any way.
// Every start and jump has its own random numbers, made from (seed, number): the work can be spread over background workers in any order (searchPlan,
// searchTask below) and the answer stays the same. Nothing is remembered between two searches: same problem and seed = same output.
// A given stance (`warm`) needs only one short CMA-ES run and SQP twice; it stays in its own valley, so it proves nothing about the best one.
//
// trust = { starts, allowed (starts that ended in an allowed stance), found (islands that reached the best cost), sure (true = enough islands agree) }
// second = cheapest stance in another valley, with its cost: needed to choose the smallest movement among nearly equal stances.
//   edge: true = it lies against the `gap` border, so there is no real separate valley on that side.
// blocked = names of what stands in the way when no allowed stance was found ('equilibrium' or limit names).

import * as Same from './sameMath.js';
import { signedReach } from './pathLimits.js';
import { REACH_EPS } from './stancePose.js';
const MARGIN = 2e-4; // SQP stays this far inside each limit (0.2 mm or 0.02°), so that rounding never breaks one [assumption]

export function makeRng(seed) { // mulberry32
  let s = seed >>> 0;
  const u = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) + .5) / 4294967296;
  };
  return { u, g: () => Math.sqrt(-2 * Same.log(u())) * Same.cos(2 * Math.PI * u()) };
}
const shuffle = (n, rng) => {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng.u() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

// ---- starts ----
export function spreadStarts(problem, count, rng) {
  const S = Array.from({ length: count }, () => problem.start(rng)), all = problem.spread || [];
  const grid = all.filter((s) => s.at), even = all.filter((s) => !s.at);
  if (grid.length) { // every cell once before any cell comes back, in random order
    const cells = grid.reduce((a, s) => a * s.at.length, 1); let order = [];
    for (const v of S) {
      if (!order.length) order = shuffle(cells, rng);
      let c = order.pop();
      for (const s of grid) { v[s.i] = s.at[c % s.at.length] + s.jitter * (2 * rng.u() - 1); c = Math.floor(c / s.at.length); }
    }
  }
  for (const s of even) { const o = shuffle(count, rng); S.forEach((v, k) => { v[s.i] = s.lo + (s.hi - s.lo) * (o[k] + rng.u()) / count; }); }
  return S;
}

// ---- CMA-ES that can be continued ----
export function cmaRun(evaluate, v0, scale, rng, { sigma = 1.2, lambda = 12 } = {}) {
  const n = v0.length, mu = lambda >> 1, w = Array.from({ length: mu }, (_, i) => Same.log((lambda + 1) / 2) - Same.log(i + 1));
  const sw = w.reduce((a, b) => a + b); for (let i = 0; i < mu; i++) w[i] /= sw;
  const me = 1 / w.reduce((a, b) => a + b * b, 0), cc = (4 + me / n) / (n + 4 + 2 * me / n), cs = (me + 2) / (n + me + 5);
  const c1 = 2 / (Same.sq(n + 1.3) + me), cm = Math.min(1 - c1, 2 * (me - 2 + 1 / me) / (Same.sq(n + 2) + me));
  const ds = 1 + 2 * Math.max(0, Math.sqrt((me - 1) / (n + 1)) - 1) + cs, chi = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));
  const m = v0.map((x, i) => x / scale[i]), ps = new Float64Array(n), pc = new Float64Array(n);
  let C = m.map((_, i) => Float64Array.from(m, (_x, j) => +(i === j))), step = sigma, gen = 0;
  const run = { best: { cost: Infinity, ok: false, v: v0 }, done: false, evals: 0, go };
  function go(count) {
    for (const end = run.evals + count; run.evals < end && !run.done;) {
      gen++;
      const A = C.map((r) => r.slice());
      for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
        let s = C[i][j]; for (let k = 0; k < j; k++) s -= A[i][k] * A[j][k];
        A[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-14)) : s / A[j][j];
      }
      const pop = [], kept = []; // kept: the mu cheapest so far; only their order and numbers are used below
      for (let q = 0; q < lambda; q++) {
        const z = new Float64Array(n), y = new Float64Array(n); for (let i = 0; i < n; i++) z[i] = rng.g();
        for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) y[i] += A[i][j] * z[j];
        const v = m.map((a, i) => (a + step * y[i]) * scale[i]), e = evaluate(v, kept.length === mu ? { bound: kept[mu - 1] } : undefined); run.evals++;
        if (kept.length < mu || e.cost < kept[mu - 1]) { let k = kept.length; while (k && kept[k - 1] > e.cost) k--; kept.splice(k, 0, e.cost); if (kept.length > mu) kept.pop(); }
        pop.push({ z, y, cost: e.cost }); if (e.cost < run.best.cost) run.best = { cost: e.cost, ok: e.ok, v };
      }
      pop.sort((a, b) => a.cost - b.cost);
      let pl = 0; const yw = new Float64Array(n);
      for (let j = 0; j < n; j++) {
        let zw = 0; for (let i = 0; i < mu; i++) { yw[j] += w[i] * pop[i].y[j]; zw += w[i] * pop[i].z[j]; }
        m[j] += step * yw[j]; ps[j] = (1 - cs) * ps[j] + Math.sqrt(cs * (2 - cs) * me) * zw; pl += ps[j] * ps[j];
      }
      pl = Math.sqrt(pl);
      const hs = pl / Math.sqrt(1 - Same.pow(1 - cs, 2 * gen)) < (1.4 + 2 / (n + 1)) * chi ? 1 : 0;
      for (let j = 0; j < n; j++) pc[j] = (1 - cc) * pc[j] + hs * Math.sqrt(cc * (2 - cc) * me) * yw[j];
      C = C.map((r, i) => r.map((q, j) => { let s = (1 - c1 - cm) * q + c1 * pc[i] * pc[j]; for (let k = 0; k < mu; k++) s += cm * w[k] * pop[k].y[i] * pop[k].y[j]; return s; }));
      step *= Same.exp(Math.min(1, (cs / ds) * (pl / chi - 1))); if (step < 3e-3) run.done = true;
    }
    return run.best;
  }
  return run;
}

// ---- small dense QP: min ½ dᵀBd + g·d with a·d ≥ b for each row (Goldfarb & Idnani 1983) → { d, u } (u = multipliers) or null ----
// The table NᵀB⁻¹N of the active rows is kept: a row that joins adds one line and one column, one that leaves takes them away. Zeros in a row are skipped. The same sums in the same order as without that, so the same answer to the last bit
export function solveQP(B, g, rows) {
  const n = g.length, L = B.map((r) => Float64Array.from(r));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = L[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-14)) : s / L[j][j];
  }
  const solve = (b) => {
    const z = Float64Array.from(b);
    for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) z[i] -= L[i][k] * z[k]; z[i] /= L[i][i]; }
    for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) z[i] -= L[k][i] * z[k]; z[i] /= L[i][i]; }
    return z;
  };
  const at = rows.map(({ a }) => { const o = []; for (let i = 0; i < n; i++) if (a[i] !== 0) o.push(i); return Int32Array.from(o); }), along = (k, b) => { const a = rows[k].a, o = at[k]; let s = 0; for (let i = 0; i < o.length; i++) s += a[o[i]] * b[o[i]]; return s; }; // (along: dt(rows[k].a, b))
  const d = solve(g.map((x) => -x)), act = [], on = new Uint8Array(rows.length); let M = new Float64Array(0);
  for (let outer = 0; outer < 200; outer++) {
    let ws = -1e-9, wi = -1;
    for (let i = 0; i < rows.length; i++) if (!on[i]) { const s = along(i, d) - rows[i].b; if (s < ws) { ws = s; wi = i; } }
    if (wi < 0) { const u = new Float64Array(rows.length); for (const A of act) u[A.i] = A.u; return { d, u }; }
    const np = rows[wi].a, gn = solve(np), nn = along(wi, gn), to = act.map((A) => along(A.i, gn)); let up = 0, added = false;
    for (let inner = 0; inner < 100 && !added; inner++) {
      const q = act.length, r = new Float64Array(q);
      if (q) { // (NᵀB⁻¹N) r = NᵀB⁻¹n by elimination with pivoting
        const w = q + 1; if (M.length < q * w) M = new Float64Array(2 * q * w); for (let k = 0; k < q; k++) { const m = act[k].m, o = k * w; for (let j = 0; j < q; j++) M[o + j] = m[j]; M[o + q] = to[k]; }
        for (let c = 0; c < q; c++) {
          let p = c; for (let k = c + 1; k < q; k++) if (Math.abs(M[k * w + c]) > Math.abs(M[p * w + c])) p = k;
          const e = c * w; if (p !== c) for (let j = c, o = p * w; j <= q; j++) { const x = M[e + j]; M[e + j] = M[o + j]; M[o + j] = x; } const pv = M[e + c] || 1e-300;
          for (let k = c + 1; k < q; k++) { const o = k * w, f = M[o + c] / pv; if (f) for (let j = c; j <= q; j++) M[o + j] -= f * M[e + j]; }
        }
        for (let k = q - 1; k >= 0; k--) { const o = k * w; let s = M[o + q]; for (let j = k + 1; j < q; j++) s -= M[o + j] * r[j]; r[k] = s / (M[o + k] || 1e-300); }
      }
      const z = gn.slice(); act.forEach((A, i) => { for (let k = 0; k < n; k++) z[k] -= r[i] * A.gn[k]; });
      let t1 = Infinity, kd = -1; for (let i = 0; i < q; i++) if (r[i] > 1e-11) { const t = act[i].u / r[i]; if (t < t1) { t1 = t; kd = i; } }
      const zn = along(wi, z), full = zn > 1e-10 * nn, t2 = full ? (rows[wi].b - along(wi, d)) / zn : Infinity;
      if (!full && t1 === Infinity) return null; // rows contradict each other
      const t = Math.min(t1, t2);
      if (full) for (let k = 0; k < n; k++) d[k] += t * z[k];
      act.forEach((A, i) => { A.u -= t * r[i]; }); up += t;
      if (t === t2) { act.forEach((A, k) => A.m.push(to[k])); const A = { i: wi, gn, u: up, m: null }; act.push(A); A.m = act.map((A2) => along(wi, A2.gn)); on[wi] = 1; added = true; } else { on[act[kd].i] = 0; act.splice(kd, 1); to.splice(kd, 1); for (const A of act) A.m.splice(kd, 1); }
    }
    if (!added) return null;
  }
  return null;
}

// ---- the same with slopes of everything at once (stanceCost.js slopes): the cost is a sum of squares, so its curvature is known too (Gauss-Newton: Nocedal & Wright 2006, §10.3) and nothing has to be
// learned step by step. No equilibrium is a limit like the others here ('equilibrium', elastic), not a wall that the search cannot look behind.
export const COUNT = { steps: 0, exact: 0, estimated: 0, evals: 0 };
export function sqpExact(problem, v0, { iters = 60, trust = 1.5, tol = 1e-4, wall = null, enough = null, reach = 100, widest = 3 } = {}) { // reach: weight of a limb that is too short, against the other limits; 0 = the sum of all limbs, only when too short
  const { n, scale } = problem, room = (k) => (k.endsWith('shoe wall') ? MARGIN / 4 : MARGIN) /* (the shoe always stands 0.1 mm from the wall: FITS in stancePose.js) */, FAR = -0.35, h = 1e-4, S = problem.situation, signed = !S.carry && reach > 0; let evals = 0, best = null;
  const at = (x) => {
    evals++; COUNT.evals++; const v = Array.from(x, (q, i) => q * scale[i]), e = problem.eval(v, { open: true, light: true, elastic: true }); if (!e.u) return { f: Infinity, bad: Infinity, g: new Map(), v };
    const g = problem.steady(e); if (signed && g.has('miss')) { const far = signedReach(e.P, S, REACH_EPS); g.set('miss', reach * (e.P.miss > 1e-5 ? Math.max(far, 1e-6) : Math.min(far, 0))); } // (as pathSQP.js: in metres, and also how much room is left. The sum of what every limb misses does not warn for a limb that is only just long enough)
    if (wall) g.set('valley', wall.side * (wall.at - v[wall.i]) / scale[wall.i]);
    let bad = 0, out = false; for (const [k, q] of g) { bad += Math.max(0, q + room(k)); if (!(q <= 0)) out = true; }
    if (!out && e.cost < (best ? best.cost : Infinity)) best = { cost: e.cost, v: e.P.shift && !problem.situation.carry ? [e.P.xy[0], e.P.xy[1], ...v.slice(2)] : v }; return { f: e.cost, g, bad, e, v };
  };
  const slope = (x, c) => {
    const q = problem.slopes(c.v, c.e, { steady: true, plain: true, least: FAR, reach: signed ? reach : 0 }); let L = null;
    if (q && q.nu === c.e.u.length) { L = q.L; if (wall) { const a = new Float64Array(n); a[wall.i] = -wall.side; L.set('valley', a); } for (const [k, y] of c.g) if (y > FAR && !L.has(k)) { L = null; break; } }
    if (L) { COUNT.exact++; return { U: q.U, nu: q.nu, gf: q.g, J: L }; }
    COUNT.estimated++; const why = !q ? 'null' : q.nu !== c.e.u.length ? 'nu' : [...c.g].filter(([k, y]) => y > FAR && !q.L.has(k)).map(([k]) => k).join('+'); const nu = c.e.u.length, U = new Float64Array(nu * n), gf = new Float64Array(n), J = new Map(); for (const [k, y] of c.g) if (y > FAR) J.set(k, new Float64Array(n)); // (what poseSlopes.js does not know: one-sided differences)
    const keep = best; for (let i = 0; i < n; i++) for (const s of [h, -h]) { const y = Float64Array.from(x); y[i] += s; const p = at(y); if (!p.e || p.e.u.length !== nu) continue; for (let k = 0; k < nu; k++) { const d = (p.e.u[k] - c.e.u[k]) / s; U[k * n + i] = d; gf[i] += 2 * c.e.u[k] * d; } for (const [k, a] of J) if (p.g.has(k)) a[i] = (p.g.get(k) - c.g.get(k)) / s; break; } best = keep;
    return { U, nu, gf, J, why };
  };
  let x = Float64Array.from(v0, (q, i) => q / scale[i]), c = at(x); if (!Number.isFinite(c.f)) return { ok: false, cost: Infinity, v: v0, evals };
  let D = trust, rho = 100, G = slope(x, c), quiet = 0, raised = 0; // rho: price of 1 m (or 100 degrees) too far over a limit, in units of the cost: 1 cm = as much as the whole cost [assumption; raised when a limit stays broken]
  // quadratic model + linearised limits. A limit that is broken may stay so at a price (S-l1-QP: Fletcher 1987; Nocedal & Wright 2006, §18.5): then there is always an answer, also when limits contradict each other, and what can be repaired is
  const step = (lim, B, g) => {
    const list = []; let q = n; for (const [k, a] of G.J) { let l = 0; for (let i = 0; i < n; i++) l += a[i] * a[i]; l = Math.sqrt(l); if (l < 1e-9) continue; const y = lim.get(k) + room(k); if (y / l < -D * Math.sqrt(n)) continue; list.push([a, l, y, y > 0 ? q++ : -1]); }
    const B2 = Array.from({ length: q }, (_, i) => { const o = new Float64Array(q); if (i < n) o.set(B[i]); return o; }), g2 = new Float64Array(q), rows = []; g2.set(g);
    for (const [a, l, y, s] of list) { const r = new Float64Array(q); for (let i = 0; i < n; i++) r[i] = -a[i] / l; if (s >= 0) { r[s] = 1; B2[s][s] = g2[s] = rho * l; const o = new Float64Array(q); o[s] = 1; rows.push({ a: o, b: 0 }); } rows.push({ a: r, b: y / l }); }
    for (let i = 0; i < n; i++) for (const s of [1, -1]) { const a = new Float64Array(q); a[i] = s; rows.push({ a, b: -D }); }
    const r = solveQP(B2, g2, rows); if (!r || !r.d.every(Number.isFinite)) return null; let left = 0; for (const [, l, , s] of list) if (s >= 0) left += Math.max(0, r.d[s]) * l; return { d: r.d.slice(0, n), left };
  };
  for (let it = 0; it < iters && D > 1e-4; it++) {
    COUNT.steps++; const unit = Math.max(1e-3, c.f), { U, nu } = G, B = Array.from({ length: n }, () => new Float64Array(n)), g = Float64Array.from(G.gf, (q) => q / unit); // (in units of the cost itself, so that one setting fits every wall)
    for (let i = 0; i < n; i++) { for (let j = 0; j <= i; j++) { let s = 0; for (let k = 0, o = 0; k < nu; k++, o += n) s += U[o + i] * U[o + j]; B[i][j] = B[j][i] = 2 * s / unit; } B[i][i] += 1e-3; }
    const s = step(c.g, B, g); if (!s) { if (COUNT.log) console.log(it, 'no step', c.f, c.bad, [...G.J].map(([k, a]) => k + ' ' + c.g.get(k)?.toFixed(3) + ' ' + Same.size(a).toExponential(1)).join(', ')); break; }
    const move = (d) => { const y = x.map((q, i) => q + d[i]), q = at(y); return { d, y, q, m: q.f / unit + rho * q.bad }; }, m0 = c.f / unit + rho * c.bad; let r = move(s.d);
    if (!(r.m < m0 - 1e-9) && Number.isFinite(r.q.f) && r.q.bad > c.bad) { // limits are curved: once more with their value at the new point
      const lim = new Map(); for (const [k, a] of G.J) { let y = r.q.g.has(k) ? r.q.g.get(k) : c.g.get(k); for (let i = 0; i < n; i++) y -= a[i] * s.d[i]; lim.set(k, y); } const s2 = step(lim, B, g); if (s2) { const r2 = move(s2.d); if (r2.m < r.m) r = r2; }
    }
    let pred = 0; for (let i = 0; i < n; i++) { pred -= g[i] * s.d[i]; for (let j = 0; j < n; j++) pred -= 0.5 * s.d[i] * B[i][j] * s.d[j]; } const big = Math.max(...s.d.map(Math.abs)), gain = m0 - r.m, hope = pred + rho * (c.bad - s.left);
    if (COUNT.log) { const top = (q) => [...q.g].filter(([, y]) => y > -MARGIN).sort((p, q) => q[1] - p[1]).slice(0, 4).map(([k, y]) => `${k} ${y.toFixed(4)}`).join(', '); console.log(it, 'f', c.f.toFixed(3), 'bad', c.bad.toFixed(4), '→', r.q.f.toFixed(3), r.q.bad.toFixed(4), 'D', D.toFixed(3), 'big', big.toFixed(3), 'rho', rho.toFixed(0), 'gain', gain.toExponential(1), 'hope', hope.toExponential(1), G.why || '', '|', top(r.q)); }
    if (gain > 1e-9 && gain > 1e-3 * hope) { x = r.y; c = r.q; G = slope(x, c); if (gain > 0.7 * hope && big > 0.9 * D) D = Math.min(widest, D * 2); else if (gain < 0.25 * hope) D = Math.max(big / 2, 1e-3); quiet = gain < tol * Math.max(1, m0) ? quiet + 1 : 0; } else { D = Math.min(D, big) * .35; if (hope < tol) quiet = 2; }
    if (quiet >= 2) { if (best || raised >= 2) break; raised++; rho *= 10; quiet = 0; D = Math.max(D, 0.3); } // (still over a limit: is it the price, or is there no way?)
    if (enough && enough(best, it)) break;
  }
  if (!best) return { ok: false, cost: Infinity, v: v0, evals }; return { ok: true, cost: best.cost, v: best.v, evals };
}

// ---- SQP; wall = extra border on one number: { i, side: ±1, at } keeps side·v[i] ≥ side·at ----
export function sqp(problem, v0, { iters = 120, trust = 1.5, tol = 1e-4, wall = null } = {}) {
  const { n, scale } = problem, h = 1e-4; let evals = 0, best = null;
  const at = (x) => {
    evals++; const v = x.map((q, i) => q * scale[i]), e = problem.eval(v, { open: true, light: true }), g = new Map(e.limits);
    if (wall) g.set('valley', wall.side * (wall.at - v[wall.i]) / scale[wall.i]);
    let bad = 0, out = false; for (const q of g.values()) { bad += Math.max(0, q + MARGIN); if (q > 0) out = true; }
    if (!out && e.cost < (best ? best.cost : Infinity)) best = { cost: e.cost, v };
    return { f: e.cost, g, bad };
  };
  const slope = (x, c) => { // one-sided differences; the other side when there is no equilibrium
    const gf = new Array(n).fill(0), J = new Map([...c.g.keys()].map((k) => [k, new Float64Array(n)]));
    for (let i = 0; i < n; i++) {
      let s = h, y = x.slice(); y[i] += s; let q = at(y);
      if (!Number.isFinite(q.f)) { s = -h; y = x.slice(); y[i] += s; q = at(y); if (!Number.isFinite(q.f)) continue; }
      gf[i] = (q.f - c.f) / s; for (const [k, a] of J) if (q.g.has(k)) a[i] = (q.g.get(k) - c.g.get(k)) / s;
    }
    return { gf, J };
  };
  const dt = (a, b) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
  let x = v0.map((q, i) => q / scale[i]), c = at(x); if (!Number.isFinite(c.f)) return { ok: false, cost: Infinity, v: v0, evals };
  let unit = Math.max(1e-3, Math.abs(c.f)); // the cost is measured in units of its own size, so that one setting fits every wall
  const flat = () => x.map((_, i) => Float64Array.from(x, (_q, j) => (i === j ? .2 : 0)));
  let D = trust, rho = 10, small = 0, G = slope(x, c), B = flat();
  const step = (lim) => { // quadratic model + linearised limits; when they contradict each other, ask for only a part of the repair
    for (const ease of [1, .5, .1, 0]) {
      const rows = [];
      for (const [k, a] of G.J) {
        const l = Math.sqrt(dt(a, a)); if (l < 1e-9) continue; const g = lim.get(k) + MARGIN;
        if (g / l < -D * Math.sqrt(n)) continue; // out of reach of this step
        rows.push({ k, l, a: a.map((q) => -q / l), b: (g > 0 ? g * ease : g) / l });
      }
      for (let i = 0; i < n; i++) for (const s of [1, -1]) { const a = new Float64Array(n); a[i] = s; rows.push({ a, b: -D }); }
      const r = solveQP(B, G.gf.map((q) => q / unit), rows); if (r && r.d.every(Number.isFinite)) return { ...r, rows };
    }
    return null;
  };
  for (let it = 0; it < iters && D > 1e-4; it++) {
    const s = step(c.g); if (!s) break;
    const mult = new Map(); s.rows.forEach((r, i) => { if (r.k) { mult.set(r.k, s.u[i] / r.l); rho = Math.max(rho, 1.5 * s.u[i] / r.l); } });
    let d = s.d, y = x.map((q, i) => q + d[i]), q = at(y); const m0 = c.f / unit + rho * c.bad; let m1 = q.f / unit + rho * q.bad;
    if (!(m1 < m0 - 1e-9) && Number.isFinite(q.f) && q.bad > c.bad) { // limits are curved: repair the step with their value at the new point
      const lim = new Map(); for (const [k, a] of G.J) lim.set(k, (q.g.has(k) ? q.g.get(k) : c.g.get(k)) - dt(a, d));
      const s2 = step(lim); if (s2) { const y2 = x.map((p, i) => p + s2.d[i]), q2 = at(y2), m2 = q2.f / unit + rho * q2.bad; if (m2 < m1) { d = s2.d; y = y2; q = q2; m1 = m2; } }
    }
    if (m1 < m0 - 1e-9) {
      const G2 = slope(y, q), yy = new Float64Array(n); // change of the slope of cost + multipliers · limits
      for (let i = 0; i < n; i++) { yy[i] = (G2.gf[i] - G.gf[i]) / unit; for (const [k, u] of mult) if (u && G2.J.has(k)) yy[i] += u * (G2.J.get(k)[i] - G.J.get(k)[i]); }
      const Bs = B.map((r) => dt(r, d)), sBs = dt(d, Bs), sy = dt(d, yy);
      if (sBs > 1e-12) {
        const th = sy >= .2 * sBs ? 1 : .8 * sBs / (sBs - sy), r = yy.map((a, i) => th * a + (1 - th) * Bs[i]), sr = dt(d, r);
        if (sr > 1e-12) B = B.map((row, i) => row.map((a, j) => a - Bs[i] * Bs[j] / sBs + r[i] * r[j] / sr));
      }
      small = m0 - m1 < tol * Math.abs(m0) ? small + 1 : 0; x = y; c = q; G = G2; D = Math.min(3, D * 1.6);
      if (c.f * 2 < unit && unit > 1e-3) { unit = Math.max(1e-3, Math.abs(c.f)); B = flat(); rho = 10; small = 0; } // far below the first cost: what was learned up there is wrong here
      if (small >= 3) break;
    } else D = Math.min(D, Math.max(...d.map(Math.abs))) * .35;
  }
  if (!best) return { ok: false, cost: Infinity, v: v0, evals };
  return { ok: true, cost: best.cost, v: best.v, evals };
}

// ---- one start, one jump: the pieces that can be divided over workers ----
const SET = { first: 250, more: 300, tries: 3, step: .4, far: 6 }; // evaluations of CMA-ES at first / when SQP fails, how often; size of a jump and its cut-off in typical steps [assumption: chosen on the bench]
const ISLAND = { least: 4, most: 12, sure: 4 }; // how many islands at least / at most, and how many must reach the best cost [chosen on measurements of 17 hard stances]
const ROUND = { starts: 24, hops: 5, jumps: 16, tops: 4, same: .01, copy: .003, apart: 2 }; // 24 = every cell of the grid once. same: costs this close count as the same answer; copy: … as the same stance; apart: another stance, in typical steps [assumption]
const rngOf = (seed, k) => makeRng(Math.imul(seed, 0x9E3779B1) ^ Math.imul(k + 1, 0x85EBCA6B));
const turnOf = (problem) => (problem.turn === undefined ? 3 : problem.turn);
export function startOf(problem, seed, k) {
  const B = ROUND.starts, b = Math.floor(k / B), i = k % B, t = turnOf(problem), v = spreadStarts(problem, B, rngOf(seed, 1e6 + b))[i];
  if (t !== null && i % 2) v[t] = ((i * 7 % B) + rngOf(seed, 2e6 + k).u()) / B * 2 * Math.PI - Math.PI;
  return v;
}
export function workOut(problem, seed, k) { // start number k, down to the bottom of its valley → { ok, cost, v, evals }
  let evals = 0, r = null;
  const run = cmaRun((v, o) => { evals++; return problem.eval(v, { ...o, light: true }); }, startOf(problem, seed, k), problem.scale, rngOf(seed, k));
  for (let t = 0; t <= SET.tries; t++) {
    run.go(t ? SET.more : SET.first); r = sqp(problem, run.best.v); evals += r.evals; if (r.ok || run.done) break;
  }
  return r.ok ? { ok: true, cost: r.cost, v: r.v, evals } : { ok: false, cost: run.best.cost, v: run.best.v, evals };
}
export function jumpFrom(problem, seed, k, from, wall = null) { // jump number k from the stance `from` (numbers) → { ok, cost, v, evals }
  const rng = rngOf(seed, 3e6 + k), d = from.map((_, i) => problem.scale[i] * Math.max(-SET.far, Math.min(SET.far, SET.step * Same.tan(Math.PI * (rng.u() - .5))))); let evals = 0;
  for (const t of [1, .6, .35, .2]) { // back towards the stance until there is equilibrium: from there SQP can work
    const v = from.map((x, i) => x + t * d[i]); evals++; if (!Number.isFinite(problem.eval(v, { open: true, light: true }).cost)) continue;
    const r = sqp(problem, v, { wall }); return { ok: r.ok, cost: r.cost, v: r.v, evals: evals + r.evals };
  }
  return { ok: false, cost: Infinity, v: from, evals };
}

// ---- the whole search ----
const byCost = (a, b) => a.cost - b.cost;
function distinct(problem, list, count) { // the first ones (list = cheapest first) that differ: more than ROUND.apart typical steps from each other, and in cost. Equal cost = the
  // same stance: some numbers do nothing (the swivel of an arm in the air), and jumping from four copies of one stance is a waste
  const t = turnOf(problem), full = 2 * Math.PI, out = [];
  const far = (a, b) => Same.size(a.v.map((x, i) => { let d = x - b.v[i]; if (i === t) d -= full * Math.round(d / full); return d / problem.scale[i]; })) > ROUND.apart;
  for (const r of list) if (out.length < count && out.every((q) => far(q, r) && r.cost > q.cost * (1 + ROUND.copy))) out.push(r);
  return out;
}
// Where an island jumps from: the cheapest stance per quarter turn of the pelvis, then the cheapest others that differ. Without this all bases soon face the same way, and
// a stance with the body turned sideways is never reached (keeping the best of every kind: MAP-Elites, Mouret & Clune, arXiv 1504.04909)
function basesOf(problem, list, count) { // list = cheapest first
  const t = turnOf(problem), all = distinct(problem, list, count); if (t === null) return all;
  const side = (r) => ((Math.round(r.v[t] / (Math.PI / 2)) % 4) + 4) % 4, first = [0, 1, 2, 3].map((q) => list.find((r) => side(r) === q)).filter(Boolean).sort(byCost);
  return [...first, ...all.filter((r) => !first.includes(r))].slice(0, count);
}
// The search is cut into TASKS (plain data) that do not need each other, so that they can be done by background workers in any order with the same answer:
//   searchPlan(problem, options)  generator: yields lists of tasks, wants their results in the same order, returns the result of search()
//   searchTask(problem, task)     does one → { ok, cost, v, evals }
//   search(problem, options)      all of it here, one after the other
export const SEARCH_VERSION = 'islands-1'; // raise it when the search gives another answer for the same problem (stored with every saved stance)
function improve(problem, from, wall) { // to the very bottom; never worse than what it started from
  let b = { ok: from.ok, cost: from.cost, v: from.v }, evals = 0;
  for (let k = 0; k < 4; k++) { const r = sqp(problem, b.v, { wall }); evals += r.evals; if (!r.ok || !(r.cost < b.cost)) break; const small = b.cost - r.cost < 1e-4 * b.cost; b = { ok: true, cost: r.cost, v: r.v }; if (small) break; }
  return { ...b, evals };
}
function warmStart(problem, seed, v) { // down from a given stance → also { ok: false } when no allowed stance is near
  let evals = 0; const f = (x, o) => { evals++; return problem.eval(x, { ...o, light: true }); }, e = f(v), r = cmaRun(f, v, problem.scale, makeRng(seed), { sigma: .3 }); r.go(SET.more);
  for (let k = 0; k < SET.tries && !r.best.ok && !r.done; k++) r.go(SET.more);
  let b = e.cost <= r.best.cost ? { cost: e.cost, ok: e.ok, v } : r.best;
  if (!b.ok) { const q = sqp(problem, b.v); evals += q.evals; if (!q.ok) return { ok: false, cost: b.cost, v: b.v, evals }; b = q; }
  const q = improve(problem, { ok: true, cost: b.cost, v: b.v }); return { ...q, evals: evals + q.evals };
}
export function searchTask(problem, t) {
  const wall = t.wall || null; let r;
  if (t.do === 'start') r = workOut(problem, t.seed, t.k);
  else if (t.do === 'jump') r = jumpFrom(problem, t.seed, t.k, t.v);
  else if (t.do === 'improve') r = improve(problem, t.from, wall);
  else if (t.do === 'warm') r = warmStart(problem, t.seed, t.v);
  else { // 'hops': several jumps in a row, each from the best so far
    r = { ...t.from, evals: 0 }; for (let k = 0; k < t.times; k++) { const q = jumpFrom(problem, t.seed, t.k + k, r.v, wall); r = q.ok && q.cost < r.cost ? { ...q, evals: r.evals + q.evals } : { ...r, evals: r.evals + q.evals }; }
  }
  return { ok: r.ok, cost: r.cost, v: Array.from(r.v), evals: r.evals };
}

export function* searchPlan(problem, { seed = 1, sure = ISLAND.sure, starts = ISLAND.least * ROUND.starts, most = Math.max(ISLAND.most * ROUND.starts, starts), warm = null, valleys = true } = {}) {
  let evals = 0; const add = (list) => { for (const r of list) evals += r.evals; return list.map(({ ok, cost, v }) => ({ ok, cost, v })); }, plain = ({ ok, cost, v }) => ({ ok, cost, v });
  let found = [], runs = [], trust = null, sideJumps = 5e5; // found = all allowed stances: [{ ok, cost, v, root }], root = the island it comes from
  const islands = [], size = ROUND.starts; // [{ list: its own allowed stances }]
  const more = function* () { // islands until the best cost has been reached on `sure` of them
    for (;;) {
      found.sort(byCost); const level = found.length ? found[0].cost * (1 + ROUND.same) : 0, n = islands.length, same = islands.filter((I) => I.list.some((s) => s.cost <= level)).length;
      trust = { starts: n * size, allowed: n * size - runs.length, found: same, sure: same >= sure && n * size >= starts }; if (trust.sure || n * size >= most) return;
      const fresh = Array.from({ length: n * size < starts ? Math.ceil(starts / size) - n : 1 }, (_, i) => ({ id: n + i, list: [] })); islands.push(...fresh); // (the first ones side by side)
      const first = add(yield fresh.flatMap((I) => Array.from({ length: size }, (_, i) => ({ do: 'start', seed, k: I.id * size + i })))), keep = (r, I) => { const s = { ...r, root: I.id }; I.list.push(s); found.push(s); };
      first.forEach((r, i) => { const I = fresh[Math.floor(i / size)]; if (r.ok) keep(r, I); else runs.push({ ...r, root: I.id }); });
      for (let h = 0; h < ROUND.hops; h++) { // every island only from its own stances
        const from = fresh.flatMap((I) => { const tops = basesOf(problem, I.list.sort(byCost), ROUND.tops); return tops.length ? Array.from({ length: ROUND.jumps }, (_, i) => ({ I, v: tops[i % tops.length].v, k: (I.id * ROUND.hops + h) * ROUND.jumps + i })) : []; }); if (!from.length) break;
        add(yield from.map((t) => ({ do: 'jump', seed, k: t.k, v: t.v }))).forEach((r, i) => { if (r.ok) keep(r, from[i].I); });
      }
    }
  };
  if (warm) { runs = add(yield [{ do: 'warm', seed, v: Array.from(warm) }]); if (runs[0].ok) found = [runs[0]]; } else yield* more();
  if (!found.length) {
    const b = runs.sort(byCost)[0], broken = [...problem.eval(b.v).limits].filter(([, x]) => x > 0).map(([k]) => k);
    return { v: b.v, cost: b.cost, ok: false, blocked: broken.length ? broken : ['equilibrium'], runs, evals, second: null, trust };
  }
  const deepen = function* (s) { return { ...s, ...add(yield [{ do: 'improve', from: plain(s) }])[0] }; };
  if (!warm) found[0] = yield* deepen(found[0]);
  let top = found[0], second = null;
  if (valleys && problem.valley && !warm) for (let again = 4; again > 0; again--) {
    const { i, gap } = problem.valley; second = null;
    const sides = [1, -1].map((side) => { const wall = { i, side, at: top.v[i] + side * gap }; return { wall, from: distinct(problem, found.filter((r) => side * (r.v[i] - wall.at) >= 0), 3) }; }).filter((s) => s.from.length);
    if (!sides.length) break;
    const low = add(yield sides.flatMap((s) => s.from.map((r) => ({ do: 'improve', from: plain(r), wall: s.wall })))); let k = 0;
    const chains = sides.flatMap((s) => s.from.map((r) => ({ ...low[k++], root: r.root, wall: s.wall })).sort(byCost).slice(0, 2));
    const end = add(yield chains.map((r) => { const t = { do: 'hops', seed, k: sideJumps, times: 4, from: plain(r), wall: r.wall }; sideJumps += 4; return t; }));
    end.forEach((r, c) => { const { wall, root } = chains[c]; if (!second || r.cost < second.cost) second = { v: r.v, cost: r.cost, root, edge: Math.abs(r.v[i] - wall.at) < .02 * gap }; });
    if (second.cost >= top.cost) break;
    const old = top, by = { ok: true, cost: second.cost, v: second.v, root: second.root }; // the other valley turns out cheaper: that is the answer; is it found again often enough?
    found.unshift(by); islands[by.root].list.push(by); yield* more(); found[0] = top = yield* deepen(found[0]); second = { v: old.v, cost: old.cost, edge: false };
  }
  return { v: top.v, cost: top.cost, ok: true, blocked: [], runs: found, evals, second: second && { v: second.v, cost: second.cost, edge: second.edge }, trust };
}
export function search(problem, options) {
  const plan = searchPlan(problem, options);
  for (let q = plan.next(); ; q = plan.next(q.value.map((t) => searchTask(problem, t)))) if (q.done) return q.value;
}
