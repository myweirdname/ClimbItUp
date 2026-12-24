import { LIMBS, isHand } from '../limbNames.js';

/*
 * Test mode for the test hall (design D2 and D4): stamina and falling are off, and the game rules REFUSE nothing – they only
 * report what they think. Otherwise the current body (which still assumes "vertical plane z = 0" everywhere) could not even start.
 *
 * This does NOT change the rules, the body or the wall shape: it only puts a thin layer over this one climber (own
 * methods on the object, the class stays as it is). It is never switched on for the natural wall.
 *
 * What is still refused (not a rule, simply impossible): a limb that is already on its way, a hold it is already
 * on, hand and foot on the same hold.
 * Extra: a move to `null` = let go (feet off in the roof; the beta writes that as 'lf:-').
 */
// (the reasons of rules.js check() for these cases; English since the translation of 2026-12-16 – the old Dutch pattern no
// longer matched, so these were let through in the hall)
const SANITY = /already moving|Already on that hold|Your foot is there|Your hand is there/;

export function enableTestMode(c) {
  const check = c.check.bind(c), startMove = c.startMove.bind(c), updateStamina = c.updateStamina.bind(c), reset = c.reset.bind(c);
  const T = (c.testMode = { notes: [], falls: [] });
  c.reset = (start) => {
    T.notes.length = 0;
    T.falls.length = 0;
    return reset(start);
  };
  if (!c.ownRules) c.check = (name, hold) => { // (plannedClimber.js refuses only what its body cannot do)
    if (c.state !== 'climbing') return { ok: false, reason: '' };
    let rule;
    try { rule = check(name, hold); } catch (e) { rule = { ok: false, reason: `error in the rules: ${e.message}` }; }
    if (rule.ok || SANITY.test(rule.reason || '')) return rule;
    return { ok: true, rule, note: rule.reason };
  };
  if (!c.ownRules) c.startMove = (name, hold) => {
    if (hold === null) {
      const l = c.limbs[name];
      if (l.move) return { ok: false, reason: 'That limb is already moving' };
      if (!l.hold) return { ok: false, reason: 'Already free' };
      l.hold = null;
      T.notes.push({ limb: name, hold: null, note: 'released' });
      return { ok: true, note: 'released' };
    }
    const pre = c.check(name, hold);
    const res = startMove(name, hold);
    if (res.ok && pre.note) {
      T.notes.push({ limb: name, hold: hold.displayName ?? hold.id, note: pre.note });
      return { ...res, note: pre.note };
    }
    return res;
  };
  // stamina: compute and show the load, but the stamina stays full
  c.updateStamina = (dt) => { updateStamina(dt); c.stamina = 100; };
  // falling: do not fall, only remember why it would happen
  c.startFall = (reason) => { if (T.falls[T.falls.length - 1] !== reason) T.falls.push(reason); };
  // is a hand holding the top hold?
  c.holdsTop = (top) => LIMBS.some((n) => isHand(n) && c.limbs[n].hold === top);
  return c;
}
