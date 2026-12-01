#!/usr/bin/env node
// Quita del settings.json del usuario solo los hooks de claude-light, con backup previo.

import { run } from './cli.js';

process.exitCode = run('uninstall', process.argv.slice(2));
