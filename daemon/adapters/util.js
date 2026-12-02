// Utilidades compartidas por los adaptadores: colores, validación de opciones y
// POST de JSON con timeout y cancelación (solo módulos nativos).

import http from 'node:http';
import https from 'node:https';
import { COLOR_RE } from '../config.js';

/** `#rgb`, `#rgba`, `#rrggbb` o `#rrggbbaa` → `[r, g, b]` (la transparencia se ignora). */
export function hexToRgb(hex) {
  if (typeof hex !== 'string' || !COLOR_RE.test(hex)) throw new TypeError(`color inválido: ${hex}`);
  let h = hex.slice(1);
  if (h.length <= 4) h = [...h].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
}

/** Escala un color por un brillo 0-255. */
export function scaleRgb(rgb, brightness) {
  return rgb.map((c) => Math.round((c * brightness) / 255));
}

/** Error de configuración de un adaptador: se avisa en el log y el adaptador se saltea. */
export class ConfigError extends Error {}

export function optInt(raw, key, { min, max, def }) {
  const v = raw[key];
  if (v === undefined) return def;
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new ConfigError(`"${key}" debe ser un entero entre ${min} y ${max}`);
  }
  return v;
}

export function optString(raw, key, { def, required = false } = {}) {
  const v = raw[key];
  if (v === undefined || v === '') {
    if (required) throw new ConfigError(`falta "${key}"`);
    return def;
  }
  if (typeof v !== 'string') throw new ConfigError(`"${key}" debe ser un texto`);
  return v.trim();
}

/** Un host o IP sin esquema ni ruta (p. ej. `192.168.1.50` o `wled.local`). */
export function requireHost(raw, key = 'host', def) {
  const v = optString(raw, key, { def, required: def === undefined });
  if (!/^[A-Za-z0-9.\-_:[\]]+$/.test(v)) {
    throw new ConfigError(`"${key}" debe ser solo el host o la IP, sin http:// ni rutas (${JSON.stringify(v)})`);
  }
  return v;
}

/** Arma `http://host:port` aceptando IPv6 entre corchetes o sin ellos. */
export function hostPort(host, port) {
  const h = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `${h}:${port}`;
}

/** Error de red con un mensaje corto y estable, para que el log no repita lo mismo. */
export class TransportError extends Error {}

/**
 * POST de un JSON. Resuelve con `{ status, body }` si la respuesta es 2xx; si no,
 * rechaza con un `TransportError`. Respeta `signal` (aborta la petición) y
 * `timeoutMs` (por si se usa fuera del gestor). Sin keep-alive: cada llamada abre y
 * cierra su conexión, así `close()` no tiene nada pendiente que liberar.
 */
export function postJson(url, payload, { signal, timeoutMs = 5000, method = 'POST' } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null;
    if (!mod) return reject(new TransportError(`protocolo no soportado: ${u.protocol}`));
    if (signal?.aborted) return reject(new TransportError('cancelado'));
    const body = JSON.stringify(payload);
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const req = mod.request(
      u,
      {
        method,
        agent: false,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Connection: 'close',
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('error', (err) => done(reject, new TransportError(err.code || err.message)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode >= 200 && res.statusCode < 300) done(resolve, { status: res.statusCode, body: text });
          else done(reject, new TransportError(`HTTP ${res.statusCode}`));
        });
      },
    );
    const onAbort = () => {
      req.destroy();
      done(reject, new TransportError('cancelado'));
    };
    const timer = setTimeout(() => {
      req.destroy();
      done(reject, new TransportError(`sin respuesta en ${timeoutMs} ms`));
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    req.on('error', (err) => done(reject, new TransportError(describeNetError(err, u.host))));
    req.end(body);
  });
}

/** Mensaje corto para errores de red habituales. */
export function describeNetError(err, where) {
  switch (err.code) {
    case 'ECONNREFUSED':
      return `conexión rechazada en ${where}`;
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `no se encuentra el host ${where}`;
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return `${where} no es alcanzable`;
    case 'ETIMEDOUT':
      return `tiempo agotado conectando a ${where}`;
    case 'ECONNRESET':
      return `${where} cortó la conexión`;
    default:
      return `${err.code ?? 'error'} (${where}): ${err.message}`;
  }
}
