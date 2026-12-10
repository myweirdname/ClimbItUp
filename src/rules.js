import * as THREE from 'three';
import { gripWorld, shareOffset, holdRot } from './holds.js';
import { REACH as REACH_MAPS, Q as RQ } from './reach.js';
import { BODIES } from './bodies.js';
import { SIDE } from './util.js';
import { IDENT } from './frame.js';

/*
 * Spelregels: mag dit ledemaat naar die greep, en hoe staat het lichaam dan?
 *
 * Plaats in de keten: REGELS (dit bestand) → kaart (reach.js) → houding per stand (stance.js) → overgang
 * (body/transition.js) → beeld per beeld (rigClimber.js / stickClimber.js).
 *
 * Alleen rekenwerk, geen scène of meshes: het spel (Climber.check), de computerklimmer (beta.js) en later een routebouwer
 * gebruiken exact dezelfde regels. Een `Rules` hoort bij één lichaam (setBody: schouder-/heupgewricht t.o.v. het heupbot,
 * arm-/beenlengte, en de sleutel van zijn bereikbaarheidskaart). Zonder lichaam: de maten van het stokpoppetje.
 *
 * - plan(contacts): welke bekkenhouding (x, y, afstand tot de wand, draaien) zou een klimmer kiezen voor deze 4 grepen?
 *   Kost = anatomisch ongemak van de ledematen (opgezocht in de kaart van reach.js) + balans + romp/hoofd niet in de wand
 *   + inspanning + lichte voorkeur recht naar de wand. Kan een ledemaat niet (te ver, buiten zijn gewrichtsbereik, knie/
 *   elleboog in de wand), dan is p.viol > 0. Dezelfde grepen geven altijd dezelfde houding.
 * - solve(contacts, shift): zoals plan, maar het bekken zo dicht mogelijk bij plan + shift (pijltjes van de speler).
 * - check(limbs, hip, yaw, name, hold): de zetregel van het spel – reikt het ledemaat vanuit de huidige houding, en kan
 *   het lichaam daarna zo staan zonder te onnatuurlijk te worden?
 *
 * De rug staat in de regels recht; de houdingsoplosser per stand (stance.js) verfijnt daarna. Hij kan alles wat de regels
 * kunnen, dus wat de regels toelaten kan het zichtbare lichaam ook.
 */

export const LIMBS = ['lh', 'rh', 'lf', 'rf'];
export const isHand = (n) => n === 'lh' || n === 'rh';
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// De spelregels van check() op één plek, zodat de computerklimmer (beta.js) exact dezelfde gebruikt.
// comfort: grootste anatomische ongemak van een stand (plan, zelfde schaal als p.cost) – zie ANAT.
// reach: deel van de arm-/beenlengte waarbinnen de computerklimmer een greep bijzet (beta.js suggest).
export const RULES = { reach: 0.97, comfort: 2.5 };
// Gewichten en grenzen van de houdingsplanner. Het bekken (heupbot) heeft 4 vrijheden: x, y, afstand tot de wand z en
// draaien (yaw: + = rechterheup naar de wand, zoals stance.js).
export const ANAT = {
  bal: 60,          // per m² zwaartepunt (bekken) naast het balanspunt (10 cm = 0,6)
  yaw: 0.3,         // per (30°)² gedraaid (stance.js W.yaw)
  hit: 8,           // per cm romp/hoofd te dicht bij de wand (stance.js W.hit, MIN_Z)
  effort: 1,        // per (10 cm)² zwaartepunt verder dan 25 cm van de wand, met een voet op de wand (stance.js)
  pen: 20,          // ledemaat kan niet (bovenop de kost van de kaart): de zoektocht gaat er weg van
  scale: 0.05,      // p.cost = anatomische kost × scale (voor poseWeight in beta.js en RULES.comfort)
  zMin: 0.15, zMax: 0.6, yawMax: 60 * Math.PI / 180,
  gridY: 5, gridZ: [0.24, 0.34, 0.46], // grof raster van de planner (hoogte tussen hangend en staand, afstand tot de wand)
  tryTurn: 12,      // recht naar de wand kost meer dan dit (of kan niet): ook ingedraaid proberen
  turnSeed: 0.55,   // rad (~31°): beginpunt van het ingedraaide raster
  minStep: 0.004,   // m: fijnste stap van de lokale zoektocht (8 mm is sneller, maar dan liepen op seed 9 Sophie en
                    // Ninja vast – de wand is gevoelig voor kleine verschillen in de gekozen houding)
  violJoint: 0.05,  // viol (m) als een ledemaat buiten zijn gewrichtsbereik moet of in de wand botst
};
const APLAN = Object.fromEntries(['tx', 'ty', 'tz', 'L', 'U', 'F', 's'].map((k) => [k, new Float64Array(8)]));
const AMAP = new Array(8);
const _rf = new THREE.Vector3();
const DEG30 = Math.PI / 6;
const ASTEP = [0.08, 0.08, 0.06, 0.26];
const STICK = BODIES.stick; // standaardlichaam (= het stokpoppetje, stickClimber.js)
// Overgangscontrole (transition): tussenhoudingen van het bekken, en hoeveel standen (× 15°) een knie/elleboog per tussenhouding
// mag verder draaien (het bekken draait mee, dus ook de standen t.o.v. het bekken)
const TRANS_N = 6, TRANS_STEP = 2, ALL24 = (1 << 24) - 1;
const _tp = new THREE.Vector3();
const rot24 = (m, k) => ((m << k) | (m >>> (24 - k))) & ALL24;
const spread = (m, k) => { let o = m; for (let i = 1; i <= k; i++) o |= rot24(m, i) | rot24(m, 24 - i); return o; };

