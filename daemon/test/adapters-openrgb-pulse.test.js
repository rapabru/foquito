// Pulso por software del adaptador OpenRGB (`"pulse": true`) contra el servidor falso.
// Período y cuadros cortos para que los tests sean rápidos; las aserciones no
// dependen de cuántos cuadros exactos entren, solo de que haya varios y distintos.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import * as orgb from '../adapters/openrgb.js';
import { validateAdapterConfig } from '../adapters/index.js';
import { StateStore } from '../state.js';
import { createAdapterManager } from '../adapters/manager.js';
import { DEFAULTS } from '../config.js';
import { startFakeOpenRGB, decodeUpdateLeds, waitUntil } from '../../scripts/fake-hardware.js';

const FAST = { baseMs: 20, maxMs: 100, factor: 2 };
const { PKT } = orgb;
const BLUE = [47, 123, 255];
const AMBER = [255, 176, 0];
const PERIOD = 500;
const INTERVAL = 20;

function setup(raw, { dryRun = false, pulseIntervalMs = INTERVAL } = {}) {
  const lines = [];
  let invalidate = () => {};
  const opts = { ...orgb.validate(raw), versionTimeoutMs: 300, pulseIntervalMs };
  const adapter = orgb.create(opts, { name: 'openrgb', dryRun, log: (l) => lines.push(l), invalidate: () => invalidate() });
  const entry = {
    name: 'openrgb',
    adapter,
    project: null,
    colors: DEFAULTS.colors,
    timeoutMs: 2000,
    bindInvalidate: (fn) => (invalidate = fn),
  };
  return { entry, adapter, lines };
}

const ups = (fake, devIdx = 0) => fake.byId(PKT.UPDATELEDS).filter((p) => p.devIdx === devIdx);
const firstColor = (p) => decodeUpdateLeds(p.data).colors[0].slice(0, 3);
const isColor = (p, rgb) => firstColor(p).every((v, i) => v === rgb[i]);

/** ¿`c` es `base` escalado (como scaleRgb) por algún brillo entre `minBri` y 255? */
function scaledFrom(c, base, minBri) {
  for (let bri = minBri; bri <= 255; bri++) {
    if (base.every((v, i) => Math.round((v * bri) / 255) === c[i])) return true;
  }
  return false;
}

test('pulseFactor: 1 al empezar, el mínimo a la mitad y siempre dentro del rango', () => {
  assert.equal(orgb.pulseFactor(0, 1000), 1);
  assert.ok(Math.abs(orgb.pulseFactor(500, 1000) - orgb.PULSE_MIN) < 1e-9);
  assert.ok(Math.abs(orgb.pulseFactor(1000, 1000) - 1) < 1e-9);
  for (let t = 0; t < 3000; t += 37) {
    const f = orgb.pulseFactor(t, 1000);
    assert.ok(f >= orgb.PULSE_MIN - 1e-9 && f <= 1 + 1e-9, `t=${t}: ${f}`);
  }
  // la curva es simétrica: bajar y subir tardan lo mismo
  assert.ok(Math.abs(orgb.pulseFactor(250, 1000) - orgb.pulseFactor(750, 1000)) < 1e-9);
});

test('validación de pulse y pulsePeriodMs', () => {
  const v = orgb.validate({ pulse: true, pulsePeriodMs: 2000 });
  assert.equal(v.pulse, true);
  assert.equal(v.pulsePeriodMs, 2000);
  assert.throws(() => orgb.validate({ pulse: 'sí' }), /"pulse" debe ser true o false/);
  assert.throws(() => orgb.validate({ pulse: 1 }), /pulse/);
  assert.throws(() => orgb.validate({ pulsePeriodMs: 100 }), /pulsePeriodMs/);
  assert.throws(() => orgb.validate({ pulsePeriodMs: 1.5e3 + 0.5 }), /pulsePeriodMs/);
  // como entrada completa: las claves nuevas se aceptan y una mal escrita invalida el adaptador
  const cfg = validateAdapterConfig({ type: 'openrgb', pulse: true }, { colors: DEFAULTS.colors });
  assert.equal(cfg.options.pulse, true);
  assert.throws(() => validateAdapterConfig({ type: 'openrgb', pulso: true }, { colors: DEFAULTS.colors }), /opción desconocida "pulso"/);
  assert.throws(() => validateAdapterConfig({ type: 'openrgb', pulseFps: 30 }, { colors: DEFAULTS.colors }), /opción desconocida "pulseFps"/);
});

