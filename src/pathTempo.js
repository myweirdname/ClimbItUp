// Step 1: when is every pose of a finished path shown? The tempo from what the movement asks of the muscles. After pathEase.js.
//
//   loadsOf(move, list)        → per pose what every joint needs (share of its strength): u = u0 + ua · s̈ + ub · ṡ²   (s = the place on the path, in the seconds of `list`)
//   tempo(move, list, options) → { list with new times, T, effort, … }
//
// METHOD. Along a path that is fixed, the moment of every joint is a straight line in the speed squared and the acceleration (Verscheure et al. 2009, doi 10.1109/TAC.2009.2028959). The body in motion:
//   fastStatics.js with `acc`. How fast people move by themselves: least effort plus a price for the time it takes (Shadmehr et al. 2016, doi 10.1016/j.cub.2016.05.065; Berret & Jean 2016,
//   doi 10.1523/JNEUROSCI.1921-15.2016). So, with the same effort as everywhere in this body (Σ (moment / strength)² + hands):
//        minimum over s(t) and T of   ∫ ( effort(s, ṡ, s̈) + TAU² · |rate of change of the part that comes from moving|² + PRICE ) dt
//   A muscle does not give its force at once (TAU): that makes the start and the end soft. The speed limits for elbows, knees, back and turning are those of movePath.js RATE; for the hip bone see
//   PACE: 0.35 m/s was measured at the moment a hand lets go (Low 2005), and as a limit it made the body slide at that one speed.
import { evalFrame, stepTime, turnOf, HEAD_RATE, RATE } from './movePath.js';
import { massPose } from './stancePose.js';
import { segmentsOf } from './body/mass.js';
import { paceOf } from './makeRoom.js';

export const TAU = 0.05;   // s: how slowly a muscle lets go (0.015 to switch on, 0.050 to switch off: Thelen 2003, doi 10.1115/1.1531112); the slower one for both [assumption]
export const PRICE = 1.0;  // effort per second that a second is worth: the one free number. 8 moves of vert-1: a hand is off the wall for 0.52 s (Low 2005: 0.47), its highest acceleration is 20 m/s² (16–19 ± 5),
                           // the hip bone goes 0.26 m/s on average (centre of mass, Sibella 2007: 0.20 ± 0.12). Not sensitive: twice the price makes a move 3 % shorter, no price 15 % longer
// The top speed of the hip bone is a peak, passed once: average + one spread of measured climbing (0.20 + 0.12 m/s, Sibella 2007) × 1.875, peak over average of a smooth movement (minimum jerk, Flash & Hogan
// 1985, doi 10.1523/JNEUROSCI.05-07-01688.1985)
export const PACE = { ...RATE, hip: 0.60 };
const STEP_A = 0.5, STEP_B = 0.5; // sizes of the differences (s̈, ṡ²) [numerical]

