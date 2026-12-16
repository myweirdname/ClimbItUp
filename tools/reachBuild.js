// Making reachability maps (step 4, see src/reach.js): per character, with the joint model (anatomy.js), compute all
// knee/elbow positions for a grid of ankle/wrist positions, left and right (mirrored) together.
// Usage (console of the game):
//   const RB = await import('/tools/reachBuild.js');
//   RB.buildAll().then((r) => window._rb = r)       // all characters (± 1 min), then RB.save() → src/reachData.js
// The same map can also be used in memory only (RB.useInMemory()) to compare variants.
import * as THREE from 'three';
import { bounds } from '../src/anatomy.js';
import { GRIP_FINGERS, gripThumb } from '../src/rig.js';
import { ReachMap, SWIVELS, REACH, costByte } from '../src/reach.js';
import { rig } from './rulesGap.js';

// Grids (m, in the axes of pelvis/chest, right side: lat = outward, up, fwd = towards the wall)
export const GRID = {
  leg: { o: [-0.40, -0.92, -0.40], hi: [0.92, 0.76, 0.92] },
  arm: { o: [-0.60, -0.60, -0.36], hi: [0.60, 0.64, 0.64] },
};
// Level of the rules: a joint may go up to norm + L·(extreme − norm) + tol degrees (L = 0: the norm = flexibility 1)
export const LEVEL = { L: 0, tol: 3 };
const TOE = new THREE.Vector3(0, -0.06, -0.11).normalize(); // foot on the toes, straight into the wall (rig.js TOE_VEC)
const BEND_W = 1; // stance.js W.bend: elbow flexion on a hold costs per (90°)²

const lv = (p, L) => p[0] + L * (p[1] - p[0]);
function within(part, a, { L, tol }) {
  for (const b of Object.values(bounds(part, a))) {
    if (b.x === undefined) continue;
    if (b.hi && b.x > lv(b.hi[1], L) + tol) return false;
    if (b.lo && -b.x > lv(b.lo[1], L) + tol) return false;
  }
  return true;
}

// One map (leg or arm) for character r, side s (+1 right, −1 left)
async function side(r, kind, s, step, level, onCell) {
  const an = r.anat, M = r.torsoModel, n = kind === 'leg' ? (s > 0 ? 'rf' : 'lf') : (s > 0 ? 'rh' : 'lh');
  const [l1, l2] = r.seg[n];
  const P = { r: M.r0.clone(), u: M.u0.clone(), f: M.f0.clone() };
  const g = GRID[kind], dims = g.o.map((o, i) => Math.round((g.hi[i] - o) / step) + 1);
  const N = dims[0] * dims[1] * dims[2], mask = new Uint32Array(N), cost = new Float32Array(N);
  const O = new THREE.Vector3(), W = new THREE.Vector3(), flexibility = an.flexibility;
  an.flexibility = 1;
  const canon = (v) => [s * v.dot(P.r), v.dot(P.u), v.dot(P.f)];
  let t0 = performance.now();
  for (let i = 0; i < dims[0]; i++) {
    for (let j = 0; j < dims[1]; j++) {
      for (let k = 0; k < dims[2]; k++) {
        let lat = g.o[0] + i * step, up = g.o[1] + j * step, fwd = g.o[2] + k * step;
        let d = Math.hypot(lat, up, fwd);
        const max = l1 + l2 - 2e-3;
        if (d < 1e-3) { lat = 0; up = -1e-3; fwd = 0; d = 1e-3; }
        if (d > max) { lat *= max / d; up *= max / d; fwd *= max / d; d = max; } // out of reach: edge of the sphere
        W.set(0, 0, 0).addScaledVector(P.r, s * lat).addScaledVector(P.u, up).addScaledVector(P.f, fwd);
        const cands = kind === 'leg'
          ? an.solveLeg(n, O, W, TOE, { l1, l2, P, steps: SWIVELS, all: true })
          : an.solveArm(n, O, W, GRIP_FINGERS, gripThumb(s), { l1, l2, T: P, steps: SWIVELS, all: true });
        // swivel angle of every position as reach.js computes it back (in the axes of the map)
        const ax = [lat / d, up / d, fwd / d];
        const axisW = W.clone().normalize();
        const refW = kind === 'leg' ? P.f.clone() : new THREE.Vector3(0, -1, 0);
        let u1 = refW.clone().addScaledVector(axisW, -refW.dot(axisW));
        if (u1.lengthSq() < 1e-10) u1 = P.f.clone().addScaledVector(axisW, -P.f.dot(axisW));
        u1.normalize();
        const u2 = new THREE.Vector3().crossVectors(axisW, u1);
        let rc = kind === 'leg' ? [-ax[2] * ax[0], -ax[2] * ax[1], 1 - ax[2] * ax[2]] : [ax[1] * ax[0], -1 + ax[1] * ax[1], ax[1] * ax[2]];
        let rn = Math.hypot(...rc);
        if (rn < 1e-6) { rc = [-ax[2] * ax[0], -ax[2] * ax[1], 1 - ax[2] * ax[2]]; rn = Math.hypot(...rc) || 1; }
        rc = rc.map((x) => x / rn);
        const vc = [ax[1] * rc[2] - ax[2] * rc[1], ax[2] * rc[0] - ax[0] * rc[2], ax[0] * rc[1] - ax[1] * rc[0]];
        let m = 0, best = Infinity, bestOk = Infinity;
        cands.forEach((c, ci) => {
          const ph = (2 * Math.PI * ci) / SWIVELS;
          const dirC = canon(u1.clone().multiplyScalar(Math.cos(ph)).addScaledVector(u2, Math.sin(ph)));
          const phc = Math.atan2(dirC[0] * vc[0] + dirC[1] * vc[1] + dirC[2] * vc[2], dirC[0] * rc[0] + dirC[1] * rc[1] + dirC[2] * rc[2]);
          const bit = ((Math.round(phc / (2 * Math.PI / SWIVELS)) % SWIVELS) + SWIVELS) % SWIVELS;
          const cst = c.cost + (kind === 'arm' ? BEND_W * (c.angles.eflex / 90) ** 2 : 0);
          if (cst < best) best = cst;
          if (within(kind, c.angles, level)) { m |= 1 << bit; if (cst < bestOk) bestOk = cst; }
        });
        const a = (i * dims[1] + j) * dims[2] + k;
        mask[a] = m >>> 0;
        cost[a] = m ? bestOk : best;
      }
    }
    if (performance.now() - t0 > 200) { await new Promise((res) => setTimeout(res, 0)); t0 = performance.now(); if (onCell) onCell(i / dims[0]); }
  }
  an.flexibility = flexibility;
  return { kind, o: g.o, step, n: dims, l1, l2, mask, cost };
}

