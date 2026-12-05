// Gouden houdingen: bekende menselijke standen met een VERWACHT oordeel (gewoon / extreem maar menselijk /
// onmogelijk) en de bron of reden. De verwachtingen zijn opgeschreven vóór het gewrichtsmodel (src/anatomy.js) ze
// beoordeelde – anders test je het model tegen zichzelf. Een houding wordt op het echte skelet gezet met
// Anatomy.setFrame, beschreven zoals een mens ze zou beschrijven (richting van dij/scheen/bovenarm/onderarm in het
// assenstelsel van het bekken of de borst), niet in de hoeken van het model.
//
// In de console van het spel:
//   const AT = await import('/tools/anatomyTest.js');
//   AT.run()            → huidig personage: { ok, totaal, fouten, tabel }
//   await AT.runAll()   → alle volwassen personages (laadt de modellen apart, raakt het spel niet)
//
// Coördinaten: [opzij (naar buiten), omhoog, naar voren] t.o.v. het bekken (benen) of de borst (armen), voor de
// rechterkant; links wordt gespiegeld getest (beide moeten het verwachte oordeel krijgen).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Anatomy, LIM } from '../src/anatomy.js';
import { findBones, rotateWorld } from '../src/rig.js';

const D = Math.PI / 180;
const SIDE = { lh: -1, rh: 1, lf: -1, rf: 1 };
const LEVEL = ['gewoon', 'extreem', 'onmogelijk'];
export const ADULTS = ['Megan.glb', 'Sophie.glb', 'ErikaArcher.glb', 'Ninja.glb', 'XBot.glb'];

// dij-richting met klinische buiging/spreiding (ISB: eerst buigen in het sagittale vlak, dan opzij)
const fa = (flex, abd) => [Math.sin(abd * D), -Math.cos(abd * D) * Math.cos(flex * D), Math.cos(abd * D) * Math.sin(flex * D)];
// zittend (heup 90°, knie 90°): scheen recht omlaag, voet x° naar binnen (exorotatie) of naar buiten (endorotatie)
// gezwaaid – precies zoals een kinesitherapeut heuprotatie zittend meet (scheen = goniometerarm)
const sitRot = (x) => [Math.sin(x * D), -Math.cos(x * D), 0];          // + = voet naar buiten = endorotatie
// buiklig (heup 0°, knie 90°): scheen wijst naar achter (= plafond), voet naar binnen = exorotatie
const proneRot = (x) => [Math.sin(x * D), 0, -Math.cos(x * D)];        // + = voet naar buiten = endorotatie
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };

