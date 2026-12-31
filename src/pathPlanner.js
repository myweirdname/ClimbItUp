// Step 1: which path planner the service (stanceService.js) uses. Same interface as the first version of this file; the planner behind it = searchPath (pathSearch.js).
//
//   VERSION                          part of the key: another planner does not use the saved paths of this one
//   plan(move, { A, R, G, B }, run)  → Promise of { ok, C, spans, J, frames, time, wrong, worst, jump, jumpAt } (plain data; jump = the most sudden step of a joint, m/s, only reported: pathLimits.js). run(list of tasks) → Promise of their results, in the same order
//   finish(move, { C, spans }, run)  a path that was found → its times and how it is shown, with the poses divided over the workers
//   task(move, t)                    one task (plain data in and out), done in a worker. Its answer only depends on the move and on t. { do: 'time', path } = finish in one worker
import { frames, timed, placeAt, placesBetween, fineFrames, evalFrame, HEAD_RATE, touches, frameTol as tolOf } from './movePath.js';
import { searchPath, doTask, jointsOf } from './pathSearch.js';
import { playOf } from './pathPlay.js';
import { EASE } from './pathEase.js';
import { TEMPO } from './pathTempo.js';
import { suddenStep } from './pathLimits.js';
import { headTrack, headSpeed } from './headTrack.js';
import { gazeTurns } from './gaze.js';

export const VERSION = 'sqp-9';
export const FRAMES = 60; // frames per span with a time (as movePathTest.js and moveSheet.js)

export const task = (move, t) => (t.do === 'time' ? alone(move, finished(move, t.path)) : t.do === 'finish' ? t.list.map((x) => PIECES[t.what](move, x)) : doTask(move, { ...t, best: t.best ?? Infinity })); // (Infinity is lost in JSON)

