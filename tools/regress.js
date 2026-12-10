// Vaste regressietest (stap 0 van de code-audit, .claude/audit-code-2026-12-07.md §3). Eén aanroep in de console van het
// spel (http://localhost:8123/), uitvoer = één tabel GROEN/ROOD per regel t.o.v. een bewaarde nulmeting:
//
//   const R = await import('/tools/regress.js');
//   R.run().then((r) => window._r = r)      // ±2–3 min: niet wachten; voortgang in R.progress, daarna R.table(_r)
//   R.saveBaseline(_r)                       // deze meting wordt de nulmeting (localStorage + .claude/regress-baseline.json)
//   R.quick().then((r) => window._q = r)     // snel (±15 s): gouden houdingen + spoor Erika seed 7 (30 zetten)
//
// Onderdelen:
//   (a) gouden houdingen (anatomyTest.runAll, 5 volwassenen): alles ok, anders STOP.
//   (b) spoor: controlegetal (FNV-1a) over Math.round(1e5 · wereldpositie) van alle botten van het personage (stokpoppetje:
//       zijn punten), na elk beeld,
//       zelfde afspeelwijze als poseAudit (1 s rust, per zet startMove + beelden tot de zet klaar is + rust max(wacht, 0,8 s)).
//       h30 = eerste 30 zetten, hAll = de hele beta (of de weg tot waar het personage vastloopt). Moet bit-identiek blijven
//       bij zuivere opruiming. Rekenen met Math.sin e.d. kan per browser verschillen → nulmeting per machine/browser.
//   (c) meetlat-kerncijfers (poseAudit.audit) voor Erika, Megan, Ninja op seed 7 met grenzen (GRENS hieronder).
//   (d) nieuwe checks, alleen meten: botsing tussen eigen ledematen (lijnstuk-afstand, Ericson 5.1.9) en botsingen met wand/
//       greep als diepte × duur (cm·s) + diepste knie achter het wandvlak. Sinds audit 2 stap 1 één grens: lichaam in een greep
//       (greep cm·s) hoogstens nul + GRENS.greep (het mag niet erger worden; de oorzaak – dij tegen een handgreep in rust – nog op te lossen).
//   (e) afspeeltest: Erika, X Bot, stokpoppetje halen de top op seeds 1/7/9; geen geweigerde zet; hand/voet op de greep
//       aan het einde van elke rust en 0,4 s na het neerzetten (limbError).
//   (f) tijden, ter info: eerste beeld van een zet (p50/max), wand maken (wall.info.ms).
//   (g) reset = vers (audit 2, T1): elk volwassen personage dat de hele run al speelde, wordt na reset(start seed 7)
//       vergeleken met een vers geladen object: EXACT dezelfde botstanden en plaats van het personage (ulp = 0) en hetzelfde
//       spoor (30 zetten).
//   (i) kanteltest (stap a1 testzaal, tools/tiltTest.js): Erika, Megan, Ninja seed 7 (eerste TILT_MOVES zetten) gewoon en met de
//       hele wereld gekanteld (2 kantelingen) – botten terug gedraaid ≤ 1e-6 m, zelfde keuzes. De volle beta: tiltTest.run().
//   (h) pijltjes tijdens een zet (audit 2, T2): één vaste zet (PIJL) waarbij de pijltjes tijdens de zet het heupdoel
//       > 10 cm verschuiven (de stand wordt dan opnieuw gepland); erdoor 0, onmogelijk, sprongen, spoor.
//
// Sporen worden ALTIJD vergeleken; een nulmeting uit een andere browser geeft alleen een waarschuwing (INFO).
// Verklaarde en aanvaarde overschrijdingen staan in BEKEND: zolang de waarde niet slechter wordt, toont de rij "BEKEND"
// i.p.v. ROOD (de run telt dan als groen).
//
// De personages worden los van het spel geladen (rulesGap.rig), elk met een eigen wand per seed: herladen met ?char= is
// niet nodig. Het personage van het spel zelf (game.climber) wordt niet gebruikt; tijdens (c) worden game.climber /
// game.wall / game.charFile even vervangen (poseAudit leest die) en daarna teruggezet.
import * as THREE from 'three';
import { createWall } from '../src/wall.js';
import { StickClimber } from '../src/stickClimber.js';
import { RigClimber } from '../src/rigClimber.js';
import { wp, bodySegments, penetration, SEG_R } from '../src/rig.js';
import { VERSION } from '../src/version.js';
import { segSeg } from '../src/util.js';
import { TOUCH, wall as shape } from '../src/wallShape.js';
import * as RG from './rulesGap.js';
import * as AT from './anatomyTest.js';
import * as PA from './poseAudit.js';
import * as TT from './tiltTest.js';
export const TILT_MOVES = 30;

export const SEEDS = [1, 7, 9];
export const ADULTS = ['ErikaArcher.glb', 'Megan.glb', 'Ninja.glb', 'Sophie.glb', 'XBot.glb'];
export const AUDIT_CHARS = ['ErikaArcher.glb', 'Megan.glb', 'Ninja.glb'];
export const MUST_TOP = ['ErikaArcher.glb', 'XBot.glb', 'stick'];
const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const DT = 1 / 30, SETTLE = 0.8, FIRST_REST = 1, N30 = 30;
// Rekentijd per aanroep zoals in het spel (main.js FRAME_BUDGET, audit stap 6): een nieuwe stand wordt over enkele aanroepen
// gespreid; de test maakt elk beeld af (zelfde beelden, zelfde spoor) en meet de langste aanroep. Infinity = alles in één keer.
export let BUDGET = 10;
export const setBudget = (b) => { BUDGET = b; };
const KEY = 'regress-baseline';
const scene = new THREE.Scene();
const short = (f) => (f === 'stick' ? 'stick' : f.replace('.glb', '').replace('Archer', ''));
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
const pause = () => new Promise((res) => setTimeout(res, 0));
export let progress = '';
const say = (s) => { progress = s; console.log('[regress]', s); };

// Grenzen (c, e) t.o.v. de nulmeting. d en f = alleen info.
export const GRENS = {
  onmogelijk: 0.2,      // % beelden met iets onmogelijks, rust en zet apart: hoogstens +0,2 punt
  ernstUiterst: 0.1,    // ernst voorbij uiterst (graden per beeld), rust en zet: +0,1
  standenOnm: 1,        // aantal standen met iets onmogelijks: +1
  sprongen: 2,          // echte sprongen: +2
  sprongMax: 30,        // en de grootste ≤ 30° (absoluut)
  omklap: 0,            // zetten met een omklappende knie/elleboog: 0 (absoluut)
  bekken: 100,          // bekken hoogstens 100°/s (absoluut)
  botsing: 0.3,         // door wand / knie in wand / door greep, rust en zet: +0,3 punt
  contactCm: 0.2,       // hand/voet ↔ greep (cm), absoluut
  erdoor: 0,            // beelden met een lichaamsdeel > TOUCH (1 cm) in de wand, rust en zet: 0 (absoluut, "niets door de wand")
  vangnet: 10,          // beelden waarin het vangnet (wallSafe) ingreep, rust en zet apart: hoogstens nul + 10 beelden
  pijlOnm: 2,           // (h) beelden met iets onmogelijks: hoogstens nul + 2
  greep: 0.5,           // (d) lichaam > 1 cm in een greep × duur (cm·s), seed 7: hoogstens nul + 0,5 (audit 2 stap 1: sinds makeSpace weg
                        //     schuurt de dij in rust tegen een handgreep, Erika/X Bot ±4,8 cm·s; niet erger laten worden tot het plan het oplost)
};

