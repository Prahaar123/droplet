// In a built app the helper is ready-made, next to the app's own files.
// In development this compiles helper/ccd.cs with the C# compiler that ships with Windows (no SDK
// needed; same approach as island, github.com/yatinannam/island, MIT), runs
// it, and turns its JSON lines into events.

const { execFile, spawn } = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const SRC = path.join(__dirname, 'ccd.cs');
const BIN_DIR = path.join(__dirname, 'bin');
// The Store edition's helper is compiled without what that edition leaves out.
const exeFor = (store) => path.join(BIN_DIR, store ? 'ccd-store.exe' : 'ccd.exe');
const WINDIR = process.env.WINDIR || 'C:\\Windows';
const FW = path.join(WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const WINMD = path.join(WINDIR, 'System32', 'WinMetadata');

function needsBuild(exe) {
  try {
    return fs.statSync(exe).mtimeMs < fs.statSync(SRC).mtimeMs;
  } catch {
    return true;
  }
}

const PACKED = __dirname.includes('app.asar') ? path.join(process.resourcesPath, 'ccd.exe') : '';

// `extra`: more arguments for the compiler (tests).
function build(store = false, exe = exeFor(store), extra = []) {
  if (PACKED) return Promise.resolve(PACKED);
  return new Promise((resolve, reject) => {
    if (!needsBuild(exe)) return resolve(exe);
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    const args = [
      '/nologo', '/optimize+', '/target:exe', '/platform:x64', `/out:${exe}`,
      ...(store ? ['/define:STORE', `/r:${path.join(WINMD, 'Windows.ApplicationModel.winmd')}`] : []),
      `/r:${path.join(FW, 'System.Runtime.dll')}`,
      `/r:${path.join(FW, 'System.Runtime.InteropServices.WindowsRuntime.dll')}`,
      `/r:${path.join(FW, 'System.Management.dll')}`,
      `/r:${path.join(WINMD, 'Windows.Foundation.winmd')}`,
      `/r:${path.join(WINMD, 'Windows.Devices.winmd')}`,
      `/r:${path.join(WINMD, 'Windows.Networking.winmd')}`,
      SRC, ...extra,
    ];
    execFile(path.join(FW, 'csc.exe'), args, { windowsHide: true }, (err, stdout) => {
      if (err) reject(new Error(`csc failed: ${stdout || err.message}`));
      else resolve(exe);
    });
  });
}

// Commands the renderer may cause. Anything else is dropped before it reaches
// the helper, so a bug in the page can never send it something unexpected.
const ALLOWED = [
  /^watch [01]$/,
  /^mouse [01]$/,
  /^refresh$/,
  /^scan$/,
  /^wifi join ([0-9A-F]{2}){1,32}( [A-Za-z0-9+/]{1,88}={0,2})?$/, // the password goes in here and nowhere else
  /^wifi leave$/,
  /^wifi forget ([0-9A-F]{2}){1,32}$/,
  /^vol (0|1|0?\.\d{1,3})$/,
  /^mute [01]$/,
  /^appvol \d{1,7} (0|1|0?\.\d{1,3})$/,
  /^appmute \d{1,7} [01]$/,
  /^device \{[0-9a-fA-F.]+\}\.\{[0-9a-fA-F-]{36}\}$/,
  /^bright \d{1,3}$/,
  /^mon \d{1,2} \d{1,3}$/,
  /^radio (wifi|bt) [01]$/,
  /^bt scan [01]$/,
  /^bt (pair|connect|disconnect|remove) [0-9A-F]{12}$/,
  /^bt yes( [0-9A-Za-z]{1,16})?$/,
  /^bt no$/,
  /^taskbar$/,
  /^full -?\d{1,6} -?\d{1,6}$/, // is a fullscreen app at this point of the screen?
  /^wina [01]$/,
  /^hotspot [01]$/,
  /^power (efficiency|balanced|performance)$/,
  /^media (play|next|prev)$/,
];
// Only main gives these: no page chooses which window gets the keyboard, or reads the clipboard.
const MAIN_ONLY = [/^(un)?focus \d{1,19}$/, /^clip \d{1,9}$/];
const fromPage = (cmd) => !MAIN_ONLY.some((re) => re.test(cmd));
const GITHUB_ONLY = [/^(night|dark) [01]$/];
const STORE_ONLY = [/^startup( [01])?$/]; // Windows' startup task
const allowed = (cmd, store) => [...ALLOWED, ...MAIN_ONLY, ...(store ? STORE_ONLY : GITHUB_ONLY)].some((re) => re.test(cmd));

class Helper extends EventEmitter {
  constructor({ store = false } = {}) {
    super();
    this.store = store;
    this.proc = null;
    this.restarts = 0;
    this.stopped = false;
  }

  async start() {
    let exe;
    try {
      exe = await build(this.store);
    } catch (e) {
      this.emit('error', e);
      return;
    }
    if (this.stopped) return;
    const proc = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    readline.createInterface({ input: proc.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg && typeof msg.type === 'string') this.emit('message', msg);
    });
    proc.stderr.on('data', (d) => this.emit('error', new Error(String(d))));
    proc.on('exit', () => {
      if (this.proc === proc) this.proc = null;
      if (this.stopped || this.restarts >= 5) return;
      this.restarts += 1;
      setTimeout(() => this.start(), 1000 * this.restarts);
    });
    this.emit('ready');
  }

  send(cmd) {
    if (!allowed(cmd, this.store)) return false;
    if (!this.proc) return false;
    this.proc.stdin.write(cmd + '\n');
    return true;
  }

  stop() {
    this.stopped = true;
    if (this.proc) this.proc.stdin.end();
  }
}

module.exports = { Helper, build, allowed, fromPage };
