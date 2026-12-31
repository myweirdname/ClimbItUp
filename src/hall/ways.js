// The ways up that "show me" plays, per problem of the hall. Every way here was worked out move by move to the top with the
// current body; the first one is played unless the player picks another. A problem can have several ways that really differ,
// so they can be compared. Not in the list: the fixed moves of the problem itself (beta in layout.js, also used by the tests).
export const WAYS = {
  'vert-1': [['Hands first', 'rh:h lh:f lf:g rf:i lh:j lf:l rh:k'], ['Feet first', 'rf:e lf:g lh:f rh:h rf:i lf:l lh:j rh:k']],
  'vert-2': [['Way 1', 'rf:f rh:g lh:b lh:g lf:a lh:h rf:e rh:i']],
  'over20-2': [['Way 1', 'rh:i lh:f rf:e lf:h rh:g rf:i lf:a lh:j']],
  'over40-1': [
    ['A foot always on', 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k lf:f lh:m'],
    ['Feet off for a moment', 'lh:f rf:e rh:h lh:j rh:k lf:f rh:m'],
  ],
  'over40-2': [
    ['A foot always on', 'lf:e rh:f rf:g lh:h rf:b rh:i'],
    ['Feet off at the end', 'lf:e rh:f rf:g lh:h rh:i'],
  ],
  'roof-2': [
    ['A foot always on', 'rh:e lh:f rf:b lf:a rh:g'],
    ['Hanging without feet', 'lf:- rf:- rh:e lh:f rh:g lf:a rf:b'],
  ],
  'roof-1': [
    ['A foot always on', 'rf:f lf:h lh:e rh:g rf:b lf:a lh:i rh:k lf:e rf:g lf:g lh:l rf:g lf:i rh:m'],
    ['Lighter, feet off for a moment', 'rf:f lf:h lh:e rh:g rf:b lf:a lh:i rh:k lf:e rf:g lf:g lh:l rf:i rh:m'],
  ],
  'slab-2': [['Way 1', 'rh:i lh:f rf:e lf:h rh:g rf:i lh:j']],
  'kink-1': [['Way 1', 'lh:f rf:e lf:h rh:g rf:b lh:j lf:a rh:k']],
  'corner-1': [['Way 1', 'lh:g lf:e rf:f rh:h lf:a lh:k rf:b rh:m']],
  'corner-2': [['Way 1', 'rf:e rh:f lh:g lf:e lf:h rf:b rh:j']],
  'arete-1': [['Way 1', 'rh:f rf:c lh:f lf:g rf:e rh:h lh:h lf:b rf:b lh:k']],
  'arete-2': [['Way 1', 'lh:g lf:h rh:g rf:h rf:e rh:i lh:i lf:b lh:k']],
  'vol-2': [['Way 1', 'rh:h lh:h rf:e lh:j lf:i rh:k rf:h lh:l']],
};
