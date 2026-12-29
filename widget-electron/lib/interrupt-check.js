// Cuándo se consulta la versión de Claude Code y qué se sabe del hook Interrupt (se prueba sin Electron).

import { interruptSupport } from '../../installer/claude-version.js';

const RECHECK_MS = 60_000;

/** `onChange(support)` se llama solo cuando la respuesta es distinta de la anterior. */
export function createInterruptCheck({ query = interruptSupport, now = () => performance.now(), onChange }) {
  let support = null;
  let startedAt = null;
  let running = null;
  let pending = null;
  let stopped = false;

  async function ask() {
    startedAt = now();
    let result;
    try {
      result = await query();
    } catch {
      result = 'unknown';
    }
    running = null;
    if (stopped) return;
    if (result !== support) {
      support = result;
      onChange(result);
    }
    const action = pending;
    pending = null;
    action?.();
  }

  /** Consulta, o se suma a la consulta en curso. `after` corre una vez, con la respuesta ya aplicada. */
  function run(after) {
    if (stopped) return Promise.resolve();
    if (after) pending = after;
    return (running ??= ask());
  }

  return {
    /** 'yes', 'old', 'unknown', o null si todavía no contestó la primera consulta. */
    get support() {
      return support;
    },
    run,
    /** Vuelve a consultar si pasó un minuto desde que empezó la última consulta. */
    recheck() {
      if (startedAt !== null && !running && now() - startedAt >= RECHECK_MS) run();
    },
    /** Descarta el `after` que espera la respuesta. */
    cancelPending() {
      pending = null;
    },
    /** Al cerrar la app: la respuesta que falte ya no cambia nada. */
    stop() {
      stopped = true;
    },
  };
}
