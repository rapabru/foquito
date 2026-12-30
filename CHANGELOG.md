# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org).

## [Unreleased]

## [0.7.0] - 2026-12-30

### Changed
- The project is now called Foquito (formerly claude-light). The app, the
  `foquito` command, the `FOQUITO_*` environment variables, the data folder
  (`foquito`), the hook, the autostart entries and the `name` in `/health` all
  change with it. Nothing is migrated and the old names are no longer read.
  Foquito is a separate app: it does not take over Claude Light's settings or
  remove its hooks. Before connecting Foquito, disconnect and close Claude Light.
  While Claude Light holds the port, Foquito shows a dashed ring and cannot
  connect; open it again after closing the old one. Hooks left behind stay in
  `settings.json` next to Foquito's and send it nothing. See
  [Coming from Claude Light](docs/en/packaging.md#coming-from-claude-light).
- New README design, in English and Spanish: the light shown in context, the five
  states in one table, a download button and the secondary details folded.

## [0.6.0] - 2026-12-29

### Added
- The packaged apps include a `THIRD_PARTY_NOTICES` file with the license notices
  of the Go runtime in the hook and of the Windows installer components.
- A security policy (`SECURITY.md`): report vulnerabilities privately through
  GitHub.
- The CLI (`status`, `set`, `clear`, `test`) finds the packaged app's daemon on
  macOS and Windows: if no port was chosen and the default one refuses the
  connection, it tries the port in the app's own `config.json`, checks that a
  claude-light answers there and says so in one line on stderr.
- A manual `Package` workflow that builds the macOS and Windows executables
  without publishing anything.

### Changed
- The tray menu's note about cancelling now gives the cause: an older Claude Code,
  or no `claude` found or one that did not answer. While it shows, hovering the
  tray icon checks again, at most once a minute, so there is no need to reopen the
  app after updating.
- The light is visible on dark backgrounds: at rest it has a light grey border, and
  with no daemon it is an empty dashed ring, the same when the app starts as when
  the daemon stops.
- The menu bar and tray icon is now a light bulb: violet at rest, the colour of the
  state when something is going on, and empty and grey with no daemon. The app icon
  is the same violet bulb.
- On Windows, `install-autostart` without `--widget electron` now says so when it
  removes a widget that was installed, and gives the exact command to keep it.
- The GitHub Actions used by CI and releases are pinned to commit SHAs.
- The documentation in Spanish now uses `vos` (Rioplatense Spanish).
- The Windows installer and portable executable no longer include `elevate.exe`,
  which the app did not use.
- Spanish console messages that still used «tú» forms now use «vos» (port
  already in use, usage error, daemon not running).

### Fixed
- The CLI no longer hangs if what listens on the port answers with a
  `101 Switching Protocols`.
- The CLI, the widget and the app no longer talk to the local daemon through an
  HTTP proxy when Node's built-in proxy support is on (`NODE_USE_ENV_PROXY=1` or
  `--use-env-proxy` with `HTTP_PROXY`, Node 22.21 / 24.5 or later): the CLI and
  the widget could not reach the daemon.
- A `claude` that does not answer and ignores SIGTERM no longer keeps the version
  check waiting for more than 5 s. When the check times out or is interrupted,
  whatever a `claude` wrapper script launched is closed too, instead of being left
  running. With a `claude.cmd` on Windows, the check works from folders with any
  character in their name and Node no longer prints the DEP0190 warning.
- An empty or truncated `claude` executable no longer makes `install-hooks` fail
  with a stack trace: it counts as one that did not answer.
- Disconnecting or quitting the app while it checks the version no longer lets a
  pending connection write `settings.json` afterwards.
- `install-hooks` and `uninstall-hooks` now reject `--settings` and `--port`
  without a value (exit code 2) and write nothing. Before, `--settings` without a
  path changed the default `settings.json`.
- While `settings.json` is being saved, its temporary file is never readable by
  more users than the file itself. The file keeps its permissions, and a new one
  is readable only by you (macOS and Linux).
- Connecting the app to Claude Code, or updating its hooks at startup, no longer
  discards a change another program makes to `settings.json` while the hook
  executable is being copied.
- With the daemon on port 80, requests whose `Host` or `Origin` leaves the port
  out are no longer rejected with `403`, and the app recognizes the widget page as
  its own.
