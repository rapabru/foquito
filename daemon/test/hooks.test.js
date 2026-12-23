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
