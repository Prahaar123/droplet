// The page's only way to the main process: a few named messages.
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel) => (cb) => ipcRenderer.on(channel, (_e, data) => cb(data));

contextBridge.exposeInMainWorld('cc', {
  onOpen: listen('open'),
  onClose: listen('close'),
  onState: listen('state'),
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
  pin: (on, typing) => ipcRenderer.send('pin', !!on, !!typing),
  run: (key) => ipcRenderer.send('run', key),
  awake: (on) => ipcRenderer.send('awake', !!on),
  settings: () => ipcRenderer.send('settings'),
  settingsLink: (key) => ipcRenderer.send('settings-link', key),
});
