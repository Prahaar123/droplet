// Dragnote's drop: droplet.js pulled out of the top left corner of the screen.
//
// The drop follows the cursor on a neck of water. The neck gets thinner, and
// tears once it is too long. Let go close to the corner and the drop springs
// back; further out it spreads into the note there. Closing: the note pulls
// together into a drop that flies back into the corner.
//
// Only the motion, like droplet.js, whose loop, springs and splash it uses; the
// Control Center's own motion is not touched. Coordinates start at the corner.

(function (root) {
  const { Droplet } = root;
  const Bulge = root.Bulge || require('./bulge');
  const { Spring, OPEN, CLOSE } = Droplet;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  const SHORT = 60;   // px from the corner: let go within this and it springs back
  const TEAR = 240;   // the neck tears here
  const MEND = 190;   // and is whole again here
  const FOLLOW = [3000, 98]; // about 30 ms behind the cursor: enough to feel like water
  const MOVED = 50;   // and so does a drag shorter than this, wherever on the bulge it began
  const BACK = [520, 30];
  const DRIP = { at: 42, size: 17, hold: 0.45, fall: 0.17 }; // px, px, s, s: the tiny drop that says "saved"
  const FLY = 0.15;   // s, corner to note with the hotkey

  class Pull extends Droplet {
    constructor(host, opts = {}) {
      super(host, { dropSize: 40, ...opts });
      this.onCaught = opts.onCaught || (() => {}); // back in the corner, nothing left
      this.tear = new Spring();                    // 0: the neck is whole, 1: torn
      this.offX = new Spring();
      this.a = new Spring();                       // 0: a hint, 1: armed
      this.armed = false;
      this.near = 0;                               // the hint's last level
      this.grown = 0;                              // 0..1, how much of the drop is out
    }

    // The bulge: only a faint hint that something is here, until it is armed.
    hint(level) {
      this.near = level;
      if (this.armed || (this.phase !== 'closed' && this.phase !== 'hint')) return;
      if (level <= 0 && this.phase === 'closed') return;
      if (this.phase === 'closed') { this.mw.jump(10); this.mh.jump(0); }
      this.level = level;
      this.mw.set(level > 0 ? 14 + 12 * level : 10, 420, 34);
      this.mh.set(level > 0 ? 2 + 4 * level : 0, 420, 34);
      this.a.set(0, 420, 34);
      this._bulge();
    }

    // The corner was touched: it pops out, and can be grabbed.
    arm(on) {
      if (on && this.phase === 'drip') this.phase = 'closed'; // the user comes first
      if (on === this.armed || (on && this.phase !== 'closed' && this.phase !== 'hint')) return;
      this.armed = on;
      if (!on) { this.hint(this.near); return; }
      if (this.phase === 'closed') { this.mw.jump(10); this.mh.jump(0); }
      this.level = 1;
      this.mw.set(Bulge.ARMED.w, 900, 38);
      this.mh.set(Bulge.ARMED.k, 900, 38);
      this.a.set(1, 900, 38);
      this._bulge();
    }

    _bulge() {
      this.phase = 'hint';
      if (this.reduced) for (const s of [this.mw, this.mh, this.a]) s.jump(s.t);
      this._start();
    }

    // Text was saved without opening the note: a tiny drop shows up beside the
    // corner, and the corner drinks it. Never while anything else moves here.
    drip() {
      if (this.armed || (this.phase !== 'closed' && this.phase !== 'hint')) return;
      if (this.phase === 'closed') { this.mw.jump(10); this.mh.jump(0); }
      this.cx.jump(DRIP.at); this.cy.jump(DRIP.at);
      this.w.jump(this.reduced ? DRIP.size : 2);
      this.w.set(DRIP.size, 700, 32);
      this.h.jump(this.w.x);
      this.mw.set(10, 420, 34); this.mh.set(0, 420, 34);
      this.a.jump(0);
      this.splash = [];
      this.grown = 1;
      this.sunk = false;
      this.t = 0;
      this.phase = 'drip';
      this._start();
    }

    _drip(dt) {
      this.mw.step(dt); this.mh.step(dt);
      const q = (this.t - DRIP.hold) / DRIP.fall;
      if (this.sunk || (this.reduced && q >= 1)) {
        if (this.reduced || this.mh.x < 0.4) { this.phase = 'closed'; if (this.near > 0) this.hint(this.near); }
        return;
      }
      this.w.step(dt);
      this.h.jump(this.w.x);
      if (q <= 0 || this.reduced) return;
      const at = DRIP.at * (1 - Math.pow(Math.min(1, q), 1.8));
      this.cx.jump(at); this.cy.jump(at);
      if (q > 0.4) { this.mw.set(34, 2600, 80); this.mh.set(11, 2600, 80); }
      if (q >= 1) { this.sunk = true; this.mw.set(10, 700, 50); this.mh.set(0, 700, 50); }
    }

    get reach() { return Math.hypot(this.cx.x, this.cy.x); }

    pull(x, y) {
      if (this.phase !== 'pull') {
        if (this.phase !== 'hint' && this.phase !== 'closed') return;
        this._out();
        this.phase = 'pull';
      }
      this.cx.set(x, ...FOLLOW);
      this.cy.set(y, ...FOLLOW);
      this._start();
    }

    _out() {
      this.cx.jump(0); this.cy.jump(0);
      this.w.jump(4); this.h.jump(4);
      this.tear.jump(0);
      this.grown = 0;
      this.splash = [];
      this.level = 1;
      this.armed = false;
      this.near = 0;
      this.a.set(0, 900, 48);
    }

    // Whether letting go at x, y springs back, for a drag that began at x0, y0.
    static short(x, y, x0 = 0, y0 = 0) { return Math.hypot(x, y) < SHORT || Math.hypot(x - x0, y - y0) < MOVED; }

    back() {
      return new Promise((resolve) => {
        this._resolveClose = resolve;
        if (this.phase !== 'pull') { // only the bulge was there
          if (this.phase === 'hint') this.hint(0);
          return this._finishClose();
        }
        if (this.reduced) return this._gone();
        this.phase = 'back';
        this.cx.set(-this.drop * 0.5, ...BACK);
        this.cy.set(-this.drop * 0.5, ...BACK);
        this._start();
      });
    }

    // Into the note, from where the drop is; without one, out of the corner first.
    spread(rect) {
      this.rect = { ...rect };
      return new Promise((resolve) => {
        this._resolveOpen = resolve;
        this.revealed = false;
        if (this.reduced) {
          this._setPanel();
          this.phase = 'open';
          this._render();
          this.onReveal();
          return this._finishOpen();
        }
        if (this.phase === 'pull') this._land();
        else {
          this._out();
          this.phase = 'fly';
          this.t = 0;
          this.to = { x: rect.x + rect.w / 2, y: rect.y + Math.min(60, rect.h / 2) };
        }
        this._start();
      });
    }

    // The note is already there: draw it, to take it over from its window.
    hold(rect) {
      this.rect = { ...rect };
      this._setPanel();
      this.tear.jump(1);
      this.phase = 'open';
      this._render();
    }

    close() {
      return new Promise((resolve) => {
        this._resolveClose = resolve;
        if (this.reduced || this.phase === 'closed') return this._gone();
        this.from = { x: this.cx.x, y: this.cy.x, w: this.w.x, h: this.h.x };
        const left = this.cx.x - this.w.x / 2, top = this.cy.x - this.h.x / 2;
        this.to = { x: left + Math.min(70, this.w.x / 2), y: top + Math.min(60, this.h.x / 2) };
        this.splash = [];
        this.tear.jump(1);
        this.grown = 1;
        this.u.jump(1);
        this.u.set(0, ...CLOSE);
        this.phase = 'shrink';
        this._start();
      });
    }

    _gone() {
      this.phase = 'closed';
      this.splash = [];
      this._render();
      this.onCaught();
      this._finishClose();
    }

    // The drop becomes the note on island's open spring, from its own place.
    _land() {
      const { x: cx } = this.cx, { x: cy } = this.cy;
      this.start = { x: cx, y: cy };
      this.phase = 'spread';
      this.u.jump(0);
      this.u.set(1, ...OPEN);
      this.off.forEach((o, i) => { o.jump([-this.w.x, -this.h.x, 0][i]); o.set(0, 2000, 89); });
      this.tear.set(1, 1400, 75);
      this.mw.set(10, 900, 48); this.mh.set(0, 900, 48);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + Math.random() * 0.5, speed = 380 + Math.random() * 260;
        this.splash.push({ x: cx, y: cy, vx: Math.cos(a) * speed * 1.3, vy: Math.sin(a) * speed, r: 5 + Math.random() * 4, life: 0.14 + Math.random() * 0.1 });
      }
    }

    // The drop fills as it leaves the corner. The corner's bulge feeds the neck.
    _feed(dt) {
      const L = this.reach;
      this.grown = clamp(L / 90, 0, 1);
      const D = this.drop * lerp(0.45, 1, this.grown);
      this.w.jump(D); this.h.jump(D);
      if (L > TEAR && this.tear.t !== 1) this.tear.set(1, 1400, 75);
      else if (L < MEND && this.tear.t !== 0) this.tear.set(0, 900, 60);
      this.tear.step(dt);
      const whole = 1 - clamp(this.tear.x, 0, 1);
      this.mw.set(whole * 46, 900, 48);
      this.mh.set(whole * 15, 900, 48);
      this.mw.step(dt); this.mh.step(dt);
    }

    _step(dt) {
      super._step(dt); // its own phases, the splash and `u`
      this.a.step(dt);
      if (this.phase === 'hint' && (Math.abs(this.a.x - this.a.t) > 0.002 || Math.abs(this.a.v) > 0.02)) this.resting = false;
      switch (this.phase) {
        case 'drip': this._drip(dt); break;
        case 'pull':
          this.cx.step(dt); this.cy.step(dt);
          this._feed(dt);
          this.resting = [this.cx, this.cy, this.mw, this.mh].every((s) => Math.abs(s.x - s.t) < 0.05 && Math.abs(s.v) < 0.5) && Math.abs(this.tear.x - this.tear.t) < 0.002;
          break;
        case 'back':
          this.cx.step(dt); this.cy.step(dt);
          this._feed(dt);
          if (this.cx.x < 2 && this.cy.x < 2) this._swallow();
          break;
        case 'fly': {
          const p = 1 - Math.pow(1 - clamp(this.t / FLY, 0, 1), 2);
          const x = this.cx.x, y = this.cy.x;
          this.cx.jump(this.to.x * p); this.cy.jump(this.to.y * p);
          this.cx.v = (this.cx.x - x) / dt; this.cy.v = (this.cy.x - y) / dt;
          this._feed(dt);
          if (this.t >= FLY) this._land();
          break;
        }
        case 'spread': {
          this.tear.step(dt); this.mw.step(dt); this.mh.step(dt);
          for (const o of this.off) o.step(dt);
          const r = this.rect, u = this.u.x;
          this.w.jump(Math.max(1, r.w * u - this.off[0].x));
          this.h.jump(Math.max(1, r.h * u - this.off[1].x));
          this.cx.jump(lerp(this.start.x, r.x + r.w / 2, u));
          this.cy.jump(lerp(this.start.y, r.y + r.h / 2, u));
          if (!this.revealed && this.w.x > r.w * 0.45 && this.h.x > r.h * 0.4) { this.revealed = true; this.onReveal(); }
          if (this.revealed && !this.splash.length && Math.abs(u - 1) < 0.002 && Math.abs(this.u.v) < 0.04) {
            this._setPanel();
            this.phase = 'open';
            this._finishOpen();
          }
          break;
        }
        case 'shrink': {
          const f = this.from, D = this.drop, u = this.u.x;
          this.w.jump(lerp(D, f.w, u)); this.h.jump(lerp(D, f.h, u));
          this.cx.jump(lerp(this.to.x, f.x, u)); this.cy.jump(lerp(this.to.y, f.y, u));
          if (u < 0.16) {
            this.phase = 'home';
            this.t = 0;
            this.start = { x: this.cx.x, y: this.cy.x, w: this.w.x, h: this.h.x };
            this.time = clamp(0.08 + this.reach / 11000, 0.09, 0.2);
          }
          break;
        }
        case 'home': {
          const q = clamp(this.t / this.time, 0, 1), p = Math.pow(q, 1.8), s = this.start;
          const x = this.cx.x, y = this.cy.x;
          this.cx.jump(s.x * (1 - p)); this.cy.jump(s.y * (1 - p));
          this.cx.v = (this.cx.x - x) / dt; this.cy.v = (this.cy.x - y) / dt;
          const k = Math.min(1, q * 3);
          this.w.jump(lerp(s.w, this.drop, k)); this.h.jump(lerp(s.h, this.drop, k));
          if (this.reach < 110) { this.mw.set(50, 2600, 80); this.mh.set(16, 2600, 80); }
          this.mw.step(dt); this.mh.step(dt);
          if (q >= 1) this._swallow();
          break;
        }
        case 'caught':
          this.mw.step(dt); this.mh.step(dt);
          if (this.mh.x < 0.4) this._gone();
          break;
      }
    }

    // The corner swells once more, and is flat again.
    _swallow() {
      this.phase = 'caught';
      this.mw.jump(Math.max(this.mw.x, 44)); this.mh.jump(Math.max(this.mh.x, 14));
      this.mw.set(10, 1100, 62); this.mh.set(0, 1100, 62);
    }

    shapes() {
      const s = super.shapes();
      if (!s) return null;
      const D = this.drop;
      s.corner = Bulge.curve(s.mw, s.mh, this.a.x);
      if (this.phase === 'hint') s.alpha = lerp(0.25 + 0.2 * this.level, 1, clamp(this.a.x, 0, 1));
      if (this.phase === 'caught' || (this.phase === 'drip' && this.sunk)) { s.body = null; s.goo = false; }
      if (this.phase === 'pull' || this.phase === 'back' || this.phase === 'fly' || this.phase === 'home' || this.phase === 'spread') this._neck(s.splash);
      if (s.body && this.phase !== 'open') s.glint = clamp(1 - (s.body.w - D) / (D * 1.6), 0, 1) * (this.phase === 'home' || this.phase === 'shrink' ? 1 : this.grown);
      return s;
    }

    // Circles from the drop towards the corner, close enough to melt together
    // (glass.js): a neck while it is whole, a tail behind the drop once torn.
    _neck(out) {
      const from = this.phase === 'spread' ? this.start : { x: this.cx.x, y: this.cy.x };
      const L = Math.hypot(from.x, from.y);
      if (L < 6) return;
      const torn = this.phase === 'home' ? 1 : clamp(this.tear.x, 0, 1);
      const speed = Math.hypot(this.cx.v, this.cy.v);
      const R = Math.min(this.w.x, this.drop) / 2 * (this.phase === 'spread' ? Math.max(0, 1 - this.u.x * 3) : 1);
      const tail = 13 + clamp(speed / 160, 0, 16);
      const thin = lerp(11, 5.5, clamp(L / TEAR, 0, 1)) * (1 - torn) - 5 * torn;
      for (let d = 3; d < L; d += 4) { // d: from the drop's centre
        const r = Math.min(R, thin + R * 0.95 * Math.exp(-Math.max(0, d - R * 0.7) / tail) + 13 * (1 - torn) * Math.exp(-(L - d) / 16));
        if (r > 1.5) out.push({ x: from.x * (1 - d / L), y: from.y * (1 - d / L), r });
        else if (torn >= 1) break;
      }
    }
  }

  root.Pull = Pull;
})(typeof window !== 'undefined' ? window : globalThis);
