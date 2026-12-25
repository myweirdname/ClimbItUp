// Torso of a character, measured once in the T-pose (character.js), and the turn between two axis frames (poseRig.js).
import * as THREE from 'three';
import { wp } from '../rig.js';

const basis = (F) => new THREE.Matrix4().makeBasis(F.r, F.u, F.f);
// Rotation (world) that brings frame A onto B
export function frameTurn(A, Bf) {
  return new THREE.Quaternion().setFromRotationMatrix(basis(Bf).multiply(basis(A).transpose()));
}

// Measure the torso in the T-pose (once, on load): hip joints relative to the hip bone, the spine chain up to the chest,
// shoulders/neck/head relative to the chest. In the T-pose pelvis and chest axes are the anatomical axes of the body.
export function measureTorso(B, an) {
  const hips = wp(B.hips), chest = wp(an.chest), P = an.axes(B.hips);
  const chain = [];
  for (let b = an.chest; b && b !== B.hips; b = b.parent) chain.unshift(b);
  const seg = [];
  let prev = hips;
  for (const b of chain) { const p = wp(b); seg.push(p.clone().sub(prev)); prev = p; }
  return {
    r0: P.r.clone(), u0: P.u.clone(), f0: P.f.clone(), chain, seg,
    hip: { lf: wp(B.lf[0]).sub(hips), rf: wp(B.rf[0]).sub(hips) },
    sh: { lh: wp(B.lh[0]).sub(chest), rh: wp(B.rh[0]).sub(chest) },
    neck: wp(B.neck || B.head).sub(chest), head: wp(B.head).sub(chest),
  };
}
