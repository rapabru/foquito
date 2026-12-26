// Lógica compartida de install-autostart y uninstall-autostart: lee las
// opciones, arma el plan (autostart-plan.js) y lo ejecuta con una capa de
// efectos inyectable (autostart-effects.js en uso real, un registro en memoria
// en los tests).

import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildInstallPlan,
  buildUninstallPlan,
  describePlan,
  electronBinary,
  formatCommand,
  hiddenProcesses,
  parseProcessList,
  processesToStop,
  runningLaunchers,
  stopProcessesCommand,
  LABELS,
  TASK_NAMES,
  DAEMON_OUTPUT_LOG,
} from './autostart-plan.js';
import { realEffects } from './autostart-effects.js';
import { recoverNpmArgs } from './npm-args.js';

const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const HELP = {
  install: `Uso: npm run install-autostart -- [opciones]

Arranca el daemon (y si se pide, el widget Electron) al iniciar sesión.
  macOS:   agentes de launchd en ~/Library/LaunchAgents
  Windows: tarea programada al iniciar sesión, o un lanzador en la carpeta Inicio

Opciones:
  --widget electron|none   arrancar también el widget Electron (por defecto: none)
  --method task|startup    solo Windows: tarea programada (por defecto) o carpeta Inicio
  --node <ruta>            node a usar (por defecto el que corre este comando)
  --restart                solo Windows: cierra lo que corre (primero el lanzador,
                           después el daemon o el widget) y lanza lo nuevo ahora,
                           sin cerrar sesión. En macOS reinstalar ya reinicia siempre.
  --dry-run                muestra archivos y comandos, sin escribir ni ejecutar nada
  --platform darwin|win32  con --dry-run: vista previa para el otro sistema
  -h, --help               esta ayuda

Instalar de nuevo deja exactamente lo pedido (por ejemplo, sin --widget electron
quita el arranque del widget si estaba, y lo cierra). Los widgets nativos
(Hammerspoon, AutoHotkey) se arrancan con su propio mecanismo: ver
docs/autostart.md.`,
  uninstall: `Uso: npm run uninstall-autostart -- [--dry-run] [--platform darwin|win32]

Quita todo el autoarranque de claude-light (daemon y widget, y en Windows los dos
métodos). En Windows, además, cierra el daemon y el widget de este repo que estén
corriendo (primero su lanzador), como hace launchd en macOS. No toca nada más y no
falla si no había nada instalado.`,
};

