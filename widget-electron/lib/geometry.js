// Dónde va la ventana: tamaño y posición según la esquina y la pantalla elegidas.

export const MARGIN = 12;

/** La ventana mide el doble del círculo para que entre el halo. */
export function windowSizeFor(size) {
  return size * 2;
}

/** Rectángulo de la ventana dentro del área útil de la pantalla (sin barra de menú ni dock). */
export function computeBounds({ workArea, size, corner }) {
  const w = windowSizeFor(size);
  // El halo ya deja aire alrededor del círculo; el margen se descuenta de ese aire.
  const inset = Math.max(0, MARGIN - Math.round(size / 2));
  const left = workArea.x + inset;
  const right = workArea.x + workArea.width - w - inset;
  const top = workArea.y + inset;
  const bottom = workArea.y + workArea.height - w - inset;
  return {
    x: corner.endsWith('left') ? left : right,
    y: corner.startsWith('top') ? top : bottom,
    width: w,
    height: w,
  };
}

/** La pantalla guardada si sigue conectada; si no, la principal. */
export function pickDisplay(displays, displayId, primary) {
  return displays.find((d) => d.id === displayId) ?? primary;
}
