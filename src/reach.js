// Bereikbaarheidskaart per personage en ledemaat ("capability map", Zacharias, Borst & Hirzinger 2007): zo rekenen de
// spelregels met HETZELFDE lichaam als het zichtbare personage, maar snel genoeg voor de computerklimmer (beta.js).
//
// Plaats in de keten: regels (rules.js) → KAART (dit bestand) → houding per stand (stance.js) → overgang
// (body/transition.js) → beeld per beeld (rigClimber.js).
//
// Vooraf berekend met het gewrichtsmodel (tools/reachBuild.js, anatomy.js solveLeg/solveArm) voor een raster van
// pols-/enkelposities t.o.v. het schouder-/heupgewricht, in de assen van het bekken (benen) / de borst (armen):
//   lat = opzij naar buiten (+), up = omhoog, fwd = naar voren (naar de wand).
// Per rastercel:
//   mask = welke van de SWIVELS standen van knie/elleboog (rond de lijn gewricht → enkel/pols) alle gewrichten binnen
//          het bereik van de regels houden (heup buigen/spreiden/sluiten/rotatie + knie, of schouder + elleboog;
//          enkel/pols/onderarm worden door de oplosser zelf binnen hun bereik gehouden). 0 = onmogelijk.
//   cost = laagste anatomische kost (jointCost, lenigheid 1) over de haalbare standen (of over alle standen als er geen
//          haalbare is: dan wijst ze de weg terug), in één byte: b = 255·(1 − e^(−kost/16)) (fijn bij lage kosten,
//          tot ~88 bij hoge; COST_DEC rekent terug).
// Een doel tussen de cellen is haalbaar als een knie-/elleboogstand in ALLE 8 omliggende cellen haalbaar is (voorzichtig)
// én die knie/elleboog niet in de wand zit (dat hangt van de afstand tot de wand af: hier uitgerekend, niet in de kaart).
// Hoe ver een ledemaat reikt, is exact (l1 + l2), niet uit de kaart.
import { REACH_DATA } from './reachData.js';
import { REFERENCE, ADULTS } from './bodies.js';
import { KNEE_CLEAR, ELBOW_CLEAR } from './wallShape.js';

export const SWIVELS = 24; // knie-/elleboogstanden per cel (om de 15°)
const CS = new Float64Array(SWIVELS), SN = new Float64Array(SWIVELS);
for (let i = 0; i < SWIVELS; i++) { CS[i] = Math.cos((2 * Math.PI * i) / SWIVELS); SN[i] = Math.sin((2 * Math.PI * i) / SWIVELS); }
export const SWIVEL_ANGLE = (i) => (2 * Math.PI * i) / SWIVELS;

// Knie minstens zo ver van de wand (zoals footStanceCost: p.z ≥ 0,1), elleboog zoals stance.js (E.z ≥ 0,07)
// knie/elleboog vrij van de wand: zelfde getallen als het lichaam (wallShape.js). De knie-afstand wordt hieronder rekenkundig
// t.o.v. het VLAK z = 0 uitgerekend (snel); bij een wand met reliëf moet query() daar wall.dist van de knie vragen.
export const CLEAR_Z = { leg: KNEE_CLEAR, arm: ELBOW_CLEAR };
export const COST_K = 16;
export const costByte = (c) => Math.min(255, Math.round(255 * (1 - Math.exp(-Math.max(0, c) / COST_K))));
const COST_DEC = new Float64Array(256);
for (let b = 0; b < 256; b++) COST_DEC[b] = b < 255 ? -COST_K * Math.log(1 - b / 255) : COST_K * Math.log(512);

// Uitkomst van de laatste query (geen nieuwe objecten: wordt duizenden keren per wandcontrole gebruikt)
// why: 0 haalbaar, 1 te ver, 2 buiten het gewrichtsbereik, 3 knie/elleboog in de wand; excess = m te ver
export const Q = { why: 0, excess: 0, cost: 0 };