// leg: thigh = richting heup→knie; knee = kniebuiging (scheen buigt naar achter t.o.v. de voorkant van de dij);
//      shank = richting knie→enkel (dan volgt de voorkant van de dij uit het kniescharnier); front = voorkant van
//      de dij (standaard zo veel mogelijk "omhoog/voren" = geen rotatie); dorsi = enkel (+ = tenen omhoog).
// arm: upper = richting schouder→elleboog; forearm = elleboog→pols (dan volgt de voorkant van de bovenarm uit het
//      elleboogscharnier); front = voorkant bovenarm bij een gestrekte arm.
export const POSES = [
  // ---------- Benen ----------
  { id: 'staan', limb: 'leg', expect: 'gewoon', why: 'anatomische nulstand',
    thigh: [0, -1, 0], knee: 0, front: [0, 0, 1] },
  { id: 'zitten, knieën dicht', limb: 'leg', expect: 'gewoon', why: 'alledaags; heup 90° < AAOS 120–128°, knie 90° < 135°',
    thigh: fa(90, 0), shank: [0, -1, 0] },
  { id: 'zitten, knieën 45° open', limb: 'leg', expect: 'gewoon', why: 'alledaagse zithouding (analyse §1: nu ten onrechte "te ver")',
    thigh: fa(90, 45), shank: [0, -1, 0] },
  { id: 'zittend exorotatie 30°', limb: 'leg', expect: 'gewoon', why: 'Han e.a. 2015 zittend ER 42 ± 8°; AAOS-tabel 44 ± 8°',
    thigh: fa(90, 0), shank: sitRot(-30) },
  { id: 'zittend exorotatie 55°', limb: 'leg', expect: 'extreem', why: 'boven het gemiddelde 42–44°, onder gemiddelde + 2 SD (~60°)',
    thigh: fa(90, 0), shank: sitRot(-55) },
  { id: 'zittend endorotatie 75°', limb: 'leg', expect: 'onmogelijk', why: 'Han 2015 zittend IR 43 ± 8° → 75° is > +3 SD',
    thigh: fa(90, 0), shank: sitRot(75) },
  { id: 'buiklig exorotatie 45°', limb: 'leg', expect: 'gewoon', why: 'Han 2015 buiklig ER 51 ± 11° (gestrekte heup draait verder naar buiten dan zittend)',
    thigh: fa(0, 0), shank: proneRot(-45) },
  { id: 'zittend, scheen recht omhoog (dij 180° verdraaid)', limb: 'leg', expect: 'onmogelijk', why: 'knie zou achterstevoren buigen; heuprotatie ver buiten elk bereik',
    thigh: fa(90, 0), shank: [0, 1, 0] },
  { id: 'kikker: heup 80° gebogen, 70° opzij, scheen recht omlaag', limb: 'leg', expect: 'extreem', why: 'klimtechniek/frog stretch: lenige klimmers en dansers, niet de gemiddelde volwassene',
    thigh: fa(80, 70), shank: [0, -1, 0] },
  { id: 'diepe hurk (heup 115°, knie 150°, enkel 35°)', limb: 'leg', expect: 'extreem', why: 'boven de AAOS-norm (knie 135°, enkel 20°), maar wereldwijd dagelijkse rusthouding; enkel belast tot 39° (Baumbach 2014)',
    thigh: fa(115, 20), knee: 150, dorsi: 35 },
  { id: 'knie tegen de borst (heup 120°, knie 130°)', limb: 'leg', expect: 'gewoon', why: 'AAOS-tabel heupbuiging 128 ± 7° (met gebogen knie)',
    thigh: fa(120, 10), knee: 130 },
  { id: 'gestrekt been 60° omhoog', limb: 'leg', expect: 'gewoon', why: 'rechte-beentest: Boyd & Villa 2012 57 ± 17°; handboeken 70–90°',
    thigh: fa(60, 0), knee: 0 },
  { id: 'gestrekt been 85° omhoog', limb: 'leg', expect: 'extreem', why: 'rechte-beentest ruim boven het gemiddelde (hamstrings), lenige mensen halen het',
    thigh: fa(85, 0), knee: 0 },
  { id: 'gestrekt been 120° omhoog ("karatetrap")', limb: 'leg', expect: 'onmogelijk', why: 'Boyd 2012: > +3,5 SD; alleen getrainde dansers/vechtsporters',
    thigh: fa(120, 0), knee: 0 },
  { id: 'drop knee: heup 45°, knie naar binnen (endorotatie ~30°), knie 100°', limb: 'leg', expect: 'gewoon', why: 'klimtechniek; endorotatie 30° < norm 42–47°',
    thigh: fa(45, 10), knee: 100, rot: 30 },
  { id: 'knie 50° zijwaarts geknikt', limb: 'leg', expect: 'onmogelijk', why: 'knie is een scharnier: zijwaarts hoogstens enkele graden',
    thigh: fa(90, 0), front: [0, 1, 0], shank: [Math.sin(50 * D), -Math.cos(50 * D), 0] },
  { id: 'gestrekte knie, enkel 35° dorsaal', limb: 'leg', expect: 'onmogelijk', why: 'kuitspier over de knie: belast 25° [22–28] (Baumbach 2014)',
    thigh: [0, -1, 0], knee: 0, front: [0, 0, 1], dorsi: 35 },
  // Voetstand (stap 2). toe = richting van de tenen in het horizontale vlak van het bekken (0 = recht naar voren/de
  // wand in, + = naar buiten); scheenbeen en voet draaien samen zo gunstig mogelijk (scheenbeen eerst, tot zijn norm).
  { id: 'kikker op de binnenkant van de voet (tenen 70° naar buiten, zoals de knie)', limb: 'leg', expect: 'extreem',
    why: 'zelfde heupstand als de kikker hierboven (spreiden ~70° bij 80° buiging = lenige klimmer); de voet volgt de knie, dus scheenbeen en voet staan neutraal',
    thigh: fa(80, 70), shank: [0, -1, 0], toe: 70 },
  { id: 'kikker met de tenen recht de wand in (knie 70° opzij)', limb: 'leg', expect: 'onmogelijk',
    why: 'de voet moet ~70° naar binnen t.o.v. de knie: scheenbeen hoogstens ~25° (norm, 35° uiterst) + voet hoogstens ~15–25° (SCHATTING FOOT_YAW) = te weinig',
    thigh: fa(80, 70), shank: [0, -1, 0], toe: 0 },
  // ---------- Armen ----------
  { id: 'arm langs het lichaam, elleboog 90°', limb: 'arm', expect: 'gewoon', why: 'nulstand voor rotatie (klinisch)',
    upper: [0, -1, 0], forearm: [0, 0, 1] },
  { id: 'arm opzij, onderarm omhoog (exorotatie 90°)', limb: 'arm', expect: 'gewoon', why: 'L&H exorotatie 90° bij arm 90° opzij (werpstand)',
    upper: [1, 0, 0], forearm: [0, 1, 0] },
  { id: 'arm opzij, onderarm 150° naar achter gedraaid', limb: 'arm', expect: 'onmogelijk', why: 'ver voorbij exorotatie 90° (L&H)',
    upper: [1, 0, 0], forearm: [0, 0.5, -0.866] },
  { id: 'hand achter het hoofd, elleboog opzij', limb: 'arm', expect: 'gewoon', why: 'dagelijkse handeling (haar kammen/wassen)',
    upper: [0.87, 0.5, 0], forearm: unit([-0.85, 0.2, -0.45]) },
  { id: 'arm horizontaal 40° gekruist voor de borst', limb: 'arm', expect: 'gewoon', why: 'horizontaal sluiten 45° (Norkin & White)',
    upper: [-0.643, 0, 0.766], front: [0, 1, 0] },
  { id: 'hand op de andere schouder', limb: 'arm', expect: 'gewoon', why: 'dagelijkse handeling (oksel wassen)',
    upper: unit([-0.45, -0.2, 0.87]), forearm: unit([-0.6, 0.55, -0.58]) },
  { id: 'hand op de onderrug (arm achter de rug)', limb: 'arm', expect: 'gewoon', why: 'dagelijkse handeling (hemd in de broek steken)',
    upper: unit([0.15, -0.95, -0.27]), forearm: unit([-0.97, 0.1, -0.15]) },
  { id: 'arm recht omhoog', limb: 'arm', expect: 'gewoon', why: 'heffen 180° (AAOS)',
    upper: [0, 1, 0], front: [0, 0, 1] },
  { id: 'arm 45° voorbij verticaal over het hoofd', limb: 'arm', expect: 'onmogelijk', why: 'heffen gaat niet verder dan ~180° (AAOS); dit is 225° zonder de rug te buigen',
    upper: [-0.707, 0.707, 0], front: [0, 0, 1] },
  // ---------- Rug (borst t.o.v. bekken; stap 3) ----------
  // De draaiing wordt gelijk verdeeld over de rugwervelbotten tussen bekken en borst (Spine, Spine1, Spine2), om een
  // as van het bekken: rot = rond de lengteas (romp draaien), lat = rond de voor-achteras (zijwaarts buigen),
  // flex = rond de links-rechtsas (+ = voorover). Links/rechts = beide richtingen.
  // Bronnen: L&H (thoracolumbaal) draaien 30°, opzij 25°, buigen 45°, strekken 25°; Montgomery, Boocock & Hing (AUT):
  // zittende romprotatie met het bekken vast ~40° (vastzetten = +3,3° = +9%, dus ~37 → ~40°).
  { id: 'rug 20° gedraaid (bekken recht)', limb: 'spine', expect: 'gewoon', why: 'onder L&H 30° en ~40° gemeten met het bekken vast (Montgomery)',
    rot: 20 },
  { id: 'rug 70° gedraaid (bekken recht)', limb: 'spine', expect: 'onmogelijk', why: 'bijna het dubbele van ~40° gemeten met het bekken vast (Montgomery); L&H 30°',
    rot: 70 },
  { id: 'rug 20° zijwaarts gebogen', limb: 'spine', expect: 'gewoon', why: 'onder L&H 25°',
    lat: 20 },
  { id: 'rug 50° zijwaarts gebogen', limb: 'spine', expect: 'onmogelijk', why: 'het dubbele van L&H 25° (zonder het bekken te kantelen)',
    lat: 50 },
  { id: 'rug 30° voorover gebogen', limb: 'spine', expect: 'gewoon', why: 'onder L&H 45° (buigen)',
    flex: 30 },
];

