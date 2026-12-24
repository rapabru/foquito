// Máquina de estados multi-sesión.
//
// Cada sesión tiene uno de los 4 estados. El estado global es el de mayor
// prioridad entre las sesiones vivas (`idle` si no hay ninguna).
// Emite `change` con un snapshot cada vez que cambia el estado global o el de
// cualquier sesión (alta, baja, estado o proyecto).

import { EventEmitter } from 'node:events';

export const STATES = Object.freeze(['idle', 'working', 'waiting', 'done']);
export const PRIORITY = Object.freeze({ idle: 1, done: 2, working: 3, waiting: 4 });

export function isState(value) {
  return typeof value === 'string' && Object.hasOwn(PRIORITY, value);
}

/** Nombre del proyecto: la última carpeta de `cwd`, con separadores de Mac o de Windows. */
export function projectName(cwd) {
  if (typeof cwd !== 'string' || cwd === '') return null;
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : cwd;
}

const iso = (ms) => new Date(ms).toISOString();

/** Normaliza el parámetro `project` de la query: `null` si no filtra. */
export function parseProjectFilter(raw) {
  if (typeof raw !== 'string') return null;
  const p = raw.trim();
  return p === '' ? null : p;
}

/**
 * Vista de un snapshot limitada a las sesiones de un proyecto (sin distinguir
 * mayúsculas). El estado es el de mayor prioridad entre esas sesiones y `since`
 * es cuándo entró en él la primera de ellas (`null` si no hay ninguna).
 * Sin `project`, devuelve el snapshot tal cual.
 */
export function filterSnapshot(snap, project) {
  if (!project) return snap;
  const wanted = project.toLowerCase();
  const sessions = snap.sessions.filter((s) => typeof s.project === 'string' && s.project.toLowerCase() === wanted);
  let state = 'idle';
  for (const s of sessions) if (PRIORITY[s.state] > PRIORITY[state]) state = s.state;
  const inState = sessions.filter((s) => s.state === state).map((s) => s.since).sort();
  return { state, since: inState[0] ?? null, seq: snap.seq, project, sessions };
}

export class StateStore extends EventEmitter {
  #sessions = new Map();
  #doneTimers = new Map();
  #sweepTimer = null;
  #seq = 0;
  #state = 'idle';
  #since;
  #now;
  #opts;

