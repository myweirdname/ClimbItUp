// At the first opening and after choosing a route: the whole route in view for a moment, then back to her by itself. Drawing only: the camera, nothing else.
// It never holds up a click: a press on the wall freezes the picture (so a tap lands on what was seen) and the camera returns as soon as the press is over;
// a key, the wheel or a button does the same at once. Only the distance and the point looked at return: a turn made by the player stays.
import * as THREE from 'three';

const HOLD_MS = 1800, BACK_MS = 1100, QUICK_MS = 350; // the whole route, the way back, the way back after a press [assumption: by eye]
const AROUND = 0.35; // m of wall around the outer holds [assumption]
const ease = (t) => t * t * (3 - 2 * t);

export class RouteIntro {
  // follow() = the point the camera looks at during play · canvas = where the player presses
  constructor(camera, controls, canvas, follow) {
    Object.assign(this, { camera, controls, follow, state: null, down: 0 });
    canvas.addEventListener('pointerdown', () => { this.down++; this.stop(); });
    for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { this.down = Math.max(0, this.down - 1); });
    for (const type of ['keydown', 'wheel']) addEventListener(type, () => this.stop());
    addEventListener('click', (e) => { if (e.target.closest?.('button')) this.stop(); }, true);
  }
  get active() { return !!this.state; }

  // points = what must be in view · dir = from the wall to the camera · top, bottom = px of the screen covered by panels
  start(points, dir, { top = 0, bottom = 0 } = {}) {
    const { camera, controls } = this; this.cancel(); if (!points.length) return;
    const back = camera.position.distanceTo(controls.target), most = controls.maxDistance, box = new THREE.Box3().setFromPoints(points).expandByScalar(AROUND);
    const size = box.getSize(new THREE.Vector3()), target = box.getCenter(new THREE.Vector3()), n = dir.clone().normalize();
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), free = Math.max(0.4, 1 - (top + bottom) / innerHeight);
    const dist = Math.max(back, size.y / (2 * tan * free), size.x / (2 * tan * camera.aspect * 0.92)) + size.z / 2;
    target.y += ((top - bottom) / innerHeight) * tan * dist; // (the middle of the route in the middle of the free part of the screen)
    controls.maxDistance = Math.max(most, dist);
    controls.target.copy(target); camera.position.copy(target).addScaledVector(n, dist); controls.update();
    this.state = { most, back, since: null, pressed: false };
  }
  // the player wants to go on
  stop() { const s = this.state; if (!s || s.pressed) return; s.pressed = true; s.from = null; }
  // gone at once, the camera stays where it is (another view takes over)
  cancel() { const s = this.state; this.state = null; if (s) this.controls.maxDistance = s.most; }

  // every frame while active; seen = the player can see the picture (the character has loaded)
  update(seen) {
    const s = this.state, { camera, controls } = this, now = performance.now(); if (!s || !seen) return;
    s.since ??= now;
    if (this.down || (!s.pressed && now - s.since < HOLD_MS)) return;
    if (!s.from) s.from = { t: now, target: controls.target.clone(), dist: camera.position.distanceTo(controls.target) };
    const k = Math.min(1, (now - s.from.t) / (s.pressed ? QUICK_MS : BACK_MS)), a = ease(k), dir = camera.position.clone().sub(controls.target).normalize();
    controls.target.lerpVectors(s.from.target, this.follow(), a);
    camera.position.copy(controls.target).addScaledVector(dir, s.from.dist + (s.back - s.from.dist) * a);
    if (k === 1) this.cancel();
  }
}
