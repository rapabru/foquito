import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addHooks, removeHooks, isOurHandler, buildHandler, EVENTS } from '../settings-hooks.js';

// Imita el settings.json real: hooks de otra herramienta en varios eventos y otras claves.
const foreign = (name) => ({ type: 'command', command: `otra-herramienta ${name}` });
const ORIGINAL = Object.freeze({
  model: 'opus',
  permissions: { allow: ['Bash(ls:*)'] },
  hooks: {
    SessionStart: [{ hooks: [foreign('start')] }],
    Stop: [{ hooks: [foreign('stop')] }],
    PreToolUse: [{ matcher: '*', hooks: [foreign('pre')] }],
    PostToolUse: [{ matcher: '*', hooks: [foreign('post')] }],
  },
  statusLine: { type: 'command', command: 'algo' },
});

const opts = { script: '/repo/installer/claude-light-hook.mjs', port: 7777, interrupt: true };
const exeOpts = { exe: 'C:\\Users\\ana\\Claude Light\\claude-light-hook.exe', port: 7777, interrupt: true };

test('addHooks suma un grupo propio por evento sin tocar los ajenos', () => {
  const { settings, changes } = addHooks(ORIGINAL, opts);
  assert.equal(changes.length, EVENTS.length);
  assert.ok(changes.every((c) => c.action === 'added'));
  assert.deepEqual(settings.model, 'opus');
  assert.deepEqual(settings.statusLine, ORIGINAL.statusLine);
  assert.deepEqual(settings.hooks.PreToolUse, ORIGINAL.hooks.PreToolUse);
  assert.deepEqual(settings.hooks.Stop[0], ORIGINAL.hooks.Stop[0]);
  assert.deepEqual(settings.hooks.Stop[1], { hooks: [buildHandler(opts)] });
  assert.equal(settings.hooks.Notification[0].matcher.includes('permission_prompt'), true);
  assert.equal(settings.hooks.SubagentStop, undefined);
  // no muta la entrada
  assert.equal(ORIGINAL.hooks.Stop.length, 1);
});

test('el handler es un command con node y el script, sin shell', () => {
  assert.deepEqual(buildHandler(opts), {
    type: 'command',
    command: 'node',
    args: ['/repo/installer/claude-light-hook.mjs', '--port', '7777'],
    timeout: 3,
  });
});

test('con un ejecutable, el handler lo corre directo', () => {
  assert.deepEqual(buildHandler(exeOpts), {
    type: 'command',
    command: 'C:\\Users\\ana\\Claude Light\\claude-light-hook.exe',
    args: ['--port', '7777'],
    timeout: 3,
  });
});

test('Interrupt solo se agrega con interrupt; si ya estaba, se mantiene al día', () => {
  assert.equal(EVENTS.length, 10);
  const without = addHooks(ORIGINAL, { ...opts, interrupt: false });
  assert.equal(without.changes.length, 9);
  assert.equal('Interrupt' in without.settings.hooks, false);
  assert.deepEqual(addHooks(without.settings, opts).changes, [{ event: 'Interrupt', action: 'added' }]);

  const moved = addHooks(addHooks(ORIGINAL, opts).settings, { ...opts, port: 7800, interrupt: false });
  assert.equal(moved.changes.length, 10);
  assert.deepEqual(moved.settings.hooks.Interrupt[0].hooks[0].args.slice(1), ['--port', '7800']);

  const foreignOnly = { hooks: { Interrupt: [{ hooks: [foreign('x')] }] } };
  assert.deepEqual(addHooks(foreignOnly, { ...opts, interrupt: false }).settings.hooks.Interrupt, foreignOnly.hooks.Interrupt);
});

test('addHooks es idempotente', () => {
  const once = addHooks(ORIGINAL, opts).settings;
  const twice = addHooks(once, opts);
  assert.equal(twice.changes.length, 0);
  assert.deepEqual(twice.settings, once);
});

test('si cambia el puerto o la ruta, reemplaza el grupo propio en vez de duplicarlo', () => {
  const once = addHooks(ORIGINAL, opts).settings;
  const moved = addHooks(once, { script: 'C:\\otra\\ruta\\claude-light-hook.mjs', port: 7800, interrupt: true });
  assert.equal(moved.changes.length, EVENTS.length);
  assert.ok(moved.changes.every((c) => c.action === 'updated'));
  assert.equal(moved.settings.hooks.Stop.length, 2);
  assert.deepEqual(moved.settings.hooks.Stop[1].hooks[0].args, ['C:\\otra\\ruta\\claude-light-hook.mjs', '--port', '7800']);
});

