import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoverNpmArgs } from '../npm-args.js';

const NPM = { npm_lifecycle_event: 'install-autostart', npm_lifecycle_script: 'node installer/install-autostart.js' };

test('fuera de npm run no cambia nada', () => {
  const argv = ['--widget', 'electron'];
  assert.deepEqual(recoverNpmArgs(argv, { npm_config_dry_run: 'true' }, { flags: ['dry-run'] }), { argv, notes: [] });
});

test('recupera las opciones sin valor que npm se quedó, una sola vez', () => {
  const r = recoverNpmArgs([], { ...NPM, npm_config_dry_run: 'true' }, { flags: ['dry-run'] });
  assert.deepEqual(r.argv, ['--dry-run']);
  assert.match(r.notes[0], /npm se quedó con --dry-run .*PowerShell/);
  const twice = recoverNpmArgs(['--dry-run'], { ...NPM, npm_config_dry_run: 'true' }, { flags: ['dry-run'] });
  assert.deepEqual(twice, { argv: ['--dry-run'], notes: [] });
  assert.deepEqual(recoverNpmArgs([], { ...NPM, npm_config_dry_run: 'false' }, { flags: ['dry-run'] }).argv, []);
});

test('si npm se quedó con una opción con valor, corta y dice qué correr', () => {
  assert.throws(
    () => recoverNpmArgs([], { ...NPM, npm_config_widget: 'electron' }, { values: ['widget'] }),
    /npm se quedó con --widget: .*Corré `node installer\/install-autostart\.js …` directamente, o usá npm\.cmd/,
  );
  // con guiones: --session-id llega como npm_config_session_id
  assert.throws(() => recoverNpmArgs([], { ...NPM, npm_config_session_id: 'x' }, { values: ['session-id'] }), /--session-id/);
  // si la opción sí llegó en argv, no hay nada que recuperar
  assert.deepEqual(recoverNpmArgs(['--widget=electron'], { ...NPM, npm_config_widget: 'electron' }, { values: ['widget'] }).argv, ['--widget=electron']);
});
