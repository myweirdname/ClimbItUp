// Anatomisch gewrichtsmodel: gewrichtshoeken zoals een kinesitherapeut ze meet (buigen/strekken, opzij, draaien)
// en de normale bewegingsbereiken uit gepubliceerde normtabellen. Werkt voor elk Mixamo-personage: de assen van
// elk bot worden één keer in T-pose gemeten (constructor), daarna is alles in anatomische termen.
//
// Afspraken (zoals in de kliniek):
//  - schouderrotatie gemeten met de arm 90° opzij (zoals de T-pose): onderarm naar voren = 0, omhoog = exorotatie
//    (+), omlaag = endorotatie (−). Elke andere armstand: via de kleinste draaiing vanuit de T-pose (swing-twist,
//    Baerlocher & Boulic 2001); de enige onmogelijke stand (arm dwars door de borst) ligt buiten het bereik.
//  - onderarm: duim naar voren bij handpalm omlaag (T-pose) = neutraal; pronatie (+) draait de duim naar de palm.
//  - heup: buigen/spreiden/draaien volgens ISB (Wu e.a. 2002) en Grood & Suntay 1983, zoals een kinesitherapeut
//    meet: eerst buigen in het sagittale vlak, dan spreiden, dan draaien om de dij. Rotatie 0 = voorkant van de dij
//    loodrecht op de links-rechtsas van het bekken (staan: naar voren, zitten: omhoog), ongeacht hoe ver de knie
//    opzij staat; endorotatie (+) draait de voorkant van de dij naar binnen (zittend: voet naar buiten).
//  - knie: scheenbeen kan pas draaien als de knie gebogen is (gestrekt "op slot").
//  - grenzen hebben twee niveaus (zie LIM): "norm" (gemiddelde volwassene) en "uiterst" (lenige mensen); ze hangen
//    van elkaar af (spreiden/draaien van de heupbuiging, heupbuiging van de knie, enkel van de knie, schouder van de
//    armhoogte). Eén functie (bounds) levert ze voor de oplosser (solveArm/solveLeg) én de meetlat (violations).
import * as THREE from 'three';

const D = 180 / Math.PI;

// Normale bewegingsbereiken in graden.
//  AAOS = American Academy of Orthopaedic Surgeons, tabel "Normal ROM values according to AAOS"
//         (Hendriks e.a. 2020, PRS Global Open, bijlage SDC1)
//  L&H  = Luttgens & Hamilton 1997, Kinesiology (tabel op WikEM "Range of motion by joint")
//  Knie-rotatie: ~45° exo / ~25° endo tussen 30° en 90° buiging (passieve rotatie, 17 normale knieën);
//         Mossberg & Smith 1983: totaal 35–44° bij 70–110° buiging. Gestrekte knie: ~0 ("screw-home").
export const ROM = {
  neck:     { flex: 45, ext: 45, lat: 45, rot: 60 },                    // AAOS
  spine:    { flex: 45, ext: 25, lat: 25, rot: 30 },                    // L&H (thoracolumbaal)
  shoulder: { ext: 60, ir: 90, er: 90 },                                // AAOS (strekken); rotatie L&H, arm opzij
  elbow:    { flex: 150 },                                              // AAOS
  forearm:  { pro: 80, sup: 80 },                                       // L&H
  wrist:    { flex: 80, ext: 70, rad: 20, uln: 30 },                    // AAOS; radiaal/ulnair L&H
  hip:      { flex: 120, ext: 20, abd: 40, add: 20, ir: 40, er: 50 },   // AAOS; rotatie L&H (AAOS-norm 42/44)
  knee:     { flex: 135, ir: 25, er: 45 },                              // AAOS; rotatie zie boven
  ankle:    { dorsi: 20, plantar: 50 },                                 // AAOS
};
export const TOL = 5; // speling: meetfout van een goniometer is ±5°
// Een elleboog/knie is een scharnier: de onderarm/het scheenbeen hoort te buigen in het vlak dat bij de draaiing
// van het bovenste bot past. Afwijking > HINGE_MAX = "gewricht buigt zijwaarts" (normale draagstand ~10–15°).
export const HINGE_MAX = 30;

