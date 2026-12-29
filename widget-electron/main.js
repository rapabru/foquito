// Proceso principal del widget: una ventana transparente, siempre encima y que
// deja pasar los clics, que carga /widget del daemon; y un ícono en la bandeja
// para configurarla. Empaquetada (o con --with-daemon) corre además el daemon adentro.

import { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, session, shell } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, normalizeConfig, readVersion } from '../daemon/config.js';
import { filterSnapshot } from '../daemon/state.js';
import { startDaemon } from '../daemon/run.js';
import { createLogger } from '../daemon/log.js';
import { defaultSettingsPath } from '../installer/settings-file.js';
import { DaemonClient } from './lib/daemon-client.js';
import { loadPrefs, savePrefs, normalizePrefs } from './lib/prefs.js';
import { computeBounds, pickDisplay } from './lib/geometry.js';
import { buildMenuTemplate, statusLine, STATE_LABELS } from './lib/menu.js';
import { effectiveColors, overrideCss, normalizeHex } from './lib/colors.js';
import { bulbBitmap, circleBitmap, trayLook } from './lib/tray-icon.js';
import { daemonOrigin, userDataOverride, bringUpDaemon, probeHealth, closeWithin } from './lib/embedded.js';
import { hookPaths, hooksStatus, lacksInterrupt, connectHooks, disconnectHooks, syncHooks } from './lib/claude-hooks.js';
import { createInterruptCheck } from './lib/interrupt-check.js';
import { loginItemOptions, opensAtLogin } from './lib/login-item.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OFFLINE_PAGE = path.join(HERE, 'offline.html');
const PICKER_PAGE = path.join(HERE, 'color-picker.html');
const PICKER_PRELOAD = path.join(HERE, 'color-picker-preload.cjs');
const WIDGET_PRELOAD = path.join(HERE, 'widget-preload.cjs');
const NOTICE_PAGE = path.join(HERE, 'notice.html');
const NOTICE_PRELOAD = path.join(HERE, 'notice-preload.cjs');
/** Tope para el cierre ordenado del daemon de adentro. */
const DAEMON_CLOSE_MS = 2000;

