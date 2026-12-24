// Mesh of each hold type, and how far it sticks out. Used by the natural wall (wall.js) and the test hall (hall/hall.js).
import * as THREE from 'three';

export function holdGeometry(type) { // (also used by the test hall, src/hall/hall.js)
  switch (type) {
    case 'jug': {
      const g = new THREE.SphereGeometry(0.075, 14, 10);
      g.scale(1.25, 0.7, 0.9);
      return { geo: g, depth: 0.065 };
    }
    case 'edge':
      return { geo: new THREE.BoxGeometry(0.16, 0.035, 0.06), depth: 0.06 };
    case 'crimp':
      return { geo: new THREE.BoxGeometry(0.09, 0.022, 0.035), depth: 0.035 };
    case 'sloper': {
      const g = new THREE.SphereGeometry(0.1, 14, 10);
      g.scale(1.2, 0.55, 0.45);
      return { geo: g, depth: 0.045 };
    }
    case 'top':
      return { geo: new THREE.BoxGeometry(0.5, 0.08, 0.1), depth: 0.1 };
  }
}
