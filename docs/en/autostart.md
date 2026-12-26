English · [Español](../autostart.md)

# Start at login

`npm run install-autostart` makes the daemon (and, if you ask, the Electron
widget) start by itself each time you log in. `npm run uninstall-autostart`
removes it. Both commands write only claude-light's own files and touch nothing
else.

```
npm run install-autostart                          # solo el daemon
npm run install-autostart -- --widget electron     # daemon + widget Electron
npm run install-autostart -- --dry-run             # muestra qué haría, sin hacer nada
npm run uninstall-autostart                        # quita todo lo instalado
```

(The comments above mean: "daemon only", "daemon + Electron widget", "shows what
it would do, without doing anything" and "removes everything installed".)

| Option | What it does |
|--------|----------|
| `--widget electron\|none` | Also starts the Electron widget. Default `none`: each user decides which widget to use. |
| `--method task\|startup` | Windows only: scheduled task (default) or launcher in the Startup folder. |
| `--node <path>` | The `node` used for the daemon. By default, the one that runs the command. |
| `--restart` | Windows only: closes what is running for each requested component (first the launcher, then the daemon or the widget) and starts the new one, without logging out. See [Applying a change without logging out](#applying-a-change-without-logging-out). Not needed on macOS. |
| `--dry-run` | Shows each file with its content and each command, without writing or running anything. |
| `--platform darwin\|win32` | With `--dry-run`: a preview for the other system (with example paths). |
| `-h`, `--help` | Help. |

Common rules:

- **Install leaves exactly what you asked for.** Running it twice leaves the same
  result. If you installed with `--widget electron` before and now run it without
  that option, it removes the widget's autostart and closes it, on Windows as on
  macOS (on Windows, its launcher first). On Windows, the output also says it was
  removed and gives the command to keep it. If you never installed its autostart, a
  widget you opened by hand is left alone. On Windows, changing `--method`
  removes the autostart of the other method and, before starting the new one,
  closes what was running with it.
- **Uninstall removes everything of its own** (daemon and widget, and on Windows
  both methods) and closes the daemon and the widget if they are running: on
  macOS `launchctl bootout` does it, and on Windows the command itself (see
  [On uninstall](#on-uninstall)). If there was nothing, it says so and exits with 0.
- **Fixed paths.** The absolute path of the repo and the path of `node` are saved
  at install time. If you move the repo or change your node version, and the
  node path changes (nvm, Homebrew Cellar), run `install-autostart` again. Install
  from the copy of the repo you will always use. If the node running it depends on
  the version (nvm, fnm, Volta, asdf, mise, nodenv, n or Homebrew Cellar), the
  installer warns about it, also with `--dry-run`, and suggests a node that does
  not change if it finds one (`/opt/homebrew/bin/node`, `/usr/local/bin/node` or
  the one from the official Windows installer). Pick it with `--node <path>`.
- **`--widget electron` needs Electron installed** in `widget-electron/node_modules`.
  If it is missing, the command stops before touching anything and asks you to
  run `npm run widget:install`.
- **Logs** in the repo's `logs/` folder (not versioned):
  - `daemon.log`: the daemon's log. The daemon is started with
    `--log-file <repo>/logs/daemon.log` and rotates it by size itself: past 1 MB
    it becomes `daemon.log.1`, and it keeps up to `daemon.log.5`. Change this
    with `logMaxBytes` and `logFiles` in `config.json`. An uncaught error is
    written there with its stack and the daemon exits with code 1, so launchd or
    the scheduled task starts it again.
  - `daemon-salida.log` (daemon output): the daemon's standard output. It only
    gets what happens before its log starts (a node error, a mistyped option) or
    when it cannot write `daemon.log`. Normally it stays empty.
  - `widget.log`: the Electron widget's output. It does not rotate; it writes little.
- Exit codes: 0 good, 1 error (it could not install), 2 invalid options.

## macOS: launchd

User agents are written to `~/Library/LaunchAgents`:

| File | Program |
|---------|----------|
| `local.claude-light.daemon.plist` | `<node> <repo>/daemon/index.js --log-file <repo>/logs/daemon.log`, with the repo as working folder; `StandardOutPath` and `StandardErrorPath` in `logs/daemon-salida.log` |
| `local.claude-light.widget.plist` | `<repo>/widget-electron/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron <repo>/widget-electron` |

How it is set up and why:

- `RunAtLoad`: it starts at login and at the moment you install it.
- `KeepAlive` with `SuccessfulExit = false`: launchd restarts it only if the
  process dies with an error or by a signal. If it exits with code 0, it does not
  restart it. So **Salir** (Quit) in the widget menu really closes it until the next login.
  The same happens with a second instance of the widget, which gives way and exits
  with 0. A `KeepAlive = true` would always restart it, and there would be no way
  to close it from the menu.
- `ThrottleInterval = 30`: at most one start every 30 s. An error that repeats,
  such as a busy port or a broken `config.json`, shows in `logs/daemon.log` every 30 s and
  does not turn into a loop that burns CPU.
- The widget has `LimitLoadToSessionType = Aqua` (only in the graphical session)
  and `ProcessType = Interactive` (without the CPU limits that launchd applies to
  background processes).
- The Electron binary is launched directly, without `npm`, so launchd watches the
  real process and not an intermediary.

Load and unload: `launchctl bootstrap gui/<uid> <plist>` and
`launchctl bootout gui/<uid>/<label>`, which is the current interface (since macOS
10.10). When you reinstall, it first runs `bootout` and then `bootstrap`, with up
to 3 attempts, because `bootout` finishes unloading the agent a moment after it
returns. If `bootstrap` still fails, it tries `launchctl load -w`, the older
interface, which still works and solves the case of an agent loaded by hand with
`load`. On uninstall the same happens with `bootout` and `unload`. Since
reinstalling already stops and starts the agent again, the change takes effect at
once: `--restart` is accepted, but on macOS it changes nothing (the output says
so).

Since macOS 13, the notification "Se añadió un ítem en segundo plano" (a
background item was added) appears, and the item is listed in **System Settings →
General → Login Items** (it may appear as `node` or `Electron`). If you turn it
off there, launchd does not start it.

### Check

```
launchctl print gui/$(id -u)/local.claude-light.daemon | grep -E 'state|pid|last exit'
launchctl list | grep claude-light          # PID y último código de salida
curl http://127.0.0.1:7777/health
```

(The comment means: "PID and last exit code".)

`state = running` and a `pid` mean it is running. If `last exit code` is not 0,
the reason is in `logs/daemon.log` (or, if the daemon did not even get to start
its log, in `logs/daemon-salida.log`).

### Logs

```
tail -f logs/daemon.log
cat logs/daemon-salida.log      # errores de antes de que arranque el log
tail -f logs/widget.log
```

(The comment means: "errors from before the log starts".)

### Uninstall by hand (if the command fails)

```
launchctl bootout gui/$(id -u)/local.claude-light.daemon
launchctl bootout gui/$(id -u)/local.claude-light.widget
rm -f ~/Library/LaunchAgents/local.claude-light.daemon.plist ~/Library/LaunchAgents/local.claude-light.widget.plist
```

## Windows: scheduled task or Startup folder

> **In PowerShell**, `npm` is the `npm.ps1` script, and PowerShell swallows the
> `--` in `npm run install-autostart -- --dry-run`: npm keeps the options. The
> installers and the CLI detect this. Options without a value (`--dry-run`,
> `--json`, `--all`) still apply, with a note. If one with a value is lost
> (`--widget`, `--method`, `--port`…), the command stops without touching anything
> and says what to run. To avoid it, use `npm.cmd run …` or
> `node installer/install-autostart.js --dry-run`.

### `task` method (default)

For each component, two files are written to `%LOCALAPPDATA%\claude-light\autostart\`
and a task is registered:

| File | What for |
|---------|----------|
| `daemon.vbs`, `widget.vbs` | Launcher: runs the program with no window and appends its output to `logs\daemon-salida.log` or `logs\widget.log` |
| `daemon-task.xml`, `widget-task.xml` | Task definition, registered with `schtasks /Create /TN <name> /XML <file> /F` |

The tasks are called `claude-light-daemon` and `claude-light-widget`, and they sit
in the root of the Task Scheduler Library.

Why it works this way:

- **No administrator.** `schtasks /Create /SC ONLOGON` creates a trigger for *any*
  user, and that needs an elevated console ("Acceso denegado", meaning access
  denied, if not). The XML uses a `LogonTrigger` with the current user's `UserId`
  and an `InteractiveToken` principal with `LeastPrivilege`. This is what the
  graphical wizard creates for your own user, and it does not ask for elevation.
  This could not be tested on Windows yet. If `schtasks` still rejects it, the
  command says so and suggests `--method startup`.
- **No `/TR` limit.** `/TR` accepts 261 characters, and long paths or paths with
  spaces (like `C:\Users\…\mis proyectos\…`) exceed that quickly. In the XML the
  program and its arguments go in separate fields, with no practical limit and
  without the problem of nesting quotes.
- **No console window.** `node.exe` is a console app: launched directly, it opens
  a black window. The `.vbs` launcher runs with `wscript.exe //B`, which has no
  window, and starts `cmd.exe /d /s /c ""node.exe" "daemon\index.js" --log-file "logs\daemon.log" >> "logs\daemon-salida.log" 2>&1"`
  with the window hidden (`Run …, 0, True`). It is the simplest mechanism that
  needs no installation. PowerShell with `-WindowStyle Hidden` shows a flicker,
  and `conhost --headless` is not documented.
- **It starts it again if it dies with an error.** The `.vbs` waits for the
  program to end. If it exits with 0 (Ctrl+C, **Salir** in the widget), it ends and
  does not come back. With any other code it starts it again after 30 s, like
  `KeepAlive` in launchd. After 5 failures in a row that lasted less than 1 minute
  (port in use, broken `config.json`) it gives up, so it does not retry forever,
  and if the `.vbs` no longer exists because it was uninstalled, it starts
  nothing. The launcher does the retrying because the task's `RestartOnFailure`
  only acts when the task fails to start, not when the process ends with an error.
- `ExecutionTimeLimit = PT0S`: no limit. By default Windows stops tasks after 72
  hours.
- `MultipleInstancesPolicy = IgnoreNew`: if it is already running, it does not
  start another. So, to apply a change now, reinstall with `--restart` (see
  [Applying a change without logging out](#applying-a-change-without-logging-out)).
- It does not stop on battery or when the machine leaves idle.
- The `.vbs` and the `.xml` are written in UTF-16 with BOM, so paths with accents
  work (`C:\Users\José\…`). This is also the format in which the Task Scheduler
  exports its XML.
- On install, the task is started right away with `schtasks /Run`, unless its
  launcher is already running: it is checked as in the `startup` method (below),
  because with `IgnoreNew` `/Run` succeeds even if it starts nothing.
- If `/Run` fails, the output marks it with «sin efecto» (no effect), does not say
  it started it, and adds: «No se pudo lanzar ahora el daemon (arriba, «sin
  efecto»): arranca en el próximo inicio de sesión. Para reintentarlo sin cerrar
  sesión: schtasks /Run /TN claude-light-daemon» (the daemon could not be started
  now: it starts at the next login; to retry without logging out, run that
  command). If the other component did start, it says so too.

### `startup` method

`npm run install-autostart -- --method startup` copies the same `.vbs` launcher to
the user's Startup folder
(`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`, the one that
`Win+R → shell:startup` opens), as `claude-light-daemon.vbs` and
`claude-light-widget.vbs`. Windows runs them with `wscript` at login. It does not
use the Task Scheduler, so it needs no permissions of any kind. If the process
dies with an error, the same `.vbs` starts it again, just as with the task. On install, the launcher runs right away.

The Startup folder has no equivalent of the task's `IgnoreNew`, so the installer
imitates it: before starting the `.vbs` it checks with PowerShell whether a
`wscript.exe` (or `cscript.exe`) is already running that same file, by its full
path. If one is, it writes the new `.vbs` but does not start another, and the
output says "ya estaba corriendo; lo nuevo vale desde el próximo inicio de
sesión. Usá --restart para relanzarlo ahora" (it was already running; the new
one takes effect at the next login; use --restart to start it again now). The
running one keeps the command line it read when it started: to use the new one
right away (another `--node`, for example), install again with `--restart` (see
[Applying a change without logging out](#applying-a-change-without-logging-out)),
or log out and back in. If PowerShell fails, it warns and
starts it anyway. Without this check, installing twice in a row left two
launchers: the second one started nothing useful and gave up on its own after
about two and a half minutes. The `task` method does the same check before
`schtasks /Run`, with the same message, so the output does not say it started
something that was already running.

### Applying a change without logging out

With both methods, a launcher that is already running keeps what it read when it
started: the task has `IgnoreNew` and the `startup` method imitates it. To make a
change (another `--node`, `--widget electron`, a new version of the repo) take
effect now, without logging out, add `--restart`:

```
npm run install-autostart -- --restart
npm run install-autostart -- --method startup --widget electron --restart
```

For each requested component, after writing the new files and before starting it:

- **`startup` method**: it looks up with PowerShell the `wscript.exe` (or
  `cscript.exe`) running its `.vbs` and closes it; **then** it closes this repo's
  daemon `node.exe` (or the widget's `electron.exe`), and only then starts the new
  `.vbs`. The order matters: if the program were closed first, the launcher would
  see it die with an error and start it again after 30 s, with the old command
  line.
- **`task` method**: it checks whether the task's launcher is running and runs
  `schtasks /End`, which stops that `wscript.exe`. If it is still alive one second
  later, it closes it with `Stop-Process`. Then it closes that component's program,
  which `/End` leaves running, and only then runs `schtasks /Run`.

If it closed something, it waits one second before starting: `Stop-Process`
returns before the process has finished dying, and a new widget that still finds
the old one gives way and exits without its launcher retrying.

The output says what it closed and that it started the new one. With the
`startup` method:

```
  cerrado   lanzador del daemon (wscript.exe, PID 3816)
  cerrado   daemon (node.exe, PID 4120)
  lanzado   wscript.exe //B //Nologo "C:\Users\ana\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\claude-light-daemon.vbs"
Autoarranque instalado (lanzador en la carpeta Inicio): daemon. Se lanzó ahora y arranca solo en cada inicio de sesión.
Con --restart: se cerró lo que corría (arriba, «cerrado») y se lanzó lo nuevo.
```

With the `task` method:

```
  ok        schtasks /End /TN claude-light-daemon
  cerrado   lanzador del daemon (wscript.exe, PID 3816)
  cerrado   daemon (node.exe, PID 4120)
  ok        schtasks /Run /TN claude-light-daemon
```

(The output is in Spanish: «cerrado» means closed, «lanzador» launcher,
«lanzado» started; the last line says that with `--restart` what was running was
closed and the new one was started.)

If nothing is running, it says `no queda corriendo el daemon de este repo ni su
lanzador` (neither this repo's daemon nor its launcher is running) and starts it
anyway.
If PowerShell cannot list the processes or cannot close the daemon or the widget,
it warns and starts it anyway. With both methods, if it cannot close the
launcher, it does not close the program (the launcher would start it again) and
does not start another one: what was there stays, and the output ends with "No se
pudo cerrar: ver el aviso de arriba" (it could not be closed: see the warning
above). As on uninstall, this repo's daemon or widget is closed even if you
started it by hand.

Without `--restart`, what is running for the requested components with the same
method is not closed: if the
launcher was already running, the output ends with "Usá --restart para
relanzarlo ahora" (use --restart to start it again now). With
`--dry-run --restart`, the plan shows the closing steps before «lanzar» (start)
or `schtasks /Run`. On macOS `--restart` is accepted but changes nothing:
reinstalling always restarts (`bootout` + `bootstrap`), and the output says so.

**Changing method** (`--method task` to `startup`, or the other way round) does
the same with the method you leave, with or without `--restart`: first it stops
its launcher and closes its daemon or widget, then it deletes the task or the
Startup `.vbs`, and only then starts the new one, so two launchers never run
side by side.

### Processes Windows does not show

Windows does not show what a process is running when it runs as administrator or
belongs to another user. If there is such a `node.exe`, `electron.exe` or
launcher, when you reinstall with `--restart`, change the method or the
components, or uninstall, the output warns that it may belong to this repo, with
its PID, and does not close it. If it is yours, close it from Task Manager.

### Known limitations

- A repo or node path with `%` or quotes is not supported. `cmd.exe` does not let
  you escape `%` in a `/c` line, and the command stops with a clear message.
- VBScript: Windows 11 24H2 ships it as an "on-demand feature", turned on by
  default, and Microsoft announced it will turn it off later. If `wscript.exe` is
  not there, neither method starts. The launcher would have to be replaced with
  another one.
- Uninstalling closes this repo's daemon and widget even if you started them by
  hand (see [On uninstall](#on-uninstall)). So does installing with `--restart`
  or changing method, for the components it starts, and reinstalling without a
  component that was installed (for example without `--widget electron`).

### On uninstall

`npm run uninstall-autostart` closes the daemon and the widget if they are
running, like `launchctl bootout` on macOS. It only does so if some `.vbs`
launcher is installed, in this order:

1. `schtasks /End` for each task, which stops the launcher's `wscript.exe`.
2. For each component, it looks up with PowerShell
   (`Get-CimInstance Win32_Process`) the `wscript.exe` (or `cscript.exe`) running
   its `.vbs` in the Startup folder and closes it with `Stop-Process`. Then it
   closes the program: the `node.exe` processes with `<repo>\daemon\index.js` in
   their command line or the `electron.exe` processes with
   `<repo>\widget-electron`. The path is compared whole, ignoring case and the
   kind of slash, so it does not touch the daemon of another copy of the repo
   (`…\claude-light-otro`) or other node programs.
3. It deletes the `.vbs` files, and then the tasks.

The order matters with the `startup` method, where `/End` stops nothing. If only
the program were closed, the launcher would stay asleep for up to 30 s, and a
reinstall right away would see it running and not start another one. So the
launcher is closed first. If it cannot be closed, the program is closed anyway:
the `.vbs` is deleted next and, without it, the launcher does not start the
program again.

The process list does not reliably show which processes start at login launched,
so a daemon or widget of this repo that you opened by hand is closed too (not an
`npm start`, which uses a relative path). The output says what it closed
(`cerrado   daemon (node.exe, PID …)`) or that nothing is left running (except
[what Windows does not show](#processes-windows-does-not-show)). If PowerShell
fails, it warns and the uninstall goes on; in that case, close them as explained
below.

### Check

```
schtasks /Query /TN claude-light-daemon /V /FO LIST
curl http://127.0.0.1:7777/health
```

In the Task Scheduler (`taskschd.msc`), the task appears in the Library. "Last Run
Result" `0x41301` means it is running. With the `startup` method, look at
`shell:startup` and **Task Manager → Startup**.

### Logs

```
type logs\daemon.log
powershell Get-Content logs\daemon.log -Wait
type logs\daemon-salida.log
```

The daemon rotates `daemon.log` itself (see above). `cmd.exe` appends the
standard output to `daemon-salida.log`, which only gets errors from before the
log starts.

### Close a daemon that is still running

`npm run uninstall-autostart` already closes it. This is for closing it without
uninstalling, or if the command warned that it could not. If it warned that it
may be running as administrator or as another user, use an administrator console
or Task Manager.

With start at login installed, the launcher starts the daemon again 30 s after you
kill it. Stop the launcher first: with the task, `schtasks /End /TN claude-light-daemon`;
with the `startup` method, the `wscript.exe` that runs `claude-light-daemon.vbs`:

```
powershell "Get-CimInstance Win32_Process | ? { $_.Name -eq 'wscript.exe' -and $_.CommandLine -like '*claude-light*' } | % { Stop-Process -Id $_.ProcessId }"
```

Then close the daemon:

```
powershell "Get-NetTCPConnection -LocalPort 7777 -State Listen | % { Stop-Process -Id $_.OwningProcess }"
```

### Uninstall by hand (if the command fails)

First close the daemon and the widget as in the previous section. These commands
are for `cmd.exe`: in PowerShell or Git Bash, `%LOCALAPPDATA%` and `%APPDATA%` are
not expanded.

```
schtasks /Delete /TN claude-light-daemon /F
schtasks /Delete /TN claude-light-widget /F
rmdir /s /q "%LOCALAPPDATA%\claude-light\autostart"
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\claude-light-*.vbs"
```

## Native widgets (Hammerspoon, AutoHotkey)

`install-autostart` does not start them: each one has its own mechanism, and the
installed daemon is enough.

- **Hammerspoon (Mac):** in Hammerspoon's Preferences, tick **Launch Hammerspoon
  at login**. Hammerspoon loads `~/.hammerspoon/init.lua` when it starts, and that
  starts the light.
- **AutoHotkey (Windows):** create a shortcut to the `.ahk` script in
  `widget-native/win/` inside `shell:startup` (`Win+R → shell:startup`, right
  click → New → Shortcut).

## Manual test

What the tests cannot cover because it needs the real system.

### macOS

1. Stop the daemon you have running by hand (Ctrl+C in its terminal), if there is
   one. If not, the launchd one finds the port busy and retries every 30 s.
2. `npm run install-autostart -- --dry-run --widget electron` and check paths and
   commands.
3. `npm run install-autostart -- --widget electron`. It should say `ok` on both
   `bootstrap` steps, and the light should appear within a few seconds.
4. `launchctl list | grep claude-light` shows both with a PID, and
   `curl http://127.0.0.1:7777/health` answers.
5. Run it again: it exits well and leaves everything the same.
6. Kill the daemon with `kill -9 <pid>`: launchd restarts it (it can take up to
   30 s).
7. **Salir** (Quit) in the widget menu: it does not come back until the next login.
8. Log out and back in (or restart): the daemon and the light start by themselves.
   Open a coding session with the hooks installed and check that the light
   changes colour.
9. Check `logs/daemon.log` and `logs/widget.log`. `logs/daemon-salida.log` is empty.
10. `npm run uninstall-autostart`: the light goes off, the daemon stops and no
    claude-light `.plist` files remain in `~/Library/LaunchAgents`. Running it
    again says "Nada que hacer" (nothing to do).

### Windows

1. Close any daemon that is running by hand.
2. `npm run install-autostart -- --dry-run --widget electron` and check paths and
   commands.
3. `npm run install-autostart -- --widget electron` from a console **without**
   administrator rights. Confirm that `schtasks /Create` does not give "Acceso
   denegado". If it does, note it and continue with `--method startup`.
4. No console window appears. The light appears and
   `curl http://127.0.0.1:7777/health` answers.
5. In `taskschd.msc`, both tasks are in the Library, with the "At log on" trigger
   for your user.
6. Run it again: it exits well and leaves everything the same. Kill the daemon
   (`Stop-Process` on the node listening on 7777): it answers again within about
   30 s.
7. Log out and back in: the daemon and the light start by themselves, with no
   windows. Open a coding session with the hooks installed and check that the
   light changes colour.
8. Check `logs\daemon.log` and `logs\widget.log` (`logs\daemon-salida.log`, empty). Confirm that a repo path with
   spaces and accents works.
9. Try `--method startup`: the tasks disappear, the `.vbs` files appear in
   `shell:startup`, and at the next login it starts just the same.
10. `npm run uninstall-autostart`: it says `cerrado` (closed) for the daemon and
    the widget, the light goes off, `curl http://127.0.0.1:7777/health` no longer
    answers and no tasks or `.vbs` files remain. A minute later they are still
    closed. Running it again says "Nada que hacer" (nothing to do). Repeat it
    with an install made with `--method startup`.
11. Reinstall right away: with `--method startup --widget electron` installed, run
    `npm run uninstall-autostart` and, without waiting, `npm run
    install-autostart -- --method startup --widget electron`. The output does not
    say "ya estaba corriendo" (it was already running) and
    `curl http://127.0.0.1:7777/health` answers within a few seconds.
