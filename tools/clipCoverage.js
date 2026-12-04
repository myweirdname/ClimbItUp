// Analyse (in de console): dekken de Mixamo-klimanimaties de houdingen die het spel nodig heeft?
//   const { coverage } = await import('/tools/clipCoverage.js'); await coverage();
// Neemt van elke animatie elk 1/15 s een beeld, meet waar handen en voeten zitten t.o.v. de heup (in de
// eigen ruimte van het personage) en vergelijkt dat met de houdingen uit de beta van de computerklimmer.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { wp, findBones } from '../src/rig.js';

const CLIPS = ['Climbing Up Wall', 'Climbing Down Wall', 'Climbing', 'Climbing (1)', 'Climbing2', 'Climbing3',
  'Climbing Down', 'Climbing Ladder', 'Hanging Idle', 'Hanging', 'Braced Hang', 'Braced Hang Shimmy',
  'Braced Hang Hop Up', 'Braced Hang Hop Left', 'Braced Hang Hop Right', 'Braced Hang To Crouch',
  'Free Hang Hop Left', 'Free Hang Hop Right', 'Climbing To Top'];
const loader = new FBXLoader();
const ENDS = ['lh', 'rh', 'lf', 'rf'];

export async function coverage({ char = 'XBot.fbx', clips = CLIPS } = {}) {
  const base = await loader.loadAsync('/assets/mixamo/' + encodeURIComponent(char));
  base.traverse((o) => { o.name = o.name.replace(/^mixamorig\d*:?/, 'mixamorig'); });
  base.scale.setScalar(0.01);
  base.updateMatrixWorld(true);
  const B = findBones(base);
  const end = (n) => B[n][2];
  const armLen = wp(B.lh[0]).distanceTo(wp(B.lh[1])) + wp(B.lh[1]).distanceTo(wp(B.lh[2]));
  const mixer = new THREE.AnimationMixer(base);
  const lib = [];
  const perClip = {};
  for (const name of clips) {
    let clip;
    try { clip = (await loader.loadAsync('/assets/mixamo/' + encodeURIComponent(name + '.fbx'))).animations[0]; }
    catch { perClip[name] = 'niet gevonden'; continue; }
    clip.tracks.forEach((t) => { t.name = t.name.replace(/mixamorig\d*:?/, 'mixamorig'); });
    mixer.stopAllAction();
    const act = mixer.clipAction(clip);
    act.play();
    let n = 0;
    for (let t = 0; t < clip.duration; t += 1 / 15) {
      act.time = t;
      mixer.update(0);
      base.updateMatrixWorld(true);
      const hips = B.hips;
      const inv = hips.matrixWorld.clone().invert(); // ruimte van het bekken
      // Liever de ruimte van het hele personage (rechtop): hips-positie + personage-assen
      const hp = wp(hips);
      const v = ENDS.map((e) => wp(end(e)).sub(hp));
      lib.push({ clip: name, t, v });
      n++;
    }
    perClip[name] = n;
  }
  window._poseLib = lib;
  return { armLen: +armLen.toFixed(3), beelden: lib.length, perClip };
}

// Vergelijk met de houdingen die het spel nodig heeft (uit de beta van het huidige personage)
export function compare() {
  const lib = window._poseLib;
  const c = game.climber, key = new URLSearchParams(location.search).get('char') || 'Megan.glb';
  const beta = game.wall.betaFor(key);
  const s = { ...game.wall.startFor(key) };
  const dists = [], worst = [];
  const { contactPoint } = game;
  for (let i = -1; i < beta.length; i++) {
    if (i >= 0) s[beta[i][0]] = beta[i][1];
    const cs = ENDS.map((n) => ({ name: n, pos: s[n].pos.clone().add(new THREE.Vector3(0, n[1] === 'h' ? 0.03 : 0.05, n[1] === 'h' ? 0.05 : 0.07)) }));
    const hip = c.plan(cs);
    // spel: personage kijkt naar -z; Mixamo-personage kijkt naar +z → x en z spiegelen
    const need = cs.map((x) => new THREE.Vector3(-(x.pos.x - hip.x), x.pos.y - hip.y, -(x.pos.z - hip.z)));
    let best = Infinity, bi = -1;
    for (let k = 0; k < lib.length; k++) {
      let d = 0;
      for (let e = 0; e < 4; e++) d += lib[k].v[e].distanceTo(need[e]);
      if (d < best) { best = d; bi = k; }
    }
    dists.push(best / 4);
    if (best / 4 > 0.25) worst.push([i, +(best / 4).toFixed(2), lib[bi].clip]);
  }
  dists.sort((a, b) => a - b);
  const q = (p) => +dists[Math.floor(p * (dists.length - 1))].toFixed(3);
  return { houdingen: dists.length, gemFoutPerLedemaat_m: { p10: q(0.1), mediaan: q(0.5), p90: q(0.9), max: q(1) }, slechtste: worst.slice(0, 8) };
}
