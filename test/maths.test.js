const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { result } = require('../note/maths');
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
