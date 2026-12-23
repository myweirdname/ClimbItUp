// Step 1, part 2: tests of src/poseRig.js on the real model (in the page of the game).
//
//   const T = await import('/tools/poseRigTest.js');
//   await T.stances(minima)          // saved stances (tools/searchBench.js): model against the computed joints, and against applyPose of tools/catalog.js
//   await T.paths(paths)             // saved moves (`movePathTest.js export`) played with drawPose and with moveSheet.js applyFrame: wall, holds, joints, hands, fingers
//   await T.speed(paths)             // time per frame
//   await T.strip(paths, 'hand', { port })   // film strip of a hand that opens and closes, with a close-up of that hand
//   await T.check({ stances, paths })        // the first three with their limits → { ok, red: [...], … }
// minima, paths = the data or a url.
import * as THREE from 'three';
import * as K from './catalog.js';
import * as M from './moveSheet.js';
import { drawPose, gripsAt, openAt } from '../src/poseRig.js';
import { situationOf } from '../src/stance.js';
import { stancePose } from '../src/stancePose.js';
import { makeProblem } from '../src/stanceCost.js';
import { wp, bodySegments, penetration, holdBox, wristTarget } from '../src/rig.js';
import { holdFrame } from '../src/frame.js';
import { bounds } from '../src/anatomy.js';
import { wall as shape } from '../src/wallShape.js';
import { SIDE } from '../src/util.js';

export const LIMITS = { joints: 1, same: 0.1, sameTurn: 0.1, wrist: 5, deeper: 0.1 }; // mm model ↔ computed · mm and degrees drawPose ↔ applyPose · mm wrist ↔ its place on the hold · cm deeper than applyFrame
// applyPose cuts every limb off 1 mm before it is straight (anatomy.js circle) and lets the shin of a straight leg follow a search in steps of 10°; drawPose follows P. So a limb bent
// less than this is not held against applyPose: with bones l + l a shortening of 1 mm is a bend of 7 to 8°. Those limbs are held against P itself, like all others.
// The other difference on purpose: a foot turned further than the norms of knee and ankle together. applyPose leaves all the rest to the ankle (past its extreme), drawPose divides it
// (shinTurn). Only the shin bone differs then; it is left out of the comparison (counted in `turned`), and the check below asks that the joints never come out worse than with applyPose.
const NEAR_STRAIGHT = 8;
const D = 180 / Math.PI, load = async (q) => (typeof q === 'string' ? (await fetch(q, { cache: 'no-store' })).json() : q);
const holdsOf = (c) => Object.fromEntries(Object.keys(c.limbs).map((n) => [n, c.limbs[n].hold]));
const bonesOf = (c) => { const out = []; c.character.traverse((b) => { if (b.isBone && !/Hand/.test(b.name)) out.push(b); }); return out; };
const shot = (bones) => bones.map((b) => ({ p: wp(b), q: b.getWorldQuaternion(new THREE.Quaternion()) }));
const HAND_END = /_End|HeadTop|Toe_End/; // (ends without skin)
const LIMB = [['lh', /Left(Arm|ForeArm)/], ['rh', /Right(Arm|ForeArm)/], ['lf', /Left(UpLeg|Leg|Foot|Toe)/], ['rf', /Right(UpLeg|Leg|Foot|Toe)/]];
const straight = (P) => { const v = (a) => new THREE.Vector3(...a), bend = (a, b, c) => D * v(b).sub(v(a)).angleTo(v(c).sub(v(b))); return LIMB.filter(([n]) => (n[1] === 'h' ? bend(P.sh[n], P.el[n], P.wr[n]) : bend(P.hip[n], P.kn[n], P.an[n])) < NEAR_STRAIGHT).map(([, r]) => r); };
const turned = (P) => ['lf', 'rf'].filter((n) => { const a = P.ang?.[n]; if (!a) return false; const B = bounds('leg', { kflex: a.kflex }), s = a.yaw > 0 ? 'hi' : 'lo'; return Math.abs(a.yaw) > B.krot[s][1][0] + B.fyaw[s][1][0] - 1; }).map((n) => (n === 'lf' ? /LeftLeg/ : /RightLeg/)); // (1°: zero of the model's foot)
const past = (c) => max(c.anat.violations().map((v) => Math.max(0, v[3])));
function gap(bones, a, b, skip = []) { let mm = 0, deg = 0, at = '', turnAt = ''; bones.forEach((x, i) => { if (HAND_END.test(x.name) || skip.some((r) => r.test(x.name))) return; const g = 1000 * a[i].p.distanceTo(b[i].p), t = D * a[i].q.angleTo(b[i].q); if (g > mm) { mm = g; at = x.name.replace('mixamorig', ''); } if (t > deg) { deg = t; turnAt = x.name.replace('mixamorig', ''); } }); return { mm, deg, at, turnAt }; }
const r2 = (x) => Math.round(100 * x) / 100, max = (a) => a.reduce((s, x) => Math.max(s, x), 0);

