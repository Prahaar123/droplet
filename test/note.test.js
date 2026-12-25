// Where Dragnote's corner and note are.
const { test } = require('node:test');
const assert = require('node:assert');
const place = require('../note/place');
const { allowed } = require('../helper');

const A = { x: 0, y: 0, width: 1920, height: 1080 };
const LEFT = { x: -2560, y: -200, width: 2560, height: 1440 };

test('the corner is 6 px, on whichever screen the cursor is', () => {
  for (const b of [A, LEFT]) {
    const at = (x, y) => place.corner({ x: b.x + x, y: b.y + y }, b);
    assert.ok(at(0, 0).on && at(5, 5).on);
    assert.ok(!at(6, 0).on && !at(0, 6).on);
    assert.strictEqual(at(3, 3).level, 1);
    assert.ok(at(20, 20).level > at(30, 30).level && at(30, 30).level > 0);
    assert.strictEqual(at(60, 5).level, 0);
  }
  assert.strictEqual(place.corner({ x: -1, y: 0 }, A).level, 0, 'another screen');
});

test('it never meets the Control Center at the top left: its hot zone starts at 150 px', () => {
  for (let y = 0; y < 40; y++) assert.strictEqual(place.corner({ x: 150, y }, A).level, 0);
});

test('the note hangs from the drop and stays on the screen', () => {
  const work = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepStrictEqual(place.dropped(work, { x: 800, y: 300 }, place.SIZE), { x: 630, y: 278, w: 340, h: 380 });
  assert.deepStrictEqual(place.dropped(work, { x: 60, y: 20 }, place.SIZE), { x: 12, y: 12, w: 340, h: 380 });
  assert.deepStrictEqual(place.dropped(work, { x: 1919, y: 1079 }, place.SIZE), { x: 1568, y: 648, w: 340, h: 380 });
  assert.deepStrictEqual(place.fit({ x: 0, y: 0, width: 300, height: 200 }, 50, 50, place.SIZE), { x: 12, y: 12, w: 276, h: 176 }, 'a tiny screen');
});

test('sizing keeps the top left corner, a least size and the screen', () => {
  const work = { x: 0, y: 0, width: 1920, height: 1040 }, r = { x: 100, y: 100, w: 340, h: 380 };
  assert.deepStrictEqual(place.sized(work, r, 60, -40), { x: 100, y: 100, w: 400, h: 340 });
  assert.deepStrictEqual(place.sized(work, r, -900, -900), { x: 100, y: 100, w: 260, h: 200 });
  assert.deepStrictEqual(place.sized(work, r, 9000, 9000), { x: 100, y: 100, w: 1808, h: 928 });
});

test('only a small square is there when nothing moves', () => {
  assert.deepStrictEqual(place.idle(LEFT), { x: -2560, y: -200, width: 80, height: 80 });
  assert.strictEqual(place.stage(A).height, 1079, 'not all of it, or it counts as fullscreen');
});

test('the helper takes the fullscreen question, and only with two numbers', () => {
  for (const s of ['full 12 12', 'full -2548 -188']) assert.ok(allowed(s, false) && allowed(s, true), s);
  for (const s of ['full', 'full 1', 'full a b', 'full 1 2 3', 'full 1.5 2']) assert.ok(!allowed(s, false), s);
});
