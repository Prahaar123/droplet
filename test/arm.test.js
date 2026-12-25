// Dragnote's corner: what takes the press, and when. Electron is a stand-in, so
// this never touches a real mouse.
const { test } = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const bulge = require('../note/bulge');

const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 1280, height: 1024 } };
for (const d of [A, B]) d.workArea = d.bounds;

class Win extends EventEmitter {
  constructor(o = {}) {
    super();
    this.b = { x: o.x || 0, y: o.y || 0, width: o.width, height: o.height };
    this.sent = [];
    this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send: (n, d) => { this.sent.push([n, d]); if (this.onSend) this.onSend(n, d); } });
  }
  isDestroyed() { return !!this.dead; } destroy() { this.dead = true; }
  setIgnoreMouseEvents(v) { this.ignore = v; } setShape(r) { this.shape = r; }
  getBounds() { return this.b; } setBounds(b) { this.b = b; }
  setAlwaysOnTop() {} setContentProtection() {} loadFile() {} focus() {} moveTop() {}
  showInactive() { this.seen = true; } show() { throw new Error('takes the keyboard before the helper has looked'); } hide() { this.seen = false; } isVisible() { return !!this.seen; }
  // What Windows would do with a press here, in pixels from this window's corner.
  takes(x, y) { return !this.dead && !this.ignore && this.shape.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height); }
}
const ipcMain = new EventEmitter();
const screen = Object.assign(new EventEmitter(), {
  getPrimaryDisplay: () => A, getAllDisplays: () => [A, B], dipToScreenPoint: (p) => p,
  getDisplayNearestPoint: (p) => (p.x < 1920 ? A : B), getDisplayMatching: () => A, getCursorScreenPoint: () => ({ x: 900, y: 500 }),
});
const load = Module._load;
Module._load = (n, ...r) => (n === 'electron' ? { BrowserWindow: Win, globalShortcut: { register: () => true, unregister() {} }, ipcMain, screen } : load(n, ...r));
const { Dragnote } = require('../note');
Module._load = load;

function setup(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1e6 });
  ipcMain.removeAllListeners(); screen.removeAllListeners();
  const world = { settings: { noteDrag: true, noteHidden: true }, busy: false, full: new Set(), pos: { x: 900, y: 500 } };
  const wins = {};
  const keys = []; // what is asked of the helper about the keyboard
  const copy = { state: 'text', seq: 1, text: 'copied' }, copied = [];
  const n = new Dragnote({ readClipboard: () => { copied.push('read'); return Promise.resolve(copy.state && { ...copy }); }, writeClipboard: (s) => copied.push(s), windowId: () => '7', takeKeyboard: () => keys.push('take'), returnKeyboard: () => keys.push('return'), dir: path.join(os.tmpdir(), 'no-such-dragnote'), settings: () => world.settings, open: (url, name) => { if (n.options(name, url)) n.created(new Win(), name); }, look: () => ({}), capture() {}, changed() {}, busy: () => world.busy, askFull: (p) => n.fullscreen({ ...p, on: world.full.has(p.x < 1920 ? 1 : 2) }) });
  n.start();
  n.stage.onSend = (name, d) => {
    if (name === 'note-corners') for (const id of d) { wins[id] = new Win(); n.stage.webContents.emit('did-create-window', wins[id], { frameName: `corner-${id}` }); }
  };
  const say = (name, d) => ipcMain.emit('note', { sender: n.stage.webContents }, name, d);
  const tick = (ms = 16) => { t.mock.timers.tick(ms); n.tick(world.pos, screen.getDisplayNearestPoint(world.pos)); };
  // Seen by the page only if Windows gives it to the corner's window.
  const at = (x, y) => { world.pos = { x, y }; const w = x < 1920 ? wins[1] : wins[2], dx = x < 1920 ? x : x - 1920; const hit = w.takes(dx, y); if (hit && bulge.touches(dx, y)) say('arm', x < 1920 ? 1 : 2); return hit; };
  say('stage-ready');
  tick();
  const noteSays = (name, d) => ipcMain.emit('note', { sender: n.note.webContents }, name, d);
  const told = () => n.note.sent.map(([name, d]) => (name === 'note-keyboard' ? `keyboard ${d}` : name.slice(5)));
  return { n, wins, say, tick, at, keys, noteSays, told, copy, copied, world };
}
const DIAGONAL = (r) => [r * Math.SQRT1_2, r * Math.SQRT1_2];

