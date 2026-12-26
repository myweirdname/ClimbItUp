// A sharper length rule: a PROOF that no torso reaches all the holds at once (the rule of moveRules.js only asks for one place of the hip bone inside a ball per limb).
//
//   tooFar(situation) → true only when it is proven that no pose reaches every hold; false = not decided, the body decides
//
// Unknown: the hip bone X, both hip joints, both shoulders (5 points). What every pose obeys, as quadratic conditions q_i(x) ≤ 0 on them:
//   hand      |shoulder − wrist| ≤ upper arm + forearm          foot   |hip joint − contact| ≤ leg + foot (+ the part of the shoe that may stand further)
//   torso     the distances X–hip joints, hip joint–hip joint, shoulder–shoulder are fixed or lie in a range; shoulder–X and shoulder–hip joint lie between the smallest and the largest over all bends of the spine
// Lagrange duality (Boyd & Vandenberghe 2004, ch. 5): for weights λ_i ≥ 0 every pose has Σ λ_i q_i(x) ≤ 0. If the minimum of that sum over ALL x is above 0, there is no pose. The minimum of a quadratic form is one small linear
// system, so the proof is checked by itself; how the weights were found (barrier method, same book ch. 11) does not matter. A lower bound on a distance is −q: allowed as long as the sum stays convex (positive definite matrix).
// A hand on a cut-in hold of an overhang can turn about its edge: the arc of its wrist is divided in pieces, and every piece has to be impossible.
// Collisions, angles and balance are left out: they can only make less possible. So no feasible move is refused.
import * as Same from './sameMath.js';
import { stancePose, GRIP_AT } from './stancePose.js';
import { SHOE } from './thickness.js';
const D = Math.PI / 180, SPINE = { flex: [-45, 75], lat: [-45, 45], rot: [-50, 50] }, STEP = 5, SPARE = 0.01, DEPTH = 6; // the ranges and the spare of 1 cm on top of what the sampling misses: as the length rule of moveRules.js [assumption there]
const P5 = ['X', 'lf', 'rf', 'lh', 'rh'], RANGE = new Map(); // (by what the body is, not by which object: every job brings its own copy)
export function torsoRange(body) { // smallest and largest distance between the five points over all bends of the spine
  const { torso, sex } = body, key = JSON.stringify([torso, sex]); let R = RANGE.get(key); if (R) return R; R = new Map(); const frame = { o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] };
  for (let a = SPINE.flex[0]; a <= SPINE.flex[1]; a += STEP) for (let b = SPINE.lat[0]; b <= SPINE.lat[1]; b += STEP) for (let c = SPINE.rot[0]; c <= SPINE.rot[1]; c += STEP) {
    const P = stancePose({ body, frame, limbs: {} }, [0, 0, 0.3, 0, 0, 0, a * D, b * D, c * D, 0, 0, 0, 0, 0, 0, 0, 0]), at = [P.X, P.hip.lf, P.hip.rf, P.sh.lh, P.sh.rh];
    for (let i = 0; i < 5; i++) for (let j = 0; j < i; j++) { const d = Same.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1], at[i][2] - at[j][2]), k = `${j}-${i}`, r = R.get(k); if (!r) R.set(k, [d, d]); else { r[0] = Math.min(r[0], d); r[1] = Math.max(r[1], d); } }
  }
  for (const r of R.values()) { const s = r[1] - r[0] > 1e-6 ? SPARE : 1e-6; r[0] = Math.max(0, r[0] - s); r[1] += s; } RANGE.set(key, R); return R;
}
export const limbReach = (body, n) => (n[1] === 'h' ? body.arm[n][0] + body.arm[n][1] : body.leg[n][0] + body.leg[n][1] + body.foot + (SHOE[body.key] ? Math.max(...SHOE[body.key].front.map(([x, y]) => Same.hypot(x, y))) : 0)) + 1e-4;
// A hand on a cut-in hold of an overhang turns about the edge (stancePose.js HAND) and its wrist goes along on an arc: one piece of it = a ball round its middle that holds the whole piece
function piece(L, a, b) {
  const t = L.lean * (a + b) / 2, c = Same.cos(t), s = Same.sin(t), up = L.up.map((x, k) => x * c - L.out[k] * s), out = L.out.map((x, k) => x * c + L.up[k] * s);
  return { c: L.p.map((x, k) => x - up[k] * GRIP_AT[0] + out[k] * GRIP_AT[1]), more: 2 * Same.size(GRIP_AT) * Same.sin(L.lean * (b - a) / 4) };
}
// conditions q(x) = xᵀAx − 2 b·x + c ≤ 0 with A 5×5 (the same for the three directions), b 5×3
function conditions({ body, limbs }, arcs = {}) {
  const Q = [], ends = P5.slice(1).filter((n) => limbs[n]).map((n) => ({ n, i: P5.indexOf(n), ...(n[1] === 'h' ? (arcs[n] ? piece(limbs[n], ...arcs[n]) : { c: limbs[n].wrist, more: 0 }) : { c: limbs[n].p, more: 0 }) })), o = ends[0].c;
  for (const { n, i, c, more } of ends) { const r = limbReach(body, n) + more, p = c.map((x, k) => x - o[k]), A = new Float64Array(25), b = new Float64Array(15); A[6 * i] = 1; for (let k = 0; k < 3; k++) b[3 * i + k] = p[k]; Q.push({ A, b, c: Same.sq(p[0]) + Same.sq(p[1]) + Same.sq(p[2]) - r * r, n }); }
  for (const [k, [lo, hi]] of torsoRange(body)) { const [i, j] = k.split('-').map(Number); for (const [s, r] of [[1, hi], [-1, lo]]) { if (!(r > 0)) continue; const A = new Float64Array(25); A[6 * i] = A[6 * j] = s; A[5 * i + j] = A[5 * j + i] = -s; Q.push({ A, b: new Float64Array(15), c: -s * r * r, n: (s > 0 ? '≤' : '≥') + k }); } }
  return Q;
}
function chol(M, n) { const L = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let s = M[i * n + j]; for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k]; if (i === j) { if (!(s > 1e-13)) return null; L[i * n + i] = Math.sqrt(s); } else L[i * n + j] = s / L[j * n + j]; } return L; }
function solve(L, n, b) { const y = b.slice(); for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) y[i] -= L[i * n + k] * y[k]; y[i] /= L[i * n + i]; } for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) y[i] -= L[k * n + i] * y[k]; y[i] /= L[i * n + i]; } return y; }
// the minimum over x of Σ λ_i q_i(x), or null when the sum is not convex
function lowest(Q, w) {
  const M = new Float64Array(25), b = new Float64Array(15); let c = 0; Q.forEach((q, i) => { for (let k = 0; k < 25; k++) M[k] += w[i] * q.A[k]; for (let k = 0; k < 15; k++) b[k] += w[i] * q.b[k]; c += w[i] * q.c; });
  const L = chol(M, 5); if (!L) return null; const x = new Float64Array(15); let g = c; for (let d = 0; d < 3; d++) { const y = solve(L, 5, Float64Array.from({ length: 5 }, (_, i) => b[3 * i + d])); for (let i = 0; i < 5; i++) { x[3 * i + d] = y[i]; g -= b[3 * i + d] * y[i]; } } return { g, x, L };
}
function prove(situation, arcs, rounds) { // → { far: proven, g: the best lower bound (m², weights adding up to 1), w, names }
  const Q = conditions(situation, arcs), m = Q.length; if (Q.length < 2) return { far: false, g: -Infinity };
  let w = Float64Array.from(Q, (q) => (q.n[0] === '≥' ? 0.02 : 1)), mu = 0.1, best = -Infinity, bw = null; { const s = w.reduce((a, b) => a + b, 0); w = w.map((x) => x / s); }
  const value = (v) => { if (v.some((x) => !(x > 0))) return null; const r = lowest(Q, v); if (!r) return null; let s = r.g; for (const x of v) s += mu * Same.log(x); for (let i = 0; i < 5; i++) s += 2 * mu * Same.log(r.L[6 * i]); return { ...r, s }; };
  let r = value(w); if (!r) return { far: false, g: -Infinity };
  for (let it = 0; it < rounds; it++) {
    if (r.g > best) { best = r.g; bw = w.slice(); } if (best > 1e-6) break;
    const inv = []; for (let i = 0; i < 5; i++) { const e = new Float64Array(5); e[i] = 1; inv.push(solve(r.L, 5, e)); }
    const G = new Float64Array(m), grad = [], IA = []; Q.forEach((q, i) => { const d = new Float64Array(15); let v = q.c; for (let a = 0; a < 5; a++) for (let k = 0; k < 3; k++) { let s = 0; for (let b = 0; b < 5; b++) s += q.A[5 * a + b] * r.x[3 * b + k]; v += r.x[3 * a + k] * (s - 2 * q.b[3 * a + k]); d[3 * a + k] = s - q.b[3 * a + k]; } grad.push(d); const T = new Float64Array(25); let tr = 0; for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) { let s = 0; for (let c = 0; c < 5; c++) s += inv[a][c] * q.A[5 * c + b]; T[5 * a + b] = s; if (a === b) tr += s; } IA.push(T); G[i] = v + mu * tr + mu / w[i]; });
    const N = m + 1, K = Array.from({ length: N }, () => new Float64Array(N + 1)); // Newton step with Σ λ = 1 kept
    for (let i = 0; i < m; i++) { for (let j = 0; j <= i; j++) { let s = 0; for (let k = 0; k < 3; k++) for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) s += grad[i][3 * a + k] * inv[a][b] * grad[j][3 * b + k]; let t = 0; for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) t += IA[i][5 * a + b] * IA[j][5 * b + a]; K[i][j] = K[j][i] = s + mu * t; } K[i][i] += mu / (w[i] * w[i]); K[i][m] = K[m][i] = 1; K[i][N] = G[i]; }
    for (let c = 0; c < N; c++) { let p = c; for (let i = c + 1; i < N; i++) if (Math.abs(K[i][c]) > Math.abs(K[p][c])) p = i; [K[c], K[p]] = [K[p], K[c]]; if (Math.abs(K[c][c]) < 1e-14) return { far: false, g: best }; for (let i = 0; i < N; i++) if (i !== c) { const f = K[i][c] / K[c][c]; if (f) for (let k = c; k <= N; k++) K[i][k] -= f * K[c][k]; } }
    const d = Float64Array.from({ length: m }, (_, i) => K[i][N] / K[i][i]); let slope = 0; for (let i = 0; i < m; i++) slope += G[i] * d[i]; let t = 1, n = null; for (; t > 1e-9; t /= 2) { const v = w.map((x, i) => x + t * d[i]); n = value(v); if (n && n.s >= r.s + 0.1 * t * slope) { w = v; break; } n = null; }
    if (n) r = n; if (!n || slope < 0.5 * mu) { if (n && r.g + 2 * mu * (m + 5) < 0) break; /* (close to the middle for this mu, where the gap of the barrier is mu (m + 5): the weights cannot get above 0 any more) */ if (mu < 1e-7) break; mu /= 5; r = value(w); }
  }
  let far = false; if (bw && best > 1e-6) { const c = lowest(Q, bw); far = !!c && c.g > 1e-6 && bw.every((x) => x >= 0); } return { far, g: best, w: bw, names: Q.map((q) => q.n) };
}
// Every turn of the hands has to be impossible: the arcs in pieces, halved where the ball of a piece is too wide to decide
export function proof(situation, { rounds = 60, depth = DEPTH } = {}) {
  const hands = ['lh', 'rh'].filter((n) => situation.limbs[n]?.lean); let count = 0, last = null;
  const all = (arcs, left) => { count++; const r = last = prove(situation, arcs, rounds); if (r.far) return true; if (!left || !hands.length) return false; const n = hands.reduce((p, q) => (situation.limbs[q].lean * (arcs[q][1] - arcs[q][0]) > situation.limbs[p].lean * (arcs[p][1] - arcs[p][0]) + 1e-12 ? q : p)), [a, b] = arcs[n], m = (a + b) / 2; return all({ ...arcs, [n]: [a, m] }, left - 1) && all({ ...arcs, [n]: [m, b] }, left - 1); };
  const far = all(Object.fromEntries(hands.map((n) => [n, [0, 1]])), depth); return { ...last, far, count };
}
export const tooFar = (situation) => ['lh', 'rh', 'lf', 'rf'].filter((n) => situation.limbs[n]).length > 1 && proof(situation).far;