- `/events` now cuts off a client with more than 1 MB pending, so one that stops
  reading no longer makes the daemon's memory grow without limit; when it
  reconnects it gets the current state.
- With no daemon, screen readers no longer hear the light's last state: the label
  says there is no connection.
- `claude-light --help` now says that, with no port chosen, the CLI also tries the
  app's port.
- On Windows, `install-autostart --restart` and `uninstall-autostart` warn when a
  daemon, widget or launcher may be running as administrator or as another user
  (Windows hides its command line), instead of saying nothing was running. They do
  not close it.
- On Windows, `install-autostart --restart` with a change of `--method` no longer
  says there was no launcher or daemon running right after closing them.

## [0.5.1] - 2026-12-25

### Added
- The app's tray menu now says when cancelling will not turn the light off right
  away: it is connected to Claude Code but without the `Interrupt` hook, because
  no Claude Code 2.1.335 or later was found, or an older one is installed too.
  The note is not shown while the version is still being checked.

### Changed
- CI also runs the tests on Node 24 and 26.
- Shorter README, in English and Spanish: what it does, how to install it and where
  to read more. The details moved to `docs/en/usage.md` and `docs/uso.md`.

### Fixed
- The Node event hook no longer sends the event to an HTTP proxy when Node's
  built-in proxy support is on (`NODE_USE_ENV_PROXY=1` or `--use-env-proxy` with
  `HTTP_PROXY`, Node 22.21 / 24.5 or later): the text of your prompts was
  addressed to 127.0.0.1 but went through the proxy.
- On Windows, `uninstall-autostart` now closes the Startup folder's launcher
  before the program it runs. Before, the launcher stayed asleep for up to 30 s,
  and reinstalling right away with `--method startup` found it "already running"
  and started nothing.
- On Windows, when `schtasks /Run` fails, `install-autostart` no longer says it
  started that component: the summary names it, says it starts at the next login
  and gives the command to retry.
- On Windows, `install-autostart --restart` with the `task` method now reports the
  launcher it closed instead of saying nothing was running, and if it cannot
  close the launcher it leaves the program running, as with `startup`.

## [0.5.0] - 2026-12-23

### Added
- `install-autostart --restart` applies a change on Windows right away, without
  logging out. For each requested component it closes what is running and then
  starts the new one: with the `startup` method, first the `wscript.exe` running
  its `.vbs` and then this repo's `node.exe` or `electron.exe` (the other way
  round, the launcher would start the program again); with the `task` method,
  `schtasks /End`, the program that `/End` leaves running, and `schtasks /Run`.
  The output lists what it closed and that it started the new one, and
  `--dry-run` shows the closing steps before the start. If PowerShell fails to
  list the processes or to close the program, it warns and starts anyway; if it
  cannot close the launcher, it says so and starts nothing (with the `startup`
  method it also leaves the program running). On macOS the flag is accepted and
  changes nothing, since reinstalling already restarts (`bootout` +
  `bootstrap`). Without `--restart`, the "already running" message now suggests
  it.
- Standalone desktop app for people without Node: a `dmg`/`zip` for macOS (Apple
  silicon and Intel) and an installer or portable `.exe` for Windows. One process
  runs the daemon, the light and the tray menu; if a claude-light daemon already
  owns the port, the app uses that one.
- The app's tray menu connects to and disconnects from Claude Code (with a backup
  of `settings.json`, leaving other hooks alone), starts the app at login and
  opens the settings folder. On first run it offers to connect and never installs
  hooks unasked.
- The event hook also exists as a small standalone program written in Go
  (`hook/`), for the packaged app, so it does not need Node. It behaves like
  `claude-light-hook.mjs`, which stays for people who run the repo, and takes
  about 5 ms per event instead of 40 on an Apple Silicon Mac. The installer code
  recognises both kinds of hook, so installing one replaces the other.
- `npm --prefix packaging run dist:mac` / `dist:win` build the packages, and
  `build-hook` builds the hook alone for macOS (arm64 and x64) and Windows (x64).
- Releases carry the packaged apps, and CI tests the Go hook on macOS, Windows
  and Linux.

