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
    writeFileSync(file, '\uFEFF{"port": 7801}'); // UTF-8 con BOM, como lo guarda PowerShell 5
    assert.equal(loadConfig({ file, env: {} }).port, 7801);
    writeFileSync(file, '{ roto');
    assert.throws(() => loadConfig({ file, env: {} }), /no es válido/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig con dataDir: lee su config.json y, sin logFile, el log va a logs/daemon.log', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-'));
  try {
    const missing = loadConfig({ dataDir: dir, env: {} });
    assert.equal(missing.port, 7777);
    assert.equal(missing.logFile, path.join(dir, 'logs', 'daemon.log'));
    writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ port: 7801, logFile: 'otro.log' }));
    const own = loadConfig({ dataDir: dir, env: {} });
    assert.equal(own.port, 7801);
    assert.equal(own.logFile, path.join(dir, 'otro.log'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('config.example.json es válido', async () => {
  const file = new URL('../../config.example.json', import.meta.url);
  const cfg = loadConfig({ file, env: {} });
  assert.equal(cfg.port, 7777);
  assert.equal(cfg.notify.enabled, false);
});

test('opciones de log: valores por defecto, validación y logFile relativo al config.json', () => {
  const cfg = normalizeConfig();
  assert.equal(cfg.logFile, null);
  assert.equal(cfg.logMaxBytes, 1024 * 1024);
  assert.equal(cfg.logFiles, 5);

  const custom = normalizeConfig({ logFile: 'logs/d.log', logMaxBytes: 4096, logFiles: 2 });
  assert.deepEqual([custom.logFile, custom.logMaxBytes, custom.logFiles], ['logs/d.log', 4096, 2]);
  assert.equal(normalizeConfig({ logFile: null }).logFile, null);

  assert.throws(() => normalizeConfig({ logFile: '' }), /config\.logFile/);
  assert.throws(() => normalizeConfig({ logFile: 3 }), /config\.logFile/);
  assert.throws(() => normalizeConfig({ logMaxBytes: 0 }), /config\.logMaxBytes/);
  assert.throws(() => normalizeConfig({ logMaxBytes: 1.5 }), /config\.logMaxBytes/);
  assert.throws(() => normalizeConfig({ logMaxBytes: '1MB' }), /config\.logMaxBytes/);
  assert.throws(() => normalizeConfig({ logFiles: 0 }), /config\.logFiles/);
  assert.throws(() => normalizeConfig({ logFiles: 101 }), /config\.logFiles/);

  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-'));
  try {
    const file = path.join(dir, 'config.json');
    writeFileSync(file, JSON.stringify({ logFile: path.join('registros', 'daemon.log') }));
    assert.equal(loadConfig({ file, env: {} }).logFile, path.join(dir, 'registros', 'daemon.log'));
    const abs = path.join(dir, 'otro', 'x.log');
    writeFileSync(file, JSON.stringify({ logFile: abs }));
    assert.equal(loadConfig({ file, env: {} }).logFile, abs);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('notify: apagado por defecto, se combina con los valores por defecto y se valida', () => {
  assert.deepEqual(normalizeConfig().notify, {
    enabled: false,
    states: ['waiting', 'done'],
    lang: 'es',
    sound: true,
    banner: true,
    cooldownMs: 10_000,
  });
  const custom = normalizeConfig({ notify: { enabled: true, states: ['done', 'done'], lang: 'en', sound: false, cooldownMs: 0 } }).notify;
  assert.deepEqual(custom, { enabled: true, states: ['done'], lang: 'en', sound: false, banner: true, cooldownMs: 0 });

  assert.throws(() => normalizeConfig({ notify: true }), /config\.notify debe ser un objeto/);
  assert.throws(() => normalizeConfig({ notify: [] }), /config\.notify debe ser un objeto/);
  assert.throws(() => normalizeConfig({ notify: { enabled: 'si' } }), /config\.notify\.enabled/);
  assert.throws(() => normalizeConfig({ notify: { sound: 1 } }), /config\.notify\.sound/);
  assert.throws(() => normalizeConfig({ notify: { states: ['working'] } }), /config\.notify\.states/);
  assert.throws(() => normalizeConfig({ notify: { states: 'done' } }), /config\.notify\.states/);
  assert.throws(() => normalizeConfig({ notify: { cooldownMs: -1 } }), /config\.notify\.cooldownMs/);
  assert.throws(() => normalizeConfig({ notify: { lang: 'fr' } }), /config\.notify\.lang debe ser "es" o "en"/);
  assert.throws(() => normalizeConfig({ notify: { lang: 'EN' } }), /config\.notify\.lang/);
  assert.throws(() => normalizeConfig({ notify: { cooldownMs: '10s' } }), /config\.notify\.cooldownMs/);
});
