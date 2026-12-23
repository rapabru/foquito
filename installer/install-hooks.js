#!/usr/bin/env node
// Suma los hooks de claude-light al settings.json del usuario, con backup previo.
// Es idempotente y no toca los hooks que ya existan.

import { run } from './cli.js';
import { supportsInterrupt } from './claude-version.js';

process.exitCode = run('install', process.argv.slice(2), { interrupt: await supportsInterrupt() });
