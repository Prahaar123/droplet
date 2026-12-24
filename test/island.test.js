const { test } = require('node:test');
const assert = require('node:assert');
const { find, settingsLink } = require('../island');

const pc = (files, link = false) => find({ hasLink: () => link, exists: (f) => files.some((x) => f.endsWith(x)), localAppData: 'C:\\L' });

test('island is found by its link, its package or its installer', () => {
  assert.strictEqual(pc([]), null);
  assert.deepStrictEqual(pc(['island.exe'], true), { how: 'link' });
  assert.strictEqual(pc(['_gvmabxtm8ysjr', 'island.exe']).how, 'store');
  assert.deepStrictEqual(pc(['island.exe']), { how: 'exe', target: 'C:\\L\\Programs\\island\\island.exe' });
  assert.strictEqual(find({ hasLink: () => false, exists: () => true, localAppData: '' }), null);
});

test('the link has whole numbers', () => assert.strictEqual(settingsLink(100.4, -20.6), 'yatin-island://settings?x=100&y=-21'));
