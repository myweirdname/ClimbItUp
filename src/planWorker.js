// The PLAN of a job, away from the page: the planner of a fast move (fastMove.js) solves large systems between its tasks (0.05 to 0.1 s at a time), which makes the picture stutter.
// Used by stanceService.js for kinds with `lead: true`. The tasks themselves still go to the ordinary workers, through the page.
//   in:  { type: 'wall', wall } once · { type: 'plan', id, job, workers } · { type: 'results', id, n, out } · { type: 'drop', id }
//   out: { ready } · { id, n, ask: tasks } · { id, note } · { id, result } or { id, error }
// Address: ?jobs= and ?clothing= as stanceWorker.js.
const { KINDS } = await import(new URLSearchParams(self.location.search).get('jobs') || './stanceJobs.js');
const { openWall } = await import('./stanceWall.js');

const waits = new Map(); let shape = null; // job id → Map(n → resolve). A dropped job never gets its results: its plan just ends there
self.onmessage = async ({ data: m }) => {
  if (m.type === 'wall') shape = m.wall && openWall(m.wall);
  else if (m.type === 'drop') waits.delete(m.id);
  else if (m.type === 'results') { const w = waits.get(m.id), ok = w?.get(m.n); w?.delete(m.n); ok?.(m.out); } else {
    const { id, job } = m, kind = KINDS[job.kind], mine = new Map(); let n = 0; waits.set(id, mine);
    const run = (ask) => new Promise((ok) => { mine.set(++n, ok); if (waits.get(id) === mine) self.postMessage({ id, n, ask }); }); run.workers = m.workers;
    try { const result = await kind.plan(job, kind.open(job, shape), run, (note) => self.postMessage({ id, note })); if (waits.delete(id)) self.postMessage({ id, result }); }
    catch (e) { if (waits.delete(id)) self.postMessage({ id, error: String(e?.stack || e) }); }
  }
};
self.postMessage({ ready: true });
