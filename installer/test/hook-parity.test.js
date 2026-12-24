// El hook tiene dos implementaciones: claude-light-hook.mjs (repo) y hook/ en Go
// (app empaquetada). Los mismos casos corren contra las dos para que no se separen.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { HOOK_SCRIPT } from '../settings-hooks.js';
import { createDaemon } from '../../daemon/server.js';
import { normalizeConfig } from '../../daemon/config.js';

const HOOK_DIR = fileURLToPath(new URL('../../hook/', import.meta.url));
const EVENT = '{"session_id":"p1","hook_event_name":"Stop"}';
const HEALTH = '{"ok":true,"name":"claude-light","version":"0.4.0","pid":1,"uptimeSec":0}';

// Dentro de hook/, `go version` también falla si Go es más viejo que el de go.mod
// y no puede bajar el que pide.
const go = spawnSync('go', ['version'], { cwd: HOOK_DIR, encoding: 'utf8' });
const skip =
  go.error?.code === 'ENOENT'
    ? 'no hay go en el PATH: no se puede compilar hook/'
    : go.status !== 0 && `go no sirve para compilar hook/: ${go.stderr || go.error}`;

let tmp;
let exe;
let server;
let port;
let requests = [];

before(async () => {
  if (skip) return;
  tmp = mkdtempSync(path.join(os.tmpdir(), 'claude-light-hook-'));
  exe = path.join(tmp, process.platform === 'win32' ? 'claude-light-hook.exe' : 'claude-light-hook');
  const build = spawnSync('go', ['build', '-o', exe, '.'], { cwd: HOOK_DIR, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);

  server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    requests.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    res.end(req.url === '/health' ? HEALTH : '{"ok":true}');
  });
  port = await listen(server);
});
after(() => {
  server?.close();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

function listen(s) {
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(s.address().port)));
}

/** Un puerto libre en el que no escucha nadie. */
async function freePort() {
  const s = net.createServer();
  const p = await listen(s);
  await new Promise((r) => s.close(r));
  return p;
}

/** Un servidor TCP que contesta a mano. `received` junta lo que llega por cada conexión. */
async function rawServer(answer) {
  const sockets = [];
  const received = [];
  const s = net.createServer((socket) => {
    const i = sockets.push(socket) - 1;
    received.push('');
    socket.on('error', () => {});
    socket.on('data', (c) => {
      const first = received[i] === '';
      received[i] += c.toString('latin1');
      if (first) answer(socket, received[i]);
    });
  });
  return {
    port: await listen(s),
    received,
    sockets,
    close() {
      sockets.forEach((socket) => socket.destroy());
      s.close();
    },
  };
}

function reply(body, { status = '200 OK', length = Buffer.byteLength(body) } = {}) {
  return `HTTP/1.1 ${status}\r\nContent-Type: application/json\r\nContent-Length: ${length}\r\n\r\n${body}`;
}

const isHealth = (text) => text.startsWith('GET /health ');

// envPort va siempre: sin un puerto válido el hook caería en el 7777, donde puede
// haber un daemon de verdad.
function runHook([command, ...first], { input, args = [], envPort, env = process.env }) {
  assert.ok(envPort > 0);
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, [...first, ...args], {
      env: { ...env, CLAUDE_LIGHT_PORT: String(envPort) },
    });
    let output = '';
    child.stdout.on('data', (c) => (output += c));
    child.stderr.on('data', (c) => (output += c));
    child.on('close', (code) => resolve({ code, output, ms: Date.now() - started }));
    if (input !== undefined) child.stdin.end(input);
  });
}

function assertSilent(r) {
  assert.deepEqual([r.code, r.output], [0, '']);
}

// Un caso por cada respuesta que no es la de claude-light.
const FOREIGN = [
  ['no es JSON', (s) => s.write(reply('<h1>claude-light</h1>'))],
  ['JSON que no es un objeto', (s) => s.write(reply('null'))],
  ['otro name', (s) => s.write(reply('{"ok":true,"name":"otro"}'))],
  ['la clave es Name', (s) => s.write(reply('{"Name":"claude-light"}'))],
  ['estado 404', (s) => s.write(reply(HEALTH, { status: '404 Not Found' }))],
  ['estado 201', (s) => s.write(reply(HEALTH, { status: '201 Created' }))],
  ['no es HTTP', (s) => s.write('SSH-2.0-OpenSSH_9.0\r\n')],
  ['cuerpo enorme', (s) => s.write(reply(HEALTH + ' '.repeat(1_000_000)))],
  ['cuerpo sin fin y sin Content-Length', (s) => {
    s.write(`HTTP/1.1 200 OK\r\n\r\n${HEALTH}`);
    flood(s, ' '.repeat(65_536));
  }],
  ['cabeceras sin fin', (s) => {
    s.write('HTTP/1.1 200 OK\r\n');
    flood(s, 'X-Relleno: x\r\n'.repeat(4096));
  }],
  ['corta sin contestar', (s) => s.destroy()],
  ['corta a mitad de la respuesta', (s) => s.end(reply(HEALTH, { length: 500 }))],
  ['no contesta', () => {}],
];

