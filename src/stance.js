// Houding per stand: het bekken (positie + draaien / zijwaarts kantelen / voor-achter) en de rug worden SAMEN met armen
// en benen opgelost, met één kostfunctie, één keer per stand (niet per beeld). Een echte klimmer lost veel met de heup
// op: indraaien (heup tegen de wand, drop knee, backstep), bekken kantelen, zijwaarts buigen – zonder dat moet alle
// aanpassing uit armen en benen komen (kikker, "karatetrap", dij verdraaid).
//
// Plaats in de keten: regels (rules.js) → kaart (reach.js) → HOUDING PER STAND (dit bestand) → overgang
// (body/transition.js) → beeld per beeld (rigClimber.js). Opgeroepen door RigClimber.solveStanceNow (stand B) en
// planKeys (tussenhouding A').
//
// Invoer: de 4 grepen van de stand (na de zet), de voetstanden (tenen / binnenkant / buitenkant, rig.js) en waar de
// spelregels het bekken zetten (hipTarget). Uitvoer: 9 getallen (PAR) + de gekozen voetstand per voet + de gekozen
// knie-/elleboogrichting (wereld), die de beeld-per-beeld-oplosser als doel meekrijgt.
//
// Kost = anatomische kost van armen en benen (solveArm/solveLeg in anatomy.js, voetstand zoals RigClimber.footStanceCost)
//      + rug (zelfde grenzen als de meetlat) + botsing van de romp met wand en grepen
//      + inspanning (zwaartepunt dicht bij de wand als de voeten op de wand staan; armen niet onnodig gebogen)
//      + kleine voorkeur (recht naar de wand, dicht bij waar de spelregels het bekken zetten).
// Zoeken: een handvol beginstanden per techniek (frontaal op verschillende afstanden, ingedraaid links/rechts, de
// vorige oplossing), daarna lokaal verfijnen met een patroonzoektocht (zoals plan() in rules.js).
import * as THREE from 'three';
import { SIDE, runSync } from './util.js';
import { wp, penetration, holdsNear, wristTarget, footTargets, FOOT_VARIANTS, gripPair, SEG_R } from './rig.js';
import { LIM, jointCost } from './anatomy.js';
import { wall } from './wallShape.js';
import { clearElbow } from './body/clear.js';
import { IDENT } from './frame.js';

const DEG = Math.PI / 180;

// Parameters: bekken t.o.v. waar de regels het zetten (dx, dy in m), afstand heupbot–wand (z, m), bekken draaien
// rond de verticale as (yaw: + = rechterheup naar de wand), zijwaarts kantelen (roll: + = rechterheup omlaag),
// voor-achter (pitch: + = bovenlijf achterover), rug t.o.v. het bekken (flex: + = voorover, lat, rot) in radialen.
export const PAR = ['dx', 'dy', 'z', 'yaw', 'roll', 'pitch', 'flex', 'lat', 'rot'];
const YAW_MAX = 60, FRONT = 15; // graden: bekken draait hoogstens YAW_MAX; tot FRONT heet nog frontaal (zie TECH)
const LO = [-0.12, -0.12, 0.18, -YAW_MAX * DEG, -25 * DEG, -20 * DEG, -25 * DEG, -30 * DEG, -40 * DEG];
const HI = [0.12, 0.12, 0.55, YAW_MAX * DEG, 25 * DEG, 25 * DEG, 45 * DEG, 30 * DEG, 40 * DEG];
const STEP = [0.04, 0.04, 0.05, 15 * DEG, 8 * DEG, 8 * DEG, 10 * DEG, 8 * DEG, 12 * DEG];
export const NEUTRAL = (z) => [0, 0, z, 0, 0, 0, 0, 0, 0];
export const HIP_Z = 0.23; // heupbot–wand bij hangen zonder voeten: de stand is dan NEUTRAL(HIP_Z)

