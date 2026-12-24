// Step 1, part 3: tests of stancePose.js (17 numbers → body) and stanceCost.js (limits + cost).
//
//   Node:     node --import <loader with a stub for 'three'> tools/stanceCostTest.js
//             The checks need the research prototype and its stances (not in the repository): environment variables CLIMB_PROTO (folder) and
//             CLIMB_MINIMA (json file).
//             Runs strengthTest.js too. Exit code 1 = red, 2 = nothing red but the prototype is missing.
//   Browser:  S = await import('/tools/stanceCostTest.js'); await S.inGame()   = the same body as the game (torso, angles, situationOf)
//             K.compare(3, { solver: S.solver('balance'), port: null })          = smoke test with the real search on a real situation
import { panel, skeleton } from './staticsTest.js';
import { stancePose, massPose, selfLimits, legAngles, armAngles, shoePoints, standsOn, SIDES } from '../src/stancePose.js';
import { makeProblem, limitsOf, holdNormal, strengthFor, FOOT_GRIP, FOOT_TILT, HEEL_MAX, SCALE } from '../src/stanceCost.js';
import { solveForces } from '../src/body/fastStatics.js';
import { passiveMoments, genericShare, trunkMoment, silderLeg, silderWithin, upTo, TRUNK, TRUNK_END } from '../src/body/passive.js';
import { LIM } from '../src/anatomy.js';
import { curveFactor, elbowShare, backFactor, BACK, ELBOW_OWN } from '../src/body/strengthCurves.js';
import { strengthOf, MU, G } from '../src/body/strength.js';
import { BODIES } from '../src/bodies.js';
import { SHOE } from '../src/thickness.js';
import { search, makeRng } from '../src/stanceSearch.js';
import { sub, add, mul, dot, len, norm } from '../src/body/mass.js';

const D = Math.PI / 180, LIMBS = ['lh', 'rh', 'lf', 'rf'];
const WRIST = [0, -0.07, 0.03], NEXT_ANKLE = [0, 0.07, 0.14], FOOT = Math.hypot(0.07, 0.14); // as in the prototype / staticsTest.js
const NO_ZERO = { lh: { rot: 0, pro: 0, wflex: 0, wdev: 0 }, lf: { rot: 0, krot: 0, fyaw: 0, dorsi: 0 } };

// ---- a situation on a flat panel ----
// holds: { lh: [x, y], … } on the panel; next: { n, at: [x, y] }. ref = { zero, rest } of the T-pose (default: none). fmax/tilt per hand.
export function panelSituation(aDeg, holds, { next = null, fmax = 1.2, tilt = Math.max(0, aDeg), ref = null, type = 'jug', key = 'ErikaArcher.glb', obstacles = [] } = {}) {
  const sk = skeleton(key), pn = panel(aDeg), o = (v, s) => [v[0] * s, v[1], v[2]];
  const zero = ref?.zero || { lh: NO_ZERO.lh, rh: NO_ZERO.lh, lf: NO_ZERO.lf, rf: NO_ZERO.lf }, rest = ref?.rest || { lh: [-1, 0, 0], rh: [1, 0, 0] };
  const limbs = {};
  for (const n of LIMBS) if (holds[n]) {
    const p = pn.at(holds[n][0], holds[n][1], 0), c = limbs[n] = { type: n[1] === 'h' ? type : 'edge', p, side: pn.X, up: pn.U, out: pn.N };
    if (n[1] === 'h') { c.wrist = add(p, pn.at(...WRIST)); c.fmax = fmax; c.tilt = tilt; }
  }
  return {
    body: { key, sex: sk.body.sex, torso: { hip: { l: o(sk.hip, -1), r: sk.hip }, sh: { l: o(sk.sh, -1), r: sk.sh }, chest: sk.chest, head: sk.head, seg: null },
      arm: { lh: sk.arm, rh: sk.arm }, leg: { lf: sk.leg, rf: sk.leg }, foot: FOOT, zero, rest, thick: sk.thick },
    limbs, frame: { o: [0, 0, 0], u: pn.X, v: pn.U, n: pn.N }, obstacles,
    next: next && { n: next.n, at: add(pn.at(next.at[0], next.at[1], 0), pn.at(...(next.n[1] === 'h' ? WRIST : NEXT_ANKLE))) },
    wall: { dist: (p) => pn.N[0] * p.x + pn.N[1] * p.y + pn.N[2] * p.z },
  };
}

const wrap = (x) => Math.abs((((x % 360) + 540) % 360) - 180);
const top = (o, k, x) => { o[k] = Math.max(o[k] ?? 0, x); };

