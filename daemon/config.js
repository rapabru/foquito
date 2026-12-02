// Carga y validación de la configuración del daemon.
// Orden de precedencia: valores por defecto < config.json < variables de entorno.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
});

export const COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function readJsonFile(file, required = false) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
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

function checkMs(value, key) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`config.${key} debe ser un número de milisegundos mayor que 0`);
  }
  return value;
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

  if (env.CLAUDE_LIGHT_PORT !== undefined && env.CLAUDE_LIGHT_PORT !== '') {
    cfg.port = checkPort(env.CLAUDE_LIGHT_PORT, 'CLAUDE_LIGHT_PORT');
  }
  return cfg;
}

/**
 * Lee config.json (si existe) y aplica las variables de entorno. Con `required`
 * (un archivo pedido con --config) que no exista es un error.
 */
export function loadConfig({ file = CONFIG_FILE, env = process.env, required = false } = {}) {
  return normalizeConfig(readJsonFile(file, required), env);
}

export const USAGE = 'Uso: node daemon/index.js [--dry-run] [--config <archivo>]';

/** Argumentos de la línea de comandos del daemon. */
export function parseArgs(argv) {
  const opts = { dryRun: false, config: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--config' || a.startsWith('--config=')) {
      const v = a === '--config' ? argv[++i] : a.slice('--config='.length);
      if (!v) throw new Error('--config necesita la ruta de un archivo');
      opts.config = v;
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
