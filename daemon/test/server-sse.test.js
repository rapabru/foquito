// Clientes de /events que no leen: se cortan sin afectar a los que sí.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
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
  // El sistema puede absorber en cualquier momento lo que estaba pendiente (Windows acepta 20 MB de
  // una vez), así que se repone hasta el corte. Un cambio solo corta si ya se había pasado el tope,
  // y ahí no se manda ninguno: el que corta es el ping.
  const end = Date.now() + 10_000;
  while (!slow.res.destroyed && Date.now() < end) {
    if (slow.res.writableLength <= LIMIT) change(50_000);
    await sleep(1);
  }
  assert.equal(slow.res.destroyed, true, 'no llegó el corte');
});

test('un snapshot más grande que el tope no corta a quien lee; al que no lee, sí', async (t) => {
  const { connect, change } = await setup(t);
  const slow = await connect();
  slow.socket.pause();
  const reader = await connect();
  // Cuántos hacen falta depende de cuánto guarde el sistema: a veces absorbe el primero entero.
  for (let i = 0; i < 10 && !slow.res.destroyed; i++) {
    const seq = change(3 * LIMIT);
    if (i === 0) assert.equal(slow.res.destroyed, false, 'un solo snapshot grande no alcanza para cortar');
    await until(() => reader.ids.at(-1) === seq, `el evento ${seq}`);
    await until(() => reader.res.writableLength === 0, 'que salga todo');
  }
  assert.equal(slow.res.destroyed, true, 'el que no lee sigue conectado');
  assert.equal(reader.res.destroyed, false);
});
