#!/usr/bin/env node
// Quita el autoarranque de claude-light (solo lo propio; no falla si no había nada).

import { run } from './autostart-cli.js';

process.exitCode = run('uninstall', process.argv.slice(2));
