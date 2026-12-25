// Quick maths: what "2^10 =" comes to. A small parser that knows numbers,
// + - * / ^ and brackets, percent and currency signs, and nothing else. No eval, ever.
//
// Anything that could mean two things shows nothing: no result is better than a
// wrong one.

(function (root, make) {
  if (typeof module !== 'undefined' && module.exports) module.exports = make();
  else root.Maths = make();
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const LONG = 200, DEEP = 50;

  // Numbers with a point for decimals; commas only where thousands have them.
  const NUMBER = String.raw`(?:\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?![\d,.])`;
  const SIGN = '[₹$€£]';
  const RUPEES = /(?<![a-z])(?:rs|inr)(?![a-z])\.?/gi; // "Rs 500", "Rs.500", "500rs", not "hrs"
  const TOKEN = new RegExp(String.raw`\s*(?:(${NUMBER})|([-+*/^()%]|\bof\b)|(${SIGN}))`, 'iy');
  // The sum at the end of a line. Not from an "of": "a profit of 450 + 3 =".
  const SUM = new RegExp(String.raw`^(.*?)((?!\s*of\b)(?:[-\d.,+*/^()%\s₹$€£]|\bof\b)*)=\s*$`, 'i');
  const plain = (s) => s.replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(RUPEES, '₹');
  const number = (s) => Number(s.replace(/,/g, ''));
  const fail = () => { throw new SyntaxError('unclear'); };

  // Numbers as they are, operators as text, a currency as { cur }.
  function tokens(s) {
    const out = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < s.length) {
      const m = TOKEN.exec(s);
      if (!m) return null;
      out.push(m[1] ? number(m[1]) : m[2] ? m[2].toLowerCase() : { cur: m[3] });
    }
    return out;
  }

  // A value: { v, cur } with '' for no currency. `pct`: written as "18%", nothing
  // else done to it, so after + or - it means that share of what is before it.
  const same = (a, b) => { if (a.cur && b.cur && a.cur !== b.cur) fail(); return a.cur || b.cur; };
  function add(a, b, k) {
    if (a.pct || b.share) fail(); // "10% + 5", "450 + 18% * 2"
    return b.pct ? { v: a.v + k * a.v * b.v, cur: a.cur } : { v: a.v + k * b.v, cur: same(a, b) };
  }
  function times(a, b) {
    if (a.cur && b.cur) fail();
    return { v: a.v * b.v, cur: a.cur || b.cur, share: a.pct || b.pct || a.share || b.share };
  }
  function over(a, b) {
    if (b.cur && a.cur !== b.cur) fail();
    return { v: a.v / b.v, cur: b.cur ? '' : a.cur, share: a.pct || b.pct || a.share || b.share }; // ₹500 / ₹100 is 5
  }

  // sum: product (+- product)*   product: signed (*/ signed)*
  // signed: - signed | power     power: atom (^ signed)?   so -2^2 is -4, 2^3^2 is 2^9
  // atom: number %? (of signed)? | money | ( sum )
  function value(list) {
    let i = 0, depth = 0;
    function sum() {
      let a = product();
      while (list[i] === '+' || list[i] === '-') { const k = list[i++] === '+' ? 1 : -1; a = add(a, product(), k); }
      return a;
    }
    function product() {
      let a = signed();
      while (list[i] === '*' || list[i] === '/') a = list[i++] === '*' ? times(a, signed()) : over(a, signed());
      return a;
    }
    function signed() {
      if (++depth > DEEP) fail();
      let a;
      if (list[i] === '-') { i++; a = signed(); if (a.pct) fail(); a = { ...a, v: -a.v }; } else a = power();
      depth--;
      return a;
    }
    function power() {
      const a = atom();
      if (list[i] !== '^') return a;
      i++;
      const b = signed();
      if (a.cur || b.cur || a.pct || b.pct || a.share || b.share) fail();
      return { v: a.v ** b.v, cur: '' };
    }
    function atom() {
      let t = list[i++];
      if (t === '(') {
        const a = sum();
        if (list[i++] !== ')' || a.pct) fail();
        return { v: a.v, cur: a.cur };
      }
      let cur = '';
      if (t && t.cur) { cur = t.cur; t = list[i++]; } // ₹500
      if (typeof t !== 'number') fail();
      if (list[i] && list[i].cur) { if (cur) fail(); cur = list[i++].cur; } // 500 ₹
      if (list[i] !== '%') return { v: t, cur };
      i++;
      if (cur) fail();
      if (list[i] !== 'of') return { v: t / 100, cur, pct: true };
      i++;
      const whole = signed();
      if (whole.pct) fail();
      return { v: t * whole.v / 100, cur: whole.cur };
    }
    const a = sum();
    if (i !== list.length || a.pct) fail();
    return a;
  }

  function show({ v, cur }) {
    if (!Number.isFinite(v)) return '';
    const n = Number(v.toPrecision(12)), size = Math.abs(n);
    let s;
    if (Number.isSafeInteger(v)) s = String(Math.abs(v));
    // Written out, a number this big would look exact.
    else if (size > Number.MAX_SAFE_INTEGER) s = size.toExponential();
    // Money has two decimals, or none.
    else if (cur && size >= 0.01) s = (Math.round(Number((size * 100).toPrecision(12))) / 100).toFixed(2).replace(/\.00$/, '');
    else s = String(size);
    return (n < 0 ? '-' : '') + cur + s.replace('e+', 'e');
  }

  // What a line that ends in "=" comes to, or null when there is nothing or it is
  // not clear what is meant. Words may come first: "lunch 12 + 8 =".
  function sumOf(line) {
    const m = line.length <= LONG && SUM.exec(plain(line));
    if (!m) return null;
    const before = m[1], sum = m[2];
    // Part of a word ("x2+3"), or a dash after one, which may not be a minus.
    if (before && (!/^\s/.test(sum) && !/:$/.test(before))) return null;
    if (before && /^\s*[-+*/^]/.test(sum)) return null;
    const list = tokens(sum.trim());
    if (!list || !list.some((t, i) => i > 0 && typeof t === 'string' && (t === 'of' || '+-*/^'.includes(t)))) return null;
    try { const a = value(list); return Number.isFinite(a.v) ? a : null; } catch { return null; }
  }

  // The last number of a line without a result: "milk 2 packets ₹45". It has to
  // stand on its own. undefined: only words, a heading. null: unclear.
  const LAST = new RegExp(String.raw`(?<![\d.,])(${NUMBER})(\D*)$`);
  const FRONT = new RegExp(`${SIGN}\\s*$`), BACK = new RegExp(`^\\s*${SIGN}`);
  function lastNumber(line) {
    if (!/\d/.test(line)) return undefined;
    if (line.length > LONG) return null;
    const m = LAST.exec(plain(line).replace(/\/-(?=\s|$)|[.,;!]+(?=\s|$)/g, '')); // "₹500/-", "50."
    if (!m) return null;
    let head = m.input.slice(0, m.index), tail = m[2];
    const front = FRONT.exec(head), back = BACK.exec(tail);
    if (front && back) return null;
    if (front) head = head.slice(0, front.index);
    if (back) tail = tail.slice(back[0].length);
    if (/^\S/.test(tail) || /^\s*[+*/^%)]/.test(tail)) return null; // 5kg, 25%, 12 +
    let k = 1;
    if (/^\s*-$/.test(head)) k = -1;                                // -50, but "- 50" may be a list
    else if (/-\s*$/.test(head)) { if (!/[^\s\d%)]\s+-\s+$/.test(head)) return null; } // "milk - 50" is a dash, "milk -50" may not be
    else if (head && !/\s$|[^\d\s]:$/.test(head)) return null;      // x2, 12/25, 12:30, (2
    else if (/(?:[+*/^(%@\d]|\d\s*x)\s*$/i.test(head)) return null; // 12 + 8, 2 x 50, 1 000
    return { v: k * number(m[1]), cur: (front || back || [''])[0].trim() };
  }

  const TOTAL = /^\s*total\s*:?\s*=\s*$/i;

  // The result of every line, '' where there is none.
  function results(lines) {
    return lines.map((line, at) => {
      if (!/=\s*$/.test(line)) return '';
      if (!TOTAL.test(line)) { const a = sumOf(line); return a ? show(a) : ''; }
      // The lines right above, up to the first empty one.
      let all = null;
      for (let i = at - 1; i >= 0 && lines[i].trim(); i--) {
        // Another total in between would count its lines twice.
        const a = TOTAL.test(lines[i]) ? null : /=\s*$/.test(lines[i]) ? sumOf(lines[i]) : lastNumber(lines[i]);
        if (a === undefined) continue;
        if (!a) return '';
        if (!all) all = { v: a.v, cur: a.cur };
        else { if (all.cur && a.cur && all.cur !== a.cur) return ''; all = { v: all.v + a.v, cur: all.cur || a.cur }; }
      }
      return all ? show(all) : '';
    });
  }

  return { results, result: (line) => results([line])[0] };
});
