// Step 1: a finished path as it is shown: without snaps (pathEase.js) and at the tempo that costs the least (pathTempo.js). Used by the new body (?body=new), once per path, after the search (pathPlanner.js).
//
//   yield* playOf(move, E) → [[t, phase, u, ...numbers], …] or null (then the path is shown with the old clock) · E = clocked frames (movePath.js clock)
//
// Asks for its poses in lists, as pathEase.js.
// The result travels with the path as path.more.play; movePath.js frames() gives these poses back, so the game, the tests and the clips all show the same.
import { easePath } from './pathEase.js';
import { loadsOf, tempo, retime } from './pathTempo.js';

export const PLAY = { on: true };
const round = (x, k) => Math.round(x * k) / k;
export function* playOf(move, E) {
  if (!PLAY.on) return null; const { list } = yield* easePath(move, E); if (!list) return null;
  return retime(list, tempo(move, list, yield* loadsOf(move, list))).map((f) => [round(f.t, 1e5), f.phase, round(f.u, 1e7), ...Array.from(f.v, (x) => round(x, 1e7))]);
}
