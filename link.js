// The links other apps can open droplet with, island above all:
//
//   prahaar-droplet://open                   the panel
//   prahaar-droplet://settings?x=100&y=200   the settings window, its top left there
//
// Any website can call them too. So there are only these two, neither changes a
// setting or runs anything else, and whatever is not exactly this is ignored.
// docs/ISLAND-LINK.md is the spec.

const SCHEME = 'prahaar-droplet';
const LINK = /^prahaar-droplet:(?:\/\/)?(open|settings)\/?(?:\?x=(-?\d{1,5})&y=(-?\d{1,5}))?$/i;

function parse(url) {
  const m = typeof url === 'string' && url.length < 100 ? LINK.exec(url) : null;
  if (!m) return null;
  const what = m[1].toLowerCase();
  if (what === 'open') return m[2] === undefined ? { what } : null;
  return m[2] === undefined ? { what } : { what, x: Number(m[2]), y: Number(m[3]) };
}

// Windows starts `droplet.exe -- <link>`. Undefined: no link among the
// arguments; null: there is one, but not a valid one, so do nothing.
function fromArgs(argv) {
  const url = argv.find((a) => String(a).toLowerCase().startsWith(`${SCHEME}:`));
  return url === undefined ? undefined : parse(url);
}

// Where a window of w x h goes for a top left corner of x, y. The top edge stays
// there: what does not fit below it makes the window shorter (the page scrolls),
// `margin` above the end of the work area. Only when next to nothing would be
// left does it move up.
const MIN_HEIGHT = 240;
function placeAt(work, { x, y }, w, h, margin = 0) {
  const end = work.y + work.height - margin;
  const top = Math.max(work.y, Math.min(y, end - Math.min(h, MIN_HEIGHT)));
  return { x: Math.max(work.x, Math.min(x, work.x + work.width - w)), y: top, width: w, height: Math.min(h, end - top) };
}

module.exports = { SCHEME, parse, fromArgs, placeAt };
