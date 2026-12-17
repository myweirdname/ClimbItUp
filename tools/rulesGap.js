// Gap rules ↔ body (step 4 of the analysis, .claude notes): how many stances do the game rules allow (the betas
// of the computer climber on the natural wall) that the body cannot take? Per stance the pose solver
// (stance.js, with the joint model) solves the pose as in the game, but fresh (without previous stance or knee memory):
// "can this body take this stance?" – independent of how it moves there per frame (that is step 5). Verdict with
// violations() on the angles of the solution: impossible = a joint > 5° beyond extreme, own = beyond the own
// range (flexibility 1 = norm + 5°).
//
// Usage (console of the game):
//   const G = await import('/tools/rulesGap.js');
//   G.gap({ seeds: [1, 7, 9] }).then((r) => window._gap = r)   // ~1 min: do not wait, then query window._gap
import * as THREE from 'three';
import { createWall } from '../src/wall.js';
import { RigClimber } from '../src/rigClimber.js';
import { Rules, contactPoint } from '../src/rules.js';
import { StickClimber } from '../src/stickClimber.js';
import { BODIES } from '../src/bodies.js';
import { solveStance } from '../src/stance.js';
import { gripPoint } from '../src/holds.js';
import { PAIR } from '../src/util.js';

export const ADULTS = ['Megan.glb', 'Sophie.glb', 'ErikaArcher.glb', 'Ninja.glb', 'XBot.glb'];
const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const scene = new THREE.Scene();
const rigs = new Map();

// Real characters (with joint model), loaded independently of the game
export async function rig(file) {
  let r = rigs.get(file);
  if (!r) {
    r = new RigClimber(scene, file);
    await r.loading;
    rigs.set(file, r);
  }
  return r;
}

// Compute body with the measurements from bodies.js (like the wall check)
const rules = new Map();
function ruleBody(file) {
  let c = rules.get(file);
  if (!c) { c = new Rules(BODIES[file]); rules.set(file, c); }
  return c;
}

// All stances of a beta: holds per limb after every move (the start stance included)
export function stancesOf(start, beta) {
  const cur = { ...start }, out = [{ i: -1, holds: { ...cur } }];
  beta.forEach(([n, hold], i) => { cur[n] = hold; out.push({ i, holds: { ...cur }, limb: n }); });
  return out;
}

// One stance: where do the rules put the pelvis, and what does the body think of it?
export function judge(file, holds, { r, c = ruleBody(file) } = {}) {
  const contacts = LIMBS.map((n) => ({ name: n, pos: contactPoint(holds[n], n), hold: holds[n] }));
  const plan = c.plan(contacts);
  const sol = c.solve(contacts, new THREE.Vector3(), plan);
  const hip = sol.p.clone();
  const shared = Object.fromEntries(LIMBS.map((n) => [n, holds[n] === holds[PAIR[n]]]));
  const S = { holds, shared, cur: {}, hist: {}, pathHard: 25, prev: null, hip };
  const st = solveStance(r, S);
  const v = r.anat.violations(st.angles);
  const lvl = Math.max(0, ...v.map((x) => x[2]));
  // also "impossible": the body does not reach the hold or collides (stance.js fails)
  const fails = st.fails || [];
  // high foot = ankle (rules) above the hip joint of the rules
  const high = ['lf', 'rf'].some((n) => gripPoint(holds[n].pos.x, holds[n].pos.y, holds[n].type, false).y > hip.y + c.off(n).y);
  return { lvl, v, fails, high, st, hip, plan };
}