export function parseArgs(mode, argv) {
  const opts = { widget: 'none', method: undefined, node: undefined, platform: undefined, dryRun: false, restart: false, help: false };
  const value = (i, name) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${name} necesita un valor`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--platform') opts.platform = value(i++, a);
    else if (mode === 'install' && a === '--widget') opts.widget = value(i++, a);
    else if (mode === 'install' && a === '--method') opts.method = value(i++, a);
    else if (mode === 'install' && a === '--node') opts.node = value(i++, a);
    else if (mode === 'install' && a === '--restart') opts.restart = true;
    else throw new Error(`opción desconocida: ${a}`);
  }
  if (!['electron', 'none'].includes(opts.widget)) throw new Error(`--widget acepta electron o none (no «${opts.widget}»)`);
  if (opts.method !== undefined && !['task', 'startup'].includes(opts.method)) {
    throw new Error(`--method acepta task o startup (no «${opts.method}»)`);
  }
  if (opts.platform !== undefined && !['darwin', 'win32'].includes(opts.platform)) {
    throw new Error(`--platform acepta darwin o win32 (no «${opts.platform}»)`);
  }
  return opts;
}

/** Datos de ejemplo para la vista previa de otro sistema (--dry-run --platform). */
const PREVIEW = {
  darwin: { home: '/Users/ana', uid: 501, repoDir: '/Users/ana/proyectos/claude-light', nodePath: '/usr/local/bin/node', env: {} },
  win32: {
    home: 'C:\\Users\\ana',
    uid: undefined,
    repoDir: 'C:\\Users\\ana\\mis proyectos\\claude-light',
    nodePath: 'C:\\Program Files\\nodejs\\node.exe',
    env: { USERNAME: 'ana', USERDOMAIN: 'EQUIPO', LOCALAPPDATA: 'C:\\Users\\ana\\AppData\\Local', APPDATA: 'C:\\Users\\ana\\AppData\\Roaming' },
  },
};

const firstLine = (r) => (r.stderr || r.stdout || `código ${r.status}`).trim().split('\n')[0];

function listProcesses(list, effects) {
  const listed = effects.run(list.cmd, list.args);
  if (listed.status !== 0) throw new Error(firstLine(listed));
  return parseProcessList(listed.stdout);
}

/** Para un paso con cuts: anota en stats.cutting los lanzadores que corren antes de cortarlos. */
function noteLauncher({ component, launcher, list }, effects, log, stats) {
  try {
    (stats.cutting ??= {})[component] = runningLaunchers(listProcesses(list, effects), launcher);
  } catch (err) {
    log(`  aviso     no se pudo ver si el lanzador del ${component} corría (${err.message})`);
    stats.stopFailed = true;
  }
}

/**
 * Paso 'stop': lista los procesos, elige los de este repo que son s.component y
 * los cierra; con s.launcher, primero los lanzadores que corren ese .vbs (los que
 * ya cortó un paso con cuts también cuentan como cerrados). Nunca corta el plan: si
 * algo falla, lo avisa. Anota en `stats` cuántos cerró o intentó cerrar (stopped),
 * de qué componentes cerró algo (closed), si cerró el daemon o el widget y no solo
 * un lanzador (programClosed), los que podrían ser de este repo pero no se ve qué
 * corren (hidden; no los cierra) y si no pudo ver o cerrar alguno (stopFailed).
 * Devuelve true si intentó cerrar algo.
 */
function stopProcesses(s, effects, log, stats) {
  const c = s.component;
  let launchers;
  let programs;
  let hidden;
  const seen = (s.launcher && stats.cutting?.[c]) || [];
  try {
    let procs = listProcesses(s.list, effects);
    launchers = s.launcher ? runningLaunchers(procs, s.launcher) : [];
    const hiddenLauncher = s.launcher && hiddenProcesses(procs, c, { launcher: true }).some((t) => /^[wc]script/.test(t.name));
    if (hiddenLauncher || launchers.some((t) => seen.some((x) => x.pid === t.pid))) {
      // schtasks /End vuelve antes de que el wscript termine de morir, y cerrar uno
      // que ya murió da error: parecería que no se pudo. Mientras muere puede verse sin
      // línea de comandos, como si fuera de un administrador.
      effects.sleep(1000);
      procs = listProcesses(s.list, effects);
      launchers = runningLaunchers(procs, s.launcher);
    }
    programs = processesToStop(procs, s.repoDir).filter((t) => t.component === c);
    hidden = hiddenProcesses(procs, c, { launcher: Boolean(s.launcher) });
  } catch (err) {
    const what = s.launcher ? `el lanzador o el ${c} siguen abiertos` : `el ${c} sigue abierto`;
    log(`  aviso     no se pudo ver si ${what} (${err.message})`);
    stats.stopFailed = true;
    return false;
  }
  if (hidden.length) {
    stats.stopFailed = true;
    for (const t of hidden) (stats.hidden ??= new Map()).set(t.pid, t.name);
  }
  const label = (what, t) => `${what} (${t.name}, PID ${t.pid})`;
  const cut = seen.filter((x) => !launchers.some((t) => t.pid === x.pid));
  for (const t of cut) log(`  cerrado   ${label(`lanzador del ${c}`, t)}`);
  stats.stopped = (stats.stopped ?? 0) + cut.length;
  if (launchers.length === 0 && programs.length === 0) {
    if (cut.length) return true;
    // Al cambiar de método con --restart hay dos cierres del mismo componente.
    if (!hidden.length && !stats.closed?.has(c)) log(`  cerrar    no queda corriendo el ${c} de este repo${s.launcher ? ' ni su lanzador' : ''}`);
    return false;
  }
  const stop = (targets) => {
    const kill = stopProcessesCommand(targets.map((t) => t.pid));
    const r = effects.run(kill.cmd, kill.args);
    stats.stopped += targets.length;
    if (r.status === 0) {
      for (const t of targets) log(`  cerrado   ${t.label}`);
      (stats.closed ??= new Set()).add(c);
      return true;
    }
    log(`  aviso     no se pudo cerrar alguno de: ${targets.map((t) => t.label).join(', ')} (${firstLine(r)})`);
    stats.stopFailed = true;
    return false;
  };
  let closed = false;
  if (launchers.length) {
    closed = stop(launchers.map((t) => ({ ...t, label: label(`lanzador del ${c}`, t) })));
    if (!closed && !s.vbsRemoved) {
      if (programs.length) log(`  aviso     el ${c} queda como estaba: si se cerrara, su lanzador lo volvería a lanzar`);
      return true;
    }
  }
  if (programs.length && stop(programs.map((t) => ({ ...t, label: label(t.component, t) })))) {
    stats.programClosed = true;
    closed = true;
  }
  // Stop-Process vuelve antes de que el proceso termine de morir. Un widget nuevo
  // que todavía encuentra el lock del viejo cede y sale con 0, y su lanzador no lo
  // reintenta: se espera un momento antes del paso que lanza.
  if (closed) effects.sleep(1000);
  return true;
}

const HIDDEN_KINDS = [
  ['un lanzador', ['wscript.exe', 'cscript.exe']],
  ['un daemon', ['node.exe']],
  ['un widget', ['electron.exe']],
];

const joinWith = (items, last) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`);