// Bekende uitzonderingen: verklaard en aanvaard (CLAUDE.md). `regel` = exact de tekst van de rij, `waarde` = de aanvaarde
// waarde: zolang de rij niet slechter is (nu ≤ waarde) toont ze BEKEND i.p.v. ROOD; slechter → weer ROOD.
export const BEKEND = [
  { regel: 'Ninja: grootste sprong °', waarde: 84, datum: '2026-12-09',
    reden: 'Ninja s7 zet 11: klem-zet (knie tussen wand en uiterste bereik), vangnet springt erover; beslissing gebruiker A (zo laten), op te lossen met de weigerregel' },
  { regel: 'Ninja: zetten met omklappen', waarde: 1, datum: '2026-12-09',
    reden: 'zelfde zet als de sprong van 84° (Ninja s7 zet 11), beslissing A' },
  { regel: 'Erika: ernst voorbij uiterst zet', waarde: 0.3, datum: '2026-12-09',
    reden: '"nooit onmogelijk": 0,1 → 0,3 aanvaard (CLAUDE.md "Niets door de wand"); met de nulmeting van 2026-12-09 is 0,3 de nul zelf' },
];
const known = (regel) => BEKEND.find((b) => b.regel === regel);

// ---------- Kleine rekenhulpjes ----------
function fnv() {
  let h = 0x811c9dc5;
  return {
    mix(v) { h = Math.imul(h ^ (Math.round(v * 1e5) | 0), 16777619) >>> 0; },
    get hex() { return h.toString(16).padStart(8, '0'); },
  };
}
const quant = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
// Kortste afstand tussen lijnstukken: zelfde functie als het lichaam (src/util.js, Ericson 5.1.9)
export { segSeg };

// ---------- (d) nieuwe checks per beeld ----------
// Straal van de worsten: dezelfde tabel als bodySegments (SEG_R in rig.js).
const R_LEG = [SEG_R.dij, SEG_R.scheen, SEG_R.voet], R_FARM = SEG_R.onderarm, R_THIGH = SEG_R.dij;
const PEN = 0.02, AX = 0.03, AX6 = 0.06; // indringing > 2 cm; asafstand < 3 cm (en < 6 cm ter vergelijking met de audit)
function newSelf() {
  const cat = () => ({ n: 0, benenPen: 0, benenAx3: 0, benenAx6: 0, armDijPen: 0, armDijAx3: 0, armArmPen: 0, armArmAx3: 0 });
  return { rust: cat(), zet: cat(), samen: cat(), alle: cat(), benenMin: { d: 9, zet: null }, armDijMin: { d: 9, zet: null }, armArmMin: { d: 9, zet: null },
    wandCms: 0, greepCms: 0, knieMin: { z: 9, zet: null }, knieAchterWand: 0, episodes: [], ep: null,
    erdoor: { rust: 0, zet: 0 }, erdoorDiep: { cm: 0, zet: null, deel: '' }, vangnet: { rust: 0, zet: 0 }, vangnetGrens: { rust: 0, zet: 0 },
    andere: { push: { rust: 0, zet: 0 }, sleutelbeen: { rust: 0, zet: 0 }, steiler: { rust: 0, zet: 0 } } };
}
function selfFrame(S, c, holds, phase, zet) {
  const B = c.B;
  const L = B.lf.map(wp), Rr = B.rf.map(wp); // heup, knie, enkel, teen
  const legSeg = (P) => [[P[0], P[1]], [P[1], P[2]], [P[2], P[3]]];
  const ls = legSeg(L), rs = legSeg(Rr);
  let legPen = -9, legAx = 9;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const d = segSeg(ls[i][0], ls[i][1], rs[j][0], rs[j][1]);
    legPen = Math.max(legPen, R_LEG[i] + R_LEG[j] - d);
    legAx = Math.min(legAx, d);
  }
  const fa = ['lh', 'rh'].map((n) => { const p = B[n].map(wp); return [p[1], p[2]]; }); // elleboog → pols
  const th = [[L[0], L[1]], [Rr[0], Rr[1]]];
  let adPen = -9, adAx = 9;
  for (const a of fa) for (const t of th) {
    const d = segSeg(a[0], a[1], t[0], t[1]);
    adPen = Math.max(adPen, R_FARM + R_THIGH - d);
    adAx = Math.min(adAx, d);
  }
  const aaAx = segSeg(fa[0][0], fa[0][1], fa[1][0], fa[1][1]), aaPen = 2 * R_FARM - aaAx;
  const matched = !!c.limbs.lf.hold && c.limbs.lf.hold === c.limbs.rf.hold;
  for (const k of ['alle', matched ? 'samen' : phase]) {
    const T = S[k];
    T.n++;
    if (legPen > PEN) T.benenPen++;
    if (legAx < AX) T.benenAx3++;
    if (legAx < AX6) T.benenAx6++;
    if (adPen > PEN) T.armDijPen++;
    if (adAx < AX) T.armDijAx3++;
    if (aaPen > PEN) T.armArmPen++;
    if (aaAx < AX) T.armArmAx3++;
  }
  if (legAx < S.benenMin.d) S.benenMin = { d: legAx, zet };
  if (adAx < S.armDijMin.d) S.armDijMin = { d: adAx, zet };
  if (aaAx < S.armArmMin.d) S.armArmMin = { d: aaAx, zet };
  // wand/greep: diepste lichaamsdeel (zelfde worsten en uitzonderingen als poseAudit.measure), diepte voorbij 1 cm × duur
  let wall = 0, hold = 0, part = '';
  for (const [name, a, b, r, limb] of bodySegments(B)) {
    const l = limb && c.limbs[limb];
    const skip = l ? [l.hold, l.move && l.move.hold, l.move && l.move.fromHold].filter(Boolean) : null;
    const p = penetration(a, b, r, holds, skip);
    if (p.wall > wall) { wall = p.wall; if (p.wall >= hold) part = name; }
    if (p.hold > hold) { hold = p.hold; if (p.hold >= wall) part = name; }
  }
  S.wandCms += Math.max(0, wall - TOUCH) * 100 * DT;
  // niets door de wand (0 tolerantie): beelden met een deel > TOUCH in de wand, apart rust / zet (incl. voeten samen)
  {
    const ph = phase === 'zet' ? 'zet' : 'rust';
    if (wall > TOUCH) {
      S.erdoor[ph]++;
      if (wall - TOUCH > S.erdoorDiep.cm / 100) S.erdoorDiep = { cm: r2(100 * (wall - TOUCH)), zet, deel: part };
    }
    if (c.safetyNow) S.vangnet[ph]++;
    if (c.safetyFallback) S.vangnetGrens[ph]++;
    // andere vangnetten (stap a1, alleen meten): lichaam van de wand geduwd, sleutelbeen > 1 cm bijgeschoven, voet steiler gezet
    if (c.pushNow > 0) S.andere.push[ph]++;
    if (c.clavNow > 0.01) S.andere.sleutelbeen[ph]++;
    if (c.steepNow > 0) S.andere.steiler[ph]++;
  }
  S.greepCms += Math.max(0, hold - 0.01) * 100 * DT;
  for (const K of [L[1], Rr[1]]) {
    const kz = shape.dist(K); // (afstand knie–wand, via de wandvorm)
    if (kz < S.knieMin.z) S.knieMin = { z: kz, zet };
    if (kz < 0) S.knieAchterWand++;
  }
  // botsingsepisode = aaneengesloten beelden met wand- of greepdiepte > 2 cm
  const depth = Math.max(wall, hold);
  if (depth > 0.02) {
    if (!S.ep) S.ep = { zet, beelden: 0, maxCm: 0, cms: 0, deel: part };
    S.ep.beelden++; S.ep.cms += depth * 100 * DT;
    if (depth * 100 > S.ep.maxCm) { S.ep.maxCm = depth * 100; S.ep.deel = part; }
  } else if (S.ep) { S.episodes.push(S.ep); S.ep = null; }
}
function selfSummary(S) {
  if (S.ep) { S.episodes.push(S.ep); S.ep = null; }
  const pc = (T, k) => (T.n ? r2(100 * T[k] / T.n) : 0);
  const cat = (T) => ({ beelden: T.n, benenPen: pc(T, 'benenPen'), benenAx3: pc(T, 'benenAx3'), benenAx6: pc(T, 'benenAx6'),
    armDijPen: pc(T, 'armDijPen'), armDijAx3: pc(T, 'armDijAx3'), armArmPen: pc(T, 'armArmPen'), armArmAx3: pc(T, 'armArmAx3') });
  const ep = S.episodes.sort((a, b) => b.cms - a.cms);
  return {
    alle: cat(S.alle), rust: cat(S.rust), zet: cat(S.zet), samen: cat(S.samen),
    benenMinCm: { cm: r2(100 * S.benenMin.d), zet: S.benenMin.zet }, armDijMinCm: { cm: r2(100 * S.armDijMin.d), zet: S.armDijMin.zet },
    armArmMinCm: { cm: r2(100 * S.armArmMin.d), zet: S.armArmMin.zet },
    wandCms: r2(S.wandCms), greepCms: r2(S.greepCms), knieMinCm: { cm: r2(100 * S.knieMin.z), zet: S.knieMin.zet },
    knieAchterWandBeelden: S.knieAchterWand, botsingen: ep.length,
    erdoor: S.erdoor, erdoorDiep: S.erdoorDiep, vangnet: S.vangnet, vangnetGrens: S.vangnetGrens, andereVangnetten: S.andere,
    ergste: ep.slice(0, 5).map((e) => ({ zet: e.zet, deel: e.deel, maxCm: r2(e.maxCm), beelden: e.beelden, cms: r2(e.cms) })),
  };
}

