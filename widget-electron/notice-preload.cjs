// CommonJS a propósito: con sandbox, Electron carga el preload como script, no como módulo ES.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('notice', {
  done: (accepted) => ipcRenderer.send('notice:done', accepted === true),
});
