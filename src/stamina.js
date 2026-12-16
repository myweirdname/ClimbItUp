/*
 * Stamina system: how heavily are the arms loaded, and how much stamina does that cost or restore per second?
 *
 * Shared by the game (Climber.updateStamina, with the real centre of mass and its velocity) and the computer climber
 * (beta.js, with the pelvis of the planned pose), so that it knows where to rest. Computation only.
 *
 * Load (armLoad): feet carry part of the weight; hanging on one hand is harder; bad holds (grip)
 * and bent arms cost more; a centre of mass outside the support base (out of balance) and swinging too.
 * Below `restBelow` you recover (resting on a good hold with the feet on), above it you lose stamina.
 */

export const STAMINA = {
  footSupport: [0, 0.65, 0.8], // fraction of the weight that 0 / 1 / 2 feet carry
  oneHand: 1.7,                // hanging on one hand
  bend: 0.5, out: 5, swing: 0.15,
  restBelow: 0.3,              // below this load you recover
  drain: 14, drainBase: 0.3, recover: 25,
  move: { hand: 0.8, foot: 0.2 },
};

// Stamina per second at a given load (negative = loss)
export const staminaRate = (load) => (load > STAMINA.restBelow
  ? -((load - STAMINA.restBelow) * STAMINA.drain + STAMINA.drainBase)
  : (STAMINA.restBelow - load) * STAMINA.recover);

// Load on the arms. feet/hands = number of feet/hands on a hold, grip = average grip of the hand holds
// (holds.js), bend = sum over the hands of how bent the arm is (0 = straight), out = centre of mass outside the support base
// (m), swing = speed of the centre of mass (m/s, at most 2).
export const armLoad = (feet, hands, grip, bend, out, swing = 0) =>
  (1 - STAMINA.footSupport[Math.min(feet, 2)]) * ((hands === 1 ? STAMINA.oneHand : 1) * grip + bend * STAMINA.bend) +
  out * STAMINA.out + swing * STAMINA.swing;