/** Una sola línea por corrida para los procesos de stats.hidden (nada si no hubo). */
function warnHidden({ hidden }, log) {
  if (!hidden) return;
  const pidsOf = (name) => [...hidden].filter(([, n]) => n === name).map(([pid]) => pid);
  // Electron abre varios procesos: con unos pocos PID alcanza para encontrarlo.
  const shown = (pids) => (pids.length > 3 ? `${pids.slice(0, 3).join(', ')} y ${pids.length - 3} más` : pids.join(', '));
  const kinds = HIDDEN_KINDS.filter(([, names]) => names.some((n) => pidsOf(n).length));
  const names = kinds.flatMap(([, all]) => all).filter((n) => pidsOf(n).length);
  log(
    `  aviso     puede haber ${joinWith(kinds.map(([what]) => what), 'o')} de este repo abierto como administrador o por otro usuario: ` +
      `Windows no deja ver qué corre ${joinWith(names.map((n) => `${n} (PID ${shown(pidsOf(n))})`), 'ni')}, y sin saberlo no se cierra. ` +
      'Si es tuyo, cerralo desde el Administrador de tareas',
  );
}

/**
 * Para un paso con unlessRunning: si el lanzador ya corre, lo dice y devuelve
 * true (no hay que lanzarlo). Si no se puede saber, avisa y devuelve false: se
 * lanza igual, como antes de existir este chequeo. Un wscript sin línea de comandos
 * visible no cuenta como corriendo: puede ser de cualquier programa, y no lanzar por
 * él dejaría sin luz a quien no tiene otro lanzador.
 */
