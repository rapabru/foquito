// El CLI, el widget y la app le hablan al daemon sin pasar por el proxy.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createDaemon } from '../../daemon/server.js';
import { normalizeConfig } from '../../daemon/config.js';

const CLI = fileURLToPath(new URL('../../bin/claude-light.js', import.meta.url));
const lib = (name) => JSON.stringify(new URL(`../lib/${name}`, import.meta.url).href);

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

/** El entorno de la máquina sin su configuración de proxy ni de claude-light, más `vars`. */
function envWithProxy(vars) {
  const own = Object.entries(process.env).filter(
    ([k]) => !/^((http|https|all|no)_proxy|node_use_env_proxy|claude_light_.*)$/i.test(k),
  );
  // Node 22 avisa por stderr que su proxy es experimental.
  return { ...Object.fromEntries(own), NODE_NO_WARNINGS: '1', ...vars };
}

/** Un proxy falso: `received` junta la primera línea de lo que le llegue. */
function fakeProxy() {
  const received = [];
  const server = net.createServer((s) => {
    s.on('error', () => {});
    s.once('data', (data) => {
      const [line] = String(data).split('\r\n');
      received.push(line);
      // fetch pide un túnel: contestarle 200 lo dejaría reintentando hasta el tiempo máximo.
      const status = line.startsWith('CONNECT ') ? '502 Bad Gateway' : '200 OK';
      s.end(`HTTP/1.1 ${status}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, received, close: () => server.close() }));
  });
}

/** Corre node con las variables del proxy y devuelve lo que imprimió. */
function runNode(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env, timeout: 10_000 });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.stderr.on('data', (c) => (out += c));
    child.on('close', () => resolve(out.trim()));
  });
}

const runScript = (source, env) => runNode(['--input-type=module', '-e', source], env);

let daemon;
let port;

before(async () => {
  daemon = createDaemon({ config: normalizeConfig({ port: 0 }), version: 'test' });
  port = await daemon.listen(0);
});
after(() => daemon.close());

async function withProxy(vars, fn) {
  const proxy = await fakeProxy();
  try {
    await fn(envWithProxy(vars(`http://127.0.0.1:${proxy.port}`)), proxy.received);
  } finally {
    proxy.close();
  }
}

for (const [setup, vars] of PROXY_SETUPS) {
  // Sin este control, los casos de abajo pasarían también si el proxy falso estuviera mal armado.
  test(`control: con ${setup}, http.get y fetch salen por el proxy`, { skip: !HAS_ENV_PROXY }, () =>
    withProxy(vars, async (env, received) => {
      const url = `http://127.0.0.1:${port}/control`;
      await runScript(`import http from 'node:http'; http.get('${url}', (r) => r.resume());`, env);
      await runScript(`await fetch('${url}').catch(() => {});`, env);
      assert.equal(received.length, 2, received.join('\n'));
    }),
  );

  test(`CLI: con ${setup}, nada sale hacia el proxy`, () =>
    withProxy(vars, async (env, received) => {
      const out = await runNode([CLI, 'status', '--json', '--port', String(port)], env);
      assert.deepEqual(received, []);
      assert.deepEqual(JSON.parse(out), daemon.store.snapshot());
    }),
  );

  test(`DaemonClient: con ${setup}, se conecta sin pasar por el proxy`, () =>
    withProxy(vars, async (env, received) => {
      const out = await runScript(
        `import { DaemonClient } from ${lib('daemon-client.js')};
        const client = new DaemonClient({ port: ${port}, retryMs: 50 });
        const end = (text) => { client.stop(); clearTimeout(limit); console.log(text); };
        const limit = setTimeout(end, 3000, 'sin conexión');
        client.once('state', (s) => end(s.state));
        client.start();`,
        env,
      );
      assert.deepEqual(received, []);
      assert.equal(out, 'idle');
    }),
  );

  test(`probeHealth: con ${setup}, reconoce al daemon sin pasar por el proxy`, () =>
    withProxy(vars, async (env, received) => {
      const out = await runScript(
        `import { probeHealth } from ${lib('embedded.js')};
        console.log(String(await probeHealth(${port})));`, // en una terminal con colores, node pinta los booleanos
        env,
      );
      assert.deepEqual(received, []);
      assert.equal(out, 'true');
    }),
  );
}
