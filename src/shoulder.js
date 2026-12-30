// THE SHOULDER AS ONE MEASURED WHOLE: how far a position of the upper arm lies outside what people reach. How high the arm goes depends on the direction (in front, out to the side, behind) and how far it turns depends on both, so there are
// no loose ends per angle: one field over direction and turn together (tools/shoulderField.js: source and measure). In degrees: the smallest turn in space back to a measured position; below 0 = inside.
//   0 = what half of the people reach by themselves (Haering et al. 2014) · 20 = REACH = the end: what young women reach when pushed, mean + 2 SD (Vairo 2012, Moromizato 2016). That end lies 18 to 31 degrees further,
//   depending on the direction (numbers in tools/shoulderField.js). Between the two outlines the field goes from 0 to 20, so REACH itself is only the scale; beyond the end it is in degrees again
// A straight arm needs no rule of its own: there the turn of the upper arm is free, so the search divides it over upper arm and forearm.
// The map: the direction seen from "out to the side" (equal areas), smooth between its points (cubic B-spline). The same in the kernel: kernel/shoulder.ts
import * as Same from './sameMath.js';
import { FIELD } from './shoulderField.js';
export const REACH = 20;
const RAD = Math.PI / 180, { step, half, turns } = FIELD, N = 2 * half + 1; export const field = Int8Array.from(atob(FIELD.data), (c) => c.charCodeAt(0));
const weights = (t) => { const s = 1 - t; return [s * s * s / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (3 * s * s * s - 6 * s * s + 4) / 6, t * t * t / 6]; };
export function shoulderOut({ behind, elev, cross, rot }) {
  const k = Math.sqrt(2 / Math.max(0.02, 1 - Same.sin(cross * RAD))), hold = (x) => Math.max(1, Math.min(N - 3.000001, x)), x = hold(-Same.sin(behind * RAD) * k / step + half), y = hold(-Same.cos(elev * RAD) * k / step + half), z = (rot / 360 - Math.floor(rot / 360)) * turns;
  const i = Math.floor(x), j = Math.floor(y), l = Math.floor(z), a = weights(x - i), b = weights(y - j), c = weights(z - l); let sum = 0;
  for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) { const w = a[p] * b[q], o = ((i + p - 1) * N + j + q - 1) * turns; let m = 0; for (let r = 0; r < 4; r++) m += c[r] * field[o + (l + r + turns - 1) % turns]; sum += w * m; }
  return sum;
}
