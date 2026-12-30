[English](en/packaging.md) · Español

# La app empaquetada

Es la versión para quien no tiene Node. Cómo bajarla y abrirla:
[README](../README.es.md#descargar). Si algo falla:
[Problemas frecuentes](problemas-frecuentes.md#windows-protegió-su-pc).

Probada en macOS con Apple Silicon y en Windows 11. Falta probar la versión x64 en
una Mac Intel, los avisos de Gatekeeper y de SmartScreen con una descarga, y
**Abrir al iniciar sesión**.

## Si venías de Claude Light

Foquito se llamaba Claude Light y es una app aparte: no toma sus ajustes ni toca
sus hooks. Antes de conectar Foquito, sacá la anterior:

1. En el menú de Claude Light: **Desconectar**, desmarcá **Abrir al iniciar
   sesión** y elegí **Salir**.
2. Desinstalala. Su carpeta de datos (`claude-light`) queda y la podés borrar
   después de desconectar.
3. Si la corrías desde el repo, hacelo con la versión anterior, porque la nueva no
   reconoce sus hooks ni su autoarranque: `git checkout v0.6.0`,
   `npm run uninstall-hooks`, `npm run uninstall-autostart`, cerrá el daemon y el
   widget que sigan corriendo y volvé a la rama en
   la que estabas. Si usabas variables `CLAUDE_LIGHT_*`, ahora son `FOQUITO_*`.

Si Foquito ya está abierta mientras la anterior ocupa el puerto, muestra el aro
punteado y no deja conectar: cerrá la anterior y volvé a abrir Foquito. Si
borraste la anterior sin desconectarla, sacá a mano de `settings.json` los hooks
que nombran `claude-light-hook`.

## Qué lleva adentro

- Electron, con el daemon, la luz y el menú de la bandeja en un solo proceso.
- Del repo: `daemon/`, los módulos `installer/settings-*.js`, el widget
  (`widget-electron/`), `package.json` y `LICENSE`. No entran `config.json`, los
  tests ni `node_modules`.
- El hook en Go (`hook/`), ya compilado. No necesita Node.
- `THIRD_PARTY_NOTICES`, en la carpeta de recursos: los avisos de licencia del
  runtime de Go del hook y de los componentes del instalador de Windows. Se rehace
  a mano cuando cambia la versión de Go, de electron-builder o de los plugins de
  NSIS. Un test falla si la versión de Go o de electron-builder no es la que
  nombra el aviso; los plugins de NSIS no los controla nada.

Si al arrancar ya hay un daemon de Foquito en el puerto, la app usa ese.

**Conectar con Claude Code** copia el hook a la carpeta de datos y agrega a
`settings.json` hooks que ejecutan esa copia, con un backup del archivo y sin
tocar los demás. Reemplaza los hooks de Foquito que hubiera, también los del
repo, y **Desconectar** los quita sean de la app o del repo. Al abrirse, la app
pone al día la copia del hook y el puerto de sus propios hooks. No agrega hooks
por su cuenta.

## Dónde quedan los datos

| Sistema | Carpeta |
|---------|---------|
| macOS | `~/Library/Application Support/foquito/` (por ejemplo, `/Users/ana/Library/Application Support/foquito/`) |
| Windows | `%APPDATA%\foquito\` (por ejemplo, `C:\Users\ana\AppData\Roaming\foquito\`) |

La abre **Abrir la carpeta de configuración**. El portable y el instalador usan la
misma.

| Archivo | Qué es |
|---------|--------|
| `config.json` | configuración del daemon. No se crea solo: partí de [config.example.json](../config.example.json) |
| `prefs.json` | lo que elegís en el menú (esquina, tamaño, colores…) |
| `logs/daemon.log` | el log |
| `bin/foquito-hook` (`.exe` en Windows) | la copia del hook que ejecuta Claude Code |

Son aparte de los del repo y no se migran. La CLI del repo e `install-hooks` leen
el `config.json` del repo, no el de la app. La excepción: si no elegiste puerto y
el de defecto rechaza la conexión, la CLI prueba el de la app (ver
[CLI](uso.md#cli)). Si cambiás el puerto en el de la app, sus hooks se
actualizan al volver a abrirla.

## Actualizar

La app no se actualiza sola. Elegí **Salir**, bajá la versión nueva e instalala
encima o reemplazá la anterior. Los datos quedan. Con el portable, si cambia el
nombre o la carpeta del archivo, volvé a activar **Abrir al iniciar sesión**.

## Desinstalar

Desinstalar no toca `settings.json`. Antes de nada, elegí **Desconectar**.

1. **Desconectar**.
2. Desmarcá **Abrir al iniciar sesión** y elegí **Salir**.
3. Quitá la app:
   - macOS: arrastrala a la Papelera.
   - Windows con instalador: **Configuración → Aplicaciones → Aplicaciones
     instaladas → Foquito → Desinstalar**. El desinstalador también quita la
     entrada de inicio de sesión.
   - Windows portable: borrá el `.exe`.
4. Si querés, borrá la carpeta de datos.

Los backups `settings.json.foquito-<fecha>.bak` quedan junto a
`settings.json`.

Si desinstalaste sin desconectar, los hooks siguen apuntando al ejecutable de la
carpeta de datos, que sale con 0 sin escribir nada. Si además borrás esa carpeta,
los hooks fallan en cada evento. Para quitarlos, volvé a instalar la app y elegí
**Desconectar**, o usá `npm run uninstall-hooks` desde el repo.

## Cómo se construye

Requisitos:

- Node 20.15 o más nuevo (o 22.2 o más nuevo).
- Go 1.27.5 o más nuevo (la versión que pide `hook/go.mod`).

Desde la raíz del repo:

```bash
npm --prefix packaging ci
npm --prefix packaging run dist:mac    # en una Mac
npm --prefix packaging run dist:win    # en Windows
```

El resultado queda en `dist/`:

| Sistema | Archivos |
|---------|----------|
| macOS | `foquito-<versión>-mac-arm64.dmg` y `.zip`, `-mac-x64.dmg` y `.zip` (entre 117 y 128 MB) |
| Windows | `foquito-<versión>-win-x64-setup.exe` y `-win-x64-portable.exe` (unos 111 MB) |

Cada `dist:*` compila antes el hook y dibuja el ícono. La versión sale del
`package.json` de la raíz. Para compilar solo el hook, para macOS (arm64 y x64) y
Windows (x64):

```bash
npm --prefix packaging run build-hook
```

**La firma de Mac es ad-hoc** (`identity: '-'` en
`packaging/electron-builder.config.mjs`). No identifica a nadie y Gatekeeper avisa
igual, pero sin ella macOS da la app por dañada en Apple Silicon.

**Los de Windows se arman en Windows.** En una Mac con Apple Silicon sin Rosetta,
el `makensis` estable que usa `dist:win` no corre.
