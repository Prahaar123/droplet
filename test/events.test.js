// What island gets, against a pipe of our own. Compiles its own helper: a
// running droplet keeps the one in helper/bin locked.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { build } = require('../helper');

const PIPE = `\\\\.\\pipe\\droplet-test-${process.pid}`;
const send = (exe, ...args) => new Promise((resolve) => {
  execFile(exe, ['--test-event', ...args], { env: { ...process.env, ISLAND_PIPE: PIPE } }, (_e, out) => resolve(out.trim()));
});

test('no island: nothing happens; island: one line of JSON per event', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'droplet-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const exe = await build(false, path.join(dir, 'ccd.exe'));
  assert.strictEqual(await send(exe, 'wifi', 'Home_5G', '1'), 'island is not running');
  let got = '';
  const server = net.createServer((s) => s.setEncoding('utf8').on('data', (d) => { got += d; }).on('error', () => {}));
  await new Promise((r) => server.listen(PIPE, r));
  try {
    const before = Date.now();
    assert.strictEqual(await send(exe, 'wifi', 'Café "5G" \\ 网络', '1'), 'sent');
    assert.strictEqual(await send(exe, 'bt', 'Headphones', '0'), 'sent');
    await new Promise((r) => setTimeout(r, 100));
    const lines = got.split('\n');
    assert.strictEqual(lines.pop(), '');
    const [a, b] = lines.map((l) => JSON.parse(l));
    assert.ok(Math.abs(a.t - before) < 5000 && Number.isInteger(a.t));
    delete a.t; delete b.t;
    assert.deepStrictEqual(a, { v: 1, src: 'droplet', event: 'Connection', kind: 'wifi', name: 'Café "5G" \\ 网络', connected: true });
    assert.deepStrictEqual(b, { v: 1, src: 'droplet', event: 'Connection', kind: 'bt', name: 'Headphones', connected: false });
  } finally {
    server.close();
  }
});

// The real Wlan and Events classes, with test/events.cs as the program around them.
test('asked for: at once; a drop after 0.5 s; connected after 0.2 s, once', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'droplet-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const exe = await build(false, path.join(dir, 'events.exe'), [path.join(__dirname, 'events.cs'), '/main:EventsTest']);
  const out = await new Promise((resolve) => { execFile(exe, [], { env: { ...process.env, ISLAND_PIPE: `${PIPE}-none` } }, (_e, o) => resolve(o)); });
  const all = out.trim().split('\n').map((l) => { const at = l.indexOf(' '); return { ms: Number(l.slice(0, at)), ...JSON.parse(l.slice(at)) }; });
  // [event, the delay it should have]; later is only the PC being busy.
  const check = (list, want, what) => {
    assert.deepStrictEqual(list.map((e) => `${e.name} ${e.connected ? 'on' : 'off'}`), want.map((w) => w[0]), what);
    list.forEach((e, i) => assert.ok(e.ms >= want[i][1] - 20 && e.ms < want[i][1] + 150, `${what}: ${want[i][0]} after ${e.ms} ms`));
  };
  const off = (ms) => ['Home_5G off', ms], on = ['Home_5G on', 200];
  check(all.filter((e) => e.kind === 'wifi'), [off(0), on, off(0), on, off(500), on, ['Library_WiFi on', 200]],
    'Wi-Fi: ended by Windows twice, lost once, lost and back in time, then another network');
  const bt = (name, want) => check(all.filter((e) => e.kind === 'bt' && e.name === name), want.map(([w, ms]) => [`${name} ${w}`, ms]), name);
  bt('Asked', [['off', 0]]);
  bt('Drop', [['off', 500], ['on', 200]]);
  bt('Held', [['off', 0]]);
  bt('New', [['on', 200], ['off', 0]]);
  for (const name of ['Blip', 'Flap', 'Radio1', 'Radio2']) bt(name, [['off', 0]]); // only the radio ended them
});
