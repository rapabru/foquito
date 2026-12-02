// Registro de adaptadores y validación de `config.adapters`.
//
// Un adaptador mal configurado no frena el daemon: se devuelve un aviso y se saltea.
// Las plantillas de templates/ no se registran acá a propósito (ver docs/hardware.md).

import { COLOR_RE } from '../config.js';
import { STATES } from '../state.js';
import { ConfigError, optInt } from './util.js';
import { DEFAULT_TIMEOUT_MS } from './manager.js';
import * as wled from './wled.js';
import * as openrgb from './openrgb.js';
import * as homeassistant from './homeassistant.js';

export const ADAPTER_TYPES = Object.freeze({
  [wled.TYPE]: wled,
  [openrgb.TYPE]: openrgb,
  [homeassistant.TYPE]: homeassistant,
});

const COMMON_KEYS = new Set(['type', 'name', 'enabled', 'project', 'dryRun', 'colors', 'timeoutMs']);

function checkColors(raw, base) {
  if (raw === undefined) return { ...base };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new ConfigError('"colors" debe ser un objeto');
  const out = { ...base };
  for (const [state, c] of Object.entries(raw)) {
    if (!STATES.includes(state)) throw new ConfigError(`"colors.${state}": estado desconocido (${STATES.join(', ')})`);
    if (typeof c !== 'string' || !COLOR_RE.test(c)) throw new ConfigError(`"colors.${state}" debe ser un color #rrggbb`);
    out[state] = c;
  }
  return out;
}

/**
 * Valida una entrada de `config.adapters`. Devuelve `null` si está desactivada
 * (`"enabled": false`) y lanza `ConfigError` si está mal.
 */
export function validateAdapterConfig(raw, { colors, dryRun = false, index = 0 } = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new ConfigError('debe ser un objeto');
  const type = raw.type;
  if (typeof type !== 'string' || type === '') throw new ConfigError('falta "type"');
  const mod = Object.hasOwn(ADAPTER_TYPES, type) ? ADAPTER_TYPES[type] : null;
  if (!mod) throw new ConfigError(`tipo desconocido "${type}" (disponibles: ${Object.keys(ADAPTER_TYPES).join(', ')})`);
  if (raw.name !== undefined && (typeof raw.name !== 'string' || raw.name.trim() === '')) {
    throw new ConfigError('"name" debe ser un texto');
  }
  const name = raw.name?.trim() || `${type}#${index + 1}`;
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') throw new ConfigError('"enabled" debe ser true o false');
  if (raw.dryRun !== undefined && typeof raw.dryRun !== 'boolean') throw new ConfigError('"dryRun" debe ser true o false');
  if (raw.project !== undefined && (typeof raw.project !== 'string' || raw.project.trim() === '')) {
    throw new ConfigError('"project" debe ser el nombre de un proyecto');
  }
  const common = {
    type,
    name,
    enabled: raw.enabled !== false,
    project: raw.project?.trim() || null,
    dryRun: dryRun || raw.dryRun === true,
    colors: checkColors(raw.colors, colors),
    timeoutMs: optInt(raw, 'timeoutMs', { min: 100, max: 120_000, def: DEFAULT_TIMEOUT_MS }),
  };
  const options = mod.validate(raw);
  for (const key of Object.keys(raw)) {
    if (key.startsWith('_')) continue; // "_comentario" y similares
    if (!COMMON_KEYS.has(key) && !mod.KEYS.includes(key)) throw new ConfigError(`opción desconocida "${key}"`);
  }
  return { ...common, options };
}

/**
 * Crea los adaptadores activos de `list`. Devuelve `{ entries, warnings }`; cada
 * aviso es un texto listo para el log. `dryRun` fuerza el modo simulado en todos.
 */
export function buildAdapters(list, { colors, dryRun = false, log = () => {} } = {}) {
  const entries = [];
  const warnings = [];
  const names = new Set();
  (Array.isArray(list) ? list : []).forEach((raw, index) => {
    let cfg;
    const label = typeof raw?.name === 'string' && raw.name ? `"${raw.name}"` : `#${index + 1}`;
    try {
      cfg = validateAdapterConfig(raw, { colors, dryRun, index });
    } catch (err) {
      const msg = err instanceof ConfigError ? err.message : `error inesperado: ${err.message}`;
      warnings.push(`adaptador ${label} ignorado: ${msg}`);
      return;
    }
    if (!cfg.enabled) return;
    let name = cfg.name;
    for (let n = 2; names.has(name); n++) name = `${cfg.name}~${n}`;
    names.add(name);
    let invalidate = () => {};
    const ctx = {
      name,
      dryRun: cfg.dryRun,
      log: (msg) => log(`[${name}] ${msg}`),
      invalidate: () => invalidate(),
    };
    let adapter;
    try {
      adapter = ADAPTER_TYPES[cfg.type].create(cfg.options, ctx);
    } catch (err) {
      warnings.push(`adaptador ${label} ignorado: no se pudo crear (${err.message})`);
      return;
    }
    entries.push({
      name,
      type: cfg.type,
      project: cfg.project,
      colors: cfg.colors,
      timeoutMs: cfg.timeoutMs,
      dryRun: cfg.dryRun,
      adapter,
      bindInvalidate: (fn) => {
        invalidate = fn;
      },
    });
  });
  return { entries, warnings };
}

/** Descripción corta de un adaptador activo, para el log de arranque. */
export function describeEntry(e) {
  const mod = ADAPTER_TYPES[e.type];
  const parts = [mod.describe ? mod.describe(e.adapter) : e.type];
  if (e.project) parts.push(`proyecto «${e.project}»`);
  if (e.dryRun) parts.push('dry-run');
  return `[${e.name}] ${parts.join(', ')}`;
}