test('the grab area is the armed bulge: 40 px along the edges, round outside', () => {
  const at = (x, y) => bulge.region(true).some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  for (const p of [[5, 5], [15, 15], [30, 30], [30, 2], [2, 30], [38, 2]]) assert.ok(at(...p) && bulge.holds(...p), String(p));
  for (const p of [[45, 2], [2, 45], [45, 45], [39, 39], [41, 0]]) assert.ok(!at(...p) && !bulge.holds(...p), String(p));
  for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) assert.strictEqual(at(x, y), bulge.holds(x, y), `${x},${y}`);
});

test('not armed: a press at 5 px is taken, at 15, 30 and 45 px it goes to the app', (t) => {
  const { wins } = setup(t);
  for (const line of [(r) => [r, 0], (r) => [0, r], (r) => [r, r]]) assert.deepStrictEqual([5, 15, 30, 45].map((r) => wins[1].takes(...line(r))), [true, false, false, false]);
});

test('armed: presses at 5, 15 and 30 px are taken, at 45 px not', (t) => {
  const { wins, at } = setup(t);
  assert.ok(at(0, 0));
  for (const line of [(r) => [r, 0], (r) => [0, r], (r) => [r, r], DIAGONAL]) assert.deepStrictEqual([5, 15, 30, 45].map((r) => wins[1].takes(...line(r))), [true, true, true, r45(line)]);
  function r45(line) { return line === DIAGONAL; } // 45 px out on the diagonal is 32 px along each edge: still on it
});

test('a flick from far away and a press at once: no tick in between is needed', (t) => {
  const { n, at, say } = setup(t);
  assert.ok(at(1, 0));
  say('press');
  assert.strictEqual(n.state, 'pulling');
});

test('on the way to a tab, however slow or close, it never arms', (t) => {
  const { n, at, tick, wins } = setup(t);
  for (const y of [6, 8, 15, 25]) for (let x = 60; x >= 0; x--) { at(x, y); tick(); assert.strictEqual(n.armed, null); }
  assert.ok(!wins[1].takes(15, 8));
});

test('armed while on the bulge, 150 ms after, and not longer', (t) => {
  const { n, at, tick, wins } = setup(t);
  at(0, 0); at(30, 20);
  for (let i = 0; i < 300; i++) tick();
  assert.strictEqual(n.armed, 1, 'resting on it');
  at(60, 20); tick(); tick(128);
  assert.strictEqual(n.armed, 1, 'grace');
  assert.ok(at(30, 20)); tick();
  at(60, 20); tick(); tick(128);
  assert.strictEqual(n.armed, 1, 'back in time: it starts again');
  tick(32);
  assert.strictEqual(n.armed, null);
  assert.ok(!wins[1].takes(30, 20) && wins[1].takes(3, 3));
});

test('a click while armed: still armed, nothing opened', (t) => {
  const { n, at, say, tick } = setup(t);
  at(0, 0); at(25, 10); say('press'); say('click'); tick();
  assert.deepStrictEqual([n.state, n.armed], ['closed', 1]);
});

test('fullscreen and an open Control Center give the corner back, armed or not', (t) => {
  const { n, at, tick, world, wins } = setup(t);
  at(0, 0);
  world.busy = true; tick();
  assert.ok(n.armed === null && !wins[1].takes(0, 0));
  world.busy = false; tick();
  assert.ok(wins[1].takes(0, 0));
  world.full.add(1); at(500, 500); tick(500);
  assert.ok(!wins[1].takes(0, 0) && wins[2].takes(0, 0), 'only on the screen with the fullscreen app');
  world.full.clear(); tick(500);
  assert.ok(wins[1].takes(0, 0));
});

test('every screen has its own corner, ready before the cursor comes', (t) => {
  const { n, wins, at, tick } = setup(t);
  assert.deepStrictEqual(wins[2].b, { x: 1920, y: 0, width: 40, height: 40 });
  assert.ok(wins[2].takes(0, 0));
  at(1920, 0);
  assert.strictEqual(n.armed, 2);
  assert.strictEqual(n.stage.b.x, 1920, 'the bulge is drawn there');
  at(2500, 500); tick(); tick(160);
  assert.strictEqual(n.armed, null);
});

