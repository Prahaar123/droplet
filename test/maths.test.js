const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { result, results } = require('../note/maths');
const all = (o) => { for (const [line, want] of Object.entries(o)) assert.strictEqual(result(line), want, line); };

test('sums, and what goes first', () => all({
  '2^10 =': '1024', '2+3*4=': '14', '(2+3)*4 =': '20', '10/4 =  ': '2.5', '2^3^2 =': '512', '-2^2 =': '-4', '(-2)^2 =': '4', '2^-1 =': '0.5',
  '7-3-2 =': '2', '100/10/2 =': '5', '3 - -2 =': '5', '.5*4 =': '2', '6 × 7 =': '42', '9 ÷ 3 =': '3', '5 − 3 =': '2',
}));

test('numbers as people read them', () => all({
  '0.1+0.2 =': '0.3', '1/3 =': '0.333333333333', '2^40 =': '1099511627776', '2^64 =': '1.84467440737e19', '10^30*1 =': '1e30',
  '1,000*2 =': '2000', '1,00,000+1 =': '100001', '1,234.5+1 =': '1235.5', '0*-1 =': '0',
}));

test('words may come first', () => all({ 'lunch 12 + 8 =': '20', 'rent: 800+50 =': '850', 'rent:800+50 =': '850' }));

test('anything unclear shows nothing', () => all({
  '': '', '=': '', '5 =': '', '-5 =': '', '2+3': '', '2+3 = 5': '', '2+3 = 5 =': '', '2+ =': '', '(2+3 =': '', '2+3) =': '', '2(3) =': '', '2 3+4 =': '',
  'x2+3 =': '', 'room - 5+3 =': '', '1,5+2 =': '', '1.2.3+1 =': '', '1/0 =': '', '0/0 =': '', '(-8)^0.5 =': '', '2**3 =': '', 'a = b =': '', '9^9^9 =': '',
}));

test('nothing hangs or crashes it, and nothing is run', () => {
  assert.strictEqual(result('('.repeat(90) + '1+1' + ')'.repeat(90) + '='), '');
  assert.strictEqual(result('-'.repeat(190) + '1='), '');
  const t = Date.now();
  result('1+'.repeat(50000) + '='); result(' '.repeat(100000) + '='); result('1,111'.repeat(39) + '=');
  assert.ok(Date.now() - t < 100);
  for (const s of ['process.exit()=', 'constructor()=', '`${1}`+1=']) assert.strictEqual(result(s), '');
  assert.ok(!/\beval\(|new Function|Function\(/.test(fs.readFileSync(path.join(__dirname, '..', 'note', 'maths.js'), 'utf8')));
});

test('percent: of what is before it, or of what follows', () => all({
  '450 + 18% =': '531', '18% of 450 =': '81', '450+18%=': '531', '200 - 10% + 5 =': '185', '100 + 50 + 10% =': '165', 'tip 18% of 450 + 10 =': '91',
  '18% of (100 + 50) =': '27', '450 * 18% =': '81', '50 / 10% =': '500', '-10% of 50 =': '-5', 'a profit of 450 + 3 =': '453',
  '18% =': '', '20 % 3 =': '', '5%% + 1 =': '', '10% + 5 =': '', '450 + 18% * 2 =': '', '2^10% =': '', '10% of 50% =': '', '100 + (10%) =': '', 'of 450 =': '', '18% of =': '', '18 of 450 =': '',
}));

test('money: the sign stays, two decimals or none, never mixed', () => all({
  '₹500 + 200 =': '₹700', '200 + ₹500 =': '₹700', 'Rs 500 + 200 =': '₹700', 'rs.500*2 =': '₹1000', 'Rs500+Rs.20 =': '₹520', 'INR 500 + ₹20 =': '₹520', '500 INR - 20rs =': '₹480', '18% of INR450 =': '₹81', 'lunch Rs 500/2 =': '₹250', '$10 - $12.5 =': '-$2.50', '€3*3 =': '€9', '£100/3 =': '£33.33', '$1.005*1 =': '$1.01', '$0.001*2 =': '$0.002',
  '5 € + 3 € =': '€8', '₹450 + 18% =': '₹531', 'tip: 18% of ₹450 =': '₹81', '₹500/₹100 =': '5', '(₹500 + 200)*2 =': '₹1400', '₹1,00,000 + 18% =': '₹118000',
  '$5 + €3 =': '', 'Rs 500 + $20 =': '', '₹ Rs 5 + 1 =': '', '₹5*₹5 =': '', '5/₹5 =': '', '₹5^2 =': '', '₹500 =': '', '₹5 € + 1 =': '', '₹10% + 1 =': '', 'US$5 + 3 =': '', '₹ + 5 =': '', 'hrs 5+3 =': '8',
}));

const total = (...above) => results([...above, 'total =']).at(-1);
test('total: the lines right above, their result or last number', () => {
  assert.strictEqual(total('old 1000', '', 'Groceries', 'milk 2 packets ₹45', 'bread 30.50', 'lunch 12 + 8 ='), '₹95.50');
  assert.deepStrictEqual(results(['5', '2*3 =', 'Total: =', ' ', 'total =']), ['', '6', '11', '', '']);
  for (const [line, want] of Object.entries({
    50: '50', '1,250.50 bread': '1250.5', 'rent:800': '800', 'a = 20': '20', 'milk 50.': '50', 'a 50, b': '50', '50 each': '50', '50 - paid': '50', 'milk - 50': '50', '- milk 50': '50', 'rice 5kg 300': '300',
    '₹500/-': '₹500', '500 Rs': '₹500', 'milk Rs.45': '₹45', 'milk INR 45': '₹45', '2 hrs': '2', '-₹50': '-₹50', '-50': '-50',
    '300 for rice 5kg': '', '25%': '', 'lunch 12 + 8': '', 'milk -50': '', '- 50': '', '₹-50': '', 'no 7 - 50': '', 'at 12:30': '', '12/25': '', '2024-12-25': '', x2: '', '1,5': '', '1.2.3': '', 'milk 50 (2)': '', '2 x 50': '', 'milk 1 000': '', '2+ =': '', 'only words': '',
  })) assert.strictEqual(total(line), want, line);
  assert.strictEqual(total('₹5', 'Rs 5', 'Rs.5', '5 INR', '5'), '₹25', 'all rupees');
  assert.strictEqual(total('₹5', '$5'), '', 'mixed');
  assert.strictEqual(total('5', 'at 12:30'), '', 'one unclear line, no total');
  assert.strictEqual(total('5', 'total =', '3'), '', 'a total in between would count twice');
  assert.strictEqual(total(), '');
  assert.deepStrictEqual(results(['5', 'my total =', 'total']), ['', '', '']);
});

test('a long note is quick', () => {
  const t = Date.now();
  results(Array.from({ length: 20000 }, (_, i) => (i % 100 ? `item ${i} ₹${i}` : 'total =')));
  results(['Rs '.repeat(66) + '=', '% of '.repeat(39) + '=', ...Array(50).fill('- '.repeat(99) + '5'), 'total =']);
  assert.ok(Date.now() - t < 500, `${Date.now() - t} ms`);
});
