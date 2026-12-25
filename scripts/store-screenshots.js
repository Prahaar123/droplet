// Draws the screenshots for the Microsoft Store listing: npm run store:screenshots
// They come from the browser preview with its sample data, in the Store edition
// (?store), 1536 x 864, into docs/store/. Look at each one before using it.
const { app, BrowserWindow, nativeTheme } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'store');
const W = 1536, H = 864, ZOOM = 1.4;
const SCENES = [
  { name: 'main-dark' },
  { name: 'main-light', light: true },
  { name: 'wifi', page: 'wifi' },
  { name: 'bluetooth', page: 'bt' },
  { name: 'sound', page: 'sound' },
];

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'droplet-shots-'))); // not the real settings
// The preview's sample data has product names of other companies; the listing should not.
const NEUTRAL = {
  Airtel_4521: 'Office_5G', eduroam: 'Campus', 'JioFiber-guest': 'Cafe_Guest',
  'Galaxy Buds3 Pro': 'Headphones', 'MX Master 3S': 'Mouse', 'JBL Flip 6': 'Speaker', 'Xbox Controller': 'Game controller',
  'Speakers (Realtek Audio)': 'Speakers', 'LG HDR 4K (HDMI)': 'Monitor (HDMI)',
  Spotify: 'Music', 'Google Chrome': 'Browser', Discord: 'Chat',
};
function rename(names) {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) { const to = names[walk.currentNode.data.trim()]; if (to) walk.currentNode.data = to; }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function shoot({ name, page, light }) {
  nativeTheme.themeSource = light ? 'light' : 'dark';
  const win = new BrowserWindow({ width: W, height: H, useContentSize: true, show: false, frame: false, webPreferences: { offscreen: true } });
  await win.loadFile(path.join(ROOT, 'panel.html'), { search: 'store' });
  win.webContents.setZoomFactor(ZOOM);
  await win.webContents.insertCSS('#demo-bar { display: none !important; }');
  await sleep(1800);
  if (page) await win.webContents.executeJavaScript(`document.querySelector('[data-go=${page}]').click()`);
  await sleep(1500);
  await win.webContents.executeJavaScript(`(${rename})(${JSON.stringify(NEUTRAL)})`);
  await sleep(150);
  const image = await win.webContents.capturePage();
  const { width, height } = image.getSize();
  if (width !== W || height !== H) throw new Error(`${name}: ${width} x ${height}`);
  fs.writeFileSync(path.join(OUT, `${name}.png`), image.toPNG());
  win.destroy();
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const scene of SCENES) await shoot(scene); // one by one: the theme is shared
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
