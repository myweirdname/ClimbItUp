// The climber: every stance is the cheapest one the forces allow (stanceCost.js), every move one path that was optimised as a whole (movePath.js).
//
// Loading, skeleton and measurements: character.js. Every frame is a complete pose, drawn by drawPose (poseRig.js): the pelvis comes from the path, the time from its
// clock. No safety net, no push, no animation: what is wrong in the path is wrong in the picture.
//
// STATES   rest → moves → rest, and rest → thinks → moves when the answer still has to be computed (moves.request, see plannedMoves.js).
//   A click while she moves is the NEXT move: judged at once from the stance she is going to, started when she is there. A new click replaces the one that waits.
// A MOVE   is allowed when it is known to be possible. Refused: nothing changes, she stays where she is. "Too far" is certain (lengthOk); "can't find" is what the whole search did
//   not find, which is no proof. When she can only hold it with a foot off, that foot comes off first (answer.steps: two movements in a row), with a notice. A hand never does.
//   A second click on the hold she is thinking about changes nothing. Any hold of the hall can be chosen, of whatever route (a bouldering hall: climbing sideways is the point).
//   A misclick costs nothing: stopThinking() drops the computation, another click replaces it. thinkingAbout = what she is computing now, for the screen.
// NO START  a problem without a computed start stance: she stands on the pad in front of it, noStart says why, no move is accepted.
//   While a start is being worked out (moves.first) noStart says so, and she steps onto the wall when it is there; choosing another problem stops it.
// AHEAD    from the moment a move begins, likely next moves from the stance she is going to are computed in the background (freeMoves.js).
// There is no stamina and no falling (yet): every pose is in balance (hard limit of the cost), what the strain on the hands does to the player comes later.
import * as Same from './sameMath.js';
import * as THREE from 'three';
import { ClimberState } from './climberState.js';
import { initCharacter, characterMethods } from './character.js';
import { LIMBS, isHand, contactPoint } from './limbNames.js';
import { partnerAt } from './makeRoom.js';
import { PAIR, addMethods } from './util.js';
import { wp, wristTarget, rotateWorld } from './rig.js';
import { wall } from './wallShape.js';
import { bodyData, gripsOf, frameData, makeSituation, pathSituations, situationKey, wallKey } from './situation.js';
import { makeProblem } from './stanceCost.js';
import { wristPlay } from './moveRules.js';
import { makeMove, frames, poseAt } from './movePath.js';
import { drawPose, gripsAt } from './poseRig.js';
import { roomOf, planesNear, bodyOf } from './cloth.js';

const SAY = { far: 'Too far from your other holds', unknown: 'Not computed yet', stance: "Can't find a way to hold that", path: "Can't get there from here", 'loose limb': 'A hand only lets go to take another hold', hanging: 'That foot hangs free already',
  old: 'The saved moves do not belong to this version', start: 'No computed start for this problem yet', starting: 'Working out how to start…', stopped: 'Stopped thinking', tried: 'Not found from this stance', failed: 'Computing this move failed – click again to retry', think: 'Thinking…', foot: 'Foot comes off first' };
const NEAR_WALL = 0.1; // m: the hip bone is never nearer to the wall (as the cheap rules study) [assumption]
const STAND_OFF = 0.8; // m in front of the foremost start hold: where she stands on the pad when there is no computed start [assumption]
const BRIGHT = [0.55, 0.8], WEAK = [0.18, 0.3]; // light of a hold, and when it is pointed at [assumption: chosen by eye from screenshots]
const ARM_OUT = 0.15;  // sideways share of the direction of a hanging arm, to keep it beside the hips [assumption]
const V = (a) => new THREE.Vector3(...a);

export class PlannedClimber extends ClimberState {
  // moves = SavedMoves (plannedMoves.js), holds = all holds of the wall, floor = height of the crash pad (m)
  // groups = hold id → name of its problem · top = the hold that ends the climb (state 'top'), null = none does (the hall has its own message)
  constructor(scene, file, { moves, holds, floor, groups = {}, top = null }) {
    super(scene);
    initCharacter(this, scene, file);
    Object.assign(this, { moves, floor, byId: new Map(holds.map((h) => [h.id, h])), wallHolds: holds, groups, top, noStart: '', turn0: null, rest: null, move: null, next: null, queue: [], notice: '', efforts: [] }); // (efforts: of every move she made since the start, effortBar.js)
  }
  get phase() { return this.move ? 'moves' : this.next ? 'thinks' : 'rest'; }
  get thinking() { return this.phase === 'thinks' || !!this.starting; }

