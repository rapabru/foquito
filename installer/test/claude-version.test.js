import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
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

const MODULE = new URL('../claude-version.js', import.meta.url).href;

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-version-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

function script(dir, posix, windows) {
  const win = process.platform === 'win32';
  const file = path.join(dir, win ? 'claude.cmd' : 'claude');
  writeFileSync(file, win ? `@echo off\r\n${windows}\r\n` : `#!/bin/sh\n${posix}\n`);
  if (!win) chmodSync(file, 0o755);
  return file;
}

/** Un envoltorio que lanza un node que se cuelga 30 s; el node deja su PID en `pidFile`. */
function hungWrapper(t) {
  const dir = tempDir(t);
  const pidFile = path.join(dir, 'pid');
  const hang = path.join(dir, 'hang.cjs');
  writeFileSync(hang, `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 30_000);`);
  const line = `"${process.execPath}" "${hang}"`;
  return { file: script(dir, `${line}\necho 2.1.357`, `${line}\r\necho 2.1.357`), pidFile };
}

const readPid = (file) => Number(readFileSync(file, 'utf8'));

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(condition, ms = 15_000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await sleep(20);
  return condition();
}

test('un claude vacío o cortado cuenta como que no contestó', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
  writeFileSync(file, '');
  chmodSync(file, 0o755);
  assert.equal(await interruptSupport({ files: [file] }), 'unknown');
  assert.equal(await supportsInterrupt({ files: [file] }), false);
  mkdirSync(path.join(dir, 'viejo'));
  const old = script(path.join(dir, 'viejo'), 'echo 2.1.300', 'echo 2.1.300');
  assert.equal(await interruptSupport({ files: [file, old] }), 'old');
});

test('al vencer el tope se cierra también lo que lanzó un claude envoltorio', async (t) => {
  const { file, pidFile } = hungWrapper(t);
  assert.equal(await interruptSupport({ files: [file], timeoutMs: 5000 }), 'unknown');
  assert.ok(existsSync(pidFile), 'el envoltorio llegó a lanzar su hijo');
  assert.ok(await until(() => !alive(readPid(pidFile))), 'el hijo quedó huérfano');
});

test('si el envoltorio termina bien, su hijo de fondo sigue vivo y no se espera más del tope', { skip: process.platform === 'win32' }, async (t) => {
  const dir = tempDir(t);
  const pidFile = path.join(dir, 'pid');
  // El hijo hereda el stdout: la salida no se cierra aunque el envoltorio ya terminó.
  const file = script(dir, `sleep 30 &\necho $! > "${pidFile}"\necho 2.1.357`);
  const start = Date.now();
  const support = await interruptSupport({ files: [file], timeoutMs: 3000 });
  const pid = readPid(pidFile);
  t.after(() => process.kill(pid, 'SIGKILL'));
  assert.equal(support, 'yes');
  assert.ok(Date.now() - start < 15_000);
  await sleep(100);
  assert.ok(alive(pid));
});

for (const [how, stop, expected] of [
  ['Ctrl+C', (child) => child.kill('SIGINT'), [null, 'SIGINT']],
  ['process.exit', (child) => child.stdin.end('x'), [7, null]],
]) {
  test(`cortar la consulta con ${how} no deja nada corriendo`, { skip: process.platform === 'win32' }, async (t) => {
    const { file, pidFile } = hungWrapper(t);
    const code = `import { interruptSupport } from ${JSON.stringify(MODULE)};
      process.stdin.once('data', () => process.exit(7));
      await interruptSupport({ files: [${JSON.stringify(file)}], timeoutMs: 20_000 });`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'ignore', 'inherit'] });
    t.after(() => child.kill('SIGKILL')); // si algo falla antes, espera stdin para siempre y node --test no termina
    const ended = new Promise((resolve) => child.once('exit', (...result) => resolve(result)));
    assert.ok(await until(() => existsSync(pidFile) && readPid(pidFile) > 0));
    stop(child);
    assert.deepEqual(await ended, expected);
    assert.ok(await until(() => !alive(readPid(pidFile))), 'el hijo quedó huérfano');
  });
}

test('un claude.cmd en una carpeta con caracteres de cmd.exe, sin la advertencia DEP0190', (t) => {
  const dir = path.join(tempDir(t), 'a & b (c) %PATH% ^d 100%');
  mkdirSync(dir);
  const file = path.join(dir, 'claude.cmd');
  writeFileSync(file, '@echo 2.1.357 (Claude Code)\r\n');
  const code = `import { interruptSupport } from ${JSON.stringify(MODULE)};
    console.log(await interruptSupport({ files: [${JSON.stringify(file)}] }));`;
  const r = spawnSync(process.execPath, ['--trace-deprecation', '--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.doesNotMatch(r.stderr, /DEP0190/);
  // Fuera de Windows no hay quien ejecute un .cmd: ahí solo se comprueba la advertencia.
  assert.equal(r.stdout.trim(), process.platform === 'win32' ? 'yes' : 'unknown');
});
