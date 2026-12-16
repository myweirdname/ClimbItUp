// Move diagnosis (step 5): where do the impossible frames and jumps during a move come from?
//   const MD = await import('/tools/moveDiag.js'); MD.diag()
// Per frame of a move: phase (weight shift / first-second-last third of the reach), which limb is
// impossible (moving or standing), which joints, jumps per bone, technique before → after.
import { measure } from './poseAudit.js';

export function diag({ dt = 1 / 30, settle = 0.8, detail = false } = {}) {
  const c = game.climber, key = game.charFile, beta = game.wall.betaFor(key) || game.wall.pathFor(key);
  const still = { x: 0, y: 0 };
  c.reset(game.wall.startFor(key));
  for (let t = 0; t < 1; t += dt) c.update(dt, still);
  let prevQ = null, prevHip = null;
  // jump = a bone rotates > 15° in one frame and more than 2× as much as in the frame before and after (a spike, not a
  // fast smooth movement); per bone the rotation per frame of the last 3 frames
  let a2 = null, a1 = null, spikes = 0, spikeMax = 0;
  const spikeAt = [];
  const S = { moveList: 0, frames: 0, bad: 0, byLimb: {}, byPhase: { prep: 0, t1: 0, t2: 0, t3: 0 },
    framesPhase: { prep: 0, t1: 0, t2: 0, t3: 0 }, techSwitch: { frames: 0, bad: 0 }, sameTech: { frames: 0, bad: 0 },
    pops: { prep: 0, t1: 0, t2: 0, t3: 0 }, popBone: {}, joints: {}, rest: { frames: 0, bad: 0 }, perMove: [] };
  let moveNow = -1;
  const meas = () => {
    const old = prevQ;
    const { m, q } = measure(c, prevQ, prevHip); prevQ = q; prevHip = { pos: m.hipPos, vel: m.hipVel };
    const a0 = old ? q.map((x, i) => x.angleTo(old[i]) * 180 / Math.PI) : null;
    if (a2 && a1 && a0) a1.forEach((x, i) => { if (x > 15 && x > 2 * Math.max(a2[i], a0[i])) { spikes++; spikeMax = Math.max(spikeMax, x); if (spikeAt.length < 12) spikeAt.push(`${moveNow}:${x.toFixed(0)}`); } });
    a2 = a1; a1 = a0;
    return m;
  };
  for (let i = 0; i < beta.length; i++) {
    const [n, h, w] = beta[i];
    const techA = c.stance ? c.stance.tech : '-';
    if (!c.startMove(n, h).ok) break;
    S.moveList++;
    moveNow = i;
    let mvBad = 0, mvF = 0, techB = null, maxPop = 0;
    for (let t = 0; c.limbs[n].move && t < 5; t += dt) {
      const m0 = c.limbs[n].move;
      const ph = !m0 || m0.prep > 0 ? 'prep' : m0.t < 0.33 ? 't1' : m0.t < 0.66 ? 't2' : 't3';
      c.update(dt, still);
      techB = c.stance && c.stance.tech;
      const m = meas();
      S.frames++; mvF++; S.framesPhase[ph]++;
      const imp = m.rom.filter((x) => x[2] === 2);
      if (m.pop > 20) { S.pops[ph]++; S.popBone[m.popBone] = (S.popBone[m.popBone] || 0) + 1; }
      maxPop = Math.max(maxPop, m.pop);
      if (imp.length) {
        S.bad++; mvBad++; S.byPhase[ph]++;
        for (const l of new Set(imp.map((x) => x[0].slice(0, 2)))) {
          const k = l === n ? 'moving' : ['lh', 'rh'].includes(l) ? 'standing arm' : ['lf', 'rf'].includes(l) ? 'standing leg' : l;
          S.byLimb[k] = (S.byLimb[k] || 0) + 1;
        }
        for (const x of imp) { const k = x[0].replace(/^(lh|rh|lf|rf)\./, ''); S.joints[k] = (S.joints[k] || 0) + 1; }
      }
    }
    const T = techA !== techB ? S.techSwitch : S.sameTech;
    T.frames += mvF; T.bad += mvBad;
    if (detail && (mvBad || maxPop > 20)) S.perMove.push(`${i} ${n} ${techA}→${techB} bad ${mvBad}/${mvF} pop ${maxPop.toFixed(0)}`);
    for (let t = 0; t < Math.max(w ?? settle, settle); t += dt) {
      c.update(dt, still);
      const m = meas();
      S.rest.frames++;
      if (m.rom.some((x) => x[2] === 2)) S.rest.bad++;
    }
    if (c.state !== 'climbing') break;
  }
  const pc = (a, b) => +(100 * a / Math.max(b, 1)).toFixed(1);
  S.moveImpossiblePct = pc(S.bad, S.frames);
  S.restImpossiblePct = pc(S.rest.bad, S.rest.frames);
  S.poppingPct = pc(Object.values(S.pops).reduce((a, b) => a + b, 0), S.frames);
  S.jumps = { nTotal: spikes, max: Math.round(spikeMax), atWhere: spikeAt };
  return S;
}

