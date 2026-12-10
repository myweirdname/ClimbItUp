/*
 * Bewegen tussen standen: de geplande overgang (sleutelhoudingen) en de paden van hand en voet.
 *
 * Plaats in de keten: regels (rules.js) → kaart (reach.js) → houding per stand (stance.js) → OVERGANG (dit bestand) →
 * beeld per beeld (rigClimber.js pose, body/limbs.js, body/feet.js).
 *
 * Bij een nieuwe stand (begin van een zet, of het heupdoel verschuift in rust) plant planKeys één keer drie houdingen:
 *   A  = zoals het lichaam nu staat,
 *   A' = gewicht verplaatst (einde van PREP: het vrije ledemaat houdt zijn oude greep nog vast, maar zijn schouder-/
 *        heupgewricht moet de nieuwe greep kunnen bereiken) – opgelost met stance.js,
 *   B  = de stand na de zet (this.stance, al opgelost).
 * Bekken en rug (de 9 getallen van stance.js PAR) gaan als minimum-jerk-krommen (Flash & Hogan 1985) door A → A' → B,
 * met een menselijke draaisnelheid (KEY_TURN_RATE). Per knie/elleboog wordt de hoek rond de lijn gewricht → pols/enkel
 * (de "swivel", Tolani, Goswami & Badler 2000) gepland met een kortste-pad-zoektocht over tijdstippen × 36 standen:
 * ongemak volgens het gewrichtsmodel (anatomy.js) + botsing (wand, grepen, romp, en sinds audit stap 5 ook de eigen
 * ledematen: been–been, onderarm–dij) + draaien. Gaan de benen door elkaar, dan wijkt het goedkoopste been uit. Vindt een
 * knie geen weg zonder de wand (rond de as: aan de ene kant de wand, aan de andere een onmogelijke heup), dan leunt het
 * bekken in dat stuk van de overgang gepland verder van de wand, en kan dat niet (armen al gestrekt) dan buigt het pad van
 * de voet die verzet even van de wand weg en omlaag. De voetstand van een staande voet draait mee.
 * Een hand/voet die verzet volgt een minimum-jerk-pad met een kleine boog van de wand, om andere grepen heen (pathLift)
 * en om schouder/hoofd/heup heen (planDetour).
 * Per beeld leest het lichaam de plannen uit: keyPelvis (bekken + rug), keyDir (knie/elleboog), movePath (hand/voet).
 *
 * Opbouw van planKeys (planKeysGen, in deze volgorde; elk stuk is apart aan te passen, bv. voor schuine wanden of een dak):
 *   1. planKeyBody  – klok, tussenhouding A', kromme van bekken + rug, voetstand van een staande voet → KeyPlanning
 *   2. planDetours  – omweg van de hand/voet die verzet om schouder/hoofd of heupgewricht
 *   3. planLimbs    – knie-/elleboogpad per ledemaat (planLimb), benen uit elkaars weg
 *   4. planLean     – knie geen weg zonder wand: leunen (leanMore), herpositioneren (planStretch), voetpad buigen (planDip)
 *   5. measurePlan  – wat het plan nog door de wand (wallMiss) / voorbij het uiterste bereik (anatMiss) stuurt
 * KeyPlanning = de overgang in opbouw: wat die stukken delen (klok, kromme P, plan kp) en de vragen die ze stellen (lichaam op
 * tijd tau, gewricht en pols/enkel, knie/elleboog volgens plan, kost per stand rond de as). Geen spel nodig: alleen de klimmer
 * (lichaamsmaten, grepen, wand via wallShape.js).
 *
 * Methoden van RigClimber (util.js addMethods): `this` is de klimmer. Houdt bij: keyPlan, keyTau, pel (bekken/rug nu).
 */
import * as THREE from 'three';
import { LIMBS, isHand } from '../rules.js';
import { LIM, carry, beyond, TOL } from '../anatomy.js';
import { HOLD_RADIUS } from '../holds.js';
import { wristTarget, footTargets, penetration, holdsNear, gripPair, SEG_R, LIMB_R } from '../rig.js';
import { solveStanceGen, bodyAt, NEUTRAL, HIP_Z } from '../stance.js';
import { SIDE, PAIR, segSeg, smoothDampArr, runSync } from '../util.js';
import { wall, SAFE } from '../wallShape.js';
import { clearKnee, clearElbow } from './clear.js';
import { IDENT } from '../frame.js';