// ---- stances ----
export async function stances(minima) {
  const all = Object.values(await load(minima)), rows = [];
  for (const n of [...new Set(all.map((x) => x.q.n))]) {
    const list = all.filter((x) => x.q.n === n);
    await K.compare([n], { port: null, w: 20, h: 20, solver: (_, role, { c, now }) => {
      if (role !== 'rest') return { why: '-' };
      const S = makeProblem(situationOf(c, null), 'rest').situation, holds = gripsAt(holdsOf(c)), bones = bonesOf(c), foot = S.body.foot, P0 = list.map((x) => stancePose(S, x.v));
      M.frameWith(c, (cc) => {
        drawPose(cc, now, holds); const back = K.jointDiff(now, K.capturePose(cc)); // first: this pose has no look, neck and head stay as the game left them
        for (const [i, P] of P0.entries()) {
          K.applyPose(cc, P); const raw = shot(bones), was = K.jointDiff(P, K.capturePose(cc)); // applyPose on top of the idle animation
          drawPose(cc, P, holds); const mine = shot(bones), pastMine = past(cc), Q = { ...P, toe: { ...P.toe } }; let free = 0; // free = how much longer a free foot is in P than the bone (mm); the rest is compared without that
          for (const n of ['lf', 'rf']) if (!S.limbs[n]) { const a = new THREE.Vector3(...P.an[n]), t = new THREE.Vector3(...P.toe[n]).sub(a); free = Math.max(free, 1000 * Math.abs(t.length() - foot)); Q.toe[n] = a.add(t.setLength(foot)).toArray(); }
          const m = K.jointDiff(Q, K.capturePose(cc));
          const plan = cc.keyPlan; cc.keyPlan = null; K.applyPose(cc, P); cc.keyPlan = plan; const over = shot(bones), pastTheirs = past(cc), other = turned(P); // applyPose again, now without a rest of the animation in the spine, and without the memory of how the hand landed (that turns the forearm along)
          drawPose(cc, P0[(i + 1) % P0.length], holds); drawPose(cc, P, holds); const again = gap(bones, mine, shot(bones)); // another pose in between: no memory
          rows.push({ n, role: list[i].q.role, mm: m.mm, at: m.at, applyMm: was.mm, same: gap(bones, mine, over, [...straight(P), ...other]), sameAll: gap(bones, mine, over), idle: gap(bones, mine, raw), again: again.mm, free, turned: other.length, worse: pastMine - pastTheirs, past: pastTheirs });
        }
        rows.push({ n, role: 'read off', mm: back.mm, at: back.at, applyMm: 0, same: { mm: 0, deg: 0 }, sameAll: { mm: 0, deg: 0 }, idle: { mm: 0, deg: 0 }, again: 0, free: 0, turned: 0, worse: 0, past: 0 });
      });
      M.frameWith(c, null); return { why: '-' };
    } });
  }
  return rows;
}

