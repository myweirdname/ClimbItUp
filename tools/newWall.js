// The data of another natural wall (src/fixedWall.js), from a seed. In a page of the game:
//   const N = await import('/tools/newWall.js'); N.newWall(8)     → text: save it as src/natural/seed8.json and set NATURAL_SEED in src/main.js to 8
// The holds are random, denser and better low down than high up. NOTHING here checks that the wall can be climbed: seed 7 got extra holds once where an average adult was stuck,
// from a computer climber that no longer exists. newWall(7) gives the first holds of that wall, without the extra ones.
import * as THREE from 'three';
import { TOP_Y } from '../src/holds.js';
import { makeRng, rockScene } from '../src/rockWall.js';

export function naturalLayout(rand) {
  const holds = [];
  const add = (x, y, type, role) => {
    holds.push([x, y, type, role, type === 'top' ? 0 : (rand() - 0.5) * 0.5]);
    return holds.length - 1;
  };
  const start = { lh: add(-0.22, 1.85, 'jug', 'start'), rh: add(0.22, 1.85, 'jug', 'start'), lf: add(-0.2, 0.32, 'edge', 'start'), rf: add(0.2, 0.32, 'edge', 'start') };
  const top = add(0, TOP_Y, 'top', 'top');
  const tooClose = (x, y) => holds.some((h) => Math.hypot(h[0] - x, h[1] - y) < 0.38);
  for (let y = 0.6; y < TOP_Y - 0.2; y += 0.32 + rand() * 0.08) {
    const count = 2 + (rand() < 0.5 ? 1 : 0);
    for (let k = 0; k < count; k++) {
      for (let tries = 0; tries < 20; tries++) {
        const x = (rand() * 2 - 1) * 1.7, yy = y + (rand() - 0.5) * 0.1;
        if (tooClose(x, yy)) continue;
        const f = y / TOP_Y, w = { jug: 0.55 - 0.35 * f, edge: 0.3, crimp: 0.08 + 0.25 * f, sloper: 0.07 + 0.08 * f };
        let r = rand() * (w.jug + w.edge + w.crimp + w.sloper), type = 'jug';
        for (const t of ['jug', 'edge', 'crimp', 'sloper']) if ((r -= w[t]) <= 0) { type = t; break; }
        add(x, yy, type, 'wall');
        break;
      }
    }
  }
  return { holds, start, top };
}

export function newWall(seed) {
  const rand = makeRng(seed); rockScene(new THREE.Scene(), rand).dispose(); // (the rock is drawn first, from the same numbers)
  const { holds, start, top } = naturalLayout(rand);
  return `{ "seed": ${seed}, "top": ${top}, "starts": ${JSON.stringify({ default: start })},\n"holds": [\n${holds.map((h) => JSON.stringify(h)).join(',\n')}\n] }\n`;
}
