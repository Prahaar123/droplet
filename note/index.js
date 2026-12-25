// Dragnote: a note pulled out of the top left corner of the screen as a drop.
//
// Two windows. The stage has the drop: a small square in the corner, as big as
// the screen only while the drop moves. The note is a window of its own, made
// when a drag starts and gone a while after it closes. `host` is what main gives:
//   host.look()               colours and glass
//   host.capture(win, d)      sends win the screen's picture, with Glass on
//   host.busy()               the Control Center is open: the corner is off
//   host.askFull(x, y)        asks the helper whether a fullscreen app is there
//   host.changed()            the note opened or closed

const { BrowserWindow, globalShortcut, ipcMain, screen } = require('electron');
const path = require('path');
const place = require('./place');

const KEYS = 'Ctrl+Alt+N';
const ASK_MS = 250;       // how often to ask about fullscreen, near the corner only
const STUCK_MS = 1500;    // a page that doesn't answer never leaves a big window behind
const NOTE_LIVES_MS = 30000; // the closed note's window, for a quick second look
const FADE_MS = 80;

class Dragnote {
  constructor(host) {
    this.host = host;
    this.state = 'closed'; // closed | pulling | opening | open | closing
    this.stage = null;
    this.note = null;
    this.on = false;
    this.last = null;      // where the note last was, for the hotkey
    this.pinned = false;
    this.asked = 0;
    this.full = true;      // until the helper has said otherwise
    this.level = 0;
    ipcMain.on('note', (e, name, data) => {
      const from = [this.stage, this.note].find((w) => w && !w.isDestroyed() && w.webContents === e.sender);
      if (from) this._message(name, data, from);
    });
  }

  get pulling() { return this.state === 'pulling'; }
  get isOpen() { return this.state === 'open' || this.state === 'opening'; }

  start() {
    if (this.on) return;
    this.on = true;
    this.display = screen.getPrimaryDisplay();
    this._createStage();
    try { this.keys = globalShortcut.register(KEYS, () => this.toggle()); } catch { this.keys = false; }
    if (!this.keys) console.error(`${KEYS} is taken by another app`);
  }

  stop() {
    this.on = false;
    if (this.keys) globalShortcut.unregister(KEYS);
    this.keys = false;
    this._esc(false);
    clearTimeout(this.stuck);
    clearTimeout(this.noteTimer);
    for (const w of [this.stage, this.note]) if (w && !w.isDestroyed()) w.destroy();
    this.stage = this.note = null;
    this.state = 'closed';
    this.host.changed();
  }

