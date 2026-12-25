// The bulge in the corner: one outline for what is seen (pull.js, glass.js) and
// for what takes the press (index.js), so the two always match.

(function (root, make) {
  if (typeof module !== 'undefined' && module.exports) module.exports = make();
  else root.Bulge = make();
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const TOUCH = 6;                 // px: touching this much of the corner arms it
  const ARMED = { w: 40, k: 33 };  // along the edges, and on the diagonal
  const lerp = (a, b, t) => a + (b - a) * t;

  // From (w, 0) over (k, k) to (0, w), as two curves of three points. `a` is how
  // armed it is: 0 runs out along the edges, 1 is a full round drop.
  function curve(w, k, a) {
    const t = lerp(k * 0.6, k * 0.15, a), x = lerp(w * 0.6, w, a), y = lerp(0, w * 0.45, a);
    return [[x, y, k + t, k - t, k, k], [k - t, k + t, y, x, 0, w]];
  }

  // How far the armed bulge reaches right in each 1 px row.
  const reach = (() => {
    const [[x1, y1, x2, y2, x3, y3], [x4, y4, x5, y5, x6, y6]] = curve(ARMED.w, ARMED.k, 1);
    const rows = new Array(ARMED.w).fill(0);
    const walk = (p) => {
      for (let i = 0; i <= 400; i++) {
        const t = i / 400, s = 1 - t, at = (n) => s * s * s * p[0][n] + 3 * s * s * t * p[1][n] + 3 * s * t * t * p[2][n] + t * t * t * p[3][n];
        const y = Math.min(ARMED.w - 1, Math.floor(at(1)));
        rows[y] = Math.max(rows[y], Math.round(at(0)));
      }
    };
    walk([[ARMED.w, 0], [x1, y1], [x2, y2], [x3, y3]]);
    walk([[x3, y3], [x4, y4], [x5, y5], [x6, y6]]);
    return rows;
  })();

  const touches = (x, y) => x >= 0 && y >= 0 && x < TOUCH && y < TOUCH;
  const holds = (x, y) => x >= 0 && y >= 0 && y < ARMED.w && x < reach[Math.floor(y)];

  // The part of the corner's window that exists for the mouse, for setShape().
  function region(armed) {
    if (!armed) return [{ x: 0, y: 0, width: TOUCH, height: TOUCH }];
    const out = [];
    reach.forEach((width, y) => {
      const last = out[out.length - 1];
      if (last && last.width === width) last.height += 1;
      else if (width > 0) out.push({ x: 0, y, width, height: 1 });
    });
    return out;
  }

  return { TOUCH, ARMED, curve, touches, holds, region };
});
