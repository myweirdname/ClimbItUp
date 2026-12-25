// The saved start stances of the 18 hall problems, src/hall/starts.json: with them a problem opens without computing. In a page of the game, on ?wall=hall:
//
//   S = await import('/tools/hallStarts.js'); await S.make()     works them all out again (minutes) → the text of the file. How far: S.progress
//   await S.check()                                              does the file still belong to this code? → { ok, red: [...], again, seconds }
//
// A start is saved under the key that the game itself asks with (cost and search version, body, wall, holds). Another key: the game works the start out itself, so an old file is never
// wrong, only useless. The one thing a key does not see is a change of the code without a new version number. Therefore check() looks at every problem for
//   KEY    is there a start under the key of now?                COST   is it still allowed, at exactly the cost that is written down?
// and, when any file that the search is made of has changed since (the print `code`), it works all starts out AGAIN: every number has to be the same. again: true = always, false = never.
import { StanceService, wallData } from '../src/stanceService.js';
import { MoveRules } from '../src/moveRules.js';
import { bodyData, gripsOf, frameOfStart, wallKey, hash } from '../src/situation.js';
import { openWall } from '../src/stanceWall.js';
import { makeProblem } from '../src/stanceCost.js';
import { LIMBS } from '../src/limbNames.js';

const FILE = new URL('../src/hall/starts.json', import.meta.url), PASSIVE = 'measured';
export let progress = '';
const game = () => ({ climber: window.game.climber, wall: window.game.wall });

// every module the workers of the search are made of, as one print
export async function codePrint(first = ['../src/stanceWorker.js', '../src/stanceService.js', '../src/moveRules.js']) {
  const seen = new Map(), walk = async (url) => {
    if (seen.has(url)) return; seen.set(url, ''); const text = (await (await fetch(url, { cache: 'no-cache' })).text()).replace(/\r\n/g, '\n'); seen.set(url, text);
    for (const [, to] of text.matchAll(/^(?:import|export)\b[^'"\n]*?(?:from\s*)?['"](\.[^'"]+)['"]/gm)) await walk(new URL(to, url).href);
  };
  for (const f of first) await walk(new URL(f, import.meta.url).href);
  return hash([...seen].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, t]) => t).join('\n'));
}

// ask(id, rules, on, service) for every problem, with a service of its own that starts from `saved`
async function each({ climber, wall }, options, ask) {
  if (!wall.problems) throw new Error('open the page with ?wall=hall'); await climber.loading;
  const body = bodyData(climber), id = wallKey(wall.shape), shape = wallData(wall.shape, id), service = new StanceService({ wall: shape, store: null, ...options }), grips = gripsOf(wall.holds, body.foot), floor = wall.floor ?? null;
  await service.ready;
  try {
    for (const [i, p] of wall.problems.entries()) {
      progress = `${i + 1}/${wall.problems.length} ${p.id}`; const on = Object.fromEntries(LIMBS.map((n) => [n, p.start[n]?.id ?? null]));
      await ask(p.id, new MoveRules({ body, grips, frame: frameOfStart(p.start), floor, service, passive: PASSIVE }), on, service, shape);
    }
    return service.export();
  } finally { service.stop(); progress = 'done'; }
}

async function compute(g, workers) {
  const red = [], out = await each(g, workers ? { workers } : {}, async (id, rules, on) => { const a = await rules.first(on).promise; if (!a.ok) red.push(`${id}: no start (${a.why})`); });
  return { red, answers: out.answers };
}

export async function make({ climber, wall, workers = 0 } = game()) {
  const { red, answers } = await compute({ climber, wall }, workers); if (red.length) throw new Error(red.join(', '));
  return `{ "about": "Start stances of the hall problems. Made by tools/hallStarts.js, do not edit.", "format": 1, "code": "${await codePrint()}",\n"answers": [\n${answers.map((a) => JSON.stringify(a)).join(',\n')}\n] }\n`;
}

// file: other contents than the file itself (proof that it can turn red)
export async function check({ climber, wall, workers = 0, again = null, file = null } = {}) {
  const g = climber ? { climber, wall } : game(), t0 = performance.now(), red = []; let f = file;
  if (!f) { const r = await fetch(FILE, { cache: 'no-cache' }); if (!r.ok) return { ok: false, red: ['no file src/hall/starts.json'], again: false }; f = await r.json(); }
  let known = 0;
  await each(g, { workers: 0, saved: [f] }, async (id, rules, on, service, shape) => {
    let job = null; service.request = async (j) => { job = j; return service.get(service.keyOf(j)); }; // (looks it up, computes nothing)
    const a = await rules.first(on).promise; if (!a.ok) { red.push(`${id}: ${service.get(service.keyOf(job)) ? 'saved as impossible' : 'not in the file, the key is another one now'}`); return; }
    known++; const e = makeProblem({ ...job.situation, wall: openWall(shape) }, 'rest', { passive: PASSIVE }).eval(Float64Array.from(a.v), { open: true });
    if (!e.ok || !e.can) red.push(`${id}: not allowed any more (${[...e.limits].filter(([, x]) => x > 0).map(([n]) => n).slice(0, 5).join(', ') || 'too weak'})`); else if (e.cost !== a.cost) red.push(`${id}: cost ${e.cost}, in the file ${a.cost}`);
  });
  if (f.answers.length !== known) red.push(`${f.answers.length} answers in the file, ${known} used`);
  const same = f.code === await codePrint(), redo = again ?? !same;
  if (redo) {
    const now = await compute(g, workers), old = new Map(f.answers.map((a) => [a.key, JSON.stringify(a)])); red.push(...now.red);
    for (const a of now.answers) if (old.has(a.key) && old.get(a.key) !== JSON.stringify(a)) red.push(`worked out again and different: ${a.key.slice(-16)}`);
  } else if (!same) red.push('the code of the search has changed since the file was made: run check() of tools/hallStarts.js by itself');
  return { ok: !red.length, red, again: redo, code: same ? 'same' : 'changed', seconds: Math.round((performance.now() - t0) / 100) / 10 };
}