const DEG = THREE.MathUtils.degToRad;
export const PREP = 0.25;      // deel van een zet waarin eerst het gewicht verschuift (hand/voet houdt nog vast)
export const HAND_ARC = 0.04, FOOT_ARC = 0.05; // m: kleine boog van de wand af tijdens het reiken / stappen
// Hoeveel het pad van een bewegende hand/voet van de wand weg moet om niet door andere grepen te gaan:
// per greep vlak naast het rechte pad een "bult" (cos²) rond het punt waar het pad er het dichtst langs komt.
// pts = punten van het ledemaat t.o.v. pols/enkel met hun dikte (voet: enkel + tenen). Geeft lift(e) (m, langs de normaal van
// het standframe F: x, y = in het wandvlak, z = van de wand weg; natuurlijke wand = wereld).
export function pathLift(from, to, holds, skip, pts, arc, F = IDENT) {
  if (!F.ident) {
    from = F.toLocal(from); to = F.toLocal(to);
    holds = holds.filter((h) => !skip.includes(h)).map((h) => ({ pos: F.toLocal(h.pos), type: h.type }));
    skip = []; pts = pts.map(([off, r]) => [F.dirToLocal(off), r]);
  }
  const dx = to.x - from.x, dy = to.y - from.y, len2 = Math.max(dx * dx + dy * dy, 1e-9), len = Math.sqrt(len2);
  const bumps = [];
  for (const h of holds) {
    if (skip.includes(h)) continue;
    const s = THREE.MathUtils.clamp(((h.pos.x - from.x) * dx + (h.pos.y - from.y) * dy) / len2, 0, 1);
    for (const [off, r] of pts) {
      const px = from.x + dx * s + off.x, py = from.y + dy * s + off.y;
      const dxy = Math.hypot(px - h.pos.x, py - h.pos.y), R = HOLD_RADIUS[h.type] + r;
      if (dxy >= R) continue;
      const zBase = from.z + (to.z - from.z) * s + Math.sin(Math.PI * s) * arc + off.z;
      const need = h.pos.z + Math.sqrt(R * R - dxy * dxy) - zBase;
      if (need > 0) bumps.push({ s, need, w: Math.min(0.5, 0.12 + R / Math.max(len, 0.05)) });
    }
  }
  if (!bumps.length) return null;
  return (e) => {
    let z = 0;
    for (const b of bumps) {
      const x = Math.abs(e - b.s);
      if (x < b.w) z = Math.max(z, b.need * Math.cos((Math.PI * x) / (2 * b.w)) ** 2);
    }
    return z * Math.min(1, e / 0.12, (1 - e) / 0.12); // vertrekken en aankomen op de greep zelf
  };
}
const PEL_SMOOTH = 0.35; // s: hoe vloeiend bekken en rug naar de houding van een nieuwe stand gaan (stance.js)
// Een knie draait niet langs standen die meer dan zoveel graden (heup + knie samen) buiten het menselijk bereik liggen
// (anders zwaait hij bij een omdraaiend bekken "achterlangs", dij 130° verdraaid)
export const PATH_HARD = 25;
// ---------- Bewegen via sleutelhoudingen (planKeys) ----------
const KEY_REST = 0.5;  // s: kleine geplande overgang in rust (heupdoel > 10 cm verschoven, pijltjes)
// °/s: hoogste draaisnelheid van bekken en rug tijdens een geplande overgang. Met minimum jerk over de zetduur alleen kwam
// een techniekwissel van 50–75° tot 190°/s en draaide A' (in ~0,2 s gewicht verplaatsen) tot 240°/s; 100°/s oogde niet te snel.
const KEY_TURN_RATE = 100;
const KEY_WIDE = 0.25; // m: in de tussenhouding A' mag het bekken zoveel van het heupdoel van de regels staan
// Knie-/elleboogpad (planKeys): KEY_STAGES tijdstippen; KEY_SMOOTH = kost per (90°)² draaien tussen twee tijdstippen
// (zelfde schaal als jointCost: 0,3 = aan de normgrens; een botsing = COLLIDE 150). (Een aantrekking naar de knie-/
// elleboogstand van A' gaf knieën die even heen en terug draaiden; het lichaam van A' telt mee via de geplande kromme.)
const KEY_STAGES = 10, KEY_SMOOTH = 8;
const KEY_HOLD = 20; // het vrije ledemaat houdt tijdens het gewicht verplaatsen nog vast: per (90°)² weg van zijn stand in A
const KEY_END = 1;   // eindstand: voorkeur voor de knie-/elleboogstand die de oplosser per stand (B) koos, per (90°)²
// De eindstand blijft de hele rust staan (≥ 0,8 s ≈ 8 tijdstippen), een tussenstand maar één tijdstip: ongemak of botsing
// in de eindstand telt KEY_STAY keer (anders bleef een knie liever onmogelijk staan dan even langs een greep te gaan)
const KEY_STAY = 8;
// °/s: zo snel draait een knie/elleboog hoogstens rond zijn as tijdens een geplande overgang (anders "springt" hij liever
// 180° in een tiende van een seconde dan even een greep of de wand te raken)
const KEY_RATE = 360;
// Kniepad: een stand voorbij het uiterste bereik (onmogelijk volgens de meetlat) kost meer dan een botsing (COLLIDE 150)
const IMPOSSIBLE = 300;
// Eigen lichaam (audit stap 5, C2): dij/scheen niet door het andere been, onderarm niet door een dij. Asafstand (as tot as)
// kleiner dan SELF_GAP kost SELF_COST per tijdstip. Bewust lager dan een botsing met wand/greep (COLLIDE 150) en met een eigen
// kost i.p.v. "niet vrij": met 150 (en 6 cm) week een been liever uit met een heup voorbij haar uiterste grens (Megan
// onmogelijk tijdens zetten 1,4 → 3,0%); 20 ≈ een gewricht ~15° voorbij de norm: uitwijken mag ongemakkelijk zijn, niet onmogelijk.
// 3,5 cm: net boven de meetlatgrens "door elkaar" (3 cm); 6 cm verbood ook gewone houdingen met de benen dicht bij elkaar.
const SELF_GAP = 0.035, SELF_COST = 20;
// Leunen (zie planKeys): knie dichter dan LEAN_SEE bij de wand → bekken verder weg, LEAN_GAIN × wat tot LEAN_AIM ontbreekt
// (bekken 1 cm verder schuift de knie minder dan 1 cm), hoogstens LEAN_MAX; bult minstens ±LEAN_HALF s breed; LEAN_N monsters
const LEAN_SEE = 0.07, LEAN_AIM = 0.1, LEAN_GAIN = 1.5, LEAN_MAX = 0.25, LEAN_HALF = 0.25, LEAN_N = 40, LEAN_ITER = 4;
// m: een vasthoudende arm blijft bij het leunen minstens zoveel korter dan gestrekt (een arm die tijdens de overgang gestrekt
// raakt, wisselt van elleboogstand naar draaiing van de bovenarm: de arm sprong dan 15–20° in één beeld)
const LEAN_SLACK = 0.03;
// Voetpad buigen (zie planKeys): even van de wand weg én omlaag (elk DIP_GAIN × wat de knie mist), hoogstens DIP_MAX, zolang
// de enkel binnen DIP_REACH × de beenlengte van het heupgewricht blijft
const DIP_GAIN = 1.5, DIP_MAX = 0.22, DIP_REACH = 0.98;
// Herpositioneren ("niets door de wand", 2026-12-08): kan het bekken niet verder van de wand leunen (armen al bijna gestrekt),
// dan gaat het heupgewricht van het been dat botst even van zijn enkel weg (het been strekt: de cirkel van de knie wordt kleiner
// en raakt de wand niet meer), STRETCH_GAIN × wat de knie mist, hoogstens STRETCH_MAX, zolang de vasthoudende armen (LEAN_SLACK)
// en de staande benen (STRETCH_REACH × hun lengte) het toelaten. Vaak gaat dat wél als leunen niet gaat: wie rechtop gaat
// staan op zijn voet komt dichter bij zijn handgrepen, wie van de wand leunt verder.
const STRETCH_GAIN = 1.5, STRETCH_MAX = 0.2, STRETCH_REACH = 0.99;
export const mj = (u) => u * u * u * (10 - 15 * u + 6 * u * u); // minimum jerk (Flash & Hogan 1985): 0 → 1
// Quintisch segment met versnelling 0 aan beide uiteinden (minimum jerk) en snelheden v0, v1 (× duur): u = 0..1
function quintic(x0, x1, v0, v1, u) {
  const u3 = u * u * u, u4 = u3 * u, u5 = u4 * u;
  return x0 + (x1 - x0) * (10 * u3 - 15 * u4 + 6 * u5) + v0 * (u - 6 * u3 + 8 * u4 - 3 * u5) + v1 * (-4 * u3 + 7 * u4 - 3 * u5);
}
// Kromme door knopen (ts[k], xs[k]): vertrek met snelheid v0 (per s), aankomst stil; quintische stukken met versnelling 0
// in de knopen. Snelheid in een tussenknoop: gewogen gemiddelde van de twee hellingen, 0 als de knoop een top is (geen
// overschieten, zoals Fritsch-Carlson).
function trackN(ts, xs, v0) {
  const n = ts.length, v = new Array(n).fill(0);
  v[0] = v0;
  for (let k = 1; k < n - 1; k++) {
    const T1 = ts[k] - ts[k - 1], T2 = ts[k + 1] - ts[k], s1 = (xs[k] - xs[k - 1]) / T1, s2 = (xs[k + 1] - xs[k]) / T2;
    if (s1 * s2 > 0) v[k] = Math.sign(s1) * Math.min(Math.abs((T2 * s1 + T1 * s2) / (T1 + T2)), 3 * Math.min(Math.abs(s1), Math.abs(s2)));
  }
  return { ts, xs, v, x0: xs[0], x1: xs[n > 2 ? 1 : 0], x2: xs[n - 1] };
}
// A (tijd 0) → A' (tijd T1) → B (tijd T1 + T2); T1 = 0: rechtstreeks A → B
const track = (x0, x1, x2, v0, T1, T2) => (T1 > 1e-6 ? trackN([0, T1, T1 + T2], [x0, x1, x2], v0) : trackN([0, T2], [x0, x2], v0));
// (k.bump: geplande extra verschuiving bovenop de kromme, bv. bekken even verder van de wand – zie planKeys "leunen")
export function trackAt(k, tau) {
  const x = trackBase(k, tau);
  return k.bump ? x + k.bump(tau) : x;
}
function trackBase(k, tau) {
  const { ts, xs, v } = k, n = ts.length;
  if (tau <= ts[0]) return xs[0];
  if (tau >= ts[n - 1]) return xs[n - 1];
  let i = 0;
  while (i < n - 2 && tau > ts[i + 1]) i++;
  const T = ts[i + 1] - ts[i];
  return quintic(xs[i], xs[i + 1], v[i] * T, v[i + 1] * T, (tau - ts[i]) / T);
}
const wrapPi = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
// Nulrichting voor de knie-/elleboogstand rond de as gewricht → pols/enkel (swing-twist t.o.v. de richting "naar de wand",
// zoals Baerlocher & Boulic 2001): "omlaag" meegedraaid met de kleinste draaiing van "naar de wand" naar die as. Alleen
// onbepaald als pols/enkel recht ACHTER het gewricht zou zitten (van de wand af) – dat kan aan een wand niet. (Een referentie
// die vanuit de beginstand meedraait, werd onstabiel als een hand van onder naar boven langs de schouder reikt.)
// (F: "naar de wand" = −n en "omlaag" = −v van het standframe – geometrisch, niet de zwaartekracht)
const TO_WALL = new THREE.Vector3(0, 0, -1), DOWN = new THREE.Vector3(0, -1, 0);
const refOf = (ax, F = IDENT) => (F.ident ? DOWN.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(TO_WALL, ax))
  : F.v.clone().negate().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(F.n.clone().negate(), ax)));
