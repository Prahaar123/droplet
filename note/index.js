// Dragnote: a note pulled out of the top left corner of the screen as a drop.
//
// The stage has the drop: a small square in the corner, as big as the screen only
// while the drop moves; clicks always go through it. Each screen has a corner
// window, invisible, that takes the mouse: 6 px, or all of the bulge once the
// cursor has touched those (bulge.js). It takes it all the time, never only when
// the cursor is seen coming, so no press is too fast for it. The note is a window of its own, kept
// hidden and ready while it is closed. `host` is what main gives:
//   host.look()               colours and glass
//   host.capture(win, d)      sends win the screen's picture, with Glass on
//   host.takeKeyboard(win), host.returnKeyboard(win), host.windowId(win)
//                             the answer comes to keyboard()
//   host.readClipboard()      { state, seq, text } of what was copied last, from the helper
//   host.writeClipboard(text) for a result that is clicked
//   host.busy()               the Control Center is open: the corner is off
//   host.askFull({ x, y })    asks the helper whether a fullscreen app is there
//   host.changed()            the note opened or closed
//   host.settings()           noteDrag and noteHidden (settings/store.js)
//   host.open(url, name)      the Control Center's page opens a window; main asks
//                             options() about it and hands it to created()
//   host.dir                  the profile: notes\ and dragnote.json go there

const { globalShortcut, ipcMain, screen } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const place = require('./place');
const bulge = require('./bulge');
const { Notes, Place, TABS } = require('./files');

const ASK_MS = 500;       // how often to ask about fullscreen: known before the cursor comes
const GRACE_MS = 150;     // the bulge stays armed this long after the cursor left it
const STUCK_MS = 1500;    // a page that doesn't answer never leaves a big window behind
const ANSWER_MS = 600;    // no word from the helper about the keyboard by then: assume the worst
const FADE_MS = 80;
const ADD_MS = 1000;      // for the open note to add copied text
const AGAIN_MS = 1200;    // the same copy again this soon is a key held down
const RESULT = /^-?(?:Rs |[₹$€£])?\d[\de.-]{0,30}$/; // all a page may copy
const FROM_NOTE = new Set(['note-ready', 'loaded', 'keyboard', 'painted', 'close', 'text', 'tab', 'clear', 'undo', 'pin', 'grab', 'added', 'copy']);
const GRABS = ['move', 'right', 'bottom', 'both'];
const DISPLAY_EVENTS = ['display-added', 'display-removed', 'display-metrics-changed'];

const LOOK = {
  show: false, frame: false, transparent: true, resizable: false, movable: false,
  minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false,
  alwaysOnTop: true, type: 'toolbar', backgroundColor: '#00000000',
};

const page = (file, focusable) => ({ url: pathToFileURL(path.join(__dirname, file)).href, focusable });
const PAGES = { 'dragnote-stage': page('stage.html', false), 'dragnote-note': page('note.html', true) };

class Dragnote {
  constructor(host) {
    this.host = host;
    this.state = 'closed'; // closed | pulling | opening | open | closing
    this.stage = null;
    this.note = null;
    this.on = false;
    this.notes = new Notes(path.join(host.dir, 'notes'), (ok) => this._send(this.note, 'saved', ok));
    this.place = new Place(path.join(host.dir, 'dragnote.json'));
    this.last = this.place.rect; // where the note last was, for the hotkey
    this.grab = null;      // being moved or sized: { what, from: the cursor, rect }
    this.pinned = false;
    this.asked = 0;
    this.corners = new Map(); // display id -> { win, bounds, probe, full }
    this.live = false;     // the note's page has the text: only it may change it
    this.adding = Promise.resolve();
    this.copied = { seq: -1, at: 0 }; // the copy that was added last
    this.armed = null;     // the display whose bulge can be grabbed
    this.left = 0;         // since when the cursor is off it
    this.rebuild = () => { if (this.on && this.stageReady) { this._corners(); this._refit(); } };
    this.level = 0;
    ipcMain.on('note', (e, name, data) => {
      const from = [this.stage, this.note].find((w) => w && !w.isDestroyed() && w.webContents === e.sender);
      if (from) this._message(name, data, from);
    });
  }

