// Finds island (github.com/yatinannam/island) on this PC and opens its
// settings. Never installs anything: that is the Microsoft Store's page.

const fs = require('fs');
const path = require('path');

const FAMILY = 'yatinannam.islandbyyatin_gvmabxtm8ysjr'; // its Store package
const STORE_PAGE = 'https://apps.microsoft.com/detail/9PGSL5NCNNVW';
const SCHEME = 'yatin-island'; // the link it gets, see docs/ISLAND-LINK.md

// How island can be opened, best first, or null when it is not installed.
//   link   it knows its own link, which carries a position
//   store  its Store package: its folder is there as long as it is installed
//   exe    the installer from GitHub
function find({ hasLink, exists = fs.existsSync, localAppData = process.env.LOCALAPPDATA }) {
  if (hasLink(`${SCHEME}://`)) return { how: 'link' };
  if (!localAppData) return null;
  if (exists(path.join(localAppData, 'Packages', FAMILY))) return { how: 'store', target: `shell:AppsFolder\\${FAMILY}!island` };
  const exe = path.join(localAppData, 'Programs', 'island', 'island.exe');
  return exists(exe) ? { how: 'exe', target: exe } : null;
}

// Starting island a second time opens its settings too, but in its own place.
const settingsLink = (x, y) => `${SCHEME}://settings?x=${Math.round(x)}&y=${Math.round(y)}`;

module.exports = { find, settingsLink, STORE_PAGE };
