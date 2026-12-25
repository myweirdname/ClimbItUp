// A wall shape (see wallShape.js) whose distances are computed in the kernel (kernel/wall.ts).
//   kernelShape(list, blocks) → { dist, normal, closest, segDist, depth, deepestAt, inKernel }     list = the wall as numbers, blocks = how many blocks (0 = a plane: point and normal)
//   placed(shape) → { w, floor } the wall in the memory of the kernel, for the code that asks everything there (not a number as floor = no crash pad)
import * as THREE from './three.js';
import { K, view, at, far } from './kernel.js';

const MOST = 6; let here = []; // walls that are in the memory (a wall is put there at its first question; too many: all out, and again when asked)
function put(q) {
  if (here.length >= MOST) { K.wallsClear(); for (const o of here) o.w = 0; here = []; }
  const p = K.wallRoom(q.list.length); view().set(q.list, at(p)); q.w = K.wallAdd(p, q.blocks); view(); here.push(q); return q.w;
}
export function kernelShape(list, blocks, floor = NaN, q = { list, blocks, w: 0 }) {
  const W = () => q.w || put(q), out = (o, i) => { const f = view(), k = at(K.ON) + i; return o.set(f[k], f[k + 1], f[k + 2]); };
  const s = {
    inKernel: { q, floor },
    // enough (optional): the caller only wants to know the distance when it is below this; otherwise the answer is some number ≥ enough
    dist: (p, enough = Infinity) => K.wallDist(W(), floor, p.x, p.y, p.z, enough),
    normal(p, o = new THREE.Vector3()) { K.wallNormal(W(), floor, p.x, p.y, p.z); return out(o, 0); },
    closest(p, o = new THREE.Vector3()) { K.wallNormal(W(), floor, p.x, p.y, p.z); return out(o, 3); },
    segDist: (a, b) => K.wallSeg(W(), floor, a.x, a.y, a.z, b.x, b.y, b.z),
  };
  if (blocks) { // (a plane has no depth of its own: wallShape.js)
    s.deepestAt = (a, b, r0, r1) => K.wallDeepest(W(), floor, a.x, a.y, a.z, b.x, b.y, b.z, r0, r1); // where along a-b the cone goes deepest (0..1): for slopes
    s.depth = (a, b, r) => (typeof r === 'number' ? K.wallDepth(W(), floor, a.x, a.y, a.z, b.x, b.y, b.z, r, r) : K.wallDepth(W(), floor, a.x, a.y, a.z, b.x, b.y, b.z, r[0], r[1])); // of a sausage or cone (≥ 0)
  }
  return s;
}
const VA = new THREE.Vector3(), VB = new THREE.Vector3();
function outside(shape) { far.dist = (x, y, z) => shape.dist(VA.set(x, y, z)); far.depth = (a, b, c, d, e, f, r, q) => shape.depth(VA.set(a, b, c), VB.set(d, e, f), [r, q]); return { w: 0, floor: NaN }; } // (a wall that only the page knows: the kernel asks it back)
export const placed = (shape) => (!shape.inKernel ? outside(shape) : { w: shape.inKernel.q.w || put(shape.inKernel.q), floor: shape.inKernel.floor });
export const withPad = (shape, y) => kernelShape(null, shape.inKernel.q.blocks, y, shape.inKernel.q); // the same wall with a crash pad
