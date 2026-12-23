// Step 1, part 6: one foot move and one hand move on the real model: film strips and playback. The paths come from tools/movePathTest.js (Node).
//
//   const M = await import('/tools/moveSheet.js');
//   await M.moves({ port })            // 1-moves.json: both moves as plain data (old and new holds, wall), the input for Node
//   await M.sheets(url, { port })      // film strips 1-move-<move>-<variant>.png: 8 moments at equal times, from the side and obliquely
//   await M.pages(url, { port })       // 1-move-<move>.html: the same moves to play, pause and scrub (one file, no server needed)
//   await M.play(url, 'foot')          // that page as a window over the current page
// url = where paths.json can be fetched (`node tools/movePathTest.js export`). Blue line = the way of the hips, orange = of the moving hand or foot.
import * as THREE from 'three';
import * as K from './catalog.js';
import * as R from './regress.js';
import * as MP from '../src/movePath.js';
import { drawPose, gripsAt } from '../src/poseRig.js';
import { situationOf } from '../src/stance.js';
import { HALL_DEF } from '../src/hall/layout.js';
import { wall as shape } from '../src/wallShape.js';

// The two moves of the design: the first foot move of vert-1, and the first hand move of over20-1 (after its foot move). Extra cases, only in this page.
export const MOVES = [
  { id: 'foot', limb: 'rf', cs: { n: 601, id: 'vert-1, right foot up', problem: 'vert-1', k: 0, section: 'S2', expect: '' } },
  { id: 'hand', limb: 'lh', cs: { n: 602, id: 'over20-1 after the foot move, left hand up', problem: 'over20-1', k: 1, section: 'S3', expect: '' } }];
for (const m of MOVES) if (!K.CASES.some((c) => c.n === m.cs.n)) K.CASES.push(m.cs);

// fn(c, H, move, next hold) with the case standing ready (own section, wall shape active); synchronous
export async function withMove(id, fn) {
  const m = MOVES.find((q) => q.id === id); let out;
  await K.compare([m.cs.n], { port: null, w: 20, h: 20, solver: (cs, role, { c, H }) => {
    if (role === 'rest') { const [limb, hold] = H.betaFor()[cs.k]; if (limb !== m.limb) throw new Error(`${cs.problem}: the next move is ${limb}`); out = fn(c, H, m, hold); }
    return { why: '-' };
  } });
  return out;
}

export async function moves({ port = 8180 } = {}) {
  const out = [];
  for (const { id } of MOVES) out.push(await withMove(id, (c, H, m, hold) => ({ id, name: m.cs.id, limb: m.limb, floor: HALL_DEF.mat, blocks: shape.shape.blocks,
    before: situationOf(c, { n: m.limb, hold }, { floor: HALL_DEF.mat }),
    after: situationOf(c, null, { floor: HALL_DEF.mat, holdOf: (n) => (n === m.limb ? hold : c.limbs[n].hold), sharedOf: (n) => c.sharedOf(n) }) })));
  if (port) await fetch(`http://127.0.0.1:${port}/save?name=1-moves.json`, { method: 'POST', body: JSON.stringify(out) });
  return out;
}

// ---------- a frame of the path on the model ----------
export function frameWith(c, fn) {
  c.poseOverride = fn;
  try { do { c.update(1 / 30, { x: 0, y: 0 }, R.BUDGET); } while (c.frameJob); } finally { c.poseOverride = null; }
}
// f = a frame of MP.poseAt; old, hold = the holds of the moving limb. The joints are exactly those of f.P; the fingers open and close as src/poseRig.js says
export function applyFrame(c, limb, old, hold, f) {
  const holds = { ...Object.fromEntries(Object.keys(c.limbs).map((n) => [n, c.limbs[n].hold])), [limb]: old };
  frameWith(c, (cc) => drawPose(cc, f.P, gripsAt(holds, { limb, to: hold }, f)));
}

