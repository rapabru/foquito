import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../cli.js';

function sandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-cli-'));
  const file = path.join(dir, 'settings.json');
  const out = [];
  const io = { log: (m) => out.push(m), error: (m) => out.push(`ERR ${m}`) };
  return { dir, file, out, io, backups: () => readdirSync(dir).filter((f) => f.endsWith('.bak')), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const ORIGINAL = { theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'ajeno' }] }] } };

test('install hace backup, es idempotente y uninstall lo devuelve al original', () => {
  const s = sandbox();
  try {
    writeFileSync(s.file, JSON.stringify(ORIGINAL, null, 2));
    assert.equal(run('install', ['--settings', s.file, '--port', '7790'], s.io), 0);
    assert.equal(s.backups().length, 1);
    const backup = JSON.parse(readFileSync(path.join(s.dir, s.backups()[0]), 'utf8'));
    assert.deepEqual(backup, ORIGINAL);
    const installed = JSON.parse(readFileSync(s.file, 'utf8'));
    assert.equal(installed.hooks.Stop.length, 2);
    assert.deepEqual(installed.hooks.Stop[1].hooks[0].args.slice(1), ['--port', '7790']);

    // segunda vez: nada que hacer, sin backup nuevo
    assert.equal(run('install', ['--settings', s.file, '--port', '7790'], s.io), 0);
    assert.equal(s.backups().length, 1);
    assert.match(s.out.at(-1), /ya estaban instalados/);

    assert.equal(run('uninstall', ['--settings', s.file], s.io), 0);
    assert.equal(s.backups().length, 2);
    assert.deepEqual(JSON.parse(readFileSync(s.file, 'utf8')), ORIGINAL);

    assert.equal(run('uninstall', ['--settings', s.file], s.io), 0);
    assert.match(s.out.at(-1), /Nada que hacer/);
  } finally {
    s.cleanup();
  }
});

test('install avisa cuando no puede agregar Interrupt', () => {
  const s = sandbox();
  try {
    assert.equal(run('install', ['--settings', s.file, '--dry-run'], s.io), 0);
    assert.match(s.out.join('\n'), /Sin el hook Interrupt/);
    s.out.length = 0;
    assert.equal(run('install', ['--settings', s.file, '--dry-run'], { ...s.io, interrupt: true }), 0);
    assert.doesNotMatch(s.out.join('\n'), /Sin el hook/);
    assert.match(s.out.join('\n'), /Interrupt: agregado/);
  } finally {
    s.cleanup();
  }
});

test('--dry-run no escribe nada', () => {
  const s = sandbox();
  try {
    const text = JSON.stringify(ORIGINAL);
    writeFileSync(s.file, text);
    assert.equal(run('install', ['--settings', s.file, '--dry-run', '--port', '7777'], s.io), 0);
    assert.equal(readFileSync(s.file, 'utf8'), text);
    assert.equal(s.backups().length, 0);
  } finally {
    s.cleanup();
  }
});

test('sin settings.json lo crea; con JSON roto no toca nada', () => {
  const s = sandbox();
  try {
    assert.equal(run('install', ['--settings', s.file, '--port', '7777'], s.io), 0);
    assert.equal(s.backups().length, 0);
    assert.ok(JSON.parse(readFileSync(s.file, 'utf8')).hooks.SessionStart);

    writeFileSync(s.file, '{ roto');
    assert.equal(run('install', ['--settings', s.file, '--port', '7777'], s.io), 1);
    assert.equal(readFileSync(s.file, 'utf8'), '{ roto');
    assert.match(s.out.at(-1), /no es JSON válido/);
  } finally {
    s.cleanup();
  }
});

test('opciones inválidas → código 2', () => {
  const s = sandbox();
  try {
    assert.equal(run('install', ['--nada'], s.io), 2);
    assert.equal(run('install', ['--port', 'x'], s.io), 2);
  } finally {
    s.cleanup();
  }
});
