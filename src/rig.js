// Herbruikbare stukken om een Mixamo-personage aan de wand te zetten:
// two-bone IK, botsing met de wand, grip van de hand, voetplaatsing.
// Wand: wallShape.js (vorm); greep: greepframe (frame.js, hold.frame – op de natuurlijke wand de wereld: wand = vlak z = 0,
// klimmer aan de +z kant, kijkt naar -z); stand: standframe van de klimmer (frame.js).
// Gebruikt door de laatste stappen van de keten (stance.js, body/*.js, rigClimber.js): waar pols en enkel op een greep
// komen (wristTarget, footTargets), botsingen (penetration), grip van de vingers, botnamen (findBones).
import * as THREE from 'three';
import { gripPoint, GRIP, HOLD_RADIUS } from './holds.js';
import { segDist } from './util.js';
import { wall } from './wallShape.js';
import { holdFrame, IDENT } from './frame.js';

const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _bq = new THREE.Quaternion();
export const wp = (o) => o.getWorldPosition(new THREE.Vector3());
const clamp1 = (x) => Math.max(-1, Math.min(1, x));

// Draai een bot met een rotatie in wereldcoördinaten
export function rotateWorld(bone, q) {
  bone.parent.getWorldQuaternion(_pq);
  bone.getWorldQuaternion(_bq);
  bone.quaternion.copy(_pq.invert().multiply(q.clone().multiply(_bq)));
  bone.updateMatrixWorld(true);
}

// Klassieke analytische two-bone IK (schouder-elleboog-pols of heup-knie-enkel).
// Het buigvlak blijft dat van de animatie.
export function twoBoneIK(upper, lower, end, target) {
  const a = wp(upper), b = wp(lower), c = wp(end);
  const lab = a.distanceTo(b), lcb = b.distanceTo(c);
  const lat = THREE.MathUtils.clamp(a.distanceTo(target), 0.01, lab + lcb - 0.001);
  const ac = c.clone().sub(a).normalize(), ab = b.clone().sub(a).normalize();
  const ba = a.clone().sub(b).normalize(), bc = c.clone().sub(b).normalize();
  const acab0 = Math.acos(clamp1(ac.dot(ab))), babc0 = Math.acos(clamp1(ba.dot(bc)));
  const acab1 = Math.acos(clamp1((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat)));
  const babc1 = Math.acos(clamp1((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb)));
  const axis = new THREE.Vector3().crossVectors(ac, ab);
  if (axis.lengthSq() > 1e-8) {
    axis.normalize();
    rotateWorld(upper, _q.setFromAxisAngle(axis, acab1 - acab0));
    rotateWorld(lower, _q.setFromAxisAngle(axis, babc1 - babc0));
  }
  const from = wp(end).sub(a).normalize(), to = target.clone().sub(a).normalize();
  rotateWorld(upper, _q.setFromUnitVectors(from, to));
}

// Sleutelbeen: vanaf de rustpositie `bind` omhoog draaien met hoek `raise` (rad), zodat de schouder meegaat
// als de arm boven het hoofd gaat (scapulohumeraal ritme: ~1/3 van de armheffing boven ~30°).
// up = "omhoog" (F: omhoog langs de wand, standframe v; later t.o.v. de romp).
export function raiseClavicle(clav, bind, raise, up = IDENT.y) {
  clav.quaternion.copy(bind);
  clav.updateMatrixWorld(true);
  if (raise <= 0) return;
  const p = wp(clav), arm = wp(clav.children.find((x) => x.isBone) || clav);
  const v = arm.sub(p).normalize();
  const to = v.clone().multiplyScalar(Math.cos(raise)).addScaledVector(up, Math.sin(raise)).normalize();
  rotateWorld(clav, _q.setFromUnitVectors(v, to));
}

