/*
 * Krachtsysteem: hoe zwaar hangen de armen, en hoeveel kracht kost of herstelt dat per seconde?
 *
 * Gedeeld door het spel (Climber.updateStamina, met het echte zwaartepunt en zijn snelheid) en de computerklimmer
 * (beta.js, met het bekken van de geplande houding), zodat die weet waar hij moet rusten. Alleen rekenwerk.
 *
 * Belasting (armLoad): voeten dragen een deel van het gewicht; aan één hand hangen is zwaarder; slechte grepen (grip)
 * en gebogen armen kosten meer; een zwaartepunt naast het steunvlak (uit balans) en zwaaien ook.
 * Onder `restBelow` herstel je (rust op een goede greep met de voeten op), erboven verlies je kracht.
 */

export const STAMINA = {
  footSupport: [0, 0.65, 0.8], // deel van het gewicht dat 0 / 1 / 2 voeten dragen
  oneHand: 1.7,                // aan één hand hangen
  bend: 0.5, out: 5, swing: 0.15,
  restBelow: 0.3,              // onder deze belasting herstel je
  drain: 14, drainBase: 0.3, recover: 25,
  move: { hand: 0.8, foot: 0.2 },
};

// Kracht per seconde bij een belasting (negatief = verlies)
export const staminaRate = (load) => (load > STAMINA.restBelow
  ? -((load - STAMINA.restBelow) * STAMINA.drain + STAMINA.drainBase)
  : (STAMINA.restBelow - load) * STAMINA.recover);

// Belasting van de armen. feet/hands = aantal voeten/handen op een greep, grip = gemiddelde grip van de handgrepen
// (holds.js), bend = som over de handen van hoe gebogen de arm is (0 = gestrekt), out = zwaartepunt naast het steunvlak
// (m), swing = snelheid van het zwaartepunt (m/s, hoogstens 2).
export const armLoad = (feet, hands, grip, bend, out, swing = 0) =>
  (1 - STAMINA.footSupport[Math.min(feet, 2)]) * ((hands === 1 ? STAMINA.oneHand : 1) * grip + bend * STAMINA.bend) +
  out * STAMINA.out + swing * STAMINA.swing;
