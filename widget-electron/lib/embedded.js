// El daemon adentro de la app: carpeta de datos, arranque y cierre.

import path from 'node:path';

/** Carpeta de datos a fijar, o null si se deja la de Electron. */
export function userDataOverride({ embedded, hasUserDataDir, appData }) {
  return embedded && !hasUserDataDir ? path.join(appData, 'claude-light') : null;
}

export function isClaudeLight(health) {
  return health?.ok === true && health?.name === 'claude-light';
}

/** Si lo que escucha en `port` es un daemon de claude-light. */
export async function probeHealth(port, { timeoutMs = 1500 } = {}) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return isClaudeLight(await res.json());
  } catch {
    return false;
  }
}

/**
 * Arranca el daemon con `start()`; si el puerto está ocupado, `probe()` dice si es otro
 * claude-light. Devuelve `{ mode, daemon?, error? }`, con `mode`:
 * 'own' (el propio), 'external' (uno que ya corría), 'blocked' (el puerto es de otro
 * programa) o 'failed'.
 */
export async function bringUpDaemon({ start, probe }) {
  try {
    return { mode: 'own', daemon: await start() };
  } catch (err) {
    if (err.code !== 'EADDRINUSE') return { mode: 'failed', error: err.message };
    return { mode: (await probe()) ? 'external' : 'blocked' };
  }
}

/** Cierra el daemon, pero no espera más de `ms`: un hardware colgado no puede impedir salir. */
export function closeWithin(daemon, ms) {
  return Promise.race([daemon.close().catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);
}
