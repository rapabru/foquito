English · [Español](../empaquetado.md)

# The packaged app

This is the version for people who do not have Node. How to download and open it:
[README](../../README.md#download). If something fails:
[Troubleshooting](troubleshooting.md#windows-protected-your-pc).

Tested on macOS with Apple Silicon and on Windows 11. Still to be tested: the x64
build on an Intel Mac, the Gatekeeper and SmartScreen warnings with a download, and
**Abrir al iniciar sesión** (Open at login).

The app's menu is in Spanish.

## Coming from Claude Light

Foquito used to be called Claude Light, and it is a separate app: it does not
take over its settings or touch its hooks. Before connecting Foquito, remove the
old one:

1. In Claude Light's menu: **Desconectar** (Disconnect), untick **Abrir al
   iniciar sesión** (Open at login) and choose **Salir** (Quit).
2. Uninstall it. Its data folder (`claude-light`) stays, and you can delete it
   once you have disconnected.
3. If you ran it from the repo, do it with the previous version, because the new
   one does not recognise its hooks or its autostart: `git checkout v0.6.0`,
   `npm run uninstall-hooks`, `npm run uninstall-autostart`, stop any daemon or
   widget still running, then go back to the
   branch you were on. If you used `CLAUDE_LIGHT_*` variables, they are now
   `FOQUITO_*`.

If Foquito is opened while the old app still holds the port, it shows the dashed
ring and will not connect: close the old one and open Foquito again. If you
deleted the old app without disconnecting it, remove the hooks that mention
`claude-light-hook` from `settings.json` by hand.

## What is inside

- Electron, with the daemon, the light and the tray menu in a single process.
- From the repo: `daemon/`, the `installer/settings-*.js` modules, the widget
  (`widget-electron/`), `package.json` and `LICENSE`. `config.json`, the tests and
  `node_modules` are left out.
- The Go hook (`hook/`), already compiled. It does not need Node.
- `THIRD_PARTY_NOTICES`, in the resources folder: the license notices of the Go
  runtime in the hook and of the Windows installer components. Redo it by hand
  when the version of Go, electron-builder or the NSIS plugins changes. A test
  fails if the version of Go or electron-builder is not the one the notice names;
  nothing checks the NSIS plugins.

If a Foquito daemon already owns the port when the app starts, the app uses
that one.

**Conectar con Claude Code** (Connect to Claude Code) copies the hook to the data
folder and adds to `settings.json` hooks that run that copy, with a backup of the
file and leaving other hooks alone. It replaces any Foquito hooks that were
there, the repo's too, and **Desconectar** (Disconnect) removes them whether they
are the app's or the repo's. When it opens, the app brings its hook copy and the
port of its own hooks up to date. It never adds hooks on its own.

## Where the data is

| System | Folder |
|--------|--------|
| macOS | `~/Library/Application Support/foquito/` (for example, `/Users/ana/Library/Application Support/foquito/`) |
| Windows | `%APPDATA%\foquito\` (for example, `C:\Users\ana\AppData\Roaming\foquito\`) |

**Abrir la carpeta de configuración** (Open the settings folder) opens it. The
portable build and the installer use the same one.

| File | What it is |
|------|------------|
| `config.json` | daemon configuration. It is not created for you: start from [config.example.json](../../config.example.json) |
| `prefs.json` | what you choose in the menu (corner, size, colours…) |
| `logs/daemon.log` | the log |
| `bin/foquito-hook` (`.exe` on Windows) | the copy of the hook that Claude Code runs |

They are separate from the repo's and are not migrated. The repo's CLI and
`install-hooks` read the repo's `config.json`, not the app's. The exception: if
you chose no port and the default one refuses the connection, the CLI tries the
app's (see [CLI](usage.md#cli)). If you change the port in the app's one,
its hooks are updated when you open the app again.

## Updating

The app does not update itself. Choose **Salir** (Quit), download the new version
and install it over the old one or replace it. The data stays. With the portable
build, if the file name or folder changes, turn **Abrir al iniciar sesión** (Open
at login) on again.

## Uninstalling

Uninstalling does not touch `settings.json`. First of all, choose
**Desconectar**.

1. **Desconectar**.
2. Untick **Abrir al iniciar sesión** and choose **Salir**.
3. Remove the app:
   - macOS: drag it to the Trash.
   - Windows with the installer: **Settings → Apps → Installed apps → Foquito
     → Uninstall**. The uninstaller also removes the login entry.
   - Windows portable: delete the `.exe`.
4. If you want, delete the data folder.

The `settings.json.foquito-<date>.bak` backups stay next to `settings.json`.

If you uninstalled without disconnecting, the hooks still point to the executable
in the data folder, which exits with 0 without writing anything. If you also
delete that folder, the hooks fail on every event. To remove them, install the app
again and choose **Desconectar**, or run `npm run uninstall-hooks` from the repo.

## Building it

Requirements:

- Node 20.15 or later (or 22.2 or later).
- Go 1.27.5 or later (the version `hook/go.mod` asks for).

From the repo root:

```bash
npm --prefix packaging ci
npm --prefix packaging run dist:mac    # on a Mac
npm --prefix packaging run dist:win    # on Windows
```

The result is in `dist/`:

| System | Files |
|--------|-------|
| macOS | `foquito-<version>-mac-arm64.dmg` and `.zip`, `-mac-x64.dmg` and `.zip` (117 to 128 MB) |
| Windows | `foquito-<version>-win-x64-setup.exe` and `-win-x64-portable.exe` (about 111 MB) |

Each `dist:*` compiles the hook and draws the icon first. The version comes from
the root `package.json`. To compile only the hook, for macOS (arm64 and x64) and
Windows (x64):

```bash
npm --prefix packaging run build-hook
```

**The Mac signature is ad-hoc** (`identity: '-'` in
`packaging/electron-builder.config.mjs`). It identifies nobody and Gatekeeper
still warns, but without it macOS reports the app as damaged on Apple Silicon.

**The Windows builds are made on Windows.** On an Apple Silicon Mac without
Rosetta, the stable `makensis` that `dist:win` uses does not run.