  get pulling() { return this.state === 'pulling'; }
  get isOpen() { return this.state === 'open' || this.state === 'opening'; }

  // `dir`: where the notes are, as plain text.
  get dir() { return this.notes.dir; }

  // Only once the Control Center's page is there: it opens the windows (host.open).
  start() {
    if (this.on) return;
    this.on = true;
    this.display = screen.getPrimaryDisplay();
    this._createStage();
    for (const e of DISPLAY_EVENTS) screen.on(e, this.rebuild);
  }

  // Off: no window, no corner, no question to the helper stays.
  stop() {
    if (!this.on) return;
    this.on = false;
    this.state = 'closed';
    this.save();
    for (const e of DISPLAY_EVENTS) screen.removeListener(e, this.rebuild);
    this._dropCorners();
    this._esc(false);
    for (const t of [this.stuck, this.answer, this.hideTimer]) clearTimeout(t);
    for (const w of [this.stage, this.note]) if (w && !w.isDestroyed()) w.destroy();
    this.stage = this.note = this.noteReady = null;
    this.stageReady = this.live = this.dripNext = false;
    this.host.changed();
  }

  // A setting of ours changed: the corner drag, or whether screen shares show it.
  refresh() {
    if (!this.on) return;
    for (const w of [this.stage, this.note]) if (w && !w.isDestroyed()) w.setContentProtection(this.host.settings().noteHidden);
    this.look();
    this.rebuild();
  }

  save() {
    this.notes.flush();
    this.place.rect = this.last;
    this.place.save();
  }

  // The windows are opened by the Control Center's page, so all of droplet's
  // pages share one process. On its own the stage alone cost 25 MB or more.
  options(frameName, url) {
    if (!this.on || !Object.hasOwn(PAGES, frameName) || url !== PAGES[frameName].url) return null;
    const page = PAGES[frameName];
    return {
      ...LOOK, title: 'Dragnote', width: 80, height: 80, focusable: page.focusable,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    };
  }

  created(win, frameName) {
    if (!this.on || !Object.hasOwn(PAGES, frameName)) { win.destroy(); return; }
    win.setAlwaysOnTop(true, 'pop-up-menu');
    win.setContentProtection(this.host.settings().noteHidden);
    win.setIgnoreMouseEvents(true);
    win.mouse = false;
    // Its own page is on its way when we get here; nothing else ever loads in it.
    win.webContents.on('will-navigate', (e, url) => { if (url !== PAGES[frameName].url) e.preventDefault(); });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    if (frameName === 'dragnote-stage') this._stageMade(win); else this._noteMade(win);
  }

  _createStage() {
    this.stageReady = false;
    this.host.open(PAGES['dragnote-stage'].url, 'dragnote-stage');
  }

  // Never takes the focus: a click or a short drag leaves the app below as it was.
  _stageMade(win) {
    this.stage = win;
    this._bounds(win, place.idle(this.display.bounds));
    // Its page opens the corners' windows, and hears their mouse itself.
    win.webContents.setWindowOpenHandler(({ url, frameName }) => (url === 'about:blank' && /^corner--?\d+$/.test(frameName) ? {
      action: 'allow',
      overrideBrowserWindowOptions: { ...LOOK, title: 'Dragnote corner', focusable: false, width: 40, height: 40 },
    } : { action: 'deny' }));
    win.webContents.on('did-create-window', (w, { frameName }) => this._corner(w, Number(frameName.slice(7))));
  }

  _createNote() {
    if (this.noteReady && (!this.note || !this.note.isDestroyed())) return; // there, or on its way
    this.note = null;
    this.noteReady = new Promise((done) => { this._noteDrawn = done; });
    this.host.open(PAGES['dragnote-note'].url, 'dragnote-note');
  }

  _noteMade(win) {
    this.note = win;
    win.on('session-end', () => this.save()); // Windows is shutting down
    win.on('closed', () => {
      if (this.note !== win) return;
      this.note = this.noteReady = null;
      this.live = false;
      this.grab = null;
      // Alt+F4: the drop's window may still be big.
      if (this.on && this.isOpen) { this.save(); this._idle(); }
    });
  }

  _send(win, name, data) { if (win && !win.isDestroyed()) win.webContents.send(`note-${name}`, data); }

