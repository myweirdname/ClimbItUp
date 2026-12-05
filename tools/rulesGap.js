// Kloof regels ↔ lichaam (stap 4 van de analyse, .claude-notities): hoeveel standen laten de spelregels toe (de beta's
// van de computerklimmer op de natuurlijke wand) die het lichaam niet kan aannemen? Per stand lost de houdingsoplosser
// (stance.js, met het gewrichtsmodel) de houding op zoals in het spel, maar vers (zonder vorige stand of kniegeheugen):
// "kan dit lichaam deze stand aannemen?" – los van hoe het er per beeld naartoe beweegt (dat is stap 5). Oordeel met
// violations() op de hoeken van de oplossing: onmogelijk = een gewricht > 5° voorbij uiterst, eigen = voorbij het eigen
// bereik (lenigheid 1 = norm + 5°).
//
// Gebruik (console van het spel):
//   const G = await import('/tools/rulesGap.js');
//   G.gap({ seeds: [1, 7, 9] }).then((r) => window._gap = r)   // ~1 min: niet wachten, daarna window._gap opvragen
import * as THREE from 'three';
import { createWall } from '../src/wall.js';
import { RigClimber } from '../src/rigClimber.js';
import { Climber, contactPoint } from '../src/climber.js';
import { BODIES } from '../src/bodies.js';
import { solveStance } from '../src/stance.js';
import { gripPoint } from '../src/holds.js';

export const ADULTS = ['Megan.glb', 'Sophie.glb', 'ErikaArcher.glb', 'Ninja.glb', 'XBot.glb'];
const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const PAIR = { lh: 'rh', rh: 'lh', lf: 'rf', rf: 'lf' };
const scene = new THREE.Scene();
const rigs = new Map();

// Echte personages (met gewrichtsmodel), los van het spel geladen
export async function rig(file) {
  let r = rigs.get(file);
  if (!r) {
    r = new RigClimber(scene, file);
    await r.loading;
    rigs.set(file, r);
  }
  return r;
}

// Rekenlichaam met de maten uit bodies.js (zoals de wandcontrole)
const rules = new Map();
function ruleBody(file) {
  let c = rules.get(file);
  if (!c) { c = new Climber(new THREE.Scene()); c.setBody(BODIES[file]); rules.set(file, c); }
  return c;
}

// Alle standen van een beta: grepen per ledemaat na elke zet (de startstand meegeteld)
export function stancesOf(start, beta) {
  const cur = { ...start }, out = [{ i: -1, holds: { ...cur } }];
  beta.forEach(([n, hold], i) => { cur[n] = hold; out.push({ i, holds: { ...cur }, limb: n }); });
  return out;
}

// Eén stand: waar zetten de regels het bekken, en wat vindt het lichaam ervan?
export function judge(file, holds, { r, c = ruleBody(file), seed = !!r.fix.planSeed } = {}) {
  const contacts = LIMBS.map((n) => ({ name: n, pos: contactPoint(holds[n], n), hold: holds[n] }));
  const plan = c.plan(contacts);
  const sol = c.solve(contacts, new THREE.Vector3(), plan);
  const hip = sol.p.clone();
  const shared = Object.fromEntries(LIMBS.map((n) => [n, holds[n] === holds[PAIR[n]]]));
  const S = { holds, shared, cur: {}, hist: {}, pathHard: 25, prev: null, hip };
  // anatomische regels (stap 4): de bekkenstand van de planner als vertrekpunt, zoals RigClimber.solveStanceNow
  if (c.rb() && seed) { S.zHint = hip.z; S.planPar = [0, 0, hip.z, sol.p.yaw || 0, 0, 0, 0, 0, 0]; }
  const st = solveStance(r, S);
  const v = r.anat.violations(st.angles);
  const lvl = Math.max(0, ...v.map((x) => x[2]));
  // ook "onmogelijk": het lichaam haalt de greep niet of botst (stance.js fails)
  const fails = st.fails || [];
  // hoge voet = enkel (regels) boven het heupgewricht van de regels
  const high = ['lf', 'rf'].some((n) => gripPoint(holds[n].pos.x, holds[n].pos.y, holds[n].type, false).y > hip.y + c.off(n).y);
  return { lvl, v, fails, high, st, hip, plan };
}

