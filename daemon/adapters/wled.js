// WLED: HTTP JSON API (POST /json/state).
// https://kno.wled.ge/interfaces/json-api/
//
// - working: efecto Breathe (id 2) con el color del estado sobre fondo negro.
// - el resto: color fijo (efecto Solid, id 0).
// - `seg` va como objeto (se aplica a los segmentos seleccionados) o, si se
//   configura `segment`, como lista con ese id.

import { postJson, requireHost, optInt, hostPort } from './util.js';

export const TYPE = 'wled';
export const KEYS = ['host', 'port', 'brightness', 'speed', 'intensity', 'segment', 'transitionMs'];

export const FX_SOLID = 0;
export const FX_BREATHE = 2;

export function validate(raw) {
  return {
    host: requireHost(raw),
    port: optInt(raw, 'port', { min: 1, max: 65535, def: 80 }),
    brightness: optInt(raw, 'brightness', { min: 1, max: 255, def: 128 }),
    speed: optInt(raw, 'speed', { min: 0, max: 255, def: 128 }),
    intensity: optInt(raw, 'intensity', { min: 0, max: 255, def: 128 }),
    segment: optInt(raw, 'segment', { min: 0, max: 63, def: null }),
    transitionMs: optInt(raw, 'transitionMs', { min: 0, max: 25_500, def: 700 }),
  };
}

/** Cuerpo JSON que se manda a WLED para un estado. */
export function buildPayload(state, rgb, opts) {
  const seg = {
    on: true,
    col: [rgb, [0, 0, 0]],
    fx: state === 'working' ? FX_BREATHE : FX_SOLID,
  };
  if (state === 'working') {
    seg.sx = opts.speed;
    seg.ix = opts.intensity;
  }
  if (opts.segment !== null) seg.id = opts.segment;
  return {
    on: true,
    bri: opts.brightness,
    transition: Math.round(opts.transitionMs / 100),
    seg: opts.segment !== null ? [seg] : seg,
  };
}

export function describe(adapter) {
  return `WLED en ${adapter.url}`;
}

export function create(opts, ctx) {
  const url = `http://${hostPort(opts.host, opts.port)}/json/state`;
  return {
    url,
    async init() {},
    async setState(state, { rgb, signal }) {
      const payload = buildPayload(state, rgb, opts);
      if (ctx.dryRun) {
        ctx.log(`(dry-run) POST ${url} ${JSON.stringify(payload)}`);
        return;
      }
      await postJson(url, payload, { signal });
    },
    async close() {},
  };
}