  _mouse(win, on) {
    if (!win || win.isDestroyed() || win.mouse === on) return;
    win.mouse = on;
    win.setIgnoreMouseEvents(!on);
  }

  _bounds(win, b) {
    const now = win.getBounds();
    if (['x', 'y', 'width', 'height'].some((k) => now[k] !== b[k])) win.setBounds(b);
  }

  // Esc during a drag, when no window of ours has the keyboard.
  _esc(on) {
    if (on === !!this.escOn) return;
    this.escOn = on;
    if (on) { try { this.escOn = globalShortcut.register('Escape', () => this._send(this.stage, 'cancel')); } catch { this.escOn = false; } }
    else globalShortcut.unregister('Escape');
  }

  // Main's cursor poller. Only numbers are compared while the cursor is elsewhere.
  tick(p, d) {
    if (!this.on || !this.stageReady) return;
    if (this.isOpen) {
      if (this.grab) this._drag(p, d);
      const r = this.rect;
      this._mouse(this.note, !!this.grab || (p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h));
    }
    const now = Date.now();
    if (now - this.asked >= ASK_MS) {
      this.asked = now;
      for (const [id, c] of this.corners) if (id !== this.armed) this.host.askFull(c.probe);
    }
    this._gates();
    if (this.state !== 'closed') return;
    if (this.armed !== null) {
      const c = this.corners.get(this.armed), { x, y } = c.bounds;
      if (!this._free(c)) this._disarm();
      else if (bulge.holds(p.x - x, p.y - y)) this.left = 0;
      else if (!this.left) this.left = now;
      else if (now - this.left >= GRACE_MS) this._disarm();
      if (this.armed !== null) return;
    }
    // The hint. It only shows: neither this nor being late with it changes what takes the mouse.
    const here = this.corners.get(d.id), c = place.corner(p, d.bounds);
    const level = here && this._free(here) ? c.level : 0;
    if (level === this.level) return;
    if (level && !this.level) { this._display(d.id); this._send(this.stage, 'look', this._look()); }
    this.level = level;
    this._send(this.stage, 'hint', level);
  }

  // The helper's answer.
  fullscreen({ x, y, on }) {
    for (const c of this.corners.values()) if (c.probe.x === x && c.probe.y === y) c.full = !!on;
    this._gates();
  }

  // ---- the corners ----

  _dropCorners() {
    for (const c of this.corners.values()) if (c.win && !c.win.isDestroyed()) c.win.destroy();
    this.corners.clear();
    this.armed = null;
  }

  // One for every screen, so the one the cursor comes to is there already.
  _corners() {
    if (this.state === 'pulling') { setTimeout(this.rebuild, 1000); return; } // it holds the mouse now
    this._disarm();
    this._dropCorners();
    if (!this.host.settings().noteDrag) return;
    for (const d of screen.getAllDisplays()) {
      const probe = screen.dipToScreenPoint({ x: d.bounds.x + 12, y: d.bounds.y + 12 }); // outside the 6 px, so the app is there
      this.corners.set(d.id, { win: null, bounds: d.bounds, probe, full: null }); // null: not known yet
    }
    this.asked = 0;
    this._send(this.stage, 'corners', [...this.corners.keys()]);
  }

  _corner(win, id) {
    const c = this.corners.get(id);
    if (!c) { win.destroy(); return; }
    c.win = win;
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.setAlwaysOnTop(true, 'pop-up-menu');
    win.setBounds(place.grab(c.bounds));
    win.setShape(bulge.region(false));
    win.setIgnoreMouseEvents(true);
    win.mouse = false;
    win.showInactive();
    this._gates();
  }

  _free(c) { return c.full === false && !this.host.busy(); }

  // Which corners take the mouse. This follows what is open or fullscreen, never the cursor.
  _gates() {
    for (const [id, c] of this.corners) this._mouse(c.win, this.state === 'closed' ? this._free(c) : this.state === 'pulling' && id === this.armed);
  }

  _arm(id) {
    const c = this.corners.get(id);
    if (this.armed === id) return;
    if (this.state !== 'closed' || !c || !c.win || !this._free(c)) { this._send(this.stage, 'arm', false); return; }
    this._disarm();
    c.win.setShape(bulge.region(true));
    this.armed = id;
    this.left = 0;
    this._display(id);
    this._send(this.stage, 'arm', true);
  }

