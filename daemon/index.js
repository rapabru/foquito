#!/usr/bin/env node
// Punto de entrada del daemon: `npm start` o `node daemon/index.js`.
//
// Opciones:
//   --dry-run          los adaptadores de hardware solo anotan en el log lo que mandarían
//   --config <archivo> otro config.json (también: variable CLAUDE_LIGHT_CONFIG)

import { loadConfig, readVersion, parseArgs, resolveConfigFile, USAGE, CONFIG_FILE } from './config.js';
import { createDaemon, HOST } from './server.js';
import { buildAdapters, describeEntry } from './adapters/index.js';
import { createAdapterManager } from './adapters/manager.js';

function log(msg) {
  const t = new Date().toLocaleTimeString('es', { hour12: false });
  console.log(`[${t}] ${msg}`);
}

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
  console.error(`claude-light: ${err.message}`);
  process.exit(1);
}

const daemon = createDaemon({ config, version: readVersion() });

try {
  await daemon.listen();
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `claude-light: el puerto ${config.port} ya está en uso. ¿Hay otro daemon corriendo?\n` +
        `Cambia "port" en ${configFile} o usa la variable CLAUDE_LIGHT_PORT.`,
    );
  } else {
    console.error(`claude-light: no se pudo escuchar en ${HOST}:${config.port}: ${err.message}`);
  }
  process.exit(1);
}

log(`claude-light escuchando en http://${HOST}:${daemon.port}`);
if (configFile !== CONFIG_FILE) log(`configuración: ${configFile}`);

// Adaptadores de hardware: uno mal configurado se avisa y se saltea.
const { entries, warnings } = buildAdapters(config.adapters, { colors: config.colors, dryRun: args.dryRun, log });
for (const w of warnings) log(`aviso: ${w}`);
if (args.dryRun) log('--dry-run: los adaptadores solo anotan lo que mandarían, sin tocar la red');
for (const e of entries) log(`adaptador ${describeEntry(e)}`);
const adapters = createAdapterManager({ store: daemon.store, entries, log }).start();

let last = daemon.store.state;
daemon.store.on('change', (snap) => {
  if (snap.state !== last) {
    last = snap.state;
    log(`estado global: ${snap.state} (${snap.sessions.length} sesión/es)`);
  }
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  log(`${signal}: cerrando`);
  const force = setTimeout(() => process.exit(0), 2000);
  force.unref();
  await adapters.close();
  await daemon.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