// Waar pols/enkel komt op deze greep (zie gripPoint in holds.js: zelfde punt als het zichtbare personage)
export function contactPoint(hold, name) {
  if (!hold.type) return hold.pos.clone().add(isHand(name) ? V(0, 0.03, 0.05) : V(0, 0.05, 0.07)); // oude routecode
  return gripWorld(hold, isHand(name)); // (wereld, via het greepframe)
}

// Ledematen die nu een greep vasthouden, als contacten { name, pos, hold } (limbs = Climber.limbs)
export function contactsOf(limbs) {
  return LIMBS.filter((n) => limbs[n].hold).map((n) => ({ name: n, pos: limbs[n].pos, hold: limbs[n].hold }));
}

export class Rules {
  constructor(body = null) {
    this.body = body;
    // Standframe (frame.js) van de klimmer: de regels rekenen erin (x opzij, y omhoog langs de wand, z van de wand weg – zoals
    // vroeger in de wereld). Contacten (wereld) worden bij de ingang omgezet (plan, solve, check, transition); het bekken dat
    // eruit komt (p, yaw) staat in dit frame (Climber.hipTarget). Natuurlijke wand en computerklimmer (beta.js): IDENT.
    this.F = IDENT;
  }
  setFrame(F) { this.F = F || IDENT; }
  // contacten { name, pos (wereld), hold } → in het standframe (IDENT: dezelfde objecten)
  inF(contacts) {
    const F = this.F;
    return F.ident ? contacts : contacts.map((c) => ({ ...c, pos: F.toLocal(c.pos) }));
  }

  // ---------- Lichaamsmaten ----------
  // body = { off: {lh,rh,lf,rf: Vector3 t.o.v. heupbot}, len: {lh,rh,lf,rf}, key: kaart in reach.js } (bodies.js,
  // RigClimber.measureBody). Zonder: de maten van het stokpoppetje.
  setBody(body) {
    this.body = body;
  }
  off(name) {
    return (this.body && this.body.off[name]) || STICK.off[name];
  }
  len(name) {
    return (this.body && this.body.len[name]) || STICK.len[name];
  }

