// ONE BODY HAS ONE FLEXIBILITY: how much all joints together ask of the same person. Numbers, sources and why: anatomy.js (LITHE).
//   Every angle beyond what an average woman reaches counts in standard deviations: t = (angle - mean) / SD. together() = √Q, Q = the squared distance from the average person to the nearest one who reaches all of them at
//   once: Σ t², where the same direction left and right goes along and different joints do not. litheSlope() = its slope to one angle.
import { g, s } from "./mem"; import { rotHi, rotLo, behindHi, crossHi, legBounds, HI, LO } from "./angles"; import * as M from "./data"; import { cb, ps } from "./data";
const NT = 11, T = memory.data(8 * 11 * 4), DT = memory.data(8 * 11 * 4), BT = memory.data(8 * 4), H = 1e-4; // T: per limb, DT: slope of Q to T, BT: the back
@inline function over(x: f64, p0: f64, p1: f64): f64 { return Math.max(0, 2 * (x - p0) / (p1 - p0)); } // [mean, mean + 2 SD]
@inline function own(x: f64, i: i32): f64 { return over(x, cb(M.LITHE + 2 * i), cb(M.LITHE + 2 * i + 1)); } // hip flexion, hip extension, knee, plantar flexion, elbow, pronation
const L0 = memory.data(8 * 8), H0 = memory.data(8 * 8);
function ask(n: i32, a: usize, t: usize): void {
  if (n < 2) { const e = g(a, 1); s(t, 0, over(g(a, 3), rotHi(e, 0), rotHi(e, 1))); s(t, 1, over(-g(a, 3), rotLo(e, 0), rotLo(e, 1))); s(t, 2, over(g(a, 0), behindHi(e, 0), behindHi(e, 1))); s(t, 3, over(g(a, 2), crossHi(e, 0), crossHi(e, 1))); s(t, 4, own(g(a, 4), 4)); s(t, 5, own(g(a, 5), 5)); return; }
  legBounds(a, 0); memory.copy(L0, LO, 64); memory.copy(H0, HI, 64); legBounds(a, 1); const kb = cb(M.SLR) * Math.max(0, g(a, 3)), f = g(a, 0);
  s(t, 0, Math.max(own(f, 0), over(f, cb(M.HIP + 4) + kb, cb(M.HIP + 5) + kb))); s(t, 1, own(-f, 1)); for (let k = 1; k < 3; k++) { s(t, 2 * k, over(g(a, k), g(H0, k), g(HI, k))); s(t, 2 * k + 1, over(-g(a, k), g(L0, k), g(LO, k))); }
  s(t, 6, own(g(a, 3), 2)); s(t, 7, own(-g(a, 5), 3)); s(t, 8, over(g(a, 4), g(H0, 4), g(HI, 4))); s(t, 9, over(-g(a, 4), g(L0, 4), g(LO, 4))); s(t, 10, Math.max(over(g(a, 6), cb(M.TILT), cb(M.TILT + 1)), over(-g(a, 6), cb(M.TILT + 2), cb(M.TILT + 3))));
}
@inline function angs(n: i32): usize { return M.PS + (<usize>(M.O_ANG + 9 * n) << 3); }
export function together(): f64 {
  const R = cb(M.LITHE + 12); let q = 0.0; memory.fill(T, 0, 8 * 11 * 4); for (let n = 0; n < 4; n++) if (ps(M.O_HASANG + n) != 0) ask(n, angs(n), T + <usize>(8 * NT * n));
  for (let m = 0; m < 2; m++) for (let k = 0, many = m ? NT : 6; k < many; k++) { // left and right of one direction
    const i = NT * 2 * m + k, j = i + NT, x = g(T, i), y = g(T, j);
    if (Math.min(x, y) <= R * Math.max(x, y)) { const l = x > y; q += l ? x * x : y * y; s(DT, i, l ? 2 * x : 0); s(DT, j, l ? 0 : 2 * y); }
    else { const w = 1 / (1 - R * R); q += w * (x * x + y * y - 2 * R * x * y); s(DT, i, 2 * w * (x - R * y)); s(DT, j, 2 * w * (y - R * x)); }
  }
  const f = ps(M.O_SPINE), S = M.SPINE; for (let k = 0; k < 4; k++) { const x = k === 0 ? f : k === 1 ? -f : Math.abs(ps(M.O_SPINE + k - 1)), t = over(x, cb(S + 2 * k), cb(S + 2 * k + 1)); s(BT, k, t); q += t * t; }
  return Math.sqrt(q);
}
// after together(): slope of √Q (= root) to angle i of limb n, or of the back (n = 4: flexion, |sideways|, |turn|)
const A1 = memory.data(8 * 9), T1 = memory.data(8 * 11), T2 = memory.data(8 * 11);
export function litheSlope(n: i32, i: i32, root: f64): f64 {
  if (n === 4) { const a = M.SPINE; return (i === 0 ? g(BT, 0) * 2 / (cb(a + 1) - cb(a)) - g(BT, 1) * 2 / (cb(a + 3) - cb(a + 2)) : g(BT, i + 1) * 2 / (cb(a + 2 * i + 3) - cb(a + 2 * i + 2))) / root; }
  const a = angs(n), o = <usize>(8 * NT * n), many = n < 2 ? 6 : NT; memory.copy(A1, a, 72); s(A1, i, g(a, i) + H); ask(n, A1, T1); s(A1, i, g(a, i) - H); ask(n, A1, T2);
  let d = 0.0; for (let k = 0; k < many; k++) { const w = g(DT + o, k); if (w != 0) d += w * (g(T1, k) - g(T2, k)); } return d / (2 * H) / (2 * root);
}
