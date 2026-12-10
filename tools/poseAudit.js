// Houdingscontrole (meetlat voor echtheid). In de console van het spel:
//   const { audit } = await import('/tools/poseAudit.js'); await audit();
// Speelt de beta van de computerklimmer af met het huidige personage en telt per beeld (30/s) hoe vaak
// het lichaam iets doet wat een mens niet (graag) doet. Gescheiden voor "in rust" en "tijdens een zet".
import * as THREE from 'three';
import { wp, bodySegments, penetration, footVariant, footTargets } from '../src/rig.js';
import { TOUCH, wall as shape, env, gIsDown } from '../src/wallShape.js';
import { IDENT } from '../src/frame.js';
import { LIMBS, isHand } from '../src/rules.js';
import { TOL, jointCost, HIP_ROT_MID } from '../src/anatomy.js';
import { solveStance, TECH_YAW } from '../src/stance.js';
import { SIDE, segDist, segSeg } from '../src/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DEG = 180 / Math.PI;

// Richting waarin het middengewricht (elleboog/knie) uitsteekt, loodrecht op de lijn begin→eind
function jointDir(a, b, c) {
  const axis = c.clone().sub(a);
  const len = axis.length();
  axis.normalize();
  const off = b.clone().sub(a);
  off.addScaledVector(axis, -off.dot(axis));
  return { dir: off.length() > 0.02 ? off.normalize() : null, axis, bend: off.length(), len };
}
const angleTo = (u, w) => Math.acos(Math.max(-1, Math.min(1, u.dot(w)))) * DEG;
// u projecteren loodrecht op as
const perp = (u, axis) => u.clone().addScaledVector(axis, -u.dot(axis)).normalize();
// Omgeving (stap a1): hoogte t.o.v. de zwaartekracht (G) en afstand tot de wand (vorm); natuurlijke wand: p.y en p.z
const heightOf = (p) => (gIsDown() ? p.y : -p.dot(env.g));
const wallOf = (p) => shape.dist(p);


export function measure(c, prevQ, prevHip) {
  const B = c.B, out = {};
  const head = wp(B.body[2][0]), chest = wp(B.body[1][0]), hips = wp(B.hips);
  // Richtingen t.o.v. het lichaam (borst voor de armen, bekken voor de benen), niet t.o.v. de wand: het lichaam
  // kan draaien. Zonder anatomisch model: de wand (rechts = +x, omhoog = +y, naar voren = -z).
  const Fw = c.standF || IDENT; // standframe van de klimmer (wand-assen)
  const wall = { r: Fw.u.clone(), u: Fw.v.clone(), f: Fw.n.clone().negate() };
  const T = c.anat ? c.anat.axes(c.anat.chest) : wall, P = c.anat ? c.anat.axes(B.hips) : wall;
  const inF = (F, x, y, z) => F.r.clone().multiplyScalar(x).addScaledVector(F.u, y).addScaledVector(F.f, z);
  // Armen: elleboog hoort omlaag en wat naar buiten/achter te wijzen (bij armen boven het hoofd: opzij-achter),
  // niet omhoog of naar de wand ("kippenvleugel"). Referentie = (opzij 0.3, omlaag 1, van de wand af 0.6).
  for (const n of ['lh', 'rh']) {
    const [s, e, w] = B[n].map(wp);
    const j = jointDir(s, e, w);
    out[n + 'Dir'] = j.dir; out[n + 'Axis'] = j.axis; // (stap 5: draaisnelheid en omklappen van de elleboog)
    if (j.dir) {
      const ref = perp(inF(T, SIDE[n] * 0.3, -1, -0.6).normalize(), j.axis);
      out[n + 'Elbow'] = angleTo(j.dir, ref); // 0 = natuurlijk, 90 = dwars, 180 = omgekeerd
    }
    // Kippenvleugel zoals klimmers hem kennen: elleboog is het hoogste punt van de arm en staat boven de schouder
    out[n + 'Wing'] = heightOf(e) > heightOf(s) + 0.04 && heightOf(e) > heightOf(w) + 0.02 ? 1 : 0; // (G: hoogste punt)
    out[n + 'ElbowWall'] = wallOf(e);            // elleboog in de wand?
    out[n + 'HandHead'] = w.distanceTo(head);    // hand door het gezicht?
    out[n + 'ArmTorso'] = Math.min(segDist(e, hips, head), segDist(w, hips, head)); // arm door de romp?
  }
  // Benen: de klimmer kijkt naar de wand, dus een knie buigt anatomisch naar de wand toe; dicht bij de wand
  // draait hij naar buiten (heup open). Fout = knie die van de wand af wijst (achterstevoren) of naar binnen.
  for (const n of ['lf', 'rf']) {
    const [h, k, f] = B[n].slice(0, 3).map(wp);
    const j = jointDir(h, k, f);
    out[n + 'Dir'] = j.dir; out[n + 'Axis'] = j.axis; // (stap 5: draaisnelheid en omklappen van de knie)
    if (j.dir) {
      const fw = j.dir.dot(P.f), lat = j.dir.dot(P.r) * SIDE[n];
      out[n + 'KneeBack'] = fw < -0.35 ? 1 : 0;           // wijst naar achter (t.o.v. het bekken) = achterstevoren
      out[n + 'KneeIn'] = lat < -0.3 ? 1 : 0;             // knie naar binnen (X-benen)
      out[n + 'KneeOut'] = Math.atan2(Math.abs(lat), fw) * DEG; // 0 = naar voren, 90 = plat opzij
      out[n + 'KneeBend'] = 1 - h.distanceTo(f) / (h.distanceTo(k) + k.distanceTo(f));
    }
    out[n + 'KneeWall'] = wallOf(k);
  }
  // Botsingen: welk lichaamsdeel steekt het diepst in een greep of de wand (cm)
  const holds = game.wall.holds;
  let thruHold = 0, thruWall = 0, holdPart = '', wallPart = '';
  for (const [name, a, b, r, limb] of bodySegments(B)) {
    const l = limb && c.limbs[limb];
    const skip = l ? [l.hold, l.move && l.move.hold, l.move && l.move.fromHold].filter(Boolean) : null;
    const p = penetration(a, b, r, holds, skip);
    if (p.hold > thruHold) { thruHold = p.hold; holdPart = name; }
    if (p.wall > thruWall) { thruWall = p.wall; wallPart = name; }
  }
  out.thruHold = thruHold;
  out.thruWall = thruWall;
  out.holdPart = holdPart;
  out.wallPart = wallPart;
  // vangnet per beeld (niets door de wand): hoeveel ledematen namen dit beeld een andere knie-/elleboogstand dan gepland
  out.safety = c.safetyNow || 0;
  out.safetyFb = c.safetyFallback || 0; // waarvan zonder stand die vrij én binnen het menselijk bereik is
  // andere vangnetten (stap a1: in de zaal grijpen ze vaker in en mogen ze niets verbergen): lichaam van de wand geduwd (push, m),
  // sleutelbeen naar een greep geschoven (m), voet steiler gezet (aantal voeten)
  out.push = c.pushNow || 0;
  out.clav = c.clavNow || 0;
  out.steep = c.steepNow || 0;
  // Eigen lichaam (audit stap 5, C2): kleinste asafstand (lijnstuk tot lijnstuk) been–been (dij, scheen, voet), onderarm–dij,
  // onderarm–onderarm. Zelfde maat als tools/regress.js (d). Twee voeten op één greep: apart (benen raken dan normaal).
  {
    const L = B.lf.map(wp), Rr = B.rf.map(wp), seg = (P) => [[P[0], P[1]], [P[1], P[2]], [P[2], P[3]]];
    const ls = seg(L), rs = seg(Rr);
    let leg = 9;
    for (const a of ls) for (const b of rs) leg = Math.min(leg, segSeg(a[0], a[1], b[0], b[1]));
    const fa = ['lh', 'rh'].map((n) => { const p = B[n].map(wp); return [p[1], p[2]]; });
    let armLeg = 9;
    for (const a of fa) for (const t of [[L[0], L[1]], [Rr[0], Rr[1]]]) armLeg = Math.min(armLeg, segSeg(a[0], a[1], t[0], t[1]));
    out.legAx = leg;
    out.feetShared = !!c.limbs.lf.hold && c.limbs.lf.hold === c.limbs.rf.hold;
    out.armLegAx = armLeg;
    out.armArmAx = segSeg(fa[0][0], fa[0][1], fa[1][0], fa[1][1]);
  }
  // Romp achterover: hoek van heup→borst t.o.v. verticaal, naar achter (van de wand af) positief
  // (van de wand af = standframe n, verticaal = zwaartekracht; natuurlijke wand: z en y)
  out.torsoLean = Fw.ident && gIsDown() ? Math.atan2(chest.z - hips.z, chest.y - hips.y) * DEG
    : Math.atan2(chest.clone().sub(hips).dot(Fw.n), heightOf(chest) - heightOf(hips)) * DEG;
  out.headWall = wallOf(head);
  out.chestWall = wallOf(chest);
  out.hipWall = wallOf(hips);
  // Verspringen: grootste draaiing van een bot sinds het vorige beeld (graden)
  let pop = 0;
  const bones = [B.hips, B.body[1][0], ...B.lh, ...B.rh, ...B.lf.slice(0, 3), ...B.rf.slice(0, 3)];
  const q = bones.map((b) => b.getWorldQuaternion(new THREE.Quaternion()));
  let popBone = '';
  if (prevQ) q.forEach((x, i) => { const a = x.angleTo(prevQ[i]) * DEG; if (a > pop) { pop = a; popBone = bones[i].name; } });
  out.pop = pop;
  // Schokken: hoe ver de heup in één beeld verschuift, en hoe plots die snelheid verandert
  out.hipPos = hips.clone();
  if (prevHip && prevHip.pos) {
    const v = hips.clone().sub(prevHip.pos);
    out.hipVel = v;
    out.hipStep = v.length();
    out.hipJerk = prevHip.vel ? v.distanceTo(prevHip.vel) : 0;
  }
  out.popBone = popBone.replace('mixamorig', '');
  out.boneRot = prevQ ? q.map((x, i) => x.angleTo(prevQ[i]) * DEG) : null; // draaiing per bot sinds het vorige beeld
  const Pr = Fw.dirToLocal(P.r); // (bekken t.o.v. de wand: in het standframe)
  out.pelYaw = Math.atan2(-Pr.z, Pr.x) * DEG;
  // Gewrichten buiten het menselijk bewegingsbereik (anatomisch model, src/anatomy.js):
  // [naam, graden voorbij norm, niveau 1 extreem / 2 onmogelijk, graden voorbij uiterst]
  out.ang = c.anat ? c.anat.angles() : null;
  out.rom = c.anat ? c.anat.violations(out.ang) : [];
  // Knie naar binnen is pas fout als het gewrichtsmodel het ook vindt: de heup draait naar binnen of sluit voorbij de
  // norm. Een drop knee (bekken ingedraaid, knie naar binnen/omlaag, heup-endorotatie binnen het bereik) is een gewone
  // klimtechniek; de oude telling (KneeIn, t.o.v. het bekken) rekende die ook als fout (stap 3b).
  for (const n of ['lf', 'rf']) {
    out[n + 'KneeInBad'] = !!out[n + 'KneeIn'] &&
      out.rom.some((x) => x[0] === `${n}.heup.endorotatie` || x[0] === `${n}.heup.sluiten`);
  }
  // Benen met de voet op een greep: heuprotatie (ISB) en enkel t.o.v. het heupgewricht
  for (const n of ['lf', 'rf']) {
    out[n + 'OnHold'] = !!c.limbs[n].hold;
    out[n + 'AnkleAboveHip'] = heightOf(wp(B[n][2])) - heightOf(wp(B[n][0])); // > 0 = enkel boven het heupgewricht (m, G)
    out[n + 'HipRot'] = out.ang ? out.ang[n].rot : 0;
  }
  // Ernst: graden voorbij de norm resp. voorbij uiterst × gewicht, per oorzaak; botsing in cm × BOTSING_W
  const sev = { norm: {}, uiterst: {} };
  for (const k of CAUSES) { sev.norm[k] = 0; sev.uiterst[k] = 0; }
  for (const [name, over, , overU] of out.rom) {
    const joint = name.replace(/^(lh|rh|lf|rf)\./, '').split('.')[0];
    const cause = CAUSE[joint] || 'arm', w = (SEV_W[joint] || 1) * (name.endsWith('zijwaarts') ? 2 : 1);
    sev.norm[cause] += w * over;
    if (overU > 0) sev.uiterst[cause] += w * overU;
  }
  sev.norm.botsing = BOTSING_W * 100 * (Math.max(0, thruHold - 0.01) + Math.max(0, thruWall - 0.01) +
    ['lf', 'rf'].reduce((s, n) => s + Math.max(0, 0.04 - out[n + 'KneeWall']), 0) +
    // eigen lichaam: as dichter dan 3 cm (echt door elkaar)
    (out.feetShared ? 0 : Math.max(0, SELF_AX - out.legAx)) + Math.max(0, SELF_AX - out.armLegAx) + Math.max(0, SELF_AX - out.armArmAx));
  out.sev = sev;
  return { m: out, q };
}
// Ernst per oorzaak. Gewicht per gewricht (graden tellen niet overal even zwaar voor wat je ziet): onderarm, pols en
// nek de helft; een knie/elleboog die zijwaarts knikt dubbel. Botsing: 1 cm in een greep/wand of knie in de wand
// telt als BOTSING_W graden.
const CAUSES = ['heup', 'knie', 'enkel', 'arm', 'rugNek', 'botsing'];
const CAUSE = { heup: 'heup', knie: 'knie', enkel: 'enkel', schouder: 'arm', elleboog: 'arm', onderarm: 'arm', pols: 'arm', rug: 'rugNek', nek: 'rugNek' };
const SEV_W = { onderarm: 0.5, pols: 0.5, nek: 0.5 };
const BOTSING_W = 5;
const SELF_AX = 0.03; // m: asafstand tussen twee eigen ledematen waaronder ze echt door elkaar gaan

