import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hookPaths, copyHook, hooksStatus, lacksInterrupt, connectHooks, disconnectHooks, syncHooks } from '../lib/claude-hooks.js';
import { createInterruptCheck } from '../lib/interrupt-check.js';
import { addHooks, EVENTS } from '../../installer/settings-hooks.js';

const FOREIGN = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'otro' }] }] }, model: 'x' };

/** Carpeta temporal con un hook de mentira en la app y la configuración de Claude Code aparte. */
function setup(t, { settings } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-app-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repoDir = path.join(dir, 'repo');
  const paths = hookPaths({ platform: 'darwin', arch: 'arm64', packaged: false, repoDir, dataDir: path.join(dir, 'datos') });
  mkdirSync(path.dirname(paths.source), { recursive: true });
  writeFileSync(paths.source, 'hook v1');
  mkdirSync(path.join(dir, 'claude'));
  const settingsFile = path.join(dir, 'claude', 'settings.json');
  if (settings !== undefined) writeFileSync(settingsFile, typeof settings === 'string' ? settings : JSON.stringify(settings));
  return {
    ...paths,
    settingsFile,
    port: 7795,
    interrupt: true,
    read: () => JSON.parse(readFileSync(settingsFile, 'utf8')),
    raw: () => readFileSync(settingsFile, 'utf8'),
    files: () => readdirSync(path.dirname(settingsFile)),
  };
}

test('hookPaths: de los recursos si está empaquetada, de dist/hook si no; .exe en Windows', () => {
  const base = { arch: 'x64', resourcesPath: 'recursos', repoDir: 'repo', dataDir: 'datos' };
  assert.deepEqual(hookPaths({ ...base, platform: 'win32', packaged: true }), {
    source: path.join('recursos', 'hook', 'claude-light-hook.exe'),
    exe: path.join('datos', 'bin', 'claude-light-hook.exe'),
  });
  assert.equal(
    hookPaths({ ...base, platform: 'darwin', packaged: false }).source,
    path.join('repo', 'dist', 'hook', 'darwin-x64', 'claude-light-hook'),
  );
});

test('copyHook: copia, no reescribe si es igual, actualiza si cambió y no deja temporales', (t) => {
  const h = setup(t);
  assert.equal(copyHook(h.source, h.exe), 'copied');
  if (process.platform !== 'win32') assert.equal(statSync(h.exe).mode & 0o777, 0o755);
  const { ino, mtimeMs } = statSync(h.exe);
  assert.equal(copyHook(h.source, h.exe), 'same');
  assert.deepEqual([statSync(h.exe).ino, statSync(h.exe).mtimeMs], [ino, mtimeMs]);
  writeFileSync(h.source, 'hook v2');
  assert.equal(copyHook(h.source, h.exe), 'copied');
  assert.equal(readFileSync(h.exe, 'utf8'), 'hook v2');
  assert.deepEqual(readdirSync(path.dirname(h.exe)), [path.basename(h.exe)]);
});

test('copyHook: si no se puede reemplazar, queda la copia anterior; sin copia anterior es un error', (t) => {
  if (process.platform === 'win32' || process.getuid() === 0) return t.skip('necesita permisos POSIX');
  const h = setup(t);
  const bin = path.dirname(h.exe);
  copyHook(h.source, h.exe);
  writeFileSync(h.source, 'hook v2');
  chmodSync(bin, 0o555);
  try {
    assert.equal(copyHook(h.source, h.exe), 'kept');
    assert.equal(readFileSync(h.exe, 'utf8'), 'hook v1');
    assert.throws(() => copyHook(h.source, path.join(bin, 'otro')), /EACCES/);
  } finally {
    chmodSync(bin, 0o755);
  }
});

