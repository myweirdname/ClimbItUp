// The four limbs and where each of them touches its hold. Shared by the body and the screen; no game rules.
import { gripWorld } from './holds.js';

export const LIMBS = ['lh', 'rh', 'lf', 'rf'];
export const isHand = (n) => n === 'lh' || n === 'rh';

// Where wrist/ankle goes on this hold (see gripPoint in holds.js: same point as the visible character)
export function contactPoint(hold, name) {
  return gripWorld(hold, isHand(name)); // (world, via the hold frame)
}

// Limbs that are holding a hold now, as contacts { name, pos, hold } (limbs = ClimberState.limbs)
export function contactsOf(limbs) {
  return LIMBS.filter((n) => limbs[n].hold).map((n) => ({ name: n, pos: limbs[n].pos, hold: limbs[n].hold }));
}
