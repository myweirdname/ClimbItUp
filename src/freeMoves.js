// Step 1, part 2: moves that were not computed beforehand. The same as SavedMoves (plannedMoves.js), with `request`: the move rules (moveRules.js), the stance service (stanceService.js) and
// the path planner together, all in workers.
//
//   moves.open({ body, grips, frame, floor, shape, wallId, groups })   at every reset. groups: hold id → name of its problem (for looking ahead)
//   moves.quick(on, limb, hold)   → 'no' | 'unknown' | 'yes', at once: the colour of a hold
//   moves.request(rest, limb, hold) → Promise of an answer as in plannedMoves.js, or null = replaced by another question. One question of the player at a time
//   moves.log                     per question of the player what it took: { limb, hold, ok, yes, stances, path, total (s), workers, evals, busy (s in the workers), known } · moves.times(q) that as text
//   moves.cancel()                stops what the player asked · moves.thought() what she is thinking about now, as text
//   moves.first(on)               → { promise → rest stance | { ok: false, text } | null, cancel }: works out a stance to start a problem from
//   moves.ahead(rest)             computes a few likely next moves from this stance, as long as the player asks nothing
//
// ORDER of one question: rules → the fast search for the whole move from the stance she is in (MoveRules.fast, fastMove.js): a few seconds, with fallbacks for hard moves that take up to minutes.
// Always the same amount of work for the same question, and nothing is shown that is not finished. Another click or Escape stops it.
// answer.steps: a foot comes off first → two movements, each { limb, from, to, keyR, keyG, path, frames, time, end }; answer.end = the rest stance after the last one.
import * as Same from './sameMath.js';
import { SavedMoves, moveName } from './plannedMoves.js';
import { MoveRules, TEXT } from './moveRules.js';
import { StanceService, wallData, defaultWorkers } from './stanceService.js';
import { situationKey, makeSituation } from './situation.js';