function launcherAlreadyRunning(s, effects, log, stats) {
  const u = s.unlessRunning;
  const list = () => runningLaunchers(listProcesses(u.list, effects), u.launcher);
  let running;
  try {
    running = list();
    if (u.recheck && running.length) {
      // schtasks /End vuelve antes de que el wscript termine de morir.
      effects.sleep(1000);
      running = list();
      if (running.length) log(`  aviso     no se pudo cerrar el lanzador del ${u.component}`);
    }
  } catch (err) {
    log(`  aviso     no se pudo ver si el lanzador del ${u.component} ya corría (${err.message}); se lanza igual`);
    return false;
  }
  if (running.length === 0) return false;
  const pids = running.map((r) => `${r.name}, PID ${r.pid}`).join('; ');
  log(`  sin lanzar ${formatCommand(s.cmd, s.args)}: el lanzador del ${u.component} ya estaba corriendo (${pids}); lo nuevo vale desde el próximo inicio de sesión`);
  (stats.alreadyRunning ??= []).push(u.component);
  return true;
}

/**
 * Ejecuta el plan. Devuelve cuántos pasos cambiaron algo; `stats` junta lo que
 * hizo el paso 'stop', qué lanzadores no se lanzaron porque ya corrían
 * (alreadyRunning), cuáles no se pudieron lanzar (notStarted) y qué componentes
 * estaban instalados y se quitaron porque no se pidieron (dropped).
 */
export function executePlan(steps, effects, log, stats = {}) {
  let changed = 0;
  const holds = (onlyIf) => {
    if (!onlyIf) return true;
    if (onlyIf.exists) return effects.exists(onlyIf.exists);
    if (onlyIf.anyExists) return onlyIf.anyExists.some((p) => effects.exists(p));
    return effects.run(onlyIf.cmd, onlyIf.args).status === 0;
  };
  const runStep = (s) => {
    if (!holds(s.onlyIf)) return { skipped: true };
    const attempts = Math.max(1, s.retries ?? 1);
    let r;
    for (let i = 0; i < attempts; i++) {
      if (i > 0) effects.sleep(1000);
      r = effects.run(s.cmd, s.args);
      if (r.status === 0) break;
    }
    const shown = formatCommand(s.cmd, s.args);
    if (r.status === 0) {
      log(`  ok        ${shown}`);
      changed++;
      return { ok: true };
    }
    const why = firstLine(r);
    if (s.fallback) {
      const f = runStep(s.fallback);
      if (f.ok) return f;
    }
    if (s.ignoreFailure) {
      if (!s.quiet) log(`  sin efecto ${shown} (${why})`);
      return { ok: false };
    }
    throw new Error(`falló «${shown}»: ${why}${s.hint ? `\n${s.hint}` : ''}`);
  };

  const noteDropped = (s) => {
    if (s.drops) (stats.dropped ??= new Set()).add(s.drops);
  };

  for (const s of steps) {
    switch (s.kind) {
      case 'mkdir':
        effects.mkdir(s.path);
        break;
      case 'write':
        effects.writeFile(s.path, s.content, { encoding: s.encoding, mode: s.mode });
        log(`  escrito   ${s.path}`);
        changed++;
        break;
      case 'remove':
        if (effects.exists(s.path)) {
          effects.remove(s.path);
          log(`  borrado   ${s.path}`);
          changed++;
          noteDropped(s);
        }
        break;
      case 'rmdir':
        if (effects.exists(s.path) && effects.rmdirIfEmpty(s.path)) log(`  borrado   ${s.path}`);
        break;
      case 'spawn':
        if (s.unlessRunning && launcherAlreadyRunning(s, effects, log, stats)) break;
        effects.spawnDetached(s.cmd, s.args);
        log(`  lanzado   ${formatCommand(s.cmd, s.args)}`);
        changed++;
        break;
      case 'run':
        if (s.unlessRunning && launcherAlreadyRunning(s, effects, log, stats)) break;
        if (s.cuts) noteLauncher(s.cuts, effects, log, stats);
        if (runStep(s).ok) noteDropped(s);
        else if (s.unlessRunning) (stats.notStarted ??= []).push(s.unlessRunning.component);
        break;
      case 'stop':
        if (holds(s.onlyIf) && stopProcesses(s, effects, log, stats)) changed++;
        break;
      default:
        throw new Error(`paso desconocido: ${s.kind}`);
    }
  }
  return changed;
}

