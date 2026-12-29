// Lectura, backup y escritura segura del settings.json del usuario.

import { readFileSync, writeFileSync, renameSync, copyFileSync, statSync, chmodSync, mkdirSync, rmSync, realpathSync, readlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Igual que la herramienta: respeta CLAUDE_CONFIG_DIR si está definida. */
export function defaultSettingsPath(env = process.env) {
  const dir = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(dir, 'settings.json');
}

/** Devuelve { exists, settings }. Si el JSON está roto, lanza un error y no se toca nada. */
export function readSettings(file) {
  let text;
  try {
    // Sin la marca BOM que dejan algunos editores y PowerShell 5 en Windows.
    text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (err) {
    if (err.code === 'ENOENT') return { exists: false, settings: {} };
    throw new Error(`No se pudo leer ${file}: ${err.message}`);
  }
  if (text.trim() === '') return { exists: true, settings: {} };
  try {
    return { exists: true, settings: JSON.parse(text) };
  } catch (err) {
    throw new Error(`${file} no es JSON válido (${err.message}). No se modificó nada.`);
  }
}

function stamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-` +
    `${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
  );
}

/** Copia el archivo a <archivo>.claude-light-<fecha>.bak y devuelve la ruta del backup. */
export function backupSettings(file, now = new Date()) {
  let target = `${file}.claude-light-${stamp(now)}.bak`;
  for (let i = 1; exists(target); i++) target = `${file}.claude-light-${stamp(now)}-${i}.bak`;
  copyFileSync(file, target);
  return target;
}

function exists(file) {
  try {
    statSync(file);
    return true;
  } catch {
    return false;
  }
}

// realpathSync falla con un enlace roto, así que la cadena se sigue a mano hasta el destino que falta.
function realTarget(file) {
  try {
    return realpathSync(file);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  let link;
  try {
    link = readlinkSync(file);
  } catch (err) {
    if (err.code === 'ENOENT') return file;
    throw err;
  }
  return realTarget(path.resolve(realpathSync(path.dirname(file)), link));
}

/**
 * Escribe con un archivo temporal y rename, para no dejar nunca un settings.json a medias.
 * Conserva los permisos del archivo; si no existía, queda legible solo por su dueño.
 */
export function writeSettings(file, settings) {
  mkdirSync(path.dirname(file), { recursive: true });
  // El rename sobre un enlace lo reemplaza por un archivo común (p. ej. si apunta a unos dotfiles).
  const target = realTarget(file);
  const tmp = `${target}.claude-light-${process.pid}.tmp`;
  try {
    // `mode` y `wx` solo sirven si el temporal no existe: puede haber quedado uno de una corrida
    // cortada, o un enlace a otro archivo.
    rmSync(tmp, { force: true });
    writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    try {
      chmodSync(tmp, statSync(target).mode);
    } catch {
      // No había archivo, o el disco no admite permisos: queda en 0600, que nunca lo abre a otros.
    }
    renameSync(tmp, target);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}
