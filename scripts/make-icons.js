// Draws the app icon and the Store's logos: electron scripts/make-icons.js
// The results are in build/ and belong in git.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'build');

// In the page: a white drop on a black tile, w x h; plate false leaves the tile out.
function draw(w, h, plate) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const s = Math.min(w, h);
  g.translate((w - s) / 2, (h - s) / 2);
  g.scale(s / 100, s / 100);
  if (plate) {
    const m = s < 32 ? 0 : 4;
    const fill = g.createLinearGradient(0, 0, 0, 100);
    fill.addColorStop(0, '#2c2c30');
    fill.addColorStop(1, '#0a0a0b');
    g.fillStyle = fill;
    g.beginPath(); g.roundRect(m, m, 100 - 2 * m, 100 - 2 * m, 23); g.fill();
  }
  const k = plate ? 4.7 : 6.2; // the drop of the settings window's header, 16 units
  g.translate(50 - 8 * k, 50 - 7.85 * k);
  g.scale(k, k);
  const light = g.createLinearGradient(0, 1.5, 0, 14.2);
  light.addColorStop(0, '#ffffff');
  light.addColorStop(1, '#cfe3ff');
  g.fillStyle = light;
  g.fill(new Path2D('M8 1.500c2.600 3.300 4.500 5.700 4.500 8.200a4.500 4.500 0 0 1-9 0c0-2.500 1.900-4.900 4.500-8.200z'));
  return { png: c.toDataURL('image/png').split(',')[1], rgba: Array.from(g.getImageData(0, 0, w, h).data) };
}

// Small sizes as bitmaps, which every Windows tool reads; 256 as PNG.
function ico(images) {
  const parts = images.map(({ size, png, rgba }) => {
    if (size === 256) return Buffer.from(png, 'base64');
    const mask = Math.ceil(size / 32) * 4 * size;
    const b = Buffer.alloc(40 + size * size * 4 + mask);
    b.writeUInt32LE(40, 0); b.writeInt32LE(size, 4); b.writeInt32LE(size * 2, 8); b.writeUInt16LE(1, 12); b.writeUInt16LE(32, 14);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const from = (y * size + x) * 4, to = 40 + ((size - 1 - y) * size + x) * 4;
        b[to] = rgba[from + 2]; b[to + 1] = rgba[from + 1]; b[to + 2] = rgba[from]; b[to + 3] = rgba[from + 3];
      }
    }
    return b;
  });
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let at = head.length;
  images.forEach(({ size }, i) => {
    const e = 6 + 16 * i;
    head[e] = head[e + 1] = size % 256;
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(parts[i].length, e + 8); head.writeUInt32LE(at, e + 12);
    at += parts[i].length;
  });
  return Buffer.concat([head, ...parts]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const run = (w, h, plate) => win.webContents.executeJavaScript(`(${draw})(${w}, ${h}, ${plate})`);
  const images = [];
  for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256]) images.push({ size, ...(await run(size, size, true)) });
  fs.mkdirSync(path.join(OUT, 'appx'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'icon.ico'), ico(images));
  const logo = async (name, w, h = w, plate = true) => fs.writeFileSync(path.join(OUT, 'appx', `${name}.png`), Buffer.from((await run(w, h, plate)).png, 'base64'));
  await logo('StoreLogo', 50);
  await logo('Square44x44Logo', 44);
  await logo('Square44x44Logo.scale-200', 88);
  await logo('Square150x150Logo', 150);
  await logo('Square150x150Logo.scale-200', 300);
  await logo('Wide310x150Logo', 310, 150);
  for (const s of [16, 24, 32, 48, 256]) await logo(`Square44x44Logo.targetsize-${s}_altform-unplated`, s);
  app.quit();
});
