// De rotswand als VORM voor het lichaam: hoe ver staat een punt of een lichaamsdeel van de wand, en in welke richting is
// "weg van de wand". Alle botsingen van het lichaam met de wand gaan via deze functies (niet meer losse `z >= …`), zodat
// een echte 3D-wand met reliëf later alleen hier een andere uitvoering nodig heeft.
//
// Plaats in de keten: de maatstaf "wand" naast anatomy.js (gewrichten) – gebruikt door rig.js (penetration, keepOut),
// stance.js (houding per stand), body/transition.js (geplande overgang), body/feet.js, rigClimber.js (beeld per beeld) en
// de meetlat (tools/poseAudit.js, tools/regress.js).
//
// Uitvoering nu: het vlak z = 0 (de wand), + z = vóór de wand (de kant van de klimmer). Uitzondering: reach.js rekent de
// kniestand rekenkundig uit t.o.v. dit vlak (snel, 0,07 µs per opzoeking) – bij een wand met reliëf moet de kaart daar
// wall.dist van de knie vragen (zie de kop van reach.js).
// Nog met het vlak gerekend (bij reliëf naar wall.normal omzetten): de afstand heupbot–wand als houdingsgetal (stance.js
// PAR[2], rigClimber bodyOut), "van de wand weg" in de paden van hand/voet (boog HAND_ARC/FOOT_ARC, pathLift, mv.dip),
// de grens van makeSpace (wat de armen/benen reiken, langs z), steepen (tenen uit de wand) en keepOut (rig.js).
//
// Regel (beslissing gebruiker 2026-12-08): de wand AANRAKEN mag (knie, voet, onderarm tegen de rots is gewoon klimmen),
// er DOOR gaan niet. Een lichaamsdeel is een "worst" (lijnstuk + dikte r, zie bodySegments in rig.js); het gaat door de
// wand als het meer dan TOUCH dieper zit dan r. TOUCH = 1 cm: de huid mag zoveel indrukken (en de vaste diktes zijn
// benaderingen: dij 7,5 cm straal over heel haar lengte, terwijl een knie ±5 cm is) – een ruwere marge zou echte fouten
// verbergen, een kleinere zou gewoon aanraken als fout tellen.
// Later: bewust steunen tegen de wand als techniek (opdrukken met de knie, knee bar, onderarm tegen de rots). Dat past zo in
// deze regel: aanraken (diepte ≤ TOUCH) telt nu al nooit als fout in de meetlat; wat een bewust contact nodig heeft, is dat de
// OPLOSSERS het gewricht daar laten komen – nu houden ze knie/elleboog op KNEE_CLEAR/ELBOW_CLEAR (wand niet aanraken). Een contact
// wordt dan een per ledemaat aangezet doel "knie op de wand" (afstand = dikte, dus rakend, plus een duwkracht voor de regels),
// met deze zelfde dist/normal; de 0-tolerantie voor ERDOOR blijft gelden.

import * as THREE from 'three';

export const TOUCH = 0.01;

// Kleinste afstand van een kniepunt / elleboogpunt tot de wand waarbij het been / de arm vrij is (de dikte van het
// gewricht + marge). Zelfde getallen als vroeger verspreid over de code (knie 0,1 m, elleboog 0,07 m).
export const KNEE_CLEAR = 0.1, ELBOW_CLEAR = 0.07;
// Vangnet per beeld (body/limbs.js wallSafe): grijpt in als een worst meer dan SAFE in de wand zou zitten – de helft van de
// meetmarge TOUCH, zodat wat het vangnet doorlaat nooit als "erdoor" telt.
export const SAFE = TOUCH / 2;

export const wall = {
  // Afstand van punt p tot het wandoppervlak (m; negatief = achter/in de wand)
  dist(p) { return p.z; },
  // Richting weg van de wand in punt p (eenheidsvector)
  normal(p, out = new THREE.Vector3()) { return out.set(0, 0, 1); },
  // Kleinste afstand van lijnstuk a–b tot de wand (bij een vlak: het dichtste eindpunt)
  segDist(a, b) { return Math.min(a.z, b.z); },
  // Hoe diep steekt de worst a–b met dikte r in de wand (m, 0 = vrij of net rakend)
  depth(a, b, r) { return Math.max(0, r - this.segDist(a, b)); },
};
