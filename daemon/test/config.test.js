import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizeConfig, loadConfig, DEFAULTS } from '../config.js';

test('valores por defecto', () => {
  const cfg = normalizeConfig();
  assert.equal(cfg.port, 7777);
  assert.equal(cfg.doneToIdleMs, 10_000);
  assert.equal(cfg.sessionTimeoutMs, 1_800_000);
  assert.equal(cfg.staleWorkingMs, 600_000);
  assert.equal(cfg.idlePromptIsWaiting, false);
  assert.deepEqual(cfg.colors, DEFAULTS.colors);
});

test('config.json pisa los valores por defecto y el entorno pisa a config.json', () => {
  const cfg = normalizeConfig(
    { port: 8000, doneToIdleMs: 5000, colors: { done: '#00ff00' } },
    { CLAUDE_LIGHT_PORT: '9000' },
  );
  assert.equal(cfg.port, 9000);
  assert.equal(cfg.doneToIdleMs, 5000);
  assert.equal(cfg.colors.done, '#00ff00');
  assert.equal(cfg.colors.idle, DEFAULTS.colors.idle);
});

test('valores inválidos dan un error claro', () => {
  assert.throws(() => normalizeConfig({ port: 70000 }), /puerto/);
  assert.throws(() => normalizeConfig({}, { CLAUDE_LIGHT_PORT: 'abc' }), /CLAUDE_LIGHT_PORT/);
  assert.throws(() => normalizeConfig({ doneToIdleMs: -1 }), /doneToIdleMs/);
  assert.throws(() => normalizeConfig({ idlePromptIsWaiting: 'si' }), /idlePromptIsWaiting/);
  assert.throws(() => normalizeConfig({ colors: { done: 'red; x' } }), /colors\.done/);
});

test('loadConfig: sin archivo usa los valores por defecto; JSON roto falla', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-'));
  try {
    assert.equal(loadConfig({ file: path.join(dir, 'no-existe.json'), env: {} }).port, 7777);
    const file = path.join(dir, 'config.json');
    writeFileSync(file, '{"port": 7800}');
    assert.equal(loadConfig({ file, env: {} }).port, 7800);
    writeFileSync(file, '{ roto');
    assert.throws(() => loadConfig({ file, env: {} }), /no es válido/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('config.example.json es válido', async () => {
  const file = new URL('../../config.example.json', import.meta.url);
  const cfg = loadConfig({ file, env: {} });
  assert.equal(cfg.port, 7777);
});
