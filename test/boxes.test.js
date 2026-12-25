// Important's checkboxes: "[ ]" and "[x]" in the file, one character while editing.
const { test } = require('node:test');
const assert = require('node:assert');
const { fromFile, toFile, find, space, enter } = require('../note/boxes');

test('the file has [ ] and [x], and everything else in it stays as it is', () => {
  const file = '[ ] milk\n[x] bread\n  [ ] with seeds\n[ ]\nnot [ ] here\n[] nor here\n[ ]nor this\n[a] b\n\n[x](link)\n';
  assert.strictEqual(fromFile(file), '☐ milk\n☑ bread\n  ☐ with seeds\n☐\nnot [ ] here\n[] nor here\n[ ]nor this\n[a] b\n\n[x](link)\n');
  assert.strictEqual(toFile(fromFile(file)), file);
  assert.strictEqual(toFile(fromFile('[X] done')), '[x] done');
  assert.strictEqual(toFile('a ☐ b\n☐c'), 'a ☐ b\n☐c');
});

test('"[]" and a space at the start of a line', () => {
  for (const [head, want] of [['[]', '☐ '], ['[ ]', '☐ '], ['[x]', '☑ '], ['  []', '  ☐ '], ['a []', ''], ['[]]', ''], ['', ''], ['☐ []', '']]) assert.strictEqual(space(head), want, head);
});

test('Enter goes on with the list, and ends it on an empty item', () => {
  for (const [head, tail, want] of [['☐ milk', '', '\n☐ '], ['☑ milk', '', '\n☐ '], ['  ☐ mi', 'lk', '\n  ☐ '], ['☐ ', 'milk', '\n☐ '], ['☐ ', '', ''], ['☑', '', ''], ['  ☐ ', ' ', ''], ['milk', '', null], ['', '☐ milk', null], ['', '', null]]) assert.strictEqual(enter(head, tail), want, `${head}|${tail}`);
});

test('which lines have a box', () => {
  assert.deepStrictEqual([find('☐ a'), find('  ☑ a'), find('☐'), find('a ☐'), find('☐a')], [{ at: 0, on: false }, { at: 2, on: true }, { at: 0, on: false }, null, null]);
});
