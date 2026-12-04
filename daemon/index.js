#!/usr/bin/env node
// Punto de entrada del daemon: `npm start` o `node daemon/index.js`.
//
// Opciones:
//   --dry-run            los adaptadores de hardware solo anotan en el log lo que mandarían
//   --config <archivo>   otro config.json (también: variable CLAUDE_LIGHT_CONFIG)
//   --log-file <archivo> escribe el log en ese archivo, con rotación por tamaño
//                        (también: "logFile" en config.json; el argumento gana)

import { loadConfig, readVersion, parseArgs, resolveConfigFile, USAGE, CONFIG_FILE } from './config.js';
import { createDaemon, HOST } from './server.js';
import { buildAdapters, describeEntry } from './adapters/index.js';
import { createAdapterManager } from './adapters/manager.js';
import { createLogger, describeError } from './log.js';
import { createNotifier } from './notify.js';

/** Tope para cerrar los adaptadores antes de salir por un error no atrapado. */
const FATAL_CLOSE_MS = 1500;
/** Tope para el cierre ordenado con SIGINT o SIGTERM. */
const SHUTDOWN_MS = 2000;

// ---------------------------------------------------------------------------
// Argumentos y configuración

let args;
try {
  args = parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(`claude-light: ${err.message}\n${USAGE}`);
  process.exit(2);
}
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}

const configFile = resolveConfigFile(args, process.env);

let config;
try {
  config = loadConfig({ file: configFile, required: configFile !== CONFIG_FILE });
} catch (err) {
  // Sin config válida no hay más opciones de log: si vino --log-file, también queda ahí.
  createLogger({ file: args.logFile }).error(err.message);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Log y errores no atrapados

const logger = createLogger({
  file: args.logFile ?? config.logFile,
  maxBytes: config.logMaxBytes,
  files: config.logFiles,
});
const { log, warn, error } = logger;
if (logger.file && process.stdout.isTTY) console.log(`claude-light: log en ${logger.file}`);

let adapters = null;
let fatal = false;

// Un error no atrapado deja el proceso en un estado desconocido: se anota con su
// stack, se intenta apagar el hardware con un tope corto y se sale con 1. Con el
// autoarranque, launchd (KeepAlive SuccessfulExit=false) o la tarea programada lo
// vuelven a lanzar.
function onFatal(kind, err) {
  error(`${kind}: ${describeError(err)}`);
  if (fatal) return;
  fatal = true;
  setTimeout(() => process.exit(1), FATAL_CLOSE_MS);
  Promise.resolve()
    .then(() => adapters?.close())
    .catch(() => {})
    .finally(() => process.exit(1));
}
process.on('uncaughtException', (err) => onFatal('error no atrapado', err));
process.on('unhandledRejection', (reason) => onFatal('promesa rechazada sin manejar', reason));

// ---------------------------------------------------------------------------
// Servidor HTTP

const daemon = createDaemon({ config, version: readVersion() });

try {
  await daemon.listen();
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    error(
      `el puerto ${config.port} ya está en uso. ¿Hay otro daemon corriendo?\n` +
        `Cambia "port" en ${configFile} o usa la variable CLAUDE_LIGHT_PORT.`,
    );
  } else {
    error(`no se pudo escuchar en ${HOST}:${config.port}: ${err.message}`);
  }
  process.exit(1);
}

log(`claude-light escuchando en http://${HOST}:${daemon.port}`);
if (configFile !== CONFIG_FILE) log(`configuración: ${configFile}`);

// ---------------------------------------------------------------------------
// Adaptadores de hardware: uno mal configurado se avisa y se saltea.

const { entries, warnings } = buildAdapters(config.adapters, { colors: config.colors, dryRun: args.dryRun, log });
for (const w of warnings) warn(w);
if (args.dryRun) log('--dry-run: los adaptadores solo anotan lo que mandarían, sin tocar la red');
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

// ---------------------------------------------------------------------------
// Notificaciones del sistema y sonido (apagadas por defecto)

const notifier = createNotifier({ config: config.notify, log, warn });
if (notifier.active) {
  const { states, banner, sound, lang } = config.notify;
  const what = [banner && 'aviso', sound && 'sonido'].filter(Boolean).join(' y ');
  log(`notificaciones: ${what} en ${states.join(', ')} (idioma: ${lang})`);
  daemon.store.on('change', (snap) => notifier.update(snap));
}

// ---------------------------------------------------------------------------
// Cierre ordenado

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  log(`${signal}: cerrando`);
  const force = setTimeout(() => process.exit(0), SHUTDOWN_MS);
  force.unref();
  notifier.close();
  await adapters.close();
  await daemon.close();
  logger.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
