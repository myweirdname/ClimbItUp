// Soorten grepen: hoe goed je ze kan vasthouden (grip: hoger = zwaarder voor je armen),
// hoe diep ze uit de wand steken en hun kleur op de natuurlijke wand (kleur = soort).
export const HOLD_TYPES = {
  jug:    { color: 0xf28c28, grip: 0.5, depth: 0.065, label: 'jug' },
  edge:   { color: 0x3fbf5f, grip: 1.0, depth: 0.06,  label: 'richel' },
  crimp:  { color: 0x3b7bd8, grip: 1.6, depth: 0.035, label: 'crimp' },
  sloper: { color: 0x9b59b6, grip: 1.3, depth: 0.045, label: 'sloper' },
  top:    { color: 0xffd23f, grip: 0.4, depth: 0.1,   label: 'top' },
};

export const TOP_Y = 12.15;   // hoogte van de topgreep
export const X_LIMIT = 1.75;  // grepen blijven binnen de wand (|x|)
