/*
 * Placing limbs, frame by frame: arm (upper arm, forearm, hand) and leg (thigh, shin).
 *
 * Place in the chain: last step. rigClimber.js pose chooses the knee/elbow position per limb (the planned one from
 * body/transition.js keyDir, or without a plan a choice of the per-frame solver with wantOf as target); placeArm and
 * placeLeg set the bones directly with it (real hinge, no accidental rotation from the animation).
 *
 * - With a planned transition they follow the curve without limiters (it is already smooth).
 * - Without a plan (e.g. hanging without feet) knee/elbow, shin, foot and hand turn at most SWIVEL_RATE /
 *   TWIST_RATE (limitDir).
 * - The hand stays within the range of forearm and wrist (anatomy.js handWithin/handFrom): a hand that holds on does not rotate
 *   on its hold, a hand that is being moved goes in joint space from releasing to grabbing (HAND_RATE).
 *
 * - Safety net (wallSafe, "nothing through the wall"): if thigh/shin (or upper arm/forearm) would go through the wall in the shown
 *   knee/elbow position, the limb takes the closest free position around its axis and then follows the plan again, along free
 *   positions and at most SAFE_RATE. It counts in the pose audit (safetyNow): it may not hide anything.
 *
 * Methods of RigClimber (util.js addMethods): `this` is the climber. Keeps track of: swiv (knee/elbow direction), ant
 * (front of upper arm/thigh), krot (shin rotation), lastAxis, handPrev, handWant, handWorld, gripOri, safeOn.
 */
import * as THREE from 'three';
import { WANT_W, TOL } from '../anatomy.js';
import { gripDirs } from '../rig.js';
import { SIDE } from '../util.js';
import { mj } from './transition.js';
import { wall, SAFE } from '../wallShape.js';
import { IDENT } from '../frame.js';

const DEG = THREE.MathUtils.degToRad;
// Without a planned transition (planKeys plans no limb if the stance has no knee/elbow target, e.g. hanging without
// feet): the solver chooses per frame, and then knee/elbow, shin, foot and hand turn at most this fast
const SWIVEL_RATE = 1.5 * Math.PI; // elbow/knee turns at most 270°/s to a new position
export const TWIST_RATE = 240;          // shin and hand turn at most this many °/s to a new pose
const PRO_SHARE = 0.5;           // part of the pronation/supination that sits in the forearm bone (rest: wrist)
// °/s: how fast pronation and wrist turn at most (in joint space: between two poses within the range the hand stays
// within the range). Well below what a forearm can do (a fast pronation reaches > 1000°/s), but without a jump.
const HAND_RATE = 300;
// Safety net: a knee/elbow turns at most this fast along free positions (°/s; like KEY_RATE of the planned transition),
// positions checked every SAFE_STEP°, border between free and not free then refined (halving)
const SAFE_RATE = 360, SAFE_STEP = 5;
const wrapPi = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
// A direction perpendicular to v (helper axis = x or y of the stance frame F: this way the samples of the safety net start at the same position
// relative to the wall, also on a tilted wall)
const perpOf = (v, F = IDENT) => (F.ident ? (Math.abs(v.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0))
  : (Math.abs(v.dot(F.u)) < 0.9 ? F.u.clone() : F.v.clone())).cross(v).normalize();

