// Kanteltest (stap a1 testzaal, 2026-12-10; .claude/review-testzaal-klaar.md §4.1). Bewijst dat de keten haar omgeving
// (wandvorm, greepframes, zwaartekracht, standframe) overal gebruikt en nergens nog stilzwijgend "wand = vlak z = 0, omhoog = +y"
// aanneemt: de natuurlijke wand (seed 7) wordt één keer gewoon gespeeld en één keer met de HELE WERELD gedraaid (wand, grepen,
// zwaartekracht – de beginstand volgt uit de grepen), over twee assen tegelijk (zodat verwisselde assen opvallen). Elk beeld:
// de botten van de gedraaide run terug gedraaid ↔ de gewone run, ≤ TOL (1e-6 m), en per beeld dezelfde keuzes (techniek,
// voetstanden, vangnet, extra pogingen). Geen hash: terugdraaien geeft afrondingen in de laatste bit.
//
//   const T = await import('/tools/tiltTest.js');
//   T.run().then((r) => window._t = r)          // 3 personages × 2 kantelingen (±3–5 min), voortgang T.progress
//   T.table(_t)
//   T.run({ chars: ['ErikaArcher.glb'], tilts: ['x30 z20'], maxMoves: 10 })   // sneller
//
// Controle van de test zelf (mutatiecontrole): laat één omzetting weg (bv. de boog HAND_ARC weer langs wereld-z in movePath) →
// deze test moet rood worden.
import * as THREE from 'three';
import { createWall } from '../src/wall.js';
import { RigClimber } from '../src/rigClimber.js';
import { wall as shape, env, planeShape, G_DOWN } from '../src/wallShape.js';
import { Frame } from '../src/frame.js';
import { holdRot } from '../src/holds.js';

export const TOL = 1e-6;
export const CHARS = ['ErikaArcher.glb', 'Megan.glb', 'Ninja.glb'];
const D = Math.PI / 180;
// twee kantelingen, elk over twee (of drie) assen
export const TILTS = {
  'x30 z20': new THREE.Quaternion().setFromEuler(new THREE.Euler(30 * D, 0, 20 * D, 'ZYX')),
  'y-25 x-40 z15': new THREE.Quaternion().setFromEuler(new THREE.Euler(-40 * D, -25 * D, 15 * D, 'XYZ')),
};
const DT = 1 / 30, SETTLE = 0.8, FIRST_REST = 1;
const scene = new THREE.Scene();
export let progress = '';
const say = (s) => { progress = s; console.log('[tilt]', s); };
const pause = () => new Promise((r) => setTimeout(r, 0));

// De wand gedraaid over Q: grepen (positie, mesh, greepframe, draaiing rond de normaal), beta en start op de nieuwe grepen
export function tiltWall(w, Q) {
  const map = new Map(), m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const F = new Frame(new THREE.Vector3(), new THREE.Vector3(1, 0, 0).applyQuaternion(Q), new THREE.Vector3(0, 1, 0).applyQuaternion(Q),
    new THREE.Vector3(0, 0, 1).applyQuaternion(Q));
  const holds = w.holds.map((h) => {
    h.mesh.updateWorldMatrix(true, false);
    m.copy(h.mesh.matrixWorld).decompose(p, q, s);
    const mesh = new THREE.Mesh(h.mesh.geometry);
    mesh.position.copy(p).applyQuaternion(Q); mesh.quaternion.copy(Q).multiply(q); mesh.scale.copy(s);
    mesh.updateMatrixWorld(true);
    const t = { ...h, pos: h.pos.clone().applyQuaternion(Q), mesh, frame: F, rot: holdRot(h) };
    map.set(h, t);
    return t;
  });
  const conv = (o) => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v ? map.get(v) : v]));
  return {
    holds,
    startFor: (f) => conv(w.startFor(f)),
    betaFor: (f) => { const b = w.betaFor(f) || (w.pathFor && w.pathFor(f)); return b && b.map(([n, h, ...r]) => [n, map.get(h), ...r]); },
  };
}