// Gap over all stances of the betas (characters × seeds). Returns per character and seed the counts and the
// worst stances (degrees beyond extreme), plus the total.
export async function gap({ seeds = [1, 7, 9], files = ADULTS, max = Infinity, wallOpts = {} } = {}) {
  const t0 = performance.now();
  const rows = [], worst = [];
  const tot = { n: 0, impCount: 0, ownRange: 0, highCount: 0, highImp: 0, failCount: 0 };
  for (const seed of seeds) {
    const wall = createWall(scene, { mode: 'natural', seed, ...wallOpts });
    scene.remove(wall.group);
    try {
      for (const file of files) {
        const r = await rig(file);
        r.obstacles = wall.holds;
        // the beta, or (if this character does not reach the top: wall tuned to the reference body, B4) the best way up to where
        // it got stuck – the rules approved those stances too
        const beta = wall.betaFor(file) || (wall.pathFor && wall.pathFor(file));
        if (!beta) { rows.push({ seed, file, errorMsg: 'no beta' }); continue; }
        const row = { seed, file: file.replace('.glb', ''), n: 0, impCount: 0, ownRange: 0, highCount: 0, highImp: 0, failCount: 0, atWhere: [], failAt: [] };
        for (const s of stancesOf(wall.startFor(file), beta).slice(0, max)) {
          const j = judge(file, s.holds, { r });
          row.n++;
          if (j.high) row.highCount++;
          const ownRange = j.v.some((x) => x[1] > 5);
          if (ownRange) row.ownRange++;
          if (j.fails.length) {
            row.failCount++;
            if (row.failAt.length < 6) row.failAt.push(`${s.i}: ${j.fails.join(', ')}`);
          }
          if (j.lvl === 2) {
            row.impCount++;
            if (j.high) row.highImp++;
            if (row.atWhere.length < 8) row.atWhere.push(s.i);
            const top = j.v.filter((x) => x[2] === 2).sort((a, b) => b[3] - a[3])[0];
            worst.push({ seed, file: row.file, move: s.i, highCount: j.high, whyText: `${top[0]} +${Math.round(top[3])}`, tech: j.st.tech, z: +j.st.par[2].toFixed(2) });
          }
        }
        for (const k of Object.keys(tot)) tot[k] += row[k];
        rows.push(row);
      }
    } finally {
      wall.dispose();
    }
  }
  worst.sort((a, b) => parseFloat(b.whyText.split('+')[1]) - parseFloat(a.whyText.split('+')[1]));
  const pct = (a, b) => +(100 * a / Math.max(b, 1)).toFixed(1);
  return {
    total: { stanceStats: tot.n, impossible: tot.impCount, gapPct: pct(tot.impCount, tot.n), beyondOwnCount: tot.ownRange, ownPct: pct(tot.ownRange, tot.n),
      highFoot: tot.highCount, highFootImpossible: tot.highImp, cantReachOrCollides: tot.failCount, failPct: pct(tot.failCount, tot.n) },
    rows: rows.map((r) => `${r.file} seed ${r.seed}: ${r.impCount}/${r.n} impossible (${pct(r.impCount, r.n)}%), own ${r.ownRange}, high ${r.highImp}/${r.highCount}, cannot reach/collides ${r.failCount}` +
      (r.atWhere.length ? ` at ${r.atWhere.join(',')}` : '') + (r.failAt.length ? ` | ${r.failAt.join(' ; ')}` : '')),
    worstMoments: worst.slice(0, 12), s: +((performance.now() - t0) / 1000).toFixed(1),
  };
}

// Playback test like game.replayBeta (main.js), but for every character × seed in one page: play the computer climber's
// beta with the real character (own wall per seed). Returns per combination: top reached, where it went
// wrong, lowest stamina, largest distance wrist/ankle ↔ hold (cm). stick = stick figure (StickClimber).
export async function replayAll({ seeds = [1, 7, 9], files = [...ADULTS, 'stick'], dt = 1 / 30, settle = 1.2, fix = null } = {}) {
  const t0 = performance.now(), out = [];
  for (const seed of seeds) {
    const wall = createWall(scene, { mode: 'natural', seed });
    scene.remove(wall.group);
    try {
      for (const file of files) {
        await new Promise((res) => setTimeout(res, 0)); // let the page breathe for a moment (the test itself runs synchronously)
        const c = file === 'stick' ? new StickClimber(scene) : await rig(file);
        if (file === 'stick') c.root.visible = false;
        if (fix && c.fix) Object.assign(c.fix, fix); // (e.g. { look: false })
        c.obstacles = wall.holds;
        const full = wall.betaFor(file), beta = full || (wall.pathFor && wall.pathFor(file));
        const res0 = wall.resultFor && wall.resultFor(file);
        if (!beta) { out.push({ seed, file, ok: false, reason: 'no beta' }); continue; }
        c.reset(wall.startFor(file));
        const still = { x: 0, y: 0 }, step = (secs) => { for (let t = 0; t < secs; t += dt) c.update(dt, still); };
        step(settle);
        let low = 100, res = null;
        const err = { hand: 0, foot: 0 }, landed = { hand: 0, foot: 0 }; // landed = 0.4 s after setting down (step 5)
        if (c.planKeys) c.keyLog = []; // transitions (key poses, step 5): intermediate pose A' per move
        for (let i = 0; i < beta.length && !res; i++) {
          const [n, hold, wait] = beta[i];
          const r = c.startMove(n, hold);
          if (!r.ok) { res = { ok: false, at: i, limb: n, reason: r.reason }; break; }
          for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
          step(0.4);
          if (c.limbError && c.state === 'climbing') for (const m of LIMBS) { const k = m[1] === 'h' ? 'hand' : 'foot'; landed[k] = Math.max(landed[k], Math.round(c.limbError(m) * 1000) / 10); }
          step(Math.max(0, (wait ?? settle) - 0.4));
          low = Math.min(low, c.stamina);
          if (c.state !== 'climbing') { res = { ok: c.state === 'top', at: i, reason: c.fallReason }; break; }
          if (c.limbError) for (const m of LIMBS) { const k = m[1] === 'h' ? 'hand' : 'foot'; err[k] = Math.max(err[k], Math.round(c.limbError(m) * 100)); }
        }
        res = res || { ok: false, reason: full ? 'beta finished, top not reached' : `wall too hard (computer climber stuck at ${res0?.stuckY} m), path played` };
        // Transition check (measured only, B5): can the body shift its weight with 3 contacts so that the free
        // limb can reach its new hold? A' impossible = a joint > 5° beyond extreme (violations on the angles
        // of the solution); extreme = beyond the norm + 5°; does not reach = joint of the free limb > 1 cm further than its
        // length from the new hold (in A'; the body still moves on towards B while reaching)
        let trans = null;
        if (c.keyLog) {
          const ks = c.keyLog.filter((k) => k.A1);
          const lv = ks.map((k) => Math.max(0, ...c.anat.violations(k.A1.angles).map((x) => x[2])));
          trans = { n: ks.length, impossible: lv.filter((x) => x === 2).length, extreme: lv.filter((x) => x === 1).length,
            cantReach: ks.filter((k) => k.A1.reachShort > 0.01).length, failing: ks.filter((k) => k.A1.fails.length).length,
            ms: ks.length ? +Math.max(...c.keyLog.map((k) => k.ms)).toFixed(0) : 0,
            examples: ks.map((k, j) => [k, lv[j]]).filter(([k, l]) => l === 2 || k.A1.reachShort > 0.01).slice(0, 3)
              .map(([k]) => `${k.free}: ${c.anat.violations(k.A1.angles).filter((x) => x[2] === 2).map((x) => `${x[0]} +${Math.round(x[3])}`).join(', ')}${k.A1.reachShort > 0.01 ? ` reach ${Math.round(100 * k.A1.reachShort)} cm too short` : ''}`) };
          c.keyLog = null;
        }
        out.push({ seed, file: file.replace('.glb', ''), ...res, partial: !full, of: beta.length, minStamina: +low.toFixed(1), errCm: err, landCm: landed, trans });
      }
    } finally {
      wall.dispose();
    }
  }
  return { s: +((performance.now() - t0) / 1000).toFixed(1), ok: `${out.filter((r) => r.ok).length}/${out.length}`,
    rows: out.map((r) => `${r.file} seed ${r.seed}: ${r.ok ? 'TOP' : 'NOT ' + (r.reason || '')}${r.at !== undefined && !r.ok ? ` (move ${r.at} ${r.limb || ''})` : ''}, ${r.of} moves, stamina ≥ ${r.minStamina}%, hand ${r.errCm?.hand} cm, foot ${r.errCm?.foot} cm, 0.4 s after placing hand ${r.landCm?.hand} / foot ${r.landCm?.foot} cm`),
    transitionKey: out.filter((r) => r.trans).map((r) => ({ whoName: `${r.file} ${r.seed}`, ...r.trans })) };
}

