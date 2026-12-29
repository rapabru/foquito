import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, {
  mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readlinkSync, readFileSync,
  readdirSync, lstatSync, statSync, chmodSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readSettings, backupSettings, writeSettings } from '../settings-file.js';

test('readSettings acepta un settings.json guardado como UTF-8 con BOM', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-'));
  try {
    const file = path.join(dir, 'settings.json');
    writeFileSync(file, '﻿{"model": "x"}');
    assert.deepEqual(readSettings(file), { exists: true, settings: { model: 'x' } });
    writeFileSync(file, '﻿');
    assert.deepEqual(readSettings(file), { exists: true, settings: {} });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Carpeta temporal con `config` (donde Claude Code busca el archivo) y `dotfiles` aparte.
function sandbox(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, 'config');
  const dotfiles = path.join(dir, 'dotfiles');
  mkdirSync(config);
  mkdirSync(dotfiles);
  return {
    config,
    dotfiles,
    file: path.join(config, 'settings.json'),
    real: path.join(dotfiles, 'settings.json'),
  };
}

// En Windows, crear enlaces pide modo desarrollador o permisos de administrador.
function link(t, target, file) {
  try {
    symlinkSync(target, file, 'file');
    return true;
  } catch (err) {
    if (err.code !== 'EPERM') throw err;
    t.skip('no se pueden crear enlaces simbólicos sin modo desarrollador');
    return false;
  }
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function assertWrittenThroughLink({ file, real, config, dotfiles }, target) {
  assert.equal(lstatSync(file).isSymbolicLink(), true);
  assert.equal(readlinkSync(file), target);
  assert.equal(lstatSync(real).isSymbolicLink(), false);
  assert.deepEqual(readJson(real), { model: 'nuevo' });
  assert.deepEqual(readdirSync(config), ['settings.json']);
  assert.deepEqual(readdirSync(dotfiles), ['settings.json']);
}

for (const kind of ['absoluto', 'relativo']) {
  const targetOf = ({ config, real }) => (kind === 'absoluto' ? real : path.relative(config, real));

  test(`writeSettings escribe en el archivo real de un enlace ${kind} y conserva sus permisos`, (t) => {
    const box = sandbox(t);
    writeFileSync(box.real, '{"model": "viejo"}');
    chmodSync(box.real, 0o600);
    if (!link(t, targetOf(box), box.file)) return;
    writeSettings(box.file, { model: 'nuevo' });
    assertWrittenThroughLink(box, targetOf(box));
    // Windows no tiene permisos POSIX.
    if (process.platform !== 'win32') assert.equal(statSync(box.real).mode & 0o777, 0o600);
  });

  test(`writeSettings crea el destino de un enlace ${kind} roto`, (t) => {
    const box = sandbox(t);
    if (!link(t, targetOf(box), box.file)) return;
    writeSettings(box.file, { model: 'nuevo' });
    assertWrittenThroughLink(box, targetOf(box));
  });
}

test('writeSettings sigue una cadena de enlaces rota hasta el último destino', (t) => {
  const box = sandbox(t);
  const middle = path.join(box.dotfiles, 'intermedio.json');
  if (!link(t, 'settings.json', middle) || !link(t, middle, box.file)) return;
  writeSettings(box.file, { model: 'nuevo' });
  assert.equal(readlinkSync(box.file), middle);
  assert.equal(readlinkSync(middle), 'settings.json');
  assert.deepEqual(readJson(box.real), { model: 'nuevo' });
});

test('writeSettings no crea carpetas para un enlace roto y lo deja como estaba', (t) => {
  const box = sandbox(t);
  const target = path.join(box.dotfiles, 'no-existe', 'settings.json');
  if (!link(t, target, box.file)) return;
  assert.throws(() => writeSettings(box.file, { model: 'nuevo' }), { code: 'ENOENT' });
  assert.equal(readlinkSync(box.file), target);
  assert.deepEqual(readdirSync(box.config), ['settings.json']);
  assert.deepEqual(readdirSync(box.dotfiles), []);
});

test('writeSettings actualiza un archivo común', (t) => {
  const { file, config } = sandbox(t);
  writeFileSync(file, '{"model": "viejo"}');
  chmodSync(file, 0o600);
  writeSettings(file, { model: 'nuevo' });
  assert.equal(lstatSync(file).isSymbolicLink(), false);
  assert.deepEqual(readJson(file), { model: 'nuevo' });
  assert.deepEqual(readdirSync(config), ['settings.json']);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('writeSettings crea el archivo y sus carpetas si no existen', (t) => {
  const { config } = sandbox(t);
  const file = path.join(config, 'sin crear', 'settings.json');
  writeSettings(file, { model: 'nuevo' });
  assert.deepEqual(readJson(file), { model: 'nuevo' });
});

const NO_MODES = process.platform === 'win32' && 'Windows no tiene permisos POSIX';
const modeOf = (file) => (statSync(file).mode & 0o777).toString(8);
const tmpOf = (file) => `${file}.claude-light-${process.pid}.tmp`;

function setUmask(t, mask) {
  const previous = process.umask(mask);
  t.after(() => process.umask(previous));
}

/** Reemplaza una función de node:fs también para los módulos que la importaron por nombre. */
function patchFs(t, name, wrap) {
  const original = fs[name];
  fs[name] = wrap(original);
  syncBuiltinESMExports();
  t.after(() => {
    fs[name] = original;
    syncBuiltinESMExports();
  });
}

for (const mode of [0o600, 0o640, 0o644]) {
  test(`writeSettings: el temporal nace 600 y el archivo queda ${mode.toString(8)}, como estaba`, { skip: NO_MODES }, (t) => {
    const { file } = sandbox(t);
    writeFileSync(file, '{"model": "viejo"}');
    chmodSync(file, mode);
    setUmask(t, 0);
    const born = [];
    patchFs(t, 'writeFileSync', (write) => (target, ...rest) => {
      write(target, ...rest);
      born.push([path.basename(target), modeOf(target)]);
    });
    writeSettings(file, { model: 'nuevo' });
    assert.deepEqual(born, [[path.basename(tmpOf(file)), '600']]);
    assert.equal(modeOf(file), mode.toString(8));
    assert.deepEqual(readJson(file), { model: 'nuevo' });
  });

  test(`backupSettings: la copia de un archivo ${mode.toString(8)} no queda más abierta, con cualquier umask`, { skip: NO_MODES }, (t) => {
    const { file } = sandbox(t);
    writeFileSync(file, '{}');
    chmodSync(file, mode);
    setUmask(t, 0);
    for (const mask of [0, 0o022, 0o077]) {
      process.umask(mask);
      const copy = statSync(backupSettings(file)).mode & 0o777;
      assert.equal(copy & ~mode, 0, `umask ${mask.toString(8)}: ${copy.toString(8)}`);
    }
  });
}

test('writeSettings: un settings.json nuevo queda 600, también a través de un enlace roto', { skip: NO_MODES }, (t) => {
  const box = sandbox(t);
  setUmask(t, 0);
  symlinkSync(box.real, box.file);
  writeSettings(box.file, { model: 'nuevo' });
  assert.equal(modeOf(box.real), '600');
  const plain = path.join(box.config, 'otro.json');
  writeSettings(plain, { model: 'nuevo' });
  assert.equal(modeOf(plain), '600');
});

test('writeSettings sigue una cadena de enlaces hasta el archivo real, que conserva sus permisos', (t) => {
  const box = sandbox(t);
  const middle = path.join(box.dotfiles, 'intermedio.json');
  writeFileSync(box.real, '{"model": "viejo"}');
  chmodSync(box.real, 0o640);
  if (!link(t, 'settings.json', middle) || !link(t, middle, box.file)) return;
  writeSettings(box.file, { model: 'nuevo' });
  assert.equal(readlinkSync(box.file), middle);
  assert.equal(readlinkSync(middle), 'settings.json');
  assert.deepEqual(readJson(box.real), { model: 'nuevo' });
  if (!NO_MODES) assert.equal(modeOf(box.real), '640');
});

test('writeSettings: el temporal de una corrida cortada no presta su contenido ni sus permisos', { skip: NO_MODES }, (t) => {
  const { file, config } = sandbox(t);
  writeFileSync(tmpOf(file), 'a medio escribir');
  chmodSync(tmpOf(file), 0o666);
  writeSettings(file, { model: 'nuevo' });
  assert.deepEqual(readJson(file), { model: 'nuevo' });
  assert.equal(modeOf(file), '600');
  assert.deepEqual(readdirSync(config), ['settings.json']);
});

test('writeSettings no escribe a través de un enlace puesto en el lugar del temporal', (t) => {
  const { file, dotfiles } = sandbox(t);
  const victim = path.join(dotfiles, 'ajeno.txt');
  writeFileSync(victim, 'ajeno');
  if (!link(t, victim, tmpOf(file))) return;
  writeSettings(file, { model: 'nuevo' });
  assert.equal(readFileSync(victim, 'utf8'), 'ajeno');
  assert.equal(lstatSync(file).isSymbolicLink(), false);
  assert.deepEqual(readJson(file), { model: 'nuevo' });
});

test('writeSettings: si no se pueden copiar los permisos, escribe igual y queda 600', { skip: NO_MODES }, (t) => {
  const { file } = sandbox(t);
  writeFileSync(file, '{"model": "viejo"}');
  chmodSync(file, 0o644);
  patchFs(t, 'chmodSync', () => () => {
    throw Object.assign(new Error('sin permiso'), { code: 'EPERM' });
  });
  writeSettings(file, { model: 'nuevo' });
  assert.deepEqual(readJson(file), { model: 'nuevo' });
  assert.equal(modeOf(file), '600');
});