  _disarm() {
    if (this.armed === null) return;
    const c = this.corners.get(this.armed);
    this.armed = null;
    if (c && c.win && !c.win.isDestroyed()) c.win.setShape(bulge.region(false));
    this.level = 0;
    this._send(this.stage, 'hint', 0);
    this._send(this.stage, 'arm', false);
    this._gates();
  }

  // The bulge is drawn on this screen.
  _display(id) {
    if (this.display.id === id) return;
    this.display = screen.getAllDisplays().find((d) => d.id === id) || this.display;
    this._bounds(this.stage, place.idle(this.display.bounds));
  }

  // Glass would blur its own picture once screen captures show the note: then it is solid.
  _look() { const l = this.host.look(); return { ...l, glass: l.glass && this.host.settings().noteHidden }; }

  look() { for (const w of [this.stage, this.note]) this._send(w, 'look', this._look()); }

  _capture(win, d) { if (win && !win.isDestroyed() && this._look().glass) this.host.capture(win, d); }

  // ---- moving and sizing: the cursor is polled anyway, and it can be on any screen

  _drag(p, d) {
    const { what, from, rect: r } = this.grab, dx = p.x - from.x, dy = p.y - from.y;
    const to = what === 'move' ? place.fit(d.workArea, r.x + dx, r.y + dy, r)
      : place.sized(screen.getDisplayMatching({ x: r.x, y: r.y, width: r.w, height: r.h }).workArea, r, what === 'bottom' ? 0 : dx, what === 'right' ? 0 : dy);
    this._put(to, d);
  }

  _put(to, d) {
    if (['x', 'y', 'w', 'h'].every((k) => to[k] === this.rect[k])) return;
    this.rect = this.last = to;
    this._bounds(this.note, place.around(to));
    this._send(this.note, 'moved', this.note.getBounds());
    if (d.id !== this.shownOn) { this.shownOn = d.id; this._capture(this.note, d); }
  }

  // A screen went away or changed: back onto one.
  _refit() {
    if (this.state !== 'open') return;
    const r = this.rect, d = screen.getDisplayMatching({ x: r.x, y: r.y, width: r.w, height: r.h });
    this._put(place.fit(d.workArea, r.x, r.y, r), d);
  }

  _message(name, data, from) {
    if ((from === this.note) !== FROM_NOTE.has(name)) return undefined;
    switch (name) {
      case 'stage-ready':
        this.stageReady = true;
        this.level = 0;
        this._send(this.stage, 'look', this._look());
        this.stage.showInactive();
        this._corners();
        // Ready and hidden from the start (1 to 2 MB): made when the hotkey is pressed,
        // it would come 30 to 60 ms late, and those keys would go to the other app.
        this._createNote();
        return undefined;
      case 'note-ready':
        this._send(this.note, 'look', this._look());
        return this._noteDrawn();
      case 'arm': return this._arm(data);
      case 'press':
        if (this.state !== 'closed' || this.armed === null) return undefined;
        this.state = 'pulling';
        this._grow();
        this._esc(true);
        this._createNote();
        return undefined;
      case 'cancel': // the page takes the drop back and says 'idle' when it is gone
        this._disarm();
        this._esc(false);
        return this._watchdog();
      case 'click': // still armed, as before the press
        if (this.state === 'pulling') { this.left = 0; this._idle(); }
        return undefined;
      case 'drop': {
        if (this.state !== 'pulling' || !data || !Number.isFinite(data.x) || !Number.isFinite(data.y)) return undefined;
        const b = this.display.bounds;
        return this._open(place.dropped(this.display.workArea, { x: b.x + data.x, y: b.y + data.y }, this.last || place.SIZE));
      }
      case 'reveal': return this._reveal();
      case 'spread': // the drop is the note now: the note's window draws itself, then the big one goes
        if (this.state === 'opening') this._send(this.note, 'own');
        return undefined;
      case 'painted':
        if (this.state !== 'opening') return undefined;
        this._send(this.stage, 'clear');
        return undefined;
      case 'held': // the big window draws the note: its own one fades out
        if (this.state !== 'closing') return undefined;
        this._send(this.note, 'hide');
        // That app has it by now. A click on something that takes no keyboard: back to the one before.
        if (!this.returned) this.host.returnKeyboard(this.note);
        this._send(this.stage, 'close');
        this.hideTimer = setTimeout(() => this._hideNote(), FADE_MS);
        return undefined;
      case 'idle': return this._idle();
      case 'close': return this.close();
      case 'loaded': if (this.loaded) this.loaded(); return undefined;
      case 'keyboard': // the user asks for it again
        if (this.isOpen) this._keyboard();
        return undefined;
      case 'text': return data ? this.notes.set(data.tab, data.text) : undefined;
      case 'tab':
        if (TABS.includes(data)) { this.place.tab = data; this.place.save(); }
        return undefined;
      case 'added': if (this.added) this.added(data); return undefined;
      case 'copy': if (typeof data === 'string' && RESULT.test(data)) this.host.writeClipboard(data); return undefined;
      case 'clear': case 'undo': // only Rough has them
        if (data === 'rough' && this.notes[name](data)) this._send(this.note, 'note', { tab: data, ...this.notes.view(data) });
        return undefined;
      case 'pin': this.pinned = data === true; return undefined;
      case 'grab':
        if (this.grab && !data) this.save();
        this.grab = this.state === 'open' && GRABS.includes(data) ? { what: data, from: screen.getCursorScreenPoint(), rect: this.rect } : null;
        return undefined;
    }
    return undefined;
  }

