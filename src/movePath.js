// Step 1, part 6: one move of one hand or foot as a path of whole-body poses, A → R → G → B. Used by the new body (?body=new).
// Chain: stancePose.js (17 numbers → body) → stanceCost.js (limits + cost of one pose) → this file (a path in which EVERY pose is allowed) → tools/moveSheet.js.
//
//   move = makeMove({ limb, before, after }, { passive })   before / after = situations (stancePose.js) with the old and the new hold; a FOOT may have none before (it hangs free and
//                                                            goes to a hold: how 'on') or after (it lets go: 'off'); 'hold' = from hold to hold. A hand always goes to a hold
//   path = planPath(move, A, release, grab, B, { seed })     four stances (17 numbers each) → the path
//   connect(move, phase, from, to, { seed })                 is there any path at all within a phase? (random intermediate stances)
//   clock(move, frames(path, 60))                            the time of every frame, for playback: poseAt(move, clocked, seconds)
//
// PHASES: 0 = four old contacts, the weight goes off the limb · 1 = the limb is in the air (`loose`), three contacts carry · 2 = four new contacts.
//   Statically balanced in every pose, no momentum. R (letting go) and G (just grabbed) are only a first guess: they are two places on the path and both may shift.
// METHOD: the whole path at once (CHOMP / STOMP / TrajOpt family: Schulman et al. 2014; for a climbing robot arXiv 2106.07127). Clamped quadratic B-spline
//   in the 17 numbers, a fixed number of spans per phase, ends fixed at A and B. CMA-ES per control point, to and fro along the path (one point touches at most 3 spans).
//   350 trials per point: with 150 the hips keep a needless detour (path cost 0.8–0.9 instead of 0.40 for the foot move, whatever the seed).
//   Path cost = Σ cost of the pose × time + a heavy penalty per forbidden pose + SPREAD × distance. Time = what the speed limits below ask.
//   Safety net: RRT-Connect (Kuffner & LaValle 2000; the same kind of planner as Bretl 2006): finds a path when there is one, so it tells a bad optimiser from an
//   impossible move.
// 20 NUMBERS: a path has three more than a stance, for the limb that moves (widen()). From hold to hold: how far it leaves its fixed way (m, along side, up, out of the hold; nothing at both
//   holds). 'on' / 'off': the numbers of the free leg (FREE LEG in stancePose.js), next to those of the foot on its hold: in the air the leg turns from the one to the other.
// ITS OWN HOLDS (ownHold.js): no part of the hand or shoe may be in the hold it leaves or goes to, except as deep as that part is in it when it is on the hold (OWN_PLAY more), and that depth comes only while the hand closes. The fixed
//   way swings round the hold (move.swing): it comes from the front and from above.
// EXTRA LIMIT (only here, not in the stance cost): the loose hand / foot against other holds. The body against itself is in the stance cost (selfLimits in stancePose.js).
import * as Same from './sameMath.js';
import { deepest, depthSlope, DEEP, addAlong } from './poseSlopes.js';
import { makeProblem, SCALE, handScale, fistDepth, duoOf } from './stanceCost.js';
import { depthOf, cone, footAt, legSlots, HAND_AT } from './stancePose.js';
import { makeRng, cmaRun } from './stanceSearch.js';
import { roomOf, partnerAt, paceOf, ROOM_SPANS } from './makeRoom.js';
import { holdOf, footParts, handParts, deepIn, swingOf, bump } from './ownHold.js';
import { add, sub, mul, dot, len, norm, lerp } from './body/mass.js';

const D = Math.PI / 180, TAU = 2 * Math.PI;
export const SPANS = { h: [0, 0, 0, 1, 1, 2, 2, 2], f: [0, 0, 1, 1, 2, 2] }; // phase of every span; control points = spans + 2
const SPANS_FREE = { off: [0, 0, 0, 1, 1, 2], on: [0, 1, 1, 2, 2, 2] }; // a leg that lets go has nothing to settle afterwards, one that comes from free nothing before: that span goes where the body has to turn
export function spansOf(move, n = 0) { let s = move.room ? ROOM_SPANS(move) : SPANS_FREE[move.how] || SPANS[move.kind]; while (s.length < n) s = s.flatMap((p) => [p, p]); return s; } // n = spans of a path that was split (halve), 0 = the coarse path
export const REACH_TIME = 0.47; // s: hand from hold to hold (Low 2005, table 6-1: 0.18 speeding up + 0.28–0.30 slowing down); the foot the same [assumption]
const PEAK = 0.8; // exponent of the time in the minimum-jerk curve: top speed at 39 % of the reach instead of 50 % (Low 2005: 0.18 of 0.47 s)
export const ARC = { h: 0.04, f: 0.05 }; // m: arc away from the wall (as HAND_ARC / FOOT_ARC in transition.js) [assumption]
export const RATE = { turn: 100, hip: 0.35, back: 100, limb: 200 }; // °/s pelvis (as the game) · m/s hip bone (Low 2005, table B-6: centre of mass 0.31–0.39 at release) ·
//   °/s spine [assumption: as the pelvis] · °/s elbow and knee swivel and bending, foot turn, heel [assumption]
export const HEAD_RATE = 160; // °/s in space: in everyday tasks that need clear sight the head seldom turns faster (160 nodding, 200 turning; thesis 1721.1/36298, MIT)
export const SPREAD = 0.05; // path cost per typical step of all numbers: keeps the control points evenly spaced [assumption]
const RUN_UP = 0.2; // s: from standing still to full speed [assumption]
const FOOT_R = [0.053, 0.04], HAND_R = 0.04; // m: radius ankle, ball of the foot (with the shoe) · hand [assumption]
const HOLD_HIT = 0.015; // m: as stanceCost.js
const OWN_PLAY = 0.002; // m: how much deeper in its own hold a part of a hand or foot may be on its way than on the hold [assumption]
const SHY = 0.002;      // m: a shoe that is not on its hold stays this far away from it: the drawn shoe reaches up to 0.35 cm further into the edge of a hold than the sausages of ownHold.js [measured on the skin of 2 moves; assumption for the others]
const playAt = (move, i, u) => (move.kind === 'f' ? OWN_PLAY - (OWN_PLAY + SHY) * (1 - shutAt(i, u)) : OWN_PLAY); // (goes over smoothly from standing to in the air)
const OWN_FAR = 0.4; // m: a hold further from the limb than this is not looked at (hand 17 cm, shoe 16 cm, half a hold 12 cm)
const SAME = 5e-4; // m: with two carrying contacts the balance shifts the body; where another phase begins it may not shift it further than this (else the picture jumps) [assumption]
const MORE = { hold: [0.05, 0.05, 0.05], leg: [20 * D, 25 * D, 8 * D] }; // typical steps of the three extra numbers (as the hip bone; as the numbers of a free leg in SCALE)
export const LEAN_AT = 20; // from here on the angles of the two hands (stancePose.js HAND), if there are any: 17 numbers, 3 extra ones, then these
const LIMIT = 1e4; // costs from here on: a broken limit (stanceCost.js)