### Changed
- The daemon can now run inside another Node process: `startDaemon` in
  `daemon/run.js` starts it and returns `{ port, store, close() }`, and
  `loadConfig({ dataDir })` keeps `config.json` and `logs/` in a data folder.
  `node daemon/index.js` behaves as before.
- The event hook asks `GET /health` first and sends the event only if
  claude-light answers, so another program that took the port no longer receives
  your prompts. Both requests share the same 1-second limit as before.

### Fixed
- Cancelling a request (Esc, or Esc at a permission prompt) now turns the light
  off right away instead of leaving it on `working` for up to 10 minutes. It uses
  the `Interrupt` hook event, added only if every Claude Code found is 2.1.335 or
  later, because older versions can reject a `settings.json` that names it. The app
  adds it on its own; with the repo, run `npm run install-hooks` again.
- The installer and the app no longer replace a symlinked `settings.json` (for
  example, one kept in a dotfiles folder) with a regular file: they write to the
  file the link points to and leave the link in place.
- On Windows, reinstalling without a component that was installed (for example
  without `--widget electron`) now also closes it, launcher first, as macOS
  already did; a widget you opened by hand without ever installing its autostart
  is left alone. With the `task` method, `install-autostart` no longer says it
  started something when the task was already running.
- Switching `install-autostart` between `--method task` and `--method startup`
  on Windows no longer leaves two launchers running for a while. It now stops
  the old method's launcher and program and removes its task or Startup `.vbs`
  before starting the new one; before, it started the new one first.
- The grey "no daemon" circle on the Electron widget's offline page now fades
  in after a 400 ms delay, so it no longer flashes for a moment on a cold start
  while the widget is still connecting to the daemon. With reduced motion it
  appears after the same delay, without the fade.

## [0.4.0] - 2026-12-08

### Added
- Colours menu in the Electron widget: pick the colour of each state (idle,
  working, waiting, done) from a palette or with a free colour picker. They are
  saved in the widget's preferences and change only the widget's light and tray
  icon; the daemon and the hardware keep the colours in `config.json`.

### Changed
- The CI workflow can also be started by hand on any branch
  (`workflow_dispatch`); `docs/releasing.md` explains how.
- The English and Spanish docs now say the same things.

### Fixed
- `install-autostart --method startup` on Windows run twice in a row no longer
  leaves two launchers. Before starting the `.vbs`, it checks whether a
  `wscript.exe` is already running that same file (full path, any case or slash)
  and, if so, writes the new `.vbs` but does not start another one, as the
  scheduled task does with `IgnoreNew`. The output says it was already running
  and that the new one takes effect at the next login. If PowerShell fails, it
  warns and starts it anyway.

## [0.3.1] - 2026-12-06

### Fixed
- `uninstall-autostart` on Windows now closes the daemon and the Electron widget
  that are running, as `launchctl bootout` does on macOS. Before, they kept
  running (each with its `cmd.exe`) until you logged out. It ends the tasks,
  closes the `node.exe` and `electron.exe` processes whose command line has this
  repo's `daemon\index.js` or `widget-electron` (also ones started by hand), and
  deletes the `.vbs` launchers right away so they do not start them again. The
  output says what it closed; if PowerShell fails, it warns and the uninstall
  goes on.
- Troubleshooting docs: the Startup folder method does retry when the process
  dies with an error (it said it did not), and the "no such file or directory"
  from `npm run …` outside the repo folder is explained, along with why the
  "Uninstall by hand" commands do not work in Git Bash.

## [0.3.0] - 2026-12-04

### Added
- `claude-light` command line (`npm run cli`): `status` shows the global state
  and each session (`--json`, `--project`), `set <state>` sets a state by hand,
  `clear` removes the session `set` left behind (or another with `--session-id`,
  or all of them with `--all`), and `test` steps through every colour via the daemon, so the widgets and all
  connected hardware show it, then removes its test session (also on Ctrl+C).
- Rotating log for the daemon: `--log-file <path>` (or `logFile` in
  `config.json`) writes to a file that rotates by size (`logMaxBytes`, 1 MB by
  default; `logFiles`, 5 old files by default).
- Optional desktop notification and sound when a session needs you (`waiting`)
  or has finished (`done`): `notify` in `config.json`, off by default. Uses
  `osascript` and `afplay` on macOS, PowerShell on Windows and `notify-send` on
  Linux, always without a shell. The same project and state are not repeated
  within `cooldownMs` (10 s by default). The text can be in Spanish or English
  (`"lang": "es"` or `"en"`; Spanish by default).
