import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatAgo, formatStatus } from '../lib/format.js';

const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const ago = (ms) => new Date(NOW - ms).toISOString();

test('formatAgo', () => {
  assert.equal(formatAgo(0), 'hace 0 s');
  assert.equal(formatAgo(-500), 'hace 0 s');
  assert.equal(formatAgo(59_999), 'hace 59 s');
  assert.equal(formatAgo(60_000), 'hace 1 min');
  assert.equal(formatAgo(59 * 60_000), 'hace 59 min');
  assert.equal(formatAgo(2 * 3600_000), 'hace 2 h');
  assert.equal(formatAgo(2 * 3600_000 + 5 * 60_000), 'hace 2 h 5 min');
  assert.equal(formatAgo(3 * 86_400_000), 'hace 3 d');
});

test('sin sesiones', () => {
  const text = formatStatus({ state: 'idle', since: ago(90_000), seq: 0, sessions: [] }, NOW);
  assert.equal(text, 'Estado global: idle (hace 1 min)\nNo hay sesiones activas.');
});

test('varias sesiones, alineadas, con proyecto o id', () => {
  const text = formatStatus(
    {
      state: 'waiting',
      since: ago(5_000),
      seq: 3,
      sessions: [
        { id: 'a', project: 'web', cwd: 'x', state: 'waiting', since: ago(5_000), lastEvent: 'manual', lastSeen: ago(0) },
        { id: 'manual', project: null, cwd: null, state: 'working', since: ago(120_000), lastEvent: 'manual', lastSeen: ago(0) },
      ],
    },
    NOW,
  );
  assert.equal(
    text,
    [
      'Estado global: waiting (hace 5 s)',
      '2 sesiones:',
      '  waiting  web                     hace 5 s',
      '  working  (sin proyecto: manual)  hace 2 min',
    ].join('\n'),
  );
});

test('vista filtrada por proyecto', () => {
  const empty = formatStatus({ state: 'idle', since: null, seq: 9, project: 'api', sessions: [] }, NOW);
  assert.equal(empty, 'Proyecto api: idle\nNo hay sesiones de ese proyecto.');

  const one = formatStatus(
    {
      state: 'done',
      since: ago(3_000),
      seq: 9,
      project: 'api',
      sessions: [{ id: 'z', project: 'api', state: 'done', since: ago(3_000) }],
    },
    NOW,
  );
  assert.equal(one, 'Proyecto api: done (hace 3 s)\n1 sesión:\n  done     api  hace 3 s');
});