// Torso in the axes of the pelvis (right side, spine straight): hip and shoulder joint, chest, head relative to the hip bone
export function torsoOf(r) {
  const M = r.torsoModel, c = (v) => [+v.dot(M.r0).toFixed(4), +v.dot(M.u0).toFixed(4), +v.dot(M.f0).toFixed(4)];
  const sum = M.seg.reduce((a, v) => a.add(v), new THREE.Vector3());
  const avg = (a, b) => [+((Math.abs(a[0]) + Math.abs(b[0])) / 2).toFixed(4), +((a[1] + b[1]) / 2).toFixed(4), +((a[2] + b[2]) / 2).toFixed(4)];
  return {
    hip: avg(c(M.hip.rf), c(M.hip.lf)),
    sh: avg(c(sum.clone().add(M.sh.rh)), c(sum.clone().add(M.sh.lh))),
    chest: c(sum), head: c(sum.clone().add(M.head)),
  };
}

// Maps for one character (left and right together: mask = both, cost = the highest)
export async function buildFor(file, { step = 0.04, level = LEVEL, log = () => {} } = {}) {
  const r = await rig(file);
  const out = { torso: torsoOf(r), flexibility: level };
  for (const kind of ['leg', 'arm']) {
    const R = await side(r, kind, 1, step, level, (f) => log(`${file} ${kind} R ${Math.round(f * 100)}%`));
    const L = await side(r, kind, -1, step, level, (f) => log(`${file} ${kind} L ${Math.round(f * 100)}%`));
    const N = R.mask.length, mask = new Uint32Array(N), cost = new Uint8Array(N);
    for (let a = 0; a < N; a++) {
      mask[a] = (R.mask[a] & L.mask[a]) >>> 0;
      cost[a] = costByte(Math.max(R.cost[a], L.cost[a]));
    }
    out[kind] = { kind, o: R.o, step, n: R.n, l1: (R.l1 + L.l1) / 2, l2: (R.l2 + L.l2) / 2, mask, cost };
  }
  return out;
}

// Two bodies with the same measurements in bodies.js (Erika = X Bot): one map, merged conservatively
function merge(a, b) {
  const out = { torso: a.torso, flexibility: a.flexibility };
  for (const kind of ['leg', 'arm']) {
    const A = a[kind], B = b[kind], N = A.mask.length, mask = new Uint32Array(N), cost = new Uint8Array(N);
    for (let i = 0; i < N; i++) { mask[i] = (A.mask[i] & B.mask[i]) >>> 0; cost[i] = Math.max(A.cost[i], B.cost[i]); }
    out[kind] = { ...A, l1: Math.min(A.l1, B.l1), l2: Math.min(A.l2, B.l2), mask, cost };
  }
  return out;
}