  // ---------- Bereikbaarheidskaart (reach.js) ----------
  // Kaarten van dit lichaam (main.js laadt ze met loadReach() vóór de wand gemaakt wordt)
  rb() {
    const key = (this.body && this.body.key) || 'stick', R = REACH_MAPS[key];
    if (!R) throw new Error(`Geen bereikbaarheidskaart voor ${key} (loadReach() niet gedaan, of tools/reachBuild.js)`);
    return R;
  }
  // Schouder-/heupgewricht van ledemaat `name` als het bekken (heupbot) in p staat, gedraaid over yaw
  rootAt(name, p, yaw = 0, out = V()) {
    const R = this.rb();
    const t = isHand(name) ? R.torso.sh : R.torso.hip, L = SIDE[name] * t[0], c = Math.cos(yaw), s = Math.sin(yaw);
    return out.set(p.x + L * c - t[2] * s, p.y + t[1], p.z - L * s - t[2] * c);
  }
  // Kan ledemaat `name` vanuit gewricht `root` (bekken gedraaid over yaw) doel t pakken? Kost (≥ 0) of −1 (RQ.why)
  limbQuery(name, root, t, yaw = 0, margin = 0) {
    const R = this.rb(), map = isHand(name) ? R.arm : R.leg, s = SIDE[name], c = Math.cos(yaw), sn = Math.sin(yaw);
    const dx = t.x - root.x, dy = t.y - root.y, dz = t.z - root.z;
    return map.query(s * (dx * c - dz * sn), dy, -dx * sn - dz * c, s, c, sn, root.z, map.reach - margin);
  }
  // Reikt ledemaat `name` tot t vanuit het gewricht zoals het lichaam nu staat (pose p, yaw)? = "te ver?" in check().
  // Alleen de afstand (volle lengte van arm/been): de gewrichtshoeken worden gecontroleerd in de NIEUWE stand (plan
  // met de 4 grepen) – een klimmer verplaatst eerst zijn heup en reikt dan; die nieuwe stand is daarvoor zelf een
  // geldige tussenstand (3 grepen vast, het vrije ledemaat reikt). Ook de gewrichtshoeken vanuit de huidige stand eisen
  // kan niet: dan kan vanaf de startgrepen geen enkele greep meer (de heup mag niet bijschuiven).
  reachFrom(name, p, yaw, t, margin = 0) {
    const R = this.rb(), map = isHand(name) ? R.arm : R.leg;
    return this.rootAt(name, p, yaw, _rf).distanceTo(t) <= map.reach - margin;
  }

  // Matchen: delen twee handen (of voeten) een greep, dan pakt elk zijn helft (zoals het zichtbare personage, rig.js)
  shareX(contacts, i) {
    const c = contacts[i];
    if (!c.hold) return 0;
    for (const o of contacts) {
      if (o !== c && o.hold === c.hold && isHand(o.name) === isHand(c.name)) {
        return SIDE[c.name] * shareOffset(c.hold.type, holdRot(c.hold));
      }
    }
    return 0;
  }

