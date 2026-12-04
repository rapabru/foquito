import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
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
