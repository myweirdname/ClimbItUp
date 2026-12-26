// The standard functions with the SAME last digit in every browser. The language leaves the rounding of Math.sin, exp, hypot, … free, and Chrome, Safari and Firefox do it differently; a search that starts
// from another last digit may find another pose. These come from the kernel (kernel/mem.ts); adding, multiplying and Math.sqrt are exact by definition and stay as they are.
// Everything that decides where the body goes uses these (tools/sameMathTest.js looks for a Math.sin, … or ** that slipped in). Drawing only (cloth, poseRig, main) may use the browser's.
import { K } from './kernel.js';
export const { mathSin: sin, mathCos: cos, mathTan: tan, mathAsin: asin, mathAcos: acos, mathAtan: atan, mathAtan2: atan2, mathExp: exp, mathLog: log, mathPow: pow } = K;
export const sq = (x) => x * x;
export const hypot = (x, y, z = 0) => Math.sqrt(x * x + y * y + z * z);
export const size = (v) => { let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * v[i]; return Math.sqrt(s); }; // length of a list of any length
