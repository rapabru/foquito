<p align="center">
  <img src="docs/img/logo.png" alt="Foquito logo: a violet light bulb" width="72">
</p>

<h1 align="center">Foquito</h1>

<p align="center">
  A small light on your screen that tells you what Claude Code is doing,<br>
  so you can look away while it works.
</p>

<p align="center"><b>English</b> · <a href="README.es.md">Español</a></p>

<p align="center">
  <a href="https://github.com/rapabru/foquito/releases/latest"><img src="docs/img/download-en.png" alt="Download for macOS and Windows" width="300"></a>
</p>

<p align="center">Coming from Claude Light? Foquito is a new app: <a href="docs/en/packaging.md#coming-from-claude-light">disconnect and uninstall the old one first</a>.</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/img/hero-en-light.png">
    <img src="docs/img/hero-en-dark.png" alt="Drawing of a screen: a terminal asks “Run the tests?” while, in the top right corner, the light glows amber with the label “Needs you”; the bulb in the menu bar is amber too" width="760">
  </picture>
</p>

## What the light tells you

<table>
<tr>
<td width="88" align="center"><img src="docs/img/light-working.png" alt="Blue light, pulsing" width="64"></td>
<td><b>Working</b><br>Blue, pulsing: Claude Code is on it.</td>
</tr>
<tr>
<td width="88" align="center"><img src="docs/img/light-waiting.png" alt="Amber light" width="64"></td>
<td><b>Needs you</b><br>Amber: a permission or an answer.</td>
</tr>
<tr>
<td width="88" align="center"><img src="docs/img/light-done.png" alt="Green light" width="64"></td>
<td><b>Done</b><br>Green: it finished. Back to grey after 10 s.</td>
</tr>
<tr>
<td width="88" align="center"><img src="docs/img/light-idle.png" alt="Grey light with a light rim" width="64"></td>
<td><b>Idle</b><br>Grey with a light rim: nothing going on.</td>
</tr>
<tr>
<td width="88" align="center"><img src="docs/img/light-offline.png" alt="Empty dashed ring" width="64"></td>
<td><b>No connection</b><br>Dashed ring: see <a href="#if-something-fails">if something fails</a>.</td>
</tr>
</table>

- **Always in sight, never in the way.** It stays on top, even over full-screen
  apps, and clicks go through it.
- **All your sessions in one light:** the most urgent one, or only the project you
  choose.
- **Your colours, corner and size,** from the bulb in the menu bar or the tray. The
  bulb is violet at rest and takes the colour of the state.
- **Real lights too:** WLED strips, OpenRGB keyboards or Home Assistant
  ([hardware](docs/en/hardware.md), tested so far with simulated devices only).

An unofficial community project, not affiliated with or endorsed by Anthropic.

## Download

You only need Claude Code. Get your file from the
[latest release](https://github.com/rapabru/foquito/releases/latest):

| System | File ends in |
|--------|--------------|
| Windows | `win-x64-setup.exe` |
| Windows, without installing (slower to open) | `win-x64-portable.exe` |
| Mac with Apple Silicon (M1 or later) | `mac-arm64.dmg` |
| Mac with an Intel processor | `mac-x64.dmg` |

1. **Open it.** On a Mac, drag the app to Applications first. The builds are not
   signed with a developer certificate, so the system warns you the first time.

   <details>
   <summary>How to open it anyway</summary>

   - Windows, "Windows protected your PC": **More info → Run anyway**.
   - macOS 15 or later: try to open it once, then **System Settings → Privacy &
     Security → Open Anyway**.
   - macOS 14 or earlier: right-click the app → **Open** → **Open**.

   </details>

2. **Connect it.** The app asks **¿Conectar con Claude Code?** (Connect to Claude
   Code?): choose **Conectar**. It adds its hooks to Claude Code's `settings.json`,
   with a backup and without touching the others. It never does it without asking.
3. **Send a prompt** in a new Claude Code session. The light turns blue.

There is no main window: everything is in the bulb icon, in
the menu bar (macOS) or the tray (Windows). Its menu is in Spanish;
[this table](docs/en/usage.md#the-apps-menu) translates it. To update or uninstall,
see [the packaged app](docs/en/packaging.md).

<details>
<summary>Run it from the repo instead</summary>

With Node.js 22.12 or later (20 is enough without the desktop widget):

```bash
git clone https://github.com/rapabru/foquito.git
cd foquito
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

</details>

## What else it can do

| Feature | What it is |
|---------|------------|
| [Start at login](docs/en/usage.md#start-at-login) | from the app's menu, or a command from the repo |
| [Notifications](docs/en/usage.md#notifications) | a system notice and a sound when it needs you or finishes |
| [Terminal commands](docs/en/usage.md#cli) | see each session, set the state or test the colours |
| [Lightweight widgets](docs/en/native-widgets.md) | Hammerspoon (macOS) or AutoHotkey (Windows), without Electron |
| [HTTP API](docs/en/usage.md#http-api) | build your own light |
| [Configuration](docs/en/usage.md#configuration) | port, colours, timings and log |

More docs: [usage](docs/en/usage.md) ·
[start at login from the repo](docs/en/autostart.md) ·
[HTTP contract](docs/en/http-contract.md) · [hooks](docs/en/hooks-reference.md)

## If something fails

- **The light stays grey.** Restart the Claude Code sessions that were open when you
  connected it, and check that the menu says **Claude Code: conectado** (connected).
- **The light is a dashed ring.** It cannot reach the daemon, the small program behind
  the light: open the app again, or run `npm start` from the repo.
- **It stays blue after you press Esc.** Update Claude Code to 2.1.335 or later.

More cases in [troubleshooting](docs/en/troubleshooting.md).

## Privacy and security

- The daemon listens on `127.0.0.1` only and rejects
  requests from web pages.
- The events carry the text of your prompts. The daemon does not store it, and
  nothing leaves your machine except the state, with the project name, if you set up
  lights of your own.
- Report security problems privately: see [SECURITY.md](SECURITY.md).

<details>
<summary>How it works</summary>

```
Claude Code ──hooks──▶ local daemon (127.0.0.1:7777) ──▶ light on the screen
                                                    ├──▶ LED strips, keyboards…
                                                    └──▶ whatever you build
```

Claude Code runs a small program (a hook) on each event of a session: a prompt, a
permission, the end. It tells the **daemon**, which keeps the state of every session
and passes it on to the lights. The downloadable app includes it all.

Before sending an event, the hook checks that Foquito is the one listening. This
protects you if another program takes the port by mistake, not from one that pretends
to be Foquito. If the daemon is off, your sessions carry on as usual: the hooks
have a short timeout and never return an error.

</details>

## Development

```bash
npm test
```

The tests use `node:test`, with no dependencies to install, and the daemon uses Node's
built-in modules only. See
[the folders](docs/en/usage.md#the-repo-folders), the [roadmap](PLAN.md) and the
[changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