test('conectar y desconectar: los hooks propios entran y salen, los ajenos quedan, con backup', (t) => {
  const h = setup(t, { settings: FOREIGN });
  assert.equal(hooksStatus(h), 'disconnected');
  assert.equal(connectHooks(h), 'copied');
  assert.equal(hooksStatus(h), 'connected');
  const connected = h.read();
  assert.deepEqual(Object.keys(connected.hooks).sort(), EVENTS.map((e) => e.event).sort());
  assert.deepEqual(connected.hooks.Stop[0], FOREIGN.hooks.Stop[0]);
  assert.deepEqual(connected.hooks.Stop[1].hooks[0].args, ['--port', '7795']);
  assert.equal(connected.hooks.Stop[1].hooks[0].command, h.exe);
  assert.equal(h.files().filter((f) => f.endsWith('.bak')).length, 1);

  const before = h.raw();
  assert.equal(connectHooks(h), 'same');
  assert.equal(h.raw(), before);
  assert.equal(h.files().length, 2, 'sin cambios no hay otro backup');

  disconnectHooks(h);
  assert.deepEqual(h.read(), FOREIGN);
  assert.equal(readFileSync(h.exe, 'utf8'), 'hook v1', 'el ejecutable queda');
});

test('un settings.json roto: conectar y desconectar dan error y no tocan nada', (t) => {
  const h = setup(t, { settings: '{ roto' });
  assert.equal(hooksStatus(h), 'unreadable');
  assert.throws(() => connectHooks(h), /no es JSON válido/);
  assert.throws(() => disconnectHooks(h), /no es JSON válido/);
  assert.equal(h.raw(), '{ roto');
  assert.deepEqual(h.files(), ['settings.json']);
  assert.throws(() => statSync(h.exe), /ENOENT/);
});

test('hooksStatus: otra instalación, hooks que faltan, otro puerto y ejecutable borrado', (t) => {
  const h = setup(t, { settings: addHooks({}, { script: '/Users/ana/claude-light/installer/claude-light-hook.mjs' }).settings });
  assert.equal(hooksStatus(h), 'other');
  connectHooks(h);
  assert.equal(hooksStatus(h), 'connected');
  assert.equal(hooksStatus({ ...h, port: 7796 }), 'partial');
  const settings = h.read();
  delete settings.hooks.Stop;
  writeFileSync(h.settingsFile, JSON.stringify(settings));
  assert.equal(hooksStatus(h), 'partial');
  connectHooks(h);
  rmSync(h.exe);
  assert.equal(hooksStatus(h), 'partial');
});

test('syncHooks: pone al día el ejecutable y el puerto, y si no cambió nada no escribe', (t) => {
  const h = setup(t, { settings: FOREIGN });
  assert.equal(syncHooks(h), null);
  assert.deepEqual(h.read(), FOREIGN);
  connectHooks(h);
  const before = h.raw();
  assert.deepEqual(syncHooks(h), { copy: 'same', updated: false });
  assert.equal(h.raw(), before);

  writeFileSync(h.source, 'hook v2');
  assert.deepEqual(syncHooks({ ...h, port: 7796 }), { copy: 'copied', updated: true });
  assert.equal(readFileSync(h.exe, 'utf8'), 'hook v2');
  assert.equal(hooksStatus({ ...h, port: 7796 }), 'connected');
  assert.deepEqual(h.read().hooks.Stop[0], FOREIGN.hooks.Stop[0]);
});

test('syncHooks: no repone un hook que sacaron a mano ni toca los de otra instalación', (t) => {
  const h = setup(t);
  connectHooks(h);
  const settings = h.read();
  delete settings.hooks.Stop;
  writeFileSync(h.settingsFile, JSON.stringify(settings));
  assert.equal(syncHooks({ ...h, port: 7796 }).updated, false);
  assert.deepEqual(h.read(), settings);

  const other = addHooks({}, { exe: '/Users/ana/otra/claude-light-hook' }).settings;
  writeFileSync(h.settingsFile, JSON.stringify(other));
  assert.equal(syncHooks(h), null);
  assert.deepEqual(h.read(), other);
});