// ---------- pictures ----------
let rend = null;
const PLAIN = new THREE.MeshStandardMaterial({ color: 0x8f8b84, roughness: 1 });
// Camera around the holds of the move, the same for all frames. draw(ctx, x, y, w, h, 'side' | 'oblique', lines) ; lines = [[points, colour]]
function stage(c, H, pts) {
  const scene = H.group.parent, holds = new Set(H.holds.map((q) => q.mesh)), undo = [];
  if (!scene.children.some((q) => q.isHemisphereLight)) {
    scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6)); const d = new THREE.DirectionalLight(0xffffff, 1.8); d.position.set(2, 5, 6); scene.add(d); scene.background = new THREE.Color(0xe9edf2);
  }
  for (const l of scene.children) if (l.isLight) { const i = l.intensity; l.intensity *= 2.2; undo.push(() => { l.intensity = i; }); }
  H.group.traverse((q) => { if (q.isMesh && [].concat(q.material).some((m) => m.normalMap)) { const m = q.material; q.material = Array.isArray(m) ? m.map((x) => (x.normalMap ? PLAIN : x)) : PLAIN; undo.push(() => { q.material = m; }); } });
  rend = rend || new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); rend.setPixelRatio(1); c.marker.visible = false;
  const tgt = pts.reduce((q, p) => q.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length), nh = c.standF.n.clone().setY(0).normalize(), side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), nh), half = 1.15; tgt.addScaledVector(nh, 0.3);
  const glass = (on) => { const seen = new Set(); H.group.traverse((q) => { if (q.isMesh && !holds.has(q)) for (const m of [].concat(q.material)) if (!seen.has(m)) { seen.add(m); if (on) { m.userData.was = [m.opacity, m.transparent, m.depthWrite]; m.opacity = 0.45; m.transparent = true; m.depthWrite = false; } else [m.opacity, m.transparent, m.depthWrite] = m.userData.was; m.needsUpdate = true; } }); };
  const draw = (ctx, x, y, w, h, view, lines = []) => {
    let cam;
    if (view === 'side') { cam = new THREE.OrthographicCamera(-half * w / h, half * w / h, half, -half, 0.05, 20); cam.position.copy(tgt).addScaledVector(side, 6); } else { cam = new THREE.PerspectiveCamera(40, w / h, 0.05, 30); cam.position.copy(tgt).addScaledVector(nh, 2.6).addScaledVector(side, 1.9).add(new THREE.Vector3(0, 0.6, 0)); }
    cam.lookAt(tgt); cam.updateMatrixWorld(true); rend.setSize(w, h, false);
    if (view === 'side') glass(true); try { rend.render(scene, cam); } finally { if (view === 'side') glass(false); }
    ctx.drawImage(rend.domElement, x, y, w, h);
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.lineWidth = 3;
    for (const [line, colour] of lines) {
      const q = line.map((p) => new THREE.Vector3(...p).project(cam)).map((p) => [x + (p.x + 1) / 2 * w, y + (1 - p.y) / 2 * h]); ctx.strokeStyle = ctx.fillStyle = colour;
      ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.stroke(); if (q.length) { ctx.beginPath(); ctx.arc(...q.at(-1), 5, 0, 7); ctx.fill(); }
    }
    ctx.restore();
  };
  return { draw, done: () => undo.forEach((q) => q()) };
}

const PHASE = { hand: ['4 holds, weight shifts', 'left hand in the air', '4 holds again'], foot: ['4 holds, weight shifts', 'right foot in the air', '4 holds again'] };
const VARIANT = { measured: 'tendons help (only what was measured)', penalty: 'muscles carry everything' };
// Runs fn(frame at time t → { f, draw }) for a path, with the model standing ready
export async function withPath(paths, id, passive, fn) {
  const p = paths.moves[id]?.[passive]; if (!p) return null;
  return withMove(id, (c, H, m, hold) => {
    const old = c.limbs[m.limb].hold, floor = HALL_DEF.mat, before = situationOf(c, { n: m.limb, hold }, { floor }), after = situationOf(c, null, { floor, holdOf: (n) => (n === m.limb ? hold : c.limbs[n].hold), sharedOf: (n) => c.sharedOf(n) });
    const move = MP.makeMove({ limb: m.limb, before, after }, { passive }), at = (t) => MP.poseAt(move, p.frames, t), tip = (P) => (m.limb[1] === 'h' ? P.grip[m.limb] : P.toe[m.limb]);
    const show = (t) => { const f = at(t); applyFrame(c, m.limb, old, hold, f); return f; };
    try { return fn({ c, H, m, move, p, hold, old, at, show, tip, holds: [...Object.values(before.limbs), after.limbs[m.limb]].map((q) => new THREE.Vector3(...q.p)) }); } finally { frameWith(c, null); }
  });
}

