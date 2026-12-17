import * as THREE from 'three';
import { gripWorld, shareOffset, holdRot } from './holds.js';
import { REACH as REACH_MAPS, Q as RQ } from './reach.js';
import { BODIES } from './bodies.js';
import { SIDE } from './util.js';
import { IDENT, gravityIn } from './frame.js';

/*
 * Game rules: may this limb go to that hold, and how does the body stand then?
 *
 * Place in the chain: RULES (this file) → map (reach.js) → pose per stance (stance.js) → transition
 * (body/transition.js) → frame by frame (rigClimber.js / stickClimber.js).
 *
 * Computation only, no scene or meshes: the game (Climber.check), the computer climber (beta.js) and later a route setter
 * use exactly the same rules. A `Rules` belongs to one body (setBody: shoulder/hip joint relative to the hip bone,
 * arm/leg length, and the key of its reachability map). Without a body: the measurements of the stick figure.
 *
 * - plan(contacts): which pelvis pose (x, y, distance to the wall, rotation) would a climber choose for these 4 holds?
 *   Cost = anatomical discomfort of the limbs (looked up in the map of reach.js) + balance + torso/head not in the wall
 *   + effort + slight preference for facing the wall. If a limb cannot (too far, outside its joint range, knee/
 *   elbow in the wall), then p.viol > 0. The same holds always give the same pose.
 * - solve(contacts, shift): like plan, but with the pelvis as close as possible to plan + shift (the player's arrows).
 * - check(limbs, hip, yaw, name, hold): the move rule of the game – does the limb reach from the current pose, and can
 *   the body stand like that afterwards without becoming too unnatural?
 *
 * The spine is straight in the rules; the pose solver per stance (stance.js) refines afterwards. It can do everything the rules
 * can, so whatever the rules allow the visible body can do too.
 */

export const LIMBS = ['lh', 'rh', 'lf', 'rf'];
export const isHand = (n) => n === 'lh' || n === 'rh';
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// The game rules of check() in one place, so that the computer climber (beta.js) uses exactly the same ones.
// comfort: largest anatomical discomfort of a stance (plan, same scale as p.cost) – see ANAT.
// reach: fraction of the arm/leg length within which the computer climber adds a hold (beta.js suggest).
export const RULES = { reach: 0.97, comfort: 2.5 };
// Weights and limits of the pose planner. The pelvis (hip bone) has 4 degrees of freedom: x, y, distance to the wall z and
// rotation (yaw: + = right hip towards the wall, like stance.js).
export const ANAT = {
  bal: 60,          // per m² centre of mass (pelvis) off the balance point (10 cm = 0.6)
  yaw: 0.3,         // per (30°)² turned (stance.js W.yaw)
  hit: 8,           // per cm torso/head too close to the wall (stance.js W.hit, MIN_Z)
  effort: 1,        // per (10 cm)² centre of mass horizontally (⊥ gravity) further than 25 cm in front of the feet, with a foot on the wall (stance.js)
  pen: 20,          // limb cannot (on top of the cost of the map): the search moves away from it
  scale: 0.05,      // p.cost = anatomical cost × scale (for poseWeight in beta.js and RULES.comfort)
  zMin: 0.15, zMax: 0.6, yawMax: 60 * Math.PI / 180,
  gridY: 5, gridZ: [0.24, 0.34, 0.46], // coarse grid of the planner (height between hanging and standing, distance to the wall)
  tryTurn: 12,      // facing the wall costs more than this (or is impossible): try turned in as well
  turnSeed: 0.55,   // rad (~31°): starting point of the turned-in grid
  minStep: 0.004,   // m: finest step of the local search (8 mm is faster, but then Sophie and
                    // Ninja got stuck on seed 9 – the wall is sensitive to small differences in the chosen pose)
  violJoint: 0.05,  // viol (m) if a limb has to go outside its joint range or collides with the wall
};
const APLAN = Object.fromEntries(['tx', 'ty', 'tz', 'L', 'U', 'F', 's'].map((k) => [k, new Float64Array(8)]));
const AMAP = new Array(8);
const _rf = new THREE.Vector3();
const DEG30 = Math.PI / 6;
const ASTEP = [0.08, 0.08, 0.06, 0.26];
const STICK = BODIES.stick; // default body (= the stick figure, stickClimber.js)
// Transition check (transition): intermediate poses of the pelvis, and how many positions (× 15°) a knee/elbow may turn
// further per intermediate pose (the pelvis turns along, so also the positions relative to the pelvis)
const TRANS_N = 6, TRANS_STEP = 2, ALL24 = (1 << 24) - 1;
const _tp = new THREE.Vector3();
const rot24 = (m, k) => ((m << k) | (m >>> (24 - k))) & ALL24;
const spread = (m, k) => { let o = m; for (let i = 1; i <= k; i++) o |= rot24(m, i) | rot24(m, 24 - i); return o; };