// ---------- Walls ----------
async function walls(seeds) {
  const out = {};
  for (const seed of seeds) {
    say(`wand seed ${seed}`);
    await pause();
    const w = createWall(scene, { mode: 'natural', seed });
    scene.remove(w.group);
    out[seed] = w;
  }
  return out;
}

// ---------- (b) + (d) + (e) + (f): één afspeelbeurt per personage × seed ----------
// Afspelen exact zoals poseAudit.play (zelfde stappen en tijden), daarbij: spoor (h30/hAll), eigen-lichaam- en
// wandbotsingen, contact hand/voet, tijd van het eerste beeld van elke zet.
// push = { zet, input, frames }: tijdens zet `zet` de eerste `frames` beelden de pijltjes `input` (h); onFrame(fase, zet) na
// elk beeld (extra metingen).
export async function playOne(file, wall, { maxMoves = Infinity, self = true, climber = null, push = null, onFrame = null } = {}) {
  await pause();
  const T0 = performance.now();
  const stick = file === 'stick';
  const c = climber || (stick ? new StickClimber(scene) : await RG.rig(file));
  if (stick) c.root.visible = false;
  c.obstacles = wall.holds;
  const full = wall.betaFor(file), beta = full || (wall.pathFor && wall.pathFor(file));
  if (!beta) return { file, fout: 'geen beta' };
  const bones = [];
  if (!stick) c.character.traverse((o) => { if (o.isBone) bones.push(o); });
  const H = fnv(), v = new THREE.Vector3();
  let h30 = null, frames = 0;
  const S = self && !stick ? newSelf() : null;
  const err = { hand: 0, voet: 0 }, land = { hand: 0, voet: 0 }, errBij = { hand: null, voet: null }, landBij = { hand: null, voet: null };
  const contact = (dst, bij, i) => {
    if (!c.limbError || c.state !== 'climbing') return;
    for (const m of LIMBS) {
      const k = m[1] === 'h' ? 'hand' : 'voet', e = c.limbError(m) * 100;
      if (e > dst[k]) { dst[k] = e; bij[k] = i; }
    }
  };
  const still = { x: 0, y: 0 };
  const calls = [], waits = [];
  let pushLeft = 0;
  const step = (phase, i) => {
    let k = 0;
    const input = pushLeft > 0 ? push.input : still;
    if (pushLeft > 0) pushLeft--;
    do { const t0 = performance.now(); c.update(DT, input, BUDGET); calls.push(performance.now() - t0); k++; } while (c.frameJob);
    if (k > 1) waits.push(k - 1); // (aanroepen waarin het lichaam bleef staan omdat het nog rekende)
    frames++;
    for (const b of bones) { b.getWorldPosition(v); H.mix(v.x); H.mix(v.y); H.mix(v.z); }
    if (stick) for (const pt of Object.values(c.p)) { H.mix(pt.pos.x); H.mix(pt.pos.y); H.mix(pt.pos.z); } // stokpoppetje: zijn punten (PBD)
    if (S) selfFrame(S, c, wall.holds, phase, i);
    if (onFrame) onFrame(phase, i);
  };
  c.reset(wall.startFor(file));
  for (let t = 0; t < FIRST_REST; t += DT) step('rust', -1);
  const n = Math.min(beta.length, maxMoves), firstMs = [];
  let refused = null, done = 0;
  for (let i = 0; i < n; i++) {
    const [limb, hold, wait] = beta[i];
    const r = c.startMove(limb, hold);
    if (!r.ok) { refused = { zet: i, ledemaat: limb, reden: r.reason }; break; }
    if (push && push.zet === i) pushLeft = push.frames;
    let first = true;
    for (let t = 0; c.limbs[limb].move && t < 5; t += DT) {
      const t0 = first ? performance.now() : 0;
      step('zet', i);
      if (first) { firstMs.push(performance.now() - t0); first = false; }
    }
    let k = 0;
    for (let t = 0; t < Math.max(wait ?? SETTLE, SETTLE); t += DT) {
      step('rust', i);
      if (++k === 12) contact(land, landBij, i); // 0,4 s na het neerzetten
    }
    contact(err, errBij, i); // einde van de rust
    done = i + 1;
    if (i === N30 - 1) h30 = H.hex;
    if (c.state !== 'climbing') break;
  }
  if (!h30) h30 = H.hex;
  const top = c.state === 'top';
  return {
    file, ms: Math.round(performance.now() - T0), partial: !full, zetten: beta.length, gespeeld: done, beelden: frames, h30, hAll: H.hex,
    top, staat: c.state, geweigerd: refused, kracht: r2(c.stamina),
    contactCm: { hand: r3(err.hand), voet: r3(err.voet), bij: errBij }, landCm: { hand: r3(land.hand), voet: r3(land.voet), bij: landBij },
    eersteBeeldMs: firstMs.length ? { p50: r2(quant(firstMs, 0.5)), max: r2(Math.max(...firstMs)), n: firstMs.length } : null,
    aanroepMs: { p50: r2(quant(calls, 0.5)), p99: r2(quant(calls, 0.99)), max: r2(Math.max(...calls)), n: calls.length, budget: BUDGET },
    wachtBeelden: { n: waits.length, p50: quant(waits, 0.5), max: Math.max(0, ...waits) },
    _firstMs: firstMs,
    eigen: S ? selfSummary(S) : null,
  };
}

