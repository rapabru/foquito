// Lógica pura del autoarranque: arma el plan (archivos a escribir, comandos a
// correr, archivos a borrar) para macOS (launchd) y Windows (tarea programada o
// carpeta Inicio). No toca el sistema: install-autostart y uninstall-autostart
// ejecutan el plan con una capa de efectos que en los tests se reemplaza.
//
// Pasos del plan:
//   { kind: 'mkdir', path }
//   { kind: 'write', path, content, encoding: 'utf8' | 'utf16le', mode? }
//   { kind: 'remove', path, drops? }         borra si existe
//   { kind: 'rmdir', path }                  borra la carpeta solo si quedó vacía
//   { kind: 'run', cmd, args, why?, onlyIf?, unlessRunning?, cuts?, drops?, ignoreFailure?, quiet?, retries?, fallback?, hint? }
//     quiet: si falla y se ignora, no lo informa (fallas esperables, como descargar
//     algo que no estaba cargado).
//     cuts: { component, launcher, list }: el comando corta ese lanzador; antes mira si
//     corre, para que el paso 'stop' que sigue pueda decir que se cerró.
//     drops (también en 'remove'; solo Windows): componente que estaba instalado y no se
//     pidió. Si el paso borró algo, el resumen dice que se quitó.
//   { kind: 'spawn', cmd, args, why?, unlessRunning? }   proceso suelto, sin esperar
//     unlessRunning (en 'spawn' y en el schtasks /Run; solo Windows):
//     { component, launcher, list: { cmd, args }, recheck? }: no lo lanza si `list` muestra
//     un wscript o cscript con ese .vbs (ver runningLaunchers()); si no se puede saber,
//     avisa y lo lanza igual. recheck: se acaba de cortar ese lanzador, así que antes de
//     darlo por vivo espera y vuelve a mirar.
//   { kind: 'stop', repoDir, list: { cmd, args }, component, launcher?, vbsRemoved?, why?, onlyIf? }
//     cierra el `component` ('daemon' o 'widget') de repoDir si está corriendo (solo
//     Windows): `list` enumera los procesos y processesToStop() elige cuáles; si algo
//     falla, avisa y sigue. Los que Windows muestra sin línea de comandos no se cierran:
//     se avisan una vez, al final (ver hiddenProcesses()).
//     launcher: antes cierra los wscript o cscript que corren ese .vbs (ver
//     runningLaunchers()); si no puede, deja el programa como estaba.
//     vbsRemoved: el plan borra ese .vbs después de los cierres, así que el lanzador
//     ya no relanzaría nada: aunque no lo pueda cerrar, cierra el programa.
// onlyIf: { exists: <ruta> }, { anyExists: [<ruta>, …] } o { cmd, args } (el paso
// corre solo si sale con 0).

import path from 'node:path';

export const LABELS = Object.freeze({
  daemon: 'local.claude-light.daemon',
  widget: 'local.claude-light.widget',
});

export const TASK_NAMES = Object.freeze({
  daemon: 'claude-light-daemon',
  widget: 'claude-light-widget',
});

export const COMPONENTS = Object.freeze(['daemon', 'widget']);

/** Segundos mínimos entre dos arranques del mismo agente de launchd. */
export const THROTTLE_SECONDS = 30;

const pathFor = (platform) => (platform === 'win32' ? path.win32 : path.posix);

// ---------------------------------------------------------------------------
// Rutas

export function electronBinary(repoDir, platform) {
  const p = pathFor(platform);
  const dist = p.join(repoDir, 'widget-electron', 'node_modules', 'electron', 'dist');
  return platform === 'win32' ? p.join(dist, 'electron.exe') : p.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron');
}

export function macPaths({ home, repoDir }) {
  const p = path.posix;
  const agents = p.join(home, 'Library', 'LaunchAgents');
  return {
    agentsDir: agents,
    logsDir: p.join(repoDir, 'logs'),
    plist: (c) => p.join(agents, `${LABELS[c]}.plist`),
    logs: (c) => componentLogs(c, { repoDir, platform: 'darwin' }),
  };
}

export function winPaths({ home, repoDir, env = {} }) {
  const p = path.win32;
  const localAppData = env.LOCALAPPDATA || p.join(home, 'AppData', 'Local');
  const appData = env.APPDATA || p.join(home, 'AppData', 'Roaming');
  const ownParent = p.join(localAppData, 'claude-light');
  const ownDir = p.join(ownParent, 'autostart');
  const startupDir = p.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  return {
    ownParent,
    ownDir,
    startupDir,
    logsDir: p.join(repoDir, 'logs'),
    launcher: (c) => p.join(ownDir, `${c}.vbs`),
    taskXml: (c) => p.join(ownDir, `${c}-task.xml`),
    startupLauncher: (c) => p.join(startupDir, `${TASK_NAMES[c]}.vbs`),
    logs: (c) => componentLogs(c, { repoDir, platform: 'win32' }),
  };
}

