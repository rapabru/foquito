import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../autostart-cli.js';
import { realEffects } from '../autostart-effects.js';
import { electronBinary, LABELS, TASK_NAMES } from '../autostart-plan.js';

// Sistema simulado: archivos en memoria, launchd y el Programador de tareas de
// juguete. Nada de esto toca el disco ni corre comandos de verdad.
function fakeSystem({ files = [], failCommands = [] } = {}) {
  const fs = new Map(files.map((f) => [f, { content: '' }]));
  const dirs = new Set();
  const loaded = new Set(); // launchd: labels cargados
  const tasks = new Map(); // schtasks: nombre → xml
  const calls = [];
  const out = [];
  const fails = (cmd, args) => failCommands.some((f) => f(cmd, args));

  function launchctl(args) {
    const [verb, target, plist] = args;
    if (verb === 'bootstrap') {
      const label = path.posix.basename(plist, '.plist');
      if (loaded.has(label) || !fs.has(plist)) return 5;
      loaded.add(label);
      return 0;
    }
    if (verb === 'load') {
      loaded.add(path.posix.basename(args[2], '.plist'));
      return 0;
    }
    if (verb === 'bootout') return loaded.delete(target.split('/').at(-1)) ? 0 : 3;
    if (verb === 'unload') return loaded.delete(path.posix.basename(target, '.plist')) ? 0 : 1;
    return 1;
  }
  function schtasks(args) {
    const name = args[args.indexOf('/TN') + 1];
    switch (args[0]) {
      case '/Create':
        tasks.set(name, fs.get(args[args.indexOf('/XML') + 1]).content);
        return 0;
      case '/Query':
      case '/End':
      case '/Run':
        return tasks.has(name) ? 0 : 1;
      case '/Delete':
        return tasks.delete(name) ? 0 : 1;
      default:
        return 1;
    }
  }

  const effects = {
    exists: (p) => fs.has(p) || dirs.has(p),
    mkdir: (p) => {
      calls.push(['mkdir', p]);
      dirs.add(p);
    },
    writeFile: (p, content, opts) => {
      calls.push(['write', p]);
      fs.set(p, { content, ...opts });
    },
    remove: (p) => {
      calls.push(['remove', p]);
      fs.delete(p);
    },
    rmdirIfEmpty: (p) => {
      const sep = p.includes('\\') ? '\\' : '/';
      if ([...fs.keys()].some((f) => f.startsWith(p + sep))) return false;
      calls.push(['rmdir', p]);
      dirs.delete(p);
      return true;
    },
    sleep: () => {},
    run: (cmd, args) => {
      calls.push(['run', cmd, ...args]);
      let status = fails(cmd, args) ? 1 : cmd === 'launchctl' ? launchctl(args) : cmd === 'schtasks' ? schtasks(args) : 1;
      return { status, stdout: '', stderr: status ? `error simulado (${status})` : '' };
    },
    spawnDetached: (cmd, args) => calls.push(['spawn', cmd, ...args]),
  };
  const io = { log: (m) => out.push(m), error: (m) => out.push(`ERR ${m}`) };
  return { fs, dirs, loaded, tasks, calls, out, effects, io };
}

const MAC = { platform: 'darwin', home: '/Users/ana', uid: 501, repoDir: '/Users/ana/mis proyectos/claude-light', nodePath: '/usr/local/bin/node', env: {} };
const WIN = {
  platform: 'win32',
  home: 'C:\\Users\\Ana Pérez',
  repoDir: 'C:\\Users\\Ana Pérez\\mis proyectos\\claude-light',
  nodePath: 'C:\\Program Files\\nodejs\\node.exe',
  env: { USERNAME: 'ana', USERDOMAIN: 'PC-ANA', LOCALAPPDATA: 'C:\\Users\\Ana Pérez\\AppData\\Local', APPDATA: 'C:\\Users\\Ana Pérez\\AppData\\Roaming' },
};
const deps = (base, sys) => ({ ...base, effects: sys.effects, ...sys.io });

const plist = (c) => `/Users/ana/Library/LaunchAgents/${LABELS[c]}.plist`;
const STARTUP = 'C:\\Users\\Ana Pérez\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup';
const OWN = 'C:\\Users\\Ana Pérez\\AppData\\Local\\claude-light\\autostart';