// ---------- (c) meetlat via poseAudit (game.* even vervangen) ----------
async function auditOne(file, wall) {
  const c = await RG.rig(file);
  c.obstacles = wall.holds;
  const g = window.game, keep = { climber: g.climber, wall: g.wall, charFile: g.charFile };
  try {
    Object.assign(g, { climber: c, wall, charFile: file });
    const r = await PA.audit();
    const s = r.standen, b = r.bewegen;
    return {
      gouden: r.gouden.ok, beelden: r.beelden, zetten: b.zetten,
      onmRust: r.rust.onmogelijk, onmZet: r.zet.onmogelijk,
      uiterstRust: r.ernst.rust.uiterst.totaal, uiterstZet: r.ernst.zet.uiterst.totaal,
      standenOnm: s.zonderHoog.onmogelijk + s.metHoog.onmogelijk, standen: s.aantal,
      sprongen: b.sprongen, sprongMax: b.sprongMax, omklap: b.zettenMetOmklap,
      bekkenMax: +String(b.bekkenMax).split('/')[2],
      doorWandRust: r.rust.doorWand, doorWandZet: r.zet.doorWand, knieInWandRust: r.rust.knieInWand, knieInWandZet: r.zet.knieInWand,
      doorGreepRust: r.rust.doorGreep, doorGreepZet: r.zet.doorGreep,
      // eigen lichaam (audit stap 5): as < 3 cm, in de meetlat zelf
      beenDoorBeenRust: r.rust.beenDoorBeen, beenDoorBeenZet: r.zet.beenDoorBeen,
      onderarmDoorDijRust: r.rust.onderarmDoorDij, onderarmDoorDijZet: r.zet.onderarmDoorDij,
      // niets door de wand (0 tolerantie, aanraken ≤ TOUCH mag): beelden en cm·s, en hoe vaak het vangnet ingreep
      erdoorRust: r.erdoor.rust.beelden, erdoorZet: r.erdoor.zet.beelden, erdoorCms: r2(r.erdoor.rust.cms + r.erdoor.zet.cms),
      erdoorDiepCm: Math.max(r.erdoor.rust.diepsteCm, r.erdoor.zet.diepsteCm), vangnetRust: r.erdoor.rust.vangnet, vangnetZet: r.erdoor.zet.vangnet,
      vangnetGrensRust: r.erdoor.rust.vangnetGrens, vangnetGrensZet: r.erdoor.zet.vangnetGrens,
      kort: PA.kort(r),
    };
  } finally { Object.assign(g, keep); }
}

// ---------- (g) reset = vers (audit 2, T1) ----------
// Het personage uit rulesGap.rig heeft de hele run al gespeeld (andere seeds, meetlat). Na reset(start seed 7) moet het exact
// (tot op de laatste decimaal, ook de plaats van het personage zelf)
// zo staan als een vers geladen object (lokale draaiing en positie van elk bot), en 30 zetten moeten hetzelfde spoor geven als
// een vers object. Spoor van het gebruikte object = de rij (b) seed 7 (dat speelde eerst seed 1).
async function resetOne(file, wall, usedH30) {
  const fresh = new RigClimber(scene, file);
  await fresh.loading;
  const used = await RG.rig(file), start = wall.startFor(file);
  used.obstacles = fresh.obstacles = wall.holds;
  used.reset(start); fresh.reset(start);
  const bonesOf = (c) => { const out = []; c.character.traverse((o) => { if (o.isBone) out.push(o); }); return out; };
  const A = bonesOf(used), B = bonesOf(fresh);
  let n = 0, ulp = 0, maxDeg = 0, maxPos = 0, maxQ = 0;
  const names = [];
  // het personage zelf (plaats en draaiing): daar zat de oorzaak van T1
  const ca = used.character, cb = fresh.character;
  if (!ca.position.equals(cb.position) || !ca.quaternion.equals(cb.quaternion)) { ulp++; names.push('personage'); }
  for (let i = 0; i < A.length; i++) {
    const qa = A[i].quaternion, qb = B[i].quaternion;
    const dq = Math.max(Math.abs(qa.x - qb.x), Math.abs(qa.y - qb.y), Math.abs(qa.z - qb.z), Math.abs(qa.w - qb.w));
    const dp = A[i].position.distanceTo(B[i].position);
    // Exact (ulp) vs. echt anders (> 1e-12). Tot audit 2 stap 2 verschilden na reset bij ALLE personages 12–14 botten (nek,
    // hoofd, armen) in de laatste decimaal (±1e-15) en bij Sophie groeide dat uit tot een ander spoor (T1). Oorzaak: de plaats
    // van het personage (pose() schuift het bij); reset zet die nu terug → de toets is exact (ulp = 0).
    if (dq > 0 || dp > 0) { ulp++; maxQ = Math.max(maxQ, dq, dp); }
    if (dq > 1e-12 || dp > 1e-12) {
      n++;
      maxDeg = Math.max(maxDeg, 2 * Math.acos(Math.min(1, Math.abs(qa.dot(qb)))) * 180 / Math.PI);
      maxPos = Math.max(maxPos, dp);
      if (names.length < 6) names.push(A[i].name.replace(/^mixamorig\d*:?/, ''));
    }
  }
  const p = await playOne(file, wall, { maxMoves: N30, self: false, climber: fresh });
  scene.remove(fresh.root || fresh.character);
  return { botten: A.length, anders: n, ulp, maxGraden: +maxDeg.toPrecision(3), maxQ: +maxQ.toPrecision(3), maxPosM: +maxPos.toPrecision(3), welke: names,
    versH30: p.h30, gebruiktH30: usedH30, zelfdeSpoor: p.h30 === usedH30 };
}

