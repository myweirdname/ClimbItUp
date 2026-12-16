// Thicknesses of the body per character, measured from the model itself (step "thicknesses", 2026-12-14).
//
// The body collides as "sausages": a line segment between two bones + a thickness (rig.js bodySegments). That thickness was one fixed
// table for everyone; now we measure them per character on load, in the T-pose:
//  - every skin vertex belongs to the bone with the most weight (skin weights); the bones of a sausage are in PART_SEGS;
//  - distance from the skin vertex to the segment of that sausage (in the T-pose, in metres);
//  - thickness = a high percentile of those distances (PCT: not the maximum, because of clothing folds and stray points).
// Arms and legs are CONES (decision 2026-12-14, "as real as possible for the chosen character"): thick at shoulder,
// hip and calf, thin at wrist, knee and ankle. One radius per sausage could not do that: the thick side at the ankle (which the
// foot hold keeps fixed at ±9 cm from the wall) was always in the wall. A cone sausage = two spheres (radius r0 at the start, r1
// at the end) + everything in between; see wallShape.depth and rig.penetration.
// Clothing and hair COUNT as thickness: the visible model is the body (decision 2026-12-14; the models have
// no body under the clothing; "clothing as a soft layer" = later).
// skinSamples returns the raw points (for tools/thickDiag.js: check the image per sausage), measureThickness the thicknesses.
import * as THREE from 'three';

// sausage → [bones whose skin vertices count, start and end bone of the segment]
// (Megan has duplicate bones: Spine1_1 etc. count via the name without _n)
export const PART_SEGS = {
  torso: { bones: ['Hips', 'Spine', 'Spine1'], seg: ['Hips', 'Spine2'] },
  chest: { bones: ['Spine2', 'Neck'], seg: ['Spine2', 'Neck'] },
  head: { bones: ['Head', 'HeadTop_End'], seg: ['Head', 'Head'] },
  upperArm: { bones: ['Arm'], seg: ['Arm', 'ForeArm'], side: true },
  forearm: { bones: ['ForeArm'], seg: ['ForeArm', 'Hand'], side: true },
  thigh: { bones: ['UpLeg'], seg: ['UpLeg', 'Leg'], side: true },
  shin: { bones: ['Leg'], seg: ['Leg', 'Foot'], side: true },
  foot: { bones: ['Foot', 'ToeBase', 'Toe_End'], seg: ['Foot', 'ToeBase'], side: true },
};
export const PART_NAMES = Object.keys(PART_SEGS);

const base = (name) => name.replace(/^mixamorig/, '').replace(/_\d+$/, '');
const _p = new THREE.Vector3(), _c = new THREE.Vector3(), _ab = new THREE.Vector3();

// Raw skin vertices per sausage: [{ d (m), front (point on the front or side of the segment, not behind), mesh, p }]
export function skinSamples(character, B, { keep = false } = {}) {
  character.updateMatrixWorld(true);
  const bone = (n) => character.getObjectByName('mixamorig' + n);
  const fwd = new THREE.Vector3(0, 0, -1); // T-pose: the character faces the wall (−z)
  const segs = {};
  for (const [k, P] of Object.entries(PART_SEGS)) {
    const sides = P.side ? ['Left', 'Right'] : [''];
    segs[k] = sides.map((s) => {
      const a = bone(s + P.seg[0]), b = bone(s + P.seg[1]);
      return { side: s, a: a.getWorldPosition(new THREE.Vector3()), b: b.getWorldPosition(new THREE.Vector3()) };
    });
  }
  const partOf = new Map(); // bone object → [sausage, side]
  character.traverse((o) => {
    if (!o.isBone) return;
    const n = base(o.name), side = n.startsWith('Left') ? 'Left' : n.startsWith('Right') ? 'Right' : '';
    const bare = side ? n.slice(side.length) : n;
    for (const [k, P] of Object.entries(PART_SEGS)) if (P.bones.includes(bare) && !!P.side === !!side) partOf.set(o, [k, side]);
  });
  const out = Object.fromEntries(PART_NAMES.map((k) => [k, []]));
  character.traverse((m) => {
    if (!m.isSkinnedMesh || !m.visible) return;
    const pos = m.geometry.attributes.position, si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
    for (let i = 0; i < pos.count; i++) {
      let best = 0, bw = -1;
      for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (w > bw) { bw = w; best = si.getComponent(i, j); } }
      const hit = partOf.get(m.skeleton.bones[best]);
      if (!hit) continue;
      const [k, side] = hit;
      const S = segs[k].find((s) => s.side === side);
      m.getVertexPosition(i, _p).applyMatrix4(m.matrixWorld);
      _ab.subVectors(S.b, S.a);
      const L2 = _ab.lengthSq(), t = L2 > 0 ? Math.max(0, Math.min(1, _c.subVectors(_p, S.a).dot(_ab) / L2)) : 0;
      _c.copy(S.a).addScaledVector(_ab, t);
      const r = _p.clone().sub(_c);
      // direction around the segment: front (towards the wall), sideways (outward for arms/legs, right for the torso)
      const out1 = side === 'Left' ? -1 : 1;
      out[k].push({ d: r.length(), front: r.dot(fwd) >= 0, f: r.dot(fwd), s: r.x * out1, u: r.y, t, mesh: m.name, p: keep ? _p.clone() : null });
    }
  });
  return out;
}

