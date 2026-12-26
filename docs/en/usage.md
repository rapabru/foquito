English · [Español](../uso.md)

# Using claude-light

How to install it and get started: [README](../../README.md).

- [The app's menu](#the-apps-menu)
- [The light](#the-light)
- [Hooks from the repo](#hooks-from-the-repo)
- [CLI](#cli)
- [Notifications](#notifications)
- [Start at login](#start-at-login)
- [Configuration](#configuration)
- [HTTP API](#http-api)
- [The repo folders](#the-repo-folders)

## The app's menu

The app has no main window and no Dock or taskbar icon: it shows the light and an
icon in the menu bar (macOS) or the tray (Windows). On the first run it offers to
connect to Claude Code, unless claude-light hooks are already there. You can also
do it later from the menu, which is in Spanish:

| Menu item (Spanish) | Meaning |
|---------------------|---------|
| **Conectar con Claude Code** | Connect to Claude Code: adds the hooks to `settings.json` (with a backup), leaving other hooks alone |
| **Desconectar** | Disconnect: removes the claude-light hooks |
| **Abrir al iniciar sesión** | Open at login |
| **Abrir la carpeta de configuración** | Open the settings folder |

A line above them shows the connection:

| Status line (Spanish) | Meaning |
|-----------------------|---------|
| **Claude Code: conectado** | connected |
| **Claude Code: conectado a medias** | partly connected: a hook or the hook executable is missing, or they point to another port |
| **Claude Code: conectado por otra instalación** | connected by another install, for example the repo's |
| **Claude Code: sin conectar** | not connected |
| **Claude Code: no pude leer settings.json** | `settings.json` could not be read |

If it is connected but without the `Interrupt` hook, another line shows below,
depending on the cause:

- There is an old version: **Al cancelar, la luz tarda en apagarse: actualizá Claude Code a la 2.1.335 o más nueva**
  (cancelling takes a while to turn the light off: update Claude Code to 2.1.335
  or later).
- No `claude` was found, or one did not answer (and none is old):
  **Al cancelar, la luz tarda en apagarse: no pude ver qué versión de Claude Code tenés**
  (cancelling takes a while to turn the light off: I could not tell which version
  of Claude Code you have).

The version is checked when the app opens and when it connects. You do not need
to reopen the app after updating: while the line shows, hovering the icon checks
again, at most once a minute, and once the hook can be added the app adds it and
the line goes away. More in
[troubleshooting](troubleshooting.md#the-light-stays-blue-after-i-interrupted-with-esc).

Claude Code sessions that were already open may need a restart. On a Mac, move
the app to Applications before you turn on **Abrir al iniciar sesión**. Where the
app keeps its data and how to uninstall it:
[docs/en/packaging.md](packaging.md).

## The light

<p align="center">
  <img src="../img/pulse.gif" alt="The light pulsing while a session works" width="137">
</p>

A borderless round light in a corner of the screen: always on top (also over
full-screen apps), on every desktop, with no Dock or taskbar icon. Clicks go
through it, so it never covers what is underneath.

At rest it is grey, with a light rim. If it cannot reach the daemon, at startup or
because the daemon stopped, it is an empty dashed ring, and it reconnects by
itself when the daemon is back. The [native widgets](native-widgets.md) dim instead.

The menu bar or tray icon is a light bulb: violet at rest, the colour of the state
when something is going on, and empty and grey with no connection. If you pick your
own colour for the resting state, it uses that one.

Everything is set from its menu bar (macOS) or tray (Windows) icon. The menu is
in Spanish:

- what it is watching and its current state;
- **Mostrar la luz** (Show the light);
- **Mirar** (Watch): **Todas las sesiones** (all sessions) or one active project;
- **Esquina** (Corner, 4 positions) and **Tamaño** (Size);
- **Colores** (Colours): the one for each state, **En reposo** (idle),
  **Trabajando** (working), **Esperando** (waiting) and **Terminó** (done), from a
  palette or with **Otro…** (Other…), which opens a free colour picker. They
  change only the widget's light and its icon; the hardware keeps the ones in
  `config.json`. **Volver a los de config.json** (Back to config.json) removes
  your own;
- **Pantalla** (Display), with more than one monitor (if that monitor goes away,
  the light moves back to the main one);
- **Salir** (Quit).

The [downloadable app](../../README.md#download) has this same menu plus the connection items.

<p align="center">
  <img src="../img/sizes.png" alt="The light in sizes 24, 32, 48, 64 and 96 px" width="560">
</p>

Preferences are kept in `prefs.json` in the app data folder
(`~/Library/Application Support/claude-light-widget` on macOS,
`%APPDATA%\claude-light-widget` on Windows). The port comes from `config.json`
or `CLAUDE_LIGHT_PORT`, like the daemon's. The downloadable app uses its own
folder, `claude-light`
([where the data is](packaging.md#where-the-data-is)).

To try it without touching your saved preferences or the widget that is already
open, run it against another daemon with its own data folder:

```bash
CLAUDE_LIGHT_PORT=7790 node daemon/index.js
cd widget-electron
CLAUDE_LIGHT_PORT=7790 npx electron . --user-data-dir=/tmp/claude-light-test
```

## Hooks from the repo

These commands are for the repo. The app connects from its tray menu.

```bash
npm run install-hooks      # merges its own hooks, keeps everything else
npm run uninstall-hooks    # removes only what it added
```

Options: `--dry-run` (show what would change), `--settings <path>` and
`--port <n>`. The backup sits next to the file as
`settings.json.claude-light-<date>.bak`. The hooks run
`node installer/claude-light-hook.mjs`, so if you move the repo, run
`npm run install-hooks` again.

On macOS and Linux, saving keeps the permissions of `settings.json`; if it did
not exist, only you can read the new one.

## CLI

`claude-light` reads and sets the state from the terminal. Run it with
`npm run cli -- <command>` or `node bin/claude-light.js <command>` (after
`npm link`, just `claude-light`):

```bash
npm run cli -- status                    # global state and sessions: project, state, how long ago
npm run cli -- status --project my-app   # only that project (--json prints the raw JSON)
npm run cli -- set waiting               # set a state by hand: idle, working, waiting or done
npm run cli -- clear                     # remove the session set left behind (--all: every session)
npm run cli -- test                      # idle → working → waiting → done, 2 s each (--delay <ms>)
```

`test` goes through the daemon with its own session (`cli-test`), so every
widget and hardware light shows each colour. When it ends, or if you press
Ctrl+C, it closes that session and leaves everything as it was. `set` uses the
`manual` session unless you pass `--session-id <id>` (and `--cwd <path>` to give
it a project); like any other session, it goes away after 30 minutes without
events, or at once with `clear` (`clear --session-id <id>` for another one).
`clear --all` removes every session, for example after a crash; Claude Code
sessions come back with their next event.

All commands take `--port <n>`; by default they use the daemon's port
(`config.json` or `CLAUDE_LIGHT_PORT`). If the daemon is not running, they say so
and exit with code 1.

The CLI also reaches the [packaged app](packaging.md) on macOS and
Windows. If you chose no port (no `--port`, `CLAUDE_LIGHT_PORT`,
`CLAUDE_LIGHT_CONFIG` or `port` in the repo's `config.json`) and the default one
refuses the connection, it tries the port in the app's `config.json`, checks that
claude-light answers there and says so in one line on stderr. It does not find an
app opened with `--user-data-dir`.

## Notifications

The daemon can also show a system notification and play a sound when a session
moves to `waiting` or `done`, with the project name and the state: for example
`my-project: needs your reply`. It is off by default; turn it on in
`config.json`:

```json
"notify": { "enabled": true, "states": ["waiting", "done"], "lang": "en", "sound": true, "banner": true, "cooldownMs": 10000 }
```

`lang` sets the language of the text: `"en"` (`needs your reply`, `finished`)
or `"es"` (`necesita tu respuesta`, `terminó`), which is the default.

| System | Notification | Sound |
|--------|--------------|-------|
| macOS | `osascript` | `afplay` (Glass for `waiting`, Ping for `done`) |
| Windows | PowerShell toast (tray balloon as a fallback) | system sounds |
| Linux | `notify-send`, if installed | sound hint to the notification server |

The same project and state are not announced twice within `cooldownMs`. If a
command is missing or fails, the daemon logs a warning once and carries on. On
macOS, the first notification may ask for permission for Script Editor or
`osascript` (System Settings → Notifications).

## Start at login

With the downloadable app, use **Abrir al iniciar sesión** (Open at login) in its
menu. These commands are for the repo:

```bash
npm run install-autostart                        # start the daemon at login
npm run install-autostart -- --widget electron   # and the Electron widget too
npm run uninstall-autostart                      # remove it
```

On macOS it uses `launchd` agents (`~/Library/LaunchAgents/local.claude-light.*.plist`).
On Windows it uses a scheduled task at logon with no console window, or with
`--method startup` a launcher in the Startup folder. Options: `--dry-run` (print
files and commands, change nothing), `--widget electron|none` (default `none`),
`--node <path>`, and on Windows `--restart` (close what is running and start the
new one now, without logging out). The daemon writes `logs/daemon.log` and rotates it by size
(`--log-file`), errors included; anything that fails before that log opens
(node not starting, a mistyped option) goes to `logs/daemon-salida.log`. The
widget logs to `logs/widget.log`. Install it
from the folder where the repo will stay, and reinstall if you move it or change
your Node version. Hammerspoon and AutoHotkey have their own start-up mechanism.

More: [docs/en/autostart.md](autostart.md).

## Configuration

Copy `config.example.json` to `config.json` and edit it. `config.json` is not
tracked by git, because it may hold IP addresses or tokens from your network.

The downloadable app does not read the repo's `config.json`: it has its own, in
its data folder. It is not created for you and nothing is migrated; start from
[config.example.json](../../config.example.json). Restart the app after editing it.

| Key | Default | Meaning |
|-----|---------|---------|
| `port` | `7777` | daemon port (also `CLAUDE_LIGHT_PORT`) |
| `doneToIdleMs` | `10000` | how long `done` lasts |
| `sessionTimeoutMs` | `1800000` | forget a session that has been silent this long |
| `staleWorkingMs` | `600000` | drop a `working` that never finished |
| `idlePromptIsWaiting` | `false` | treat the idle-prompt reminder as `waiting` |
| `colors` | as in the pictures | one colour per state (the Electron widget can override them from its **Colours** menu, only in that widget and its icon) |
| `adapters` | none | hardware lights |
| `logFile` | `null` (console) | write the log to this file, rotated by size; relative to `config.json`. `--log-file <path>` wins |
| `logMaxBytes` | `1048576` | rotate the log file past this size (1 MB) |
| `logFiles` | `5` | old files kept: `daemon.log.1` … `daemon.log.5` |
| `notify.enabled` | `false` | system notification and/or sound on state changes ([Notifications](#notifications)) |
| `notify.states` | `["waiting", "done"]` | which states to announce |
| `notify.banner` / `notify.sound` | `true` / `true` | show the notification / play the sound |
| `notify.cooldownMs` | `10000` | minimum gap before repeating the same project and state |

## HTTP API

The daemon listens on `127.0.0.1` only.

| Method and path | What it does |
|-----------------|--------------|
| `POST /hook` | receives hook events |
| `GET /state` | global state and sessions as JSON (`?project=` to filter) |
| `GET` or `POST /state/:state` | set a state by hand (`idle`, `working`, `waiting`, `done`) |
| `GET /events` | Server-Sent Events stream (`?project=` to filter) |
| `GET /widget` | the light as an HTML page (`?size=`, `?project=`) |
| `GET /health` | liveness check |

Full contract: [docs/en/http-contract.md](http-contract.md). How the hooks map to states:
[docs/en/hooks-reference.md](hooks-reference.md).

## The repo folders

```
daemon/              server, state machine and hardware adapters
widget-electron/     option A: cross-platform desktop widget
widget-native/mac/   option B: Hammerspoon
widget-native/win/   option B: AutoHotkey v2
installer/           hooks and start-at-login installers
hook/                the event hook in Go, for the downloadable app
packaging/           builds the downloadable app
scripts/             fake hardware for testing
docs/                HTTP contract, hooks, hardware, start at login, packaging (English in docs/en/)
```
