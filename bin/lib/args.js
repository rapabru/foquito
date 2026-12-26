// Argumentos de la CLI `claude-light` (lógica pura, sin E/S).

import { STATES } from '../../daemon/state.js';

export const COMMANDS = Object.freeze(['status', 'set', 'clear', 'test']);
export const DEFAULT_DELAY_MS = 2000;

export const USAGE = `Uso: claude-light <comando> [opciones]

Comandos:
  status              muestra el estado global y las sesiones
  set <estado>        fija un estado a mano (${STATES.join(', ')})
  clear               quita la sesión que dejó set (o la de --session-id, o todas con --all)
  test                recorre idle → working → waiting → done con una sesión de prueba

Opciones:
  --port <n>          puerto del daemon (por defecto el de config.json o CLAUDE_LIGHT_PORT;
                      si no elegiste ninguno y el 7777 no contesta, prueba el de la app)
  --json              status, set y clear: imprime el JSON del daemon tal cual
  --project <nombre>  status: solo las sesiones de ese proyecto
  --session-id <id>   set y clear: sesión que cambia o se quita (por defecto "manual")
  --all               clear: quita todas las sesiones (las de Claude Code vuelven
                      con su próximo evento)
  --cwd <ruta>        set: carpeta del proyecto; se muestra su última carpeta
  --delay <ms>        test: tiempo en cada estado (por defecto ${DEFAULT_DELAY_MS})
  -h, --help          muestra esta ayuda
  -v, --version       muestra la versión`;

/** Error de uso: la CLI lo informa y sale con código 2. */
export class UsageError extends Error {}

// Opción → clave en el resultado y si lleva valor.
const OPTIONS = {
  '--port': { key: 'port', value: true },
  '--json': { key: 'json' },
  '--project': { key: 'project', value: true },
  '--session-id': { key: 'sessionId', value: true },
  '--cwd': { key: 'cwd', value: true },
  '--delay': { key: 'delay', value: true },
  '--all': { key: 'all' },
  '--help': { key: 'help' },
  '-h': { key: 'help' },
  '--version': { key: 'version' },
  '-v': { key: 'version' },
};

// Opciones que acepta cada comando (además de --port, --help y --version).
const ALLOWED = {
  status: ['json', 'project'],
  set: ['json', 'sessionId', 'cwd'],
  clear: ['json', 'sessionId', 'all'],
  test: ['delay'],
};

function toInt(raw, flag, min, max) {
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new UsageError(`${flag} necesita un número entero entre ${min} y ${max}`);
  }
  return n;
}

/**
 * Devuelve { command, state, port, json, project, sessionId, cwd, delay, all, help, version }.
 * Lanza UsageError si algo no cuadra (salvo con --help o --version, que ganan).
 */
export function parseArgs(argv) {
  const opts = {
    command: null,
    state: null,
    port: undefined,
    json: false,
    project: undefined,
    sessionId: undefined,
    cwd: undefined,
    delay: DEFAULT_DELAY_MS,
    all: false,
    help: false,
    version: false,
  };
  const given = new Map(); // clave → texto de la opción, para los mensajes
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-') || a === '-') {
      positional.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    const flag = a.startsWith('--') && eq !== -1 ? a.slice(0, eq) : a;
    const spec = OPTIONS[flag];
    if (!spec) throw new UsageError(`opción desconocida: ${flag}`);
    let value = true;
    if (spec.value) {
      value = eq !== -1 && flag !== a ? a.slice(eq + 1) : argv[++i];
      if (value === undefined || value === '') throw new UsageError(`${flag} necesita un valor`);
    } else if (flag !== a) {
      throw new UsageError(`${flag} no lleva valor`);
    }
    opts[spec.key] = value;
    given.set(spec.key, flag);
  }

  if (opts.help || opts.version) return opts;

  const [command, ...rest] = positional;
  if (!command) throw new UsageError('falta el comando (status, set, clear o test)');
  if (!COMMANDS.includes(command)) throw new UsageError(`comando desconocido: ${command}`);
  opts.command = command;

  for (const [key, flag] of given) {
    if (key !== 'port' && !ALLOWED[command].includes(key)) {
      throw new UsageError(`${flag} no se usa con ${command}`);
    }
  }

  if (command === 'set') {
    if (rest.length === 0) throw new UsageError(`set necesita un estado (${STATES.join(', ')})`);
    if (rest.length > 1) throw new UsageError(`sobra un argumento: ${rest[1]}`);
    if (!STATES.includes(rest[0])) {
      throw new UsageError(`estado inválido: ${rest[0]} (válidos: ${STATES.join(', ')})`);
    }
    opts.state = rest[0];
  } else if (rest.length > 0) {
    throw new UsageError(`sobra un argumento: ${rest[0]}`);
  }

  if (opts.all && opts.sessionId !== undefined) {
    throw new UsageError('--all y --session-id no van juntos');
  }

  if (opts.port !== undefined) opts.port = toInt(opts.port, '--port', 1, 65535);
  if (given.has('delay')) opts.delay = toInt(opts.delay, '--delay', 0, 600_000);
  if (opts.project !== undefined) {
    opts.project = opts.project.trim();
    if (opts.project === '') throw new UsageError('--project necesita un nombre');
  }
  return opts;
}
