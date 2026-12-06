// CommonJS a propósito: con sandbox, Electron carga el preload como script, no como módulo ES.
const { ipcRenderer, webFrame } = require('electron');

// Los colores propios entran acá, antes del primer pintado. Si llegaran después
// (con insertCSS en dom-ready), el círculo arrancaría con el color de config.json
// y haría la transición de .4s de /widget hasta el propio en cada carga.
let key = null;
function apply(css) {
  if (key) webFrame.removeInsertedCSS(key);
  key = typeof css === 'string' && css ? webFrame.insertCSS(css) : null;
}

apply(ipcRenderer.sendSync('widget:color-css'));
ipcRenderer.on('widget:color-css', (_e, css) => apply(css));
