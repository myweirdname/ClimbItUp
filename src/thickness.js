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
import * as THREE from './three.js';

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

// ---- Shape of torso and head as spheres (step 1; used by stancePose.js / stanceCost.js only: the new body, ?body=new) ----
// One radius per sausage (THICK) has no belly, no width and no top of the head: measured on the real skin, stances found with it were up to
// 7 cm in the wall. These spheres are FITTED to the skin, not chosen: 120 random poses of the spine (within the joint limits), 400 directions;
// the smallest 4th-power mean difference between how far the skin and how far the spheres reach in a direction. Left = right.
// The head: fitted apart, on 106 poses with the neck anywhere in its range (with a straight neck the chin is hidden behind the throat), together with the hood she
// wears over it (its collar on the shoulders not); on 94 found stances the skin is at most 0.9 cm outside these spheres.
// Result: median 0.0–0.7 cm per part, 99 % of the directions within 1.0 cm. Not in it: what hangs loose (belts, pouch, quiver) and the skin that
// moves more than 3 cm relative to its bone (tunic at the top of the legs: covered by the thigh).
// [bone, x, y, z, radius] in metres, relative to that bone along right / up / front of the body; bone 0 = hips, 1, 2 = lower and upper spine bone,
// 3 = chest, 4 = head. x ≠ 0 = also mirrored.
export const SHAPE = {
  'ErikaArcher.glb': [[0, 0.0597, -0.014, -0.0108, 0.134], [0, 0.0253, 0.03, 0.0312, 0.0994], [1, 0.0312, 0.0098, 0.0088, 0.1273], [2, 0.0326, 0.0443, 0.0133, 0.1443],
    [3, 0, 0.0783, -0.0163, 0.1426], [3, 0.0759, 0.0759, -0.0412, 0.1195], [4, 0, 0.0837, 0.09, 0.068], [4, 0, 0.1138, 0.0375, 0.0765], [4, 0, 0.1137, -0.0166, 0.082]],
};

// ---- The shoe as points on its skin (used by stancePose.js / stanceCost.js only: the new body, ?body=new) ----
// Measured on the skin of the model (every vertex that moves with the foot or toe bone, 612 per foot, left and right mirrored: 2 mm apart). Origin = the bone in the ball
// of the foot; [forward along the sole, towards the inner side, up from the sole], metres. pitch = angle (degrees) between the line ankle → ball and the sole. The shoe is
// 28.7 cm long: the tip is 12.4 cm beyond the ball, the inner edge 5.0 cm, the outer edge 6.9 cm, the sole 0.8 cm below the bone.
// points = 24 outermost vertices (the skin is at most 0.7 cm outside their hull, 0.1 cm on average; the shaft of the boot belongs to the shin). front = outline of the sole from the ball
// forward, the part a climber stands on.
export const SHOE = {
  'ErikaArcher.glb': {
    pitch: 37.1,
    points: [[0.124, -0.009, 0.017], [-0.163, 0.005, 0.038], [0.034, -0.069, 0.013], [0.052, 0.049, 0.011], [-0.129, 0.035, -0.005], [-0.132, -0.021, -0.005], [-0.107, -0.039, 0.06], [-0.105, 0.046, 0.039],
      [0.111, 0.02, -0.004], [0.109, 0.022, 0.03], [0.098, -0.039, -0.002], [-0.152, 0.007, -0.006], [0.097, -0.037, 0.032], [-0.154, 0.028, 0.038], [0.035, -0.06, 0.039], [0.049, 0.029, 0.05],
      [-0.153, -0.017, 0.037], [0.089, 0.041, 0.009], [0.034, -0.058, -0.002], [0.07, -0.061, 0.016], [-0.153, 0.03, 0.013], [-0.046, -0.059, 0.015], [-0.132, -0.028, 0.059], [-0.153, -0.017, 0.012]],
    front: [[0, -0.056], [0.069, -0.062], [0.101, -0.038], [0.123, -0.01], [0.114, 0.023], [0.089, 0.041], [0.052, 0.049], [0, 0.045]],
  },
};
