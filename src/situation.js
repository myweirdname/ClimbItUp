// Step 1: a SITUATION = everything the stance cost (stanceCost.js) and the path search (movePath.js) need to know, as plain data: the body, the
// limbs on their holds, the holds that can be in the way, the stance frame and the next move. 
//
// It is made from the HOLDS only, never from where the body is now: the same holds give the same situation, however the climber got there. So a
// computed stance can be stored under a key (situationKey) and computed anywhere (worker, Node, beforehand).
//
//   once per character (main thread, needs the model):  body  = bodyData(climber)
//   once per wall and body (main thread, needs meshes): grips = gripsOf(wall.holds, body.foot)   → plain data per hold
//                                                        wallId = wallKey(wall.shape)
//   then, pure arithmetic:                              S     = makeSituation(body, grips, on, { frame, next, floor })
//                                                        { before, after, R, G } = moveSituations(body, grips, on, next, { frame, floor })
//                                                        key   = situationKey(S, { role, passive, wall: wallId })
//   on = { lh: holdId, rh: holdId, lf: holdId, rf: holdId } (a limb that is absent or null hangs free) · next = { n, hold: holdId | null }
//   The situation has no `wall`: whoever evaluates it adds the shape ({ ...S, wall: shape }), functions cannot go to a worker.
//
// STANCE FRAME: given by the caller and part of the key. In the game it is chosen at reset from the START holds and then stays (frame.js), and a
// move needs one frame for all its stances, so it is not derived from the current holds: frameOfStart().
import * as Same from './sameMath.js';
import { wristTarget, footTargets } from './rig.js';
import { gripWorld, HOLD_RADIUS } from './holds.js';
import { IDENT, standFrame } from './frame.js';
import { SHAPE, SHOE } from './thickness.js';
import { SIDE, PAIR } from './util.js';
import { COST_VERSION, INCUT, overhangOf, duoOf } from './stanceCost.js';
import { GRIP_AT } from './stancePose.js';
import { FINGERS_ON } from './makeRoom.js';

const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const arr = (v) => [v.x, v.y, v.z];
// fingers on the hold = above the wrist, back towards the wall (GRIP.hand in holds.js: the wrist is placed from this point)
// THE HAND ON AN OVERHANG. A cut-in hold (INCUT, stanceCost.js) is cut in as far as the wall leans over: its edge stays level and it carries straight up. The fingers hang over that edge, so the hand
// can turn about it, from flat along the wall to straight up. How far it does follows from the body: one free number per hand (stancePose.js HAND). lean = the largest turn (radians), from the shape of
// the hold; it is only there when it is not 0: vertical wall, slab and holds that are not cut in (they run along the wall, and so does the hand) keep their situation and its key.
export const leanOf = (type, out) => { const a = INCUT[type] ? overhangOf(out) : 0; return a > 1e-9 ? a : 0; };
// wrist → contact point, in the axes of the hold
export const contactOf = (wrist, up, out) => wrist.map((x, i) => x + up[i] * GRIP_AT[0] - out[i] * GRIP_AT[1]);
// REACH of the body from one contact (m), for the holds that can be in the way: the two longest limbs and the longest diagonal of the torso, plus
const HAND = 0.2; //  wrist to the finger tips on the hold [assumption]
const PAD = 0.25; //  thickness of the body, radius of the largest hold and the give of the shoulder girdle [assumption]; too large costs only time

// ---- from the game (main thread) ----

// Measured on the model and the meshes with three.js, that uses the functions of the browser: another browser gives other last digits (1e-16 m, 1e-12°), and with them another answer of the search. To the nanometre
// (as in the keys below) all browsers have the same body and the same holds. tools/sameMathTest.js explains the rest.
const tidy = (x) => (typeof x === 'number' ? Math.round(x * 1e9) / 1e9 + 0 : Array.isArray(x) ? x.map(tidy) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, tidy(y)])) : x);

