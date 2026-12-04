import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, UsageError, DEFAULT_DELAY_MS } from '../lib/args.js';

const fails = (argv, re) => assert.throws(() => parseArgs(argv), (err) => err instanceof UsageError && re.test(err.message));

test('status con sus opciones', () => {
  const o = parseArgs(['status', '--json', '--project', 'mi-app', '--port', '7790']);
  assert.equal(o.command, 'status');
  assert.equal(o.json, true);
  assert.equal(o.project, 'mi-app');
  assert.equal(o.port, 7790);
});

test('acepta --opción=valor', () => {
  const o = parseArgs(['status', '--project=mi app', '--port=8000']);
  assert.equal(o.project, 'mi app');
  assert.equal(o.port, 8000);
});

test('set exige un estado válido', () => {
  const o = parseArgs(['set', 'waiting', '--session-id', 'abc', '--cwd', 'x']);
  assert.deepEqual([o.command, o.state, o.sessionId, o.cwd], ['set', 'waiting', 'abc', 'x']);
  for (const s of ['idle', 'working', 'waiting', 'done']) assert.equal(parseArgs(['set', s]).state, s);
  fails(['set'], /necesita un estado/);
  fails(['set', 'verde'], /estado inválido: verde/);
  fails(['set', 'Working'], /estado inválido/);
  fails(['set', 'idle', 'done'], /sobra un argumento/);
});

test('test usa 2000 ms por defecto y acepta --delay', () => {
  assert.equal(parseArgs(['test']).delay, DEFAULT_DELAY_MS);
  assert.equal(DEFAULT_DELAY_MS, 2000);
  assert.equal(parseArgs(['test', '--delay', '0']).delay, 0);
  assert.equal(parseArgs(['test', '--delay', '350']).delay, 350);
  fails(['test', '--delay', 'rápido'], /--delay necesita un número/);
  fails(['test', '--delay', '-5'], /--delay necesita un valor|--delay necesita un número/);
  fails(['test', '--delay', '1.5'], /--delay necesita un número/);
});

test('clear: sesión manual por defecto, --session-id o --all, pero no los dos', () => {
  const o = parseArgs(['clear']);
  assert.deepEqual([o.command, o.sessionId, o.all, o.json], ['clear', undefined, false, false]);
  assert.equal(parseArgs(['clear', '--session-id', 'mia']).sessionId, 'mia');
  assert.equal(parseArgs(['clear', '--all', '--json']).all, true);
  fails(['clear', '--all', '--session-id', 'x'], /--all y --session-id no van juntos/);
  fails(['clear', 'manual'], /sobra un argumento: manual/);
  fails(['clear', '--cwd', 'x'], /--cwd no se usa con clear/);
  fails(['status', '--all'], /--all no se usa con status/);
});

test('--port fuera de rango o no numérico', () => {
  fails(['status', '--port', '0'], /--port necesita un número entero entre 1 y 65535/);
  fails(['status', '--port', '70000'], /--port/);
  fails(['status', '--port', 'abc'], /--port/);
  fails(['status', '--port'], /--port necesita un valor/);
});

test('opciones que no corresponden al comando', () => {
  fails(['status', '--delay', '10'], /--delay no se usa con status/);
  fails(['test', '--json'], /--json no se usa con test/);
  fails(['set', 'idle', '--project', 'x'], /--project no se usa con set/);
});

test('comando faltante, desconocido u opción desconocida', () => {
  fails([], /falta el comando/);
  fails(['encender'], /comando desconocido: encender/);
  fails(['status', '--color'], /opción desconocida: --color/);
  fails(['status', '--json=si'], /--json no lleva valor/);
  fails(['status', 'extra'], /sobra un argumento/);
  fails(['status', '--project', '  '], /--project necesita un nombre/);
});

test('--help y --version ganan sobre lo demás', () => {
  assert.equal(parseArgs(['--help']).help, true);
  assert.equal(parseArgs(['-h']).help, true);
  assert.equal(parseArgs(['set', '--help']).help, true);
  assert.equal(parseArgs(['set', 'verde', '-h']).help, true);
  assert.equal(parseArgs(['--version']).version, true);
  assert.equal(parseArgs(['-v']).version, true);
});
