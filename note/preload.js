// Both of Dragnote's pages: the drop (stage.html) and the note (note.html).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dragnote', {
  on: (name, cb) => ipcRenderer.on(`note-${name}`, (_e, data) => cb(data)),
  send: (name, data) => ipcRenderer.send('note', name, data),
});