// The body as plain data. c = a climber with a loaded character (character.js).
export function bodyData(c) {
  const M = c.torsoModel, local = (v) => [v.dot(M.r0), v.dot(M.u0), v.dot(M.f0)];
  const chest = M.seg.reduce((s, q) => s.add(q), M.seg[0].clone().set(0, 0, 0)), up = (o) => local(o.clone().add(chest));
  return { ...tidy({
    key: c.body.key, sex: c.body.sex,
    torso: { hip: { l: local(M.hip.lf), r: local(M.hip.rf) }, sh: { l: up(M.sh.lh), r: up(M.sh.rh) }, chest: local(chest), neck: up(M.neck), head: up(M.head), seg: M.seg.map(local) },
    arm: { lh: c.seg.lh.slice(), rh: c.seg.rh.slice() }, leg: { lf: c.seg.lf.slice(), rf: c.seg.rf.slice() },
    zero: c.anat.zero, rest: Object.fromEntries(['lh', 'rh'].map((n) => [n, arr(c.anat.rest[n])])), thick: c.thick,
  }), foot: Math.round(c.footSize.len * 1e12) / 1e12, shape: SHAPE[c.body.key] || null, ...(c.body.limber && { limber: c.body.limber }), ...(c.body.strong && { strong: c.body.strong }) }; // (the foot finer: half its length is part of the places in gripsOf, and half a nanometre would be rounded up in one browser and down in another)
}

// Everything a limb on a hold needs, per hold. Variants: '0' = alone on the hold, '-1' / '1' = left / right half (two hands or two feet on it).
// foot = length ankle → ball of this body. Needs the hold meshes (rig.js holdBox).
export function gripsOf(holds, foot) {
  const size = { len: foot };
  const variants = (make) => Object.fromEntries([['0', make(0, false)], ['-1', make(-1, true)], ['1', make(1, true)]]);
  return Object.fromEntries(holds.map((hold) => {
    const F = hold.frame || IDENT;
    return [hold.id, {
      id: hold.id, type: hold.type, pos: arr(hold.pos), r: HOLD_RADIUS[hold.type], side: arr(F.side), up: arr(F.up), out: arr(F.n), ...(hold.rot ? { turn: tidy(hold.rot) } : {}), // (turn: how far its shape is turned in its panel (radians), for a hand or foot that comes to it, ownHold.js)
      hand: variants((side, shared) => arr(wristTarget(hold, side, shared))),
      foot: variants((side, shared) => {
        const t = footTargets(hold, side, shared, size);
        return tidy({ ankle: arr(t.ankle), ball: arr(t.toe.clone().sub(t.ankle).setLength(foot).add(t.ankle)) });
      }),
    }];
  }));
}

// The stance frame as plain data, from a frame.js Frame (e.g. climber.standF)
export const frameData = (F) => ({ o: arr(F.o), u: arr(F.u), v: arr(F.v), n: arr(F.n) });
// The stance frame a climber gets when starting on these holds (as ClimberState.resetHolds). Uses the wall shape in use (wallShape.js wall.use).
export const frameOfStart = (start) => frameData(standFrame(LIMBS.filter((n) => start[n]).map((n) => gripWorld(start[n], n[1] === 'h'))));

// ---- pure: no three.js objects from here on ----

const variantOf = (on, n) => (on[PAIR[n]] === on[n] ? String(SIDE[n]) : '0');
function gripOf(grips, id) {
  const g = grips[id];
  if (!g) throw new Error(`situation: unknown hold ${id}`);
  return g;
}
// The limb n on its hold of `on`
function limbOn(grips, on, n) {
  const g = gripOf(grips, on[n]), v = variantOf(on, n), L = { type: g.type, side: g.side.slice(), up: g.up.slice(), out: g.out.slice(), ...(g.turn ? { turn: g.turn } : {}) };
  if (n[1] === 'h') {
    L.wrist = g.hand[v].slice(); L.p = contactOf(L.wrist, L.up, L.out); const lean = leanOf(g.type, L.out); if (lean) L.lean = lean; if (v !== '0' && FINGERS_ON[g.type]) L.part = FINGERS_ON[g.type]; // (wrist = with the hand along the wall)
  } else { L.p = g.foot[v].ball.slice(); if (INCUT[g.type] && overhangOf(g.out) > 1e-9) L.hook = 2; } // (hook: the toes can pull over the edge of this hold, stanceCost.js; nothing is added on any other hold, so those keys stay)
  return L;
}
// Joint target (wrist / ankle) of the next move, from the holds as they are before it
function nextOf(grips, on, next) {
  if (!next || next.hold == null) return null; // (letting go: there is no target)
  const g = gripOf(grips, next.hold), v = on[PAIR[next.n]] === next.hold ? String(SIDE[next.n]) : '0';
  return { n: next.n, at: (next.n[1] === 'h' ? g.hand[v] : g.foot[v].ankle).slice() };
}

