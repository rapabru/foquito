// Íconos de la bandeja (un foquito del color del estado) y del menú, como bitmap BGRA
// (lo que acepta nativeImage.createFromBitmap), con borde suavizado.

import { DEFAULTS } from '../../daemon/config.js';

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  const n = m ? Number.parseInt(m[1], 16) : 0x808080;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Violeta del foquito: el ícono de la app, y la bandeja en reposo. Llega a 3:1 en una barra clara y en una oscura. */
export const BULB = '#8b5cf6';
/** El borde de la luz en reposo y sin conexión (el mismo de /widget y offline.html). */
export const RING = '#8a8a8a';

const clamp = (v) => Math.max(0, Math.min(1, v));

/** `px` de lado: un círculo, para las muestras del menú Colores. */
export function circleBitmap(px, hex) {
  const c = (px - 1) / 2;
  const rgb = hexToRgb(hex);
  return draw(px, (x, y) => [rgb, clamp(px * 0.4 + 0.5 - Math.hypot(x - c, y - c))]);
}

/** Qué foquito dibujar en la bandeja; `options` son las de bulbBitmap. */
export function trayLook({ online, state, colors }) {
  if (!online) return { hex: RING, options: { hollow: true } };
  if (state in colors && state !== 'idle') return { hex: colors[state], options: {} };
  // El gris de reposo de la luz no dice nada en la barra; uno elegido por la persona, sí.
  if (colors.idle === DEFAULTS.colors.idle) return { hex: BULB, options: {} };
  return { hex: colors.idle, options: { border: RING } };
}

/** `px` de lado; `border` es el color del borde y `hollow` deja el vidrio vacío. */
export function bulbBitmap(px, hex, { border = null, hollow = false } = {}) {
  const fill = hexToRgb(hex);
  const edge = border && hexToRgb(border);
  const unit = px / 16;
  return draw(px, (x, y) => {
    const [glass, base] = bulbDistance(Math.abs((x + 0.5) / unit - 8), (y + 0.5) / unit);
    const cover = (d) => clamp(0.5 - d * unit);
    const rim = cover(-glass - 1.4);
    const alpha = Math.max(cover(glass) * (hollow ? rim : 1), cover(base));
    return [edge ? fill.map((v, i) => v + (edge[i] - v) * rim) : fill, alpha];
  });
}

// Distancia con signo al vidrio y a las dos líneas de la rosca, en una grilla de 16: a 16 px las
// líneas y los cortes que las separan caen justo en píxeles. `x` va desde el eje.
function bulbDistance(x, y) {
  const globe = Math.hypot(x, y - 6) - 5;
  // El lado es la tangente al círculo que baja hasta (3, 11): así la unión no hace un quiebre.
  const neck = Math.max(8.353 - y, y - 11, x * 0.8824 + (y - 6) * 0.4706 - 5);
  const line = (cy, half) => Math.hypot(Math.max(x - half + 0.5, 0), y - cy) - 0.5;
  return [Math.min(globe, neck), Math.min(line(12.5, 3), line(14.5, 2))];
}

function draw(px, at) {
  const buf = Buffer.alloc(px * px * 4);
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const [[r, g, b], a] = at(x, y);
      const i = (y * px + x) * 4;
      // BGRA con alfa premultiplicado
      buf[i] = Math.round(b * a);
      buf[i + 1] = Math.round(g * a);
      buf[i + 2] = Math.round(r * a);
      buf[i + 3] = Math.round(255 * a);
    }
  }
  return buf;
}
