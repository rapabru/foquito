import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import * as orgb from '../adapters/openrgb.js';
import { StateStore } from '../state.js';
import { createAdapterManager } from '../adapters/manager.js';
import { DEFAULTS } from '../config.js';
import { startFakeOpenRGB, serializeController, decodeUpdateLeds, freePort, waitUntil } from '../../scripts/fake-hardware.js';

const FAST = { baseMs: 20, maxMs: 100, factor: 2 };
const { PKT } = orgb;

function setup(raw, { dryRun = false, versionTimeoutMs = 300, pulseIntervalMs } = {}) {
  const lines = [];
  let invalidate = () => {};
  const opts = { ...orgb.validate(raw), versionTimeoutMs, pulseIntervalMs };
  const adapter = orgb.create(opts, {
    name: 'openrgb',
    dryRun,
    log: (l) => lines.push(l),
    invalidate: () => invalidate(),
  });
  const entry = {
    name: 'openrgb',
    adapter,
    project: null,
    colors: DEFAULTS.colors,
    timeoutMs: 2000,
    bindInvalidate: (fn) => (invalidate = fn),
  };
  return { entry, lines };
}

test('cabecera y paquetes: bytes exactos, little-endian', () => {
  const p = orgb.encodePacket(3, PKT.SETCUSTOMMODE);
  assert.deepEqual([...p], [0x4f, 0x52, 0x47, 0x42, 3, 0, 0, 0, 0x4c, 0x04, 0, 0, 0, 0, 0, 0]);

  const name = orgb.encodeClientName('claude-light');
  assert.equal(name.toString('ascii', 0, 4), 'ORGB');
  assert.equal(name.readUInt32LE(8), 50);
  assert.equal(name.readUInt32LE(12), 13);
  assert.equal(name.subarray(16).toString('utf8'), 'claude-light\0');

  const up = orgb.encodeUpdateLeds(1, [0x2f, 0x7b, 0xff], 2);
  assert.deepEqual(
    [...up],
    [
      ...[0x4f, 0x52, 0x47, 0x42], // ORGB
      ...[1, 0, 0, 0], // dev_idx
      ...[0x1a, 0x04, 0, 0], // 1050
      ...[14, 0, 0, 0], // tamaño de los datos
      ...[14, 0, 0, 0], // data_size (incluye sus 4 bytes)
      ...[2, 0], // num_colors
      ...[0x2f, 0x7b, 0xff, 0],
      ...[0x2f, 0x7b, 0xff, 0],
    ],
  );
});

test('PacketReader arma paquetes partidos en trozos y rechaza basura', () => {
  const r = new orgb.PacketReader();
  const a = orgb.encodePacket(0, 40, orgb.u32(4));
  const b = orgb.encodePacket(2, 100);
  const all = Buffer.concat([a, b]);
  assert.deepEqual(r.push(all.subarray(0, 5)), []);
  assert.deepEqual(r.push(all.subarray(5, 19)), []);
  const out = r.push(all.subarray(19));
  assert.equal(out.length, 2);
  assert.equal(out[0].id, 40);
  assert.equal(out[0].data.readUInt32LE(0), 4);
  assert.equal(out[1].devIdx, 2);
  assert.throws(() => new orgb.PacketReader().push(Buffer.from('HTTP/1.1 400 Bad Request\r\n')), /ORGB/);
});

test('parseControllerData: versiones 0 a 4, con matriz y segmentos', () => {
  for (let v = 0; v <= 4; v++) {
    const data = serializeController({ name: 'Teclado RGB', leds: 5, modes: 3, matrix: true, segments: 2 }, v);
    const info = orgb.parseControllerData(data, v);
    assert.equal(info.name, 'Teclado RGB', `v${v}`);
    assert.equal(info.vendor, v >= 1 ? 'Vendor falso' : '');
    assert.equal(info.numLeds, 5);
    assert.equal(info.numColors, 5);
    assert.deepEqual(info.zones, [{ name: 'Zona 1', ledsCount: 5 }]);
    assert.equal(info.location, 'HID: /dev/falso');
  }
  // con la versión equivocada no se lee basura en silencio
  const v3 = serializeController({ name: 'X', leds: 2 }, 3);
  assert.throws(() => orgb.parseControllerData(v3.subarray(0, 30), 3), /truncados|mayor/);
});

