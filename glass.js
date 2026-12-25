// Glass: paints the liquid (droplet.js) on a canvas as blurred glass.
//
// The pipeline and the material values are island's (island.html, "Glass";
// github.com/yatinannam/island, MIT): Windows can't blur behind a rounded
// transparent window, so the page captures the screen (its own window is
// excluded from capture), blurs the part behind it, and lays a luminosity
// layer, a tint and a little noise on top. New here: the shape is a liquid,
// and it has a specular rim that is brightest along the top edge.

(function (root) {
  const BLUR = 22;    // CSS px, as in island
  const GOO = 5;      // CSS px, how far apart shapes melt together
  const NS = 'http://www.w3.org/2000/svg';
  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

  function layer() {
    const c = document.createElement('canvas');
    return { c, x: c.getContext('2d') };
  }

  class Glass {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.cfg = { glass: false, dark: true, transparency: 70 };
      this.src = layer(); this.blur = layer(); this.mask = layer(); this.shapes = layer(); this.mat = layer();
      this.map = null;       // where the window sits inside the blur canvas
      this.readyAt = 0;
      this.cap = null; this.info = null; this.active = false; this.stopTimer = 0;
      this.last = null;
      this.box = null;       // the part of the window the canvas covers; null: all of it
      this._size();
      addEventListener('resize', () => { this._size(); this.redraw(); });
    }

    setConfig(c) {
      Object.assign(this.cfg, c);
      if (!this.cfg.glass) this.stop();
      else if (this.active && this.info && !this.cap) this.start(this.info);
      this.redraw();
    }

    // island's material(): "transparency" thins the luminosity and tint layers.
    material() {
      const t = this.cfg.transparency / 100;
      // Solid is island's: its fill and its hairline, no light effects.
      if (!this.cfg.glass) return this.cfg.dark
        ? { solid: '#000', shadow: 0.38, rim: [0.1, 0.1, 0.1, 0.1], rimRgb: '255, 255, 255', sheen: 0 }
        : { solid: '#f2f2f4', shadow: 0.2, rim: [0.08, 0.08, 0.08, 0.08], rimRgb: '0, 0, 0', sheen: 0 };
      return this.cfg.dark ? {
        lum: `rgba(30, 30, 32, ${clamp(0.97 - 0.32 * t)})`, tint: `rgba(24, 24, 26, ${clamp(0.45 - 0.48 * t)})`,
        noise: 0.022, waiting: 'rgba(32, 32, 34, 0.96)', solid: '#000', shadow: 0.38,
        rim: [0.62, 0.16, 0.09, 0.3], sheen: 0.1,
      } : {
        lum: `rgba(246, 246, 248, ${clamp(0.92 - 0.35 * t)})`, tint: `rgba(252, 252, 252, ${clamp(0.5 - 0.45 * t)})`,
        noise: 0.018, waiting: 'rgba(242, 242, 244, 0.97)', solid: '#f2f2f4', shadow: 0.2,
        rim: [1, 0.7, 0.45, 0.85], sheen: 0.5,
      };
    }

    _size() {
      this.dpr = devicePixelRatio || 1;
      const w = Math.round((this.box ? this.box.w : innerWidth) * this.dpr), h = Math.round((this.box ? this.box.h : innerHeight) * this.dpr);
      for (const c of [this.canvas, this.mask.c, this.shapes.c, this.mat.c]) { c.width = w; c.height = h; }
      this.noise = null;
    }

    // Dragnote's window is as big as the screen while the drop moves: paint only
    // around the drop. The caller moves the canvas there.
    setBox(b) {
      const resized = !this.box || b.w !== this.box.w || b.h !== this.box.h;
      this.box = b;
      if (resized) this._size();
    }

    // ---- capture --------------------------------------------------------------

    async start(info) {
      this.info = info;
      this.active = true;
      clearTimeout(this.stopTimer);
      if (!this.cfg.glass) return;
      if (this.cap && this.cap.id === info.sourceId) { this._blur(); return; }
      this.stop();
      const mine = this.cap = { id: info.sourceId, stream: null, video: null };
      try {
        if (info.image) { mine.video = info.image; this._blur(); return; } // browser preview
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { mandatory: {
            chromeMediaSource: 'desktop', chromeMediaSourceId: info.sourceId,
            // Low resolution and frame rate are plenty: it gets heavily blurred.
            maxWidth: Math.round(info.display.width / 3), maxHeight: Math.round(info.display.height / 3), maxFrameRate: 15,
          } },
        });
        if (this.cap !== mine) { stream.getTracks().forEach((t) => t.stop()); return; }
        mine.stream = stream;
        const video = document.createElement('video');
        video.muted = true;
        video.srcObject = stream;
        await video.play();
        mine.video = video;
        const onFrame = () => {
          if (this.cap !== mine) return;
          if (this.active) this._blur();
          video.requestVideoFrameCallback(onFrame);
        };
        video.requestVideoFrameCallback(onFrame);
      } catch (e) {
        console.warn('glass capture failed', e && e.name);
        if (this.cap === mine) this.stop();
      }
    }

    // Keep capturing briefly after a close so a quick re-open is instant.
    rest() {
      this.active = false;
      clearTimeout(this.stopTimer);
      this.stopTimer = setTimeout(() => this.stop(), 4000);
    }

    stop() {
      if (this.cap && this.cap.stream) this.cap.stream.getTracks().forEach((t) => t.stop());
      this.cap = null;
      this.map = null;
      this.readyAt = 0;
    }

    _blur() {
      const v = this.cap && this.cap.video;
      const vw = v && (v.videoWidth || v.width), vh = v && (v.videoHeight || v.height);
      if (!vw || !this.info) return;
      const d = this.info.display, b = this.info.window;
      const sx = vw / d.width, sy = vh / d.height;
      const rx = (b.x - d.x) * sx, ry = (b.y - d.y) * sy, rw = b.width * sx, rh = b.height * sy;
      const px = BLUR * sx, pad = Math.ceil(px * 2.5);
      const w = Math.ceil(rw + pad * 2), h = Math.ceil(rh + pad * 2);
      const { c, x } = this.src;
      if (c.width !== w || c.height !== h) { c.width = this.blur.c.width = w; c.height = this.blur.c.height = h; }
      x.clearRect(0, 0, w, h);
      x.drawImage(v, rx - pad, ry - pad, w, h, 0, 0, w, h);
      // Nothing exists past the edges of the screen: stretch the last real row
      // and column outward to keep the blur solid there.
      const top = Math.max(0, Math.ceil(pad - ry));
      if (top > 0) x.drawImage(c, 0, top, w, 1, 0, 0, w, top);
      const right = Math.floor(vw - (rx - pad));
      if (right < w) x.drawImage(c, right - 1, 0, 1, h, right, 0, w - right, h);
      const bx = this.blur.x;
      bx.clearRect(0, 0, w, h);
      bx.filter = `blur(${px}px) saturate(1.4)`;
      bx.drawImage(c, 0, 0);
      bx.filter = 'none';
      this.map = { x: pad, y: pad, w: rw, h: rh };
      if (!this.readyAt) this.readyAt = performance.now();
      this.redraw();
    }

    // ---- painting ---------------------------------------------------------------

    redraw() { if (this.last) this.draw(this.last); }

    clear() {
      this.last = null;
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    // The bulge at the screen edge: a bell curve that starts just past the edge.
    _bell(s) {
      if (s.corner) return this._corner(s);
      const p = new Path2D(), k = s.dir, a = s.ax, e = s.edge, w = s.mw, h = s.mh * k;
      p.moveTo(a - w, e - 2 * k);
      p.lineTo(a - w, e);
      p.bezierCurveTo(a - w * 0.5, e, a - w * 0.48, e + h, a, e + h);
      p.bezierCurveTo(a + w * 0.48, e + h, a + w * 0.5, e, a + w, e);
      p.lineTo(a + w, e - 2 * k);
      p.closePath();
      if (!s.side) return p;
      const q = new Path2D();
      q.addPath(p, new DOMMatrix([0, 1, 1, 0, 0, 0])); // x and y swapped
      return q;
    }

    // The same in the top left corner of the screen: a rounded bulge that runs
    // out along both edges.
    _corner(s) {
      const p = new Path2D(), w = s.mw, k = s.mh, t = k * 0.6;
      p.moveTo(-2, -2);
      p.lineTo(w, -2);
      p.lineTo(w, 0);
      p.bezierCurveTo(w * 0.6, 0, k + t, k - t, k, k);
      p.bezierCurveTo(k - t, k + t, 0, w * 0.6, 0, w);
      p.lineTo(-2, w);
      p.closePath();
      return p;
    }

    _body(b, inset = 0) {
      const p = new Path2D();
      p.roundRect(b.x + inset, b.y + inset, Math.max(0, b.w - inset * 2), Math.max(0, b.h - inset * 2), Math.max(0, b.r - inset));
      return p;
    }

    _fill(x, m) {
      const W = innerWidth, H = innerHeight;
      x.fillStyle = this.cfg.glass ? m.waiting : m.solid;
      x.fillRect(0, 0, W, H);
      if (!this.cfg.glass || !this.map) return;
      const fade = clamp((performance.now() - this.readyAt) / 180);
      x.globalAlpha = fade;
      x.drawImage(this.blur.c, this.map.x, this.map.y, this.map.w, this.map.h, 0, 0, W, H);
      x.globalCompositeOperation = 'luminosity';
      x.fillStyle = m.lum;
      x.fillRect(0, 0, W, H);
      x.globalCompositeOperation = 'source-over';
      x.fillStyle = m.tint;
      x.fillRect(0, 0, W, H);
      if (!this.noise) this.noise = this._noise(x);
      x.globalAlpha = m.noise * fade;
      x.fillStyle = this.noise;
      x.fillRect(0, 0, W, H);
      x.globalAlpha = 1;
      if (fade < 1 && !this.fading) {
        this.fading = requestAnimationFrame(() => { this.fading = 0; this.redraw(); });
      }
    }

    _noise(x) {
      const n = layer();
      n.c.width = n.c.height = 128;
      const img = n.x.createImageData(128, 128);
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.random() * 255;
        img.data[i + 3] = 255;
      }
      n.x.putImageData(img, 0, 0);
      return x.createPattern(n.c, 'repeat');
    }

    // One <filter> for the canvas: blur, then a hard alpha threshold, which
    // melts nearby shapes into each other. Its units are device pixels.
    _goo() {
      const dev = GOO * this.dpr;
      if (!this.gooBlur) {
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('width', 0); svg.setAttribute('height', 0);
        svg.style.position = 'absolute';
        svg.innerHTML = '<filter id="goo" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feGaussianBlur/>' +
          '<feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -11"/></filter>';
        document.body.appendChild(svg);
        this.gooBlur = svg.querySelector('feGaussianBlur');
      }
      if (this.gooDev !== dev) { this.gooDev = dev; this.gooBlur.setAttribute('stdDeviation', dev); }
      return 'url(#goo)';
    }

    // s: what Droplet.shapes() returns.
    draw(s) {
      this.last = s;
      const { ctx, dpr } = this;
      const W = this.canvas.width, H = this.canvas.height;
      const m = this.material();
      const begin = (x) => { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H); x.setTransform(dpr, 0, 0, dpr, this.box ? -this.box.x * dpr : 0, this.box ? -this.box.y * dpr : 0); };
      begin(ctx);
      const bell = s.mh > 0.2 && s.mw > 1 ? this._bell(s) : null;
      const body = s.body && this._body(s.body);
      ctx.globalAlpha = s.alpha;

      const shadow = () => {
        ctx.shadowColor = `rgba(0, 0, 0, ${m.shadow * (0.35 + 0.65 * s.size)})`;
        ctx.shadowBlur = 28 * dpr;
        ctx.shadowOffsetY = 8 * dpr;
      };
      if (s.goo) {
        const a = this.shapes, k = this.mask, l = this.mat;
        begin(a.x);
        a.x.fillStyle = '#000';
        if (bell) a.x.fill(bell);
        if (body) a.x.fill(body);
        for (const d of s.splash) { a.x.beginPath(); a.x.arc(d.x, d.y, d.r, 0, 7); a.x.fill(); }
        k.x.setTransform(1, 0, 0, 1, 0, 0);
        k.x.clearRect(0, 0, W, H);
        k.x.filter = this._goo();
        k.x.drawImage(a.c, 0, 0);
        k.x.filter = 'none';
        begin(l.x);
        this._fill(l.x, m);
        l.x.setTransform(1, 0, 0, 1, 0, 0);
        l.x.globalCompositeOperation = 'destination-in';
        l.x.drawImage(k.c, 0, 0);
        l.x.globalCompositeOperation = 'source-over';
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        shadow();
        ctx.drawImage(l.c, 0, 0);
        ctx.restore();
      } else {
        const p = new Path2D();
        if (bell) p.addPath(bell);
        if (body) p.addPath(body);
        ctx.save();
        shadow();
        ctx.fillStyle = this.cfg.glass ? m.waiting : m.solid;
        ctx.fill(p);
        ctx.restore();
        if (body) {
          ctx.save();
          ctx.clip(p);
          this._fill(ctx, m);
          ctx.restore();
        }
      }

      // Specular rim: light from above, a bright line along the top edge, almost
      // gone at the sides and a softer return at the bottom.
      const rim = (y0, y1, path, alpha) => {
        const g = ctx.createLinearGradient(0, y0, 0, y1);
        [0, 0.12, 0.7, 1].forEach((at, i) => g.addColorStop(at, `rgba(${m.rimRgb || '255, 255, 255'}, ${m.rim[i]})`));
        ctx.globalAlpha = s.alpha * alpha;
        ctx.strokeStyle = g;
        ctx.lineWidth = 1;
        ctx.stroke(path);
      };
      if (bell && !body) {
        ctx.save();
        ctx.beginPath(); ctx.rect(s.corner ? 1 : 0, 1, innerWidth, innerHeight - 2); ctx.clip();
        ctx.globalAlpha = s.alpha;
        ctx.strokeStyle = this.cfg.dark ? 'rgba(255, 255, 255, 0.45)' : this.cfg.glass ? 'rgba(255, 255, 255, 0.9)' : 'rgba(0, 0, 0, 0.18)';
        ctx.lineWidth = 1;
        ctx.stroke(bell);
        ctx.restore();
      }
      if (body && (s.size > 0 || s.glint > 0)) {
        const b = s.body;
        ctx.save();
        ctx.clip(body);
        const sheen = ctx.createLinearGradient(0, b.y, 0, b.y + Math.min(70, b.h * 0.5));
        sheen.addColorStop(0, `rgba(255, 255, 255, ${m.sheen})`);
        sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.globalAlpha = s.alpha * s.size;
        ctx.fillStyle = sheen;
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.restore();
        // On a neck the small drop's rim would be a ring inside the water.
        rim(b.y, b.y + b.h, this._body(b, 0.5), s.corner ? s.size : Math.max(s.size, 0.8 * s.glint));
      }
      if (body && s.glint > 0) { // the highlight that makes the small drop read as water
        const b = s.body;
        ctx.globalAlpha = 0.6 * s.glint;
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.ellipse(b.x + b.w * 0.32, b.y + b.h * 0.3, b.w * 0.15, b.h * 0.11, 0, 0, 7);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  root.Glass = Glass;
})(window);