// ---- a. joint angles against the game's own solveLeg / solveArm (400 random cases saved from the browser) ----
export function anglesTest(ref) {
  const w = {}, H = [0, 0, 1], perp = (v, a) => norm(sub(v, mul(a, dot(v, a))));
  const mid = (end, l1, l2, q) => {
    const v = sub(end, H), d0 = len(v), e = norm(v), d = Math.min(Math.max(d0, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3), c = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const K = add(add(H, mul(e, c)), mul(perp(q, e), Math.sqrt(l1 * l1 - c * c)));
    return [norm(sub(K, H)), norm(sub(add(H, mul(e, d)), K))];
  };
  for (const c of ref.cs) {
    const [d, s] = mid(c.E, 0.4437, 0.4453, c.d), a = legAngles(c.n, c.P, d, s, mul(perp(s, d), -1), c.toe, ref.zero[c.n]);
    for (const k of ['flex', 'abd', 'rot', 'kflex']) top(w, 'leg ' + k, wrap(a[k] - c.leg[k]));
    const [h, f] = mid(c.W, 0.2784, 0.2833, c.d), b = armAngles(c.m, c.P, h, f, perp(f, h), c.F, c.T, ref.zero[c.m], ref.rest[c.m]);
    for (const k of ['behind', 'elev', 'cross', 'rot', 'eflex']) top(w, 'arm ' + k, wrap(b[k] - c.arm[k]));
    if (Math.abs(b.pro) < 79 && Math.abs(c.arm.pro) < 79) top(w, 'arm pro', wrap(b.pro - c.arm.pro)); // (solveArm stops the forearm at its limit)
  }
  return { cases: ref.cs.length, max: Math.max(...Object.values(w)), w };
}

// ---- the 7 research cases, as our problem and as the prototype's ----
export function pairOf(L, proto, passive) {
  const pb = { ...proto, passive: passive === 'balance' ? 'eq' : 'cost', heelMax: HEEL_MAX, tilt: Math.max(0, proto.a) };
  const role = pb.load ? "A'" : 'rest', next = pb.next || null;
  const S = panelSituation(pb.a, pb.holds, { next, fmax: pb.fmax, tilt: pb.tilt, ref: L.REF });
  return { pb, S, role: next ? role : 'rest', ours: makeProblem(S, next && role !== 'rest' ? role : 'rest', { passive }) };
}
const jitter = (v, scale, R, s) => v.map((x, i) => x + s * scale[i] * R.g());

// The cost put together here a second time from its parts (one flat panel, no neck). OLD = the parts the prototype had: foot friction 1.0, elbow extension of strength.js, first
// choice of shoulder axes, no tilt of the foot; NEW = those of stanceCost.js (S = the situation of the problem: with the room for the shoe)
const OLD = { mu: MU.foot, strength: strengthOf, shoulder: 'ball', tilt: 0, muscle: (s, P) => ({ ...s, trunk: { ...s.trunk, ext: s.trunk.ext / backFactor(P.ang.spine.flex) } }) }, NEW = { mu: FOOT_GRIP, strength: strengthFor, shoulder: 'swing', tilt: 1 };
export function assembled(S, v, role, passive, how) {
  const body = BODIES[S.body.key], P = stancePose(S, v), W = body.mass * G, strength = how.strength(body), load = LIMBS.filter((n) => S.limbs[n] && !(role !== 'rest' && n === S.next.n));
  const C = load.map((n) => { const c = S.limbs[n]; return n[1] === 'h' ? { limb: n, p: c.p, n: holdNormal(c), t1: c.side, mu: MU.hand, fmax: c.fmax * W } : { limb: n, p: c.p, n: c.up, t1: c.side, mu: how.mu }; });
  const F = solveForces(body, massPose(P), C, { passive: passive === 'balance' ? { legs: 1, assumed: 1 } : false, curves: true, strength: how.muscle ? how.muscle(strength, P) : strength, shoulder: how.shoulder }); if (!F.ok) return null;
  const m = passive === 'penalty' && passiveMoments(body, P, { strength, scale: { legs: 1, assumed: 1, costs: true } });
  return F.effort + (m ? m.discomfort + m.moments.reduce((s, q) => s + (q.m / q.max) ** 2, 0) : F.discomfort) + how.tilt * ['lf', 'rf'].filter((n) => P.ang[n]).reduce((s, n) => s + genericShare(P.ang[n].inv, FOOT_TILT.inv) ** 2 + genericShare(-P.ang[n].inv, FOOT_TILT.ev) ** 2, 0) + 1e-4 * (Math.min(1, P.shift) / 0.06) ** 2;
}
// The measured curves split at the end of what was measured: inside the same as the whole curve, beyond it never more than at the end, no jump and no kink; and in any pose
// 'within' + 'beyond' = 'all'
export function rangeTest(S, count = 300) {
  const R = makeRng(9), out = { inside: 0, more: 0, jump: 0, kink: 0, sum: 0 }, e = 1e-4, body = BODIES[S.body.key];
  for (let h = -13; h <= 60; h += 1.7) for (let k = 2; k <= 100; k += 3.1) for (let q = -20; q <= 18; q += 4.7) { const a = silderLeg(h, k, q), b = silderWithin(h, k, q); for (const j in a) out.inside = Math.max(out.inside, Math.abs(a[j] - b[j])); }
  for (const d in TRUNK) {
    const f = (x) => trunkMoment(TRUNK[d], upTo(x, TRUNK_END[d])), most = trunkMoment(TRUNK[d], TRUNK_END[d]);
    for (let x = 0.01; x < 60; x += 0.01) { const [a, b, c] = [f(x - e), f(x), f(x + e)]; out.more = Math.max(out.more, b - most); out.jump = Math.max(out.jump, Math.abs(c - b) / e); out.kink = Math.max(out.kink, Math.abs(c - 2 * b + a) / e); if (x < TRUNK_END[d] - 2) out.inside = Math.max(out.inside, Math.abs(b - trunkMoment(TRUNK[d], x))); }
  }
  for (let i = 0; i < count; i++) { const P = stancePose(S, makeProblem(S).start(R)), g = (part) => passiveMoments(body, P, { scale: { assumed: 0, part } }).moments, W = g('within'), B = g('beyond'), m = (l, q) => l.find((x) => x.joint === q.joint && x.axis === q.axis)?.m || 0;
    for (const q of g('all')) out.sum = Math.max(out.sum, Math.abs(m(W, q) + m(B, q) - q.m) / Math.max(1, Math.abs(q.m))); }
  return out;
}
// The end of a hollow back and of a closed elbow (step1-5.3): the measured points themselves, no jumps, and never cheaper than the general curve
export function endsTest(body) {
  const out = { graves: 0, elbow: 0, jump: 0, hollow: 0, round: 0 }, line = (BACK.flexed - BACK.extended) / BACK.range, upright = BACK.extended + line * BACK.end;
  for (const x of [5, 15, 20]) out.graves = Math.max(out.graves, Math.abs(backFactor(-x) - (upright - line * x) / upright)); out.graves = Math.max(out.graves, Math.abs(backFactor(-30) - BACK.extended / upright));
  for (const x of [3, 20, 45]) out.round = Math.max(out.round, Math.abs(backFactor(x) - 1));
  out.elbow = Math.max(Math.abs(elbowShare(ELBOW_OWN) - 1), Math.abs(curveFactor('female', 'elbow.flex', 130) - 0.75), curveFactor('female', 'elbow.flex', ELBOW_OWN) - 0.05);
  for (let x = -40; x < 60; x += 0.01) out.jump = Math.max(out.jump, Math.abs(backFactor(x + 0.01) - backFactor(x))); for (let x = 100; x < 155; x += 0.01) out.jump = Math.max(out.jump, Math.abs(curveFactor('female', 'elbow.flex', x + 0.01) - curveFactor('female', 'elbow.flex', x)));
  const cost = (x, scale) => passiveMoments(body, { ang: { spine: { flex: -x, lat: 0, rot: 0 } } }, { scale }).moments.filter((q) => q.joint === 'trunk' && q.axis === 'flex').map((q) => q.m / q.max)[0] || 0;
  for (let x = 24; x <= 35; x += 0.5) out.hollow = Math.max(out.hollow, Math.abs(cost(x, { part: 'beyond' }) - (genericShare(x, LIM.spine.ext) - genericShare(TRUNK_END.ext, LIM.spine.ext))));
  return out;
}
const ADDED = (q) => /^own |shoe wall$|foot tilt|elbow end$|^twist of a hollow back$/.test(q); // limits the prototype does not have (selfTest, shoeTest)
const GONE = ['knees', 'lh elbow torso', 'rh elbow torso']; // limits of the prototype that selfLimits replaces ('own …', see selfTest)

// b. cost against the prototype: poses around the known minima (inside the limits) and anywhere (limits)
// The prototype has the trunk and the elbow of before step1-5.1. To compare its cost as a number, both sides get the same ones here: the prototype the measured trunk (its list of passive moments
// is an input), written out a second time, and our side the prototype's strength
// of a hollow back (OLD.muscle). The strength of an elbow bent beyond 120° also changed: those poses are only asked whether they are allowed.
const MCGILL = { flex: [2, 0.29, 16, 1.34], ext: [2, 0.17, 22, 0.86], lat: [2, 0.32, 20, 2.16], rot: [2, 0.13, 24, 0.64] }; // stiffness at the first and last measured angle: degrees, N·m/°
const stiff = (d, x) => { const [x0, k0, x1, k1] = MCGILL[d], b = Math.log(k1 / k0) / (x1 - x0), a = k0 * Math.exp(-b * x0); return x > 0 ? (a / b) * (Math.exp(b * x) - 1) : 0; };
const share = (x, [norm0, extreme]) => 0.1 * 4 ** ((x - norm0) / (extreme - norm0));
function withTrunk(pas, P, S, carries) {
  const { flex, lat, rot } = P.ang.spine, E = LIM.spine, x = -flex, held = upTo(x, 22), hollow = carries ? stiff('ext', x) : stiff('ext', held) + (share(x, E.ext) - share(held, E.ext)) * S.trunk.ext;
  const m = { flex: hollow - stiff('flex', flex), lat: stiff('lat', -lat) - stiff('lat', lat), rot: stiff('rot', rot) - stiff('rot', -rot) }, max = { flex: m.flex < 0 ? S.trunk.flex : S.trunk.ext, lat: S.trunk.lat, rot: S.trunk.rot };
  const elbow = ['lh', 'rh'].filter((n) => P.ang[n]).reduce((s, n) => s + elbowShare(P.ang[n].eflex) ** 2 - share(P.ang[n].eflex, LIM.elbow.flex) ** 2, 0);
  return { c: [...pas.c.filter(([j]) => j !== 'trunk'), ...['flex', 'lat', 'rot'].map((k) => ['trunk', k, m[k], max[k]])], extra: pas.extra - share(rot, E.rot) ** 2 - share(-rot, E.rot) ** 2 + elbow };
}
export function againstProto(L, cases, prob, minima) {
  const out = { poses: 0, compared: 0, cost: 0, parts: 0, disagree: 0, noForces: 0, outside: 0, folded: 0, limit: 0, names: new Set() }, R = makeRng(5);
  for (const passive of ['balance', 'penalty']) cases.forEach((cs, ci) => {
    const { pb, S, ours, role } = pairOf(L, prob(...cs), passive);
    const S0 = strengthOf(BODIES[S.body.key]), carries = passive === 'balance';
    const protoCost = (v) => {
      const e = L.evalFull(pb, v); if (!e.r) return e; const pas = withTrunk(L.passiveOf(e.P, pb), e.P, S0, carries), r = L.fast(pb, e.P, carries ? pas.c : null); if (!r.ok) return { ...e, r: null };
      return { ...e, r, c: r.effort + pas.extra + (carries ? 0 : pas.c.reduce((s, [, , m, most]) => s + (m / most) ** 2, 0)) + 1e-4 * (Math.min(1, e.P.shift) / 0.06) ** 2 };
    };
    for (let k = 0, tr = 0; k < 8 && tr < 4000; tr++) {
      // the prototype slides to the holds limb by limb (depends on their order): it gets the place that we found, without a slide of its own
      const v = jitter(minima[ci].v, ours.scale, R, 0.02 + 0.3 * R.u()), [x, y] = stancePose(S, v).xy, w = [x, y, ...v.slice(2)], b = protoCost(w), raw = new Map(); L.violation(pb, b.P || L.pose(pb, w), null, raw);
      if (GONE.some((q) => raw.get(q) > 0)) continue;
      const fine = [...limitsOf(S, stancePose(S, w), S.wall, role)].every(([q, x]) => ADDED(q) || x <= 0), a = fine ? assembled(S, w, role, passive, OLD) : null, e = ours.eval(w), now = ours.eval(v), at = now.ok && [...now.P.xy, ...v.slice(2)];
      if ((a != null) !== !!b.r) { out.disagree++; continue; }
      if (at) out.parts = Math.max(out.parts, Math.abs(ours.eval(at).cost / assembled(ours.situation, at, role, passive, NEW) - 1)); // (makeProblem puts the new parts together in the same way)
      if (a == null) continue;
      k++; out.poses++; if (['lh', 'rh'].some((n) => b.P.ang[n]?.eflex > 120)) continue;
      out.compared++; out.cost = Math.max(out.cost, Math.abs(a / b.c - 1));
    }
    for (let k = 0; k < 150; k++) { // any pose: every limit the prototype has, with the same number
      let v = L.start(pb, R); const p0 = stancePose(S, v); if (p0.miss > 1e-7) continue; // (no place where every limb reaches: each its own "least bad" place)
      if (LIMBS.some((n) => (p0.ang[n].eflex ?? p0.ang[n].kflex) > 168)) { out.folded++; continue; } // fully folded = forbidden anyway; the prototype turns the front of the limb around there, the game does not (inGame)
      v = [...p0.xy, ...v.slice(2)]; const P = L.pose(pb, v), raw = new Map(); L.violation(pb, P, null, raw);
      // (the elbow keeps the thickness of the forearm there free since step1-5.2, 5 mm more than the prototype: on purpose, put back here for those limits only)
      const t = S.body.thick, thin = { ...S, body: { ...S.body, thick: { ...t, forearm: [t.upperArm[1] + 0.01, t.forearm[1]] } } }, p = stancePose(S, v), old = limitsOf(thin, p, S.wall, role);
      const mine = [...limitsOf(S, p, S.wall, role)].filter(([q]) => !ADDED(q)).map(([q, x]) => (/ (elbow|upper arm|forearm) wall$/.test(q) ? old.get(q) : x)).sort((x, y) => x - y), his = [...raw].filter(([q]) => !GONE.includes(q)).map(([, x]) => x).sort((x, y) => x - y);
      out.outside++; if (role === 'rest' && pb.next) his.splice(his.indexOf(raw.get('next hold')), 1);
      if (mine.length !== his.length) { out.names.add(`${mine.length} limits instead of ${his.length}`); continue; }
      mine.forEach((x, i) => { out.limit = Math.max(out.limit, Math.abs(x - his[i])); });
    }
  });
  out.names = [...out.names];
  return out;
}

// The shoe on its hold: random feet with 1 to 8 cm of room in front of the wall. The place on the sole against every point of the sole on a grid of 1 mm, and the shoe itself
// (the points of its skin) must be in front of the wall
export function shoeTest(S, count = 400) {
  const R = makeRng(4), u = () => R.u(), out = { feet: 0, moved: 0, inWall: 0, off: 0, further: 0, nearer: 0 };
  for (let k = 0; k < count; k++) {
    const n = k % 2 ? 'lf' : 'rf', room = 0.01 + 0.07 * u(), limbs = (x) => ({ ...S, wall: undefined, limbs: { ...S.limbs, [n]: { ...S.limbs[n], room: x } } }), v = makeProblem(S).start(R), i = n === 'lf' ? 0 : 1;
    v[13 + i] = (180 * u() - 90) * D; v[15 + i] = HEEL_MAX * u() * D;
    const key = S.body.key, P = stancePose(limbs(room), v), c = S.limbs[n], A = P.footAx[n], deep = (Q) => Math.max(...shoePoints(Q, n, key).map((p) => dot(sub(c.p, p), c.out))), b = sub(c.p, P.toe[n]);
    const [x, y] = standsOn(n, A, c, room, key), d = Math.hypot(x, y), far = deep(stancePose(limbs(undefined), v)), a = -dot(A.sole, c.out), w = SIDES[n] * dot(A.r, c.out), F = SHOE[key].front; let best = Infinity;
    out.feet++; out.moved += d > 0; out.inWall = Math.max(out.inWall, deep(P) - room); out.off = Math.max(out.off, Math.abs(dot(b, A.sole) - x), Math.abs(-SIDES[n] * dot(b, A.r) - y), Math.abs(dot(b, A.up)));
    for (let p = 0; p <= 124; p++) for (let q = -62; q <= 49; q++) {
      const X = p / 1000, Y = q / 1000; if (far - X * a - Y * w > room || Math.hypot(X, Y) >= best) continue;
      if (F.every(([fx, fy], j) => { const [gx, gy] = F[(j + 1) % F.length]; return (gx - fx) * (Y - fy) - (gy - fy) * (X - fx) >= -1e-9; })) best = Math.hypot(X, Y);
    }
    if (best < Infinity) { out.further = Math.max(out.further, d - best); out.nearer = Math.max(out.nearer, best - d); }
  }
  return out;
}

// the same on the real walls (other panels, pad): a shoe that is in the wall all the same has no place at all on the front of its sole (grid of 5 mm) where it is clear
export function shoeWallTest(cases, count = 40) {
  const R = makeRng(6), out = { feet: 0, stuck: 0, deep: 0, missed: 0 }, at = (S, Q, n, key) => Math.min(...shoePoints(Q, n, key).map(([x, y, z]) => S.wall.dist({ x, y, z })));
  for (const q of cases) {
    const pr = makeProblem(q.S, q.role), S = pr.situation, key = S.body.key;
    for (let k = 0; k < count; k++) {
      const v = pr.start(R), P = stancePose(S, v);
      for (const n of ['lf', 'rf']) {
        const c = S.limbs[n]; if (!c) continue; const d = at(S, P, n, key); out.feet++; if (d >= -1e-7) continue;
        out.stuck++; const A = P.footAx[n], F = SHOE[key].front, w = -SIDES[n]; let best = d;
        for (let x = 0; x <= 0.125; x += 0.005) for (let y = -0.065; y <= 0.05; y += 0.005) {
          if (!F.every(([fx, fy], j) => { const [gx, gy] = F[(j + 1) % F.length]; return (gx - fx) * (y - fy) - (gy - fy) * (x - fx) >= -1e-9; })) continue;
          best = Math.max(best, at(S, { footAx: P.footAx, toe: { [n]: sub(sub(c.p, mul(A.sole, x)), mul(A.r, w * y)) } }, n, key));
        }
        if (best > 0) { out.missed++; out.deep = Math.max(out.deep, -d); }
      }
    }
  }
  return out;
}

// c. mirror: holds, body data and pose mirrored = the same cost. sameBody = the body keeps its own (slightly unequal) left and right
const M3 = (p) => [-p[0], p[1], p[2]], swap = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };
export function mirrorSituation(S, sameBody = false) {
  const sw = (o, f = (x) => x) => Object.fromEntries(Object.keys(o).filter((n) => swap[n]).map((n) => [swap[n], f(o[n])])), lr = (o) => ({ l: M3(o.r), r: M3(o.l) }), b = S.body, T = b.torso;
  const body = sameBody ? b : { ...b, torso: { hip: lr(T.hip), sh: lr(T.sh), chest: M3(T.chest), head: M3(T.head), ...(T.neck ? { neck: M3(T.neck) } : {}), seg: T.seg?.map(M3) ?? null }, arm: sw(b.arm), leg: sw(b.leg), zero: sw(b.zero), rest: sw(b.rest, M3) };
  const turn = (c) => ({ ...c, p: M3(c.p), ...(c.wrist ? { wrist: M3(c.wrist) } : {}), side: mul(M3(c.side), -1), up: M3(c.up), out: M3(c.out) });
  const F = S.frame, dist = S.wall.dist;
  return { ...S, body, limbs: sw(S.limbs, turn), frame: { o: M3(F.o), u: mul(M3(F.u), -1), v: M3(F.v), n: M3(F.n) }, next: S.next && { n: swap[S.next.n], at: M3(S.next.at) },
    obstacles: S.obstacles.map((h) => ({ ...h, p: M3(h.p), own: h.own.map((n) => swap[n]) })), wall: { dist: (p) => dist({ x: -p.x, y: p.y, z: p.z }) } };
}
export const mirrorV = (v) => { const [x, y, d, yaw, roll, pitch, flex, lat, rot, a, b, c, e, f, g, h, i] = v; return [-x, y, d, -yaw, -roll, pitch, flex, -lat, -rot, b, a, e, c, g, f, i, h]; };
const mirrorLimit = (m, k) => { const q = k.replace(/\b[lr](?=[hf]\b)/g, (c) => (c === 'l' ? 'r' : 'l')); return m.get(q) ?? NaN; };
export function mirrorTest(list) { // [{ S, role, v }]
  const out = { poses: 0, cost: 0, limit: 0, same: [] };
  for (const passive of ['balance', 'penalty']) for (const { S, role, v } of list) {
    const a = makeProblem(S, role, { passive }).eval(v, { open: true }), b = makeProblem(mirrorSituation(S), role, { passive }).eval(mirrorV(v), { open: true });
    const c = makeProblem(mirrorSituation(S, true), role, { passive }).eval(mirrorV(v), { open: true });
    if (!Number.isFinite(a.cost)) { if (Number.isFinite(b.cost)) out.cost = Infinity; continue; }
    out.poses++; out.cost = Math.max(out.cost, Math.abs(b.cost / a.cost - 1)); if (Number.isFinite(c.cost)) out.same.push(Math.abs(c.cost / a.cost - 1));
    for (const [k, x] of a.limits) out.limit = Math.max(out.limit, Math.abs(x - mirrorLimit(b.limits, k)));
  }
  return out;
}

