const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  get: () => ipcRenderer.invoke('cc-settings-get'),
  set: (patch) => ipcRenderer.send('cc-settings-set', patch),
  action: (name, value) => ipcRenderer.send('cc-settings-action', String(name), value),
  resize: (height) => ipcRenderer.send('cc-settings-size', height),
  onUpdate: (cb) => ipcRenderer.on('cc-settings', (_e, payload) => cb(payload)),
  onShown: (cb) => ipcRenderer.on('cc-settings-shown', () => cb()),
  onHiding: (cb) => ipcRenderer.on('cc-settings-hiding', () => cb()),
});
