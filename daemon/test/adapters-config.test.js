import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildAdapters, validateAdapterConfig, ADAPTER_TYPES } from '../adapters/index.js';
import { loadConfig, parseArgs, resolveConfigFile, CONFIG_FILE, DEFAULTS } from '../config.js';

const colors = DEFAULTS.colors;

test('tipos registrados: wled, openrgb y homeassistant (las plantillas no)', () => {
  assert.deepEqual(Object.keys(ADAPTER_TYPES).sort(), ['homeassistant', 'openrgb', 'wled']);
});

test('un adaptador mal configurado se avisa y se saltea; los demás siguen', () => {
  const lines = [];
  const { entries, warnings } = buildAdapters(
    [
      { type: 'wled', host: '10.0.0.5', name: 'bien' },
      { type: 'nanoleaf', host: 'x' },
      { type: 'wled' },
      { type: 'wled', host: '10.0.0.6', brigthness: 3 },
      { type: 'homeassistant', url: 'http://ha:8123' },
      { type: 'openrgb', colors: { working: 'azul' } },
      { type: 'openrgb', colors: { ocupado: '#fff' } },
      { type: 'openrgb', project: 42 },
      { type: 'openrgb', timeoutMs: 5 },
      'wled',
      null,
      { name: 'sin tipo' },
      { type: 'openrgb', enabled: false, name: 'apagado' },
      { type: 'openrgb', _nota: 'los campos con _ se ignoran' },
    ],
    { colors, log: (l) => lines.push(l) },
  );
  assert.deepEqual(entries.map((e) => e.name), ['bien', 'openrgb#14']);
  assert.equal(warnings.length, 11);
  const text = warnings.join('\n');
  assert.match(text, /adaptador #2 ignorado: tipo desconocido "nanoleaf" \(disponibles: wled, openrgb, homeassistant\)/);
  assert.match(text, /#3 ignorado: falta "host"/);
  assert.match(text, /#4 ignorado: opción desconocida "brigthness"/);
  assert.match(text, /#5 ignorado: falta "webhookId"/);
  assert.match(text, /#6 ignorado: "colors.working" debe ser un color/);
  assert.match(text, /#7 ignorado: "colors.ocupado": estado desconocido/);
  assert.match(text, /#8 ignorado: "project"/);
  assert.match(text, /#9 ignorado: "timeoutMs"/);
  assert.match(text, /#10 ignorado: debe ser un objeto/);
  assert.match(text, /"sin tipo" ignorado: falta "type"/);
});

test('colores: los globales con override por adaptador; nombres repetidos se distinguen', () => {
  const { entries } = buildAdapters(
    [
      { type: 'openrgb', name: 'x', colors: { idle: '#000' } },
      { type: 'openrgb', name: 'x' },
    ],
    { colors: { ...colors, working: '#123456' } },
  );
  assert.equal(entries[0].colors.idle, '#000');
  assert.equal(entries[0].colors.working, '#123456');
  assert.equal(entries[1].colors.idle, colors.idle);
  assert.deepEqual(entries.map((e) => e.name), ['x', 'x~2']);
});

test('dryRun por adaptador y --dry-run global', () => {
  const list = [
    { type: 'wled', host: 'a', dryRun: true },
    { type: 'wled', host: 'b' },
  ];
  assert.deepEqual(buildAdapters(list, { colors }).entries.map((e) => e.dryRun), [true, false]);
  assert.deepEqual(buildAdapters(list, { colors, dryRun: true }).entries.map((e) => e.dryRun), [true, true]);
  assert.throws(() => validateAdapterConfig({ type: 'wled', host: 'a', dryRun: 'si' }, { colors }), /dryRun/);
});

test('config.example.json: trae un ejemplo de cada adaptador, todos válidos y desactivados', () => {
  const cfg = loadConfig({ file: new URL('../../config.example.json', import.meta.url), env: {} });
  assert.deepEqual(cfg.adapters.map((a) => a.type).sort(), ['homeassistant', 'openrgb', 'wled']);
  for (const [i, raw] of cfg.adapters.entries()) {
    const v = validateAdapterConfig(raw, { colors: cfg.colors, index: i });
    assert.equal(v.enabled, false, raw.type);
  }
  const { entries, warnings } = buildAdapters(cfg.adapters, { colors: cfg.colors });
  assert.deepEqual([entries.length, warnings.length], [0, 0]);
});

test('argumentos del daemon: --dry-run, --config y --log-file', () => {
  assert.deepEqual(parseArgs([]), { dryRun: false, config: null, logFile: null, help: false });
  assert.deepEqual(parseArgs(['--dry-run', '--config', 'a.json']), { dryRun: true, config: 'a.json', logFile: null, help: false });
  assert.equal(parseArgs(['--config=b.json']).config, 'b.json');
  assert.throws(() => parseArgs(['--config']), /--config/);
  assert.throws(() => parseArgs(['--nada']), /desconocida/);
  assert.equal(parseArgs(['--log-file', 'x.log']).logFile, path.resolve('x.log'));
  assert.equal(parseArgs(['--log-file=y.log']).logFile, path.resolve('y.log'));
  assert.throws(() => parseArgs(['--log-file']), /--log-file/);
  assert.equal(resolveConfigFile({ config: null }, {}), CONFIG_FILE);
  assert.equal(resolveConfigFile({ config: null }, { CLAUDE_LIGHT_CONFIG: 'c.json' }), path.resolve('c.json'));
  assert.equal(resolveConfigFile({ config: 'd.json' }, { CLAUDE_LIGHT_CONFIG: 'c.json' }), path.resolve('d.json'));
});

test('loadConfig con required: un --config que no existe es un error', () => {
  assert.throws(() => loadConfig({ file: '/no/existe/config.json', env: {}, required: true }), /No se pudo leer/);
  assert.equal(loadConfig({ file: '/no/existe/config.json', env: {} }).port, 7777);
});
