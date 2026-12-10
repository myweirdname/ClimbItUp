/*
 * Ledematen plaatsen, beeld per beeld: arm (bovenarm, onderarm, hand) en been (dij, scheenbeen).
 *
 * Plaats in de keten: laatste stap. rigClimber.js pose kiest per ledemaat de knie-/elleboogstand (de geplande uit
 * body/transition.js keyDir, of zonder plan een keuze van de oplosser per beeld met wantOf als doel); placeArm en
 * placeLeg zetten daarmee de botten rechtstreeks (echt scharnier, geen toevallige draaiing uit de animatie).
 *
 * - Met een geplande overgang volgen ze de kromme zonder begrenzers (die is al vloeiend).
 * - Zonder plan (bv. hangen zonder voeten) draaien knie/elleboog, scheenbeen, voet en hand hoogstens SWIVEL_RATE /
 *   TWIST_RATE (limitDir).
 * - De hand blijft binnen het bereik van onderarm en pols (anatomy.js handWithin/handFrom): een hand die vasthoudt draait
 *   niet op haar greep, een hand die verzet gaat in gewrichtsruimte van loslaten naar vastpakken (HAND_RATE).
 *
 * - Vangnet (wallSafe, "niets door de wand"): zou dij/scheen (of bovenarm/onderarm) in de getoonde knie-/elleboogstand door
 *   de wand gaan, dan neemt het ledemaat de dichtste vrije stand rond zijn as en volgt het daarna het plan weer, langs vrije
 *   standen en hoogstens SAFE_RATE. Het telt mee in de meetlat (safetyNow): het mag niets verbergen.
 *
 * Methoden van RigClimber (util.js addMethods): `this` is de klimmer. Houdt bij: swiv (knie-/elleboogrichting), ant
 * (voorkant van bovenarm/dij), krot (scheenbeendraaiing), lastAxis, handPrev, handWant, handWorld, gripOri, safeOn.
 */
import * as THREE from 'three';
import { WANT_W, TOL } from '../anatomy.js';
import { gripDirs } from '../rig.js';
import { SIDE } from '../util.js';
import { mj } from './transition.js';
import { wall, SAFE } from '../wallShape.js';
import { IDENT } from '../frame.js';

const DEG = THREE.MathUtils.degToRad;
// Zonder geplande overgang (planKeys plant geen ledemaat als de stand geen knie-/elleboogdoel heeft, bv. hangen zonder
// voeten): de oplosser kiest per beeld, en dan draaien knie/elleboog, scheenbeen, voet en hand hoogstens zo snel
const SWIVEL_RATE = 1.5 * Math.PI; // elleboog/knie draait hoogstens 270°/s naar een nieuwe stand
export const TWIST_RATE = 240;          // scheenbeen en hand draaien hoogstens zoveel °/s naar een nieuwe stand
const PRO_SHARE = 0.5;           // deel van de pronatie/supinatie dat in het onderarmbot zit (rest: pols)
// °/s: hoe snel pronatie en pols hoogstens draaien (in gewrichtsruimte: tussen twee standen binnen het bereik blijft de hand
// binnen het bereik). Ruim onder wat een onderarm kan (een snelle pronatie haalt > 1000°/s), maar zonder sprong.
const HAND_RATE = 300;
// Vangnet: zo snel draait een knie/elleboog hoogstens langs vrije standen (°/s; zoals KEY_RATE van de geplande overgang),
// standen om de SAFE_STEP° bekeken, grens tussen vrij en niet vrij daarna verfijnd (halveren)
const SAFE_RATE = 360, SAFE_STEP = 5;
const wrapPi = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
// Een richting loodrecht op v (hulpas = x of y van het standframe F: zo beginnen de monsters van het vangnet bij dezelfde stand
// t.o.v. de wand, ook op een gekantelde wand)
const perpOf = (v, F = IDENT) => (F.ident ? (Math.abs(v.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0))
  : (Math.abs(v.dot(F.u)) < 0.9 ? F.u.clone() : F.v.clone())).cross(v).normalize();

