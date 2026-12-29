// Memory of the kernel: helpers to read and write lists of numbers, a heap that only grows (walls), and the standard functions. Those are compiled in (AssemblyScript's NativeMath, from musl)
// and not asked of the browser: every browser rounds the last digit of sin, exp, … in its own way, and a search that starts from another last digit may end in another pose. The rest of the code uses them too (sameMath.js).
@inline export function sin(x: f64): f64 { return NativeMath.sin(x); }
@inline export function cos(x: f64): f64 { return NativeMath.cos(x); }
@inline export function tan(x: f64): f64 { return NativeMath.tan(x); }
@inline export function asin(x: f64): f64 { return NativeMath.asin(x); }
@inline export function acos(x: f64): f64 { return NativeMath.acos(x); }
@inline export function atan2(y: f64, x: f64): f64 { return NativeMath.atan2(y, x); }
@inline export function exp(x: f64): f64 { return NativeMath.exp(x); }
@inline export function log(x: f64): f64 { return NativeMath.log(x); }
@inline export function pow(x: f64, y: f64): f64 { return NativeMath.pow(x, y); }
@inline export function hypot3(x: f64, y: f64, z: f64): f64 { return Math.sqrt(x * x + y * y + z * z); }
@inline export function hypot2(x: f64, y: f64): f64 { return Math.sqrt(x * x + y * y); }

// number i of the list at p
@inline export function g(p: usize, i: i32): f64 { return load<f64>(p + (<usize>i << 3)); }
@inline export function s(p: usize, i: i32, x: f64): void { store<f64>(p + (<usize>i << 3), x); }

@unmanaged export class V3 { x: f64; y: f64; z: f64; @inline set(x: f64, y: f64, z: f64): V3 { this.x = x; this.y = y; this.z = z; return this; } @inline copy(a: V3): V3 { this.x = a.x; this.y = a.y; this.z = a.z; return this; } }
@inline export function v3(p: usize): V3 { return changetype<V3>(p); }
@inline export function at(p: usize, i: i32): V3 { return changetype<V3>(p + <usize>(24 * i)); } // vector i of a list of vectors
@inline export function dot(a: V3, b: V3): f64 { return a.x * b.x + a.y * b.y + a.z * b.z; }
@inline export function cross(o: V3, a: V3, b: V3): V3 { const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x; return o.set(x, y, z); }
@inline export function sub(o: V3, a: V3, b: V3): V3 { return o.set(a.x - b.x, a.y - b.y, a.z - b.z); }

let top: usize = 0;
export function alloc(bytes: usize): usize { // 16 bytes apart; filled with zeros
  if (!top) top = (__heap_base + 15) & ~15; const p = top; top = (top + bytes + 15) & ~15; const need = <i32>((top + 0xffff) >>> 16) - memory.size(); if (need > 0) memory.grow(max(need, 16)); memory.fill(p, 0, bytes); return p;
}
@inline export function heapTop(): usize { if (!top) top = (__heap_base + 15) & ~15; return top; }
export function release(p: usize): void { top = p; } // everything made after p is gone
export function releaseAll(): void { top = (__heap_base + 15) & ~15; }
