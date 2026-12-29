// The one instance of the kernel in which the solvers work: the model of a path (pathModel.js), the steps of a pose (denseQP.js) and the tempo (pathTempo.js). They take turns in its memory. A browser keeps a large piece of
// addresses for every instance, and there is a limit to the sum over all workers (Chrome: "Cannot allocate Wasm memory"), so not one instance each.
//   claim(who) → true when somebody else was here since the last time: the memory is empty, everything has to be laid in it again
import { load } from './kernel.js';
export const Q = await load();
let last = null;
export function claim(who) { if (last === who) return false; last = who; Q.emptyWork(); return true; }
