// Qué versión de Claude Code hay instalada, para saber si se puede agregar el hook Interrupt.

import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const INTERRUPT_SINCE = [2, 1, 335];
const TIMEOUT_MS = 5000;

/** Rutas de los `claude` instalados, sin repetir los que son el mismo archivo. */
export function findClaude({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const win = platform === 'win32';
  // Una app abierta desde el escritorio no recibe el PATH de la terminal.
  const known = win
    ? [path.join(home, '.local', 'bin'), env.APPDATA && path.join(env.APPDATA, 'npm')]
    : [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin'];
  const inPath = (env.PATH ?? env.Path ?? '').split(win ? ';' : ':');
  const dirs = [...inPath, ...known].filter((dir) => dir && path.isAbsolute(dir));
  const names = win ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const found = new Map();
  for (const dir of dirs) {
    const file = names.map((name) => path.join(dir, name)).find((f) => existsSync(f));
    if (file) found.set(realpathSync(file), file);
  }
  return [...found.values()];
}

/** [mayor, menor, parche] de la salida de `claude --version`, o null si no se entiende. */
export function parseVersion(text) {
  const m = /^(\d+)\.(\d+)\.(\d+)\b/.exec(text.trim());
  return m ? m.slice(1).map(Number) : null;
}

function askVersion(file) {
  // Un `claude` de npm puede necesitar el node que está en su misma carpeta.
  const env = { ...process.env, PATH: [path.dirname(file), process.env.PATH].filter(Boolean).join(path.delimiter) };
  // Node no ejecuta un .cmd sin shell, y con shell la ruta va entre comillas por los espacios.
  const shell = file.endsWith('.cmd');
  return new Promise((resolve) => {
    execFile(
      shell ? `"${file}"` : file,
      ['--version'],
      // SIGKILL: con uno que ignore SIGTERM, la consulta no terminaría nunca.
      { env, shell, timeout: TIMEOUT_MS, killSignal: 'SIGKILL', windowsHide: true },
      (err, stdout) => resolve(err ? null : parseVersion(stdout)),
    ).stdin?.end();
  });
}

function atLeast(version, min) {
  const i = version.findIndex((n, k) => n !== min[k]);
  return i === -1 || version[i] > min[i];
}

/**
 * 'yes' si se puede agregar el hook Interrupt, 'old' si hay alguna versión vieja, o 'unknown'
 * si no se encontró ninguna o alguna no contestó.
 */
export async function interruptSupport({ files = findClaude(), ask = askVersion } = {}) {
  const versions = await Promise.all(files.map(ask));
  if (versions.some((v) => v !== null && !atLeast(v, INTERRUPT_SINCE))) return 'old';
  return versions.length > 0 && !versions.includes(null) ? 'yes' : 'unknown';
}

/**
 * Si se puede agregar el hook Interrupt. Las versiones anteriores a 2.1.101 ignoran todo
 * settings.json cuando tiene un evento que no conocen, y todas las instalaciones leen el mismo
 * archivo: alcanza con una vieja, o con una que no se pueda consultar, para que sea false.
 */
export async function supportsInterrupt(options) {
  return (await interruptSupport(options)) === 'yes';
}