const smooth = (x) => x * x * x * (10 - 15 * x + 6 * x * x); // minimum jerk (Flash & Hogan 1985)
export const OPENED = 0.2;     // part of the reach after which the hand is open: about 0.1 s of 0.47 s [assumption]
export const CLOSING = 2 / 3;  // part of the reach from which it closes again (Jeannerod 1984) [assumption, see poseRig.js]
export const openAt = (u) => (u <= 0 || u >= 1 ? 0 : u < OPENED ? smooth(u / OPENED) : u > CLOSING ? smooth((1 - u) / (1 - CLOSING)) : 1); // how open the hand is, 0 = as on its hold
export const progress = (u) => smooth(Same.pow(Math.max(0, Math.min(1, u)), PEAK));
const mean = (a) => mul(a.reduce(add), 1 / a.length);
const handsOf = (S) => ['lh', 'rh'].filter((n) => S.limbs[n]).map((n) => S.limbs[n].p);

// ---- the move: which contacts when ----
export function makeMove({ limb, before, after }, { passive = 'measured', extra = true, aim = null } = {}) {
  const how = !before.limbs[limb] ? 'on' : !after.limbs[limb] ? 'off' : 'hold'; if (how !== 'hold' && (limb[1] !== 'f' || (!before.limbs[limb] && !after.limbs[limb]))) throw new Error(`${limb} has no old or no new hold`);
  const a = before.limbs[limb], b = after.limbs[limb], held = (S) => (h) => S.obstacles.find((q) => q.p.every((x, i) => Math.abs(x - h.p[i]) < 1e-9))?.own.includes(limb), hands = mean(handsOf(before));
  const [here, there] = how === 'off' ? [after, before] : [before, after], own = here.obstacles.map((h) => (held(there)(h) && !h.own.includes(limb) ? { ...h, own: [...h.own, limb] } : h)); // in the air: shin / forearm may touch both holds
  const slots = how === 'hold' ? {} : { [limb]: [17, 18, 19] }, angles = handScale(before.limbs, after.limbs), scale = [...SCALE, ...MORE[how === 'hold' ? 'hold' : 'leg'], ...angles], wide = (S) => ({ ...S, slots, scale, ...(angles.length ? { leanAt: LEAN_AT } : {}) });
  const lean = Math.max(0, ...[before, after].flatMap((S) => ['lh', 'rh'].map((n) => S.limbs[n]?.lean || 0))); // the largest turn of a hand on its hold in this move (radians), 0 = no numbers for it
  const spare = limb[1] === 'h' ? [a, b].map((c) => { const d = fistDepth(before, limb, c); return d && d + 1e-9; }) : null; // (1e-9: rounding)
  before = wide(before); after = wide(after);
  const duo = ['h', 'f'].filter((k) => duoOf(before).includes(k) || duoOf(after).includes(k)).join(''); if (duo) { before = { ...before, duo }; after = { ...after, duo }; } // (two on one hold, before or after: they keep clear of each other during the whole move)
  const room = roomOf(before, after, limb); // the partner on the same hold makes room, or takes the middle again (null = no shared hold)
  const move = { ...(room ? { room } : {}), how, n: scale.length, scale, lean, spare, limb, kind: limb[1], before, after, passive, extra, from: a, to: b, airObstacles: own, seen: new Map(),
    look: { a: hands, goal: how === 'off' ? hands : before.next.at, b: mean(handsOf(after)) } };
  move.own = [a, b].map((c, i) => { const h = c && (i ? after : before).obstacles.find((q) => q.own.includes(limb)); return h ? { c, p: h.p, hold: holdOf(c, h.p) } : null; }); // the hold it leaves, the hold it goes to
  if (how === 'hold') move.swing = move.own.map((o, i) => o && swingFor(move, o, i));
  // The same move as if its own holds were air, for a first path only (refinePath: a rough one, or one with SLACK): first solve an easier problem next to it, then the real one from there (continuation, Nocedal & Wright 2006, §11.3). The swing brings a
  // foot that goes high right past the hip, and a rough path that starts there turns the leg the wrong way round. The full path and all checks use the move itself
  if (move.own.some(Boolean)) move.rough = { ...move, swing: null, own: [null, null], seen: new Map() }; return aim ? aimed(move, aim) : move;
}
// The same move with the eyes on another point on the way (aim: [x, y, z]) than on the hold it goes to. Only where the head turns changes, no limit; the stances at both ends stay what they are
export function aimed(move, aim) {
  const key = 'aim ' + aim.join(), known = move.seen.get(key); if (known) return known; const look = { ...move.look, goal: aim }, m = { ...move, look, seen: new Map() }; if (move.rough) m.rough = { ...move.rough, look, seen: new Map() };
  move.seen.set(key, m); return m;
}
// How much of its depth on the hold a part may have at u: as much as the hand is closed (a foot the same [assumption])
const shutAt = (i, u) => 1 - openAt(i ? Math.max(0.5, u) : Math.min(0.5, u));
const partsOn = (move, o, v) => (move.kind === 'f' ? footParts(...footAt(o === move.own[0] ? move.before : move.after, v, move.limb, o.c), o.c.up, move.limb === 'lf' ? 1 : -1) : handParts(o.c.wrist, o.c.p, o.c.side, move.limb === 'lh' ? -1 : 1));
// The stance is not known yet: the foot as it stands most often, straight ahead with the heel up (rad; the middle one of 1255 feet in 636 stances: turn 0.06 and 0.08, heel 0.40; half of the heels between 0.23 and 0.59) [measured]
const HEEL_UP = 0.4;
function swingFor(move, o, i) { const straight = { ...move, swing: null }, usual = new Float64Array(move.n); if (move.kind === 'f') usual[move.limb === 'lf' ? 15 : 16] = HEEL_UP; return swingOf(partsOn(move, o, usual), o.hold, o.c, (u) => sub(limbAt(straight, u).p, o.c.p), (u) => (i ? progress(u) : 1 - progress(u)), (u) => shutAt(i, u)); }
// Hand or foot in the air at u = 0..1: contact data as a situation wants them
export function limbAt(move, u) {
  const { from: a, to: b, kind } = move, w = progress(u); if (move.how !== 'hold') return { ...(a || b), loose: true, free: a ? w : 1 - w };
  const up = norm(lerp(a.up, b.up, w));
  let out = lerp(a.out, b.out, w); out = norm(sub(out, mul(up, dot(out, up))));
  let side = lerp(a.side, b.side, w); side = sub(side, mul(up, dot(side, up))); side = norm(sub(side, mul(out, dot(side, out))));
  const lean = a.lean || b.lean ? { lean: (a.lean || 0) * (1 - w) + (b.lean || 0) * w } : {}; // (how far the hand can turn, from the one hold to the other; its number goes on)
  // A hand that comes to a small hold is there (within 1 mm) before its fingers have closed: as long as they are open the fist needs up to 1 cm more room than the hand on the hold (`spare`). So it stays out by that much.
  // Without it only a swing of 7-8 cm outward kept the fist out of the wall in the last tenth of the reach, for less than 1.5 mm: no hand came on a crimp.
  const wait = kind === 'h' ? openAt(u) * (move.spare[0] * (1 - w) + move.spare[1] * w) : 0;
  let lift = mul(out, 4 * w * (1 - w) * ARC[kind] + wait); if (move.swing) move.swing.forEach((q, i) => { if (q) lift = add(lift, mul(q.by, bump(q.k, i ? w : 1 - w))); });
  const at = (k) => add(lerp(a[k], b[k], w), lift);
  return { type: w < 0.5 ? a.type : b.type, p: at('p'), ...(kind === 'h' ? { wrist: at('wrist') } : {}), side, up, out, ...lean, ...(kind === 'h' ? { spare: (1 - openAt(u)) * move.spare[u < (OPENED + CLOSING) / 2 ? 0 : 1] } : {}), loose: true, nudge: [4 * w * (1 - w), 17], ...(kind === 'f' ? { sole: { on: [a, b], way: w } } : {}) };
}
// The problem (stanceCost.js) at a place of the path. The head turns from the hands to the goal before letting go, and back after grabbing
export function problemAt(move, phase, u) {
  const key = phase + ':' + u; let pb = move.seen.get(key);
  if (!pb) {
    const { before, after, limb, look } = move;
    const S = phase === 1 ? { ...before, obstacles: move.airObstacles, limbs: { ...before.limbs, ...after.limbs, [limb]: limbAt(move, u) }, look: look.goal }
      : phase === 0 ? { ...before, look: look.a, lookTo: [look.goal, smooth(u)] } : { ...after, look: look.b, lookTo: [look.goal, 1 - smooth(u)] };
    if (move.room) S.limbs = { ...S.limbs, [move.room.n]: partnerAt(move.room, phase, u) };
    if (move.seen.size > 5000) move.seen.clear();
    move.seen.set(key, pb = makeProblem(S, 'rest', { passive: move.passive }));
  }
  return pb;
}


