// Lichaamsmaten van alle personages, gemeten in T-pose met RigClimber.measureBody()
// (schoudergewricht en heupgewricht t.o.v. het heupbot, arm- en beenlengte in meter).
// De wandcontrole gebruikt ze om te garanderen dat élk personage de top kan halen, nog vóór
// het personage geladen is. RigClimber waarschuwt in de console als een model niet meer overeenkomt.
import * as THREE from 'three';

const body = (sx, sy, hx, hy, arm, leg) => ({
  off: {
    lh: new THREE.Vector3(-sx, sy, 0), rh: new THREE.Vector3(sx, sy, 0),
    lf: new THREE.Vector3(-hx, hy, 0), rf: new THREE.Vector3(hx, hy, 0),
  },
  len: { lh: arm, rh: arm, lf: leg, rf: leg },
});

export const BODIES = {
  'Megan.glb':       body(0.156, 0.402, 0.089, -0.05, 0.5, 0.857),
  'Sophie.glb':      body(0.18, 0.439, 0.103, -0.055, 0.469, 0.805),
  'ErikaArcher.glb': body(0.152, 0.398, 0.082, -0.068, 0.562, 0.889),
  'Ninja.glb':       body(0.205, 0.473, 0.093, -0.061, 0.519, 0.761),
  'Amy.glb':         body(0.128, 0.363, 0.076, -0.048, 0.389, 0.571),
  'XBot.glb':        body(0.152, 0.398, 0.082, -0.068, 0.562, 0.889),
  stick:             body(0.19, 0.52, 0.11, 0, 0.62, 0.89), // = het stokpoppetje (stickClimber.js), standaard van Rules
};

// sleutel (bestand) per lichaam: de spelregels zoeken er de bereikbaarheidskaart mee op (reach.js)
for (const [key, b] of Object.entries(BODIES)) b.key = key;

// Referentielichaam van de natuurlijke wand (beslissing gebruiker B4, 2026-12-05): de wand wordt aangevuld tot DIT
// lichaam de top haalt; de personages zelf worden alleen gemeten en gemeld (RPG: één vaste wand, personages verschillen
// in óf en hoe ze die beklimmen). Gemiddelde maten van de volwassen lichamen: Megan, Sophie, Erika Archer, Ninja
// (X Bot = testpop met exact de maten van Erika: telt niet apart). Het gewrichtsmodel (bereikbaarheidskaart, reach.js)
// is dat van het volwassen personage met de dichtste arm- en beenlengte, geschaald naar de gemiddelde lengtes.
export const ADULTS = ['Megan.glb', 'Sophie.glb', 'ErikaArcher.glb', 'Ninja.glb'];
const mean = (f) => ADULTS.reduce((s, k) => s + f(BODIES[k]), 0) / ADULTS.length;
export const REFERENCE = body(mean((b) => b.off.rh.x), mean((b) => b.off.rh.y), mean((b) => b.off.rf.x), mean((b) => b.off.rf.y),
  mean((b) => b.len.lh), mean((b) => b.len.lf));
REFERENCE.key = 'gemiddeld';
REFERENCE.like = ADULTS.slice().sort((a, b) => {
  const d = (k) => Math.hypot(BODIES[k].len.lh - REFERENCE.len.lh, BODIES[k].len.lf - REFERENCE.len.lf);
  return d(a) - d(b);
})[0];

// Kindformaat: de wand wordt niet standaard voor hen aangevuld (dat maakt hem overvol)
export const KIDS = ['Amy.glb'];

// Personages met dezelfde maten hoeven maar één keer gecontroleerd te worden
export function uniqueBodies() {
  const out = [];
  for (const [key, b] of Object.entries(BODIES)) {
    const same = out.find((o) => o.body.len.lh === b.len.lh && o.body.len.lf === b.len.lf &&
      o.body.off.rh.x === b.off.rh.x && o.body.off.rh.y === b.off.rh.y);
    if (same) same.keys.push(key);
    else out.push({ keys: [key], body: b, kid: KIDS.includes(key) });
  }
  return out;
}
