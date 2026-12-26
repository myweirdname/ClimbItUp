// Step 1: when is every pose of a finished path shown? The tempo from what the movement asks of the muscles. After pathEase.js.
//
//   yield* loadsOf(move, list) → { loads, caps }: per pose what every joint needs (share of its strength): u = u0 + ua · s̈ + ub · ṡ²   (s = the place on the path, in the seconds of `list`), and the highest ṡ that
//                                keeps the speed limits. Asks for its poses in lists, as pathEase.js: TEMPO
//   tempo(move, list, { loads, caps }) → { s, h, T, J, S } for retime
//
// METHOD. Along a path that is fixed, the moment of every joint is a straight line in the speed squared and the acceleration (Verscheure et al. 2009, doi 10.1109/TAC.2009.2028959). The body in motion:
//   fastStatics.js with `acc`. How fast people move by themselves: least effort plus a price for the time it takes (Shadmehr et al. 2016, doi 10.1016/j.cub.2016.05.065; Berret & Jean 2016,
//   doi 10.1523/JNEUROSCI.1921-15.2016). So, with the same effort as everywhere in this body (Σ (moment / strength)² + hands):
//        minimum over s(t) and T of   ∫ ( effort(s, ṡ, s̈) + TAU² · |rate of change of the part that comes from moving|² + PRICE ) dt
//   A muscle does not give its force at once (TAU): that makes the start and the end soft. The speed limits for elbows, knees, back and turning are those of movePath.js RATE; for the hip bone see
//   PACE: 0.35 m/s was measured at the moment a hand lets go (Low 2005), and as a limit it made the body slide at that one speed.
import * as Same from './sameMath.js';
import { evalFrame, stepTime, turnOf, HEAD_RATE, RATE, LIMBS } from './movePath.js';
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
const nearOf = (P) => ({ X: P.X, pelvis: P.pelvis, skull: P.skull, ang: Object.fromEntries(LIMBS.map((n) => [n, { eflex: P.ang[n]?.eflex, kflex: P.ang[n]?.kflex }])) }); // (what stepTime and turnOf read)
export const TEMPO = { // one pose at a time (plain data in and out)
  load(move, { phase, u, v }) { const P = evalFrame(move, phase, u, v, { open: true, light: true, elastic: true }), e = evalFrame(move, phase, u, v, { open: true, light: true }); return { u0: P.u, com: segmentsOf(move.before.body, massPose(P.P)).segs.map((q) => q.com), e: { w: e.w, leg: e.leg, lean: e.lean, P: nearOf(e.P) } }; },
  moving(move, { phase, u, v, u0, c1, c2 }) { const look = (c, size) => { const e = evalFrame(move, phase, u, v, { open: true, light: true, elastic: true, acc: c.map((q) => q.map((y) => y * size)) }); return e.u && u0 && e.u.length === u0.length ? e.u.map((y, m) => (y - u0[m]) / size) : null; }; return [look(c1, STEP_A), look(c2, STEP_B)]; },
};
export function* loadsOf(move, list, rates = PACE) {
  const one = list.filter((f, i) => !i || f.t > list[i - 1].t + 1e-9), got = yield ['load', list.map(({ phase, u, v }) => ({ phase, u, v }))], T = list.at(-1).t, n = Math.round(T / one[1].t), dt = T / n;
  const segs = got.map((q) => q.com), S = segs[0].length;
  // centres of mass at even times (borders fall between), then their first and second derivative along the path
  const even = []; let j = 0; for (let i = 0; i <= n; i++) { const t = Math.min(T, i * dt); while (j < list.length - 2 && list[j + 1].t <= t) j++; const a = list[j], b = list[j + 1], k = b.t > a.t ? Math.min(1, (t - a.t) / (b.t - a.t)) : 1; even.push(segs[j].map((c, s) => c.map((x, d) => x + (segs[j + 1][s][d] - x) * k))); }
  const get = (i, s, d) => (i < 0 ? 2 * even[0][s][d] - even[-i][s][d] : i > n ? 2 * even[n][s][d] - even[2 * n - i][s][d] : even[i][s][d]);
  const W = 2, D1 = even.map((c, i) => c.map((q, s) => q.map((_, d) => (get(i + W, s, d) - get(i - W, s, d)) / (2 * W * dt)))), D2 = even.map((c, i) => c.map((q, s) => q.map((x, d) => (get(i + W, s, d) - 2 * x + get(i - W, s, d)) / Same.sq(W * dt))));
  const C = list.map((f) => { const x = Math.min(n - 1e-9, f.t / dt), a = Math.floor(x), k = x - a; return [D1, D2].map((D) => D[a].map((q, s) => q.map((y, d) => y + (D[a + 1][s][d] - y) * k))); });
  const more = yield ['moving', list.map(({ phase, u, v }, i) => ({ phase, u, v, u0: got[i].u0, c1: C[i][0], c2: C[i][1] }))];
  return { loads: { T, frames: list.map((f, i) => { const u0 = got[i].u0, [ua, ub] = more[i], zero = () => new Array(u0?.length || 0).fill(0); return { t: f.t, phase: f.phase, u0: u0 || [], ua: ua || zero(), ub: ub || zero() }; }) }, caps: capsOf(move, list.map((f, i) => ({ ...f, ...got[i].e })), rates) };
}
// (movePath.js evalFrame passes `acc` on)