// Draai `bone` zodat `child` minstens op afstand minZ van de wand blijft. (F: de draai rekent met het raakvlak van het
// standframe F – been zonder greep, vallen; ruw, bij hangen in het dak (stap e) te vervangen.)
export function keepOut(bone, child, minZ, F = IDENT) {
  const p = F.toLocal(wp(bone)), c = F.toLocal(wp(child));
  if (wall.dist(F.toWorld(c)) >= minZ) return;
  const len = p.distanceTo(c);
  const dz = minZ - p.z;
  const r = Math.sqrt(Math.max(len * len - dz * dz, 1e-6));
  const flat = new THREE.Vector2(c.x - p.x, c.y - p.y);
  if (flat.lengthSq() < 1e-8) flat.set(0, -1);
  flat.setLength(r);
  const want = new THREE.Vector3(p.x + flat.x, p.y + flat.y, minZ);
  const from = F.dirToWorld(c.sub(p).normalize()), to = F.dirToWorld(want.sub(p).normalize());
  rotateWorld(bone, _q.setFromUnitVectors(from, to));
}

// Richt een bot zodat de richting bot→kind naar `dir` wijst
export function aim(bone, child, dir, amount = 1) {
  const from = wp(child).sub(wp(bone)).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(from, dir.clone().normalize());
  rotateWorld(bone, new THREE.Quaternion().slerp(q, amount));
}

// ---------- Botsingen lichaam ↔ wand en grepen ----------
// Lichaamsdelen zijn "worsten" (lijnstuk + dikte), grepen bollen. Wand: zie wallShape.js (nu het vlak z = 0).
// Grepen in de buurt: één filter (3D, werkt ook op een dak of knik) – alleen om te versnellen. Een greep verder dan
// (afstand tot het midden van het lijnstuk) − (halve lengte) > dikte + NEAR_PAD kan het lijnstuk niet raken (NEAR_PAD ≥ de
// grootste greepstraal HOLD_RADIUS), dus ruimer filteren verandert de uitkomst niet.
const NEAR_PAD = 0.1;
// Grepen binnen afstand R van punt c (houding per stand en geplande overgang: rond het bekken, ruim genoeg voor romp en benen)
export const NEAR_BODY = 2.5;
export const holdsNear = (holds, c, R = NEAR_BODY) => holds.filter((h) => h.pos.distanceToSquared(c) < R * R);
const _mid = new THREE.Vector3();
// Hoe diep steekt lijnstuk a-b (dikte r) in de wand en in een greep? skip = grepen die dit deel mag raken.
export function penetration(a, b, r, holds, skip) {
  const wallD = wall.depth(a, b, r);
  let hold = 0;
  _mid.addVectors(a, b).multiplyScalar(0.5);
  const reach = a.distanceTo(b) / 2 + r + NEAR_PAD, reach2 = reach * reach;
  for (const h of holds) {
    if (h.pos.distanceToSquared(_mid) > reach2 || (skip && skip.includes(h))) continue;
    const d = r + HOLD_RADIUS[h.type] - segDist(h.pos, a, b);
    if (d > hold) hold = d;
  }
  return { wall: wallD, hold, depth: Math.max(wallD, hold) };
}
// Dikte (straal, m) van elke worst: één tabel voor iedereen die het lichaam als worsten ziet (pose, vangnet wallSafe, planKeys,
// voetstand, stance.js, meetlat). Nog voor alle personages dezelfde (diktes per personage = later).
export const SEG_R = { romp: 0.12, borst: 0.11, hoofd: 0.1, bovenarm: 0.05, onderarm: 0.04, dij: 0.075, scheen: 0.055, voet: 0.04 };
// [bovenste, onderste] worst van een arm of been
export const LIMB_R = { arm: [SEG_R.bovenarm, SEG_R.onderarm], leg: [SEG_R.dij, SEG_R.scheen] };
// De lichaamsdelen van een Mixamo-personage als worsten: [naam, begin, eind, dikte, ledemaat (of null)]
export function bodySegments(B) {
  const segs = [
    ['romp', wp(B.hips), wp(B.body[1][0]), SEG_R.romp, null],
    ['borst', wp(B.body[1][0]), wp(B.neck || B.body[2][0]), SEG_R.borst, null],
    ['hoofd', wp(B.body[2][0]), wp(B.body[2][0]), SEG_R.hoofd, null],
  ];
  for (const n of ['lh', 'rh']) {
    const [s, e, w] = B[n].map(wp);
    segs.push(['bovenarm', s, e, SEG_R.bovenarm, null], ['onderarm', e, w, SEG_R.onderarm, n]);
  }
  for (const n of ['lf', 'rf']) {
    const [h, k, f, t] = B[n].map(wp);
    segs.push(['dij', h, k, SEG_R.dij, null], ['scheen', k, f, SEG_R.scheen, n], ['voet', f, t, SEG_R.voet, n]);
  }
  return segs;
}

