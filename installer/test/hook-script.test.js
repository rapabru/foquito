import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { HOOK_SCRIPT } from '../settings-hooks.js';
import { createDaemon } from '../../daemon/server.js';
import { normalizeConfig } from '../../daemon/config.js';

let daemon;
let port;

before(async () => {
  daemon = createDaemon({ config: normalizeConfig({ port: 0 }) });
  port = await daemon.listen(0);
});
after(() => daemon.close());

function runHook(input, hookPort) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [HOOK_SCRIPT, '--port', String(hookPort)]);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('close', (code) => resolve({ code, stdout, stderr, ms: Date.now() - started }));
    child.stdin.end(input);
  });
}

/** Un puerto libre en el que no escucha nadie. */
function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

test('reenvía el evento al daemon, sale con 0 y no escribe nada', async () => {
  const r = await runHook(
    JSON.stringify({ session_id: 'hs1', cwd: '/dev/app', hook_event_name: 'UserPromptSubmit' }),
    port,
  );
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, '', '']);
  assert.equal(daemon.store.state, 'working');
  assert.equal(daemon.store.snapshot().sessions[0].project, 'app');
});

test('con el daemon apagado sale con 0, en silencio y rápido', async () => {
  const r = await runHook(JSON.stringify({ session_id: 'x', hook_event_name: 'Stop' }), await freePort());
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, '', '']);
  assert.ok(r.ms < 1500, `tardó ${r.ms} ms`);
});

test('con un daemon que no responde corta solo y sale con 0', async () => {
  const sockets = [];
  // Acepta y nunca contesta. Al salir, el hook corta la conexión: en Windows llega como ECONNRESET.
  const mute = net.createServer((s) => sockets.push(s.on('error', () => {})));
  await new Promise((r) => mute.listen(0, '127.0.0.1', r));
  try {
    const r = await runHook('{"session_id":"x","hook_event_name":"Stop"}', mute.address().port);
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, '', '']);
    assert.ok(r.ms < 2500, `tardó ${r.ms} ms`);
  } finally {
    sockets.forEach((s) => s.destroy());
    mute.close();
  }
});

test('stdin vacío o JSON roto: sale con 0 sin escribir nada', async () => {
  for (const input of ['', '{ roto']) {
    const r = await runHook(input, port);
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, '', '']);
  }
});
