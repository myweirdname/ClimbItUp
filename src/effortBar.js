// The effort of a climb, on the screen: one bar per way up. Length = the effort of the whole climb, a gap between the moves, colour = how heavy a move is
// (pale = light, dark red = heavy). The bars of one problem share one scale, so a shorter bar is an easier climb. The player's own bar grows with every move.
// Effort = the cost of the path of a move (J, movePath.js): how much of the strength of every joint and hand it uses, added up over the move. No unit: only good to compare.
const HEAVY = 12; // effort from which a move has the darkest colour: 9 of 10 moves of the hall stay under 8.4 [measured], the heaviest is 21
const LEAST = 10; // effort that fills the bar at least, so that the first light move does not fill it
export const total = (list) => list.reduce((s, x) => s + (x ?? 0), 0);
const shade = (x) => { const t = Math.sqrt(Math.min(1, Math.max(0, x) / HEAVY)); return `hsl(${48 - 48 * t}, ${90 - 10 * t}%, ${72 - 38 * t}%)`; };
const make = (tag, name, text = '') => { const e = document.createElement(tag); e.className = name; e.textContent = text; return e; };

// one way: name, number of moves, effort, bar. costs = effort per move (null = not known: an old saved move)
function row(name, costs, full, own) {
  const el = make('div', own ? 'effort own' : 'effort'), sum = total(costs), head = make('div', 'effhead'), bar = make('div', 'effbar');
  head.append(make('span', '', name), make('span', '', `${costs.length} ${costs.length === 1 ? 'move' : 'moves'} · ${sum.toFixed(1)}`));
  costs.forEach((x, i) => { const s = make('i', ''); s.style.width = `${(100 * (x ?? 0)) / full}%`; s.style.background = shade(x ?? 0); s.title = `Move ${i + 1}: ${x == null ? 'not known' : x.toFixed(1)}`; bar.append(s); });
  el.append(head, bar); return el;
}
// host = the element that gets the bars. draw(own, ways): own = efforts of the moves the player made · ways = [{ name, costs }] of this problem. Draws only when something changed
export function effortBars(host) {
  let shown = '';
  return { draw(own, ways = []) {
    const known = ways.filter((w) => w.costs), text = JSON.stringify([own, known.map((w) => [w.name, w.costs])]); if (text === shown) return; shown = text;
    const full = Math.max(LEAST, total(own), ...known.map((w) => total(w.costs))), last = own.at(-1);
    host.replaceChildren(row(last == null ? 'Your effort' : `Your effort (last +${last.toFixed(1)})`, own, full, true), ...known.map((w) => row(w.name, w.costs, full, false)));
  } };
}
