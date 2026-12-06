// Colores propios del widget: pisan los de config.json solo en pantalla.

export const STATES = Object.freeze(['idle', 'working', 'waiting', 'done']);

export const PALETTE = Object.freeze([
  { name: 'Blanco', hex: '#f5f5f5' },
  { name: 'Gris', hex: '#6b7280' },
  { name: 'Rojo', hex: '#ef4444' },
  { name: 'Naranja', hex: '#f97316' },
  { name: 'Amarillo', hex: '#facc15' },
  { name: 'Verde', hex: '#22c55e' },
  { name: 'Celeste', hex: '#38bdf8' },
  { name: 'Azul', hex: '#2f7bff' },
  { name: 'Violeta', hex: '#a855f7' },
  { name: 'Rosa', hex: '#ec4899' },
]);

const HEX_RE = /^#[0-9a-f]{6}$/i;

/** `#rrggbb` en minúsculas, o null si no es un color de seis dígitos. */
export function normalizeHex(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return HEX_RE.test(v) ? v.toLowerCase() : null;
}

/** Solo los estados conocidos con un color válido; el resto se descarta. */
export function normalizeColorOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const state of STATES) {
    const hex = normalizeHex(raw[state]);
    if (hex) out[state] = hex;
  }
  return out;
}

export function effectiveColors(configColors, overrides) {
  return { ...configColors, ...normalizeColorOverrides(overrides) };
}

/**
 * CSS para la página /widget del daemon. Esa página fija `--c` con un estilo
 * inline desde sus propios colores; una regla `!important` de autor le gana al
 * inline sin `!important`, así que el daemon no necesita saber nada de esto.
 */
export function overrideCss(overrides) {
  const o = normalizeColorOverrides(overrides);
  return STATES.filter((s) => o[s])
    .map((s) => `#light.${s} { --c: ${o[s]} !important; }`)
    .join('\n');
}
