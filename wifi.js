// Wi-Fi details through netsh: the network you are on, the ones in range, and
// connecting to a network Windows already knows. English Windows output.
// Since Windows 11 24H2, listing networks needs location access for apps; when
// Windows refuses for that reason the result says so and the panel offers the
// setting.

const { execFile } = require('child_process');

function netsh(args) {
  return new Promise((resolve) => {
    execFile('netsh', args, { windowsHide: true, timeout: 6000 }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });
}

function field(block, name) {
  const m = block.match(new RegExp(`^\\s*${name}\\s*:\\s*(.*)$`, 'mi'));
  return m ? m[1].trim() : null;
}

async function current() {
  const out = await netsh(['wlan', 'show', 'interfaces']);
  const state = field(out, 'State');
  if (!state || !/^connected/i.test(state)) return null;
  return { ssid: field(out, 'SSID'), signal: parseInt(field(out, 'Signal'), 10) || 0 };
}

async function saved() {
  const out = await netsh(['wlan', 'show', 'profiles']);
  const names = [];
  for (const m of out.matchAll(/^\s*All User Profile\s*:\s*(.+)$/gim)) names.push(m[1].trim());
  return names;
}

async function nearby() {
  const out = await netsh(['wlan', 'show', 'networks', 'mode=bssid']);
  if (/location/i.test(out) && !/SSID \d+ :/.test(out)) return { needsLocation: true, list: [] };
  const best = new Map();
  for (const block of out.split(/^SSID \d+ :/m).slice(1)) {
    const ssid = block.split(/\r?\n/)[0].trim();
    if (!ssid) continue;
    const auth = field(block, 'Authentication') || '';
    let signal = 0;
    for (const m of block.matchAll(/^\s*Signal\s*:\s*(\d+)%/gim)) signal = Math.max(signal, +m[1]);
    const prev = best.get(ssid);
    if (!prev || prev.signal < signal) best.set(ssid, { ssid, signal, secure: !/^Open/i.test(auth) });
  }
  return { needsLocation: false, list: [...best.values()].sort((a, b) => b.signal - a.signal).slice(0, 12) };
}

async function details() {
  const [now, known, near] = await Promise.all([current(), saved(), nearby()]);
  const knownSet = new Set(known);
  return {
    current: now,
    needsLocation: near.needsLocation,
    networks: near.list.map((n) => ({ ...n, saved: knownSet.has(n.ssid) })),
  };
}

// Only networks Windows has a profile for; new ones go through Settings.
async function connect(ssid) {
  if (typeof ssid !== 'string' || ssid.length === 0 || ssid.length > 32 || /[\x00-\x1f"]/.test(ssid)) return false;
  if (!(await saved()).includes(ssid)) return false;
  const out = await netsh(['wlan', 'connect', `name=${ssid}`]);
  return /success/i.test(out);
}

module.exports = { details, connect };
