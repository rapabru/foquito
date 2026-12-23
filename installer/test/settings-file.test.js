import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readlinkSync, readFileSync,
  readdirSync, lstatSync, statSync, chmodSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readSettings, writeSettings } from '../settings-file.js';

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
