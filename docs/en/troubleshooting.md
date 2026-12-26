English · [Español](../problemas-frecuentes.md)

# Troubleshooting

Each problem has its symptom, the likely cause and what to do. Start with the
first two: most problems come from the daemon being off or the hooks not being
installed.

The first four sections in the list are about the
[downloadable app](packaging.md). The rest are for people who run the repo.

Contents:

- ["Windows protected your PC"](#windows-protected-your-pc)
- [macOS does not let the app open](#macos-does-not-let-the-app-open)
- [The antivirus quarantined the hook](#the-antivirus-quarantined-the-hook)
- [The app says the port is taken](#the-app-says-the-port-is-taken)
- [The light stays grey](#the-light-stays-grey)
- [The daemon is not running, or the port is taken](#the-daemon-is-not-running-or-the-port-is-taken)
- [The hooks are not installed, or the session was opened before](#the-hooks-are-not-installed-or-the-session-was-opened-before)
- [I moved the repo](#i-moved-the-repo)
- [I changed something and nothing changed](#i-changed-something-and-nothing-changed)
- [The light stays blue after I interrupted with Esc](#the-light-stays-blue-after-i-interrupted-with-esc)
- [The widget is dimmed or shows a dashed ring](#the-widget-is-dimmed-or-shows-a-dashed-ring)
- [The Electron widget does not start](#the-electron-widget-does-not-start)
- [Hammerspoon asks for the Accessibility permission, or the light does not appear](#hammerspoon-asks-for-the-accessibility-permission-or-the-light-does-not-appear)
- [AutoHotkey does not run the script (v1 instead of v2)](#autohotkey-does-not-run-the-script-v1-instead-of-v2)
- [Nothing happens on the hardware](#nothing-happens-on-the-hardware)
- [OpenRGB: the SDK server is off](#openrgb-the-sdk-server-is-off)
- [OpenRGB: the colours on the keyboard look wrong](#openrgb-the-colours-on-the-keyboard-look-wrong)
- [Start at login does not start anything](#start-at-login-does-not-start-anything)

## "Windows protected your PC"

**Symptom.** When you open the installer or the portable file, a blue screen says
"Windows protected your PC".

**Likely cause.** It is SmartScreen. The builds are not signed.

**What to do.** Check that you downloaded the file from the
[releases page](https://github.com/rapabru/claude-light/releases). Then click
**More info → Run anyway**.

## macOS does not let the app open

**Symptom.** A message says the app "cannot be opened because it is from an
unidentified developer", or that Apple could not verify it. The text depends on
the macOS version.

**Likely cause.** It is Gatekeeper. The app has a local (ad-hoc) signature, not
the one of a developer registered with Apple.

**What to do.** Check that you downloaded the file from the
[releases page](https://github.com/rapabru/claude-light/releases) and move the
app to Applications.

- **macOS 14 or earlier**: right-click (or Control-click) the app → **Open**, and
  in the message, **Open**.
- **macOS 15 or later**: that shortcut no longer exists. Try to open the app and
  close the message. Then go to **System Settings → Privacy & Security**, scroll
  to the security part and click **Open Anyway**. Confirm with your password or
  Touch ID. If the button is not there, try to open the app again.

You do not need to turn Gatekeeper off.

## The antivirus quarantined the hook

**Symptom.** On Windows, the antivirus warns about `claude-light-hook.exe`. The
light stops reacting to sessions, or the menu says **Claude Code: conectado a
medias** (partly connected).

**Likely cause.** It happens with unsigned Go executables: some antivirus programs
flag them although there is nothing wrong. The hook only forwards the event to
`127.0.0.1`; its code is in `hook/`.

**What to do.**

1. Restore the file from quarantine. In Windows Security: **Virus & threat
   protection → Protection history**, pick the detection and **Restore**. If your
   antivirus allows it, mark only that file as allowed.
2. If you cannot restore it, choose **Conectar con Claude Code** (Connect to
   Claude Code) in the tray menu: it copies the hook again to
   `%APPDATA%\claude-light\bin\`.
3. If the app shows **No pude cambiar la conexión con Claude Code** (I could not
   change the connection to Claude Code), the antivirus may also have removed the
   copy inside the app. Restore it or reinstall.

You do not need to turn the antivirus off.

## The app says the port is taken

**Symptom.** One of these notes appears at the top of the tray menu, in Spanish.

**"Usa el daemon que ya corre en el puerto 7777"** (using the daemon already
running on port 7777). A claude-light daemon is already on that port, for example
the repo's. It is not an error: the app uses that one, and the hardware and the
notifications follow that daemon's configuration. If you close it, you get **"Se
cerró el daemon que ya corría: volvé a abrir la app para usar el propio"** (the
daemon that was running closed: open the app again to use its own): choose
**Salir** (Quit) and open it again. If the repo's daemon starts at login, remove
that with `npm run uninstall-autostart`.

**"El puerto 7777 lo usa otro programa"** (another program uses port 7777) and
**"Cerralo o cambiá "port" en config.json, y volvé a abrir la app"** (close it or
change "port" in config.json, and open the app again). The light is a dashed ring and
**Conectar con Claude Code** is disabled.

1. Close the other program, or choose **Abrir la carpeta de configuración** (Open
   the settings folder) and create or edit `config.json` there:

   ```json
   { "port": 7778 }
   ```

2. Choose **Salir** and open the app again. If the hooks were the app's, they are
   updated to the new port by themselves.

That `config.json` is the app's. The repo's CLI and `npm run install-hooks` read
the repo's one.

**"config.json tiene un error: uso los valores por defecto (detalle en el log)"**
(config.json has an error: using the defaults, details in the log). The file is
not valid. The details are in `logs/daemon.log`, in the data folder.

## The light stays grey

**Symptom.** You open a Claude Code session and send a prompt, but the light
stays grey, at rest (`idle`).

**Likely cause.** The daemon is not running, or the hooks are not installed, or
the session was already open when you installed them.

**What to do.**

1. Check that the daemon answers:

   ```bash
   curl http://127.0.0.1:7777/health
   ```

   If it does not answer, see
   [The daemon is not running, or the port is taken](#the-daemon-is-not-running-or-the-port-is-taken).
2. Check that the daemon and the widget work without hooks:

   ```bash
   curl http://127.0.0.1:7777/state/working
   curl http://127.0.0.1:7777/state
   ```

   If the light turns blue, the problem is in the hooks. See
   [The hooks are not installed, or the session was opened before](#the-hooks-are-not-installed-or-the-session-was-opened-before).

## The daemon is not running, or the port is taken

**Symptom.** `curl http://127.0.0.1:7777/health` gets no answer. Or, when you run
`npm start`, the daemon stops with this message (in Spanish, because that is how
the program prints it):

```
claude-light: el puerto 7777 ya está en uso. ¿Hay otro daemon corriendo?
Cambiá "port" en <config file> o usá la variable CLAUDE_LIGHT_PORT.
```

It means: "the port 7777 is already in use. Is another daemon running? Change
`port` in the config file or use the `CLAUDE_LIGHT_PORT` variable."

**Likely cause.**

- The daemon is not running. Start it with `npm start`, or set it to start at
  login (see [Start at login](#start-at-login-does-not-start-anything)).
- Another daemon is already listening on that port (for example, the one started
  at login), or another program uses port 7777.

**What to do.**

- If the daemon is not running, start it:

  ```bash
  npm start
  ```

- If another daemon holds the port, either use it or close it. On Windows, this
  closes a daemon that is still running:

  ```
  powershell "Get-NetTCPConnection -LocalPort 7777 -State Listen | % { Stop-Process -Id $_.OwningProcess }"
  ```

  If it is the one from start at login and you want to remove it,
  `npm run uninstall-autostart` closes it along with the widget, on Windows just
  like on macOS. Without uninstalling, the launcher starts it again after 30 s:
  see "Close a daemon that is still running" in [Start at login](autostart.md).

  On macOS, if you started the daemon by hand in a terminal, stop it with Ctrl+C
  there. If you installed start at login, the daemon is already running: the one
  you started by hand finds the port busy.
- If another program uses the port, choose a different one in `config.json`
  (`port`) or with the environment variable, and install the hooks again, because
  they carry the port:

  ```bash
  CLAUDE_LIGHT_PORT=7778 npm start
  npm run install-hooks
  ```

  The Electron widget reads the port from `config.json` or `CLAUDE_LIGHT_PORT`.
  The native widgets have a `port` key at the top of the script. If you installed
  start at login, run `npm run install-autostart` again as well (see
  [Start at login](#start-at-login-does-not-start-anything)).

## The hooks are not installed, or the session was opened before

**Symptom.** The daemon answers, the light reacts to `curl http://127.0.0.1:7777/state/working`,
but it does not react to your Claude Code sessions.

**Likely cause.**

- The hooks are not in `~/.claude/settings.json`.
- The session was already open when you installed the hooks. Those sessions may
  need a restart.

**What to do.**

1. See what the installer would do, without changing anything:

   ```bash
   npm run install-hooks -- --dry-run
   ```

   If the hooks are installed, it says so (in Spanish): "Los hooks ya estaban
   instalados en `<file>`. Nada que hacer." (The hooks were already installed in
   `<file>`. Nothing to do.) If not, it lists the events it would add.
2. If they are missing, install them:

   ```bash
   npm run install-hooks
   ```

   The installer makes a backup of the file next to it, as
   `settings.json.claude-light-<date>.bak`, and keeps the hooks of other tools.
3. Close the Claude Code session that was open and open a new one. Then send a
   prompt: the light turns blue.

If you use another settings file or another port, the options are
`--settings <path>` and `--port <n>`.

## I moved the repo

**Symptom.** After you moved or renamed the repo's folder, the light no longer
reacts, or start at login stops working.

**Likely cause.** The hooks run `node installer/claude-light-hook.mjs` with the
path the repo had when you installed them. Start at login also saves the absolute
path of the repo and of `node`.

**What to do.** From the new folder, install again:

```bash
npm run install-hooks
npm run install-autostart       # only if you use start at login
```

The same applies if you change your Node version and the path to `node` changes
(nvm, Homebrew Cellar): run `npm run install-autostart` again. Install it from the
copy of the repo you will always use.

## I changed something and nothing changed

**Symptom.** You changed `config.json`, the `--node` of start at login, or you
updated the repo (`git pull`), and the light is still the same as before.

**Likely cause.** The daemon and the widget that are running read the
configuration and the code when they started, and they do not read them again.
Editing the file has no effect on them until they are restarted.

**What to do.**

- **With start at login on Windows**: install it again with `--restart`, with the
  same options you used when you installed (for example `--method startup` and
  `--widget electron`):

  ```
  npm run install-autostart -- --restart
  npm run install-autostart -- --method startup --widget electron --restart
  ```

  Without `--restart`, a launcher that is already running is not touched: the
  change takes effect only at the next login.

  If you installed with `--widget electron`, repeat it: without that option,
  reinstalling removes the widget. The output says so and gives the command to
  keep it.
- **With start at login on macOS**: install it again with the same options
  (`npm run install-autostart`). Reinstalling always restarts; `--restart` is
  accepted but not needed, and the output says so:
  `--restart: en macOS no hace falta; reinstalar ya reinicia siempre (launchctl bootout + bootstrap).`
  (The output is in Spanish: it says that on macOS it is not needed, because
  reinstalling always restarts.)
- **Without start at login**: close the daemon (Ctrl+C) and open it again with
  `npm start`; close the widget and open it again with `npm run widget`.

More: [Applying a change without logging out](autostart.md#applying-a-change-without-logging-out).

## The light stays blue after I interrupted with Esc

**Symptom.** You interrupted a session with Esc and the light stays blue
(`working`).

**Likely cause.** Claude Code does not fire the `Stop` event when you interrupt
with Esc. Since version 2.1.335 there is an `Interrupt` event that turns the light
off right away, but its hook is missing: you have an older version (or more than
one install, and one of them is old), or you installed the hooks before it existed.

**What to do.** Update Claude Code (`claude --version` must say 2.1.335 or later).
Then, with the app, hover its icon; with the repo, run `npm run install-hooks`
again. Open sessions may need a restart.

If the app is connected without that hook, its tray menu says so, with a note
that depends on the cause:

- There is an old version: «Al cancelar, la luz tarda en apagarse: actualizá Claude Code a la 2.1.335 o más nueva»
  (cancelling takes a while to turn the light off: update Claude Code to 2.1.335
  or later).
- It found no `claude`, or one did not answer (and none is old):
  «Al cancelar, la luz tarda en apagarse: no pude ver qué versión de Claude Code tenés»
  (cancelling takes a while to turn the light off: I could not tell which version
  of Claude Code you have). In this case updating may not be enough.

The app checks the version when it opens and when it connects. You do not need to
quit and reopen it after updating: while the note shows, hovering the icon checks
again, at most once a minute, and once the hook can be added the app adds it and
the note goes away.

Without that hook the light still turns off on its own: the daemon sets a `working` session with no events for
`staleWorkingMs` (10 minutes by default) back to `idle`. You can change that time
in `config.json`. If you do not want to wait, send a new prompt and let it
finish: the `Stop` event then sets the session to `done`, and then to `idle`.

## The widget is dimmed or shows a dashed ring

**Symptom.** Even though a session is working, the app or the Electron widget (and
the `/widget` page) shows an empty grey dashed ring, and the tray icon is a ring
(solid at 16 px). The native widgets (Hammerspoon, AutoHotkey) look grey and
dimmed.

**Likely cause.** The widget cannot reach the daemon: the daemon is off or the
widget is looking at another port. The widget recovers by itself when the daemon
is back.

**What to do.**

1. Check the daemon: `curl http://127.0.0.1:7777/health`. If it does not answer,
   start it with `npm start` or set it to start at login.
2. Check the port. The Electron widget takes it from `config.json` or
   `CLAUDE_LIGHT_PORT`. The native widgets (Hammerspoon, AutoHotkey) take it from
   the `port` key at the top of the script, which must match the daemon's.
3. In Hammerspoon, `claudeLight.status()` in the console shows the connection and
   the URL it asks (`online` is `false` if it cannot reach the daemon).

## The Electron widget does not start

**Symptom.** `npm run widget:install` fails, or `npm run widget` does not show the
light.

**Likely cause.**

- Your Node.js is older than 22.12, which is needed to install Electron.
- Electron is not installed in `widget-electron/node_modules`, because you did not
  run `npm run widget:install` once.

**What to do.**

1. Check your version of Node. The daemon needs 20 or later, but installing
   Electron needs 22.12 or later:

   ```bash
   node --version
   ```

2. Install Electron (once) and start the widget:

   ```bash
   npm run widget:install
   npm run widget
   ```

3. If you ask for `--widget electron` in `install-autostart` and Electron is not
   installed, the command stops before changing anything and asks you to run
   `npm run widget:install` first.

While you fix this, the light also works as a web page: open
`http://127.0.0.1:7777/widget` in a browser. You can also use a native widget,
which does not need Electron.

## Hammerspoon asks for the Accessibility permission, or the light does not appear

**Symptom.** When it starts, Hammerspoon asks for the Accessibility permission. Or
you loaded the widget and the light does not appear.

**Likely cause.** The permission request comes from Hammerspoon itself. This
widget does not need it, so you can grant it or not. If the light does not appear,
the cause is somewhere else: the widget script was not loaded, or the daemon is
off.

**What to do.**

1. Do not worry about the permission: the widget works with or without it.
2. Check that `~/.hammerspoon/init.lua` has the line that loads the widget, with
   the real path of the repo, and reload with Hammerspoon menu → **Reload Config**:

   ```lua
   dofile(os.getenv("HOME") .. "/ruta/al/repo/widget-native/mac/init.lua")
   ```

   (`ruta/al/repo` means "path/to/repo".)
3. In the Hammerspoon console, check the widget:

   ```lua
   claudeLight.status()
   ```

   If `claudeLight` does not exist, the script did not load: look for an error in
   the console.
4. If the light disappears by itself after a while, check that nothing else in
   your `init.lua` uses the global name `claudeLight`: the widget needs it so that
   Hammerspoon does not free it.
5. If it appears grey and dimmed, the daemon is not answering (see
   [The widget is dimmed or shows a dashed ring](#the-widget-is-dimmed-or-shows-a-dashed-ring)).

## AutoHotkey does not run the script (v1 instead of v2)

**Symptom.** You double-click `widget-native\win\claude-light.ahk` and the light
does not appear, or AutoHotkey shows an error.

**Likely cause.** You have AutoHotkey v1. The script needs **v2** (it declares
`#Requires AutoHotkey v2.0`).

**What to do.** Install AutoHotkey v2 from <https://www.autohotkey.com>, or:

```
winget install AutoHotkey.AutoHotkey
```

Then double-click the `.ahk` again. The green AutoHotkey icon appears in the tray
(it may be among the hidden ones, under the little arrow).

If you test with `curl` in PowerShell, use `curl.exe`: in Windows PowerShell 5,
plain `curl` is a different command.

## Nothing happens on the hardware

**Symptom.** The light on the screen changes, but your strip, keyboard or Home
Assistant light does not.

**Likely cause.** The adapter was skipped, it is disabled, it is in `dryRun` mode,
it follows another project, or it cannot reach the device. A misconfigured adapter
does not stop the daemon: it is logged and skipped, and the others keep working.

**What to do.**

1. Run the daemon in a terminal and read the log at start-up. Each skipped adapter
   appears in a line like this (in Spanish):

   ```
   aviso: adaptador "pc" ignorado: <reason>
   ```

   It means: "warning: adapter "pc" ignored: `<reason>`". The reason says what is
   wrong (unknown type, missing `host`, invalid colour, misspelled option…). The
   active adapters appear as `adaptador [name] …`.
2. Check the entry in `config.json`: `config.example.json` has one example of each
   adapter with `"enabled": false`, so change it to `true`. Also check that you
   did not set `"dryRun": true` and that `project`, if you set it, matches the
   project of your session.
3. Check that you did not start the daemon with `--dry-run`: in that mode no
   adapter touches the network, and the log only shows what it would send.
4. Try the adapters without hardware. This starts a fake WLED, OpenRGB and Home
   Assistant on 127.0.0.1 and shows what they receive:

   ```bash
   node scripts/fake-hardware.js --config-out /tmp/cl-config.json   # terminal 1
   CLAUDE_LIGHT_PORT=7791 node daemon/index.js --config /tmp/cl-config.json   # terminal 2
   curl -X POST "http://127.0.0.1:7791/state/working?session_id=demo"         # terminal 3
   ```

   If this works, the daemon is fine and the problem is in your real device or its
   address.
5. If the log shows errors from an adapter, the manager retries with backoff (1 s,
   2 s, 4 s… up to 30 s) and says once when it recovers. An error is logged only
   when it is new, not on every retry.

More: [Hardware adapters](hardware.md).

## OpenRGB: the SDK server is off

**Symptom.** The log shows an error from the `openrgb` adapter and the keyboard
does not change.

**Likely cause.** OpenRGB is closed, or its SDK server is not running. The adapter
talks to OpenRGB over TCP (port `6742` by default), and the server is not on by
default.

**What to do.**

1. In OpenRGB, go to the **SDK Server** tab and click **Start Server** (or start
   OpenRGB with `--server`).
2. Check `host` and `port` in the adapter's entry. Defaults are `127.0.0.1` and
   `6742`.
3. You do not need to restart the daemon. The adapter retries by itself, and when
   OpenRGB is back, it reconnects, asks for the devices again and applies the
   current state. When the connection works, the log lists the protocol and the
   devices, in a line like `protocolo v4, dispositivos: 0: … (N LEDs)` (protocol
   v4, devices: 0: … (N LEDs)).
4. If the log lists the devices but yours is missing, check the `devices` option
   (indexes, or part of the name). Devices with 0 LEDs are skipped.

## OpenRGB: the colours on the keyboard look wrong

**Symptom.** The colours on the OpenRGB device look swapped. For example, with
`waiting` (`#ffb000`) you see light blue instead of amber.

**Likely cause.** The OpenRGB SDK documentation does not detail the byte order of
the colour. The adapter sends R, G, B, 0. This is the first thing to confirm with
real hardware, and it has not been confirmed on every device yet.

**What to do.**

1. Confirm the symptom with a known state:

   ```bash
   curl -X POST http://127.0.0.1:7777/state/waiting
   ```

   It must look amber.
2. The adapter has no option to change the order of the colours. Note your
   OpenRGB version and the model of the device. If you use OpenRGB 1.0 or later,
   it is also worth confirming that it accepts the v4 client (the adapter
   negotiates up to protocol version 4).
3. Open an issue in the project repository with that information.

More: [Hardware adapters](hardware.md).

## Start at login does not start anything

**Symptom.** You ran `npm run install-autostart`, but after you log in there is no
daemon or no widget.

**Likely cause.** Depends on the system.

**What to do on macOS.**

1. See whether launchd has the agents and what their last exit code was:

   ```bash
   launchctl list | grep claude-light
   launchctl print gui/$(id -u)/local.claude-light.daemon | grep -E 'state|pid|last exit'
   curl http://127.0.0.1:7777/health
   ```

   `state = running` and a `pid` mean it is running. If `last exit code` is not 0,
   the reason is in the log.
2. Read the logs in the repo:

   ```bash
   tail -f logs/daemon.log
   tail -f logs/widget.log
   ```

3. Some usual causes:
   - A daemon that you started by hand holds port 7777: the launchd one finds the
     port busy and retries every 30 s. Stop yours with Ctrl+C.
   - You chose **Salir** (Quit) in the widget menu. That closes it until the next login:
     launchd does not restart a process that exits with code 0.
   - You turned the item off in **System Settings → General → Login Items**. If
     you do, launchd does not start it.
   - The path to `node` or to the repo changed. Run `npm run install-autostart`
     again from the folder where the repo will stay.
4. To see what the installer would write without changing anything:

   ```bash
   npm run install-autostart -- --dry-run --widget electron
   ```

**What to do on Windows.**

1. See the task and its state:

   ```
   schtasks /Query /TN claude-light-daemon /V /FO LIST
   curl http://127.0.0.1:7777/health
   ```

   In the Task Scheduler (`taskschd.msc`), the task is in the Library.
   "Last Run Result" `0x41301` means it is running.
2. Read the log:

   ```
   type logs\daemon.log
   ```

3. If `npm run install-autostart` ends with "Acceso denegado" (access denied) from
   `schtasks`, use the other method. It copies a launcher to the Startup folder
   and needs no permissions:

   ```
   npm run install-autostart -- --method startup
   ```

   With this method, check `shell:startup` and **Task Manager → Startup**. It
   retries like the task: if the process dies with an error, it starts it again
   after 30 s, and gives up after 5 quick failures in a row.
4. A repo or node path with `%` or quotes is not supported: the command stops
   with a clear message.
5. The launcher uses `wscript.exe` (VBScript). If your Windows does not have it,
   neither method starts.

**In both systems.** If you installed with `--widget electron`, Electron must be
installed first with `npm run widget:install`. Hammerspoon and AutoHotkey are not
started by `install-autostart`: each has its own mechanism (see
[Start at login](autostart.md)).

`npm run uninstall-autostart` removes start at login and closes the daemon and the
widget if they are running, on Windows too (there it closes this repo's ones even
if you started them by hand). If the command itself fails, the "Uninstall by hand"
section of [Start at login](autostart.md) shows how to remove everything.

If `npm run install-autostart` or `npm run uninstall-autostart` ends with
`ENOENT: no such file or directory, open '…\package.json'`, you ran it outside
the repo folder: the error comes from npm, which cannot find `package.json`. `cd`
into the repo folder and run it again. The "Uninstall by hand" commands do not
work in Git Bash either: it turns `/Delete` into a path (`schtasks` answers
"Invalid argument/option") and `del` does not exist. Run them in `cmd.exe`.
