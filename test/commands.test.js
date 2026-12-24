// What the page may send to the helper.
const { test } = require('node:test');
const assert = require('node:assert');
const { ALLOWED } = require('../helper');
const ok = (s) => ALLOWED.some((re) => re.test(s));

test('the commands the page uses pass', () => {
  for (const s of ['vol 0.5', 'vol 1', 'mute 1', 'appvol 123 0.25', 'bright 40', 'mon 0 55', 'radio wifi 0', 'scan', 'wifi leave',
    'wifi join 4142', 'wifi join 4142 cGFzc3dvcmQ=', 'wifi forget 4142', 'bt connect 0011AABBCCDD', 'bt yes 1234', 'bt no', 'hotspot 1', 'power balanced',
    'device {0.0.0.00000000}.{01234567-89ab-cdef-0123-456789abcdef}']) assert.ok(ok(s), s);
});

test('anything else is dropped', () => {
  for (const s of ['', 'vol 2', 'vol 0.5\nmute 1', 'bright 40 & calc', 'wifi join zz', 'wifi join 4142 pass word', 'wifi join ' + '41'.repeat(33),
    'bt connect x', 'radio nfc 1', 'device C:\\x', 'exec calc', ' vol 1', 'power x']) assert.ok(!ok(s), JSON.stringify(s));
});
