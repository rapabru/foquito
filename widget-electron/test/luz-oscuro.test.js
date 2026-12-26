import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { renderWidget } from '../../daemon/widget.js';
import { DEFAULTS } from '../../daemon/config.js';
import { circleBitmap, hexToRgb, trayLook, RING } from '../lib/tray-icon.js';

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

test('bandeja: en reposo lleva el borde; sin conexión es un aro sin relleno', () => {
  assert.equal(RING, '#8a8a8a');
  const colors = DEFAULTS.colors;
  for (const px of [16, 32]) {
    const mid = px / 2;
    // radio 0,4·px desde (px-1)/2: el primer píxel pleno desde la izquierda
    const edge = Math.ceil((px - 1) / 2 - px * 0.4 + 0.5);

    const idle = trayLook({ online: true, state: 'idle', colors });
    const idleBuf = circleBitmap(px, idle.hex, idle.options);
    assert.deepEqual(pixel(idleBuf, px, mid, mid), bgra(colors.idle));
    assert.deepEqual(pixel(idleBuf, px, edge, mid), bgra(RING));

    const off = trayLook({ online: false, state: 'working', colors });
    const offBuf = circleBitmap(px, off.hex, off.options);
    assert.deepEqual(pixel(offBuf, px, mid, mid), [0, 0, 0, 0]);
    // el aro puede ser punteado: se busca el píxel más cubierto de la franja
    let best = [0, 0, 0, 0];
    for (let y = 0; y < px; y++) {
      for (let x = 0; x < px; x++) if (pixel(offBuf, px, x, y)[3] > best[3]) best = pixel(offBuf, px, x, y);
    }
    assert.deepEqual(best, bgra(RING));
  }
});

test('bandeja: trabajando, esperando y terminó quedan como estaban', () => {
  for (const state of ['working', 'waiting', 'done']) {
    const look = trayLook({ online: true, state, colors: DEFAULTS.colors });
    assert.deepEqual(look, { hex: DEFAULTS.colors[state], options: {} });
  }
  assert.equal(trayLook({ online: true, state: undefined, colors: DEFAULTS.colors }).hex, DEFAULTS.colors.idle);
});

test('el dibujo del ícono de la app no cambia', () => {
  const sum = createHash('sha256').update(circleBitmap(1024, '#2f7bff')).digest('hex');
  assert.equal(sum, '469173415190f98dfe73871d627409fdc5768a68ed9b4786906cecd083833eed');
});
