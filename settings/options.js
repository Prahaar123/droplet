// What can be chosen: the round buttons and the accent colours. Shared by the
// panel, the settings page (as a script) and the main process (as a module).

(function (root) {
  // `run`: main starts it once the panel is closed. The others are switches.
  // `store: false`: not in the Microsoft Store edition (edition.js).
  const BUTTONS = {
    power: { name: 'Power mode', icon: '<svg viewBox="0 0 24 24"><path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z"/></svg>' },
    night: { name: 'Night light', store: false, icon: '<svg viewBox="0 0 24 24"><path d="M14.5 3a8.5 8.5 0 1 0 6.5 13.9A9 9 0 0 1 14.5 3z"/></svg>' },
    hotspot: { name: 'Hotspot', icon: '<svg viewBox="0 0 24 24"><path d="M12 10.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM7.4 16.6a6.5 6.5 0 0 1 0-8.2l1.3 1.1a4.8 4.8 0 0 0 0 6zm9.2 0-1.3-1.1a4.8 4.8 0 0 0 0-6l1.3-1.1a6.5 6.5 0 0 1 0 8.2zM4.7 19a10 10 0 0 1 0-13l1.3 1.1a8.2 8.2 0 0 0 0 10.8zm14.6 0L18 17.9a8.2 8.2 0 0 0 0-10.8L19.3 6a10 10 0 0 1 0 13z"/></svg>' },
    snip: { name: 'Screen snip', run: true, icon: '<svg viewBox="0 0 24 24"><path d="M3 8V5a2 2 0 0 1 2-2h3v2H5v3zm13-5h3a2 2 0 0 1 2 2v3h-2V5h-3zM5 16v3h3v2H5a2 2 0 0 1-2-2v-3zm14 0h2v3a2 2 0 0 1-2 2h-3v-2h3zM12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z"/></svg>' },
    awake: { name: 'Keep awake', icon: '<svg viewBox="0 0 24 24"><path d="M4 8h13v1h1.500a3.500 3.500 0 0 1 0 7h-1.900A6 6 0 0 1 11 20h-1a6 6 0 0 1-6-6zm13 3v3h1.500a1.500 1.500 0 0 0 0-3zM7 2.500h1.800V6H7zm4.200 0H13V6h-1.800z"/></svg>' },
    lock: { name: 'Lock PC', run: true, icon: '<svg viewBox="0 0 24 24"><path d="M7 10V8a5 5 0 0 1 10 0v2h.5A1.500 1.500 0 0 1 19 11.500v8a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 5 19.500v-8A1.500 1.500 0 0 1 6.500 10zm2 0h6V8a3 3 0 0 0-6 0z"/></svg>' },
    calc: { name: 'Calculator', run: true, icon: '<svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="M7 2.500h10a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM7.500 5v4h9V5zm0 6.500v2h2v-2zm3.500 0v2h2v-2zm3.500 0v2h2v-2zm-7 4.500v2h2v-2zm3.500 0v2h2v-2zm3.500 0v2h2v-2z"/></svg>' },
  };

  const buttonKeys = (store) => Object.keys(BUTTONS).filter((k) => !store || BUTTONS[k].store !== false);
  const defaultButtons = (store) => ['power', store ? 'awake' : 'night', 'hotspot', 'snip'];

  // [on dark, on light]. Windows' accent has no fixed colour.
  const ACCENTS = {
    mono: { name: 'Mono', colors: ['#ffffff', '#1c1c1e'] },
    windows: { name: 'Windows accent', colors: null },
    purple: { name: 'Purple', colors: ['#a9b8ff', '#5b6ee1'] }, // island's
    blue: { name: 'Blue', colors: ['#4aa8ff', '#0067d6'] },
    green: { name: 'Green', colors: ['#3ddc68', '#1f7f38'] },
    orange: { name: 'Orange', colors: ['#ffa033', '#b85000'] },
  };

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const toHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const lum = (hex) => {
    const [r, g, b] = rgb(hex).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

  // The accent and what is drawn on it. Any colour is moved towards white (or
  // black, in light) until it reads on the panel's tiles; what goes on it is
  // white if that reads, else near black. 4.5 is WCAG's limit for text.
  function accent(key, dark, windowsColor) {
    const a = ACCENTS[key] || ACCENTS.mono;
    let c = a.colors ? a.colors[dark ? 0 : 1] : /^#[0-9a-f]{6}$/i.test(windowsColor) ? windowsColor : '#0078d4';
    const tile = dark ? '#3a3a3c' : '#ffffff', to = dark ? 255 : 0;
    for (let i = 0; i < 40 && contrast(c, tile) < 4.5; i++) c = toHex(rgb(c).map((v) => v + (to - v) * 0.06));
    return { color: c, on: contrast(c, '#ffffff') >= 4.5 ? '#ffffff' : '#141416' };
  }

  const api = { BUTTONS, buttonKeys, defaultButtons, ACCENTS, accent, contrast };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Options = api;
})(typeof self !== 'undefined' ? self : this);
