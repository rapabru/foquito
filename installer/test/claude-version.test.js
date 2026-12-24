import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findClaude, interruptSupport, parseVersion, supportsInterrupt } from '../claude-version.js';

const supports = (...versions) => supportsInterrupt({ files: versions.map(String), ask: async (f) => parseVersion(f) });

test('parseVersion entiende la salida de claude --version', () => {
  assert.deepEqual(parseVersion('2.1.357 (Claude Code)\n'), [2, 1, 357]);
  assert.equal(parseVersion(''), null);
  assert.equal(parseVersion('command not found'), null);
});

test('supportsInterrupt: desde 2.1.335, comparando números y no texto', async () => {
  for (const v of ['2.1.335', '2.1.1000', '2.2.0', '3.0.0']) assert.equal(await supports(v), true, v);
  for (const v of ['2.1.334', '2.1.99', '2.0.900', '1.9.999']) assert.equal(await supports(v), false, v);
});

test('supportsInterrupt: sin ninguno, con uno viejo o con uno que no contesta, no', async () => {
  assert.equal(await supports(), false);
  assert.equal(await supports('2.1.357', '2.1.100'), false);
  assert.equal(await supports('2.1.357', 'roto'), false);
  assert.equal(await supports('2.1.357', '2.1.336'), true);
});

test('interruptSupport: distingue una versión vieja de no poder saberlo', async () => {
  const support = (...versions) => interruptSupport({ files: versions, ask: async (f) => parseVersion(f) });
  assert.equal(await support('2.1.335', '2.1.357'), 'yes');
  assert.equal(await support('2.1.300'), 'old');
  assert.equal(await support('2.1.357', '2.1.300'), 'old');
  assert.equal(await support('roto', '2.1.300'), 'old', 'la vieja manda aunque otro no conteste');
  assert.equal(await support(), 'unknown');
  assert.equal(await support('roto'), 'unknown');
  assert.equal(await support('2.1.357', 'roto'), 'unknown');
});

test('findClaude busca en el PATH y en las carpetas conocidas, sin repetir', (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'claude-light-version-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const win = process.platform === 'win32';
  const put = (...dir) => {
    const folder = path.join(home, ...dir);
    mkdirSync(folder, { recursive: true });
    const file = path.join(folder, win ? 'claude.cmd' : 'claude');
    writeFileSync(file, '');
    return file;
  };
  const known = put('.local', 'bin');
  const extra = put('con espacios');
  const PATH = [path.dirname(extra), path.dirname(known), 'relativa'].join(path.delimiter);
  // El equipo que corre el test puede tener su propio claude en una carpeta del sistema.
  const mine = findClaude({ env: { PATH }, home }).filter((f) => f.startsWith(home));
  assert.deepEqual(mine.sort(), [known, extra].sort());
});

test('pregunta la versión de verdad a un ejecutable en una carpeta con espacios', async (t) => {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), 'claude-light-version-')), 'con espacios');
  t.after(() => rmSync(path.dirname(dir), { recursive: true, force: true }));
  mkdirSync(dir);
  const win = process.platform === 'win32';
  const file = path.join(dir, win ? 'claude.cmd' : 'claude');
  const say = (v) => {
    writeFileSync(file, win ? `@echo ${v} (Claude Code)\r\n` : `#!/bin/sh\necho "${v} (Claude Code)"\n`);
    if (!win) chmodSync(file, 0o755);
  };
  say('2.1.335');
  assert.equal(await supportsInterrupt({ files: [file] }), true);
  say('2.1.330');
  assert.equal(await supportsInterrupt({ files: [file] }), false);
  assert.equal(await supportsInterrupt({ files: [path.join(dir, 'no-existe')] }), false);
});

test('un claude que no contesta e ignora SIGTERM no deja la consulta colgada', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-version-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'claude');
  writeFileSync(file, '#!/bin/sh\ntrap "" TERM\nn=0\nwhile [ $n -lt 15 ]; do sleep 1; n=$((n+1)); done\n');
  chmodSync(file, 0o755);
  const start = Date.now();
  assert.equal(await interruptSupport({ files: [file] }), 'unknown');
  assert.ok(Date.now() - start < 10_000);
});
