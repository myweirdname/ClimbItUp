// Reachability map per character and limb ("capability map", Zacharias, Borst & Hirzinger 2007): this way the
// game rules compute with THE SAME body as the visible character, but fast enough for the computer climber (beta.js).
//
// Place in the chain: rules (rules.js) → MAP (this file) → pose per stance (stance.js) → transition
// (body/transition.js) → frame by frame (rigClimber.js).
//
// Precomputed with the joint model (tools/reachBuild.js, anatomy.js solveLeg/solveArm) for a grid of
// wrist/ankle positions relative to the shoulder/hip joint, in the axes of the pelvis (legs) / the chest (arms):
//   lat = sideways outward (+), up = up, fwd = forward (towards the wall).
// Per grid cell:
//   mask = which of the SWIVELS positions of knee/elbow (around the line joint → ankle/wrist) keep all joints within
//          the range of the rules (hip flexion/abduction/adduction/rotation + knee, or shoulder + elbow;
//          ankle/wrist/forearm are kept within their range by the solver itself). 0 = impossible.
//   cost = lowest anatomical cost (jointCost, flexibility 1) over the feasible positions (or over all positions if there is no
//          feasible one: then it points the way back), in one byte: b = 255·(1 − e^(−cost/16)) (fine at low costs,
//          up to ~88 at high ones; COST_DEC converts back).
// A target between the cells is feasible if a knee/elbow position is feasible in ALL 8 surrounding cells (conservative)
// and that knee/elbow is not in the wall (that depends on the distance to the wall: computed here, not in the map).
// How far a limb reaches is exact (l1 + l2), not from the map.
import { REACH_DATA } from './reachData.js';
import { REFERENCE, ADULTS, thickOf } from './bodies.js';
import { KNEE_CLEAR, ELBOW_CLEAR } from './wallShape.js';
import { deriveDims } from './thickness.js';

export const SWIVELS = 24; // knee/elbow positions per cell (every 15°)
const CS = new Float64Array(SWIVELS), SN = new Float64Array(SWIVELS);
for (let i = 0; i < SWIVELS; i++) { CS[i] = Math.cos((2 * Math.PI * i) / SWIVELS); SN[i] = Math.sin((2 * Math.PI * i) / SWIVELS); }
export const SWIVEL_ANGLE = (i) => (2 * Math.PI * i) / SWIVELS;

// Knee at least this far from the wall (like footStanceCost: p.z ≥ 0.1), elbow like stance.js (E.z ≥ 0.07)
// knee/elbow clear of the wall: same numbers as the body (wallShape.js). The knee distance is computed arithmetically below
// relative to the PLANE z = 0 (fast); on a wall with relief query() must ask wall.dist of the knee there.
// These are the fixed values (stick figure, maps without a body); loadReach sets per map those of the body (thicknesses per
// character, bodies.js THICK → thickness.js deriveDims: knee = thickest of thigh/shin + margin, elbow likewise). The map itself does not
// depend on it (only query/freeMask), so no need to rebuild.
export const CLEAR_Z = { leg: KNEE_CLEAR, arm: ELBOW_CLEAR };
export const COST_K = 16;
export const costByte = (c) => Math.min(255, Math.round(255 * (1 - Math.exp(-Math.max(0, c) / COST_K))));
const COST_DEC = new Float64Array(256);
for (let b = 0; b < 256; b++) COST_DEC[b] = b < 255 ? -COST_K * Math.log(1 - b / 255) : COST_K * Math.log(512);

// Result of the last query (no new objects: used thousands of times per wall check)
// why: 0 feasible, 1 too far, 2 outside the joint range, 3 knee/elbow in the wall; excess = m too far
export const Q = { why: 0, excess: 0, cost: 0 };

export class ReachMap {
  // g = { kind: 'leg'|'arm', o: [lat0, up0, fwd0], step, n: [nl, nu, nf], l1, l2 }; scale: body × scale (stick figure)
  constructor(g, mask, cost, scale = 1) {
    Object.assign(this, g);
    this.mask = mask; this.costs = cost; this.scale = scale;
    // how far the limb reaches: fully straight (arm: the body can still shift ~2 cm with the clavicle;
    // leg: stance.js only counts from 99.5% on as "does not reach" – at most 4 mm difference. Tried: rules also at 99.5%
    // → Sophie got stuck on seed 9 and the wall needed more holds)
    this.reach = (g.l1 + g.l2) * scale;
    this.clearZ = CLEAR_Z[g.kind];
  }
  scaled(scale) {
    const m = new ReachMap({ kind: this.kind, o: this.o, step: this.step, n: this.n, l1: this.l1, l2: this.l2 }, this.mask, this.costs, scale);
    m.clearZ = this.clearZ;
    return m;
  }
  idx(i, j, k) { return (i * this.n[1] + j) * this.n[2] + k; }