  // ---------- Houdingsplanner ----------
  // Welke bekkenhouding (x, y, afstand tot de wand, draaien) zou een klimmer kiezen voor deze grepen?
  // Dezelfde grepen geven altijd dezelfde houding, in het spel én in de wandcontrole (beta.js). p.viol > 0 = kan niet.
  plan(contacts) { return this.planF(this.inF(contacts)); }
  // (zelfde, contacten al in het standframe)
  planF(contacts) {
    const R = this.rb(), T = R.torso, n = contacts.length, P = APLAN;
    let bx = 0, bw = 0, hx = 0, nh = 0, nf = 0, seedH = 0, seedF = 0;
    for (let i = 0; i < n; i++) {
      const c = contacts[i], h = isHand(c.name), t = h ? T.sh : T.hip, s = SIDE[c.name];
      P.tx[i] = c.pos.x + this.shareX(contacts, i); P.ty[i] = c.pos.y; P.tz[i] = c.pos.z;
      P.L[i] = s * t[0]; P.U[i] = t[1]; P.F[i] = t[2]; P.s[i] = s;
      const map = h ? R.arm : R.leg;
      AMAP[i] = map;
      if (h) { nh++; hx += c.pos.x; seedH += c.pos.y - t[1] - 0.84 * map.reach; } else { nf++; bx += c.pos.x; bw++; seedF += c.pos.y - t[1] + 0.81 * map.reach; }
    }
    // balanspunt: boven de voeten; zonder voeten recht onder de handen
    bx = nf ? bx / bw : nh ? hx / nh : 0;
    // Snelle, exacte voorcontrole: schouders en heupen staan op een vaste hoogte boven/onder het bekken (draaien verandert
    // dat niet), dus het bekken moet op een hoogte staan waar elke greep binnen arm-/beenlengte ligt; ook opzij moeten
    // twee grepen samen binnen bereik liggen. Kan dat niet, dan kan geen enkele houding het (de zoektocht vindt dan
    // zeker niets) – meer dan de helft van de standen die de computerklimmer probeert, valt hier al af.
    let yLo = -Infinity, yHi = Infinity;
    for (let i = 0; i < n; i++) {
      const r = AMAP[i].reach;
      yLo = Math.max(yLo, P.ty[i] - P.U[i] - r);
      yHi = Math.min(yHi, P.ty[i] - P.U[i] + r);
    }
    let gapY = yLo - Math.max(yHi, 0.6);
    if (gapY <= 0) {
      for (let i = 0; i < n && gapY <= 0; i++) {
        // grootste horizontale reikwijdte van ledemaat i binnen de toegelaten hoogtes van het bekken
        const ri = AMAP[i].reach, ci = P.ty[i] - P.U[i];
        const hi_ = Math.sqrt(Math.max(0, ri * ri - Math.max(0, Math.max(yLo, 0.6) - ci, ci - yHi) ** 2));
        for (let j = i + 1; j < n; j++) {
          const rj = AMAP[j].reach, cj = P.ty[j] - P.U[j];
          const hj = Math.sqrt(Math.max(0, rj * rj - Math.max(0, Math.max(yLo, 0.6) - cj, cj - yHi) ** 2));
          const span = Math.hypot(P.L[i] - P.L[j], P.F[i] - P.F[j]); // afstand tussen de twee gewrichten (draaien verandert die niet)
          const d = Math.hypot(P.tx[i] - P.tx[j], P.tz[i] - P.tz[j]) - (hi_ + hj + span);
          if (d > gapY) gapY = d;
        }
      }
    }
    if (gapY > 0) {
      const p = V(bx, Math.max(0.6, (yLo + yHi) / 2), 0.32);
      p.yaw = 0; p.viol = gapY; p.anat = 100; p.cost = 100 * ANAT.scale;
      return p;
    }
    const feet = nf > 0, ch = T.chest, hd = T.head, W = ANAT;
    let viol = 0, far = 0;
    // bound: de zoektocht neemt dit punt toch niet als de kost al hoger is (stopt na het ledemaat dat erover gaat;
    // viol/far zijn dan niet volledig – het eindpunt wordt altijd volledig herrekend)
    const cost = (x, y, z, yaw, bound = Infinity) => {
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      let tot = W.bal * (x - bx) * (x - bx) + W.yaw * (yaw / DEG30) * (yaw / DEG30), v = 0, f = 0;
      const cz = z - ch[2] * c, hz = z - hd[2] * c;
      tot += W.hit * (Math.max(0, 0.2 - z) + Math.max(0, 0.2 - cz) + Math.max(0, 0.16 - hz)) / 0.01;
      if (feet) { const com = 0.5 * z + 0.35 * cz + 0.15 * hz - 0.25; if (com > 0) tot += W.effort * (com / 0.1) * (com / 0.1); }
      for (let i = 0; i < n && tot < bound; i++) {
        const rx = x + P.L[i] * c - P.F[i] * sn, ry = y + P.U[i], rz = z - P.L[i] * sn - P.F[i] * c;
        const dx = P.tx[i] - rx, dy = P.ty[i] - ry, dz = P.tz[i] - rz, s = P.s[i];
        const q = AMAP[i].query(s * (dx * c - dz * sn), dy, -dx * sn - dz * c, s, c, sn, rz);
        if (q >= 0) tot += q;
        else if (RQ.why === 1) { tot += 32 + W.pen + 2000 * RQ.excess * RQ.excess; if (RQ.excess > v) v = RQ.excess; if (RQ.excess > f) f = RQ.excess; }
        else { tot += RQ.cost + W.pen + (RQ.why === 3 ? 5000 * RQ.excess * RQ.excess : 0); if (v < W.violJoint) v = W.violJoint; }
      }
      viol = v; far = f;
      return tot;
    };
    // Zoeken in twee zoektochten (de kost heeft plateaus en meerdere dalen: hangend/staand, dicht/ver van de wand, links/
    // rechts ingedraaid). 1: recht naar de wand – grof raster over hoogte en afstand tot de wand, dan verfijnen.
    // 2: alleen als dat niet kan of duur is – ingedraaid naar rechts en naar links (raster + verfijnen, ook het draaien).
    const ys = [];
    if (nh) ys.push(seedH / nh);
    if (nf) ys.push(seedF / nf);
    if (!ys.length) ys.push(1);
    const y0 = Math.min(...ys) - 0.1, y1 = Math.max(...ys) + 0.1;
    let best = this.stageAnat(cost, bx, y0, y1, 0, false);
    // (zoektocht 2 altijd doen als zoektocht 1 niet kan: draaien + een andere afstand tot de wand haalt soms toch meer dan wat recht
    // naar de wand > 12 cm tekortschiet – zonder liepen op seed 9 Ninja en Erika vast)
    if (viol > 0 || best[4] > ANAT.tryTurn) {
      for (const yw of [ANAT.turnSeed, -ANAT.turnSeed]) {
        const b = this.stageAnat(cost, bx, y0, y1, yw, true);
        if (b[4] < best[4]) best = b;
      }
    }
    const p = V(best[0], best[1], best[2]);
    const raw = cost(best[0], best[1], best[2], best[3]);
    p.yaw = best[3];
    p.viol = viol;
    p.anat = raw;               // anatomische kost (zelfde schaal als stance.js)
    p.cost = raw * ANAT.scale;  // hoe "ongemakkelijk" de beste houding is (schaal van RULES.comfort)
    return p;
  }
  // Eén stap van plan(): raster over hoogte (y0..y1) × afstand tot de wand bij draaiing yaw, dan patroonzoektocht
  // vanuit het beste rasterpunt (turn: ook het draaien, binnen dezelfde kant). Geeft [x, y, z, yaw, kost].
  stageAnat(cost, bx, y0, y1, yaw, turn) {
    const W = ANAT;
    let bp = null, bc = Infinity;
    for (let i = 0; i < W.gridY; i++) {
      const y = Math.max(0.6, y0 + ((y1 - y0) * i) / (W.gridY - 1));
      for (const z of W.gridZ) { const c = cost(bx, y, z, yaw, bc); if (c < bc) { bc = c; bp = [bx, y, z, yaw]; } }
    }
    const lo = [-Infinity, 0.6, W.zMin, turn ? (yaw > 0 ? 0.05 : -W.yawMax) : 0];
    const hi = [Infinity, Infinity, W.zMax, turn ? (yaw > 0 ? W.yawMax : -0.05) : 0];
    const st = [0.05, 0.05, 0.05, turn ? 0.2 : 0], q = [0, 0, 0, 0], K = turn ? 4 : 3;
    for (let it = 0; it < 300 && st[0] > W.minStep; it++) {
      let moved = false;
      for (let k = 0; k < K && !moved; k++) {
        for (let sg = -1; sg <= 1; sg += 2) {
          q[0] = bp[0]; q[1] = bp[1]; q[2] = bp[2]; q[3] = bp[3];
          q[k] = Math.min(hi[k], Math.max(lo[k], q[k] + sg * st[k]));
          if (q[k] === bp[k]) continue;
          const c = cost(q[0], q[1], q[2], q[3], bc - 1e-9);
          if (c < bc - 1e-9) { bc = c; bp[k] = q[k]; moved = true; break; }
        }
      }
      if (!moved) for (let k = 0; k < 4; k++) st[k] *= 0.5;
    }
    cost(bp[0], bp[1], bp[2], bp[3]); // (zet viol voor dit punt)
    return [...bp, bc];
  }
  // Patroonzoektocht over (x, y, z, yaw) vanuit elk beginpunt (gebruikt door solve: pijltjes van de speler)
  searchAnat(cost, seeds, pull = null) {
    const W = ANAT, lo = [-Infinity, 0.6, W.zMin, -W.yawMax], hi = [Infinity, Infinity, W.zMax, W.yawMax];
    let bestP = null, bestC = Infinity;
    const p = [0, 0, 0, 0], q = [0, 0, 0, 0], st = [0, 0, 0, 0];
    for (const sd of seeds) {
      if (!sd) continue;
      p[0] = sd[0]; p[1] = Math.max(sd[1], 0.6); p[2] = sd[2] ?? 0.32; p[3] = sd[3] ?? 0;
      let cur = cost(p[0], p[1], p[2], p[3]);
      for (let k = 0; k < 4; k++) st[k] = ASTEP[k] * (pull ? 0.5 : 1);
      for (let it = 0; it < 400 && st[0] > 0.003; it++) {
        let moved = false;
        for (let k = 0; k < 4 && !moved; k++) {
          for (let sg = -1; sg <= 1; sg += 2) {
            q[0] = p[0]; q[1] = p[1]; q[2] = p[2]; q[3] = p[3];
            q[k] = Math.min(hi[k], Math.max(lo[k], q[k] + sg * st[k]));
            if (q[k] === p[k]) continue;
            const cq = cost(q[0], q[1], q[2], q[3]);
            if (cq < cur - 1e-9) { cur = cq; p[k] = q[k]; moved = true; break; }
          }
        }
        if (!moved) for (let k = 0; k < 4; k++) st[k] *= 0.5;
      }
      if (cur < bestC - 1e-9) { bestC = cur; bestP = p.slice(); }
    }
    return bestP;
  }
  // Bekken zo dicht mogelijk bij base (planner) + shift (pijltjes van de speler), maar zo dat alle ledematen hun greep
  // houden. Geeft { p, viol, base }.
  // (contacten wereld; shift, givenBase en de uitkomst in het standframe)
  solve(contacts, shift, givenBase = null) {
    contacts = this.inF(contacts);
    const base = givenBase || this.planF(contacts);
    const keep = (p) => { const o = V(p.x, p.y, p.z); o.yaw = p.yaw; o.viol = p.viol; o.cost = p.cost; o.anat = p.anat; return o; };
    if (!shift || (Math.abs(shift.x) < 1e-6 && Math.abs(shift.y) < 1e-6)) return { p: keep(base), viol: base.viol, base };
    // zelfde kost als plan + een trekkracht naar de gewenste plek
    const wx = base.x + shift.x, wy = base.y + shift.y;
    const R = this.rb(), T = R.torso, n = contacts.length;
    const ev = (x, y, z, yaw) => {
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      let v = 0, tot = 0;
      for (let i = 0; i < n; i++) {
        const name = contacts[i].name, t = isHand(name) ? T.sh : T.hip, L = SIDE[name] * t[0];
        const tg = { x: contacts[i].pos.x + this.shareX(contacts, i), y: contacts[i].pos.y, z: contacts[i].pos.z };
        const rx = x + L * c - t[2] * sn, ry = y + t[1], rz = z - L * sn - t[2] * c;
        const q = this.limbQuery(name, { x: rx, y: ry, z: rz }, tg, yaw);
        if (q >= 0) tot += 0.1 * q;
        else if (RQ.why === 1) { tot += 50 + 2000 * RQ.excess * RQ.excess; v = Math.max(v, RQ.excess); }
        else { tot += 50 + RQ.cost; v = Math.max(v, ANAT.violJoint); }
      }
      ev.viol = v;
      return tot + 400 * ((x - wx) * (x - wx) + (y - wy) * (y - wy)) + 0.5 * ((z - base.z) / 0.1) ** 2 + 0.5 * ((yaw - base.yaw) / DEG30) ** 2;
    };
    const b = this.searchAnat(ev, [[wx, wy, base.z, base.yaw]], true);
    ev(b[0], b[1], b[2], b[3]);
    const p = V(b[0], b[1], b[2]);
    p.yaw = b[3]; p.viol = ev.viol; p.cost = base.cost; p.anat = base.anat;
    return { p, viol: ev.viol, base };
  }

