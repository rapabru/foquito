// La CLI encuentra el daemon de la app empaquetada cuando nadie eligió puerto.
//
// Todo inyectado (plataforma, env, carpetas, puerto por defecto): sin eso leería la
// carpeta de datos real y le hablaría al daemon que esté corriendo en el 7777.

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDaemon } from '../../daemon/server.js';
import { normalizeConfig } from '../../daemon/config.js';
import { run, EXIT } from '../lib/run.js';

const RUN_URL = new URL('../lib/run.js', import.meta.url).href;
const HAS_ENV_PROXY = process.allowedNodeEnvironmentFlags.has('--use-env-proxy');

let tmp;
let daemon;
let daemonPort;

before(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), 'claude-light-app-'));
  daemon = createDaemon({ config: normalizeConfig({ port: 0 }), version: 'test' });
  daemonPort = await daemon.listen(0);
});
after(async () => {
  await daemon.close();
  rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() => {
  for (const s of daemon.store.snapshot().sessions) daemon.store.removeSession(s.id);
});

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

/** Un puerto donde no escucha nadie. */
async function closedPort() {
  const server = net.createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Un servidor HTTP propio del test: `hits` junta lo que le pidieron. */
async function fakeServer(t, handler) {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    handler(req, res);
  });
  const port = await listen(server);
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { port, hits };
}

const asDaemon = (_req, res) => res.end(JSON.stringify({ ok: true, name: 'claude-light', state: 'idle', sessions: [] }));

/** Una máquina de mentira; `appConfig` es el texto del config.json de la app, o null si no hay. */
function machine(platform, appConfig) {
  const home = mkdtempSync(path.join(tmp, 'home-'));
  const appData = platform === 'win32' ? path.join(home, 'Datos', 'Roaming') : path.join(home, 'Library', 'Application Support');
  const env = platform === 'win32' ? { APPDATA: appData } : {};
  const file = path.join(appData, 'claude-light', 'config.json');
  if (appConfig !== null) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, appConfig);
  }
  return { platform, env, home, configFile: path.join(home, 'repo-config.json') };
}

