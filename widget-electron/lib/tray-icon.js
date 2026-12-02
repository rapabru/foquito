// Ícono de la bandeja: un círculo del color del estado, como bitmap BGRA
// (lo que acepta nativeImage.createFromBitmap), con borde suavizado.

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  const n = m ? Number.parseInt(m[1], 16) : 0x808080;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** `px` de lado; `dim` baja la opacidad (sin conexión). */
export function circleBitmap(px, hex, { dim = false } = {}) {
  const [r, g, b] = hexToRgb(hex);
  const buf = Buffer.alloc(px * px * 4);
  const c = (px - 1) / 2;
  const radius = px * 0.4;
  const maxAlpha = dim ? 0.35 : 1;
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const d = Math.hypot(x - c, y - c);
      const a = Math.max(0, Math.min(1, radius + 0.5 - d)) * maxAlpha;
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