const at = (A, i, k) => A[i] + (A[i + 1] - A[i]) * k;
// list: poses at a fixed step (pathEase.js); the second pose at a phase border has the same time as the first
export function loadsOf(move, list) {
  const one = list.filter((f, i) => !i || f.t > list[i - 1].t + 1e-9), P = list.map((f) => evalFrame(move, f.phase, f.u, f.v, { open: true, light: true, elastic: true })), T = list.at(-1).t, n = Math.round(T / one[1].t), dt = T / n;
  const segs = list.map((f, i) => segmentsOf(move.before.body, massPose(P[i].P)).segs.map((q) => q.com)), S = segs[0].length;
  // centres of mass at even times (borders fall between), then their first and second derivative along the path
  const even = []; let j = 0; for (let i = 0; i <= n; i++) { const t = Math.min(T, i * dt); while (j < list.length - 2 && list[j + 1].t <= t) j++; const a = list[j], b = list[j + 1], k = b.t > a.t ? Math.min(1, (t - a.t) / (b.t - a.t)) : 1; even.push(segs[j].map((c, s) => c.map((x, d) => x + (segs[j + 1][s][d] - x) * k))); }
  const get = (i, s, d) => (i < 0 ? 2 * even[0][s][d] - even[-i][s][d] : i > n ? 2 * even[n][s][d] - even[2 * n - i][s][d] : even[i][s][d]);
  const W = 2, D1 = even.map((c, i) => c.map((q, s) => q.map((_, d) => (get(i + W, s, d) - get(i - W, s, d)) / (2 * W * dt)))), D2 = even.map((c, i) => c.map((q, s) => q.map((x, d) => (get(i + W, s, d) - 2 * x + get(i - W, s, d)) / (W * dt) ** 2)));
  return { move, T, dt, S, frames: list.map((f, i) => {
    const x = Math.min(n - 1e-9, f.t / dt), a = Math.floor(x), k = x - a, c1 = D1[a].map((q, s) => q.map((y, d) => y + (D1[a + 1][s][d] - y) * k)), c2 = D2[a].map((q, s) => q.map((y, d) => y + (D2[a + 1][s][d] - y) * k)), u0 = P[i].u;
    const look = (c, size) => { const e = evalFrame(move, f.phase, f.u, f.v, { open: true, light: true, elastic: true, acc: c.map((q) => q.map((y) => y * size)) }); return e.u && u0 && e.u.length === u0.length ? e.u.map((y, m) => (y - u0[m]) / size) : null; };
    const ua = look(c1, STEP_A), ub = look(c2, STEP_B), zero = () => new Array(u0?.length || 0).fill(0); return { t: f.t, phase: f.phase, u0: u0 || [], ua: ua || zero(), ub: ub || zero(), still: !ua || !ub, c1, c2 };
  }) };
}
// (movePath.js evalFrame passes `acc` on)