/** Archivo donde launchd o cmd.exe juntan la salida del daemon: solo errores tempranos. */
export const DAEMON_OUTPUT_LOG = 'daemon-salida.log';

/**
 * Logs de un componente: `log` es el que hay que mirar y `output` adónde va la
 * salida estándar. El daemon escribe su propio log con rotación por tamaño
 * (--log-file logs/daemon.log); a su salida solo llega lo que pase antes de que
 * arranque el logger (o si no puede escribir su archivo), así que va aparte, a
 * logs/daemon-salida.log, y no crece. El widget no tiene logger propio: su
 * salida es su log.
 */
export function componentLogs(component, { repoDir, platform }) {
  const p = pathFor(platform);
  const dir = p.join(repoDir, 'logs');
  if (component === 'daemon') return { log: p.join(dir, 'daemon.log'), output: p.join(dir, DAEMON_OUTPUT_LOG) };
  const widget = p.join(dir, 'widget.log');
  return { log: widget, output: widget };
}

/** Programa y argumentos de un componente (el daemon, con su --log-file). */
function programFor(component, { repoDir, nodePath, platform }) {
  const p = pathFor(platform);
  if (component === 'daemon') {
    return [nodePath, p.join(repoDir, 'daemon', 'index.js'), '--log-file', componentLogs(component, { repoDir, platform }).log];
  }
  return [electronBinary(repoDir, platform), p.join(repoDir, 'widget-electron')];
}

// ---------------------------------------------------------------------------
// macOS: plist de launchd

export function xmlEscape(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function plistValue(value, indent) {
  const pad = '  '.repeat(indent);
  if (value === true) return `${pad}<true/>`;
  if (value === false) return `${pad}<false/>`;
  if (typeof value === 'number') return `${pad}<integer>${value}</integer>`;
  if (typeof value === 'string') return `${pad}<string>${xmlEscape(value)}</string>`;
  if (Array.isArray(value)) {
    return [`${pad}<array>`, ...value.map((v) => plistValue(v, indent + 1)), `${pad}</array>`].join('\n');
  }
  const lines = [`${pad}<dict>`];
  for (const [k, v] of Object.entries(value)) {
    lines.push(`${pad}  <key>${xmlEscape(k)}</key>`, plistValue(v, indent + 1));
  }
  lines.push(`${pad}</dict>`);
  return lines.join('\n');
}

/** Serializa un objeto plano (string, número, booleano, arreglo, objeto) como plist XML. */
export function toPlist(obj) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    plistValue(obj, 0),
    '</plist>',
    '',
  ].join('\n');
}

/**
 * Definición del agente de launchd de un componente.
 * - RunAtLoad: arranca al iniciar sesión (y al cargarlo con bootstrap).
 * - KeepAlive { SuccessfulExit: false }: se reinicia solo si muere con error o
 *   por una señal; si sale con 0 (por ejemplo «Salir» en el menú del widget, o
 *   una segunda instancia que cede) no se relanza.
 * - ThrottleInterval: como mucho un arranque cada 30 s, así un error persistente
 *   (puerto ocupado, config.json roto) no se convierte en un bucle.
 * - Logs: ver componentLogs().
 */
export function macAgent(component, { repoDir, nodePath }) {
  const { output } = componentLogs(component, { repoDir, platform: 'darwin' });
  return {
    Label: LABELS[component],
    ProgramArguments: programFor(component, { repoDir, nodePath, platform: 'darwin' }),
    WorkingDirectory: component === 'daemon' ? repoDir : path.posix.join(repoDir, 'widget-electron'),
    RunAtLoad: true,
    KeepAlive: { SuccessfulExit: false },
    ThrottleInterval: THROTTLE_SECONDS,
    StandardOutPath: output,
    StandardErrorPath: output,
    ...(component === 'widget' ? { LimitLoadToSessionType: 'Aqua', ProcessType: 'Interactive' } : {}),
  };
}

// ---------------------------------------------------------------------------
// Windows: lanzador .vbs y tarea programada

