// Step 1, part 2: where the new body (plannedClimber.js) gets its stances and moves from. Now: the sets computed beforehand by tools/planHall.js, one file per problem and variant
// (src/hall/moves/<problem>.<variant>.json).
//
//   moves = await loadMoves(['vert-1'], 'measured')
//   moves.start(on)               → rest stance on these holds, or null. on = { lh, rh, lf, rf }: hold ids (null = free)
//   moves.get(rest, limb, hold)   → what is known about this move from this rest stance, at once; null = nothing (not computed)
//   moves.request                 the place for the stance service (stanceService.js): request(rest, limb, hold) → Promise of the same answer. With it an unknown move makes the
//                                 climber think; without it (now) an unknown move is refused.
//
//   rest   = { key, on, ok, v: [17], cost, … }                   key = situationKey: cost version, variant, body, wall, holds
//   answer = { ok: true, limb, from, to, keyR, keyG, path: { C, spans }, frames, time: [s], end: rest }    end = the rest stance after it, exactly where the path ends
//          | { ok: false, why: 'stance' | 'path' | 'loose limb', blocked }
//   A move only counts from exactly the stance it was computed for: its path starts there.
const at = (rest, limb, hold) => `${rest.key}#${rest.v.join()}#${limb}#${hold}`;

export class SavedMoves {
  constructor(sets, passive) {
    this.passive = passive; this.version = sets[0]?.version; this.rests = new Map(); this.moves = new Map(); this.request = null;
    for (const s of sets) for (const [k, r] of s.rests.entries()) {
      if (!r.ok) continue;
      if (!this.rests.has(r.key)) this.rests.set(r.key, r);
      const m = s.moves[k]; if (!m || m.ok === null) continue; // (not computed yet)
      const { ok, why, blocked, limb, from, to, keyR, keyG, C, spans, time } = m;
      this.moves.set(at(r, limb, to), ok ? { ok, limb, from, to, keyR, keyG, path: { C, spans }, frames: s.frames, time, end: s.rests[k + 1] } : { ok: false, why, blocked });
    }
  }
  start(on) { for (const r of this.rests.values()) if (Object.keys(on).every((n) => r.on[n] === on[n])) return r; return null; }
  get(rest, limb, hold) { return this.moves.get(at(rest, limb, hold)) || null; }
}

export async function loadMoves(problems, passive) {
  const sets = await Promise.all(problems.map(async (id) => {
    const r = await fetch(new URL(`./hall/moves/${id}.${passive}.json`, import.meta.url), { cache: 'no-cache' }); return r.ok ? r.json() : null;
  }));
  return new SavedMoves(sets.filter(Boolean), passive);
}
