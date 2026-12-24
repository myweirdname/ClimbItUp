// Step 1, building step 2: a module worker that computes tasks for stanceService.js. Knows nothing about order, priority or answers.
//   in:  { type: 'wall', wall } once · { type: 'job', id, job } before its first task · { type: 'task', id, job: id, task } · { type: 'drop', job: id }
//   out: { ready: true } · { id, result, ms } or { id, error, ms }   ms = how long the task took here · { beat: true } now and then while it computes
// SIGN OF LIFE. A task runs without a break, so no timer can speak for this worker. Every computation keeps asking the wall for distances: that call
// posts a beat at most every ?beat= ms (default 2000). stanceService.js restarts a worker that is busy and stays silent.
// Address: ?jobs=<module with KINDS> (default stanceJobs.js) and the ?clothing= of the page (thickness.js reads it from the address).
const { KINDS } = await import(new URLSearchParams(self.location.search).get('jobs') || './stanceJobs.js');
const { openWall } = await import('./stanceWall.js');

const jobs = new Map(); let shape = null;
const BEAT = +new URLSearchParams(self.location.search).get('beat') || 2000;
let calls = 0, spoke = 0;
function alive() { // (the clock is only read every 64th call: the wall is asked very often)
  if (++calls & 63) return; const t = performance.now(); if (t - spoke >= BEAT) { spoke = t; self.postMessage({ beat: true }); }
}
function beating(w) { if (w) { const dist = w.dist; w.dist = function (...a) { alive(); return dist.apply(this, a); }; } return w; } // (same numbers)
self.onmessage = ({ data: m }) => {
  if (m.type === 'wall') shape = beating(m.wall && openWall(m.wall));
  else if (m.type === 'job') jobs.set(m.id, { job: m.job, ctx: null });
  else if (m.type === 'drop') jobs.delete(m.job);
  else {
    let out; const t0 = performance.now(); spoke = t0;
    try {
      const j = jobs.get(m.job), kind = KINDS[j.job.kind];
      j.ctx ||= kind.open(j.job, shape);
      out = { id: m.id, result: kind.task(j.ctx, m.task) };
    } catch (e) { out = { id: m.id, error: String(e?.stack || e) }; }
    self.postMessage({ ...out, ms: performance.now() - t0 });
  }
};
self.postMessage({ ready: true });