test('during a drag the corner keeps the mouse, and lets go of it the moment it ends', (t) => {
  const { n, at, say, tick, wins } = setup(t);
  at(0, 0); say('press'); tick(); tick(400);
  assert.ok(!wins[1].ignore);
  say('cancel');
  assert.ok(wins[1].ignore);
  say('idle');
  assert.ok(n.state === 'closed' && wins[1].takes(0, 0) && !wins[1].takes(20, 20));
});

test('corner drag off: no corner takes anything, on again: it does', (t) => {
  const { n, wins, world, tick } = setup(t);
  world.settings.noteDrag = false; n.refresh(); tick();
  assert.ok(!wins[1].takes(0, 0) && n.corners.size === 0);
  world.settings.noteDrag = true; n.refresh(); tick(500);
  assert.ok(wins[1].takes(0, 0));
});

test('Dragnote off: nothing of it is left', (t) => {
  const { n, wins, tick } = setup(t);
  const { stage } = n;
  n.stop(); tick();
  assert.ok(stage.dead && wins[1].dead && wins[2].dead && !n.stage && !n.note && n.corners.size === 0);
  assert.strictEqual(screen.listenerCount('display-added'), 0);
  assert.strictEqual(n.options('dragnote-stage', 'file:///x'), null, 'and none can be opened');
});

test('only its two pages can be opened, and only under their names', (t) => {
  const { n } = setup(t);
  const { pathToFileURL } = require('url');
  const url = (f) => pathToFileURL(path.join(__dirname, '..', 'note', f)).href;
  assert.ok(n.options('dragnote-stage', url('stage.html')) && n.options('dragnote-note', url('note.html')));
  for (const a of [['dragnote-note', url('stage.html')], ['x', url('note.html')], ['dragnote-note', 'https://example.com/'], ['constructor', undefined]]) assert.strictEqual(n.options(...a), null, a[0]);
});

// ---- the keyboard

const soon = async () => { for (let i = 0; i < 8; i++) await null; };
async function opened(t, how = 'drop') {
  const s = setup(t);
  s.noteSays('note-ready');
  if (how === 'drop') { s.at(0, 0); s.say('press'); s.say('drop', { x: 500, y: 300 }); } else s.n.toggle();
  await soon();
  return s;
}

for (const how of ['drop', 'hotkey']) {
  test(`${how}: the note takes the keyboard before the drop has spread, once its text is there`, async (t) => {
    const { n, keys, noteSays, told, say } = await opened(t, how);
    assert.ok(n.note && told().includes('load') && !told().includes('show'));
    assert.deepStrictEqual(keys, [], 'not before the text: a key would be lost under it');
    noteSays('loaded'); await soon();
    assert.deepStrictEqual(keys, ['take']);
    assert.ok(n.note.isVisible() && !told().includes('show'), 'and nothing is to be seen yet');
    say('reveal'); await soon();
    assert.ok(told().includes('show'));
  });
}

test('it says so when Windows refuses, or nobody answers, and takes it back when it works', async (t) => {
  const { n, noteSays, told } = await opened(t);
  noteSays('loaded'); await soon();
  n.keyboard('8', true);
  t.mock.timers.tick(700);
  assert.strictEqual(told().at(-1), 'keyboard false', 'another window is no answer');
  n.keyboard('7', true);
  assert.strictEqual(told().at(-1), 'keyboard true');
  n.keyboard('7', false);
  assert.strictEqual(told().at(-1), 'keyboard false');
});

test('a click, a short drag and Esc never touch the keyboard', async (t) => {
  const { n, at, say, keys } = setup(t);
  for (const end of ['click', 'cancel']) { at(0, 0); say('press'); say(end); say('idle'); await soon(); }
  assert.deepStrictEqual(keys, []);
  assert.ok(!n.note.isVisible());
});

test('closing gives it back: at once with Esc, after the click has landed otherwise', async (t) => {
  for (const clicked of [false, true]) {
    const { n, keys, noteSays, say } = await opened(t);
    noteSays('loaded'); await soon(); say('reveal'); await soon(); say('spread'); noteSays('painted'); say('idle');
    assert.strictEqual(n.state, 'open');
    if (clicked) n.clicked({ x: 1800, y: 1000 }); else noteSays('close');
    assert.deepStrictEqual(keys, clicked ? ['take'] : ['take', 'return']);
    say('held');
    assert.deepStrictEqual(keys, ['take', 'return']);
    t.mock.timers.reset();
  }
});

