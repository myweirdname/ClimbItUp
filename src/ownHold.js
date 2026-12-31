// Step 1, part 6: a hand or foot and the hold it leaves or goes to. It stands on that hold (fingers over it, shoe on top of it), so the ordinary rule "no part in a hold" cannot be used there. Until step1-6.2 only the bones
// between ankle and ball were held against a ball round the hold, and the hand not at all: on the drawn skin the shoe went right through the hold in 9 of 9 moves, and the hand in 6 of 8, always on ARRIVING from below [measured].
// Now both have their real shape here:
//
//   holdOf(c, centre)                      the hold as sausages (cones of stancePose.js) · c = a contact of a situation (type, side, up, out, turn), centre = the middle of the hold
//   footParts(an, toe, up, m)              the shoe as cones · handParts(wr, grip, side, s) the open hand as cones
//   deepIn(parts, hold) → [m]              how deep every part is in the hold (> 0 = in it)
import { depthOf, cone } from './stancePose.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.sqrt(dot(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// HOLDS. The meshes of holdShapes.js as sausages along the hold: [half length, outward from the middle, up from the middle, radius] (m), from the sizes of the meshes. A bar: two beside each other and one in each of its two front
// edges, so that at most 0.2 cm of a sharp edge is missing [without those two the drawn shoe was up to 0.9 cm in an edge: measured]. A flattened ball is at most 0.4 cm off.
const EDGE = 0.005, bar = (l, h, d) => [[l - h, h - d, 0, h], [l - h, d - h, 0, h], [l - EDGE, d - EDGE, h - EDGE, EDGE], [l - EDGE, d - EDGE, EDGE - h, EDGE]]; // half length, height and depth
const SHAPE = { edge: bar(0.08, 0.0175, 0.03), crimp: bar(0.045, 0.011, 0.0175), top: bar(0.25, 0.04, 0.05), jug: [[0.035, -0.0135, 0, 0.0525], [0.035, 0.0135, 0, 0.0525]], sloper: [[0.07, 0, -0.01, 0.045], [0.07, 0, 0.01, 0.045]] };
export function holdOf(c, p) {
  const t = c.turn || 0, cs = 1 - t * t / 2 + t * t * t * t / 24, sn = t - t * t * t / 6 + t * t * t * t * t / 120; // (a hold is turned at most 0.2 rad: series, the same in every browser)
  const a = [0, 1, 2].map((i) => c.side[i] * cs + c.up[i] * sn), b = [0, 1, 2].map((i) => c.up[i] * cs - c.side[i] * sn);
  return (SHAPE[c.type] || SHAPE.edge).map(([l, o, u, r]) => { const m = [0, 1, 2].map((i) => p[i] + c.out[i] * o + b[i] * u); return cone(m.map((x, i) => x - a[i] * l), m.map((x, i) => x + a[i] * l), [r, r]); });
}
// SHOE: lines of places [forward along the sole, inward, up from the sole's bone line, radius]: the rim of the sole, an inner and an outer line above it and one under the middle. Fitted to the 74 points of the drawn shoe (thickness.js SHOE and
// SHOE_SKIN): no point sticks out more than 0.5 cm (0.37 at the sole) and nothing bulges more than 0.4 cm. [with only two rails and the instep the sharp rim of the sole was up to 1.9 cm outside, and that rim is what touches a hold: measured]
const PITCH = [0.7976, 0.6032]; // cos, sin of the angle between the line ankle → ball and the sole (37.1°, thickness.js)
const SHOE = [
  [[0.105, 0.016, 0.008, 0.012], [0.093, -0.036, 0.012, 0.012], [0.049, -0.056, 0.014, 0.0135], [-0.01, -0.056, 0.011, 0.012], [-0.124, -0.021, 0.009, 0.0135], [-0.145, 0.011, 0.005, 0.012], [-0.128, 0.029, 0.009, 0.015], [0.051, 0.037, 0.011, 0.012], [0.085, 0.03, 0.013, 0.012], [0.105, 0.016, 0.008, 0.012]],
  [[-0.141, 0.01, 0.028, 0.024], [-0.119, 0.023, 0.028, 0.025], [0.044, 0.024, 0.03, 0.021], [0.098, 0.011, 0.024, 0.017]], [[-0.129, -0.004, 0.042, 0.0275], [-0.071, -0.031, 0.042, 0.0235], [0.044, -0.041, 0.027, 0.023], [0.096, -0.018, 0.026, 0.0175]],
  [[-0.137, -0.005, 0.013, 0.02], [-0.108, 0.009, 0.01, 0.022], [0.105, -0.008, 0.018, 0.018]],
];
export function footParts(an, toe, up, m) { // up = of the contact, m = +1 left, −1 right (inward = m × its right)
  const d = unit([toe[0] - an[0], toe[1] - an[1], toe[2] - an[2]]), r = unit(cross(d, up)), n = cross(r, d), so = d.map((x, i) => x * PITCH[0] + n[i] * PITCH[1]), hi = n.map((x, i) => x * PITCH[0] - d[i] * PITCH[1]);
  const at = ([x, y, z]) => toe.map((t, i) => t + so[i] * x + r[i] * m * y + hi[i] * z), two = (p, q) => cone(at(p), at(q), [p[3], q[3]]);
  return SHOE.flatMap((line) => line.slice(1).map((q, i) => two(line[i], q)));
}
// HAND in the air, open as it is drawn (poseRig.js): [to the side of the thumb, up along the hand, away from the wall, radius] from the wrist [measured on the drawn skin, 4 reaches]: palm, bent fingers (two rows) and thumb.
const HAND = [...[-0.026, 0.024].flatMap((x) => [[[x, 0, -0.012, 0.022], [x, 0.1, -0.024, 0.018]], [[x, 0.1, -0.026, 0.017], [x * 0.9, 0.128, -0.056, 0.015]], [[x * 0.9, 0.128, -0.056, 0.015], [x * 0.5, 0.145, -0.088, 0.012]]]), [[0.03, 0.03, -0.02, 0.014], [0.06, 0.065, -0.08, 0.012]]];
const GRIP = [0.075, 0.04]; // (GRIP_AT, stancePose.js)
export function handParts(wr, grip, side, s) { // s = −1 left, 1 right (its thumb is on the other side)
  const g = [grip[0] - wr[0], grip[1] - wr[1], grip[2] - wr[2]], q = cross(side, g), l = GRIP[0] * GRIP[0] + GRIP[1] * GRIP[1]; // g = 7.5 up − 4 out; side × up = out, side × out = −up → q = 7.5 out + 4 up
  const up = g.map((x, i) => (x * GRIP[0] + q[i] * GRIP[1]) / l), out = q.map((x, i) => (x * GRIP[0] - g[i] * GRIP[1]) / l), at = ([x, y, z]) => wr.map((w, i) => w - side[i] * s * x + up[i] * y + out[i] * z);
  return HAND.map(([a, b]) => cone(at(a), at(b), [a[3], b[3]]));
}
// The way in which the open hand on a hold comes clear of it soonest, from the two shapes: → a direction (length 1), or null (no way within 20 cm). Down, up, out of the wall and aside, in steps of a quarter
export function freeWay(c, hold, left) {
  const parts = handParts(c.wrist, c.p, c.side, left ? -1 : 1); let best = 0.2, way = null;
  for (let a = -4; a <= 4; a++) for (let b = 0; b <= 4; b++) for (let e = -4; e <= 4; e++) { if (!a && !b && !e) continue; const d = unit([0, 1, 2].map((j) => a * c.up[j] + b * c.out[j] + e * c.side[j]));
    for (let t = 0; t < best; t += 0.002) if (deepIn(parts.map((p) => shift(p, d[0] * t, d[1] * t, d[2] * t)), hold).every((x) => x <= 0)) { best = t; way = d; break; } }
  return way;
}
export const deepIn = (parts, hold) => parts.map((p) => { let d = -Infinity; for (const h of hold) d = Math.max(d, depthOf(p, h)); return d; });
// THE WAY ROUND IT. The fixed way of a hand or foot from hold to hold is a straight line with a small arc: to a higher hold it comes from below, through the hold. A climber brings the foot past the front of the hold and sets it
// down from above, and brings the fingers past the front and over the edge. So the way gets an extra swing near a hold: out of the wall, up and to a side along the hold, the smallest one with which the shoe or the open hand stays clear of
// it (MARGIN). A way that is clear already gets none, and stays what it was.
//   swingOf(parts, hold, c, base, far, shut) → null (clear already) | { by: [x, y, z], k }     base(u), far(u), shut(u): see movePath.js
//   bump(k, w)   how much of the swing at part w of the way: 0 at both holds, 1 at w = k / (k + 1)
const MARGIN = 0.005, TAPER = 0.03; // m: room between limb and hold, growing from 0 on the hold to this at 3 cm from its place [assumption]
const NEAR = 0.5, STEP = 0.01, OUT = 30, UP = 12, ASIDE = 8, SHARP = [2, 3, 4, 6, 8, 12], MOMENTS = 50; // m · m · steps · how late the swing comes · how many places of the way are looked at [numerical]
const pow = (x, k) => { let y = 1; for (let i = 0; i < k; i++) y *= x; return y; };
const TOPS = SHARP.map((k) => pow(k / (k + 1), k) / (k + 1));
export const bump = (k, w) => pow(w, k) * (1 - w) / TOPS[SHARP.indexOf(k)];
// The smallest swing first: smallest over the whole way (the square of the shift, summed over the way: size² · ∫ bump² = size² · 2 / ((2k + 1)(2k + 2)(2k + 3)) / top²), so a short late one before a long low one that bends half of the reach
const WHOLE = SHARP.map((k, i) => 2 / ((2 * k + 1) * (2 * k + 2) * (2 * k + 3)) / (TOPS[i] * TOPS[i])), SWINGS = [];
for (let o = 0; o <= OUT; o++) for (let h = 0; h <= UP; h++) for (let z = -ASIDE; z <= ASIDE; z++) if (o || h || z) SHARP.forEach((k, i) => SWINGS.push([o, h, z, k, (o * o + h * h + z * z) * WHOLE[i]]));
SWINGS.sort((a, b) => a[4] - b[4] || a[3] - b[3] || a[2] * a[2] - b[2] * b[2] || b[0] - a[0] || b[2] - a[2]);
const shift = (q, x, y, z) => [q[0] + x, q[1] + y, q[2] + z, q[3] + x, q[4] + y, q[5] + z, q[6], q[7]];
export function swingOf(parts, hold, c, base, way, shut) { // base(u) = where the limb is, seen from its place on the hold · way(u) = 0..1, 1 on this hold · shut(u) = part of its depth on the hold that it may already have
  const rest = deepIn(parts, hold).map((x) => Math.max(0, x)), at = []; for (let i = 1; i < MOMENTS; i++) { const u = i / MOMENTS, t = base(u); if (dot(t, t) < NEAR * NEAR) at.push([t, way(u), shut(u)]); }
  let last = 0; const clear = (o, h, z, k) => { // (the moment that was in the way last time is asked first)
    const free = ([t, w, s]) => { const b = o || h || z ? STEP * bump(k, w) : 0, d = [0, 1, 2].map((q) => t[q] + b * (o * c.out[q] + h * c.up[q] + z * c.side[q])), room = MARGIN * Math.min(1, Math.sqrt(dot(d, d)) / TAPER);
      return parts.every((q, i) => { const p = shift(q, ...d), most = rest[i] * s - room; return hold.every((x) => depthOf(p, x) <= most); }); };
    if (!at.length) return true; if (!free(at[last])) return false; for (let i = 0; i < at.length; i++) if (i !== last && !free(at[i])) { last = i; return false; } return true; };
  if (clear(0, 0, 0, 2)) return null; let best = null;
  for (const [o, h, z, k] of SWINGS) if (clear(o, h, z, k)) { best = { o, h, z, k }; break; }
  return best && { by: [0, 1, 2].map((q) => STEP * (best.o * c.out[q] + best.h * c.up[q] + best.z * c.side[q])), k: best.k };
}