// ---- extra limits ----
// The limb against one of its own holds: the part that is too deep by most → { deep, part, i } (m; i = 0 the old hold, 1 the new one) or null (far away)
const limbParts = (move, u, an, tip) => (move.kind === 'f' ? footParts(an, tip, limbAt(move, u).up, move.limb === 'lf' ? 1 : -1) : handParts(an, tip, limbAt(move, u).side, move.limb === 'lh' ? -1 : 1));
function roomIn(move, o, i, u, v, an, tip) { // how deep every part may be; null = not at all (a hand: turned about the edge of the hold as it is now)
  const s = shutAt(i, u); if (!s) return null; const parts = move.kind === 'f' ? partsOn(move, o, v) : limbParts(move, u, add(an, sub(o.c.p, tip)), o.c.p); return deepIn(parts, o.hold).map((x) => Math.max(0, x) * s);
}
function inOwn(move, u, P, h) {
  const L = move.limb, an = move.kind === 'f' ? P.an[L] : P.wr[L], tip = move.kind === 'f' ? P.toe[L] : P.grip[L], i = move.own.findIndex((o) => o && o.p.every((x, k) => Math.abs(x - h.p[k]) < 1e-9)), o = move.own[i]; if (!o || len(sub(tip, h.p)) > OWN_FAR) return null;
  const all = deepIn(limbParts(move, u, an, tip), o.hold), play = playAt(move, i, u), room = Math.max(...all) > -OWN_PLAY ? roomIn(move, o, i, u, P.v, an, tip) : null; let part = 0, deep = -Infinity; all.forEach((x, k) => { const e = x - (room ? room[k] : 0) - play; if (e > deep) { deep = e; part = k; } });
  return { deep, part, i, an, tip, room };
}
// → Map(name → excess, ≤ 0 = fine; m)
const BALLS = new WeakMap(), ballsOf = (list) => { let b = BALLS.get(list); if (!b) BALLS.set(list, b = list.map((h) => cone(h.p, h.p, [h.r, h.r]))); return b; }; // the holds as balls
export function extraLimits(move, phase, P, u) {
  const out = new Map(), L = move.limb; if (phase !== 1) return out;
  const part = L[1] === 'f' ? cone(P.an[L], P.toe[L], FOOT_R) : cone(P.wr[L], P.grip[L], [HAND_R, HAND_R]);
  const list = move.airObstacles, balls = ballsOf(list), reach = Math.sqrt(Same.sq(part[3] - part[0]) + Same.sq(part[4] - part[1]) + Same.sq(part[5] - part[2])) + Math.max(part[6], part[7]) + 0.301; // (a hold further from the first end than this and its radius cannot come above −0.3)
  for (let i = 0; i < list.length; i++) {
    const h = list[i]; if (h.own.includes(L)) { if (u <= 0 || u >= 1) continue; /* (it is on the hold there: 'limb on its hold') */ const x = inOwn(move, u, P, h); if (x) out.set(`${L} against hold ${i}`, x.deep); continue; }
    if (Same.sq(h.p[0] - part[0]) + Same.sq(h.p[1] - part[1]) + Same.sq(h.p[2] - part[2]) > Same.sq(reach + h.r)) continue;
    const deep = depthOf(part, balls[i]); if (deep >= -0.3) out.set(`${L} against hold ${i}`, deep - HOLD_HIT);
  }
  return out;
}
// Where a phase begins or ends in the air: is the limb on its hold there, and is the body where the other phase has it? touch = the limb is on a hold at this place
// What a frame of a path may break a limit by: a body part in a hold 0, in the wall or the crash pad 0.1 mm (what the regression test allows: tools/plannedTest.js LIMITS), joints and body against body 1° or 1 cm [assumption].
// One place for all who judge frames. pathEase.js puts a frame back to 0.2 mm inside this value: with 1 mm here (until step1-6.0+fast-9) that was up to 0.8 mm IN the wall [measured: 12 of 14 moves]
export const frameTol = (k) => (/ hold \d+$/.test(k) ? 1e-9 : / wall$|^mat| mat$/.test(k) ? 1e-4 : 0.01);
export const touches = (move, u) => (u <= 0 && move.how !== 'on') || (u >= 1 && move.how !== 'off');
export function sameBody(move, phase, u, P, out) {
  if ((u > 0 && u < 1) || (phase === 0 && u <= 0) || (phase === 2 && u >= 1)) return; const S = problemAt(move, phase, u).situation; if (!S.carry) return;
  const F = S.frame, d = [P.xy[0] - P.v[0], P.xy[1] - P.v[1], dot(sub(P.X, F.o), F.n) - P.v[2]]; d.forEach((x, i) => { out.set(`same place +${i}`, x - SAME); out.set(`same place -${i}`, -x - SAME); });
}

