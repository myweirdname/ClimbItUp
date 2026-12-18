// Row (j) of the regression test (hall step a2): the TEST HALL as "before" measurement for the steps b–g. Per problem (all 18)
// one fixed playback (start + beta, test mode: the rules refuse nothing, only report) with the real shape of the hall
// (wall.use(hall.shape), src/hall/hallShape.js) and the measurements of .claude/review-testzaal-klaar.md §3.2 that already make
// sense now. Info, no limits – except the ANCHOR: the vertical problems (S2) played once with the plane z = 0 and once with
// the blocks of the hall must give the same trace (bit-identical).
//
//   const J = await import('/tools/hallRow.js');
//   J.run().then((r) => window._j = r)        // all 18 problems, Erika (±1–2 min); J.text(_j) = table as text
//   J.anchor()                                  // only the anchor (S2 plane vs blocks)
//   J.speed()                                   // time per call of wall.dist / segDist / depth: hall vs plane
//
// Per problem: trace (FNV like (b)), moves played/total, refused (sanity only: the rules refuse nothing in the hall),
// hovering (wrist/ankle ↔ target on the hold at the end of every rest, limbError, cm) and wrist/ankle ↔ centre of the hold
// (cm), fingers that do not reach their hold (end of rest), stance fails (stance.fails at the end of rest), rule notes
// (testMode.notes: what the rules would refuse), safety nets per frame (wallSafe, of which fallback, push, clavicle,
// foot steeper; extra wall attempts), top in the picture (a hand on the top hold AND hovering ≤ 0.2 cm), time; and from
// the pose audit (second playback, like (c)): impossible / beyond the limit / jumps / flips / pelvis °/s, through the wall
// (against the REAL shape, with the thicknesses of the character), through a hold.
// Balance and "pose relative to g" belong to step b: not built.
import * as THREE from 'three';
import { RigClimber } from '../src/rigClimber.js';
import { createHall } from '../src/hall/hall.js';
import { enableTestMode } from '../src/hall/testMode.js';
import { wall as shape } from '../src/wallShape.js';
import { wp, holdBox } from '../src/rig.js';
import { holdFrame } from '../src/frame.js';
import { LIMBS, isHand } from '../src/rules.js';
import * as R from './regress.js';

export const FILES = ['ErikaArcher.glb'];
export const ANCHOR = ['vert-1', 'vert-2'];
const scene = new THREE.Scene();
const r2 = (x) => Math.round(x * 100) / 100;
let hall = null;
export const getHall = () => (hall ||= createHall(scene));
const climbers = new Map();
// own climber with test mode per character (not the shared one of rulesGap.rig: test mode replaces methods on the object)
export async function climberFor(file) {
  let c = climbers.get(file);
  if (!c) {
    c = new RigClimber(scene, file);
    await c.loading;
    enableTestMode(c);
    climbers.set(file, c);
  }
  return c;
}

// fingers of hand n that do not reach their hold (same test as rig.js grip: tip inside the box of the hold + 6 mm)
function fingerMisses(c, n) {
  const hold = c.limbs[n].hold, g = c.B[n + 'Grip'];
  if (!hold || !g) return 0;
  const box = holdBox(hold).clone().expandByScalar(0.006), H = holdFrame(hold);
  return g.chains.filter((ch) => !box.containsPoint(H.toLocal(wp(ch.tip)))).length;
}

