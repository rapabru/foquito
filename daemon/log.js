// Logger del daemon.
//
// Sin archivo, escribe por la consola como siempre: `[HH:MM:SS] mensaje`.
// Con archivo (--log-file o "logFile" en config.json), escribe ahí con fecha y
// rota por tamaño: al pasar `maxBytes`, daemon.log pasa a daemon.log.1, el .1 al
// .2, y así hasta `files` archivos viejos (el más viejo se borra).
//
// Las escrituras son síncronas: una línea entera por llamada, en orden, sin
// perderse aunque el proceso salga justo después (por ejemplo tras un error no
// atrapado). Si el archivo no se puede escribir, avisa una vez por stderr y sigue
// por la consola; el logger nunca tira una excepción.

import { openSync, writeSync, closeSync, fstatSync, renameSync, rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_LOG_MAX_BYTES = 1024 * 1024;
export const DEFAULT_LOG_FILES = 5;

const pad = (n) => String(n).padStart(2, '0');
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clock(d)}`;
const errText = (err) => (err instanceof Error ? err.message : String(err));

/** Texto de un error para el log: el stack si lo tiene, si no lo que sea convertido a texto. */
export function describeError(err) {
  if (err instanceof Error) return err.stack || `${err.name}: ${err.message}`;
  try {
    return typeof err === 'string' ? err : JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

/**
 * Crea un logger con `log`, `warn` y `error`.
 *
 * opts:
 *   file           ruta del archivo; sin ella, todo va a la consola
 *   maxBytes       tamaño a partir del cual rota (por defecto 1 MB)
 *   files          cuántos archivos viejos guarda además del actual (por defecto 5)
 *   mirrorErrors   con archivo, repite los errores por stderr (por defecto, si
 *                  stderr es una terminal: así quien lo corre a mano los ve)
 *   stdout, stderr funciones que reciben una línea (para tests)
 *   now            reloj (para tests)
 */
export function createLogger({
  file = null,
  maxBytes = DEFAULT_LOG_MAX_BYTES,
  files = DEFAULT_LOG_FILES,
  mirrorErrors = Boolean(process.stderr.isTTY),
  stdout = (line) => console.log(line),
  stderr = (line) => console.error(line),
  now = () => new Date(),
} = {}) {
  let fd = null;
  let size = 0;
  let target = file ? path.resolve(file) : null;
  let closed = false;

  function giveUp(what, err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ya no importa
      }
      fd = null;
    }
    const where = target;
    target = null;
    try {
      stderr(`claude-light: no se pudo ${what} el log ${where}: ${errText(err)}. Sigo por la consola.`);
    } catch {
      // sin consola tampoco hay a quién avisar
    }
  }

  function open() {
    mkdirSync(path.dirname(target), { recursive: true });
    fd = openSync(target, 'a');
    size = fstatSync(fd).size;
  }

  function rotate() {
    closeSync(fd);
    fd = null;
    rmSync(`${target}.${files}`, { force: true });
    for (let i = files - 1; i >= 1; i--) {
      try {
        renameSync(`${target}.${i}`, `${target}.${i + 1}`);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    renameSync(target, `${target}.1`);
    open();
  }

  function writeLine(line) {
    const buf = Buffer.from(`${line}\n`, 'utf8');
    if (fd === null) open();
    if (size > 0 && size + buf.length > maxBytes) rotate();
    let off = 0;
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off);
    size += buf.length;
  }

  if (target) {
    try {
      open();
    } catch (err) {
      giveUp('abrir', err);
    }
  }

  function emit(level, msg) {
    const d = now();
    const text = level === 'log' ? String(msg) : `${level === 'warn' ? 'aviso' : 'error'}: ${msg}`;
    // Un mensaje que llega tarde no reabre el archivo: quedaría abierto para siempre.
    if (target && !closed) {
      try {
        writeLine(`[${stamp(d)}] ${text}`);
        if (level === 'error' && mirrorErrors) stderr(`[${clock(d)}] ${text}`);
        return;
      } catch (err) {
        giveUp('escribir', err);
      }
    }
    try {
      (level === 'error' ? stderr : stdout)(`[${clock(d)}] ${text}`);
    } catch {
      // una consola cerrada (EPIPE) no debe tumbar el daemon
    }
  }

  return {
    log: (msg) => emit('log', msg),
    warn: (msg) => emit('warn', msg),
    error: (msg) => emit('error', msg),
    /** Archivo en uso, o null si escribe por la consola. */
    get file() {
      return target;
    },
    close() {
      closed = true;
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // nada
        }
        fd = null;
      }
    },
  };
}
