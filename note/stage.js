// The drop's window. It is a small square in the corner; main makes it as big as
// the screen only while the drop moves. Both have the same top left corner, so
// nothing on it jumps.

(() => {
  const { on, send } = window.dragnote;
  const START = 6; // px the cursor has to move before it is a drag, not a click
  const canvas = document.getElementById('glass');
  const corner = document.getElementById('corner');
  const glass = new window.Glass(canvas);
  const pull = new window.Pull(document.body, {
    radius: 28,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    onFrame: paint,
    onReveal: () => send('reveal'),
  });
  let press = null;                 // { x, y, moved } while the button is down
  let screen = { w: 64, h: 64 };    // how big the window is, or is about to be

  const SMALL = { x: 0, y: 0, w: 64, h: 64 };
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
    if (d.phase !== 'hint') {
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

  corner.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || press || (pull.phase !== 'hint' && pull.phase !== 'closed')) return;
    corner.setPointerCapture(e.pointerId); // the drag goes on outside, however fast
    press = { x: e.clientX, y: e.clientY, moved: false };
    send('press');
  });
  corner.addEventListener('pointermove', (e) => {
    if (!press) return;
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < START) return;
    press.moved = true;
    pull.pull(...inScreen(e));
  });
  corner.addEventListener('pointerup', (e) => {
    if (!press || !press.moved) return;
    const [x, y] = inScreen(e);
    if (window.Pull.short(x, y)) return; // lostpointercapture follows
    press = null;
    send('drop', { x, y });
  });
  // Let go too early, a plain click, or Windows took the mouse away.
  corner.addEventListener('lostpointercapture', cancel);
  function cancel() {
    if (!press) return;
    press = null;
    send('cancel'); // at once: the big window must not hold the mouse
    pull.back().then(rest);
  }
  on('cancel', cancel); // Esc

  on('look', (l) => glass.setConfig(l));
  on('capture', (info) => glass.start(info));
  on('hint', (level) => pull.hint(level));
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
