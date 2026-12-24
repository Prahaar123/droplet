const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Updates, newer, due, API } = require('../update');

const DAY = 24 * 60 * 60 * 1000;

test('newer', () => {
  for (const [a, b] of [['1.0.1', '1.0.0'], ['1.10.0', '1.9.9'], ['2.0.0', '1.99.99'], ['v1.1.0', '1.0.0']]) { assert.ok(newer(a, b)); assert.ok(!newer(b, a)); }
  for (const a of ['1.0.0', '', 'x', '1.0', '2.0.0-beta', '2.0.0 <b>', undefined]) assert.ok(!newer(a, '1.0.0'), String(a));
});

test('due: once a day', () => {
  assert.ok(due(0, 5 * DAY));
  assert.ok(!due(5 * DAY, 5 * DAY + 1000));
  assert.ok(due(5 * DAY, 6 * DAY));
  assert.ok(due(9 * DAY, 5 * DAY), 'the clock was set back');
});

test('asks once a day, across restarts and failures, and only believes a version', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'droplet-'));
  let now = 100 * DAY, asked = 0, answer = () => { throw new Error('offline'); };
  const make = () => new Updates({ dir, version: '1.0.0', now: () => now, fetch: async (url) => { assert.strictEqual(url, API); asked++; return answer(); } });
  const tag = (t) => () => ({ ok: true, json: async () => ({ tag_name: t, html_url: 'https://evil.example' }) });
  try {
    let u = make();
    await u.check(); await u.check();
    u = make(); await u.check();
    assert.strictEqual(asked, 1, 'a failure counts too');
    now += DAY; answer = tag('v1.2.0'); await u.check();
    assert.strictEqual(u.available, '1.2.0');
    assert.strictEqual(make().available, '1.2.0', 'remembered');
    now += DAY; answer = tag('"><script>'); await u.check();
    assert.strictEqual(u.available, '1.2.0');
    now += DAY; answer = () => ({ ok: false }); await u.check();
    assert.strictEqual(asked, 4);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