// ---------- Grenzen met twee niveaus: [norm, uiterst] in graden ----------
// norm    = gemiddelde volwassene (normtabellen); binnen de norm = "gewoon"
// uiterst = wat lenige mensen halen (gemiddelde + 2 SD waar een SD gepubliceerd is, anders gemeten onder belasting
//           of bij atleten); tussen norm en uiterst = "extreem maar menselijk", voorbij uiterst = "onmogelijk".
// SCHATTING = geen open bron gevonden: voorlopig getal, met de reden erbij (zoals FOOT_YAW).
// Bronnen:
//  AAOS-tabel = "Normative values for hip ROM according to AAOS", Sports Health 2021;13(2):149, tabel 1
//               (https://pmc.ncbi.nlm.nih.gov/articles/PMC8167346/table/table1-1941738120953418), gemiddelde ± SD
//  Han 2015   = Han e.a., J Phys Ther Sci 27:441 (n = 151): heuprotatie zittend (heup 90°) en buiklig (heup 0°)
//  Boyd 2012  = Boyd & Villa, BMC Musculoskelet Disord 13:245: rechte-beentest 57 ± 17° (enkel gestrekt)
//  Baumbach 2014 = BMC Musculoskelet Disord 15:246 (https://pmc.ncbi.nlm.nih.gov/articles/PMC4118219/): enkel
//               dorsaal onbelast 4° (knie gestrekt) / 20° (knie gebogen), belast 25° / 39°; vanaf 20° kniebuiging
//               speelt de kuitspier geen rol meer
//  CDC        = Soucie e.a. 2010, Haemophilia (CDC Joint ROM study, 20–44 jaar): knie 138–142°, enkel plantair
//               55–62°, elleboog 145–150° (gemiddelden)
//  N&W        = Norkin & White (goniometrie): schouder horizontaal sluiten 45° (voorbij recht vooruit)
export const LIM = {
  hip: {
    flex: [128, 142],   // AAOS-tabel 128,4 ± 6,7 (knie gebogen)
    slr: [57, 91],      // heupbuiging met gestrekte knie (hamstrings): Boyd 2012, 57 ± 17
    // per graad kniebuiging mag de heup zoveel verder buigen. SCHATTING: uit de rechte-beentest (57° bij gestrekte
    // knie) en de "active knee extension"-test (heup 90°, knie ~25–30° tekort) volgt ~1,2.
    slrSlope: 1.2,
    ext: [17, 25],      // AAOS-tabel 17,0 ± 3,9
    abd0: [33, 43],     // AAOS-tabel 33,0 ± 4,8 (in strekstand)
    // SCHATTING (geen open bron voor spreiden in buiging): zitten met de knieën 45° open is alledaags (≥ 45°),
    // de kikkerstand (~70° bij 80° buiging) halen lenige klimmers en dansers.
    abd90: [50, 75],
    add0: [14, 26],     // AAOS-tabel 13,8 ± 6,3
    add90: [25, 40],    // SCHATTING: benen kruisen gaat verder in buiging (zitten met de benen over elkaar)
    ir0: [47, 67], er0: [51, 73],   // Han 2015 buiklig: IR 46,6 ± 10,3; ER 51,3 ± 11,1 → +2 SD
    ir90: [43, 59], er90: [43, 60], // Han 2015 zittend: IR 42,7 ± 8,3; ER 42,5 ± 8,5 → +2 SD (AAOS-tabel 42/44)
  },
  knee: {
    flex: [135, 155],   // AAOS 135; uiterst SCHATTING: CDC-gemiddelde 138–142, diep hurken/knielen vraagt ~150–155
    ir: [25, 35], er: [45, 60], // rotatie scheenbeen (zie ROM); uiterst SCHATTING (+~30%)
    hinge: [25, 35],    // zijwaarts knikken: echt ~0–5°, de rest is meetfout van het model (vroeger HINGE_MAX)
  },
  ankle: {
    dorsiBent: [20, 39], dorsiStraight: [4, 25], // Baumbach 2014: onbelast (norm) / belast (uiterst)
    plantar: [50, 65],  // AAOS 50; uiterst SCHATTING (CDC-gemiddelde vrouwen 62)
    yaw: [15, 25],      // voet in/uit onder de enkel: SCHATTING (zie FOOT_YAW)
  },
  shoulder: {
    // rotatie (swing-twist vanuit de T-pose = klinisch bij arm 90° opzij) in functie van de armhoogte:
    // laag (≤ 30°), opzij (90°), boven het hoofd (≥ 150°)
    er0: [70, 90],      // arm laag: Open Orthop J 2013;7:310 tabel 2, passief 72–75 ± 9 (houding niet vermeld)
    ir0: [120, 135],    // SCHATTING: hand op de onderrug (dagelijkse handeling) meet ~118° in deze maat
    er90: [90, 110], ir90: [90, 105], // L&H 90/90 bij arm opzij; uiterst SCHATTING
    erUp: [130, 150],   // vanaf 120° hoogte. SCHATTING: hand achter het hoofd (elleboog opzij, arm ~120° hoog,
                        // dagelijkse handeling) meet ~125–130° in deze maat
    ir150: [60, 80],    // SCHATTING: boven het hoofd is naar binnen draaien beperkt
    ext0: [60, 75], ext90: [45, 60], ext150: [20, 35], // arm achter het lichaamsvlak: AAOS 60 (laag); rest SCHATTING
    cross: [45, 60],    // arm voorbij recht vooruit naar de andere kant (horizontaal sluiten): N&W 45; uiterst SCHATTING
    crossUp: [15, 30],  // SCHATTING: boven het hoofd (≥ 150°) kan de arm nauwelijks over het midden (heffen ≤ ~180°)
  },
  elbow: { flex: [150, 160], hinge: [25, 35] },        // AAOS 150 (CDC 145–150); uiterst SCHATTING
  forearm: { pro: [80, 90], sup: [80, 90] },          // L&H; uiterst SCHATTING
  wrist: { flex: [80, 90], ext: [70, 80], rad: [20, 30], uln: [30, 40] }, // AAOS/L&H; uiterst SCHATTING
  spine: { flex: [45, 60], ext: [25, 35], lat: [25, 35], rot: [30, 40] }, // L&H; uiterst SCHATTING
  neck: { flex: [45, 60], ext: [45, 60], lat: [45, 55], rot: [60, 80] },  // AAOS; uiterst SCHATTING
};
// Lenigheid per personage (bestand → factor): 1 = norm (gemiddelde volwassene), 2 = uiterst, 0 = stijf
// (norm − (uiterst − norm)). Ontbreekt een personage, dan 1. Bedoeld als RPG-eigenschap.
export const LENIG = {};
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const lv = (p, L) => p[0] + (L - 1) * (p[1] - p[0]);
const mix = (p, q, t) => [p[0] + (q[0] - p[0]) * clamp01(t), p[1] + (q[1] - p[1]) * clamp01(t)];
// stuksgewijs lineair: knots = [[x0, paar0], [x1, paar1], ...]
const pw = (x, knots) => {
  if (x <= knots[0][0]) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    const [x1, p1] = knots[i];
    if (x <= x1) { const [x0, p0] = knots[i - 1]; return mix(p0, p1, (x - x0) / (x1 - x0)); }
  }
  return knots[knots.length - 1][1];
};

// Grenzen voor een gegeven stand (gekoppeld). Geeft per hoek { x, hi: [naam, [norm, uiterst]], lo: [naam, paar] }:
// x > hi = te ver aan de hoge kant, −x > lo = te ver aan de lage kant. part: 'arm' | 'leg' | 'spine' | 'neck'.
// Gebruikt door violations() (meetlat) én de oplosser (via Anatomy.range): exact dezelfde grenzen.
export function bounds(part, a) {
  if (part === 'leg') {
    const H = LIM.hip, K = LIM.knee, A = LIM.ankle;
    const t = (a.flex || 0) / 90;                    // 0 = gestrekte heup, 1 = 90° gebogen
    const kneeBend = Math.max(0, a.kflex || 0);
    const slr = [H.slr[0] + H.slrSlope * kneeBend, H.slr[1] + H.slrSlope * kneeBend];
    const k = Math.min(1, kneeBend / 90);            // scheenbeen draait pas bij gebogen knie
    return {
      flex: { x: a.flex, hi: ['heup.buigen', [Math.min(H.flex[0], slr[0]), Math.min(H.flex[1], slr[1])]], lo: ['heup.strekken', H.ext] },
      abd: { x: a.abd, hi: ['heup.spreiden', mix(H.abd0, H.abd90, t)], lo: ['heup.sluiten', mix(H.add0, H.add90, t)] },
      rot: { x: a.rot, hi: ['heup.endorotatie', mix(H.ir0, H.ir90, t)], lo: ['heup.exorotatie', mix(H.er0, H.er90, t)] },
      kflex: { x: a.kflex, hi: ['knie.buigen', K.flex] },
      krot: { x: a.krot, hi: ['knie.endorotatie', [K.ir[0] * k, K.ir[1] * k]], lo: ['knie.exorotatie', [K.er[0] * k, K.er[1] * k]] },
      khinge: { x: a.khinge, hi: ['knie.zijwaarts', K.hinge] },
      dorsi: { x: a.dorsi, hi: ['enkel.dorsaal', mix(A.dorsiStraight, A.dorsiBent, kneeBend / 20)], lo: ['enkel.plantair', A.plantar] },
      // voet in-/uitdraaien onder de enkel t.o.v. het scheenbeen (SCHATTING, zie FOOT_YAW): de oplosser hield zich er
      // al aan, de meetlat keek er nog niet naar (stap 2: tenen de wand in met de knie opzij moet opvallen)
      fyaw: { x: a.fyaw, hi: ['enkel.voetNaarBinnen', A.yaw], lo: ['enkel.voetNaarBuiten', A.yaw] },
    };
  }
  if (part === 'arm') {
    const S = LIM.shoulder, W = LIM.wrist, e = a.elev ?? 90;
    return {
      rot: { x: a.rot, hi: ['schouder.exorotatie', pw(e, [[30, S.er0], [90, S.er90], [120, S.erUp]])],
        lo: ['schouder.endorotatie', pw(e, [[30, S.ir0], [90, S.ir90], [150, S.ir150]])] },
      behind: { x: a.behind, hi: ['schouder.strekken', pw(e, [[60, S.ext0], [90, S.ext90], [150, S.ext150]])] },
      cross: { x: a.cross, hi: ['schouder.kruisen', pw(e, [[100, S.cross], [150, S.crossUp]])] },
      eflex: { x: a.eflex, hi: ['elleboog.buigen', LIM.elbow.flex] },
      ehinge: { x: a.ehinge, hi: ['elleboog.zijwaarts', LIM.elbow.hinge] },
      pro: { x: a.pro, hi: ['onderarm.pronatie', LIM.forearm.pro], lo: ['onderarm.supinatie', LIM.forearm.sup] },
      wflex: { x: a.wflex, hi: ['pols.buigen', W.flex], lo: ['pols.strekken', W.ext] },
      wdev: { x: a.wdev, hi: ['pols.radiaal', W.rad], lo: ['pols.ulnair', W.uln] },
    };
  }
  const R = LIM[part], nm = part === 'spine' ? 'rug' : 'nek';
  return {
    flex: { x: a.flex, hi: [nm + '.buigen', R.flex], lo: [nm + '.strekken', R.ext] },
    lat: { x: Math.abs(a.lat), hi: [nm + '.opzij', R.lat] },
    rot: { x: Math.abs(a.rot), hi: [nm + '.draaien', R.rot] },
  };
}
// De vroegere vaste grenzen (één niveau, niet gekoppeld): alleen voor de oplosser in mode.lims = 'vast', om voor/na
// te kunnen meten. Zelfde vorm als bounds (paar = [grens, grens]).
function oldBounds(part, a) {
  const P = (x) => [x, x];
  if (part === 'leg') {
    const k = Math.min(1, Math.max(0, a.kflex || 0) / 90);
    return {
      flex: { x: a.flex, hi: ['', P(ROM.hip.flex)], lo: ['', P(ROM.hip.ext)] },
      abd: { x: a.abd, hi: ['', P(ROM.hip.abd)], lo: ['', P(ROM.hip.add)] },
      rot: { x: a.rot, hi: ['', P(ROM.hip.ir)], lo: ['', P(ROM.hip.er)] },
      kflex: { x: a.kflex, hi: ['', P(ROM.knee.flex)] },
      krot: { x: a.krot, hi: ['', P(ROM.knee.ir * k)], lo: ['', P(ROM.knee.er * k)] },
      dorsi: { x: a.dorsi, hi: ['', P(ROM.ankle.dorsi)], lo: ['', P(ROM.ankle.plantar)] },
    };
  }
  return {
    rot: { x: a.rot, hi: ['', P(ROM.shoulder.er)], lo: ['', P(ROM.shoulder.ir)] },
    behind: { x: a.behind, hi: ['', P(ROM.shoulder.ext)] },
    pro: { x: a.pro, hi: ['', P(ROM.forearm.pro)], lo: ['', P(ROM.forearm.sup)] },
    wflex: { x: a.wflex, hi: ['', P(ROM.wrist.flex)], lo: ['', P(ROM.wrist.ext)] },
    wdev: { x: a.wdev, hi: ['', P(ROM.wrist.rad)], lo: ['', P(ROM.wrist.uln)] },
  };
}