/** Caracteres que cmd.exe no deja escapar de forma fiable dentro de una línea /c. */
const CMD_UNSAFE = /[%"\r\n]/;

export function checkWinPath(p, what) {
  if (CMD_UNSAFE.test(p)) {
    throw new Error(`la ruta de ${what} (${p}) tiene un carácter que cmd.exe no admite en el lanzador (% o comillas). Mové el repo a otra carpeta.`);
  }
  return p;
}

const quote = (s) => `"${s}"`;

/** Línea de cmd.exe que corre el programa y suma su salida a su archivo (ver componentLogs). */
export function winCommandLine(component, { repoDir, nodePath }) {
  const { output } = componentLogs(component, { repoDir, platform: 'win32' });
  const program = programFor(component, { repoDir, nodePath, platform: 'win32' });
  for (const part of [...program, output]) checkWinPath(part, component);
  const shown = program.map((a) => (a.startsWith('--') ? a : quote(a)));
  // /d: sin AutoRun; /s /c "…": cmd quita solo las comillas de afuera y deja las internas.
  return `cmd.exe /d /s /c "${shown.join(' ')} >> ${quote(output)} 2>&1"`;
}

const vbsString = (s) => `"${String(s).replaceAll('"', '""')}"`;

/** Una corrida más corta que esto que termina con error cuenta como fallo rápido. */
export const WIN_QUICK_RUN_SECONDS = 60;
/** Fallos rápidos seguidos tras los que el lanzador se rinde (error persistente). */
export const WIN_MAX_QUICK_FAILURES = 5;

/**
 * Lanzador para wscript: corre la línea de cmd con la ventana oculta (0) y
 * espera (True) a que termine. El Programador de tareas no relanza una tarea
 * cuya acción termina con error (RestartOnFailure solo cubre que no logre
 * arrancar), así que el reintento lo hace el propio lanzador, como KeepAlive
 * { SuccessfulExit: false } en launchd:
 * - código 0 (Ctrl+C, «Salir» del widget): termina y no vuelve;
 * - otro código: lo vuelve a lanzar a los THROTTLE_SECONDS;
 * - tras WIN_MAX_QUICK_FAILURES fallos seguidos de menos de WIN_QUICK_RUN_SECONDS
 *   (puerto ocupado, config.json roto) se rinde, para no reintentar para siempre;
 * - si el .vbs ya no existe (se desinstaló), no vuelve a lanzar nada.
 */
export function winLauncher(component, { repoDir, nodePath }) {
  const cwd = component === 'daemon' ? repoDir : path.win32.join(repoDir, 'widget-electron');
  checkWinPath(cwd, component);
  return [
    `' claude-light: arranca el ${component} sin ventana de consola y lo vuelve a lanzar si muere con error.`,
    `' Lo generó install-autostart; se borra con uninstall-autostart.`,
    'Option Explicit',
    'Dim sh, fso, cmd, code, started, quick',
    'Set sh = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    `sh.CurrentDirectory = ${vbsString(cwd)}`,
    `cmd = ${vbsString(winCommandLine(component, { repoDir, nodePath }))}`,
    'quick = 0',
    'Do',
    '  started = Now',
    '  code = sh.Run(cmd, 0, True)',
    '  If code = 0 Then Exit Do',
    `  If DateDiff("s", started, Now) < ${WIN_QUICK_RUN_SECONDS} Then quick = quick + 1 Else quick = 0`,
    `  If quick >= ${WIN_MAX_QUICK_FAILURES} Then Exit Do`,
    `  WScript.Sleep ${THROTTLE_SECONDS * 1000}`,
    '  If Not fso.FileExists(WScript.ScriptFullName) Then Exit Do',
    'Loop',
    'WScript.Quit code',
    '',
  ].join('\r\n');
}

export function wscriptArgs(launcherPath) {
  return ['//B', '//Nologo', launcherPath];
}

export const WSCRIPT = '%SystemRoot%\\System32\\wscript.exe';

/**
 * XML de la tarea programada. El disparador es el inicio de sesión de ESTE
 * usuario (UserId en LogonTrigger) y corre con su sesión y sin elevar
 * (InteractiveToken, LeastPrivilege): un disparador «cualquier usuario», que es
 * lo que crea `schtasks /SC ONLOGON`, pide administrador.
 * ExecutionTimeLimit PT0S: sin límite (por defecto Windows corta a las 72 h).
 */
export function winTaskXml(component, { launcherPath, workingDir, user }) {
  const e = xmlEscape;
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    `    <Description>claude-light: ${component} al iniciar sesión (install-autostart)</Description>`,
    `    <URI>\\${TASK_NAMES[component]}</URI>`,
    '  </RegistrationInfo>',
    '  <Triggers>',
    '    <LogonTrigger>',
    '      <Enabled>true</Enabled>',
    `      <UserId>${e(user)}</UserId>`,
    '    </LogonTrigger>',
    '  </Triggers>',
    '  <Principals>',
    '    <Principal id="Author">',
    `      <UserId>${e(user)}</UserId>`,
    '      <LogonType>InteractiveToken</LogonType>',
    '      <RunLevel>LeastPrivilege</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <AllowHardTerminate>true</AllowHardTerminate>',
    '    <StartWhenAvailable>false</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
    '    <IdleSettings>',
    '      <StopOnIdleEnd>false</StopOnIdleEnd>',
    '      <RestartOnIdle>false</RestartOnIdle>',
    '    </IdleSettings>',
    '    <AllowStartOnDemand>true</AllowStartOnDemand>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <RunOnlyIfIdle>false</RunOnlyIfIdle>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Priority>5</Priority>',
    '    <RestartOnFailure>',
    '      <Interval>PT1M</Interval>',
    '      <Count>3</Count>',
    '    </RestartOnFailure>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    `      <Command>${e(WSCRIPT)}</Command>`,
    `      <Arguments>${e(wscriptArgs(launcherPath).map((a, i) => (i === 2 ? quote(a) : a)).join(' '))}</Arguments>`,
    `      <WorkingDirectory>${e(workingDir)}</WorkingDirectory>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  ].join('\r\n');
}

/** Usuario para la tarea: DOMINIO\usuario, como lo espera el Programador de tareas. */
export function winUser(env = {}) {
  if (!env.USERNAME) throw new Error('no se pudo saber el usuario de Windows (falta la variable USERNAME)');
  return env.USERDOMAIN ? `${env.USERDOMAIN}\\${env.USERNAME}` : env.USERNAME;
}

// ---------------------------------------------------------------------------
// Planes

const BOM = '﻿';

function macInstall({ components, repoDir, nodePath, home, uid }) {
  const paths = macPaths({ home, repoDir });
  const domain = `gui/${uid}`;
  const steps = [
    { kind: 'mkdir', path: paths.logsDir },
    { kind: 'mkdir', path: paths.agentsDir },
  ];
  for (const c of COMPONENTS) {
    const plist = paths.plist(c);
    const bootout = {
      kind: 'run',
      cmd: 'launchctl',
      args: ['bootout', `${domain}/${LABELS[c]}`],
      why: 'descarga la versión anterior, si estaba cargada',
      ignoreFailure: true,
      quiet: true,
    };
    if (components.includes(c)) {
      steps.push(
        bootout,
        { kind: 'write', path: plist, content: toPlist(macAgent(c, { repoDir, nodePath })), encoding: 'utf8', mode: 0o644 },
        {
          kind: 'run',
          cmd: 'launchctl',
          args: ['bootstrap', domain, plist],
          why: 'lo carga y lo arranca (RunAtLoad)',
          retries: 3,
          fallback: { kind: 'run', cmd: 'launchctl', args: ['load', '-w', plist], why: 'método anterior de launchctl' },
        },
      );
    } else {
      steps.push(
        { ...bootout, why: 'no se pidió: lo descarga si estaba instalado', onlyIf: { exists: plist } },
        { kind: 'remove', path: plist },
      );
    }
  }
  return steps;
}

function macUninstall({ repoDir, home, uid }) {
  const paths = macPaths({ home, repoDir });
  const steps = [];
  for (const c of COMPONENTS) {
    const plist = paths.plist(c);
    steps.push(
      {
        kind: 'run',
        cmd: 'launchctl',
        args: ['bootout', `gui/${uid}/${LABELS[c]}`],
        why: 'lo detiene y lo descarga',
        ignoreFailure: true,
        quiet: true,
        fallback: { kind: 'run', cmd: 'launchctl', args: ['unload', plist], onlyIf: { exists: plist }, ignoreFailure: true, quiet: true },
      },
      { kind: 'remove', path: plist },
    );
  }
  return steps;
}

const taskExists = (c) => ({ cmd: 'schtasks', args: ['/Query', '/TN', TASK_NAMES[c]] });

const winEndTask = (c) => ({ kind: 'run', cmd: 'schtasks', args: ['/End', '/TN', TASK_NAMES[c]], onlyIf: taskExists(c), ignoreFailure: true });
const winDeleteTask = (c) => ({ kind: 'run', cmd: 'schtasks', args: ['/Delete', '/TN', TASK_NAMES[c], '/F'], onlyIf: taskExists(c) });

function winRemoveTask(c, paths) {
  return [
    winEndTask(c),
    winDeleteTask(c),
    { kind: 'remove', path: paths.launcher(c) },
    { kind: 'remove', path: paths.taskXml(c) },
  ];
}

function winRemoveOwnDirs(paths) {
  return [
    { kind: 'rmdir', path: paths.ownDir },
    { kind: 'rmdir', path: paths.ownParent },
  ];
}

function winStop(c, { repoDir, launcher, why, onlyIf }) {
  return { kind: 'stop', repoDir, list: LIST_PROCESSES, component: c, ...(launcher ? { launcher } : {}), why, ...(onlyIf ? { onlyIf } : {}) };
}

/**
 * Pasos para dejar el método que no se pidió. Si el componente se va a lanzar con
 * el otro método, primero cierra lo que corre con este, para que no convivan dos
 * lanzadores. También atiende el componente que no se pidió (wanted false): quita
 * su tarea y su .vbs de Inicio y, si estaba instalado, cierra lo que corre.
 */
function winLeaveMethod(c, { method, wanted, paths, repoDir }) {
  if (!wanted) {
    const vbs = paths.startupLauncher(c);
    const [end, deleteTask, removeVbs, removeXml] = winRemoveTask(c, paths);
    return [
      end,
      // Sin un .vbs no estaba instalado: lo que haya abierto se abrió a mano y no se toca.
      winStop(c, { repoDir, launcher: vbs, onlyIf: { anyExists: [paths.launcher(c), vbs] }, why: 'no se pidió: lo cierra si estaba instalado' }),
      { ...deleteTask, drops: c },
      { ...removeVbs, drops: c },
      removeXml,
      { kind: 'remove', path: vbs, drops: c },
    ];
  }
  if (method === 'task') {
    const vbs = paths.startupLauncher(c);
    return [
      winStop(c, { repoDir, launcher: vbs, onlyIf: { exists: vbs }, why: 'deja el método startup: antes de lanzar la tarea, así no quedan dos lanzadores' }),
      { kind: 'remove', path: vbs },
    ];
  }
  const [end, ...rest] = winRemoveTask(c, paths);
  return [
    end,
    // schtasks /End corta solo el wscript: el programa que lanzó sigue corriendo y
    // chocaría con el que lanza el método startup.
    winStop(c, { repoDir, onlyIf: { exists: paths.launcher(c) }, why: 'deja el método tarea: antes de lanzar el de la carpeta Inicio' }),
    ...rest,
  ];
}

function winInstall({ components, method, restart = false, repoDir, nodePath, home, env }) {
  const paths = winPaths({ home, repoDir, env });
  const user = method === 'task' ? winUser(env) : undefined;
  const steps = [{ kind: 'mkdir', path: paths.logsDir }];
  steps.push({ kind: 'mkdir', path: method === 'task' ? paths.ownDir : paths.startupDir });

  for (const c of COMPONENTS) {
    const wanted = components.includes(c);
    steps.push(...winLeaveMethod(c, { method, wanted, paths, repoDir }));
    if (!wanted) continue;
    const launcher = winLauncher(c, { repoDir, nodePath });
    if (method === 'task') {
      const cwd = c === 'daemon' ? repoDir : path.win32.join(repoDir, 'widget-electron');
      steps.push(
        { kind: 'write', path: paths.launcher(c), content: BOM + launcher, encoding: 'utf16le' },
        {
          kind: 'write',
          path: paths.taskXml(c),
          content: BOM + winTaskXml(c, { launcherPath: paths.launcher(c), workingDir: cwd, user }),
          encoding: 'utf16le',
        },
        {
          kind: 'run',
          cmd: 'schtasks',
          args: ['/Create', '/TN', TASK_NAMES[c], '/XML', paths.taskXml(c), '/F'],
          why: 'crea o reemplaza la tarea (al iniciar sesión de este usuario)',
          hint: 'Si Windows lo rechaza por permisos, probá con --method startup.',
        },
      );
      if (restart) {
        steps.push(
          { kind: 'run', cmd: 'schtasks', args: ['/End', '/TN', TASK_NAMES[c]], why: 'con --restart: corta el lanzador de la tarea', ignoreFailure: true, quiet: true, cuts: { component: c, launcher: paths.launcher(c), list: LIST_PROCESSES } },
          // Con IgnoreNew, /Run no hace nada mientras la tarea corre; y /End no cierra
          // el programa que lanzó, que seguiría ocupando el puerto o el widget.
          winStop(c, { repoDir, launcher: paths.launcher(c), why: 'con --restart: lo que dejó corriendo la tarea' }),
        );
      }
      steps.push({
        kind: 'run',
        cmd: 'schtasks',
        args: ['/Run', '/TN', TASK_NAMES[c]],
        why: 'la arranca ahora',
        ignoreFailure: true,
        // Con IgnoreNew, /Run sale bien aunque no lance nada.
        unlessRunning: { component: c, launcher: paths.launcher(c), list: LIST_PROCESSES, ...(restart ? { recheck: true } : {}) },
      });
    } else {
      const vbs = paths.startupLauncher(c);
      steps.push({ kind: 'write', path: vbs, content: BOM + launcher, encoding: 'utf16le' });
      // Primero el lanzador: si se cierra antes el programa, el lanzador lo ve morir
      // con error y lo vuelve a lanzar a los THROTTLE_SECONDS.
      if (restart) steps.push(winStop(c, { repoDir, launcher: vbs, why: 'con --restart: primero el lanzador, para que no relance el programa' }));
      steps.push({
        kind: 'spawn',
        cmd: 'wscript.exe',
        args: wscriptArgs(vbs),
        why: 'lo arranca ahora',
        // La carpeta Inicio no tiene el IgnoreNew de la tarea: sin esto, instalar dos
        // veces deja dos lanzadores y el segundo choca con el primero.
        unlessRunning: { component: c, launcher: vbs, list: LIST_PROCESSES },
      });
    }
  }
  if (method === 'startup') steps.push(...winRemoveOwnDirs(paths));
  return steps;
}

function winUninstall({ repoDir, home, env }) {
  const paths = winPaths({ home, repoDir, env });
  const launchers = COMPONENTS.flatMap((c) => [paths.launcher(c), paths.startupLauncher(c)]);
  return [
    // schtasks /End mata el wscript de la tarea; el del método startup hay que
    // cerrarlo acá: si no, duerme THROTTLE_SECONDS y una reinstalación enseguida lo
    // ve corriendo y no lanza otro. Los .vbs se borran después de los dos cierres,
    // que dependen de que exista alguno, y antes de schtasks /Delete, que puede
    // fallar y cortar el plan.
    ...COMPONENTS.map(winEndTask),
    ...COMPONENTS.map((c) => ({
      ...winStop(c, { repoDir, launcher: paths.startupLauncher(c), onlyIf: { anyExists: launchers }, why: 'antes de borrar los .vbs, y primero el lanzador, para que no lo vuelva a lanzar' }),
      vbsRemoved: true,
    })),
    ...launchers.map((p) => ({ kind: 'remove', path: p })),
    ...COMPONENTS.flatMap((c) => [winDeleteTask(c), { kind: 'remove', path: paths.taskXml(c) }]),
    ...winRemoveOwnDirs(paths),
  ];
}

// ---------------------------------------------------------------------------
// Windows: cerrar el daemon y el widget que estén corriendo

export const POWERSHELL = 'powershell.exe';
const POWERSHELL_ARGS = ['-NoProfile', '-NonInteractive', '-Command'];

/**
 * Lista los node.exe, electron.exe, wscript.exe y cscript.exe con su línea de
 * comandos. La salida es el JSON en base64: así una ruta con acentos llega
 * entera aunque la consola use otra página de códigos. Sin comillas dobles,
 * para que pase sin cambios como un solo argumento. El filtro se hace en
 * processesToStop() y runningLaunchers().
 */
export const LIST_PROCESSES_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$p = @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.Name -in @('node.exe', 'electron.exe', 'wscript.exe', 'cscript.exe') } | Select-Object ProcessId, Name, CommandLine)",
  '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $p -Compress)))',
].join('; ');

const LIST_PROCESSES = Object.freeze({ cmd: POWERSHELL, args: [...POWERSHELL_ARGS, LIST_PROCESSES_SCRIPT] });

/** Comando que cierra los procesos dados (solo números: nada que escapar). */
export function stopProcessesCommand(pids) {
  const ids = pids.map((id) => {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`PID inválido: ${id}`);
    return String(id);
  });
  return { cmd: POWERSHELL, args: [...POWERSHELL_ARGS, `Stop-Process -Force -Id ${ids.join(',')}`] };
}

/** Lee la salida de LIST_PROCESSES_SCRIPT: [{ Name, ProcessId, CommandLine }]. */
export function parseProcessList(stdout) {
  const text = Buffer.from(String(stdout).trim(), 'base64').toString('utf8').replace(/^\uFEFF/, '');
  if (!text) return [];
  const data = JSON.parse(text);
  return data === null ? [] : Array.isArray(data) ? data : [data];
}

const PROGRAMS = Object.freeze({
  daemon: { name: 'node.exe', target: ['daemon', 'index.js'] },
  widget: { name: 'electron.exe', target: ['widget-electron'] },
});

const normalizeWinPath = (s) => s.replaceAll('/', '\\').toLowerCase();

/** `needle` aparece en `text` como ruta completa, no como prefijo de otra (…\claude-light-otro). */
function containsPath(text, needle) {
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) {
    const next = text[i + needle.length];
    if (next === undefined || /[\s"'\\]/.test(next)) return true;
  }
  return false;
}

/**
 * De una lista de procesos ({ Name, ProcessId, CommandLine }), los que hay que
 * cerrar: node.exe con <repo>\daemon\index.js y electron.exe con
 * <repo>\widget-electron en la línea de comandos, sin importar mayúsculas ni el
 * tipo de barra. No distingue si lo lanzó el autoarranque: también entra uno
 * abierto a mano con esas rutas (el widget siempre las tiene, en la ruta de
 * electron.exe). Los subprocesos de Electron (--type=…) se cierran solos con el
 * principal.
 * Devuelve [{ component, pid, name }].
 */
export function processesToStop(processes, repoDir) {
  const repo = normalizeWinPath(repoDir).replace(/\\+$/, '');
  const found = [];
  for (const proc of processes) {
    const name = String(proc?.Name ?? '').toLowerCase();
    const cmdLine = normalizeWinPath(String(proc?.CommandLine ?? ''));
    const pid = Number(proc?.ProcessId);
    if (!cmdLine || !Number.isSafeInteger(pid) || pid <= 0) continue;
    for (const [component, program] of Object.entries(PROGRAMS)) {
      if (name !== program.name) continue;
      if (component === 'widget' && cmdLine.includes('--type=')) continue;
      if (containsPath(cmdLine, [repo, ...program.target].join('\\'))) found.push({ component, pid, name: proc.Name });
    }
  }
  return found;
}

const SCRIPT_HOSTS = Object.freeze(['wscript.exe', 'cscript.exe']);

/**
 * De una lista de procesos ({ Name, ProcessId, CommandLine }), los lanzadores
 * que ya corren `launcherPath`: wscript.exe o cscript.exe (los dos hosts de
 * VBScript; cscript si alguien cambió con qué se abren los .vbs) con esa ruta
 * completa en la línea de comandos, sin importar mayúsculas ni el tipo de barra.
 * La ruta tiene que estar entera y suelta (entre comillas, espacios o en los
 * bordes): no vale un sufijo, ni …\claude-light-daemon.vbs.bak. Otros programas
 * con la ruta en su línea (un editor que tiene abierto el .vbs) no cuentan.
 * Devuelve [{ pid, name }].
 */
export function runningLaunchers(processes, launcherPath) {
  const launcher = normalizeWinPath(launcherPath);
  const found = [];
  for (const proc of processes) {
    const name = String(proc?.Name ?? '').toLowerCase();
    const cmdLine = normalizeWinPath(String(proc?.CommandLine ?? ''));
    const pid = Number(proc?.ProcessId);
    if (!SCRIPT_HOSTS.includes(name) || !Number.isSafeInteger(pid) || pid <= 0) continue;
    if (containsWholeFile(cmdLine, launcher)) found.push({ pid, name: proc.Name });
  }
  return found;
}

function containsWholeFile(text, needle) {
  if (!needle) return false;
  const edge = (ch) => ch === undefined || /[\s"']/.test(ch);
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) {
    if (edge(text[i - 1]) && edge(text[i + needle.length])) return true;
  }
  return false;
}

/**
 * Los procesos que podrían ser el `component` (o su lanzador, con launcher: true)
 * pero que Windows lista sin línea de comandos, como hace con los que corren como
 * administrador o son de otro usuario. No se sabe de quién son: solo sirven para
 * avisar. Devuelve [{ pid, name }], con el nombre en minúsculas.
 */
export function hiddenProcesses(processes, component, { launcher = false } = {}) {
  const names = [PROGRAMS[component].name, ...(launcher ? SCRIPT_HOSTS : [])];
  return processes
    .filter((proc) => !String(proc?.CommandLine ?? '').trim())
    .map((proc) => ({ pid: Number(proc?.ProcessId), name: String(proc?.Name ?? '').toLowerCase() }))
    .filter(({ pid, name }) => names.includes(name) && Number.isSafeInteger(pid) && pid > 0);
}

/**
 * opts: { platform: 'darwin'|'win32', widget: 'electron'|'none', method: 'task'|'startup',
 *         restart?, repoDir, nodePath, home, uid, env }
 * Instalar deja exactamente lo pedido: si antes estaba el widget y ahora no se
 * pide, lo quita y lo cierra; si se cambia de método en Windows, quita y cierra
 * el del otro método antes de lanzar el nuevo. restart (solo Windows): cierra lo
 * que corre de cada componente pedido antes de lanzarlo; en macOS no cambia nada,
 * porque bootout + bootstrap ya reinicia.
 */
export function buildInstallPlan(opts) {
  const components = opts.widget === 'electron' ? ['daemon', 'widget'] : ['daemon'];
  if (opts.platform === 'darwin') return macInstall({ ...opts, components });
  if (opts.platform === 'win32') return winInstall({ ...opts, components, method: opts.method ?? 'task' });
  throw new Error(`el autoarranque solo está hecho para macOS y Windows (este sistema es ${opts.platform})`);
}

export function buildUninstallPlan(opts) {
  if (opts.platform === 'darwin') return macUninstall(opts);
  if (opts.platform === 'win32') return winUninstall(opts);
  throw new Error(`el autoarranque solo está hecho para macOS y Windows (este sistema es ${opts.platform})`);
}

// ---------------------------------------------------------------------------
// Presentación (para --dry-run y para el registro de lo hecho)

export function formatCommand(cmd, args = []) {
  return [cmd, ...args].map((a) => (/[\s"'&<>|()]/.test(a) || a === '' ? `"${a}"` : a)).join(' ');
}

function formatCondition(onlyIf) {
  if (!onlyIf) return '';
  if (onlyIf.exists) return ` (solo si existe ${onlyIf.exists})`;
  if (onlyIf.anyExists) return ' (solo si existe alguno de los lanzadores .vbs)';
  return ` (solo si «${formatCommand(onlyIf.cmd, onlyIf.args)}» sale bien)`;
}

/** Texto legible del plan; con showContent, incluye el contenido de cada archivo. */
export function describePlan(steps, { showContent = true } = {}) {
  const out = [];
  for (const s of steps) {
    switch (s.kind) {
      case 'mkdir':
        out.push(`crear carpeta   ${s.path}`);
        break;
      case 'remove':
        out.push(`borrar          ${s.path} (si existe)`);
        break;
      case 'rmdir':
        out.push(`borrar carpeta  ${s.path} (si quedó vacía)`);
        break;
      case 'write':
        out.push(`escribir        ${s.path}${s.encoding === 'utf16le' ? ' (UTF-16 con BOM)' : ''}`);
        if (showContent) {
          const body = s.content.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\n$/, '');
          out.push('    ┌──', ...body.split('\n').map((l) => `    │ ${l}`), '    └──');
        }
        break;
      case 'run':
      case 'spawn': {
        if (s.unlessRunning) {
          const u = s.unlessRunning;
          out.push(
            `comprobar       si ya corre el lanzador del ${u.component}   # si ya corre, no se lanza otro (lo nuevo vale desde el próximo inicio de sesión); si no se puede ver, se lanza igual`,
            `    buscar:       ${formatCommand(u.list.cmd, u.list.args)}`,
            `    cuáles:       wscript.exe o cscript.exe con ${u.launcher} en su línea de comandos`,
          );
        }
        if (s.cuts) {
          out.push(
            `comprobar       si corre el lanzador del ${s.cuts.component}   # antes de cortarlo, para poder decir si se cerró`,
            `    buscar:       ${formatCommand(s.cuts.list.cmd, s.cuts.list.args)}`,
            `    cuáles:       wscript.exe o cscript.exe con ${s.cuts.launcher} en su línea de comandos`,
          );
        }
        const tail = [s.why, s.unlessRunning ? 'si no corría ya' : '', s.ignoreFailure ? 'si falla, sigue' : ''].filter(Boolean).join('; ');
        out.push(`${s.kind === 'run' ? 'ejecutar' : 'lanzar  '}        ${formatCommand(s.cmd, s.args)}${formatCondition(s.onlyIf)}${tail ? `   # ${tail}` : ''}`);
        if (s.fallback) out.push(`    si falla:     ${formatCommand(s.fallback.cmd, s.fallback.args)}${formatCondition(s.fallback.onlyIf)}`);
        break;
      }
      case 'stop': {
        const p = path.win32;
        const programs = {
          daemon: `node.exe con ${p.join(s.repoDir, 'daemon', 'index.js')}`,
          widget: `electron.exe con ${p.join(s.repoDir, 'widget-electron')}`,
        };
        const why = s.why ? `   # ${s.why}; si falla, sigue` : '';
        const c = s.component;
        if (s.launcher) {
          out.push(
            `cerrar          el lanzador del ${c} y después el ${c} de este repo, si están corriendo${formatCondition(s.onlyIf)}${why}`,
            `    buscar:       ${formatCommand(s.list.cmd, s.list.args)}`,
            `    primero:      wscript.exe o cscript.exe con ${s.launcher} en su línea de comandos`,
            `    después:      ${programs[c]} en su línea de comandos`,
          );
        } else {
          out.push(
            `cerrar          el ${c} de este repo, si está corriendo${formatCondition(s.onlyIf)}${why}`,
            `    buscar:       ${formatCommand(s.list.cmd, s.list.args)}`,
            `    cuáles:       ${programs[c]} en su línea de comandos`,
          );
        }
        out.push(`    cerrar con:   ${formatCommand(POWERSHELL, stopProcessesCommand([1234]).args).replace('1234', '<PID>,…')}`);
        break;
      }
      default:
        throw new Error(`paso desconocido: ${s.kind}`);
    }
  }
  return out;
}
