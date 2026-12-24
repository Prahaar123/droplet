// GitHub edition only: is there a newer release? At most one request a day to
// GitHub's public API, off with a switch in the settings. It only tells: the
// notice in the settings opens the download page. Nothing is downloaded or run.

const fs = require('fs');
const path = require('path');

const REPO = 'Prahaar123/droplet';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const PAGE = `https://github.com/${REPO}/releases/latest`; // never an address from the answer
const DAY = 24 * 60 * 60 * 1000;

const parse = (v) => { const m = /^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(String(v)); return m && m.slice(1).map(Number); };

function newer(a, b) {
  const x = parse(a), y = parse(b);
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

// `last`: when it last asked. A clock that was set back counts as due.
const due = (last, now) => !(last <= now && now - last < DAY);

class Updates {
  // fetch: Electron's net.fetch, which uses Windows' proxy settings.
  constructor({ dir, version, fetch, now = Date.now }) {
    this.file = path.join(dir, 'update.json');
    this.version = version;
    this.fetch = fetch;
    this.now = now;
    this.asked = 0;
    this.latest = '';
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Number.isFinite(raw.asked)) this.asked = raw.asked;
      if (parse(raw.latest)) this.latest = raw.latest;
    } catch { /* never asked */ }
  }

  // The newer version, or ''.
  get available() { return newer(this.latest, this.version) ? this.latest : ''; }

  async check() {
    if (!due(this.asked, this.now())) return false;
    this.asked = this.now(); // also when it fails: once a day is once a day
    this._save();
    try {
      const res = await this.fetch(API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'droplet' }, credentials: 'omit', signal: AbortSignal.timeout(15000) });
      if (!res.ok) return false; // 404: nothing released yet
      const tag = String((await res.json()).tag_name).replace(/^v/, '');
      if (!parse(tag)) return false;
      this.latest = tag;
      this._save();
      return true;
    } catch {
      return false; // offline; tomorrow again
    }
  }

  _save() {
    try { fs.writeFileSync(this.file, JSON.stringify({ asked: this.asked, latest: this.latest })); } catch { /* asks again after a restart */ }
  }
}

module.exports = { Updates, newer, due, PAGE, API };
