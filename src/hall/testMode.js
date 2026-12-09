import { LIMBS, isHand } from '../rules.js';

/*
 * Testmodus voor de testzaal (ontwerp D2 en D4): kracht en vallen staan uit, en de spelregels WEIGEREN niets – ze melden
 * alleen wat ze denken. Anders kan het huidige lichaam (dat nog overal "verticaal vlak z = 0" denkt) niet eens beginnen.
 *
 * Dit verandert de regels, het lichaam en de wandvorm NIET: het legt alleen een laagje over deze ene klimmer (eigen
 * methoden op het object, de klasse blijft zoals ze is). Op de natuurlijke wand wordt het nooit aangezet.
 *
 * Wat wél nog geweigerd wordt (geen regel, gewoon onmogelijk): een ledemaat dat al onderweg is, een greep waar het al op
 * staat, hand en voet op dezelfde greep.
 * Extra: een zet naar `null` = loslaten (voeten los in het dak; de beta schrijft dat als 'lf:-').
 */
const SANITY = /onderweg|Staat al|Daar staat|Daar zit/;

export function enableTestMode(c) {
  const check = c.check.bind(c), startMove = c.startMove.bind(c), updateStamina = c.updateStamina.bind(c);
  const T = (c.testMode = { notes: [], falls: [] });
  c.check = (name, hold) => {
    if (c.state !== 'climbing') return { ok: false, reason: '' };
    let rule;
    try { rule = check(name, hold); } catch (e) { rule = { ok: false, reason: `fout in de regels: ${e.message}` }; }
    if (rule.ok || SANITY.test(rule.reason || '')) return rule;
    return { ok: true, rule, note: rule.reason };
  };
  c.startMove = (name, hold) => {
    if (hold === null) {
      const l = c.limbs[name];
      if (l.move) return { ok: false, reason: 'Dat ledemaat is al onderweg' };
      if (!l.hold) return { ok: false, reason: 'Hangt al los' };
      l.hold = null;
      T.notes.push({ limb: name, hold: null, note: 'losgelaten' });
      return { ok: true, note: 'losgelaten' };
    }
    const pre = c.check(name, hold);
    const res = startMove(name, hold);
    if (res.ok && pre.note) {
      T.notes.push({ limb: name, hold: hold.naam ?? hold.id, note: pre.note });
      return { ...res, note: pre.note };
    }
    return res;
  };
  // kracht: belasting wel uitrekenen en tonen, maar de kracht blijft vol
  c.updateStamina = (dt) => { updateStamina(dt); c.stamina = 100; };
  // vallen: niet vallen, alleen onthouden waarom het zou gebeuren
  c.startFall = (reason) => { if (T.falls[T.falls.length - 1] !== reason) T.falls.push(reason); };
  // houdt een hand de topgreep vast?
  c.holdsTop = (top) => LIMBS.some((n) => isHand(n) && c.limbs[n].hold === top);
  return c;
}
