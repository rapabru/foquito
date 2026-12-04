// De punta a punta: el daemon de verdad (node daemon/index.js) con --log-file.
// Comprueba que escribe y rota el archivo, que un config.json roto queda anotado
// y que un error no atrapado se anota con su stack y sale con código 1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitUntil } from '../../scripts/fake-hardware.js';

const IS_WINDOWS = process.platform === 'win32';
const INDEX = fileURLToPath(new URL('../index.js', import.meta.url));

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-e2e-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

function startDaemon(t, { dir, config, args = [], nodeArgs = [] }) {
  const file = path.join(dir, 'config.json');
  writeFileSync(file, typeof config === 'string' ? config : JSON.stringify(config));
  const child = spawn(process.execPath, [...nodeArgs, INDEX, '--config', file, ...args], {
    env: { ...process.env, CLAUDE_LIGHT_PORT: '0', CLAUDE_LIGHT_CONFIG: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const d = { child, out: '', exited: null };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (c) => (d.out += c));
  child.stderr.on('data', (c) => (d.out += c));
  d.exit = new Promise((resolve) => child.on('exit', (code, signal) => resolve((d.exited = { code, signal }))));
  t.after(() => {
    if (!d.exited) child.kill('SIGKILL');
  });
  return d;
}

function post(port, p) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: p }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

test('--log-file: escribe en el archivo, no en la consola, y rota por tamaño', async (t) => {
  const dir = tempDir(t);
  const logDir = path.join(dir, 'registros', 'nuevos');
  const logFile = path.join(logDir, 'daemon.log');
  // logFile del config.json pierde contra --log-file.
  const ignored = path.join(dir, 'ignorado.log');
  const d = startDaemon(t, { dir, config: { logFile: ignored, logMaxBytes: 300, logFiles: 2 }, args: ['--log-file', logFile] });

  const m = await waitUntil(() => /escuchando en http:\/\/127\.0\.0\.1:(\d+)/.exec(read(logFile)), 5000, 'arranque en el log');
  const port = Number(m[1]);
  for (let i = 0; i < 12; i++) {
    const s = i % 2 === 0 ? 'working' : 'waiting';
    assert.equal(await post(port, `/state/${s}?session_id=e2e-log&cwd=/tmp/demo`), 200);
  }
  await waitUntil(() => existsSync(`${logFile}.2`), 3000, 'dos rotaciones');

  assert.deepEqual(readdirSync(logDir).sort(), ['daemon.log', 'daemon.log.1', 'daemon.log.2']);
  const all = [`${logFile}.2`, `${logFile}.1`, logFile].map(read).join('');
  for (const line of all.split('\n').filter(Boolean)) {
    assert.match(line, /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] /, `línea entera: ${JSON.stringify(line)}`);
  }
  assert.match(all, /estado global: waiting/);
  assert.equal(d.out, '');
  assert.ok(!existsSync(ignored));

  d.child.kill('SIGTERM');
  const { code } = await d.exit;
  if (!IS_WINDOWS) {
    assert.equal(code, 0);
    assert.match(read(logFile), /SIGTERM: cerrando\n$/);
  }
});

test('logFile en config.json: relativo a la carpeta del config', async (t) => {
  const dir = tempDir(t);
  const d = startDaemon(t, { dir, config: { logFile: path.join('logs', 'd.log') } });
  await waitUntil(() => read(path.join(dir, 'logs', 'd.log')).includes('escuchando en'), 5000, 'arranque en el log');
  d.child.kill('SIGKILL');
  await d.exit;
});

test('config.json roto con --log-file: el error queda en el archivo y sale con 1', async (t) => {
  const dir = tempDir(t);
  const logFile = path.join(dir, 'daemon.log');
  const d = startDaemon(t, { dir, config: '{ roto', args: ['--log-file', logFile] });
  const { code } = await d.exit;
  assert.equal(code, 1);
  assert.match(read(logFile), /error: .*config\.json no es válido/);
});

/** Precarga que provoca una falla cuando el daemon ya instaló sus manejadores. */
function crashPreload(dir, body) {
  const file = path.join(dir, 'provocar-falla.mjs');
  writeFileSync(
    file,
    [
      'const t = setInterval(() => {',
      "  if (process.listenerCount('uncaughtException') === 0) return;",
      '  clearInterval(t);',
      `  setTimeout(() => { ${body} }, 200);`,
      '}, 5);',
      '',
    ].join('\n'),
  );
  return ['--import', pathToFileURL(file).href];
}

for (const [what, body, kind, msg] of [
  ['error no atrapado', "throw new Error('falla provocada por el test');", 'error no atrapado', 'falla provocada por el test'],
  ['promesa rechazada', "Promise.reject(new Error('rechazo provocado por el test'));", 'promesa rechazada sin manejar', 'rechazo provocado por el test'],
]) {
  test(`${what}: queda en el log con su stack y el proceso sale con 1`, async (t) => {
    const dir = tempDir(t);
    const logFile = path.join(dir, 'daemon.log');
    const d = startDaemon(t, {
      dir,
      config: { adapters: [{ type: 'wled', name: 'tira', host: '127.0.0.1', port: 9 }] },
      args: ['--log-file', logFile, '--dry-run'],
      nodeArgs: crashPreload(dir, body),
    });
    const { code } = await d.exit;
    assert.equal(code, 1);
    const text = read(logFile);
    assert.match(text, new RegExp(`error: ${kind}: Error: ${msg}\\n\\s+at `));
  });
}

test('error no atrapado sin --log-file: sale por stderr con el stack', async (t) => {
  const dir = tempDir(t);
  const d = startDaemon(t, { dir, config: {}, nodeArgs: crashPreload(dir, "throw new Error('falla en consola');") });
  const { code } = await d.exit;
  assert.equal(code, 1);
  assert.match(d.out, /error: error no atrapado: Error: falla en consola\n\s+at /);
});
