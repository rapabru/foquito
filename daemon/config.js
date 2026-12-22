// Carga y validación de la configuración del daemon.
// Orden de precedencia: valores por defecto < config.json < variables de entorno.
// (El archivo de log: --log-file gana a "logFile" de config.json.)

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LOG_MAX_BYTES, DEFAULT_LOG_FILES } from './log.js';
import { DEFAULT_NOTIFY, NOTIFY_STATES, NOTIFY_LANGS } from './notify.js';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_FILE = path.join(ROOT_DIR, 'config.json');

export const DEFAULTS = Object.freeze({
  port: 7777,
  doneToIdleMs: 10_000,
  sessionTimeoutMs: 30 * 60_000,
  staleWorkingMs: 10 * 60_000,
  idlePromptIsWaiting: false,
  colors: Object.freeze({
    idle: '#3a3a3a',
    working: '#2f7bff',
    waiting: '#ffb000',
    done: '#22c55e',
  }),
  adapters: Object.freeze([]),
  logFile: null,
  logMaxBytes: DEFAULT_LOG_MAX_BYTES,
  logFiles: DEFAULT_LOG_FILES,
  notify: DEFAULT_NOTIFY,
});

export const COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function readJsonFile(file, required = false) {
  let text;
  try {
    // Sin la marca BOM que deja, por ejemplo, Set-Content -Encoding utf8 de PowerShell 5.
    text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (err) {
    if (err.code === 'ENOENT' && !required) return {};
    throw new Error(`No se pudo leer ${file}: ${err.message}`);
  }
  try {
    const data = JSON.parse(text);
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('debe ser un objeto JSON');
    }
    return data;
  } catch (err) {
    throw new Error(`${file} no es válido: ${err.message}`);
  }
}

function checkPort(value, origin) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    throw new Error(`${origin}: puerto inválido (${JSON.stringify(value)})`);
  }
  return n;
}

function checkInt(value, key, min, max, what) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`config.${key} debe ser ${what}`);
  }
  return value;
}

function checkMs(value, key) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`config.${key} debe ser un número de milisegundos mayor que 0`);
  }
  return value;
}

/** Opciones de "notify": aviso del sistema y sonido en waiting y done. */
function checkNotify(n) {
  if (n === null || typeof n !== 'object' || Array.isArray(n)) {
    throw new Error('config.notify debe ser un objeto');
  }
  const out = { ...DEFAULTS.notify, states: [...DEFAULTS.notify.states] };
  for (const key of ['enabled', 'sound', 'banner']) {
    if (n[key] === undefined) continue;
    if (typeof n[key] !== 'boolean') throw new Error(`config.notify.${key} debe ser true o false`);
    out[key] = n[key];
  }
  if (n.states !== undefined) {
    const valid = Array.isArray(n.states) && n.states.every((s) => NOTIFY_STATES.includes(s));
    if (!valid) {
      throw new Error(`config.notify.states debe ser una lista con ${NOTIFY_STATES.map((s) => `"${s}"`).join(' y/o ')}`);
    }
    out.states = [...new Set(n.states)];
  }
  if (n.lang !== undefined) {
    if (!NOTIFY_LANGS.includes(n.lang)) {
      throw new Error(`config.notify.lang debe ser ${NOTIFY_LANGS.map((l) => `"${l}"`).join(' o ')}`);
    }
    out.lang = n.lang;
  }
  if (n.cooldownMs !== undefined) {
    if (typeof n.cooldownMs !== 'number' || !Number.isFinite(n.cooldownMs) || n.cooldownMs < 0) {
      throw new Error('config.notify.cooldownMs debe ser un número de milisegundos (0 o más)');
    }
    out.cooldownMs = n.cooldownMs;
  }
  return out;
}