// Wat telt als "fout" (drempels bewust ruim: alleen echt vreemde dingen)
const CHECKS = {
  kippenvleugel: (m) => ['lh', 'rh'].some((n) => m[n + 'Wing']),
  elleboogInWand: (m) => ['lh', 'rh'].some((n) => m[n + 'ElbowWall'] < 0.04),
  handDoorHoofd: (m) => ['lh', 'rh'].some((n) => m[n + 'HandHead'] < 0.13),
  armDoorRomp: (m) => ['lh', 'rh'].some((n) => m[n + 'ArmTorso'] < 0.07),
  knieAchterstevoren: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeBack'] && m[n + 'KneeBend'] > 0.05),
  kikkerExtreem: (m) => ['lf', 'rf'].every((n) => m[n + 'KneeOut'] > 85 && m[n + 'KneeBend'] > 0.2),
  // oude telling (knie wijst naar binnen t.o.v. het bekken; telt ook een drop knee), blijft voor vergelijkingen
  knieNaarBinnen: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeIn'] && m[n + 'KneeBend'] > 0.1),
  // knie naar binnen én de heup draait/sluit voorbij de norm (gewrichtsmodel): een echte fout, geen drop knee
  knieNaarBinnenFout: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeInBad'] && m[n + 'KneeBend'] > 0.1),
  knieInWand: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeWall'] < 0.04),
  lichaamInWand: (m) => m.headWall < 0.1 || m.chestWall < 0.1 || m.hipWall < 0.12,
  verspringen: (m) => m.pop > 20, // > 600°/s
  lichaamSchokt: (m) => m.hipJerk > 0.012, // snelheid verandert > 0,36 m/s in één beeld (1/30 s)
  doorGreep: (m) => m.thruHold > 0.02,   // lichaamsdeel > 2 cm in een greep
  doorWand: (m) => m.thruWall > 0.02,    // lichaamsdeel > 2 cm in de wand
  // niets door de wand (beslissing gebruiker 2026-12-08): aanraken mag, een lichaamsdeel (worst met zijn dikte) dat meer dan
  // TOUCH (1 cm indrukking, wallShape.js) in de wand zit = fout. Doel 0.
  erdoorWand: (m) => m.thruWall > TOUCH,
  vangnet: (m) => m.safety > 0,          // het vangnet per beeld moest ingrijpen (telt mee: het mag niets verbergen)
  // eigen lichaam (audit stap 5): asafstand < 3 cm = echt door elkaar (zoals tools/regress.js (d))
  beenDoorBeen: (m) => !m.feetShared && m.legAx < SELF_AX,
  beenDoorBeenSamen: (m) => m.feetShared && m.legAx < SELF_AX, // twee voeten op één greep (apart: benen raken dan normaal)
  onderarmDoorDij: (m) => m.armLegAx < SELF_AX,
  onderarmen: (m) => m.armArmAx < SELF_AX,
  rompAchterover: (m) => m.torsoLean > 25,
  buitenBereik: (m) => m.rom.length > 0,               // een gewricht > 5° voorbij de norm (extreem of erger)
  onmogelijk: (m) => m.rom.some((x) => x[2] === 2),    // een gewricht > 5° voorbij uiterst (geen mens kan dit)
  // dij meer dan 100° om haar as gedraaid (heuprotatie volgens ISB): knie wijst achteruit/omlaag
  dijVerdraaid: (m) => ['lf', 'rf'].some((n) => Math.abs(m[n + 'HipRot']) > 100),
  // enkel van een voet op een greep boven het heupgewricht (spelregel FOOT_ABOVE_HIP laat het toe)
  enkelBovenHeup: (m) => ['lf', 'rf'].some((n) => m[n + 'OnHold'] && m[n + 'AnkleAboveHip'] > 0),
};