// One problem: playback with the trace + measurements per frame. plane = play with the plane z = 0 instead of the hall shape.
export async function playProblem(file, id, { plane = false } = {}) {
  const H = getHall(), c = await climberFor(file);
  H.setProblem(id);
  shape.use(plane ? null : H.shape);
  const T = c.testMode;
  T.notes.length = 0; T.falls.length = 0;
  const nets = { safety: [0, 0], fallback: [0, 0], push: [0, 0], clavicle: [0, 0], steeper: [0, 0] }; // frames [rest, move]
  const atRest = new Map(); // per move: values at the (last) rest frame
  const onFrame = (phase, i) => {
    const k = phase === 'rest' ? 0 : 1;
    if (c.safetyNow > 0) nets.safety[k]++;
    if (c.safetyFallback > 0) nets.fallback[k]++;
    if (c.pushNow > 0) nets.push[k]++;
    if (c.clavNow > 0.01) nets.clavicle[k]++;
    if (c.steepNow > 0) nets.steeper[k]++;
    if (phase !== 'rest') return;
    const s = { fails: c.stance?.fails ? [...c.stance.fails] : [], fingers: 0, gripCm: { hand: 0, foot: 0 },
      tries: c.keyPlan?.wallTriesDone || 0, tryStop: !!c.keyPlan?.wallTryStop };
    for (const n of LIMBS) {
      const h = c.limbs[n].hold;
      if (!h) continue;
      const kk = isHand(n) ? 'hand' : 'foot';
      s.gripCm[kk] = Math.max(s.gripCm[kk], wp(c.B[n][2]).distanceTo(h.pos) * 100);
      if (isHand(n)) s.fingers += fingerMisses(c, n);
    }
    atRest.set(i, s);
  };
  let p;
  try { p = await R.playOne(file, H, { climber: c, self: false, onFrame }); } finally { shape.use(null); }
  const rests = [...atRest.values()];
  const topHand = LIMBS.find((n) => isHand(n) && c.limbs[n].hold === H.top);
  const hoverTop = topHand ? c.limbError(topHand) * 100 : null;
  delete p._firstMs;
  return {
    ...p, problemId: id, plane,
    gripCm: { hand: r2(Math.max(0, ...rests.map((s) => s.gripCm.hand))), foot: r2(Math.max(0, ...rests.map((s) => s.gripCm.foot))) },
    fingers: { max: Math.max(0, ...rests.map((s) => s.fingers)), stances: rests.filter((s) => s.fingers > 0).length },
    fails: { stances: rests.filter((s) => s.fails.length).length, examples: [...new Set(rests.flatMap((s) => s.fails))].slice(0, 4) },
    notes: { n: T.notes.filter((x) => x.note !== 'released').length, examples: [...new Set(T.notes.filter((x) => x.note !== 'released').map((x) => x.note))].slice(0, 3) },
    falls: T.falls.slice(),
    nets, wallTries: { stances: rests.filter((s) => s.tries > 0).length, stopped: rests.filter((s) => s.tryStop).length },
    topInPicture: !!topHand && hoverTop <= 0.2, hoverTopCm: hoverTop == null ? null : r2(hoverTop),
  };
}

// pose audit (second playback, like row (c)) with the hall shape
async function auditProblem(file, id) {
  const H = getHall(), c = await climberFor(file);
  H.setProblem(id);
  shape.use(H.shape);
  try { return await R.auditOne(file, H, c); } finally { shape.use(null); }
}

// Anchor: S2 problems with the plane and with the blocks → same trace; also the time per move (same moves, same choices)
export async function anchor(file = FILES[0]) {
  const out = [];
  for (const id of ANCHOR) {
    const a = await playProblem(file, id, { plane: true }), b = await playProblem(file, id);
    out.push({ problemId: id, file, plane: a.hAll, blocks: b.hAll, same: a.hAll === b.hAll && a.h30 === b.h30,
      msPlane: a.ms, msBlocks: b.ms, moves: a.played, frames: [a.frameCount, b.frameCount] });
  }
  return out;
}

// Speed of the shape functions: points/segments around the holds of the hall, time per call (µs), hall vs plane
export function speed({ n = 20000 } = {}) {
  const H = getHall();
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const h = H.holds[Math.floor(rnd() * H.holds.length)];
    const a = h.frame.o.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(1.2)).addScaledVector(h.frame.n, 0.3 * rnd());
    pts.push([a, a.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.5))]);
  }
  const time = (f) => { const t0 = performance.now(); let x = 0; for (const [a, b] of pts) x += f(a, b); return { us: r2((performance.now() - t0) * 1000 / n), x }; };
  const out = {};
  for (const [name, use] of [['plane', null], ['hall', H.shape]]) {
    shape.use(use);
    out[name] = {
      dist: time((a) => shape.dist(a)).us,
      normal: time((a) => shape.normal(a).z).us,
      segDist: time((a, b) => shape.segDist(a, b)).us,
      depthCone: time((a, b) => shape.depth(a, b, [0.05, 0.08])).us,
    };
  }
  shape.use(null);
  return out;
}