// ---- moves ----
// one frame on the model → numbers in cm and degrees
function measure({ c, H, m, hold, old }, f) {
  const B = c.B, out = { t: f.t, phase: f.phase, u: f.u, wall: 0, hold: 0, joint: 0, mm: K.jointDiff(f.P, K.capturePose(c)).mm }, own = f.phase === 0 ? [old] : f.phase === 2 ? [hold] : [old, hold];
  for (const [name, a, b, r, limb] of bodySegments(B)) {
    const p = penetration(a, b, r, H.holds, limb ? (limb === m.limb ? own : [c.limbs[limb].hold]) : null);
    if (100 * p.wall > out.wall) { out.wall = 100 * p.wall; out.wallAt = name; } if (100 * p.hold > out.hold) { out.hold = 100 * p.hold; out.holdAt = name; }
  }
  for (const v of c.anat.violations()) if (v[2] === 2 && v[3] > out.joint) { out.joint = v[3]; out.jointAt = v[0]; }
  out.wrist = 0; for (const n of ['lh', 'rh']) { const h = n === m.limb ? (f.phase === 1 ? null : own[0]) : c.limbs[n].hold; if (h) out.wrist = Math.max(out.wrist, 1000 * wp(B[n][2]).distanceTo(wristTarget(h, SIDE[n], false))); }
  if (m.limb[1] === 'h') { // the moving hand: its pose, bend of the fingers, and how deep finger joints and tips are in the old or new hold (its box)
    const g = B[m.limb + 'Grip']; out.q = g.hand.getWorldQuaternion(new THREE.Quaternion()); out.bend = g.chains.map((ch) => 2 * Math.acos(Math.min(1, Math.abs(ch.base[0].dot(ch.bones[0].quaternion))))); out.finger = 0;
    for (const h of own) { const box = holdBox(h), F = holdFrame(h); for (const ch of g.chains) for (const b of [...ch.bones.slice(1), ch.tip]) { const p = F.toLocal(wp(b)); out.finger = Math.max(out.finger, 100 * Math.min(p.x - box.min.x, box.max.x - p.x, p.y - box.min.y, box.max.y - p.y, p.z - box.min.z, box.max.z - p.z)); } }
  }
  return out;
}
const RATE = 60; // frames per second of the playback
const timesOf = (p) => Array.from({ length: Math.ceil(p.total * RATE) + 1 }, (_, i) => Math.min(p.total, i / RATE));
export async function paths(url, { only = null } = {}) {
  const data = await load(url), out = [];
  for (const id of Object.keys(data.moves)) for (const passive of Object.keys(data.moves[id])) if (!only || only === id) out.push(await M.withPath(data, id, passive, (x) => {
    const { c, m, p, hold, old, at } = x, holds = holdsOf(c), row = { id, passive }, ts = timesOf(p);
    const mine = [], theirs = []; for (const t of ts) { const f = at(t); draw(c, f, holds, m.limb, hold); mine.push(measure(x, f)); }
    for (const t of ts) { const f = at(t); M.applyFrame(c, m.limb, old, hold, f); theirs.push(measure(x, f)); }
    for (const [name, list] of [['poseRig', mine], ['applyFrame', theirs]]) {
      const top = (k) => { const q = list.reduce((a, b) => (b[k] > a[k] ? b : a)); return r2(q[k]) + (q[k + 'At'] && q[k] ? ` ${q[k + 'At']} ${q.t.toFixed(2)} s` : ''); }, o = row[name] = {};
      for (const k of ['mm', 'wall', 'hold', 'joint', 'wrist']) { o[k] = max(list.map((q) => q[k])); o[k + 'Text'] = top(k); }
      if (m.limb[1] === 'h') {
        const pace = (g) => { let s = 0, at = 0; for (let i = 1; i < list.length; i++) { const v = g(list[i - 1], list[i]) * D / Math.max(1e-6, list[i].t - list[i - 1].t); if (list[i].t - list[i - 1].t > 0.5 / RATE && v > s) { s = v; at = list[i].t; } } return `${Math.round(s)} at ${at.toFixed(2)} s`; };
        o.handTurn = pace((a, b) => a.q.angleTo(b.q)); o.fingerRate = pace((a, b) => max(a.bend.map((v, i) => Math.abs(v - b.bend[i]))));
        o.fingerHeld = r2(max(list.filter((q) => q.phase !== 1).map((q) => q.finger))); o.fingerAir = r2(max(list.filter((q) => q.phase === 1).map((q) => q.finger)));
      }
    }
    row.deeper = { wall: max(mine.map((q, i) => q.wall - theirs[i].wall)), hold: max(mine.map((q, i) => q.hold - theirs[i].hold)), joint: max(mine.map((q, i) => q.joint - theirs[i].joint)) }; // per frame
    return row;
  }));
  return out;
}
function draw(c, f, holds, limb, to) { M.frameWith(c, (cc) => drawPose(cc, f.P, gripsAt(holds, { limb, to }, f))); }

