#!/usr/bin/env node
// CLI de claude-light: `status`, `set <estado>`, `clear` y `test`. Ver `claude-light --help`.

import { run, EXIT } from './lib/run.js';

// Ctrl+C (o SIGTERM) interrumpe lo que esté en curso; `test` limpia su sesión
// antes de salir. Un segundo Ctrl+C sale sin esperar.
const controller = new AbortController();
const interrupt = () => {
  if (controller.signal.aborted) process.exit(EXIT.INTERRUPTED);
  controller.abort();
};
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);

process.exitCode = await run(process.argv.slice(2), { signal: controller.signal });
process.off('SIGINT', interrupt);
process.off('SIGTERM', interrupt);
