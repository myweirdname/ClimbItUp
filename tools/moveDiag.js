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