const charKey = () => game.charFile;

// Speel de beta af zoals in het spel (zelfde stappen als replayBeta), zonder beeld. onFrame(fase, zet, beeldnr) na
// elk beeld; onStance(zet) aan het einde van elke rustfase (= een stand van de beta).
function play(c, beta, { dt, settle, maxMoves }, onFrame, onStance) {
  const still = { x: 0, y: 0 };
  let f = 0;
  const step = (phase, i) => { c.update(dt, still); onFrame(phase, i, f++); };
  c.reset(game.wall.startFor(charKey()));
  for (let t = 0; t < 1; t += dt) step('rust', -1);
  const n = Math.min(beta.length, maxMoves);
  for (let i = 0; i < n; i++) {
    const [limb, hold, wait] = beta[i];
    if (!c.startMove(limb, hold).ok) break;
    for (let t = 0; c.limbs[limb].move && t < 5; t += dt) step('zet', i);
    for (let t = 0; t < Math.max(wait ?? settle, settle); t += dt) step('rust', i);
    if (onStance) onStance(i);
    if (c.state !== 'climbing') break;
  }
  return f;
}

// namen van de botten in measure() (boneRot), voor sprongBij
const BONE_NAMES = ['bekken', 'borst', 'lh.boven', 'lh.onder', 'lh.hand', 'rh.boven', 'rh.onder', 'rh.hand', 'lf.dij', 'lf.scheen', 'lf.voet', 'rf.dij', 'rf.scheen', 'rf.voet'];
const quant = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

