import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startDaemon } from '../run.js';
import { loadConfig, normalizeConfig } from '../config.js';
import { createLogger } from '../log.js';

const PROCESS_EVENTS = ['uncaughtException', 'unhandledRejection', 'SIGINT', 'SIGTERM'];
const processListeners = () => PROCESS_EVENTS.map((e) => process.listenerCount(e));

const openResources = () =>
  process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap' || r === 'Timeout').length;

// En Windows, Node tarda más en soltar un servidor ya cerrado. Se espera con setImmediate
// porque un setTimeout contaría como recurso abierto.
async function assertReleased(expected) {
  const deadline = Date.now() + 2000;
  while (openResources() !== expected && Date.now() < deadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(openResources(), expected);
}
const silent = { log() {}, warn() {}, error() {} };

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-run-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function getHealth(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
  });
}

function occupy(port = 0) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

const free = (server) => new Promise((resolve) => server.close(resolve));

test('startDaemon: arranca y cierra dos veces en el mismo proceso, y close() deja el puerto libre', async () => {
  const before = processListeners();
  const resources = openResources();
  const config = normalizeConfig({ port: 0, adapters: [{ type: 'wled', host: '127.0.0.1' }] });
  let port = 0;
  for (let round = 0; round < 2; round++) {
    // La segunda vuelta usa el puerto que dejó la primera.
    const daemon = await startDaemon({ config: { ...config, port }, dryRun: true, logger: silent });
    port = daemon.port;
    assert.ok(port > 0);
    assert.equal(await getHealth(port), 200);
    daemon.store.setSessionState('s', 'working');
    assert.deepEqual(processListeners(), before);
    const closing = daemon.close();
    assert.equal(daemon.close(), closing);
    await closing;
    assert.equal(daemon.store.listenerCount('change'), 0);
    await free(await occupy(port));
  }
  await assertReleased(resources);
});

test('startDaemon: el puerto ocupado llega como error EADDRINUSE y no queda nada abierto', async (t) => {
  const busy = await occupy();
  t.after(() => busy.close());
  const resources = openResources();
  const config = normalizeConfig({ port: busy.address().port });
  await assert.rejects(startDaemon({ config, logger: silent }), { code: 'EADDRINUSE', syscall: 'listen' });
  await assertReleased(resources);
});

test('startDaemon: si falla algo después de escuchar, libera el puerto', async () => {
  const probe = await occupy();
  const { port } = probe.address();
  await free(probe);
  const logger = {
    ...silent,
    log() {
      throw new Error('log roto');
    },
  };
  await assert.rejects(startDaemon({ config: normalizeConfig({ port }), logger }), /log roto/);
  await free(await occupy(port));
});

test('carpeta de datos: sin config.json ni logs/, el log va a logs/daemon.log', async (t) => {
  const dir = tempDir(t);
  const env = { CLAUDE_LIGHT_PORT: '0' };
  const file = path.join(dir, 'logs', 'daemon.log');
  const config = loadConfig({ dataDir: dir, env });
  assert.equal(config.logFile, file);

  const daemon = await startDaemon({ config, configFile: path.join(dir, 'config.json') });
  await daemon.close();
  const text = readFileSync(file, 'utf8');
  assert.match(text, /escuchando en http:\/\/127\.0\.0\.1:\d+/);
  assert.match(text, /configuración: .*config\.json/);
});

test('startDaemon: logFile gana a config.logFile', async (t) => {
  const dir = tempDir(t);
  const config = normalizeConfig({ port: 0, logFile: path.join(dir, 'config.log') });
  const daemon = await startDaemon({ config, logFile: path.join(dir, 'pedido.log') });
  await daemon.close();
  assert.match(readFileSync(path.join(dir, 'pedido.log'), 'utf8'), /escuchando en/);
  assert.ok(!existsSync(path.join(dir, 'config.log')));
});

test('startDaemon: un logger ajeno no se cierra con close()', async (t) => {
  const file = path.join(tempDir(t), 'daemon.log');
  const logger = createLogger({ file });
  const daemon = await startDaemon({ config: normalizeConfig({ port: 0 }), logger });
  await daemon.close();
  logger.log('después de cerrar el daemon');
  logger.close();
  assert.match(readFileSync(file, 'utf8'), /después de cerrar el daemon/);
});

test('startDaemon: onFatal recibe un error del servidor posterior al arranque', async (t) => {
  const createServer = http.createServer.bind(http);
  let server;
  const spy = mock.method(http, 'createServer', (...args) => (server = createServer(...args)));
  t.after(() => spy.mock.restore());

  const seen = [];
  const daemon = await startDaemon({
    config: normalizeConfig({ port: 0 }),
    logger: silent,
    onFatal: (err) => seen.push(err.message),
  });
  server.emit('error', new Error('falla del servidor'));
  await daemon.close();
  assert.deepEqual(seen, ['falla del servidor']);
});
