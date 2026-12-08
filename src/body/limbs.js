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
 * Methoden van RigClimber (util.js addMethods): `this` is de klimmer. Houdt bij: swiv (knie-/elleboogrichting), ant
 * (voorkant van bovenarm/dij), krot (scheenbeendraaiing), lastAxis, handPrev, handWant, handWorld, gripOri.
 */
import * as THREE from 'three';
import { WANT_W } from '../anatomy.js';
import { GRIP_FINGERS, gripThumb } from '../rig.js';
import { SIDE } from '../util.js';
import { mj } from './transition.js';

const DEG = THREE.MathUtils.degToRad;
// Zonder geplande overgang (planKeys plant geen ledemaat als de stand geen knie-/elleboogdoel heeft, bv. hangen zonder
// voeten): de oplosser kiest per beeld, en dan draaien knie/elleboog, scheenbeen, voet en hand hoogstens zo snel
const SWIVEL_RATE = 1.5 * Math.PI; // elleboog/knie draait hoogstens 270°/s naar een nieuwe stand
export const TWIST_RATE = 240;          // scheenbeen en hand draaien hoogstens zoveel °/s naar een nieuwe stand
const PRO_SHARE = 0.5;           // deel van de pronatie/supinatie dat in het onderarmbot zit (rest: pols)
// °/s: hoe snel pronatie en pols hoogstens draaien (in gewrichtsruimte: tussen twee standen binnen het bereik blijft de hand
// binnen het bereik). Ruim onder wat een onderarm kan (een snelle pronatie haalt > 1000°/s), maar zonder sprong.
const HAND_RATE = 300;
// Een richting loodrecht op v
const perpOf = (v) => (Math.abs(v.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(v).normalize();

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
    if (ax.lengthSq() < 1e-8) ax.copy(axis.lengthSq() > 1e-8 ? axis : perpOf(p)); // precies tegengesteld
    return p.applyAxisAngle(ax.normalize(), max).normalize();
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
    if (planned && on && this.gripOri[n]?.hold !== on) {
      const w = this.handWorld[n];
      this.gripOri[n] = { hold: on, fingers: w ? w.fingers.clone() : GRIP_FINGERS.clone(), thumb: w ? w.thumb.clone() : gripThumb(SIDE[n]) };
    }
    const held = planned && on ? this.gripOri[n] : null;
    let hand = an.handWithin(a, thumbRef, palmRef, held ? held.fingers : GRIP_FINGERS, held ? held.thumb : gripThumb(SIDE[n]), an.zero[n], planned ? hp : null);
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
