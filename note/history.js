// Ctrl+Z for one tab. The browser keeps a single list for the whole page, so after
// switching tabs it undid the hidden one first. Steps are only in memory.

(function (root, make) {
  if (typeof module !== 'undefined' && module.exports) module.exports = make();
  else root.Steps = make();
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const MOST = 500, PAUSE_MS = 1500;

  class Steps {
    constructor() { this.text = ''; this.done = []; this.undone = []; }

    // What the file says. The same text as before: its steps still fit.
    load(text) {
      if (text === this.text) return;
      this.text = text;
      this.done = [];
      this.undone = [];
    }

    // The text after a change, with the cursor where that left it. A word typed,
    // or characters deleted in a row, are one step.
    record(text, cursor, now) {
      const old = this.text;
      if (text === old) return;
      this.text = text;
      this.undone = [];
      const least = Math.min(old.length, text.length);
      let tail = 0, at = 0;
      while (tail < least && tail < text.length - cursor && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
      while (at < least - tail && old[at] === text[at]) at++;
      const step = { at, out: old.slice(at, old.length - tail), in: text.slice(at, text.length - tail), t: now };
      const last = this.done[this.done.length - 1];
      if (last && now - last.t < PAUSE_MS && this._joins(last, step)) return;
      this.done.push(step);
      if (this.done.length > MOST) this.done.shift();
    }

    _joins(last, s) {
      if (!s.out && !last.out && s.in.length === 1 && s.at === last.at + last.in.length) {
        if (s.in === '\n' || last.in.endsWith('\n') || (/\S/.test(s.in) && /\s$/.test(last.in))) return false; // the next word or line
        last.in += s.in;
      } else if (!s.in && !last.in && s.out.length === 1 && s.at + 1 === last.at) {
        last.at = s.at; last.out = s.out + last.out; // Backspace
      } else if (!s.in && !last.in && s.out.length === 1 && s.at === last.at) last.out += s.out; // Delete
      else return false;
      last.t = s.t;
      return true;
    }

    // One step back or forward: { text, cursor }, or null when there is none.
    undo() { return this._move(this.done, this.undone, 'in', 'out'); }
    redo() { return this._move(this.undone, this.done, 'out', 'in'); }
    _move(from, to, gone, back) {
      const s = from.pop();
      if (!s) return null;
      s.t = -Infinity; // what is typed next is a step of its own
      to.push(s);
      this.text = this.text.slice(0, s.at) + s[back] + this.text.slice(s.at + s[gone].length);
      return { text: this.text, cursor: s.at + s[back].length };
    }
  }

  return Steps;
});