const perp = (v, axis) => v.clone().addScaledVector(axis, -v.dot(axis)).normalize();

function poseLeg(an, B, n, p) {
  const s = SIDE[n], P = an.axes(B.hips), z = an.zero[n];
  const W = (v) => P.r.clone().multiplyScalar(s * v[0]).addScaledVector(P.u, v[1]).addScaledVector(P.f, v[2]).normalize();
  const d = W(p.thigh);
  let sd, at;
  if (p.shank) {
    sd = W(p.shank);
    at = p.front ? perp(W(p.front), d) : perp(sd, d).negate(); // scharnier: scheen buigt naar achter
  } else {
    // voorkant van de dij: meegedraaid met het buigen in het sagittale vlak (staan: naar voren, zitten: omhoog),
    // eventueel p.rot° naar binnen gedraaid (voorkant naar de middellijn = endorotatie)
    if (p.front) at = perp(W(p.front), d);
    else {
      const fl = Math.atan2(p.thigh[2], -p.thigh[1]);
      at = perp(W([0, Math.sin(fl), Math.cos(fl)]), d);
    }
    if (p.rot) {
      const med = P.r.clone().multiplyScalar(-s);
      const a1 = at.clone().applyAxisAngle(d, p.rot * D), a2 = at.clone().applyAxisAngle(d, -p.rot * D);
      at = a1.dot(med) > a2.dot(med) ? a1 : a2;
    }
    const k = (p.knee || 0) * D;
    sd = d.clone().multiplyScalar(Math.cos(k)).addScaledVector(at, -Math.sin(k)).normalize();
  }
  an.setFrame(B[n][0], d, at);
  const kf = Math.acos(Math.max(-1, Math.min(1, d.dot(sd))));
  const refS = kf < 1e-3 ? at.clone() : perp(at.clone().multiplyScalar(Math.cos(kf)).addScaledVector(d, Math.sin(kf)), sd);
  // Tenen in een gegeven richting (p.toe): hoeveel moet de voet t.o.v. het scheenbeen (zonder scheenbeendraaiing)
  // naar binnen draaien? Eerst draait het scheenbeen (tot zijn norm, bij deze kniebuiging), de rest de voet.
  let yaw = p.yaw || 0;
  if (p.toe !== undefined) {
    const medS = new THREE.Vector3().crossVectors(sd, refS).multiplyScalar(-s);
    const h = perp(W([Math.sin(p.toe * D), 0, Math.cos(p.toe * D)]), sd);
    const need = Math.atan2(h.dot(medS), h.dot(refS)) / D; // + = naar binnen
    const k = Math.min(1, kf / D / 90); // scheenbeen draait pas bij gebogen knie (zoals bounds)
    const kr = Math.max(-LIM.knee.er[0] * k, Math.min(LIM.knee.ir[0] * k, need));
    const r = kr * D;
    refS.copy(refS.clone().multiplyScalar(Math.cos(r)).addScaledVector(medS, Math.sin(r)));
    yaw = need - kr;
  }
  an.setFrame(B[n][1], sd, refS);
  // voet: t.o.v. de nulstand van dit model (T-pose = rechtop staan = anatomisch neutraal)
  const sh = an.axes(B[n][1]), as = perp(sh.f, sd), med = perp(sh.r.clone().multiplyScalar(-s), sd);
  const ph = (z.dorsi + (p.dorsi || 0)) * D, ps = (z.fyaw + yaw) * D;
  const toe = sd.clone().multiplyScalar(Math.cos(ph))
    .addScaledVector(as.clone().multiplyScalar(Math.cos(ps)).addScaledVector(med, Math.sin(ps)), Math.sin(ph)).normalize();
  an.setFrame(B[n][2], toe, sh.r, 'r');
}