// ---- one pose of the path ----
// → { cost, ok, limits, P, forces, w }: cost as stanceCost.js (≥ 300 = not balanced, ≥ 1e4 = a broken limit), w = the 17 numbers with the place where the hip bone really is
export function evalFrame(move, phase, u, v, { open = false, light = false, elastic = false, only = false, acc = null, turn = null } = {}) { // turn: of the head, see headTrack.js
  const e = problemAt(move, phase, u).eval(v, { open, light, elastic, only, acc, turn }), w = v.slice(), more = move.extra ? extraLimits(move, phase, e.P, u) : new Map();
  w[0] = e.P.xy[0]; w[1] = e.P.xy[1];
  if (phase === 1 && touches(move, u)) more.set('limb on its hold', 100 * e.P.lag - 1e-3); // letting go and grabbing happen on the holds
  sameBody(move, phase, u, e.P, more);
  withLimits(e, more, open); e.w = w; e.leg = move.how !== 'hold'; e.lean = move.lean; return e;
}
// Slopes of extraLimits and of 'limb on its hold' → [[name, slopes per typical step]] (J, K = of slopesOf in poseSlopes.js)
export function extraSlopes(move, P, J, limits, least, u) {
  const L = move.limb, foot = L[1] === 'f', K = J.X.length / 3, out = [], per = (a) => { for (let j = 0; j < K; j++) a[j] *= move.scale[j]; return a; };
  const part = foot ? { c: cone(P.an[L], P.toe[L], FOOT_R), a: J.end[L], b: J.tip[L] } : { c: cone(P.wr[L], P.grip[L], [HAND_R, HAND_R]), a: J.end[L], b: J.tip[L] };
  if (move.extra) for (const [i, h] of move.airObstacles.entries()) {
    const name = `${L} against hold ${i}`, x = limits.get(name); if (!(x > least)) continue;
    if (h.own.includes(L)) { // the deepest part, moved along with ankle and ball (wrist and fingers); its room follows the turn and the heel of the foot, or the turn of the hand
      const q = inOwn(move, u, P, h), o = move.own[q.i], e = 1e-6, room = q.room?.[q.part] || 0, turns = L === 'lf' ? [13, 15] : [14, 16], step = (A, p, j) => [p[0] + e * A[j], p[1] + e * A[K + j], p[2] + e * A[2 * K + j]], at = (an, tip) => deepIn([limbParts(move, u, an, tip)[q.part]], o.hold)[0], d0 = at(q.an, q.tip), g = new Float64Array(K);
      for (let j = 0; j < K; j++) { const an = step(J.end[L], q.an, j), tip = step(J.tip[L], q.tip, j); g[j] = (at(an, tip) - d0) / e; if (room > 0 && (!foot || turns.includes(j))) { const v = P.v.slice(); v[j] += e; g[j] -= (roomIn(move, o, q.i, u, v, an, tip)[q.part] - room) / e; } }
      out.push([name, per(g)]); continue; }
    const ball = ballsOf(move.airObstacles)[i]; deepest(part.c, ball); const g = depthSlope(part, { c: ball, a: null, b: null }, DEEP[1], DEEP[2]);
    out.push([name, per(g)]);
  }
  const x = limits.get('limb on its hold'); if (x > least) { let g = J.lag[L]; if (g) g = g.slice(); else { g = new Float64Array(K); const a = foot ? P.hip[L] : P.sh[L], b = foot ? P.an[L] : P.wr[L], d = norm(sub(b, a)); addAlong(g, J.end[L], d); addAlong(g, J.root[L], d, -1); } out.push(['limb on its hold', per(g)]); }
  return out;
}
// (in place: every evaluation makes an answer and a list of its own)
export function withLimits(e, more, open) {
  if (!e.limits) return e; // (given up early: certainly above the bound)
  let bad = 0; for (const x of more.values()) if (x > 0) bad += x;
  for (const [k, x] of more) e.limits.set(k, x); e.ok = e.ok && !bad; e.can = e.can && !bad; if (bad && !open) e.cost = (e.cost >= LIMIT ? e.cost : LIMIT) + LIMIT * bad; return e;
}
// The search problem of one of the stances: 'A' rest on the old holds, 'R' letting go (the limb still on its old hold, carries nothing), 'G' just grabbed (on its new hold,
// carries nothing yet), 'B' rest on the new holds. R and G lie on a border between two phases: allowed on both sides of it.
export function stanceProblem(move, key) {
  if (key === 'R' && move.how === 'on') key = 'A'; if (key === 'G' && move.how === 'off') key = 'B'; // (nothing to let go, nothing to grab)
  const plain = (S) => ({ ...S, slots: undefined, scale: undefined, leanAt: undefined }); // (a stance has its 17 numbers)
  if (key === 'A' || key === 'B') return makeProblem(plain(key === 'A' ? move.before : move.after), 'rest', { passive: move.passive });
  const S = plain(key === 'R' ? (move.how === 'off' ? { ...move.before, next: { n: move.limb, at: move.from.p }, look: move.look.goal } : move.before) : { ...move.after, next: { n: move.limb, at: move.before.next.at } }); if (move.room) S.limbs = { ...S.limbs, [move.room.n]: move.room.air }; const pb = makeProblem(S, key, { passive: move.passive });
  if (!move.extra || move.how !== 'hold') return pb; const side = key === 'R' ? 0 : 1, wide = (v) => [...v.slice(0, 17), 0, 0, 0, ...(move.lean ? [v[17] ?? 1, v[18] ?? 1] : [])], placed = (v, P) => [P.xy[0], P.xy[1], ...v.slice(2)]; // (placed: the hip bone where this limb lets it be; the air frame does not know that limb)
  return { ...pb, eval: (v, opt = {}) => { const e = pb.eval(v, opt); if (!e.limits) return e; const air = evalFrame(move, 1, side, wide(opt.elastic ? placed(v, e.P) : v), { open: true, light: true, only: true }); return withLimits(e, new Map([...air.limits].filter(([k, x]) => x > 0 && !(e.limits?.get(k) > 0))), opt.open); },
    slopes: (v, e, opt = {}) => { const q = pb.slopes(v, e, opt); if (!q) return q; const more = [...e.limits.keys()].filter((k) => !q.L.has(k) && e.limits.get(k) > (opt.least ?? -Infinity)); if (!more.length) return q; // (the limits that come from the air frame: its own slopes, without the three numbers it has more)
      const air = problemAt(move, 1, side), w = wide(placed(v, e.P)), a = air.eval(w, { open: true, light: true, elastic: true }); if (!a.u) return q; const s = air.slopes(w, a, { steady: true, plain: true }); if (!s) return q; const own = extraLimits(move, 1, a.P, side); own.set('limb on its hold', 100 * a.P.lag - 1e-3);
      for (const [k, g] of extraSlopes(move, a.P, s.J, own, -Infinity, side)) s.L.set(k, k === 'limb on its hold' ? g.map((x) => 100 * x) : g); for (const k of more) if (s.L.has(k)) { const a = s.L.get(k), g = new Float64Array(q.K); for (let j = 0; j < q.K; j++) g[j] = j < 17 ? a[j] : a[j + 3] * pb.scale[j] / move.scale[j + 3]; q.L.set(k, g); } return q; } };
}

