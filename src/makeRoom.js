// Step 1: two hands or two feet on ONE hold. The one that is there stands in the middle; before the other comes it moves over to its own half, and when the other has gone it takes the middle again.
// Used by the new body (?body=new): situation.js says where the limbs stand at rest, movePath.js asks here where the partner stands at every place of the path. Nothing else moves it, so it never jumps.
//
//   room = roomOf(before, after, limb)   → null (no shared hold) | { n, joins, air, from, to }: n = the partner of the limb that moves; air = where it stands while the other is in the air
//   partnerAt(room, phase, u)            → the partner as a limb of a situation at that place of the path
//   paceOf(room, a, b)                   → the least time from place a to place b ({ phase, u }) for moving over, as a part of a whole reach (as the pace of the limb in the air)
//
// WHEN: the other JOINS: in phase 0, while it still stands on its old hold. The other LEAVES: in phase 2, when it has its new hold. (Climbers: the first hand stays on the hold, moves its fingers up to make
//   room and the second hand slides in, "piano match", boulderinginfo.online; for feet "roll and swap" and "drop and swap", D. MacLeod in Gripped.)
// HAND: walks over with one half of its fingers at a time and keeps carrying, on the way with half of its strength [assumption: 2 of 4 fingers].
// FOOT: it keeps its weight and rolls over its edge to its own side ("piano" on a larger foothold: the weighted foot changes edges to make room, vietclimb.vn/blog/footwork-techniques, 2e). Without weight she would hang on her
//   arms for that moment: tried, the path cost 2 to 5 times as much and she was too weak in 111-173 of the poses.
import { REACH_TIME } from './movePath.js';
import { PAIR } from './util.js';
import { len, sub, lerp } from './body/mass.js';

// A hand on a shared narrow hold has only some of its fingers on it: half the width of the hold (crimp: 9 cm, holds.js) against the breadth of a hand (women, median 7.45 cm: Colombian survey). The others
// (edge 16 cm, jug 19 cm, sloper 24 cm, top) have room for two whole hands. Part of the strength = part of the fingers [assumption].
export const FINGERS_ON = { crimp: 0.045 / 0.0745 };
const WALK = 0.5; // part of the strength of a hand that walks over
const TIME = { h: 2 * 0.47, f: 0.47 }; // s: a hand in two steps, a foot in one; every step as long as a reach (Low 2005) [assumption: no source for so small a step]
const WINDOW = { h: [0, 0.8], f: [0.25, 0.75] }; // which part of the phase it takes when the other joins (mirrored when it leaves): the rest is for the weight [assumption]
const RAMP = 0.2; // part of the walk in which the strength goes down, and up again [numerical]
// phases of the spans: two more than an ordinary move of a foot, one more than one of a hand, for the weight that goes to and fro
const SPANS = { h: { joins: [0, 0, 0, 0, 1, 1, 2, 2, 2], leaves: [0, 0, 0, 1, 1, 2, 2, 2, 2] }, f: { joins: [0, 0, 0, 0, 1, 1, 2, 2], leaves: [0, 0, 1, 1, 2, 2, 2, 2] }, on: [0, 0, 0, 1, 1, 2, 2, 2], off: [0, 0, 0, 1, 1, 2, 2, 2] };
export const ROOM_SPANS = (move) => SPANS[move.how] || SPANS[move.kind][move.room.joins ? 'joins' : 'leaves'];

const smooth = (x) => x * x * x * (10 - 15 * x + 6 * x * x); // minimum jerk (as movePath.js)
const clip = (x) => Math.max(0, Math.min(1, x));

export function roomOf(before, after, limb) {
  const n = PAIR[limb], from = before.limbs[n], to = after.limbs[n]; if (!from || !to || len(sub(from.p, to.p)) < 1e-9) return null;
  const both = (S) => S.obstacles.some((h) => h.own.includes(n) && h.own.includes(limb)), joins = both(after);
  return { n, joins, air: joins ? to : from, from, to };
}
// how far it is on its way over, evenly in the time it takes: 0 = where it stood before the move, 1 = where it stands after it
export function wayOf({ n, joins }, phase, u) {
  if (phase !== (joins ? 0 : 2)) return phase < (joins ? 0 : 2) ? 0 : 1;
  const [a, b] = WINDOW[n[1]]; return joins ? clip((u - a) / (b - a)) : clip((u - 1 + b) / (b - a));
}
export function partnerAt(room, phase, u) {
  const { n, from, to } = room, x = wayOf(room, phase, u); if (x <= 0) return from; if (x >= 1) return to;
  const s = smooth(x), hand = n[1] === 'h', { part: _, ...c } = from, at = { ...c, p: lerp(from.p, to.p, s) }; if (!hand) return at;
  const walk = 1 - (1 - WALK) * smooth(Math.min(1, x / RAMP, (1 - x) / RAMP)); return { ...at, wrist: lerp(from.wrist, to.wrist, s), part: ((from.part ?? 1) * (1 - s) + (to.part ?? 1) * s) * walk };
}
export function paceOf(room, a, b) { return room && a.phase === b.phase ? Math.abs(wayOf(room, b.phase, b.u) - wayOf(room, a.phase, a.u)) * TIME[room.n[1]] / REACH_TIME : 0; }