// verschuiving (x, y) in het wandvlak van het standframe bij punt p optellen (planDetour, movePath)
const addUV = (p, F, x, y) => { if (F.ident) { p.x += x; p.y += y; } else p.addScaledVector(F.u, x).addScaledVector(F.v, y); return p; };
const angAround = (r, d, ax) => Math.atan2(new THREE.Vector3().crossVectors(r, d).dot(ax), r.dot(d));
// richting v vloeiend naar w (zelfde lengte als w): voor de teen van een voet die verzet
export function slerpVec(v, w, e) {
  const q = new THREE.Quaternion().setFromUnitVectors(v.clone().normalize(), w.clone().normalize());
  return v.clone().normalize().applyQuaternion(new THREE.Quaternion().slerp(q, e)).multiplyScalar(w.length());
}

// Geplande omweg van een hand/voet die verzet, om een punt dat meebeweegt (schouder, hoofd, heupgewricht) op minstens
// afstand d, één keer per zet berekend (een duw per beeld keert om als het pad recht vóór het punt langs gaat: de hand
// sprong dan naar de andere kant).
// path(u) = pad zonder omweg, center(u) = het punt, u = 0..1 (voortgang van het reiken). Geeft (u) → verschuiving in het
// wandvlak (een vloeiende bult, cos², in één vaste richting: weg van het punt waar het pad er het dichtst bij komt), of null.
// (F: gerekend in het standframe; de verschuiving is (x, y) in zijn wandvlak, zie addUV)
function planDetour(path, center, d, F = IDENT) {
  if (!F.ident) { const p0 = path, c0 = center; path = (u) => F.toLocal(p0(u)); center = (u) => F.toLocal(c0(u)); }
  const N = 24, need = [];
  let best = -1, bu = 0, dir = null;
  for (let k = 0; k <= N; k++) {
    const u = k / N, p = path(u), c = center(u), dz = p.z - c.z, R2 = d * d - dz * dz;
    const qx = p.x - c.x, qy = p.y - c.y, q = Math.hypot(qx, qy);
    const nd = R2 > 0 ? Math.sqrt(R2) - q : -1;
    need.push(nd);
    if (nd > best) { best = nd; bu = u; dir = q > 1e-4 ? new THREE.Vector2(qx / q, qy / q) : null; }
  }
  if (best <= 0.005) return null;
  if (!dir) { const a = path(Math.max(0, bu - 0.05)), b = path(Math.min(1, bu + 0.05)); dir = new THREE.Vector2(-(b.y - a.y), b.x - a.x).normalize(); }
  // breedte: tot waar geen omweg meer nodig is (+ marge), amplitude zodat elk monster vrij komt (in richting dir)
  let w = 0.12;
  need.forEach((nd, k) => { if (nd > 0) w = Math.max(w, Math.abs(k / N - bu) + 0.1); });
  let A = 0;
  need.forEach((nd, k) => {
    if (nd <= 0) return;
    const x = Math.abs(k / N - bu), s = x < w ? Math.cos((Math.PI * x) / (2 * w)) ** 2 : 0;
    if (s > 0.2) A = Math.max(A, nd / s);
  });
  A = Math.min(A, 2 * best + 0.02);
  return (u) => {
    const x = Math.abs(u - bu);
    const s = x < w ? A * Math.cos((Math.PI * x) / (2 * w)) ** 2 * Math.min(1, u / 0.1, (1 - u) / 0.1) : 0;
    return new THREE.Vector2(dir.x * s, dir.y * s);
  };
}

// Vloeiende bult (cos²) met hoogte a rond tijd m, halve breedte h (leunen, herpositioneren, voetpad buigen)
const bumpAt = (a, m, h) => (x) => { const d = Math.abs(x - m); return d < h ? a * Math.cos((Math.PI * d) / (2 * h)) ** 2 : 0; };
// de 36 standen rond de as van een knie/elleboog (hoek t.o.v. refOf)
const RING = Array.from({ length: 36 }, (_, k) => (2 * Math.PI * k) / 36);