const SLOWER = [1, 0.75, 0.5]; // the chest turns as well: against the chest the head may have to turn slower than HEAD_RATE to keep that speed in space [numerical]
// The work of `finished`, pose by pose. It asks for lists of them (yield [what, list] → the results in the same order), so the same code runs in one worker (`alone`) and over all workers (`finish`)
const PIECES = { ...EASE, ...TEMPO,
  fine: (move, { path, part }) => fineFrames(move, path, FRAMES, part).at,
  frame(move, { phase, u, v, turn }) { // one frame: is it allowed, and what the clock and the head need to know
    const e = evalFrame(move, phase, u, v, { open: true, turn }), { X, pelvis, skull, ang, turn: head, lag } = e.P; let bad = !Number.isFinite(e.cost) || (phase === 1 && (move.how === 'hold' || touches(move, u)) && (lag || 0) > 1e-4), worst = 0; for (const [k, x] of e.limits) { if (!(x <= tolOf(k))) bad = true; if (Number.isFinite(x)) worst = Math.max(worst, x); }
    return { bad, worst, can: !!e.can, w: e.w, leg: e.leg, lean: e.lean, P: { X, pelvis, skull, ang, turn: head, chest: e.P.chest, head: e.P.head, ...(move.how === 'off' ? { foot: e.P.an[move.limb] } : {}) } };
  },
  joints: (move, { phase, u, v, turn }) => jointsOf(evalFrame(move, phase, u, v, { open: true, only: true, turn }).P),
};
const FINE = 24; // parts of the path in which `fine` is divided: some of them take much longer than others [numerical]
function alone(move, g) { let q = g.next(); while (!q.done) { const [what, list] = q.value; q = g.next(list.map((x) => PIECES[what](move, x))); } return q.value; }
export async function finish(move, path, run, options) {
  const W = Math.max(1, run.workers || 1), g = finished(move, path, options); let q = g.next();
  while (!q.done) { const [what, list] = q.value, n = Math.min(W, list.length), parts = Array.from({ length: n }, (_, i) => list.filter((_x, k) => k % n === i)), r = n ? await run(parts.map((l) => ({ do: 'finish', what, list: l }))) : []; q = g.next(list.map((_, k) => r[k % n][Math.floor(k / n)])); }
  return q.value;
}
// The finished path: is every frame allowed, also what the game draws between them, and when is it shown? time[i] belongs to frames(path, FRAMES)[i]
// seen (fastMove.js checkAll): the same frames and the ones between them were looked at already, and all allowed · jump: also the most sudden step (pathLimits.js)
function* finished(move, { C, spans }, { seen = null, jump = false } = {}) { // more = the poses added where a joint moves unevenly within a frame (movePath.js fineFrames); they belong to the path from here on
  const path = { C, spans }, place = ({ phase, u, v, turn }) => ({ phase, u, v, turn }), pose = function* (F) { const r = yield ['frame', F.map(place)]; return F.map((f, i) => ({ ...f, ...r[i] })); };
  const sum = (all) => ({ wrong: all.filter((f) => f.bad).length, worst: Math.max(0, ...all.map((f) => f.worst)), head: headSpeed(all.sort((a, b) => a.t - b.t)), at: all.filter((f) => f.bad).map((f) => f.t) }); // (head: its top speed, degrees per second, between the frames too: it can jump there and back)
  const judge = function* (E) { return sum([...E, ...(yield* pose(placesBetween(E)))]); }; let E, old;
  if (seen) { E = seen.E; path.more = { m: FRAMES, at: seen.at }; old = { wrong: 0, worst: seen.worst, head: headSpeed([...E, ...seen.between].sort((a, b) => a.t - b.t)) }; }
  else { const n = frames(path, FRAMES).length, cut = (i) => Math.floor(n * i / FINE), at = yield ['fine', Array.from({ length: FINE }, (_, i) => ({ path, part: [cut(i), cut(i + 1)] }))]; path.more = { m: FRAMES, at: at.flat() }; const F = frames(path, FRAMES); E = timed(Object.assign(yield* pose(F), { uneven: F.uneven }), move.room); old = yield* judge(E); }
  const out = yield* shownAs(E); if (!jump) return out;
  const F = frames({ C, spans, more: out.more }, FRAMES).map((f, i) => ({ ...f, t: f.t ?? out.time[i] })), end = F.at(-1).t, times = []; suddenStep((t) => { times.push(t); return []; }, end); const at = yield ['joints', times.map((t) => place(placeAt(F, t)))]; let k = 0; return { ...out, ...suddenStep(() => at[k++], end) };

  function* shownAs(E) {
    if (old.wrong) return { ...old, more: path.more, time: E.map((f) => f.t) };
    const shown = function* (E, now, more) { return { ...now, more, time: E.map((f) => f.t), ...(yield* headOf(E, now.head, more)) }; };
    const headOf = function* (E, head, more) { for (const part of SLOWER) { if (head <= 1.1 * HEAD_RATE) break; const turns = headTrack(E, part)?.map((x) => x.map((y) => Math.round(y * 1e7) / 1e7)); if (!turns) break; // (a tenth: the tempo keeps its speed limits only nearly, pathTempo.js)
      const now = yield* judge(yield* pose(E.map((f, i) => ({ t: f.t, phase: f.phase, u: f.u, v: f.v, turn: turns[i] })))); if (!now.wrong && now.head < head) { head = now.head; more.turns = turns; } }
      const S = more.turns ? yield* pose(E.map((f, i) => ({ t: f.t, phase: f.phase, u: f.u, v: f.v, turn: more.turns[i] }))) : 'can' in E[0] && E[0].P.chest ? E : yield* pose(E.map(({ t, phase, u, v }) => ({ t, phase, u, v }))); // (the frames of the full check know less of a pose)
      const g = yield* gazeTurns(move, S, { pose, judge, now: { head } }); if (g) { more.turns = g.turns; head = g.head; more.gaze = true; } return { head }; };
    // as it is shown: judged the same way, also between its poses; when it breaks a limit there it is smoothed less, and only when no smoothing is allowed is the path shown with the old clock
    for (let p = yield* playOf(move, E); p; p = yield* playOf(move, E, p.sigma)) { const { play } = p, F = yield* pose(play.map(([t, phase, u, ...v]) => ({ t, phase, u, v }))), now = yield* judge(F); if (!now.wrong) return yield* shown(F, now, { ...path.more, play }); }
    return yield* shown(E, old, path.more);
  }
}

// options: { seed = 1, saved, rule } of searchPath
export async function plan(move, S, run, options = {}) {
  const p = await searchPath(move, S, { ...options, run }); if (!p.C) return { ok: false, J: Infinity };
  const path = { C: p.C, spans: p.spans }, t = await finish(move, path, run);
  return { ok: p.ok && !t.wrong, ...path, more: t.more, J: p.J, frames: FRAMES, time: t.time, wrong: t.wrong, worst: t.worst, jump: p.jump, jumpAt: p.jumpAt };
}
