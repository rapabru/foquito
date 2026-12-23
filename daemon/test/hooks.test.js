import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionForEvent, applyHookEvent } from '../hooks.js';
import { StateStore } from '../state.js';

const ev = (hook_event_name, extra = {}) => ({ session_id: 's1', cwd: '/dev/app', hook_event_name, ...extra });

test('tabla evento → acción del contrato', () => {
  const cases = [
    [ev('SessionStart', { source: 'startup' }), { action: 'set', state: 'idle' }],
    [ev('UserPromptSubmit'), { action: 'set', state: 'working' }],
    [ev('PermissionRequest'), { action: 'set', state: 'waiting' }],
    [ev('Notification', { notification_type: 'permission_prompt' }), { action: 'set', state: 'waiting' }],
    [ev('Notification', { notification_type: 'elicitation_dialog' }), { action: 'set', state: 'waiting' }],
    [ev('Notification', { notification_type: 'elicitation_url_dialog' }), { action: 'set', state: 'waiting' }],
    [ev('Notification', { notification_type: 'agent_needs_input' }), { action: 'set', state: 'waiting' }],
    [ev('Notification', { notification_type: 'idle_prompt' }), { action: 'ignore' }],
    [ev('Notification', { notification_type: 'auth_success' }), { action: 'touch' }],
    [ev('PostToolUse'), { action: 'set', state: 'working' }],
    [ev('PostToolUseFailure'), { action: 'set', state: 'working' }],
    [ev('Stop'), { action: 'set', state: 'done' }],
    [ev('StopFailure', { error: 'rate_limit' }), { action: 'set', state: 'waiting' }],
    [ev('Interrupt', { source: 'user', reason: 'stop' }), { action: 'set', state: 'idle' }],
    [ev('Interrupt', { source: 'user', reason: 'permission_denied' }), { action: 'set', state: 'idle' }],
    [ev('Interrupt', { source: 'system', reason: 'other' }), { action: 'set', state: 'idle' }],
    [ev('Interrupt'), { action: 'set', state: 'idle' }],
    [ev('SubagentStop'), { action: 'ignore' }],
    [ev('SessionEnd', { reason: 'exit' }), { action: 'remove' }],
    [ev('PreToolUse'), { action: 'touch' }],
    [ev('EventoNuevo'), { action: 'touch' }],
  ];
  for (const [payload, expected] of cases) {
    assert.deepEqual(actionForEvent(payload), expected, payload.hook_event_name);
  }
});

test('idle_prompt cuenta como waiting con idlePromptIsWaiting', () => {
  assert.deepEqual(
    actionForEvent(ev('Notification', { notification_type: 'idle_prompt' }), { idlePromptIsWaiting: true }),
    { action: 'set', state: 'waiting' },
  );
});

test('sin session_id o con un cuerpo que no es objeto se ignora', () => {
  for (const p of [null, [], 'x', 3, {}, { hook_event_name: 'Stop' }, { session_id: '', hook_event_name: 'Stop' }]) {
    assert.deepEqual(actionForEvent(p), { action: 'ignore' });
  }
});

test('flujo completo de una sesión', () => {
  const store = new StateStore();
  const step = (payload) => {
    applyHookEvent(store, payload);
    return store.snapshot();
  };
  assert.equal(step(ev('SessionStart')).sessions[0].state, 'idle');
  assert.equal(step(ev('UserPromptSubmit')).state, 'working');
  assert.equal(step(ev('PermissionRequest')).state, 'waiting');
  assert.equal(step(ev('PostToolUse')).state, 'working');
  const done = step(ev('Stop'));
  assert.equal(done.state, 'done');
  assert.equal(done.sessions[0].project, 'app');
  assert.equal(done.sessions[0].lastEvent, 'Stop');
  assert.equal(step(ev('SessionEnd')).sessions.length, 0);
  store.close();
});