function solve(A, b, band) { // symmetric positive, banded
  const n = b.length, L = A, x = b.slice(); for (let i = 0; i < n; i++) for (let j = Math.max(0, i - band); j <= i; j++) { let s = L[i][j]; for (let k = Math.max(0, i - band); k < j; k++) s -= L[i][k] * L[j][k]; L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-14)) : s / L[j][j]; }
  for (let i = 0; i < n; i++) { for (let k = Math.max(0, i - band); k < i; k++) x[i] -= L[i][k] * x[k]; x[i] /= L[i][i]; } for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k <= Math.min(n - 1, i + band); k++) x[i] -= L[k][i] * x[k]; x[i] /= L[i][i]; } return x;
}
const KNOTS = 80; // times at which s is decided [numerical]
// caps: per pose the highest ṡ that keeps the speed limits
export function capsOf(move, list, rates = PACE) {
  const E = list.map((f) => ({ ...f, ...evalFrame(move, f.phase, f.u, f.v, { open: true, light: true }) })), out = new Array(list.length).fill(Infinity);
  for (let i = 1; i < E.length; i++) { const d = E[i].t - E[i - 1].t; if (d < 1e-9) continue; const need = Math.max(stepTime(E[i - 1], E[i], paceOf(move.room, E[i - 1], E[i]), rates), turnOf(E[i - 1].P.skull, E[i].P.skull) / HEAD_RATE), c = need > 0 ? d / need : Infinity; out[i] = Math.min(out[i], c); out[i - 1] = Math.min(out[i - 1], c); } return out;
}
export function tempo(move, list, { price = PRICE, tau = TAU, loads = loadsOf(move, list), caps = capsOf(move, list), knots = KNOTS, log = null } = {}) {
  const F = loads.frames, S = loads.T, N = knots, M = Math.max(...F.map((f) => f.u0.length));
  const find = (s) => { let a = 0, b = F.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (F[m].t <= s) a = m; else b = m; } if (F[b].t - F[a].t < 1e-9) return [a, a, 0]; return F[a].phase === F[b].phase && (!move.room || F[a].u0.length === F[b].u0.length) ? [a, b, Math.max(0, Math.min(1, (s - F[a].t) / (F[b].t - F[a].t)))] : [b, b, 0]; };
  const mix = (s, key) => { const [a, b, k] = find(s), x = F[a][key], y = F[b][key]; return a === b ? x : x.map((q, i) => q + (y[i] - q) * k); };
  const cap = (s) => { const [a, b, k] = find(s); return Math.min(caps[a], caps[b]); };
  const wall = 300; // price of going faster than a cap (per square of the excess share) and of going back [numerical]
  const value = (s, h) => { // cost and, per knot, what the linear steps need
    let J = price * N * h; const R = []; let last = null; const g = (i) => (i < 0 ? s[0] : i > N ? s[N] : s[i]);
    for (let i = 0; i <= N; i++) {
      const v = (g(i + 1) - g(i - 1)) / (2 * h), a = (g(i + 1) - 2 * s[i] + g(i - 1)) / (h * h), u0 = mix(s[i], 'u0'), ua = mix(s[i], 'ua'), ub = mix(s[i], 'ub'), ud = u0.map((_, m) => ua[m] * a + ub[m] * v * v), w = (i && i < N ? 1 : 0.5) * h;
      let e = 0, r = 0; for (let m = 0; m < u0.length; m++) { e += (u0[m] + ud[m]) ** 2; const d = ud[m] - (last ? last.ud[m] ?? 0 : 0); if (!last || last.ud.length === ud.length) r += d * d; } if (i === N) for (const x of ud) r += x * x;
      const c = cap(s[i]), over = Math.max(0, v / c - 1), under = Math.max(0, -v); J += w * e + tau * tau / h * r + w * wall * (over * over + under * under); R.push(last = { v, a, u0, ua, ub, ud, w, c, over, under });
    } return { J, R };
  };
  const improve = (s, h, rounds) => { // Gauss-Newton with a line search
    let now = value(s, h), mu = 1e-6; const e1 = (S / N) * 1e-3;
    for (let it = 0; it < rounds; it++) {
      const A = Array.from({ length: N + 1 }, () => new Float64Array(N + 1)), b = new Float64Array(N + 1), rows = now.R.map((r, i) => { // d(ud)/ds of the knots i−1, i, i+1; d(u)/ds
        const p = mix(Math.min(S, s[i] + e1), 'u0'), q = mix(Math.max(0, s[i] - e1), 'u0'), l = Math.min(S, s[i] + e1) - Math.max(0, s[i] - e1), k = [i - 1, i, i + 1].map((x) => Math.max(0, Math.min(N, x))), dv = [-1 / (2 * h), 0, 1 / (2 * h)], da = [1 / h / h, -2 / h / h, 1 / h / h];
        return { k, du: dv.map((x, j) => r.ua.map((y, m) => y * da[j] + 2 * r.ub[m] * r.v * x)), ds: r.u0.map((_, m) => (p.length === q.length && p.length === r.u0.length ? (p[m] - q[m]) / l : 0)), dv };
      });
      const put = (ks, js, res, w) => { for (let x = 0; x < ks.length; x++) { b[ks[x]] -= w * js[x] * res; for (let y = 0; y < ks.length; y++) A[ks[x]][ks[y]] += w * js[x] * js[y]; } };
      now.R.forEach((r, i) => {
        const q = rows[i], p = rows[i - 1], o = now.R[i - 1]; for (let m = 0; m < r.u0.length; m++) { put(q.k, [q.du[0][m], q.du[1][m] + q.ds[m], q.du[2][m]], r.u0[m] + r.ud[m], r.w);
          const w = tau * tau / h; if (!o) put(q.k, [q.du[0][m], q.du[1][m], q.du[2][m]], r.ud[m], w); else if (o.ud.length === r.ud.length) put([...q.k, ...p.k], [q.du[0][m], q.du[1][m], q.du[2][m], -p.du[0][m], -p.du[1][m], -p.du[2][m]], r.ud[m] - o.ud[m], w); if (i === N) put(q.k, [q.du[0][m], q.du[1][m], q.du[2][m]], r.ud[m], w); }
        if (r.over) put(q.k, q.dv.map((x) => x / r.c), r.over, r.w * wall); if (r.under) put(q.k, q.dv.map((x) => -x), r.under, r.w * wall);
      });
      let ok = false; for (let t = 0; t < 8 && !ok; t++) {
        const H = A.slice(1, N).map((r, i) => { const q = r.slice(1, N); q[i] = q[i] * (1 + mu) + 1e-9; return q; }), d = solve(H, Array.from(b.slice(1, N)), 4), y = s.slice(); let f = 1; for (let i = 1; i < N; i++) y[i] = Math.max(0, Math.min(S, s[i] + d[i - 1])); const next = value(y, h);
        if (next.J < now.J) { const gain = now.J - next.J; s = y; now = next; mu = Math.max(1e-9, mu / 5); ok = true; if (gain < 1e-6 * now.J) return { s, ...now }; } else mu = Math.max(1e-6, mu * 10);
      } if (!ok) break;
    } return { s, ...now };
  };
  // the duration: a parabola through three, smaller each time
  const soft = (x) => x * x * x * (10 - 15 * x + 6 * x * x); let s = Array.from({ length: N + 1 }, (_, i) => S * soft(i / N)), T = S * 1.2, best = { ...improve(s, T / N, 40), T }, f = 0.8; const look = (T2) => { const from = [best.s]; const q = improve(from[0].slice(), T2 / N, 25); if (q.J < best.J) { best = { ...q, T: T2 }; return true; } return false; };
  // standing still at the ends: squeezing the whole movement never takes that away, cutting it off does
  const cut = () => { const h = best.T / N, e = 2e-3 * S; let a = 0, b = N; while (a < N - 1 && best.s[a + 1] < e) a++; while (b > a + 1 && best.s[b - 1] > S - e) b--; a = Math.max(0, a - 1); b = Math.min(N, b + 1); if (b - a > N - 3) return false;
    const y = best.s.map((_, i) => { const x = a + (b - a) * i / N, j = Math.min(N - 1, Math.floor(x)); return best.s[j] + (best.s[j + 1] - best.s[j]) * (x - j); }); y[0] = 0; y[N] = S; const T2 = (b - a) * h, q = improve(y, T2 / N, 25); if (q.J >= best.J) return false; best = { ...q, T: T2 }; return true; };
  for (let k = 0; k < 24 && f < 0.995; k++) { if (cut() || look(best.T * f) || look(best.T / f)) continue; f = Math.sqrt(f); }
  log?.(best); return { ...best, h: best.T / N, S };
}
// the poses of the list with their new times: s(t) turned round
export function retime(list, { s, h, T }) {
  const N = s.length - 1, sm = s.slice(); for (let i = 1; i <= N; i++) sm[i] = Math.max(sm[i], sm[i - 1]); // cubic between the knots (Hermite, central slopes)
  const sl = sm.map((_, i) => (i && i < N ? (sm[i + 1] - sm[i - 1]) / 2 : 0)), at = (x) => { const i = Math.min(N - 1, Math.floor(x)), k = x - i, a = sm[i], b = sm[i + 1], k2 = k * k, k3 = k2 * k; return (2 * k3 - 3 * k2 + 1) * a + (k3 - 2 * k2 + k) * sl[i] + (3 * k2 - 2 * k3) * b + (k3 - k2) * sl[i + 1]; };
  let prev = 0; return list.map((f, i) => { if (!i) return { ...f, t: 0 }; if (i === list.length - 1) return { ...f, t: T }; let lo = prev, hi = N; for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (at(m) < f.t) lo = m; else hi = m; } prev = lo; return { ...f, t: lo * h }; });
}