const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
const SWIVEL_STEPS = 36;   // standen van elleboog/knie die we proberen (om de 10°)
// Comfortabele heuprotatie: 20° exorotatie (heupen open). In ISB betekent dit wat de bedoeling altijd was: de
// voorkant van de dij 20° naar buiten gedraaid (zittend: voet wat naar binnen). In staande stand vallen de oude
// (swing-twist) en de ISB-maat samen, dus het getal blijft −20; in een kikkerstand betekende het vroeger tot ~40°
// ENDOrotatie (zie analyse §1) – dat was de scheve kant van het oude kompas, niet de bedoeling.
export const HIP_ROT_MID = -20;
// Hoeveel de voet zelf (onder de enkel: subtalair + middenvoet) kan in- of uitdraaien bovenop de knierotatie.
// VOORLOPIG: geen gepubliceerde bron gevonden voor voet-adductie/abductie; 15° is een ruwe schatting.
const FOOT_YAW = 15;
// Botsing (knie/elleboog in wand, romp of greep) kost meer dan een gewricht ~50° buiten zijn normale bereik:
// een lenige klimmer haalt een extreme kikkerstand, maar een knie door de wand ziet iedereen.
const COLLIDE = 150;
// Knie-/elleboogrichting die de houdingsoplosser per stand koos (stance.js), als doel voor de oplosser per beeld:
// kost per (afwijking / 90°)². Groter dan de hysterese van choose (0,3 + 10%), anders blijft een knie hangen in de
// stand van de vorige zet (les uit stap 2: het kniegeheugen maakte betere keuzes per stand ongedaan).
export const WANT_W = 2;