// Where wrist/ankle goes on this hold (see gripPoint in holds.js: same point as the visible character)
export function contactPoint(hold, name) {
  if (!hold.type) return hold.pos.clone().add(isHand(name) ? V(0, 0.03, 0.05) : V(0, 0.05, 0.07)); // old route code
  return gripWorld(hold, isHand(name)); // (world, via the hold frame)
}

// Limbs that are holding a hold now, as contacts { name, pos, hold } (limbs = Climber.limbs)
export function contactsOf(limbs) {
  return LIMBS.filter((n) => limbs[n].hold).map((n) => ({ name: n, pos: limbs[n].pos, hold: limbs[n].hold }));
}

export class Rules {
  constructor(body = null) {
    this.body = body;
    // Stance frame (frame.js) of the climber: the rules compute in it (x sideways, y up along the wall, z away from the wall – as
    // it used to be in the world). Contacts (world) are converted at the entrance (plan, solve, check, transition); the pelvis that
    // comes out (p, yaw) is in this frame (Climber.hipTarget). Natural wall and computer climber (beta.js): IDENT.
    this.F = IDENT;
  }
  setFrame(F) { this.F = F || IDENT; }
  // contacts { name, pos (world), hold } → in the stance frame (IDENT: the same objects)
  inF(contacts) {
    const F = this.F;
    return F.ident ? contacts : contacts.map((c) => ({ ...c, pos: F.toLocal(c.pos) }));
  }

  // ---------- Body measurements ----------
  // body = { off: {lh,rh,lf,rf: Vector3 relative to hip bone}, len: {lh,rh,lf,rf}, key: map in reach.js } (bodies.js,
  // RigClimber.measureBody). Without: the measurements of the stick figure.
  setBody(body) {
    this.body = body;
  }
  off(name) {
    return (this.body && this.body.off[name]) || STICK.off[name];
  }
  len(name) {
    return (this.body && this.body.len[name]) || STICK.len[name];
  }

  // ---------- Reachability map (reach.js) ----------
  // Maps of this body (main.js loads them with loadReach() before the wall is made)
  rb() {
    const key = (this.body && this.body.key) || 'stick', R = REACH_MAPS[key];
    if (!R) throw new Error(`No reachability map for ${key} (loadReach() not done, or tools/reachBuild.js)`);
    return R;
  }
  // Shoulder/hip joint of limb `name` if the pelvis (hip bone) is at p, rotated by yaw
  rootAt(name, p, yaw = 0, out = V()) {
    const R = this.rb();
    const t = isHand(name) ? R.torso.sh : R.torso.hip, L = SIDE[name] * t[0], c = Math.cos(yaw), s = Math.sin(yaw);
    return out.set(p.x + L * c - t[2] * s, p.y + t[1], p.z - L * s - t[2] * c);
  }
  // Can limb `name` take target t from joint `root` (pelvis rotated by yaw)? Cost (≥ 0) or −1 (RQ.why)
  limbQuery(name, root, t, yaw = 0, margin = 0) {
    const R = this.rb(), map = isHand(name) ? R.arm : R.leg, s = SIDE[name], c = Math.cos(yaw), sn = Math.sin(yaw);
    const dx = t.x - root.x, dy = t.y - root.y, dz = t.z - root.z;
    return map.query(s * (dx * c - dz * sn), dy, -dx * sn - dz * c, s, c, sn, root.z, map.reach - margin);
  }
  // Does limb `name` reach t from the joint as the body is now (pose p, yaw)? = "too far?" in check().
  // Only the distance (full length of arm/leg): the joint angles are checked in the NEW stance (plan
  // with the 4 holds) – a climber first moves the hip and then reaches; that new stance is itself a
  // valid intermediate stance for that (3 holds attached, the free limb reaches). Also requiring the joint angles from the current
  // stance is not possible: then no hold at all would be possible from the start holds (the hip may not shift along).
  reachFrom(name, p, yaw, t, margin = 0) {
    const R = this.rb(), map = isHand(name) ? R.arm : R.leg;
    return this.rootAt(name, p, yaw, _rf).distanceTo(t) <= map.reach - margin;
  }

