// Houding per stand (stap 3 van de analyse, .claude-notities): het bekken (positie + draaien / zijwaarts kantelen /
// voor-achter) en de rug worden SAMEN met armen en benen opgelost, met één kostfunctie, één keer per stand (niet per
// beeld). Vroeger stond het bekken altijd vierkant en recht naar de wand en moest alle aanpassing uit armen en benen
// komen (kikker, "karatetrap", dij verdraaid). Een echte klimmer lost veel met de heup op: indraaien (heup tegen de
// wand, drop knee, backstep), bekken kantelen, zijwaarts buigen.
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
// vorige oplossing), daarna lokaal verfijnen met een patroonzoektocht (zoals plan() in climber.js).
import * as THREE from 'three';
import { wp, penetration, segDist, wristTarget, footTargets, FOOT_VARIANTS, GRIP_FINGERS, gripThumb } from './rig.js';
import { LIM, jointCost } from './anatomy.js';

const DEG = Math.PI / 180;
const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };

// Parameters: bekken t.o.v. waar de regels het zetten (dx, dy in m), afstand heupbot–wand (z, m), bekken draaien
// rond de verticale as (yaw: + = rechterheup naar de wand), zijwaarts kantelen (roll: + = rechterheup omlaag),
// voor-achter (pitch: + = bovenlijf achterover), rug t.o.v. het bekken (flex: + = voorover, lat, rot) in radialen.
export const PAR = ['dx', 'dy', 'z', 'yaw', 'roll', 'pitch', 'flex', 'lat', 'rot'];
const LO = [-0.12, -0.12, 0.18, -60 * DEG, -25 * DEG, -20 * DEG, -25 * DEG, -30 * DEG, -40 * DEG];
const HI = [0.12, 0.12, 0.55, 60 * DEG, 25 * DEG, 25 * DEG, 45 * DEG, 30 * DEG, 40 * DEG];
const STEP = [0.04, 0.04, 0.05, 15 * DEG, 8 * DEG, 8 * DEG, 10 * DEG, 8 * DEG, 12 * DEG];
export const NEUTRAL = (z) => [0, 0, z, 0, 0, 0, 0, 0, 0];

// Gewichten (zelfde schaal als jointCost in anatomy.js: 0,3 = aan de normgrens, 6 = 10° voorbij de norm)
export const W = {
  shift: 0.5,    // per (8 cm)² weg van waar de spelregels het bekken zetten (balans boven de voeten)
  effort: 1.0,   // per (10 cm)² zwaartepunt verder van de wand dan EFFORT_Z (alleen met een voet op de wand)
  bend: 1.0,     // per (90°)² elleboogbuiging van een arm aan een greep (hangen met gestrekte armen spaart kracht)
  yaw: 0.3, roll: 0.4, pitch: 0.4, // voorkeur recht naar de wand: per (30°)² / (15°)² / (15°)²
  // per (30°)² dat het bekken anders draait dan in de vorige stand: omdraaien kost tijd en kracht, en de overgang
  // wordt (nog) nergens gecontroleerd (stap 5). Zonder dit wisselde het bekken bij bijna gelijke kost elke zet van
  // +50° naar −50°, en tijdens de zet kruisten de benen.
  turn: 0.5,
  hit: 8,        // per cm romp/hoofd in de wand of een greep (B.body-afstanden zoals pose() ze afdwingt)
  short: 50,     // per cm dat een arm meer dan 2 cm (sleutelbeen kan ~2–5 cm bijschuiven) of een been tekortschiet
};
const EFFORT_Z = 0.25; // m: zwaartepunt tot zo ver van de wand kost geen extra kracht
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
export function bodyAt(M, X, p) {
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
    Q, QT, P: F(Q), T: F(QT), X, chest,
    hip: { lf: at(M.hip.lf, Q, X), rf: at(M.hip.rf, Q, X) },
    sh: { lh: at(M.sh.lh, QT, chest), rh: at(M.sh.rh, QT, chest) },
    neck: at(M.neck, QT, chest), head: at(M.head, QT, chest),
  };
}

