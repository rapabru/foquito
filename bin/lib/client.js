// Cliente HTTP mínimo del daemon (contrato en docs/http-contract.md).
//
// Usa node:http y no fetch: así las peticiones llevan solo `Host: 127.0.0.1:<port>`,
// sin `Origin` ni `Sec-Fetch-*`, igual que los hooks, y pasan el chequeo del daemon.

import http from 'node:http';
import { HOST } from '../../daemon/server.js';

export const DEFAULT_TIMEOUT_MS = 3000;

/** El daemon no contesta (apagado, puerto equivocado, timeout). */
export class DaemonUnreachableError extends Error {
  constructor(port, cause) {
    super(`el daemon no responde en http://${HOST}:${port} (${cause})`);
    this.port = port;
  }
}

/** El daemon contestó con un error HTTP o con algo que no es su JSON. */
export class DaemonResponseError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export const isAbort = (err) => err?.name === 'AbortError';

function describe(err) {
  if (err.code === 'ECONNREFUSED') return 'conexión rechazada';
  if (err.code === 'TIMEOUT') return 'tiempo de espera agotado';
  return err.code || err.message;
}

/**
 * Hace una petición y devuelve { status, json }. `body` se manda como JSON.
 * Un 2xx con JSON inválido, o cualquier status de error, lanza DaemonResponseError.
 */
export function request(port, method, path, { body, signal, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const headers = data === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) };
    // Con NODE_USE_ENV_PROXY, el agente global manda por HTTP_PROXY también lo que va
    // a 127.0.0.1; uno propio no.
    const req = http.request({ host: HOST, port, method, path, headers, signal, timeout: timeoutMs, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', (err) => reject(isAbort(err) ? err : new DaemonUnreachableError(port, describe(err))));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json;
        if (text !== '') {
          try {
            json = JSON.parse(text);
          } catch {
            reject(new DaemonResponseError(`lo que responde en http://${HOST}:${port} no parece el daemon de claude-light`, res.statusCode));
            return;
          }
        }
        if (res.statusCode < 200 || res.statusCode > 299) {
          const code = json && typeof json.error === 'string' ? ` (${json.error})` : '';
          reject(new DaemonResponseError(`el daemon respondió ${res.statusCode}${code}`, res.statusCode));
          return;
        }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })));
    req.on('error', (err) => reject(isAbort(err) ? err : new DaemonUnreachableError(port, describe(err))));
    // Sin esto, ante un 101 node corta el socket sin avisar y la promesa no terminaría nunca.
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      reject(new DaemonResponseError(`lo que responde en http://${HOST}:${port} no parece el daemon de claude-light`, res.statusCode));
    });
    req.end(data);
  });
}

function expectSnapshot(res, port) {
  const snap = res.json;
  if (!snap || typeof snap.state !== 'string' || !Array.isArray(snap.sessions)) {
    throw new DaemonResponseError(`lo que responde en http://${HOST}:${port} no parece el daemon de claude-light`, res.status);
  }
  return snap;
}

/** `GET /state`, con `?project=` si se pide. */
export async function getState(port, { project, signal } = {}) {
  const query = project ? `?project=${encodeURIComponent(project)}` : '';
  return expectSnapshot(await request(port, 'GET', `/state${query}`, { signal }), port);
}

/** `POST /state/:estado` con `session_id` y `cwd` opcionales en el cuerpo. */
export async function setState(port, state, { sessionId, cwd, signal } = {}) {
  const body = {};
  if (sessionId !== undefined) body.session_id = sessionId;
  if (cwd !== undefined) body.cwd = cwd;
  const res = await request(port, 'POST', `/state/${encodeURIComponent(state)}`, {
    body: Object.keys(body).length ? body : undefined,
    signal,
  });
  return expectSnapshot(res, port);
}

/** Cierra una sesión como lo haría su hook `SessionEnd` (el daemon la elimina). */
export async function endSession(port, sessionId, { signal } = {}) {
  await request(port, 'POST', '/hook', { body: { session_id: sessionId, hook_event_name: 'SessionEnd' }, signal });
}
