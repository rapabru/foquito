// Clientes de /events que no leen: se cortan sin afectar a los que sí.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setImmediate as tick, setTimeout as sleep } from 'node:timers/promises';
import { createDaemon } from '../server.js';
import { normalizeConfig } from '../config.js';

const LIMIT = 1024 * 1024;

async function setup(t, pingIntervalMs = 60_000) {
  const daemon = createDaemon({ config: normalizeConfig({ port: 0 }), pingIntervalMs });
  const port = await daemon.listen(0);
  const sockets = [];
  // Las respuestas del lado del daemon, en el orden en que se conectan los clientes.
  const responses = [];
  daemon.server.on('request', (req, res) => responses.push(res));
  t.after(() => {
    for (const s of sockets) s.destroy();
    return daemon.close();
  });

  async function connect() {
    const socket = net.connect(port, '127.0.0.1');
    sockets.push(socket);
    const client = { socket, ids: [], closed: false, last: null };
    let buf = '';
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('close', () => (client.closed = true));
    socket.on('data', (chunk) => {
      buf += chunk;
      // Entre bloques SSE puede haber marcas de "chunked": solo se miran las líneas de datos.
      let i;
      while ((i = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.startsWith('data: ')) continue;
        client.last = JSON.parse(line.slice(6));
        client.ids.push(client.last.seq);
      }
    });
    socket.write(`GET /events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`);
    await until(() => client.ids.length > 0, 'el estado inicial');
    client.res = responses.at(-1);
    return client;
  }

  // Cada llamada cambia el estado y deja un snapshot de algo más de `bytes`.
  let n = 0;
  function change(bytes) {
    const state = n++ % 2 ? 'working' : 'waiting';
    daemon.store.setSessionState('s', state, { cwd: `/dev/${'a'.repeat(bytes / 2)}` });
    return daemon.store.snapshot().seq;
  }

  return { daemon, connect, change };
}

async function until(condition, what, ms = 3000) {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) assert.fail(`no llegó: ${what}`);
    await sleep(2);
  }
}

test('el que no lee se corta; el que lee a la vez recibe todo; el cortado se reconecta', async (t) => {
  const { connect, change } = await setup(t);
  const slow = await connect();
  slow.socket.pause();
  const reader = await connect();

  let writesAfterCut = 0;
  const write = slow.res.write.bind(slow.res);
  slow.res.write = (...args) => {
    if (slow.res.destroyed) writesAfterCut++;
    return write(...args);
  };

  let peak = 0;
  let seq;
  const sent = [];
  for (let i = 0; i < 300; i++) {
    seq = change(50_000);
    sent.push(seq);
    peak = Math.max(peak, slow.res.writableLength);
    await until(() => reader.ids.at(-1) === seq, `el evento ${seq}`);
  }

  assert.equal(slow.res.destroyed, true, 'el que no lee sigue conectado');
  assert.equal(writesAfterCut, 0);
  assert.ok(peak < LIMIT + 120_000, `pendiente: ${peak}`);
  assert.deepEqual(reader.ids.slice(1), sent);
  assert.equal(reader.res.destroyed, false);
  assert.equal(reader.closed, false);

  const again = await connect();
  assert.equal(again.last.seq, seq);
});

test('el ping también corta al que no lee', async (t) => {
  const { connect, change } = await setup(t, 20);
  const slow = await connect();
  slow.socket.pause();
  while (slow.res.writableLength <= LIMIT) {
    change(50_000);
    await tick();
  }
  // Sin más cambios de estado, solo el ping puede cortarlo.
  await until(() => slow.res.destroyed, 'el corte');
});

test('un snapshot más grande que el tope no corta a quien lee', async (t) => {
  const { daemon, connect, change } = await setup(t);
  const reader = await connect();
  let seq;
  for (let i = 0; i < 5; i++) seq = change(3 * LIMIT);
  await until(() => reader.ids.at(-1) === seq, 'el último estado');
  daemon.store.removeSession('s');
  await until(() => reader.last.sessions.length === 0, 'el estado siguiente');
  assert.equal(reader.res.destroyed, false);

  // El que se conecta cuando el estado ya es grande tampoco se corta.
  change(3 * LIMIT);
  const late = await connect();
  seq = change(3 * LIMIT);
  await until(() => late.ids.at(-1) === seq, 'el último estado');
  assert.equal(late.res.destroyed, false);
});

test('el que no lee un snapshot más grande que el tope se corta, con uno solo guardado', async (t) => {
  const { connect, change } = await setup(t, 50);
  const slow = await connect();
  slow.socket.pause();
  let peak = 0;
  for (let i = 0; i < 5; i++) {
    change(3 * LIMIT);
    peak = Math.max(peak, slow.res.writableLength);
    await tick();
  }
  assert.ok(peak < 4 * LIMIT, `pendiente: ${peak}`);
  await until(() => slow.res.destroyed, 'el corte');
});