test('syncHooks: quien estaba conectado con los 9 hooks recibe Interrupt solo si se puede', (t) => {
  const h = setup(t, { settings: FOREIGN });
  connectHooks({ ...h, interrupt: false });
  const nine = h.raw();
  assert.equal(Object.keys(h.read().hooks).length, 9);
  assert.equal(hooksStatus({ ...h, interrupt: false }), 'connected');
  assert.equal(syncHooks({ ...h, interrupt: false }).updated, false);
  assert.equal(h.raw(), nine);

  assert.equal(syncHooks(h).updated, true);
  assert.equal(h.read().hooks.Interrupt[0].hooks[0].command, h.exe);
  assert.deepEqual(h.read().hooks.Stop[0], FOREIGN.hooks.Stop[0]);
  assert.equal(hooksStatus(h), 'connected');
  assert.equal(hooksStatus({ ...h, interrupt: false }), 'connected');
  assert.equal(syncHooks(h).updated, false);
});

test('syncHooks: si falta otro hook, tampoco agrega Interrupt', (t) => {
  const h = setup(t);
  connectHooks({ ...h, interrupt: false });
  const settings = h.read();
  delete settings.hooks.Stop;
  writeFileSync(h.settingsFile, JSON.stringify(settings));
  assert.equal(syncHooks(h).updated, false);
  assert.deepEqual(h.read(), settings);
});

test('lacksInterrupt: conectado sin Interrupt, y solo cuando ya se sabe que no se puede agregar', (t) => {
  const h = setup(t, { settings: FOREIGN });
  connectHooks({ ...h, interrupt: null });
  assert.equal(Object.keys(h.read().hooks).length, 9);
  assert.equal(lacksInterrupt({ ...h, interrupt: false }), true);

  const pending = { ...h, interrupt: null };
  assert.equal(lacksInterrupt(pending), false);
  assert.equal(hooksStatus(pending), 'connected');
  assert.equal(syncHooks(pending).updated, false);

  assert.equal(syncHooks(h).updated, true, 'de 9 a 10 hooks cuando se sabe que se puede');
  assert.equal(lacksInterrupt(h), false);
});

test('lacksInterrupt: cuenta el Interrupt de esta app, no uno ajeno', (t) => {
  const h = setup(t, { settings: { hooks: { Interrupt: FOREIGN.hooks.Stop } } });
  connectHooks({ ...h, interrupt: false });
  assert.equal(lacksInterrupt({ ...h, interrupt: false }), true);
  connectHooks(h);
  assert.equal(lacksInterrupt({ ...h, interrupt: false }), false);
});

test('lacksInterrupt: sin conectar, a medias, de otra instalación o ilegible, no', (t) => {
  const h = { ...setup(t), interrupt: false };
  const check = (status) => {
    assert.equal(hooksStatus(h), status);
    assert.equal(lacksInterrupt(h), false, status);
  };
  check('disconnected');
  connectHooks(h);
  const settings = h.read();
  delete settings.hooks.Stop;
  writeFileSync(h.settingsFile, JSON.stringify(settings));
  check('partial');
  writeFileSync(h.settingsFile, JSON.stringify(addHooks({}, { exe: '/Users/ana/otra/claude-light-hook' }).settings));
  check('other');
  writeFileSync(h.settingsFile, '{ roto');
  check('unreadable');
});

test('desconectar mientras se consulta la versión no repone los hooks', async (t) => {
  const h = setup(t, { settings: FOREIGN });
  connectHooks({ ...h, interrupt: false });
  let answer;
  const check = createInterruptCheck({
    query: () => new Promise((resolve) => (answer = resolve)),
    onChange: () => syncHooks(h),
  });
  const done = check.run(() => connectHooks(h));
  check.cancelPending();
  disconnectHooks(h);
  answer('yes');
  await done;
  assert.deepEqual(h.read(), FOREIGN);
});

/** Corre `write` justo cuando el ejecutable nuevo queda en su lugar, como otro programa que escribe en ese momento. */
function duringCopy(t, exe, write) {
  const original = fs.renameSync;
  const restore = () => {
    fs.renameSync = original;
    syncBuiltinESMExports();
  };
  t.after(restore);
  fs.renameSync = (from, to) => {
    original(from, to);
    if (to !== exe) return;
    restore();
    write();
  };
  syncBuiltinESMExports();
}

