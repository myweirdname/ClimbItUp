// Step 1, building step 3: the MOVE RULES for the new body. Is this move possible, and if not, what does the player read?
//
//   rules = new MoveRules({ body, grips, frame, floor, service, passive })   body, grips, frame: situation.js · service: stanceService.js
//   on = { lh, rh, lf, rf: holdId | null } · a move = (limb, holdId), holdId null = let go
//
//   rules.quick(on, limb, hold)   → { state, why, text, drop } at once, for the colour of a hold: 'no' | 'unknown' | 'yes' | 'foot'
//   rules.judge(on, limb, hold, { prio, onProgress })  → { promise, cancel() } · promise → verdict
//   rules.path(on, limb, hold, { prio, rest })         → { promise, cancel() } · the movement of a move that judge() allowed. rest(on) → numbers of the rest stance on these holds when it is known
//                                                        already (she stands in it, or it was computed beforehand), else null: then it is searched
//   verdict = { ok, why: null | 'sense' | 'length' | 'stance' | 'path' | 'cancelled', text, drop: null | 'lf' | 'rf', blocked, tooWeak, on }   path() adds
//             steps = [{ limb, from, to, on (after it), before, after, R, G (situations), v: { A, R, G, B }, path }]: one, or two when a foot lets go first
//
// ORDER (no rule may refuse what the body can do, so only the first two answer without the body):
//   1. common sense: a different hold, not a hand and a foot on the same hold, one hand stays on
//   2. length: from one place of the hip bone every carrying limb and the moving one must be able to reach their holds. A "no" is proven, see lengthOk
//   3. the body (the stance service): a stance to let go from (R), one that has just grabbed (G) and one to stay in afterwards (B). "Yes" at the first stance
//      that is found, "no" only after the whole search
//   After a "no" of 2 or 3: the same with one foot off the wall first, the lowest foot first, never a hand.
import * as Same from './sameMath.js';
import { makeSituation, moveSituations, pathSituations } from './situation.js';
import { torsoPoints, GRIP_AT } from './stancePose.js';
import { SHOE } from './thickness.js';
import { jointsFor } from './anatomy.js';
import { PAIR } from './util.js';

const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const isHand = (n) => n[1] === 'h';
const D = Math.PI / 180;

// What the player sees
export const TEXT = {
  length: 'Too far from your other holds',
  thinking: 'Thinking…',
  foot: 'Foot comes off first',
  stance: 'Can\'t find a way to hold that',
  path: 'Can\'t get there from here',
  same: 'Already on that hold',
  footThere: 'Your foot is there',
  handThere: 'Your hand is there',
  oneHand: 'Keep at least one hand on!',
  free: 'That limb is not on a hold',
};

// ---------- common sense ----------
export function senseCheck(on, limb, hold) {
  if (hold == null) { if (on[limb] == null) return TEXT.free; } else {
    if (on[limb] === hold) return TEXT.same;
    if (LIMBS.some((o) => o !== limb && isHand(o) !== isHand(limb) && on[o] === hold)) return isHand(limb) ? TEXT.footThere : TEXT.handThere;
  }
  // (a hand that grabs does not carry while it is on its way, so the OTHER limbs need a hand)
  return LIMBS.some((o) => o !== limb && isHand(o) && on[o] != null) ? null : TEXT.oneHand;
}