  // ---- situations: from the holds only ----
  options() { return { frame: this.frame0, floor: this.floor }; }
  key(S, role, version) { return situationKey(S, { role, passive: this.moves.passive, wall: this.wallId, version }); } // (version: of what it is compared with, plannedMoves.js)
  poseOf(rest) { return makeProblem({ ...makeSituation(this.data, this.grips, rest.on, this.options()), wall: wall.shape }, 'rest', { passive: this.moves.passive }).eval(rest.v, { open: true, light: true }).P; }

  reset(start) {
    if (!this.ready) { this.pendingStart = start; return; }
    this.starting?.cancel(); this.starting = null;
    this.efforts = []; this.resetHolds(start); // holds, stance frame
    if (!this.data) { this.data = bodyData(this); this.grips = gripsOf(this.wallHolds, this.data.foot); this.wallId = wallKey(wall.shape); }
    this.frame0 = frameData(this.standF); this.reachable = new Map(); this.move = this.next = null; this.queue = []; this.stand = null;
    this.moves.open?.({ body: this.data, grips: this.grips, frame: this.frame0, floor: this.floor, shape: wall.shape, wallId: this.wallId, groups: this.groups });
    this.dqs.on = true; this.turn0 ||= this.character.quaternion.clone(); this.cloth ??= roomOf(this); // (as loaded: facing the wall)
    const on = Object.fromEntries(LIMBS.map((n) => [n, start[n] ? start[n].id : null])), S0 = makeSituation(this.data, this.grips, on, this.options()), belongs = (r) => this.key(S0, 'rest', r.version) === r.key, rest = this.moves.start(on, belongs), old = rest && !belongs(rest) && !this.moves.first;
    this.rest = rest && belongs(rest) ? rest : null; this.noStart = this.rest ? '' : old ? SAY.old : SAY.start; this.character.visible = true;
    if (!this.rest) { this.standOnPad(start); if (!old && this.moves.first) this.workOutStart(start, on); else this.notice = this.noStart; return; }
    this.stand = this.poseOf(this.rest); this.draw(); this.updateDerivedRig(1); this.comVel.set(0, 0, 0); this.moves.ahead?.(this.rest);
  }

  // Where the shoulder/hip joint is (choice of the limb in autoPick)
  rootPos(name) { return this.ready ? wp(this.B[name][0]) : this.hip.clone(); }
  dispose() { super.dispose(); this.disposeCharacter(); }

  workOutStart(start, on) {
    const q = this.starting = this.moves.first(on), mine = (then) => (a) => { if (this.starting !== q) return; this.starting = null; then(a); }; q.since = performance.now(); this.noStart = SAY.starting;
    q.promise.then(mine((a) => { if (a?.ok) this.reset(start); else this.notice = this.noStart = SAY.start; }), mine((e) => { console.error(e); this.notice = this.noStart = SAY.start; }));
  }

  // Without a computed stance on the holds there is nothing true to draw ON them: she stands on the crash pad and looks at the problem, arms hanging
  standOnPad(start) {
    const at = LIMBS.filter((n) => start[n]).map((n) => contactPoint(start[n], n)), B = this.B;
    for (const [b, q] of [...B.torso, ...B.bind]) b.quaternion.copy(q); // T-pose
    for (const n of ['lh', 'rh']) for (const ch of B[n + 'Grip']?.chains || []) ch.bones.forEach((b, i) => b.quaternion.copy(ch.base[i]));
    this.character.quaternion.copy(this.turn0);
    this.character.position.set(at.reduce((s, p) => s + p.x, 0) / at.length, this.floor, Math.max(...at.map((p) => p.z)) + STAND_OFF);
    this.character.updateMatrixWorld(true);
    for (const n of ['lh', 'rh']) {
      const [up, low] = B[n], d = wp(low).sub(wp(up)).normalize();
      rotateWorld(up, new THREE.Quaternion().setFromUnitVectors(d, new THREE.Vector3(Math.sign(d.x) * ARM_OUT, -1, 0).normalize()));
    }
    for (const n of LIMBS) { const l = this.limbs[n]; l.hold = null; l.move = null; }
    this.pose0 = this.stand = null; this.marker.visible = false;
    this.hip.copy(wp(B.hips)); this.com.copy(this.hip).add(this.comOffset()); this.comVel.set(0, 0, 0);
    for (const n of LIMBS) this.limbs[n].pos.copy(wp(B[n][2]));
  }

