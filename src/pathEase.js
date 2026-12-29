// Step 1: takes the snaps out of a finished path, after the search.
//
//   yield* easePath(move, E, { sigma }) → { list, sigma } · E = clocked frames (movePath.js clock); list = the same movement as poses at a fixed rate: [{ phase, u, v, t }], both sides of a phase border present
//
// It asks for all its poses in lists: yield [what, list] → the results of EASE[what](move, item) in the same order. Who runs it does them, alone or divided over workers (pathPlanner.js finished).
//
// WHY. A path may ask for a hip bone further away than a leg is long (up to 23 cm on vert-1-C move 2: it costs nothing). stancePose.js then puts the hip bone back on the edge of the reach: the knee is
// locked (0.2°). Where the path comes back inside the reach it does so with speed, and a straight leg bends with the ROOT of what the hip gives: 6 mm is 14° already. So the knee snaps open, and a
// clock that keeps the speed limits has to stop the whole body for it.
// HOW. Animators ease a limb in and out of the straight position ("soft IK"), at the price of a foot that slips or a bone that stretches. Here hands and feet stay exactly where they are and the hip bone
// gives way: all numbers of the pose, and the bend of every elbow and knee, are smoothed in time (Gauss, width sigma), and then one smooth way of the hip bone is sought on which the nearly straight limbs have that bend.
// The two rest stances stay exactly as they are (the curve is mirrored through its end points). Every pose is judged again; when one is not allowed, sigma goes down.
import * as Same from './sameMath.js';
import { evalFrame, LIMBS, flexOf, touches, frameTol } from './movePath.js';

export const RATE_HZ = 120, SIGMAS = [0.08, 0.06, 0.045, 0.03, 0.02]; // s [assumption: the widest one that is allowed]
const D = Math.PI / 180, STRAIGHT = [35, 60]; // °: a limb straighter than the first decides where the hip bone goes, beyond the second not at all [assumption: 1° of a limb bent 35° is 2.3 mm of the hip]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = (a) => Same.hypot(a[0], a[1], a[2]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// rows of numbers at a fixed step, smoothed; mirrored through both ends, so that the ends stay
export function smoothRows(rows, dt, sigma) {
  const n = rows.length, r = Math.min(n - 1, Math.ceil(3 * sigma / dt)), w = []; let sum = 0; for (let k = -r; k <= r; k++) { const x = Same.exp(-0.5 * Same.sq(k * dt / sigma)); w.push(x); sum += x; }
  const at = (i, j) => (i < 0 ? 2 * rows[0][j] - rows[-i][j] : i >= n ? 2 * rows[n - 1][j] - rows[2 * n - 2 - i][j] : rows[i][j]);
  return rows.map((q, i) => q.map((_, j) => { let s = 0; for (let k = -r; k <= r; k++) s += w[k + r] * at(i + k, j); return s / sum; }));
}
const ends = (P, body, n) => (n[1] === 'h' ? [P.sh[n], P.wr[n], body.arm[n]] : [P.hip[n], P.an[n], body.leg[n]]);
const reachOf = ([a, b], flex) => Math.sqrt(a * a + b * b + 2 * a * b * Same.cos(flex * D)); // length of a limb with this bend

// The poses of a clocked path at a fixed step: { t, phase, u, v } with v = the 17 (20) numbers with the true place of the hip bone
function* sample(move, E) {
  const T = E.at(-1).t, n = Math.max(8, Math.round(T * RATE_HZ)), at = []; let i = 1;
  for (let k = 0; k <= n; k++) { const t = T * k / n; while (i < E.length - 1 && E[i].t < t) i++; const a = E[i - 1], b = E[i], q = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1, same = a.phase === b.phase;
    const u = same ? a.u + (b.u - a.u) * q : b.u, v = same ? a.v.map((x, j) => x + (b.v[j] - x) * q) : b.v; at.push({ t, phase: b.phase, u, v }); }
  const got = yield ['sample', at]; return at.map(({ t, phase, u }, k) => ({ t, phase, u, ...got[k] }));
}

