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
  const n = new Dragnote({ windowId: () => '7', takeKeyboard: () => keys.push('take'), returnKeyboard: () => keys.push('return'), dir: path.join(os.tmpdir(), 'no-such-dragnote'), settings: () => world.settings, open: (url, name) => { if (n.options(name, url)) n.created(new Win(), name); }, look: () => ({}), capture() {}, changed() {}, busy: () => world.busy, askFull: (p) => n.fullscreen({ ...p, on: world.full.has(p.x < 1920 ? 1 : 2) }) });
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
  return { n, wins, world, say, tick, at, keys, noteSays, told };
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
