// Compiles both helpers for the packages, into build/bin, always anew. Not into
// helper/bin: a running development copy keeps that file locked.
const fs = require('fs');
const path = require('path');
const { build } = require('../helper');

const bin = path.join(__dirname, '..', 'build', 'bin');
fs.rmSync(bin, { recursive: true, force: true });
Promise.all([build(false, path.join(bin, 'ccd.exe')), build(true, path.join(bin, 'ccd-store.exe'))])
  .then((files) => console.log(files.join('\n')), (e) => { console.error(e.message); process.exit(1); });
