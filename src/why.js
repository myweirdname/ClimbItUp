// A short sentence under every "no" the player gets: why, and what to do. Words only: what is allowed is decided elsewhere (plannedClimber.js, moveRules.js),
// and their short texts stay as they are. Certain ones say so (too far, the rules); after a search that found nothing it says that this is no proof.
const SAID = {
  'Too far from your other holds': 'She cannot reach it, even fully stretched. First move a hand or foot closer.',
  'Already on that hold': 'Pick another hold.',
  'Your hand is there': 'A foot cannot join a hand. Move the hand first.',
  'Your foot is there': 'A hand cannot join a foot. Move the foot first.',
  'Keep at least one hand on!': 'First get the other hand on a hold.',
  'A hand only lets go to take another hold': 'Choose a hold for that hand.',
  'That foot hangs free already': 'Click a hold to put it back.',
  'That limb is not on a hold': 'Choose a hold for it.',
  'Out of reach': 'No hand or foot can get there from here.',
  'Not computed yet': 'This move is not ready yet.',
  'Computing this move failed – click again to retry': 'Something went wrong in the game, not with your move.',
  'No computed start for this problem yet': 'She has no starting position here. Try another problem.',
  'The saved moves do not belong to this version': 'Reload the page.',
  "Can't get there from here": 'She found no way to move there. That does not mean it is impossible.',
};
// what stood in the way of the closest try (reasonText in moveRules.js), in the order of the bracket
const CLOSEST = {
  'no balance': 'she would lose her balance',
  'out of reach': 'she could not quite reach',
  'the wall is in the way': 'the wall was in the way',
  'a hold is in the way': 'a hold was in the way',
  'no room for two on that hold': 'there is no room for two on that hold',
  'your own body is in the way': 'her own body was in the way',
  'not strong enough': 'she is not strong enough',
  'no way to get there': 'she found no way to move there',
};
const TRY = 'It may still be possible: move something else first, or try another hand or foot.';

// reason = the short text of a "no" → the sentence for under it, or '' (not a "no": nothing to add)
export function explain(reason, touch = false) {
  const said = SAID[reason]; if (said) return touch ? said.replace(/^Click /, 'Tap ') : said;
  const tried = /^(?:Not found from this stance|Can't find a way to hold that)(?: \((.*)\))?$/.exec(reason || ''); if (!tried) return '';
  // (a part that is not in the list is a joint: "the knee would have to bend too far", said as it is)
  if (tried[1] === 'no way to get there') return `She found no way to move there. ${TRY}`;
  const why = (tried[1] || '').split(', ').filter(Boolean).map((w) => CLOSEST[w] || w);
  return `${why.length ? `Closest try: ${why.join(' and ')}.` : 'She searched, but did not find a way.'} ${TRY}`;
}
