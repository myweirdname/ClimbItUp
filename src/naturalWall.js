// Wand "Natuurlijk": een willekeurige wand zoals de allereerste versie van het spel
// (onregelmatig, alle grepen mogen), met een garantie dat élk personage van start tot top kan.
// Een computerklimmer (beta.js) klimt de wand met de spelregels; loopt hij vast, dan wordt daar
// één greep bijgezet en klimt hij verder. Zo komen er alleen grepen bij waar het echt moet.
import { Climb, pickStart } from './beta.js';
import { TOP_Y } from './holds.js';
import { uniqueBodies } from './bodies.js';

// Exact dezelfde grepen (en volgorde van toevalsgetallen) als de eerste versie van wall.js,
// zodat seed 7 precies de allereerste wand geeft.
export function naturalLayout(rand) {
  const holds = [];
  const add = (x, y, type, role) => {
    holds.push({ x, y, type, role, rot: type === 'top' ? 0 : (rand() - 0.5) * 0.5 });
    return holds.length - 1;
  };
  const start = {
    lh: add(-0.22, 1.85, 'jug', 'start'),
    rh: add(0.22, 1.85, 'jug', 'start'),
    lf: add(-0.2, 0.32, 'edge', 'start'),
    rf: add(0.2, 0.32, 'edge', 'start'),
  };
  const top = add(0, TOP_Y, 'top', 'top');
  const tooClose = (x, y) => holds.some((h) => Math.hypot(h.x - x, h.y - y) < 0.38);
  for (let y = 0.6; y < TOP_Y - 0.2; y += 0.32 + rand() * 0.08) {
    const count = 2 + (rand() < 0.5 ? 1 : 0);
    for (let k = 0; k < count; k++) {
      for (let tries = 0; tries < 20; tries++) {
        const x = (rand() * 2 - 1) * 1.7;
        const yy = y + (rand() - 0.5) * 0.1;
        if (tooClose(x, yy)) continue;
        const f = y / TOP_Y;
        const w = { jug: 0.55 - 0.35 * f, edge: 0.3, crimp: 0.08 + 0.25 * f, sloper: 0.07 + 0.08 * f };
        let r = rand() * (w.jug + w.edge + w.crimp + w.sloper);
        let type = 'jug';
        for (const t of ['jug', 'edge', 'crimp', 'sloper']) {
          if ((r -= w[t]) <= 0) { type = t; break; }
        }
        add(x, yy, type, 'wall');
        break;
      }
    }
  }
  return { holds, start, top };
}

// Vooruitgang op een vrije wand: vooral de handen hoog; de voeten volgen. (Voeten zwaar belonen
// maakt een klimmer die constant gehurkt zit, met handen en voeten vlak bij elkaar.)
const progressOn = (H) => (s) => {
  const a = H[s[0]].y, b = H[s[1]].y, c = H[s[2]].y, d = H[s[3]].y;
  return Math.max(a, b) + 0.8 * Math.min(a, b) + 0.25 * Math.min(c, d) + 0.1 * Math.max(c, d);
};

// Maak de wand beklimbaar voor alle lichamen (kleinste eerst: wat zij kunnen, helpt de rest al).
// Bijgezette grepen blijven voor iedereen staan, dus eerder gevonden beta's blijven geldig.
export function makeClimbable(H, start, top, rand, { bodies = uniqueBodies(), maxFillers = 60, search = {} } = {}) {
  const sorted = bodies.slice().sort((a, b) => a.body.len.lh - b.body.len.lh);
  const starts = {}, betas = {}, report = [];
  let fillers = 0;
  for (const { keys, body } of sorted) {
    const t0 = performance.now();
    let st = pickStart(H, body, start);
    let added = 0;
    if (!st) { report.push({ keys, ok: false, reason: 'geen startpositie' }); continue; }
    const climb = new Climb(H, body, st, {
      goal: (s) => s[0] === top || s[1] === top,
      progress: progressOn(H),
      poseWeight: 0.5, // liever een comfortabele houding (zoals een echte klimmer)
      ...search,
    });
    let res = climb.run();
    while (res !== 'goal' && fillers < maxFillers) {
      // eerst met gewone tussenruimte; lukt dat niet (klein lichaam, volle plek), dan dichter bij elkaar
      const sug = climb.suggest(rand) || climb.suggest(rand, { gap: 0.2, tries: 25 });
      if (!sug) break;
      H.push({ x: sug.x, y: sug.y, type: sug.tired || rand() < 0.5 ? 'jug' : 'edge', rot: (rand() - 0.5) * 0.5, role: 'filler' });
      fillers++;
      added++;
      res = climb.addHold(H.length - 1) ? 'goal' : climb.run();
    }
    const ok = res === 'goal';
    const beta = ok ? climb.path() : null;
    for (const k of keys) { starts[k] = st; betas[k] = beta; }
    report.push({ keys, ok, moves: beta ? beta.length : 0, added, expanded: climb.expanded, ms: Math.round(performance.now() - t0) });
  }
  return { starts, betas, fillers, report };
}