// ---------- Grepen ----------
// Doos van de greep IN ZIJN GREEPFRAME (frame.js; natuurlijke wand = wereld), één keer per greep uitgerekend: bounding box
// van de geometrie × (frame⁻¹ · matrixWorld), zoals Box3.setFromObject (op de natuurlijke wand exact die); opnieuw als de greep
// verplaatst is. Niet aanpassen: wie de doos wil vergroten, maakt een kopie.
const _boxes = new WeakMap();
export function holdBox(hold) {
  const mesh = hold.mesh, F = holdFrame(hold);
  mesh.updateWorldMatrix(false, false);
  const c = _boxes.get(mesh), e = mesh.matrixWorld.elements;
  if (c && c.F === F && c.m.every((v, i) => v === e[i])) return c.box;
  let box;
  if (F.ident) box = new THREE.Box3().setFromObject(mesh);
  else {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const g = mesh.geometry.boundingBox, p = new THREE.Vector3();
    box = new THREE.Box3();
    for (let k = 0; k < 8; k++) {
      p.set(k & 1 ? g.max.x : g.min.x, k & 2 ? g.max.y : g.min.y, k & 4 ? g.max.z : g.min.z).applyMatrix4(mesh.matrixWorld);
      box.expandByPoint(F.toLocal(p, p));
    }
  }
  _boxes.set(mesh, { box, F, m: e.slice() });
  return box;
}
// Greep in zijn frame: middelpunt (frame-coördinaten) – op de natuurlijke wand hold.pos zelf
const holdLocal = (hold, F) => (F.ident ? hold.pos : F.toLocal(hold.pos));

// Polspositie: knokkels bij de bovenrand van de greep, zodat de vingers erover haken
// Delen twee handen (of voeten) dezelfde greep ("matchen"), dan krijgt elk zijn eigen helft:
// side = -1 links, +1 rechts, shared = true als de andere hand/voet op dezelfde greep zit.
function sideX(box, side, shared) {
  const cx = (box.min.x + box.max.x) / 2;
  if (!shared) return cx;
  const quarter = Math.max((box.max.x - box.min.x) / 4, 0.045);
  return cx + side * quarter;
}
// Hoogte en afstand tot de wand komen uit gripPoint (holds.js): exact het punt waar de spelregels mee rekenen.
// (alles in het greepframe, op het einde naar de wereld)
export function wristTarget(hold, side = 0, shared = false) {
  const F = holdFrame(hold), box = holdBox(hold), h = holdLocal(hold, F);
  const g = gripPoint(h.x, h.y, hold.type, true);
  return F.toWorld(new THREE.Vector3(sideX(box, side, shared), g.y, g.z));
}
// ---------- Voet: drie standen op een greep ----------
// Echte voettechniek: op de TENEN (voet recht naar de wand; recht onder het lichaam), op de BINNENKANT (voet bijna
// evenwijdig met de wand, tenen naar buiten: kikkerstand, knie opzij) of op de BUITENKANT (tenen naar binnen:
// ingedraaide heup, drop knee/backstep). De voet draait daarbij rond de bal van de voet (ToeBase-bot): op de
// binnenkant staat de enkel ~12 cm meer naar binnen en ~4 cm dichter bij de wand dan op de tenen.
// psi = draaiing van de voet rond de verticale as t.o.v. "tenen recht de wand in", in graden (+ = tenen naar buiten).
export const FOOT_EDGE = 75; // binnen-/buitenkant: voet ~evenwijdig met de wand, hiel iets van de wand af
export const FOOT_VARIANTS = { tenen: 0, binnen: FOOT_EDGE, buiten: -FOOT_EDGE };
export const footVariant = (psi) => (Math.abs(psi) < 1 ? 'tenen' : psi > 0 ? 'binnen' : 'buiten');
const TOE_VEC = new THREE.Vector3(0, -0.06, -0.11); // tenen-variant (zoals vroeger): enkel → tenen
const TOE_PITCH = Math.atan2(-TOE_VEC.y, -TOE_VEC.z); // voet ~29° naar beneden (hiel iets hoger dan de bal)
const EDGE_ON = 0.015; // m: de rand van de schoen staat zoveel achter de voorkant van de greep (op de greep)

