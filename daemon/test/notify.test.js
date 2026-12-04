import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNotifier, commandsFor, messageFor, defaultRun, DEFAULT_NOTIFY } from '../notify.js';
import { StateStore } from '../state.js';

const ON = { ...DEFAULT_NOTIFY, enabled: true };
// Sin barras: el nombre del proyecto es la última carpeta del cwd.
const HOSTILE = `a"b'c $(touch x) \`id\`; rm -rf ~ & | > %PATH% \${env:X} -e "end run"\nsegunda línea`;

/** Lanzador falso: anota cada llamada y responde con `result` (función o valor). */
function fakeRun(result = () => Promise.resolve()) {
  const calls = [];
  const run = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return result(cmd, args, opts);
  };
  return { calls, run };
}

function setup({ config = ON, platform = 'darwin', result } = {}) {
  const { calls, run } = fakeRun(result);
  const logs = [];
  const warns = [];
  let t = 1_000_000;
  const clock = {
    now: () => t,
    advance: (ms) => {
      t += ms;
    },
  };
  const notifier = createNotifier({
    config,
    platform,
    run,
    log: (m) => logs.push(m),
    warn: (m) => warns.push(m),
    now: clock.now,
  });
  const store = new StateStore({ now: clock.now });
  store.on('change', (snap) => notifier.update(snap));
  return { calls, logs, warns, clock, notifier, store };
}

const settle = () => new Promise((r) => setImmediate(r));

test('texto del aviso: proyecto y estado en palabras', () => {
  assert.deepEqual(messageFor('mi-proyecto', 'waiting'), { title: 'claude-light', body: 'mi-proyecto: necesita tu respuesta' });
  assert.deepEqual(messageFor('mi-proyecto', 'done'), { title: 'claude-light', body: 'mi-proyecto: terminó' });
  assert.equal(messageFor(null, 'done').body, 'Una sesión terminó');
  assert.equal(messageFor('a\u0000b', 'done').body, 'ab: terminó');
  assert.ok(messageFor('x'.repeat(500), 'done').body.length < 150);
});

test('texto del aviso en inglés con lang "en"; un idioma desconocido usa el castellano', () => {
  assert.equal(messageFor('my-project', 'waiting', 'en').body, 'my-project: needs your reply');
  assert.equal(messageFor('my-project', 'done', 'en').body, 'my-project: finished');
  assert.equal(messageFor(null, 'waiting', 'en').body, 'A session needs your reply');
  assert.equal(messageFor(null, 'waiting', 'es').body, 'Una sesión necesita tu respuesta');
  assert.equal(messageFor('x', 'done', 'fr').body, 'x: terminó');
});

test('macOS: osascript con el texto por argv y afplay con un sonido fijo', () => {
  const cmds = commandsFor('darwin', { title: 'claude-light', body: 'p: terminó', state: 'done', banner: true, sound: true });
  assert.deepEqual(cmds, [
    {
      cmd: 'osascript',
      args: [
        '-e',
        'on run argv',
        '-e',
        'display notification (item 2 of argv) with title (item 1 of argv)',
        '-e',
        'end run',
        'claude-light',
        'p: terminó',
      ],
    },
    { cmd: 'afplay', args: ['/System/Library/Sounds/Ping.aiff'] },
  ]);
  const waiting = commandsFor('darwin', { title: 't', body: 'b', state: 'waiting', banner: false, sound: true });
  assert.deepEqual(waiting, [{ cmd: 'afplay', args: ['/System/Library/Sounds/Glass.aiff'] }]);
  assert.deepEqual(commandsFor('darwin', { title: 't', body: 'b', state: 'done', banner: false, sound: false }), []);
});

