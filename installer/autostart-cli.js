// Lógica compartida de install-autostart y uninstall-autostart: lee las
// opciones, arma el plan (autostart-plan.js) y lo ejecuta con una capa de
// efectos inyectable (autostart-effects.js en uso real, un registro en memoria
// en los tests).

import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInstallPlan, buildUninstallPlan, describePlan, electronBinary, formatCommand, LABELS, TASK_NAMES } from './autostart-plan.js';
import { realEffects } from './autostart-effects.js';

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
  --dry-run                muestra archivos y comandos, sin escribir ni ejecutar nada
  --platform darwin|win32  con --dry-run: vista previa para el otro sistema
  -h, --help               esta ayuda

Instalar de nuevo deja exactamente lo pedido (por ejemplo, sin --widget electron
quita el arranque del widget si estaba). Los widgets nativos (Hammerspoon,
AutoHotkey) se arrancan con su propio mecanismo: ver docs/autostart.md.`,
  uninstall: `Uso: npm run uninstall-autostart -- [--dry-run] [--platform darwin|win32]

Quita todo el autoarranque de claude-light (daemon y widget, y en Windows los dos
métodos). No toca nada más y no falla si no había nada instalado.`,
};

export function parseArgs(mode, argv) {
  const opts = { widget: 'none', method: undefined, node: undefined, platform: undefined, dryRun: false, help: false };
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

/** Ejecuta el plan. Devuelve cuántos pasos cambiaron algo. */
export function executePlan(steps, effects, log) {
  let changed = 0;
  const holds = (onlyIf) => {
    if (!onlyIf) return true;
    if (onlyIf.exists) return effects.exists(onlyIf.exists);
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
    const why = (r.stderr || r.stdout || `código ${r.status}`).trim().split('\n')[0];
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
        }
        break;
      case 'rmdir':
        if (effects.exists(s.path) && effects.rmdirIfEmpty(s.path)) log(`  borrado   ${s.path}`);
        break;
      case 'spawn':
        effects.spawnDetached(s.cmd, s.args);
        log(`  lanzado   ${formatCommand(s.cmd, s.args)}`);
        changed++;
        break;
      case 'run':
        runStep(s);
        break;
      default:
        throw new Error(`paso desconocido: ${s.kind}`);
    }
  }
  return changed;
}

const VOLATILE_NODE = /\/Cellar\/|[\\/]\.nvm[\\/]|[\\/]fnm[\\/]|[\\/]\.volta[\\/]|[\\/]nvm[\\/]v\d/;

function summary(mode, { platform, opts, repoDir, uid }) {
  const lines = [];
  const comps = opts.widget === 'electron' ? 'daemon y widget Electron' : 'daemon';
  if (mode === 'uninstall') {
    lines.push('Autoarranque de claude-light quitado.');
    if (platform === 'win32') {
      lines.push('Si el daemon o el widget siguen abiertos, se cierran al cerrar sesión (ver docs/autostart.md para cerrarlos ya).');
    }
    return lines;
  }
  if (platform === 'darwin') {
    lines.push(
      `Autoarranque instalado con launchd: ${comps}. Ya quedó corriendo y arranca solo en cada inicio de sesión.`,
      `Estado:  launchctl print gui/${uid}/${LABELS.daemon} | grep -E 'state|pid|last exit'`,
      `Logs:    ${path.posix.join(repoDir, 'logs')}/daemon.log${opts.widget === 'electron' ? ' y widget.log' : ''}`,
    );
  } else {
    const how = (opts.method ?? 'task') === 'task' ? `tarea programada «${TASK_NAMES.daemon}»` : 'lanzador en la carpeta Inicio';
    lines.push(
      `Autoarranque instalado (${how}): ${comps}. Se lanzó ahora y arranca solo en cada inicio de sesión.`,
      `Logs:    ${path.win32.join(repoDir, 'logs')}\\daemon.log${opts.widget === 'electron' ? ' y widget.log' : ''}`,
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
    opts = parseArgs(mode, argv);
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

    const planOpts = { platform, widget: opts.widget, method: opts.method, ...ctx };
    const steps = mode === 'install' ? buildInstallPlan(planOpts) : buildUninstallPlan(planOpts);

    if (opts.dryRun) {
      const sys = platform === 'darwin' ? 'macOS (launchd)' : `Windows (${(opts.method ?? 'task') === 'task' ? 'tarea programada' : 'carpeta Inicio'})`;
      log(`${mode === 'install' ? 'Instalaría' : 'Desinstalaría'} el autoarranque en ${sys}${mode === 'install' ? `, widget: ${opts.widget}` : ''}.`);
      if (preview) log('Vista previa para otro sistema: las rutas, el usuario y node son de ejemplo.');
      for (const line of describePlan(steps)) log(`  ${line}`);
      log('--dry-run: no se escribió ni se ejecutó nada.');
      return 0;
    }

    if (mode === 'install' && VOLATILE_NODE.test(ctx.nodePath)) {
      log(`Aviso: ${ctx.nodePath} depende de la versión de node; si la actualizás, volvé a correr install-autostart (o usá --node con una ruta estable).`);
    }
    const changed = executePlan(steps, effects, log);
    if (mode === 'uninstall' && changed === 0) {
      log('No había autoarranque de claude-light instalado. Nada que hacer.');
      return 0;
    }
    for (const line of summary(mode, { platform, opts, repoDir: ctx.repoDir, uid: ctx.uid })) log(line);
    return 0;
  } catch (err) {
    error(`claude-light: ${err.message}`);
    return 1;
  }
}
