// Home Assistant: webhook genérico.
// POST <url>/api/webhook/<webhookId> con { state, color, rgb, project }.
// El webhookId es un secreto: va en config.json (ignorado por git), nunca en el repo.

import { postJson, optString, ConfigError } from './util.js';

export const TYPE = 'homeassistant';
export const KEYS = ['url', 'webhookId'];

export function validate(raw) {
  const base = optString(raw, 'url', { required: true });
  let u;
  try {
    u = new URL(base);
  } catch {
    throw new ConfigError(`"url" no es una URL válida (${JSON.stringify(base)}); ej.: http://homeassistant.local:8123`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ConfigError('"url" debe empezar con http:// o https://');
  if (u.search || u.hash || u.username || u.password || /\/api(\/|$)/.test(u.pathname)) {
    throw new ConfigError('"url" debe ser solo la dirección de Home Assistant, sin /api/webhook/… (el id va en "webhookId")');
  }
  const webhookId = optString(raw, 'webhookId', { required: true });
  if (!/^[A-Za-z0-9_-]+$/.test(webhookId)) throw new ConfigError('"webhookId" solo puede tener letras, números, - y _');
  return { url: u.origin + u.pathname.replace(/\/+$/, ''), webhookId };
}

export function buildPayload(state, { color, rgb, project }) {
  return { state, color, rgb, project: project ?? null };
}

/** Para el log: la URL sin el id del webhook (es un secreto). */
export function describe(adapter) {
  return `Home Assistant en ${adapter.base} (webhook …${adapter.idHint})`;
}

export function create(opts, ctx) {
  const url = `${opts.url}/api/webhook/${opts.webhookId}`;
  const masked = `${opts.url}/api/webhook/…${opts.webhookId.slice(-4)}`;
  return {
    base: opts.url,
    idHint: opts.webhookId.slice(-4),
    async init() {},
    async setState(state, info) {
      const payload = buildPayload(state, info);
      if (ctx.dryRun) {
        ctx.log(`(dry-run) POST ${masked} ${JSON.stringify(payload)}`);
        return;
      }
      await postJson(url, payload, { signal: info.signal });
    },
    async close() {},
  };
}