// Voetmaten uit het skelet (aanroepen in T-pose): lengte enkel → bal van de voet (ToeBase) en de halve breedte van de
// voorvoet aan de binnen- en buitenkant (gemeten vanaf het ToeBase-bot).
// Breedte zit niet in het skelet. SCHATTING: voetlengte = 1,25 × (enkel → teentop, horizontaal; hiel ≈ 20% van de
// voet achter de enkel) of 2 × (enkel → bal) zonder teentop-bot; voetbreedte ≈ 0,39 × voetlengte (ANSUR II:
// 9,4/24,4 cm vrouwen, 10,3/27,0 cm mannen); het ToeBase-bot ligt op 40% van de breedte vanaf de binnenkant
// (gemeten op de X Bot-mesh: 4,2 / 6,3 cm).
export function footSize(B) {
  const out = { len: 0, med: 0, lat: 0, foot: 0 };
  for (const n of ['lf', 'rf']) {
    const [, , A, T] = B[n].map((b) => b && wp(b));
    let end = null; // teentop (Megan heeft eerst nog een dubbel bot ToeBase_1)
    if (B[n][3]) B[n][3].traverse((c) => { if (!end && c.isBone && /Toe_End$/.test(c.name)) end = c; });
    const flat = (v) => Math.hypot(v.x - A.x, v.z - A.z);
    const foot = end ? 1.25 * flat(wp(end)) : 2 * flat(T);
    out.len += A.distanceTo(T) / 2;
    out.foot += foot / 2;
  }
  const breadth = 0.39 * out.foot;
  out.med = 0.4 * breadth;
  out.lat = 0.6 * breadth;
  return out;
}

// Voet op de greep: enkel en tenen voor voetstand psi (zie boven). psi = 0 (of geen voetmaten): op de tenen, exact
// zoals vroeger (enkel = gripPoint, de punt waar de spelregels mee rekenen). Tussenwaarden (een voet die draait)
// verlopen vloeiend: de bal van de voet schuift van de tenen- naar de randstand, de enkel draait eromheen.
// Geeft { ankle, toe, psi, ball }.
// (alles in het greepframe – tenen "omlaag en de wand in" = t.o.v. de greep –, op het einde naar de wereld)
export function footTargets(hold, side = 0, shared = false, psi = 0, foot = null) {
  const F = holdFrame(hold), r = footLocal(hold, F, side, shared, psi, foot);
  if (F.ident) return r;
  for (const k of ['ankle', 'toe', 'ball']) if (r[k]) F.toWorld(r[k], r[k]);
  return r;
}
function footLocal(hold, F, side, shared, psi, foot) {
  const box = holdBox(hold), h = holdLocal(hold, F);
  const cx = sideX(box, side, shared);
  const g = gripPoint(h.x, h.y, hold.type, false);
  const ankle = new THREE.Vector3(cx, g.y, g.z);
  if (!psi || !foot || !side) return { ankle, toe: ankle.clone().add(TOE_VEC), psi: 0 };
  const s = Math.sign(side), cp = Math.cos(TOE_PITCH), sp = Math.sin(TOE_PITCH), L = foot.len;
  const dirOf = (a) => new THREE.Vector3(s * Math.sin(a) * cp, -sp, -Math.cos(a) * cp);
  const ball0 = ankle.clone().addScaledVector(dirOf(0), L); // bal van de voet op de tenen-variant
  // randstand: de binnen- (of buiten)rand van de voorvoet op de greep, de bal van de voet een halve voetbreedte
  // ernaast (van de rand weg, loodrecht op de voet)
  const e = Math.sign(psi), pe = (FOOT_EDGE * Math.PI) / 180, w = e > 0 ? foot.med : foot.lat;
  const front = g.z - GRIP.foot.out;
  const ballE = new THREE.Vector3(cx + e * s * w * Math.cos(pe), ball0.y, front - EDGE_ON + w * Math.sin(pe));
  const ball = ball0.lerp(ballE, Math.min(1, Math.abs(psi) / FOOT_EDGE));
  const d = dirOf((psi * Math.PI) / 180);
  const a = ball.clone().addScaledVector(d, -L);
  return { ankle: a, toe: a.clone().addScaledVector(d, TOE_VEC.length()), psi, ball };
}

