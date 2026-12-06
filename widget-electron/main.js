// Proceso principal del widget: una ventana transparente, siempre encima y que
// deja pasar los clics, que carga /widget del daemon; y un ícono en la bandeja
// para configurarla.

import { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, session } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, normalizeConfig, readVersion } from '../daemon/config.js';
import { filterSnapshot } from '../daemon/state.js';
import { DaemonClient } from './lib/daemon-client.js';
import { loadPrefs, savePrefs, normalizePrefs } from './lib/prefs.js';
import { computeBounds, pickDisplay } from './lib/geometry.js';
import { buildMenuTemplate, statusLine, STATE_LABELS } from './lib/menu.js';
import { effectiveColors, overrideCss, normalizeHex } from './lib/colors.js';
import { circleBitmap } from './lib/tray-icon.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OFFLINE_PAGE = path.join(HERE, 'offline.html');
const PICKER_PAGE = path.join(HERE, 'color-picker.html');
const PICKER_PRELOAD = path.join(HERE, 'color-picker-preload.cjs');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(`config.json inválido (${err.message}); uso los valores por defecto.`);
    config = normalizeConfig({}, process.env);
  }
  const version = readVersion();
  const origin = `http://127.0.0.1:${config.port}`;
  const prefsFile = () => path.join(app.getPath('userData'), 'prefs.json');

  let prefs;
  let win = null;
  let tray = null;
  let showingWidget = false;
  let colorCssKey = null;
  let colorCssSeq = 0;
  let picker = null;
  const swatches = new Map();
  const client = new DaemonClient({ port: config.port });

  function widgetUrl() {
    const u = new URL('/widget', origin);
    u.searchParams.set('size', String(prefs.size));
    if (prefs.project) u.searchParams.set('project', prefs.project);
    return u.toString();
  }

  function targetDisplay() {
    return pickDisplay(screen.getAllDisplays(), prefs.displayId, screen.getPrimaryDisplay());
  }

  function placeWindow() {
    if (!win) return;
    win.setBounds(computeBounds({ workArea: targetDisplay().workArea, size: prefs.size, corner: prefs.corner }));
  }

  function loadContent() {
    if (!win) return;
    if (client.online) {
      showingWidget = true;
      win.loadURL(widgetUrl()).catch(() => {});
    } else {
      showingWidget = false;
      win.loadFile(OFFLINE_PAGE).catch(() => {});
    }
  }

  async function applyColorCss() {
    if (!win) return;
    const seq = ++colorCssSeq;
    const contents = win.webContents;
    if (colorCssKey) {
      const key = colorCssKey;
      colorCssKey = null;
      await contents.removeInsertedCSS(key).catch(() => {});
    }
    const css = overrideCss(prefs.colors);
    if (!css || !showingWidget) return;
    const key = await contents.insertCSS(css).catch(() => null);
    // Si mientras tanto cambiaron los colores o la página, esta inserción ya quedó vieja.
    if (key && seq !== colorCssSeq) contents.removeInsertedCSS(key).catch(() => {});
    else colorCssKey = key;
  }

  function createWindow() {
    win = new BrowserWindow({
      ...computeBounds({ workArea: targetDisplay().workArea, size: prefs.size, corner: prefs.corner }),
      type: process.platform === 'darwin' ? 'panel' : 'toolbar',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true);
    app.dock?.hide(); // setVisibleOnAllWorkspaces puede volver a mostrar el ícono en el dock

    win.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
      // -3 = carga abortada por otra carga; no es un error.
      if (isMainFrame && code !== -3 && url.startsWith(origin)) {
        showingWidget = false;
        win.loadFile(OFFLINE_PAGE).catch(() => {});
      }
    });
    win.webContents.on('dom-ready', () => {
      colorCssKey = null; // el CSS insertado no sobrevive a una carga nueva
      applyColorCss();
    });
    win.once('ready-to-show', () => {
      if (prefs.visible) win.showInactive();
    });
    win.on('closed', () => {
      win = null;
    });
    loadContent();
  }

  function colors() {
    return effectiveColors(config.colors, prefs?.colors);
  }

  function swatch(hex) {
    if (!swatches.has(hex)) {
      const img = nativeImage.createFromBitmap(circleBitmap(16, hex), { width: 16, height: 16, scaleFactor: 1 });
      img.addRepresentation({ buffer: circleBitmap(32, hex), width: 32, height: 32, scaleFactor: 2 });
      swatches.set(hex, img);
    }
    return swatches.get(hex);
  }

  function trayImage(view) {
    const c = colors();
    const color = c[view?.state] ?? c.idle;
    const dim = !client.online;
    const img = nativeImage.createFromBitmap(circleBitmap(16, color, { dim }), { width: 16, height: 16, scaleFactor: 1 });
    img.addRepresentation({ buffer: circleBitmap(32, color, { dim }), width: 32, height: 32, scaleFactor: 2 });
    return img;
  }

  function displaysForMenu() {
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: `${d.label || `Pantalla ${i + 1}`} (${d.size.width}×${d.size.height})`,
    }));
  }

  function refreshTray() {
    if (!tray) return;
    const view = client.snapshot ? filterSnapshot(client.snapshot, prefs.project) : null;
    const ctx = {
      online: client.online,
      snapshot: client.snapshot,
      view,
      prefs,
      displays: displaysForMenu(),
      version,
      configColors: config.colors,
      swatch,
    };
    tray.setImage(trayImage(view));
    tray.setToolTip(statusLine(ctx));
    const act = { set: updatePrefs, quit: () => app.quit(), pickColor: openColorPicker };
    tray.setContextMenu(Menu.buildFromTemplate(buildMenuTemplate(ctx, act)));
  }

  function openColorPicker(state) {
    if (picker) {
      picker.window.close();
      picker = null;
    }
    const pickerWin = new BrowserWindow({
      width: 320,
      height: 140,
      useContentSize: true,
      title: 'Claude Light: elegir color',
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: PICKER_PRELOAD },
    });
    pickerWin.setMenu(null);
    picker = { window: pickerWin, state };
    pickerWin.once('ready-to-show', () => {
      pickerWin.show();
      app.focus({ steal: true }); // sin ícono en el dock, macOS no la trae al frente sola
    });
    pickerWin.on('closed', () => {
      if (picker?.window === pickerWin) picker = null;
      refreshTray(); // si se cerró sin elegir, el menú no tiene que quedar con «Otro…» marcado
    });
    pickerWin
      .loadFile(PICKER_PAGE, { query: { hex: colors()[state] ?? '', label: STATE_LABELS[state] ?? state } })
      .catch(() => {});
  }

  function updatePrefs(patch) {
    const before = prefs;
    prefs = normalizePrefs({ ...prefs, ...patch });
    try {
      savePrefs(prefsFile(), prefs);
    } catch (err) {
      console.error(`No pude guardar las preferencias: ${err.message}`);
    }
    if (prefs.size !== before.size || prefs.corner !== before.corner || prefs.displayId !== before.displayId) {
      placeWindow();
    }
    if (prefs.size !== before.size || prefs.project !== before.project) loadContent();
    else if (JSON.stringify(prefs.colors) !== JSON.stringify(before.colors)) applyColorCss();
    if (prefs.visible !== before.visible && win) {
      if (prefs.visible) win.showInactive();
      else win.hide();
    }
    refreshTray();
  }

  app.on('second-instance', () => {
    if (win && prefs.visible) win.showInactive();
  });

  // La ventana solo puede mostrar el widget del daemon o la página local sin conexión.
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-navigate', (e, url) => {
      if (!url.startsWith(`${origin}/widget`)) e.preventDefault();
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  ipcMain.on('color-picker:done', (e, value) => {
    if (!picker || e.sender !== picker.window.webContents) return;
    const { window: pickerWin, state } = picker;
    const hex = normalizeHex(value);
    if (hex) updatePrefs({ colors: { ...prefs.colors, [state]: hex } });
    pickerWin.close();
  });

  app.on('window-all-closed', () => {}); // vive en la bandeja

  app.whenReady().then(() => {
    app.dock?.hide();
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    prefs = loadPrefs(prefsFile());

    tray = new Tray(trayImage(null));
    createWindow();
    refreshTray();

    client.on('online', () => {
      if (!showingWidget) loadContent();
    });
    client.on('state', refreshTray);
    client.on('offline', refreshTray);
    client.start();

    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
      screen.on(ev, () => {
        placeWindow();
        refreshTray();
      });
    }
  });

  app.on('before-quit', () => client.stop());
}
