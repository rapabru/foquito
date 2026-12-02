import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as wled from '../adapters/wled.js';
import { StateStore } from '../state.js';
import { createAdapterManager } from '../adapters/manager.js';
import { DEFAULTS } from '../config.js';
import { startFakeHttp, freePort, waitUntil } from '../../scripts/fake-hardware.js';

const FAST = { baseMs: 20, maxMs: 80, factor: 2 };

function makeEntry(raw, { dryRun = false, log = () => {} } = {}) {
  const opts = wled.validate(raw);
  const adapter = wled.create(opts, { name: 'wled', dryRun, log, invalidate() {} });
  return { name: 'wled', adapter, project: null, colors: DEFAULTS.colors, timeoutMs: 1000 };
}

test('payload: Breathe en working, Solid en el resto, con brillo y color', () => {
  const opts = wled.validate({ host: '10.0.0.5', brightness: 200, speed: 90 });
  const w = wled.buildPayload('working', [47, 123, 255], opts);
  assert.deepEqual(w, {
    on: true,
    bri: 200,
    transition: 7,
    seg: { on: true, col: [[47, 123, 255], [0, 0, 0]], fx: wled.FX_BREATHE, sx: 90, ix: 128 },
  });
  assert.equal(wled.FX_BREATHE, 2);
  const d = wled.buildPayload('done', [34, 197, 94], opts);
  assert.deepEqual(d.seg, { on: true, col: [[34, 197, 94], [0, 0, 0]], fx: wled.FX_SOLID });
  const seg = wled.buildPayload('idle', [1, 2, 3], wled.validate({ host: 'x', segment: 1 }));
  assert.deepEqual(seg.seg, [{ on: true, col: [[1, 2, 3], [0, 0, 0]], fx: 0, id: 1 }]);
});

test('validación de opciones', () => {
  assert.throws(() => wled.validate({}), /falta "host"/);
  assert.throws(() => wled.validate({ host: 'http://10.0.0.5' }), /sin http/);
  assert.throws(() => wled.validate({ host: '10.0.0.5', brightness: 300 }), /brightness/);
  assert.deepEqual(wled.validate({ host: 'wled.local' }), {
    host: 'wled.local',
    port: 80,
    brightness: 128,
    speed: 128,
    intensity: 128,
    segment: null,
    transitionMs: 700,
  });
});

test('manda el JSON correcto a POST /json/state en los 4 estados', async (t) => {
  const fake = await startFakeHttp();
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const entry = makeEntry({ host: '127.0.0.1', port: fake.port, brightness: 99 });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await fake.waitForRequests(1);
  for (const s of ['working', 'waiting', 'done', 'idle']) {
    store.setSessionState('s', s);
    await waitUntil(() => fake.requests.length > 1 && lastState(fake) === s, 2000, s);
  }
  const byState = fake.requests.slice(1).map((r) => r.json);
  assert.equal(fake.requests.length, 5);
  for (const r of fake.requests) {
    assert.equal(r.method, 'POST');
    assert.equal(r.url, '/json/state');
    assert.equal(r.headers['content-type'], 'application/json');
  }
  const expected = {
    working: [[47, 123, 255], 2],
    waiting: [[255, 176, 0], 0],
    done: [[34, 197, 94], 0],
    idle: [[58, 58, 58], 0],
  };
  ['working', 'waiting', 'done', 'idle'].forEach((s, i) => {
    const body = byState[i];
    assert.equal(body.on, true);
    assert.equal(body.bri, 99);
    assert.deepEqual(body.seg.col[0], expected[s][0], s);
    assert.equal(body.seg.fx, expected[s][1], s);
  });
  await mgr.close();
  store.close();
  await fake.close();
});

// El estado que se mandó, deducido del color (para esperar en el test).
function lastState(fake) {
  const col = fake.requests.at(-1).json.seg.col[0].join(',');
  return { '47,123,255': 'working', '255,176,0': 'waiting', '34,197,94': 'done', '58,58,58': 'idle' }[col];
}

test('WLED apagado al arrancar: reintenta y aplica el último estado cuando aparece', async (t) => {
  const port = await freePort();
  const store = new StateStore();
  t.after(() => store.close());
  const lines = [];
  const entry = makeEntry({ host: '127.0.0.1', port });
  const mgr = createAdapterManager({ store, entries: [entry], log: (l) => lines.push(l), retry: FAST }).start();
  t.after(() => mgr.close());
  store.setSessionState('s', 'waiting');
  await waitUntil(() => lines.some((l) => l.includes('conexión rechazada')));
  const fake = await startFakeHttp({ port });
  t.after(() => fake.close());
  await fake.waitForRequests(1, 3000);
  assert.deepEqual(fake.requests[0].json.seg.col[0], [255, 176, 0]);
  await waitUntil(() => lines.some((l) => l.includes('funcionando de nuevo')));
  assert.equal(lines.filter((l) => l.includes('conexión rechazada')).length, 1, 'el error no se repite en el log');
  await mgr.close();
  store.close();
  await fake.close();
});

test('respuesta HTTP 500 cuenta como error y se reintenta', async (t) => {
  const fake = await startFakeHttp({ status: 500 });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const lines = [];
  const mgr = createAdapterManager({
    store,
    entries: [makeEntry({ host: '127.0.0.1', port: fake.port })],
    log: (l) => lines.push(l),
    retry: FAST,
  }).start();
  t.after(() => mgr.close());
  await fake.waitForRequests(3);
  assert.ok(lines.some((l) => l.includes('HTTP 500')));
  fake.behavior.status = 200;
  await waitUntil(() => lines.some((l) => l.includes('funcionando de nuevo')));
  await mgr.close();
  store.close();
  await fake.close();
});

test('WLED que no contesta: timeout, y close() no deja nada colgado', async (t) => {
  const fake = await startFakeHttp({ hang: true });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const lines = [];
  const entry = { ...makeEntry({ host: '127.0.0.1', port: fake.port }), timeoutMs: 100 };
  const mgr = createAdapterManager({ store, entries: [entry], log: (l) => lines.push(l), retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => lines.some((l) => l.includes('sin respuesta en 100 ms')));
  await mgr.close();
  store.close();
  await fake.close();
});

test('dry-run: anota el JSON y no abre ninguna conexión', async (t) => {
  const fake = await startFakeHttp();
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const lines = [];
  const entry = makeEntry({ host: '127.0.0.1', port: fake.port }, { dryRun: true, log: (l) => lines.push(l) });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  store.setSessionState('s', 'working');
  await waitUntil(() => lines.some((l) => l.includes('"fx":2')));
  assert.match(lines[0], /^\(dry-run\) POST http:\/\/127\.0\.0\.1:\d+\/json\/state \{/);
  await mgr.close();
  store.close();
  assert.equal(fake.connections, 0);
  assert.equal(fake.requests.length, 0);
  await fake.close();
});