// ---------- Skelet ----------
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];
export function findBones(character) {
  const g = (n) => character.getObjectByName('mixamorig' + n);
  const B = {
    hips: g('Hips'),
    body: [[g('Hips'), 0.2], [g('Spine2'), 0.2], [g('Head'), 0.16]],
    lh: [g('LeftArm'), g('LeftForeArm'), g('LeftHand')],
    rh: [g('RightArm'), g('RightForeArm'), g('RightHand')],
    lf: [g('LeftUpLeg'), g('LeftLeg'), g('LeftFoot'), g('LeftToeBase')],
    rf: [g('RightUpLeg'), g('RightLeg'), g('RightFoot'), g('RightToeBase')],
  };
  // rustpositie (T-pose) van arm- en beenbotten, om draaiing om de eigen as te kunnen begrenzen
  B.clav = { lh: g('LeftShoulder'), rh: g('RightShoulder') };
  // Romp, nek en hoofd met hun rustpositie (T-pose = rechte rug), om de slappe hang-animatie te kunnen
  // vervangen door een actieve houding. Ook dubbele botten (Megan: Spine1_1, Spine1_2, …).
  B.torso = [];
  character.traverse((o) => {
    if (o.isBone && /^mixamorig(Hips|Spine|Neck|Head)\d*(_\d+)?$/.test(o.name)) B.torso.push([o, o.quaternion.clone()]);
  });
  B.neck = g('Neck');
  B.head = g('Head');
  B.bind = new Map();
  for (const n of ['lh', 'rh', 'lf', 'rf']) for (const bone of B[n]) if (bone) B.bind.set(bone, bone.quaternion.clone());
  for (const bone of Object.values(B.clav)) if (bone) B.bind.set(bone, bone.quaternion.clone());
  for (const [k, s] of [['lh', 'Left'], ['rh', 'Right']]) {
    const chains = [];
    for (const f of FINGERS) {
      const bonesF = [1, 2, 3].map((i) => g(`${s}Hand${f}${i}`));
      if (bonesF.some((x) => !x)) continue;
      chains.push({ name: f, bones: bonesF, base: bonesF.map((x) => x.quaternion.clone()), tip: g(`${s}Hand${f}4`) || bonesF[2] });
    }
    const thumbBones = [2, 3].map((i) => g(`${s}HandThumb${i}`)).filter(Boolean);
    B[k + 'Grip'] = {
      hand: g(s + 'Hand'), mid: g(`${s}HandMiddle1`), index: g(`${s}HandIndex1`), pinky: g(`${s}HandPinky1`),
      chains, thumb: { bones: thumbBones, base: thumbBones.map((x) => x.quaternion.clone()) }, curl: null,
    };
  }
  return B;
}

