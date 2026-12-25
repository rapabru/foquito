// Comandos de la CLI `claude-light`: status, set, clear y test.
//
// Códigos de salida: 0 bien, 1 el daemon no responde o falla, 2 error de uso,
// 130 interrumpido (Ctrl+C).

import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { loadConfig, readVersion, resolveConfigFile, CONFIG_FILE, DEFAULTS } from '../../daemon/config.js';
import { parseArgs, UsageError, USAGE } from './args.js';
import { recoverNpmArgs } from '../../installer/npm-args.js';
import { formatStatus } from './format.js';
import { getState, setState, endSession, isAbort, DaemonUnreachableError } from './client.js';
import { findAppPort, refusesConnection } from './app-port.js';

export const TEST_SESSION_ID = 'cli-test';
// Sin separadores, para que el nombre mostrado sea el mismo en todas las plataformas.
export const TEST_CWD = 'claude-light-test';
export const TEST_STEPS = Object.freeze(['idle', 'working', 'waiting', 'done']);

export const EXIT = Object.freeze({ OK: 0, ERROR: 1, USAGE: 2, INTERRUPTED: 130 });

function hasPort(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).port !== undefined;
  } catch {
    return false; // no existe: si estuviera roto, loadConfig ya habría fallado
  }
}

/**
 * Puerto: --port, si no el del daemon (config.json o CLAUDE_LIGHT_CONFIG, y CLAUDE_LIGHT_PORT).
 * Devuelve { port, chosen }; `chosen` es false si nadie lo eligió y es el de defecto.
 */
export function resolvePort(opts, env, { configFile = CONFIG_FILE, defaultPort = DEFAULTS.port } = {}) {
  if (opts.port !== undefined) return { port: opts.port, chosen: true };
  const file = env.CLAUDE_LIGHT_CONFIG ? resolveConfigFile({}, env) : configFile;
  const { port } = loadConfig({ file, env, required: file !== configFile });
  const chosen = Boolean(env.CLAUDE_LIGHT_CONFIG || env.CLAUDE_LIGHT_PORT) || hasPort(file);
  return { port: chosen ? port : defaultPort, chosen };
}

function seconds(ms) {
  return `${(ms / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} s`;
}

async function cmdStatus(port, opts, { log, signal, now }) {
  const snap = await getState(port, { project: opts.project, signal });
  log(opts.json ? JSON.stringify(snap, null, 2) : formatStatus(snap, now()));
  return EXIT.OK;
}

async function cmdSet(port, opts, { log, signal }) {
  const snap = await setState(port, opts.state, { sessionId: opts.sessionId, cwd: opts.cwd, signal });
  if (opts.json) {
    log(JSON.stringify(snap, null, 2));
  } else {
    log(`Sesión ${opts.sessionId || 'manual'}: ${opts.state}. Estado global: ${snap.state}.`);
  }
  return EXIT.OK;
}

/** «1 sesión eliminada», «3 sesiones eliminadas». */
const removedText = (n) => (n === 1 ? '1 sesión eliminada' : `${n} sesiones eliminadas`);

/**
 * Quita la sesión `manual` (la que deja `set`), la de `--session-id` o, con `--all`,
 * todas, como lo haría su `SessionEnd`. Si no hay nada que quitar, lo dice y sale bien.
 */
async function cmdClear(port, opts, { log, signal }) {
  const before = await getState(port, { signal });
  const id = opts.sessionId || 'manual';
  const targets = opts.all ? before.sessions.map((s) => s.id) : before.sessions.some((s) => s.id === id) ? [id] : [];
  for (const sid of targets) await endSession(port, sid, { signal });
  const after = targets.length ? await getState(port, { signal }) : before;
  if (opts.json) {
    log(JSON.stringify(after, null, 2));
  } else if (targets.length === 0) {
    log(opts.all ? `No hay sesiones. Estado global: ${after.state}.` : `No hay una sesión ${id}. Estado global: ${after.state}.`);
  } else {
    const what = opts.all ? removedText(targets.length) : `Sesión ${id} eliminada`;
    log(`${what}. Estado global: ${after.state}.`);
  }
  return EXIT.OK;
}

/**
 * Recorre TEST_STEPS con la sesión TEST_SESSION_ID y al final la elimina (como un
 * `SessionEnd`), también si falla algo o si se interrumpe con `signal`.
 */