test('Interrupt apaga la luz desde working y desde waiting, y un pedido nuevo la vuelve a prender', () => {
  const store = new StateStore();
  const step = (payload) => {
    applyHookEvent(store, payload);
    return store.state;
  };
  step(ev('SessionStart'));
  assert.equal(step(ev('UserPromptSubmit')), 'working');
  assert.equal(step(ev('Interrupt', { source: 'user', reason: 'stop' })), 'idle');
  assert.equal(step(ev('UserPromptSubmit')), 'working');
  assert.equal(step(ev('PermissionRequest')), 'waiting');
  assert.equal(step(ev('Interrupt', { source: 'user', reason: 'permission_denied' })), 'idle');
  assert.equal(step(ev('UserPromptSubmit')), 'working');
  assert.equal(step(ev('Stop')), 'done');
  store.close();
});

test('después de Interrupt, una herramienta del turno cancelado no vuelve a prender la luz', () => {
  const store = new StateStore();
  const step = (payload) => {
    applyHookEvent(store, payload);
    return store.state;
  };
  step(ev('UserPromptSubmit', { prompt_id: 'p1' }));
  assert.equal(step(ev('Interrupt', { reason: 'stop', prompt_id: 'p1' })), 'idle');
  assert.equal(step(ev('PostToolUse', { prompt_id: 'p1', agent_id: 'a1' })), 'idle');
  assert.equal(step(ev('PostToolUseFailure', { prompt_id: 'p1' })), 'idle');
  assert.equal(store.snapshot().sessions[0].lastEvent, 'PostToolUseFailure', 'cuenta como actividad');

  // Un mensaje en cola arranca un turno nuevo sin otro UserPromptSubmit.
  assert.equal(step(ev('PostToolUse', { prompt_id: 'p2' })), 'working');
  assert.equal(step(ev('Stop', { prompt_id: 'p2' })), 'done');
  assert.equal(step(ev('PostToolUse', { prompt_id: 'p1' })), 'done');
  assert.equal(step(ev('UserPromptSubmit', { prompt_id: 'p3' })), 'working');
  store.close();
});

test('un pedido con el mismo prompt_id que el cancelado también prende la luz', () => {
  const store = new StateStore();
  for (const name of ['UserPromptSubmit', 'Interrupt', 'UserPromptSubmit']) applyHookEvent(store, ev(name, { prompt_id: 'p1' }));
  assert.equal(store.state, 'working');
  applyHookEvent(store, ev('PermissionRequest', { prompt_id: 'p1' }));
  applyHookEvent(store, ev('PostToolUse', { prompt_id: 'p1' }));
  assert.equal(store.state, 'working');
  store.close();
});

test('un permiso del turno cancelado, ya contestado, no deja la luz en waiting', () => {
  const store = new StateStore();
  for (const name of ['UserPromptSubmit', 'Interrupt', 'PermissionRequest']) applyHookEvent(store, ev(name, { prompt_id: 'p1' }));
  assert.equal(store.state, 'waiting');
  applyHookEvent(store, ev('PostToolUse', { prompt_id: 'p1' }));
  assert.equal(store.state, 'working');
  store.close();
});

test('sin prompt_id, o en otra sesión, no se ignora ninguna herramienta', () => {
  const store = new StateStore();
  applyHookEvent(store, ev('Interrupt'));
  applyHookEvent(store, ev('PostToolUse'));
  assert.equal(store.state, 'working');
  applyHookEvent(store, ev('Interrupt', { prompt_id: 'p1' }));
  applyHookEvent(store, ev('PostToolUse', { session_id: 's2', prompt_id: 'p1' }));
  assert.equal(store.state, 'working');
  store.close();
});

test('un evento "otro" solo actualiza lastSeen y lastEvent', () => {
  const store = new StateStore();
  applyHookEvent(store, ev('UserPromptSubmit'));
  const seq = store.seq;
  applyHookEvent(store, ev('PreToolUse'));
  assert.equal(store.seq, seq);
  assert.equal(store.snapshot().sessions[0].lastEvent, 'PreToolUse');
  assert.equal(store.state, 'working');
  store.close();
});

test('los eventos ignorados no tocan la sesión', () => {
  const store = new StateStore();
  applyHookEvent(store, ev('UserPromptSubmit'));
  applyHookEvent(store, ev('SubagentStop'));
  applyHookEvent(store, ev('Notification', { notification_type: 'idle_prompt' }));
  assert.equal(store.snapshot().sessions[0].lastEvent, 'UserPromptSubmit');
  store.close();
});
