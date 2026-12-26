import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run, volatileNode } from '../autostart-cli.js';
import { realEffects } from '../autostart-effects.js';
import { electronBinary, LABELS, TASK_NAMES, LIST_PROCESSES_SCRIPT } from '../autostart-plan.js';

// Sistema simulado: archivos en memoria, launchd y el Programador de tareas de
// juguete. Nada de esto toca el disco ni corre comandos de verdad.
// processes: [{ ProcessId, Name, CommandLine }] que ve PowerShell; Stop-Process los saca.
// launchersRun: lanzar wscript.exe deja ese proceso en la lista, como en Windows.
function fakeSystem({ files = [], failCommands = [], processes = [], launchersRun = false } = {}) {
  const fs = new Map(files.map((f) => [f, { content: '' }]));
  const procs = new Map(processes.map((p) => [p.ProcessId, p]));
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
      case '/End':
        if (!tasks.has(name)) return 1;
        for (const [pid, p] of procs) if (p.CommandLine?.includes(`\\autostart\\${name.replace('claude-light-', '')}.vbs`)) procs.delete(pid);
        return 0;
      case '/Query':
      case '/Run':
        return tasks.has(name) ? 0 : 1;
      case '/Delete':
        return tasks.delete(name) ? 0 : 1;
      default:
        return 1;
    }
  }

  function powershell(args) {
    const script = args.at(-1);
    if (script === LIST_PROCESSES_SCRIPT) return { status: 0, stdout: `${Buffer.from(JSON.stringify([...procs.values()])).toString('base64')}\r\n` };
    const stop = /^Stop-Process -Force -Id ([\d,]+)$/.exec(script);
    if (!stop) return { status: 1 };
    const ids = stop[1].split(',').map(Number);
    const missing = ids.filter((id) => !procs.has(id));
    for (const id of ids) procs.delete(id);
    return missing.length ? { status: 1, stderr: `Stop-Process : no hay proceso con el id ${missing[0]}` } : { status: 0 };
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
    sleep: (ms) => calls.push(['sleep', ms]),
    run: (cmd, args) => {
      calls.push(['run', cmd, ...args]);
      if (fails(cmd, args)) return { status: 1, stdout: '', stderr: 'error simulado (1)' };
      if (cmd === 'powershell.exe') return { stdout: '', stderr: '', ...powershell(args) };
      const status = cmd === 'launchctl' ? launchctl(args) : cmd === 'schtasks' ? schtasks(args) : 1;
      return { status, stdout: '', stderr: status ? `error simulado (${status})` : '' };
    },
    spawnDetached: (cmd, args) => {
      calls.push(['spawn', cmd, ...args]);
      if (launchersRun && cmd === 'wscript.exe') {
        const pid = 9000 + procs.size;
        procs.set(pid, { ProcessId: pid, Name: 'wscript.exe', CommandLine: `"C:\\WINDOWS\\System32\\WScript.exe" ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}` });
      }
    },
  };
  const io = { log: (m) => out.push(m), error: (m) => out.push(`ERR ${m}`) };
  return { fs, dirs, loaded, tasks, procs, calls, out, effects, io };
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

test('node que depende de la versión: avisa al instalar y en --dry-run, y sugiere uno estable si existe', () => {
  const NVM = '/Users/ana/.nvm/versions/node/v22.11.0/bin/node';
  const withBrew = fakeSystem({ files: ['/opt/homebrew/bin/node'] });
  assert.equal(run('install', ['--dry-run'], deps({ ...MAC, nodePath: NVM }, withBrew)), 0);
  const dry = withBrew.out.join('\n');
  assert.match(dry, /Aviso: el autoarranque va a usar \/Users\/ana\/\.nvm\/versions\/node\/v22\.11\.0\/bin\/node, de nvm, que depende de la versión\./);
  assert.match(dry, /npm run install-autostart -- --node "\/opt\/homebrew\/bin\/node"/);
  assert.match(withBrew.out.at(-1), /--dry-run: no se escribió/);

  const bare = fakeSystem();
  assert.equal(run('install', [], deps({ ...MAC, nodePath: NVM }, bare)), 0);
  assert.ok(bare.fs.has(plist('daemon')), 'el aviso no frena la instalación');
  const out = bare.out.join('\n');
  assert.match(out, /Aviso: el autoarranque va a usar/);
  assert.match(out, /usá --node con una ruta que no cambie/);
  assert.doesNotMatch(out, /Hay un node que no cambia/);

  const stable = fakeSystem({ files: ['/opt/homebrew/bin/node'] });
  assert.equal(run('install', ['--dry-run'], deps(MAC, stable)), 0);
  assert.doesNotMatch(stable.out.join('\n'), /Aviso/);

  // Vista previa de otro sistema: el node es de ejemplo, no se avisa.
  const preview = fakeSystem();
  assert.equal(run('install', ['--dry-run', '--platform', 'win32'], deps({ ...MAC, nodePath: NVM }, preview)), 0);
  assert.doesNotMatch(preview.out.join('\n'), /Aviso/);
});

test('PowerShell pierde el `--`: un --dry-run que npm se quedó sigue siendo dry-run', () => {
  const npm = { npm_lifecycle_event: 'install-autostart', npm_lifecycle_script: 'node installer/install-autostart.js' };
  const sys = fakeSystem();
  assert.equal(run('install', [], deps({ ...WIN, env: { ...WIN.env, ...npm, npm_config_dry_run: 'true' } }, sys)), 0);
  assert.deepEqual(sys.calls, [], 'no escribió ni ejecutó nada');
  assert.match(sys.out[0], /npm se quedó con --dry-run/);
  assert.match(sys.out.at(-1), /--dry-run: no se escribió/);

  const lost = fakeSystem();
  assert.equal(run('install', [], deps({ ...WIN, env: { ...WIN.env, ...npm, npm_config_method: 'startup' } }, lost)), 2);
  assert.deepEqual(lost.calls, []);
  assert.match(lost.out.join('\n'), /npm se quedó con --method/);
});

