#!/usr/bin/env node
// Punto de entrada del daemon: `npm start` o `node daemon/index.js`.
//
// Opciones:
//   --dry-run            los adaptadores de hardware solo anotan en el log lo que mandarían
//   --config <archivo>   otro config.json (también: variable CLAUDE_LIGHT_CONFIG)
//   --log-file <archivo> escribe el log en ese archivo, con rotación por tamaño
//                        (también: "logFile" en config.json; el argumento gana)

import { loadConfig, parseArgs, resolveConfigFile, USAGE, CONFIG_FILE } from './config.js';
import { HOST } from './server.js';
import { createLogger, describeError } from './log.js';
import { startDaemon } from './run.js';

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

let daemon = null;
let fatal = false;
let closing = false;

// Un error no atrapado deja el proceso en un estado desconocido: se anota con su
// stack, se intenta cerrar todo con un tope corto (las luces quedan en el último
// color) y se sale con 1. Con el autoarranque, launchd (KeepAlive SuccessfulExit=false) o la tarea programada lo
// vuelven a lanzar.
function onFatal(kind, err) {
  error(`${kind}: ${describeError(err)}`);
  if (fatal) return;
  fatal = true;
  setTimeout(() => process.exit(1), FATAL_CLOSE_MS);
  Promise.resolve()
    // Con el cierre ordenado ya en marcha no se lo espera: ganaría su exit(0).
    .then(() => (closing ? null : daemon?.close()))
    .catch(() => {})
    .finally(() => process.exit(1));
}
process.on('uncaughtException', (err) => onFatal('error no atrapado', err));
process.on('unhandledRejection', (reason) => onFatal('promesa rechazada sin manejar', reason));

// ---------------------------------------------------------------------------
// Daemon (ver run.js)

try {
  daemon = await startDaemon({ config, configFile, dryRun: args.dryRun, logger });
} catch (err) {
  // Lo que no venga de listen sigue su camino como error no atrapado.
  if (err.syscall !== 'listen') throw err;
  if (err.code === 'EADDRINUSE') {
    error(
      `el puerto ${config.port} ya está en uso. ¿Hay otro daemon corriendo?\n` +
        `Cambiá "port" en ${configFile} o usá la variable CLAUDE_LIGHT_PORT.`,
    );
  } else {
    error(`no se pudo escuchar en ${HOST}:${config.port}: ${err.message}`);
  }
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Cierre ordenado

async function shutdown(signal) {
  if (closing) return;
  closing = true;
  log(`${signal}: cerrando`);
  const force = setTimeout(() => process.exit(0), SHUTDOWN_MS);
  force.unref();
  await daemon.close();
  logger.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
