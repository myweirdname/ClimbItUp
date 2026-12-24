// The state of a climber without any game rules: what it is holding, stamina, state, the ring around the chosen limb.
// Climber (climber.js) adds the rules of the old body; the new body (plannedClimber.js) builds on this alone.
import * as THREE from 'three';
import { LIMBS, contactPoint, contactsOf } from './limbNames.js';
import { IDENT, standFrame } from './frame.js';
import { env, gIsDown } from './wallShape.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const START_Z = 0.3; // hip-to-wall distance before the first reset

export class ClimberState {
  constructor(scene) {
    this.limbs = {};
    for (const n of LIMBS) this.limbs[n] = { name: n, hold: null, pos: V(), move: null };
    this.standF = IDENT;               // stance frame (frame.js): chosen at reset from the start holds
    this.hip = V(0, 1, START_Z);      // pelvis centre as the body is now (world)
    this.hipTarget = this.hip.clone(); // where the rules want the pelvis (stance frame: x sideways, y up, z distance to the wall)
    this.hipYaw = 0;                   // rotation of the pelvis according to the rules
    this.com = V();
    this.comVel = V();
    this.shift = V();                  // pelvis shift by the player (arrows; stance frame)
    this.stamina = 100;
    this.balance = 0;
    this.load = 0;
    this.state = 'climbing';
    this.fallReason = '';
    this.fallTime = 0;
    // ring around the selected limb (setSelected)
    this.marker = new THREE.Mesh(
      new THREE.TorusGeometry(0.09, 0.015, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xffc400 })
    );
    this.marker.visible = false;
    scene.add(this.marker);
  }

  // ---------- Start ----------
  // Limbs on their start holds, the stance frame around them, and everything of the last climb forgotten
  resetHolds(start) {
    for (const n of LIMBS) {
      const l = this.limbs[n];
      l.hold = start[n];
      l.move = null;
      l.pos.copy(contactPoint(start[n], n));
    }
    // stance frame around the start holds (natural wall: the world); stays until the next reset
    this.standF = standFrame(LIMBS.filter((n) => start[n]).map((n) => this.limbs[n].pos));
    this.shift.set(0, 0, 0);
    this.stamina = 100;
    this.state = 'climbing';
    this.fallTime = 0;
  }

  // The measurements of the loaded character (character.js). Climber passes them on to its rules instead
  setBody(body) { this.measured = body; }
  get body() { return this.measured; }

  contacts() {
    return contactsOf(this.limbs);
  }

  // Where the hand/foot of the body is now (departure point of a move)
  endPos(name) {
    return this.limbs[name].pos.clone();
  }

  autoPick(hold) {
    // G: hold higher than the hip (relative to gravity)
    const high = gIsDown() ? hold.pos.y > this.hip.y + 0.1 : -hold.pos.clone().sub(this.hip).dot(env.g) > 0.1;
    const order = high ? [['lh', 'rh'], ['lf', 'rf']] : [['lf', 'rf'], ['lh', 'rh']];
    for (const group of order) {
      const ok = group
        .filter((n) => this.check(n, hold).ok)
        .sort((a, b) => this.rootPos(a).distanceTo(hold.pos) - this.rootPos(b).distanceTo(hold.pos));
      if (ok.length) return ok[0];
    }
    return null;
  }

  startFall(reason) {
    if (this.state !== 'climbing') return;
    this.state = 'falling';
    this.fallReason = reason;
    this.fallTime = 0;
    for (const n of LIMBS) {
      this.limbs[n].hold = null;
      this.limbs[n].move = null;
    }
  }

  setSelected(name) {
    this.selected = name;
  }

  //marker geometry/material are created per Climber instance, not shared
  dispose() {
    if (this.marker) {
      this.marker.parent?.remove(this.marker);
      this.marker.geometry?.dispose();
      this.marker.material?.dispose();
      this.marker = null;
    }
  }
}