  // ---------- Overgang (niets door de wand, 2026-12-09: ALLEEN GEMETEN, nog niet in check/beta.js) ----------
  // Kan elk ledemaat dat blijft staan (zelfde greep vóór en na) zijn knie/elleboog van de houding vóór de zet naar de houding
  // erna bewegen zonder door de wand, terwijl het bekken van plan(voor) naar plan(na) gaat? Per tussenhouding (TRANS_N, bekken
  // lineair) de standen die haalbaar én vrij zijn (reach.js freeMask); van stand tot stand mag de knie TRANS_STEP standen (15°
  // per stand) verder draaien. Geen aaneengesloten reeks = de knie moet ergens door de wand (of voorbij het bereik van de kaart).
  // Geeft { ok, limb, at } (at = 0..1 waar het vastloopt). p0/p1 = plan van vóór/na (in check al uitgerekend).
  transition(before, after, name, p0 = this.plan(before), p1 = this.plan(after)) {
    if (p0.viol > 0 || p1.viol > 0) return { ok: true, skip: true };
    before = this.inF(before); after = this.inF(after);
    const R = this.rb();
    for (let i = 0; i < after.length; i++) {
      const c = after[i];
      if (c.name === name || !c.hold) continue;
      const b = before.find((o) => o.name === c.name);
      if (!b || b.hold !== c.hold) continue;
      const map = isHand(c.name) ? R.arm : R.leg, s = SIDE[c.name];
      const tx = c.pos.x + this.shareX(after, i), ty = c.pos.y, tz = c.pos.z;
      let set = -1;
      for (let k = 0; k <= TRANS_N; k++) {
        const u = k / TRANS_N, yaw = p0.yaw + (p1.yaw - p0.yaw) * u;
        _tp.set(p0.x + (p1.x - p0.x) * u, p0.y + (p1.y - p0.y) * u, p0.z + (p1.z - p0.z) * u);
        const root = this.rootAt(c.name, _tp, yaw, _rf), cy = Math.cos(yaw), sy = Math.sin(yaw);
        const dx = tx - root.x, dy = ty - root.y, dz = tz - root.z;
        const m = map.freeMask(s * (dx * cy - dz * sy), dy, -dx * sy - dz * cy, s, cy, sy, root.z);
        set = k ? spread(set, TRANS_STEP) & m : m;
        if (!set) return { ok: false, limb: c.name, at: +u.toFixed(2) };
      }
    }
    return { ok: true };
  }