// The 18 problems of the row (fixed list, step 0a): problems added to the hall later (e.g. for the stance catalogue, step 0b)
// do not shift the row of the regression test. ids = null → every problem of the hall.
export const ROW_IDS = ['slab-1', 'slab-2', 'vert-1', 'vert-2', 'over20-1', 'over20-2', 'over40-1', 'over40-2', 'roof-1', 'roof-2',
  'kink-1', 'kink-2', 'corner-1', 'corner-2', 'vol-1', 'vol-2', 'arete-1', 'arete-2'];
// Row (j): the problems of ROW_IDS (or `ids`), per character in FILES; anchor; speed
export async function run({ files = FILES, ids = ROW_IDS, audit = true, say = () => {} } = {}) {
  const H = getHall(), out = { problems: {}, anchor: null, speed: null };
  for (const file of files) for (const p of H.problems) {
    if (ids && !ids.includes(p.id)) continue;
    say(`hall ${p.id} ${file.replace('.glb', '')}`);
    const r = await playProblem(file, p.id);
    if (audit) r.audit = await auditProblem(file, p.id);
    out.problems[`${file}|${p.id}`] = r;
  }
  say('hall anchor S2: plane vs blocks');
  out.anchor = await anchor(files[0]);
  out.speed = speed();
  return out;
}

// short text per problem (for the table of the regression test and the report)
export function line(r) {
  const a = r.audit;
  const pen = a ? `through wall ${a.penetrationRest}/${a.penetrationMove} fr (deepest ${a.penetrationDeepCm} cm)` : '';
  const aud = a ? `, imp ${a.impRest}/${a.impMove}, beyond ${a.beyondLimitRest}/${a.beyondLimitMove}, jumps ${a.jumps} (max ${a.jumpMax}°), flips ${a.flipCount}, pelvis ${a.pelvisMax}°/s, hold ${a.throughHoldRest}/${a.throughHoldMove}` : '';
  const n = r.nets;
  return `${r.played}/${r.moveList} moves${r.refusals ? ` (refused: ${r.refusals.reasonText})` : ''}, top ${r.topInPicture ? 'yes' : 'no'}` +
    `${r.hoverTopCm != null ? ` (${r.hoverTopCm} cm)` : ''}; hover hand/foot ${r.contactCm.hand}/${r.contactCm.foot} cm, wrist/ankle↔hold ${r.gripCm.hand}/${r.gripCm.foot} cm; ` +
    `${pen}${aud}; fingers short ${r.fingers.stances} stances (max ${r.fingers.max}); stance fails ${r.fails.stances}; rule notes ${r.notes.n}; ` +
    `nets rest/move: wallSafe ${n.safety.join('/')} (fallback ${n.fallback.join('/')}), push ${n.push.join('/')}, clavicle ${n.clavicle.join('/')}, steeper ${n.steeper.join('/')}; ` +
    `extra wall tries ${r.wallTries.stances} (stopped ${r.wallTries.stopped}); ${r.ms} ms`;
}
export function text(res) {
  const rows = Object.entries(res.problems).map(([k, r]) => `${k.split('|')[1].padEnd(9)} ${r.hAll} | ${line(r)}`);
  rows.push(...(res.anchor || []).map((a) => `ANCHOR ${a.problemId}: plane ${a.plane} / blocks ${a.blocks} → ${a.same ? 'same' : 'DIFFERENT'} (ms ${a.msPlane} / ${a.msBlocks}, ${a.moves} moves)`));
  if (res.speed) rows.push(`speed µs per call (plane | hall): ${Object.keys(res.speed.plane).map((k) => `${k} ${res.speed.plane[k]} | ${res.speed.hall[k]}`).join('; ')}`);
  return rows.join('\n');
}