async function cli(argv, options) {
  assert.ok(options.defaultPort || argv.includes('--port'), 'sin puerto inyectado le hablaría al daemon real');
  const out = [];
  const err = [];
  const code = await run(argv, { log: (m) => out.push(m), error: (m) => err.push(m), ...options });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const portConfig = (port) => JSON.stringify({ port });

/** El error de hoy para ese puerto: el que da al pedirlo con --port. */
const offlineError = async (port, m) => (await cli(['status', '--port', String(port)], m)).err;

for (const platform of ['darwin', 'win32']) {
  test(`${platform}: status, set, clear y test usan el puerto de la app y lo dicen en una línea`, async () => {
    const m = machine(platform, portConfig(daemonPort));
    const defaultPort = await closedPort();
    const notice = `Nadie contesta en el puerto ${defaultPort}: uso el de la app (${daemonPort}).`;

    const set = await cli(['set', 'waiting'], { ...m, defaultPort });
    assert.deepEqual(set, { code: EXIT.OK, out: 'Sesión manual: waiting. Estado global: waiting.', err: notice });

    const status = await cli(['status', '--json'], { ...m, defaultPort });
    assert.equal(status.code, EXIT.OK);
    assert.deepEqual(JSON.parse(status.out), daemon.store.snapshot());
    assert.equal(status.err, notice);

    const clear = await cli(['clear'], { ...m, defaultPort });
    assert.deepEqual(clear, { code: EXIT.OK, out: 'Sesión manual eliminada. Estado global: idle.', err: notice });

    const cycle = await cli(['test', '--delay', '0'], { ...m, defaultPort });
    assert.equal(cycle.code, EXIT.OK);
    assert.equal(cycle.err, notice);
  });

  test(`${platform}: si el puerto por defecto contesta, no busca la app`, async (t) => {
    const app = await fakeServer(t, asDaemon);
    const m = machine(platform, portConfig(app.port));
    const r = await cli(['status', '--json'], { ...m, defaultPort: daemonPort });
    assert.equal(r.code, EXIT.OK);
    assert.equal(r.err, '');
    assert.deepEqual(JSON.parse(r.out), daemon.store.snapshot());
    assert.deepEqual(app.hits, []);
  });

  test(`${platform}: con el puerto elegido por cualquiera de las cuatro vías, no busca la app`, async (t) => {
    const app = await fakeServer(t, asDaemon);
    const m = machine(platform, portConfig(app.port));
    const closed = await closedPort();
    const chosenFile = path.join(m.home, 'elegido.json');
    writeFileSync(chosenFile, portConfig(closed));
    const repoConfig = path.join(m.home, 'repo-con-puerto.json');
    // Con BOM, como lo deja PowerShell 5.
    writeFileSync(repoConfig, `\uFEFF${portConfig(closed)}`);
    const expected = await offlineError(closed, m);
    assert.match(expected, new RegExp(`no responde en http://127\\.0\\.0\\.1:${closed} \\(conexión rechazada\\)`));

    const ways = {
      '--port': [['status', '--port', String(closed)], {}],
      CLAUDE_LIGHT_PORT: [['status'], { env: { ...m.env, CLAUDE_LIGHT_PORT: String(closed) } }],
      CLAUDE_LIGHT_CONFIG: [['status'], { env: { ...m.env, CLAUDE_LIGHT_CONFIG: chosenFile } }],
      'port en el config.json del repo': [['status'], { configFile: repoConfig }],
    };
    for (const [way, [argv, extra]] of Object.entries(ways)) {
      const r = await cli(argv, { ...m, defaultPort: closed, ...extra });
      assert.deepEqual(r, { code: EXIT.ERROR, out: '', err: expected }, way);
    }
    assert.deepEqual(app.hits, []);
  });

  test(`${platform}: un config.json del repo sin port no cuenta como elegir puerto`, async () => {
    const m = machine(platform, portConfig(daemonPort));
    writeFileSync(m.configFile, JSON.stringify({ idlePromptIsWaiting: true }));
    const r = await cli(['status'], { ...m, defaultPort: await closedPort() });
    assert.equal(r.code, EXIT.OK, r.err);
  });

  test(`${platform}: config de la app inexistente, roto o sin un puerto que sirva: el error de siempre`, async () => {
    const defaultPort = await closedPort();
    const unused = await closedPort();
    const configs = {
      'no existe': null,
      roto: '{"port": ',
      'no es un objeto': '[]',
      'puerto inválido': '{"port": 99999}',
      'puerto que no es un número': '{"port": "hola"}',
      'puerto 0': '{"port": 0}',
      'sin puerto': '{}',
      'el mismo puerto': portConfig(defaultPort),
      'puerto donde no escucha nadie': portConfig(unused),
    };
    for (const [name, text] of Object.entries(configs)) {
      const m = machine(platform, text);
      const r = await cli(['status'], { ...m, defaultPort });
      assert.deepEqual(r, { code: EXIT.ERROR, out: '', err: await offlineError(defaultPort, m) }, name);
    }
  });

  test(`${platform}: otro programa en el puerto de la app: el error de siempre, y solo le llega GET /health`, async (t) => {
    const others = {
      html: (_req, res) => res.end('<html>hola</html>'),
      'otro JSON': (_req, res) => res.end('{"ok":true,"name":"otra-cosa"}'),
      'un 404': (_req, res) => res.writeHead(404).end('{}'),
      'una redirección': (_req, res) => res.writeHead(302, { Location: '/otra' }).end('{"ok":true,"name":"claude-light"}'),
      'un 101': (req) => req.socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n'),
      'uno que nunca termina': (_req, res) => {
        const timer = setInterval(() => res.write(' '), 100);
        res.on('close', () => clearInterval(timer));
      },
    };
    await Promise.all(
      Object.entries(others).map(async ([name, handler]) => {
        const other = await fakeServer(t, handler);
        const defaultPort = await closedPort();
        const m = machine(platform, portConfig(other.port));
        const r = await cli(['set', 'working'], { ...m, defaultPort });
        assert.deepEqual(r, { code: EXIT.ERROR, out: '', err: await offlineError(defaultPort, m) }, name);
        assert.deepEqual(other.hits, ['GET /health'], name);
      }),
    );
  });
}

test('win32 sin APPDATA: usa AppData/Roaming de la carpeta personal', async () => {
  const m = machine('win32', null);
  const dir = path.join(m.home, 'AppData', 'Roaming', 'claude-light');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'config.json'), portConfig(daemonPort));
  const r = await cli(['status'], { ...m, env: {}, defaultPort: await closedPort() });
  assert.equal(r.code, EXIT.OK, r.err);
});

