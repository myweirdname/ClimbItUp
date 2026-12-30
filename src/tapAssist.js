// A near miss counts: a tap or click next to a hold takes the nearest hold within a small distance on the screen.
// Only asked when nothing is hit exactly (main.js pickHold), so an exact hit always wins.
import * as THREE from 'three';

export const NEAR_TOUCH = 24; // px for a finger [assumption: half of the usual smallest touch target of 48 px]
export const NEAR_MOUSE = 8;  // px for a mouse [assumption]

const p = new THREE.Vector3();
// point = { x, y } in normalised screen coordinates (as for a ray) → the hold whose middle is nearest, or null
export function nearestHold(holds, camera, point, radius, width, height) {
  let best = null, least = radius;
  for (const h of holds) {
    if (!h.mesh.visible) continue;
    p.copy(h.pos).project(camera);
    if (p.z < -1 || p.z > 1) continue; // (behind the camera or out of range)
    const d = Math.hypot((p.x - point.x) * width / 2, (p.y - point.y) * height / 2);
    if (d <= least) { least = d; best = h; }
  }
  return best;
}