test('connectHooks conserva lo que otro programa escribió mientras copiaba el ejecutable', (t) => {
  const h = setup(t, { settings: { permissions: { allow: ['A'] } } });
  const theirs = { ...FOREIGN, permissions: { allow: ['A', 'B'] } };
  duringCopy(t, h.exe, () => writeFileSync(h.settingsFile, JSON.stringify(theirs)));
  assert.equal(connectHooks(h), 'copied');
  assert.equal(hooksStatus(h), 'connected');
  const { hooks, ...rest } = h.read();
  assert.deepEqual(rest, { permissions: theirs.permissions, model: 'x' });
  assert.deepEqual(hooks.Stop[0], FOREIGN.hooks.Stop[0]);
});

test('syncHooks conserva lo que otro programa escribió mientras copiaba el ejecutable', (t) => {
  const h = setup(t, { settings: FOREIGN });
  connectHooks(h);
  writeFileSync(h.source, 'hook v2');
  const theirs = { ...h.read(), permissions: { allow: ['B'] } };
  duringCopy(t, h.exe, () => writeFileSync(h.settingsFile, JSON.stringify(theirs)));
  assert.deepEqual(syncHooks({ ...h, port: 7796 }), { copy: 'copied', updated: true });
  assert.equal(hooksStatus({ ...h, port: 7796 }), 'connected');
  assert.deepEqual(h.read().permissions, theirs.permissions);
});

test('syncHooks: si mientras copiaba sacaron los hooks o pasaron a otra instalación, no los repone', (t) => {
  const h = setup(t);
  const others = [FOREIGN, addHooks({}, { exe: '/Users/ana/otra/claude-light-hook' }).settings];
  for (const [i, theirs] of others.entries()) {
    writeFileSync(h.settingsFile, '{}');
    connectHooks(h);
    writeFileSync(h.source, `hook nuevo ${i}`);
    const files = h.files().length;
    duringCopy(t, h.exe, () => writeFileSync(h.settingsFile, JSON.stringify(theirs)));
    assert.equal(syncHooks({ ...h, port: 7796 }), null);
    assert.deepEqual(h.read(), theirs);
    assert.equal(h.files().length, files, 'sin backup nuevo');
  }
});

test('si settings.json se rompe mientras se copia el ejecutable: error y no se escribe', (t) => {
  const h = setup(t, { settings: FOREIGN });
  const breakIt = () => writeFileSync(h.settingsFile, '{ roto');
  duringCopy(t, h.exe, breakIt);
  assert.throws(() => connectHooks(h), /no es JSON válido/);
  assert.equal(h.raw(), '{ roto');
  assert.deepEqual(h.files(), ['settings.json']);

  writeFileSync(h.settingsFile, JSON.stringify(FOREIGN));
  connectHooks(h);
  writeFileSync(h.source, 'hook v2');
  const files = h.files();
  duringCopy(t, h.exe, breakIt);
  assert.throws(() => syncHooks({ ...h, port: 7796 }), /no es JSON válido/);
  assert.equal(h.raw(), '{ roto');
  assert.deepEqual(h.files(), files);
});

test('syncHooks: un settings.json roto da error y no se copia el ejecutable', (t) => {
  const h = setup(t);
  connectHooks(h);
  writeFileSync(h.source, 'hook v2');
  const invalid = { ...h.read() };
  invalid.hooks = { ...invalid.hooks, PreToolUse: { no: 'es una lista' } };
  for (const text of ['{ roto', JSON.stringify(invalid)]) {
    writeFileSync(h.settingsFile, text);
    assert.throws(() => syncHooks({ ...h, port: 7796 }), /settings\.json/);
    assert.equal(h.raw(), text);
    assert.equal(readFileSync(h.exe, 'utf8'), 'hook v1');
  }
});
