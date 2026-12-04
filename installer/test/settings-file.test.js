import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readSettings } from '../settings-file.js';

test('readSettings acepta un settings.json guardado como UTF-8 con BOM', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-'));
  try {
    const file = path.join(dir, 'settings.json');
    writeFileSync(file, '﻿{"model": "x"}');
    assert.deepEqual(readSettings(file), { exists: true, settings: { model: 'x' } });
    writeFileSync(file, '﻿');
    assert.deepEqual(readSettings(file), { exists: true, settings: {} });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
