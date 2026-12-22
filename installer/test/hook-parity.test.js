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
import { fileURLToPath } from 'node:url';
import { HOOK_SCRIPT } from '../settings-hooks.js';

const HOOK_DIR = fileURLToPath(new URL('../../hook/', import.meta.url));
const EVENT = '{"session_id":"p1","hook_event_name":"Stop"}';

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
    res.end('{"ok":true}');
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

// envPort va siempre: sin un puerto válido el hook caería en el 7777, donde puede
// haber un daemon de verdad.
function runHook([command, ...first], { input, args = [], envPort }) {
  assert.ok(envPort > 0);
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, [...first, ...args], {
      env: { ...process.env, CLAUDE_LIGHT_PORT: String(envPort) },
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
      assert.equal(requests.length, 1);
      const [r] = requests;
      assert.deepEqual([r.method, r.url], ['POST', '/hook']);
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
    assert.equal(requests.length, 1);
    assertSilent(await runHook(command(), { input: EVENT, envPort: port }));
    assert.equal(requests.length, 2);
  });
}