// De stand oplossen. c = RigClimber; S = { holds: {lh, rh, lf, rf}, shared: {...}, hip: Vector3 (regels),
// cur: { lf, rf } (huidige voetstand als de voet al op die greep staat, anders null), hist: { lf, rf } (knie zoals
// hij nu staat, voor een voet die blijft staan), pathHard (zie choose in anatomy.js), prev: vorige oplossing }.
export function solveStance(c, S, { steps = 12, budget = 45 } = {}) {
  const t0 = performance.now();
  const M = c.torsoModel, an = c.anat;
  const hands = ['lh', 'rh'].filter((n) => S.holds[n]), feet = ['lf', 'rf'].filter((n) => S.holds[n]);
  const near = c.obstacles.filter((h) => Math.abs(h.pos.x - S.hip.x) < 1.4 && Math.abs(h.pos.y - S.hip.y) < 1.7);
  const wrist = {}, ft = {};
  for (const n of hands) wrist[n] = wristTarget(S.holds[n], SIDE[n], S.shared[n]);
  for (const n of feet) {
    const vars = S.shared[n] || !c.fix.feet || !c.footSize ? [0] : Object.values(FOOT_VARIANTS);
    ft[n] = vars.map((psi) => [psi, footTargets(S.holds[n], SIDE[n], S.shared[n], psi, c.footSize)]);
  }
  // rugbereik bij de lenigheid van dit personage (zelfde LIM als de meetlat), nulstand zoals angles()
  const L = an.lenig, lv = (p) => p[0] + (L - 1) * (p[1] - p[0]), Z = an.zero.spine;
  const SP = { flex: [-lv(LIM.spine.ext), lv(LIM.spine.flex)], lat: lv(LIM.spine.lat), rot: lv(LIM.spine.rot) };

  const legCache = new Map();
  let evals = 0;
  const evalP = (p, fine = false) => {
    evals++;
    const X = new THREE.Vector3(S.hip.x + p[0], S.hip.y + p[1], p[2]);
    const b = bodyAt(M, X, p);
    const parts = { benen: 0, armen: 0, rug: 0, botsing: 0, inspanning: 0, voorkeur: 0 };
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
        // hysterese zoals chooseFoot: de huidige voetstand blijft bij (bijna) gelijke kost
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
      const clear = (E) => E.z >= 0.07 && segDist(E, X, b.neck) >= 0.15;
      const sol = an.solveArm(n, Sh, wrist[n], GRIP_FINGERS, gripThumb(SIDE[n]), { l1, l2, T: b.T, clear, steps: fine ? undefined : steps });
      let cost = sol ? sol.cost + W.bend * (sol.angles.eflex / 90) ** 2 : 0;
      const short = Sh.distanceTo(wrist[n]) - (l1 + l2);
      if (short > 0.02) cost += W.short * (short - 0.02) / 0.01;
      parts.armen += cost;
      arms[n] = sol;
    }
    // rug (borst t.o.v. bekken), gemeten zoals Anatomy.angles()
    const tr = an.trunk(b.P, b.T);
    parts.rug = jointCost(tr.flex - Z.flex, SP.flex[0], SP.flex[1], 0) + jointCost(tr.lat - Z.lat, -SP.lat, SP.lat, 0) +
      jointCost(tr.rot - Z.rot, -SP.rot, SP.rot, 0);
    // romp en hoofd: niet in de wand of een greep
    let hit = Math.max(0, MIN_Z.hips - X.z) + Math.max(0, MIN_Z.chest - b.chest.z) + Math.max(0, MIN_Z.head - b.head.z);
    hit += penetration(X, b.chest, 0.12, near).hold + penetration(b.chest, b.neck, 0.11, near).hold +
      penetration(b.head, b.head, 0.1, near).hold;
    parts.botsing = W.hit * hit / 0.01;
    // inspanning: zwaartepunt (romp + hoofd, ruwe verdeling) dicht bij de wand als de voeten meedragen
    if (feet.length) {
      const comZ = 0.5 * X.z + 0.35 * b.chest.z + 0.15 * b.head.z;
      parts.inspanning = W.effort * (Math.max(0, comZ - EFFORT_Z) / 0.1) ** 2;
    }
    parts.voorkeur = W.shift * (p[0] * p[0] + p[1] * p[1]) / 0.0064 + W.yaw * (p[3] / (30 * DEG)) ** 2 +
      W.roll * (p[4] / (15 * DEG)) ** 2 + W.pitch * (p[5] / (15 * DEG)) ** 2 +
      (S.prev ? W.turn * ((p[3] - S.prev[3]) / (30 * DEG)) ** 2 : 0);
    const cost = parts.benen + parts.armen + parts.rug + parts.botsing + parts.inspanning + parts.voorkeur;
    return { cost, parts, b, legs, arms };
  };

  const clampP = (p) => p.map((v, i) => Math.min(HI[i], Math.max(LO[i], v)));
  // patroonzoektocht vanuit p0: elke parameter ±stap, eerste verbetering nemen; geen verbetering → stappen halveren
  const search = (p0, left) => {
    let p = clampP(p0), best = evalP(p).cost;
    const st = STEP.slice();
    for (let shrink = 0; shrink < 3 && left > 0;) {
      let moved = false;
      for (let i = 0; i < PAR.length && left > 0; i++) {
        for (const s of [1, -1]) {
          const q = p.slice();
          q[i] += s * st[i];
          const qq = clampP(q);
          if (qq[i] === p[i]) continue;
          left--;
          const cst = evalP(qq).cost;
          if (cst < best - 1e-6) { best = cst; p = qq; moved = true; break; }
        }
      }
      if (!moved) { for (let i = 0; i < st.length; i++) st[i] *= 0.5; shrink++; }
    }
    return { p, cost: best };
  };

  // beginstanden per techniek: frontaal (op drie afstanden), ingedraaid links/rechts (borst draait half terug)
  const z0 = S.zHint ?? 0.3;
  const seeds = [
    ['frontaal', [0, 0, z0 - 0.06, 0, 0, 0, 0, 0, 0]], ['frontaal', [0, 0, z0, 0, 0, 0, 0, 0, 0]],
    ['frontaal', [0, 0, z0 + 0.08, 0, 0, 0, 0, 0, 0]],
    ['rechts in', [0, 0, z0, 35 * DEG, 0, 0, 0, 0, -15 * DEG]], ['links in', [0, 0, z0, -35 * DEG, 0, 0, 0, 0, 15 * DEG]],
  ];
  const scored = seeds.map(([tech, p]) => ({ tech, p, cost: evalP(clampP(p)).cost }));
  // verfijnen: de beste frontale, de beste ingedraaide, en de vorige oplossing (zelfde techniek blijft bij twijfel)
  const bestOf = (f) => scored.filter(f).sort((a, b) => a.cost - b.cost)[0];
  const starts = [bestOf((s) => s.tech === 'frontaal'), bestOf((s) => s.tech !== 'frontaal')];
  const results = starts.map((s) => ({ tech: s.tech, ...search(s.p, budget) }));
  let prevRes = null;
  if (S.prev) { prevRes = { tech: 'vorige', ...search(S.prev, budget) }; results.push(prevRes); }
  results.sort((a, b) => a.cost - b.cost);
  let win = results[0];
  if (prevRes && prevRes !== win && prevRes.cost <= win.cost + 0.3 + 0.1 * win.cost) win = prevRes;

  // eindstand fijn uitrekenen (36 standen voor knie/elleboog): voetstanden en knie-/elleboogrichting (wereld) als doel
  // (in de wereld, niet t.o.v. het bekken: tijdens de zet draait het bekken nog, de greep niet)
  const fin = evalP(win.p, true);
  const want = {}, feetPick = {};
  for (const n of feet) {
    const pk = fin.legs.pick[n];
    feetPick[n] = pk.psi;
    want[n] = (pk.sol.dir || pk.sol.ant).clone();
  }
  for (const n of hands) if (fin.arms[n]) want[n] = (fin.arms[n].dir || fin.arms[n].ant).clone();
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +v.toFixed(2)]));
  return { par: win.p, cost: +fin.cost.toFixed(2), parts: round(fin.parts), tech: win.tech, feet: feetPick, want,
    alt: results.map((r) => `${r.tech} ${Math.round(r.p[3] / DEG)}° ${r.cost.toFixed(2)}`), evals,
    ms: +(performance.now() - t0).toFixed(1) };
}
