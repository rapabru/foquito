// Las plantillas no se cargan por defecto, pero tienen que seguir siendo módulos
// válidos con la misma interfaz, para que activarlas sea solo registrarlas.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTER_TYPES } from '../adapters/index.js';
import * as hue from '../adapters/templates/hue.js';
import * as govee from '../adapters/templates/govee.js';
import * as luxafor from '../adapters/templates/luxafor.js';

test('las plantillas exponen la interfaz común y no están registradas', async () => {
  const cases = [
    [hue, { host: '192.168.1.20', username: 'u', light: 3 }],
    [govee, { host: '192.168.1.60' }],
    [luxafor, { userId: 'abc123' }],
  ];
  for (const [mod, raw] of cases) {
    assert.ok(!Object.hasOwn(ADAPTER_TYPES, mod.TYPE), mod.TYPE);
    for (const fn of ['validate', 'create', 'describe']) assert.equal(typeof mod[fn], 'function', `${mod.TYPE}.${fn}`);
    const lines = [];
    const a = mod.create(mod.validate(raw), { name: mod.TYPE, dryRun: true, log: (l) => lines.push(l), invalidate() {} });
    await a.init({});
    await a.setState('working', { color: '#2f7bff', rgb: [47, 123, 255], project: null });
    await a.close();
    assert.ok(lines.length > 0 && lines.every((l) => l.startsWith('(dry-run)')), mod.TYPE);
  }
});

test('Hue: rgb → xy y "lselect" en working; Govee: mensajes LAN; Luxafor: blink en working', () => {
  assert.deepEqual(hue.rgbToXy([255, 0, 0]), [0.7006, 0.2993]);
  assert.throws(() => hue.validate({ host: 'h', username: 'u' }), /light/);
  const [, , color] = govee.buildMessages([1, 2, 3], govee.validate({ host: 'h' }));
  assert.deepEqual(color, { msg: { cmd: 'colorwc', data: { color: { r: 1, g: 2, b: 3 }, colorTemInKelvin: 0 } } });
  const lux = luxafor.validate({ userId: 'id' });
  assert.match(luxafor.buildRequest('working', '#2f7bff', lux).url, /\/blink$/);
  assert.deepEqual(luxafor.buildRequest('done', '#22c55e', lux).body.actionFields, { color: 'custom', custom_color: '22c55e' });
});