export const limbMethods = {
  // Knee/elbow direction that the solver chose per stance (world): target for the per-frame solver. For a limb
  // that is on its way, the target only counts as the move progresses (t²): at departure the hand/foot is still on the
  // old hold, and the knee/elbow position of the new hold does not fit there (otherwise the knee swings around).
  wantOf(n) {
    const w = this.stance && this.stance.want[n];
    if (!w) return {};
    const m = this.limbs[n].move, k = m ? m.t * m.t : 1;
    return k > 0 ? { want: w, wantW: WANT_W * k } : {};
  },

  // Follow direction `want` from `prev`, at most `max` radians per frame (and keep it perpendicular to `axis`)
  limitDir(prev, want, max, axis) {
    if (!prev) return want.clone();
    const p = prev.clone().addScaledVector(axis, -prev.dot(axis)).normalize();
    const ang = p.angleTo(want);
    if (!(ang > max)) return want.clone();
    const ax = new THREE.Vector3().crossVectors(p, want);
    if (ax.lengthSq() < 1e-8) ax.copy(axis.lengthSq() > 1e-8 ? axis : perpOf(p, this.standF)); // exactly opposite
    return p.applyAxisAngle(ax.normalize(), max).normalize();
  },

  // ---------- Safety net: nothing through the wall ----------
  // Limb n with joint R and wrist/ankle E, shown knee/elbow direction `want` (world; usually the plan). If the sausages
  // R–knee (thickness r1) and knee–E (r2) are not more than SAFE into the wall, and the safety net did not step in on the previous frame: null (nothing
  // changed). Otherwise the direction the body shows this frame: departs from how the limb was on the previous frame (swiv, no
  // jump), towards the plan or – if that goes through the wall – the closest free position next to it, along free positions and at most
  // SAFE_RATE (a knee that touches the wall on one side does not go through the wall to the other side). No free way: stay
  // at the border.
  // Anatomy (2026-12-09): the safety net only chooses and passes positions WITHIN the human range (beyondAt(dir) = degrees
  // beyond the extreme, ≤ TOL; anatomy.js beyond). It used to turn a knee "around the back" to the only free position (Ninja
  // seed 7 move 16: hip external rotation +102° → internal rotation +109°). No position that is both free and within range: the position within range
  // that is least deep in the wall (touching, if need be slightly through it – reported in safetyFallback); rather that than an impossible
  // hip or shoulder.
  wallSafe(n, R, E, want, r1, r2, dt, beyondAt = null) {
    const [l1, l2] = this.seg[n], c = this.anat.circle(R, E, l1, l2);
    if (c.r < 0.02 || !want) { this.safeOn[n] = false; return null; } // straight: the knee/elbow is fixed
    const ax = c.axis, u1 = perpOf(ax, this.standF), u2 = new THREE.Vector3().crossVectors(ax, u1);
    const dirAt = (a) => u1.clone().multiplyScalar(Math.cos(a)).addScaledVector(u2, Math.sin(a));
    const depthAt = (a) => { const K = c.center.clone().addScaledVector(dirAt(a), c.r); return Math.max(wall.depth(R, K, r1), wall.depth(K, E, r2)); };
    const free = (a) => depthAt(a) <= SAFE;
    const cache = new Map();
    const over = (a) => {
      if (!beyondAt) return 0;
      const key = Math.round(wrapPi(a) * 1e4);
      if (!cache.has(key)) cache.set(key, beyondAt(dirAt(a)));
      return cache.get(key);
    };
    const ok = (a) => free(a) && over(a) <= TOL;
    const angOf = (d) => Math.atan2(d.dot(u2), d.dot(u1));
    const phiP = angOf(want);
    const okP = free(phiP); // (the plan itself: only the wall – whether the plan is anatomically fine is decided by planKeys)
    if (okP && !this.safeOn[n]) return null;
    const prev = this.swiv[n], phiC = prev && Math.abs(prev.dot(ax)) < 0.999 ? angOf(prev) : phiP;
    const st = (SAFE_STEP * Math.PI) / 180;
    // refine the border between a (free) and b (not free)
    const edge = (a, b) => { for (let i = 0; i < 10; i++) { const m = a + (b - a) / 2; if (ok(m)) a = m; else b = m; } return a; };
    // target: the plan, or the closest free position next to the plan (both sides; whichever is freely reachable from the current position wins)
    const goals = [];
    if (okP) goals.push(phiP);
    else {
      for (const s of [1, -1]) {
        for (let k = 1; k * st <= Math.PI; k++) {
          const a = phiP + s * k * st;
          if (ok(a)) { goals.push(edge(a, a - s * st)); break; }
        }
      }
    }
    // nowhere both free and within range: within range the position that is least deep in the wall (no position within range: the least
    // impossible, then the least deep)
    let fallback = null;
    if (!goals.length) {
      let bd = Infinity;
      for (let k = 0; k * st < 2 * Math.PI; k++) {
        const a = k * st, d = Math.max(0, over(a) - TOL) * 1e3 + depthAt(a);
        if (d < bd) { bd = d; fallback = a; }
      }
      goals.push(fallback);
    }
    // free way from phiC to g (in direction s): all intermediate positions free?
    const freeArc = (from, len, s) => { for (let x = st; x < len; x += st) if (!ok(from + s * x)) return false; return true; };
    let pick = null;
    for (const g of goals) {
      const d = wrapPi(g - phiC);
      for (const [len, s] of [[Math.abs(d), Math.sign(d) || 1], [2 * Math.PI - Math.abs(d), -(Math.sign(d) || 1)]]) {
        if (freeArc(phiC, len, s) && (!pick || len < pick.len)) pick = { g, len, s };
      }
    }
    const max = (SAFE_RATE * Math.PI / 180) * dt;
    let phi;
    // the limb itself is already in the wall now (the body moved): to the free position closest to the current one (smallest
    // correction); no free way to the target: stay where it is free (the border) – only continue once the plan is reachable again
    // (if the limb is free but beyond the extreme range – the body moved –, it turns smoothly, ≤ SAFE_RATE, to
    // that position instead of jumping: Megan seed 7 move 3 jumped 65°; jump only out of the wall)
    if (!ok(phiC)) {
      phi = null;
      let dir = 1;
      for (let k = 1; k * st <= Math.PI && phi == null; k++) {
        for (const s of [1, -1]) { const a = phiC + s * k * st; if (ok(a)) { phi = edge(a, a - s * st); dir = s; break; } }
      }
      if (phi == null) phi = goals[0];
      else if (free(phiC) && Math.abs(wrapPi(phi - phiC)) > max && free(phiC + dir * max)) phi = phiC + dir * max;
    } else if (!pick) phi = phiC;
    else phi = pick.len <= max ? pick.g : phiC + pick.s * max;
    // back at the plan: safety net off
    if (okP && pick && pick.g === phiP && pick.len <= max) { this.safeOn[n] = false; return null; }
    this.safeOn[n] = true;
    if (fallback != null) this.safetyFallback++; // (pose audit: no position both free and within range)
    return dirAt(phi);
  },

  // Place the arm from the chosen elbow position: upper arm and forearm aimed directly (hinge), part
  // of the pronation in the forearm (the skin twists gradually from elbow to wrist), hand smooth.
  // planned = position comes from a planned transition (planKeys): no rate limiters, it already follows a smooth curve
  placeArm(n, S, W, sol, dt, planned = false) {
    const B = this.B, an = this.anat, [l1, l2] = this.seg[n];
    const c = an.circle(S, W, l1, l2);
    this.lastAxis[n] = c.axis.clone();
    let h, a, ab;
    const to = sol.via || sol; // (along the free path, see choose in anatomy.js)
    if (sol.dir && to.dir) {
      const want = to.dir.clone().addScaledVector(c.axis, -to.dir.dot(c.axis)).normalize();
      const d = planned ? want : this.limitDir(this.swiv[n], want, SWIVEL_RATE * dt, c.axis);
      this.swiv[n] = d;
      const E = c.center.clone().addScaledVector(d, c.r);
      h = E.clone().sub(S).normalize();
      a = c.end.clone().sub(E).normalize();
      ab = a.clone().addScaledVector(h, -a.dot(h)).normalize();
    } else {
      h = a = c.axis.clone();
      const wa = to.ant.clone().addScaledVector(h, -to.ant.dot(h)).normalize();
      ab = planned ? wa : this.limitDir(this.ant[n], wa, DEG(TWIST_RATE) * dt, h);
      this.swiv[n] = ab.clone().negate(); // the elbow sticks out opposite to the bending direction
    }
    this.ant[n] = ab;
    an.setFrame(B[n][0], h, ab);
    const fl = Math.acos(THREE.MathUtils.clamp(h.dot(a), -1, 1));
    const thumbRef = ab.clone().multiplyScalar(Math.cos(fl)).addScaledVector(h, -Math.sin(fl));
    thumbRef.addScaledVector(a, -thumbRef.dot(a)).normalize();
    const palmRef = new THREE.Vector3().crossVectors(a, thumbRef).multiplyScalar(-SIDE[n]);
    // hand within the range of forearm and wrist, for the forearm as it really is now
    // Planned transition: the hand is set in joint space (pronation, wrist flexion/deviation). On a hold: the
    // ideal grip within the range, and if that lies opposite the range (forearm down or straight at the wall: "fingers
    // up" unreachable, both limits equally good), then on the side where the hand already is. On the way: from releasing to
    // grabbing in the planned pose B (planKeys: handB). Finally at most HAND_RATE °/s per angle: this way the hand always
    // stays within its range (the old limiter below worked in the world and then let the hand outside its range).
    const l = this.limbs[n], m = l.move, kp = this.keyPlan, hp = this.handPrev[n];
    // a hand that holds on does not rotate on its hold: target = the pose (world) with which it landed on this hold
    const on = l.hold || (m && m.prep > 0 ? m.fromHold : null);
    const gd = gripDirs(on || l.hold || (m && m.hold), SIDE[n], this.standF); // (fingers/thumb in the hold frame)
    if (planned && on && this.gripOri[n]?.hold !== on) {
      const w = this.handWorld[n];
      this.gripOri[n] = { hold: on, fingers: w ? w.fingers.clone() : gd.fingers.clone(), thumb: w ? w.thumb.clone() : gd.thumb.clone() };
    }
    const held = planned && on ? this.gripOri[n] : null;
    let hand = an.handWithin(a, thumbRef, palmRef, held ? held.fingers : gd.fingers, held ? held.thumb : gd.thumb, an.zero[n], planned ? hp : null);
    if (planned && hp && hp.pro != null) {
      let ang = [hand.pro, hand.wflex, hand.wdev];
      if (!l.hold && m && m.prep <= 0 && kp && kp.m === m && kp.free === n && kp.handB) {
        const h0 = kp.hand0 || (kp.hand0 = { ...hp }), hB = kp.handB, e = mj(m.t);
        ang = ['pro', 'wflex', 'wdev'].map((k) => h0[k] + (hB[k] - h0[k]) * e);
      }
      const max = HAND_RATE * dt;
      ang = ['pro', 'wflex', 'wdev'].map((k, i) => hp[k] + THREE.MathUtils.clamp(ang[i] - hp[k], -max, max));
      hand = an.handFrom(a, thumbRef, palmRef, an.zero[n], ...ang);
    }
    const p = DEG(PRO_SHARE * hand.pro);
    an.setFrame(B[n][1], a, thumbRef.clone().multiplyScalar(Math.cos(p)).addScaledVector(palmRef, Math.sin(p)));
    // follow the hand pose smoothly (at most TWIST_RATE °/s), computed relative to the forearm: this way the wrist stays within
    // its range, also when the forearm turns fast during a move
    const fq = B[n][1].getWorldQuaternion(new THREE.Quaternion()), inv = fq.clone().invert();
    const loc = { fingers: hand.fingers.clone().applyQuaternion(inv), thumb: hand.thumb.clone().applyQuaternion(inv) };
    const prev = this.handPrev[n], max = DEG(TWIST_RATE) * dt;
    const turn = (from, to) => {
      const ang = from.angleTo(to);
      return ang <= max ? to.clone() : from.clone().lerp(to, max / ang).normalize();
    };
    this.handPrev[n] = prev && !planned ? { fingers: turn(prev.fingers, loc.fingers), thumb: turn(prev.thumb, loc.thumb) } : loc;
    Object.assign(this.handPrev[n], { pro: hand.pro, wflex: hand.wflex, wdev: hand.wdev });
    this.handWant[n] = { fingers: this.handPrev[n].fingers.clone().applyQuaternion(fq), thumb: this.handPrev[n].thumb.clone().applyQuaternion(fq) };
    this.handWorld[n] = this.handWant[n];
  },

  // Place the leg from the chosen knee position: thigh and shin aimed directly, shin rotated (smoothly)
  placeLeg(n, H, A, sol, dt, planned = false) {
    const B = this.B, an = this.anat, [l1, l2] = this.seg[n];
    const c = an.circle(H, A, l1, l2);
    this.lastAxis[n] = c.axis.clone();
    let d, sd, at;
    const to = sol.via || sol;
    if (sol.dir && to.dir) {
      const want = to.dir.clone().addScaledVector(c.axis, -to.dir.dot(c.axis)).normalize();
      const dd = planned ? want : this.limitDir(this.swiv[n], want, SWIVEL_RATE * dt, c.axis);
      this.swiv[n] = dd;
      const K = c.center.clone().addScaledVector(dd, c.r);
      d = K.clone().sub(H).normalize();
      sd = c.end.clone().sub(K).normalize();
      at = sd.clone().addScaledVector(d, -sd.dot(d)).normalize().negate();
    } else {
      d = sd = c.axis.clone();
      const wa = to.ant.clone().addScaledVector(d, -to.ant.dot(d)).normalize();
      at = planned ? wa : this.limitDir(this.ant[n], wa, DEG(TWIST_RATE) * dt, d);
      this.swiv[n] = at.clone(); // the knee points to the front of the thigh
    }
    this.ant[n] = at;
    an.setFrame(B[n][0], d, at);
    const kf = Math.acos(THREE.MathUtils.clamp(d.dot(sd), -1, 1));
    const refS = at.clone().multiplyScalar(Math.cos(kf)).addScaledVector(d, Math.sin(kf));
    refS.addScaledVector(sd, -refS.dot(sd)).normalize();
    const medS = new THREE.Vector3().crossVectors(sd, refS).multiplyScalar(-SIDE[n]);
    // shin rotation at most TWIST_RATE, also with a planned transition: it is not planned but chosen per frame from the
    // toe direction and could then flip 25–48° in one frame (audit step 5: Erika jumps 8 → 4 with this limit)
    const prevK = this.krot[n] ?? sol.krot, maxK = TWIST_RATE * dt;
    this.krot[n] = prevK + THREE.MathUtils.clamp(sol.krot - prevK, -maxK, maxK);
    const k = DEG(this.krot[n]);
    an.setFrame(B[n][1], sd, refS.multiplyScalar(Math.cos(k)).addScaledVector(medS, Math.sin(k)));
  },
};
