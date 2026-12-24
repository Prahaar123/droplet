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

  const ICON = {
    sun: '<svg viewBox="0 0 24 24"><path d="M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm-.9-5h1.8v3h-1.8zm0 17h1.8v3h-1.8zM2 11.1h3v1.8H2zm17 0h3v1.8h-3zM4.3 5.6l1.3-1.3 2.1 2.1-1.3 1.3zm12 12 1.3-1.3 2.1 2.1-1.3 1.3zM4.3 18.4l2.1-2.1 1.3 1.3-2.1 2.1zm12-12 2.1-2.1 1.3 1.3-2.1 2.1z"/></svg>',
    speaker: '<svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3zm12.5-.8a5 5 0 0 1 0 7.6l-1.2-1.3a3.3 3.3 0 0 0 0-5zm2.6-2.7a8.6 8.6 0 0 1 0 13l-1.2-1.3a6.8 6.8 0 0 0 0-10.4z"/></svg>',
    muted: '<svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3zm12.3.3 1.2-1.2 2.2 2.2 2.2-2.2 1.2 1.2-2.2 2.2 2.2 2.2-1.2 1.2-2.2-2.2-2.2 2.2-1.2-1.2 2.2-2.2z"/></svg>',
    bt: '<svg viewBox="0 0 24 24"><path d="M11 2h1l5.6 5.4-4.4 4.6 4.4 4.6L12 22h-1v-7.6l-4.2 4.2-1.4-1.4L10.9 12 5.4 6.8l1.4-1.4L11 9.6zm2 3v5.1l2.6-2.6zm0 8.9V19l2.6-2.5z"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><path d="M7 10V8a5 5 0 0 1 10 0v2h1v11H6V10zm2 0h6V8a3 3 0 0 0-6 0z"/></svg>',
    bolt: '<svg viewBox="0 0 24 24"><path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z"/></svg>',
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
    wifi: { on: null, ssid: null, signal: 0, networks: [], needsLocation: false, loaded: false },
    bt: { on: null, devices: [] },
    tog: { night: null, dark: null, hotspot: null }, // null: can't be switched here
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
  function makeBar({ label, icon, value = 0, every = 30, onInput, onTap, onDrag }) {
    const el = document.createElement('div');
    el.className = 'bar';
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', label);
    el.setAttribute('aria-valuemin', 0);
    el.setAttribute('aria-valuemax', 100);
    el.innerHTML = '<span class="sym"></span><div class="fill"></div><div class="mover"><div class="ball"></div></div><div class="over"><span><span class="sym"></span></span></div>';
    const syms = [...el.querySelectorAll('.sym')];
    syms.forEach((s) => setHtml(s, icon));
    let v = value;
    let drag = null; // { x: where it began, grab: cursor to fill edge, tap: still a tap }
    let timer = 0;
    let pending = false;
    const draw = () => {
      el.style.setProperty('--v', v);
      el.setAttribute('aria-valuenow', Math.round(v * 100));
    };
    const emit = () => {
      if (timer) { pending = true; return; }
      onInput(v);
      timer = setTimeout(() => { timer = 0; if (pending) { pending = false; emit(); } }, every);
    };
    const move = (nv) => { v = Math.min(1, Math.max(0, nv)); draw(); emit(); };
    // The ball is centred under the cursor, except near the left end, where it
    // runs ahead so that the very edge of the bar is 0.
    const toEdge = (x, h) => (x < h ? x * 1.5 : x + h / 2);
    const toCursor = (edge, h) => (edge < h * 1.5 ? edge / 1.5 : edge - h / 2);
    const follow = (e) => {
      const r = el.getBoundingClientRect();
      move(toEdge(e.clientX - r.left + drag.grab, r.height) / r.width);
    };
    const begin = () => { drag.tap = false; el.classList.add('active'); if (onDrag) onDrag(true); };
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      cc.hold(true); // keep the mouse and stay open while the drag wanders outside
      const r = el.getBoundingClientRect();
      const onSym = !!onTap && e.clientX - r.left < r.height;
      drag = { x: e.clientX, grab: onSym ? toCursor(r.width * v, r.height) - (e.clientX - r.left) : 0, tap: onSym };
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

  const row = ({ attrs = '', icon, name, meta = '', on = false }) =>
    `<button class="item${on ? ' on' : ''}" ${attrs}><span class="dotico">${icon}</span><span class="grow">${esc(name)}</span>${meta}</button>`;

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

  function renderWifi() {
    const w = S.wifi;
    setRadio('wifi', w.on);
    $('#wifi-sub').textContent = w.on === null ? (w.loaded ? 'Unavailable' : '…') : !w.on ? 'Off' : (w.ssid || 'Not connected');
    const list = $('#wifi-list');
    if (!w.on) return setHtml(list, `<div class="empty">${w.on === null && w.loaded ? 'No Wi-Fi adapter' : 'Wi-Fi is off'}</div>`);
    let html = w.needsLocation ? row({ attrs: 'data-link="location"', icon: ICON.location, name: 'Allow location to list networks' }) : '';
    const nets = [...w.networks].sort((a, b) => (b.ssid === w.ssid) - (a.ssid === w.ssid));
    for (const n of nets) {
      html += row({
        attrs: `data-ssid="${esc(n.ssid)}"`, icon: ICON.bars(Math.ceil(n.signal / 25)), name: n.ssid, on: n.ssid === w.ssid,
        meta: n.ssid === w.joining ? '<span class="meta">Connecting…</span>' : n.secure ? `<span class="meta">${ICON.lock}</span>` : '',
      });
    }
    setHtml(list, html || '<div class="empty">Looking for networks…</div>');
  }

  function renderBt() {
    const connected = S.bt.devices.filter((d) => d.connected);
    setRadio('bt', S.bt.on);
    $('#bt-sub').textContent = S.bt.on === null ? (S.wifi.loaded ? 'Unavailable' : '…')
      : !S.bt.on ? 'Off' : connected.length === 1 ? connected[0].name : connected.length ? `${connected.length} connected` : 'On';
    const list = $('#bt-list');
    if (!S.bt.on) return setHtml(list, `<div class="empty">${S.bt.on === null && S.wifi.loaded ? 'No Bluetooth adapter' : 'Bluetooth is off'}</div>`);
    const devs = [...S.bt.devices].sort((a, b) => b.connected - a.connected);
    setHtml(list, devs.map((d) => row({
      attrs: 'data-link="bluetooth"', icon: ICON.bt, name: d.name, on: d.connected,
      meta: d.connected ? '<span class="meta">Connected</span>' : '',
    })).join('') || '<div class="empty">No paired devices</div>');
  }

  function renderOrbs() {
    const power = $('#o-power');
    power.classList.toggle('on', S.power === 'performance' || S.power === 'efficiency');
    power.disabled = S.power === null;
    $('#l-power').textContent = S.power ? POWER_LABEL[S.power] : 'Power mode';
    power.setAttribute('aria-label', 'Power mode: ' + (S.power ? POWER_LABEL[S.power] : 'unavailable'));
    setHtml(power, S.power === 'efficiency' ? ICON.leaf : ICON.bolt);
    for (const k of ['night', 'dark', 'hotspot']) {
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
          label: it.name, icon: ICON.sun, value: it.value / 100, every: 16, onTap, onDrag: seeThrough,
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
    master.set(a.vol, a.mute, spk(a.mute));
    setHtml($('#mute'), spk(a.mute));
    $('#mute').classList.toggle('on', a.mute);
    $('#mute').setAttribute('aria-pressed', a.mute);
    setHtml($('#out-list'), a.devices.map((d) => row({
      attrs: `data-device="${esc(d.id)}"`, icon: ICON.speaker, name: d.name, on: d.id === a.device,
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
    if (name === 'wifi') cc.wifiRefresh();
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
    if ('snip' in b.dataset) return cc.snip();
    if (b.dataset.link) return cc.settingsLink(b.dataset.link);
    if (b.dataset.device) { touch('device'); S.audio.device = b.dataset.device; renderAudio(); return cc.cmd(`device ${b.dataset.device}`); }
    if (b.dataset.ssid !== undefined) {
      const n = S.wifi.networks.find((x) => x.ssid === b.dataset.ssid);
      if (n && n.ssid === S.wifi.ssid) return;
      if (n && n.saved) { S.wifi.joining = n.ssid; renderWifi(); return cc.wifiConnect(n.ssid); }
      return cc.settingsLink('wifi');
    }
    switch (b.dataset.toggle) {
      case 'wifi':
        if (S.wifi.on === null) return;
        touch('wifi'); S.wifi.on = !S.wifi.on; renderWifi();
        cc.cmd(`radio wifi ${S.wifi.on ? 1 : 0}`);
        setTimeout(() => { cc.cmd('refresh'); cc.wifiRefresh(); }, 3500); // the real state, in case Windows said no
        return;
      case 'bt':
        if (S.bt.on === null) return;
        touch('bt'); S.bt.on = !S.bt.on; renderBt();
        setTimeout(() => cc.cmd('refresh'), 3500);
        return cc.cmd(`radio bt ${S.bt.on ? 1 : 0}`);
      case 'mute':
        touch('mute'); S.audio.mute = !S.audio.mute; renderAudio();
        return cc.cmd(`mute ${S.audio.mute ? 1 : 0}`);
      case 'night': case 'dark': case 'hotspot': {
        const k = b.dataset.toggle;
        if (S.tog[k] === null) return k === 'dark' ? undefined : cc.settingsLink(k === 'night' ? 'nightlight' : 'hotspot');
        touch(k); S.tog[k] = !S.tog[k]; renderOrbs();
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
      case 'error':
        console.warn('helper:', m.message);
        break;
    }
  });

  cc.onWifi((w) => {
    S.wifi.ssid = w.current ? w.current.ssid : null;
    S.wifi.signal = w.current ? w.current.signal : 0;
    S.wifi.joining = null;
    S.wifi.networks = w.networks || [];
    S.wifi.needsLocation = !!w.needsLocation;
    renderWifi();
  });
  cc.onTheme((c) => { setTheme(c.dark, c.glass); });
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

  function setTheme(dark, isGlass) {
    document.body.classList.toggle('light', !dark);
    document.body.classList.toggle('solid', !isGlass);
    glass.setConfig({ dark, glass: isGlass });
  }

  function layout() {
    const w = Math.min(340, innerWidth - 16);
    const x = demo ? (innerWidth - w) / 2 : innerWidth - w - 30;
    panel.style.left = x + 'px';
    panel.style.top = (demo ? 14 : 10) + 'px';
    panel.style.width = w + 'px';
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
    setTheme(info.dark, info.glass);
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
    drop.close().then(() => {
      if (!closing) return; // opened again meanwhile
      closing = false;
      panel.classList.remove('hiding', 'shown');
      glass.rest();
      cc.closed();
    });
  });

  // The cursor is near the hot zone: show where the drop comes from.
  cc.onHint((level) => { layout(); drop.hint(level, panel.offsetLeft + panel.offsetWidth / 2); });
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
      devices: [{ id: 'spk', name: 'Speakers (Realtek Audio)' }, { id: 'buds', name: 'Galaxy Buds3 Pro' }, { id: 'hdmi', name: 'LG HDR 4K (HDMI)' }],
      apps: [{ pid: 1, name: 'Spotify', vol: 0.8, mute: false }, { pid: 2, name: 'Google Chrome', vol: 0.55, mute: false }, { pid: 3, name: 'Discord', vol: 0.4, mute: true }],
      wifi: true, bt: true, power: 'balanced', builtin: 72, night: false, hotspot: false,
    };
    const sendAll = () => {
      emit('state', { type: 'radios', wifi: m.wifi, bt: m.bt });
      emit('state', { type: 'power', mode: m.power });
      emit('state', { type: 'toggles', night: m.night, dark });
      emit('state', { type: 'hotspot', on: m.hotspot });
      emit('state', { type: 'display', builtin: m.builtin, monitors: [{ id: 0, name: 'LG HDR 4K', value: 55 }] });
      emit('state', { type: 'bt', devices: [{ name: 'Galaxy Buds3 Pro', connected: true }, { name: 'MX Master 3S', connected: true }, { name: 'JBL Flip 6', connected: false }] });
      emit('state', { type: 'audio', vol: m.vol, mute: m.mute, device: m.device, devices: m.devices, apps: m.apps });
    };
    const wifi = () => emit('wifi', {
      current: m.wifi ? { ssid: 'Home_5G', signal: 92 } : null,
      needsLocation: false,
      networks: [
        { ssid: 'Home_5G', signal: 92, secure: true, saved: true },
        { ssid: 'Library_WiFi', signal: 70, secure: true, saved: true },
        { ssid: 'Airtel_4521', signal: 48, secure: true, saved: false },
        { ssid: 'JioFiber-guest', signal: 22, secure: false, saved: false },
      ],
    });
    const api = {
      onOpen: on('open'), onClose: on('close'), onState: on('state'), onWifi: on('wifi'), onTheme: on('theme'), onCapture: on('capture'), onHint: on('hint'), onInside: on('inside'), hold: () => {},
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
      },
      opened: () => {}, closed: () => {}, panelRect: () => {},
      close: () => { if (isOpen) { isOpen = false; emit('close'); } },
      wifiRefresh: () => setTimeout(wifi, 300),
      wifiConnect: () => {},
      settingsLink: () => {},
      snip: () => api.close(),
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
    let isGlass = false;
    function capture() {
      const all = { x: 0, y: 0, width: innerWidth, height: innerHeight };
      emit('capture', { sourceId: 'wall' + dark, image: wallpaper(), display: all, window: all });
    }
    function retheme() { emit('theme', { dark, glass: isGlass }); capture(); }
    api.toggle = () => {
      if (isOpen) return api.close();
      isOpen = true;
      emit('open', { dark, glass: isGlass });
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
      if (!isOpen) emit('hint', Math.abs(e.clientX - innerWidth / 2) < 185 ? Math.max(0, 1 - e.clientY / 40) : 0);
    });
    setTimeout(() => api.toggle(), 500);
    return api;
  }
})();