// ---- time per frame (ms): only the drawing, the pose P is there already ----
export async function speed(url, { rounds = 3 } = {}) {
  const data = await load(url), id = 'hand', out = {};
  await M.withPath(data, id, Object.keys(data.moves[id])[0], ({ c, m, p, hold, at }) => {
    const F = timesOf(p).map(at), holds = holdsOf(c), stat = (fn) => { const a = []; for (let r = 0; r < rounds; r++) for (const f of F) { const t = performance.now(); fn(f); a.push(performance.now() - t); } a.sort((x, y) => x - y); return { median: r2(a[a.length >> 1]), p95: r2(a[Math.floor(a.length * 0.95)]), max: r2(a.at(-1)) }; };
    M.frameWith(c, (cc) => {
      out.drawPose = stat((f) => drawPose(cc, f.P, gripsAt(holds, { limb: m.limb, to: hold }, f))); out.applyPose = stat((f) => K.applyPose(cc, f.P));
    });
    out.poseAt = (() => { const a = timesOf(p).map((t) => { const s = performance.now(); at(t); return performance.now() - s; }).sort((x, y) => x - y); return { median: r2(a[a.length >> 1]), p95: r2(a[Math.floor(a.length * 0.95)]) }; })();
    M.frameWith(c, null);
  });
  return out;
}

// ---- everything with its limits ----
export async function check({ stances: s = null, paths: p = null } = {}) {
  const red = [], out = { red }, no = (bad, text) => { if (bad) red.push(text); };
  if (s) {
    const rows = await stances(s), worst = (f) => rows.reduce((a, b) => (f(b) > f(a) ? b : a)); out.stances = { n: rows.length };
    const j = worst((q) => q.mm), a = worst((q) => q.applyMm), e = worst((q) => q.same.mm), t = worst((q) => q.same.deg), i = worst((q) => q.idle.mm), g = worst((q) => q.again);
    Object.assign(out.stances, { modelMm: `${r2(j.mm)} (#${j.n} ${j.role} ${j.at})`, applyPoseMm: r2(a.applyMm), sameMm: `${r2(e.same.mm)} (#${e.n} ${e.role} ${e.same.at})`, sameDeg: `${r2(t.same.deg)} (#${t.n} ${t.role} ${t.same.turnAt})`, straightMm: r2(max(rows.map((q) => q.sameAll.mm))), straightDeg: r2(max(rows.map((q) => q.sameAll.deg))), withIdleMm: `${r2(i.idle.mm)} (#${i.n} ${i.idle.at})`, againMm: g.again, freeFootMm: r2(max(rows.map((q) => q.free))), turned: rows.reduce((x, q) => x + q.turned, 0), worseJoint: r2(max(rows.map((q) => q.worse))), betterJoint: r2(max(rows.map((q) => -q.worse))) });
    no(j.mm > LIMITS.joints, 'model and computed joints'); no(out.stances.freeFootMm > LIMITS.joints, 'a free foot is longer in P than on the model (stancePose.js FREE_FOOT)'); no(out.stances.worseJoint > 0.1, 'joint further past its range than with applyPose'); no(e.same.mm > LIMITS.same || t.same.deg > LIMITS.sameTurn, 'not the picture of applyPose'); no(g.again > 1e-6, 'depends on the frame before');
  }
  if (p) {
    out.paths = await paths(p); out.speed = await speed(p);
    for (const q of out.paths) {
      const name = `${q.id} ${q.passive}: `, a = q.poseRig; no(a.mm > LIMITS.joints, name + 'model and computed joints'); no(a.wrist > LIMITS.wrist, name + 'hand off its hold');
      no(a.joint > q.applyFrame.joint + 0.1, name + 'joint past its range'); for (const k of ['wall', 'hold']) no(q.deeper[k] > LIMITS.deeper, name + 'deeper in the ' + k);
    }
  }
  return { ok: !red.length, ...out };
}

