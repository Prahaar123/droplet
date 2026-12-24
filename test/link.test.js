const { test } = require('node:test');
const assert = require('node:assert');
const { parse, fromArgs, keepIn } = require('../link');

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

test('a position is kept on the screen, also left of the main one', () => {
  const work = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepStrictEqual(keepIn(work, 100, 200, 380, 640), { x: 100, y: 200 });
  assert.deepStrictEqual(keepIn(work, 99999, 99999, 380, 640), { x: 1540, y: 400 });
  assert.deepStrictEqual(keepIn(work, -99999, -5, 380, 640), { x: 0, y: 0 });
  assert.deepStrictEqual(keepIn({ x: -1280, y: 0, width: 1280, height: 720 }, -1000, 50, 380, 640), { x: -1000, y: 50 });
});
