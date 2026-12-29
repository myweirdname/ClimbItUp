// Step 1: a finished path as it is shown: without snaps (pathEase.js) and at the tempo that costs the least (pathTempo.js). Used by the new body (?body=new), once per path, after the search (pathPlanner.js).
//
//   yield* playOf(move, E, below) → { play: [[t, phase, u, ...numbers], …], sigma } or null (then the path is shown with the old clock) · E = clocked frames (movePath.js clock) · below: only smoothing narrower than this
//
// Asks for its poses in lists, as pathEase.js.
// The result travels with the path as path.more.play; movePath.js frames() gives these poses back, so the game, the tests and the clips all show the same.
import { easePath, SIGMAS } from './pathEase.js';
import { loadsOf, tempo, retime } from './pathTempo.js';

export const PLAY = { on: true };
const round = (x, k) => Math.round(x * k) / k;
export function* playOf(move, E, below = Infinity) {
  if (!PLAY.on) return null; const { list, sigma } = yield* easePath(move, E, { sigmas: SIGMAS.filter((s) => s < below) }); if (!list) return null;
  return { sigma, play: retime(list, tempo(move, list, yield* loadsOf(move, list))).map((f) => [round(f.t, 1e5), f.phase, round(f.u, 1e7), ...Array.from(f.v, (x) => round(x, 1e7))]) };
}