export function reachOf(body) {
  const d = (a, b) => Same.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), t = body.torso;
  const arm = Math.max(...Object.values(body.arm).map(([a, b]) => a + b)) + HAND, leg = Math.max(...Object.values(body.leg).map(([a, b]) => a + b)) + body.foot;
  const diag = Math.max(...[t.sh.l, t.sh.r].flatMap((s) => [t.hip.l, t.hip.r].map((h) => d(s, h))));
  return 2 * Math.max(arm, leg) + diag + PAD;
}
// The holds the body can touch: within reach of EVERY contact that carries (the body hangs on all of them at once), in a fixed order. The limb of
// the next move does not count, so R and G of a move get the same holds.
function obstaclesOf(body, grips, on, limbs, moving) {
  const R = reachOf(body), at = LIMBS.filter((n) => limbs[n] && n !== moving).map((n) => limbs[n].p);
  return Object.values(grips)
    .filter((g) => at.every((p) => Same.sq(g.pos[0] - p[0]) + Same.sq(g.pos[1] - p[1]) + Same.sq(g.pos[2] - p[2]) < R * R))
    .sort((a, b) => a.pos[0] - b.pos[0] || a.pos[1] - b.pos[1] || a.pos[2] - b.pos[2])
    .map((g) => ({ p: g.pos.slice(), r: g.r, own: LIMBS.filter((n) => limbs[n] && on[n] === g.id) }));
}

export function makeSituation(body, grips, on, { frame, next = null, floor = null } = {}) {
  if (!frame) throw new Error('situation: no stance frame');
  const limbs = {};
  for (const n of LIMBS) if (on[n] != null) limbs[n] = limbOn(grips, on, n);
  return { body, limbs, floor, frame, next: nextOf(grips, on, next), obstacles: obstaclesOf(body, grips, on, limbs, next?.n) };
}

// A move: before / after = the situations of its two rest stances (after: with the holds in the way that go with the move) and R / G = letting go and just grabbed (stanceCost.js roles). The limbs
// that do not move stand still, except a partner on the same hold: it makes room before the other comes and takes the middle again after the other has gone, as a part of the move (makeRoom.js).
// So in R and G it stands on its own half, in the stance next to the shared hold and in the other one alike. Without a shared hold R = before and G = after.
// next.hold == null (letting go): after = G = null.
export function moveSituations(body, grips, on, next, opts) {
  const R = makeSituation(body, grips, on, { ...opts, next });
  if (!R.next) return { before: R, after: null, R, G: null };
  const then = { ...on, [next.n]: next.hold }, limbs = { ...R.limbs, [next.n]: limbOn(grips, then, next.n) }, G = { ...R, limbs, obstacles: obstaclesOf(body, grips, then, limbs, next.n) };
  const p = PAIR[next.n], joins = on[p] != null && on[p] === next.hold, leaves = on[p] != null && on[p] === on[next.n]; if (!joins && !leaves) return { before: R, after: G, R, G };
  const own = limbOn(grips, then, p), put = (S) => ({ ...S, limbs: { ...S.limbs, [p]: own } }); // (own: where the partner stands after the move: on its half when the other joins, in the middle when the other has left)
  return joins ? { before: R, after: put(G), R: put(R), G: put(G) } : { before: R, after: put(G), R, G };
}

// The stance in the middle of a move for which only ONE hand carries: between two hands and two hands she hangs on it, the other hand and both legs free. Letting go and grabbing while she hangs
// quite still asks too much of shoulder and trunk; the swing between the three is a movement and does not exist yet. null = more than one contact carries (or a foot): no hang needed.
export function hangSituation(body, grips, on, limb, opts) {
  const rest = LIMBS.filter((n) => n !== limb && on[n] != null); if (rest.length !== 1 || rest[0][1] !== 'h') return null;
  return makeSituation(body, grips, { [rest[0]]: on[rest[0]] }, opts);
}

