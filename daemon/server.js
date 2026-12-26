// Servidor HTTP del daemon (contrato en docs/http-contract.md).

import http from 'node:http';
import { StateStore, STATES, isState, filterSnapshot, parseProjectFilter } from './state.js';
import { applyHookEvent } from './hooks.js';
import { renderWidget, parseWidgetSize } from './widget.js';

export const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 10 * 1024 * 1024; // los PostToolUse pueden traer salidas largas
const SSE_RETRY_MS = 2000;
const SSE_MAX_PENDING_BYTES = 1024 * 1024; // lo que un cliente de /events puede tener sin leer
// Un snapshot más grande que esto va de a uno: con dos seguidos, quien sí lee podría pasar el tope.
const SSE_ONE_AT_A_TIME_BYTES = SSE_MAX_PENDING_BYTES / 4;

class HttpError extends Error {
  constructor(status, code, extra) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

function hasBody(req) {
  if (req.headers['transfer-encoding']) return true;
  const len = req.headers['content-length'];
  return len !== undefined && Number(len) > 0;
}

function isJsonType(req) {
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  return type === 'application/json';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      if (tooLarge) reject(new HttpError(413, 'payload_too_large'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

/** Lee el cuerpo de un POST: exige JSON o ningún cuerpo. Devuelve `undefined` si no hay cuerpo. */
async function readJsonBody(req) {
  if (!hasBody(req)) return undefined;
  if (!isJsonType(req)) throw new HttpError(415, 'unsupported_media_type');
  const text = await readBody(req);
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

/**
 * Crea el daemon. No escucha hasta llamar a `listen()`.
 * Opciones: `config` (ver config.js), `version`, `pingIntervalMs` y `store` (para tests).
 */
export function createDaemon({ config, version = '0.0.0', pingIntervalMs = 15_000, store } = {}) {
  const startedAt = Date.now();
  const ownStore = !store;
  store ??= new StateStore({
    doneToIdleMs: config.doneToIdleMs,
    sessionTimeoutMs: config.sessionTimeoutMs,
    staleWorkingMs: config.staleWorkingMs,
  });

  const sseClients = new Set();
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) sendJson(res, err.status, { error: err.code, ...err.extra });
      else sendJson(res, 500, { error: 'internal_error' });
    });
  });

  function boundPort() {
    const addr = server.address();
    return addr && typeof addr === 'object' ? addr.port : config.port;
  }

