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
import { Q, claim } from './workKernel.js';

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
  const m = 3 * S, laid = new Float64Array(list.length * m); segs.forEach((q, i) => q.forEach((c, s) => laid.set(c, i * m + 3 * s))); // (all flat: pose by pose, segment by segment, x y z)
  const even = new Float64Array((n + 1) * m); let j = 0; for (let i = 0; i <= n; i++) { const t = Math.min(T, i * dt); while (j < list.length - 2 && list[j + 1].t <= t) j++; const a = list[j], b = list[j + 1], k = b.t > a.t ? Math.min(1, (t - a.t) / (b.t - a.t)) : 1, o = j * m; for (let d = 0; d < m; d++) { const x = laid[o + d]; even[i * m + d] = x + (laid[o + m + d] - x) * k; } }
  const get = (i, d) => (i < 0 ? 2 * even[d] - even[-i * m + d] : i > n ? 2 * even[n * m + d] - even[(2 * n - i) * m + d] : even[i * m + d]);
  const W = 2, D1 = new Float64Array((n + 1) * m), D2 = new Float64Array((n + 1) * m), w1 = 2 * W * dt, w2 = Same.sq(W * dt); for (let i = 0; i <= n; i++) for (let d = 0; d < m; d++) { const hi = get(i + W, d), lo = get(i - W, d); D1[i * m + d] = (hi - lo) / w1; D2[i * m + d] = (hi - 2 * even[i * m + d] + lo) / w2; }
  const C = list.map((f) => { const x = Math.min(n - 1e-9, f.t / dt), a = Math.floor(x), k = x - a, o = a * m; return [D1, D2].map((D) => Array.from({ length: S }, (_, s) => [0, 1, 2].map((e) => { const y = D[o + 3 * s + e]; return y + (D[o + m + 3 * s + e] - y) * k; }))); });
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
  // The rounds themselves are src/kernel/tempo.ts (WebAssembly): this is computed hundreds of times, one after the other. Here the poses are laid flat in its memory. (NaN: a pose with fewer numbers than its neighbour)
  claim('tempo'); const many = F.length, places = Q.tempoRoom(many, M, N, move.room ? 1 : 0, S, price, tau), mem = Q.memory.buffer, [p0, pa, pb, pt, pf, pn, pc] = new Int32Array(mem, places, 7);
  for (const [key, p] of [['u0', p0], ['ua', pa], ['ub', pb]]) { const A = new Float64Array(mem, p, many * M).fill(NaN); F.forEach((q, i) => A.set(q[key], i * M)); }
  new Float64Array(mem, pt, many).set(F.map((q) => q.t)); new Int32Array(mem, pf, many).set(F.map((q) => q.phase)); new Int32Array(mem, pn, many).set(F.map((q) => q.u0.length)); new Float64Array(mem, pc, many).set(caps);
  const times = () => new Float64Array(mem, new Int32Array(mem, places + 28, 1)[0], K);
  const improve = (s, h, rounds) => { times().set(s); const J = Q.tempoImprove(h, rounds); return { s: times().slice(), J }; }; // Gauss-Newton with a line search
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
