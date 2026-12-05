English · [Español](../../widget-native/README.md)

# Native widgets (Option B)

Two light scripts that show the same light as the Electron widget, without
installing Node or Electron on the widget side:

| System  | File                                     | Needs |
|---------|------------------------------------------|----------|
| macOS   | [`mac/init.lua`](../../widget-native/mac/init.lua)           | [Hammerspoon](https://www.hammerspoon.org) |
| Windows | [`win/claude-light.ahk`](../../widget-native/win/claude-light.ahk) | [AutoHotkey v2](https://www.autohotkey.com) |

Both ask the daemon for `GET /state` every second (the daemon must be running:
`npm start`). They use the same colours as the HTML widget, pulse in `working`,
show `idle` dimmed and dim themselves if the daemon does not answer. When the
daemon comes back, the light recovers by itself. Clicks go through them, they stay
on top and they do not take focus.

You can use them together with the Electron widget. By default they sit at the
bottom right (Electron starts at the top right) so they do not overlap.

## Configuration

At the top of each file there is a `CONFIGURACIÓN` (configuration) block with the
same keys:

| Key              | Default          | What it does |
|------------------|------------------|----------|
| `port`           | `7777`           | Daemon port (the one in `config.json`). |
| `project`        | `""`             | Project to watch: the name of the folder where the session was opened. Empty = all sessions. It is sent as an encoded `?project=` (spaces and accents included). |
| `corner`         | `"bottom-right"` | `top-left`, `top-right`, `bottom-left` or `bottom-right` of the main screen. |
| `size`           | `32`             | Diameter of the circle (points on Mac; px at 100 % scale on Windows, adjusted to the DPI). |
| `margin`         | `12`             | Distance from the circle to the edge of the usable area (not counting the menu bar and Dock, or the taskbar). |
| `pollIntervalMs` | `1000`           | How often `/state` is asked. |
| `colors`         | those in `config.example.json` | `idle` `#3a3a3a`, `working` `#2f7bff`, `waiting` `#ffb000`, `done` `#22c55e`. |

If you change the colours in `config.json`, the daemon and the Electron widget
pick them up by themselves, but in these scripts you must change them by hand.

---

## macOS: Hammerspoon

### Install

1. Install Hammerspoon: download it from <https://www.hammerspoon.org> or with
   `brew install --cask hammerspoon`. Open it once. This widget does not need the
   Accessibility permission that Hammerspoon asks for when it starts (you can
   grant it or not). In its Preferences, turn on "Launch Hammerspoon at login" if
   you want the light at login.
2. Load the widget from your `~/.hammerspoon/init.lua`. **Do not replace that
   file if you already have one**: add one line to it. There are two ways:

   **a) With `dofile` (recommended):** the file stays in the repo and is updated
   with `git pull`. Add this at the end of `~/.hammerspoon/init.lua` (create it if
   it does not exist), with the real path of the repo:

   ```lua
   dofile(os.getenv("HOME") .. "/ruta/al/repo/widget-native/mac/init.lua")
   ```

   **b) As a module:** link it (or copy it, but then it does not update) inside
   `~/.hammerspoon` and load it with `require`:

   ```
   ln -s "/ruta/al/repo/widget-native/mac/init.lua" ~/.hammerspoon/claude_light.lua
   ```

   ```lua
   require("claude_light")
   ```

   (`ruta/al/repo` means "path/to/repo".)

3. Reload the configuration: Hammerspoon menu → **Reload Config** (or
   `hs.reload()` in the console).

The light appears at the bottom right of the main screen.

### Configure

You can edit the `CONFIGURACIÓN` block of the file, but then a `git pull` can
clash with your changes. It is better to define, **before** the `dofile` or the
`require`, a table with only what you want to change:

```lua
claudeLightConfig = { project = "mi proyecto", corner = "top-left", size = 48 }
dofile(os.getenv("HOME") .. "/ruta/al/repo/widget-native/mac/init.lua")
```

