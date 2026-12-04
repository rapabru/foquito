import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { StateStore } from '../state.js';
import { createAdapterManager, targetFor } from '../adapters/manager.js';
import { createDaemon } from '../server.js';
import { normalizeConfig, DEFAULTS } from '../config.js';
import { waitUntil } from '../../scripts/fake-hardware.js';

const FAST = { baseMs: 20, maxMs: 80, factor: 2 };

/** Adaptador en memoria: anota las llamadas; `behavior(state)` decide qué hace setState. */
function fakeAdapter(name, { behavior, timeoutMs = 300, project = null, colors = DEFAULTS.colors } = {}) {
  const calls = [];
  const adapter = {
    inits: 0,
    closes: 0,
    async init() {
      adapter.inits++;
    },
    async setState(state, info) {
      calls.push({ state, info });
      if (behavior) return behavior(state, info, calls.length);
    },
    async close() {
      adapter.closes++;
    },
  };
  let invalidate = () => {};
  const entry = {
    name,
    adapter,
    project,
    colors,
    timeoutMs,
    bindInvalidate: (fn) => (invalidate = fn),
  };
  return { entry, adapter, calls, states: () => calls.map((c) => c.state), invalidate: () => invalidate() };
}

function logger() {
  const lines = [];
  const log = (m) => lines.push(m);
  log.lines = lines;
  return log;
}

test('targetFor: color, rgb y proyecto; con filtro usa filterSnapshot', (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  store.setSessionState('a', 'working', { cwd: '/x/web' });
  store.setSessionState('b', 'waiting', { cwd: '/x/api' });
  const snap = store.snapshot();
  const global = targetFor(snap, { project: null, colors: DEFAULTS.colors });
  assert.equal(global.state, 'waiting');
  assert.deepEqual(global.info, { color: '#ffb000', rgb: [255, 176, 0], project: 'api' });
  const web = targetFor(snap, { project: 'WEB', colors: { ...DEFAULTS.colors, working: '#00f' } });
  assert.equal(web.state, 'working');
  assert.deepEqual(web.info, { color: '#0000ff', rgb: [0, 0, 255], project: 'WEB' });
  const otro = targetFor(snap, { project: 'otro', colors: DEFAULTS.colors });
  assert.equal(otro.state, 'idle');
  store.close();
});

