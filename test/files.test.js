// The notes on the disk: nothing typed may ever be lost.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Notes, Place, toDisk } = require('../note/files');

let dir, logged;
const { error } = console;
beforeEach(() => { dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dragnote-')), 'notes'); logged = []; console.error = (...a) => logged.push(a.join(' ')); });
afterEach(() => { console.error = error; fs.rmSync(path.dirname(dir), { recursive: true }); });
const on = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
const fresh = () => { const n = new Notes(dir); n.load(); return n; };

test('typed text is a plain file per tab, and is there after a restart', () => {
  const n = fresh();
  assert.ok(!fs.existsSync(dir), 'only looking makes no files');
  n.set('rough', 'milk\nपानी 💧'); n.set('important', 'keys');
  assert.ok(n.flush());
  assert.deepStrictEqual([on('rough.txt'), on('important.txt')], ['milk\nपानी 💧', 'keys']);
  assert.strictEqual(new Notes(dir).load().rough.text, 'milk\nपानी 💧');
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['important.txt', 'rough.txt']);
});

test('it saves by itself, also during long typing', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const n = fresh();
  for (let i = 1; i <= 5; i++) { n.set('rough', 'x'.repeat(i)); t.mock.timers.tick(100); }
  assert.strictEqual(on('rough.txt'), 'xxxx');
  t.mock.timers.tick(400);
  assert.strictEqual(on('rough.txt'), 'xxxxx');
});

test('Clear keeps the text, and Undo brings it back after a restart', () => {
  let n = fresh();
  n.set('rough', 'one\ntwo');
  assert.ok(n.clear('rough'));
  assert.deepStrictEqual([on('rough.txt'), on('rough.cleared.txt')], ['', 'one\ntwo']);
  n = fresh();
  assert.ok(n.view('rough').undo && !n.view('important').undo);
  n.set('rough', 'new');
  assert.ok(n.undo('rough'));
  assert.strictEqual(on('rough.txt'), 'one\ntwo\nnew', 'what was typed since stays');
  assert.ok(!n.view('rough').undo && !n.undo('rough'));
});

test('saving is quick, and works while Windows is still flushing the last one', async () => {
  const n = fresh();
  n.set('rough', 'first'); n.flush();
  for (let i = 0; i < 20; i++) {
    const done = new Promise((r) => { toDisk(path.join(dir, 'rough.txt'), r); });
    if (i % 2) await new Promise((r) => { setImmediate(r); }); // the file is open now
    n.set('rough', `text ${i}`);
    assert.ok(n.flush());
    assert.strictEqual(on('rough.txt'), `text ${i}`);
    await done;
  }
  assert.deepStrictEqual(fs.readdirSync(dir), ['rough.txt']);
});

test('clearing an empty note does not throw away what Undo has', () => {
  const n = fresh();
  n.set('rough', 'keep'); n.clear('rough');
  assert.ok(!n.clear('rough'));
  assert.strictEqual(on('rough.cleared.txt'), 'keep');
});

test('without a copy there is no Clear', () => {
  const n = fresh();
  n.set('rough', 'precious'); n.flush();
  fs.mkdirSync(path.join(dir, 'rough.cleared.txt')); // can't be written
  assert.ok(!n.clear('rough'));
  assert.strictEqual(n.view('rough').text, 'precious');
});

test('a note changed in another program: shown when opened, never written over', () => {
  const n = fresh();
  n.set('rough', 'mine'); n.flush();
  fs.writeFileSync(path.join(dir, 'rough.txt'), 'theirs');
  assert.strictEqual(n.load().rough.text, 'theirs');
  fs.writeFileSync(path.join(dir, 'rough.txt'), 'theirs again');
  n.set('rough', 'mine again'); n.flush();
  assert.deepStrictEqual([on('rough.txt'), on('rough (2).txt')], ['mine again', 'theirs again']);
});

test('Windows line ends and a byte order mark survive', () => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'rough.txt'), '\uFEFFa\r\nb');
  const n = fresh();
  assert.strictEqual(n.view('rough').text, 'a\nb');
  n.set('rough', 'a\nb\nc'); n.flush();
  assert.strictEqual(on('rough.txt'), 'a\r\nb\r\nc');
  assert.ok(!fs.existsSync(path.join(dir, 'rough (2).txt')));
});

test('a file that cannot be read is left alone', () => {
  fs.mkdirSync(dir, { recursive: true });
  const bytes = Buffer.from('\uFEFFhello', 'utf16le');
  fs.writeFileSync(path.join(dir, 'rough.txt'), bytes);
  const n = fresh();
  assert.ok(n.view('rough').unreadable);
  n.set('rough', 'x'); n.flush();
  assert.ok(!n.clear('rough'));
  assert.deepStrictEqual(fs.readFileSync(path.join(dir, 'rough.txt')), bytes);
});

test('when saving fails the text stays, it says so, and tries again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told = [], n = new Notes(dir, (ok) => told.push(ok));
  n.load();
  fs.writeFileSync(dir, 'in the way');
  n.set('rough', 'secret plans');
  assert.ok(!n.flush());
  assert.strictEqual(n.load().rough.text, 'secret plans', 'opening it again does not lose it');
  fs.unlinkSync(dir);
  t.mock.timers.tick(2000);
  assert.strictEqual(on('rough.txt'), 'secret plans');
  assert.deepStrictEqual(told, [false, true]);
  assert.ok(logged.length && !logged.join().includes('secret'), 'and no text in the log');
});

test('the last tab and place are kept; a broken file gives the defaults', () => {
  const file = path.join(path.dirname(dir), 'dragnote.json');
  const p = new Place(file);
  assert.deepStrictEqual([p.tab, p.rect], ['rough', null]);
  p.tab = 'important'; p.rect = { x: -20, y: 30, w: 400, h: 300 }; p.save();
  const q = new Place(file);
  assert.deepStrictEqual([q.tab, q.rect], ['important', p.rect]);
  fs.writeFileSync(file, '{"tab":"../x","x":1,"y":"2","w":0}');
  const r = new Place(file);
  assert.deepStrictEqual([r.tab, r.rect], ['rough', null]);
});

test('copied text goes on a new line at the end, also after a change elsewhere', () => {
  const n = fresh();
  assert.ok(n.append('rough', 'one'));
  assert.ok(n.append('rough', 'two\nthree'));
  assert.strictEqual(on('rough.txt'), 'one\ntwo\nthree', 'no empty line in front or between');
  fs.writeFileSync(path.join(dir, 'rough.txt'), 'theirs\r\n');
  assert.ok(n.append('rough', 'four'));
  assert.strictEqual(on('rough.txt'), 'theirs\r\nfour');
  assert.deepStrictEqual(fs.readdirSync(dir), ['rough.txt']);
});

test('copied text never goes into a file that cannot be read, and a failure is told', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  fs.mkdirSync(dir, { recursive: true });
  const bytes = Buffer.from('\uFEFFhello', 'utf16le');
  fs.writeFileSync(path.join(dir, 'rough.txt'), bytes);
  assert.ok(!fresh().append('rough', 'x'));
  assert.deepStrictEqual(fs.readFileSync(path.join(dir, 'rough.txt')), bytes);
  fs.rmSync(dir, { recursive: true });
  fs.writeFileSync(dir, 'in the way');
  const n = new Notes(dir);
  assert.ok(!n.append('rough', 'secret'));
  assert.ok(!logged.join().includes('secret'));
  fs.unlinkSync(dir);
  t.mock.timers.tick(2000);
  assert.strictEqual(on('rough.txt'), 'secret', 'it is still saved once it can be');
});
