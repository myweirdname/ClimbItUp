// Wall "Natural": a random wall like the very first version of the game
// (irregular, all holds allowed), with a guarantee that the REFERENCE BODY (average adult, bodies.js)
// can get from start to top. A computer climber (beta.js) climbs the wall with the game rules; if it gets stuck,
// one hold is added there and it climbs on. So holds are only added where really needed.
// The characters themselves are only measured afterwards, not helped (decision B4, 2026-12-05: one fixed wall,
// characters differ in whether and how they climb it – later an RPG level): top yes/no, where they get stuck, stamina.
import { Climb, pickStart } from './beta.js';
import { TOP_Y } from './holds.js';
import { uniqueBodies, REFERENCE } from './bodies.js';

// Exactly the same holds (and order of random numbers) as the first version of wall.js,
// so that seed 7 gives precisely the very first wall.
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

// Progress on a free wall: mainly the hands high; the feet follow. (Rewarding feet heavily
// gives a climber that squats all the time, with hands and feet close together.)
const progressOn = (H) => (s) => {
  const a = H[s[0]].y, b = H[s[1]].y, c = H[s[2]].y, d = H[s[3]].y;
  return Math.max(a, b) + 0.8 * Math.min(a, b) + 0.25 * Math.min(c, d) + 0.1 * Math.max(c, d);
};

// Make the wall climbable for the reference body (add holds where it gets stuck) and then measure every other
// body on the finished wall (without adding holds). reference = null: as before, help all bodies
// (smallest first; added holds stay for everyone, so betas found earlier remain valid).
// Per body in the report: ok (top), moves, added (holds added), stuckY (highest hand if it gets stuck, m), minSt
// (lowest expected stamina, %); partial = the best way up to where it got stuck (for measuring).
// lazy (audit step 6, loading): measure the other bodies only when someone asks for them (measure(key)); same result, because measuring adds
// no holds and the search depends only on the wall and the body. The game only asks for the chosen character.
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
  // measure the body of `key` if that has not happened yet (lazy); measureAll = everyone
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
    if (!st) { report.push({ keys, ok: false, reason: 'no starting position', stuckY: 0 }); return; }
    const climb = new Climb(H, body, st, {
      goal: (s) => s[0] === top || s[1] === top,
      progress: progressOn(H),
      poseWeight: 0.5, // preferably a comfortable pose (like a real climber)
      // measuring only (help = false): no "stuck after so many steps without progress", search until the top or until there is nothing left
      // to try (or the budget is used up). A false "stuck" would say the body cannot do it, while the search
      // just takes longer (X Bot s7: 515 steps without progress). Adding holds (help): as before, the wall stays the same.
      ...(help ? {} : { patience: Infinity }),
      ...search,
    });
    let res = climb.run();
    while (help && res !== 'goal' && fillers < maxFillers) {
      // first with normal spacing; if that fails (small body, crowded spot), closer together; and if that also
      // gives nothing (with the anatomical body some poses are only just feasible): search finer around more poses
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