// WHERE THE HIP BONE GOES. Per pose: what the elbows and knees ask of it. A nearly straight limb asks for the length that goes with its smoothed bend, with weight c: from 0 (STRAIGHT[1]) to nearly exact
// (STRAIGHT[0] and straighter; 1/KEPT is left: an arm and a leg stretched in one line would otherwise throw the hip bone sideways for a hair's breadth). No limb gets longer than `full`: straighter than its smoothed bend, as far as that is under LOOSE.
const KEPT = 1e3, HARD = 1e7; // [numerical]
const LOOSE = 10; // °: a limb that just touches 'quite straight' and comes back makes the knee or elbow jump for one frame; in the middle of its way a limb that reaches keeps this much bend [assumption: 10° is 2 mm of an arm]
const soften = (x) => { const y = Math.max(0, Math.min(1, x)); return y * y * (3 - 2 * y); };
function asks(move, phase, u, v, flex, own, air) { // own, air = 0..1: how much the bend of the limb that moves counts, and how far it is from both holds
  const F = move.before.frame, P = evalFrame(move, phase, u, v, { open: true, light: true }).P, from = [0, 1, 2].map((i) => F.o[i] + F.u[i] * v[0] + F.v[i] * v[1] + F.n[i] * v[2]); // (where the numbers ask for it: P has it back within reach already)
  return { from, rows: LIMBS.map((n, k) => { const [root, tip, l] = ends(P, move.before.body, n), mine = n === move.limb, d = sub(tip, root), end = mine && P.lag > 0 ? root.map((x, i) => x + d[i] * (1 + P.lag / len(d))) : tip, s = soften((STRAIGHT[1] - flex[k]) / (STRAIGHT[1] - STRAIGHT[0])) * (mine ? own : 1);
    return { off: sub(sub(root, P.X), end), want: reachOf(l, Math.max(0.25, flex[k])), c: s / (1 - s + 1 / KEPT), full: reachOf(l, Math.max(0.2, Math.min(LOOSE, flex[k]), mine ? LOOSE * air : 0)) }; }) }; // (shoulder and hip joint move along with the hip bone, hands and feet stay)
}
const pull = ({ off, want, c, full }, X, M, b) => { const d = [X[0] + off[0], X[1] + off[1], X[2] + off[2]], L = len(d), h = L > full ? HARD : 0; if (!c && !h) return; const f = c * (want - L) + h * (full - L); for (let i = 0; i < 3; i++) { b[i] += d[i] / L * f; for (let j = 0; j < 3; j++) M[i][j] += (c + h) * d[i] * d[j] / L / L; } };
// All poses together: x = how far the hip bone leaves its smoothed place, minimum Σ |x|² + sigma⁴ |x″|² + Σ c (length − wanted length)². So what a limb asks is spread over the time around it.
function hipWay(A, dt, sigma) {
  const n = A.length, X = A.map((q) => q.from.slice()), k = Same.sq(Same.sq(sigma / dt)), N = 3 * n, B = 9; for (let it = 0; it < 15; it++) {
    const H = Array.from({ length: N }, () => new Float64Array(B)), g = new Float64Array(N), add = (i, j, x) => { if (j <= i) H[i][i - j] += x; }; // H[i][m] = element (i, i − m)
    for (let i = 0; i < n; i++) { const M = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], b = sub(A[i].from, X[i]); for (const r of A[i].rows) pull(r, X[i], M, b); if (!i || i === n - 1) for (let d = 0; d < 3; d++) M[d][d] += 1e12; for (let d = 0; d < 3; d++) { g[3 * i + d] += b[d]; for (let e = 0; e < 3; e++) add(3 * i + d, 3 * i + e, M[d][e]); } }
    for (let i = 1; i < n - 1; i++) for (let d = 0; d < 3; d++) { const w = [1, -2, 1], y = w.reduce((s, q, m) => s + q * (X[i - 1 + m][d] - A[i - 1 + m].from[d]), 0); for (let p = 0; p < 3; p++) { g[3 * (i - 1 + p) + d] -= k * w[p] * y; for (let q = 0; q < 3; q++) add(3 * (i - 1 + p) + d, 3 * (i - 1 + q) + d, k * w[p] * w[q]); } }
    for (let i = 0; i < N; i++) { for (let m = Math.min(i, B - 1); m >= 0; m--) { const j = i - m; let s = H[i][m]; for (let q = Math.max(0, i - B + 1, j - B + 1); q < j; q++) s -= H[i][i - q] * H[j][j - q]; H[i][m] = m ? s / H[j][0] : Math.sqrt(Math.max(s, 1e-12)); } let s = g[i]; for (let m = 1; m < B && m <= i; m++) s -= H[i][m] * g[i - m]; g[i] = s / H[i][0]; }
    for (let i = N - 1; i >= 0; i--) { let s = g[i]; for (let m = 1; m < B && i + m < N; m++) s -= H[i + m][m] * g[i + m]; g[i] = s / H[i][0]; }
    let size = 0; for (const y of g) size = Math.max(size, Math.abs(y)); const f = Math.min(1, 0.05 / (size || 1)); for (let i = 0; i < n; i++) for (let d = 0; d < 3; d++) X[i][d] += f * g[3 * i + d]; if (size < 1e-7) break;
  } return X;
}
const rest = (v, w) => (Same.hypot(v[0] - w[0], v[1] - w[1], v[2] - w[2]) < 0.05 ? Array.from(v) : w.slice()); // the stance at rest with its own numbers (they may ask for the hip bone 1–2 cm beyond the reach; the place it gets is the same)
const setHip = (move, v, X) => { const F = move.before.frame, d = sub(X, F.o), w = v.slice(); w[0] = dot(d, F.u); w[1] = dot(d, F.v); w[2] = dot(d, F.n); return w; };
// One pose by itself (for wayBack: what is left of a change after the straight limbs have had their say)
function placeHip(move, { from, rows }, v) { let X = from.slice(); for (let it = 0; it < 20; it++) { const M = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], b = sub(from, X); for (const r of rows) pull(r, X, M, b); const x = solve3(M, b), size = len(x), k = Math.min(1, 0.03 / (size || 1)); if (size < 1e-8) break; X = X.map((y, i) => y + k * x[i]); } return setHip(move, v, X); }
function solve3(M, b) { const c = (i, j) => M[(i + 1) % 3][(j + 1) % 3] * M[(i + 2) % 3][(j + 2) % 3] - M[(i + 1) % 3][(j + 2) % 3] * M[(i + 2) % 3][(j + 1) % 3], det = M[0][0] * c(0, 0) + M[0][1] * c(0, 1) + M[0][2] * c(0, 2); return [0, 1, 2].map((j) => (b[0] * c(0, j) + b[1] * c(1, j) + b[2] * c(2, j)) / det); }