  _window(bounds, page, more) {
    const win = new BrowserWindow({
      ...bounds, title: 'Dragnote', show: false, frame: false, transparent: true, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false,
      alwaysOnTop: true, type: 'toolbar', backgroundColor: '#00000000', ...more,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    win.setAlwaysOnTop(true, 'pop-up-menu');
    win.setContentProtection(true);
    win.setIgnoreMouseEvents(true);
    win.mouse = false;
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.loadFile(path.join(__dirname, page));
    return win;
  }

  _createStage() {
    // Never takes the focus: a click or a short drag leaves the app below as it was.
    const win = this.stage = this._window(place.idle(this.display.bounds), 'stage.html', { focusable: false });
    this.stageReady = false;
    win.webContents.on('render-process-gone', () => {
      if (this.stage !== win) return;
      win.destroy();
      this._esc(false);
      if (this.note && !this.note.isDestroyed()) this.note.destroy();
      this.note = null;
      this.state = 'closed';
      this.host.changed();
      setTimeout(() => { if (this.on) this._createStage(); }, 1000);
    });
  }

  _createNote() {
    clearTimeout(this.noteTimer);
    if (this.note && !this.note.isDestroyed()) return;
    this.noteReady = new Promise((done) => { this._noteDrawn = done; });
    this.note = this._window({ x: 0, y: 0, width: 400, height: 400 }, 'note.html');
    this.note.on('closed', () => {
      // Alt+F4: the drop's window may still be big.
      if (this.isOpen) this._idle();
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
      const r = this.rect;
      this._mouse(this.note, p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h);
    }
    if (this.state !== 'closed') return;
    const c = place.corner(p, d.bounds);
    const now = Date.now();
    if (!c.near) { this.asked = 0; this.full = true; }
    else if (now - this.asked >= ASK_MS && !this.stage.mouse) {
      this.asked = now;
      // In the corner's own window, but outside the part that takes the mouse.
      this.host.askFull(screen.dipToScreenPoint({ x: d.bounds.x + 12, y: d.bounds.y + 12 }));
    }
    const free = c.near && !this.full && !this.host.busy();
    if (free && d.id !== this.display.id) {
      this.display = d;
      this._bounds(this.stage, place.idle(d.bounds));
    }
    this._mouse(this.stage, free && c.on);
    const level = free ? c.level : 0;
    if (level !== this.level) {
      if (level && !this.level) this._send(this.stage, 'look', this.host.look());
      this.level = level;
      this._send(this.stage, 'hint', level);
    }
  }

  // The helper's answer.
  fullscreen(on) { this.full = !!on; }

  look() { for (const w of [this.stage, this.note]) this._send(w, 'look', this.host.look()); }

  _message(name, data, from) {
    if (from === this.note && name !== 'note-ready' && name !== 'painted' && name !== 'close') return undefined;
    switch (name) {
      case 'stage-ready':
        this.stageReady = true;
        this.level = 0;
        this._send(this.stage, 'look', this.host.look());
        this.stage.showInactive();
        return undefined;
      case 'note-ready':
        this._send(this.note, 'look', this.host.look());
        return this._noteDrawn();
      case 'press':
        if (this.state !== 'closed') return undefined;
        this.state = 'pulling';
        this._grow();
        this._esc(true);
        this._createNote();
        return undefined;
      case 'cancel': // the page takes the drop back and says 'idle' when it is gone
        this._mouse(this.stage, false);
        this._esc(false);
        return this._watchdog();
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
        this._send(this.stage, 'close');
        this.hideTimer = setTimeout(() => this._hideNote(), FADE_MS);
        return undefined;
      case 'idle': return this._idle();
      case 'close': return this.close();
    }
    return undefined;
  }

  // As big as the screen, for as long as the drop moves.
  _grow() {
    const b = place.stage(this.display.bounds);
    this._bounds(this.stage, b);
    this._send(this.stage, 'size', { w: b.width, h: b.height });
    this.host.capture(this.stage, this.display);
  }

  _watchdog() {
    clearTimeout(this.stuck);
    this.stuck = setTimeout(() => { if (this.state !== 'open') { this._hideNote(); this.stage.webContents.reload(); this._idle(); } }, STUCK_MS);
  }

  // Small again. The note is open now, or nothing is.
  _idle() {
    clearTimeout(this.stuck);
    this._esc(false);
    this._mouse(this.stage, false);
    this._bounds(this.stage, place.idle(this.display.bounds));
    this.level = 0;
    const open = this.state === 'opening' && this.note && !this.note.isDestroyed() && this.note.isVisible();
    this.state = open ? 'open' : 'closed';
    if (!open) {
      clearTimeout(this.noteTimer);
      this.noteTimer = setTimeout(() => { if (this.state === 'closed' && this.note && !this.note.isDestroyed()) this.note.destroy(); }, NOTE_LIVES_MS);
    }
    this.host.changed();
    if (open && this.closeNext) this.close();
    this.closeNext = false;
  }

  _hideNote() {
    clearTimeout(this.hideTimer);
    if (!this.note || this.note.isDestroyed()) return;
    this._mouse(this.note, false);
    this.note.hide(); // and Windows gives the focus back to the app below
  }

  _open(rect) {
    this.state = 'opening';
    this.closeNext = false;
    this.rect = this.last = rect;
    this._mouse(this.stage, false);
    this._esc(false);
    const b = this.display.bounds;
    this._send(this.stage, 'spread', { ...rect, x: rect.x - b.x, y: rect.y - b.y });
    this._watchdog();
    this.host.changed();
  }

  async _reveal() {
    if (this.state !== 'opening') return;
    await this.noteReady;
    if (this.state !== 'opening' || !this.note || this.note.isDestroyed()) return;
    this._bounds(this.note, place.around(this.rect));
    this._send(this.note, 'look', this.host.look());
    this.note.show();
    this.note.focus();
    this.note.moveTop();
    this._send(this.note, 'show');
    this.host.capture(this.note, this.display);
  }

  toggle() {
    if (this.isOpen) this.close();
    else if (this.state === 'closed' && this.stageReady && !this.host.busy()) {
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
    if (p.x < r.x || p.x >= r.x + r.w || p.y < r.y || p.y >= r.y + r.h) this.close();
  }

  close() {
    if (this.state === 'opening') { this.closeNext = true; return; } // it is there in a moment
    if (this.state !== 'open') return;
    this.state = 'closing';
    this.display = screen.getDisplayMatching({ x: this.rect.x, y: this.rect.y, width: this.rect.w, height: this.rect.h });
    this._grow();
    const b = this.display.bounds;
    this._send(this.stage, 'hold', { ...this.rect, x: this.rect.x - b.x, y: this.rect.y - b.y });
    this._watchdog();
    this.host.changed();
  }
}

module.exports = { Dragnote };