// d. a forbidden pose always has a limit > 0, checked with an INDEPENDENT look at the pose: many points of the body against the wall, and the joint
// angles against the extreme values written out here (AAOS / anatomy.js LIM, degrees)
export function brokenTest(list, n = 3000) {
  const R = makeRng(9), out = { poses: 0, wall: 0, joint: 0, missed: [], falseFine: 0 };
  const T = (S) => S.body.thick, at = (a, b, t) => add(a, mul(sub(b, a), t));
  for (let k = 0; k < n; k++) {
    const { S, role, v: v0 } = list[k % list.length], pr = makeProblem(S, role, {}), v = k % 3 ? jitter(v0, pr.scale, R, 1.5 * R.u()) : pr.start(R);
    const e = pr.eval(v), P = e.P, t = T(S), dist = (p) => S.wall.dist({ x: p[0], y: p[1], z: p[2] }); if (P.miss > 1e-6) continue;
    let deep = -1;
    const cone = (a, b, r0, r1) => { for (let i = 0; i <= 10; i++) deep = Math.max(deep, r0 + (r1 - r0) * i / 10 - dist(at(a, b, i / 10))); };
    for (const n2 of ['lh', 'rh']) cone(P.sh[n2], P.el[n2], ...t.upperArm);
    for (const n2 of ['lf', 'rf']) { cone(P.hip[n2], P.kn[n2], t.thigh[0] - 0.02, t.thigh[1]); cone(P.kn[n2], P.an[n2], Math.min(t.shin[0], t.thigh[1]), t.shin[1]); }
    if (P.shape.length) for (const q of P.shape) cone(q.c, q.c, q.r, q.r); // (the shape measured on the skin; tested against the skin itself in the browser)
    else { cone(P.X, P.chestPt, t.torso, t.chest); cone(P.head, P.head, t.head, t.head); }
    const wallBad = deep > 1e-9;
    let jointBad = false;
    for (const n2 of ['lf', 'rf']) { const a = P.ang[n2]; if (a && (a.kflex > 160 || a.flex > 150 || a.flex < -35 || a.abd > 85 || a.abd < -35 || Math.abs(a.rot) > 75)) jointBad = true; }
    for (const n2 of ['lh', 'rh']) { const a = P.ang[n2]; if (a && (a.eflex > 160 || a.behind > 70)) jointBad = true; }
    const s = P.ang.spine; if (s.flex > 90 || Math.abs(s.lat) > 45 || Math.abs(s.rot) > 60) jointBad = true;
    out.poses++; out.wall += wallBad; out.joint += jointBad;
    const over = [...e.limits.values()].some((x) => x > 0);
    const wallSeen = [...e.limits].some(([k2, x]) => x > 0 && k2.endsWith('wall')); // (a wall fault needs a WALL limit, another broken limit does not count)
    if ((wallBad && !wallSeen) || (jointBad && !over)) out.missed.push({ k, deep, ang: P.ang });
    if (e.ok && over) out.falseFine++; // (not ok without a broken limit = no equilibrium)
  }
  return out;
}

