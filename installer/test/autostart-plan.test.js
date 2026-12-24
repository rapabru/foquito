import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  xmlEscape,
  toPlist,
  macAgent,
  winCommandLine,
  winLauncher,
  winTaskXml,
  winUser,
  buildInstallPlan,
  buildUninstallPlan,
  describePlan,
  electronBinary,
  componentLogs,
  DAEMON_OUTPUT_LOG,
  LABELS,
  THROTTLE_SECONDS,
  LIST_PROCESSES_SCRIPT,
  POWERSHELL,
  parseProcessList,
  processesToStop,
  runningLaunchers,
  stopProcessesCommand,
} from '../autostart-plan.js';

const MAC_REPO = '/Users/ana/mis proyectos/R&D <luz>/claude-light';
const MAC_NODE = '/opt/homebrew/bin/node';
const WIN_REPO = 'C:\\Users\\Ana Pérez\\mis proyectos & co\\claude-light';
const WIN_NODE = 'C:\\Program Files\\nodejs\\node.exe';
const WIN_ENV = { USERNAME: 'ana', USERDOMAIN: 'PC-ANA', LOCALAPPDATA: 'C:\\Users\\Ana Pérez\\AppData\\Local', APPDATA: 'C:\\Users\\Ana Pérez\\AppData\\Roaming' };

test('xmlEscape escapa los cinco caracteres especiales', () => {
  assert.equal(xmlEscape(`a & b < c > d " e ' f`), 'a &amp; b &lt; c &gt; d &quot; e &apos; f');
});

test('plist del daemon: node absoluto, cwd del repo, reinicio solo si falla, log con rotación', () => {
  const agent = macAgent('daemon', { repoDir: MAC_REPO, nodePath: MAC_NODE });
  assert.equal(agent.Label, LABELS.daemon);
  assert.deepEqual(agent.ProgramArguments, [MAC_NODE, `${MAC_REPO}/daemon/index.js`, '--log-file', `${MAC_REPO}/logs/daemon.log`]);
  assert.equal(agent.WorkingDirectory, MAC_REPO);
  assert.equal(agent.RunAtLoad, true);
  assert.deepEqual(agent.KeepAlive, { SuccessfulExit: false });
  assert.equal(agent.ThrottleInterval, THROTTLE_SECONDS);
  // La salida estándar va aparte: solo errores de antes de que arranque el logger.
  assert.equal(agent.StandardOutPath, `${MAC_REPO}/logs/${DAEMON_OUTPUT_LOG}`);
  assert.equal(agent.StandardErrorPath, `${MAC_REPO}/logs/daemon-salida.log`);

  const xml = toPlist(agent);
  assert.match(xml, /R&amp;D &lt;luz&gt;/);
  assert.doesNotMatch(xml, /R&D/);
  assert.doesNotMatch(xml, /<luz>/);
});

test('plist del widget: binario de Electron del repo, sesión gráfica e interactivo', () => {
  const agent = macAgent('widget', { repoDir: MAC_REPO, nodePath: MAC_NODE });
  assert.equal(agent.Label, LABELS.widget);
  assert.deepEqual(agent.ProgramArguments, [electronBinary(MAC_REPO, 'darwin'), `${MAC_REPO}/widget-electron`]);
  assert.match(agent.ProgramArguments[0], /Electron\.app\/Contents\/MacOS\/Electron$/);
  assert.equal(agent.LimitLoadToSessionType, 'Aqua');
  assert.equal(agent.ProcessType, 'Interactive');
  assert.equal(agent.StandardOutPath, `${MAC_REPO}/logs/widget.log`);
  assert.equal(agent.StandardErrorPath, `${MAC_REPO}/logs/widget.log`);
  assert.ok(!agent.ProgramArguments.includes('--log-file'));
});

test('componentLogs: el daemon tiene log propio y salida aparte; el widget, solo su salida', () => {
  assert.deepEqual(componentLogs('daemon', { repoDir: MAC_REPO, platform: 'darwin' }), {
    log: `${MAC_REPO}/logs/daemon.log`,
    output: `${MAC_REPO}/logs/daemon-salida.log`,
  });
  assert.deepEqual(componentLogs('widget', { repoDir: WIN_REPO, platform: 'win32' }), {
    log: `${WIN_REPO}\\logs\\widget.log`,
    output: `${WIN_REPO}\\logs\\widget.log`,
  });
});

const plutil = spawnSync('plutil', ['-help'], { encoding: 'utf8' });
const hasPlutil = !plutil.error;