// Kost van een gewrichtshoek: 0 in de comfortabele stand (mid), zacht stijgend naar de grenzen, steil erbuiten.
// Zelfde idee als de "discomfort"-functie bij houdingsvoorspelling (Marler e.a. 2005; Yang e.a. 2004): hoeken
// genormaliseerd op hun bereik + een strafterm aan/buiten de grens.
const excess = (x, lo, hi) => (x > hi ? x - hi : x < lo ? lo - x : 0);
// Keuze uit de standen rond de cirkel. Een knie of elleboog kan niet door de wand (of een greep) draaien: zit de
// vorige stand vrij, dan komen alleen standen in aanmerking die langs een vrij pad bereikbaar zijn. Hysterese:
// blijf bij de stand die het dichtst bij de vorige ligt, tenzij een andere duidelijk beter is (anders springt een
// knie heen en weer tussen twee ongeveer even slechte standen). `via` = waar het gewricht nu naartoe draait
// (langs het vrije pad, hoogstens 3 stappen verder), als dat niet de kortste weg is.
// maxHard (benen, met de houdingsoplosser per stand): een knie draait ook niet langs standen die ver buiten het
// menselijk bereik liggen (bv. "achterlangs" met de dij 130° verdraaid) – vroeger alleen niet door de wand. Relatief:
// meer dan maxHard graden slechter dan de huidige stand of de best haalbare (bij een hoge voet ligt alles erbuiten).
function choose(cands, prevAnt, maxHard = Infinity) {
  const N = cands.length;
  let bi = 0;
  for (let i = 1; i < N; i++) if (cands[i].cost < cands[bi].cost) bi = i;
  if (!prevAnt) return cands[bi];
  let ni = 0, na = Infinity;
  for (let i = 0; i < N; i++) { const a = cands[i].ant.angleTo(prevAnt); if (a < na) { na = a; ni = i; } }
  const near = cands[ni];
  let lim = Infinity;
  if (maxHard < Infinity) lim = Math.max(near.hard, Math.min(...cands.map((c) => c.hard))) + maxHard;
  const pass = (c) => c.ok && !(c.hard > lim);
  if (!pass(near)) return near.cost <= cands[bi].cost + 0.3 + 0.1 * cands[bi].cost ? near : cands[bi];
  const walk = (step) => {
    const out = [];
    for (let k = 1; k < N; k++) { const i = (ni + step * k + N * k) % N; if (!pass(cands[i])) break; out.push(i); }
    return out;
  };
  const fwd = walk(1), bwd = walk(-1);
  // een grote zwaai van knie/elleboog kost extra (per 90° langs het pad 1 punt): alleen bij duidelijke winst
  const swing = (i) => (Math.min(fwd.includes(i) ? fwd.indexOf(i) + 1 : N, bwd.includes(i) ? bwd.indexOf(i) + 1 : N) * 4) / N;
  bi = ni;
  let bc = near.cost;
  for (const i of [...fwd, ...bwd]) { const c = cands[i].cost + swing(i); if (c < bc) { bc = c; bi = i; } }
  if (near.cost <= bc + 0.3 + 0.1 * bc) bi = ni;
  const best = cands[bi];
  if (bi === ni || fwd.length === N - 1) return best; // geen botsing onderweg: kortste weg
  const path = fwd.includes(bi) ? fwd : bwd;
  return { ...best, via: cands[path[Math.min(path.indexOf(bi), 2)]] };
}
export function jointCost(x, lo, hi, mid = (lo + hi) / 2) {
  mid = Math.min(Math.max(mid, lo), hi); // comfortstand binnen het bereik (gekoppelde grenzen kunnen krimpen)
  const half = x >= mid ? hi - mid : mid - lo;
  const u = (x - mid) / Math.max(half, 1);
  let c = 0.3 * u * u;
  const out = x > hi ? x - hi : x < lo ? lo - x : 0;
  if (out > 0) c += 1 + 5 * (out / 10) ** 2; // per 10° te ver: flink duurder
  return c;
}
// Alleen de straf buiten de grens (zelfde als in jointCost), voor grenzen zonder comfortstand
const outCost = (x, hi) => (x > hi ? 1 + 5 * ((x - hi) / 10) ** 2 : 0);
const wq = (b) => b.getWorldQuaternion(new THREE.Quaternion());
const wpos = (b) => b.getWorldPosition(new THREE.Vector3());
const atan2D = (y, x) => Math.atan2(y, x) * D;
const asinD = (x) => Math.asin(Math.max(-1, Math.min(1, x))) * D;
const acosD = (x) => Math.acos(Math.max(-1, Math.min(1, x))) * D;
const _q = new THREE.Quaternion();
// v meedragen met de kleinste draaiing die richting a op richting b brengt
export const carry = (v, a, b) => v.clone().applyQuaternion(_q.setFromUnitVectors(a, b));
// v loodrecht op as (genormaliseerd)
export const perp = (v, axis) => v.clone().addScaledVector(axis, -v.dot(axis)).normalize();
const comb = (fr, v) => fr.r.clone().multiplyScalar(v.x).addScaledVector(fr.u, v.y).addScaledVector(fr.f, v.z);
// gewenste richting van knie/elleboog loodrecht op de lijn begin→eind (null als ze er bijna langs ligt)
const wantOn = (w, axis) => { const v = w.clone().addScaledVector(axis, -w.dot(axis)); return v.lengthSq() > 1e-4 ? v.normalize() : null; };

export class Anatomy {
  // Aanroepen terwijl het skelet in T-pose staat en het personage naar de wand kijkt.
  constructor(character, B) {
    this.B = B;
    this.chest = B.body[1][0];
    character.updateMatrixWorld(true);
    const cq = wq(character);
    // anatomische assen bij de T-pose: rechts, omhoog, naar voren (Mixamo kijkt naar +z, links = +x)
    const R0 = new THREE.Vector3(-1, 0, 0).applyQuaternion(cq);
    const U0 = new THREE.Vector3(0, 1, 0).applyQuaternion(cq);
    const F0 = new THREE.Vector3(0, 0, 1).applyQuaternion(cq);
    this.ax = new Map();
    const bones = [B.hips, this.chest, B.head, ...B.lh, ...B.rh, ...B.lf, ...B.rf].filter(Boolean);
    for (const b of bones) {
      const inv = wq(b).invert();
      this.ax.set(b, { r: R0.clone().applyQuaternion(inv), u: U0.clone().applyQuaternion(inv), f: F0.clone().applyQuaternion(inv) });
    }
    // lengte-as van elk ledemaatbot in zijn eigen assen (richting naar het volgende gewricht)
    this.long = new Map();
    for (const n of ['lh', 'rh', 'lf', 'rf']) for (const i of [0, 1]) this.long.set(B[n][i], B[n][i + 1].position.clone().normalize());
    for (const n of ['lf', 'rf']) if (B[n][3]) this.long.set(B[n][2], B[n][3].position.clone().normalize()); // voet → tenen
    // T-poserichting van bovenarm en dij in het assenstelsel van romp/bekken
    this.rest = {};
    for (const n of ['lh', 'rh', 'lf', 'rf']) {
      const dir = wpos(B[n][1]).sub(wpos(B[n][0])).normalize();
      this.rest[n] = new THREE.Vector3(dir.dot(R0), dir.dot(U0), dir.dot(F0));
    }
    // Hoeken die in T-pose neutraal horen te zijn (draaiingen, pols, enkel): de kleine afwijking van het model
    // in rust wordt de nulstand.
    this.zero = null;
    this.zero = this.angles();
    this.lenig = 1; // lenigheid (zie LENIG): de oplosser rekent met grenzen tussen norm (1) en uiterst (2)
    // Oplosser: rot 'isb' (klinische heuprotatie + nulstand) of 'swing' (vroeger: swing-twist vanuit de T-pose,
    // zonder nulstand); lims 'koppel' (gekoppelde grenzen, LIM) of 'vast' (vroeger: ROM, één niveau). Alleen om
    // voor/na te meten; de meetlat (angles/violations) gebruikt altijd ISB + gekoppelde grenzen.
    this.mode = { rot: 'isb', lims: 'koppel' };
  }

  // Bereik [laag, hoog] per hoek voor de oplosser, bij de lenigheid van dit personage (zelfde bounds als de meetlat)
  range(part, a) {
    const b = this.mode.lims === 'vast' ? oldBounds(part, a) : bounds(part, a), L = this.lenig, out = {};
    for (const [k, v] of Object.entries(b)) out[k] = [v.lo ? -lv(v.lo[1], L) : -Infinity, v.hi ? lv(v.hi[1], L) : Infinity];
    return out;
  }

  // Heuprotatie volgens ISB (Wu e.a. 2002) / Grood & Suntay 1983: draaiing om de lengteas van de dij, gemeten
  // t.o.v. de "zwevende as" (loodrecht op de dij én op de links-rechtsas van het bekken). Zo meet een
  // kinesitherapeut: staand = voorkant van de dij naar voren = 0, zittend = omhoog = 0, ook met de knie opzij.
  // P = assen van het bekken, d = richting heup→knie, at = voorkant van de dij. + = endorotatie. Ruw (zonder
  // nulstand). Gedeeld door angles() (dus ook violations) en solveLeg.
  isbRot(n, P, d, at) {
    const M = P.r.clone().multiplyScalar(-SIDE[n]); // naar binnen (mediaal)
    const ref = P.u.clone().multiplyScalar(d.dot(P.f)).addScaledVector(P.f, -d.dot(P.u));
    if (ref.lengthSq() < 1e-8) ref.copy(P.f); // dij recht opzij: rotatie niet bepaald (gimbal lock)
    ref.normalize();
    const r90 = new THREE.Vector3().crossVectors(d, ref);
    if (r90.dot(M) < 0) r90.negate();
    return atan2D(at.dot(r90), at.dot(ref));
  }