// e. the body through itself, with an INDEPENDENT look: points along the bones of one part against the bones of the other (every 1/40, and
// around the deepest pair again, 4 times 10 times finer: where two bones cross, 1/40 = 1 cm apart alone misses up to 5 mm), radii and allowed dents as in stancePose.js. Largest difference in depth, and how many poses are through themselves
export function selfTest(list, n = 1500, seed = 12) {
  const R = makeRng(seed), out = { poses: 0, through: 0, diff: 0 }, C = { u: [0.061, 0.043], f: [0.052, 0.03], t: [0.105, 0.08], s: [0.055, 0.042], o: [0.05, 0.04] };
  const pts = (a, b, r, s0 = 0) => { const at = (i) => { const s = s0 + (1 - s0) * Math.min(40, Math.max(0, i)) / 40; return [add(a, mul(sub(b, a), s)), r[0] + (r[1] - r[0]) * s]; }; return Array.from({ length: 41 }, (_, i) => [...at(i), at, i]); };
  const deep = (A, B) => {
    let m = -9, a = null, b = null; for (const p of A) for (const q of B) { const x = p[1] + q[1] - len(sub(p[0], q[0])); if (x > m) { m = x; a = p; b = q; } }
    let i = a[3], j = b[3], h = 0.1; for (let k = 0; k < 4; k++, h /= 10) { const i0 = i, j0 = j; for (let x = -10; x <= 10; x++) for (let y = -10; y <= 10; y++) { const [p, r] = a[2](i0 + x * h), [q, s] = b[2](j0 + y * h), d = r + s - len(sub(p, q)); if (d > m) { m = d; i = i0 + x * h; j = j0 + y * h; } } }
    return m;
  };
  for (let k = 0; k < n; k++) {
    const { S, role, v: v0 } = list[k % list.length], pr = makeProblem(S, role), P = stancePose(pr.situation, k % 2 ? jitter(v0, pr.scale, R, 2 * R.u()) : pr.start(R)); if (P.miss > 1e-6) continue;
    const L = new Map(selfLimits(P)), thigh = (m, s) => pts(P.hip[m], P.kn[m], C.t, s), low = (m) => [...pts(P.kn[m], P.an[m], C.s), ...pts(P.an[m], P.toe[m], C.o)], arm = (m) => [...pts(P.sh[m], P.el[m], C.u, 0.4), ...pts(P.el[m], P.wr[m], C.f)];
    const mine = { 'own arms': deep(arm('lh'), arm('rh')) - 0.01, 'own thighs': deep(thigh('lf', 0.5), thigh('rf', 0.5)) - 0.03, 'own shins': deep(low('lf'), low('rf')) - 0.01, 'own lf shin rf thigh': deep(low('lf'), thigh('rf', 0.3)) - 0.01, 'own rf shin lf thigh': deep(low('rf'), thigh('lf', 0.3)) - 0.01,
      ...Object.fromEntries(['lh', 'rh'].flatMap((a) => ['lf', 'rf'].map((f) => [`own ${a} ${f}`, deep(arm(a), [...thigh(f, 0.3), ...pts(P.kn[f], P.an[f], C.s)]) - 0.02]))) };
    out.poses++; if ([...L.values()].some((x) => x > 0)) out.through++;
    for (const [q, x] of Object.entries(mine)) if (L.get(q) > -0.05) out.diff = Math.max(out.diff, Math.abs(L.get(q) - x));
  }
  return out;
}

