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

// The real Events class, with test/events.cs as the program around it.
test('off and on again gives both events, a short drop gives none', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'droplet-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const exe = await build(false, path.join(dir, 'events.exe'), [path.join(__dirname, 'events.cs'), '/main:EventsTest']);
  const out = await new Promise((resolve) => { execFile(exe, [], { env: { ...process.env, ISLAND_PIPE: `${PIPE}-none` } }, (_e, o) => resolve(o)); });
  const all = out.trim().split('\n').map((l) => JSON.parse(l)).map((m) => `${m.name} ${m.connected ? 'on' : 'off'}`);
  const of = (...names) => all.filter((l) => names.includes(l.split(' ')[0]));
  assert.deepStrictEqual(of('Home_5G', 'Library_WiFi'), ['Home_5G off', 'Home_5G on', 'Library_WiFi on'], 'Wi-Fi off and on, then another network');
  assert.deepStrictEqual(of('Headphones'), ['Headphones off', 'Headphones on']);
  assert.deepStrictEqual(of('Blip'), [], 'back within the second');
  assert.deepStrictEqual(of('Speaker'), ['Speaker off'], 'stays off');
});
