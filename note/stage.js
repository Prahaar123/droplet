// The drop's window. It only draws: every click goes through it. The mouse comes
// from the corner windows, which this page opens (one per screen) and listens to
// itself, so a press is known here without a message in between. It is a small square in the corner; main makes it as big as
// the screen only while the drop moves. Both have the same top left corner, so
// nothing on it jumps.

(() => {
  const { on, send } = window.dragnote;
  const START = 6; // px the cursor has to move before it is a drag, not a click
  const canvas = document.getElementById('glass');
  const { Bulge } = window;
  const glass = new window.Glass(canvas);
  const pull = new window.Pull(document.body, {
    radius: 28,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    onFrame: paint,
    onReveal: () => send('reveal'),
  });
  let press = null;                 // { x, y, moved, body } while the button is down
  let screen = { w: 80, h: 80 };    // how big the window is, or is about to be

  const SMALL = { x: 0, y: 0, w: 80, h: 80 };
  setBox(SMALL);

  function setBox(b) {
    glass.setBox(b);
    canvas.style.width = b.w + 'px';
    canvas.style.height = b.h + 'px';
    canvas.style.transform = `translate(${b.x}px, ${b.y}px)`;
  }

  // The canvas goes where the water is, and only ever gets bigger while it moves:
  // the goo filter over a whole screen would be slow. Steps of 8 are whole pixels
  // at every scale Windows offers.
  function paint(d) {
    const s = d.shapes();
    if (!s) { glass.clear(); return; }
    if (d.phase !== 'hint' && d.phase !== 'drip') {
      const pad = 44;
      let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
      const add = (x, y, X, Y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y); };
      if (s.body) add(s.body.x, s.body.y, s.body.x + s.body.w, s.body.y + s.body.h);
      if (s.mh > 0.2) add(0, 0, s.mw, s.mw);
      for (const c of s.splash) add(c.x - c.r, c.y - c.r, c.x + c.r, c.y + c.r);
      if (x1 > 0) {
        const x = Math.max(0, Math.floor((x0 - pad) / 8) * 8), y = Math.max(0, Math.floor((y0 - pad) / 8) * 8);
        const b = glass.box, size = (need, have) => Math.max(have, Math.ceil(need / 128) * 128);
        setBox({ x, y, w: size(x1 + pad - x, b.w), h: size(y1 + pad - y, b.h) });
      }
    }
    glass.draw(s);
  }

  // Nothing left to draw: the big canvases go too.
  function rest() {
    glass.clear();
    glass.rest();
    setBox(SMALL);
    send('idle');
  }

  const inScreen = (e) => [Math.max(0, Math.min(screen.w, e.clientX)), Math.max(0, Math.min(screen.h, e.clientY))];

  const arm = (id) => { if (!pull.armed) { pull.arm(true); if (pull.armed) send('arm', id); } };

  // A window for the corner of one screen. Main cuts it to 6 px, or to the bulge
  // while that is armed. Its top left corner is the screen's, like this one's.
  function openCorner(id) {
    const w = window.open('about:blank', `corner-${id}`);
    if (!w) return;
    const { body, documentElement: html } = w.document;
    html.style.cssText = 'height: 100%';
    // Not quite transparent, or Windows could let the press through.
    body.style.cssText = 'margin: 0; height: 100%; background: rgba(0, 0, 0, 0.01); touch-action: none; user-select: none';
    // Touching the corner arms it here and now, not when main next looks.
    body.addEventListener('pointermove', (e) => {
      if (!press) { if (!e.buttons && Bulge.touches(e.clientX, e.clientY)) arm(id); return; }
      if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < START) return;
      press.moved = true;
      pull.pull(...inScreen(e));
    });
    body.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || press) return;
      if (Bulge.touches(e.clientX, e.clientY)) arm(id); // so fast that no move came first
      if (!pull.armed) return;
      body.setPointerCapture(e.pointerId); // the drag goes on outside, however fast
      press = { x: e.clientX, y: e.clientY, moved: false };
      send('press');
    });
    body.addEventListener('pointerup', (e) => {
      if (!press || !press.moved) return;
      const [x, y] = inScreen(e);
      if (window.Pull.short(x, y, press.x, press.y)) return; // lostpointercapture follows
      press = null;
      send('drop', { x, y });
    });
    // Let go too early, a plain click, or Windows took the mouse away.
    body.addEventListener('lostpointercapture', cancel);
  }

  function cancel() {
    if (!press) return;
    const { moved } = press;
    press = null;
    if (!moved) { send('click'); return; } // nothing happened: the bulge stays as it is
    send('cancel'); // at once: the corner must not hold the mouse
    pull.back().then(rest);
  }
  on('cancel', cancel); // Esc
  on('corners', (ids) => ids.forEach(openCorner));
  on('arm', (yes) => pull.arm(yes));

  on('look', (l) => glass.setConfig(l));
  on('capture', (info) => glass.start(info));
  on('hint', (level) => pull.hint(level));
  on('drip', () => pull.drip());
  on('size', (s) => { screen = s; });
  on('spread', (rect) => pull.spread(rect).then(() => { if (pull.phase === 'open') send('spread'); }));
  // The note's window has drawn itself: this one can go.
  on('clear', () => { if (pull.phase === 'open') { pull.phase = 'closed'; rest(); } });
  on('hold', (rect) => {
    pull.hold(rect);
    requestAnimationFrame(() => requestAnimationFrame(() => send('held')));
  });
  on('close', () => pull.close().then(rest));

  send('stage-ready');
})();