// g. time per evaluation
export function speedTest(list) {
  const o = {}, sets = { valid: [], anywhere: [] }, R = makeRng(3);
  for (const q of list) { const pr = makeProblem(q.S, q.role); sets.valid.push([pr, q.v]); for (let i = 0; i < 20; i++) sets.anywhere.push([pr, pr.start(R)]); }
  for (const [k, a] of Object.entries(sets)) { for (let r = 0; r < 60; r++) for (const [p, v] of a) p.eval(v); const N = k === 'valid' ? 200 : 20, t = performance.now(); for (let r = 0; r < N; r++) for (const [p, v] of a) p.eval(v); o[k] = (performance.now() - t) / N / a.length; }
  return o;
}

// ---- smoke test: solver for K.compare in tools/catalog.js ----
export function solver(passive = 'balance', options = {}, log = null) {
  let situationOf = null; const ready = import('../src/stance.js').then((m) => { situationOf = m.situationOf; });
  const solve = (cs, role, { c, H }) => {
    const beta = H.betaFor(), move = beta[cs.k || 0], next = move && move[1] ? { n: move[0], hold: move[1] } : null;
    const S = situationOf(c, next); if (role !== 'rest' && !S.next) return { why: 'no next hold' };
    const pr = makeProblem(S, role, { passive }), t = performance.now(), r = search(pr, options), e = pr.eval(r.v, { open: true });
    log?.push({ n: cs.n, role, passive, ok: r.ok, cost: r.cost, blocked: r.blocked, second: r.second, ms: performance.now() - t, evals: r.evals, v: r.v, e, S });
    return r.ok ? { P: e.P, v: r.v, cost: e.cost, forces: e.forces.F, version: pr.version } : { why: r.blocked?.join(', ') };
  };
  solve.ready = ready; return solve;
}

