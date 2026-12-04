// Testhulp: dezelfde houding met verschillende instellingen naast elkaar (bv. huidmenging).
//   const { compareMix } = await import('/tools/compare.js'); await compareMix(41, [0, 0.5, 0.7, 1]);
import { closeup } from './closeup.js';

export async function compareMix(upto, mixes = [0, 0.5, 0.7, 1], view = { from: [0.4, 0.7, 1.2], look: [0, 0.4, 0.2] }) {
  await closeup(upto, view);
  const cv = document.querySelector('#app canvas');
  const W = 360, H = 340;
  let grid = document.getElementById('sheet');
  if (!grid) {
    grid = document.createElement('canvas');
    grid.id = 'sheet';
    grid.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#222;max-width:100vw;max-height:100vh';
    document.body.appendChild(grid);
  }
  grid.width = mixes.length * W; grid.height = H;
  const g = grid.getContext('2d');
  const dqs = game.climber.dqs, keep = dqs.mix;
  mixes.forEach((m, i) => {
    dqs.mix = m;
    game.render();
    const sw = cv.width, sh = cv.height, s = Math.min(sw / W, sh / H) * 0.7;
    g.drawImage(cv, (sw - W * s) / 2, (sh - H * s) / 2, W * s, H * s, i * W, 0, W, H);
    g.fillStyle = '#ff0'; g.font = 'bold 18px sans-serif';
    g.fillText(m === 0 ? 'lineair (oud)' : m === 1 ? 'dual quaternion' : `mengsel ${m}`, i * W + 8, 24);
  });
  dqs.mix = keep;
  return 'ok';
}
