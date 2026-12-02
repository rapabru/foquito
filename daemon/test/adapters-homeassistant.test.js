import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ha from '../adapters/homeassistant.js';
import { StateStore } from '../state.js';
import { createAdapterManager } from '../adapters/manager.js';
import { DEFAULTS } from '../config.js';
import { startFakeHttp, freePort, waitUntil } from '../../scripts/fake-hardware.js';

const FAST = { baseMs: 20, maxMs: 80, factor: 2 };
const ID = 'claude_light_test-1234';

function makeEntry(raw, { dryRun = false, log = () => {}, project = null, colors = DEFAULTS.colors } = {}) {
  const adapter = ha.create(ha.validate(raw), { name: 'ha', dryRun, log, invalidate() {} });
  return { name: 'ha', adapter, project, colors, timeoutMs: 1000 };
}

test('validación: url base y webhookId', () => {
  assert.deepEqual(ha.validate({ url: 'http://homeassistant.local:8123/', webhookId: ID }), {
    url: 'http://homeassistant.local:8123',
    webhookId: ID,
  });
  assert.equal(ha.validate({ url: 'https://casa.ejemplo.net/ha', webhookId: 'x' }).url, 'https://casa.ejemplo.net/ha');
  assert.throws(() => ha.validate({ webhookId: ID }), /falta "url"/);
  assert.throws(() => ha.validate({ url: 'http://ha:8123' }), /falta "webhookId"/);
  assert.throws(() => ha.validate({ url: 'ha.local', webhookId: ID }), /URL válida/);
  assert.throws(() => ha.validate({ url: 'ftp://ha', webhookId: ID }), /http/);
  assert.throws(() => ha.validate({ url: 'http://ha:8123/api/webhook/abc', webhookId: ID }), /webhookId/);
  assert.throws(() => ha.validate({ url: 'http://ha:8123', webhookId: 'a/b' }), /webhookId/);
});

test('manda { state, color, rgb, project } a /api/webhook/<id> en los 4 estados', async (t) => {
  const fake = await startFakeHttp({ status: 200, body: '' });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const mgr = createAdapterManager({ store, entries: [makeEntry({ url: fake.url, webhookId: ID })], retry: FAST }).start();
  t.after(() => mgr.close());
  await fake.waitForRequests(1);
  for (const s of ['working', 'waiting', 'done', 'idle']) {
    store.setSessionState('s1', s, { cwd: '/home/yo/mi-proyecto' });
    await waitUntil(() => fake.requests.at(-1).json.state === s && fake.requests.length > 1, 2000, s);
  }
  for (const r of fake.requests) {
    assert.equal(r.method, 'POST');
    assert.equal(r.url, `/api/webhook/${ID}`);
    assert.equal(r.headers['content-type'], 'application/json');
  }
  assert.deepEqual(fake.requests[0].json, { state: 'idle', color: '#3a3a3a', rgb: [58, 58, 58], project: null });
  assert.deepEqual(
    fake.requests.slice(1).map((r) => r.json),
    [
      { state: 'working', color: '#2f7bff', rgb: [47, 123, 255], project: 'mi-proyecto' },
      { state: 'waiting', color: '#ffb000', rgb: [255, 176, 0], project: 'mi-proyecto' },
      { state: 'done', color: '#22c55e', rgb: [34, 197, 94], project: 'mi-proyecto' },
      { state: 'idle', color: '#3a3a3a', rgb: [58, 58, 58], project: 'mi-proyecto' },
    ],
  );
});

test('colores propios del adaptador y filtro por proyecto', async (t) => {
  const fake = await startFakeHttp();
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const entry = makeEntry({ url: fake.url, webhookId: ID }, { project: 'web', colors: { ...DEFAULTS.colors, working: '#ff00ff' } });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  store.setSessionState('a', 'waiting', { cwd: '/x/api' });
  store.setSessionState('b', 'working', { cwd: '/x/web' });
  await waitUntil(() => fake.requests.some((r) => r.json.state === 'working'));
  assert.deepEqual(fake.requests.at(-1).json, { state: 'working', color: '#ff00ff', rgb: [255, 0, 255], project: 'web' });
  assert.ok(!fake.requests.some((r) => r.json.state === 'waiting'));
});

test('Home Assistant caído al principio: reintenta y entrega el último estado', async (t) => {
  const port = await freePort();
  const store = new StateStore();
  t.after(() => store.close());
  const lines = [];
  const entry = makeEntry({ url: `http://127.0.0.1:${port}`, webhookId: ID });
  const mgr = createAdapterManager({ store, entries: [entry], log: (l) => lines.push(l), retry: FAST }).start();
  t.after(() => mgr.close());
  store.setSessionState('s', 'done');
  await waitUntil(() => lines.some((l) => l.includes('conexión rechazada')));
  const fake = await startFakeHttp({ port });
  t.after(() => fake.close());
  await fake.waitForRequests(1, 3000);
  assert.equal(fake.requests[0].json.state, 'done');
});

test('dry-run: anota el JSON sin el id del webhook y no abre conexiones', async (t) => {
  const fake = await startFakeHttp();
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const lines = [];
  const entry = makeEntry({ url: fake.url, webhookId: ID }, { dryRun: true, log: (l) => lines.push(l) });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => lines.length === 1);
  assert.match(lines[0], /^\(dry-run\) POST http:\/\/127\.0\.0\.1:\d+\/api\/webhook\/…1234 \{"state":"idle"/);
  assert.ok(!lines[0].includes(ID), 'el id del webhook no va al log');
  await mgr.close();
  assert.equal(fake.connections, 0);
});
