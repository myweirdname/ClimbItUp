// Step 1: a foot that stands on a hold stays the way it was put down. The cost of a pose does not know how the foot stood a moment ago, so without this every new rest stance turns the
// standing feet to wherever that one stance is a little cheaper (up to 139° in one move), and a path turns them there and back for next to nothing.
// The other view: where a contact is KEPT, the pose of the foot is kept too: a limit, not a cost (as the fixed contacts of motion planners for climbing and walking robots: Hauser, Bretl,
// Latombe et al. 2008), so it does not depend on how forces are counted or on which search is used. It is part of the situation and holds for the stances and for the whole path:
//
//   S.stand = { lf: { at, play }, rf: … }     at = the turn of that foot (radians, as v[13], v[14]) when the move begins; play = how far it may turn away from it (radians). Absent = free
//   standOf(S, v, limb, play)                 the entry for a move of `limb` that starts in the stance v: all feet that stand, except the one that moves
//   turnOf(P, n, c)                           turn of foot n on hold c in the pose P (radians)
//   turnedTooFar(S, P, n)                     degrees beyond the play (≤ 0 = fine), or null: no such limit
//
// PLAY = 20°: from the climbing expert's report ("a loaded foot does not turn more than ± 20° unless the hips turn with it") [assumption: judgement, no measurement found].
// "The move asks for more" = with this play there is no allowed stance or path; then the next one of PLAYS. No weight: the smallest play with which the move can be done.
import { dot } from './body/mass.js';

const D = Math.PI / 180, TAU = 2 * Math.PI, SIDES = { lf: -1, rf: 1 }, TURN = { lf: 13, rf: 14 };
export const PLAYS = [20 * D, 40 * D, 60 * D, 90 * D, Infinity]; // [the steps after the first: assumption]
export function standOf(S, v, limb, play = PLAYS[0]) {
  const out = {}; if (play < Infinity) for (const n of ['lf', 'rf']) if (n !== limb && S.limbs[n] && !S.limbs[n].loose) out[n] = { at: v[TURN[n]], play }; return out;
}
export const turnOf = (P, n, c) => { const r = P.footAx[n].r; return SIDES[n] * Math.atan2(dot(r, c.out), dot(r, c.side)); };
export function turnedTooFar(S, P, n) {
  const q = S.stand?.[n], c = S.limbs[n]; if (!q || !c || c.loose) return null;
  const d = turnOf(P, n, c) - q.at; return (Math.abs(d - TAU * Math.round(d / TAU)) - q.play) / D;
}
