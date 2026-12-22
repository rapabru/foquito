// Preferencias del widget: validación y lectura/escritura en un JSON.

import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { normalizeColorOverrides } from './colors.js';

export const CORNERS = Object.freeze(['top-left', 'top-right', 'bottom-left', 'bottom-right']);
export const SIZES = Object.freeze([24, 32, 48, 64, 96]);

export const DEFAULT_PREFS = Object.freeze({
  visible: true,
  corner: 'top-right',
  size: 32,
  project: null, // null = todas las sesiones
  displayId: null, // null = pantalla principal
  colors: Object.freeze({}), // solo los estados que pisan a config.json
});

/** Devuelve preferencias válidas: lo que no se entiende vuelve al valor por defecto. */
export function normalizePrefs(raw) {
  const p = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    visible: typeof p.visible === 'boolean' ? p.visible : DEFAULT_PREFS.visible,
    corner: CORNERS.includes(p.corner) ? p.corner : DEFAULT_PREFS.corner,
    size: SIZES.includes(p.size) ? p.size : DEFAULT_PREFS.size,
    project: typeof p.project === 'string' && p.project.trim() !== '' ? p.project.trim() : null,
    displayId: Number.isInteger(p.displayId) ? p.displayId : null,
    colors: normalizeColorOverrides(p.colors),
    // Solo la usa la app con el daemon adentro: ya se ofreció conectar con Claude Code.
    ...(p.connectOffered === true ? { connectOffered: true } : {}),
  };
}

export function loadPrefs(file) {
  try {
    return normalizePrefs(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** Escribe de forma atómica (archivo temporal y rename). */
export function savePrefs(file, prefs) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(normalizePrefs(prefs), null, 2)}\n`);
  renameSync(tmp, file);
}
