// The Control Center page: renders state from the helper, sends commands back,
// and runs the droplet animation on open and close. Outside Electron (no
// window.cc) it runs on a mock backend so the panel can be previewed in any
// browser.

(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const panel = $('#panel');
  const pages = $('#pages');
  const demo = !window.cc;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let closing = false;
  const cc = window.cc || makeMock();
  const { BUTTONS, accent } = window.Options;

  const ICON = {
    sun: '<svg viewBox="0 0 24 24"><path d="M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm-.9-5h1.8v3h-1.8zm0 17h1.8v3h-1.8zM2 11.1h3v1.8H2zm17 0h3v1.8h-3zM4.3 5.6l1.3-1.3 2.1 2.1-1.3 1.3zm12 12 1.3-1.3 2.1 2.1-1.3 1.3zM4.3 18.4l2.1-2.1 1.3 1.3-2.1 2.1zm12-12 2.1-2.1 1.3 1.3-2.1 2.1z"/></svg>',
    speaker: '<svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3zm12.5-.8a5 5 0 0 1 0 7.6l-1.2-1.3a3.3 3.3 0 0 0 0-5zm2.6-2.7a8.6 8.6 0 0 1 0 13l-1.2-1.3a6.8 6.8 0 0 0 0-10.4z"/></svg>',
    muted: '<svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3zm12.3.3 1.2-1.2 2.2 2.2 2.2-2.2 1.2 1.2-2.2 2.2 2.2 2.2-1.2 1.2-2.2-2.2-2.2 2.2-1.2-1.2 2.2-2.2z"/></svg>',
    bt: '<svg viewBox="0 0 24 24"><path d="M11 2h1l5.6 5.4-4.4 4.6 4.4 4.6L12 22h-1v-7.6l-4.2 4.2-1.4-1.4L10.9 12 5.4 6.8l1.4-1.4L11 9.6zm2 3v5.1l2.6-2.6zm0 8.9V19l2.6-2.5z"/></svg>',
    dots: '<svg viewBox="0 0 24 24"><path d="M5 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M12 5c5 0 9 4.5 10 7-1 2.500-5 7-10 7S3 14.500 2 12c1-2.500 5-7 10-7zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 2.200a1.800 1.800 0 1 1 0 3.600 1.800 1.800 0 0 1 0-3.600z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><path d="M7 10V8a5 5 0 0 1 10 0v2h1v11H6V10zm2 0h6V8a3 3 0 0 0-6 0z"/></svg>',
    leaf: '<svg viewBox="0 0 24 24"><path d="M20 4C10 4 5 8 5 14c0 1.2.2 2.2.7 3.1L4 19.5 5.5 21l1.9-2C14.5 21 20 16 20 4z"/></svg>',
    location: '<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7zm0 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"/></svg>',
    bars: (n) => `<svg viewBox="0 0 24 24">${[0, 1, 2, 3].map((i) =>
      `<rect x="${3 + i * 5}" y="${17 - i * 4}" width="3.4" height="${4 + i * 4}" rx="1" opacity="${i < n ? 1 : 0.25}"/>`).join('')}</svg>`,
  };
  const POWER = ['efficiency', 'balanced', 'performance'];
  const POWER_LABEL = { efficiency: 'Efficiency', balanced: 'Balanced', performance: 'Performance' };

  // island's springs (island.html, "Spring"): a damped spring sampled into a CSS
  // linear() easing, so hovers and presses move like the rest of island.
  function spring(stiffness, damping) {
    const dt = 1 / 600, samples = [0];
    let x = 0, v = 0, t = 0;
    while (t < 2) {
      v += (-stiffness * (x - 1) - damping * v) * dt;
      x += v * dt;
      t += dt;
      samples.push(x);
      if (t > 0.1 && Math.abs(x - 1) < 0.001 && Math.abs(v) < 0.01) break;
    }
    const pts = [];
    for (let i = 0; i <= 64; i++) pts.push(samples[Math.round((i / 64) * (samples.length - 1))].toFixed(4));
    pts[64] = '1';
    return `${Math.round(t * 1000)}ms linear(${pts.join(', ')})`;
  }
  document.documentElement.style.setProperty('--pop', spring(240, 21));   // its open spring
  document.documentElement.style.setProperty('--press-in', spring(560, 48)); // its close spring

  const S = {
    wifi: { on: null, current: null, networks: [], needsLocation: false, loaded: false, open: null, join: null },
    bt: { on: null, devices: [], found: [], scanning: false, scanned: false, open: null, step: null, ask: null },
    tog: { night: null, dark: null, hotspot: null, awake: false }, // null: can't be switched here
    power: null,
    display: { builtin: null, monitors: [] },
    audio: { vol: 0, mute: false, device: null, devices: [], apps: [] },
  };

  // After the user moves a control, ignore the helper's view of it for a
  // moment, so a slow echo never drags the slider back.
  const touched = {};
  const touch = (k) => { touched[k] = Date.now(); };
  const fresh = (k) => Date.now() - (touched[k] || 0) > 1200;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const fmt = (v) => (v >= 1 ? '1' : v <= 0 ? '0' : v.toFixed(3));

  // ---- bar --------------------------------------------------------------------

  // One UI's slider: a thick pill that fills from the left, its symbol inside
  // the fill. Tapping the symbol calls `onTap`; anywhere else, and from the
  // symbol once the finger moves, it sets the value. `onDrag` hears start and end.
  function makeBar({ label, icon, value = 0, every = 30, hot = false, onInput, onTap, onDrag }) {
    const el = document.createElement('div');
    el.className = 'bar';
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', label);
    el.setAttribute('aria-valuemin', 0);
    el.setAttribute('aria-valuemax', 100);
    el.innerHTML = '<span class="sym"></span><div class="fill"></div><div class="ball"></div><div class="over"><span class="sym"></span></div>';
    const syms = [...el.querySelectorAll('.sym')];
    syms.forEach((s) => setHtml(s, icon));
    let v = value;
    let drag = null; // { x: where it began, grab: cursor to fill edge, tap: still a tap }
    let timer = 0;
    let pending = false;
    const draw = () => {
      el.style.setProperty('--v', v);
      el.setAttribute('aria-valuenow', Math.round(v * 100));
      el.classList.toggle('zero', v <= 0);
      el.classList.toggle('top', hot && v >= 0.95);
    };
    const emit = () => {
      if (timer) { pending = true; return; }
      onInput(v);
      timer = setTimeout(() => { timer = 0; if (pending) { pending = false; emit(); } }, every);
    };
    // Below half a percent Windows gets 0, so nothing of the fill stays either.
    const move = (nv) => { v = nv < 0.005 ? 0 : Math.min(1, nv); draw(); emit(); };
    // The end of the fill is under the cursor, one to one, from 0 to 1.
    const follow = (e) => {
      const r = el.getBoundingClientRect();
      move((e.clientX - r.left + drag.grab) / r.width);
    };
    const begin = () => { drag.tap = false; el.classList.add('active'); if (onDrag) onDrag(true); };
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      cc.hold(true); // keep the mouse and stay open while the drag wanders outside
      const r = el.getBoundingClientRect();
      const onSym = !!onTap && e.clientX - r.left < r.height;
      drag = { x: e.clientX, grab: onSym ? r.width * v - (e.clientX - r.left) : 0, tap: onSym };
      if (!onSym) { begin(); follow(e); }
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (drag.tap && Math.abs(e.clientX - drag.x) < 5) return;
      if (drag.tap) begin();
      follow(e);
    });
    el.addEventListener('pointerup', () => { if (drag && drag.tap) { drag.tapped = true; } });
    el.addEventListener('lostpointercapture', () => {
      const d = drag;
      drag = null;
      cc.hold(false);
      if (!d) return;
      if (d.tapped) return onTap();
      if (d.tap) return;
      el.classList.remove('active');
      if (onDrag) onDrag(false);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && onTap) return onTap(true);
      const step = { ArrowRight: 0.05, ArrowUp: 0.05, ArrowLeft: -0.05, ArrowDown: -0.05, Home: -1, End: 1 }[e.key];
      if (step) { e.preventDefault(); move(v + step); }
    });
    el.addEventListener('wheel', (e) => { e.preventDefault(); move(v - Math.sign(e.deltaY) * 0.04); }, { passive: false });
    draw();
    return {
      el,
      set(nv, muted, iconHtml) {
        el.classList.toggle('muted', !!muted);
        if (iconHtml) syms.forEach((s) => setHtml(s, iconHtml));
        if (drag && !drag.tap) return;
        v = nv;
        draw();
      },
    };
  }

  // ---- Wi-Fi, Bluetooth and the round buttons ------------------------------------

  const row = ({ attrs = '', icon, name, sub = '', meta = '', on = false }) =>
    `<button class="item${on ? ' on' : ''}" ${attrs}><span class="dotico">${icon}</span><span class="grow"><span class="nm">${esc(name)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</span>${meta}</button>`;
  const dots = (attr, id) => `<button class="dots" ${attr}="${esc(id)}" aria-label="More">${ICON.dots}</button>`;

  // Lists are only rebuilt when they change, so focus and hover survive updates.
  function setHtml(el, html) {
    if (el.lastHtml !== html) { el.lastHtml = html; el.innerHTML = html; }
  }

  function setRadio(kind, on) {
    const pill = $('#p-' + kind);
    pill.classList.toggle('on', !!on);
    pill.classList.toggle('unavailable', on === null && S.wifi.loaded);
    $$(`[data-toggle="${kind}"]`).forEach((b) => {
      const sw = b.classList.contains('switch');
      b.setAttribute(sw ? 'aria-checked' : 'aria-pressed', !!on);
      b.disabled = on === null;
    });
  }

  // A list whose rows can open downwards. Rows keep their elements, so a half
  // typed password survives the list being updated around it.
  // rows: [{ key, html, more: null | { kind, build() -> element } }]
  function setRows(box, rows) {
    const map = box.rows || (box.rows = new Map());
    if (box.contains(document.activeElement) && document.activeElement.matches('input')) {
      // Moving a focused field would take its focus: keep the order meanwhile.
      const at = (r) => (map.has(r.key) ? [...box.children].indexOf(map.get(r.key).el) : 1e6);
      rows = [...rows].sort((a, b) => at(a) - at(b));
    }
    const keep = new Set(rows.map((r) => r.key));
    for (const [k, r] of map) if (!keep.has(k)) { r.el.remove(); map.delete(k); }
    rows.forEach((r, i) => {
      let e = map.get(r.key);
      if (!e) {
        const el = document.createElement('div');
        el.className = 'entry';
        el.innerHTML = '<div class="line"></div><div class="more"></div>';
        map.set(r.key, e = { el, kind: '' });
      }
      setHtml(e.el.firstChild, r.html);
      const kind = r.more ? r.more.kind : '';
      if (kind !== e.kind) {
        e.kind = kind;
        e.el.lastChild.replaceChildren(...(r.more ? [r.more.build()] : []));
        e.el.classList.toggle('open', !!r.more);
        const field = r.more && e.el.querySelector('input');
        if (field) field.focus({ preventScroll: true });
        if (r.more) e.el.scrollIntoView({ block: 'nearest' });
      }
      if (box.children[i] !== e.el) box.insertBefore(e.el, box.children[i] || null);
    });
  }
  const note = (text) => [{ key: 'note', html: `<div class="empty">${text}</div>`, more: null }];

  // Buttons below a row. `sure` ones need a second press.
  function actions(list, text) {
    const el = document.createElement('div');
    el.className = 'acts';
    if (text) el.innerHTML = `<p>${esc(text)}</p>`;
    for (const { label, run, main, sure } of list) {
      const b = document.createElement('button');
      b.className = 'act' + (main ? ' main' : '');
      b.textContent = label;
      b.addEventListener('click', () => {
        if (sure && !b.classList.contains('sure')) {
          b.classList.add('sure');
          b.textContent = sure;
          setTimeout(() => { b.classList.remove('sure'); b.textContent = label; }, 3000);
          return;
        }
        run();
      });
      el.appendChild(b);
    }
    return el;
  }

  // A field with its two buttons: a Wi-Fi password, or a Bluetooth PIN.
  function form({ label, hidden, min, max, go: goLabel, submit, cancel }) {
    const el = document.createElement('form');
    el.className = 'pw';
    el.innerHTML = `<div class="field"><input type="${hidden ? 'password' : 'text'}" placeholder="${label}" aria-label="${label}" maxlength="${max}" autocomplete="off" spellcheck="false">` +
      (hidden ? `<button type="button" class="eye" aria-label="Show password" aria-pressed="false">${ICON.eye}</button>` : '') +
      `</div><div class="acts"><button type="button" class="act">Cancel</button><button class="act main" disabled>${goLabel}</button></div>`;
    const input = el.querySelector('input'), ok = el.querySelector('.main'), eye = el.querySelector('.eye');
    input.addEventListener('input', () => { ok.disabled = input.value.length < min; });
    if (eye) {
      eye.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps the focus
      eye.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        eye.setAttribute('aria-pressed', show);
        eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      });
    }
    ok.addEventListener('mousedown', (e) => e.preventDefault());
    el.querySelector('.act').addEventListener('click', cancel);
    el.addEventListener('submit', (e) => { e.preventDefault(); if (input.value.length >= min && !input.readOnly) submit(input.value); });
    return el;
  }

  // ---- Wi-Fi

  const join = (n, key) => {
    S.wifi.join = { id: n.id, state: 'connecting' };
    renderWifi();
    const b64 = key === undefined ? '' : ' ' + btoa(String.fromCharCode(...new TextEncoder().encode(key)));
    cc.cmd(`wifi join ${n.id}${b64}`);
  };
  const openNet = (id) => { S.wifi.open = S.wifi.open && S.wifi.open.id === id.id && S.wifi.open.what === id.what ? null : id; renderWifi(); };

  function clickNet(id) {
    const w = S.wifi, n = w.networks.find((x) => x.id === id);
    if (!n || (w.join && w.join.id === id && w.join.state === 'connecting')) return;
    if (w.current && w.current.id === id) return openNet({ id, what: 'actions' });
    if (n.saved || n.kind === 'open') { w.open = null; return join(n); }
    if (n.kind === 'company') return cc.settingsLink('wifi');
    if (n.kind === 'key') return openNet({ id, what: 'password' });
  }

  const JOIN = { connecting: 'Connecting…', password: 'Wrong password', failed: 'Can’t connect' };

  function renderWifi() {
    const w = S.wifi, now = w.current;
    setRadio('wifi', w.on);
    const joining = w.join && w.join.state === 'connecting' && w.networks.find((n) => n.id === w.join.id);
    $('#wifi-sub').textContent = w.on === null ? (w.loaded ? 'Unavailable' : '…') : !w.on ? 'Off' : joining ? 'Connecting…' : now ? now.ssid : 'Not connected';
    const list = $('#wifi-list');
    if (!w.on) return setRows(list, note(w.on === null && w.loaded ? 'No Wi-Fi adapter' : 'Wi-Fi is off'));
    const rows = w.needsLocation ? [{ key: 'loc', html: row({ attrs: 'data-link="location"', icon: ICON.location, name: 'Allow location to list networks' }), more: null }] : [];
    for (const n of w.networks) {
      const on = !!now && n.id === now.id;
      const state = w.join && w.join.id === n.id ? w.join.state : null;
      const open = w.open && w.open.id === n.id ? w.open.what : null;
      let more = null;
      if (open === 'password') {
        more = { kind: 'password', build: () => form({
          label: 'Password', hidden: true, min: 5, max: 64, go: 'Connect',
          submit: (key) => join(n, key), cancel: () => { w.open = w.join = null; renderWifi(); },
        }) };
      } else if (open) {
        const forget = { label: 'Forget', sure: 'Forget it?', run: () => { w.open = null; cc.cmd(`wifi forget ${n.id}`); renderWifi(); } };
        more = { kind: 'actions' + on, build: () => actions(on ? [{ label: 'Disconnect', run: () => { w.open = null; cc.cmd('wifi leave'); renderWifi(); } }, forget] : [forget]) };
      }
      rows.push({
        key: n.id, more,
        html: row({
          attrs: `data-net="${n.id}"`, icon: ICON.bars(Math.ceil(n.signal / 25)), name: n.ssid, on,
          sub: JOIN[state] || (on ? 'Connected' : n.kind === 'company' && !n.saved ? 'Company network, opens Settings' : n.kind === 'other' && !n.saved ? 'Not supported here' : ''),
          meta: n.kind !== 'open' && !n.saved ? `<span class="meta">${ICON.lock}</span>` : '',
        }) + (n.saved && !on ? dots('data-net-more', n.id) : ''),
      });
    }
    setRows(list, rows.length ? rows : note('Looking for networks…'));
    const field = list.querySelector('.pw');
    if (field) {
      const busy = !!joining;
      field.classList.toggle('busy', busy);
      field.querySelector('input').readOnly = busy;
      field.querySelector('.main').textContent = busy ? 'Connecting…' : 'Connect';
    }
  }

  // Windows forgets networks it has not heard for a while: keep looking, but only
  // while the list is on screen, and not in the middle of a join.
  setInterval(() => {
    if (page === 'wifi' && panel.classList.contains('shown') && S.wifi.on && !(S.wifi.join && S.wifi.join.state === 'connecting')) cc.cmd('scan');
  }, 10000);

  // ---- Bluetooth

  const STEP = {
    connect: ['Connecting…', 'Can’t connect. Is it on and nearby?'],
    disconnect: ['Disconnecting…', 'Can’t disconnect'],
    remove: ['Removing…', 'Can’t remove'],
    pair: ['Pairing…', 'Couldn’t pair. Is it still in pairing mode?'],
  };
  const btDo = (op, id) => { S.bt.open = null; S.bt.step = { op, id, state: 'busy' }; renderBt(); cc.cmd(`bt ${op} ${id}`); };
  const stepText = (id) => {
    const s = S.bt.step;
    return s && s.id === id && s.state !== 'done' ? STEP[s.op][s.state === 'busy' ? 0 : 1] : '';
  };
  const busy = () => !!S.bt.step && S.bt.step.state === 'busy';

  function clickBt(id) {
    const d = S.bt.devices.find((x) => x.id === id);
    if (!d || busy()) return;
    if (d.audio && !d.connected) return btDo('connect', id);
    openBt(id);
  }
  const openBt = (id) => { S.bt.open = S.bt.open === id ? null : id; renderBt(); };

  function answer(yes, pin) {
    cc.cmd(yes ? 'bt yes' + (pin ? ' ' + pin : '') : 'bt no');
    S.bt.ask = null;
    renderBt();
  }

  function renderBt() {
    const b = S.bt;
    const connected = b.devices.filter((d) => d.connected);
    setRadio('bt', b.on);
    $('#bt-sub').textContent = b.on === null ? (S.wifi.loaded ? 'Unavailable' : '…')
      : !b.on ? 'Off' : connected.length === 1 ? connected[0].name : connected.length ? `${connected.length} connected` : 'On';
    pin();
    const list = $('#bt-list'), found = $('#found-list');
    $('#found-cap').hidden = !b.on;
    if (!b.on) {
      setRows(found, []);
      return setRows(list, note(b.on === null && S.wifi.loaded ? 'No Bluetooth adapter' : 'Bluetooth is off'));
    }
    const devs = [...b.devices].sort((x, y) => y.connected - x.connected);
    setRows(list, devs.length ? devs.map((d) => ({
      key: d.id,
      html: row({
        attrs: `data-bt="${d.id}"`, icon: ICON.bt, name: d.name, on: d.connected,
        sub: stepText(d.id) || (d.connected ? 'Connected' : d.audio ? '' : 'Connects only from the device'),
      }) + (d.audio && !d.connected ? dots('data-bt-more', d.id) : ''),
      more: b.open !== d.id ? null : {
        kind: `${d.audio}${d.connected}`,
        build: () => actions([
          ...(d.audio && d.connected ? [{ label: 'Disconnect', run: () => btDo('disconnect', d.id) }] : []),
          { label: 'Remove', sure: 'Remove it?', run: () => btDo('remove', d.id) },
        ], d.audio ? '' : 'Windows lets apps connect only audio devices. Switch this one on or press a button on it to connect it, and switch it off to disconnect.'),
      },
    })) : note('No paired devices'));

    const fresh = b.found.filter((f) => !b.devices.some((d) => d.id === f.id));
    const rows = fresh.map((f) => {
      const a = b.ask && b.ask.id === f.id ? b.ask : null;
      return {
        key: f.id,
        html: row({ attrs: `data-pair="${f.id}"`, icon: ICON.bt, name: f.name, sub: stepText(f.id) }),
        more: !a ? null : {
          kind: a.kind + a.pin,
          build: () => (a.kind === 'enter'
            ? form({ label: 'PIN', min: 1, max: 16, go: 'Pair', submit: (v) => answer(true, v.replace(/[^0-9A-Za-z]/g, '')), cancel: () => answer(false) })
            : a.kind === 'show' ? actions([], `Type ${a.pin} on the device, then press Enter there.`)
              : actions([{ label: 'No', run: () => answer(false) }, { label: 'Yes, pair', main: true, run: () => answer(true) }], `Does ${f.name} show ${a.pin}?`)),
        },
      };
    });
    if (!b.scanning && !busy()) rows.push({ key: 'scan', html: row({ attrs: 'data-scan', icon: ICON.plus, name: b.scanned ? 'Search again' : 'Search for new devices', sub: b.scanned && !fresh.length ? 'Nothing found. Put the device in pairing mode.' : '' }), more: null });
    else if (b.scanning) rows.push({ key: 'busy', html: '<div class="empty">Searching… Put the device in pairing mode.</div>', more: null });
    setRows(found, rows);
  }

  // Main must not close the panel under someone who is typing or answering.
  let pinned = '';
  function pin() {
    const typing = !!(document.activeElement && document.activeElement.matches('.pw input'));
    const now = typing ? 'typing' : S.bt.ask ? 'asked' : '';
    if (now !== pinned) { pinned = now; cc.pin(!!now, typing); }
  }
  document.addEventListener('focusin', pin);
  document.addEventListener('focusout', () => setTimeout(pin));

  // Leaving the page or closing: nothing half typed or half asked stays behind.
  function settle() {
    S.wifi.open = null;
    if (S.wifi.join && S.wifi.join.state !== 'connecting') S.wifi.join = null;
    if (S.bt.ask) { cc.cmd('bt no'); S.bt.ask = null; }
    if (S.bt.scanning) { cc.cmd('bt scan 0'); S.bt.scanning = false; }
    S.bt.open = null;
    if (!busy()) S.bt.step = null;
    S.bt.found = [];
    S.bt.scanned = false;
    renderWifi();
    renderBt();
  }

  // The four round buttons, as chosen in the settings.
  function buildOrbs(keys) {
    setHtml($('#quad'), keys.map((k, i) => `<div class="rv orbit" style="--i:${i + 2}"><button class="orb" ${BUTTONS[k].run ? 'data-run' : 'data-toggle'}="${k}" aria-label="${BUTTONS[k].name}">${BUTTONS[k].icon}</button><span class="olabel" aria-hidden="true">${BUTTONS[k].name}</span></div>`).join(''));
    renderOrbs();
  }

  function renderOrbs() {
    const power = $('[data-toggle="power"]');
    if (power) {
      const mode = POWER_LABEL[S.power];
      power.classList.toggle('on', S.power === 'performance' || S.power === 'efficiency');
      power.disabled = S.power === null;
      power.parentNode.querySelector('.olabel').textContent = mode || 'Power mode';
      power.setAttribute('aria-label', 'Power mode: ' + (mode || 'unavailable'));
      setHtml(power, S.power === 'efficiency' ? ICON.leaf : BUTTONS.power.icon);
    }
    for (const k of ['night', 'dark', 'hotspot', 'awake']) {
      for (const b of $$(`[data-toggle="${k}"]`)) {
        b.classList.toggle('on', !!S.tog[k]);
        b.setAttribute('aria-pressed', !!S.tog[k]);
      }
    }
  }

  // ---- display ------------------------------------------------------------------

  // The main page drives the first screen; the Display page has all of them.
  let displayKey = null;
  let displaySliders = [];

  // While a brightness bar is dragged everything else gets out of the way, so
  // the screen itself shows the change (as on Android).
  const seeThrough = (on) => panel.classList.toggle('seeing', on);

  function screens() {
    const d = S.display;
    const list = d.monitors.map((m) => ({ key: 'm' + m.id, name: m.name, value: m.value, set: (n) => { m.value = n; cc.cmd(`mon ${m.id} ${n}`); } }));
    if (d.builtin !== null) list.unshift({ key: 'b', name: 'Built-in display', value: d.builtin, set: (n) => { d.builtin = n; cc.cmd(`bright ${n}`); } });
    return list;
  }

  function renderDisplay() {
    const items = screens();
    const key = items.map((i) => i.key + i.name).join('|');
    if (key !== displayKey) {
      displayKey = key;
      displaySliders = [];
      const make = (it, onTap) => {
        const s = makeBar({
          label: it.name, icon: ICON.sun, hot: true, value: it.value / 100, every: 16, onTap, onDrag: seeThrough,
          onInput: (v) => {
            touch('display');
            const now = screens().find((x) => x.key === it.key);
            if (now) now.set(Math.round(v * 100));
            renderDisplay();
          },
        });
        displaySliders.push({ key: it.key, s });
        return s.el;
      };
      const open = (byKey) => go('display', { focus: byKey === true });
      const none = '<div class="empty">No adjustable screen</div>';
      const main = items.length ? make(items[0], open) : makeBar({ label: 'Brightness', icon: ICON.sun, onInput: () => {}, onTap: open }).el;
      main.classList.toggle('none', !items.length);
      $('#s-bright').replaceChildren(main);
      const list = $('#display-list');
      list.innerHTML = items.length ? '' : none;
      for (const it of items) {
        const box = document.createElement('div');
        box.className = 'level';
        box.innerHTML = `<span class="name">${esc(it.name)}</span>`;
        box.appendChild(make(it));
        list.appendChild(box);
      }
    }
    for (const it of items) for (const d of displaySliders) if (d.key === it.key) d.s.set(it.value / 100);
  }

  // ---- sound ------------------------------------------------------------------

  const spk = (mute) => (mute ? ICON.muted : ICON.speaker);

  const master = makeBar({
    label: 'Volume', icon: ICON.speaker,
    onTap: (byKey) => go('sound', { focus: byKey === true }),
    onInput: (v) => { touch('vol'); touch('mute'); S.audio.vol = v; S.audio.mute = false; cc.cmd(`vol ${fmt(v)}`); renderAudio(); },
  });
  $('#s-vol').appendChild(master.el);

  let appsKey = '';
  let appSliders = {};

  function renderAudio() {
    const a = S.audio;
    const out = a.devices.find((d) => d.id === a.device);
    master.set(a.vol, a.mute, !a.mute && out && out.bt ? ICON.bt : spk(a.mute));
    setHtml($('#mute'), spk(a.mute));
    $('#mute').classList.toggle('on', a.mute);
    $('#mute').setAttribute('aria-pressed', a.mute);
    setHtml($('#out-list'), a.devices.map((d) => row({
      attrs: `data-device="${esc(d.id)}"`, icon: d.bt ? ICON.bt : ICON.speaker, name: d.name, on: d.id === a.device,
    })).join('') || '<div class="empty">No output devices</div>');

    $('#apps-cap').hidden = !a.apps.length;
    const key = a.apps.map((x) => x.pid + x.name).join('|');
    if (key !== appsKey) {
      appsKey = key;
      appSliders = {};
      $('#apps').replaceChildren(...a.apps.map(({ pid, name }) => {
        const k = 'app' + pid;
        // Looked up each time: the state objects are replaced on every update.
        const change = (fn) => {
          const app = S.audio.apps.find((x) => x.pid === pid);
          if (!app) return;
          touch(k);
          fn(app);
          renderAudio();
        };
        const s = makeBar({
          label: name, icon: ICON.speaker,
          onInput: (v) => change((app) => { app.vol = v; app.mute = false; cc.cmd(`appvol ${pid} ${fmt(v)}`); }),
          onTap: () => change((app) => { app.mute = !app.mute; cc.cmd(`appmute ${pid} ${app.mute ? 1 : 0}`); }),
        });
        appSliders[pid] = s;
        const box = document.createElement('div');
        box.className = 'level';
        box.innerHTML = `<span class="name">${esc(name)}</span>`;
        box.appendChild(s.el);
        return box;
      }));
    }
    for (const app of a.apps) appSliders[app.pid].set(app.vol, app.mute, spk(app.mute));
  }

  function renderAll() { renderWifi(); renderBt(); renderOrbs(); renderDisplay(); renderAudio(); }

  // ---- pages ---------------------------------------------------------------------

  let page = 'main';
  let endSlide = null;

  // The new page takes its place in the layout at once, so the panel has its
  // final height and the liquid flows to it while the pages slide.
  function go(name, { animate = true, focus = false } = {}) {
    if (endSlide) endSlide(); // still sliding: finish that first
    if (name === page) return;
    const from = $('#page-' + page);
    const to = $('#page-' + name);
    const dir = name === 'main' ? -1 : 1;
    const opener = page === 'display' ? '#s-bright .bar' : `#page-main [data-go="${page}"]`;
    page = name;
    settle();
    to.hidden = false;
    if (!animate || reduced) {
      from.hidden = true;
    } else {
      from.classList.add('leaving');
      from.inert = true;
      const opts = { duration: 340, easing: 'cubic-bezier(0.25, 0.9, 0.3, 1)' };
      const out = from.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${-40 * dir}%)`, opacity: 0 }], opts);
      const enter = to.animate([{ transform: `translateX(${70 * dir}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], opts);
      const end = () => {
        if (endSlide !== end) return;
        endSlide = null;
        out.cancel();
        enter.cancel();
        from.classList.remove('leaving');
        from.inert = false;
        from.hidden = true;
      };
      endSlide = end;
      out.onfinish = end;
    }
    if (focus) (name === 'main' ? $(opener) : to.querySelector('.back')).focus({ preventScroll: true });
    if (name === 'wifi') cc.cmd('scan');
    if (name === 'bt') cc.cmd('refresh');
  }

  // ---- scrolling ---------------------------------------------------------------

  // Fade the edges that cut something off; the scrollbar shows only on the move.
  const edges = (el) => {
    el.classList.toggle('up', el.scrollTop > 1);
    el.classList.toggle('down', el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  };
  for (const el of $$('.scroll')) {
    let timer = 0;
    el.addEventListener('scroll', () => {
      edges(el);
      el.classList.add('scrolling');
      clearTimeout(timer);
      timer = setTimeout(() => el.classList.remove('scrolling'), 700);
    });
    new ResizeObserver(() => edges(el)).observe(el);
    new MutationObserver(() => edges(el)).observe(el, { childList: true, subtree: true });
  }

  // ---- input ---------------------------------------------------------------------

  panel.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const focus = e.detail === 0; // opened with the keyboard
    if (b.dataset.go) return go(b.dataset.go, { focus });
    if ('back' in b.dataset) return go('main', { focus });
    if (b.dataset.run) return cc.run(b.dataset.run);
    if (b.dataset.link) return cc.settingsLink(b.dataset.link);
    if (b.dataset.device) { touch('device'); S.audio.device = b.dataset.device; renderAudio(); return cc.cmd(`device ${b.dataset.device}`); }
    if (b.dataset.net) return clickNet(b.dataset.net);
    if (b.dataset.netMore) return openNet({ id: b.dataset.netMore, what: 'actions' });
    if (b.dataset.bt) return clickBt(b.dataset.bt);
    if (b.dataset.btMore) return openBt(b.dataset.btMore);
    if (b.dataset.pair) { if (!busy()) btDo('pair', b.dataset.pair); return; }
    if ('scan' in b.dataset) { S.bt.scanning = S.bt.scanned = true; S.bt.step = null; renderBt(); return cc.cmd('bt scan 1'); }
    switch (b.dataset.toggle) {
      case 'wifi':
        if (S.wifi.on === null) return;
        touch('wifi'); S.wifi.on = !S.wifi.on; renderWifi();
        cc.cmd(`radio wifi ${S.wifi.on ? 1 : 0}`);
        setTimeout(() => { cc.cmd('refresh'); cc.cmd('scan'); }, 3500); // the real state, in case Windows said no
        return;
      case 'bt':
        if (S.bt.on === null) return;
        touch('bt'); S.bt.on = !S.bt.on; renderBt();
        setTimeout(() => cc.cmd('refresh'), 3500);
        return cc.cmd(`radio bt ${S.bt.on ? 1 : 0}`);
      case 'mute':
        touch('mute'); S.audio.mute = !S.audio.mute; renderAudio();
        return cc.cmd(`mute ${S.audio.mute ? 1 : 0}`);
      case 'awake':
        S.tog.awake = !S.tog.awake; renderOrbs();
        return cc.awake(S.tog.awake);
      case 'night': case 'dark': case 'hotspot': {
        const k = b.dataset.toggle;
        if (S.tog[k] === null) return k === 'dark' ? undefined : cc.settingsLink(k === 'night' ? 'nightlight' : 'hotspot');
        touch(k); S.tog[k] = !S.tog[k]; renderOrbs();
        setTimeout(() => cc.cmd('refresh'), 2500); // the real state, in case Windows said no
        return cc.cmd(`${k} ${S.tog[k] ? 1 : 0}`);
      }
      case 'power': {
        if (!S.power) return;
        touch('power');
        S.power = POWER[(POWER.indexOf(S.power) + 1) % POWER.length];
        renderOrbs();
        return cc.cmd(`power ${S.power}`);
      }
    }
  });

  // A click on the transparent part of the window closes, like clicking away.
  document.addEventListener('mousedown', (e) => {
    if (!panel.contains(e.target) && !e.target.closest('#demo-bar') && panel.classList.contains('live')) cc.close();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cc.close(); });
  panel.addEventListener('contextmenu', (e) => { if (!e.target.closest('input')) { e.preventDefault(); cc.settings(); } });

  // ---- state from the helper ---------------------------------------------------

  cc.onState((m) => {
    switch (m.type) {
      case 'audio': {
        const a = S.audio;
        if (fresh('vol')) a.vol = m.vol;
        if (fresh('mute')) a.mute = m.mute;
        if (fresh('device')) a.device = m.device;
        a.devices = Array.isArray(m.devices) ? m.devices : [];
        a.apps = (Array.isArray(m.apps) ? m.apps : []).map((x) => {
          const old = a.apps.find((o) => o.pid === x.pid);
          return old && !fresh('app' + x.pid) ? { ...x, vol: old.vol, mute: old.mute } : x;
        });
        renderAudio();
        break;
      }
      case 'display':
        if (fresh('display')) S.display = { builtin: m.builtin, monitors: Array.isArray(m.monitors) ? m.monitors : [] };
        renderDisplay();
        break;
      case 'radios':
        S.wifi.loaded = true;
        if (fresh('wifi')) S.wifi.on = m.wifi;
        if (fresh('bt')) S.bt.on = m.bt;
        renderWifi(); renderBt(); renderOrbs();
        break;
      case 'wifi': {
        const w = S.wifi, old = w.open && w.networks.find((n) => n.id === w.open.id);
        w.current = m.current;
        w.needsLocation = !!m.needsLocation;
        w.networks = Array.isArray(m.networks) ? m.networks : [];
        const add = (n) => { if (n && !w.networks.some((x) => x.id === n.id)) w.networks.unshift(n); };
        add(old); // someone is typing its password
        if (w.current) add({ ...w.current, kind: 'key', saved: true });
        renderWifi();
        break;
      }
      case 'wifijoin': {
        const w = S.wifi;
        w.join = m.state === 'connected' ? null : { id: m.id, state: m.state };
        if (m.state === 'connected' && w.open && w.open.id === m.id) w.open = null;
        if (m.state === 'password' && page === 'wifi') w.open = { id: m.id, what: 'password' };
        renderWifi();
        const field = m.state === 'password' && $('#wifi-list .pw input');
        if (field) { field.focus({ preventScroll: true }); field.select(); }
        break;
      }
      case 'btfound':
        if (page !== 'bt') break;
        S.bt.found = m.devices;
        S.bt.scanning = m.scanning;
        renderBt();
        break;
      case 'btstep':
        S.bt.step = { op: m.op, id: m.id, state: m.state };
        if (m.op === 'pair' && m.state !== 'busy') S.bt.ask = null;
        renderBt();
        break;
      case 'btask':
        if (page !== 'bt') { cc.cmd('bt no'); break; }
        S.bt.ask = { id: m.id, kind: m.kind, pin: m.pin };
        renderBt();
        break;
      case 'bt':
        S.bt.devices = Array.isArray(m.devices) ? m.devices : [];
        renderBt();
        break;
      case 'power':
        if (fresh('power')) S.power = m.mode;
        renderOrbs();
        break;
      case 'toggles':
        for (const k of ['night', 'dark']) if (m[k] === null || fresh(k) || m[k] === S.tog[k]) S.tog[k] = m[k];
        renderOrbs();
        break;
      case 'hotspot': // comes when it has finished switching, so it is always right
        S.tog.hotspot = m.on;
        renderOrbs();
        break;
      case 'awake':
        S.tog.awake = m.on;
        renderOrbs();
        break;
      case 'error':
        console.warn('helper:', m.message);
        break;
    }
  });

  cc.onTheme(setLook);
  cc.onCapture((info) => glass.start(info));

  // ---- open and close ------------------------------------------------------------

  const glass = new Glass($('#glass'));
  const drop = new Droplet($('#stage'), {
    origin: 'top',
    dropSize: 30,
    radius: 36,
    reducedMotion: reduced,
    onReveal: () => { panel.classList.add('shown', 'live'); sendRect(); cc.opened(); },
    onFrame: followLiquid,
  });

  // Paint the liquid, and clip the content to it while it moves.
  function followLiquid(d) {
    const s = d.shapes();
    if (!s) { glass.clear(); return; }
    glass.draw(s);
    const b = s.body;
    if (d.phase === 'open' || !b) { pages.style.clipPath = ''; return; }
    const x = b.x - panel.offsetLeft, y = b.y - panel.offsetTop;
    pages.style.clipPath = `inset(${y}px ${panel.offsetWidth - x - b.w}px ${panel.offsetHeight - y - b.h}px ${x}px round ${b.r}px)`;
  }

  function setLook(l) {
    document.body.classList.toggle('light', !l.dark);
    document.body.classList.toggle('solid', !l.glass);
    const a = accent(l.accent, l.dark, l.windowsAccent);
    document.body.style.setProperty('--accent', a.color);
    document.body.style.setProperty('--on-accent', a.on);
    if (l.store) displayButton();
    glass.setConfig({ dark: l.dark, glass: l.glass, transparency: l.transparency });
    buildOrbs(l.buttons);
  }

  // The Store edition has no Dark mode: that place opens the Display page.
  function displayButton() {
    setHtml($('#side-bright'), '<button class="orb" data-go="display" aria-label="Display"><svg viewBox="0 0 24 24"><path d="M4.500 4h15A1.500 1.500 0 0 1 21 5.500v10a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 15.500v-10A1.500 1.500 0 0 1 4.500 4zM8.500 20.500h7M12 17v3.500" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button><span class="olabel" aria-hidden="true">Display</span>');
  }

  // Where main put the window, and which edge the drop comes from.
  let where = { origin: 'top', x: 50, top: 10 };
  function layout() {
    const w = Math.min(340, innerWidth - 16);
    panel.style.left = (demo ? (innerWidth - w) / 2 : where.x) + 'px';
    panel.style.top = where.bottom === undefined ? (demo ? 14 : where.top) + 'px' : 'auto';
    panel.style.bottom = where.bottom === undefined ? 'auto' : where.bottom + 'px';
    panel.style.width = w + 'px';
    drop.origin = where.origin;
  }

  function rect() {
    return { x: panel.offsetLeft, y: panel.offsetTop, w: panel.offsetWidth, h: panel.offsetHeight };
  }
  function sendRect() { cc.panelRect(rect()); }

  // The drop always aims at the panel's latest size: state from the helper can
  // grow it while the drop is still falling.
  new ResizeObserver(() => {
    if (drop.phase === 'closed' || closing) return;
    drop.resize(rect());
    if (drop.isOpen) sendRect();
  }).observe(panel);


  cc.onOpen((info) => {
    closing = false;
    setLook(info);
    if (info.place) where = info.place;
    go('main', { animate: false });
    layout();
    renderAll();
    panel.classList.remove('shown', 'hiding', 'live', 'seeing');
    drop.open(rect());
  });

  cc.onClose(() => {
    if (closing) return;
    closing = true;
    panel.classList.remove('live');
    panel.classList.add('hiding');
    settle();
    drop.close().then(() => {
      if (!closing) return; // opened again meanwhile
      closing = false;
      panel.classList.remove('hiding', 'shown');
      glass.rest();
      cc.closed();
    });
  });

  // The cursor is near the hot zone: show where the drop comes from.
  cc.onHint(({ level, place }) => { if (place) where = place; layout(); drop.hint(level, panel.offsetLeft + panel.offsetWidth / 2); });
  // Main lets clicks through outside the panel; dropping `live` there also
  // clears a hover that would otherwise stick.
  cc.onInside((on) => panel.classList.toggle('live', on && panel.classList.contains('shown') && !closing));

  addEventListener('resize', () => { if (drop.isOpen) { layout(); drop.resize(rect()); } });

  // ---- browser preview -------------------------------------------------------------

  function makeMock() {
    const handlers = {};
    const on = (k) => (cb) => { (handlers[k] = handlers[k] || []).push(cb); };
    const emit = (k, d) => (handlers[k] || []).forEach((cb) => cb(d));
    let isOpen = false;
    const m = {
      vol: 0.62, mute: false, device: 'spk',
      devices: [{ id: 'spk', name: 'Speakers (Realtek Audio)' }, { id: 'buds', name: 'Galaxy Buds3 Pro', bt: true }, { id: 'hdmi', name: 'LG HDR 4K (HDMI)' }],
      apps: [{ pid: 1, name: 'Spotify', vol: 0.8, mute: false }, { pid: 2, name: 'Google Chrome', vol: 0.55, mute: false }, { pid: 3, name: 'Discord', vol: 0.4, mute: true }],
      wifi: true, bt: true, power: 'balanced', builtin: 72, night: false, hotspot: false,
    };
    const sendAll = () => {
      emit('state', { type: 'radios', wifi: m.wifi, bt: m.bt });
      emit('state', { type: 'power', mode: m.power });
      emit('state', { type: 'toggles', night: m.night, dark });
      emit('state', { type: 'hotspot', on: m.hotspot });
      emit('state', { type: 'display', builtin: m.builtin, monitors: [{ id: 0, name: 'LG HDR 4K', value: 55 }] });
      emit('state', { type: 'bt', devices: bt.map((d) => ({ ...d })) });
      emit('state', { type: 'audio', vol: m.vol, mute: m.mute, device: m.device, devices: m.devices, apps: m.apps });
    };
    const nets = [
      { id: '01', ssid: 'Home_5G', signal: 92, kind: 'key', saved: true },
      { id: '02', ssid: 'Library_WiFi', signal: 70, kind: 'key', saved: true },
      { id: '03', ssid: 'Airtel_4521', signal: 48, kind: 'key', saved: false },
      { id: '04', ssid: 'eduroam', signal: 44, kind: 'company', saved: false },
      { id: '05', ssid: 'JioFiber-guest', signal: 22, kind: 'open', saved: false },
    ];
    let net = '01';
    const wifi = () => emit('state', { type: 'wifi', needsLocation: false, current: m.wifi && net ? nets.find((n) => n.id === net) : null, networks: [...nets].sort((a, b) => (b.id === net) - (a.id === net)) });
    const joinNet = (id, key) => {
      const say = (state) => emit('state', { type: 'wifijoin', id, state });
      say('connecting');
      setTimeout(() => {
        const n = nets.find((x) => x.id === id);
        if (key && atob(key) !== 'password') return say('password');
        if (id === '05') return say('failed');
        n.saved = true; net = id; say('connected'); wifi();
      }, 900);
    };
    const bt = [{ id: 'A1', name: 'Galaxy Buds3 Pro', connected: true, audio: true }, { id: 'A2', name: 'MX Master 3S', connected: true, audio: false }, { id: 'A3', name: 'JBL Flip 6', connected: false, audio: true }, { id: 'A4', name: 'Xbox Controller', connected: false, audio: false }];
    const near = [{ id: 'B1', name: 'WH-1000XM5' }, { id: 'B2', name: 'Keychron K2' }];
    const btAct = (op, id) => {
      const say = (state) => emit('state', { type: 'btstep', op, id, state });
      const list = () => emit('state', { type: 'bt', devices: bt.map((d) => ({ ...d })) });
      if (op === 'scan') { emit('state', { type: 'btfound', scanning: id === '1', devices: [] }); if (id === '1') setTimeout(() => emit('state', { type: 'btfound', scanning: false, devices: near }), 900); return; }
      if (op === 'yes') { bt.push({ ...near[0], connected: true, audio: true }); op = 'pair'; id = 'B1'; list(); return say('done'); }
      if (op === 'no') { op = 'pair'; id = 'B1'; return say('failed'); }
      say('busy');
      if (op === 'pair') return setTimeout(() => emit('state', { type: 'btask', id, kind: id === 'B1' ? 'match' : 'enter', pin: id === 'B1' ? '481 516' : '' }), 500);
      setTimeout(() => {
        const at = bt.findIndex((d) => d.id === id);
        if (op === 'remove') bt.splice(at, 1); else bt[at].connected = op === 'connect';
        list(); say('done');
      }, 900);
    };
    const api = {
      onOpen: on('open'), onClose: on('close'), onState: on('state'), onTheme: on('theme'), onCapture: on('capture'), onHint: on('hint'), onInside: on('inside'), hold: () => {}, pin: () => {},
      cmd: (s) => {
        const p = s.split(' ');
        if (p[0] === 'vol') m.vol = +p[1];
        if (p[0] === 'mute') m.mute = p[1] === '1';
        if (p[0] === 'device') m.device = p[1];
        if (p[0] === 'radio') m[p[1]] = p[2] === '1';
        if (p[0] === 'power') m.power = p[1];
        if (p[0] === 'bright') m.builtin = +p[1];
        if (p[0] === 'night' || p[0] === 'hotspot') m[p[0]] = p[1] === '1';
        if (p[0] === 'dark') { dark = p[1] === '1'; retheme(); }
        if (p[0] === 'refresh') setTimeout(sendAll, 60);
        if (p[0] === 'scan') setTimeout(wifi, 300);
        if (s === 'wifi leave') { net = null; wifi(); }
        if (p[1] === 'forget') { nets.find((n) => n.id === p[2]).saved = false; if (net === p[2]) net = null; wifi(); }
        if (p[1] === 'join') joinNet(p[2], p[3]);
        if (p[0] === 'bt') btAct(p[1], p[2]);
      },
      opened: () => {}, closed: () => {}, panelRect: () => {},
      close: () => { if (isOpen) { isOpen = false; emit('close'); } },
      settingsLink: () => {},
      run: () => api.close(), awake: () => {}, settings: () => {},
    };
    // Something to see through the glass: a desktop with sharp shapes on it.
    function wallpaper() {
      const c = document.querySelector('#wall') || document.body.insertBefore(document.createElement('canvas'), document.body.firstChild);
      c.id = 'wall';
      const W = c.width = innerWidth, H = c.height = innerHeight;
      const x = c.getContext('2d');
      const bg = x.createLinearGradient(0, 0, W, H);
      (dark ? ['#16265c', '#3b2a7a', '#0d1020'] : ['#8ec5ff', '#ffd3e6', '#f7f4ec']).forEach((k, i) => bg.addColorStop(i / 2, k));
      x.fillStyle = bg;
      x.fillRect(0, 0, W, H);
      const dots = dark ? ['#ff5f8f', '#35c8ff', '#ffb347'] : ['#ff7aa8', '#3aa0ff', '#ffc24d'];
      [[0.22, 0.16, 90], [0.8, 0.3, 110], [0.4, 0.55, 80]].forEach(([a, b, r], i) => {
        x.fillStyle = dots[i];
        x.beginPath(); x.arc(a * W, b * H, r, 0, 7); x.fill();
      });
      return c;
    }
    let dark = !matchMedia('(prefers-color-scheme: light)').matches;
    let isGlass = new URLSearchParams(location.search).has('glass');
    function capture() {
      const all = { x: 0, y: 0, width: innerWidth, height: innerHeight };
      emit('capture', { sourceId: 'wall' + dark, image: wallpaper(), display: all, window: all });
    }
    // ?accent=blue&buttons=awake,lock,calc,snip&transparency=40&glass
    const q = new URLSearchParams(location.search);
    const look = () => ({ dark, glass: isGlass, transparency: Number(q.get('transparency') || 70), accent: q.get('accent') || 'mono', windowsAccent: '#0078d4', buttons: (q.get('buttons') || window.Options.defaultButtons(q.has('store')).join()).split(','), store: q.has('store') });
    function retheme() { emit('theme', look()); capture(); }
    api.toggle = () => {
      if (isOpen) return api.close();
      isOpen = true;
      emit('open', look());
      capture();
      setTimeout(sendAll, 120);
      setTimeout(wifi, 200);
    };
    document.body.classList.add('demo');
    const bar = document.createElement('div');
    bar.id = 'demo-bar';
    bar.innerHTML = '<button id="demo-toggle">Drop / close</button><button id="demo-theme">Light / dark</button><button id="demo-look">Solid / glass</button>';
    document.body.appendChild(bar);
    bar.querySelector('#demo-toggle').addEventListener('click', () => api.toggle());
    bar.querySelector('#demo-theme').addEventListener('click', () => { dark = !dark; retheme(); sendAll(); });
    bar.querySelector('#demo-look').addEventListener('click', () => { isGlass = !isGlass; retheme(); });
    // The hint, as main.js does it: closer to the top edge, bigger bulge.
    addEventListener('mousemove', (e) => {
      if (!isOpen) emit('hint', { level: Math.abs(e.clientX - innerWidth / 2) < 185 ? Math.max(0, 1 - e.clientY / 40) : 0 });
    });
    setTimeout(() => api.toggle(), 500);
    return api;
  }
})();
