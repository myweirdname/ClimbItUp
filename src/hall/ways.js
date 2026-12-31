// The ways up that "show me" plays, per problem of the hall. Every way here was worked out move by move to the top with the
// current body; the first one is played unless the player picks another. A problem can have several ways that really differ,
// so they can be compared: the third part is the effort of every move (effortBar.js), from the same calculation. Not in the list: the fixed moves of the problem itself (beta in layout.js, also used by the tests).
export const WAYS = {
  'slab-1': [
    ['Left foot up first', 'rf:e lh:f lf:g rh:h rf:b lh:j lf:f rh:k', '0.9 0.3 4.0 1.8 3.8 1.1 3.8 1.6'],
    ['One move less', 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k', '0.9 0.3 4.0 1.8 3.8 1.1 6.7'],
  ],
  'vert-1': [['Hands first', 'rh:h lh:f lf:g rf:i lh:j lf:l rh:k', '0.8 0.5 0.7 1.6 1.9 1.8 1.5'], ['Feet first', 'rf:e lf:g lh:f rh:h rf:i lf:l lh:j rh:k', '1.0 1.6 1.5 1.0 1.2 1.2 1.9 1.5']],
  'vert-2': [['Way 1', 'rf:f rh:g lh:b lh:g lf:a lh:h rf:e rh:i', '2.3 1.9 1.0 2.0 2.6 2.2 9.2 3.5']],
  'over20-2': [
    ['Fewer moves', 'rh:i lh:f rf:e lf:h rh:g rf:b lh:j', '3.0 2.1 1.0 2.1 5.3 1.5 3.7'],
    ['Feet higher', 'rh:i lh:f rf:e lf:h rh:g rf:i lf:a lh:j', '3.0 2.1 1.0 2.1 5.3 3.0 1.8 4.1'],
  ],
  'over20-small': [
    ['Longer reaches', 'lh:f rh:h rf:e lh:j lf:g rh:l rf:i lh:n lf:k rh:p rf:m lh:r lf:o rh:t', '1.4 1.1 0.9 1.2 0.9 1.1 1.0 1.4 1.2 1.3 1.0 1.2 1.2 1.2'],
    ['Short steps', 'rf:e lh:f lf:g rh:h rf:i lh:j lf:k rh:l rf:m lh:n lf:o rh:p rf:q lh:r lf:s rh:t', '1.0 1.3 1.2 1.3 1.3 1.4 1.4 1.3 1.3 1.5 1.2 1.3 1.2 1.4 1.2 1.2'],
  ],
  'over40-1': [
    ['A foot always on', 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k lf:f lh:m', '1.5 6.4 1.3 4.8 1.2 4.8 6.8 1.0 6.4'],
    ['Feet off for a moment', 'lh:f rf:e rh:h lh:j rh:k lf:f rh:m', '8.6 1.0 9.5 14.0 9.6 1.3 8.4'],
    ['Left foot up early', 'lh:f rf:e rh:h lf:g lh:j rh:k lf:f rh:m', '8.6 1.0 9.5 0.8 7.1 11.2 1.3 8.4'],
  ],
  'over40-2': [
    ['A foot always on', 'lf:e rh:f rf:g lh:h rf:b rh:i', '1.3 7.1 1.9 16.5 2.2 15.1'],
    ['Feet off at the end', 'lf:e rh:f rf:g lh:h rh:i', '1.3 7.1 1.9 16.5 21.2'],
  ],
  'roof-2': [
    ['A foot always on', 'rh:e lh:f rf:b lf:a rh:g', '1.1 4.0 1.8 2.2 4.1'],
    ['Hanging without feet', 'lf:- rf:- rh:e lh:f rh:g lf:a rf:b', '0.9 2.8 5.4 8.0 5.8 10.7 1.4'],
  ],
  'roof-1': [
    ['A foot always on', 'rf:f lf:h lh:e rh:g rf:b lf:a lh:i rh:k lf:e rf:g lf:g lh:l rf:g lf:i rh:m', '1.2 6.2 2.7 1.1 1.5 1.2 4.1 4.9 1.9 3.3 3.0 17.6 4.8 5.9 14.5'],
    ['Lighter, feet off for a moment', 'rf:f lf:h lh:e rh:g rf:b lf:a lh:i rh:k lf:e rf:g lf:g lh:l rf:i rh:m', '1.2 6.2 2.7 1.1 1.5 1.2 4.1 4.9 1.9 3.3 3.0 17.6 13.3 9.7'],
  ],
  'over20-1': [['Way 1', 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k', '1.4 4.1 1.7 4.0 2.2 3.3 5.4']],
  'kink-2': [['Way 1', 'lh:e rh:f rf:g lf:h rf:b rh:j lh:k', '1.7 0.6 1.7 2.8 3.5 11.1 3.8']],
  'slab-2': [['Way 1', 'rh:i lh:f rf:e lf:h rh:g rf:i lh:j', '0.5 0.2 1.3 3.3 1.7 3.3 1.2']],
  'kink-1': [['Way 1', 'lh:f rf:e lf:h rh:g rf:b lh:j lf:a rh:k', '0.8 0.7 2.4 3.1 3.3 1.9 3.3 0.5']],
  'corner-1': [['Way 1', 'lh:g lf:e rf:f rh:h lf:a lh:k rf:b rh:m', '1.9 1.2 1.9 2.2 4.4 1.9 1.2 2.2']],
  'corner-2': [['Way 1', 'rf:e rh:f lh:g lf:e lf:h rf:b rh:j', '1.5 2.0 1.8 12.4 15.4 2.7 5.7']],
  'arete-1': [['Way 1', 'rh:f rf:c lh:f lf:g rf:e rh:h lh:h lf:b rf:b lh:k', '2.0 1.9 1.8 1.8 3.2 6.0 2.0 5.5 4.0 15.2']],
  'arete-2': [['Way 1', 'lh:g lf:h rh:g rf:h rf:e rh:i lh:i lf:b lh:k', '4.1 4.2 3.2 2.5 8.1 2.3 2.0 5.7 2.3']],
  'vol-2': [['Way 1', 'rh:h lh:h rf:e lh:j lf:i rh:k rf:h lh:l', '4.1 2.0 2.2 4.1 4.3 2.7 5.8 1.3']],
};
