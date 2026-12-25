// The settings page: shows what main sends, sends back every change at once.

(() => {
  const $ = (id) => document.getElementById(id);
  const { BUTTONS, buttonKeys, ACCENTS, accent } = window.Options;
  const api = window.settings;
  let p = null;         // the last payload
  let recording = '';   // the hotkey that is waiting for new keys
  let refused = {};     // { id, text }: the last keys main could not take

  // Natural height of the page, so main can size the window to it.
  const reportSize = () => api.resize($('scroll').scrollHeight);

  const SWITCHES = ['hotkey', 'trayClick', 'winA', 'note', 'noteDrag', 'noteHotkey', 'noteSave', 'noteHidden'];
  const setSwitch = (id, on) => { $(id).classList.toggle('on', on); $(id).setAttribute('aria-checked', String(on)); };

  function render(next) {
    p = next;
    const v = p.values;
    const a = accent(v.accent, p.dark, p.windowsAccent);
    document.documentElement.style.setProperty('--accent-ui', a.color);
    document.documentElement.style.setProperty('--on-accent', a.on);
    for (const seg of document.querySelectorAll('.seg[data-seg]')) {
      for (const b of seg.children) {
        const on = b.dataset.value === v[seg.dataset.seg];
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
    }
    $('lookNote').hidden = p.windowsTransparency;
    $('transRow').classList.toggle('disabled', v.look !== 'glass' || !p.windowsTransparency);
    $('transparency').disabled = v.look !== 'glass' || !p.windowsTransparency;
    if (document.activeElement !== $('transparency') || Number($('transparency').value) === v.transparency) $('transparency').value = v.transparency;
    paintSlider();
    for (const b of $('accent').children) {
      b.style.setProperty('--c', accent(b.dataset.value, p.dark, p.windowsAccent).color);
      b.style.color = accent(b.dataset.value, p.dark, p.windowsAccent).on;
      b.setAttribute('aria-pressed', String(b.dataset.value === v.accent));
    }
    if (p.island) tab('cc'); // installed in the meantime
    renderSlots();
    $('position').value = v.position;
    renderKeys();
    for (const id of SWITCHES) setSwitch(id, v[id]);
    $('noteMore').hidden = !v.note;
    setSwitch('hotZone', p.hotZone);
    setSwitch('startup', p.startWithWindows);
    setSwitch('updates', v.updates);
    $('updatesRow').hidden = p.store;
    $('news').hidden = !p.newVersion;
    $('newsText').textContent = `Version ${p.newVersion} is available`;
    $('version').textContent = `v${p.version}`;
    reportSize();
  }

  // ---- tabs

  function tab(name) {
    for (const t of ['cc', 'island']) {
      $('page-' + t).hidden = t !== name;
      $('tab-' + t).classList.toggle('on', t === name);
      $('tab-' + t).setAttribute('aria-selected', String(t === name));
    }
  }
  tab('cc');
  $('tab-cc').addEventListener('click', () => { tab('cc'); reportSize(); });
  $('tab-island').addEventListener('click', () => {
    if (p.island) api.action('island'); // its own settings, in this window's place
    else { tab('island'); reportSize(); }
  });
  $('install').addEventListener('click', () => api.action('install'));

  // ---- on and off

  const askOff = (on) => { if ($('offAsk').hidden === on) { $('offAsk').hidden = !on; setSwitch('power', !on); reportSize(); } };
  $('power').addEventListener('click', () => askOff($('offAsk').hidden));
  $('offNo').addEventListener('click', () => askOff(false));
  $('offYes').addEventListener('click', () => api.action('off'));

  // ---- look

  function paintSlider() {
    $('transparency').style.setProperty('--pct', $('transparency').value + '%');
    $('transValue').textContent = $('transparency').value + '%';
  }
  $('transparency').addEventListener('input', () => { paintSlider(); api.set({ transparency: Number($('transparency').value) }); });
  for (const seg of document.querySelectorAll('.seg[data-seg]')) {
    seg.addEventListener('click', (e) => { if (e.target.dataset.value) api.set({ [seg.dataset.seg]: e.target.dataset.value }); });
  }
  for (const [key, { name }] of Object.entries(ACCENTS)) {
    const b = document.createElement('button');
    b.dataset.value = key;
    b.title = name;
    b.setAttribute('aria-label', name);
    if (key === 'windows') { b.className = 'win'; b.innerHTML = '<svg viewBox="0 0 10 10"><path d="M0 0h4.600v4.600H0zm5.400 0H10v4.600H5.400zM0 5.400h4.600V10H0zm5.400 0H10V10H5.400z"/></svg>'; }
    b.addEventListener('click', () => api.set({ accent: key }));
    $('accent').appendChild(b);
  }

  // ---- buttons: drag one onto another, or click one and then the other

  let picked = null;
  let shown = '';
  const order = () => [...p.values.buttons, ...buttonKeys(p.store).filter((b) => !p.values.buttons.includes(b))];

  function renderSlots() {
    const list = order();
    if (list.join() === shown) return;
    const focused = document.activeElement && document.activeElement.dataset.slot;
    shown = list.join();
    picked = null;
    $('slots').replaceChildren(...list.map((key, i) => {
      const b = document.createElement('button');
      b.className = 'slot' + (i > 3 ? ' out' : '');
      b.dataset.slot = key;
      b.setAttribute('aria-label', `${BUTTONS[key].name}, ${i > 3 ? 'not shown' : `button ${i + 1}`}`);
      b.innerHTML = `<i>${BUTTONS[key].icon}</i><span>${BUTTONS[key].name}</span>`;
      return b;
    }));
    const rule = document.createElement('div');
    rule.className = 'rule';
    $('slots').insertBefore(rule, $('slots').children[4]);
    if (focused) $('slots').querySelector(`[data-slot="${focused}"]`).focus({ preventScroll: true });
  }

  function pick(key) {
    picked = key;
    for (const b of $('slots').querySelectorAll('.slot')) {
      b.classList.toggle('picked', b.dataset.slot === key);
      b.setAttribute('aria-pressed', String(b.dataset.slot === key));
    }
  }

  function swap(a, b) {
    pick(null);
    if (!a || !b || a === b) return;
    const list = order(), i = list.indexOf(a), j = list.indexOf(b);
    [list[i], list[j]] = [list[j], list[i]];
    if (Math.min(i, j) < 4) api.set({ buttons: list.slice(0, 4) });
  }

  let drag = null;
  const slotAt = (e) => { const s = document.elementFromPoint(e.clientX, e.clientY); return s && s.closest('.slot'); };
  $('slots').addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.slot');
    if (el && e.button === 0) { drag = { el, x: e.clientX, y: e.clientY, moved: false }; $('slots').setPointerCapture(e.pointerId); }
  });
  $('slots').addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    drag.el.classList.add('dragging');
    drag.el.style.translate = `${dx}px ${dy}px`;
    const over = slotAt(e);
    for (const b of $('slots').querySelectorAll('.slot')) b.classList.toggle('over', b === over && b !== drag.el);
  });
  $('slots').addEventListener('lostpointercapture', () => drop(null));
  $('slots').addEventListener('pointerup', (e) => drop(e));
  function drop(e) {
    if (!drag) return;
    const { el, moved } = drag;
    const to = e && moved ? slotAt(e) : null;
    drag = null;
    el.classList.remove('dragging');
    el.style.translate = '';
    for (const b of $('slots').querySelectorAll('.over')) b.classList.remove('over');
    if (moved) swap(el.dataset.slot, to && to.dataset.slot);
    else if (e) choose(el.dataset.slot);
  }
  const choose = (key) => (picked ? swap(picked, key) : pick(key));
  // A mouse click was handled above; this is the keyboard's.
  $('slots').addEventListener('click', (e) => { const b = e.target.closest('.slot'); if (b && e.detail === 0) choose(b.dataset.slot); });

  // ---- hotkey

  const NAMED = { 32: 'Space', 33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home', 37: 'Left', 38: 'Up', 39: 'Right', 40: 'Down', 45: 'Insert', 46: 'Delete' };
  function keyName(code) { // virtual key codes follow the keyboard layout
    if ((code >= 65 && code <= 90) || (code >= 48 && code <= 57)) return String.fromCharCode(code);
    if (code >= 112 && code <= 135) return 'F' + (code - 111);
    return NAMED[code] || '';
  }

  // The panel's and Dragnote's two: the button's id is the setting's name.
  const HOTKEYS = ['keys', 'noteKeys', 'noteSaveKeys'];
  let held = '';
  function renderKeys() {
    for (const id of HOTKEYS) {
      const rec = recording === id;
      $(id).textContent = rec ? held || 'Press keys…' : p.values[id];
      $(id).classList.toggle('rec', rec);
      let text = '';
      if (rec) text = 'Esc to cancel. If nothing happens, another app uses those keys.';
      else if (refused.id === id) text = refused.text;
      else if (p.taken[id]) text = 'Taken by another app. Choose other keys.';
      const note = $(id + 'Note');
      note.textContent = text;
      note.hidden = !text;
      note.classList.toggle('warn', !rec && !!text);
    }
  }
  // While recording main lets go of all hotkeys, or they would open something.
  function record(id) {
    if (recording === id) return;
    const was = recording;
    recording = id;
    held = '';
    if (id) refused = {};
    if (!was !== !id) api.action('record', !!id);
    renderKeys();
    reportSize();
  }
  for (const id of HOTKEYS) {
    $(id).addEventListener('click', () => record(recording === id ? '' : id));
    $(id).addEventListener('blur', () => { if (recording === id) record(''); });
  }
  addEventListener('keydown', (e) => {
    if (!recording) { if (e.key === 'Escape') { if (picked) pick(null); else api.action('hide'); } return; }
    e.preventDefault();
    if (e.key === 'Escape') return record('');
    const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
    const key = e.metaKey ? '' : keyName(e.keyCode);
    held = mods.map((m) => m + '+').join('') + key;
    renderKeys();
    if (key) api.action(recording, held); // main answers with 'keysResult' in the payload
  });
  addEventListener('keyup', () => { if (recording) { held = ''; renderKeys(); } });

  // ---- the rest

  $('position').addEventListener('change', () => api.set({ position: $('position').value }));
  for (const id of SWITCHES) $(id).addEventListener('click', () => api.set({ [id]: !p.values[id] }));
  $('hotZone').addEventListener('click', () => api.action('hotZone', !p.hotZone));
  $('startup').addEventListener('click', () => api.action('startup', !p.startWithWindows));
  $('updates').addEventListener('click', () => api.set({ updates: !p.values.updates }));
  $('notes').addEventListener('click', () => api.action('notes'));
  $('download').addEventListener('click', () => api.action('download'));
  let sure = 0;
  const calm = () => { clearTimeout(sure); sure = 0; $('reset').textContent = 'Reset to defaults'; };
  $('reset').addEventListener('click', () => {
    if (sure) { calm(); refused = {}; api.action('reset'); return; }
    $('reset').textContent = 'Reset everything?';
    sure = setTimeout(calm, 3000);
  });
  $('close').addEventListener('click', () => api.action('hide'));

  api.onUpdate((next) => {
    const r = next.keysResult;
    if (r) {
      held = '';
      if (r.ok) { refused = {}; recording = ''; }
      else if (r.why !== 'weak') { refused = { id: recording, text: `${r.keys} is ${r.why === 'ours' ? 'another hotkey of droplet' : 'taken by another app'}.` }; recording = ''; }
      p = next;
    }
    render(next);
    if (r && r.why === 'weak') { $((recording || 'keys') + 'Note').textContent = 'Use two of Ctrl, Alt and Shift with a key.'; reportSize(); }
  });
  api.onShown(() => document.body.classList.add('shown'));
  api.onHiding(() => { record(''); pick(null); calm(); askOff(false); tab('cc'); refused = {}; document.body.classList.remove('shown'); });
  api.get().then((v) => { if (v) render(v); });
  document.fonts.ready.then(() => { if (p) reportSize(); });
})();