  // Frena peticiones que vengan de páginas web: Origin ajeno (contrato), y además
  // Host distinto de loopback (DNS rebinding) y Sec-Fetch-Site de otro sitio
  // (las peticiones `no-cors`, como un <img>, no mandan Origin pero sí esta cabecera).
  function checkCaller(req) {
    const port = boundPort();
    const names = ['127.0.0.1', 'localhost'];
    const allowedHosts = names.map((name) => `${name}:${port}`);
    // Con el 80, que es el de defecto de HTTP, clientes y navegadores lo omiten.
    if (port === 80) allowedHosts.push(...names);
    const host = (req.headers.host ?? '').toLowerCase();
    if (!allowedHosts.includes(host)) throw new HttpError(403, 'forbidden_host');
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedHosts.map((h) => `http://${h}`).includes(origin.toLowerCase())) {
      throw new HttpError(403, 'forbidden_origin');
    }
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') {
      throw new HttpError(403, 'forbidden_origin');
    }
  }

  async function handle(req, res) {
    checkCaller(req);

    let url;
    try {
      url = new URL(`http://${HOST}${req.url}`);
    } catch {
      throw new HttpError(400, 'bad_request');
    }
    const { pathname, searchParams } = url;
    const method = req.method;
    const project = parseProjectFilter(searchParams.get('project'));

    if (pathname === '/hook' && method === 'POST') {
      const payload = await readJsonBody(req);
      if (payload === undefined) throw new HttpError(400, 'invalid_json');
      applyHookEvent(store, payload, { idlePromptIsWaiting: config.idlePromptIsWaiting });
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === '/state' && method === 'GET') {
      sendJson(res, 200, filterSnapshot(store.snapshot(), project));
      return;
    }

    const manual = /^\/state\/([^/]+)$/.exec(pathname);
    if (manual && (method === 'GET' || method === 'POST')) {
      const state = manual[1];
      if (!isState(state)) throw new HttpError(400, 'unknown_state', { allowed: STATES });
      const params = {
        session_id: searchParams.get('session_id') ?? undefined,
        cwd: searchParams.get('cwd') ?? undefined,
      };
      if (method === 'POST') {
        const body = await readJsonBody(req);
        if (body !== undefined) {
          if (body === null || typeof body !== 'object' || Array.isArray(body)) {
            throw new HttpError(400, 'invalid_body');
          }
          if (typeof body.session_id === 'string') params.session_id = body.session_id;
          if (typeof body.cwd === 'string') params.cwd = body.cwd;
        }
      }
      const id = params.session_id || 'manual';
      store.setSessionState(id, state, { cwd: params.cwd, event: 'manual' });
      sendJson(res, 200, store.snapshot());
      return;
    }

    if (pathname === '/events' && method === 'GET') {
      openEventStream(req, res, project);
      return;
    }

    if (pathname === '/widget' && method === 'GET') {
      const html = renderWidget({
        size: parseWidgetSize(searchParams.get('size')),
        colors: config.colors,
        project,
      });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(html),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
      });
      res.end(html);
      return;
    }

    if (pathname === '/health' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        name: 'claude-light',
        version,
        pid: process.pid,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      });
      return;
    }

    throw new HttpError(404, 'not_found');
  }

  // `destroy` y no `end`, que esperaría a que salga lo pendiente.
  function cut(client) {
    sseClients.delete(client);
    client.res.destroy();
  }

  // Se mira lo pendiente antes de escribir: lo nuevo no cuenta contra quien venía al día.
  function send(client, text, done) {
    if (client.res.writableLength > SSE_MAX_PENDING_BYTES) cut(client);
    else client.res.write(text, done);
  }

  // Cada cliente tiene su filtro. Con filtro, solo se le escribe si su vista cambió,
  // para que la actividad de otros proyectos no le llegue.
  function writeState(client, snap) {
    // Con un snapshot grande en camino no se apila otro: al salir va el estado que haya.
    if (client.sendingLarge) {
      client.stale = true;
      return;
    }
    const view = filterSnapshot(snap, client.project);
    if (client.project) {
      const key = JSON.stringify([view.state, view.sessions]);
      if (key === client.lastKey) return;
      client.lastKey = key;
    }
    const text = `event: state\nid: ${view.seq}\ndata: ${JSON.stringify(view)}\n\n`;
    if (Buffer.byteLength(text) <= SSE_ONE_AT_A_TIME_BYTES) {
      send(client, text);
      return;
    }
    client.sendingLarge = true;
    client.pingedWhileSending = false;
    send(client, text, () => {
      client.sendingLarge = false;
      if (!client.stale || client.res.destroyed || !sseClients.has(client)) return;
      client.stale = false;
      writeState(client, store.snapshot());
    });
  }

  // Un ping no se apila sobre un snapshot grande; si de un ping al otro no salió, no está leyendo.
  function ping(client) {
    if (!client.sendingLarge) send(client, ': ping\n\n');
    else if (client.pingedWhileSending) cut(client);
    else client.pingedWhileSending = true;
  }

  function openEventStream(req, res, project) {
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: ${SSE_RETRY_MS}\n\n`);
    const client = { res, project, lastKey: null, sendingLarge: false, stale: false, pingedWhileSending: false };
    writeState(client, store.snapshot());
    sseClients.add(client);
    const drop = () => sseClients.delete(client);
    req.on('close', drop);
    res.on('error', drop);
  }

  const onChange = (snap) => {
    for (const client of sseClients) writeState(client, snap);
  };
  store.on('change', onChange);

  let pingTimer = null;

  return {
    server,
    store,
    get port() {
      return boundPort();
    },
    listen(port = config.port) {
      return new Promise((resolve, reject) => {
        const onError = (err) => reject(err);
        server.once('error', onError);
        server.listen(port, HOST, () => {
          server.off('error', onError);
          store.start();
          pingTimer = setInterval(() => {
            for (const client of sseClients) ping(client);
          }, pingIntervalMs);
          pingTimer.unref();
          resolve(boundPort());
        });
      });
    },
    close() {
      clearInterval(pingTimer);
      store.off('change', onChange);
      for (const { res } of sseClients) res.end();
      sseClients.clear();
      if (ownStore) store.close();
      return new Promise((resolve) => {
        if (!server.listening) return resolve();
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}
