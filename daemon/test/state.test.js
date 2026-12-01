import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { StateStore, projectName, isState, filterSnapshot, parseProjectFilter } from '../state.js';

function clock(start = Date.parse('2026-11-20T18:00:00Z')) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => (t += ms);
  return now;
}

test('sin sesiones el estado global es idle', () => {
  const store = new StateStore();
  const snap = store.snapshot();
  assert.equal(snap.state, 'idle');
  assert.equal(snap.seq, 0);
  assert.deepEqual(snap.sessions, []);
  store.close();
});

test('prioridad waiting > working > done > idle', () => {
  const now = clock();
  const store = new StateStore({ now });
  store.setSessionState('a', 'idle');
  assert.equal(store.state, 'idle');
  store.setSessionState('b', 'done');
  assert.equal(store.state, 'done');
  store.setSessionState('c', 'working');
  assert.equal(store.state, 'working');
  store.setSessionState('d', 'waiting');
  assert.equal(store.state, 'waiting');
  store.removeSession('d');
  assert.equal(store.state, 'working');
  store.close();
});

test('seq sube con cada cambio y no con repeticiones', () => {
  const store = new StateStore();
  const seen = [];
  store.on('change', (s) => seen.push(s.seq));
  store.setSessionState('a', 'working');
  store.setSessionState('a', 'working');
  store.setSessionState('a', 'waiting');
  store.touch('a');
  assert.deepEqual(seen, [1, 2]);
  assert.equal(store.seq, 2);
  store.close();
});

test('since global solo cambia cuando cambia el estado global', () => {
  const now = clock();
  const store = new StateStore({ now });
  now.advance(1000);
  store.setSessionState('a', 'working');
  const first = store.snapshot().since;
  now.advance(1000);
  store.setSessionState('b', 'idle'); // el global sigue en working
  assert.equal(store.snapshot().since, first);
  now.advance(1000);
  store.setSessionState('b', 'waiting');
  assert.notEqual(store.snapshot().since, first);
  store.close();
});

test('cwd da el nombre del proyecto y cambiarlo cuenta como cambio', () => {
  const store = new StateStore();
  store.setSessionState('a', 'working', { cwd: '/Users/yo/dev/mi-proyecto', event: 'UserPromptSubmit' });
  const [s] = store.snapshot().sessions;
  assert.equal(s.project, 'mi-proyecto');
  assert.equal(s.cwd, '/Users/yo/dev/mi-proyecto');
  assert.equal(s.lastEvent, 'UserPromptSubmit');
  const seq = store.seq;
  store.touch('a', { cwd: '/Users/yo/dev/otro' });
  assert.equal(store.seq, seq + 1);
  assert.equal(store.snapshot().sessions[0].project, 'otro');
  store.close();
});

test('projectName entiende rutas de Mac y de Windows', () => {
  assert.equal(projectName('/Users/yo/dev/app'), 'app');
  assert.equal(projectName('/Users/yo/dev/app/'), 'app');
  assert.equal(projectName('C:\\Users\\yo\\dev\\app'), 'app');
  assert.equal(projectName('C:\\Users\\yo\\dev\\app\\'), 'app');
  assert.equal(projectName('/'), '/');
  assert.equal(projectName(''), null);
  assert.equal(projectName(undefined), null);
});

test('isState', () => {
  for (const s of ['idle', 'working', 'waiting', 'done']) assert.ok(isState(s));
  for (const s of ['busy', '', 'toString', undefined]) assert.ok(!isState(s));
});

test('sesiones ordenadas por prioridad y luego por lastSeen descendente', () => {
  const now = clock();
  const store = new StateStore({ now });
  store.setSessionState('w1', 'working');
  now.advance(10);
  store.setSessionState('i1', 'idle');
  now.advance(10);
  store.setSessionState('w2', 'working');
  now.advance(10);
  store.setSessionState('q1', 'waiting');
  assert.deepEqual(
    store.snapshot().sessions.map((s) => s.id),
    ['q1', 'w2', 'w1', 'i1'],
  );
  store.close();
});

