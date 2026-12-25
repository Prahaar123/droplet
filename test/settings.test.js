const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store, DEFAULTS, clean, goodKeys, seen } = require('../settings/store');

test('anything that is not a settings object gives the defaults', () => {
  for (const raw of [null, undefined, [], 'x', 5, true]) assert.deepStrictEqual(clean(raw), DEFAULTS);
});

test('each bad value falls back alone, unknown ones are dropped', () => {
  const v = clean({ look: 'x', theme: 1, accent: '__proto__', hotkey: 'yes', transparency: '70', keys: 'Ctrl+C', hotZone: 'on', position: 'top-left', evil: 1 });
  assert.deepStrictEqual(v, { ...DEFAULTS, position: 'top-left' });
});

test('there are always four different buttons', () => {
  assert.deepStrictEqual(clean({ buttons: ['calc', 'calc', 'nope', 'toString', 3] }).buttons, ['calc', 'power', 'night', 'hotspot']);
  assert.deepStrictEqual(clean({ buttons: [] }).buttons, DEFAULTS.buttons);
  assert.deepStrictEqual(clean({ buttons: ['lock', 'calc', 'awake', 'snip', 'power'] }).buttons, ['lock', 'calc', 'awake', 'snip']);
});

test('the defaults are never changed by a caller', () => {
  clean(null).buttons.push('x');
  assert.strictEqual(DEFAULTS.buttons.length, 4);
});

test('every on/off setting can be switched, and only with true or false', () => {
  const flags = Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'boolean');
  assert.ok(flags.includes('updates') && flags.includes('winA'));
  for (const k of [...flags, 'hotZone']) {
    for (const on of [true, false]) assert.strictEqual(clean({ [k]: on })[k], on, k);
    assert.strictEqual(clean({ [k]: 1 })[k], DEFAULTS[k], k);
  }
});

test('Dragnote: on and hidden from screen shares by default, its hotkey checked like the other', () => {
  assert.deepStrictEqual(['note', 'noteDrag', 'noteHotkey', 'noteHidden', 'noteKeys'].map((k) => DEFAULTS[k]), [true, true, true, true, 'Ctrl+Alt+N']);
  assert.deepStrictEqual([DEFAULTS.noteSave, DEFAULTS.noteSaveKeys, clean({ noteSaveKeys: 'Ctrl+V' }).noteSaveKeys, clean({ noteSaveKeys: 'Ctrl+Alt+V' }).noteSaveKeys], [true, 'Ctrl+Alt+R', 'Ctrl+Alt+R', 'Ctrl+Alt+V']);
  assert.strictEqual(clean({ noteKeys: 'Ctrl+N' }).noteKeys, 'Ctrl+Alt+N');
  assert.strictEqual(clean({ noteKeys: 'Ctrl+Shift+N' }).noteKeys, 'Ctrl+Shift+N');
});

test('uninstalling leaves the notes', () => {
  assert.strictEqual(require('../build/github').nsis.deleteAppDataOnUninstall, false);
  assert.ok(!/APPDATA|RMDir/i.test(fs.readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8')));
});

test('transparency stays in range', () => {
  assert.deepStrictEqual([-5, 1e9, 33.4, NaN].map((t) => clean({ transparency: t }).transparency), [0, 100, 33, 70]);
});

test('hotkeys cannot take everyday shortcuts', () => {
  for (const k of ['Ctrl+Alt+C', 'Ctrl+Shift+Space', 'Ctrl+F5', 'Alt+Shift+9']) assert.ok(goodKeys(k), k);
  for (const k of ['Ctrl+C', 'Shift+A', 'Alt+F4', 'Ctrl+Ctrl+A', 'A', 'Ctrl+Alt+', 'Shift+F5', 'Meta+A', 5, null]) assert.ok(!goodKeys(k), String(k));
});

test('a bad value in a change keeps the old one; the file survives a round trip and garbage', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'droplet-'));
  try {
    const a = new Store(dir);
    a.load();
    a.update({ theme: 'dark', keys: 'Ctrl+Shift+K', hotZone: false });
    a.update({ theme: 'zzz', keys: 'A' });
    a.flush();
    const b = new Store(dir).load();
    assert.deepStrictEqual([b.theme, b.keys, b.hotZone], ['dark', 'Ctrl+Shift+K', false]);
    fs.writeFileSync(a.file, '{broken');
    const { error } = console;
    console.error = () => {};
    try { assert.deepStrictEqual(new Store(dir).load(), DEFAULTS); } finally { console.error = error; }
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('the panel comes out only for changes that can be seen on it', () => {
  const change = (patch) => seen(DEFAULTS, clean({ ...DEFAULTS, ...patch }));
  for (const p of [{ look: 'glass' }, { transparency: 20 }, { theme: 'dark' }, { accent: 'blue' }, { buttons: ['calc', 'night', 'hotspot', 'snip'] }, { position: 'top-left' }]) assert.ok(change(p), JSON.stringify(p));
  for (const p of [{}, { hotkey: false }, { keys: 'Ctrl+Shift+K' }, { trayClick: false }, { hotZone: false }, { winA: true }, { updates: false }]) assert.ok(!change(p), JSON.stringify(p));
});