// Kloof over alle standen van de beta's (personages × seeds). Geeft per personage en seed de tellingen en de
// slechtste standen (graden voorbij uiterst), plus het totaal.
export async function gap({ seeds = [1, 7, 9], files = ADULTS, max = Infinity, wallOpts = {}, planSeed = false } = {}) {
  const t0 = performance.now();
  const rows = [], worst = [];
  const tot = { n: 0, onm: 0, eigen: 0, hoog: 0, hoogOnm: 0, faal: 0 };
  for (const seed of seeds) {
    const wall = createWall(scene, { mode: 'natural', seed, ...wallOpts });
    scene.remove(wall.group);
    for (const file of files) {
      const r = await rig(file);
      r.obstacles = wall.holds;
      r.fix.planSeed = planSeed;
      // de beta, of (haalt dit personage de top niet: wand op het referentielichaam afgesteld, B4) de beste weg tot waar
      // het vastliep – ook die standen keurden de regels goed
      const beta = wall.betaFor(file) || (wall.pathFor && wall.pathFor(file));
      if (!beta) { rows.push({ seed, file, fout: 'geen beta' }); continue; }
      const row = { seed, file: file.replace('.glb', ''), n: 0, onm: 0, eigen: 0, hoog: 0, hoogOnm: 0, faal: 0, bij: [], faalBij: [] };
      for (const s of stancesOf(wall.startFor(file), beta).slice(0, max)) {
        const j = judge(file, s.holds, { r });
        row.n++;
        if (j.high) row.hoog++;
        const eigen = j.v.some((x) => x[1] > 5);
        if (eigen) row.eigen++;
        if (j.fails.length) {
          row.faal++;
          if (row.faalBij.length < 6) row.faalBij.push(`${s.i}: ${j.fails.join(', ')}`);
        }
        if (j.lvl === 2) {
          row.onm++;
          if (j.high) row.hoogOnm++;
          if (row.bij.length < 8) row.bij.push(s.i);
          const top = j.v.filter((x) => x[2] === 2).sort((a, b) => b[3] - a[3])[0];
          worst.push({ seed, file: row.file, zet: s.i, hoog: j.high, waarom: `${top[0]} +${Math.round(top[3])}`, tech: j.st.tech, z: +j.st.par[2].toFixed(2) });
        }
      }
      for (const k of Object.keys(tot)) tot[k] += row[k];
      rows.push(row);
    }
  }
  worst.sort((a, b) => parseFloat(b.waarom.split('+')[1]) - parseFloat(a.waarom.split('+')[1]));
  const pct = (a, b) => +(100 * a / Math.max(b, 1)).toFixed(1);
  return {
    totaal: { standen: tot.n, onmogelijk: tot.onm, kloofPct: pct(tot.onm, tot.n), voorbijEigen: tot.eigen, eigenPct: pct(tot.eigen, tot.n),
      hogeVoet: tot.hoog, hogeVoetOnmogelijk: tot.hoogOnm, reiktNietOfBotst: tot.faal, faalPct: pct(tot.faal, tot.n) },
    rows: rows.map((r) => `${r.file} seed ${r.seed}: ${r.onm}/${r.n} onmogelijk (${pct(r.onm, r.n)}%), eigen ${r.eigen}, hoog ${r.hoogOnm}/${r.hoog}, reikt niet/botst ${r.faal}` +
      (r.bij.length ? ` bij ${r.bij.join(',')}` : '') + (r.faalBij.length ? ` | ${r.faalBij.join(' ; ')}` : '')),
    slechtste: worst.slice(0, 12), s: +((performance.now() - t0) / 1000).toFixed(1),
  };
}

