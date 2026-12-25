// Turns the source src/kernel/*.ts (AssemblyScript) into src/kernel.js: two builds (with and without 128-bit vectors) as text, so the page and the workers load it like any other file.
//   ASC=<folder>/node_modules/assemblyscript/bin/asc.js node tools/buildKernel.js      (the compiler: npm install assemblyscript@0.28.21, free, only needed to change the kernel)
// tools/kernelTest.js tells when the source was changed without running this.
import { execFileSync } from 'node:child_process'; import { createHash } from 'node:crypto'; import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url)), folder = here('../src/kernel/');
export function sourceHash() { const h = createHash('sha256'); for (const f of readdirSync(folder).filter((f) => f.endsWith('.ts')).sort()) h.update(f + '\n' + readFileSync(join(folder, f), 'utf8').replace(/\r\n/g, '\n')); return h.digest('hex'); }
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const asc = process.env.ASC; if (!asc) { console.error('ASC = path of asc.js (AssemblyScript) is missing'); process.exit(1); }
  const dir = mkdtempSync(join(tmpdir(), 'kernel-')), build = (name, extra) => { const out = join(dir, name + '.wasm'); execFileSync(process.execPath, [asc, join(folder, 'kernel.ts'), '-o', out, '-O3', '--noAssert', '--runtime', 'stub', '--use', 'abort=', '--memoryBase', '131072', '--initialMemory', '16', ...(process.env.NAMES ? ['--debug'] : []), ...extra], { stdio: 'inherit' }); return readFileSync(out).toString('base64'); };
  const plain = build('plain', []), vectors = build('vectors', ['--enable', 'simd']); rmSync(dir, { recursive: true });
  const layout = Object.fromEntries(['data.ts', 'slopes.ts', 'limits.ts', 'poseForces.ts', 'forces.ts'].flatMap((f) => [...readFileSync(join(folder, f), 'utf8').matchAll(/^export const (.*?);/gm)].flatMap((m) => m[1].split(', ').map((q) => /^(\w+) = (-?\d+)$/.exec(q)).filter(Boolean).map((q) => [q[1], +q[2]])))); // places of the lists, in numbers
  writeFileSync(here('../src/kernel.js'), `// Made by tools/buildKernel.js from src/kernel/*.ts: do not change by hand. The pose calculation as WebAssembly.
// K = its functions and the places of its lists · LAYOUT = what lies where in them · F = its memory as numbers (a place in bytes / 8 = the number in F) · view() after a call that may have made the memory larger. Without 128-bit vectors the browser gets the plain build: same bits.
export const SOURCE = '${sourceHash()}'; // of the source, for tools/kernelTest.js
export const LAYOUT = ${JSON.stringify(layout).replace(/"/g, '')};
const PLAIN = '${plain}';
const VECTORS = '${vectors}';
const bytes = (code) => Uint8Array.from(atob(code), (c) => c.charCodeAt(0));
export const far = { dist: null, depth: null }; // a wall that is not in the kernel (kernelWall.js placed)
export async function load(vectors = true) { let b = vectors ? bytes(VECTORS) : null; if (!b || !WebAssembly.validate(b)) b = bytes(PLAIN); const { instance } = await WebAssembly.instantiate(b, { m: Math, w: { dist: (...q) => far.dist(...q), depth: (...q) => far.depth(...q) } }), out = {}; for (const [k, x] of Object.entries(instance.exports)) out[k] = x instanceof WebAssembly.Global ? x.value : x; return out; }
export const K = await load();
export const at = (p) => p >>> 3;
export let F = new Float64Array(K.memory.buffer);
export function view() { if (F.length === 0) F = new Float64Array(K.memory.buffer); return F; }
export const { solve, second } = K;
`); console.log('src/kernel.js written');
}
