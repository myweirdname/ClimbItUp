// A natural wall as fixed data (natural/seed<n>.json). Its holds were once chosen so that an average adult can reach the top, by a builder that no longer exists
// (tools/newWall.js makes the data of another wall, without that promise).
//   file = { seed, top, starts: { default, <character file>: { lh, rh, lf, rf } }, holds: [[x, y, type, role, rot], …] }    a hold is its place in the list
import { HOLD_TYPES } from './holds.js';
import { makeRng, rockScene, PAD_TOP } from './rockWall.js';

export async function loadFixedWall(scene, seed) {
  const r = await fetch(new URL(`./natural/seed${seed}.json`, import.meta.url), { cache: 'no-cache' });
  if (!r.ok) throw new Error(`no saved wall for seed ${seed}`);
  return fixedWall(scene, await r.json());
}
export function fixedWall(scene, data) {
  const { group, addHold, dispose } = rockScene(scene, makeRng(data.seed)); // (the same rock: its numbers are drawn before those of the holds)
  const holds = data.holds.map(([x, y, type, role, rot]) => Object.assign(addHold(x, y, type, HOLD_TYPES[type].color, -1, rot), { role }));
  const toHolds = (on) => Object.fromEntries(Object.entries(on).map(([n, i]) => [n, holds[i]]));
  return { mode: 'natural', seed: data.seed, group, holds, routes: [], top: holds[data.top], start: toHolds(data.starts.default), floor: PAD_TOP, info: {}, dispose,
    startFor: (key) => toHolds(data.starts[key] || data.starts.default) };
}