// Afspeeltest zoals game.replayBeta (main.js), maar voor elk personage × seed in één pagina: de beta van de
// computerklimmer afspelen met het echte personage (eigen wand per seed). Geeft per combinatie: top gehaald, waar het
// misliep, laagste kracht, grootste afstand pols/enkel ↔ greep (cm). stick = stokpoppetje (Climber).
export async function replayAll({ seeds = [1, 7, 9], files = [...ADULTS, 'stick'], dt = 1 / 30, settle = 1.2, fix = null } = {}) {
  const t0 = performance.now(), out = [];
  for (const seed of seeds) {
    const wall = createWall(scene, { mode: 'natural', seed });
    scene.remove(wall.group);
    for (const file of files) {
      await new Promise((res) => setTimeout(res, 0)); // even de pagina laten ademen (de test zelf loopt synchroon)
      const c = file === 'stick' ? new Climber(scene) : await rig(file);
      if (file === 'stick') c.root.visible = false;
      if (fix && c.fix) Object.assign(c.fix, fix); // (bv. { keys: false } = stap 4)
      c.obstacles = wall.holds;
      const full = wall.betaFor(file), beta = full || (wall.pathFor && wall.pathFor(file));
      const res0 = wall.resultFor && wall.resultFor(file);
      if (!beta) { out.push({ seed, file, ok: false, reason: 'geen beta' }); continue; }
      c.reset(wall.startFor(file));
      const still = { x: 0, y: 0 }, step = (secs) => { for (let t = 0; t < secs; t += dt) c.update(dt, still); };
      step(settle);
      let low = 100, res = null;
      const err = { hand: 0, foot: 0 }, land = { hand: 0, foot: 0 }; // land = 0,4 s na het neerzetten (stap 5)
      if (c.planKeys) c.keyLog = []; // overgangen (sleutelhoudingen, stap 5): tussenhouding A' per zet
      for (let i = 0; i < beta.length && !res; i++) {
        const [n, hold, wait] = beta[i];
        const r = c.startMove(n, hold);
        if (!r.ok) { res = { ok: false, at: i, limb: n, reason: r.reason }; break; }
        for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
        step(0.4);
        if (c.limbError && c.state === 'climbing') for (const m of LIMBS) { const k = m[1] === 'h' ? 'hand' : 'foot'; land[k] = Math.max(land[k], Math.round(c.limbError(m) * 1000) / 10); }
        step(Math.max(0, (wait ?? settle) - 0.4));
        low = Math.min(low, c.stamina);
        if (c.state !== 'climbing') { res = { ok: c.state === 'top', at: i, reason: c.fallReason }; break; }
        if (c.limbError) for (const m of LIMBS) { const k = m[1] === 'h' ? 'hand' : 'foot'; err[k] = Math.max(err[k], Math.round(c.limbError(m) * 100)); }
      }
      res = res || { ok: false, reason: full ? 'beta af, top niet bereikt' : `wand te moeilijk (computerklimmer vast op ${res0?.stuckY} m), weg afgespeeld` };
      // Overgangscontrole (alleen gemeten, B5): kan het lichaam met 3 contacten het gewicht verplaatsen zodat het vrije
      // ledemaat zijn nieuwe greep kan bereiken? A' onmogelijk = een gewricht > 5° voorbij uiterst (violations op de hoeken
      // van de oplossing); extreem = voorbij de norm + 5°; reikt niet = gewricht van het vrije ledemaat > 1 cm verder dan zijn
      // lengte van de nieuwe greep (in A'; het lichaam beweegt tijdens het reiken nog verder naar B)
      let trans = null;
      if (c.keyLog) {
        const ks = c.keyLog.filter((k) => k.A1);
        const lv = ks.map((k) => Math.max(0, ...c.anat.violations(k.A1.angles).map((x) => x[2])));
        trans = { n: ks.length, onmogelijk: lv.filter((x) => x === 2).length, extreem: lv.filter((x) => x === 1).length,
          reiktNiet: ks.filter((k) => k.A1.reachShort > 0.01).length, faalt: ks.filter((k) => k.A1.fails.length).length,
          ms: ks.length ? +Math.max(...c.keyLog.map((k) => k.ms)).toFixed(0) : 0,
          voorbeelden: ks.map((k, j) => [k, lv[j]]).filter(([k, l]) => l === 2 || k.A1.reachShort > 0.01).slice(0, 3)
            .map(([k]) => `${k.free}: ${c.anat.violations(k.A1.angles).filter((x) => x[2] === 2).map((x) => `${x[0]} +${Math.round(x[3])}`).join(', ')}${k.A1.reachShort > 0.01 ? ` reikt ${Math.round(100 * k.A1.reachShort)} cm te kort` : ''}`) };
        c.keyLog = null;
      }
      out.push({ seed, file: file.replace('.glb', ''), ...res, partial: !full, of: beta.length, minStamina: +low.toFixed(1), errCm: err, landCm: land, trans });
    }
  }
  return { s: +((performance.now() - t0) / 1000).toFixed(1), ok: `${out.filter((r) => r.ok).length}/${out.length}`,
    rows: out.map((r) => `${r.file} seed ${r.seed}: ${r.ok ? 'TOP' : 'NIET ' + (r.reason || '')}${r.at !== undefined && !r.ok ? ` (zet ${r.at} ${r.limb || ''})` : ''}, ${r.of} zetten, kracht ≥ ${r.minStamina}%, hand ${r.errCm?.hand} cm, voet ${r.errCm?.foot} cm, 0,4 s na neerzetten hand ${r.landCm?.hand} / voet ${r.landCm?.foot} cm`),
    overgang: out.filter((r) => r.trans).map((r) => ({ wie: `${r.file} ${r.seed}`, ...r.trans })) };
}

