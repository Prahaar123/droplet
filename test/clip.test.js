// Save to Rough reads text, and nothing that is marked private. On a clipboard
// of its own (clip.cs): the user's is never touched.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { build } = require('../helper');

test('the clipboard: text only, and never what a password manager marked', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'droplet-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const exe = await build(false, path.join(dir, 'clip.exe'), [path.join(__dirname, 'clip.cs'), '/main:ClipTest']);
  const out = await new Promise((r) => { execFile(exe, [], { maxBuffer: 1e7 }, (e, o, err) => r(o + err)); });
  const got = {};
  for (const line of out.trim().split(/\r?\n/)) {
    const at = line.indexOf('|');
    assert.ok(at > 0, line);
    const m = JSON.parse(line.slice(at + 1));
    assert.ok(m.type === 'clip' && m.id === '7');
    got[line.slice(0, at)] = m;
  }
  const text = (n) => Buffer.from(got[n].text, 'base64').toString('utf8');
  const states = Object.fromEntries(Object.entries(got).map(([k, m]) => [k, m.state]));
  assert.deepStrictEqual(states, {
    empty: 'none', text: 'text', 'empty text': 'text', long: 'long', 'just fits': 'text', 'not text': 'none',
    monitor: 'private', viewer: 'private', 'history 0': 'private', 'cloud 0': 'private', 'history unreadable': 'private', 'history 1': 'text',
  });
  assert.strictEqual(text('text'), 'Home_5G\r\nपानी 💧 "a\\b"');
  assert.strictEqual(text('just fits').length, 200000);
  for (const [k, m] of Object.entries(got)) if (m.state !== 'text') assert.strictEqual(m.text, '', k);
  assert.ok(got.text.seq !== got.long.seq, 'a new copy can be told from the same one');
});