export async function audit({ dt = 1 / 30, settle = 0.8, maxMoves = Infinity, worstN = 10 } = {}) {
  const c = game.climber;
  await c.loading;
  const key = charKey();
  const beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key));
  if (!beta || !c.B) return 'geen beta of geen echt personage';
  // 1. Gouden houdingen eerst: klopt het gewrichtsmodel zelf nog? (tools/anatomyTest.js)
  const AT = await import('./anatomyTest.js');
  const g = AT.run();
  const gouden = { ok: `${g.ok}/${g.totaal}`, fouten: g.fouten };
  // 2. De beta afspelen en elk beeld meten
  const tally = { rust: { frames: 0 }, zet: { frames: 0 } };
  for (const t of Object.values(tally)) for (const k of Object.keys(CHECKS)) t[k] = 0;
  const sevSum = {};
  for (const ph of ['rust', 'zet']) sevSum[ph] = { norm: Object.fromEntries(CAUSES.map((k) => [k, 0])), uiterst: Object.fromEntries(CAUSES.map((k) => [k, 0])) };
  const worst = {}, popBones = {}, hitParts = {}, rom = {};
  const legs = { frames: 0, dij100: 0, enkelBoven: 0 }, hipZ = [];
  const byMove = new Map(); // per zet het slechtste beeld (voor het raster)
  // door de wand (0 tolerantie): per fase beelden, diepte voorbij TOUCH × duur (cm·s), diepste, welk deel, welke zetten
  const erdoor = {};
  for (const ph of ['rust', 'zet']) erdoor[ph] = { beelden: 0, cms: 0, diepsteCm: 0, diepsteZet: null, delen: {}, zetten: [], vangnet: 0, vangnetGrens: 0, push: 0, sleutelbeen: 0, steiler: 0 };
  const stances = { n: 0, onmogelijk: 0, extreem: 0, eigen: 0, kikker: 0, kikkerOnm: 0, kikkerEigen: 0, waar: [],
    // apart: standen met een enkel boven het heupgewricht (spelregel FOOT_ABOVE_HIP = stap 4) en zonder
    hoog: 0, hoogOnm: 0, laagOnm: 0, laagWaar: [],
    // bekken en rug (stap 3): hoe vaak ingedraaid / gekanteld, en de rughoeken
    // wisselKant = hoe vaak het bekken (> 15° gedraaid) naar de andere kant draait t.o.v. de vorige gedraaide stand
    bekken: { gedraaid: 0, gedraaid30: 0, opGrens: 0, wisselKant: 0, gekanteld: 0, rugGedraaid: 0, rugOpzij: 0, gemDraaiing: 0 } };
  let lastSide = 0;
  // voetstand per voet op een greep (einde rustfase); apart voor een been in kikkerstand (heup voorbij spreiden)
  const voet = { alle: { tenen: 0, binnen: 0, buiten: 0 }, kikkerBeen: { tenen: 0, binnen: 0, buiten: 0 },
    // gehaald? hoek tussen de echte voet (enkel → bal) en de gewenste richting van die stand; op de tenen is ~15–30°
    // normaal (voet steiler gezet zodat de tenen uit de wand blijven, placeFoot)
    afwijkingGem: { tenen: 0, binnen: 0, buiten: 0 }, afwijkingBoven30: { tenen: 0, binnen: 0, buiten: 0 } };
  let prev = null, prevHip = null, last = null, lastF = 0;
  const standBeelden = []; // beeldnummer aan het einde van elke rustfase (voor een raster van standen)
  // Stap 5 – bewegen: per zet (zet + rust erna) de hoogste draaisnelheid van knie/elleboog (rond de lijn gewricht → pols/
  // enkel) en van het bekken (draaien), omklappen (> 45° in één beeld) of terugdraaien (eerst ≥ 30° de ene kant op, dan ≥ 30°
  // terug) van een knie/elleboog tijdens de zet, echte sprongen (een bot draait in één beeld > 15° én > 2× zoveel als in het
  // beeld ervoor en erna: een piek, geen snelle vloeiende beweging), onmogelijke beelden tijdens de zet en in de rust erna.
  const perZet = [];
  let zr = null, pelPrev = null;
  const sw = {}; // per ledemaat: vorige richting, opgetelde draaiing (+/−), grootste uitslag per kant
  let rot2 = null, rot1 = null, sprongen = 0, sprongMax = 0;
  const sprongBij = [];
  const onFrame = (phase, i, fno) => {
    const { m, q } = measure(c, prev, prevHip);
    lastF = fno;
    prev = q;
    prevHip = { pos: m.hipPos, vel: m.hipVel };
    last = m;
    if (i >= 0 && (!zr || zr.zet !== i)) {
      zr = { zet: i, ledemaat: beta[i][0], techVoor: perZet.length ? perZet[perZet.length - 1].techNa : '-', techNa: '-',
        zetBeelden: 0, zetOnm: 0, rustOnm: 0, knieMax: 0, elleboogMax: 0, bekkenMax: 0, omklap: 0, terug: 0 };
      perZet.push(zr);
      for (const k of LIMBS) sw[k] = { d: null, acc: 0, hi: 0, lo: 0, flip: false, back: false };
    }
    if (zr) {
      const onm = m.rom.some((x) => x[2] === 2);
      if (phase === 'zet') { zr.zetBeelden++; if (onm) zr.zetOnm++; } else if (onm) zr.rustOnm++;
      zr.techNa = c.stance ? c.stance.tech : '-';
      for (const k of LIMBS) {
        const d = m[k + 'Dir'], ax = m[k + 'Axis'], s = sw[k];
        if (d && s.d) {
          const a = s.d.angleTo(d) * DEG, sg = Math.sign(new THREE.Vector3().crossVectors(s.d, d).dot(ax)) || 1;
          if (isHand(k)) zr.elleboogMax = Math.max(zr.elleboogMax, a / dt); else zr.knieMax = Math.max(zr.knieMax, a / dt);
          if (phase === 'zet') {
            if (a > 45) s.flip = true;
            s.acc += sg * a; s.hi = Math.max(s.hi, s.acc); s.lo = Math.min(s.lo, s.acc);
            if ((s.hi >= 30 && s.acc <= s.hi - 30) || (s.lo <= -30 && s.acc >= s.lo + 30)) s.back = true;
          }
        }
        s.d = d ? d.clone() : null;
      }
      zr.omklap = LIMBS.filter((k) => sw[k].flip).length;
      zr.terug = LIMBS.filter((k) => sw[k].back).length;
      if (pelPrev != null) { let dy = Math.abs(m.pelYaw - pelPrev); if (dy > 180) dy = 360 - dy; zr.bekkenMax = Math.max(zr.bekkenMax, dy / dt); }
    }
    pelPrev = m.pelYaw;
    const r0 = m.boneRot;
    if (rot2 && rot1 && r0) rot1.forEach((x, b) => {
      if (x > 15 && x > 2 * Math.max(rot2[b], r0[b])) { sprongen++; sprongMax = Math.max(sprongMax, x); if (sprongBij.length < 12) sprongBij.push(`${i}:${Math.round(x)}:${BONE_NAMES[b]}`); }
    });
    rot2 = rot1; rot1 = r0;
    const t = tally[phase];
    t.frames++;
    if (m.pop > 20) popBones[m.popBone] = (popBones[m.popBone] || 0) + 1;
    if (m.thruHold > 0.02) hitParts[m.holdPart] = (hitParts[m.holdPart] || 0) + 1;
    if (m.safety) erdoor[phase].vangnet++;
    if (m.safetyFb) erdoor[phase].vangnetGrens++;
    if (m.push > 0) erdoor[phase].push++;           // (beelden met: lichaam van de wand geduwd,
    if (m.clav > 0.01) erdoor[phase].sleutelbeen++; //  sleutelbeen > 1 cm bijgeschoven,
    if (m.steep > 0) erdoor[phase].steiler++;       //  een voet steiler gezet)
    if (m.thruWall > TOUCH) {
      const e = erdoor[phase], cm = (m.thruWall - TOUCH) * 100;
      e.beelden++; e.cms += cm * dt;
      e.delen[m.wallPart] = (e.delen[m.wallPart] || 0) + 1;
      if (cm > e.diepsteCm) { e.diepsteCm = cm; e.diepsteZet = i; }
      if (e.zetten.length < 12 && !e.zetten.includes(i)) e.zetten.push(i);
    }
    const seen = new Set(), seenU = new Set(); // links en rechts samen: % beelden waarin dat gewricht te ver gaat
    for (const [name, over, level] of m.rom) {
      const k = name.replace(/^(lh|rh|lf|rf)\./, '');
      const r = rom[k] || (rom[k] = { rust: 0, zet: 0, rustU: 0, zetU: 0, max: 0, waar: [] });
      if (!seen.has(k)) r[phase]++;
      seen.add(k);
      if (level === 2 && !seenU.has(k)) { r[phase + 'U']++; seenU.add(k); }
      if (over > r.max) r.max = over;
      if (r.waar.length < 4 && !r.waar.includes(i)) r.waar.push(i);
    }
    for (const [k, f] of Object.entries(CHECKS)) {
      if (f(m)) {
        t[k]++;
        if (!worst[k]) worst[k] = [];
        if (worst[k].length < 6 && !worst[k].includes(i)) worst[k].push(i);
      }
    }
    for (const lvl of ['norm', 'uiterst']) for (const k of CAUSES) sevSum[phase][lvl][k] += m.sev[lvl][k] || 0;
    for (const n of ['lf', 'rf']) {
      if (!m[n + 'OnHold']) continue;
      legs.frames++;
      if (Math.abs(m[n + 'HipRot']) > 100) legs.dij100++;
      if (m[n + 'AnkleAboveHip'] > 0) legs.enkelBoven++;
    }
    hipZ.push(m.hipWall);
    // score voor "slechtste beeld": voorbij uiterst telt 3× zwaarder dan voorbij de norm
    const score = CAUSES.reduce((s, k) => s + (m.sev.norm[k] || 0) + 3 * (m.sev.uiterst[k] || 0), 0);
    const b = byMove.get(i);
    if (!b || score > b.score) {
      const top = [...m.rom].sort((x, y) => (y[3] > 0 ? 100 + y[3] : y[1]) - (x[3] > 0 ? 100 + x[3] : x[1])).slice(0, 3)
        .map(([nm, o, l]) => `${nm} +${Math.round(o)}${l === 2 ? '!' : ''}`);
      if (m.sev.norm.botsing > 0) top.push(`botsing ${(m.sev.norm.botsing / BOTSING_W).toFixed(1)} cm`);
      byMove.set(i, { f: fno, zet: i, fase: phase, score: Math.round(score), waarom: top.join(', ') });
    }
  };
  // 3. Per stand (einde van elke rustfase): welk oordeel krijgt de houding? = kloof regels ↔ lichaam
  // Voorbij het EIGEN bereik van dit personage (lenigheid L): grens = norm + (L − 1)·(uiterst − norm); met
  // [over, overU] = graden voorbij norm/uiterst is (uiterst − norm) = over − overU.
  const L = c.anat ? c.anat.lenig : 1;
  const beyondOwn = (x) => x[1] > (x[1] - x[3]) * (L - 1) + TOL;
  const onStance = (i) => {
    if (!last) return;
    standBeelden[i] = lastF;
    stances.n++;
    const lvl = Math.max(0, ...last.rom.map((x) => x[2]));
    if (lvl === 2) { stances.onmogelijk++; if (stances.waar.length < 12) stances.waar.push(i); }
    if (lvl >= 1) stances.extreem++;
    if (last.rom.some(beyondOwn)) stances.eigen++;
    const high = ['lf', 'rf'].some((n) => last[n + 'OnHold'] && last[n + 'AnkleAboveHip'] > 0);
    if (high) { stances.hoog++; if (lvl === 2) stances.hoogOnm++; }
    else if (lvl === 2) { stances.laagOnm++; if (stances.laagWaar.length < 16) stances.laagWaar.push(i); }
    if (c.anat) {
      // bekken t.o.v. de wand: draaien (rond verticaal) en zijwaarts kantelen; rug t.o.v. het bekken
      const Pr = (c.standF || IDENT).dirToLocal(c.anat.axes(c.B.hips).r); // (standframe)
      const yaw = Math.atan2(-Pr.z, Pr.x) * DEG, roll = Math.asin(Math.max(-1, Math.min(1, Pr.y))) * DEG;
      // Ingedraaid = meer dan 15° + 0,5° (stap 5b): de techniek "frontaal" mag tot precies 15° draaien (stance.js TECH.front)
      // en de oplosser komt daar in ~1/3 van de standen exact op uit; zonder marge besliste afrondingsruis of zo'n stand als
      // ingedraaid telde (zelfde beta: 41 / 54 / 62% bij herhaling). Op de grens wordt apart geteld.
      if (Math.abs(yaw) > 15.5) stances.bekken.gedraaid++;
      else if (Math.abs(yaw) >= 14.5) stances.bekken.opGrens++;
      if (Math.abs(yaw) > 30) stances.bekken.gedraaid30++;
      stances.bekken.gemDraaiing += Math.abs(yaw);
      const side = Math.abs(yaw) > 15.5 ? Math.sign(yaw) : 0;
      if (side) { if (lastSide && side !== lastSide) stances.bekken.wisselKant++; lastSide = side; }
      if (Math.abs(roll) > 10) stances.bekken.gekanteld++;
      if (last.ang && Math.abs(last.ang.spine.rot) > 10) stances.bekken.rugGedraaid++;
      if (last.ang && Math.abs(last.ang.spine.lat) > 10) stances.bekken.rugOpzij++;
    }
    // kikkerstand = heup gebogen en ver gespreid (spreiden voorbij de norm)
    const frog = last.rom.filter((x) => x[0].endsWith('heup.spreiden'));
    if (frog.length) {
      stances.kikker++;
      if (frog.some((x) => x[2] === 2)) stances.kikkerOnm++;
      if (frog.some(beyondOwn)) stances.kikkerEigen++;
    }
    for (const n of ['lf', 'rf']) {
      if (!c.limbs[n].hold || !c.footPsi) continue;
      const psi = c.footPsi(n), v = footVariant(psi);
      voet.alle[v]++;
      if (frog.some((x) => x[0] === n + '.heup.spreiden')) voet.kikkerBeen[v]++;
      const ft = footTargets(c.limbs[n].hold, SIDE[n], !!c.footVar[n]?.shared, psi, c.footSize);
      const miss = wp(c.B[n][3]).sub(wp(c.B[n][2])).angleTo(ft.toe.sub(ft.ankle)) * DEG;
      voet.afwijkingGem[v] += miss;
      if (miss > 30) voet.afwijkingBoven30[v]++;
    }
  };
  const frames = play(c, beta, { dt, settle, maxMoves }, onFrame, onStance);
  for (const v of Object.keys(voet.alle)) voet.afwijkingGem[v] = Math.round(voet.afwijkingGem[v] / Math.max(voet.alle[v], 1));
  const pct = (t) => Object.fromEntries(Object.keys(CHECKS).map((k) => [k, +(100 * t[k] / Math.max(t.frames, 1)).toFixed(1)]));
  // per gewricht: % beelden voorbij de norm (rust/zet), waarvan voorbij uiterst, ergste graden, voorbeeldzetten
  const fr = (ph) => Math.max(tally[ph].frames, 1);
  const bereik = Object.fromEntries(Object.entries(rom).sort((a, b) => (b[1].rust + b[1].zet) - (a[1].rust + a[1].zet)).map(([k, r]) =>
    [k, `${(100 * r.rust / fr('rust')).toFixed(1)}/${(100 * r.zet / fr('zet')).toFixed(1)}% (onmogelijk ${(100 * r.rustU / fr('rust')).toFixed(1)}/${(100 * r.zetU / fr('zet')).toFixed(1)}%) max +${r.max.toFixed(0)}° (zet ${r.waar.join(',')})`]));
  // ernst: gemiddelde per beeld, per oorzaak
  const ernst = {};
  for (const ph of ['rust', 'zet']) {
    ernst[ph] = {};
    for (const lvl of ['norm', 'uiterst']) {
      const o = Object.fromEntries(CAUSES.map((k) => [k, +(sevSum[ph][lvl][k] / fr(ph)).toFixed(1)]));
      o.totaal = +CAUSES.reduce((s, k) => s + o[k], 0).toFixed(1);
      if (lvl === 'uiterst') delete o.botsing;
      ernst[ph][lvl] = o;
    }
  }
  const slechtste = [...byMove.values()].sort((a, b) => b.score - a.score).slice(0, worstN);
  // bewegen (stap 5): samenvatting over de zetten
  const zq = (k) => { const xs = perZet.map((z) => z[k]); return `${Math.round(quant(xs, 0.5))}/${Math.round(quant(xs, 0.9))}/${Math.round(Math.max(0, ...xs))}`; };
  const bewegen = {
    zetten: perZet.length, sprongen, sprongMax: Math.round(sprongMax), sprongBij,
    // °/s mediaan/p90/max over de zetten (hoogste per zet)
    knieMax: zq('knieMax'), elleboogMax: zq('elleboogMax'), bekkenMax: zq('bekkenMax'),
    zettenMetOmklap: perZet.filter((z) => z.omklap).length, zettenMetTerugdraaien: perZet.filter((z) => z.terug).length,
    zettenMetOnmogelijk: perZet.filter((z) => z.zetOnm).length, techWissels: perZet.filter((z) => z.techVoor !== z.techNa).length,
    onmogelijkBijTechWissel: perZet.filter((z) => z.techVoor !== z.techNa).reduce((s, z) => s + z.zetOnm, 0),
    onmogelijkZonderWissel: perZet.filter((z) => z.techVoor === z.techNa).reduce((s, z) => s + z.zetOnm, 0),
    slechtsteZetten: [...perZet].sort((a, b) => (b.zetOnm + b.rustOnm + 5 * b.omklap) - (a.zetOnm + a.rustOnm + 5 * a.omklap)).slice(0, 8)
      .filter((z) => z.zetOnm + z.rustOnm + z.omklap > 0)
      .map((z) => `zet ${z.zet} ${z.ledemaat} ${z.techVoor}→${z.techNa}: onmogelijk ${z.zetOnm}/${z.zetBeelden} zet, ${z.rustOnm} rust; omklap ${z.omklap}, terug ${z.terug}`),
  };
  for (const e of Object.values(erdoor)) { e.cms = +e.cms.toFixed(2); e.diepsteCm = +e.diepsteCm.toFixed(2); }
  return {
    personage: key, gouden, beelden: frames, rust: pct(tally.rust), zet: pct(tally.zet), ernst, erdoor,
    standen: { aantal: stances.n, onmogelijkPct: +(100 * stances.onmogelijk / Math.max(stances.n, 1)).toFixed(1),
      extreemPct: +(100 * stances.extreem / Math.max(stances.n, 1)).toFixed(1), lenig: L,
      voorbijEigenPct: +(100 * stances.eigen / Math.max(stances.n, 1)).toFixed(1),
      kikker: `${stances.kikker} (onmogelijk ${stances.kikkerOnm}, voorbij eigen bereik ${stances.kikkerEigen})`,
      onmogelijkBij: stances.waar,
      // doel van stap 3: standen ZONDER enkel boven het heupgewricht (met = spelregel, stap 4)
      zonderHoog: { aantal: stances.n - stances.hoog, onmogelijk: stances.laagOnm,
        onmogelijkPct: +(100 * stances.laagOnm / Math.max(stances.n - stances.hoog, 1)).toFixed(1), bij: stances.laagWaar },
      metHoog: { aantal: stances.hoog, onmogelijk: stances.hoogOnm },
      bekken: { ...stances.bekken, gedraaidPct: +(100 * stances.bekken.gedraaid / Math.max(stances.n, 1)).toFixed(0),
        gedraaid30Pct: +(100 * stances.bekken.gedraaid30 / Math.max(stances.n, 1)).toFixed(0),
        opGrensPct: +(100 * stances.bekken.opGrens / Math.max(stances.n, 1)).toFixed(0),
        gemDraaiing: Math.round(stances.bekken.gemDraaiing / Math.max(stances.n, 1)) } },
    voetstand: voet,
    benen: { beelden: legs.frames, dijVerdraaidPct: +(100 * legs.dij100 / Math.max(legs.frames, 1)).toFixed(1),
      enkelBovenHeupPct: +(100 * legs.enkelBoven / Math.max(legs.frames, 1)).toFixed(1) },
    heupWandCm: { p10: Math.round(100 * quant(hipZ, 0.1)), mediaan: Math.round(100 * quant(hipZ, 0.5)), p90: Math.round(100 * quant(hipZ, 0.9)) },
    bereik, slechtste, voorbeelden: worst, verspringt: popBones, doorGreepDeel: hitParts, standBeelden, bewegen, perZet,
  };
}

