// What the pose, its limits and its cost have to know of a body and that never changes: its shoe, the skin of trunk and hips, which balls are joined, its strength. Plain data, made once per body.
//   shoeOf(key), pointsOf(key)   the shoe (thickness.js SHOE) and all its points · hullOf(body) the skin (HULL) · forBodyOf(body) → everything together, for the kernel (kernelData.js useBody)
// body = the body data of a situation (stancePose.js), key = its name.
import { SHOE, SHOE_SKIN, HULL } from './thickness.js';
import { BODIES } from './bodies.js';
import { add, sub, mul, dot, cross, norm } from './body/mass.js';
import { strengthFor } from './body/strength.js';
import { shapeOf, limitNames } from './kernelData.js';

const perp = (v, a) => norm(sub(v, mul(a, dot(v, a))));
// Shoe and body data by name. A Map, not SHOE[key]: the name of a situation comes from JSON or from another worker, and with such a string the browser engine throws
// its fast version of the whole calling function away, again and again (seen in V8: over 100 times in a few seconds).
const SHOES = new Map(Object.entries(SHOE)), BODY = new Map(Object.entries(BODIES));
export const shoeOf = (key) => SHOES.get(key);
const SKINS = new Map(Object.entries(SHOE).map(([k, q]) => [k, SHOE_SKIN[k] ? [...q.points, ...SHOE_SKIN[k]] : q.points])); // all points, also those between the 24
export const pointsOf = (key) => SKINS.get(key);

// ---- the skin of trunk and hips (thickness.js HULL): spheres of which the centre moves with two bones ----
// Per body: { balls: [{ name, side, r, limb: the leg it goes along with or null, bones: [[bone, place relative to it, share]], leg: [place along the thigh, its front, knee axis] and share }], links, knee }
const HULLS = new Map();
export function hullOf(body) {
  if (!body.shape || body.torso.seg?.length !== 3 || !HULL[body.key]) return null; let H = HULLS.get(body); if (H) return H; if (HULLS.size > 20) HULLS.clear();
  const { balls, links, across, knee, thigh } = HULL[body.key], at = [[0, 0, 0]]; for (const s of body.torso.seg) at.push(add(at.at(-1), s));
  const l = norm(thigh), f = perp([0, 0, 1], l), m = mul(cross(l, f), -1); // (right, up, front is a left-handed set of axes)
  const list = [], id = new Map(); balls.forEach(([name, x, y, z, r, a, b, w, one], i) => { for (const s of x && !one ? [-1, 1] : [0]) {
    const p = [s ? s * x : x, y, z], n = s < 0 ? 'lf' : 'rf', q = { name: s ? `${name} ${s < 0 ? 'l' : 'r'}` : name, side: s, r, limb: null, bones: [], leg: null, share: 0 };
    for (const [k, t] of [[a, 1 - w], [b, w]]) if (t > 0) { if (k === 'leg') { const o = sub(p, s < 0 ? body.torso.hip.l : body.torso.hip.r); q.limb = n; q.share = t; q.leg = [dot(o, l), dot(o, f), dot(o, m)]; } else q.bones.push([k, sub(p, at[k]), t]); }
    id.set(`${i} ${s}`, list.length); list.push(q);
  } });
  const of = (i, s) => id.get(`${i} ${s}`) ?? id.get(`${i} 0`), pairs = [], once = new Set(), join = (a, b) => { const k = `${a} ${b}`; if (!once.has(k)) { once.add(k); pairs.push([a, b]); } };
  for (const [i, j] of links) for (const s of [-1, 1]) join(of(i, s), of(j, s)); for (const i of across) join(of(i, -1), of(i, 1));
  H = { balls: list, links: pairs, knee: { lf: of(knee, -1), rf: of(knee, 1) } }; HULLS.set(body, H); return H;
}

// ---- the balls and the parts between them ----
// Which spheres of the shape are joined (a sausage between them, against edges of the wall and holds): the two of a pair, each to the nearest of the
// level above on its own side, and those of the head to each other. Torso and head are not joined: the neck is thinner than both.
const BONE = ['hips', 'waist', 'belly', 'chest', 'head'];
function linksOf(balls) {
  const out = [], rows = []; for (const q of balls) if (q.side === 1) rows.at(-1).push(q); else rows.push([q]);
  for (const r of rows) if (r.length > 1) out.push(r);
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i]; if ((a[0].bone === 4) !== (b[0].bone === 4)) continue;
    for (let k = 0; k < Math.max(a.length, b.length); k++) out.push([a[Math.min(k, a.length - 1)], b[Math.min(k, b.length - 1)]]);
  }
  return out;
}

// What the kernel has to know of a body (kernelData.js useBody): the same object for every situation of that body
const BODY_OF = new WeakMap();
function planOf(body) { // balls: which spheres [list of the pose, place in it, leg it goes along with]: the skin of trunk and hips (HULL) and the head, or without a HULL all of SHAPE
  const all = shapeOf(body).flatMap(([bone, x]) => (x ? [-1, 1] : [0]).map((side) => ({ bone, side }))); if (!all.length) return { balls: [], wall: ['hips wall', 'chest wall', 'head wall'], links: [{ name: 'torso' }, { name: 'chest' }, { name: 'head' }] }; // (a body without a measured shape)
  const H = hullOf(body), count = {}, name = (q) => `${BONE[q.bone]} ${count[q.bone] = (count[q.bone] || 0) + 1}`, own = all.map((q, i) => ({ ...q, name: name(q), list: 'shape', i })).filter((q) => !H || q.bone === 4);
  const balls = H ? [...H.balls.map((q, i) => ({ name: q.name, list: 'hull', i, limb: q.limb })), ...own] : own; balls.forEach((q, k) => { q.k = k; });
  const links = [...(H ? H.links.map(([a, b]) => [balls[a], balls[b]]) : []), ...linksOf(own)];
  return { balls, wall: balls.map((q) => q.name + ' wall'), knee: H?.knee, links: links.map(([a, b]) => ({ a: a.k, b: b.k, name: `${a.name}-${b.name}` })) };
}
// limber: joints other than the standard ones (anatomy.js jointsOf) · strong: { arm, leg, hip, trunk, grip }: factors on the strength (body/strength.js). Without them: exactly the body of bodies.js
export function forBodyOf(B) {
  let q = BODY_OF.get(B); if (q) return q; const own = BODY.get(B.key) || { sex: B.sex, mass: 0 }, body = B.limber || B.strong ? { ...own, limber: B.limber, strong: B.strong } : own, shoe = shoeOf(B.key), plan = planOf(B); plan.names = limitNames(plan);
  q = { bones: B, body, strength: strengthFor(body), shoe: shoe ? { front: shoe.front, points: pointsOf(B.key), pitch: shoe.pitch } : null, hull: hullOf(B), plan }; BODY_OF.set(B, q); return q;
}
