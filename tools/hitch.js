// Measuring stutter (audit step 6): per move how long every frame computes, and where the time of the start of a move goes
// (pose B = stance.js, A' + paths = planKeys, extra wall attempts, keeping track of the foot variant). Playback like regress.playOne.
//
//   const H = await import('/tools/hitch.js');
//   H.run().then((r) => window._h = r)          // Erika/Megan/Ninja/X Bot seed 7 (±1 min); then H.table(_h)
//   H.run({ budget: 10 })                        // like the game: work spread out, longest call + wait frames
//   H.cpu()                                       // compute-loop measurement (ms) to compare a phone (run the same loop there)
import * as THREE from 'three';
import { createWall } from '../src/wall.js';
import * as RG from './rulesGap.js';

const DT = 1 / 30, SETTLE = 0.8, FIRST_REST = 1;
const scene = new THREE.Scene();
const pause = () => new Promise((res) => setTimeout(res, 0));
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const r1 = (x) => Math.round(x * 10) / 10;
export let progress = '';

// Small fixed compute loop (same kind of work: vectors, roots, sines) – running the same loop on another device
// gives the ratio (phone estimate).
export function cpu(n = 3e6) {
  const t0 = performance.now();
  let s = 0;
  const v = new THREE.Vector3(), w = new THREE.Vector3(1, 2, 3);
  for (let i = 0; i < n; i++) { v.set(Math.sin(i), Math.cos(i), i * 1e-6).cross(w).normalize(); s += Math.sqrt(v.x * v.x + 1); }
  return { ms: r1(performance.now() - t0), s };
}

// Play one character; per move: frames (ms), and the breakdown of the work at a new stance
// budget = ms per call of update (like main.js FRAME_BUDGET); Infinity = everything in one call (as before step 6)
export async function playTimed(file, wall, { maxMoves = Infinity, budget = Infinity } = {}) {
  await pause();
  const c = await RG.rig(file);
  c.obstacles = wall.holds;
  const beta = wall.betaFor(file) || (wall.pathFor && wall.pathFor(file));
  // instruments on this character (methods, no change to the computation)
  // (the breakdown is only right with budget Infinity: with a budget the time between the calls counts too)
  let cur = null;
  const wrap = (name, fn) => {
    const base = Object.getPrototypeOf(c)[name];
    c[name] = function (...a) { return fn.call(this, base, a); };
    return () => { delete c[name]; };
  };
  const undo = [
    wrap('solveStanceNowGen', function* (base, a) {
      const t0 = performance.now();
      cur = { pk: [], t0 };
      const r = yield* base.apply(this, a);
      cur.total = performance.now() - t0;
      return r;
    }),
    wrap('planKeysGen', function* (base, a) {
      const t0 = performance.now();
      const r = yield* base.apply(this, a);
      if (cur) cur.pk.push({ at: t0 - cur.t0, ms: performance.now() - t0, a1: this.keyPlan?.A1?.ms ?? 0 });
      return r;
    }),
    wrap('updateFootVariants', function (base, a) {
      const t0 = performance.now();
      const r = base.apply(this, a);
      if (cur) cur.fv = performance.now() - t0;
      return r;
    }),
  ];
  const moves = [];
  const calls = [], waits = [];
  // one frame: as many calls as needed (with a budget the body can stay put for a few calls); returns the total time
  const frame = () => {
    let tot = 0, k = 0;
    do { const t0 = performance.now(); c.update(DT, { x: 0, y: 0 }, budget); const d = performance.now() - t0; calls.push(d); tot += d; k++; } while (c.frameJob);
    if (k > 1) waits.push(k - 1);
    return tot;
  };
  c.reset(wall.startFor(file));
  const rest = [];
  for (let t = 0; t < FIRST_REST; t += DT) rest.push(frame());
  for (let i = 0; i < beta.length; i++) {
    const [limb, hold, wait] = beta[i];
    const r = c.startMove(limb, hold);
    if (!r.ok) break;
    const fr = [];
    cur = null;
    for (let t = 0; c.limbs[limb].move && t < 5; t += DT) fr.push(frame());
    const st = cur;
    for (let t = 0; t < Math.max(wait ?? SETTLE, SETTLE); t += DT) rest.push(frame());
    const m = { i, f0: fr[0], fmax: Math.max(...fr.slice(1)), n: fr.length };
    if (st) {
      const p0 = st.pk[0];
      m.B = p0 ? p0.at : st.total;                     // pose B (stance.js), before the first plan
      m.A1 = p0 ? p0.a1 : 0;                          // A' (stance.js inside planKeys)
      m.pathsMs = p0 ? p0.ms - p0.a1 : 0;               // rest of planKeys: curves, knee/elbow paths, leaning
      m.extra = st.pk.length > 1 ? st.total - (p0.at + p0.ms) : 0; // extra wall attempts (B again + plan again)
      m.tryCount = st.pk.length - 1;
      m.fv = st.fv || 0;
      m.ss = st.total + (st.fv || 0);
    }
    moves.push(m);
    if (c.state !== 'climbing') break;
  }
  undo.forEach((u) => u());
  return { file, moves, rest, calls, waits };
}