  // Target (lat, up, fwd) relative to the joint in the axes of pelvis/chest (m, for the right side; left mirrored by
  // the caller). s = side (±1), cy/sy = cos/sin of the pelvis rotation, rootZ = distance joint–wall.
  // Returns the cost (≥ 0) or −1 if it is not possible (reason in Q.why). reachMax: optionally stricter than l1 + l2.
  query(lat, up, fwd, s, cy, sy, rootZ, reachMax = this.reach) {
    const d = Math.sqrt(lat * lat + up * up + fwd * fwd);
    if (d > reachMax) { Q.why = 1; Q.excess = d - reachMax; Q.cost = 32; return -1; }
    Q.excess = 0;
    const k = 1 / this.scale, x = lat * k, y = up * k, z = fwd * k, st = this.step, n = this.n;
    const gx = (x - this.o[0]) / st, gy = (y - this.o[1]) / st, gz = (z - this.o[2]) / st;
    if (!(gx >= 0 && gy >= 0 && gz >= 0 && gx < n[0] - 1 && gy < n[1] - 1 && gz < n[2] - 1)) { Q.why = 2; Q.cost = 32; return -1; }
    const i = gx | 0, j = gy | 0, l = gz | 0, fx = gx - i, fy = gy - j, fz = gz - l;
    const n2 = n[2], n12 = n[1] * n2, a = (i * n[1] + j) * n2 + l;
    const M = this.mask, C = this.costs, D = COST_DEC;
    // cost (also if it is not possible: then it steers the planner's search back to what is possible)
    const e0 = D[C[a]], e1 = D[C[a + 1]], e2 = D[C[a + n2]], e3 = D[C[a + n2 + 1]];
    const e4 = D[C[a + n12]], e5 = D[C[a + n12 + 1]], e6 = D[C[a + n12 + n2]], e7 = D[C[a + n12 + n2 + 1]];
    const c00 = e0 + (e1 - e0) * fz, c01 = e2 + (e3 - e2) * fz, c10 = e4 + (e5 - e4) * fz, c11 = e6 + (e7 - e6) * fz;
    const cost = (c00 + (c01 - c00) * fy) * (1 - fx) + (c10 + (c11 - c10) * fy) * fx;
    Q.cost = cost;
    const m = M[a] & M[a + 1] & M[a + n2] & M[a + n2 + 1] & M[a + n12] & M[a + n12 + 1] & M[a + n12 + n2] & M[a + n12 + n2 + 1];
    if (!m) { Q.why = 2; return -1; }
    // knee/elbow on the circle around the line joint → target (like Anatomy.circle), in map units
    const l1 = this.l1, l2 = this.l2, dd = Math.min(Math.max(d * k, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    const ax = x / (d * k || 1), ay = y / (d * k || 1), az = z / (d * k || 1);
    const along = (l1 * l1 - l2 * l2 + dd * dd) / (2 * dd), r = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
    // reference for the swivel angle, like solveLeg (front of the pelvis) / solveArm (down)
    let ux, uy, uz;
    if (this.kind === 'leg') { ux = -az * ax; uy = -az * ay; uz = 1 - az * az; }
    else { ux = ay * ax; uy = -1 + ay * ay; uz = ay * az; }
    let un = Math.sqrt(ux * ux + uy * uy + uz * uz);
    if (un < 1e-6) { ux = -az * ax; uy = -az * ay; uz = 1 - az * az; un = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1; }
    ux /= un; uy /= un; uz /= un;
    const vx = ay * uz - az * uy, vz = ax * uy - ay * ux; // second axis = axis × first (y part not needed)
    // world z of a point (lat, up, fwd) relative to the joint: −s·sin(rotation)·lat − cos(rotation)·fwd
    const zl = -s * sy * this.scale, zf = -cy * this.scale;
    const zc = rootZ + zl * ax * along + zf * az * along, z1 = r * (zl * ux + zf * uz), z2 = r * (zl * vx + zf * vz);
    const need = this.clearZ;
    // (tried: the free arc in one go as a bitmask – slower than just walking through the positions)
    let top = -Infinity;
    for (let b = 0; b < SWIVELS; b++) {
      if (!((m >>> b) & 1)) continue;
      const kz = zc + z1 * CS[b] + z2 * SN[b];
      if (kz >= need) { Q.why = 0; Q.cost = cost; return cost; }
      if (kz > top) top = kz;
    }
    Q.why = 3;
    Q.excess = need - top; // this much the knee/elbow (in the best feasible position) comes too close to the wall
    return -1;
  }

  // Which knee/elbow positions (bit b = position b·15° around the line joint → target, like query) are feasible (in all 8
  // surrounding cells) and clear of the wall, for target (lat, up, fwd)? 0 = none (or out of reach). Same computation as
  // query; used by the transition check of the rules (rules.js transition: can the knee of a standing leg go from stance A
  // to stance B without going through the wall?).
  freeMask(lat, up, fwd, s, cy, sy, rootZ) {
    const d = Math.sqrt(lat * lat + up * up + fwd * fwd);
    if (d > this.reach) return 0;
    const k = 1 / this.scale, x = lat * k, y = up * k, z = fwd * k, st = this.step, n = this.n;
    const gx = (x - this.o[0]) / st, gy = (y - this.o[1]) / st, gz = (z - this.o[2]) / st;
    if (!(gx >= 0 && gy >= 0 && gz >= 0 && gx < n[0] - 1 && gy < n[1] - 1 && gz < n[2] - 1)) return 0;
    const i = gx | 0, j = gy | 0, l = gz | 0;
    const n2 = n[2], n12 = n[1] * n2, a = (i * n[1] + j) * n2 + l, M = this.mask;
    const m = M[a] & M[a + 1] & M[a + n2] & M[a + n2 + 1] & M[a + n12] & M[a + n12 + 1] & M[a + n12 + n2] & M[a + n12 + n2 + 1];
    if (!m) return 0;
    const l1 = this.l1, l2 = this.l2, dd = Math.min(Math.max(d * k, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    const ax = x / (d * k || 1), ay = y / (d * k || 1), az = z / (d * k || 1);
    const along = (l1 * l1 - l2 * l2 + dd * dd) / (2 * dd), r = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
    let ux, uy, uz;
    if (this.kind === 'leg') { ux = -az * ax; uy = -az * ay; uz = 1 - az * az; }
    else { ux = ay * ax; uy = -1 + ay * ay; uz = ay * az; }
    let un = Math.sqrt(ux * ux + uy * uy + uz * uz);
    if (un < 1e-6) { ux = -az * ax; uy = -az * ay; uz = 1 - az * az; un = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1; }
    ux /= un; uy /= un; uz /= un;
    const vx = ay * uz - az * uy, vz = ax * uy - ay * ux;
    const zl = -s * sy * this.scale, zf = -cy * this.scale;
    const zc = rootZ + zl * ax * along + zf * az * along, z1 = r * (zl * ux + zf * uz), z2 = r * (zl * vx + zf * vz);
    let out = 0;
    for (let b = 0; b < SWIVELS; b++) if ((m >>> b) & 1 && zc + z1 * CS[b] + z2 * SN[b] >= this.clearZ) out |= 1 << b;
    return out;
  }
}

// ---------- Loading (reachData.js: per character torso + maps, compressed) ----------
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function inflate(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}
async function mapOf(m) {
  const raw = await inflate(b64(m.data));
  const N = m.n[0] * m.n[1] * m.n[2];
  // storage: first N × 3 bytes mask (little endian), then N bytes cost
  const mask = new Uint32Array(N);
  for (let i = 0; i < N; i++) mask[i] = raw[3 * i] | (raw[3 * i + 1] << 8) | (raw[3 * i + 2] << 16);
  return new ReachMap(m, mask, raw.subarray(3 * N, 4 * N));
}
// Maps per body (key = file as in bodies.js). Torso: joints relative to the hip bone in the axes of
// the pelvis (lat/up/fwd; right side), spine straight: hip, sh (shoulder), chest, head.
export const REACH = {};
export async function loadReach() {
  for (const [key, d] of Object.entries(REACH_DATA)) {
    if (REACH[key]) continue;
    if (d.like) continue; // scaled from another body (below)
    REACH[key] = { torso: d.torso, leg: await mapOf(d.leg), arm: await mapOf(d.arm), src: key, flexibility: d.flexibility };
  }
  for (const [key, d] of Object.entries(REACH_DATA)) {
    if (!d.like || REACH[key]) continue;
    const src = REACH[d.like];
    REACH[key] = { torso: d.torso, leg: src.leg.scaled(d.scale.leg), arm: src.arm.scaled(d.scale.arm), src: d.like, flexibility: src.flexibility };
  }
  // Reference body of the natural wall (bodies.js, B4): map of the closest adult character,
  // scaled to the average arm and leg length; torso = average of the adult torsos
  const src = REACH[REFERENCE.like];
  if (src && !REACH[REFERENCE.key]) {
    const torso = {};
    for (const part of ['hip', 'sh', 'chest', 'head']) {
      torso[part] = [0, 1, 2].map((i) => +(ADULTS.reduce((s, k) => s + REACH[k].torso[part][i], 0) / ADULTS.length).toFixed(4));
    }
    const sc = (m, len) => m.scaled(len / (m.l1 + m.l2));
    REACH[REFERENCE.key] = { torso, leg: sc(src.leg, REFERENCE.len.lf), arm: sc(src.arm, REFERENCE.len.lh), src: REFERENCE.like, flexibility: src.flexibility };
  }
  // knee/elbow clear of the wall according to the thicknesses of THIS body (scaled maps are their own objects)
  for (const [key, R] of Object.entries(REACH)) {
    const t = thickOf(key);
    if (!t) continue;
    const D = deriveDims(t);
    R.leg.clearZ = D.knee; R.arm.clearZ = D.elbow;
  }
  return REACH;
}