const save = (port, name, body) => fetch(`http://127.0.0.1:${port}/save?name=${name}`, { method: 'POST', body });
const load = async (url) => (typeof url === 'string' ? (await fetch(url, { cache: 'no-store' })).json() : url);
const hipOf = (f) => f.P.X, wrongOf = (f) => Math.max(0, ...f.limits.values());

// Film strips: 8 moments at equal times. → [{ id, passive, modelMm, costGap }]: distance between model and computed pose (mm), largest difference with the cost found in Node
export async function sheets(url, { port = 8180, n = 8, w = 230, h = 330, only = null } = {}) {
  const paths = await load(url), out = [];
  for (const id of Object.keys(paths.moves)) for (const passive of Object.keys(paths.moves[id])) if (!only || only === id) {
    const cv = document.createElement('canvas'), top = 34, bar = 24, foot = 62; cv.width = n * w; cv.height = top + bar + 2 * h + foot; const ctx = cv.getContext('2d');
    const text = (x, y, s, font = '14px sans-serif', col = '#111') => { ctx.fillStyle = col; ctx.font = font; ctx.fillText(s, x, y); };
    out.push(await withPath(paths, id, passive, ({ c, H, p, move, show, tip, holds }) => {
      const st = stage(c, H, holds), res = { id, passive, modelMm: 0, at: '', costGap: 0 }, hips = [], tips = [];
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      text(8, 23, `${p.name} — ${VARIANT[passive]} — ${p.total.toFixed(2)} s   (blue: way of the hips, orange: way of the ${id})`, 'bold 18px sans-serif');
      try {
        for (let k = 0, i = 0; k < n; k++) {
          const t = p.total * k / (n - 1), x = k * w, f = show(t); for (; i < p.frames.length && p.frames[i].t <= t; i++) { hips.push(p.frames[i].hip); if (p.frames[i].phase === 1) tips.push(p.frames[i].tip); }
          const d = K.jointDiff(f.P, K.capturePose(c)); if (d.mm > res.modelMm) { res.modelMm = d.mm; res.at = `${d.at} ${t.toFixed(2)} s`; }
          const lines = [[[...hips, hipOf(f)], '#1f5fd0'], ...(f.phase ? [[f.phase === 1 ? [...tips, tip(f.P)] : tips.slice(), '#e8730c']] : [])];
          text(x + 6, top + 17, `${t.toFixed(2)} s  ${PHASE[id][f.phase]}`, 'bold 13px sans-serif', f.phase === 1 ? '#b85600' : '#111');
          st.draw(ctx, x, top + bar, w, h, 'side', lines); st.draw(ctx, x, top + bar + h, w, h, 'oblique', lines);
          const F = f.forces, y = top + bar + 2 * h, bad = wrongOf(f);
          text(x + 6, y + 17, `cost ${f.cost.toFixed(2)}   hip–wall ${(100 * shape.dist(new THREE.Vector3(...f.P.X))).toFixed(0)} cm`);
          text(x + 6, y + 35, F?.maxJoint ? `hands ${Math.round(100 * F.share.hands)} %, ${F.maxJoint.name} ${Math.round(100 * F.maxJoint.util)} %` : 'no balance', '13px sans-serif');
          text(x + 6, y + 53, bad > 0.01 ? 'BROKEN LIMIT' : 'allowed, balanced', '13px sans-serif', bad > 0.01 ? '#b00020' : '#1a7a35');
          ctx.strokeStyle = '#888'; ctx.strokeRect(x, top, w, cv.height - top);
        }
        for (const q of p.frames.filter((_, j) => j % 20 === 0)) { const e = MP.evalFrame(move, q.phase, q.u, q.v, { open: true }); if (q.cost != null) res.costGap = Math.max(res.costGap, Math.abs(e.cost / q.cost - 1)); }
      } finally { st.done(); }
      return res;
    }));
    if (port) await save(port, `1-move-${id}-${passive}.png`, await new Promise((ok) => cv.toBlob(ok, 'image/png')));
  }
  return out;
}