test('linux: no hay app empaquetada, no busca', async (t) => {
  const app = await fakeServer(t, asDaemon);
  const m = { ...machine('darwin', portConfig(app.port)), platform: 'linux' };
  const defaultPort = await closedPort();
  const r = await cli(['status'], { ...m, defaultPort });
  assert.deepEqual(r, { code: EXIT.ERROR, out: '', err: await offlineError(defaultPort, m) });
  assert.deepEqual(app.hits, []);
});

test('el puerto por defecto acepta la conexión pero no contesta, o contesta otra cosa: no busca la app', async (t) => {
  const app = await fakeServer(t, asDaemon);
  const m = machine('darwin', portConfig(app.port));
  const mute = await fakeServer(t, () => {});
  const html = await fakeServer(t, (_req, res) => res.end('<html>hola</html>'));
  const [timedOut, other] = await Promise.all([
    cli(['status'], { ...m, defaultPort: mute.port }),
    cli(['status'], { ...m, defaultPort: html.port }),
  ]);
  assert.equal(timedOut.code, EXIT.ERROR);
  assert.match(timedOut.err, /tiempo de espera agotado/);
  assert.equal(other.code, EXIT.ERROR);
  assert.match(other.err, /no parece el daemon de claude-light/);
  assert.deepEqual(app.hits, []);
});

test('Ctrl+C mientras comprueba el puerto de la app: sale con 130 sin esperar', async (t) => {
  const controller = new AbortController();
  let asked;
  const mute = await fakeServer(t, () => {
    asked = Date.now();
    controller.abort();
  });
  const m = machine('darwin', portConfig(mute.port));
  const r = await cli(['status'], { ...m, defaultPort: await closedPort(), signal: controller.signal });
  assert.deepEqual(r, { code: EXIT.INTERRUPTED, out: '', err: 'Interrumpido.' });
  assert.ok(Date.now() - asked < 1000, 'no esperó el tope de la consulta');
});

test('con el proxy de Node activado, la búsqueda no sale por el proxy', { skip: !HAS_ENV_PROXY }, async (t) => {
  const proxy = await fakeServer(t, (_req, res) => res.end('{}'));
  const m = machine('darwin', portConfig(daemonPort));
  const options = JSON.stringify({ ...m, defaultPort: await closedPort() });
  const own = Object.entries(process.env).filter(([k]) => !/^((http|https|all|no)_proxy|node_use_env_proxy|claude_light_.*)$/i.test(k));
  const env = { ...Object.fromEntries(own), NODE_NO_WARNINGS: '1', NODE_USE_ENV_PROXY: '1', HTTP_PROXY: `http://127.0.0.1:${proxy.port}` };
  const source = `import { run } from ${JSON.stringify(RUN_URL)};
    process.exitCode = await run(['status', '--json'], { ...${options}, error: () => {} });`;
  const out = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', source], { env, timeout: 10_000 });
    let text = '';
    child.stdout.on('data', (c) => (text += c));
    child.on('close', () => resolve(text));
  });
  assert.deepEqual(JSON.parse(out), daemon.store.snapshot());
  assert.deepEqual(proxy.hits, []);
});
