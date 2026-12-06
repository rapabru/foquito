import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHex, normalizeColorOverrides, effectiveColors, overrideCss, PALETTE, STATES } from '../lib/colors.js';
import { colorsSubmenu, buildMenuTemplate } from '../lib/menu.js';
import { DEFAULT_PREFS } from '../lib/prefs.js';
import { renderWidget } from '../../daemon/widget.js';

const CONFIG_COLORS = { idle: '#3a3a3a', working: '#2f7bff', waiting: '#ffb000', done: '#22c55e' };
const find = (items, label) => items.find((i) => i.label === label);

test('normalizeHex: solo #rrggbb, en minúsculas', () => {
  assert.equal(normalizeHex(' #AbCdEf '), '#abcdef');
  for (const bad of ['#abc', '#abcdef00', 'abcdef', 'rojo', '', null, 3, '#ggg000']) {
    assert.equal(normalizeHex(bad), null, String(bad));
  }
});

test('normalizeColorOverrides descarta estados desconocidos y colores inválidos', () => {
  assert.deepEqual(normalizeColorOverrides({ idle: '#FF0000', working: 'azul', otro: '#00ff00', done: '#00FF00' }), {
    idle: '#ff0000',
    done: '#00ff00',
  });
  for (const raw of [null, undefined, [], 'x', 5]) assert.deepEqual(normalizeColorOverrides(raw), {});
});

test('effectiveColors: lo elegido en el widget pisa a config.json, el resto queda', () => {
  assert.deepEqual(effectiveColors(CONFIG_COLORS, { idle: '#ff0000', working: 'x' }), { ...CONFIG_COLORS, idle: '#ff0000' });
  assert.deepEqual(effectiveColors(CONFIG_COLORS, undefined), CONFIG_COLORS);
});

test('overrideCss: una regla !important por estado elegido, y nada inyectable', () => {
  assert.equal(overrideCss({}), '');
  assert.equal(
    overrideCss({ done: '#00ff00', idle: '#ff0000' }),
    '#light.idle { --c: #ff0000 !important; }\n#light.done { --c: #00ff00 !important; }',
  );
  assert.equal(overrideCss({ idle: 'red; } body { display:none' }), '');
});

test('overrideCss apunta a las clases y a la variable que usa la página /widget', () => {
  const html = renderWidget({ colors: CONFIG_COLORS });
  assert.match(html, /el\.className = current;/);
  assert.match(html, /el\.style\.setProperty\('--c', COLORS\[current\]\)/);
  for (const s of STATES) assert.ok(overrideCss({ [s]: '#123456' }).startsWith(`#light.${s} {`));
});

test('la paleta no repite colores y todos son válidos', () => {
  const hexes = PALETTE.map((p) => p.hex);
  assert.equal(new Set(hexes).size, hexes.length);
  for (const h of hexes) assert.equal(normalizeHex(h), h);
});

test('colorsSubmenu: un submenú por estado, marca lo elegido y cada opción cambia la preferencia', () => {
  const patches = [];
  const picked = [];
  const act = { set: (p) => patches.push(p), quit() {}, pickColor: (s) => picked.push(s) };
  const prefs = { ...DEFAULT_PREFS, colors: { idle: PALETTE[2].hex, waiting: '#123456' } };
  const menu = colorsSubmenu({ prefs, configColors: CONFIG_COLORS }, act);

  assert.deepEqual(
    menu.filter((i) => i.submenu).map((i) => i.label),
    ['En reposo', 'Trabajando', 'Esperando', 'Terminó'],
  );
  const idle = find(menu, 'En reposo').submenu;
  assert.equal(idle.filter((i) => i.checked).length, 1);
  assert.equal(find(idle, PALETTE[2].name).checked, true);
  assert.equal(find(idle, 'Como en config.json (#3a3a3a)').checked, false);

  const working = find(menu, 'Trabajando').submenu;
  assert.equal(find(working, 'Como en config.json (#2f7bff)').checked, true);

  const waiting = find(menu, 'Esperando').submenu;
  assert.equal(find(waiting, 'Otro… (#123456)').checked, true);

  find(working, PALETTE[0].name).click();
  find(idle, 'Como en config.json (#3a3a3a)').click();
  find(find(menu, 'Terminó').submenu, 'Otro…').click();
  find(menu, 'Volver a los de config.json').click();

  assert.deepEqual(patches, [
    { colors: { idle: PALETTE[2].hex, waiting: '#123456', working: PALETTE[0].hex } },
    { colors: { waiting: '#123456' } },
    { colors: {} },
  ]);
  assert.deepEqual(picked, ['done']);
});

test('colorsSubmenu: sin colores propios, «Volver…» está desactivado; con swatch, cada opción lleva muestra', () => {
  const menu = colorsSubmenu(
    { prefs: DEFAULT_PREFS, configColors: CONFIG_COLORS, swatch: (hex) => `icono ${hex}` },
    { set() {}, quit() {} },
  );
  assert.equal(find(menu, 'Volver a los de config.json').enabled, false);
  const idle = find(menu, 'En reposo');
  assert.equal(idle.icon, 'icono #3a3a3a');
  assert.equal(find(idle.submenu, PALETTE[3].name).icon, `icono ${PALETTE[3].hex}`);
  assert.equal(find(idle.submenu, 'Otro…').icon, undefined);
});

test('buildMenuTemplate incluye «Colores» después de «Tamaño»', () => {
  const t = buildMenuTemplate(
    { online: true, snapshot: null, prefs: DEFAULT_PREFS, displays: [], configColors: CONFIG_COLORS },
    { set() {}, quit() {} },
  );
  const labels = t.map((i) => i.label);
  assert.equal(labels.indexOf('Colores'), labels.indexOf('Tamaño') + 1);
});