  // ---- what is allowed ----
  // The stance the next move starts from, and what is known about a move from there: { ok, reason, answer, tried }. ok true = computed, it can be done · false = certain that it cannot (too far, common
  // sense) · null = not known. tried = the whole search has looked from exactly this stance (its numbers are in the name of the answer, plannedMoves.js) and found nothing: no proof
  get base() { return this.queue.length ? this.queue.at(-1).end : this.move ? this.move.answer.end : this.rest; }
  judge(n, hold) {
    const from = this.base; if (!from) return { ok: false, reason: this.noStart || SAY.unknown }; if (!hold && isHand(n)) return { ok: false, reason: SAY['loose limb'] }; if (!hold && from.on[n] == null) return { ok: false, reason: SAY.hanging };
    const id = hold?.id ?? null; // (null = the foot lets go and hangs free)
    if (hold && from.on[n] === hold.id) return { ok: false, reason: 'Already on that hold' };
    for (const q of LIMBS) if (hold && q !== n && from.on[q] === id && isHand(q) !== isHand(n)) return { ok: false, reason: isHand(q) ? 'Your hand is there' : 'Your foot is there' };
    const answer = this.moves.get(from, n, id); if (answer) return answer.ok ? { ok: true, answer } : { ok: answer.why === 'loose limb' ? false : null, tried: true, answer, reason: this.whyNot(answer) };
    const open = { ok: null, reason: SAY.unknown };
    if (this.moves.quick) { const q = this.moves.quick(from.on, n, id); return q.state === 'no' ? { ok: false, reason: q.text } : open; }
    return !hold || this.lengthOk(from, n, hold.id) ? open : { ok: false, reason: SAY.far };
  }
  whyNot({ why, text, blocked }) {
    const words = text ? /\((.*)\)$/.exec(text)?.[1] : why === 'stance' && [...new Set((blocked || []).flatMap(([, list]) => (list || []).slice(0, 1).map((q) => (Array.isArray(q) ? q[0] : q))))].filter((q) => typeof q === 'string').join(', ');
    return why === 'stance' || why === 'path' ? SAY.tried + (words ? ` (${words})` : why === 'path' ? ' (no way to get there)' : '') : text || SAY[why];
  }
  check(n, hold) { const j = this.judge(n, hold); return { ok: j.ok === true || (j.ok === null && !j.tried && !!this.moves.request), reason: j.reason || '' }; }
  // A limb for a hold when none is chosen: first one that is known to be able to
  autoPick(hold) { if (this.asking(hold)) return this.next.limb; const known = LIMBS.filter((n) => this.judge(n, hold).ok === true); return known.length ? known.sort((a, b) => this.rootPos(a).distanceTo(hold.pos) - this.rootPos(b).distanceTo(hold.pos))[0] : super.autoPick(hold); }
  // Is there any place of the hip bone from which every limb can reach its hold, stretched out? If not, no stance exists: that is certain. (nearest point of balls and planes by
  // projecting in turn; a ball = longest line from the hip bone to the wrist, or to the ball of the foot)
  lengthOk(from, n, id) {
    const key = `${from.key}#${n}#${id}`; let ok = this.reachable.get(key); if (ok !== undefined) return ok;
    const { body, limbs, frame: F } = makeSituation(this.data, this.grips, { ...from.on, [n]: id }, this.options()), { size } = Same, most = (q) => Math.max(size(q.l), size(q.r)), up = F.n;
    const balls = LIMBS.filter((q) => limbs[q]).map((q) => (isHand(q) ? { c: V(limbs[q].wrist), r: most(body.torso.sh) + body.arm[q][0] + body.arm[q][1] + 0.02 + wristPlay(limbs[q]) } : { c: V(limbs[q].p), r: most(body.torso.hip) + body.leg[q][0] + body.leg[q][1] + body.foot }));
    const p = balls.reduce((s, b) => s.add(b.c), new THREE.Vector3()).divideScalar(balls.length), N = V(up), d = N.dot(V(F.o)) + NEAR_WALL; ok = false;
    for (let k = 0; k < 400 && !ok; k++) { let gap = 0; for (const b of balls) { const l = p.distanceTo(b.c); if (l > b.r) { gap = Math.max(gap, l - b.r); p.lerpVectors(b.c, p.clone(), b.r / l); } } const s = N.dot(p) - d; if (s < 0) { gap = Math.max(gap, -s); p.addScaledVector(N, -s); } ok = gap < 1e-4; }
    this.reachable.set(key, ok); return ok;
  }
  // Colour of a hold (main.js): bright = certainly possible (computed) · weak = not known, may be tried (also when the search found nothing from this stance: no proof) · blinking = being computed ·
  // no light, and red when pointed at = certainly impossible. limb = the chosen limb or null
  tint(limb, hold, hovered) {
    if (this.next && this.thinking && this.next.hold === hold) return { ok: true, light: 0.35 + 0.35 * Math.sin(performance.now() / 150) };
    if (!this.base || (!limb && !hovered)) return null;
    const all = (limb ? [limb] : LIMBS).map((n) => this.judge(n, limb && this.letsGo(n, hold) ? null : hold).ok);
    if (all.includes(true)) return { ok: true, light: hovered ? BRIGHT[1] : BRIGHT[0] }; if (all.includes(null)) return { ok: true, light: hovered ? WEAK[1] : WEAK[0] };
    return hovered ? { ok: false, light: 0.9 } : null;
  }