// One page per move, with the pictures inside: both variants, play / pause, slow, scrub
async function pageOf(paths, id, { fps = 30, w = 380, h = 520, quality = 0.8 } = {}) {
  const parts = {};
  for (const passive of Object.keys(paths.moves[id])) parts[passive] = await withPath(paths, id, passive, ({ c, H, p, show, tip, holds }) => {
    const st = stage(c, H, holds), cv = document.createElement('canvas'), n = Math.round(p.total * fps) + 1, pics = [], hips = p.frames.map((f) => f.hip), tips = p.frames.filter((f) => f.phase === 1).map((f) => f.tip); cv.width = 2 * w; cv.height = h; const ctx = cv.getContext('2d');
    try { for (let k = 0; k < n; k++) {
      const t = Math.min(p.total, k / fps), f = show(t), lines = [[[...hips.filter((_, i) => p.frames[i].t <= t), hipOf(f)], '#1f5fd0'], ...(f.phase ? [[tips.slice(0, f.phase === 1 ? Math.ceil(f.u * tips.length) : tips.length), '#e8730c']] : [])];
      st.draw(ctx, 0, 0, w, h, 'side', lines); st.draw(ctx, w, 0, w, h, 'oblique', lines); pics.push([+t.toFixed(3), f.phase, +f.cost.toFixed(2), cv.toDataURL('image/jpeg', quality)]);
    } } finally { st.done(); }
    return { title: VARIANT[passive], pics };
  });
  const name = Object.values(paths.moves[id])[0].name;
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${name}</title>
<style>body{font:16px sans-serif;margin:12px;max-width:${2 * w}px}img{width:100%;display:block;border:1px solid #888}button{font:inherit;padding:.4em .8em;margin:.2em .2em .2em 0}button.on{background:#1f5fd0;color:#fff}input{width:100%}</style>
<h1 style="font-size:20px">${name}</h1><div id="v"></div><img id="i" alt=""><input id="s" type="range" min="0" value="0"><div id="t"></div>
<button id="p">pause</button><button class="q" data-q="1">normal speed</button><button class="q" data-q=".5">1/2</button><button class="q" data-q=".25">1/4</button><p>Left: from the side. Right: obliquely from behind. Blue: way of the hips. Orange: way of the ${id}.</p>
<script>const D=${JSON.stringify(parts)},P=${JSON.stringify(PHASE[id])},$=(i)=>document.getElementById(i);let v=Object.keys(D)[0],t=0,go=true,q=.5,last=0;
const mark=()=>{for(const b of document.querySelectorAll('.q'))b.className='q'+(+b.dataset.q===q?' on':'');for(const b of $('v').children)b.className=b.dataset.v===v?'on':'';$('p').textContent=go?'pause':'play'};
for(const k in D){const b=document.createElement('button');b.textContent=D[k].title;b.dataset.v=k;b.onclick=()=>{v=k;t=0;mark()};$('v').append(b)}
for(const b of document.querySelectorAll('.q'))b.onclick=()=>{q=+b.dataset.q;mark()};$('p').onclick=()=>{go=!go;mark()};$('s').oninput=()=>{go=false;t=+$('s').value/${fps};mark();show()};
const show=()=>{const a=D[v].pics,k=Math.min(a.length-1,Math.round(t*${fps})),f=a[k];$('i').src=f[3];$('s').max=a.length-1;$('s').value=k;$('t').textContent=f[0].toFixed(2)+' s · '+P[f[1]]+' · cost '+f[2].toFixed(2)};
const step=(n)=>{if(go){t+=Math.min(.1,(n-last)/1000)*q;if(t>D[v].pics.at(-1)[0]+.6)t=0;show()}last=n;requestAnimationFrame(step)};mark();requestAnimationFrame(step)</script></html>`;
}
export async function pages(url, { port = 8180, ...opt } = {}) {
  const paths = await load(url), out = [];
  for (const id of Object.keys(paths.moves)) { const html = await pageOf(paths, id, opt); await save(port, `1-move-${id}.html`, html); out.push([id, html.length]); }
  return out;
}
export async function play(url, id = 'foot', opt = {}) {
  const f = document.createElement('iframe'); f.srcdoc = await pageOf(await load(url), id, opt); f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;background:#fff;z-index:9999';
  const x = document.createElement('button'); x.textContent = 'close'; x.style.cssText = 'position:fixed;right:12px;top:12px;z-index:10000'; x.onclick = () => { f.remove(); x.remove(); }; document.body.append(f, x);
}