const snapshot = (sys) => ({
  files: Object.fromEntries([...sys.fs].map(([k, v]) => [k, v.content]).sort()),
  loaded: [...sys.loaded].sort(),
  tasks: Object.fromEntries([...sys.tasks].sort()),
});

test('macOS: instala el daemon, es idempotente y desinstalar deja todo como estaba', () => {
  const sys = fakeSystem();
  assert.equal(run('install', [], deps(MAC, sys)), 0);
  assert.ok(sys.fs.has(plist('daemon')));
  assert.ok(!sys.fs.has(plist('widget')));
  assert.deepEqual([...sys.loaded], [LABELS.daemon]);
  assert.ok(sys.dirs.has('/Users/ana/mis proyectos/claude-light/logs'));
  const content = sys.fs.get(plist('daemon')).content;
  assert.match(content, /<string>\/usr\/local\/bin\/node<\/string>/);
  assert.equal(sys.fs.get(plist('daemon')).mode, 0o644);

  const first = snapshot(sys);
  assert.equal(run('install', [], deps(MAC, sys)), 0);
  assert.deepEqual(snapshot(sys), first);

  assert.equal(run('uninstall', [], deps(MAC, sys)), 0);
  assert.deepEqual(snapshot(sys), { files: {}, loaded: [], tasks: {} });
  assert.match(sys.out.at(-1), /quitado/);
});

test('macOS: desinstalar sin nada instalado no falla ni borra nada', () => {
  const sys = fakeSystem({ files: ['/Users/ana/Library/LaunchAgents/otra.app.plist'] });
  assert.equal(run('uninstall', [], deps(MAC, sys)), 0);
  assert.match(sys.out.at(-1), /Nada que hacer/);
  assert.ok(sys.fs.has('/Users/ana/Library/LaunchAgents/otra.app.plist'));
  assert.ok(!sys.calls.some((c) => c[0] === 'remove'));
});

test('macOS: --widget electron sin Electron instalado → error claro y sin efectos', () => {
  const sys = fakeSystem();
  assert.equal(run('install', ['--widget', 'electron'], deps(MAC, sys)), 1);
  assert.match(sys.out.at(-1), /npm run widget:install/);
  assert.deepEqual(sys.calls, []);
});

test('macOS: con el widget y después sin él (instalar deja exactamente lo pedido)', () => {
  const sys = fakeSystem({ files: [electronBinary(MAC.repoDir, 'darwin')] });
  assert.equal(run('install', ['--widget', 'electron'], deps(MAC, sys)), 0);
  assert.deepEqual([...sys.loaded].sort(), [LABELS.daemon, LABELS.widget]);
  assert.match(sys.fs.get(plist('widget')).content, /<string>Aqua<\/string>/);

  assert.equal(run('install', [], deps(MAC, sys)), 0);
  assert.deepEqual([...sys.loaded], [LABELS.daemon]);
  assert.ok(!sys.fs.has(plist('widget')));
});

test('macOS: si bootstrap falla usa launchctl load; si los dos fallan, código 1', () => {
  const sys = fakeSystem({ failCommands: [(cmd, args) => args[0] === 'bootstrap'] });
  assert.equal(run('install', [], deps(MAC, sys)), 0);
  assert.equal(sys.calls.filter((c) => c[2] === 'bootstrap').length, 3, 'reintenta antes de caer al método anterior');
  assert.ok(sys.calls.some((c) => c[2] === 'load' && c[3] === '-w'));

  const broken = fakeSystem({ failCommands: [(cmd, args) => ['bootstrap', 'load'].includes(args[0])] });
  assert.equal(run('install', [], deps(MAC, broken)), 1);
  assert.match(broken.out.at(-1), /^ERR claude-light: falló «launchctl load -w/);
});

