// The settings window, in the style of island's flyout. It knows nothing of the
// panel: `host` is what main gives it.
//   host.payload()             what the page shows
//   host.set(patch)            change settings
//   host.action(name, value)   everything that is not a setting
//   host.hidden()              the window is gone
//   host.keepOpen()            true: losing the focus does not close it

const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const { placeAt } = require('../link');

const W = 360; // as wide as island's, which can take its place
const MARGIN = 12;
const FADE_OUT_MS = 120;

class SettingsWindow {
  constructor(host) {
    this.host = host;
    this.win = null;
    this.height = 640;
    this.shownAt = 0;
    this.hideTimer = null;
    this.ready = false;  // the page is drawn and has said how tall it is
    this.wanted = false; // to be shown as soon as it is
    this.at = null;      // where a link wants it, for the next show
    this.corner = null;  // where it was put for one: the top edge stays there
    const mine = (e) => this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
    ipcMain.handle('cc-settings-get', (e) => (mine(e) ? host.payload() : null));
    ipcMain.on('cc-settings-set', (e, patch) => { if (mine(e) && patch && typeof patch === 'object') host.set(patch); });
    ipcMain.on('cc-settings-action', (e, name, value) => {
      if (!mine(e)) return;
      if (name === 'hide') this.hide(); else host.action(name, value);
    });
    ipcMain.on('cc-settings-size', (e, h) => {
      if (!mine(e) || !Number.isFinite(h) || h < 100 || h > 3000) return;
      this.height = Math.ceil(h);
      this._fit();
      this.ready = true;
      if (this.wanted) this.show();
    });
  }

  get visible() { return !!this.win && !this.win.isDestroyed() && this.win.isVisible() && !this.hideTimer; }

  get bounds() { return this.win.getContentBounds(); }

  raise() { if (this.visible) this.win.moveTop(); }

  get position() { const { x, y } = this.win.getContentBounds(); return { x, y }; }

  get focused() { return this.visible && this.win.isFocused(); }

  _create() {
    this.win = new BrowserWindow({
      title: 'droplet settings',
      width: W, height: this.height, useContentSize: true,
      frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, show: false,
      backgroundMaterial: 'acrylic', backgroundColor: '#00000000', // as Windows' own flyouts
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    this.win.webContents.on('will-navigate', (e) => e.preventDefault());
    this.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.win.loadFile(path.join(__dirname, 'settings.html'));
    // The tray menu closing can take the focus right after showing; ignore that.
    this.win.on('blur', () => setTimeout(() => {
      if (this.visible && !this.win.isFocused() && Date.now() - this.shownAt > 400 && !this.host.keepOpen()) this.hide();
    }, 60));
    this.win.on('will-move', () => { this.corner = null; }); // dragged away
    this.win.on('closed', () => { this.win = null; this.ready = this.wanted = false; clearTimeout(this.hideTimer); this.hideTimer = null; this.host.hidden(); }); // Alt+F4
  }

  // In the middle of the screen: free of the panel in every position it can have.
  // Only a new height moves it once it is shown (it can be dragged).
  // With `corner` its top left is there instead, where island's settings were,
  // and stays there: too tall, it gets shorter and scrolls.
  _fit(d) {
    if (!this.win || this.win.isDestroyed()) return;
    const now = this.win.getContentBounds();
    const work = (d || screen.getDisplayMatching(now)).workArea;
    if (this.corner) return this._bounds(placeAt(work, this.corner, W, this.height, MARGIN));
    const height = Math.min(this.height, work.height - MARGIN * 2);
    return this._bounds(d
      ? { x: Math.round(work.x + (work.width - W) / 2), y: Math.round(work.y + (work.height - height) / 2), width: W, height }
      : { x: now.x, y: Math.max(work.y + MARGIN, Math.min(now.y, work.y + work.height - height - MARGIN)), width: W, height });
  }

  _bounds(b) {
    const now = this.win.getContentBounds();
    if (['x', 'y', 'width', 'height'].some((k) => b[k] !== now[k])) this.win.setContentBounds(b);
  }

  show(at) {
    if (at) this.at = at;
    if (!this.win || this.win.isDestroyed()) this._create();
    clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.wanted = !this.ready;
    if (this.wanted) return;
    this.update();
    const to = this.at;
    this.at = null;
    if (to || !this.win.isVisible()) {
      this.corner = to;
      this._fit(screen.getDisplayNearestPoint(to || screen.getCursorScreenPoint()));
    }
    this.shownAt = Date.now();
    this.win.show();
    this.win.focus();
    this._send('cc-settings-shown');
  }

  hide() {
    this.wanted = false;
    if (!this.visible) return;
    this._send('cc-settings-hiding');
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (this.win && !this.win.isDestroyed()) this.win.hide();
    }, FADE_OUT_MS);
    this.host.hidden();
  }

  // `extra` is news for this once: the answer to the keys just pressed.
  update(extra) { this._send('cc-settings', { ...this.host.payload(), ...extra }); }

  _send(channel, data) { if (this.win && !this.win.isDestroyed()) this.win.webContents.send(channel, data); }
}

module.exports = { SettingsWindow };
