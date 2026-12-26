// Qué versión de Claude Code hay instalada, para saber si se puede agregar el hook Interrupt.

import { spawn, spawnSync } from 'node:child_process';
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

// `run` es spawnSync cuando el proceso está por terminar: Windows cierra con él a sus hijos
// directos, y taskkill no llegaría a recorrer el árbol.
function killTree(child, run = spawn) {
  // Con el envoltorio ya terminado, su PID puede ser de otro, y lo que dejó de fondo no se toca.
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    const killer = run(taskkill, ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true });
    if (run === spawn) killer.on('error', () => child.kill());
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // El grupo terminó justo antes.
  }
}

function askVersion(file, timeoutMs) {
  // Un `claude` de npm puede necesitar el node que está en su misma carpeta.
  const env = { ...process.env, PATH: [path.dirname(file), process.env.PATH].filter(Boolean).join(path.delimiter) };
  const options = {
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
    // Un grupo propio, para poder cerrar también lo que lance un envoltorio.
    detached: process.platform !== 'win32',
  };
  return new Promise((resolve) => {
    let child;
    try {
      // Node no ejecuta un .cmd sin shell. La ruta va en una variable porque cmd.exe expande los
      // `%` aun entre comillas, pero no vuelve a expandir los del valor.
      child = file.endsWith('.cmd')
        ? spawn('"%CLAUDE_LIGHT_CMD%" --version', { ...options, env: { ...env, CLAUDE_LIGHT_CMD: file }, shell: true })
        : spawn(file, ['--version'], options);
    } catch {
      // Con un archivo que no es un ejecutable válido (ENOEXEC), spawn lanza en vez de emitir 'error'.
      resolve(null);
      return;
    }

    let out = '';
    // Sin stdout si no quedaban descriptores (EMFILE).
    child.stdout?.setEncoding('utf8').on('data', (chunk) => {
      if (out.length < 1024) out += chunk;
    });

    const onExit = () => killTree(child, spawnSync);
    // En su propio grupo no recibe el Ctrl+C de la terminal. En Electron no: ahí un listener
    // reemplaza al cierre ordenado que hace la app con estas señales, y 'exit' alcanza.
    const signals = process.type ? [] : ['SIGINT', 'SIGTERM', 'SIGHUP'];
    const onSignal = (signal) => {
      onExit();
      finish(null);
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    };
    const finish = (version) => {
      clearTimeout(timer);
      process.off('exit', onExit);
      for (const signal of signals) process.off(signal, onSignal);
      resolve(version);
    };
    const answer = () => (child.exitCode === 0 ? parseVersion(out) : null);
    // No espera a 'close' después de cerrar: algo que siga con el stdout abierto lo demoraría.
    const timer = setTimeout(() => {
      killTree(child);
      child.stdout?.destroy();
      child.unref();
      finish(answer());
    }, timeoutMs);
    process.on('exit', onExit);
    for (const signal of signals) process.on(signal, onSignal);
    child.on('error', () => finish(null));
    child.on('close', () => finish(answer()));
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
export async function interruptSupport({ files = findClaude(), ask = askVersion, timeoutMs = TIMEOUT_MS } = {}) {
  const versions = await Promise.all(files.map((file) => ask(file, timeoutMs)));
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