// Rutas de node que cambian con la versión (o desaparecen), con el nombre de quien
// las maneja. La última atrapa cualquier carpeta con un número de versión.
const VOLATILE_NODES = [
  [/[\\/]fnm_multishells[\\/]/i, 'fnm', 'es una carpeta temporal de esa terminal y desaparece al cerrarla'],
  [/[\\/]\.nvm[\\/]|[\\/]nvm[\\/]v?\d/i, 'nvm'],
  [/[\\/]\.?fnm[\\/]/i, 'fnm'],
  [/[\\/]\.volta[\\/]/i, 'Volta'],
  [/[\\/]\.asdf[\\/]/i, 'asdf'],
  [/[\\/]mise[\\/]installs[\\/]/i, 'mise'],
  [/[\\/]\.nodenv[\\/]/i, 'nodenv'],
  [/[\\/]n[\\/]versions[\\/]/i, 'n'],
  [/[\\/]Cellar[\\/]/, 'Homebrew'],
  [/[\\/](?:node-)?v?\d+\.\d+\.\d+[^\\/]*[\\/]/i, null],
];

/** Si `nodePath` depende de la versión: { manager, why }; si no, null. */
export function volatileNode(nodePath) {
  for (const [re, manager, why] of VOLATILE_NODES) {
    if (re.test(nodePath)) return { manager, why: why ?? 'depende de la versión' };
  }
  return null;
}

