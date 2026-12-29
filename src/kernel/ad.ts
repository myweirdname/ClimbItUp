// Numbers with 9 slopes (forward differentiation), as poseSlopes.js had them. A number = 10 places: value, then the slopes; a vector = 3 of those. Slopes 1-3: vector root → end of the limb, 4: swivel,
// 5-7: turn of the torso about the axes of the world, 8 and 9: the two numbers of the foot (8 also: the hand about its hold).
import { g, s, v3, V3, sin, cos, asin, acos, atan2 as arc } from "./mem";
import { D } from "./data";
const POOL = memory.data(240 * 256, 16); let used: usize = 0;
export function reset(): void { used = 0; }
@inline export function vec(): usize { const p = POOL + used; used += 240; return p; }
@inline export function none(): usize { const p = vec(); memory.fill(p, 0, 80); return p; }
@inline export function val(a: usize): f64 { return load<f64>(a); }
@inline export function vx(a: usize): f64 { return load<f64>(a); } @inline export function vy(a: usize): f64 { return load<f64>(a, 80); } @inline export function vz(a: usize): f64 { return load<f64>(a, 160); }
export function fixed(x: f64, y: f64, z: f64): usize { const o = vec(); memory.fill(o, 0, 240); store<f64>(o, x); store<f64>(o, y, 80); store<f64>(o, z, 160); return o; }
@inline export function still(a: V3): usize { return fixed(a.x, a.y, a.z); }
export function turning(x: f64, y: f64, z: f64): usize { const o = fixed(x, y, z); s(o, 15, -z); s(o, 25, y); s(o, 6, z); s(o, 26, -x); s(o, 7, -y); s(o, 17, x); return o; }
export function spun(x: f64, y: f64, z: f64, w1: V3, w2: V3): usize { const o = fixed(x, y, z); s(o, 8, w1.y * z - w1.z * y); s(o, 18, w1.z * x - w1.x * z); s(o, 28, w1.x * y - w1.y * x); s(o, 9, w2.y * z - w2.z * y); s(o, 19, w2.z * x - w2.x * z); s(o, 29, w2.x * y - w2.y * x); return o; }
export function vdot(a: usize, b: usize): usize {
  const o = vec(), a0 = vx(a), a1 = vy(a), a2 = vz(a), b0 = vx(b), b1 = vy(b), b2 = vz(b);
  if (ASC_FEATURE_SIMD) { const A0 = f64x2.splat(a0), A1 = f64x2.splat(a1), A2 = f64x2.splat(a2), B0 = f64x2.splat(b0), B1 = f64x2.splat(b1), B2 = f64x2.splat(b2);
    for (let k: usize = 0; k < 80; k += 16) v128.store(o + k, f64x2.add(f64x2.add(f64x2.add(f64x2.add(f64x2.add(f64x2.mul(v128.load(a + k), B0), f64x2.mul(A0, v128.load(b + k))), f64x2.mul(v128.load(a + k, 80), B1)), f64x2.mul(A1, v128.load(b + k, 80))), f64x2.mul(v128.load(a + k, 160), B2)), f64x2.mul(A2, v128.load(b + k, 160)))); }
  else for (let k: usize = 8; k < 80; k += 8) store<f64>(o + k, load<f64>(a + k) * b0 + a0 * load<f64>(b + k) + load<f64>(a + k, 80) * b1 + a1 * load<f64>(b + k, 80) + load<f64>(a + k, 160) * b2 + a2 * load<f64>(b + k, 160));
  store<f64>(o, a0 * b0 + a1 * b1 + a2 * b2); return o;
}
@inline function part(o: usize, ap: usize, aq: usize, bp: usize, bq: usize): void { // a[p]·b[q] − a[q]·b[p]
  const p = load<f64>(ap), q = load<f64>(aq), x = load<f64>(bp), y = load<f64>(bq);
  if (ASC_FEATURE_SIMD) { const P = f64x2.splat(p), Q = f64x2.splat(q), X = f64x2.splat(x), Y = f64x2.splat(y); for (let k: usize = 0; k < 80; k += 16) v128.store(o + k, f64x2.sub(f64x2.sub(f64x2.add(f64x2.mul(v128.load(ap + k), Y), f64x2.mul(P, v128.load(bq + k))), f64x2.mul(v128.load(aq + k), X)), f64x2.mul(Q, v128.load(bp + k)))); }
  else for (let k: usize = 8; k < 80; k += 8) store<f64>(o + k, load<f64>(ap + k) * y + p * load<f64>(bq + k) - load<f64>(aq + k) * x - q * load<f64>(bp + k));
  store<f64>(o, p * y - q * x);
}
export function vcross(a: usize, b: usize): usize { const o = vec(); part(o, a + 80, a + 160, b + 80, b + 160); part(o + 80, a + 160, a, b + 160, b); part(o + 160, a, a + 80, b, b + 80); return o; }
export function vmul(a: usize, t: usize): usize { // vector × number
  const o = vec(), t0 = val(t); for (let r: usize = 0; r < 240; r += 80) { const x = load<f64>(a + r); if (ASC_FEATURE_SIMD) { const T = f64x2.splat(t0), X = f64x2.splat(x); for (let k: usize = 0; k < 80; k += 16) v128.store(o + r + k, f64x2.add(f64x2.mul(v128.load(a + r + k), T), f64x2.mul(X, v128.load(t + k)))); } else for (let k: usize = 8; k < 80; k += 8) store<f64>(o + r + k, load<f64>(a + r + k) * t0 + x * load<f64>(t + k)); store<f64>(o + r, x * t0); } return o;
}
export function mix2(a: usize, t: usize, b: usize, u: usize): usize { // a·t + b·u
  const o = vec(), t0 = val(t), u0 = val(u); for (let r: usize = 0; r < 240; r += 80) { const x = load<f64>(a + r), y = load<f64>(b + r);
    if (ASC_FEATURE_SIMD) { const T = f64x2.splat(t0), U = f64x2.splat(u0), X = f64x2.splat(x), Y = f64x2.splat(y); for (let k: usize = 0; k < 80; k += 16) v128.store(o + r + k, f64x2.add(f64x2.add(f64x2.add(f64x2.mul(v128.load(a + r + k), T), f64x2.mul(X, v128.load(t + k))), f64x2.mul(v128.load(b + r + k), U)), f64x2.mul(Y, v128.load(u + k)))); }
    else for (let k: usize = 8; k < 80; k += 8) store<f64>(o + r + k, load<f64>(a + r + k) * t0 + x * load<f64>(t + k) + load<f64>(b + r + k) * u0 + y * load<f64>(u + k)); store<f64>(o + r, x * t0 + y * u0); } return o;
}
export function vadd(a: usize, b: usize, f: f64 = 1): usize { const o = vec(); if (ASC_FEATURE_SIMD) { const F = f64x2.splat(f); for (let k: usize = 0; k < 240; k += 16) v128.store(o + k, f64x2.add(v128.load(a + k), f64x2.mul(F, v128.load(b + k)))); } else for (let k: usize = 0; k < 240; k += 8) store<f64>(o + k, load<f64>(a + k) + f * load<f64>(b + k)); return o; }
export function nadd(a: usize, b: usize, f: f64 = 1): usize { const o = vec(); for (let k: usize = 0; k < 80; k += 8) store<f64>(o + k, load<f64>(a + k) + f * load<f64>(b + k)); return o; } // a + f · b, two numbers
@inline function timesOf(a: usize, f: f64, bytes: usize): usize { const o = vec(); if (ASC_FEATURE_SIMD) { const F = f64x2.splat(f); for (let k: usize = 0; k < bytes; k += 16) v128.store(o + k, f64x2.mul(v128.load(a + k), F)); } else for (let k: usize = 0; k < bytes; k += 8) store<f64>(o + k, load<f64>(a + k) * f); return o; }
export function times(a: usize, f: f64): usize { return timesOf(a, f, 240); } // a vector
export function ntimes(a: usize, f: f64): usize { return timesOf(a, f, 80); } // a number
export function vnorm(a: usize): usize {
  const o = vec(), a0 = vx(a), a1 = vy(a), a2 = vz(a), l = Math.sqrt(a0 * a0 + a1 * a1 + a2 * a2), i = l > 1e-12 ? 1 / l : 0, x = a0 * i, y = a1 * i, z = a2 * i;
  if (ASC_FEATURE_SIMD) { const X = f64x2.splat(x), Y = f64x2.splat(y), Z = f64x2.splat(z), I = f64x2.splat(i); for (let k: usize = 0; k < 80; k += 16) { const p = v128.load(a + k), q = v128.load(a + k, 80), r = v128.load(a + k, 160), d = f64x2.add(f64x2.add(f64x2.mul(p, X), f64x2.mul(q, Y)), f64x2.mul(r, Z)); v128.store(o + k, f64x2.mul(f64x2.sub(p, f64x2.mul(X, d)), I)); v128.store(o + k, f64x2.mul(f64x2.sub(q, f64x2.mul(Y, d)), I), 80); v128.store(o + k, f64x2.mul(f64x2.sub(r, f64x2.mul(Z, d)), I), 160); } }
  else for (let k: usize = 8; k < 80; k += 8) { const p = load<f64>(a + k), q = load<f64>(a + k, 80), r = load<f64>(a + k, 160), d = p * x + q * y + r * z; store<f64>(o + k, (p - x * d) * i); store<f64>(o + k, (q - y * d) * i, 80); store<f64>(o + k, (r - z * d) * i, 160); }
  store<f64>(o, x); store<f64>(o, y, 80); store<f64>(o, z, 160); return o;
}
export function fn(a: usize, value: f64, der: f64): usize { const o = timesOf(a, der, 80); store<f64>(o, value); return o; } // a function of one number (der · a = a · der, also to the bit)
export function nmul(a: usize, b: usize): usize { const o = vec(), a0 = val(a), b0 = val(b); if (ASC_FEATURE_SIMD) { const A = f64x2.splat(a0), B = f64x2.splat(b0); for (let k: usize = 0; k < 80; k += 16) v128.store(o + k, f64x2.add(f64x2.mul(v128.load(a + k), B), f64x2.mul(A, v128.load(b + k)))); } else for (let k: usize = 8; k < 80; k += 8) store<f64>(o + k, load<f64>(a + k) * b0 + a0 * load<f64>(b + k)); store<f64>(o, a0 * b0); return o; }
export function atan2(y: usize, x: usize): usize { const o = vec(), x0 = val(x), y0 = val(y), r = 1 / Math.max(1e-300, x0 * x0 + y0 * y0) / D; if (ASC_FEATURE_SIMD) { const X = f64x2.splat(x0), Y = f64x2.splat(y0), R = f64x2.splat(r); for (let k: usize = 0; k < 80; k += 16) v128.store(o + k, f64x2.mul(f64x2.sub(f64x2.mul(X, v128.load(y + k)), f64x2.mul(Y, v128.load(x + k))), R)); } else for (let k: usize = 8; k < 80; k += 8) store<f64>(o + k, (x0 * load<f64>(y + k) - y0 * load<f64>(x + k)) * r); store<f64>(o, arc(y0, x0) / D); return o; }
@inline export function cl(x: f64): f64 { return Math.max(-1, Math.min(1, x)); }
@inline export function root(x: f64): f64 { return Math.sqrt(Math.max(1e-14, 1 - x * x)); }
export function vasin(a: usize): usize { const x = val(a); return fn(a, asin(cl(x)) / D, 1 / root(x) / D); }
export function vacos(a: usize): usize { const x = val(a); return fn(a, acos(cl(x)) / D, -1 / root(x) / D); }
export function perp(v: usize, a: usize): usize { return vnorm(vadd(v, vmul(a, vdot(v, a)), -1)); } // the part of v square to the unit vector a
export function carry(v: usize, a: usize, b: usize): usize { // v along with the smallest turn that brings a onto b
  const k = vcross(a, b), c = vdot(a, b), kv = vdot(k, v), f = vec(), i = 1 / (1 + val(c)), f0 = val(kv) * i;
  if (ASC_FEATURE_SIMD) { const F0 = f64x2.splat(f0), I = f64x2.splat(i); for (let q: usize = 0; q < 80; q += 16) v128.store(f + q, f64x2.mul(f64x2.sub(v128.load(kv + q), f64x2.mul(F0, v128.load(c + q))), I)); } else for (let q: usize = 8; q < 80; q += 8) store<f64>(f + q, (load<f64>(kv + q) - f0 * load<f64>(c + q)) * i);
  store<f64>(f, f0); return vadd(vadd(vmul(v, c), vcross(k, v)), vmul(k, f));
}
@inline export function vlen(q: usize): f64 { return Math.sqrt(vx(q) * vx(q) + vy(q) * vy(q) + vz(q) * vz(q)); }
