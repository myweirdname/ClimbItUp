// Diagnosis "nothing through the wall": where and why does a body part go through the wall (> TOUCH), and how often does the safety net step in.
//   const WD = await import('/tools/wallDiag.js');
//   const r = await WD.diag('ErikaArcher.glb', 7)   // per move: which part, which limb (free/standing), phase, technique, plan
// Plays exactly like regress.playOne / collDiag.diag (character loaded separately, own wall per seed).
import { wp, bodySegments } from '../src/rig.js';
import { wall, TOUCH } from '../src/wallShape.js';
import * as RG from './rulesGap.js';
import { wallFor } from './collDiag.js';
import { contactsOf, contactPoint } from '../src/rules.js';

const DT = 1 / 30, SETTLE = 0.8;
const LIMB_OF = { thigh: 'leg', shin: 'leg', foot: 'leg', upperArm: 'arm', forearm: 'arm' };

// deepest wall depth per limb in this frame: { lf, rf, lh, rh, torso }
function depths(c) {
  const out = { lf: 0, rf: 0, lh: 0, rh: 0, torso: 0 }, part = {};
  const segs = bodySegments(c.B);
  // bodySegments: torso, chest, head, then per arm (upper arm, forearm), per leg (thigh, shin, foot)
  const owner = [null, null, null, 'lh', 'lh', 'rh', 'rh', 'lf', 'lf', 'lf', 'rf', 'rf', 'rf'];
  segs.forEach(([name, a, b, r], i) => {
    const d = wall.depth(a, b, r), k = owner[i] || 'torso';
    if (d > out[k]) { out[k] = d; part[k] = name; }
  });
  return { out, part };
}

export async function diag(file = 'ErikaArcher.glb', seed = 7, { climber = null, maxMoves = Infinity } = {}) {
  const w = wallFor(seed);
  const c = climber || await RG.rig(file);
  c.obstacles = w.holds;
  const beta = w.betaFor(file) || w.pathFor(file), still = { x: 0, y: 0 };
  const per = [], tot = { rest: { frameCount: 0, penetrations: 0, safetyNet: 0 }, move: { frameCount: 0, penetrations: 0, safetyNet: 0 } };
  let cur = null;
  const step = (phase) => {
    c.update(DT, still);
    const { out, part } = depths(c), T = tot[phase];
    T.frameCount++;
    if (c.safetyNow) T.safetyNet++;
    const bad = Object.entries(out).filter(([, d]) => d > TOUCH);
    if (bad.length) T.penetrations++;
    if (!cur) return;
    if (c.safetyNow) cur.safetyNet[phase]++;
    for (const [k, d] of bad) {
      const role = k === 'torso' ? 'torso' : k === cur.limb ? 'unconstrained' : 'standing';
      const key = `${phase} ${k}(${role}) ${part[k]}`;
      cur.penetrations[key] = (cur.penetrations[key] || 0) + 1;
      cur.maxCm = Math.max(cur.maxCm, +(100 * (d - TOUCH)).toFixed(1));
    }
  };
  c.reset(w.startFor(file));
  for (let t = 0; t < 1; t += DT) step('rest');
  for (let i = 0; i < Math.min(beta.length, maxMoves); i++) {
    const [limb, hold, wait] = beta[i];
    const tv = c.stance ? c.stance.tech : '-';
    // transition check of the rules (measured only): would rules.transition refuse this move?
    const before = contactsOf(c.limbs), after = [...before.filter((x) => x.name !== limb), { name: limb, pos: contactPoint(hold, limb), hold }];
    const tr = c.rules.transition(before, after, limb);
    const ok = c.startMove(limb, hold);
    if (!ok.ok) { per.push({ move: i, limb, refusals: ok.reason }); break; }
    cur = { move: i, limb, tech: '', penetrations: {}, maxCm: 0, safetyNet: { rest: 0, move: 0 }, rulesMsg: tr.ok ? '' : `${tr.limb}@${tr.at}` };
    per.push(cur);
    for (let t = 0; c.limbs[limb].move && t < 5; t += DT) { step('move'); if (!cur.kp && c.keyPlan && c.keyPlan.m === c.limbs[limb].move) cur.kp = c.keyPlan; }
    cur.tech = `${tv}→${c.stance ? c.stance.tech : '-'}`;
    cur.lean = c.keyPlan && c.keyPlan.lean ? JSON.stringify(c.keyPlan.lean) : '';
    // plan of this move (the first new stance after startMove): cm it still goes through the wall (before the safety net), before the extra
    // attempts (keep technique / pivot foot), what helped, which limb
    const kp = cur.kp;
    cur.miss = kp ? kp.wallMiss || 0 : 0;
    cur.miss0 = kp ? kp.wallMiss0 ?? kp.wallMiss ?? 0 : 0;
    cur.fix = kp && kp.wallFix || '';
    cur.leg = kp && kp.wallLeg || '';
    delete cur.kp;
    for (let t = 0; t < Math.max(wait ?? SETTLE, SETTLE); t += DT) step('rest');
    if (c.state !== 'climbing') break;
  }
  const bad = per.filter((p) => p.refusals || p.miss || p.miss0 || p.rulesMsg || Object.keys(p.penetrations || {}).length || p.safetyNet?.rest || p.safetyNet?.move);
  // rules (transition check) versus the body (plan after all attempts still goes > 0 cm through the wall)
  const zs = per.filter((p) => !p.refusals);
  const conf = { both: 0, rulesOnly: 0, bodyOnly: 0, neither: 0 };
  for (const p of zs) conf[p.rulesMsg ? (p.miss ? 'both' : 'rulesOnly') : p.miss ? 'bodyOnly' : 'neither']++;
  return { file, seed, tot, moveList: per.length, badMoves: bad, conf, c };
}