// Browser: the same body as the game? Random stances of a real situation: torso against stance.js bodyAt, ends of the limbs against rig.js, angles against
// anatomy.js solveLeg / solveArm with the same knee / elbow
export async function inGame(n = 3, count = 200) {
  const K = await import('./catalog.js'), THREE = await import('three'), { situationOf, bodyAt } = await import('../src/stance.js'), rig = await import('../src/rig.js');
  const w = {}, vec = (p) => new THREE.Vector3(...p), axes = (A) => ({ r: vec(A.r), u: vec(A.u), f: vec(A.f) }), gap = (a, b) => len(sub(a, [b.x, b.y, b.z]));
  let poses = 0, S = null;
  await K.compare(n, { port: null, solver: (cs, role, { c }) => {
    if (role !== 'rest') return { why: 'test' };
    S = situationOf(c); const pr = makeProblem(S), R = makeRng(2), F = c.standF;
    for (let k = 0; k < count; k++) {
      const v = pr.start(R), P = stancePose(S, v); if (P.miss) continue;
      poses++;
      const b = bodyAt(c.torsoModel, new THREE.Vector3(P.xy[0], P.xy[1], v[2]), [P.xy[0], P.xy[1], ...v.slice(2, 9)], F);
      for (const [k2, a] of [['chest', P.chestPt], ['head', P.head], ['X', P.X]]) top(w, 'torso m', gap(a, b[k2]));
      for (const n2 of ['lh', 'rh']) top(w, 'torso m', gap(P.sh[n2], b.sh[n2]));
      for (const n2 of ['lf', 'rf']) top(w, 'torso m', gap(P.hip[n2], b.hip[n2]));
      for (const n2 of LIMBS) {
        const l = c.limbs[n2].hold; if (!l) continue;
        const hand = n2[1] === 'h', [l1, l2] = c.seg[n2], end = hand ? P.wr[n2] : P.an[n2], root = hand ? P.sh[n2] : P.hip[n2];
        const mid = hand ? P.el[n2] : P.kn[n2]; if (len(sub(mid, lerpAt(root, end, mid))) < 0.021) continue; // (a straight or fully folded limb is solved another way there)
        const dir = vec(norm(sub(hand ? P.el[n2] : P.kn[n2], lerpAt(root, end, hand ? P.el[n2] : P.kn[n2])))), g = rig.gripDirs(l, SIDES[n2], l.frame);
        const sol = hand ? c.anat.solveArm(n2, vec(root), vec(end), g.fingers, g.thumb, { l1, l2, dirs: [dir], all: true, T: axes(P.chest) })[0]
          : c.anat.solveLeg(n2, vec(root), vec(end), vec(sub(P.toe[n2], P.an[n2])), { l1, l2, dirs: [dir], all: true, P: axes(P.pelvis) })[0];
        for (const q of hand ? ['behind', 'elev', 'cross', 'rot', 'eflex'] : ['flex', 'abd', 'rot', 'kflex']) top(w, `${hand ? 'arm' : 'leg'} ${q} °`, wrap(sol.angles[q] - P.ang[n2][q]));
        if (!hand) top(w, 'leg shin + foot turn °', wrap(c.anat.twist(vec(norm(sub(P.toe[n2], P.an[n2]))), sol.refS, sol.medS) - c.anat.zero[n2].krot - c.anat.zero[n2].fyaw - P.ang[n2].yaw));
      }
    }
    return { why: 'test' };
  } });
  return { poses, w, S };
}
// Browser: forbidden poses on a wall with edges (corner, volume), with the hall's own shape
export async function brokenInGame(n = 16, count = 1500) {
  const K = await import('./catalog.js'), { situationOf } = await import('../src/stance.js'), { wall } = await import('../src/wallShape.js'), THREE = await import('three');
  let r = null;
  await K.compare(n, { port: null, solver: (cs, role, { c }) => {
    if (role === 'rest') {
      const shape = wall.shape, S = situationOf(c), T = { ...S, wall: { dist: (p) => shape.dist(new THREE.Vector3(p.x, p.y, p.z)), depth: (...a) => shape.depth(...a) } }, pr = makeProblem(T), R = makeRng(1);
      r = brokenTest(Array.from({ length: 40 }, () => ({ S: T, role, v: pr.start(R) })), count);
    }
    return { why: 'test' };
  } });
  return r;
}
const lerpAt = (a, b, p) => { const ab = sub(b, a); return add(a, mul(ab, dot(sub(p, a), ab) / dot(ab, ab))); };

