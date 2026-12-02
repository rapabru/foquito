// Efectos reales del autoarranque: archivos y procesos. Es lo único que toca el
// sistema; en los tests se reemplaza por un registro en memoria.

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync, rmdirSync, readdirSync, renameSync, chmodSync } from 'node:fs';
import path from 'node:path';

export const realEffects = {
  exists: (p) => existsSync(p),

  mkdir: (p) => mkdirSync(p, { recursive: true }),

  /** Escribe con temporal y rename para no dejar un archivo a medias. */
  writeFile(p, content, { encoding = 'utf8', mode } = {}) {
    mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.claude-light-${process.pid}.tmp`;
    try {
      writeFileSync(tmp, Buffer.from(content, encoding));
      if (mode !== undefined) chmodSync(tmp, mode);
      renameSync(tmp, p);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  },

  remove: (p) => rmSync(p, { force: true }),

  /** Borra la carpeta solo si está vacía; devuelve true si la borró. */
  rmdirIfEmpty(p) {
    try {
      if (readdirSync(p).length > 0) return false;
      rmdirSync(p);
      return true;
    } catch {
      return false;
    }
  },

  sleep(ms) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  },

  run(cmd, args) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    if (r.error) return { status: -1, stdout: '', stderr: r.error.message };
    return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  },

  spawnDetached(cmd, args) {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
  },
};
