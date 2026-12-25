// Busca el daemon de la app empaquetada, que tiene su propio config.json en su
// carpeta de datos, no en la del repo.

import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, DEFAULTS } from '../../daemon/config.js';
import { HOST } from '../../daemon/server.js';
import { userDataOverride, isClaudeLight } from '../../widget-electron/lib/embedded.js';
import { request, isAbort, DEFAULT_TIMEOUT_MS } from './client.js';

const HEALTH_TIMEOUT_MS = 1500;

/** Carpeta de datos de la app empaquetada, o null donde no hay app (Linux). */
export function appDataDir({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  let appData;
  if (platform === 'darwin') appData = path.join(home, 'Library', 'Application Support');
  else if (platform === 'win32') appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  else return null;
  return userDataOverride({ embedded: true, hasUserDataDir: false, appData });
}

/** Si `port` rechaza la conexión. Un timeout u otro error no cuenta como rechazo. */
export function refusesConnection(port, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: HOST, port, signal });
    const settle = (refused) => {
      socket.destroy();
      resolve(refused);
    };
    socket.setTimeout(DEFAULT_TIMEOUT_MS, () => settle(false));
    socket.on('connect', () => settle(false));
    socket.on('error', (err) => (isAbort(err) ? reject(err) : settle(err.code === 'ECONNREFUSED')));
  });
}

async function isDaemon(port, signal) {
  signal?.throwIfAborted();
  // El timeout de `request` es por inactividad: un programa ajeno que manda de a
  // poco lo esquivaría. Este tope es para toda la consulta.
  const limit = new AbortController();
  const stop = () => limit.abort();
  const timer = setTimeout(stop, HEALTH_TIMEOUT_MS);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    return isClaudeLight((await request(port, 'GET', '/health', { signal: limit.signal })).json);
  } catch {
    signal?.throwIfAborted();
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** Puerto de la app si es otro que `defaultPort` y ahí contesta un claude-light; si no, null. */
export async function findAppPort({ defaultPort, platform, env, home, signal }) {
  const dataDir = appDataDir({ platform, env, home });
  if (!dataDir) return null;
  let port;
  try {
    port = loadConfig({ dataDir, env: {} }).port;
  } catch {
    return null;
  }
  // Con 0 el sistema elige el puerto, y node:http lo tomaría como el 80. DEFAULTS.port
  // es lo que da un config sin puerto: con otro `defaultPort` (tests) tampoco se prueba.
  if ([0, DEFAULTS.port, defaultPort].includes(port)) return null;
  return (await isDaemon(port, signal)) ? port : null;
}