test('done pasa a idle tras doneToIdleMs', async () => {
  const store = new StateStore({ doneToIdleMs: 40 });
  store.setSessionState('a', 'done');
  assert.equal(store.state, 'done');
  await sleep(80);
  assert.equal(store.state, 'idle');
  assert.equal(store.snapshot().sessions[0].state, 'idle');
  store.close();
});

test('salir de done cancela el temporizador', async () => {
  const store = new StateStore({ doneToIdleMs: 40 });
  store.setSessionState('a', 'done');
  store.setSessionState('a', 'working');
  await sleep(80);
  assert.equal(store.state, 'working');
  store.close();
});

test('repetir done no reinicia el temporizador', async () => {
  const store = new StateStore({ doneToIdleMs: 60 });
  store.setSessionState('a', 'done');
  await sleep(35);
  store.setSessionState('a', 'done');
  await sleep(45);
  assert.equal(store.state, 'idle');
  store.close();
});

test('sweep: working colgado pasa a idle tras staleWorkingMs', () => {
  const now = clock();
  const store = new StateStore({ now, staleWorkingMs: 1000, sessionTimeoutMs: 5000 });
  store.setSessionState('a', 'working');
  store.setSessionState('b', 'waiting');
  now.advance(999);
  assert.equal(store.sweep(), false);
  now.advance(1);
  assert.equal(store.sweep(), true);
  const byId = Object.fromEntries(store.snapshot().sessions.map((s) => [s.id, s.state]));
  assert.deepEqual(byId, { a: 'idle', b: 'waiting' }); // waiting no se toca
  store.close();
});

test('sweep: los latidos mantienen viva una sesión en working', () => {
  const now = clock();
  const store = new StateStore({ now, staleWorkingMs: 1000, sessionTimeoutMs: 5000 });
  store.setSessionState('a', 'working');
  now.advance(800);
  store.setSessionState('a', 'working'); // PostToolUse
  now.advance(800);
  store.sweep();
  assert.equal(store.state, 'working');
  store.close();
});

test('sweep: elimina sesiones sin eventos tras sessionTimeoutMs', () => {
  const now = clock();
  const store = new StateStore({ now, staleWorkingMs: 1000, sessionTimeoutMs: 5000 });
  store.setSessionState('a', 'waiting');
  store.setSessionState('b', 'idle');
  now.advance(4000);
  store.touch('b');
  now.advance(1000);
  store.sweep();
  assert.deepEqual(store.snapshot().sessions.map((s) => s.id), ['b']);
  assert.equal(store.state, 'idle');
  store.close();
});

test('removeSession de una sesión inexistente no emite cambio', () => {
  const store = new StateStore();
  let changes = 0;
  store.on('change', () => changes++);
  assert.equal(store.removeSession('nada'), false);
  assert.equal(changes, 0);
  store.close();
});

test('touch no crea sesiones', () => {
  const store = new StateStore();
  assert.equal(store.touch('x'), false);
  assert.equal(store.snapshot().sessions.length, 0);
  store.close();
});

test('filterSnapshot calcula el estado y el since solo con las sesiones del proyecto', () => {
  let t = 1000;
  const store = new StateStore({ now: () => t });
  store.setSessionState('a', 'working', { cwd: '/x/app' });
  t = 2000;
  store.setSessionState('b', 'waiting', { cwd: '/x/web' });
  t = 3000;
  store.setSessionState('c', 'working', { cwd: 'C:\\y\\App' });
  const snap = store.snapshot();
  assert.equal(filterSnapshot(snap, null), snap);
  const v = filterSnapshot(snap, 'app');
  assert.equal(v.state, 'working');
  assert.equal(v.since, new Date(1000).toISOString());
  assert.equal(v.seq, snap.seq);
  assert.deepEqual(v.sessions.map((s) => s.id).sort(), ['a', 'c']);
  assert.deepEqual(filterSnapshot(snap, 'nada').sessions, []);
  store.close();
});

test('parseProjectFilter', () => {
  assert.equal(parseProjectFilter(null), null);
  assert.equal(parseProjectFilter('  '), null);
  assert.equal(parseProjectFilter(' app '), 'app');
});