// The situations of a whole move as the path search wants them (movePath.js makeMove: before, after) and those of its two stances: R = letting go, G = just grabbed.
//   from hold to hold: R = before, G = after · a FOOT that lets go (hold null): G = null, it hangs free as in the rest stance after it · a free foot that grabs: R = null
export function pathSituations(body, grips, on, { n, hold }, opts) {
  if (hold == null) {
    const before = makeSituation(body, grips, on, opts), after = makeSituation(body, grips, { ...on, [n]: null }, opts), hands = ['lh', 'rh'].filter((h) => before.limbs[h]).map((h) => before.limbs[h].p);
    return { before, after, R: { ...before, next: { n, at: before.limbs[n].p }, look: hands[0].map((_, i) => hands.reduce((s, p) => s + p[i], 0) / hands.length) }, G: null };
  }
  const { before, after, R, G } = moveSituations(body, grips, on, { n, hold }, opts);
  return { before, after, R: on[n] == null ? null : R, G };
}

// ---- keys ----

// The same text for the same data: sorted keys, numbers to 1e-9 (no difference between -0 and 0)
export function canon(x) {
  if (typeof x === 'number') return Number.isFinite(x) ? String(Math.round(x * 1e9) / 1e9 + 0) : String(x);
  if (Array.isArray(x)) return `[${x.map(canon).join()}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).filter((k) => x[k] !== undefined && typeof x[k] !== 'function').sort().map((k) => `${k}:${canon(x[k])}`).join()}}`;
  return JSON.stringify(x ?? null);
}
// 64 bits from two FNV-1a runs (Fowler–Noll–Vo, public domain) with different starting values; against accidents, not against attacks
export function hash(s) {
  let a = 0x811c9dc5, b = 0x050c5d1f;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x01000193);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
// The wall as a short text: all faces of its blocks (hallShape.js), else its name (planes). The crash pad is in the situation (floor).
export function wallKey(shape) {
  if (!shape.blocks) return canon([shape.name, shape.o && arr(shape.o), shape.n && arr(shape.n)]);
  const text = (blocks) => hash(canon(blocks.map((B) => B.faces.map((f) => [f.real, f.pts.map(arr)])))), later = shape.blocks.filter((B) => B.later), first = text(shape.blocks.filter((B) => !B.later));
  return later.length ? `${first}+${text(later)}@${Math.min(...later.map((B) => B.box.min.x))}` : first; // (later: sections behind the passage, layout.js; '@' = where they begin)
}
// The part of the wall that counts for a situation: what stands behind the passage only when the body can come there. So a new section there leaves all other answers valid.
function wallPart(wall, S) {
  const [first, from] = wall.split('@'); if (from === undefined) return wall;
  const R = reachOf(S.body); return LIMBS.some((n) => S.limbs[n] && S.limbs[n].p[0] + R > +from) ? first : first.split('+')[0];
}
const BODY_HASH = new WeakMap();
// The shoe decides where a foot can stand (stancePose.js), so another shoe must give another key. The shoe that the stored answers (hall/moves/*.json,
// browser storage) were computed with adds nothing, so their keys stay; any other shoe is added to the body part. Do NOT update this number after a
// change of the shoe unless the saved sets have been computed again with it.
const SHOE_OF_SAVED = { 'ErikaArcher.glb': '2d9539622f4990b0' };
function bodyKey(body) {
  const shoe = SHOE[body.key], h = shoe && hash(canon(shoe));
  return hash(canon(body)) + (!h || h === SHOE_OF_SAVED[body.key] ? '' : `+${h}`);
}
// cost version · passive variant · body (with its shoe) · wall · role · everything in the situation that the result depends on. The role 'rest' does not look at the
// next move (stanceCost.js), so `next` is left out there; build rest situations without it, else the holds in the way can differ.
export function situationKey(S, { role = 'rest', passive = 'balance', wall, version = COST_VERSION } = {}) {
  if (!wall) throw new Error('situation: no wall key');
  let body = BODY_HASH.get(S.body);
  if (!body) BODY_HASH.set(S.body, body = bodyKey(S.body));
  const { limbs: whole, floor, frame, next, obstacles, stand } = S, limbs = Object.fromEntries(Object.entries(whole).map(([n, { turn, ...L }]) => [n, L])); // (the turn of a hold belongs to its place, and no stance looks at it: not in the key)
  // (stand: how far standing feet may turn, footStance.js; absent = nothing in the key · room: two on one hold, makeRoom.js: answers from before that are not used again; raise it when the making of room changes)
  return [version, passive, S.body.key, body, wallPart(wall, S), role, hash(canon({ limbs, floor, frame, next: role === 'rest' ? null : next, obstacles, ...(stand && Object.keys(stand).length ? { stand } : {}), ...(duoOf(S) ? { room: 1 } : {}) }))].join('|');
}