// ---------- length ----------
// How far from the hip bone a contact can be at most. Every number is an upper bound, so that a "too far" is a proof.
const spineOf = (body) => { const { flex, ext, lat, rot } = jointsFor(body).lim.spine; return { flex: [-ext[1] - 10, flex[1] + 15], lat: [-lat[1] - 10, lat[1] + 10], rot: [-rot[1] - 10, rot[1] + 10] }; }; // degrees: wider than the range of the spine (anatomy.js), the stance cannot bend further
const SPINE_STEP = 5;
const MARGIN = 0.01; // m on top, against what the sampling of the spine misses [assumption]
const HIP_ABOVE = 0.05; // m: the hip bone is at least this far above the crash pad (the pelvis around it is thicker) [assumption]
const RADII = new WeakMap();
export function reachRadii(body) {
  let R = RADII.get(body);
  if (R) return R;
  const far = (a) => Same.size(a);
  const S = { body, frame: { o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] }, limbs: {} };
  // the farthest a shoulder gets from the hip bone, over all bends of the spine: with the same code that builds the stances
  let shoulder = 0; const SPINE = spineOf(body);
  for (let flex = SPINE.flex[0]; flex <= SPINE.flex[1]; flex += SPINE_STEP) for (let lat = SPINE.lat[0]; lat <= SPINE.lat[1]; lat += SPINE_STEP) {
    for (let rot = SPINE.rot[0]; rot <= SPINE.rot[1]; rot += SPINE_STEP) {
      const v = [0, 0, 0.3, 0, 0, 0, flex * D, lat * D, rot * D, 0, 0, 0, 0, 0, 0, 0, 0];
      const P = torsoPoints(S, v);
      for (const n of ['lh', 'rh']) shoulder = Math.max(shoulder, far(P[n].map((x, i) => x - P.X[i])));
    }
  }
  const hip = Math.max(far(body.torso.hip.l), far(body.torso.hip.r));
  const arm = Math.max(...Object.values(body.arm).map(([a, b]) => a + b)), leg = Math.max(...Object.values(body.leg).map(([a, b]) => a + b));
  // the shoe may stand on the hold with another point than the ball of the foot (stancePose.js SHOE)
  const shoe = SHOE[body.key] ? Math.max(...SHOE[body.key].front.map(([x, y]) => Same.hypot(x, y))) : 0;
  R = { hand: shoulder + arm + MARGIN, foot: hip + leg + body.foot + shoe + MARGIN }; // hand: wrist · foot: contact point
  RADII.set(body, R);
  return R;
}

// Is there a place of the hip bone inside all balls [{ c, r }] (and at height ≥ low)? False only when it is PROVEN that there is none.
// For weights λ ≥ 0 with Σλ = 1: g(λ) = min over p of Σ λ_i (|p − c_i|² − r_i²). A point inside all balls makes that sum ≤ 0, so g(λ) > 0 proves that
// there is none. g is concave; it is raised by moving weight from the ball the point is deepest in to the one it is farthest outside of (pairwise
// Frank–Wolfe, Lacoste-Julien & Jaggi 2015). The point itself is the weighted mean of the centres, lifted to `low`.
const IN = 1e-4; // m: this far outside a ball still counts as inside
export function inReach(balls, low = -Infinity) {
  const n = balls.length;
  if (!n) return true;
  for (let i = 0; i < n; i++) {
    const a = balls[i];
    if (a.c[1] + a.r < low) return false;
    for (let j = 0; j < i; j++) { const b = balls[j]; if (Same.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1], a.c[2] - b.c[2]) > a.r + b.r) return false; }
  }
  const o = balls[0].c, c = balls.map((b) => [b.c[0] - o[0], b.c[1] - o[1], b.c[2] - o[2]]), r2 = balls.map((b) => b.r * b.r), d = low - o[1]; // (relative: small numbers)
  const w = new Array(n).fill(1 / n), m = [0, 0, 0], f = new Array(n);
  for (const q of c) for (let k = 0; k < 3; k++) m[k] += q[k] / n;
  for (let it = 0; it < 300; it++) {
    const y = Math.max(m[1], d);
    let far = -1, deep = -1, inside = true, g = 0;
    for (let i = 0; i < n; i++) {
      f[i] = Same.sq(m[0] - c[i][0]) + Same.sq(y - c[i][1]) + Same.sq(m[2] - c[i][2]) - r2[i];
      g += w[i] * f[i];
      if (f[i] > 2 * balls[i].r * IN) inside = false;
      if (far < 0 || f[i] > f[far]) far = i;
      if (w[i] > 0 && (deep < 0 || f[i] < f[deep])) deep = i;
    }
    if (inside) return true;
    if (g > 1e-9) return false; // (at the lifted point the weighted sum IS the minimum over all allowed p)
    if (far === deep) break;
    // the best amount of weight to move: the derivative f_far − f_deep falls with it, in two linear pieces (the point lifted to `low` or not)
    const dx = c[far][0] - c[deep][0], dy = c[far][1] - c[deep][1], dz = c[far][2] - c[deep][2], flat = 2 * (dx * dx + dz * dz), up = 2 * dy * dy;
    let rest = f[far] - f[deep], t = 0, lifted = m[1] < d || (m[1] === d && dy < 0);
    const change = dy !== 0 && (lifted ? dy > 0 : dy < 0) && d > -Infinity ? (d - m[1]) / dy : Infinity; // where the other piece starts
    const slope = lifted ? flat : flat + up, step = slope > 0 ? rest / slope : Infinity;
    if (step <= change) t = step; else {
      rest -= slope * change; lifted = !lifted;
      const next = lifted ? flat : flat + up;
      t = change + (next > 0 ? rest / next : Infinity);
    }
    t = Math.min(t, w[deep]);
    if (!(t > 1e-15)) break;
    w[far] += t; w[deep] -= t; m[0] += t * dx; m[1] += t * dy; m[2] += t * dz;
  }
  return true; // not decided (the balls only just touch): the body decides
}
// How far the wrist can be from its place with the hand along the wall, on a hold about which the hand can turn (m)
export const wristPlay = (c) => 2 * Same.size(GRIP_AT) * Same.sin((c.lean || 0) / 2);
// The length rule for a situation: all its limbs from one place of the hip bone
export function lengthOk(situation) {
  const R = reachRadii(situation.body);
  const balls = LIMBS.filter((n) => situation.limbs[n]).map((n) => (isHand(n) ? { c: situation.limbs[n].wrist, r: R.hand + wristPlay(situation.limbs[n]) } : { c: situation.limbs[n].p, r: R.foot }));
  return inReach(balls, situation.floor == null ? -Infinity : situation.floor + HIP_ABOVE);
}

