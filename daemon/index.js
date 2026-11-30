#!/usr/bin/env node
// Punto de entrada del daemon: `npm start` o `node daemon/index.js`.

import { loadConfig, readVersion, CONFIG_FILE } from './config.js';
import { createDaemon, HOST } from './server.js';

function log(msg) {
  const t = new Date().toLocaleTimeString('es', { hour12: false });
  console.log(`[${t}] ${msg}`);
}

let config;
try {
  config = loadConfig();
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
        `Cambia "port" en ${CONFIG_FILE} o usa la variable CLAUDE_LIGHT_PORT.`,
    );
  } else {
    console.error(`claude-light: no se pudo escuchar en ${HOST}:${config.port}: ${err.message}`);
  }
  process.exit(1);
}

log(`claude-light escuchando en http://${HOST}:${daemon.port}`);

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
  await daemon.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
