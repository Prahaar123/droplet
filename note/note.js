// The note. While the drop spreads and gathers, its background is drawn by the
// drop's window underneath; in between this one draws the same shape itself.

(() => {
  const { on, send } = window.dragnote;
  const PAD = 44, RADIUS = 28; // as in place.js, note.css and stage.js
  const note = document.getElementById('note');
  const glass = new window.Glass(document.getElementById('glass'));
  let own = false; // this window draws the background

  function draw() {
    if (!own) { glass.clear(); return; }
    glass.draw({
      body: { x: PAD, y: PAD, w: innerWidth - PAD * 2, h: innerHeight - PAD * 2, r: RADIUS },
      mw: 0, mh: 0, splash: [], goo: false, glint: 0, size: 1, alpha: 1,
    });
  }
  const painted = (name) => requestAnimationFrame(() => requestAnimationFrame(() => send(name)));

  on('look', (l) => {
    document.body.classList.toggle('light', !l.dark);
    glass.setConfig(l);
  });
  on('capture', (info) => glass.start(info));
  on('show', () => {
    own = false;
    draw();
    note.classList.remove('hiding');
    note.classList.add('shown');
    note.focus();
  });
  on('own', () => {
    own = true;
    draw();
    // Glass fades in over 180 ms once its first picture is there: only then is it the same as below.
    const ready = () => !glass.cfg.glass || (glass.readyAt && performance.now() - glass.readyAt > 200);
    const until = performance.now() + 600;
    const wait = () => (ready() || performance.now() > until ? painted('painted') : requestAnimationFrame(wait));
    wait();
  });
  on('hide', () => {
    own = false;
    draw();
    glass.rest();
    note.classList.add('hiding');
    note.classList.remove('shown');
  });
  addEventListener('resize', draw);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); send('close'); } });

  send('note-ready');
})();
