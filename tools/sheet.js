// Testhulp (in de console): await import('/tools/sheet.js'); await sheet({ picks: [...] })
// window.sheet({ picks: [beta-indexen], mid: true/false, cols, view }) → toont een raster over het scherm.
window.sheet = async (opts = {}) => {
  const { picks = [], mid = false, cols = 4, view = 'side', label = '' } = opts;
  const c = game.climber;
  await c.loading;
  const key = new URLSearchParams(location.search).get('char') || 'Megan.glb';
  const beta = game.wall.betaFor(key);
  const dt = 1 / 30, still = { x: 0, y: 0 };
  const cv = document.querySelector('#app canvas');
  const W = 320, H = 300, rows = Math.ceil(picks.length / cols);
  let grid = document.getElementById('sheet');
  if (!grid) {
    grid = document.createElement('canvas');
    grid.id = 'sheet';
    grid.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#222;max-width:100vw;max-height:100vh';
    document.body.appendChild(grid);
  }
  grid.width = cols * W; grid.height = rows * H;
  const g = grid.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, grid.width, grid.height);
  game.overview(true); // camera niet laten volgen
  const V = game.camera.position.constructor;
  const shoot = (slot, label) => {
    const h = c.hip;
    const off = { front: new V(0.0, 0.35, 2.4), profile: new V(2.3, 0.3, 0.45), side: new V(1.5, 0.45, 2.1), close: new V(0.5, 0.75, 1.5) }[view];
    game.camera.position.copy(h).add(off);
    game.controls.target.set(h.x, h.y + 0.25, 0.1);
    game.controls.update();
    game.render();
    const sw = cv.width, sh = cv.height, s = Math.min(sw / W, sh / H) * 0.62;
    const cw = W * s, ch = H * s;
    g.drawImage(cv, (sw - cw) / 2, (sh - ch) / 2, cw, ch, (slot % cols) * W, Math.floor(slot / cols) * H, W, H);
    g.fillStyle = '#ff0'; g.font = 'bold 16px sans-serif';
    g.fillText(label, (slot % cols) * W + 6, Math.floor(slot / cols) * H + 20);
  };
  c.reset(game.wall.startFor(key));
  for (let t = 0; t < 1.2; t += dt) c.update(dt, still);
  let slot = 0, i = 0;
  for (const p of picks) {
    for (; i < p; i++) {
      const [n, h, w] = beta[i];
      c.startMove(n, h);
      for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
      for (let t = 0; t < Math.max(w, 0.6); t += dt) c.update(dt, still);
    }
    if (mid) {
      const [n, h] = beta[i];
      c.startMove(n, h);
      while (c.limbs[n].move && c.limbs[n].move.t < 0.5) c.update(dt, still);
      shoot(slot++, `${key.replace('.glb', '')} zet ${i} ${n} (onderweg)`);
      for (let t = 0; c.limbs[n].move && t < 5; t += dt) c.update(dt, still);
      for (let t = 0; t < 0.6; t += dt) c.update(dt, still);
      i++;
    } else shoot(slot++, `${label}${key.replace('.glb', '')} zet ${i}`);
  }
  return `${slot} beelden, beta ${beta.length} zetten`;
};
window.unsheet = () => { document.getElementById('sheet')?.remove(); game.overview(false); };
'ok';
