// droplet: a macOS-style Control Center for Windows that falls from the top
// of the screen as a water drop and spreads into a panel.
//
// One transparent, always-on-top window at the top of the screen or at the
// taskbar. Opens with a hotkey, the tray icon, Win+A (if chosen), or by
// resting the cursor on the top edge of the screen (the hot zone).

const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, shell,
  nativeImage, nativeTheme, desktopCapturer, powerSaveBlocker, systemPreferences, net, clipboard } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Helper, fromPage } = require('./helper');
const edition = require('./edition');
const link = require('./link');
const island = require('./island');
const update = require('./update');
const { Store, goodKeys, seen } = require('./settings/store');
const { SettingsWindow } = require('./settings/window');
const { Dragnote } = require('./note');

const STORE = edition.isStore();
const WINDIR = process.env.WINDIR || 'C:\\Windows';

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
if (!STORE) app.setAppUserModelId('com.prahaar.droplet'); // the package has its own
// The window stays shown (transparent, click-through) while closed. Without
// this Chromium stops drawing it when another window covers it, and the next
// open waits for seconds (found in island, see its CLAUDE.md).
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const WIN_W = 420;
const PANEL_W = 340;
const PANEL_H = 332; // the main page
const WIN_H = 1000; // room for long pages, as far as the screen has it
// Hot zone: the top 3 px of the screen, from 540 px to 150 px left of the right
// edge. That keeps it clear of the minimize, maximize and close buttons.
// Mirrored when the panel opens top left.
const ZONE_LEFT = 540;
const ZONE_RIGHT = 150;
const ZONE_H = 3;
const ZONE_DWELL_MS = 150; // island's openDelay
const CLOSE_DELAY_MS = 120; // island's closeDelay
const LEAVE_PAD = 10;       // and its margin around the shape
const HINT_H = 40;         // from here up, the edge bulges to show the way
const TICK_MS = 16;

// Settings links the page may open. Nothing else is passed to the shell.
const SETTINGS_LINKS = {
  wifi: 'ms-settings:network-wifi',
  bluetooth: 'ms-settings:bluetooth',
  display: 'ms-settings:display',
  ...(STORE ? {} : { nightlight: 'ms-settings:nightlight' }),
  sound: 'ms-settings:sound',
  hotspot: 'ms-settings:network-mobilehotspot',
  location: 'ms-settings:privacy-location',
};

let win = null;
let tray = null;
let helper = null;
let state = 'closed'; // closed | opening | open | closing
let zoneSince = 0;
let zoneArmed = true; // the cursor must leave the zone before it opens again
let panelRect = null; // screen coords, sent by the page
let leaveSince = 0;
let held = false;      // a slider is being dragged
let mouseOn = null;    // whether the window takes the mouse
let hintSent = 0;
let clickedAway = 0;   // when a click outside last closed the panel
let afterClose = null; // runs when the panel is gone from the screen
let safe = null;       // where the cursor may be besides the panel without closing it
let entered = false;   // the cursor has been on the panel (or came from the hot zone)
let pinned = false;    // a password is being typed or a pairing question is open
let spot = null;       // where the panel is in the window, for the page
let taskbar = { autohide: true, edge: 'bottom', size: 48 }; // from the helper; size in pixels
const store = new Store(app.getPath('userData'), STORE);
let settings = store.values;
let settingsWin = null;
let note = null;         // Dragnote (note/index.js)
const HOTKEYS = { keys: 'hotkey', noteKeys: 'noteHotkey', noteSaveKeys: 'noteSave' }; // the keys, and what turns them on
const taken = { keys: false, noteKeys: false, noteSaveKeys: false }; // another app has our hotkeys
let recording = false;   // the settings window is listening for a new one
let blocker = null;      // Keep awake, until droplet quits
const hotZoneOn = () => (settings.hotZone === null ? taskbar.autohide : settings.hotZone);

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

