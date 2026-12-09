// Hapering meten (audit stap 6): per zet hoe lang elk beeld rekent, en waar de tijd van het begin van een zet zit
// (houding B = stance.js, A' + paden = planKeys, extra wand-pogingen, voetstand bijhouden). Afspelen zoals regress.playOne.
//
//   const H = await import('/tools/hitch.js');
//   H.run().then((r) => window._h = r)          // Erika/Megan/Ninja/X Bot seed 7 (±1 min); daarna H.table(_h)
//   H.run({ budget: 10 })                        // zoals het spel: werk gespreid, langste aanroep + wachtbeelden
//   H.cpu()                                       // rekenlus-meting (ms) om een gsm te vergelijken (zelfde lus daar draaien)
import * as THREE from 'three';
import { createWall } from '../src/wall.js';
import * as RG from './rulesGap.js';

const DT = 1 / 30, SETTLE = 0.8, FIRST_REST = 1;
const scene = new THREE.Scene();
const pause = () => new Promise((res) => setTimeout(res, 0));
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const r1 = (x) => Math.round(x * 10) / 10;
export let progress = '';

// Kleine vaste rekenlus (zelfde soort werk: vectoren, wortels, sinussen) – op een ander toestel dezelfde lus draaien
// geeft de verhouding (gsm-schatting).
export function cpu(n = 3e6) {
  const t0 = performance.now();
  let s = 0;
  const v = new THREE.Vector3(), w = new THREE.Vector3(1, 2, 3);
  for (let i = 0; i < n; i++) { v.set(Math.sin(i), Math.cos(i), i * 1e-6).cross(w).normalize(); s += Math.sqrt(v.x * v.x + 1); }
  return { ms: r1(performance.now() - t0), s };
}

// Eén personage afspelen; per zet: beelden (ms), en de opsplitsing van het werk bij een nieuwe stand
// budget = ms per aanroep van update (zoals main.js FRAME_BUDGET); Infinity = alles in één aanroep (zoals vóór stap 6)
export async function playTimed(file, wall, { maxMoves = Infinity, budget = Infinity } = {}) {
  await pause();
  const c = await RG.rig(file);
  c.obstacles = wall.holds;
  const beta = wall.betaFor(file) || (wall.pathFor && wall.pathFor(file));
  // instrumenten op dit personage (methoden, geen wijziging van het rekenwerk)
  // (de opsplitsing klopt alleen met budget Infinity: met een budget telt de tijd tussen de aanroepen mee)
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
  // één beeld: zoveel aanroepen als nodig (met een budget kan het lichaam enkele aanroepen blijven staan); geeft de totale tijd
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
      m.B = p0 ? p0.at : st.total;                     // houding B (stance.js), vóór het eerste plan
      m.A1 = p0 ? p0.a1 : 0;                          // A' (stance.js binnen planKeys)
      m.paden = p0 ? p0.ms - p0.a1 : 0;               // rest van planKeys: krommen, knie-/elleboogpaden, leunen
      m.extra = st.pk.length > 1 ? st.total - (p0.at + p0.ms) : 0; // extra wand-pogingen (B opnieuw + plan opnieuw)
      m.pogingen = st.pk.length - 1;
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
    file: r.file, zetten: M.length,
    eersteBeeld: summ(col('f0')), B: summ(col('B')), A1: summ(col('A1')), paden: summ(col('paden')),
    extra: summ(M.filter((m) => m.pogingen > 0).map((m) => m.extra)), metPogingen: M.filter((m) => m.pogingen > 0).length,
    andereBeelden: summ(col('fmax')), rust: summ(r.rest), over33: M.filter((m) => m.f0 > 33).length,
    aanroep: summ(r.calls), aanroepOver33: r.calls.filter((x) => x > 33).length, wacht: summ(r.waits),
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
  progress = 'klaar';
  return out;
}

export function table(r) {
  const rows = r.per.map((p) => ({
    wie: p.file.replace('.glb', ''), zetten: p.zetten, '>33ms': p.over33,
    'beeld0 p50/p90/max': `${p.eersteBeeld.p50}/${p.eersteBeeld.p90}/${p.eersteBeeld.max}`,
    'B p50/p90/max': `${p.B.p50}/${p.B.p90}/${p.B.max}`,
    "A' p50/p90/max": `${p.A1.p50}/${p.A1.p90}/${p.A1.max}`,
    'paden p50/p90/max': `${p.paden.p50}/${p.paden.p90}/${p.paden.max}`,
    'extra (n) p50/max': `(${p.metPogingen}) ${p.extra.p50}/${p.extra.max}`,
    'andere beelden max': p.andereBeelden.max, 'rust p90/max': `${p.rust.p90}/${p.rust.max}`,
    'aanroep p90/max (>33)': `${p.aanroep.p90}/${p.aanroep.max} (${p.aanroepOver33})`, 'wachtbeelden p50/p90/max': `${p.wacht.p50}/${p.wacht.p90}/${p.wacht.max}`,
  }));
  console.table(rows);
  return rows;
}
