const { test } = require('node:test');
const assert = require('node:assert');
const { isStore } = require('../edition');
const { clean } = require('../settings/store');
const { buttonKeys } = require('../settings/options');

test('the edition: the package, or a development copy asked to act as one', () => {
  assert.ok(isStore({ windowsStore: true, env: {} }));
  assert.ok(isStore({ defaultApp: true, env: { DROPLET_EDITION: 'store' } }));
  assert.ok(!isStore({ env: { DROPLET_EDITION: 'store' } }), 'not a built app');
  assert.ok(!isStore({ defaultApp: true, env: {} }));
});

test('the Store edition has Keep awake where Night light was, and drops it from old settings', () => {
  assert.deepStrictEqual(clean(null, true).buttons, ['power', 'awake', 'hotspot', 'snip']);
  assert.deepStrictEqual(clean({ buttons: ['night', 'lock', 'calc', 'snip'] }, true).buttons, ['lock', 'calc', 'snip', 'power']);
  assert.ok(!buttonKeys(true).includes('night'));
  assert.ok(buttonKeys(false).includes('night'));
});
