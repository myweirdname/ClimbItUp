// Diagnose botsingen (audit stap 5): waar gaan knie/dij door de wand en welke delen van de benen/armen gaan door elkaar.
//   const CD = await import('/tools/collDiag.js');
//   const r = await CD.diag('ErikaArcher.glb', 7)   // per zet: knie-z min, been–been (welk paar), onderarm–dij
// Speelt exact zoals regress.playOne (personage los geladen, eigen wand per seed).
import * as THREE from 'three';
import { createWall } from '../src/wall.js';
import { wp } from '../src/rig.js';
import * as RG from './rulesGap.js';
import { segSeg } from './regress.js';

const DT = 1 / 30, SETTLE = 0.8;
const scene = new THREE.Scene();
const wallCache = {};
export function wallFor(seed) {
  if (!wallCache[seed]) { const w = createWall(scene, { mode: 'natural', seed }); scene.remove(w.group); wallCache[seed] = w; }
  return wallCache[seed];
}
const NAMES = ['dij', 'scheen', 'voet'];
export function selfPairs(c) {
  const B = c.B, L = B.lf.map(wp), Rr = B.rf.map(wp);
  const seg = (P) => [[P[0], P[1]], [P[1], P[2]], [P[2], P[3]]];
  const ls = seg(L), rs = seg(Rr);
  let leg = { d: 9 };
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const d = segSeg(ls[i][0], ls[i][1], rs[j][0], rs[j][1]);
    if (d < leg.d) leg = { d, pair: `L${NAMES[i]}-R${NAMES[j]}` };
  }
  let arm = { d: 9 };
  for (const n of ['lh', 'rh']) {
    const p = B[n].map(wp);
    for (const [m, t] of [['L', L], ['R', Rr]]) {
      const d = segSeg(p[1], p[2], t[0], t[1]);
      if (d < arm.d) arm = { d, pair: `${n}-${m}dij` };
    }
  }
  return { leg, arm, kz: { lf: L[1].z, rf: Rr[1].z } };
}

// Speel tot net na het eerste beeld van zet `zet` (plan gemaakt). Geeft de klimmer; volgende beelden met step().
export async function playTo(file, seed, zet, { climber = null } = {}) {
  const wall = wallFor(seed);
  const c = climber || await RG.rig(file);
  c.obstacles = wall.holds;
  const beta = wall.betaFor(file) || wall.pathFor(file), still = { x: 0, y: 0 };
  c.reset(wall.startFor(file));
  for (let t = 0; t < 1; t += DT) c.update(DT, still);
  for (let i = 0; i <= zet; i++) {
    const [limb, hold, wait] = beta[i];
    if (!c.startMove(limb, hold).ok) return null;
    if (i === zet) { c.update(DT, still); return { c, limb, beta, wall, step: () => c.update(DT, still) }; }
    for (let t = 0; c.limbs[limb].move && t < 5; t += DT) c.update(DT, still);
    for (let t = 0; t < Math.max(wait ?? SETTLE, SETTLE); t += DT) c.update(DT, still);
  }
  return null;
}

// Knie volgens het plan op tijd tau: ligging + z (voor ledemaat n)
export function planKnee(c, n, tau) {
  const kp = c.keyPlan, sp = kp.sw[n];
  if (!sp) return null;
  const g = kp.geo(n, tau), an = c.anat, [l1, l2] = c.seg[n];
  const cc = an.circle(g.R, g.E, l1, l2);
  const save = c.keyTau; c.keyTau = tau;
  const d = c.keyDir(n, g.R, g.E);
  c.keyTau = save;
  return cc.center.clone().addScaledVector(d, cc.r);
}

export async function diag(file = 'ErikaArcher.glb', seed = 7, { climber = null, maxMoves = Infinity, from = 0 } = {}) {
  const wall = wallFor(seed);
  const c = climber || await RG.rig(file);
  c.obstacles = wall.holds;
  const beta = wall.betaFor(file) || wall.pathFor(file);
  const per = [], pairs = {}, still = { x: 0, y: 0 };
  let cur = null, frames = { rust: 0, zet: 0, samen: 0 };
  const hits = { rust: 0, zet: 0, samen: 0 };
  const step = (phase, i) => {
    c.update(DT, still);
    const s = selfPairs(c);
    const matched = !!c.limbs.lf.hold && c.limbs.lf.hold === c.limbs.rf.hold;
    const ph = matched ? 'samen' : phase;
    frames[ph]++;
    if (s.leg.d < 0.03) { hits[ph]++; if (ph !== 'samen') pairs[`${phase} ${s.leg.pair}`] = (pairs[`${phase} ${s.leg.pair}`] || 0) + 1; }
    if (cur) {
      cur.kz = Math.min(cur.kz, s.kz.lf, s.kz.rf);
      if (s.kz.lf < 0.04 || s.kz.rf < 0.04) cur['knie<4 ' + phase] = (cur['knie<4 ' + phase] || 0) + 1;
      if (s.leg.d < 0.03 && !matched) cur['been ' + phase] = (cur['been ' + phase] || 0) + 1;
      if (s.arm.d < 0.03) cur['arm ' + phase] = (cur['arm ' + phase] || 0) + 1;
      cur.legMin = Math.min(cur.legMin, s.leg.d);
    }
  };
  c.reset(wall.startFor(file));
  for (let t = 0; t < 1; t += DT) step('rust', -1);
  for (let i = 0; i < Math.min(beta.length, maxMoves); i++) {
    const [limb, hold, wait] = beta[i];
    if (!c.startMove(limb, hold).ok) break;
    cur = { zet: i, limb, kz: 9, legMin: 9 };
    per.push(cur);
    for (let t = 0; c.limbs[limb].move && t < 5; t += DT) step('zet', i);
    for (let t = 0; t < Math.max(wait ?? SETTLE, SETTLE); t += DT) step('rust', i);
    if (c.state !== 'climbing') break;
  }
  const pc = (k) => +(100 * hits[k] / Math.max(1, frames[k])).toFixed(1);
  const bad = per.filter((p) => p.kz < 0.04 || Object.keys(p).some((k) => k.startsWith('been') || k.startsWith('arm')));
  return { file, seed, frames, benenAx3: { rust: pc('rust'), zet: pc('zet'), samen: pc('samen') }, pairs,
    knieMin: Math.min(...per.map((p) => p.kz)), zetten: bad.map((p) => ({ ...p, kz: +(100 * p.kz).toFixed(1), legMin: +(100 * p.legMin).toFixed(1) })), c };
}
