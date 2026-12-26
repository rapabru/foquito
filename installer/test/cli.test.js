import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../cli.js';
import { addHooks } from '../settings-hooks.js';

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

for (const mode of [0o600, 0o640, 0o644]) {
  test(`un settings.json ${mode.toString(8)} conserva sus permisos, y las copias también`, { skip: process.platform === 'win32' && 'Windows no tiene permisos POSIX' }, () => {
    const s = sandbox();
    const modes = () => readdirSync(s.dir).map((f) => statSync(path.join(s.dir, f)).mode & 0o777);
    try {
      writeFileSync(s.file, JSON.stringify(ORIGINAL));
      chmodSync(s.file, mode);
      assert.equal(run('install', ['--settings', s.file, '--port', '7790'], s.io), 0);
      assert.deepEqual(modes(), [mode, mode]);
      assert.equal(run('uninstall', ['--settings', s.file, '--port', '7790'], s.io), 0);
      assert.deepEqual(modes(), [mode, mode, mode]);
      assert.deepEqual(JSON.parse(readFileSync(s.file, 'utf8')), ORIGINAL);
    } finally {
      s.cleanup();
    }
  });
}

const CLI_URL = new URL('../cli.js', import.meta.url).href;
const NPM = { npm_lifecycle_event: 'install-hooks', npm_lifecycle_script: 'node installer/install-hooks.js' };

// En otro proceso: si la opción se perdiera, se escribiría en el settings.json por defecto,
// que acá está en una carpeta temporal.
function runIsolated(mode, argv, env = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-cli-'));
  const files = () =>
    readdirSync(dir, { recursive: true })
      .sort()
      .map((f) => [f, statSync(path.join(dir, f)).isFile() && readFileSync(path.join(dir, f), 'utf8')]);
  try {
    const config = path.join(dir, 'config');
    const cwd = path.join(dir, 'cwd');
    for (const d of [config, cwd]) mkdirSync(d);
    // Con hooks propios de otro puerto, tanto install como uninstall tendrían algo para cambiar.
    const { settings } = addHooks(ORIGINAL, { port: 7790 });
    writeFileSync(path.join(config, 'settings.json'), JSON.stringify(settings));
    const before = files();
    const code = `import { run } from ${JSON.stringify(CLI_URL)}; process.exitCode = run(${JSON.stringify(mode)}, process.argv.slice(1));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, '--', ...argv], {
      cwd,
      encoding: 'utf8',
      env: { SystemRoot: process.env.SystemRoot ?? '', HOME: dir, USERPROFILE: dir, CLAUDE_CONFIG_DIR: config, ...env },
    });
    return { status: r.status, stderr: r.stderr, before, after: files() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const NO_PATH = /--settings necesita una ruta/;
const NO_PORT = /--port necesita un número entre 1 y 65535/;
const INCOMPLETE = [
  [['--settings'], NO_PATH],
  [['--settings', ''], NO_PATH],
  [['--settings', '--dry-run'], NO_PATH],
  [['--settings', '--port', '7791'], NO_PATH],
  [['--settings', '-h'], NO_PATH],
  [['--port', '7791', '--settings'], NO_PATH],
  [['--port'], NO_PORT],
  [['--port', ''], NO_PORT],
  [['--port', '--dry-run'], NO_PORT],
  [['--port', '--settings', 'otro.json'], NO_PORT],
  // Lo que deja npm en PowerShell con `npm run install-hooks -- --settings=`.
  [[], NO_PATH, { ...NPM, npm_config_settings: '' }],
  [[], NO_PORT, { ...NPM, npm_config_port: '' }],
  [['--port', '7791'], NO_PATH, { ...NPM, npm_config_settings: '' }],
  [[], /npm se quedó con --settings/, { ...NPM, npm_config_settings: 'true' }],
];

for (const mode of ['install', 'uninstall']) {
  for (const [argv, message, env] of INCOMPLETE) {
    const shown = [...argv.map((a) => a || "''"), ...Object.entries(env ?? {}).slice(2).map(([k, v]) => `${k}=${v}`)].join(' ');
    test(`${mode} ${shown}: error de uso, sin escribir en ningún lado`, () => {
      const r = runIsolated(mode, argv, env);
      assert.deepEqual(r.after, r.before);
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, message);
    });
  }
}
