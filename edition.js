// droplet ships twice from the same code, as island does: the installer on
// GitHub, and a package in the Microsoft Store. This is what differs.
//
// Store only: no Dark mode and no Night light, which work by writing Windows'
// own settings (inside a package those registry writes stay private to it, so
// the buttons would do nothing); the Store does the updating; Windows' startup
// task instead of a Run entry; and no link or uninstall code of our own.

function isStore(proc = process) {
  if (proc.windowsStore === true) return true;
  // To try the Store edition's panel without a package. Never in a built app.
  return proc.defaultApp === true && proc.env.DROPLET_EDITION === 'store';
}

module.exports = { isStore };