  // Heup: buigen, spreiden (ISB-volgorde) en rotatie (isbRot), ruw (zonder nulstand op de rotatie). Staat de dij
  // boven de horizontale ver opzij, dan zijn er twee Euler-oplossingen (gimbal): bv. "strekken 160° + spreiden 60°"
  // of "buigen 20° + spreiden 120°". We nemen die met de kleinste overschrijding van de norm, zodat de meetlat de echte
  // oorzaak noemt; de rotatie draait dan 180° mee. Gedeeld door angles() en solveLeg.
  hipAngles(n, P, d, at) {
    const L = P.r.clone().multiplyScalar(SIDE[n]);
    // buigen loopt van −90° (strekken) tot 270°: een dij recht omhoog en iets naar achter is "190° gebogen", niet
    // "170° gestrekt" (zelfde stand, andere schrijfwijze; de kleinste overschrijding telt)
    const fw = (x) => (x <= -90 ? x + 360 : x > 270 ? x - 360 : x);
    const a = { flex: fw(atan2D(d.dot(P.f), -d.dot(P.u))), abd: asinD(d.dot(L)), rot: this.isbRot(n, P, d, at) };
    if (Math.abs(a.abd) < 45 && a.flex > -60 && a.flex < 150) return a;
    const wrap = (x) => (x > 180 ? x - 360 : x <= -180 ? x + 360 : x);
    const b = { flex: fw(a.flex + 180), abd: (a.abd >= 0 ? 180 : -180) - a.abd, rot: wrap(a.rot + 180) };
    const zr = this.zero ? this.zero[n].rot : 0, H = LIM.hip;
    const over = (o) => excess(o.flex, -H.ext[0], H.flex[0]) + excess(o.abd, -H.add90[0], H.abd90[0]) +
      excess(o.rot - zr, -H.er0[0], H.ir0[0]);
    return over(b) < over(a) ? b : a;
  }

