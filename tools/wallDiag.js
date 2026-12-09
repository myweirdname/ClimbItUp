// Diagnose "niets door de wand": waar en waarom gaat een lichaamsdeel door de wand (> TOUCH), en hoe vaak grijpt het vangnet in.
//   const WD = await import('/tools/wallDiag.js');
//   const r = await WD.diag('ErikaArcher.glb', 7)   // per zet: welk deel, welk ledemaat (vrij/staand), fase, techniek, plan
// Speelt exact zoals regress.playOne / collDiag.diag (personage los geladen, eigen wand per seed).
import { wp, bodySegments } from '../src/rig.js';
import { wall, TOUCH } from '../src/wallShape.js';
import * as RG from './rulesGap.js';
import { wallFor } from './collDiag.js';
import { contactsOf, contactPoint } from '../src/rules.js';

const DT = 1 / 30, SETTLE = 0.8;
const LIMB_OF = { dij: 'leg', scheen: 'leg', voet: 'leg', bovenarm: 'arm', onderarm: 'arm' };

// diepste wanddiepte per ledemaat in dit beeld: { lf, rf, lh, rh, romp }
function depths(c) {
  const out = { lf: 0, rf: 0, lh: 0, rh: 0, romp: 0 }, part = {};
  const segs = bodySegments(c.B);
  // bodySegments: romp, borst, hoofd, dan per arm (bovenarm, onderarm), per been (dij, scheen, voet)
  const owner = [null, null, null, 'lh', 'lh', 'rh', 'rh', 'lf', 'lf', 'lf', 'rf', 'rf', 'rf'];
  segs.forEach(([name, a, b, r], i) => {
    const d = wall.depth(a, b, r), k = owner[i] || 'romp';
    if (d > out[k]) { out[k] = d; part[k] = name; }
  });
  return { out, part };
}

export async function diag(file = 'ErikaArcher.glb', seed = 7, { climber = null, maxMoves = Infinity } = {}) {
  const w = wallFor(seed);
  const c = climber || await RG.rig(file);
  c.obstacles = w.holds;
  const beta = w.betaFor(file) || w.pathFor(file), still = { x: 0, y: 0 };
  const per = [], tot = { rust: { beelden: 0, erdoor: 0, vangnet: 0 }, zet: { beelden: 0, erdoor: 0, vangnet: 0 } };
  let cur = null;
  const step = (phase) => {
    c.update(DT, still);
    const { out, part } = depths(c), T = tot[phase];
    T.beelden++;
    if (c.safetyNow) T.vangnet++;
    const bad = Object.entries(out).filter(([, d]) => d > TOUCH);
    if (bad.length) T.erdoor++;
    if (!cur) return;
    if (c.safetyNow) cur.vangnet[phase]++;
    for (const [k, d] of bad) {
      const role = k === 'romp' ? 'romp' : k === cur.limb ? 'vrij' : 'staand';
      const key = `${phase} ${k}(${role}) ${part[k]}`;
      cur.erdoor[key] = (cur.erdoor[key] || 0) + 1;
      cur.maxCm = Math.max(cur.maxCm, +(100 * (d - TOUCH)).toFixed(1));
    }
  };
  c.reset(w.startFor(file));
  for (let t = 0; t < 1; t += DT) step('rust');
  for (let i = 0; i < Math.min(beta.length, maxMoves); i++) {
    const [limb, hold, wait] = beta[i];
    const tv = c.stance ? c.stance.tech : '-';
    // overgangscontrole van de regels (alleen gemeten): zou rules.transition deze zet weigeren?
    const before = contactsOf(c.limbs), after = [...before.filter((x) => x.name !== limb), { name: limb, pos: contactPoint(hold, limb), hold }];
    const tr = c.rules.transition(before, after, limb);
    const ok = c.startMove(limb, hold);
    if (!ok.ok) { per.push({ zet: i, limb, geweigerd: ok.reason }); break; }
    cur = { zet: i, limb, tech: '', erdoor: {}, maxCm: 0, vangnet: { rust: 0, zet: 0 }, regels: tr.ok ? '' : `${tr.limb}@${tr.at}` };
    per.push(cur);
    for (let t = 0; c.limbs[limb].move && t < 5; t += DT) { step('zet'); if (!cur.kp && c.keyPlan && c.keyPlan.m === c.limbs[limb].move) cur.kp = c.keyPlan; }
    cur.tech = `${tv}→${c.stance ? c.stance.tech : '-'}`;
    cur.lean = c.keyPlan && c.keyPlan.lean ? JSON.stringify(c.keyPlan.lean) : '';
    // plan van deze zet (de eerste nieuwe stand na startMove): cm dat het nog door de wand gaat (vóór het vangnet), vóór de extra
    // pogingen (techniek houden / voet pivoteren), wat geholpen heeft, welk ledemaat
    const kp = cur.kp;
    cur.miss = kp ? kp.wallMiss || 0 : 0;
    cur.miss0 = kp ? kp.wallMiss0 ?? kp.wallMiss ?? 0 : 0;
    cur.fix = kp && kp.wallFix || '';
    cur.leg = kp && kp.wallLeg || '';
    delete cur.kp;
    for (let t = 0; t < Math.max(wait ?? SETTLE, SETTLE); t += DT) step('rust');
    if (c.state !== 'climbing') break;
  }
  const bad = per.filter((p) => p.geweigerd || p.miss || p.miss0 || p.regels || Object.keys(p.erdoor || {}).length || p.vangnet?.rust || p.vangnet?.zet);
  // regels (overgangscontrole) tegenover het lichaam (plan na alle pogingen gaat nog > 0 cm door de wand)
  const zs = per.filter((p) => !p.geweigerd);
  const conf = { beide: 0, alleenRegels: 0, alleenLichaam: 0, geen: 0 };
  for (const p of zs) conf[p.regels ? (p.miss ? 'beide' : 'alleenRegels') : p.miss ? 'alleenLichaam' : 'geen']++;
  return { file, seed, tot, zetten: per.length, slecht: bad, conf, c };
}
