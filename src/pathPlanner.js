// Step 1: which path planner the service (stanceService.js) uses. Same interface as the first version of this file; the planner behind it = searchPath (pathSearch.js).
//
//   VERSION                          part of the key: another planner does not use the saved paths of this one
//   plan(move, { A, R, G, B }, run)  → Promise of { ok, C, spans, J, frames, time, wrong, worst, jump, jumpAt } (plain data; jump = the most sudden step of a joint, m/s, only reported: pathLimits.js). run(list of tasks) → Promise of their results, in the same order
//   task(move, t)                    one task (plain data in and out), done in a worker. Its answer only depends on the move and on t
import { frames, clock, drawnBetween, fineFrames, evalFrame, HEAD_RATE } from './movePath.js';
import { searchPath, doTask } from './pathSearch.js';
import { playOf } from './pathPlay.js';
import { headTrack, headSpeed } from './headTrack.js';

export const VERSION = 'sqp-7';
export const FRAMES = 60; // frames per span with a time (as movePathTest.js and moveSheet.js)
// what a frame may break a limit by: body in a hold 0, in the wall or crash pad 1 mm, joints and body against body 1° or 1 cm; the hand or foot may not stay behind (as tools/planHall.js) [assumption]
const tolOf = (k) => (/ hold \d+$/.test(k) ? 1e-9 : / wall$|^mat| mat$/.test(k) ? 1e-3 : 0.01);

export const task = (move, t) => (t.do === 'time' ? timed(move, t.path) : doTask(move, { ...t, best: t.best ?? Infinity })); // (Infinity is lost in JSON)

const SLOWER = [1, 0.75, 0.5]; // the chest turns as well: against the chest the head may have to turn slower than HEAD_RATE to keep that speed in space [numerical]
// The finished path: is every frame allowed, also what the game draws between them, and when is it shown? time[i] belongs to frames(path, FRAMES)[i]
function timed(move, { C, spans }) { // more = the poses added where a joint moves unevenly within a frame (movePath.js fineFrames); they belong to the path from here on
  const path = { C, spans }; path.more = fineFrames(move, path, FRAMES); const E = clock(move, frames(path, FRAMES)), judge = (E) => { let wrong = 0, worst = 0; const all = [...E, ...drawnBetween(move, E)];
    for (const f of all) { let bad = !Number.isFinite(f.cost) || (f.phase === 1 && (f.P.lag || 0) > 1e-4); for (const [k, x] of f.limits) { if (!(x <= tolOf(k))) bad = true; if (Number.isFinite(x)) worst = Math.max(worst, x); } if (bad) wrong++; } return { wrong, worst, head: headSpeed(all.sort((a, b) => a.t - b.t)) }; }; // (head: its top speed, degrees per second, between the frames too: it can jump there and back)
  const old = judge(E); if (old.wrong) return { ...old, more: path.more, time: E.map((f) => f.t) };
  const shown = (E, now, more) => ({ ...now, more, time: E.map((f) => f.t), ...headOf(E, now.head, more) });
  const turned = (E, turns) => E.map((f, i) => ({ t: f.t, phase: f.phase, u: f.u, v: f.v, turn: turns[i], ...evalFrame(move, f.phase, f.u, f.v, { open: true, turn: turns[i] }) }));
  const headOf = (E, head, more) => { for (const part of SLOWER) { if (head <= 1.1 * HEAD_RATE) break; const turns = headTrack(E, part)?.map((x) => x.map((y) => Math.round(y * 1e7) / 1e7)); if (!turns) break; // (a tenth: the tempo keeps its speed limits only nearly, pathTempo.js)
    const now = judge(turned(E, turns)); if (!now.wrong && now.head < head) { head = now.head; more.turns = turns; } } return { head }; };
  // as it is shown: judged the same way; when it breaks a limit the path is shown with the old clock
  const play = playOf(move, E), F = play && play.map(([t, phase, u, ...v]) => ({ t, phase, u, v, ...evalFrame(move, phase, u, v, { open: true }) })), now = F && judge(F); if (!now || now.wrong) return shown(E, old, path.more);
  return shown(F, now, { ...path.more, play });
}

// options: { seed = 1, saved, rule } of searchPath
export async function plan(move, S, run, options = {}) {
  const p = await searchPath(move, S, { ...options, run }); if (!p.C) return { ok: false, J: Infinity };
  const path = { C: p.C, spans: p.spans }, [t] = await run([{ do: 'time', path }]);
  return { ok: p.ok && !t.wrong, ...path, more: t.more, J: p.J, frames: FRAMES, time: t.time, wrong: t.wrong, worst: t.worst, jump: p.jump, jumpAt: p.jumpAt };
}
