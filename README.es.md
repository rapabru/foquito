# Claude Light

[English](README.md) · **Español**

Una luz de estado para las sesiones de Claude Code. Muestra en pantalla, y si
querés también en hardware RGB, si una sesión está trabajando, esperando tu
respuesta o terminó. Funciona en macOS y Windows.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/img/states-light.png">
    <img src="docs/img/states-dark.png" alt="La luz en sus cuatro estados: idle (gris tenue), working (azul), waiting (ámbar) y done (verde)" width="538">
  </picture>
</p>

| Estado    | Color           | Cuándo |
|-----------|-----------------|--------|
| `working` | azul, pulsando  | una sesión está trabajando |
| `waiting` | ámbar           | necesita un permiso o tu respuesta |
| `done`    | verde           | terminó; vuelve a `idle` a los 10 s |
| `idle`    | gris tenue      | reposo |

Con varias sesiones abiertas, la luz muestra la más urgente
(`waiting > working > done > idle`), o solo las de un proyecto si se lo pedís.

> Proyecto comunitario no oficial. No está afiliado ni avalado por Anthropic.

## Contenido

- [Cómo funciona](#cómo-funciona)
- [Requisitos](#requisitos)
- [Empezar](#empezar)
  - [Descargar](#descargar)
  - [Desde el repo](#desde-el-repo)
  - [Hooks](#hooks)
- [CLI](#cli)
- [Widget de escritorio (Electron)](#widget-de-escritorio-electron)
- [Widgets nativos (Hammerspoon / AutoHotkey)](#widgets-nativos-hammerspoon--autohotkey)
- [Luces de hardware](#luces-de-hardware)
- [Notificaciones](#notificaciones)
- [Arranque automático](#arranque-automático)
- [Configuración](#configuración)
- [API HTTP](#api-http)
- [Seguridad y privacidad](#seguridad-y-privacidad)
- [Problemas frecuentes](#problemas-frecuentes)
- [Desarrollo](#desarrollo)
- [Versiones](#versiones)
- [Licencia](#licencia)

## Cómo funciona

```
Hooks de Claude Code ──HTTP──▶ daemon local (127.0.0.1:7777)
                                 ├─ SSE  /events ──▶ widget Electron (opción A)
                                 ├─ GET  /state  ──▶ widgets nativos (opción B)
                                 └─ adaptadores de hardware (WLED, OpenRGB, Home Assistant…)
```

- Los **hooks** mandan cada evento de la sesión al daemon. Tienen un timeout
  corto y fallan en silencio: si el daemon está apagado, la sesión sigue igual.
- El **daemon** (Node.js, solo módulos nativos) lleva un estado por sesión y
  publica el global.
- Los **widgets** y los **adaptadores** lo muestran. Se pueden usar varios a la vez.

En la [app para descargar](#descargar), el daemon, la luz y el menú de la bandeja
corren en un solo proceso de Electron, y el hook es un ejecutable chico escrito en
Go.

```
daemon/              servidor, máquina de estados y adaptadores de hardware
widget-electron/     opción A: widget de escritorio multiplataforma
widget-native/mac/   opción B: Hammerspoon
widget-native/win/   opción B: AutoHotkey v2
installer/           instaladores de los hooks y del arranque automático
hook/                el hook de eventos en Go, para la app para descargar
packaging/           arma la app para descargar
scripts/             hardware falso para probar
docs/                contrato HTTP, hooks, hardware, arranque automático, empaquetado (en inglés, en docs/en/)
```

## Requisitos

Con la [app para descargar](#descargar) solo necesitás Claude Code: Node.js no
hace falta. Para usarlo desde el repo:

- Node.js 20 o superior para el daemon y los instaladores.
- Node.js 22.12 o superior para instalar el widget Electron.
- Opcional: [Hammerspoon](https://www.hammerspoon.org) (macOS) o
  [AutoHotkey v2](https://www.autohotkey.com) (Windows) para los widgets nativos.

## Empezar

### Descargar

La app es para quien no tiene Node.js. Se baja de la
[página de releases](https://github.com/rapabru/claude-light/releases). Los
ejecutables están desde la 0.5.0.

| Archivo | Para qué |
|---------|----------|
| `claude-light-<versión>-win-x64-setup.exe` | Windows, instalador: instala la app para tu usuario y la suma al menú Inicio |
| `claude-light-<versión>-win-x64-portable.exe` | Windows, portable: se ejecuta tal cual, sin instalar. Se descomprime en cada arranque, así que tarda varios segundos en abrir |
| `claude-light-<versión>-mac-arm64.dmg` | Mac con Apple Silicon (M1 o posterior): se abre y se arrastra la app a Aplicaciones |
| `claude-light-<versión>-mac-x64.dmg` | Mac con procesador Intel: lo mismo |

Cada versión de Mac está también como `.zip`, con la misma app.

**Los ejecutables no están firmados** con un certificado de desarrollador, así que
el sistema avisa la primera vez. Abrí solo archivos bajados de la página de
releases.

- **Windows**, «Windows protegió su PC»: **Más información → Ejecutar de todas
  formas**.
- **macOS 14 o anterior**: clic derecho (o Control-clic) sobre la app → **Abrir**
  → **Abrir**.
- **macOS 15 o posterior**: intentá abrir la app una vez y después andá a
  **Configuración del Sistema → Privacidad y seguridad** y pulsá **Abrir
  igualmente** (Open Anyway).

Más detalles: [docs/problemas-frecuentes.md](docs/problemas-frecuentes.md#windows-protegió-su-pc).

La app no tiene ventana principal ni ícono en el Dock o en la barra de tareas: muestra la
luz y un ícono en la barra de menú (macOS) o en la bandeja (Windows). En el primer
arranque pregunta **¿Conectar con Claude Code?**, con **Ahora no** y
**Conectar**. No agrega hooks si no aceptás, y no pregunta si ya hay hooks de
claude-light.

También se puede hacer después desde el menú:

| Opción del menú | Qué hace |
|-----------------|----------|
| **Conectar con Claude Code** | suma los hooks a `settings.json` (con backup), sin tocar los demás |
| **Desconectar** | quita los hooks de claude-light |
| **Abrir al iniciar sesión** | la app arranca sola al iniciar sesión |
| **Abrir la carpeta de configuración** | abre la carpeta de datos de la app |

Una línea arriba de esas opciones muestra la conexión:

| Línea de estado | Qué significa |
|-----------------|---------------|
| **Claude Code: conectado** | está conectada |
| **Claude Code: conectado a medias** | falta un hook o el ejecutable del hook, o apuntan a otro puerto |
| **Claude Code: conectado por otra instalación** | los hooks son de otra instalación, por ejemplo la del repo |
| **Claude Code: sin conectar** | no hay hooks de claude-light |
| **Claude Code: no pude leer settings.json** | no se pudo leer `settings.json` |

Si está conectada pero sin el hook `Interrupt`, debajo aparece otra línea, según
la causa:

- Hay una versión vieja: **Al cancelar, la luz tarda en apagarse: actualizá Claude Code a la 2.1.335 o más nueva**.
- No encontró ningún `claude`, o alguno no contestó (y ninguno es viejo):
  **Al cancelar, la luz tarda en apagarse: no pude ver qué versión de Claude Code tenés**.

La versión se consulta al abrir la app y al conectar. Después de actualizar no
hace falta cerrarla: mientras se ve el aviso, al pasar el mouse por el ícono
vuelve a consultar, como mucho una vez por minuto, y si ya se puede agrega el
hook y el aviso se va. Más en
[problemas frecuentes](docs/problemas-frecuentes.md#la-luz-queda-azul-después-de-interrumpir-con-esc).

Las sesiones de Claude Code que ya estaban abiertas pueden necesitar un
reinicio. En la Mac, mové la app a Aplicaciones antes de activar **Abrir al
iniciar sesión**. Dónde guarda sus datos y cómo desinstalarla:
[docs/empaquetado.md](docs/empaquetado.md).

### Desde el repo

Cloná el repo (o bajá el código fuente de un
[release](https://github.com/rapabru/claude-light/releases)) y, desde su
carpeta:

```bash
npm start                  # 1. levanta el daemon en http://127.0.0.1:7777
npm run install-hooks      # 2. suma los hooks a ~/.claude/settings.json (con backup)
npm run widget:install     # 3. una sola vez: instala Electron dentro de widget-electron/
npm run widget             #    y muestra la luz
```

Abrí una sesión nueva de Claude Code y mandá un mensaje: la luz se pone azul.

Para probarlo sin hooks:

```bash
curl http://127.0.0.1:7777/state/working
curl http://127.0.0.1:7777/state
```

La luz también es una página web: abrí `http://127.0.0.1:7777/widget` en el navegador.

### Hooks

Estos comandos son para el repo. La app se conecta desde el menú de la bandeja.

```bash
npm run install-hooks      # suma sus hooks sin tocar los demás
npm run uninstall-hooks    # quita solo lo que agregó
```

Opciones: `--dry-run` (muestra qué cambiaría), `--settings <ruta>` y
`--port <n>`. El backup queda junto al archivo, como
`settings.json.claude-light-<fecha>.bak`. Los hooks ejecutan
`node installer/claude-light-hook.mjs`: si movés el repo, volvé a correr
`npm run install-hooks`.

## CLI

`claude-light` lee y fija el estado desde la terminal. Se ejecuta con
`npm run cli -- <comando>` o `node bin/claude-light.js <comando>` (tras
`npm link`, basta con `claude-light`):

```bash
npm run cli -- status                    # estado global y sesiones: proyecto, estado y hace cuánto
npm run cli -- status --project mi-app   # solo ese proyecto (--json imprime el JSON crudo)
npm run cli -- set waiting               # fija un estado a mano: idle, working, waiting o done
npm run cli -- clear                     # quita la sesión que dejó set (--all: todas las sesiones)
npm run cli -- test                      # idle → working → waiting → done, 2 s cada uno (--delay <ms>)
```

`test` pasa por el daemon con una sesión propia (`cli-test`), así que todos los
widgets y las luces de hardware muestran cada color. Al terminar, o si pulsás
Ctrl+C, cierra esa sesión y deja todo como estaba. `set` usa la sesión `manual`
salvo que pases `--session-id <id>` (y `--cwd <ruta>` para darle un proyecto);
como cualquier sesión, desaparece tras 30 minutos sin eventos, o en el momento
con `clear` (`clear --session-id <id>` para otra). `clear --all` quita todas las
sesiones, por ejemplo después de un cuelgue; las de Claude Code vuelven con su
próximo evento. Todos los
comandos aceptan `--port <n>`; si no, usan el puerto del daemon (`config.json`
o `CLAUDE_LIGHT_PORT`). Si el daemon no está corriendo, lo dicen y salen con
código 1.

La CLI también llega a la [app empaquetada](docs/empaquetado.md) en macOS y
Windows. Si no elegiste puerto (ni `--port`, ni `CLAUDE_LIGHT_PORT`, ni
`CLAUDE_LIGHT_CONFIG`, ni `port` en el `config.json` del repo) y el de defecto
rechaza la conexión, prueba el puerto del `config.json` de la app, comprueba que
ahí conteste claude-light y lo dice en una línea por stderr. No encuentra una app
abierta con `--user-data-dir`.

## Widget de escritorio (Electron)

<p align="center">
  <img src="docs/img/pulse.gif" alt="La luz pulsando mientras una sesión trabaja" width="137">
</p>

Una luz redonda y sin bordes en una esquina de la pantalla: siempre encima
(también sobre apps en pantalla completa), en todos los escritorios y sin ícono
en el Dock ni en la barra de tareas. Los clics la atraviesan, así que nunca tapa
lo que hay debajo. Si el daemon se apaga, la luz se atenúa y se reconecta sola
cuando vuelve.

Todo se configura desde su ícono en la barra de menú (macOS) o en la bandeja (Windows):

- qué está mirando y en qué estado está;
- **Mostrar la luz**;
- **Mirar**: todas las sesiones o un proyecto activo;
- **Esquina** (4 posiciones) y **Tamaño**;
- **Colores**: el de cada estado (en reposo, trabajando, esperando y terminó), de
  una paleta o con **Otro…**, que abre un selector libre. Cambian solo la luz del
  widget y su ícono; el hardware sigue con los de `config.json`. **Volver a los de
  config.json** quita los propios;
- **Pantalla**, si hay más de un monitor (si ese monitor se desconecta, la luz
  vuelve a la principal);
- **Salir**.

La [app para descargar](#descargar) tiene este mismo menú, más las opciones de
conexión.

<p align="center">
  <img src="docs/img/sizes.png" alt="La luz en tamaños de 24, 32, 48, 64 y 96 px" width="560">
</p>

Las preferencias se guardan en `prefs.json`, en la carpeta de datos de la app
(`~/Library/Application Support/claude-light-widget` en macOS,
`%APPDATA%\claude-light-widget` en Windows). El puerto sale de `config.json` o
de `CLAUDE_LIGHT_PORT`, igual que el del daemon. La app para descargar usa su
propia carpeta, `claude-light`
([dónde quedan los datos](docs/empaquetado.md#dónde-quedan-los-datos)).

Para probarlo sin tocar tus preferencias ni el widget que ya está abierto, se lo
puede lanzar contra otro daemon y con otra carpeta de datos:

```bash
CLAUDE_LIGHT_PORT=7790 node daemon/index.js
cd widget-electron
CLAUDE_LIGHT_PORT=7790 npx electron . --user-data-dir=/tmp/claude-light-prueba
```

En Windows 11 (2026-12-04) se verificó que anda bien, incluido el arranque
automático con este widget. Falta probar a mano el menú de la bandeja, un clic
real y un inicio de sesión real, además del submenú Pantalla con dos monitores y
que quede encima de un video en pantalla completa.

## Widgets nativos (Hammerspoon / AutoHotkey)

Alternativas livianas que no necesitan Electron: un script de Hammerspoon para
macOS (`widget-native/mac/init.lua`) y uno de AutoHotkey v2 para Windows
(`widget-native/win/claude-light.ahk`). Consultan `GET /state` cada segundo,
pulsan en `working`, se atenúan si el daemon no responde y se recuperan solos.
Puerto, proyecto, esquina, tamaño, margen, intervalo y colores se configuran
arriba de cada archivo. Pueden convivir con el widget Electron: por defecto van
abajo a la derecha.

Instalación, prueba y desinstalación: [widget-native/README.md](widget-native/README.md).

## Luces de hardware

El daemon también puede manejar luces físicas:

| Adaptador | Dispositivo | Cómo |
|-----------|-------------|------|
| `wled` | tiras LED con [WLED](https://kno.wled.ge) | API JSON por HTTP; efecto de respiración en `working` |
| `openrgb` | teclado, mouse, RAM… con [OpenRGB](https://openrgb.org) | servidor SDK de OpenRGB por TCP |
| `homeassistant` | lo que tengas en [Home Assistant](https://www.home-assistant.io) | webhook |
| plantillas | Philips Hue, Govee (LAN), Luxafor | ejemplos sin activar para partir de ahí |

Se agregan a la lista `adapters` de `config.json`; en `config.example.json` hay
un ejemplo desactivado de cada uno. Cada adaptador puede seguir a un solo
proyecto (`"project"`) y tener sus propios colores (`"colors"`). Si uno está mal
configurado o no responde, se avisa en el log y se saltea; el resto sigue andando.

```bash
node daemon/index.js --dry-run                  # anota lo que mandaría, sin tocar la red
node daemon/index.js --config /ruta/config.json # usar otro archivo de configuración
node daemon/index.js --log-file logs/daemon.log # log en un archivo que rota por tamaño
node scripts/fake-hardware.js --config-out /tmp/cl.json   # hardware falso para probar
```

Detalle de cada adaptador y qué probar con el hardware real:
[docs/hardware.md](docs/hardware.md).

## Notificaciones

El daemon también puede mostrar una notificación del sistema y tocar un sonido
cuando una sesión pasa a `waiting` o `done`, por ejemplo «mi-proyecto: necesita
tu respuesta». Viene apagado; activalo en `config.json`:

```json
"notify": { "enabled": true, "states": ["waiting", "done"], "lang": "es", "sound": true, "banner": true, "cooldownMs": 10000 }
```

`lang` elige el idioma del texto: `"es"` (`necesita tu respuesta`, `terminó`),
que es el valor por defecto, o `"en"` (`needs your reply`, `finished`).

| Sistema | Notificación | Sonido |
|---------|--------------|--------|
| macOS | `osascript` | `afplay` (Glass en `waiting`, Ping en `done`) |
| Windows | toast con PowerShell (o un globo en el área de notificación) | sonidos del sistema |
| Linux | `notify-send`, si está instalado | pista de sonido para el servidor de notificaciones |

El mismo proyecto y estado no se anuncian dos veces dentro de `cooldownMs`. Si
falta un comando o falla, el daemon lo anota una vez como aviso y sigue. En
macOS, la primera notificación puede pedir permiso para Script Editor u
`osascript` (Ajustes del Sistema → Notificaciones).

## Arranque automático

Con la app para descargar, usá **Abrir al iniciar sesión** en su menú. Estos
comandos son para el repo:

```bash
npm run install-autostart                        # el daemon arranca solo al iniciar sesión
npm run install-autostart -- --widget electron   # y también el widget Electron
npm run uninstall-autostart                      # lo quita
```

En macOS usa agentes de `launchd` (`~/Library/LaunchAgents/local.claude-light.*.plist`).
En Windows, una tarea programada al iniciar sesión, sin ventana de consola, o con
`--method startup` un lanzador en la carpeta Inicio. Opciones: `--dry-run`
(muestra archivos y comandos sin tocar nada), `--widget electron|none` (por
defecto `none`), `--node <ruta>` y, en Windows, `--restart` (cierra lo que está
corriendo y lanza lo nuevo ya, sin cerrar sesión). El daemon escribe `logs/daemon.log` y lo
rota por tamaño (`--log-file`), errores incluidos; lo que falle antes de abrir
ese log (node que no arranca, una opción mal escrita) va a
`logs/daemon-salida.log`. El widget anota en `logs/widget.log`. Instalalo desde la carpeta donde va a quedar el repo, y
reinstalalo si lo movés o cambiás de versión de Node. Hammerspoon y AutoHotkey
se arrancan con su propio mecanismo.

Más detalles: [docs/autostart.md](docs/autostart.md).

## Configuración

Copiá `config.example.json` a `config.json` y ajustalo. `config.json` no se
versiona, porque puede contener IPs o tokens de tu red.

La app para descargar no lee el `config.json` del repo: tiene el suyo, en su
carpeta de datos. No se crea solo y no se migra nada; partí de
[config.example.json](config.example.json). Volvé a abrir la app después de
editarlo.

| Clave | Por defecto | Qué es |
|-------|-------------|--------|
| `port` | `7777` | puerto del daemon (también `CLAUDE_LIGHT_PORT`) |
| `doneToIdleMs` | `10000` | cuánto dura `done` |
| `sessionTimeoutMs` | `1800000` | se olvida una sesión que lleva este tiempo sin dar señales |
| `staleWorkingMs` | `600000` | descarta un `working` que nunca terminó |
| `idlePromptIsWaiting` | `false` | tomar el recordatorio de inactividad como `waiting` |
| `colors` | los de las imágenes | un color por estado (el widget Electron puede pisarlos desde su menú **Colores**, solo en ese widget y su ícono) |
| `adapters` | ninguno | luces de hardware |
| `logFile` | `null` (consola) | escribe el log en este archivo, con rotación por tamaño; relativo a `config.json`. `--log-file <ruta>` gana |
| `logMaxBytes` | `1048576` | rota el archivo de log al pasar este tamaño (1 MB) |
| `logFiles` | `5` | archivos viejos que se guardan: `daemon.log.1` … `daemon.log.5` |
| `notify.enabled` | `false` | notificación del sistema y/o sonido al cambiar de estado ([Notificaciones](#notificaciones)) |
| `notify.states` | `["waiting", "done"]` | qué estados se anuncian |
| `notify.banner` / `notify.sound` | `true` / `true` | mostrar la notificación / tocar el sonido |
| `notify.cooldownMs` | `10000` | tiempo mínimo antes de repetir el mismo proyecto y estado |

## API HTTP

El daemon escucha solo en `127.0.0.1`.

| Método y ruta | Qué hace |
|---------------|----------|
| `POST /hook` | recibe los eventos de los hooks |
| `GET /state` | estado global y sesiones en JSON (`?project=` para filtrar) |
| `GET` o `POST /state/:estado` | fija un estado a mano (`idle`, `working`, `waiting`, `done`) |
| `GET /events` | flujo de Server-Sent Events (`?project=` para filtrar) |
| `GET /widget` | la luz como página HTML (`?size=`, `?project=`) |
| `GET /health` | para saber si está vivo |

Contrato completo: [docs/http-contract.md](docs/http-contract.md). Cómo se traducen
los hooks en estados: [docs/hooks-reference.md](docs/hooks-reference.md).

## Seguridad y privacidad

- El daemon escucha en `127.0.0.1` y rechaza pedidos de otros sitios (revisa
  `Origin`, `Host` y `Sec-Fetch-Site`).
- Nada sale de tu máquina, salvo lo que configures hacia tu propio hardware.
- Los eventos llevan el texto de tus pedidos, así que antes de mandar uno el hook
  confirma que quien escucha es claude-light (`GET /health`). Protege si otro
  programa ocupa el puerto por error, no de uno que se haga pasar por
  claude-light.
- El daemon usa solo módulos nativos de Node, sin dependencias. Electron solo lo
  necesita el widget opcional, y viene incluido en la app para descargar.
- Los ejecutables para descargar no están firmados con un certificado de
  desarrollador.
- Los hooks nunca bloquean ni rompen una sesión: timeout corto y siempre salen con 0.
- Los problemas de seguridad se avisan en privado: ver [SECURITY.md](SECURITY.md).

## Problemas frecuentes

Los comandos de abajo son para el repo. Para la app (avisos del sistema,
antivirus, puerto ocupado), mirá
[docs/problemas-frecuentes.md](docs/problemas-frecuentes.md#windows-protegió-su-pc).

- **La luz queda gris.** Revisá que el daemon esté andando
  (`curl http://127.0.0.1:7777/health`) y que los hooks estén instalados
  (`npm run install-hooks -- --dry-run`). Las sesiones que ya estaban abiertas
  al instalar los hooks pueden necesitar un reinicio.
- **La luz está atenuada.** El widget no llega al daemon. Levantalo con
  `npm start` o configurá el arranque automático.
- **El puerto 7777 está ocupado.** Elegí otro en `config.json` o con
  `CLAUDE_LIGHT_PORT`, y volvé a correr `npm run install-hooks`.
- **No pasa nada en el hardware.** Corré el daemon en una terminal y leé el log:
  cada adaptador dice por qué se salteó. Probá primero con `scripts/fake-hardware.js`.
- **Si movés el repo**, volvé a correr `npm run install-hooks` y, si lo usás,
  `npm run install-autostart`.

Más casos, con síntomas y soluciones: [docs/problemas-frecuentes.md](docs/problemas-frecuentes.md).

## Desarrollo

```bash
npm test     # node:test, sin dependencias extra
```

Para armar la app para descargar:
[docs/empaquetado.md](docs/empaquetado.md#cómo-se-construye).

La hoja de ruta está en [PLAN.md](PLAN.md) y los cambios en
[CHANGELOG.md](CHANGELOG.md). Probado a mano en macOS y, en Windows 11, los
widgets Electron y AutoHotkey y el arranque automático con el widget Electron.
Falta probar a mano en Windows el menú de la bandeja, un clic real y un inicio
de sesión real.

## Versiones

Las versiones siguen [Semantic Versioning](https://semver.org). Cada una es una
etiqueta de git (`v0.2.0`) y un [release de GitHub](../../releases) con sus notas
tomadas de [CHANGELOG.md](CHANGELOG.md). Desde la 0.5.0, los releases llevan
también la app para descargar.

## Licencia

[MIT](LICENSE)