export async function runTest(port, { delayMs, log, error = log, signal, sleep = delay } = {}) {
  const before = await getState(port, { signal });
  const others = before.sessions.filter((s) => s.id !== TEST_SESSION_ID && s.state !== 'idle');
  if (others.length) {
    log(
      `Aviso: hay sesiones activas (${others.map((s) => `${s.project || s.id}: ${s.state}`).join(', ')}). ` +
        'El estado global muestra el de mayor prioridad, así que algunos pasos pueden no verse.',
    );
  }
  log(`Prueba con la sesión "${TEST_SESSION_ID}" (${seconds(delayMs)} por estado):`);
  let failure;
  try {
    for (const state of TEST_STEPS) {
      const snap = await setState(port, state, { sessionId: TEST_SESSION_ID, cwd: TEST_CWD, signal });
      log(`  ${state.padEnd(8)} estado global: ${snap.state}`);
      await sleep(delayMs, undefined, { signal });
    }
  } catch (err) {
    failure = err;
    throw err;
  } finally {
    // Sin `signal`: la limpieza tiene que salir aunque ya se haya interrumpido.
    let cleaned = false;
    try {
      await endSession(port, TEST_SESSION_ID);
      cleaned = true;
    } catch (err) {
      error(
        `Aviso: no se pudo quitar la sesión de prueba (${err.message}). ` +
          'El daemon la borra solo tras 30 min sin eventos (sessionTimeoutMs).',
      );
    }
    if (isAbort(failure)) {
      error(cleaned ? 'Interrumpido: sesión de prueba eliminada.' : 'Interrumpido.');
      failure.reported = true;
    }
  }
  const after = await getState(port);
  log(`Listo: sesión de prueba eliminada. Estado global: ${after.state}.`);
  return EXIT.OK;
}

/**
 * Ejecuta la CLI y devuelve el código de salida.
 * `signal` (AbortSignal) interrumpe lo que esté en curso, como Ctrl+C.
 * `platform`, `home`, `configFile` y `defaultPort` se inyectan en los tests.
 */
export async function run(
  argv,
  { log = console.log, error = console.error, env = process.env, signal, now = Date.now, platform, home, configFile, defaultPort } = {},
) {
  let opts;
  try {
    let npm;
    try {
      npm = recoverNpmArgs(argv, env, { flags: ['json', 'all'], values: ['port', 'project', 'session-id', 'cwd', 'delay'] });
    } catch (err) {
      throw new UsageError(err.message);
    }
    for (const note of npm.notes) error(note);
    opts = parseArgs(npm.argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    error(`claude-light: ${err.message}\nUsá \`claude-light --help\` para ver los comandos y las opciones.`);
    return EXIT.USAGE;
  }
  if (opts.help) {
    log(USAGE);
    return EXIT.OK;
  }
  if (opts.version) {
    log(`claude-light ${readVersion()}`);
    return EXIT.OK;
  }

  let port;
  let chosen;
  try {
    ({ port, chosen } = resolvePort(opts, env, { configFile, defaultPort }));
  } catch (err) {
    error(`claude-light: ${err.message}`);
    return EXIT.ERROR;
  }

  try {
    // Antes del comando y no al fallar: un daemon que se cae a mitad de `test` o
    // `clear` no debe hacer que se repita contra la app.
    if (!chosen && (await refusesConnection(port, { signal }))) {
      const appPort = await findAppPort({ defaultPort: port, platform, env, home, signal });
      if (appPort !== null) {
        error(`Nadie contesta en el puerto ${port}: uso el de la app (${appPort}).`);
        port = appPort;
      }
    }
    if (opts.command === 'status') return await cmdStatus(port, opts, { log, signal, now });
    if (opts.command === 'set') return await cmdSet(port, opts, { log, signal });
    if (opts.command === 'clear') return await cmdClear(port, opts, { log, signal });
    return await runTest(port, { delayMs: opts.delay, log, error, signal });
  } catch (err) {
    if (isAbort(err)) {
      if (!err.reported) error('Interrumpido.');
      return EXIT.INTERRUPTED;
    }
    if (err instanceof DaemonUnreachableError) {
      error(`claude-light: ${err.message}. ¿Está corriendo? Inicialo con \`npm start\`.`);
      return EXIT.ERROR;
    }
    error(`claude-light: ${err.message}`);
    return EXIT.ERROR;
  }
}