function poseArm(an, B, n, p) {
  const s = SIDE[n], T = an.axes(an.chest);
  const W = (v) => T.r.clone().multiplyScalar(s * v[0]).addScaledVector(T.u, v[1]).addScaledVector(T.f, v[2]).normalize();
  const h = W(p.upper);
  const a = p.forearm ? W(p.forearm) : h.clone();
  const ab = p.forearm ? perp(a, h) : perp(W(p.front), h); // onderarm buigt naar de voorkant van de bovenarm
  an.setFrame(B[n][0], h, ab);
  const fl = Math.acos(Math.max(-1, Math.min(1, h.dot(a))));
  const thumb = fl < 1e-3 ? ab.clone() : perp(ab.clone().multiplyScalar(Math.cos(fl)).addScaledVector(h, -Math.sin(fl)), a);
  an.setFrame(B[n][1], a, thumb); // geen pronatie
  const hand = B[n][2];
  hand.quaternion.copy(B.bind.get(hand)); // pols neutraal
  hand.updateMatrixWorld(true);
}

// Rug: borst t.o.v. het bekken draaien, gelijk verdeeld over de rugwervelbotten (side 'r' / 'l' = beide richtingen)
export function spineChain(an, B) {
  const chain = [];
  for (let b = an.chest; b && b !== B.hips; b = b.parent) chain.unshift(b);
  return chain;
}
function poseSpine(an, B, side, p) {
  const chain = spineChain(an, B);
  // vanuit de T-pose (zoals de verwachting geschreven is), niet bovenop de rug zoals het spel hem toevallig zette:
  // anders hing de uitkomst af van de laatste stand (na een audit 62–63/66, stap 3b)
  const T0 = new Map(B.torso || []); // [bot, T-pose] van heup/rug/nek/hoofd (findBones in rig.js)
  for (const b of chain) if (T0.has(b)) b.quaternion.copy(T0.get(b));
  B.hips.updateMatrixWorld(true);
  const P = an.axes(B.hips), s = side === 'r' ? 1 : -1;
  // voorover = rond de rechteras zo dat "omhoog" naar voren kantelt (negatieve hoek, zie Anatomy.trunk)
  const parts = [[P.u, (p.rot || 0) * s], [P.f, (p.lat || 0) * s], [P.r, -(p.flex || 0)]];
  for (const [axis, deg] of parts) {
    if (!deg) continue;
    const q = new THREE.Quaternion().setFromAxisAngle(axis, (deg * D) / chain.length);
    for (const b of chain) rotateWorld(b, q);
  }
}

