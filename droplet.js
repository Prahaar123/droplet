// Droplet: a liquid open/close animation for a panel.
//
// Opening: a drop swells out of the screen edge, pinches off, falls with
// gravity (stretching as it speeds up), splashes where the panel will be and
// spreads into it on a spring, throwing a few small droplets that merge back.
// Closing: the panel pulls together into a drop that rises back into the edge
// and is absorbed. `origin` picks the edge, 'top', 'bottom', 'left' or
// 'right', so the same motion works for a taskbar on any side.
//
// This file is only the motion. Every frame `onFrame(droplet)` is called, and
// `shapes()` says what the liquid looks like: a rounded body, a bulge at the
// edge and the splash droplets. glass.js paints it; while `goo` is set, nearby
// shapes melt into each other, which gives the neck when the drop pinches off.
//
// No dependencies; works in any browser.

(function (root) {
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  // island's springs (island.html, "Spring"). The panel's size follows them
  // from the moment it is asked to open or close, so both move alike; the drop
  // is what happens in the first moments, and joins the curve when it lands.
  const OPEN = [240, 21];
  const CLOSE = [560, 48];
  const FORM = 0.045; // s, the drop swelling out of the edge
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

  // A damped spring on one number.
  class Spring {
    constructor(x = 0) { this.x = x; this.v = 0; this.t = x; this.k = 200; this.c = 20; }
    set(target, k, c) { this.t = target; if (k) this.k = k; if (c) this.c = c; }
    jump(x) { this.x = x; this.t = x; this.v = 0; }
    step(dt) {
      const a = -this.k * (this.x - this.t) - this.c * this.v;
      this.v += a * dt;
      this.x += this.v * dt;
    }
    get done() { return Math.abs(this.x - this.t) < 0.4 && Math.abs(this.v) < 6; }
  }

  class Droplet {
    constructor(host, opts = {}) {
      this.host = host;
      this.origin = opts.origin || 'top';
      this.drop = opts.dropSize || 30;
      this.radius = opts.radius || 24;
      this.gravity = opts.gravity || 9000;
      this.onReveal = opts.onReveal || (() => {});
      this.reduced = !!opts.reducedMotion;
      this.phase = 'closed';
      this.anchorX = 0;
      this.level = 0;
      this.rect = null;
      this.raf = 0;
      this.last = 0;
      this.splash = [];
      this.cx = new Spring(); this.cy = new Spring();
      this.w = new Spring(); this.h = new Spring();
      this.mw = new Spring(); this.mh = new Spring();
      this.u = new Spring();                       // 0..1, island's open or close spring
      this.off = [new Spring(), new Spring(), new Spring()]; // how far w, h, cy are from it
      this.onFrame = opts.onFrame || (() => {});
    }

    get isOpen() { return this.phase === 'open' || this.phase === 'splat' || this.phase === 'flow'; }

    // From the left or right edge it is the same motion with x and y swapped:
    // swapped on the way in here, and back again in shapes().
    get _side() { return this.origin === 'left' || this.origin === 'right'; }
    get _near() { return this.origin === 'top' || this.origin === 'left'; }
    get _span() { return this._side ? this.host.clientWidth : this.host.clientHeight; }
    _in(r) { return this._side ? { x: r.y, y: r.x, w: r.h, h: r.w } : { ...r }; }

    // y measured from the origin edge, inward. Converts to host coordinates.
    _y(y) { return this._near ? y : this._span - y; }
    _oy(screenY) { return this._near ? screenY : this._span - screenY; }

    open(rect) {
      rect = this.rect = this._in(rect);
      this._resolveClose && this._resolveClose();
      return new Promise((resolve) => {
        this._resolveOpen = resolve;
        if (this.reduced) {
          this._setPanel();
          this.phase = 'open';
          this._render();
          this.onReveal();
          return this._finishOpen();
        }
        const D = this.drop;
        // Opened again while closing: spread from wherever the liquid is.
        this.u.jump(0);
        this.u.set(1, ...OPEN);
        if (this.phase === 'gather') {
          this.phase = 'splat';
          this.revealed = false;
          this._join();
          return this._start();
        }
        this.anchorX = rect.x + rect.w / 2;
        // Lands just inside the panel's near edge, so the fall is short, and
        // spreads from there.
        this.impact = this._oy(this._near ? rect.y : rect.y + rect.h) + D * 1.3;
        this.cx.jump(this.anchorX);
        this.cy.jump(-D * 0.4);
        this.w.jump(D * 0.3); this.h.jump(D * 0.3);
        if (this.phase !== 'hint') { this.mw.jump(0); this.mh.jump(0); }
        this.mw0 = this.mw.x; this.mh0 = this.mh.x; // grow on from the hint
        this.splash = [];
        this.revealed = false;
        this.phase = 'form';
        this.t = 0;
        this._start();
      });
    }

    // While closed: the edge bulges a little, more as `level` goes 0..1, to
    // show where the drop will come from. 0 takes it back.
    hint(level, anchorX) {
      if (this.phase !== 'closed' && this.phase !== 'hint') return;
      if (level <= 0 && this.phase === 'closed') return;
      const D = this.drop;
      if (this.phase === 'closed') { this.mw.jump(D * 0.6); this.mh.jump(0); }
      this.anchorX = anchorX;
      this.level = level;
      this.mw.set(level > 0 ? D * (1 + 1.1 * level) : D * 0.6, 420, 34);
      this.mh.set(level > 0 ? D * (0.12 + 0.5 * level) : 0, 420, 34);
      this.phase = 'hint';
      if (this.reduced) { this.mw.jump(this.mw.t); this.mh.jump(this.mh.t); }
      this._start();
    }

    close() {
      return new Promise((resolve) => {
        this._resolveClose = resolve;
        if (this.phase === 'closed') return this._finishClose();
        if (this.reduced) { this.phase = 'closed'; return this._finishClose(); }
        const D = this.drop;
        this.from = { w: this.w.x, h: this.h.x, top: this.cy.x - this.h.x / 2 };
        this.u.jump(1);
        this.u.set(0, ...CLOSE);
        this.phase = 'gather';
        this.t = 0;
        this._start();
      });
    }

    // Follow a panel that changes size while open (a section expanding).
    resize(rect) {
      rect = this.rect = this._in(rect);
      if (this.phase !== 'open' && this.phase !== 'flow') return; // still opening: it reads rect as it goes
      this.anchorX = rect.x + rect.w / 2;
      this.cx.set(rect.x + rect.w / 2, 320, 32);
      this.cy.set(this._oy(rect.y + rect.h / 2), 320, 32);
      this.w.set(rect.w, 320, 32);
      this.h.set(rect.h, 320, 32);
      if (this.phase === 'open') { this.phase = 'flow'; this._start(); }
    }

    _setPanel() {
      const r = this.rect;
      this.cx.jump(r.x + r.w / 2);
      this.cy.jump(this._oy(r.y + r.h / 2));
      this.w.jump(r.w); this.h.jump(r.h);
      this.mw.jump(0); this.mh.jump(0);
      this.splash = [];
    }

    _start() {
      if (this.raf) return;
      this.last = performance.now();
      this.resting = false;
      const loop = (now) => {
        // The first frame's timestamp can lie before _start().
        const dt = Math.max(0, Math.min((now - this.last) / 1000, 1 / 20));
        this.last = now;
        // Small fixed steps keep the springs stable at any frame rate.
        const steps = Math.ceil(dt / (1 / 240));
        for (let i = 0; i < steps; i++) this._step(dt / steps);
        this._render();
        if (this.phase === 'open' || this.phase === 'closed' || this.resting) { this.raf = 0; return; }
        this.raf = requestAnimationFrame(loop);
      };
      this.raf = requestAnimationFrame(loop);
    }

    _step(dt) {
      const D = this.drop;
      this.t += dt;
      this.u.step(dt);
      for (const s of this.splash) {
        s.vy += this.gravity * 0.55 * dt;
        s.x += s.vx * dt; s.y += s.vy * dt;
        s.vx *= 1 - 4 * dt;
        s.life -= dt;
      }
      this.splash = this.splash.filter((s) => s.life > 0);

      this.resting = false;
      switch (this.phase) {
        case 'hint': {
          this.mw.step(dt); this.mh.step(dt);
          const still = (sp) => Math.abs(sp.x - sp.t) < 0.05 && Math.abs(sp.v) < 0.5;
          this.resting = still(this.mw) && still(this.mh);
          if (this.level <= 0 && this.mh.x < 0.3) this.phase = 'closed';
          break;
        }
        case 'form': {
          // The edge bulges and a drop swells out of it, still attached.
          const p = easeOutCubic(clamp(this.t / FORM, 0, 1));
          const d = lerp(D * 0.3, D, p);
          this.mw.jump(lerp(this.mw0, D * 1.7, p));
          this.mh.jump(lerp(this.mh0, D * 0.6, p));
          this.w.jump(d * 0.94);
          this.h.jump(d * 1.12);
          this.cy.jump(lerp(-D * 0.4, D * 0.62, p));
          if (this.t >= FORM) { this.phase = 'fall'; this.vy = 700; this.mw.set(D * 0.6, 900, 48); this.mh.set(0, 900, 48); }
          break;
        }
        case 'fall': {
          this.vy += this.gravity * dt;
          this.cy.jump(this.cy.x + this.vy * dt);
          const s = clamp(this.vy / 2200, 0, 0.42);
          this.w.jump(D * (1 - s * 0.38));
          this.h.jump(D * (1 + s));
          this.mw.step(dt); this.mh.step(dt);
          if (this.cy.x >= this.impact) this._splat();
          break;
        }
        case 'splat': {
          this.mw.step(dt); this.mh.step(dt);
          for (const o of this.off) o.step(dt);
          const [w, h, cy] = this._size();
          this.w.jump(Math.max(1, w - this.off[0].x));
          this.h.jump(Math.max(1, h - this.off[1].x));
          this.cy.jump(cy - this.off[2].x);
          if (!this.revealed && this.w.x > this.rect.w * 0.45 && this.h.x > this.rect.h * 0.4) {
            this.revealed = true;
            this.onReveal();
          }
          if (this.revealed && this.splash.length === 0 && Math.abs(this.u.x - 1) < 0.001 && Math.abs(this.u.v) < 0.01) {
            this._setPanel();
            this.phase = 'open';
            this._finishOpen();
          }
          break;
        }
        case 'flow': { // the panel changed size while open
          const springs = [this.cx, this.cy, this.w, this.h];
          for (const sp of springs) sp.step(dt);
          if (springs.every((sp) => sp.done)) { this._setPanel(); this.phase = 'open'; }
          break;
        }
        case 'gather': {
          this.mw.step(dt); this.mh.step(dt);
          const f = this.from;
          this.w.jump(lerp(D, f.w, this.u.x));
          this.h.jump(lerp(D, f.h, this.u.x));
          this.cy.jump(f.top + this.h.x / 2);
          if (this.u.x < 0.05) {
            this.phase = 'rise';
            this.vy = -500;
          }
          break;
        }
        case 'rise': {
          this.vy -= this.gravity * 2 * dt;
          this.cy.jump(this.cy.x + this.vy * dt);
          this.cx.step(dt);
          const s = clamp(-this.vy / 2200, 0, 0.42);
          this.w.jump(D * (1 - s * 0.38));
          this.h.jump(D * (1 + s));
          // Near the edge a meniscus reaches out and swallows the drop.
          if (this.cy.x < D * 2.2) { this.mw.set(D * 1.7, 2600, 80); this.mh.set(D * 0.6, 2600, 80); }
          if (this.cy.x < -D * 0.6) { this.mw.set(D * 0.6, 4000, 126); this.mh.set(0, 4000, 126); this.phase = 'absorb'; }
          this.mw.step(dt); this.mh.step(dt);
          break;
        }
        case 'absorb': {
          this.mw.step(dt); this.mh.step(dt);
          if (this.mh.x < 2) {
            this.phase = 'closed';
            this._finishClose();
          }
          break;
        }
      }
    }

    // Where island's spring has the panel now; its top edge stays put.
    _size() {
      const r = this.rect, h = r.h * this.u.x;
      const edge = this._near ? r.y : this._span - r.y - r.h;
      return [r.w * this.u.x, h, edge + h / 2];
    }

    // Glide from the current shape onto that curve within ~100 ms.
    _join() {
      const now = [this.w.x, this.h.x, this.cy.x];
      this._size().forEach((v, i) => { this.off[i].jump(v - now[i]); this.off[i].set(0, 2000, 89); });
      this.mw.set(0, 900, 48); this.mh.set(0, 900, 48);
    }

    _splat() {
      const D = this.drop;
      this.phase = 'splat';
      this.cy.jump(this.impact);
      // Squash on impact, then spread into the panel with a little overshoot.
      this.w.jump(D * 1.55); this.h.jump(D * 0.62);
      this._join();
      for (let i = 0; i < 6; i++) {
        const a = (-0.5 + (i / 5)) * Math.PI * 0.9 - Math.PI / 2;
        const speed = 380 + Math.random() * 260;
        this.splash.push({
          x: this.cx.x, y: this.impact,
          vx: Math.cos(a) * speed * 1.4, vy: Math.sin(a) * speed,
          r: 5 + Math.random() * 4, life: 0.14 + Math.random() * 0.1,
        });
      }
    }

    _render() { this.onFrame(this); }

    // The liquid right now, in host coordinates; null when there is none.
    shapes() {
      if (this.phase === 'closed') return null;
      const D = this.drop;
      const w = Math.max(this.w.x, 0.1), h = Math.max(this.h.x, 0.1);
      const half = Math.min(w, h) / 2;
      // Round like a drop while small, the panel's corner radius once big.
      const size = clamp((Math.min(w, h) - D * 1.6) / (D * 4), 0, 1);
      const cy = this._y(this.cy.x);
      const hint = this.phase === 'hint';
      const s = {
        side: this._side,
        body: hint ? null : { x: this.cx.x - w / 2, y: cy - h / 2, w, h, r: Math.min(half, lerp(half, this.radius, size)) },
        ax: this.anchorX, edge: this._y(0), dir: this._near ? 1 : -1,
        mw: Math.max(this.mw.x, 0), mh: Math.max(this.mh.x, 0),
        splash: this.splash.map((s) => ({ x: s.x, y: this._y(s.y), r: s.r * clamp(s.life / 0.2, 0.3, 1) })),
        goo: this.phase !== 'open' && !hint,
        glint: clamp(1 - (w - D) / (D * 1.6), 0, 1),
        size,
        alpha: hint ? 0.55 + 0.45 * this.level : 1, // faint until the cursor is close
      };
      if (this._side) {
        const b = s.body;
        if (b) s.body = { x: b.y, y: b.x, w: b.h, h: b.w, r: b.r };
        s.splash = s.splash.map((d) => ({ x: d.y, y: d.x, r: d.r }));
      }
      return s;
    }

    _finishOpen() { const r = this._resolveOpen; this._resolveOpen = null; if (r) r(); }
    _finishClose() { const r = this._resolveClose; this._resolveClose = null; if (r) r(); }
  }

  root.Droplet = Droplet;
  Object.assign(Droplet, { Spring, OPEN, CLOSE }); // for Dragnote's drop (note/pull.js)
})(typeof window !== 'undefined' ? window : globalThis);
