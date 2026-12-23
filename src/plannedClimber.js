// Step 1, part 2: the climber with the NEW body: every stance is the cheapest one the forces allow (stanceCost.js), every move one path that was optimised as a whole (movePath.js).
// Only behind ?wall=hall&problem=vert-1&body=new (main.js); without body=new nothing of this file is loaded.
//
// Takes from RigClimber only loading, skeleton and measurements. Every frame is a complete pose, drawn by drawPose (poseRig.js): the pelvis comes from the path, the time from its
// clock. No wallSafe, no push, no animation: what is wrong in the path is wrong in the picture.
//
// STATES   rest → moves → rest, and rest → thinks → moves when the answer still has to be computed (moves.request, see plannedMoves.js).
//   A click while she moves is the NEXT move: judged at once from the stance she is going to, started when she is there. A new click replaces the one that waits.
// A MOVE   is allowed when it is known to be possible. Refused: nothing changes, she stays where she is. "Too far" is certain (lengthOk); "can't find" is what the whole search did
//   not find, which is no proof. When she can only hold it with a foot off, that foot comes off first (answer.steps: two movements in a row), with a notice. A hand never does.
// AHEAD    from the moment a move begins, likely next moves from the stance she is going to are computed in the background (freeMoves.js).
// Stamina and falling are off in the hall.
import * as THREE from 'three';
import { RigClimber } from './rigClimber.js';
import { Climber } from './climber.js';
import { LIMBS, isHand, contactPoint } from './rules.js';
import { PAIR } from './util.js';
import { wp, wristTarget } from './rig.js';
import { wall } from './wallShape.js';
import { bodyData, gripsOf, frameData, makeSituation, pathSituations, situationKey, wallKey } from './situation.js';
import { makeProblem } from './stanceCost.js';
import { makeMove, frames, poseAt } from './movePath.js';
import { drawPose, gripsAt } from './poseRig.js';

const SAY = { far: 'Too far from your other holds', unknown: 'Not computed yet', stance: "Can't find a way to hold that", path: "Can't get there from here", 'loose limb': 'Letting go of a hold is not possible yet',
  old: 'The saved moves do not belong to this version', think: 'Thinking…', foot: 'Foot comes off first' };
const NEAR_WALL = 0.1; // m: the hip bone is never nearer to the wall (as the cheap rules study) [assumption]
const V = (a) => new THREE.Vector3(...a);

export class PlannedClimber extends RigClimber {
  // moves = SavedMoves (plannedMoves.js), holds = all holds of the wall, floor = height of the crash pad (m)
  // groups = hold id → name of its problem
  constructor(scene, file, { moves, holds, floor, groups = {} }) {
    super(scene, file);
    this.ownRules = true; // testMode.js: nothing is allowed that this class refuses
    Object.assign(this, { moves, floor, byId: new Map(holds.map((h) => [h.id, h])), wallHolds: holds, groups, rest: null, move: null, next: null, queue: [], notice: '' });
  }
  get phase() { return this.move ? 'moves' : this.next ? 'thinks' : 'rest'; }
  get thinking() { return this.phase === 'thinks'; }

  // ---- situations: from the holds only ----
  options() { return { frame: this.frame0, floor: this.floor }; }
  key(S, role, version) { return situationKey(S, { role, passive: this.moves.passive, wall: this.wallId, version }); } // (version: of what it is compared with, plannedMoves.js)
  poseOf(rest) { return makeProblem({ ...makeSituation(this.data, this.grips, rest.on, this.options()), wall: wall.shape }, 'rest', { passive: this.moves.passive }).eval(rest.v, { open: true, light: true }).P; }

  reset(start) {
    if (!this.ready) { this.pendingStart = start; return; }
    Climber.prototype.reset.call(this, start); // holds, stance frame
    if (!this.data) { this.data = bodyData(this); this.grips = gripsOf(this.wallHolds, this.data.foot); this.wallId = wallKey(wall.shape); }
    this.frame0 = frameData(this.standF); this.reachable = new Map(); this.move = this.next = null; this.queue = []; this.stand = null;
    this.moves.open?.({ body: this.data, grips: this.grips, frame: this.frame0, floor: this.floor, shape: wall.shape, wallId: this.wallId, groups: this.groups });
    this.mixer.stopAllAction(); this.dqs.on = this.fix.dqs;
    const on = Object.fromEntries(LIMBS.map((n) => [n, start[n] ? start[n].id : null])), rest = this.moves.start(on), old = rest && this.key(makeSituation(this.data, this.grips, on, this.options()), 'rest', rest.version) !== rest.key;
    this.rest = old ? null : rest; this.character.visible = !!this.rest; // (without a computed stance there is nothing true to draw)
    if (!this.rest) { this.notice = old ? SAY.old : 'No computed start for this problem yet'; return; }
    this.stand = this.poseOf(this.rest); this.draw(); this.updateDerivedRig(1); this.comVel.set(0, 0, 0); this.moves.ahead?.(this.rest);
  }