// ---------- De overgang in opbouw (planKeys) ----------
// Alles wat de stukken van planKeys delen: de klimmer (cl), de stand B, de klok (T1m, T2m, T, Tend), de geplande kromme van
// bekken + rug (P) en het plan zelf (kp). En de vragen die elk stuk stelt: hoe staat het lichaam op tijd tau (bodyT), waar
// staan gewricht en pols/enkel van een ledemaat (geo), waar staat de knie/elleboog volgens zijn plan (midAt), en wat kost
// elke stand rond de as (ringCost). Eén per planKeys-aanroep; leeft daarna verder als kp.geo (metingen).
class KeyPlanning {
  constructor(cl, holds, shared, f) {
    Object.assign(this, f);
    this.cl = cl; this.holds = holds; this.shared = shared;
    this.F = cl.standF || IDENT; // standframe (bekkenkromme P en hip0 staan erin)
    // grepen in de buurt (botsing dij/scheen) en de lichamen per tijdstip (bewaard tot een bult de kromme verandert)
    this.near = holdsNear(cl.obstacles, this.F.toWorld(this.hip0));
    this.bodies = new Map();
    this.J = KEY_STAGES;
    this.taus = Array.from({ length: this.J + 1 }, (_, j) => (this.Tend * j) / this.J);
  }
  // het lichaam (bodyAt) op tijd tau volgens de geplande kromme van bekken + rug
  bodyT(tau) {
    const key = tau.toFixed(4);
    let b = this.bodies.get(key);
    if (!b) { const x = this.P.map((k) => trackAt(k, tau)); b = bodyAt(this.M, new THREE.Vector3(x[0], x[1], x[2]), x, this.F); this.bodies.set(key, b); }
    return b;
  }
  psiAt(n, tau) {
    const { kp, free, st } = this;
    return kp.psi[n] ? trackAt(kp.psi[n], tau) : n === free ? st.feet[n] ?? 0 : this.curPsi[n];
  }
  // waar staan gewricht (R) en pols/enkel (E) van ledemaat n op tijd tau
  geo(n, tau) {
    const { cl, kp, free, mv, st, holds, shared } = this;
    const b = this.bodyT(tau), R = isHand(n) ? b.sh[n] : b.hip[n];
    let E, toe = null;
    if (n === free) {
      const u = this.moveU(tau);
      E = u <= 0 ? mv.fromIK.clone() : cl.movePath(n, mv, u, shared[n], st.feet[n] ?? 0);
      if (!isHand(n)) { const f = footTargets(mv.hold, SIDE[n], shared[n], st.feet[n] ?? 0, cl.footSize); toe = f.toe.sub(f.ankle).normalize(); }
    } else if (isHand(n)) E = wristTarget(holds[n], SIDE[n], shared[n]);
    else { const f = footTargets(holds[n], SIDE[n], shared[n], this.psiAt(n, tau), cl.footSize); E = f.ankle; toe = f.toe.sub(f.ankle).normalize(); }
    return { b, R, E, toe, ax: E.clone().sub(R).normalize() };
  }
  // Voortgang u (0..1) van de hand/voet die verzet op tijd tau. Verse zet: gewicht verplaatsen (T1m), dan reiken (T2m).
  // Opnieuw gepland midden in een zet (pijltjes): de zet loopt verder zoals in het spel (climber.js: eerst de rest van het
  // gewicht verplaatsen, prepLeft, dan m.t += dt / motion) – niet stil op zijn huidige plaats (audit 2, T2). De zet is in
  // het beeld van het plannen al een beeld (dt0) verder gegaan, de eigen klok van het plan (keyTime) staat dan op dt0.
  moveU(tau) {
    if (this.kp.m) return Math.min(1, tau <= this.T1m ? 0 : (tau - this.T1m) / this.T2m);
    const mv = this.mv, s = Math.max(0, tau - this.dt0);
    return this.prepLeft > 0 ? Math.min(1, Math.max(0, (s - this.prepLeft) / mv.motion)) : Math.min(1, this.u0 + s / mv.motion);
  }
  straightArm(n, g) { return isHand(n) && this.cl.anat.circle(g.R, g.E, ...this.cl.seg[n]).r < 0.02; }
  // knie/elleboog van ledemaat m op tijd tau volgens zijn plan (null: nog niet gepland)
  midAt(m, tau) {
    const sp = this.kp.sw[m];
    if (!sp) return null;
    const g = this.geo(m, tau), c = this.cl.anat.circle(g.R, g.E, ...this.cl.seg[m]);
    return { R: g.R, E: g.E, K: c.center.clone().addScaledVector(refOf(g.ax, this.F).applyAxisAngle(g.ax, trackAt(sp.tr, tau)), c.r) };
  }
  // Eigen lichaam (audit C2): dij en scheen niet door het andere been, onderarm niet door een dij. Asafstand ≥ SELF_GAP
  // (as tot as; benen die elkaar raken mogen). Twee voeten op één greep: de schenen mogen samenkomen, alleen de dijen tellen.
  // (de andere ledematen één keer per (n, tau) opzoeken, dan elke kandidaat-knie/elleboog p toetsen)
  selfClearAt(n, tau) {
    const { holds, free } = this;
    if (isHand(n)) {
      const legs = ['lf', 'rf'].map((m) => this.midAt(m, tau)).filter(Boolean);
      return (R, p, E) => legs.every((o) => segSeg(p, E, o.R, o.K) >= SELF_GAP);
    }
    const o = this.midAt(PAIR[n], tau), arms = ['lh', 'rh'].map((m) => this.midAt(m, tau)).filter(Boolean);
    const sharedFeet = !!holds[n] && holds[n] === holds[PAIR[n]] && n !== free && PAIR[n] !== free;
    return (R, p, E) => {
      if (o) {
        if (segSeg(R, p, o.R, o.K) < SELF_GAP || segSeg(R, p, o.K, o.E) < SELF_GAP || segSeg(p, E, o.R, o.K) < SELF_GAP) return false;
        if (!sharedFeet && segSeg(p, E, o.K, o.E) < SELF_GAP) return false;
      }
      return arms.every((a) => segSeg(R, p, a.K, a.E) >= SELF_GAP);
    };
  }
  // gaat het geplande pad van n ergens door een ander ledemaat?
  selfHit(n) {
    if (!this.kp.sw[n]) return false;
    const J = this.J;
    for (let j = 0; j <= 2 * J; j++) {
      const tau = (this.Tend * j) / (2 * J), o = this.midAt(n, tau);
      if (!this.selfClearAt(n, tau)(o.R, o.K, o.E)) return true;
    }
    return false;
  }
  ownOf(n) { return [this.holds[n], n === this.free ? this.mv.fromHold : null].filter(Boolean); }
  clearOf(n, g) {
    return isHand(n) ? clearElbow(g.b.X, g.b.neck) : clearKnee(g.R, g.E, this.near, this.ownOf(n));
  }
  ringDirs(n, g) {
    const r0 = refOf(g.ax, this.F), neg = this.straightArm(n, g);
    return RING.map((a) => { const d = r0.clone().applyAxisAngle(g.ax, a); return neg ? d.negate() : d; });
  }
  // Alle 36 knie-/elleboogstanden rond de as (t.o.v. refOf) van ledemaat n op tijd tau: ongemak volgens het
  // gewrichtsmodel + COLLIDE bij een botsing (wand, greep, romp, eigen ledematen; zelfde regels als per beeld in pose:
  // een marge maakte goede standen tot "botsing" en dwong omwegen af)
  ringCost(n, tau) {
    const cl = this.cl, near = this.near;
    const g = this.geo(n, tau), [l1, l2] = cl.seg[n], dirs = this.ringDirs(n, g), clear = this.clearOf(n, g);
    // (een stand voorbij het UITERSTE bereik – anatomy.js beyond > TOL – kost IMPOSSIBLE, meer dan een botsing: aanraken mag,
    // onmogelijk nooit. Vroeger koos het pad liever een knie 7° voorbij het uiterste (kost ±60) dan een knie dicht bij de wand
    // (150) – Ninja seed 7 zet 13, de hele rust lang)
    const part = isHand(n) ? 'arm' : 'leg';
    const cost = (isHand(n) ? cl.anat.solveArm(n, g.R, g.E, ...gripPair(this.holds[n], SIDE[n], this.F), { l1, l2, T: g.b.T, all: true, dirs, clear })
      : cl.anat.solveLeg(n, g.R, g.E, g.toe, { l1, l2, P: g.b.P, all: true, dirs, clear }))
      .map((c) => c.cost + (beyond(part, c.angles) > TOL ? IMPOSSIBLE : 0));
    const self = this.selfClearAt(n, tau), c = cl.anat.circle(g.R, g.E, l1, l2);
    if (!(isHand(n) && c.r < 0.02)) dirs.forEach((d, k) => { if (!self(g.R, c.center.clone().addScaledVector(d, c.r), g.E)) cost[k] += SELF_COST; });
    // dij/scheen DOOR een greep is even erg als onmogelijk (een knie dicht bij de wand = aanraken blijft COLLIDE): anders koos het pad
    // met IMPOSSIBLE een dij door een greep (Ninja seed 7 zet 16–17)
    if (!isHand(n)) {
      const own = this.ownOf(n);
      dirs.forEach((d, k) => {
        const K = c.center.clone().addScaledVector(d, c.r);
        if (penetration(g.R, K, SEG_R.dij, near).depth >= 0.015 || penetration(K, g.E, SEG_R.scheen, near, own).depth >= 0.015) cost[k] += IMPOSSIBLE;
      });
    }
    return cost;
  }
  // bulten op PAR[0..2] (heupbot x, y, afstand tot de wand): leunen (z) + herpositioneren (richting str.v)
  setBumps(lean, str, amp) {
    const P = this.P;
    P[0].bump = str && amp ? (x) => amp * str.v.x * str.shape(x) : null;
    P[1].bump = str && amp ? (x) => amp * str.v.y * str.shape(x) : null;
    P[2].bump = lean || (str && amp) ? (x) => (lean ? lean(x) : 0) + (str && amp ? amp * str.v.z * str.shape(x) : 0) : null;
    this.bodies.clear();
  }
  // reiken de vasthoudende handen (arm LEAN_SLACK korter dan gestrekt) op 5 tijdstippen rond mid (± half)?
  handsReach(mid, half) {
    const { cl, holds, free, shared } = this;
    for (let j = -2; j <= 2; j++) {
      const b = this.bodyT(mid + (j * half) / 3);
      for (const n of ['lh', 'rh']) {
        if (!holds[n] || n === free) continue;
        const w = wristTarget(holds[n], SIDE[n], shared[n]);
        if (b.sh[n].distanceTo(w) > cl.seg[n][0] + cl.seg[n][1] - LEAN_SLACK) return false;
      }
    }
    return true;
  }
}

