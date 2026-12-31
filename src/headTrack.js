// The turn of the head along a finished path, without jumps. Used by the new body (?body=new), once per path, after its times are known (pathPlanner.js).
//
//   headTrack(E, part) → [[p, q], ...] the turn of the head against the chest per clocked frame, or null: a pose without that number · E = clocked frames with their pose
//
// WHY. In every pose the head takes the turn that loads the neck least (stancePose.js headAim). Where two turns are equally good, a tiny change of the body puts the head on the other side: a jump in the pose
// itself, so no clock can spread it out. It was drawn as up to 45 degrees from one frame to the next. A person starts to turn before that place and is done after it.
// HOW. Of all tracks that never turn faster than L, the one that stays nearest to the wanted turns: halfway between the lowest and the highest track with that speed (the extension of McShane and Whitney, 1934).
// Where the wanted turn is slow enough already it stays as it is. Then rounded in time like every other number of the path (pathEase.js smoothRows). The rest stances at both ends stay exactly as they are.
// Used only when the head jumps (pathPlanner.js). The poses are computed and judged again with this turn (balance too), so what is calculated is what is drawn. L = part · HEAD_RATE (movePath.js: the speed of the head in space).
import { turnOf, HEAD_RATE } from './movePath.js';
import { smoothRows } from './pathEase.js';

const HZ = 120, SIGMA = 0.03; // s: one of the widths of pathEase.js [numerical]
const D = Math.PI / 180;
export function headSpeed(E) { // fastest turn in space, degrees per second, over at least one step of a 60 Hz screen
  let most = 0, j = 0; for (let i = 1; i < E.length; i++) { while (j + 1 < i && E[i].t - E[j + 1].t >= 1 / 60) j++; most = Math.max(most, turnOf(E[j].P.skull, E[i].P.skull) / Math.max(E[i].t - E[j].t, 1 / 60)); } return most;
}
export function slowTrack(t, x, L) { // x: one number per time → at most L per second, both ends kept
  const n = t.length, T = t[n - 1], l = Math.max(L, T > 0 ? Math.abs(x[n - 1] - x[0]) / T : 0), low = x.slice(), high = x.slice();
  for (let i = 1; i < n; i++) { const d = l * (t[i] - t[i - 1]); low[i] = Math.min(low[i], low[i - 1] + d); high[i] = Math.max(high[i], high[i - 1] - d); }
  for (let i = n - 2; i >= 0; i--) { const d = l * (t[i + 1] - t[i]); low[i] = Math.min(low[i], low[i + 1] + d); high[i] = Math.max(high[i], high[i + 1] - d); }
  return x.map((_, i) => { const a = l * t[i], b = l * (T - t[i]); return Math.max(x[0] - a, x[n - 1] - b, Math.min(x[0] + a, x[n - 1] + b, (low[i] + high[i]) / 2)); });
}
export function rounded(t, rows) { // smoothed at a fixed step, then back at the times of the frames
  const T = t.at(-1), n = Math.max(8, Math.round(T * HZ)), dt = T / n, even = Array.from({ length: n + 1 }, (_, i) => i * dt);
  const at = (list, time, s) => { let i = 1; return s.map((x) => { while (i < list.length - 1 && time[i] < x) i++; const k = time[i] > time[i - 1] ? Math.max(0, Math.min(1, (x - time[i - 1]) / (time[i] - time[i - 1]))) : 1; return list[i - 1].map((y, j) => y + (list[i][j] - y) * k); }); };
  const out = at(smoothRows(at(rows, t, even), dt, SIGMA), even, t); out[0] = rows[0].slice(); out[out.length - 1] = rows.at(-1).slice(); return out;
}
export function headTrack(E, part = 1) {
  if (E.some((f) => !f.P.turn)) return null;
  const t = E.map((f) => f.t), c = [0, 1].map((j) => slowTrack(t, E.map((f) => f.P.turn[j]), part * HEAD_RATE * D)); return rounded(t, t.map((_, i) => [c[0][i], c[1][i]]));
}