test('volatileNode reconoce los gestores de versiones y deja pasar las rutas estables', () => {
  const cases = {
    '/Users/ana/.local/state/fnm_multishells/123_456/bin/node': 'fnm',
    '/opt/homebrew/Cellar/node/22.1.0/bin/node': 'Homebrew',
    '/Users/ana/.asdf/installs/nodejs/20.1.0/bin/node': 'asdf',
    '/Users/ana/.local/share/mise/installs/node/22.3.0/bin/node': 'mise',
    '/Users/ana/.volta/tools/image/node/20.1.0/bin/node': 'Volta',
    'C:\\Users\\ana\\AppData\\Roaming\\nvm\\v20.11.0\\node.exe': 'nvm',
    '/Users/ana/node-v20.1.0-darwin-arm64/bin/node': null,
  };
  for (const [p, manager] of Object.entries(cases)) assert.equal(volatileNode(p)?.manager, manager, p);
  assert.match(volatileNode('/Users/ana/.local/state/fnm_multishells/1_2/bin/node').why, /desaparece al cerrarla/);
  for (const p of ['/usr/local/bin/node', '/opt/homebrew/bin/node', 'C:\\Program Files\\nodejs\\node.exe']) {
    assert.equal(volatileNode(p), null, p);
  }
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

// ---------------------------------------------------------------------------
// Windows: desinstalar cierra el daemon y el widget que están corriendo

const W = WIN.repoDir;
const NODE = WIN.nodePath;
const ELECTRON = electronBinary(W, 'win32');
const RUNNING = [
  { ProcessId: 4120, Name: 'node.exe', CommandLine: `"${NODE}" "${W}\\daemon\\index.js" --log-file "${W}\\logs\\daemon.log"` },
  { ProcessId: 5012, Name: 'electron.exe', CommandLine: `"${ELECTRON}" "${W}\\widget-electron"` },
  { ProcessId: 5013, Name: 'electron.exe', CommandLine: `"${ELECTRON}" --type=gpu-process` },
  { ProcessId: 6000, Name: 'node.exe', CommandLine: `"${NODE}" "C:\\Users\\Ana Pérez\\mis proyectos\\claude-light-otro\\daemon\\index.js"` },
  { ProcessId: 6001, Name: 'node.exe', CommandLine: `"${NODE}" "${W}\\installer\\uninstall-autostart.js"` },
  { ProcessId: 6002, Name: 'node.exe', CommandLine: 'node C:\\Users\\Ana Pérez\\otra-app\\server.js' },
];
const isVbsRemoval = (c) => c[0] === 'remove' && c[1].endsWith('.vbs');
const isStop = (c) => c[1] === 'powershell.exe' && c.at(-1).startsWith('Stop-Process');
const isList = (c) => c[1] === 'powershell.exe' && c.at(-1) === LIST_PROCESSES_SCRIPT;

for (const method of ['task', 'startup']) {
  test(`Windows (${method}): desinstalar cierra el daemon y el widget de este repo antes de borrar los .vbs`, () => {
    const sys = fakeSystem({ files: [ELECTRON], processes: RUNNING });
    assert.equal(run('install', ['--widget', 'electron', '--method', method], deps(WIN, sys)), 0);
    assert.ok(!sys.calls.some(isStop), 'instalar no cierra nada');
    sys.calls.length = 0;
    sys.out.length = 0;

    assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
    assert.deepEqual([...sys.procs.keys()].sort(), [5013, 6000, 6001, 6002], 'solo se cerraron el daemon y el widget principal');
    const stops = sys.calls.filter(isStop);
    assert.deepEqual(stops.map((c) => c.at(-1)), ['Stop-Process -Force -Id 4120', 'Stop-Process -Force -Id 5012']);

    const list = sys.calls.findIndex(isList);
    const removals = sys.calls.map((c, i) => [c, i]).filter(([c]) => isVbsRemoval(c));
    assert.equal(removals.length, 2);
    assert.ok(list !== -1 && list < sys.calls.indexOf(stops[0]));
    for (const [, i] of removals) assert.ok(sys.calls.indexOf(stops.at(-1)) < i, 'se cierran los dos antes de borrar los .vbs');
    if (method === 'task') {
      const end = sys.calls.findLastIndex((c) => c[2] === '/End');
      assert.ok(end !== -1 && end < list, 'schtasks /End va primero');
    }

    const out = sys.out.join('\n');
    assert.match(out, /cerrado +daemon \(node\.exe, PID 4120\)/);
    assert.match(out, /cerrado +widget \(electron\.exe, PID 5012\)/);
    assert.match(out, /aunque lo hubieras abierto a mano/);
    assert.doesNotMatch(out, /cerrar sesión/);
    assert.deepEqual(snapshot(sys).files, { [ELECTRON]: '' });
    assert.deepEqual(snapshot(sys).tasks, {});
  });
}

test('Windows: desinstalar sin nada corriendo lo dice y no corre Stop-Process', () => {
  const sys = fakeSystem({ processes: [RUNNING[3], RUNNING[5]] });
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.ok(!sys.calls.some(isStop));
  assert.equal(sys.procs.size, 2);
  const out = sys.out.join('\n');
  assert.match(out, /no queda corriendo el daemon de este repo ni su lanzador/);
  assert.match(out, /no queda corriendo el widget de este repo ni su lanzador/);
  assert.match(sys.out.at(-1), /quitado/);
});

test('Windows: si PowerShell falla, avisa y la desinstalación sigue', () => {
  const sys = fakeSystem({ processes: RUNNING, failCommands: [(cmd) => cmd === 'powershell.exe'] });
  assert.equal(run('install', ['--method', 'startup'], deps(WIN, sys)), 0);
  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.deepEqual(snapshot(sys).files, {});
  assert.equal(sys.procs.size, RUNNING.length);
  const out = sys.out.join('\n');
  assert.match(out, /aviso +no se pudo ver si el lanzador o el daemon siguen abiertos \(error simulado/);
  assert.match(out, /Autoarranque de claude-light quitado/);
  assert.match(sys.out.at(-1), /docs\/autostart\.md/);

  const broken = fakeSystem({ processes: RUNNING, failCommands: [(cmd, args) => cmd === 'powershell.exe' && args.at(-1).startsWith('Stop-Process')] });
  assert.equal(run('install', [], deps(WIN, broken)), 0);
  assert.equal(run('uninstall', [], deps(WIN, broken)), 0);
  assert.deepEqual(snapshot(broken).files, {});
  assert.match(broken.out.join('\n'), /aviso +no se pudo cerrar alguno de: daemon \(node\.exe, PID 4120\)/);
  assert.match(broken.out.join('\n'), /aviso +no se pudo cerrar alguno de: widget \(electron\.exe, PID 5012\)/);
  assert.doesNotMatch(broken.out.join('\n'), /Se cerró el daemon/, 'no dice que cerró lo que no pudo');
});

test('Windows: sin autoarranque instalado no cierra nada, aunque el daemon esté abierto', () => {
  const sys = fakeSystem({ processes: RUNNING });
  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.ok(!sys.calls.some((c) => c[1] === 'powershell.exe'));
  assert.equal(sys.procs.size, RUNNING.length);
  assert.match(sys.out.at(-1), /Nada que hacer/);
});

test('macOS: desinstalar no usa PowerShell', () => {
  const sys = fakeSystem({ processes: RUNNING });
  assert.equal(run('install', [], deps(MAC, sys)), 0);
  assert.equal(run('uninstall', [], deps(MAC, sys)), 0);
  assert.ok(!sys.calls.some((c) => c[1] === 'powershell.exe'));
});

test('--dry-run de desinstalar en Windows muestra el cierre antes de borrar los .vbs, sin correrlo', () => {
  const sys = fakeSystem({ processes: RUNNING });
  assert.equal(run('uninstall', ['--dry-run'], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls, []);
  const lines = sys.out;
  assert.match(lines[0], /Windows \(tarea programada y carpeta Inicio\)/);
  const stop = lines.findIndex((l) => /^ +cerrar +el lanzador del daemon y después el daemon/.test(l));
  const firstVbs = lines.findIndex((l) => /^ +borrar +.*\.vbs \(si existe\)$/.test(l));
  assert.ok(stop !== -1 && stop < firstVbs);
  assert.equal(sys.procs.size, RUNNING.length);
});

// ---------------------------------------------------------------------------
// Windows (startup): instalar de nuevo no lanza un segundo lanzador

const isSpawn = (c) => c[0] === 'spawn';
const STARTUP_VBS = (c) => `${STARTUP}\\claude-light-${c}.vbs`;
const wscriptProc = (ProcessId, vbs) => ({ ProcessId, Name: 'wscript.exe', CommandLine: `"C:\\WINDOWS\\System32\\WScript.exe" "${vbs}"` });

test('Windows (startup): instalar dos veces seguidas no deja dos lanzadores', () => {
  const sys = fakeSystem({ files: [ELECTRON], launchersRun: true });
  assert.equal(run('install', ['--widget', 'electron', '--method', 'startup'], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls.filter(isSpawn).map((c) => c.at(-1)), [STARTUP_VBS('daemon'), STARTUP_VBS('widget')]);
  assert.equal(sys.calls.filter(isList).length, 2, 'mira antes de cada lanzamiento');
  assert.match(sys.out.join('\n'), /Se lanzó ahora y arranca solo/);
  assert.equal(sys.procs.size, 2);

  sys.calls.length = 0;
  sys.out.length = 0;
  assert.equal(run('install', ['--widget', 'electron', '--method', 'startup'], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls.filter(isSpawn), [], 'no lanza otro');
  assert.equal(sys.procs.size, 2);
  const writes = sys.calls.filter((c) => c[0] === 'write').map((c) => c[1]);
  assert.deepEqual(writes, [STARTUP_VBS('daemon'), STARTUP_VBS('widget')], 'el .vbs nuevo se escribe igual');
  const out = sys.out.join('\n');
  assert.match(out, /sin lanzar wscript\.exe .*claude-light-daemon\.vbs.*: el lanzador del daemon ya estaba corriendo \(wscript\.exe, PID 9000\); lo nuevo vale desde el próximo inicio de sesión/);
  assert.match(out, /el lanzador del widget ya estaba corriendo \(wscript\.exe, PID 9001\)/);
  assert.match(out, /El lanzador del daemon y del widget ya estaba corriendo: no se lanzó otro .*Usá --restart para relanzarlo ahora\./);
  assert.doesNotMatch(out, /Se lanzó ahora/);
  assert.ok(!sys.calls.some(isStop), 'sin --restart no cierra nada');
});

test('Windows (startup): solo deja de lanzar el componente cuyo lanzador ya corre', () => {
  const sys = fakeSystem({ files: [ELECTRON], processes: [wscriptProc(700, STARTUP_VBS('daemon').toUpperCase().replaceAll('\\', '/'))] });
  assert.equal(run('install', ['--widget', 'electron', '--method', 'startup'], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls.filter(isSpawn).map((c) => c.at(-1)), [STARTUP_VBS('widget')]);
  const out = sys.out.join('\n');
  assert.match(out, /el lanzador del daemon ya estaba corriendo \(wscript\.exe, PID 700\)/);
  assert.match(out, /El lanzador del daemon ya estaba corriendo: no se lanzó otro/);
  assert.match(out, /lanzado +wscript\.exe .*claude-light-widget\.vbs/);
});

test('Windows (startup): otros wscript corriendo no frenan el lanzamiento', () => {
  const others = [
    wscriptProc(801, STARTUP_VBS('daemon').replace('Ana Pérez', 'otra')),
    wscriptProc(802, `${STARTUP}\\claude-light-daemon.vbs.bak`),
    wscriptProc(803, `${STARTUP}\\Hermes_Gateway.vbs`),
    { ProcessId: 804, Name: 'notepad.exe', CommandLine: `notepad.exe "${STARTUP_VBS('daemon')}"` },
    wscriptProc(805, `C:\\Users\\Ana Pérez\\AppData\\Local\\claude-light\\autostart\\daemon.vbs`),
  ];
  const sys = fakeSystem({ processes: [...RUNNING, ...others] });
  assert.equal(run('install', ['--method', 'startup'], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls.filter(isSpawn).map((c) => c.at(-1)), [STARTUP_VBS('daemon')]);
  assert.doesNotMatch(sys.out.join('\n'), /ya estaba corriendo/);
  assert.match(sys.out.join('\n'), /Se lanzó ahora y arranca solo/);
});

test('Windows (startup): si PowerShell falla o su salida no se entiende, avisa y lanza igual', () => {
  const failing = fakeSystem({ processes: [wscriptProc(700, STARTUP_VBS('daemon'))], failCommands: [(cmd) => cmd === 'powershell.exe'] });
  assert.equal(run('install', ['--method', 'startup'], deps(WIN, failing)), 0);
  assert.deepEqual(failing.calls.filter(isSpawn).map((c) => c.at(-1)), [STARTUP_VBS('daemon')]);
  assert.match(failing.out.join('\n'), /aviso +no se pudo ver si el lanzador del daemon ya corría \(error simulado \(1\)\); se lanza igual/);

  const garbled = fakeSystem();
  const run0 = garbled.effects.run;
  garbled.effects.run = (cmd, args) => (cmd === 'powershell.exe' ? { status: 0, stdout: 'esto no es base64 de JSON', stderr: '' } : run0(cmd, args));
  assert.equal(run('install', ['--method', 'startup'], deps(WIN, garbled)), 0);
  assert.equal(garbled.calls.filter(isSpawn).length, 1);
  assert.match(garbled.out.join('\n'), /aviso +no se pudo ver si el lanzador del daemon ya corría \(.+\); se lanza igual/);

  const throwing = fakeSystem();
  throwing.effects.run = (cmd, args) => {
    if (cmd === 'powershell.exe') throw new Error('spawnSync powershell.exe ENOENT');
    return { status: 1, stdout: '', stderr: '' };
  };
  assert.equal(run('install', ['--method', 'startup'], deps(WIN, throwing)), 0);
  assert.equal(throwing.calls.filter(isSpawn).length, 1);
  assert.match(throwing.out.join('\n'), /no se pudo ver si el lanzador del daemon ya corría \(spawnSync powershell\.exe ENOENT\)/);
});

test('--dry-run con --method startup muestra el chequeo antes de lanzar, sin correrlo', () => {
  const sys = fakeSystem({ processes: [wscriptProc(700, STARTUP_VBS('daemon'))] });
  assert.equal(run('install', ['--dry-run', '--method', 'startup'], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls, []);
  const check = sys.out.findIndex((l) => /^ +comprobar +si ya corre el lanzador del daemon/.test(l));
  const launch = sys.out.findIndex((l) => /^ +lanzar +wscript\.exe /.test(l));
  assert.ok(check !== -1 && check < launch, sys.out.join('\n'));
  assert.ok(sys.out.slice(check, launch).some((l) => l.includes(`wscript.exe o cscript.exe con ${STARTUP_VBS('daemon')}`)));
  assert.match(sys.out[launch], /si no corría ya/);
});

// ---------------------------------------------------------------------------
// --restart: cerrar lo que corre (lanzador primero) y lanzar lo nuevo

const stopIds = (c) => c.at(-1).replace('Stop-Process -Force -Id ', '');
// Resumen ordenado de lo que pasó con los procesos: listar, cerrar (PIDs), esperar, lanzar.
const timeline = (sys) =>
  sys.calls
    .filter((c) => isList(c) || isStop(c) || isSpawn(c) || c[0] === 'sleep' || (c[1] === 'schtasks' && ['/End', '/Run', '/Create', '/Delete'].includes(c[2])))
    .map((c) => (isList(c) ? 'listar' : isStop(c) ? `cerrar ${stopIds(c)}` : isSpawn(c) ? `lanzar ${path.win32.basename(c.at(-1))}` : c[0] === 'sleep' ? 'esperar' : `${c[2]} ${c[4]}`));

test('Windows (startup) --restart: cierra el wscript, después el node, y recién ahí lanza', () => {
  const sys = fakeSystem({ files: [ELECTRON], processes: RUNNING, launchersRun: true });
  assert.equal(run('install', ['--widget', 'electron', '--method', 'startup'], deps(WIN, sys)), 0);
  const [dLauncher, wLauncher] = [...sys.procs.values()].filter((p) => p.Name === 'wscript.exe').map((p) => p.ProcessId);
  sys.calls.length = 0;
  sys.out.length = 0;

  assert.equal(run('install', ['--widget', 'electron', '--method', 'startup', '--restart'], deps(WIN, sys)), 0);
  assert.deepEqual(timeline(sys), [
    'listar',
    `cerrar ${dLauncher}`,
    'cerrar 4120',
    'esperar',
    'listar',
    'lanzar claude-light-daemon.vbs',
    'listar',
    `cerrar ${wLauncher}`,
    'cerrar 5012',
    'esperar',
    'listar',
    'lanzar claude-light-widget.vbs',
  ]);
  assert.ok(!sys.procs.has(4120) && !sys.procs.has(5012));
  assert.equal([...sys.procs.values()].filter((p) => p.Name === 'wscript.exe').length, 2, 'un lanzador por componente, no dos');
  assert.ok(sys.procs.has(5013) && sys.procs.has(6000), 'no toca otros procesos');
  const out = sys.out.join('\n');
  assert.match(out, new RegExp(`cerrado +lanzador del daemon \\(wscript\\.exe, PID ${dLauncher}\\)\\n +cerrado +daemon \\(node\\.exe, PID 4120\\)\\n +lanzado +wscript\\.exe //B //Nologo ".*claude-light-daemon\\.vbs"`));
  assert.match(out, new RegExp(`cerrado +lanzador del widget \\(wscript\\.exe, PID ${wLauncher}\\)\\n +cerrado +widget \\(electron\\.exe, PID 5012\\)`));
  assert.match(out, /Se lanzó ahora y arranca solo/);
  assert.match(out, /Con --restart: se cerró lo que corría \(arriba, «cerrado»\) y se lanzó lo nuevo\./);
  assert.doesNotMatch(out, /ya estaba corriendo/);
});

test('Windows (startup) --restart sin lanzador corriendo: cierra el node si está y lanza; si no hay nada, solo lanza', () => {
  const sys = fakeSystem({ processes: RUNNING });
  assert.equal(run('install', ['--method', 'startup', '--restart'], deps(WIN, sys)), 0);
  assert.deepEqual(timeline(sys), ['listar', 'cerrar 4120', 'esperar', 'listar', 'lanzar claude-light-daemon.vbs']);
  assert.match(sys.out.join('\n'), /cerrado +daemon \(node\.exe, PID 4120\)/);
  assert.ok(sys.procs.has(5012), 'el widget no se pidió: no se toca');

  const empty = fakeSystem({ processes: [RUNNING[3]] });
  assert.equal(run('install', ['--method', 'startup', '--restart'], deps(WIN, empty)), 0);
  assert.deepEqual(timeline(empty), ['listar', 'listar', 'lanzar claude-light-daemon.vbs']);
  const out = empty.out.join('\n');
  assert.match(out, /cerrar +no queda corriendo el daemon de este repo ni su lanzador/);
  assert.match(out, /Con --restart: no había nada de este repo corriendo; se lanzó lo nuevo\./);
});

test('Windows (startup) --restart: si PowerShell no puede listar, avisa y lanza igual', () => {
  const sys = fakeSystem({ processes: [...RUNNING, wscriptProc(700, STARTUP_VBS('daemon'))], failCommands: [(cmd) => cmd === 'powershell.exe'] });
  assert.equal(run('install', ['--method', 'startup', '--restart'], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls.filter(isSpawn).map((c) => c.at(-1)), [STARTUP_VBS('daemon')]);
  const out = sys.out.join('\n');
  assert.match(out, /aviso +no se pudo ver si el lanzador o el daemon siguen abiertos \(error simulado \(1\)\)/);
  assert.match(out, /aviso +no se pudo ver si el lanzador del daemon ya corría .*; se lanza igual/);
  assert.match(out, /Con --restart: puede haber quedado algo sin cerrar \(ver los avisos de arriba\); lo nuevo se lanzó igual\./);
});

test('Windows (startup) --restart: si no puede cerrar el node, avisa y lanza igual', () => {
  const sys = fakeSystem({ processes: RUNNING, failCommands: [(cmd, args) => cmd === 'powershell.exe' && args.at(-1).startsWith('Stop-Process')] });
  assert.equal(run('install', ['--method', 'startup', '--restart'], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls.filter(isSpawn).map((c) => c.at(-1)), [STARTUP_VBS('daemon')]);
  assert.match(sys.out.join('\n'), /aviso +no se pudo cerrar alguno de: daemon \(node\.exe, PID 4120\) \(error simulado \(1\)\)/);
  assert.ok(!sys.calls.some((c) => c[0] === 'sleep'), 'no espera si no cerró nada');
});

test('Windows (startup) --restart: si no puede cerrar el lanzador, no cierra el node ni lanza otro', () => {
  const sys = fakeSystem({
    processes: [...RUNNING, wscriptProc(700, STARTUP_VBS('daemon'))],
    failCommands: [(cmd, args) => cmd === 'powershell.exe' && args.at(-1) === 'Stop-Process -Force -Id 700'],
  });
  assert.equal(run('install', ['--method', 'startup', '--restart'], deps(WIN, sys)), 0);
  assert.deepEqual(timeline(sys), ['listar', 'cerrar 700', 'listar']);
  assert.ok(sys.procs.has(4120) && sys.procs.has(700));
  const out = sys.out.join('\n');
  assert.match(out, /aviso +no se pudo cerrar alguno de: lanzador del daemon \(wscript\.exe, PID 700\)/);
  assert.match(out, /aviso +el daemon queda como estaba: si se cerrara, su lanzador lo volvería a lanzar/);
  assert.match(out, /ya estaba corriendo: no se lanzó otro .*No se pudo cerrar: ver el aviso de arriba\./);
  assert.doesNotMatch(out, /Usá --restart/);
});

test('Windows (startup): desinstalar cierra primero cada lanzador, y reinstalar enseguida lanza de nuevo', () => {
  const sys = fakeSystem({ files: [ELECTRON], processes: RUNNING, launchersRun: true });
  const install = ['--widget', 'electron', '--method', 'startup'];
  assert.equal(run('install', install, deps(WIN, sys)), 0);
  const [dLauncher, wLauncher] = [...sys.procs.values()].filter((p) => p.Name === 'wscript.exe').map((p) => p.ProcessId);
  sys.calls.length = 0;
  sys.out.length = 0;

  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.deepEqual(timeline(sys), ['listar', `cerrar ${dLauncher}`, 'cerrar 4120', 'esperar', 'listar', `cerrar ${wLauncher}`, 'cerrar 5012', 'esperar']);
  assert.deepEqual([...sys.procs.keys()].sort(), [5013, 6000, 6001, 6002]);
  assert.match(sys.out.join('\n'), new RegExp(`cerrado +lanzador del daemon \\(wscript\\.exe, PID ${dLauncher}\\)\\n +cerrado +daemon `));
  sys.calls.length = 0;
  sys.out.length = 0;

  assert.equal(run('install', install, deps(WIN, sys)), 0);
  assert.equal(sys.calls.filter(isSpawn).length, 2);
  assert.doesNotMatch(sys.out.join('\n'), /ya estaba corriendo/);
});

test('Windows (startup): desinstalar con solo el lanzador vivo lo cierra y no dice que cerró el daemon', () => {
  const sys = fakeSystem({ launchersRun: true });
  assert.equal(run('install', ['--method', 'startup'], deps(WIN, sys)), 0);
  sys.out.length = 0;
  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.equal(sys.procs.size, 0);
  const out = sys.out.join('\n');
  assert.match(out, /cerrado +lanzador del daemon \(wscript\.exe/);
  assert.doesNotMatch(out, /Se cerró el daemon/);
});

test('Windows (startup): desinstalar cierra el daemon aunque no pueda cerrar su lanzador, porque borra el .vbs', () => {
  const sys = fakeSystem({
    files: [STARTUP_VBS('daemon')],
    processes: [...RUNNING, wscriptProc(700, STARTUP_VBS('daemon'))],
    failCommands: [(cmd, args) => cmd === 'powershell.exe' && args.at(-1) === 'Stop-Process -Force -Id 700'],
  });
  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.ok(!sys.procs.has(4120) && !sys.fs.has(STARTUP_VBS('daemon')));
  const out = sys.out.join('\n');
  assert.match(out, /aviso +no se pudo cerrar alguno de: lanzador del daemon \(wscript\.exe, PID 700\)/);
  assert.doesNotMatch(out, /queda como estaba/);
  assert.match(sys.out.at(-1), /No se pudo comprobar/);
});

test('Windows (tarea) --restart: /End de la tarea, cierra el node y /Run', () => {
  const sys = fakeSystem({ processes: RUNNING });
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  assert.deepEqual(timeline(sys), [`/Create ${TASK_NAMES.daemon}`, 'listar', `/Run ${TASK_NAMES.daemon}`], 'sin --restart no cierra nada');
  sys.calls.length = 0;
  sys.out.length = 0;

  assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
  assert.deepEqual(timeline(sys), [`/Create ${TASK_NAMES.daemon}`, 'listar', `/End ${TASK_NAMES.daemon}`, 'listar', 'cerrar 4120', 'esperar', 'listar', `/Run ${TASK_NAMES.daemon}`]);
  const out = sys.out.join('\n');
  assert.match(out, /ok +schtasks \/End \/TN claude-light-daemon\n +cerrado +daemon \(node\.exe, PID 4120\)\n +ok +schtasks \/Run \/TN claude-light-daemon/);
  assert.match(out, /Con --restart: se cerró lo que corría/);
});

test('Windows: de tarea a startup quita y cierra lo de la tarea antes de lanzar (con y sin --restart)', () => {
  for (const restart of [[], ['--restart']]) {
    const sys = fakeSystem({ processes: RUNNING, launchersRun: true });
    assert.equal(run('install', [], deps(WIN, sys)), 0);
    sys.calls.length = 0;
    assert.equal(run('install', ['--method', 'startup', ...restart], deps(WIN, sys)), 0);
    const t = timeline(sys);
    const prefix = [`/End ${TASK_NAMES.daemon}`, 'listar', 'cerrar 4120', 'esperar', `/Delete ${TASK_NAMES.daemon}`];
    assert.deepEqual(t.slice(0, 5), prefix, restart.join(''));
    assert.equal(t.at(-1), 'lanzar claude-light-daemon.vbs');
    const removeOld = sys.calls.findIndex((c) => c[0] === 'remove' && c[1] === `${OWN}\\daemon.vbs`);
    assert.ok(removeOld !== -1 && removeOld < sys.calls.findIndex(isSpawn), 'el .vbs de la tarea se borra antes de lanzar');
    assert.equal(sys.tasks.size, 0);
  }
});

test('Windows: de startup a tarea cierra el wscript de Inicio y su node, y borra el .vbs antes de /Run (con y sin --restart)', () => {
  for (const restart of [[], ['--restart']]) {
    const sys = fakeSystem({ processes: RUNNING, launchersRun: true });
    assert.equal(run('install', ['--method', 'startup'], deps(WIN, sys)), 0);
    const launcher = [...sys.procs.values()].find((p) => p.Name === 'wscript.exe').ProcessId;
    sys.calls.length = 0;
    sys.out.length = 0;
    assert.equal(run('install', ['--method', 'task', ...restart], deps(WIN, sys)), 0);
    const t = timeline(sys);
    assert.deepEqual(t.slice(0, 4), ['listar', `cerrar ${launcher}`, 'cerrar 4120', 'esperar'], restart.join(''));
    assert.equal(t.at(-1), `/Run ${TASK_NAMES.daemon}`);
    const removeOld = sys.calls.findIndex((c) => c[0] === 'remove' && c[1] === STARTUP_VBS('daemon'));
    const create = sys.calls.findIndex((c) => c[2] === '/Create');
    assert.ok(removeOld !== -1 && removeOld < create);
    assert.match(sys.out.join('\n'), new RegExp(`cerrado +lanzador del daemon \\(wscript\\.exe, PID ${launcher}\\)`));
    assert.ok(!sys.fs.has(STARTUP_VBS('daemon')));
  }
});

test('macOS: --restart se acepta, lo dice y no cambia nada', () => {
  const plain = fakeSystem();
  assert.equal(run('install', [], deps(MAC, plain)), 0);
  const sys = fakeSystem();
  assert.equal(run('install', ['--restart'], deps(MAC, sys)), 0);
  assert.equal(sys.out[0], '--restart: en macOS no hace falta; reinstalar ya reinicia siempre (launchctl bootout + bootstrap).');
  assert.deepEqual(sys.calls, plain.calls);
  assert.deepEqual(snapshot(sys), snapshot(plain));

  const dry = fakeSystem();
  assert.equal(run('install', ['--dry-run', '--restart'], deps(MAC, dry)), 0);
  assert.deepEqual(dry.calls, []);
  assert.match(dry.out[0], /--restart: en macOS no hace falta/);
});

test('--restart: solo al instalar, sale en la ayuda y se recupera si npm se lo queda', () => {
  const sys = fakeSystem();
  assert.equal(run('uninstall', ['--restart'], deps(WIN, sys)), 2);
  assert.equal(run('install', ['--help'], deps(WIN, sys)), 0);
  assert.match(sys.out.at(-1), /--restart +solo Windows: cierra lo que corre/);

  const npm = fakeSystem({ processes: RUNNING });
  const env = { ...WIN.env, npm_lifecycle_event: 'install-autostart', npm_lifecycle_script: 'node installer/install-autostart.js', npm_config_restart: 'true' };
  assert.equal(run('install', [], deps({ ...WIN, env }, npm)), 0);
  assert.match(npm.out.join('\n'), /npm se quedó con --restart/);
  assert.ok(npm.calls.some(isStop));
});

test('--dry-run con --restart muestra los cierres antes de lanzar, sin correrlos', () => {
  for (const method of ['startup', 'task']) {
    const sys = fakeSystem({ processes: RUNNING });
    assert.equal(run('install', ['--dry-run', '--method', method, '--restart'], deps(WIN, sys)), 0);
    assert.deepEqual(sys.calls, []);
    assert.match(sys.out[0], /cerrando lo que corre antes de lanzar \(--restart\)/);
    const close = sys.out.findIndex((l) => /^ +cerrar +.*# con --restart/.test(l));
    const launch = sys.out.findIndex((l) => (method === 'startup' ? /^ +lanzar +wscript\.exe / : /^ +ejecutar +schtasks \/Run /).test(l));
    assert.ok(close !== -1 && close < launch, sys.out.join('\n'));
    assert.equal(sys.procs.size, RUNNING.length);
  }
});

test('Windows: con el widget y después sin él quita el widget de los dos métodos', () => {
  for (const method of ['task', 'startup']) {
    const sys = fakeSystem({ files: [ELECTRON] });
    assert.equal(run('install', ['--widget', 'electron', '--method', method], deps(WIN, sys)), 0);
    assert.equal(run('install', ['--method', method], deps(WIN, sys)), 0);
    assert.ok(!sys.fs.has(STARTUP_VBS('widget')), method);
    assert.ok(!sys.fs.has(`${OWN}\\widget.vbs`) && !sys.fs.has(`${OWN}\\widget-task.xml`), method);
    assert.ok(!sys.tasks.has(TASK_NAMES.widget), method);
    assert.equal(sys.tasks.has(TASK_NAMES.daemon), method === 'task');
  }
});

// ---------------------------------------------------------------------------
// Windows: reinstalar sin un componente que estaba lo cierra

const TASK_VBS = (c) => `${OWN}\\${c}.vbs`;

for (const method of ['task', 'startup']) {
  test(`Windows (${method}): reinstalar sin el widget que estaba cierra el lanzador y después el widget`, () => {
    const vbs = method === 'task' ? TASK_VBS('widget') : STARTUP_VBS('widget');
    const sys = fakeSystem({ files: [ELECTRON], processes: RUNNING });
    assert.equal(run('install', ['--widget', 'electron', '--method', method], deps(WIN, sys)), 0);
    sys.procs.set(700, wscriptProc(700, vbs));
    sys.calls.length = 0;
    sys.out.length = 0;

    assert.equal(run('install', ['--method', method], deps(WIN, sys)), 0);
    assert.ok(!sys.procs.has(5012) && !sys.procs.has(700), 'widget y lanzador cerrados');
    assert.ok(sys.procs.has(4120) && sys.procs.has(5013) && sys.procs.has(6000), 'no toca el daemon ni otros');
    const stops = sys.calls.filter(isStop).map(stopIds);
    // con task el lanzador lo corta schtasks /End
    assert.deepEqual(stops, method === 'task' ? ['5012'] : ['700', '5012']);
    const firstStop = sys.calls.findIndex(isStop);
    const removal = sys.calls.findIndex((c) => c[0] === 'remove' && c[1] === vbs);
    assert.ok(removal !== -1 && firstStop < removal, 'cierra antes de borrar el .vbs');
    if (method === 'task') {
      const end = sys.calls.findIndex((c) => c[2] === '/End' && c[4] === TASK_NAMES.widget);
      assert.ok(end !== -1 && end < firstStop, 'primero el lanzador');
    }
    assert.match(sys.out.join('\n'), /cerrado +widget \(electron\.exe, PID 5012\)/);
  });

  test(`Windows (${method}): reinstalar sin un widget que nunca se instaló no lo cierra`, () => {
    const sys = fakeSystem({ processes: RUNNING });
    assert.equal(run('install', ['--method', method], deps(WIN, sys)), 0);
    assert.equal(run('install', ['--method', method], deps(WIN, sys)), 0);
    assert.ok(!sys.calls.some(isStop));
    assert.equal(sys.procs.size, RUNNING.length);
  });
}

test('Windows: reinstalar sin widget y cambiando de método cierra el que estaba con el anterior', () => {
  for (const [from, to] of [['task', 'startup'], ['startup', 'task']]) {
    const sys = fakeSystem({ files: [ELECTRON], processes: RUNNING });
    assert.equal(run('install', ['--widget', 'electron', '--method', from], deps(WIN, sys)), 0);
    sys.procs.set(700, wscriptProc(700, from === 'task' ? TASK_VBS('widget') : STARTUP_VBS('widget')));
    assert.equal(run('install', ['--method', to], deps(WIN, sys)), 0);
    assert.ok(!sys.procs.has(5012) && !sys.procs.has(700), `${from} → ${to}`);
  }
});

// ---------------------------------------------------------------------------
// Windows (tarea): con la tarea ya corriendo, schtasks /Run no lanza nada

const isRun = (c) => c[1] === 'schtasks' && c[2] === '/Run';

test('Windows (tarea): con la tarea ya corriendo no dice «Se lanzó ahora»', () => {
  const sys = fakeSystem();
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  assert.match(sys.out.join('\n'), /Se lanzó ahora y arranca solo/);
  sys.procs.set(700, wscriptProc(700, TASK_VBS('daemon')));
  sys.calls.length = 0;
  sys.out.length = 0;

  assert.equal(run('install', [], deps(WIN, sys)), 0);
  assert.ok(!sys.calls.some(isRun));
  const out = sys.out.join('\n');
  assert.match(out, /sin lanzar schtasks \/Run \/TN claude-light-daemon: el lanzador del daemon ya estaba corriendo \(wscript\.exe, PID 700\); lo nuevo vale desde el próximo inicio de sesión/);
  assert.match(out, /El lanzador del daemon ya estaba corriendo: no se lanzó otro .*Usá --restart para relanzarlo ahora\./);
  assert.doesNotMatch(out, /Se lanzó ahora/);
});

test('Windows (tarea) --restart con la tarea corriendo: la corta, lanza y lo dice', () => {
  const sys = fakeSystem({ processes: RUNNING });
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  sys.procs.set(700, wscriptProc(700, TASK_VBS('daemon')));
  sys.calls.length = 0;
  sys.out.length = 0;

  assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
  assert.equal(sys.calls.filter(isRun).length, 1);
  assert.match(sys.out.join('\n'), /Se lanzó ahora y arranca solo/);
  assert.doesNotMatch(sys.out.join('\n'), /ya estaba corriendo/);
});

test('Windows (tarea) --restart: un lanzador que tarda en morir no frena el /Run', () => {
  const sys = fakeSystem();
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  const { run: run0, sleep: sleep0 } = sys.effects;
  sys.procs.set(700, wscriptProc(700, TASK_VBS('daemon')));
  sys.effects.run = (cmd, args) => (cmd === 'schtasks' && args[0] === '/End' ? { status: 0, stdout: '', stderr: '' } : run0(cmd, args));
  sys.effects.sleep = (ms) => {
    sys.procs.delete(700);
    sleep0(ms);
  };
  sys.calls.length = 0;
  sys.out.length = 0;

  assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
  assert.equal(sys.calls.filter(isRun).length, 1);
  assert.match(sys.out.join('\n'), /Se lanzó ahora y arranca solo/);
});

test('Windows (tarea) --restart: si solo corría el lanzador, dice que lo cerró', () => {
  const sys = fakeSystem();
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  sys.procs.set(700, wscriptProc(700, TASK_VBS('daemon')));
  sys.out.length = 0;

  assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
  const out = sys.out.join('\n');
  assert.match(out, /cerrado +lanzador del daemon \(wscript\.exe, PID 700\)/);
  assert.match(out, /Con --restart: se cerró lo que corría \(arriba, «cerrado»\) y se lanzó lo nuevo\./);
  assert.doesNotMatch(out, /no había|no queda/);
});

test('Windows (tarea) --restart: si /End no corta el lanzador, lo cierra con Stop-Process antes que el programa', () => {
  const sys = fakeSystem({ processes: RUNNING, failCommands: [(cmd, args) => cmd === 'schtasks' && args[0] === '/End'] });
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  sys.procs.set(700, wscriptProc(700, TASK_VBS('daemon')));
  sys.calls.length = 0;
  assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls.filter(isStop).map(stopIds), ['700', '4120']);
  assert.equal(sys.calls.filter(isRun).length, 1);
});

test('Windows (tarea) --restart: si no se pudo ver qué corría antes de /End, no dice que no había nada', () => {
  const sys = fakeSystem();
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  const run0 = sys.effects.run;
  let lists = 0;
  sys.effects.run = (cmd, args) => (args.at(-1) === LIST_PROCESSES_SCRIPT && lists++ === 0 ? { status: 1, stdout: '', stderr: 'error simulado (1)' } : run0(cmd, args));
  sys.out.length = 0;
  assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
  const out = sys.out.join('\n');
  assert.match(out, /aviso +no se pudo ver si el lanzador del daemon corría \(error simulado/);
  assert.doesNotMatch(out, /Con --restart: no había nada/);
});

test('Windows (tarea) --restart: si el lanzador no se puede cortar, avisa, no cierra el programa y no dice que lanzó', () => {
  const sys = fakeSystem({
    processes: RUNNING,
    failCommands: [
      (cmd, args) => cmd === 'schtasks' && args[0] === '/End',
      (cmd, args) => cmd === 'powershell.exe' && args.at(-1) === 'Stop-Process -Force -Id 700',
    ],
  });
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  sys.procs.set(700, wscriptProc(700, TASK_VBS('daemon')));
  sys.calls.length = 0;
  sys.out.length = 0;

  assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
  assert.ok(!sys.calls.some(isRun));
  const out = sys.out.join('\n');
  assert.ok(sys.procs.has(4120), 'el lanzador lo volvería a lanzar');
  assert.match(out, /aviso +el daemon queda como estaba: si se cerrara, su lanzador lo volvería a lanzar/);
  assert.match(out, /aviso +no se pudo cerrar el lanzador del daemon/);
  assert.match(out, /ya estaba corriendo: no se lanzó otro .*No se pudo cerrar: ver el aviso de arriba\./);
  assert.doesNotMatch(out, /Se lanzó ahora/);
});

test('Windows (tarea): si no se puede ver si la tarea corre, lanza como siempre', () => {
  const sys = fakeSystem({ processes: [wscriptProc(700, TASK_VBS('daemon'))], failCommands: [(cmd) => cmd === 'powershell.exe'] });
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  assert.equal(sys.calls.filter(isRun).length, 1);
  const out = sys.out.join('\n');
  assert.match(out, /aviso +no se pudo ver si el lanzador del daemon ya corría .*; se lanza igual/);
  assert.match(out, /Se lanzó ahora y arranca solo/);
});

const failRun = (...components) => (cmd, args) => cmd === 'schtasks' && args[0] === '/Run' && components.some((c) => args[2] === TASK_NAMES[c]);

test('Windows (tarea): si schtasks /Run falla, dice que no se pudo lanzar y que arranca en el próximo inicio de sesión', () => {
  const sys = fakeSystem({ failCommands: [failRun('daemon')] });
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  const out = sys.out.join('\n');
  assert.match(out, /sin efecto schtasks \/Run \/TN claude-light-daemon \(error simulado \(1\)\)/);
  assert.match(out, /: daemon\. Arranca solo en cada inicio de sesión\./);
  assert.match(out, /^No se pudo lanzar ahora el daemon \(arriba, «sin efecto»\): arranca en el próximo inicio de sesión\. Para reintentarlo sin cerrar sesión: schtasks \/Run \/TN claude-light-daemon$/m);
  assert.doesNotMatch(out, /[Ss]e lanzó/);
});

test('Windows (tarea): si /Run falla para uno solo de los dos, dice cuál se lanzó y cuál no', () => {
  for (const [bad, good] of [['daemon', 'widget'], ['widget', 'daemon']]) {
    const sys = fakeSystem({ files: [ELECTRON], failCommands: [failRun(bad)] });
    assert.equal(run('install', ['--widget', 'electron'], deps(WIN, sys)), 0);
    const out = sys.out.join('\n');
    assert.match(out, new RegExp(`No se pudo lanzar ahora el ${bad} \\(.*próximo inicio de sesión\\. El ${good} sí se lanzó ahora\\.`));
    assert.doesNotMatch(out, /Se lanzó ahora/);
  }
  const both = fakeSystem({ files: [ELECTRON], failCommands: [failRun('daemon', 'widget')] });
  assert.equal(run('install', ['--widget', 'electron'], deps(WIN, both)), 0);
  assert.match(both.out.join('\n'), /No se pudo lanzar ahora el daemon ni el widget \(/);
  assert.doesNotMatch(both.out.join('\n'), /[Ss]e lanzó/);
});

test('Windows (tarea): un componente que ya corría y otro que no se pudo lanzar: dice las dos cosas', () => {
  const sys = fakeSystem({ files: [ELECTRON], processes: [wscriptProc(700, TASK_VBS('daemon'))], failCommands: [failRun('widget')] });
  assert.equal(run('install', ['--widget', 'electron'], deps(WIN, sys)), 0);
  const out = sys.out.join('\n');
  assert.match(out, /El lanzador del daemon ya estaba corriendo: no se lanzó otro/);
  assert.match(out, /No se pudo lanzar ahora el widget \(/);
  assert.doesNotMatch(out, /[Ss]e lanzó ahora/);
});

test('Windows (tarea) --restart: si /Run falla, no dice que lanzó lo nuevo', () => {
  const stopFails = (cmd, args) => cmd === 'powershell.exe' && args.at(-1).startsWith('Stop-Process');
  for (const [processes, extra, what] of [
    [RUNNING, [], /^Con --restart: se cerró lo que corría \(arriba, «cerrado»\)\.$/m],
    [[], [], /^Con --restart: no había nada de este repo corriendo\.$/m],
    [RUNNING, [stopFails], /^Con --restart: puede haber quedado algo sin cerrar \(ver los avisos de arriba\)\.$/m],
  ]) {
    const sys = fakeSystem({ processes, failCommands: [failRun('daemon'), ...extra] });
    assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
    const out = sys.out.join('\n');
    assert.match(out, what);
    assert.match(out, /No se pudo lanzar ahora el daemon/);
    assert.doesNotMatch(out, /[Ss]e lanzó/);
  }
});

test('Windows --restart cambiando de método: si ya cerró el daemon, no dice después que no había', () => {
  for (const [from, to] of [['task', 'startup'], ['startup', 'task']]) {
    const sys = fakeSystem({ processes: RUNNING, launchersRun: true });
    assert.equal(run('install', ['--method', from], deps(WIN, sys)), 0);
    sys.out.length = 0;
    assert.equal(run('install', ['--method', to, '--restart'], deps(WIN, sys)), 0);
    const out = sys.out.join('\n');
    assert.match(out, /cerrado +daemon \(node\.exe, PID 4120\)/, `${from} → ${to}`);
    assert.doesNotMatch(out, /no había|no queda/, `${from} → ${to}`);
    assert.match(out, /Con --restart: se cerró lo que corría/);
  }
});

// ---------------------------------------------------------------------------
// Windows: procesos sin línea de comandos visible (como administrador o de otro usuario)

const hidden = (ProcessId, Name, CommandLine = null) => ({ ProcessId, Name, CommandLine });
const hiddenWarnings = (sys) => sys.out.filter((l) => l.includes('no deja ver qué corre'));
const NOTHING_RUNNING = /no había|no queda corriendo/;

for (const method of ['task', 'startup']) {
  test(`Windows (${method}) --restart con un node oculto: avisa una vez, no lo cierra y no dice que no había nada`, () => {
    for (const commandLine of [null, '', undefined]) {
      const sys = fakeSystem({ processes: [hidden(4120, 'node.exe', commandLine)] });
      assert.equal(run('install', ['--method', method, '--restart'], deps(WIN, sys)), 0);
      assert.ok(!sys.calls.some(isStop) && sys.procs.has(4120));
      assert.deepEqual(hiddenWarnings(sys), [
        '  aviso     puede haber un daemon de este repo abierto como administrador o por otro usuario: Windows no deja ver qué corre node.exe (PID 4120), y sin saberlo no se cierra. Si es tuyo, cerralo desde el Administrador de tareas',
      ]);
      const out = sys.out.join('\n');
      assert.doesNotMatch(out, NOTHING_RUNNING);
      assert.match(out, /Con --restart: puede haber quedado algo sin cerrar \(ver los avisos de arriba\); lo nuevo se lanzó igual\./);
      assert.ok(sys.out.indexOf(hiddenWarnings(sys)[0]) < sys.out.findIndex((l) => l.startsWith('Autoarranque instalado')), 'el aviso va arriba del resumen');
    }
  });
}

test('Windows: desinstalar con ocultos de los dos componentes avisa en una sola línea, y lo visible se cierra igual', () => {
  const many = [5020, 5021, 5022, 5023, 5024].map((pid) => hidden(pid, 'electron.exe'));
  const sys = fakeSystem({ files: [ELECTRON], processes: [RUNNING[0], hidden(900, 'WScript.exe'), hidden(4121, 'node.exe'), ...many] });
  assert.equal(run('install', ['--widget', 'electron', '--method', 'startup'], deps(WIN, sys)), 0);
  assert.deepEqual(hiddenWarnings(sys), [], 'instalar sin --restart no iba a cerrar nada');
  sys.out.length = 0;

  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.deepEqual(sys.calls.filter(isStop).map(stopIds), ['4120']);
  assert.equal(hiddenWarnings(sys).length, 1);
  assert.match(
    hiddenWarnings(sys)[0],
    /puede haber un lanzador, un daemon o un widget de este repo .* qué corre wscript\.exe \(PID 900\), node\.exe \(PID 4121\) ni electron\.exe \(PID 5020, 5021, 5022 y 2 más\), y/,
  );
  const out = sys.out.join('\n');
  assert.doesNotMatch(out, NOTHING_RUNNING);
  assert.match(out, /cerrado +daemon \(node\.exe, PID 4120\)/);
  assert.match(sys.out.at(-1), /No se pudo comprobar que el daemon y el widget quedaran cerrados/);
});

test('Windows: un oculto de un componente que no se iba a cerrar no se avisa', () => {
  const sys = fakeSystem({ processes: [hidden(5012, 'electron.exe'), hidden(60, 'cmd.exe'), hidden(undefined, 'node.exe')] });
  assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
  assert.deepEqual(hiddenWarnings(sys), []);
  assert.match(sys.out.join('\n'), /Con --restart: no había nada de este repo corriendo; se lanzó lo nuevo\./);

  const none = fakeSystem({ processes: [hidden(4120, 'node.exe')] });
  assert.equal(run('uninstall', [], deps(WIN, none)), 0);
  assert.deepEqual(hiddenWarnings(none), []);
  assert.match(none.out.at(-1), /Nada que hacer/);
});

test('Windows: un wscript oculto no frena el lanzamiento, y solo se avisa con --restart', () => {
  for (const method of ['task', 'startup']) {
    for (const restart of [[], ['--restart']]) {
      const sys = fakeSystem({ processes: [hidden(900, 'wscript.exe')] });
      assert.equal(run('install', ['--method', method, ...restart], deps(WIN, sys)), 0);
      assert.equal(sys.calls.filter((c) => isSpawn(c) || isRun(c)).length, 1);
      assert.equal(hiddenWarnings(sys).length, restart.length, `${method} ${restart}`);
      assert.doesNotMatch(sys.out.join('\n'), /ya estaba corriendo/);
    }
  }
});

test('Windows: si el plan se corta después de un cierre, el aviso de los ocultos sale igual', () => {
  const sys = fakeSystem({ files: [STARTUP_VBS('daemon')], processes: [hidden(4120, 'node.exe')], failCommands: [(cmd, args) => args[0] === '/Create'] });
  assert.equal(run('install', [], deps(WIN, sys)), 1);
  assert.equal(hiddenWarnings(sys).length, 1);
  assert.match(sys.out.at(-1), /^ERR claude-light: falló/);
});

// ---------------------------------------------------------------------------
// Windows: instalar sin --widget electron quita el widget que estaba, y lo dice

const removedWidget = (sys) => sys.out.filter((l) => l.startsWith('Se quitó el widget'));

test('Windows: si reinstalar quitó el widget, el resumen lo dice y da el comando para conservarlo, con las mismas opciones', () => {
  const before = 'Se quitó el widget: estaba instalado y esta vez no se pidió. Para conservarlo: ';
  const base = 'node installer/install-autostart.js --widget electron';
  for (const [method, args, command] of [
    ['task', [], base],
    ['task', ['--restart'], `${base} --restart`],
    ['startup', ['--method', 'startup', '--node', NODE, '--restart'], `${base} --method startup --node "${NODE}" --restart`],
    ['startup', ['--method', 'task'], `${base} --method task`],
  ]) {
    const sys = fakeSystem({ files: [ELECTRON, NODE] });
    assert.equal(run('install', ['--widget', 'electron', '--method', method], deps(WIN, sys)), 0);
    assert.deepEqual(removedWidget(sys), []);
    sys.out.length = 0;
    assert.equal(run('install', args, deps(WIN, sys)), 0);
    assert.deepEqual(removedWidget(sys), [before + command]);

    // El comando que muestra funciona tal cual y deja el widget puesto.
    const shown = command.replace('node installer/install-autostart.js ', '').match(/"[^"]*"|\S+/g).map((a) => a.replaceAll('"', ''));
    assert.equal(run('install', shown, deps(WIN, sys)), 0);
    assert.ok(sys.fs.has(shown.includes('startup') ? STARTUP_VBS('widget') : TASK_VBS('widget')));

    // Y una vez quitado, no lo repite.
    assert.equal(run('install', args, deps(WIN, sys)), 0);
    sys.out.length = 0;
    assert.equal(run('install', args, deps(WIN, sys)), 0);
    assert.deepEqual(removedWidget(sys), []);
  }
});

test('Windows: sin un widget instalado no dice que lo quitó, aunque haya uno abierto a mano', () => {
  const sys = fakeSystem({ files: [ELECTRON], processes: RUNNING });
  assert.equal(run('install', ['--restart'], deps(WIN, sys)), 0);
  assert.deepEqual(removedWidget(sys), []);
  assert.ok(sys.procs.has(5012));
});

test('Windows: una tarea del widget sin su .vbs también cuenta como instalada', () => {
  const sys = fakeSystem();
  sys.tasks.set(TASK_NAMES.widget, '');
  assert.equal(run('install', [], deps(WIN, sys)), 0);
  assert.equal(removedWidget(sys).length, 1);
});

// ---------------------------------------------------------------------------
// Windows: un lanzador vivo sin su .vbs

test('Windows: desinstalar no cierra un lanzador vivo sin su .vbs: esa ruta es la misma para todas las copias del repo', () => {
  const other = { ...WIN, repoDir: 'C:\\Users\\Ana Pérez\\otra copia\\claude-light' };
  const vbsPaths = (base) => {
    const sys = fakeSystem();
    for (const method of ['task', 'startup']) assert.equal(run('install', ['--method', method], deps(base, sys)), 0);
    return sys.calls.filter((c) => c[0] === 'write' && c[1].endsWith('.vbs')).map((c) => c[1]);
  };
  assert.deepEqual(vbsPaths(WIN), vbsPaths(other));

  const sys = fakeSystem({ processes: [wscriptProc(700, STARTUP_VBS('daemon')), wscriptProc(701, TASK_VBS('daemon'))] });
  assert.equal(run('uninstall', [], deps(WIN, sys)), 0);
  assert.deepEqual([...sys.procs.keys()], [700, 701]);
  assert.match(sys.out.at(-1), /Nada que hacer/);
});

test('Windows: el lanzador que schtasks /End acaba de cortar no se avisa como oculto aunque pierda su línea de comandos', () => {
  for (const mode of ['--restart', 'uninstall']) {
    const sys = fakeSystem({ processes: [{ ProcessId: 700, Name: 'wscript.exe', CommandLine: `wscript.exe "${TASK_VBS('daemon')}"` }] });
    assert.equal(run('install', [], deps(WIN, sys)), 0);
    const { run: run0, sleep: sleep0 } = sys.effects;
    sys.effects.run = (cmd, args) => {
      const r = run0(cmd, args);
      if (args[0] === '/End' && args.at(-1) === 'claude-light-daemon') sys.procs.set(700, hidden(700, 'wscript.exe'));
      return r;
    };
    sys.effects.sleep = (ms) => {
      sleep0(ms);
      sys.procs.delete(700);
    };
    assert.equal(mode === 'uninstall' ? run('uninstall', [], deps(WIN, sys)) : run('install', ['--restart'], deps(WIN, sys)), 0);
    assert.deepEqual(hiddenWarnings(sys), [], mode);
    assert.ok(!sys.out.some((l) => /puede haber quedado|No se pudo comprobar/.test(l)), mode);
  }
});
