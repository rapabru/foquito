// El daemon adentro de la app: carpeta de datos, arranque y cierre.

import http from 'node:http';
import path from 'node:path';

/** Carpeta de datos a fijar, o null si se deja la de Electron. */
export function userDataOverride({ embedded, hasUserDataDir, appData }) {
  return embedded && !hasUserDataDir ? path.join(appData, 'claude-light') : null;
}

/** Normalizado, para comparar con la dirección de una página: Chromium no escribe el puerto 80. */
export const daemonOrigin = (port) => new URL(`http://127.0.0.1:${port}`).origin;

export function isClaudeLight(health) {
  return health?.ok === true && health?.name === 'claude-light';
}

/** Si lo que escucha en `port` es un daemon de claude-light. */
export function probeHealth(port, { timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    // node:http con agente propio y no fetch: con NODE_USE_ENV_PROXY, fetch pasa por HTTP_PROXY.
    const options = { host: '127.0.0.1', port, path: '/health', agent: false, signal: AbortSignal.timeout(timeoutMs) };
    const req = http.get(options, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('error', () => resolve(false));
      res.on('end', () => {
        // Una redirección no cuenta, aunque su cuerpo parezca el del daemon.
        if (res.statusCode >= 300 && res.statusCode < 400) return resolve(false);
        try {
          resolve(isClaudeLight(JSON.parse(body)));
        } catch {
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
    // Sin esto, ante un 101 node corta el socket sin avisar y la promesa no terminaría nunca.
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      resolve(false);
    });
  });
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
