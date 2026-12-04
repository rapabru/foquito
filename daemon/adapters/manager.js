// Gestor de adaptadores de hardware.
//
// Interfaz de un adaptador (ver docs/hardware.md):
//   init({ signal })            prepara lo que haga falta (puede no hacer nada)
//   setState(state, info)       aplica el estado; info = { color, rgb, project, signal }
//   close()                     libera conexiones y temporizadores
// Al crearlo recibe `ctx.invalidate()`: lo llama si el dispositivo perdió lo que se
// le había mandado (p. ej. OpenRGB se cerró y volvió) para que se vuelva a aplicar.
//
// Garantías del gestor:
// - Cada adaptador tiene su propio «slot»: una llamada a la vez, con timeout y
//   AbortSignal. Una excepción, un rechazo o una llamada colgada solo afectan a ese
//   adaptador; los demás y el servidor HTTP siguen como si nada.
// - Coalescencia: mientras hay una llamada en curso, los cambios nuevos solo
//   reemplazan el objetivo. Al terminar se aplica el último; nunca uno viejo
//   después de uno nuevo.
// - Reintentos con backoff exponencial (con tope) hasta lograrlo; un estado nuevo no
//   corta la espera, solo cambia qué se manda en el próximo intento.
// - Log sin inundar: un error se anota la primera vez y cuando cambia el mensaje;
//   al recuperarse se avisa una vez.
// - Nada de lo que pase acá sale hacia el store: ni un adaptador que falla ni una
//   función de log que tira una excepción (se envuelve y se descarta).

import { filterSnapshot } from '../state.js';
import { hexToRgb, rgbToHex } from './util.js';

export const DEFAULT_RETRY = Object.freeze({ baseMs: 1000, maxMs: 30_000, factor: 2 });
export const DEFAULT_TIMEOUT_MS = 5000;
export const DEFAULT_CLOSE_TIMEOUT_MS = 1000;

const errText = (err) => (err instanceof Error ? err.message : String(err));

/** Qué le toca mostrar a un adaptador según el snapshot global y su filtro de proyecto. */
export function targetFor(snap, { project, colors }) {
  const view = filterSnapshot(snap, project);
  const state = view.state;
  const shown = project ?? view.sessions.find((s) => s.state === state)?.project ?? null;
  const rgb = hexToRgb(colors[state]);
  return { state, info: { color: rgbToHex(rgb), rgb, project: shown }, key: `${state}\u0000${shown ?? ''}` };
}

class Slot {
  #entry;
  #log;
  #retry;
  #closeTimeoutMs;
  #desired = null;
  #appliedKey = null;
  #initialized = false;
  #running = false;
  #closed = false;
  #failures = 0;
  #lastError = null;
  #retryTimer = null;
  #controller = null;

  constructor(entry, { log, retry, closeTimeoutMs }) {
    this.#entry = entry;
    this.#log = log;
    this.#retry = retry;
    this.#closeTimeoutMs = closeTimeoutMs;
  }

  get name() {
    return this.#entry.name;
  }

