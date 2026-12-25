// Quick maths: what "2^10 =" comes to. A small parser that knows numbers,
// + - * / ^ and brackets, and nothing else. No eval, ever.

(function (root, make) {
  if (typeof module !== 'undefined' && module.exports) module.exports = make();
  else root.Maths = make();
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const LONG = 200, DEEP = 50;

  // Numbers with a point for decimals; commas only where thousands have them.
  const TOKEN = /\s*(?:(\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?(?![\d,.])|\d+(?:\.\d+)?(?![\d,.])|\.\d+(?![\d,.]))|([-+*/^()]))/y;

  function tokens(s) {
    const out = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < s.length) {
      const m = TOKEN.exec(s);
      if (!m) return null;
      out.push(m[2] || Number(m[1].replace(/,/g, '')));
    }
    return out;
  }

  // sum: product (+- product)*   product: signed (*/ signed)*
  // signed: - signed | power     power: atom (^ signed)?   so -2^2 is -4, 2^3^2 is 2^9
  function value(list) {
    let i = 0, depth = 0;
    const fail = () => { throw new SyntaxError('unclear'); };
    function sum() {
      let v = product();
      while (list[i] === '+' || list[i] === '-') v = list[i++] === '+' ? v + product() : v - product();
      return v;
    }
    function product() {
      let v = signed();
      while (list[i] === '*' || list[i] === '/') v = list[i++] === '*' ? v * signed() : v / signed();
      return v;
    }
    function signed() {
      if (++depth > DEEP) fail();
      let v;
      if (list[i] === '-') { i++; v = -signed(); } else v = power();
      depth--;
      return v;
    }
    function power() {
      const v = atom();
      if (list[i] !== '^') return v;
      i++;
      return v ** signed();
    }
    function atom() {
      const t = list[i++];
      if (typeof t === 'number') return t;
      if (t !== '(') fail();
      const v = sum();
      if (list[i++] !== ')') fail();
      return v;
    }
    const v = sum();
    if (i !== list.length) fail();
    return v;
  }

  function show(v) {
    if (!Number.isFinite(v)) return '';
    if (Number.isSafeInteger(v)) return String(v + 0 || 0);
    const n = Number(v.toPrecision(12));
    // Written out, a number this big would look exact.
    return (Math.abs(n) > Number.MAX_SAFE_INTEGER ? n.toExponential() : String(n)).replace('e+', 'e');
  }

  // The result for a line that ends in "=", or '' when there is none or it is
  // not clear what is meant. Words may come first: "lunch 12 + 8 =".
  function result(line) {
    const m = line.length <= LONG && /^(.*?)([-\d.,+*/^()\s]*)=\s*$/.exec(line.replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-'));
    if (!m) return '';
    const before = m[1], sum = m[2];
    // Part of a word ("x2+3"), or a dash after one, which may not be a minus.
    if (before && (!/^\s/.test(sum) && !/:$/.test(before))) return '';
    if (before && /^\s*[-+*/^]/.test(sum)) return '';
    const list = tokens(sum.trim());
    if (!list || !list.some((t, i) => i > 0 && typeof t === 'string' && '+-*/^'.includes(t))) return '';
    try { return show(value(list)); } catch { return ''; }
  }

  return { result };
});