// Oordeel van het model voor één ledemaat: 0 gewoon, 1 extreem, 2 onmogelijk (oud model zonder niveaus: 'buiten')
function judge(an, n) {
  const v = an.violations().filter(([name]) => name.startsWith(n + '.'));
  if (!v.length) return { level: 0, v };
  const lv = v.some((x) => x[2] !== undefined) ? Math.max(...v.map((x) => x[2] || 1)) : -1;
  return { level: lv, v };
}

// Alle houdingen op één skelet (B, an); het skelet wordt daarna teruggezet.
export function testSkeleton(an, B, root) {
  const saved = [];
  root.traverse((o) => { if (o.isBone) saved.push([o, o.quaternion.clone()]); });
  const rows = [];
  try {
    for (const p of POSES) {
      const sides = { leg: ['rf', 'lf'], arm: ['rh', 'lh'], spine: ['r', 'l'] }[p.limb];
      for (const n of sides) {
        for (const [b, q] of saved) b.quaternion.copy(q);
        root.updateMatrixWorld(true);
        ({ leg: poseLeg, arm: poseArm, spine: poseSpine })[p.limb](an, B, n, p);
        const j = p.limb === 'spine' ? judge(an, 'rug') : judge(an, n);
        const got = j.level < 0 ? 'buiten' : LEVEL[j.level];
        const A = an.angles()[p.limb === 'spine' ? 'spine' : n];
        rows.push({ id: p.id, kant: n, verwacht: p.expect, model: got, ok: got === p.expect,
          te_ver: j.v.map((x) => `${x[0].replace(/^(lh|rh|lf|rf)\./, '')} +${x[1]}${x[2] === 2 ? '!' : ''}`).join(', '),
          hoeken: Object.fromEntries(Object.entries(A).map(([k, x]) => [k, Math.round(x)])) });
      }
    }
  } finally {
    for (const [b, q] of saved) b.quaternion.copy(q);
    root.updateMatrixWorld(true);
  }
  return rows;
}