export const limbMethods = {
  // Knie-/elleboogrichting die de oplosser per stand koos (wereld): doel voor de oplosser per beeld. Voor een ledemaat
  // dat onderweg is telt het doel pas mee naarmate de zet vordert (t²): bij het vertrek staat de hand/voet nog op de
  // oude greep, en daar past de knie-/elleboogstand van de nieuwe greep niet (anders zwaait de knie rond).
  wantOf(n) {
    const w = this.stance && this.stance.want[n];
    if (!w) return {};
    const m = this.limbs[n].move, k = m ? m.t * m.t : 1;
    return k > 0 ? { want: w, wantW: WANT_W * k } : {};
  },

  // Richting `want` volgen vanaf `prev`, hoogstens `max` radialen per beeld (en loodrecht op `axis` houden)
  limitDir(prev, want, max, axis) {
    if (!prev) return want.clone();
    const p = prev.clone().addScaledVector(axis, -prev.dot(axis)).normalize();
    const ang = p.angleTo(want);
    if (!(ang > max)) return want.clone();
    const ax = new THREE.Vector3().crossVectors(p, want);
    if (ax.lengthSq() < 1e-8) ax.copy(axis.lengthSq() > 1e-8 ? axis : perpOf(p, this.standF)); // precies tegengesteld
    return p.applyAxisAngle(ax.normalize(), max).normalize();
  },

  // ---------- Vangnet: niets door de wand ----------
  // Ledemaat n met gewricht R en pols/enkel E, getoonde knie-/elleboogrichting `want` (wereld; meestal het plan). Zitten de worsten
  // R–knie (dikte r1) en knie–E (r2) dan niet meer dan SAFE in de wand, en greep het vangnet vorig beeld niet in: null (niets
  // veranderd). Anders de richting die het lichaam dit beeld toont: vertrekt van hoe het ledemaat vorig beeld stond (swiv, geen
  // sprong), naar het plan of – als dat door de wand gaat – de dichtste vrije stand ernaast, langs vrije standen en hoogstens
  // SAFE_RATE (een knie die aan de ene kant de wand raakt, gaat niet door de wand naar de andere kant). Geen vrije weg: blijven
  // aan de grens.
  // Anatomie (2026-12-09): het vangnet kiest en passeert alleen standen BINNEN het menselijk bereik (beyondAt(dir) = graden
  // voorbij het uiterste, ≤ TOL; anatomy.js beyond). Vroeger draaide het een knie "langs achter" naar de enige vrije stand (Ninja
  // seed 7 zet 16: heup exorotatie +102° → endorotatie +109°). Geen stand die vrij én binnen bereik is: de stand binnen bereik
  // die het minst diep in de wand zit (aanraken, desnoods iets erdoor – gemeld in safetyFallback); liever dat dan een onmogelijke
  // heup of schouder.
  wallSafe(n, R, E, want, r1, r2, dt, beyondAt = null) {
    const [l1, l2] = this.seg[n], c = this.anat.circle(R, E, l1, l2);
    if (c.r < 0.02 || !want) { this.safeOn[n] = false; return null; } // gestrekt: de knie/elleboog ligt vast
    const ax = c.axis, u1 = perpOf(ax, this.standF), u2 = new THREE.Vector3().crossVectors(ax, u1);
    const dirAt = (a) => u1.clone().multiplyScalar(Math.cos(a)).addScaledVector(u2, Math.sin(a));
    const depthAt = (a) => { const K = c.center.clone().addScaledVector(dirAt(a), c.r); return Math.max(wall.depth(R, K, r1), wall.depth(K, E, r2)); };
    const free = (a) => depthAt(a) <= SAFE;
    const cache = new Map();
    const over = (a) => {
      if (!beyondAt) return 0;
      const key = Math.round(wrapPi(a) * 1e4);
      if (!cache.has(key)) cache.set(key, beyondAt(dirAt(a)));
      return cache.get(key);
    };
    const ok = (a) => free(a) && over(a) <= TOL;
    const angOf = (d) => Math.atan2(d.dot(u2), d.dot(u1));
    const phiP = angOf(want);
    const okP = free(phiP); // (het plan zelf: alleen de wand – of het plan anatomisch goed is, beslist planKeys)
    if (okP && !this.safeOn[n]) return null;
    const prev = this.swiv[n], phiC = prev && Math.abs(prev.dot(ax)) < 0.999 ? angOf(prev) : phiP;
    const st = (SAFE_STEP * Math.PI) / 180;
    // verfijn de grens tussen a (vrij) en b (niet vrij)
    const edge = (a, b) => { for (let i = 0; i < 10; i++) { const m = a + (b - a) / 2; if (ok(m)) a = m; else b = m; } return a; };
    // doel: het plan, of de dichtste vrije stand naast het plan (beide kanten; wie vanuit de huidige stand vrij bereikbaar is wint)
    const goals = [];
    if (okP) goals.push(phiP);
    else {
      for (const s of [1, -1]) {
        for (let k = 1; k * st <= Math.PI; k++) {
          const a = phiP + s * k * st;
          if (ok(a)) { goals.push(edge(a, a - s * st)); break; }
        }
      }
    }
    // nergens vrij én binnen bereik: binnen bereik de stand die het minst diep in de wand zit (geen stand binnen bereik: de minst
    // onmogelijke, dan de minst diepe)
    let fallback = null;
    if (!goals.length) {
      let bd = Infinity;
      for (let k = 0; k * st < 2 * Math.PI; k++) {
        const a = k * st, d = Math.max(0, over(a) - TOL) * 1e3 + depthAt(a);
        if (d < bd) { bd = d; fallback = a; }
      }
      goals.push(fallback);
    }
    // vrije weg van phiC naar g (in richting s): alle tussenstanden vrij?
    const freeArc = (from, len, s) => { for (let x = st; x < len; x += st) if (!ok(from + s * x)) return false; return true; };
    let pick = null;
    for (const g of goals) {
      const d = wrapPi(g - phiC);
      for (const [len, s] of [[Math.abs(d), Math.sign(d) || 1], [2 * Math.PI - Math.abs(d), -(Math.sign(d) || 1)]]) {
        if (freeArc(phiC, len, s) && (!pick || len < pick.len)) pick = { g, len, s };
      }
    }
    const max = (SAFE_RATE * Math.PI / 180) * dt;
    let phi;
    // het ledemaat staat nu zelf al in de wand (het lichaam bewoog): naar de vrije stand die het dichtst bij de huidige ligt (kleinste
    // correctie); geen vrije weg naar het doel: blijven waar het vrij is (de grens) – pas als het plan weer bereikbaar is, verder
    // (staat het ledemaat vrij maar voorbij het uiterste bereik – het lichaam bewoog –, dan draait het vloeiend, ≤ SAFE_RATE, naar
    // die stand i.p.v. te springen: Megan seed 7 zet 3 sprong 65°; springen alleen uit de wand)
    if (!ok(phiC)) {
      phi = null;
      let dir = 1;
      for (let k = 1; k * st <= Math.PI && phi == null; k++) {
        for (const s of [1, -1]) { const a = phiC + s * k * st; if (ok(a)) { phi = edge(a, a - s * st); dir = s; break; } }
      }
      if (phi == null) phi = goals[0];
      else if (free(phiC) && Math.abs(wrapPi(phi - phiC)) > max && free(phiC + dir * max)) phi = phiC + dir * max;
    } else if (!pick) phi = phiC;
    else phi = pick.len <= max ? pick.g : phiC + pick.s * max;
    // terug bij het plan: vangnet uit
    if (okP && pick && pick.g === phiP && pick.len <= max) { this.safeOn[n] = false; return null; }
    this.safeOn[n] = true;
    if (fallback != null) this.safetyFallback++; // (meetlat: geen stand vrij én binnen bereik)
    return dirAt(phi);
  },

  // Arm plaatsen uit de gekozen elleboogstand: bovenarm en onderarm rechtstreeks gericht (scharnier), een deel
  // van de pronatie in de onderarm (de huid draait geleidelijk van elleboog naar pols), hand vloeiend.
  // planned = stand komt uit een geplande overgang (planKeys): geen snelheidsbegrenzers, die volgt al een vloeiende kromme
  placeArm(n, S, W, sol, dt, planned = false) {
    const B = this.B, an = this.anat, [l1, l2] = this.seg[n];
    const c = an.circle(S, W, l1, l2);
    this.lastAxis[n] = c.axis.clone();
    let h, a, ab;
    const to = sol.via || sol; // (langs het vrije pad, zie choose in anatomy.js)
    if (sol.dir && to.dir) {
      const want = to.dir.clone().addScaledVector(c.axis, -to.dir.dot(c.axis)).normalize();
      const d = planned ? want : this.limitDir(this.swiv[n], want, SWIVEL_RATE * dt, c.axis);
      this.swiv[n] = d;
      const E = c.center.clone().addScaledVector(d, c.r);
      h = E.clone().sub(S).normalize();
      a = c.end.clone().sub(E).normalize();
      ab = a.clone().addScaledVector(h, -a.dot(h)).normalize();
    } else {
      h = a = c.axis.clone();
      const wa = to.ant.clone().addScaledVector(h, -to.ant.dot(h)).normalize();
      ab = planned ? wa : this.limitDir(this.ant[n], wa, DEG(TWIST_RATE) * dt, h);
      this.swiv[n] = ab.clone().negate(); // de elleboog steekt uit tegenover de buigrichting
    }
    this.ant[n] = ab;
    an.setFrame(B[n][0], h, ab);
    const fl = Math.acos(THREE.MathUtils.clamp(h.dot(a), -1, 1));
    const thumbRef = ab.clone().multiplyScalar(Math.cos(fl)).addScaledVector(h, -Math.sin(fl));
    thumbRef.addScaledVector(a, -thumbRef.dot(a)).normalize();
    const palmRef = new THREE.Vector3().crossVectors(a, thumbRef).multiplyScalar(-SIDE[n]);
    // hand binnen het bereik van onderarm en pols, voor de onderarm zoals hij nu werkelijk staat
    // Geplande overgang: de hand wordt in gewrichtsruimte gezet (pronatie, pols buigen/opzij). Op een greep: de
    // ideale greep binnen het bereik, en ligt die tegenover het bereik (onderarm omlaag of recht naar de wand: "vingers
    // omhoog" onbereikbaar, beide grenzen even goed), dan aan de kant waar de hand al staat. Onderweg: van loslaten naar
    // vastpakken in de geplande houding B (planKeys: handB). Tot slot hoogstens HAND_RATE °/s per hoek: zo blijft de hand
    // altijd binnen haar bereik (de oude begrenzer hieronder werkte in de wereld en liet de hand dan buiten haar bereik).
    const l = this.limbs[n], m = l.move, kp = this.keyPlan, hp = this.handPrev[n];
    // een hand die vasthoudt draait niet op haar greep: doel = de stand (wereld) waarmee ze op deze greep landde
    const on = l.hold || (m && m.prep > 0 ? m.fromHold : null);
    const gd = gripDirs(on || l.hold || (m && m.hold), SIDE[n], this.standF); // (vingers/duim in het greepframe)
    if (planned && on && this.gripOri[n]?.hold !== on) {
      const w = this.handWorld[n];
      this.gripOri[n] = { hold: on, fingers: w ? w.fingers.clone() : gd.fingers.clone(), thumb: w ? w.thumb.clone() : gd.thumb.clone() };
    }
    const held = planned && on ? this.gripOri[n] : null;
    let hand = an.handWithin(a, thumbRef, palmRef, held ? held.fingers : gd.fingers, held ? held.thumb : gd.thumb, an.zero[n], planned ? hp : null);
    if (planned && hp && hp.pro != null) {
      let ang = [hand.pro, hand.wflex, hand.wdev];
      if (!l.hold && m && m.prep <= 0 && kp && kp.m === m && kp.free === n && kp.handB) {
        const h0 = kp.hand0 || (kp.hand0 = { ...hp }), hB = kp.handB, e = mj(m.t);
        ang = ['pro', 'wflex', 'wdev'].map((k) => h0[k] + (hB[k] - h0[k]) * e);
      }
      const max = HAND_RATE * dt;
      ang = ['pro', 'wflex', 'wdev'].map((k, i) => hp[k] + THREE.MathUtils.clamp(ang[i] - hp[k], -max, max));
      hand = an.handFrom(a, thumbRef, palmRef, an.zero[n], ...ang);
    }
    const p = DEG(PRO_SHARE * hand.pro);
    an.setFrame(B[n][1], a, thumbRef.clone().multiplyScalar(Math.cos(p)).addScaledVector(palmRef, Math.sin(p)));
    // handstand vloeiend volgen (hoogstens TWIST_RATE °/s), gerekend t.o.v. de onderarm: zo blijft de pols binnen
    // zijn bereik, ook als de onderarm tijdens een zet snel draait
    const fq = B[n][1].getWorldQuaternion(new THREE.Quaternion()), inv = fq.clone().invert();
    const loc = { fingers: hand.fingers.clone().applyQuaternion(inv), thumb: hand.thumb.clone().applyQuaternion(inv) };
    const prev = this.handPrev[n], max = DEG(TWIST_RATE) * dt;
    const turn = (from, to) => {
      const ang = from.angleTo(to);
      return ang <= max ? to.clone() : from.clone().lerp(to, max / ang).normalize();
    };
    this.handPrev[n] = prev && !planned ? { fingers: turn(prev.fingers, loc.fingers), thumb: turn(prev.thumb, loc.thumb) } : loc;
    Object.assign(this.handPrev[n], { pro: hand.pro, wflex: hand.wflex, wdev: hand.wdev });
    this.handWant[n] = { fingers: this.handPrev[n].fingers.clone().applyQuaternion(fq), thumb: this.handPrev[n].thumb.clone().applyQuaternion(fq) };
    this.handWorld[n] = this.handWant[n];
  },

  // Been plaatsen uit de gekozen kniestand: dij en scheen rechtstreeks gericht, scheenbeen gedraaid (vloeiend)
  placeLeg(n, H, A, sol, dt, planned = false) {
    const B = this.B, an = this.anat, [l1, l2] = this.seg[n];
    const c = an.circle(H, A, l1, l2);
    this.lastAxis[n] = c.axis.clone();
    let d, sd, at;
    const to = sol.via || sol;
    if (sol.dir && to.dir) {
      const want = to.dir.clone().addScaledVector(c.axis, -to.dir.dot(c.axis)).normalize();
      const dd = planned ? want : this.limitDir(this.swiv[n], want, SWIVEL_RATE * dt, c.axis);
      this.swiv[n] = dd;
      const K = c.center.clone().addScaledVector(dd, c.r);
      d = K.clone().sub(H).normalize();
      sd = c.end.clone().sub(K).normalize();
      at = sd.clone().addScaledVector(d, -sd.dot(d)).normalize().negate();
    } else {
      d = sd = c.axis.clone();
      const wa = to.ant.clone().addScaledVector(d, -to.ant.dot(d)).normalize();
      at = planned ? wa : this.limitDir(this.ant[n], wa, DEG(TWIST_RATE) * dt, d);
      this.swiv[n] = at.clone(); // de knie wijst naar de voorkant van de dij
    }
    this.ant[n] = at;
    an.setFrame(B[n][0], d, at);
    const kf = Math.acos(THREE.MathUtils.clamp(d.dot(sd), -1, 1));
    const refS = at.clone().multiplyScalar(Math.cos(kf)).addScaledVector(d, Math.sin(kf));
    refS.addScaledVector(sd, -refS.dot(sd)).normalize();
    const medS = new THREE.Vector3().crossVectors(sd, refS).multiplyScalar(-SIDE[n]);
    // scheenbeendraaiing hoogstens TWIST_RATE, ook met een geplande overgang: ze wordt niet gepland maar per beeld uit de
    // teenrichting gekozen en kon dan in één beeld 25–48° omspringen (audit stap 5: Erika sprongen 8 → 4 met deze grens)
    const prevK = this.krot[n] ?? sol.krot, maxK = TWIST_RATE * dt;
    this.krot[n] = prevK + THREE.MathUtils.clamp(sol.krot - prevK, -maxK, maxK);
    const k = DEG(this.krot[n]);
    an.setFrame(B[n][1], sd, refS.multiplyScalar(Math.cos(k)).addScaledVector(medS, Math.sin(k)));
  },
};
