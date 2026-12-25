// The new body: cloth that is pressed against the wall. The calculation keeps the BODY out of the wall (tunic round the trunk and trousers: thickness.js HULL). What hangs over it (skirt
// of the tunic, flap, belts, pouch, hood) is soft: between body and wall it is pressed flat. That is drawn here: a skin point that would be in the wall is put on its surface (dqs.js).
// It must not hide mistakes, so a point moves at most as far as it is outside the body AT THAT MOMENT (cloth is pressed onto the body, not through it) + REST (dqs.js). While the body is out
// of the wall that is always enough; a body that is really in the wall still shows. Arms, hands, shins and feet are never moved.
//   roomOf(c)            once, after loading: writes the attribute `give` [share, room] of every skin mesh. c = the climber (character, B, thick, data)
//   planesNear(shape, p) the wall round p as planes · bodyOf(P, body) the body of a pose as cones: both for dqs.press
import * as THREE from 'three';
import { HULL } from './thickness.js';
import { hullOf } from './stancePose.js';
import { REST } from './dqs.js';
import { tPose } from './poseRig.js';
import { wp } from './rig.js';

const ROOM = [0.003, 0.001];        // m in front of the wall: skin of the body · cloth, so that the cloth stays on top [chosen for the picture]
const NECK = 0.06;                  // m: radius of the neck, only to tell the hood from the neck [assumption]
const REACH = 0.9;                  // m: blocks of the wall further from the hip bone than this do not touch trunk or thighs
const PLANES = 48;                  // most planes the shader looks at (a wall panel has 6)
const SOFT = /^(Hips|Spine\d*|Neck|Head|HeadTop_End|LeftUpLeg|RightUpLeg)$/;

// Trunk, thighs, head and neck of a pose → { balls: [[x, y, z, r]], cones: [[ball, ball]] }
export function bodyOf(P, body) {
  const H = hullOf(body); if (!H) return null; const balls = P.hull.map((q) => [...q.c, q.r]), cones = H.links.slice(), add = (p, r) => balls.push([...p, r]) - 1;
  for (const n of ['lf', 'rf']) cones.push([H.knee[n], add(P.kn[n], body.thick.thigh[1])]);
  const head = P.shape.filter((q) => q.bone === 4).map((q) => add(q.c, q.r)); head.forEach((i, k) => cones.push([i, head[(k + 1) % head.length]])); cones.push([add(P.neck, NECK), add(P.head, NECK)]); return { balls, cones };
}
function outside(p, { balls, cones }) { // as outsideBody in dqs.js
  let best = Infinity; for (const [i, j] of cones) {
    const a = balls[i], b = balls[j], v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [p[0] - a[0], p[1] - a[1], p[2] - a[2]], l = Math.max(1e-5, Math.hypot(...v)), x = (w[0] * v[0] + w[1] * v[1] + w[2] * v[2]) / l, h = Math.sqrt(Math.max(0, w[0] ** 2 + w[1] ** 2 + w[2] ** 2 - x * x));
    const k = Math.max(-0.99, Math.min(0.99, (b[3] - a[3]) / l)), t = Math.max(0, Math.min(l, x + k * h / Math.sqrt(1 - k * k))); best = Math.min(best, Math.hypot(x - t, h) - a[3] - (b[3] - a[3]) * t / l);
  }
  return best;
}
// The same body in the T-pose of tPose: right = +x, up = +y, front = -z
function bodyAtRest(c) {
  const { data, B } = c, H = hullOf(data), { balls } = HULL[data.key], o = wp(B.hips), at = (q) => [q.x, q.y, q.z], hull = []; for (const [, x, y, z, r, , , , one] of balls) for (const s of x && !one ? [-1, 1] : [1]) hull.push({ c: [o.x + s * x, o.y + y, o.z - z], r });
  const h = wp(B.head), shape = data.shape.filter((q) => q[0] === 4).map(([bone, x, y, z, r]) => ({ bone, c: [h.x + x, h.y + y, h.z - z], r }));
  return H && bodyOf({ hull, shape, kn: { lf: at(wp(B.lf[1])), rf: at(wp(B.rf[1])) }, head: at(h), neck: at(wp(B.neck)) }, data);
}
export function roomOf(c) {
  if (!hullOf(c.data)) return false;
  const back = tPose(c), body = bodyAtRest(c), p = new THREE.Vector3();
  c.character.traverse((m) => {
    if (!m.isSkinnedMesh) return; m.skeleton.update();
    const { position, skinIndex, skinWeight } = m.geometry.attributes, soft = m.skeleton.bones.map((b) => SOFT.test(b.name.replace(/^mixamorig\d*:?/, '').replace(/_\d+$/, ''))), out = new Float32Array(2 * position.count);
    for (let i = 0; i < position.count; i++) {
      let share = 0; for (let j = 0; j < 4; j++) if (soft[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j); if (share < 0.01) continue;
      m.applyBoneTransform(i, p.fromBufferAttribute(position, i)); p.applyMatrix4(m.matrixWorld);
      out[2 * i] = Math.min(1, share); out[2 * i + 1] = ROOM[outside(p.toArray(), body) > REST ? 1 : 0];
    }
    m.geometry.setAttribute('give', new THREE.BufferAttribute(out, 2));
  });
  back(); return true;
}

// → [{ n: [x, y, z, offset], real, last }]: per convex block all its planes; last = the last one of its block. A point is in the block when it is behind all of them; only a real face is a surface
export function planesNear(shape, p) {
  if (!shape.blocks) return [{ n: shape.n ? [shape.n.x, shape.n.y, shape.n.z, shape.n.dot(shape.o)] : [0, 0, 1, 0], real: true, last: true }];
  const near = shape.blocks.map((b) => [b, b.box.distanceToPoint(p)]).filter(([, d]) => d < REACH).sort((a, b) => a[1] - b[1]), out = [];
  for (const [b] of near) { if (out.length + b.faces.length > PLANES) break; b.faces.forEach((f, i) => out.push({ n: [f.n.x, f.n.y, f.n.z, f.off], real: !!f.real, last: i === b.faces.length - 1 })); }
  return out;
}