const summ = (xs) => ({ p50: r1(q(xs, 0.5)), p90: r1(q(xs, 0.9)), max: r1(Math.max(0, ...xs)) });
export function summary(r) {
  const M = r.moves, col = (k) => M.map((m) => m[k] ?? 0);
  return {
    file: r.file, moveList: M.length,
    firstFrame: summ(col('f0')), B: summ(col('B')), A1: summ(col('A1')), pathsMs: summ(col('pathsMs')),
    extra: summ(M.filter((m) => m.tryCount > 0).map((m) => m.extra)), withTries: M.filter((m) => m.tryCount > 0).length,
    otherFrames: summ(col('fmax')), rest: summ(r.rest), over33: M.filter((m) => m.f0 > 33).length,
    perCall: summ(r.calls), callsOver33: r.calls.filter((x) => x > 33).length, waitFrames: summ(r.waits),
  };
}

export async function run({ files = ['ErikaArcher.glb', 'Megan.glb', 'Ninja.glb', 'XBot.glb'], seed = 7, budget = Infinity } = {}) {
  const t0 = performance.now();
  const wall = createWall(scene, { seed });
  const wallMs = performance.now() - t0;
  const out = { wallMs: r1(wallMs), wallInfo: wall.info, cpu: cpu(), per: [] };
  for (const f of files) {
    progress = f;
    const r = await playTimed(f, wall, { budget });
    out.per.push({ ...summary(r), _moves: r.moves });
  }
  progress = 'done';
  return out;
}

export function table(r) {
  const rows = r.per.map((p) => ({
    whoName: p.file.replace('.glb', ''), moveList: p.moveList, '>33ms': p.over33,
    'frame0 p50/p90/max': `${p.firstFrame.p50}/${p.firstFrame.p90}/${p.firstFrame.max}`,
    'B p50/p90/max': `${p.B.p50}/${p.B.p90}/${p.B.max}`,
    "A' p50/p90/max": `${p.A1.p50}/${p.A1.p90}/${p.A1.max}`,
    'paths p50/p90/max': `${p.pathsMs.p50}/${p.pathsMs.p90}/${p.pathsMs.max}`,
    'extra (n) p50/max': `(${p.withTries}) ${p.extra.p50}/${p.extra.max}`,
    'other frames max': p.otherFrames.max, 'rest p90/max': `${p.rest.p90}/${p.rest.max}`,
    'call p90/max (>33)': `${p.perCall.p90}/${p.perCall.max} (${p.callsOver33})`, 'wait frames p50/p90/max': `${p.waitFrames.p50}/${p.waitFrames.p90}/${p.waitFrames.max}`,
  }));
  console.table(rows);
  return rows;
}