// The numbers of a stance for a problem that has the angles of the hands (stancePose.js HAND) and the stance not, or the other way round. A hand without a number (null or absent: it had another hold
// before) gets the one that keeps its wrist straightest on that body: WRIST = as climbers have it on a cut-in edge of a wall that leans over 20 degrees (Fischer 2024, mean of left and right). A first guess only.
const WRIST = -7, GUESSES = 8; // degrees, + = towards the palm · steps between along the wall and straight up
export function fitStance(pb, v) {
  if (pb.n === 17 || v.length > 19) return v.length === pb.n ? v : v.slice(0, pb.n); const w = [...v.slice(0, 17), v[17] ?? null, v[18] ?? null]; if (w[17] !== null && w[18] !== null) return w;
  for (const n of ['lh', 'rh']) { const i = 17 + HAND_AT[n]; if (w[i] !== null) continue; w[i] = 1; if (!pb.situation.limbs[n]?.lean) continue;
    let best = 1, least = Infinity; for (let k = 0; k <= GUESSES; k++) { w[i] = k / GUESSES; const a = pb.eval(w, { open: true, light: true }).P.ang[n], d = a ? Math.abs(a.wflex - WRIST) : Infinity; if (d < least) { least = d; best = w[i]; } } w[i] = best; }
  return w;
}

// ---- time ----
export const LIMBS = ['lh', 'rh', 'lf', 'rf'], flexOf = (P, n) => (n[1] === 'h' ? P.ang[n]?.eflex : P.ang[n]?.kflex) ?? 0; // degrees
export const turnOf = (A, B) => { let tr = 0; for (const k of ['r', 'u', 'f']) tr += dot(A[k], B[k]); return Same.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) / D; };
export function stepTime(p, q, air = 0, rate = RATE) { // seconds from pose p to pose q; air = part of the reach between them
  let limb = 0, back = 0; for (let i = 6; i < 9; i++) back = Math.max(back, Math.abs(p.w[i] - q.w[i]) / D); for (let i = 9; i < (p.leg ? LEAN_AT : 17); i++) limb = Math.max(limb, Math.abs(p.w[i] - q.w[i]) / D);
  if (p.lean) for (let i = LEAN_AT; i < LEAN_AT + 2; i++) limb = Math.max(limb, Math.abs(p.w[i] - q.w[i]) * p.lean / D); // (the hands on their holds)
  for (const n of LIMBS) limb = Math.max(limb, Math.abs(flexOf(p.P, n) - flexOf(q.P, n))); // knee and elbow themselves: nearly straight, a little of the hip already bends them a lot
  return Math.max(turnOf(p.P.pelvis, q.P.pelvis) / rate.turn, len(sub(p.P.X, q.P.X)) / rate.hip, back / rate.back, limb / rate.limb, air * REACH_TIME);
}