// ---- film strip ----
let rend = null;
// Moments: n times over the move, more of them around letting go and grabbing. Top row = the whole body, bottom row = the moving hand from near by
export async function strip(url, id = 'hand', { passive = null, port = 8182, w = 250, h = 340, name = null } = {}) {
  const data = await load(url), variant = passive || Object.keys(data.moves[id])[0], cv = document.createElement('canvas');
  await M.withPath(data, id, variant, ({ c, H, m, p, hold, old, at }) => {
    const air = p.frames.filter((f) => f.phase === 1), t0 = air[0].t, t1 = air.at(-1).t, k = t1 - t0, ts = [0, t0 - 0.02, ...[0.1, 0.2, 0.45, 0.7, 0.8, 0.9, 0.97].map((u) => t0 + u * k), t1 + 0.02, p.total], holds = holdsOf(c);
    const scene = H.group.parent, undo = []; if (!scene.children.some((q) => q.isHemisphereLight)) { scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6)); const d = new THREE.DirectionalLight(0xffffff, 1.8); d.position.set(2, 5, 6); scene.add(d); scene.background = new THREE.Color(0xe9edf2); }
    const plain = new THREE.MeshStandardMaterial({ color: 0x8f8b84, roughness: 1 }); H.group.traverse((q) => { if (q.isMesh && [].concat(q.material).some((x) => x.normalMap)) { const x = q.material; q.material = Array.isArray(x) ? x.map(() => plain) : plain; undo.push(() => { q.material = x; }); } });
    for (const l of scene.children) if (l.isLight) { const i = l.intensity; l.intensity *= 2; undo.push(() => { l.intensity = i; }); }
    rend = rend || new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); rend.setPixelRatio(1); rend.setSize(w, h, false); c.marker.visible = false;
    cv.width = ts.length * w; cv.height = 34 + 2 * h + 44; const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.fillStyle = '#111'; ctx.font = 'bold 18px sans-serif'; ctx.fillText(`${p.name} — ${variant} — the hand opens after letting go and closes before grabbing`, 8, 23);
    const nh = c.standF.n.clone().setY(0).normalize(), side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), nh), mid = old.pos.clone().add(hold.pos).multiplyScalar(0.5).add(new THREE.Vector3(0, -0.65, 0)).addScaledVector(nh, 0.3);
    try {
      ts.forEach((t, i) => {
        const f = at(t), x = i * w; draw(c, f, holds, m.limb, hold);
        const cam = new THREE.PerspectiveCamera(40, w / h, 0.05, 30); cam.position.copy(mid).addScaledVector(nh, 2.7).addScaledVector(side, -1.7).add(new THREE.Vector3(0, 0.5, 0)); cam.lookAt(mid); cam.updateMatrixWorld(true); rend.render(scene, cam); ctx.drawImage(rend.domElement, x, 34);
        const q = wp(c.B[m.limb + 'Grip'].mid), near = new THREE.PerspectiveCamera(30, w / h, 0.02, 30); near.position.copy(q).addScaledVector(nh, 0.45).addScaledVector(side, -0.75).add(new THREE.Vector3(0, 0.35, 0)); near.lookAt(q); near.updateMatrixWorld(true); rend.render(scene, near); ctx.drawImage(rend.domElement, x, 34 + h);
        ctx.fillStyle = f.phase === 1 ? '#b85600' : '#111'; ctx.font = 'bold 14px sans-serif'; ctx.fillText(`${t.toFixed(2)} s  ${['on the old hold', 'in the air', 'on the new hold'][f.phase]}`, x + 6, 34 + 2 * h + 18); ctx.fillText(`hand open ${Math.round(100 * (f.phase === 1 ? openAt(f.u) : 0))} %`, x + 6, 34 + 2 * h + 36); ctx.strokeStyle = '#888'; ctx.strokeRect(x, 34, w, cv.height - 34);
      });
    } finally { undo.forEach((q) => q()); }
  });
  if (port) await fetch(`http://127.0.0.1:${port}/save?name=${name || `1-poserig-${id}-${variant}.png`}`, { method: 'POST', body: await new Promise((ok) => cv.toBlob(ok, 'image/png')) });
  return { w: cv.width, h: cv.height };
}