test('flujo completo: versión, nombre, dispositivos, SETCUSTOMMODE una vez y UPDATELEDS en los 4 estados', async (t) => {
  const fake = await startFakeOpenRGB({
    controllers: [
      { name: 'Teclado', leds: 3 },
      { name: 'Placa sin LEDs configurados', leds: 0 },
      { name: 'RAM', leds: 2, segments: 1 },
    ],
  });
  const store = new StateStore();
  t.after(() => store.close());
  const { entry, lines } = setup({ host: '127.0.0.1', port: fake.port });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await fake.waitFor((p) => p.filter((x) => x.id === PKT.UPDATELEDS).length === 2);

  const ids = fake.packets.map((p) => [p.id, p.devIdx]);
  assert.deepEqual(ids.slice(0, 6), [
    [PKT.REQUEST_PROTOCOL_VERSION, 0],
    [PKT.SET_CLIENT_NAME, 0],
    [PKT.REQUEST_CONTROLLER_COUNT, 0],
    [PKT.REQUEST_CONTROLLER_DATA, 0],
    [PKT.REQUEST_CONTROLLER_DATA, 1],
    [PKT.REQUEST_CONTROLLER_DATA, 2],
  ]);
  assert.equal(fake.packets[0].data.readUInt32LE(0), orgb.PROTOCOL_VERSION);
  assert.equal(fake.packets[1].data.toString(), 'claude-light\0');
  assert.equal(fake.packets[3].data.readUInt32LE(0), 4, 'pide los datos en la versión negociada');
  assert.ok(lines.some((l) => l.includes('protocolo v4') && l.includes('0: Teclado (3 LEDs); 2: RAM (2 LEDs)')));

  const expected = { idle: [58, 58, 58], working: [47, 123, 255], waiting: [255, 176, 0], done: [34, 197, 94] };
  for (const s of ['working', 'waiting', 'done', 'idle']) {
    const before = fake.byId(PKT.UPDATELEDS).length;
    store.setSessionState('s', s);
    await fake.waitFor((p) => p.filter((x) => x.id === PKT.UPDATELEDS).length === before + 2, 2000, s);
    const [k, r] = fake.byId(PKT.UPDATELEDS).slice(-2);
    assert.equal(k.devIdx, 0);
    assert.equal(r.devIdx, 2);
    const kd = decodeUpdateLeds(k.data);
    assert.equal(kd.count, 3);
    assert.equal(kd.size, 6 + 4 * 3);
    assert.deepEqual(kd.colors, Array(3).fill([...expected[s], 0]), s);
    assert.deepEqual(decodeUpdateLeds(r.data).colors, Array(2).fill([...expected[s], 0]));
  }
  const custom = fake.byId(PKT.SETCUSTOMMODE);
  assert.deepEqual(custom.map((p) => p.devIdx), [0, 2], 'SETCUSTOMMODE una vez por dispositivo');
  assert.equal(fake.connections, 1, 'reutiliza la conexión');
  await mgr.close();
  store.close();
  await fake.close();
});

test('selección de dispositivos por índice o parte del nombre, y brillo', async (t) => {
  const fake = await startFakeOpenRGB({
    controllers: [
      { name: 'Corsair K70', leds: 2 },
      { name: 'Logitech G502', leds: 1 },
      { name: 'ASUS Aura DRAM', leds: 4 },
    ],
  });
  const store = new StateStore();
  t.after(() => store.close());
  const { entry } = setup({ host: '127.0.0.1', port: fake.port, devices: ['k70', 2], brightness: 128 });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await fake.waitFor((p) => p.filter((x) => x.id === PKT.UPDATELEDS).length === 2);
  const ups = fake.byId(PKT.UPDATELEDS);
  assert.deepEqual(ups.map((p) => p.devIdx), [0, 2]);
  // idle #3a3a3a = 58 → 58·128/255 ≈ 29
  assert.deepEqual(decodeUpdateLeds(ups[0].data).colors[0], [29, 29, 29, 0]);
  await mgr.close();
  store.close();
  await fake.close();
});

test('servidor v0 que no contesta la versión: se asume 0 y piden los datos sin versión', async (t) => {
  const fake = await startFakeOpenRGB({ protocol: 0, controllers: [{ name: 'Viejo', leds: 2 }] });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const { entry, lines } = setup({ host: '127.0.0.1', port: fake.port }, { versionTimeoutMs: 100 });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await fake.waitFor((p) => p.some((x) => x.id === PKT.UPDATELEDS));
  assert.equal(fake.byId(PKT.REQUEST_CONTROLLER_DATA)[0].data.length, 0);
  assert.ok(lines.some((l) => l.includes('protocolo v0')));
  await mgr.close();
  store.close();
  await fake.close();
});

test('versión negociada: con un servidor v3 se usa 3', async (t) => {
  const fake = await startFakeOpenRGB({ protocol: 3, controllers: [{ name: 'A', leds: 1, modes: 4 }] });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const { entry } = setup({ host: '127.0.0.1', port: fake.port });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await fake.waitFor((p) => p.some((x) => x.id === PKT.UPDATELEDS));
  assert.equal(fake.byId(PKT.REQUEST_CONTROLLER_DATA)[0].data.readUInt32LE(0), 3);
  await mgr.close();
  store.close();
  await fake.close();
});

