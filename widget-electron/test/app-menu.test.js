import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMenuTemplate } from '../lib/menu.js';
import { DEFAULT_PREFS } from '../lib/prefs.js';

const EMBEDDED = { mode: 'own', port: 7777, lost: false, configError: null, hooks: 'disconnected', openAtLogin: false };

function menu(embedded) {
  const calls = [];
  const record = (name) => (...args) => calls.push([name, ...args]);
  const act = Object.fromEntries(
    ['set', 'quit', 'connect', 'disconnect', 'setOpenAtLogin', 'openDataDir'].map((n) => [n, record(n)]),
  );
  const ctx = { online: true, view: { state: 'idle', sessions: [] }, snapshot: null, prefs: DEFAULT_PREFS, embedded };
  const items = buildMenuTemplate(ctx, act);
  return { calls, items, labels: items.map((i) => i.label).filter(Boolean), find: (l) => items.find((i) => i.label === l) };
}
const embeddedMenu = (patch) => menu({ ...EMBEDDED, ...patch });

test('sin el daemon adentro, el menú no cambia', () => {
  assert.deepEqual(menu(null).labels, menu(undefined).labels);
  assert.deepEqual(menu(null).labels, [
    'Todas las sesiones: en reposo · 0 sesiones',
    'Mostrar la luz',
    'Mirar',
    'Esquina',
    'Tamaño',
    'Colores',
    'Claude Light',
    'Salir',
  ]);
});

test('con el daemon adentro: conectar, abrir al iniciar sesión y la carpeta', () => {
  const m = embeddedMenu();
  assert.equal(m.find('Claude Code: sin conectar').enabled, false);
  assert.equal(m.find('Desconectar'), undefined);
  assert.equal(m.find('Abrir al iniciar sesión').checked, false);
  m.find('Conectar con Claude Code').click();
  m.find('Abrir al iniciar sesión').click();
  m.find('Abrir la carpeta de configuración').click();
  assert.deepEqual(m.calls, [['connect'], ['setOpenAtLogin', true], ['openDataDir']]);
  assert.equal(m.labels.at(-1), 'Salir');
});

test('según settings.json se ofrece conectar, desconectar o las dos', () => {
  const offered = (hooks) => {
    const { labels } = embeddedMenu({ hooks });
    return ['Conectar con Claude Code', 'Desconectar'].map((l) => labels.includes(l));
  };
  assert.deepEqual(offered('connected'), [false, true]);
  assert.deepEqual(offered('partial'), [true, true]);
  assert.deepEqual(offered('other'), [true, true]);
  assert.deepEqual(offered('unreadable'), [true, false]);
  const m = embeddedMenu({ hooks: 'connected', openAtLogin: true });
  m.find('Desconectar').click();
  m.find('Abrir al iniciar sesión').click();
  assert.deepEqual(m.calls, [['disconnect'], ['setOpenAtLogin', false]]);
});

test('si falta Interrupt, dice la causa justo debajo de la línea de la conexión', () => {
  const notices = {
    old: 'Al cancelar, la luz tarda en apagarse: actualizá Claude Code a la 2.1.335 o más nueva',
    unknown: 'Al cancelar, la luz tarda en apagarse: no pude ver qué versión de Claude Code tenés',
  };
  for (const [cause, notice] of Object.entries(notices)) {
    const m = embeddedMenu({ hooks: 'connected', lacksInterrupt: cause });
    assert.equal(m.labels[m.labels.indexOf('Claude Code: conectado') + 1], notice);
    assert.equal(m.find(notice).enabled, false);
    assert.equal(m.labels.filter((l) => l.startsWith('Al cancelar')).length, 1);
  }
  const { labels } = embeddedMenu({ hooks: 'connected', lacksInterrupt: null });
  assert.equal(labels.some((l) => l.startsWith('Al cancelar')), false);
});

test('sin empaquetar no se ofrece abrir al iniciar sesión', () => {
  assert.equal(embeddedMenu({ openAtLogin: null }).find('Abrir al iniciar sesión'), undefined);
});

test('la bandeja dice qué pasa con el daemon y con config.json', () => {
  const notes = (patch) => {
    const { items } = embeddedMenu(patch);
    return items.slice(1, items.findIndex((i) => i.type === 'separator')).map((i) => i.label);
  };
  assert.deepEqual(notes({}), []);
  assert.deepEqual(notes({ lost: true }), []);
  assert.deepEqual(notes({ mode: 'external' }), ['Usa el daemon que ya corre en el puerto 7777']);
  assert.match(notes({ mode: 'external', lost: true })[0], /volvé a abrir la app/);
  assert.equal(notes({ mode: 'blocked' })[0], 'El puerto 7777 lo usa otro programa');
  assert.deepEqual(notes({ mode: 'failed', error: 'listen EACCES' }), ['No pude arrancar el daemon: listen EACCES']);
  assert.match(notes({ configError: 'x' })[0], /^config\.json tiene un error/);
});

test('sin daemon no se puede conectar, pero sí desconectar', () => {
  for (const mode of ['blocked', 'failed']) {
    assert.equal(embeddedMenu({ mode }).find('Conectar con Claude Code').enabled, false);
    assert.equal(embeddedMenu({ mode, hooks: 'connected' }).find('Desconectar').enabled, undefined);
  }
});
