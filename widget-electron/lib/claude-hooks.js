// Conexión con Claude Code desde la app: copia el ejecutable del hook a la carpeta de
// datos y agrega o quita los hooks en settings.json.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { addHooks, removeHooks, isOurHandler } from '../../installer/settings-hooks.js';
import { readSettings, backupSettings, writeSettings } from '../../installer/settings-file.js';

/** `source`: el hook que trae la app; `exe`: la copia que ejecuta Claude Code. */
export function hookPaths({ platform, arch, packaged, resourcesPath, repoDir, dataDir }) {
  const name = platform === 'win32' ? 'claude-light-hook.exe' : 'claude-light-hook';
  const dir = packaged ? path.join(resourcesPath, 'hook') : path.join(repoDir, 'dist', 'hook', `${platform}-${arch}`);
  return { source: path.join(dir, name), exe: path.join(dataDir, 'bin', name) };
}

function readIfExists(file) {
  try {
    return readFileSync(file);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Copia el hook si falta o cambió. Devuelve 'same', 'copied', o 'kept' si no se pudo
 * reemplazar una copia anterior, que sigue sirviendo.
 */
export function copyHook(source, exe) {
  // Se escribe de cero en vez de copiar el archivo: la copia no puede heredar la cuarentena
  // de una app bajada de internet, porque Gatekeeper bloquearía el hook en la Mac.
  const data = readFileSync(source);
  if (readIfExists(exe)?.equals(data)) {
    chmodSync(exe, 0o755);
    return 'same';
  }
  mkdirSync(path.dirname(exe), { recursive: true });
  const tmp = `${exe}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, data);
    chmodSync(tmp, 0o755);
    renameSync(tmp, exe);
    return 'copied';
  } catch (err) {
    rmSync(tmp, { force: true });
    // Windows no deja reemplazar un .exe mientras corre.
    if (existsSync(exe)) return 'kept';
    throw err;
  }
}

function ourHandlers(settings) {
  return Object.values(settings?.hooks ?? {})
    .flat()
    .flatMap((group) => group?.hooks ?? [])
    .filter(isOurHandler);
}

function save(file, exists, settings) {
  if (exists) backupSettings(file);
  writeSettings(file, settings);
}

/**
 * Estado real, leído de settings.json: 'connected', 'partial' (faltan hooks o el
 * ejecutable, o apuntan a otro puerto), 'other' (son de otra instalación),
 * 'disconnected' o 'unreadable'.
 */
export function hooksStatus({ settingsFile, exe, port, interrupt }) {
  try {
    const { settings } = readSettings(settingsFile);
    const pending = addHooks(settings, { exe, port, interrupt }).changes.length;
    const ours = ourHandlers(settings);
    if (ours.length === 0) return 'disconnected';
    if (ours.some((h) => h.command !== exe)) return 'other';
    return pending === 0 && existsSync(exe) ? 'connected' : 'partial';
  } catch {
    return 'unreadable';
  }
}

/**
 * Si los hooks están conectados sin Interrupt porque no se puede agregar. Con `interrupt: null`
 * (la versión de Claude Code todavía se está consultando) es false.
 */
export function lacksInterrupt(hooks) {
  if (hooks.interrupt !== false || hooksStatus(hooks) !== 'connected') return false;
  // Conectado si no se pide Interrupt y a medias si se pide: es lo único que falta.
  return hooksStatus({ ...hooks, interrupt: true }) === 'partial';
}

/**
 * Devuelve lo que dice `copyHook`. Si settings.json no se entiende, lanza un error y no toca nada;
 * si deja de entenderse mientras se copia el ejecutable, lanza un error y no lo escribe.
 */
export function connectHooks({ settingsFile, source, exe, port, interrupt }) {
  const plan = () => {
    const { exists, settings } = readSettings(settingsFile);
    return { exists, ...addHooks(settings, { exe, port, interrupt }) };
  };
  plan();
  const copy = copyHook(source, exe);
  // Copiar es lento y otro programa puede escribir en el medio: se guarda sobre una lectura nueva.
  const { exists, settings, changes } = plan();
  if (changes.length > 0) save(settingsFile, exists, settings);
  return copy;
}

/** Quita los hooks y deja el ejecutable: una sesión abierta puede seguir llamándolo. */
export function disconnectHooks({ settingsFile }) {
  const { exists, settings } = readSettings(settingsFile);
  const result = removeHooks(settings);
  if (result.changes.length > 0) save(settingsFile, exists, result.settings);
}

/**
 * Al arrancar, pone al día el ejecutable y el puerto de los hooks de esta app. El único que
 * agrega es Interrupt, a quien se conectó antes de que existiera. Si no hay hooks, falta otro
 * o son de otra instalación, settings.json queda igual.
 * Devuelve `{ copy, updated }`, o null si no hay hooks de esta app, o si dejó de haberlos
 * mientras se copiaba el ejecutable.
 */
export function syncHooks({ settingsFile, source, exe, port, interrupt }) {
  const plan = () => {
    const { exists, settings } = readSettings(settingsFile);
    const ours = ourHandlers(settings);
    if (ours.length === 0 || ours.some((h) => h.command !== exe)) return null;
    return { exists, ...addHooks(settings, { exe, port, interrupt }) };
  };
  if (!plan()) return null;
  const copy = copyHook(source, exe);
  // Igual que en connectHooks: se decide y se guarda sobre una lectura nueva.
  const fresh = plan();
  if (!fresh) return null;
  const updated = fresh.changes.length > 0 && fresh.changes.every((c) => c.action === 'updated' || c.event === 'Interrupt');
  if (updated) save(settingsFile, fresh.exists, fresh.settings);
  return { copy, updated };
}