  constructor({
    doneToIdleMs = 10_000,
    sessionTimeoutMs = 30 * 60_000,
    staleWorkingMs = 10 * 60_000,
    sweepIntervalMs,
    now = Date.now,
  } = {}) {
    super();
    this.#now = now;
    this.#since = now();
    this.#opts = {
      doneToIdleMs,
      sessionTimeoutMs,
      staleWorkingMs,
      sweepIntervalMs:
        sweepIntervalMs ?? Math.min(60_000, Math.max(1_000, Math.min(sessionTimeoutMs, staleWorkingMs) / 10)),
    };
  }

  /** Arranca la limpieza periódica de sesiones. */
  start() {
    if (!this.#sweepTimer) {
      this.#sweepTimer = setInterval(() => this.sweep(), this.#opts.sweepIntervalMs);
      this.#sweepTimer.unref();
    }
    return this;
  }

  close() {
    clearInterval(this.#sweepTimer);
    this.#sweepTimer = null;
    for (const t of this.#doneTimers.values()) clearTimeout(t);
    this.#doneTimers.clear();
    this.removeAllListeners();
  }

  get state() {
    return this.#state;
  }

  get seq() {
    return this.#seq;
  }

  hasSession(id) {
    return this.#sessions.has(id);
  }

  /** Mismo JSON que `GET /state`. */
  snapshot() {
    const sessions = [...this.#sessions.values()]
      .sort((a, b) => PRIORITY[b.state] - PRIORITY[a.state] || b.lastSeen - a.lastSeen)
      .map((s) => ({
        id: s.id,
        project: s.project,
        cwd: s.cwd,
        state: s.state,
        since: iso(s.since),
        lastEvent: s.lastEvent,
        lastSeen: iso(s.lastSeen),
      }));
    return { state: this.#state, since: iso(this.#since), seq: this.#seq, sessions };
  }

  /** Pone una sesión en `state`, creándola si no existe. */
  setSessionState(id, state, { cwd, event } = {}) {
    if (!isState(state)) throw new TypeError(`estado desconocido: ${state}`);
    const now = this.#now();
    let changed = false;
    let s = this.#sessions.get(id);
    if (!s) {
      s = { id, cwd: null, project: null, state, since: now, lastEvent: null, lastSeen: now, cancelledPrompt: null };
      this.#sessions.set(id, s);
      changed = true;
    } else if (s.state !== state) {
      s.state = state;
      s.since = now;
      changed = true;
    }
    s.lastSeen = now;
    if (event) s.lastEvent = event;
    if (this.#applyCwd(s, cwd)) changed = true;
    this.#syncDoneTimer(s);
    if (changed) this.#commit();
    return changed;
  }

  /** Marca actividad en una sesión existente sin cambiar su estado. */
  touch(id, { cwd, event } = {}) {
    const s = this.#sessions.get(id);
    if (!s) return false;
    s.lastSeen = this.#now();
    if (event) s.lastEvent = event;
    if (this.#applyCwd(s, cwd)) this.#commit();
    return true;
  }

  /** `prompt_id` del último turno cancelado de la sesión, o `null`. */
  cancelledPrompt(id) {
    return this.#sessions.get(id)?.cancelledPrompt ?? null;
  }

  setCancelledPrompt(id, promptId) {
    const s = this.#sessions.get(id);
    if (s) s.cancelledPrompt = promptId;
  }

  removeSession(id) {
    if (!this.#sessions.has(id)) return false;
    this.#clearDoneTimer(id);
    this.#sessions.delete(id);
    this.#commit();
    return true;
  }

  /**
   * Limpieza: elimina las sesiones sin eventos durante `sessionTimeoutMs` y pasa a
   * `idle` las que llevan `staleWorkingMs` en `working` sin eventos (p. ej. tras
   * Esc en un Claude Code anterior a 2.1.335: no dispara `Stop` y ahí no hay `Interrupt`).
   */
  sweep() {
    const now = this.#now();
    let changed = false;
    for (const [id, s] of this.#sessions) {
      const quiet = now - s.lastSeen;
      if (quiet >= this.#opts.sessionTimeoutMs) {
        this.#clearDoneTimer(id);
        this.#sessions.delete(id);
        changed = true;
      } else if (s.state === 'working' && quiet >= this.#opts.staleWorkingMs) {
        s.state = 'idle';
        s.since = now;
        changed = true;
      }
    }
    if (changed) this.#commit();
    return changed;
  }

  #applyCwd(s, cwd) {
    if (typeof cwd !== 'string' || cwd === '' || cwd === s.cwd) return false;
    s.cwd = cwd;
    s.project = projectName(cwd);
    return true;
  }

  #syncDoneTimer(s) {
    if (s.state !== 'done') {
      this.#clearDoneTimer(s.id);
      return;
    }
    if (this.#doneTimers.has(s.id)) return;
    const timer = setTimeout(() => {
      this.#doneTimers.delete(s.id);
      const cur = this.#sessions.get(s.id);
      if (cur && cur.state === 'done') {
        cur.state = 'idle';
        cur.since = this.#now();
        this.#commit();
      }
    }, this.#opts.doneToIdleMs);
    timer.unref();
    this.#doneTimers.set(s.id, timer);
  }

  #clearDoneTimer(id) {
    const t = this.#doneTimers.get(id);
    if (t) {
      clearTimeout(t);
      this.#doneTimers.delete(id);
    }
  }

  #commit() {
    let global = 'idle';
    for (const s of this.#sessions.values()) {
      if (PRIORITY[s.state] > PRIORITY[global]) global = s.state;
    }
    if (global !== this.#state) {
      this.#state = global;
      this.#since = this.#now();
    }
    this.#seq += 1;
    this.emit('change', this.snapshot());
  }
}