  // As big as the screen, for as long as the drop moves.
  _grow() {
    const b = place.stage(this.display.bounds);
    this._bounds(this.stage, b);
    this._send(this.stage, 'size', { w: b.width, h: b.height });
    this._capture(this.stage, this.display);
  }

  _watchdog() {
    clearTimeout(this.stuck);
    this.stuck = setTimeout(() => { if (this.state !== 'open') { this._hideNote(); if (!this.note) this.noteReady = null; if (this.stage) this.stage.webContents.reload(); this._idle(); } }, STUCK_MS);
  }

  // Small again. The note is open now, or nothing is.
  _idle() {
    clearTimeout(this.stuck);
    this._esc(false);
    if (this.stage && !this.stage.isDestroyed()) this._bounds(this.stage, place.idle(this.display.bounds));
    this.level = 0;
    const open = this.state === 'opening' && this.note && !this.note.isDestroyed() && this.note.isVisible();
    this.state = open ? 'open' : 'closed';
    if (!open) this._createNote(); // only if it is gone (Alt+F4)
    this._gates();
    this.host.changed();
    if (open && this.closeNext) this.close();
    this.closeNext = false;
    if (this.dripNext) this._drip();
  }

  _hideNote() {
    clearTimeout(this.hideTimer);
    this.live = false;
    if (!this.note || this.note.isDestroyed()) return;
    this._mouse(this.note, false);
    this.note.hide(); // and Windows gives the focus back to the app below
  }

  _open(rect) {
    this.state = 'opening';
    this.closeNext = false;
    this.pinned = false; // for as long as it is open
    this.grab = null;
    this.rect = this.last = rect;
    this._disarm();
    this._gates();
    this._esc(false);
    const b = this.display.bounds;
    this._send(this.stage, 'spread', { ...rect, x: rect.x - b.x, y: rect.y - b.y });
    this._watchdog();
    this.host.changed();
    this.entered = this._enter();
  }

  // The note takes the keyboard now, still unseen, so that nothing typed while the
  // drop spreads goes to the other app. First its text: keys come after it.
  async _enter() {
    await this.noteReady;
    if (this.state !== 'opening' || !this.note || this.note.isDestroyed()) return false;
    this._bounds(this.note, place.around(this.rect));
    this._send(this.note, 'look', this._look());
    const loaded = new Promise((done) => { this.loaded = done; });
    this.live = true;
    this._send(this.note, 'load', { tab: this.place.tab, notes: this.notes.load(), saved: !this.notes.failed });
    await loaded;
    if (this.state !== 'opening' || !this.note || this.note.isDestroyed()) return false;
    this.note.showInactive(); // the helper brings it forward: it has to see what was there before
    this.note.moveTop();
    this._keyboard();
    this.shownOn = this.display.id;
    this._capture(this.note, this.display);
    return true;
  }