/** Rutas de node que no cambian al actualizar, en el orden en que se sugieren. */
function stableNodes(platform, env = {}) {
  if (platform === 'win32') return [path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe')];
  return ['/opt/homebrew/bin/node', '/usr/local/bin/node'];
}

/** Líneas del aviso cuando el node elegido depende de la versión (vacío si no). */
export function nodeWarning(nodePath, { platform, env, exists, suggest = true }) {
  const v = volatileNode(nodePath);
  if (!v) return [];
  const lines = [
    `Aviso: el autoarranque va a usar ${nodePath}${v.manager ? `, de ${v.manager},` : ','} que ${v.why}.`,
    '  Si cambiás de versión o la borrás, el daemon deja de arrancar solo hasta que vuelvas a correr install-autostart.',
  ];
  const stable = suggest ? stableNodes(platform, env).find((p) => p !== nodePath && exists(p) && !volatileNode(p)) : undefined;
  if (stable) {
    lines.push(
      `  Hay un node que no cambia en ${stable}. Si es Node 20 o más nuevo (${JSON.stringify(stable)} --version), usalo:`,
      `  npm run install-autostart -- --node "${stable}"`,
    );
  } else {
    lines.push('  Para evitarlo, usá --node con una ruta que no cambie (el node de Homebrew o del instalador oficial).');
  }
  return lines;
}

/**
 * El mismo comando con el widget. Va con node y no con npm run: en PowerShell,
 * `npm run … -- …` pierde el `--`.
 */
function keepWidgetCommand(opts) {
  return [
    'node installer/install-autostart.js --widget electron',
    opts.method && `--method ${opts.method}`,
    opts.node && `--node "${opts.node}"`,
    opts.restart && '--restart',
  ]
    .filter(Boolean)
    .join(' ');
}

function summary(mode, { platform, opts, repoDir, uid, stats = {} }) {
  const lines = [];
  const comps = opts.widget === 'electron' ? 'daemon y widget Electron' : 'daemon';
  if (mode === 'uninstall') {
    lines.push('Autoarranque de claude-light quitado.');
    if (platform === 'win32' && stats.programClosed) {
      lines.push('Se cerró el daemon o widget de este repo que estaba corriendo (arriba, «cerrado»), aunque lo hubieras abierto a mano.');
    }
    if (platform === 'win32' && stats.stopFailed) {
      lines.push('No se pudo comprobar que el daemon y el widget quedaran cerrados: ver «Cerrar el daemon que quedó corriendo» en docs/autostart.md.');
    }
    return lines;
  }
  if (platform === 'darwin') {
    lines.push(
      `Autoarranque instalado con launchd: ${comps}. Ya quedó corriendo y arranca solo en cada inicio de sesión.`,
      `Estado:  launchctl print gui/${uid}/${LABELS.daemon} | grep -E 'state|pid|last exit'`,
      `Logs:    ${path.posix.join(repoDir, 'logs')}/daemon.log (rota solo)${opts.widget === 'electron' ? ' y widget.log' : ''}; lo que falle antes de abrir el log, en ${DAEMON_OUTPUT_LOG}`,
    );
  } else {
    const how = (opts.method ?? 'task') === 'task' ? `tarea programada «${TASK_NAMES.daemon}»` : 'lanzador en la carpeta Inicio';
    const already = stats.alreadyRunning ?? [];
    const failed = stats.notStarted ?? [];
    const when = already.length === 0 && failed.length === 0 ? 'Se lanzó ahora y arranca' : 'Arranca';
    lines.push(`Autoarranque instalado (${how}): ${comps}. ${when} solo en cada inicio de sesión.`);
    if (already.length) {
      const next = opts.restart ? 'No se pudo cerrar: ver el aviso de arriba.' : 'Usá --restart para relanzarlo ahora.';
      lines.push(
        `El lanzador del ${already.join(' y del ')} ya estaba corriendo: no se lanzó otro y sigue con lo de antes; lo nuevo vale desde el próximo inicio de sesión. ${next}`,
      );
    } else if (opts.restart) {
      const [what, launched] = stats.stopFailed
        ? ['puede haber quedado algo sin cerrar (ver los avisos de arriba)', '; lo nuevo se lanzó igual']
        : stats.stopped
          ? ['se cerró lo que corría (arriba, «cerrado»)', ' y se lanzó lo nuevo']
          : ['no había nada de este repo corriendo', '; se lanzó lo nuevo'];
      lines.push(`Con --restart: ${what}${failed.length ? '' : launched}.`);
    }
    if (failed.length) {
      const started = (opts.widget === 'electron' ? ['daemon', 'widget'] : ['daemon']).filter((c) => !already.includes(c) && !failed.includes(c));
      const retry = failed.map((c) => `schtasks /Run /TN ${TASK_NAMES[c]}`).join(' y ');
      lines.push(
        `No se pudo lanzar ahora el ${failed.join(' ni el ')} (arriba, «sin efecto»): arranca en el próximo inicio de sesión.${started.length ? ` El ${started[0]} sí se lanzó ahora.` : ''} Para reintentarlo sin cerrar sesión: ${retry}`,
      );
    }
    if (stats.dropped?.has('widget')) {
      lines.push(`Se quitó el widget: estaba instalado y esta vez no se pidió. Para conservarlo: ${keepWidgetCommand(opts)}`);
    }
    lines.push(
      `Logs:    ${path.win32.join(repoDir, 'logs')}\\daemon.log (rota solo)${opts.widget === 'electron' ? ' y widget.log' : ''}; lo que falle antes de abrir el log, en ${DAEMON_OUTPUT_LOG}`,
    );
  }
  lines.push('Si movés el repo o cambiás de versión de node, volvé a correr install-autostart.');
  return lines;
}

/**
 * mode: 'install' | 'uninstall'. Devuelve el código de salida (0 bien, 1 error, 2 opciones inválidas).
 * deps permite reemplazar todo lo que depende del sistema (para tests).
 */
export function run(mode, argv, deps = {}) {
  const log = deps.log ?? console.log;
  const error = deps.error ?? console.error;
  let opts;
  try {
    const npm = recoverNpmArgs(argv, deps.env ?? process.env, {
      flags: mode === 'install' ? ['dry-run', 'restart'] : ['dry-run'],
      values: mode === 'install' ? ['widget', 'method', 'node', 'platform'] : ['platform'],
    });
    for (const note of npm.notes) log(note);
    opts = parseArgs(mode, npm.argv);
  } catch (err) {
    error(`claude-light: ${err.message}`);
    return 2;
  }
  if (opts.help) {
    log(HELP[mode]);
    return 0;
  }

  const hostPlatform = deps.platform ?? process.platform;
  const platform = opts.platform ?? hostPlatform;
  const preview = platform !== hostPlatform;
  if (preview && !opts.dryRun) {
    error('claude-light: --platform con otro sistema solo sirve junto con --dry-run');
    return 2;
  }
  if (opts.method && platform !== 'win32') {
    error('claude-light: --method solo se usa en Windows');
    return 2;
  }

  if (opts.restart && platform === 'darwin') {
    log('--restart: en macOS no hace falta; reinstalar ya reinicia siempre (launchctl bootout + bootstrap).');
  }

  const effects = deps.effects ?? realEffects;
  const ctx = preview
    ? { ...PREVIEW[platform] }
    : {
        home: deps.home ?? os.homedir(),
        uid: deps.uid ?? (typeof process.getuid === 'function' ? process.getuid() : undefined),
        repoDir: deps.repoDir ?? REPO_DIR,
        nodePath: opts.node ?? deps.nodePath ?? process.execPath,
        env: deps.env ?? process.env,
      };
  if (preview) ctx.nodePath = opts.node ?? ctx.nodePath;

  try {
    if (!preview && mode === 'install') {
      if (opts.node && !effects.exists(opts.node)) throw new Error(`no existe ${opts.node} (--node)`);
      if (opts.widget === 'electron') {
        const bin = electronBinary(ctx.repoDir, platform);
        if (!effects.exists(bin)) {
          throw new Error(
            `--widget electron: Electron no está instalado en widget-electron/node_modules (falta ${bin}).\n` +
              'Corré primero `npm run widget:install` y después volvé a correr install-autostart.',
          );
        }
      }
    }

    // En la vista previa de otro sistema solo se avisa por un --node dado a mano.
    const warning =
      mode === 'install' && (!preview || opts.node)
        ? nodeWarning(ctx.nodePath, { platform, env: ctx.env, exists: effects.exists, suggest: !preview })
        : [];

    const planOpts = { platform, widget: opts.widget, method: opts.method, restart: opts.restart, ...ctx };
    const steps = mode === 'install' ? buildInstallPlan(planOpts) : buildUninstallPlan(planOpts);

    if (opts.dryRun) {
      const winHow = mode === 'uninstall' ? 'tarea programada y carpeta Inicio' : (opts.method ?? 'task') === 'task' ? 'tarea programada' : 'carpeta Inicio';
      const sys = platform === 'darwin' ? 'macOS (launchd)' : `Windows (${winHow})`;
      const restart = opts.restart && platform === 'win32' ? ', cerrando lo que corre antes de lanzar (--restart)' : '';
      log(`${mode === 'install' ? 'Instalaría' : 'Desinstalaría'} el autoarranque en ${sys}${mode === 'install' ? `, widget: ${opts.widget}` : ''}${restart}.`);
      if (preview) log('Vista previa para otro sistema: las rutas, el usuario y node son de ejemplo.');
      for (const line of describePlan(steps)) log(`  ${line}`);
      for (const line of warning) log(line);
      log('--dry-run: no se escribió ni se ejecutó nada.');
      return 0;
    }

    const stats = {};
    let changed;
    try {
      changed = executePlan(steps, effects, log, stats);
    } finally {
      warnHidden(stats, log);
    }
    if (mode === 'uninstall' && changed === 0) {
      log('No había autoarranque de claude-light instalado. Nada que hacer.');
      return 0;
    }
    for (const line of summary(mode, { platform, opts, repoDir: ctx.repoDir, uid: ctx.uid, stats })) log(line);
    for (const line of warning) log(line);
    return 0;
  } catch (err) {
    error(`claude-light: ${err.message}`);
    return 1;
  }
}
