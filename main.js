// droplet: a macOS-style Control Center for Windows that falls from the top
// of the screen as a water drop and spreads into a panel.
//
// One transparent, always-on-top window near the top-right of the display.
// Opens with Ctrl+Alt+C, the tray icon, or by resting the cursor on the top
// edge of the screen to the left of the window buttons (the hot zone).

const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, shell,
  nativeImage, nativeTheme, desktopCapturer } = require('electron');
const fs = require('fs');
const path = require('path');
const { Helper } = require('./helper');
const wifi = require('./wifi');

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
const WIN_H = 1000; // room for long pages, as far as the screen has it
const HOTKEY = 'Ctrl+Alt+C';
// Hot zone: the top 3 px of the screen, from 540 px to 150 px left of the right
// edge. That keeps it clear of the minimize, maximize and close buttons.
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
let settings = { hotZone: true, look: 'solid' }; // look: 'solid' | 'glass'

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
    place(screen.getPrimaryDisplay());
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

function place(d) {
  const wa = d.workArea;
  const height = Math.min(WIN_H, wa.y + wa.height - d.bounds.y);
  const b = { x: d.bounds.x + d.bounds.width - WIN_W - 6, y: d.bounds.y, width: WIN_W, height };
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
  place(d);
  win.show();
  win.focus();
  leaveSince = 0;
  // From the hot zone: the way along the edge to the panel is fine too. With
  // the hotkey or the tray the cursor is elsewhere, so it has to come here first.
  entered = how === 'zone';
  safe = entered ? { x: d.bounds.x + d.bounds.width - ZONE_LEFT, y: d.bounds.y, w: ZONE_LEFT, h: 60 } : null;
  hintSent = 0;
  held = false;
  send('open', {
    ...look(),
    how,
  });
  sendCapture(d);
  helper.send('mouse 1');
  helper.send('watch 1');
  helper.send('refresh');
  refreshWifi();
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

async function refreshWifi() {
  try {
    send('wifi', await wifi.details());
  } catch (e) {
    console.error('wifi:', e.message);
  }
}

// Cursor poller: the hot zone, and closing when the panel never got focus
// (Windows can refuse focus to a window that opens without a click or key).
function tick() {
  const p = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(p);
  const right = d.bounds.x + d.bounds.width;
  const dy = p.y - d.bounds.y;
  const inRange = p.x >= right - ZONE_LEFT && p.x <= right - ZONE_RIGHT;
  const inZone = inRange && dy < ZONE_H;
  const now = Date.now();
  const isOpen = state === 'open' || state === 'opening';

  setMouse(isOpen && (held || inside(p, 12)));

  if (!inZone) { zoneSince = 0; zoneArmed = true; }
  if (settings.hotZone && state === 'closed') {
    const level = inRange && zoneArmed && dy < HINT_H ? Math.round((1 - dy / HINT_H) * 50) / 50 : 0;
    if (level !== hintSent) {
      if (!hintSent) place(d);
      hintSent = level;
      send('hint', level);
    }
    if (inZone && zoneArmed) {
      if (!zoneSince) { zoneSince = now; sendCapture(d); } // a head start for the glass
      else if (now - zoneSince >= ZONE_DWELL_MS) { zoneArmed = false; open('zone'); }
    }
  }

  // Close when the cursor leaves, like island.
  if (state === 'open' && panelRect) {
    if (inside(p)) { entered = true; safe = null; }
    if (!entered || held || inside(p, LEAVE_PAD) || inside(p, LEAVE_PAD, safe)) leaveSince = 0;
    else if (!leaveSince) leaveSince = now;
    else if (now - leaveSince > CLOSE_DELAY_MS) close();
  }
}

function setLook(key) {
  settings.look = key;
  saveSettings();
  send('theme', look());
}

function buildTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip(`droplet (${HOTKEY})`);
  // Pressing the icon while open already closed the panel as a click outside.
  tray.on('click', () => { if (Date.now() - clickedAway > 500) toggle('tray'); });
  const menu = () => Menu.buildFromTemplate([
    { label: 'Open', click: () => open('tray') },
    { type: 'separator' },
    {
      label: 'Open from the top edge of the screen', type: 'checkbox', checked: settings.hotZone,
      click: (item) => {
        settings.hotZone = item.checked;
        if (!item.checked && hintSent) { hintSent = 0; send('hint', 0); }
        saveSettings();
      },
    },
    {
      label: 'Background',
      submenu: [['solid', 'Solid'], ['glass', 'Glass']].map(([key, label]) => ({
        label, type: 'radio', checked: settings.look === key, click: () => setLook(key),
      })),
    },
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
  helper.on('message', (msg) => { if (msg.type === 'down') clicked(); else send('state', msg); });
  helper.on('error', (e) => console.error('helper:', e.message));
  helper.on('ready', () => { if (state === 'open' || state === 'opening') { helper.send('mouse 1'); helper.send('watch 1'); helper.send('refresh'); } });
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

ipcMain.on('panel-rect', (_e, r) => {
  if (!win || !r || ![r.x, r.y, r.w, r.h].every(Number.isFinite)) return;
  const b = win.getBounds();
  const next = { x: b.x + r.x, y: b.y + r.y, w: r.w, h: r.h };
  // A shorter page can leave the cursor outside; don't close because of that.
  const p = screen.getCursorScreenPoint();
  if (inside(p) && !inside(p, 0, next)) safe = panelRect;
  panelRect = next;
});

// netsh only reads the list Windows already has, so ask for a new scan and
// read it again once that is done (drivers have 4 s to finish).
ipcMain.on('wifi-refresh', () => {
  refreshWifi();
  helper.send('scan');
  setTimeout(refreshWifi, 4000);
});
ipcMain.on('wifi-connect', async (_e, ssid) => {
  const ok = await wifi.connect(ssid);
  if (!ok) shell.openExternal(SETTINGS_LINKS.wifi);
  setTimeout(refreshWifi, 2500);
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
  if (!globalShortcut.register(HOTKEY, () => toggle('key'))) console.error(`${HOTKEY} is taken by another app`);
  setInterval(tick, TICK_MS);
  nativeTheme.on('updated', () => send('theme', look()));
  if (process.argv.includes('--open')) setTimeout(() => open('key'), 600);
});

app.on('window-all-closed', (e) => e.preventDefault());
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (helper) helper.stop();
});
