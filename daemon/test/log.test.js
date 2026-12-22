import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, statSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLogger, describeError, DEFAULT_LOG_MAX_BYTES, DEFAULT_LOG_FILES } from '../log.js';

const FIXED = () => new Date(2026, 11, 3, 9, 5, 7);

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function capture() {
  const out = [];
  const err = [];
  return { out, err, stdout: (l) => out.push(l), stderr: (l) => err.push(l) };
}

test('valores por defecto: 1 MB y 5 archivos viejos', () => {
  assert.equal(DEFAULT_LOG_MAX_BYTES, 1024 * 1024);
  assert.equal(DEFAULT_LOG_FILES, 5);
});

test('sin archivo: consola con la hora, avisos por stdout y errores por stderr', () => {
  const c = capture();
  const logger = createLogger({ ...c, now: FIXED });
  logger.log('hola');
  logger.warn('cuidado');
  logger.error('se rompió');
  assert.equal(logger.file, null);
  assert.deepEqual(c.out, ['[09:05:07] hola', '[09:05:07] aviso: cuidado']);
  assert.deepEqual(c.err, ['[09:05:07] error: se rompió']);
});

test('con archivo: crea la carpeta, escribe con fecha y no usa la consola', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'sub', 'carpeta', 'daemon.log');
  const c = capture();
  const logger = createLogger({ file, mirrorErrors: false, ...c, now: FIXED });
  logger.log('uno');
  logger.error('dos');
  logger.close();
  assert.equal(logger.file, file);
  assert.equal(readFileSync(file, 'utf8'), '[2026-12-03 09:05:07] uno\n[2026-12-03 09:05:07] error: dos\n');
  assert.deepEqual([c.out, c.err], [[], []]);
});

test('con archivo y mirrorErrors: los errores también salen por stderr', (t) => {
  const file = path.join(tempDir(t), 'daemon.log');
  const c = capture();
  const logger = createLogger({ file, mirrorErrors: true, ...c, now: FIXED });
  logger.log('normal');
  logger.error('grave');
  logger.close();
  assert.deepEqual(c.err, ['[09:05:07] error: grave']);
  assert.deepEqual(c.out, []);
});

test('suma al archivo que ya existía y cuenta su tamaño para rotar', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'daemon.log');
  writeFileSync(file, 'x'.repeat(90) + '\n');
  const logger = createLogger({ file, maxBytes: 100, files: 2, ...capture(), now: FIXED });
  logger.log('esta línea ya no entra');
  logger.close();
  assert.equal(readFileSync(`${file}.1`, 'utf8'), 'x'.repeat(90) + '\n');
  assert.match(readFileSync(file, 'utf8'), /^\[2026-12-03 09:05:07\] esta línea ya no entra\n$/);
});

test('rota por tamaño, guarda `files` archivos viejos y no pierde ni mezcla líneas', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'daemon.log');
  const logger = createLogger({ file, maxBytes: 200, files: 3, ...capture(), now: FIXED });
  const total = 60;
  for (let i = 0; i < total; i++) logger.log(`línea ${String(i).padStart(3, '0')}`);
  logger.close();

  assert.deepEqual(readdirSync(dir).sort(), ['daemon.log', 'daemon.log.1', 'daemon.log.2', 'daemon.log.3']);
  for (const name of readdirSync(dir)) assert.ok(statSync(path.join(dir, name)).size <= 200, name);

  // Del más viejo al más nuevo, las líneas que quedan son consecutivas y terminan en la última.
  const kept = [`${file}.3`, `${file}.2`, `${file}.1`, file]
    .flatMap((f) => readFileSync(f, 'utf8').split('\n').filter(Boolean))
    .map((l) => {
      const m = /^\[2026-12-03 09:05:07\] línea (\d{3})$/.exec(l);
      assert.ok(m, `línea entera y con formato: ${JSON.stringify(l)}`);
      return Number(m[1]);
    });
  assert.equal(kept.at(-1), total - 1);
  kept.forEach((n, i) => i > 0 && assert.equal(n, kept[i - 1] + 1));
});

test('una línea más grande que maxBytes se escribe igual, sola en su archivo', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'daemon.log');
  const logger = createLogger({ file, maxBytes: 50, files: 1, ...capture(), now: FIXED });
  logger.log('corta');
  logger.log('y'.repeat(120));
  logger.log('otra');
  logger.close();
  assert.match(readFileSync(`${file}.1`, 'utf8'), /y{120}\n$/);
  assert.match(readFileSync(file, 'utf8'), /otra\n$/);
  assert.ok(!existsSync(`${file}.2`));
});

test('si no puede escribir el archivo avisa una vez por stderr y sigue por la consola', (t) => {
  const dir = tempDir(t);
  const blocker = path.join(dir, 'no-es-carpeta');
  writeFileSync(blocker, 'soy un archivo');
  const c = capture();
  const logger = createLogger({ file: path.join(blocker, 'daemon.log'), ...c, now: FIXED });
  logger.log('uno');
  logger.log('dos');
  logger.error('tres');
  assert.equal(logger.file, null);
  assert.equal(c.err.length, 2);
  assert.match(c.err[0], /^claude-light: no se pudo abrir el log .*daemon\.log: .*Sigo por la consola\.$/);
  assert.equal(c.err[1], '[09:05:07] error: tres');
  assert.deepEqual(c.out, ['[09:05:07] uno', '[09:05:07] dos']);
});

test('el logger nunca tira una excepción, aunque la consola falle', () => {
  const broken = () => {
    throw new Error('EPIPE');
  };
  const logger = createLogger({ stdout: broken, stderr: broken });
  assert.doesNotThrow(() => {
    logger.log('a');
    logger.warn('b');
    logger.error('c');
  });
});

test('después de close() un mensaje tardío va a la consola y no reabre el archivo', (t) => {
  const file = path.join(tempDir(t), 'daemon.log');
  const c = capture();
  const logger = createLogger({ file, mirrorErrors: false, ...c, now: FIXED });
  logger.log('antes');
  logger.close();
  logger.log('tarde');
  assert.equal(readFileSync(file, 'utf8'), '[2026-12-03 09:05:07] antes\n');
  assert.deepEqual(c.out, ['[09:05:07] tarde']);
});

test('describeError usa el stack y se arregla con cualquier cosa', () => {
  const err = new Error('boom');
  assert.equal(describeError(err), err.stack);
  assert.equal(describeError('texto'), 'texto');
  assert.equal(describeError({ a: 1 }), '{"a":1}');
  assert.equal(describeError(undefined), 'undefined');
  const circular = {};
  circular.self = circular;
  assert.equal(describeError(circular), '[object Object]');
});
