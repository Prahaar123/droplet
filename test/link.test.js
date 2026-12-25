const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { SCHEME, parse, fromArgs, restore, placeAt, stepAside } = require('../link');

test('the two links', () => {
  assert.deepStrictEqual(parse('prahaar-droplet://open'), { what: 'open' });
  assert.deepStrictEqual(parse('prahaar-droplet://open/'), { what: 'open' }); // as browsers write it
  assert.deepStrictEqual(parse('PRAHAAR-DROPLET://Settings'), { what: 'settings' });
  assert.deepStrictEqual(parse('prahaar-droplet://settings?x=100&y=-20'), { what: 'settings', x: 100, y: -20 });
  assert.deepStrictEqual(parse('prahaar-droplet://settings/?x=0&y=0'), { what: 'settings', x: 0, y: 0 });
});

test('everything else is ignored', () => {
  for (const s of ['prahaar-droplet://', 'prahaar-droplet://quit', 'prahaar-droplet://open?x=1&y=1', 'prahaar-droplet://settings?x=1',
    'prahaar-droplet://settings?x=1.5&y=2', 'prahaar-droplet://settings?x=1e3&y=2', 'prahaar-droplet://settings?x=100000&y=2',
    'prahaar-droplet://settings?x=1&y=2&theme=dark', 'prahaar-droplet://settings?y=1&x=2', 'prahaar-droplet://settings#x', 'prahaar-droplet://settings?x=1&y=2\n',
    'prahaar-droplet://open" --remote-debugging-port=1', 'prahaar-droplet://open%20--x', 'droplet://open', 'https://example.com', '', null, 5, {}]) {
    assert.strictEqual(parse(s), null, JSON.stringify(s));
  }
});

test('a bad link is not the same as no link', () => {
  assert.strictEqual(fromArgs(['droplet.exe', '--open']), undefined);
  assert.strictEqual(fromArgs(['droplet.exe', '--', 'prahaar-droplet://quit']), null);
  assert.deepStrictEqual(fromArgs(['droplet.exe', '--', 'prahaar-droplet://open/']), { what: 'open' });
});

// Electron's app, as far as restore() uses it. `handler`: what opens the link now.
function fakeApp(handler, isPackaged = true) {
  const calls = [];
  return { calls, isPackaged,
    getApplicationNameForProtocol: (url) => { assert.strictEqual(url, 'prahaar-droplet://'); return handler; },
    setAsDefaultProtocolClient: (...args) => { calls.push(args); return true; } };
}

test('a missing link is registered again, as the installer does it', () => {
  const app = fakeApp('');
  assert.strictEqual(restore(app, 'C:\\droplet.exe'), true);
  assert.deepStrictEqual(app.calls, [[SCHEME, 'C:\\droplet.exe', ['--']]]);
});

test('a link that something opens is left alone, and a development copy never takes it', () => {
  for (const app of [fakeApp('droplet by prahaar'), fakeApp('Another program'), fakeApp('', false)]) {
    assert.strictEqual(restore(app, 'C:\\droplet.exe'), false);
    assert.deepStrictEqual(app.calls, []);
  }
});

test('only the GitHub edition restores it, and its uninstaller removes all of it', () => {
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8').replace(/\r\n/g, '\n');
  const main = read('main.js');
  assert.strictEqual(main.split('link.restore(').length, 2, 'called once');
  assert.match(main, /if \(!STORE\) \{\n\s+link\.restore\(app\);/);
  const uninstall = /!macro customUnInstall([\s\S]*?)!macroend/.exec(read('build', 'installer.nsh'))[1];
  assert.ok(uninstall.includes(`DeleteRegKey HKCU "Software\\Classes\\${SCHEME}"`));
});

test('the top edge stays where it was asked; a window too tall for it gets shorter', () => {
  const work = { x: 0, y: 0, width: 1920, height: 1040 };
  const at = (x, y, h = 640, area = work) => { const b = placeAt(area, { x, y }, 360, h, 12); return [b.x, b.y, b.width, b.height]; };
  assert.deepStrictEqual(at(100, 200), [100, 200, 360, 640]);
  assert.deepStrictEqual(at(100, 388), [100, 388, 360, 640], 'just fits');
  assert.deepStrictEqual(at(100, 500), [100, 500, 360, 528], 'shorter, not higher');
  assert.deepStrictEqual(at(100, 279, 951), [100, 279, 360, 749]);
  assert.deepStrictEqual(at(99999, 99999), [1560, 788, 360, 240], 'off the screen: the least it can be');
  assert.deepStrictEqual(at(100, 1000, 150), [100, 878, 360, 150], 'a short window whole');
  assert.deepStrictEqual(at(-99999, -5), [0, 0, 360, 640]);
  assert.deepStrictEqual(at(-1000, 50, 640, { x: -1280, y: 0, width: 1280, height: 720 }), [-1000, 50, 360, 640]);
});

test('the panel steps aside only when it would lie over the settings', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1152 };
  const panel = { x: 1500, y: 800, width: 340, height: 332 };
  const at = (x, y) => stepAside(area, panel, { x, y, width: 360, height: 749 });
  assert.strictEqual(at(780, 200), 0, 'apart');
  assert.strictEqual(at(1500, 20), 0, 'above it');
  assert.strictEqual(panel.x + at(1548, 391), 1548 - 12 - 340, 'left of settings in the corner');
  assert.strictEqual(stepAside(area, { ...panel, x: 30 }, { x: 12, y: 391, width: 360, height: 749 }) + 30, 384, 'right of them on the other side');
  assert.strictEqual(stepAside({ ...area, width: 700 }, { ...panel, x: 200 }, { x: 170, y: 391, width: 360, height: 749 }), 0, 'no room: stays');
});