  // Bot zo zetten dat zijn lengte-as naar `long` wijst en zijn voorkant (anatomisch) naar `ant` (wereld).
  // Zo ligt de stand van bovenarm/onderarm en dij/scheen volledig vast: echt scharnier, geen toevallige draaiing.
  // (key: welke anatomische as van het bot naar `ant` moet wijzen; standaard de voorkant 'f', voor de voet 'r')
  setFrame(bone, long, ant, key = 'f') {
    const L1 = this.long.get(bone), L2 = perp(this.ax.get(bone)[key], L1), L3 = new THREE.Vector3().crossVectors(L1, L2);
    const W1 = long.clone().normalize(), W2 = perp(ant, W1), W3 = new THREE.Vector3().crossVectors(W1, W2);
    const Mw = new THREE.Matrix4().makeBasis(W1, W2, W3), Ml = new THREE.Matrix4().makeBasis(L1, L2, L3).transpose();
    const q = new THREE.Quaternion().setFromRotationMatrix(Mw.multiply(Ml));
    bone.quaternion.copy(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q));
    bone.updateMatrixWorld(true);
  }

  // anatomische assen van een bot nu (wereld)
  axes(bone) {
    const q = wq(bone), a = this.ax.get(bone);
    return { r: a.r.clone().applyQuaternion(q), u: a.u.clone().applyQuaternion(q), f: a.f.clone().applyQuaternion(q) };
  }

  // ---------- Hoeken uit de huidige stand van het skelet ----------
  angles() {
    const B = this.B, z = this.zero;
    const out = {};
    const T = this.axes(this.chest), P = this.axes(B.hips);
    for (const n of ['lh', 'rh']) {
      const s = SIDE[n];
      const [S, E, W] = B[n].map(wpos);
      const g = B[n + 'Grip'];
      const a = this.arm(n, T, S, E, W, this.axes(B[n][0]).f,
        wpos(g.index).sub(wpos(g.pinky)).normalize(), wpos(g.mid).sub(wpos(g.hand)).normalize());
      if (z) for (const k of ['rot', 'pro', 'wflex', 'wdev']) a[k] -= z[n][k];
      out[n] = a;
      void s;
    }
    for (const n of ['lf', 'rf']) {
      const s = SIDE[n];
      const [H, K, A, Toe] = B[n].map(wpos);
      const L = P.r.clone().multiplyScalar(s);
      const d = K.clone().sub(H).normalize();
      const th = this.axes(B[n][0]), sh = this.axes(B[n][1]);
      const at = perp(th.f, d);
      const o = this.hipAngles(n, P, d, at); // buigen, spreiden, rotatie (+ = endorotatie) volgens ISB
      const sd = A.clone().sub(K).normalize();
      o.kflex = acosD(d.dot(sd));
      o.khinge = o.kflex > 20 ? acosD(perp(sd, d).dot(at.clone().negate())) : 0;
      const kr = o.kflex / D;
      const refS = perp(at.clone().multiplyScalar(Math.cos(kr)).addScaledVector(d, Math.sin(kr)), sd);
      const medS = perp(th.r.clone().multiplyScalar(-s), sd);
      const as = perp(sh.f, sd);
      o.krot = this.twist(as, refS, medS); // + = endorotatie van het scheenbeen
      const t = Toe.clone().sub(A).normalize();
      const medShank = perp(sh.r.clone().multiplyScalar(-s), sd);
      o.dorsi = atan2D(t.dot(as), t.dot(sd));              // hoek scheen-voet (groter = tenen omhoog)
      o.fyaw = atan2D(t.dot(medShank), t.dot(as));         // tenen naar binnen (+) / buiten (−)
      if (z) for (const k of ['rot', 'krot', 'dorsi', 'fyaw']) o[k] -= z[n][k];
      out[n] = o;
    }
    // Rug (borst t.o.v. bekken) en nek (hoofd t.o.v. borst)
    out.spine = this.trunk(P, T);
    if (B.head) out.neck = this.trunk(T, this.axes(B.head));
    if (z) for (const k of ['spine', 'neck']) if (out[k]) for (const m of ['flex', 'lat', 'rot']) out[k][m] -= z[k][m];
    return out;
  }

  // Getekende hoek van v rond een as, gemeten van ref0 (0°) naar ref90 (+90°)
  twist(v, ref0, ref90) { return atan2D(v.dot(ref90), v.dot(ref0)); }

  // Arm: schouder (S), elleboog (E), pols (W), voorkant van de bovenarm (ant), duimkant (thumb) en vingerrichting
  // van de hand. Ook bruikbaar voor een kandidaat-stand die nog niet op het skelet staat (zie pickArm).
  arm(n, T, S, E, W, ant, thumb, fingers) {
    const s = SIDE[n];
    const L = T.r.clone().multiplyScalar(s);
    const h = E.clone().sub(S).normalize();
    const o = { flex: atan2D(h.dot(T.f), -h.dot(T.u)), abd: asinD(h.dot(L)), behind: asinD(-h.dot(T.f)),
      elev: acosD(-h.dot(T.u)),      // armhoogte: 0 = langs het lichaam, 180 = recht omhoog
      cross: asinD(-h.dot(L)) };     // arm voorbij het middenvlak naar de andere kant (+)
    const hb = comb(T, this.rest[n]).normalize();
    const ab = perp(ant, h);
    o.rot = this.twist(ab, carry(T.f, hb, h), carry(T.u, hb, h)); // + = exorotatie
    const a = W.clone().sub(E).normalize();
    o.eflex = acosD(h.dot(a));
    o.ehinge = o.eflex > 20 ? acosD(perp(a, h).dot(ab)) : 0;
    // Onderarm: duim-referentie draait mee met het buigen van de elleboog (scharnier)
    const fr = o.eflex / D;
    const thumbRef = perp(ab.clone().multiplyScalar(Math.cos(fr)).addScaledVector(h, -Math.sin(fr)), a);
    const palmRef = new THREE.Vector3().crossVectors(a, thumbRef).multiplyScalar(-s);
    // duimkant loodrecht op de vingers; de "onderarmdraaiing" is de richting in het vlak (duimkant, vingers) die
    // loodrecht op de onderarm staat (precies de omgekeerde volgorde van handWithin: eerst draaien, dan pols)
    const T0 = perp(thumb, fingers), th = T0.clone().multiplyScalar(fingers.dot(a)).addScaledVector(fingers, -T0.dot(a)).normalize();
    o.pro = this.twist(th, thumbRef, palmRef);
    const p = o.pro / D;
    const thumbRot = thumbRef.clone().multiplyScalar(Math.cos(p)).addScaledVector(palmRef, Math.sin(p));
    const palmRot = palmRef.clone().multiplyScalar(Math.cos(p)).addScaledVector(thumbRef, -Math.sin(p));
    o.wflex = atan2D(fingers.dot(palmRot), fingers.dot(a));  // + = handpalm-kant (flexie)
    o.wdev = atan2D(fingers.dot(thumbRot), fingers.dot(a));  // + = duimkant (radiaal)
    return o;
  }

  // ---------- Elleboog/knie kiezen binnen het menselijk bereik ----------
  // Een arm/been met vaste begin- en eindpunt kan nog rond de lijn begin→eind draaien (de "swivel"): de elleboog of
  // knie ligt ergens op een cirkel. Elke stand op die cirkel betekent andere gewrichtshoeken (draaiing in schouder/
  // heup, pronatie, pols, scheenbeen, enkel). We proberen SWIVEL_STEPS standen en kiezen de minst ongemakkelijke
  // (kostfunctie jointCost), zonder botsing (clear) en zonder grote sprong t.o.v. het vorige beeld.
  // Kandidaatpunten op de cirkel van het middengewricht
  circle(S, W, l1, l2) {
    const axis = W.clone().sub(S);
    const dist = Math.min(Math.max(axis.length(), Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    axis.normalize();
    const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const r = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
    const center = S.clone().addScaledVector(axis, along);
    const end = S.clone().addScaledVector(axis, dist); // (bereikbaar) eindpunt
    return { axis, r, center, end };
  }

  // Been n: heupgewricht H, enkeldoel A, gewenste teenrichting toe (van enkel naar tenen).
  // Geeft { dir (kniestand, loodrecht op heup→enkel; null bij gestrekt been), ant (voorkant van de dij),
  // toe (teenrichting binnen het bereik), krot (scheenbeendraaiing), cost, ok (vrij), hard (graden buiten bereik), via }.
  solveLeg(n, H, A, toe, { l1, l2, clear, prev, prevAnt, P = this.axes(this.B.hips), steps = SWIVEL_STEPS, want, wantW = WANT_W, pathHard, all = false, dirs = null, soft = false }) {
    const s = SIDE[n];
    const L = P.r.clone().multiplyScalar(s), M = L.clone().negate();
    const c = this.circle(H, A, l1, l2);
    const wantP = want && wantOn(want, c.axis);
    // Gestrekt been: de knie ligt vast, maar de dij kan nog om haar as draaien (heuprotatie) – dan kiezen we
    // die draaiing (voorkant van de dij = kandidaatrichting) i.p.v. een kniestand.
    const straight = c.r < 0.02;
    const u1 = perp(P.f, c.axis), u2 = new THREE.Vector3().crossVectors(c.axis, u1);
    const db = comb(P, this.rest[n]).normalize();
    const z = this.zero[n], isb = this.mode.rot === 'isb';
    const zeroD = z.dorsi;
    const kz = isb ? z.krot : 0, fz = isb ? z.fyaw : 0; // nulstand scheenbeen/voet (zoals angles() meet)
    const FY = isb ? lv(LIM.ankle.yaw, this.lenig) : FOOT_YAW;
    const cands = [];
    // dirs (stap 5, geplande overgang): alleen deze knierichtingen (wereld, loodrecht op heup→enkel gelegd) i.p.v. de
    // standen rond de cirkel; bij een gestrekt been = voorkant van de dij
    for (let i = 0; i < (dirs ? dirs.length : steps); i++) {
      const ph = (2 * Math.PI * i) / steps;
      const dir = dirs ? wantOn(dirs[i], c.axis) || u1.clone() : u1.clone().multiplyScalar(Math.cos(ph)).addScaledVector(u2, Math.sin(ph));
      const K = c.center.clone().addScaledVector(dir, straight ? 0 : c.r);
      const d = K.clone().sub(H).normalize(), sd = straight ? d.clone() : c.end.clone().sub(K).normalize();
      // voorkant van de dij: het scheenbeen buigt naar achter (gestrekt: de kandidaatrichting zelf)
      const at = straight ? perp(dir, d) : perp(sd, d).negate();
      // heuphoeken: ISB met nulstand, precies zoals angles() (vroeger: swing-twist vanuit de T-pose, ruw)
      let flex, abd, rot;
      if (isb) { const hp = this.hipAngles(n, P, d, at); flex = hp.flex; abd = hp.abd; rot = hp.rot - z.rot; }
      else { flex = atan2D(d.dot(P.f), -d.dot(P.u)); abd = asinD(d.dot(L)); rot = this.twist(at, carry(P.f, db, d), carry(M, db, d)); }
      const kflex = acosD(d.dot(sd)), kr = kflex / D;
      const R = this.range('leg', { flex, abd, rot, kflex }); // gekoppelde grenzen (zelfde als de meetlat)
      const refS = perp(at.clone().multiplyScalar(Math.cos(kr)).addScaledVector(d, Math.sin(kr)), sd);
      const medS = new THREE.Vector3().crossVectors(sd, refS).multiplyScalar(-s);
      // Voet: zo dicht mogelijk bij de gewenste teenrichting, binnen wat scheenbeen (knierotatie) en voet toelaten
      const t = perp(toe, sd);
      const yawWant = this.twist(t, refS, medS);
      const krot = kz + Math.max(R.krot[0], Math.min(R.krot[1], yawWant - kz)); // (ruw, zoals placeLeg het zet)
      const yaw = Math.max(krot + fz - FY, Math.min(krot + fz + FY, yawWant));
      const y = yaw / D;
      const tYaw = refS.clone().multiplyScalar(Math.cos(y)).addScaledVector(medS, Math.sin(y));
      // teen in het vlak (scheen, tYaw) met de gewenste helling, binnen dorsaal/plantair
      const pitchWant = atan2D(toe.dot(tYaw), toe.dot(sd));
      const pitch = Math.max(zeroD + R.dorsi[0], Math.min(zeroD + R.dorsi[1], pitchWant));
      const pr = pitch / D;
      const toeOut = sd.clone().multiplyScalar(Math.cos(pr)).addScaledVector(tYaw, Math.sin(pr)).normalize();
      let cost = jointCost(flex, R.flex[0], R.flex[1], 50) + jointCost(abd, R.abd[0], R.abd[1], 10) +
        // comfortstand iets naar buiten gedraaid: op een verticale wand houdt een klimmer de heupen open (knieën
        // naar buiten); knie naar binnen (drop knee) hoort bij een zijwaarts gedraaid lichaam
        jointCost(rot, R.rot[0], R.rot[1], HIP_ROT_MID) + jointCost(kflex, 0, R.kflex[1], 60) +
        jointCost(krot - kz, R.krot[0], R.krot[1], 0) +
        0.6 * (toeOut.angleTo(toe) / (Math.PI / 4)) ** 2; // voet wijkt af van de gewenste stand
      const ok = !clear || clear(K);
      if (!ok) cost += COLLIDE;
      if (!straight && prev) cost += 0.4 * (dir.angleTo(prev) / (Math.PI / 2)) ** 2; // liever geen grote wissel
      if (prevAnt) cost += 0.4 * (at.angleTo(prevAnt) / (Math.PI / 2)) ** 2;
      if (wantP) cost += wantW * (dir.angleTo(wantP) / (Math.PI / 2)) ** 2; // stand die de oplosser per stand koos
      // hoeveel graden samen buiten het bereik (heup + knie): > 0 = deze heupstand laat geen menselijke houding toe
      const hard = excess(flex, R.flex[0], R.flex[1]) + excess(abd, R.abd[0], R.abd[1]) +
        excess(rot, R.rot[0], R.rot[1]) + excess(kflex, 0, R.kflex[1]);
      // (sd, refS, medS: scheenbeen zonder draaiing, zodat de voetkeuze de echte enkelhoeken kan narekenen)
      cands.push({ dir: straight ? null : dir, ant: at, toe: toeOut, krot, cost, ok, hard, angles: { flex, abd, rot, kflex }, sd, refS, medS });
    }
    // all: alle standen (bereikbaarheidskaart, reach.js); soft (stap 5): de vorige stand alleen als kost (hierboven), niet als
    // harde regel "alleen langs een vrij pad vanaf de huidige knie" – die overgang wordt dan apart gepland (planKeys)
    return all ? cands : choose(cands, soft ? null : prevAnt, pathHard);
  }

  // Arm n: schoudergewricht S, polsdoel W, gewenste vingerrichting en duimkant van de hand (grip).
  // Geeft { dir (elleboogstand; null bij gestrekte arm), ant (voorkant bovenarm), fingers, thumb (handstand binnen
  // pols-/onderarmbereik), cost, ok, angles, via }.
  solveArm(n, S, W, fingers, thumb, { l1, l2, clear, prev, prevAnt, down = 0.3, T = this.axes(this.chest), steps = SWIVEL_STEPS, want, wantW = WANT_W, all = false, dirs = null, prevPro = null }) {
    const s = SIDE[n];
    const c = this.circle(S, W, l1, l2);
    const wantP = want && wantOn(want, c.axis);
    const straight = c.r < 0.02; // gestrekte arm: we kiezen de draaiing van de bovenarm (zie solveLeg)
    // reikt de arm niet tot de greep, dan kost dat veel (telt bij het kiezen van de draaiing van het lichaam)
    const short = Math.max(0, S.distanceTo(W) - (l1 + l2));
    const shortCost = short > 0 ? 2 + 40 * (short / 0.1) ** 2 : 0;
    const u1 = perp(new THREE.Vector3(0, -1, 0), c.axis);
    if (!isFinite(u1.x)) u1.copy(perp(T.f, c.axis));
    const u2 = new THREE.Vector3().crossVectors(c.axis, u1);
    const hb = comb(T, this.rest[n]).normalize();
    const z = this.zero[n], isb = this.mode.rot === 'isb', koppel = this.mode.lims !== 'vast';
    const Lat = T.r.clone().multiplyScalar(s);
    const cands = [];
    // dirs (stap 5): alleen deze elleboogrichtingen (wereld); bij een gestrekte arm = voorkant van de bovenarm
    for (let i = 0; i < (dirs ? dirs.length : steps); i++) {
      const ph = (2 * Math.PI * i) / steps;
      const dir = dirs ? wantOn(dirs[i], c.axis) || u1.clone() : u1.clone().multiplyScalar(Math.cos(ph)).addScaledVector(u2, Math.sin(ph));
      const E = c.center.clone().addScaledVector(dir, straight ? 0 : c.r);
      const h = E.clone().sub(S).normalize(), a = straight ? h.clone() : c.end.clone().sub(E).normalize();
      const behind = asinD(-h.dot(T.f)), elev = acosD(-h.dot(T.u)), cross = asinD(-h.dot(Lat));
      const ab = straight ? perp(dir, h) : perp(a, h); // de onderarm buigt naar de voorkant van de bovenarm
      // schouderrotatie zoals angles() ze meet: swing-twist vanuit de T-pose, min de nulstand van dit model
      const rot = this.twist(ab, carry(T.f, hb, h), carry(T.u, hb, h)) - (isb ? z.rot : 0);
      const eflex = acosD(h.dot(a)), fr = eflex / D;
      const R = this.range('arm', { rot, behind, elev, cross, eflex }); // gekoppeld aan de armhoogte
      const thumbRef = perp(ab.clone().multiplyScalar(Math.cos(fr)).addScaledVector(h, -Math.sin(fr)), a);
      const palmRef = new THREE.Vector3().crossVectors(a, thumbRef).multiplyScalar(-s);
      const hand = this.handWithin(a, thumbRef, palmRef, fingers, thumb, z, prevPro);
      let cost = jointCost(rot, R.rot[0], R.rot[1], 30) + jointCost(behind, -90, R.behind[1], 0) +
        jointCost(hand.pro, R.pro[0], R.pro[1], 0) + jointCost(hand.wflex, R.wflex[0], R.wflex[1], 0) +
        jointCost(hand.wdev, R.wdev[0], R.wdev[1], -5) +
        (koppel ? outCost(cross, R.cross[1]) + outCost(eflex, R.eflex[1]) : 0) + // arm over het midden, elleboog
        0.6 * ((hand.fingers.angleTo(fingers) + hand.thumb.angleTo(thumb)) / (Math.PI / 3)) ** 2 +
        (straight ? 0 : down * (1 + dir.y)); // elleboog liefst laag (minste inspanning)
      const ok = straight || !clear || clear(E);
      if (!ok) cost += COLLIDE;
      cost += shortCost;
      if (!straight && prev) cost += 0.4 * (dir.angleTo(prev) / (Math.PI / 2)) ** 2;
      if (prevAnt) cost += 0.4 * (ab.angleTo(prevAnt) / (Math.PI / 2)) ** 2;
      if (wantP) cost += wantW * (dir.angleTo(wantP) / (Math.PI / 2)) ** 2;
      cands.push({ dir: straight ? null : dir, ant: ab, fingers: hand.fingers, thumb: hand.thumb, cost, ok, angles: { rot, behind, elev, cross, eflex, ...hand } });
    }
    return all ? cands : choose(cands, prevAnt);
  }

  // Teenrichting zo dicht mogelijk bij `toe`, maar binnen het enkelbereik t.o.v. het scheenbeen zoals het nu staat
  // (draaien ±FOOT_YAW, dorsaal/plantair volgens ROM), gemeten zoals angles() het doet.
  // (prev = vorige uitkomst: wijst de gewenste teen bijna langs het scheenbeen, dan is de draairichting onbepaald
  // en houden we die van het vorige beeld aan – anders tolt de voet rond het scheenbeen)
  footWithin(n, toe, prev) {
    const B = this.B, s = SIDE[n];
    const H = wpos(B[n][0]), K = wpos(B[n][1]), A = wpos(B[n][2]), sd = A.sub(K).normalize();
    const sh = this.axes(B[n][1]), as = perp(sh.f, sd), med = perp(sh.r.clone().multiplyScalar(-s), sd);
    const z = this.zero[n];
    // enkelbereik hangt af van de kniebuiging (kuitspier, zie LIM.ankle)
    const R = this.range('leg', { kflex: acosD(K.sub(H).normalize().dot(sd)) });
    const FY = this.mode.rot === 'isb' ? lv(LIM.ankle.yaw, this.lenig) : FOOT_YAW;
    const ref = prev && Math.abs(toe.dot(sd)) > 0.9 ? prev : toe;
    const yaw = Math.max(z.fyaw - FY, Math.min(z.fyaw + FY, atan2D(ref.dot(med), ref.dot(as)))) / D;
    const tYaw = as.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(med, Math.sin(yaw));
    const pitch = Math.max(z.dorsi + R.dorsi[0], Math.min(z.dorsi + R.dorsi[1], atan2D(toe.dot(tYaw), toe.dot(sd)))) / D;
    return sd.multiplyScalar(Math.cos(pitch)).addScaledVector(tYaw, Math.sin(pitch)).normalize();
  }

  // Handstand zo dicht mogelijk bij de gewenste (vingers F*, duimkant T*), maar met pronatie en pols binnen bereik
  // (z = nulstand van dit model in T-pose: de grenzen gelden t.o.v. die nulstand, zoals in angles())
  // prev (stap 5, geplande overgang): hoeken van het vorige beeld { pro, wflex, wdev } (graden, t.o.v. de nulstand; een
  // getal = alleen pronatie). Ligt de gewenste hoek ongeveer tegenover het bereik (tot 60° ernaast: bv. onderarm omlaag,
  // "vingers omhoog" is dan een drukgreep en beide grenzen zijn even goed), dan de grens waar de hand al bij staat – anders
  // springt de hand bij ±180° van de ene grens naar de andere (vroeger verborgen door de snelheidsbegrenzer in placeArm).
  handWithin(a, thumbRef, palmRef, F, Tm, z, prev = null) {
    const pv = typeof prev === 'number' ? { pro: prev } : prev || {};
    const cont = (x, lo, hi, p) => {
      let r = Math.max(lo, Math.min(hi, x));
      if (p != null && (x < lo || x > hi)) {
        const w = (y) => Math.abs(((y % 360) + 540) % 360 - 180), dLo = w(x - lo), dHi = w(x - hi);
        if (Math.abs(dLo - dHi) < 120) r = Math.abs(p - lo) < Math.abs(p - hi) ? lo : hi;
      }
      return r;
    };
    const T0 = perp(Tm, F), th = T0.clone().multiplyScalar(F.dot(a)).addScaledVector(F, -T0.dot(a)).normalize();
    const R = this.range('arm', {}); // onderarm/pols: niet gekoppeld
    const pro = cont(this.twist(th, thumbRef, palmRef), z.pro + R.pro[0], z.pro + R.pro[1], pv.pro != null ? pv.pro + z.pro : null);
    const p = pro / D;
    const thumbRot = thumbRef.clone().multiplyScalar(Math.cos(p)).addScaledVector(palmRef, Math.sin(p));
    const palmRot = palmRef.clone().multiplyScalar(Math.cos(p)).addScaledVector(thumbRef, -Math.sin(p));
    const fa = F.dot(a);
    const wflex = cont(atan2D(F.dot(palmRot), fa), z.wflex + R.wflex[0], z.wflex + R.wflex[1], pv.wflex != null ? pv.wflex + z.wflex : null);
    const wdev = cont(atan2D(F.dot(thumbRot), fa), z.wdev + R.wdev[0], z.wdev + R.wdev[1], pv.wdev != null ? pv.wdev + z.wdev : null);
    return this.handFrom(a, thumbRef, palmRef, z, pro - z.pro, wflex - z.wflex, wdev - z.wdev);
  }

  // Hand uit haar hoeken (pronatie, pols buigen/opzij, t.o.v. de nulstand zoals angles() ze meet) voor deze onderarm.
  // Ook om tijdens het reiken in gewrichtsruimte van de ene greep naar de andere te gaan (stap 5).
  handFrom(a, thumbRef, palmRef, z, pro, wflex, wdev) {
    const p = (pro + z.pro) / D;
    const thumbRot = thumbRef.clone().multiplyScalar(Math.cos(p)).addScaledVector(palmRef, Math.sin(p));
    const palmRot = palmRef.clone().multiplyScalar(Math.cos(p)).addScaledVector(thumbRef, -Math.sin(p));
    const fingers = a.clone().addScaledVector(palmRot, Math.tan((wflex + z.wflex) / D)).addScaledVector(thumbRot, Math.tan((wdev + z.wdev) / D)).normalize();
    return { pro, wflex, wdev, fingers, thumb: perp(thumbRot, fingers) };
  }

  trunk(P, C) {
    const flex = atan2D(C.u.dot(P.f), C.u.dot(P.u));
    const lat = asinD(C.u.dot(P.r));
    const f = carry(C.f, C.u, P.u);
    return { flex, lat, rot: atan2D(f.dot(P.r), f.dot(P.f)) };
  }

  // ---------- Buiten het menselijk bereik? ----------
  // Geeft een lijst [naam, graden voorbij de norm, niveau, graden voorbij uiterst] voor wat meer dan TOL voorbij de
  // norm ligt. Niveau 1 = extreem maar menselijk (voorbij de norm), 2 = onmogelijk (ook voorbij uiterst).
  // Zelfde grenzen als de oplosser (bounds), los van de lenigheid van het personage: de meetlat meet t.o.v. de
  // bevolking.
  violations(A = this.angles(), tol = TOL) {
    const v = [];
    const over = (name, val, pair) => {
      if (!(val > pair[0] + tol)) return;
      v.push([name, +(val - pair[0]).toFixed(1), val > pair[1] + tol ? 2 : 1, +(val - pair[1]).toFixed(1)]);
    };
    const parts = [['lh', 'arm'], ['rh', 'arm'], ['lf', 'leg'], ['rf', 'leg'], ['spine', 'spine'], ['neck', 'neck']];
    for (const [key, part] of parts) {
      if (!A[key]) continue;
      const pre = part === 'arm' || part === 'leg' ? key + '.' : '';
      for (const b of Object.values(bounds(part, A[key]))) {
        if (b.hi) over(pre + b.hi[0], b.x, b.hi[1]);
        if (b.lo) over(pre + b.lo[0], -b.x, b.lo[1]);
      }
    }
    return v;
  }

  // Oordeel over de hele stand (of één ledemaat met prefix 'rf.' enz.): 0 gewoon, 1 extreem, 2 onmogelijk
  verdict(v = this.violations(), prefix = '') {
    let lvl = 0;
    for (const x of v) if (x[0].startsWith(prefix)) lvl = Math.max(lvl, x[2]);
    return lvl;
  }
}