const embedded = app.isPackaged || app.commandLine.hasSwitch('with-daemon');
// Antes de pedir la instancia única, que se decide por esta carpeta.
const ownDataDir = userDataOverride({
  embedded,
  hasUserDataDir: app.commandLine.hasSwitch('user-data-dir'),
  appData: app.getPath('appData'),
});
if (ownDataDir) {
  mkdirSync(ownDataDir, { recursive: true });
  app.setPath('userData', ownDataDir);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const dataDir = embedded ? app.getPath('userData') : null;
  let config;
  let configError = null;
  try {
    config = loadConfig({ dataDir });
  } catch (err) {
    configError = `config.json inválido (${err.message}); uso los valores por defecto.`;
    console.error(configError);
    config = normalizeConfig({}, process.env);
    if (dataDir) config.logFile = path.join(dataDir, 'logs', 'daemon.log');
  }
  const version = readVersion();
  const origin = daemonOrigin(config.port);
  const prefsFile = () => path.join(app.getPath('userData'), 'prefs.json');

  let prefs;
  let win = null;
  let tray = null;
  let showingWidget = false;
  let picker = null;
  const swatches = new Map();
  const client = new DaemonClient({ port: config.port });

  // Solo con el daemon adentro.
  let logger = null;
  let starting = null;
  let backend = null;
  let hooks = null;
  let interruptCheck = null;
  let notice = null;
  let closing = null;
  let readyToQuit = false;
  const loginItem = loginItemOptions({ platform: process.platform, env: process.env, execPath: process.execPath });

  if (embedded) {
    logger = createLogger({ file: config.logFile, maxBytes: config.logMaxBytes, files: config.logFiles });
    if (configError) logger.error(configError);
    const { platform, arch, resourcesPath } = process;
    hooks = {
      settingsFile: defaultSettingsPath(),
      port: config.port,
      interrupt: null, // todavía no se sabe: vale como false, pero sin el aviso del menú
      ...hookPaths({ platform, arch, packaged: app.isPackaged, resourcesPath, repoDir: path.join(HERE, '..'), dataDir }),
    };
    interruptCheck = createInterruptCheck({ onChange: applyInterruptSupport });
    starting = bringUpDaemon({
      start: () =>
        startDaemon({
          config,
          configFile: path.join(dataDir, 'config.json'),
          logger,
          onFatal: (err) => logger.error(`falló el servidor: ${err.message}`),
        }),
      probe: () => probeHealth(config.port),
    });
  }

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

  function pushColorCss() {
    win?.webContents.send('widget:color-css', overrideCss(prefs.colors));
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
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        preload: WIDGET_PRELOAD,
      },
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
    const { hex, options } = trayLook({ online: client.online, state: view?.state, colors: colors() });
    const img = nativeImage.createFromBitmap(bulbBitmap(16, hex, options), { width: 16, height: 16, scaleFactor: 1 });
    img.addRepresentation({ buffer: bulbBitmap(32, hex, options), width: 32, height: 32, scaleFactor: 2 });
    return img;
  }

  function displaysForMenu() {
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: `${d.label || `Pantalla ${i + 1}`} (${d.size.width}×${d.size.height})`,
    }));
  }

  function embeddedForMenu() {
    return {
      ...backend,
      port: config.port,
      lost: client.snapshot !== null && !client.online,
      configError,
      hooks: hooksStatus(hooks),
      lacksInterrupt: lacksInterrupt(hooks) ? interruptCheck.support : null,
      // Sin empaquetar, lo que se abriría es Electron a secas.
      openAtLogin: app.isPackaged ? opensAtLogin(app.getLoginItemSettings(loginItem), process.platform) : null,
    };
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
      embedded: embedded ? embeddedForMenu() : null,
    };
    tray.setImage(trayImage(view));
    tray.setToolTip(statusLine(ctx));
    const act = {
      set: updatePrefs,
      quit: () => app.quit(),
      pickColor: openColorPicker,
      connect,
      disconnect,
      setOpenAtLogin,
      openDataDir: () => shell.openPath(dataDir),
    };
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
    else if (JSON.stringify(prefs.colors) !== JSON.stringify(before.colors)) pushColorCss();
    if (prefs.visible !== before.visible && win) {
      if (prefs.visible) win.showInactive();
      else win.hide();
    }
    refreshTray();
  }

  // Una ventana propia y no `dialog`: en Mac el diálogo nativo frena las promesas del
  // proceso principal mientras está abierto, y con ellas al daemon.
  function openNotice({ title, text, accept = '', dismiss }) {
    notice?.window.close();
    return new Promise((resolve) => {
      const noticeWin = new BrowserWindow({
        width: 420,
        height: 230,
        useContentSize: true,
        title: 'Claude Light',
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: NOTICE_PRELOAD },
      });
      noticeWin.setMenu(null);
      const current = { window: noticeWin, accepted: false };
      notice = current;
      noticeWin.once('ready-to-show', () => {
        noticeWin.show();
        app.focus({ steal: true }); // sin ícono en el dock, macOS no la trae al frente sola
      });
      noticeWin.on('closed', () => {
        if (notice === current) notice = null;
        resolve(current.accepted);
      });
      noticeWin.loadFile(NOTICE_PAGE, { query: { title, text, accept, dismiss } }).catch(() => {});
    });
  }

  function changeHooks(what, change) {
    try {
      const result = change(hooks);
      logger.log(`Claude Code: ${what} (${hooks.settingsFile})`);
      if (result === 'kept') logger.warn(`no se pudo actualizar ${hooks.exe}: queda el anterior`);
    } catch (err) {
      logger.error(`Claude Code: no quedó ${what}: ${err.message}`);
      openNotice({ title: 'No pude cambiar la conexión con Claude Code', text: err.message, dismiss: 'Cerrar' });
    }
    refreshTray();
  }

  function connect() {
    interruptCheck.run(() => changeHooks('conectado', connectHooks));
  }

  function disconnect() {
    interruptCheck.cancelPending();
    changeHooks('desconectado', disconnectHooks);
  }

  function setOpenAtLogin(openAtLogin) {
    app.setLoginItemSettings({ ...loginItem, openAtLogin });
    refreshTray();
  }

  function updateInstalledHooks() {
    try {
      const done = syncHooks(hooks);
      if (done?.copy === 'copied') logger.log(`hook actualizado: ${hooks.exe}`);
      if (done?.copy === 'kept') logger.warn(`no se pudo actualizar ${hooks.exe}: queda el anterior`);
      if (done?.updated) logger.log(`hooks al día, puerto ${hooks.port} (${hooks.settingsFile})`);
    } catch (err) {
      logger.warn(`no se pudieron revisar los hooks: ${err.message}`);
    }
  }

  function applyInterruptSupport(support) {
    hooks.interrupt = support === 'yes';
    if (hooks.interrupt) updateInstalledHooks();
    else if (support === 'old') logger.log('sin el hook Interrupt: hay un Claude Code anterior a 2.1.335');
    else logger.log('sin el hook Interrupt: no encontré Claude Code, o alguno no contestó qué versión es');
    refreshTray();
  }

  function onTrayEnter() {
    refreshTray();
    if (lacksInterrupt(hooks)) interruptCheck.recheck();
  }

  async function offerToConnect() {
    if (prefs.connectOffered || hooksStatus(hooks) !== 'disconnected') return;
    const accepted = await openNotice({
      title: '¿Conectar con Claude Code?',
      text:
        'La luz muestra si tus sesiones están trabajando, te esperan o terminaron. Para eso hay que agregar ' +
        'los hooks de Claude Light a la configuración de Claude Code (antes se guarda una copia). ' +
        'Las sesiones que ya estén abiertas pueden necesitar un reinicio. ' +
        'Podés conectar o desconectar cuando quieras desde el menú de la bandeja.',
      accept: 'Conectar',
      dismiss: 'Ahora no',
    });
    if (closing) return; // se cerró la app sin contestar: se pregunta la próxima vez
    updatePrefs({ connectOffered: true });
    if (accepted) connect();
  }

  async function finishStarting() {
    backend = await starting;
    if (backend.mode === 'external') logger.log(`el puerto ${config.port} ya lo tiene otro daemon de claude-light: uso ese`);
    if (backend.mode === 'blocked') logger.error(`el puerto ${config.port} lo usa otro programa`);
    if (backend.mode === 'failed') logger.error(`no se pudo arrancar el daemon: ${backend.error}`);
    return backend.mode === 'own' || backend.mode === 'external';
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

  ipcMain.on('widget:color-css', (e) => {
    e.returnValue = win && e.sender === win.webContents ? overrideCss(prefs.colors) : '';
  });

  ipcMain.on('color-picker:done', (e, value) => {
    if (!picker || e.sender !== picker.window.webContents) return;
    const { window: pickerWin, state } = picker;
    const hex = normalizeHex(value);
    if (hex) updatePrefs({ colors: { ...prefs.colors, [state]: hex } });
    pickerWin.close();
  });

  ipcMain.on('notice:done', (e, accepted) => {
    if (!notice || e.sender !== notice.window.webContents) return;
    notice.accepted = accepted === true;
    notice.window.close();
  });

  app.on('window-all-closed', () => {}); // vive en la bandeja

  app.whenReady().then(async () => {
    app.dock?.hide();
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    prefs = loadPrefs(prefsFile());
    const usable = embedded ? await finishStarting() : true;
    if (embedded && usable) updateInstalledHooks();

    tray = new Tray(trayImage(null));
    createWindow();
    refreshTray();

    client.on('online', () => {
      if (!showingWidget) loadContent();
    });
    client.on('state', refreshTray);
    client.on('offline', refreshTray);
    // Con el puerto en manos de otro programa no se le pide nada: queda la página local.
    if (usable) client.start();
    // settings.json y la versión de Claude Code pueden cambiar por afuera: se revisan antes de que abran el menú.
    if (embedded) tray.on('mouse-enter', onTrayEnter);

    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
      screen.on(ev, () => {
        placeWindow();
        refreshTray();
      });
    }
    if (embedded && usable) {
      interruptCheck.run(); // puede tardar: no frena el arranque
      offerToConnect();
    }
  });

  app.on('before-quit', (e) => {
    client.stop();
    if (!embedded || readyToQuit) return;
    e.preventDefault();
    interruptCheck.stop();
    closing ??= (async () => {
      const { daemon } = await starting;
      if (daemon) await closeWithin(daemon, DAEMON_CLOSE_MS);
      logger.close();
      readyToQuit = true;
      // Si el pedido vino del sistema (cerrar sesión, SIGTERM), esto puede correr todavía
      // adentro del before-quit cancelado, y Electron olvidaría este quit al volver de él.
      setImmediate(() => app.quit());
    })();
  });
}
