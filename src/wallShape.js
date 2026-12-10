// De rotswand als VORM voor het lichaam: hoe ver staat een punt of een lichaamsdeel van de wand, en in welke richting is
// "weg van de wand". Alle botsingen van het lichaam met de wand gaan via deze functies (niet meer losse `z >= …`), zodat
// een echte 3D-wand met reliëf later alleen hier een andere uitvoering nodig heeft.
//
// Plaats in de keten: de maatstaf "wand" naast anatomy.js (gewrichten) – gebruikt door rig.js (penetration, keepOut),
// stance.js (houding per stand), body/transition.js (geplande overgang), body/feet.js, rigClimber.js (beeld per beeld) en
// de meetlat (tools/poseAudit.js, tools/regress.js).
//
// OMGEVING (stap a1 testzaal, 2026-12-10): de keten krijgt haar omgeving i.p.v. "wand = vlak z = 0, omhoog = +y" aan te nemen:
//  - `wall` = de VORM (dist, normal, segDist, depth, closest), te kiezen met wall.use(vorm); standaard het vlak z = 0 (+ z = vóór
//    de wand, de kant van de klimmer). Alleen dit beslist over botsingen ("door de wand").
//  - `env.g` = de ZWAARTEKRACHT (eenheidsvector, standaard (0, −1, 0)): voor alles wat met gewicht te maken heeft (elleboog liefst
//    laag, zwaartepunt, vallen; vanaf stap b ook balans en "rechtop").
//  - de assenstelsels van greep en stand staan in frame.js (greepframe, standframe).
// Op de natuurlijke wand is alles de wereld: zelfde getallen als vroeger (regressietest bit-identiek).
// Uitzondering: reach.js rekent de kniestand rekenkundig uit t.o.v. het vlak in het standframe (snel, 0,07 µs per opzoeking) –
// bij een wand met reliëf (knik, volume) is dat een benadering; stance.js controleert daarna met de echte vorm.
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

// Zwaartekracht: richting (eenheidsvector) en grootte. Niet vervangen, alleen de inhoud zetten (env.g.copy(…)): modules houden
// een verwijzing naar deze vector.
export const env = { g: new THREE.Vector3(0, -1, 0), G: 9.81 };
export const G_DOWN = Object.freeze(new THREE.Vector3(0, -1, 0)); // (standaardrichting, om te herstellen na een test)
// Valt de zwaartekracht samen met −y (zoals altijd buiten de kanteltest)? Dan rekenen de G-plaatsen met de vroegere formules.
export const gIsDown = () => env.g.x === 0 && env.g.y === -1 && env.g.z === 0;

// Vorm "vlak z = 0" (de natuurlijke wand): de vroegere formules letterlijk
const PLANE_Z0 = {
  name: 'vlak z = 0',
  dist(p) { return p.z; },
  normal(p, out) { return out.set(0, 0, 1); },
  segDist(a, b) { return Math.min(a.z, b.z); },
  closest(p, out) { return out.set(p.x, p.y, 0); },
};
// Een vlak door punt o met normaal n (eenheidsvector, wijst naar de klimmer) – o.a. de gekantelde wand van de kanteltest
export function planeShape(o, n) {
  const O = o.clone(), N = n.clone().normalize();
  const d = (p) => (p.x - O.x) * N.x + (p.y - O.y) * N.y + (p.z - O.z) * N.z;
  return {
    name: 'vlak', o: O, n: N,
    dist: d,
    normal(p, out) { return out.copy(N); },
    segDist(a, b) { return Math.min(d(a), d(b)); },
    closest(p, out) { return out.copy(p).addScaledVector(N, -d(p)); },
  };
}

export const wall = {
  shape: PLANE_Z0,
  // Andere vorm kiezen (null = terug naar het vlak z = 0)
  use(shape) { this.shape = shape || PLANE_Z0; },
  // Afstand van punt p tot het wandoppervlak (m; negatief = achter/in de wand)
  dist(p) { return this.shape.dist(p); },
  // Richting weg van de wand in punt p (eenheidsvector)
  normal(p, out = new THREE.Vector3()) { return this.shape.normal(p, out); },
  // Kleinste afstand van lijnstuk a–b tot de wand (bij een vlak: het dichtste eindpunt)
  segDist(a, b) { return this.shape.segDist(a, b); },
  // Hoe diep steekt de worst a–b met dikte r in de wand (m, 0 = vrij of net rakend)
  depth(a, b, r) { return Math.max(0, r - this.segDist(a, b)); },
  // Dichtste punt op het wandoppervlak
  closest(p, out = new THREE.Vector3()) { return this.shape.closest(p, out); },
};