// Hoge voeten in ALLE beelden van de afspeeltest: hoe vaak staat de enkel boven het heupgewricht, en hoe vaak met een
// vrij gestrekt been (knie < 90° gebogen = "karatetrap")? mode: 'anat' | 'oud' (spelregels, ook voor de wandcontrole).
export async function highFeet({ seeds = [1, 7, 9], files = ['Megan.glb', 'Sophie.glb', 'Ninja.glb', 'XBot.glb'], mode = 'anat', dt = 1 / 30, settle = 1.2 } = {}) {
  const { RULES } = await import('../src/climber.js');
  const old = RULES.body;
  RULES.body = mode;
  const tot = { beelden: 0, boven: 0, karate: 0, max: 0, waar: [] };
  const wp = (b) => b.getWorldPosition(new THREE.Vector3());
  try {
    for (const seed of seeds) {
      const wall = createWall(scene, { mode: 'natural', seed });
      scene.remove(wall.group);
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
            tot.beelden++;
            const H = wp(c.B[n][0]), K = wp(c.B[n][1]), A = wp(c.B[n][2]);
            const above = A.y - H.y;
            if (above <= 0) continue;
            tot.boven++;
            const knee = K.clone().sub(H).normalize().angleTo(A.clone().sub(K).normalize()) * 180 / Math.PI;
            if (knee < 90) { tot.karate++; if (tot.waar.length < 10) tot.waar.push(`${file.replace('.glb', '')} s${seed} zet ${i} ${n} +${Math.round(above * 100)} cm knie ${Math.round(knee)}°`); }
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
    }
  } finally { RULES.body = old; }
  return { mode, beelden: tot.beelden, enkelBovenHeupPct: +(100 * tot.boven / tot.beelden).toFixed(2), karatetrap: tot.karate, maxCm: Math.round(tot.max * 100), waar: tot.waar };
}
