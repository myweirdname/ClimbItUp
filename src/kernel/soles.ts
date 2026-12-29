// THE SOLE CARRIES (stanceCost.js SHOE_HOLD): the force on a foot in the axes of its own shoe, that turn with the pose. A hold can only push against the sole.
//   P = force towards the toes − friction × force square into the sole: what the friction does not hold hangs on the bent toes: one more joint (row 23, 24 of kernel/forces.ts), moment = arm · P
//   toes bend no further than `bend`: the force stays inside the friction cone of the bent part of the sole: one more limit of the forces per foot, behind those of the holds (IQ, EU, EX, EZ)
// Both follow the turn and the heel of the foot (slopes: soleTurns, used in kernel/poseForces.ts).
import { V3, v3, dot, cross } from "./mem"; import * as M from "./data"; import { psv } from "./data"; import { ZZ, IQ, EU, EX, EZ, FX, FZ, HO } from "./poseForces";
@inline function G(i: i32): f64 { return load<f64>(<usize>i << 3); } @inline function S(i: i32, x: f64): void { store<f64>(<usize>i << 3, x); }
export const TOE = memory.data(24 * 2), INTO = memory.data(24 * 2), DTOE = memory.data(24 * 4), DINTO = memory.data(24 * 4); // per foot: moment of the toes = TOE · force · INTO · force ≥ 0 · their slopes, per foot for the turn and the heel
export let soleRows = 0; const OWNER = memory.data(4 * 2); @inline export function soleOf(k: i32): i32 { return load<i32>(OWNER + (<usize>k << 2)); } // how many limits of the soles there are now, of which foot (0, 1)
@inline function toe(h: i32): V3 { return v3(TOE + <usize>(24 * h)); } @inline function into(h: i32): V3 { return v3(INTO + <usize>(24 * h)); }
@inline function mix(o: V3, a: V3, f: f64, b: V3, k: f64): void { o.set(a.x * f + b.x * k, a.y * f + b.y * k, a.z * f + b.z * k); }
function both(h: i32, so: V3, up: V3, t: V3, i: V3): void { const o = HO + 8 * h, arm = G(o + 1), mu = G(o + 2), c = G(o + 3), q = G(o + 4), wide = G(o + 7); mix(t, so, arm, up, -arm * mu); mix(i, up, wide * c + q, so, wide * q - c); }
// n unknowns, nf force numbers, m limits of the holds; fu = the constant part of the forces. Writes the limits m, m + 1
export function soles(n: i32, nf: i32, m: i32, fu: usize): void {
  soleRows = 0; for (let h = 0; h < 2; h++) {
    const c = <i32>G(HO + 8 * h); if (c < 0) continue; const F = M.O_FOOT + 12 * h, v = into(h), j = 3 * c, r = m + soleRows; both(h, psv(F + 6), psv(F + 9), toe(h), v);
    for (let k = 0; k < n; k++) { const z = ZZ + k * nf + j, x = G(z) * v.x + G(z + 1) * v.y + G(z + 2) * v.z; S(IQ + r * n + k, x); }
    S(EU + r, -(load<f64>(fu + (<usize>j << 3)) * v.x + load<f64>(fu + (<usize>(j + 1) << 3)) * v.y + load<f64>(fu + (<usize>(j + 2) << 3)) * v.z)); S(EX + r, -(G(FX + j) * v.x + G(FX + j + 1) * v.y + G(FX + j + 2) * v.z)); S(EZ + r, -(G(FZ + j) * v.x + G(FZ + j + 1) * v.y + G(FZ + j + 2) * v.z));
    store<i32>(OWNER + (<usize>soleRows << 2), h); soleRows++;
  }
}
// w = the axes about which foot h turns with its two numbers (kernel/slopes.ts FW)
const A1 = v3(memory.data(24)), A2 = v3(memory.data(24));
export function soleTurns(w: usize): void {
  for (let h = 0; h < 2; h++) if (G(HO + 8 * h) >= 0) { const F = M.O_FOOT + 12 * h; for (let t = 0; t < 2; t++) { const x = v3(w + <usize>(48 * h + 24 * t)), o = <usize>(24 * (2 * h + t)); cross(A1, x, psv(F + 6)); cross(A2, x, psv(F + 9)); both(h, A1, A2, v3(DTOE + o), v3(DINTO + o)); } }
}