// Eén run: elk beeld de wereldposities van alle botten (Float64Array) + de keuzes
export async function play(file, W, Q, maxMoves, names = null, onFrame = null) {
  const c = new RigClimber(scene, file);
  await c.loading;
  const bones = [];
  c.character.traverse((o) => { if (o.isBone) bones.push(o); });
  if (names) names.push(...bones.map((b) => b.name));
  c.obstacles = W.holds;
  const beta = W.betaFor(file) || (W.pathFor && W.pathFor(file)); // (geen volledige beta: de weg tot waar het vastloopt)
  const pos = [], picks = [], v = new THREE.Vector3(), Qi = Q ? Q.clone().invert() : null;
  if (Q) { shape.use(planeShape(new THREE.Vector3(), new THREE.Vector3(0, 0, 1).applyQuaternion(Q))); env.g.copy(G_DOWN).applyQuaternion(Q); }
  try {
    const still = { x: 0, y: 0 };
    const step = (i) => {
      c.update(DT, still);
      const a = new Float64Array(bones.length * 3);
      bones.forEach((b, k) => { b.getWorldPosition(v); if (Qi) v.applyQuaternion(Qi); a[3 * k] = v.x; a[3 * k + 1] = v.y; a[3 * k + 2] = v.z; });
      pos.push(a);
      const st = c.stance, kp = c.keyPlan;
      if (onFrame) onFrame(c, i);
      picks.push(`${i}|${st ? st.tech : '-'}|${st ? JSON.stringify(st.feet) : ''}|${c.safetyNow}/${c.safetyFallback}|st${c.steepNow}|${kp ? kp.wallTries ?? '' : ''}|${c.state}`);
    };
    c.reset(W.startFor(file));
    for (let t = 0; t < FIRST_REST; t += DT) step(-1);
    const n = Math.min(beta.length, maxMoves);
    for (let i = 0; i < n; i++) {
      const [limb, hold, wait] = beta[i];
      const r = c.startMove(limb, hold);
      if (!r.ok) { picks.push(`geweigerd ${i} ${r.reason}`); break; }
      for (let t = 0; c.limbs[limb].move && t < 5; t += DT) step(i);
      for (let t = 0; t < Math.max(wait ?? SETTLE, SETTLE); t += DT) step(i);
      if (c.state !== 'climbing') break;
    }
    return { pos, picks, frame: c.standF, moves: n };
  } finally {
    shape.use(null); env.g.copy(G_DOWN);
    c.scene.remove(c.character); c.scene.remove(c.marker);
  }
}

// 3 personages × kantelingen: grootste afwijking (m) per beeld, eerste beeld boven TOL, keuzes die verschillen
export async function run({ chars = CHARS, tilts = Object.keys(TILTS), seed = 7, maxMoves = Infinity } = {}) {
  const t0 = performance.now();
  say(`wand seed ${seed}`);
  await pause();
  const w = createWall(scene, { mode: 'natural', seed });
  scene.remove(w.group);
  const rows = [];
  for (const file of chars) {
    say(`${file} gewoon`);
    await pause();
    const A = await play(file, w, null, maxMoves);
    for (const name of tilts) {
      say(`${file} gekanteld ${name}`);
      await pause();
      const Q = TILTS[name], B = await play(file, tiltWall(w, Q), Q, maxMoves);
      let max = 0, at = -1, first = -1;
      const nf = Math.min(A.pos.length, B.pos.length);
      for (let f = 0; f < nf; f++) {
        const a = A.pos[f], b = B.pos[f];
        let d = 0;
        for (let k = 0; k < a.length; k += 3) d = Math.max(d, Math.hypot(a[k] - b[k], a[k + 1] - b[k + 1], a[k + 2] - b[k + 2]));
        if (d > max) { max = d; at = f; }
        if (first < 0 && d > TOL) first = f;
      }
      let pickDiff = 0, firstPick = null;
      for (let f = 0; f < Math.max(A.picks.length, B.picks.length); f++) {
        if (A.picks[f] !== B.picks[f]) { pickDiff++; if (!firstPick) firstPick = { beeld: f, gewoon: A.picks[f], gekanteld: B.picks[f] }; }
      }
      const fr = B.frame, Qf = new THREE.Quaternion().copy(fr.q).invert().multiply(TILTS[name]);
      rows.push({ personage: file.replace('.glb', ''), kanteling: name, beelden: [A.pos.length, B.pos.length], zetten: A.moves,
        maxM: max, bijBeeld: at, eersteBovenTol: first, keuzesAnders: pickDiff, eersteKeuze: firstPick,
        standframeFoutRad: +(2 * Math.acos(Math.min(1, Math.abs(Qf.w)))).toExponential(2),
        ok: max <= TOL && pickDiff === 0 && A.pos.length === B.pos.length });
    }
  }
  const res = { rows, groen: rows.every((r) => r.ok), ms: Math.round(performance.now() - t0) };
  say(`klaar in ${(res.ms / 1000).toFixed(1)} s – ${res.groen ? 'GROEN' : 'ROOD'}`);
  return res;
}

export function table(res) {
  return res.rows.map((r) => `${r.ok ? 'GROEN' : 'ROOD '} | ${r.personage} ${r.kanteling} | ${r.beelden.join('/')} beelden, ${r.zetten} zetten | ` +
    `max ${r.maxM.toExponential(2)} m (beeld ${r.bijBeeld}) | eerste > 1e-6: ${r.eersteBovenTol} | keuzes anders: ${r.keuzesAnders}` +
    (r.eersteKeuze ? ` (beeld ${r.eersteKeuze.beeld}: ${r.eersteKeuze.gewoon} ↔ ${r.eersteKeuze.gekanteld})` : '') +
    ` | standframe ${r.standframeFoutRad} rad`).join('\n');
}