// Thickness per sausage (m), choice after the images in the note "diktes-klaar" (2026-12-14):
//  - arms and legs rotate about their axis → distance ALL AROUND, as a cone: r0 = skin vertices in the first quarter of the segment,
//    r1 = in the last quarter (only points WITHIN the segment: what lies beyond an end – shoulder head, buttock – is length
//    or belongs to the next piece). Gives [r0, r1];
//  - torso, chest and head are flat (wide and shallow) and face the wall → one radius = depth to the FRONT (component towards
//    the wall of the skin vertices on the front, also beyond the ends: there the sausage is a sphere). The hip width and what hangs on the
//    back (hood, quiver) does not touch the wall as long as the body faces it. (Turned in, the side touches: a round sausage
//    cannot do that – known, as before.)
//  - foot: measured but NOT used (see deriveDims): a foot is wide and flat with the toes beyond the toe bone; as a sausage
//    around ankle → ball it comes out at 5–10 cm (width, sole) instead of the height of the forefoot. Gets a real shape in step b.
export const PCT = 0.9;
export const FRONT_PARTS = ['torso', 'chest', 'head'];
export const CONE_PARTS = ['upperArm', 'forearm', 'thigh', 'shin', 'foot'];
const END = 0.25; // "end" of a cone = the outermost quarter of the segment
const pctOf = (vals, pct) => {
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  return Math.round(1e3 * vals[Math.min(vals.length - 1, Math.floor(pct * vals.length))]) / 1e3; // to 1 mm
};
export function measureThickness(character, B, pct = PCT) {
  const S = skinSamples(character, B);
  const out = {};
  for (const [k, s] of Object.entries(S)) {
    if (FRONT_PARTS.includes(k)) out[k] = pctOf(s.filter((x) => x.f > 0).map((x) => x.f), pct);
    else out[k] = [pctOf(s.filter((x) => x.t > 0 && x.t < END).map((x) => x.d), pct), pctOf(s.filter((x) => x.t > 1 - END && x.t < 1).map((x) => x.d), pct)];
  }
  return out;
}

// The former fixed thicknesses (the same for everyone, one radius per sausage): kept for the stick figure, the rules without
// a character and the foot. (A number r = a sausage with radius r everywhere; a pair [r0, r1] = cone.)
export const STD = { torso: 0.12, chest: 0.11, head: 0.1, upperArm: 0.05, forearm: 0.04, thigh: 0.075, shin: 0.055, foot: 0.04 };
// radius at the start / end of a sausage (number or [r0, r1])
export const r0 = (r) => (typeof r === 'number' ? r : r[0]);
export const r1 = (r) => (typeof r === 'number' ? r : r[1]);
// Margins on top of the thickness: exactly the difference there used to be between the fixed distances and the fixed thicknesses (no new
// numbers). A point where two sausages meet (chest bone Spine2, knee, elbow) has the thickness of the thicker of the two
// (for cones: their ends there).
//  - torso/chest/head to the wall (formerly B.body in rig.js and MIN_Z in stance.js): hip 0.2 = torso 0.12 + 0.08; chest 0.2 =
//    max(torso, chest) 0.12 + 0.08; head 0.16 = head 0.1 + 0.06;
//  - knee 0.1 = max(thigh, shin) 0.075 + 0.025; elbow 0.07 = max(upper arm, forearm) 0.05 + 0.02 (wallShape KNEE/ELBOW_CLEAR);
//  - toes 0.045 = foot 0.04 + 0.005 (feet.js TOE_CLEAR).
export const MARGIN = { hips: 0.08, chest: 0.08, head: 0.06, knee: 0.025, elbow: 0.02, toe: 0.005 };

// All distances of one body from its thicknesses t (without t: STD). Foot: always STD (see above).
export function deriveDims(t = STD) {
  const seg = { ...STD, ...t, foot: STD.foot };
  return {
    seg,
    limb: { arm: [seg.upperArm, seg.forearm], leg: [seg.thigh, seg.shin] },
    minZ: { hips: seg.torso + MARGIN.hips, chest: Math.max(seg.torso, seg.chest) + MARGIN.chest, head: seg.head + MARGIN.head },
    knee: Math.max(r1(seg.thigh), r0(seg.shin)) + MARGIN.knee,
    elbow: Math.max(r1(seg.upperArm), r0(seg.forearm)) + MARGIN.elbow,
    toe: seg.foot + MARGIN.toe,
  };
}
export const DIMS_STD = deriveDims(STD);
