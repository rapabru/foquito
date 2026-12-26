import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { renderWidget } from '../../daemon/widget.js';
import { DEFAULTS } from '../../daemon/config.js';
import { bulbBitmap, hexToRgb, trayLook, BULB, RING } from '../lib/tray-icon.js';

const offline = readFileSync(new URL('../offline.html', import.meta.url), 'utf8');
const widget = renderWidget({ size: 32, colors: DEFAULTS.colors });
const rule = (html, selector) => html.match(new RegExp(`(?:^|\\n)\\s*${selector}\\s*\\{[^}]*\\}`))?.[0] ?? '';

/** Corre el script de /widget con un DOM y un EventSource de mentira. */
function runWidget() {
  const el = { className: widget.match(/id="light" class="([^"]*)"/)[1], style: { setProperty() {} }, attrs: {}, setAttribute(name, value) { this.attrs[name] = value; } };
  let source;
  class EventSource {
    static CLOSED = 2;
    constructor() {
      source = this;
      this.readyState = 0;
    }
    addEventListener(_type, fn) {
      this.emit = (snap) => fn({ data: JSON.stringify(snap) });
    }
  }
  const script = widget.match(/<script>([\s\S]*)<\/script>/)[1];
  vm.runInNewContext(script, { document: { getElementById: () => el }, EventSource, setTimeout });
  return { el, source };
}

test('/widget: «sin conexión» no depende del último estado', () => {
  for (const state of ['idle', 'working', 'waiting', 'done']) {
    const { el, source } = runWidget();
    source.emit({ state, sessions: [] });
    assert.equal(el.className, state);
    source.onerror();
    assert.equal(el.className, 'offline');
    assert.match(el.attrs['aria-label'], /sin conexión/, 'el lector de pantalla dice lo mismo');
  }
});

test('/widget: reposo con borde claro y relleno al 70 %, sin apagar el borde', () => {
  const idle = rule(widget, '#light\\.idle');
  assert.match(idle, /border:[^;]*solid #8a8a8a/);
  assert.match(idle, /--fill:\s*color-mix\(in srgb, var\(--c\) 70%, transparent\)/);
  assert.match(idle, /background:\s*var\(--fill\)/);
  assert.match(idle, /opacity:\s*1;/);
});

test('«sin conexión»: el mismo aro punteado en /widget y en offline.html', () => {
  const live = rule(widget, '#light\\.offline');
  const boot = rule(offline, '#light');
  for (const css of [live, boot]) {
    assert.match(css, /background:\s*transparent/);
    assert.match(css, /dashed #8a8a8a/);
  }
  assert.match(live, /border:\s*max\(2px, calc\(var\(--size\) \* 0\.08\)\) dashed/);
  // La ventana mide el doble del círculo: 4vw es el 8 % del tamaño.
  assert.match(boot, /border:\s*max\(2px, 4vw\) dashed/);
  for (const html of [widget, offline]) assert.match(html, /box-sizing:\s*border-box/);
});

const pixel = (buf, px, x, y) => [...buf.subarray((y * px + x) * 4, (y * px + x) * 4 + 4)];
const bgra = (hex) => [...hexToRgb(hex).reverse(), 255];

const tray = (px, look) => {
  const { hex, options } = trayLook({ colors: DEFAULTS.colors, ...look });
  return bulbBitmap(px, hex, options);
};

test('bandeja: un foquito violeta en reposo, del color del estado cuando pasa algo', () => {
  for (const px of [16, 32]) {
    const glass = [px / 2, Math.round(px * 0.4)];
    const lines = [12.5, 14.5].map((y) => Math.floor((px / 16) * y));
    for (const [state, hex] of [['idle', BULB], [undefined, BULB], ...['working', 'waiting', 'done'].map((s) => [s, DEFAULTS.colors[s]])]) {
      const buf = tray(px, { online: true, state });
      assert.deepEqual(pixel(buf, px, ...glass), bgra(hex), `${px} ${state}`);
      for (const y of lines) assert.deepEqual(pixel(buf, px, px / 2, y), bgra(hex), `${px} ${state}`);
      assert.equal(pixel(buf, px, 0, 0)[3], 0);
      for (const y of [11.5, 13.5]) assert.equal(pixel(buf, px, px / 2, Math.floor((px / 16) * y))[3], 0, 'los cortes de la rosca');
    }
  }
});

test('bandeja: sin conexión, el foquito queda vacío y gris, sea cual sea el último estado', () => {
  for (const px of [16, 32]) {
    const buf = tray(px, { online: false, state: 'working' });
    assert.deepEqual(pixel(buf, px, px / 2, Math.round(px * 0.4)), [0, 0, 0, 0]);
    assert.deepEqual(pixel(buf, px, px / 2, Math.floor((px / 16) * 14.5)), bgra(RING));
  }
});

test('bandeja: un color propio de reposo manda, con borde claro', () => {
  const colors = { ...DEFAULTS.colors, idle: '#204080' };
  assert.deepEqual(trayLook({ online: true, state: 'idle', colors }), { hex: '#204080', options: { border: RING } });
  const buf = tray(32, { online: true, state: 'idle', colors });
  assert.deepEqual(pixel(buf, 32, 16, 13), bgra('#204080'));
  assert.deepEqual(pixel(buf, 32, 16, 29), bgra(RING));
});

test('el violeta del foquito se ve en una barra clara y en una oscura', () => {
  const luminance = (hex) => {
    const [r, g, b] = hexToRgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  for (const bar of ['#1e1e1e', '#ffffff', '#f5f5f5']) assert.ok(contrast(BULB, bar) >= 3, bar);
});
