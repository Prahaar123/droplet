// Stands in for note/preload.js in the screenshots: fills Dragnote's real page
// with made-up text. The address says which tab: note.html#rough. Real notes are never read.
const { contextBridge } = require('electron');

const TEXT = {
  rough: 'Groceries\nMilk, 2 bottles $4.50\nBread $3.25\nApples 1.75 * 4 =\ntotal =\n\nJacket $80 - 15% =\n2^10 =',
  important: '[ ] Call the dentist\n[x] Pay the electricity bill\n[ ] Book train tickets\n[ ] Return the library books\n[x] Water the plants',
};
if (location.pathname.endsWith('/note.html')) {
  const on = {}, view = (text) => ({ text, undo: false, unreadable: false });
  contextBridge.exposeInMainWorld('dragnote', {
    on: (name, cb) => { on[name] = cb; },
    send: (name) => {
      if (name === 'note-ready') setTimeout(() => {
        on.look({ dark: true, accent: 'mono', glass: false, transparency: 70 });
        on.load({ tab: location.hash.slice(1), saved: true, notes: { rough: view(TEXT.rough), important: view(TEXT.important) } });
        on.show();
        on.own();
      }, 50);
    },
  });
}
