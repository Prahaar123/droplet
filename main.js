// droplet: a macOS-style Control Center for Windows that falls from the top
// of the screen as a water drop and spreads into a panel.
//
// One transparent, always-on-top window at the top of the screen or at the
// taskbar. Opens with Ctrl+Alt+C, the tray icon, Win+A (if chosen), or by
// resting the cursor on the top edge of the screen (the hot zone).

const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, shell,
  nativeImage, nativeTheme, desktopCapturer } = require('electron');
const fs = require('fs');
const path = require('path');
const { Helper } = require('./helper');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.setAppUserModelId('com.prahaar.droplet');
// The window stays shown (transparent, click-through) while closed. Without
// this Chromium stops drawing it when another window covers it, and the next
// open waits for seconds (found in island, see its CLAUDE.md).
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const WIN_W = 420;
const PANEL_W = 340;
const PANEL_H = 332; // the main page
const WIN_H = 1000; // room for long pages, as far as the screen has it
const HOTKEY = 'Ctrl+Alt+C';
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
  nightlight: 'ms-settings:nightlight',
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
let settings = {
  look: 'solid',       // 'solid' | 'glass'
  position: 'auto',    // 'auto' (follows the taskbar) | 'top-right' | 'top-left' | 'taskbar'
  hotkey: true,
  trayClick: true,
  winA: false,
  hotZone: null,       // null: on when the taskbar hides itself
};
const hotZoneOn = () => (settings.hotZone === null ? taskbar.autohide : settings.hotZone);

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch { /* first run */ }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.error('settings:', e.message);
  }
}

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
  });
  win.loadFile('panel.html');
  win.on('blur', () => {
    if (state === 'open' || state === 'opening') close();
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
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

function place(d, how) {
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
  const now = win.getBounds();
  if (['x', 'y', 'width', 'height'].some((k) => b[k] !== now[k])) win.setBounds(b);
}

// Like island: the taskbar's theme, and always solid when transparency effects are off.
function look() {
  return { dark: nativeTheme.shouldUseDarkColorsForSystemIntegratedUI, glass: settings.look === 'glass' && !nativeTheme.prefersReducedTransparency };
}

const sourceIds = new Map(); // display id -> desktopCapturer source id

async function sendCapture(d) {
  if (!look().glass) return;
  try {
    if (!sourceIds.has(d.id)) {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      sourceIds.clear();
      for (const s of sources) sourceIds.set(Number(s.display_id), s.id);
    }
    const sourceId = sourceIds.get(d.id);
    if (sourceId) send('capture', { sourceId, display: d.bounds, window: win.getBounds() });
  } catch (e) {
    console.error('glass:', e.message);
  }
}

function open(how) {
  if (!win || state === 'open' || state === 'opening') return;
  state = 'opening';
  afterClose = null;
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  place(d, how);
  win.show();
  win.focus();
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
  helper.send('mouse 1');
  helper.send('watch 1');
  helper.send('refresh');
}

function close() {
  if (state === 'closed' || state === 'closing') return;
  state = 'closing';
  zoneArmed = false;
  setMouse(false);
  helper.send('mouse 0');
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
  if ((state !== 'open' && state !== 'opening') || held || !panelRect) return;
  if (inside(screen.getCursorScreenPoint())) return;
  clickedAway = Date.now();
  close();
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

  setMouse(isOpen && (held || inside(p, 12)));

  if (!inZone) { zoneSince = 0; zoneArmed = true; }
  if (hotZoneOn() && state === 'closed') {
    const level = inRange && zoneArmed && dy < HINT_H ? Math.round((1 - dy / HINT_H) * 50) / 50 : 0;
    if (level !== hintSent) {
      if (!hintSent) place(d, 'zone');
      hintSent = level;
      send('hint', { level, place: spot });
    }
    if (inZone && zoneArmed) {
      if (!zoneSince) { zoneSince = now; sendCapture(d); } // a head start for the glass
      else if (now - zoneSince >= ZONE_DWELL_MS) { zoneArmed = false; open('zone'); }
    }
  }

  // Close when the cursor leaves, like island.
  if (state === 'open' && panelRect) {
    if (inside(p)) { entered = true; safe = null; }
    if (!entered || held || pinned || inside(p, LEAVE_PAD) || inside(p, LEAVE_PAD, safe)) leaveSince = 0;
    else if (!leaveSince) leaveSince = now;
    else if (now - leaveSince > CLOSE_DELAY_MS) close();
  }
}

function setHotkey() {
  globalShortcut.unregister(HOTKEY);
  if (settings.hotkey && !globalShortcut.register(HOTKEY, () => toggle('key'))) console.error(`${HOTKEY} is taken by another app`);
}

function set(key, value) {
  settings[key] = value;
  saveSettings();
  if (key === 'look') send('theme', look());
  if (key === 'hotkey') setHotkey();
  if (key === 'winA') helper.send(`wina ${value ? 1 : 0}`);
  if (key === 'hotZone' && hintSent) { hintSent = 0; send('hint', { level: 0 }); }
}

function buildTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip(`droplet (${HOTKEY})`);
  // Pressing the icon while open already closed the panel as a click outside.
  tray.on('click', () => { if (settings.trayClick && Date.now() - clickedAway > 500) toggle('tray'); });
  const pick = (key, list) => list.map(([value, label]) => ({
    label, type: 'radio', checked: settings[key] === value, click: () => set(key, value),
  }));
  const check = (key, label) => ({ label, type: 'checkbox', checked: settings[key], click: (item) => set(key, item.checked) });
  const menu = () => Menu.buildFromTemplate([
    { label: 'Open', click: () => open('tray') },
    { type: 'separator' },
    {
      label: 'Position',
      submenu: pick('position', [['auto', 'Follow the taskbar'], ['top-right', 'Top right'], ['top-left', 'Top left'], ['taskbar', 'At the taskbar']]),
    },
    {
      label: 'Open with',
      submenu: [
        check('hotkey', HOTKEY),
        check('trayClick', 'Tray icon'),
        {
          label: 'Top edge of the screen', type: 'checkbox', checked: hotZoneOn(),
          // Back to the default choice: follow the taskbar again.
          click: (item) => set('hotZone', item.checked === taskbar.autohide ? null : item.checked),
        },
        check('winA', 'Win+A, instead of Quick Settings'),
      ],
    },
    { label: 'Background', submenu: pick('look', [['solid', 'Solid'], ['glass', 'Glass']]) },
    {
      label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
  tray.on('right-click', () => tray.popUpContextMenu(menu()));
}

function startHelper() {
  helper = new Helper();
  helper.on('message', (msg) => {
    switch (msg.type) {
      case 'down': return clicked();
      case 'wina': return toggle('key');
      case 'taskbar': taskbar = msg; return;
      // Wi-Fi or a Bluetooth device came or went: { kind, name, connected }.
      // For island's peeks after the port; droplet shows nothing (CLAUDE.md).
      case 'event': return;
      default: send('state', msg);
    }
  });
  helper.on('error', (e) => console.error('helper:', e.message));
  helper.on('ready', () => {
    if (settings.winA) helper.send('wina 1');
    if (state === 'open' || state === 'opening') { helper.send('mouse 1'); helper.send('watch 1'); helper.send('refresh'); }
  });
  helper.start();
}

// ---- page -> main ----------------------------------------------------------

ipcMain.on('cmd', (_e, cmd) => {
  if (typeof cmd === 'string' && cmd.length < 200) helper.send(cmd);
});

ipcMain.on('opened', () => { if (state === 'opening') state = 'open'; });
ipcMain.on('closed', () => { if (state === 'closing') hidden(); });
ipcMain.on('close', () => close());
ipcMain.on('hold', (_e, on) => { held = !!on; });
ipcMain.on('pin', (_e, on) => {
  pinned = !!on;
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

ipcMain.on('snip', () => {
  afterClose = () => shell.openExternal('ms-screenclip:');
  close();
});

// ---- start -------------------------------------------------------------------

app.on('second-instance', () => open('tray'));

app.whenReady().then(() => {
  loadSettings();
  createWindow();
  buildTray();
  startHelper();
  setHotkey();
  // Also fires when the taskbar starts or stops hiding: the work area changes.
  screen.on('display-metrics-changed', () => helper.send('taskbar'));
  setInterval(tick, TICK_MS);
  nativeTheme.on('updated', () => send('theme', look()));
  if (process.argv.includes('--open')) setTimeout(() => open('key'), 600);
});

app.on('window-all-closed', (e) => e.preventDefault());
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (helper) helper.stop();
});