// High feet in ALL frames of the playback test: how often is the ankle above the hip joint, and how often with a
// fairly straight leg (knee bent < 90° = "karate kick")? (The comparison with the old game rules, mode 'oud', no longer
// exists: those rules are gone since the cleanup of 2026-12-08; the numbers are in the project notes.)
export async function highFeet({ seeds = [1, 7, 9], files = ['Megan.glb', 'Sophie.glb', 'Ninja.glb', 'XBot.glb'], dt = 1 / 30, settle = 1.2 } = {}) {
  const tot = { frameCount: 0, top: 0, karate: 0, max: 0, whereList: [] };
  const wp = (b) => b.getWorldPosition(new THREE.Vector3());
  for (const seed of seeds) {
    const wall = createWall(scene, { mode: 'natural', seed });
    scene.remove(wall.group);
    try {
      for (const file of files) {
        await new Promise((res) => setTimeout(res, 0));
        const c = await rig(file);
        c.obstacles = wall.holds;
        const beta = wall.betaFor(file) || wall.pathFor(file);
        c.reset(wall.startFor(file));
        const still = { x: 0, y: 0 };
        const frame = (i) => {
          c.update(dt, still);
          for (const n of ['lf', 'rf']) {
            if (!c.limbs[n].hold && !c.limbs[n].move) continue;
            tot.frameCount++;
            const H = wp(c.B[n][0]), K = wp(c.B[n][1]), A = wp(c.B[n][2]);
            const above = A.y - H.y;
            if (above <= 0) continue;
            tot.top++;
            const knee = K.clone().sub(H).normalize().angleTo(A.clone().sub(K).normalize()) * 180 / Math.PI;
            if (knee < 90) { tot.karate++; if (tot.whereList.length < 10) tot.whereList.push(`${file.replace('.glb', '')} s${seed} move ${i} ${n} +${Math.round(above * 100)} cm knee ${Math.round(knee)}°`); }
            if (above > tot.max) tot.max = above;
          }
        };
        for (let t = 0; t < settle; t += dt) frame(-1);
        for (let i = 0; i < beta.length; i++) {
          const [n, hold, wait] = beta[i];
          if (!c.startMove(n, hold).ok) break;
          for (let t = 0; c.limbs[n].move && t < 5; t += dt) frame(i);
          for (let t = 0; t < (wait ?? settle); t += dt) frame(i);
          if (c.state !== 'climbing') break;
        }
      }
    } finally {
      wall.dispose();
    }
  }
  return { frameCount: tot.frameCount, ankleAboveHipPct: +(100 * tot.top / tot.frameCount).toFixed(2), karateKick: tot.karate, maxCm: Math.round(tot.max * 100), whereList: tot.whereList };
}
