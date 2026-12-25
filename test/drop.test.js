// The motion: the Control Center's stays as it was, and Dragnote's drop goes
// where it should.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');

let now = 0, queue = [];
const { random } = Math, perf = performance.now;
globalThis.requestAnimationFrame = (f) => queue.push(f);
require('../droplet');
require('../note/pull');
const { Droplet, Pull } = globalThis;
const Bulge = require('../note/bulge');

beforeEach(() => { now = 0; queue = []; Math.random = () => 0.5; performance.now = () => now; });
afterEach(() => { Math.random = random; performance.now = perf; });

const host = { clientWidth: 420, clientHeight: 1000 };
const body = (d) => { const s = d.shapes(); return s && s.body ? [s.body.x, s.body.y, s.body.w, s.body.h].map((v) => +v.toFixed(2)) : null; };
function frames(n, each = () => {}) {
  for (let i = 1; i <= n; i++) {
    now += 1000 / 60;
    const f = queue;
    queue = [];
    f.forEach((g) => g(now));
    each(i);
  }
}
const NOTE = { x: 300, y: 200, w: 340, h: 380 };

test('the Control Center moves exactly as before Dragnote', () => {
  const d = new Droplet(host, { radius: 36 }), seen = [];
  d.open({ x: 40, y: 10, w: 340, h: 332 });
  frames(24, (i) => i % 4 || seen.push(body(d)));
  frames(60);
  seen.push(body(d));
  d.close();
  frames(24, (i) => i % 4 || seen.push(body(d)));
  // Written down from the version before it (1.0.1).
  assert.deepStrictEqual(seen, [[197.3, 14.41, 25.4, 42.1], [95.96, 19.49, 228.08, 214.15], [43.11, 11.21, 333.78, 324.83],
    [32.06, 10.15, 355.88, 347.37], [34.07, 10.02, 351.86, 343.57], [37.75, 10, 344.5, 336.39], [40, 10, 340, 332],
    [115.35, 10, 189.29, 185.18], [167.21, 10, 85.58, 84.14], [186.09, 10, 47.83, 47.37], [197.39, -42.87, 25.21, 42.6], null, null]);
});

test('the drop follows the cursor, and rests when the cursor does', () => {
  const d = new Pull(host);
  d.hint(1);
  frames(20);
  d.pull(300, 200);
  frames(12);
  assert.ok(Math.hypot(d.cx.x - 300, d.cy.x - 200) < 12, 'close behind after 0.2 s');
  frames(60);
  assert.deepStrictEqual([Math.round(d.cx.x), Math.round(d.cy.x)], [300, 200]);
  assert.strictEqual(queue.length, 0, 'no frames while nothing moves');
});

test('the neck is whole close to the corner, torn far away, and mends', () => {
  const d = new Pull(host);
  const neck = () => d.shapes().splash.filter((c) => { const k = Math.hypot(c.x, c.y) / d.reach; return k > 0.4 && k < 0.6; }).length;
  d.pull(100, 80); frames(40);
  assert.ok(neck() > 0);
  d.pull(500, 400); frames(60);
  assert.strictEqual(neck(), 0);
  d.pull(80, 60); frames(60);
  assert.ok(neck() > 0);
});

test('a short drag springs back and leaves nothing', async () => {
  assert.ok(Pull.short(40, 40) && !Pull.short(50, 50));
  const d = new Pull(host);
  let done = false;
  d.pull(40, 30); frames(10);
  d.back().then(() => { done = true; });
  frames(60);
  await null;
  assert.ok(done && d.shapes() === null && queue.length === 0);
});

test('Esc brings it back from far away too, in under half a second', () => {
  const d = new Pull(host);
  d.pull(1500, 900); frames(40);
  d.back(); frames(30);
  assert.strictEqual(d.phase, 'closed');
});

test('unarmed it is a faint hint; armed it pops out to the outline that takes the press', () => {
  const d = new Pull(host);
  d.hint(1); frames(40);
  const faint = d.shapes();
  assert.ok(faint.alpha < 0.5 && faint.mw < 30 && faint.mh < 8);
  d.arm(true); frames(9);
  assert.ok(d.shapes().mw > 36, 'out within 150 ms');
  frames(40);
  const s = d.shapes();
  assert.deepStrictEqual([s.alpha, Math.round(s.mw), Math.round(s.mh)], [1, Bulge.ARMED.w, Bulge.ARMED.k]);
  assert.strictEqual(queue.length, 0, 'and rests');
  d.hint(0.2); frames(20);
  assert.strictEqual(Math.round(d.shapes().mw), Bulge.ARMED.w, 'the hint does not touch it');
  d.arm(false); frames(60);
  assert.ok(d.shapes().alpha < 0.5);
  d.hint(0); frames(60);
  assert.strictEqual(d.shapes(), null);
});