test('OpenRGB cerrado al arrancar: reintenta y aplica el último estado cuando aparece', async (t) => {
  const port = await freePort();
  const store = new StateStore();
  t.after(() => store.close());
  const log = [];
  const { entry } = setup({ host: '127.0.0.1', port });
  const mgr = createAdapterManager({ store, entries: [entry], log: (l) => log.push(l), retry: FAST }).start();
  t.after(() => mgr.close());
  store.setSessionState('s', 'done');
  await waitUntil(() => log.some((l) => l.includes('conexión rechazada')));
  const fake = await startFakeOpenRGB({ port, controllers: [{ name: 'A', leds: 1 }] });
  t.after(() => fake.close());
  await fake.waitFor((p) => p.some((x) => x.id === PKT.UPDATELEDS), 3000);
  assert.deepEqual(decodeUpdateLeds(fake.byId(PKT.UPDATELEDS)[0].data).colors[0], [34, 197, 94, 0]);
  assert.equal(log.filter((l) => l.includes('conexión rechazada')).length, 1);
  await mgr.close();
  store.close();
  await fake.close();
});

test('reconecta si OpenRGB se cierra y vuelve, y reaplica el estado sin esperar un cambio', async (t) => {
  const fake1 = await startFakeOpenRGB({ controllers: [{ name: 'A', leds: 2 }] });
  t.after(() => fake1.close());
  const port = fake1.port;
  const store = new StateStore();
  t.after(() => store.close());
  const log = [];
  const { entry, lines } = setup({ host: '127.0.0.1', port });
  const mgr = createAdapterManager({ store, entries: [entry], log: (l) => log.push(l), retry: FAST }).start();
  t.after(() => mgr.close());
  store.setSessionState('s', 'waiting');
  await fake1.waitFor((p) => p.some((x) => x.id === PKT.UPDATELEDS && x.data[6] === 255 && x.data[7] === 176));
  await fake1.close(); // OpenRGB se cierra
  await waitUntil(() => lines.some((l) => l.includes('cerró la conexión')));
  await sleep(50);
  const fake2 = await startFakeOpenRGB({ port, controllers: [{ name: 'A', leds: 2 }] }); // y vuelve
  await fake2.waitFor((p) => p.some((x) => x.id === PKT.UPDATELEDS), 3000, 'reaplicar tras reconectar');
  const ids = fake2.packets.map((p) => p.id);
  assert.deepEqual(ids.slice(0, 4), [PKT.REQUEST_PROTOCOL_VERSION, PKT.SET_CLIENT_NAME, PKT.REQUEST_CONTROLLER_COUNT, PKT.REQUEST_CONTROLLER_DATA]);
  assert.ok(ids.includes(PKT.SETCUSTOMMODE), 'vuelve a poner el modo directo en la conexión nueva');
  assert.deepEqual(decodeUpdateLeds(fake2.byId(PKT.UPDATELEDS)[0].data).colors[0], [255, 176, 0, 0]);
  await mgr.close();
  store.close();
  await fake2.close();
});

test('DEVICE_LIST_UPDATED: vuelve a pedir los dispositivos y reaplica', async (t) => {
  const fake = await startFakeOpenRGB({ controllers: [{ name: 'A', leds: 1 }] });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const { entry, lines } = setup({ host: '127.0.0.1', port: fake.port });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await fake.waitFor((p) => p.some((x) => x.id === PKT.UPDATELEDS));
  fake.controllers = [{ name: 'A', leds: 1 }, { name: 'B nuevo', leds: 4 }];
  fake.deviceListUpdated();
  await fake.waitFor((p) => p.some((x) => x.id === PKT.UPDATELEDS && x.devIdx === 1));
  assert.equal(decodeUpdateLeds(fake.byId(PKT.UPDATELEDS).find((p) => p.devIdx === 1).data).count, 4);
  assert.ok(lines.some((l) => l.includes('1: B nuevo (4 LEDs)')));
  assert.equal(fake.connections, 1);
  await mgr.close();
  store.close();
  await fake.close();
});

test('dry-run: anota lo que mandaría y no abre ninguna conexión', async (t) => {
  const fake = await startFakeOpenRGB();
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const { entry, lines } = setup({ host: '127.0.0.1', port: fake.port }, { dryRun: true });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => lines.length === 1);
  store.setSessionState('s', 'working');
  await waitUntil(() => lines.some((l) => l.includes('rgb(47, 123, 255)')));
  assert.match(lines[0], /^\(dry-run\) OpenRGB 127\.0\.0\.1:\d+: SETCUSTOMMODE \+ UPDATELEDS rgb\(58, 58, 58\) en todos los dispositivos$/);
  await mgr.close();
  store.close();
  assert.equal(fake.connections, 0);
  await fake.close();
});

test('validación de opciones', () => {
  assert.deepEqual(orgb.validate({}), {
    host: '127.0.0.1',
    port: 6742,
    devices: null,
    brightness: 255,
    clientName: 'claude-light',
    pulse: false,
    pulsePeriodMs: 1600,
  });
  assert.throws(() => orgb.validate({ devices: 'todos' }), /devices/);
  assert.throws(() => orgb.validate({ devices: [-1] }), /devices/);
  assert.throws(() => orgb.validate({ port: 0 }), /port/);
});
