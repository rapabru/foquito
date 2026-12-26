// Ícono de la bandeja: un círculo del color del estado (un aro sin conexión), como bitmap BGRA
// (lo que acepta nativeImage.createFromBitmap), con borde suavizado.

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  const n = m ? Number.parseInt(m[1], 16) : 0x808080;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** El borde de la luz en reposo y sin conexión (el mismo de /widget y offline.html). */
export const RING = '#8a8a8a';
const DASHES = 8;
const DASH_DUTY = 0.6;

const clamp = (v) => Math.max(0, Math.min(1, v));

/** Qué dibujar en la bandeja; `options` son las de circleBitmap. */
export function trayLook({ online, state, colors }) {
  if (!online) return { hex: colors.idle, options: { border: RING, hollow: true } };
  const key = state in colors ? state : 'idle';
  return { hex: colors[key], options: key === 'idle' ? { border: RING } : {} };
}

/** `px` de lado; `border` es el color del borde y `hollow` deja solo el aro. */
export function circleBitmap(px, hex, { border = null, hollow = false } = {}) {
  const fill = hexToRgb(hex);
  const edge = border && hexToRgb(border);
  const buf = Buffer.alloc(px * px * 4);
  const c = (px - 1) / 2;
  const radius = px * 0.4;
  // El aro solo va más grueso, como en la luz: a 16 px uno fino se pierde en el suavizado.
  const width = px * (hollow ? 0.12 : 0.09);
  // A 16 px el punteado se vuelve ruido: el aro va continuo.
  const period = hollow && px >= 32 ? (2 * Math.PI * (radius - width / 2)) / DASHES : 0;
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const d = Math.hypot(x - c, y - c);
      let a = clamp(radius + 0.5 - d);
      const inRing = edge ? clamp(d - (radius - width) + 0.5) : 0;
      if (hollow) {
        a *= inRing;
        if (period) {
          const along = (Math.atan2(y - c, x - c) + Math.PI) * (radius - width / 2);
          a *= clamp((period * DASH_DUTY) / 2 - Math.abs((along % period) - period / 2) + 0.5);
        }
      }
      // En el aro solo no hay relleno con el que mezclar: el suavizado queda en el alfa.
      const mix = hollow ? 1 : inRing;
      const [r, g, b] = edge ? fill.map((v, i) => v + (edge[i] - v) * mix) : fill;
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