const SPARE = 1e-4; // m, ° / 100: a little stricter than the final check: between two of these poses the game draws a straight line, which strays 0.03 mm from the way itself [measured, pathSQP.js CLOSE]
const tolOf = (k) => (k === 'equilibrium' ? 0 : / hold \d+$/.test(k) ? frameTol(k) : frameTol(k) - SPARE);
export function broken(move, f) { // what is wrong with this pose: [name, excess] or null
  const e = evalFrame(move, f.phase, f.u, f.v, { open: true, light: true }); if (!Number.isFinite(e.cost)) return ['equilibrium', 1]; if (f.phase === 1 && (move.how === 'hold' || touches(move, f.u)) && (e.P.lag || 0) > 1e-4) return ['limb behind', e.P.lag];
  let w = null; for (const [k, x] of e.limits) if (!(x <= tolOf(k)) && (!w || x > w[1])) w = [k, x]; return w;
}
// The smallest change of the numbers (typical steps) that brings a pose back inside the limits it breaks, with ROOM to spare
const ROOM = 2e-4, H = 1e-3, NEAR = 0.02; // NEAR: limits that are not broken but this close take part too: otherwise the way out of a hold leads into the wall, and back again in the next round [numerical]
function wayBack(move, f, why) { // why = 'equilibrium': then also how far out of balance (fastStatics.js, elastic), which has a slope; yes or no has none
  const n = move.n, flex = LIMBS.map((l) => flexOf(evalFrame(move, f.phase, f.u, f.v, { open: true, light: true }).P, l)), at = (v) => evalFrame(move, f.phase, f.u, placeHip(move, asks(move, f.phase, f.u, v, flex, f.own, f.air), v), { open: true, light: true, elastic: why === 'equilibrium' }).limits, v0 = Array.from(f.v), L = at(v0), over = ([k, x]) => x > tolOf(k) - (/ hold \d+$/.test(k) ? 1e-6 : 0), near = [...L].filter(([, x]) => Number.isFinite(x)), bad = near.filter(over); if (!bad.length) return null; bad.push(...near.filter((q) => !over(q) && q[1] > tolOf(q[0]) - NEAR && q[0] !== 'equilibrium'));
  const G = bad.map(() => new Float64Array(n)); for (let j = 0; j < n; j++) { const v = v0.slice(); v[j] += H * move.scale[j]; const M = at(v); bad.forEach(([k, x], i) => { const y = (M.get(k) ?? x) - x; G[i][j] = Number.isFinite(y) ? y / H : 0; }); }
  const d = new Float64Array(n); for (let r = 0; r < 30; r++) for (let i = 0; i < bad.length; i++) { let s = bad[i][1] - tolOf(bad[i][0]) + ROOM, g = 1e-9; for (let j = 0; j < n; j++) { s += G[i][j] * d[j]; g += Same.sq(G[i][j]); } if (s > 0) for (let j = 0; j < n; j++) d[j] -= s / g * G[i][j]; }
  return Array.from(d, (x, j) => Math.max(-0.5, Math.min(0.5, x)) * move.scale[j]);
}
export const EASE = { // the poses it asks for, one at a time (plain data in and out)
  sample(move, { phase, u, v }) { const e = evalFrame(move, phase, u, v, { open: true, light: true }); return { w: setHip(move, v, e.P.X), flex: LIMBS.map((l) => flexOf(e.P, l)) }; },
  asks: (move, { phase, u, v, flex, own, air }) => asks(move, phase, u, v, flex, own, air),
  broken: (move, f) => broken(move, f),
  back: (move, { why, ...f }) => wayBack(move, f, why),
};
const BACK = 16, OVER = 1.3, MORE = 1.15; // rounds of putting poses back, how much too far, and how that grows per round (what is spread and smoothed arrives smaller) [numerical]
export function* easePath(move, E, { sigmas = SIGMAS, log = null, keep = false, always = false } = {}) {
  const S = yield* sample(move, E), dt = S[1].t - S[0].t, tR = E.find((f) => f.phase === 1)?.t ?? 0, tG = E.find((f) => f.phase === 2)?.t ?? E.at(-1).t, end = E.at(-1), N = move.n;
  for (const sigma of sigmas) {
    const V = smoothRows(S.map((q) => [...q.w, ...q.flex]), dt, sigma), n = V.length; let list, bad, worst, before = Infinity;
    // The bend of the limb that moves says nothing about the hip bone around letting go and grabbing: smoothed, it already bends while the foot still stands, and the hip bone would have to make up for it
    const ownOf = (phase, t) => (phase === 1 ? 0 : soften((phase === 0 ? tR - t : t - tG) / (3 * sigma))), airOf = (phase, t) => (phase === 1 ? soften(Math.min(t - tR, tG - t) / (2 * sigma)) : 0);
    // how far the limb is on its way, smoothed over its own phase: elbow and hand have to go together
    const way = S.map((q) => q.u); for (const p of [0, 1, 2]) { const i0 = S.findIndex((q) => q.phase === p), k = S.filter((q) => q.phase === p).length; if (k < 3) continue; const a = p === 1 ? tR : p === 2 ? tG : 0, b = p === 0 ? tR : p === 1 ? tG : end.t, m = Math.max(2, Math.round((b - a) / dt)), h = (b - a) / m, u0 = (t) => { let j = 1; while (j < E.length - 1 && (E[j].phase < p || (E[j].phase === p && E[j].t < t))) j++; const A = E[j - 1], B = E[j]; return A.phase === p && B.phase === p && B.t > A.t ? A.u + (B.u - A.u) * Math.max(0, Math.min(1, (t - A.t) / (B.t - A.t))) : B.phase === p ? B.u : 1; };
      const R = smoothRows(Array.from({ length: m + 1 }, (_, j) => [j === 0 ? 0 : j === m ? 1 : u0(a + j * h)]), h, sigma); for (let i = i0; i < i0 + k; i++) { const x = Math.max(0, Math.min(m - 1e-9, (S[i].t - a) / h)), j = Math.floor(x); way[i] = Math.max(0, Math.min(1, R[j][0] + (R[j + 1][0] - R[j][0]) * (x - j))); } }
    for (let round = 0; round <= BACK; round++) {
      list = [];
      const X = hipWay(yield ['asks', S.map((q, i) => ({ phase: q.phase, u: way[i], v: V[i].slice(0, N), flex: V[i].slice(N), own: ownOf(q.phase, q.t), air: airOf(q.phase, q.t) }))], dt, sigma), W = V.map((q, i) => setHip(move, q.slice(0, N), X[i]));
      const put = (phase, u, v, t, i) => list.push({ phase, u, v, t, i, own: ownOf(phase, t), air: airOf(phase, t) });
      const mix = (t) => { const x = Math.max(0, Math.min(n - 1, t / dt)), i = Math.min(n - 2, Math.floor(x)), k = x - i; return W[i].map((y, j) => y + (W[i + 1][j] - y) * k); };
      S.forEach((q, i) => { // (at a phase border: the same pose once in each phase)
        const last = S[i - 1]; if (last && last.phase !== q.phase) for (let p = last.phase; p < q.phase; p++) { const t = p === 0 ? tR : tG, y = mix(t); put(p, 1, y, t, i); put(p + 1, 0, y, t, i); }
        if (i === 0) list.push({ phase: q.phase, u: q.u, v: rest(E[0].v, S[0].w), t: 0 }); else if (i === n - 1) list.push({ phase: end.phase, u: end.u, v: rest(end.v, S[n - 1].w), t: end.t }); else put(q.phase, way[i], W[i], q.t, i);
      });
      bad = 0; worst = null; const back = S.map(() => null), say = [], wrong = yield ['broken', list.map(({ phase, u, v }) => ({ phase, u, v }))]; for (const [k, f] of list.entries()) { const w = wrong[k]; if (!w) continue; bad++; if (!worst || w[1] > worst[1]) worst = [...w, f.phase, f.u, f.t]; if (f.i !== undefined) say.push([w, f]); }
      const every = Math.max(1, Math.floor(sigma / dt / 3)); // (neighbours need nearly the same change: of every few the worst one)
      if (!bad || round === BACK || (round >= 6 && round % 3 === 0 && worst[1] > 0.8 * before)) break;
      const worse = []; for (let k = 0; k < say.length; k += every) worse.push(say.slice(k, k + every).reduce((a, b) => (b[0][1] > a[0][1] ? b : a)));
      (yield ['back', worse.map(([w, { phase, u, v, own, air }]) => ({ phase, u, v, own, air, why: w[0] }))]).forEach((d, k) => { const { i } = worse[k][1], o = back[i]; if (d) back[i] = o ? o.map((x, j) => (Math.abs(x) > Math.abs(d[j]) ? x : d[j])) : d; });
      if (round % 3 === 0) before = worst[1];
      // put back smoothly: every change is spread over its neighbours with the same width; the sum of smooth changes is smooth
      const add = V.map(() => new Float64Array(N)), r = Math.ceil(3 * sigma / dt), top = V.map(() => new Float64Array(N)); back.forEach((d, i) => { if (d) for (let k = Math.max(1, i - r); k <= Math.min(n - 2, i + r); k++) { const g = Same.exp(-0.5 * Same.sq((k - i) * dt / sigma)) * Math.min(1, 1.5 * dt * Math.min(k, n - 1 - k) / sigma); for (let j = 0; j < N; j++) if (Math.abs(g * d[j]) > Math.abs(top[k][j])) top[k][j] = g * d[j]; } });
      const soft = smoothRows(top.map((q) => Array.from(q)), dt, sigma / 2); soft.forEach((q, i) => q.forEach((x, j) => { V[i][j] += OVER * Same.pow(MORE, round) * x; }));
    }
    log?.(sigma, bad, list.length, worst); if (!bad || always) return { list: keep ? list : list.map(({ i, own, air, ...f }) => f), sigma };
  }
  return { list: null, sigma: 0 };
}