const KNOTS = 80; // times at which s is decided [numerical]
// caps: per pose the highest ṡ that keeps the speed limits
function capsOf(move, E, rates) {
  const out = new Array(E.length).fill(Infinity);
  for (let i = 1; i < E.length; i++) { const d = E[i].t - E[i - 1].t; if (d < 1e-9) continue; const need = Math.max(stepTime(E[i - 1], E[i], paceOf(move.room, E[i - 1], E[i]), rates), turnOf(E[i - 1].P.skull, E[i].P.skull) / HEAD_RATE), c = need > 0 ? d / need : Infinity; out[i] = Math.min(out[i], c); out[i - 1] = Math.min(out[i - 1], c); } return out;
}
export function tempo(move, list, { loads, caps, price = PRICE, tau = TAU, knots = KNOTS, log = null }) {
  const F = loads.frames, S = loads.T, N = knots, K = N + 1, M = Math.max(...F.map((f) => f.u0.length));
  // Everything in flat tables: this is computed hundreds of times, one after the other, by one worker. (NaN: a pose with fewer numbers than its neighbour)
  const flat = (key) => { const A = new Float64Array(F.length * M).fill(NaN); F.forEach((f, i) => A.set(f[key], i * M)); return A; }, U0 = flat('u0'), UA = flat('ua'), UB = flat('ub'), size = Int32Array.from(F, (f) => f.u0.length);
  let fa = 0, fb = 0, fk = 0; // the two poses around a place on the path, and how far between them
  const find = (s) => { let a = 0, b = F.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (F[m].t <= s) a = m; else b = m; } fk = 0; if (F[b].t - F[a].t < 1e-9) { fa = fb = a; return; } if (F[a].phase === F[b].phase && (!move.room || size[a] === size[b])) { fa = a; fb = b; fk = Math.max(0, Math.min(1, (s - F[a].t) / (F[b].t - F[a].t))); } else fa = fb = b; };
  const mix = (T, out, o) => { const n = size[fa], a = fa * M, b = fb * M; if (fa === fb) for (let m = 0; m < n; m++) out[o + m] = T[a + m]; else for (let m = 0; m < n; m++) { const x = T[a + m]; out[o + m] = x + (T[b + m] - x) * fk; } return n; };
  const wall = 300; // price of going faster than a cap (per square of the excess share) and of going back [numerical]
  const room = () => ({ J: 0, n: new Int32Array(K), v: new Float64Array(K), w: new Float64Array(K), c: new Float64Array(K), over: new Float64Array(K), under: new Float64Array(K), u0: new Float64Array(K * M), ua: new Float64Array(K * M), ub: new Float64Array(K * M), ud: new Float64Array(K * M) });
  const value = (s, h, R) => { // cost and, per knot, what the linear steps need (in R)
    const { ua, ub, u0, ud } = R; let J = price * N * h;
    for (let i = 0; i <= N; i++) {
      const s0 = i ? s[i - 1] : s[0], s1 = i < N ? s[i + 1] : s[N], v = (s1 - s0) / (2 * h), a = (s1 - 2 * s[i] + s0) / (h * h), o = i * M, p = o - M; find(s[i]); const n = mix(U0, u0, o), c = Math.min(caps[fa], caps[fb]), w = (i && i < N ? 1 : 0.5) * h; mix(UA, ua, o); mix(UB, ub, o); for (let m = 0; m < n; m++) ud[o + m] = ua[o + m] * a + ub[o + m] * v * v;
      let e = 0, r = 0; const like = !i || R.n[i - 1] === n; for (let m = 0; m < n; m++) { e += Same.sq(u0[o + m] + ud[o + m]); if (like) { const d = ud[o + m] - (i ? ud[p + m] : 0); r += d * d; } } if (i === N) for (let m = 0; m < n; m++) r += ud[o + m] * ud[o + m];
      const over = Math.max(0, v / c - 1), under = Math.max(0, -v); J += w * e + tau * tau / h * r + w * wall * (over * over + under * under); R.n[i] = n; R.v[i] = v; R.w[i] = w; R.c[i] = c; R.over[i] = over; R.under[i] = under;
    } R.J = J; return R;
  };
  let now = room(), next = room(); const BAND = 4, WB = BAND + 1, A = new Float64Array(K * WB), L = new Float64Array(K * WB), b = new Float64Array(K), x = new Float64Array(K), du = new Float64Array(K * M * 3), ds = new Float64Array(K * M), P = new Float64Array(M), Q = new Float64Array(M), ks = new Int32Array(6), js = new Float64Array(6); // (A, L: element (i, j) at [i · WB + i − j], the lower half only)
  const put = (n, res, w) => { for (let p = 0; p < n; p++) { const r = ks[p], f = w * js[p]; b[r] -= f * res; for (let q = 0; q < n; q++) { const c = ks[q]; if (c <= r) A[r * WB + r - c] += f * js[q]; } } };
  const solve = (mu) => { // (A with a heavier diagonal, without the two ends that stay) · x = b
    const n = N - 1; for (let i = 0; i < n; i++) { const o = (i + 1) * WB; for (let j = Math.max(0, i - BAND); j <= i; j++) { let s = A[o + i - j]; if (i === j) s = s * (1 + mu) + 1e-9; for (let k = Math.max(0, i - BAND); k < j; k++) s -= L[i * WB + i - k] * L[j * WB + j - k]; L[i * WB + i - j] = i === j ? Math.sqrt(Math.max(s, 1e-14)) : s / L[j * WB]; } }
    for (let i = 0; i < n; i++) { let s = b[i + 1]; for (let k = Math.max(0, i - BAND); k < i; k++) s -= L[i * WB + i - k] * x[k]; x[i] = s / L[i * WB]; } for (let i = n - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k <= Math.min(n - 1, i + BAND); k++) s -= L[k * WB + k - i] * x[k]; x[i] = s / L[i * WB]; }
  };
  const improve = (s, h, rounds) => { // Gauss-Newton with a line search
    value(s, h, now); let mu = 1e-6; const e1 = (S / N) * 1e-3, d0 = -1 / (2 * h), d2 = 1 / (2 * h), a0 = 1 / h / h, a1 = -2 / h / h, near = (i, j) => { const k = i - 1 + j; return k < 0 ? 0 : k > N ? N : k; };
    for (let it = 0; it < rounds; it++) {
      A.fill(0); b.fill(0); const { ua, ub, u0, ud } = now;
      for (let i = 0; i <= N; i++) { // d(ud)/ds of the knots i−1, i, i+1; d(u)/ds
        const n = now.n[i], v = now.v[i], o = i * M, hi = Math.min(S, s[i] + e1), lo = Math.max(0, s[i] - e1), l = hi - lo; find(hi); const n1 = mix(U0, P, 0); find(lo); const like = mix(U0, Q, 0) === n1 && n1 === n;
        for (let m = 0; m < n; m++) { const y = ua[o + m], z = 2 * ub[o + m] * v, q = 3 * (o + m); du[q] = y * a0 + z * d0; du[q + 1] = y * a1 + z * 0; du[q + 2] = y * a0 + z * d2; ds[o + m] = like ? (P[m] - Q[m]) / l : 0; }
      }
      for (let i = 0; i <= N; i++) {
        const n = now.n[i], o = i * M, w = now.w[i], r = tau * tau / h, like = i && now.n[i - 1] === n; for (let j = 0; j < 3; j++) { ks[j] = near(i, j); ks[j + 3] = near(i - 1, j); }
        for (let m = 0; m < n; m++) { const q = 3 * (o + m), p = q - 3 * M, y = ud[o + m]; js[0] = du[q]; js[1] = du[q + 1] + ds[o + m]; js[2] = du[q + 2]; put(3, u0[o + m] + y, w); js[1] = du[q + 1];
          if (!i) put(3, y, r); else if (like) { js[3] = -du[p]; js[4] = -du[p + 1]; js[5] = -du[p + 2]; put(6, y - ud[o - M + m], r); } if (i === N) put(3, y, r); }
        if (now.over[i]) { js[0] = d0 / now.c[i]; js[1] = 0 / now.c[i]; js[2] = d2 / now.c[i]; put(3, now.over[i], w * wall); } if (now.under[i]) { js[0] = -d0; js[1] = -0; js[2] = -d2; put(3, now.under[i], w * wall); }
      }
      let ok = false; for (let t = 0; t < 8 && !ok; t++) {
        solve(mu); const y = s.slice(); for (let i = 1; i < N; i++) y[i] = Math.max(0, Math.min(S, s[i] + x[i - 1])); value(y, h, next);
        if (next.J < now.J) { const gain = now.J - next.J, old = now; s = y; now = next; next = old; mu = Math.max(1e-9, mu / 5); ok = true; if (gain < 1e-6 * now.J) return { s, J: now.J }; } else mu = Math.max(1e-6, mu * 10);
      } if (!ok) break;
    } return { s, J: now.J };
  };
  // the duration: a parabola through three, smaller each time
  const soft = (x) => x * x * x * (10 - 15 * x + 6 * x * x); let s = Float64Array.from({ length: N + 1 }, (_, i) => S * soft(i / N)), T = S * 1.2, best = { ...improve(s, T / N, 40), T }, f = 0.8; const look = (T2) => { const from = [best.s]; const q = improve(from[0].slice(), T2 / N, 25); if (q.J < best.J) { best = { ...q, T: T2 }; return true; } return false; };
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