// Step 5b – where does the turning in of the pelvis come from? Plays the beta and solves every stance B (at the start of a
// move) again with the same input, but without knee memory (hist), without previous stance (prev: the 3b rule "same side"),
// without current foot variant (cur), and completely fresh. Counts per variant how many stances are turned in > 15°.
//   const MD = await import('/tools/moveDiag.js'); MD.turnDiag()
export async function turnDiag({ dt = 1 / 30, settle = 0.8 } = {}) {
  const { solveStance } = await import('../src/stance.js');
  const c = game.climber, key = game.charFile, beta = game.wall.betaFor(key) || game.wall.pathFor(key);
  const still = { x: 0, y: 0 }, D = 180 / Math.PI, rows = [];
  c.stanceProbe = (S, st) => {
    if (!S.holds.lf && !S.holds.rf) return;
    const baseVal = (o) => Object.fromEntries(Object.keys(o || {}).map((k) => [k, null]));
    const v = (S2) => solveStance(c, S2);
    const r = { asIs: st, noHist: v({ ...S, hist: baseVal(S.hist) }), noPrev: v({ ...S, prev: null }),
      noCur: v({ ...S, cur: baseVal(S.cur) }) };
    r.freshRun = v({ ...S, hist: baseVal(S.hist), prev: null, cur: baseVal(S.cur) });
    rows.push(Object.fromEntries(Object.entries(r).map(([k, x]) => [k, { yaw: x.par[3] * D, cost: x.cost, tech: x.tech }])));
  };
  try {
    c.reset(game.wall.startFor(key));
    for (let t = 0; t < 1; t += dt) c.update(dt, still);
    for (let i = 0; i < beta.length; i++) {
      const [n, h, w] = beta[i];
      if (!c.startMove(n, h).ok) break;
      for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
      for (let t = 0; t < Math.max(w ?? settle, settle); t += dt) c.update(dt, still);
      if (c.state !== 'climbing') break;
    }
  } finally { c.stanceProbe = null; }
  const n = rows.length, pct = (f) => Math.round((100 * rows.filter(f).length) / Math.max(n, 1));
  const turned = (k) => pct((r) => Math.abs(r[k].yaw) > 15.5); // (15° = limit of "frontal": see poseAudit)
  // switching sides between consecutive turned-in stances
  let side = 0, flips = 0;
  for (const r of rows) { const s = Math.abs(r.asIs.yaw) > 15.5 ? Math.sign(r.asIs.yaw) : 0; if (s) { if (side && s !== side) flips++; side = s; } }
  return { stanceStats: n,
    turnedInto: { asIs: turned('asIs'), noHist: turned('noHist'), noPrev: turned('noPrev'), noCur: turned('noCur'), freshRun: turned('freshRun') },
    // turned in while the fresh solution is frontal (= history keeps it turned in), and the other way round
    stickyIn: pct((r) => Math.abs(r.asIs.yaw) > 15.5 && Math.abs(r.freshRun.yaw) <= 15.5), stickyFrontal: pct((r) => Math.abs(r.asIs.yaw) <= 15.5 && Math.abs(r.freshRun.yaw) > 15.5),
    avgTurn: Math.round(rows.reduce((s, r) => s + Math.abs(r.asIs.yaw), 0) / Math.max(n, 1)), switchSide: flips };
}
