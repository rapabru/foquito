// Traducción de eventos de hooks a cambios de estado (tabla de docs/http-contract.md).

const WAITING_NOTIFICATIONS = new Set([
  'permission_prompt',
  'elicitation_dialog',
  'elicitation_url_dialog',
  'agent_needs_input',
]);

const TOOL_EVENTS = new Set(['PostToolUse', 'PostToolUseFailure']);

/**
 * Decide qué hacer con un evento. Devuelve una de:
 *   { action: 'set', state }   cambia el estado de la sesión (la crea si hace falta)
 *   { action: 'remove' }       elimina la sesión
 *   { action: 'touch' }        solo actualiza lastSeen (si la sesión existe)
 *   { action: 'ignore' }       no hace nada
 */
export function actionForEvent(payload, { idlePromptIsWaiting = false } = {}) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { action: 'ignore' };
  }
  if (typeof payload.session_id !== 'string' || payload.session_id === '') {
    return { action: 'ignore' };
  }

  switch (payload.hook_event_name) {
    case 'SessionStart':
    case 'Interrupt':
      return { action: 'set', state: 'idle' };
    case 'UserPromptSubmit':
    case 'PostToolUse':
    case 'PostToolUseFailure':
      return { action: 'set', state: 'working' };
    case 'PermissionRequest':
    case 'StopFailure':
      return { action: 'set', state: 'waiting' };
    case 'Notification': {
      const type = payload.notification_type;
      if (WAITING_NOTIFICATIONS.has(type)) return { action: 'set', state: 'waiting' };
      if (type === 'idle_prompt') {
        return idlePromptIsWaiting ? { action: 'set', state: 'waiting' } : { action: 'ignore' };
      }
      return { action: 'touch' };
    }
    case 'Stop':
      return { action: 'set', state: 'done' };
    case 'SubagentStop':
      return { action: 'ignore' };
    case 'SessionEnd':
      return { action: 'remove' };
    default:
      return { action: 'touch' };
  }
}

/** Aplica un evento de hook al store. */
export function applyHookEvent(store, payload, options) {
  let decision = actionForEvent(payload, options);
  if (decision.action === 'ignore') return decision;
  const id = payload.session_id;
  const event = typeof payload.hook_event_name === 'string' ? payload.hook_event_name : undefined;
  const promptId = typeof payload.prompt_id === 'string' ? payload.prompt_id : null;
  const cancelled = promptId !== null && promptId === store.cancelledPrompt(id);
  // Un subagente en segundo plano sobrevive a la cancelación y sigue mandando eventos con el
  // prompt_id del turno cancelado.
  if (cancelled && TOOL_EVENTS.has(event)) decision = { action: 'touch' };
  const meta = { cwd: typeof payload.cwd === 'string' ? payload.cwd : undefined, event };
  if (decision.action === 'set') {
    store.setSessionState(id, decision.state, meta);
    if (event === 'Interrupt') store.setCancelledPrompt(id, promptId);
    // Si ese turno pide algo, sus herramientas vuelven a contar: si no, un permiso ya
    // contestado dejaría la luz en waiting.
    else if (cancelled) store.setCancelledPrompt(id, null);
  } else if (decision.action === 'remove') store.removeSession(id);
  else store.touch(id, meta);
  return decision;
}