  // ---- what is allowed ----
  // The stance the next move starts from, and what is known about a move from there: { ok, reason, answer } (ok null = not known)
  get base() { return this.queue.length ? this.queue.at(-1).end : this.move ? this.move.answer.end : this.rest; }
  judge(n, hold) {
    const from = this.base; if (!from) return { ok: false, reason: SAY.unknown }; if (!hold) return { ok: false, reason: SAY['loose limb'] };
    if (from.on[n] === hold.id) return { ok: false, reason: 'Already on that hold' };
    for (const q of LIMBS) if (q !== n && from.on[q] === hold.id && isHand(q) !== isHand(n)) return { ok: false, reason: isHand(q) ? 'Your hand is there' : 'Your foot is there' };
    const answer = this.moves.get(from, n, hold.id); if (answer) return answer.ok ? { ok: true, answer } : { ok: false, answer, reason: this.whyNot(answer) };
    if (this.moves.quick) { const q = this.moves.quick(from.on, n, hold.id); return q.state === 'no' ? { ok: false, reason: q.text } : { ok: null, reason: SAY.unknown }; }
    return this.lengthOk(from, n, hold.id) ? { ok: null, reason: SAY.unknown } : { ok: false, reason: SAY.far };
  }
  whyNot({ why, text, blocked }) { if (text) return text; const what = why === 'stance' && [...new Set((blocked || []).flatMap(([, list]) => (list || []).slice(0, 1).map((q) => (Array.isArray(q) ? q[0] : q))))].filter((q) => typeof q === 'string'); return SAY[why] + (what?.length ? ` (${what.join(', ')})` : ''); }
  check(n, hold) { const j = this.judge(n, hold); return { ok: j.ok === true || (j.ok === null && !!this.moves.request), reason: j.reason || '' }; }
  // A limb for a hold when none is chosen: first one that is known to be able to
  autoPick(hold) { const known = LIMBS.filter((n) => this.judge(n, hold).ok === true); return known.length ? known.sort((a, b) => this.rootPos(a).distanceTo(hold.pos) - this.rootPos(b).distanceTo(hold.pos))[0] : super.autoPick(hold); }
  // Is there any place of the hip bone from which every limb can reach its hold, stretched out? If not, no stance exists: that is certain. (nearest point of balls and planes by
  // projecting in turn; a ball = longest line from the hip bone to the wrist, or to the ball of the foot)
  lengthOk(from, n, id) {
    const key = `${from.key}#${n}#${id}`; let ok = this.reachable.get(key); if (ok !== undefined) return ok;
    const { body, limbs, frame: F } = makeSituation(this.data, this.grips, { ...from.on, [n]: id }, this.options()), size = (v) => Math.hypot(...v), most = (q) => Math.max(size(q.l), size(q.r)), up = F.n;
    const balls = LIMBS.filter((q) => limbs[q]).map((q) => (isHand(q) ? { c: V(limbs[q].wrist), r: most(body.torso.sh) + body.arm[q][0] + body.arm[q][1] + 0.02 } : { c: V(limbs[q].p), r: most(body.torso.hip) + body.leg[q][0] + body.leg[q][1] + body.foot }));
    const p = balls.reduce((s, b) => s.add(b.c), new THREE.Vector3()).divideScalar(balls.length), N = V(up), d = N.dot(V(F.o)) + NEAR_WALL; ok = false;
    for (let k = 0; k < 400 && !ok; k++) { let gap = 0; for (const b of balls) { const l = p.distanceTo(b.c); if (l > b.r) { gap = Math.max(gap, l - b.r); p.lerpVectors(b.c, p.clone(), b.r / l); } } const s = N.dot(p) - d; if (s < 0) { gap = Math.max(gap, -s); p.addScaledVector(N, -s); } ok = gap < 1e-4; }
    this.reachable.set(key, ok); return ok;
  }
  // Colour of a hold (main.js): white = possible, weak white = not computed, blinking = being computed, red = no. limb = the chosen limb or null
  tint(limb, hold, hovered) {
    if (this.thinking && this.next.hold === hold) return { ok: true, light: 0.35 + 0.35 * Math.sin(performance.now() / 150) };
    if (!this.base || (!limb && !hovered)) return null;
    const all = (limb ? [limb] : LIMBS).map((n) => this.judge(n, hold).ok);
    if (all.includes(true)) return { ok: true, light: hovered ? 0.6 : 0.35 }; if (all.includes(null)) return { ok: true, light: hovered ? 0.2 : 0.08 };
    return hovered ? { ok: false, light: 0.9 } : null;
  }

