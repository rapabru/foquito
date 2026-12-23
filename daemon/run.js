// El daemon como función, para correrlo dentro de otro proceso. daemon/index.js es
// su envoltorio de línea de comandos: los argumentos, las señales, los errores no
// atrapados y los códigos de salida viven ahí.

import { readVersion, CONFIG_FILE } from './config.js';
import { createDaemon, HOST } from './server.js';
import { buildAdapters, describeEntry } from './adapters/index.js';
import { createAdapterManager } from './adapters/manager.js';
import { createLogger, describeError } from './log.js';
import { createNotifier } from './notify.js';

/**
 * Arranca el daemon: servidor HTTP, adaptadores de hardware y notificaciones.
 * No llama a `process.exit` ni registra handlers del proceso.
 *
 * opts:
 *   config      configuración ya validada (ver `loadConfig` en config.js)
 *   configFile  ruta de su config.json, solo para anotarla en el log
 *   dryRun      los adaptadores solo anotan lo que mandarían
 *   logFile     archivo de log; gana a `config.logFile`
 *   logger      un logger de log.js ya creado, en lugar de `logFile`; lo cierra quien lo creó
 *   onFatal     (err) => …, si el servidor HTTP falla después de arrancar; sin él,
 *               ese error queda sin atrapar
 *
 * Devuelve `{ port, store, close() }`. Si no puede escuchar, rechaza con el error de
 * `listen` (por ejemplo `code === 'EADDRINUSE'`) sin dejar nada abierto.
 */
export async function startDaemon({
  config,
  configFile = null,
  dryRun = false,
  logFile = null,
  logger = null,
  onFatal,
} = {}) {
  const ownLogger = logger
    ? null
    : createLogger({ file: logFile ?? config.logFile, maxBytes: config.logMaxBytes, files: config.logFiles });
  const { log, warn, error } = logger ?? ownLogger;
  const daemon = createDaemon({ config, version: readVersion() });
  let adapters = null;
  let notifier = null;
  let closing = null;

  async function stop() {
    notifier?.close();
    await adapters?.close();
    await daemon.close();
    ownLogger?.close();
  }
  const close = () => (closing ??= stop());

  try {
    await daemon.listen();
    if (onFatal) daemon.server.on('error', onFatal);

    log(`claude-light escuchando en http://${HOST}:${daemon.port}`);
    if (configFile && configFile !== CONFIG_FILE) log(`configuración: ${configFile}`);

    // Adaptadores de hardware: uno mal configurado se avisa y se saltea.
    const { entries, warnings } = buildAdapters(config.adapters, { colors: config.colors, dryRun, log });
    for (const w of warnings) warn(w);
    if (dryRun) log('--dry-run: los adaptadores solo anotan lo que mandarían, sin tocar la red');
    for (const e of entries) log(`adaptador ${describeEntry(e)}`);
    adapters = createAdapterManager({ store: daemon.store, entries, log }).start();

    let last = daemon.store.state;
    daemon.store.on('change', (snap) => {
      // El store avisa de forma síncrona: un error acá no debe cortar a quien cambió el estado.
      try {
        if (snap.state !== last) {
          last = snap.state;
          log(`estado global: ${snap.state} (${snap.sessions.length} sesión/es)`);
        }
      } catch (err) {
        error(`al anotar el cambio de estado: ${describeError(err)}`);
      }
    });

    // Notificaciones del sistema y sonido (apagadas por defecto).
    notifier = createNotifier({ config: config.notify, log, warn });
    if (notifier.active) {
      const { states, banner, sound, lang } = config.notify;
      const what = [banner && 'aviso', sound && 'sonido'].filter(Boolean).join(' y ');
      log(`notificaciones: ${what} en ${states.join(', ')} (idioma: ${lang})`);
      daemon.store.on('change', (snap) => notifier.update(snap));
    }
  } catch (err) {
    await close();
    throw err;
  }

  return { port: daemon.port, store: daemon.store, close };
}
