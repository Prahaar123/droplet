// What island gets, against a pipe of our own. Compiles the helper if needed.
const { test } = require('node:test');
const assert = require('node:assert');
const net = require('net');
const { execFile } = require('child_process');
const { build } = require('../helper');

const PIPE = `\\\\.\\pipe\\droplet-test-${process.pid}`;
const send = (exe, ...args) => new Promise((resolve) => {
  execFile(exe, ['--test-event', ...args], { env: { ...process.env, ISLAND_PIPE: PIPE } }, (_e, out) => resolve(out.trim()));
});

test('no island: nothing happens; island: one line of JSON per event', async () => {
  const exe = await build();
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
