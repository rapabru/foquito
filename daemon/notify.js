// Aviso del sistema y sonido opcionales cuando una sesión pasa a `waiting` o `done`.
//
// Escucha los snapshots del store (evento `change`) y compara el estado de cada
// sesión con el del snapshot anterior: una sesión nueva o que cambió hacia un
// estado de `states` dispara un aviso. El mismo aviso (proyecto + estado) no se
// repite antes de `cooldownMs`.
//
// Cómo se muestra, según la plataforma:
//   macOS    osascript (display notification) y afplay con un sonido del sistema
//   Windows  powershell.exe: toast de Windows (o globo del área de notificación si
//            no hay toasts) y un sonido de [System.Media.SystemSounds]
//   otros    notify-send, si está instalado; el sonido es una pista para el servidor
//            de notificaciones
//
// Seguridad: los procesos se lanzan sin shell (execFile) y con argumentos separados.
// Ningún texto variable (el nombre del proyecto sale del cwd que manda el hook) se
// interpola en código: en macOS va por argv al `on run argv` del AppleScript, en
// Windows por variables de entorno que el script de PowerShell lee como datos.
//
// Nada de esto puede tumbar el daemon: un binario que no existe, que sale con error
// o que tarda más de `timeoutMs` (se mata) se anota una vez como aviso.

import { execFile } from 'node:child_process';

export const NOTIFY_STATES = Object.freeze(['waiting', 'done']);
export const NOTIFY_LANGS = Object.freeze(['es', 'en']);
export const DEFAULT_NOTIFY = Object.freeze({
  enabled: false,
  states: NOTIFY_STATES,
  lang: 'es',
  sound: true,
  banner: true,
  cooldownMs: 10_000,
});
export const DEFAULT_TIMEOUT_MS = 10_000;
export const TITLE = 'claude-light';
/** Tope de largo del nombre del proyecto en el aviso. */
const MAX_PROJECT = 120;

// Texto del aviso en cada idioma de NOTIFY_LANGS: la frase de cada estado y el sujeto
// cuando la sesión no tiene proyecto.
const TEXTS = Object.freeze({
  es: Object.freeze({ waiting: 'necesita tu respuesta', done: 'terminó', noProject: 'Una sesión' }),
  en: Object.freeze({ waiting: 'needs your reply', done: 'finished', noProject: 'A session' }),
});
const MAC_SOUNDS = Object.freeze({
  waiting: '/System/Library/Sounds/Glass.aiff',
  done: '/System/Library/Sounds/Ping.aiff',
});
const LINUX_SOUNDS = Object.freeze({ waiting: 'dialog-information', done: 'complete' });

// El título y el texto llegan como argumentos del run handler: nunca se arma
// código AppleScript con ellos.
const APPLESCRIPT = [
  'on run argv',
  'display notification (item 2 of argv) with title (item 1 of argv)',
  'end run',
];

// Script fijo. Lee el texto de $env:CLAUDE_LIGHT_TITLE y $env:CLAUDE_LIGHT_BODY como
// datos (CreateTextNode / propiedades), y qué hacer de CLAUDE_LIGHT_BANNER y
// CLAUDE_LIGHT_SOUND (comparados con valores fijos).
const POWERSHELL = String.raw`
$ErrorActionPreference = 'Stop'
$title = $env:CLAUDE_LIGHT_TITLE
$body = $env:CLAUDE_LIGHT_BODY
if ($env:CLAUDE_LIGHT_SOUND -eq 'waiting') { [System.Media.SystemSounds]::Exclamation.Play() }
elseif ($env:CLAUDE_LIGHT_SOUND -eq 'done') { [System.Media.SystemSounds]::Asterisk.Play() }
if ($env:CLAUDE_LIGHT_BANNER -eq '1') {
  try {
    $null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
    $null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
    $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
    $texts = $xml.GetElementsByTagName('text')
    $null = $texts.Item(0).AppendChild($xml.CreateTextNode($title))
    $null = $texts.Item(1).AppendChild($xml.CreateTextNode($body))
    $audio = $xml.CreateElement('audio')
    $audio.SetAttribute('silent', 'true')
    $null = $xml.DocumentElement.AppendChild($audio)
    $appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
  } catch {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $icon = New-Object System.Windows.Forms.NotifyIcon
    $icon.Icon = [System.Drawing.SystemIcons]::Information
    $icon.BalloonTipTitle = $title
    $icon.BalloonTipText = $body
    $icon.Visible = $true
    $icon.ShowBalloonTip(5000)
    Start-Sleep -Seconds 5
    $icon.Dispose()
  }
}
if ($env:CLAUDE_LIGHT_SOUND) { Start-Sleep -Milliseconds 700 }
`;

const errText = (err) => (err instanceof Error ? err.message : String(err));

/** Nombre del proyecto apto para un argumento: sin bytes nulos y con un tope de largo. */
function cleanProject(project) {
  if (typeof project !== 'string') return null;
  const p = project.replaceAll('\u0000', '');
  if (p === '') return null;
  return p.length > MAX_PROJECT ? `${p.slice(0, MAX_PROJECT - 1)}…` : p;
}

/**
 * Texto del aviso en `lang`: «mi-proyecto: necesita tu respuesta», o «Una sesión
 * terminó» sin proyecto. Un idioma desconocido usa el castellano.
 */
export function messageFor(project, state, lang = DEFAULT_NOTIFY.lang) {
  const t = TEXTS[lang] ?? TEXTS[DEFAULT_NOTIFY.lang];
  const phrase = t[state] ?? state;
  const p = cleanProject(project);
  return { title: TITLE, body: p ? `${p}: ${phrase}` : `${t.noProject} ${phrase}` };
}

