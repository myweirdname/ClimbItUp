// Every body its own joints and strength (src/anatomy.js jointsOf, src/body/strength.js).   node --no-deprecation tools/jointsTest.js     exit code 1 when something is red
//   1. the standard body is exactly the table of anatomy.js, also when it is written out as { reach: 2 }
//   2. two bodies in turn do not touch each other's answers (the kernel holds the table of one body at a time)
//   5. a thigh that crosses the other one turns outward less far (hipAcross, anatomy.js), in the kernel exactly as in anatomy.js
//   3. joints only: what a less supple body is allowed, a more supple one is allowed as well · 4. half the strength in the arms and hands never costs less
import { readReference } from './strengthTest.js';
const ref = await readReference(), { makeProblem } = await import('../src/stanceCost.js'), { jointsOf, jointsFor, STANDARD, bounds, hipAcross } = await import('../src/anatomy.js');
const red = [], say = (ok, t) => { console.log(ok ? 'ok   ' : 'RED  ', t); if (!ok) red.push(t); };
const JOINT = /^[lr][hf] (hip|knee|ankle|shoulder|elbow|forearm|wrist)\.|^[lr]f foot (in|out|tilt)|^(back|neck)\.|^twist of|^flexibility/, sum = (e) => { let s = 0; for (const [k, x] of e.limits) if (x > 0 && JOINT.test(k)) s += x; return s; };
say(JSON.stringify(jointsOf({ reach: 2 })) === JSON.stringify(STANDARD) && jointsFor({}) === STANDARD, 'the standard body = the table of anatomy.js');
const bodies = { stiff: { limber: { reach: 1 } }, supple: { limber: { reach: 3 } }, hips: { limber: { shift: { hip: -1 } } }, weak: { strong: { arm: 0.5, grip: 0.5 } } };
let n = 0, touched = 0, wrongWay = 0, cheaper = 0, moved = 0; for (const q of ref.list) {
  const ask = (extra) => makeProblem({ ...q.S, body: { ...q.S.body, ...extra } }, 'rest', { passive: 'measured' }), own = ask({}), look = (pb) => pb.eval(q.v, { open: true }), print = (e) => JSON.stringify([e.cost, [...e.limits]]), a = look(own), before = print(a), o = {};
  n++; for (const [k, b] of Object.entries(bodies)) { o[k] = look(ask(b)); if (print(look(own)) !== before) touched++; }
  if (sum(o.stiff) < sum(a) - 1e-12 || sum(a) < sum(o.supple) - 1e-12 || sum(o.hips) < sum(a) - 1e-12) wrongWay++; if (sum(o.stiff) > sum(a)) moved++; if (a.forces?.ok && o.weak.forces?.ok && o.weak.cost < a.cost - 1e-9) cheaper++;
}
say(touched === 0, `${n} stances: another body in between changes nothing (${touched})`); say(wrongWay === 0 && moved > 0, `less supple = never more allowed (${wrongWay} the wrong way, ${moved} with a joint further over its end)`); say(cheaper === 0, `half the strength never costs less (${cheaper})`);
let feet = 0, crossed = 0, off = 0; for (const q of ref.list) { const e = makeProblem(q.S, 'rest', { passive: 'measured' }).eval(q.v, { open: true }); for (const f of ['lf', 'rf']) { const x = e.limits.get(`${f} hip.externalRotation`), g = e.P.ang?.[f]; if (x === undefined || !g) continue; feet++; if (g.abd < -5) crossed++; off = Math.max(off, Math.abs(x - (-g.rot - bounds('leg', g).rot.lo[1][1]) / 100)); } }
const leg = (abd) => bounds('leg', { flex: 60, abd, rot: -40, knee: 60 }).rot.lo[1][1];
say(feet > 40 && crossed > 4 && off < 1e-9, `the outward end of the hip: kernel = anatomy.js on ${feet} feet, ${crossed} of them crossed (at most ${off.toExponential(1)})`);
say(leg(0) === leg(20) && leg(-10) < leg(0) && leg(-25) < leg(-10) && hipAcross(-1, 1) > 0 && hipAcross(5, 35) === 1, `a crossed thigh turns outward less far: ${[20, 0, -10, -25].map((a) => leg(a).toFixed(0)).join(' ')} deg`);
console.log(red.length ? `${red.length} RED` : 'all green'); process.exitCode = red.length ? 1 : 0;