const AHEAD = 10; // priority of looking ahead: after everything the player waits for
const HIGHER = 0.05; // m: a likely next hold is at least this much higher than the hold of that limb [assumption]
const LONG = 15; // s after which the player reads how to stop it [assumption: most moves took 9 to 16 s in the browser]
const HARD = 90; // s after which the player reads that this is a hard one and that stopping is fine; the search goes on [assumption: the slowest of 24 moves that were found took 83 s]
const KEEP = 50; // questions in the log
const FEET = { lf: 'left', rf: 'right' }, LIMBS = ['lh', 'rh', 'lf', 'rf'];
const NAMES = { lh: 'L hand', rh: 'R hand', lf: 'L foot', rf: 'R foot' };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export class FreeMoves extends SavedMoves {
  // service: options for StanceService (tests) · look = false: does not look ahead
  constructor(sets, passive, { workers = defaultWorkers(), look = true, service = {} } = {}) {
    super(sets, passive); Object.assign(this, { workers, look, serviceOptions: service, service: null, rules: null, asked: null, coming: null, far: new Map(), log: [] });
    this.request = (rest, limb, hold) => this.#question(rest, limb, hold);
  }
  open({ body, grips, frame, floor, shape, wallId, groups = {} }) {
    this.cancel(); this.#stopAhead();
    if (this.service?.wall.id !== wallId) { this.service?.stop(); this.service = new StanceService({ wall: wallData(shape, wallId), workers: this.workers, ...this.serviceOptions }); this.rules = null; }
    const place = JSON.stringify([frame, floor]); if (this.rules && this.place === place) return;
    this.place = place; this.far.clear(); this.groups = groups; this.wallId = wallId;
    this.rules = new MoveRules({ body, grips, frame, floor, service: this.service, passive: this.passive }); this.rules.fits({}); // (the table of the length rule takes about a second, once: now, while the page loads, not at the first click)
  }
  stop() { this.cancel(); this.#stopAhead(); this.service?.stop(); this.service = null; }

  quick(on, limb, hold) { // (the length rule for all holds in every frame is too much work: its "too far" is kept)
    const name = `${LIMBS.map((n) => on[n]).join()}|${limb}|${hold}`; if (this.far.has(name)) return this.far.get(name);
    const q = this.rules.quick(on, limb, hold); if (q.why === 'length' || q.why === 'sense') this.far.set(name, q); return q;
  }

  // ---- one question ----
  #question(rest, limb, hold) {
    this.cancel(); if (this.coming?.now !== moveName(rest, limb, hold)) this.#stopAhead(); // (looking ahead must not take workers from what the player waits for)
    const q = this.asked = { since: performance.now(), at: null, handle: null, limb, hold, ok: null, tally: this.service.startTally(), workers: this.workers }, now = () => (performance.now() - q.since) / 1000;
    this.log.push(q); if (this.log.length > KEEP) this.log.shift();
    q.handle = this.#work(rest, limb, hold, 0, (p) => { q.at = p; });
    const end = (ok) => { q.total = now(); q.ok = ok; if (this.asked === q) this.asked = null; };
    return q.handle.promise.then((a) => { q.answer = a; end(a ? a.ok : 'stopped'); return a; }, (e) => { end('failed'); throw e; });
  }
  cancel() { const q = this.asked; this.asked = null; q?.handle.cancel(); }
  // One line per question: the times of its parts as far as they are known. name(hold id) → what the hold is called
  times(q, name = (id) => id) {
    const s = q.total ?? (performance.now() - q.since) / 1000, { ms, known } = q.tally, said = q.ok === true || q.ok === null ? [] : [`${q.ok === false ? 'no' : q.ok} after ${s.toFixed(1)} s`], hard = Math.max(0, ...(q.answer?.steps || []).map((x) => x.level || 0));
    return `${NAMES[q.limb]} → ${name(q.hold)}: ${[...said, ...(q.ok === null ? [`thinking ${clock(s)}`] : q.ok === true ? [`yes after ${s.toFixed(1)} s`] : []), ...(hard ? [`fallback ${hard}`] : [])].join(' · ')} (${q.workers} worker${q.workers > 1 ? 's' : ''}, ${(ms / 60000).toFixed(1)} worker min${known ? `, ${known} part${known > 1 ? 's' : ''} known before` : ''})`;
  }
  thought() {
    const q = this.asked; if (!q) return TEXT.thinking; const s = (performance.now() - q.since) / 1000, foot = q.at?.drop ? ` with the ${FEET[q.at.drop]} foot off` : '';
    if (s >= HARD) return `This is a hard move${foot}. You can stop it (Esc or another hold); she keeps looking until you do or until she knows. ${clock(s)}`;
    const stage = q.at && this.service.noteOf(q.at.key)?.stage; if (stage === 'all' || stage === 'level 3') return `A hard one${foot}, still looking… ${clock(s)} (Esc or another hold stops it)`;
    return `${TEXT.thinking.replace('…', '')}${foot}… ${clock(s)}${s < LONG ? '' : ' (Esc or another hold stops it)'}`;
  }
  first(on) {
    const h = this.rules.first(on); return { cancel: h.cancel, promise: h.promise.then((a) => { if (a.why === 'cancelled') return null; if (!a.ok) return a;
      const rest = { key: situationKey(a.situation, { role: 'rest', passive: this.passive, wall: this.wallId }), on: { ...on }, ok: true, v: a.v, cost: a.cost }; this.rests.set(rest.key, rest); return rest; }) };
  }
  // rules and the fast search → { promise → answer | null, cancel }
  #work(rest, limb, hold, prio, say = null) {
    const known = this.get(rest, limb, hold); if (known) return { promise: Promise.resolve(known), cancel() {} };
    const { rules } = this, name = moveName(rest, limb, hold); let now = null, dead = false;
    const promise = (async () => {
      now = rules.fast(rest.on, limb, hold, { prio, rest: rest.v, onProgress: say }); const v = await now.promise; if (dead || v.why === 'cancelled') return null;
      const a = v.ok ? this.#answer(v) : { ok: false, why: v.why, text: v.text, blocked: v.blocked }; this.moves.set(name, a); return a;
    })();
    return { promise, cancel: () => { dead = true; now?.cancel(); } };
  }
  #answer({ steps, drop }) {
    const key = (S, role) => situationKey(S, { role, passive: this.passive, wall: this.wallId }), { body, grips, frame, floor } = this.rules;
    const list = steps.map(({ limb, from, to, on, before, after, v, path: { C, J, spans, more, aim, frames, time, level, canB, weak, jump, jumpAt, worst } }) => ({ ok: true, J, level, canB, weak, jump, jumpAt, worst, limb, from, to, keyR: key(before, 'R'), keyG: key(after, 'G'), path: { C, spans, more, ...(aim ? { aim } : {}) }, frames, time,
      end: { key: key(makeSituation(body, grips, on, { frame, floor }), 'rest'), on, ok: true, v: v.B } }));
    const last = list.at(-1); for (const { end } of list) if (!this.rests.has(end.key)) this.rests.set(end.key, end); return { ...last, drop, steps: list };
  }

  // ---- looking ahead: per limb the nearest higher hold of the same problem that nobody uses, nearest first [assumption] ----
  likely(rest) {
    const { grips } = this.rules, out = [], group = this.groups[rest.on.lh ?? rest.on.rh];
    for (const n of LIMBS) {
      const here = grips[rest.on[n]]; if (!here) continue; let best = null;
      for (const g of Object.values(grips)) {
        if (this.groups[g.id] !== group || LIMBS.some((q) => rest.on[q] === g.id) || g.pos[1] < here.pos[1] + HIGHER) continue;
        const d = Same.size(g.pos.map((x, i) => x - here.pos[i])); if ((!best || d < best.d) && this.quick(rest.on, n, g.id).state !== 'no') best = { limb: n, hold: g.id, d };
      }
      if (best) out.push(best);
    }
    return out.sort((a, b) => a.d - b.d);
  }
  ahead(rest) {
    if (!this.look || this.coming?.rest === rest) return; this.#stopAhead(); const c = this.coming = { rest, handle: null, stopped: false };
    (async () => { for (const { limb, hold } of this.likely(rest)) { if (c.stopped) return; c.now = moveName(rest, limb, hold); c.handle = this.#work(rest, limb, hold, AHEAD); await c.handle.promise; } })().catch((e) => console.warn('looking ahead', e));
  }
  #stopAhead() { const c = this.coming; this.coming = null; if (c) { c.stopped = true; c.handle?.cancel(); } }
}