test('Windows (tarea): lanzador y XML en UTF-16, schtasks con /XML, idempotente y reversible', () => {
  const sys = fakeSystem();
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  const vbs = sys.fs.get(`${OWN}\\daemon.vbs`);
  const xml = sys.fs.get(`${OWN}\\daemon-task.xml`);
  assert.equal(vbs.encoding, 'utf16le');
  assert.ok(vbs.content.startsWith('\ufeff'));
  assert.equal(xml.encoding, 'utf16le');
  assert.match(xml.content, /<UserId>PC-ANA\\ana<\/UserId>/);
  assert.deepEqual([...sys.tasks.keys()], [TASK_NAMES.daemon]);
  const create = sys.calls.find((c) => c[2] === '/Create');
  assert.deepEqual(create.slice(1), ['schtasks', '/Create', '/TN', TASK_NAMES.daemon, '/XML', `${OWN}\\daemon-task.xml`, '/F']);
  assert.ok(sys.calls.some((c) => c[2] === '/Run'));

  const first = snapshot(sys);
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  assert.deepEqual(snapshot(sys), first);

  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.deepEqual(snapshot(sys), { files: {}, loaded: [], tasks: {} });
  assert.ok(sys.calls.some((c) => c[0] === 'rmdir' && c[1] === OWN));

  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.match(sys.out.at(-1), /Nada que hacer/);
});

test('Windows: cambiar a --method startup quita la tarea y deja el lanzador en Inicio', () => {
  const sys = fakeSystem({ files: [electronBinary(WIN.repoDir, 'win32')] });
  assert.equal(run('install', ['--widget', 'electron'], deps(WIN, sys)), 0);
  assert.equal(sys.tasks.size, 2);

  assert.equal(run('install', ['--widget', 'electron', '--method', 'startup'], deps(WIN, sys)), 0);
  assert.equal(sys.tasks.size, 0);
  assert.ok(sys.fs.has(`${STARTUP}\\claude-light-daemon.vbs`));
  assert.ok(sys.fs.has(`${STARTUP}\\claude-light-widget.vbs`));
  assert.ok(![...sys.fs.keys()].some((f) => f.startsWith(OWN)));
  assert.deepEqual(
    sys.calls.filter((c) => c[0] === 'spawn').map((c) => c.at(-1)),
    [`${STARTUP}\\claude-light-daemon.vbs`, `${STARTUP}\\claude-light-widget.vbs`],
  );

  assert.equal(run('install', ['--method', 'task'], deps(WIN, sys)), 0);
  assert.ok(!sys.fs.has(`${STARTUP}\\claude-light-daemon.vbs`));
  assert.ok(!sys.fs.has(`${STARTUP}\\claude-light-widget.vbs`));
  assert.deepEqual([...sys.tasks.keys()], [TASK_NAMES.daemon]);

  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.deepEqual(snapshot(sys).files, { [electronBinary(WIN.repoDir, 'win32')]: '' });
});

test('Windows: --widget electron sin Electron instalado → error claro y sin efectos', () => {
  const sys = fakeSystem();
  assert.equal(run('install', ['--widget', 'electron', '--method', 'startup'], deps(WIN, sys)), 1);
  assert.match(sys.out.at(-1), /Electron no está instalado[\s\S]*npm run widget:install/);
  assert.deepEqual(sys.calls, []);
});

test('Windows: si schtasks /Create falla, sugiere --method startup', () => {
  const sys = fakeSystem({ failCommands: [(cmd, args) => args[0] === '/Create'] });
  assert.equal(run('install', [], deps(WIN, sys)), 1);
  assert.match(sys.out.at(-1), /--method startup/);
});

test('--dry-run no escribe ni ejecuta nada (macOS y Windows, instalar y desinstalar)', () => {
  for (const base of [MAC, WIN]) {
    for (const mode of ['install', 'uninstall']) {
      const sys = fakeSystem({ files: [electronBinary(base.repoDir, base.platform)] });
      const args = mode === 'install' ? ['--dry-run', '--widget', 'electron'] : ['--dry-run'];
      assert.equal(run(mode, args, deps(base, sys)), 0, `${base.platform} ${mode}`);
      assert.deepEqual(sys.calls, [], `${base.platform} ${mode}`);
      assert.match(sys.out.at(-1), /no se escribió ni se ejecutó nada/);
    }
  }
  const sys = fakeSystem();
  run('install', ['--dry-run'], deps(MAC, sys));
  assert.ok(sys.out.some((l) => /│ +<string>local\.claude-light\.daemon<\/string>/.test(l)), 'muestra el contenido');
});

