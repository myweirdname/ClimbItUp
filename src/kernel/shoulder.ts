// The shoulder as one measured whole: degrees outside what half of the people reach (explanation: ../shoulder.js, the same numbers; source and measure: tools/shoulderField.js)
import { sin, cos } from "./mem"; import { D } from "./data"; import { early, upTo } from "./tissue";
const HALF = 22, N = 45, TURNS = 36, STEP = 0.1; export const SHOULDER_FIELD = memory.data(45 * 45 * 36); // filled by the page (kernelData.js)
export const REACH = 20.0;
const WA = memory.data(8 * 4), WB = memory.data(8 * 4), WC = memory.data(8 * 4);
@inline function weights(o: usize, t: f64): void { const s = 1 - t; store<f64>(o, s * s * s / 6); store<f64>(o + 8, (3 * t * t * t - 6 * t * t + 4) / 6); store<f64>(o + 16, (3 * s * s * s - 6 * s * s + 4) / 6); store<f64>(o + 24, t * t * t / 6); }
@inline function hold(x: f64): f64 { return Math.max(1, Math.min(<f64>N - 3.000001, x)); }
export function shoulderOut(behind: f64, elev: f64, cross: f64, rot: f64): f64 {
  const k = Math.sqrt(2 / Math.max(0.02, 1 - sin(cross * D))), x = hold(-sin(behind * D) * k / STEP + HALF), y = hold(-cos(elev * D) * k / STEP + HALF), z = (rot / 360 - Math.floor(rot / 360)) * TURNS;
  if (!isFinite(x + y + z)) return NaN;
  const i = <i32>Math.floor(x), j = <i32>Math.floor(y), l = <i32>Math.floor(z); weights(WA, x - i); weights(WB, y - j); weights(WC, z - l); let sum = 0.0;
  const l0 = (l + TURNS - 1) % TURNS, l1 = l % TURNS, l2 = (l + 1) % TURNS, l3 = (l + 2) % TURNS, c0 = load<f64>(WC), c1 = load<f64>(WC + 8), c2 = load<f64>(WC + 16), c3 = load<f64>(WC + 24);
  for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) { const w = load<f64>(WA + (<usize>p << 3)) * load<f64>(WB + (<usize>q << 3)), o = SHOULDER_FIELD + <usize>(((i + p - 1) * N + j + q - 1) * TURNS); let m = 0.0; m += c0 * load<i8>(o + l0); m += c1 * load<i8>(o + l1); m += c2 * load<i8>(o + l2); m += c3 * load<i8>(o + l3); sum += w * m; }
  return sum;
}
// How far on the way from norm (0) to the end (1), as every other end of a range in the cost: stops growing at the end, there is the limit
@inline export function shoulderShare(out: f64): f64 { return early(upTo(out, REACH) + 46, REACH + 46); }
// How much of that is the turn about the arm itself: 1 = outward, -1 = inward, 0 = the direction of the arm is the end. That part loads the muscles that turn the arm, the rest is only an end of the range
const H = 0.05;
export function shoulderTurn(behind: f64, elev: f64, cross: f64, rot: f64): f64 { return Math.max(-1, Math.min(1, (shoulderOut(behind, elev, cross, rot + H) - shoulderOut(behind, elev, cross, rot - H)) / (2 * H))); }