// Gewichten (zelfde schaal als jointCost in anatomy.js: 0,3 = aan de normgrens, 6 = 10° voorbij de norm)
export const W = {
  shift: 0.5,    // per (8 cm)² weg van waar de spelregels het bekken zetten (balans boven de voeten)
  effort: 1.0,   // per (10 cm)² zwaartepunt verder van de wand dan EFFORT_Z (alleen met een voet op de wand)
  bend: 1.0,     // per (90°)² elleboogbuiging van een arm aan een greep (hangen met gestrekte armen spaart kracht)
  yaw: 0.3, roll: 0.4, pitch: 0.4, // voorkeur recht naar de wand: per (30°)² / (15°)² / (15°)²
  hit: 8,        // per cm romp/hoofd in de wand of een greep (B.body-afstanden zoals pose() ze afdwingt)
  short: 50,     // per cm dat een arm meer dan 2 cm (sleutelbeen kan ~2–5 cm bijschuiven) of een been tekortschiet
  // Tussenhouding A' van een zet (S.reach): per cm dat het schouder-/heupgewricht van het vrije ledemaat verder
  // van zijn NIEUWE greep staat dan REACH_A × zijn lengte. Zacht (het lichaam beweegt tijdens het reiken nog verder naar B),
  // maar duidelijk: 1 cm kost evenveel als een gewricht ~3° voorbij zijn norm.
  reach: 2,
  // A' (S.near): gewicht verplaatsen is een kleine beweging (PREP = een kwart van de zet); per (10 cm)² dat het bekken
  // verder van de huidige houding A staat, en nearTurn per (30°)² dat bekken of rug anders draait/kantelt: het gewicht
  // verschuift, het lichaam draait pas mee tijdens het reiken (A' → B). Zonder dit draaide het bekken in die ~0,2 s tot 460°/s.
  near: 0.5, nearTurn: 3,
};
const REACH_A = 0.95;
const EFFORT_Z = 0.25; // m: zwaartepunt tot zo ver van de wand kost geen extra kracht

// Techniek kiezen. Op een verticale wand met de voeten onder je is frontaal (borst en bekken
// naar de wand) de gewone stand; indraaien (drop knee, backstep, heup tegen de wand) is een techniek die je kiest
// omdat ze iets oplevert. Gemeten na stap 3 (Megan, 105 standen): in 2 van de 3 standen scheelde ingedraaid minder dan
// 2 punten met frontaal, meestal alleen doordat het zwaartepunt een paar cm dichter bij de wand kwam – toch stond het
// bekken in 81% van de standen > 15° ingedraaid ("te vaak", oordeel gebruiker). Daarom wordt per techniek apart
// gezocht en wint een ingedraaide stand alleen met een duidelijke marge:
//  - turn: zoveel kost een gewricht dat 5° (de meetfout, TOL) voorbij zijn norm moet (jointCost: 1 + 5·0,5² = 2,25,
//    min 0,3 aan de normgrens) → indraaien als frontaal anders een gewricht duidelijk voorbij de norm vraagt (kikker,
//    dij verdraaid) of evenveel ander voordeel oplevert;
//  - flip: de rem tegen omdraaien geldt alleen voor wisselen van kant (+50° → −50°: de benen kruisen tijdens de zet),
//    niet voor teruggaan naar frontaal. Zelfde drempel;
//  - front: tot zoveel draaien heet nog frontaal (zoals de meetlat: > 15° = ingedraaid).
const TECH = { turn: 2, flip: 2, front: FRONT * DEG };
// draaibereik (graden) van elke techniek: één bron voor de oplosser hieronder en voor RigClimber (techniek houden, yawLim)
export const TECH_YAW = { frontaal: [-FRONT, FRONT], 'rechts in': [FRONT, YAW_MAX], 'links in': [-YAW_MAX, -FRONT] };
const MIN_Z = { hips: 0.2, chest: 0.2, head: 0.16 }; // zoals B.body in rig.js (pose duwt het lichaam anders weg)