function createWindow() {
  win = new BrowserWindow({
    width: WIN_W,
    height: WIN_H,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    type: 'toolbar', // not in Alt+Tab, since it stays shown
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setAlwaysOnTop(true, 'pop-up-menu');
  // Not in screenshots or screen shares: the glass captures the screen and
  // would otherwise blur its own picture (same as island).
  win.setContentProtection(true);
  setMouse(false);
  win.webContents.on('did-finish-load', () => {
    send('theme', look());
    place(screen.getPrimaryDisplay(), 'zone');
    win.showInactive();
    if (settings.note) note.start();
  });
  // Dragnote's pages share this one's process (note/index.js), so they go with it.
  win.webContents.on('render-process-gone', () => {
    note.stop();
    if (state !== 'closed') hidden();
    setTimeout(() => { if (!win.isDestroyed()) win.reload(); }, 1000);
  });
  win.loadFile('panel.html');
  win.on('blur', () => {
    // Going to the settings window is not leaving: it shows the panel beside it.
    setTimeout(() => { if ((state === 'open' || state === 'opening') && !win.isFocused() && !settingsWin.focused) close(); }, 60);
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const o = note.options(frameName, url);
    return o ? { action: 'allow', overrideBrowserWindowOptions: o } : { action: 'deny' };
  });
  win.webContents.on('did-create-window', (w, { frameName }) => note.created(w, frameName));
}

// Transparent parts never block clicks: the window takes the mouse only while
// the cursor is over the panel (Windows does not forward moves otherwise).
function setMouse(on) {
  if (mouseOn === on || !win || win.isDestroyed()) return;
  mouseOn = on;
  win.setIgnoreMouseEvents(!on);
  send('inside', on);
}

function inside(p, margin = 0, r = panelRect) {
  return !!r && p.x >= r.x - margin && p.x <= r.x + r.w + margin && p.y >= r.y - margin && p.y <= r.y + r.h + margin;
}

// Where to open. A visible taskbar has the tray icon to open from, so the panel
// comes out of the bar there; with a hidden one it falls from the top. The hot
// zone is at the top, so what it opens is there too.
function position(how) {
  const p = settings.position === 'auto' ? (taskbar.autohide ? 'top-right' : 'taskbar') : settings.position;
  return how === 'zone' && p === 'taskbar' ? 'top-right' : p;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// `clear`: a window the panel must not cover.
function place(d, how, clear) {
  const wa = d.workArea, s = d.bounds;
  const pos = position(how);
  let b;
  if (pos !== 'taskbar') {
    const left = pos === 'top-left';
    b = { x: left ? s.x + 6 : s.x + s.width - WIN_W - 6, y: wa.y, width: WIN_W, height: Math.min(WIN_H, wa.height) };
    spot = { origin: 'top', x: left ? 30 : WIN_W - PANEL_W - 30, top: 10 };
  } else {
    const { edge } = taskbar;
    const bar = Math.round(taskbar.size / screen.getPrimaryDisplay().scaleFactor);
    // Above our icon. In the overflow or on another screen: at the clock's end.
    const t = tray.getBounds();
    const cx = t.x + t.width / 2, cy = t.y + t.height / 2;
    // (While the bar hides, its icons are just past the screen's edge.)
    const here = t.width > 0 && cx >= s.x - bar && cx < s.x + s.width + bar && cy >= s.y - bar && cy < s.y + s.height + bar;
    if (edge === 'bottom' || edge === 'top') {
      const px = Math.round(clamp((here ? cx : s.x + s.width) - PANEL_W / 2, s.x + 12, s.x + s.width - PANEL_W - 12));
      const height = Math.min(WIN_H, s.height - bar);
      b = { x: px - 40, y: edge === 'top' ? s.y + bar : s.y + s.height - bar - height, width: WIN_W, height };
      spot = edge === 'top' ? { origin: 'top', x: 40, top: 10 } : { origin: 'bottom', x: 40, bottom: 10 };
    } else {
      const height = Math.min(WIN_H, s.height);
      const below = clamp(Math.round(s.y + s.height - (here ? cy : s.y + s.height) - PANEL_H / 2), 12, 40);
      b = { x: edge === 'left' ? s.x + bar : s.x + s.width - bar - WIN_W, y: s.y + s.height - height, width: WIN_W, height };
      spot = { origin: edge, x: edge === 'left' ? 10 : WIN_W - PANEL_W - 10, bottom: below };
    }
  }
  if (clear && (spot.origin === 'top' || spot.origin === 'bottom')) {
    const y = spot.top === undefined ? b.y + b.height - spot.bottom - PANEL_H : b.y + spot.top;
    b.x += Math.round(link.stepAside(d.workArea, { x: b.x + spot.x, y, width: PANEL_W, height: PANEL_H }, clear));
  }
  const now = win.getBounds();
  if (['x', 'y', 'width', 'height'].some((k) => b[k] !== now[k])) win.setBounds(b);
}

// Like island: the taskbar's theme unless one is chosen, and always solid when
// transparency effects are off.
const isDark = () => (settings.theme === 'auto' ? nativeTheme.shouldUseDarkColorsForSystemIntegratedUI : settings.theme === 'dark');
const windowsAccent = () => '#' + systemPreferences.getAccentColor().slice(0, 6);
function look() {
  return {
    dark: isDark(), glass: settings.look === 'glass' && !nativeTheme.prefersReducedTransparency, transparency: settings.transparency,
    accent: settings.accent, windowsAccent: windowsAccent(), buttons: settings.buttons, store: STORE,
  };
}

const sourceIds = new Map(); // display id -> desktopCapturer source id

async function sendCapture(d, to = win) {
  if (!look().glass) return;
  try {
    if (!sourceIds.has(d.id)) {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      sourceIds.clear();
      for (const s of sources) sourceIds.set(Number(s.display_id), s.id);
    }
    const sourceId = sourceIds.get(d.id);
    if (sourceId && !to.isDestroyed()) to.webContents.send(to === win ? 'capture' : 'note-capture', { sourceId, display: d.bounds, window: to.getBounds() });
  } catch (e) {
    console.error('glass:', e.message);
  }
}

// The helper reports clicks while the panel or the note is open.
function watchMouse() {
  helper.send(`mouse ${state === 'open' || state === 'opening' || note.isOpen ? 1 : 0}`);
}

// The keyboard for a window of ours, and back. The helper does it and says
// whether it worked: win.focus() can be refused, and isFocused() doesn't know.
const windowId = (w) => String(w.getNativeWindowHandle().readBigUInt64LE(0));
const takeKeyboard = (w) => helper.send(`focus ${windowId(w)}`);
const returnKeyboard = (w) => helper.send(`unfocus ${windowId(w)}`);

// What was copied last. The helper reads it, only when asked; null if it doesn't answer.
const clips = new Map(); // id -> who waits
let clipId = 0;
function readClipboard() {
  const id = String(++clipId);
  return new Promise((done) => {
    const end = (msg) => { clearTimeout(timer); clips.delete(id); done(msg && { state: msg.state, seq: msg.seq, text: Buffer.from(msg.text, 'base64').toString('utf8') }); };
    const timer = setTimeout(end, 2000, null); // too late then: the user has gone on
    clips.set(id, end);
    helper.send(`clip ${id}`);
  });
}

function open(how) {
  if (!win || note.pulling || state === 'open' || state === 'opening') return;
  afterClose = null;
  show(how, screen.getDisplayNearestPoint(screen.getCursorScreenPoint()));
}

function show(how, d) {
  state = 'opening';
  panelRect = null;
  const beside = settingsWin.visible; // to show a change: they keep the focus and stay in front
  place(d, how, beside ? settingsWin.bounds : null);
  if (beside) { win.showInactive(); settingsWin.raise(); } else { win.show(); win.focus(); }
  leaveSince = 0;
  // From the hot zone: the way along the edge to the panel is fine too. With
  // the hotkey or the tray the cursor is elsewhere, so it has to come here first.
  entered = how === 'zone';
  safe = entered ? { x: position(how) === 'top-left' ? d.bounds.x : d.bounds.x + d.bounds.width - ZONE_LEFT, y: d.bounds.y, w: ZONE_LEFT, h: 60 } : null;
  hintSent = 0;
  held = false;
  pinned = false;
  send('open', { ...look(), place: spot });
  sendCapture(d);
  watchMouse();
  helper.send('watch 1');
  helper.send('refresh');
}

// `clicked`: by a click elsewhere, which may still be bringing that app forward.
function close(clicked = false) {
  settingsWin.hide();
  if (state === 'closed' || state === 'closing') return;
  state = 'closing';
  zoneArmed = false;
  setMouse(false);
  // Back to the app before, unless another one has the keyboard already.
  if (clicked) setTimeout(() => returnKeyboard(win), 60); else returnKeyboard(win);
  watchMouse();
  helper.send('watch 0');
  send('close');
  // If the page never answers (crashed or stuck), hide anyway.
  setTimeout(() => { if (state === 'closing') hidden(); }, 1500);
}

function hidden() {
  state = 'closed';
  panelRect = null;
  if (afterClose) { const f = afterClose; afterClose = null; setTimeout(f, 60); } // once the last frame is gone
  // The window stays shown while closed, but it must not keep the keyboard.
  // win.blur() does nothing here; hiding makes Windows activate the app below.
  // (island saw clicks die after a hide with backgroundThrottling off; it is on.)
  if (win && !win.isDestroyed() && win.isFocused()) {
    win.hide();
    win.showInactive();
  }
}

// A mouse button went down somewhere (the helper watches while open). The
// window often has no focus, so `blur` alone misses clicks elsewhere.
function clicked() {
  if ((state !== 'open' && state !== 'opening') || held || !panelRect || settingsWin.visible) return;
  if (inside(screen.getCursorScreenPoint())) return;
  clickedAway = Date.now();
  close(true);
}

function toggle(how) {
  if (state === 'open' || state === 'opening') close();
  else open(how);
}

// Cursor poller: the hot zone, and closing when the panel never got focus
// (Windows can refuse focus to a window that opens without a click or key).
function tick() {
  const p = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(p);
  const dy = p.y - d.bounds.y;
  const dx = position('zone') === 'top-left' ? p.x - d.bounds.x : d.bounds.x + d.bounds.width - p.x;
  const inRange = dx >= ZONE_RIGHT && dx <= ZONE_LEFT;
  const inZone = inRange && dy < ZONE_H;
  const now = Date.now();
  const isOpen = state === 'open' || state === 'opening';

  note.tick(p, d);
  setMouse(isOpen && (held || inside(p, 12)));

  if (!inZone || note.pulling) { zoneSince = 0; zoneArmed = true; }
  if (hotZoneOn() && state === 'closed') {
    const level = inRange && zoneArmed && !note.pulling && dy < HINT_H ? Math.round((1 - dy / HINT_H) * 50) / 50 : 0;
    if (level !== hintSent) {
      if (!hintSent) place(d, 'zone');
      hintSent = level;
      send('hint', { level, place: spot });
    }
    if (inZone && zoneArmed && !note.pulling) {
      if (!zoneSince) { zoneSince = now; sendCapture(d); } // a head start for the glass
      else if (now - zoneSince >= ZONE_DWELL_MS) { zoneArmed = false; open('zone'); }
    }
  }

  // Close when the cursor leaves, like island.
  if (state === 'open' && panelRect) {
    if (inside(p)) { entered = true; safe = null; }
    if (!entered || held || pinned || settingsWin.visible || inside(p, LEAVE_PAD) || inside(p, LEAVE_PAD, safe)) leaveSince = 0;
    else if (!leaveSince) leaveSince = now;
    else if (now - leaveSince > CLOSE_DELAY_MS) close();
  }
}

// ---- settings ----------------------------------------------------------------

let registered = [];
function setHotkey() {
  for (const k of registered) globalShortcut.unregister(k);
  registered = [];
  const run = { keys: () => toggle('key'), noteKeys: () => note.toggle(), noteSaveKeys: () => note.saveCopied() };
  for (const [keys, on] of Object.entries(HOTKEYS)) {
    taken[keys] = false;
    if (!settings[on] || (keys !== 'keys' && !settings.note) || recording) continue;
    if (tryKeys(settings[keys], run[keys])) registered.push(settings[keys]);
    else { taken[keys] = true; console.error(`${settings[keys]} is taken by another app`); }
  }
}
function tryKeys(keys, run = () => {}) {
  try { return !registered.includes(keys) && globalShortcut.register(keys, run); } catch { return false; }
}

// Dragnote's folder. Inside a package Windows keeps it somewhere else than its
// path says; Explorer needs the real one.
function openNotes() {
  try {
    fs.mkdirSync(note.dir, { recursive: true });
    shell.openPath(fs.realpathSync.native(note.dir));
  } catch (e) {
    console.error('Dragnote: its folder,', e.code);
  }
}

// Windows starts it as electron.exe <project dir> while it is not packaged.
const loginItem = () => ({ path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] });

// In the Store package it is Windows' startup task, which the helper switches.
let startupTask = '';
const startsWithWindows = () => (STORE ? /^Enabled/.test(startupTask) : app.getLoginItemSettings(loginItem()).openAtLogin);
function startWithWindows(on) {
  if (!STORE) return app.setLoginItemSettings({ ...loginItem(), openAtLogin: on });
  // Switched off in Windows: only Windows can switch it on again.
  if (on && /^DisabledBy/.test(startupTask)) return shell.openExternal('ms-settings:startupapps');
  return helper.send(`startup ${on ? 1 : 0}`);
}

// GitHub edition only; the Store updates its own. update.js limits it to once a day.
let updates = null;
async function checkUpdates() {
  if (updates && settings.updates && await updates.check()) settingsWin.update();
}

const findIsland = () => island.find({ hasLink: (url) => !!app.getApplicationNameForProtocol(url) });

// Island's settings where ours are, then ours go: it should feel like one window.
function openIsland() {
  const found = findIsland();
  if (!found) return settingsWin.update();
  const at = settingsWin.position;
  if (found.how === 'link') shell.openExternal(island.settingsLink(at.x, at.y));
  else if (found.how === 'store') execFile(path.join(WINDIR, 'explorer.exe'), [found.target], () => {}); // explorer always says it failed
  else execFile(found.target, [], () => {});
  return setTimeout(() => settingsWin.hide(), 150);
}

// Control Center off: nothing may stay behind. Quitting ends the helper, and
// with it the keyboard hook; the startup entry goes first.
let startupTold = null;
async function turnOff() {
  if (STORE && helper.send('startup 0')) await new Promise((done) => { startupTold = done; setTimeout(done, 2000); });
  else if (!STORE) startWithWindows(false);
  app.quit();
}

function settingsPayload() {
  return {
    values: settings, store: STORE, dark: nativeTheme.shouldUseDarkColors, windowsAccent: windowsAccent(),
    windowsTransparency: !nativeTheme.prefersReducedTransparency, hotZone: hotZoneOn(), taken,
    startWithWindows: startsWithWindows(), island: !!findIsland(),
    newVersion: updates && settings.updates ? updates.available : '', version: require('./package.json').version,
  };
}

// Everything that has to follow a changed setting.
function apply(old) {
  const changed = (...keys) => keys.some((k) => String(old[k]) !== String(settings[k]));
  if (changed('theme')) nativeTheme.themeSource = settings.theme === 'auto' ? 'system' : settings.theme;
  if (changed('look', 'transparency', 'theme', 'accent', 'buttons')) send('theme', look());
  if (changed('look', 'transparency', 'theme', 'accent')) note.look();
  if (changed('note')) { if (settings.note) note.start(); else note.stop(); }
  if (changed('noteDrag', 'noteHidden')) note.refresh();
  if (changed('look') && state !== 'closed') sendCapture(screen.getDisplayMatching(win.getBounds()));
  if (changed('note', ...Object.keys(HOTKEYS), ...Object.values(HOTKEYS))) { setHotkey(); tray.setToolTip(tip()); }
  if (changed('updates')) checkUpdates();
  if (changed('winA')) helper.send(`wina ${settings.winA ? 1 : 0}`);
  if (changed('hotZone') && hintSent) { hintSent = 0; send('hint', { level: 0 }); }
  // The panel comes out to show the change. For a new position it drops again.
  const isOpen = state === 'open' || state === 'opening';
  if (settingsWin.visible && (isOpen ? changed('position') : seen(old, settings))) show('key', screen.getDisplayMatching(settingsWin.bounds));
  settingsWin.update();
}

function set(patch) {
  const old = settings;
  settings = store.update(patch);
  apply(old);
}

settingsWin = new SettingsWindow({
  payload: settingsPayload,
  set,
  action(name, value) {
    switch (name) {
      case 'hotZone': // back to the default choice, following the taskbar, when they agree
        return set({ hotZone: !!value === taskbar.autohide ? null : !!value });
      case 'startup':
        startWithWindows(!!value);
        return settingsWin.update();
      case 'reset': {
        const old = settings;
        settings = store.reset();
        return apply(old);
      }
      case 'island': return openIsland();
      case 'install': return shell.openExternal(island.STORE_PAGE);
      case 'off': return turnOff();
      case 'download': return shell.openExternal(update.PAGE);
      case 'record':
        if (recording !== !!value) { recording = !!value; setHotkey(); }
        return undefined;
      case 'notes': return openNotes();
      case 'keys': case 'noteKeys': case 'noteSaveKeys': {
        if (!goodKeys(value)) return settingsWin.update({ keysResult: { ok: false, why: 'weak' } });
        const mine = { [name]: value, [HOTKEYS[name]]: true };
        const ours = Object.keys(HOTKEYS).some((k) => k !== name && settings[k] === value); // let go of while recording
        const free = !ours && tryKeys(value);
        if (free) globalShortcut.unregister(value); // only a test; setHotkey takes it
        recording = false;
        if (free) set(mine);
        setHotkey();
        return settingsWin.update({ keysResult: { ok: free, why: ours ? 'ours' : 'taken', keys: value } });
      }
    }
    return undefined;
  },
  hidden() {
    if (recording) { recording = false; setHotkey(); }
    close(); // the panel was only there to show the changes
  },
  keepOpen: () => win.isFocused(),
});

note = new Dragnote({
  look,
  dir: app.getPath('userData'),
  settings: () => settings,
  open: (url, name) => win.webContents.executeJavaScript(`void window.open(${JSON.stringify(url)}, ${JSON.stringify(name)})`).catch(() => {}),
  capture: (to, d) => sendCapture(d, to),
  busy: () => state !== 'closed',
  askFull: (p) => helper.send(`full ${p.x} ${p.y}`),
  changed: () => { if (helper) watchMouse(); },
  readClipboard,
  writeClipboard: (text) => clipboard.writeText(text),
  windowId,
  takeKeyboard,
  returnKeyboard,
});

// Only the settings. The panel stays as it is until a change is worth seeing (apply).
function openSettings(at) {
  settingsWin.show(at);
}

// From a link, which any website can call: opening is all it does (link.js).
function openLink(l) {
  if (!l) return;
  if (l.what === 'open') open('tray');
  else openSettings('x' in l ? { x: l.x, y: l.y } : null);
}

const tip = () => (settings.hotkey ? `droplet (${settings.keys})` : 'droplet');

function buildTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip(tip());
  // Pressing the icon while open already closed the panel as a click outside.
  tray.on('click', () => { if (settings.trayClick && Date.now() - clickedAway > 500) toggle('tray'); });
  const menu = Menu.buildFromTemplate([
    { label: 'Open', click: () => open('tray') },
    { label: 'Settings', click: () => openSettings() },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
  tray.on('right-click', () => tray.popUpContextMenu(menu));
}

function startHelper() {
  helper = new Helper({ store: STORE });
  helper.on('message', (msg) => {
    switch (msg.type) {
      case 'down': note.clicked(screen.getCursorScreenPoint()); return clicked();
      case 'focus': return note.keyboard(msg.window, msg.ok === true);
      case 'clip': if (clips.has(msg.id)) clips.get(msg.id)(msg); return;
      case 'full': return note.fullscreen(msg);
      case 'wina': return toggle('key');
      case 'taskbar': taskbar = msg; return;
      case 'startup': startupTask = msg.state; settingsWin.update(); if (startupTold) startupTold(); return;
      // Wi-Fi or a Bluetooth device came or went: { kind, name, connected }.
      // The helper tells island itself; droplet shows nothing (CLAUDE.md).
      case 'event': return;
      default: send('state', msg);
    }
  });
  helper.on('error', (e) => console.error('helper:', e.message));
  helper.on('ready', () => {
    if (settings.winA) helper.send('wina 1');
    if (STORE) helper.send('startup');
    if (state === 'open' || state === 'opening') { helper.send('watch 1'); helper.send('refresh'); }
    watchMouse();
  });
  helper.start();
}

// ---- page -> main ----------------------------------------------------------

ipcMain.on('cmd', (_e, cmd) => {
  if (typeof cmd === 'string' && cmd.length < 200 && fromPage(cmd)) helper.send(cmd);
});

ipcMain.on('opened', () => { if (state === 'opening') state = 'open'; });
ipcMain.on('closed', () => { if (state === 'closing') hidden(); });
ipcMain.on('close', () => close());
ipcMain.on('hold', (_e, on) => { held = !!on; });
ipcMain.on('pin', (_e, on, typing) => {
  pinned = !!on;
  // A password goes to this field, never to another app. Not when the user is
  // elsewhere by now: then a wrong password must not pull them back.
  if (on && typing && inside(screen.getCursorScreenPoint())) takeKeyboard(win);
  // Done typing with the cursor elsewhere: stay, so the result can be seen.
  if (!on && !inside(screen.getCursorScreenPoint())) entered = false;
});

ipcMain.on('panel-rect', (_e, r) => {
  if (!win || !r || ![r.x, r.y, r.w, r.h].every(Number.isFinite)) return;
  const b = win.getBounds();
  const next = { x: b.x + r.x, y: b.y + r.y, w: r.w, h: r.h };
  // A shorter page can leave the cursor outside; don't close because of that.
  const p = screen.getCursorScreenPoint();
  if (inside(p) && !inside(p, 0, next)) safe = panelRect;
  panelRect = next;
});

ipcMain.on('settings-link', (_e, key) => {
  const url = SETTINGS_LINKS[key];
  if (url) { shell.openExternal(url); close(); }
});

// Buttons that start something, once the panel is out of the way.
const RUN = {
  snip: () => shell.openExternal('ms-screenclip:'),
  calc: () => shell.openExternal('ms-calculator:'),
  lock: () => execFile(path.join(WINDIR, 'System32', 'rundll32.exe'), ['user32.dll,LockWorkStation']),
};
ipcMain.on('run', (_e, key) => {
  if (!Object.hasOwn(RUN, key)) return;
  close();
  afterClose = RUN[key];
});

ipcMain.on('awake', (_e, on) => {
  if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
  else if (!on && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
  send('state', { type: 'awake', on: blocker !== null });
});

ipcMain.on('settings', () => openSettings());

// ---- start -------------------------------------------------------------------

app.on('second-instance', (_e, argv) => {
  const l = link.fromArgs(argv);
  if (l === undefined) open('tray'); else openLink(l);
});

app.whenReady().then(() => {
  settings = store.load();
  if (settings.theme !== 'auto') nativeTheme.themeSource = settings.theme;
  createWindow();
  buildTray();
  startHelper();
  setHotkey();
  // Also fires when the taskbar starts or stops hiding: the work area changes.
  screen.on('display-metrics-changed', () => helper.send('taskbar'));
  setInterval(tick, TICK_MS);
  if (!STORE) {
    link.restore(app);
    updates = new update.Updates({ dir: app.getPath('userData'), version: require('./package.json').version, fetch: net.fetch.bind(net) });
    setTimeout(checkUpdates, 60 * 1000);
    setInterval(checkUpdates, 60 * 60 * 1000);
  }
  const relook = () => { send('theme', look()); note.look(); settingsWin.update(); };
  nativeTheme.on('updated', relook);
  systemPreferences.on('accent-color-changed', relook);
  const l = link.fromArgs(process.argv);
  if (l) setTimeout(() => openLink(l), 600);
  else if (process.argv.includes('--open')) setTimeout(() => open('key'), 600);
});

app.on('window-all-closed', (e) => e.preventDefault());
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  store.flush();
  note.stop();
  if (helper) helper.stop();
});