- Optional software pulse for OpenRGB while working: `"pulse": true` (and
  `pulsePeriodMs`, 1600 by default) in the `openrgb` adapter. The SDK direct mode
  has no breathing effect, so the daemon sends the colour at 15 frames per
  second with a cosine curve down to 30 % brightness.
- English versions of the detailed docs in `docs/en/` (hardware, start at login,
  HTTP contract, hooks, native widgets) and a troubleshooting guide in English
  and Spanish.

### Changed
- `install-autostart` warns when the node it would pin depends on the version
  (nvm, fnm, Volta, asdf, mise, nodenv, n or Homebrew Cellar), now also with
  `--dry-run`, and suggests a stable node to pass with `--node` if one exists.
- Start at login runs the daemon with `--log-file logs/daemon.log`, so its log
  no longer grows without limit. Its standard output goes to
  `logs/daemon-salida.log`, which only gets errors from before the log starts.
- Uncaught errors and unhandled promise rejections are written to the log with
  their stack, and the daemon exits with code 1 so the system restarts it.
- Fatal start-up errors (port in use, broken `config.json`) use the log format,
  `[time] error: …`.

### Fixed
- An adapter whose logging fails no longer leaves an unhandled promise rejection.
- Start at login on Windows now starts the daemon (or widget) again when it dies
  with an error, 30 s later, like launchd on macOS; it gives up after 5 quick
  failures in a row. The task's `RestartOnFailure` never covered this.
- In PowerShell, `npm run <script> -- --option` loses the `--` and npm keeps the
  options, so `npm run install-autostart -- --dry-run` used to install for real.
  The installers and the CLI now apply a `--dry-run`, `--json` or `--all` that npm
  kept, and stop with a clear message if an option with a value was lost.
- `config.json` and Claude Code's `settings.json` saved as UTF-8 with a BOM (as
  Windows PowerShell 5 does) are now read instead of rejected as invalid JSON.
- Test suite on Windows: files checked out with CRLF line endings, and the
  graceful-shutdown checks that need POSIX signals. Line endings are now LF in
  every checkout (`.gitattributes`).

## [0.2.0] - 2026-12-02

### Added
- Native widgets: a Hammerspoon script for macOS and an AutoHotkey v2 script for
  Windows (`widget-native/`), with pulse, dimming and reconnection.
- Hardware adapters: WLED, OpenRGB (SDK server over TCP) and Home Assistant
  (webhook), plus disabled templates for Philips Hue, Govee and Luxafor. Each
  adapter has a timeout, retries with backoff, its own colours and an optional
  project filter. A failing adapter never stops the daemon.
- `--dry-run` and `--config` options for the daemon, and
  `scripts/fake-hardware.js` to try the adapters without devices.
- Start at login: `npm run install-autostart` and `uninstall-autostart`, with
  `launchd` agents on macOS and a scheduled task or Startup-folder launcher on
  Windows, and a `--dry-run` mode.
- README in English and Spanish, with pictures; MIT license file; changelog;
  CI and release workflows.

## [0.1.0] - 2026-12-02

### Added
- Local daemon on `127.0.0.1:7777` with built-in Node modules only: four states,
  several sessions at once with priority `waiting > working > done > idle`,
  cleanup of silent sessions, SSE stream, `/widget` page and `/health`.
- Origin, `Host` and `Sec-Fetch-Site` checks against cross-site requests.
- Hook installer and uninstaller that merge into `~/.claude/settings.json`
  without touching other hooks, with a backup and a dry-run mode. Hooks fail
  silently with a short timeout.
- `?project=` filter in `/state`, `/events` and `/widget`.
- Electron desktop widget: transparent, always on top, click-through, on every
  desktop, with a tray menu for corner, size, display and watched project, saved
  preferences and automatic reconnection.

[Unreleased]: https://github.com/rapabru/foquito/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/rapabru/foquito/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/rapabru/foquito/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/rapabru/foquito/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/rapabru/foquito/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/rapabru/foquito/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/rapabru/foquito/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/rapabru/foquito/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/rapabru/foquito/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/rapabru/foquito/releases/tag/v0.1.0
