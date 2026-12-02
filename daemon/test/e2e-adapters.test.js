// De punta a punta: levanta el daemon de verdad (node daemon/index.js) en un puerto
// libre, con un config temporal que apunta a hardware falso, cambia estados por
// HTTP y mira qué reciben los servidores falsos. Al final lo apaga con SIGTERM.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeHttp, startFakeOpenRGB, decodeUpdateLeds, waitUntil } from '../../scripts/fake-hardware.js';

const IS_WINDOWS = process.platform === 'win32';

const INDEX = fileURLToPath(new URL('../index.js', import.meta.url));

function startDaemon(t, config, extraArgs = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-e2e-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  writeFileSync(file, JSON.stringify(config));
  const child = spawn(process.execPath, [INDEX, '--config', file, ...extraArgs], {
    env: { ...process.env, CLAUDE_LIGHT_PORT: '0', CLAUDE_LIGHT_CONFIG: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const d = { child, out: '', port: null, exited: null };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (c) => (d.out += c));
  child.stderr.on('data', (c) => (d.out += c));
  d.exit = new Promise((resolve) => child.on('exit', (code, signal) => resolve((d.exited = { code, signal }))));
  t.after(() => {
    if (!d.exited) child.kill('SIGKILL');
  });
  d.ready = waitUntil(() => /escuchando en http:\/\/127\.0\.0\.1:(\d+)/.exec(d.out), 5000, 'arranque del daemon').then((m) => {
    d.port = Number(m[1]);
    return d;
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

test('daemon real + WLED, OpenRGB y Home Assistant falsos', async (t) => {
  const wledFake = await startFakeHttp();
  const haFake = await startFakeHttp({ body: '' });
  const orgbFake = await startFakeOpenRGB({ controllers: [{ name: 'Teclado', leds: 3 }] });
  t.after(() => Promise.all([wledFake.close(), haFake.close(), orgbFake.close()]));
  const d = await startDaemon(t, {
    adapters: [
      { type: 'wled', name: 'tira', host: '127.0.0.1', port: wledFake.port, brightness: 77 },
      { type: 'openrgb', name: 'pc', host: '127.0.0.1', port: orgbFake.port },
      { type: 'homeassistant', name: 'casa', url: `http://127.0.0.1:${haFake.port}`, webhookId: 'e2e-id' },
      { type: 'hue', name: 'sin-registrar' },
      { type: 'wled', name: 'apagado', host: 'x', enabled: false },
    ],
  }).ready;

  await waitUntil(() => d.out.includes('adaptador [casa]'), 3000, 'log de arranque');
  assert.match(d.out, /aviso: adaptador "sin-registrar" ignorado: tipo desconocido "hue"/);
  assert.match(d.out, /adaptador \[tira\] WLED en http:\/\/127\.0\.0\.1:\d+\/json\/state/);
  assert.match(d.out, /adaptador \[casa\] Home Assistant en http:\/\/127\.0\.0\.1:\d+ \(webhook …e-id\)/);
  assert.doesNotMatch(d.out, /apagado/);

  // estado inicial (idle) en los tres
  await wledFake.waitForRequests(1);
  await haFake.waitForRequests(1);
  await orgbFake.waitFor((p) => p.some((x) => x.id === 1050));

  for (const [s, rgb] of [
    ['working', [47, 123, 255]],
    ['waiting', [255, 176, 0]],
    ['done', [34, 197, 94]],
    ['idle', [58, 58, 58]],
  ]) {
    assert.equal(await post(d.port, `/state/${s}?session_id=e2e&cwd=/tmp/demo`), 200);
    await waitUntil(() => haFake.requests.at(-1).json.state === s, 3000, `HA ${s}`);
    await waitUntil(() => wledFake.requests.at(-1).json.seg.col[0].join() === rgb.join(), 3000, `WLED ${s}`);
    await orgbFake.waitFor(
      (p) => p.filter((x) => x.id === 1050).at(-1).data.subarray(6, 9).join() === rgb.join(),
      3000,
      `OpenRGB ${s}`,
    );
    assert.deepEqual(haFake.requests.at(-1).json, { state: s, color: haFake.requests.at(-1).json.color, rgb, project: 'demo' });
    assert.equal(wledFake.requests.at(-1).json.seg.fx, s === 'working' ? 2 : 0);
    assert.equal(wledFake.requests.at(-1).json.bri, 77);
  }
  const last = decodeUpdateLeds(orgbFake.byId(1050).at(-1).data);
  assert.equal(last.count, 3);

  d.child.kill('SIGTERM');
  const { code } = await d.exit;
  // En Windows, kill() termina el proceso sin una señal que se pueda atrapar:
  // el cierre ordenado solo se puede comprobar en macOS y Linux.
  if (!IS_WINDOWS) {
    assert.equal(code, 0);
    assert.match(d.out, /SIGTERM: cerrando/);
  }
  await waitUntil(() => orgbFake.sockets.size === 0, 2000, 'que se cierre la conexión con OpenRGB');
});

test('--dry-run: el daemon anota lo que mandaría y no toca la red', async (t) => {
  const wledFake = await startFakeHttp();
  const haFake = await startFakeHttp();
  const orgbFake = await startFakeOpenRGB();
  t.after(() => Promise.all([wledFake.close(), haFake.close(), orgbFake.close()]));
  const d = await startDaemon(
    t,
    {
      adapters: [
        { type: 'wled', host: '127.0.0.1', port: wledFake.port },
        { type: 'openrgb', host: '127.0.0.1', port: orgbFake.port },
        { type: 'homeassistant', url: `http://127.0.0.1:${haFake.port}`, webhookId: 'secreto-1234' },
      ],
    },
    ['--dry-run'],
  ).ready;
  await post(d.port, '/state/working?session_id=e2e');
  await waitUntil(() => (d.out.match(/\(dry-run\)/g) ?? []).length >= 6, 3000, '6 líneas de dry-run');
  assert.match(d.out, /--dry-run: los adaptadores solo anotan/);
  assert.match(d.out, /\[wled#1\] \(dry-run\) POST .*"fx":2/);
  assert.match(d.out, /\[openrgb#2\] \(dry-run\) OpenRGB .*rgb\(47, 123, 255\)/);
  assert.match(d.out, /\[homeassistant#3\] \(dry-run\) POST .*"state":"working"/);
  assert.doesNotMatch(d.out, /secreto-1234/);
  d.child.kill('SIGTERM');
  const { code } = await d.exit;
  if (!IS_WINDOWS) assert.equal(code, 0);
  assert.deepEqual([wledFake.connections, haFake.connections, orgbFake.connections], [0, 0, 0]);
});
