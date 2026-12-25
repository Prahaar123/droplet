// The settings: their defaults, what is allowed, and the file. The file is the
// user's to edit, so every value is checked; a bad one falls back to its default.

const fs = require('fs');
const path = require('path');
const { ACCENTS, buttonKeys, defaultButtons } = require('./options');

const DEFAULTS = {
  look: 'solid',
  transparency: 70,    // 0..100, how see-through the glass is
  theme: 'auto',       // 'auto' follows the taskbar
  accent: 'mono',
  buttons: defaultButtons(false),
  position: 'auto',    // follows the taskbar
  hotkey: true,
  keys: 'Ctrl+Alt+C',
  trayClick: true,
  hotZone: null,       // null: on while the taskbar hides itself
  updates: true,       // GitHub edition: look for a new version once a day
  winA: false,
  note: true,          // Dragnote
  noteDrag: true,      // out of the top left corner
  noteHotkey: true,
  noteKeys: 'Ctrl+Alt+N',
  noteSave: true,      // copied text to the end of Rough
  noteSaveKeys: 'Ctrl+Alt+R',
  noteHidden: true,    // from screenshots, recordings and screen shares
};

const CHOICES = {
  look: ['solid', 'glass'],
  theme: ['auto', 'dark', 'light'],
  accent: Object.keys(ACCENTS),
  position: ['auto', 'top-right', 'top-left', 'taskbar'],
};
const SWITCHES = Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'boolean' || k === 'hotZone');

// Two of Ctrl, Alt and Shift with a key, or one with an F key. Fewer would take
// everyday shortcuts such as Ctrl+C away from every app.
function goodKeys(s) {
  const m = typeof s === 'string' && /^((?:(?:Ctrl|Alt|Shift)\+)+)([A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|Delete)$/.exec(s);
  if (!m) return false;
  const mods = m[1].split('+').filter(Boolean);
  if (new Set(mods).size !== mods.length || (mods.length === 1 && mods[0] === 'Shift')) return false;
  return mods.length > 1 || (/^F\d/.test(m[2]) && s !== 'Alt+F4');
}

function clean(raw, store = false) {
  const out = { ...DEFAULTS, buttons: defaultButtons(store) };
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, list] of Object.entries(CHOICES)) if (list.includes(raw[k])) out[k] = raw[k];
  for (const k of SWITCHES) if (typeof raw[k] === 'boolean') out[k] = raw[k];
  if (Number.isFinite(raw.transparency)) out.transparency = Math.round(Math.min(100, Math.max(0, raw.transparency)));
  for (const k of ['keys', 'noteKeys', 'noteSaveKeys']) if (goodKeys(raw[k])) out[k] = raw[k];
  if (Array.isArray(raw.buttons)) {
    // Always four different ones: gaps are filled with the first ones left.
    const known = raw.buttons.filter((b) => buttonKeys(store).includes(b));
    out.buttons = [...new Set([...known, ...defaultButtons(store)])].slice(0, 4);
  }
  return out;
}

// The settings that change how the panel looks or where it is: it is shown for
// them, and for nothing else in the settings window.
const SEEN = ['look', 'transparency', 'theme', 'accent', 'buttons', 'position'];
const seen = (a, b) => SEEN.some((k) => String(a[k]) !== String(b[k]));

class Store {
  constructor(dir, store = false) {
    this.clean = (raw) => clean(raw, store);
    this.file = path.join(dir, 'settings.json');
    this.values = this.clean(null);
    this.timer = null;
  }

  load() {
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('settings: using the defaults,', e.message);
    }
    return (this.values = this.clean(raw));
  }

  // A bad value in the patch leaves the old one, not the default.
  update(patch) {
    const next = this.clean({ ...this.values, ...patch });
    for (const k of Object.keys(patch)) if (k in next && k !== 'hotZone' && k !== 'transparency' && k !== 'buttons' && next[k] !== patch[k]) next[k] = this.values[k];
    this.values = next;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 400); // a slider sends many
    return next;
  }

  reset() {
    this.values = this.clean(null);
    this.save();
    return this.values;
  }

  // Written beside it and moved over it, so a crash can't leave half a file.
  save() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.new', JSON.stringify(this.values, null, 2));
      fs.renameSync(this.file + '.new', this.file);
    } catch (e) {
      console.error('settings:', e.message);
    }
  }

  // On quit: only if something is still waiting to be written.
  flush() { if (this.timer) this.save(); }
}

module.exports = { Store, DEFAULTS, clean, goodKeys, seen };
