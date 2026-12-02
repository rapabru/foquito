import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMenuTemplate, projectChoices, statusLine } from '../lib/menu.js';
import { splitSse, parseStateBlock, DaemonClient } from '../lib/daemon-client.js';
import { circleBitmap, hexToRgb } from '../lib/tray-icon.js';
import { DEFAULT_PREFS } from '../lib/prefs.js';
import { createDaemon } from '../../daemon/server.js';
import { normalizeConfig } from '../../daemon/config.js';

const snap = {
  state: 'waiting',
  seq: 3,
  sessions: [
    { id: 'a', project: 'web', state: 'waiting' },
    { id: 'b', project: 'app', state: 'working' },
    { id: 'c', project: 'App', state: 'idle' },
  ],
};

const find = (items, label) => items.find((i) => i.label === label);

test('projectChoices: sin repetir, ordenados y con el elegido aunque no esté activo', () => {
  assert.deepEqual(projectChoices(snap, null), ['App', 'web']);
  assert.deepEqual(projectChoices(snap, 'otro'), ['App', 'otro', 'web']);
  assert.deepEqual(projectChoices(null, null), []);
});

test('statusLine', () => {
  assert.equal(statusLine({ online: false }), 'Sin conexión con el daemon');
  assert.equal(statusLine({ online: true, view: snap, prefs: DEFAULT_PREFS }), 'Todas las sesiones: esperando · 3 sesiones');
  assert.equal(
    statusLine({ online: true, view: { state: 'idle', sessions: [{}] }, prefs: { project: 'app' } }),
    'app: en reposo · 1 sesión',
  );
});

test('buildMenuTemplate: marca lo elegido y cada opción cambia la preferencia', () => {
  const patches = [];
  let quit = false;
  const act = { set: (p) => patches.push(p), quit: () => (quit = true) };
  const prefs = { ...DEFAULT_PREFS, project: 'app', size: 48 };
  const t = buildMenuTemplate({ online: true, snapshot: snap, prefs, displays: [{ id: 1, label: 'Única' }] }, act);

  const mirar = find(t, 'Mirar').submenu;
  assert.equal(find(mirar, 'Todas las sesiones').checked, false);
  assert.equal(find(mirar, 'App').checked, true);
  find(mirar, 'web').click();
  find(mirar, 'Todas las sesiones').click();

  const tam = find(t, 'Tamaño').submenu;
  assert.equal(tam.find((i) => i.checked).label, 'Mediana (48 px)');
  find(find(t, 'Esquina').submenu, 'Abajo a la izquierda').click();
  find(t, 'Mostrar la luz').click();
  find(t, 'Salir').click();

  assert.deepEqual(patches, [{ project: 'web' }, { project: null }, { corner: 'bottom-left' }, { visible: false }]);
  assert.equal(quit, true);
  assert.equal(find(t, 'Pantalla'), undefined, 'con una sola pantalla no hay submenú');
});

test('buildMenuTemplate: con dos pantallas aparece el submenú Pantalla', () => {
  const patches = [];
  const t = buildMenuTemplate(
    { online: false, snapshot: null, prefs: { ...DEFAULT_PREFS, displayId: 2 }, displays: [{ id: 1, label: 'A' }, { id: 2, label: 'B' }] },
    { set: (p) => patches.push(p), quit() {} },
  );
  const pant = find(t, 'Pantalla').submenu;
  assert.equal(find(pant, 'B').checked, true);
  assert.equal(find(pant, 'La principal').checked, false);
  find(pant, 'A').click();
  assert.deepEqual(patches, [{ displayId: 1 }]);
  assert.equal(t[0].label, 'Sin conexión con el daemon');
});

test('splitSse y parseStateBlock', () => {
  const { blocks, rest } = splitSse('retry: 2000\n\nevent: state\nid: 1\ndata: {"state":"idle"}\n\n: ping\n\nevent: sta');
  assert.equal(blocks.length, 3);
  assert.equal(rest, 'event: sta');
  assert.equal(parseStateBlock(blocks[0]), null);
  assert.deepEqual(parseStateBlock(blocks[1]), { state: 'idle' });
  assert.equal(parseStateBlock(blocks[2]), null);
  assert.equal(parseStateBlock('event: state\ndata: {roto'), null);
});

test('circleBitmap: BGRA del tamaño pedido, opaco en el centro y transparente en la esquina', () => {
  assert.deepEqual(hexToRgb('#2f7bff'), [0x2f, 0x7b, 0xff]);
  const px = 16;
  const buf = circleBitmap(px, '#2f7bff');
  assert.equal(buf.length, px * px * 4);
  const center = ((px / 2) * px + px / 2) * 4;
  assert.deepEqual([...buf.subarray(center, center + 4)], [0xff, 0x7b, 0x2f, 255]);
  assert.equal(buf[3], 0);
  assert.ok(circleBitmap(px, '#2f7bff', { dim: true })[center + 3] < 128);
});

test('DaemonClient: se conecta, sigue los cambios y reconecta si el daemon vuelve', async () => {
  const config = normalizeConfig({ port: 0, doneToIdleMs: 60_000 });
  let daemon = createDaemon({ config });
  const port = await daemon.listen(0);
  const client = new DaemonClient({ port, retryMs: 50 });
  const next = (ev) => new Promise((r) => client.once(ev, r));
  try {
    const online = next('online');
    client.start();
    await online;
    assert.equal(client.snapshot.state, 'idle');

    const changed = next('state');
    daemon.store.setSessionState('s', 'working', { cwd: '/x/app' });
    assert.equal((await changed).state, 'working');

    const offline = next('offline');
    await daemon.close();
    await offline;
    assert.equal(client.online, false);

    daemon = createDaemon({ config });
    const back = next('online');
    await daemon.listen(port);
    await back;
    assert.equal(client.online, true);
  } finally {
    client.stop();
    await daemon.close();
  }
});