/** Combina un objeto de configuración parcial con los valores por defecto y lo valida. */
export function normalizeConfig(user = {}, env = {}) {
  const cfg = {
    port: DEFAULTS.port,
    doneToIdleMs: DEFAULTS.doneToIdleMs,
    sessionTimeoutMs: DEFAULTS.sessionTimeoutMs,
    staleWorkingMs: DEFAULTS.staleWorkingMs,
    idlePromptIsWaiting: DEFAULTS.idlePromptIsWaiting,
    colors: { ...DEFAULTS.colors },
    adapters: [],
    logFile: DEFAULTS.logFile,
    logMaxBytes: DEFAULTS.logMaxBytes,
    logFiles: DEFAULTS.logFiles,
    notify: { ...DEFAULTS.notify, states: [...DEFAULTS.notify.states] },
  };

  if (user.port !== undefined) cfg.port = checkPort(user.port, 'config.port');
  for (const key of ['doneToIdleMs', 'sessionTimeoutMs', 'staleWorkingMs']) {
    if (user[key] !== undefined) cfg[key] = checkMs(user[key], key);
  }
  if (user.idlePromptIsWaiting !== undefined) {
    if (typeof user.idlePromptIsWaiting !== 'boolean') {
      throw new Error('config.idlePromptIsWaiting debe ser true o false');
    }
    cfg.idlePromptIsWaiting = user.idlePromptIsWaiting;
  }
  if (user.colors !== undefined) {
    if (user.colors === null || typeof user.colors !== 'object' || Array.isArray(user.colors)) {
      throw new Error('config.colors debe ser un objeto');
    }
    for (const state of Object.keys(DEFAULTS.colors)) {
      const c = user.colors[state];
      if (c === undefined) continue;
      if (typeof c !== 'string' || !COLOR_RE.test(c)) {
        throw new Error(`config.colors.${state} debe ser un color hexadecimal (#rrggbb)`);
      }
      cfg.colors[state] = c;
    }
  }
  if (user.adapters !== undefined) {
    if (!Array.isArray(user.adapters)) throw new Error('config.adapters debe ser una lista');
    cfg.adapters = user.adapters;
  }
  if (user.logFile !== undefined && user.logFile !== null) {
    if (typeof user.logFile !== 'string' || user.logFile.trim() === '') {
      throw new Error('config.logFile debe ser la ruta de un archivo (o null para escribir por la consola)');
    }
    cfg.logFile = user.logFile;
  }
  if (user.logMaxBytes !== undefined) {
    cfg.logMaxBytes = checkInt(user.logMaxBytes, 'logMaxBytes', 1, Number.MAX_SAFE_INTEGER, 'un número entero de bytes mayor que 0');
  }
  if (user.logFiles !== undefined) {
    cfg.logFiles = checkInt(user.logFiles, 'logFiles', 1, 100, 'un número entero entre 1 y 100');
  }

  if (user.notify !== undefined) cfg.notify = checkNotify(user.notify);

  if (env.CLAUDE_LIGHT_PORT !== undefined && env.CLAUDE_LIGHT_PORT !== '') {
    cfg.port = checkPort(env.CLAUDE_LIGHT_PORT, 'CLAUDE_LIGHT_PORT');
  }
  return cfg;
}

/**
 * Lee config.json (si existe) y aplica las variables de entorno. Con `required`
 * (un archivo pedido con --config) que no exista es un error.
 *
 * `dataDir` es la carpeta de datos de quien embebe el daemon: el archivo es su
 * config.json y, si la config no pide otro, el log va a logs/daemon.log adentro.
 */
export function loadConfig({
  dataDir = null,
  file = dataDir ? path.join(dataDir, 'config.json') : CONFIG_FILE,
  env = process.env,
  required = false,
} = {}) {
  const cfg = normalizeConfig(readJsonFile(file, required), env);
  // Un logFile relativo se toma desde la carpeta del config.json.
  if (cfg.logFile) {
    const dir = path.dirname(file instanceof URL ? fileURLToPath(file) : String(file));
    cfg.logFile = path.resolve(dir, cfg.logFile);
  } else if (dataDir) {
    cfg.logFile = path.resolve(dataDir, 'logs', 'daemon.log');
  }
  return cfg;
}

export const USAGE = 'Uso: node daemon/index.js [--dry-run] [--config <archivo>] [--log-file <archivo>]';

/** Argumentos de la línea de comandos del daemon. */
export function parseArgs(argv) {
  const opts = { dryRun: false, config: null, logFile: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--config' || a.startsWith('--config=')) {
      const v = a === '--config' ? argv[++i] : a.slice('--config='.length);
      if (!v) throw new Error('--config necesita la ruta de un archivo');
      opts.config = v;
    } else if (a === '--log-file' || a.startsWith('--log-file=')) {
      const v = a === '--log-file' ? argv[++i] : a.slice('--log-file='.length);
      if (!v) throw new Error('--log-file necesita la ruta de un archivo');
      opts.logFile = path.resolve(v);
    } else throw new Error(`opción desconocida: ${a}`);
  }
  return opts;
}

/** Archivo de configuración: --config, si no CLAUDE_LIGHT_CONFIG, si no config.json de la raíz. */
export function resolveConfigFile(args, env = {}) {
  const chosen = args.config || env.CLAUDE_LIGHT_CONFIG;
  return chosen ? path.resolve(chosen) : CONFIG_FILE;
}

/** Versión del paquete, para /health. */
export function readVersion() {
  try {
    return JSON.parse(readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}
