// The ways up that "show me" plays, per problem of the hall. Every way here was worked out move by move to the top with the
// current body; the first one is played unless the player picks another. A problem can have several ways that really differ,
// so they can be compared: the third part is the effort of every move (effortBar.js), from the same calculation. Not in the list: the fixed moves of the problem itself (beta in layout.js, also used by the tests).
export const WAYS = {
  'slab-1': [
    ['Left foot up first', 'rf:e lh:f lf:g rh:h rf:b lh:j lf:f rh:k', '0.9 0.3 4.0 1.8 3.8 1.1 3.8 1.6'],
    ['One move less', 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k', '0.9 0.3 4.0 1.8 3.8 1.1 6.7'],
    ['Left foot lower', 'rf:e lh:f lf:g rh:h rf:b lh:j lf:a rh:k', '0.9 0.3 4.0 1.8 3.8 1.1 2.4 1.2'],
  ],
  'vert-1': [
    ['Hands first', 'rh:h lh:f lf:g rf:i lh:j lf:l rh:k', '0.8 0.5 0.7 1.6 1.9 1.8 1.5'],
    ['Feet first', 'rf:e lf:g lh:f rh:h rf:i lf:l lh:j rh:k', '1.0 1.6 1.5 1.0 1.2 1.2 1.9 1.5'],
    ['Left foot before the hand', 'rh:h lh:f lf:g rf:i lf:l lh:j rh:k', '0.8 0.5 0.7 1.6 1.3 1.9 1.4'],
    ['Small foot steps', 'rh:h lh:f lf:d lf:g rf:c rf:g rf:i lh:j lf:l rh:k', '0.8 0.5 0.7 1.0 1.1 2.0 2.2 1.8 1.6 1.5'],
    ['Left hand in two steps', 'rh:h lh:f rf:e rf:g rf:i lf:g lh:h lh:j lf:l rh:k', '0.8 0.5 0.9 0.9 1.0 1.2 1.9 2.8 1.7 1.6'],
  ],
  'vert-2': [
    ['Way 1', 'rf:f rh:g lh:b lh:g lf:a lh:h rf:e rh:i', '2.3 1.9 1.0 2.0 2.6 2.2 9.2 3.5'],
    ['Left hand up early', 'rf:f rh:g lh:b lh:g lh:h lf:a rf:e rh:i', '2.3 1.9 1.0 2.0 1.5 1.9 8.7 3.3'],
    ['Small steps, more moves', 'rf:f lh:b rh:g lh:e lh:g lf:d lf:a lh:h rf:e rh:h rh:i', '2.3 2.4 3.5 1.8 3.4 1.1 1.1 2.3 8.7 2.8 3.6'],
  ],
  'over20-2': [
    ['Fewer moves', 'rh:i lh:f rf:e lf:h rh:g rf:b lh:j', '3.0 2.1 1.0 2.1 5.3 1.5 3.7'],
    ['Feet higher', 'rh:i lh:f rf:e lf:h rh:g rf:i lf:a lh:j', '3.0 2.1 1.0 2.1 5.3 3.0 1.8 4.1'],
  ],
  'over20-small': [
    ['Longer reaches', 'lh:f rh:h rf:e lh:j lf:g rh:l rf:i lh:n lf:k rh:p rf:m lh:r lf:o rh:t', '1.4 1.1 0.9 1.2 0.9 1.1 1.0 1.4 1.2 1.3 1.0 1.2 1.2 1.2'],
    ['Short steps', 'rf:e lh:f lf:g rh:h rf:i lh:j lf:k rh:l rf:m lh:n lf:o rh:p rf:q lh:r lf:s rh:t', '1.0 1.3 1.2 1.3 1.3 1.4 1.4 1.3 1.3 1.5 1.2 1.3 1.2 1.4 1.2 1.2'],
    ['Fewest moves', 'lh:f rh:h lh:j lf:g rh:l rf:i lh:n rh:p lf:k rf:m lf:o lh:r rh:t', '1.4 1.1 1.2 0.9 1.3 1.2 1.4 1.2 1.0 1.1 1.2 1.3 1.3'],
  ],
  'over40-1': [
    ['A foot always on', 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k lf:f lh:m', '1.5 6.4 1.3 4.8 1.2 4.8 6.8 1.0 6.4'],
    ['Feet off for a moment', 'lh:f rf:e rh:h lh:j rh:k lf:f rh:m', '8.6 1.0 9.5 14.0 9.6 1.3 8.4'],
    ['Left foot up early', 'lh:f rf:e rh:h lf:g lh:j rh:k lf:f rh:m', '8.6 1.0 9.5 0.8 7.1 11.2 1.3 8.4'],
    ['More foot moves', 'lh:f rf:c rf:e rh:h lf:d lf:a lh:j rh:k lf:f rh:m', '8.6 1.4 1.4 9.2 2.8 2.7 9.8 6.4 7.4 9.2'],
  ],
  'over40-2': [
    ['A foot always on', 'lf:e rh:f rf:g lh:h rf:b rh:i', '1.3 7.1 1.9 16.5 2.2 15.1'],
    ['Feet off at the end', 'lf:e rh:f rf:g lh:h rh:i', '1.3 7.1 1.9 16.5 21.2'],
    ['Feet first', 'lf:e rf:g rh:f lh:h rh:i', '1.3 2.0 6.1 14.1 20.3'],
    ['Small foot steps', 'lf:d lf:e rh:f rf:c rf:g lh:h rh:i', '1.3 1.6 7.6 1.5 1.9 14.0 20.3'],
  ],
  'roof-2': [
    ['A foot always on', 'rh:e lh:f rf:b lf:a rh:g', '1.1 4.0 1.8 2.2 4.1'],
    ['Hanging without feet', 'lf:- rf:- rh:e lh:f rh:g lf:a rf:b', '0.9 2.8 5.4 8.0 5.8 10.7 1.4'],
    ['Foot before the hand', 'rh:e rf:b lh:f lf:a rh:g', '1.1 1.6 4.0 2.2 4.1'],
    ['Feet the other way round', 'rh:e lf:b lh:f rf:a rh:g', '1.1 1.8 4.1 2.5 8.7'],
  ],
  'roof-1': [
    ['A foot always on', 'rf:f lf:h lh:e rh:g rf:b lf:a lh:i rh:k lf:e rf:g lf:g lh:l rf:g lf:i rh:m', '1.2 6.2 2.7 1.1 1.5 1.2 4.1 4.9 1.9 3.3 3.0 17.6 4.8 5.9 14.5'],
    ['Lighter, feet off for a moment', 'rf:f lf:h lh:e rh:g rf:b lf:a lh:i rh:k lf:e rf:g lf:g lh:l rf:i rh:m', '1.2 6.2 2.7 1.1 1.5 1.2 4.1 4.9 1.9 3.3 3.0 17.6 13.3 9.7'],
  ],
  'over20-1': [
    ['Way 1', 'rf:e lh:f lf:g rh:h rf:b lh:j rh:k', '1.4 4.1 1.7 4.0 2.2 3.3 5.4'],
    ['Hand first', 'lh:f rf:e lf:g rh:h rf:b lh:j rh:k', '3.8 0.9 1.8 4.3 1.8 3.6 5.3'],
    ['More small steps', 'lh:f lf:d lf:e lf:g rh:h rf:b lh:h lh:j rh:k', '3.8 1.1 1.6 1.4 8.2 2.4 2.3 4.2 5.4'],
  ],
  'kink-2': [
    ['Way 1', 'lh:e rh:f rf:g lf:h rf:b rh:j lh:k', '1.7 0.6 1.7 2.8 3.5 11.1 3.8'],
    ['Right foot before the hand', 'lh:e rf:g rh:f lf:h rf:b rh:j lh:k', '1.7 0.8 0.9 2.9 3.6 9.4 4.0'],
  ],
  'slab-2': [
    ['Way 1', 'rh:i lh:f rf:e lf:h rh:g rf:i lh:j', '0.5 0.2 1.3 3.3 1.7 3.3 1.2'],
    ['Left foot first', 'rh:i lh:f lf:h rf:e rh:g rf:i lh:j', '0.5 0.2 1.2 3.2 1.7 3.3 1.2'],
    ['Low start, left hand twice', 'rh:a rh:i lh:b lh:f lf:e lf:h rf:e rh:g rf:i lh:j', '0.9 1.0 0.8 0.4 1.1 1.4 2.6 1.8 3.3 1.2'],
    ['Low start, hands together', 'rh:a rh:i lh:i lh:f rf:e lf:h rh:g rf:a rf:i lh:j', '0.9 1.0 0.7 0.5 1.3 3.1 1.7 2.0 1.9 1.9'],
    ['Right foot in small steps', 'rh:i rf:e lh:f lf:h rh:g rf:b rf:a rf:b rf:i lh:j', '0.5 1.6 0.5 3.3 1.7 2.0 1.4 1.4 1.9 1.9'],
    ['Right foot up in many steps', 'rh:i lh:f rf:c rf:d rf:e lf:h rh:g rf:h rf:i lh:j', '0.5 0.2 0.8 0.8 1.1 3.2 1.6 2.2 4.7 1.2'],
  ],
  'kink-1': [
    ['Way 1', 'lh:f rf:e lf:h rh:g rf:b lh:j lf:a rh:k', '0.8 0.7 2.4 3.1 3.3 1.9 3.3 0.5'],
    ['Left foot up earlier', 'lh:f rf:e lf:h rh:g rf:b lf:a lh:j rh:k', '0.8 0.7 2.4 3.1 3.3 1.3 2.9 0.6'],
    ['Small steps, more moves', 'lh:b lh:a lh:f lf:h rf:e rh:g rf:h rf:b lh:j lf:a rh:k', '1.9 1.6 1.7 1.7 1.7 3.4 1.8 3.9 1.7 3.3 0.5'],
  ],
  'corner-1': [
    ['Way 1', 'lh:g lf:e rf:f rh:h lf:a lh:k rf:b rh:m', '1.9 1.2 1.9 2.2 4.4 1.9 1.2 2.2'],
    ['Left foot first', 'lf:e lh:g rf:f rh:h lf:a lh:k rf:b rh:m', '1.4 1.8 1.7 3.0 3.5 1.8 1.0 2.2'],
  ],
  'corner-2': [['Way 1', 'rf:e rh:f lh:g lf:e lf:h rf:b rh:j', '1.5 2.0 1.8 12.4 15.4 2.7 5.7']],
  'arete-1': [['Way 1', 'rh:f rf:c lh:f lf:g rf:e rh:h lh:h lf:b rf:b lh:k', '2.0 1.9 1.8 1.8 3.2 6.0 2.0 5.5 4.0 15.2']],
  'arete-2': [
    ['Way 1', 'lh:g lf:h rh:g rf:h rf:e rh:i lh:i lf:b lh:k', '4.1 4.2 3.2 2.5 8.1 2.3 2.0 5.7 2.3'],
    ['Lighter, right hand earlier', 'lh:g lf:h rh:g rf:h rh:i rf:e lf:b lh:i lh:k', '4.1 4.2 3.2 2.5 3.5 2.9 3.1 2.3 2.5'],
  ],
  'vol-2': [
    ['Way 1', 'rh:h lh:h rf:e lh:j lf:i rh:k rf:h lh:l', '4.1 2.0 2.2 4.1 4.3 2.7 5.8 1.3'],
    ['Right foot first', 'rf:e rh:h lh:h lh:j lf:i rh:k rf:h lh:l', '2.8 3.1 2.6 3.1 4.3 2.7 5.8 1.3'],
  ],
  'corner-go': [
    ['All the way across', 'lh:b rf:e rh:f lf:d lh:f rf:g rh:h lf:e lh:h rf:i rh:j lf:g lh:j rf:k rh:l lf:i lh:l rf:m rh:n lf:k lh:n rf:o lf:p rh:q lh:q', '1.6 5.0 2.0 2.3 1.7 5.1 1.7 1.8 1.7 6.4 1.6 1.4 1.9 13.2 1.8 2.4 1.9 15.0 1.9 1.2 2.3 10.5 1.1 2.3 2.2'],
  ],
  'long-1': [
    ['Hands first', 'lh:f rh:h lh:j rf:e lf:g rh:l rf:i lf:k lh:m rh:o rf:n lf:p lh:q rh:s', '1.2 1.4 1.4 1.6 2.5 1.7 4.0 3.5 1.1 1.1 3.3 3.7 1.0 1.1'],
    ['Feet first, more moves', 'rf:e lh:b lh:f lh:j rh:h lf:g rf:i rh:l lf:k lh:l lh:m rf:n rh:o lf:a lf:p lh:q rf:r rh:s', '2.8 2.1 2.2 3.9 0.4 2.9 3.7 1.7 3.5 1.9 1.6 5.0 1.1 3.1 3.5 1.4 3.9 1.2'],
  ],
  'side-1': [
    ['All the way across', 'lh:b rh:f lf:d rf:e lh:f rf:g rh:h lf:e lh:h rf:i rh:j lf:g lh:j rf:k rh:l lf:i lh:l rf:m rh:n lf:k lh:n', '1.3 1.7 1.4 1.1 1.3 3.7 1.2 1.5 1.4 5.5 1.4 1.4 1.3 3.6 1.2 1.6 1.4 5.4 1.4 1.6 1.3'],
  ],
};
