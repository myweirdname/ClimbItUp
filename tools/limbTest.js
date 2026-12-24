// Step 1: feet, wrists and elbows of the new body in the moves the player sees. The limits of the cost only forbid what no body can do; these measures look at what looks odd long before that.
//
//   node tools/limbTest.js [set.json …]        all frames of the saved moves (default: src/hall/moves/*.json); exit code 1 when a set is worse than its ceiling (KNOWN), 2 when a set cannot be checked
//   limbsOf(P) / tally()                       the same measures for one pose, used on the drawn frames by plannedTest.js
//
//   footOut    degrees the foot points outwards against the thigh and knee (turn of the shin and of the foot together, as legAngles)
//   wristBack  degrees the wrist is bent backwards
//   elbowUp    degrees the elbow is turned up round the line shoulder – wrist: 0 = hangs straight below it, 90 = level with it, 180 = straight above it. An arm bent less than 20° has no such side
//   footTurn   degrees a foot that stands turns on its hold during one move (against where it was at the start)
// LIMIT = from where it looks odd. That is information, never red. KNOWN = how bad a set is now: [largest value, % of the time above the limit]. Worse than that = red: look at it, do not simply raise it.
const NODE = typeof process !== 'undefined' && !!process.versions?.node, DIRECT = NODE && /limbTest\.js$/.test(process.argv[1] || '');
const D = 180 / Math.PI, sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a) => Math.sqrt(dot(a, a)), across = (v, e) => { const k = dot(v, e) / dot(e, e); return [v[0] - e[0] * k, v[1] - e[1] * k, v[2] - e[2] * k]; };

export const LIMIT = {
  footOut: 35, // a bent knee lets the shin turn 23–29° outwards by itself (85 women: 35–44° in both directions together, about two thirds of it outwards); 8° for the foot under it [assumption]
  wristBack: 61, // seven climbers on ledges: 37 ± 12° at most for the hand that holds (Low 2005, table C-4); mean + 2 SD
  elbowUp: 90, // [assumption] resting climbers let the elbow hang; above the line it carries nothing
  footTurn: 50, // [assumption] a foot that stands stays where it is, or pivots a little on the toes
};
export const KNOWN = { // measured 2026-12-24, cost step1-5.3
  'vert-1.measured': { footOut: [66.2, 49.6], wristBack: [52.7, 0], elbowUp: [35.3, 0], footTurn: [139.5, 35.4] },
  'vert-1.penalty': { footOut: [54.4, 62.7], wristBack: [72.5, 0.7], elbowUp: [55.3, 0], footTurn: [146.5, 23.7] },
};

export function limbsOf(P) { // → { footOut: { lf, rf }, wristBack: { lh, rh }, elbowUp: { lh, rh } }
  const out = { footOut: {}, wristBack: {}, elbowUp: {} };
  for (const n of ['lf', 'rf']) if (P.ang[n]) out.footOut[n] = -P.ang[n].yaw;
  for (const n of ['lh', 'rh']) if (P.ang[n]) {
    out.wristBack[n] = -P.ang[n].wflex; const e = sub(P.wr[n], P.sh[n]), a = across(sub(P.el[n], P.sh[n]), e), down = across([0, -1, 0], e);
    if (P.ang[n].eflex >= 20 && len(down) > 0.1) out.elbowUp[n] = D * Math.acos(Math.max(-1, Math.min(1, dot(a, down) / len(a) / len(down)))); // (an arm that points straight up or down has no "below")
  }
  return out;
}
// Collects frames: add(P, dt, { standing, up, where }), start() at the beginning of a move → table() = { footOut: { max, at, share }, … }, share = % of the time above LIMIT
export function tally() {
  const T = Object.fromEntries(Object.keys(LIMIT).map((k) => [k, { max: 0, at: '', over: 0 }])); let time = 0, first = {};
  return {
    start() { first = {}; },
    add(P, dt, { standing = [], up = {}, where = '' } = {}) {
      const q = limbsOf(P); q.footTurn = {}; time += dt;
      for (const n of standing) { const d = across(sub(P.toe[n], P.an[n]), up[n]); if (len(d) < 0.03) continue; first[n] ||= d; q.footTurn[n] = D * Math.acos(Math.max(-1, Math.min(1, dot(d, first[n]) / len(d) / len(first[n])))); }
      for (const k in LIMIT) { const list = Object.entries(q[k]); if (list.some(([, x]) => x > LIMIT[k])) T[k].over += dt; for (const [n, x] of list) if (x > T[k].max) { T[k].max = x; T[k].at = `${n} ${where}`; } }
    },
    table: () => Object.fromEntries(Object.entries(T).map(([k, q]) => [k, { max: Math.round(10 * q.max) / 10, at: q.at, share: time ? Math.round(1000 * q.over / time) / 10 : 0 }])),
  };
}
const PLAY = 0.5; // degrees and %: rounding, and a few frames more or less
export function judge(name, table) { const K = KNOWN[name]; if (!K) return null; return Object.entries(table).filter(([k, q]) => q.max > K[k][0] + PLAY || q.share > K[k][1] + PLAY).map(([k, q]) => `${k} ${q.max}° (${q.at}), ${q.share} % of the time above ${LIMIT[k]}°; was ${K[k][0]}°, ${K[k][1]} %`); }