/** Escribe `chunk` una y otra vez, al ritmo que el otro lado lo lee, hasta que corte. */
function flood(socket, chunk) {
  const more = () => {
    while (!socket.destroyed && socket.write(chunk));
  };
  socket.on('drain', more);
  more();
}

// Desde Node 22.21 y 24.5, con estas variables también sale por el proxy lo que va a 127.0.0.1.
const HAS_ENV_PROXY = process.allowedNodeEnvironmentFlags.has('--use-env-proxy');
const PROXY_SETUPS = [
  ['NODE_USE_ENV_PROXY y HTTP_PROXY', (url) => ({ NODE_USE_ENV_PROXY: '1', HTTP_PROXY: url })],
  ['NODE_USE_ENV_PROXY y http_proxy', (url) => ({ NODE_USE_ENV_PROXY: '1', http_proxy: url })],
  // Un Node sin la opción no arranca si la encuentra en NODE_OPTIONS.
  ...(HAS_ENV_PROXY
    ? [['--use-env-proxy en NODE_OPTIONS', (url) => ({ NODE_OPTIONS: '--use-env-proxy', HTTP_PROXY: url })]]
    : []),
];

/** El entorno de la máquina sin su configuración de proxy (un NO_PROXY taparía el caso), más `vars`. */
function envWithProxy(vars) {
  const own = Object.entries(process.env).filter(([k]) => !/^((http|https|all|no)_proxy|node_use_env_proxy)$/i.test(k));
  // Node 22 avisa por stderr que su proxy es experimental.
  return { ...Object.fromEntries(own), NODE_NO_WARNINGS: '1', ...vars };
}

/** Un proxy falso: `received` junta lo que le llegue. */
const fakeProxy = () => rawServer((s) => s.end(reply('{}')));

// Sin esto, los casos del proxy pasarían también si el proxy falso estuviera mal armado.
for (const [setup, vars] of HAS_ENV_PROXY ? PROXY_SETUPS : []) {
  test(`control: con ${setup}, un pedido común de node sale por el proxy`, async () => {
    const proxy = await fakeProxy();
    try {
      const env = envWithProxy(vars(`http://127.0.0.1:${proxy.port}`));
      const target = await freePort();
      const script = `require('node:http').get('http://127.0.0.1:${target}/control', (r) => r.resume())`;
      assertSilent(await runHook([process.execPath, '-e', script], { envPort: target, env }));
      assert.equal(proxy.received.length, 1);
      assert.ok(proxy.received[0].startsWith(`GET http://127.0.0.1:${target}/control `));
    } finally {
      proxy.close();
    }
  });
}

const IMPLEMENTATIONS = [
  ['node', () => [process.execPath, HOOK_SCRIPT]],
  ['go', () => [exe]],
];