test('the note is ready from the start, so the hotkey does not wait for it', (t) => {
  const { n } = setup(t);
  assert.ok(n.note && !n.note.isVisible());
});

// ---- Save to Rough

// The notes are never on the disk here: what is added is only written down.
async function saver(t, how) {
  const s = how ? await opened(t, how) : setup(t), added = [];
  s.n.notes.append = (tab, text) => { added.push([tab, text]); return s.ok !== false; };
  s.n.notes.flush = () => true;
  const drips = () => s.n.stage.sent.filter(([name]) => name === 'note-drip').length;
  const press = async () => { s.n.saveCopied(); await soon(); await soon(); };
  return Object.assign(s, { added, drips, press });
}

test('Save to Rough: text is added, a drop says so, no window and no keyboard', async (t) => {
  const s = await saver(t);
  s.copy.text = '\r\n  two\r\nlines \r\n\r\n';
  await s.press();
  assert.deepStrictEqual(s.added, [['rough', '  two\nlines']]);
  assert.strictEqual(s.drips(), 1);
  assert.ok(!s.n.note.isVisible() && s.n.state === 'closed');
  assert.deepStrictEqual(s.keys, []);
});

test('the clipboard is read only on the press; private, empty or no text adds nothing', async (t) => {
  const s = await saver(t);
  for (let i = 0; i < 200; i++) s.tick();
  assert.deepStrictEqual(s.copied, []);
  for (const state of ['private', 'none', 'busy', 'long', '']) { s.copy.state = state; s.copy.text = 'secret'; await s.press(); }
  s.copy.state = 'text'; s.copy.text = ' \n '; await s.press();
  assert.deepStrictEqual([s.added, s.drips(), s.copied.length], [[], 0, 6]);
});

test('no drop when it could not be saved', async (t) => {
  const s = await saver(t);
  s.ok = false;
  await s.press();
  assert.deepStrictEqual([s.added.length, s.drips()], [1, 0]);
});

test('a key held down adds it once; the next copy, or later, adds again', async (t) => {
  const s = await saver(t);
  for (let i = 0; i < 40; i++) { await s.press(); t.mock.timers.tick(i ? 33 : 1000); }
  assert.strictEqual(s.added.length, 1);
  s.copy.seq = 2; await s.press();
  t.mock.timers.tick(1300); await s.press();
  assert.strictEqual(s.added.length, 3);
});

test('while the note is open its page adds it, never the file behind its back', async (t) => {
  const s = await saver(t, 'drop');
  s.noteSays('loaded'); await soon(); s.say('reveal'); await soon(); s.say('spread'); s.noteSays('painted');
  const { keys } = s;
  await s.press();
  assert.deepStrictEqual(s.n.note.sent.at(-1), ['note-add', 'copied']);
  s.noteSays('added', true); await soon();
  assert.deepStrictEqual([s.added, s.drips()], [[], 0], 'the big drop is still moving');
  s.say('idle');
  assert.deepStrictEqual([s.n.state, s.drips()], ['open', 1]);
  assert.deepStrictEqual(keys, ['take'], 'only from opening it');
  // Closing: still the page's, until its window is gone.
  s.copy.seq = 2; s.noteSays('close'); s.say('held');
  await s.press();
  assert.deepStrictEqual([s.n.note.sent.at(-1)[0], s.added], ['note-add', []]);
  s.noteSays('added', true); t.mock.timers.tick(100); s.say('idle'); await soon();
  s.copy.seq = 3; await s.press();
  assert.strictEqual(s.added.length, 1);
});

test('a page may copy a result, and nothing else; Clear is only for Rough', (t) => {
  const { n, noteSays, copied } = setup(t);
  for (const s of ['₹700', '₹1000', '-$2.50', '1.5e30', '-0.3']) noteSays('copy', s);
  assert.strictEqual(copied.length, 5);
  for (const s of ['', 'hello', '₹', 'Rs 5', '1 2', '5\n6', '7'.repeat(50), null, { a: 1 }]) noteSays('copy', s);
  assert.strictEqual(copied.length, 5);
  const did = [];
  n.notes.clear = (tab) => { did.push(tab); return false; }; n.notes.undo = n.notes.clear;
  for (const name of ['clear', 'undo']) for (const tab of ['important', 'rough', '../x']) noteSays(name, tab);
  assert.deepStrictEqual(did, ['rough', 'rough']);
});
