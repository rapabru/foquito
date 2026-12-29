import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { userDataOverride, isClaudeLight, probeHealth, bringUpDaemon, closeWithin, daemonOrigin } from '../lib/embedded.js';
import { loginItemOptions, opensAtLogin, LOGIN_ITEM_NAME } from '../lib/login-item.js';
import { normalizePrefs } from '../lib/prefs.js';
import { createDaemon } from '../../daemon/server.js';
import { normalizeConfig } from '../../daemon/config.js';

const listenError = (code) => Object.assign(new Error(`listen ${code}`), { code });

test('userDataOverride: solo con el daemon adentro y sin --user-data-dir', () => {
  const appData = path.join('datos', 'ana');
  assert.equal(userDataOverride({ embedded: true, hasUserDataDir: false, appData }), path.join(appData, 'claude-light'));
  assert.equal(userDataOverride({ embedded: true, hasUserDataDir: true, appData }), null);
  assert.equal(userDataOverride({ embedded: false, hasUserDataDir: false, appData }), null);
});

test('bringUpDaemon: puerto libre, de otro claude-light, de otro programa, y otro error', async () => {
  const daemon = {};
  const never = () => assert.fail('no hacía falta preguntar');
  const busy = async () => {
    throw listenError('EADDRINUSE');
  };
  assert.deepEqual(await bringUpDaemon({ start: async () => daemon, probe: never }), { mode: 'own', daemon });
  assert.deepEqual(await bringUpDaemon({ start: busy, probe: async () => true }), { mode: 'external' });
  assert.deepEqual(await bringUpDaemon({ start: busy, probe: async () => false }), { mode: 'blocked' });
  assert.deepEqual(
    await bringUpDaemon({
      start: async () => {
        throw listenError('EACCES');
      },
      probe: never,
    }),
    { mode: 'failed', error: 'listen EACCES' },
  );
});

test('isClaudeLight exige ok y el nombre', () => {
  assert.equal(isClaudeLight({ ok: true, name: 'claude-light', version: '0.4.0' }), true);
  for (const h of [null, undefined, 'claude-light', { ok: true }, { ok: false, name: 'claude-light' }, { ok: true, name: 'otro' }]) {
    assert.equal(isClaudeLight(h), false);
  }
});

test('probeHealth: reconoce un daemon real, y no a otro servidor, uno mudo ni un puerto cerrado', async () => {
  const daemon = createDaemon({ config: normalizeConfig({ port: 0 }) });
  const port = await daemon.listen(0);
  assert.equal(await probeHealth(port), true);
  await daemon.close();
  assert.equal(await probeHealth(port), false);

  let reply = (res) => res.end('<h1>hola</h1>');
  const other = http.createServer((_req, res) => reply(res));
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  try {
    assert.equal(await probeHealth(other.address().port), false);
    reply = () => {};
    assert.equal(await probeHealth(other.address().port, { timeoutMs: 50 }), false);
    // El tiempo máximo cubre también el cuerpo.
    reply = (res) => res.write('{"ok":true,');
    assert.equal(await probeHealth(other.address().port, { timeoutMs: 50 }), false);
    reply = (res) => res.writeHead(302, { Location: '/health' }).end('{"ok":true,"name":"claude-light"}');
    assert.equal(await probeHealth(other.address().port), false);
    reply = (res) => res.socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n');
    assert.equal(await probeHealth(other.address().port), false);
  } finally {
    other.closeAllConnections();
    await new Promise((r) => other.close(r));
  }
});

test('closeWithin: espera el cierre, pero no a uno colgado ni a uno que falla', async () => {
  let closed = false;
  await closeWithin({ close: async () => void (closed = true) }, 5000);
  assert.equal(closed, true);
  const t = Date.now();
  await closeWithin({ close: () => new Promise(() => {}) }, 30);
  assert.ok(Date.now() - t < 1000);
  await closeWithin({ close: () => Promise.reject(new Error('x')) }, 5000);
});

test('loginItemOptions: en Windows, nombre fijo y la ruta del portable si lo es', () => {
  const execPath = 'C:\\Users\\ana\\AppData\\Local\\Temp\\abc\\Claude Light.exe';
  const portable = 'D:\\Programas de ana\\claude-light-portable.exe';
  assert.deepEqual(loginItemOptions({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: portable }, execPath }), {
    name: LOGIN_ITEM_NAME,
    path: portable,
  });
  assert.deepEqual(loginItemOptions({ platform: 'win32', env: {}, execPath }), { name: LOGIN_ITEM_NAME, path: execPath });
  assert.deepEqual(loginItemOptions({ platform: 'darwin', env: {}, execPath }), {});
});

test('opensAtLogin: cada sistema informa en su campo', () => {
  assert.equal(opensAtLogin({ openAtLogin: false, executableWillLaunchAtLogin: true }, 'win32'), true);
  assert.equal(opensAtLogin({ openAtLogin: true }, 'darwin'), true);
});

test('prefs: el ofrecimiento del primer arranque se recuerda, y no aparece si nunca se hizo', () => {
  assert.equal(normalizePrefs({ connectOffered: true }).connectOffered, true);
  for (const raw of [{}, { connectOffered: false }, { connectOffered: 'sí' }]) {
    assert.equal('connectOffered' in normalizePrefs(raw), false);
  }
});

test('daemonOrigin: con el puerto 80 queda como lo escribe Chromium en la dirección de la página', () => {
  for (const port of [80, 7777]) {
    assert.ok(new URL(`http://127.0.0.1:${port}/widget?size=32`).href.startsWith(`${daemonOrigin(port)}/widget`), String(port));
  }
});