// ---------- (h) pijltjes tijdens een zet (audit 2, T2) ----------
// Eén vaste zet; tijdens de eerste `frames` beelden van die zet de pijltjes `input` → heupdoel verschuift > 10 cm → de stand wordt
// midden in de zet opnieuw gepland. Gemeten vanaf die zet tot en met `na` zetten erna (poseAudit.measure per beeld).
export const PIJL = { file: 'ErikaArcher.glb', seed: 7, zet: 9, input: { x: 0, y: 1 }, frames: 8, na: 2 }; // zet 9: heupdoel +23 cm, 2× herpland (zet 10: pijltjes geblokkeerd)
async function arrowsOne(wall) {
  const P = PIJL, c = new RigClimber(scene, P.file);
  await c.loading;
  c.obstacles = wall.holds;
  const g = window.game, keep = { wall: g.wall };
  const m = { beelden: 0, erdoor: 0, onmogelijk: 0, vangnet: 0, sprongen: 0, sprongMax: 0, herpland: 0, heupVerschuifCm: 0 };
  let prev = null, prevHip = null, rot1 = null, rot2 = null, hipRef = null, hip0 = null;
  const onFrame = (phase, i) => {
    if (i < P.zet) return;
    const { m: f, q } = PA.measure(c, prev, prevHip);
    prev = q; prevHip = { pos: f.hipPos, vel: f.hipVel };
    m.beelden++;
    if (f.thruWall > TOUCH) m.erdoor++;
    if (f.rom.some((x) => x[2] === 2)) m.onmogelijk++;
    if (f.safety) m.vangnet++;
    const r0 = f.boneRot;
    if (rot2 && rot1 && r0) rot1.forEach((x, b) => { if (x > 15 && x > 2 * Math.max(rot2[b], r0[b])) { m.sprongen++; m.sprongMax = Math.max(m.sprongMax, Math.round(x)); } });
    rot2 = rot1; rot1 = r0;
    if (i === P.zet && phase === 'zet') {
      if (!hip0) hip0 = c.hipTarget.clone();
      else if (c.stanceHip && c.stanceHip !== hipRef) m.herpland++; // nieuwe stand midden in de zet (niet het eerste beeld)
      m.heupVerschuifCm = Math.max(m.heupVerschuifCm, r2(100 * c.hipTarget.distanceTo(hip0)));
    }
    hipRef = c.stanceHip;
  };
  try {
    g.wall = wall;
    const p = await playOne(P.file, wall, { maxMoves: P.zet + 1 + P.na, self: false, climber: c, push: P, onFrame });
    return { ...m, spoor: p.hAll, gespeeld: p.gespeeld, geweigerd: p.geweigerd };
  } finally { Object.assign(g, keep); scene.remove(c.root || c.character); }
}

// ---------- Volledige run ----------
export async function run({ seeds = SEEDS, files = [...ADULTS, 'stick'], audit = AUDIT_CHARS, selfSeeds = [7], compareTo = 'opgeslagen',
  resetCheck = true, arrows = true, tilt = true } = {}) {
  const T0 = performance.now();
  const res = { versie: VERSION, ua: navigator.userAgent, datum: new Date().toISOString(), seeds };
  // (a)
  say('gouden houdingen');
  const g = await AT.runAll();
  res.gouden = { ok: g.ok, perPersonage: g.perPersonage };
  if (!g.ok) {
    say('STOP: gouden houdingen niet allemaal ok');
    res.stop = 'gouden houdingen';
    res.s = r2((performance.now() - T0) / 1000);
    return finish(res, compareTo);
  }
  const W = await walls(seeds);
  res.wandMs = Object.fromEntries(seeds.map((s) => [s, W[s].info.ms]));
  res.wandBij = Object.fromEntries(seeds.map((s) => [s, W[s].info.fillers]));
  // herhaalbaarheid: eerst Erika seed 7, 30 zetten, apart; later in de volle reeks opnieuw
  if (W[7] && files.includes('ErikaArcher.glb')) {
    say('herhaalbaar? Erika seed 7, 30 zetten');
    const q = await playOne('ErikaArcher.glb', W[7], { maxMoves: N30, self: false });
    res.herhaal = { eerst: q.h30 };
  }
  // (b) (d) (e) (f)
  res.spel = {};
  const allFirst = {};
  for (const seed of seeds) for (const f of files) {
    say(`afspelen ${short(f)} seed ${seed}`);
    const p = await playOne(f, W[seed], { self: selfSeeds.includes(seed) });
    (allFirst[f] ||= []).push(...(p._firstMs || []));
    delete p._firstMs;
    res.spel[`${f}|${seed}`] = p;
  }
  if (res.herhaal) res.herhaal.later = res.spel['ErikaArcher.glb|7'].h30;
  res.eersteBeeld = Object.fromEntries(Object.entries(allFirst).filter(([, xs]) => xs.length)
    .map(([f, xs]) => [f, { p50: r2(quant(xs, 0.5)), p90: r2(quant(xs, 0.9)), max: r2(Math.max(...xs)), n: xs.length }]));
  // (c)
  const TM = performance.now();
  res.meetlat = {};
  for (const f of audit) {
    if (!W[7]) break;
    say(`meetlat ${short(f)} seed 7`);
    await pause();
    res.meetlat[f] = await auditOne(f, W[7]);
  }
  res.meetlatS = Math.round((performance.now() - TM) / 1000);
  // (g)
  if (W[7] && resetCheck) {
    res.reset = {};
    for (const f of files.filter((x) => x !== 'stick')) {
      const used = res.spel[`${f}|7`];
      if (!used) continue;
      say(`reset = vers? ${short(f)}`);
      await pause();
      res.reset[f] = await resetOne(f, W[7], used.h30);
    }
  }
  // (h)
  if (W[PIJL.seed] && arrows) {
    say(`pijltjes tijdens zet ${PIJL.zet} (${short(PIJL.file)} seed ${PIJL.seed})`);
    await pause();
    res.pijl = await arrowsOne(W[PIJL.seed]);
  }
  // (i)
  if (tilt) {
    say('kanteltest');
    await pause();
    const t = await TT.run({ maxMoves: TILT_MOVES });
    res.kantel = t.rows.map((r) => ({ ...r, maxM: +r.maxM.toExponential(2) }));
  }
  res.s = r2((performance.now() - T0) / 1000);
  say(`klaar in ${res.s} s`);
  return finish(res, compareTo);
}

// Snel: gouden houdingen + spoor Erika seed 7 (30 zetten), vergeleken met de nulmeting
export async function quick() {
  const T0 = performance.now();
  const res = { versie: VERSION, ua: navigator.userAgent, datum: new Date().toISOString(), snel: true };
  say('gouden houdingen');
  const g = await AT.runAll();
  res.gouden = { ok: g.ok, perPersonage: g.perPersonage };
  if (g.ok) {
    const W = await walls([7]);
    say('spoor Erika seed 7, 30 zetten');
    const p = await playOne('ErikaArcher.glb', W[7], { maxMoves: N30, self: false });
    res.snelSpoor = { file: 'ErikaArcher.glb', seed: 7, h30: p.h30 };
  } else res.stop = 'gouden houdingen';
  res.s = r2((performance.now() - T0) / 1000);
  say(`snel klaar in ${res.s} s`);
  return finish(res, 'opgeslagen');
}