// the measure of the elbow itself, on arms whose answer is plain: shoulder at 0, wrist straight in front, elbow below, beside and above the line
export function selfCheck() {
  const arm = (x, y) => ({ ang: { lh: { eflex: 60, wflex: -30 }, lf: { yaw: -20 } }, sh: { lh: [0, 0, 0] }, wr: { lh: [0, 0, -0.4] }, el: { lh: [x, y, -0.2] } }), red = [];
  for (const [x, y, want] of [[0, -0.2, 0], [-0.2, 0, 90], [0, 0.2, 180], [-0.2, 0.2, 135]]) { const q = limbsOf(arm(x, y)); if (!(Math.abs(q.elbowUp.lh - want) < 1e-6 && q.wristBack.lh === 30 && q.footOut.lf === 20)) red.push(`elbow at ${x}, ${y}: ${q.elbowUp.lh}, should be ${want}`); }
  return red;
}

// ---- the saved moves, in Node ----
async function movesTable(set, ref) {
  const MP = await import('../src/movePath.js'), id = set.problem.replace(/-[A-Z]$/, ''), p = ref.D.problems[id]; if (!p) return { missing: `no holds of ${set.problem} in strengthReference.json` }; // (vert-1-C = the same holds in another order)
  const at = new Map(), base = ref.list.find((q) => q.name.startsWith(id + ' ')).S; for (const s of p.stances) for (const n in s.limbs) at.set(`${n} ${s.on[n]}`, s.limbs[n]);
  const T = tally(), lacks = new Set(), situation = (on, next) => { const limbs = {}; for (const n in on) if (on[n] != null) { const c = at.get(`${n} ${on[n]}`); if (c) limbs[n] = c; else lacks.add(`${n} on ${on[n]}`); } return { ...base, limbs, next }; };
  let frames = 0; const refused = [];
  for (const [k, m] of set.moves.entries()) {
    if (!m.ok) { refused.push(k + 1); continue; } const goal = m.to != null ? at.get(`${m.limb} ${m.to}`) : null, before = situation(set.rests[k].on, goal && { n: m.limb, at: goal.wrist || goal.p }), after = situation(set.rests[k + 1].on, null); if (lacks.size) continue;
    const move = MP.makeMove({ limb: m.limb, before, after: { ...after, next: before.next } }, { passive: set.passive }), C = m.C.map((q) => [...q, ...new Array(Math.max(0, move.n - q.length)).fill(0)]), F = MP.frames({ C, spans: m.spans, more: m.more }, set.frames);
    const standing = ['lf', 'rf'].filter((n) => n !== m.limb && before.limbs[n]), up = Object.fromEntries(standing.map((n) => [n, before.limbs[n].up])); T.start();
    F.forEach((f, i) => { frames++; T.add(MP.evalFrame(move, f.phase, f.u, f.v, { open: true, light: true }).P, i ? m.time[i] - m.time[i - 1] : 0, { standing, up, where: `move ${k + 1}, ${m.time[i].toFixed(2)} s` }); });
  }
  return { table: T.table(), frames, refused, missing: lacks.size ? `the reference does not have ${[...lacks].join(', ')}` : null };
}
if (DIRECT) {
  const fs = await import('node:fs'), { fileURLToPath } = await import('node:url'), ref = await (await import('./strengthTest.js')).readReference() /* (that file also stands in for three.js) */, dir = fileURLToPath(new URL('../src/hall/moves/', import.meta.url));
  const files = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => dir + f), own = selfCheck(); let red = own.length, unchecked = 0;
  console.log(`${own.length ? 'RED  ' : 'ok   '}the measure of the elbow on plain arms${own.map((x) => '\n       ' + x).join('')}`);
  for (const f of files) {
    const set = JSON.parse(fs.readFileSync(f, 'utf8')), name = `${set.problem}.${set.passive}`, r = await movesTable(set, ref); if (r.missing) { unchecked++; console.log(`NOT CHECKED ${f}: ${r.missing}`); continue; }
    const bad = judge(name, r.table); if (bad?.length) red++;
    console.log(`${bad === null ? 'NEW  ' : bad.length ? 'RED  ' : 'ok   '}${name}: ${set.moves.length - r.refused.length} moves, ${r.frames} frames${r.refused.length ? `; no path for move ${r.refused.join(', ')}` : ''}${bad?.length ? ', worse than before:' + bad.map((x) => '\n       ' + x).join('') : ''}`);
    for (const [k, q] of Object.entries(r.table)) console.log(`       ${k.padEnd(9)} at most ${String(q.max).padStart(5)}° (${q.at}) · above ${LIMIT[k]}° for ${q.share} % of the time`);
  }
  process.exitCode = red ? 1 : unchecked ? 2 : 0;
}
