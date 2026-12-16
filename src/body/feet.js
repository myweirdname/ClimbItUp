/*
 * Foot variant: on the toes, the inside edge or the outside edge of the shoe (footTargets in rig.js), and setting the foot itself.
 *
 * Place in the chain: the foot variant is chosen per stance by the pose solver (stance.js), together with pelvis and
 * spine; it computes the cost of every foot variant with footStanceCost below. During a transition a standing foot turns
 * along with the planned curve (footPsi, body/transition.js). Per frame placeFoot sets the foot.
 *
 * Cost of a foot variant = the leg that has to realise it (solveLeg in anatomy.js) + how far the foot cannot turn in that
 * direction (ankle and shin) + whether the foot as it is actually shown (set steeper if the toes would otherwise go into the
 * wall, steepen) still stays within the ankle range + a leg that does not reach the ankle + a foot through a hold.
 *
 * Methods of RigClimber (util.js addMethods): `this` is the climber. Keeps track of: footVar (per foot the chosen variant,
 * kept up to date by updateFootVariants below), toePrev, footPrev, flatPrev.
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
const FOOT_COLLIDE = 150;    // foot (ankle → ball) through another hold: as bad as a knee through the wall (COLLIDE)
// A foot variant that the leg cannot realise (foot cannot turn in that direction within ankle and shin)
// is not a real variant: the shoe then does not stand like that on the hold. Cost per (deviation / 30°)² on top of solveLeg.
const FOOT_MISS = 4;
// At (almost) equal cost the toes: straight under the body a climber stands on the toes; the edge is for when
// it is needed (frog, turned-in hip). Small compared to the costs of a variant that really strains (5–100).
const EDGE_BIAS = 0.5;

// Toes out of the wall: if the foot (length L from the ankle at distance az from the wall) is longer than the room, it
// stands steeper (heel higher), in the same direction in the wall plane; pf = previous direction in the wall plane (counts 30%:
// if the foot points almost straight at the wall, that direction is undefined and the foot would otherwise flip). Returns
// { d, f } (new direction, direction in the wall plane) or null if the foot does not need to.
// (F: "out of the wall" along n and the wall plane (u, v) of the stance frame F; d and the resulting d in the world, f in the wall plane)
function steepen(az, d, L, pf = new THREE.Vector2(0, -1), F = IDENT) {
  if (!F.ident) d = F.dirToLocal(d);
  if (!(az + d.z * L < TOE_CLEAR && L > 1e-3)) return null;
  const dz = Math.max(-1, (TOE_CLEAR - az) / L), rest = Math.sqrt(Math.max(1 - dz * dz, 0));
  const f = new THREE.Vector2(d.x, d.y).addScaledVector(pf, 0.3).normalize();
  const out = new THREE.Vector3(f.x * rest, f.y * rest, dz);
  return { d: F.ident ? out : F.dirToWorld(out, out), f };
}
// toes (bone) at least this far from the wall. = foot 0.04 + margin 0.005 (thickness.js DIMS_STD.toe). Deliberately NOT per character
// (step thicknesses, 2026-12-14): a foot is not a round sausage – measured around ankle → ball it comes out at 5–10 cm (width, sole), which
// would set every foot steep. Gets a real sole/heel/toe shape in step b.
const TOE_CLEAR = 0.045;

export const feetMethods = {
  // After a new stance (updateStance in rigClimber.js, stance.js chose the foot variants): keep track of the choice per foot.
  // A foot that stays on the same hold turns to its new variant (footPsi follows the planned transition); a foot
  // on a new hold (or matching) is in its variant right away, and if it is on its way, the path around other holds is
  // redone with the real foot shape (ankle + toes of this variant).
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

  // Current foot variant (degrees): a standing foot turns along with the planned transition (A → A' → B)
  footPsi(n) {
    const fv = this.footVar[n];
    if (!fv) return 0;
    const k = this.keyPlan && this.keyPlan.psi[n];
    return k && this.keyPlan.psiHold[n] === fv.hold ? trackAt(k, this.keyTau) : fv.to;
  },

  // Cost of foot variant psi for foot n on hold `hold`, with the hip joint at H (pelvis axes P, default as the
  // pelvis is now). Used by the pose solver per stance (stance.js).
  footStanceCost(n, H, hold, shared, psi, { P, hist = null, steps, holds = this.obstacles, ft, pathHard } = {}) {
    const [l1, l2] = this.seg[n], own = [hold];
    ft = ft || footTargets(hold, SIDE[n], shared, psi, this.footSize);
    const A = ft.ankle;
    const clear = clearKnee(H, A, holds, own, this.dims);
    const want = ft.toe.clone().sub(A).normalize();
    const h = hist || { prev: null, prevAnt: null };
    const sol = this.anat.solveLeg(n, H, A, want, { l1, l2, clear, ...h, P, steps, pathHard });
    let c = sol.cost + FOOT_MISS * (sol.toe.angleTo(want) / (Math.PI / 6)) ** 2 + (psi ? EDGE_BIAS : 0);
    c += this.steepCost(n, A, sol);
    const short = H.distanceTo(A) - (l1 + l2) * 0.995; // the leg does not reach this ankle position
    if (short > 0) c += 2 + 40 * (short / 0.1) ** 2;
    if (psi && penetration(A, ft.ball, SEG_R.foot, holds, own).depth > 0.015) c += FOOT_COLLIDE;
    return { c, sol };
  },

  // What does the foot cost as it is actually shown? If the toes get too close to the wall, placeFoot sets the foot
  // steeper (steepen); then the ankle (dorsal/plantar, foot in/out relative to the shin of this leg pose) can go outside
  // its range. Same penalty as jointCost beyond the limit.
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

  // Set the foot directly: toes to the (smoothly followed) toe direction, but not into the wall (then the
  // foot stands steeper, heel higher), and the cross axis of the foot aligned with that of the shin (ankle = hinge).
  placeFoot(n, toeDir, dt, planned = false) {
    const B = this.B, foot = B[n][2], toe = B[n][3];
    const d = planned ? toeDir.clone() : this.limitDir(this.toePrev[n], toeDir, DEG(TWIST_RATE) * dt, new THREE.Vector3());
    this.toePrev[n] = d.clone();
    d.copy(this.anat.footWithin(n, d, this.footPrev[n]));
    this.footPrev[n] = d.clone();
    const a = wp(foot), L = a.distanceTo(wp(toe));
    // set steeper (heel higher), in the same direction in the wall plane (see steepen)
    const st = steepen(wall.dist(a), d, L, this.flatPrev[n], this.standF);
    if (st) { this.flatPrev[n] = st.f.clone(); d.copy(st.d); this.steepNow++; } // (steepNow: safety net counted, pose audit)
    this.anat.setFrame(foot, d, this.anat.axes(B[n][1]).r, 'r');
  },
};
