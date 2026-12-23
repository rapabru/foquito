// Fusión y retiro de los hooks propios en un objeto de settings.
// Funciones puras: no leen ni escriben archivos (eso está en settings-file.js).

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

export const HOOK_SCRIPT_NAME = 'claude-light-hook.mjs';
export const HOOK_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), HOOK_SCRIPT_NAME);
const HOOK_EXE_NAMES = ['claude-light-hook', 'claude-light-hook.exe'];

/** Segundos que la sesión espera como máximo al hook (el script corta solo a los 2 s). */
export const HOOK_TIMEOUT_SEC = 3;

// Eventos de la tabla del contrato que cambian el estado. SubagentStop no va
// porque el daemon lo ignora; el resto de eventos solo moverían lastSeen.
export const EVENTS = Object.freeze([
  { event: 'SessionStart' },
  { event: 'UserPromptSubmit' },
  { event: 'PermissionRequest' },
  {
    event: 'Notification',
    // idle_prompt va incluido para que idlePromptIsWaiting funcione sin reinstalar.
    matcher: 'permission_prompt|idle_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input',
  },
  { event: 'PostToolUse' },
  { event: 'PostToolUseFailure' },
  { event: 'Stop' },
  { event: 'StopFailure' },
  { event: 'SessionEnd' },
  { event: 'Interrupt' },
]);

/** Con `exe` (ruta del hook empaquetado) lo ejecuta directo; si no, corre `script` con node. */
export function buildHandler({ script = HOOK_SCRIPT, exe, port = 7777 } = {}) {
  const portArgs = ['--port', String(port)];
  return {
    type: 'command',
    command: exe ?? 'node',
    args: exe ? portArgs : [script, ...portArgs],
    timeout: HOOK_TIMEOUT_SEC,
  };
}

/** Un handler es nuestro si ejecuta el script del hook o el hook empaquetado, estén donde estén. */
export function isOurHandler(handler) {
  if (!handler || typeof handler !== 'object' || handler.type !== 'command') return false;
  if (HOOK_EXE_NAMES.includes(baseName(handler.command))) return true;
  return Array.isArray(handler.args) && baseName(handler.args[0]) === HOOK_SCRIPT_NAME;
}

// path.basename no sirve: en Mac no separa las rutas de Windows.
function baseName(file) {
  return typeof file === 'string' ? file.split(/[\\/]/).pop() : undefined;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function checkShape(settings) {
  if (!isPlainObject(settings)) throw new Error('settings.json debe ser un objeto JSON');
  if (settings.hooks === undefined) return;
  if (!isPlainObject(settings.hooks)) throw new Error('"hooks" en settings.json no es un objeto');
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) throw new Error(`"hooks.${event}" en settings.json no es una lista`);
  }
}

/** Quita nuestros handlers de una lista de grupos. Solo descarta los grupos que quedan vacíos por eso. */
function stripOurs(groups) {
  let removed = 0;
  const out = [];
  for (const group of groups) {
    if (!isPlainObject(group) || !Array.isArray(group.hooks)) {
      out.push(group);
      continue;
    }
    const kept = group.hooks.filter((h) => !isOurHandler(h));
    const n = group.hooks.length - kept.length;
    removed += n;
    if (n === 0) out.push(group);
    else if (kept.length > 0) out.push({ ...group, hooks: kept });
  }
  return { groups: out, removed };
}

/**
 * Suma un grupo propio en cada evento, sin tocar los demás grupos.
 * Idempotente: si ya está igual, no cambia nada. Si cambió (puerto, ruta del
 * repo), reemplaza el grupo viejo por el nuevo.
 * Interrupt solo se agrega con `interrupt: true` (ver claude-version.js); si ya estaba,
 * se mantiene al día como los demás.
 * Devuelve { settings, changes: [{ event, action: 'added' | 'updated' }] }.
 */
export function addHooks(input, options = {}) {
  checkShape(input);
  const settings = structuredClone(input);
  settings.hooks ??= {};
  const handler = buildHandler(options);
  const changes = [];

  for (const { event, matcher } of EVENTS) {
    const desired = matcher ? { matcher, hooks: [handler] } : { hooks: [handler] };
    const groups = settings.hooks[event] ?? [];
    const ours = groups.filter((g) => isPlainObject(g) && Array.isArray(g.hooks) && g.hooks.some(isOurHandler));
    if (event === 'Interrupt' && !options.interrupt && ours.length === 0) continue;
    if (ours.length === 1 && isDeepStrictEqual(ours[0], desired)) continue;
    const { groups: rest, removed } = stripOurs(groups);
    settings.hooks[event] = [...rest, desired];
    changes.push({ event, action: removed > 0 ? 'updated' : 'added' });
  }
  return { settings, changes };
}

/**
 * Saca solo nuestros handlers, en cualquier evento. Borra un grupo, un evento o
 * la clave `hooks` únicamente si quedan vacíos por haber sacado lo nuestro.
 * Devuelve { settings, changes: [{ event, action: 'removed', count }] }.
 */
export function removeHooks(input) {
  checkShape(input);
  const settings = structuredClone(input);
  const changes = [];
  if (!settings.hooks) return { settings, changes };

  for (const [event, groups] of Object.entries(settings.hooks)) {
    const { groups: rest, removed } = stripOurs(groups);
    if (removed === 0) continue;
    changes.push({ event, action: 'removed', count: removed });
    if (rest.length > 0) settings.hooks[event] = rest;
    else delete settings.hooks[event];
  }
  if (changes.length > 0 && Object.keys(settings.hooks).length === 0) delete settings.hooks;
  return { settings, changes };
}
