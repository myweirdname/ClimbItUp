// On which side of each other the two legs lie. Used by the fast search (fastMove.js) when a leg hangs free. Pure arithmetic on [x, y, z] arrays.
//
//   legWinding(P) → how far thigh, lower leg and foot of the left leg wind round those of the right one, in turns (a pose P of stancePose.js)
//
// A free leg can hang on the one or on the other side of the leg that stands. The way from the one to the other goes round the foot, or THROUGH the leg, and no search along slopes gets it
// out of there: a path stays in the class it starts in (homotopy classes; one start per class: de Groot et al. 2024, arXiv 2401.06021). What tells the classes apart is the Gauss linking
// integral of the two chains, as Ho & Komura use it for limbs that are tangled ("Character motion synthesis by topology coordinates", Computer Graphics Forum 28, 2009). It changes gradually while the
// legs move round each other, and jumps by a whole turn at the moment that one goes through the other. So on the straight way between two poses a step of more than HALF a turn means:
// through the leg (fastMove.js crosses). The difference of the two windings alone does not tell. Straight pieces: the solid angle in closed form (Klenin & Langowski 2000, Biopolymers 54, method 1a).
import * as Same from './sameMath.js';
import { sub, dot } from './body/mass.js';

export const HALF = 0.5;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a) => { const l = Same.size(a) || 1; return a.map((x) => x / l); };
const asin = (x) => Same.asin(Math.max(-1, Math.min(1, x)));
function pieces(a, b, c, d) {
  const ac = sub(c, a), ad = sub(d, a), bc = sub(c, b), bd = sub(d, b), n = [cross(ac, ad), cross(ad, bd), cross(bd, bc), cross(bc, ac)].map(unit);
  return (asin(dot(n[0], n[1])) + asin(dot(n[1], n[2])) + asin(dot(n[2], n[3])) + asin(dot(n[3], n[0]))) / (4 * Math.PI) * Math.sign(dot(cross(sub(d, c), sub(b, a)), ac));
}
export function legWinding(P) {
  const [a, b] = ['lf', 'rf'].map((n) => [P.hip[n], P.kn[n], P.an[n], P.toe[n]]); let g = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g += pieces(a[i], a[i + 1], b[j], b[j + 1]); return g;
}
