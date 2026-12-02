#!/usr/bin/env node
// Arranca el daemon (y si se pide, el widget Electron) al iniciar sesión:
// launchd en macOS, tarea programada o carpeta Inicio en Windows.

import { run } from './autostart-cli.js';

process.exitCode = run('install', process.argv.slice(2));