function finish(res, compareTo) {
  const base = compareTo === 'opgeslagen' ? baseline() : compareTo;
  res.rows = compare(res, base);
  res.groen = res.rows.every((r) => r.status !== 'ROOD');
  lastResult = res;
  console.table(res.rows);
  return res;
}
export let lastResult = null;

// ---------- Nulmeting ----------
export function baseline() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
// Bewaar een volledige run als nulmeting: localStorage, en een kopie als .claude/regress-baseline.json via het hulpje
// `python .claude/pngsink.py .claude 8137` (als het draait; anders de JSON zelf kopiëren: R.baselineJSON()).
export async function saveBaseline(res = lastResult, { port = 8137 } = {}) {
  if (!res || res.snel) return 'geen volledige run om te bewaren';
  const keep = { ...res };
  delete keep.rows; delete keep.groen;
  const json = JSON.stringify(keep, null, 1);
  localStorage.setItem(KEY, json);
  let file = 'niet naar bestand (pngsink niet bereikbaar)';
  try {
    const r = await fetch(`http://127.0.0.1:${port}/save?name=regress-baseline.json`, { method: 'POST', body: json });
    file = r.ok ? await r.text() : `bestand NIET bewaard (hulpje op poort ${port} antwoordt ${r.status}: oude versie die alleen .png aanvaardt?)`;
  } catch { /* hulpje draait niet */ }
  return `nulmeting bewaard (localStorage, ${json.length} tekens); ${file}`;
}
export const baselineJSON = () => localStorage.getItem(KEY);
// Nulmeting terughalen uit de kopie in .claude/ (bv. na het wissen van de browsergegevens)
export async function loadBaseline(url = '/.claude/regress-baseline.json') {
  const t = await (await fetch(url, { cache: 'reload' })).text();
  JSON.parse(t);
  localStorage.setItem(KEY, t);
  return 'nulmeting geladen uit ' + url;
}