test('from the armed bulge the drop is the same as before within 0.2 s', () => {
  const run = (armed) => { const d = new Pull(host); d.hint(1); if (armed) d.arm(true); frames(40); d.pull(150, 110); frames(14); return [d.mw.x, d.mh.x, d.cx.x, d.cy.x]; };
  const a = run(true), b = run(false);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1, `${a} and ${b}`));
});

test('a drag that starts at the rim of the bulge has to be a real drag too', () => {
  assert.ok(Pull.short(45, 45, 33, 33), 'over 60 px from the corner, but only 17 px long');
  assert.ok(!Pull.short(80, 80, 33, 33));
  assert.ok(!Pull.short(50, 50, 2, 2), 'from the corner itself the limit is 60 px, as before');
});

test('a click does nothing, not even a drop', async () => {
  const d = new Pull(host);
  d.hint(1); frames(20);
  let done = false;
  d.back().then(() => { done = true; });
  await null;
  frames(40, () => { const s = d.shapes(); assert.ok(!s || !s.body); });
  assert.ok(done && d.shapes() === null);
});

test('let go far out: it spreads into the note, without a jump, and the content comes early', () => {
  let shown = 0;
  const d = new Pull(host, { onReveal: () => { shown = now; } });
  d.pull(470, 222); frames(40);
  const before = body(d), t = now;
  d.spread(NOTE);
  frames(1);
  const after = body(d);
  assert.ok(Math.abs(after[2] - before[2]) < 60, `${before} to ${after}`);
  frames(60);
  assert.strictEqual(d.phase, 'open');
  assert.deepStrictEqual(body(d), [300, 200, 340, 380]);
  assert.ok(shown - t < 160, `after ${Math.round(shown - t)} ms`);
});

test('the hotkey: out of the corner into the note, and back again', async () => {
  const d = new Pull(host);
  d.spread(NOTE);
  frames(80);
  assert.strictEqual(d.phase, 'open');
  let gone = false;
  d.close().then(() => { gone = true; });
  frames(50);
  await null;
  assert.ok(gone && d.shapes() === null && queue.length === 0);
});

test('with reduced motion the note is there and gone at once', () => {
  const d = new Pull(host, { reducedMotion: true });
  d.spread(NOTE);
  assert.strictEqual(d.phase, 'open');
  d.close();
  assert.strictEqual(d.phase, 'closed');
});

test('the tiny drop: beside the corner, then into it, all inside the small window', () => {
  const d = new Pull(host);
  d.drip();
  let most = 0, big = 0, ms = 0;
  frames(80, (i) => {
    const s = d.shapes();
    if (!s) return;
    ms = i * 1000 / 60;
    most = Math.max(most, s.mw, s.body ? s.body.x + s.body.w : 0);
    big = Math.max(big, s.body ? s.body.w : 0);
  });
  assert.ok(most < 60 && big > 15 && big < 22, `${most} ${big}`);
  assert.ok(ms > 550 && ms < 900, `${ms} ms`);
  assert.strictEqual(d.phase, 'closed');
});

test('the tiny drop never gets in the way: arming, opening and a drag come first', () => {
  const d = new Pull(host);
  d.drip(); frames(10); d.arm(true);
  assert.ok(d.armed && d.phase === 'hint');
  d.drip();
  assert.strictEqual(d.phase, 'hint', 'not over an armed bulge');
  d.pull(100, 100); d.drip();
  assert.strictEqual(d.phase, 'pull');
  const e = new Pull(host);
  e.drip(); frames(10); e.spread(NOTE); frames(90);
  assert.strictEqual(e.phase, 'open');
  const h = new Pull(host);
  h.hint(0.5); frames(10); h.drip(); h.hint(0.8); frames(90);
  assert.strictEqual(h.phase, 'hint', 'the hint is back afterwards');
  const r = new Pull(host, { reducedMotion: true });
  r.drip(); frames(10); assert.ok(r.shapes().body); frames(60); assert.strictEqual(r.shapes(), null);
});
