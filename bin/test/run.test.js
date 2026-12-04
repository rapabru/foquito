// La CLI contra un daemon real (createDaemon en un puerto libre).

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDaemon } from '../../daemon/server.js';
import { normalizeConfig, readVersion } from '../../daemon/config.js';
import { run, runTest, TEST_SESSION_ID, EXIT } from '../lib/run.js';

const BIN = fileURLToPath(new URL('../claude-light.js', import.meta.url));

let daemon;
let port;

before(async () => {
  daemon = createDaemon({ config: normalizeConfig({ port: 0 }), version: 'test' });
  port = await daemon.listen(0);
});
after(() => daemon.close());
beforeEach(() => {
  for (const s of daemon.store.snapshot().sessions) daemon.store.removeSession(s.id);
});

function io() {
  const out = [];
  const err = [];
  return { out, err, log: (m) => out.push(m), error: (m) => err.push(m), text: () => out.join('\n'), errText: () => err.join('\n') };
}

const cli = (argv, extra = {}) => {
  const o = io();
  return run(argv, { log: o.log, error: o.error, env: {}, ...extra }).then((code) => ({ code, ...o }));
};

/** Un puerto donde no escucha nadie. */
function closedPort() {
  return new Promise((resolve) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

test('status muestra estado global y sesiones', async () => {
  daemon.store.setSessionState('s1', 'working', { cwd: path.join('dev', 'mi-app') });
  daemon.store.setSessionState('s2', 'idle', { cwd: path.join('dev', 'otro') });
  const r = await cli(['status', '--port', String(port)]);
  assert.equal(r.code, EXIT.OK);
  assert.match(r.text(), /^Estado global: working \(hace \d+ s\)/);
  assert.match(r.text(), /2 sesiones:/);
  assert.match(r.text(), /working +mi-app +hace \d+ s/);
  assert.match(r.text(), /idle +otro +hace \d+ s/);
});

test('status --json imprime el JSON del daemon y --project filtra', async () => {
  daemon.store.setSessionState('s1', 'waiting', { cwd: path.join('dev', 'mi-app') });
  daemon.store.setSessionState('s2', 'working', { cwd: path.join('dev', 'otro') });
  const all = await cli(['status', '--json', '--port', String(port)]);
  assert.equal(all.code, EXIT.OK);
  assert.deepEqual(JSON.parse(all.text()), daemon.store.snapshot());

  const one = await cli(['status', '--json', '--project', 'OTRO', '--port', String(port)]);
  const snap = JSON.parse(one.text());
  assert.equal(snap.project, 'OTRO');
  assert.equal(snap.state, 'working');
  assert.deepEqual(snap.sessions.map((s) => s.id), ['s2']);

  const text = await cli(['status', '--project', 'nada', '--port', String(port)]);
  assert.equal(text.text(), 'Proyecto nada: idle\nNo hay sesiones de ese proyecto.');
});

test('set cambia el estado, con session_id y cwd opcionales', async () => {
  const r = await cli(['set', 'waiting', '--port', String(port)]);
  assert.equal(r.code, EXIT.OK);
  assert.equal(r.text(), 'Sesión manual: waiting. Estado global: waiting.');
  assert.equal(daemon.store.snapshot().sessions[0].id, 'manual');

  const r2 = await cli(['set', 'done', '--session-id', 'mia', '--cwd', path.join('x', 'proyecto'), '--json', '--port', String(port)]);
  assert.equal(r2.code, EXIT.OK);
  const mine = JSON.parse(r2.text()).sessions.find((s) => s.id === 'mia');
  assert.equal(mine.state, 'done');
  assert.equal(mine.project, 'proyecto');
});

test('clear quita la sesión manual que deja set y no toca las demás', async () => {
  daemon.store.setSessionState('real', 'working', { cwd: 'web' });
  await cli(['set', 'waiting', '--port', String(port)]);
  const r = await cli(['clear', '--port', String(port)]);
  assert.equal(r.code, EXIT.OK, r.errText());
  assert.equal(r.text(), 'Sesión manual eliminada. Estado global: working.');
  assert.deepEqual(daemon.store.snapshot().sessions.map((s) => s.id), ['real']);

  const again = await cli(['clear', '--port', String(port)]);
  assert.equal(again.code, EXIT.OK);
  assert.equal(again.text(), 'No hay una sesión manual. Estado global: working.');
});

test('clear --session-id quita esa sesión; --all quita todas', async () => {
  daemon.store.setSessionState('a', 'waiting', { cwd: 'uno' });
  daemon.store.setSessionState('b', 'working', { cwd: 'dos' });
  daemon.store.setSessionState('c', 'done', { cwd: 'tres' });
  const one = await cli(['clear', '--session-id', 'a', '--port', String(port)]);
  assert.equal(one.text(), 'Sesión a eliminada. Estado global: working.');

  const all = await cli(['clear', '--all', '--json', '--port', String(port)]);
  assert.equal(all.code, EXIT.OK, all.errText());
  assert.equal(JSON.parse(all.text()).state, 'idle');
  assert.deepEqual(daemon.store.snapshot().sessions, []);

  daemon.store.setSessionState('d', 'working', { cwd: 'cuatro' });
  const single = await cli(['clear', '--all', '--port', String(port)]);
  assert.equal(single.text(), '1 sesión eliminada. Estado global: idle.');

  const none = await cli(['clear', '--all', '--port', String(port)]);
  assert.equal(none.text(), 'No hay sesiones. Estado global: idle.');
});

test('PowerShell pierde el `--`: --json se recupera y una opción con valor perdida sale con 2', async () => {
  const npm = { npm_lifecycle_event: 'cli', npm_lifecycle_script: 'node bin/claude-light.js' };
  const r = await cli(['status', '--port', String(port)], { env: { ...npm, npm_config_json: 'true' } });
  assert.equal(r.code, EXIT.OK, r.errText());
  assert.deepEqual(JSON.parse(r.text()), daemon.store.snapshot());
  assert.match(r.errText(), /npm se quedó con --json/);

  const lost = await cli(['status'], { env: { ...npm, npm_config_port: String(port) } });
  assert.equal(lost.code, EXIT.USAGE);
  assert.match(lost.errText(), /npm se quedó con --port/);
});

test('set con un estado inválido sale con 2 sin tocar el daemon', async () => {
  const seq = daemon.store.seq;
  const r = await cli(['set', 'rojo', '--port', String(port)]);
  assert.equal(r.code, EXIT.USAGE);
  assert.match(r.errText(), /estado inválido: rojo \(válidos: idle, working, waiting, done\)/);
  assert.equal(daemon.store.seq, seq);
});

test('test recorre los cuatro estados y elimina su sesión', async () => {
  const seen = [];
  const onChange = (snap) => {
    const s = snap.sessions.find((x) => x.id === TEST_SESSION_ID);
    seen.push(s ? s.state : 'eliminada');
  };
  daemon.store.on('change', onChange);
  try {
    const r = await cli(['test', '--delay', '0', '--port', String(port)]);
    assert.equal(r.code, EXIT.OK, r.errText());
    assert.match(r.text(), /Listo: sesión de prueba eliminada\. Estado global: idle\./);
  } finally {
    daemon.store.off('change', onChange);
  }
  assert.deepEqual(seen, ['idle', 'working', 'waiting', 'done', 'eliminada']);
  assert.equal(daemon.store.hasSession(TEST_SESSION_ID), false);
});

test('test no toca las demás sesiones y avisa si hay alguna activa', async () => {
  daemon.store.setSessionState('real', 'working', { cwd: 'web' });
  const r = await cli(['test', '--delay', '0', '--port', String(port)]);
  assert.equal(r.code, EXIT.OK);
  assert.match(r.text(), /Aviso: hay sesiones activas \(web: working\)/);
  assert.deepEqual(daemon.store.snapshot().sessions.map((s) => [s.id, s.state]), [['real', 'working']]);
});

test('test interrumpido (Ctrl+C) limpia su sesión y sale con 130', async () => {
  const controller = new AbortController();
  const o = io();
  const log = (m) => {
    o.log(m);
    if (m.trimStart().startsWith('idle')) controller.abort(); // ya en el primer paso
  };
  const started = Date.now();
  const code = await run(['test', '--delay', '60000', '--port', String(port)], { log, error: o.error, env: {}, signal: controller.signal });
  assert.equal(code, EXIT.INTERRUPTED);
  assert.ok(Date.now() - started < 10_000, 'no esperó el delay');
  assert.equal(o.errText(), 'Interrumpido: sesión de prueba eliminada.');
  assert.equal(daemon.store.hasSession(TEST_SESSION_ID), false);
});

test('runTest limpia aunque falle a mitad de camino', async () => {
  const o = io();
  let calls = 0;
  const sleep = async () => {
    if (++calls === 2) throw new Error('falla simulada');
  };
  await assert.rejects(runTest(port, { delayMs: 0, log: o.log, error: o.error, sleep }), /falla simulada/);
  assert.equal(daemon.store.hasSession(TEST_SESSION_ID), false);
});

test('daemon apagado: mensaje claro y código 1', async () => {
  const p = await closedPort();
  for (const argv of [['status'], ['set', 'idle'], ['test', '--delay', '0']]) {
    const r = await cli([...argv, '--port', String(p)]);
    assert.equal(r.code, EXIT.ERROR, argv.join(' '));
    assert.match(r.errText(), new RegExp(`el daemon no responde en http://127\\.0\\.0\\.1:${p}.*¿Está corriendo\\?`));
  }
});

test('algo que no es el daemon en ese puerto: código 1', async () => {
  const srv = http.createServer((req, res) => res.end('<html>hola</html>'));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const r = await cli(['status', '--port', String(srv.address().port)]);
    assert.equal(r.code, EXIT.ERROR);
    assert.match(r.errText(), /no parece el daemon de claude-light/);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('el puerto sale de CLAUDE_LIGHT_PORT o del config.json, como en el daemon', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const good = path.join(dir, 'bueno.json');
  const wrong = path.join(dir, 'otro.json');
  writeFileSync(good, JSON.stringify({ port }));
  writeFileSync(wrong, JSON.stringify({ port: await closedPort() }));

  const fromFile = await cli(['status'], { env: { CLAUDE_LIGHT_CONFIG: good } });
  assert.equal(fromFile.code, EXIT.OK, fromFile.errText());

  const fromEnv = await cli(['status'], { env: { CLAUDE_LIGHT_CONFIG: wrong, CLAUDE_LIGHT_PORT: String(port) } });
  assert.equal(fromEnv.code, EXIT.OK, fromEnv.errText());

  const missing = await cli(['status'], { env: { CLAUDE_LIGHT_CONFIG: path.join(dir, 'no-existe.json') } });
  assert.equal(missing.code, EXIT.ERROR);
  assert.match(missing.errText(), /No se pudo leer/);
});

test('--help y --version', async () => {
  const h = await cli(['--help']);
  assert.equal(h.code, EXIT.OK);
  assert.match(h.text(), /^Uso: claude-light <comando>/);
  const v = await cli(['--version']);
  assert.equal(v.text(), `claude-light ${readVersion()}`);
});

test('el ejecutable bin/claude-light.js funciona como proceso', async () => {
  daemon.store.setSessionState('s1', 'working', { cwd: 'mi-app' });
  const exec = (args) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [BIN, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (c) => (out += c));
      child.stderr.on('data', (c) => (out += c));
      child.on('error', reject);
      child.on('exit', (code) => resolve({ code, out }));
    });
  const status = await exec(['status', '--port', String(port)]);
  assert.equal(status.code, 0, status.out);
  assert.match(status.out, /Estado global: working/);
  const bad = await exec(['set', 'azul', '--port', String(port)]);
  assert.equal(bad.code, 2);
});