// ---- the curve ----
export const nearTurns = (a, b) => b.map((x, i) => (i === 3 || (i >= 9 && i <= 14) ? x - TAU * Math.round((x - a[i]) / TAU) : x)); // the same yaw of the pelvis / swivel / foot turn, at most half a turn from a
const stepOf = (a, b, scale = SCALE) => { let t = 0; for (let i = 0; i < scale.length; i++) t += Same.sq((a[i] - b[i]) / scale[i]); return Math.sqrt(t / 17); };
// The four stances (17 numbers) with the numbers of the path. What does nothing in a phase (the foot on the hold while the leg hangs free, and the other way round) stays as it is next to it
export function widen(move, S) {
  if (S.A.length === move.n) return S; const W = spread(move, S);
  for (const [k, phase, u] of [['A', 0, 0], ['R', 0, 1], ['G', 2, 0], ['B', 2, 1]]) { const pb = W[k] && problemAt(move, phase, u), F = pb?.situation.frame; if (!pb?.situation.carry) continue; const P = pb.eval(W[k], { open: true, light: true }).P; W[k] = [P.xy[0], P.xy[1], dot(sub(P.X, F.o), F.n), ...W[k].slice(3)]; } // (two contacts: the numbers say where the balance has put the body)
  return W;
}
function spread(move, S) {
  if (!move.lean) return spreadBody(move, S);
  // the angles of the hands: a number that does nothing in a stance (that hand cannot turn there) is the one of the nearest stance where it does
  const W = spreadBody(move, Object.fromEntries(Object.entries(S).map(([k, v]) => [k, v && v.slice(0, 17)]))), near = { A: 'ARGB', R: 'RAGB', G: 'GBRA', B: 'BGRA' };
  const own = (k, n) => ((k === 'A' || k === 'R' ? move.before : move.after).limbs[n]?.lean ? S[k]?.[17 + HAND_AT[n]] : undefined);
  for (const k in W) if (W[k]) W[k] = [...W[k], ...['lh', 'rh'].map((n) => { for (const q of near[k]) { const x = own(q, n); if (x !== undefined) return x; } return 1; })];
  return W;
}
function spreadBody(move, { A, R, G, B }) {
  if (move.how === 'hold') return Object.fromEntries(Object.entries({ A, R, G, B }).map(([k, v]) => [k, v && [...v, 0, 0, 0]]));
  const own = legSlots({}, move.limb), pick = (v) => own.map((i) => v[i]), put = (v, x, y) => { const w = [...v, ...y]; own.forEach((i, k) => { w[i] = x[k]; }); return w; };
  if (move.how === 'off') { const x = pick(R), y = pick(G || B); return { A: [...A, ...y], R: [...R, ...y], G: put(G || B, x, y), B: put(B, x, pick(B)) }; }
  const x = pick(G), y = pick(R || A); return { A: put(A, x, pick(A)), R: put(R || A, x, y), G: [...G, ...y], B: [...B, ...y] };
}
export function curve(C) { // clamped quadratic B-spline (de Boor), t = 0 .. spans
  const n = C.length - 2, K = [0, 0, 0]; for (let i = 1; i < n; i++) K.push(i); K.push(n, n, n);
  return (t) => {
    if (t <= 0) return C[0].slice(); if (t >= n) return C[n + 1].slice();
    const k = Math.min(n - 1, Math.floor(t)) + 2, d = [C[k - 2], C[k - 1], C[k]];
    for (let r = 1; r <= 2; r++) for (let j = 2; j >= r; j--) { const i = j + k - 2, a = (t - K[i]) / (K[i + 3 - r] - K[i]); d[j] = d[j].map((x, q) => d[j - 1][q] * (1 - a) + x * a); }
    return d[2];
  };
}
// The same curve with every span cut in two (knot insertion, by the blossom of the quadratic spline): n + 2 → 2n + 2 control points
export function halve(C) {
  const n = C.length - 2, K = [0, 0, 0], L = [0, 0, 0]; for (let i = 1; i < n; i++) K.push(i); for (let i = 1; i < 2 * n; i++) L.push(i / 2); K.push(n, n, n); L.push(n, n, n);
  const mix = (p, q, a) => p.map((x, i) => x * (1 - a) + q[i] * a);
  return Array.from({ length: 2 * n + 2 }, (_, i) => { const a = L[i + 1], b = L[i + 2], k = Math.min(n - 1, Math.floor(a)), part = (t, j, r) => (t - K[j]) / (K[j + 3 - r] - K[j]);
    return mix(mix(C[k], C[k + 1], part(a, k + 1, 1)), mix(C[k + 1], C[k + 2], part(a, k + 2, 1)), part(b, k + 2, 2)); });
}
// path = { C: control points, spans }. Place (span s, part q = 0..1) → { phase, u, v }; both sides of a phase border exist
export function placeOn(path, f, s, q) {
  const phase = path.spans[s], first = path.spans.indexOf(phase), n = path.spans.filter((x) => x === phase).length;
  return { phase, u: (s - first + q) / n, v: f(s + q) };
}
export function frames(path, m = 12) { // m steps per span; the border between two phases appears twice (once in each phase)
  if (path.more?.play && path.more.m === m) return withTurns(path, path.more.play.map(([t, phase, u, ...v]) => ({ phase, u, v, t }))); // (the poses as they are shown, with their times: pathPlay.js)
  const f = path.at || curve(path.C), out = [];
  for (let s = 0; s < path.spans.length; s++) for (let q = 0; q <= m; q++) if (q || !s || path.spans[s] !== path.spans[s - 1]) out.push(placeOn(path, f, s, q / m));
  if (path.more?.m !== m) return out;
  const put = new Map(); for (const [i, q] of path.more.at) (put.get(i) || put.set(i, []).get(i)).push(part(path, f, out[i - 1], out[i], q)); // (see fineFrames)
  return Object.assign(withTurns(path, out.flatMap((x, i) => [...(put.get(i) || []), x])), { uneven: true });
}
const withTurns = (path, list) => { const h = path.more.turns; if (h) list.forEach((f, i) => { f.turn = h[i]; }); return list; }; // (the turn of the head, where it had to be spread out: headTrack.js)
// the pose at part q of the way between two poses of the same phase
function part(path, f, a, b, q) { const u = a.u + (b.u - a.u) * q; return { phase: a.phase, u, v: f(path.spans.indexOf(a.phase) + u * path.spans.filter((x) => x === a.phase).length) }; }
// Poses to add between the frames of a finished path: { m, at: [[number of the frame after it, part of the way], …] }. The game draws straight lines in time between frames, and clock() only sees how
// far apart two frames are. A leg that comes off the straight position does nearly all of its bending in the last part of a step (the bend grows with the square root of what the hip gives), so the knee
// waited and then snapped at three times the speed limit (vert-1-C move 2: 9.6° in 14 ms of a step of 48 ms). A step is cut in two as long as its halves together take longer than the whole, or one half
// much longer than the other, and always when it lasts longer than LOOK_TIME (a snap in one corner of it can hide from its halves): then the limits of RATE hold for what is drawn. UNEVEN, DEEPEST: [assumption, numerical]. No pose changes, only when it is shown.
const UNEVEN = 0.02, DEEPEST = 8;
export function fineFrames(move, path, m = 60, only = null) { // only = [a, b]: just before the frames a … b - 1 (the work divided)
  const f = path.at || curve(path.C), at = [], see = (x) => ({ ...x, ...evalFrame(move, x.phase, x.u, x.v, { open: true, light: true }) }), pace = (a, b) => (b.phase === 1 ? b.u - a.u : paceOf(move.room, a, b)), time = (a, b) => Math.max(stepTime(a, b, pace(a, b)), turnOf(a.P.skull, b.P.skull) / HEAD_RATE); // (the head too, as in `timed`: it may turn far while the body hardly moves)
  const cut = (a, b, A, B, i, q0, q1, deep) => { // A, B = the two frames, a, b = the poses at parts q0 and q1 between them
    const T = time(a, b); if (!deep || T < LOOK_TIME / 16) return; const q = (q0 + q1) / 2, c = see(part(path, f, A, B, q)), x = time(a, c), y = time(c, b);
    if (T <= LOOK_TIME && x + y <= T * (1 + UNEVEN) && Math.abs(x - y) <= UNEVEN * T) return; cut(a, c, A, B, i, q0, q, deep - 1); at.push([i, q]); cut(c, b, A, B, i, q, q1, deep - 1);
  };
  const [i0, i1] = only || [0, Infinity], E = frames({ C: path.C, spans: path.spans }, m).map((x, i) => (i >= i0 - 1 && i < i1 ? see(x) : x)); for (let i = Math.max(1, i0); i < Math.min(E.length, i1); i++) if (E[i].phase === E[i - 1].phase) cut(E[i - 1], E[i], E[i - 1], E[i], i, 0, 1, DEEPEST);
  return { m, at };
}
// The straight lines A → R → G → B in the 17 numbers: the first guess of the planner, and what the path is compared with
// turn = what is added to the shortest turns: per stretch (A→R, R→G, G→B) { number: whole turns } (see wayRound)
export function straightPath(A, release, grab, B, turn = [{}, {}, {}]) {
  const near = (a, q, k) => { const w = nearTurns(a, q); for (const i in turn[k]) w[i] += TAU * turn[k][i]; return w; };
  const b = near(A, release, 0), g = near(b, grab, 1), c = near(g, B, 2), mix = (p, q, t) => p.map((x, i) => x + (q[i] - x) * t);
  return { spans: [0, 1, 2], end: c, at: (t) => (t <= 1 ? mix(A, b, t) : t <= 2 ? mix(b, g, t - 1) : mix(g, c, t - 2)) };
}

// Elbow and knee turn about the line from shoulder to hand / hip to foot. The shortest way round can lead straight through the body (knee inward) where the longer one is free, and no small
// change of a path gets it from one to the other. So for every turn of more than a quarter the first guess takes the way round with the lowest path cost.
const QUARTER = Math.PI / 2;
export function wayRound(move, A, release, grab, B, m = 8) {
  ({ A, R: release, G: grab, B } = widen(move, { A, R: release, G: grab, B }));
  const turn = [{}, {}, {}], value = () => { const path = straightPath(A, release, grab, B, turn); let sum = 0; for (const { phase, u, v } of frames(path, m)) sum += penalty(evalFrame(move, phase, u, v, { light: true }).cost); return sum; };
  let best = value();
  for (let k = 0; k < 3; k++) for (let i = 9; i <= 14; i++) {
    const P = straightPath(A, release, grab, B, turn), d = P.at(k + 1)[i] - P.at(k + 1e-12)[i]; if (Math.abs(d) < QUARTER) continue;
    turn[k][i] = d > 0 ? -1 : 1; const x = value(); if (x < best) best = x; else delete turn[k][i];
  }
  return turn;
}

