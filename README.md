# Claude Light

**English** · [Español](README.es.md)

A status light for Claude Code sessions. It shows on screen, and optionally on RGB
hardware, whether a session is working, waiting for you, or done. Runs on macOS
and Windows.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/img/states-light.png">
    <img src="docs/img/states-dark.png" alt="The light in its four states: idle (dim grey), working (blue), waiting (amber) and done (green)" width="538">
  </picture>
</p>

| State     | Colour          | When |
|-----------|-----------------|------|
| `working` | blue, pulsing   | a session is working |
| `waiting` | amber           | it needs a permission or your answer |
| `done`    | green           | it finished; back to `idle` after 10 s |
| `idle`    | dim grey        | nothing going on |

With several sessions open, the light shows the most urgent one
(`waiting > working > done > idle`), or only the sessions of one project if you
ask it to.

> Unofficial community project. Not affiliated with or endorsed by Anthropic.

## Contents

- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Quick start](#quick-start)
  - [Download](#download)
  - [Run it from the repo](#run-it-from-the-repo)
  - [Hooks](#hooks)
- [CLI](#cli)
- [Desktop widget (Electron)](#desktop-widget-electron)
- [Native widgets (Hammerspoon / AutoHotkey)](#native-widgets-hammerspoon--autohotkey)
- [Hardware lights](#hardware-lights)
- [Notifications](#notifications)
- [Start at login](#start-at-login)
- [Configuration](#configuration)
- [HTTP API](#http-api)
- [Security and privacy](#security-and-privacy)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Releases](#releases)
- [License](#license)

## How it works

```
Claude Code hooks ──HTTP──▶ local daemon (127.0.0.1:7777)
                              ├─ SSE  /events ──▶ Electron widget (option A)
                              ├─ GET  /state  ──▶ native widgets (option B)
                              └─ hardware adapters (WLED, OpenRGB, Home Assistant…)
```

- **Hooks** send each session event to the daemon. They use a short timeout and
  fail silently: if the daemon is down, your session is not affected.
- The **daemon** (Node.js, built-in modules only) keeps one state per session and
  publishes the global one.
- **Widgets** and **adapters** show it. You can use several at once.

In the [downloadable app](#download), the daemon, the light and the tray menu run
in a single Electron process, and the hook is a small executable written in Go.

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

## Requirements

With the [downloadable app](#download) you only need Claude Code: Node.js is not
required. To run it from the repo:

- Node.js 20 or later for the daemon and the installers.
- Node.js 22.12 or later to install the Electron widget.
- Optional: [Hammerspoon](https://www.hammerspoon.org) (macOS) or
  [AutoHotkey v2](https://www.autohotkey.com) (Windows) for the native widgets.

## Quick start

### Download

The app is for people who do not have Node.js. Get it from the
[releases page](https://github.com/rapabru/claude-light/releases). The
executables are there since 0.5.0.

| File | For |
|------|-----|
| `claude-light-<version>-win-x64-setup.exe` | Windows, installer: installs the app for your user and adds it to the Start menu |
| `claude-light-<version>-win-x64-portable.exe` | Windows, portable: runs as it is, without installing. It unpacks on every start, so it takes several seconds to open |
| `claude-light-<version>-mac-arm64.dmg` | Mac with Apple Silicon (M1 or later): open it and drag the app to Applications |
| `claude-light-<version>-mac-x64.dmg` | Mac with an Intel processor: the same |

Each Mac build also comes as a `.zip` with the same app.

**The builds are not signed** with a developer certificate, so the system warns
you the first time. Only open files you downloaded from the releases page.

- **Windows**, "Windows protected your PC": **More info → Run anyway**.
- **macOS 14 or earlier**: right-click (or Control-click) the app → **Open** →
  **Open**.
- **macOS 15 or later**: try to open the app once, then go to **System Settings →
  Privacy & Security** and click **Open Anyway**.

More detail: [docs/en/troubleshooting.md](docs/en/troubleshooting.md#windows-protected-your-pc).

The app has no main window and no Dock or taskbar icon: it shows the light and an icon
in the menu bar (macOS) or the tray (Windows). **Its menu is in Spanish.** On the
first run it asks **¿Conectar con Claude Code?** (Connect to Claude Code?), with
**Ahora no** (Not now) and **Conectar** (Connect). It never adds hooks unless you
accept, and it does not ask if claude-light hooks are already there.

You can also do it later from the menu:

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
[troubleshooting](docs/en/troubleshooting.md#the-light-stays-blue-after-i-interrupted-with-esc).

Claude Code sessions that were already open may need a restart. On a Mac, move
the app to Applications before you turn on **Abrir al iniciar sesión**. Where the
app keeps its data and how to uninstall it:
[docs/en/packaging.md](docs/en/packaging.md).

### Run it from the repo

Clone the repo (or download the source code of a
[release](https://github.com/rapabru/claude-light/releases)), then, from its
folder:

```bash
npm start                  # 1. start the daemon on http://127.0.0.1:7777
npm run install-hooks      # 2. add the hooks to ~/.claude/settings.json (with a backup)
npm run widget:install     # 3. once: install Electron inside widget-electron/
npm run widget             #    and show the light
```

Open a new Claude Code session and send a prompt: the light turns blue.

You can try it without hooks:

```bash
curl http://127.0.0.1:7777/state/working
curl http://127.0.0.1:7777/state
```

The light is also a web page: open `http://127.0.0.1:7777/widget` in a browser.

### Hooks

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
sessions come back with their next event. All commands take `--port <n>`; by default they use the daemon's port
(`config.json` or `CLAUDE_LIGHT_PORT`). If the daemon is not running, they say
so and exit with code 1.

The CLI also reaches the [packaged app](docs/en/packaging.md) on macOS and
Windows. If you chose no port (no `--port`, `CLAUDE_LIGHT_PORT`,
`CLAUDE_LIGHT_CONFIG` or `port` in the repo's `config.json`) and the default one
refuses the connection, it tries the port in the app's `config.json`, checks that
claude-light answers there and says so in one line on stderr. It does not find an
app opened with `--user-data-dir`.

## Desktop widget (Electron)

<p align="center">
  <img src="docs/img/pulse.gif" alt="The light pulsing while a session works" width="137">
</p>

A borderless round light in a corner of the screen: always on top (also over
full-screen apps), on every desktop, with no Dock or taskbar icon. Clicks go
through it, so it never covers what is underneath. If the daemon stops, the light
dims and reconnects by itself when the daemon is back.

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

The [downloadable app](#download) has this same menu plus the connection items.

<p align="center">
  <img src="docs/img/sizes.png" alt="The light in sizes 24, 32, 48, 64 and 96 px" width="560">
</p>

Preferences are kept in `prefs.json` in the app data folder
(`~/Library/Application Support/claude-light-widget` on macOS,
`%APPDATA%\claude-light-widget` on Windows). The port comes from `config.json`
or `CLAUDE_LIGHT_PORT`, like the daemon's. The downloadable app uses its own
folder, `claude-light`
([where the data is](docs/en/packaging.md#where-the-data-is)).

To try it without touching your saved preferences or the widget that is already
open, run it against another daemon with its own data folder:

```bash
CLAUDE_LIGHT_PORT=7790 node daemon/index.js
cd widget-electron
CLAUDE_LIGHT_PORT=7790 npx electron . --user-data-dir=/tmp/claude-light-test
```

On Windows 11 (2026-12-04) it was checked and works, including start at login
with this widget. Still to check by hand: the tray menu, a real click and a real
session start, plus the Display submenu with two monitors and that it stays on
top of a full-screen video.

## Native widgets (Hammerspoon / AutoHotkey)

Lightweight alternatives that do not need Electron: a Hammerspoon script for
macOS (`widget-native/mac/init.lua`) and an AutoHotkey v2 script for Windows
(`widget-native/win/claude-light.ahk`). They poll `GET /state` every second,
pulse while working, dim if the daemon does not answer and recover by
themselves. Port, project, corner, size, margin, interval and colours are set
at the top of each file. They can run next to the Electron widget: by default
they sit in the bottom-right corner.

Install, test and uninstall steps: [docs/en/native-widgets.md](docs/en/native-widgets.md).

## Hardware lights

The daemon can also drive physical lights:

| Adapter | Device | How |
|---------|--------|-----|
| `wled` | LED strips running [WLED](https://kno.wled.ge) | HTTP JSON API; breathing effect while working |
| `openrgb` | keyboards, mice, RAM… through [OpenRGB](https://openrgb.org) | OpenRGB SDK server over TCP |
| `homeassistant` | anything in [Home Assistant](https://www.home-assistant.io) | webhook |
| templates | Philips Hue, Govee (LAN), Luxafor | disabled examples to start from |

Add them to the `adapters` list in `config.json`; `config.example.json` has one
disabled example of each. Each adapter can follow a single project
(`"project"`) and use its own colours (`"colors"`). A misconfigured or
unreachable adapter is logged and skipped; the rest keep working.

```bash
node daemon/index.js --dry-run                    # log what would be sent, no network
node daemon/index.js --config /path/config.json   # use another config file
node daemon/index.js --log-file logs/daemon.log   # log to a file that rotates by size
node scripts/fake-hardware.js --config-out /tmp/cl.json   # fake devices to try it out
```

Details for each adapter and what to check with real hardware:
[docs/en/hardware.md](docs/en/hardware.md).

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

More: [docs/en/autostart.md](docs/en/autostart.md).

## Configuration

Copy `config.example.json` to `config.json` and edit it. `config.json` is not
tracked by git, because it may hold IP addresses or tokens from your network.

The downloadable app does not read the repo's `config.json`: it has its own, in
its data folder. It is not created for you and nothing is migrated; start from
[config.example.json](config.example.json). Restart the app after editing it.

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

Full contract: [docs/en/http-contract.md](docs/en/http-contract.md). How the hooks map to states:
[docs/en/hooks-reference.md](docs/en/hooks-reference.md).

## Security and privacy

- The daemon binds to `127.0.0.1` and rejects cross-site requests (it checks
  `Origin`, `Host` and `Sec-Fetch-Site`).
- Nothing leaves your machine except the calls you configure to your own
  hardware.
- The events carry the text of your prompts, so before sending one the hook
  checks that claude-light is the one listening (`GET /health`). This protects
  you if another program takes the port by mistake, not from one that pretends to
  be claude-light.
- The daemon uses Node built-in modules only, with no runtime dependencies.
  Electron is only needed by the optional widget and is bundled in the
  downloadable app.
- The downloadable builds are not signed with a developer certificate.
- Hooks never block or break a session: short timeout, and they always exit 0.
- Report security problems privately: see [SECURITY.md](SECURITY.md).

## Troubleshooting

The commands below are for the repo. For the app (system warnings, antivirus,
taken port), see [docs/en/troubleshooting.md](docs/en/troubleshooting.md#windows-protected-your-pc).

- **The light stays grey.** Check that the daemon is running
  (`curl http://127.0.0.1:7777/health`) and that the hooks are installed
  (`npm run install-hooks -- --dry-run`). Sessions that were already open when
  you installed the hooks may need a restart.
- **The light is dimmed.** The widget cannot reach the daemon. Start it with
  `npm start`, or set it to start at login.
- **Port 7777 is taken.** Choose another one in `config.json` or with
  `CLAUDE_LIGHT_PORT`, and run `npm run install-hooks` again.
- **Nothing on the hardware.** Run the daemon in a terminal and read the log:
  each adapter says why it was skipped. Try `scripts/fake-hardware.js` first.
- **After moving the repo**, run `npm run install-hooks` and, if you use it,
  `npm run install-autostart` again.

More cases, with symptoms and fixes: [docs/en/troubleshooting.md](docs/en/troubleshooting.md).

## Development

```bash
npm test     # node:test, no extra dependencies
```

To build the downloadable app:
[docs/en/packaging.md](docs/en/packaging.md#building-it).

The roadmap is in [PLAN.md](PLAN.md) and the changes in
[CHANGELOG.md](CHANGELOG.md). Tested by hand on macOS and, on Windows 11, the
Electron and AutoHotkey widgets and autostart with the Electron widget. Still to
check by hand on Windows: the tray menu, a real click and a real session start.

## Releases

Versions follow [Semantic Versioning](https://semver.org). Each version is a git
tag (`v0.2.0`) and a [GitHub release](../../releases) whose notes come from
[CHANGELOG.md](CHANGELOG.md). Since 0.5.0, releases also carry the downloadable
app.

## License

[MIT](LICENSE)
