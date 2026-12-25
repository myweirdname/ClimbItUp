// Memory of the kernel: helpers to read and write lists of numbers, the standard functions of the browser, and a heap that only grows (walls).
@external("m", "sin") export declare function sin(x: f64): f64;
@external("m", "cos") export declare function cos(x: f64): f64;
@external("m", "tan") export declare function tan(x: f64): f64;
@external("m", "asin") export declare function asin(x: f64): f64;
@external("m", "acos") export declare function acos(x: f64): f64;
@external("m", "atan2") export declare function atan2(y: f64, x: f64): f64;
@external("m", "exp") export declare function exp(x: f64): f64;
@external("m", "log") export declare function log(x: f64): f64;
@external("m", "pow") export declare function pow(x: f64, y: f64): f64;
@external("m", "hypot") export declare function hypot3(x: f64, y: f64, z: f64): f64;
@external("m", "hypot") export declare function hypot2(x: f64, y: f64): f64;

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
