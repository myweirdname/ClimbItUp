// Assenstelsels (stap a1 testzaal, 2026-12-10; ontwerp: .claude/review-testzaal-klaar.md §2.3). Het lichaam rekent niet meer
// met "wand = vlak z = 0, omhoog = +y", maar in twee soorten assenstelsels (+ de zwaartekracht env.g en de vorm `wall`, zie
// wallShape.js):
//  - GREEPFRAME (per greep, hold.frame): o = punt op het wandoppervlak bij de greep, n = normaal (van de wand weg), up =
//    pakrichting (waar de rand naartoe wijst: de vingers haken eroverheen), side = opzij (up × n). Hierin liggen pols/enkel
//    (gripPoint), vingers/duim, de voetstand, matchen en de doos van de greep. Geen hold.frame = de wereld (natuurlijke wand).
//  - STANDFRAME (per klimmer, Climber.standF): o, u (opzij, ⊥ zwaartekracht), v (omhoog langs de wand), n (van de wand weg).
//    Hierin rekenen de spelregels, de houding (bekken: afstand tot de wand, draaien …), de bogen van hand/voet en de nulrichting
//    van knie/elleboog – met dezelfde code als vroeger, want in dit assenstelsel ís de wand weer "z = 0".
// Op de natuurlijke wand zijn beide de wereld (ident): elke omzetting neemt dan de snelle weg (niets omrekenen), zo blijft de
// regressietest bit-identiek en test de kanteltest (tools/tiltTest.js) de andere weg.
// Een frame wissel tussen twee standen (knik, dak – vanaf stap c/e) bestaat nog niet: het standframe wordt bij reset gekozen en
// blijft dan (bekkendoel, pijltjes en bekkenkromme staan erin).
import * as THREE from 'three';
import { wall, env } from './wallShape.js';

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const isAxis = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;

export class Frame {
  // o = oorsprong; x, y, z = assen (eenheidsvectoren, rechtshandig). Standframe: (u, v, n); greepframe: (side, up, n).
  constructor(o, x, y, z) {
    this.o = o.clone(); this.x = x.clone().normalize(); this.y = y.clone().normalize(); this.z = z.clone().normalize();
    this.ident = isAxis(this.o, new THREE.Vector3()) && isAxis(this.x, X) && isAxis(this.y, Y) && isAxis(this.z, Z);
    this.q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(this.x, this.y, this.z));
  }
  // namen voor het standframe (u opzij, v omhoog langs de wand, n van de wand weg) en het greepframe (side, up, n)
  get u() { return this.x; } get v() { return this.y; } get n() { return this.z; }
  get side() { return this.x; } get up() { return this.y; }
  // punt (wereld ↔ frame); out mag p zelf zijn
  toWorld(p, out = new THREE.Vector3()) {
    if (this.ident) return out.copy(p);
    const { x, y, z } = p;
    return out.copy(this.o).addScaledVector(this.x, x).addScaledVector(this.y, y).addScaledVector(this.z, z);
  }
  toLocal(p, out = new THREE.Vector3()) {
    if (this.ident) return out.copy(p);
    const dx = p.x - this.o.x, dy = p.y - this.o.y, dz = p.z - this.o.z, { x, y, z } = this;
    return out.set(dx * x.x + dy * x.y + dz * x.z, dx * y.x + dy * y.y + dz * y.z, dx * z.x + dy * z.y + dz * z.z);
  }
  // richting (zonder oorsprong)
  dirToWorld(d, out = new THREE.Vector3()) {
    if (this.ident) return out.copy(d);
    const { x, y, z } = d;
    return out.set(0, 0, 0).addScaledVector(this.x, x).addScaledVector(this.y, y).addScaledVector(this.z, z);
  }
  dirToLocal(d, out = new THREE.Vector3()) {
    if (this.ident) return out.copy(d);
    const { x, y, z } = this, a = d.x, b = d.y, c = d.z;
    return out.set(a * x.x + b * x.y + c * x.z, a * y.x + b * y.y + c * y.z, a * z.x + b * z.y + c * z.z);
  }
  // een rij van frame-coördinaten (x, y, z) naar de wereld, bv. het bekken [x, y, z, …] van stance.js
  arrToWorld(a, out = new THREE.Vector3()) { return this.toWorld(out.set(a[0], a[1], a[2]), out); }
}

// De wereld als frame (natuurlijke wand)
export const IDENT = new Frame(new THREE.Vector3(), X, Y, Z);

// Frame van een greep (geen hold.frame = wereld)
export const holdFrame = (hold) => (hold && hold.frame) || IDENT;
// Greepframe op een paneel: paneel-assen (U opzij, V omhoog, N van de wand weg) gedraaid over de pakrichting `pak` rond N
// (π = onderhand). `draai` (kleine draaiing voor het uitzicht, zoals op de natuurlijke wand) hoort NIET in het frame.
export function panelHoldFrame(o, U, V, N, pak = 0) {
  const c = Math.cos(pak), s = Math.sin(pak);
  const side = U.clone().multiplyScalar(c).addScaledVector(V, s), up = V.clone().multiplyScalar(c).addScaledVector(U, -s);
  return new Frame(o, side, up, N);
}

// Standframe rond de contactpunten `points` (wereld): n = wandnormaal in het wandpunt het dichtst bij hun midden, u = opzij
// (horizontaal: ⊥ zwaartekracht en ⊥ n), v = n × u (omhoog langs de wand), o = punt van dat raakvlak het dichtst bij de
// oorsprong van de wereld (zo blijven hoogtes in het frame vergelijkbaar met de wereld: de regels kennen een vloer). Natuurlijke
// wand: exact de wereld (IDENT). Onder een dak (n ∥ zwaartekracht) is "opzij" onbepaald: dan de wereld-x (stap e: langs de lip).
export function standFrame(points, g = env.g) {
  const m = new THREE.Vector3();
  for (const p of points) m.add(p);
  if (points.length) m.divideScalar(points.length);
  const c = wall.closest(m), n = wall.normal(c);
  const u = new THREE.Vector3().crossVectors(n, g);
  if (u.lengthSq() < 1e-12) u.copy(X).addScaledVector(n, -n.x); // (dak: wereld-x, loodrecht op n gemaakt)
  u.normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const o = n.clone().multiplyScalar(c.dot(n));
  const F = new Frame(o, u, v, n);
  return F.ident ? IDENT : F;
}
