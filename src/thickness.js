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

// ---- The skin of trunk and hips for the WALL and the holds (stancePose.js / stanceCost.js only: the new body) ----
// SHAPE above moves with one bone per sphere and was measured with a bent spine only; the skin round the hips goes along with the legs too. So measured on the DRAWN skin (dqs.js:
// part linear, part dual quaternions) in stances, it was up to 4 cm outside. Here the spheres are joined by cones and a centre may move with TWO bones, like the skin itself:
// centre = (1 - share) * (place according to bone a) + share * (place according to bone b). Method: animated sphere-meshes (Thiery, Guy, Boubekeur, Eisemann 2016, ACM TOG 35, 30);
// collision with skinned centres: Kavan & Zara 2005 (Computer Graphics Forum 24, 363-372).
// FITTED, not chosen: to 798 vertices in 399 poses (139 found stances, 260 random poses within the joint limits). In 300 other random poses the skin is at most 1.1 cm outside, half of them less
// than 0.6 cm (SHAPE and the former thigh: 4.4 and 2.0). Breast + sternum and thigh + low thigh were fitted once more on their own part alone, so that the shape is not thicker than the skin there. In it: tunic round the trunk and trousers, the innermost layer of the model. Not in it: what hangs over that
// (skirt of the tunic, flap, belts, pouch, hood): that is soft, cloth.js presses it against the wall in the drawing. The quiver is hard: two spheres of its own (185 vertices, 0.02 cm outside).
// balls: [name, x, y, z, radius, bone a, bone b, share of b]: metres in the T-pose from the hip bone, along right / up / front; x not 0 = also mirrored; bone 0 = hips, 1-3 = spine, 'leg' = own thigh; 'one' = not mirrored.
// links = joined pairs (each on its own side), across = joined left to right, knee = the ball from which the thigh runs to the knee. thigh = direction of the thigh in the T-pose.
export const HULL = {
  'ErikaArcher.glb': {
    balls: [['hips', 0.0, 0.0677, -0.0106, 0.158, 0, 0, 0], ['buttock', 0.0729, -0.1083, -0.0501, 0.1029, 0, 'leg', 0.335],
      ['groin', 0.0863, -0.104, 0.01, 0.1065, 0, 'leg', 0.282], ['thigh', 0.093, -0.3288, 0.0058, 0.1095, 'leg', 'leg', 0],
      ['waist', 0.0188, 0.1853, 0.0047, 0.1312, 0, 1, 0.678], ['breast', 0.0727, 0.2988, 0.079, 0.0654, 2, 3, 0.375],
      ['back', 0.0602, 0.2653, -0.0285, 0.115, 2, 2, 0], ['shoulders', 0.0668, 0.3364, -0.0498, 0.1453, 3, 3, 0],
      ['collar', 0.0993, 0.3007, 0.0126, 0.0395, 3, 3, 0], ['sternum', 0.0, 0.2652, 0.0014, 0.1235, 2, 3, 0.599],
      ['low thigh', 0.0745, -0.4478, -0.0214, 0.0855, 'leg', 'leg', 0], ['quiver low', -0.0213, 0.1481, -0.2012, 0.0383, 3, 3, 0, 'one'],
      ['quiver top', 0.1664, 0.6245, -0.2304, 0.0656, 3, 3, 0, 'one']],
    links: [[0, 4], [0, 2], [1, 2], [0, 1], [1, 3], [2, 3], [4, 5], [4, 6], [5, 6], [6, 7], [5, 8], [7, 8], [5, 9], [7, 9], [8, 9], [3, 10], [11, 12]], across: [1, 2, 4, 6, 7], knee: 10, thigh: [0, -0.99986, 0.01698],
  },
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

// The skin of the same shoe BETWEEN those 24 points: with these points added the skin is nowhere more than 0.6 mm outside (below 6 cm; higher up is the shaft), with the 24 alone up to
// 7 mm at the tip and 16 mm at the back. Found on the drawn skin: always the outermost vertex where the most is missing. They count for every foot
// (stancePose.js pointsOf) since cost step1-5.5. Not a part of SHOE: the name of a situation is made from that.
export const SHOE_SKIN = {
  'ErikaArcher.glb': [
    [-0.153, 0.009, 0.06], [0.036, -0.04, 0.053], [0.116, -0.01, 0.035], [0.102, -0.044, 0.018], [-0.131, 0.044, 0.014], [-0.044, -0.057, 0.045], [-0.147, 0.028, -0.004], [-0.148, -0.013, -0.004],
    [0.011, 0.045, 0.038], [-0.133, -0.031, 0.013], [-0.132, 0.042, 0.039], [0.1, 0.015, 0.041], [0.05, 0.044, 0.032], [0.115, 0.021, 0.015], [-0.161, 0.006, 0.013], [0.116, -0.01, 0.003],
    [0.067, -0.055, 0.033], [-0.044, -0.047, -0.003], [0.102, -0.008, 0.042], [0.084, 0.035, 0.031], [-0.146, -0.011, 0.058], [-0.005, -0.067, 0.015], [0.09, -0.032, 0.04], [-0.106, 0.004, -0.008],
    [-0.003, -0.061, 0.043], [-0.108, -0.042, 0.038], [0.047, 0.027, 0.052], [0.071, -0.052, 0.0], [-0.105, 0.038, -0.005], [0.069, -0.063, 0.015], [-0.132, -0.032, 0.038], [0.096, -0.04, 0.033],
    [-0.003, -0.056, -0.002], [-0.108, -0.041, 0.013], [-0.133, -0.028, 0.06], [0.109, 0.019, 0.033], [0.123, -0.011, 0.019], [-0.152, -0.019, 0.037], [0.05, 0.034, -0.001], [-0.155, 0.028, 0.039],
    [-0.164, 0.005, 0.039], [0.034, -0.069, 0.015], [-0.107, -0.029, -0.005], [-0.101, 0.045, 0.04], [-0.13, 0.006, -0.008], [0.034, -0.061, 0.038], [-0.154, -0.017, 0.037], [-0.13, -0.022, -0.005],
    [-0.106, 0.046, 0.039], [0.089, 0.03, -0.0]],
};
