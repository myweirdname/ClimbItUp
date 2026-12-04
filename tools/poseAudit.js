// Houdingscontrole (meetlat voor echtheid). In de console van het spel:
//   const { audit } = await import('/tools/poseAudit.js'); await audit();
// Speelt de beta van de computerklimmer af met het huidige personage en telt per beeld (30/s) hoe vaak
// het lichaam iets doet wat een mens niet (graag) doet. Gescheiden voor "in rust" en "tijdens een zet".
import * as THREE from 'three';
import { wp, twistOf, bodySegments, penetration } from '../src/rig.js';
import { LIMBS, isHand } from '../src/climber.js';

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
  // Armen: elleboog hoort omlaag en wat naar buiten/achter te wijzen (bij armen boven het hoofd: opzij-achter),
  // niet omhoog of naar de wand ("kippenvleugel"). Referentie = (opzij 0.3, omlaag 1, van de wand af 0.6).
  for (const n of ['lh', 'rh']) {
    const [s, e, w] = B[n].map(wp);
    const j = jointDir(s, e, w);
    if (j.dir) {
      const ref = perp(V(SIDE[n] * 0.3, -1, 0.6).normalize(), j.axis);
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
      out[n + 'KneeBack'] = j.dir.z > 0.35 ? 1 : 0;           // wijst van de wand af = knie achterstevoren
      out[n + 'KneeIn'] = j.dir.x * SIDE[n] < -0.3 ? 1 : 0;   // knie naar binnen (X-benen)
      out[n + 'KneeOut'] = Math.atan2(Math.abs(j.dir.x), -j.dir.z) * DEG; // 0 = naar de wand, 90 = plat opzij
      out[n + 'KneeBend'] = 1 - h.distanceTo(f) / (h.distanceTo(k) + k.distanceTo(f));
    }
    out[n + 'KneeWall'] = k.z;
  }
  // Draaiing van bovenarm/dij rond de eigen as t.o.v. de ruststand: groot = huidplooien ("candy wrapper")
  const tw = (b) => { const t = twistOf(b, B.bind.get(b)); return Math.abs(Math.atan2(Math.sin(t), Math.cos(t))) * DEG; };
  out.armTwist = Math.max(tw(B.lh[0]), tw(B.rh[0]));
  out.legTwist = Math.max(tw(B.lf[0]), tw(B.rf[0]));
  // Botsingen: welk lichaamsdeel steekt het diepst in een greep of de wand (cm)
  const holds = game.wall.holds;
  let thruHold = 0, thruWall = 0, holdPart = '';
  for (const [name, a, b, r, limb] of bodySegments(B)) {
    const l = limb && c.limbs[limb];
    const skip = l ? [l.hold, l.move && l.move.hold].filter(Boolean) : null;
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
  return { m: out, q };
}

// Wat telt als "fout" (drempels bewust ruim: alleen echt vreemde dingen)
const CHECKS = {
  kippenvleugel: (m) => ['lh', 'rh'].some((n) => m[n + 'Wing']),
  elleboogVreemd: (m) => ['lh', 'rh'].some((n) => m[n + 'Elbow'] > 100), // oude maat (onbetrouwbaar bij arm schuin omhoog)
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
  armVerdraaid: (m) => m.armTwist > 75,
  doorGreep: (m) => m.thruHold > 0.02,   // lichaamsdeel > 2 cm in een greep
  doorWand: (m) => m.thruWall > 0.02,    // lichaamsdeel > 2 cm in de wand
  rompAchterover: (m) => m.torsoLean > 25,
  dijVerdraaid: (m) => m.legTwist > 60,
};

export async function audit({ dt = 1 / 30, settle = 0.8, maxMoves = Infinity } = {}) {
  const c = game.climber;
  await c.loading;
  const key = new URLSearchParams(location.search).get('char') || 'Megan.glb';
  const beta = game.wall.betaFor(key);
  if (!beta || !c.B) return 'geen beta of geen echt personage';
  const still = { x: 0, y: 0 };
  const tally = { rust: { frames: 0 }, zet: { frames: 0 } };
  for (const t of Object.values(tally)) for (const k of Object.keys(CHECKS)) t[k] = 0;
  const worst = {}, popBones = {}, hitParts = {};
  let prev = null, prevHip = null;
  const frame = (phase, i) => {
    c.update(dt, still);
    const { m, q } = measure(c, prev, prevHip);
    prev = q;
    prevHip = { pos: m.hipPos, vel: m.hipVel };
    const t = tally[phase];
    t.frames++;
    if (m.pop > 20) popBones[m.popBone] = (popBones[m.popBone] || 0) + 1;
    if (m.thruHold > 0.02) hitParts[m.holdPart] = (hitParts[m.holdPart] || 0) + 1;
    for (const [k, f] of Object.entries(CHECKS)) {
      if (f(m)) {
        t[k]++;
        if (!worst[k]) worst[k] = [];
        if (worst[k].length < 6 && !worst[k].includes(i)) worst[k].push(i);
      }
    }
  };
  c.reset(game.wall.startFor(key));
  prev = null;
  prevHip = null;
  for (let t = 0; t < 1; t += dt) frame('rust', -1);
  const n = Math.min(beta.length, maxMoves);
  for (let i = 0; i < n; i++) {
    const [limb, hold, wait] = beta[i];
    if (!c.startMove(limb, hold).ok) break;
    for (let t = 0; c.limbs[limb].move && t < 5; t += dt) frame('zet', i);
    for (let t = 0; t < Math.max(wait ?? settle, settle); t += dt) frame('rust', i);
    if (c.state !== 'climbing') break;
  }
  const pct = (t) => Object.fromEntries(Object.keys(CHECKS).map((k) => [k, +(100 * t[k] / Math.max(t.frames, 1)).toFixed(1)]));
  return { personage: key, rust: pct(tally.rust), zet: pct(tally.zet), voorbeelden: worst, verspringt: popBones, doorGreepDeel: hitParts };
}
