// The note. While the drop spreads and gathers, its background is drawn by the
// drop's window underneath; in between this one draws the same shape itself.
//
// Every change of the text goes to main at once, which saves it (files.js).

(() => {
  const { on, send } = window.dragnote;
  const { Maths, Options } = window;
  const PAD = 44, RADIUS = 28; // as in place.js, note.css and stage.js
  const $ = (id) => document.getElementById(id);
  const TABS = ['rough', 'important'];
  const note = $('note');
  const glass = new window.Glass($('glass'));
  let own = false; // this window draws the background

  function draw() {
    if (!own) { glass.clear(); return; }
    glass.draw({
      body: { x: PAD, y: PAD, w: innerWidth - PAD * 2, h: innerHeight - PAD * 2, r: RADIUS },
      mw: 0, mh: 0, splash: [], goo: false, glint: 0, size: 1, alpha: 1,
    });
  }
  const painted = (name) => requestAnimationFrame(() => requestAnimationFrame(() => send(name)));

  // ---- the text

  const pages = {};
  let tab = TABS[0];
  for (const name of TABS) {
    const mirror = document.createElement('div'), area = document.createElement('textarea');
    mirror.className = 'mirror';
    mirror.setAttribute('aria-hidden', 'true');
    area.spellcheck = false; // nothing of a note goes to a spelling service
    area.setAttribute('aria-label', name === 'rough' ? 'Rough note' : 'Important note');
    $('page-' + name).append(mirror, area);
    pages[name] = { el: $('page-' + name), mirror, area, undo: false, unreadable: false };
    area.addEventListener('input', () => { send('text', { tab: name, text: area.value }); calm(); lines(name); buttons(); });
  }

  // The unseen copy: it gives the field its height, and each sum its result.
  // Text goes in as text, never as HTML.
  function lines(name) {
    const { mirror, area } = pages[name];
    const text = area.value, parts = [];
    let from = 0;
    if (text.length < 200000 && text.includes('=')) {
      for (let at = 0; at <= text.length;) {
        let end = text.indexOf('\n', at);
        if (end < 0) end = text.length;
        const sum = Maths.result(text.slice(at, end));
        if (sum) {
          const spot = document.createElement('i'), shown = document.createElement('b');
          shown.textContent = sum;
          spot.append(shown); // takes no room, so both texts still wrap alike
          parts.push(text.slice(from, end), spot);
          from = end;
        }
        at = end + 1;
      }
    }
    mirror.replaceChildren(...parts, text.slice(from) + '\u200b'); // the last empty line counts too
    fitResults(mirror);
  }
  // No room after the "=": the result goes to the end of the line below it.
  function fitResults(mirror) {
    const all = [...mirror.querySelectorAll('b')];
    for (const b of all) b.style.translate = '';
    const right = mirror.getBoundingClientRect().right;
    const over = all.map((b) => b.getBoundingClientRect().right - right);
    over.forEach((o, i) => { if (o > 0) all[i].style.translate = `${-o}px 1.15em`; });
  }

  // As if typed, so Ctrl+Z in the field still works.
  function replace(name, text) {
    const { area } = pages[name];
    if (area.value === text) return;
    area.focus();
    area.select();
    document.execCommand(text ? 'insertText' : 'delete', false, text);
    if (area.value !== text) area.value = text;
  }

  function show(name, focus = true) {
    tab = name;
    for (const t of TABS) {
      $('tab-' + t).setAttribute('aria-selected', String(t === name));
      $('tab-' + t).tabIndex = t === name ? 0 : -1;
      pages[t].el.hidden = t !== name;
    }
    calm();
    lines(name);
    buttons();
    if (focus) pages[name].area.focus();
  }
  function pick(name) {
    if (name !== tab) { show(name); send('tab', name); } else pages[name].area.focus();
  }
  for (const t of TABS) $('tab-' + t).addEventListener('click', () => pick(t));

  // ---- Clear, twice, and Undo

  let sure = 0, saving = true;
  function calm() { clearTimeout(sure); sure = 0; $('clear').classList.remove('sure'); $('clear').textContent = 'Clear'; }
  function buttons() {
    const p = pages[tab];
    $('clear').hidden = p.unreadable || !p.area.value;
    $('undo').hidden = !p.undo;
    $('status').textContent = p.unreadable ? 'This file can’t be read' : saving ? '' : 'Not saved yet';
  }
  $('clear').addEventListener('click', () => {
    if (sure) { calm(); send('clear', tab); return; }
    $('clear').textContent = 'Clear all?';
    $('clear').classList.add('sure');
    sure = setTimeout(calm, 3000);
  });
  $('undo').addEventListener('click', () => { calm(); send('undo', tab); });
  // Main's answer: what the note says now.
  on('note', ({ tab: name, text, undo }) => {
    pages[name].undo = undo;
    if (name === tab) replace(name, text); else pages[name].area.value = text;
    lines(name);
    buttons();
    if (name === tab) pages[name].area.focus();
  });
  on('saved', (ok) => { saving = ok; buttons(); });

  // ---- pin, move and size. Main moves the window; it knows where the cursor is.

  const pin = (yes) => { $('pin').setAttribute('aria-pressed', String(yes)); };
  $('pin').addEventListener('click', () => { const yes = $('pin').getAttribute('aria-pressed') !== 'true'; pin(yes); send('pin', yes); pages[tab].area.focus(); });

  function handle(el, what) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault(); // the text keeps the focus
      el.setPointerCapture(e.pointerId);
      send('grab', what);
    });
    el.addEventListener('lostpointercapture', () => send('grab', ''));
  }
  handle($('top'), 'move');
  for (const el of document.querySelectorAll('.edge')) handle(el, el.dataset.edge);
  on('moved', (b) => { if (glass.info) { glass.info.window = b; glass._blur(); } });

  // ---- the keyboard

  function lost(yes) {
    $('lost').hidden = !yes;
    note.classList.toggle('lost', yes);
    fitResults(pages[tab].mirror);
  }
  $('lost').addEventListener('click', () => { pages[tab].area.focus(); send('keyboard'); });

  // ---- from main

  on('look', (l) => {
    document.body.classList.toggle('light', !l.dark);
    const a = Options.accent(l.accent, l.dark, l.windowsAccent);
    document.body.style.setProperty('--accent', a.color);
    document.body.style.setProperty('--on-accent', a.on);
    glass.setConfig({ dark: l.dark, glass: l.glass, transparency: l.transparency });
  });
  on('capture', (info) => glass.start(info));
  // Before the note is seen: from the answer on, keys can come.
  on('load', (d) => {
    own = false;
    draw();
    note.classList.remove('hiding');
    pin(false);
    lost(false);
    saving = d.saved;
    for (const t of TABS) {
      const p = pages[t], { text, undo, unreadable } = d.notes[t];
      p.undo = undo;
      p.unreadable = p.area.readOnly = unreadable;
      if (p.area.value !== text) p.area.value = text;
      p.area.setSelectionRange(text.length, text.length); // write on at the end
    }
    show(d.tab);
    for (const t of TABS) pages[t].el.scrollTop = pages[t].el.scrollHeight;
    send('loaded');
  });
  on('show', () => note.classList.add('shown'));
  on('keyboard', (yes) => lost(!yes));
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
    calm();
    note.classList.add('hiding');
    note.classList.remove('shown');
  });
  addEventListener('resize', () => { draw(); fitResults(pages[tab].mirror); });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); send('close'); }
    if (e.key === 'Tab' && e.ctrlKey) { e.preventDefault(); pick(tab === 'rough' ? 'important' : 'rough'); }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target.role === 'tab') { const to = tab === 'rough' ? 'important' : 'rough'; pick(to); $('tab-' + to).focus(); }
  });

  send('note-ready');
})();
