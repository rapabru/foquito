[English](en/usage.md) · Español

# Cómo se usa claude-light

Cómo instalarla y empezar: [README](../README.es.md).

- [El menú de la app](#el-menú-de-la-app)
- [La luz](#la-luz)
- [Hooks desde el repo](#hooks-desde-el-repo)
- [CLI](#cli)
- [Notificaciones](#notificaciones)
- [Arranque automático](#arranque-automático)
- [Configuración](#configuración)
- [API HTTP](#api-http)
- [Las carpetas del repo](#las-carpetas-del-repo)

## El menú de la app

La app no tiene ventana principal ni ícono en el Dock o en la barra de tareas:
muestra la luz y un ícono en la barra de menú (macOS) o en la bandeja (Windows). En
el primer arranque ofrece conectarse con Claude Code, salvo que ya haya hooks de
claude-light. También se puede hacer después desde el menú:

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
[problemas frecuentes](problemas-frecuentes.md#la-luz-queda-azul-después-de-interrumpir-con-esc).

Las sesiones de Claude Code que ya estaban abiertas pueden necesitar un
reinicio. En la Mac, mové la app a Aplicaciones antes de activar **Abrir al
iniciar sesión**. Dónde guarda sus datos y cómo desinstalarla:
[docs/empaquetado.md](empaquetado.md).

## La luz

<p align="center">
  <img src="img/pulse.gif" alt="La luz pulsando mientras una sesión trabaja" width="137">
</p>

Una luz redonda y sin bordes en una esquina de la pantalla: siempre encima
(también sobre apps en pantalla completa), en todos los escritorios y sin ícono
en el Dock ni en la barra de tareas. Los clics la atraviesan, así que nunca tapa
lo que hay debajo.

En reposo es gris, con un borde claro. Si no llega al daemon, al arrancar o
porque se cayó, queda un aro punteado, sin relleno, y se reconecta sola cuando
vuelve. Los [widgets nativos](../widget-native/README.md), en cambio, se atenúan.

El ícono de la barra es un foquito: violeta en reposo, del color del estado cuando
pasa algo, y vacío y gris sin conexión. Si elegís un color propio para el reposo,
usa ese.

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

La [app para descargar](../README.es.md#descargar) tiene este mismo menú, más las opciones de
conexión.

<p align="center">
  <img src="img/sizes.png" alt="La luz en tamaños de 24, 32, 48, 64 y 96 px" width="560">
</p>

Las preferencias se guardan en `prefs.json`, en la carpeta de datos de la app
(`~/Library/Application Support/claude-light-widget` en macOS,
`%APPDATA%\claude-light-widget` en Windows). El puerto sale de `config.json` o
de `CLAUDE_LIGHT_PORT`, igual que el del daemon. La app para descargar usa su
propia carpeta, `claude-light`
([dónde quedan los datos](empaquetado.md#dónde-quedan-los-datos)).

Para probarlo sin tocar tus preferencias ni el widget que ya está abierto, se lo
puede lanzar contra otro daemon y con otra carpeta de datos:

```bash
CLAUDE_LIGHT_PORT=7790 node daemon/index.js
cd widget-electron
CLAUDE_LIGHT_PORT=7790 npx electron . --user-data-dir=/tmp/claude-light-prueba
```

## Hooks desde el repo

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

En macOS y Linux, al guardar, `settings.json` conserva sus permisos; si no
existía, queda legible solo por vos.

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

La CLI también llega a la [app empaquetada](empaquetado.md) en macOS y
Windows. Si no elegiste puerto (ni `--port`, ni `CLAUDE_LIGHT_PORT`, ni
`CLAUDE_LIGHT_CONFIG`, ni `port` en el `config.json` del repo) y el de defecto
rechaza la conexión, prueba el puerto del `config.json` de la app, comprueba que
ahí conteste claude-light y lo dice en una línea por stderr. No encuentra una app
abierta con `--user-data-dir`.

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

Más detalles: [docs/autostart.md](autostart.md).

## Configuración

Copiá `config.example.json` a `config.json` y ajustalo. `config.json` no se
versiona, porque puede contener IPs o tokens de tu red.

La app para descargar no lee el `config.json` del repo: tiene el suyo, en su
carpeta de datos. No se crea solo y no se migra nada; partí de
[config.example.json](../config.example.json). Volvé a abrir la app después de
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

Contrato completo: [docs/http-contract.md](http-contract.md). Cómo se traducen
los hooks en estados: [docs/hooks-reference.md](hooks-reference.md).

## Las carpetas del repo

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
