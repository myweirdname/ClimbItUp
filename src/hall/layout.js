// The TEST HALL as data (no code per panel): a compact bouldering hall to test the climbing body, not a game.
// Step Z1: the hall is there, the body has NOT been adapted YET – it
// assumes "vertical wall z = 0" everywhere. The fixed problems below are the "before" state per section.
//
// Axes: x = along the hall (left → right), y = up, z = out of the wall towards the climber. All sections stand next to each other
// in one row and start at the bottom at z = 0 (except the inside corner, which goes in, and the arete, which comes out).
//
// A section is either a PROFILE (segments from bottom to top, each with an angle relative to vertical: + = overhanging,
// − = slab, 90 = roof), or two FACES (inside corner or arete, vertical). Volumes sit on a section.
//
// Holds are in panel coordinates: u = sideways (m, 0 = middle of the panel/face), v = up along the panel (m):
//   - profile: v = distance along the profile from the floor (continuous over the kinks; the segment follows from it);
//   - face 'L'/'R' of an inside corner/arete: v = height, u from the middle of that face;
//   - volume ('V1.top'): u, v from the middle of that face of the volume.
// Notation per hold: [u, v, type] or [u, v, type, { on, holdTurn, grabAngle }] (on = 'L'/'R'/'V1.top'…, holdTurn = rad about the
// wall normal, grabAngle = grip direction in rad relative to "up along the panel": 0 = normal, π = undercling).
//
// Linking holds (linkHolds): extra holds between sections for climbing sideways. They belong to no problem (route = −1), are
// grey and are numbered AFTER all problem holds, so the numbers in saved moves stay the same: only ever add at the end of the list.
//
// A problem: holds with a letter, start = 'lh rh lf rf', beta = fixed moves 'limb:hold' ('lf:-' = let go),
// top = the last hold (with a hand). Designed for the reference body (±1.70 m, arm ±0.53 m – B4), with normal
// human moves; the current body cannot do them YET (deliberate: that is the "before" state).

const PI = Math.PI;

