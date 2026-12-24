[English](en/troubleshooting.md) · Español

# Problemas frecuentes

Cada problema tiene su síntoma, la causa probable y qué hacer. Empieza por los dos
primeros: casi todo viene de que el daemon esté apagado o de que los hooks no
estén instalados.

Las cuatro primeras secciones del índice son de la
[app para descargar](empaquetado.md). El resto es para quien usa el repo.

Contenido:

- [«Windows protegió su PC»](#windows-protegió-su-pc)
- [macOS no deja abrir la app](#macos-no-deja-abrir-la-app)
- [El antivirus puso en cuarentena el hook](#el-antivirus-puso-en-cuarentena-el-hook)
- [La app dice que el puerto está en uso](#la-app-dice-que-el-puerto-está-en-uso)
- [La luz queda gris](#la-luz-queda-gris)
- [El daemon no está andando, o el puerto está ocupado](#el-daemon-no-está-andando-o-el-puerto-está-ocupado)
- [Los hooks no están instalados, o la sesión se abrió antes](#los-hooks-no-están-instalados-o-la-sesión-se-abrió-antes)
- [Moví el repo](#moví-el-repo)
- [Cambié algo y no se nota](#cambié-algo-y-no-se-nota)
- [La luz queda azul después de interrumpir con Esc](#la-luz-queda-azul-después-de-interrumpir-con-esc)
- [El widget está atenuado](#el-widget-está-atenuado)
- [El widget Electron no arranca](#el-widget-electron-no-arranca)
- [Hammerspoon pide el permiso de Accesibilidad, o la luz no aparece](#hammerspoon-pide-el-permiso-de-accesibilidad-o-la-luz-no-aparece)
- [AutoHotkey no ejecuta el script (v1 en lugar de v2)](#autohotkey-no-ejecuta-el-script-v1-en-lugar-de-v2)
- [No pasa nada en el hardware](#no-pasa-nada-en-el-hardware)
- [OpenRGB: el servidor SDK está apagado](#openrgb-el-servidor-sdk-está-apagado)
- [OpenRGB: los colores del teclado se ven cambiados](#openrgb-los-colores-del-teclado-se-ven-cambiados)
- [El arranque automático no levanta nada](#el-arranque-automático-no-levanta-nada)

## «Windows protegió su PC»

**Síntoma.** Al abrir el instalador o el portable aparece una pantalla azul que
dice «Windows protegió su PC».

**Causa probable.** Es SmartScreen. Los ejecutables no están firmados.

**Qué hacer.** Comprueba que bajaste el archivo de la
[página de releases](https://github.com/rapabru/claude-light/releases). Después
pulsa **Más información → Ejecutar de todas formas**.

## macOS no deja abrir la app

**Síntoma.** Aparece «no se puede abrir porque es de un desarrollador no
identificado», o un aviso de que Apple no pudo verificar la app. El texto cambia
según la versión de macOS.

**Causa probable.** Es Gatekeeper. La app lleva una firma local (ad-hoc), no la
de un desarrollador registrado en Apple.

**Qué hacer.** Comprueba que bajaste el archivo de la
[página de releases](https://github.com/rapabru/claude-light/releases) y mueve la
app a Aplicaciones.

- **macOS 14 o anterior**: clic derecho (o Control-clic) sobre la app → **Abrir**,
  y en el aviso, **Abrir**.
- **macOS 15 o posterior**: ese atajo ya no existe. Intenta abrir la app y cierra
  el aviso. Después ve a **Configuración del Sistema → Privacidad y seguridad**,
  baja hasta la parte de seguridad y pulsa **Abrir igualmente** (Open Anyway).
  Confirma con tu contraseña o Touch ID. Si el botón no está, intenta abrir la
  app otra vez.

No hace falta desactivar Gatekeeper.

## El antivirus puso en cuarentena el hook

**Síntoma.** En Windows, el antivirus avisa sobre `claude-light-hook.exe`. La luz
deja de reaccionar a las sesiones, o el menú dice **Claude Code: conectado a
medias**.

**Causa probable.** Pasa con ejecutables de Go sin firmar: algunos antivirus los
marcan sin que haya nada malo. El hook solo reenvía el evento a `127.0.0.1`; su
código está en `hook/`.

**Qué hacer.**

1. Restaura el archivo desde la cuarentena. En Seguridad de Windows: **Protección
   contra virus y amenazas → Historial de protección**, elige la detección y
   **Restaurar**. Si el antivirus lo permite, marca solo ese archivo como
   permitido.
2. Si no puedes restaurarlo, elige **Conectar con Claude Code** en el menú de la
   bandeja: vuelve a copiar el hook a `%APPDATA%\claude-light\bin\`.
3. Si la app muestra «No pude cambiar la conexión con Claude Code», el antivirus
   también pudo quitar la copia que trae la app. Restáurala o vuelve a instalar.

No hace falta desactivar el antivirus.

## La app dice que el puerto está en uso

**Síntoma.** Arriba en el menú de la bandeja aparece uno de estos avisos.

**«Usa el daemon que ya corre en el puerto 7777».** Ya hay un daemon de
claude-light en ese puerto, por ejemplo el del repo. No es un error: la app usa
ese, y el hardware y las notificaciones salen de la configuración de ese daemon.
Si lo cierras, aparece «Se cerró el daemon que ya corría: volvé a abrir la app
para usar el propio»: elige **Salir** y vuelve a abrirla. Si el daemon del repo
arranca solo, se quita con `npm run uninstall-autostart`.

**«El puerto 7777 lo usa otro programa»** y **«Cerralo o cambiá "port" en
config.json, y volvé a abrir la app»**. La luz queda atenuada y **Conectar con
Claude Code** está deshabilitado.

1. Cierra el otro programa, o elige **Abrir la carpeta de configuración** y crea o
   edita ahí `config.json`:

   ```json
   { "port": 7778 }
   ```

2. Elige **Salir** y vuelve a abrir la app. Si los hooks eran los de la app, se
   actualizan solos al puerto nuevo.

Ese `config.json` es el de la app. La CLI del repo y `npm run install-hooks` leen
el del repo.

**«config.json tiene un error: uso los valores por defecto (detalle en el log)».**
El archivo no es válido. El detalle está en `logs/daemon.log`, en la carpeta de
datos.

## La luz queda gris

**Síntoma.** Abres una sesión de Claude Code y envías un mensaje, pero la luz
sigue en gris tenue (`idle`).

**Causa probable.** El daemon no está andando, o los hooks no están instalados, o
la sesión ya estaba abierta cuando los instalaste.

**Qué hacer.**

1. Revisa que el daemon responda:

   ```bash
   curl http://127.0.0.1:7777/health
   ```

   Si no responde, mira
   [El daemon no está andando, o el puerto está ocupado](#el-daemon-no-está-andando-o-el-puerto-está-ocupado).
2. Comprueba que el daemon y el widget funcionan sin hooks:

   ```bash
   curl http://127.0.0.1:7777/state/working
   curl http://127.0.0.1:7777/state
   ```

   Si la luz se pone azul, el problema está en los hooks. Mira
   [Los hooks no están instalados, o la sesión se abrió antes](#los-hooks-no-están-instalados-o-la-sesión-se-abrió-antes).

## El daemon no está andando, o el puerto está ocupado

**Síntoma.** `curl http://127.0.0.1:7777/health` no obtiene respuesta. O, al
correr `npm start`, el daemon se detiene con este mensaje:

```
claude-light: el puerto 7777 ya está en uso. ¿Hay otro daemon corriendo?
Cambia "port" en <archivo de configuración> o usa la variable CLAUDE_LIGHT_PORT.
```

**Causa probable.**

- El daemon no está andando. Levántalo con `npm start`, o configura el arranque
  automático (mira [El arranque automático no levanta nada](#el-arranque-automático-no-levanta-nada)).
- Otro daemon ya escucha en ese puerto (por ejemplo, el que arrancó al iniciar
  sesión), u otro programa usa el puerto 7777.

**Qué hacer.**

- Si el daemon no está andando, levántalo:

  ```bash
  npm start
  ```

- Si otro daemon tiene el puerto, usa ese o ciérralo. En Windows, esto cierra un
  daemon que quedó corriendo:

  ```
  powershell "Get-NetTCPConnection -LocalPort 7777 -State Listen | % { Stop-Process -Id $_.OwningProcess }"
  ```

  Si es el del arranque automático y quieres quitarlo, `npm run uninstall-autostart`
  lo cierra junto con el widget, en Windows igual que en macOS. Sin desinstalar,
  el lanzador lo vuelve a lanzar a los 30 s: mira «Cerrar el daemon que quedó
  corriendo» en [Arranque automático](autostart.md).

  En macOS, si arrancaste el daemon a mano en una terminal, deténlo con Ctrl+C en
  esa terminal. Si instalaste el arranque automático, el daemon ya está andando:
  el que arrancas a mano encuentra el puerto ocupado.
- Si otro programa usa el puerto, elige otro en `config.json` (`port`) o con la
  variable de entorno, y vuelve a instalar los hooks, porque llevan el puerto:

  ```bash
  CLAUDE_LIGHT_PORT=7778 npm start
  npm run install-hooks
  ```

  El widget Electron toma el puerto de `config.json` o de `CLAUDE_LIGHT_PORT`.
  Los widgets nativos tienen una clave `port` arriba del script. Si instalaste el
  arranque automático, vuelve a correr también `npm run install-autostart` (mira
  [El arranque automático no levanta nada](#el-arranque-automático-no-levanta-nada)).

## Los hooks no están instalados, o la sesión se abrió antes

**Síntoma.** El daemon responde, la luz reacciona a `curl http://127.0.0.1:7777/state/working`,
pero no reacciona a tus sesiones de Claude Code.

**Causa probable.**

- Los hooks no están en `~/.claude/settings.json`.
- La sesión ya estaba abierta cuando instalaste los hooks. Esas sesiones pueden
  necesitar un reinicio.

**Qué hacer.**

1. Mira qué haría el instalador, sin cambiar nada:

   ```bash
   npm run install-hooks -- --dry-run
   ```

   Si los hooks están instalados, lo dice: «Los hooks ya estaban instalados en
   `<archivo>`. Nada que hacer.» Si no, lista los eventos que agregaría.
2. Si faltan, instálalos:

   ```bash
   npm run install-hooks
   ```

   El instalador hace una copia de seguridad del archivo a su lado, como
   `settings.json.claude-light-<fecha>.bak`, y respeta los hooks de otras
   herramientas.
3. Cierra la sesión de Claude Code que estaba abierta y abre una nueva. Luego
   envía un mensaje: la luz se pone azul.

Si usas otro archivo de settings u otro puerto, las opciones son
`--settings <ruta>` y `--port <n>`.

## Moví el repo

**Síntoma.** Después de mover o renombrar la carpeta del repo, la luz ya no
reacciona, o el arranque automático dejó de funcionar.

**Causa probable.** Los hooks ejecutan `node installer/claude-light-hook.mjs` con
la ruta que tenía el repo cuando los instalaste. El arranque automático también
guarda la ruta absoluta del repo y la de `node`.

**Qué hacer.** Desde la carpeta nueva, instala otra vez:

```bash
npm run install-hooks
npm run install-autostart       # solo si usas el arranque automático
```

Lo mismo vale si cambias de versión de Node y la ruta de `node` cambia (nvm,
Homebrew Cellar): vuelve a correr `npm run install-autostart`. Instálalo desde la
copia del repo que vas a usar siempre.

## Cambié algo y no se nota

**Síntoma.** Cambiaste `config.json`, el `--node` del arranque automático, o
actualizaste el repo (`git pull`), y la luz sigue igual que antes.

**Causa probable.** El daemon y el widget que están corriendo leyeron la
configuración y el código al arrancar, y no los vuelven a leer. Editar el archivo
no los afecta hasta que se reinician.

**Qué hacer.**

- **Con arranque automático en Windows**: vuelve a instalarlo con `--restart`,
  con las mismas opciones que usaste al instalar (por ejemplo `--method startup`
  y `--widget electron`):

  ```
  npm run install-autostart -- --restart
  npm run install-autostart -- --method startup --widget electron --restart
  ```

  Sin `--restart`, un lanzador que ya corre no se toca: el cambio vale recién en
  el próximo inicio de sesión.
- **Con arranque automático en macOS**: vuelve a instalarlo con las mismas
  opciones (`npm run install-autostart`). Reinstalar ya reinicia siempre; `--restart`
  se acepta pero no hace falta, y la salida lo dice:
  `--restart: en macOS no hace falta; reinstalar ya reinicia siempre (launchctl bootout + bootstrap).`
- **Sin arranque automático**: cierra el daemon (Ctrl+C) y vuelve a abrirlo con
  `npm start`; cierra el widget y vuelve a abrirlo con `npm run widget`.

Más detalles: [Aplicar un cambio sin cerrar sesión](autostart.md#aplicar-un-cambio-sin-cerrar-sesión).

## La luz queda azul después de interrumpir con Esc

**Síntoma.** Interrumpiste una sesión con Esc y la luz queda azul (`working`).

**Causa probable.** Claude Code no dispara el evento `Stop` cuando interrumpes con
Esc. Desde la versión 2.1.335 existe el evento `Interrupt`, que apaga la luz
enseguida, pero su hook falta: tienes una versión anterior (o más de una
instalación, y alguna es vieja), o instalaste los hooks antes de que existiera.

**Qué hacer.** Actualiza Claude Code (`claude --version` tiene que decir 2.1.335 o
más). Después, con la app, pasa el mouse por su ícono; con el repo, corre otra vez
`npm run install-hooks`. Las sesiones abiertas pueden necesitar un reinicio.

Si la app está conectada sin ese hook, el menú de la bandeja lo avisa, con un
texto según la causa:

- Hay una versión vieja: «Al cancelar, la luz tarda en apagarse: actualizá Claude Code a la 2.1.335 o más nueva».
- No encontró ningún `claude`, o alguno no contestó (y ninguno es viejo):
  «Al cancelar, la luz tarda en apagarse: no pude ver qué versión de Claude Code tenés».
  En este caso puede no alcanzar con actualizar.

La app consulta la versión al abrirse y al conectar. No hace falta cerrarla y
abrirla después de actualizar: mientras se ve el aviso, al pasar el mouse por el
ícono vuelve a consultar, como mucho una vez por minuto, y si ya se puede agrega
el hook y el aviso se va.

Sin ese hook, la luz igual se apaga sola: el daemon pasa a `idle` una sesión en `working` que lleva
`staleWorkingMs` sin eventos (10 minutos por defecto). Puedes cambiar ese tiempo
en `config.json`. Si no quieres esperar, envía un mensaje nuevo y deja que
termine: el evento `Stop` pasa la sesión a `done` y después a `idle`.

## El widget está atenuado

**Síntoma.** La luz se ve gris y atenuada, aunque haya una sesión trabajando.

**Causa probable.** El widget no llega al daemon: el daemon está apagado o el
widget mira otro puerto. El widget se recupera solo cuando el daemon vuelve.

**Qué hacer.**

1. Revisa el daemon: `curl http://127.0.0.1:7777/health`. Si no responde,
   levántalo con `npm start` o configura el arranque automático.
2. Revisa el puerto. El widget Electron lo toma de `config.json` o de
   `CLAUDE_LIGHT_PORT`. Los widgets nativos (Hammerspoon, AutoHotkey) lo toman de
   la clave `port` arriba del script, que tiene que coincidir con la del daemon.
3. En Hammerspoon, `claudeLight.status()` en la consola muestra la conexión y la
   URL que consulta (`online` es `false` si no llega al daemon).

## El widget Electron no arranca

**Síntoma.** `npm run widget:install` falla, o `npm run widget` no muestra la luz.

**Causa probable.**

- Tu Node.js es anterior a la 22.12, que hace falta para instalar Electron.
- Electron no está instalado en `widget-electron/node_modules`, porque no corriste
  una vez `npm run widget:install`.

**Qué hacer.**

1. Mira tu versión de Node. El daemon necesita la 20 o posterior, pero instalar
   Electron necesita la 22.12 o posterior:

   ```bash
   node --version
   ```

2. Instala Electron (una vez) y arranca el widget:

   ```bash
   npm run widget:install
   npm run widget
   ```

3. Si pides `--widget electron` en `install-autostart` y Electron no está
   instalado, el comando se detiene antes de cambiar nada y te pide correr antes
   `npm run widget:install`.

Mientras lo resuelves, la luz también funciona como página web: abre
`http://127.0.0.1:7777/widget` en un navegador. También puedes usar un widget
nativo, que no necesita Electron.

## Hammerspoon pide el permiso de Accesibilidad, o la luz no aparece

**Síntoma.** Al arrancar, Hammerspoon pide el permiso de Accesibilidad. O cargaste
el widget y la luz no aparece.

**Causa probable.** El pedido del permiso viene de Hammerspoon mismo. Este widget
no lo necesita, así que puedes darlo o no. Si la luz no aparece, la causa está en
otro lado: el script del widget no se cargó, o el daemon está apagado.

**Qué hacer.**

1. No te preocupes por el permiso: el widget funciona con él o sin él.
2. Revisa que `~/.hammerspoon/init.lua` tenga la línea que carga el widget, con la
   ruta real del repo, y recarga con el menú de Hammerspoon → **Reload Config**:

   ```lua
   dofile(os.getenv("HOME") .. "/ruta/al/repo/widget-native/mac/init.lua")
   ```

3. En la consola de Hammerspoon, revisa el widget:

   ```lua
   claudeLight.status()
   ```

   Si `claudeLight` no existe, el script no se cargó: busca un error en la
   consola.
4. Si la luz desaparece sola al rato, revisa que nada más en tu `init.lua` use el
   nombre global `claudeLight`: el widget lo necesita para que Hammerspoon no lo
   libere.
5. Si aparece gris y atenuada, el daemon no responde (mira
   [El widget está atenuado](#el-widget-está-atenuado)).

## AutoHotkey no ejecuta el script (v1 en lugar de v2)

**Síntoma.** Haces doble clic en `widget-native\win\claude-light.ahk` y la luz no
aparece, o AutoHotkey muestra un error.

**Causa probable.** Tienes AutoHotkey v1. El script necesita la **v2** (declara
`#Requires AutoHotkey v2.0`).

**Qué hacer.** Instala AutoHotkey v2 desde <https://www.autohotkey.com>, o con:

```
winget install AutoHotkey.AutoHotkey
```

Después haz doble clic otra vez en el `.ahk`. El ícono verde de AutoHotkey aparece
en la bandeja (puede quedar entre los ocultos, debajo de la flechita).

Si pruebas con `curl` en PowerShell, usa `curl.exe`: en Windows PowerShell 5, `curl`
a secas es otro comando.

## No pasa nada en el hardware

**Síntoma.** La luz de la pantalla cambia, pero tu tira, tu teclado o tu luz de
Home Assistant no.

**Causa probable.** El adaptador se salteó, está desactivado, está en modo
`dryRun`, sigue a otro proyecto, o no llega al dispositivo. Un adaptador mal
configurado no detiene el daemon: se anota en el log y se saltea, y los demás
siguen funcionando.

**Qué hacer.**

1. Corre el daemon en una terminal y lee el log al arrancar. Cada adaptador que se
   saltea aparece en una línea así:

   ```
   aviso: adaptador "pc" ignorado: <motivo>
   ```

   El motivo dice qué está mal (tipo desconocido, falta `host`, color inválido,
   opción mal escrita…). Los adaptadores activos aparecen como
   `adaptador [nombre] …`.
2. Revisa la entrada en `config.json`: `config.example.json` trae un ejemplo de
   cada adaptador con `"enabled": false`, así que cámbialo a `true`. Revisa también
   que no tengas `"dryRun": true` y que `project`, si lo pusiste, coincida con el
   proyecto de tu sesión.
3. Revisa que no hayas arrancado el daemon con `--dry-run`: en ese modo ningún
   adaptador toca la red, y el log solo muestra lo que mandaría.
4. Prueba los adaptadores sin hardware. Esto levanta un WLED, un OpenRGB y un Home
   Assistant falsos en 127.0.0.1 y muestra lo que reciben:

   ```bash
   node scripts/fake-hardware.js --config-out /tmp/cl-config.json   # terminal 1
   CLAUDE_LIGHT_PORT=7791 node daemon/index.js --config /tmp/cl-config.json   # terminal 2
   curl -X POST "http://127.0.0.1:7791/state/working?session_id=demo"         # terminal 3
   ```

   Si esto funciona, el daemon está bien y el problema está en tu dispositivo real
   o en su dirección.
5. Si el log muestra errores de un adaptador, el gestor reintenta con backoff (1 s,
   2 s, 4 s… hasta 30 s) y avisa una vez cuando se recupera. Un error se anota solo
   cuando es nuevo, no en cada reintento.

Más detalles: [Adaptadores de hardware](hardware.md).

## OpenRGB: el servidor SDK está apagado

**Síntoma.** El log muestra un error del adaptador `openrgb` y el teclado no
cambia.

**Causa probable.** OpenRGB está cerrado, o su servidor SDK no está andando. El
adaptador habla con OpenRGB por TCP (puerto `6742` por defecto), y el servidor no
viene activado.

**Qué hacer.**

1. En OpenRGB, ve a la pestaña **SDK Server** y pulsa **Start Server** (o arranca
   OpenRGB con `--server`).
2. Revisa `host` y `port` en la entrada del adaptador. Por defecto son
   `127.0.0.1` y `6742`.
3. No hace falta reiniciar el daemon. El adaptador reintenta solo, y cuando
   OpenRGB vuelve, reconecta, vuelve a pedir los dispositivos y aplica el estado
   actual. Cuando la conexión funciona, el log lista el protocolo y los
   dispositivos, en una línea como `protocolo v4, dispositivos: 0: … (N LEDs)`.
4. Si el log lista los dispositivos pero falta el tuyo, revisa la opción `devices`
   (índices, o parte del nombre). Los dispositivos con 0 LEDs se saltean.

## OpenRGB: los colores del teclado se ven cambiados

**Síntoma.** Los colores del dispositivo OpenRGB se ven cambiados. Por ejemplo,
con `waiting` (`#ffb000`) ves celeste en lugar de ámbar.

**Causa probable.** La documentación del SDK de OpenRGB no detalla el orden de
bytes del color. El adaptador manda R, G, B, 0. Es lo primero que hay que
confirmar con hardware real, y todavía no se confirmó en todos los dispositivos.

**Qué hacer.**

1. Confirma el síntoma con un estado conocido:

   ```bash
   curl -X POST http://127.0.0.1:7777/state/waiting
   ```

   Tiene que verse ámbar.
2. El adaptador no tiene una opción para cambiar el orden de los colores. Anota tu
   versión de OpenRGB y el modelo del dispositivo. Si usas OpenRGB 1.0 o posterior,
   conviene confirmar también que acepta el cliente v4 (el adaptador negocia hasta
   la versión 4 del protocolo).
3. Abre un issue en el repositorio del proyecto con esos datos.

Más detalles: [Adaptadores de hardware](hardware.md).

## El arranque automático no levanta nada

**Síntoma.** Corriste `npm run install-autostart`, pero al iniciar sesión no hay
daemon o no hay widget.

**Causa probable.** Depende del sistema.

**Qué hacer en macOS.**

1. Mira si launchd tiene los agentes y cuál fue su último código de salida:

   ```bash
   launchctl list | grep claude-light
   launchctl print gui/$(id -u)/local.claude-light.daemon | grep -E 'state|pid|last exit'
   curl http://127.0.0.1:7777/health
   ```

   `state = running` y un `pid` indican que está corriendo. Si `last exit code` es
   distinto de 0, el motivo está en el log.
2. Lee los logs en el repo:

   ```bash
   tail -f logs/daemon.log
   tail -f logs/widget.log
   ```

3. Algunas causas habituales:
   - Un daemon que arrancaste a mano tiene el puerto 7777: el de launchd encuentra
     el puerto ocupado y reintenta cada 30 s. Detén el tuyo con Ctrl+C.
   - Elegiste **Salir** en el menú del widget. Eso lo cierra hasta el próximo
     inicio de sesión: launchd no relanza un proceso que sale con código 0.
   - Desactivaste el ítem en **Ajustes del Sistema → General → Ítems de inicio**.
     Si lo desactivas ahí, launchd no lo arranca.
   - Cambió la ruta de `node` o la del repo. Vuelve a correr
     `npm run install-autostart` desde la carpeta donde va a quedar el repo.
4. Para ver qué escribiría el instalador sin cambiar nada:

   ```bash
   npm run install-autostart -- --dry-run --widget electron
   ```

**Qué hacer en Windows.**

1. Mira la tarea y su estado:

   ```
   schtasks /Query /TN claude-light-daemon /V /FO LIST
   curl http://127.0.0.1:7777/health
   ```

   En el Programador de tareas (`taskschd.msc`), la tarea aparece en la
   Biblioteca. «Resultado de la última ejecución» `0x41301` significa que está
   corriendo.
2. Lee el log:

   ```
   type logs\daemon.log
   ```

3. Si `npm run install-autostart` termina con «Acceso denegado» de `schtasks`, usa
   el otro método. Copia un lanzador a la carpeta Inicio y no necesita permisos:

   ```
   npm run install-autostart -- --method startup
   ```

   Con este método, mira `shell:startup` y **Administrador de tareas → Inicio**.
   Reintenta igual que la tarea: si el proceso muere con error, lo vuelve a lanzar
   a los 30 s, y se rinde tras 5 fallos rápidos seguidos.
4. Una ruta del repo o de node con `%` o comillas no se admite: el comando se
   detiene con un mensaje claro.
5. El lanzador usa `wscript.exe` (VBScript). Si tu Windows no lo tiene, ninguno de
   los dos métodos arranca.

**En los dos sistemas.** Si instalaste con `--widget electron`, Electron tiene que
estar instalado antes con `npm run widget:install`. Hammerspoon y AutoHotkey no los
arranca `install-autostart`: cada uno tiene su propio mecanismo (mira
[Arranque automático](autostart.md)).

`npm run uninstall-autostart` quita el arranque automático y cierra el daemon y el
widget que estén corriendo, también en Windows (ahí cierra los de este repo aunque
los hayas abierto a mano). Si el propio comando falla, la sección «Desinstalar a
mano» de [Arranque automático](autostart.md) explica cómo quitar todo.

Si `npm run install-autostart` o `npm run uninstall-autostart` termina con
`ENOENT: no such file or directory, open '…\package.json'`, lo corriste fuera de
la carpeta del repo: el error es de npm, que no encuentra el `package.json`. Entra
con `cd` a la carpeta del repo y repítelo. Los comandos de «Desinstalar a mano»
tampoco sirven en Git Bash: convierte `/Delete` en una ruta (`schtasks` responde
«Argumento u opción no válido») y `del` no existe. Córrelos en `cmd.exe`.