const qa = (axis, ang) => new THREE.Quaternion().setFromAxisAngle(axis, ang);
const basis = (F) => new THREE.Matrix4().makeBasis(F.r, F.u, F.f);
// Draaiing (wereld) die assenstelsel A op B brengt
export function frameTurn(A, Bf) {
  return new THREE.Quaternion().setFromRotationMatrix(basis(Bf).multiply(basis(A).transpose()));
}

// Romp meten in T-pose (eenmalig, bij het laden): heupgewrichten t.o.v. het heupbot, de rugwervelketen tot de borst,
// schouders/nek/hoofd t.o.v. de borst. In T-pose zijn bekken- en borstassen de anatomische assen van het lichaam.
export function measureTorso(B, an) {
  const hips = wp(B.hips), chest = wp(an.chest), P = an.axes(B.hips);
  const chain = [];
  for (let b = an.chest; b && b !== B.hips; b = b.parent) chain.unshift(b);
  const seg = [];
  let prev = hips;
  for (const b of chain) { const p = wp(b); seg.push(p.clone().sub(prev)); prev = p; }
  return {
    r0: P.r.clone(), u0: P.u.clone(), f0: P.f.clone(), chain, seg,
    hip: { lf: wp(B.lf[0]).sub(hips), rf: wp(B.rf[0]).sub(hips) },
    sh: { lh: wp(B.lh[0]).sub(chest), rh: wp(B.rh[0]).sub(chest) },
    neck: wp(B.neck || B.head).sub(chest), head: wp(B.head).sub(chest),
  };
}

// Lichaam voor parameters p met het heupbot in X: assen van bekken (P) en borst (T), heup- en schoudergewrichten,
// borst, nek, hoofd. De rugdraaiing is gelijk verdeeld over de rugwervelbotten (zoals pose() ze zet).
// X en p in het standframe F (frame.js; de T-pose-assen van M = het standframe), uitkomst in de wereld: de draaiing van F komt
// vóór de bekkendraaiing (natuurlijke wand: F = IDENT, niets omgerekend).
export function bodyAt(M, X, p, F = IDENT) {
  const b = bodyLocal(M, X, p);
  if (F.ident) return b;
  b.Q.premultiply(F.q); b.QT.premultiply(F.q);
  for (const A of [b.P, b.T]) for (const k of ['r', 'u', 'f']) F.dirToWorld(A[k], A[k]);
  for (const v of [b.X, b.chest, b.hip.lf, b.hip.rf, b.sh.lh, b.sh.rh, b.neck, b.head]) F.toWorld(v, v);
  return b;
}
function bodyLocal(M, X, p) {
  const Q = qa(M.u0, p[3]).multiply(qa(M.f0, p[4])).multiply(qa(M.r0, p[5]));
  const w = M.r0.clone().multiplyScalar(-p[6]).addScaledVector(M.f0, p[7]).addScaledVector(M.u0, p[8]);
  const ang = w.length();
  const Qs = ang > 1e-9 ? qa(w.divideScalar(ang), ang) : new THREE.Quaternion();
  const part = new THREE.Quaternion().slerp(Qs, 1 / M.seg.length);
  const cum = new THREE.Quaternion(), chest = X.clone();
  for (const s of M.seg) { chest.add(s.clone().applyQuaternion(cum).applyQuaternion(Q)); cum.multiply(part); }
  const QT = Q.clone().multiply(Qs);
  const F = (q) => ({ r: M.r0.clone().applyQuaternion(q), u: M.u0.clone().applyQuaternion(q), f: M.f0.clone().applyQuaternion(q) });
  const at = (o, q, from) => from.clone().add(o.clone().applyQuaternion(q));
  return {
    Q, QT, P: F(Q), T: F(QT), X: X.clone(), chest,
    hip: { lf: at(M.hip.lf, Q, X), rf: at(M.hip.rf, Q, X) },
    sh: { lh: at(M.sh.lh, QT, chest), rh: at(M.sh.rh, QT, chest) },
    neck: at(M.neck, QT, chest), head: at(M.head, QT, chest),
  };
}

