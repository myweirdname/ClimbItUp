// Step 1, part 2: where the new body (plannedClimber.js) gets its stances and moves from. Now: the sets computed beforehand by tools/planHall.js, one file per problem and variant
// (src/hall/moves/<problem>.<variant>.json).
//
//   moves = await loadMoves(['vert-1'], 'measured')
//   moves.start(on)               → rest stance on these holds, or null. on = { lh, rh, lf, rf }: hold ids (null = free)
//   moves.get(rest, limb, hold)   → what is known about this move from this rest stance, at once; null = nothing (not computed)
//   moves.request                 request(rest, limb, hold) → Promise of the same answer. With it an unknown move makes the climber think: loadMoves(…, { free: true }) computes it in the
//                                 background (freeMoves.js). Without it an unknown move is refused.
//
//   rest   = { key, on, ok, v: [17], cost, … }                   key = situationKey: cost version, variant, body, wall, holds
//   answer = { ok: true, limb, from, to, keyR, keyG, path: { C, spans, more }, frames, time: [s], end: rest }    end = the rest stance after it, exactly where the path ends
//          | { ok: false, why: 'stance' | 'path' | 'loose limb', blocked }
//   A move only counts from exactly the stance it was computed for: its path starts there.
//   version (of a rest and an answer) = the cost version it was computed with, undefined = the one of now. A set of an older cost still plays: wall, holds, body and variant have to be
//   the same, the cost only says how good a stance is. That an old stance is also ALLOWED by the cost of now is a test (tools/plannedTest.js, stillAllowed), not a rule of the game.
export const moveName = (rest, limb, hold) => `${rest.key}#${rest.v.join()}#${limb}#${hold}`;

export class SavedMoves {
  constructor(sets, passive) {
    this.passive = passive; this.version = sets[0]?.version; this.rests = new Map(); this.moves = new Map(); this.request = null;
    for (const s of sets) for (const [k, r] of s.rests.entries()) {
      r.version = s.version; if (!r.ok) continue;
      if (!this.rests.has(r.key)) this.rests.set(r.key, r);
      const m = s.moves[k]; if (!m || m.ok === null) continue; // (not computed yet)
      const { ok, why, blocked, limb, from, to, keyR, keyG, C, spans, more, time } = m;
      this.moves.set(moveName(r, limb, to), ok ? { ok, version: s.version, limb, from, to, keyR, keyG, path: { C, spans, more }, frames: s.frames, time, end: s.rests[k + 1] } : { ok: false, why, blocked });
    }
  }
  // belongs(rest): made for this wall, body and stance frame. The same holds can have a stance of another frame too (climbed to from another problem): that one is no start here
  start(on, belongs = null) { let other = null; for (const r of this.rests.values()) if (Object.keys(on).every((n) => r.on[n] === on[n])) { if (!belongs || belongs(r)) return r; other ||= r; } return other; }
  get(rest, limb, hold) { return this.moves.get(moveName(rest, limb, hold)) || null; }
}

// free: also compute what is not in the sets; options = those of FreeMoves (workers, look)
export async function loadMoves(problems, passive, { free = false, ...options } = {}) {
  const sets = await Promise.all(problems.map(async (id) => {
    const r = await fetch(new URL(`./hall/moves/${id}.${passive}.json`, import.meta.url), { cache: 'no-cache' }); return r.ok ? r.json() : null;
  }));
  if (!free) return new SavedMoves(sets.filter(Boolean), passive);
  const { FreeMoves } = await import('./freeMoves.js'); return new FreeMoves(sets.filter(Boolean), passive, options);
}
