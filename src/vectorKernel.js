// The three inner loops of pathQP.js, two numbers at a time (WebAssembly with 128-bit vectors). The few bytes are put together here, so there is nothing to build or download.
// Every number is computed with the same operations in the same order as the plain loops below: the answer is identical to the last bit, with or without vectors.
//   kernel(size) → { data: Float64Array over the memory (at least `size` numbers), comb, take, turn }     places are counted in numbers and even, len is even
//     comb(z, j, len, step, a, b, c, d)   z += a·J + b·J' + c·J'' + d·J'''   (four columns, `step` apart, added one after the other)
//     take(to, from, len, f)              to −= f · from
//     turn(p, q, len, c, s)               (p, q) ← (c·p + s·q, c·q − s·p)
const leb = (n) => { const o = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; }, vec = (l) => [...leb(l.length), ...l.flat()], part = (id, b) => [id, ...leb(b.length), ...b];
const I = 0x7f, F = 0x7c, V = 0x7b, get = (i) => [0x20, i], set = (i) => [0x21, i], load = (i) => [...get(i), 0xfd, 0, 3, 0], store = [0xfd, 11, 3, 0], ADD = [0xfd, 0xf0, 1], SUB = [0xfd, 0xf1, 1], MUL = [0xfd, 0xf2, 1], splat = (i) => [...get(i), 0xfd, 20], on = (i) => [...get(i), 0x41, 16, 0x6a, ...set(i)], times = (a, i) => [...get(a), ...load(i), ...MUL];
const loop = (body, i, end) => [0x03, 0x40, ...body, ...get(i), ...get(end), 0x49, 0x0d, 0, 0x0b], fn = (locals, code) => { const b = [...vec(locals.map(([n, t]) => [n, t])), ...code, 0x0b]; return [...leb(b.length), ...b]; };
function bytes() {
  // comb: 0 z, 1 j, 2 bytes, 3 step, 4–7 numbers | 8 j1, 9 j2, 10 j3 | 11–14 vectors
  const comb = fn([[3, I], [4, V]], [...get(1), ...get(3), 0x6a, ...set(8), ...get(8), ...get(3), 0x6a, ...set(9), ...get(9), ...get(3), 0x6a, ...set(10), ...get(0), ...get(2), 0x6a, ...set(2), ...[0, 1, 2, 3].flatMap((k) => [...splat(4 + k), ...set(11 + k)]),
    ...loop([...get(0), ...load(0), ...times(11, 1), ...ADD, ...times(12, 8), ...ADD, ...times(13, 9), ...ADD, ...times(14, 10), ...ADD, ...store, ...[0, 1, 8, 9, 10].flatMap(on)], 0, 2)]);
  // take: 0 to, 1 from, 2 bytes, 3 f | 4 vector
  const take = fn([[1, V]], [...get(0), ...get(2), 0x6a, ...set(2), ...splat(3), ...set(4), ...loop([...get(0), ...load(0), ...times(4, 1), ...SUB, ...store, ...on(0), ...on(1)], 0, 2)]);
  // turn: 0 p, 1 q, 2 bytes, 3 c, 4 s | 5 c, 6 s, 7 p, 8 q
  const turn = fn([[4, V]], [...get(0), ...get(2), 0x6a, ...set(2), ...splat(3), ...set(5), ...splat(4), ...set(6), ...loop([...load(0), ...set(7), ...load(1), ...set(8), ...get(0), ...get(5), ...get(7), ...MUL, ...get(6), ...get(8), ...MUL, ...ADD, ...store, ...get(1), ...get(5), ...get(8), ...MUL, ...get(6), ...get(7), ...MUL, ...SUB, ...store, ...on(0), ...on(1)], 0, 2)]);
  const name = (s) => vec([...s].map((c) => [c.charCodeAt(0)]));
  return new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...part(1, vec([[0x60, ...vec([[I], [I], [I], [I], [F], [F], [F], [F]]), 0], [0x60, ...vec([[I], [I], [I], [F]]), 0], [0x60, ...vec([[I], [I], [I], [F], [F]]), 0]])), ...part(3, vec([[0], [1], [2]])), ...part(5, vec([[0, 1]])),
    ...part(7, vec([[...name('m'), 2, 0], [...name('comb'), 0, 0], [...name('take'), 0, 1], [...name('turn'), 0, 2]])), ...part(10, vec([comb, take, turn]))]);
}
function plain(size) { let J = new Float64Array(size); return { get data() { return J; }, room(n) { if (J.length < n) J = new Float64Array(n); },
  comb(z, j, len, step, a, b, c, d) { const k = j + step, l = k + step, m = l + step; for (let i = 0; i < len; i++) J[z + i] = J[z + i] + a * J[j + i] + b * J[k + i] + c * J[l + i] + d * J[m + i]; },
  take(to, from, len, f) { for (let i = 0; i < len; i++) J[to + i] -= f * J[from + i]; },
  turn(p, q, len, c, s) { for (let i = 0; i < len; i++) { const e = J[p + i], y = J[q + i]; J[p + i] = c * e + s * y; J[q + i] = c * y - s * e; } } }; }
let one = null, wanted = true; export const useVectors = (x) => { wanted = x; one = null; }; // (only to compare)
export function kernel(size) {
  if (!one) { try { if (!wanted) throw 0; const e = new WebAssembly.Instance(new WebAssembly.Module(bytes())).exports; let data = new Float64Array(e.m.buffer);
    one = { vectors: true, get data() { return data; }, room(n) { const more = Math.ceil(n * 8 / 65536) - e.m.buffer.byteLength / 65536; if (more > 0) { e.m.grow(more); data = new Float64Array(e.m.buffer); } },
      comb: (z, j, len, step, a, b, c, d) => e.comb(z * 8, j * 8, len * 8, step * 8, a, b, c, d), take: (to, from, len, f) => e.take(to * 8, from * 8, len * 8, f), turn: (p, q, len, c, s) => e.turn(p * 8, q * 8, len * 8, c, s) }; } catch { one = plain(size); } }
  one.room(size); return one;
}
