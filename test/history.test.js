// Ctrl+Z in the note: each tab has its own.
const { test } = require('node:test');
const assert = require('node:assert');
const History = require('../note/history');

// Types like a person: `keys` one after the other, '<' is Backspace.
function typist(text = '') {
  const h = new History();
  h.load(text);
  let now = 0, at = text.length, t = text;
  const set = (next, cursor) => { t = next; at = cursor; h.record(t, at, now); };
  return {
    h, wait: (ms) => { now += ms; }, go: (n) => { at = n; }, set,
    type(keys) { for (const k of keys) { now += 100; if (k === '<') set(t.slice(0, at - 1) + t.slice(at), at - 1); else set(t.slice(0, at) + k + t.slice(at), at + 1); } },
    undo: () => { const r = h.undo(); if (r) { t = r.text; at = r.cursor; } return t; },
    redo: () => { const r = h.redo(); if (r) { t = r.text; at = r.cursor; } return t; },
    get at() { return at; },
  };
}

test('typing goes back word by word, and forward again', () => {
  const p = typist('old ');
  p.type('one two\nthree');
  assert.deepStrictEqual([p.undo(), p.undo(), p.undo(), p.undo(), p.undo()], ['old one two\n', 'old one two', 'old one ', 'old ', 'old ']);
  assert.deepStrictEqual([p.redo(), p.redo(), p.redo(), p.redo(), p.redo()], ['old one ', 'old one two', 'old one two\n', 'old one two\nthree', 'old one two\nthree']);
});

test('deleting comes back, and the cursor with it', () => {
  const p = typist('hello');
  p.type('<<');
  assert.deepStrictEqual([p.undo(), p.at], ['hello', 5]);
  p.go(3); p.type('l'); // among the same letters
  assert.deepStrictEqual([p.undo(), p.at], ['hello', 3]);
  p.set('', 0);
  assert.strictEqual(p.undo(), 'hello');
  p.set('hllo', 1); p.set('hlo', 1); // Delete twice, one step
  assert.strictEqual(p.undo(), 'hello');
});

test('a pause starts a new step; new typing ends Ctrl+Y', () => {
  const p = typist();
  p.type('ab'); p.wait(2000); p.type('cd');
  assert.strictEqual(p.undo(), 'ab');
  p.type('x');
  assert.deepStrictEqual([p.redo(), p.undo(), p.undo(), p.undo()], ['abx', 'ab', '', '']);
});

test('a changed file starts over, the same one does not', () => {
  const p = typist();
  p.type('ab');
  p.h.load('ab');
  assert.strictEqual(p.h.done.length, 1);
  p.h.load('ab\nsaved');
  assert.strictEqual(p.h.undo(), null);
});

test('any changes, all the way back and forward', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let round = 0; round < 50; round++) {
    const h = new History();
    let t = 'aabba\nab', now = 0;
    h.load(t);
    for (let i = 0; i < 40; i++) {
      const a = rnd(t.length + 1), b = Math.min(t.length, a + rnd(3)), put = 'ab \n'.slice(rnd(4), 1 + rnd(4));
      now += rnd(2000); t = t.slice(0, a) + put + t.slice(b); h.record(t, a + put.length, now);
    }
    let r, first;
    while ((r = h.undo())) first = r.text;
    assert.strictEqual(first, 'aabba\nab');
    while ((r = h.redo())) first = r.text;
    assert.strictEqual(first, t);
  }
});

test('it never keeps more than 500 steps', () => {
  const h = new History();
  for (let i = 0; i < 700; i++) h.record('x\n'.repeat(i + 1), 2 * (i + 1), i * 2000);
  assert.strictEqual(h.done.length, 500);
});
