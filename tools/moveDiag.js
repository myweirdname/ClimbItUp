// Diagnose van zetten (stap 5): waar komen de onmogelijke beelden en sprongen tijdens een zet vandaan?
//   const MD = await import('/tools/moveDiag.js'); MD.diag()
// Per beeld van een zet: fase (gewicht verplaatsen / eerste-tweede-laatste derde van het reiken), welk ledemaat
// onmogelijk staat (bewegend of staand), welke gewrichten, sprongen per bot, techniek vóór → na.
import { measure } from './poseAudit.js';

export function diag({ dt = 1 / 30, settle = 0.8, detail = false } = {}) {
  const c = game.climber, key = game.charFile, beta = game.wall.betaFor(key) || game.wall.pathFor(key);
  const still = { x: 0, y: 0 };
  c.reset(game.wall.startFor(key));
  for (let t = 0; t < 1; t += dt) c.update(dt, still);
  let prevQ = null, prevHip = null;
  // sprong = een bot draait in één beeld > 15° én meer dan 2× zoveel als in het beeld ervoor en erna (een piek, geen
  // snelle vloeiende beweging); per bot de draaiing per beeld van de laatste 3 beelden
  let a2 = null, a1 = null, spikes = 0, spikeMax = 0;
  const spikeAt = [];
  const S = { zetten: 0, frames: 0, bad: 0, byLimb: {}, byPhase: { prep: 0, t1: 0, t2: 0, t3: 0 },
    framesPhase: { prep: 0, t1: 0, t2: 0, t3: 0 }, techWissel: { frames: 0, bad: 0 }, zelfde: { frames: 0, bad: 0 },
    pops: { prep: 0, t1: 0, t2: 0, t3: 0 }, popBone: {}, joints: {}, rust: { frames: 0, bad: 0 }, perMove: [] };
  let zetNu = -1;
  const meas = () => {
    const old = prevQ;
    const { m, q } = measure(c, prevQ, prevHip); prevQ = q; prevHip = { pos: m.hipPos, vel: m.hipVel };
    const a0 = old ? q.map((x, i) => x.angleTo(old[i]) * 180 / Math.PI) : null;
    if (a2 && a1 && a0) a1.forEach((x, i) => { if (x > 15 && x > 2 * Math.max(a2[i], a0[i])) { spikes++; spikeMax = Math.max(spikeMax, x); if (spikeAt.length < 12) spikeAt.push(`${zetNu}:${x.toFixed(0)}`); } });
    a2 = a1; a1 = a0;
    return m;
  };
  for (let i = 0; i < beta.length; i++) {
    const [n, h, w] = beta[i];
    const techA = c.stance ? c.stance.tech : '-';
    if (!c.startMove(n, h).ok) break;
    S.zetten++;
    zetNu = i;
    let mvBad = 0, mvF = 0, techB = null, maxPop = 0;
    for (let t = 0; c.limbs[n].move && t < 5; t += dt) {
      const m0 = c.limbs[n].move;
      const ph = !m0 || m0.prep > 0 ? 'prep' : m0.t < 0.33 ? 't1' : m0.t < 0.66 ? 't2' : 't3';
      c.update(dt, still);
      techB = c.stance && c.stance.tech;
      const m = meas();
      S.frames++; mvF++; S.framesPhase[ph]++;
      const imp = m.rom.filter((x) => x[2] === 2);
      if (m.pop > 20) { S.pops[ph]++; S.popBone[m.popBone] = (S.popBone[m.popBone] || 0) + 1; }
      maxPop = Math.max(maxPop, m.pop);
      if (imp.length) {
        S.bad++; mvBad++; S.byPhase[ph]++;
        for (const l of new Set(imp.map((x) => x[0].slice(0, 2)))) {
          const k = l === n ? 'bewegend' : ['lh', 'rh'].includes(l) ? 'staande arm' : ['lf', 'rf'].includes(l) ? 'staand been' : l;
          S.byLimb[k] = (S.byLimb[k] || 0) + 1;
        }
        for (const x of imp) { const k = x[0].replace(/^(lh|rh|lf|rf)\./, ''); S.joints[k] = (S.joints[k] || 0) + 1; }
      }
    }
    const T = techA !== techB ? S.techWissel : S.zelfde;
    T.frames += mvF; T.bad += mvBad;
    if (detail && (mvBad || maxPop > 20)) S.perMove.push(`${i} ${n} ${techA}→${techB} bad ${mvBad}/${mvF} pop ${maxPop.toFixed(0)}`);
    for (let t = 0; t < Math.max(w ?? settle, settle); t += dt) {
      c.update(dt, still);
      const m = meas();
      S.rust.frames++;
      if (m.rom.some((x) => x[2] === 2)) S.rust.bad++;
    }
    if (c.state !== 'climbing') break;
  }
  const pc = (a, b) => +(100 * a / Math.max(b, 1)).toFixed(1);
  S.zetOnmogelijkPct = pc(S.bad, S.frames);
  S.rustOnmogelijkPct = pc(S.rust.bad, S.rust.frames);
  S.verspringPct = pc(Object.values(S.pops).reduce((a, b) => a + b, 0), S.frames);
  S.sprongen = { aantal: spikes, max: Math.round(spikeMax), bij: spikeAt };
  return S;
}

