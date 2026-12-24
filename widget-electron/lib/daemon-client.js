// Cliente SSE del daemon para el proceso principal: sabe si el daemon está
// arriba y cuál es el estado (para la bandeja). Reconecta solo.

import http from 'node:http';
import { EventEmitter } from 'node:events';

/** Separa un buffer SSE en bloques completos; devuelve los bloques y el resto. */
export function splitSse(buffer) {
  const blocks = [];
  let rest = buffer.replace(/\r\n/g, '\n');
  let i;
  while ((i = rest.indexOf('\n\n')) !== -1) {
    blocks.push(rest.slice(0, i));
    rest = rest.slice(i + 2);
  }
  return { blocks, rest };
}

/** Devuelve el snapshot de un bloque `event: state`, o null. */
export function parseStateBlock(block) {
  let event = 'message';
  const data = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (event !== 'state' || data.length === 0) return null;
  try {
    return JSON.parse(data.join('\n'));
  } catch {
    return null;
  }
}

export class DaemonClient extends EventEmitter {
  #port;
  #retryMs;
  #req = null;
  #timer = null;
  #stopped = false;
  online = false;
  snapshot = null;

  constructor({ port, retryMs = 2000 }) {
    super();
    this.#port = port;
    this.#retryMs = retryMs;
  }

  start() {
    this.#stopped = false;
    this.#connect();
    return this;
  }

  stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#req?.destroy();
    this.#req = null;
  }

  #connect() {
    if (this.#stopped) return;
    let buf = '';
    const req = http.get(
      // agent: false, porque con NODE_USE_ENV_PROXY el agente global pasaría por HTTP_PROXY.
      { host: '127.0.0.1', port: this.#port, path: '/events', headers: { Accept: 'text/event-stream' }, agent: false },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          lost();
          return;
        }
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          const { blocks, rest } = splitSse(buf + chunk);
          buf = rest;
          for (const b of blocks) {
            const snap = parseStateBlock(b);
            if (!snap) continue;
            this.snapshot = snap;
            if (!this.online) {
              this.online = true;
              this.emit('online');
            }
            this.emit('state', snap);
          }
        });
        res.on('end', lost);
        res.on('error', lost);
      },
    );
    // Cada conexión avisa una sola vez, y solo si sigue siendo la actual.
    const lost = () => {
      if (this.#req !== req) return;
      this.#lost();
    };
    req.on('error', lost);
    this.#req = req;
  }

  #lost() {
    this.#req?.destroy();
    this.#req = null;
    if (this.online) {
      this.online = false;
      this.emit('offline');
    }
    clearTimeout(this.#timer);
    if (!this.#stopped) this.#timer = setTimeout(() => this.#connect(), this.#retryMs);
  }
}
