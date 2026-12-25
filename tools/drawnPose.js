// The joints as they are DRAWN now, and how far they are from those of a computed pose (tools/plannedTest.js).
import * as THREE from 'three';
import { poseOfRig } from '../src/body/forceView.js';
import { BODIES } from '../src/bodies.js';

const V = (a) => (Array.isArray(a) ? new THREE.Vector3(...a) : new THREE.Vector3(a.x, a.y, a.z));
export const drawnJoints = (c) => poseOfRig(c, BODIES[c.body.key]); // (the format of src/body/mass.js)

const JOINTS = ['sh', 'el', 'wr', 'hip', 'kn', 'an', 'toe'];
// largest distance between the joints (and head) of two poses, mm
export function jointDiff(A, B) {
  let mm = 0, at = '';
  const one = (a, b, name) => { const d = V(a).distanceTo(V(b)) * 1000; if (d > mm) { mm = d; at = name; } };
  for (const k of JOINTS) for (const n of Object.keys(A[k])) one(A[k][n], B[k][n], `${k}.${n}`);
  one(A.head, B.head, 'head');
  return { mm: +mm.toFixed(3), at };
}
