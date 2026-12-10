/*
 * Knie / elleboog vrij: één definitie voor alle oplossers (houding per stand stance.js, voetstand body/feet.js, geplande
 * overgang body/transition.js, beeld per beeld rigClimber.js pose). Vroeger stond dezelfde controle op vier plaatsen;
 * een nieuwe contactsoort (bv. knie bewust tegen de wand, knee bar) hoeft nu maar hier te veranderen.
 *
 * Een kandidaat-knie/elleboog p is vrij als:
 *  - knie: p minstens KNEE_CLEAR van de wand, dij (heupgewricht H → p) niet door een greep, scheen (p → enkel E) niet door
 *    een greep behalve de eigen voetgreep(en) `own`;
 *  - elleboog: p minstens ELBOW_CLEAR van de wand en 15 cm van de romplijn (heup → nek). In het beeld per beeld (pose) ook:
 *    het midden van bovenarm en onderarm niet door de romp (15 / 14 cm), bovenarm en onderarm niet door een greep (de eigen
 *    handgreep mag) – `arm = { S, W, holds, own }` (schouder, pols, grepen, eigen grepen).
 * "Niet door een greep" = minder dan HOLD_HIT diep (raken mag).
 */
import { penetration, SEG_R } from '../rig.js';
import { segDist } from '../util.js';
import { wall, KNEE_CLEAR, ELBOW_CLEAR } from '../wallShape.js';

const HOLD_HIT = 0.015; // m: zo diep mag een dij/scheen/arm een greep raken
const TORSO_GAP = 0.15, TORSO_GAP_FARM = 0.14; // m: elleboog / midden bovenarm, midden onderarm ↔ romplijn

export function clearKnee(H, E, holds, own) {
  return (p) => wall.dist(p) >= KNEE_CLEAR && penetration(H, p, SEG_R.dij, holds).depth < HOLD_HIT &&
    penetration(p, E, SEG_R.scheen, holds, own).depth < HOLD_HIT;
}

export function clearElbow(torsoA, torsoB, arm = null) {
  if (!arm) return (p) => wall.dist(p) >= ELBOW_CLEAR && segDist(p, torsoA, torsoB) >= TORSO_GAP;
  const { S, W, holds, own } = arm;
  return (p) => wall.dist(p) >= ELBOW_CLEAR && segDist(p, torsoA, torsoB) >= TORSO_GAP &&
    segDist(S.clone().lerp(p, 0.5), torsoA, torsoB) >= TORSO_GAP && segDist(p.clone().lerp(W, 0.5), torsoA, torsoB) >= TORSO_GAP_FARM &&
    penetration(S, p, SEG_R.bovenarm, holds).depth < HOLD_HIT && penetration(p, W, SEG_R.onderarm, holds, own).depth < HOLD_HIT;
}