test('con pulse: en working llegan varios UPDATELEDS con brillos distintos; en waiting se cortan y queda el ámbar', async (t) => {
  const fake = await startFakeOpenRGB({ controllers: [{ name: 'Teclado', leds: 3 }, { name: 'RAM', leds: 2 }] });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const { entry, adapter } = setup({ host: '127.0.0.1', port: fake.port, pulse: true, pulsePeriodMs: PERIOD });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await fake.waitFor((p) => p.filter((x) => x.id === PKT.UPDATELEDS).length === 2, 2000, 'idle');
  assert.equal(adapter.pulsing, false, 'en idle no hay pulso');

  const before = ups(fake).length;
  store.setSessionState('s', 'working');
  // un período entero (y algo más) para ver el mínimo y el máximo
  await waitUntil(() => ups(fake).length >= before + 12, 4000, 'cuadros del pulso');
  await sleep(PERIOD);
  assert.equal(adapter.pulsing, true);
  const frames = ups(fake).slice(before).map(firstColor);
  assert.deepEqual(frames[0], BLUE, 'el primer UPDATELEDS de working es el color pleno');
  const minBri = Math.floor(255 * orgb.PULSE_MIN) - 1;
  for (const c of frames) assert.ok(scaledFrom(c, BLUE, minBri), `rgb(${c}) no es el azul escalado`);
  const blues = frames.map((c) => c[2]);
  assert.ok(new Set(blues).size >= 5, `brillos distintos: ${[...new Set(blues)]}`);
  assert.ok(Math.min(...blues) <= Math.round(255 * (orgb.PULSE_MIN + 0.1)), `llega cerca del mínimo (${Math.min(...blues)})`);
  assert.equal(Math.max(...blues), 255);
  // el pulso va a todos los dispositivos, con la cantidad de LEDs de cada uno
  const ram = ups(fake, 1).slice(-1)[0];
  assert.equal(decodeUpdateLeds(ram.data).count, 2);
  assert.ok(ups(fake, 1).length >= before + 12);

  store.setSessionState('s', 'waiting');
  await fake.waitFor((p) => isColor(p.filter((x) => x.id === PKT.UPDATELEDS && x.devIdx === 1).at(-1), AMBER), 2000, 'ámbar');
  assert.equal(adapter.pulsing, false);
  const count = fake.byId(PKT.UPDATELEDS).length;
  await sleep(INTERVAL * 8);
  assert.equal(fake.byId(PKT.UPDATELEDS).length, count, 'ya no llega pulso');
  assert.ok(isColor(ups(fake, 0).at(-1), AMBER) && isColor(ups(fake, 1).at(-1), AMBER), 'queda el ámbar');
  assert.equal(fake.connections, 1);

  // volver a working lo rearma
  store.setSessionState('s', 'working');
  await waitUntil(() => adapter.pulsing, 2000, 'pulso de nuevo');
  const n = fake.byId(PKT.UPDATELEDS).length;
  await waitUntil(() => fake.byId(PKT.UPDATELEDS).length >= n + 6, 2000, 'cuadros nuevos');
  await mgr.close();
  store.close();
  await fake.close();
});

