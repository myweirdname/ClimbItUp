// Trend part of the regression test (step 0a of the redesign, .claude/aanpak-klaar.md §5). tools/regress.js shows RED only for what
// must never happen (hard rows); everything else is a TREND: one score per category, before (baseline) → now, with an arrow.
//
// Weighting with a source instead of chosen weights: every error counts with the MASS FRACTION of the body segment it is about
// (de Leva 1996, "Adjustments to Zatsiorsky–Seluyanov's segment inertia parameters", J Biomech 29(9):1223–1230,
// doi 10.1016/0021-9290(95)00178-6, Table 4; female and male columns). So an error in the trunk counts ±30× more than the same
// error in a hand, without a hand-tuned weight.
//   - joint beyond the norm (degrees × seconds): the segment that the joint turns (the DISTAL segment: hip → thigh, knee → shank,
//     ankle → foot, shoulder → upper arm, elbow and forearm rotation → forearm, wrist → hand, spine → trunk, neck → head)
//     [choice: distal segment only, not everything distal of the joint];
//   - body part into the wall / a hold (cm × s): the sausage itself (torso = middle + lower trunk, chest = upper trunk, …);
//   - own body through itself (cm × s): mean of the two segments [choice];
//   - real jumps (degrees): the bone that jumps (pelvis = lower trunk, chest = middle + upper trunk).
// Safety nets, contact and compute time are counts / cm / ms without weights (they are not about one segment).
//
// Hooks for later (no dependency now): EXTRA_HARD / EXTRA_TREND receive rows from the stance catalogue (0b) and from
// "rest stance without equilibrium" (0c) once those exist – see run({ extra }) in regress.js.

// de Leva 1996 Table 4, mass in % of body mass, per side for limbs (sum over the body = 100 %).
export const DE_LEVA = {
  F: { head: 6.68, trunk: 42.57, upperTrunk: 15.45, midTrunk: 14.65, lowerTrunk: 12.47, upperArm: 2.55, forearm: 1.38, hand: 0.56, thigh: 14.78, shank: 4.81, foot: 1.29 },
  M: { head: 6.94, trunk: 43.46, upperTrunk: 15.96, midTrunk: 16.33, lowerTrunk: 11.17, upperArm: 2.71, forearm: 1.62, hand: 0.61, thigh: 14.16, shank: 4.33, foot: 1.37 },
};
// female columns (the rest: male). Erika is the character that counts (hard rows and main trend). X Bot = Erika's skeleton (as in
// bodies.js of step 0c); this list stays here so that the test does not depend on 0c.
const FEMALE = new Set(['ErikaArcher.glb', 'Megan.glb', 'Sophie.glb', 'Amy.glb', 'XBot.glb']);
export const sexOf = (file) => (FEMALE.has(file) ? 'F' : 'M');

// name used in the measurements → segment(s) of de Leva (fractions are summed)
const JOINT_SEG = { hip: ['thigh'], knee: ['shank'], ankle: ['foot'], shoulder: ['upperArm'], elbow: ['forearm'], forearm: ['forearm'],
  wrist: ['hand'], back: ['trunk'], neck: ['head'] };
const PART_SEG = { torso: ['midTrunk', 'lowerTrunk'], chest: ['upperTrunk'], head: ['head'], upperArm: ['upperArm'], forearm: ['forearm'],
  thigh: ['thigh'], shin: ['shank'], foot: ['foot'] };
const BONE_SEG = { pelvis: ['lowerTrunk'], chest: ['midTrunk', 'upperTrunk'], upper: ['upperArm'], lower: ['forearm'], hand: ['hand'],
  thigh: ['thigh'], shin: ['shank'], foot: ['foot'] };
const frac = (sex, segs) => segs.reduce((s, k) => s + DE_LEVA[sex][k], 0) / 100;
// weight of one measurement name (e.g. 'hip.abduction', 'thigh', 'forearm|thigh', 'lh.upper'); unknown name → 0 and listed
export function weight(kind, name, sex = 'F') {
  if (kind === 'self') { const [a, b] = name.split('|'); return (weight('part', a, sex) + weight('part', b, sex)) / 2; }
  const table = kind === 'joint' ? JOINT_SEG : kind === 'part' ? PART_SEG : BONE_SEG;
  const key = kind === 'joint' ? name.split('.')[0] : name;
  const segs = table[key];
  if (!segs) { unknown.add(`${kind}:${name}`); return 0; }
  return frac(sex, segs);
}
export const unknown = new Set();
const wsum = (obj, kind, sex) => Object.entries(obj || {}).reduce((s, [k, x]) => s + weight(kind, k, sex) * x, 0);

// Scores of one audit result (poseAudit.audit().trend, through regress.auditOne): weighted sums per category
export function scores(t, file) {
  if (!t) return null;
  const sex = sexOf(file);
  const nets = t.nets || {};
  return {
    joints: wsum(t.degS, 'joint', sex),                                                           // weighted °·s beyond the norm
    collisions: wsum(t.wallCmS, 'part', sex) + wsum(t.holdCmS, 'part', sex) + wsum(t.selfCmS, 'self', sex), // weighted cm·s
    jumps: wsum(t.jumpDeg, 'bone', sex),                                                          // weighted degrees of real jumps
    nets: (nets.safety || 0) + (nets.push || 0) + (nets.clavicle || 0) + (nets.steeper || 0) + (nets.triesDone || 0) + (nets.jam || 0),
  };
}
// largest contributions (for the detail line): top n of name × weight × value
export function top(obj, kind, sex, n = 3) {
  return Object.entries(obj || {}).map(([k, x]) => [k, weight(kind, k, sex) * x]).filter(([, x]) => x > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, x]) => `${k} ${r2(x)}`).join(', ');
}
const r2 = (x) => Math.round(x * 100) / 100;
const add = (a, b) => { const o = { ...a }; for (const [k, x] of Object.entries(b || {})) o[k] = (o[k] || 0) + x; return o; };
// sum of several audit trends (e.g. Erika seeds 1/7/9, or all hall problems)
export function sumTrends(list) {
  const out = { degS: {}, wallCmS: {}, holdCmS: {}, selfCmS: {}, jumpDeg: {}, nets: {} };
  for (const t of list.filter(Boolean)) for (const k of Object.keys(out)) out[k] = add(out[k], t[k]);
  return out;
}

// Arrow and change: lower = better for every trend score. eq = relative band within which it counts as "the same"
export function arrow(before, now, eq = 0.005) {
  if (before == null || now == null) return { arrowSign: '•', change: 'new' };
  const d = now - before, rel = before ? d / before : (now ? Infinity : 0);
  if (Math.abs(d) < 1e-9 || Math.abs(rel) <= eq) return { arrowSign: '=', change: '0%' };
  return { arrowSign: d < 0 ? '↓ better' : '↑ worse', change: Number.isFinite(rel) ? `${d > 0 ? '+' : ''}${Math.round(100 * rel)}%` : `+${r2(d)}` };
}