Then Reload Config. You can also do it from the Hammerspoon console:

```lua
claudeLight.status()                       -- estado, conexión, seq y URL que consulta
claudeLight.stop()                         -- quita la luz
claudeLight.start({ project = "otro" })    -- la vuelve a mostrar, con cambios
```

(The comments mean: "state, connection, seq and the URL it asks", "removes the
light" and "shows it again, with changes".)

The module is kept in the global `claudeLight`. This is needed: without a live
reference, Hammerspoon frees the canvas and the timers, and the light disappears
by itself after a while. Do not use that name for anything else in your
`init.lua`.

### Test

With the daemon off and the widget loaded:

1. The light looks grey and dimmed (no daemon). `claudeLight.status().online` is
   `false`.
2. Start the daemon (`npm start`). Within a second the light turns dim grey
   (`idle`).
3. Go through the states with a test session (if you have real sessions open, the
   global state includes them: the most urgent one wins):

   ```
   curl 'http://127.0.0.1:7777/state/working?session_id=prueba&cwd=/tmp/mi%20proyecto'   # azul, pulsando
   curl 'http://127.0.0.1:7777/state/waiting?session_id=prueba'   # ámbar
   curl 'http://127.0.0.1:7777/state/done?session_id=prueba'      # verde; a los 10 s vuelve a gris
   curl 'http://127.0.0.1:7777/state/idle?session_id=prueba'      # gris tenue
   ```

   (The comments mean: blue, pulsing; amber; green, back to grey after 10 s; dim
   grey. `prueba` means "test".)

4. Project filter: load the widget with
   `claudeLightConfig = { project = "mi proyecto" }` and reload.

   ```
   curl 'http://127.0.0.1:7777/state/waiting?session_id=otra&cwd=/tmp/otro'   # la luz NO cambia
   curl 'http://127.0.0.1:7777/state/working?session_id=prueba&cwd=/tmp/mi%20proyecto'   # azul
   curl 'http://127.0.0.1:7777/state?project=mi%20proyecto'   # lo mismo que mira la luz
   ```

   (The comments mean: the light does NOT change; blue; the same thing the light
   watches. `otra` means "other".)

5. Check by hand:
   - clicks go through the light (click on it over a window below);
   - it does not steal focus while it changes state (keep typing in another app);
   - it appears on all desktops (switch with Ctrl+arrows) and over a full-screen
     app;
   - it does not appear in Cmd+Tab or Mission Control;
   - it does not cover the menu bar or the Dock, in all four corners;
   - when you stop the daemon (Ctrl+C) it dims, and when you start it again it
     recovers by itself;
   - when you connect or disconnect a monitor, or move the Dock, it moves to the
     right place.
6. Clean up the test sessions:

   ```
   curl -X POST -H 'Content-Type: application/json' -d '{"session_id":"prueba","hook_event_name":"SessionEnd"}' http://127.0.0.1:7777/hook
   curl -X POST -H 'Content-Type: application/json' -d '{"session_id":"otra","hook_event_name":"SessionEnd"}' http://127.0.0.1:7777/hook
   ```

### Uninstall

Delete the `dofile` or `require` line (and `claudeLightConfig`, if you added it)
from `~/.hammerspoon/init.lua` and reload. If you made the link, delete it:
`rm ~/.hammerspoon/claude_light.lua`. To remove the light only for a while: run
`claudeLight.stop()` in the console.

---

## Windows: AutoHotkey v2

### Install

1. Install AutoHotkey **v2** (not v1) from <https://www.autohotkey.com>, or with
   `winget install AutoHotkey.AutoHotkey`.
2. Double-click `widget-native\win\claude-light.ahk`. The light appears at the
   bottom right of the main screen, and the green AutoHotkey icon appears in the
   tray (it may be among the hidden ones, under the little arrow). If you hover
   over the icon, it says what it is watching and what state it is in. Its menu
   has **Reload Script** and **Exit**.
3. To make it start with Windows without the installer (`npm run install-autostart`
   only starts the daemon and the Electron widget): Win+R →
   `shell:startup` and create a shortcut to the `.ahk` there.

### Configure

Edit the `CONFIGURACIÓN` block at the start of the file and choose **Reload
Script** in the tray menu. To watch two projects at once, copy the file with
another name (each copy is a separate instance) and change `project` and `corner`
in each one.

### Test

In PowerShell use `curl.exe` (in Windows PowerShell 5, plain `curl` is a different
command):

1. With the daemon off, the light looks grey and dimmed, and the script keeps
   responding (the tray menu opens right away).
2. Start the daemon (`npm start`): within a second it turns dim grey.
3. Go through the states:

   ```
   curl.exe "http://127.0.0.1:7777/state/working?session_id=prueba&cwd=C:/tmp/mi%20proyecto"   # azul, pulsando
   curl.exe "http://127.0.0.1:7777/state/waiting?session_id=prueba"   # ámbar
   curl.exe "http://127.0.0.1:7777/state/done?session_id=prueba"      # verde; a los 10 s vuelve a gris
   curl.exe "http://127.0.0.1:7777/state/idle?session_id=prueba"      # gris tenue
   ```

4. Project filter: set `CONFIG.project := "mi proyecto"`, Reload Script, and run:

   ```
   curl.exe "http://127.0.0.1:7777/state/waiting?session_id=otra&cwd=C:/tmp/otro"   # la luz NO cambia
   curl.exe "http://127.0.0.1:7777/state/working?session_id=prueba&cwd=C:/tmp/mi%20proyecto"   # azul
   curl.exe "http://127.0.0.1:7777/state?project=mi%20proyecto"   # lo mismo que mira la luz
   ```

5. Check by hand (on Windows 11, 2026-12-04, the script was already confirmed to
   run for real, with all four colours, the dimming, the reconnection and clicks
   going through the window; still pending are the tray menu, a real click and a
   real session start):
   - the window is a circle (no box around it) and clicks go through it;
   - it does not appear in the taskbar or in Alt+Tab, and it does not take focus;
   - it stays on top of the other windows;
   - it does not cover the taskbar, in all four corners (and with the taskbar at
     the top or on a side);
   - with display scaling of 125 % or 150 %, the size looks in proportion;
   - when you stop the daemon it dims without freezing the script, and when you
     start it again it recovers by itself.
6. Clean up the test sessions:

   ```
   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:7777/hook -ContentType 'application/json' -Body '{"session_id":"prueba","hook_event_name":"SessionEnd"}'
   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:7777/hook -ContentType 'application/json' -Body '{"session_id":"otra","hook_event_name":"SessionEnd"}'
   ```

### Uninstall

Tray menu → **Exit**, and delete the shortcut from `shell:startup` if you created
one. AutoHotkey is uninstalled from Settings → Apps.

---

## Differences from the Electron widget

- They are configured in the file, not from a menu.
- They ask `/state` every second instead of listening to `/events`: a change can
  take up to `pollIntervalMs` to show.
- On Mac there is no tooltip (the light does not receive the mouse);
  `claudeLight.status()` gives the same information. On Windows it is in the tray
  icon.
- On Windows the circle is a cut-out of the window: it has no halo and the edge
  is not smoothed. On light backgrounds the edge of the circle looks stepped,
  because `WinSetRegion` clips without antialiasing.
- Main screen only.

## Tests

`npm test` includes `widget-native/test/native-widgets.test.js`. It starts its own
daemon on a free port and checks, reading the scripts as they are: that the
configuration block has the daemon's keys and colours, that the regular expression
in the AutoHotkey script picks up the global state (and not that of one session),
and that the URL with `?project=` built by both widgets returns what is expected.
If there is a `lua` interpreter on the PATH, it also runs `init.lua` with a
mock of the Hammerspoon API (`widget-native/test/mac-widget-check.lua`); if not,
that test is skipped.
