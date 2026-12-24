const { test } = require('node:test');
const assert = require('node:assert');
const { ACCENTS, BUTTONS, accent, contrast } = require('../settings/options');

test('every accent reads on the tiles, and its symbols on it, in both themes', () => {
  for (const key of Object.keys(ACCENTS)) {
    for (const dark of [true, false]) {
      for (const win of ['#0078d4', '#ffb900', '#000000', '#ffffff', '#107c10', 'junk']) {
        const a = accent(key, dark, win);
        assert.ok(contrast(a.color, dark ? '#3a3a3c' : '#ffffff') >= 4.4, `${key} ${win} ${dark} on the tile`);
        assert.ok(contrast(a.color, a.on) >= 4.4, `${key} ${win} ${dark} symbol`);
      }
    }
  }
});

test('mono is white on dark and near black on light, and the fallback', () => {
  assert.strictEqual(accent('mono', true).color, '#ffffff');
  assert.strictEqual(accent('mono', false).color, '#1c1c1e');
  assert.deepStrictEqual(accent('nope', true), accent('mono', true));
});

test('every button has a name and an icon', () => {
  for (const b of Object.values(BUTTONS)) assert.ok(b.name && b.icon.startsWith('<svg'));
});