// Korte samenvatting van een audit (de cijfers die stap 3 opvolgt), rust/zet waar het per beeld is
export function kort(r) {
  const s = r.standen, rz = (k) => `${r.rust[k]}/${r.zet[k]}`;
  return {
    onmogelijkZonderHoog: `${s.zonderHoog.onmogelijk}/${s.zonderHoog.aantal} (${s.zonderHoog.onmogelijkPct}%)`,
    onmogelijkMetHoog: `${s.metHoog.onmogelijk}/${s.metHoog.aantal}`, standenOnmogelijk: s.onmogelijkPct, kikker: s.kikker,
    bekken: s.bekken, ernstUiterst: `${r.ernst.rust.uiterst.totaal}/${r.ernst.zet.uiterst.totaal}`,
    ernstNorm: `${r.ernst.rust.norm.totaal}/${r.ernst.zet.norm.totaal}`,
    onmogelijk: rz('onmogelijk'), dijVerdraaid: rz('dijVerdraaid'), knieNaarBinnen: rz('knieNaarBinnen'),
    knieNaarBinnenFout: rz('knieNaarBinnenFout'),
    knieAchterstevoren: rz('knieAchterstevoren'), armDoorRomp: rz('armDoorRomp'), doorWand: rz('doorWand'),
    doorGreep: rz('doorGreep'), knieInWand: rz('knieInWand'), beenDoorBeen: rz('beenDoorBeen'), beenDoorBeenSamen: rz('beenDoorBeenSamen'),
    onderarmDoorDij: rz('onderarmDoorDij'), onderarmen: rz('onderarmen'), verspringen: rz('verspringen'), schokt: rz('lichaamSchokt'),
    erdoorWand: r.erdoor && `${r.erdoor.rust.beelden}/${r.erdoor.zet.beelden} beelden, ${r.erdoor.rust.cms}/${r.erdoor.zet.cms} cm·s, diepst ${Math.max(r.erdoor.rust.diepsteCm, r.erdoor.zet.diepsteCm)} cm`,
    vangnet: r.erdoor && `${r.erdoor.rust.vangnet}/${r.erdoor.zet.vangnet} beelden (zonder vrije stand binnen bereik ${r.erdoor.rust.vangnetGrens}/${r.erdoor.zet.vangnetGrens})`,
    andereVangnetten: r.erdoor && `rust/zet beelden: duwen ${r.erdoor.rust.push}/${r.erdoor.zet.push}, sleutelbeen ${r.erdoor.rust.sleutelbeen}/${r.erdoor.zet.sleutelbeen}, voet steiler ${r.erdoor.rust.steiler}/${r.erdoor.zet.steiler}`,
    heupWand: r.heupWandCm, slechtste: r.slechtste.slice(0, 3).map((x) => `zet ${x.zet} ${x.fase} ${x.score}: ${x.waarom}`),
    bewegen: r.bewegen && { sprongen: `${r.bewegen.sprongen} (max ${r.bewegen.sprongMax}°)`, knie: r.bewegen.knieMax, elleboog: r.bewegen.elleboogMax,
      bekken: r.bewegen.bekkenMax, omklap: r.bewegen.zettenMetOmklap, terug: r.bewegen.zettenMetTerugdraaien, zetten: r.bewegen.zetten },
  };
}