/**
 * Procesos a lanzar para un aviso: [{ cmd, args, env? }]. `env` son variables que se
 * suman al entorno del daemon.
 */
export function commandsFor(platform, { title, body, state, banner, sound }) {
  if (platform === 'darwin') {
    const cmds = [];
    // Tras los -e, osascript deja de leer opciones: el título (fijo) y el texto
    // llegan tal cual a argv aunque empiecen con «-».
    if (banner) cmds.push({ cmd: 'osascript', args: [...APPLESCRIPT.flatMap((l) => ['-e', l]), title, body] });
    if (sound && MAC_SOUNDS[state]) cmds.push({ cmd: 'afplay', args: [MAC_SOUNDS[state]] });
    return cmds;
  }
  if (platform === 'win32') {
    if (!banner && !sound) return [];
    return [
      {
        cmd: 'powershell.exe',
        args: ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL],
        env: {
          CLAUDE_LIGHT_TITLE: title,
          CLAUDE_LIGHT_BODY: body,
          CLAUDE_LIGHT_BANNER: banner ? '1' : '0',
          CLAUDE_LIGHT_SOUND: sound ? state : '',
        },
      },
    ];
  }
  // Linux y el resto: el sonido solo existe como pista del aviso.
  if (!banner) return [];
  const args = ['--app-name=claude-light'];
  if (sound && LINUX_SOUNDS[state]) args.push(`--hint=string:sound-name:${LINUX_SOUNDS[state]}`);
  args.push('--', title, body);
  return [{ cmd: 'notify-send', args }];
}

/** Lanzador por defecto: execFile sin shell, con timeout y SIGKILL. */
export function defaultRun(cmd, args, { env, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      {
        env: env ? { ...process.env, ...env } : process.env,
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        windowsHide: true,
        maxBuffer: 64 * 1024,
      },
      (err, stdout, stderr) => {
        if (!err) return resolve();
        if (err.code === 'ENOENT') return reject(new Error(`${cmd} no está instalado o no está en el PATH`));
        if (err.killed) return reject(new Error(`${cmd} tardó más de ${timeoutMs} ms y se cortó`));
        const detail = String(stderr || '').trim().split('\n')[0];
        reject(new Error(`${cmd} salió con código ${err.code ?? err.signal}${detail ? `: ${detail}` : ''}`));
      },
    );
  });
}

/**
 * Crea el notificador.
 *
 * opts:
 *   config     el objeto `notify` ya validado (ver config.js)
 *   platform   process.platform por defecto
 *   run        (cmd, args, { env, timeoutMs }) => Promise; por defecto defaultRun
 *   log, warn  funciones de log
 *   now        reloj en ms
 *   timeoutMs  tope de cada proceso
 *
 * Devuelve { update(snapshot), notify(project, state), close() }. `update` es
 * síncrono, no tira excepciones y lanza los procesos en segundo plano.
 */
export function createNotifier({
  config = DEFAULT_NOTIFY,
  platform = process.platform,
  run = defaultRun,
  log = () => {},
  warn = log,
  now = Date.now,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const cfg = { ...DEFAULT_NOTIFY, ...config };
  const states = new Set(cfg.states);
  const active = cfg.enabled && states.size > 0 && (cfg.banner || cfg.sound);
  const previous = new Map(); // id de sesión → estado en el snapshot anterior
  const lastShown = new Map(); // proyecto + estado → ms del último aviso
  const failing = new Set(); // comandos con un fallo ya anotado
  let closed = false;

  const safe = (fn, msg) => {
    try {
      fn(msg);
    } catch {
      // un log roto no debe cortar nada
    }
  };

  function launch({ cmd, args, env }) {
    let p;
    try {
      p = Promise.resolve(run(cmd, args, { env, timeoutMs }));
    } catch (err) {
      p = Promise.reject(err);
    }
    return p.then(
      () => {
        failing.delete(cmd);
      },
      (err) => {
        if (failing.has(cmd)) return;
        failing.add(cmd);
        safe(warn, `notificación: falló ${cmd}: ${errText(err)}`);
      },
    );
  }

  /** Muestra el aviso de `state` para `project`, salvo que esté en cooldown. */
  function notify(project, state) {
    if (!active || closed || !states.has(state)) return null;
    const key = `${project ?? ''}\u0000${state}`;
    const t = now();
    const last = lastShown.get(key);
    if (last !== undefined && t - last < cfg.cooldownMs) return null;
    lastShown.set(key, t);

    const { title, body } = messageFor(project, state, cfg.lang);
    const cmds = commandsFor(platform, { title, body, state, banner: cfg.banner, sound: cfg.sound });
    if (cmds.length === 0) return null;
    safe(log, `notificación: ${JSON.stringify(project ?? null)} → ${state} (${cmds.map((c) => c.cmd).join(', ')})`);
    return Promise.all(cmds.map(launch)).then(() => undefined);
  }

  function update(snap) {
    if (closed || !active) return;
    try {
      const seen = new Set();
      for (const s of snap.sessions) {
        seen.add(s.id);
        const before = previous.get(s.id);
        previous.set(s.id, s.state);
        if (before !== s.state) notify(s.project, s.state);
      }
      for (const id of previous.keys()) if (!seen.has(id)) previous.delete(id);
    } catch (err) {
      safe(warn, `notificación: ${errText(err)}`);
    }
  }

  return {
    update,
    notify,
    /** Si va a mostrar algo (activado, con estados y con aviso o sonido). */
    get active() {
      return active;
    },
    close() {
      closed = true;
      previous.clear();
    },
  };
}