  // ---- moves ----
  startMove(n, hold) {
    const j = this.judge(n, hold), { request } = this.moves;
    if (j.ok === false || (j.ok === null && !request)) return { ok: false, reason: j.reason };
    this.moves.cancel?.(); const q = this.next = { limb: n, hold, answer: j.answer || null };
    if (!q.answer) request(this.base, n, hold.id).then((a) => { // (null: stopped · another click or a reset has replaced it meanwhile: the answer is not used)
      if (this.next !== q) return; if (a?.ok) q.answer = a; else { this.next = null; this.notice = a ? this.whyNot(a) : SAY.unknown; }
    }, (e) => { console.error(e); if (this.next === q) { this.next = null; this.notice = SAY.unknown; } });
    if (this.move && q.answer) this.notice = 'Next move chosen'; else if (!this.move && q.answer) this.begin();
    return { ok: true };
  }
  begin() {
    const { answer } = this.next; this.next = null; this.queue = answer.steps?.slice() || [answer]; if (answer.drop) this.notice = SAY.foot;
    if (!this.step()) { this.queue = []; this.notice = SAY.old; return; }
    this.moves.ahead?.(this.base);
  }
  step() { // the next movement of the queue; false = it does not belong to these holds
    const answer = this.queue.shift(), { limb } = answer, hold = this.byId.get(answer.to) || null, { before, after } = pathSituations(this.data, this.grips, this.rest.on, { n: limb, hold: answer.to }, this.options());
    if (this.key(before, 'R', answer.version) !== answer.keyR || this.key(after, 'G', answer.version) !== answer.keyG) return false;
    const move = makeMove({ limb, before: { ...before, wall: wall.shape }, after: { ...after, wall: wall.shape } }, { passive: this.moves.passive });
    // (a path from before the moving limb had numbers of its own, movePath.js: it keeps exactly to its fixed way = zeros)
    const more = Math.max(0, (move.n || 0) - answer.path.C[0].length), path = more && move.how === 'hold' ? { ...answer.path, C: answer.path.C.map((q) => [...q, ...new Array(more).fill(0)]) } : answer.path;
    const clocked = frames(path, answer.frames).map((f, i) => ({ ...f, t: answer.time[i] })); // (the times were computed with the path: clock() takes too long for one frame)
    this.move = { answer, limb, hold, move, clocked, holds: Object.fromEntries(LIMBS.map((n) => [n, this.limbs[n].hold])), t: 0, end: clocked.at(-1).t };
    const l = this.limbs[limb]; l.move = { from: l.pos.clone(), to: hold ? contactPoint(hold, limb) : l.pos.clone(), hold, t: 0, dur: this.move.end }; return true;
  }
  arrive() {
    const { limb, hold, answer } = this.move, l = this.limbs[limb]; this.move = null; this.rest = answer.end; this.stand = this.poseOf(this.rest);
    l.hold = hold; l.move = null; for (const n of [limb, PAIR[limb]]) if (this.limbs[n].hold) this.limbs[n].pos.copy(contactPoint(this.limbs[n].hold, n));
  }

  // ---- per frame ----
  update(dt) {
    if (!(dt > 0) || !this.ready || !this.rest) return;
    if (this.move && (this.move.t += dt) >= this.move.end) this.arrive();
    if (!this.move && this.queue.length) this.step();
    if (!this.move && this.next) { if (this.next.answer) this.begin(); else this.notice = this.moves.thought?.() || SAY.think; }
    this.draw(); this.updateDerivedRig(dt); this.updateStamina(dt); this.updateMarker();
  }
  draw() {
    const m = this.move; if (!m) { this.pose0 = this.stand; drawPose(this, this.stand, gripsAt(Object.fromEntries(LIMBS.map((n) => [n, this.limbs[n].hold])))); return; }
    const f = poseAt(m.move, m.clocked, m.t), l = this.limbs[m.limb]; this.pose0 = f.P; l.move.t = m.t / m.end; l.hold = f.phase === 0 ? m.holds[m.limb] : f.phase === 2 ? m.hold : null; // (holding on until it lets go, and again from the moment it grabs)
    drawPose(this, f.P, gripsAt(m.holds, { limb: m.limb, to: m.hold }, f)); if (f.phase === 1) l.pos.copy(wp(this.B[m.limb][2]));
  }
  // Every pose is in balance (hard limit of the cost); the strain on the hands is not turned into stamina yet
  updateStamina() { this.balance = 0; this.load = 0; this.stamina = 100; }
  finishFrame() {}
  // m: hand = wrist against its place on the hold, foot = ankle against the computed pose (the foot has no fixed place for the ankle)
  limbError(n) { const l = this.limbs[n]; if (!this.ready || !l.hold || !this.pose0) return 0; return wp(this.B[n][2]).distanceTo(isHand(n) ? wristTarget(l.hold, n === 'lh' ? -1 : 1, this.limbs[PAIR[n]].hold === l.hold) : V(this.pose0.an[n])); }
}