const summary = (rows, who) => ({
  personage: who, ok: rows.filter((r) => r.ok).length, totaal: rows.length,
  fouten: rows.filter((r) => !r.ok).map((r) => `${r.id} [${r.kant}]: verwacht ${r.verwacht}, model ${r.model} (${r.te_ver || '-'})`),
  tabel: rows,
});

// Huidig personage in het spel
export function run() {
  const c = window.game.climber;
  if (!c.anat) return 'geen anatomisch model (stokpoppetje?)';
  const who = new URLSearchParams(location.search).get('char') || 'Megan.glb';
  return summary(testSkeleton(c.anat, c.B, c.character), who);
}

// Alle volwassen personages: modellen apart laden (T-pose), los van het spel
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
export async function runAll(files = ADULTS, { lenig } = {}) {
  const out = {};
  for (const f of files) {
    const ch = (await loader.loadAsync(new URL('../assets/models/' + f, import.meta.url).href)).scene;
    ch.traverse((o) => { o.name = o.name.replace(/^mixamorig\d*:?/, 'mixamorig'); });
    ch.scale.setScalar(0.01);
    ch.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    ch.updateMatrixWorld(true);
    const B = findBones(ch);
    const an = new Anatomy(ch, B);
    if (lenig !== undefined) an.lenig = lenig;
    out[f] = summary(testSkeleton(an, B, ch), f);
    ch.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); } });
  }
  // tabel houding × personage
  const tabel = {};
  for (const p of POSES) {
    tabel[p.id] = { verwacht: p.expect };
    for (const f of files) {
      const r = out[f].tabel.filter((x) => x.id === p.id);
      tabel[p.id][f.replace('.glb', '')] = r.every((x) => x.ok) ? 'ok' : r.map((x) => `${x.kant}:${x.model}`).join(' ');
    }
  }
  return { ok: files.every((f) => out[f].ok === out[f].totaal), perPersonage: Object.fromEntries(files.map((f) => [f, `${out[f].ok}/${out[f].totaal}`])), tabel, details: out };
}