test('Windows: powershell.exe con un script fijo y el texto por variables de entorno', () => {
  const [c, ...rest] = commandsFor('win32', { title: 'claude-light', body: 'p: necesita tu respuesta', state: 'waiting', banner: true, sound: true });
  assert.equal(rest.length, 0);
  assert.equal(c.cmd, 'powershell.exe');
  assert.deepEqual(c.args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
  assert.equal(c.args.length, 4);
  const script = c.args[3];
  assert.match(script, /\$env:CLAUDE_LIGHT_BODY/);
  assert.ok(!script.includes('"'), 'el script no lleva comillas dobles (se pasan mal por la línea de comandos)');
  assert.deepEqual(c.env, {
    CLAUDE_LIGHT_TITLE: 'claude-light',
    CLAUDE_LIGHT_BODY: 'p: necesita tu respuesta',
    CLAUDE_LIGHT_BANNER: '1',
    CLAUDE_LIGHT_SOUND: 'waiting',
  });
  const quiet = commandsFor('win32', { title: 't', body: 'b', state: 'done', banner: true, sound: false })[0];
  assert.equal(quiet.env.CLAUDE_LIGHT_SOUND, '');
  assert.equal(quiet.args[3], script, 'el script no cambia con el texto ni las opciones');
  assert.deepEqual(commandsFor('win32', { title: 't', body: 'b', state: 'done', banner: false, sound: false }), []);
});

test('Linux: notify-send con el texto después de --', () => {
  assert.deepEqual(commandsFor('linux', { title: 'claude-light', body: '-p: terminó', state: 'done', banner: true, sound: true }), [
    {
      cmd: 'notify-send',
      args: ['--app-name=claude-light', '--hint=string:sound-name:complete', '--', 'claude-light', '-p: terminó'],
    },
  ]);
  assert.deepEqual(commandsFor('linux', { title: 't', body: 'b', state: 'done', banner: true, sound: false })[0].args, [
    '--app-name=claude-light',
    '--',
    't',
    'b',
  ]);
  assert.deepEqual(commandsFor('linux', { title: 't', body: 'b', state: 'done', banner: false, sound: true }), []);
});

for (const platform of ['darwin', 'win32', 'linux']) {
  test(`${platform}: un nombre de proyecto con comillas, $(), backticks, ; y saltos de línea llega intacto`, async () => {
    const { calls, store } = setup({ platform, config: { ...ON, sound: false } });
    store.setSessionState('s1', 'waiting', { cwd: `/Users/ana/${HOSTILE}` });
    await settle();
    assert.equal(calls.length, 1);
    const body = `${HOSTILE}: necesita tu respuesta`;
    const { args, opts } = calls[0];
    if (platform === 'win32') {
      assert.equal(opts.env.CLAUDE_LIGHT_BODY, body);
      assert.ok(!args.some((a) => a.includes(HOSTILE)), 'el texto no aparece en los argumentos');
    } else {
      assert.equal(args.at(-1), body, 'último argumento, separado y sin tocar');
      assert.ok(!args.slice(0, -1).some((a) => a.includes(HOSTILE)), 'el texto no aparece en el código');
    }
  });
}

test('dispara por transición de cada sesión hacia waiting o done', async () => {
  const { calls, logs, store } = setup({ config: { ...ON, sound: false, cooldownMs: 0 } });
  store.setSessionState('a', 'working', { cwd: '/Users/ana/uno' });
  store.setSessionState('a', 'waiting', { cwd: '/Users/ana/uno' });
  store.touch('a', { cwd: '/Users/ana/uno' }); // sin cambio de estado
  store.setSessionState('a', 'waiting'); // repetido: no es una transición
  store.setSessionState('b', 'done', { cwd: '/Users/ana/dos' }); // sesión nueva directo en done
  store.setSessionState('a', 'working');
  store.setSessionState('a', 'idle');
  await settle();
  assert.deepEqual(
    calls.map((c) => c.args.at(-1)),
    ['uno: necesita tu respuesta', 'dos: terminó'],
  );
  assert.ok(logs.some((l) => l.includes('"uno"') && l.includes('waiting') && l.includes('osascript')));
});

test('el notificador usa el idioma de la configuración', async () => {
  const { calls, store } = setup({ config: { ...ON, sound: false, lang: 'en' } });
  store.setSessionState('a', 'waiting', { cwd: '/Users/ana/uno' });
  store.setSessionState('b', 'done', { cwd: '/Users/ana/dos' });
  await settle();
  assert.deepEqual(
    calls.map((c) => c.args.at(-1)),
    ['uno: needs your reply', 'dos: finished'],
  );
});

test('cooldown: el mismo proyecto y estado no se repite antes de cooldownMs', async () => {
  const { calls, clock, store } = setup({ config: { ...ON, sound: false, cooldownMs: 10_000 } });
  const flip = (id, cwd) => {
    store.setSessionState(id, 'working', { cwd });
    store.setSessionState(id, 'waiting', { cwd });
  };
  flip('a', '/x/uno');
  flip('a', '/x/uno'); // repetido dentro del cooldown
  flip('b', '/y/uno'); // otra sesión del mismo proyecto: también se calla
  flip('c', '/x/dos'); // otro proyecto: suena
  store.setSessionState('a', 'done'); // otro estado del mismo proyecto: suena
  clock.advance(10_000);
  flip('a', '/x/uno'); // pasado el cooldown: suena otra vez
  await settle();
  assert.deepEqual(
    calls.map((c) => c.args.at(-1)),
    ['uno: necesita tu respuesta', 'dos: necesita tu respuesta', 'uno: terminó', 'uno: necesita tu respuesta'],
  );
});

test('solo los estados de la lista', async () => {
  const { calls, store } = setup({ config: { ...ON, states: ['done'], sound: false } });
  store.setSessionState('a', 'waiting', { cwd: '/x/uno' });
  store.setSessionState('a', 'done');
  await settle();
  assert.deepEqual(calls.map((c) => c.args.at(-1)), ['uno: terminó']);
});

test('apagado (por defecto, enabled false, sin estados o sin aviso ni sonido) no lanza nada', async () => {
  assert.equal(createNotifier({ run: () => assert.fail('no debe lanzar') }).active, false);
  for (const config of [DEFAULT_NOTIFY, { ...ON, enabled: false }, { ...ON, states: [] }, { ...ON, banner: false, sound: false }]) {
    const { calls, notifier, store } = setup({ config });
    store.setSessionState('a', 'waiting', { cwd: '/x/uno' });
    store.setSessionState('a', 'done');
    assert.equal(notifier.notify('uno', 'waiting'), null);
    await settle();
    assert.equal(calls.length, 0);
    assert.equal(notifier.active, false);
  }
});

test('un lanzador que falla, tira o rechaza no rompe nada y se avisa una vez', async () => {
  let mode = 'reject';
  const { calls, warns, store } = setup({
    config: { ...ON, cooldownMs: 0 },
    result: () => {
      if (mode === 'throw') throw new Error('spawn EINVAL');
      if (mode === 'reject') return Promise.reject(new Error('osascript no está instalado o no está en el PATH'));
      return Promise.resolve();
    },
  });
  const round = async () => {
    store.setSessionState('a', 'working', { cwd: '/x/uno' });
    assert.doesNotThrow(() => store.setSessionState('a', 'waiting'));
    await settle();
  };
  await round();
  await round();
  // osascript y afplay: un aviso por comando, no uno por intento
  assert.equal(warns.length, 2);
  assert.match(warns[0], /osascript/);
  mode = 'ok';
  await round(); // se recupera
  mode = 'throw';
  await round(); // falla de nuevo: se vuelve a avisar
  assert.equal(warns.length, 4);
  assert.match(warns[2], /spawn EINVAL/);
  assert.equal(calls.length, 8);
});

test('un log que tira una excepción tampoco corta el cambio de estado', async () => {
  const notifier = createNotifier({
    config: ON,
    platform: 'linux',
    run: () => Promise.reject(new Error('x')),
    log: () => {
      throw new Error('log roto');
    },
  });
  const store = new StateStore();
  store.on('change', (snap) => notifier.update(snap));
  assert.doesNotThrow(() => store.setSessionState('a', 'waiting', { cwd: '/x/uno' }));
  await settle();
  notifier.close();
  store.close();
});

test('después de close no lanza nada', async () => {
  const { calls, notifier, store } = setup();
  notifier.close();
  store.setSessionState('a', 'waiting', { cwd: '/x/uno' });
  await settle();
  assert.equal(calls.length, 0);
});

test('lanzador por defecto: sin shell, con error claro y cortando lo que se cuelga', async () => {
  const node = process.execPath;
  await defaultRun(node, ['-e', 'process.exit(process.argv[1] === "$(x); `y`" ? 0 : 3)', '$(x); `y`']);
  await defaultRun(node, ['-e', 'process.exit(process.env.CL_T === "a\\nb" ? 0 : 3)'], { env: { CL_T: 'a\nb' } });
  await assert.rejects(defaultRun(node, ['-e', 'process.exit(3)']), /código 3/);
  await assert.rejects(defaultRun('claude-light-no-existe-este-comando', []), /no está instalado/);
  const t0 = Date.now();
  await assert.rejects(defaultRun(node, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 300 }), /tardó más de 300 ms/);
  assert.ok(Date.now() - t0 < 5000);
});
