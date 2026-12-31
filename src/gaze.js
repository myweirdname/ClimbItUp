// Where she looks: the turn of the head along a path that is finished. Body, clock and path stay what they are; what does not fit is left out, so the head never stops a move. Used by pathPlanner.js, after headTrack.js.
//
//   gazeTurns(move, E) → generator of [[p, q], ...], the turn of the head against the chest per shown frame, or null (nothing to do, or nothing allowed). It asks for poses: yield* pose(list), and judges with yield* judge(list)
//
// WHY. In every pose the head takes the turn that loads the neck least (stancePose.js headAim) and leaves the last 22 degrees to the eyes: she looks past her hold in most moves, and up in the air when a foot moves down.
// HOW. She turns to the hold the limb goes to, or to the foot itself when it comes off for good, as far as the neck does that with ease. The eyes do 22 degrees by themselves (Stahl 1999, Exp Brain Res 126:41): only when the hold is still further off the neck goes on,
// as little as needed, to where it starts to be felt. Then no faster than HEAD_RATE, rounded, and in every frame, also between them, all limits hold and a pose that was strong enough stays so. Where that fails: less of it round that moment, in the end none.
import * as Same from './sameMath.js';
import { HEAD_RATE } from './movePath.js';
import { slowTrack, rounded, headSpeed } from './headTrack.js';

const D = Math.PI / 180, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = (a) => Math.sqrt(dot(a, a));
const angle = (a, b) => Same.atan2(len(cross(a, b)), dot(a, b)) / D, smooth = (x) => x * x * (3 - 2 * x), mix = (a, b, s) => a.map((x, i) => x + s * (b[i] - x));
// degrees: how far she turns the head for it [at ease, at most]. Bending: the norm and the end of the range of the neck (anatomy.js LIM.neck). To the side it stops at 60: how it feels, standing, goes from 2 to 8 points there, while bending stays at 5 or less up to 60
// (Kee & Karwowski 2001, LUBA, Applied Ergonomics 32:357, table 5; the sequel of 2003, 34:167, table 3: 17.5 at three quarters of the range, 43.3 at the end)
// So past 60 only when the eyes cannot take the rest: far = what they do at most in ordinary work, 35 degrees, with 60 for the head [MIL-STD-1472F, figure 2; numbers from memory, still to be checked]. end: the end of the range of the neck (80)
export const GAZE = { flex: [45, 60], ext: [45, 60], rot: [60, 60], end: 80, eyes: 22, far: 35 };
const TRIES = 24, WHOLE = 10, RATES = [1, 0.75, 0.5, 0.25]; // [numerical]
const reach = (k) => (k > 1 ? { ...reach(1), rot: GAZE.rot[1] + (k - 1) * (GAZE.end - GAZE.rot[1]) } : { flex: GAZE.flex[0] + k * (GAZE.flex[1] - GAZE.flex[0]), ext: GAZE.ext[0] + k * (GAZE.ext[1] - GAZE.ext[0]), rot: GAZE.rot[0] + k * (GAZE.rot[1] - GAZE.rot[0]) });

export function faceOf(C, [p, q]) { // the way the face points when the head is turned by [p, q] (about the axes to the right and up of the chest C = { r, u, f })
  const l = Same.hypot(p, q); if (l < 1e-9) return C.f; const k = C.r.map((x, i) => (x * p + C.u[i] * q) / l), c = Same.cos(l), s = Same.sin(l), x = cross(k, C.f), d = dot(k, C.f) * (1 - c); return C.f.map((v, i) => v * c + x[i] * s + k[i] * d); }
function nearest(C, to, R) { // the turn within R that brings the face nearest to `to`
  const ax = cross(C.f, to), l = len(ax), a = Same.atan2(l, dot(C.f, to)), t = l < 1e-9 ? [0, 0] : [dot(ax, C.r) / l * a, dot(ax, C.u) / l * a], side = (p) => (p > 0 ? R.ext : R.flex); if (Same.hypot(t[1] / D / R.rot, t[0] / D / side(t[0])) <= 1) return t;
  let w = null, b = Infinity; for (let i = 0; i < 180; i++) { const h = i * 2 * D, p = Same.sin(h), o = [p * side(p) * D, Same.cos(h) * R.rot * D], x = angle(faceOf(C, o), to); if (x < b) { b = x; w = o; } } return w; }
