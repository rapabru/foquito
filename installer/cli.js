// Lógica compartida de install-hooks y uninstall-hooks.
//
// Opciones:
//   --settings <ruta>   otro settings.json (por defecto el del usuario)
//   --port <n>          puerto del daemon (por defecto el de config.json)
//   --dry-run           muestra qué cambiaría sin escribir nada

import { loadConfig } from '../daemon/config.js';
import { addHooks, removeHooks, HOOK_SCRIPT } from './settings-hooks.js';
import { defaultSettingsPath, readSettings, backupSettings, writeSettings } from './settings-file.js';
import { recoverNpmArgs } from './npm-args.js';

export function parseArgs(argv) {
  const opts = { settings: undefined, port: undefined, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--settings') {
      opts.settings = argv[++i];
      if (!opts.settings || opts.settings.startsWith('-')) throw new Error('--settings necesita una ruta');
    } else if (a === '--port') {
      opts.port = Number(argv[++i]);
      if (!(Number.isInteger(opts.port) && opts.port > 0 && opts.port < 65536)) {
        throw new Error('--port necesita un número entre 1 y 65535');
      }
    } else if (a === '-h' || a === '--help') opts.help = true;
    else throw new Error(`opción desconocida: ${a}`);
  }
  return opts;
}

const LABEL = { added: 'agregado', updated: 'actualizado', removed: 'quitado' };

/** mode: 'install' | 'uninstall'. Devuelve el código de salida. */
export function run(mode, argv, { log = console.log, error = console.error, env = process.env, interrupt = false } = {}) {
  let opts;
  try {
    const values = ['settings', 'port'];
    const npm = recoverNpmArgs(argv, env, { flags: ['dry-run'], values });
    for (const note of npm.notes) log(note);
    // recoverNpmArgs no cuenta un valor vacío (`--settings=`, p. ej. con una variable sin definir) como
    // perdido, y sin este control se escribiría en el archivo por defecto.
    const empty = values.filter((o) => env.npm_lifecycle_event && env[`npm_config_${o}`] === '' && !argv.includes(`--${o}`));
    opts = parseArgs([...npm.argv, ...empty.map((o) => `--${o}`)]);
  } catch (err) {
    error(`claude-light: ${err.message}`);
    return 2;
  }
  if (opts.help) {
    log(`Uso: ${mode === 'install' ? 'install-hooks' : 'uninstall-hooks'} [--settings <ruta>] [--port <n>] [--dry-run]`);
    return 0;
  }

  try {
    const file = opts.settings ?? defaultSettingsPath();
    const { exists, settings } = readSettings(file);
    const port = opts.port ?? loadConfig().port;
    const result = mode === 'install' ? addHooks(settings, { port, script: HOOK_SCRIPT, interrupt }) : removeHooks(settings);

    if (mode === 'install' && !result.settings.hooks.Interrupt?.length) {
      log('Sin el hook Interrupt: no encontré Claude Code 2.1.335 o más nuevo, o hay además una versión anterior. Al cancelar un pedido, la luz puede tardar hasta 10 minutos en apagarse.');
    }
    if (result.changes.length === 0) {
      log(mode === 'install' ? `Los hooks ya estaban instalados en ${file}. Nada que hacer.` : `No hay hooks de claude-light en ${file}. Nada que hacer.`);
      return 0;
    }
    for (const c of result.changes) log(`  ${c.event}: ${LABEL[c.action]}`);
    if (opts.dryRun) {
      log(`--dry-run: no se escribió ${file}.`);
      return 0;
    }
    if (exists) log(`Backup: ${backupSettings(file)}`);
    writeSettings(file, result.settings);
    log(
      mode === 'install'
        ? `Hooks instalados en ${file} (daemon en 127.0.0.1:${port}). Los demás hooks quedaron como estaban.`
        : `Hooks de claude-light quitados de ${file}. Los demás hooks quedaron como estaban.`,
    );
    return 0;
  } catch (err) {
    error(`claude-light: ${err.message}`);
    return 1;
  }
}
