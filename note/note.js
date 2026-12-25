// The note. While the drop spreads and gathers, its background is drawn by the
// drop's window underneath; in between this one draws the same shape itself.
//
// Every change of the text goes to main at once, which saves it (files.js).

(() => {
  const { on, send } = window.dragnote;
  const { Maths, Boxes, Steps, Options } = window;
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
    pages[name] = { el: $('page-' + name), mirror, area, history: new Steps(), undo: false, unreadable: false };
    area.addEventListener('input', (e) => changed(name, !e.isComposing));
    area.addEventListener('compositionend', () => changed(name)); // a word from an input method is one step
    area.addEventListener('beforeinput', (e) => {
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') { e.preventDefault(); back(name, e.inputType === 'historyRedo'); }
    });
    area.addEventListener('keydown', (e) => {
      const key = e.key.toLowerCase();
      if (!e.ctrlKey || e.altKey || e.metaKey || e.isComposing || (key !== 'z' && key !== 'y')) return;
      e.preventDefault();
      back(name, key === 'y' || e.shiftKey);
    });
  }
  // Ctrl+Z, or Ctrl+Y and Ctrl+Shift+Z.
  function back(name, forward) {
    const { area, history } = pages[name];
    const to = !area.readOnly && (forward ? history.redo() : history.undo());
    if (!to) return;
    area.value = to.text;
    area.setSelectionRange(to.cursor, to.cursor);
    changed(name);
  }
  function changed(name, step = true) {
    const { area, history } = pages[name], text = area.value;
    if (step) history.record(text, area.selectionEnd, performance.now());
    send('text', { tab: name, text: name === 'important' ? Boxes.toFile(text) : text });
    calm();
    lines(name);
    if (name === tab) follow();
    buttons();
  }

  // The cursor stays in view while writing. The field itself can't do it: it only
  // grows once its copy has the new text. So the copy says where the cursor is.
  function follow() {
    const { mirror, area, el } = pages[tab];
    const walk = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.localName === 'b' ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    let left = area.selectionEnd, node = walk.nextNode();
    while (node && left >= node.length) { left -= node.length; node = walk.nextNode(); }
    if (!node) return;
    const range = document.createRange();
    range.setStart(node, left);
    range.setEnd(node, left + 1);
    const at = range.getBoundingClientRect(), page = el.getBoundingClientRect();
    area.scrollTop = 0;
    if (at.bottom + 8 > page.bottom) el.scrollTop += at.bottom + 8 - page.bottom;
    else if (at.top - 4 < page.top) el.scrollTop += at.top - 4 - page.top;
  }

  // The unseen copy: it gives the field its height, and each sum its result.
  // Text goes in as text, never as HTML.
  function lines(name) {
    const { mirror, area } = pages[name];
    if (name === 'important') { boxes(mirror, area.value); return; }
    const text = area.value, parts = [];
    let from = 0;
    if (text.length < 200000 && text.includes('=')) {
      const all = text.split('\n'), sums = Maths.results(all);
      let at = 0;
      for (const [i, line] of all.entries()) {
        const end = at + line.length, sum = sums[i];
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

  // Important: the same, but this text is the one that is seen.
  function boxes(mirror, text) {
    const parts = [], all = text.split('\n');
    for (const [i, line] of all.entries()) {
      const box = Boxes.find(line), end = i < all.length - 1 ? '\n' : '';
      if (!box) { parts.push(line + end); continue; }
      const row = document.createElement('span'), spot = document.createElement('i');
      spot.className = 'box';
      spot.textContent = line[box.at];
      if (box.on) { row.className = 'done'; spot.append($('tick').content.cloneNode(true)); }
      row.append(line.slice(0, box.at), spot, line.slice(box.at + 1) + end);
      parts.push(row);
    }
    mirror.replaceChildren(...parts, '\u200b');
  }

  // Part of the text, as if typed. The field has the focus.
  function put(area, from, to, text) {
    area.setSelectionRange(from, to);
    if (!document.execCommand(text ? 'insertText' : 'delete', false, text)) { area.setRangeText(text, from, to, 'end'); changed(tab); }
  }

  // Checkboxes while typing: "[] " makes one, Enter goes on with the next, Enter
  // or Backspace on an empty one ends the list.
  const important = pages.important.area;
  important.addEventListener('beforeinput', (e) => {
    const text = important.value, from = important.selectionStart, to = important.selectionEnd;
    if (e.isComposing || important.readOnly) return;
    const start = text.lastIndexOf('\n', from - 1) + 1, head = text.slice(start, from);
    let end = text.indexOf('\n', to);
    if (end < 0) end = text.length;
    if (e.inputType === 'insertText' && e.data === ' ') {
      const box = Boxes.space(head);
      if (box) { e.preventDefault(); put(important, start, to, box); }
    } else if (e.inputType === 'insertLineBreak') {
      const next = Boxes.enter(head, text.slice(to, end));
      if (next === null) return;
      e.preventDefault();
      if (next) put(important, from, to, next); else put(important, start, end, '');
    } else if (e.inputType === 'deleteContentBackward' && from === to && /^[ \t]*[☐☑] $/.test(head)) {
      e.preventDefault();
      put(important, from - 2, from, '');
    }
  });
  important.addEventListener('paste', (e) => {
    const from = important.selectionStart, start = important.value.lastIndexOf('\n', from - 1) + 1, head = important.value.slice(start, from);
    const pasted = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    // Its first line counts only where a line starts.
    const text = head.trim() ? Boxes.fromFile('.' + pasted).slice(1) : Boxes.fromFile(pasted);
    if (text === pasted || important.readOnly) return; // no boxes in it: as always
    e.preventDefault();
    put(important, from, important.selectionEnd, text);
  });

  // What can be clicked lies under the field, right where it is seen.
  const under = (e) => document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.closest('.mirror') && (el.localName === 'b' || el.className === 'box'));
  for (const name of TABS) {
    const { mirror, area } = pages[name];
    area.addEventListener('mousemove', (e) => area.classList.toggle('over', !e.buttons && !!under(e)));
    area.addEventListener('mousedown', (e) => {
      const el = e.button === 0 && under(e);
      if (!el) return;
      e.preventDefault(); // the cursor stays where it was
      if (document.activeElement !== area) area.focus();
      if (el.localName === 'b') { send('copy', el.textContent); say('Copied'); return; }
      if (area.readOnly) return;
      // The nth box is the nth line that has one.
      let nth = [...mirror.querySelectorAll('.box')].indexOf(el), at = 0;
      for (const line of area.value.split('\n')) {
        const box = Boxes.find(line);
        if (box && nth-- === 0) {
          const { selectionStart: a, selectionEnd: b } = area, top = pages[name].el.scrollTop;
          put(area, at + box.at, at + box.at + 1, box.on ? Boxes.OFF : Boxes.ON);
          area.setSelectionRange(a, b);
          pages[name].el.scrollTop = top;
          return;
        }
        at += line.length + 1;
      }
    });
  }

  // Copied text, from the hotkey while the note is open. Whatever the user is
  // doing here goes on: same cursor, same place, same tab.
  on('add', (more) => {
    const { area, unreadable, el } = pages.rough;
    if (unreadable) { send('added', false); return; }
    const { selectionStart: a, selectionEnd: b, value } = area, top = el.scrollTop;
    const text = (value && !value.endsWith('\n') ? '\n' : '') + more;
    if (tab === 'rough' && document.activeElement === area) put(area, value.length, value.length, text);
    else { area.setRangeText(text, value.length, value.length); changed('rough'); }
    area.setSelectionRange(a, b);
    el.scrollTop = top;
    send('added', area.value === value + text);
  });

  // As if typed, so Ctrl+Z takes it back.
  function replace(name, text) {
    const { area } = pages[name];
    if (area.value === text) return;
    area.focus();
    area.select();
    document.execCommand(text ? 'insertText' : 'delete', false, text);
    if (area.value !== text) { area.value = text; changed(name); }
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

  let sure = 0, saving = true, said = 0;
  function say(text) { // for a moment
    clearTimeout(said);
    $('status').textContent = text;
    said = setTimeout(() => { said = 0; buttons(); }, 1200);
  }
  function calm() { clearTimeout(sure); sure = 0; $('clear').classList.remove('sure'); $('clear').textContent = 'Clear'; }
  function buttons() {
    const p = pages[tab];
    $('clear').hidden = tab !== 'rough' || p.unreadable || !p.area.value;
    $('undo').hidden = tab !== 'rough' || !p.undo;
    if (!said) $('status').textContent = p.unreadable ? 'This file can’t be read' : saving ? '' : 'Not saved yet';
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
    if (name === tab) replace(name, text); else { pages[name].area.value = text; pages[name].history.load(text); }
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
      const p = pages[t], { undo, unreadable } = d.notes[t];
      const text = t === 'important' ? Boxes.fromFile(d.notes[t].text) : d.notes[t].text;
      p.undo = undo;
      p.unreadable = p.area.readOnly = unreadable;
      if (p.area.value !== text) p.area.value = text;
      p.history.load(text);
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