  // Matching: if two hands (or feet) share a hold, each takes its half (like the visible character, rig.js)
  shareX(contacts, i) {
    const c = contacts[i];
    if (!c.hold) return 0;
    for (const o of contacts) {
      if (o !== c && o.hold === c.hold && isHand(o.name) === isHand(c.name)) {
        return SIDE[c.name] * shareOffset(c.hold.type, holdRot(c.hold));
      }
    }
    return 0;
  }

  // ---------- Pose planner ----------
  // Which pelvis pose (x, y, distance to the wall, rotation) would a climber choose for these holds?
  // The same holds always give the same pose, in the game and in the wall check (beta.js). p.viol > 0 = not possible.
  plan(contacts) { return this.planF(this.inF(contacts)); }
  // (same, contacts already in the stance frame)
  planF(contacts) {
    const R = this.rb(), T = R.torso, n = contacts.length, P = APLAN;
    let bx = 0, bw = 0, hx = 0, nh = 0, nf = 0, seedH = 0, seedF = 0, fy = 0;
    for (let i = 0; i < n; i++) {
      const c = contacts[i], h = isHand(c.name), t = h ? T.sh : T.hip, s = SIDE[c.name];
      P.tx[i] = c.pos.x + this.shareX(contacts, i); P.ty[i] = c.pos.y; P.tz[i] = c.pos.z;
      P.L[i] = s * t[0]; P.U[i] = t[1]; P.F[i] = t[2]; P.s[i] = s;
      const map = h ? R.arm : R.leg;
      AMAP[i] = map;
      if (h) { nh++; hx += c.pos.x; seedH += c.pos.y - t[1] - 0.84 * map.reach; } else { nf++; bx += c.pos.x; bw++; fy += c.pos.y; seedF += c.pos.y - t[1] + 0.81 * map.reach; }
    }
    // One rule "centre of mass above the feet" (hall step b0, review-testzaal §2.6), in its two directions ⊥ gravity:
    // sideways (x: u is horizontal) = bal, pelvis above the balance point (without feet straight under the hands); deep = effort
    // (below), horizontally in front of the feet (G: gravity in the stance frame; vertical wall: = distance to the wall).
    bx = nf ? bx / bw : nh ? hx / nh : 0;
    if (nf) fy /= nf;
    const G = gravityIn(this.F);
    // Fast, exact pre-check: shoulders and hips are at a fixed height above/below the pelvis (rotating does not change
    // that), so the pelvis must be at a height where every hold is within arm/leg length; sideways too
    // two holds together must be within reach. If not, no pose at all can do it (the search then
    // surely finds nothing) – more than half of the stances the computer climber tries already drop out here.
    let yLo = -Infinity, yHi = Infinity;
    for (let i = 0; i < n; i++) {
      const r = AMAP[i].reach;
      yLo = Math.max(yLo, P.ty[i] - P.U[i] - r);
      yHi = Math.min(yHi, P.ty[i] - P.U[i] + r);
    }
    let gapY = yLo - Math.max(yHi, 0.6);
    if (gapY <= 0) {
      for (let i = 0; i < n && gapY <= 0; i++) {
        // largest horizontal reach of limb i within the allowed heights of the pelvis
        const ri = AMAP[i].reach, ci = P.ty[i] - P.U[i];
        const hi_ = Math.sqrt(Math.max(0, ri * ri - Math.max(0, Math.max(yLo, 0.6) - ci, ci - yHi) ** 2));
        for (let j = i + 1; j < n; j++) {
          const rj = AMAP[j].reach, cj = P.ty[j] - P.U[j];
          const hj = Math.sqrt(Math.max(0, rj * rj - Math.max(0, Math.max(yLo, 0.6) - cj, cj - yHi) ** 2));
          const span = Math.hypot(P.L[i] - P.L[j], P.F[i] - P.F[j]); // distance between the two joints (rotating does not change it)
          const d = Math.hypot(P.tx[i] - P.tx[j], P.tz[i] - P.tz[j]) - (hi_ + hj + span);
          if (d > gapY) gapY = d;
        }
      }
    }
    if (gapY > 0) {
      const p = V(bx, Math.max(0.6, (yLo + yHi) / 2), 0.32);
      p.yaw = 0; p.viol = gapY; p.anat = 100; p.cost = 100 * ANAT.scale;
      return p;
    }
    const feet = nf > 0, ch = T.chest, hd = T.head, W = ANAT;
    let viol = 0, far = 0;
    // bound: the search will not take this point anyway if the cost is already higher (stops after the limb that goes over;
    // viol/far are then not complete – the end point is always fully recomputed)
    const cost = (x, y, z, yaw, bound = Infinity) => {
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      let tot = W.bal * (x - bx) * (x - bx) + W.yaw * (yaw / DEG30) * (yaw / DEG30), v = 0, f = 0;
      const cz = z - ch[2] * c, hz = z - hd[2] * c;
      tot += W.hit * (Math.max(0, 0.2 - z) + Math.max(0, 0.2 - cz) + Math.max(0, 0.16 - hz)) / 0.01;
      if (feet) {
        // (as stance.js: in front of the feet minus how far it has to be at least with the body 25 cm from the wall)
        const comH = 0.5 * (y - fy) * G.hy + 0.35 * (y + ch[1] - fy) * G.hy + 0.15 * (y + hd[1] - fy) * G.hy;
        const com = Math.abs(0.5 * z * G.hz + 0.35 * cz * G.hz + 0.15 * hz * G.hz + comH) - Math.max(0, 0.25 * G.hz + comH);
        if (com > 0) tot += W.effort * (com / 0.1) * (com / 0.1);
      }
      for (let i = 0; i < n && tot < bound; i++) {
        const rx = x + P.L[i] * c - P.F[i] * sn, ry = y + P.U[i], rz = z - P.L[i] * sn - P.F[i] * c;
        const dx = P.tx[i] - rx, dy = P.ty[i] - ry, dz = P.tz[i] - rz, s = P.s[i];
        const q = AMAP[i].query(s * (dx * c - dz * sn), dy, -dx * sn - dz * c, s, c, sn, rz);
        if (q >= 0) tot += q;
        else if (RQ.why === 1) { tot += 32 + W.pen + 2000 * RQ.excess * RQ.excess; if (RQ.excess > v) v = RQ.excess; if (RQ.excess > f) f = RQ.excess; }
        else { tot += RQ.cost + W.pen + (RQ.why === 3 ? 5000 * RQ.excess * RQ.excess : 0); if (v < W.violJoint) v = W.violJoint; }
      }
      viol = v; far = f;
      return tot;
    };
    // Search in two passes (the cost has plateaus and several valleys: hanging/standing, close to/far from the wall, turned in
    // left/right). 1: facing the wall – coarse grid over height and distance to the wall, then refine.
    // 2: only if that is impossible or expensive – turned in to the right and to the left (grid + refine, also the rotation).
    const ys = [];
    if (nh) ys.push(seedH / nh);
    if (nf) ys.push(seedF / nf);
    if (!ys.length) ys.push(1);
    const y0 = Math.min(...ys) - 0.1, y1 = Math.max(...ys) + 0.1;
    let best = this.stageAnat(cost, bx, y0, y1, 0, false);
    // (always do pass 2 if pass 1 is impossible: turning + another distance to the wall sometimes still gets more than what falls
    // > 12 cm short facing the wall – without it Ninja and Erika got stuck on seed 9)
    if (viol > 0 || best[4] > ANAT.tryTurn) {
      for (const yw of [ANAT.turnSeed, -ANAT.turnSeed]) {
        const b = this.stageAnat(cost, bx, y0, y1, yw, true);
        if (b[4] < best[4]) best = b;
      }
    }
    const p = V(best[0], best[1], best[2]);
    const raw = cost(best[0], best[1], best[2], best[3]);
    p.yaw = best[3];
    p.viol = viol;
    p.anat = raw;               // anatomical cost (same scale as stance.js)
    p.cost = raw * ANAT.scale;  // how "uncomfortable" the best pose is (scale of RULES.comfort)
    return p;
  }
  // One step of plan(): grid over height (y0..y1) × distance to the wall at rotation yaw, then pattern search
  // from the best grid point (turn: also the rotation, within the same side). Returns [x, y, z, yaw, cost].
  stageAnat(cost, bx, y0, y1, yaw, turn) {
    const W = ANAT;
    let bp = null, bc = Infinity;
    for (let i = 0; i < W.gridY; i++) {
      const y = Math.max(0.6, y0 + ((y1 - y0) * i) / (W.gridY - 1));
      for (const z of W.gridZ) { const c = cost(bx, y, z, yaw, bc); if (c < bc) { bc = c; bp = [bx, y, z, yaw]; } }
    }
    const lo = [-Infinity, 0.6, W.zMin, turn ? (yaw > 0 ? 0.05 : -W.yawMax) : 0];
    const hi = [Infinity, Infinity, W.zMax, turn ? (yaw > 0 ? W.yawMax : -0.05) : 0];
    const st = [0.05, 0.05, 0.05, turn ? 0.2 : 0], q = [0, 0, 0, 0], K = turn ? 4 : 3;
    for (let it = 0; it < 300 && st[0] > W.minStep; it++) {
      let moved = false;
      for (let k = 0; k < K && !moved; k++) {
        for (let sg = -1; sg <= 1; sg += 2) {
          q[0] = bp[0]; q[1] = bp[1]; q[2] = bp[2]; q[3] = bp[3];
          q[k] = Math.min(hi[k], Math.max(lo[k], q[k] + sg * st[k]));
          if (q[k] === bp[k]) continue;
          const c = cost(q[0], q[1], q[2], q[3], bc - 1e-9);
          if (c < bc - 1e-9) { bc = c; bp[k] = q[k]; moved = true; break; }
        }
      }
      if (!moved) for (let k = 0; k < 4; k++) st[k] *= 0.5;
    }
    cost(bp[0], bp[1], bp[2], bp[3]); // (sets viol for this point)
    return [...bp, bc];
  }
  // Pattern search over (x, y, z, yaw) from every starting point (used by solve: the player's arrows)
  searchAnat(cost, seeds, pull = null) {
    const W = ANAT, lo = [-Infinity, 0.6, W.zMin, -W.yawMax], hi = [Infinity, Infinity, W.zMax, W.yawMax];
    let bestP = null, bestC = Infinity;
    const p = [0, 0, 0, 0], q = [0, 0, 0, 0], st = [0, 0, 0, 0];
    for (const sd of seeds) {
      if (!sd) continue;
      p[0] = sd[0]; p[1] = Math.max(sd[1], 0.6); p[2] = sd[2] ?? 0.32; p[3] = sd[3] ?? 0;
      let cur = cost(p[0], p[1], p[2], p[3]);
      for (let k = 0; k < 4; k++) st[k] = ASTEP[k] * (pull ? 0.5 : 1);
      for (let it = 0; it < 400 && st[0] > 0.003; it++) {
        let moved = false;
        for (let k = 0; k < 4 && !moved; k++) {
          for (let sg = -1; sg <= 1; sg += 2) {
            q[0] = p[0]; q[1] = p[1]; q[2] = p[2]; q[3] = p[3];
            q[k] = Math.min(hi[k], Math.max(lo[k], q[k] + sg * st[k]));
            if (q[k] === p[k]) continue;
            const cq = cost(q[0], q[1], q[2], q[3]);
            if (cq < cur - 1e-9) { cur = cq; p[k] = q[k]; moved = true; break; }
          }
        }
        if (!moved) for (let k = 0; k < 4; k++) st[k] *= 0.5;
      }
      if (cur < bestC - 1e-9) { bestC = cur; bestP = p.slice(); }
    }
    return bestP;
  }
  // Pelvis as close as possible to base (planner) + shift (the player's arrows), but such that all limbs keep their
  // hold. Returns { p, viol, base }.
  // (contacts world; shift, givenBase and the result in the stance frame)
  solve(contacts, shift, givenBase = null) {
    contacts = this.inF(contacts);
    const base = givenBase || this.planF(contacts);
    const keep = (p) => { const o = V(p.x, p.y, p.z); o.yaw = p.yaw; o.viol = p.viol; o.cost = p.cost; o.anat = p.anat; return o; };
    if (!shift || (Math.abs(shift.x) < 1e-6 && Math.abs(shift.y) < 1e-6)) return { p: keep(base), viol: base.viol, base };
    // same cost as plan + a pull towards the desired spot
    const wx = base.x + shift.x, wy = base.y + shift.y;
    const R = this.rb(), T = R.torso, n = contacts.length;
    const ev = (x, y, z, yaw) => {
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      let v = 0, tot = 0;
      for (let i = 0; i < n; i++) {
        const name = contacts[i].name, t = isHand(name) ? T.sh : T.hip, L = SIDE[name] * t[0];
        const tg = { x: contacts[i].pos.x + this.shareX(contacts, i), y: contacts[i].pos.y, z: contacts[i].pos.z };
        const rx = x + L * c - t[2] * sn, ry = y + t[1], rz = z - L * sn - t[2] * c;
        const q = this.limbQuery(name, { x: rx, y: ry, z: rz }, tg, yaw);
        if (q >= 0) tot += 0.1 * q;
        else if (RQ.why === 1) { tot += 50 + 2000 * RQ.excess * RQ.excess; v = Math.max(v, RQ.excess); }
        else { tot += 50 + RQ.cost; v = Math.max(v, ANAT.violJoint); }
      }
      ev.viol = v;
      return tot + 400 * ((x - wx) * (x - wx) + (y - wy) * (y - wy)) + 0.5 * ((z - base.z) / 0.1) ** 2 + 0.5 * ((yaw - base.yaw) / DEG30) ** 2;
    };
    const b = this.searchAnat(ev, [[wx, wy, base.z, base.yaw]], true);
    ev(b[0], b[1], b[2], b[3]);
    const p = V(b[0], b[1], b[2]);
    p.yaw = b[3]; p.viol = ev.viol; p.cost = base.cost; p.anat = base.anat;
    return { p, viol: ev.viol, base };
  }