  _keyboard() {
    this.host.takeKeyboard(this.note);
    clearTimeout(this.answer);
    this.answer = setTimeout(() => {
      if (!this.note || this.note.isDestroyed()) return;
      this._send(this.note, 'keyboard', false);
      this.note.focus(); // all that is left without the helper
    }, ANSWER_MS);
  }

  // The helper's answer, and again when the user brings the note forward.
  keyboard(id, ok) {
    if (!this.isOpen || !this.note || this.note.isDestroyed() || id !== this.host.windowId(this.note)) return;
    clearTimeout(this.answer);
    this._send(this.note, 'keyboard', ok);
  }

  async _reveal() {
    if (await this.entered && this.state === 'opening') this._send(this.note, 'show');
  }

  // ---- Save to Rough: the copied text goes to the end of it. No window opens and
  // the keyboard stays where it is; the tiny drop is shown only once it is saved.

  saveCopied() {
    if (!this.on) return;
    const read = this.host.readClipboard(); // now: the next copy is another press
    this.adding = this.adding.then(async () => {
      const c = await read;
      if (!this.on || !c || c.state !== 'text') return;
      const text = c.text.replace(/\r\n?/g, '\n').replace(/^\s*\n|\s+$/g, '');
      const now = Date.now(), again = c.seq === this.copied.seq && now - this.copied.at < AGAIN_MS;
      this.copied = { seq: c.seq, at: now };
      if (text && !again && await this._add(text)) this._drip();
    }).catch((e) => console.error('Dragnote: not added,', e.code || e.name));
  }

  // Two writers would lose text: while the note is open, its page adds it.
  async _add(text) {
    if (!this.live) return this.notes.append('rough', text);
    const ok = await new Promise((done) => {
      this.added = done;
      setTimeout(done, ADD_MS, false);
      this._send(this.note, 'add', text);
    });
    this.notes.flush();
    return ok === true && !this.notes.tabs.rough.dirty;
  }

  _drip() {
    this.dripNext = this.state !== 'closed' && this.state !== 'open'; // the big drop first
    if (this.dripNext || !this.stageReady) return;
    this._disarm();
    this._display(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id);
    this._send(this.stage, 'look', this._look());
    this._send(this.stage, 'drip');
  }

  toggle() {
    if (this.isOpen) this.close();
    else if (this.state === 'closed' && this.stageReady && !this.host.busy()) {
      this._disarm();
      this.display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      this._createNote();
      this._grow();
      const work = this.display.workArea, last = this.last;
      // On the screen with the cursor; the last place counts if it was on this one.
      const here = last && screen.getDisplayMatching({ x: last.x, y: last.y, width: last.w, height: last.h }).id === this.display.id;
      this._open(here ? place.fit(work, last.x, last.y, last) : place.fit(work, work.x + 60, work.y + 60, last || place.SIZE));
    }
  }

  // A mouse button went down somewhere (the helper watches while it is open).
  clicked(p) {
    if (!this.isOpen || this.pinned) return;
    const r = this.rect;
    if (p.x < r.x || p.x >= r.x + r.w || p.y < r.y || p.y >= r.y + r.h) this.close(true);
  }

  // `clicked`: by a click elsewhere, which may still be bringing that app forward.
  close(clicked = false) {
    if (this.isOpen) this.save();
    if (this.state === 'opening') { this.closeNext = true; return; } // it is there in a moment
    if (this.state !== 'open') return;
    this.state = 'closing';
    this.grab = null;
    clearTimeout(this.answer);
    this.returned = !clicked;
    if (!clicked) this.host.returnKeyboard(this.note); // at once, for what is typed next
    this.display = screen.getDisplayMatching({ x: this.rect.x, y: this.rect.y, width: this.rect.w, height: this.rect.h });
    this._grow();
    const b = this.display.bounds;
    this._send(this.stage, 'hold', { ...this.rect, x: this.rect.x - b.x, y: this.rect.y - b.y });
    this._watchdog();
    this.host.changed();
  }
}

module.exports = { Dragnote };