// ---- the whole path at once ----
const penalty = (c) => (c >= LIMIT ? 10 + 100 * Math.min(5, c / LIMIT - 1) : c >= 300 ? 5 + (c - 300) / 100 : 0);
// Path cost of the spans s0..s1; stops when it is certainly above `bound`. ends = Map: the poses at the two outer borders do not depend on the control point that is being
// tried (their spline weight is 0): computed once, and used again only when all 17 numbers are exactly the same
export function pathValue(move, spans, Q, s0, s1, m, bound = Infinity, ends = null) {
  const air = spans.filter((x) => x === 1).length, f = curve(Q), path = { spans }; let sum = 0, p = null;
  for (let s = s0; s <= s1; s++) for (let q = 0; q <= m; q++) {
    if (!q && s > s0 && spans[s] === spans[s - 1]) continue;
    const { phase, u, v } = placeOn(path, f, s, q / m), edge = ends && ((s === s0 && !q) || (s === s1 && q === m)), old = edge && ends.get(s * 100 + q); let r;
    if (old && old.v.every((x, i) => x === v[i])) r = old.r; else { r = evalFrame(move, phase, u, v, { light: true }); if (edge) ends.set(s * 100 + q, { v, r }); }
    sum += penalty(r.cost); if (p) sum += stepTime(p, r, phase === 1 && q ? 1 / (m * air) : q ? paceOf(move.room, p, { phase, u }) : 0) * (r.cost < 300 ? r.cost : 1) + SPREAD * stepOf(p.w, r.w, move.scale);
    p = move.room ? { ...r, phase, u } : r; if (sum > bound) return sum;
  }
  return sum;
}
// The first guess as control points: to R (letting go), through the air to G (just grabbed), on to B. Without G the body hangs still in R while the limb moves
export function firstGuess(move, A, release, B, G = null, around = false) { // around: elbows and knees the way round that is free (wayRound), not always the shortest
  ({ A, R: release, G, B } = widen(move, { A, R: release, G, B })); const turn = around && G ? wayRound(move, A, release, G, B) : [{}, {}, {}], near = (a, q, k) => { const w = nearTurns(a, q); for (const i in turn[k]) w[i] += TAU * turn[k][i]; return w; };
  const spans = spansOf(move), n = spans.length, count = (p) => spans.filter((x) => x === p).length, b = near(A, release, 0), g = G ? near(b, G, 1) : b, c = near(g, B, 2), mix = (p, q, t) => p.map((x, i) => x + (q[i] - x) * t);
  const C = Array.from({ length: n + 2 }, (_, i) => { const t = i === 0 ? 0 : i === n + 1 ? n - 1e-9 : i - 0.5, s = Math.min(n - 1, Math.floor(t)), p = spans[s], u = (t - spans.indexOf(p)) / count(p); return p === 0 ? mix(A, b, u) : p === 1 ? mix(b, g, u) : mix(g, c, u); });
  C[0] = A.slice(); C[n + 1] = c.slice(); return C;
}
export function planPath(move, A, release, grab, B, { seed = 1, sweeps = 12, m = 5, evals = 350, sigma = 0.5, start = null, log = null } = {}) {
  ({ A, R: release, G: grab, B } = widen(move, { A, R: release, G: grab, B }));
  const spans = spansOf(move), n = spans.length, rng = makeRng(seed), count = (p) => spans.filter((x) => x === p).length;
  // first guess (elbows and knees the way round that is free): straight to R, on to G while the limb is in the air, on to B
  const line = straightPath(A, release, grab, B, wayRound(move, A, release, grab, B)), guess = start || ((phase, u) => line.at(phase + u));
  let C = Array.from({ length: n + 2 }, (_, i) => {
    const t = i === 0 ? 0 : i === n + 1 ? n - 1e-9 : i - 0.5, s = Math.min(n - 1, Math.floor(t)), p = spans[s]; return guess(p, (t - spans.indexOf(p)) / count(p));
  });
  C[0] = A.slice(); C[n + 1] = line.end.slice();
  const value = (Q, s0, s1, bound, ends) => pathValue(move, spans, Q, s0, s1, m, bound, ends);
  let total = value(C, 0, n - 1), step = sigma; log?.(0, total);
  for (let k = 1; k <= sweeps; k++) {
    const order = Array.from({ length: n }, (_, i) => i + 1); if (k % 2 === 0) order.reverse();
    for (const i of order) {
      const s0 = Math.max(0, i - 2), s1 = Math.min(n - 1, i), ends = new Map(), f = (v, o) => { const Q = C.slice(); Q[i] = v; return { cost: value(Q, s0, s1, o?.bound, ends), ok: true }; };
      const now = f(C[i]).cost, run = cmaRun(f, C[i], move.scale, rng, { sigma: step }); run.go(evals); if (run.best.cost < now) C[i] = Array.from(run.best.v);
    }
    const t = value(C, 0, n - 1); log?.(k, t);
    if (t < 5 && total - t < 0.01 * t && k > 4) { total = t; break; }
    total = t; if (t < 20) step = Math.max(0.15, step * 0.8);
  }
  return { C, spans, J: total, seed, passive: move.passive, limb: move.limb };
}

