// The test hall as plain data for tools/planHall.js (Node cannot load the model, the hold meshes or the hall itself). Run once in the browser, on ?wall=hall with Erika,
// and again when the hall, the holds or the body measurements change:
//   const D = await import('./tools/hallData.js'); D.hallData(window.game)   → write it as JSON to plan/hall.json
import { bodyData, gripsOf, frameOfStart, wallKey } from '../src/situation.js';
import { wallData } from '../src/stanceWall.js';

const ids = (o) => Object.fromEntries(Object.entries(o).map(([n, h]) => [n, h ? h.id : null]));
export function hallData({ climber, wall }) {
  const body = bodyData(climber), id = wallKey(wall.shape);
  return { body, grips: gripsOf(wall.holds, body.foot), wallId: id, wall: wallData(wall.shape, id), floor: wall.floor ?? null,
    problems: wall.problems.map((p) => ({ id: p.id, start: ids(p.start), beta: p.beta.map(([n, h]) => [n, h ? h.id : null]), top: p.top.id, frame: frameOfStart(p.start), names: Object.fromEntries(p.holds.map((h) => [h.id, h.displayName])) })) };
}