export function turnTo(C, to) { const at = (k) => nearest(C, to, reach(k)), off = (t) => angle(faceOf(C, t), to), n = at(0); if (off(n) <= GAZE.eyes) return n; const least = (lo, hi, eyes) => { if (off(at(hi)) > eyes) return at(hi); if (off(at(lo)) <= eyes) return at(lo); for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (off(at(m)) > eyes) lo = m; else hi = m; } return at(hi); };
  return off(at(1)) > GAZE.eyes ? least(1, 2, GAZE.far) : least(0, 1, GAZE.eyes); }

export function* gazeTurns(move, E, { pose, judge, now }) { // E: the frames as they are shown, with their pose · now: { head } how fast the head turns there already
  const foot = move.how === 'off', goal = move.look?.goal; if (!E.length || (!foot && !goal) || E.some((e) => !e.P.turn || !e.P.chest)) return null;
  const t = E.map((e) => e.t), own = E.map((e) => e.P.turn), place = (e, turn) => ({ t: e.t, phase: e.phase, u: e.u, v: e.v, turn });
  const part = E.map((e) => (e.phase === 0 ? smooth(e.u) : e.phase === 1 ? 1 : 1 - smooth(e.u))), want = E.map((e, i) => (part[i] > 0 ? turnTo(e.P.chest, sub(foot ? e.P.foot : goal, e.P.head)) : own[i])), fine = (r, i) => !r.bad && (r.can || !E[i].can);
  // the room for it, frame by frame: how much of the way to the wanted turn is allowed, looking outward from her own turn
  const room = part.map((x) => (x > 0 ? 1 : 0)), ask = function* (list) { const r = yield* pose(list.map(([i, s]) => place(E[i], mix(own[i], want[i], s * part[i])))); return r.map((x, k) => fine(x, list[k][0])); };
  { const on = part.map((x, i) => i).filter((i) => part[i] > 0), r = yield* ask([...on.map((i) => [i, 1]), ...on.map((i) => [i, 0.5])]), tight = on.filter((_, k) => !r[k] || !r[k + on.length]); // (almost always free: only the others are looked at closely)
    if (tight.length) { const S = Array.from({ length: 16 }, (_, k) => (k + 1) / 16), q = yield* ask(tight.flatMap((i) => S.map((s) => [i, s]))); tight.forEach((i, k) => { const stop = S.findIndex((_, j) => !q[k * S.length + j]); room[i] = stop < 0 ? 1 : stop / 16; }); } }
  // First the whole track is slowed down and rounded; when that does not fit only what is ADDED to her own turn, so that where nothing is added the head does what it did
  const slow = (rows, rate) => { const c = [0, 1].map((j) => slowTrack(t, rows.map((r) => r[j]), rate * HEAD_RATE * D)); return rounded(t, t.map((_, i) => [c[0][i], c[1][i]])); };
  // how far off she looks while the limb is in the air: a slow track turns back too early, and then what she did by herself was better
  const off = (F) => { let s = 0; F.forEach((f, i) => { if (f.phase === 1) s += angle(f.P.skull.f, sub(foot ? f.P.foot : goal, f.P.head)) * (t[Math.min(i + 1, t.length - 1)] - t[Math.max(i - 1, 0)]); }); return s; }, own0 = off(E);
  let cap = room.slice();
  for (let k = 0; k < TRIES; k++) {
    const whole = k < WHOLE, n = whole ? k : k - WHOLE; if (k === WHOLE) cap = room.slice(); const add = own.map((o, i) => mix(o, want[i], cap[i] * part[i]).map((x, j) => x - o[j])); let hit = false;
    for (const rate of RATES) {
      const T = (whole ? slow(own.map((o, i) => [o[0] + add[i][0], o[1] + add[i][1]]), rate) : slow(add, rate).map((d, i) => [own[i][0] + d[0], own[i][1] + d[1]])).map((x) => x.map((y) => Math.round(y * 1e7) / 1e7));
      const F = yield* pose(E.map((e, i) => place(e, T[i]))), J = yield* judge(F), bad = [...F.filter((f, i) => !fine(f, i)).map((f) => f.t), ...J.at];
      if (bad.length) { hit = true; const wide = 0.12 + 0.03 * n; for (const b of bad) t.forEach((x, i) => { const e = Math.abs(x - b); if (e < wide) cap[i] *= 0.6 + 0.4 * e / wide; }); break; }
      if (J.head <= Math.max(1.1 * HEAD_RATE, now.head) && off(F) < own0) return { turns: T, head: J.head };
    }
    if (!hit || n > 7) cap = cap.map((x) => x * 0.6);
  }
  return null;
}