// ---- is there a path at all? RRT-Connect within one phase ----
// Phase 1: the place of the limb (u = 0 → 1) is an 18th number, so body and limb may move together (no momentum: a pose that is allowed may also be passed backwards).
const U_STEP = 0.15, U_GRID = 200; // part of the reach that counts as one typical step [assumption] · u rounded to this grid when a pose is checked
export function connect(move, phase, from, to, { seed = 1, tries = 20000, reach = 0.35, fine = 0.05 } = {}) {
  const air = phase === 1, N = move.n, W = move.scale, rng = makeRng(seed), pb = problemAt(move, phase, 0.5), why = new Map(); to = nearTurns(from, to);
  if (air) { from = [...from, 0]; to = [...to, 1]; }
  const stepOf = (a, b) => { let t = air ? Same.sq((a[N] - b[N]) / U_STEP) : 0; for (let i = 0; i < N; i++) t += Same.sq((a[i] - b[i]) / W[i]); return Math.sqrt(t / 17); };
  const fits = (q) => { const v = q.slice(0, N), e = evalFrame(move, phase, air ? Math.round(Math.max(0, Math.min(1, q[N])) * U_GRID) / U_GRID : 0.5, v); if (e.cost < 300) return true; let k = 'equilibrium', x = 0; for (const [q, y] of e.limits) if (y > x) { x = y; k = q; } why.set(k, (why.get(k) || 0) + 1); return false; };
  const mix = (p, q, t) => p.map((x, i) => x + (q[i] - x) * t);
  const free = (p, q) => { const n = Math.max(1, Math.ceil(stepOf(p, q) / fine)); for (let k = 1; k <= n; k++) if (!fits(mix(p, q, k / n))) return false; return true; };
  const ends = [fits(from), fits(to)]; why.clear();
  const trees = [[{ v: from, up: -1 }], [{ v: to, up: -1 }]];
  const grow = (T, x) => { // one step towards x: 0 = blocked, 1 = a step, 2 = there
    let near = 0, d = Infinity; T.forEach((q, i) => { const s = stepOf(q.v, x); if (s < d) { d = s; near = i; } });
    const y = d <= reach ? x : mix(T[near].v, x, reach / d); if (!free(T[near].v, y)) return 0; T.push({ v: y, up: near }); return d <= reach ? 2 : 1;
  };
  const back = (T) => { const o = []; for (let k = T.length - 1; k >= 0; k = T[k].up) o.push(T[k].v); return o; };
  let path = null, i = 0;
  if (ends[0] && ends[1]) for (; i < tries && !path; i++) {
    const a = rng.u(), m = mix(from, to, rng.u()), w = 0.5 + 2 * rng.u(), x = a < 0.1 ? to : a < 0.7 ? m.map((z, k) => (k < N ? z + rng.g() * W[k] * w : Math.max(0, Math.min(1, z + 0.2 * rng.g())))) : [...nearTurns(m, ((s) => m.map((y, k) => s[k] ?? y))(pb.start(rng))), ...(air ? [rng.u()] : [])], T = i % 2;
    if (!grow(trees[T], x)) continue;
    const z = trees[T].at(-1).v; let r; do r = grow(trees[1 - T], z); while (r === 1);
    if (r === 2) path = [...back(trees[0]).reverse(), ...back(trees[1]).slice(1)];
  }
  if (path) for (let k = 0; k < 400; k++) { // shortcuts
    const p = Math.floor(rng.u() * path.length), q = Math.floor(rng.u() * path.length), x = Math.min(p, q), y = Math.max(p, q); if (y - x > 1 && free(path[x], path[y])) path.splice(x + 1, y - x - 1);
  }
  return { ok: !!path, path, tries: i, ends, blocked: [...why].sort((p, q) => q[1] - p[1]).slice(0, 6) };
}

// ---- playback: a time for every frame ----
// Speed along the path as high as the speed limits allow, with a run-up of RUN_UP. During the reach the limb keeps one pace (its own speed curve is in limbAt), slower only where
// the body or a joint cannot keep up (an elbow or knee that leaves the straight position: it bends a lot for a little movement of the body).
export function clock(move, list) {
  return timed(Object.assign(list.map((f) => ({ ...f, ...evalFrame(move, f.phase, f.u, f.v, { open: true }) })), { uneven: list.uneven }), move.room);
}
export function timed(E, room = null) { // the same for frames that are evaluated already
  const n = E.length, air = E.filter((f) => f.phase === 1).length - 1;
  const need = [0]; for (let i = 1; i < n; i++) need.push(E[i].phase === 1 && E[i - 1].phase !== 1 || E[i].phase === 2 && E[i - 1].phase === 1 ? 0 : Math.max(stepTime(E[i - 1], E[i], E[i].phase === 1 ? (E.uneven ? E[i].u - E[i - 1].u : 1 / air) : paceOf(room, E[i - 1], E[i])), turnOf(E[i - 1].P.skull, E[i].P.skull) / HEAD_RATE)); // (the turn of the head only here, not in the search: the body may stand almost still while the eyes go to the next hold)
  // rate r = part of the full speed: r² changes by at most 2 · Δτ / RUN_UP over a piece that lasts Δτ at full speed
  const r = new Array(n).fill(1); r[0] = r[n - 1] = 0;
  for (let i = 1; i < n; i++) r[i] = Math.min(r[i], Math.sqrt(Same.sq(r[i - 1]) + 2 * need[i] / RUN_UP));
  for (let i = n - 2; i >= 0; i--) r[i] = Math.min(r[i], Math.sqrt(Same.sq(r[i + 1]) + 2 * need[i + 1] / RUN_UP));
  let t = 0; E[0].t = 0; for (let i = 1; i < n; i++) E[i].t = t += need[i] ? 2 * need[i] / (r[i] + r[i - 1]) : 0;
  return E;
}
export const LOOK_TIME = 1 / 120; // s: poses closer in time than this are not looked between (half a frame of a 60 Hz screen; at full speed a limb turns 1.7° in it, which hides at most 0.06 mm of a peak on half a metre) [assumption]
// The poses the game draws between two clocked frames that are further apart in time than LOOK_TIME: a knee that straightens does most of it in the last 1/100 of a span, and a limit can be broken
// there and nowhere else. To judge a path, together with E itself
export function drawnBetween(move, E, dt = LOOK_TIME) {
  return placesBetween(E, dt).map((p) => posed(move, p));
}
export function placesBetween(E, dt = LOOK_TIME) { // the same, only where they are: { t, phase, u, v, turn }
  const out = []; for (let i = 1; i < E.length; i++) { const T = E[i].t - E[i - 1].t, n = Math.ceil(T / dt - 1e-9); for (let k = 1; k < n; k++) out.push(placeAt(E.slice(i - 1, i + 1), E[i - 1].t + T * k / n)); } return out;
}
// The frame at time t (s): the 17 numbers between two clocked frames, evaluated in the phase they belong to → { phase, u, v, P, … }
export const poseAt = (move, E, t) => { const f = posed(move, placeAt(E, t)); if (f.phase === 1 && move.how === 'hold' && move.limb[1] === 'h') f.reach = reachOfHand(move, E); return f; };
// The whole reach of a hand, for drawing it (poseRig.js): { from, to } = forearm and wrist where it lets go and where it grabs ({ pro, wflex, wdev }, degrees), air = the poses in between ({ u, P }); null = not known
const reaches = new WeakMap();
function reachOfHand(move, E) {
  let q = reaches.get(E); if (q !== undefined) return q; const i = E.findIndex((f) => f.phase === 1), j = E.findLastIndex((f) => f.phase === 1), at = (f) => { const a = f && posed(move, f).P?.ang[move.limb]; return a && { pro: a.pro, wflex: a.wflex, wdev: a.wdev }; };
  const from = i > 0 && at(E[i - 1]), to = at(E[j + 1]); q = from && to ? { from, to, air: E.slice(i, j + 1).map((f) => ({ u: f.u, P: posed(move, f).P })) } : null; reaches.set(E, q); return q;
}
const posed = (move, { t, phase, u, v, turn }) => ({ t, phase, u, v, ...evalFrame(move, phase, u, v, { open: true, turn }) });
export function placeAt(E, t) {
  let i = E.findIndex((f) => f.t > t); if (i < 0) i = E.length - 1; const a = E[Math.max(0, i - 1)], b = E[i];
  const k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1, same = a.phase === b.phase, u = same ? a.u + (b.u - a.u) * k : b.u, v = same ? a.v.map((x, j) => x + (b.v[j] - x) * k) : b.v, turn = a.turn && b.turn ? a.turn.map((x, j) => x + (b.turn[j] - x) * k) : null;
  return { t, phase: b.phase, u, v, turn };
}