// Meting bewaren onder een label (localStorage), om later voor/na te vergelijken:
//   const { runAudit, compareAudits } = await import('/tools/poseAudit.js'); await runAudit('na');
export async function runAudit(tag, opts) {
  const r = await audit(opts);
  const all = JSON.parse(localStorage.getItem('audits') || '{}');
  const { rust, zet, bereik, ernst, standen, voetstand, benen, heupWandCm, slechtste, gouden, bewegen } = r;
  all[tag + ':' + r.personage] = { rust, zet, bereik, ernst, standen, voetstand, benen, heupWandCm, slechtste, gouden: gouden.ok, bewegen };
  localStorage.setItem('audits', JSON.stringify(all));
  return r;
}
// Tabel per check voor twee labels (bv. 'voor-stap1' en 'na'), alleen wat verschilt; ernst en standen erbij
export function compareAudits(a, b, personage = charKey()) {
  const all = JSON.parse(localStorage.getItem('audits') || '{}');
  const A = all[a + ':' + personage], Bm = all[b + ':' + personage];
  if (!A || !Bm) return 'meting ontbreekt';
  const rows = {};
  for (const k of Object.keys(Bm.rust)) {
    const x = `${A.rust[k] ?? '-'}/${A.zet[k] ?? '-'}`, y = `${Bm.rust[k]}/${Bm.zet[k]}`;
    if (x !== y) rows[k] = `${x} → ${y}`;
  }
  if (A.ernst && Bm.ernst) {
    for (const lvl of ['norm', 'uiterst']) for (const k of [...CAUSES, 'totaal']) {
      if (Bm.ernst.rust[lvl][k] === undefined) continue;
      const x = `${A.ernst.rust[lvl][k]}/${A.ernst.zet[lvl][k]}`, y = `${Bm.ernst.rust[lvl][k]}/${Bm.ernst.zet[lvl][k]}`;
      if (x !== y) rows[`ernst ${lvl} ${k}`] = `${x} → ${y}`;
    }
  }
  for (const k of ['standen', 'benen', 'heupWandCm', 'voetstand']) if (A[k] && Bm[k]) rows[k] = `${JSON.stringify(A[k])} → ${JSON.stringify(Bm[k])}`;
  // per gewricht (bereik): alleen wat verschilt, kort (rust/zet % voorbij norm)
  const kort = (s) => (s ? s.split(' (')[0] : '-');
  for (const k of new Set([...Object.keys(A.bereik || {}), ...Object.keys(Bm.bereik || {})])) {
    const x = kort(A.bereik?.[k]), y = kort(Bm.bereik?.[k]);
    if (x !== y) rows['bereik ' + k] = `${x} → ${y}`;
  }
  return rows;
}