export const transitionMethods = {
  // ---------- Bewegen tussen standen: sleutelhoudingen ----------
  // Bij het begin van een zet drie houdingen: A = zoals het lichaam nu staat, A' = gewicht verplaatst (einde van PREP: het
  // vrije ledemaat staat nog op zijn oude greep maar draagt niet meer; zijn schouder-/heupgewricht moet de nieuwe greep
  // kunnen bereiken), B = de stand na de zet (this.stance, al opgelost). Bekken + rug (heupbot x, y en de 7 andere getallen
  // van PAR), de knie-/elleboogstand van elk ledemaat (hoek rond de lijn gewricht → pols/enkel, de "swivel" van Tolani,
  // Goswami & Badler 2000) en de voetstand van een staande voet gaan als minimum-jerk-krommen (Flash & Hogan 1985) door
  // A → A' → B. Per knie/elleboog wordt de draairichting gekozen langs de tussenstanden (minste ongemak volgens het
  // gewrichtsmodel, niet door wand, greep of romp) – één keer per zet, niet per beeld. Ook de staande ledematen.
  // Zonder zet (heupdoel > 10 cm verschoven, pijltjes) of opnieuw plannen midden in een zet: zelfde, zonder A'.
  // (planKeysGen = hetzelfde in stukjes, generator: zie runSync in util.js; RigClimber.update spreidt het over beelden)
  planKeys(holds, shared) {
    return runSync(this.planKeysGen(holds, shared));
  },
  // De stappen van een overgang, in deze volgorde (elk stuk hieronder heeft zijn eigen uitleg):
  //   1. planKeyBody   – klok, tussenhouding A', kromme van bekken + rug, voetstand van een staande voet
  //   2. planDetours   – omweg van de hand/voet die verzet om schouder/hoofd of heupgewricht
  //   3. planLimbs     – knie-/elleboogpad per ledemaat (planLimb), benen uit elkaars weg
  //   4. planLean      – vindt een knie geen weg zonder de wand: leunen, herpositioneren (planStretch), voetpad buigen (planDip)
  //   5. measurePlan   – wat het plan nog door de wand / voorbij het uiterste bereik stuurt (wallMiss, anatMiss)
  *planKeysGen(holds, shared) {
    if (!this.pel || !this.torsoModel) { this.keyPlan = null; return; }
    const t0 = performance.now();
    const c = yield* this.planKeyBody(holds, shared);
    this.planDetours(c);
    yield* this.planLimbs(c);
    yield* this.planLean(c);
    yield* this.measurePlan(c);
    const kp = c.kp;
    kp.ms = +(performance.now() - t0).toFixed(1);
    kp.geo = (n, tau) => c.geo(n, tau); // (metingen: geplande ligging van gewricht en pols/enkel op tijd tau)
    this.keyPlan = kp;
    if (this.keyLog) this.keyLog.push(kp);
  },

  // 1. Het lichaam: klok, A' en de kromme van bekken + rug A → (A' →) B. Geeft de overgang in opbouw (KeyPlanning).
  *planKeyBody(holds, shared) {
    const st = this.stance;
    const M = this.torsoModel, hip0 = this.hipTarget.clone();
    const abs = (par) => [hip0.x + par[0], hip0.y + par[1], ...par.slice(2)];
    const rel = (X) => [X[0] - hip0.x, X[1] - hip0.y, ...X.slice(2)];
    const XB = abs(st.par), XA = this.pel.x.slice(), VA = this.pel.v.slice();
    // klok: een verse zet bepaalt de tijd (gewicht verplaatsen = PREP, dan reiken); anders een eigen klok
    const mv = this.stanceMove, free = mv ? LIMBS.find((n) => this.limbs[n].move === mv) || null : null;
    const fresh = !!free && !!mv.keyFresh;
    if (mv) mv.keyFresh = false;
    const T1m = fresh ? mv.prep0 : 0;
    const T2m = fresh ? mv.motion : free ? Math.max(0.25, mv.prep > 0 ? mv.prep + mv.motion : (1 - mv.t) * mv.motion) : KEY_REST;
    const curPsi = { lf: this.footPsi('lf'), rf: this.footPsi('rf') };
    // A': het vrije ledemaat nog op zijn oude greep, de andere op hun greep; het gewicht gaat naar de nieuwe stand (heupdoel
    // van de regels voor B, maar het bekken mag tot KEY_WIDE terugblijven), met een kost als het gewricht van het vrije
    // ledemaat de nieuwe greep niet kan bereiken (stance.js W.reach). Een staande voet kiest uit zijn stand nu of in B.
    let A1 = null, XA1 = null;
    if (fresh && st.tech !== 'hangen') {
      const h1 = { ...holds, [free]: mv.fromHold || null }, sh1 = {}, cur1 = {}, hist1 = {}, fv1 = {};
      for (const n of LIMBS) sh1[n] = !!h1[n] && h1[n] === h1[PAIR[n]];
      for (const n of ['lf', 'rf']) {
        const fv = this.footVar[n];
        cur1[n] = hist1[n] = null;
        if (!h1[n] || !fv || fv.hold !== h1[n] || fv.shared !== sh1[n]) continue;
        cur1[n] = fv.to;
        hist1[n] = { prev: this.swiv[n], prevAnt: this.ant[n] };
        fv1[n] = n === free || st.feet[n] == null ? [fv.to] : [...new Set([fv.to, st.feet[n]])];
      }
      if (h1.lf || h1.rf) {
        const target = isHand(free) ? wristTarget(mv.hold, SIDE[free], shared[free])
          : footTargets(mv.hold, SIDE[free], shared[free], st.feet[free] ?? 0, this.footSize).ankle;
        // (A' mag maar zoveel draaien als in de tijd van het gewicht verplaatsen kan aan KEY_TURN_RATE, met minimum jerk:
        // piek = 1,875 × gemiddelde)
        const dy = (KEY_TURN_RATE * T1m) / 1.875, y0 = XA[3] / DEG(1);
        A1 = yield* solveStanceGen(this, { holds: h1, shared: sh1, cur: cur1, hist: hist1, pathHard: PATH_HARD, prev: rel(XA), hip: hip0,
          wide: KEY_WIDE, reach: { n: free, target }, feetVars: fv1, extra: [st.par], near: rel(XA),
          histArm: Object.fromEntries(['lh', 'rh'].map((n) => [n, { prev: this.swiv[n], prevAnt: this.ant[n] }])) },
        { yawLim: [y0 - dy, y0 + dy] });
        XA1 = abs(A1.par);
        // (overgangscontrole, alleen gemeten: hoeveel reikt het vrije ledemaat vanuit A' te kort tot zijn nieuwe greep, m)
        const b1 = bodyAt(M, new THREE.Vector3(XA1[0], XA1[1], XA1[2]), XA1, this.standF), [l1, l2] = this.seg[free];
        A1.reachShort = (isHand(free) ? b1.sh[free] : b1.hip[free]).distanceTo(target) - (l1 + l2);
      }
    }
    const T1 = XA1 ? T1m : 0, T2 = XA1 ? T2m : T1m + T2m, T = T1m + T2m;
    // Draaien (bekken + rug: PAR[3..8]) met een menselijke snelheid: A' draait al mee (dat helpt de
    // staande benen bij een techniekwissel), maar hoogstens wat in de tijd van het gewicht verplaatsen kan (yawLim hierboven);
    // de rest van de draai A' → B duurt zo lang als nodig opdat de piek (1,875 × gemiddelde) ≤ KEY_TURN_RATE blijft,
    // desnoods tot in de rust na het neerzetten. Zonder A' (in rust, of opnieuw plannen midden in een zet): rechtstreeks.
    const rot = Math.max(...[3, 4, 5, 6, 7, 8].map((i) => Math.abs(XB[i] - (XA1 ? XA1[i] : XA[i]))));
    const Tend = XA1 ? T1 + Math.max(T2, (1.875 * rot) / DEG(KEY_TURN_RATE)) : Math.max(T, (1.875 * rot) / DEG(KEY_TURN_RATE));
    const P = XA.map((x0, i) => (i >= 3 && Tend > T
      ? (XA1 ? trackN([0, T1, Tend], [x0, XA1[i], XB[i]], VA[i]) : trackN([0, Tend], [x0, XB[i]], VA[i]))
      : track(x0, XA1 ? XA1[i] : x0, XB[i], VA[i], T1, T2)));
    const kp = { m: fresh ? mv : null, free, T1m, T2m, T, Tend, clock: 0, after: 0, done: false, hip0, P, sw: {}, psi: {}, psiHold: {}, A1, B: st, ms: 0 };
    // voetstand van een staande voet: nu → A' → B
    for (const n of ['lf', 'rf']) {
      const fv = this.footVar[n];
      if (n === free || !holds[n] || st.feet[n] == null || !fv || fv.hold !== holds[n]) continue;
      kp.psi[n] = track(curPsi[n], A1 ? A1.feet[n] ?? curPsi[n] : curPsi[n], st.feet[n], 0, T1, T2);
      kp.psiHold[n] = holds[n];
    }
    // een voet die verzet: teen draait onderweg van zijn oude stand naar de nieuwe (pose)
    if (fresh && !isHand(free) && mv.fromHold) {
      const o = footTargets(mv.fromHold, SIDE[free], !!this.footVar[free]?.shared, curPsi[free], this.footSize);
      mv.toeFrom = o.toe.sub(o.ankle);
    }
    // (zet die al loopt: hoe ver hij nu is, voor KeyPlanning.moveU)
    const u0 = free ? mv.t : 0, prepLeft = free && mv.prep > 0 ? mv.prep : 0, dt0 = this.frameDt || 0;
    return new KeyPlanning(this, holds, shared, { st, M, hip0, mv, free, fresh, T1m, T2m, T, Tend, curPsi, P, kp, u0, prepLeft, dt0 });
  },

  // 2. Hand/voet die verzet: geplande omweg om schouder en hoofd (hand) of het heupgewricht (voet: knie niet verder dan het
  // menselijk bereik), één keer, langs de geplande lichaamsbeweging (planDetour). Alleen bij een verse zet.
  planDetours(c) {
    const { fresh, mv, free, shared, st, T1m, T2m } = c;
    if (!fresh) return;
    const tauOf = (u) => T1m + u * T2m, path = (u) => this.movePath(free, mv, u, shared[free], st.feet[free] ?? 0), F = c.F;
    if (isHand(free)) {
      const a = planDetour(path, (u) => c.bodyT(tauOf(u)).sh[free], 0.55 * this.len(free), F);
      const pathA = a ? (u) => { const p = path(u), o = a(u); return addUV(p, F, o.x, o.y); } : path;
      const b = planDetour(pathA, (u) => c.bodyT(tauOf(u)).head, 0.2, F);
      mv.detour = a || b ? (u) => { const o = a ? a(u) : new THREE.Vector2(); if (b) o.add(b(u)); return o; } : null;
    } else {
      const [l1, l2] = this.seg[free], kf = THREE.MathUtils.degToRad(180 - LIM.knee.flex[0] + 10);
      mv.detour = planDetour(path, (u) => c.bodyT(tauOf(u)).hip[free], Math.sqrt(l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(kf)), F);
    }
  },

  // 3. Knie-/elleboogpad van alle ledematen. Armen eerst (ze kennen de benen nog niet), dan elk been apart (zonder het andere
  // been). Gaan de benen door elkaar, dan wijkt één been uit voor het andere: beide keuzes gepland, de goedkoopste (ongemak +
  // botsing van beide paden) wint. Tot slot een arm opnieuw als hij nog door een dij gaat. (Opnieuw na elke bult, planLean.)
  *planLimbs(c) {
    const kp = c.kp;
    kp.sw = {};
    for (const n of ['lh', 'rh']) yield* this.planLimb(c, n);
    const solo = {};
    for (const n of ['lf', 'rf']) {
      const o = kp.sw[PAIR[n]];
      delete kp.sw[PAIR[n]];
      yield* this.planLimb(c, n);
      solo[n] = kp.sw[n];
      if (o) kp.sw[PAIR[n]] = o;
    }
    if (solo.lf && solo.rf && c.selfHit('lf')) {
      const opts = [];
      for (const n of ['lf', 'rf']) {
        kp.sw.lf = solo.lf; kp.sw.rf = solo.rf;
        yield* this.planLimb(c, n); // n wijkt uit voor het andere been
        opts.push({ lf: kp.sw.lf, rf: kp.sw.rf, V: kp.sw.lf.V + kp.sw.rf.V });
      }
      const pick = opts[0].V <= opts[1].V ? opts[0] : opts[1];
      kp.sw.lf = pick.lf; kp.sw.rf = pick.rf;
    }
    for (const n of ['lh', 'rh']) if (c.selfHit(n)) yield* this.planLimb(c, n);
  },

  // Knie-/elleboogpad van één ledemaat n: de hoek rond zijn lijn gewricht → pols/enkel, van A (zoals hij nu staat) naar B,
  // gezocht langs de geplande lichaamsbeweging (kortste pad over tijdstippen × standen). Schrijft kp.sw[n] (en kp.handB).
  *planLimb(c, n) {
    const { kp, holds, st, free, T, Tend, J, taus } = c;
    const dA = this.swiv[n], axA = this.lastAxis[n];
    if (!dA || !axA || !holds[n] || !st.want[n] || (n !== free && !this.limbs[n].hold)) return;
    const F = c.F, dirAt = (tau, phi) => { const ax = c.geo(n, tau).ax; return refOf(ax, F).applyAxisAngle(ax, phi); };
    // hoek (rond de as, t.o.v. refOf) van de knie-/elleboogrichting `want` op tijd tau
    const angOf = (want, tau) => {
      const g = c.geo(n, tau), w = want.clone().addScaledVector(g.ax, -want.dot(g.ax));
      if (w.lengthSq() < 1e-6) return null;
      w.normalize();
      if (c.straightArm(n, g)) w.negate(); // (gestrekte arm: de oplosser geeft de voorkant van de bovenarm)
      return angAround(refOf(g.ax, F), w, g.ax);
    };
    const phiA = angAround(refOf(axA, F), dA.clone().addScaledVector(axA, -dA.dot(axA)).normalize(), axA);
    // Staande arm: de elleboog in B met het geheugen van hoe hij nu staat (zoals de oplosser per stand al doet voor de knie
    // van een staande voet, S.hist): alleen wisselen bij duidelijke winst (choose). Het lichaam van B verandert niet.
    let wantB = st.want[n];
    if (isHand(n) && n !== free) {
      const g = c.geo(n, Tend), [l1, l2] = this.seg[n];
      const sol = this.anat.solveArm(n, g.R, g.E, ...gripPair(holds[n], SIDE[n], c.F), { l1, l2, T: g.b.T,
        prev: carry(dA, axA, g.ax), prevAnt: this.ant[n] ? carry(this.ant[n], axA, g.ax) : null,
        clear: clearElbow(g.b.X, g.b.neck) });
      if (sol) wantB = sol.dir || sol.ant;
    }
    const phiB = angOf(wantB, Tend);
    if (phiB == null) return;
    // Kortste pad (dynamisch programmeren) over J tijdstippen × 36 standen: kost = ongemak + botsing per stand + KEY_SMOOTH
    // per (90°)² draaien tussen twee tijdstippen. Begin = hoe het ledemaat nu staat. Einde: ook gekozen (ongemak in B +
    // KEY_END per (90°)² weg van de keuze van de oplosser per stand): die kiest voor een staande voet met het kniegeheugen
    // (S.hist) en kwam zo soms in een onmogelijke kikker uit die het been per beeld dan ontweek.
    let layer = [{ phi: phiA, V: 0, from: -1 }];
    const layers = [layer], maxStep = Math.max(Math.PI / 6, DEG(KEY_RATE) * Tend / J);
    for (let j = 1; j <= J; j++) {
      const last = j === J, cost = c.ringCost(n, taus[j]);
      layer = RING.map((th, k) => {
        let best = null, loose = null;
        layers[j - 1].forEach((ps, pi) => {
          const d = wrapPi(th - ps.phi), V = ps.V + KEY_SMOOTH * (d / (Math.PI / 2)) ** 2;
          // (− 1e-9: een stap van precies maxStep – het raster is 10°, maxStep vaak 30° – hing van de afronding af; nu altijd "te groot".
          // De andere kant (+ 1e-9) liet ze altijd toe: dan zwaaide een arm 21° in één beeld (X Bot s7 zet 7) – bij korte overgangen is
          // 30° per tijdstip sneller dan KEY_RATE.)
          if (Math.abs(d) <= maxStep - 1e-9) { if (!best || V < best.V) best = { phi: ps.phi + d, V, from: pi }; }
          else if (!loose || V + 1e3 < loose.V) loose = { phi: ps.phi + d, V: V + 1e3, from: pi }; // (alleen als het niet anders kan)
        });
        best = best || loose;
        let cst = last ? KEY_STAY * cost[k] + KEY_END * (wrapPi(th - phiB) / (Math.PI / 2)) ** 2 : cost[k];
        // het vrije ledemaat houdt tijdens het gewicht verplaatsen nog vast en blijft zoals in A
        if (!last && n === free && taus[j] < c.T1m) cst += KEY_HOLD * (wrapPi(th - phiA) / (Math.PI / 2)) ** 2;
        best.V += cst;
        return best;
      });
      layers.push(layer);
      yield;
    }
    const xs = new Array(J + 1);
    let kEnd = 0;
    layers[J].forEach((st2, k) => { if (st2.V < layers[J][kEnd].V) kEnd = k; });
    for (let j = J, k = kEnd; j >= 0; j--) { xs[j] = layers[j][k].phi; k = layers[j][k].from; }
    kp.sw[n] = { tr: trackN(taus.slice(), xs, 0), V: layers[J][kEnd].V };
    const p2 = trackAt(kp.sw[n].tr, T); // (stand bij het neerzetten; bij een langere draai loopt het pad nog door)
    // hand die verzet: handhoeken waarmee ze de nieuwe greep vastpakt in de geplande houding B (placeArm gaat er onderweg
    // in gewrichtsruimte naartoe). Is "vingers omhoog" daar onbereikbaar (beide pronatiegrenzen ongeveer even goed), dan
    // aan de kant waar de hand nu staat (anders draait de onderarm onderweg 160° om).
    const hA = this.handPrev[n];
    if (n === free && isHand(n) && kp.m && hA && hA.pro != null) {
      const g = c.geo(n, T), d = dirAt(T, p2), [l1, l2] = this.seg[n];
      const sol = this.anat.solveArm(n, g.R, g.E, ...gripPair(holds[n], SIDE[n], c.F), { l1, l2, T: g.b.T,
        dirs: [c.straightArm(n, g) ? d.negate() : d], prevPro: hA.pro });
      if (sol) kp.handB = { pro: sol.angles.pro, wflex: sol.angles.wflex, wdev: sol.angles.wdev };
    }
  },

  // 4. Leunen (audit stap 5, C1): vindt een knie geen weg zonder de wand (rond de as ligt aan de ene kant de wand, aan de
  // andere kant een onmogelijke heupdraaiing – vaak een staand been terwijl het bekken draait, of een voet die onder het
  // lichaam door verzet), dan gaat het bekken in dat stuk van de overgang verder van de wand: de cirkel van de knie schuift
  // mee naar buiten en het been strekt (kleinere cirkel). Een vloeiende bult op de afstand heupbot–wand (PAR[2]), 0 bij A en
  // bij B, zo groot als nodig maar niet verder dan de vasthoudende handen reiken; daarna alles opnieuw plannen (planLimbs).
  // Kan het niet verder leunen: herpositioneren (planStretch), en anders het voetpad buigen (planDip). Hoogstens LEAN_ITER keer.
  // Houdt bij in L: A (leunen), S (herpositioneren), D (voetpad), applied (de leun-bult waarmee laatst gepland werd), stretch.
  *planLean(c) {
    const L = { A: 0, D: 0, S: 0, applied: null, stretch: null };
    for (let it = 0; it < LEAN_ITER; it++) {
      const w = this.leanScan(c);
      if (!w.worst) break;
      w.mid = (w.t0w + w.t1w) / 2;
      w.half = Math.min(Math.max(LEAN_HALF, (w.t1w - w.t0w) / 2 + LEAN_HALF / 2), w.mid, c.Tend - w.mid);
      if (w.half < 0.08) break; // (botsing aan het begin of het einde: dat is A of B zelf, leunen helpt daar niet)
      const ok = (yield* this.leanMore(c, L, w)) || (yield* this.planStretch(c, L, w)) || (yield* this.planDip(c, L, w));
      if (!ok) break;
      c.kp.lean.it = it + 1;
    }
  },
  // Waar komt een knie te dicht bij de wand (< LEAN_SEE), op LEAN_N tijdstippen: hoeveel tekort (worst, tot LEAN_AIM), in welk
  // stuk van de overgang (t0w..t1w), welk been het ergst (leg, op tijd tw), en of het de voet is die verzet (onFree).
  leanScan(c) {
    let worst = 0, t0w = Infinity, t1w = -Infinity, onFree = false, leg = null, tw = 0;
    for (const n of ['lf', 'rf']) {
      if (!c.kp.sw[n]) continue;
      for (let j = 0; j <= LEAN_N; j++) {
        const tau = (c.Tend * j) / LEAN_N, o = c.midAt(n, tau);
        const kz = wall.dist(o.K);
        if (kz < LEAN_SEE) {
          if (LEAN_AIM - kz > worst) { leg = n; tw = tau; }
          worst = Math.max(worst, LEAN_AIM - kz); t0w = Math.min(t0w, tau); t1w = Math.max(t1w, tau);
          if (n === c.free) onFree = true;
        }
      }
    }
    return { worst, t0w, t1w, onFree, leg, tw };
  },
  // (1) leunen: bekken verder van de wand, niet verder dan de handen die vasthouden reiken. Eenmaal herpositioneerd (S > 0)
  // niet meer bijleunen. Geeft true als er een nieuw plan is.
  *leanMore(c, L, w) {
    const { P } = c, { mid, half, worst } = w;
    const reachOk = (a) => { P[2].bump = bumpAt(a, mid, half); c.bodies.clear(); return c.handsReach(mid, half); };
    let a = L.S ? L.A : Math.min(LEAN_MAX, L.A + LEAN_GAIN * worst);
    while (a > L.A + 0.005 && !reachOk(a)) a = L.A + 0.7 * (a - L.A);
    c.setBumps(L.applied, L.stretch, L.S);
    if (!(a > L.A + 0.005)) return false;
    L.A = a; P[2].bump = L.applied = bumpAt(L.A, mid, half); c.bodies.clear();
    yield* this.planLimbs(c);
    c.kp.lean = { A: +L.A.toFixed(3), D: L.D, S: L.S, mid: +mid.toFixed(2), half: +half.toFixed(2), it: 0 };
    return true;
  },
  // (1b) herpositioneren: het heupgewricht van het botsende been even van zijn enkel weg (been strekt), niet naar de wand,
  // zolang de vasthoudende armen (LEAN_SLACK) en de staande benen (STRETCH_REACH) het toelaten. Niet voor de voet die verzet
  // als alleen die botst. Geeft true als er een nieuw plan is.
  *planStretch(c, L, w) {
    const { holds, free } = c, { mid, half, worst, leg, tw, onFree } = w;
    if (!(leg && (!onFree || leg !== free))) return false;
    if (!L.stretch) {
      const g = c.geo(leg, tw), v = c.F.dirToLocal(g.R.clone().sub(g.E)); // (in het standframe, zoals de bulten op P[0..2])
      v.z = Math.max(v.z, 0);
      if (v.lengthSq() > 1e-6) L.stretch = { v: v.normalize(), shape: bumpAt(1, mid, half) };
    }
    if (!L.stretch) return false;
    const leanFn = L.applied;
    const bodyOk = (s) => {
      c.setBumps(leanFn, L.stretch, s);
      for (let j = -2; j <= 2; j++) {
        const tau = mid + (j * half) / 3, b = c.bodyT(tau);
        for (const n of ['lh', 'rh']) {
          if (!holds[n] || n === free) continue;
          const wr = wristTarget(holds[n], SIDE[n], c.shared[n]);
          if (b.sh[n].distanceTo(wr) > this.seg[n][0] + this.seg[n][1] - LEAN_SLACK) return false;
        }
        for (const n of ['lf', 'rf']) {
          if (!holds[n] || n === free) continue;
          if (b.hip[n].distanceTo(c.geo(n, tau).E) > STRETCH_REACH * (this.seg[n][0] + this.seg[n][1])) return false;
        }
      }
      return true;
    };
    let s = Math.min(STRETCH_MAX, L.S + STRETCH_GAIN * worst);
    while (s > L.S + 0.005 && !bodyOk(s)) s = L.S + 0.7 * (s - L.S);
    if (s > L.S + 0.005) {
      L.S = s; c.setBumps(leanFn, L.stretch, L.S);
      yield* this.planLimbs(c);
      c.kp.lean = { A: +L.A.toFixed(3), D: L.D, S: +L.S.toFixed(3), mid: +mid.toFixed(2), half: +half.toFixed(2), it: 0 };
      return true;
    }
    c.setBumps(leanFn, L.stretch, L.S);
    return false;
  },
  // (2) voetpad buigen: kan het lichaam niet verder leunen (armen al gestrekt) en is het de voet die verzet (verse zet): zijn
  // pad buigt even van de wand weg en omlaag (mv.dip; been meer gestrekt, kleinere cirkel), zoals pathLift om grepen – zolang
  // het been reikt (DIP_REACH). Geeft true als er een nieuw plan is.
  *planDip(c, L, w) {
    const { mv, free, fresh, shared, st, T1m, T2m } = c, { mid, half, worst, t0w, t1w, onFree } = w;
    if (!onFree || !fresh || isHand(free)) return false;
    const uOf = (tau) => THREE.MathUtils.clamp((tau - T1m) / T2m, 0, 1);
    const um = uOf(mid), uh = Math.min(Math.max(0.15, (uOf(t1w) - uOf(t0w)) / 2 + 0.1), um, 1 - um);
    if (uh < 0.05) return false;
    const legOk = (d) => {
      const F = c.F; // (omlaag en van de wand weg in het standframe)
      mv.dip = d ? ((b) => (u) => F.dirToWorld(new THREE.Vector3(0, -b(u), b(u))))(bumpAt(d, um, uh)) : null;
      const [l1, l2] = this.seg[free];
      for (let j = -2; j <= 2; j++) {
        const u = um + (j * uh) / 3;
        if (c.bodyT(T1m + u * T2m).hip[free].distanceTo(this.movePath(free, mv, u, shared[free], st.feet[free] ?? 0)) > DIP_REACH * (l1 + l2)) return false;
      }
      return true;
    };
    let d = Math.min(DIP_MAX, L.D + DIP_GAIN * worst);
    while (d > L.D + 0.005 && !legOk(d)) d = L.D + 0.7 * (d - L.D);
    if (d <= L.D + 0.005) { legOk(L.D); return false; }
    L.D = d; legOk(L.D);
    yield* this.planLimbs(c);
    c.kp.lean = { A: +L.A.toFixed(3), D: +L.D.toFixed(3), S: +L.S.toFixed(3), mid: +mid.toFixed(2), half: +half.toFixed(2), it: 0 };
    return true;
  },

  // 5. Het plan meten (na leunen/herpositioneren), voor de extra pogingen in RigClimber.solveStanceNow en de metingen.
  *measurePlan(c) {
    const kp = c.kp;
    // Wat het plan nog door de wand stuurt: hoe diep een worst (dij/scheen, bovenarm/onderarm) meer dan SAFE in de wand zou
    // zitten, cm (0 = vrij) – zelfde maat als het vangnet per beeld (wallSafe), dat het opvangt.
    // RigClimber.solveStanceNow probeert dan nog een stand zonder techniekwissel; tools/wallDiag.js telt het.
    let miss = 0, leg = null;
    for (const n of LIMBS) {
      if (!kp.sw[n]) continue;
      const [r1, r2] = isHand(n) ? LIMB_R.arm : LIMB_R.leg;
      for (let j = 0; j <= LEAN_N; j++) {
        const o = c.midAt(n, (c.Tend * j) / LEAN_N);
        const d = Math.max(wall.depth(o.R, o.K, r1) - SAFE, wall.depth(o.K, o.E, r2) - SAFE);
        if (d > miss) { miss = d; leg = n; }
      }
    }
    kp.wallMiss = +(100 * miss).toFixed(1);
    kp.wallLeg = leg; // (welk ledemaat; RigClimber.solveStanceNow laat die voet dan eventueel pivoteren)
    // Hoeveel graden het plan een gewricht voorbij het UITERSTE bereik stuurt (grootste over de geplande knie-/elleboogstanden
    // op de J+1 tijdstippen; anatomy.js beyond, > TOL = onmogelijk). RigClimber.solveStanceNow: een extra poging mag het plan
    // niet onmogelijk maken (Ninja seed 7 zet 13: "techniek houden" haalde de knie uit de wand maar ving hem in exorotatie +7°
    // voorbij het uiterste, de hele rust lang).
    let over = 0;
    for (const n of LIMBS) {
      if (!kp.sw[n]) continue;
      const [l1, l2] = this.seg[n];
      for (const tau of c.taus) {
        const g = c.geo(n, tau), d = refOf(g.ax, c.F).applyAxisAngle(g.ax, trackAt(kp.sw[n].tr, tau));
        if (c.straightArm(n, g)) d.negate();
        const s = isHand(n) ? this.anat.solveArm(n, g.R, g.E, ...gripPair(c.holds[n], SIDE[n], c.F), { l1, l2, T: g.b.T, all: true, dirs: [d] })[0]
          : this.anat.solveLeg(n, g.R, g.E, g.toe, { l1, l2, P: g.b.P, all: true, dirs: [d] })[0];
        over = Math.max(over, beyond(isHand(n) ? 'arm' : 'leg', s.angles));
      }
      yield;
    }
    kp.anatMiss = +over.toFixed(1);
  },

  // Pad van een hand/voet die verzet (pols/enkel), met de omweg m.detour als die al gepland is. u = m.t. Eén definitie voor de
  // planning (planKeys) en het beeld (pose): minimum jerk van de oude naar de nieuwe greep, van de wand weg om andere grepen
  // heen (m.lift), een kleine boog (HAND_ARC/FOOT_ARC; de hand glijdt dicht langs de wand en iets omhoog), de geplande omweg om
  // schouder/hoofd of heupgewricht (m.detour: anders vouwt de arm dicht en gaat de hand door het gezicht, of plooit de knie
  // verder dan het menselijk bereik), en voor een voet eventueel even van de wand weg en omlaag (m.dip).
  movePath(n, m, u, shared, psi = this.footPsi(n)) {
    const e = mj(u);
    const end = isHand(n) ? wristTarget(m.hold, SIDE[n], shared) : footTargets(m.hold, SIDE[n], shared, psi, this.footSize).ankle;
    const p = m.fromIK.clone().lerp(end, e), F = this.standF;
    const lift = m.lift ? m.lift(e) : 0, arc = Math.sin(Math.PI * u) * (isHand(n) ? HAND_ARC : FOOT_ARC);
    if (F.ident) {
      p.z += lift;
      p.z += arc;
      if (isHand(n)) p.y += Math.sin(Math.PI * u) * 0.03;
    } else { // (F: van de wand weg langs n, omhoog langs v)
      p.addScaledVector(F.n, lift).addScaledVector(F.n, arc);
      if (isHand(n)) p.addScaledVector(F.v, Math.sin(Math.PI * u) * 0.03);
    }
    const o = m.detour && m.detour(u);
    if (o) addUV(p, F, o.x, o.y);
    if (m.dip) p.add(m.dip(u)); // (voetpad even van de wand weg en omlaag, planKeys)
    return p;
  },

  // Tijd binnen de geplande overgang: tijdens een verse zet uit de voortgang van de zet zelf (gewicht verplaatsen, dan
  // reiken), anders een eigen klok. Eén keer per beeld (keyPelvis).
  keyTime(kp, dt) {
    if (kp.m) {
      const m = kp.m;
      if (this.limbs[kp.free].move === m) return m.prep > 0 ? kp.T1m * (1 - m.prep / m.prep0) : kp.T1m + kp.T2m * m.t;
      // na het neerzetten: eigen klok tot het einde van de (eventueel langere) draai
      const tau = Math.min(kp.Tend, kp.T + kp.after);
      kp.after += dt;
      return tau;
    }
    kp.clock = Math.min(kp.Tend, kp.clock + dt);
    return kp.clock;
  },

  // Bekken en rug (heupbot x, y absoluut + PAR[2..8]) op de geplande kromme; na de overgang (en zonder plan) als kritisch
  // gedempte veer naar de stand (bv. als het heupdoel in rust verschuift).
  keyPelvis(dt) {
    const par = this.stance ? this.stance.par : NEUTRAL(HIP_Z);
    const goal = [this.hipTarget.x + par[0], this.hipTarget.y + par[1], ...par.slice(2)];
    if (!this.pel) this.pel = { x: goal.slice(), v: goal.map(() => 0) };
    const kp = this.keyPlan;
    this.keyTau = kp ? this.keyTime(kp, dt) : 0;
    if (kp && !kp.done) {
      if (this.keyTau >= kp.Tend) kp.done = true;
      const x = kp.P.map((k) => trackAt(k, this.keyTau));
      x[0] += this.hipTarget.x - kp.hip0.x; // (pijltjes tijdens een zet: het heupdoel schuift mee)
      x[1] += this.hipTarget.y - kp.hip0.y;
      this.pel.v = x.map((xi, i) => (xi - this.pel.x[i]) / dt);
      this.pel.x = x;
      return x;
    }
    return smoothDampArr(this.pel.x, this.pel.v, goal, PEL_SMOOTH, dt);
  },

  // Geplande knie-/elleboogrichting nu (wereld) voor ledemaat n met gewricht R en pols/enkel E, of null (geen plan: dan
  // kiest de oplosser per beeld, bv. bij hangen zonder voeten). Bij een gestrekte arm de voorkant van de
  // bovenarm (zo verwacht solveArm het).
  keyDir(n, R, E) {
    const kp = this.keyPlan, sp = kp && kp.sw[n];
    if (!sp) return null;
    const ax = E.clone().sub(R).normalize();
    const d = refOf(ax, this.standF).applyAxisAngle(ax, trackAt(sp.tr, this.keyTau));
    if (isHand(n) && this.anat.circle(R, E, ...this.seg[n]).r < 0.02) d.negate();
    return d;
  },
};
