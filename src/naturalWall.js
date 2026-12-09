// Wand "Natuurlijk": een willekeurige wand zoals de allereerste versie van het spel
// (onregelmatig, alle grepen mogen), met een garantie dat het REFERENTIELICHAAM (gemiddelde volwassene, bodies.js)
// van start tot top kan. Een computerklimmer (beta.js) klimt de wand met de spelregels; loopt hij vast, dan wordt daar
// één greep bijgezet en klimt hij verder. Zo komen er alleen grepen bij waar het echt moet.
// De personages zelf worden daarna alleen gemeten, niet geholpen (beslissing gebruiker B4, 2026-12-05: één vaste wand,
// personages verschillen in óf en hoe ze die beklimmen – later RPG-niveau): top ja/nee, waar ze vastlopen, kracht.
import { Climb, pickStart } from './beta.js';
import { TOP_Y } from './holds.js';
import { uniqueBodies, REFERENCE } from './bodies.js';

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

// Maak de wand beklimbaar voor het referentielichaam (grepen bijzetten waar het vastloopt) en meet daarna elk ander
// lichaam op de afgewerkte wand (zonder grepen bij te zetten). reference = null: zoals vroeger, alle lichamen helpen
// (kleinste eerst; bijgezette grepen blijven voor iedereen staan, dus eerder gevonden beta's blijven geldig).
// Per lichaam in het verslag: ok (top), moves, added (bijgezet), stuckY (hoogste hand als het vastloopt, m), minSt
// (laagste verwachte kracht, %); partial = de beste weg tot waar het vastliep (om te meten).
// lazy (audit stap 6, laden): de andere lichamen pas meten als iemand ernaar vraagt (measure(key)); zelfde uitkomst, want meten zet
// geen grepen bij en de zoektocht hangt alleen af van de wand en het lichaam. Het spel vraagt alleen het gekozen personage.
export function makeClimbable(H, start, top, rand, { reference = REFERENCE, bodies = uniqueBodies(), maxFillers = 60, search = {}, lazy = false } = {}) {
  const sorted = reference
    ? [{ keys: [reference.key], body: reference, help: true }, ...bodies.map((b) => ({ ...b, help: false }))]
    : bodies.slice().sort((a, b) => a.body.len.lh - b.body.len.lh).map((b) => ({ ...b, help: true }));
  const starts = {}, betas = {}, partial = {}, report = [];
  let fillers = 0;
  const later = [];
  for (const entry of sorted) {
    if (lazy && !entry.help) later.push(entry);
    else climbOne(entry);
  }
  // lichaam van `key` meten als dat nog niet gebeurde (lazy); measureAll = iedereen
  const measure = (key) => {
    const i = later.findIndex((e) => e.keys.includes(key));
    if (i >= 0) climbOne(later.splice(i, 1)[0]);
  };
  const measureAll = () => { while (later.length) climbOne(later.shift()); };
  return { starts, betas, partial, report, get fillers() { return fillers; }, measure, measureAll };

  function climbOne({ keys, body, help }) {
    const t0 = performance.now();
    let st = pickStart(H, body, start);
    let added = 0;
    if (!st) { report.push({ keys, ok: false, reason: 'geen startpositie', stuckY: 0 }); return; }
    const climb = new Climb(H, body, st, {
      goal: (s) => s[0] === top || s[1] === top,
      progress: progressOn(H),
      poseWeight: 0.5, // liever een comfortabele houding (zoals een echte klimmer)
      ...search,
    });
    let res = climb.run();
    while (help && res !== 'goal' && fillers < maxFillers) {
      // eerst met gewone tussenruimte; lukt dat niet (klein lichaam, volle plek), dan dichter bij elkaar; en als ook dat
      // niets geeft (met het anatomische lichaam zijn sommige standen maar net haalbaar): fijner zoeken rond meer standen
      const sug = climb.suggest(rand) || climb.suggest(rand, { gap: 0.2, tries: 25 }) ||
        climb.suggest(rand, { gap: 0.15, tries: 80, radii: [0.35, 0.5, 0.65, 0.8, 0.92], angles: 24 });
      if (!sug) break;
      H.push({ x: sug.x, y: sug.y, type: sug.tired || rand() < 0.5 ? 'jug' : 'edge', rot: (rand() - 0.5) * 0.5, role: 'filler' });
      fillers++;
      added++;
      res = climb.addHold(H.length - 1) ? 'goal' : climb.run();
    }
    const ok = res === 'goal';
    const beta = ok ? climb.path() : null;
    const path = beta || climb.path(climb.best);
    const b = climb.best.s, stuckY = ok ? null : +Math.max(H[b[0]].y, H[b[1]].y).toFixed(2);
    for (const k of keys) { starts[k] = st; betas[k] = beta; partial[k] = path; }
    report.push({ keys, ok, moves: path.length, added, stuckY, minSt: path.length ? Math.min(100, ...path.map((m) => m[3])) : 100,
      expanded: climb.expanded, ms: Math.round(performance.now() - t0) });
  }
}