// Raster met de slechtste beelden (r = uitkomst van audit, of een bewaarde meting): speelt de beta opnieuw af en
// maakt bij elk gekozen beeld een momentopname. Daarna saveSheet('naam.png') om het als bestand te bewaren.
export async function worstSheet(list, { title = '', cols = 5, view = 'side', dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber;
  await c.loading;
  const key = charKey(), beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key));
  const want = new Map(list.map((w, k) => [w.f, { ...w, rank: k + 1 }]));
  const cv = document.querySelector('#app canvas');
  const W = 360, H = 400, TOP = title ? 34 : 0, rows = Math.ceil(list.length / cols);
  let grid = document.getElementById('sheet');
  if (!grid) {
    grid = document.createElement('canvas');
    grid.id = 'sheet';
    grid.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#222;max-width:100vw;max-height:100vh';
    document.body.appendChild(grid);
  }
  grid.width = cols * W; grid.height = rows * H + TOP;
  const g = grid.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, grid.width, grid.height);
  if (title) { g.fillStyle = '#fff'; g.font = 'bold 22px sans-serif'; g.fillText(title, 10, 25); }
  game.overview(true); // camera niet laten volgen
  const V = game.camera.position.constructor;
  const off = { front: new V(0.0, 0.35, 2.4), side: new V(1.5, 0.45, 2.1), close: new V(0.9, 0.5, 1.6) }[view];
  const wrap = (text, x, y, maxW, lh) => {
    let line = '';
    for (const word of text.split(' ')) {
      const t = line ? line + ' ' + word : word;
      if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = word; } else line = t;
    }
    if (line) g.fillText(line, x, y);
  };
  let slot = 0;
  play(c, beta, { dt, settle, maxMoves: Infinity }, (phase, i, fno) => {
    const w = want.get(fno);
    if (!w) return;
    const h = c.hip;
    game.camera.position.copy(h).add(off);
    game.controls.target.set(h.x, h.y + 0.2, 0.1);
    game.controls.update();
    game.render();
    const sw = cv.width, sh = cv.height, s = Math.min(sw / W, sh / H) * 0.7;
    const cw = W * s, ch = H * s, x0 = (w.rank - 1) % cols * W, y0 = TOP + Math.floor((w.rank - 1) / cols) * H;
    g.drawImage(cv, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x0, y0, W, H);
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x0, y0, W, 66);
    g.fillStyle = '#ff0'; g.font = 'bold 15px sans-serif';
    g.fillText(`#${w.rank} ${key.replace('.glb', '')} zet ${w.zet} (${w.fase}) ernst ${w.score}`, x0 + 6, y0 + 18);
    g.fillStyle = '#fff'; g.font = '12px sans-serif';
    wrap(w.waarom || '', x0 + 6, y0 + 35, W - 12, 14);
    slot++;
  });
  game.overview(false);
  return `${slot}/${list.length} beelden`;
}
// Filmstrook (stap 5): per zet `cols` momenten van het begin van de zet tot het landen (+ een beeld rust), met een vaste
// camera (vanaf de heup bij het begin van de zet), één rij per instelling van climber.fix (bv. met/zonder look). Daarna
// saveSheet('naam.png').   await PA.moveStrip([21, 34], { variants: [['zonder look', { look: false }], ['nu', {}]] })
// (De vroegere schakelaars pelvis/front/keys/turnRate/feet bestaan niet meer: vergelijken met stap 2–5 kan alleen nog met
// een oude commit.)
export async function moveStrip(zetten, { variants = [['nu', {}]], cols = 8, title = '',
  view = 'side', dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber;
  await c.loading;
  const key = charKey(), beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key)), keep = { ...c.fix };
  const cv = document.querySelector('#app canvas');
  const W = 250, H = 300, TOP = 40, LEFT = 110, rows = zetten.length * variants.length;
  let grid = document.getElementById('sheet');
  if (!grid) {
    grid = document.createElement('canvas');
    grid.id = 'sheet';
    grid.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#222;max-width:100vw;max-height:100vh';
    document.body.appendChild(grid);
  }
  grid.width = LEFT + cols * W; grid.height = TOP + rows * H;
  const g = grid.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, grid.width, grid.height);
  g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif';
  g.fillText(title || `${key.replace('.glb', '')} – zetten van begin tot landen`, 10, 26);
  game.overview(true);
  const V = game.camera.position.constructor;
  const off = { front: new V(0.0, 0.35, 2.4), side: new V(1.5, 0.45, 2.1), close: new V(0.9, 0.5, 1.6) }[view];
  const still = { x: 0, y: 0 }, want = new Set(zetten);
  const shoot = (row, col, label, cam) => {
    game.camera.position.copy(cam.pos);
    game.controls.target.copy(cam.target);
    game.controls.update();
    game.render();
    const sw = cv.width, sh = cv.height, sc = Math.min(sw / W, sh / H) * 0.62, cw = W * sc, ch = H * sc;
    const x0 = LEFT + col * W, y0 = TOP + row * H;
    g.drawImage(cv, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x0, y0, W, H);
    const bad = c.anat ? c.anat.violations(c.anat.angles()).filter((x) => x[2] === 2) : [];
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x0, y0, W, bad.length ? 34 : 18);
    g.fillStyle = '#ff0'; g.font = 'bold 12px sans-serif'; g.fillText(label, x0 + 4, y0 + 13);
    if (bad.length) { g.fillStyle = '#f66'; g.font = '11px sans-serif'; g.fillText('ONMOGELIJK: ' + bad.map((x) => x[0]).join(', ').slice(0, 40), x0 + 4, y0 + 28); }
    g.strokeStyle = '#555'; g.strokeRect(x0 + 0.5, y0 + 0.5, W - 1, H - 1);
  };
  try {
    variants.forEach(([vname, fx], vi) => {
      Object.assign(c.fix, keep, fx);
      c.reset(game.wall.startFor(key));
      for (let t = 0; t < 1; t += dt) c.update(dt, still);
      const last = Math.max(...zetten);
      for (let i = 0; i <= Math.min(last, beta.length - 1); i++) {
        const [n, h, w] = beta[i];
        const techA = c.stance ? c.stance.tech : '-';
        if (!c.startMove(n, h).ok) break;
        if (want.has(i)) {
          const row = zetten.indexOf(i) * variants.length + vi, m = c.limbs[n].move;
          const nf = Math.ceil((m.prep0 + m.motion) / dt) + 1, at = new Set();
          for (let k = 0; k < cols - 1; k++) at.add(Math.round((k * (nf - 1)) / (cols - 2)));
          const hp = c.hip.clone(), cam = { pos: hp.clone().add(off), target: new V(hp.x, hp.y + 0.2, 0.1) };
          let f = 0, col = 0;
          for (let t = 0; c.limbs[n].move && t < 5; t += dt, f++) {
            c.update(dt, still);
            const mv = c.limbs[n].move;
            if (at.has(f) && col < cols - 1) shoot(row, col++, `${vname} · ${mv ? (mv.prep > 0 ? 'gewicht' : 'reiken ' + Math.round(100 * mv.t) + '%') : 'geland'}`, cam);
          }
          if (col < cols - 1) shoot(row, col++, `${vname} · geland`, cam); // (korte zet: minder beelden dan geschat)
          for (let t = 0; t < 0.4; t += dt) c.update(dt, still);
          shoot(row, cols - 1, `${vname} · rust`, cam);
          g.fillStyle = '#fff'; g.font = 'bold 13px sans-serif';
          const y = TOP + row * H + 20;
          g.fillText(`zet ${i} (${n})`, 6, y); g.font = '12px sans-serif';
          g.fillText(vname, 6, y + 18);
          g.fillText(`${techA} →`, 6, y + 36); g.fillText(`${c.stance ? c.stance.tech : '-'}`, 6, y + 52);
          for (let t = 0; t < Math.max(w ?? settle, settle) - 0.4; t += dt) c.update(dt, still);
        } else {
          for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
          for (let t = 0; t < Math.max(w ?? settle, settle); t += dt) c.update(dt, still);
        }
        if (c.state !== 'climbing') break;
      }
    });
  } finally { Object.assign(c.fix, keep); game.overview(false); }
  return `${rows} rijen × ${cols}`;
}
// Raster als PNG bewaren via een lokaal hulpje (zie de projectnotities): POST naar 127.0.0.1:8125
export async function saveSheet(name, port = 8125) {
  const grid = document.getElementById('sheet');
  const blob = await new Promise((r) => grid.toBlob(r, 'image/png'));
  const res = await fetch(`http://127.0.0.1:${port}/save?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
  return res.text();
}
export const unsheet = () => document.getElementById('sheet')?.remove();

// Speel de beta af tot vlak na zet `upto` (of halverwege die zet met mid = true), zonder beeld: om één moment
// te onderzoeken (c.anat.angles(), c.anat.violations(), ...).
export function stepTo(upto, { mid = false, dt = 1 / 30 } = {}) {
  const c = game.climber, key = game.charFile;
  const beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key)), still = { x: 0, y: 0 };
  c.reset(game.wall.startFor(key));
  for (let t = 0; t < 1; t += dt) c.update(dt, still);
  for (let i = 0; i < Math.min(upto, beta.length); i++) {
    const [n, h, w] = beta[i];
    c.startMove(n, h);
    const last = mid && i === upto - 1;
    for (let t = 0; c.limbs[n].move && t < 5; t += dt) { if (last && c.limbs[n].move.t > 0.5) break; c.update(dt, still); }
    if (!last) for (let t = 0; t < Math.max(w ?? 0.8, 0.8); t += dt) c.update(dt, still);
  }
  return beta[upto - 1];
}
// ---------- Bekken ingedraaid of frontaal? (stap 3b) ----------
// Kost per beengewricht zoals solveLeg ze rekent (anatomy.js), om te zien welk gewricht een stand duur maakt
function legJointCosts(an, a) {
  const R = an.range('leg', a);
  return { heupBuigen: jointCost(a.flex, R.flex[0], R.flex[1], 50), heupSpreiden: jointCost(a.abd, R.abd[0], R.abd[1], 10),
    heupRotatie: jointCost(a.rot, R.rot[0], R.rot[1], HIP_ROT_MID), knie: jointCost(a.kflex, 0, R.kflex[1], 60) };
}
const r2 = (x) => +x.toFixed(2);
// Dezelfde stand (zelfde invoer als in het spel) opnieuw oplossen zonder vorige stand (geen hysterese, geen
// omdraaikost): vrij, alleen frontaal (|draaien| ≤ 10°) en alleen ingedraaid (≥ 15° links of rechts, de goedkoopste).
function probeStance(c, S, st) {
  const S0 = { ...S, prev: null };
  const vrij = solveStance(c, S0), front = solveStance(c, S0, { yawLim: [-10, 10] });
  const rin = solveStance(c, S0, { yawLim: TECH_YAW['rechts in'] }), lin = solveStance(c, S0, { yawLim: TECH_YAW['links in'] });
  const inn = rin.cost <= lin.cost ? rin : lin;
  const yaw = (x) => Math.round(x.par[3] / DEG_R);
  const legs = (x) => Object.fromEntries(Object.entries(x.legs || {}).map(([n, l]) =>
    [n, Object.fromEntries(Object.entries(legJointCosts(c.anat, l.angles)).map(([k, v]) => [k, r2(v)]))]));
  // kostposten: frontaal − ingedraaid (> 0 = frontaal duurder door die post)
  const parts = Object.fromEntries(Object.keys(front.parts).map((k) => [k, r2(front.parts[k] - inn.parts[k])]));
  const lf = legs(front), li = legs(inn), joints = {};
  for (const n of Object.keys(lf)) for (const k of Object.keys(lf[n])) joints[k] = r2((joints[k] || 0) + lf[n][k] - (li[n]?.[k] || 0));
  return { gekozen: { yaw: yaw(st), tech: st.tech, cost: st.cost }, vrij: { yaw: yaw(vrij), cost: vrij.cost },
    frontaal: { yaw: yaw(front), cost: front.cost, parts: front.parts, benen: lf },
    ingedraaid: { yaw: yaw(inn), cost: inn.cost, parts: inn.parts, benen: li },
    verschil: r2(front.cost - inn.cost), posten: parts, gewrichten: joints };
}
const DEG_R = Math.PI / 180;
// Bij welke stand (index van de zet in de beta) hoort een oplossing? De stand van zet i wordt opgelost in het eerste
// beeld van zet i (startMove is al gebeurd, onFrame nog niet) en eventueel opnieuw tijdens zet i of de rust erna.
function tracker(c) {
  let cur = -1, phase = 'rust';
  return {
    onFrame: (ph, i) => { phase = ph; cur = i; },
    idx: () => (phase === 'rust' && LIMBS.some((n) => c.limbs[n].move) ? cur + 1 : cur),
  };
}

// Alle standen van de beta: waarom wint indraaien? Samenvatting + per stand (zet = index in de beta, 0 = eerste zet).
// Duurt ~3× een audit (4 extra oplossingen per stand): starten zonder te wachten.
export async function diagnose({ dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber;
  await c.loading;
  const beta = (game.wall.betaFor(charKey()) || game.wall.pathFor?.(charKey()));
  const tr = tracker(c), per = new Map();
  c.stanceProbe = (S, st) => { if (S.holds.lf || S.holds.rf) per.set(tr.idx(), probeStance(c, S, st)); };
  try { play(c, beta, { dt, settle, maxMoves: Infinity }, tr.onFrame); }
  finally { c.stanceProbe = null; }
  const all = [...per.entries()].map(([zet, d]) => ({ zet, ...d }));
  const n = all.length, pct = (f) => Math.round((100 * all.filter(f).length) / Math.max(n, 1));
  const avg = (get) => r2(all.reduce((s, d) => s + get(d), 0) / Math.max(n, 1));
  const keys = (o) => Object.keys(o || {});
  const posten = Object.fromEntries(keys(all[0]?.posten).map((k) => [k, avg((d) => d.posten[k])]));
  const gewrichten = Object.fromEntries(['heupBuigen', 'heupSpreiden', 'heupRotatie', 'knie'].map((k) => [k, avg((d) => d.gewrichten[k] || 0)]));
  const ds = all.map((d) => d.verschil);
  return {
    standen: n, lenig: c.anat.lenig,
    gekozenGedraaidPct: pct((d) => Math.abs(d.gekozen.yaw) > 15), vrijGedraaidPct: pct((d) => Math.abs(d.vrij.yaw) > 15),
    // hoe vaak is ingedraaid goedkoper dan frontaal, en met hoeveel
    ingedraaidGoedkoperPct: pct((d) => d.verschil > 0), duidelijkGoedkoperPct: pct((d) => d.verschil > 1),
    verschil: { p25: r2(quant(ds, 0.25)), mediaan: r2(quant(ds, 0.5)), p75: r2(quant(ds, 0.75)) },
    // gekozen ingedraaid terwijl frontaal (zonder vorige stand) goedkoper is = hysterese / omdraaikost
    plakt: pct((d) => Math.abs(d.gekozen.yaw) > 15 && d.verschil <= 0), vorigeWon: pct((d) => d.gekozen.tech === 'vorige'),
    frontaalOnmogelijk: pct((d) => d.frontaal.parts.benen > 20), posten, gewrichten, per: all };
}

// Raster van N willekeurige rustmomenten (vast zaad, zelfde momenten bij elke run; Megan: zetten 5, 16, 25, 34, 37,
// 44, 58, 67, 75, 80, 93, 103), van achter en iets van boven. Per tegel: bekkendraaiing, afstand heup–wand, kanteling,
// techniek, voetstand, hoge voet; met diag ook frontaal vs. ingedraaid (kost zonder vorige stand). Daarna
// saveSheet('naam.png'). Geeft per moment de cijfers terug (zelfde als op de tegel).
export async function restSheet({ N = 12, seed = 20261204, cols = 4, title = '', diag = true, dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber;
  await c.loading;
  const key = charKey(), beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key));
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const chunk = beta.length / N, pick = [];
  for (let k = 0; k < N; k++) pick.push(Math.min(beta.length, Math.floor(k * chunk + rnd() * chunk) + 1));
  const cv = document.querySelector('#app canvas');
  const W = 360, H = 440, TOP = 50, rows = Math.ceil(N / cols);
  let grid = document.getElementById('sheet');
  if (!grid) {
    grid = document.createElement('canvas');
    grid.id = 'sheet';
    grid.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#222;max-width:100vw;max-height:100vh';
    document.body.appendChild(grid);
  }
  grid.width = cols * W; grid.height = rows * H + TOP;
  const g = grid.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, grid.width, grid.height);
  g.fillStyle = '#fff'; g.font = 'bold 22px sans-serif';
  g.fillText(title || `${key.replace('.glb', '')} – ${N} willekeurige rustmomenten`, 10, 25);
  g.font = '13px sans-serif';
  g.fillText('bekken: hoeveel graden ingedraaid (0 = recht naar de wand), afstand heup–wand, techniek die de oplosser koos, voetstand links/rechts' +
    (diag ? '; kost frontaal vs. ingedraaid (zonder vorige stand)' : ''), 10, 43);
  game.overview(true);
  const want = new Set(pick.map((z) => z - 1)), out = [];
  const tr = tracker(c), probes = new Map();
  if (diag) c.stanceProbe = (S, st) => { const i = tr.idx(); if (want.has(i) && (S.holds.lf || S.holds.rf)) probes.set(i, probeStance(c, S, st)); };
  let k = 0;
  try {
    play(c, beta, { dt, settle, maxMoves: Infinity }, tr.onFrame, (i) => {
      if (!want.has(i)) return;
      const h = c.hip, x = c.pel ? c.pel.x : [0, 0, 0.3, 0, 0];
      game.camera.position.set(h.x, h.y + 0.8, h.z + 2.2);
      game.controls.target.set(h.x, h.y + 0.1, 0.1);
      game.controls.update();
      game.render();
      const sw = cv.width, sh = cv.height, sc = Math.min(sw / W, sh / H) * 0.75, cw = W * sc, ch = H * sc;
      const x0 = (k % cols) * W, y0 = TOP + Math.floor(k / cols) * H;
      g.drawImage(cv, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x0, y0, W, H);
      const yaw = Math.round(x[3] / DEG_R), roll = Math.round(x[4] / DEG_R), z = Math.round(100 * x[2]);
      const feet = ['lf', 'rf'].map((n) => (c.limbs[n].hold && c.footPsi ? footVariant(c.footPsi(n)) : '–')).join('/');
      const high = ['lf', 'rf'].filter((n) => c.limbs[n].hold && heightOf(wp(c.B[n][2])) > heightOf(wp(c.B[n][0])));
      const d = probes.get(i);
      const row = { zet: i + 1, yaw, z, roll, tech: c.stance?.tech, voeten: feet, hoog: high, diag: d };
      out.push(row);
      const turn = Math.abs(yaw) < 5 ? 'recht' : `${Math.abs(yaw)}° ingedraaid (${yaw > 0 ? 'rechter' : 'linker'}heup naar de wand)`;
      const lines = [`heup ${z} cm van de wand · kantel ${roll}° · techniek: ${row.tech}`,
        `voeten ${feet}${high.length ? ' · HOGE VOET (' + high.join(',') + ')' : ''}`];
      if (d) {
        const top = Object.entries(d.posten).filter(([, v]) => Math.abs(v) >= 0.3).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
          .slice(0, 2).map(([p, v]) => `${p} ${v > 0 ? '+' : ''}${v.toFixed(1)}`).join(', ');
        lines.push(`frontaal ${d.frontaal.cost.toFixed(1)} · in ${d.ingedraaid.yaw}° ${d.ingedraaid.cost.toFixed(1)}${top ? ' (' + top + ')' : ''}`);
      }
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(x0, y0, W, 20 + 15 * lines.length);
      g.fillStyle = '#ff0'; g.font = 'bold 14px sans-serif';
      g.fillText(`#${k + 1} zet ${i + 1} (rust): ${turn}`, x0 + 5, y0 + 16);
      g.fillStyle = '#fff'; g.font = '12px sans-serif';
      lines.forEach((t, j) => g.fillText(t, x0 + 5, y0 + 32 + 15 * j));
      g.strokeStyle = '#555'; g.strokeRect(x0 + 0.5, y0 + 0.5, W - 1, H - 1);
      k++;
    });
  } finally { c.stanceProbe = null; game.overview(false); }
  return out;
}
// Per stand (index van de zet): hoeveel rustbeelden iets onmogelijks tonen, met de techniek vóór → na en de beenhoeken
// (heup buigen/spreiden/rotatie, knie) die de oplosser per stand wou vs. wat het beeld toont. Om te zien of het been
// per beeld de gekozen stand niet haalt (kniegeheugen tijdens overgangen, stap 5).
export function restReport({ dt = 1 / 30, settle = 0.8 } = {}) {
  const c = game.climber, key = charKey(), beta = (game.wall.betaFor(key) || game.wall.pathFor?.(key)), still = { x: 0, y: 0 };
  const fmt = (a) => [a.flex, a.abd, a.rot, a.kflex].map(Math.round).join('/');
  const tech = (st) => (st ? `${st.tech} ${Math.round(st.par[3] / DEG_R)}°` : '-');
  c.reset(game.wall.startFor(key));
  for (let t = 0; t < 1; t += dt) c.update(dt, still);
  const out = [];
  let prev = null;
  for (let i = 0; i < beta.length; i++) {
    const [n, h, w] = beta[i];
    if (!c.startMove(n, h).ok) break;
    for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
    let bad = 0, frames = 0, worst = '';
    for (let t = 0; t < Math.max(w ?? settle, settle); t += dt) {
      c.update(dt, still);
      frames++;
      const v = c.anat.violations(c.anat.angles()).filter((x) => x[2] === 2);
      if (v.length) { bad++; worst = v.map((x) => `${x[0]} +${Math.round(x[3])}`).join(', '); }
    }
    const st = c.stance, ang = c.anat.angles();
    if (bad) {
      const legs = Object.entries(st?.legs || {}).map(([f, l]) => `${f} ${fmt(l.angles)} → ${fmt(ang[f])}`).join('; ');
      const high = ['lf', 'rf'].some((f) => c.limbs[f].hold && heightOf(wp(c.B[f][2])) > heightOf(wp(c.B[f][0])));
      out.push(`${i} ${n} ${bad}/${frames}${high ? ' HOOG' : ''} ${prev} → ${tech(st)} | ${worst} | ${legs}`);
    }
    prev = tech(st);
    if (c.state !== 'climbing') break;
  }
  return out;
}
// A/B: dezelfde audit met twee instellingen van climber.fix (clav, dqs, torso, look), bewaard onder twee labels.
//   await PA.abAudit(['bekken-m3b', { front: false }], ['bekken-3b', { front: true }])
export async function abAudit([tagA, fixA], [tagB, fixB], opts) {
  const c = game.climber, keep = { ...c.fix }, out = {};
  const short = (r) => {
    const k = kort(r), b = k.bekken;
    return { gedraaid: `${b.gedraaid}/${r.standen.aantal} (${b.gedraaidPct}%), >30°: ${b.gedraaid30Pct}%, wissel ${b.wisselKant}`,
      zonderHoog: k.onmogelijkZonderHoog, metHoog: k.onmogelijkMetHoog, kikker: k.kikker, onmogelijk: k.onmogelijk,
      ernstUiterst: k.ernstUiterst, ernstNorm: k.ernstNorm, dijVerdraaid: k.dijVerdraaid, knieAchterstevoren: k.knieAchterstevoren,
      doorWand: k.doorWand, verspringen: k.verspringen, knieNaarBinnen: k.knieNaarBinnen, knieNaarBinnenFout: k.knieNaarBinnenFout,
      knieInWand: k.knieInWand, doorGreep: k.doorGreep, armDoorRomp: k.armDoorRomp,
      heupWand: `${k.heupWand.p10}/${k.heupWand.mediaan}/${k.heupWand.p90}`, gouden: r.gouden.ok, bewegen: k.bewegen };
  };
  try {
    for (const [tag, fx] of [[tagA, fixA], [tagB, fixB]]) { Object.assign(c.fix, keep, fx); out[tag] = short(await runAudit(tag, opts)); }
  } finally { Object.assign(c.fix, keep); }
  return out;
}
