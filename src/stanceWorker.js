// Step 1, building step 2: a module worker that computes tasks for stanceService.js. Knows nothing about order, priority or answers.
//   in:  { type: 'wall', wall } once · { type: 'job', id, job } before its first task · { type: 'task', id, job: id, task } · { type: 'drop', job: id }
//   out: { ready: true } · { id, result, ms } or { id, error, ms }   ms = how long the task took here
// Address: ?jobs=<module with KINDS> (default stanceJobs.js) and the ?clothing= of the page (thickness.js reads it from the address).
const { KINDS } = await import(new URLSearchParams(self.location.search).get('jobs') || './stanceJobs.js');
const { openWall } = await import('./stanceWall.js');

const jobs = new Map(); let shape = null;
self.onmessage = ({ data: m }) => {
  if (m.type === 'wall') shape = m.wall && openWall(m.wall);
  else if (m.type === 'job') jobs.set(m.id, { job: m.job, ctx: null });
  else if (m.type === 'drop') jobs.delete(m.job);
  else {
    let out; const t0 = performance.now();
    try {
      const j = jobs.get(m.job), kind = KINDS[j.job.kind];
      j.ctx ||= kind.open(j.job, shape);
      out = { id: m.id, result: kind.task(j.ctx, m.task) };
    } catch (e) { out = { id: m.id, error: String(e?.stack || e) }; }
    self.postMessage({ ...out, ms: performance.now() - t0 });
  }
};
self.postMessage({ ready: true });
