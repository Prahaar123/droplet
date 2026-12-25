// The checkboxes of Important. In the file they are "[ ]" and "[x]" at the start
// of a line, in the text field one character each, ☐ and ☑: as wide as each other,
// so ticking one moves nothing. note.js draws the box over it.

(function (root, make) {
  if (typeof module !== 'undefined' && module.exports) module.exports = make();
  else root.Boxes = make();
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const OFF = '☐', ON = '☑';
  const fromFile = (text) => text.replace(/^([ \t]*)\[([ xX])\](?= |$)/gm, (_, indent, x) => indent + (x === ' ' ? OFF : ON));
  const toFile = (text) => text.replace(/^([ \t]*)([☐☑])(?= |$)/gm, (_, indent, box) => indent + (box === ON ? '[x]' : '[ ]'));

  // Where the box of a line is: { at, on }, or null.
  function find(line) {
    const m = /^([ \t]*)([☐☑])(?: |$)/.exec(line);
    return m && { at: m[1].length, on: m[2] === ON };
  }

  // A space typed after `head`, the line up to the cursor: the box it makes, or ''.
  function space(head) {
    const m = /^([ \t]*)\[([ xX]?)\]$/.exec(head);
    return m ? m[1] + (/x/i.test(m[2]) ? ON : OFF) + ' ' : '';
  }

  // Enter: what goes in at the cursor, '' to end the list, null for a plain new line.
  function enter(head, tail) {
    if (/^[ \t]*[☐☑] ?$/.test(head) && !tail.trim()) return '';
    const m = /^([ \t]*)[☐☑] /.exec(head);
    return m ? `\n${m[1]}${OFF} ` : null;
  }

  return { OFF, ON, fromFile, toFile, find, space, enter };
});
