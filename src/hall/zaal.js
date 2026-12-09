// De TESTZAAL als gegevens (geen code per paneel): een compacte boulderzaal om het klimlichaam te testen, geen spel.
// Ontwerp: .claude/testzaal-ontwerp.md §2 (niet online). Stap Z1: de zaal staat er, het lichaam is NOG NIET aangepast – het
// denkt overal "verticale wand z = 0". De vaste problemen hieronder zijn de "voor"-toestand per sectie.
//
// Assen: x = langs de zaal (links → rechts), y = omhoog, z = uit de wand naar de klimmer. Alle secties staan naast elkaar
// in één rij en beginnen onderaan op z = 0 (behalve de binnenhoek, die erin gaat, en de ribbe, die eruit komt).
//
// Een sectie is ofwel een PROFIEL (segmenten van onder naar boven, elk met een hoek t.o.v. verticaal: + = overhangend,
// − = plaat, 90 = dak), ofwel twee VLAKKEN (binnenhoek of ribbe, verticaal). Volumes staan op een sectie.
//
// Grepen staan in paneelcoördinaten: u = opzij (m, 0 = midden van het paneel/vlak), v = omhoog langs het paneel (m):
//   - profiel: v = afstand langs het profiel vanaf de vloer (doorlopend over de knikken; het segment volgt eruit);
//   - vlak 'L'/'R' van een binnenhoek/ribbe: v = hoogte, u vanaf het midden van dat vlak;
//   - volume ('V1.boven'): u, v vanaf het midden van dat vlak van het volume.
// Notatie per greep: [u, v, soort] of [u, v, soort, { op, draai, pak }] (op = 'L'/'R'/'V1.boven'…, draai = rad rond de
// wandnormaal, pak = pakrichting in rad t.o.v. "omhoog langs het paneel": 0 = gewoon, π = onderhand).
//
// Een probleem: grepen met een letter, start = 'lh rh lf rf', beta = vaste zetten 'ledemaat:greep' ('lf:-' = loslaten),
// top = de laatste greep (met een hand). Ontworpen voor het referentielichaam (±1,70 m, arm ±0,53 m – B4), met gewone
// menselijke zetten; het huidige lichaam kan ze nog NIET (bewust: dat is de "voor"-toestand).

const PI = Math.PI;