test('aplica el estado inicial y cada cambio; init una sola vez; close libera', async (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  const a = fakeAdapter('a');
  const mgr = createAdapterManager({ store, entries: [a.entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => a.calls.length === 1);
  assert.equal(a.states()[0], 'idle');
  for (const s of ['working', 'waiting', 'done', 'idle']) {
    store.setSessionState('s1', s);
    await waitUntil(() => a.states().at(-1) === s, 2000, s);
  }
  assert.deepEqual(a.states(), ['idle', 'working', 'waiting', 'done', 'idle']);
  assert.equal(a.adapter.inits, 1);
  // un cambio que no altera estado ni proyecto no se reenvía
  store.touch('s1', { event: 'PreToolUse' });
  store.setSessionState('s2', 'idle');
  await sleep(30);
  assert.equal(a.calls.length, 5);
  await mgr.close();
  assert.equal(a.adapter.closes, 1);
  store.setSessionState('s1', 'working');
  await sleep(30);
  assert.equal(a.calls.length, 5, 'después de close no se llama más');
  store.close();
});

test('adaptador con "project" sigue solo a ese proyecto', async (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  const web = fakeAdapter('web', { project: 'web' });
  const all = fakeAdapter('all');
  const mgr = createAdapterManager({ store, entries: [web.entry, all.entry], retry: FAST }).start();
  t.after(() => mgr.close());
  store.setSessionState('a', 'waiting', { cwd: '/p/api' });
  await waitUntil(() => all.states().at(-1) === 'waiting');
  await sleep(20);
  assert.deepEqual(web.states(), ['idle']);
  store.setSessionState('b', 'working', { cwd: '/p/web' });
  await waitUntil(() => web.states().at(-1) === 'working');
  assert.equal(web.calls.at(-1).info.project, 'web');
  await mgr.close();
  store.close();
});

test('coalescencia: con una llamada en curso solo se aplica el último estado', async (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  let release;
  const gate = new Promise((r) => (release = r));
  const a = fakeAdapter('lento', { behavior: (s, i, n) => (n === 2 ? gate : undefined), timeoutMs: 2000 });
  const mgr = createAdapterManager({ store, entries: [a.entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => a.calls.length === 1);
  store.setSessionState('s', 'working');
  await waitUntil(() => a.calls.length === 2); // queda colgado en el gate
  store.setSessionState('s', 'waiting');
  store.setSessionState('s', 'done');
  await sleep(5);
  store.setSessionState('s', 'idle');
  store.setSessionState('s', 'waiting');
  await sleep(20);
  assert.equal(a.calls.length, 2, 'no se llama mientras hay una en curso');
  release();
  await waitUntil(() => a.calls.length === 3);
  await sleep(40);
  assert.deepEqual(a.states(), ['idle', 'working', 'waiting']);
  await mgr.close();
  store.close();
});

test('cambios síncronos seguidos se juntan en una sola llamada', async (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  const a = fakeAdapter('a');
  const mgr = createAdapterManager({ store, entries: [a.entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => a.calls.length === 1);
  store.setSessionState('s', 'working');
  store.setSessionState('s', 'done');
  store.setSessionState('s', 'waiting');
  await waitUntil(() => a.calls.length >= 2);
  await sleep(30);
  assert.deepEqual(a.states(), ['idle', 'waiting']);
  await mgr.close();
  store.close();
});

test('un adaptador que tira excepción no afecta a otro; el error se anota una vez y se reintenta', async (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  const log = logger();
  const bad = fakeAdapter('roto', {
    behavior: () => {
      throw new Error('se rompió');
    },
  });
  // init que lanza de forma síncrona: también queda aislado
  const badInit = fakeAdapter('init-roto');
  badInit.adapter.init = () => {
    throw new TypeError('init síncrono');
  };
  const good = fakeAdapter('bueno');
  const mgr = createAdapterManager({ store, entries: [bad.entry, badInit.entry, good.entry], log, retry: FAST }).start();
  t.after(() => mgr.close());
  store.setSessionState('s', 'working');
  await waitUntil(() => good.states().at(-1) === 'working');
  await waitUntil(() => bad.calls.length >= 4, 3000, 'reintentos');
  const errLines = log.lines.filter((l) => l.startsWith('[roto] error: se rompió'));
  assert.equal(errLines.length, 1, `se anota una vez: ${JSON.stringify(log.lines)}`);
  assert.equal(log.lines.filter((l) => l.includes('[init-roto] error: init: ') || l.includes('[init-roto] error: init síncrono')).length, 1);
  assert.equal(badInit.calls.length, 0);
  assert.equal(mgr.status().roto.lastError, 'se rompió');
  await mgr.close();
  store.close();
});

test('falla al principio y después anda: aplica el último estado y avisa que se recuperó', async (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  const log = logger();
  let up = false;
  const a = fakeAdapter('a', {
    behavior: () => {
      if (!up) throw new Error('conexión rechazada');
    },
  });
  const mgr = createAdapterManager({ store, entries: [a.entry], log, retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => a.calls.length >= 2);
  store.setSessionState('s', 'waiting');
  up = true;
  await waitUntil(() => mgr.status().a.applied);
  assert.equal(a.states().at(-1), 'waiting');
  assert.equal(log.lines.filter((l) => l.includes('error: conexión rechazada')).length, 1);
  assert.equal(log.lines.filter((l) => l.includes('funcionando de nuevo')).length, 1);
  await mgr.close();
  store.close();
});

test('un adaptador colgado no frena a los otros ni al servidor HTTP', async (t) => {
  const config = normalizeConfig({ port: 0 });
  const daemon = createDaemon({ config });
  t.after(() => daemon.close());
  const port = await daemon.listen(0);
  const log = logger();
  const hung = fakeAdapter('colgado', { behavior: () => new Promise(() => {}), timeoutMs: 100 });
  const good = fakeAdapter('bueno');
  const mgr = createAdapterManager({ store: daemon.store, entries: [hung.entry, good.entry], log, retry: FAST }).start();
  t.after(() => mgr.close());
  daemon.store.setSessionState('s', 'working');
  await waitUntil(() => good.states().at(-1) === 'working');
  const health = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/health' }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    }).on('error', reject);
  });
  assert.equal(health, 200);
  daemon.store.setSessionState('s', 'done');
  await waitUntil(() => good.states().at(-1) === 'done');
  await waitUntil(() => log.lines.some((l) => l.includes('[colgado] error: setState: sin respuesta en 100 ms')));
  await mgr.close();
  await daemon.close();
});

test('el timeout aborta la señal que recibe el adaptador', async (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  let aborted = false;
  const a = fakeAdapter('a', {
    timeoutMs: 50,
    behavior: (s, info) =>
      new Promise((resolve, reject) => {
        info.signal.addEventListener('abort', () => {
          aborted = true;
          reject(new Error('abortado'));
        });
      }),
  });
  const mgr = createAdapterManager({ store, entries: [a.entry], retry: { baseMs: 5000 } }).start();
  t.after(() => mgr.close());
  await waitUntil(() => aborted);
  await mgr.close();
  store.close();
});

test('invalidate() vuelve a aplicar el estado actual', async (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  const a = fakeAdapter('a');
  const mgr = createAdapterManager({ store, entries: [a.entry], retry: FAST }).start();
  t.after(() => mgr.close());
  store.setSessionState('s', 'waiting');
  await waitUntil(() => a.states().at(-1) === 'waiting');
  const n = a.calls.length;
  a.invalidate();
  await waitUntil(() => a.calls.length === n + 1);
  assert.equal(a.states().at(-1), 'waiting');
  await mgr.close();
  store.close();
});

test('close() termina aunque un adaptador cuelgue al cerrar, y cancela reintentos pendientes', async (t) => {
  const store = new StateStore();
  t.after(() => store.close());
  const log = logger();
  const a = fakeAdapter('a', {
    behavior: () => {
      throw new Error('x');
    },
  });
  a.adapter.close = () => new Promise(() => {});
  const mgr = createAdapterManager({ store, entries: [a.entry], log, retry: { baseMs: 60_000 }, closeTimeoutMs: 50 }).start();
  t.after(() => mgr.close());
  await waitUntil(() => a.calls.length === 1);
  const t0 = Date.now();
  await mgr.close();
  assert.ok(Date.now() - t0 < 1000);
  assert.ok(log.lines.some((l) => l.includes('al cerrar: close: sin respuesta en 50 ms')));
  store.close();
});

test('un log que tira excepciones no frena al adaptador ni deja rechazos sin manejar', async (t) => {
  const rejections = [];
  const onRejection = (reason) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));
  const store = new StateStore();
  t.after(() => store.close());
  const a = fakeAdapter('a', {
    behavior: (state, info, n) => {
      if (n === 1) throw new Error('primera falla');
    },
  });
  const log = () => {
    throw new Error('log roto');
  };
  const manager = createAdapterManager({ store, entries: [a.entry], log, retry: FAST }).start();
  t.after(() => manager.close());
  await waitUntil(() => a.calls.length >= 2, 2000, 'el reintento tras la falla');
  assert.doesNotThrow(() => store.setSessionState('s', 'working'));
  await waitUntil(() => a.states().at(-1) === 'working', 2000, 'working');
  await sleep(20);
  assert.deepEqual(rejections, []);
});