test('instalar el ejecutable reemplaza los hooks del repo, y al revés: nunca quedan dos', () => {
  for (const [from, to] of [[opts, exeOpts], [exeOpts, opts]]) {
    const { settings, changes } = addHooks(addHooks(ORIGINAL, from).settings, to);
    assert.deepEqual(settings, addHooks(ORIGINAL, to).settings);
    assert.deepEqual(changes, EVENTS.map(({ event }) => ({ event, action: 'updated' })));
    assert.equal(addHooks(settings, to).changes.length, 0);
  }
});

test('removeHooks saca los dos tipos de hook', () => {
  const both = { hooks: { Stop: [{ hooks: [foreign('x'), buildHandler(opts)] }, { hooks: [buildHandler(exeOpts)] }] } };
  const { settings, changes } = removeHooks(both);
  assert.deepEqual(settings, { hooks: { Stop: [{ hooks: [foreign('x')] }] } });
  assert.deepEqual(changes, [{ event: 'Stop', action: 'removed', count: 2 }]);
  assert.deepEqual(removeHooks(addHooks(ORIGINAL, exeOpts).settings).settings, ORIGINAL);
});

test('removeHooks deja el settings exactamente como estaba', () => {
  const installed = addHooks(ORIGINAL, opts).settings;
  const { settings, changes } = removeHooks(installed);
  assert.equal(changes.length, EVENTS.length);
  assert.deepEqual(settings, ORIGINAL);
});

test('removeHooks sin nada propio no cambia nada', () => {
  const { settings, changes } = removeHooks(ORIGINAL);
  assert.equal(changes.length, 0);
  assert.deepEqual(settings, ORIGINAL);
  assert.deepEqual(removeHooks({}).settings, {});
});

test('instalar y desinstalar en un settings vacío lo deja vacío', () => {
  const installed = addHooks({}, opts).settings;
  assert.equal(Object.keys(installed.hooks).length, EVENTS.length);
  assert.deepEqual(removeHooks(installed).settings, {});
});

test('removeHooks no borra un grupo ajeno que comparte lista con el nuestro', () => {
  const mixed = {
    hooks: { Stop: [{ hooks: [foreign('x'), buildHandler(opts)] }] },
  };
  assert.deepEqual(removeHooks(mixed).settings, { hooks: { Stop: [{ hooks: [foreign('x')] }] } });
});

test('isOurHandler reconoce el script en rutas de Mac y de Windows', () => {
  assert.ok(isOurHandler(buildHandler(opts)));
  assert.ok(isOurHandler({ type: 'command', command: 'node', args: ['C:\\x\\claude-light-hook.mjs'] }));
  assert.ok(!isOurHandler({ type: 'command', command: 'node', args: ['/x/otro.mjs'] }));
  assert.ok(!isOurHandler({ type: 'http', url: 'http://127.0.0.1:7777/hook' }));
  assert.ok(!isOurHandler(foreign('x')));
  assert.ok(!isOurHandler(null));
});

test('isOurHandler reconoce el ejecutable en rutas de Mac y de Windows', () => {
  const command = (file) => ({ type: 'command', command: file, args: ['--port', '7777'] });
  assert.ok(isOurHandler(command('/Applications/Claude Light.app/Contents/Resources/claude-light-hook')));
  assert.ok(isOurHandler(command('C:\\Users\\ana\\Claude Light\\claude-light-hook.exe')));
  assert.ok(isOurHandler(command('C:/Users/ana/Claude Light/claude-light-hook.exe')));
  assert.ok(!isOurHandler(command('/x/otro-claude-light-hook')));
  assert.ok(!isOurHandler(command('/x/claude-light-hook/otro')));
  assert.ok(!isOurHandler({ type: 'http', command: '/x/claude-light-hook' }));
});

test('formas inválidas dan error y no se toca nada', () => {
  assert.throws(() => addHooks([], opts), /objeto/);
  assert.throws(() => addHooks({ hooks: [] }, opts), /hooks/);
  assert.throws(() => addHooks({ hooks: { Stop: {} } }, opts), /hooks\.Stop/);
  assert.throws(() => removeHooks({ hooks: 'x' }), /hooks/);
});