for (const [name, command] of IMPLEMENTATIONS) {
  test(`${name}: el evento llega con el cuerpo y el header exactos`, { skip }, async () => {
    // Bytes que no son UTF-8 y más de 64 KB: ni se reinterpretan ni se cortan.
    const big = Buffer.concat([Buffer.from('{"prompt":"ñ 🟢\\n'), Buffer.alloc(200_000, 0xff), Buffer.from('"}\n')]);
    for (const body of [Buffer.from(EVENT), big]) {
      requests = [];
      assertSilent(await runHook(command(), { input: body, args: ['--port', String(port)], envPort: port }));
      assert.deepEqual(requests.map((q) => `${q.method} ${q.url}`), ['GET /health', 'POST /hook']);
      assert.equal(requests[0].headers.host, `127.0.0.1:${port}`);
      assert.equal(requests[0].body.length, 0);
      const r = requests[1];
      assert.equal(r.headers['content-type'], 'application/json');
      assert.equal(r.headers['content-length'], String(body.length));
      assert.equal(r.headers.host, `127.0.0.1:${port}`);
      assert.ok(r.body.equals(body));
    }
  });

  test(`${name}: con stdin vacío no manda nada`, { skip }, async () => {
    requests = [];
    assertSilent(await runHook(command(), { input: '', envPort: port }));
    assert.equal(requests.length, 0);
  });

  test(`${name}: con el daemon apagado sale con 0 y en silencio`, { skip }, async () => {
    assertSilent(await runHook(command(), { input: EVENT, envPort: await freePort() }));
  });

  test(`${name}: si el servidor no responde, corta solo`, { skip }, async () => {
    const sockets = [];
    const mute = net.createServer((s) => sockets.push(s.on('error', () => {})));
    const mutePort = await listen(mute);
    try {
      const r = await runHook(command(), { input: EVENT, envPort: mutePort });
      assertSilent(r);
      assert.equal(sockets.length, 1);
      assert.ok(r.ms < 2500, `tardó ${r.ms} ms`);
    } finally {
      sockets.forEach((s) => s.destroy());
      mute.close();
    }
  });

  test(`${name}: si stdin nunca se cierra, corta en el límite duro`, { skip }, async () => {
    requests = [];
    const r = await runHook(command(), { envPort: port });
    assertSilent(r);
    assert.equal(requests.length, 0);
    assert.ok(r.ms < 3000, `tardó ${r.ms} ms`);
  });

  test(`${name}: --port gana sobre CLAUDE_LIGHT_PORT, que vale si no hay --port`, { skip }, async () => {
    requests = [];
    assertSilent(await runHook(command(), { input: EVENT, args: ['--port', String(port)], envPort: await freePort() }));
    assert.equal(requests.length, 2);
    assertSilent(await runHook(command(), { input: EVENT, envPort: port }));
    assert.equal(requests.length, 4);
  });

  for (const [setup, vars] of PROXY_SETUPS) {
    test(`${name}: con ${setup}, nada sale hacia el proxy`, { skip }, async () => {
      const proxy = await fakeProxy();
      try {
        requests = [];
        const env = envWithProxy(vars(`http://127.0.0.1:${proxy.port}`));
        assertSilent(await runHook(command(), { input: EVENT, envPort: port, env }));
        assert.deepEqual(proxy.received, []);
        assert.deepEqual(requests.map((q) => `${q.method} ${q.url}`), ['GET /health', 'POST /hook']);
      } finally {
        proxy.close();
      }
    });
  }

  for (const [variant, answer] of FOREIGN) {
    test(`${name}: a un servidor ajeno no le llega el evento (${variant})`, { skip }, async () => {
      const foreign = await rawServer(answer);
      try {
        const r = await runHook(command(), { input: EVENT, envPort: foreign.port });
        assertSilent(r);
        assert.equal(foreign.received.length, 1);
        assert.match(foreign.received[0], /^GET \/health HTTP\/1\.1\r\n/);
        assert.ok(foreign.received[0].endsWith('\r\n\r\n'), 'el GET lleva cuerpo');
        assert.ok(r.ms < 2500, `tardó ${r.ms} ms`);
      } finally {
        foreign.close();
      }
    });
  }

  test(`${name}: el evento le llega al daemon de verdad`, { skip }, async () => {
    const daemon = createDaemon({ config: normalizeConfig({ port: 0 }) });
    const daemonPort = await daemon.listen(0);
    try {
      const input = '{"session_id":"p1","cwd":"/dev/app","hook_event_name":"UserPromptSubmit"}';
      assertSilent(await runHook(command(), { input, envPort: daemonPort }));
      assert.equal(daemon.store.state, 'working');
    } finally {
      await daemon.close();
    }
  });

  test(`${name}: entiende /health partido en varios paquetes`, { skip }, async () => {
    const text = reply(HEALTH).replace('Content-Length', 'content-length');
    // Cortes dentro de la línea de estado, de una cabecera, del fin de cabeceras y del JSON.
    const cuts = [5, 40, text.indexOf('\r\n\r\n') + 2, text.indexOf('claude-') + 3, text.length];
    const own = await rawServer(async (socket, request) => {
      if (!isHealth(request)) return socket.end(reply('{}'));
      socket.setNoDelay(true);
      let from = 0;
      for (const to of cuts) {
        socket.write(text.slice(from, to));
        from = to;
        await sleep(30);
      }
    });
    try {
      assertSilent(await runHook(command(), { input: EVENT, envPort: own.port }));
      assert.equal(own.received.length, 2);
      assert.ok(own.received[1].startsWith('POST /hook ') && own.received[1].endsWith(EVENT));
    } finally {
      own.close();
    }
  });

  test(`${name}: el evento llega aunque el servidor cierre la conexión después de /health`, { skip }, async () => {
    const own = await rawServer((socket, request) => socket.end(reply(isHealth(request) ? HEALTH : '{}')));
    try {
      assertSilent(await runHook(command(), { input: EVENT, envPort: own.port }));
      assert.equal(own.received.length, 2);
      assert.ok(own.received[1].startsWith('POST /hook ') && own.received[1].endsWith(EVENT));
    } finally {
      own.close();
    }
  });

  test(`${name}: los dos pedidos comparten el mismo segundo`, { skip }, async () => {
    let started;
    let ended;
    const slow = await rawServer(async (socket, request) => {
      if (isHealth(request)) {
        started = Date.now();
        await sleep(600);
        socket.write(reply(HEALTH));
      } else {
        socket.on('close', () => (ended = Date.now()));
      }
    });
    try {
      assertSilent(await runHook(command(), { input: EVENT, envPort: slow.port }));
      assert.equal(slow.received.length, 2);
      while (!ended) await sleep(5);
      // Se mide en el servidor para no contar lo que tarda en arrancar el proceso.
      // Con un segundo para cada pedido serían 1600 ms.
      assert.ok(ended - started < 1400, `tardó ${ended - started} ms`);
    } finally {
      slow.close();
    }
  });
}
