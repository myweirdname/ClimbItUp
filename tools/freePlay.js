// Free climbing in the page of the game (?wall=hall&body=new&ahead=0&fresh=1): how long does she think, and is what is drawn right? Runs in the background, results grow in F.log.
//
//   const F = await import('/tools/freePlay.js');
//   F.starts(['slab-1', …])                      per problem: is there a start, and how long did it take (all problems when nothing is given)
//   F.climb('slab-1', ['rf:e', 'lh:slab-2/a'])   clicks one after the other, each from where the one before it ended: answer, seconds, and every frame of the move measured on the drawn model
//   await F.skins('slab-1', [clicks])            the same clicks once more: is the skin of the model in the wall?
//   F.busy                                       what it is doing now · picture = gaps between two pictures of the game while she thinks (ms; only means something while the page is visible) · long, longest = times the page itself was busy for more than 50 ms
import * as THREE from 'three';
import { measure, LIMITS } from './plannedTest.js';
import { wall as shape } from '../src/wallShape.js';
import { makeSituation, frameOfStart } from '../src/situation.js';

export const log = []; export let busy = '';
const game = () => window.game, r2 = (x) => Math.round(100 * x) / 100, heap = () => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null);
const LIMBS = ['lh', 'rh', 'lf', 'rf'];
const nap = () => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; setTimeout(() => c.port2.postMessage(0), 50); });
function watch() { // gaps between pictures
  const gaps = [], long = []; let last = null, on = true; const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(e.duration); }); po.observe({ entryTypes: ['longtask'] }); const f = (t) => { if (!on) return; if (last != null) gaps.push(t - last); last = t; requestAnimationFrame(f); }; requestAnimationFrame(f);
  return () => { on = false; for (const e of po.takeRecords()) long.push(e.duration); po.disconnect(); gaps.sort((a, b) => a - b); return gaps.length < 5 ? null : { n: gaps.length, median: Math.round(gaps[gaps.length >> 1]), p99: Math.round(gaps[Math.floor(gaps.length * 0.99)]), max: Math.round(gaps.at(-1)), over50: gaps.filter((x) => x > 50).length, long: long.length, longest: Math.round(Math.max(0, ...long)) }; };
}
// The skin itself against the wall (every third point of the model): cm in the wall per bone, only what is more than 0.5 mm. The capsules of measure() are coarser: they press up to 2 cm in at the hip where the skin does not
export function skin(c) {
  const v = new THREE.Vector3(), by = {}; c.character.updateMatrixWorld(true);
  c.character.traverse((o) => { if (!o.isSkinnedMesh || !o.visible) return; o.skeleton.update(); const { position: p, skinIndex: si, skinWeight: sw } = o.geometry.attributes;
    for (let i = 0; i < p.count; i += 3) { v.fromBufferAttribute(p, i); o.applyBoneTransform(i, v); const d = -100 * shape.shape.dist(v.applyMatrix4(o.matrixWorld)); if (d < 0.05) continue; let k = 0; for (let j = 1; j < 4; j++) if (sw.getComponent(i, j) > sw.getComponent(i, k)) k = j; const b = o.skeleton.bones[si.getComponent(i, k)].name.replace('mixamorig', ''); if (!(by[b] > d)) by[b] = r2(d); } });
  return by;
}
// Every move that is known by now, from the problem's start on, drawn again: what of the skin is in the wall (10 pictures per move)? No searching
export async function skins(id, clicks) {
  const { climber: c, wall, problem } = game(), out = []; problem(id); if (!c.rest) return [{ id, said: c.noStart }]; const still = { x: 0, y: 0 }; c.update(1e-6, still); out.push({ id, start: skin(c) });
  for (const what of clicks) { const [n, name] = what.split(':'), full = name.includes('/') ? name : `${id}/${name}`, hold = c.wallHolds.find((h) => h.displayName === full), a = c.moves.get(c.rest, n, hold.id); if (!a?.ok) { out.push({ id, what, known: !!a }); continue; }
    c.startMove(n, hold); const row = { id, what, skin: {} }; let k = 0; c.update(1e-6, still); while (c.move || c.queue.length) { c.update(1 / 60, still); if (k++ % 10) continue; await nap(); for (const [b, x] of Object.entries(skin(c))) if (!(row.skin[b] > x)) row.skin[b] = x; } for (const [b, x] of Object.entries(skin(c))) if (!(row.skin[b] > x)) row.skin[b] = x; out.push(row); }
  return out;
}
// THE STANCE FRAME (frame.js: sideways, up, away from the wall) is chosen from the start holds and stays; the numbers of a stance are written in it and the search starts from it. Does the search miss
// something when she has climbed onto another face of the wall? The same holds, searched with the frame of the start and with the frame that these holds would give themselves.
// states = [{ lh, rh, lf, rf: display name or null }]; id = the problem she started on
export async function framesTest(id, states) {
  const { climber: c, problem } = game(), out = []; problem(id); while (!c.data) await nap(); const { service, passive } = c.moves.rules, F0 = c.frame0;
  for (const names of states) {
    const holds = Object.fromEntries(LIMBS.map((n) => [n, names[n] ? c.wallHolds.find((h) => h.displayName === names[n]) : null])), on = Object.fromEntries(LIMBS.map((n) => [n, holds[n]?.id ?? null])), F1 = frameOfStart(holds), row = { id, holds: LIMBS.map((n) => names[n] || '-').join(' '), turned: r2(Math.acos(Math.max(-1, Math.min(1, F0.n.reduce((t, x, i) => t + x * F1.n[i], 0)))) * 180 / Math.PI) };
    for (const [name, frame] of [['start', F0], ['own', F1]]) { const t = performance.now(), a = await service.request({ kind: 'first', situation: makeSituation(c.data, c.grips, on, { frame, floor: c.floor }), role: 'rest', passive }, 0); row[name] = a && { ok: a.ok, cost: a.cost && +a.cost.toFixed(4), can: a.can, blocked: a.blocked, s: r2((performance.now() - t) / 1000) }; }
    out.push(row); (window._frames ||= []).push(row);
  }
  return out;
}
async function start(id) {
  const c = game().climber, stop = watch(), t0 = performance.now(); if (game().wall.problem.id !== id || !c.rest) game().problem(id); else c.reset(game().wall.start);
  while (c.starting) await nap(); const { moves } = c, a = c.rest;
  return { start: id, ok: !!a, s: r2((performance.now() - t0) / 1000), cost: a?.cost && r2(a.cost), said: c.noStart, frame: a ? worst(c) : null, picture: stop(), heap: heap(), workers: moves.workers, on: a && Object.values(a.on).length };
}
const worst = (c) => { c.draw(); c.updateDerivedRig(1); const q = measure(c); return Object.fromEntries(Object.entries(LIMITS).filter(([k, x]) => q[k] > x).map(([k]) => [k, `${r2(q[k])} ${q[k + 'At'] || ''}`])); };
export async function starts(ids = game().wall.problems.map((p) => p.id)) { for (const id of ids) { busy = `start ${id}`; const r = await start(id); log.push(r); } busy = ''; return log; }