// All characters. Erika and X Bot have the same measurements in bodies.js (the wall check treats them as one body):
// one merged map. The stick figure has no joint model: the map of X Bot (closest measurements:
// arm 0.56 / leg 0.89 m), scaled to its arm and leg length (0.62 / 0.89), with its own torso.
export const BUILT = {};
export async function buildAll({ files = ['Megan.glb', 'Sophie.glb', 'ErikaArcher.glb', 'XBot.glb', 'Ninja.glb', 'Amy.glb'], step = 0.04, level = LEVEL } = {}) {
  const t0 = performance.now();
  for (const f of files) { window._rbLog = f; BUILT[f] = await buildFor(f, { step, level, log: (s) => (window._rbLog = s) }); }
  if (BUILT['ErikaArcher.glb'] && BUILT['XBot.glb']) BUILT['ErikaArcher.glb'] = BUILT['XBot.glb'] = merge(BUILT['ErikaArcher.glb'], BUILT['XBot.glb']);
  return { s: +((performance.now() - t0) / 1000).toFixed(1), files: Object.keys(BUILT) };
}

// Stick figure: scaled map of X Bot with the torso of the stick figure (stickClimber.js: shoulders ±0.19 at 0.52 m,
// hips ±0.11 at 0; chest/head like BODY in stickClimber.js)
export const STICK = { like: 'XBot.glb', scale: { arm: 0.62 / 0.562, leg: 0.89 / 0.889 },
  torso: { hip: [0.11, 0, 0], sh: [0.19, 0.52, 0], chest: [0, 0.3, 0.09], head: [0, 0.74, 0.02] } };

// Use the built maps right away (without a file): replaces REACH (src/reach.js) in memory
export function useInMemory() {
  for (const [f, b] of Object.entries(BUILT)) {
    REACH[f] = { torso: b.torso, leg: new ReachMap(b.leg, b.leg.mask, b.leg.cost), arm: new ReachMap(b.arm, b.arm.mask, b.arm.cost), src: f, flexibility: b.flexibility };
  }
  const x = REACH[STICK.like];
  if (x) REACH.stick = { torso: STICK.torso, leg: x.leg.scaled(STICK.scale.leg), arm: x.arm.scaled(STICK.scale.arm), src: STICK.like, flexibility: x.flexibility };
  return Object.keys(REACH);
}

// Save as src/reachData.js (compressed, base64) via the PNG helper (.claude/pngsink.py saves any file)
async function deflate(bytes) {
  const cs = new CompressionStream('deflate-raw');
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer());
}
const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
async function packMap(m) {
  const N = m.mask.length, raw = new Uint8Array(4 * N);
  for (let i = 0; i < N; i++) { raw[3 * i] = m.mask[i] & 255; raw[3 * i + 1] = (m.mask[i] >>> 8) & 255; raw[3 * i + 2] = (m.mask[i] >>> 16) & 255; }
  raw.set(m.cost, 3 * N);
  return { kind: m.kind, o: m.o, step: m.step, n: m.n, l1: +m.l1.toFixed(4), l2: +m.l2.toFixed(4), data: toB64(await deflate(raw)) };
}
export async function source() {
  const lines = ['// GENERATED by tools/reachBuild.js (reachability maps, step 4) – do not edit by hand.',
    '// Per body: torso (hip/shoulder joint, chest, head relative to the hip bone, pelvis axes) and the maps',
    '// for leg and arm (see src/reach.js). Erika and X Bot share one map; the stick figure = X Bot scaled.',
    `// Level of the rules: norm + ${LEVEL.L}·(extreme − norm) + ${LEVEL.tol}°.`, 'export const REACH_DATA = {'];
  const done = new Map();
  for (const [f, b] of Object.entries(BUILT)) {
    if (done.has(b)) { lines.push(`  '${f}': { like: '${done.get(b)}', scale: { arm: 1, leg: 1 }, torso: ${JSON.stringify(b.torso)} },`); continue; }
    done.set(b, f);
    lines.push(`  '${f}': { torso: ${JSON.stringify(b.torso)}, flexibility: ${JSON.stringify(b.flexibility)},`);
    for (const kind of ['leg', 'arm']) lines.push(`    ${kind}: ${JSON.stringify(await packMap(b[kind]))},`);
    lines.push('  },');
  }
  lines.push(`  stick: ${JSON.stringify(STICK)},`, '};', '');
  return lines.join('\n');
}
// (the helper only saves *.png in .claude/audit: afterwards `cp .claude/audit/reachdata.png src/reachData.js`)
export async function save(port = 8125) {
  const text = await source();
  const res = await fetch(`http://127.0.0.1:${port}/save?name=reachdata.png`, { method: 'POST', body: text });
  return { status: res.status, kB: Math.round(text.length / 1024) };
}
