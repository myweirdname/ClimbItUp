// Step 1: a finished path as it is shown (src/pathPlay.js).   node --no-deprecation tools/playTest.js [set.json] [--moves=2,4] [--hall=plan/hall.json]     exit code 1 when something is red
//   Default set: src/hall/moves/vert-1.measured.json (about 3 s per move). plan/hall.json: tools/hallData.js
//   Per move: 1 the two rest stances are untouched and the time only goes forward · 2 every pose, also what the game draws in between, is allowed · 3 hip bone and head are shaken less than with the old clock
//             4 elbows and knees keep their speed limit (10 % for the drawing in steps of 1/60 s) · 5 no waiting at the ends (longer than 0.15 s without the body or a limb moving 1 mm)
import { registerHooks } from 'node:module';
import fs from 'node:fs';
const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d, own = fs.readFileSync(new URL('./situationTest.js', import.meta.url), 'utf8'), stub = new Function(`${own.slice(own.indexOf('function stubThree'), own.indexOf('if (NODE)'))}; return stubThree();`)();
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' || spec.startsWith('https://cdn.jsdelivr.net/npm/three@') ? { url: stub, shortCircuit: true } : next(spec, ctx)) });
const MP = await import('../src/movePath.js'), PP = await import('../src/pathPlanner.js'), ST = await import('../src/situation.js'), SW = await import('../src/stanceWall.js'), TH = await import('../src/thickness.js');
const file = process.argv.slice(2).find((a) => !a.startsWith('--')) || new URL('../src/hall/moves/vert-1.measured.json', import.meta.url), set = JSON.parse(fs.readFileSync(file, 'utf8')), H = JSON.parse(fs.readFileSync(arg('hall', 'plan/hall.json'), 'utf8')); H.body.shape = TH.SHAPE[H.body.key] || null;
const wall = SW.openWall(H.wall), p = H.problems.find((q) => q.id === set.problem), only = arg('moves', '').split(',').filter(Boolean).map(Number), h = 1 / 60, LIMBS = MP.LIMBS, D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); let red = 0;
const say = (ok, t) => { console.log(ok ? 'ok   ' : 'RED  ', t); if (!ok) red++; };
function look(move, E) { // shaking of hip bone and head (m/s²), fastest bend (°/s), waiting at the ends (s)
  const T = E.at(-1).t, P = []; for (let t = 0; t < T + h; t += h) P.push(MP.poseAt(move, E, Math.min(t, T)).P); let shake = 0, bend = 0; const tips = (q) => [q.X, q.head, ...LIMBS.map((n) => (n[1] === 'h' ? q.wr[n] : q.kn[n]))];
  for (let i = 1; i < P.length; i++) { for (const n of LIMBS) bend = Math.max(bend, Math.abs(MP.flexOf(P[i], n) - MP.flexOf(P[i - 1], n)) / h); if (i < P.length - 1) for (const k of ['X', 'head']) shake = Math.max(shake, Math.hypot(...P[i][k].map((x, d) => P[i + 1][k][d] - 2 * x + P[i - 1][k][d])) / h / h); }
  const still = (Q) => { let i = 1; while (i < Q.length && tips(Q[i]).every((x, j) => D(x, tips(Q[0])[j]) < 1e-3)) i++; return (i - 1) * h; }; return { T, shake, bend, wait: Math.max(still(P), still(P.slice().reverse())) };
}
for (const [k, m] of set.moves.entries()) {
  if (!m.C || (only.length && !only.includes(k + 1))) continue; const { before: R, after: G } = ST.moveSituations(H.body, H.grips, set.rests[k].on, { n: m.limb, hold: m.to }, { frame: p.frame, floor: H.floor }), move = MP.makeMove({ limb: m.limb, before: { ...R, wall }, after: { ...G, wall } }, { passive: set.passive || 'measured' });
  const C = m.C.map((q) => [...q, ...new Array(Math.max(0, move.n - q.length)).fill(0)]), path = { C, spans: m.spans }, t = PP.task(move, { do: 'time', path }), name = `${set.problem} ${k + 1} ${m.limb}`; if (!t.more.play) { say(false, `${name}: shown with the old clock`); continue; }
  const E = MP.frames({ ...path, more: t.more }, PP.FRAMES), old = look(move, MP.clock(move, MP.frames({ ...path, more: MP.fineFrames(move, path, PP.FRAMES) }, PP.FRAMES))), now = look(move, E), end = (f, c) => { const a = MP.evalFrame(move, f.phase, f.u, f.v, { open: true, light: true }).P, b = MP.evalFrame(move, f.phase, f.u, c, { open: true, light: true }).P; return Math.max(D(a.X, b.X), ...LIMBS.map((n) => (n[1] === 'h' ? D(a.el[n], b.el[n]) : D(a.kn[n], b.kn[n])))); };
  const off = Math.max(end(E[0], C[0]), end(E.at(-1), C.at(-1))), forward = E.every((f, i) => !i || f.t > E[i - 1].t || (f.phase !== E[i - 1].phase && f.t === E[i - 1].t));
  say(off < 1e-5 && forward && !t.wrong && now.shake < old.shake && now.bend < 1.1 * MP.RATE.limb && now.wait < 0.15, `${name}: rest ${(1000 * off).toFixed(3)} mm off${forward ? '' : ', TIME BACK'} · not allowed ${t.wrong} · shaking ${old.shake.toFixed(0)} → ${now.shake.toFixed(0)} m/s² · bend ${now.bend.toFixed(0)}°/s · waits ${now.wait.toFixed(2)} s · ${old.T.toFixed(2)} → ${now.T.toFixed(2)} s`);
}
console.log(red ? `${red} RED` : 'all green'); process.exitCode = red ? 1 : 0;
