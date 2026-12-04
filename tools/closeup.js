// Testhulp (in de console): grote close-up van één moment uit de beta, vanuit een gekozen hoek.
//   const { closeup } = await import('/tools/closeup.js'); await closeup(103, { from: [0.6, 0.7, 1.3] });
export async function closeup(upto, { from = [0.6, 0.7, 1.3], look = [0, 0.35, 0.1], mid = false } = {}) {
  document.getElementById('sheet')?.remove();
  document.getElementById('hud').style.display = 'none';
  const c = game.climber;
  await c.loading;
  const key = new URLSearchParams(location.search).get('char') || 'Megan.glb';
  const beta = game.wall.betaFor(key);
  const dt = 1 / 30, still = { x: 0, y: 0 };
  c.reset(game.wall.startFor(key));
  for (let t = 0; t < 1; t += dt) c.update(dt, still);
  for (let i = 0; i < Math.min(upto, beta.length); i++) {
    const [n, h, w] = beta[i];
    c.startMove(n, h);
    const last = mid && i === upto - 1;
    for (let t = 0; c.limbs[n].move && t < 5; t += dt) {
      if (last && c.limbs[n].move.t > 0.5) break;
      c.update(dt, still);
    }
    if (!last) for (let t = 0; t < Math.max(w, 0.8); t += dt) c.update(dt, still);
  }
  game.overview(true);
  const h = c.hip;
  game.camera.position.set(h.x + from[0], h.y + from[1], h.z + from[2]);
  game.controls.target.set(h.x + look[0], h.y + look[1], look[2]);
  game.controls.update();
  game.render();
  return `${key} na ${upto} zetten, toestand ${c.state}`;
}
export function restoreView() {
  document.getElementById('hud').style.display = '';
  game.overview(false);
}
