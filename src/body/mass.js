// Mass and centre of mass per body segment, from the joint positions of a pose (step 0c: a MEASURE only – nothing in the game
// uses it yet). Pure arithmetic, no three.js (runs in the browser and in Node); points are [x, y, z] arrays or {x, y, z}.
//
// Source: de Leva 1996 (J Biomech 29(9):1223, doi 10.1016/0021-9290(95)00178-6), table 4: mass as a fraction of body mass, centre of
// mass as a fraction of the segment length from the proximal (cranial) end, per sex; segment ends = joint centres. A child uses the
// female column (ASSUMPTION). The trunk is split into upper/middle/lower part (UPT suprasternale → xyphion, MPT xyphion → omphalion,
// LPT omphalion → mid hip joints) with the boundaries from de Leva's segment lengths. Where our skeleton has no landmark
// (notes 0c-vooraf.md, all ASSUMPTION): suprasternale = midway between the shoulder joints; the omphalion = the lumbar joint L of
// the pose (a point fixed to the pelvis); head + neck: centre of mass 3 cm above the head bone along the chest's up axis; hand:
// 60 % of the way wrist → grip point (de Leva: 75 % wrist → 3rd knuckle); foot: 40 % ankle → toe.
//
// Pose P (world, metres; frames are unit vectors r = right, u = up, f = front of the body):
//   { pelvis: { r, u, f }, chest: { r, u, f }, lumbar, supr?, head,
//     sh: { lh, rh }, el: { lh, rh }, wr: { lh, rh }, grip: { lh, rh },
//     hip: { lf, rf }, kn: { lf, rf }, an: { lf, rf }, toe: { lf, rf } }

// --- small vector helpers (arrays), shared with statics.js ---
export const v3 = (p) => (Array.isArray(p) ? p : [p.x, p.y, p.z]);
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const norm = (a) => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// de Leva 1996 table 4: [mass %, centre of mass % from the proximal end]; trunk part lengths in mm (for the split points).
export const DE_LEVA = {
  female: {
    head: [6.68], upt: [15.45, 20.77], mpt: [14.65, 45.12], lpt: [12.47, 49.20],
    upperArm: [2.55, 57.54], forearm: [1.38, 45.59], hand: [0.56], thigh: [14.78, 36.12], shank: [4.81, 44.16], foot: [1.29],
    trunkLen: { upt: 142.5, mpt: 205.3, lpt: 181.5 },
  },
  male: {
    head: [6.94], upt: [15.96, 29.99], mpt: [16.33, 45.02], lpt: [11.17, 61.15],
    upperArm: [2.71, 57.72], forearm: [1.62, 45.74], hand: [0.61], thigh: [14.16, 40.95], shank: [4.33, 44.59], foot: [1.37],
    trunkLen: { upt: 170.7, mpt: 215.5, lpt: 145.7 },
  },
};
// fraction of the line suprasternale → mid hip joints at which the omphalion (lumbar joint) lies
export const lumbarFraction = (sex) => {
  const t = DE_LEVA[sex === 'male' ? 'male' : 'female'].trunkLen;
  return (t.upt + t.mpt) / (t.upt + t.mpt + t.lpt);
};
// fraction of the line suprasternale → omphalion at which the xyphion lies
const xyphFraction = (t) => t.upt / (t.upt + t.mpt);

export const HEAD_UP = 0.03, HAND_AT = 0.6, FOOT_AT = 0.4; // ASSUMPTIONS, see the top

// Segments of a pose: [{ name, group: 'upper' | 'lower', limb (lh/rh/lf/rf or null), part, m (kg), com }], total mass M and the
// centre of mass. group 'upper' = everything above the lumbar joint (UPT, MPT, head, arms), 'lower' = LPT + legs.
export function segmentsOf(body, P) {
  const T = DE_LEVA[body.sex === 'male' ? 'male' : 'female'], M = body.mass;
  const p = (x) => v3(x);
  const sh = { lh: p(P.sh.lh), rh: p(P.sh.rh) };
  const supr = P.supr ? p(P.supr) : lerp(sh.lh, sh.rh, 0.5);
  const L = p(P.lumbar), midHip = lerp(p(P.hip.lf), p(P.hip.rf), 0.5);
  const xyph = lerp(supr, L, xyphFraction(T.trunkLen));
  const segs = [];
  const seg = (name, group, limb, part, frac, a, b, at) =>
    segs.push({ name, group, limb, part, m: M * frac / 100, com: lerp(a, b, at) });
  seg('upt', 'upper', null, 'trunk', T.upt[0], supr, xyph, T.upt[1] / 100);
  seg('mpt', 'upper', null, 'trunk', T.mpt[0], xyph, L, T.mpt[1] / 100);
  seg('lpt', 'lower', null, 'trunk', T.lpt[0], L, midHip, T.lpt[1] / 100);
  const head = p(P.head), up = v3(P.chest.u);
  segs.push({ name: 'head', group: 'upper', limb: null, part: 'head', m: M * T.head[0] / 100, com: add(head, mul(up, HEAD_UP)) });
  for (const n of ['lh', 'rh']) {
    const el = p(P.el[n]), wr = p(P.wr[n]), gr = p(P.grip[n]);
    seg(`${n}.upperArm`, 'upper', n, 'upperArm', T.upperArm[0], sh[n], el, T.upperArm[1] / 100);
    seg(`${n}.forearm`, 'upper', n, 'forearm', T.forearm[0], el, wr, T.forearm[1] / 100);
    seg(`${n}.hand`, 'upper', n, 'hand', T.hand[0], wr, gr, HAND_AT);
  }
  for (const n of ['lf', 'rf']) {
    const hp = p(P.hip[n]), kn = p(P.kn[n]), an = p(P.an[n]), toe = p(P.toe[n]);
    seg(`${n}.thigh`, 'lower', n, 'thigh', T.thigh[0], hp, kn, T.thigh[1] / 100);
    seg(`${n}.shank`, 'lower', n, 'shank', T.shank[0], kn, an, T.shank[1] / 100);
    seg(`${n}.foot`, 'lower', n, 'foot', T.foot[0], an, toe, FOOT_AT);
  }
  let Ms = 0, c = [0, 0, 0];
  for (const s of segs) { Ms += s.m; c = add(c, mul(s.com, s.m)); }
  return { segs, M: Ms, com: mul(c, 1 / Ms) };
}