test('plutil -lint acepta los plist generados y devuelve las mismas rutas', { skip: hasPlutil ? false : 'plutil no está disponible' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'claude-light-plist-'));
  try {
    for (const c of ['daemon', 'widget']) {
      const agent = macAgent(c, { repoDir: MAC_REPO, nodePath: MAC_NODE });
      const file = path.join(dir, `${LABELS[c]}.plist`);
      writeFileSync(file, toPlist(agent));
      const lint = spawnSync('plutil', ['-lint', file], { encoding: 'utf8' });
      assert.equal(lint.status, 0, lint.stdout + lint.stderr);
      const json = spawnSync('plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' });
      assert.equal(json.status, 0, json.stderr);
      assert.deepEqual(JSON.parse(json.stdout), agent);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('línea de cmd: comillas en cada ruta con espacios, --log-file y salida aparte', () => {
  const line = winCommandLine('daemon', { repoDir: WIN_REPO, nodePath: WIN_NODE });
  assert.equal(
    line,
    `cmd.exe /d /s /c ""${WIN_NODE}" "${WIN_REPO}\\daemon\\index.js" --log-file "${WIN_REPO}\\logs\\daemon.log" >> "${WIN_REPO}\\logs\\daemon-salida.log" 2>&1"`,
  );
  const widget = winCommandLine('widget', { repoDir: WIN_REPO, nodePath: WIN_NODE });
  assert.ok(widget.includes(`"${WIN_REPO}\\widget-electron\\node_modules\\electron\\dist\\electron.exe" "${WIN_REPO}\\widget-electron"`));
  assert.ok(widget.includes(`"${WIN_REPO}\\logs\\widget.log"`));
});

test('lanzador .vbs: ventana oculta, espera y duplica las comillas de VBScript', () => {
  const vbs = winLauncher('daemon', { repoDir: WIN_REPO, nodePath: WIN_NODE });
  const lines = vbs.split('\r\n');
  assert.ok(vbs.includes(`sh.CurrentDirectory = "${WIN_REPO}"`));
  assert.ok(lines.includes('  code = sh.Run(cmd, 0, True)'), 'ventana oculta y espera al proceso');
  const run = lines.find((l) => l.startsWith('cmd = '));
  // dentro del literal de VBScript cada " es "" (y nunca queda una comilla suelta)
  const literal = run.slice('cmd = '.length);
  assert.ok(literal.startsWith('"') && literal.endsWith('"'));
  const inner = literal.slice(1, -1);
  assert.equal(inner.replaceAll('""', ''), inner.replaceAll('""', '').replaceAll('"', ''));
  assert.equal(inner.replaceAll('""', '"'), winCommandLine('daemon', { repoDir: WIN_REPO, nodePath: WIN_NODE }));
});

test('lanzador .vbs: relanza si muere con error, con tope de fallos rápidos y sin relanzar tras desinstalar', () => {
  for (const component of ['daemon', 'widget']) {
    const lines = winLauncher(component, { repoDir: WIN_REPO, nodePath: WIN_NODE }).split('\r\n');
    const body = lines.slice(lines.indexOf('Do'), lines.indexOf('Loop') + 1);
    assert.deepEqual(body, [
      'Do',
      '  started = Now',
      '  code = sh.Run(cmd, 0, True)',
      '  If code = 0 Then Exit Do',
      '  If DateDiff("s", started, Now) < 60 Then quick = quick + 1 Else quick = 0',
      '  If quick >= 5 Then Exit Do',
      '  WScript.Sleep 30000',
      '  If Not fso.FileExists(WScript.ScriptFullName) Then Exit Do',
      'Loop',
    ]);
    assert.equal(lines.at(-2), 'WScript.Quit code');
    assert.ok(lines.includes('Option Explicit') && lines.includes('Dim sh, fso, cmd, code, started, quick'), 'todas las variables declaradas');
  }
});

test('rutas con % o comillas se rechazan con un mensaje claro', () => {
  assert.throws(() => winCommandLine('daemon', { repoDir: 'C:\\x\\100%\\repo', nodePath: WIN_NODE }), /cmd\.exe no admite/);
});

test('XML de la tarea: inicio de sesión de este usuario, sin elevar, sin límite de tiempo, escapado', () => {
  const xml = winTaskXml('daemon', { launcherPath: 'C:\\a & b\\daemon.vbs', workingDir: WIN_REPO, user: 'PC&1\\ana' });
  assert.match(xml, /<LogonTrigger>[\s\S]*<UserId>PC&amp;1\\ana<\/UserId>[\s\S]*<\/LogonTrigger>/);
  assert.match(xml, /<LogonType>InteractiveToken<\/LogonType>/);
  assert.match(xml, /<RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(xml, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/);
  assert.match(xml, /<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
  assert.match(xml, /<Arguments>\/\/B \/\/Nologo &quot;C:\\a &amp; b\\daemon\.vbs&quot;<\/Arguments>/);
  assert.match(xml, /<WorkingDirectory>C:\\Users\\Ana Pérez\\mis proyectos &amp; co\\claude-light<\/WorkingDirectory>/);
  assert.doesNotMatch(xml, /& /);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-16"\?>/);
});

test('winUser arma DOMINIO\\usuario y falla sin USERNAME', () => {
  assert.equal(winUser({ USERNAME: 'ana', USERDOMAIN: 'PC' }), 'PC\\ana');
  assert.equal(winUser({ USERNAME: 'ana' }), 'ana');
  assert.throws(() => winUser({}), /USERNAME/);
});

test('Windows usa /XML (sin /TR ni su límite de 261 caracteres) y archivos UTF-16 con BOM', () => {
  const longRepo = `C:\\Users\\Ana Pérez\\${'carpeta con nombre largo\\'.repeat(8)}claude-light`;
  const steps = buildInstallPlan({ platform: 'win32', widget: 'electron', method: 'task', repoDir: longRepo, nodePath: WIN_NODE, home: 'C:\\Users\\Ana Pérez', env: WIN_ENV });
  const creates = steps.filter((s) => s.kind === 'run' && s.args[0] === '/Create');
  assert.equal(creates.length, 2);
  for (const c of creates) {
    assert.ok(c.args.includes('/XML'));
    assert.ok(!c.args.includes('/TR'));
    assert.ok(!c.args.includes('/SC'));
  }
  for (const w of steps.filter((s) => s.kind === 'write')) {
    assert.equal(w.encoding, 'utf16le');
    assert.ok(w.content.startsWith('\ufeff'));
  }
});

test('método startup: lanzador en la carpeta Inicio del usuario', () => {
  const steps = buildInstallPlan({ platform: 'win32', widget: 'none', method: 'startup', repoDir: WIN_REPO, nodePath: WIN_NODE, home: 'C:\\Users\\Ana Pérez', env: WIN_ENV });
  const writes = steps.filter((s) => s.kind === 'write').map((s) => s.path);
  assert.deepEqual(writes, ['C:\\Users\\Ana Pérez\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\claude-light-daemon.vbs']);
  assert.ok(!steps.some((s) => s.kind === 'run' && s.args[0] === '/Create'));
});

test('describePlan muestra archivos con su contenido y los comandos', () => {
  const steps = buildInstallPlan({ platform: 'darwin', widget: 'none', repoDir: MAC_REPO, nodePath: MAC_NODE, home: '/Users/ana', uid: 501 });
  const text = describePlan(steps).join('\n');
  assert.match(text, /escribir +\/Users\/ana\/Library\/LaunchAgents\/local\.claude-light\.daemon\.plist/);
  assert.match(text, /│ +<string>local\.claude-light\.daemon<\/string>/);
  assert.match(text, /launchctl bootstrap gui\/501 \/Users\/ana\/Library\/LaunchAgents\/local\.claude-light\.daemon\.plist/);
  assert.match(text, /si falla: +launchctl load -w/);
});

test('sistemas no soportados', () => {
  assert.throws(() => buildInstallPlan({ platform: 'linux', repoDir: '/r', home: '/h' }), /solo está hecho para macOS y Windows/);
  assert.throws(() => buildUninstallPlan({ platform: 'linux', repoDir: '/r', home: '/h' }), /solo está hecho para macOS y Windows/);
});

test('los nombres de los archivos del plan no dependen del sistema donde corren los tests', () => {
  const steps = buildUninstallPlan({ platform: 'win32', repoDir: WIN_REPO, home: 'C:\\Users\\Ana Pérez', env: {} });
  for (const s of steps.filter((x) => x.kind === 'remove')) assert.ok(s.path.startsWith('C:\\Users\\Ana Pérez\\AppData\\'), s.path);
});

// ---------------------------------------------------------------------------
// Cierre del daemon y el widget al desinstalar en Windows

const ANA_REPO = 'C:\\Users\\ana\\claude-light';
const proc = (ProcessId, Name, CommandLine) => ({ ProcessId, Name, CommandLine });
const pids = (list, repo = ANA_REPO) => processesToStop(list, repo).map((t) => t.pid);

test('processesToStop agarra el daemon y el widget de este repo, con cualquier forma de ruta', () => {
  const list = [
    proc(11, 'node.exe', `"C:\\Program Files\\nodejs\\node.exe" "${ANA_REPO}\\daemon\\index.js" --log-file "${ANA_REPO}\\logs\\daemon.log"`),
    proc(12, 'node.exe', 'node c:/users/ana/claude-light/daemon/index.js'),
    proc(13, 'Node.exe', 'node.exe C:\\USERS\\ANA\\CLAUDE-LIGHT\\DAEMON\\INDEX.JS --dry-run'),
    proc(21, 'electron.exe', `"${ANA_REPO}\\widget-electron\\node_modules\\electron\\dist\\electron.exe" "${ANA_REPO}\\widget-electron"`),
    // npm run widget: electron .
    proc(22, 'electron.exe', 'c:/Users/ana/claude-light/widget-electron/node_modules/electron/dist/electron.exe .'),
  ];
  assert.deepEqual(processesToStop(list, ANA_REPO), [
    { component: 'daemon', pid: 11, name: 'node.exe' },
    { component: 'daemon', pid: 12, name: 'node.exe' },
    { component: 'daemon', pid: 13, name: 'Node.exe' },
    { component: 'widget', pid: 21, name: 'electron.exe' },
    { component: 'widget', pid: 22, name: 'electron.exe' },
  ]);
  assert.deepEqual(pids(list, `${ANA_REPO}\\`), [11, 12, 13, 21, 22], 'la ruta del repo con barra final');
  assert.deepEqual(pids(list, 'c:/users/ana/claude-light'), [11, 12, 13, 21, 22], 'la ruta del repo con barras normales');
});

test('processesToStop no agarra otros repos, otros node ni otros procesos del mismo repo', () => {
  const other = 'C:\\Users\\ana\\claude-light-otro';
  const list = [
    proc(1, 'node.exe', `"C:\\Program Files\\nodejs\\node.exe" "${other}\\daemon\\index.js" --log-file "${other}\\logs\\daemon.log"`),
    proc(2, 'electron.exe', `"${other}\\widget-electron\\node_modules\\electron\\dist\\electron.exe" "${other}\\widget-electron"`),
    proc(3, 'node.exe', 'C:\\Users\\ana\\claude-light2\\daemon\\index.js'),
    proc(4, 'node.exe', 'D:\\Users\\ana\\claude-light\\daemon\\index.js'),
    proc(5, 'node.exe', 'node C:\\Users\\ana\\otra-app\\server.js'),
    proc(6, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js" run uninstall-autostart'),
    proc(7, 'node.exe', `node "${ANA_REPO}\\installer\\install-hooks.js"`),
    proc(8, 'node.exe', `node "${ANA_REPO}\\installer\\uninstall-autostart.js"`),
    proc(9, 'node.exe', `node "${ANA_REPO}\\daemon\\test\\server.test.js"`),
    proc(10, 'node.exe', `node "${ANA_REPO}\\daemon\\index.js.bak"`),
    // npm run widget: el node que corre el cli.js de Electron, y npm instalando en widget-electron
    proc(14, 'node.exe', `node "${ANA_REPO}\\widget-electron\\node_modules\\electron\\cli.js" .`),
    proc(15, 'node.exe', `node npm-cli.js --prefix "${ANA_REPO}\\widget-electron" install`),
    // nombre cruzado: electron con el daemon, node con el widget
    proc(16, 'electron.exe', `electron.exe "${ANA_REPO}\\daemon\\index.js"`),
    // subprocesos de Electron: se cierran con el principal
    proc(17, 'electron.exe', `"${ANA_REPO}\\widget-electron\\node_modules\\electron\\dist\\electron.exe" --type=renderer --user-data-dir="C:\\x"`),
    proc(18, 'electron.exe', '"C:\\Program Files\\Otra App\\electron.exe" C:\\Users\\ana\\claude-light-widget-electron'),
    // un node relativo del mismo repo (npm start) no lleva la ruta del repo
    proc(19, 'node.exe', 'node daemon/index.js'),
    proc(20, 'node.exe', null),
    proc(23, 'node.exe', ''),
    proc(undefined, 'node.exe', `node "${ANA_REPO}\\daemon\\index.js"`),
    proc(24, 'cmd.exe', `cmd.exe /d /s /c ""node.exe" "${ANA_REPO}\\daemon\\index.js" >> "${ANA_REPO}\\logs\\daemon-salida.log" 2>&1"`),
    proc(25, 'wscript.exe', 'wscript.exe //B //Nologo "C:\\Users\\ana\\AppData\\Local\\claude-light\\autostart\\daemon.vbs"'),
  ];
  assert.deepEqual(pids(list), []);
  assert.deepEqual(pids(list, other), [1, 2], 'y los del otro repo sí, con su ruta');
});

test('processesToStop compara la ruta como texto: espacios, apóstrofes, corchetes y asteriscos no son comodines', () => {
  const repo = "C:\\Users\\Ana Pérez\\mis proyectos [v2]\\l'luz * 2\\claude-light";
  const daemon = proc(1, 'node.exe', `"C:\\Program Files\\nodejs\\node.exe" "${repo}\\daemon\\index.js"`);
  const lookalike = proc(2, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\Ana Pérez\\mis proyectos v\\l\'luz x 2\\claude-light\\daemon\\index.js"');
  assert.deepEqual(pids([daemon, lookalike], repo), [1]);
  assert.deepEqual(pids([daemon], 'C:\\Users\\Ana Pérez\\mis proyectos [v2]\\l\'luz ? 2\\claude-light'), []);
});

test('parseProcessList lee el JSON en base64 (lista, un solo objeto, vacío, con BOM)', () => {
  const b64 = (v) => Buffer.from(v, 'utf8').toString('base64');
  const one = { ProcessId: 7, Name: 'node.exe', CommandLine: 'C:\\Users\\José\\x.js' };
  assert.deepEqual(parseProcessList(`${b64(JSON.stringify([one]))}\r\n`), [one]);
  assert.deepEqual(parseProcessList(b64(JSON.stringify(one))), [one]);
  assert.deepEqual(parseProcessList(b64('[]')), []);
  assert.deepEqual(parseProcessList(b64('null')), []);
  assert.deepEqual(parseProcessList(''), []);
  assert.deepEqual(parseProcessList(b64(`\uFEFF${JSON.stringify([one])}`)), [one]);
  assert.throws(() => parseProcessList(b64('no es json')));
});

test('comandos de PowerShell: sin shell, un solo argumento sin comillas dobles y solo PIDs numéricos', () => {
  assert.ok(!LIST_PROCESSES_SCRIPT.includes('"'), 'pasa intacto como un argumento');
  assert.match(LIST_PROCESSES_SCRIPT, /Get-CimInstance -ClassName Win32_Process/);
  assert.match(LIST_PROCESSES_SCRIPT, /ToBase64String/);
  assert.deepEqual(stopProcessesCommand([11, 21]), {
    cmd: POWERSHELL,
    args: ['-NoProfile', '-NonInteractive', '-Command', 'Stop-Process -Force -Id 11,21'],
  });
  for (const bad of [0, -1, 1.5, NaN, '12; Remove-Item x']) assert.throws(() => stopProcessesCommand([bad]), /PID inválido/);
});

const WIN_PLAN = { platform: 'win32', repoDir: WIN_REPO, nodePath: WIN_NODE, home: 'C:\\Users\\Ana Pérez', env: WIN_ENV };

test('desinstalar en Windows: cierra después de schtasks /End, primero el lanzador, y antes de borrar los .vbs de los dos métodos', () => {
  const steps = buildUninstallPlan(WIN_PLAN);
  const stops = steps.filter((s) => s.kind === 'stop');
  assert.deepEqual(stops.map((s) => s.component), ['daemon', 'widget']);
  const at = (verb) => steps.map((s, i) => [s, i]).filter(([s]) => s.kind === 'run' && s.args[0] === verb).map(([, i]) => i);
  const vbs = steps.filter((s) => s.kind === 'remove' && s.path.endsWith('.vbs'));
  assert.equal(vbs.length, 4);
  assert.equal(at('/End').length, 2);
  for (const s of stops) {
    const stop = steps.indexOf(s);
    const own = `C:\\Users\\Ana Pérez\\AppData\\Local\\claude-light\\autostart\\${s.component}.vbs`;
    assert.equal(s.repoDir, WIN_REPO);
    assert.deepEqual(s.list, { cmd: POWERSHELL, args: ['-NoProfile', '-NonInteractive', '-Command', LIST_PROCESSES_SCRIPT] });
    assert.ok(s.launcher.endsWith(`\\Startup\\claude-light-${s.component}.vbs`), 'el de la tarea lo corta /End');
    assert.deepEqual(steps.slice(stop + 1, stop + 3), [{ kind: 'remove', path: own }, { kind: 'remove', path: s.launcher }]);
    for (const i of at('/End')) assert.ok(i < stop, 'schtasks /End va antes');
    assert.equal(s.onlyIf, undefined, 'también cierra lo abierto a mano, sin nada instalado');
  }
  for (const i of at('/Delete')) assert.ok(i > steps.indexOf(vbs.at(-1)), 'los .vbs se borran antes de schtasks /Delete');
});

test('sin --restart, instalar solo cierra lo del otro método (y solo si está), y en macOS nunca', () => {
  const own = 'C:\\Users\\Ana Pérez\\AppData\\Local\\claude-light\\autostart';
  const startup = 'C:\\Users\\Ana Pérez\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup';
  for (const method of ['task', 'startup']) {
    for (const widget of ['none', 'electron']) {
      const stops = buildInstallPlan({ ...WIN_PLAN, method, widget }).filter((s) => s.kind === 'stop');
      const wanted = widget === 'electron' ? ['daemon', 'widget'] : ['daemon'];
      assert.deepEqual(stops.map((s) => s.component), ['daemon', 'widget'], `install ${method} ${widget}`);
      for (const s of stops.filter((x) => wanted.includes(x.component))) {
        const other = method === 'task' ? `${startup}\\claude-light-${s.component}.vbs` : `${own}\\${s.component}.vbs`;
        assert.deepEqual(s.onlyIf, { exists: other }, `install ${method} ${widget}: solo si estaba el otro método`);
      }
    }
  }
  const mac = { platform: 'darwin', repoDir: MAC_REPO, nodePath: MAC_NODE, home: '/Users/ana', uid: 501 };
  assert.ok(!buildInstallPlan({ ...mac, widget: 'electron' }).some((s) => s.kind === 'stop'));
  assert.ok(!buildUninstallPlan(mac).some((s) => s.kind === 'stop'));
});

test('describePlan muestra el cierre: qué busca, cuáles cierra y con qué', () => {
  const text = describePlan(buildUninstallPlan(WIN_PLAN)).join('\n');
  assert.match(text, /^cerrar +el lanzador del daemon y después el daemon de este repo, si están corriendo +# antes de borrar los \.vbs/m);
  assert.ok(text.includes(`node.exe con ${WIN_REPO}\\daemon\\index.js en su línea`));
  assert.ok(text.includes(`electron.exe con ${WIN_REPO}\\widget-electron en su línea`));
  assert.match(text, /buscar: +powershell\.exe -NoProfile -NonInteractive -Command "\$ErrorActionPreference/);
  assert.match(text, /cerrar con: +powershell\.exe -NoProfile -NonInteractive -Command "Stop-Process -Force -Id <PID>,…"/);
  assert.ok(text.indexOf('cerrar ') < text.indexOf('daemon.vbs (si existe)'));
});

// ---------------------------------------------------------------------------
// Método startup: no lanzar un segundo lanzador si ya corre

const ANA_STARTUP = 'C:\\Users\\ana\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup';
const ANA_VBS = `${ANA_STARTUP}\\claude-light-daemon.vbs`;
const launcherPids = (list, vbs = ANA_VBS) => runningLaunchers(list, vbs).map((t) => t.pid);

test('runningLaunchers agarra el wscript con la ruta completa del .vbs, con cualquier mayúscula y barra', () => {
  const list = [
    proc(1, 'wscript.exe', `"C:\\WINDOWS\\System32\\WScript.exe" "${ANA_VBS}"`),
    proc(2, 'WScript.exe', `wscript.exe //B //Nologo "${ANA_VBS.toUpperCase()}"`),
    proc(3, 'wscript.exe', `wscript.exe //B //Nologo "${ANA_VBS.replaceAll('\\', '/').toLowerCase()}"`),
    proc(4, 'wscript.exe', `wscript.exe //B //Nologo '${ANA_VBS}' extra`),
    proc(5, 'cscript.exe', `cscript.exe //Nologo "${ANA_VBS}"`),
  ];
  assert.deepEqual(runningLaunchers(list, ANA_VBS), [
    { pid: 1, name: 'wscript.exe' },
    { pid: 2, name: 'WScript.exe' },
    { pid: 3, name: 'wscript.exe' },
    { pid: 4, name: 'wscript.exe' },
    { pid: 5, name: 'cscript.exe' },
  ]);
  assert.deepEqual(launcherPids(list, ANA_VBS.replaceAll('\\', '/').toUpperCase()), [1, 2, 3, 4, 5], 'la ruta buscada también se normaliza');
  // sin comillas (una ruta sin espacios) y como último argumento
  assert.deepEqual(launcherPids([proc(6, 'wscript.exe', 'wscript.exe C:\\x\\Startup\\claude-light-daemon.vbs')], 'C:\\x\\Startup\\claude-light-daemon.vbs'), [6]);
});

test('runningLaunchers no agarra otros usuarios, rutas parecidas, el otro componente ni otros programas', () => {
  const list = [
    proc(1, 'wscript.exe', `wscript.exe "${ANA_VBS.replace('\\ana\\', '\\otra\\')}"`),
    proc(2, 'wscript.exe', `wscript.exe "${ANA_VBS.replace('\\Startup\\', '\\Startup2\\')}"`),
    proc(3, 'wscript.exe', `wscript.exe "${ANA_VBS}.bak"`),
    proc(4, 'wscript.exe', `wscript.exe "${ANA_STARTUP}\\claude-light-widget.vbs"`),
    proc(5, 'wscript.exe', `wscript.exe "${ANA_STARTUP}\\Hermes_Gateway.vbs"`),
    proc(6, 'wscript.exe', `wscript.exe "${ANA_STARTUP}\\viejo-claude-light-daemon.vbs"`),
    // la ruta buscada como sufijo de otra más larga
    proc(7, 'wscript.exe', `wscript.exe "D:\\copia${ANA_VBS}"`),
    proc(8, 'wscript.exe', `wscript.exe "${ANA_VBS}\\otra.vbs"`),
    // el lanzador del método tarea es otro archivo
    proc(9, 'wscript.exe', 'wscript.exe //B //Nologo "C:\\Users\\ana\\AppData\\Local\\claude-light\\autostart\\daemon.vbs"'),
    // otros programas con el .vbs en su línea de comandos
    proc(10, 'notepad.exe', `notepad.exe "${ANA_VBS}"`),
    proc(11, 'Code.exe', `"C:\\Users\\ana\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe" "${ANA_VBS}"`),
    proc(12, 'wscript.exe.bak', `wscript.exe "${ANA_VBS}"`),
    proc(13, 'node.exe', `node "${ANA_VBS}"`),
    // datos rotos
    proc(14, 'wscript.exe', null),
    proc(15, 'wscript.exe', ''),
    proc(undefined, 'wscript.exe', `wscript.exe "${ANA_VBS}"`),
    proc(0, 'wscript.exe', `wscript.exe "${ANA_VBS}"`),
    proc(16, undefined, `wscript.exe "${ANA_VBS}"`),
  ];
  assert.deepEqual(launcherPids(list), []);
  assert.deepEqual(launcherPids(list, ''), [], 'sin ruta no agarra nada');
  assert.deepEqual(launcherPids(list, `${ANA_STARTUP}\\claude-light-widget.vbs`), [4], 'el del widget, con su ruta');
});

test('instalar con el método startup mira si el lanzador ya corre antes de lanzarlo', () => {
  const steps = buildInstallPlan({ ...WIN_PLAN, method: 'startup', widget: 'electron' });
  const spawns = steps.filter((s) => s.kind === 'spawn');
  assert.equal(spawns.length, 2);
  const startup = 'C:\\Users\\Ana Pérez\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup';
  for (const [s, c] of spawns.map((s, i) => [s, ['daemon', 'widget'][i]])) {
    const vbs = `${startup}\\claude-light-${c}.vbs`;
    assert.deepEqual(s.args, ['//B', '//Nologo', vbs]);
    assert.deepEqual(s.unlessRunning, {
      component: c,
      launcher: vbs,
      list: { cmd: POWERSHELL, args: ['-NoProfile', '-NonInteractive', '-Command', LIST_PROCESSES_SCRIPT] },
    });
    const write = steps.findIndex((x) => x.kind === 'write' && x.path === vbs);
    assert.ok(write !== -1 && write < steps.indexOf(s), 'el .vbs nuevo se escribe antes, se lance o no');
  }
  assert.ok(!buildInstallPlan({ ...WIN_PLAN, method: 'task', widget: 'electron' }).some((s) => s.kind === 'spawn'));
});

test('la lista de procesos incluye los hosts de VBScript y describePlan muestra el chequeo antes de lanzar', () => {
  assert.match(LIST_PROCESSES_SCRIPT, /'wscript\.exe', 'cscript\.exe'/);
  const lines = describePlan(buildInstallPlan({ ...WIN_PLAN, method: 'startup', widget: 'none' }));
  const check = lines.findIndex((l) => /^comprobar +si ya corre el lanzador del daemon +# si ya corre, no se lanza otro \(lo nuevo vale desde el próximo inicio de sesión\); si no se puede ver, se lanza igual$/.test(l));
  const launch = lines.findIndex((l) => l.startsWith('lanzar '));
  assert.ok(check !== -1 && check < launch, lines.join('\n'));
  assert.match(lines[check + 1], /^ +buscar: +powershell\.exe -NoProfile -NonInteractive -Command "\$ErrorActionPreference/);
  assert.match(lines[check + 2], /^ +cuáles: +wscript\.exe o cscript\.exe con C:\\Users\\Ana Pérez\\.*\\Startup\\claude-light-daemon\.vbs en su línea de comandos$/);
  assert.match(lines[launch], /# lo arranca ahora; si no corría ya$/);
});

// Con PowerShell de verdad (solo Windows): un node que imita al daemon desde un
// repo temporal con espacios, apóstrofe y corchetes. Solo cierra ese proceso.
test('Windows real: la lista de PowerShell encuentra el daemon de un repo de prueba y lo cierra', { skip: process.platform === 'win32' ? false : 'solo Windows', timeout: 60_000 }, async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'claude-light-stop-'));
  const repo = path.join(root, "mis proyectos [v2] l'luz", 'claude-light');
  mkdirSync(path.join(repo, 'daemon'), { recursive: true });
  writeFileSync(path.join(repo, 'daemon', 'index.js'), 'setInterval(() => {}, 1000);\n');
  const child = spawn(process.execPath, [path.join(repo, 'daemon', 'index.js')], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try {
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    const listed = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', LIST_PROCESSES_SCRIPT], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    assert.equal(listed.status, 0, listed.stderr);
    const all = parseProcessList(listed.stdout);
    assert.ok(all.some((p) => p.ProcessId === process.pid), 'el propio proceso de los tests aparece en la lista');
    assert.deepEqual(processesToStop(all, repo), [{ component: 'daemon', pid: child.pid, name: 'node.exe' }]);

    const kill = stopProcessesCommand([child.pid]);
    const stopped = spawnSync(kill.cmd, kill.args, { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    assert.equal(stopped.status, 0, stopped.stderr);
    await exited;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    rmSync(root, { recursive: true, force: true });
  }
});

// Con PowerShell de verdad (solo Windows): un wscript que corre un .vbs de prueba
// desde una carpeta con espacios, apóstrofe y corchetes.
test('Windows real: la lista de PowerShell encuentra el wscript que corre un .vbs', { skip: process.platform === 'win32' ? false : 'solo Windows', timeout: 60_000 }, async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'claude-light-launcher-'));
  const dir = path.join(root, "Start Menu [v2] l'luz", 'Startup');
  mkdirSync(dir, { recursive: true });
  const vbs = path.join(dir, 'claude-light-daemon.vbs');
  writeFileSync(vbs, 'WScript.Sleep 60000\r\n');
  const child = spawn('wscript.exe', ['//B', '//Nologo', vbs], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try {
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    const listed = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', LIST_PROCESSES_SCRIPT], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    assert.equal(listed.status, 0, listed.stderr);
    const all = parseProcessList(listed.stdout);
    assert.deepEqual(runningLaunchers(all, vbs).map((p) => p.pid), [child.pid]);
    assert.deepEqual(runningLaunchers(all, path.join(dir, 'claude-light-widget.vbs')), []);
    assert.deepEqual(processesToStop(all, root), [], 'processesToStop no toca los wscript');
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill();
      await exited;
    }
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// --restart y cambio de método: cerrar antes de lanzar

const ANA_PLAN = { platform: 'win32', repoDir: 'C:\\Users\\ana\\claude-light', nodePath: WIN_NODE, home: 'C:\\Users\\ana', env: { USERNAME: 'ana', USERDOMAIN: 'PC' } };
const ANA_OWN = 'C:\\Users\\ana\\AppData\\Local\\claude-light\\autostart';
const vbsOf = (c) => `${ANA_STARTUP}\\claude-light-${c}.vbs`;
const kinds = (steps, c) =>
  steps
    .filter((s) => s.component === c || s.unlessRunning?.component === c || (s.kind === 'run' && s.args.includes(`claude-light-${c}`)))
    .map((s) => (s.kind === 'run' ? `run ${s.args[0]}` : s.kind === 'stop' ? `stop${s.launcher ? '+lanzador' : ''}${s.onlyIf ? '?' : ''}` : s.kind));

test('--restart con el método startup: cierra el lanzador y el programa de cada componente justo antes de lanzarlo', () => {
  const steps = buildInstallPlan({ ...ANA_PLAN, method: 'startup', widget: 'electron', restart: true });
  for (const c of ['daemon', 'widget']) {
    const stop = steps.findIndex((s) => s.kind === 'stop' && s.component === c && !s.onlyIf);
    const spawn = steps.findIndex((s) => s.kind === 'spawn' && s.unlessRunning.component === c);
    const write = steps.findIndex((s) => s.kind === 'write' && s.path === vbsOf(c));
    assert.ok(write < stop && stop === spawn - 1, `${c}: escribir, cerrar y enseguida lanzar`);
    assert.deepEqual(steps[stop], {
      kind: 'stop',
      repoDir: ANA_PLAN.repoDir,
      list: { cmd: POWERSHELL, args: ['-NoProfile', '-NonInteractive', '-Command', LIST_PROCESSES_SCRIPT] },
      component: c,
      launcher: vbsOf(c),
      why: 'con --restart: primero el lanzador, para que no relance el programa',
    });
    assert.ok(steps[spawn].unlessRunning, 'el chequeo de 0.4.0 sigue: si el lanzador no se pudo cerrar, no se lanza otro');
  }
  const noRestart = buildInstallPlan({ ...ANA_PLAN, method: 'startup', widget: 'electron' });
  assert.ok(!noRestart.some((s) => s.kind === 'stop' && !s.onlyIf), 'sin --restart no cierra lo que corre');
});

test('--restart con el método tarea: /Create, /End, cerrar el programa y /Run', () => {
  const steps = buildInstallPlan({ ...ANA_PLAN, method: 'task', widget: 'electron', restart: true });
  for (const c of ['daemon', 'widget']) {
    assert.deepEqual(kinds(steps, c), ['stop+lanzador?', 'run /Create', 'run /End', 'stop+lanzador', 'run /Run'], c);
    const stop = steps.find((s) => s.kind === 'stop' && s.component === c && !s.onlyIf);
    assert.equal(stop.launcher, `${ANA_OWN}\\${c}.vbs`, 'si schtasks /End no cortó el lanzador, no cierra el programa sin cerrarlo antes');
    const end = steps.find((s) => s.kind === 'run' && s.args[0] === '/End' && s.args.includes(`claude-light-${c}`));
    assert.ok(end.ignoreFailure, '/End falla si la tarea no corría');
    assert.equal(end.cuts.launcher, stop.launcher);
  }
  assert.deepEqual(kinds(buildInstallPlan({ ...ANA_PLAN, method: 'task', widget: 'electron' }), 'daemon'), ['stop+lanzador?', 'run /Create', 'run /Run']);
});

test('pasar de tarea a startup: corta la tarea, cierra su programa y la borra antes de lanzar el de Inicio', () => {
  for (const restart of [false, true]) {
    const steps = buildInstallPlan({ ...ANA_PLAN, method: 'startup', widget: 'electron', restart });
    for (const c of ['daemon', 'widget']) {
      const at = (pred) => steps.findIndex(pred);
      const end = at((s) => s.kind === 'run' && s.args[0] === '/End' && s.args.includes(`claude-light-${c}`));
      const stopOld = at((s) => s.kind === 'stop' && s.component === c && s.onlyIf);
      const del = at((s) => s.kind === 'run' && s.args[0] === '/Delete' && s.args.includes(`claude-light-${c}`));
      const removeOld = at((s) => s.kind === 'remove' && s.path === `${ANA_OWN}\\${c}.vbs`);
      const spawn = at((s) => s.kind === 'spawn' && s.unlessRunning.component === c);
      assert.ok(end < stopOld && stopOld < del && del < removeOld && removeOld < spawn, `${c}, restart ${restart}`);
      assert.deepEqual(steps[stopOld].onlyIf, { exists: `${ANA_OWN}\\${c}.vbs` });
      assert.equal(steps[stopOld].launcher, undefined);
    }
  }
});

test('pasar de startup a tarea: cierra el lanzador de Inicio y su programa, y borra el .vbs antes de /Run', () => {
  for (const restart of [false, true]) {
    const steps = buildInstallPlan({ ...ANA_PLAN, method: 'task', widget: 'electron', restart });
    for (const c of ['daemon', 'widget']) {
      const at = (pred) => steps.findIndex(pred);
      const stopOld = at((s) => s.kind === 'stop' && s.component === c && s.onlyIf);
      const removeOld = at((s) => s.kind === 'remove' && s.path === vbsOf(c));
      const create = at((s) => s.kind === 'run' && s.args[0] === '/Create' && s.args.includes(`claude-light-${c}`));
      const run = at((s) => s.kind === 'run' && s.args[0] === '/Run' && s.args.includes(`claude-light-${c}`));
      assert.ok(stopOld < removeOld && removeOld < create && create < run, `${c}, restart ${restart}`);
      assert.equal(steps[stopOld].launcher, vbsOf(c), 'primero su wscript, que nadie más corta');
      assert.deepEqual(steps[stopOld].onlyIf, { exists: vbsOf(c) });
    }
  }
});

test('un componente que deja de pedirse se cierra al instalar solo si estaba instalado, antes de borrar sus .vbs', () => {
  for (const method of ['task', 'startup']) {
    const steps = buildInstallPlan({ ...ANA_PLAN, method, widget: 'none' });
    const stops = steps.filter((s) => s.kind === 'stop' && s.component === 'widget');
    assert.equal(stops.length, 1, method);
    const [own, startup] = [`${ANA_OWN}\\widget.vbs`, vbsOf('widget')];
    assert.deepEqual(stops[0].onlyIf, { anyExists: [own, startup] });
    assert.equal(stops[0].launcher, startup);
    const stop = steps.indexOf(stops[0]);
    const end = steps.findIndex((s) => s.kind === 'run' && s.args[0] === '/End' && s.args.includes('claude-light-widget'));
    assert.ok(end !== -1 && end < stop, 'schtasks /End va antes');
    for (const vbs of [own, startup]) assert.ok(stop < steps.findIndex((s) => s.kind === 'remove' && s.path === vbs), vbs);
  }
});

test('describePlan muestra con --restart el cierre (lanzador primero) antes de lanzar', () => {
  const startup = describePlan(buildInstallPlan({ ...ANA_PLAN, method: 'startup', widget: 'none', restart: true }));
  const close = startup.findIndex((l) => /^cerrar +el lanzador del daemon y después el daemon de este repo, si están corriendo +# con --restart: primero el lanzador/.test(l));
  const launch = startup.findIndex((l) => l.startsWith('lanzar '));
  assert.ok(close !== -1 && close < launch, startup.join('\n'));
  assert.match(startup[close + 2], /^ +primero: +wscript\.exe o cscript\.exe con C:\\Users\\ana\\.*\\Startup\\claude-light-daemon\.vbs en su línea de comandos$/);
  assert.match(startup[close + 3], /^ +después: +node\.exe con C:\\Users\\ana\\claude-light\\daemon\\index\.js en su línea de comandos$/);
  assert.match(startup[close + 4], /^ +cerrar con: +powershell\.exe .*Stop-Process -Force -Id <PID>,…"$/);

  const task = describePlan(buildInstallPlan({ ...ANA_PLAN, method: 'task', widget: 'none', restart: true }));
  const end = task.findIndex((l) => /^ejecutar +schtasks \/End \/TN claude-light-daemon +# con --restart/.test(l));
  const stop = task.findIndex((l) => /^cerrar +el lanzador del daemon y después el daemon de este repo, si están corriendo +# con --restart/.test(l));
  const run = task.findIndex((l) => /^ejecutar +schtasks \/Run /.test(l));
  assert.ok(end !== -1 && end < stop && stop < run, task.join('\n'));
  assert.match(task.find((l) => /^cerrar +el lanzador del daemon/.test(l)), /\(solo si existe C:\\Users\\ana\\.*\\Startup\\claude-light-daemon\.vbs\) +# deja el método startup/);
});
