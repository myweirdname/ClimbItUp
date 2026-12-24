// Torso of a character: measured once in the T-pose, and built again for a pose of pelvis and spine. Also the turn between two
// axis frames. Shared by both bodies (stance.js, rigClimber.js, poseRig.js).
import * as THREE from 'three';
import { wp, clavKid } from '../rig.js';
import { IDENT } from '../frame.js';

export const qa = (axis, ang) => new THREE.Quaternion().setFromAxisAngle(axis, ang);
const basis = (F) => new THREE.Matrix4().makeBasis(F.r, F.u, F.f);
// Rotation (world) that brings frame A onto B
export function frameTurn(A, Bf) {
  return new THREE.Quaternion().setFromRotationMatrix(basis(Bf).multiply(basis(A).transpose()));
}

// Measure the torso in the T-pose (once, on load): hip joints relative to the hip bone, the spine chain up to the chest,
// shoulders/neck/head relative to the chest. In the T-pose pelvis and chest axes are the anatomical axes of the body.
// Clavicle (if the model has one): root relative to the chest and direction to the shoulder head (rig.js clavKid), which
// raiseClavicle looks at – so that the plan can predict the shoulder the way pose sets it (rig.js clavShoulder).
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
    clav: B.clav && B.clav.lh && B.clav.rh ? { lh: wp(B.clav.lh).sub(chest), rh: wp(B.clav.rh).sub(chest) } : null,
    clavV: B.clav && B.clav.lh && B.clav.rh
      ? { lh: wp(clavKid(B.clav.lh)).sub(wp(B.clav.lh)).normalize(), rh: wp(clavKid(B.clav.rh)).sub(wp(B.clav.rh)).normalize() } : null,
  };
}

// Body for parameters p with the hip bone at X: axes of pelvis (P) and chest (T), hip and shoulder joints,
// chest, neck, head. The spine rotation is divided equally over the spine bones (the way pose() sets them).
// X and p in the stance frame F (frame.js; the T-pose axes of M = the stance frame), result in the world: the rotation of F comes
// before the pelvis rotation (natural wall: F = IDENT, nothing converted).
export function bodyAt(M, X, p, F = IDENT) {
  const b = bodyLocal(M, X, p);
  if (F.ident) return b;
  b.Q.premultiply(F.q); b.QT.premultiply(F.q);
  for (const A of [b.P, b.T]) for (const k of ['r', 'u', 'f']) F.dirToWorld(A[k], A[k]);
  for (const v of [b.X, b.chest, b.hip.lf, b.hip.rf, b.sh.lh, b.sh.rh, b.neck, b.head]) F.toWorld(v, v);
  if (b.clav) { for (const n of ['lh', 'rh']) { F.toWorld(b.clav[n], b.clav[n]); F.dirToWorld(b.clavV[n], b.clavV[n]); } }
  return b;
}
function bodyLocal(M, X, p) {
  const Q = qa(M.u0, p[3]).multiply(qa(M.f0, p[4])).multiply(qa(M.r0, p[5]));
  const w = M.r0.clone().multiplyScalar(-p[6]).addScaledVector(M.f0, p[7]).addScaledVector(M.u0, p[8]);
  const ang = w.length();
  const Qs = ang > 1e-9 ? qa(w.divideScalar(ang), ang) : new THREE.Quaternion();
  const part = new THREE.Quaternion().slerp(Qs, 1 / M.seg.length);
  const cum = new THREE.Quaternion(), chest = X.clone();
  for (const s of M.seg) { chest.add(s.clone().applyQuaternion(cum).applyQuaternion(Q)); cum.multiply(part); }
  const QT = Q.clone().multiply(Qs);
  const F = (q) => ({ r: M.r0.clone().applyQuaternion(q), u: M.u0.clone().applyQuaternion(q), f: M.f0.clone().applyQuaternion(q) });
  const at = (o, q, from) => from.clone().add(o.clone().applyQuaternion(q));
  return {
    Q, QT, P: F(Q), T: F(QT), X: X.clone(), chest,
    hip: { lf: at(M.hip.lf, Q, X), rf: at(M.hip.rf, Q, X) },
    sh: { lh: at(M.sh.lh, QT, chest), rh: at(M.sh.rh, QT, chest) },
    neck: at(M.neck, QT, chest), head: at(M.head, QT, chest),
    // clavicle (rig.js clavShoulder): root and direction to its child bone
    clav: M.clav ? { lh: at(M.clav.lh, QT, chest), rh: at(M.clav.rh, QT, chest) } : null,
    clavV: M.clav ? { lh: M.clavV.lh.clone().applyQuaternion(QT), rh: M.clavV.rh.clone().applyQuaternion(QT) } : null,
  };
}
