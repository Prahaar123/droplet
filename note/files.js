// Dragnote's notes: one plain text file per tab, in the user's profile.
//
// Nothing here deletes text by itself: Clear keeps the old text in a file of its
// own, a file changed by another program is kept beside ours, and one that can't
// be read is left alone. What a note says never goes into an error or a log.

const fs = require('fs');
const path = require('path');

const TABS = ['rough', 'important'];
const SAVE_MS = 400;   // after the first change, so long typing is saved on the way too
const RETRY_MS = 2000; // the file is locked, or the disk is full

// Written beside it and moved over it: never half a file. Takes about 2 ms, so the
// note can be saved before it closes. Getting it from Windows' cache onto the disk
// can take 100, which is felt, so that follows in the background (toDisk).
const flushing = new Set();
const waiting = new Map(); // file -> timer
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.new', text);
  try { fs.renameSync(file + '.new', file); } catch (e) {
    // Windows doesn't replace a file that is being flushed. The whole text is in
    // ".new" by now, so writing over it is safe too.
    if (!flushing.has(file)) throw e;
    fs.writeFileSync(file, text);
    fs.unlinkSync(file + '.new');
  }
  clearTimeout(waiting.get(file));
  const t = setTimeout(() => { waiting.delete(file); toDisk(file); }, 1000);
  if (t.unref) t.unref();
  waiting.set(file, t);
}

function toDisk(file, done = () => {}) {
  if (flushing.has(file)) { done(); return; }
  flushing.add(file);
  const end = () => { flushing.delete(file); done(); };
  fs.open(file, 'r+', (e, fd) => (e ? end() : fs.fsync(fd, () => fs.close(fd, end))));
}

// null: there is none. Throws for what is not UTF-8, or it would be saved broken.
function read(file) {
  let bytes;
  try { bytes = fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

const joined = (text, more) => text + (text && !text.endsWith('\n') ? '\n' : '') + more;

class Notes {
  constructor(dir, onStatus = () => {}) {
    this.dir = dir;
    this.onStatus = onStatus; // the page shows when saving fails, and when it works again
    this.timer = null;
    this.failed = false;
    this.tabs = {};
    for (const t of TABS) this.tabs[t] = { text: '', disk: null, dirty: false, unreadable: false, crlf: false };
  }

  file(tab) { return path.join(this.dir, `${tab}.txt`); }
  backup(tab) { return path.join(this.dir, `${tab}.cleared.txt`); }

  // What the page shows. Read anew each time: the files are the user's to edit.
  load() {
    const out = {};
    for (const tab of TABS) {
      const t = this.tabs[tab];
      if (!t.dirty) {
        try {
          t.disk = read(this.file(tab));
          t.crlf = !!t.disk && t.disk.includes('\r\n');
          t.text = (t.disk || '').replace(/\r\n?/g, '\n');
          t.unreadable = false;
        } catch (e) {
          t.unreadable = true;
          console.error('Dragnote: a note could not be read,', e.code || 'not UTF-8');
        }
      }
      out[tab] = this.view(tab);
    }
    return out;
  }

  view(tab) {
    const t = this.tabs[tab];
    return { text: t.unreadable ? '' : t.text, unreadable: t.unreadable, undo: !t.unreadable && fs.existsSync(this.backup(tab)) };
  }

  set(tab, text) {
    const t = this.tabs[tab];
    if (!t || typeof text !== 'string' || t.unreadable || text === t.text) return;
    t.text = text;
    t.dirty = true;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), SAVE_MS);
  }

  // On a new line at the end, for the hotkey while the note is closed. True: it is on the disk.
  append(tab, text) {
    this.load(); // the file may have been changed elsewhere
    const t = this.tabs[tab];
    if (t.unreadable) return false;
    this.set(tab, joined(t.text, text));
    this.flush();
    return !t.dirty;
  }

  // Everything that is not on the disk yet. False: some of it still isn't.
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    let ok = true;
    for (const tab of TABS) if (this.tabs[tab].dirty && !this._save(tab)) ok = false;
    if (!ok) this.timer = setTimeout(() => this.flush(), RETRY_MS);
    if (ok === this.failed) { this.failed = !ok; this.onStatus(ok); }
    return ok;
  }

  _save(tab) {
    const t = this.tabs[tab], file = this.file(tab);
    try {
      const text = t.crlf ? t.text.replace(/\n/g, '\r\n') : t.text;
      // Someone else wrote to it since: theirs is kept beside it.
      let now;
      try { now = read(file); } catch (e) { if (e.code) throw e; now = undefined; }
      if (now !== t.disk && now !== null && now !== text && now !== '') this._keep(tab);
      write(file, text);
      t.disk = text;
      t.dirty = false;
      return true;
    } catch (e) {
      console.error('Dragnote: a note could not be saved,', e.code || e.name);
      return false;
    }
  }

  _keep(tab) {
    for (let i = 2; ; i++) {
      try { fs.copyFileSync(this.file(tab), path.join(this.dir, `${tab} (${i}).txt`), fs.constants.COPYFILE_EXCL); return; }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  }

  // The old text is on the disk before the note is empty. False: nothing changed.
  clear(tab) {
    const t = this.tabs[tab];
    if (!t || t.unreadable || !t.text) return false;
    try { write(this.backup(tab), t.text); } catch (e) { console.error('Dragnote: not cleared,', e.code || e.name); return false; }
    this.set(tab, '');
    this.flush();
    return true;
  }

  // Back it comes, above what was typed since. Its copy goes once the note is saved.
  undo(tab) {
    const t = this.tabs[tab];
    if (!t || t.unreadable) return false;
    let old;
    try { old = read(this.backup(tab)); } catch (e) { console.error('Dragnote: nothing to undo,', e.code || e.name); return false; }
    if (old === null) return false;
    old = old.replace(/\r\n?/g, '\n');
    this.set(tab, t.text ? `${old}\n${t.text}` : old);
    this.flush();
    if (!t.dirty) try { fs.unlinkSync(this.backup(tab)); } catch { /* it only offers Undo once more */ }
    return true;
  }
}

// The last tab, and where the note was. Not in the settings: resetting those must not move it.
class Place {
  constructor(file) {
    this.file = file;
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* the defaults */ }
    this.tab = raw && TABS.includes(raw.tab) ? raw.tab : TABS[0];
    this.rect = raw && [raw.x, raw.y, raw.w, raw.h].every(Number.isFinite) && raw.w > 0 && raw.h > 0 ? { x: raw.x, y: raw.y, w: raw.w, h: raw.h } : null;
    this.saved = this._json();
  }

  _json() { return JSON.stringify({ tab: this.tab, ...this.rect }); }

  save() {
    const json = this._json();
    if (json === this.saved) return;
    try { write(this.file, json); this.saved = json; } catch (e) { console.error('Dragnote: its place was not saved,', e.code || e.name); }
  }
}

module.exports = { Notes, Place, TABS, toDisk };