export class ReachMap {
  // g = { kind: 'leg'|'arm', o: [lat0, up0, fwd0], step, n: [nl, nu, nf], l1, l2 }; scale: lichaam × scale (stokpoppetje)
  constructor(g, mask, cost, scale = 1) {
    Object.assign(this, g);
    this.mask = mask; this.costs = cost; this.scale = scale;
    // hoe ver het ledemaat reikt: helemaal gestrekt (arm: het lichaam kan nog ~2 cm bijschuiven met het sleutelbeen;
    // been: stance.js telt pas vanaf 99,5% als "reikt niet" – hoogstens 4 mm verschil. Geprobeerd: regels ook op 99,5%
    // → Sophie liep op seed 9 vast en de wand vroeg meer grepen)
    this.reach = (g.l1 + g.l2) * scale;
    this.clearZ = CLEAR_Z[g.kind];
  }
  scaled(scale) { return new ReachMap({ kind: this.kind, o: this.o, step: this.step, n: this.n, l1: this.l1, l2: this.l2 }, this.mask, this.costs, scale); }
  idx(i, j, k) { return (i * this.n[1] + j) * this.n[2] + k; }

  // Doel (lat, up, fwd) t.o.v. het gewricht in de assen van bekken/borst (m, voor de rechterkant; links gespiegeld door
  // de aanroeper). s = kant (±1), cy/sy = cos/sin van de bekkendraaiing, rootZ = afstand gewricht–wand.
  // Geeft de kost (≥ 0) of −1 als het niet kan (reden in Q.why). reachMax: optioneel strenger dan l1 + l2.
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
    // kost (ook als het niet kan: dan stuurt ze de zoektocht van de planner terug naar wat wel kan)
    const e0 = D[C[a]], e1 = D[C[a + 1]], e2 = D[C[a + n2]], e3 = D[C[a + n2 + 1]];
    const e4 = D[C[a + n12]], e5 = D[C[a + n12 + 1]], e6 = D[C[a + n12 + n2]], e7 = D[C[a + n12 + n2 + 1]];
    const c00 = e0 + (e1 - e0) * fz, c01 = e2 + (e3 - e2) * fz, c10 = e4 + (e5 - e4) * fz, c11 = e6 + (e7 - e6) * fz;
    const cost = (c00 + (c01 - c00) * fy) * (1 - fx) + (c10 + (c11 - c10) * fy) * fx;
    Q.cost = cost;
    const m = M[a] & M[a + 1] & M[a + n2] & M[a + n2 + 1] & M[a + n12] & M[a + n12 + 1] & M[a + n12 + n2] & M[a + n12 + n2 + 1];
    if (!m) { Q.why = 2; return -1; }
    // knie/elleboog op de cirkel rond de lijn gewricht → doel (zoals Anatomy.circle), in kaart-eenheden
    const l1 = this.l1, l2 = this.l2, dd = Math.min(Math.max(d * k, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    const ax = x / (d * k || 1), ay = y / (d * k || 1), az = z / (d * k || 1);
    const along = (l1 * l1 - l2 * l2 + dd * dd) / (2 * dd), r = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
    // referentie voor de draaihoek, zoals solveLeg (voorkant bekken) / solveArm (omlaag)
    let ux, uy, uz;
    if (this.kind === 'leg') { ux = -az * ax; uy = -az * ay; uz = 1 - az * az; }
    else { ux = ay * ax; uy = -1 + ay * ay; uz = ay * az; }
    let un = Math.sqrt(ux * ux + uy * uy + uz * uz);
    if (un < 1e-6) { ux = -az * ax; uy = -az * ay; uz = 1 - az * az; un = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1; }
    ux /= un; uy /= un; uz /= un;
    const vx = ay * uz - az * uy, vz = ax * uy - ay * ux; // tweede as = as × eerste (y-deel niet nodig)
    // wereld-z van een punt (lat, up, fwd) t.o.v. het gewricht: −s·sin(draai)·lat − cos(draai)·fwd
    const zl = -s * sy * this.scale, zf = -cy * this.scale;
    const zc = rootZ + zl * ax * along + zf * az * along, z1 = r * (zl * ux + zf * uz), z2 = r * (zl * vx + zf * vz);
    const need = this.clearZ;
    // (geprobeerd: de vrije boog in één keer als bitmasker – trager dan gewoon de standen aflopen)
    let top = -Infinity;
    for (let b = 0; b < SWIVELS; b++) {
      if (!((m >>> b) & 1)) continue;
      const kz = zc + z1 * CS[b] + z2 * SN[b];
      if (kz >= need) { Q.why = 0; Q.cost = cost; return cost; }
      if (kz > top) top = kz;
    }
    Q.why = 3;
    Q.excess = need - top; // zoveel komt de knie/elleboog (in de beste haalbare stand) te dicht bij de wand
    return -1;
  }

  // Welke knie-/elleboogstanden (bit b = stand b·15° rond de lijn gewricht → doel, zoals query) zijn haalbaar (in alle 8
  // omliggende cellen) én vrij van de wand, voor doel (lat, up, fwd)? 0 = geen enkele (of buiten bereik). Zelfde rekenwerk als
  // query; gebruikt door de overgangscontrole van de regels (rules.js transition: kan de knie van een staand been van stand A
  // naar stand B zonder door de wand?).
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

// ---------- Inlezen (reachData.js: per personage romp + kaarten, gecomprimeerd) ----------
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function inflate(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}
async function mapOf(m) {
  const raw = await inflate(b64(m.data));
  const N = m.n[0] * m.n[1] * m.n[2];
  // opslag: eerst N × 3 bytes masker (little endian), dan N bytes kost
  const mask = new Uint32Array(N);
  for (let i = 0; i < N; i++) mask[i] = raw[3 * i] | (raw[3 * i + 1] << 8) | (raw[3 * i + 2] << 16);
  return new ReachMap(m, mask, raw.subarray(3 * N, 4 * N));
}
// Kaarten per lichaam (sleutel = bestand zoals in bodies.js). Romp: gewrichten t.o.v. het heupbot in de assen van
// het bekken (lat/up/fwd; rechterkant), rug recht: hip, sh (schouder), chest, head.
export const REACH = {};
export async function loadReach() {
  for (const [key, d] of Object.entries(REACH_DATA)) {
    if (REACH[key]) continue;
    if (d.like) continue; // geschaald van een ander lichaam (hieronder)
    REACH[key] = { torso: d.torso, leg: await mapOf(d.leg), arm: await mapOf(d.arm), src: key, lenig: d.lenig };
  }
  for (const [key, d] of Object.entries(REACH_DATA)) {
    if (!d.like || REACH[key]) continue;
    const src = REACH[d.like];
    REACH[key] = { torso: d.torso, leg: src.leg.scaled(d.scale.leg), arm: src.arm.scaled(d.scale.arm), src: d.like, lenig: src.lenig };
  }
  // Referentielichaam van de natuurlijke wand (bodies.js, B4): kaart van het dichtstbijzijnde volwassen personage,
  // geschaald naar de gemiddelde arm- en beenlengte; romp = gemiddelde van de volwassen rompen
  const src = REACH[REFERENCE.like];
  if (src && !REACH[REFERENCE.key]) {
    const torso = {};
    for (const part of ['hip', 'sh', 'chest', 'head']) {
      torso[part] = [0, 1, 2].map((i) => +(ADULTS.reduce((s, k) => s + REACH[k].torso[part][i], 0) / ADULTS.length).toFixed(4));
    }
    const sc = (m, len) => m.scaled(len / (m.l1 + m.l2));
    REACH[REFERENCE.key] = { torso, leg: sc(src.leg, REFERENCE.len.lf), arm: sc(src.arm, REFERENCE.len.lh), src: REFERENCE.like, lenig: src.lenig };
  }
  return REACH;
}
