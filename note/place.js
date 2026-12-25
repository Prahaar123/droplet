// Where Dragnote's corner and note are. Plain numbers in, plain numbers out.

const CORNER = 6;    // px: a press in here starts a drag. Everything outside it belongs to the app below
const HINT = 40;     // the bulge starts to show this far away
const NEAR = 150;    // and from here on the helper is asked about fullscreen
const MARGIN = 12;   // between the note and the edges of the work area
const PAD = 44;      // room for the shadow around the note, in its window
const GRIP = 22;     // the drop holds the note this far below its top edge
const IDLE = 64;     // the window when nothing happens: the corner and its bulge
const SIZE = { w: 340, h: 380 };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));

// How far a point is into the corner of a screen: over 0 shows the bulge.
function corner(p, bounds) {
  const x = p.x - bounds.x, y = p.y - bounds.y;
  if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return { near: false, on: false, level: 0 };
  const far = Math.hypot(Math.max(0, x - CORNER), Math.max(0, y - CORNER));
  return { near: far < NEAR, on: x < CORNER && y < CORNER, level: far < HINT ? Math.round((1 - far / HINT) * 50) / 50 : 0 };
}

// A note of this size inside the work area, as near to x, y as it fits.
function fit(work, x, y, size) {
  const w = Math.min(size.w, work.width - MARGIN * 2), h = Math.min(size.h, work.height - MARGIN * 2);
  return {
    x: Math.round(clamp(x, work.x + MARGIN, work.x + work.width - MARGIN - w)),
    y: Math.round(clamp(y, work.y + MARGIN, work.y + work.height - MARGIN - h)),
    w: Math.round(w), h: Math.round(h),
  };
}

// Let go at p: the note hangs from the drop by the middle of its top edge.
const dropped = (work, p, size) => fit(work, p.x - size.w / 2, p.y - GRIP, size);

// All of the screen but one row, or Windows takes the window for a fullscreen
// app and island and the taskbar make way for it.
const stage = (b) => ({ x: b.x, y: b.y, width: b.width, height: b.height - 1 });
const idle = (b) => ({ x: b.x, y: b.y, width: IDLE, height: IDLE });
const around = (r) => ({ x: r.x - PAD, y: r.y - PAD, width: r.w + PAD * 2, height: r.h + PAD * 2 });

module.exports = { CORNER, PAD, SIZE, corner, fit, dropped, stage, idle, around };
