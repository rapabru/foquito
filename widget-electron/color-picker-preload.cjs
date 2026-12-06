// CommonJS a propósito: con sandbox, Electron carga el preload como script, no como módulo ES.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('colorPicker', {
  done: (hex) => ipcRenderer.send('color-picker:done', typeof hex === 'string' ? hex : null),
});
