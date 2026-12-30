// Softer light: light from all around made here in code (no file to download), the sun and the sky light turned down to make room for it.
// No tone curve: the neutral one darkened her and the rock, AgX bleached the hold colours (compared by eye).
import * as THREE from 'three';

const SKY = 0xe8f1ff, HORIZON = 0xb9bcc0, GROUND = 0x6e6459; // colours of the surroundings: above, level, below [assumption: by eye]
const AROUND = 0.5; // strength of the light from all around [assumption: by eye]
const HEMI = 0.8;   // the old sky/ground light, turned down because the surroundings now give part of it [assumption: by eye]
const SUN = 2.0;    // (was 2.2) [assumption: by eye]

function surroundings(renderer) {
  const sky = new THREE.Color(SKY), mid = new THREE.Color(HORIZON), low = new THREE.Color(GROUND), c = new THREE.Color();
  const geo = new THREE.SphereGeometry(10, 24, 16), p = geo.attributes.position, colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 10;
    c.copy(mid).lerp(y > 0 ? sky : low, Math.min(1, Math.abs(y) * 1.6)).toArray(colors, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const room = new THREE.Scene(), mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  room.add(new THREE.Mesh(geo, mat));
  const pmrem = new THREE.PMREMGenerator(renderer), texture = pmrem.fromScene(room, 0.04).texture;
  pmrem.dispose(); geo.dispose(); mat.dispose();
  return texture;
}

export function softLight(renderer, scene, hemi, sun) {
  sun.intensity = SUN;
  scene.environment = surroundings(renderer);
  scene.environmentIntensity = AROUND;
  hemi.intensity = HEMI;
}