  // ---------- Zetregel ----------
  // Mag ledemaat `name` naar greep `hold`? limbs = de 4 ledematen van de klimmer ({ hold, pos, move }), hip/yaw = het
  // bekken zoals de regels het nu plannen (standframe). Geeft { ok } of { ok: false, reason } (de melding voor de speler).
  // Kan het ledemaat de greep pakken terwijl het lichaam nog staat zoals nu, en kan het lichaam daarna zo staan
  // (gewrichten binnen hun bereik, knie/elleboog niet in de wand, niet te ongemakkelijk)?
  check(limbs, hip, yaw, name, hold) {
    const l = limbs[name];
    if (l.move) return { ok: false, reason: 'Dat ledemaat is al onderweg' };
    if (l.hold === hold) return { ok: false, reason: 'Staat al op die greep' };
    const busy = LIMBS.some((o) => o !== name && isHand(o) !== isHand(name) &&
      (limbs[o].hold === hold || limbs[o].move?.hold === hold));
    if (busy) return { ok: false, reason: isHand(name) ? 'Daar staat je voet' : 'Daar zit je hand' };
    const others = this.inF(contactsOf(limbs).filter((c) => c.name !== name));
    if (!others.some((c) => isHand(c.name))) {
      return { ok: false, reason: 'Houd minstens één hand vast!' };
    }
    const target = this.F.toLocal(contactPoint(hold, name));
    const after = [...others, { name, pos: target, hold }];
    if (!this.reachFrom(name, hip, yaw, target)) return { ok: false, reason: 'Te ver – verschuif je lichaam (pijltjes)' };
    const p = this.planF(after);
    if (p.viol > 0) {
      // welk ledemaat kan in de beste houding niet, en waarom?
      let why = 'Die houding gaat niet met je andere ledematen';
      for (const c of after) {
        if (this.limbQuery(c.name, this.rootAt(c.name, p, p.yaw), c.pos, p.yaw) >= 0) continue;
        const own = c.name === name, hand = isHand(c.name);
        why = RQ.why === 3 ? (hand ? 'Elleboog zou in de wand gaan' : 'Knie zou in de wand gaan')
          : !hand && own && c.pos.y > p.y ? 'Voet te hoog – duw je lichaam eerst omhoog'
            : own ? (hand ? 'Zo kan je arm niet' : 'Zo kan je been niet (te ver opzij of te hoog)') : why;
        break;
      }
      return { ok: false, reason: why };
    }
    if (p.cost > RULES.comfort) return { ok: false, reason: 'Te onnatuurlijke houding' };
    return { ok: true };
  }
}
