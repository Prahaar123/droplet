// The page's only way to the main process: a few named messages.
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel) => (cb) => ipcRenderer.on(channel, (_e, data) => cb(data));

contextBridge.exposeInMainWorld('cc', {
  onOpen: listen('open'),
  onClose: listen('close'),
  onState: listen('state'),
  onWifi: listen('wifi'),
  onTheme: listen('theme'),
  onCapture: listen('capture'),
  onHint: listen('hint'),
  onInside: listen('inside'),
  cmd: (s) => ipcRenderer.send('cmd', s),
  opened: () => ipcRenderer.send('opened'),
  closed: () => ipcRenderer.send('closed'),
  close: () => ipcRenderer.send('close'),
  hold: (on) => ipcRenderer.send('hold', !!on),
  panelRect: (r) => ipcRenderer.send('panel-rect', r),
  wifiRefresh: () => ipcRenderer.send('wifi-refresh'),
  wifiConnect: (ssid) => ipcRenderer.send('wifi-connect', ssid),
  snip: () => ipcRenderer.send('snip'),
  settingsLink: (key) => ipcRenderer.send('settings-link', key),
});