  // ---------- Transition (nothing through the wall, 2026-12-09: ONLY MEASURED, not yet in check/beta.js) ----------
  // Can every limb that stays put (same hold before and after) move its knee/elbow from the pose before the move to the pose
  // after it without going through the wall, while the pelvis goes from plan(before) to plan(after)? Per intermediate pose (TRANS_N, pelvis
  // linear) the positions that are feasible and free (reach.js freeMask); from pose to pose the knee may turn TRANS_STEP positions (15°
  // per position) further. No contiguous sequence = the knee has to go through the wall somewhere (or beyond the range of the map).
  // Returns { ok, limb, at } (at = 0..1 where it gets stuck). p0/p1 = plan of before/after (already computed in check).
  transition(before, after, name, p0 = this.plan(before), p1 = this.plan(after)) {
    if (p0.viol > 0 || p1.viol > 0) return { ok: true, skip: true };
    before = this.inF(before); after = this.inF(after);
    const R = this.rb();
    for (let i = 0; i < after.length; i++) {
      const c = after[i];
      if (c.name === name || !c.hold) continue;
      const b = before.find((o) => o.name === c.name);
      if (!b || b.hold !== c.hold) continue;
      const map = isHand(c.name) ? R.arm : R.leg, s = SIDE[c.name];
      const tx = c.pos.x + this.shareX(after, i), ty = c.pos.y, tz = c.pos.z;
      let set = -1;
      for (let k = 0; k <= TRANS_N; k++) {
        const u = k / TRANS_N, yaw = p0.yaw + (p1.yaw - p0.yaw) * u;
        _tp.set(p0.x + (p1.x - p0.x) * u, p0.y + (p1.y - p0.y) * u, p0.z + (p1.z - p0.z) * u);
        const root = this.rootAt(c.name, _tp, yaw, _rf), cy = Math.cos(yaw), sy = Math.sin(yaw);
        const dx = tx - root.x, dy = ty - root.y, dz = tz - root.z;
        const m = map.freeMask(s * (dx * cy - dz * sy), dy, -dx * sy - dz * cy, s, cy, sy, root.z);
        set = k ? spread(set, TRANS_STEP) & m : m;
        if (!set) return { ok: false, limb: c.name, at: +u.toFixed(2) };
      }
    }
    return { ok: true };
  }