// Grip: hand met handpalm naar de wand, vingers krullen tot ze de greep raken.
// hold = null → open hand (tijdens het reiken), `open` 0..1 hoe ver geopend.
// Gewenste handstand op een greep: hand plat tegen de muur, vingers omhoog (en iets over de greep naar de wand);
// bij de linkerhand wijst de duimkant (wijsvinger) naar rechts (+x). `want` = {fingers, thumb} vervangt dit
// (bv. de stand binnen het bereik van pols en onderarm, zie anatomy.js handWithin).
export const GRIP_FINGERS = new THREE.Vector3(0, 1, -0.25).normalize();
export const gripThumb = (side) => new THREE.Vector3(-side, 0, 0);
// Gewenste vingerrichting en duimkant op greep `hold` (in zijn greepframe: vingers langs de pakrichting, iets de wand in), of
// zonder greep in frame F (standframe). Natuurlijke wand: GRIP_FINGERS / gripThumb zelf.
export function gripDirs(hold, side, F = IDENT) {
  const H = hold ? holdFrame(hold) : F;
  if (H.ident) return { fingers: GRIP_FINGERS, thumb: gripThumb(side) };
  return { fingers: H.dirToWorld(GRIP_FINGERS), thumb: H.dirToWorld(gripThumb(side)) };
}
// (zelfde als rij [vingers, duim], om mee te geven aan solveArm)
export const gripPair = (hold, side, F = IDENT) => { const d = gripDirs(hold, side, F); return [d.fingers, d.thumb]; };
// F = frame zonder greep (standframe van de klimmer)
export function grip(g, side, hold, open = 0, wantDir = null, F = IDENT) {
  const { hand, mid, index, pinky, chains, thumb } = g;
  const basisOf = (fing, acr) => {
    const x = acr.clone().addScaledVector(fing, -acr.dot(fing)).normalize();
    const z = new THREE.Vector3().crossVectors(x, fing);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, fing, z));
  };
  const cur = basisOf(wp(mid).sub(wp(hand)).normalize(), wp(index).sub(wp(pinky)).normalize());
  const gd = wantDir || gripDirs(hold, side, F);
  const want = basisOf(gd.fingers, gd.thumb);
  const q = want.multiply(cur.invert());
  // (met een handstand binnen het polsbereik (wantDir) altijd helemaal; anders tijdens het reiken half losgelaten)
  rotateWorld(hand, new THREE.Quaternion().slerp(q, wantDir ? 1 : 1 - open * 0.5));

  if (!g.curl) g.curl = measureCurl(chains[0], hold ? holdFrame(hold) : F);
  const { axis, sign } = g.curl;
  const setCurl = (ch, c) => {
    ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]).multiply(_q.setFromAxisAngle(axis, c * sign * [1, 1, 0.8][i])));
    ch.bones[0].updateMatrixWorld(true);
  };
  if (!hold) {
    for (const ch of chains) setCurl(ch, 0.35 * (1 - open));
  } else {
    const box = holdBox(hold).clone().expandByScalar(0.006), H = holdFrame(hold); // (doos in het greepframe)
    const inside = (ch, c) => { setCurl(ch, c); return box.containsPoint(H.toLocal(wp(ch.tip))); };
    for (const ch of chains) {
      let lo = 0, hi = 1.5;
      if (inside(ch, lo)) { setCurl(ch, 0); continue; }
      if (!inside(ch, hi)) { setCurl(ch, 1.1); continue; }
      for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (inside(ch, m)) hi = m; else lo = m; }
      setCurl(ch, hi);
    }
  }
  thumb.bones.forEach((bn, i) => bn.quaternion.copy(thumb.base[i]).multiply(_q.setFromAxisAngle(axis, (hold ? 0.4 : 0.1) * sign)));
  hand.updateMatrixWorld(true);
}

// Welke lokale as + richting buigt een vinger (vingertop naar beneden en naar de wand)? Gemeten bij de eerste greep, met de
// hand in grijpstand: "beneden" en "de wand in" in het frame H van die greep (natuurlijke wand: −y en −z).
function measureCurl(ch, H = IDENT) {
  let best = null;
  for (const axis of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) {
    for (const sign of [1, -1]) {
      ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]));
      ch.bones[0].updateMatrixWorld(true);
      const before = wp(ch.tip);
      ch.bones.forEach((bn, i) => bn.quaternion.copy(ch.base[i]).multiply(_q.setFromAxisAngle(axis, 0.6 * sign)));
      ch.bones[0].updateMatrixWorld(true);
      const d = H.dirToLocal(wp(ch.tip).sub(before));
      const score = -d.y - d.z;
      if (!best || score > best.score) best = { axis, sign, score };
    }
  }
  return best;
}
