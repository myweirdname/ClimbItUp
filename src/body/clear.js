/*
 * Knee / elbow clear: one definition for all solvers (pose per stance stance.js, foot variant body/feet.js, planned
 * transition body/transition.js, frame by frame rigClimber.js pose). The same check used to be in four places;
 * a new contact type (e.g. knee deliberately against the wall, knee bar) now only has to change here.
 *
 * A candidate knee/elbow p is clear if:
 *  - knee: p at least KNEE_CLEAR from the wall, thigh (hip joint H → p) not through a hold, shin (p → ankle E) not through
 *    a hold except the own foot hold(s) `own`;
 *  - elbow: p at least ELBOW_CLEAR from the wall and 15 cm from the torso line (hip → neck). In the frame by frame (pose) also:
 *    the middle of upper arm and forearm not through the torso (15 / 14 cm), upper arm and forearm not through a hold (the own
 *    hand hold is allowed) – `arm = { S, W, holds, own }` (shoulder, wrist, holds, own holds).
 * "Not through a hold" = less than HOLD_HIT deep (touching is allowed).
 */
import { penetration } from '../rig.js';
import { segDist } from '../util.js';
import { wall } from '../wallShape.js';
import { DIMS_STD } from '../thickness.js';

export const HOLD_HIT = 0.015; // m: a thigh/shin/arm may touch a hold this deep (also the knee path, body/transition.js)
const TORSO_GAP = 0.15, TORSO_GAP_FARM = 0.14; // m: elbow / middle of upper arm, middle of forearm ↔ torso line

// D = distances of the body (thickness.js deriveDims; RigClimber.dims): knee/elbow to the wall, thicknesses of the sausages
export function clearKnee(H, E, holds, own, D = DIMS_STD) {
  const { knee } = D, { thigh, shin } = D.seg;
  return (p) => wall.dist(p) >= knee && penetration(H, p, thigh, holds).depth < HOLD_HIT &&
    penetration(p, E, shin, holds, own).depth < HOLD_HIT;
}

export function clearElbow(torsoA, torsoB, arm = null, D = DIMS_STD) {
  const { elbow } = D, { upperArm, forearm } = D.seg;
  if (!arm) return (p) => wall.dist(p) >= elbow && segDist(p, torsoA, torsoB) >= TORSO_GAP;
  const { S, W, holds, own } = arm;
  return (p) => wall.dist(p) >= elbow && segDist(p, torsoA, torsoB) >= TORSO_GAP &&
    segDist(S.clone().lerp(p, 0.5), torsoA, torsoB) >= TORSO_GAP && segDist(p.clone().lerp(W, 0.5), torsoA, torsoB) >= TORSO_GAP_FARM &&
    penetration(S, p, upperArm, holds).depth < HOLD_HIT && penetration(p, W, forearm, holds, own).depth < HOLD_HIT;
}
