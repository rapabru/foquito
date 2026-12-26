<h1 align="center">Claude Light</h1>

<p align="center">
  A small light on your screen that tells you what Claude Code is doing,<br>
  so you can look away while it works.
</p>

<p align="center"><b>English</b> · <a href="README.es.md">Español</a></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/img/states-light.png">
    <img src="docs/img/states-dark.png" alt="The light in its four states: idle (grey with a light rim), working (blue), waiting (amber) and done (green)" width="538">
  </picture>
</p>

| Light | State | What it means |
|-------|-------|---------------|
| Blue, pulsing | `working` | Claude Code is working |
| **Amber** | `waiting` | **it needs you**: a permission or an answer |
| Green | `done` | it finished; back to grey after 10 s |
| Grey, light rim | `idle` | nothing going on |

- **Always in sight, never in the way.** It stays on top, even over full-screen
  apps, and clicks go through it.
- **All your sessions in one light.** It shows the most urgent one, or only the
  project you choose.
- **Your colours, corner and size**, from the icon in the menu bar or the tray.
- **Real lights too.** LED strips with WLED, keyboards through OpenRGB, or anything
  in Home Assistant.
- **Local and careful.** It only listens on your own machine and never blocks a
  session.

Runs on macOS and Windows. Unofficial community project, not affiliated with or
endorsed by Anthropic.

## Download

You only need Claude Code. Get the file for your system from the
[latest release](https://github.com/rapabru/claude-light/releases/latest):

| System | File |
|--------|------|
| Windows | `claude-light-<version>-win-x64-setup.exe` |
| Windows, without installing | `claude-light-<version>-win-x64-portable.exe` (takes several seconds to open) |
| Mac with Apple Silicon (M1 or later) | `claude-light-<version>-mac-arm64.dmg` |
| Mac with an Intel processor | `claude-light-<version>-mac-x64.dmg` |

1. **Open it.** On a Mac, drag the app to Applications first. The builds are not
   signed with a developer certificate, so the system warns you the first time:
   - Windows, "Windows protected your PC": **More info → Run anyway**.
   - macOS 15 or later: try to open it once, then **System Settings → Privacy &
     Security → Open Anyway**.
   - macOS 14 or earlier: right-click the app → **Open** → **Open**.
2. **Connect it.** The app asks **¿Conectar con Claude Code?** (Connect to Claude
   Code?): choose **Conectar**. It adds its hooks to `settings.json`, with a backup
   and without touching the others. It never does it without asking.
3. **Send a prompt** in a new Claude Code session. The light turns blue.

There is no main window: everything is in the icon in the menu bar (macOS) or the
tray (Windows). Its menu is in Spanish; [this table](docs/en/usage.md#the-apps-menu)
translates it. To update or uninstall, see [the packaged app](docs/en/packaging.md).

## Run it from the repo

With Node.js 22.12 or later (20 is enough without the desktop widget):

```bash
git clone https://github.com/rapabru/claude-light.git
cd claude-light
npm run widget:install     # once: installs Electron
npm run install-hooks      # connects it to Claude Code, with a backup of settings.json
npm start                  # starts the daemon; leave it running
```

And in another terminal, from the same folder:

```bash
npm run widget             # shows the light
```

To see the four colours without waiting for a session: `npm run cli -- test`.
To disconnect it: `npm run uninstall-hooks`.

## What else it can do

| Feature | What it is |
|---------|------------|
| [Start at login](docs/en/usage.md#start-at-login) | from the app's menu, or with a command from the repo |
| [Hardware lights](docs/en/hardware.md) | WLED, OpenRGB and Home Assistant; templates for Hue, Govee and Luxafor. Tested so far with simulated devices only |
| [Notifications](docs/en/usage.md#notifications) | a system notice and a sound when a session needs you or finishes |
| [Terminal commands](docs/en/usage.md#cli) | see the state of each session, set it by hand or test the colours |
| [Lightweight widgets](docs/en/native-widgets.md) | with Hammerspoon (macOS) or AutoHotkey (Windows), without Electron |
| [HTTP API](docs/en/usage.md#http-api) | to build your own light: `GET /state`, a live stream and a web page |
| [Configuration](docs/en/usage.md#configuration) | port, colours, timings and log |

## How it works

```
Claude Code ──hooks──▶ local daemon (127.0.0.1:7777) ──▶ light on the screen
                                                    ├──▶ LED strips, keyboards…
                                                    └──▶ whatever you build
```

Claude Code runs a small program on each event of a session: a prompt, a
permission, the end. That program tells the **daemon**, which keeps the state of
every session and passes it on to the lights. In the downloadable app it all comes
in one package.

## Privacy and security

- The daemon listens on `127.0.0.1` only and rejects requests from web pages.
- The events carry the text of your prompts. They go from Claude Code to the daemon,
  inside your machine, and the daemon does not store that text. Nothing leaves it
  except the state, with the project name, if you set up lights of your own.
- Before sending an event, the hook checks that claude-light is the one listening.
  This protects you if another program takes the port by mistake, not from one that
  pretends to be claude-light.
- If the daemon is off, your sessions carry on as usual: the hooks have a short
  timeout and never return an error.
- Report security problems privately: see [SECURITY.md](SECURITY.md).

## If something fails

- **The light stays grey.** Restart the Claude Code sessions that were open when you
  connected it, and check in the menu that it says **Claude Code: conectado**.
- **The light is a dashed ring.** It cannot reach the daemon: open the app again, or run
  `npm start` from the repo.
- **It stays blue after you press Esc.** Update Claude Code to 2.1.335 or later.

More cases in [troubleshooting](docs/en/troubleshooting.md).

## Documentation

| Topic | Where |
|-------|-------|
| Using it: menu, CLI, notifications, configuration, API | [usage.md](docs/en/usage.md) |
| The packaged app: data, updating, uninstalling, building it | [packaging.md](docs/en/packaging.md) |
| Hardware lights | [hardware.md](docs/en/hardware.md) |
| Start at login from the repo | [autostart.md](docs/en/autostart.md) |
| Hammerspoon and AutoHotkey | [native-widgets.md](docs/en/native-widgets.md) |
| Troubleshooting | [troubleshooting.md](docs/en/troubleshooting.md) |
| HTTP contract and hooks | [http-contract.md](docs/en/http-contract.md), [hooks-reference.md](docs/en/hooks-reference.md) |

## Development

```bash
npm test     # node:test, no dependencies to install
```

The daemon uses Node's built-in modules only. The folders are described in
[usage.md](docs/en/usage.md#the-repo-folders), the roadmap is in [PLAN.md](PLAN.md)
and the changes in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