// ---------- what is in the way, in words ----------
const PART = { lh: 'left arm', rh: 'right arm', lf: 'left leg', rf: 'right leg' };
function whatIsInTheWay(name) {
  if (name === 'equilibrium' || name === 'two contacts') return 'no balance';
  if (name === 'miss') return 'out of reach';
  if (/ wall$/.test(name)) return 'the wall is in the way';
  if (/ hold \d+$/.test(name)) return 'a hold is in the way';
  if (name === 'own hands' || name === 'own shoes') return 'no room for two on that hold';
  if (/-/.test(name)) return 'your own body is in the way';
  const limb = name.slice(0, 2);
  return PART[limb] ? `the ${PART[limb]} would have to bend too far` : 'the body would have to bend too far';
}
// blocked = limits that the closest stance breaks · tooWeak = joints that need more than their strength (stanceJobs.js)
export function reasonText({ blocked = [], tooWeak = [] } = {}) {
  const words = [...new Set([...blocked.map(whatIsInTheWay), ...(tooWeak.length ? ['not strong enough'] : [])])].slice(0, 2);
  return words.length ? `${TEXT.stance} (${words.join(', ')})` : TEXT.stance;
}

// ---------- the rules ----------
const yes = (drop, on) => ({ ok: true, why: null, text: drop ? TEXT.foot : null, drop, blocked: [], tooWeak: [], on });
const no = (why, text, more = {}) => ({ ok: false, why, text, drop: null, blocked: [], tooWeak: [], on: null, ...more });
const CANCELLED = no('cancelled', null);

export class MoveRules {
  constructor({ body, grips, frame, floor = null, service = null, passive = 'measured' }) {
    Object.assign(this, { body, grips, frame, floor, service, passive });
    this.answers = new Map(); // move → verdict
    this.asked = new Map(); //   stance key → how many judgements wait for it
    this.limbs = new Map(); //   limb on a hold → where it is
  }