test('sin pulse: en working un solo UPDATELEDS por dispositivo, como siempre', async (t) => {
  const fake = await startFakeOpenRGB({ controllers: [{ name: 'Teclado', leds: 3 }] });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const { entry, adapter } = setup({ host: '127.0.0.1', port: fake.port, pulsePeriodMs: PERIOD });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await fake.waitFor((p) => p.some((x) => x.id === PKT.UPDATELEDS));
  store.setSessionState('s', 'working');
  await fake.waitFor((p) => p.filter((x) => x.id === PKT.UPDATELEDS).length === 2);
  await sleep(INTERVAL * 10);
  assert.equal(fake.byId(PKT.UPDATELEDS).length, 2);
  assert.deepEqual(firstColor(ups(fake).at(-1)), BLUE);
  assert.equal(adapter.pulsing, false);
  await mgr.close();
  store.close();
  await fake.close();
});

test('close() corta el pulso y no deja timers', async (t) => {
  const fake = await startFakeOpenRGB({ controllers: [{ name: 'Teclado', leds: 1 }] });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  store.setSessionState('s', 'working');
  const { entry, adapter } = setup({ host: '127.0.0.1', port: fake.port, pulse: true, pulsePeriodMs: PERIOD });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => fake.byId(PKT.UPDATELEDS).length >= 4, 3000, 'pulso');
  assert.equal(adapter.pulsing, true);
  await mgr.close();
  assert.equal(adapter.pulsing, false);
  const count = fake.byId(PKT.UPDATELEDS).length;
  await sleep(INTERVAL * 8);
  assert.equal(fake.byId(PKT.UPDATELEDS).length, count);
  store.close();
  await fake.close();
});

test('si la conexión se cae en working, el pulso se apaga sin errores y vuelve con la reconexión', async (t) => {
  const fake = await startFakeOpenRGB({ controllers: [{ name: 'Teclado', leds: 2 }] });
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const log = [];
  store.setSessionState('s', 'working');
  const { entry, adapter, lines } = setup({ host: '127.0.0.1', port: fake.port, pulse: true, pulsePeriodMs: PERIOD });
  const mgr = createAdapterManager({ store, entries: [entry], log: (l) => log.push(l), retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => fake.byId(PKT.UPDATELEDS).length >= 4, 3000, 'pulso');
  fake.dropClients();
  await waitUntil(() => lines.some((l) => l.includes('cerró la conexión') || l.includes('cortó la conexión')), 2000, 'aviso de cierre');
  // reconecta sola (invalidate → setState) y el pulso sigue en la conexión nueva
  await waitUntil(() => fake.connections === 2, 3000, 'reconexión');
  await waitUntil(() => fake.byId(PKT.UPDATELEDS).filter((p) => p.conn === 2).length >= 6, 3000, 'pulso tras reconectar');
  assert.equal(adapter.pulsing, true);
  const second = fake.byId(PKT.UPDATELEDS).filter((p) => p.conn === 2).map((p) => firstColor(p)[2]);
  assert.ok(new Set(second).size >= 3, `brillos distintos tras reconectar: ${second}`);
  assert.deepEqual(log.filter((l) => l.includes('error')), [], 'el gestor no vio errores');
  await mgr.close();
  store.close();
  await fake.close();
});

test('dry-run con pulse: una sola línea por cambio, sin timer ni conexión', async (t) => {
  const fake = await startFakeOpenRGB();
  t.after(() => fake.close());
  const store = new StateStore();
  t.after(() => store.close());
  const { entry, adapter, lines } = setup({ host: '127.0.0.1', port: fake.port, pulse: true }, { dryRun: true });
  const mgr = createAdapterManager({ store, entries: [entry], retry: FAST }).start();
  t.after(() => mgr.close());
  await waitUntil(() => lines.length === 1);
  assert.doesNotMatch(lines[0], /pulso/, 'en idle no se menciona el pulso');
  store.setSessionState('s', 'working');
  await waitUntil(() => lines.length === 2);
  assert.match(lines[1], /rgb\(47, 123, 255\) en todos los dispositivos, con pulso en working cada 1600 ms$/);
  assert.equal(adapter.pulsing, false);
  await sleep(INTERVAL * 8);
  assert.equal(lines.length, 2, 'el pulso no llena el log');
  await mgr.close();
  store.close();
  assert.equal(fake.connections, 0);
  await fake.close();
});