// De stand oplossen. c = RigClimber; S = { holds: {lh, rh, lf, rf}, shared: {...}, hip: Vector3 (regels),
// cur: { lf, rf } (huidige voetstand als de voet al op die greep staat, anders null), hist: { lf, rf } (knie zoals
// hij nu staat, voor een voet die blijft staan), pathHard (zie choose in anatomy.js), prev: vorige oplossing }.
// yawLim = [min, max] in graden: alleen voor metingen (tools/poseAudit.js: beste frontale vs. beste ingedraaide stand).
// Tussenhouding A' van een zet (body/transition.js planKeys): S.reach = { n, target } (het vrije ledemaat staat nog op zijn
// oude greep in S.holds; zijn gewricht moet zijn nieuwe greep kunnen bereiken: kost W.reach), S.feetVars = { lf: [psi…] }
// (toegelaten voetstanden), S.wide (m: hoe ver het bekken van S.hip mag), S.extra = [par…] (extra beginstanden),
// S.histArm = { lh: { prev, prevAnt } } (elleboog zoals hij nu staat: zoals S.hist voor de knie), S.near = par van A.
// solveStanceGen = hetzelfde in stukjes (generator: `yield` na elke evaluatie, zie runSync in util.js); het spel spreidt
// zo het werk over enkele beelden (RigClimber.update), zelfde rekenwerk en uitkomst.
export function solveStance(c, S, opts) {
  return runSync(solveStanceGen(c, S, opts));
}
export function* solveStanceGen(c, S, { steps = 12, budget = 45, yawLim = null } = {}) {
  const t0 = performance.now();
  const M = c.torsoModel, an = c.anat;
  const hands = ['lh', 'rh'].filter((n) => S.holds[n]), feet = ['lf', 'rf'].filter((n) => S.holds[n]);
  const Fs = c.standF || IDENT; // standframe van de klimmer (S.hip en de bekkenparameters staan erin)
  const near = holdsNear(c.obstacles, Fs.toWorld(S.hip));
  const wrist = {}, ft = {};
  for (const n of hands) wrist[n] = wristTarget(S.holds[n], SIDE[n], S.shared[n]);
  for (const n of feet) {
    const vars = S.shared[n] || !c.footSize ? [0] : S.feetVars?.[n] || Object.values(FOOT_VARIANTS);
    ft[n] = vars.map((psi) => [psi, footTargets(S.holds[n], SIDE[n], S.shared[n], psi, c.footSize)]);
  }
  // rugbereik bij de lenigheid van dit personage (zelfde LIM als de meetlat), nulstand zoals angles()
  const L = an.lenig, lv = (p) => p[0] + (L - 1) * (p[1] - p[0]), Z = an.zero.spine;
  const SP = { flex: [-lv(LIM.spine.ext), lv(LIM.spine.flex)], lat: lv(LIM.spine.lat), rot: lv(LIM.spine.rot) };

  const legCache = new Map();
  let evals = 0;
  const evalP = (p, fine = false) => {
    evals++;
    const b = bodyAt(M, new THREE.Vector3(S.hip.x + p[0], S.hip.y + p[1], p[2]), p, Fs), X = b.X; // (X: heupbot, wereld)
    const parts = { benen: 0, armen: 0, rug: 0, botsing: 0, inspanning: 0, voorkeur: 0, reik: 0 };
    // benen (hangen alleen van het bekken af: in de cache)
    const key = fine ? null : p.slice(0, 6).map((v) => v.toFixed(4)).join();
    let legs = key && legCache.get(key);
    if (!legs) {
      legs = { cost: 0, pick: {} };
      for (const n of feet) {
        let best = null, cur = null;
        for (const [psi, f] of ft[n]) {
          const r = c.footStanceCost(n, b.hip[n], S.holds[n], S.shared[n], psi, { P: b.P, steps: fine ? undefined : steps, holds: near, ft: f,
            hist: S.hist?.[n], pathHard: S.pathHard });
          r.psi = psi;
          // harde voorwaarde: de enkel staat op de greep (een been kan niet bijschuiven zoals een sleutelbeen)
          const [l1, l2] = c.seg[n], short = b.hip[n].distanceTo(f.ankle) - (l1 + l2) * 0.995;
          if (short > 0) r.c += W.short * short / 0.01;
          if (!best || r.c < best.c) best = r;
          if (psi === S.cur?.[n]) cur = r;
        }
        // hysterese: de huidige voetstand blijft bij (bijna) gelijke kost
        if (cur && cur.c <= best.c + 0.3 + 0.1 * best.c) best = cur;
        legs.cost += best.c;
        legs.pick[n] = best;
      }
      if (key) legCache.set(key, legs);
    }
    parts.benen = legs.cost;
    // armen
    const arms = {};
    for (const n of hands) {
      const [l1, l2] = c.seg[n], Sh = b.sh[n];
      const clear = clearElbow(X, b.neck);
      const sol = an.solveArm(n, Sh, wrist[n], ...gripPair(S.holds[n], SIDE[n], Fs), { l1, l2, T: b.T, clear, steps: fine ? undefined : steps,
        ...(S.histArm?.[n] || {}) });
      let cost = sol ? sol.cost + W.bend * (sol.angles.eflex / 90) ** 2 : 0;
      const short = Sh.distanceTo(wrist[n]) - (l1 + l2);
      if (short > 0.02) cost += W.short * (short - 0.02) / 0.01;
      parts.armen += cost;
      arms[n] = sol;
    }
    // A': kan het vrije ledemaat vanaf hier zijn nieuwe greep bereiken?
    if (S.reach) {
      const n = S.reach.n, root = n[1] === 'h' ? b.sh[n] : b.hip[n], [l1, l2] = c.seg[n];
      const over = root.distanceTo(S.reach.target) - REACH_A * (l1 + l2);
      if (over > 0) parts.reik = W.reach * over / 0.01;
    }
    // rug (borst t.o.v. bekken), gemeten zoals Anatomy.angles()
    const tr = an.trunk(b.P, b.T);
    parts.rug = jointCost(tr.flex - Z.flex, SP.flex[0], SP.flex[1], 0) + jointCost(tr.lat - Z.lat, -SP.lat, SP.lat, 0) +
      jointCost(tr.rot - Z.rot, -SP.rot, SP.rot, 0);
    // romp en hoofd: niet in de wand of een greep
    let hit = Math.max(0, MIN_Z.hips - wall.dist(X)) + Math.max(0, MIN_Z.chest - wall.dist(b.chest)) + Math.max(0, MIN_Z.head - wall.dist(b.head));
    hit += penetration(X, b.chest, SEG_R.romp, near).hold + penetration(b.chest, b.neck, SEG_R.borst, near).hold +
      penetration(b.head, b.head, SEG_R.hoofd, near).hold;
    parts.botsing = W.hit * hit / 0.01;
    // inspanning: zwaartepunt (romp + hoofd, ruwe verdeling) dicht bij de wand als de voeten meedragen
    if (feet.length) {
      const comZ = 0.5 * wall.dist(X) + 0.35 * wall.dist(b.chest) + 0.15 * wall.dist(b.head);
      parts.inspanning = W.effort * (Math.max(0, comZ - EFFORT_Z) / 0.1) ** 2;
    }
    if (S.near) for (let i = 0; i < 9; i++) parts.voorkeur += (i < 3 ? W.near : W.nearTurn) * ((p[i] - S.near[i]) / (i < 3 ? 0.1 : 30 * DEG)) ** 2;
    parts.voorkeur += W.shift * (p[0] * p[0] + p[1] * p[1]) / 0.0064 + W.yaw * (p[3] / (30 * DEG)) ** 2 +
      W.roll * (p[4] / (15 * DEG)) ** 2 + W.pitch * (p[5] / (15 * DEG)) ** 2;
    const cost = parts.benen + parts.armen + parts.rug + parts.botsing + parts.inspanning + parts.voorkeur + parts.reik;
    return { cost, parts, b, legs, arms, tr };
  };

  const lo = LO.slice(), hi = HI.slice();
  if (yawLim) { lo[3] = yawLim[0] * DEG; hi[3] = yawLim[1] * DEG; }
  if (S.wide) { lo[0] = lo[1] = -S.wide; hi[0] = hi[1] = S.wide; }
  // yr = [min, max] draaien voor deze techniek (binnen lo/hi)
  const clampP = (p, yr = [lo[3], hi[3]]) => p.map((v, i) => (i === 3 ? Math.min(yr[1], Math.max(yr[0], v)) : Math.min(hi[i], Math.max(lo[i], v))));
  // patroonzoektocht vanuit p0: elke parameter ±stap, eerste verbetering nemen; geen verbetering → stappen halveren
  const search = function* (p0, left, yr) {
    let p = clampP(p0, yr), best = evalP(p).cost;
    yield;
    const st = STEP.slice();
    for (let shrink = 0; shrink < 3 && left > 0;) {
      let moved = false;
      for (let i = 0; i < PAR.length && left > 0; i++) {
        for (const s of [1, -1]) {
          const q = p.slice();
          q[i] += s * st[i];
          const qq = clampP(q, yr);
          if (qq[i] === p[i]) continue;
          left--;
          const cst = evalP(qq).cost;
          yield;
          if (cst < best - 1e-6) { best = cst; p = qq; moved = true; break; }
        }
      }
      if (!moved) { for (let i = 0; i < st.length; i++) st[i] *= 0.5; shrink++; }
    }
    return { p, cost: best };
  };

  // beginstanden per techniek: frontaal (op drie afstanden), ingedraaid links/rechts (borst draait half terug)
  const z0 = 0.3;
  const seeds = [
    ['frontaal', [0, 0, z0 - 0.06, 0, 0, 0, 0, 0, 0]], ['frontaal', [0, 0, z0, 0, 0, 0, 0, 0, 0]],
    ['frontaal', [0, 0, z0 + 0.08, 0, 0, 0, 0, 0, 0]],
    ['rechts in', [0, 0, z0, 35 * DEG, 0, 0, 0, 0, -15 * DEG]], ['links in', [0, 0, z0, -35 * DEG, 0, 0, 0, 0, 15 * DEG]],
  ];
  // elke techniek apart (draaien binnen haar eigen bereik), vanuit haar beste beginstand of de vorige
  // oplossing als die bij deze techniek hoort; daarna kiezen met de drempels van TECH
  const range = Object.fromEntries(Object.entries(TECH_YAW).map(([k, [a, b]]) => [k, [a * DEG, b * DEG]]));
  const res = {};
  for (const [tech, [a, b]] of Object.entries(range)) {
    const yr = [Math.max(a, lo[3]), Math.min(b, hi[3])];
    if (yr[0] > yr[1]) continue; // (alleen bij metingen met yawLim)
    const cand = seeds.filter((sd) => sd[0] === tech).map(([, p]) => p);
    if (S.prev && S.prev[3] >= yr[0] && S.prev[3] <= yr[1]) cand.push(S.prev);
    for (const p of S.extra || []) if (p[3] >= yr[0] - 1e-9 && p[3] <= yr[1] + 1e-9) cand.push(p);
    const sc = [];
    for (const p of cand) { sc.push({ p, cost: evalP(clampP(p, yr)).cost }); yield; }
    const start = sc.sort((x, y) => x.cost - y.cost)[0];
    const found = yield* search(start.p, budget, yr);
    res[tech] = { tech, ...found };
  }
  const front = res.frontaal, right = res['rechts in'], left = res['links in'];
  let turned = right && left ? (right.cost <= left.cost ? right : left) : right || left;
  // vorige stand ingedraaid: naar de andere kant alleen bij duidelijke winst t.o.v. dezelfde kant
  const same = S.prev ? (S.prev[3] > TECH.front ? right : S.prev[3] < -TECH.front ? left : null) : null;
  if (same && right && left) { const other = same === right ? left : right; turned = other.cost < same.cost - TECH.flip ? other : same; }
  const win = front && !(turned && turned.cost < front.cost - TECH.turn) ? front : turned;
  const results = [front, right, left].filter(Boolean);

  // eindstand fijn uitrekenen (36 standen voor knie/elleboog): voetstanden en knie-/elleboogrichting (wereld) als doel
  // (in de wereld, niet t.o.v. het bekken: tijdens de zet draait het bekken nog, de greep niet)
  yield;
  const fin = evalP(win.p, true);
  const want = {}, feetPick = {};
  for (const n of feet) {
    const pk = fin.legs.pick[n];
    feetPick[n] = pk.psi;
    want[n] = (pk.sol.dir || pk.sol.ant).clone();
  }
  for (const n of hands) if (fin.arms[n]) want[n] = (fin.arms[n].dir || fin.arms[n].ant).clone();
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +v.toFixed(2)]));
  const legs = Object.fromEntries(feet.map((n) => [n, { cost: +fin.legs.pick[n].c.toFixed(2), angles: fin.legs.pick[n].sol.angles }]));
  // gewrichtshoeken van de oplossing zoals Anatomy.angles() ze meet (voor violations(): oordeel over de stand zelf,
  // los van hoe het been per beeld er later naartoe beweegt – kloof regels ↔ lichaam, stap 4)
  const angles = { spine: { flex: fin.tr.flex - Z.flex, lat: fin.tr.lat - Z.lat, rot: fin.tr.rot - Z.rot } };
  for (const n of feet) angles[n] = fin.legs.pick[n].sol.angles;
  for (const n of hands) if (fin.arms[n]) angles[n] = fin.arms[n].angles;
  // wat het lichaam in deze houding NIET haalt: een ledemaat reikt niet tot zijn greep (been > 99,5% van zijn lengte, arm
  // > 2 cm te kort), knie/elleboog botst (wand, greep, romp), romp/hoofd botst
  const fails = [];
  for (const n of feet) {
    const pk = fin.legs.pick[n], f = ft[n].find(([psi]) => psi === pk.psi)[1], [l1, l2] = c.seg[n];
    const sh = fin.b.hip[n].distanceTo(f.ankle) - (l1 + l2) * 0.995;
    if (sh > 0.005) fails.push(`${n} reikt niet (${(sh * 100).toFixed(1)} cm)`);
    if (!pk.sol.ok) fails.push(`${n} knie botst`);
  }
  for (const n of hands) {
    const [l1, l2] = c.seg[n], sh = fin.b.sh[n].distanceTo(wrist[n]) - (l1 + l2) - 0.02;
    if (sh > 0.005) fails.push(`${n} reikt niet (${(sh * 100).toFixed(1)} cm)`);
    if (fin.arms[n] && !fin.arms[n].ok) fails.push(`${n} elleboog botst`);
  }
  if (fin.parts.botsing > 0.5) fails.push(`romp botst (${(fin.parts.botsing / W.hit).toFixed(1)} cm)`);
  return { par: win.p, cost: +fin.cost.toFixed(2), parts: round(fin.parts), legs, angles, fails, tech: win.tech, feet: feetPick, want,
    alt: results.map((r) => `${r.tech} ${Math.round(r.p[3] / DEG)}° ${r.cost.toFixed(2)}`), evals,
    ms: +(performance.now() - t0).toFixed(1) };
}