  // ---- moves ----
  // The hold a foot stands on, clicked with that foot chosen = let go
  letsGo(n, hold) { return !isHand(n) && !!hold && this.base?.on[n] === hold.id; }
  asking(hold) { return !!hold && !!this.next && !this.next.answer && this.next.hold === hold; } // being computed for this hold
  startMove(n, hold) {
    if (this.asking(hold) && this.next.limb === n) return { ok: true }; // the same click again: the computation goes on
    const j = this.judge(n, hold), { request } = this.moves;
    if (j.ok === false || j.tried && !j.ok || (j.ok === null && !request)) return { ok: false, reason: j.reason }; // (tried: the same search from the same stance gives the same answer)
    this.moves.cancel?.(); const q = this.next = { limb: n, hold, answer: j.answer || null };
    if (!q.answer) request(this.base, n, hold?.id ?? null).then((a) => { // (null: stopped · another click or a reset has replaced it meanwhile: the answer is not used)
      if (this.next !== q) return; if (a?.ok) q.answer = a; else { this.next = null; this.notice = a ? this.whyNot(a) : SAY.unknown; this.moves.ahead?.(this.base); }
    }, (e) => { console.error(e); if (this.next === q) { this.next = null; this.notice = SAY.failed; } });
    if (this.move && q.answer) this.notice = 'Next move chosen'; else if (!this.move && q.answer) this.begin();
    return { ok: true };
  }
  // The computation that is running now, or null: { limb, hold, text }. It can be the next move while she is still moving
  get thinkingAbout() { const q = this.next; return q && !q.answer ? { limb: q.limb, hold: q.hold, text: this.moves.thought?.() || SAY.think } : null; }
  // Stops it: nothing changes, she stays where she is (a movement that is on its way goes on). false = there was nothing to stop
  stopThinking() { if (!this.thinkingAbout) return false; this.next = null; this.moves.cancel?.(); this.notice = SAY.stopped; if (this.base) this.moves.ahead?.(this.base); return true; }
  begin() {
    const { answer } = this.next; this.next = null; this.queue = answer.steps?.slice() || [answer]; const effort = this.queue.some((q) => q.J == null) ? null : this.queue.reduce((s, q) => s + q.J, 0); if (answer.drop) this.notice = SAY.foot;
    if (!this.step()) { this.queue = []; this.notice = SAY.old; return; }
    this.efforts.push(effort); this.moves.ahead?.(this.base);
  }
  step() { // the next movement of the queue; false = it does not belong to these holds
    const answer = this.queue.shift(), { limb } = answer, hold = this.byId.get(answer.to) || null, { before, after } = pathSituations(this.data, this.grips, this.rest.on, { n: limb, hold: answer.to }, this.options());
    if (this.key(before, 'R', answer.version) !== answer.keyR || this.key(after, 'G', answer.version) !== answer.keyG) return false;
    const move = makeMove({ limb, before: { ...before, wall: wall.shape }, after: { ...after, wall: wall.shape } }, { passive: this.moves.passive, aim: answer.path.aim });
    // (a path from before the moving limb had numbers of its own, movePath.js: it keeps exactly to its fixed way = zeros)
    const more = Math.max(0, (move.n || 0) - answer.path.C[0].length), path = more && move.how === 'hold' ? { ...answer.path, C: answer.path.C.map((q) => [...q, ...new Array(more).fill(0)]) } : answer.path;
    const clocked = frames(path, answer.frames).map((f, i) => ({ ...f, t: answer.time[i] })); // (the times were computed with the path: clock() takes too long for one frame)
    this.move = { answer, limb, hold, move, clocked, holds: Object.fromEntries(LIMBS.map((n) => [n, this.limbs[n].hold])), t: 0, end: clocked.at(-1).t };
    const l = this.limbs[limb]; l.move = { from: l.pos.clone(), to: hold ? contactPoint(hold, limb) : l.pos.clone(), hold, t: 0, dur: this.move.end }; return true;
  }
  arrive() {
    const { limb, hold, answer } = this.move, l = this.limbs[limb]; this.move = null; this.rest = answer.end; this.stand = this.poseOf(this.rest);
    l.hold = hold; l.move = null; if (hold && hold === this.top && isHand(limb)) this.state = 'top'; for (const n of [limb, PAIR[limb]]) if (this.limbs[n].hold) this.limbs[n].pos.copy(contactPoint(this.limbs[n].hold, n));
  }

