// The quadratic model of a path (pathSQP.js) and its answer, in WebAssembly (src/kernel/path.ts): here only what changed is laid in that memory. The poses of the path stay there from round to round.
//
//   M = pathModel(move, { N, SC, nv, count, marginOf, fixed })                       for one search; also with other searches in between
//   M.ask(F, E, G, bad, box, rho) → { x, pred } or null                              F: poses (layout), E: what they are (lookAt), G: slopes (or null), bad: which break a limit now
//   M.correct(F2) → { x } or null                                                    the same problem with the limits at their value in F2
//   M.done(second)                                                                   which of the two answers is the one: its active rows go first in the next round
import * as Same from './sameMath.js';
import { Q, claim } from './workKernel.js';
import { flexOf, LEAN_AT, LIMBS, RATE, REACH_TIME, SPREAD } from './movePath.js';

let owner = null, room = { N: 0, P: 0, U: 0, L: 0, V: 0 }, names = new Map(), mem = null;
const WI = 16, WAYS = 4, D = Math.PI / 180, nameOf = (k) => { let y = names.get(k); if (y === undefined) names.set(k, y = names.size); return y; }; // (path.ts)
let p = null, I, X, NU; // places · whole numbers · all numbers · room
function views() { mem = Q.memory.buffer; I = new Int32Array(mem); X = new Float64Array(mem); }

const turn = () => { if (claim('path')) { room = { N: 0, P: 0, U: 0, L: 0, V: 0 }; owner = null; } }; // (somebody else worked in this memory)

export function pathModel(move, { N, SC, nv, count, marginOf, fixed }) {
  const lean = move.lean, legs = move.how !== 'hold', wx = 20 + N, last = legs ? LEAN_AT : 17; let had = new Int32Array(0), one = had, two = had, asked = null, heldF = [], heldE = [], heldG = [];
  const take = (need) => { // the memory is ours now, and big enough
    if (Object.keys(need).some((k) => room[k] < need[k])) { for (const k in need) if (room[k] < need[k]) room[k] = k === 'N' ? need[k] : Math.ceil(need[k] * 1.25); const at = Q.pathRoom(room.N, room.P, room.U, room.L, room.V); p = [...new Int32Array(Q.memory.buffer, at, 18)]; owner = null; }
    if (mem !== Q.memory.buffer) views(); if (owner === me) return; owner = me; heldF = []; heldE = []; heldG = []; const [sc, rt, fx, fr] = p.slice(11, 15), S = move.before.frame;
    for (let j = 0; j < N; j++) { X[sc / 8 + j] = SC[j]; X[rt / 8 + j] = j < 6 || (j >= last && j < LEAN_AT) ? 0 : (j < 9 ? RATE.back : RATE.limb) * D / (j < LEAN_AT ? 1 : lean); I[fx / 4 + j] = fixed?.includes(j) ? 1 : 0; }
    X.set([...S.u, ...S.v, -S.n[0], -S.n[1], -S.n[2]], fr / 8);
  };
  const lay = (F, E, G, bad, times) => {
    let U = 0, L = 0; for (const q of G) if (q) { U = Math.max(U, q.U[0].length); L = Math.max(L, q.L.size); } take({ N, P: F.length, U, L, V: nv });
    const [pI, pX, pG, pW, pF, pU, pK, pA, pV, pN] = p, cn = room.N, cu = room.U, cl = room.L, wide = 20 + cn;
    for (let i = 0; i < F.length; i++) {
      const f = F[i], e = E[i], q = G[i], o = pI / 4 + WI * i, x = pX / 8 + wide * i;
      if (heldF[i] !== f) { heldF[i] = f; if (f.moves.length > WAYS) throw new Error('a pose with too many control points'); I[o + 1] = f.same ? 1 : 0; I[o + 2] = f.moves.length; f.moves.forEach(([c, y], k) => { I[o + 8 + k] = c; X[x + k] = y; }); X[x + 4] = f.air; }
      X[x + 5] = times[i]; I[o + 7] = -1; I[o] = q ? 1 : 0; const fresh = heldE[i] !== e, news = q && heldG[i] !== q;
      if (fresh) { heldE[i] = e; X[x + 6] = e.cost; I[o + 6] = e.deep ? 1 : 0; for (let k = 0; k < 4; k++) X[x + 7 + k] = flexOf(e.P, LIMBS[k]); const { r, u, f: h } = e.P.pelvis; for (let k = 0; k < 3; k++) { X[x + 11 + k] = r[k]; X[x + 14 + k] = u[k]; X[x + 17 + k] = h[k]; } X.set(e.w, x + 20); }
      if (news) {
        heldG[i] = q; const nu = q.U[0].length; I[o + 3] = nu; I[o + 4] = q.L.size; I[o + 5] = q.w[0].length > 2 ? 1 : 0; I[pK / 4 + i] = 0;
        if (i < count) { X.set(q.g, pG / 8 + cn * i); let a = pW / 8 + 3 * cn * i; for (const w of q.w) { X[a] = w[0]; X[a + 1] = w[1]; X[a + 2] = w.length > 2 ? w[2] : 0; a += 3; } LIMBS.forEach((n, k) => X.set(q.fl[n], pF / 8 + cn * (4 * i + k))); if (!f.same) for (let j = 0; j < N; j++) X.set(q.U[j], pU / 8 + cu * (cn * i + j)); }
        let l = cl * i; for (const [k, a] of q.L) { X.set(a, pA / 8 + cn * l); I[pN / 4 + l] = nameOf(k); l++; }
      }
      if (q && (news || fresh)) { let l = pV / 8 + cl * i; for (const k of q.L.keys()) X[l++] = e.limits.get(k) + marginOf(k); }
    }
    bad.forEach((i, k) => { I[pI / 4 + WI * i + 7] = k; });
  };
  const active = (second) => { const c = Q.pathActive(second); return I.slice(p[16] / 4, p[16] / 4 + c); };
  const solve = ([F, E, G, bad, box, rho, times]) => {
    lay(F, E, G, bad, times); I.set(had, p[15] / 4); const ok = Q.pathAsk(N, F.length, count, nv, bad.length, box, rho, REACH_TIME, RATE.limb, RATE.hip, RATE.turn, SPREAD / Math.sqrt(17), had.length);
    if (mem !== Q.memory.buffer) views(); if (ok < 0) throw new Error('a row with two lone unknowns'); return ok ? (one = active(0), { x: X.slice(p[17] / 8, p[17] / 8 + nv), pred: Q.pathPred(), rounds: Q.qpRounds(), active: Q.qpActive() }) : null;
  };
  const me = {
    ask: (...q) => { turn(); asked = [...q, q[1].map((e) => e.t)]; return solve(asked); }, // (the times are kept: they are written again when another place is tried)
    correct: (F2) => {
      turn();
      if (owner !== me) solve(asked); const [F, , G] = asked, cl = room.L; // (another search was here in between: ask again first)
      F.forEach((_, i) => { if (!G[i]) return; let l = cl * i; heldE[i] = null; for (const k of G[i].L.keys()) { const y = F2[i].limits.get(k); I[p[10] / 4 + l] = y === undefined ? 0 : 1; if (y !== undefined) X[p[8] / 8 + l] = y + marginOf(k); l++; } });
      const ok = Q.pathCorrect(); if (mem !== Q.memory.buffer) views(); const at = Q.pathX() / 8; return ok ? (two = active(1), { x: X.slice(at, at + nv), rounds: Q.qpRounds(), active: Q.qpActive() }) : null;
    },
    done: (second) => { had = second ? two : one; },
    rows: () => Q.pathRows(),
  };
  return me;
}