export const HALL_DEF = {
  heightKey: 4.2,  // wall height (m), like a bouldering hall
  mat: 0.3,     // crash pad thickness (m)
  // order = from left to right in the hall; width in m (inside corner/arete: width of one face)
  sectionDefs: [
    { id: 'S1', displayName: 'Slab −15°', profileDef: [[-15, 4.2]], faceWidth: 3, cam: [1.4, 0.6, 3.6] },
    { id: 'S2', displayName: 'Vertical', profileDef: [[0, 4.2]], faceWidth: 3, cam: [1.0, 0.5, 3.6] },
    { id: 'S3', displayName: 'Slightly overhanging 20°', profileDef: [[0, 0.4], [20, 4.0]], faceWidth: 3, cam: [1.8, 0.2, 3.8] },
    { id: 'S4', displayName: 'Steeply overhanging 40°', profileDef: [[0, 0.4], [40, 3.8]], faceWidth: 3, cam: [2.4, -0.1, 3.8] },
    { id: 'S5', displayName: 'Roof with lip', profileDef: [[0, 3.0], [90, 2.4], [0, 1.2]], faceWidth: 3, cam: [2.8, -0.5, 3.6] },
    { id: 'S6', displayName: 'Vertical → slab 30°', profileDef: [[0, 2.6], [-30, 1.6]], faceWidth: 3, cam: [1.6, 0.5, 3.6] },
    { id: 'S7', displayName: 'Inside corner 100°', faceDefs: { kindName: 'insideCorner', opening: 100, faceWidth: 1.5 }, cam: [0.0, 0.6, 3.8] },
    { id: 'S9', displayName: 'Volumes', profileDef: [[0, 4.2]], faceWidth: 3, cam: [1.2, 0.5, 3.8] },
    { id: 'S8', displayName: 'Arête 90°', faceDefs: { kindName: 'arete', opening: 90, faceWidth: 1.2 }, cam: [0.4, 0.6, 3.4] },
    // The second row, behind a passage (gap, m). The passage is wider than a body can reach (situation.js reachOf: 2.83 m), so nothing here changes what the body meets on the
    // sections above: their computed stances and moves stay valid (hallShape.js `later`, situation.js wallKey). New sections: at the end.
    { id: 'S10', displayName: 'Open corner 150°', gap: 3, faceDefs: { kindName: 'insideCorner', opening: 150, faceWidth: 4 }, cam: [0.0, 0.6, 3.8] },
    { id: 'S11', displayName: 'Vertical, long routes', profileDef: [[0, 4.2]], faceWidth: 3, cam: [1.0, 0.5, 3.6] },
    { id: 'S12', displayName: 'Overhang 20°, short', profileDef: [[0, 0.4], [20, 4.0]], faceWidth: 3, cam: [1.8, 0.2, 3.8] },
  ],
  // volumes: u, v = centre on the section; b × h = base on the wall, d = how far they stick out
  volumes: [
    { id: 'V1', sectionId: 'S9', shapeKind: 'prism', u: -0.6, v: 1.3, b: 0.8, h: 0.7, d: 0.3 },
    { id: 'V2', sectionId: 'S9', shapeKind: 'pyramid', u: 0.7, v: 2.2, b: 0.7, h: 0.7, d: 0.3 },
    { id: 'V3', sectionId: 'S9', shapeKind: 'box', u: -0.4, v: 3.1, b: 0.6, h: 0.4, d: 0.25 },
  ],
  problemDefs: [
    // ---------- S1 slab ----------
    { id: 'slab-1', sectionId: 'S1', displayName: 'Straight up on small footholds', colorId: 0xf5c400,
      goalText: 'weight on the feet, hips off the slab',
      holdCount: { a: [-0.25, 1.75, 'jug'], b: [0.25, 1.75, 'jug'], c: [-0.2, 0.45, 'edge'], d: [0.2, 0.45, 'edge'],
        e: [0.25, 0.85, 'edge'], f: [-0.2, 2.2, 'edge'], g: [-0.15, 1.25, 'crimp'], h: [0.3, 2.65, 'edge'],
        j: [-0.1, 3.1, 'jug'], k: [0.15, 3.55, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k' },
    { id: 'slab-2', sectionId: 'S1', displayName: 'High foot on the slab', colorId: 0x3b82f6,
      goalText: 'high step and stand up on it',
      holdCount: { a: [0.75, 1.7, 'jug'], b: [1.15, 1.75, 'edge'], c: [0.75, 0.45, 'edge'], d: [1.15, 0.45, 'crimp'],
        e: [1.2, 1.15, 'edge'], f: [0.8, 2.35, 'edge'], g: [1.25, 2.6, 'sloper'], h: [0.8, 1.3, 'edge'],
        i: [1.3, 2.0, 'edge'], j: [0.9, 3.3, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f rh:g lf:h rf:i lh:j' },
    // ---------- S2 vertical (anchor: like the natural wall) ----------
    { id: 'vert-1', sectionId: 'S2', displayName: 'Ladder', colorId: 0xe8483b,
      goalText: 'straight up, hands and feet in turn',
      // (deliberately small moves, feet first: an easy problem to begin with)
      holdCount: { a: [-0.22, 1.85, 'jug'], b: [0.22, 1.85, 'jug'], c: [-0.2, 0.45, 'edge'], d: [0.2, 0.45, 'edge'],
        e: [0.2, 0.8, 'edge'], g: [-0.22, 0.85, 'edge'], f: [-0.2, 2.15, 'jug'], h: [0.22, 2.3, 'edge'],
        i: [0.2, 1.2, 'edge'], l: [-0.22, 1.25, 'edge'], j: [-0.15, 2.6, 'jug'], k: [0.15, 2.95, 'jug'] },
      start: 'a b c d', beta: 'rf:e lf:g lh:f rh:h rf:i lf:l lh:j rh:k' },
    { id: 'vert-2', sectionId: 'S2', displayName: 'Diagonal to the right', colorId: 0x22c55e,
      goalText: 'traverse with matching on the same hold',
      holdCount: { a: [-1.35, 1.6, 'jug'], b: [-1.0, 1.65, 'edge'], c: [-1.3, 0.45, 'edge'], d: [-0.95, 0.5, 'edge'],
        e: [-0.6, 1.7, 'edge'], f: [-0.65, 0.6, 'edge'], g: [-0.6, 2.25, 'jug'], h: [-1.0, 2.55, 'edge'],
        i: [-0.65, 3.0, 'jug'] },
      start: 'a b c d', beta: 'rh:e rf:f lh:b lf:d rh:g lh:h rh:i' },
    // ---------- S3 slightly overhanging 20° ----------
    { id: 'over20-1', sectionId: 'S3', displayName: 'Straight up on jugs', colorId: 0xa855f7,
      goalText: 'hips closer to the wall, arms straight',
      holdCount: { a: [-0.25, 1.7, 'jug'], b: [0.25, 1.75, 'jug'], c: [-0.2, 0.35, 'edge'], d: [0.2, 0.35, 'edge'],
        e: [0.2, 0.9, 'jug'], f: [-0.2, 2.25, 'jug'], g: [-0.2, 1.3, 'edge'], h: [0.25, 2.75, 'jug'],
        j: [-0.1, 3.25, 'jug'], k: [0.15, 3.75, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k' },
    { id: 'over20-2', sectionId: 'S3', displayName: 'Drop knee', colorId: 0xf97316,
      goalText: 'foot high to the side, turn the knee in',
      holdCount: { a: [0.8, 1.8, 'jug'], b: [1.2, 1.8, 'edge'], c: [0.8, 0.35, 'edge'], d: [1.25, 0.35, 'edge'],
        e: [1.3, 1.0, 'edge'], f: [0.7, 2.4, 'edge'], g: [1.1, 2.9, 'jug'], h: [0.75, 1.4, 'jug'],
        i: [1.25, 2.2, 'edge'], j: [0.85, 3.4, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f rh:g lf:h rf:i lh:j' },
    // ---------- S4 steeply overhanging 40° ----------
    { id: 'over40-1', sectionId: 'S4', displayName: 'On big holds', colorId: 0x14b8a6,
      goalText: 'body tension, feet stay on',
      holdCount: { a: [-0.25, 1.5, 'jug'], b: [0.25, 1.5, 'jug'], c: [-0.2, 0.3, 'jug'], d: [0.2, 0.3, 'jug'],
        e: [0.2, 0.8, 'jug'], f: [-0.2, 2.0, 'jug'], g: [-0.2, 1.1, 'jug'], h: [0.25, 2.5, 'jug'],
        j: [-0.15, 3.0, 'jug'], k: [0.15, 3.5, 'jug'], m: [0.0, 4.0, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k lf:f lh:m' },
    { id: 'over40-2', sectionId: 'S4', displayName: 'Far to the side', colorId: 0xec4899,
      goalText: 'long reach with feet that pull',
      holdCount: { a: [0.75, 1.6, 'jug'], b: [1.15, 1.6, 'jug'], c: [0.8, 0.3, 'edge'], d: [1.2, 0.3, 'edge'],
        e: [0.7, 0.9, 'edge'], f: [1.3, 2.3, 'edge'], g: [1.2, 1.2, 'jug'], h: [0.65, 2.8, 'jug'],
        i: [1.15, 3.4, 'jug'] },
      start: 'a b c d', beta: 'lf:e rh:f rf:g lh:h rh:i' },
    // ---------- S5 roof with lip (v: 0–3 back wall, 3–5.4 roof, 5.4–6.6 lip) ----------
    { id: 'roof-1', sectionId: 'S5', displayName: 'Out of the roof', colorId: 0xf5c400,
      goalText: 'into the roof, feet off (cut loose), over the lip',
      holdCount: { a: [-0.25, 2.2, 'jug'], b: [0.25, 2.2, 'jug'], c: [-0.2, 0.5, 'edge'], d: [0.2, 0.5, 'edge'],
        e: [-0.2, 3.35, 'jug'], f: [0.25, 1.2, 'jug'], g: [0.25, 3.85, 'jug'], h: [-0.2, 1.8, 'jug'],
        i: [-0.2, 4.4, 'jug'], k: [0.2, 4.95, 'jug'], l: [-0.15, 5.75, 'jug'], m: [0.15, 6.25, 'jug'] },
      start: 'a b c d', beta: 'lh:e rf:f rh:g lf:h lh:i rf:e rh:k lf:- rf:- lh:l rh:m' },
    { id: 'roof-2', sectionId: 'S5', displayName: 'Hanging in the roof', colorId: 0x3b82f6,
      goalText: 'hang without feet, feet back on the roof',
      holdCount: { a: [0.75, 3.4, 'jug'], b: [1.15, 3.4, 'jug'], c: [0.8, 1.5, 'jug'], d: [1.2, 1.5, 'jug'],
        e: [1.15, 3.95, 'jug'], f: [0.8, 4.45, 'jug'], g: [1.15, 4.95, 'jug'] },
      start: 'a b c d', beta: 'lf:- rf:- rh:e lh:f rh:g lf:a rf:b' },
    // ---------- S6 vertical → slab (kink at v = 2.6) ----------
    { id: 'kink-1', sectionId: 'S6', displayName: 'Over the kink', colorId: 0xe8483b,
      goalText: 'upper body over the kink, feet high',
      holdCount: { a: [-0.22, 1.85, 'jug'], b: [0.22, 1.85, 'jug'], c: [-0.2, 0.45, 'edge'], d: [0.2, 0.45, 'edge'],
        e: [0.2, 0.9, 'edge'], f: [-0.2, 2.4, 'jug'], g: [0.25, 2.9, 'jug'], h: [-0.2, 1.35, 'edge'],
        j: [-0.2, 3.35, 'jug'], k: [0.15, 3.85, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f rh:g lf:h rf:b lh:j rh:k' },
    { id: 'kink-2', sectionId: 'S6', displayName: 'Mantle on the edge', colorId: 0x22c55e,
      goalText: 'hands on the kink, press up, foot high',
      holdCount: { a: [0.8, 1.9, 'jug'], b: [1.2, 1.9, 'jug'], c: [0.8, 0.45, 'edge'], d: [1.2, 0.5, 'edge'],
        e: [0.8, 2.5, 'edge'], f: [1.2, 2.55, 'edge'], g: [1.2, 1.2, 'edge'], h: [0.8, 1.55, 'edge'],
        j: [1.2, 3.3, 'sloper'], k: [0.85, 3.65, 'jug'] },
      start: 'a b c d', beta: 'lh:e rh:f rf:g lf:h rf:b rh:j lh:k' },
    // ---------- S7 inside corner (face L left, R right; the corner itself: L u = +0.75, R u = −0.75) ----------
    { id: 'corner-1', sectionId: 'S7', displayName: 'Stemming in the corner', colorId: 0xa855f7,
      goalText: 'feet pressing against each other on both faces',
      holdCount: { a: [0.35, 1.8, 'jug', { on: 'L' }], b: [-0.35, 1.8, 'jug', { on: 'R' }],
        c: [0.4, 0.45, 'edge', { on: 'L' }], d: [-0.4, 0.45, 'edge', { on: 'R' }],
        e: [0.3, 0.95, 'edge', { on: 'L' }], f: [-0.3, 1.3, 'edge', { on: 'R' }],
        g: [0.4, 2.35, 'edge', { on: 'L' }], h: [-0.4, 2.7, 'edge', { on: 'R' }],
        k: [0.3, 3.2, 'jug', { on: 'L' }], m: [-0.3, 3.5, 'jug', { on: 'R' }] },
      start: 'a b c d', beta: 'lf:e rf:f lh:g rh:h lf:a rf:b lh:k rh:m' },
    { id: 'corner-2', sectionId: 'S7', displayName: 'Hands left, foot right', colorId: 0xf97316,
      goalText: 'hands on one face, foot against the other (layback/stemming)',
      holdCount: { a: [-0.35, 1.7, 'jug', { on: 'L' }], b: [0.0, 1.75, 'edge', { on: 'L' }],
        c: [-0.35, 0.45, 'edge', { on: 'L' }], d: [0.0, 0.45, 'edge', { on: 'L' }],
        e: [-0.6, 0.9, 'edge', { on: 'R' }], f: [0.05, 2.4, 'edge', { on: 'L' }],
        g: [-0.3, 2.6, 'jug', { on: 'L' }], h: [-0.1, 1.3, 'edge', { on: 'L' }],
        i: [-0.6, 2.9, 'edge', { on: 'R' }], j: [0.0, 3.3, 'jug', { on: 'L' }] },
      start: 'a b c d', beta: 'rf:e rh:f lh:g lf:h rh:i lh:j' },
    // ---------- S9 volumes ----------
    { id: 'vol-1', sectionId: 'S9', displayName: 'Feet on the volume', colorId: 0x14b8a6,
      goalText: 'feet on a slanted face',
      holdCount: { a: [-0.85, 1.9, 'jug'], b: [-0.35, 1.9, 'jug'], c: [-0.85, 0.5, 'edge'], d: [-0.35, 0.5, 'edge'],
        e: [0.2, 0, 'edge', { on: 'V1.top' }], f: [-0.75, 2.45, 'edge'], g: [-0.2, 0, 'edge', { on: 'V1.top' }],
        h: [0, 0, 'edge', { on: 'V2.left' }], i: [0.0, 1.6, 'edge'], j: [0, 0, 'edge', { on: 'V3.top' }],
        k: [0.15, 3.7, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:i lh:j rh:k' },
    { id: 'vol-2', sectionId: 'S9', displayName: 'Under the volume', colorId: 0xec4899,
      goalText: 'undercling under a volume, then over it',
      holdCount: { a: [0.45, 1.45, 'jug'], b: [0.95, 1.45, 'jug'], c: [0.45, 0.45, 'edge'], d: [0.95, 0.45, 'edge'],
        e: [1.05, 0.95, 'edge'], f: [0, 0, 'edge', { on: 'V2.bottom', grabAngle: PI }], g: [0.4, 1.0, 'edge'],
        h: [0, 0, 'jug', { on: 'V2.right' }], i: [1.2, 1.5, 'edge'], j: [0, 0, 'jug', { on: 'V2.top' }],
        k: [1.25, 2.75, 'edge'], l: [0.75, 3.25, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:i lh:j rh:k lh:l' },
    // ---------- S8 arete (face L left, R right; the arete itself: L u = +0.6, R u = −0.6) ----------
    { id: 'arete-1', sectionId: 'S8', displayName: 'Around the arête', colorId: 0xe8483b,
      goalText: 'hands and feet on both sides of the edge',
      holdCount: { a: [0.2, 1.8, 'jug', { on: 'L' }], b: [-0.2, 1.8, 'jug', { on: 'R' }],
        c: [0.2, 0.45, 'edge', { on: 'L' }], d: [-0.2, 0.45, 'edge', { on: 'R' }],
        e: [-0.15, 0.95, 'edge', { on: 'R' }], f: [0.3, 2.3, 'edge', { on: 'L' }],
        g: [0.25, 1.3, 'edge', { on: 'L' }], h: [-0.3, 2.7, 'edge', { on: 'R' }],
        j: [0.2, 3.2, 'jug', { on: 'L' }], k: [-0.15, 3.6, 'jug', { on: 'R' }] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k' },
    { id: 'arete-2', sectionId: 'S8', displayName: 'Layback along the edge', colorId: 0xf5c400,
      goalText: 'pull on the edge, foot around the arête',
      holdCount: { a: [-0.35, 1.7, 'jug', { on: 'L' }], b: [-0.05, 1.6, 'edge', { on: 'L' }],
        c: [-0.35, 0.45, 'edge', { on: 'L' }], d: [-0.05, 0.5, 'edge', { on: 'L' }],
        e: [0.5, 2.05, 'edge', { on: 'L' }], f: [-0.4, 0.95, 'edge', { on: 'R' }],
        g: [-0.1, 2.5, 'jug', { on: 'L' }], h: [-0.2, 1.2, 'edge', { on: 'L' }],
        i: [0.4, 3.0, 'edge', { on: 'L' }], k: [0.0, 3.45, 'jug', { on: 'L' }] },
      start: 'a b c d', beta: 'rh:e rf:f lh:g lf:h rh:i lh:k' },
    // ---------- S10 open corner (face L left, R right; the corner itself: L u = +2, R u = −2) ----------
    { id: 'side-1', sectionId: 'S10', displayName: 'Traverse', colorId: 0x06b6d4,
      goalText: 'sideways: lead with the right, follow and match with the left',
      holdCount: { a: [-0.6, 1.75, 'jug', { on: 'R' }], b: [-0.3, 1.8, 'jug', { on: 'R' }], c: [-0.65, 0.45, 'edge', { on: 'R' }], d: [-0.15, 0.5, 'edge', { on: 'R' }],
        e: [0.23, 0.55, 'edge', { on: 'R' }], f: [0.08, 1.9, 'jug', { on: 'R' }], g: [0.61, 0.45, 'edge', { on: 'R' }], h: [0.46, 1.82, 'jug', { on: 'R' }],
        i: [0.99, 0.55, 'edge', { on: 'R' }], j: [0.84, 1.92, 'jug', { on: 'R' }], k: [1.37, 0.45, 'edge', { on: 'R' }], l: [1.22, 1.82, 'jug', { on: 'R' }],
        m: [1.75, 0.55, 'edge', { on: 'R' }], n: [1.6, 1.9, 'jug', { on: 'R' }] },
      start: 'a b c d',
      beta: 'lh:b rf:e rh:f lf:d lh:f rf:g rh:h lf:e lh:h rf:i rh:j lf:g lh:j rf:k rh:l lf:i lh:l rf:m rh:n lf:k lh:n' },
    { id: 'corner-go', sectionId: 'S10', displayName: 'Round the corner', colorId: 0xfb7185,
      goalText: 'from one wall to the next, rising',
      holdCount: { a: [0.55, 1.7, 'jug', { on: 'L' }], b: [0.9, 1.75, 'jug', { on: 'L' }], c: [0.7, 0.55, 'edge', { on: 'L' }], d: [1.1, 0.7, 'edge', { on: 'L' }],
        e: [1.5, 0.9, 'edge', { on: 'L' }], f: [1.3, 1.95, 'jug', { on: 'L' }], g: [1.82, 1.1, 'edge', { on: 'L' }], h: [1.7, 2.15, 'jug', { on: 'L' }],
        i: [-1.7, 1.25, 'edge', { on: 'R' }], j: [-1.7, 2.3, 'jug', { on: 'R' }], k: [-1.3, 1.4, 'edge', { on: 'R' }], l: [-1.3, 2.45, 'jug', { on: 'R' }],
        m: [-0.95, 1.55, 'edge', { on: 'R' }], n: [-0.9, 2.65, 'jug', { on: 'R' }], o: [-0.9, 1.8, 'edge', { on: 'R' }], p: [-1.25, 1.65, 'edge', { on: 'R' }],
        q: [-0.9, 3.0, 'jug', { on: 'R' }] },
      start: 'a b c d',
      beta: 'lh:b rf:e rh:f lf:d lh:f rf:g rh:h lf:e lh:h rf:i rh:j lf:g lh:j rf:k rh:l lf:i lh:l rf:m rh:n lf:k lh:n rf:o lf:p rh:q lh:q' },
    { id: 'match-1', sectionId: 'S10', displayName: 'Match and swap', colorId: 0x8b5cf6,
      goalText: 'two hands on one hold, change feet on one hold',
      holdCount: { a: [-0.9, 1.7, 'jug', { on: 'L' }], b: [-0.68, 1.75, 'jug', { on: 'L' }], c: [-1.02, 0.5, 'edge', { on: 'L' }], d: [-0.58, 0.5, 'edge', { on: 'L' }],
        e: [-0.78, 0.8, 'jug', { on: 'L' }], f: [-0.56, 0.9, 'edge', { on: 'L' }], g: [-0.8, 2.15, 'jug', { on: 'L' }], h: [-1.04, 1.05, 'edge', { on: 'L' }],
        i: [-0.85, 1.2, 'jug', { on: 'L' }], j: [-0.75, 2.6, 'jug', { on: 'L' }], k: [-0.56, 1.4, 'edge', { on: 'L' }], l: [-1.04, 1.55, 'edge', { on: 'L' }],
        m: [-0.82, 3.0, 'jug', { on: 'L' }], n: [-0.56, 1.85, 'edge', { on: 'L' }], o: [-1.04, 2.0, 'edge', { on: 'L' }], p: [-0.8, 3.35, 'jug', { on: 'L' }] },
      start: 'a b c d',
      beta: 'rf:e lf:e rf:f lh:g rh:g lf:h rf:i lf:i lh:j rh:j rf:k lf:l rf:b lf:b lh:m rh:m rf:n lf:o lh:p rh:p' },
    // ---------- S11 vertical ----------
    { id: 'long-1', sectionId: 'S11', displayName: 'The long ladder', colorId: 0x84cc16,
      goalText: 'many ordinary moves, hands close together',
      holdCount: { a: [-0.1, 1.6, 'jug'], b: [0.1, 1.6, 'jug'], c: [-0.25, 0.5, 'edge'], d: [0.25, 0.5, 'edge'], e: [0.25, 0.75, 'edge'], f: [-0.07, 1.85, 'jug'],
        g: [-0.25, 1.0, 'edge'], h: [0.07, 2.1, 'jug'], i: [0.25, 1.25, 'edge'], j: [-0.07, 2.35, 'jug'], k: [-0.25, 1.5, 'edge'], l: [0.07, 2.6, 'jug'],
        m: [-0.07, 2.85, 'jug'], n: [0.25, 1.75, 'edge'], o: [0.07, 3.1, 'jug'], p: [-0.25, 2.0, 'edge'], q: [-0.07, 3.35, 'jug'], r: [0.25, 2.25, 'edge'],
        s: [0.07, 3.6, 'jug'], t: [-0.25, 2.45, 'edge'] },
      start: 'a b c d',
      beta: 'rf:e lh:f lf:g rh:h lh:j rf:i rh:l lf:k lh:m rf:n rh:o lf:p lh:q rf:r rh:s lf:t' },
    // ---------- S12 slightly overhanging 20° ----------
    { id: 'over20-small', sectionId: 'S12', displayName: 'Short steps on the overhang', colorId: 0xeab308,
      goalText: 'same overhang as over20-1, smaller moves',
      holdCount: { a: [-0.1, 1.7, 'jug'], b: [0.1, 1.7, 'jug'], c: [-0.26, 0.6, 'edge'], d: [0.26, 0.6, 'edge'], e: [0.26, 0.8, 'edge'], f: [-0.08, 1.9, 'jug'],
        g: [-0.26, 1.0, 'edge'], h: [0.08, 2.1, 'jug'], i: [0.26, 1.2, 'edge'], j: [-0.08, 2.3, 'jug'], k: [-0.26, 1.4, 'edge'], l: [0.08, 2.5, 'jug'],
        m: [0.26, 1.6, 'edge'], n: [-0.08, 2.7, 'jug'], o: [-0.26, 1.8, 'edge'], p: [0.08, 2.9, 'jug'], q: [0.26, 2.0, 'edge'], r: [-0.08, 3.1, 'jug'],
        s: [-0.26, 2.2, 'edge'], t: [0.08, 3.3, 'jug'] },
      start: 'a b c d',
      beta: 'rf:e lh:f lf:g rh:h rf:i lh:j lf:k rh:l rf:m lh:n lf:o rh:p rf:q lh:r lf:s rh:t' },
  ],
  // grey linking holds (see above); the key is the name: 'link/<key>'
  linkHolds: [
    // roof → vertical/slab (S6, left of 'Over the kink')
    { sectionId: 'S6', holdCount: { a: [-1.35, 1.7, 'jug'], b: [-0.8, 1.8, 'jug'], c: [-1.35, 0.6, 'edge'], d: [-0.8, 0.6, 'edge'] } },
    // inside corner → volumes
    { sectionId: 'S7', holdCount: { e: [0.17, 1.85, 'jug', { on: 'R' }], f: [0.17, 0.6, 'edge', { on: 'R' }] } },
    { sectionId: 'S9', holdCount: { g: [-1.4, 1.85, 'jug'], h: [-1.4, 0.6, 'edge'] } },
    // slightly → steeply overhanging (S4 v = distance along the panel)
    { sectionId: 'S4', holdCount: { i: [-1.25, 2.03, 'jug'], j: [-0.75, 1.9, 'jug'], k: [-1.25, 0.47, 'edge'], l: [-0.75, 0.38, 'edge'] } },
    // steeply overhanging → foot of the roof section (low: the wall jumps 1.17 m at 1.8 m height)
    { sectionId: 'S4', holdCount: { m: [1.4, 1.31, 'jug'], n: [1.42, 0.35, 'edge'] } },
    { sectionId: 'S5', holdCount: { o: [-1.15, 1.2, 'jug'], p: [-0.65, 1.55, 'jug'], q: [-1.15, 0.35, 'edge'], r: [-0.65, 0.5, 'edge'] } },
    // between the two roof problems
    { sectionId: 'S5', holdCount: { s: [0.5, 1.75, 'jug'], t: [0.5, 0.6, 'edge'] } },
  ],
};