// Stap 5b – waar komt het indraaien van het bekken vandaan? Speelt de beta af en lost elke stand B (bij het begin van een
// zet) opnieuw op met dezelfde invoer, maar zonder kniegeheugen (hist), zonder vorige stand (prev: de 3b-regel "zelfde kant"),
// zonder huidige voetstand (cur), en helemaal vers. Telt per variant hoeveel standen > 15° ingedraaid zijn.
//   const MD = await import('/tools/moveDiag.js'); MD.turnDiag()
export async function turnDiag({ dt = 1 / 30, settle = 0.8 } = {}) {
  const { solveStance } = await import('../src/stance.js');
  const c = game.climber, key = game.charFile, beta = game.wall.betaFor(key) || game.wall.pathFor(key);
  const still = { x: 0, y: 0 }, D = 180 / Math.PI, rows = [];
  c.stanceProbe = (S, st) => {
    if (!S.holds.lf && !S.holds.rf) return;
    const nul = (o) => Object.fromEntries(Object.keys(o || {}).map((k) => [k, null]));
    const v = (S2) => solveStance(c, S2);
    const r = { zo: st, geenHist: v({ ...S, hist: nul(S.hist) }), geenVorige: v({ ...S, prev: null }),
      geenCur: v({ ...S, cur: nul(S.cur) }) };
    r.vers = v({ ...S, hist: nul(S.hist), prev: null, cur: nul(S.cur) });
    rows.push(Object.fromEntries(Object.entries(r).map(([k, x]) => [k, { yaw: x.par[3] * D, cost: x.cost, tech: x.tech }])));
  };
  try {
    c.reset(game.wall.startFor(key));
    for (let t = 0; t < 1; t += dt) c.update(dt, still);
    for (let i = 0; i < beta.length; i++) {
      const [n, h, w] = beta[i];
      if (!c.startMove(n, h).ok) break;
      for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
      for (let t = 0; t < Math.max(w ?? settle, settle); t += dt) c.update(dt, still);
      if (c.state !== 'climbing') break;
    }
  } finally { c.stanceProbe = null; }
  const n = rows.length, pct = (f) => Math.round((100 * rows.filter(f).length) / Math.max(n, 1));
  const turned = (k) => pct((r) => Math.abs(r[k].yaw) > 15.5); // (15° = grens van "frontaal": zie poseAudit)
  // wisselen van kant tussen opeenvolgende ingedraaide standen
  let side = 0, flips = 0;
  for (const r of rows) { const s = Math.abs(r.zo.yaw) > 15.5 ? Math.sign(r.zo.yaw) : 0; if (s) { if (side && s !== side) flips++; side = s; } }
  return { standen: n, keys: c.fix.keys,
    ingedraaid: { zo: turned('zo'), geenHist: turned('geenHist'), geenVorige: turned('geenVorige'), geenCur: turned('geenCur'), vers: turned('vers') },
    // ingedraaid terwijl de verse oplossing frontaal is (= geschiedenis houdt het ingedraaid), en omgekeerd
    plaktIn: pct((r) => Math.abs(r.zo.yaw) > 15.5 && Math.abs(r.vers.yaw) <= 15.5), plaktFrontaal: pct((r) => Math.abs(r.zo.yaw) <= 15.5 && Math.abs(r.vers.yaw) > 15.5),
    gemDraaiing: Math.round(rows.reduce((s, r) => s + Math.abs(r.zo.yaw), 0) / Math.max(n, 1)), wisselKant: flips };
}
