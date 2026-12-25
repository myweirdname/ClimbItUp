// Turns the source src/kernel/poseForces.ts (AssemblyScript) into src/poseForces.js: two builds (with and without 128-bit vectors) as text, so the page and the workers load it like any other file.
//   ASC=<folder>/node_modules/assemblyscript/bin/asc.js node tools/buildKernel.js      (the compiler: npm install assemblyscript@0.28.21, free, only needed to change the kernel)
// tools/kernelTest.js tells when the source was changed without running this.
import { execFileSync } from 'node:child_process'; import { createHash } from 'node:crypto'; import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url)), source = here('../src/kernel/poseForces.ts'), asc = process.env.ASC; if (!asc) { console.error('ASC = path of asc.js (AssemblyScript) is missing'); process.exit(1); }
const text = readFileSync(source, 'utf8').replace(/\r\n/g, '\n'), dir = mkdtempSync(join(tmpdir(), 'kernel-')), build = (extra) => { const out = join(dir, 'k.wasm'); execFileSync(process.execPath, [asc, source, '-o', out, '-O3', '--noAssert', '--runtime', 'stub', '--use', 'abort=', '--memoryBase', '131072', '--initialMemory', '3', '--maximumMemory', '3', ...extra], { stdio: 'inherit' }); return readFileSync(out).toString('base64'); };
const plain = build([]), vectors = build(['--enable', 'simd']); rmSync(dir, { recursive: true });
writeFileSync(here('../src/poseForces.js'), `// Made by tools/buildKernel.js from src/kernel/poseForces.ts: do not change by hand. The force part of the slopes of a pose (poseSlopes.js), as WebAssembly.
// F = the memory as numbers (what lies where: the names below) · start() once, at the first question: page and workers that never ask do not pay for it · without 128-bit vectors: the plain build, same bits.
export const SOURCE = '${createHash('sha256').update(text).digest('hex')}'; // of the source, for tools/kernelTest.js
${/export const PT = .*;/.exec(text)[0]}
export let F = null, solve = null, second = null;
const PLAIN = '${plain}';
const VECTORS = '${vectors}';
const bytes = (code) => Uint8Array.from(atob(code), (c) => c.charCodeAt(0));
export function load(vectors = true) { let b = vectors ? bytes(VECTORS) : null; if (!b || !WebAssembly.validate(b)) b = bytes(PLAIN); const { memory, ...rest } = new WebAssembly.Instance(new WebAssembly.Module(b)).exports; return { F: new Float64Array(memory.buffer), ...rest }; }
export function start() { ({ F, solve, second } = load()); }
`); console.log('src/poseForces.js written');