export async function idle(s = 5) { const stop = watch(), t0 = performance.now(); while (performance.now() - t0 < 1000 * s) await nap(); return stop(); } // nobody thinks: to compare with
export async function climb(id, clicks) {
  busy = `start ${id}`; const c = game().climber, first = await start(id); log.push(first); if (!first.ok) { busy = ''; return; }
  for (const what of clicks) {
    const [n, name] = what.split(':'), full = name.includes('/') ? name : `${id}/${name}`, hold = c.wallHolds.find((h) => h.displayName === full), row = { climb: id, click: what }; log.push(row); if (!hold) { row.said = 'no such hold'; continue; }
    busy = `${id} ${what}`; c.notice = ''; const stop = watch(), t0 = performance.now(), res = c.startMove(n, hold); if (!res.ok) { stop(); row.ok = false; row.s = 0; row.said = res.reason; continue; }
    const q = c.moves.asked; row.saved = !q; let notice = ''; while (c.next && !c.next.answer) await nap(); row.s = r2((performance.now() - t0) / 1000); row.picture = stop(); row.heap = heap();
    row.work = q ? r2(q.tally.ms / 1000) : 0; const a = q?.answer || c.move?.answer; row.ok = !!a?.ok; if (!row.ok) { row.said = a?.text || c.notice; row.why = a?.why; continue; }
    const steps = a.steps || [a]; Object.assign(row, { level: Math.max(...steps.map((x) => x.level || 0)), drop: a.drop || undefined, jump: r2(Math.max(...steps.map((x) => x.jump || 0))), canB: steps.at(-1).canB, weak: Math.max(...steps.map((x) => x.weak || 0)), frames: 0, wrong: 0, worst: {} });
    const still = { x: 0, y: 0 }; for (let k = 0; k < 3; k++) if (!c.move) c.update(1e-6, still);
    while (c.move || c.queue.length) { const E = c.move; c.update(1 / 60, still); row.frames++; if (!(row.frames % 60)) await nap(); const m = measure(c); let bad = false; for (const [k, x] of Object.entries(LIMITS)) if (m[k] > x) { bad = true; if (!(m[k] <= (row.worst[k]?.[0] ?? 0))) row.worst[k] = [r2(m[k]), m[k + 'At'] || '', E?.limb]; } if (bad) row.wrong++; if (row.frames > 6000) break; }
  }
  busy = '';
}
