// Houdingscontrole (meetlat voor echtheid). In de console van het spel:
//   const { audit } = await import('/tools/poseAudit.js'); await audit();
// Speelt de beta van de computerklimmer af met het huidige personage en telt per beeld (30/s) hoe vaak
// het lichaam iets doet wat een mens niet (graag) doet. Gescheiden voor "in rust" en "tijdens een zet".
import * as THREE from 'three';
import { wp, bodySegments, penetration, footVariant, footTargets } from '../src/rig.js';
import { LIMBS, isHand } from '../src/climber.js';
import { TOL } from '../src/anatomy.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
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

// Afstand van punt p tot lijnstuk a-b
function segDist(p, a, b) {
  const ab = b.clone().sub(a), t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / ab.lengthSq()));
  return p.distanceTo(a.clone().addScaledVector(ab, t));
}

export function measure(c, prevQ, prevHip) {
  const B = c.B, out = {};
  const head = wp(B.body[2][0]), chest = wp(B.body[1][0]), hips = wp(B.hips);
  // Richtingen t.o.v. het lichaam (borst voor de armen, bekken voor de benen), niet t.o.v. de wand: het lichaam
  // kan draaien. Zonder anatomisch model: de wand (rechts = +x, omhoog = +y, naar voren = -z).
  const wall = { r: V(1, 0, 0), u: V(0, 1, 0), f: V(0, 0, -1) };
  const T = c.anat ? c.anat.axes(c.anat.chest) : wall, P = c.anat ? c.anat.axes(B.hips) : wall;
  const inF = (F, x, y, z) => F.r.clone().multiplyScalar(x).addScaledVector(F.u, y).addScaledVector(F.f, z);
  // Armen: elleboog hoort omlaag en wat naar buiten/achter te wijzen (bij armen boven het hoofd: opzij-achter),
  // niet omhoog of naar de wand ("kippenvleugel"). Referentie = (opzij 0.3, omlaag 1, van de wand af 0.6).
  for (const n of ['lh', 'rh']) {
    const [s, e, w] = B[n].map(wp);
    const j = jointDir(s, e, w);
    if (j.dir) {
      const ref = perp(inF(T, SIDE[n] * 0.3, -1, -0.6).normalize(), j.axis);
      out[n + 'Elbow'] = angleTo(j.dir, ref); // 0 = natuurlijk, 90 = dwars, 180 = omgekeerd
    }
    // Kippenvleugel zoals klimmers hem kennen: elleboog is het hoogste punt van de arm en staat boven de schouder
    out[n + 'Wing'] = e.y > s.y + 0.04 && e.y > w.y + 0.02 ? 1 : 0;
    out[n + 'ElbowWall'] = e.z;                  // elleboog in de wand?
    out[n + 'HandHead'] = w.distanceTo(head);    // hand door het gezicht?
    out[n + 'ArmTorso'] = Math.min(segDist(e, hips, head), segDist(w, hips, head)); // arm door de romp?
  }
  // Benen: de klimmer kijkt naar de wand, dus een knie buigt anatomisch naar de wand toe; dicht bij de wand
  // draait hij naar buiten (heup open). Fout = knie die van de wand af wijst (achterstevoren) of naar binnen.
  for (const n of ['lf', 'rf']) {
    const [h, k, f] = B[n].slice(0, 3).map(wp);
    const j = jointDir(h, k, f);
    if (j.dir) {
      const fw = j.dir.dot(P.f), lat = j.dir.dot(P.r) * SIDE[n];
      out[n + 'KneeBack'] = fw < -0.35 ? 1 : 0;           // wijst naar achter (t.o.v. het bekken) = achterstevoren
      out[n + 'KneeIn'] = lat < -0.3 ? 1 : 0;             // knie naar binnen (X-benen)
      out[n + 'KneeOut'] = Math.atan2(Math.abs(lat), fw) * DEG; // 0 = naar voren, 90 = plat opzij
      out[n + 'KneeBend'] = 1 - h.distanceTo(f) / (h.distanceTo(k) + k.distanceTo(f));
    }
    out[n + 'KneeWall'] = k.z;
  }
  // Botsingen: welk lichaamsdeel steekt het diepst in een greep of de wand (cm)
  const holds = game.wall.holds;
  let thruHold = 0, thruWall = 0, holdPart = '';
  for (const [name, a, b, r, limb] of bodySegments(B)) {
    const l = limb && c.limbs[limb];
    const skip = l ? [l.hold, l.move && l.move.hold, l.move && l.move.fromHold].filter(Boolean) : null;
    const p = penetration(a, b, r, holds, skip);
    if (p.hold > thruHold) { thruHold = p.hold; holdPart = name; }
    thruWall = Math.max(thruWall, p.wall);
  }
  out.thruHold = thruHold;
  out.thruWall = thruWall;
  out.holdPart = holdPart;
  // Romp achterover: hoek van heup→borst t.o.v. verticaal, naar achter (van de wand af) positief
  out.torsoLean = Math.atan2(chest.z - hips.z, chest.y - hips.y) * DEG;
  out.headWall = head.z;
  out.chestWall = chest.z;
  out.hipWall = hips.z;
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
  // Gewrichten buiten het menselijk bewegingsbereik (anatomisch model, src/anatomy.js):
  // [naam, graden voorbij norm, niveau 1 extreem / 2 onmogelijk, graden voorbij uiterst]
  out.ang = c.anat ? c.anat.angles() : null;
  out.rom = c.anat ? c.anat.violations(out.ang) : [];
  // Benen met de voet op een greep: heuprotatie (ISB) en enkel t.o.v. het heupgewricht
  for (const n of ['lf', 'rf']) {
    out[n + 'OnHold'] = !!c.limbs[n].hold;
    out[n + 'AnkleAboveHip'] = wp(B[n][2]).y - wp(B[n][0]).y; // > 0 = enkel boven het heupgewricht (m)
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
    ['lf', 'rf'].reduce((s, n) => s + Math.max(0, 0.04 - out[n + 'KneeWall']), 0));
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

// Wat telt als "fout" (drempels bewust ruim: alleen echt vreemde dingen)
const CHECKS = {
  kippenvleugel: (m) => ['lh', 'rh'].some((n) => m[n + 'Wing']),
  elleboogInWand: (m) => ['lh', 'rh'].some((n) => m[n + 'ElbowWall'] < 0.04),
  handDoorHoofd: (m) => ['lh', 'rh'].some((n) => m[n + 'HandHead'] < 0.13),
  armDoorRomp: (m) => ['lh', 'rh'].some((n) => m[n + 'ArmTorso'] < 0.07),
  knieAchterstevoren: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeBack'] && m[n + 'KneeBend'] > 0.05),
  kikkerExtreem: (m) => ['lf', 'rf'].every((n) => m[n + 'KneeOut'] > 85 && m[n + 'KneeBend'] > 0.2),
  knieNaarBinnen: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeIn'] && m[n + 'KneeBend'] > 0.1),
  knieInWand: (m) => ['lf', 'rf'].some((n) => m[n + 'KneeWall'] < 0.04),
  lichaamInWand: (m) => m.headWall < 0.1 || m.chestWall < 0.1 || m.hipWall < 0.12,
  verspringen: (m) => m.pop > 20, // > 600°/s
  lichaamSchokt: (m) => m.hipJerk > 0.012, // snelheid verandert > 0,36 m/s in één beeld (1/30 s)
  doorGreep: (m) => m.thruHold > 0.02,   // lichaamsdeel > 2 cm in een greep
  doorWand: (m) => m.thruWall > 0.02,    // lichaamsdeel > 2 cm in de wand
  rompAchterover: (m) => m.torsoLean > 25,
  buitenBereik: (m) => m.rom.length > 0,               // een gewricht > 5° voorbij de norm (extreem of erger)
  onmogelijk: (m) => m.rom.some((x) => x[2] === 2),    // een gewricht > 5° voorbij uiterst (geen mens kan dit)
  // dij meer dan 100° om haar as gedraaid (heuprotatie volgens ISB): knie wijst achteruit/omlaag
  dijVerdraaid: (m) => ['lf', 'rf'].some((n) => Math.abs(m[n + 'HipRot']) > 100),
  // enkel van een voet op een greep boven het heupgewricht (spelregel FOOT_ABOVE_HIP laat het toe)
  enkelBovenHeup: (m) => ['lf', 'rf'].some((n) => m[n + 'OnHold'] && m[n + 'AnkleAboveHip'] > 0),
};

const charKey = () => new URLSearchParams(location.search).get('char') || 'Megan.glb';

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

const quant = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

export async function audit({ dt = 1 / 30, settle = 0.8, maxMoves = Infinity, worstN = 10 } = {}) {
  const c = game.climber;
  await c.loading;
  const key = charKey();
  const beta = game.wall.betaFor(key);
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
  const stances = { n: 0, onmogelijk: 0, extreem: 0, eigen: 0, kikker: 0, kikkerOnm: 0, kikkerEigen: 0, waar: [],
    // apart: standen met een enkel boven het heupgewricht (spelregel FOOT_ABOVE_HIP = stap 4) en zonder
    hoog: 0, hoogOnm: 0, laagOnm: 0, laagWaar: [],
    // bekken en rug (stap 3): hoe vaak ingedraaid / gekanteld, en de rughoeken
    bekken: { gedraaid: 0, gekanteld: 0, rugGedraaid: 0, rugOpzij: 0 } };
  // voetstand per voet op een greep (einde rustfase); apart voor een been in kikkerstand (heup voorbij spreiden)
  const voet = { alle: { tenen: 0, binnen: 0, buiten: 0 }, kikkerBeen: { tenen: 0, binnen: 0, buiten: 0 },
    // gehaald? hoek tussen de echte voet (enkel → bal) en de gewenste richting van die stand; op de tenen is ~15–30°
    // normaal (voet steiler gezet zodat de tenen uit de wand blijven, placeFoot)
    afwijkingGem: { tenen: 0, binnen: 0, buiten: 0 }, afwijkingBoven30: { tenen: 0, binnen: 0, buiten: 0 } };
  let prev = null, prevHip = null, last = null, lastF = 0;
  const standBeelden = []; // beeldnummer aan het einde van elke rustfase (voor een raster van standen)
  const onFrame = (phase, i, fno) => {
    const { m, q } = measure(c, prev, prevHip);
    lastF = fno;
    prev = q;
    prevHip = { pos: m.hipPos, vel: m.hipVel };
    last = m;
    const t = tally[phase];
    t.frames++;
    if (m.pop > 20) popBones[m.popBone] = (popBones[m.popBone] || 0) + 1;
    if (m.thruHold > 0.02) hitParts[m.holdPart] = (hitParts[m.holdPart] || 0) + 1;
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
      const P = c.anat.axes(c.B.hips), yaw = Math.atan2(-P.r.z, P.r.x) * DEG, roll = Math.asin(Math.max(-1, Math.min(1, P.r.y))) * DEG;
      if (Math.abs(yaw) > 15) stances.bekken.gedraaid++;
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
  return {
    personage: key, gouden, beelden: frames, rust: pct(tally.rust), zet: pct(tally.zet), ernst,
    standen: { aantal: stances.n, onmogelijkPct: +(100 * stances.onmogelijk / Math.max(stances.n, 1)).toFixed(1),
      extreemPct: +(100 * stances.extreem / Math.max(stances.n, 1)).toFixed(1), lenig: L,
      voorbijEigenPct: +(100 * stances.eigen / Math.max(stances.n, 1)).toFixed(1),
      kikker: `${stances.kikker} (onmogelijk ${stances.kikkerOnm}, voorbij eigen bereik ${stances.kikkerEigen})`,
      onmogelijkBij: stances.waar,
      // doel van stap 3: standen ZONDER enkel boven het heupgewricht (met = spelregel, stap 4)
      zonderHoog: { aantal: stances.n - stances.hoog, onmogelijk: stances.laagOnm,
        onmogelijkPct: +(100 * stances.laagOnm / Math.max(stances.n - stances.hoog, 1)).toFixed(1), bij: stances.laagWaar },
      metHoog: { aantal: stances.hoog, onmogelijk: stances.hoogOnm },
      bekken: stances.bekken },
    voetstand: voet,
    benen: { beelden: legs.frames, dijVerdraaidPct: +(100 * legs.dij100 / Math.max(legs.frames, 1)).toFixed(1),
      enkelBovenHeupPct: +(100 * legs.enkelBoven / Math.max(legs.frames, 1)).toFixed(1) },
    heupWandCm: { p10: Math.round(100 * quant(hipZ, 0.1)), mediaan: Math.round(100 * quant(hipZ, 0.5)), p90: Math.round(100 * quant(hipZ, 0.9)) },
    bereik, slechtste, voorbeelden: worst, verspringt: popBones, doorGreepDeel: hitParts, standBeelden,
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
    knieAchterstevoren: rz('knieAchterstevoren'), armDoorRomp: rz('armDoorRomp'), doorWand: rz('doorWand'),
    doorGreep: rz('doorGreep'), knieInWand: rz('knieInWand'), verspringen: rz('verspringen'), schokt: rz('lichaamSchokt'),
    heupWand: r.heupWandCm, slechtste: r.slechtste.slice(0, 3).map((x) => `zet ${x.zet} ${x.fase} ${x.score}: ${x.waarom}`),
  };
}

// Meting bewaren onder een label (localStorage), om later voor/na te vergelijken:
//   const { runAudit, compareAudits } = await import('/tools/poseAudit.js'); await runAudit('na');
export async function runAudit(tag, opts) {
  const r = await audit(opts);
  const all = JSON.parse(localStorage.getItem('audits') || '{}');
  const { rust, zet, bereik, ernst, standen, voetstand, benen, heupWandCm, slechtste, gouden } = r;
  all[tag + ':' + r.personage] = { rust, zet, bereik, ernst, standen, voetstand, benen, heupWandCm, slechtste, gouden: gouden.ok };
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
  const key = charKey(), beta = game.wall.betaFor(key);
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
  const c = game.climber, key = new URLSearchParams(location.search).get('char') || 'Megan.glb';
  const beta = game.wall.betaFor(key), still = { x: 0, y: 0 };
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