export const ZAAL = {
  hoogte: 4.2,  // wandhoogte (m), zoals een boulderzaal
  mat: 0.3,     // dikte valmat (m)
  // volgorde = van links naar rechts in de zaal; breed in m (binnenhoek/ribbe: breedte van één vlak)
  secties: [
    { id: 'S1', naam: 'Plaat −15°', profiel: [[-15, 4.2]], breed: 3, cam: [1.4, 0.6, 3.6] },
    { id: 'S2', naam: 'Verticaal', profiel: [[0, 4.2]], breed: 3, cam: [1.0, 0.5, 3.6] },
    { id: 'S3', naam: 'Licht overhangend 20°', profiel: [[0, 0.4], [20, 4.0]], breed: 3, cam: [1.8, 0.2, 3.8] },
    { id: 'S4', naam: 'Sterk overhangend 40°', profiel: [[0, 0.4], [40, 3.8]], breed: 3, cam: [2.4, -0.1, 3.8] },
    { id: 'S5', naam: 'Dak met lip', profiel: [[0, 3.0], [90, 2.4], [0, 1.2]], breed: 3, cam: [2.8, -0.5, 3.6] },
    { id: 'S6', naam: 'Verticaal → plaat 30°', profiel: [[0, 2.6], [-30, 1.6]], breed: 3, cam: [1.6, 0.5, 3.6] },
    { id: 'S7', naam: 'Binnenhoek 100°', vlakken: { soort: 'binnenhoek', opening: 100, breed: 1.5 }, cam: [0.0, 0.6, 3.8] },
    { id: 'S9', naam: 'Volumes', profiel: [[0, 4.2]], breed: 3, cam: [1.2, 0.5, 3.8] },
    { id: 'S8', naam: 'Ribbe 90°', vlakken: { soort: 'ribbe', opening: 90, breed: 1.2 }, cam: [0.4, 0.6, 3.4] },
  ],
  // volumes: u, v = midden op de sectie; b × h = grondvlak op de wand, d = hoe ver ze uitsteken
  volumes: [
    { id: 'V1', sectie: 'S9', vorm: 'prisma', u: -0.6, v: 1.3, b: 0.8, h: 0.7, d: 0.3 },
    { id: 'V2', sectie: 'S9', vorm: 'piramide', u: 0.7, v: 2.2, b: 0.7, h: 0.7, d: 0.3 },
    { id: 'V3', sectie: 'S9', vorm: 'doos', u: -0.4, v: 3.1, b: 0.6, h: 0.4, d: 0.25 },
  ],
  problemen: [
    // ---------- S1 plaat ----------
    { id: 'plaat-1', sectie: 'S1', naam: 'Rechtdoor op kleine voeten', kleur: 0xf5c400,
      doel: 'gewicht op de voeten, heup van de plaat',
      grepen: { a: [-0.25, 1.75, 'jug'], b: [0.25, 1.75, 'jug'], c: [-0.2, 0.45, 'edge'], d: [0.2, 0.45, 'edge'],
        e: [0.25, 0.85, 'edge'], f: [-0.2, 2.2, 'edge'], g: [-0.15, 1.25, 'crimp'], h: [0.3, 2.65, 'edge'],
        j: [-0.1, 3.1, 'jug'], k: [0.15, 3.55, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k' },
    { id: 'plaat-2', sectie: 'S1', naam: 'Hoge voet op de plaat', kleur: 0x3b82f6,
      doel: 'hoog opstappen en erop gaan staan',
      grepen: { a: [0.75, 1.7, 'jug'], b: [1.15, 1.75, 'edge'], c: [0.75, 0.45, 'edge'], d: [1.15, 0.45, 'crimp'],
        e: [1.2, 1.15, 'edge'], f: [0.8, 2.35, 'edge'], g: [1.25, 2.6, 'sloper'], h: [0.8, 1.3, 'edge'],
        i: [1.3, 2.0, 'edge'], j: [0.9, 3.3, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f rh:g lf:h rf:i lh:j' },
    // ---------- S2 verticaal (anker: zoals de natuurlijke wand) ----------
    { id: 'vert-1', sectie: 'S2', naam: 'Ladder', kleur: 0xe8483b,
      doel: 'anker: zelfde gedrag als de natuurlijke wand',
      // (bewust kleine zetten, voeten eerst: dit probleem moet ook volgens de huidige regels mogen – controle)
      grepen: { a: [-0.22, 1.85, 'jug'], b: [0.22, 1.85, 'jug'], c: [-0.2, 0.45, 'edge'], d: [0.2, 0.45, 'edge'],
        e: [0.2, 0.8, 'edge'], g: [-0.22, 0.85, 'edge'], f: [-0.2, 2.15, 'jug'], h: [0.22, 2.3, 'edge'],
        i: [0.2, 1.2, 'edge'], l: [-0.22, 1.25, 'edge'], j: [-0.15, 2.6, 'jug'], k: [0.15, 2.95, 'jug'] },
      start: 'a b c d', beta: 'rf:e lf:g lh:f rh:h rf:i lf:l lh:j rh:k' },
    { id: 'vert-2', sectie: 'S2', naam: 'Schuin naar rechts', kleur: 0x22c55e,
      doel: 'travers met wisselen op dezelfde greep',
      grepen: { a: [-1.35, 1.6, 'jug'], b: [-1.0, 1.65, 'edge'], c: [-1.3, 0.45, 'edge'], d: [-0.95, 0.5, 'edge'],
        e: [-0.6, 1.7, 'edge'], f: [-0.65, 0.6, 'edge'], g: [-0.6, 2.25, 'jug'], h: [-1.0, 2.55, 'edge'],
        i: [-0.65, 3.0, 'jug'] },
      start: 'a b c d', beta: 'rh:e rf:f lh:b lf:d rh:g lh:h rh:i' },
    // ---------- S3 licht overhangend 20° ----------
    { id: 'over20-1', sectie: 'S3', naam: 'Rechtdoor op jugs', kleur: 0xa855f7,
      doel: 'heup dichter bij de wand, armen gestrekt',
      grepen: { a: [-0.25, 1.7, 'jug'], b: [0.25, 1.75, 'jug'], c: [-0.2, 0.35, 'edge'], d: [0.2, 0.35, 'edge'],
        e: [0.2, 0.9, 'jug'], f: [-0.2, 2.25, 'jug'], g: [-0.2, 1.3, 'edge'], h: [0.25, 2.75, 'jug'],
        j: [-0.1, 3.25, 'jug'], k: [0.15, 3.75, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k' },
    { id: 'over20-2', sectie: 'S3', naam: 'Drop knee', kleur: 0xf97316,
      doel: 'voet hoog opzij, knie indraaien',
      grepen: { a: [0.8, 1.8, 'jug'], b: [1.2, 1.8, 'edge'], c: [0.8, 0.35, 'edge'], d: [1.25, 0.35, 'edge'],
        e: [1.3, 1.0, 'edge'], f: [0.7, 2.4, 'edge'], g: [1.1, 2.9, 'jug'], h: [0.75, 1.4, 'jug'],
        i: [1.25, 2.2, 'edge'], j: [0.85, 3.4, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f rh:g lf:h rf:i lh:j' },
    // ---------- S4 sterk overhangend 40° ----------
    { id: 'over40-1', sectie: 'S4', naam: 'Op grote grepen', kleur: 0x14b8a6,
      doel: 'lichaamsspanning, voeten blijven op',
      grepen: { a: [-0.25, 1.5, 'jug'], b: [0.25, 1.5, 'jug'], c: [-0.2, 0.3, 'jug'], d: [0.2, 0.3, 'jug'],
        e: [0.2, 0.8, 'jug'], f: [-0.2, 2.0, 'jug'], g: [-0.2, 1.1, 'jug'], h: [0.25, 2.5, 'jug'],
        j: [-0.15, 3.0, 'jug'], k: [0.15, 3.5, 'jug'], m: [0.0, 4.0, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k lf:f lh:m' },
    { id: 'over40-2', sectie: 'S4', naam: 'Ver opzij', kleur: 0xec4899,
      doel: 'ver reiken met voeten die trekken',
      grepen: { a: [0.75, 1.6, 'jug'], b: [1.15, 1.6, 'jug'], c: [0.8, 0.3, 'edge'], d: [1.2, 0.3, 'edge'],
        e: [0.7, 0.9, 'edge'], f: [1.3, 2.3, 'edge'], g: [1.2, 1.2, 'jug'], h: [0.65, 2.8, 'jug'],
        i: [1.15, 3.4, 'jug'] },
      start: 'a b c d', beta: 'lf:e rh:f rf:g lh:h rh:i' },
    // ---------- S5 dak met lip (v: 0–3 achterwand, 3–5,4 dak, 5,4–6,6 lip) ----------
    { id: 'dak-1', sectie: 'S5', naam: 'Het dak uit', kleur: 0xf5c400,
      doel: 'het dak in, voeten los (cut loose), over de lip',
      grepen: { a: [-0.25, 2.2, 'jug'], b: [0.25, 2.2, 'jug'], c: [-0.2, 0.5, 'edge'], d: [0.2, 0.5, 'edge'],
        e: [-0.2, 3.35, 'jug'], f: [0.25, 1.2, 'jug'], g: [0.25, 3.85, 'jug'], h: [-0.2, 1.8, 'jug'],
        i: [-0.2, 4.4, 'jug'], k: [0.2, 4.95, 'jug'], l: [-0.15, 5.75, 'jug'], m: [0.15, 6.25, 'jug'] },
      start: 'a b c d', beta: 'lh:e rf:f rh:g lf:h lh:i rf:e rh:k lf:- rf:- lh:l rh:m' },
    { id: 'dak-2', sectie: 'S5', naam: 'Hangen in het dak', kleur: 0x3b82f6,
      doel: 'hangen zonder voeten, voeten terug op het dak',
      grepen: { a: [0.75, 3.4, 'jug'], b: [1.15, 3.4, 'jug'], c: [0.8, 1.5, 'jug'], d: [1.2, 1.5, 'jug'],
        e: [1.15, 3.95, 'jug'], f: [0.8, 4.45, 'jug'], g: [1.15, 4.95, 'jug'] },
      start: 'a b c d', beta: 'lf:- rf:- rh:e lh:f rh:g lf:a rf:b' },
    // ---------- S6 verticaal → plaat (knik op v = 2,6) ----------
    { id: 'knik-1', sectie: 'S6', naam: 'Over de knik', kleur: 0xe8483b,
      doel: 'bovenlijf over de knik, voeten hoog',
      grepen: { a: [-0.22, 1.85, 'jug'], b: [0.22, 1.85, 'jug'], c: [-0.2, 0.45, 'edge'], d: [0.2, 0.45, 'edge'],
        e: [0.2, 0.9, 'edge'], f: [-0.2, 2.4, 'jug'], g: [0.25, 2.9, 'jug'], h: [-0.2, 1.35, 'edge'],
        j: [-0.2, 3.35, 'jug'], k: [0.15, 3.85, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f rh:g lf:h rf:b lh:j rh:k' },
    { id: 'knik-2', sectie: 'S6', naam: 'Mantel op de rand', kleur: 0x22c55e,
      doel: 'handen op de knik, opdrukken, voet hoog',
      grepen: { a: [0.8, 1.9, 'jug'], b: [1.2, 1.9, 'jug'], c: [0.8, 0.45, 'edge'], d: [1.2, 0.5, 'edge'],
        e: [0.8, 2.5, 'edge'], f: [1.2, 2.55, 'edge'], g: [1.2, 1.2, 'edge'], h: [0.8, 1.55, 'edge'],
        j: [1.2, 3.3, 'sloper'], k: [0.85, 3.65, 'jug'] },
      start: 'a b c d', beta: 'lh:e rh:f rf:g lf:h rf:b rh:j lh:k' },
    // ---------- S7 binnenhoek (vlak L links, R rechts; de hoek zelf: L u = +0,75, R u = −0,75) ----------
    { id: 'hoek-1', sectie: 'S7', naam: 'Stemmen in de hoek', kleur: 0xa855f7,
      doel: 'voeten tegen elkaar in op beide vlakken',
      grepen: { a: [0.35, 1.8, 'jug', { op: 'L' }], b: [-0.35, 1.8, 'jug', { op: 'R' }],
        c: [0.4, 0.45, 'edge', { op: 'L' }], d: [-0.4, 0.45, 'edge', { op: 'R' }],
        e: [0.3, 0.95, 'edge', { op: 'L' }], f: [-0.3, 1.3, 'edge', { op: 'R' }],
        g: [0.4, 2.35, 'edge', { op: 'L' }], h: [-0.4, 2.7, 'edge', { op: 'R' }],
        k: [0.3, 3.2, 'jug', { op: 'L' }], m: [-0.3, 3.5, 'jug', { op: 'R' }] },
      start: 'a b c d', beta: 'lf:e rf:f lh:g rh:h lf:a rf:b lh:k rh:m' },
    { id: 'hoek-2', sectie: 'S7', naam: 'Links op, voet rechts', kleur: 0xf97316,
      doel: 'handen op één vlak, voet tegen het andere (layback/stemmen)',
      grepen: { a: [-0.35, 1.7, 'jug', { op: 'L' }], b: [0.0, 1.75, 'edge', { op: 'L' }],
        c: [-0.35, 0.45, 'edge', { op: 'L' }], d: [0.0, 0.45, 'edge', { op: 'L' }],
        e: [-0.6, 0.9, 'edge', { op: 'R' }], f: [0.05, 2.4, 'edge', { op: 'L' }],
        g: [-0.3, 2.6, 'jug', { op: 'L' }], h: [-0.1, 1.3, 'edge', { op: 'L' }],
        i: [-0.6, 2.9, 'edge', { op: 'R' }], j: [0.0, 3.3, 'jug', { op: 'L' }] },
      start: 'a b c d', beta: 'rf:e rh:f lh:g lf:h rh:i lh:j' },
    // ---------- S9 volumes ----------
    { id: 'vol-1', sectie: 'S9', naam: 'Voeten op het volume', kleur: 0x14b8a6,
      doel: 'voeten op een schuin vlak',
      grepen: { a: [-0.85, 1.9, 'jug'], b: [-0.35, 1.9, 'jug'], c: [-0.85, 0.5, 'edge'], d: [-0.35, 0.5, 'edge'],
        e: [0.2, 0, 'edge', { op: 'V1.boven' }], f: [-0.75, 2.45, 'edge'], g: [-0.2, 0, 'edge', { op: 'V1.boven' }],
        h: [0, 0, 'edge', { op: 'V2.links' }], i: [0.0, 1.6, 'edge'], j: [0, 0, 'edge', { op: 'V3.boven' }],
        k: [0.15, 3.7, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:i lh:j rh:k' },
    { id: 'vol-2', sectie: 'S9', naam: 'Onder het volume', kleur: 0xec4899,
      doel: 'onderhandgreep onder een volume, dan erover',
      grepen: { a: [0.45, 1.45, 'jug'], b: [0.95, 1.45, 'jug'], c: [0.45, 0.45, 'edge'], d: [0.95, 0.45, 'edge'],
        e: [1.05, 0.95, 'edge'], f: [0, 0, 'edge', { op: 'V2.onder', pak: PI }], g: [0.4, 1.0, 'edge'],
        h: [0, 0, 'jug', { op: 'V2.rechts' }], i: [1.2, 1.5, 'edge'], j: [0, 0, 'jug', { op: 'V2.boven' }],
        k: [1.25, 2.75, 'edge'], l: [0.75, 3.25, 'jug'] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:i lh:j rh:k lh:l' },
    // ---------- S8 ribbe (vlak L links, R rechts; de ribbe zelf: L u = +0,6, R u = −0,6) ----------
    { id: 'ribbe-1', sectie: 'S8', naam: 'Rond de ribbe', kleur: 0xe8483b,
      doel: 'handen en voeten aan weerskanten van de rand',
      grepen: { a: [0.2, 1.8, 'jug', { op: 'L' }], b: [-0.2, 1.8, 'jug', { op: 'R' }],
        c: [0.2, 0.45, 'edge', { op: 'L' }], d: [-0.2, 0.45, 'edge', { op: 'R' }],
        e: [-0.15, 0.95, 'edge', { op: 'R' }], f: [0.3, 2.3, 'edge', { op: 'L' }],
        g: [0.25, 1.3, 'edge', { op: 'L' }], h: [-0.3, 2.7, 'edge', { op: 'R' }],
        j: [0.2, 3.2, 'jug', { op: 'L' }], k: [-0.15, 3.6, 'jug', { op: 'R' }] },
      start: 'a b c d', beta: 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k' },
    { id: 'ribbe-2', sectie: 'S8', naam: 'Layback langs de rand', kleur: 0xf5c400,
      doel: 'aan de rand trekken, voet rond de ribbe',
      grepen: { a: [-0.35, 1.7, 'jug', { op: 'L' }], b: [-0.05, 1.6, 'edge', { op: 'L' }],
        c: [-0.35, 0.45, 'edge', { op: 'L' }], d: [-0.05, 0.5, 'edge', { op: 'L' }],
        e: [0.5, 2.05, 'edge', { op: 'L' }], f: [-0.4, 0.95, 'edge', { op: 'R' }],
        g: [-0.1, 2.5, 'jug', { op: 'L' }], h: [-0.2, 1.2, 'edge', { op: 'L' }],
        i: [0.4, 3.0, 'edge', { op: 'L' }], k: [0.0, 3.45, 'jug', { op: 'L' }] },
      start: 'a b c d', beta: 'rh:e rf:f lh:g lf:h rh:i lh:k' },
  ],
};