export async function prototypeParts() {
  try { const { pathToFileURL } = await import('node:url'), part = (f) => import(pathToFileURL(`${process.env.CLIMB_PROTO}/${f}`).href); return { L: await part('lib.mjs'), ...(await part('b.mjs')), ...(await part('c.mjs')) }; } catch (e) { console.log(String(e)); return null; }
}
// strengths, hand calculations and reference costs (strengthTest.js), in a process of its own: it brings its own stand-in for three.js
async function strengthLines(say) {
  const { spawnSync } = await import('node:child_process'), { fileURLToPath } = await import('node:url'), r = spawnSync(process.execPath, ['--no-deprecation', fileURLToPath(new URL('./strengthTest.js', import.meta.url))], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
  say(r.status === 0, `strengthTest.js:\n${(r.stdout + r.stderr).trimEnd()}`);
}
async function main() {
  // exit code: 1 = something is red · 2 = nothing red, but the prototype was not there, so most was not checked
  const say = (ok, s) => { if (!ok) process.exitCode = 1; console.log((ok ? 'ok   ' : 'RED  ') + s); }, X = await prototypeParts();
  await strengthLines(say);
  if (!X) { console.log('NOT CHECKED: prototype not found, nothing to compare with'); process.exitCode ||= 2; return; }
  const fs = (await import('node:fs')).default, minima = JSON.parse(fs.readFileSync(process.env.CLIMB_MINIMA)).design;
  const a = anglesTest(X.L.REF); say(a.max <= 1e-6, `angles = game: ${a.cases} cases, largest difference ${a.max.toExponential(1)}°`);
  const g = rangeTest(pairOf(X.L, X.prob(...X.CASES[0]), 'measured').S);
  say(g.inside < 1e-9 && g.more < 1e-9 && g.jump < 3 && g.kink < 1e-3 && g.sum < 1e-9, `passive moments end where they were measured: inside the same (${g.inside.toExponential(1)} N·m), never more than at the end, steepest ${g.jump.toFixed(2)} N·m/°, change of slope per 1e-4° ${g.kink.toExponential(1)}, both parts together = the whole curve (${g.sum.toExponential(1)})`);
  const z = endsTest(BODIES['ErikaArcher.glb']); say(z.graves < 1e-9 && z.round < 1e-9 && z.elbow < 1e-9 && z.jump < 0.01 && z.hollow < 1e-9, `hollow back and closed elbow: strength on the measured line (${z.graves.toExponential(1)}), a round back no stronger (${z.round.toExponential(1)}), elbow 0.75 at 130° and nothing left at 149° (${z.elbow.toExponential(1)}), largest step per 0.01° ${z.jump.toExponential(1)}, beyond 22° hollow the general curve (${z.hollow.toExponential(1)})`);
  const b = againstProto(X.L, X.CASES, X.prob, minima);
  say(b.parts < 1e-9, `cost = its parts put together again: largest difference ${(b.parts * 100).toExponential(1)} %`);
  say(b.poses >= 100 && b.compared >= 40 && !b.disagree && b.cost < 1e-3, `cost with the old parts = prototype with the measured trunk: ${b.compared} poses with elbows up to 120°, largest difference ${(b.cost * 100).toExponential(1)} %; ${b.poses} poses, ${b.disagree} disagree about allowed`);
  say(b.limit < 1e-5 && b.outside > 300 && /* the prototype stops sliding at 1e-7 m = 1e-5 in its miss limit */ !b.names.length, `limits = prototype (without ${GONE.join(', ')}; ours without 'own …', shoe and tilt of the foot): ${b.outside} poses (${b.folded} fully folded ones left out), largest difference ${b.limit.toExponential(1)} ${b.names.join('; ')}`);
  const R = makeRng(21), list = X.CASES.flatMap((cs, ci) => { const { S, role, ours } = pairOf(X.L, X.prob(...cs), 'balance'); return [0, 0.05, 0.1, 0.2, 0.3].map((s) => ({ S, role, v: jitter(minima[ci].v, ours.scale, R, s) })); });
  { // also: one hand free, no feet, and holds in the way
    const { S } = pairOf(X.L, X.prob(...X.CASES[1]), 'balance'), v = minima[1].v, without = (...a) => ({ ...S, limbs: Object.fromEntries(Object.entries(S.limbs).filter(([n]) => !a.includes(n))) });
    for (const q of [without('rh'), without('lf', 'rf'), { ...S, obstacles: [{ p: [0.2, 0.75, 0.03], r: 0.065, own: [] }, { p: [-0.2, 0, 0], r: 0.065, own: ['lf'] }] }]) for (const s of [0, 0.1, 0.3]) list.push({ S: q, role: 'rest', v: jitter(v, SCALE, R, s) });
  }
  const m = mirrorTest(list); say(m.cost < 1e-6 && m.limit < 1e-9, `mirrored: ${m.poses} poses, cost ${m.cost.toExponential(1)}, limits ${m.limit.toExponential(1)}; with the model's own unequal left/right: middle ${(100 * m.same.sort((x, y) => x - y)[m.same.length >> 1]).toFixed(1)} %, worst ${(100 * m.same.at(-1)).toFixed(0)} %`);
  const o = selfTest(list); say(o.diff < 0.002 && o.through > 100, `body through itself: ${o.poses} poses, ${o.through} through themselves, depth against points along the bones: largest difference ${(1000 * o.diff).toFixed(1)} mm`);
  const h = shoeTest(list[0].S); say(h.inWall <= 1e-9 && h.off < 1e-9 && h.further < 1e-3 && h.nearer < 3e-3, `shoe: ${h.feet} feet, ${h.moved} of them not on the ball; in the wall ${(1000 * Math.max(0, h.inWall)).toFixed(2)} mm, contact against the pose ${h.off.toExponential(1)} m, nearest place on the sole against a grid of 1 mm: ${(1000 * h.further).toFixed(1)} mm further, ${(1000 * h.nearer).toFixed(1)} mm nearer`);
  const w = shoeWallTest(X.CASES.map((cs) => { const { S, role } = pairOf(X.L, X.prob(...cs), 'balance'); return { S, role }; })); say(w.feet > 100 && !w.missed, `shoe on the real walls: ${w.feet} feet, ${w.stuck} in the wall however they stand, ${w.missed} in the wall (deepest ${(1000 * w.deep).toFixed(1)} mm) although another place on the sole is clear`);
  const d = brokenTest(list); say(!d.missed.length && !d.falseFine && d.wall > 100 && d.joint > 100, `forbidden poses: ${d.poses} poses, ${d.wall} through the wall, ${d.joint} beyond a joint, ${d.missed.length} without a limit > 0, ${d.falseFine} called allowed all the same`);
  if (d.missed.length) console.log(JSON.stringify(d.missed[0]));
  const s = speedTest(list); console.log(`time: ${s.valid.toFixed(3)} ms per allowed pose, ${s.anywhere.toFixed(3)} ms per random pose`);
}
if (typeof process !== 'undefined' && /stanceCostTest/.test(process.argv?.[1] || '')) await main();