  // ---- per frame ----
  update(dt) {
    if (this.starting) this.noStart = `${SAY.starting} ${Math.floor((performance.now() - this.starting.since) / 1000)} s`;
    if (!(dt > 0) || !this.ready || !this.rest) return;
    if (this.move && (this.move.t += dt) >= this.move.end) this.arrive();
    if (!this.move && this.queue.length) this.step();
    if (!this.move && this.next?.answer) this.begin();
    this.draw(); this.updateDerivedRig(dt); this.updateMarker();
  }
  pressCloth(P) { if (this.cloth) this.dqs.press(planesNear(wall.shape, V(P.X)), bodyOf(P, this.data)); } // (cloth.js: loose cloth lies against the wall instead of going through it)
  draw() {
    const m = this.move; if (!m) { this.pose0 = this.stand; drawPose(this, this.stand, gripsAt(Object.fromEntries(LIMBS.map((n) => [n, this.limbs[n].hold])))); this.pressCloth(this.stand); return; }
    const f = poseAt(m.move, m.clocked, m.t), l = this.limbs[m.limb]; this.pose0 = f.P; m.at = f; l.move.t = m.t / m.end; l.hold = f.phase === 0 ? m.holds[m.limb] : f.phase === 2 ? m.hold : null; // (holding on until it lets go, and again from the moment it grabs)
    drawPose(this, f.P, gripsAt(m.holds, { limb: m.limb, to: m.hold }, f)); this.pressCloth(f.P); if (f.phase === 1) l.pos.copy(wp(this.B[m.limb][2]));
  }
  // Does a hand hold the hold that ends the problem?
  holdsTop(top) { return LIMBS.some((n) => isHand(n) && this.limbs[n].hold === top); }
  // m: hand = wrist against its place on the hold, foot = ankle against the computed pose (the foot has no fixed place for the ankle)
  limbError(n) { const l = this.limbs[n], m = this.move, room = m?.move.room; if (!this.ready || !l.hold || !this.pose0) return 0; if (isHand(n) && m?.at && room?.n === n && !this.pose0.handAx?.[n]) return wp(this.B[n][2]).distanceTo(V(partnerAt(room, m.at.phase, m.at.u).wrist)); return wp(this.B[n][2]).distanceTo(isHand(n) ? (this.pose0.handAx?.[n] ? V(this.pose0.wr[n]) : wristTarget(l.hold, n === 'lh' ? -1 : 1, this.limbs[PAIR[n]].hold === l.hold)) : V(this.pose0.an[n])); }
}
addMethods(PlannedClimber, characterMethods);