  #name(on, limb, hold) { return `${LIMBS.map((n) => on[n] ?? '-').join()}|${limb}>${hold ?? '-'}`; }
  // A limb on its hold, as situation.js places it (left or right half when the partner is on the same hold). Kept: the length rule asks often
  #limb(on, n) {
    const id = on[n], partner = PAIR[n], shared = on[partner] === id, key = `${n}|${shared}|${id}`;
    let L = this.limbs.get(key);
    if (!L) {
      const two = { [n]: id, ...(shared ? { [partner]: id } : {}) };
      L = makeSituation(this.body, { [id]: this.grips[id] }, two, { frame: this.frame }).limbs[n];
      this.limbs.set(key, L);
    }
    return L;
  }
  #limbsOf(on) { return Object.fromEntries(LIMBS.filter((n) => on[n] != null).map((n) => [n, this.#limb(on, n)])); }
  // feet that may come off first: not the moving one, lowest first
  #feet(on, limb) {
    return ['lf', 'rf'].filter((n) => n !== limb && on[n] != null).sort((a, b) => this.#limb(on, a).p[1] - this.#limb(on, b).p[1] || (a < b ? -1 : 1));
  }
  #after(on, limb, hold, drop) { return { ...on, ...(drop ? { [drop]: null } : {}), [limb]: hold }; }
  #long(on, limb, hold, drop) { return hold != null && !this.fits(this.#after(on, limb, hold, drop)); }
  // the length rule for limbs on holds
  fits(on) { return lengthOk({ body: this.body, floor: this.floor, limbs: this.#limbsOf(on) }); }
  // the ways to try, in order: as it is, then with one foot off first
  #ways(on, limb, hold) { return [null, ...(hold == null ? [] : this.#feet(on, limb))]; }

  quick(on, limb, hold) {
    const sense = senseCheck(on, limb, hold);
    if (sense) return { state: 'no', why: 'sense', text: sense, drop: null };
    const known = this.answers.get(this.#name(on, limb, hold));
    if (known) return { state: !known.ok ? 'no' : known.drop ? 'foot' : 'yes', why: known.why, text: known.text, drop: known.drop };
    if (this.#ways(on, limb, hold).every((drop) => this.#long(on, limb, hold, drop))) return { state: 'no', why: 'length', text: TEXT.length, drop: null };
    return { state: 'unknown', why: null, text: null, drop: null };
  }

  // The stances a way needs, in order. rest = the body without the foot, before anything moves (also the whole check of letting go)
  stancesOf(on, limb, hold, drop) {
    const opts = { frame: this.frame, floor: this.floor }, base = drop ? { ...on, [drop]: null } : on;
    const rest = (o) => ({ name: 'rest', job: this.#job(makeSituation(this.body, this.grips, o, opts), 'rest') });
    if (hold == null) return [rest({ ...base, [limb]: null })];
    const { R, G } = moveSituations(this.body, this.grips, base, { n: limb, hold }, opts);
    return [...(drop ? [rest(base)] : []), ...(base[limb] == null ? [] : [{ name: 'R', job: this.#job(R, 'R') }]), { name: 'G', job: this.#job(G, 'G') }, { ...rest({ ...base, [limb]: hold }), name: 'B' }];
  }
  #job(situation, role) { return { kind: 'stance', situation, role, passive: this.passive }; }

  // ---- asking the service, and letting go of what nobody waits for any more ----
  #hold(run, job, prio) {
    const key = this.service.keyOf(job);
    this.asked.set(key, (this.asked.get(key) || 0) + 1);
    run.keys.push(key);
    return { key, possible: this.service.whenPossible(job, prio) };
  }
  #release(key, stop) {
    const n = this.asked.get(key) - 1;
    if (n > 0) { this.asked.set(key, n); return; }
    this.asked.delete(key);
    if (stop && this.service.get(key) == null) this.service.cancel(key);
  }
  // A handle around an async judgement. cancel(): the promise gives 'cancelled' at once and the searches nobody else waits for are stopped
  #handle(work) {
    const run = { keys: [], cancelled: false, stop: null };
    const cut = new Promise((ok) => { run.stop = () => ok(CANCELLED); });
    const promise = Promise.race([cut, work(run)]);
    let done = false;
    const end = (stop) => { if (done) return; done = true; for (const key of run.keys) this.#release(key, stop); };
    promise.then((v) => end(!v.ok), () => end(true)); // (after a "yes" the searches go on: the answers are needed to draw the move)
    return { promise, cancel: () => { if (done) return; run.cancelled = true; end(true); run.stop(); } };
  }

  judge(on, limb, hold, { prio = 0, onProgress = null } = {}) {
    on = { ...on };
    const name = this.#name(on, limb, hold), sense = senseCheck(on, limb, hold);
    if (sense) return { promise: Promise.resolve(no('sense', sense)), cancel() {} };
    if (this.answers.has(name)) return { promise: Promise.resolve(this.answers.get(name)), cancel() {} };
    return this.#handle(async (run) => {
      let failed = null, step = 0; // failed = what stood in the way of the first way that got to the body
      for (const drop of this.#ways(on, limb, hold)) {
        if (this.#long(on, limb, hold, drop)) continue;
        let fits = true;
        for (const { name: stance, job } of this.stancesOf(on, limb, hold, drop)) {
          if (run.cancelled) return CANCELLED;
          onProgress?.({ drop, stance });
          // every next question is a bit more urgent than the one before: those searches go on in the background
          const q = this.#hold(run, job, prio - 1e-4 * step++);
          const can = await q.possible;
          if (can === null || run.cancelled) return CANCELLED;
          if (can) continue;
          const answer = this.service.get(q.key);
          failed ||= { blocked: answer?.blocked ?? [], tooWeak: answer?.tooWeak ?? [] };
          fits = false;
          break;
        }
        if (fits) return this.#remember(name, yes(drop, this.#after(on, limb, hold, drop)));
      }
      return this.#remember(name, failed ? no('stance', reasonText(failed), failed) : no('length', TEXT.length));
    });
  }
  #remember(name, verdict) { this.answers.set(name, Object.freeze(verdict)); return verdict; }

  // FREE CLIMBING: the whole answer in one go from the stance she is in (rest = its numbers), by the fast search (fastMove.js, kind 'fast' in stanceJobs.js). Same order as judge(): as it is, and
  // when no stance is found, with a foot off first. Not remembered by holds: it depends on the stance too. onProgress({ drop, key })
  fast(on, limb, hold, { prio = 0, rest, seed, onProgress = null } = {}) {
    on = { ...on }; const sense = senseCheck(on, limb, hold), opts = { frame: this.frame, floor: this.floor };
    if (sense) return { promise: Promise.resolve(no('sense', sense)), cancel() {} };
    if (isHand(limb) && (hold == null || on[limb] == null)) return { promise: Promise.resolve(no('path', TEXT.path, { unsupported: true })), cancel() {} };
    return this.#handle(async (run) => {
      let failed = null;
      for (const drop of this.#ways(on, limb, hold)) {
        if (this.#long(on, limb, hold, drop)) continue;
        const steps = []; let now = on, A = rest, bad = null;
        for (const [n, to] of [...(drop ? [[drop, null]] : []), [limb, hold]]) {
          const after = { ...now, [n]: to }, s = { limb: n, from: now[n], to, on: after, ...pathSituations(this.body, this.grips, now, { n, hold: to }, opts) }, job = { kind: 'fast', limb: n, before: s.before, after: s.after, A, passive: this.passive, ...(seed > 1 ? { seed } : {}) };
          const { key } = this.#hold(run, job, prio); onProgress?.({ drop, key }); const a = await this.service.request(job, prio);
          if (!a || run.cancelled) return CANCELLED; if (!a.ok) { bad = a; break; }
          steps.push({ ...s, v: a.S, path: a }); now = after; A = a.S.B;
        }
        if (!bad) return { ...yes(drop, now), steps };
        failed ||= bad; if (bad.why === 'path' && !drop) break; // (it could be held as it is: as judge() and path(). With one foot off it is still worth trying the other one [measured, over40-2 lh:h: no way with the left foot off, a good one with the right foot off])
      }
      return !failed ? no('length', TEXT.length) : failed.why === 'path' ? no('path', TEXT.path) : no('stance', reasonText(failed), { blocked: failed.blocked });
    });
  }
  // A stance to start a problem from (kind 'first')
  first(on, { prio = 0 } = {}) {
    const job = { kind: 'first', situation: makeSituation(this.body, this.grips, on, { frame: this.frame, floor: this.floor }), role: 'rest', passive: this.passive };
    return this.#handle(async (run) => { this.#hold(run, job, prio); const a = await this.service.request(job, prio); return !a || run.cancelled ? CANCELLED : a.ok ? { ...yes(null, on), v: a.v, cost: a.cost, situation: job.situation } : no('stance', reasonText(a), a); });
  }

  // The movement itself, after judge() said yes: the stances (the whole search) and the path through them. A foot that has to come off first makes it two
  // movements; both have to exist before she starts. Hands never let go into the air (unsupported: true).
  path(on, limb, hold, { prio = 0, rest = () => null, onProgress = null } = {}) {
    on = { ...on };
    const judged = this.answers.get(this.#name(on, limb, hold));
    const no_ = (more) => no('path', TEXT.path, more);
    if (!judged?.ok || (isHand(limb) && (hold == null || on[limb] == null))) return { promise: Promise.resolve(no_({ unsupported: true })), cancel() {} };
    return this.#handle(async (run) => {
      const opts = { frame: this.frame, floor: this.floor }, steps = [];
      let now = on;
      for (const [n, to] of [...(judged.drop ? [[judged.drop, null]] : []), [limb, hold]]) {
        const after = { ...now, [n]: to };
        steps.push({ limb: n, from: now[n], to, was: now, on: after, ...pathSituations(this.body, this.grips, now, { n, hold: to }, opts) });
        now = after;
      }
      // every stance once: resting before, between and after the movements, letting go and grabbing
      const failed = [];
      const search = async (job) => {
        const { key } = this.#hold(run, job, prio), a = await this.service.request(job, prio);
        if (a && !a.ok) failed.push({ ...a, key });
        return a;
      };
      const known = (o) => { const v = rest(o); return v ? { ok: true, v } : search(this.#job(makeSituation(this.body, this.grips, o, opts), 'rest')); };
      onProgress?.({ stage: 'stances' });
      const rests = Promise.all([on, ...steps.map((s) => s.on)].map(known));
      const airs = Promise.all(steps.flatMap((s) => [s.R && search(this.#job(s.R, 'R')), s.G && search(this.#job(s.G, 'G'))]));
      const at = await rests, air = await airs;
      if (run.cancelled) return CANCELLED;
      if (failed.length) return no('stance', reasonText(failed[0]), { blocked: failed[0].blocked, tooWeak: failed[0].tooWeak, key: failed[0].key });
      if (at.includes(null) || steps.some((s, k) => (s.R && !air[2 * k]) || (s.G && !air[2 * k + 1]))) return CANCELLED;
      onProgress?.({ stage: 'path' });
      const found = await Promise.all(steps.map((s, k) => {
        const A = at[k].v, B = at[k + 1].v;
        s.v = { A, R: s.R ? air[2 * k].v : A, G: s.G ? air[2 * k + 1].v : B, B };
        const job = { kind: 'path', limb: s.limb, before: s.before, after: s.after, ...s.v, passive: this.passive };
        this.#hold(run, job, prio);
        return this.service.request(job, prio);
      }));
      if (run.cancelled || found.includes(null)) return CANCELLED;
      found.forEach((path, k) => { steps[k].path = path; });
      return found.every((p) => p.ok) ? { ...yes(judged.drop, judged.on), steps } : no_({ steps });
    });
  }
}