test('--platform muestra la vista previa del otro sistema solo con --dry-run', () => {
  const sys = fakeSystem();
  assert.equal(run('install', ['--dry-run', '--platform', 'win32', '--widget', 'electron'], deps(MAC, sys)), 0);
  assert.deepEqual(sys.calls, []);
  assert.ok(sys.out.some((l) => l.includes('schtasks /Create')));
  assert.equal(run('install', ['--platform', 'win32'], deps(MAC, sys)), 2);
});

test('opciones inválidas → código 2', () => {
  const sys = fakeSystem();
  assert.equal(run('install', ['--widget', 'hammerspoon'], deps(MAC, sys)), 2);
  assert.equal(run('install', ['--widget'], deps(MAC, sys)), 2);
  assert.equal(run('install', ['--method', 'task'], deps(MAC, sys)), 2);
  assert.equal(run('install', ['--method', 'run'], deps(WIN, sys)), 2);
  assert.equal(run('uninstall', ['--widget', 'electron'], deps(MAC, sys)), 2);
  assert.equal(run('install', ['--nada'], deps(MAC, sys)), 2);
  assert.deepEqual(sys.calls, []);
  assert.equal(run('install', ['--help'], deps(MAC, sys)), 0);
  assert.match(sys.out.at(-1), /--widget electron\|none/);
});

test('sistema no soportado → código 1', () => {
  const sys = fakeSystem();
  assert.equal(run('install', [], deps({ ...MAC, platform: 'linux' }, sys)), 1);
  assert.match(sys.out.at(-1), /solo está hecho para macOS y Windows/);
});

// Con los efectos reales sobre un home y un repo temporales (los comandos siguen simulados).
const host = process.platform;
test('efectos reales en un home temporal: escribe, es idempotente y borra solo lo propio', { skip: ['darwin', 'win32'].includes(host) ? false : 'solo macOS y Windows' }, () => {
  const root = mkdtempSync(path.join(tmpdir(), 'claude-light-autostart-'));
  try {
    const home = path.join(root, 'home con espacios');
    const repoDir = path.join(root, 'repo & <luz>'.replace(host === 'win32' ? /[<>]/g : /$^/, ''));
    mkdirSync(home, { recursive: true });
    const sim = fakeSystem();
    const effects = { ...realEffects, run: sim.effects.run, spawnDetached: sim.effects.spawnDetached, sleep: () => {} };
    const env = { USERNAME: 'ana', USERDOMAIN: 'PC', LOCALAPPDATA: path.join(home, 'AppData', 'Local'), APPDATA: path.join(home, 'AppData', 'Roaming') };
    const base = { platform: host, home, uid: 501, repoDir, nodePath: process.execPath, env, effects, ...sim.io };
    // en el simulador, bootstrap y /Create leen del mapa en memoria: lo reflejamos
    effects.writeFile = (p, c, o) => {
      realEffects.writeFile(p, c, o);
      sim.fs.set(p, { content: c, ...o });
    };

    // Un archivo ajeno en la misma carpeta no se toca.
    const foreign = host === 'darwin' ? path.join(home, 'Library', 'LaunchAgents', 'otra.app.plist') : path.join(env.LOCALAPPDATA, 'claude-light', 'notas.txt');
    mkdirSync(path.dirname(foreign), { recursive: true });
    writeFileSync(foreign, 'ajeno');

    assert.equal(run('install', [], base), 0, sim.out.join('\n'));
    assert.ok(existsSync(path.join(repoDir, 'logs')));
    const own = host === 'darwin' ? path.join(home, 'Library', 'LaunchAgents', `${LABELS.daemon}.plist`) : path.join(env.LOCALAPPDATA, 'claude-light', 'autostart', 'daemon-task.xml');
    const bytes = readFileSync(own);
    if (host === 'win32') assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xfe]);
    else assert.match(bytes.toString('utf8'), /&amp; &lt;luz&gt;/);

    assert.equal(run('install', [], base), 0);
    assert.deepEqual(readFileSync(own), bytes);

    assert.equal(run('uninstall', [], base), 0);
    assert.ok(!existsSync(own));
    assert.equal(readFileSync(foreign, 'utf8'), 'ajeno');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
