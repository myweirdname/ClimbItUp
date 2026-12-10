/*
 * Voetstand: op de tenen, de binnenkant of de buitenkant van de schoen (footTargets in rig.js), en de voet zelf zetten.
 *
 * Plaats in de keten: de voetstand wordt per stand gekozen door de houdingsoplosser (stance.js), samen met bekken en
 * rug; die rekent de kost van elke voetstand met footStanceCost hieronder. Tijdens een overgang draait een staande voet
 * mee met de geplande kromme (footPsi, body/transition.js). Per beeld zet placeFoot de voet.
 *
 * Kost van een voetstand = het been dat hem moet waarmaken (solveLeg in anatomy.js) + hoe ver de voet niet in die
 * richting kan (enkel en scheenbeen) + of de voet zoals hij echt getoond wordt (steiler gezet als de tenen anders in de
 * wand gaan, steepen) nog binnen het enkelbereik blijft + een been dat niet tot de enkel reikt + een voet door een greep.
 *
 * Methoden van RigClimber (util.js addMethods): `this` is de klimmer. Houdt bij: footVar (per voet de gekozen stand,
 * bijgehouden door updateFootVariants hieronder), toePrev, footPrev, flatPrev.
 */
import * as THREE from 'three';
import { footTargets, penetration, wp, SEG_R } from '../rig.js';
import { wall } from '../wallShape.js';
import { clearKnee } from './clear.js';
import { IDENT } from '../frame.js';
import { SIDE } from '../util.js';
import { trackAt, pathLift, FOOT_ARC } from './transition.js';
import { TWIST_RATE } from './limbs.js';

const DEG = THREE.MathUtils.degToRad;
const FOOT_COLLIDE = 150;    // voet (enkel → bal) door een andere greep: even erg als een knie door de wand (COLLIDE)
// Een voetstand die het been niet kan waarmaken (voet kan binnen enkel en scheenbeen niet in die richting draaien)
// is geen echte stand: de schoen staat dan niet zo op de greep. Kost per (afwijking / 30°)² bovenop solveLeg.
const FOOT_MISS = 4;
// Bij (bijna) gelijke kost de tenen: recht onder het lichaam staat een klimmer op de tenen; de rand is voor als
// het nodig is (kikker, ingedraaide heup). Klein t.o.v. de kosten van een stand die echt wringt (5–100).
const EDGE_BIAS = 0.5;

// Tenen uit de wand: is de voet (lengte L vanaf de enkel op afstand az van de wand) langer dan de ruimte, dan staat
// hij steiler (hiel hoger), in dezelfde richting in het wandvlak; pf = vorige richting in het wandvlak (telt 30% mee:
// wijst de voet bijna recht naar de wand, dan is die richting onbepaald en klapt de voet anders om). Geeft
// { d, f } (nieuwe richting, richting in het wandvlak) of null als de voet niet hoeft.
// (F: "uit de wand" langs n en het wandvlak (u, v) van het standframe F; d en de uitkomst d in de wereld, f in het wandvlak)
function steepen(az, d, L, pf = new THREE.Vector2(0, -1), F = IDENT) {
  if (!F.ident) d = F.dirToLocal(d);
  if (!(az + d.z * L < TOE_CLEAR && L > 1e-3)) return null;
  const dz = Math.max(-1, (TOE_CLEAR - az) / L), rest = Math.sqrt(Math.max(1 - dz * dz, 0));
  const f = new THREE.Vector2(d.x, d.y).addScaledVector(pf, 0.3).normalize();
  const out = new THREE.Vector3(f.x * rest, f.y * rest, dz);
  return { d: F.ident ? out : F.dirToWorld(out, out), f };
}
const TOE_CLEAR = 0.045; // tenen (bot) minstens zo ver van de wand

