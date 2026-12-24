import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInterruptCheck } from '../lib/interrupt-check.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Consultas que se contestan a mano, con el reloj detenido. */
function setup() {
  const queries = [];
  const changes = [];
  const clock = { ms: 0 };
  const check = createInterruptCheck({
    query: () => new Promise((resolve, reject) => queries.push({ resolve, reject })),
    now: () => clock.ms,
    onChange: (support) => changes.push(support),
  });
  const answer = async (support) => {
    queries.at(-1).resolve(support);
    await settle();
  };
  return { check, queries, changes, clock, answer };
}

test('reconsulta como mucho una vez por minuto, contando la de abrir la app', async () => {
  const { check, queries, clock, answer } = setup();
  check.run();
  await answer('old');
  clock.ms = 59_999;
  check.recheck();
  assert.equal(queries.length, 1);
  clock.ms = 60_000;
  check.recheck();
  assert.equal(queries.length, 2);
  await answer('old');
  check.recheck();
  assert.equal(queries.length, 2);
  clock.ms = 120_000;
  check.recheck();
  assert.equal(queries.length, 3);
});

test('la consulta de conectar también cuenta para el minuto, y no espera a que pase', async () => {
  const { check, queries, clock, answer } = setup();
  check.run();
  await answer('old');
  clock.ms = 50_000;
  check.run(() => {});
  assert.equal(queries.length, 2);
  await answer('old');
  clock.ms = 70_000;
  check.recheck();
  assert.equal(queries.length, 2);
});

test('nunca hay dos consultas a la vez, aunque una tarde más de un minuto', async () => {
  const { check, queries, clock, answer } = setup();
  check.run();
  check.run();
  clock.ms = 200_000;
  check.recheck();
  assert.equal(queries.length, 1);
  await answer('unknown');
  check.recheck();
  assert.equal(queries.length, 2);
});

test('mientras reconsulta queda la causa anterior, y solo avisa si cambió', async () => {
  const { check, changes, clock, answer } = setup();
  assert.equal(check.support, null);
  check.run();
  assert.equal(check.support, null);
  await answer('unknown');
  for (const next of ['unknown', 'old', 'old', 'unknown', 'yes']) {
    const before = check.support;
    clock.ms += 60_000;
    check.recheck();
    await settle();
    assert.equal(check.support, before);
    await answer(next);
    assert.equal(check.support, next);
  }
  assert.deepEqual(changes, ['unknown', 'old', 'unknown', 'yes']);
});

test('una consulta que falla o lanza vale como «no se sabe» y se puede repetir', async () => {
  const { check, queries, clock, answer } = setup();
  check.run();
  queries[0].reject(new Error('EACCES'));
  await settle();
  assert.equal(check.support, 'unknown');
  clock.ms = 60_000;
  check.recheck();
  await answer('yes');
  assert.equal(check.support, 'yes');

  const throwing = createInterruptCheck({
    query: () => {
      throw new Error('spawn');
    },
    onChange: () => {},
  });
  await throwing.run();
  assert.equal(throwing.support, 'unknown');
});

test('conectar durante una reconsulta espera esa respuesta y corre una sola vez, después del cambio', async () => {
  const { check, queries, changes, clock, answer } = setup();
  check.run();
  await answer('old');
  clock.ms = 60_000;
  check.recheck();
  const seen = [];
  const connect = () => seen.push([check.support, changes.at(-1)]);
  check.run(connect);
  check.run(connect);
  assert.equal(queries.length, 2);
  assert.deepEqual(seen, []);
  await answer('yes');
  assert.deepEqual(seen, [['yes', 'yes']]);
  clock.ms = 120_000;
  check.recheck();
  await answer('old');
  assert.equal(seen.length, 1);
});

test('desconectar durante la consulta descarta la conexión pendiente, pero no la respuesta', async () => {
  const { check, changes, answer } = setup();
  let connected = 0;
  check.run(() => connected++);
  check.cancelPending();
  await answer('old');
  assert.equal(connected, 0);
  assert.deepEqual(changes, ['old']);
});

test('al cerrar la app no se conecta ni se avisa nada, y no se vuelve a consultar', async () => {
  const { check, queries, changes, clock, answer } = setup();
  let connected = 0;
  check.run(() => connected++);
  check.stop();
  await answer('yes');
  assert.equal(connected, 0);
  assert.deepEqual(changes, []);
  clock.ms = 60_000;
  check.recheck();
  check.run(() => connected++);
  await settle();
  assert.equal(queries.length, 1);
  assert.equal(connected, 0);
});