  /** Para tests y diagnóstico. */
  get status() {
    return { failures: this.#failures, lastError: this.#lastError, applied: this.#appliedKey !== null };
  }

  update(target) {
    if (this.#closed) return;
    this.#desired = target;
    this.#kick();
  }

  invalidate() {
    if (this.#closed) return;
    this.#appliedKey = null;
    this.#kick();
  }

  #kick() {
    if (this.#running || this.#retryTimer || this.#closed) return;
    // En un microtask: los cambios síncronos seguidos se juntan en uno.
    this.#running = true;
    queueMicrotask(() => {
      // #run ya atrapa los errores del adaptador; esto es por si falla algo más
      // (por ejemplo el log), para que no quede un rechazo sin manejar.
      this.#run().catch(() => {});
    });
  }

  async #run() {
    try {
      while (!this.#closed && this.#desired && this.#desired.key !== this.#appliedKey) {
        const target = this.#desired;
        try {
          if (!this.#initialized) {
            await this.#call('init', (signal) => this.#entry.adapter.init({ signal }));
            this.#initialized = true;
          }
          await this.#call('setState', (signal) =>
            this.#entry.adapter.setState(target.state, { ...target.info, signal }),
          );
          if (this.#closed) return;
          this.#appliedKey = target.key;
          this.#recovered();
        } catch (err) {
          if (this.#closed) return;
          this.#failed(err);
          return;
        }
      }
    } finally {
      this.#running = false;
    }
  }

  /** Llama a un método del adaptador con timeout; cualquier excepción queda acá. */
  #call(what, fn) {
    const controller = new AbortController();
    this.#controller = controller;
    const ms = this.#entry.timeoutMs;
    let timer;
    const work = Promise.resolve().then(() => fn(controller.signal));
    work.catch(() => {}); // si llega tarde, que no quede un rechazo sin manejar
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`${what}: sin respuesta en ${ms} ms`));
      }, ms);
    });
    return Promise.race([work, timeout]).finally(() => {
      clearTimeout(timer);
      if (this.#controller === controller) this.#controller = null;
    });
  }

  #failed(err) {
    this.#failures += 1;
    const msg = errText(err);
    const delay = Math.min(this.#retry.maxMs, this.#retry.baseMs * this.#retry.factor ** (this.#failures - 1));
    if (msg !== this.#lastError) {
      this.#lastError = msg;
      this.#log(`[${this.name}] error: ${msg}. Reintento en ${fmtMs(delay)} (no se repite este aviso mientras siga igual)`);
    }
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      this.#kick();
    }, delay);
    this.#retryTimer.unref?.();
  }

  #recovered() {
    if (this.#failures > 0) {
      this.#log(`[${this.name}] funcionando de nuevo tras ${this.#failures} intento(s) fallido(s)`);
    }
    this.#failures = 0;
    this.#lastError = null;
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    this.#controller?.abort();
    let timer;
    try {
      await Promise.race([
        Promise.resolve().then(() => this.#entry.adapter.close()),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`close: sin respuesta en ${this.#closeTimeoutMs} ms`)), this.#closeTimeoutMs);
        }),
      ]);
    } catch (err) {
      this.#log(`[${this.name}] al cerrar: ${errText(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

function fmtMs(ms) {
  return ms < 1000 ? `${ms} ms` : `${Math.round(ms / 100) / 10} s`;
}

/**
 * Crea el gestor. `entries` sale de `buildAdapters()` (index.js); cada una trae
 * `{ name, adapter, project, colors, timeoutMs }`.
 */
export function createAdapterManager({
  store,
  entries,
  log = () => {},
  retry = DEFAULT_RETRY,
  closeTimeoutMs = DEFAULT_CLOSE_TIMEOUT_MS,
}) {
  const retryOpts = { ...DEFAULT_RETRY, ...retry };
  const userLog = log;
  log = (msg) => {
    try {
      userLog(msg);
    } catch {
      // un log roto no tiene que frenar al hardware
    }
  };
  const slots = entries.map((entry) => {
    const slot = new Slot(entry, { log, retry: retryOpts, closeTimeoutMs });
    entry.bindInvalidate?.(() => slot.invalidate());
    return { entry, slot };
  });

  const apply = (snap) => {
    for (const { entry, slot } of slots) {
      let target;
      try {
        target = targetFor(snap, entry);
      } catch (err) {
        log(`[${entry.name}] no se pudo calcular el estado: ${errText(err)}`);
        continue;
      }
      try {
        slot.update(target);
      } catch (err) {
        log(`[${entry.name}] no se pudo aplicar el estado: ${errText(err)}`);
      }
    }
  };

  let started = false;
  let closed = false;
  return {
    get size() {
      return slots.length;
    },
    status() {
      return Object.fromEntries(slots.map(({ slot }) => [slot.name, slot.status]));
    },
    start() {
      if (started || closed) return this;
      started = true;
      store.on('change', apply);
      apply(store.snapshot());
      return this;
    },
    async close() {
      if (closed) return;
      closed = true;
      store.off('change', apply);
      await Promise.allSettled(slots.map(({ slot }) => slot.close()));
    },
  };
}