// ---------- Vergelijken: één rij per regel ----------
// status: GROEN / ROOD (grens overschreden) / BEKEND (rood, maar verklaard en niet slechter dan in BEKEND) / INFO (alleen
// meten) / NIEUW (geen nulmeting). `val` = getal waarmee BEKEND vergelijkt (standaard `nu`).
export function compare(cur, base) {
  const rows = [];
  const row = (groep, regel, nul, nu, grens, status, val = nu) => {
    const r = { groep, regel, nul: nul ?? '–', nu, grens: grens ?? '', status };
    const k = status === 'ROOD' && known(regel);
    if (k && typeof val === 'number' && val <= k.waarde + 1e-9) Object.assign(r, { status: 'BEKEND', reden: `${k.reden} (${k.datum}, aanvaard ≤ ${k.waarde})` });
    rows.push(r);
  };
  const sameUA = base && base.ua === cur.ua;
  const uaWarn = base && !sameUA ? 'nulmeting uit een andere browser(versie): sporen toch vergeleken – ROOD kan dan van de browser komen' : null;
  // (a)
  row('a gouden', 'gouden houdingen 5 volwassenen', base?.gouden && Object.values(base.gouden.perPersonage).join(' '),
    Object.values(cur.gouden.perPersonage).join(' '), 'alles ok', cur.gouden.ok ? 'GROEN' : 'ROOD');
  if (cur.stop) { row('a gouden', 'STOP', '', 'rest niet gemeten', '', 'ROOD'); return rows; }
  // snelle variant
  if (cur.snel) {
    const b = base?.spel?.['ErikaArcher.glb|7'];
    const st = !b ? 'NIEUW' : b.h30 === cur.snelSpoor.h30 ? 'GROEN' : 'ROOD';
    if (uaWarn) row('b spoor', 'let op', '', uaWarn, '', 'INFO');
    row('b spoor', 'Erika seed 7, 30 zetten', b?.h30, cur.snelSpoor.h30, 'identiek', st);
    return rows;
  }
  // herhaalbaar
  if (cur.herhaal) row('b spoor', 'herhaalbaar (Erika s7, 2× gespeeld)', cur.herhaal.eerst, cur.herhaal.later, 'identiek',
    cur.herhaal.eerst === cur.herhaal.later ? 'GROEN' : 'ROOD');
  // (b)
  if (uaWarn) row('b spoor', 'let op', base.ua, uaWarn, '', 'INFO');
  for (const [k, p] of Object.entries(cur.spel)) {
    if (!p.h30) continue;
    const [f, seed] = k.split('|'), b = base?.spel?.[k];
    const st = !b ? 'NIEUW' : b.h30 === p.h30 && b.hAll === p.hAll ? 'GROEN' : 'ROOD';
    row('b spoor', `${short(f)} seed ${seed} (30 zetten / hele weg, ${p.gespeeld} z.)`, b && `${b.h30} / ${b.hAll}`, `${p.h30} / ${p.hAll}`, 'identiek', st);
  }
  // (c)
  for (const [f, m] of Object.entries(cur.meetlat || {})) {
    const b = base?.meetlat?.[f], who = short(f);
    const rel = (regel, k, d) => {
      const nieuw = b?.[k] == null; // (check die er bij de nulmeting nog niet was)
      const ok = nieuw || m[k] <= b[k] + d + 1e-9;
      row('c meetlat', `${who}: ${regel}`, b?.[k], m[k], `≤ nul + ${d}`, nieuw ? 'NIEUW' : ok ? 'GROEN' : 'ROOD');
    };
    const abs = (regel, k, lim, cmp = (x) => x <= lim) => row('c meetlat', `${who}: ${regel}`, b?.[k], m[k], `≤ ${lim}`, cmp(m[k]) ? 'GROEN' : 'ROOD');
    row('c meetlat', `${who}: gouden in audit`, b?.gouden, m.gouden, 'alles ok', /^(\d+)\/\1$/.test(m.gouden) ? 'GROEN' : 'ROOD');
    rel('onmogelijk rust %', 'onmRust', GRENS.onmogelijk);
    rel('onmogelijk zet %', 'onmZet', GRENS.onmogelijk);
    rel('ernst voorbij uiterst rust', 'uiterstRust', GRENS.ernstUiterst);
    rel('ernst voorbij uiterst zet', 'uiterstZet', GRENS.ernstUiterst);
    rel(`standen onmogelijk (van ${m.standen})`, 'standenOnm', GRENS.standenOnm);
    rel('echte sprongen', 'sprongen', GRENS.sprongen);
    abs('grootste sprong °', 'sprongMax', GRENS.sprongMax);
    abs('zetten met omklappen', 'omklap', GRENS.omklap);
    abs('bekken max °/s', 'bekkenMax', GRENS.bekken);
    for (const [regel, k] of [['door wand', 'doorWand'], ['knie in wand', 'knieInWand'], ['door greep', 'doorGreep'],
      ['been door been', 'beenDoorBeen'], ['onderarm door dij', 'onderarmDoorDij']]) {
      rel(`${regel} rust %`, k + 'Rust', GRENS.botsing);
      rel(`${regel} zet %`, k + 'Zet', GRENS.botsing);
    }
    abs('erdoor wand rust (beelden > 1 cm)', 'erdoorRust', GRENS.erdoor);
    abs('erdoor wand zet (beelden > 1 cm)', 'erdoorZet', GRENS.erdoor);
    row('c meetlat', `${who}: erdoor cm·s / diepst cm`, b && `${b.erdoorCms} / ${b.erdoorDiepCm}`, `${m.erdoorCms} / ${m.erdoorDiepCm}`, 'meten', 'INFO');
    rel('vangnet rust (beelden)', 'vangnetRust', GRENS.vangnet);
    rel('vangnet zet (beelden)', 'vangnetZet', GRENS.vangnet);
    row('c meetlat', `${who}: vangnet zonder vrije stand binnen bereik`, b && b.vangnetGrensRust != null ? `${b.vangnetGrensRust}/${b.vangnetGrensZet}` : null, `${m.vangnetGrensRust}/${m.vangnetGrensZet}`, 'meten', 'INFO');
  }
  // (e)
  const sp = Object.values(cur.spel);
  for (const f of MUST_TOP) {
    const mine = SEEDS.map((s) => cur.spel[`${f}|${s}`]).filter(Boolean);
    if (!mine.length) continue;
    const miss = mine.filter((p) => !p.top);
    row('e afspelen', `${short(f)} haalt de top (seeds ${cur.seeds.join('/')})`, '', miss.length ? `NIET: ${miss.map((p) => `${p.staat} na zet ${p.gespeeld}`).join('; ')}` : `${mine.length}/${mine.length}`,
      'alle', miss.length ? 'ROOD' : 'GROEN');
  }
  const ref = sp.filter((p) => p.geweigerd);
  row('e afspelen', 'geweigerde zetten (iedereen)', '', ref.length ? ref.map((p) => `${short(p.file)} zet ${p.geweigerd.zet} ${p.geweigerd.ledemaat}: ${p.geweigerd.reden}`).join('; ') : 0,
    '0', ref.length ? 'ROOD' : 'GROEN');
  // contact: einde van de rust absoluut ≤ 0,2 cm; 0,4 s na het neerzetten ≤ 0,2 cm, of – waar de nulmeting daar al boven zat
  // (bekend: X Bot seed 7 ±1,2 cm, het bekken draait dan nog; Ninja ±0,3 cm) – niet slechter dan de nulmeting + 0,05 cm
  for (const f of ADULTS) {
    const mine = Object.entries(cur.spel).filter(([k]) => k.startsWith(f + '|'));
    if (!mine.length) continue;
    const worst = (list, key) => {
      let w = { cm: 0, waar: '' };
      for (const [k, p] of list) for (const h of ['hand', 'voet']) if (p[key][h] > w.cm) w = { cm: p[key][h], waar: `${h} s${k.split('|')[1]} zet ${p[key].bij[h]}` };
      return w;
    };
    const bm = base && Object.entries(base.spel || {}).filter(([k]) => k.startsWith(f + '|'));
    for (const [regel, key, rel] of [['einde rust', 'contactCm', false], ['0,4 s na neerzetten', 'landCm', true]]) {
      const w = worst(mine, key), b = bm && bm.length ? worst(bm, key) : null;
      const lim = rel && b ? Math.max(GRENS.contactCm, b.cm + 0.05) : GRENS.contactCm;
      row('e afspelen', `${short(f)} contact cm, ${regel}`, b && `${b.cm} (${b.waar})`, `${w.cm} (${w.waar})`,
        rel ? `≤ ${GRENS.contactCm} of ≤ nul + 0,05` : `≤ ${GRENS.contactCm}`, w.cm <= lim + 1e-9 ? 'GROEN' : 'ROOD');
    }
  }
  // (d) alleen meten
  for (const [k, p] of Object.entries(cur.spel)) {
    if (!p.eigen || !k.endsWith('|7')) continue;
    const e = p.eigen, b = base?.spel?.[k]?.eigen, who = short(p.file);
    const fmt = (x) => x && `benen as<3 ${x.alle.benenAx3}% (<6 ${x.alle.benenAx6}%), indr>2 ${x.alle.benenPen}% | rust ${x.rust.benenAx3}/${x.rust.benenPen}, zet ${x.zet.benenAx3}/${x.zet.benenPen}, voeten samen ${x.samen.benenAx3}/${x.samen.benenPen} (${x.samen.beelden} b.)`;
    row('d nieuw', `${who} s7: been–been`, fmt(b), fmt(e), 'meten', 'INFO');
    const fa = (x) => x && `onderarm–dij as<3 ${x.alle.armDijAx3}%, indr>2 ${x.alle.armDijPen}%; onderarm–onderarm as<3 ${x.alle.armArmAx3}%, indr>2 ${x.alle.armArmPen}%`;
    row('d nieuw', `${who} s7: onderarm`, fa(b), fa(e), 'meten', 'INFO');
    const wb = (x) => x && `wand ${x.wandCms} cm·s, greep ${x.greepCms} cm·s, diepste knie ${x.knieMinCm.cm} cm (zet ${x.knieMinCm.zet}), knie achter wand ${x.knieAchterWandBeelden} b.`;
    row('d nieuw', `${who} s7: wand/greep`, wb(b), wb(e), 'meten', 'INFO');
    row('d nieuw', `${who} s7: lichaam in greep cm·s`, b?.greepCms, e.greepCms, `≤ nul + ${GRENS.greep}`,
      b?.greepCms == null ? 'NIEUW' : e.greepCms <= b.greepCms + GRENS.greep + 1e-9 ? 'GROEN' : 'ROOD');
    if (e.erdoor) {
      const eb = (x) => x?.erdoor && `${x.erdoor.rust}/${x.erdoor.zet} b. (diepst ${x.erdoorDiep.cm} cm ${x.erdoorDiep.deel} zet ${x.erdoorDiep.zet}); vangnet ${x.vangnet.rust}/${x.vangnet.zet} (grens ${x.vangnetGrens?.rust ?? '-'}/${x.vangnetGrens?.zet ?? '-'})`;
      row('d nieuw', `${who} s7: erdoor wand rust/zet`, eb(b), eb(e), '0 / 0', e.erdoor.rust + e.erdoor.zet <= GRENS.erdoor ? 'GROEN' : 'ROOD');
      for (const ph of ['rust', 'zet']) {
        const nul = b?.vangnet?.[ph];
        row('d nieuw', `${who} s7: vangnet ${ph} (beelden)`, nul, e.vangnet[ph], `≤ nul + ${GRENS.vangnet}`,
          nul == null ? 'NIEUW' : e.vangnet[ph] <= nul + GRENS.vangnet ? 'GROEN' : 'ROOD');
      }
    }
  }
  // (d) andere vangnetten (stap a1): alleen meten
  for (const [k, p] of Object.entries(cur.spel || {})) {
    const a = p.eigen?.andereVangnetten;
    if (!a) continue;
    const f = k.split('|')[0], b = base?.spel?.[k]?.eigen?.andereVangnetten;
    const txt = (x) => x && `duwen ${x.push.rust}/${x.push.zet}, sleutelbeen ${x.sleutelbeen.rust}/${x.sleutelbeen.zet}, voet steiler ${x.steiler.rust}/${x.steiler.zet}`;
    row('d nieuw', `${short(f)} s7: andere vangnetten rust/zet (beelden)`, txt(b), txt(a), 'meten', 'INFO');
  }
  // (i) kanteltest
  for (const r of cur.kantel || []) {
    row('i kantel', `${r.personage} ${r.kanteling}: ${r.zetten} zetten, botten terug gedraaid`, '–',
      `max ${r.maxM} m, keuzes anders ${r.keuzesAnders}, beelden ${r.beelden.join('/')}`, `≤ ${TT.TOL} m, 0 keuzes`, r.ok ? 'GROEN' : 'ROOD');
  }
  // (g) reset = vers
  for (const [f, r] of Object.entries(cur.reset || {})) {
    // val voor BEKEND: 1 als het spoor anders is + aantal botten dat niet exact gelijk is (ulp)
    const ok = r.anders === 0 && r.ulp === 0 && r.zelfdeSpoor, txt = (x) => x && `${x.anders} botten > 1e-12 anders (${x.ulp ?? '–'} in de laatste decimaal, max ${x.maxQ ?? '–'}), spoor ${x.zelfdeSpoor ? 'zelfde' : 'anders'}`;
    row('g reset', `${short(f)}: reset = vers`, txt(base?.reset?.[f]),
      `${txt(r)}${r.anders ? ` (max ${r.maxGraden}°, ${r.maxPosM} m; ${r.welke.join(', ')}…)` : ''}; spoor vers ${r.versH30}${r.zelfdeSpoor ? '' : ` ≠ gebruikt ${r.gebruiktH30}`}`,
      'spoor identiek, alles exact gelijk (ulp 0)', ok ? 'GROEN' : 'ROOD', (r.zelfdeSpoor ? 0 : 1) + r.ulp);
  }
  // (h) pijltjes tijdens een zet
  if (cur.pijl) {
    const p = cur.pijl, b = base?.pijl, who = `${short(PIJL.file)} s${PIJL.seed} zet ${PIJL.zet}`;
    row('h pijltjes', `${who}: opnieuw gepland tijdens de zet`, b && `${b.herpland}× (heupdoel ${b.heupVerschuifCm} cm)`, `${p.herpland}× (heupdoel ${p.heupVerschuifCm} cm)`,
      '≥ 1 (anders test hij niets)', p.herpland >= 1 && !p.geweigerd ? 'GROEN' : 'ROOD');
    row('h pijltjes', `${who}: erdoor wand (beelden)`, b?.erdoor, p.erdoor, `≤ ${GRENS.erdoor}`, p.erdoor <= GRENS.erdoor ? 'GROEN' : 'ROOD');
    const relP = (regel, k, d) => row('h pijltjes', `${who}: ${regel}`, b?.[k], p[k], `≤ nul + ${d}`, b?.[k] == null ? 'NIEUW' : p[k] <= b[k] + d ? 'GROEN' : 'ROOD');
    relP(`onmogelijk (beelden van ${p.beelden})`, 'onmogelijk', GRENS.pijlOnm);
    relP('echte sprongen', 'sprongen', GRENS.sprongen);
    row('h pijltjes', `${who}: grootste sprong °`, b?.sprongMax, p.sprongMax, `≤ ${GRENS.sprongMax}`, p.sprongMax <= GRENS.sprongMax ? 'GROEN' : 'ROOD');
    relP('vangnet (beelden)', 'vangnet', GRENS.vangnet);
    row('h pijltjes', `${who}: spoor`, b?.spoor, p.spoor, 'identiek', !b ? 'NIEUW' : b.spoor === p.spoor ? 'GROEN' : 'ROOD');
  }
  // (f) alleen ter info
  for (const [f, t] of Object.entries(cur.eersteBeeld || {})) {
    const b = base?.eersteBeeld?.[f];
    row('f tijd', `${short(f)}: eerste beeld van een zet ms p50/p90/max`, b && `${b.p50}/${b.p90}/${b.max}`, `${t.p50}/${t.p90}/${t.max}`, 'info', 'INFO');
  }
  // langste aanroep van update() (= langste beeld voor het lichaam; doel audit stap 6: ≤ 33 ms) en hoeveel beelden het lichaam
  // bleef staan terwijl het een nieuwe stand uitrekende (per zet: mediaan / max)
  const per = {};
  for (const [k, p] of Object.entries(cur.spel || {})) {
    if (!p.aanroepMs) continue;
    const f = k.split('|')[0], o = (per[f] ||= { max: 0, p99: 0, wp50: 0, wmax: 0 });
    o.max = Math.max(o.max, p.aanroepMs.max); o.p99 = Math.max(o.p99, p.aanroepMs.p99);
    o.wp50 = Math.max(o.wp50, p.wachtBeelden.p50); o.wmax = Math.max(o.wmax, p.wachtBeelden.max); o.budget = p.aanroepMs.budget;
  }
  for (const [f, o] of Object.entries(per)) {
    row('f tijd', `${short(f)}: langste aanroep ms (p99 / max; budget ${o.budget}); wachtbeelden per zet p50/max`, '–',
      `${r2(o.p99)} / ${r2(o.max)}; ${o.wp50}/${o.wmax}`, 'doel ≤ 33 ms', 'INFO');
  }
  row('f tijd', 'wand maken ms (seeds)', base?.wandMs && JSON.stringify(base.wandMs), JSON.stringify(cur.wandMs), 'info', 'INFO');
  const sumMs = (sp) => sp && Math.round(Object.values(sp).reduce((a, p) => a + (p.ms || 0), 0) / 1000);
  row('f tijd', 'afspelen samen s / meetlat s', base && `${sumMs(base.spel)} / ${base.meetlatS ?? '–'}`, `${sumMs(cur.spel)} / ${cur.meetlatS ?? '–'}`, 'info', 'INFO');
  row('f tijd', 'hele run s', base?.s, cur.s, 'info', 'INFO');
  return rows;
}

// Tabel als tekst (voor in een verslag): alleen ROOD, of alles
export function table(res = lastResult, { all = true } = {}) {
  const rows = (res?.rows || []).filter((r) => all || r.status === 'ROOD' || r.status === 'BEKEND');
  return rows.map((r) => `${r.status.padEnd(6)} | ${r.groep} | ${r.regel} | nul ${r.nul} | nu ${r.nu} | ${r.grens}${r.reden ? ' | ' + r.reden : ''}`).join('\n');
}
