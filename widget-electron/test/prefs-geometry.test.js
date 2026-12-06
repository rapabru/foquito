import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizePrefs, loadPrefs, savePrefs, DEFAULT_PREFS } from '../lib/prefs.js';
import { computeBounds, pickDisplay, windowSizeFor } from '../lib/geometry.js';

test('normalizePrefs: valores válidos pasan, el resto vuelve al defecto', () => {
  assert.deepEqual(normalizePrefs(null), DEFAULT_PREFS);
  assert.deepEqual(
    normalizePrefs({ visible: false, corner: 'bottom-left', size: 64, project: ' app ', displayId: 7, colors: { idle: '#FF0000' } }),
    { visible: false, corner: 'bottom-left', size: 64, project: 'app', displayId: 7, colors: { idle: '#ff0000' } },
  );
  assert.deepEqual(
    normalizePrefs({ visible: 'no', corner: 'centro', size: 33, project: '', displayId: 1.5, colors: 'rojo' }),
    DEFAULT_PREFS,
  );
});

test('loadPrefs / savePrefs: ida y vuelta, y archivo roto o ausente → defecto', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-prefs-'));
  try {
    const file = path.join(dir, 'sub', 'prefs.json');
    assert.deepEqual(loadPrefs(file), DEFAULT_PREFS);
    savePrefs(file, { corner: 'bottom-right', size: 48, colors: { done: '#00ff00' } });
    assert.deepEqual(loadPrefs(file), { ...DEFAULT_PREFS, corner: 'bottom-right', size: 48, colors: { done: '#00ff00' } });
    assert.match(readFileSync(file, 'utf8'), /\n$/);
    writeFileSync(file, '{ roto');
    assert.deepEqual(loadPrefs(file), DEFAULT_PREFS);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('computeBounds ubica la ventana en cada esquina del área útil', () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 };
  const size = 32;
  const w = windowSizeFor(size);
  const tl = computeBounds({ workArea, size, corner: 'top-left' });
  const br = computeBounds({ workArea, size, corner: 'bottom-right' });
  assert.equal(tl.width, w);
  assert.ok(tl.x >= 0 && tl.y >= 25);
  assert.equal(br.x + br.width <= 1440, true);
  assert.equal(br.y + br.height <= 900, true);
  assert.equal(computeBounds({ workArea, size, corner: 'top-right' }).y, tl.y);
  assert.equal(computeBounds({ workArea, size, corner: 'bottom-left' }).x, tl.x);
});

test('computeBounds respeta pantallas con origen negativo (monitor a la izquierda)', () => {
  const b = computeBounds({ workArea: { x: -1920, y: 0, width: 1920, height: 1080 }, size: 64, corner: 'top-left' });
  assert.ok(b.x >= -1920 && b.x < -1800);
});

test('pickDisplay: la guardada si está, si no la principal', () => {
  const primary = { id: 1 };
  const displays = [primary, { id: 2 }];
  assert.equal(pickDisplay(displays, 2, primary).id, 2);
  assert.equal(pickDisplay(displays, 99, primary), primary);
  assert.equal(pickDisplay(displays, null, primary), primary);
});