export const feetMethods = {
  // Na een nieuwe stand (updateStance in rigClimber.js, stance.js koos de voetstanden): per voet de keuze bijhouden.
  // Een voet die op dezelfde greep blijft, draait naar zijn nieuwe stand (footPsi volgt de geplande overgang); een voet
  // op een nieuwe greep (of matchen) staat meteen in zijn stand, en is hij onderweg, dan het pad om andere grepen heen
  // opnieuw met de echte voetvorm (enkel + tenen van deze stand).
  updateFootVariants(holdOf, sharedOf) {
    for (const n of ['lf', 'rf']) {
      const h = holdOf(n);
      if (!h) { delete this.footVar[n]; continue; }
      const shared = sharedOf(n), fv = this.footVar[n];
      const pick = this.stance.feet[n] ?? 0;
      if (fv && fv.hold === h && fv.shared === shared) { fv.to = pick; continue; }
      this.footVar[n] = { hold: h, shared, to: pick };
      const m = this.limbs[n].move;
      if (m && m.hold === h && pick) {
        const ft = footTargets(h, SIDE[n], shared, pick, this.footSize);
        m.lift = pathLift(m.fromIK, ft.ankle, this.obstacles, [m.fromHold, h],
          [[new THREE.Vector3(), 0.05], [ft.toe.clone().sub(ft.ankle), 0.03]], FOOT_ARC, this.standF);
      }
    }
  },

  // Huidige voetstand (graden): een staande voet draait mee met de geplande overgang (A → A' → B)
  footPsi(n) {
    const fv = this.footVar[n];
    if (!fv) return 0;
    const k = this.keyPlan && this.keyPlan.psi[n];
    return k && this.keyPlan.psiHold[n] === fv.hold ? trackAt(k, this.keyTau) : fv.to;
  },

  // Kost van voetstand psi voor voet n op greep `hold`, met het heupgewricht in H (bekkenassen P, standaard zoals het
  // bekken nu staat). Gebruikt door de houdingsoplosser per stand (stance.js).
  footStanceCost(n, H, hold, shared, psi, { P, hist = null, steps, holds = this.obstacles, ft, pathHard } = {}) {
    const [l1, l2] = this.seg[n], own = [hold];
    ft = ft || footTargets(hold, SIDE[n], shared, psi, this.footSize);
    const A = ft.ankle;
    const clear = clearKnee(H, A, holds, own);
    const want = ft.toe.clone().sub(A).normalize();
    const h = hist || { prev: null, prevAnt: null };
    const sol = this.anat.solveLeg(n, H, A, want, { l1, l2, clear, ...h, P, steps, pathHard });
    let c = sol.cost + FOOT_MISS * (sol.toe.angleTo(want) / (Math.PI / 6)) ** 2 + (psi ? EDGE_BIAS : 0);
    c += this.steepCost(n, A, sol);
    const short = H.distanceTo(A) - (l1 + l2) * 0.995; // reikt het been niet tot deze enkelstand
    if (short > 0) c += 2 + 40 * (short / 0.1) ** 2;
    if (psi && penetration(A, ft.ball, SEG_R.voet, holds, own).depth > 0.015) c += FOOT_COLLIDE;
    return { c, sol };
  },

  // Wat kost de voet zoals hij echt getoond wordt? Komen de tenen te dicht bij de wand, dan zet placeFoot de voet
  // steiler (steepen); dan kan de enkel (dorsaal/plantair, voet in/uit t.o.v. het scheenbeen van deze beenstand) buiten
  // zijn bereik gaan. Zelfde straf als jointCost buiten de grens.
  steepCost(n, A, sol) {
    const st = steepen(wall.dist(A), sol.toe, this.footSize.len, undefined, this.standF);
    if (!st || !sol.sd) return 0;
    const an = this.anat, z = an.zero[n], k = DEG(sol.krot), t = st.d;
    const as = sol.refS.clone().multiplyScalar(Math.cos(k)).addScaledVector(sol.medS, Math.sin(k));
    const med = sol.medS.clone().multiplyScalar(Math.cos(k)).addScaledVector(sol.refS, -Math.sin(k));
    const R = an.range('leg', { kflex: sol.angles.kflex });
    const dorsi = THREE.MathUtils.radToDeg(Math.atan2(t.dot(as), t.dot(sol.sd))) - z.dorsi;
    const fyaw = THREE.MathUtils.radToDeg(Math.atan2(t.dot(med), t.dot(as))) - z.fyaw;
    const out = (x, [lo, hi]) => { const o = x > hi ? x - hi : x < lo ? lo - x : 0; return o > 0 ? 1 + 5 * (o / 10) ** 2 : 0; };
    return out(dorsi, R.dorsi) + out(fyaw, R.fyaw);
  },

  // Voet rechtstreeks zetten: tenen naar de (vloeiend gevolgde) teenrichting, maar niet in de wand (dan staat de
  // voet steiler, hiel hoger), en de dwarsas van de voet gelijk met die van het scheenbeen (enkel = scharnier).
  placeFoot(n, toeDir, dt, planned = false) {
    const B = this.B, foot = B[n][2], toe = B[n][3];
    const d = planned ? toeDir.clone() : this.limitDir(this.toePrev[n], toeDir, DEG(TWIST_RATE) * dt, new THREE.Vector3());
    this.toePrev[n] = d.clone();
    d.copy(this.anat.footWithin(n, d, this.footPrev[n]));
    this.footPrev[n] = d.clone();
    const a = wp(foot), L = a.distanceTo(wp(toe));
    // steiler zetten (hiel hoger), in dezelfde richting in het wandvlak (zie steepen)
    const st = steepen(wall.dist(a), d, L, this.flatPrev[n], this.standF);
    if (st) { this.flatPrev[n] = st.f.clone(); d.copy(st.d); this.steepNow++; } // (steepNow: vangnet geteld, meetlat)
    this.anat.setFrame(foot, d, this.anat.axes(B[n][1]).r, 'r');
  },
};