  // ---------- Move rule ----------
  // May limb `name` go to hold `hold`? limbs = the 4 limbs of the climber ({ hold, pos, move }), hip/yaw = the
  // pelvis as the rules plan it now (stance frame). Returns { ok } or { ok: false, reason } (the message for the player).
  // Can the limb take the hold while the body is still as it is now, and can the body stand like that afterwards
  // (joints within their range, knee/elbow not in the wall, not too uncomfortable)?
  check(limbs, hip, yaw, name, hold) {
    const l = limbs[name];
    if (l.move) return { ok: false, reason: 'That limb is already moving' };
    if (l.hold === hold) return { ok: false, reason: 'Already on that hold' };
    const busy = LIMBS.some((o) => o !== name && isHand(o) !== isHand(name) &&
      (limbs[o].hold === hold || limbs[o].move?.hold === hold));
    if (busy) return { ok: false, reason: isHand(name) ? 'Your foot is there' : 'Your hand is there' };
    const others = this.inF(contactsOf(limbs).filter((c) => c.name !== name));
    if (!others.some((c) => isHand(c.name))) {
      return { ok: false, reason: 'Keep at least one hand on!' };
    }
    const target = this.F.toLocal(contactPoint(hold, name));
    const after = [...others, { name, pos: target, hold }];
    if (!this.reachFrom(name, hip, yaw, target)) return { ok: false, reason: 'Too far – shift your body (arrow keys)' };
    const p = this.planF(after);
    if (p.viol > 0) {
      // which limb cannot in the best pose, and why?
      let why = 'That pose does not work with your other limbs';
      for (const c of after) {
        if (this.limbQuery(c.name, this.rootAt(c.name, p, p.yaw), c.pos, p.yaw) >= 0) continue;
        const own = c.name === name, hand = isHand(c.name);
        why = RQ.why === 3 ? (hand ? 'Elbow would go into the wall' : 'Knee would go into the wall')
          : !hand && own && c.pos.y > p.y ? 'Foot too high – push your body up first'
            : own ? (hand ? 'Your arm cannot do that' : 'Your leg cannot do that (too far out or too high)') : why;
        break;
      }
      return { ok: false, reason: why };
    }
    if (p.cost > RULES.comfort) return { ok: false, reason: 'Pose too unnatural' };
    return { ok: true };
  }
}
